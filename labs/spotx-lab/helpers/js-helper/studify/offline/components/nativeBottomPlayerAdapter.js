(function installStudifyNativeBottomPlayerAdapter(global) {
  "use strict";

  if (!global || global.__studifyNativeBottomPlayerAdapter) return;

  const state = { offlineActive: false, callbacks: {}, host: null, wired: false };

  function visible(node) {
    if (!node) return false;
    if (!node.getBoundingClientRect) return true;
    const rect = node.getBoundingClientRect();
    return Boolean(rect && (rect.width > 0 || rect.height > 0));
  }

  function first(root, selectors) {
    if (!root || !root.querySelectorAll) return null;
    for (let index = 0; index < selectors.length; index += 1) {
      const nodes = root.querySelectorAll(selectors[index]);
      for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
        if (visible(nodes[nodeIndex])) return nodes[nodeIndex];
      }
    }
    return null;
  }

  function findHost(document) {
    return first(document, [
      "[data-testid='now-playing-bar']",
      ".Root__now-playing-bar",
      "footer[data-testid]",
      "footer"
    ]);
  }

  function parts(host) {
    return {
      title: first(host, ["[data-testid='context-item-info-title']", "a[href*='/track/']"]),
      artist: first(host, ["[data-testid='context-item-info-artist']", "a[href*='/artist/']"]),
      art: first(host, ["[data-testid='cover-art-image']", "img"]),
      playpause: first(host, ["[data-testid='control-button-playpause']", "[data-testid='play-pause-button']", "button[aria-label='Play']", "button[aria-label='Pause']"]),
      previous: first(host, ["[data-testid='control-button-skip-back']", "button[aria-label*='Previous']"]),
      next: first(host, ["[data-testid='control-button-skip-forward']", "button[aria-label*='Next']"]),
      shuffle: first(host, ["[data-testid='control-button-shuffle']", "button[aria-label*='Shuffle']"]),
      repeat: first(host, ["[data-testid='control-button-repeat']", "button[aria-label*='Repeat']"]),
      progress: first(host, ["[data-testid='playback-progressbar']", "[role='progressbar']", "input[type='range']"]),
      volume: first(host, ["[data-testid='volume-bar']", "input[aria-label*='volume' i]"])
    };
  }

  function setAttr(node, name, value) {
    if (node && node.setAttribute) node.setAttribute(name, String(value == null ? "" : value));
  }

  function removeAttr(node, name) {
    if (node && node.removeAttribute) node.removeAttribute(name);
  }

  function stop(event) {
    if (!event) return;
    event.__studifyNativeBottomHandled = true;
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
  }

  function controlFromEvent(event) {
    return event && event.target && event.target.closest && event.target.closest("[data-studify-native-bottom-control]");
  }

  function sliderValue(node, event, maximum) {
    const max = Number(maximum || node && node.getAttribute && node.getAttribute("aria-valuemax") || node && node.max || 0);
    const direct = Number(node && (node.value != null ? node.value : node.getAttribute && node.getAttribute("aria-valuenow")));
    if ((event.type === "input" || event.type === "change") && Number.isFinite(direct)) return direct;
    const rect = node && node.getBoundingClientRect && node.getBoundingClientRect();
    if (!rect || !rect.width || !Number.isFinite(Number(event.clientX))) return Number.isFinite(direct) ? direct : 0;
    return Math.max(0, Math.min(max, ((Number(event.clientX) - rect.left) / rect.width) * max));
  }

  function normalizedVolume(node, event) {
    const inputMax = Number(node && node.max || node && node.getAttribute && node.getAttribute("max") || 0);
    const ariaMax = Number(node && node.getAttribute && node.getAttribute("aria-valuemax") || 0);
    const maximum = inputMax > 0 ? inputMax : (ariaMax > 0 ? ariaMax : 100);
    return Math.max(0, Math.min(1, sliderValue(node, event, maximum) / maximum));
  }

  function installEventBoundary() {
    if (state.wired || !global.document || !global.document.addEventListener) return;
    state.wired = true;
    ["pointerdown", "mousedown"].forEach(function installPress(type) {
      global.document.addEventListener(type, function blockNativeBottomPress(event) {
        if (!state.offlineActive) return;
        const target = event.target && event.target.closest && event.target.closest("[data-studify-native-bottom-control],[data-studify-native-bottom-progress],[data-studify-native-bottom-volume]");
        if (target) stop(event);
      }, true);
    });
    global.document.addEventListener("click", function routeNativeBottomClick(event) {
      if (!state.offlineActive) return;
      const control = controlFromEvent(event);
      if (control) {
        stop(event);
        const action = control.getAttribute("data-studify-native-bottom-control");
        if (state.callbacks && typeof state.callbacks.onControl === "function") {
          state.callbacks.onControl(action, null, { source: "native-bottom-player", eventType: "click" });
        }
        return;
      }
      const progress = event.target && event.target.closest && event.target.closest("[data-studify-native-bottom-progress]");
      if (progress) {
        stop(event);
        if (typeof state.callbacks.onSeek === "function") state.callbacks.onSeek(sliderValue(progress, event, progress.getAttribute("aria-valuemax")));
        return;
      }
      const volume = event.target && event.target.closest && event.target.closest("[data-studify-native-bottom-volume]");
      if (volume) {
        stop(event);
        if (typeof state.callbacks.onVolume === "function") state.callbacks.onVolume(normalizedVolume(volume, event));
      }
    }, true);
    ["input", "change"].forEach(function installSlider(type) {
      global.document.addEventListener(type, function routeSlider(event) {
        if (!state.offlineActive) return;
        const progress = event.target && event.target.closest && event.target.closest("[data-studify-native-bottom-progress]");
        const volume = event.target && event.target.closest && event.target.closest("[data-studify-native-bottom-volume]");
        if (!progress && !volume) return;
        stop(event);
        if (progress && typeof state.callbacks.onSeek === "function") state.callbacks.onSeek(sliderValue(progress, event, progress.getAttribute("aria-valuemax")));
        if (volume && typeof state.callbacks.onVolume === "function") state.callbacks.onVolume(normalizedVolume(volume, event));
      }, true);
    });
    global.document.addEventListener("keydown", function routeSpace(event) {
      if (!state.offlineActive || !(event.code === "Space" || event.key === " ")) return;
      const tag = String(event.target && event.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || event.target && event.target.isContentEditable) return;
      stop(event);
      if (state.callbacks && typeof state.callbacks.onControl === "function") {
        state.callbacks.onControl("playpause", null, { source: "real-space-keydown", eventType: "keydown" });
      }
    }, true);
  }

  function annotateControl(node, action) {
    if (node) setAttr(node, "data-studify-native-bottom-control", action);
  }

  function render(context) {
    context = context || {};
    const doc = context.document || global.document;
    const host = findHost(doc);
    state.offlineActive = context.offlineActive !== false;
    state.callbacks = context.callbacks || {};
    installEventBoundary();
    if (!host) return { ok: false, reason: "missing-native-bottom-player-host" };
    const controls = parts(host);
    if (!controls.playpause || !controls.previous || !controls.next) {
      return { ok: false, reason: "missing-native-bottom-player-controls", host: host };
    }
    state.host = host;
    const track = context.track || null;
    const snapshot = context.snapshot || {};
    setAttr(host, "data-studify-native-bottom-player", "true");
    setAttr(host, "data-studify-subjugated", "bottom-player");
    setAttr(host, "data-studify-current-track-key", track && (track.key || track.uri) || "");
    setAttr(host, "data-studify-native-bottom-title", track && (track.title || track.name) || "");
    setAttr(host, "data-studify-native-bottom-artist", track && track.artists || "");
    setAttr(host, "data-studify-native-bottom-playing", snapshot.isPlaying ? "true" : "false");
    annotateControl(controls.playpause, "playpause");
    annotateControl(controls.previous, "previous");
    annotateControl(controls.next, "next");
    annotateControl(controls.shuffle, "shuffle");
    annotateControl(controls.repeat, "repeat");
    if (controls.progress) {
      setAttr(controls.progress, "data-studify-native-bottom-progress", "true");
      setAttr(controls.progress, "aria-valuemax", Number(snapshot.durationMs || 0));
      setAttr(controls.progress, "aria-valuenow", Number(snapshot.audioCurrentTimeMs || snapshot.positionMs || 0));
    }
    if (controls.volume) {
      setAttr(controls.volume, "data-studify-native-bottom-volume", "true");
      setAttr(controls.volume, "aria-valuemax", "100");
      setAttr(controls.volume, "aria-valuenow", Math.round(Number(snapshot.audioVolume == null ? 1 : snapshot.audioVolume) * 100));
    }
    return { ok: true, reason: "ok", host: host };
  }

  function clear(document) {
    state.offlineActive = false;
    state.callbacks = {};
    const doc = document || global.document;
    if (!doc || !doc.querySelectorAll) return false;
    Array.prototype.forEach.call(doc.querySelectorAll("[data-studify-native-bottom-player='true']"), function clearHost(host) {
      ["data-studify-native-bottom-player", "data-studify-subjugated", "data-studify-current-track-key", "data-studify-native-bottom-title", "data-studify-native-bottom-artist", "data-studify-native-bottom-playing"].forEach(function clearAttr(name) { removeAttr(host, name); });
    });
    Array.prototype.forEach.call(doc.querySelectorAll("[data-studify-native-bottom-control]"), function clearControl(node) { removeAttr(node, "data-studify-native-bottom-control"); });
    Array.prototype.forEach.call(doc.querySelectorAll("[data-studify-native-bottom-progress]"), function clearProgress(node) { removeAttr(node, "data-studify-native-bottom-progress"); });
    Array.prototype.forEach.call(doc.querySelectorAll("[data-studify-native-bottom-volume]"), function clearVolume(node) { removeAttr(node, "data-studify-native-bottom-volume"); });
    return true;
  }

  global.__studifyNativeBottomPlayerAdapter = {
    version: "1.1.0",
    clear: clear,
    findHost: function findNativeHost() { return findHost(global.document); },
    getStatus: function getStatus() { return { offlineActive: state.offlineActive, wired: state.wired, hostFound: Boolean(state.host) }; },
    render: render
  };
})(typeof window !== "undefined" ? window : globalThis);
