const DEFAULT_TIMEOUT_MS = 10_000;

export class InfrastructureError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "InfrastructureError";
    this.details = details;
  }
}

export async function listCdpTargets(port, timeoutMs = 2_000) {
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
  }
  catch (error) {
    throw new InfrastructureError("CDP target endpoint is unreachable", {
      port,
      reason: String(error && error.message || error)
    });
  }
  if (!response.ok) {
    throw new InfrastructureError(`CDP target endpoint returned ${response.status}`, {
      port,
      status: response.status
    });
  }
  const targets = await response.json();
  if (!Array.isArray(targets)) {
    throw new InfrastructureError("CDP target endpoint did not return an array", { port });
  }
  return targets;
}

export function selectSpotifyTarget(targets) {
  const candidates = (Array.isArray(targets) ? targets : []).filter((target) =>
    target &&
    target.type === "page" &&
    target.webSocketDebuggerUrl &&
    /spotify|xpui/i.test(`${target.title || ""} ${target.url || ""}`)
  );
  if (candidates.length !== 1) {
    throw new InfrastructureError(
      candidates.length === 0
        ? "No Spotify CDP page target was found"
        : "Spotify CDP target selection is ambiguous",
      {
        candidateCount: candidates.length,
        candidates: candidates.map((target) => ({
          id: String(target.id || ""),
          title: String(target.title || ""),
          url: String(target.url || "")
        }))
      }
    );
  }
  return candidates[0];
}

export class CdpSession {
  constructor(target, options = {}) {
    this.target = target;
    this.timeoutMs = Number(options.timeoutMs || DEFAULT_TIMEOUT_MS);
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    if (typeof WebSocket !== "function") {
      throw new InfrastructureError(
        "The macOS runner requires Node.js with the built-in WebSocket API"
      );
    }
    if (this.socket && this.socket.readyState === WebSocket.OPEN) return this;

    await new Promise((resolve, reject) => {
      const socket = new WebSocket(this.target.webSocketDebuggerUrl);
      const timeout = setTimeout(() => {
        socket.close();
        reject(new InfrastructureError("CDP WebSocket connection timed out"));
      }, this.timeoutMs);

      socket.addEventListener("open", () => {
        clearTimeout(timeout);
        this.socket = socket;
        resolve();
      }, { once: true });
      socket.addEventListener("error", () => {
        clearTimeout(timeout);
        reject(new InfrastructureError("CDP WebSocket connection failed"));
      }, { once: true });
      socket.addEventListener("message", (event) => this.#handleMessage(event));
      socket.addEventListener("close", () => this.#handleClose());
    });

    await this.send("Runtime.enable");
    await this.send("Page.enable");
    return this;
  }

  #handleMessage(event) {
    let payload;
    try {
      payload = JSON.parse(String(event.data || ""));
    }
    catch {
      return;
    }
    if (!payload.id || !this.pending.has(payload.id)) return;
    const pending = this.pending.get(payload.id);
    this.pending.delete(payload.id);
    clearTimeout(pending.timeout);
    if (payload.error) {
      pending.reject(new InfrastructureError(
        payload.error.message || "CDP command failed",
        { method: pending.method, error: payload.error }
      ));
      return;
    }
    pending.resolve(payload.result || {});
  }

  #handleClose() {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new InfrastructureError("CDP WebSocket closed during a command", {
        method: pending.method
      }));
    }
    this.pending.clear();
    this.socket = null;
  }

  send(method, params = {}, timeoutMs = this.timeoutMs) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new InfrastructureError("CDP session is not connected", { method }));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new InfrastructureError(`CDP ${method} timed out`, { method, timeoutMs }));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timeout, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression, options = {}) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: options.awaitPromise !== false,
      returnByValue: options.returnByValue !== false,
      userGesture: options.userGesture !== false
    }, Number(options.timeoutMs || this.timeoutMs));

    if (result.exceptionDetails) {
      const exception = result.exceptionDetails.exception || {};
      throw new InfrastructureError(
        exception.description || result.exceptionDetails.text || "CDP expression threw",
        { exceptionDetails: result.exceptionDetails }
      );
    }
    return result.result ? result.result.value : undefined;
  }

  async captureScreenshot() {
    const result = await this.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    }, 15_000);
    if (!result.data) {
      throw new InfrastructureError("CDP screenshot returned no image data");
    }
    return Buffer.from(result.data, "base64");
  }

  async close() {
    const socket = this.socket;
    this.socket = null;
    if (!socket || socket.readyState === WebSocket.CLOSED) return;
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, 250);
      socket.addEventListener("close", () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      socket.close();
    });
  }
}

export async function attachToSpotify(port, options = {}) {
  const targets = await listCdpTargets(port, options.discoveryTimeoutMs);
  const target = selectSpotifyTarget(targets);
  const session = new CdpSession(target, options);
  await session.connect();
  return { session, target };
}
