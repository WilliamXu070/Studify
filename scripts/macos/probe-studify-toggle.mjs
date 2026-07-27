#!/usr/bin/env node

function parseArgs(argv) {
  const options = { port: 9223, action: "inspect" };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) throw new Error(`${token} requires a value`);
      index += 1;
      return argv[index];
    };
    if (token === "--port") options.port = Number(next());
    else if (token === "--action") options.action = next();
    else throw new Error(`Unsupported argument: ${token}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error("Invalid CDP port");
  }
  if (!["inspect", "click", "toggle", "set-online", "set-offline"].includes(options.action)) {
    throw new Error(`Invalid action: ${options.action}`);
  }
  return options;
}

async function findSpotifyTarget(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(2000)
  });
  if (!response.ok) throw new Error(`CDP endpoint returned ${response.status}`);
  const targets = await response.json();
  return targets.find((target) =>
    target &&
    target.type === "page" &&
    target.webSocketDebuggerUrl &&
    /spotify|xpui/i.test(`${target.title || ""} ${target.url || ""}`)
  );
}

function evaluate(target, expression, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error("CDP Runtime.evaluate timed out"));
    }, timeoutMs);
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: {
          expression,
          returnByValue: true,
          awaitPromise: true
        }
      }));
    });
    socket.addEventListener("message", (event) => {
      const payload = JSON.parse(String(event.data || ""));
      if (payload.id !== 1) return;
      clearTimeout(timeout);
      socket.close();
      if (payload.error) reject(new Error(payload.error.message || "CDP evaluation failed"));
      else if (payload.result && payload.result.exceptionDetails) {
        reject(new Error(
          payload.result.exceptionDetails.exception &&
          payload.result.exceptionDetails.exception.description ||
          payload.result.exceptionDetails.text ||
          "CDP expression threw"
        ));
      }
      else resolve(payload.result && payload.result.result && payload.result.result.value);
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("CDP WebSocket connection failed"));
    });
  });
}

function probeExpression(action) {
  return `(async () => {
    const snapshot = () => {
      const store = window.__studifyModeStore;
      const signal = window.__studifyOfflineSignal;
      const bridge = window.__studifyBridge;
      const button = document.querySelector("[data-studify-mode-toggle]");
      const rect = button && button.getBoundingClientRect();
      const buttonStyle = button && getComputedStyle(button);
      const center = rect && {
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2)
      };
      const hit = center && document.elementFromPoint(center.x, center.y);
      const hitStack = center
        ? document.elementsFromPoint(center.x, center.y).slice(0, 12)
        : [];
      const appRegion = (element) => {
        if (!element) return "";
        const style = getComputedStyle(element);
        return String(
          style.webkitAppRegion ||
          style.getPropertyValue("-webkit-app-region") ||
          ""
        );
      };
      const describe = (element) => element && {
        tagName: element.tagName,
        id: element.id || "",
        className: typeof element.className === "string" ? element.className : "",
        modeToggle: element.getAttribute && element.getAttribute("data-studify-mode-toggle"),
        domToggle: element.getAttribute && element.getAttribute("data-studify-dom-toggle")
      };
      let signalState = null;
      let localFilesDiagnostics = null;
      let connectDiagnostics = null;
      try {
        signalState = signal && typeof signal.getState === "function" ? signal.getState() : null;
      }
      catch (error) {
        signalState = { error: String(error && error.message || error) };
      }
      try {
        const adapter = window.__studifyNativeLocalFiles;
        const state = adapter && typeof adapter.getState === "function"
          ? adapter.getState()
          : null;
        localFilesDiagnostics = state && {
          version: String(state.version || ""),
          status: String(state.status || ""),
          mode: String(state.mode || ""),
          activePlaylistUri: String(state.activePlaylistUri || ""),
          activeSourceTrackUri: String(state.activeSourceTrackUri || ""),
          activeLocalUri: String(state.activeLocalUri || ""),
          lastTransportAction: String(state.lastTransportAction || ""),
          lastFailureReason: String(state.lastFailureReason || ""),
          playRequestCount: Number(state.playRequestCount || 0),
          pauseRequestCount: Number(state.pauseRequestCount || 0),
          resumeRequestCount: Number(state.resumeRequestCount || 0),
          duplicateSuppressedCount: Number(
            state.duplicateSuppressedCount || 0
          ),
          transportOperationGeneration: Number(
            state.transportOperationGeneration || 0
          ),
          transportSupersededCount: Number(
            state.transportSupersededCount || 0
          ),
          activeTransportOperationAction: String(
            state.activeTransportOperationAction || ""
          ),
          activeTransportExpectedLocalUri: String(
            state.activeTransportExpectedLocalUri || ""
          ),
          lastTransportSupersededReason: String(
            state.lastTransportSupersededReason || ""
          ),
          lastTransportSupersededByLocalUri: String(
            state.lastTransportSupersededByLocalUri || ""
          ),
          presentationSuspended:
            state.presentationSuspended === true,
          transportTransition: String(
            state.transportTransition || ""
          )
        };
      }
      catch (error) {
        localFilesDiagnostics = {
          error: String(error && error.message || error)
        };
      }
      try {
        const adapter = window.__studifyNativeConnectOwnership;
        const state = adapter && typeof adapter.getState === "function"
          ? adapter.getState()
          : null;
        connectDiagnostics = state && {
          version: String(state.version || ""),
          status: String(state.status || ""),
          mode: String(state.mode || ""),
          activeOwner: String(state.activeOwner || ""),
          settledOwner: String(state.settledOwner || ""),
          isolationConfirmed: state.isolationConfirmed === true,
          isolationStrategy: String(state.isolationStrategy || ""),
          transferRequestCount: Number(
            state.transferRequestCount || 0
          ),
          transportValidationCount: Number(
            state.transportValidationCount || 0
          ),
          playbackIdRebindCount: Number(
            state.playbackIdRebindCount || 0
          ),
          macSessionRebindCount: Number(
            state.macSessionRebindCount || 0
          ),
          lastFailureReason: String(
            state.lastFailureReason || ""
          )
        };
      }
      catch (error) {
        connectDiagnostics = {
          error: String(error && error.message || error)
        };
      }
      return {
        mode: store && store.get ? store.get() : "",
        lockReason: store && store.getLockReason ? store.getLockReason() : "",
        onlineLocked: Boolean(store && store.isOnlineLocked && store.isOnlineLocked()),
        bridge: Boolean(bridge),
        signal: Boolean(signal),
        signalState,
        localFilesDiagnostics,
        connectDiagnostics,
        navigatorOnline: navigator.onLine,
        runtimeMode: String(window.__spotxLabRuntimeMode || ""),
        documentMode: document.documentElement.getAttribute("data-studify-mode") || "",
        spotifyOfflineMode: document.documentElement.getAttribute("data-spotify-offline-mode") || "",
        buttonCount: document.querySelectorAll("[data-studify-mode-toggle]").length,
        button: button && {
          mode: button.getAttribute("data-studify-mode"),
          ariaLabel: button.getAttribute("aria-label"),
          title: button.title,
          pointerEvents: getComputedStyle(button).pointerEvents,
          webkitAppRegion: String(
            buttonStyle.webkitAppRegion ||
            buttonStyle.getPropertyValue("-webkit-app-region") ||
            ""
          ),
          rect: rect && {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height
          }
        },
        hitTarget: describe(hit),
        hitInsideButton: Boolean(button && hit && (hit === button || button.contains(hit))),
        overlappingDragRegions: hitStack
          .filter((element) => appRegion(element) === "drag")
          .map(describe),
        estimatedScreenCenter: center && {
          x: Math.round(
            Number(screenX || 0) +
            center.x * Number(outerWidth || innerWidth) / Number(innerWidth || 1)
          ),
          y: Math.round(
            Number(screenY || 0) +
            center.y * Number(outerHeight || innerHeight) / Number(innerHeight || 1)
          )
        }
      };
    };
    const before = snapshot();
    let result = null;
    if (${JSON.stringify(action)} === "click") {
      const button = document.querySelector("[data-studify-mode-toggle]");
      if (!button) throw new Error("Studify mode toggle button was not found");
      button.click();
      result = "dispatched";
    }
    else if (${JSON.stringify(action)} === "toggle") {
      result = await window.__studifyBridge.toggleStudifyMode();
    }
    else if (${JSON.stringify(action)} === "set-online") {
      result = await window.__studifyBridge.setStudifyMode("online");
    }
    else if (${JSON.stringify(action)} === "set-offline") {
      result = await window.__studifyBridge.setStudifyMode("offline");
    }
    if (${JSON.stringify(action)} !== "inspect") {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return { action: ${JSON.stringify(action)}, result, before, after: snapshot() };
  })()`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const target = await findSpotifyTarget(options.port);
  if (!target) throw new Error("No Spotify page target found");
  const report = await evaluate(target, probeExpression(options.action));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`[studify-macos-probe] ${error && error.stack || error}\n`);
  process.exitCode = 1;
});
