(function installStudifyModeStore(global) {
  if (!global || global.__studifyModeStore && global.__studifyModeStore.version === "1.0.0") {
    return;
  }

  const fixture = global.__studifyEmbeddedFixture || {};
  const configuredMode = fixture.studifyRuntimeConfig && fixture.studifyRuntimeConfig.mode;
  const storageKey = "studify-mode";

  function readStoredMode() {
    try {
      const value = global.sessionStorage && global.sessionStorage.getItem(storageKey);
      if (value === "online" || value === "offline") return value;
    } catch (_) {}
    return "";
  }

  let mode = readStoredMode() || (configuredMode === "offline" ? "offline" : "online");
  const listeners = [];

  function publish() {
    if (global.document && global.document.documentElement) {
      global.document.documentElement.setAttribute("data-studify-mode", mode);
    }
    listeners.slice().forEach(function notify(listener) {
      try { listener(mode); } catch (_) {}
    });
    try {
      global.dispatchEvent(new CustomEvent("studify:modechange", { detail: { mode: mode } }));
    } catch (_) {}
  }

  function set(nextMode) {
    const normalized = nextMode === "offline" ? "offline" : "online";
    if (normalized === mode) {
      publish();
      return mode;
    }
    mode = normalized;
    try {
      if (global.sessionStorage) global.sessionStorage.setItem(storageKey, mode);
    } catch (_) {}
    publish();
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
    version: "1.0.0",
    get: function get() { return mode; },
    set: set,
    subscribe: subscribe
  };

  publish();
})(window);
