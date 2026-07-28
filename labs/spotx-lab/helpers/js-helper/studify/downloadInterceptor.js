(function installStudifyDownloadInterceptor(global) {
  if (!global || global.__studifyDownloadInterceptor && global.__studifyDownloadInterceptor.version === "1.2.2") {
    return;
  }

  const state = {
    version: "1.2.2",
    interceptCount: 0,
    lastEvent: null,
    backendStatus: "idle",
    backendResult: null,
    backendError: "",
    suppressNativeUntil: 0,
    lastSuppressedNavigation: "",
    controlState: "idle",
    controlPhase: "",
    terminalPlaylistKey: "",
    terminalResult: null
  };

  const CONTROL_ICONS = {
    idle: '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"></path><path d="m7 10 5 5 5-5"></path><path d="M5 21h14"></path></svg>',
    downloading: '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9" opacity=".35"></circle><path d="M12 7v7"></path><path d="m8.5 11.5 3.5 3.5 3.5-3.5"></path></svg>',
    downloaded: '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22Zm5.21 8.71-6 6a1 1 0 0 1-1.42 0l-3-3a1 1 0 1 1 1.42-1.42l2.29 2.3 5.29-5.3a1 1 0 0 1 1.42 1.42Z"></path></svg>',
    failed: '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.34 5.66"></path><path d="M20 4v7h-7"></path></svg>'
  };

  function textOf(node) {
    if (!node) return "";
    return [
      node.getAttribute && node.getAttribute("aria-label"),
      node.getAttribute && node.getAttribute("title"),
      node.getAttribute && node.getAttribute("data-testid"),
      node.textContent
    ].filter(Boolean).join(" ");
  }

  function normalize(value) {
    return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function safeDecode(value) {
    try {
      return decodeURIComponent(String(value || ""));
    }
    catch (_) {
      return String(value || "");
    }
  }

  function playlistIdFromValue(value) {
    const raw = String(value || "").trim();
    if (!raw || /xpui\.app\.spotify\.com\/index\.html/i.test(raw) || /^about:blank$/i.test(raw)) return "";
    const candidates = [raw, safeDecode(raw)].filter(Boolean);
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      if (/^[A-Za-z0-9]{22}$/.test(candidate)) return candidate;
      let match = candidate.match(/spotify:playlist:([A-Za-z0-9]{22})/i);
      if (match) return match[1];
      match = candidate.match(/\/playlist\/([A-Za-z0-9]{22})(?:[/?#]|$)/i);
      if (match) return match[1];
      match = candidate.match(/playlist[:/]([A-Za-z0-9]{22})(?:[/?#]|$)/i);
      if (match) return match[1];
    }
    return "";
  }

  function canonicalPlaylistFromId(id, source) {
    const playlistId = String(id || "").trim();
    if (!/^[A-Za-z0-9]{22}$/.test(playlistId)) return null;
    const uri = "spotify:playlist:" + playlistId;
    const href = "https://open.spotify.com/playlist/" + playlistId;
    return {
      id: playlistId,
      uri: uri,
      href: href,
      url: href,
      canonicalRef: uri,
      canonicalSource: String(source || "")
    };
  }

  function playlistIdentityFromValue(value, source) {
    const id = playlistIdFromValue(value);
    return id ? canonicalPlaylistFromId(id, source) : null;
  }

  function playlistIdentityFromIconCache(playlistName) {
    const wantedName = normalize(playlistName);
    if (!wantedName || !global.__studifyPlaylistIconCache || typeof global.__studifyPlaylistIconCache.entries !== "function") {
      return null;
    }
    try {
      const entries = global.__studifyPlaylistIconCache.entries();
      const matched = entries.find(function exact(entry) {
        return normalize(entry && (entry.title || entry.name)) === wantedName;
      }) || entries.find(function contains(entry) {
        const label = normalize(entry && (entry.title || entry.name));
        return label && (label.includes(wantedName) || wantedName.includes(label));
      });
      return matched ? playlistIdentityFromValue(matched.uri, "icon-cache.uri") ||
        playlistIdentityFromValue(matched.href, "icon-cache.href") ||
        playlistIdentityFromValue(matched.key, "icon-cache.key") : null;
    }
    catch (_) {
      return null;
    }
  }

  function playlistIdentityFromLastOpened(playlistName) {
    const opened = global.__studifyLastOpenedPlaylist || null;
    if (!opened || typeof opened !== "object") return null;
    const wantedName = normalize(playlistName);
    const openedName = normalize(opened.name || opened.title || opened.label);
    if (wantedName && openedName && !openedName.includes(wantedName) && !wantedName.includes(openedName)) {
      return null;
    }
    return playlistIdentityFromValue(opened.uri, "last-opened.uri") ||
      playlistIdentityFromValue(opened.href, "last-opened.href") ||
      playlistIdentityFromValue(opened.key, "last-opened.key");
  }

  function playlistIdentityFromSpicetifyHistory() {
    try {
      const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
      const location = history && history.location || {};
      return playlistIdentityFromValue(location.pathname, "spicetify-history.pathname") ||
        playlistIdentityFromValue(location.href, "spicetify-history.href") ||
        playlistIdentityFromValue(location.uri, "spicetify-history.uri");
    }
    catch (_) {
      return null;
    }
  }

  function closestActionNode(target) {
    if (!target || !target.closest) return null;
    return target.closest("button,[role='button'],a,[data-testid],[aria-label]");
  }

  function isStudifyOwned(node) {
    return Boolean(node && node.closest && node.closest("[data-studify-owned='true'],[data-studify-mode-toggle]"));
  }

  function isPlaylistContext() {
    let href = String(global.location && global.location.href || "");
    try {
      const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
      href += " " + String(history && history.location && (history.location.pathname || history.location.href) || "");
    }
    catch (_) {}
    if (/playlist[:/]/i.test(href)) return true;
    const heading = document.querySelector("h1");
    const body = normalize(String(document.title || "") + " " + ((heading && heading.textContent) || ""));
    return body.includes("playlist");
  }

  function isDownloadButton(node) {
    if (!node) return false;
    if (node.getAttribute && node.getAttribute("data-studify-download-control") === "true") return true;
    if (isStudifyOwned(node)) return false;
    const label = normalize(textOf(node));
    if (!label || /\b(go back|back|forward|top-bar-back-button|top-bar-forward-button|home|search)\b/i.test(label)) {
      return false;
    }
    if (node.closest && node.closest("[data-testid='top-bar'],[data-testid='global-nav-bar'],header")) {
      return false;
    }
    if (label.includes("download") || label.includes("offline")) return true;
    const svgLabel = normalize(Array.from(node.querySelectorAll ? node.querySelectorAll("svg,path") : []).map(textOf).join(" "));
    if (svgLabel.includes("download") || svgLabel.includes("offline")) return true;
    return false;
  }

  function currentPlaylistIsDownloaded() {
    const client = global.__studifyBackendClient;
    if (!client || typeof client.getDownloadCache !== "function") return false;
    const identity = readPlaylistIdentity();
    const playlistUri = String(identity && identity.uri || "");
    if (!playlistUri) return false;
    try {
      const cache = client.getDownloadCache();
      const playlists = cache && cache.playlists || {};
      const playlistKey = Object.keys(playlists).find(function sameUri(key) {
        return String(key).toLowerCase() === playlistUri.toLowerCase() ||
          String(playlists[key] && playlists[key].uri || "").toLowerCase() === playlistUri.toLowerCase();
      });
      const playlist = playlistKey && playlists[playlistKey];
      const tracks = playlist && Array.isArray(playlist.tracks) ? playlist.tracks : [];
      return tracks.length > 0 && tracks.every(function hasAudio(reference) {
        const uri = String(reference && (reference.uri || reference.songKey || reference.trackKey) || "");
        const song = cache.songs && cache.songs[uri];
        const music = song && song.music || {};
        return String(music.status || "").toLowerCase() === "audio" && Boolean(music.local);
      });
    }
    catch (_) {
      return false;
    }
  }

  function playlistStateKey(playlist) {
    const source = playlist || {};
    return normalize(source.uri || source.canonicalRef || source.id || source.href || "");
  }

  function failedControlLabel(result) {
    const detail = result && typeof result === "object" ? result : {};
    const total = Number(detail.trackCount || 0);
    const audio = Number(detail.audioCount || detail.cacheAudioCount || 0);
    const missing = Array.isArray(detail.missingAfterDownload)
      ? detail.missingAfterDownload.length
      : total > 0 ? Math.max(0, total - audio) : 0;
    if (total > 0 && audio >= 0 && missing > 0) {
      return audio + " of " + total + " downloaded. Retry " + missing + " with Studify";
    }
    return "Retry Download with Studify";
  }

  function applyDownloadControlState(button, nextState, phase) {
    if (!button) return null;
    const normalized = CONTROL_ICONS[nextState] ? nextState : "idle";
    const detail = phase && typeof phase === "object" ? phase : {};
    const phaseText = String(detail.phase || detail.status || phase || "");
    const labels = {
      idle: "Download with Studify",
      downloading: "Downloading with Studify",
      downloaded: "Downloaded with Studify",
      failed: failedControlLabel(detail)
    };
    state.controlState = normalized;
    state.controlPhase = phaseText;
    const previousState = button.getAttribute("data-studify-download-state");
    button.setAttribute("data-studify-download-state", normalized);
    button.setAttribute("data-studify-download-phase", state.controlPhase);
    button.setAttribute("aria-label", labels[normalized]);
    button.setAttribute("title", state.controlPhase && normalized === "downloading"
      ? labels[normalized] + ": " + state.controlPhase.replace(/_/g, " ")
      : labels[normalized]);
    button.setAttribute("aria-busy", normalized === "downloading" ? "true" : "false");
    button.style.color = normalized === "downloaded"
      ? "#1ed760"
      : normalized === "failed" ? "#ffb4a9" : "var(--text-subdued,#b3b3b3)";
    if (previousState !== normalized || !button.querySelector || !button.querySelector("svg")) {
      button.innerHTML = CONTROL_ICONS[normalized];
    }
    return button;
  }

  function refreshDownloadControlState() {
    const button = document.querySelector("[data-studify-download-control='true']");
    if (!button || state.controlState === "downloading") return button;
    if (currentPlaylistIsDownloaded()) {
      state.terminalPlaylistKey = "";
      state.terminalResult = null;
      return applyDownloadControlState(button, "downloaded", "completed");
    }
    const currentKey = playlistStateKey(readPlaylistIdentity());
    if (state.terminalResult && currentKey && currentKey === state.terminalPlaylistKey) {
      return applyDownloadControlState(button, "failed", state.terminalResult);
    }
    return applyDownloadControlState(button, "idle", "");
  }

  function ensureDownloadControl() {
    if (!document || !document.querySelector || !isPlaylistContext()) return null;
    const existing = document.querySelector("[data-studify-download-control='true']");
    if (existing && existing.isConnected) {
      refreshDownloadControlState();
      return existing;
    }
    const main = document.querySelector("main,[role='main'],[data-testid='main-view-container']");
    if (!main) return null;
    const play = main.querySelector("[data-testid='play-button'],button[aria-label^='Play ']");
    if (!play) return null;
    const actionBar = play.closest("[data-testid='action-bar-row'],.main-actionBar-ActionBarRow") || play.parentElement;
    if (!actionBar) return null;

    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("data-studify-download-control", "true");
    button.style.cssText = "display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;min-width:32px;border:0;border-radius:50%;padding:0;margin:0 8px;background:transparent;color:var(--text-subdued,#b3b3b3);cursor:pointer;";
    actionBar.appendChild(button);
    return applyDownloadControlState(button, currentPlaylistIsDownloaded() ? "downloaded" : "idle", "");
  }

  function suppressNativeDownloadNavigation() {
    state.suppressNativeUntil = Date.now() + 2000;
  }

  function shouldSuppressNavigation(value) {
    const url = String(value || "");
    return Date.now() <= state.suppressNativeUntil &&
      /xpui\.app\.spotify\.com\/playlist\/[A-Za-z0-9]{22}/i.test(url);
  }

  function installNativeNavigationGuard() {
    if (global.__studifyDownloadNavigationGuardInstalled || typeof global.open !== "function") return;
    const delegate = global.open;
    global.open = function studifyGuardedWindowOpen(url) {
      if (shouldSuppressNavigation(url)) {
        state.lastSuppressedNavigation = String(url || "");
        return null;
      }
      return delegate.apply(this, arguments);
    };
    global.__studifyDownloadNavigationGuardInstalled = true;
  }

  function premiumPopupNodes() {
    return Array.from(document.querySelectorAll("body *")).filter(function isPremium(node) {
      const text = normalize(node.innerText || node.textContent || "");
      return text.includes("unlock downloads") && text.includes("premium");
    });
  }

  function suppressPremiumPopup() {
    premiumPopupNodes().forEach(function removePopup(node) {
      try {
        node.setAttribute("data-studify-premium-popup-suppressed", "true");
        node.style.display = "none";
        node.style.pointerEvents = "none";
      }
      catch (_) {
      }
    });
  }

  function readPlaylistIdentity() {
    const href = String(global.location && global.location.href || "");
    const documentTitle = String(document.title || "").trim();
    const titleMatch = documentTitle.match(/^(.+?)\s+-\s+playlist\s+by\s+.+?(?:\s+\|\s+Spotify)?$/i);
    const headingCandidates = Array.from(document.querySelectorAll("main h1,h1")).map(function titleText(node) {
      return String(node.textContent || "").replace(/\s+/g, " ").trim();
    }).filter(function usableTitle(value) {
      const normalized = normalize(value);
      return value && normalized !== "your library" && normalized !== "spotify";
    });
    const title = titleMatch && titleMatch[1] ? titleMatch[1].trim() : headingCandidates[0] || "";
    const wantedName = normalize(title);
    const anchorCandidates = Array.from(document.querySelectorAll("a[href*='/playlist/'],[href*='/playlist/']")).map(function mapAnchor(node) {
      const anchorHref = String(node.getAttribute && node.getAttribute("href") || node.href || "");
      const identity = playlistIdentityFromValue(anchorHref, "dom.href");
      return identity ? Object.assign({ label: normalize(textOf(node)) }, identity) : null;
    }).filter(Boolean);
    const anchorIdentity = anchorCandidates.find(function samePlaylist(candidate) {
      return wantedName && candidate.label && candidate.label.includes(wantedName);
    }) || (!wantedName ? anchorCandidates[0] : null);
    const identity =
      playlistIdentityFromValue(href, "location.href") ||
      playlistIdentityFromSpicetifyHistory() ||
      anchorIdentity ||
      playlistIdentityFromLastOpened(title) ||
      playlistIdentityFromIconCache(title) ||
      null;
    return Object.assign({
      name: title,
      href: "",
      uri: "",
      canonicalRef: "",
      id: ""
    }, identity || {});
  }

  function record(node) {
    state.terminalPlaylistKey = "";
    state.terminalResult = null;
    state.interceptCount += 1;
    state.lastEvent = {
      time: Date.now(),
      message: "backend download requested",
      targetLabel: textOf(node).slice(0, 200),
      playlist: readPlaylistIdentity()
    };
    state.backendStatus = "queued";
    state.backendResult = null;
    state.backendError = "";
    global.__studifyDownloadInterceptorLastEvent = state.lastEvent;
    applyDownloadControlState(document.querySelector("[data-studify-download-control='true']") || node, "downloading", "queued");
    try {
      console.log("Studify download intercept: backend download requested", state.lastEvent);
    }
    catch (_) {
    }
    try {
      global.dispatchEvent(new CustomEvent("studify:download-intercept", { detail: state.lastEvent }));
    }
    catch (_) {
    }
    try {
      global.dispatchEvent(new CustomEvent("studify:playlist-download-requested", { detail: state.lastEvent }));
    }
    catch (_) {
    }
    if (global.__studifyBackendClient && typeof global.__studifyBackendClient.startDownload === "function") {
      global.__studifyBackendClient.startDownload(state.lastEvent).then(function onDownloadResult(result) {
        state.backendResult = result || null;
        state.backendStatus = result && result.status || "completed";
        state.backendError = result && result.error || "";
        if (result && result.status === "completed") {
          state.terminalPlaylistKey = "";
          state.terminalResult = null;
        }
        else {
          state.terminalPlaylistKey = playlistStateKey(state.lastEvent && state.lastEvent.playlist);
          state.terminalResult = result || { status: "failed", phase: "failed" };
        }
        applyDownloadControlState(
          document.querySelector("[data-studify-download-control='true']") || node,
          result && result.status === "completed" ? "downloaded" : "failed",
          result || "failed"
        );
        try {
          global.dispatchEvent(new CustomEvent("studify:playlist-download-completed", { detail: result || {} }));
        }
        catch (_) {
        }
      });
    }
    else {
      state.backendStatus = "failed";
      state.backendError = "Studify backend client is not installed.";
      state.terminalPlaylistKey = playlistStateKey(state.lastEvent && state.lastEvent.playlist);
      state.terminalResult = { status: "failed", phase: "failed" };
      applyDownloadControlState(
        document.querySelector("[data-studify-download-control='true']") || node,
        "failed",
        state.terminalResult
      );
    }
  }

  function onClick(event) {
    const node = closestActionNode(event.target);
    if (!isDownloadButton(node)) return;
    suppressNativeDownloadNavigation();
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") {
      event.stopImmediatePropagation();
    }
    record(node);
    suppressPremiumPopup();
    setTimeout(suppressPremiumPopup, 0);
    setTimeout(suppressPremiumPopup, 150);
  }

  document.addEventListener("click", onClick, true);
  function onNativeGesture(event) {
    const node = closestActionNode(event.target);
    if (!isDownloadButton(node)) return;
    suppressNativeDownloadNavigation();
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") {
      event.stopImmediatePropagation();
    }
    suppressPremiumPopup();
  }

  installNativeNavigationGuard();
  document.addEventListener("pointerdown", onNativeGesture, true);
  document.addEventListener("pointerup", onNativeGesture, true);
  document.addEventListener("mousedown", onNativeGesture, true);
  document.addEventListener("mouseup", onNativeGesture, true);
  document.addEventListener("auxclick", onNativeGesture, true);

  if (typeof global.addEventListener === "function") {
    global.addEventListener("studify:download-job-updated", function onDownloadJobUpdated(event) {
      const detail = event && event.detail || {};
      const phase = String(detail.phase || detail.status || "");
      if (["completed", "audio_incomplete", "needs_auth", "failed"].indexOf(String(detail.status || "")) >= 0) return;
      applyDownloadControlState(
        document.querySelector("[data-studify-download-control='true']"),
        "downloading",
        phase
      );
    });

    global.addEventListener("studify:download-cache-updated", function onDownloadCacheUpdated() {
      const button = document.querySelector("[data-studify-download-control='true']");
      if (button && currentPlaylistIsDownloaded()) {
        state.terminalPlaylistKey = "";
        state.terminalResult = null;
        applyDownloadControlState(button, "downloaded", "completed");
      }
    });
  }

  let ensureTimer = 0;
  function scheduleEnsureDownloadControl() {
    if (ensureTimer) return;
    ensureTimer = global.setTimeout(function ensureAfterMutation() {
      ensureTimer = 0;
      ensureDownloadControl();
    }, 100);
  }

  if (typeof MutationObserver === "function") {
    const observer = new MutationObserver(function onDocumentMutation() {
      suppressPremiumPopup();
      scheduleEnsureDownloadControl();
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }
  ensureDownloadControl();
  global.setTimeout(ensureDownloadControl, 750);

  global.__studifyDownloadInterceptor = {
    version: state.version,
    get interceptCount() {
      return state.interceptCount;
    },
    get lastEvent() {
      return state.lastEvent;
    },
    get backendStatus() {
      return state.backendStatus;
    },
    get backendResult() {
      return state.backendResult;
    },
    get backendError() {
      return state.backendError;
    },
    get controlState() {
      return state.controlState;
    },
    get controlPhase() {
      return state.controlPhase;
    },
    get lastSuppressedNavigation() {
      return state.lastSuppressedNavigation;
    },
    isDownloadButton: isDownloadButton,
    ensureDownloadControl: ensureDownloadControl,
    refreshDownloadControlState: refreshDownloadControlState,
    suppressPremiumPopup: suppressPremiumPopup
  };
})(window);
