(function installStudifyReactPatch(global) {
  if (!global || global.__studifyReactPatch && global.__studifyReactPatch.version === "1.5.2") {
    return;
  }

  const state = {
    requireFn: null,
    React: null,
    ReactDOM: null,
    root: null,
    host: null,
    mounted: false,
    mountScheduled: false,
    observer: null,
    soulseekObserver: null,
    soulseekBannerDismissed: false,
    soulseekAuth: {
      status: "unknown",
      connected: false,
      username: "",
      lastError: ""
    }
  };

  function bridge() {
    return global.__studifyBridge || null;
  }

  function modeStore() {
    return global.__studifyModeStore || null;
  }

  function shouldRun() {
    const bridgeApi = bridge();
    return Boolean(document.body && modeStore() && (!bridgeApi || bridgeApi.preferReactPatch()));
  }

  function captureRequire(requireFn) {
    if (requireFn && typeof requireFn === "function") {
      state.requireFn = requireFn;
      global.__studifyWebpackRequire = requireFn;
      findReactRuntime();
      scheduleMount();
    }
  }

  function hookWebpackChunk() {
    if (global.__studifyWebpackRequire) {
      captureRequire(global.__studifyWebpackRequire);
    }

    if (global.__spotxWebpackRequire) {
      captureRequire(global.__spotxWebpackRequire);
    }

    const chunk = global.webpackChunkclient_web;
    if (!Array.isArray(chunk) || chunk.__studifyReactPatchHooked === "1.5.0") {
      return;
    }

    try {
      chunk.push([
        ["studify-react-patch-" + Date.now()],
        {},
        function captureWebpackRequire(requireFn) {
          captureRequire(requireFn);
        }
      ]);
      Object.defineProperty(chunk, "__studifyReactPatchHooked", {
        configurable: true,
        value: "1.5.0"
      });
    } catch (_) {}
  }

  function checkExport(value, predicate) {
    if (!value) return null;
    try {
      if (predicate(value)) return value;
      if (value.default && predicate(value.default)) return value.default;
    } catch (_) {}
    return null;
  }

  function checkCandidateModule(requireFn, id, predicate) {
    try {
      const exported = requireFn(id);
      return checkExport(exported, predicate);
    } catch (_) {
      return null;
    }
  }

  function sourceMatches(factory, pattern) {
    if (!factory || !pattern) return false;
    try {
      return pattern.test(String(factory));
    } catch (_) {
      return false;
    }
  }

  function findWebpackExport(predicate, sourcePattern) {
    const requireFn = state.requireFn;
    if (!requireFn) return null;

    const cache = requireFn.c;
    if (cache) {
      const keys = Object.keys(cache);
      for (let index = 0; index < keys.length; index += 1) {
        const record = cache[keys[index]];
        const found = checkExport(record && record.exports, predicate);
        if (found) return found;
      }
    }

    const knownIds = ["30758", "19481", "99576"];
    for (let index = 0; index < knownIds.length; index += 1) {
      const found = checkCandidateModule(requireFn, knownIds[index], predicate);
      if (found) return found;
    }

    const factories = requireFn.m || global.__webpack_modules__ || null;
    if (factories) {
      const keys = Object.keys(factories);
      for (let index = 0; index < keys.length; index += 1) {
        const id = keys[index];
        if (sourcePattern && !sourceMatches(factories[id], sourcePattern)) continue;
        const found = checkCandidateModule(requireFn, id, predicate);
        if (found) return found;
      }
    }
    return null;
  }

  function findReactRuntime() {
    if (!state.React) {
      state.React = findWebpackExport(function isReact(value) {
        return Boolean(value && value.createElement && value.useEffect && value.useState);
      }, /createElement|useState|useEffect|Children|PureComponent/);
    }

    if (!state.ReactDOM) {
      state.ReactDOM = findWebpackExport(function isReactDom(value) {
        return Boolean(value && (value.createRoot || value.render || value.hydrateRoot));
      }, /createRoot|hydrateRoot|unmountComponentAtNode|findDOMNode|react-dom/);
    }

    return Boolean(state.React && state.ReactDOM);
  }

  function isVisibleElement(node) {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 20 || rect.height < 20) return false;
    const style = global.getComputedStyle ? global.getComputedStyle(node) : null;
    return !(style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0"));
  }

  function findHeaderAnchor() {
    const selectors = [
      "[data-testid='user-widget-link']",
      "[data-testid='user-widget']",
      "[data-testid='top-bar-user-menu']",
      "button[aria-label*='profile' i]",
      "button[aria-label*='account' i]"
    ];

    for (let index = 0; index < selectors.length; index += 1) {
      const node = document.querySelector(selectors[index]);
      if (isVisibleElement(node) && node.parentElement) return node;
    }

    const candidates = Array.from(document.querySelectorAll("button,[role='button'],a[role='button']")).filter(function profileCandidate(node) {
      if (!isVisibleElement(node)) return false;
      const rect = node.getBoundingClientRect();
      if (rect.top < 0 || rect.top > 64) return false;
      if (rect.left < Math.max(0, global.innerWidth - 460) || rect.left > global.innerWidth - 112) return false;
      const label = String(node.getAttribute("aria-label") || node.getAttribute("title") || node.textContent || "").trim().toLowerCase();
      if (/minimi[sz]e|maximi[sz]e|restore|close|window/.test(label)) return false;
      return /^[a-z0-9]{1,3}$/i.test(String(node.textContent || "").trim()) || /profile|account|user|william/.test(label);
    }).sort(function byRight(a, b) {
      return b.getBoundingClientRect().left - a.getBoundingClientRect().left;
    });

    return candidates[0] || null;
  }

  function findHeaderHost() {
    const anchor = findHeaderAnchor();
    if (anchor && anchor.parentElement) {
      return {
        parent: anchor.parentElement,
        before: anchor
      };
    }

    const selectors = [
      "[data-testid='top-bar']",
      "[data-testid='topbar-content']",
      "[data-testid='global-nav-bar']",
      "[role='banner']",
      "header"
    ];

    for (let index = 0; index < selectors.length; index += 1) {
      const node = document.querySelector(selectors[index]);
      if (isVisibleElement(node)) {
        return {
          parent: node,
          before: null
        };
      }
    }

    return null;
  }

  function ensureHost() {
    const target = findHeaderHost();
    if (!target || !target.parent) return null;

    let host = document.querySelector("[data-studify-react-toggle-host='true']");
    if (!host) {
      host = document.createElement("span");
      host.setAttribute("data-studify-react-toggle-host", "true");
    }

    host.style.display = "inline-flex";
    host.style.alignItems = "center";
    host.style.justifyContent = "center";
    host.style.width = "34px";
    host.style.height = "34px";
    host.style.margin = "0";
    host.style.flex = "0 0 auto";
    host.style.position = "fixed";
    host.style.top = "14px";
    host.style.right = "238px";
    host.style.zIndex = "2147483601";
    host.style.pointerEvents = "auto";
    host.style.isolation = "isolate";

    if (host.parentElement !== target.parent) {
      if (target.before && target.before.parentElement === target.parent) {
        target.parent.insertBefore(host, target.before);
      } else {
        target.parent.appendChild(host);
      }
    } else if (target.before && host.nextSibling !== target.before && target.before.parentElement === target.parent) {
      target.parent.insertBefore(host, target.before);
    }

    state.host = host;
    return host;
  }

  function removeFallbackButton() {
    document.querySelectorAll("[data-studify-mode-toggle][data-studify-fallback='true']").forEach(function remove(node) {
      node.remove();
    });
  }

  function soulseekConnected() {
    const auth = state.soulseekAuth || global.__studifySoulseekAuth || {};
    return Boolean(auth.connected || auth.configured);
  }

  function backendClient() {
    return global.__studifyBackendClient || null;
  }

  function applySoulseekAuth(payload) {
    const next = Object.assign({}, state.soulseekAuth, payload || global.__studifySoulseekAuth || {});
    next.connected = Boolean(next.connected);
    next.username = String(next.username || "");
    next.lastError = String(next.lastError || next.error || "");
    next.status = String(next.status || (next.connected ? "connected" : "needs_signin"));
    state.soulseekAuth = next;
    global.__studifySoulseekAuth = Object.assign({}, next);
    ensureSoulseekBanner();
    updateSoulseekProfileRows();
    renderSoulseekStatus();
    return next;
  }

  function refreshSoulseekStatus() {
    const client = backendClient();
    if (!client || typeof client.getSoulseekStatus !== "function") {
      return Promise.resolve(applySoulseekAuth({ status: "backend_unavailable", connected: false, lastError: "Studify backend is not available." }));
    }
    return Promise.resolve(client.getSoulseekStatus()).then(applySoulseekAuth);
  }

  function onlineModeActive() {
    const store = modeStore();
    const mode = store && typeof store.get === "function" ? store.get() : "online";
    return mode !== "offline";
  }

  function ensureSoulseekStyle() {
    if (document.getElementById("studify-soulseek-ui-style")) return;
    const style = document.createElement("style");
    style.id = "studify-soulseek-ui-style";
    style.textContent = [
      ".studify-soulseek-banner{position:fixed;top:56px;left:50%;transform:translateX(-50%);z-index:2147483600;display:flex;align-items:center;gap:12px;min-height:40px;max-width:min(760px,calc(100vw - 32px));padding:8px 12px 8px 14px;border-radius:8px;background:#282828;color:#fff;box-shadow:0 10px 28px rgba(0,0,0,.42);font-family:SpotifyMixUI,CircularSp,Arial,sans-serif;font-size:13px;line-height:1.25;border:1px solid rgba(255,255,255,.08);}",
      ".studify-soulseek-banner[hidden]{display:none!important;}",
      ".studify-soulseek-banner-main{display:flex;flex-direction:column;gap:1px;min-width:0;cursor:pointer;}",
      ".studify-soulseek-banner-title{font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
      ".studify-soulseek-banner-subtitle{color:#b3b3b3;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
      ".studify-soulseek-banner-action,.studify-soulseek-banner-close{height:28px;border:0;border-radius:999px;font-weight:800;cursor:pointer;white-space:nowrap;}",
      ".studify-soulseek-banner-action{padding:0 12px;background:#1ed760;color:#000;}",
      ".studify-soulseek-banner-close{width:28px;background:transparent;color:#b3b3b3;font-size:18px;line-height:1;}",
      ".studify-soulseek-banner-close:hover{background:rgba(255,255,255,.08);color:#fff;}",
      ".studify-soulseek-profile-section{border-top:1px solid rgba(255,255,255,.1);border-bottom:1px solid rgba(255,255,255,.1);margin:4px 0;padding:4px 0;font-family:SpotifyMixUI,CircularSp,Arial,sans-serif;}",
      ".studify-soulseek-profile-row{width:100%;min-height:48px;border:0;background:transparent;color:#fff;padding:8px 12px;display:flex;align-items:center;justify-content:space-between;gap:14px;text-align:left;cursor:pointer;font:inherit;}",
      ".studify-soulseek-profile-row:hover{background:rgba(255,255,255,.1);}",
      ".studify-soulseek-profile-copy{min-width:0;display:flex;flex-direction:column;gap:2px;}",
      ".studify-soulseek-profile-title{font-size:14px;font-weight:800;line-height:1.2;}",
      ".studify-soulseek-profile-subtitle{font-size:12px;color:#b3b3b3;line-height:1.2;}",
      ".studify-soulseek-profile-pill{font-size:11px;font-weight:800;border-radius:999px;padding:4px 8px;background:rgba(30,215,96,.14);color:#1ed760;white-space:nowrap;}",
      ".studify-soulseek-popover{position:fixed;right:24px;top:96px;z-index:2147483603;width:340px;max-width:calc(100vw - 32px);border-radius:8px;background:#282828;color:#fff;box-shadow:0 18px 48px rgba(0,0,0,.56);border:1px solid rgba(255,255,255,.08);font-family:SpotifyMixUI,CircularSp,Arial,sans-serif;}",
      ".studify-soulseek-popover[hidden]{display:none!important;}",
      ".studify-soulseek-popover-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 16px 10px;cursor:move;user-select:none;}",
      ".studify-soulseek-popover-head button{cursor:pointer;}",
      ".studify-soulseek-popover-title{font-size:18px;font-weight:900;line-height:1.15;}",
      ".studify-soulseek-popover-subtitle{font-size:12px;color:#b3b3b3;line-height:1.35;margin-top:4px;}",
      ".studify-soulseek-popover-close{width:28px;height:28px;border:0;border-radius:50%;background:transparent;color:#b3b3b3;font-size:20px;cursor:pointer;}",
      ".studify-soulseek-popover-close:hover{background:rgba(255,255,255,.08);color:#fff;}",
      ".studify-soulseek-form{display:grid;gap:10px;padding:0 16px 16px;}",
      ".studify-soulseek-label{display:grid;gap:6px;font-size:12px;font-weight:800;color:#b3b3b3;}",
      ".studify-soulseek-input{height:40px;border-radius:4px;border:1px solid #727272;background:#121212;color:#fff;padding:0 10px;font-size:14px;outline:none;user-select:text;}",
      ".studify-soulseek-input:focus{border-color:#fff;}",
      ".studify-soulseek-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px;}",
      ".studify-soulseek-button{height:32px;border:0;border-radius:999px;padding:0 14px;font-size:13px;font-weight:900;cursor:pointer;}",
      ".studify-soulseek-button-secondary{background:transparent;color:#fff;border:1px solid #727272;}",
      ".studify-soulseek-button-primary{background:#1ed760;color:#000;}",
      ".studify-soulseek-status{min-height:18px;color:#b3b3b3;font-size:12px;line-height:1.35;}",
      ".studify-soulseek-status[data-state='connected']{color:#1ed760;}",
      ".studify-soulseek-status[data-state='failed']{color:#ffb4a9;}",
      ".studify-soulseek-button[disabled]{opacity:.55;cursor:default;}"
    ].join("\n");
    document.head.appendChild(style);
  }

  function soulseekStatusMessage(auth) {
    const current = auth || state.soulseekAuth || {};
    if (current.connected) return "Connected as " + String(current.username || "Soulseek user") + ". Credentials were saved for downloads.";
    if (current.status === "verifying") return "Testing Soulseek sign in...";
    if (current.status === "opening" || current.status === "installer_opened") return "SoulseekQt is opening. Create or sign in there, then verify here.";
    if (current.status === "backend_unavailable") return current.lastError || "Studify backend is not available.";
    if (current.lastError) return current.lastError;
    return "Open SoulseekQt, create or sign into an account, then enter the same credentials here.";
  }

  function renderSoulseekStatus() {
    const popover = document.querySelector("[data-studify-soulseek-popover='true']");
    const statusNode = popover && popover.querySelector("[data-studify-soulseek-status='true']");
    if (!statusNode) return;
    const auth = state.soulseekAuth || {};
    const stateName = auth.connected ? "connected" : (auth.lastError ? "failed" : String(auth.status || "needs_signin"));
    statusNode.setAttribute("data-state", stateName);
    statusNode.textContent = soulseekStatusMessage(auth);
    const usernameInput = popover.querySelector("[data-studify-soulseek-username='true']");
    if (usernameInput && auth.username && !usernameInput.value) {
      usernameInput.value = auth.username;
    }
  }

  function setSoulseekButtonsBusy(popover, busy) {
    if (!popover) return;
    Array.from(popover.querySelectorAll("[data-studify-soulseek-open-client='true'],[data-studify-soulseek-verify='true']")).forEach(function setBusy(button) {
      button.disabled = Boolean(busy);
    });
  }

  function installSoulseekPopoverInteraction(popover) {
    const interactionVersion = "1.5.2";
    if (!popover || popover.__studifySoulseekInteractionInstalled === interactionVersion) return;
    popover.__studifySoulseekInteractionInstalled = interactionVersion;

    ["pointerdown", "mousedown", "mouseup", "click", "dblclick", "keydown", "keyup"].forEach(function isolatePopoverEvent(type) {
      popover.addEventListener(type, function stopSpotifyHandlers(event) {
        if (event && event.stopPropagation) event.stopPropagation();
      });
    });

    const header = popover.querySelector(".studify-soulseek-popover-head");
    if (!header) return;
    function beginPopoverDrag(event) {
      const target = event.target;
      if (target && target.closest && target.closest("button,input,textarea,select,a")) return;
      if (event.button !== undefined && event.button !== 0) return;
      const rect = popover.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      const startLeft = rect.left;
      const startTop = rect.top;
      const width = rect.width;
      const height = rect.height;
      global.__studifySoulseekDragDebug = {
        started: true,
        moved: false,
        ended: false,
        eventType: String(event.type || ""),
        startX,
        startY,
        startLeft,
        startTop
      };

      if (event.preventDefault) event.preventDefault();
      if (event.stopPropagation) event.stopPropagation();
      popover.style.left = Math.round(startLeft) + "px";
      popover.style.top = Math.round(startTop) + "px";
      popover.style.right = "auto";
      popover.style.bottom = "auto";

      function movePopover(moveEvent) {
        const maxLeft = Math.max(8, global.innerWidth - width - 8);
        const maxTop = Math.max(8, global.innerHeight - height - 8);
        const nextLeft = Math.max(8, Math.min(maxLeft, startLeft + moveEvent.clientX - startX));
        const nextTop = Math.max(8, Math.min(maxTop, startTop + moveEvent.clientY - startY));
        popover.style.left = Math.round(nextLeft) + "px";
        popover.style.top = Math.round(nextTop) + "px";
        if (global.__studifySoulseekDragDebug) {
          global.__studifySoulseekDragDebug.moved = true;
          global.__studifySoulseekDragDebug.moveType = String(moveEvent.type || "");
          global.__studifySoulseekDragDebug.lastX = moveEvent.clientX;
          global.__studifySoulseekDragDebug.lastY = moveEvent.clientY;
          global.__studifySoulseekDragDebug.nextLeft = Math.round(nextLeft);
          global.__studifySoulseekDragDebug.nextTop = Math.round(nextTop);
        }
        if (moveEvent.preventDefault) moveEvent.preventDefault();
        if (moveEvent.stopPropagation) moveEvent.stopPropagation();
      }

      function endDrag(endEvent) {
        document.removeEventListener(moveType, movePopover, true);
        document.removeEventListener(upType, endDrag, true);
        document.removeEventListener(cancelType, endDrag, true);
        if (global.__studifySoulseekDragDebug) {
          global.__studifySoulseekDragDebug.ended = true;
          global.__studifySoulseekDragDebug.endType = String(endEvent && endEvent.type || "");
        }
        if (endEvent && endEvent.stopPropagation) endEvent.stopPropagation();
      }

      const isMouse = event.type === "mousedown";
      const moveType = isMouse ? "mousemove" : "pointermove";
      const upType = isMouse ? "mouseup" : "pointerup";
      const cancelType = isMouse ? "mouseleave" : "pointercancel";
      document.addEventListener(moveType, movePopover, true);
      document.addEventListener(upType, endDrag, true);
      document.addEventListener(cancelType, endDrag, true);
    }

    header.addEventListener("pointerdown", beginPopoverDrag, true);
    header.addEventListener("mousedown", beginPopoverDrag, true);
  }

  function openSoulseekPopover(anchor) {
    ensureSoulseekStyle();
    let popover = document.querySelector("[data-studify-soulseek-popover='true']");
    if (!popover) {
      popover = document.createElement("div");
      popover.className = "studify-soulseek-popover";
      popover.setAttribute("data-studify-soulseek-popover", "true");
      popover.setAttribute("role", "dialog");
      popover.setAttribute("aria-label", "Soulseek sign in");
      popover.innerHTML = [
        '<div class="studify-soulseek-popover-head">',
          '<div>',
            '<div class="studify-soulseek-popover-title">Soulseek sign in</div>',
            '<div class="studify-soulseek-popover-subtitle">Create or sign into SoulseekQt first, then verify the same username and password for Studify downloads.</div>',
          '</div>',
          '<button type="button" class="studify-soulseek-popover-close" data-studify-soulseek-close="true" aria-label="Close Soulseek sign in">x</button>',
        '</div>',
        '<div class="studify-soulseek-form">',
          '<label class="studify-soulseek-label">Username<input class="studify-soulseek-input" data-studify-soulseek-username="true" autocomplete="username" spellcheck="false"></label>',
          '<label class="studify-soulseek-label">Password<input class="studify-soulseek-input" data-studify-soulseek-password="true" type="password" autocomplete="current-password"></label>',
          '<div class="studify-soulseek-status" data-studify-soulseek-status="true"></div>',
          '<div class="studify-soulseek-actions">',
            '<button type="button" class="studify-soulseek-button studify-soulseek-button-secondary" data-studify-soulseek-open-client="true">Open SoulseekQt</button>',
            '<button type="button" class="studify-soulseek-button studify-soulseek-button-primary" data-studify-soulseek-verify="true">Verify sign in</button>',
          '</div>',
        '</div>'
      ].join("");
      document.body.appendChild(popover);
      installSoulseekPopoverInteraction(popover);
      popover.addEventListener("click", function onPopoverClick(event) {
        const close = event.target && event.target.closest && event.target.closest("[data-studify-soulseek-close='true']");
        if (close) {
          popover.hidden = true;
          return;
        }
        const openClient = event.target && event.target.closest && event.target.closest("[data-studify-soulseek-open-client='true']");
        if (openClient) {
          const client = backendClient();
          applySoulseekAuth({ status: "opening", connected: false, lastError: "" });
          setSoulseekButtonsBusy(popover, true);
          Promise.resolve(client && typeof client.openSoulseekSetup === "function" ? client.openSoulseekSetup() : { status: "backend_unavailable", lastError: "Studify backend is not available." })
            .then(applySoulseekAuth)
            .finally(function done() { setSoulseekButtonsBusy(popover, false); });
          return;
        }
        const verify = event.target && event.target.closest && event.target.closest("[data-studify-soulseek-verify='true']");
        if (verify) {
          const client = backendClient();
          const username = popover.querySelector("[data-studify-soulseek-username='true']");
          const password = popover.querySelector("[data-studify-soulseek-password='true']");
          applySoulseekAuth({ status: "verifying", connected: false, username: username && username.value || "", lastError: "" });
          setSoulseekButtonsBusy(popover, true);
          Promise.resolve(client && typeof client.verifySoulseekCredentials === "function"
            ? client.verifySoulseekCredentials({ username: username && username.value || "", password: password && password.value || "" })
            : { status: "backend_unavailable", connected: false, lastError: "Studify backend is not available." })
            .then(applySoulseekAuth)
            .finally(function done() { setSoulseekButtonsBusy(popover, false); });
        }
      });
    }
    installSoulseekPopoverInteraction(popover);
    const rect = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
    if (rect && rect.top > 0) {
      popover.style.top = Math.max(72, Math.round(rect.bottom + 8)) + "px";
      popover.style.right = Math.max(16, Math.round(global.innerWidth - rect.right)) + "px";
    }
    popover.hidden = false;
    renderSoulseekStatus();
    refreshSoulseekStatus();
    const firstInput = popover.querySelector("[data-studify-soulseek-username='true']");
    if (firstInput && typeof firstInput.focus === "function") {
      global.setTimeout(function focusSoulseekInput() {
        try { firstInput.focus({ preventScroll: true }); } catch (_) {}
      }, 0);
    }
    return popover;
  }

  function ensureSoulseekBanner() {
    ensureSoulseekStyle();
    let banner = document.querySelector("[data-studify-soulseek-banner='true']");
    if (!banner) {
      banner = document.createElement("div");
      banner.className = "studify-soulseek-banner";
      banner.setAttribute("data-studify-soulseek-banner", "true");
      banner.setAttribute("role", "status");
      banner.innerHTML = [
        '<div class="studify-soulseek-banner-main" data-studify-soulseek-open="true">',
          '<div class="studify-soulseek-banner-title">Soulseek sign in required</div>',
          '<div class="studify-soulseek-banner-subtitle">High-quality downloads will need a local Soulseek connection.</div>',
        '</div>',
        '<button type="button" class="studify-soulseek-banner-action" data-studify-soulseek-open="true">Sign in</button>',
        '<button type="button" class="studify-soulseek-banner-close" data-studify-soulseek-dismiss="true" aria-label="Dismiss Soulseek sign in banner">x</button>'
      ].join("");
      document.body.appendChild(banner);
      banner.addEventListener("click", function onBannerClick(event) {
        if (event.target && event.target.closest && event.target.closest("[data-studify-soulseek-dismiss='true']")) {
          state.soulseekBannerDismissed = true;
          banner.hidden = true;
          return;
        }
        if (event.target && event.target.closest && event.target.closest("[data-studify-soulseek-open='true']")) {
          openSoulseekPopover(banner);
        }
      });
    }
    banner.hidden = !onlineModeActive() || soulseekConnected() || state.soulseekBannerDismissed;
  }

  function updateSoulseekProfileRows() {
    const connected = soulseekConnected();
    Array.from(document.querySelectorAll("[data-studify-soulseek-profile-row='true']")).forEach(function updateRow(row) {
      const title = row.querySelector(".studify-soulseek-profile-title");
      const subtitle = row.querySelector(".studify-soulseek-profile-subtitle");
      const pill = row.querySelector(".studify-soulseek-profile-pill");
      if (title) title.textContent = connected ? "Soulseek connected" : "Soulseek sign in";
      if (subtitle) subtitle.textContent = connected ? ("Ready for high-quality downloads as " + (state.soulseekAuth.username || "user")) : "Required for high-quality downloads";
      if (pill) pill.textContent = connected ? "Connected" : "Not connected";
    });
  }

  function visibleText(node) {
    return String(node && (node.innerText || node.textContent) || "").replace(/\s+/g, " ").trim();
  }

  function findProfileMenu() {
    const candidates = Array.from(document.querySelectorAll("[role='menu'],[data-testid*='menu' i],div"));
    const matches = candidates.filter(function candidateLooksLikeProfileMenu(node) {
      if (!isVisibleElement(node)) return false;
      if (node.closest && node.closest("[data-studify-soulseek-popover='true'],[data-studify-soulseek-banner='true']")) return false;
      const text = visibleText(node).toLowerCase();
      return text.indexOf("account") >= 0 &&
        text.indexOf("profile") >= 0 &&
        text.indexOf("settings") >= 0 &&
        text.indexOf("log out") >= 0;
    });
    matches.sort(function bySmallestArea(a, b) {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return (ar.width * ar.height) - (br.width * br.height);
    });
    return matches[0] || null;
  }

  function findMenuInsertionTarget(menu) {
    const nodes = Array.from(menu.querySelectorAll("button,a,[role='menuitem'],div"));
    const usable = nodes.filter(function usableMenuNode(node) {
      if (!isVisibleElement(node)) return false;
      if (node.closest && node.closest("[data-studify-soulseek-profile-section='true']")) return false;
      const text = visibleText(node).toLowerCase();
      return text === "log out" || text === "your updates" || text.indexOf("your updates") === 0;
    });
    usable.sort(function byTop(a, b) {
      return a.getBoundingClientRect().top - b.getBoundingClientRect().top;
    });
    return usable[0] || null;
  }

  function ensureSoulseekProfileMenuRow() {
    ensureSoulseekBanner();
    const menu = findProfileMenu();
    if (!menu) return;
    if (menu.querySelector("[data-studify-soulseek-profile-section='true']")) return;
    const section = document.createElement("div");
    section.className = "studify-soulseek-profile-section";
    section.setAttribute("data-studify-soulseek-profile-section", "true");
    section.innerHTML = [
      '<button type="button" class="studify-soulseek-profile-row" data-studify-soulseek-profile-row="true">',
        '<span class="studify-soulseek-profile-copy">',
          '<span class="studify-soulseek-profile-title">Soulseek sign in</span>',
          '<span class="studify-soulseek-profile-subtitle">Required for high-quality downloads</span>',
        '</span>',
        '<span class="studify-soulseek-profile-pill">Not connected</span>',
      '</button>'
    ].join("");
    function onSoulseekProfileRow(event) {
      const row = event.target && event.target.closest && event.target.closest("[data-studify-soulseek-profile-row='true']");
      if (!row) return;
      if (event.preventDefault) event.preventDefault();
      if (event.stopPropagation) event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      openSoulseekPopover(row);
    }
    ["pointerdown", "mousedown", "click"].forEach(function bindSoulseekProfileRow(type) {
      section.addEventListener(type, onSoulseekProfileRow, true);
    });
    const target = findMenuInsertionTarget(menu);
    if (target && target.parentElement) {
      target.parentElement.insertBefore(section, target);
    } else {
      menu.appendChild(section);
    }
    updateSoulseekProfileRows();
  }

  function installSoulseekUi() {
    ensureSoulseekBanner();
    ensureSoulseekProfileMenuRow();
    if (state.soulseekObserver || !document.body || !global.MutationObserver) return;
    state.soulseekObserver = new MutationObserver(function onSoulseekUiMutation() {
      ensureSoulseekBanner();
      ensureSoulseekProfileMenuRow();
    });
    state.soulseekObserver.observe(document.body, { childList: true, subtree: true });
  }

  function StudifyModeButton() {
    const React = state.React;
    const store = modeStore();
    const bridgeApi = bridge();
    const initialMode = store ? store.get() : "online";
    const pair = React.useState(initialMode);
    const mode = pair[0];
    const setMode = pair[1];

    React.useEffect(function subscribeMode() {
      if (!store) return function noop() {};
      return store.subscribe(function onModeChange(nextMode) {
        setMode(nextMode);
      });
    }, []);

    const locked = Boolean(store && typeof store.isOnlineLocked === "function" && store.isOnlineLocked());
    const nextMode = locked ? "offline" : (mode === "offline" ? "online" : "offline");
    return React.createElement("button", {
      type: "button",
      "data-studify-mode-toggle": "true",
      "data-studify-react": "true",
      "data-studify-mode": mode,
      "data-studify-online-locked": locked ? "true" : "false",
      "aria-label": locked
        ? "Studify offline mode. Network is offline, online mode is locked."
        : "Studify " + mode + " mode. Switch to " + nextMode + " mode.",
      title: locked
        ? "Network offline. Studify cannot switch to online mode until the network returns."
        : "Studify " + mode + " mode. Click to switch to " + nextMode + ".",
      style: {
        position: "relative",
        zIndex: 2147483602,
        pointerEvents: "auto"
      },
      onPointerDown: function onPointerDown(event) {
        if (event && event.preventDefault) event.preventDefault();
        if (event && event.stopPropagation) event.stopPropagation();
        if (bridgeApi && typeof bridgeApi.toggleStudifyMode === "function") {
          Promise.resolve(bridgeApi.toggleStudifyMode()).then(function updateLocalMode(nextLocalMode) {
            if (nextLocalMode === "online" || nextLocalMode === "offline") {
              setMode(nextLocalMode);
            } else if (store && typeof store.get === "function") {
              setMode(store.get());
            }
          });
        } else if (store) {
          setMode(store.set(nextMode));
        }
      },
      onClick: function onClick(event) {
        if (event && event.preventDefault) event.preventDefault();
        if (event && event.stopPropagation) event.stopPropagation();
      },
      dangerouslySetInnerHTML: {
        __html: bridgeApi && typeof bridgeApi.iconSvg === "function" ? bridgeApi.iconSvg(mode) : mode
      }
    });
  }

  function renderIntoHost(host) {
    if (!host || !state.React || !state.ReactDOM) return false;
    const bridgeApi = bridge();
    if (bridgeApi && typeof bridgeApi.ensureStyle === "function") {
      bridgeApi.ensureStyle();
    }

    if (!state.root) {
      if (state.ReactDOM.createRoot) {
        state.root = state.ReactDOM.createRoot(host);
      } else {
        state.root = {
          render: function render(element) {
            state.ReactDOM.render(element, host);
          }
        };
      }
    }

    state.root.render(state.React.createElement(StudifyModeButton));
    state.mounted = true;
    removeFallbackButton();
    return true;
  }

  function mount() {
    state.mountScheduled = false;
    if (!shouldRun()) return false;
    if (!findReactRuntime()) {
      hookWebpackChunk();
      return false;
    }

    const host = ensureHost();
    if (!host) return false;
    return renderIntoHost(host);
  }

  function scheduleMount() {
    if (state.mountScheduled) return;
    state.mountScheduled = true;
    global.setTimeout(mount, 0);
  }

  function observeSpotifyUi() {
    if (state.observer || !document.body || !global.MutationObserver) return;
    state.observer = new MutationObserver(function onMutation() {
      if (!document.querySelector("[data-studify-react-toggle-host='true']")) {
        state.root = null;
        state.mounted = false;
        scheduleMount();
      }
    });
    state.observer.observe(document.body, { childList: true, subtree: true });
  }

  function start() {
    hookWebpackChunk();
    scheduleMount();
    observeSpotifyUi();
    installSoulseekUi();
    const store = modeStore();
    if (store && typeof store.subscribe === "function" && store.__studifySoulseekUiSubscribed !== true) {
      store.__studifySoulseekUiSubscribed = true;
      store.subscribe(function onSoulseekModeChange() {
        ensureSoulseekBanner();
      });
    }
    global.setTimeout(scheduleMount, 500);
    global.setTimeout(scheduleMount, 1500);
    global.setTimeout(installSoulseekUi, 500);
    global.setTimeout(installSoulseekUi, 1500);
    refreshSoulseekStatus();
    global.addEventListener("studify:soulseek-auth-updated", function onSoulseekAuthUpdated(event) {
      applySoulseekAuth(event && event.detail || global.__studifySoulseekAuth || {});
    });
  }

  global.__studifyReactPatch = {
    version: "1.5.2",
    mount: mount,
    isMounted: function isMounted() { return state.mounted; },
    getHost: function getHost() { return state.host; },
    openSoulseekPopover: openSoulseekPopover
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})(window);
