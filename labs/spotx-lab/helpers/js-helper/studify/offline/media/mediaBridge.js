(function installStudifyOfflineMediaBridge(global) {
  "use strict";

  if (!global || global.__studifyOfflineMediaBridge) return;

  function createMediaBridge(options) {
    const opts = options || {};
    const session = global.navigator && global.navigator.mediaSession || null;
    const config = global.__studifyEmbeddedFixture && global.__studifyEmbeddedFixture.studifyRuntimeConfig || {};
    const baseUrl = String(config.windowsMediaBridgeBaseUrl || "http://127.0.0.1:43880").replace(/\/+$/, "");
    const actions = ["play", "pause", "nexttrack", "previoustrack", "seekto", "seekbackward", "seekforward"];
    let active = false;
    let pollTimer = null;
    let commandSeq = 0;
    let onAction = null;
    let lastStateSignature = "";
    const status = {
      version: "1.0.0",
      mediaSessionAvailable: Boolean(session),
      mediaSessionInstalled: false,
      windowsBridgePolling: false,
      lastCommandSeq: 0,
      lastError: "",
      updatedAt: 0
    };

    function route(action, details) {
      if (!active || typeof onAction !== "function") return false;
      const mapped = action === "nexttrack" ? "next" : action === "previoustrack" ? "previous" : action;
      onAction(mapped, details || {});
      return true;
    }

    function installMediaSessionHandlers() {
      if (!session || typeof session.setActionHandler !== "function") return;
      actions.forEach(function install(action) {
        try {
          session.setActionHandler(action, function handle(details) { route(action, details); });
        } catch (_) {}
      });
      status.mediaSessionInstalled = true;
    }

    function post(path, payload) {
      if (typeof global.fetch !== "function") return Promise.resolve(false);
      return global.fetch(baseUrl + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload || {})
      }).then(function posted(response) { return Boolean(response && response.ok); }).catch(function failed(error) {
        status.lastError = error && error.message || String(error);
        return false;
      });
    }

    function sync(track, snapshot) {
      const next = snapshot || {};
      if (session) {
        try {
          session.metadata = track ? new global.MediaMetadata({
            title: String(track.title || track.name || ""),
            artist: String(track.artists || ""),
            album: String(track.album || ""),
            artwork: track.imageUrl ? [{ src: String(track.imageUrl) }] : []
          }) : null;
        } catch (_) {}
        try { session.playbackState = next.isPlaying ? "playing" : "paused"; } catch (_) {}
      }
      const payload = {
        mode: active ? "offline" : "online",
        title: String(track && (track.title || track.name) || ""),
        artist: String(track && track.artists || ""),
        album: String(track && track.album || ""),
        artwork: String(track && track.imageUrl || ""),
        isPlaying: Boolean(next.isPlaying),
        positionMs: Number(next.audioCurrentTimeMs || next.positionMs || 0),
        durationMs: Number(next.durationMs || 0)
      };
      const signature = JSON.stringify(payload);
      if (signature !== lastStateSignature) {
        lastStateSignature = signature;
        post("/state", payload);
      }
      status.updatedAt = Date.now();
      global.__studifyMediaSessionDebug = Object.assign({}, status, payload);
    }

    function poll() {
      if (!active || typeof global.fetch !== "function") return;
      global.fetch(baseUrl + "/commands?since=" + encodeURIComponent(String(commandSeq)))
        .then(function parse(response) { return response && response.ok ? response.json() : null; })
        .then(function apply(payload) {
          const commands = payload && Array.isArray(payload.commands) ? payload.commands : [];
          commands.forEach(function applyCommand(command) {
            const seq = Number(command && command.seq || 0);
            if (seq > commandSeq) commandSeq = seq;
            route(String(command && command.action || ""), command && command.details || {});
          });
          status.lastCommandSeq = commandSeq;
          status.updatedAt = Date.now();
        })
        .catch(function failed(error) { status.lastError = error && error.message || String(error); });
    }

    function activate(callback) {
      active = true;
      onAction = callback;
      installMediaSessionHandlers();
      if (!pollTimer && typeof global.setInterval === "function") {
        pollTimer = global.setInterval(poll, 500);
        status.windowsBridgePolling = true;
      }
      return Object.assign({}, status);
    }

    function deactivate() {
      active = false;
      onAction = null;
      if (pollTimer && typeof global.clearInterval === "function") global.clearInterval(pollTimer);
      pollTimer = null;
      status.windowsBridgePolling = false;
      lastStateSignature = "";
      if (session) {
        try { session.metadata = null; } catch (_) {}
        try { session.playbackState = "none"; } catch (_) {}
      }
      post("/state", { mode: "online", isPlaying: false });
      return Object.assign({}, status);
    }

    return {
      version: "1.0.0",
      activate: activate,
      deactivate: deactivate,
      getStatus: function getStatus() { return Object.assign({}, status); },
      sync: sync
    };
  }

  global.__studifyOfflineMediaBridge = { version: "1.0.0", createMediaBridge: createMediaBridge };
})(typeof window !== "undefined" ? window : globalThis);
