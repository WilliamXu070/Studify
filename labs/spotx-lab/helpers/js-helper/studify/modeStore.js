(function installStudifyModeStore(global) {
  if (!global) {
    return;
  }

  const fixture = global.__studifyEmbeddedFixture || {};
  const configuredMode = fixture.studifyRuntimeConfig && fixture.studifyRuntimeConfig.mode;
  const storageKey = "studify-mode";

  function isValidMode(value) {
    return value === "online" || value === "offline";
  }

  function readStoredMode() {
    try {
      const value = global.sessionStorage && global.sessionStorage.getItem(storageKey);
      if (isValidMode(value)) return value;
    } catch (_) {}
    return "";
  }

  function writeStoredMode(value) {
    try {
      if (global.sessionStorage) global.sessionStorage.setItem(storageKey, value);
    } catch (_) {}
  }

  function browserReportsOffline() {
    try {
      if (global.__studifyOfflineSignal && typeof global.__studifyOfflineSignal.isPhysicalOffline === "function") {
        return global.__studifyOfflineSignal.isPhysicalOffline();
      }
      return Boolean(global.navigator && global.navigator.onLine === false);
    } catch (_) {
      return false;
    }
  }

  function simulatedOfflineSignalActive() {
    try {
      const signal = global.__studifyOfflineSignal;
      const state = signal && typeof signal.getState === "function" ? signal.getState() : null;
      return Boolean(state && state.active);
    } catch (_) {
      return false;
    }
  }

  function appReportsOffline() {
    try {
      const simulatedOffline = simulatedOfflineSignalActive();
      if (!simulatedOffline && global.__spotxLabRuntimeMode === "offline") return "spotx-runtime";
      if (!simulatedOffline && (global.__spotifyOfflineMode === true || global.__spotxNativeOfflineMode === true)) return "spotify-native";
      const fixture = global.__spotxOfflineFixtures || {};
      if (fixture.forceOffline === true || fixture.runtimeMode === "offline") return "spotx-fixture";
      const documentMode = global.document && global.document.documentElement && (
        global.document.documentElement.getAttribute("data-spotx-lab-runtime-mode") ||
        global.document.documentElement.getAttribute("data-studify-runtime-mode") ||
        global.document.documentElement.getAttribute("data-spotify-offline-mode")
      );
      if (!simulatedOffline && (documentMode === "offline" || documentMode === "true")) return "document-runtime";
    } catch (_) {}
    return "";
  }

  let activeNetworkOfflineReason = "";

  function isNetworkLockReason(reason) {
    return reason === "network-offline" || reason === "studify-network-probe";
  }

  function forcedOfflineReason() {
    if (browserReportsOffline()) return "network-offline";
    if (activeNetworkOfflineReason) return activeNetworkOfflineReason;
    return appReportsOffline();
  }

  if (global.__studifyModeStore && global.__studifyModeStore.version === "1.4.0") {
    if (isValidMode(configuredMode) && typeof global.__studifyModeStore.setFromConfig === "function") {
      global.__studifyModeStore.setFromConfig(configuredMode);
    }
    if (typeof global.__studifyModeStore.syncNetworkState === "function") {
      global.__studifyModeStore.syncNetworkState();
    }
    return;
  }

  let offlineLockReason = forcedOfflineReason();
  let mode = offlineLockReason
    ? "offline"
    : (isValidMode(configuredMode) ? configuredMode : (readStoredMode() || "online"));
  const listeners = [];
  let lastUserSetAt = 0;

  function syncOfflineSignal() {
    try {
      const signal = global.__studifyOfflineSignal;
      if (signal && typeof signal.setMode === "function") {
        if (mode === "offline" && browserReportsOffline() && !simulatedOfflineSignalActive()) {
          signal.setOffline(false);
        }
        else {
          signal.setMode(mode);
        }
      }
    } catch (_) {}
  }

  function publish(options) {
    if (global.document && global.document.documentElement) {
      global.document.documentElement.setAttribute("data-studify-mode", mode);
      global.document.documentElement.setAttribute("data-studify-network-offline", isNetworkLockReason(offlineLockReason) ? "true" : "false");
      global.document.documentElement.setAttribute("data-studify-offline-locked", offlineLockReason ? "true" : "false");
      global.document.documentElement.setAttribute("data-studify-offline-lock-reason", offlineLockReason || "");
    }
    listeners.slice().forEach(function notify(listener) {
      try { listener(mode); } catch (_) {}
    });
    try {
      global.dispatchEvent(new CustomEvent("studify:modechange", {
        detail: {
          mode: mode,
          networkForcedOffline: isNetworkLockReason(offlineLockReason),
          offlineLockReason: offlineLockReason
        }
      }));
    } catch (_) {}
    if (!(options && options.skipOfflineSignal === true)) {
      syncOfflineSignal();
    }
  }

  function set(nextMode, options) {
    const normalized = nextMode === "offline" ? "offline" : "online";
    const fromConfig = options && options.fromConfig === true;
    const fromNetwork = options && options.fromNetwork === true;

    if (!fromConfig && !fromNetwork) {
      lastUserSetAt = Date.now();
    }

    if (offlineLockReason && normalized === "online") {
      mode = "offline";
      writeStoredMode(mode);
      publish();
      return mode;
    }

    mode = normalized;
    writeStoredMode(mode);
    publish();
    return mode;
  }

  function setFromConfig(nextMode) {
    if (!isValidMode(nextMode)) {
      publish();
      return mode;
    }
    if (lastUserSetAt && Date.now() - lastUserSetAt < 60000) {
      publish();
      return mode;
    }
    return set(nextMode, { fromConfig: true });
  }

  function syncForcedOfflineState() {
    const detectedOfflineLockReason = forcedOfflineReason();
    const nextOfflineLockReason = offlineLockReason === "network-offline" && !detectedOfflineLockReason
      ? "network-offline"
      : detectedOfflineLockReason;
    if (nextOfflineLockReason === offlineLockReason) {
      return mode;
    }

    offlineLockReason = nextOfflineLockReason;
    if (offlineLockReason) {
      return set("offline", { fromNetwork: true });
    }

    publish();
    return mode;
  }

  function setNetworkOnline(isOnline, reason) {
    activeNetworkOfflineReason = isOnline ? "" : (reason || "studify-network-probe");
    return syncForcedOfflineState();
  }

  function handleNativeOffline() {
    if (simulatedOfflineSignalActive()) return mode;
    offlineLockReason = "network-offline";
    mode = "offline";
    writeStoredMode(mode);
    publish({ skipOfflineSignal: true });
    return mode;
  }

  function handleNativeOnline() {
    if (simulatedOfflineSignalActive()) return mode;
    if (offlineLockReason === "network-offline") {
      offlineLockReason = forcedOfflineReason();
    }
    publish({ skipOfflineSignal: true });
    return mode;
  }

  function subscribe(listener) {
    if (typeof listener !== "function") {
      return function noop() {};
    }
    listeners.push(listener);
    return function unsubscribe() {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    };
  }

  global.__studifyModeStore = {
    version: "1.4.0",
    get: function get() { return mode; },
    set: set,
    setFromConfig: setFromConfig,
    toggle: function toggle() { return set(mode === "offline" ? "online" : "offline"); },
    subscribe: subscribe,
    setNetworkOnline: setNetworkOnline,
    syncNetworkState: syncForcedOfflineState,
    syncForcedOfflineState: syncForcedOfflineState,
    isNetworkForcedOffline: function isNetworkForcedOffline() { return isNetworkLockReason(offlineLockReason); },
    isOnlineLocked: function isOnlineLocked() { return Boolean(offlineLockReason); },
    getLockReason: function getLockReason() { return offlineLockReason || ""; }
  };

  if (global.addEventListener) {
    global.addEventListener("offline", handleNativeOffline);
    global.addEventListener("online", handleNativeOnline);
    global.addEventListener("studify:runtimechange", syncForcedOfflineState);
    global.addEventListener("studify:offlinechange", syncForcedOfflineState);
  }

  writeStoredMode(mode);
  publish();
})(window);
