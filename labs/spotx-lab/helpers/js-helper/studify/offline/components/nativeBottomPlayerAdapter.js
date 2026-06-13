(function installStudifyNativeBottomPlayerAdapter(global) {
  if (!global || global.__studifyNativeBottomPlayerAdapter && global.__studifyNativeBottomPlayerAdapter.version === "1.0.0") {
    return;
  }

  function first(root, selectors) {
    if (!root || !root.querySelector) return null;
    for (let index = 0; index < selectors.length; index += 1) {
      try {
        const node = root.querySelector(selectors[index]);
        if (node) return node;
      }
      catch (_) {}
    }
    return null;
  }

  function setText(node, value) {
    if (!node) return;
    const next = String(value || "");
    if (node.textContent !== next) node.textContent = next;
    if ("innerText" in node && node.innerText !== next) node.innerText = next;
  }

  function setAttr(node, name, value) {
    if (!node || !node.setAttribute) return;
    node.setAttribute(name, String(value || ""));
  }

  function disableControl(node, reason) {
    if (!node) return;
    setAttr(node, "data-studify-disabled", "true");
    setAttr(node, "aria-disabled", "true");
    setAttr(node, "tabindex", "-1");
    setAttr(node, "data-studify-disabled-reason", reason || "unsupported-offline-control");
  }

  function visibleHost(host) {
    if (!host) return false;
    if (!host.getBoundingClientRect) return true;
    const rect = host.getBoundingClientRect();
    if (!rect) return true;
    return rect.width > 0 || rect.height > 0;
  }

  function findHost(document) {
    if (!document || !document.querySelector) return null;
    const selectors = [
      "[data-testid='now-playing-bar']",
      ".Root__now-playing-bar",
      "footer"
    ];
    for (let index = 0; index < selectors.length; index += 1) {
      try {
        const host = document.querySelector(selectors[index]);
        if (host && visibleHost(host)) return host;
      }
      catch (_) {}
    }
    return null;
  }

  function parts(host) {
    const widget = first(host, [
      "[data-testid='now-playing-widget']",
      "[data-studify-native-bottom-widget='true']"
    ]) || host;
    const unsupported = [];
    if (host.querySelectorAll) {
      Array.prototype.forEach.call(host.querySelectorAll([
        "[data-testid*='lyrics']",
        "[data-testid*='device']",
        "[data-testid*='connect']",
        "[data-testid*='mini']",
        "[data-testid*='now-playing-view']",
        "[aria-label*='Lyrics']",
        "[aria-label*='Connect to a device']",
        "[aria-label*='Devices']",
        "[aria-label*='Mini player']",
        "[aria-label*='Miniplayer']"
      ].join(",")), function addUnsupported(node) {
        if (unsupported.indexOf(node) < 0) unsupported.push(node);
      });
      Array.prototype.forEach.call(host.querySelectorAll("button,[role='button']"), function addUnsupportedByLabel(node) {
        const testId = String(node.getAttribute && node.getAttribute("data-testid") || "").toLowerCase();
        const aria = String(node.getAttribute && (node.getAttribute("aria-label") || node.getAttribute("title")) || "").toLowerCase();
        if (
          testId.indexOf("lyrics") >= 0 ||
          testId.indexOf("device") >= 0 ||
          testId.indexOf("connect") >= 0 ||
          testId.indexOf("mini") >= 0 ||
          aria.indexOf("lyrics") >= 0 ||
          aria.indexOf("connect to a device") >= 0 ||
          aria.indexOf("devices") >= 0 ||
          aria.indexOf("mini player") >= 0 ||
          aria.indexOf("miniplayer") >= 0
        ) {
          if (unsupported.indexOf(node) < 0) unsupported.push(node);
        }
      });
    }
    return {
      widget: widget,
      title: first(widget, [
        "[data-testid='context-item-info-title']",
        "[data-studify-native-bottom-title='true']",
        "[data-studify-bottom-player-title='true']"
      ]),
      artist: first(widget, [
        "[data-testid='context-item-info-artist']",
        "[data-studify-native-bottom-artist='true']",
        "[data-studify-bottom-player-artist='true']"
      ]),
      art: first(widget, [
        "[data-studify-native-bottom-art='true']",
        "[data-testid='cover-art-image']",
        "img"
      ]),
      playpause: first(host, [
        "[data-testid='control-button-playpause']",
        "[data-testid='play-pause-button']",
        "[data-studify-native-bottom-control='playpause']"
      ]),
      shuffle: first(host, [
        "[data-testid='control-button-shuffle']",
        "[data-studify-native-bottom-control='shuffle']"
      ]),
      previous: first(host, [
        "[data-testid='control-button-skip-back']",
        "[data-studify-native-bottom-control='previous']"
      ]),
      next: first(host, [
        "[data-testid='control-button-skip-forward']",
        "[data-studify-native-bottom-control='next']"
      ]),
      repeat: first(host, [
        "[data-testid='control-button-repeat']",
        "[data-studify-native-bottom-control='repeat']"
      ]),
      progress: first(host, [
        "[data-testid='playback-progressbar']",
        "[data-studify-native-bottom-progress='true']",
        "[role='progressbar']"
      ]),
      volume: first(host, [
        "[data-testid='volume-bar']",
        "[data-studify-native-bottom-volume='true']"
      ]),
      unsupported: unsupported
    };
  }

  function trackImage(track) {
    const candidate = track && Array.isArray(track.imageCandidates) ? track.imageCandidates[0] : "";
    return String(track && (track.imageUrl || (typeof candidate === "string" ? candidate : candidate && candidate.url)) || "");
  }

  function playable(track) {
    return Boolean(track && track.localDownloadUrl && (track.localDownloadAvailable || track.downloaded || track.downloadStatus === "audio"));
  }

  function writeImage(node, image) {
    if (!node) return;
    const next = String(image || "");
    if (node.tagName && String(node.tagName).toLowerCase() === "img") {
      if (next) setAttr(node, "src", next);
      else if (node.removeAttribute) node.removeAttribute("src");
      setAttr(node, "alt", "");
      return;
    }
    const img = node.querySelector && node.querySelector("img");
    if (img) {
      if (next) setAttr(img, "src", next);
      else if (img.removeAttribute) img.removeAttribute("src");
    }
  }

  function writeToggleState(node, active) {
    if (!node) return;
    setAttr(node, "data-studify-selected", active ? "true" : "false");
    if (active) setAttr(node, "data-active", "true");
    else if (node.removeAttribute) node.removeAttribute("data-active");
  }

  function removeAttr(node, name) {
    if (node && node.removeAttribute) node.removeAttribute(name);
  }

  function clearStudifyInlineProgressStyles(node) {
    if (!node || !node.style) return;
    [
      "opacity",
      "pointer-events",
      "width",
      "transform",
      "transform-origin",
      "--studify-progress-percent",
      "--progress-bar-width",
      "--progress-bar-transform"
    ].forEach(function clearStyle(name) {
      try { node.style.removeProperty(name); } catch (_) {}
    });
  }

  function clearDisabledControl(node) {
    if (!node || !node.getAttribute) return;
    if (node.getAttribute("data-studify-disabled-reason")) {
      removeAttr(node, "data-studify-disabled");
      removeAttr(node, "data-studify-disabled-reason");
      removeAttr(node, "aria-disabled");
      if (node.getAttribute("tabindex") === "-1") removeAttr(node, "tabindex");
    }
  }

  function clearPlayPauseOverlay(node) {
    if (!node || !node.querySelectorAll) return;
    Array.prototype.forEach.call(node.querySelectorAll("[data-studify-native-playpause-overlay='true']"), function removeOverlay(child) {
      if (child && child.parentElement && typeof child.parentElement.removeChild === "function") {
        child.parentElement.removeChild(child);
      }
      else if (child && typeof child.remove === "function") {
        child.remove();
      }
    });
  }

  function clearControl(node) {
    if (!node) return;
    clearPlayPauseOverlay(node);
    if (Object.prototype.hasOwnProperty.call(node, "__studifyOriginalInnerHTML")) {
      if (node.__studifyOriginalInnerHTML != null) {
        node.innerHTML = node.__studifyOriginalInnerHTML;
      }
      delete node.__studifyOriginalInnerHTML;
    }
    if (Object.prototype.hasOwnProperty.call(node, "__studifyOriginalAriaLabel")) {
      if (node.__studifyOriginalAriaLabel != null) {
        node.setAttribute("aria-label", node.__studifyOriginalAriaLabel);
      }
      else {
        removeAttr(node, "aria-label");
      }
      delete node.__studifyOriginalAriaLabel;
    }
    if (Object.prototype.hasOwnProperty.call(node, "__studifyOriginalTitle")) {
      if (node.__studifyOriginalTitle != null) {
        node.setAttribute("title", node.__studifyOriginalTitle);
      }
      else {
        removeAttr(node, "title");
      }
      delete node.__studifyOriginalTitle;
    }
    removeAttr(node, "data-studify-native-bottom-control");
    removeAttr(node, "data-studify-selected");
    removeAttr(node, "data-active");
    removeAttr(node, "data-studify-native-icon");
    removeAttr(node, "data-studify-native-playback-state");
    removeAttr(node, "data-studify-shuffle-mode");
    removeAttr(node, "data-studify-repeat-state");
    clearDisabledControl(node);
  }

  function clearProgress(node) {
    if (!node) return;
    removeAttr(node, "data-studify-native-bottom-progress");
    removeAttr(node, "data-studify-native-progress-percent");
    removeAttr(node, "data-studify-dragging");
    clearStudifyInlineProgressStyles(node);
    if (!node.querySelectorAll) return;
    Array.prototype.forEach.call(node.querySelectorAll([
      "[data-studify-native-progress-fill='true']",
      "[data-studify-native-progress-thumb='true']",
      "[data-studify-keyboard-trap='true']"
    ].join(",")), function removeStudifyNode(child) {
      if (child && child.parentElement) child.parentElement.removeChild(child);
    });
    Array.prototype.forEach.call(node.querySelectorAll("*"), clearStudifyInlineProgressStyles);
  }

  function render(context) {
    context = context || {};
    const document = context.document || global.document;
    const host = findHost(document);
    if (!host) return { ok: false, reason: "missing-native-bottom-player-host" };

    const track = context.track || null;
    const snapshot = context.snapshot || {};
    const audioNode = context.audioNode || null;
    const isPlaying = Boolean(context.isPlaying && track);
    const title = track ? String(track.title || "") : "";
    const artist = track ? String(track.artists || "") : "";
    const durationMs = Number(snapshot.durationMs || 0);
    const positionMs = Number(snapshot.audioCurrentTimeMs || snapshot.positionMs || 0);
    const volume = audioNode ? Math.max(0, Math.min(1, Number(audioNode.volume == null ? 1 : audioNode.volume))) : 1;
    const muted = Boolean(audioNode && audioNode.muted);
    const repeatMode = String(snapshot.repeatMode || "off");
    const shuffleEnabled = Boolean(snapshot.shuffleEnabled);
    const controls = parts(host);

    setAttr(host, "data-studify-native-bottom-player", "true");
    setAttr(host, "data-studify-subjugated", "bottom-player");
    setAttr(host, "data-studify-now-playing-available", playable(track) ? "true" : "false");
    setAttr(host, "data-studify-current-track-key", String(track && (track.key || track.uri) || ""));
    setAttr(host, "data-studify-native-bottom-title", title);
    setAttr(host, "data-studify-native-bottom-artist", artist);
    setAttr(host, "data-studify-native-bottom-playing", isPlaying ? "true" : "false");
    setText(controls.title, title);
    setText(controls.artist, artist);
    writeImage(controls.art, trackImage(track));
    if (controls.playpause) {
      if (!Object.prototype.hasOwnProperty.call(controls.playpause, "__studifyOriginalAriaLabel")) {
        controls.playpause.__studifyOriginalAriaLabel = controls.playpause.getAttribute("aria-label");
      }
      if (!Object.prototype.hasOwnProperty.call(controls.playpause, "__studifyOriginalTitle")) {
        controls.playpause.__studifyOriginalTitle = controls.playpause.getAttribute("title");
      }
      setAttr(controls.playpause, "aria-label", isPlaying ? "Pause" : "Play");
      setAttr(controls.playpause, "data-studify-native-bottom-control", "playpause");
    }
    if (controls.previous) setAttr(controls.previous, "data-studify-native-bottom-control", "previous");
    if (controls.next) setAttr(controls.next, "data-studify-native-bottom-control", "next");
    if (controls.shuffle) {
      setAttr(controls.shuffle, "data-studify-native-bottom-control", "shuffle");
      writeToggleState(controls.shuffle, shuffleEnabled);
    }
    if (controls.repeat) {
      setAttr(controls.repeat, "data-studify-native-bottom-control", "repeat");
      setAttr(controls.repeat, "data-studify-repeat-state", repeatMode);
      writeToggleState(controls.repeat, repeatMode !== "off");
    }
    if (controls.progress) {
      setAttr(controls.progress, "data-studify-native-bottom-progress", "true");
      setAttr(controls.progress, "aria-valuemin", "0");
      setAttr(controls.progress, "aria-valuemax", String(Math.round(durationMs || 0)));
      setAttr(controls.progress, "aria-valuenow", String(Math.round(positionMs || 0)));
    }
    if (controls.volume) {
      setAttr(controls.volume, "data-studify-native-bottom-volume", "true");
      setAttr(controls.volume, "aria-valuemin", "0");
      setAttr(controls.volume, "aria-valuemax", "100");
      setAttr(controls.volume, "aria-valuenow", String(Math.round((muted ? 0 : volume) * 100)));
    }
    controls.unsupported.forEach(function disableUnsupported(control) {
      disableControl(control, "unsupported-offline-bottom-control");
    });
    return { ok: true, host: host };
  }

  function clear(document) {
    const host = findHost(document || global.document);
    if (!host) return false;
    [
      "data-studify-native-bottom-player",
      "data-studify-subjugated",
      "data-studify-now-playing-available",
      "data-studify-current-track-key",
      "data-studify-native-bottom-title",
      "data-studify-native-bottom-artist",
      "data-studify-native-bottom-playing"
    ].forEach(function clearHostAttr(name) {
      removeAttr(host, name);
    });
    Array.prototype.forEach.call(host.querySelectorAll("[data-studify-keyboard-trap='true']"), function removeTrap(node) {
      if (node && node.parentElement) node.parentElement.removeChild(node);
    });
    Array.prototype.forEach.call(host.querySelectorAll("[data-studify-native-bottom-control],button,[role='button']"), clearControl);
    Array.prototype.forEach.call(host.querySelectorAll("[data-studify-native-bottom-progress='true'],[data-testid='playback-progressbar'],[role='progressbar'],input[type='range']"), clearProgress);
    Array.prototype.forEach.call(host.querySelectorAll("[data-studify-native-bottom-volume='true']"), function clearVolume(node) {
      removeAttr(node, "data-studify-native-bottom-volume");
    });
    Array.prototype.forEach.call(host.querySelectorAll("[data-studify-disabled-reason]"), clearDisabledControl);
    return true;
  }

  global.__studifyNativeBottomPlayerAdapter = {
    version: "1.0.0",
    findHost: function findNativeHost() { return findHost(global.document); },
    render: render,
    clear: clear
  };
})(typeof window !== "undefined" ? window : globalThis);
