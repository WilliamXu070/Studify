(function installStudifyNativePlaylistRowsAdapter(global) {
  if (!global || global.__studifyNativePlaylistRowsAdapter && global.__studifyNativePlaylistRowsAdapter.version === "1.1.1") {
    return;
  }

  function setAttr(node, name, value) {
    if (!node || !node.setAttribute) return;
    node.setAttribute(name, String(value == null ? "" : value));
  }

  function removeAttr(node, name) {
    if (node && node.removeAttribute) node.removeAttribute(name);
  }

  function visible(node) {
    if (!node || !node.getBoundingClientRect) return Boolean(node);
    const rect = node.getBoundingClientRect();
    if (!rect) return true;
    return rect.width > 0 || rect.height > 0;
  }

  function normalize(value) {
    return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function trackKey(track) {
    return String(track && (track.key || track.uri || track.trackKey || track.songKey) || "");
  }

  function trackId(value) {
    const text = String(value || "");
    const uri = text.match(/spotify:track:([^/?#\s]+)/i);
    if (uri) return uri[1].toLowerCase();
    const href = text.match(/\/track\/([^/?#\s]+)/i);
    if (href) return href[1].toLowerCase();
    return text.toLowerCase();
  }

  function playable(track) {
    return Boolean(track && track.localDownloadUrl && (track.localDownloadAvailable || track.downloaded || track.downloadStatus === "audio"));
  }

  function metadataAvailable(track) {
    return !track || track.metadataAvailable !== false;
  }

  function findHost(document) {
    if (!document || !document.querySelector) return null;
    const selectors = [
      "[data-testid='playlist-page']",
      "[data-testid='main-view-container']",
      "[data-testid='main']",
      "[role='main']",
      "main",
      "#main-view"
    ];
    for (let index = 0; index < selectors.length; index += 1) {
      try {
        const node = document.querySelector(selectors[index]);
        if (node && visible(node)) return node;
      }
      catch (_) {}
    }
    return null;
  }

  function nativeRows(host) {
    if (!host || !host.querySelectorAll) return [];
    const selectors = [
      "[data-testid='tracklist-row']",
      "[role='row']"
    ];
    const seen = [];
    selectors.forEach(function collect(selector) {
      Array.prototype.forEach.call(host.querySelectorAll(selector), function push(row) {
        if (!row || seen.indexOf(row) >= 0) return;
        if (host.contains && !host.contains(row)) return;
        const label = normalize(row.textContent || row.innerText || "");
        if (/^(# )?title album|date added|custom order|your library|create|recents$/.test(label)) return;
        if (!visible(row)) return;
        seen.push(row);
      });
    });
    return seen;
  }

  function rowUriText(row) {
    const values = [];
    if (!row || !row.getAttribute) return "";
    [
      "data-uri",
      "data-track-uri",
      "data-testid",
      "href",
      "aria-label",
      "title"
    ].forEach(function addAttr(name) {
      const value = row.getAttribute(name);
      if (value) values.push(value);
    });
    if (row.querySelectorAll) {
      Array.prototype.forEach.call(row.querySelectorAll("[href],[data-uri],[data-track-uri]"), function addLink(node) {
        if (!node || !node.getAttribute) return;
        values.push(node.getAttribute("href") || "");
        values.push(node.getAttribute("data-uri") || "");
        values.push(node.getAttribute("data-track-uri") || "");
      });
    }
    return values.join(" ");
  }

  function findByUri(row, tracks, used) {
    const text = rowUriText(row).toLowerCase();
    if (!text) return -1;
    for (let index = 0; index < tracks.length; index += 1) {
      if (used[index]) continue;
      const key = trackKey(tracks[index]);
      if (!key) continue;
      const id = trackId(key);
      if (text.indexOf(key.toLowerCase()) >= 0 || id && text.indexOf(id) >= 0) return index;
    }
    return -1;
  }

  function findByText(row, tracks, used) {
    const text = normalize((row && (row.innerText || row.textContent)) || "");
    if (!text) return -1;
    for (let index = 0; index < tracks.length; index += 1) {
      if (used[index]) continue;
      const track = tracks[index] || {};
      const title = normalize(track.title || track.name || "");
      const artists = normalize(track.artists || (Array.isArray(track.authors) ? track.authors.join(" ") : ""));
      if (!title || text.indexOf(title) < 0) continue;
      if (artists && text.indexOf(artists) < 0) continue;
      return index;
    }
    return -1;
  }

  function mapRows(rows, tracks) {
    const used = {};
    return rows.map(function mapRow(row, rowIndex) {
      let index = findByUri(row, tracks, used);
      let method = "uri";
      if (index < 0) {
        index = findByText(row, tracks, used);
        method = "text";
      }
      if (index < 0) return null;
      used[index] = true;
      return { row: row, track: tracks[index], index: index, method: method };
    }).filter(Boolean);
  }

  function stopNativeEvent(event) {
    if (!event) return;
    event.__studifyPlaylistRowHandled = true;
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
  }

  function rowFromEvent(event) {
    const target = event && event.target;
    if (!target || !target.closest) return null;
    return target.closest("[data-studify-track-row='true']");
  }

  function selectRow(row) {
    const context = row && row.__studifyNativePlaylistRowContext || {};
    if (context.callbacks && typeof context.callbacks.onSelectIndex === "function") {
      context.callbacks.onSelectIndex(context.index, context.track);
      return true;
    }
    if (context.callbacks && typeof context.callbacks.onSelectTrack === "function") {
      context.callbacks.onSelectTrack(context.track);
      return true;
    }
    return false;
  }

  function playRow(row) {
    const context = row && row.__studifyNativePlaylistRowContext || {};
    selectRow(row);
    if (!context.playable) {
      setAttr(row, "data-studify-playback-blocked", "true");
      setAttr(row, "data-studify-blocked-reason", "offline-track-unavailable");
      if (context.callbacks && typeof context.callbacks.onBlockedTrack === "function") {
        context.callbacks.onBlockedTrack(context.index, context.track);
      }
      return false;
    }
    if (context.callbacks && typeof context.callbacks.onPlayIndex === "function") {
      context.callbacks.onPlayIndex(context.index, context.track);
      return true;
    }
    if (context.callbacks && typeof context.callbacks.onPlayTrack === "function") {
      context.callbacks.onPlayTrack(context.track);
      return true;
    }
    return false;
  }

  function installGlobalEventGuard() {
    const adapter = global.__studifyNativePlaylistRowsAdapter;
    if (!adapter || adapter.globalEventGuardInstalled) return;
    adapter.globalEventGuardInstalled = true;
    ["pointerdown", "mousedown", "pointerup", "mouseup"].forEach(function addPressGuard(type) {
      global.addEventListener(type, function onNativeRowPressGuard(event) {
        if (!adapter.offlineActive) return;
        const row = rowFromEvent(event);
        if (!row) return;
        stopNativeEvent(event);
      }, true);
    });
    global.addEventListener("click", function onNativeRowClickGuard(event) {
      if (!adapter.offlineActive) return;
      const row = rowFromEvent(event);
      if (!row) return;
      stopNativeEvent(event);
      selectRow(row);
    }, true);
    global.addEventListener("dblclick", function onNativeRowDoubleClickGuard(event) {
      if (!adapter.offlineActive) return;
      const row = rowFromEvent(event);
      if (!row) return;
      stopNativeEvent(event);
      playRow(row);
    }, true);
  }

  function wireRow(row) {
    if (!row || row.__studifyNativePlaylistRowsWired) return;
    row.__studifyNativePlaylistRowsWired = true;
    row.addEventListener("mouseenter", function onEnter() {
      const context = row.__studifyNativePlaylistRowContext || {};
      if (context.callbacks && typeof context.callbacks.onHoverTrackKey === "function") {
        context.callbacks.onHoverTrackKey(context.trackKey || "");
      }
    }, true);
    row.addEventListener("mouseleave", function onLeave() {
      const context = row.__studifyNativePlaylistRowContext || {};
      if (context.callbacks && typeof context.callbacks.onHoverTrackKey === "function") {
        context.callbacks.onHoverTrackKey("");
      }
    }, true);
    ["pointerdown", "mousedown"].forEach(function addBlocker(type) {
      row.addEventListener(type, function onNativePress(event) {
        if (!global.__studifyNativePlaylistRowsAdapter || !global.__studifyNativePlaylistRowsAdapter.offlineActive) return;
        stopNativeEvent(event);
      }, true);
    });
    row.addEventListener("click", function onNativeClick(event) {
      if (!global.__studifyNativePlaylistRowsAdapter || !global.__studifyNativePlaylistRowsAdapter.offlineActive) return;
      stopNativeEvent(event);
      selectRow(row);
    }, true);
    row.addEventListener("dblclick", function onNativeDoubleClick(event) {
        if (!global.__studifyNativePlaylistRowsAdapter || !global.__studifyNativePlaylistRowsAdapter.offlineActive) return;
        stopNativeEvent(event);
        playRow(row);
    }, true);
  }

  function annotateHost(host, result) {
    setAttr(host, "data-studify-native-playlist-rows", "true");
    if (result.ok) setAttr(host, "data-studify-subjugated", "track-rows");
    else removeAttr(host, "data-studify-subjugated");
    setAttr(host, "data-studify-native-playlist-rows-status", result.ok ? "subjugated" : "failed");
    setAttr(host, "data-studify-native-playlist-rows-reason", result.reason || (result.ok ? "ok" : "unknown"));
    setAttr(host, "data-studify-native-playlist-row-count", result.rowCount || 0);
    setAttr(host, "data-studify-native-playlist-row-mapped-count", result.mappedCount || 0);
  }

  function render(context) {
    context = context || {};
    const document = context.document || global.document;
    const tracks = Array.isArray(context.tracks) ? context.tracks : [];
    if (!tracks.length) return { ok: false, reason: "missing-studify-tracks", rowCount: 0, mappedCount: 0 };
    installGlobalEventGuard();
    const host = findHost(document);
    if (!host) return { ok: false, reason: "missing-native-playlist-host", rowCount: 0, mappedCount: 0 };
    const rows = nativeRows(host);
    if (!rows.length) {
      const result = { ok: false, reason: "missing-native-playlist-rows", host: host, rowCount: 0, mappedCount: 0 };
      annotateHost(host, result);
      return result;
    }
    const mapped = mapRows(rows, tracks);
    if (!mapped.length) {
      const result = { ok: false, reason: "unmapped-native-playlist-rows", host: host, rowCount: rows.length, mappedCount: 0 };
      annotateHost(host, result);
      return result;
    }

    const selectedKey = String(context.selectedTrackKey || "");
    const playingKey = String(context.playingTrackKey || context.playbackCurrentTrackKey || "");
    const playbackIsPlaying = Boolean(context.playbackIsPlaying);
    mapped.forEach(function annotate(entry) {
      const row = entry.row;
      const key = trackKey(entry.track);
      const isPlayable = playable(entry.track);
      setAttr(row, "data-studify-track-row", "true");
      setAttr(row, "data-studify-track-index", entry.index);
      setAttr(row, "data-studify-track-key", key);
      setAttr(row, "data-studify-track-title", entry.track && (entry.track.title || entry.track.name) || "");
      setAttr(row, "data-studify-track-artists", entry.track && (entry.track.artists || (Array.isArray(entry.track.authors) ? entry.track.authors.join(", ") : "")) || "");
      setAttr(row, "data-studify-track-album", entry.track && entry.track.album || "");
      setAttr(row, "data-studify-track-available", isPlayable ? "true" : "false");
      setAttr(row, "data-studify-track-playable", isPlayable ? "true" : "false");
      setAttr(row, "data-studify-track-metadata-available", metadataAvailable(entry.track) ? "true" : "false");
      setAttr(row, "data-studify-selected", selectedKey && key === selectedKey ? "true" : "false");
      setAttr(row, "data-studify-playing-visual", playbackIsPlaying && playingKey && key === playingKey ? "true" : "false");
      setAttr(row, "data-studify-subjugated", "track-row");
      setAttr(row, "data-studify-native-row-map-method", entry.method);
      setAttr(row, "data-studify-date-added-ts", entry.track && entry.track.dateAddedTimestamp || "");
      if (isPlayable) {
        removeAttr(row, "data-studify-playback-blocked");
        removeAttr(row, "data-studify-blocked-reason");
      }
      row.__studifyNativePlaylistRowContext = {
        index: entry.index,
        track: entry.track,
        trackKey: key,
        playable: isPlayable,
        callbacks: context.callbacks || {}
      };
      wireRow(row);
    });

    const result = {
      ok: true,
      reason: "ok",
      host: host,
      rowCount: rows.length,
      mappedCount: mapped.length
    };
    annotateHost(host, result);
    return result;
  }

  function clear(document) {
    document = document || global.document;
    if (!document || !document.querySelectorAll) return false;
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-native-playlist-rows='true'],[data-studify-subjugated='track-rows']"), function clearHost(host) {
      [
        "data-studify-native-playlist-rows",
        "data-studify-subjugated",
        "data-studify-native-playlist-rows-status",
        "data-studify-native-playlist-rows-reason",
        "data-studify-native-playlist-row-count",
        "data-studify-native-playlist-row-mapped-count"
      ].forEach(function clearHostAttr(name) { removeAttr(host, name); });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-studify-subjugated='track-row']"), function clearRow(row) {
      [
        "data-studify-track-row",
        "data-studify-track-index",
        "data-studify-track-key",
        "data-studify-track-title",
        "data-studify-track-artists",
        "data-studify-track-album",
        "data-studify-track-available",
        "data-studify-track-playable",
        "data-studify-track-metadata-available",
        "data-studify-selected",
        "data-studify-playing-visual",
        "data-studify-hovered",
        "data-studify-subjugated",
        "data-studify-native-row-map-method",
        "data-studify-date-added-ts",
        "data-studify-playback-blocked",
        "data-studify-blocked-reason"
      ].forEach(function clearRowAttr(name) { removeAttr(row, name); });
      row.__studifyNativePlaylistRowContext = null;
    });
    return true;
  }

  global.__studifyNativePlaylistRowsAdapter = {
    version: "1.1.1",
    offlineActive: false,
    globalEventGuardInstalled: false,
    findHost: function findNativeHost() { return findHost(global.document); },
    render: render,
    clear: clear
  };
})(typeof window !== "undefined" ? window : globalThis);
