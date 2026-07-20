(function installStudifyOfflineRoutingState(global) {
  "use strict";

  if (!global || global.__studifyOfflineRoutingState) return;

  function normalize(value) {
    return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function routePlaylistId() {
    let href = String(global.location && global.location.href || "");
    try {
      const historyLocation = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History && global.Spicetify.Platform.History.location;
      href += " " + String(historyLocation && (historyLocation.pathname || historyLocation.href) || "");
    } catch (_) {}
    const match = href.match(/(?:spotify:playlist:|\/playlist\/)([^/?#]+)/i);
    return match ? match[1] : "";
  }

  function createRoutingState(options) {
    const opts = options || {};
    let selection = null;
    let listenerInstalled = false;

    function playlists() {
      const client = opts.client || global.__studifyBackendClient;
      return client && typeof client.getPlaylists === "function" ? client.getPlaylists() : [];
    }

    function resolve(candidate) {
      const client = opts.client || global.__studifyBackendClient;
      const list = playlists();
      const key = client && typeof client.resolvePlaylistKey === "function" ? client.resolvePlaylistKey(candidate || {}) : "";
      const id = routePlaylistId().toLowerCase();
      const wantedName = normalize(candidate && candidate.name);
      return list.find(function match(item) {
        const itemKey = String(item && (item.key || item.uri) || "");
        return key && itemKey === key ||
          id && itemKey.toLowerCase().indexOf(id) >= 0 ||
          wantedName && normalize(item && item.name) === wantedName;
      }) || candidate || null;
    }

    function setSelection(next, notify) {
      selection = resolve(next);
      if (notify !== false && selection && typeof opts.onSelection === "function") opts.onSelection(selection);
      return selection;
    }

    function current() {
      if (selection) return selection;
      const id = routePlaylistId();
      if (id) return setSelection({ key: "spotify:playlist:" + id, uri: "spotify:playlist:" + id }, false);
      const lastOpened = global.__studifyLastOpenedPlaylist;
      if (lastOpened && (lastOpened.name || lastOpened.href)) return setSelection(lastOpened, false);
      const heading = global.document && global.document.querySelector && global.document.querySelector("main h1,h1");
      if (heading && heading.textContent) return setSelection({ name: heading.textContent }, false);
      const cached = playlists();
      return cached.length === 1 ? setSelection(cached[0], false) : null;
    }

    function openByName(name) {
      const wanted = normalize(name);
      if (!wanted) return false;
      const matched = playlists().find(function byName(item) { return normalize(item && item.name) === wanted; });
      if (!matched) return false;
      setSelection(matched);
      const uri = String(matched.uri || matched.key || "");
      const idMatch = uri.match(/playlist[:/]([^/?#]+)/i);
      if (idMatch && global.history && typeof global.history.pushState === "function") {
        global.history.pushState({}, "", "/playlist/" + idMatch[1]);
      }
      return true;
    }

    function installSidebarRouting() {
      if (listenerInstalled || !global.document || !global.document.addEventListener) return;
      listenerInstalled = true;
      global.document.addEventListener("click", function routeCachedSidebarClick(event) {
        if (!opts.isOffline || !opts.isOffline()) return;
        const target = event.target && event.target.closest && event.target.closest("[data-studify-cached-playlist-key]");
        if (!target) return;
        const key = target.getAttribute("data-studify-cached-playlist-key");
        const matched = playlists().find(function byKey(item) { return String(item && (item.key || item.uri) || "") === key; });
        if (!matched) return;
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
        setSelection(matched);
      }, true);
    }

    function load(selectionOverride) {
      const selected = setSelection(selectionOverride || current(), false);
      const client = opts.client || global.__studifyBackendClient;
      if (!selected || !client || typeof client.getPlaylistState !== "function") {
        return Promise.resolve({ playlist: selected || {}, tracks: [], seeded: false });
      }
      return Promise.resolve(client.getPlaylistState(selected));
    }

    return {
      version: "1.0.0",
      current: current,
      installSidebarRouting: installSidebarRouting,
      load: load,
      openByName: openByName,
      playlists: playlists,
      setSelection: setSelection
    };
  }

  global.__studifyOfflineRoutingState = { version: "1.0.0", createRoutingState: createRoutingState };
})(typeof window !== "undefined" ? window : globalThis);
