(function installStudifyNativeSurfaceAdapters(global) {
  "use strict";

  if (!global || global.__studifyNativeSurfaceAdapters) return;

  function visible(node) {
    if (!node) return false;
    if (!node.getBoundingClientRect) return true;
    const rect = node.getBoundingClientRect();
    return Boolean(rect && (rect.width > 0 || rect.height > 0));
  }

  function firstVisible(document, selectors) {
    if (!document || !document.querySelectorAll) return null;
    for (let index = 0; index < selectors.length; index += 1) {
      const nodes = document.querySelectorAll(selectors[index]);
      for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
        if (visible(nodes[nodeIndex])) return nodes[nodeIndex];
      }
    }
    return null;
  }

  function setAttr(node, name, value) {
    if (node && node.setAttribute) node.setAttribute(name, String(value == null ? "" : value));
  }

  function clearAttrs(node, names) {
    if (!node || !node.removeAttribute) return;
    names.forEach(function clear(name) { node.removeAttribute(name); });
  }

  function renderRightPanel(context) {
    const doc = context && context.document || global.document;
    const host = firstVisible(doc, [
      "[data-testid='right-sidebar']",
      "[data-testid='now-playing-view']",
      "[aria-label='Now playing view']",
      ".Root__right-sidebar"
    ]);
    if (!host) return { ok: false, reason: "missing-native-right-panel" };
    const track = context && context.track || null;
    setAttr(host, "data-studify-subjugated", "right-panel");
    setAttr(host, "data-studify-native-right-panel", "true");
    setAttr(host, "data-studify-current-track-key", track && (track.key || track.uri) || "");
    setAttr(host, "data-studify-current-track-title", track && (track.title || track.name) || "");
    setAttr(host, "data-studify-current-track-artists", track && track.artists || "");
    return { ok: true, reason: "ok", host: host };
  }

  function renderSidebar(context) {
    const doc = context && context.document || global.document;
    const host = firstVisible(doc, [
      "[data-testid='Root__nav-bar']",
      "[data-testid='left-sidebar']",
      "nav[aria-label='Your Library']",
      ".Root__nav-bar"
    ]);
    if (!host) return { ok: false, reason: "missing-native-sidebar" };
    const playlists = Array.isArray(context && context.playlists) ? context.playlists : [];
    const candidates = host.querySelectorAll ? host.querySelectorAll("a[href*='/playlist/'],[role='listitem'],[data-testid*='playlist']") : [];
    let mappedCount = 0;
    Array.prototype.forEach.call(candidates, function mapPlaylistNode(node) {
      const text = String(node.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      const href = String(node.getAttribute && node.getAttribute("href") || "");
      const match = playlists.find(function matchPlaylist(playlist) {
        const name = String(playlist && playlist.name || "").trim().toLowerCase();
        const key = String(playlist && (playlist.key || playlist.uri) || "");
        const id = (key.match(/playlist[:/]([^/?#]+)/i) || [])[1] || "";
        return Boolean(name && text.indexOf(name) >= 0 || id && href.indexOf(id) >= 0);
      });
      if (!match) return;
      setAttr(node, "data-studify-cached-playlist-key", match.key || match.uri || "");
      setAttr(node, "data-studify-cached-playlist", "true");
      mappedCount += 1;
    });
    setAttr(host, "data-studify-subjugated", "sidebar");
    setAttr(host, "data-studify-native-sidebar", "true");
    setAttr(host, "data-studify-cached-playlist-count", mappedCount);
    return { ok: true, reason: "ok", host: host, mappedCount: mappedCount };
  }

  function clear(document) {
    const doc = document || global.document;
    if (!doc || !doc.querySelectorAll) return;
    Array.prototype.forEach.call(doc.querySelectorAll("[data-studify-native-right-panel='true']"), function clearRight(node) {
      clearAttrs(node, ["data-studify-subjugated", "data-studify-native-right-panel", "data-studify-current-track-key", "data-studify-current-track-title", "data-studify-current-track-artists"]);
    });
    Array.prototype.forEach.call(doc.querySelectorAll("[data-studify-native-sidebar='true']"), function clearSidebar(node) {
      clearAttrs(node, ["data-studify-subjugated", "data-studify-native-sidebar", "data-studify-cached-playlist-count"]);
    });
    Array.prototype.forEach.call(doc.querySelectorAll("[data-studify-cached-playlist='true']"), function clearPlaylist(node) {
      clearAttrs(node, ["data-studify-cached-playlist", "data-studify-cached-playlist-key"]);
    });
  }

  global.__studifyNativeSurfaceAdapters = {
    version: "1.0.0",
    clear: clear,
    renderRightPanel: renderRightPanel,
    renderSidebar: renderSidebar
  };
})(typeof window !== "undefined" ? window : globalThis);
