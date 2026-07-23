(function installStudifySemanticShared(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.shared) return;

  const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  const visible = (node) => {
    if (!node || typeof node.getBoundingClientRect !== "function") return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = global.getComputedStyle ? global.getComputedStyle(node) : null;
    return !style || (style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0");
  };
  const labelOf = (node) => !node ? "" : [
    node.getAttribute && node.getAttribute("aria-label"),
    node.getAttribute && node.getAttribute("title"),
    node.getAttribute && node.getAttribute("data-testid"),
    node.textContent
  ].filter(Boolean).join(" ");
  const queryVisible = (selectors, root) => {
    const host = root || global.document;
    if (!host || !host.querySelectorAll) return [];
    const seen = new Set();
    const nodes = [];
    (Array.isArray(selectors) ? selectors : [selectors]).forEach((selector) => {
      try {
        Array.from(host.querySelectorAll(selector)).forEach((node) => {
          if (!seen.has(node) && visible(node)) {
            seen.add(node);
            nodes.push(node);
          }
        });
      }
      catch (_) {}
    });
    return nodes;
  };
  const interact = (node, mode) => {
    if (!node) return false;
    if (mode === "hover") {
      node.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true, cancelable: true, view: global }));
      node.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, cancelable: true, view: global }));
      return true;
    }
    ["pointerdown", "mousedown", "mouseup", "click"].forEach((type) => {
      const EventType = type === "pointerdown" && global.PointerEvent ? global.PointerEvent : global.MouseEvent;
      node.dispatchEvent(new EventType(type, { bubbles: true, cancelable: true, view: global, button: 0 }));
    });
    return true;
  };
  const playlistId = (value) => {
    const match = String(value || "").match(/(?:spotify:playlist:|\/playlist\/)([A-Za-z0-9]{22})/);
    return match ? match[1] : "";
  };
  const trackRows = () => queryVisible([
    "[data-studify-track-row='true']",
    "[data-testid='tracklist-row']",
    "[role='row'][aria-rowindex]"
  ]).filter((row) => {
    if (row.hasAttribute && row.hasAttribute("data-studify-track-row")) return true;
    const text = normalize(labelOf(row));
    if (/^(# )?title album|date added|custom order$/.test(text)) return false;
    return Boolean(row.querySelector && row.querySelector("a[href*='/track/'],[data-testid='internal-track-link'],button[aria-label^='Play '],button[aria-label^='Pause '],.main-trackList-duration")) ||
      /\b\d+:\d{2}(?::\d{2})?\b/.test(text);
  });
  const selectors = {
    playPause: ["[data-studify-native-bottom-control='playpause']", "[data-testid='control-button-playpause']", "[data-testid='play-pause-button']"],
    next: ["[data-studify-native-bottom-control='next']", "[data-testid='control-button-skip-forward']", "button[aria-label*='next' i]"],
    previous: ["[data-studify-native-bottom-control='previous']", "[data-testid='control-button-skip-back']", "button[aria-label*='previous' i]"],
    download: ["[data-testid*='download' i]", "button[aria-label*='download' i]", "button[aria-label*='offline' i]", "[data-studify-download-control='true']"],
    modeToggle: ["[data-studify-mode-toggle]"],
    nowPlaying: ["[data-testid='context-item-info-title']", "[data-studify-native-bottom-title='true']"]
  };
  const choose = (selectorsValue, root) => queryVisible(selectorsValue, root)[0] || null;
  const readCache = () => {
    try {
      const raw = global.localStorage && global.localStorage.getItem("studify.playlistDownloadCache.v1");
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && parsed.schemaVersion === 3 ? parsed : { schemaVersion: 3, playlists: {}, songs: {} };
    }
    catch (_) {
      return { schemaVersion: 3, playlists: {}, songs: {} };
    }
  };
  const cacheSummaries = () => {
    const cache = readCache();
    return Object.keys(cache.playlists || {}).map((key) => {
      const playlist = cache.playlists[key] || {};
      const refs = Array.isArray(playlist.tracks) ? playlist.tracks : [];
      const songs = refs.map((ref) => cache.songs && cache.songs[String(ref && (ref.uri || ref.songKey) || ref)]).filter(Boolean);
      return {
        key: String(playlist.uri || key),
        name: String(playlist.name || playlist.title || key),
        kind: String(playlist.kind || (String(playlist.uri || key) === "spotify:collection:tracks" ? "liked-songs" : "playlist")),
        trackCount: refs.length,
        audioTrackCount: songs.filter((song) => Boolean(song.music && song.music.status === "audio" && (song.music.local || song.music.localMediaUrl))).length,
        unavailableTrackCount: Math.max(0, refs.length - songs.filter((song) => Boolean(song.music && song.music.status === "audio" && (song.music.local || song.music.localMediaUrl))).length)
      };
    });
  };
  const sameText = (left, right) => {
    const a = normalize(left);
    const b = normalize(right);
    return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
  };

  modules.shared = {
    normalize,
    visible,
    labelOf,
    queryVisible,
    interact,
    playlistId,
    trackRows,
    selectors,
    choose,
    readCache,
    cacheSummaries,
    sameText
  };
})(window);
