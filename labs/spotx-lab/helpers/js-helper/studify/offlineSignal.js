(function installStudifyOfflineSignal(global) {
  if (!global || (global.__studifyOfflineSignal && global.__studifyOfflineSignal.version === "1.1.0")) {
    return;
  }

  const doc = global.document;
  const native = {
    fetch: global.fetch,
    WebSocket: global.WebSocket,
    xhrOpen: global.XMLHttpRequest && global.XMLHttpRequest.prototype && global.XMLHttpRequest.prototype.open,
    xhrSend: global.XMLHttpRequest && global.XMLHttpRequest.prototype && global.XMLHttpRequest.prototype.send,
    addEventListener: global.addEventListener,
    navigatorPrototypeDescriptor: null,
    navigatorOwnDescriptor: null
  };

  try {
    native.navigatorPrototypeDescriptor = Object.getOwnPropertyDescriptor(global.Navigator && global.Navigator.prototype, "onLine");
  } catch (_) {}
  try {
    native.navigatorOwnDescriptor = global.navigator && Object.getOwnPropertyDescriptor(global.navigator, "onLine");
  } catch (_) {}

  let active = false;
  let navigatorPatched = false;
  let listenerPatched = false;
  let networkPatched = false;
  let lastTransitionAt = 0;

  function originalNavigatorOnline() {
    try {
      if (native.navigatorOwnDescriptor && typeof native.navigatorOwnDescriptor.get === "function") {
        return native.navigatorOwnDescriptor.get.call(global.navigator) !== false;
      }
      if (native.navigatorPrototypeDescriptor && typeof native.navigatorPrototypeDescriptor.get === "function") {
        return native.navigatorPrototypeDescriptor.get.call(global.navigator) !== false;
      }
      if (native.navigatorOwnDescriptor && "value" in native.navigatorOwnDescriptor) {
        return native.navigatorOwnDescriptor.value !== false;
      }
    } catch (_) {}
    return true;
  }

  function isLocalOrBrowserUrl(url) {
    if (!url) return true;
    try {
      const parsed = new URL(String(url), global.location && global.location.href || "https://xpui.app.spotify.com/");
      const protocol = parsed.protocol.toLowerCase();
      const host = parsed.hostname.toLowerCase();
      if (protocol === "about:" || protocol === "blob:" || protocol === "chrome-extension:" || protocol === "data:" || protocol === "file:") {
        return true;
      }
      return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
    } catch (_) {
      return false;
    }
  }

  function isAllowedSpotifyShellUrl(url) {
    try {
      const parsed = new URL(String(url), global.location && global.location.href || "https://xpui.app.spotify.com/");
      return parsed.hostname.toLowerCase() === "xpui.app.spotify.com";
    } catch (_) {
      return false;
    }
  }

  function isBlockedRemoteUrl(url) {
    if (!active || isLocalOrBrowserUrl(url) || isAllowedSpotifyShellUrl(url)) return false;
    try {
      const host = new URL(String(url), global.location && global.location.href || "https://xpui.app.spotify.com/").hostname.toLowerCase();
      return host === "spotify.com" ||
        host.endsWith(".spotify.com") ||
        host === "scdn.co" ||
        host.endsWith(".scdn.co") ||
        host === "spotifycdn.com" ||
        host.endsWith(".spotifycdn.com") ||
        host.endsWith(".akamaized.net");
    } catch (_) {
      return false;
    }
  }

  function requestUrl(input) {
    if (!input) return "";
    if (typeof input === "string") return input;
    return input.url || input.href || "";
  }

  function offlineError(url) {
    return new TypeError("Studify offline signal blocked remote Spotify network request: " + String(url || ""));
  }

  function patchNavigator() {
    if (navigatorPatched || !global.navigator) return;
    const descriptor = {
      configurable: true,
      get: function getStudifyOfflineNavigatorState() {
        return active ? false : originalNavigatorOnline();
      }
    };
    try {
      Object.defineProperty(global.Navigator && global.Navigator.prototype, "onLine", descriptor);
      navigatorPatched = true;
      return;
    } catch (_) {}
    try {
      Object.defineProperty(global.navigator, "onLine", descriptor);
      navigatorPatched = true;
    } catch (_) {}
  }

  function patchEventListeners() {
    if (listenerPatched || typeof native.addEventListener !== "function") return;
    global.addEventListener = function studifyOfflineAddEventListener(type, listener, options) {
      if (type === "online" && active) return undefined;
      return native.addEventListener.call(this, type, listener, options);
    };
    listenerPatched = true;
  }

  function patchNetwork() {
    if (networkPatched) return;
    if (typeof native.fetch === "function") {
      global.fetch = function studifyOfflineFetch(input, init) {
        const url = requestUrl(input);
        if (isBlockedRemoteUrl(url)) return Promise.reject(offlineError(url));
        return native.fetch.call(this, input, init);
      };
    }
    if (global.XMLHttpRequest && global.XMLHttpRequest.prototype && typeof native.xhrOpen === "function" && typeof native.xhrSend === "function") {
      global.XMLHttpRequest.prototype.open = function studifyOfflineXhrOpen(method, url) {
        this.__studifyOfflineSignalUrl = String(url || "");
        return native.xhrOpen.apply(this, arguments);
      };
      global.XMLHttpRequest.prototype.send = function studifyOfflineXhrSend() {
        if (isBlockedRemoteUrl(this.__studifyOfflineSignalUrl)) {
          throw offlineError(this.__studifyOfflineSignalUrl);
        }
        return native.xhrSend.apply(this, arguments);
      };
    }
    if (typeof native.WebSocket === "function") {
      const OriginalWebSocket = native.WebSocket;
      global.WebSocket = function StudifyOfflineWebSocket(url, protocols) {
        if (isBlockedRemoteUrl(url)) throw offlineError(url);
        return protocols === undefined ? new OriginalWebSocket(url) : new OriginalWebSocket(url, protocols);
      };
      global.WebSocket.prototype = OriginalWebSocket.prototype;
      Object.assign(global.WebSocket, OriginalWebSocket);
    }
    networkPatched = true;
  }

  function publish() {
    global.__spotifyOfflineMode = active;
    global.__spotxNativeOfflineMode = active;
    global.__spotxLabRuntimeMode = active ? "offline" : "online";
    if (doc && doc.documentElement) {
      doc.documentElement.setAttribute("data-spotify-offline-mode", active ? "true" : "false");
      doc.documentElement.setAttribute("data-spotx-lab-runtime-mode", active ? "offline" : "online");
      doc.documentElement.setAttribute("data-studify-offline-signal", active ? "true" : "false");
    }
  }

  function dispatchModeEvents() {
    // XPUI treats the browser's native offline event as a full application
    // transition and may replace an already-mounted playlist with its error
    // boundary. Studify owns this simulated transition, so notify only its
    // runtime listeners and leave Spotify's mounted React tree intact.
    try {
      global.dispatchEvent(new CustomEvent("studify:offlinechange", {
        detail: { offline: active, source: "studify-offline-signal" }
      }));
    } catch (_) {}
  }

  function setOffline(nextActive) {
    const normalized = nextActive === true;
    patchNavigator();
    patchEventListeners();
    patchNetwork();
    if (active === normalized) {
      publish();
      return getState();
    }
    active = normalized;
    lastTransitionAt = Date.now();
    publish();
    dispatchModeEvents();
    return getState();
  }

  function setMode(mode) {
    return setOffline(mode === "offline");
  }

  function getState() {
    return {
      version: "1.1.0",
      active,
      navigatorOnline: global.navigator ? global.navigator.onLine !== false : true,
      physicalOnline: originalNavigatorOnline(),
      runtimeMode: global.__spotxLabRuntimeMode || "",
      spotifyOfflineMode: global.__spotifyOfflineMode === true,
      nativeOfflineMode: global.__spotxNativeOfflineMode === true,
      navigatorPatched,
      listenerPatched,
      networkPatched,
      lastTransitionAt
    };
  }

  global.__studifyOfflineSignal = {
    version: "1.1.0",
    setMode,
    setOffline,
    getState,
    isPhysicalOffline: function isPhysicalOffline() {
      return originalNavigatorOnline() === false;
    },
    isBlockedRemoteUrl
  };

  publish();
})(window);
