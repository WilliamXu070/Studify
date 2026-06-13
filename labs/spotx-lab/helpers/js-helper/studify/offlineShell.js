(function installStudifyOfflineShell(global) {
  if (!global || global.__studifyOfflineShell && global.__studifyOfflineShell.version === "1.3.3") {
    return;
  }
  global.__studifyDiagnosticLogs = global.__studifyDiagnosticLogs || [];
  function logDiag(msg) {
    global.__studifyDiagnosticLogs.push(msg);
    try { console.log(msg); } catch(e) {}
  }

  let audio = null;
  let currentIndex = -1;
  let state = { tracks: [], playlist: { name: "Studify offline playlist" } };
  let hiddenHomeNodes = [];
  let activeSelection = null;
  let activeSelectionPlaylistKey = null;
  let hoveredTrackKey = null;
  let selectedTrackKey = null;
  let sidebarRoutingInstalled = false;
  let homeRoutingInstalled = false;
  let navigationRoutingInstalled = false;
  let lastRenderedMode = null;
  let playbackController = null;
  let playbackSnapshot = null;
  let nativePlayerControlBridgeInstalled = false;
  let nativePlayerControlBridgeSuppressed = false;
  let nativeMediaBoundaryInstalled = false;
  let nativeMediaBoundarySuppressed = false;
  let nativeMediaBoundaryRoutingBlocked = false;
  let lastNativeMediaBoundaryActionAt = 0;
  let mediaSessionBoundaryInstalled = false;
  const mediaSessionNativeHandlers = {};
  let nativeTitleLeakMonitorInstalled = false;
  let lastNativeTitleLeakHandledAt = 0;
  let lastNativeTitleLeakSignature = "";
  let nativePlaybackBridgeLastAction = "";
  let lastBottomPlayerKeyboardFocusAt = 0;
  let lastBottomPlayerKeyboardFocusReason = "";
  let lastBottomPlayerPatchRefocusAt = 0;
  let offlineEntryReconcile = {
    modeEnteredAt: 0,
    nativeTitle: "",
    nativeArtist: "",
    matched: false,
    matchedTrackKey: "",
    cleared: false
  };
  let offlineEntryPlaybackStatus = null;
  let onlineEntryPlaybackStatus = null;

  function ensureLocation() {
    return String(global.location && global.location.href || "");
  }

  function scheduleRouteReRender() {
    renderForMode();
  }

  function offlineHomeRoute() {
    if (!global.location || !global.location.href) return "/";
    try {
      const url = new URL(global.location.href);
      url.pathname = "/";
      url.search = "";
      url.hash = "";
      return url.toString();
    }
    catch (error) {
      return "/";
    }
  }

  function isHomeNavigationNode(node) {
    if (!node || !node.getAttribute) return false;
    const text = String(node.textContent || "").trim().toLowerCase();
    const role = String(node.getAttribute("role") || "").toLowerCase();
    const tagName = String(node.tagName || "").toLowerCase();
    const href = String(node.getAttribute("href") || "").toLowerCase();
    const ariaLabel = String(node.getAttribute("aria-label") || "").trim().toLowerCase();
    const title = String(node.getAttribute("title") || "").trim().toLowerCase();
    const testId = String(node.getAttribute("data-testid") || "").trim().toLowerCase();
    const isHomeUrl = href === "/" || href === "https://xpui.app.spotify.com/" || /\/home\/?$/i.test(href);
    const isHomeText = text === "home" || text.indexOf("home") === 0;
    const isHomeLabel = ariaLabel === "home" || title === "home" || ariaLabel.indexOf("home") >= 0;
    const isHomeRole = role === "link" || role === "button" || tagName === "a" || tagName === "button";
    const isHomeTestId = testId === "home-button" || testId === "nav-item";
    return isHomeRole && (isHomeUrl || isHomeTestId || isHomeText || isHomeLabel);
  }

  function navigateOfflineHome() {
    if (!offlineModeActive()) return;
    const route = offlineHomeRoute();
    if (global.history && typeof global.history.replaceState === "function") {
      global.history.replaceState({}, "", route);
      renderForMode();
      return;
    }
    if (global.location && typeof global.location.replace === "function") {
      global.location.replace(route);
      return;
    }
    if (global.location) {
      global.location.href = route;
    }
  }

  function installOfflineHomeRouting() {
    if (homeRoutingInstalled) return;
    homeRoutingInstalled = true;

    function resolveHomeNavigationNode(eventTarget) {
      if (!eventTarget || !eventTarget.closest) return null;
      const selector = "a, button, [role='link'], [role='button'], [data-testid='home-button'], [data-testid='nav-item']";
      const fromTarget = eventTarget.closest(selector);
      if (fromTarget) return fromTarget;
      let current = eventTarget.parentElement;
      while (current && current !== document.body) {
        if (current.matches && current.matches(selector)) return current;
        current = current.parentElement;
      }
      return null;
    }

    function onHomeNavAction(event) {
      if (!offlineModeActive()) return;
      if (event.target && event.target.closest && event.target.closest("#studify-offline-root")) return;
      const homeNode = resolveHomeNavigationNode(event.target);
      if (!homeNode || !isHomeNavigationNode(homeNode)) return;
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      if (event.type !== "click" && event.type !== "pointerup" && event.type !== "mouseup") return;
      navigateOfflineHome();
    }

    ["pointerup", "mouseup", "click"].forEach(function install(type) {
      document.addEventListener(type, onHomeNavAction, true);
    });
  }

  function installNavigationRouting() {
    if (navigationRoutingInstalled) return;
    navigationRoutingInstalled = true;

    const onRouteChange = () => {
      scheduleRouteReRender();
    };

    if (global.addEventListener) {
      global.addEventListener("popstate", onRouteChange);
      global.addEventListener("hashchange", onRouteChange);
    }

    const history = global.history;
    if (!history || typeof history.pushState !== "function") return;
    if (history.__studifyOfflineShellPatched === true) return;
    const patchHistoryMethod = function patchHistoryMethod(methodName) {
      const original = history[methodName];
      if (typeof original !== "function") return;
      const patched = function patchedHistoryMethod() {
        const result = original.apply(this, arguments);
        onRouteChange();
        return result;
      };
      patched.__studifyOfflineShellPatched = true;
      history[methodName] = patched;
    };
    patchHistoryMethod("pushState");
    patchHistoryMethod("replaceState");
    history.__studifyOfflineShellPatched = true;
  }

  function nativeBottomPlayerVisualCss() {
    return [
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='playpause']{width:32px!important;height:32px!important;min-width:32px!important;min-height:32px!important;border:0!important;padding:0!important;border-radius:50%!important;background:#fff!important;color:#000!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;box-shadow:none!important;position:relative!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='playpause'] svg{width:16px!important;height:16px!important;display:block!important;fill:currentColor!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='playpause'] [data-studify-native-playpause-overlay='true']{position:absolute!important;inset:0!important;display:flex!important;align-items:center!important;justify-content:center!important;pointer-events:none!important;color:#000!important;background:#fff!important;border-radius:50%!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='playpause'] [data-studify-native-playpause-overlay='true'] svg{width:16px!important;height:16px!important;display:block!important;fill:currentColor!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='playpause'][data-studify-native-icon='play'] svg{transform:translateX(1px)!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='playpause'][data-studify-native-icon='pause'] svg{transform:none!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='shuffle'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='repeat']{color:#b3b3b3!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='shuffle'] svg,[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='repeat'] svg{width:16px!important;height:16px!important;display:block!important;fill:currentColor!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='shuffle'][data-studify-selected='true'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='shuffle'][data-active='true'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='repeat'][data-studify-selected='true'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-control='repeat'][data-active='true']{color:#1ed760!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true']{position:relative!important;--studify-progress-percent:0%;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='progressBarFill'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='ProgressBarFill'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='progressFill'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='ProgressFill'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='fillColor'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='FillColor'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='progress-bar-fill'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [data-testid*='progress-bar-fill'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [data-testid*='progress-bar-handle'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [data-testid*='progress-handle'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='thumb'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='Thumb'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='handle'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'] [class*='Handle']{opacity:0!important;}",
      "[data-studify-native-bottom-player='true'] input[data-studify-native-bottom-progress='true']{accent-color:transparent!important;background:transparent!important;}",
      "[data-studify-native-bottom-player='true'] input[data-studify-native-bottom-progress='true']::-webkit-slider-thumb{opacity:0!important;}",
      "[data-studify-native-bottom-player='true'] input[data-studify-native-bottom-progress='true']::-moz-range-thumb{opacity:0!important;}",
      "[data-studify-native-bottom-player='true'] input[data-studify-native-bottom-progress='true']::-webkit-slider-runnable-track{background:transparent!important;}",
      "[data-studify-native-bottom-player='true'] input[data-studify-native-bottom-progress='true']::-moz-range-track{background:transparent!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-progress-fill='true']{position:absolute!important;left:0!important;top:50%!important;width:var(--studify-progress-percent,0%)!important;height:4px!important;border-radius:999px!important;background:#fff!important;transform:translateY(-50%)!important;transform-origin:left center!important;pointer-events:none!important;z-index:3!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-progress-thumb='true']{position:absolute!important;left:var(--studify-progress-percent,0%)!important;top:50%!important;width:12px!important;height:12px!important;border-radius:50%!important;background:#fff!important;box-shadow:0 1px 3px rgba(0,0,0,.35)!important;transform:translate(-50%,-50%)!important;pointer-events:none!important;z-index:4!important;opacity:0!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true']:hover [data-studify-native-progress-fill='true'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'][data-studify-dragging='true'] [data-studify-native-progress-fill='true']{background:#1ed760!important;}",
      "[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true']:hover [data-studify-native-progress-thumb='true'],[data-studify-native-bottom-player='true'] [data-studify-native-bottom-progress='true'][data-studify-dragging='true'] [data-studify-native-progress-thumb='true']{opacity:1!important;}"
    ].join("\n");
  }

  function ensureStyle() {
    if (document.getElementById("studify-offline-shell-style")) return;
    const style = document.createElement("style");
    style.id = "studify-offline-shell-style";
    style.textContent = [
      typeof global.__studifyOfflineComponentCss === "string" ? global.__studifyOfflineComponentCss : "",
      nativeBottomPlayerVisualCss()
    ].join("\n");
    document.head.appendChild(style);
  }

  function clearStudifyOverlayInlineStyles(node) {
    if (!node || !node.style) return;
    node.style.removeProperty("position");
    node.style.removeProperty("top");
    node.style.removeProperty("left");
    node.style.removeProperty("right");
    node.style.removeProperty("bottom");
    node.style.removeProperty("z-index");
    node.style.removeProperty("background");
    node.style.removeProperty("overflow");
  }

  function root(parent, surface) {
    let node = document.getElementById("studify-offline-root");
    if (!node) {
      node = document.createElement("div");
      node.id = "studify-offline-root";
      node.setAttribute("data-studify-owned", "true");
      node.setAttribute("data-studify-offline-shell", "true");
      (parent || document.body).appendChild(node);
    }
    else if (parent && node.parentElement !== parent) {
      clearStudifyOverlayInlineStyles(node);
      parent.appendChild(node);
    }
    if (surface) {
      const previousSurface = node.getAttribute("data-studify-shell-surface");
      if (previousSurface && previousSurface !== surface) {
        clearStudifyOverlayInlineStyles(node);
      }
      node.setAttribute("data-studify-shell-surface", surface);
    }
    return node;
  }

  function restoreHiddenHomeNodes() {
    hiddenHomeNodes.forEach(function restore(entry) {
      if (!entry || !entry.node) return;
      if (entry.previousDisplay == null) {
        entry.node.style.removeProperty("display");
      }
      else {
        entry.node.style.display = entry.previousDisplay;
      }
      entry.node.removeAttribute("data-studify-hidden-by-offline-home");
    });
    hiddenHomeNodes = [];
  }

  function findHomeHost() {
    const selectors = [
      "[data-testid='home-page']",
      ".main-view-container__scroll-node-child",
      "main",
      "#main-view"
    ];
    for (let index = 0; index < selectors.length; index += 1) {
      const node = document.querySelector(selectors[index]);
      if (node) return node;
    }
    return document.body;
  }

  function findPlaylistHost() {
    const selectors = [
      "[data-testid='main-view-container']",
      "[data-testid='main']",
      "[role='main']",
      "main",
      "#main-view",
      ".main-view-container__scroll-node-child",
      "[data-testid='home-page']"
    ];
    for (let index = 0; index < selectors.length; index += 1) {
      const node = document.querySelector(selectors[index]);
      if (node) return node;
    }
    return document.body;
  }

  function hideHomeSiblings(host, rootNode) {
    restoreHiddenHomeNodes();
    if (!host || !host.children) return;
    markSpotifyTopbarAsHidden();
    Array.prototype.forEach.call(host.children, function hide(child) {
      if (!child || child === rootNode || child.getAttribute && child.getAttribute("data-studify-owned") === "true") return;
      hiddenHomeNodes.push({
        node: child,
        previousDisplay: child.style && child.style.display ? child.style.display : null
      });
      child.setAttribute("data-studify-hidden-by-offline-home", "true");
      child.style.display = "none";
    });
  }

  function isPlaylistRoute() {
    const href = String(global.location && global.location.href || "");
    return /playlist[:/]/i.test(href);
  }

  function normalizePlaylistKey(value) {
    return String(value || "")
      .replace(/^spotify:playlist:/i, "")
      .trim()
      .toLowerCase();
  }

  function normalizePlainText(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function neutralizeNativeDocumentTitle() {
    if (document && typeof document.title === "string") {
      document.title = "Spotify - Web Player: Music for everyone";
    }
  }

  function extractPlaylistId(value) {
    const candidate = String(value || "").trim();
    if (!candidate) {
      return "";
    }

    const spotifyMatch = candidate.match(/^spotify:playlist:([^:/?#]+)$/i);
    if (spotifyMatch) {
      return normalizePlaylistKey(spotifyMatch[1] || "");
    }

    const pathMatch = candidate.match(/playlist[/:]([^/?#]+)/i);
    if (pathMatch) {
      try {
        return normalizePlaylistKey(decodeURIComponent(pathMatch[1] || ""));
      }
      catch (error) {
        return normalizePlaylistKey(pathMatch[1] || "");
      }
    }

    if (/^studify:[^?#]+$/i.test(candidate)) {
      return normalizePlaylistKey(candidate);
    }

    if (/^[a-z0-9_-]{4,}$/i.test(candidate)) {
      return normalizePlaylistKey(candidate);
    }

    return "";
  }

  function playlistRouteForKey(value) {
    const playlistId = extractPlaylistId(value);
    if (!playlistId) {
      return "";
    }
    if (!global.location || !global.location.href) {
      return "/playlist/" + encodeURIComponent(playlistId);
    }
    try {
      const url = new URL(global.location.href);
      url.pathname = "/playlist/" + encodeURIComponent(playlistId);
      url.search = "";
      url.hash = "";
      return url.toString();
    }
    catch (error) {
      return "/playlist/" + encodeURIComponent(playlistId);
    }
  }

  function syncPlaylistRoute(selection) {
    const playlistRoute = playlistRouteForKey(selection && (selection.__studifyPlaylistKey || selection.key || selection.uri || selection.href));
    const history = global.history;
    if (!playlistRoute) return false;
    if (!global.location) return false;
    if (history && typeof history.pushState === "function") {
      history.pushState({}, "", playlistRoute);
      return true;
    }
    if (typeof global.location.assign === "function") {
      global.location.assign(playlistRoute);
      return true;
    }
    if (typeof global.location.replace === "function") {
      global.location.replace(playlistRoute);
      return true;
    }
    global.location.href = playlistRoute;
    return true;
  }

  function currentPlaylistRouteKey() {
    const href = String(global.location && global.location.href || "");
    const path = href.split(/[?#]/)[0];
    const match = path.match(/playlist[/:]([^/?#]+)/i);
    if (!match) return null;
    try {
      return normalizePlaylistKey(decodeURIComponent(match[1] || ""));
    }
    catch (error) {
      return normalizePlaylistKey(match[1] || "");
    }
  }

  function clearActiveSelection() {
    activeSelection = null;
    activeSelectionPlaylistKey = null;
    hoveredTrackKey = null;
    selectedTrackKey = null;
  }

  function setHoveredTrackKey(trackKey) {
    hoveredTrackKey = trackKey || null;
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-track-row]"), function updateHover(row) {
      const rowKey = String(row.getAttribute("data-studify-track-key") || "");
      row.setAttribute("data-studify-hovered", hoveredTrackKey && rowKey === hoveredTrackKey ? "true" : "false");
    });
  }

  function syncRenderedTrackSelection() {
    const playingTrackKey = String(playbackSnapshot && playbackSnapshot.currentTrackKey || "");
    const playbackIsPlaying = isOfflinePlaybackActuallyPlaying(playbackSnapshot, currentPlaybackTrack());
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-track-row]"), function updateSelection(row) {
      const rowKey = String(row.getAttribute("data-studify-track-key") || "");
      row.setAttribute("data-studify-selected", selectedTrackKey && rowKey === selectedTrackKey ? "true" : "false");
      row.setAttribute("data-studify-playing-visual", playbackIsPlaying && playingTrackKey && rowKey === playingTrackKey ? "true" : "false");
    });
  }

  function offlineModeActive() {
    const modeStore = global.__studifyModeStore;
    const mode = modeStore && typeof modeStore.get === "function" ? modeStore.get() : "";
    return mode === "offline" || global.__studifyMode === "offline";
  }

  function isEditableElement(node) {
    const tagName = String(node && node.tagName || "").toLowerCase();
    return Boolean(node && (node.isContentEditable || tagName === "input" || tagName === "textarea" || tagName === "select"));
  }

  function isVisibleElement(node) {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    const style = global.getComputedStyle ? global.getComputedStyle(node) : null;
    return !style || style.display !== "none" && style.visibility !== "hidden";
  }

  function hasVisibleNativeTrackRows() {
    const rows = Array.prototype.slice.call(document.querySelectorAll("[data-testid='tracklist-row']"));
    return rows.some(function visibleNativeRow(row) {
      return row && (!row.closest || !row.closest("#studify-offline-root")) && isVisibleElement(row);
    });
  }

  function normalizeOnlineRouteAfterOfflineExit() {
    if (offlineModeActive()) return;
    const href = String(global.location && global.location.href || "");
    if (!/\/playlist\//i.test(href)) return;
    if (hasVisibleNativeTrackRows()) return;
    try {
      const url = new URL(href);
      url.pathname = "/";
      url.search = "";
      url.hash = "";
      global.history.replaceState({}, "", url.toString());
    }
    catch (error) {
      try {
        global.history.replaceState({}, "", "/");
      }
      catch (innerError) {
      }
    }
  }

  function findNativePlayPauseControl() {
    const controls = findNativePlayPauseControls();
    return controls.length ? controls[0] : null;
  }

  function findNativePlayPauseControls() {
    const hostSelectors = [
      "[data-studify-native-bottom-control='playpause']",
      "[data-testid='control-button-playpause']",
      "[data-testid='play-pause-button']",
      "[aria-label='Pause']",
      "[aria-label='Play']",
      "[role='button'][aria-label='Pause']",
      "[role='button'][aria-label='Play']"
    ];
    const fallbackSelectors = [
      "[data-studify-native-bottom-control='playpause']",
      "[data-testid='control-button-playpause']",
      "[data-testid='play-pause-button']"
    ];
    const seen = [];
    function pushControl(node) {
      if (!node || seen.indexOf(node) >= 0) return;
      const markedNative = node.getAttribute && node.getAttribute("data-studify-native-bottom-control") === "playpause";
      if ((!node.closest || !node.closest("#studify-offline-root,[data-studify-owned='true'],[data-studify-bottom-player-injection='true']")) && (markedNative || isVisibleElement(node))) {
        seen.push(node);
      }
    }
    const hosts = Array.prototype.slice.call(document.querySelectorAll("[data-studify-native-bottom-player='true'],[data-testid='now-playing-bar'],.Root__now-playing-bar,footer"));
    for (let hostIndex = 0; hostIndex < hosts.length; hostIndex += 1) {
      const host = hosts[hostIndex];
      if (!host || !host.querySelectorAll) continue;
      for (let index = 0; index < hostSelectors.length; index += 1) {
        const nodes = Array.prototype.slice.call(host.querySelectorAll(hostSelectors[index]));
        for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
          pushControl(nodes[nodeIndex]);
        }
      }
    }
    if (seen.length > 0) return seen;
    for (let index = 0; index < fallbackSelectors.length; index += 1) {
      const nodes = Array.prototype.slice.call(document.querySelectorAll(fallbackSelectors[index]));
      for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
        pushControl(nodes[nodeIndex]);
      }
    }
    return seen;
  }

  function findNativeBottomPlayerHost() {
    return document.querySelector("[data-studify-native-bottom-player='true'], [data-testid='now-playing-bar'], .Root__now-playing-bar, footer");
  }

  function ensureNativeBannerKeyboardTrap() {
    const host = findNativeBottomPlayerHost();
    if (!host) return null;

    let trap = host.querySelector("[data-studify-keyboard-trap='true']");
    if (trap) {
      wireNativeBannerKeyboardTrap(trap);
      return trap;
    }

    trap = document.createElement("input");
    trap.setAttribute("data-studify-keyboard-trap", "true");
    trap.setAttribute("aria-hidden", "true");
    trap.setAttribute("readonly", "readonly");
    trap.setAttribute("tabindex", "0");

    trap.style.position = "absolute";
    trap.style.width = "1px";
    trap.style.height = "1px";
    trap.style.opacity = "0";
    trap.style.pointerEvents = "none";
    trap.style.left = "-9999px";
    trap.style.top = "0";

    host.appendChild(trap);
    wireNativeBannerKeyboardTrap(trap);
    return trap;
  }

  function nativeNowPlayingText() {
    const host = document.querySelector("[data-testid='now-playing-widget'],[data-testid='now-playing-bar'],.Root__now-playing-bar,footer");
    return host ? String(host.textContent || "").replace(/\s+/g, " ").trim().slice(0, 240) : "";
  }

  function captureOfflineEntryPlaybackStatus(stage) {
    const nativePlayPause = findNativePlayPauseControl();
    const nativePlayPauseAria = nativePlayPause
      ? String(nativePlayPause.getAttribute("aria-label") || nativePlayPause.getAttribute("title") || "")
      : "";
    const media = Array.prototype.slice.call(document.querySelectorAll("audio, video")).map(function mapMedia(node, index) {
      return {
        index: index,
        tag: String(node.tagName || ""),
        studifyOwned: isStudifyOwnedMediaElement(node),
        paused: Boolean(node.paused),
        muted: Boolean(node.muted),
        currentTime: Number(node.currentTime || 0),
        duration: Number(node.duration || 0),
        readyState: Number(node.readyState || 0),
        src: String(node.currentSrc || node.src || "").slice(0, 260)
      };
    });
    const activeNativeMedia = media.filter(function isActiveNativeMedia(entry) {
      return !entry.studifyOwned && entry.paused === false;
    });
    const mediaSession = global.navigator && global.navigator.mediaSession || null;
    const metadata = mediaSession && mediaSession.metadata || null;
    const playbackState = mediaSession ? String(mediaSession.playbackState || "") : "";
    const inferredPlaying = /pause/i.test(nativePlayPauseAria) || playbackState === "playing" || activeNativeMedia.length > 0;
    return {
      stage: String(stage || ""),
      capturedAt: Date.now(),
      mode: global.__studifyModeStore && typeof global.__studifyModeStore.get === "function" ? global.__studifyModeStore.get() : "",
      inferredPlaying: inferredPlaying,
      evidence: {
        nativePlayPauseAria: nativePlayPauseAria,
        nativeNowPlayingText: nativeNowPlayingText(),
        documentTitle: String(document.title || ""),
        mediaSessionPlaybackState: playbackState,
        mediaSessionTitle: metadata ? String(metadata.title || "") : "",
        mediaSessionArtist: metadata ? String(metadata.artist || "") : "",
        domMediaCount: media.length,
        activeNativeMediaCount: activeNativeMedia.length,
        domMedia: media
      },
      pauseAttempted: false,
      nativeButtonClicked: false,
      domMediaPausedCount: 0,
      nativePlayPauseAriaAfter: ""
    };
  }

  function pauseInferredNativePlaybackForOfflineEntry(status) {
    const result = status || captureOfflineEntryPlaybackStatus("offline-entry-before-pause");
    result.pauseAttempted = Boolean(result.inferredPlaying);
    if (result.inferredPlaying) {
      const nativePlayPause = findNativePlayPauseControl();
      const aria = nativePlayPause ? String(nativePlayPause.getAttribute("aria-label") || nativePlayPause.getAttribute("title") || "") : "";
      if (nativePlayPause && /pause/i.test(aria)) {
        nativePlayerControlBridgeSuppressed = true;
        try {
          nativePlayPause.click();
          result.nativeButtonClicked = true;
        }
        catch (error) {
          result.nativeButtonClickError = String(error && error.message || error);
        }
        finally {
          global.setTimeout(function releaseNativeControlBridgeSuppression() {
            nativePlayerControlBridgeSuppressed = false;
          }, 0);
        }
      }
    }
    Array.prototype.forEach.call(document.querySelectorAll("audio, video"), function pauseNativeMedia(media) {
      if (isStudifyOwnedMediaElement(media)) return;
      try {
        if (!media.paused) {
          media.pause();
          result.domMediaPausedCount += 1;
        }
      } catch (_) {}
      try { media.muted = true; } catch (_) {}
    });
    const after = findNativePlayPauseControl();
    result.nativePlayPauseAriaAfter = after ? String(after.getAttribute("aria-label") || after.getAttribute("title") || "") : "";
    global.__studifyOfflineEntryPlaybackStatus = result;
    try { console.log("[Studify:offline-entry-playback-status]", result); } catch (_) {}
    logDiag("[Studify:offlineShell] Offline entry playback inferredPlaying=" + result.inferredPlaying + " pauseAttempted=" + result.pauseAttempted + " nativeButtonClicked=" + result.nativeButtonClicked + " domMediaPausedCount=" + result.domMediaPausedCount);
    return result;
  }

  function captureOnlineEntryPlaybackStatus(stage) {
    const snapshot = currentBottomPlayerSnapshot();
    const current = currentPlaybackTrack();
    const audioNode = currentBottomPlayerAudio();
    return {
      stage: String(stage || ""),
      capturedAt: Date.now(),
      mode: global.__studifyModeStore && typeof global.__studifyModeStore.get === "function" ? global.__studifyModeStore.get() : "",
      hadPlaybackController: Boolean(playbackController),
      hadAudio: Boolean(audioNode),
      wasPlaying: Boolean(snapshot && snapshot.isPlaying) || Boolean(audioNode && audioNode.paused === false),
      currentTrackKey: String(snapshot && snapshot.currentTrackKey || current && (current.key || current.uri) || selectedTrackKey || ""),
      currentTrackTitle: String(snapshot && snapshot.currentTrackTitle || current && current.title || ""),
      audioSrc: String(audioNode && (audioNode.currentSrc || audioNode.src) || snapshot && snapshot.audioSrc || ""),
      audioPausedBefore: audioNode ? Boolean(audioNode.paused) : true,
      audioCurrentTimeMsBefore: audioNode ? Math.round(Number(audioNode.currentTime || 0) * 1000) : Number(snapshot && snapshot.audioCurrentTimeMs || 0),
      stopAttempted: false,
      controllerPaused: false,
      controllerDestroyed: false,
      audioPausedAfter: true,
      error: ""
    };
  }

  function stopOfflinePlaybackForOnlineEntry(status) {
    const result = status || captureOnlineEntryPlaybackStatus("online-entry-before-stop");
    result.stopAttempted = Boolean(result.hadPlaybackController || result.hadAudio || result.currentTrackKey);
    try {
      if (playbackController && typeof playbackController.pause === "function") {
        playbackSnapshot = playbackController.pause() || playbackSnapshot;
        result.controllerPaused = true;
      }
      const audioNode = currentBottomPlayerAudio();
      if (audioNode && typeof audioNode.pause === "function") {
        audioNode.pause();
      }
      if (playbackController && typeof playbackController.destroy === "function") {
        playbackController.destroy();
        result.controllerDestroyed = true;
      }
    }
    catch (error) {
      result.error = String(error && error.message || error);
    }
    const afterAudio = currentBottomPlayerAudio();
    result.audioPausedAfter = afterAudio ? Boolean(afterAudio.paused) : true;
    playbackController = null;
    playbackSnapshot = null;
    global.__studifyOnlineEntryPlaybackStatus = result;
    try { console.log("[Studify:online-entry-playback-status]", result); } catch (_) {}
    logDiag("[Studify:offlineShell] Online entry playback wasPlaying=" + result.wasPlaying + " stopAttempted=" + result.stopAttempted + " controllerPaused=" + result.controllerPaused + " controllerDestroyed=" + result.controllerDestroyed + " audioPausedAfter=" + result.audioPausedAfter);
    return result;
  }

  function findBottomPlayerPlayPauseControl() {
    const controls = Array.prototype.slice.call(document.querySelectorAll("[data-studify-bottom-player-injection='true'] [data-studify-bottom-control='playpause']"));
    for (let index = 0; index < controls.length; index += 1) {
      const control = controls[index];
      if (control && control.getAttribute("data-studify-disabled") !== "true" && control.getAttribute("aria-disabled") !== "true" && isVisibleElement(control)) {
        return control;
      }
    }
    return null;
  }

  function nativePlayPauseIconMarkup(isPlaying) {
    return isPlaying
      ? bottomPlayerIcon(BOTTOM_PLAYER_ICONS.pause)
      : bottomPlayerIcon(BOTTOM_PLAYER_ICONS.play);
  }

  function removeNativePlayPauseOverlay(control) {
    if (!control || !control.querySelectorAll) return;
    Array.prototype.forEach.call(control.querySelectorAll("[data-studify-native-playpause-overlay='true']"), function removeOverlay(node) {
      if (node && node.parentElement && typeof node.parentElement.removeChild === "function") {
        node.parentElement.removeChild(node);
      }
      else if (node && typeof node.remove === "function") {
        node.remove();
      }
    });
  }

  function syncNativePlayPauseOverlay(control, isPlaying) {
    if (!control || !control.appendChild || !control.querySelector) return false;
    let overlay = control.querySelector("[data-studify-native-playpause-overlay='true']");
    if (!overlay) {
      overlay = document.createElement("span");
      overlay.setAttribute("data-studify-native-playpause-overlay", "true");
      overlay.setAttribute("data-studify-owned", "true");
      overlay.setAttribute("aria-hidden", "true");
      control.appendChild(overlay);
    }
    const iconMarkup = nativePlayPauseIconMarkup(isPlaying);
    if (overlay.innerHTML !== iconMarkup) {
      overlay.innerHTML = iconMarkup;
    }
    return true;
  }

  function syncNativePlayPauseVisualState(isPlaying) {
    const controls = findNativePlayPauseControls();
    if (!controls.length) return false;
    const label = isPlaying ? "Pause" : "Play";
    controls.forEach(function syncNativePlayPauseControl(control) {
      if (!control || !control.setAttribute) return;
      if (!Object.prototype.hasOwnProperty.call(control, "__studifyOriginalAriaLabel")) {
        control.__studifyOriginalAriaLabel = control.getAttribute("aria-label");
      }
      if (!Object.prototype.hasOwnProperty.call(control, "__studifyOriginalTitle")) {
        control.__studifyOriginalTitle = control.getAttribute("title");
      }
      control.setAttribute("aria-label", label);
      control.setAttribute("title", label);
      control.setAttribute("data-studify-native-bottom-control", "playpause");
      control.setAttribute("data-studify-native-playback-state", isPlaying ? "playing" : "paused");
      control.setAttribute("data-studify-native-icon", isPlaying ? "pause" : "play");
      syncNativePlayPauseOverlay(control, isPlaying);
    });
    return true;
  }

  function isSpaceKeyboardEvent(event) {
    const key = String(event && event.key || "");
    const code = String(event && event.code || "");
    return (
      key === " " ||
      key === "Spacebar" ||
      code === "Space" ||
      event.keyCode === 32 ||
      event.which === 32
    );
  }

  function hardStopKeyboardEvent(event) {
    if (!event) return;
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    event.cancelBubble = true;
    event.returnValue = false;
  }

  function handleBottomPlayerKeyboardTrapEvent(event, source) {
    if (!offlineModeActive()) return false;
    if (!isSpaceKeyboardEvent(event)) return false;
    hardStopKeyboardEvent(event);
    event.__studifyOfflineSpaceHandled = true;
    event.__studifyBottomPlayerActionSource =
      event.__studifyBottomPlayerActionSource || source || "spacebar-banner";
    if (event.type === "keydown" && !event.repeat) {
      routeSpaceToBottomPlayerPlayPause(event);
    }
    return true;
  }

  function wireNativeBannerKeyboardTrap(trap) {
    if (!trap || !trap.addEventListener) return trap;
    if (trap.getAttribute && trap.getAttribute("data-studify-keyboard-trap-wired") === "true") return trap;
    if (trap.setAttribute) trap.setAttribute("data-studify-keyboard-trap-wired", "true");
    trap.addEventListener("keydown", function onNativeBannerTrapKeyDown(event) {
      handleBottomPlayerKeyboardTrapEvent(event, "native-banner-trap");
    }, true);
    trap.addEventListener("keyup", function onNativeBannerTrapKeyUp(event) {
      handleBottomPlayerKeyboardTrapEvent(event, "native-banner-trap");
    }, true);
    return trap;
  }

  function findBottomPlayerKeyboardTrap() {
    const traps = Array.prototype.slice.call(document.querySelectorAll(
      "[data-studify-bottom-player-injection='true'] [data-studify-keyboard-trap='true'], " +
      "[data-studify-native-bottom-player='true'] [data-studify-keyboard-trap='true'], " +
      "[data-studify-keyboard-trap='true']"
    ));
    for (let index = 0; index < traps.length; index += 1) {
      const trap = traps[index];
      if (trap && typeof trap.focus === "function") return trap;
    }
    return ensureNativeBannerKeyboardTrap();
  }

  function activeElementShouldKeepFocus() {
    const active = document.activeElement || null;
    if (!active || active === document.body || active === document.documentElement) return false;
    if (active.getAttribute && active.getAttribute("data-studify-keyboard-trap") === "true") return false;
    if (isEditableElement(active)) return true;
    if (activeBottomSlider) return true;
    if (active.closest && active.closest("[data-studify-dragging='true'],[data-studify-slider='progress'],[data-studify-slider='volume']")) return true;
    return false;
  }

  function focusBottomPlayerPlayPause(reason) {
    if (!offlineModeActive()) return false;
    if (activeElementShouldKeepFocus()) return false;
    const control = findBottomPlayerKeyboardTrap() || findBottomPlayerPlayPauseControl();
    if (!control || typeof control.focus !== "function") return false;
    try {
      control.focus({ preventScroll: true });
    }
    catch (error) {
      try { control.focus(); } catch (_) {}
    }
    lastBottomPlayerKeyboardFocusAt = Date.now();
    lastBottomPlayerKeyboardFocusReason = String(reason || "");
    return document.activeElement === control;
  }

  function routeSpaceToBottomPlayerPlayPause(event) {
    const control = findBottomPlayerPlayPauseControl();

    logDiag("[Studify:offlineShell] Routing space to bottom player play/pause control");

    if (event) {
      event.__studifyBottomPlayerActionSource =
      event.__studifyBottomPlayerActionSource || "spacebar-banner";
    }

    if (control) {
      return activateBottomPlayerControl(control, event);
    }

    // Native banner mode: visually native, logically seeded.
    return activateBottomPlayerAction("playpause", event, null);
  }

  function syntheticSpacebarBannerEvent() {
    return {
      type: "keydown",
      repeat: false,
      __studifyBottomPlayerActionSource: "spacebar-banner"
    };
  }

  function isStudifyOwnedMediaElement(node) {
    if (!node) return false;
    if (node.__studifyOfflineAudio === true) return true;
    const controllerAudio = currentBottomPlayerAudio();
    return Boolean(controllerAudio && node === controllerAudio);
  }

  function selectedPlaybackKey() {
    return selectedTrackKey || (state.tracks[currentIndex] && (state.tracks[currentIndex].key || state.tracks[currentIndex].uri)) || "";
  }

  function nativeBottomPlayerActionFromTarget(target) {
    const control = target && target.closest
      ? target.closest("button,[role='button'],[data-testid],[aria-label],[role='slider']")
      : null;
    if (!control || control.closest && control.closest("#studify-offline-root,[data-studify-owned='true'],[data-studify-bottom-player-injection='true']")) {
      return { action: "", control: null };
    }
    const testId = String(control.getAttribute && control.getAttribute("data-testid") || "").toLowerCase();
    const aria = String(control.getAttribute && (control.getAttribute("aria-label") || control.getAttribute("title")) || "").toLowerCase();
    const studifyNative = String(control.getAttribute && control.getAttribute("data-studify-native-bottom-control") || "").toLowerCase();
    if (studifyNative) return { action: studifyNative, control: control };
    if (testId.indexOf("playpause") >= 0 || testId.indexOf("play-pause") >= 0 || aria === "play" || aria === "pause") return { action: "playpause", control: control };
    if (testId.indexOf("skip-forward") >= 0 || aria === "next") return { action: "next", control: control };
    if (testId.indexOf("skip-back") >= 0 || aria === "previous") return { action: "previous", control: control };
    if (testId.indexOf("shuffle") >= 0 || aria.indexOf("shuffle") >= 0) return { action: "shuffle", control: control };
    if (testId.indexOf("repeat") >= 0 || aria.indexOf("repeat") >= 0) return { action: "repeat", control: control };
    if (testId.indexOf("playback-progressbar") >= 0 || aria.indexOf("seek") >= 0) return { action: "seek", control: control };
    if (testId.indexOf("volume") >= 0 || aria.indexOf("volume") >= 0) return { action: "volume-slider", control: control };
    if (aria.indexOf("lyrics") >= 0 || aria.indexOf("connect to a device") >= 0 || aria.indexOf("devices") >= 0 || aria.indexOf("mini player") >= 0 || aria.indexOf("miniplayer") >= 0) {
      return { action: "disabled", control: control };
    }
    return { action: "", control: control };
  }

  function neutralizeNativeMediaElement(node) {
    if (!node || typeof node.pause !== "function") return;
    nativeMediaBoundarySuppressed = true;
    try {
      node.pause();
    }
    catch (error) {}
    finally {
      setTimeout(function releaseNativeMediaBoundarySuppression() {
        nativeMediaBoundarySuppressed = false;
      }, 0);
    }
  }

  function routeNativeMediaBoundaryToStudify(node) {
    console.log("penis4");
    if (!offlineModeActive() || nativeMediaBoundarySuppressed || isStudifyOwnedMediaElement(node)) return false;
    if (!selectedPlaybackKey() && currentIndex < 0) return false;
    const now = Date.now();
    if (now - lastNativeMediaBoundaryActionAt < 300) {
      neutralizeNativeMediaElement(node);
      return true;
    }
    lastNativeMediaBoundaryActionAt = now;
    neutralizeNativeMediaElement(node);
    if (nativeMediaBoundaryRoutingBlocked) {
      return true;
    }
    if (routeSpaceToBottomPlayerPlayPause(syntheticSpacebarBannerEvent())) {
      return true;
    }
    toggleOfflinePlaybackFromNativeControl();
    return true;
  }

  function installNativeMediaBoundary() {
    console.log("penis6");
    if (nativeMediaBoundaryInstalled) return;
    nativeMediaBoundaryInstalled = true;
    const mediaProto = global.HTMLMediaElement && global.HTMLMediaElement.prototype;
    if (mediaProto && typeof mediaProto.play === "function" && mediaProto.__studifyOfflinePlayPatched !== true) {
      const nativePlay = mediaProto.play;
      const nativePause = typeof mediaProto.pause === "function" ? mediaProto.pause : null;
      mediaProto.play = function studifyOfflinePlayBoundary() {
        console.log("penis3");
        if (routeNativeMediaBoundaryToStudify(this)) {
          return Promise.resolve();
        }
        return nativePlay.apply(this, arguments);
      };
      if (nativePause) {
        mediaProto.pause = function studifyOfflinePauseBoundary() {
          if (routeNativeMediaBoundaryToStudify(this)) {
            return undefined;
          }
          return nativePause.apply(this, arguments);
        };
      }
      mediaProto.__studifyOfflinePlayPatched = true;
    }
    document.addEventListener("play", function onNativeMediaPlay(event) {
      routeNativeMediaBoundaryToStudify(event.target);
    }, true);
    document.addEventListener("pause", function onNativeMediaPause(event) {
      routeNativeMediaBoundaryToStudify(event.target);
    }, true);
  }
  installNativeMediaBoundary();

  function routeMediaSessionActionToStudify(action) {
    console.log("penis2");
    if (!offlineModeActive()) return false;
    if (action === "previoustrack") {
      movePlayback("previous");
      return true;
    }
    if (action === "nexttrack") {
      movePlayback("next");
      return true;
    }
    if (action === "play" || action === "pause" || action === "stop") {
      if (!selectedPlaybackKey() && currentIndex < 0) return true;
      if (routeSpaceToBottomPlayerPlayPause(syntheticSpacebarBannerEvent())) {
        return true;
      }
      toggleOfflinePlaybackFromNativeControl();
      return true;
    }
    return false;
  }

  function mediaSessionBoundaryHandler(action) {
    return function handleMediaSessionAction(details) {
      if (routeMediaSessionActionToStudify(action)) return;
      const nativeHandler = mediaSessionNativeHandlers[action];
      if (typeof nativeHandler === "function") {
        return nativeHandler(details);
      }
    };
  }

  function installMediaSessionBoundary() {
    if (mediaSessionBoundaryInstalled) return;
    const session = global.navigator && global.navigator.mediaSession;
    if (!session || typeof session.setActionHandler !== "function") return;
    mediaSessionBoundaryInstalled = true;
    const nativeSetActionHandler = session.setActionHandler.bind(session);
    const actions = ["play", "pause", "stop", "previoustrack", "nexttrack"];
    session.setActionHandler = function studifySetActionHandlerBoundary(action, handler) {
      const name = String(action || "");
      if (actions.indexOf(name) >= 0) {
        mediaSessionNativeHandlers[name] = typeof handler === "function" ? handler : null;
        return nativeSetActionHandler(name, handler ? mediaSessionBoundaryHandler(name) : null);
      }
      return nativeSetActionHandler(action, handler);
    };
    actions.forEach(function installActionHandler(action) {
      try {
        nativeSetActionHandler(action, mediaSessionBoundaryHandler(action));
      }
      catch (error) {}
    });
  }

  function nativeDocumentTitleLooksLeaked() {
    if (!offlineModeActive()) return "";
    if (!selectedPlaybackKey() && currentIndex < 0) return "";
    const title = String(document.title || "").trim();
    if (!title || /^spotify(?:\s+-\s+web player.*)?$/i.test(title)) return "";
    const selectedTrack = currentPlaybackTrack() || state.tracks[currentIndex] || null;
    const selectedTitle = normalizePlainText(selectedTrack && selectedTrack.title || "");
    const normalizedTitle = normalizePlainText(title);
    if (selectedTitle && normalizedTitle.indexOf(selectedTitle) >= 0) return "";
    return title;
  }

  function handleNativeTitleLeak() {
    const title = nativeDocumentTitleLooksLeaked();
    if (!title) return false;
    const now = Date.now();
    const signature = selectedPlaybackKey() + "::" + title;
    if (signature === lastNativeTitleLeakSignature && now - lastNativeTitleLeakHandledAt < 350) return true;
    lastNativeTitleLeakSignature = signature;
    lastNativeTitleLeakHandledAt = now;
    neutralizeNativeDocumentTitle();
    if (nativeMediaBoundaryRoutingBlocked) {
      return true;
    }
    if (routeSpaceToBottomPlayerPlayPause(syntheticSpacebarBannerEvent())) {
      return true;
    }
    toggleOfflinePlaybackFromNativeControl();
    return true;
  }

  function installNativeTitleLeakMonitor() {
    if (nativeTitleLeakMonitorInstalled) return;
    const setIntervalFn = typeof global.setInterval === "function"
      ? global.setInterval.bind(global)
      : (typeof setInterval === "function" ? setInterval : null);
    if (!setIntervalFn) return;
    nativeTitleLeakMonitorInstalled = true;
    setIntervalFn(handleNativeTitleLeak, 50);
  }

  function installNativePlayerControlBridge() {
    if (nativePlayerControlBridgeInstalled) return;
    nativePlayerControlBridgeInstalled = true;

    installNativeMediaBoundary();
    installMediaSessionBoundary();
    installNativeTitleLeakMonitor();

    let suppressNativeClickUntil = 0;
    let refocusTimer = 0;

    function isSpaceEvent(event) {
      return isSpaceKeyboardEvent(event);
    }

    function hardStopEvent(event) {
      hardStopKeyboardEvent(event);
    }

    function isTextOrSliderTarget(target) {
      if (!target || !target.closest) return false;
      if (target.closest("[data-studify-keyboard-trap='true']")) return false;
      return Boolean(
        target.closest(
          "input, textarea, select, [contenteditable='true'], " +
          "[data-studify-slider='progress'], [data-studify-slider='volume'], " +
          "[data-studify-dragging='true']"
        )
      );
    }

    function scheduleBottomPlayerKeyboardFocus(reason, event) {
      if (!offlineModeActive()) return;
      if (event && isTextOrSliderTarget(event.target)) return;

      if (refocusTimer) {
        clearTimeout(refocusTimer);
        refocusTimer = 0;
      }

      refocusTimer = setTimeout(function refocusStudifyKeyboardTrap() {
        refocusTimer = 0;
        if (!offlineModeActive()) return;
        if (document.activeElement && isTextOrSliderTarget(document.activeElement)) return;

        const before = document.activeElement;
        const focused = focusBottomPlayerPlayPause(reason);
        const after = document.activeElement;

        if (focused && before !== after) {
          try {
            console.log("[Studify:focus-retention]", {
              reason,
              focused,
              activeElement: after,
            });
          } catch (_) {}
        }
      }, 0);
    }

    function onOfflineSpaceKeyDown(event) {
      console.log("[Studify:space-keydown-enter]", {
        key: event.key,
        code: event.code,
        keyCode: event.keyCode,
        repeat: event.repeat,
        target: event.target,
        activeElement: document.activeElement,
        offline: offlineModeActive(),
      });

      if (!offlineModeActive()) return;
      if (!isSpaceEvent(event)) return;

      hardStopEvent(event);

      suppressNativeClickUntil = Date.now() + 900;
      scheduleBottomPlayerKeyboardFocus("space-keydown", event);

      if (event.__studifyOfflineSpaceHandled === true) return;
      event.__studifyOfflineSpaceHandled = true;

      logDiag("[Studify:offlineShell] Space keydown intercepted - initiating native control bridge");

      if (!event.repeat) {
        event.__studifyBottomPlayerActionSource = "real-space-keydown";

        if (!routeSpaceToBottomPlayerPlayPause(event)) {
          toggleOfflinePlaybackFromNativeControl("real-space-keydown");
        }
      }
    }

    function onOfflineSpaceKeyUp(event) {
      if (!offlineModeActive()) return;
      if (!isSpaceEvent(event)) return;

      console.log("[Studify:space-keyup-stop]", {
        key: event.key,
        code: event.code,
        target: event.target,
        activeElement: document.activeElement,
      });

      hardStopEvent(event);
      suppressNativeClickUntil = Date.now() + 450;
      scheduleBottomPlayerKeyboardFocus("space-keyup", event);
    }

    function onOfflineSpaceKeyPress(event) {
      if (!offlineModeActive()) return;
      if (!isSpaceEvent(event)) return;

      console.log("[Studify:space-keypress-stop]", {
        key: event.key,
        code: event.code,
        target: event.target,
        activeElement: document.activeElement,
      });

      hardStopEvent(event);
      suppressNativeClickUntil = Date.now() + 450;
    }

    function onOfflineBeforeInput(event) {
      if (!offlineModeActive()) return;
      if (isTextOrSliderTarget(event.target)) return;

      const data = typeof event.data === "string" ? event.data : "";
      const inputType = String(event.inputType || "");

      if (data.indexOf(" ") !== -1) {
        console.log("[Studify:beforeinput-space-stop]", {
          data,
          inputType,
          target: event.target,
        });

        hardStopEvent(event);
        suppressNativeClickUntil = Date.now() + 450;
      }
    }

    function onAnyOfflineClickRetainFocus(event) {
      if (!offlineModeActive()) return;

      const target = event.target;

      if (isTextOrSliderTarget(target)) return;

      scheduleBottomPlayerKeyboardFocus("after-" + event.type, event);
    }

    function onOfflineFocusRetainKeyboardTrap(event) {
      if (!offlineModeActive()) return;
      const target = event && event.target || document.activeElement;
      if (target && target.getAttribute && target.getAttribute("data-studify-keyboard-trap") === "true") return;
      if (isTextOrSliderTarget(target)) return;
      scheduleBottomPlayerKeyboardFocus("after-" + (event && event.type || "focus"), event);
    }

    document.addEventListener("click", function onNativePlayerControlClick(event) {
      if (!offlineModeActive()) return;

      const nativeBottomAction = nativeBottomPlayerActionFromTarget(event.target);
      const target = nativeBottomAction.control;

      if (!target) {
        scheduleBottomPlayerKeyboardFocus("native-click-no-target", event);
        return;
      }

      if (
        target.closest &&
        target.closest("#studify-offline-root,[data-studify-owned='true'],[data-studify-bottom-player-injection='true']")
      ) {
        scheduleBottomPlayerKeyboardFocus("studify-owned-click", event);
        return;
      }

      const testId = String(target.getAttribute("data-testid") || "").toLowerCase();
      const aria = String(target.getAttribute("aria-label") || target.getAttribute("title") || "").toLowerCase();

      if (Date.now() < suppressNativeClickUntil) {
        console.log("[Studify:native-click-suppressed-after-space]", {
          testId,
          aria,
          target,
        });

        hardStopEvent(event);
        scheduleBottomPlayerKeyboardFocus("suppressed-native-click", event);
        return;
      }

      if (nativePlayerControlBridgeSuppressed) return;
      if (!nativeBottomAction.action) {
        scheduleBottomPlayerKeyboardFocus("non-player-click", event);
        return;
      }
      if (nativeBottomAction.action === "seek" || nativeBottomAction.action === "volume-slider") {
        return;
      }

      hardStopEvent(event);

      event.__studifyBottomPlayerActionSource = "native-bottom-player-click";

      scheduleBottomPlayerKeyboardFocus("native-bottom-player-" + nativeBottomAction.action, event);
      if (nativeBottomAction.action === "disabled") return;
      activateBottomPlayerAction(nativeBottomAction.action, event, null);
    }, true);

    ["pointerdown", "mousedown", "mouseup"].forEach(function installNativeBannerPointerIntercept(type) {
      document.addEventListener(type, function onNativeBannerPointerIntercept(event) {
        if (!offlineModeActive()) return;

        const nativeBottomAction = nativeBottomPlayerActionFromTarget(event.target);
        if (!nativeBottomAction || !nativeBottomAction.action) return;
        if (nativeBottomAction.action === "seek" || nativeBottomAction.action === "volume-slider") return;

        if (
          nativeBottomAction.control &&
          nativeBottomAction.control.closest &&
          nativeBottomAction.control.closest("#studify-offline-root,[data-studify-owned='true'],[data-studify-bottom-player-injection='true']")
        ) {
          return;
        }

        hardStopEvent(event);
        event.__studifyBottomPlayerActionSource = "native-bottom-player-" + type;
        scheduleBottomPlayerKeyboardFocus("native-bottom-player-" + type, event);
      }, true);
    });

    ["pointerup", "mouseup", "click"].forEach(function installFocusRetention(type) {
      document.addEventListener(type, onAnyOfflineClickRetainFocus, true);
    });

    document.addEventListener("focusin", onOfflineFocusRetainKeyboardTrap, true);
    document.addEventListener("focusout", onOfflineFocusRetainKeyboardTrap, true);

    [global, document, document.documentElement, document.body].forEach(function addSpaceListeners(target) {
      if (!target || !target.addEventListener) return;

      target.addEventListener("keydown", onOfflineSpaceKeyDown, { capture: true, passive: false });
      target.addEventListener("keypress", onOfflineSpaceKeyPress, { capture: true, passive: false });
      target.addEventListener("keyup", onOfflineSpaceKeyUp, { capture: true, passive: false });
      target.addEventListener("beforeinput", onOfflineBeforeInput, { capture: true, passive: false });
      target.addEventListener("textInput", onOfflineBeforeInput, { capture: true, passive: false });
    });

    scheduleBottomPlayerKeyboardFocus("install-native-player-control-bridge");
  }
  function neutralizeAllNativePlayback() {
    const allMedia = global.document && global.document.querySelectorAll ? global.document.querySelectorAll("audio, video") : [];
    Array.prototype.forEach.call(allMedia, function neutralizeMedia(media) {
      if (!isStudifyOwnedMediaElement(media)) {
        try { media.pause(); } catch (_) {}
        try { media.muted = true; } catch (_) {}
      }
    });
    return true;
  }

  function createUiAudioTransport() {
    return {
      src: "",
      currentTime: 0,
      duration: 0,
      paused: true,
      addEventListener: function noop() {},
      removeEventListener: function noop() {},
      play: function play() {
        this.paused = false;
        return Promise.resolve();
      },
      pause: function pause() {
        this.paused = true;
      }
    };
  }

  function ensurePlaybackController() {
    if (playbackController) return playbackController;
    const factory = global.__studifyOfflinePlaybackControllerFactory;
    if (!factory || typeof factory.createPlaybackController !== "function") return null;
    playbackController = factory.createPlaybackController({
      AudioCtor: global.Audio
    });
    if (playbackController.audio) {
      playbackController.audio.__studifyOfflineAudio = true;
    }
    playbackSnapshot = playbackController.snapshot();
    if (typeof playbackController.subscribe === "function") {
      playbackController.subscribe(function onPlaybackSnapshot(snapshot) {
        playbackSnapshot = snapshot;
        if (activeBottomSlider) return;
        const track = currentPlaybackTrack();
        selectedTrackKey = track ? String(track.key || track.uri || "") : "";
        if (track) {
          syncPlaybackUiFromSnapshot(track);
        }
      });
    }
    return playbackController;
  }

  function loadPlaybackPlaylist(startTrackKey) {
    const controller = ensurePlaybackController();
    if (!controller) return null;
    const playlist = state.playlist || {};
    playbackSnapshot = controller.loadPlaylist({
      playlistKey: playlist.key || activeSelectionPlaylistKey || "",
      playlistName: playlist.name || "",
      tracks: state.tracks || [],
      startTrackKey: startTrackKey || selectedTrackKey || ""
    });
    return controller;
  }

  function currentPlaybackTrack() {
    const snapshot = playbackSnapshot || playbackController && playbackController.snapshot && playbackController.snapshot();
    if (!snapshot || !snapshot.queue || snapshot.queueIndex < 0) return null;
    return snapshot.queue.entries[snapshot.queueIndex] || null;
  }

  function playbackSnapshotForProbe() {
    const snapshot = playbackSnapshot || playbackController && playbackController.snapshot && playbackController.snapshot();
    if (!snapshot) return {};
    const track = currentPlaybackTrack();
    const controllerAudio = playbackController && playbackController.audio || null;
    const audioError = controllerAudio && controllerAudio.error ? String(controllerAudio.error.code || controllerAudio.error.message || controllerAudio.error) : "";
    return {
      playlistKey: snapshot.playlistKey || "",
      playlistName: snapshot.playlistName || "",
      currentTrackKey: snapshot.currentTrackKey || "",
      selectedTrackKey: snapshot.selectedTrackKey || "",
      currentTrackTitle: track && track.title || "",
      currentTrackArtists: track && track.artists || "",
      queueIndex: Number(snapshot.queueIndex || 0),
      queueTrackCount: snapshot.queue && snapshot.queue.entries ? snapshot.queue.entries.length : 0,
      playableTrackCount: snapshot.queue && snapshot.queue.playableIndexes ? snapshot.queue.playableIndexes.length : 0,
      isPlaying: controllerAudio ? !Boolean(controllerAudio.paused) : Boolean(snapshot.isPlaying),
      repeatMode: snapshot.repeatMode || "off",
      shuffleEnabled: Boolean(snapshot.shuffleEnabled),
      shuffleMode: snapshot.shuffleMode || (snapshot.shuffleEnabled ? "shuffle" : "off"),
      lastAction: snapshot.lastAction || "",
      nativeBridgeLastAction: nativePlaybackBridgeLastAction || "",
      bottomPlayerKeyboardFocusAt: Number(lastBottomPlayerKeyboardFocusAt || 0),
      bottomPlayerKeyboardFocusReason: lastBottomPlayerKeyboardFocusReason || "",
      bottomPlayerKeyboardFocused: Boolean(document.activeElement && document.activeElement.getAttribute && (document.activeElement.getAttribute("data-studify-keyboard-trap") === "true" || document.activeElement.getAttribute("data-studify-bottom-control") === "playpause" || document.activeElement.getAttribute("data-studify-native-bottom-control") === "playpause")),
      bottomPlayerControlLastActionName: lastBottomPlayerControlActionName || "",
      bottomPlayerControlLastActionAt: Number(lastBottomPlayerControlActionAt || 0),
      bottomPlayerControlLastActionSource: lastBottomPlayerControlActionSource || "",
      bottomPlayerControlLastActionEventType: lastBottomPlayerControlActionEventType || "",
      audioSrc: controllerAudio ? String(controllerAudio.currentSrc || controllerAudio.src || "") : "",
      audioPaused: controllerAudio ? Boolean(controllerAudio.paused) : true,
      audioMuted: controllerAudio ? Boolean(controllerAudio.muted) : false,
      audioVolume: controllerAudio ? Number(controllerAudio.volume == null ? 1 : controllerAudio.volume) : 1,
      audioCurrentTimeMs: controllerAudio ? Math.round(Number(controllerAudio.currentTime || 0) * 1000) : 0,
      audioReadyState: controllerAudio ? Number(controllerAudio.readyState || 0) : 0,
      audioError: audioError
    };
  }

  function findBottomPlayerHost() {
    const selectors = [
      "[data-testid='now-playing-bar']",
      ".Root__now-playing-bar",
      "footer",
      "[data-testid='now-playing-widget']",
      "[data-testid='now-playing-bar'] [data-testid='now-playing-widget']"
    ];
    for (let index = 0; index < selectors.length; index += 1) {
      const node = document.querySelector(selectors[index]);
      if (node) return node;
    }
    return null;
  }

  function installStudifyOwnedEventFirewall(node) {
    if (!node || node.getAttribute("data-studify-owned-firewall") === "true") return;
    node.setAttribute("data-studify-owned-firewall", "true");
    ["pointerdown", "mousedown", "mouseup", "click", "dblclick"].forEach(function bindOwnedEvent(type) {
      node.addEventListener(type, function onOwnedEvent(event) {
        const studifyControl = studifyOwnedControlFromTarget(event.target, node);
        if (studifyControl) {
          if ((type === "mouseup" || type === "click") && studifyControl.getAttribute("data-studify-bottom-control")) {
            if (typeof event.preventDefault === "function") event.preventDefault();
            if (typeof event.stopPropagation === "function") event.stopPropagation();
            if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
            activateBottomPlayerControl(studifyControl, event);
          }
          return;
        }
        if (typeof event.preventDefault === "function") event.preventDefault();
        if (typeof event.stopPropagation === "function") event.stopPropagation();
        if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      }, true);
    });
  }

  function studifyOwnedControlFromTarget(target, rootNode) {
    let current = target;
    while (current && current !== rootNode && current !== document && current !== document.documentElement) {
      if (current.getAttribute) {
        if (current.getAttribute("data-studify-bottom-control")) return current;
        if (current.getAttribute("data-studify-row-play-toggle") === "true") return current;
        if (current.getAttribute("data-studify-playlist-play") === "true") return current;
      }
      current = current.parentElement || current.parentNode;
    }
    if (current && current.getAttribute && current.getAttribute("data-studify-bottom-control")) return current;
    return null;
  }

  function hideNativeBottomPlayerChildren(host) {
    Array.prototype.forEach.call(host && host.children || [], function hideNative(child) {
      if (!child || child.getAttribute && child.getAttribute("data-studify-bottom-player-injection") === "true") return;
      if (child.getAttribute && child.getAttribute("data-studify-hidden-by-offline-player") === "true") return;
      if (child.style && child.style.display) {
        child.setAttribute("data-studify-previous-display", child.style.display);
      }
      child.setAttribute("data-studify-hidden-by-offline-player", "true");
      child.style.display = "none";
    });
  }

  function clearBottomPlayerInjection() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-bottom-player-injection='true']"), function removeInjection(injection) {
      injection.remove();
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-hidden-by-offline-player='true']"), function restoreNative(node) {
      const previousDisplay = node.getAttribute("data-studify-previous-display");
      if (previousDisplay) {
        node.style.display = previousDisplay;
      }
      else {
        node.style.removeProperty("display");
      }
      node.removeAttribute("data-studify-hidden-by-offline-player");
      node.removeAttribute("data-studify-previous-display");
    });
  }

  const BOTTOM_PLAYER_ICONS = {
    check: "M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8m11.748-1.97a.75.75 0 0 0-1.06-1.06l-4.47 4.47-1.405-1.406a.75.75 0 1 0-1.061 1.06l2.466 2.467 5.53-5.53z",
    shuffle: [
      "M13.151.922a.75.75 0 1 0-1.06 1.06L13.109 3H11.16a3.75 3.75 0 0 0-2.873 1.34l-6.173 7.356A2.25 2.25 0 0 1 .39 12.5H0V14h.391a3.75 3.75 0 0 0 2.873-1.34l6.173-7.356a2.25 2.25 0 0 1 1.724-.804h1.947l-1.017 1.018a.75.75 0 0 0 1.06 1.06L15.98 3.75zM.391 3.5H0V2h.391c1.109 0 2.16.49 2.873 1.34L4.89 5.277l-.979 1.167-1.796-2.14A2.25 2.25 0 0 0 .39 3.5z",
      "m7.5 10.723.98-1.167.957 1.14a2.25 2.25 0 0 0 1.724.804h1.947l-1.017-1.018a.75.75 0 1 1 1.06-1.06l2.829 2.828-2.829 2.828a.75.75 0 1 1-1.06-1.06L13.109 13H11.16a3.75 3.75 0 0 1-2.873-1.34l-.787-.938z"
    ],
    smartShuffle: [
      "M4.502 0a.637.637 0 0 1 .634.58 4.84 4.84 0 0 0 .81 2.184c.515.739 1.297 1.356 2.487 1.486a.637.637 0 0 1 0 1.267c-1.19.13-1.972.747-2.487 1.487a4.8 4.8 0 0 0-.81 2.185.637.637 0 0 1-1.268 0 4.8 4.8 0 0 0-.81-2.185C2.543 6.265 1.76 5.648.57 5.518a.637.637 0 0 1 0-1.268c1.19-.13 1.972-.747 2.487-1.486a4.84 4.84 0 0 0 .81-2.185A.637.637 0 0 1 4.502 0m4.765 11.878c.056.065.126.15.198.236l.33.397.013.015A3 3 0 0 0 12.1 13.59h1.009l-.444.443a.75.75 0 0 0 1.061 1.06l2.254-2.253-2.254-2.254a.75.75 0 0 0-1.06 1.06l.443.444H12.1a1.5 1.5 0 0 1-1.146-.533l-.004-.005-.333-.4-.288-.343-.031-.035-.02-.021-.037-.037-.974 1.16Z",
      "M12.69 4.196a.75.75 0 0 1 1.06 0l2.254 2.254-2.254 2.254a.75.75 0 0 1-1.06-1.06l.443-.444h-1.008a1.5 1.5 0 0 0-1.15.536l-4.63 5.517c-.344.411-.982 1.021-1.822 1.021v-1.5c.122 0 .371-.124.674-.485l4.63-5.517A3 3 0 0 1 12.125 5.7h1.008l-.443-.443a.75.75 0 0 1 0-1.061"
    ],
    previous: "M3.3 1a.7.7 0 0 1 .7.7v5.15l9.95-5.744a.7.7 0 0 1 1.05.606v12.575a.7.7 0 0 1-1.05.607L4 9.149V14.3a.7.7 0 0 1-.7.7H1.7a.7.7 0 0 1-.7-.7V1.7a.7.7 0 0 1 .7-.7z",
    play: "M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288z",
    pause: "M2.7 1a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7zm8 0a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7z",
    next: "M12.7 1a.7.7 0 0 0-.7.7v5.15L2.05 1.107A.7.7 0 0 0 1 1.712v12.575a.7.7 0 0 0 1.05.607L12 9.149V14.3a.7.7 0 0 0 .7.7h1.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7z",
    repeat: "M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5A3.75 3.75 0 0 1 16 4.75v5a3.75 3.75 0 0 1-3.75 3.75H9.81l1.018 1.018a.75.75 0 1 1-1.06 1.06L6.939 12.75l2.829-2.828a.75.75 0 1 1 1.06 1.06L9.811 12h2.439a2.25 2.25 0 0 0 2.25-2.25v-5a2.25 2.25 0 0 0-2.25-2.25h-8.5A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75z",
    repeatOne: [
      "M0 4.75A3.75 3.75 0 0 1 3.75 1h.75v1.5h-.75A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75zM12.25 2.5a2.25 2.25 0 0 1 2.25 2.25v5A2.25 2.25 0 0 1 12.25 12H9.81l1.018-1.018a.75.75 0 0 0-1.06-1.06L6.939 12.75l2.829 2.828a.75.75 0 1 0 1.06-1.06L9.811 13.5h2.439A3.75 3.75 0 0 0 16 9.75v-5A3.75 3.75 0 0 0 12.25 1h-.75v1.5z",
      "m8 1.85.77.694H6.095V1.488q1.046-.077 1.507-.385.474-.308.583-.913h1.32V8H8z",
      "M8.77 2.544 8 1.85v.693z"
    ],
    volume: [
      "M9.741.85a.75.75 0 0 1 .375.65v13a.75.75 0 0 1-1.125.65l-6.925-4a3.64 3.64 0 0 1-1.33-4.967 3.64 3.64 0 0 1 1.33-1.332l6.925-4a.75.75 0 0 1 .75 0zm-6.924 5.3a2.14 2.14 0 0 0 0 3.7l5.8 3.35V2.8zm8.683 4.29V5.56a2.75 2.75 0 0 1 0 4.88",
      "M11.5 13.614a5.752 5.752 0 0 0 0-11.228v1.55a4.252 4.252 0 0 1 0 8.127z"
    ],
    nowPlayingView: [
      "M11.196 8 6 5v6z",
      "M15.002 1.75A1.75 1.75 0 0 0 13.252 0h-10.5a1.75 1.75 0 0 0-1.75 1.75v12.5c0 .966.783 1.75 1.75 1.75h10.5a1.75 1.75 0 0 0 1.75-1.75zm-1.75-.25a.25.25 0 0 1 .25.25v12.5a.25.25 0 0 1-.25.25h-10.5a.25.25 0 0 1-.25-.25V1.75a.25.25 0 0 1 .25-.25z"
    ],
    lyrics: "M13.426 2.574a2.831 2.831 0 0 0-4.797 1.55l3.247 3.247a2.831 2.831 0 0 0 1.55-4.797M10.5 8.118l-2.619-2.62L4.74 9.075 2.065 12.12a1.287 1.287 0 0 0 1.816 1.816l3.06-2.688 3.56-3.129zM7.12 4.094a4.331 4.331 0 1 1 4.786 4.786l-3.974 3.493-3.06 2.689a2.787 2.787 0 0 1-3.933-3.933l2.676-3.045z",
    queue: "M15 15H1v-1.5h14zm0-4.5H1V9h14zm-14-7A2.5 2.5 0 0 1 3.5 1h9a2.5 2.5 0 0 1 0 5h-9A2.5 2.5 0 0 1 1 3.5m2.5-1a1 1 0 0 0 0 2h9a1 1 0 1 0 0-2z",
    devices: [
      "M6 2.75C6 1.784 6.784 1 7.75 1h6.5c.966 0 1.75.784 1.75 1.75v10.5A1.75 1.75 0 0 1 14.25 15h-6.5A1.75 1.75 0 0 1 6 13.25zm1.75-.25a.25.25 0 0 0-.25.25v10.5c0 .138.112.25.25.25h6.5a.25.25 0 0 0 .25-.25V2.75a.25.25 0 0 0-.25-.25zm-6 0a.25.25 0 0 0-.25.25v6.5c0 .138.112.25.25.25H4V11H1.75A1.75 1.75 0 0 1 0 9.25v-6.5C0 1.784.784 1 1.75 1H4v1.5zM4 15H2v-1.5h2z",
      "M13 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0m-1-5a1 1 0 1 1-2 0 1 1 0 0 1 2 0"
    ],
    miniplayer: [
      "M16 2.45c0-.8-.65-1.45-1.45-1.45H1.45C.65 1 0 1.65 0 2.45v11.1C0 14.35.65 15 1.45 15h5.557v-1.5H1.5v-11h13V7H16z",
      "M15.25 9.007a.75.75 0 0 1 .75.75v4.493a.75.75 0 0 1-.75.75H9.325a.75.75 0 0 1-.75-.75V9.757a.75.75 0 0 1 .75-.75z"
    ],
    fullscreen: "M0.25 3C0.25 2.0335 1.0335 1.25 2 1.25H5.375V2.75H2C1.86193 2.75 1.75 2.86193 1.75 3V5.42857H0.25V3ZM14 2.75H10.625V1.25H14C14.9665 1.25 15.75 2.0335 15.75 3V5.42857H14.25V3C14.25 2.86193 14.1381 2.75 14 2.75ZM1.75 10.5714V13C1.75 13.1381 1.86193 13.25 2 13.25H5.375V14.75H2C1.0335 14.75 0.25 13.9665 0.25 13V10.5714H1.75ZM14.25 13V10.5714H15.75V13C15.75 13.9665 14.9665 14.75 14 14.75H10.625V13.25H14C14.1381 13.25 14.25 13.1381 14.25 13Z"
  };

  function bottomPlayerIcon(path) {
    const paths = Array.isArray(path) ? path : [path];
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" class="e-91000-icon e-91000-baseline" viewBox="0 0 16 16">' + paths.map(function renderPath(value) {
      return '<path d="' + escapeHtml(value || "") + '"></path>';
    }).join("") + '</svg>';
  }

  function parseDurationMs(duration) {
    const parts = String(duration || "").trim().split(":").map(function toNumber(part) {
      return Number(part || 0);
    });
    if (!parts.length || parts.some(function invalid(value) { return !Number.isFinite(value); })) return 0;
    if (parts.length === 2) return Math.max(0, (parts[0] * 60 + parts[1]) * 1000);
    if (parts.length === 3) return Math.max(0, (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
    return 0;
  }

  function formatTimeMs(ms) {
    const seconds = Math.max(0, Math.floor(Number(ms || 0) / 1000));
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return minutes + ":" + String(remainder).padStart(2, "0");
  }

  function currentBottomPlayerSnapshot() {
    if (playbackController && typeof playbackController.snapshot === "function") {
      try { return playbackController.snapshot() || playbackSnapshot || {}; } catch (_) {}
    }
    return playbackSnapshot || {};
  }

  function currentBottomPlayerAudio() {
    return playbackController && playbackController.audio || audio || null;
  }

  function isOfflinePlaybackActuallyPlaying(snapshot, track) {
    const audioNode = currentBottomPlayerAudio();
    if (audioNode && track) return !audioNode.paused;
    return Boolean(snapshot && snapshot.isPlaying && track);
  }

  function trackKeyOf(track) {
    return String(track && (track.key || track.uri) || "");
  }

  function trackImageOf(track) {
    const firstCandidate = track && track.imageCandidates && track.imageCandidates[0];
    return String(track && (track.imageUrl || (typeof firstCandidate === "string" ? firstCandidate : firstCandidate && firstCandidate.url)) || "");
  }

  function replaceImageOnlyWhenChanged(container, image) {
    if (!container) return;
    const nextImage = String(image || "");
    const existing = container.querySelector && container.querySelector("img");
    const existingSrc = existing ? String(existing.getAttribute("src") || existing.currentSrc || existing.src || "") : "";
    if (!nextImage) {
      if (existing) existing.remove();
      if (!container.textContent) container.textContent = "";
      return;
    }
    if (existing) {
      if (existingSrc !== nextImage) {
        existing.setAttribute("src", nextImage);
      }
      return;
    }
    container.textContent = "";
    const imageNode = document.createElement("img");
    imageNode.setAttribute("src", nextImage);
    imageNode.setAttribute("alt", "");
    container.appendChild(imageNode);
  }

  function setBottomButtonSelected(control, selected) {
    if (!control) return;
    control.setAttribute("data-studify-selected", selected ? "true" : "false");
    if (selected) {
      control.setAttribute("data-active", "true");
    }
    else {
      control.removeAttribute("data-active");
    }
  }

  function setBottomSliderMs(control, currentMs, durationMs) {
    if (!control) return;
    const duration = Number(durationMs || 0);
    const current = Math.max(0, Number(currentMs || 0));
    const ratio = duration > 0 ? Math.max(0, Math.min(1, current / duration)) : 0;
    setSliderVisual(control, ratio);
    control.setAttribute("aria-valuemax", String(Math.round(duration)));
    control.setAttribute("aria-valuenow", String(Math.round(current)));
  }

  function setBottomSliderPercent(control, percent) {
    if (!control) return;
    const ratio = Math.max(0, Math.min(1, Number(percent || 0) / 100));
    setSliderVisual(control, ratio);
    control.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  }

  function renderBottomPlayerMarkup(track) {
    const snapshot = currentBottomPlayerSnapshot();
    const component = global.__studifyOfflineBottomPlayer;
    if (!component || typeof component.renderBottomPlayerMarkup !== "function") {
      logDiag("[Studify Offline] bottom player component missing");
      return "";
    }
    return component.renderBottomPlayerMarkup({
      track: track,
      snapshot: snapshot,
      audioNode: currentBottomPlayerAudio(),
      icons: BOTTOM_PLAYER_ICONS,
      escapeHtml: escapeHtml,
      formatTimeMs: formatTimeMs,
      parseDurationMs: parseDurationMs,
      isPlaying: isOfflinePlaybackActuallyPlaying(snapshot, track)
    });
  }

  function renderNativeBottomPlayer(track) {
    const adapter = global.__studifyNativeBottomPlayerAdapter;
    if (!adapter || typeof adapter.render !== "function") return false;
    const renderTrack = track || currentPlaybackTrack() || null;
    const snapshot = currentBottomPlayerSnapshot();
    const trackKey = trackKeyOf(renderTrack);
    const snapshotTrackKey = String(snapshot && snapshot.currentTrackKey || "");
    const renderSnapshot = !renderTrack
      ? Object.assign({}, snapshot, { audioCurrentTimeMs: 0, positionMs: 0 })
      : (trackKey && trackKey !== snapshotTrackKey
        ? Object.assign({}, snapshot, {
            audioCurrentTimeMs: 0,
            positionMs: 0,
            durationMs: Number(renderTrack.durationMs || parseDurationMs(renderTrack.duration || "") || snapshot.durationMs || 0)
          })
        : snapshot);
    const isPlaying = isOfflinePlaybackActuallyPlaying(renderSnapshot, renderTrack);
    clearBottomPlayerInjection();
    const result = adapter.render({
      document: document,
      track: renderTrack || null,
      snapshot: renderSnapshot,
      audioNode: currentBottomPlayerAudio(),
      isPlaying: isPlaying
    });
    if (!result || result.ok !== true) return false;
    const host = findNativeBottomPlayerHost();
    if (host && host.setAttribute) {
      host.setAttribute("data-studify-native-bottom-player", "true");
      host.setAttribute("data-studify-subjugated", "bottom-player");
      host.setAttribute("data-studify-current-track-key", String(renderTrack && (renderTrack.key || renderTrack.uri) || ""));
      host.setAttribute("data-studify-native-bottom-title", String(renderTrack && renderTrack.title || ""));
      host.setAttribute("data-studify-native-bottom-artist", String(renderTrack && renderTrack.artists || ""));
      host.setAttribute("data-studify-now-playing-available", String(Boolean(renderTrack && renderTrack.localDownloadAvailable && renderTrack.localDownloadUrl)));
    }
    syncNativePlayPauseVisualState(isPlaying);
    syncNativeShuffleRepeatVisualState(renderSnapshot);
    syncNativeProgressVisualState(renderSnapshot);
    if (!renderTrack) {
      resetNativeProgressVisualState();
    }
    ensureNativeBannerKeyboardTrap();

    setTimeout(function refocusAfterNativeBannerRender() {
      const focused = focusBottomPlayerPlayPause("native-banner-render");
      console.log("[Studify:focus] native banner trap refocus", {
        focused,
        activeElement: document.activeElement,
        reason: lastBottomPlayerKeyboardFocusReason
      });
    }, 0);

    return true;
  }

  function setNativeBottomButtonSelected(control, selected) {
    if (!control || !control.setAttribute) return;
    control.setAttribute("data-studify-selected", selected ? "true" : "false");
    if (selected) control.setAttribute("data-active", "true");
    else if (control.removeAttribute) control.removeAttribute("data-active");
  }

  function syncNativeShuffleRepeatVisualState(snapshot) {
    snapshot = snapshot || currentBottomPlayerSnapshot() || {};
    const host = findNativeBottomPlayerHost();
    if (!host || !host.querySelector) return false;

    const shuffleEnabled = Boolean(snapshot.shuffleEnabled);
    const shuffleMode = String(snapshot.shuffleMode || (shuffleEnabled ? "shuffle" : "off"));
    const shuffle = host.querySelector("[data-studify-native-bottom-control='shuffle'],[data-testid='control-button-shuffle']");
    if (shuffle) {
      if (shuffle.__studifyOriginalInnerHTML == null) {
        shuffle.__studifyOriginalInnerHTML = shuffle.innerHTML;
      }
      shuffle.setAttribute("data-studify-native-bottom-control", "shuffle");
      shuffle.setAttribute("data-studify-shuffle-mode", shuffleEnabled ? shuffleMode : "off");
      shuffle.setAttribute("aria-label", shuffleMode === "smart" ? "Smart Shuffle" : "Shuffle");
      setNativeBottomButtonSelected(shuffle, shuffleEnabled);
      const shuffleMarkup = bottomPlayerIcon(shuffleMode === "smart" ? BOTTOM_PLAYER_ICONS.smartShuffle : BOTTOM_PLAYER_ICONS.shuffle);
      if (shuffle.innerHTML !== shuffleMarkup) shuffle.innerHTML = shuffleMarkup;
    }

    const repeatMode = String(snapshot.repeatMode || "off");
    const repeatActive = repeatMode !== "off";
    const repeat = host.querySelector("[data-studify-native-bottom-control='repeat'],[data-testid='control-button-repeat']");
    if (repeat) {
      if (repeat.__studifyOriginalInnerHTML == null) {
        repeat.__studifyOriginalInnerHTML = repeat.innerHTML;
      }
      repeat.setAttribute("data-studify-native-bottom-control", "repeat");
      repeat.setAttribute("data-studify-repeat-state", repeatActive ? repeatMode : "off");
      repeat.setAttribute("aria-label", repeatMode === "one" ? "Repeat one" : repeatMode === "all" ? "Repeat all" : "Repeat");
      setNativeBottomButtonSelected(repeat, repeatActive);
      const repeatMarkup = bottomPlayerIcon(repeatMode === "one" ? BOTTOM_PLAYER_ICONS.repeatOne : BOTTOM_PLAYER_ICONS.repeat);
      if (repeat.innerHTML !== repeatMarkup) repeat.innerHTML = repeatMarkup;
    }

    return Boolean(shuffle || repeat);
  }

  function nativeProgressVisualHost(progress) {
    if (!progress) return null;
    const tagName = String(progress.tagName || "").toLowerCase();
    if (tagName !== "input") return progress;
    return progress.parentElement && progress.parentElement.closest && progress.parentElement.closest("[data-testid='playback-progressbar'],label,div") || progress.parentElement || progress;
  }

  function hideNativeProgressCompetition(visualHost) {
    if (!visualHost || !visualHost.querySelectorAll) return;
    const selector = [
      "[class*='progressBarFill']",
      "[class*='ProgressBarFill']",
      "[class*='progressFill']",
      "[class*='ProgressFill']",
      "[class*='fillColor']",
      "[class*='FillColor']",
      "[class*='progress-bar-fill']",
      "[data-testid*='progress-bar-fill']",
      "[data-testid*='progress-bar-handle']",
      "[data-testid*='progress-handle']",
      "[class*='thumb']",
      "[class*='Thumb']",
      "[class*='handle']",
      "[class*='Handle']"
    ].join(",");
    Array.prototype.forEach.call(visualHost.querySelectorAll(selector), function hide(node) {
      if (!node || !node.style || node.getAttribute && (
        node.getAttribute("data-studify-native-progress-fill") === "true" ||
        node.getAttribute("data-studify-native-progress-thumb") === "true"
      )) return;
      node.style.opacity = "0";
      node.style.pointerEvents = "none";
    });
  }

  function resetNativeProgressFillDescendants(visualHost, percent, ratio) {
    if (!visualHost || !visualHost.querySelectorAll) return;
    const selector = [
      "[data-testid*='progress-bar-fill']",
      "[data-testid*='progress-fill']",
      "[class*='progressBarFill']",
      "[class*='ProgressBarFill']",
      "[class*='progress-bar-fill']",
      "[class*='progressFill']",
      "[class*='ProgressFill']",
      "[class*='fillColor']",
      "[class*='FillColor']",
      "[style*='scaleX']",
      "[style*='width']"
    ].join(",");
    Array.prototype.forEach.call(visualHost.querySelectorAll(selector), function reset(node) {
      if (!node || !node.style || node.getAttribute && (
        node.getAttribute("data-studify-native-progress-fill") === "true" ||
        node.getAttribute("data-studify-native-progress-thumb") === "true"
      )) return;
      node.style.width = percent.toFixed(2) + "%";
      node.style.transform = "scaleX(" + ratio.toFixed(5) + ")";
      node.style.transformOrigin = "left center";
      node.style.opacity = "0";
      node.style.pointerEvents = "none";
    });
  }

  function findNativeProgressTimeLabels(progress) {
    const timePattern = /^\d{1,2}:\d{2}$/;
    let scope = nativeProgressVisualHost(progress) || progress;
    const labels = [];
    for (let depth = 0; scope && depth < 7; depth += 1) {
      if (scope.querySelectorAll) {
        Array.prototype.forEach.call(scope.querySelectorAll("span,div,p,time"), function collect(node) {
          if (!node || labels.indexOf(node) >= 0) return;
          const text = String(node.textContent || "").trim();
          if (!timePattern.test(text)) return;
          if (!isVisibleElement(node)) return;
          labels.push(node);
        });
      }
      if (labels.length >= 2) break;
      scope = scope.parentElement;
    }
    labels.sort(function sortByPosition(a, b) {
      const aRect = a.getBoundingClientRect ? a.getBoundingClientRect() : { left: 0 };
      const bRect = b.getBoundingClientRect ? b.getBoundingClientRect() : { left: 0 };
      return Number(aRect.left || 0) - Number(bRect.left || 0);
    });
    return {
      current: labels[0] || null,
      duration: labels.length > 1 ? labels[labels.length - 1] : null,
      labels: labels
    };
  }

  function writeNativeProgressTimeLabels(progress, currentMs, durationMs) {
    const targets = findNativeProgressTimeLabels(progress);
    if (targets.current) targets.current.textContent = formatTimeMs(currentMs);
    if (targets.duration) targets.duration.textContent = formatTimeMs(durationMs);
    return Boolean(targets.current || targets.duration);
  }

  function writeNativeProgressVisual(progress, ratio, durationMs, options) {
    if (!progress || !progress.setAttribute) return;
    options = options || {};
    if (activeBottomSlider && activeBottomSlider.control === progress && options.force !== true) return;
    const safeDuration = Math.max(0, Number(durationMs || 0));
    const safeRatio = Math.max(0, Math.min(1, Number(ratio || 0)));
    const currentMs = safeDuration * safeRatio;
    const percent = safeRatio * 100;
    const visualHost = nativeProgressVisualHost(progress) || progress;
    hideNativeProgressCompetition(visualHost);

    progress.setAttribute("aria-valuemin", "0");
    progress.setAttribute("aria-valuemax", String(Math.round(safeDuration || 0)));
    progress.setAttribute("aria-valuenow", String(Math.round(currentMs || 0)));
    progress.setAttribute("aria-valuetext", formatTimeMs(currentMs));
    progress.setAttribute("data-studify-native-progress-percent", percent.toFixed(2));
    if (visualHost && visualHost !== progress && visualHost.setAttribute) {
      visualHost.setAttribute("data-studify-native-bottom-progress", "true");
      visualHost.setAttribute("aria-valuemin", "0");
      visualHost.setAttribute("aria-valuemax", String(Math.round(safeDuration || 0)));
      visualHost.setAttribute("aria-valuenow", String(Math.round(currentMs || 0)));
      visualHost.setAttribute("aria-valuetext", formatTimeMs(currentMs));
      visualHost.setAttribute("data-studify-native-progress-percent", percent.toFixed(2));
    }

    if (progress.style && typeof progress.style.setProperty === "function") {
      progress.style.setProperty("--studify-progress-percent", percent.toFixed(2) + "%");
      progress.style.setProperty("--progress-bar-width", percent.toFixed(2) + "%");
      progress.style.setProperty("--progress-bar-transform", "scaleX(" + safeRatio.toFixed(5) + ")");
    }
    if (visualHost && visualHost.style && typeof visualHost.style.setProperty === "function") {
      visualHost.style.setProperty("--studify-progress-percent", percent.toFixed(2) + "%");
      visualHost.style.setProperty("--progress-bar-width", percent.toFixed(2) + "%");
      visualHost.style.setProperty("--progress-bar-transform", "scaleX(" + safeRatio.toFixed(5) + ")");
    }
    if ("value" in progress) {
      try { progress.value = String(Math.round(currentMs || 0)); } catch (_) {}
    }
    writeNativeProgressTimeLabels(progress, currentMs, safeDuration);

    let studifyFill = visualHost && visualHost.querySelector && visualHost.querySelector("[data-studify-native-progress-fill='true']");
    if (!studifyFill && visualHost && visualHost.appendChild) {
      studifyFill = document.createElement("span");
      studifyFill.setAttribute("data-studify-native-progress-fill", "true");
      studifyFill.setAttribute("aria-hidden", "true");
      visualHost.appendChild(studifyFill);
    }
    if (studifyFill && studifyFill.style) {
      studifyFill.style.position = "absolute";
      studifyFill.style.left = "0";
      studifyFill.style.top = "50%";
      studifyFill.style.height = "4px";
      studifyFill.style.borderRadius = "999px";
      studifyFill.style.background = "#fff";
      studifyFill.style.transform = "translateY(-50%)";
      studifyFill.style.transformOrigin = "left center";
      studifyFill.style.pointerEvents = "none";
      studifyFill.style.zIndex = "3";
      studifyFill.style.width = percent.toFixed(2) + "%";
    }

    let studifyThumb = visualHost && visualHost.querySelector && visualHost.querySelector("[data-studify-native-progress-thumb='true']");
    if (!studifyThumb && visualHost && visualHost.appendChild) {
      studifyThumb = document.createElement("span");
      studifyThumb.setAttribute("data-studify-native-progress-thumb", "true");
      studifyThumb.setAttribute("aria-hidden", "true");
      visualHost.appendChild(studifyThumb);
    }
    if (studifyThumb && studifyThumb.style) {
      studifyThumb.style.position = "absolute";
      studifyThumb.style.left = percent.toFixed(2) + "%";
      studifyThumb.style.top = "50%";
      studifyThumb.style.width = "12px";
      studifyThumb.style.height = "12px";
      studifyThumb.style.borderRadius = "50%";
      studifyThumb.style.background = "#fff";
      studifyThumb.style.boxShadow = "0 1px 3px rgba(0,0,0,.35)";
      studifyThumb.style.transform = "translate(-50%, -50%)";
      studifyThumb.style.pointerEvents = "none";
      studifyThumb.style.zIndex = "4";
    }

    resetNativeProgressFillDescendants(visualHost, percent, safeRatio);

    const fill = progress.querySelector && progress.querySelector([
      "[data-testid*='progress-bar-fill']",
      "[data-testid*='progress-fill']",
      "[class*='progressBarFill']",
      "[class*='ProgressBarFill']",
      "[class*='progress-bar-fill']",
      "[class*='progressFill']",
      "[class*='ProgressFill']",
      "[class*='fillColor']",
      "[class*='FillColor']",
      "[style*='scaleX']",
      "[style*='width']"
    ].join(","));
    if (fill && fill !== progress && fill.style) {
      fill.style.width = percent.toFixed(2) + "%";
      fill.style.transform = "scaleX(" + safeRatio.toFixed(5) + ")";
      fill.style.transformOrigin = "left center";
    }
  }

  function resetNativeProgressVisualState() {
    const host = findNativeBottomPlayerHost();
    if (!host || !host.querySelector) return false;
    if (host.setAttribute) {
      host.setAttribute("data-studify-native-bottom-player", "true");
      host.setAttribute("data-studify-subjugated", "bottom-player");
    }
    const progress = host.querySelector("[data-studify-native-bottom-progress='true'],[data-testid='playback-progressbar'],[role='progressbar'],input[type='range']");
    if (!progress || !progress.setAttribute) return false;
    progress.setAttribute("data-studify-native-bottom-progress", "true");
    progress.setAttribute("aria-label", progress.getAttribute("aria-label") || "Seek");
    const visualHost = nativeProgressVisualHost(progress) || progress;
    if (visualHost && visualHost.setAttribute) {
      visualHost.setAttribute("data-studify-native-bottom-progress", "true");
    }
    writeNativeProgressVisual(progress, 0, 0, { force: true });
    wireNativeProgressControl(progress);
    return true;
  }

  function clearNativeBottomPlayerSubjugation() {
    function clearNativeBottomControl(control) {
      if (!control) return;
      removeNativePlayPauseOverlay(control);
      if (Object.prototype.hasOwnProperty.call(control, "__studifyOriginalInnerHTML")) {
        if (control.__studifyOriginalInnerHTML != null) {
          control.innerHTML = control.__studifyOriginalInnerHTML;
        }
        delete control.__studifyOriginalInnerHTML;
      }
      if (Object.prototype.hasOwnProperty.call(control, "__studifyOriginalAriaLabel")) {
        if (control.__studifyOriginalAriaLabel != null) {
          control.setAttribute("aria-label", control.__studifyOriginalAriaLabel);
        }
        else if (control.removeAttribute) {
          control.removeAttribute("aria-label");
        }
        delete control.__studifyOriginalAriaLabel;
      }
      if (Object.prototype.hasOwnProperty.call(control, "__studifyOriginalTitle")) {
        if (control.__studifyOriginalTitle != null) {
          control.setAttribute("title", control.__studifyOriginalTitle);
        }
        else if (control.removeAttribute) {
          control.removeAttribute("title");
        }
        delete control.__studifyOriginalTitle;
      }
      [
        "data-studify-native-bottom-control",
        "data-studify-selected",
        "data-active",
        "data-studify-native-icon",
        "data-studify-native-playback-state",
        "data-studify-shuffle-mode",
        "data-studify-repeat-state"
      ].forEach(function removeControlAttr(name) {
        if (control.removeAttribute) control.removeAttribute(name);
      });
    }

    Array.prototype.forEach.call(document.querySelectorAll([
      "[data-studify-native-bottom-control='playpause']",
      "[data-testid='control-button-playpause']",
      "[data-testid='play-pause-button']"
    ].join(",")), function clearStalePlayPauseSnapshot(control) {
      removeNativePlayPauseOverlay(control);
    });
    const adapter = global.__studifyNativeBottomPlayerAdapter;
    if (adapter && typeof adapter.clear === "function") {
      try { adapter.clear(document); } catch (_) {}
    }
    if (activeBottomSlider && activeBottomSlider.nativeProgress) {
      activeBottomSlider = null;
    }
    const hosts = Array.prototype.slice.call(document.querySelectorAll([
      "[data-studify-native-bottom-player]",
      "[data-testid='now-playing-bar']",
      ".Root__now-playing-bar",
      "footer"
    ].join(",")));
    hosts.forEach(function clearHost(host) {
      if (!host || !host.querySelectorAll) return;
      [
        "data-studify-native-bottom-player",
        "data-studify-subjugated",
        "data-studify-now-playing-available",
        "data-studify-current-track-key",
        "data-studify-native-bottom-title",
        "data-studify-native-bottom-artist",
        "data-studify-native-bottom-playing"
      ].forEach(function removeHostAttr(name) {
        if (host.removeAttribute) host.removeAttribute(name);
      });
      Array.prototype.forEach.call(host.querySelectorAll("[data-studify-keyboard-trap='true'],[data-studify-native-progress-fill='true'],[data-studify-native-progress-thumb='true']"), function removeOwnedNode(node) {
        if (!node) return;
        if (node.parentElement && typeof node.parentElement.removeChild === "function") {
          node.parentElement.removeChild(node);
        }
        else if (typeof node.remove === "function") {
          node.remove();
        }
      });
      Array.prototype.forEach.call(host.querySelectorAll("[data-studify-native-bottom-control]"), clearNativeBottomControl);
      Array.prototype.forEach.call(host.querySelectorAll("[data-studify-disabled-reason]"), function clearDisabled(control) {
        if (!control || !control.removeAttribute) return;
        control.removeAttribute("data-studify-disabled");
        control.removeAttribute("data-studify-disabled-reason");
        control.removeAttribute("aria-disabled");
        if (control.getAttribute && control.getAttribute("tabindex") === "-1") {
          control.removeAttribute("tabindex");
        }
      });
      Array.prototype.forEach.call(host.querySelectorAll("[data-studify-native-bottom-progress='true'],[data-testid='playback-progressbar'],[role='progressbar'],input[type='range']"), function clearProgress(progress) {
        if (!progress) return;
        [
          "data-studify-native-bottom-progress",
          "data-studify-native-progress-percent",
          "data-studify-dragging"
        ].forEach(function removeProgressAttr(name) {
          if (progress.removeAttribute) progress.removeAttribute(name);
        });
        const visualHost = nativeProgressVisualHost(progress) || progress;
        const nodes = [progress, visualHost].concat(visualHost && visualHost.querySelectorAll ? Array.prototype.slice.call(visualHost.querySelectorAll("*")) : []);
        nodes.forEach(function clearProgressStyle(node) {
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
          ].forEach(function removeStyle(name) {
            try { node.style.removeProperty(name); } catch (_) {}
          });
        });
      });
      Array.prototype.forEach.call(host.querySelectorAll("[data-studify-native-bottom-volume='true']"), function clearVolume(volume) {
        if (volume && volume.removeAttribute) volume.removeAttribute("data-studify-native-bottom-volume");
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-native-bottom-control]"), clearNativeBottomControl);
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-native-bottom-progress='true']"), function clearStaleProgress(progress) {
      if (progress && progress.removeAttribute) {
        progress.removeAttribute("data-studify-native-bottom-progress");
        progress.removeAttribute("data-studify-native-progress-percent");
        progress.removeAttribute("data-studify-dragging");
      }
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-native-bottom-volume='true']"), function clearStaleVolume(volume) {
      if (volume && volume.removeAttribute) volume.removeAttribute("data-studify-native-bottom-volume");
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-native-progress-fill='true'],[data-studify-native-progress-thumb='true']"), function removeStaleProgressOverlay(node) {
      if (!node) return;
      if (node.parentElement && typeof node.parentElement.removeChild === "function") {
        node.parentElement.removeChild(node);
      }
      else if (typeof node.remove === "function") {
        node.remove();
      }
    });
    return hosts.length > 0;
  }

  function commitNativeProgressSeek(progress, ratio) {
    const controller = ensurePlaybackController();
    if (!controller || typeof controller.seekTo !== "function") return false;
    const snapshot = currentBottomPlayerSnapshot();
    const durationMs = Number(snapshot.durationMs || parseDurationMs(currentPlaybackTrack() && currentPlaybackTrack().duration || ""));
    playbackSnapshot = controller.seekTo(durationMs * Math.max(0, Math.min(1, Number(ratio || 0))));
    syncPlaybackUiFromSnapshot(currentPlaybackTrack());
    return true;
  }

  function previewNativeProgress(progress, ratio) {
    const snapshot = currentBottomPlayerSnapshot();
    const durationMs = Number(snapshot.durationMs || parseDurationMs(currentPlaybackTrack() && currentPlaybackTrack().duration || ""));
    writeNativeProgressVisual(progress, ratio, durationMs, { force: true });
  }

  function wireNativeProgressControl(progress) {
    if (!progress || !progress.getAttribute || progress.getAttribute("data-studify-native-progress-wired") === "true") return;
    progress.setAttribute("data-studify-native-progress-wired", "true");
    let lastNativeProgressCommitAt = 0;

    function stopNativeProgressEvent(event) {
      event.__studifyBottomPlayerHandled = true;
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    }

  function commitNativeProgressEvent(event) {
      if (!offlineModeActive()) return;
      stopNativeProgressEvent(event);
      const ratio = ratioFromSliderEvent(progress, event);
      lastNativeProgressCommitAt = Date.now();
      commitNativeProgressSeek(progress, ratio);
    }

    function commitNativeProgressRelease(event) {
      if (!offlineModeActive()) return;
      const ratio = ratioFromSliderEvent(progress, event);
      lastNativeProgressCommitAt = Date.now();
      setTimeout(function commitAfterNativeProgressRelease() {
        if (!offlineModeActive()) return;
        commitNativeProgressSeek(progress, ratio);
      }, 0);
    }

    function startNativeProgressDrag(event) {
      if (!offlineModeActive()) return;
      if (event.button != null && event.button !== 0) return;
      if (activeBottomSlider && activeBottomSlider.control === progress) return;
      stopNativeProgressEvent(event);
      activeBottomSlider = { control: progress, nativeProgress: true };
      const visualHost = nativeProgressVisualHost(progress);
      if (visualHost && visualHost.setAttribute) {
        visualHost.setAttribute("data-studify-dragging", "true");
      }
      previewNativeProgress(progress, ratioFromSliderEvent(progress, event));

      function moveNativeProgressDrag(moveEvent) {
        if (!offlineModeActive()) return;
        if (!activeBottomSlider || activeBottomSlider.control !== progress) return;
        stopNativeProgressEvent(moveEvent);
        previewNativeProgress(progress, ratioFromSliderEvent(progress, moveEvent));
      }

      function endNativeProgressDrag(endEvent) {
        if (!offlineModeActive()) {
          activeBottomSlider = null;
          document.removeEventListener("mousemove", moveNativeProgressDrag, true);
          document.removeEventListener("pointermove", moveNativeProgressDrag, true);
          document.removeEventListener("mouseup", endNativeProgressDrag, true);
          document.removeEventListener("pointerup", endNativeProgressDrag, true);
          return;
        }
        if (!activeBottomSlider || activeBottomSlider.control !== progress) return;
        stopNativeProgressEvent(endEvent);
        activeBottomSlider = null;
        if (visualHost && visualHost.removeAttribute) {
          visualHost.removeAttribute("data-studify-dragging");
        }
        document.removeEventListener("mousemove", moveNativeProgressDrag, true);
        document.removeEventListener("pointermove", moveNativeProgressDrag, true);
        document.removeEventListener("mouseup", endNativeProgressDrag, true);
        document.removeEventListener("pointerup", endNativeProgressDrag, true);
        commitNativeProgressRelease(endEvent);
      }

      document.addEventListener("mousemove", moveNativeProgressDrag, true);
      document.addEventListener("pointermove", moveNativeProgressDrag, true);
      document.addEventListener("mouseup", endNativeProgressDrag, true);
      document.addEventListener("pointerup", endNativeProgressDrag, true);
    }

    progress.addEventListener("mousedown", startNativeProgressDrag, true);
    progress.addEventListener("pointerdown", startNativeProgressDrag, true);
    progress.addEventListener("click", function onNativeProgressClick(event) {
      if (!offlineModeActive()) return;
      if (Date.now() - lastNativeProgressCommitAt < 250) {
        stopNativeProgressEvent(event);
        return;
      }
      commitNativeProgressEvent(event);
    }, true);
  }

  function syncNativeProgressVisualState(snapshot) {
    snapshot = snapshot || currentBottomPlayerSnapshot() || {};
    const host = findNativeBottomPlayerHost();
    if (!host || !host.querySelector) return false;
    const progress = host.querySelector("[data-studify-native-bottom-progress='true'],[data-testid='playback-progressbar'],[role='progressbar']");
    if (!progress || !progress.setAttribute) return false;

    const currentTrack = currentPlaybackTrack();
    const durationMs = Number(snapshot.durationMs || parseDurationMs(currentTrack && currentTrack.duration || ""));
    const currentMs = Math.max(0, Math.min(durationMs || 0, Number(snapshot.audioCurrentTimeMs || snapshot.positionMs || 0)));

    progress.setAttribute("data-studify-native-bottom-progress", "true");
    progress.setAttribute("aria-label", "Seek");
    writeNativeProgressVisual(progress, durationMs ? currentMs / durationMs : 0, durationMs);
    wireNativeProgressControl(progress);
    return true;
  }

  function patchBottomPlayerInjection(track) {
    if (!track) return false;
    const injection = document.querySelector("[data-studify-bottom-player-injection='true']");
    if (!injection) return false;
    const trackKey = trackKeyOf(track);
    const image = trackImageOf(track);
    const playable = !!(track.localDownloadAvailable && track.localDownloadUrl);
    const snapshot = currentBottomPlayerSnapshot();
    const isPlaying = isOfflinePlaybackActuallyPlaying(snapshot, track);
    const repeatMode = String(snapshot && snapshot.repeatMode || "off");
    const shuffleEnabled = Boolean(snapshot && snapshot.shuffleEnabled);
    const shuffleMode = String(snapshot && snapshot.shuffleMode || (shuffleEnabled ? "shuffle" : "off"));
    const durationText = String(track.duration || "");
    const durationMs = Number(snapshot && snapshot.durationMs || 0) || parseDurationMs(durationText);
    const currentMs = Number(snapshot && (snapshot.audioCurrentTimeMs || snapshot.positionMs) || 0);
    const audioNode = currentBottomPlayerAudio();
    const muted = Boolean(audioNode && audioNode.muted);
    const volume = audioNode ? Math.max(0, Math.min(1, Number(audioNode.volume == null ? 1 : audioNode.volume))) : 1;
    injection.setAttribute("data-studify-current-track-key", trackKey);
    injection.setAttribute("data-studify-now-playing-available", String(playable));
    injection.setAttribute("data-studify-current-image-src", image);
    replaceImageOnlyWhenChanged(injection.querySelector("[data-studify-bottom-player-art='true']"), image);
    const title = injection.querySelector("[data-studify-bottom-player-title='true']");
    if (title) title.textContent = String(track.title || "");
    const artist = injection.querySelector("[data-studify-bottom-player-artist='true']");
    if (artist) artist.textContent = String(track.artists || "");
    const duration = injection.querySelector("[data-studify-now-playing-duration='true']");
    if (duration) duration.textContent = durationText || formatTimeMs(durationMs);
    const nowPlaying = injection.querySelector(".studify-bottom-now-playing");
    const existingCheck = injection.querySelector("[data-studify-bottom-player-check='true']");
    const existingStatus = injection.querySelector("[data-studify-now-playing-status='true']");
    if (playable) {
      if (!existingCheck) {
        const check = document.createElement("span");
        check.setAttribute("data-studify-bottom-player-check", "true");
        check.setAttribute("aria-label", "Downloaded");
        check.innerHTML = bottomPlayerIcon(BOTTOM_PLAYER_ICONS.check);
        if (existingStatus && existingStatus.parentNode) {
          existingStatus.parentNode.replaceChild(check, existingStatus);
        } else if (nowPlaying) {
          nowPlaying.appendChild(check);
        }
      } else if (existingCheck.hidden) {
        existingCheck.hidden = false;
      }
      if (existingStatus && existingStatus.parentNode) existingStatus.parentNode.removeChild(existingStatus);
    } else if (existingCheck && existingCheck.parentNode) {
      const status = document.createElement("span");
      status.setAttribute("data-studify-now-playing-status", "true");
      existingCheck.parentNode.replaceChild(status, existingCheck);
    }
    const playPause = injection.querySelector("[data-studify-bottom-control='playpause']");
    if (playPause) {
      playPause.setAttribute("aria-label", isPlaying ? "Pause" : "Play");
      playPause.innerHTML = bottomPlayerIcon(isPlaying ? BOTTOM_PLAYER_ICONS.pause : BOTTOM_PLAYER_ICONS.play);
    }
    const shuffle = injection.querySelector("[data-studify-bottom-control='shuffle']");
    if (shuffle) {
      setBottomButtonSelected(shuffle, shuffleEnabled);
      shuffle.setAttribute("data-studify-shuffle-mode", shuffleEnabled ? shuffleMode : "off");
      shuffle.setAttribute("aria-label", shuffleMode === "smart" ? "Smart Shuffle" : "Shuffle");
      shuffle.innerHTML = bottomPlayerIcon(shuffleMode === "smart" ? BOTTOM_PLAYER_ICONS.smartShuffle : BOTTOM_PLAYER_ICONS.shuffle);
    }
    const repeat = injection.querySelector("[data-studify-bottom-control='repeat']");
    if (repeat) {
      const repeatActive = repeatMode !== "off";
      setBottomButtonSelected(repeat, repeatActive);
      repeat.setAttribute("data-studify-repeat-state", repeatActive ? repeatMode : "off");
      repeat.setAttribute("aria-label", repeatMode === "one" ? "Repeat one" : repeatMode === "all" ? "Repeat all" : "Repeat");
      repeat.innerHTML = bottomPlayerIcon(repeatMode === "one" ? BOTTOM_PLAYER_ICONS.repeatOne : BOTTOM_PLAYER_ICONS.repeat);
    }
    const progressCurrent = injection.querySelector("[data-studify-bottom-progress-current='true']");
    if (progressCurrent) progressCurrent.textContent = formatTimeMs(currentMs);
    const progressDuration = injection.querySelector("[data-studify-bottom-progress-duration='true']");
    if (progressDuration) progressDuration.textContent = durationText || formatTimeMs(durationMs);
    setBottomSliderMs(injection.querySelector("[data-studify-slider='progress']"), currentMs, durationMs);
    const volumeButton = injection.querySelector("[data-studify-bottom-control='volume']");
    if (volumeButton) {
      volumeButton.setAttribute("data-studify-selected", muted ? "true" : "false");
      volumeButton.removeAttribute("data-active");
      volumeButton.setAttribute("aria-label", muted ? "Unmute" : "Mute");
    }

    setBottomSliderPercent(injection.querySelector("[data-studify-slider='volume']"), muted ? 0 : volume * 100);
    wireBottomPlayerInjection(injection);
    
    setTimeout(function refocusAfterBottomPlayerPatch() {
      const active = document.activeElement;

      const alreadyFocused =
        active &&
        active.getAttribute &&
        (
          active.getAttribute("data-studify-keyboard-trap") === "true" ||
          active.getAttribute("data-studify-bottom-control") === "playpause"
        );

      if (alreadyFocused) return;

      const now = Date.now();

      if (now - lastBottomPlayerPatchRefocusAt < 1000) return;
      lastBottomPlayerPatchRefocusAt = now;

      const focused = focusBottomPlayerPlayPause("patch-bottom-player-injection");

      if (focused) {
        console.log("[Studify:focus] patchBottomPlayerInjection refocus", {
          focused,
          activeElement: document.activeElement,
          reason: lastBottomPlayerKeyboardFocusReason
        });
      }
    }, 0);

    return true;
  }

  function patchRightInfoPanelInjection(track) {
    if (!track) return false;
    const injection = document.querySelector("[data-studify-right-panel-injection='true']");
    if (!injection) return false;
    const image = trackImageOf(track);
    const playable = !!(track.localDownloadAvailable && track.localDownloadUrl);
    injection.setAttribute("data-studify-current-track-key", trackKeyOf(track));
    injection.setAttribute("data-studify-right-panel-available", String(playable));
    injection.setAttribute("data-studify-current-image-src", image);
    replaceImageOnlyWhenChanged(injection.querySelector("[data-studify-right-panel-cover='true']"), image);
    const title = injection.querySelector("[data-studify-right-panel-title='true']");
    if (title) title.textContent = String(track.title || "");
    const artist = injection.querySelector("[data-studify-right-panel-artist='true']");
    if (artist) artist.textContent = String(track.artists || "");
    const albumBlock = injection.querySelector("[data-studify-right-panel-card='true'] > div:first-child");
    if (albumBlock) albumBlock.innerHTML = "<strong>Album</strong><br>" + escapeHtml(track.album || "Unknown album");
    const status = injection.querySelector("[data-studify-right-panel-status='true']");
    if (status) {
      const icon = status.querySelector("[data-studify-offline-download-icon='true']");
      status.textContent = "";
      if (icon) status.appendChild(icon);
      status.appendChild(document.createTextNode(playable ? "Available offline" : "Unavailable offline"));
    }
    return true;
  }

  let lastBottomPlayerControlActionName = "";
  let lastBottomPlayerControlActionAt = 0;
  let lastBottomPlayerControlActionSource = "";
  let lastBottomPlayerControlActionEventType = "";
  let lastStudifyVolume = 1;

  function activateBottomPlayerAction(name, event, control) {
    name = String(name || "");
    if (!name) return false;
    if (event) {
      if (event.__studifyBottomPlayerHandled) return true;
      event.__studifyBottomPlayerHandled = true;
    }
    if (name === "disabled" || control && control.getAttribute && (control.getAttribute("data-studify-disabled") === "true" || control.getAttribute("aria-disabled") === "true")) {
      return true;
    }
    const now = Date.now();
    if (lastBottomPlayerControlActionName === name && now - lastBottomPlayerControlActionAt < 100) {
      return true;
    }
    lastBottomPlayerControlActionName = name;
    lastBottomPlayerControlActionAt = now;
    lastBottomPlayerControlActionSource = event && event.__studifyBottomPlayerActionSource ? String(event.__studifyBottomPlayerActionSource) : event && event.type ? String(event.type) : "programmatic";
    lastBottomPlayerControlActionEventType = event && event.type ? String(event.type) : "";
    if (name === "playpause") {
      toggleOfflinePlaybackFromNativeControl();
      return true;
    }
    if (name === "previous" || name === "next") {
      movePlayback(name);
      return true;
    }
    const controller = ensurePlaybackController();
    if (name === "shuffle" && controller && typeof controller.toggleShuffle === "function") {
      playbackSnapshot = controller.toggleShuffle();
      syncPlaybackUiFromSnapshot();
      return true;
    }
    if (name === "repeat" && controller && typeof controller.cycleRepeat === "function") {
      playbackSnapshot = controller.cycleRepeat();
      syncPlaybackUiFromSnapshot();
      return true;
    }
    const audioNode = currentBottomPlayerAudio();
    if (name === "volume" && audioNode) {
      if (audioNode.muted || Number(audioNode.volume || 0) === 0) {
        audioNode.muted = false;
        audioNode.volume = Math.max(0.01, Math.min(1, Number(lastStudifyVolume || 1)));
      }
      else {
        lastStudifyVolume = Math.max(0.01, Math.min(1, Number(audioNode.volume || 1)));
        audioNode.muted = true;
      }
      syncPlaybackUiFromSnapshot(currentPlaybackTrack());
      return true;
    }
    if (name === "volume-slider" && audioNode && (!event || typeof event.clientX !== "number")) {
      return true;
    }
    if ((name === "volume-slider" || name === "seek") && control.getBoundingClientRect) {
      const rect = control.getBoundingClientRect();
      const clientX = event && typeof event.clientX === "number" ? event.clientX : rect.left + rect.width / 2;
      const ratio = rect.width ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
      if (name === "volume-slider" && audioNode) {
        audioNode.volume = ratio;
        audioNode.muted = ratio <= 0;
        if (ratio > 0) lastStudifyVolume = ratio;
        syncPlaybackUiFromSnapshot(currentPlaybackTrack());
        return true;
      }
      if (name === "seek" && controller && typeof controller.seekTo === "function") {
        const snapshot = currentBottomPlayerSnapshot();
        const durationMs = Number(snapshot.durationMs || parseDurationMs(currentPlaybackTrack() && currentPlaybackTrack().duration || ""));
        playbackSnapshot = controller.seekTo(durationMs * ratio);
        syncPlaybackUiFromSnapshot(currentPlaybackTrack());
        return true;
      }
    }
    return false;
  }

  function activateBottomPlayerControl(control, event) {
    if (!control) return false;
    const name = String(control.getAttribute("data-studify-bottom-control") || "");
    return activateBottomPlayerAction(name, event, control);
  }

  let activeBottomSlider = null;

  function ratioFromSliderEvent(control, event) {
    if (!control || !control.getBoundingClientRect) return 0;
    if (event && typeof event.__studifySliderRatio === "number") {
      return Math.max(0, Math.min(1, event.__studifySliderRatio));
    }
    const rect = control.getBoundingClientRect();
    const clientX = event && typeof event.clientX === "number" ? event.clientX : rect.left + rect.width / 2;
    return rect.width ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
  }

  function setSliderVisual(control, ratio) {
    const percent = Math.max(0, Math.min(100, ratio * 100));
    const fill = control && control.querySelector && control.querySelector(".studify-bottom-slider-fill");
    const thumb = control && control.querySelector && control.querySelector(".studify-bottom-slider-thumb");
    if (fill) fill.style.width = percent.toFixed(2) + "%";
    if (thumb) thumb.style.left = percent.toFixed(2) + "%";
    if (control && control.setAttribute) control.setAttribute("aria-valuenow", String(Math.round(percent)));
  }

  function previewBottomSlider(control, ratio) {
    if (!control) return;
    setSliderVisual(control, ratio);
    const kind = control.getAttribute("data-studify-slider");
    if (kind === "progress") {
      const snapshot = currentBottomPlayerSnapshot();
      const durationMs = Number(snapshot.durationMs || parseDurationMs(currentPlaybackTrack() && currentPlaybackTrack().duration || ""));
      const current = control.closest && control.closest(".studify-bottom-progress") && control.closest(".studify-bottom-progress").querySelector("[data-studify-bottom-progress-current='true']");
      if (current && durationMs > 0) current.textContent = formatTimeMs(durationMs * ratio);
      control.setAttribute("aria-valuenow", String(Math.round(durationMs * ratio)));
    }
    if (kind === "volume") {
      control.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
    }
  }

  function commitBottomSlider(control, ratio) {
    if (!control) return false;
    const kind = control.getAttribute("data-studify-slider");
    const controller = ensurePlaybackController();
    if (kind === "progress" && controller && typeof controller.seekTo === "function") {
      const snapshot = currentBottomPlayerSnapshot();
      const durationMs = Number(snapshot.durationMs || parseDurationMs(currentPlaybackTrack() && currentPlaybackTrack().duration || ""));
      playbackSnapshot = controller.seekTo(durationMs * ratio);
      syncPlaybackUiFromSnapshot(currentPlaybackTrack());
      return true;
    }
    if (kind === "volume") {
      const audioNode = currentBottomPlayerAudio();
      if (!audioNode) return false;
      audioNode.volume = ratio;
      audioNode.muted = ratio <= 0;
      if (ratio > 0) lastStudifyVolume = ratio;
      syncPlaybackUiFromSnapshot(currentPlaybackTrack());
      return true;
    }
    return false;
  }

  function wireBottomSliderControl(control) {
    if (!control || !control.getAttribute || control.getAttribute("data-studify-slider-wired") === "true") return;
    control.setAttribute("data-studify-slider-wired", "true");
    function startSliderDrag(event) {
      if (event.button != null && event.button !== 0) return;
      if (activeBottomSlider && activeBottomSlider.control === control) return;
      event.__studifyBottomPlayerHandled = true;
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      activeBottomSlider = { control: control };
      control.setAttribute("data-studify-dragging", "true");
      previewBottomSlider(control, ratioFromSliderEvent(control, event));
      function moveSliderDrag(moveEvent) {
        if (!activeBottomSlider || activeBottomSlider.control !== control) return;
        if (typeof moveEvent.preventDefault === "function") moveEvent.preventDefault();
        previewBottomSlider(control, ratioFromSliderEvent(control, moveEvent));
        if (control.getAttribute("data-studify-slider") === "volume") {
          commitBottomSlider(control, ratioFromSliderEvent(control, moveEvent));
        }
      }
      function endSliderDrag(endEvent) {
        if (!activeBottomSlider || activeBottomSlider.control !== control) return;
        if (typeof endEvent.preventDefault === "function") endEvent.preventDefault();
        const ratio = ratioFromSliderEvent(control, endEvent);
        control.removeAttribute("data-studify-dragging");
        activeBottomSlider = null;
        document.removeEventListener("mousemove", moveSliderDrag, true);
        document.removeEventListener("mouseup", endSliderDrag, true);
        document.removeEventListener("pointermove", moveSliderDrag, true);
        document.removeEventListener("pointerup", endSliderDrag, true);
        commitBottomSlider(control, ratio);
      }
      document.addEventListener("mousemove", moveSliderDrag, true);
      document.addEventListener("mouseup", endSliderDrag, true);
      document.addEventListener("pointermove", moveSliderDrag, true);
      document.addEventListener("pointerup", endSliderDrag, true);
    }
    control.addEventListener("mousedown", startSliderDrag, true);
    control.addEventListener("pointerdown", startSliderDrag, true);
  }

  function installBottomPlayerSliderInteractions(injection) {
    Array.prototype.forEach.call(injection.querySelectorAll("[data-studify-slider]"), wireBottomSliderControl);
  }

  function wireBottomPlayerInjection(injection) {
    if (!injection) return;
    function handleBottomPlayerControl(event) {
      if (event.__studifyBottomPlayerHandled) return;
      const control = studifyOwnedControlFromTarget(event.target, injection);
      if (!control || !injection.contains(control)) return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      activateBottomPlayerControl(control, event);
    }
    function handleBottomPlayerKeyboardTrap(event) {
      handleBottomPlayerKeyboardTrapEvent(event, "spacebar-banner");
    }
    if (injection.getAttribute("data-studify-bottom-player-wired") !== "true") {
      injection.setAttribute("data-studify-bottom-player-wired", "true");
      injection.addEventListener("click", handleBottomPlayerControl, true);
    }
    Array.prototype.forEach.call(injection.querySelectorAll("[data-studify-bottom-control]"), function wireDirect(control) {
      if (control.getAttribute("data-studify-bottom-control-wired") === "true") return;
      control.setAttribute("data-studify-bottom-control-wired", "true");
      control.addEventListener("click", handleBottomPlayerControl, true);
    });
    Array.prototype.forEach.call(injection.querySelectorAll("[data-studify-keyboard-trap='true']"), function wireKeyboardTrap(trap) {
      if (trap.getAttribute("data-studify-keyboard-trap-wired") === "true") return;
      trap.setAttribute("data-studify-keyboard-trap-wired", "true");
      trap.addEventListener("keydown", handleBottomPlayerKeyboardTrap, true);
      trap.addEventListener("keyup", handleBottomPlayerKeyboardTrap, true);
    });
    installBottomPlayerSliderInteractions(injection);
  }

  function renderBottomPlayerIdle() {
    if (renderNativeBottomPlayer(null)) return;
    resetNativeProgressVisualState();
    const host = findBottomPlayerHost();
    if (!host) return;
    clearBottomPlayerInjection();
    hideNativeBottomPlayerChildren(host);
    const injection = document.createElement("div");
    injection.setAttribute("data-studify-bottom-player-injection", "true");
    injection.setAttribute("data-studify-owned", "true");
    injection.setAttribute("data-studify-owned-region", "bottom-player");
    injection.setAttribute("data-studify-bottom-player-idle", "true");
    injection.setAttribute("data-studify-now-playing-available", "false");
    injection.innerHTML = renderBottomPlayerMarkup(null);
    wireBottomPlayerInjection(injection);
    installStudifyOwnedEventFirewall(injection);
    host.prepend(injection);
    focusBottomPlayerPlayPause("render-track");
  }

  function renderBottomPlayerInjection(track) {
    if (!track) {
      renderBottomPlayerIdle();
      return;
    }
    if (renderNativeBottomPlayer(track)) return;
    if (patchBottomPlayerInjection(track)) return;
    const host = findBottomPlayerHost();
    if (!host) return;
    clearBottomPlayerInjection();
    hideNativeBottomPlayerChildren(host);
    const image = track.imageUrl || (track.imageCandidates && track.imageCandidates[0]) || "";
    const playable = !!(track.localDownloadAvailable && track.localDownloadUrl);
    const injection = document.createElement("div");
    injection.setAttribute("data-studify-bottom-player-injection", "true");
    injection.setAttribute("data-studify-owned", "true");
    injection.setAttribute("data-studify-owned-region", "bottom-player");
    injection.setAttribute("data-studify-now-playing-available", String(playable));
    injection.innerHTML = renderBottomPlayerMarkup(track);
    wireBottomPlayerInjection(injection);
    installStudifyOwnedEventFirewall(injection);
    host.prepend(injection);

    setTimeout(function refocusAfterBottomPlayerRender() {
      const focused = focusBottomPlayerPlayPause("render-bottom-player-injection");
      console.log("[Studify:focus] renderBottomPlayerInjection refocus", {
        focused,
        activeElement: document.activeElement,
        reason: lastBottomPlayerKeyboardFocusReason
      });
    }, 0);
  }

  function findRightInfoPanelHost() {
    const selectors = [
      "[data-testid='now-playing-view']",
      "[data-testid='right-sidebar']",
      "[data-testid='NowPlayingView']",
      "[aria-label='Now playing view']",
      "[aria-label*='Now playing']",
      ".Root__right-sidebar"
    ];
    for (let index = 0; index < selectors.length; index += 1) {
      const nodes = document.querySelectorAll(selectors[index]);
      for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
        const node = nodes[nodeIndex];
        const rect = node && node.getBoundingClientRect ? node.getBoundingClientRect() : null;
        if (!node || node.tagName === "BUTTON") continue;
        if (!rect || rect.width < 180 || rect.height < 180) continue;
        return node;
      }
    }
    return null;
  }

  function clearRightInfoPanelInjection() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-right-panel-injection='true']"), function removeInjection(injection) {
      injection.remove();
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-hidden-by-offline-right-panel='true']"), function restoreNative(node) {
      const previousDisplay = node.getAttribute("data-studify-previous-display");
      if (previousDisplay) {
        node.style.display = previousDisplay;
      }
      else {
        node.style.removeProperty("display");
      }
      node.removeAttribute("data-studify-hidden-by-offline-right-panel");
      node.removeAttribute("data-studify-previous-display");
    });
  }

  function renderRightInfoPanelInjection(track) {
    if (!track) {
      clearRightInfoPanelInjection();
      return;
    }
    if (patchRightInfoPanelInjection(track)) return;
    const host = findRightInfoPanelHost();
    if (!host) return;
    clearRightInfoPanelInjection();
    Array.prototype.forEach.call(host.children || [], function hideNative(child) {
      if (!child || child.getAttribute && child.getAttribute("data-studify-right-panel-injection") === "true") return;
      if (child.getAttribute && child.getAttribute("data-studify-hidden-by-offline-right-panel") === "true") return;
      if (child.style && child.style.display) {
        child.setAttribute("data-studify-previous-display", child.style.display);
      }
      child.setAttribute("data-studify-hidden-by-offline-right-panel", "true");
      child.style.display = "none";
    });
    const image = track.imageUrl || (track.imageCandidates && track.imageCandidates[0]) || "";
    const playable = !!(track.localDownloadAvailable && track.localDownloadUrl);
    const injection = document.createElement("section");
    injection.setAttribute("data-studify-right-panel-injection", "true");
    injection.setAttribute("data-studify-right-panel-available", String(playable));
    injection.innerHTML = global.__studifyOfflineRightPanel.renderRightPanelMarkup({
      track: track,
      image: image,
      playable: playable,
      escapeHtml: escapeHtml
    });
    host.prepend(injection);
  }

  function normalize(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function readSpotifyNowPlaying() {
    const host = findBottomPlayerHost();
    if (!host) return { title: "", artist: "" };
    const titleSelectors = [
      "[data-testid='context-item-info-title']",
      "[data-testid='now-playing-widget'] a[href*='/track/']",
      "a[href*='/track/']"
    ];
    const artistSelectors = [
      "[data-testid='context-item-info-artist']",
      "[data-testid='now-playing-widget'] a[href*='/artist/']",
      "a[href*='/artist/']"
    ];
    const readFirst = function readFirst(selectors) {
      for (let index = 0; index < selectors.length; index += 1) {
        const node = host.querySelector(selectors[index]);
        const text = node ? String(node.textContent || "").trim() : "";
        if (text) return text;
      }
      return "";
    };
    return {
      title: readFirst(titleSelectors),
      artist: readFirst(artistSelectors)
    };
  }

  function findPlayableTrackMatchingNowPlaying(nowPlaying) {
    const wantedTitle = normalize(nowPlaying && nowPlaying.title);
    const wantedArtist = normalize(nowPlaying && nowPlaying.artist);
    if (!wantedTitle) return null;
    const tracks = state && Array.isArray(state.tracks) ? state.tracks : [];
    return tracks.find(function match(track) {
      if (!track || !track.localDownloadAvailable || !track.localDownloadUrl) return false;
      const title = normalize(track.title);
      const artists = normalize(track.artists);
      return title === wantedTitle && (!wantedArtist || artists.includes(wantedArtist) || wantedArtist.includes(artists));
    }) || null;
  }

  let topbarHideObserver = null;

  function findTopbarHost() {
    return document.getElementById("main-view");
  }

  function markSpotifyTopbarAsHidden() {
    const host = findTopbarHost();
    if (!host) return;
    const topbar = host.querySelector(":scope > header[data-testid='topbar']");
    if (topbar && topbar.getAttribute && topbar.getAttribute("data-studify-hidden-by-offline-home") === null) {
      const previousDisplay = topbar.style && topbar.style.display ? topbar.style.display : null;
      hiddenHomeNodes.push({ node: topbar, previousDisplay: previousDisplay });
      topbar.setAttribute("data-studify-hidden-by-offline-home", "true");
    }
  }

  function startTopbarHideObserver() {
    if (topbarHideObserver) return;
    const host = findTopbarHost();
    if (!host || !host.parentNode) return;
    markSpotifyTopbarAsHidden();
    try {
      topbarHideObserver = new MutationObserver(function onTopbarMutation() {
        markSpotifyTopbarAsHidden();
      });
      topbarHideObserver.observe(host, { childList: true });
    } catch (_) {
      topbarHideObserver = null;
    }
  }

  function stopTopbarHideObserver() {
    if (!topbarHideObserver) return;
    try { topbarHideObserver.disconnect(); } catch (_) {}
    topbarHideObserver = null;
  }

  function reconcileOfflineEntry() {
    offlineEntryReconcile = {
      modeEnteredAt: Date.now(),
      nativeTitle: "",
      nativeArtist: "",
      matched: false,
      matchedTrackKey: "",
      cleared: true
    };
    currentIndex = -1;
    hoveredTrackKey = null;
    selectedTrackKey = null;
    nativePlaybackBridgeLastAction = "offline-entry-clear";
    if (audio && typeof audio.pause === "function") {
      try { audio.pause(); } catch (_) {}
    }
    if (playbackController && typeof playbackController.destroy === "function") {
      try { playbackController.destroy(); } catch (_) {}
    }
    playbackController = null;
    playbackSnapshot = null;
    renderBottomPlayerIdle();
    clearRightInfoPanelInjection();
    syncRenderedTrackSelection();
    startTopbarHideObserver();
  }

  function readPlaylistSelectionFromElement(element) {
    if (!element || !element.closest) return null;
    if (element.closest("[data-studify-bottom-player-injection='true'],[data-studify-bottom-control],[data-studify-banner-control],[data-studify-slider],[data-studify-owned-region='bottom-player']")) {
      return null;
    }
    const row = element.closest("[role='row']") || element.closest("[data-encore-id='listRow']") || element.closest("a,button,[role='button'],[role='listitem']");
    if (!row) return null;
    if (row.closest && row.closest("[data-studify-bottom-player-injection='true'],[data-studify-owned-region='bottom-player']")) {
      return null;
    }
    const text = String(row.innerText || row.textContent || "").trim();
    if (!text || /Your Library|Create|Recents|Custom order|Search in/i.test(text)) return null;
    const lines = text.split(/\n+/).map(function trimLine(line) { return line.trim(); }).filter(Boolean);
    const ariaLabel = row.getAttribute("aria-label") || "";
    const sourceName = ariaLabel && !/Your Library|Main|Create|Recents|Custom order|Search in/i.test(ariaLabel)
      ? ariaLabel
      : (lines[0] || text);
    const name = cleanPlaylistName(sourceName);
    if (!name) return null;
    const href = row.getAttribute("href") || (row.querySelector && row.querySelector("a[href*='playlist']") && row.querySelector("a[href*='playlist']").getAttribute("href")) || "";
    const selection = {
      name: name,
      subtitleText: lines.slice(1).join(" "),
      uri: href,
      href: href,
      row: row
    };
    if (global.__studifyPlaylistIconCache && typeof global.__studifyPlaylistIconCache.captureElement === "function") {
      const icon = global.__studifyPlaylistIconCache.captureElement(row, selection);
      if (icon && icon.imageUrl) {
        selection.imageUrl = icon.imageUrl;
        selection.iconCacheKey = icon.key;
      }
    }
    return selection;
  }

  function cleanPlaylistName(value) {
    return String(value || "")
      .replace(/^Play\s+/i, "")
      .replace(/\s+Playlist\s*(?:\u2022|by).*/i, "")
      .trim();
  }

  function getSidebarPlaylistRows() {
    const selectors = [
      "#Desktop_LeftSidebar_Id [role='row']",
      "[data-testid='Root__nav-bar'] [role='row']",
      "[data-testid='left-sidebar'] [role='row']",
      "[data-testid='rootlist-link']",
      "a[href*='/playlist/']"
    ];
    const seen = [];
    selectors.forEach(function collect(selector) {
      Array.prototype.forEach.call(document.querySelectorAll(selector), function add(node) {
        if (seen.indexOf(node) === -1 && readPlaylistSelectionFromElement(node)) seen.push(node);
      });
    });
    return seen;
  }

  function markSidebarPlaylists() {
    const client = global.__studifyBackendClient;
    if (!client || typeof client.resolvePlaylistKey !== "function") return;
    if (global.__studifyPlaylistIconCache && typeof global.__studifyPlaylistIconCache.captureFromDocument === "function") {
      global.__studifyPlaylistIconCache.captureFromDocument();
    }
    getSidebarPlaylistRows().forEach(function mark(row) {
      const selection = readPlaylistSelectionFromElement(row);
      const key = selection && client.resolvePlaylistKey(selection);
      if (key) {
        row.setAttribute("data-studify-offline-playlist", "true");
        row.setAttribute("data-studify-playlist-key", key);
      }
      else {
        row.removeAttribute("data-studify-offline-playlist");
        row.removeAttribute("data-studify-playlist-key");
      }
    });
  }

  function clearSidebarPlaylistMarks() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-offline-playlist]"), function clear(node) {
      node.removeAttribute("data-studify-offline-playlist");
      node.removeAttribute("data-studify-playlist-key");
    });
  }

  function installOfflineSidebarRouting() {
    if (sidebarRoutingInstalled) return;
    sidebarRoutingInstalled = true;

    function shouldTreatSidebarEventAsPlay(event, selection) {
      if (!event || !selection) return false;
      const target = event.target && event.target.closest ? event.target : null;
      const labelled = target && target.closest ? target.closest("button,[role='button'],[aria-label],[title],svg,path") : null;
      const label = labelled ? String(labelled.getAttribute("aria-label") || labelled.getAttribute("title") || labelled.textContent || "").toLowerCase() : "";
      if (label.indexOf("play") !== -1) return true;

      const row = target && target.closest ? target.closest("a,[role='button'],[role='row'],[role='listitem'],button") : null;
      const rect = row && row.getBoundingClientRect ? row.getBoundingClientRect() : null;
      if (!rect || !event.clientX || !event.clientY) return false;
      const playZone = Math.min(64, Math.max(36, rect.width * 0.28));
      return event.clientX >= rect.left && event.clientX <= rect.left + playZone && event.clientY >= rect.top && event.clientY <= rect.bottom;
    }

    function playFirstLoadedTrackWhenReady(attemptsLeft) {
      const attempts = typeof attemptsLeft === "number" ? attemptsLeft : 24;
      if (!state || !Array.isArray(state.tracks) || state.tracks.length === 0) {
        if (attempts > 0) global.setTimeout(function retryPlayFirstLoadedTrack() {
          playFirstLoadedTrackWhenReady(attempts - 1);
        }, 50);
        return;
      }
      const index = findPlayableIndex(0, 1);
      if (index >= 0) playIndex(index);
    }

    function onOfflineSidebarInteraction(event) {
      if (!global.__studifyModeStore || global.__studifyModeStore.get() !== "offline") return;
      if (event.target && event.target.closest && event.target.closest("#studify-offline-root")) return;
      if (event.target && event.target.closest && event.target.closest("[data-studify-bottom-player-injection='true'],[data-studify-bottom-control],[data-studify-banner-control],[data-studify-slider],[data-studify-owned-region='bottom-player']")) return;
      const selection = readPlaylistSelectionFromElement(event.target);
      if (!selection) return;
      const playIntent = shouldTreatSidebarEventAsPlay(event, selection);
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      if (String(event.type || "click") !== "click") return;
      const key = global.__studifyBackendClient && typeof global.__studifyBackendClient.resolvePlaylistKey === "function"
        ? global.__studifyBackendClient.resolvePlaylistKey(selection)
        : "";
      const resolvedKey = normalizePlaylistKey(key || selection.key || selection.uri || selection.href);
      activeSelection = Object.assign({}, selection, { __studifyPlaylistKey: resolvedKey });
      activeSelectionPlaylistKey = resolvedKey || null;
      hoveredTrackKey = null;
      selectedTrackKey = null;
      syncPlaylistRoute(activeSelection);
      renderPlaylistSelection(selection);
      if (playIntent) playFirstLoadedTrackWhenReady();
    }

    ["pointerdown", "mousedown", "mouseup", "click", "dblclick"].forEach(function registerSidebarEvent(type) {
      document.addEventListener(type, onOfflineSidebarInteraction, true);
    });
  }

  function renderHome() {
    clearActiveSelection();
    const host = findHomeHost();
    const node = root(host, "home");
    node.hidden = false;
    hideHomeSiblings(host, node);
    node.innerHTML = global.__studifyOfflineHomeView.renderHomeMarkup();
    if (global.__studifyBridge && typeof global.__studifyBridge.ensureButton === "function") {
      global.__studifyBridge.ensureButton();
    }
  }

  function renderHomeOverlay() {
    clearActiveSelection();
    const node = ensureStudifyOverlayRoot();
    positionStudifyOverlayOverMain(node);
    node.innerHTML = global.__studifyOfflineHomeView.renderHomeMarkup();
    if (global.__studifyBridge && typeof global.__studifyBridge.ensureButton === "function") {
      global.__studifyBridge.ensureButton();
    }
  }

  function ensureStudifyOverlayRoot() {
    let node = document.getElementById("studify-offline-root");
    if (!node) {
      node = document.createElement("div");
      node.id = "studify-offline-root";
      node.setAttribute("data-studify-owned", "true");
      node.setAttribute("data-studify-offline-shell", "true");
      document.body.appendChild(node);
    }
    else if (node.parentElement !== document.body) {
      document.body.appendChild(node);
    }
    node.setAttribute("data-studify-shell-surface", "home");
    node.hidden = false;
    return node;
  }

  function positionStudifyOverlayOverMain(node) {
    const bottomPlayerHost = document.querySelector("[data-testid='now-playing-bar'], .Root__now-playing-bar, footer");
    const bottomPlayerReserve = bottomPlayerHost
      ? Math.max(0, window.innerHeight - bottomPlayerHost.getBoundingClientRect().top)
      : 0;
    const mainView = document.getElementById("main-view");
    if (mainView) {
      const rect = mainView.getBoundingClientRect();
      node.style.position = "fixed";
      node.style.top = Math.max(0, rect.top) + "px";
      node.style.left = Math.max(0, rect.left) + "px";
      node.style.right = Math.max(0, window.innerWidth - rect.right) + "px";
      node.style.bottom = Math.max(Math.max(0, window.innerHeight - rect.bottom), bottomPlayerReserve) + "px";
      node.style.zIndex = "2147483500";
      node.style.background = "#121212";
      node.style.overflow = "auto";
    }
    else {
      node.style.position = "fixed";
      node.style.top = "0";
      node.style.left = "0";
      node.style.right = "0";
      node.style.bottom = Math.max(0, bottomPlayerReserve) + "px";
      node.style.zIndex = "2147483500";
      node.style.background = "#121212";
      node.style.overflow = "auto";
    }
  }

  function renderPlaylistSelection(selection) {
    const client = global.__studifyBackendClient;
    const load = client && typeof client.getPlaylistState === "function"
      ? client.getPlaylistState(selection)
      : Promise.resolve({ seeded: false, playlist: selection || {}, tracks: [] });
    load.then(function loaded(nextState) {
      const loadedState = nextState || state;
      const loadedPlaylist = loadedState.playlist || {};
      const cachedIcon = getCachedPlaylistIcon(loadedPlaylist, selection);
      const clickedName = selection && selection.name ? String(selection.name) : "";
      const loadedName = loadedPlaylist && loadedPlaylist.name ? String(loadedPlaylist.name) : "";
      const shouldUseClickedIdentity = clickedName && (!loadedName || /^Your Library$/i.test(loadedName));
      state = shouldUseClickedIdentity
        ? Object.assign({}, loadedState, {
            playlist: Object.assign({}, loadedPlaylist, {
              name: clickedName,
              subtitleText: loadedPlaylist.subtitleText || selection.subtitleText || "",
              imageUrl: loadedPlaylist.imageUrl || cachedIcon || selection.imageUrl || ""
            })
          })
        : Object.assign({}, loadedState, {
            playlist: Object.assign({}, loadedPlaylist, {
              imageUrl: loadedPlaylist.imageUrl || cachedIcon || selection && selection.imageUrl || ""
            })
          });
      renderSeededPlaylist();
    });
  }

  function openCachedPlaylistByName(name) {
    const wanted = normalizePlainText(name);
    if (!wanted || !global.localStorage) return false;
    let parsed = null;
    try {
      parsed = JSON.parse(global.localStorage.getItem("studify.playlistDownloadCache.v1") || "{}");
    }
    catch (error) {
      return false;
    }
    const playlists = parsed && parsed.playlists ? parsed.playlists : {};
    const keys = Object.keys(playlists);
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      const playlist = playlists[key] || {};
      const playlistName = String(playlist.name || "");
      if (normalizePlainText(playlistName) !== wanted) continue;
      const resolvedKey = normalizePlaylistKey(key || playlist.key || playlist.uri || playlist.href || playlistName);
      const selection = {
        name: playlistName,
        subtitleText: playlist.subtitleText || playlist.ownerName || "",
        key: resolvedKey,
        uri: resolvedKey,
        href: "/playlist/" + encodeURIComponent(resolvedKey),
        __studifyPlaylistKey: resolvedKey,
        imageUrl: playlist.imageUrl || ""
      };
      activeSelection = selection;
      activeSelectionPlaylistKey = resolvedKey || null;
      hoveredTrackKey = null;
      selectedTrackKey = null;
      syncPlaylistRoute(selection);
      renderPlaylistSelection(selection);
      return true;
    }
    return false;
  }

  function getCachedPlaylistIcon(playlist, selection) {
    const cache = global.__studifyPlaylistIconCache;
    if (!cache || typeof cache.get !== "function") return "";
    const candidates = [
      playlist,
      selection,
      activeSelection,
      {
        key: activeSelectionPlaylistKey,
        uri: activeSelectionPlaylistKey,
        href: selection && selection.href,
        name: selection && selection.name || playlist && playlist.name
      }
    ];
    for (let index = 0; index < candidates.length; index += 1) {
      const icon = cache.get(candidates[index]);
      if (icon && icon.imageUrl) return icon.imageUrl;
    }
    return "";
  }

  function playIndex(index) {
    const track = state.tracks[index];
    if (!track) return;
    if (!track.localDownloadAvailable || !track.localDownloadUrl) return;
    currentIndex = index;
    const trackKey = String(track.key || track.uri || "");
    const controller = loadPlaybackPlaylist(trackKey);
    if (controller && typeof controller.playTrack === "function") {
      selectedTrackKey = trackKey;
      renderBottomPlayerInjection(track);
      renderRightInfoPanelInjection(track);
      syncRenderedTrackSelection();
      nativeMediaBoundaryRoutingBlocked = true;
      controller.playTrack(trackKey).then(function afterPlay(snapshot) {
        nativeMediaBoundaryRoutingBlocked = false;
        playbackSnapshot = snapshot || controller.snapshot();
        const current = currentPlaybackTrack() || track;
        selectedTrackKey = String(current.key || current.uri || "");
        syncPlaybackUiFromSnapshot(current);
      });
      return;
    }
    selectedTrackKey = trackKey;
    renderBottomPlayerInjection(track);
    renderRightInfoPanelInjection(track);
    syncRenderedTrackSelection();
  }

  function syncPlaybackUiFromSnapshot(fallbackTrack) {
    const current = currentPlaybackTrack() || fallbackTrack || null;
    if (!current) return;
    selectedTrackKey = String(current.key || current.uri || "");
    const index = state.tracks.findIndex(function findTrack(track) {
      return String(track && (track.key || track.uri) || "") === selectedTrackKey;
    });
    currentIndex = index >= 0 ? index : currentIndex;
    renderBottomPlayerInjection(current);
    renderRightInfoPanelInjection(current);
    syncRenderedTrackSelection();
  }

  function movePlayback(direction) {
    neutralizeAllNativePlayback();
    const selectedKey = selectedTrackKey || (state.tracks[currentIndex] && (state.tracks[currentIndex].key || state.tracks[currentIndex].uri)) || "";
    if (!selectedKey && currentIndex < 0) {
      nativePlaybackBridgeLastAction = direction === "previous" ? "previous-blocked-no-selection" : "next-blocked-no-selection";
      renderBottomPlayerIdle();
      return;
    }
    const controller = loadPlaybackPlaylist(selectedKey);
    if (!controller) return;
    const action = direction === "previous" && typeof controller.previous === "function"
      ? controller.previous
      : controller.next;
    if (typeof action !== "function") return;
    Promise.resolve(action.call(controller)).then(function afterMove(snapshot) {
      playbackSnapshot = snapshot || controller.snapshot();
      nativePlaybackBridgeLastAction = direction === "previous" ? "previous" : "next";
      syncPlaybackUiFromSnapshot();
    });
  }

  function toggleOfflinePlaybackFromNativeControl() {
    neutralizeAllNativePlayback();
    const selectedKey = selectedTrackKey || (state.tracks[currentIndex] && (state.tracks[currentIndex].key || state.tracks[currentIndex].uri)) || "";
    if (!selectedKey && currentIndex < 0) {
      console.log("[Studify:offlineShell] No selection available - blocking toggle");
      nativePlaybackBridgeLastAction = "blocked-no-selection";
      renderBottomPlayerIdle();
      return;
    }
    console.log("[Studify:offlineShell] Toggling offline playback from native control boundary");
    const controller = ensurePlaybackController();
    if (!controller) return;
    const snapshot = controller.snapshot ? controller.snapshot() : null;
    if (!snapshot || !snapshot.currentTrackKey) {
      loadPlaybackPlaylist(selectedKey);
    }
    if (snapshot && snapshot.isPlaying) {
      const pausedSnapshot = controller.pause();
      playbackSnapshot = pausedSnapshot || controller.snapshot();
      nativePlaybackBridgeLastAction = "pause";
      syncPlaybackUiFromSnapshot();
      return;
    }
    nativePlaybackBridgeLastAction = "play";
    Promise.resolve(controller.play()).then(function afterNativePlay(nextSnapshot) {
      playbackSnapshot = nextSnapshot || controller.snapshot();
      syncPlaybackUiFromSnapshot();
    });
  }

  function renderPlayer(status) {
    const player = document.querySelector("[data-studify-player]");
    if (!player) return;
    const track = state.tracks[currentIndex];
    const label = status || (track ? track.title + (track.artists ? " - " + track.artists : "") : "No track selected");
    const now = player.querySelector("[data-studify-now-playing]");
    if (now) now.textContent = label;
  }

  function summaryText() {
    const playlist = state.playlist || {};
    const total = typeof playlist.trackCount === "number" ? playlist.trackCount : state.tracks.length;
    const available = typeof playlist.availableTrackCount === "number"
      ? playlist.availableTrackCount
      : state.tracks.filter(function availableTrack(track) { return track.localDownloadAvailable; }).length;
    return "Offline mode is rendering Studify-owned UI from local fixture/data files. Spotify DOM is not rewritten. " + available + " of " + total + " tracks available.";
  }

  function findPlayableIndex(startIndex, direction) {
    if (!state.tracks.length) return -1;
    const step = direction < 0 ? -1 : 1;
    let index = Math.max(0, Math.min(state.tracks.length - 1, startIndex));
    while (index >= 0 && index < state.tracks.length) {
      const track = state.tracks[index];
      if (track && track.localDownloadAvailable && track.localDownloadUrl) return index;
      index += step;
    }
    return currentIndex >= 0 ? currentIndex : 0;
  }

  function readCachedPlaylistByKey(wantedKey) {
    const wanted = normalizePlaylistKey(wantedKey);
    if (!wanted || !global.localStorage) return null;
    let parsed = null;
    try {
      parsed = JSON.parse(global.localStorage.getItem("studify.playlistDownloadCache.v1") || "{}");
    }
    catch (error) {
      return null;
    }
    const playlists = parsed && parsed.playlists ? parsed.playlists : {};
    const keys = Object.keys(playlists);
    for (let index = 0; index < keys.length; index += 1) {
      const cacheKey = keys[index];
      const playlist = playlists[cacheKey] || {};
      const candidates = [
        cacheKey,
        playlist.key,
        playlist.uri,
        playlist.href,
        playlist.playlistUri,
        playlist.id
      ];
      let matched = false;
      for (let c = 0; c < candidates.length; c += 1) {
        if (normalizePlaylistKey(candidates[c]) === wanted) { matched = true; break; }
      }
      if (!matched) continue;
      const playlistTracks = Array.isArray(playlist.trackRefs) && playlist.trackRefs.length
        ? playlist.trackRefs
        : Array.isArray(playlist.tracks) && playlist.tracks.length
          ? playlist.tracks
          : Array.isArray(playlist.trackKeys)
            ? playlist.trackKeys
            : [];
      if (!playlistTracks.length) continue;
      const playlistImage = playlist.imageUrl || playlist.image && (playlist.image.local || playlist.image.remote) || "";
      const resolvedKey = normalizePlaylistKey(cacheKey || playlist.key || playlist.uri || playlist.href || wanted);
      return {
        name: String(playlist.name || ""),
        subtitleText: String(playlist.subtitleText || playlist.ownerName || playlist.owner || ""),
        key: resolvedKey,
        uri: resolvedKey,
        href: "/playlist/" + encodeURIComponent(resolvedKey),
        __studifyPlaylistKey: resolvedKey,
        imageUrl: String(playlistImage || ""),
        trackCount: playlistTracks.length
      };
    }
    return null;
  }

  function renderOffline() {
    const routeKey = currentPlaylistRouteKey();
    if (!isPlaylistRoute() || !activeSelection || !activeSelectionPlaylistKey || (routeKey && activeSelectionPlaylistKey !== routeKey)) {
      if (isPlaylistRoute() && routeKey) {
        const recovered = readCachedPlaylistByKey(routeKey);
        if (recovered) {
          activeSelection = recovered;
          activeSelectionPlaylistKey = recovered.__studifyPlaylistKey;
          hoveredTrackKey = null;
          selectedTrackKey = null;
          syncPlaylistRoute(recovered);
          renderPlaylistSelection(recovered);
          return;
        }
      }
      clearActiveSelection();
      renderHome();
      return;
    }
    renderPlaylistSelection(activeSelection);
  }

  function formatDateAddedForDisplay(track) {
    const rawText = String(track && track.dateAddedText || "").trim();
    if (rawText && !/^\d{4}-\d{2}-\d{2}/.test(rawText)) {
      return rawText;
    }
    const timestamp = Number(track && track.dateAddedTimestamp || 0) ||
      Date.parse(String(track && (track.dateAdded || rawText) || ""));
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
      return rawText || String(track && track.dateAdded || "");
    }
    const elapsedDays = Math.max(0, Math.round((Date.now() - timestamp) / 86400000));
    if (elapsedDays < 1) return "today";
    if (elapsedDays < 7) return elapsedDays + " day" + (elapsedDays === 1 ? "" : "s") + " ago";
    if (elapsedDays < 30) {
      const weeks = Math.max(1, Math.round(elapsedDays / 7));
      return weeks + " week" + (weeks === 1 ? "" : "s") + " ago";
    }
    if (elapsedDays < 365) {
      const months = Math.max(1, Math.round(elapsedDays / 30));
      return months + " month" + (months === 1 ? "" : "s") + " ago";
    }
    const years = Math.max(1, Math.round(elapsedDays / 365));
    return years + " year" + (years === 1 ? "" : "s") + " ago";
  }

  function renderSeededPlaylist() {
    restoreHiddenHomeNodes();
    const host = findPlaylistHost();
    const node = root(host, "playlist");
    node.hidden = false;
    hideHomeSiblings(host, node);
    const playlist = state.playlist || {};
    const seeded = state.seeded !== false;
    const playable = state.tracks.some(function isPlayable(track) { return !!(track.localDownloadAvailable && track.localDownloadUrl); });
    const durationText = state.tracks.length
      ? (state.tracks.length === 1 ? "1 cached song" : state.tracks.length + " cached songs")
      : "not downloaded";
    const playingTrack = currentPlaybackTrack();
    const playingTrackKey = String(playingTrack && (playingTrack.key || playingTrack.uri) || "");
    const playbackCurrentTrackKey = String(playbackSnapshot && playbackSnapshot.currentTrackKey || "");
    const playbackIsPlaying = isOfflinePlaybackActuallyPlaying(playbackSnapshot, playingTrack);
    const firstPlaylistCandidate = playlist.imageCandidates && playlist.imageCandidates[0];
    const playlistImage = playlist.imageUrl || (typeof firstPlaylistCandidate === "string" ? firstPlaylistCandidate : firstPlaylistCandidate && firstPlaylistCandidate.url) || "";
    const playlistMeta = playlist.subtitleText || [
      playlist.ownerName,
      playlist.trackCountText || (typeof playlist.trackCount === "number" ? playlist.trackCount + " items" : ""),
      playlist.durationText
    ].filter(Boolean).join(" â€¢ ");
    const heroStyle = playlist.dominantColor
      ? ' style="background:linear-gradient(180deg,' + escapeHtml(playlist.dominantColor) + ' 0%,#121212 120%);"'
      : "";
    state.tracks = sortTracksForDisplay(state.tracks);
    const rows = state.tracks.map(function row(track, index) {
      const trackKey = String(track.key || track.uri || "");
      const playable = !!(track.localDownloadAvailable && track.localDownloadUrl);
      const metadataAvailable = track.metadataAvailable !== false;
      const isSelected = !!trackKey && selectedTrackKey === trackKey;
      const isPlayingVisual = !!(playbackIsPlaying && (trackKey === playingTrackKey || (playbackCurrentTrackKey && trackKey === playbackCurrentTrackKey)));
      const isHovered = !!trackKey && hoveredTrackKey === trackKey;
      const firstTrackCandidate = track.imageCandidates && track.imageCandidates[0];
      const image = track.imageUrl || (typeof firstTrackCandidate === "string" ? firstTrackCandidate : firstTrackCandidate && firstTrackCandidate.url) || "";
      const dateAddedDisplay = formatDateAddedForDisplay(track);
      return global.__studifyOfflinePlaylistPage.renderTrackRow({
        track: track,
        index: index,
        trackKey: trackKey,
        playable: playable,
        metadataAvailable: metadataAvailable,
        isSelected: isSelected,
        isPlayingVisual: isPlayingVisual,
        isHovered: isHovered,
        image: image,
        dateAddedDisplay: dateAddedDisplay,
        escapeHtml: escapeHtml
      });
    }).join("");
    const emptyRows = !rows
      ? '<div class="studify-empty-playlist" data-studify-empty-playlist="true"><div class="studify-empty-playlist-title">No cached song metadata for this playlist</div><div>This playlist has not been seeded into the offline lab yet, so the lab will not reuse another playlist&apos;s songs.</div></div>'
      : "";
    const selectedTrack = selectedTrackKey
      ? state.tracks.find(function findSelected(track) { return String(track.key || track.uri || "") === selectedTrackKey; })
      : null;
    if (selectedTrack) {
      renderBottomPlayerInjection(selectedTrack);
      renderRightInfoPanelInjection(selectedTrack);
    }
    node.innerHTML = global.__studifyOfflinePlaylistPage.renderPlaylistMarkup({
      playlist: playlist,
      seeded: seeded,
      playable: playable,
      durationText: durationText,
      playlistImage: playlistImage,
      playlistMeta: playlistMeta,
      heroStyle: heroStyle,
      rows: rows,
      emptyRows: emptyRows,
      snapshot: playbackSnapshotForProbe(),
      escapeHtml: escapeHtml
    });
    node.querySelectorAll("[data-studify-track-play]").forEach(function bind(button) {
      button.addEventListener("click", function onPlay(event) {
        event.preventDefault();
        event.stopPropagation();
        playIndex(Number(button.getAttribute("data-studify-track-play")));
      });
    });
    node.querySelectorAll("[data-studify-track-row]").forEach(function bindRow(row) {
      row.addEventListener("mouseenter", function onRowEnter() {
        setHoveredTrackKey(String(row.getAttribute("data-studify-track-key") || ""));
      });
      row.addEventListener("mouseleave", function onRowLeave() {
        if (hoveredTrackKey === String(row.getAttribute("data-studify-track-key") || "")) {
          setHoveredTrackKey(null);
        }
      });
      row.addEventListener("click", function onRowClick(event) {
        event.preventDefault();
        event.stopPropagation();
        playIndex(Number(row.getAttribute("data-studify-track-index")));
      });
    });
    const playlistPlay = node.querySelector("[data-testid='play-button']");
    if (playlistPlay) playlistPlay.addEventListener("click", function onPlaylistPlay(event) {
      event.preventDefault();
      event.stopPropagation();
      playIndex(findPlayableIndex(0, 1));
    });
    const playlistShuffle = node.querySelector("[data-studify-actionbar-shuffle='true']");
    if (playlistShuffle) playlistShuffle.addEventListener("click", function onShuffle(event) {
      event.preventDefault();
      event.stopPropagation();
      const controller = ensurePlaybackController();
      if (!controller || !controller.toggleShuffle) {
        if (playbackController && typeof playbackController.toggleShuffle === "function") {
          playbackSnapshot = playbackController.toggleShuffle();
        }
      }
      else {
        playbackSnapshot = controller.toggleShuffle() || controller.snapshot();
      }
      syncPlaybackUiFromSnapshot();
    });
    const playlistDownload = node.querySelector("[data-studify-playlist-download='true']");
    if (playlistDownload) playlistDownload.addEventListener("click", function onDownload(event) {
      event.preventDefault();
      event.stopPropagation();
      const next = playlistDownload.getAttribute("aria-pressed") !== "true";
      playlistDownload.setAttribute("aria-pressed", next ? "true" : "false");
    });
    const previous = node.querySelector("[data-studify-prev]");
    const next = node.querySelector("[data-studify-next]");
    const toggle = node.querySelector("[data-studify-toggle-play]");
    if (previous) previous.addEventListener("click", function () { playIndex(findPlayableIndex(currentIndex - 1, -1)); });
    if (next) next.addEventListener("click", function () { playIndex(findPlayableIndex(currentIndex + 1, 1)); });
    if (toggle) toggle.addEventListener("click", function () {
      if (!audio || audio.paused) playIndex(currentIndex >= 0 ? currentIndex : findPlayableIndex(0, 1));
      else audio.pause();
    });
    renderPlayer();
    if (global.__studifyBridge && typeof global.__studifyBridge.ensureButton === "function") {
      global.__studifyBridge.ensureButton();
    }
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sortTracksForDisplay(tracks) {
    return (Array.isArray(tracks) ? tracks : []).slice().sort(function sort(a, b) {
      const aTime = Number(a && a.dateAddedTimestamp || 0) || 0;
      const bTime = Number(b && b.dateAddedTimestamp || 0) || 0;
      if (aTime && bTime && aTime !== bTime) return aTime - bTime;
      if (aTime && !bTime) return -1;
      if (!aTime && bTime) return 1;
      return Number(a && a.position || 0) - Number(b && b.position || 0);
    }).map(function reindex(track, index) {
      track.index = index;
      return track;
    });
  }

  function hideOffline() {
    stopTopbarHideObserver();
    restoreHiddenHomeNodes();
    clearBottomPlayerInjection();
    clearRightInfoPanelInjection();
    clearNativeBottomPlayerSubjugation();
    const node = root(document.body, "hidden");
    node.hidden = true;
    clearActiveSelection();
    if (audio) audio.pause();
    if (global.__studifyBridge && typeof global.__studifyBridge.ensureButton === "function") {
      global.__studifyBridge.ensureButton();
    }
  }

  function renderForMode() {
    const mode = global.__studifyModeStore ? global.__studifyModeStore.get() : "online";
    console.log("[Studify] Mode toggle â†’ " + mode);
    const config = global.__studifyEmbeddedFixture && global.__studifyEmbeddedFixture.studifyRuntimeConfig || {};
    const capabilities = config.capabilities || {};
    const disableHome = capabilities.disableOfflineHome === true;
    const disablePlaylists = capabilities.disableOfflinePlaylists === true;
    const shellEnabled = capabilities.offlineShell !== "disabled";
    const enteredOffline = lastRenderedMode !== "offline" && mode === "offline";
    const exitedOffline = lastRenderedMode === "offline" && mode !== "offline";
    lastRenderedMode = mode;

    if (!shellEnabled) {
      if (exitedOffline) {
        onlineEntryPlaybackStatus = stopOfflinePlaybackForOnlineEntry(captureOnlineEntryPlaybackStatus("online-entry-before-hide"));
      }
      hideOffline();
      if (exitedOffline) normalizeOnlineRouteAfterOfflineExit();
      return;
    }
    if (mode !== "offline") {
      if (exitedOffline) {
        onlineEntryPlaybackStatus = stopOfflinePlaybackForOnlineEntry(captureOnlineEntryPlaybackStatus("online-entry-before-hide"));
      }
      clearSidebarPlaylistMarks();
      clearActiveSelection();
      hideOffline();
      if (exitedOffline) normalizeOnlineRouteAfterOfflineExit();
      return;
    }
    if (!disablePlaylists) {
      installOfflineSidebarRouting();
      installOfflineHomeRouting();
      markSidebarPlaylists();
      if (enteredOffline) {
        offlineEntryPlaybackStatus = pauseInferredNativePlaybackForOfflineEntry(captureOfflineEntryPlaybackStatus("offline-entry-before-neutralize"));
        neutralizeAllNativePlayback();
        resetNativeProgressVisualState();
        reconcileOfflineEntry();
      }
    }
    else {
      clearSidebarPlaylistMarks();
    }

    if (!isPlaylistRoute()) {
      if (disableHome) {
        hideOffline();
        return;
      }
      renderHome();
      return;
    }

    if (disablePlaylists) {
      hideOffline();
      return;
    }
    renderOffline();
  }

  global.__studifyOfflineShell = {
    version: "1.3.3",
    render: renderForMode,
    openCachedPlaylistByName: openCachedPlaylistByName,
    getState: function getState() { return state; },
    getPlaybackSnapshot: playbackSnapshotForProbe,
    getOfflineEntryPlaybackStatus: function getOfflineEntryPlaybackStatus() {
      return Object.assign({}, offlineEntryPlaybackStatus || global.__studifyOfflineEntryPlaybackStatus || {});
    },
    getOnlineEntryPlaybackStatus: function getOnlineEntryPlaybackStatus() {
      return Object.assign({}, onlineEntryPlaybackStatus || global.__studifyOnlineEntryPlaybackStatus || {});
    },
    getOfflineEntryReconcile: function getOfflineEntryReconcile() {
      return Object.assign({}, offlineEntryReconcile);
    }
  };

  function start() {
    if (!document.body) return;
    ensureStyle();
    if (global.__studifyPlaylistIconCache && typeof global.__studifyPlaylistIconCache.start === "function") {
      global.__studifyPlaylistIconCache.start();
    }
    root();
    if (global.__studifyModeStore) {
      global.__studifyModeStore.subscribe(renderForMode);
    }
    installOfflineHomeRouting();
    installNativePlayerControlBridge();
    installNavigationRouting();
    renderForMode();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})(window);

