(function installStudifyOfflineSignal(global) {
  "use strict";

  const VERSION = "2.8.1";
  if (!global || (global.__studifyOfflineSignal && global.__studifyOfflineSignal.version === VERSION)) {
    return;
  }

  const doc = global.document;
  const native = {
    fetch: global.fetch,
    WebSocket: global.WebSocket,
    xhrOpen: global.XMLHttpRequest && global.XMLHttpRequest.prototype && global.XMLHttpRequest.prototype.open,
    xhrSend: global.XMLHttpRequest && global.XMLHttpRequest.prototype && global.XMLHttpRequest.prototype.send,
    navigatorPrototypeDescriptor: null,
    navigatorOwnDescriptor: null
  };

  try {
    native.navigatorPrototypeDescriptor = Object.getOwnPropertyDescriptor(global.Navigator && global.Navigator.prototype, "onLine");
  } catch (_) {}
  try {
    native.navigatorOwnDescriptor = global.navigator && Object.getOwnPropertyDescriptor(global.navigator, "onLine");
  } catch (_) {}

  function rawNavigatorOnline() {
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

  let active = false;
  let physicalOnline = rawNavigatorOnline();
  let dispatchingSimulatedConnectivityEvent = false;
  let navigatorPatched = false;
  let networkPatched = false;
  let lastTransitionAt = 0;
  let transitionSequence = 0;
  let simulatedOfflineEventDispatched = false;
  let transitionTiming = {};
  let libraryTransitionSequence = 0;
  const remoteFetches = new Set();
  const remoteXhrs = new Set();
  const remoteSockets = new Set();
  const counts = {
    blockedFetch: 0,
    blockedXhr: 0,
    blockedWebSocket: 0,
    abortedFetch: 0,
    abortedXhr: 0,
    closedWebSocket: 0,
    nativeOfflineEvents: 0,
    nativeOnlineEvents: 0,
    suppressedOfflineEvents: 0
  };
  let lastOfflineEventSuppressionReason = "";

  function now() {
    return Date.now();
  }

  function markToggleClicked() {
    transitionTiming = {
      toggleClickedAt: now()
    };
    return transitionTiming.toggleClickedAt;
  }

  function markTiming(name) {
    transitionTiming[name] = now();
    return transitionTiming[name];
  }

  function originalNavigatorOnline() {
    return physicalOnline;
  }

  function parsedUrl(url) {
    try {
      return new URL(String(url || ""), global.location && global.location.href || "https://xpui.app.spotify.com/index.html");
    } catch (_) {
      return null;
    }
  }

  function isLocalOrBrowserUrl(url) {
    if (!url) return true;
    const parsed = parsedUrl(url);
    if (!parsed) return false;
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if (["about:", "blob:", "chrome:", "chrome-extension:", "chrome-untrusted:", "data:", "devtools:", "edge:", "file:", "resource:", "spotify:"].indexOf(protocol) >= 0) {
      return true;
    }
    return host === "localhost" ||
      host === "::1" ||
      host === "[::1]" ||
      /^127(?:\.\d{1,3}){3}$/.test(host) ||
      host.endsWith(".localhost");
  }

  function isAllowedSpotifyShellUrl(url) {
    const parsed = parsedUrl(url);
    return Boolean(parsed && parsed.hostname.toLowerCase() === "xpui.app.spotify.com");
  }

  function isRemoteUrl(url) {
    return !isLocalOrBrowserUrl(url) && !isAllowedSpotifyShellUrl(url);
  }

  function isBlockedRemoteUrl(url) {
    return active && isRemoteUrl(url);
  }

  function requestUrl(input) {
    if (!input) return "";
    if (typeof input === "string") return input;
    return input.url || input.href || "";
  }

  function offlineError(url) {
    return new TypeError("Studify offline signal blocked remote network request: " + String(url || ""));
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

  function trackedFetch(input, init, url) {
    if (typeof global.AbortController !== "function") {
      return native.fetch.call(this, input, init);
    }
    const controller = new global.AbortController();
    const originalSignal = init && init.signal || input && input.signal;
    let removeAbortListener = function noop() {};
    if (originalSignal && typeof originalSignal.addEventListener === "function") {
      const mirrorAbort = function mirrorAbort() {
        try { controller.abort(originalSignal.reason); } catch (_) { try { controller.abort(); } catch (_) {} }
      };
      if (originalSignal.aborted) mirrorAbort();
      else {
        originalSignal.addEventListener("abort", mirrorAbort, { once: true });
        removeAbortListener = function removeAbortListener() {
          try { originalSignal.removeEventListener("abort", mirrorAbort); } catch (_) {}
        };
      }
    }
    const record = { controller: controller, url: url, removeAbortListener: removeAbortListener };
    remoteFetches.add(record);
    const nextInit = Object.assign({}, init || {}, { signal: controller.signal });
    let pending;
    try {
      pending = native.fetch.call(this, input, nextInit);
    } catch (error) {
      remoteFetches.delete(record);
      removeAbortListener();
      throw error;
    }
    return Promise.resolve(pending).finally(function cleanupFetch() {
      remoteFetches.delete(record);
      removeAbortListener();
    });
  }

  function finishXhr(xhr) {
    remoteXhrs.delete(xhr);
  }

  function trackXhr(xhr) {
    if (!xhr || remoteXhrs.has(xhr)) return;
    remoteXhrs.add(xhr);
    if (typeof xhr.addEventListener === "function") {
      ["abort", "error", "loadend"].forEach(function addCleanup(type) {
        try { xhr.addEventListener(type, function cleanupXhr() { finishXhr(xhr); }, { once: true }); } catch (_) {}
      });
    }
  }

  function trackSocket(socket, url) {
    if (!socket) return socket;
    socket.__studifyOfflineSignalUrl = String(url || "");
    remoteSockets.add(socket);
    if (typeof socket.addEventListener === "function") {
      try { socket.addEventListener("close", function cleanupSocket() { remoteSockets.delete(socket); }, { once: true }); } catch (_) {}
    }
    return socket;
  }

  function patchNetwork() {
    if (networkPatched) return;
    if (typeof native.fetch === "function") {
      global.fetch = function studifyOfflineFetch(input, init) {
        const url = requestUrl(input);
        if (isBlockedRemoteUrl(url)) {
          counts.blockedFetch += 1;
          return Promise.reject(offlineError(url));
        }
        if (isRemoteUrl(url)) return trackedFetch.call(this, input, init, url);
        return native.fetch.call(this, input, init);
      };
    }
    if (global.XMLHttpRequest && global.XMLHttpRequest.prototype && typeof native.xhrOpen === "function" && typeof native.xhrSend === "function") {
      global.XMLHttpRequest.prototype.open = function studifyOfflineXhrOpen(method, url) {
        this.__studifyOfflineSignalUrl = String(url || "");
        this.__studifyOfflineSignalRemote = isRemoteUrl(url);
        return native.xhrOpen.apply(this, arguments);
      };
      global.XMLHttpRequest.prototype.send = function studifyOfflineXhrSend() {
        if (isBlockedRemoteUrl(this.__studifyOfflineSignalUrl)) {
          counts.blockedXhr += 1;
          throw offlineError(this.__studifyOfflineSignalUrl);
        }
        if (this.__studifyOfflineSignalRemote) trackXhr(this);
        try {
          return native.xhrSend.apply(this, arguments);
        } catch (error) {
          finishXhr(this);
          throw error;
        }
      };
    }
    if (typeof native.WebSocket === "function") {
      const OriginalWebSocket = native.WebSocket;
      global.WebSocket = function StudifyOfflineWebSocket(url, protocols) {
        if (isBlockedRemoteUrl(url)) {
          counts.blockedWebSocket += 1;
          throw offlineError(url);
        }
        const socket = protocols === undefined ? new OriginalWebSocket(url) : new OriginalWebSocket(url, protocols);
        return isRemoteUrl(url) ? trackSocket(socket, url) : socket;
      };
      global.WebSocket.prototype = OriginalWebSocket.prototype;
      ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].forEach(function copySocketConstant(name) {
        try { Object.defineProperty(global.WebSocket, name, { value: OriginalWebSocket[name] }); } catch (_) {}
      });
    }
    networkPatched = true;
  }

  function closeRemoteActivity() {
    Array.from(remoteFetches).forEach(function abortFetch(record) {
      try { record.controller.abort(offlineError(record.url)); counts.abortedFetch += 1; } catch (_) {}
      try { record.removeAbortListener(); } catch (_) {}
      remoteFetches.delete(record);
    });
    Array.from(remoteXhrs).forEach(function abortXhr(xhr) {
      try { if (typeof xhr.abort === "function") { xhr.abort(); counts.abortedXhr += 1; } } catch (_) {}
      remoteXhrs.delete(xhr);
    });
    Array.from(remoteSockets).forEach(function closeSocket(socket) {
      try {
        if (typeof socket.close === "function") {
          socket.close(1001, "Studify offline simulation");
          counts.closedWebSocket += 1;
        }
      } catch (_) {}
      remoteSockets.delete(socket);
    });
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

  function nativeEvent(type) {
    try {
      const event = typeof global.Event === "function" ? new global.Event(type) : { type: type };
      dispatchingSimulatedConnectivityEvent = true;
      try { global.dispatchEvent(event); }
      finally { dispatchingSimulatedConnectivityEvent = false; }
      if (type === "offline") counts.nativeOfflineEvents += 1;
      if (type === "online") counts.nativeOnlineEvents += 1;
      return true;
    } catch (_) {
      return false;
    }
  }

  function studifyEvent() {
    markTiming(active ? "offlineChangeDispatchedAt" : "onlineChangeDispatchedAt");
    try {
      global.dispatchEvent(new CustomEvent("studify:offlinechange", {
        detail: {
          offline: active,
          navigatorOnline: global.navigator ? global.navigator.onLine !== false : true,
          physicalOnline: originalNavigatorOnline(),
          source: "studify-offline-signal",
          transitionSequence: transitionSequence
        }
      }));
    } catch (_) {}
  }

  function librarySelectionGuard() {
    const guard = global.__studifyNativeLibrarySelectionGuard;
    return guard && typeof guard.getState === "function" ? guard : null;
  }

  function connectOwnershipGuard() {
    const guard = global.__studifyNativeConnectOwnership;
    return guard && typeof guard.captureBeforeOffline === "function" ? guard : null;
  }

  function captureOfflineLibrary(source, preferLastOnlineSnapshot) {
    const guard = librarySelectionGuard();
    if (!guard || typeof guard.captureBeforeOffline !== "function") return 0;
    const sequence = ++libraryTransitionSequence;
    try {
      guard.captureBeforeOffline({
        transitionSequence: sequence,
        source: source,
        preferLastOnlineSnapshot: preferLastOnlineSnapshot === true
      });
      return sequence;
    }
    catch (_) {
      return 0;
    }
  }

  function settleOfflineLibrary(sequence, source) {
    if (!sequence) return;
    const guard = librarySelectionGuard();
    if (!guard || typeof guard.settleAfterNativeOffline !== "function") return;
    markTiming("libraryGuardStartedAt");
    Promise.resolve(guard.settleAfterNativeOffline({
      transitionSequence: sequence,
      source: source
    })).catch(function guardFailed() {
      return null;
    }).then(function librarySettled() {
      if (libraryTransitionSequence !== sequence) return;
      markTiming("libraryGuardFinishedAt");
      transitionTiming.libraryGuardDurationMs = Math.max(
        0,
        Number(transitionTiming.libraryGuardFinishedAt || 0) -
          Number(transitionTiming.libraryGuardStartedAt || 0)
      );
    });
  }

  function setOffline(nextActive) {
    const normalized = nextActive === true;
    patchNavigator();
    patchNetwork();
    if (active === normalized) {
      publish();
      return getState();
    }
    const requestedAt = now();
    if (!transitionTiming.toggleClickedAt || requestedAt - transitionTiming.toggleClickedAt > 2000) {
      transitionTiming = { toggleClickedAt: requestedAt };
    }
    else {
      transitionTiming = { toggleClickedAt: transitionTiming.toggleClickedAt };
    }
    transitionTiming.transitionRequestedAt = requestedAt;
    if (normalized) {
      // Connect ownership must be captured while the renderer is still online.
      // This snapshot is observational only: the visible toggle never pulls,
      // pauses, plays, or otherwise transfers account playback.
      const connectGuard = connectOwnershipGuard();
      if (connectGuard) {
        try { connectGuard.captureBeforeOffline({ transitionSequence: transitionSequence + 1 }); } catch (_) {}
      }
    }
    active = normalized;
    lastTransitionAt = Date.now();
    transitionSequence += 1;
    if (active) {
      // `active` is the network gate and navigator getter source. Set it before
      // notifying Spotify so every listener observes blocked transports and
      // navigator.onLine=false.
      closeRemoteActivity();
      markTiming("networkBlockedAt");
      publish();
      const librarySequence = captureOfflineLibrary(
        "studify-offline-signal",
        false
      );
      // Spotify's OfflineStatusProvider owns the native Home empty state. The
      // library guard removes only the Downloaded filter that Spotify adds as
      // a side effect after this event.
      lastOfflineEventSuppressionReason = "";
      simulatedOfflineEventDispatched = nativeEvent("offline");
      markTiming("nativeOfflineEventDispatchedAt");
      // Row readiness follows the connectivity state immediately. Native
      // library-filter preservation continues independently and reports its
      // eventual result through `studify:offline-library-preserved`.
      studifyEvent();
      settleOfflineLibrary(
        librarySequence,
        "studify-offline-signal"
      );
    } else {
      // The patched transports remain installed but become transparent as soon
      // as `active` is false. Publish the restored physical navigator state
      // before Spotify receives the matching online event.
      publish();
      libraryTransitionSequence += 1;
      const guard = librarySelectionGuard();
      if (guard && typeof guard.handleOnline === "function") {
        try {
          guard.handleOnline({ source: "studify-offline-signal" });
        } catch (_) {}
      }
      lastOfflineEventSuppressionReason = "";
      if (simulatedOfflineEventDispatched && originalNavigatorOnline()) {
        nativeEvent("online");
      }
      simulatedOfflineEventDispatched = false;
      studifyEvent();
    }
    return getState();
  }

  function setMode(mode) {
    return setOffline(mode === "offline");
  }

  function getState() {
    return {
      version: VERSION,
      active: active,
      navigatorOnline: global.navigator ? global.navigator.onLine !== false : true,
      physicalOnline: originalNavigatorOnline(),
      runtimeMode: global.__spotxLabRuntimeMode || "",
      spotifyOfflineMode: global.__spotifyOfflineMode === true,
      nativeOfflineMode: global.__spotxNativeOfflineMode === true,
      navigatorPatched: navigatorPatched,
      networkPatched: networkPatched,
      lastTransitionAt: lastTransitionAt,
      transitionSequence: transitionSequence,
      timing: Object.assign({}, transitionTiming),
      simulatedOfflineEventDispatched: simulatedOfflineEventDispatched,
      activeRemoteFetchCount: remoteFetches.size,
      activeRemoteXhrCount: remoteXhrs.size,
      activeRemoteSocketCount: remoteSockets.size,
      counts: Object.assign({}, counts),
      lastOfflineEventSuppressionReason: lastOfflineEventSuppressionReason,
      librarySelection: (function libraryState() {
        const guard = librarySelectionGuard();
        try { return guard ? guard.getState() : null; } catch (_) { return null; }
      })()
    };
  }

  if (global.addEventListener) {
    global.addEventListener("offline", function recordPhysicalOffline() {
      if (dispatchingSimulatedConnectivityEvent) return;
      const wasOnline = physicalOnline;
      physicalOnline = false;
      if (!wasOnline) return;
      const librarySequence = captureOfflineLibrary(
        "physical-network",
        true
      );
      settleOfflineLibrary(librarySequence, "physical-network");
    });
    global.addEventListener("online", function recordPhysicalOnline() {
      if (dispatchingSimulatedConnectivityEvent) return;
      const wasOffline = physicalOnline === false;
      physicalOnline = true;
      if (!wasOffline) return;
      libraryTransitionSequence += 1;
      const guard = librarySelectionGuard();
      if (guard && typeof guard.handleOnline === "function") {
        try { guard.handleOnline({ source: "physical-network" }); } catch (_) {}
      }
    });
  }

  global.__studifyOfflineSignal = {
    version: VERSION,
    setMode: setMode,
    setOffline: setOffline,
    markToggleClicked: markToggleClicked,
    getState: getState,
    isPhysicalOffline: function isPhysicalOffline() { return originalNavigatorOnline() === false; },
    isBlockedRemoteUrl: isBlockedRemoteUrl,
    isRemoteUrl: isRemoteUrl,
    isLocalOrBrowserUrl: isLocalOrBrowserUrl
  };

  patchNavigator();
  patchNetwork();
  publish();
})(window);
