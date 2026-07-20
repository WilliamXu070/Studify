(function installStudifyOfflineLifecycle(global) {
  "use strict";

  if (!global || global.__studifyOfflineLifecycle) return;

  function createLifecycle(options) {
    const opts = options || {};
    let activeMode = "";
    let unsubscribe = null;
    let transition = Promise.resolve();
    const statuses = { offline: null, online: null };

    function pauseNativeSpotify() {
      const status = {
        modeEnteredAt: Date.now(),
        inferredPlaying: false,
        pauseAttempted: false,
        nativeButtonClicked: false,
        domMediaPausedCount: 0,
        reason: "native-playback-not-active"
      };
      const doc = global.document;
      const button = doc && doc.querySelector && doc.querySelector(
        "[data-testid='control-button-playpause'],[data-testid='play-pause-button']"
      );
      const label = String(button && (button.getAttribute("aria-label") || button.getAttribute("title")) || "").toLowerCase();
      status.inferredPlaying = label.indexOf("pause") >= 0;
      if (status.inferredPlaying && button && typeof button.click === "function") {
        status.pauseAttempted = true;
        try {
          button.click();
          status.nativeButtonClicked = true;
          status.reason = "native-playback-paused";
        } catch (error) {
          status.reason = "native-pause-failed";
          status.error = error && error.message || String(error);
        }
      }
      if (doc && doc.querySelectorAll) {
        Array.prototype.forEach.call(doc.querySelectorAll("audio,video"), function pauseMedia(media) {
          if (!media || media.__studifyOfflineAudio || media.paused || typeof media.pause !== "function") return;
          try {
            media.pause();
            status.domMediaPausedCount += 1;
            status.pauseAttempted = true;
          } catch (_) {}
        });
      }
      return status;
    }

    function enterMode(mode) {
      const normalized = mode === "offline" ? "offline" : "online";
      if (normalized === activeMode) return transition;
      const previous = activeMode;
      activeMode = normalized;
      transition = transition.then(function runTransition() {
        if (normalized === "offline") {
          statuses.offline = pauseNativeSpotify();
          global.__studifyOfflineEntryPlaybackStatus = statuses.offline;
          return opts.onEnterOffline ? opts.onEnterOffline(statuses.offline, previous) : undefined;
        }
        statuses.online = {
          modeEnteredAt: Date.now(),
          wasPlaying: Boolean(opts.isStudifyPlaying && opts.isStudifyPlaying()),
          stopAttempted: true,
          reason: "returned-online"
        };
        global.__studifyOnlineEntryPlaybackStatus = statuses.online;
        return opts.onEnterOnline ? opts.onEnterOnline(statuses.online, previous) : undefined;
      }).catch(function recordTransitionFailure(error) {
        const target = normalized === "offline" ? statuses.offline : statuses.online;
        if (target) {
          target.reason = "transition-failed";
          target.error = error && error.message || String(error);
        }
      });
      return transition;
    }

    function start() {
      const store = global.__studifyModeStore;
      if (store && typeof store.subscribe === "function") unsubscribe = store.subscribe(enterMode);
      return enterMode(store && typeof store.get === "function" ? store.get() : "online");
    }

    function stop() {
      if (typeof unsubscribe === "function") unsubscribe();
      unsubscribe = null;
    }

    return {
      version: "1.0.0",
      getMode: function getMode() { return activeMode; },
      getOfflineStatus: function getOfflineStatus() { return Object.assign({}, statuses.offline || {}); },
      getOnlineStatus: function getOnlineStatus() { return Object.assign({}, statuses.online || {}); },
      setMode: enterMode,
      start: start,
      stop: stop
    };
  }

  global.__studifyOfflineLifecycle = { version: "1.0.0", createLifecycle: createLifecycle };
})(typeof window !== "undefined" ? window : globalThis);
