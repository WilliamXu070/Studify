(function installSpotxOfflineFixtureBootstrap(global) {
  "use strict";

  if (!global) return;
  global.__spotxOfflineFixtureModules = global.__spotxOfflineFixtureModules || {};

  function readStoredRuntimeMode(storageKey) {
    try {
      const value = global.sessionStorage && global.sessionStorage.getItem(storageKey);
      return value === "offline" || value === "online" ? value : "";
    } catch (_) {
      return "";
    }
  }

  function resolveInitialRuntimeMode(options) {
    const configured = options && options.configuredRuntimeMode;
    if (configured === "offline" || configured === "online") return configured;
    const stored = readStoredRuntimeMode(options && options.runtimeModeStorageKey || "spotx-lab-runtime-mode");
    if (stored) return stored;
    return options && options.forceOffline === true ? "offline" : "online";
  }

  function values(record) {
    if (!record || typeof record !== "object" || Array.isArray(record)) return [];
    return Object.keys(record).map(function read(key) { return record[key]; });
  }

  function validateSchemaV3(library) {
    const errors = [];
    if (!library || typeof library !== "object" || Array.isArray(library)) {
      errors.push("missing-library");
    } else {
      if (library.schemaVersion !== 3) errors.push("unsupported-schema-version");
      ["playlists", "songs"].forEach(function requireRecord(name) {
        if (!library[name] || typeof library[name] !== "object" || Array.isArray(library[name])) {
          errors.push("missing-" + name);
        }
      });
      values(library.playlists).forEach(function validatePlaylist(playlist) {
        if (!playlist || !playlist.uri) errors.push("playlist-missing-uri");
        if (!playlist || !Array.isArray(playlist.tracks)) errors.push("playlist-missing-tracks");
      });
      values(library.songs).forEach(function validateSong(song) {
        if (!song || !song.uri) errors.push("song-missing-uri");
        if (!song || !song.music || typeof song.music !== "object" || Array.isArray(song.music)) {
          errors.push("song-missing-music");
        }
      });
    }
    return {
      ok: errors.length === 0,
      schemaVersion: library && library.schemaVersion || null,
      errors: Array.from(new Set(errors))
    };
  }

  function materializeLibrary(library) {
    const validation = validateSchemaV3(library);
    if (!validation.ok) return { validation: validation, library: null };
    const playlistsByKey = new Map();
    const playlistKeyByName = new Map();
    const playlistKeyByUri = new Map();
    const songsByUri = new Map();
    const playlistTracksByKey = new Map();

    values(library.playlists).forEach(function indexPlaylist(playlist) {
      const key = String(playlist.uri);
      playlistsByKey.set(key, playlist);
      if (playlist.name) playlistKeyByName.set(String(playlist.name).trim().toLowerCase(), key);
      playlistKeyByUri.set(key, key);
      playlistTracksByKey.set(key, playlist.tracks.slice().sort(function byPosition(a, b) {
        return Number(a && a.position || 0) - Number(b && b.position || 0);
      }));
    });
    values(library.songs).forEach(function indexSong(song) {
      songsByUri.set(String(song.uri), song);
    });

    return {
      validation: validation,
      library: {
        raw: library,
        schemaVersion: 3,
        playlistsByKey: playlistsByKey,
        playlistKeyByName: playlistKeyByName,
        playlistKeyByUri: playlistKeyByUri,
        songsByUri: songsByUri,
        playlistTracksByKey: playlistTracksByKey,
        defaultPlaylistKey: String(Object.keys(library.playlists)[0] || "")
      }
    };
  }

  global.__spotxOfflineFixtureModules.bootstrap = {
    version: "2.0.0",
    materializeLibrary: materializeLibrary,
    readStoredRuntimeMode: readStoredRuntimeMode,
    resolveInitialRuntimeMode: resolveInitialRuntimeMode,
    validateSchemaV3: validateSchemaV3
  };
})(typeof window !== "undefined" ? window : globalThis);
