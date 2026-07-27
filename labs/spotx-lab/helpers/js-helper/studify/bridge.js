(function installStudifyBridge(global) {
  const VERSION = "1.3.2";
  const MAC_GESTURE_PROPERTY = "__studifyMacModeToggleTransaction";
  const MAC_EVENT_PROPERTY = "__studifyMacModeToggleHandled";
  if (!global || global.__studifyBridge && global.__studifyBridge.version === VERSION) {
    return;
  }

  function runtimeConfig() {
    return global.__studifyEmbeddedFixture && global.__studifyEmbeddedFixture.studifyRuntimeConfig || {};
  }

  function isMacRuntime() {
    return String(runtimeConfig().platform || "").trim().toLowerCase() === "macos";
  }

  function preferReactPatch() {
    return false;
  }

  function ensureStyle() {
    if (document.getElementById("studify-bridge-style")) return;
    const style = document.createElement("style");
    style.id = "studify-bridge-style";
    style.textContent = [
      "[data-studify-react-toggle-host='true']{position:fixed!important;top:14px!important;right:238px!important;z-index:2147483601!important;pointer-events:auto!important;isolation:isolate!important;}",
      "[data-studify-mode-toggle]{position:relative;z-index:2147483602;border:0;border-radius:999px;width:34px;height:34px;min-width:34px;display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:pointer;pointer-events:auto;background:#1ed760;color:#000;box-shadow:0 4px 14px rgba(0,0,0,.32);transition:transform .12s ease,background .12s ease,color .12s ease;}",
      "[data-studify-mode-toggle][data-studify-mode='offline']{background:#1f6feb;color:#fff;}",
      "[data-studify-mode-toggle]:hover{transform:scale(1.04);}",
      "[data-studify-mode-toggle] svg{width:20px;height:20px;display:block;fill:currentColor;}",
      "[data-studify-mode-toggle][data-studify-dom-toggle='true']{position:fixed;top:14px;right:238px;z-index:2147483602;box-shadow:0 4px 14px rgba(0,0,0,.32);}",
      "[data-studify-status]{position:fixed;right:18px;bottom:142px;z-index:2147483600;max-width:280px;border-radius:12px;padding:10px 12px;background:rgba(0,0,0,.82);color:#fff;font:600 12px/1.35 sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);}"
    ].join("\n");
    document.head.appendChild(style);
  }

  function setStatus(message) {
    let status = document.querySelector("[data-studify-status]");
    if (!message) {
      if (status) status.remove();
      return;
    }
    if (!status) {
      status = document.createElement("div");
      status.setAttribute("data-studify-status", "true");
      document.body.appendChild(status);
    }
    status.textContent = message;
  }

  function ensurePlaylistIconCache() {
    if (global.__studifyPlaylistIconCache && typeof global.__studifyPlaylistIconCache.start === "function") {
      global.__studifyPlaylistIconCache.start();
    }
  }

  function iconSvg(mode) {
    if (mode === "online") {
      return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3.5a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 1.5c1.06 0 2.03 1.08 2.58 2.8H9.42C9.97 6.08 10.94 5 12 5m-3.02 4.3h6.04c.13.65.2 1.36.2 2.2s-.07 1.55-.2 2.2H8.98a11 11 0 0 1-.2-2.2c0-.84.07-1.55.2-2.2M5 12c0-.78.13-1.53.38-2.2h3.07a12.6 12.6 0 0 0 0 4.4H5.38A6.9 6.9 0 0 1 5 12m1.24 3.7h2.78c.31 1.18.8 2.15 1.42 2.82a7.05 7.05 0 0 1-4.2-2.82M12 20c-1.06 0-2.03-1.08-2.58-2.8h5.16C14.03 18.92 13.06 20 12 20m1.56-1.48c.62-.67 1.11-1.84 1.42-3.02h2.78a7.05 7.05 0 0 1-4.2 3.02M15.55 14.2c.08-.7.12-1.43.12-2.2s-.04-1.5-.12-2.2h3.07c.25.67.38 1.42.38 2.2s-.13 1.53-.38 2.2z"></path></svg>';
    }
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3.5a9 9 0 0 1 8.18 12.75l-1.15-1.15c.3-.95.36-1.96.17-2.94H16.3l-1.5-1.5h3.78a6.9 6.9 0 0 0-.42-1.16h-4.52l-1.5-1.5h5.4A7.02 7.02 0 0 0 12 5c-1.06 0-2.03 1.08-2.58 2.8h1.7l1.5 1.5H8.98c-.09.44-.15.9-.18 1.4L6.95 8.85c.08-.3.17-.58.27-.85H5.38a6.9 6.9 0 0 0-.2 4.06l-1.21-1.21A9 9 0 0 1 12 3.5M2.72 3.78l1.06-1.06 18 18-1.06 1.06-3.03-3.03A8.96 8.96 0 0 1 12 21.5a9 9 0 0 1-8.18-12.75zM6.1 11.9A6.95 6.95 0 0 0 12 20c1.06 0 2.03-1.08 2.58-2.8H9.42c.18.56.4 1.04.66 1.44L6.1 14.66a13 13 0 0 1-.1-1.66c0-.38.02-.75.06-1.1m2.57 2.57 1.73 1.73h4.3c.11-.46.2-.95.25-1.5H8.98a7.9 7.9 0 0 1-.31-.23"></path></svg>';
  }

  function getStudifyMode() {
    if (global.__studifyModeStore && typeof global.__studifyModeStore.syncForcedOfflineState === "function") {
      global.__studifyModeStore.syncForcedOfflineState();
    }
    return global.__studifyModeStore ? global.__studifyModeStore.get() : "online";
  }

  function applyMode(nextMode) {
    const normalized = nextMode === "offline" ? "offline" : "online";
    if (!global.__studifyModeStore) return Promise.resolve("online");
    if (normalized === "online" && typeof global.__studifyModeStore.isOnlineLocked === "function" && global.__studifyModeStore.isOnlineLocked()) {
      const lockedMode = global.__studifyModeStore.set("offline");
      setStatus("Network offline: Studify is locked in offline mode.");
      global.setTimeout(function clear() { setStatus(""); }, 1800);
      return Promise.resolve(lockedMode);
    }
    const mode = global.__studifyModeStore.set(normalized);
    return Promise.resolve(mode).then(function done(appliedMode) {
      setStatus("Studify mode: " + mode);
      global.setTimeout(function clear() { setStatus(""); }, 1600);
      return appliedMode;
    });
  }

  function setStudifyMode(mode) {
    return applyMode(mode);
  }

  function toggleStudifyMode() {
    try {
      const signal = global.__studifyOfflineSignal;
      if (signal && typeof signal.markToggleClicked === "function") signal.markToggleClicked();
    }
    catch (_) {}
    return applyMode(getStudifyMode() === "offline" ? "online" : "offline");
  }

  function updateToggleElement(button) {
    if (!button) return;
    const mode = getStudifyMode();
    const locked = global.__studifyModeStore && typeof global.__studifyModeStore.isOnlineLocked === "function" && global.__studifyModeStore.isOnlineLocked();
    const nextMode = locked ? "offline" : (mode === "offline" ? "online" : "offline");
    button.setAttribute("data-studify-mode", mode);
    button.setAttribute("data-studify-online-locked", locked ? "true" : "false");
    button.setAttribute("aria-label", locked
      ? "Studify offline mode. Network is offline, online mode is locked."
      : "Studify " + mode + " mode. Switch to " + nextMode + " mode.");
    button.title = locked
      ? "Network offline. Studify cannot switch to online mode until the network returns."
      : "Studify " + mode + " mode. Click to switch to " + nextMode + ".";
    button.innerHTML = iconSvg(mode);
  }

  function stopModeEvent(event, immediate) {
    if (event && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
    if (event && typeof event.stopPropagation === "function") {
      event.stopPropagation();
    }
    if (
      immediate &&
      event &&
      typeof event.stopImmediatePropagation === "function"
    ) {
      event.stopImmediatePropagation();
    }
  }

  function claimMacModeEvent(event) {
    if (!event || typeof event !== "object") return true;
    try {
      if (event[MAC_EVENT_PROPERTY] === true) return false;
      Object.defineProperty(event, MAC_EVENT_PROPERTY, {
        configurable: true,
        value: true
      });
      return true;
    }
    catch (_) {
      try {
        if (event[MAC_EVENT_PROPERTY] === true) return false;
        event[MAC_EVENT_PROPERTY] = true;
      }
      catch (_) {}
      return true;
    }
  }

  function beginMacModeGesture(button, event) {
    if (!claimMacModeEvent(event)) return false;
    const transaction = button && button[MAC_GESTURE_PROPERTY] || {
      gestureActive: false,
      suppressNextClick: false
    };
    if (transaction.gestureActive) return false;
    transaction.suppressNextClick = false;
    transaction.gestureActive = true;
    if (button) button[MAC_GESTURE_PROPERTY] = transaction;
    return true;
  }

  function completeMacModeGesture(button, event) {
    if (!claimMacModeEvent(event)) return;
    const transaction = button && button[MAC_GESTURE_PROPERTY];
    if (!transaction || transaction.gestureActive !== true) return;
    transaction.gestureActive = false;
    transaction.suppressNextClick = true;
  }

  function finishMacModeGesture(button, event) {
    if (!claimMacModeEvent(event)) return false;
    const transaction = button && button[MAC_GESTURE_PROPERTY];
    if (transaction && transaction.gestureActive === true) {
      transaction.gestureActive = false;
      transaction.suppressNextClick = false;
      return false;
    }
    if (transaction && transaction.suppressNextClick === true) {
      transaction.suppressNextClick = false;
      return false;
    }
    return true;
  }

  function cancelMacModeGesture(button, event) {
    if (!claimMacModeEvent(event)) return;
    const transaction = button && button[MAC_GESTURE_PROPERTY];
    if (!transaction) return;
    transaction.gestureActive = false;
    transaction.suppressNextClick = false;
  }

  function ensureButton() {
    if (!document.body || !global.__studifyModeStore) return;
    ensureStyle();
    let button = document.querySelector("[data-studify-mode-toggle][data-studify-dom-toggle='true']");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-studify-mode-toggle", "true");
      button.setAttribute("data-studify-dom-toggle", "true");
      button.addEventListener("pointerdown", function onModePointerDown(event) {
        const mac = isMacRuntime();
        stopModeEvent(event, mac);
        if (mac && !beginMacModeGesture(button, event)) return;
        toggleStudifyMode().then(function () { updateToggleElement(button); });
      }, true);
      button.addEventListener("pointerup", function onModePointerUp(event) {
        if (!isMacRuntime()) return;
        stopModeEvent(event, true);
        completeMacModeGesture(button, event);
      }, true);
      button.addEventListener("pointercancel", function onModePointerCancel(event) {
        if (!isMacRuntime()) return;
        stopModeEvent(event, true);
        cancelMacModeGesture(button, event);
      }, true);
      button.addEventListener("click", function onModeClick(event) {
        const mac = isMacRuntime();
        stopModeEvent(event, mac);
        if (mac && finishMacModeGesture(button, event)) {
          toggleStudifyMode().then(function () { updateToggleElement(button); });
        }
      }, true);
      document.body.appendChild(button);
    }
    updateToggleElement(button);
  }

  function ensureDelayedFallback() {
    ensurePlaylistIconCache();
    if (!preferReactPatch()) {
      ensureButton();
      return;
    }
    global.setTimeout(function fallbackIfReactPatchMissed() {
      if (!document.querySelector("[data-studify-mode-toggle]")) {
        ensureButton();
      }
    }, 2500);
  }

  function probeContext() {
    return {
      href: String(location.href || ""),
      title: String(document.title || ""),
      heading: (document.querySelector("h1") && document.querySelector("h1").textContent || "").trim()
    };
  }

  global.__studifyBridge = {
    version: VERSION,
    ensureButton: ensureButton,
    ensureStyle: ensureStyle,
    probeContext: probeContext,
    setStatus: setStatus,
    getStudifyMode: getStudifyMode,
    setStudifyMode: setStudifyMode,
    toggleStudifyMode: toggleStudifyMode,
    updateToggleElement: updateToggleElement,
    iconSvg: iconSvg,
    preferReactPatch: preferReactPatch,
    ensurePlaylistIconCache: ensurePlaylistIconCache
  };

  if (global.__studifyModeStore) {
    global.__studifyModeStore.subscribe(function onModeChange() {
      document.querySelectorAll("[data-studify-mode-toggle]").forEach(updateToggleElement);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensureDelayedFallback, { once: true });
  } else {
    ensureDelayedFallback();
  }
})(window);
