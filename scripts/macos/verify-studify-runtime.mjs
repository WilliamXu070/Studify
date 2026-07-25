#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const options = {
    port: 9223,
    fingerprint: "",
    timeoutMs: 30000,
    output: ""
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) throw new Error(`${token} requires a value`);
      index += 1;
      return argv[index];
    };
    if (token === "--port") options.port = Number(next());
    else if (token === "--fingerprint") options.fingerprint = next();
    else if (token === "--timeout-ms") options.timeoutMs = Number(next());
    else if (token === "--output") options.output = path.resolve(next());
    else throw new Error(`Unsupported argument: ${token}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error("Invalid CDP port");
  if (!options.fingerprint) throw new Error("--fingerprint is required");
  return options;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function findSpotifyTarget(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
  if (!response.ok) throw new Error(`CDP endpoint returned ${response.status}`);
  const targets = await response.json();
  return targets.find((target) =>
    target &&
    target.type === "page" &&
    target.webSocketDebuggerUrl &&
    /spotify|xpui/i.test(`${target.title || ""} ${target.url || ""}`)
  ) || targets.find((target) => target && target.type === "page" && target.webSocketDebuggerUrl);
}

function evaluate(target, expression, timeoutMs = 5000) {
  if (typeof WebSocket !== "function") {
    throw new Error("This verification requires Node.js with the built-in WebSocket API (Node 22 or newer).");
  }
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    const requestId = 1;
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error("CDP Runtime.evaluate timed out"));
    }, timeoutMs);
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({
        id: requestId,
        method: "Runtime.evaluate",
        params: {
          expression,
          returnByValue: true,
          awaitPromise: true
        }
      }));
    });
    socket.addEventListener("message", (event) => {
      let payload;
      try {
        payload = JSON.parse(String(event.data || ""));
      }
      catch {
        return;
      }
      if (payload.id !== requestId) return;
      clearTimeout(timeout);
      socket.close();
      if (payload.error) reject(new Error(payload.error.message || "CDP evaluation failed"));
      else if (payload.result && payload.result.exceptionDetails) {
        reject(new Error(payload.result.exceptionDetails.text || "CDP expression threw"));
      }
      else resolve(payload.result && payload.result.result && payload.result.result.value);
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("CDP WebSocket connection failed"));
    });
  });
}

function readinessExpression(expectedFingerprint) {
  return `(() => {
    const platform = window.Spicetify && window.Spicetify.Platform || {};
    const helper = window.__studifyBridge;
    const localFiles = window.__studifyNativeLocalFiles;
    const actualFingerprint = String(window.__studifyHelperFingerprint || "");
    return {
      ok: Boolean(
        actualFingerprint === ${JSON.stringify(expectedFingerprint)} &&
        helper &&
        localFiles &&
        platform.LocalFilesAPI &&
        platform.PlayerAPI &&
        platform.ConnectAPI &&
        platform.History
      ),
      helperFingerprint: actualFingerprint,
      expectedFingerprint: ${JSON.stringify(expectedFingerprint)},
      spicetify: Boolean(window.Spicetify),
      bridge: Boolean(helper),
      nativeLocalFiles: Boolean(localFiles),
      localFilesApi: Boolean(platform.LocalFilesAPI),
      playerApi: Boolean(platform.PlayerAPI),
      connectApi: Boolean(platform.ConnectAPI),
      historyApi: Boolean(platform.History),
      platformData: platform.PlatformData || null,
      mode: window.__studifyModeStore && window.__studifyModeStore.get
        ? window.__studifyModeStore.get()
        : String(window.__spotxLabRuntimeMode || ""),
      localFilesState: localFiles && localFiles.getState ? localFiles.getState() : null
    };
  })()`;
}

async function verify(options) {
  const startedAt = Date.now();
  let lastError = "";
  let lastState = null;
  while (Date.now() - startedAt < options.timeoutMs) {
    try {
      const target = await findSpotifyTarget(options.port);
      if (!target) throw new Error("No Spotify page target found");
      lastState = await evaluate(target, readinessExpression(options.fingerprint));
      if (lastState && lastState.ok) {
        return {
          ok: true,
          checkedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAt,
          target: { id: target.id, title: target.title, url: target.url },
          ...lastState
        };
      }
      lastError = "Spotify renderer is mounted but Studify capabilities are not ready";
    }
    catch (error) {
      lastError = String(error && error.message || error);
    }
    await delay(500);
  }
  return {
    ok: false,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    failureReason: lastError || "runtime-readiness-timeout",
    state: lastState
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const report = await verify(options);
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (options.output) {
    fs.mkdirSync(path.dirname(options.output), { recursive: true });
    fs.writeFileSync(options.output, json);
  }
  process.stdout.write(json);
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`[studify-macos-verify] ${error && error.stack || error}\n`);
  process.exitCode = 1;
});
