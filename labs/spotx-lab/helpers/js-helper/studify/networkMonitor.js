(function installStudifyNetworkMonitor(global) {
  if (!global || global.__studifyNetworkMonitor && global.__studifyNetworkMonitor.version === "1.1.0") {
    return;
  }

  const fixture = global.__studifyEmbeddedFixture || {};
  const runtimeConfig = fixture.studifyRuntimeConfig || {};
  const monitorConfig = runtimeConfig.networkMonitor || {};
  const enabled = monitorConfig.enabled !== false;
  const healthUrl = monitorConfig.healthUrl || "https://api.spotify.com/v1/?studify_network_probe=1";
  const intervalMs = Math.max(1500, Number(monitorConfig.intervalMs || 5000));
  const timeoutMs = Math.max(400, Number(monitorConfig.timeoutMs || 1200));
  const failThreshold = Math.max(1, Number(monitorConfig.failThreshold || 2));
  const recoverThreshold = Math.max(1, Number(monitorConfig.recoverThreshold || 2));

  const state = {
    enabled: enabled,
    online: true,
    failureCount: 0,
    successCount: 0,
    lastCheckedAt: "",
    lastError: "",
    timer: null,
    inFlight: false
  };

  function modeStore() {
    return global.__studifyModeStore || null;
  }

  function offlineSignalState() {
    try {
      const signal = global.__studifyOfflineSignal;
      return signal && typeof signal.getState === "function" ? signal.getState() : null;
    } catch (_) {
      return null;
    }
  }

  function simulatedOfflineSignalActive() {
    const signalState = offlineSignalState();
    return Boolean(signalState && signalState.active && signalState.physicalOnline !== false);
  }

  function publish() {
    try {
      global.dispatchEvent(new CustomEvent("studify:networkchange", {
        detail: {
          online: state.online,
          failureCount: state.failureCount,
          successCount: state.successCount,
          lastCheckedAt: state.lastCheckedAt,
          lastError: state.lastError
        }
      }));
    } catch (_) {}
  }

  function updateStore() {
    const store = modeStore();
    if (!store || typeof store.setNetworkOnline !== "function") return;
    if (simulatedOfflineSignalActive()) {
      store.setNetworkOnline(true, "");
      return;
    }
    store.setNetworkOnline(state.online, state.online ? "" : "studify-network-probe");
  }

  function recordProbeResult(ok, errorMessage) {
    state.lastCheckedAt = new Date().toISOString();
    state.lastError = ok ? "" : String(errorMessage || "probe-failed").slice(0, 180);

    if (ok) {
      state.successCount += 1;
      state.failureCount = 0;
      if (!state.online && state.successCount >= recoverThreshold) {
        state.online = true;
        updateStore();
        publish();
      }
      return state.online;
    }

    state.failureCount += 1;
    state.successCount = 0;
    if (state.online && state.failureCount >= failThreshold) {
      state.online = false;
      updateStore();
      publish();
    }
    return state.online;
  }

  function timeoutSignal() {
    if (!global.AbortController) return { signal: undefined, cancel: function noop() {} };
    const controller = new AbortController();
    const timer = global.setTimeout(function abortProbe() {
      try { controller.abort(); } catch (_) {}
    }, timeoutMs);
    return {
      signal: controller.signal,
      cancel: function cancel() {
        try { global.clearTimeout(timer); } catch (_) {}
      }
    };
  }

  function buildProbeUrl() {
    const separator = healthUrl.indexOf("?") >= 0 ? "&" : "?";
    return healthUrl + separator + "_studify_t=" + Date.now();
  }

  function probeOnce() {
    if (!state.enabled || state.inFlight || typeof global.fetch !== "function") {
      return Promise.resolve(state.online);
    }
    if (simulatedOfflineSignalActive()) {
      state.online = true;
      state.failureCount = 0;
      state.successCount += 1;
      state.lastCheckedAt = new Date().toISOString();
      state.lastError = "";
      updateStore();
      publish();
      return Promise.resolve(true);
    }

    state.inFlight = true;
    const timeout = timeoutSignal();
    return Promise.resolve()
      .then(function fetchProbe() {
        return global.fetch(buildProbeUrl(), {
          method: "GET",
          cache: "no-store",
          credentials: "omit",
          mode: "no-cors",
          signal: timeout.signal
        });
      })
      .then(function probeSucceeded() {
        timeout.cancel();
        return recordProbeResult(true, "");
      })
      .catch(function probeFailed(error) {
        timeout.cancel();
        return recordProbeResult(false, error && error.message || error);
      })
      .then(function done(result) {
        state.inFlight = false;
        return result;
      });
  }

  function start() {
    if (!state.enabled || state.timer || !global.setInterval) return;
    global.setTimeout(probeOnce, Math.min(1500, intervalMs));
    state.timer = global.setInterval(probeOnce, intervalMs);
  }

  function stop() {
    if (!state.timer) return;
    try { global.clearInterval(state.timer); } catch (_) {}
    state.timer = null;
  }

  global.__studifyNetworkMonitor = {
    version: "1.1.0",
    start: start,
    stop: stop,
    probeOnce: probeOnce,
    recordProbeResult: recordProbeResult,
    getState: function getState() {
      return {
        enabled: state.enabled,
        online: state.online,
        failureCount: state.failureCount,
        successCount: state.successCount,
        lastCheckedAt: state.lastCheckedAt,
        lastError: state.lastError,
        healthUrl: healthUrl,
        intervalMs: intervalMs,
        timeoutMs: timeoutMs,
        failThreshold: failThreshold,
        recoverThreshold: recoverThreshold
      };
    }
  };

  if (global.document && global.document.readyState === "loading") {
    global.document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})(window);
