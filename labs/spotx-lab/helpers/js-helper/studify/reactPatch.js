(function installStudifyReactPatch(global) {
  if (!global || global.__studifyReactPatch && global.__studifyReactPatch.version === "1.3.0") {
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
    observer: null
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
    if (!Array.isArray(chunk) || chunk.__studifyReactPatchHooked === "1.3.0") {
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
        value: "1.3.0"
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
    global.setTimeout(scheduleMount, 500);
    global.setTimeout(scheduleMount, 1500);
  }

  global.__studifyReactPatch = {
    version: "1.3.0",
    mount: mount,
    isMounted: function isMounted() { return state.mounted; },
    getHost: function getHost() { return state.host; }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})(window);
