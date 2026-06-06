(function installStudifyDownloadInterceptor(global) {
  if (!global || global.__studifyDownloadInterceptor && global.__studifyDownloadInterceptor.version === "1.0.0") {
    return;
  }

  const state = {
    version: "1.0.0",
    interceptCount: 0,
    lastEvent: null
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

  function closestActionNode(target) {
    if (!target || !target.closest) return null;
    return target.closest("button,[role='button'],a,[data-testid],[aria-label]");
  }

  function isStudifyOwned(node) {
    return Boolean(node && node.closest && node.closest("[data-studify-owned='true'],[data-studify-mode-toggle],#studify-offline-root"));
  }

  function isPlaylistContext() {
    const href = String(global.location && global.location.href || "");
    if (/playlist[:/]/i.test(href)) return true;
    const heading = document.querySelector("h1");
    const body = normalize((heading && heading.textContent) || (document.body && document.body.innerText) || "");
    return body.includes("playlist");
  }

  function isDownloadButton(node) {
    if (!node || isStudifyOwned(node)) return false;
    const label = normalize(textOf(node));
    if (label.includes("download") || label.includes("offline")) return true;
    const svgLabel = normalize(Array.from(node.querySelectorAll ? node.querySelectorAll("svg,path") : []).map(textOf).join(" "));
    if (svgLabel.includes("download") || svgLabel.includes("offline")) return true;
    return false;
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
    const heading = document.querySelector("h1");
    const title = heading ? String(heading.textContent || "").trim() : "";
    const href = String(global.location && global.location.href || "");
    const match = href.match(/playlist[:/]([^:?/#]+)/i);
    return {
      name: title,
      href: href,
      uri: match ? "spotify:playlist:" + match[1] : ""
    };
  }

  function record(node) {
    state.interceptCount += 1;
    state.lastEvent = {
      time: Date.now(),
      message: "hello world",
      targetLabel: textOf(node).slice(0, 200),
      playlist: readPlaylistIdentity()
    };
    global.__studifyDownloadInterceptorLastEvent = state.lastEvent;
    try {
      console.log("Studify download intercept: hello world", state.lastEvent);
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
  }

  function onClick(event) {
    const node = closestActionNode(event.target);
    if (!isDownloadButton(node)) return;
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
  document.addEventListener("pointerdown", function onPointerDown(event) {
    const node = closestActionNode(event.target);
    if (!isDownloadButton(node)) return;
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") {
      event.stopImmediatePropagation();
    }
    suppressPremiumPopup();
  }, true);

  if (typeof MutationObserver === "function") {
    const observer = new MutationObserver(suppressPremiumPopup);
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  global.__studifyDownloadInterceptor = {
    version: state.version,
    get interceptCount() {
      return state.interceptCount;
    },
    get lastEvent() {
      return state.lastEvent;
    },
    isDownloadButton: isDownloadButton,
    suppressPremiumPopup: suppressPremiumPopup
  };
})(window);
