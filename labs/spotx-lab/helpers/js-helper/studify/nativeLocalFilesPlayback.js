(function installStudifyNativeLocalFilesPlayback(global) {
  "use strict";

  const VERSION = "1.8.2";
  if (!global || global.__studifyNativeLocalFiles && global.__studifyNativeLocalFiles.version === VERSION) {
    return;
  }
  if (global.__studifyNativeLocalFiles && typeof global.__studifyNativeLocalFiles.destroy === "function") {
    try { global.__studifyNativeLocalFiles.destroy(); } catch (_) {}
  }

  const state = {
    status: "starting",
    folderPath: "",
    folderPaths: [],
    folderRegistrations: [],
    folderRegistered: false,
    localFilesEnabled: false,
    localFilesEnabledByStudify: false,
    indexedCount: 0,
    mappedCount: 0,
    playableRowCount: 0,
    unavailableRowCount: 0,
    enhancedRowCount: 0,
    currentPlaylistUri: "",
    currentPlaylistKind: "",
    currentTrackCount: 0,
    nativeRoutePrepared: false,
    activePlaylistUri: "",
    activeSourceTrackUri: "",
    activeLocalUri: "",
    lastActivationSurface: "",
    lastTransportAction: "",
    routeBeforeActivation: "",
    routeAfterActivation: "",
    lastContextUri: "",
    lastFailureReason: "",
    lastActivationFailureReason: "",
    refreshCount: 0,
    indexRequestCount: 0,
    folderRescanCount: 0,
    playRequestCount: 0,
    pauseRequestCount: 0,
    resumeRequestCount: 0,
    remotePreflightPauseCount: 0,
    localDeviceTransferCount: 0,
    duplicateSuppressedCount: 0,
    mappingInvalidatedCount: 0,
    presentationAppliedAt: 0,
    presentationApplyCount: 0,
    restrictionObservedAt: 0,
    presentationSuspended: false,
    transportTransition: "",
    offlineRenderSequence: 0,
    renderPending: false,
    lastActionAt: 0,
    lastActionKey: "",
    lastGestureAt: 0,
    lastGestureKey: "",
    playlistHeaderState: "none",
    fullyVisiblePlayableRowCount: 0,
    activeAccentRowCount: 0,
    destroyed: false,
    refreshPromise: null,
    refreshIncludesIndex: false,
    renderTimer: 0,
    bootstrapTimer: 0,
    observer: null,
    historyUnlisten: null,
    localBySource: new Map(),
    sourceByLocal: new Map(),
    playlistStates: new Map(),
    indexedByPath: new Map(),
    playerListeners: [],
    lifecycleListeners: [],
    controlOriginals: new Map(),
    controlledNodes: new Set()
  };

  const ROW_SELECTOR = "[data-testid='tracklist-row'],[role='row'][aria-rowindex]";
  const ENHANCED_SELECTOR = "[data-studify-native-local-row='true']";
  const PLAYLIST_ROOT_SELECTOR = "[data-testid='playlist-page'],[data-testid='main-view-container'],main,[role='main']";
  const PLAYLIST_HEADER_WRAPPER_SELECTOR = ".main-playButton-PlayButton";
  const PLAYLIST_HEADER_BUTTON_SELECTOR = "button[data-encore-id='buttonPrimary'][data-is-icon-only='true']";
  const ROW_CONTROL_SELECTOR = "button[aria-label*='play' i],button[aria-label*='pause' i],button[data-testid*='play' i]";
  // Spotify 1.2.81's own Local Files route uses this internal context URI.
  // The queue items themselves retain their public spotify:local:* URIs.
  const LOCAL_FILES_CONTEXT_URI = "spotify:internal:local-files";

  function runtimeConfig() {
    return global.__studifyEmbeddedFixture && global.__studifyEmbeddedFixture.studifyRuntimeConfig ||
      global.__studifyRuntimeConfig || {};
  }

  function backendClient() {
    return global.__studifyBackendClient || null;
  }

  function localFilesApi() {
    return global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.LocalFilesAPI || null;
  }

  function playerApi() {
    return global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.PlayerAPI || null;
  }

  function connectApi() {
    return global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.ConnectAPI || null;
  }

  function connectTransferApi() {
    return global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.ConnectTransferAPI || null;
  }

  function spotifyPlayer() {
    return global.Spicetify && global.Spicetify.Player || null;
  }

  function mode() {
    try {
      return global.__studifyModeStore && global.__studifyModeStore.get() || "online";
    }
    catch (_) {
      return "online";
    }
  }

  function asArray(value) {
    if (Array.isArray(value)) return value;
    if (value && Array.isArray(value.items)) return value.items;
    if (value && Array.isArray(value.item)) return value.item;
    if (value && Array.isArray(value.tracks)) return value.tracks;
    if (value && value.data) return asArray(value.data);
    return [];
  }

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function decodePath(value) {
    let text = String(value || "").trim();
    if (!text) return "";
    try { text = decodeURIComponent(text); } catch (_) {}
    text = text.replace(/^file:\/{2,3}/i, "");
    if (/^\/[A-Za-z]:[\\/]/.test(text)) text = text.slice(1);
    return text.replace(/\//g, "\\").replace(/\\+/g, "\\").toLowerCase();
  }

  function joinPath(root, relative) {
    const left = String(root || "").replace(/[\\/]+$/, "");
    const right = String(relative || "").replace(/^[\\/]+/, "");
    return decodePath(left + (left && right ? "\\" : "") + right);
  }

  function isAbsolutePath(value) {
    return /^[A-Za-z]:[\\/]/.test(String(value || "")) || /^file:/i.test(String(value || ""));
  }

  function uniquePaths(values) {
    const byNormalized = new Map();
    (values || []).forEach(function add(value) {
      const display = String(value || "").trim().replace(/[\\/]+$/, "");
      const normalized = decodePath(display);
      if (display && normalized && !byNormalized.has(normalized)) byNormalized.set(normalized, display);
    });
    return Array.from(byNormalized.values());
  }

  function configuredLocalRoots(config) {
    return uniquePaths(
      asArray(config && config.localFilesRoots)
        .concat([
          config && config.localMediaRoot,
          config && config.downloadAudioRoot,
          config && config.downloadCacheRoot ? String(config.downloadCacheRoot).replace(/[\\/]+$/, "") + "\\audio" : ""
        ])
    );
  }

  function resolveDeclaredRoot(value, config) {
    const declared = String(value || "").trim();
    if (!declared) return "";
    if (isAbsolutePath(declared)) return declared;
    const key = normalizeText(declared).replace(/[_\s]+/g, "-");
    if (key === "desktop" || key === "desktop-spotify" || key === "local-media") return String(config.localMediaRoot || "");
    if (key === "download-cache" || key === "cache") return String(config.downloadCacheRoot || "");
    if (key === "download-audio" || key === "audio-cache") return String(config.downloadAudioRoot || "");
    return "";
  }

  function canonicalPlaylistUri(value) {
    const raw = String(value || "");
    if (/spotify:collection:tracks/i.test(raw) || /\/collection\/tracks(?:[/?#]|$)/i.test(raw)) return "spotify:collection:tracks";
    const match = raw.match(/(?:spotify:playlist:|\/playlist\/)([A-Za-z0-9]{22})/i);
    return match ? "spotify:playlist:" + match[1] : "";
  }

  function canonicalTrackUri(value) {
    const match = String(value || "").match(/(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})/i);
    return match ? "spotify:track:" + match[1] : "";
  }

  function currentPlaylistUri() {
    try {
      const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
      const locationValue = history && history.location && (history.location.pathname || history.location.href);
      return canonicalPlaylistUri(locationValue || global.location && global.location.href || "");
    }
    catch (_) {
      return canonicalPlaylistUri(global.location && global.location.href || "");
    }
  }

  function downloadCache() {
    const client = backendClient();
    try {
      const cache = client && typeof client.getDownloadCache === "function" ? client.getDownloadCache() : null;
      if (cache && cache.schemaVersion === 3 && cache.playlists && cache.songs) return cache;
    }
    catch (_) {}
    try {
      const raw = global.localStorage && global.localStorage.getItem("studify.playlistDownloadCache.v1");
      const cache = raw ? JSON.parse(raw) : null;
      if (cache && cache.schemaVersion === 3 && cache.playlists && cache.songs) return cache;
    }
    catch (_) {}
    return null;
  }

  function sourceIdentity(track) {
    return String(track && (track.uid || track.rowId || track.id || track.uri) || "");
  }

  function rawContentPath(track) {
    return decodePath(track && (track.contentUri || track.content_uri || track.path || track.filePath || track.file_path) || "");
  }

  function localTrackUri(track) {
    return String(track && (track.uri || track.link || track.trackUri) || "");
  }

  function localTrackPlayable(track) {
    if (!track) return false;
    const playable = track.isPlayable === true || track.playable === true || track.is_playable === true;
    return playable && localTrackUri(track).indexOf("spotify:local") === 0;
  }

  function rawTrackPlayability(track) {
    const metadata = track && track.metadata || {};
    return {
      rawPlayable: metadata.playable === true,
      playableLocalTrack: metadata.playableLocalTrack === true,
      locallyPlayable: metadata.locallyPlayable === true
    };
  }

  function rawTrackPlayable(track) {
    const flags = rawTrackPlayability(track);
    return flags.rawPlayable && flags.playableLocalTrack && flags.locallyPlayable;
  }

  function rawAddTime(track) {
    if (!track) return null;
    if (track.addTime != null) return track.addTime;
    if (track.metadata && track.metadata.addTime != null) return track.metadata.addTime;
    return null;
  }

  function artistNames(song) {
    const values = song && (song.authors || song.artists || song.artistList) || [];
    return (Array.isArray(values) ? values : [values]).map(function name(value) {
      return typeof value === "string" ? value : String(value && value.name || "");
    }).filter(Boolean);
  }

  function sourceArtworkUrl(song) {
    const sourceImage = song && song.image || {};
    const config = runtimeConfig();
    const localArtwork = String(sourceImage.local || "");
    const cacheArtworkBase = String(config.downloadCacheBaseUrl || "").replace(/\/+$/, "");
    if (localArtwork && cacheArtworkBase) {
      return cacheArtworkBase + "/" + localArtwork.replace(/\\/g, "/").replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
    }
    return String(sourceImage.remote || asArray(sourceImage.candidates)[0] || "");
  }

  function queueItem(localTrack, song, sourceUri) {
    // PlayerAPI expects Spotify's own LocalFilesAPI public-track shape. Keep
    // nested fields such as duration untouched; schema-v3 source metadata is
    // retained separately in adapter state and must not mutate this transport
    // object.
    return Object.assign({}, localTrack, { provider: null });
  }

  function sourcePathForSong(song) {
    const music = song && song.music || {};
    if (!music.local || String(music.status || "").toLowerCase() !== "audio") return "";
    const config = runtimeConfig();
    const local = String(music.local || "");
    // Never revive the retired deterministic test tone from a stale cache.
    // Real Soulseek/local media is reconciled by canonical track identity and
    // does not use the studify-test-v3 filename prefix.
    if (/(?:^|[\\/])studify-test-v3-[^\\/]+\.(?:wav|mp3|flac|m4a|ogg|opus|aac|webm)$/i.test(local)) return "";
    if (/^[A-Za-z]:[\\/]/.test(local) || /^file:/i.test(local)) return decodePath(local);
    const declaredRoot = resolveDeclaredRoot(music.localRoot, config);
    if (music.localRoot && !declaredRoot) return "";
    if (declaredRoot) return joinPath(declaredRoot, local);
    if (/^audio[\\/]/i.test(local) && config.downloadCacheRoot) return joinPath(config.downloadCacheRoot, local);
    if (config.localMediaRoot) return joinPath(config.localMediaRoot, local);
    return joinPath(config.downloadCacheRoot || "", local);
  }

  function buildMappings(publicTracks, rawTracks) {
    state.indexedByPath.clear();
    const publicByIdentity = new Map();
    publicTracks.forEach(function indexPublic(track) {
      const identity = sourceIdentity(track);
      if (!identity) return;
      if (publicByIdentity.has(identity)) {
        publicByIdentity.set(identity, { ambiguous: true });
        return;
      }
      publicByIdentity.set(identity, track);
    });
    rawTracks.forEach(function indexRaw(rawTrack) {
      const identity = sourceIdentity(rawTrack);
      const localTrack = publicByIdentity.get(identity);
      const path = rawContentPath(rawTrack);
      const rawFlags = rawTrackPlayability(rawTrack);
      if (!identity || !path || !localTrack || localTrack.ambiguous || !localTrackPlayable(localTrack) || !rawTrackPlayable(rawTrack)) return;
      const validation = Object.assign({
        publicPlayable: true,
      }, rawFlags, {
        normalizedPath: path,
        uid: String(localTrack.uid || localTrack.rowId || ""),
        rowId: String(rawTrack.rowId || rawTrack.uid || ""),
        identity: String(identity || sourceIdentity(localTrack) || ""),
        localUri: localTrackUri(localTrack),
        addTime: rawAddTime(rawTrack)
      });
      const existing = state.indexedByPath.get(path);
      if (existing) {
        state.indexedByPath.set(path, { ambiguous: true, tracks: [existing.localTrack || existing, localTrack] });
      }
      else {
        state.indexedByPath.set(path, { localTrack: localTrack, rawTrack: rawTrack, path: path, validation: validation });
      }
    });
    state.indexedCount = state.indexedByPath.size;
  }

  function buildPlaylistStates() {
    state.localBySource.clear();
    state.sourceByLocal.clear();
    state.playlistStates.clear();
    const cache = downloadCache();
    if (!cache) throw new Error("schema-v3-download-cache-unavailable");
    Object.keys(cache.playlists || {}).forEach(function mapPlaylist(key) {
      const playlist = cache.playlists[key] || {};
      const uri = canonicalPlaylistUri(playlist.uri || key);
      if (!uri || !Array.isArray(playlist.tracks)) return;
      const tracks = playlist.tracks.map(function mapReference(reference, index) {
        const sourceUri = canonicalTrackUri(reference && (reference.uri || reference.songKey) || reference);
        const song = cache.songs && cache.songs[sourceUri] || {};
        const music = song.music || {};
        const path = sourcePathForSong(song);
        const indexed = path && state.indexedByPath.get(path);
        const playable = Boolean(indexed && !indexed.ambiguous && indexed.localTrack);
        const item = playable ? queueItem(indexed.localTrack, song, sourceUri) : null;
        if (playable) {
          state.localBySource.set(sourceUri, {
            sourceUri: sourceUri,
            localTrack: indexed.localTrack,
            rawTrack: indexed.rawTrack,
            item: item,
            song: song,
            path: path,
            validation: Object.assign({ sourceUri: sourceUri }, indexed.validation)
          });
          state.sourceByLocal.set(localTrackUri(indexed.localTrack), sourceUri);
        }
        return {
          index: index,
          sourceUri: sourceUri,
          title: String(song.name || song.title || ""),
          artists: artistNames(song),
          album: typeof song.album === "string" ? song.album : String(song.album && song.album.name || ""),
          playable: playable,
          localUri: playable ? localTrackUri(indexed.localTrack) : "",
          path: playable ? path : "",
          relativePath: String(music.local || ""),
          localRoot: resolveDeclaredRoot(music.localRoot, runtimeConfig()) || "",
          durationMs: Number(song.lengthMs || song.durationMs || music.durationMs || 0) || null,
          artworkIdentity: String(music.artworkIdentity || song.image && (song.image.local || song.image.remote) || ""),
          artworkUrl: String(item && (item.imageUrl || item.images && item.images[0] && item.images[0].url) || ""),
          item: item,
          reason: playable ? "" : path ? indexed && indexed.ambiguous ? "ambiguous-local-file" : "local-file-not-indexed" : "metadata-only"
        };
      }).filter(function valid(track) { return Boolean(track.sourceUri); });
      state.playlistStates.set(uri, {
        playlistUri: uri,
        name: String(playlist.name || ""),
        kind: String(playlist.kind || (uri === "spotify:collection:tracks" ? "liked-songs" : "playlist")),
        tracks: tracks,
        queueItems: tracks.filter(function available(track) { return track.playable; }).map(function item(track) { return track.item; }),
        mappedCount: tracks.filter(function available(track) { return track.playable; }).length,
        unavailableCount: tracks.filter(function unavailable(track) { return !track.playable; }).length
      });
    });
    state.mappedCount = state.localBySource.size;
  }

  function rebuildMappings(publicTracks, rawTracks) {
    const previousSources = new Set(state.localBySource.keys());
    buildMappings(publicTracks, rawTracks);
    buildPlaylistStates();
    previousSources.forEach(function countInvalidated(sourceUri) {
      if (!state.localBySource.has(sourceUri)) state.mappingInvalidatedCount += 1;
    });
  }

  async function queryAndRebuildMappings(api) {
    const publicTracks = asArray(await Promise.resolve(api.getTracks()));
    const rawTracks = asArray(await Promise.resolve(api._client.getTracks({ query: {} })));
    rebuildMappings(publicTracks, rawTracks);
    return { publicTracks: publicTracks, rawTracks: rawTracks };
  }

  async function requestNativeIndex(api) {
    if (!api || !api._client || typeof api._client.notifyDefaultSources !== "function") {
      throw new Error("spotify-local-files-index-trigger-unavailable");
    }
    await Promise.resolve(api._client.notifyDefaultSources({}));
    state.indexRequestCount += 1;
  }

  function invalidateSourceMapping(sourceUri) {
    const source = canonicalTrackUri(sourceUri);
    const mapping = state.localBySource.get(source);
    if (!mapping) return false;
    const indexed = state.indexedByPath.get(mapping.path);
    if (indexed && !indexed.ambiguous && localTrackUri(indexed.localTrack) === localTrackUri(mapping.localTrack)) {
      state.indexedByPath.delete(mapping.path);
    }
    state.mappingInvalidatedCount += 1;
    buildPlaylistStates();
    return true;
  }

  function sourcePath(value) {
    return decodePath(value && (value.path || value.folder || value.uri || value.location || value.source) || value);
  }

  function mappedLocalRoots() {
    const cache = downloadCache();
    const config = runtimeConfig();
    const roots = [];
    Object.keys(cache && cache.songs || {}).forEach(function addSongRoot(key) {
      const song = cache.songs[key] || {};
      const music = song.music || {};
      if (String(music.status || "").toLowerCase() !== "audio" || !music.local) return;
      const declared = resolveDeclaredRoot(music.localRoot, config);
      if (declared) roots.push(declared);
    });
    return uniquePaths(roots);
  }

  async function ensureFolders(api) {
    const config = runtimeConfig();
    state.folderPaths = uniquePaths(configuredLocalRoots(config).concat(mappedLocalRoots()));
    state.folderPath = state.folderPaths[0] || "";
    state.folderRegistrations = [];
    if (!state.folderPaths.length) throw new Error("local-files-roots-unconfigured");
    if (typeof api.getIsEnabled === "function") {
      state.localFilesEnabled = (await Promise.resolve(api.getIsEnabled())) === true;
      if (!state.localFilesEnabled) throw new Error("spotify-local-files-disabled");
    }
    else {
      state.localFilesEnabled = true;
    }
    let sources = [];
    if (typeof api.getSources === "function") {
      try {
        const response = await Promise.resolve(api.getSources());
        sources = asArray(response).concat(asArray(response && response.folders), asArray(response && response.defaultSources));
      }
      catch (_) {}
    }
    for (const folderPath of state.folderPaths) {
      const wanted = decodePath(folderPath);
      let registered = sources.some(function same(source) { return sourcePath(source) === wanted; });
      const alreadyRegistered = registered;
      if (!registered) {
        if (typeof api.addFolder !== "function") throw new Error("local-files-add-folder-unavailable");
        await Promise.resolve(api.addFolder({ path: folderPath }));
        if (typeof api.getSources === "function") {
          const updated = await Promise.resolve(api.getSources());
          sources = asArray(updated).concat(asArray(updated && updated.folders), asArray(updated && updated.defaultSources));
          registered = sources.some(function same(source) { return sourcePath(source) === wanted; });
          if (!registered) throw new Error("local-files-folder-registration-not-confirmed");
        }
        else {
          registered = true;
        }
      }
      state.folderRegistrations.push({ path: folderPath, normalizedPath: wanted, registered: registered, alreadyRegistered: alreadyRegistered });
    }
    state.folderRegistered = state.folderRegistrations.length === state.folderPaths.length && state.folderRegistrations.every(function registered(entry) { return entry.registered; });
  }

  function scopedControlSelectors(prefix) {
    return ROW_CONTROL_SELECTOR.split(",").map(function scope(selector) { return prefix + " " + selector; }).join(",");
  }

  function ensureStyle() {
    if (global.document.getElementById("studify-native-local-files-style")) return;
    const style = global.document.createElement("style");
    style.id = "studify-native-local-files-style";
    style.textContent = [
      "[data-studify-native-local-row='true'][data-studify-native-local-playable='true']{opacity:1!important;pointer-events:auto!important;}",
      "[data-studify-native-local-row='true'][data-studify-native-local-playable='true'].main-trackList-disabled .main-trackList-rowSectionStart>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'].main-trackList-disabled .main-trackList-rowSectionIndex>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'].main-trackList-disabled .main-trackList-rowSectionVariable>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'].main-trackList-disabled .main-trackList-rowSectionEnd>:not([data-encore-id='buttonTertiary']){opacity:1!important;}",
      "[data-studify-native-local-row='true'][data-studify-native-local-playable='true'] .main-trackList-disabled .main-trackList-rowSectionStart>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'] .main-trackList-disabled .main-trackList-rowSectionIndex>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'] .main-trackList-disabled .main-trackList-rowSectionVariable>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'] .main-trackList-disabled .main-trackList-rowSectionEnd>:not([data-encore-id='buttonTertiary']){opacity:1!important;}",
      scopedControlSelectors("[data-studify-native-local-row='true'][data-studify-native-local-playable='true']") + "{pointer-events:auto!important;}",
      [
        "[data-studify-native-local-row='true'][data-studify-native-local-playable='true']:hover",
        "[data-studify-native-local-row='true'][data-studify-native-local-playable='true']:focus-within",
        "[data-studify-native-local-row='true'][data-studify-native-local-playing='true']",
        "[data-studify-native-local-row='true'][data-studify-native-local-paused='true']"
      ].map(scopedControlSelectors).join(",") + "{opacity:1!important;visibility:visible!important;}",
      "[data-studify-native-local-row='true'][data-studify-native-local-playable='false']{opacity:.45!important;}",
      "[data-studify-native-local-row='true'][data-studify-native-local-playing='true'] .main-trackList-rowMarker,[data-studify-native-local-row='true'][data-studify-native-local-playing='true'] .main-trackList-rowMainContentTitle,[data-studify-native-local-row='true'][data-studify-native-local-paused='true'] .main-trackList-rowMarker,[data-studify-native-local-row='true'][data-studify-native-local-paused='true'] .main-trackList-rowMainContentTitle{color:var(--text-bright-accent)!important;}",
      "[data-studify-native-local-control-state='pause']{position:relative!important;}",
      "[data-studify-native-local-control-state='pause'] svg{visibility:hidden!important;}",
      "[data-studify-native-local-control-state='pause']::after{content:'';position:absolute;left:50%;top:50%;width:12px;height:14px;transform:translate(-50%,-50%);background:linear-gradient(to right,currentColor 0 4px,transparent 4px 8px,currentColor 8px 12px);pointer-events:none;}"
    ].join("\n");
    global.document.head.appendChild(style);
  }

  function rememberControl(control) {
    if (!control || state.controlOriginals.has(control)) return;
    state.controlOriginals.set(control, {
      ariaLabel: control.hasAttribute && control.hasAttribute("aria-label") ? control.getAttribute("aria-label") : null,
      title: control.hasAttribute && control.hasAttribute("title") ? control.getAttribute("title") : null
    });
    state.controlledNodes.add(control);
  }

  function restoreControl(control) {
    const original = state.controlOriginals.get(control);
    if (!control || !original) return;
    if (original.ariaLabel === null) control.removeAttribute("aria-label");
    else control.setAttribute("aria-label", original.ariaLabel);
    if (original.title === null) control.removeAttribute("title");
    else control.setAttribute("title", original.title);
    [
      "data-studify-native-local-control",
      "data-studify-native-local-control-state",
      "data-studify-native-local-control-source-uri",
      "data-studify-native-local-control-playlist-uri"
    ].forEach(function remove(name) { control.removeAttribute(name); });
    state.controlOriginals.delete(control);
    state.controlledNodes.delete(control);
  }

  function restoreControls() {
    Array.from(state.controlledNodes).forEach(restoreControl);
    state.playlistHeaderState = "none";
  }

  function setAttributeIfChanged(node, name, value) {
    if (!node || !node.getAttribute || !node.setAttribute) return false;
    const next = String(value);
    if (node.getAttribute(name) === next) return false;
    node.setAttribute(name, next);
    return true;
  }

  function setControlPresentation(control, kind, nextState, label, sourceUri, playlistUri) {
    if (!control) return;
    rememberControl(control);
    setAttributeIfChanged(control, "data-studify-native-local-control", kind);
    setAttributeIfChanged(control, "data-studify-native-local-control-state", nextState);
    setAttributeIfChanged(control, "data-studify-native-local-control-source-uri", sourceUri || "");
    setAttributeIfChanged(control, "data-studify-native-local-control-playlist-uri", playlistUri || "");
    if (label) {
      setAttributeIfChanged(control, "aria-label", label);
      setAttributeIfChanged(control, "title", label);
    }
  }

  function beginTransportTransition(action) {
    state.presentationSuspended = true;
    state.transportTransition = String(action || "transport");
    if (state.renderTimer) {
      global.clearTimeout(state.renderTimer);
      state.renderTimer = 0;
      state.renderPending = true;
    }
  }

  async function finishTransportTransition(applyPresentation) {
    const renderPending = state.renderPending;
    state.presentationSuspended = false;
    state.transportTransition = "";
    state.renderPending = false;
    if (!applyPresentation) return false;
    const expectedPlaylistUri = state.activePlaylistUri || state.currentPlaylistUri || currentPlaylistUri();
    const routeMatches = !expectedPlaylistUri || currentPlaylistUri() === canonicalPlaylistUri(expectedPlaylistUri);
    if (!playlistRoot() || !routeMatches) {
      state.lastFailureReason = "native-playlist-host-pending";
      scheduleRender(80);
      return false;
    }
    const result = renderRows({ confirmedPresentation: true });
    if (renderPending && (!result || !result.presentationApplied)) scheduleRender(80);
    return Boolean(result && result.presentationApplied);
  }

  function cancelTransportTransition() {
    state.presentationSuspended = false;
    state.transportTransition = "";
    state.renderPending = false;
  }

  function playlistRoot() {
    return global.document.querySelector(PLAYLIST_ROOT_SELECTOR) || null;
  }

  function nextRenderFrame() {
    return new Promise(function wait(resolve) {
      let settled = false;
      function finish() {
        if (settled) return;
        settled = true;
        resolve();
      }
      // requestAnimationFrame can be throttled indefinitely when the Spotify
      // window is backgrounded. The timer keeps attached tests and manual
      // activation deterministic while still yielding a React render turn.
      global.setTimeout(finish, 32);
      if (typeof global.requestAnimationFrame === "function") {
        global.requestAnimationFrame(finish);
      }
    });
  }

  async function waitForStablePlaylistHost(expectedPlaylistUri, maxFrames) {
    const expected = canonicalPlaylistUri(expectedPlaylistUri || currentPlaylistUri());
    let previous = playlistRoot();
    let stableFrames = 0;
    const limit = Math.max(2, Number(maxFrames || 8));
    for (let index = 0; index < limit; index += 1) {
      await nextRenderFrame();
      if (state.destroyed || mode() !== "offline") return false;
      const current = playlistRoot();
      const routeMatches = !expected || currentPlaylistUri() === expected;
      if (current && routeMatches && current === previous) stableFrames += 1;
      else stableFrames = 0;
      previous = current;
      if (stableFrames >= 2) return true;
    }
    return false;
  }

  function playlistHeaderButton() {
    const root = playlistRoot();
    if (!root) return null;
    const wrapper = root.querySelector(PLAYLIST_HEADER_WRAPPER_SELECTOR);
    if (!wrapper) return null;
    const button = wrapper.querySelector(PLAYLIST_HEADER_BUTTON_SELECTOR);
    if (!button || !wrapper.contains(button)) return null;
    if (button.getAttribute("data-encore-id") !== "buttonPrimary" || button.getAttribute("data-is-icon-only") !== "true") return null;
    const label = normalizeText(button.getAttribute("aria-label") || button.getAttribute("title") || "");
    return /^(play|pause)(\s|$)/.test(label) ? button : null;
  }

  function rowControl(row) {
    return row && row.querySelector ? row.querySelector(ROW_CONTROL_SELECTOR) : null;
  }

  function visualDescendants(row) {
    if (!row || !row.querySelectorAll) return [];
    const exact = Array.prototype.slice.call(row.querySelectorAll(".main-trackList-rowSectionStart>*,.main-trackList-rowSectionIndex>*,.main-trackList-rowSectionVariable>*,.main-trackList-rowSectionEnd>*")).filter(function spotifyDims(node) {
      return node.getAttribute("data-encore-id") !== "buttonTertiary";
    });
    if (exact.length) return exact;
    return Array.prototype.slice.call(row.querySelectorAll(".main-trackList-rowMarker,.main-trackList-rowImage,.main-trackList-rowMainContent,.main-trackList-rowMainContentTitle,.main-trackList-duration"));
  }

  function updateVisualDiagnostics() {
    const playable = Array.prototype.slice.call(global.document.querySelectorAll(ENHANCED_SELECTOR)).filter(function available(row) {
      return row.getAttribute("data-studify-native-local-playable") === "true";
    });
    state.fullyVisiblePlayableRowCount = playable.filter(function visible(row) {
      if (typeof global.getComputedStyle !== "function") return true;
      const nodes = visualDescendants(row);
      return nodes.length > 0 && nodes.every(function opaque(node) {
        const opacity = Number(global.getComputedStyle(node).opacity);
        return !Number.isFinite(opacity) || opacity >= 0.99;
      });
    }).length;
    state.activeAccentRowCount = playable.filter(function active(row) {
      return row.getAttribute("data-studify-native-local-playing") === "true" || row.getAttribute("data-studify-native-local-paused") === "true";
    }).length;
  }

  function clearEnhancements() {
    restoreControls();
    Array.prototype.forEach.call(global.document.querySelectorAll(ENHANCED_SELECTOR), function clear(row) {
      [
        "data-studify-native-local-row",
        "data-studify-native-local-playable",
        "data-studify-native-local-source-uri",
        "data-studify-native-local-uri",
        "data-studify-native-local-playing",
        "data-studify-native-local-paused",
        "data-studify-native-local-map-method",
        "data-studify-native-local-unavailable-reason"
      ].forEach(function remove(name) { row.removeAttribute(name); });
    });
    state.playableRowCount = 0;
    state.unavailableRowCount = 0;
    state.enhancedRowCount = 0;
    state.fullyVisiblePlayableRowCount = 0;
    state.activeAccentRowCount = 0;
  }

  function rowIdentityText(row) {
    const values = [];
    ["data-uri", "data-track-uri", "href", "aria-label", "title"].forEach(function add(name) {
      const value = row.getAttribute && row.getAttribute(name);
      if (value) values.push(value);
    });
    Array.prototype.forEach.call(row.querySelectorAll && row.querySelectorAll("[href],[data-uri],[data-track-uri]") || [], function addNode(node) {
      values.push(node.getAttribute("href") || "", node.getAttribute("data-uri") || "", node.getAttribute("data-track-uri") || "");
    });
    return values.join(" ");
  }

  function mapNativeRows(rows, playlistState) {
    const used = new Set();
    return rows.map(function mapRow(row) {
      const identity = rowIdentityText(row);
      let candidates = playlistState.tracks.filter(function uriMatch(track) {
        return !used.has(track.sourceUri) && (identity.indexOf(track.sourceUri) >= 0 || identity.indexOf(track.sourceUri.split(":").pop()) >= 0);
      });
      let method = "uri";
      if (candidates.length !== 1) {
        const text = normalizeText(row.textContent || row.innerText || "");
        candidates = playlistState.tracks.filter(function textMatch(track) {
          if (used.has(track.sourceUri)) return false;
          const title = normalizeText(track.title);
          if (!title || text.indexOf(title) < 0) return false;
          const artists = track.artists.map(normalizeText).filter(Boolean);
          return !artists.length || artists.some(function artist(name) { return text.indexOf(name) >= 0; });
        });
        method = "text";
      }
      if (candidates.length !== 1) return null;
      used.add(candidates[0].sourceUri);
      return { row: row, track: candidates[0], method: method };
    }).filter(Boolean);
  }

  function nativeRows() {
    const root = playlistRoot() || global.document;
    return Array.prototype.slice.call(root.querySelectorAll(ROW_SELECTOR)).filter(function trackRow(row) {
      const text = normalizeText(row.textContent || "");
      return text && !/^(# )?title album|date added|custom order$/.test(text);
    });
  }

  function playerSnapshot() {
    const player = spotifyPlayer();
    let item = null;
    let playing = false;
    try { item = player && player.data && player.data.item || null; } catch (_) {}
    try { playing = Boolean(player && typeof player.isPlaying === "function" ? player.isPlaying() : player && player.data && player.data.isPaused === false); } catch (_) {}
    const restriction = String(item && item.metadata && item.metadata.availability_restrictions || "");
    return { localUri: localTrackUri(item), playing: playing, restriction: restriction };
  }

  function observeLocalFileRestriction(sourceUri) {
    const affectedSourceUri = canonicalTrackUri(sourceUri || state.activeSourceTrackUri);
    state.restrictionObservedAt = Date.now();
    state.lastFailureReason = "spotify-local-file-not-found";
    state.lastActivationFailureReason = "spotify-local-file-not-found";
    state.lastTransportAction = "failed";
    invalidateSourceMapping(affectedSourceUri);
    if (affectedSourceUri && affectedSourceUri === state.activeSourceTrackUri) {
      state.activePlaylistUri = "";
      state.activeSourceTrackUri = "";
      state.activeLocalUri = "";
      state.lastContextUri = "";
    }
    Array.prototype.forEach.call(global.document.querySelectorAll(ENHANCED_SELECTOR), function clearRejectedRow(row) {
      const rejected = row.getAttribute("data-studify-native-local-source-uri") === affectedSourceUri;
      setAttributeIfChanged(row, "data-studify-native-local-playing", "false");
      setAttributeIfChanged(row, "data-studify-native-local-paused", "false");
      if (!rejected) return;
      setAttributeIfChanged(row, "data-studify-native-local-playable", "false");
      setAttributeIfChanged(row, "data-studify-native-local-uri", "");
      setAttributeIfChanged(row, "data-studify-native-local-unavailable-reason", "spotify-local-file-not-found");
      const control = rowControl(row);
      setControlPresentation(control, "row", "play", "Play downloaded track", affectedSourceUri, state.currentPlaylistUri);
    });
    syncPlaylistHeader({ localUri: "", playing: false, restriction: "" });
    updateVisualDiagnostics();
  }

  function playlistOwnsLocalUri(playlistUri, localUri) {
    const playlistState = state.playlistStates.get(playlistUri);
    return Boolean(playlistState && localUri && playlistState.tracks.some(function owns(track) { return track.localUri === localUri; }));
  }

  function syncPlaylistHeader(snapshot) {
    const uri = currentPlaylistUri();
    const playlistState = state.playlistStates.get(uri);
    const button = playlistHeaderButton();
    if (!button) {
      state.playlistHeaderState = "none";
      return;
    }
    if (!playlistState || !playlistState.mappedCount) {
      setControlPresentation(button, "playlist-header", "unavailable", "", "", uri);
      state.playlistHeaderState = "unavailable";
      return;
    }
    const ownsActiveContext = state.activePlaylistUri === uri && playlistOwnsLocalUri(uri, snapshot.localUri || state.activeLocalUri);
    const nextState = ownsActiveContext && snapshot.playing ? "pause" : "play";
    const verb = nextState === "pause" ? "Pause " : "Play ";
    setControlPresentation(button, "playlist-header", nextState, verb + (playlistState.name || "playlist"), "", uri);
    state.playlistHeaderState = nextState;
  }

  function syncPlayingRows(options) {
    if (state.presentationSuspended) return false;
    const snapshot = playerSnapshot();
    const sourceUri = state.sourceByLocal.get(snapshot.localUri) || (snapshot.localUri === state.activeLocalUri ? state.activeSourceTrackUri : "");
    if (/local_file_not_found/i.test(snapshot.restriction)) {
      observeLocalFileRestriction(sourceUri);
      return false;
    }
    if (sourceUri) {
      state.activeSourceTrackUri = sourceUri;
      state.activeLocalUri = snapshot.localUri;
    }
    if (snapshot.localUri && state.activePlaylistUri && !playlistOwnsLocalUri(state.activePlaylistUri, snapshot.localUri)) {
      state.activePlaylistUri = "";
    }
    Array.prototype.forEach.call(global.document.querySelectorAll(ENHANCED_SELECTOR), function sync(row) {
      const same = Boolean(sourceUri && row.getAttribute("data-studify-native-local-source-uri") === sourceUri);
      setAttributeIfChanged(row, "data-studify-native-local-playing", same && snapshot.playing ? "true" : "false");
      setAttributeIfChanged(row, "data-studify-native-local-paused", same && !snapshot.playing ? "true" : "false");
      if (row.getAttribute("data-studify-native-local-playable") === "true") {
        const control = rowControl(row);
        const playlistState = state.playlistStates.get(state.currentPlaylistUri);
        const trackState = playlistState && playlistState.tracks.find(function matches(track) {
          return track.sourceUri === row.getAttribute("data-studify-native-local-source-uri");
        });
        const title = String(trackState && trackState.title || "Downloaded track");
        setControlPresentation(
          control,
          "row",
          same && snapshot.playing ? "pause" : "play",
          (same && snapshot.playing ? "Pause " : "Play ") + title,
          row.getAttribute("data-studify-native-local-source-uri"),
          state.currentPlaylistUri
        );
      }
    });
    syncPlaylistHeader(snapshot);
    updateVisualDiagnostics();
    if (options && options.confirmedPresentation) {
      state.presentationAppliedAt = Date.now();
      state.presentationApplyCount += 1;
    }
    return true;
  }

  function renderRows(options) {
    if (state.destroyed) return { ok: false, reason: "destroyed" };
    if (state.presentationSuspended) {
      state.renderPending = true;
      return { ok: true, reason: "transport-transition", mappedCount: state.enhancedRowCount, presentationApplied: false };
    }
    clearEnhancements();
    if (mode() !== "offline") return { ok: true, reason: "online", mappedCount: 0 };
    const uri = currentPlaylistUri();
    state.currentPlaylistUri = uri;
    const playlistState = state.playlistStates.get(uri);
    state.currentPlaylistKind = playlistState && playlistState.kind || "";
    state.currentTrackCount = playlistState && playlistState.tracks.length || 0;
    state.nativeRoutePrepared = false;
    if (!playlistState) {
      state.lastFailureReason = uri ? "playlist-not-cached" : "not-on-playlist-route";
      return { ok: false, reason: state.lastFailureReason, mappedCount: 0 };
    }
    ensureStyle();
    const rows = nativeRows();
    if (!rows.length) {
      state.lastFailureReason = "native-route-unavailable";
      return { ok: false, reason: state.lastFailureReason, mappedCount: 0 };
    }
    state.nativeRoutePrepared = true;
    const mapped = mapNativeRows(rows, playlistState);
    mapped.forEach(function annotate(entry) {
      const row = entry.row;
      const track = entry.track;
      row.setAttribute("data-studify-native-local-row", "true");
      row.setAttribute("data-studify-native-local-playable", track.playable ? "true" : "false");
      row.setAttribute("data-studify-native-local-source-uri", track.sourceUri);
      row.setAttribute("data-studify-native-local-uri", track.localUri || "");
      row.setAttribute("data-studify-native-local-map-method", entry.method);
      row.setAttribute("data-studify-native-local-unavailable-reason", track.reason || "");
    });
    state.playableRowCount = mapped.filter(function playable(entry) { return entry.track.playable; }).length;
    state.unavailableRowCount = mapped.filter(function unavailable(entry) { return !entry.track.playable; }).length;
    state.enhancedRowCount = mapped.length;
    state.lastFailureReason = mapped.length ? "" : "native-rows-unmapped";
    const presentationApplied = syncPlayingRows(options);
    return { ok: mapped.length > 0, reason: state.lastFailureReason || "ok", mappedCount: mapped.length, presentationApplied: presentationApplied };
  }

  function scheduleRender(delay) {
    if (state.presentationSuspended) {
      state.renderPending = true;
      return;
    }
    // React can mutate Spotify's playlist continuously while the renderer is
    // backgrounded. A trailing debounce can therefore starve forever; keep the
    // first scheduled render and let renderRows clean up/reapply idempotently.
    if (state.renderTimer) return;
    state.renderTimer = global.setTimeout(function renderLater() {
      state.renderTimer = 0;
      if (state.presentationSuspended) {
        state.renderPending = true;
        return;
      }
      renderRows();
    }, Number(delay || 80));
  }

  async function refresh(options) {
    if (state.destroyed) return getState();
    if (state.refreshPromise) {
      const needsIndex = Boolean(options && options.requestIndex === true && !state.refreshIncludesIndex);
      const needsMappingWait = Boolean(options && Array.isArray(options.waitForSourceUris) && options.waitForSourceUris.length);
      const strongerRequest = needsIndex || needsMappingWait;
      if (strongerRequest) {
        const replayOptions = Object.assign({}, options || {}, { requestIndex: needsIndex });
        return state.refreshPromise.then(function replayStrongRefresh() { return refresh(replayOptions); });
      }
      return state.refreshPromise;
    }
    state.refreshIncludesIndex = Boolean(options && options.requestIndex === true);
    state.refreshPromise = (async function doRefresh() {
      state.status = "refreshing";
      state.lastFailureReason = "";
      const api = localFilesApi();
      if (!api || typeof api.getTracks !== "function" || !api._client || typeof api._client.getTracks !== "function") {
        throw new Error("spotify-local-files-api-unavailable");
      }
      await ensureFolders(api);
      if (options && options.requestIndex === true) await requestNativeIndex(api);
      const deadline = Date.now() + Math.max(0, Number(options && options.timeoutMs || 0));
      const wanted = new Set(options && Array.isArray(options.waitForSourceUris) ? options.waitForSourceUris.map(canonicalTrackUri).filter(Boolean) : []);
      do {
        await queryAndRebuildMappings(api);
        const allWanted = !wanted.size || Array.from(wanted).every(function mapped(uri) { return state.localBySource.has(uri); });
        if (allWanted || Date.now() >= deadline) break;
        await new Promise(function wait(resolve) { global.setTimeout(resolve, 250); });
      } while (Date.now() < deadline);
      state.refreshCount += 1;
      state.status = "ready";
      renderRows();
      return getState();
    })().catch(function failed(error) {
      state.status = "failed";
      state.lastFailureReason = error && error.message || String(error);
      clearEnhancements();
      return getState();
    }).finally(function done() {
      state.refreshPromise = null;
      state.refreshIncludesIndex = false;
    });
    return state.refreshPromise;
  }

  function getPlaylistState(playlistUri) {
    const uri = canonicalPlaylistUri(playlistUri || currentPlaylistUri());
    const playlistState = state.playlistStates.get(uri);
    if (!playlistState) return { playlistUri: uri, tracks: [], queueItems: [], mappedCount: 0, unavailableCount: 0 };
    return {
      playlistUri: playlistState.playlistUri,
      name: playlistState.name,
      kind: playlistState.kind,
      tracks: playlistState.tracks.map(function snapshot(track) {
        return {
          sourceUri: track.sourceUri,
          title: track.title,
          artists: track.artists.slice(),
          album: track.album,
          playable: track.playable,
          localUri: track.localUri,
          path: track.path,
          relativePath: track.relativePath,
          localRoot: track.localRoot,
          durationMs: track.durationMs,
          artworkIdentity: track.artworkIdentity,
          artworkUrl: track.artworkUrl,
          reason: track.reason
        };
      }),
      queueItems: playlistState.queueItems.slice(),
      mappedCount: playlistState.mappedCount,
      unavailableCount: playlistState.unavailableCount
    };
  }

  function currentRoute() {
    try {
      const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
      const locationValue = history && history.location && (history.location.pathname || history.location.href);
      return String(locationValue || global.location && (global.location.pathname || global.location.href) || "");
    }
    catch (_) {
      return String(global.location && (global.location.pathname || global.location.href) || "");
    }
  }

  function beginActivation(surface) {
    state.lastActivationSurface = surface || "api";
    state.routeBeforeActivation = currentRoute();
    state.lastActivationFailureReason = "";
  }

  function finishActivation() {
    state.routeAfterActivation = currentRoute();
  }

  function suppressDuplicate(actionKey, details) {
    const now = Date.now();
    if (state.lastActionKey === actionKey && now - state.lastActionAt < 400) {
      state.duplicateSuppressedCount += 1;
      state.lastTransportAction = "duplicate-suppressed";
      finishActivation();
      return Object.assign({ ok: true, duplicateSuppressed: true }, details || {});
    }
    state.lastActionKey = actionKey;
    state.lastActionAt = now;
    return null;
  }

  function failActivation(reason) {
    state.lastFailureReason = reason;
    state.lastActivationFailureReason = reason;
    state.lastTransportAction = "failed";
    finishActivation();
    throw new Error(reason);
  }

  async function waitForPlayer(expectedPlaying, expectedLocalUri, timeoutMs) {
    const deadline = Date.now() + Number(timeoutMs || 1200);
    let snapshot = playerSnapshot();
    while ((snapshot.playing !== expectedPlaying || expectedLocalUri && snapshot.localUri !== expectedLocalUri) && !/local_file_not_found/i.test(snapshot.restriction) && Date.now() < deadline) {
      await new Promise(function wait(resolve) { global.setTimeout(resolve, 80); });
      snapshot = playerSnapshot();
    }
    if (/local_file_not_found/i.test(snapshot.restriction)) throw new Error("spotify-local-file-not-found");
    return snapshot;
  }

  function mappingIsValidated(mapping) {
    const validation = mapping && mapping.validation || {};
    return Boolean(
      mapping && localTrackPlayable(mapping.localTrack) && rawTrackPlayable(mapping.rawTrack) &&
      validation.publicPlayable === true && validation.rawPlayable === true &&
      validation.playableLocalTrack === true && validation.locallyPlayable === true &&
      validation.normalizedPath && validation.localUri
    );
  }

  async function revalidatePlaybackSelection(sourceUri, playlistUri) {
    const api = localFilesApi();
    if (!api || typeof api.getTracks !== "function" || !api._client || typeof api._client.getTracks !== "function") {
      throw new Error("spotify-local-files-api-unavailable");
    }
    if (state.refreshPromise) await state.refreshPromise;
    await queryAndRebuildMappings(api);
    const playlistState = state.playlistStates.get(playlistUri);
    const playlistTrack = playlistState && playlistState.tracks.find(function matches(track) {
      return track.sourceUri === sourceUri && track.playable;
    });
    const mapping = state.localBySource.get(sourceUri);
    const queueTracks = playlistState && playlistState.tracks.filter(function playable(track) { return track.playable; }) || [];
    const queueValid = Boolean(playlistState && playlistState.queueItems.length && queueTracks.length === playlistState.queueItems.length && queueTracks.every(function valid(track) {
      const candidate = state.localBySource.get(track.sourceUri);
      return mappingIsValidated(candidate) && localTrackUri(candidate.localTrack) === track.localUri && localTrackUri(track.item) === track.localUri;
    }));
    if (!playlistState || !playlistTrack || !mappingIsValidated(mapping) || !queueValid) {
      throw new Error("downloaded-track-not-mapped");
    }
    return { playlistState: playlistState, playlistTrack: playlistTrack, mapping: mapping };
  }

  async function pauseActiveRemoteItem(api) {
    const snapshot = playerSnapshot();
    if (!snapshot.playing || !snapshot.localUri || /^spotify:local(?::|$)/.test(snapshot.localUri)) return false;
    if (!api || typeof api.pause !== "function") throw new Error("spotify-player-api-pause-unavailable");
    await Promise.resolve(api.pause());
    const paused = await waitForPlayer(false, snapshot.localUri, 1200);
    if (paused.playing || paused.localUri !== snapshot.localUri) throw new Error("spotify-remote-preflight-pause-not-confirmed");
    state.remotePreflightPauseCount += 1;
    return true;
  }

  function activeConnectDevice() {
    const api = connectApi();
    return api && api.state && api.state.activeDevice || null;
  }

  async function ensureLocalConnectDevice() {
    let device = activeConnectDevice();
    // Older Spotify builds and unit harnesses may not expose Connect state.
    // In that case PlayerAPI remains the source of truth, as before.
    if (!device || device.isLocal === true && device.isActive !== false) return device;
    const transfer = connectTransferApi();
    if (!transfer || typeof transfer.pullToLocalDevice !== "function") {
      throw new Error("spotify-local-device-transfer-unavailable");
    }
    await Promise.resolve(transfer.pullToLocalDevice({}));
    for (let attempt = 0; attempt < 40; attempt += 1) {
      device = activeConnectDevice();
      if (device && device.isLocal === true && device.isActive !== false) {
        state.localDeviceTransferCount += 1;
        return device;
      }
      await new Promise(function wait(resolve) { global.setTimeout(resolve, 100); });
    }
    throw new Error("spotify-local-device-transfer-not-confirmed");
  }

  async function startTrack(sourceTrackUri, playlistUri, surface) {
    const sourceUri = canonicalTrackUri(sourceTrackUri);
    const uri = canonicalPlaylistUri(playlistUri || currentPlaylistUri());
    beginActivation(surface || "api");
    if (!sourceUri) return failActivation("invalid-source-track-uri");
    const playlistState = state.playlistStates.get(uri);
    const playlistTrack = playlistState && playlistState.tracks.find(function matches(track) { return track.sourceUri === sourceUri && track.playable; });
    const mapping = state.localBySource.get(sourceUri);
    if (!playlistState || !playlistTrack || !mapping || !playlistState.queueItems.length) return failActivation("downloaded-track-not-mapped");
    const duplicate = suppressDuplicate("play:" + uri + ":" + sourceUri, { sourceTrackUri: sourceUri, localUri: state.activeLocalUri });
    if (duplicate) return duplicate;
    const api = playerApi();
    if (!api || typeof api.play !== "function") return failActivation("spotify-player-api-unavailable");
    const previous = {
      playlistUri: state.activePlaylistUri,
      sourceUri: state.activeSourceTrackUri,
      localUri: state.activeLocalUri,
      contextUri: state.lastContextUri
    };
    beginTransportTransition("play");
    try {
      const validated = await revalidatePlaybackSelection(sourceUri, uri);
      const validatedPlaylistState = validated.playlistState;
      const validatedMapping = validated.mapping;
      await ensureLocalConnectDevice();
      await pauseActiveRemoteItem(api);
      state.playRequestCount += 1;
      state.lastTransportAction = "play";
      state.activePlaylistUri = uri;
      state.activeSourceTrackUri = sourceUri;
      state.activeLocalUri = localTrackUri(validatedMapping.localTrack);
      state.lastContextUri = LOCAL_FILES_CONTEXT_URI;
      const selectedIndex = validatedPlaylistState.queueItems.findIndex(function selected(item) {
        return localTrackUri(item) === state.activeLocalUri;
      });
      const selectedItem = validatedPlaylistState.queueItems[selectedIndex];
      const origin = { featureIdentifier: "local_files" };
      if (typeof api.getReferrer === "function") {
        const referrer = api.getReferrer();
        if (referrer) origin.referrerIdentifier = referrer;
      }
      await Promise.resolve(api.play(
        { uri: LOCAL_FILES_CONTEXT_URI, pages: [{ items: validatedPlaylistState.queueItems }] },
        origin,
        { skipTo: { uid: selectedItem && selectedItem.uid, uri: state.activeLocalUri, index: selectedIndex } }
      ));
      const snapshot = await waitForPlayer(true, state.activeLocalUri, 1800);
      if (!snapshot.playing || snapshot.localUri !== state.activeLocalUri) throw new Error("spotify-local-files-playback-not-started");
      state.lastFailureReason = "";
      state.lastActivationFailureReason = "";
      finishActivation();
      await finishTransportTransition(true);
      return { ok: true, action: "play", sourceTrackUri: sourceUri, localUri: state.activeLocalUri, playlistUri: uri, contextUri: state.lastContextUri, queueCount: validatedPlaylistState.queueItems.length };
    }
    catch (error) {
      const reason = error && error.message || String(error);
      if (reason === "spotify-local-file-not-found") observeLocalFileRestriction(sourceUri);
      state.activePlaylistUri = previous.playlistUri;
      state.activeSourceTrackUri = previous.sourceUri;
      state.activeLocalUri = previous.localUri;
      state.lastContextUri = previous.contextUri;
      state.lastFailureReason = reason;
      state.lastActivationFailureReason = reason;
      state.lastTransportAction = "failed";
      finishActivation();
      await finishTransportTransition(false);
      throw error;
    }
  }

  async function setPaused(shouldPause, surface) {
    beginActivation(surface || "api");
    const snapshot = playerSnapshot();
    const action = shouldPause ? "pause" : "resume";
    if (!state.activePlaylistUri || !state.activeLocalUri || snapshot.localUri !== state.activeLocalUri || !playlistOwnsLocalUri(state.activePlaylistUri, snapshot.localUri)) {
      return failActivation("adapter-owned-local-context-unavailable");
    }
    const duplicate = suppressDuplicate(action + ":" + state.activePlaylistUri + ":" + state.activeLocalUri, {
      action: action,
      playlistUri: state.activePlaylistUri,
      localUri: state.activeLocalUri
    });
    if (duplicate) return duplicate;
    const api = playerApi();
    if (!api || typeof api[action] !== "function") return failActivation("spotify-player-api-" + action + "-unavailable");
    if (shouldPause) state.pauseRequestCount += 1;
    else state.resumeRequestCount += 1;
    state.lastTransportAction = action;
    beginTransportTransition(action);
    try {
      // PlayerAPI.pause/resume accept an optional native origin enum. The
      // local_files feature identifier belongs to PlayerAPI.play's options,
      // not to these transport methods.
      await Promise.resolve(api[action]());
      const next = await waitForPlayer(!shouldPause, state.activeLocalUri, 1200);
      if (next.playing === shouldPause) throw new Error("spotify-local-files-" + action + "-not-confirmed");
      state.lastFailureReason = "";
      state.lastActivationFailureReason = "";
      finishActivation();
      await finishTransportTransition(true);
      return { ok: true, action: action, playlistUri: state.activePlaylistUri, sourceTrackUri: state.activeSourceTrackUri, localUri: state.activeLocalUri, contextUri: state.lastContextUri };
    }
    catch (error) {
      const reason = error && error.message || String(error);
      if (reason === "spotify-local-file-not-found") observeLocalFileRestriction(state.activeSourceTrackUri);
      state.lastFailureReason = reason;
      state.lastActivationFailureReason = reason;
      state.lastTransportAction = "failed";
      finishActivation();
      await finishTransportTransition(false);
      throw error;
    }
  }

  function pause() {
    return setPaused(true, "api");
  }

  function resume() {
    return setPaused(false, "api");
  }

  function play(sourceTrackUri) {
    return startTrack(sourceTrackUri, currentPlaylistUri(), "api");
  }

  function activateTrack(sourceTrackUri, surface) {
    const sourceUri = canonicalTrackUri(sourceTrackUri);
    const uri = currentPlaylistUri();
    const playlistState = state.playlistStates.get(uri);
    const track = playlistState && playlistState.tracks.find(function matches(candidate) { return candidate.sourceUri === sourceUri && candidate.playable; });
    beginActivation(surface || "row");
    if (!track) {
      state.lastFailureReason = "downloaded-track-not-mapped";
      state.lastActivationFailureReason = "downloaded-track-not-mapped";
      state.lastTransportAction = "failed";
      finishActivation();
      return Promise.reject(new Error("downloaded-track-not-mapped"));
    }
    const snapshot = playerSnapshot();
    if (state.activePlaylistUri === uri && snapshot.localUri === track.localUri) {
      return setPaused(snapshot.playing, surface || "row");
    }
    return startTrack(sourceUri, uri, surface || "row");
  }

  function activatePlaylist(playlistUri, surface) {
    const uri = canonicalPlaylistUri(playlistUri || currentPlaylistUri());
    const playlistState = state.playlistStates.get(uri);
    beginActivation(surface || "playlist-header");
    if (!playlistState || !playlistState.mappedCount) {
      state.lastFailureReason = "no-downloaded-tracks";
      state.lastActivationFailureReason = "no-downloaded-tracks";
      state.lastTransportAction = "failed";
      finishActivation();
      return Promise.reject(new Error("no-downloaded-tracks"));
    }
    const snapshot = playerSnapshot();
    if (state.activePlaylistUri === uri && playlistOwnsLocalUri(uri, snapshot.localUri)) {
      return setPaused(snapshot.playing, surface || "playlist-header");
    }
    const first = playlistState.tracks.find(function playable(track) { return track.playable; });
    return startTrack(first.sourceUri, uri, surface || "playlist-header");
  }

  function showFailure(message) {
    const bridge = global.__studifyBridge;
    if (!bridge || typeof bridge.setStatus !== "function") return;
    bridge.setStatus(message);
    global.setTimeout(function clear() { bridge.setStatus(""); }, 2200);
  }

  function isRowPlayActivation(event, row) {
    if (event.type === "dblclick") return true;
    const target = event.target && event.target.closest ? event.target.closest("button,[role='button']") : null;
    if (!target || !row.contains(target)) return false;
    const label = normalizeText([target.getAttribute("aria-label"), target.getAttribute("title"), target.getAttribute("data-testid")].filter(Boolean).join(" "));
    return /play|pause/.test(label);
  }

  function stopNativeActivation(event) {
    event.__studifyNativeLocalHandled = true;
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
  }

  function claimGesture(key) {
    const now = Date.now();
    if (state.lastGestureKey === key && now - state.lastGestureAt < 400) {
      state.duplicateSuppressedCount += 1;
      state.lastTransportAction = "duplicate-suppressed";
      return false;
    }
    state.lastGestureKey = key;
    state.lastGestureAt = now;
    return true;
  }

  function resetInteractionDedup() {
    state.lastActionAt = 0;
    state.lastActionKey = "";
    state.lastGestureAt = 0;
    state.lastGestureKey = "";
  }

  function interceptActivation(event) {
    if (mode() !== "offline" || event.__studifyNativeLocalHandled) return;
    const row = event.target && event.target.closest ? event.target.closest(ENHANCED_SELECTOR) : null;
    if (row && isRowPlayActivation(event, row)) {
      const sourceUri = row.getAttribute("data-studify-native-local-source-uri") || "";
      stopNativeActivation(event);
      if (!claimGesture("row:" + sourceUri)) return;
      if (row.getAttribute("data-studify-native-local-playable") !== "true") {
        showFailure("This track has not been downloaded.");
        return;
      }
      if (event.type === "dblclick") {
        const snapshot = playerSnapshot();
        if (state.activePlaylistUri === currentPlaylistUri() && snapshot.localUri === row.getAttribute("data-studify-native-local-uri") && snapshot.playing) {
          state.lastActivationSurface = "row";
          state.lastTransportAction = "active-doubleclick-ignored";
          state.routeBeforeActivation = currentRoute();
          state.routeAfterActivation = currentRoute();
          return;
        }
      }
      activateTrack(sourceUri, "row").catch(function failed(error) {
        state.lastFailureReason = error && error.message || String(error);
        state.lastActivationFailureReason = state.lastFailureReason;
        showFailure("Downloaded playback failed: " + state.lastFailureReason);
      });
      return;
    }

    if (event.type !== "click") return;
    const targetButton = event.target && event.target.closest ? event.target.closest("button") : null;
    const headerButton = playlistHeaderButton();
    if (!targetButton || !headerButton || targetButton !== headerButton) return;
    const uri = currentPlaylistUri();
    if (!uri) return;
    stopNativeActivation(event);
    if (!claimGesture("playlist-header:" + uri)) return;
    activatePlaylist(uri, "playlist-header").catch(function failed(error) {
      state.lastFailureReason = error && error.message || String(error);
      state.lastActivationFailureReason = state.lastFailureReason;
      showFailure(state.lastFailureReason === "no-downloaded-tracks" ? "No downloaded tracks available." : "Downloaded playback failed: " + state.lastFailureReason);
    });
  }

  function addPlayerListener(name, handler) {
    const player = spotifyPlayer();
    if (!player || typeof player.addEventListener !== "function") return;
    try {
      player.addEventListener(name, handler);
      state.playerListeners.push({ name: name, handler: handler });
    }
    catch (_) {}
  }

  function addLifecycleListener(target, name, handler, options) {
    if (!target || typeof target.addEventListener !== "function") return;
    target.addEventListener(name, handler, options);
    state.lifecycleListeners.push({ target: target, name: name, handler: handler, options: options });
  }

  function installLifecycle() {
    addLifecycleListener(global.document, "click", interceptActivation, true);
    addLifecycleListener(global.document, "dblclick", interceptActivation, true);
    addLifecycleListener(global, "studify:download-cache-updated", function cacheUpdated() { refresh({ requestIndex: true, timeoutMs: 5000 }); });
    addLifecycleListener(global, "popstate", function routeChanged() { scheduleRender(120); });
    addLifecycleListener(global, "studify:modechange", function modeChanged(event) {
      const next = event && event.detail && event.detail.mode || mode();
      if (next === "offline") {
        state.offlineRenderSequence += 1;
        beginTransportTransition("native-offline-render");
      }
      else {
        state.offlineRenderSequence += 1;
        cancelTransportTransition();
        resetInteractionDedup();
        clearEnhancements();
      }
    });
    addLifecycleListener(global, "studify:offlinechange", function connectivityChanged(event) {
      const offline = Boolean(event && event.detail && event.detail.offline);
      if (!offline) return;
      const sequence = state.offlineRenderSequence;
      const expectedPlaylistUri = currentPlaylistUri();
      Promise.resolve().then(async function settleNativeOfflineRender() {
        if (sequence !== state.offlineRenderSequence || mode() !== "offline") return;
        await refresh({ timeoutMs: 3000 });
        if (sequence !== state.offlineRenderSequence || mode() !== "offline") return;
        if (state.presentationSuspended && state.transportTransition === "native-offline-render") {
          await finishTransportTransition(true);
        }
      }).catch(function failed(error) {
        if (sequence !== state.offlineRenderSequence) return;
        state.lastFailureReason = error && error.message || String(error);
        cancelTransportTransition();
      });
    });
    if (global.MutationObserver && global.document.body) {
      state.observer = new global.MutationObserver(function changed() { scheduleRender(100); });
      state.observer.observe(global.document.body, { childList: true, subtree: true });
    }
    try {
      const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
      if (history && typeof history.listen === "function") state.historyUnlisten = history.listen(function changed() { scheduleRender(100); });
    }
    catch (_) {}
    ["songchange", "onplaypause", "onprogress"].forEach(function listen(name) { addPlayerListener(name, syncPlayingRows); });
  }

  function getState() {
    const validatedMappings = Array.from(state.localBySource.values()).map(function snapshot(mapping) {
      const validation = mapping.validation || {};
      const music = mapping.song && mapping.song.music || {};
      return {
        sourceUri: mapping.sourceUri,
        normalizedPath: validation.normalizedPath || mapping.path || "",
        relativePath: String(music.local || ""),
        localRoot: resolveDeclaredRoot(music.localRoot, runtimeConfig()) || "",
        uid: validation.uid || "",
        rowId: validation.rowId || "",
        identity: validation.identity || validation.rowId || validation.uid || "",
        localUri: validation.localUri || localTrackUri(mapping.localTrack),
        publicPlayable: validation.publicPlayable === true,
        rawPlayable: validation.rawPlayable === true,
        playableLocalTrack: validation.playableLocalTrack === true,
        locallyPlayable: validation.locallyPlayable === true,
        rawAddTime: validation.addTime == null ? null : validation.addTime,
        durationMs: Number(mapping.song && (mapping.song.lengthMs || mapping.song.durationMs) || music.durationMs || 0) || null,
        artworkIdentity: String(music.artworkIdentity || mapping.song && mapping.song.image && (mapping.song.image.local || mapping.song.image.remote) || "")
      };
    }).sort(function bySource(left, right) { return left.sourceUri.localeCompare(right.sourceUri); });
    const activeMapping = state.localBySource.get(state.activeSourceTrackUri);
    const activeSong = activeMapping && activeMapping.song || {};
    const activeMusic = activeSong.music || {};
    const activeItem = activeMapping && activeMapping.item || {};
    return {
      version: VERSION,
      status: state.status,
      folderPath: state.folderPath,
      folderPaths: state.folderPaths.slice(),
      folderRegistrations: state.folderRegistrations.map(function copy(entry) { return Object.assign({}, entry); }),
      folderRegistered: state.folderRegistered,
      localFilesEnabled: state.localFilesEnabled,
      localFilesEnabledByStudify: state.localFilesEnabledByStudify,
      indexedCount: state.indexedCount,
      mappedCount: state.mappedCount,
      playableRowCount: state.playableRowCount,
      unavailableRowCount: state.unavailableRowCount,
      enhancedRowCount: state.enhancedRowCount,
      fullyVisiblePlayableRowCount: state.fullyVisiblePlayableRowCount,
      activeAccentRowCount: state.activeAccentRowCount,
      currentPlaylistUri: state.currentPlaylistUri,
      currentPlaylistKind: state.currentPlaylistKind,
      currentTrackCount: state.currentTrackCount,
      queueSourceUris: state.activePlaylistUri && state.playlistStates.get(state.activePlaylistUri)
        ? state.playlistStates.get(state.activePlaylistUri).tracks.filter(function playable(track) { return track.playable; }).map(function source(track) { return track.sourceUri; })
        : [],
      nativeRoutePrepared: state.nativeRoutePrepared,
      activePlaylistUri: state.activePlaylistUri,
      activeSourceTrackUri: state.activeSourceTrackUri,
      activeLocalUri: state.activeLocalUri,
      activeLocalPath: activeMapping && activeMapping.path || "",
      activeRelativePath: String(activeMusic.local || ""),
      activeLocalRoot: resolveDeclaredRoot(activeMusic.localRoot, runtimeConfig()) || "",
      activeSourceTitle: String(activeSong.name || activeSong.title || ""),
      activeSourceArtists: artistNames(activeSong),
      activeSourceAlbum: typeof activeSong.album === "string" ? activeSong.album : String(activeSong.album && activeSong.album.name || ""),
      activeDurationMs: Number(activeSong.lengthMs || activeSong.durationMs || activeMusic.durationMs || 0) || null,
      activeArtworkIdentity: String(activeMusic.artworkIdentity || activeSong.image && (activeSong.image.local || activeSong.image.remote) || ""),
      activeArtworkUrl: String(
        activeItem.imageUrl ||
        activeItem.images && activeItem.images[0] && activeItem.images[0].url ||
        sourceArtworkUrl(activeSong) ||
        ""
      ),
      lastActivationSurface: state.lastActivationSurface,
      lastTransportAction: state.lastTransportAction,
      routeBeforeActivation: state.routeBeforeActivation,
      routeAfterActivation: state.routeAfterActivation,
      playlistHeaderState: state.playlistHeaderState,
      lastContextUri: state.lastContextUri,
      lastFailureReason: state.lastActivationFailureReason || state.lastFailureReason,
      lastActivationFailureReason: state.lastActivationFailureReason,
      refreshCount: state.refreshCount,
      indexRequestCount: state.indexRequestCount,
      folderRescanCount: state.folderRescanCount,
      playRequestCount: state.playRequestCount,
      pauseRequestCount: state.pauseRequestCount,
      resumeRequestCount: state.resumeRequestCount,
      remotePreflightPauseCount: state.remotePreflightPauseCount,
      localDeviceTransferCount: state.localDeviceTransferCount,
      activeConnectDevice: (function connectDeviceSnapshot() {
        const device = activeConnectDevice();
        return device ? {
          id: String(device.id || ""),
          name: String(device.name || ""),
          isLocal: device.isLocal === true,
          isActive: device.isActive !== false
        } : null;
      })(),
      duplicateSuppressedCount: state.duplicateSuppressedCount,
      validatedMappings: validatedMappings,
      validatedMappingCount: validatedMappings.length,
      mappingInvalidatedCount: state.mappingInvalidatedCount,
      presentationAppliedAt: state.presentationAppliedAt,
      presentationApplyCount: state.presentationApplyCount,
      restrictionObservedAt: state.restrictionObservedAt,
      presentationSuspended: state.presentationSuspended,
      transportTransition: state.transportTransition,
      mode: mode()
    };
  }

  function destroy() {
    state.destroyed = true;
    cancelTransportTransition();
    resetInteractionDedup();
    if (state.bootstrapTimer) global.clearTimeout(state.bootstrapTimer);
    if (state.renderTimer) global.clearTimeout(state.renderTimer);
    if (state.observer) state.observer.disconnect();
    state.lifecycleListeners.forEach(function remove(record) {
      if (!record.target || typeof record.target.removeEventListener !== "function") return;
      try { record.target.removeEventListener(record.name, record.handler, record.options); } catch (_) {}
    });
    state.lifecycleListeners = [];
    if (typeof state.historyUnlisten === "function") {
      try { state.historyUnlisten(); } catch (_) {}
    }
    const player = spotifyPlayer();
    if (player && typeof player.removeEventListener === "function") {
      state.playerListeners.forEach(function remove(record) {
        try { player.removeEventListener(record.name, record.handler); } catch (_) {}
      });
    }
    clearEnhancements();
    const style = global.document.getElementById("studify-native-local-files-style");
    if (style) style.remove();
    state.status = "destroyed";
  }

  global.__studifyNativeLocalFiles = {
    version: VERSION,
    refresh: refresh,
    getPlaylistState: getPlaylistState,
    activateTrack: activateTrack,
    activatePlaylist: activatePlaylist,
    pause: pause,
    resume: resume,
    play: play,
    renderRows: renderRows,
    clearEnhancements: clearEnhancements,
    getState: getState,
    destroy: destroy
  };

  installLifecycle();
  function bootstrap() {
    if (state.destroyed) return;
    if (localFilesApi() && playerApi()) {
      refresh({ timeoutMs: 1500 });
      return;
    }
    state.bootstrapTimer = global.setTimeout(bootstrap, 400);
  }
  bootstrap();
})(window);
