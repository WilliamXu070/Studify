(function installStudifyMacOnlineEndpointCompletion(global) {
  "use strict";

  const VERSION = "1.1.0";
  const PROGRESS_SELECTOR = [
    "[data-testid='playback-progressbar']",
    "[data-testid='progress-bar']",
    "[role='slider'][aria-label*='seek' i]",
    "[role='slider'][aria-label*='progress' i]"
  ].join(",");
  const CHECK_DELAYS_MS = [100, 300, 700, 1200];
  const MIN_DURATION_MS = 3000;
  const ENDPOINT_PROGRESS_TOLERANCE_MS = 250;

  if (!global) return;
  const previous = global.__studifyMacOnlineEndpointCompletion;
  if (previous && previous.version === VERSION) return;
  if (previous && typeof previous.destroy === "function") {
    try { previous.destroy(); } catch (_) {}
  }

  const state = {
    installed: false,
    activeGesture: null,
    checkSequence: 0,
    timers: [],
    exactEndpointReleaseCount: 0,
    normalizationCount: 0,
    normalizationAcceptedCount: 0,
    normalizationFailureCount: 0,
    nativeTransitionCount: 0,
    ignoredCount: 0,
    lastIgnoredReason: "",
    lastFailureReason: "",
    lastNormalization: null
  };

  function runtimeConfig() {
    return global.__studifyEmbeddedFixture &&
      global.__studifyEmbeddedFixture.studifyRuntimeConfig ||
      global.__studifyRuntimeConfig ||
      {};
  }

  function isMacRuntime() {
    return String(runtimeConfig().platform || "")
      .trim()
      .toLowerCase() === "macos";
  }

  function mode() {
    try {
      return String(
        global.__studifyModeStore &&
        typeof global.__studifyModeStore.get === "function" &&
        global.__studifyModeStore.get() ||
        runtimeConfig().mode ||
        "online"
      ).toLowerCase();
    }
    catch (_) {
      return "online";
    }
  }

  function boundedEndInsetMs(durationMs) {
    return Math.max(
      250,
      Math.min(1000, durationMs * 0.01)
    );
  }

  function playerSnapshot() {
    const spicetify = global.Spicetify || {};
    const player = spicetify.Player || null;
    const playerData = player && player.data || {};
    const originState = player && player.origin &&
      player.origin._state || {};
    const merged = Object.assign({}, originState, playerData);
    const item = playerData.item || merged.item || {};
    let durationMs = Number(
      item.duration && item.duration.milliseconds ||
      item.duration_ms ||
      item.durationMs ||
      merged.durationMs ||
      merged.duration ||
      0
    );
    try {
      if (
        !durationMs &&
        player &&
        typeof player.getDuration === "function"
      ) {
        durationMs = Number(player.getDuration() || 0);
      }
    }
    catch (_) {}
    let progressMs = Number(
      playerData.progressMs ||
      playerData.progress ||
      merged.positionAsOfTimestamp ||
      0
    );
    try {
      if (player && typeof player.getProgress === "function") {
        progressMs = Number(player.getProgress() || 0);
      }
    }
    catch (_) {}
    let playing = merged.isPaused === false;
    try {
      if (
        typeof merged.isPaused !== "boolean" &&
        player &&
        typeof player.isPlaying === "function"
      ) {
        playing = Boolean(player.isPlaying());
      }
    }
    catch (_) {}
    return {
      uri: String(item.uri || item.link || ""),
      playbackId: String(
        merged.playbackId || merged.playback_id || ""
      ),
      sessionId: String(
        merged.sessionId || merged.session_id || ""
      ),
      durationMs:
        Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0,
      progressMs:
        Number.isFinite(progressMs) ? Math.max(0, progressMs) : 0,
      playing: playing === true
    };
  }

  function samePlaybackIdentity(before, current) {
    if (!before || !current || !before.uri || current.uri !== before.uri) {
      return false;
    }
    if (
      before.playbackId &&
      current.playbackId &&
      current.playbackId !== before.playbackId
    ) {
      return false;
    }
    if (
      before.sessionId &&
      current.sessionId &&
      current.sessionId !== before.sessionId
    ) {
      return false;
    }
    return true;
  }

  function progressElement(event) {
    const path = event && typeof event.composedPath === "function"
      ? event.composedPath()
      : [event && event.target];
    for (let index = 0; index < path.length; index += 1) {
      const candidate = path[index];
      if (!candidate || candidate === global.document) continue;
      try {
        if (
          typeof candidate.matches === "function" &&
          candidate.matches(PROGRESS_SELECTOR)
        ) {
          return candidate;
        }
        if (typeof candidate.closest === "function") {
          const closest = candidate.closest(PROGRESS_SELECTOR);
          if (closest) return closest;
        }
      }
      catch (_) {}
    }
    return null;
  }

  function clearTimers() {
    state.timers.splice(0).forEach(function clear(timer) {
      try { global.clearTimeout(timer); } catch (_) {}
    });
  }

  function finishChecks(sequence) {
    if (sequence !== state.checkSequence) return;
    state.checkSequence += 1;
    clearTimers();
  }

  function ignore(reason) {
    state.ignoredCount += 1;
    state.lastIgnoredReason = String(reason || "");
  }

  function requestNativeSeek(targetMs, baseline, current, sequence) {
    const spicetify = global.Spicetify || {};
    const player = spicetify.Player || null;
    const api = spicetify.Platform &&
      spicetify.Platform.PlayerAPI || null;
    let result;
    state.normalizationCount += 1;
    state.lastNormalization = {
      normalizedAt: Date.now(),
      uri: current.uri,
      playbackId: current.playbackId,
      sessionId: current.sessionId,
      durationMs: current.durationMs,
      observedProgressMs: current.progressMs,
      normalizedPositionMs: targetMs,
      insetMs: current.durationMs - targetMs,
      pointerReleaseX: baseline.pointerReleaseX,
      progressRightEdgeX: baseline.progressRightEdgeX
    };
    try {
      if (player && typeof player.seek === "function") {
        result = player.seek(targetMs);
      }
      else if (api && typeof api.seekTo === "function") {
        result = api.seekTo(targetMs);
      }
      else if (api && typeof api.seek === "function") {
        result = api.seek(targetMs);
      }
      else {
        throw new Error("spotify-native-seek-unavailable");
      }
    }
    catch (error) {
      state.normalizationFailureCount += 1;
      state.lastFailureReason = String(
        error && error.message || error
      );
      finishChecks(sequence);
      return;
    }
    Promise.resolve(result).then(function accepted() {
      state.normalizationAcceptedCount += 1;
    }).catch(function rejected(error) {
      state.normalizationFailureCount += 1;
      state.lastFailureReason = String(
        error && error.message || error
      );
    });
    finishChecks(sequence);
  }

  function checkForStuckEndpoint(sequence, baseline, finalCheck) {
    if (sequence !== state.checkSequence) return;
    if (mode() !== "online") {
      ignore("mode-not-online");
      finishChecks(sequence);
      return;
    }
    const current = playerSnapshot();
    if (!samePlaybackIdentity(baseline.player, current)) {
      state.nativeTransitionCount += 1;
      finishChecks(sequence);
      return;
    }
    if (!current.playing) {
      state.nativeTransitionCount += 1;
      finishChecks(sequence);
      return;
    }
    const durationMs = current.durationMs || baseline.player.durationMs;
    const nearStartMs = Math.min(5000, durationMs * 0.1);
    if (current.progressMs <= nearStartMs) {
      state.nativeTransitionCount += 1;
      finishChecks(sequence);
      return;
    }
    const stuckAtEndpoint = Boolean(
      durationMs >= MIN_DURATION_MS &&
      current.progressMs >=
        durationMs - ENDPOINT_PROGRESS_TOLERANCE_MS
    );
    if (stuckAtEndpoint) {
      const targetMs = Math.max(
        0,
        durationMs - boundedEndInsetMs(durationMs)
      );
      requestNativeSeek(
        targetMs,
        baseline,
        Object.assign({}, current, { durationMs: durationMs }),
        sequence
      );
      return;
    }
    if (finalCheck) {
      ignore("endpoint-seek-not-stuck");
      finishChecks(sequence);
    }
  }

  function scheduleEndpointChecks(baseline) {
    clearTimers();
    const sequence = ++state.checkSequence;
    CHECK_DELAYS_MS.forEach(function schedule(delayMs, index) {
      const timer = global.setTimeout(function inspectAfterNativeSeek() {
        state.timers = state.timers.filter(function pending(candidate) {
          return candidate !== timer;
        });
        checkForStuckEndpoint(
          sequence,
          baseline,
          index === CHECK_DELAYS_MS.length - 1
        );
      }, delayMs);
      state.timers.push(timer);
    });
  }

  function beginPointerGesture(event) {
    if (!isMacRuntime() || mode() !== "online") return;
    const progress = progressElement(event);
    if (!progress || typeof progress.getBoundingClientRect !== "function") {
      return;
    }
    const rect = progress.getBoundingClientRect();
    const player = playerSnapshot();
    if (
      !rect ||
      !(Number(rect.width) > 0) ||
      !player.uri ||
      !player.playing ||
      player.durationMs < MIN_DURATION_MS
    ) {
      return;
    }
    state.activeGesture = {
      pointerId: event && event.pointerId,
      rect: {
        left: Number(rect.left || 0),
        right: Number(rect.right || 0),
        width: Number(rect.width || 0)
      },
      player: player
    };
  }

  function finishPointerGesture(event) {
    const gesture = state.activeGesture;
    state.activeGesture = null;
    if (!gesture) return;
    if (
      gesture.pointerId != null &&
      event &&
      event.pointerId != null &&
      event.pointerId !== gesture.pointerId
    ) {
      ignore("pointer-id-mismatch");
      return;
    }
    const releaseX = Number(event && event.clientX);
    const tolerancePx = Math.max(
      2,
      Math.min(6, gesture.rect.width * 0.005)
    );
    if (
      !Number.isFinite(releaseX) ||
      releaseX < gesture.rect.right - tolerancePx
    ) {
      ignore("pointer-release-not-at-endpoint");
      return;
    }
    state.exactEndpointReleaseCount += 1;
    scheduleEndpointChecks(Object.assign({}, gesture, {
      pointerReleaseX: releaseX,
      progressRightEdgeX: gesture.rect.right
    }));
  }

  function cancelPointerGesture() {
    state.activeGesture = null;
  }

  function install() {
    if (!global.document || !global.document.addEventListener) return;
    global.document.addEventListener(
      "pointerdown",
      beginPointerGesture,
      true
    );
    global.document.addEventListener(
      "pointerup",
      finishPointerGesture,
      true
    );
    global.document.addEventListener(
      "pointercancel",
      cancelPointerGesture,
      true
    );
    state.installed = true;
  }

  function destroy() {
    state.activeGesture = null;
    state.checkSequence += 1;
    clearTimers();
    if (!global.document || !global.document.removeEventListener) return;
    global.document.removeEventListener(
      "pointerdown",
      beginPointerGesture,
      true
    );
    global.document.removeEventListener(
      "pointerup",
      finishPointerGesture,
      true
    );
    global.document.removeEventListener(
      "pointercancel",
      cancelPointerGesture,
      true
    );
    state.installed = false;
  }

  global.__studifyMacOnlineEndpointCompletion = {
    version: VERSION,
    destroy: destroy,
    getState: function getState() {
      return {
        installed: state.installed,
        exactEndpointReleaseCount:
          state.exactEndpointReleaseCount,
        normalizationCount: state.normalizationCount,
        normalizationAcceptedCount:
          state.normalizationAcceptedCount,
        normalizationFailureCount:
          state.normalizationFailureCount,
        nativeTransitionCount: state.nativeTransitionCount,
        ignoredCount: state.ignoredCount,
        lastIgnoredReason: state.lastIgnoredReason,
        lastFailureReason: state.lastFailureReason,
        lastNormalization: state.lastNormalization &&
          Object.assign({}, state.lastNormalization)
      };
    }
  };

  install();
})(window);
