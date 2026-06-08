(function installStudifyOfflineShell(global) {
  if (!global || global.__studifyOfflineShell && global.__studifyOfflineShell.version === "1.3.3") {
    return;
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
  let lastNativeMediaBoundaryActionAt = 0;
  let mediaSessionBoundaryInstalled = false;
  const mediaSessionNativeHandlers = {};
  let nativeTitleLeakMonitorInstalled = false;
  let lastNativeTitleLeakHandledAt = 0;
  let lastNativeTitleLeakSignature = "";
  let nativePlaybackBridgeLastAction = "";
  let lastBottomPlayerKeyboardFocusAt = 0;
  let lastBottomPlayerKeyboardFocusReason = "";
  let offlineEntryReconcile = {
    modeEnteredAt: 0,
    nativeTitle: "",
    nativeArtist: "",
    matched: false,
    matchedTrackKey: "",
    cleared: false
  };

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
      renderHomeOverlay();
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

  function ensureStyle() {
    if (document.getElementById("studify-offline-shell-style")) return;
    const style = document.createElement("style");
    style.id = "studify-offline-shell-style";
    style.textContent = [
      "#studify-offline-root{position:fixed;inset:0;z-index:2147483500;background:#101010;color:#fff;font-family:Segoe UI,Arial,sans-serif;overflow:auto;}",
      "#studify-offline-root[data-studify-shell-surface='home']{position:relative;inset:auto;z-index:auto;min-height:100%;background:transparent;overflow:visible;}",
      "#studify-offline-root[data-studify-shell-surface='playlist']{position:relative;inset:auto;z-index:auto;min-height:100%;background:#121212;overflow:visible;font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif);}",
      "#studify-offline-root[hidden]{display:none!important;}",
      "#studify-offline-root *{box-sizing:border-box;}",
      "[data-studify-hidden-by-offline-home='true']{display:none!important;}",
      "[data-studify-offline-playlist='true']{position:relative;}",
      "[data-studify-offline-playlist='true']::after{content:'';position:absolute;right:10px;top:50%;width:7px;height:7px;border-radius:50%;background:#1ed760;transform:translateY(-50%);box-shadow:0 0 0 2px rgba(30,215,96,.18);}",
      ".studify-shell{min-height:100%;padding:36px;background:radial-gradient(circle at top left,rgba(30,215,96,.18),transparent 34%),#101010;}",
      ".studify-shell-topbar{position:absolute;right:24px;top:16px;display:flex;align-items:center;justify-content:flex-end;min-height:36px;z-index:2147483600;}",
      ".studify-shell h1{margin:0 0 8px;font-size:34px;letter-spacing:-.03em;}",
      ".studify-shell p{margin:0 0 24px;color:#b3b3b3;}",
      ".studify-offline-home{min-height:100%;display:flex;align-items:center;justify-content:center;background:#121212;color:#fff;font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif);padding:48px;text-align:center;}",
      ".studify-offline-home-card{max-width:620px;}",
      ".studify-offline-home-kicker{font-size:13px;font-weight:800;color:#1ed760;text-transform:uppercase;letter-spacing:.08em;margin-bottom:18px;}",
      ".studify-offline-home h1{font-size:72px;line-height:.95;margin:0 0 18px;font-weight:900;letter-spacing:0;}",
      ".studify-offline-home p{font-size:18px;line-height:1.45;color:#b3b3b3;margin:0;}",
      ".studify-track{display:grid;grid-template-columns:44px 1fr 110px;gap:14px;align-items:center;min-height:54px;border-radius:10px;padding:8px 12px;color:#fff;background:rgba(255,255,255,.035);margin-bottom:8px;}",
      ".studify-track button{width:34px;height:34px;border:0;border-radius:50%;background:#1ed760;color:#000;font-weight:900;cursor:pointer;}",
      ".studify-track button[disabled]{background:#535353;color:#b3b3b3;cursor:not-allowed;}",
      ".studify-track[data-studify-track-available='false']{opacity:.58;}",
      ".studify-track-title{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
      ".studify-track-meta{font-size:12px;color:#b3b3b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
      ".studify-track-state{font-size:12px;color:#1ed760;text-align:right;}",
      ".studify-track[data-studify-track-available='false'] .studify-track-state{color:#b3b3b3;}",
      ".studify-player{position:sticky;bottom:0;margin-top:28px;padding:16px;border-radius:16px;background:rgba(0,0,0,.72);display:flex;align-items:center;gap:12px;backdrop-filter:blur(12px);}",
      ".studify-player button{border:0;border-radius:999px;padding:9px 13px;background:#fff;color:#000;font-weight:800;cursor:pointer;}",
      ".studify-player [data-studify-now-playing]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#fff;}",
      ".studify-playlist-page{position:relative;display:block;min-height:100%;background:#121212;color:#fff;font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif);}",
      ".studify-playlist-hero{min-height:336px;background:linear-gradient(180deg,#061564 0%,#070b35 100%);display:flex;align-items:flex-end;gap:24px;padding:80px 24px 24px;}",
      ".studify-playlist-cover{width:232px;height:232px;min-width:232px;background:#282828;display:flex;align-items:center;justify-content:center;color:#b3b3b3;font-size:52px;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,.45);overflow:hidden;}",
      ".studify-playlist-cover img{width:100%;height:100%;object-fit:cover;display:block;}",
      ".studify-playlist-heading{min-width:0;padding-bottom:4px;}",
      ".studify-playlist-type{font-size:13px;font-weight:700;margin-bottom:8px;}",
      ".studify-playlist-title{font-size:96px;line-height:1;margin:0 0 18px;font-weight:900;letter-spacing:0;overflow-wrap:anywhere;}",
      ".studify-playlist-meta{font-size:14px;color:#fff;font-weight:700;}",
      ".studify-playlist-body{padding:24px 24px 40px;background:linear-gradient(180deg,rgba(8,10,38,.72) 0%,#121212 190px);}",
      ".studify-playlist-actionbar{display:flex;align-items:center;min-height:56px;margin-bottom:20px;}",
      ".studify-playlist-actionbar-row{display:flex;align-items:center;justify-content:space-between;gap:24px;width:100%;min-height:56px;}",
      ".studify-playlist-actionbar-left{display:flex;align-items:center;gap:24px;min-width:0;}",
      ".studify-playlist-actionbar-right{display:flex;align-items:center;gap:8px;margin-left:auto;color:#b3b3b3;}",
      ".studify-playlist-actionbar-search{display:inline-flex;align-items:center;}",
      ".studify-playlist-expand{width:32px;height:32px;border:0;background:transparent;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;border-radius:50%;}",
      ".studify-playlist-expand:hover{color:#fff;background:rgba(255,255,255,.08);}",
      ".studify-playlist-expand svg{width:16px;height:16px;fill:currentColor;display:block;}",
      ".studify-playlist-play{width:56px;height:56px;border-radius:50%;border:0;background:#1ed760;color:#000;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;box-shadow:0 8px 24px rgba(0,0,0,.28);transform:scale(1);transition:transform 80ms ease;}",
      ".studify-playlist-play:hover{transform:scale(1.04);background:#1fdf64;}",
      ".studify-playlist-play[disabled]{background:#535353;cursor:not-allowed;opacity:.55;box-shadow:none;transform:none;}",
      ".studify-playlist-play svg{width:24px;height:24px;fill:currentColor;display:block;}",
      ".studify-playlist-download{width:32px;height:32px;border:0;background:transparent;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;border-radius:50%;color:#b3b3b3;}",
      ".studify-playlist-download:hover{background:rgba(255,255,255,.08);color:#fff;}",
      ".studify-playlist-download[aria-pressed='true']{background:rgba(30,215,96,.12);color:#1ed760;}",
      ".studify-playlist-download svg{width:32px;height:32px;display:block;fill:currentColor;}",
      ".studify-playlist-download .studify-download-icon-filled{display:none;}",
      ".studify-playlist-download[aria-pressed='true'] .studify-download-icon-outline{display:none;}",
      ".studify-playlist-download[aria-pressed='true'] .studify-download-icon-filled{display:inline-block;}",
      ".studify-playlist-shuffle{width:32px;height:32px;border:0;background:transparent;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;border-radius:50%;}",
      ".studify-playlist-shuffle:hover{color:#fff;background:rgba(255,255,255,.08);transform:scale(1.04);}",
      ".studify-playlist-shuffle[data-active='true']{color:#1ed760;}",
      ".studify-playlist-shuffle svg{width:32px;height:32px;fill:currentColor;display:block;}",
      ".studify-playlist-combobox{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 8px 0 12px;border:0;background:transparent;color:#b3b3b3;font-size:14px;font-weight:700;cursor:pointer;border-radius:4px;white-space:nowrap;}",
      ".studify-playlist-combobox:hover{color:#fff;background:rgba(255,255,255,.08);}",
      ".studify-playlist-combobox-label{line-height:1;}",
      ".studify-playlist-combobox-chevron{width:16px;height:16px;fill:currentColor;display:block;}",
      ".studify-playlist-more{width:32px;height:32px;border:0;background:transparent;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;border-radius:50%;}",
      ".studify-playlist-more:hover{color:#fff;background:rgba(255,255,255,.08);}",
      ".studify-playlist-more svg{width:32px;height:32px;fill:currentColor;display:block;}",
      ".studify-track-header,.studify-seeded-row{display:grid;grid-template-columns:16px minmax(300px,1fr) minmax(160px,202px) minmax(120px,150px) 149px;gap:16px;align-items:center;}",
      ".studify-track-header{height:36px;padding:0 16px;border-bottom:1px solid rgba(255,255,255,.12);color:#b3b3b3;font-size:14px;font-weight:400;line-height:16px;}",
      ".studify-track-duration-head{display:flex;align-items:center;justify-content:flex-end;}",
      ".studify-track-duration-head svg{width:16px;height:16px;display:block;fill:currentColor;}",
      ".studify-seeded-row{height:56px;min-height:56px;padding:0 16px;border-radius:4px;color:#fff;cursor:pointer;}",
      ".studify-seeded-row:hover{background:rgba(255,255,255,.1);}",
      ".studify-seeded-row[data-studify-hovered='true']{background:rgba(255,255,255,.1);}",
      ".studify-seeded-row[data-studify-selected='true'] .studify-row-title{color:#1ed760;}",
      ".studify-seeded-row[data-studify-track-playable='false']{color:#727272;opacity:.58;cursor:not-allowed;}",
      ".studify-seeded-row[data-studify-track-playable='false'][data-studify-hovered='true']{background:transparent;}",
      ".studify-seeded-row[data-studify-track-playable='false'] .studify-row-title,.studify-seeded-row[data-studify-track-playable='false'] .studify-row-artists,.studify-seeded-row[data-studify-track-playable='false'] .studify-row-album,.studify-seeded-row[data-studify-track-playable='false'] .studify-row-date,.studify-seeded-row[data-studify-track-playable='false'] .studify-row-duration{color:#727272;}",
      ".studify-row-index{color:#b3b3b3;text-align:center;font-size:14px;display:flex;align-items:center;justify-content:center;min-width:0;}",
      ".studify-row-number{display:inline-flex;align-items:center;justify-content:center;min-width:18px;}",
      ".studify-row-play-affordance{display:none;align-items:center;justify-content:center;width:18px;height:18px;border:0;background:transparent;color:#fff;padding:0;cursor:pointer;}",
      ".studify-row-play-affordance svg{width:16px;height:16px;fill:currentColor;display:block;}",
      ".studify-row-play-affordance .studify-row-play-icon{display:block;}",
      ".studify-row-play-affordance .studify-row-pause-icon{display:none;}",
      ".studify-seeded-row[data-studify-hovered='true'][data-studify-track-playable='true'] .studify-row-number{display:none;}",
      ".studify-seeded-row[data-studify-hovered='true'][data-studify-track-playable='true'] .studify-row-play-affordance{display:inline-flex;}",
      ".studify-equalizer{display:none;width:14px;height:14px;align-items:end;justify-content:center;gap:2px;color:#1ed760;}",
      ".studify-equalizer span{width:3px;border-radius:2px;background:#1ed760;animation:studify-eq .72s infinite ease-in-out;}",
      ".studify-equalizer span:nth-child(1){height:6px;animation-delay:-.24s;}",
      ".studify-equalizer span:nth-child(2){height:12px;animation-delay:-.12s;}",
      ".studify-equalizer span:nth-child(3){height:8px;animation-delay:0s;}",
      ".studify-seeded-row[data-studify-playing-visual='true'] .studify-row-number,.studify-seeded-row[data-studify-playing-visual='true'] .studify-row-play-affordance{display:none;}",
      ".studify-seeded-row[data-studify-playing-visual='true'] .studify-equalizer{display:inline-flex;}",
      ".studify-seeded-row[data-studify-playing-visual='true'][data-studify-hovered='true'] .studify-equalizer{display:none;}",
      ".studify-seeded-row[data-studify-playing-visual='true'][data-studify-hovered='true'][data-studify-track-playable='true'] .studify-row-play-affordance{display:inline-flex;}",
      ".studify-seeded-row[data-studify-playing-visual='true'][data-studify-hovered='true'][data-studify-track-playable='true'] .studify-equalizer{display:none!important;}",
      ".studify-seeded-row[data-studify-playing-visual='true'][data-studify-hovered='true'] .studify-row-play-affordance .studify-row-play-icon{display:none;}",
      ".studify-seeded-row[data-studify-playing-visual='true'][data-studify-hovered='true'] .studify-row-play-affordance .studify-row-pause-icon{display:block;}",
      "@keyframes studify-eq{0%,100%{transform:scaleY(.45)}50%{transform:scaleY(1)}}",
      ".studify-title-cell{display:grid;grid-template-columns:40px minmax(0,1fr);gap:12px;align-items:center;min-width:0;}",
      ".studify-row-art{width:40px;height:40px;border-radius:4px;background:#282828;display:flex;align-items:center;justify-content:center;color:#b3b3b3;font-size:16px;font-weight:800;overflow:hidden;}",
      ".studify-row-art img{width:40px;height:40px;object-fit:cover;display:block;}",
      ".studify-row-title{font-size:16px;line-height:20px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
      ".studify-row-artists{font-size:14px;line-height:18px;color:#b3b3b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:4px;min-width:0;}",
      ".studify-row-artists-text{min-width:0;overflow:hidden;text-overflow:ellipsis;}",
      ".studify-row-album,.studify-row-date,.studify-row-duration{font-size:14px;line-height:18px;color:#b3b3b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
      ".studify-row-date{text-align:left;}",
      ".studify-row-duration{text-align:right;}",
      ".studify-row-download{display:flex;align-items:center;justify-content:center;}",
      "[data-studify-offline-download-icon='true']{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;color:#1ed760;flex:0 0 auto;}",
      "[data-studify-offline-download-icon='true'] svg{width:14px;height:14px;display:block;fill:currentColor;}",
      "[data-studify-bottom-player-injection='true']{width:100%;height:100%;min-height:72px;display:grid;grid-template-columns:minmax(300px,30%) minmax(420px,1fr) minmax(300px,30%);align-items:center;gap:16px;min-width:0;color:#fff;font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif);padding:0 8px;background:#000;position:relative;z-index:9999;pointer-events:auto!important;}",
      "[data-studify-bottom-player-injection='true'] *{box-sizing:border-box;pointer-events:auto;}",
      ".studify-bottom-now-playing{display:grid;grid-template-columns:56px minmax(0,max-content) 20px;align-items:center;gap:12px;min-width:0;justify-self:start;}",
      "[data-studify-bottom-player-art='true']{width:56px;height:56px;border-radius:4px;background:#282828;overflow:hidden;display:flex;align-items:center;justify-content:center;color:#b3b3b3;font-weight:800;}",
      "[data-studify-bottom-player-art='true'] img{width:100%;height:100%;object-fit:cover;display:block;}",
      ".studify-bottom-copy{min-width:0;}",
      "[data-studify-bottom-player-title='true']{font-size:14px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:18px;max-width:260px;}",
      "[data-studify-bottom-player-artist='true']{font-size:12px;color:#b3b3b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:16px;max-width:260px;}",
      ".studify-bottom-center{display:grid;grid-template-rows:32px 18px;align-items:center;justify-items:center;gap:8px;min-width:0;}",
      "[data-studify-bottom-player-controls='true']{display:inline-flex;align-items:center;justify-content:center;gap:16px;height:32px;}",
      ".studify-bottom-button{width:32px;height:32px;border:0;border-radius:50%;background:transparent;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:pointer;position:relative;}",
      ".studify-bottom-button:hover{color:#fff;transform:scale(1.04);}",
      ".studify-bottom-button svg{width:16px;height:16px;fill:currentColor;display:block;}",
      ".studify-bottom-button svg,.studify-bottom-button path,.studify-bottom-play svg,.studify-bottom-play path,.studify-bottom-right svg,.studify-bottom-right path{pointer-events:none;}",
      ".studify-bottom-button[data-studify-selected='true'],.studify-bottom-button[data-active='true']{color:#1ed760;}",
      ".studify-bottom-button[data-studify-selected='true']::after,.studify-bottom-button[data-active='true']::after{content:'';position:absolute;left:50%;bottom:-8px;width:4px;height:4px;border-radius:999px;background:#1ed760;transform:translateX(-50%);}",
      ".studify-bottom-button[data-studify-disabled='true']{color:#727272;cursor:default;opacity:.75;transform:none;}",
      ".studify-bottom-button[data-studify-disabled='true']::after{display:none;}",

      ".studify-bottom-play{width:32px;height:32px;border:0;border-radius:50%;background:#fff;color:#000;display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:pointer;}",
      ".studify-bottom-play:hover{transform:scale(1.04);}",
      ".studify-bottom-play svg{width:16px;height:16px;fill:currentColor;display:block;}",
      ".studify-bottom-progress{width:min(700px,100%);display:grid;grid-template-columns:42px minmax(120px,1fr) 42px;align-items:center;gap:8px;color:#b3b3b3;font-size:11px;line-height:14px;}",
      ".studify-bottom-progress span:first-child{text-align:right;}",
      ".studify-bottom-progress span:last-child{text-align:left;}",
      ".studify-bottom-slider{height:12px;border-radius:999px;background:transparent;overflow:visible;position:relative;cursor:pointer;display:block;}",
      ".studify-bottom-slider::before{content:'';position:absolute;left:0;right:0;top:4px;height:4px;border-radius:999px;background:#5e5e5e;}",
      ".studify-bottom-slider-fill{position:absolute;left:0;top:4px;height:4px;width:0%;border-radius:999px;background:#fff;}",
      ".studify-bottom-slider-thumb{position:absolute;left:0%;top:6px;width:12px;height:12px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transform:translate(-50%,-50%);opacity:0;}",
      ".studify-bottom-slider:hover .studify-bottom-slider-fill,.studify-bottom-slider[data-studify-dragging='true'] .studify-bottom-slider-fill{background:#1ed760;}",
      ".studify-bottom-slider:hover .studify-bottom-slider-thumb,.studify-bottom-slider[data-studify-dragging='true'] .studify-bottom-slider-thumb{opacity:1;}",
      ".studify-bottom-progress-track{min-width:120px;}",
      ".studify-bottom-right{display:inline-flex;align-items:center;justify-content:flex-end;gap:0;color:#b3b3b3;min-width:0;position:relative;z-index:2;}",
      ".studify-bottom-right [data-studify-bottom-control='volume']{width:32px;height:32px;}",
      ".studify-bottom-volume-track{width:96px;}",
      "[data-studify-bottom-player-check='true']{width:16px;height:16px;border:0;border-radius:50%;background:transparent;color:#1ed760;display:inline-flex;align-items:center;justify-content:center;padding:0;justify-self:start;}",
      "[data-studify-bottom-player-check='true'] svg{width:16px;height:16px;fill:currentColor;display:block;}",
      "[data-studify-right-panel-injection='true']{display:block;color:#fff;font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif);padding:16px;min-width:0;}",
      "[data-studify-right-panel-cover='true']{width:100%;aspect-ratio:1/1;border-radius:8px;background:#282828;overflow:hidden;display:flex;align-items:center;justify-content:center;color:#b3b3b3;font-weight:800;margin-bottom:16px;}",
      "[data-studify-right-panel-cover='true'] img{width:100%;height:100%;object-fit:cover;display:block;}",
      "[data-studify-right-panel-title='true']{font-size:24px;line-height:1.15;font-weight:800;color:#fff;margin-bottom:6px;overflow-wrap:anywhere;}",
      "[data-studify-right-panel-artist='true']{font-size:15px;line-height:1.35;color:#b3b3b3;margin-bottom:18px;overflow-wrap:anywhere;}",
      "[data-studify-right-panel-card='true']{border-radius:12px;background:rgba(255,255,255,.06);padding:14px;color:#b3b3b3;font-size:13px;line-height:1.4;}",
      "[data-studify-right-panel-status='true']{display:inline-flex;align-items:center;gap:8px;color:#1ed760;font-weight:700;margin-top:10px;}",
      ".studify-empty-playlist{padding:30px 18px 56px;color:#b3b3b3;font-size:14px;line-height:1.45;max-width:680px;overflow-wrap:anywhere;}",
      ".studify-empty-playlist-title{font-weight:700;color:#fff;margin-bottom:6px;}",
      "@media(max-width:900px){.studify-playlist-hero{min-height:240px;padding:48px 18px 18px;gap:18px}.studify-playlist-cover{width:152px;height:152px;min-width:152px}.studify-playlist-title{font-size:54px}.studify-track-header,.studify-seeded-row{grid-template-columns:16px minmax(180px,1fr) minmax(100px,.7fr) 64px}.studify-row-album{display:none}}"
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
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-track-row]"), function updateSelection(row) {
      const rowKey = String(row.getAttribute("data-studify-track-key") || "");
      row.setAttribute("data-studify-selected", selectedTrackKey && rowKey === selectedTrackKey ? "true" : "false");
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

  function findBottomPlayerKeyboardTrap() {
    const traps = Array.prototype.slice.call(document.querySelectorAll("[data-studify-bottom-player-injection='true'] [data-studify-keyboard-trap='true']"));
    for (let index = 0; index < traps.length; index += 1) {
      const trap = traps[index];
      if (trap && isVisibleElement(trap)) return trap;
    }
    return null;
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
    if (!control) return false;
    if (event) {
      event.__studifyBottomPlayerActionSource = "spacebar-banner";
    }
    return activateBottomPlayerControl(control, event);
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
    if (!offlineModeActive() || nativeMediaBoundarySuppressed || isStudifyOwnedMediaElement(node)) return false;
    if (!selectedPlaybackKey() && currentIndex < 0) return false;
    const now = Date.now();
    if (now - lastNativeMediaBoundaryActionAt < 300) {
      neutralizeNativeMediaElement(node);
      return true;
    }
    lastNativeMediaBoundaryActionAt = now;
    neutralizeNativeMediaElement(node);
    if (routeSpaceToBottomPlayerPlayPause(syntheticSpacebarBannerEvent())) {
      return true;
    }
    toggleOfflinePlaybackFromNativeControl();
    return true;
  }

  function installNativeMediaBoundary() {
    if (nativeMediaBoundaryInstalled) return;
    nativeMediaBoundaryInstalled = true;
    const mediaProto = global.HTMLMediaElement && global.HTMLMediaElement.prototype;
    if (mediaProto && typeof mediaProto.play === "function" && mediaProto.__studifyOfflinePlayPatched !== true) {
      const nativePlay = mediaProto.play;
      const nativePause = typeof mediaProto.pause === "function" ? mediaProto.pause : null;
      mediaProto.play = function studifyOfflinePlayBoundary() {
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

  function routeMediaSessionActionToStudify(action) {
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
    pauseNativeSpotifyPlaybackForOfflineEntry();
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
    function onOfflineSpaceKeyDown(event) {
      if (!offlineModeActive()) return;
      if (event.__studifyOfflineSpaceHandled === true) return;
      const key = String(event.key || "");
      const code = String(event.code || "");
      const isSpace = key === " " || key === "Spacebar" || code === "Space";
      if (!isSpace) return;
      const target = event.target;
      if (isEditableElement(target)) return;
      event.__studifyOfflineSpaceHandled = true;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      if (!event.repeat) {
        if (!routeSpaceToBottomPlayerPlayPause(event)) {
          toggleOfflinePlaybackFromNativeControl();
        }
      }
    }
    function onOfflineSpaceKeyUp(event) {
      if (!offlineModeActive()) return;
      const key = String(event.key || "");
      const code = String(event.code || "");
      const isSpace = key === " " || key === "Spacebar" || code === "Space";
      if (!isSpace) return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    }
    document.addEventListener("click", function onNativePlayerControlClick(event) {
      if (!offlineModeActive()) return;
      const target = event.target && event.target.closest ? event.target.closest("button,[role='button']") : null;
      if (!target) return;
      const testId = String(target.getAttribute("data-testid") || "").toLowerCase();
      const aria = String(target.getAttribute("aria-label") || target.getAttribute("title") || "").toLowerCase();
      if (nativePlayerControlBridgeSuppressed) return;
      const isNext = testId.indexOf("skip-forward") >= 0 || aria === "next";
      const isPrevious = testId.indexOf("skip-back") >= 0 || aria === "previous";
      const isPlayPause = testId.indexOf("playpause") >= 0 || aria === "play" || aria === "pause";
      if (!isNext && !isPrevious && !isPlayPause) return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      if (isPlayPause) {
        toggleOfflinePlaybackFromNativeControl();
        return;
      }
      movePlayback(isPrevious ? "previous" : "next");
    }, true);
    global.addEventListener("keydown", onOfflineSpaceKeyDown, true);
    global.addEventListener("keyup", onOfflineSpaceKeyUp, true);
    document.addEventListener("keydown", onOfflineSpaceKeyDown, true);
    document.addEventListener("keyup", onOfflineSpaceKeyUp, true);
  }

  function pauseNativeSpotifyPlaybackForOfflineEntry() {
    const buttons = Array.prototype.slice.call(document.querySelectorAll("button,[role='button']")).filter(function isNativePauseButton(button) {
      if (!button || button.closest && button.closest("#studify-offline-root,[data-studify-owned='true'],[data-studify-bottom-player-injection='true']")) return false;
      const testId = String(button.getAttribute("data-testid") || "").toLowerCase();
      const label = String(button.getAttribute("aria-label") || button.getAttribute("title") || "").toLowerCase();
      return label === "pause" || testId.indexOf("playpause") >= 0 && label.indexOf("pause") >= 0;
    });
    if (!buttons.length) return false;
    nativePlayerControlBridgeSuppressed = true;
    nativeMediaBoundarySuppressed = true;
    try {
      buttons.forEach(function clickPause(button) {
        try { button.click(); } catch (_) {}
      });
      nativePlaybackBridgeLastAction = "native-pause-on-offline-entry";
      return true;
    } catch (error) {
      return false;
    } finally {
      setTimeout(function unsuppressNativeBridge() {
        nativePlayerControlBridgeSuppressed = false;
        nativeMediaBoundarySuppressed = false;
      }, 0);
    }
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
          renderBottomPlayerInjection(track);
          renderRightInfoPanelInjection(track);
          syncRenderedTrackSelection();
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
      isPlaying: Boolean(snapshot.isPlaying),
      repeatMode: snapshot.repeatMode || "off",
      shuffleEnabled: Boolean(snapshot.shuffleEnabled),
      shuffleMode: snapshot.shuffleMode || (snapshot.shuffleEnabled ? "shuffle" : "off"),
      lastAction: snapshot.lastAction || "",
      nativeBridgeLastAction: nativePlaybackBridgeLastAction || "",
      bottomPlayerKeyboardFocusAt: Number(lastBottomPlayerKeyboardFocusAt || 0),
      bottomPlayerKeyboardFocusReason: lastBottomPlayerKeyboardFocusReason || "",
      bottomPlayerKeyboardFocused: Boolean(document.activeElement && document.activeElement.getAttribute && (document.activeElement.getAttribute("data-studify-keyboard-trap") === "true" || document.activeElement.getAttribute("data-studify-bottom-control") === "playpause")),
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

  function bottomButton(name, label, path, extraAttrs) {
    return '<button type="button" class="studify-bottom-button" data-studify-bottom-control="' + escapeHtml(name) + '" data-studify-banner-control="' + escapeHtml(name) + '" aria-label="' + escapeHtml(label) + '"' + (extraAttrs || "") + '>' + bottomPlayerIcon(path) + '</button>';
  }

  function disabledBottomButton(name, label, path) {
    return bottomButton(name, label, path, ' data-studify-disabled="true" aria-disabled="true" tabindex="-1"');
  }

  function renderBottomPlayerMarkup(track) {
    const snapshot = currentBottomPlayerSnapshot();
    const image = track && (track.imageUrl || (track.imageCandidates && track.imageCandidates[0])) || "";
    const playable = !!(track && track.localDownloadAvailable && track.localDownloadUrl);
    const isPlaying = Boolean(snapshot && snapshot.isPlaying && track);
    const repeatMode = String(snapshot && snapshot.repeatMode || "off");
    const shuffleEnabled = Boolean(snapshot && snapshot.shuffleEnabled);
    const shuffleMode = String(snapshot && snapshot.shuffleMode || (shuffleEnabled ? "shuffle" : "off"));
    const shuffleIcon = shuffleMode === "smart" ? BOTTOM_PLAYER_ICONS.smartShuffle : BOTTOM_PLAYER_ICONS.shuffle;
    const durationText = track && track.duration || "";
    const durationMs = Number(snapshot && snapshot.durationMs || 0) || parseDurationMs(durationText);
    const currentMs = Number(snapshot && snapshot.audioCurrentTimeMs || snapshot && snapshot.positionMs || 0);
    const progress = durationMs > 0 ? Math.max(0, Math.min(100, currentMs / durationMs * 100)) : 0;
    const audioNode = currentBottomPlayerAudio();
    const muted = Boolean(audioNode && audioNode.muted);
    const volume = audioNode ? Math.max(0, Math.min(1, Number(audioNode.volume == null ? 1 : audioNode.volume))) : 1;
    const title = track ? track.title || "" : "";
    const artist = track ? track.artists || "" : "";
    const playLabel = isPlaying ? "Pause" : "Play";
    const repeatAttrs = repeatMode !== "off" ? ' data-studify-selected="true" data-active="true" data-studify-repeat-state="' + escapeHtml(repeatMode) + '"' : ' data-studify-selected="false" data-studify-repeat-state="off"';
    const shuffleAttrs = shuffleEnabled ? ' data-studify-selected="true" data-active="true" data-studify-shuffle-mode="' + escapeHtml(shuffleMode) + '"' : ' data-studify-selected="false" data-studify-shuffle-mode="off"';
    return [
      '<div class="studify-bottom-now-playing">',
      '<div data-studify-bottom-player-art="true">' + (image ? '<img src="' + escapeHtml(image) + '" alt="">' : '') + '</div>',
      '<div class="studify-bottom-copy">',
      '<div data-studify-bottom-player-title="true">' + escapeHtml(title) + '</div>',
      '<div data-studify-bottom-player-artist="true">' + escapeHtml(artist) + '</div>',
      '<span data-studify-now-playing-duration="true" hidden>' + escapeHtml(durationText || formatTimeMs(durationMs)) + '</span>',
      '</div>',
      playable ? '<span data-studify-bottom-player-check="true" aria-label="Downloaded">' + bottomPlayerIcon(BOTTOM_PLAYER_ICONS.check) + '</span>' : '<span data-studify-now-playing-status="true"></span>',
      '</div>',
      '<div class="studify-bottom-center">',
      '<input data-studify-keyboard-trap="true" aria-hidden="true" readonly tabindex="0" value="" style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:auto;">',
      '<div data-studify-bottom-player-controls="true">',
      bottomButton("shuffle", shuffleMode === "smart" ? "Smart Shuffle" : "Shuffle", shuffleIcon, shuffleAttrs),
      bottomButton("previous", "Previous", BOTTOM_PLAYER_ICONS.previous, ' data-studify-prev="true"'),
      '<button type="button" class="studify-bottom-play" data-studify-bottom-control="playpause" data-studify-banner-control="playpause" data-studify-toggle-play="true" data-studify-keyboard-focus="playpause" aria-label="' + playLabel + '">' + bottomPlayerIcon(isPlaying ? BOTTOM_PLAYER_ICONS.pause : BOTTOM_PLAYER_ICONS.play) + '</button>',
      bottomButton("next", "Next", BOTTOM_PLAYER_ICONS.next, ' data-studify-next="true"'),
      '<button type="button" class="studify-bottom-button" data-studify-bottom-control="repeat" data-studify-banner-control="repeat" aria-label="' + escapeHtml(repeatMode === "one" ? "Repeat one" : repeatMode === "all" ? "Repeat all" : "Repeat") + '"' + repeatAttrs + '>' + bottomPlayerIcon(repeatMode === "one" ? BOTTOM_PLAYER_ICONS.repeatOne : BOTTOM_PLAYER_ICONS.repeat) + '</button>',
      '</div>',
      '<div class="studify-bottom-progress" data-studify-bottom-progress="true">',
      '<span data-studify-bottom-progress-current="true">' + escapeHtml(formatTimeMs(currentMs)) + '</span>',
      '<div class="studify-bottom-slider studify-bottom-progress-track" data-studify-bottom-control="seek" data-studify-slider="progress" role="slider" aria-label="Seek" aria-valuemin="0" aria-valuemax="' + escapeHtml(String(durationMs || 0)) + '" aria-valuenow="' + escapeHtml(String(Math.round(currentMs))) + '"><div class="studify-bottom-slider-fill" style="width:' + progress.toFixed(2) + '%"></div><span class="studify-bottom-slider-thumb" style="left:' + progress.toFixed(2) + '%"></span></div>',
      '<span data-studify-bottom-progress-duration="true">' + escapeHtml(durationText || formatTimeMs(durationMs)) + '</span>',
      '</div>',
      '</div>',
      '<div class="studify-bottom-right" data-studify-bottom-right="true">',
      disabledBottomButton("now-playing-view", "Now playing view unavailable offline", BOTTOM_PLAYER_ICONS.nowPlayingView),
      disabledBottomButton("lyrics", "Lyrics unavailable offline", BOTTOM_PLAYER_ICONS.lyrics),
      disabledBottomButton("queue", "Queue unavailable offline", BOTTOM_PLAYER_ICONS.queue),
      disabledBottomButton("devices", "Connect to a device unavailable offline", BOTTOM_PLAYER_ICONS.devices),
      bottomButton("volume", muted ? "Unmute" : "Mute", BOTTOM_PLAYER_ICONS.volume, ' data-studify-volume-toggle="true"' + (muted ? ' data-studify-selected="true"' : ' data-studify-selected="false"')),
      '<div class="studify-bottom-slider studify-bottom-volume-track" data-studify-bottom-control="volume-slider" data-studify-slider="volume" role="slider" aria-label="Volume" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + escapeHtml(String((muted ? 0 : volume * 100).toFixed(0))) + '"><div class="studify-bottom-slider-fill" style="width:' + (muted ? 0 : volume * 100).toFixed(0) + '%"></div><span class="studify-bottom-slider-thumb" style="left:' + (muted ? 0 : volume * 100).toFixed(0) + '%"></span></div>',
      disabledBottomButton("miniplayer", "Mini player unavailable offline", BOTTOM_PLAYER_ICONS.miniplayer),
      disabledBottomButton("fullscreen", "Full screen unavailable offline", BOTTOM_PLAYER_ICONS.fullscreen),
      '</div>'
    ].join("");
  }

  let lastBottomPlayerControlActionName = "";
  let lastBottomPlayerControlActionAt = 0;
  let lastBottomPlayerControlActionSource = "";
  let lastBottomPlayerControlActionEventType = "";
  let lastStudifyVolume = 1;

  function activateBottomPlayerControl(control, event) {
    if (!control) return false;
    if (event) {
      if (event.__studifyBottomPlayerHandled) return true;
      event.__studifyBottomPlayerHandled = true;
    }
    const name = String(control.getAttribute("data-studify-bottom-control") || "");
    if (control.getAttribute("data-studify-disabled") === "true" || control.getAttribute("aria-disabled") === "true") {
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

  function installBottomPlayerSliderInteractions(injection) {
    Array.prototype.forEach.call(injection.querySelectorAll("[data-studify-slider]"), function wireSlider(control) {
      if (control.getAttribute("data-studify-slider-wired") === "true") return;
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
    });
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
      const key = String(event.key || "");
      const code = String(event.code || "");
      const isSpace = key === " " || key === "Spacebar" || code === "Space";
      if (!isSpace || !offlineModeActive()) return;
      event.__studifyOfflineSpaceHandled = true;
      event.__studifyBottomPlayerActionSource = "spacebar-banner";
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      if (event.type === "keydown" && !event.repeat) {
        routeSpaceToBottomPlayerPlayPause(event);
      }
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
    injection.innerHTML = [
      '<div data-studify-right-panel-cover="true">' + (image ? '<img src="' + escapeHtml(image) + '" alt="">' : '#') + '</div>',
      '<div data-studify-right-panel-title="true">' + escapeHtml(track.title || "") + '</div>',
      '<div data-studify-right-panel-artist="true">' + escapeHtml(track.artists || "") + '</div>',
      '<div data-studify-right-panel-card="true">',
      '<div><strong>Album</strong><br>' + escapeHtml(track.album || "Unknown album") + '</div>',
      '<div data-studify-right-panel-status="true"><span data-studify-offline-download-icon="true" aria-label="Downloaded"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false" fill-rule="evenodd"><path fill="currentColor" d="M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12ZM12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1Z"></path></svg></span>' + (playable ? 'Available offline' : 'Unavailable offline') + '</div>',
      '</div>'
    ].join("");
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
    node.innerHTML = [
      '<div class="studify-offline-home" data-studify-offline-home="true">',
      '<div class="studify-shell-topbar" data-studify-mode-host="true"></div>',
      '<div class="studify-offline-home-card">',
      '<div class="studify-offline-home-kicker">Studify Lab</div>',
      '<h1 data-studify-offline-home-title="true">OFFLINE</h1>',
      '<p data-studify-offline-home-message="true">Choose a playlist from Your Library. Seeded playlists show downloaded songs as playable; everything else stays unavailable offline.</p>',
      '</div>',
      '</div>'
    ].join("");
    if (global.__studifyBridge && typeof global.__studifyBridge.ensureButton === "function") {
      global.__studifyBridge.ensureButton();
    }
  }

  function renderHomeOverlay() {
    clearActiveSelection();
    const node = ensureStudifyOverlayRoot();
    positionStudifyOverlayOverMain(node);
    node.innerHTML = [
      '<div class="studify-offline-home" data-studify-offline-home="true">',
      '<div class="studify-shell-topbar" data-studify-mode-host="true"></div>',
      '<div class="studify-offline-home-card">',
      '<div class="studify-offline-home-kicker">Studify Lab</div>',
      '<h1 data-studify-offline-home-title="true">OFFLINE</h1>',
      '<p data-studify-offline-home-message="true">Choose a playlist from Your Library. Seeded playlists show downloaded songs as playable; everything else stays unavailable offline.</p>',
      '</div>',
      '</div>'
    ].join("");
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
    const mainView = document.getElementById("main-view");
    if (mainView) {
      const rect = mainView.getBoundingClientRect();
      node.style.position = "fixed";
      node.style.top = Math.max(0, rect.top) + "px";
      node.style.left = Math.max(0, rect.left) + "px";
      node.style.right = Math.max(0, window.innerWidth - rect.right) + "px";
      node.style.bottom = Math.max(0, window.innerHeight - rect.bottom) + "px";
      node.style.zIndex = "2147483500";
      node.style.background = "#121212";
      node.style.overflow = "auto";
    }
    else {
      node.style.position = "fixed";
      node.style.inset = "0";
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
    currentIndex = index;
    const trackKey = String(track.key || track.uri || "");
    const controller = loadPlaybackPlaylist(trackKey);
    if (controller && typeof controller.playTrack === "function") {
      selectedTrackKey = trackKey;
      renderBottomPlayerInjection(track);
      renderRightInfoPanelInjection(track);
      syncRenderedTrackSelection();
      controller.playTrack(trackKey).then(function afterPlay(snapshot) {
        playbackSnapshot = snapshot || controller.snapshot();
        const current = currentPlaybackTrack() || track;
        selectedTrackKey = String(current.key || current.uri || "");
        renderBottomPlayerInjection(current);
        renderRightInfoPanelInjection(current);
        renderSeededPlaylist();
      });
      return;
    }
    selectedTrackKey = trackKey;
    renderBottomPlayerInjection(track);
    renderRightInfoPanelInjection(track);
    renderSeededPlaylist();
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
    renderSeededPlaylist();
  }

  function movePlayback(direction) {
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
    const selectedKey = selectedTrackKey || (state.tracks[currentIndex] && (state.tracks[currentIndex].key || state.tracks[currentIndex].uri)) || "";
    if (!selectedKey && currentIndex < 0) {
      nativePlaybackBridgeLastAction = "blocked-no-selection";
      renderBottomPlayerIdle();
      return;
    }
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
    Promise.resolve(controller.play()).then(function afterNativePlay(nextSnapshot) {
      playbackSnapshot = nextSnapshot || controller.snapshot();
      nativePlaybackBridgeLastAction = "play";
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
    const playbackIsPlaying = !!(playbackSnapshot && playbackSnapshot.isPlaying);
    const firstPlaylistCandidate = playlist.imageCandidates && playlist.imageCandidates[0];
    const playlistImage = playlist.imageUrl || (typeof firstPlaylistCandidate === "string" ? firstPlaylistCandidate : firstPlaylistCandidate && firstPlaylistCandidate.url) || "";
    const playlistMeta = playlist.subtitleText || [
      playlist.ownerName,
      playlist.trackCountText || (typeof playlist.trackCount === "number" ? playlist.trackCount + " items" : ""),
      playlist.durationText
    ].filter(Boolean).join(" • ");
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
      return [
        '<div class="studify-seeded-row" role="row" tabindex="0" data-studify-testid="track-row" data-studify-track-row="true" data-studify-track-index="' + index + '" data-studify-track-key="' + escapeHtml(trackKey) + '" data-studify-track-available="' + String(playable) + '" data-studify-track-metadata-available="' + String(metadataAvailable) + '" data-studify-track-playable="' + String(playable) + '" data-studify-hovered="' + String(isHovered) + '" data-studify-selected="' + String(isSelected) + '" data-studify-playing-visual="' + String(isPlayingVisual && playable) + '" data-studify-date-added-ts="' + escapeHtml(track.dateAddedTimestamp || "") + '">',
        '<div class="studify-row-index"><span class="studify-row-number">' + (index + 1) + '</span><button type="button" class="studify-row-play-affordance" data-studify-row-play-toggle="true" aria-label="Play ' + escapeHtml(track.title || "track") + '"><svg class="studify-row-play-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7.05 3.606 13.49 7.788a.7.7 0 0 1 0 1.212L7.05 20.394A.7.7 0 0 1 6 19.788V4.212a.7.7 0 0 1 1.05-.606"></path></svg><svg class="studify-row-pause-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h2v12H9zM13 6h2v12h-2z"></path></svg></button><span class="studify-equalizer" data-studify-equalizer="true" aria-label="Playing"><span></span><span></span><span></span></span></div>',
        '<div class="studify-title-cell"><div class="studify-row-art">' + (image ? '<img src="' + escapeHtml(image) + '" alt="">' : '#') + '</div><div><div class="studify-row-title">' + escapeHtml(track.title) + '</div><div class="studify-row-artists">' + (playable ? '<span data-studify-offline-download-icon="true" data-studify-offline-download-icon-placement="artist" aria-label="Downloaded"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false" fill-rule="evenodd"><path fill="currentColor" d="M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12ZM12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1Z"></path></svg></span>' : '') + '<span class="studify-row-artists-text">' + escapeHtml(track.artists || "") + '</span></div></div></div>',
        '<div class="studify-row-album">' + escapeHtml(track.album || "") + '</div>',
        '<div class="studify-row-date">' + escapeHtml(dateAddedDisplay) + '</div>',
        '<div class="studify-row-duration">' + escapeHtml(track.duration || (playable ? "OK" : "Pending")) + '</div>',
        '</div>'
      ].join("");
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
    node.innerHTML = [
      '<section class="studify-playlist-page" data-studify-testid="playlist" data-studify-seeded-playlist="true" data-studify-layout="spotify-shaped" aria-label="' + escapeHtml(playlist.name || "Offline playlist") + '">',
      '<div class="studify-shell-topbar" data-studify-mode-host="true"></div>',
      '<div class="studify-playlist-hero"' + heroStyle + '>',
      '<div class="studify-playlist-cover">' + (playlistImage ? '<img src="' + escapeHtml(playlistImage) + '" alt="">' : '#') + '</div>',
      '<div class="studify-playlist-heading"><div class="studify-playlist-type">Public Playlist</div>',
      '<h1 class="studify-playlist-title" data-studify-playlist-title="true">' + escapeHtml(playlist.name || "Offline playlist") + '</h1>',
      '<div class="studify-playlist-meta" data-studify-playlist-summary="true">' + escapeHtml(playlistMeta || ((seeded ? "Offline library - " : "Offline - ") + durationText)) + '</div></div>',
      '</div>',
      '<div class="studify-playlist-body">',
      '<div class="studify-playlist-actionbar" data-testid="action-bar" data-studify-playlist-controls="true">',
      '<div class="studify-playlist-actionbar-row" data-testid="action-bar-row" data-studify-playlist-controls-right="true">',
      '<div class="studify-playlist-actionbar-left">',
      (function buildPlayButton() {
        const playLabel = playable ? "Play " + (playlist.name || "playlist") : "Playlist unavailable offline";
        return '<button type="button" class="studify-playlist-play" data-testid="play-button" data-studify-playlist-play="true" aria-label="' + escapeHtml(playLabel) + '"' + (playable ? "" : " disabled") + '><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="m7.05 3.606 13.49 7.788a.7.7 0 0 1 0 1.212L7.05 20.394A.7.7 0 0 1 6 19.788V4.212a.7.7 0 0 1 1.05-.606"></path></svg></button>';
      })(),
      (function buildShuffleButton() {
        const snap = playbackSnapshotForProbe();
        const shuffleMode = String(snap && snap.shuffleMode || (snap && snap.shuffleEnabled ? "shuffle" : "off"));
        const enabled = shuffleMode !== "off";
        const labelKind = shuffleMode === "smart" ? "Smart Shuffle" : "Shuffle";
        const verb = enabled ? "Disable" : "Enable";
        const ariaLabel = verb + " " + labelKind + " for " + (playlist.name || "playlist");
        return '<button type="button" class="studify-playlist-shuffle" data-studify-actionbar-shuffle="true" data-active="' + (enabled ? "true" : "false") + '" data-studify-shuffle-mode="' + escapeHtml(shuffleMode) + '" aria-label="' + escapeHtml(ariaLabel) + '"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M17.77 5.72 15 2.95 16.06 1.9 20.63 6.47 16.06 11.04 15 9.98 17.77 7.22H15.6c-2.2 0-3.33 1.26-4.6 3.33l-.66 1.08C8.83 14.1 7.1 16.5 3.5 16.5H2v-1.5h1.5c2.63 0 3.86-1.58 5.56-4.36l.66-1.08c1.36-2.23 2.88-3.84 5.88-3.84h2.17z"></path><path d="M17.77 16.78H15.6c-1.52 0-2.5-.6-3.44-1.76l.87-1.42c.86 1.16 1.58 1.68 2.57 1.68h2.17L15 12.52 16.06 11.46 20.63 16.03 16.06 20.6 15 19.55l2.77-2.77zM3.5 7.22H2v-1.5h1.5c2.06 0 3.5.78 4.76 2.32l-.88 1.43C6.27 7.95 5.23 7.22 3.5 7.22z"></path></svg></button>';
      })(),
      '<button type="button" class="studify-playlist-download" data-testid="download-button" data-studify-playlist-download="true" aria-label="Download ' + escapeHtml(playlist.name || "playlist") + ' offline" aria-pressed="' + (playable ? "true" : "false") + '"><svg class="studify-download-icon-outline" data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12"></path><path d="M12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1"></path></svg><svg class="studify-download-icon-filled" data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false" fill-rule="evenodd"><path fill="currentColor" d="M1 12C1 5.925 5.925 1 12 1s11 4.925 11 11-4.925 11-11 11S1 18.075 1 12ZM12 6.05a1 1 0 0 1 1 1v7.486l1.793-1.793a1 1 0 1 1 1.414 1.414L12 18.364l-4.207-4.207a1 1 0 1 1 1.414-1.414L11 14.536V7.05a1 1 0 0 1 1-1Z"></path></svg></button>',
      '<button type="button" class="studify-playlist-more" data-testid="more-button" aria-label="More options for ' + escapeHtml(playlist.name || "playlist") + '"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><circle cx="6" cy="12" r="2"></circle><circle cx="12" cy="12" r="2"></circle><circle cx="18" cy="12" r="2"></circle></svg></button>',
      '</div>',
      '<div class="studify-playlist-actionbar-right">',
      '<div class="studify-playlist-actionbar-search" role="search"><button type="button" class="studify-playlist-expand" data-testid="expand-button" aria-label="Search in playlist"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M15 15.5 19.5 20 20 19.5 15.5 15H15ZM10.5 3a7.5 7.5 0 1 0 4.74 13.31l4.24 4.24 1.4-1.4-4.24-4.24A7.5 7.5 0 0 0 10.5 3Zm0 2a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Z"></path></svg></button></div>',
      '<button type="button" class="studify-playlist-combobox" role="combobox" aria-haspopup="menu" aria-expanded="false" aria-label="Sort" data-studify-playlist-sort="true"><span class="studify-playlist-combobox-label">Custom order</span><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" focusable="false" class="studify-playlist-combobox-chevron"><path d="M15 14.5H5V13h10zm0-5.75H5v-1.5h10zM15 3H5V1.5h10z"></path></svg></button>',
      '</div>',
      '</div>',
      '</div>',
      '<div class="studify-track-header"><div style="text-align:center;">#</div><div>Title</div><div>Album</div><div>Date added</div><div class="studify-track-duration-head" aria-label="Duration"><svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" focusable="false"><path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8"></path><path d="M8.75 3.25v4.389l2.947 1.474-.67 1.342L7.25 8.566V3.25z"></path></svg></div></div>',
      '<div data-studify-track-list="true">' + (rows || emptyRows) + '</div>',
      '</div>',
      '</section>'
    ].join("");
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
    const config = global.__studifyEmbeddedFixture && global.__studifyEmbeddedFixture.studifyRuntimeConfig || {};
    const capabilities = config.capabilities || {};
    const disableHome = capabilities.disableOfflineHome === true;
    const disablePlaylists = capabilities.disableOfflinePlaylists === true;
    const shellEnabled = capabilities.offlineShell !== "disabled";
    const enteredOffline = lastRenderedMode !== "offline" && mode === "offline";
    lastRenderedMode = mode;

    if (!shellEnabled) {
      hideOffline();
      return;
    }
    if (mode !== "offline") {
      clearSidebarPlaylistMarks();
      clearActiveSelection();
      hideOffline();
      return;
    }
    if (!disablePlaylists) {
      installOfflineSidebarRouting();
      installOfflineHomeRouting();
      markSidebarPlaylists();
      if (enteredOffline) {
        pauseNativeSpotifyPlaybackForOfflineEntry();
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