/* Studify offline owned-shell reset.
 * This intentionally neutralizes the mixed Spotify/Studify offline surface.
 * Rebuild offline library, center, right panel, and bottom player on top of these owned regions.
 */
(function studifyOfflineOwnedShellReset(global) {
  "use strict";

  if (global.__studifyOfflineOwnedShellReset && global.__studifyOfflineOwnedShellReset.version === "1.0.1-disabled") return;

  const doc = global.document;
  if (!doc) return;

  const SHELL_ID = "studify-offline-owned-shell-reset";
  const ACTIVE_CLASS = "studify-offline-owned-shell-reset-active";
  const STYLE_ID = "studify-offline-owned-shell-reset-style";

  function disableOwnedShellReset() {
    try {
      if (doc.documentElement) doc.documentElement.classList.remove(ACTIVE_CLASS);
      const shell = doc.getElementById(SHELL_ID);
      if (shell) shell.remove();
      const style = doc.getElementById(STYLE_ID);
      if (style) style.remove();
    } catch (_) {}
  }

  disableOwnedShellReset();
  global.__studifyOfflineOwnedShellReset = {
    version: "1.0.1-disabled",
    apply: disableOwnedShellReset,
    isActive: function isActive() {
      return false;
    }
  };
  return;

  function ensureStyle() {
    if (doc.getElementById("studify-offline-owned-shell-reset-style")) return;
    const style = doc.createElement("style");
    style.id = "studify-offline-owned-shell-reset-style";
    style.textContent = `
      html.${ACTIVE_CLASS} body [data-testid="Root__nav-bar"],
      html.${ACTIVE_CLASS} body [data-testid="now-playing-bar"],
      html.${ACTIVE_CLASS} body [data-testid="now-playing-widget"],
      html.${ACTIVE_CLASS} body [data-testid="right-sidebar"],
      html.${ACTIVE_CLASS} body [aria-label="Now playing view"],
      html.${ACTIVE_CLASS} body aside,
      html.${ACTIVE_CLASS} body main {
        opacity: 0 !important;
        pointer-events: none !important;
        user-select: none !important;
      }
      html.${ACTIVE_CLASS} body #${SHELL_ID} {
        display: grid !important;
      }
      html.${ACTIVE_CLASS} body [data-studify-react-toggle-host="true"] {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
      html.${ACTIVE_CLASS} body [data-studify-react-toggle-host="true"] [data-studify-mode-toggle],
      html.${ACTIVE_CLASS} body [data-studify-react-toggle-host="true"] [data-studify-mode-toggle][data-studify-fallback="true"] {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
      html.${ACTIVE_CLASS} body [data-studify-mode-toggle][data-studify-fallback="true"]:not([data-studify-react="true"]) {
        display: inline-flex !important;
        visibility: visible !important;
        pointer-events: auto !important;
        position: fixed !important;
        right: 18px !important;
        bottom: 92px !important;
        top: auto !important;
      }
      html:not(.${ACTIVE_CLASS}) body [data-studify-mode-toggle][data-studify-fallback="true"] {
        display: none !important;
      }
      #${SHELL_ID} {
        position: fixed;
        inset: 0;
        z-index: 2147482500;
        display: none;
        grid-template-columns: clamp(300px, 17vw, 326px) minmax(0, 1fr) clamp(280px, 17vw, 326px);
        grid-template-rows: minmax(0, 1fr) 72px;
        gap: 4px;
        padding: 4px;
        background: #000;
        color: #fff;
        font-family: SpotifyMixUI, CircularSp, Arial, sans-serif;
      }
      #${SHELL_ID} [data-studify-owned-region] {
        opacity: 1 !important;
        pointer-events: auto !important;
        user-select: auto !important;
        border-radius: 6px;
        background: #121212;
        overflow: hidden;
        min-width: 0;
        min-height: 0;
      }
      #${SHELL_ID} [data-studify-owned-region="left-library"] {
        grid-column: 1;
        grid-row: 1;
        padding: 16px 12px;
      }
      #${SHELL_ID} [data-studify-owned-region="center"] {
        grid-column: 2;
        grid-row: 1;
        padding: 0;
        background: #121212;
      }
      #${SHELL_ID} [data-studify-owned-region="right-panel"] {
        grid-column: 3;
        grid-row: 1;
        padding: 16px;
      }
      #${SHELL_ID} [data-studify-owned-region="bottom-player"] {
        grid-column: 1 / -1;
        grid-row: 2;
        padding: 8px 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        border-radius: 0;
        background: #000;
      }
      #${SHELL_ID} .studify-owned-shell-center-hero {
        min-height: 242px;
        padding: 56px 28px 24px;
        background: linear-gradient(180deg, #1b2a7a 0%, #12183c 100%);
        display: flex;
        flex-direction: column;
        justify-content: flex-end;
      }
      #${SHELL_ID} .studify-owned-shell-center-body {
        min-height: calc(100% - 242px);
        padding: 28px;
        background: linear-gradient(180deg, rgba(0,0,0,.28) 0%, #121212 160px);
      }
      #${SHELL_ID} .studify-owned-shell-kicker {
        color: #1ed760;
        font-size: 12px;
        font-weight: 800;
        letter-spacing: .08em;
        text-transform: uppercase;
        margin-bottom: 10px;
      }
      #${SHELL_ID} .studify-owned-shell-title {
        font-size: 24px;
        line-height: 1.1;
        font-weight: 900;
        margin: 0 0 8px;
      }
      #${SHELL_ID} .studify-owned-shell-text {
        color: #b3b3b3;
        font-size: 14px;
        line-height: 1.45;
        max-width: 640px;
      }
      #${SHELL_ID} .studify-offline-bottom-player-clone {
        width: 100%;
        height: 100%;
        display: grid;
        grid-template-columns: minmax(260px, 30%) minmax(420px, 1fr) minmax(260px, 30%);
        align-items: center;
        color: #fff;
        font-family: SpotifyMixUI, CircularSp, Arial, sans-serif;
      }
      #${SHELL_ID} .studify-offline-now-playing-left {
        display: grid;
        grid-template-columns: 56px minmax(0, max-content) 24px;
        align-items: center;
        gap: 12px;
        min-width: 0;
      }
      #${SHELL_ID} .studify-offline-now-playing-art { width: 56px; height: 56px; border-radius: 4px; overflow: hidden; background: #282828; }
      #${SHELL_ID} .studify-offline-now-playing-art img { width: 100%; height: 100%; display: block; object-fit: cover; }
      #${SHELL_ID} .studify-offline-now-playing-title { font-size: 14px; line-height: 18px; font-weight: 700; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #${SHELL_ID} .studify-offline-now-playing-artist { font-size: 12px; line-height: 16px; font-weight: 400; color: #b3b3b3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #${SHELL_ID} .studify-offline-now-playing-check { width: 16px; height: 16px; border: 0; padding: 0; border-radius: 50%; background: transparent; color: #1ed760; display: inline-flex; align-items: center; justify-content: center; justify-self: start; }
      #${SHELL_ID} .studify-offline-now-playing-check svg { width: 16px; height: 16px; fill: currentColor; display: block; }
      #${SHELL_ID} .studify-offline-player-center { display: grid; grid-template-rows: 32px 18px; align-items: center; justify-items: center; gap: 8px; min-width: 0; }
      #${SHELL_ID} .studify-offline-player-controls { display: inline-flex; align-items: center; justify-content: center; gap: 16px; height: 32px; }
      #${SHELL_ID} .studify-offline-player-icon { width: 32px; height: 32px; border: 0; padding: 8px; border-radius: 50%; background: transparent; display: inline-flex; align-items: center; justify-content: center; color: #b3b3b3; position: relative; cursor: default; }
      #${SHELL_ID} .studify-offline-player-icon svg { width: 16px; height: 16px; fill: currentColor; display: block; }
      #${SHELL_ID} .studify-offline-player-icon[data-active="true"],
      #${SHELL_ID} .studify-offline-player-icon[data-studify-selected="true"] { color: #1ed760; }
      #${SHELL_ID} .studify-offline-player-icon[data-active="true"]::after,
      #${SHELL_ID} .studify-offline-player-icon[data-studify-selected="true"]::after { content: ''; position: absolute; left: 50%; bottom: -8px; width: 4px; height: 4px; border-radius: 999px; background: #1ed760; transform: translateX(-50%); }
      #${SHELL_ID} .studify-offline-player-icon[data-studify-pressed="true"] { color: #fff; transform: scale(.94); }
      #${SHELL_ID} .studify-offline-player-play { width: 32px; height: 32px; border: 0; padding: 0; border-radius: 50%; background: #fff; color: #000; display: inline-flex; align-items: center; justify-content: center; cursor: default; }
      #${SHELL_ID} .studify-offline-player-play[data-studify-selected="true"] { transform: scale(.96); }
      #${SHELL_ID} .studify-offline-player-play svg { width: 16px; height: 16px; fill: currentColor; transform: translateX(1px); }
      #${SHELL_ID} .studify-offline-player-progress { width: min(700px, 100%); display: grid; grid-template-columns: 42px minmax(120px, 1fr) 42px; align-items: center; gap: 8px; color: #b3b3b3; font-size: 11px; line-height: 14px; }
      #${SHELL_ID} .studify-offline-progress-track { height: 4px; border-radius: 999px; background: #5e5e5e; overflow: hidden; }
      #${SHELL_ID} .studify-offline-progress-fill { width: 15%; height: 100%; background: #fff; border-radius: 999px; }
      #${SHELL_ID} .studify-offline-player-right { display: inline-flex; align-items: center; justify-content: flex-end; gap: 0; color: #b3b3b3; min-width: 0; }
      #${SHELL_ID} .studify-offline-volume-bar { width: 96px; height: 4px; border-radius: 999px; background: #fff; }
      #${SHELL_ID} .studify-owned-shell-empty-player {
        display: flex;
        align-items: center;
        gap: 12px;
        color: #b3b3b3;
      }
      #${SHELL_ID} .studify-owned-shell-dot {
        width: 56px;
        height: 56px;
        border-radius: 4px;
        background: #282828;
        display: grid;
        place-items: center;
        color: #777;
        font-weight: 900;
      }
    `;
    (doc.head || doc.documentElement).appendChild(style);
  }

  function wireSeededBannerControls(shell) {
    if (!shell || shell.getAttribute("data-studify-banner-controls-wired") === "true") return;
    shell.setAttribute("data-studify-banner-controls-wired", "true");
    shell.addEventListener("click", function onSeededBannerControlClick(event) {
      const control = event.target && event.target.closest && event.target.closest("[data-studify-banner-control]");
      if (!control || !shell.contains(control)) return;
      event.preventDefault();
      event.stopPropagation();
      const name = String(control.getAttribute("data-studify-banner-control") || "");
      if (name === "playpause") {
        const selected = control.getAttribute("data-studify-selected") !== "true";
        control.setAttribute("data-studify-selected", selected ? "true" : "false");
        control.setAttribute("aria-label", selected ? "Pause" : "Play");
        const path = control.querySelector("path");
        if (path) path.setAttribute("d", selected ? control.getAttribute("data-studify-pause-path") : control.getAttribute("data-studify-play-path"));
        return;
      }
      if (name === "repeat") {
        const current = String(control.getAttribute("data-studify-repeat-state") || "off");
        const next = current === "off" ? "repeat" : current === "repeat" ? "repeat-one" : "off";
        control.setAttribute("data-studify-repeat-state", next);
        control.setAttribute("data-studify-selected", next === "off" ? "false" : "true");
        control.setAttribute("aria-label", next === "repeat-one" ? "Repeat one" : next === "repeat" ? "Repeat" : "Repeat off");
        const path = control.querySelector("path");
        if (path) path.setAttribute("d", next === "off" ? control.getAttribute("data-studify-repeat-off-path") : control.getAttribute("data-studify-repeat-path"));
        return;
      }
      if (name === "previous" || name === "next") {
        control.setAttribute("data-studify-pressed", "true");
        global.setTimeout(function clearPressed() {
          control.setAttribute("data-studify-pressed", "false");
        }, 180);
        return;
      }
      const selected = control.getAttribute("data-studify-selected") !== "true";
      control.setAttribute("data-studify-selected", selected ? "true" : "false");
      if (selected) control.setAttribute("data-active", "true");
      else control.removeAttribute("data-active");
    }, true);
  }

  function ensureShell() {
    let shell = doc.getElementById(SHELL_ID);
    if (shell) {
      wireSeededBannerControls(shell);
      return shell;
    }
    shell = doc.createElement("section");
    shell.id = SHELL_ID;
    shell.setAttribute("data-studify-owned-shell-reset", "true");
    shell.setAttribute("aria-label", "Studify offline owned shell");
    shell.innerHTML = `
      <nav data-studify-owned-region="left-library" aria-label="Studify offline library">
        <div class="studify-owned-shell-kicker">Studify Offline</div>
        <h2 class="studify-owned-shell-title">Library reset</h2>
        <p class="studify-owned-shell-text">Native Spotify playlists are hidden. Rebuild the offline library here from Studify cache.</p>
      </nav>
      <main data-studify-owned-region="center" aria-label="Studify offline center">
        <div class="studify-owned-shell-kicker">Offline mode</div>
        <h1 class="studify-owned-shell-title">Studify owns this screen</h1>
        <p class="studify-owned-shell-text">Discovery, playlist pages, rows, and actions will be rebuilt here without sharing control with Spotify DOM state.</p>
      </main>
      <aside data-studify-owned-region="right-panel" aria-label="Studify offline right panel">
        <div class="studify-owned-shell-kicker">Now playing</div>
        <h2 class="studify-owned-shell-title">Nothing selected</h2>
        <p class="studify-owned-shell-text">The right info panel is cleared until Studify playback selects a local track.</p>
      </aside>
      <footer data-studify-owned-region="bottom-player" aria-label="Studify offline bottom player">
        <div class="studify-offline-bottom-player-clone" data-studify-offline-bottom-player-clone="true" data-studify-seeded-title="summer depression" data-studify-seeded-artist="girl in red">
          <div class="studify-offline-now-playing-left">
            <div class="studify-offline-now-playing-art"><img src="https://i.scdn.co/image/ab67616d00001e02c7f529308da15788f256c60f" alt=""></div>
            <div class="studify-offline-now-playing-copy"><div class="studify-offline-now-playing-title" data-studify-seeded-banner-title="true">summer depression</div><div class="studify-offline-now-playing-artist" data-studify-seeded-banner-artist="true">girl in red</div></div>
            <span class="studify-offline-now-playing-check" aria-label="Downloaded">${bottomPlayerIcon(BOTTOM_PLAYER_ICONS.check)}</span>
          </div>
          <div class="studify-offline-player-center">
            <div class="studify-offline-player-controls">
              <button type="button" class="studify-offline-player-icon" data-studify-banner-control="shuffle" data-studify-selected="true" data-active="true" aria-label="Shuffle">${bottomPlayerIcon(BOTTOM_PLAYER_ICONS.shuffle)}</button>
              <button type="button" class="studify-offline-player-icon" data-studify-banner-control="previous" data-studify-selected="false" aria-label="Previous"><svg data-encore-id="icon" role="img" aria-hidden="true" class="e-91000-icon e-91000-baseline" viewBox="0 0 16 16"><path d="M3.3 1a.7.7 0 0 1 .7.7v5.15l9.95-5.744a.7.7 0 0 1 1.05.606v12.575a.7.7 0 0 1-1.05.607L4 9.149V14.3a.7.7 0 0 1-.7.7H1.7a.7.7 0 0 1-.7-.7V1.7a.7.7 0 0 1 .7-.7z"></path></svg></button>
              <button type="button" class="studify-offline-player-play" data-studify-banner-control="playpause" data-studify-selected="false" data-studify-play-path="M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288z" data-studify-pause-path="M2.7 1a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7zm8 0a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7z" aria-label="Play"><svg data-encore-id="icon" role="img" aria-hidden="true" class="e-91000-icon e-91000-baseline" viewBox="0 0 16 16"><path d="M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288z"></path></svg></button>
              <button type="button" class="studify-offline-player-icon" data-studify-banner-control="next" data-studify-selected="false" aria-label="Next"><svg data-encore-id="icon" role="img" aria-hidden="true" class="e-91000-icon e-91000-baseline" viewBox="0 0 16 16"><path d="M12.7 1a.7.7 0 0 0-.7.7v5.15L2.05 1.107A.7.7 0 0 0 1 1.712v12.575a.7.7 0 0 0 1.05.607L12 9.149V14.3a.7.7 0 0 0 .7.7h1.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7z"></path></svg></button>
              <button type="button" class="studify-offline-player-icon" data-studify-banner-control="repeat" data-studify-selected="false" data-studify-repeat-state="off" data-studify-repeat-path="M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5A3.75 3.75 0 0 1 16 4.75v5a3.75 3.75 0 0 1-3.75 3.75H9.81l1.018 1.018a.75.75 0 1 1-1.06 1.06L6.939 12.75l2.829-2.828a.75.75 0 1 1 1.06 1.06L9.811 12h2.439a2.25 2.25 0 0 0 2.25-2.25v-5a2.25 2.25 0 0 0-2.25-2.25h-8.5A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75z" data-studify-repeat-off-path="M0 4.75A3.75 3.75 0 0 1 3.75 1h.75v1.5h-.75A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75zM12.25 2.5a2.25 2.25 0 0 1 2.25 2.25v5A2.25 2.25 0 0 1 12.25 12H9.81l1.018-1.018a.75.75 0 0 0-1.06-1.06L6.939 12.75l2.829 2.828a.75.75 0 1 0 1.06-1.06L9.811 13.5h2.439A3.75 3.75 0 0 0 16 9.75v-5A3.75 3.75 0 0 0 12.25 1h-.75v1.5z" aria-label="Repeat"><svg data-encore-id="icon" role="img" aria-hidden="true" class="e-91000-icon e-91000-baseline" viewBox="0 0 16 16"><path d="M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5A3.75 3.75 0 0 1 16 4.75v5a3.75 3.75 0 0 1-3.75 3.75H9.81l1.018 1.018a.75.75 0 1 1-1.06 1.06L6.939 12.75l2.829-2.828a.75.75 0 1 1 1.06 1.06L9.811 12h2.439a2.25 2.25 0 0 0 2.25-2.25v-5a2.25 2.25 0 0 0-2.25-2.25h-8.5A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75z"></path></svg></button>
            </div>
            <div class="studify-offline-player-progress"><span>0:23</span><div class="studify-offline-progress-track"><div class="studify-offline-progress-fill"></div></div><span>2:32</span></div>
          </div>
          <div class="studify-offline-player-right">
            <button type="button" class="studify-offline-player-icon" data-studify-banner-control="now-playing-view" data-studify-selected="true" data-active="true" aria-label="Now playing view">${bottomPlayerIcon(BOTTOM_PLAYER_ICONS.nowPlayingView)}</button>
            <button type="button" class="studify-offline-player-icon" data-studify-banner-control="lyrics" data-studify-selected="false" aria-label="Lyrics"><svg data-encore-id="icon" role="img" aria-hidden="true" class="e-91000-icon e-91000-baseline" viewBox="0 0 16 16"><path d="M13.426 2.574a2.831 2.831 0 0 0-4.797 1.55l3.247 3.247a2.831 2.831 0 0 0 1.55-4.797M10.5 8.118l-2.619-2.62L4.74 9.075 2.065 12.12a1.287 1.287 0 0 0 1.816 1.816l3.06-2.688 3.56-3.129zM7.12 4.094a4.331 4.331 0 1 1 4.786 4.786l-3.974 3.493-3.06 2.689a2.787 2.787 0 0 1-3.933-3.933l2.676-3.045z"></path></svg></button>
            <button type="button" class="studify-offline-player-icon" data-studify-banner-control="queue" data-studify-selected="false" aria-label="Queue"><svg data-encore-id="icon" role="img" aria-hidden="true" class="e-91000-icon e-91000-baseline" viewBox="0 0 16 16"><path d="M15 15H1v-1.5h14zm0-4.5H1V9h14zm-14-7A2.5 2.5 0 0 1 3.5 1h9a2.5 2.5 0 0 1 0 5h-9A2.5 2.5 0 0 1 1 3.5m2.5-1a1 1 0 0 0 0 2h9a1 1 0 1 0 0-2z"></path></svg></button>
            <button type="button" class="studify-offline-player-icon" data-studify-banner-control="devices" data-studify-selected="false" aria-label="Devices">${bottomPlayerIcon(BOTTOM_PLAYER_ICONS.devices)}</button>
            <button type="button" class="studify-offline-player-icon" data-studify-banner-control="volume" data-studify-selected="false" aria-label="Volume">${bottomPlayerIcon(BOTTOM_PLAYER_ICONS.volume)}</button><span class="studify-offline-volume-bar"></span>
            <button type="button" class="studify-offline-player-icon" data-studify-banner-control="miniplayer" data-studify-selected="false" aria-label="Mini player">${bottomPlayerIcon(BOTTOM_PLAYER_ICONS.miniplayer)}</button>
            <button type="button" class="studify-offline-player-icon" data-studify-banner-control="fullscreen" data-studify-selected="false" aria-label="Full screen"><svg data-encore-id="icon" role="img" aria-hidden="true" class="e-91000-icon e-91000-baseline" viewBox="0 0 16 16"><path d="M0.25 3C0.25 2.0335 1.0335 1.25 2 1.25H5.375V2.75H2C1.86193 2.75 1.75 2.86193 1.75 3V5.42857H0.25V3ZM14 2.75H10.625V1.25H14C14.9665 1.25 15.75 2.0335 15.75 3V5.42857H14.25V3C14.25 2.86193 14.1381 2.75 14 2.75ZM1.75 10.5714V13C1.75 13.1381 1.86193 13.25 2 13.25H5.375V14.75H2C1.0335 14.75 0.25 13.9665 0.25 13V10.5714H1.75ZM14.25 13V10.5714H15.75V13C15.75 13.9665 14.9665 14.75 14 14.75H10.625V13.25H14C14.1381 13.25 14.25 13.1381 14.25 13Z"></path></svg></button>
          </div>
        </div>
      </footer>
    `;
    doc.body.appendChild(shell);
    wireSeededBannerControls(shell);
    return shell;
  }

  function modeValue() {
    try {
      if (global.__studifyModeStore && typeof global.__studifyModeStore.get === "function") return global.__studifyModeStore.get();
    } catch (_) {}
    return "online";
  }

  function apply() {
    ensureStyle();
    const offline = modeValue() === "offline";
    const shell = ensureShell();
    if (offline && global.__studifyBridge && typeof global.__studifyBridge.ensureButton === "function") {
      try { global.__studifyBridge.ensureButton(); } catch (_) {}
    }
    doc.documentElement.classList.toggle(ACTIVE_CLASS, offline);
    shell.setAttribute("data-studify-owned-shell-active", offline ? "true" : "false");
    shell.hidden = !offline;
  }

  function start() {
    apply();
    if (global.__studifyModeStore && typeof global.__studifyModeStore.subscribe === "function") {
      try { global.__studifyModeStore.subscribe(apply); } catch (_) {}
    }
    global.setInterval(apply, 250);
  }

  global.__studifyOfflineOwnedShellReset = {
    version: "1.0.0",
    apply,
    isActive: function isActive() {
      return doc.documentElement.classList.contains(ACTIVE_CLASS);
    }
  };

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})(window);
