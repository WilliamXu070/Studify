(function installStudifyNativeLocalFilesPlayback(global) {
  "use strict";

  const VERSION = "2.1.18";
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
    visibleNativeRowCount: 0,
    currentPlaylistUri: "",
    currentPlaylistKind: "",
    currentTrackCount: 0,
    nativeRoutePrepared: false,
    activePlaylistUri: "",
    previousActivePlaylistUri: "",
    activeSourceTrackUri: "",
    activeLocalUri: "",
    previousQueueSourceUris: [],
    lastQueueSourceUris: [],
    previousQueueFingerprint: "",
    activeQueueFingerprint: "",
    contextSwitchCount: 0,
    lastContextSwitchFrom: "",
    lastContextSwitchTo: "",
    selectedQueuePosition: 0,
    targetPredecessorSourceUri: "",
    restartPositionMs: null,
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
    duplicateSuppressedCount: 0,
    mappingInvalidatedCount: 0,
    presentationAppliedAt: 0,
    presentationApplyCount: 0,
    restrictionObservedAt: 0,
    presentationSuspended: false,
    presentationConfirmationPending: false,
    transportTransition: "",
    transportOperationGeneration: 0,
    transportSupersededCount: 0,
    activeTransportOperation: null,
    lastTransportSupersededReason: "",
    lastTransportSupersededByLocalUri: "",
    playerPresentationSequence: 0,
    playerPresentationRetryCount: 0,
    playerPresentationRetryReadCount: 0,
    playerPresentationRevalidationCount: 0,
    playerPresentationRevalidationRejectedCount: 0,
    playerPresentationSettledCount: 0,
    playerProgressObservationCount: 0,
    playerProgressObservationArmedCount: 0,
    playerProgressObservationFailureCount: 0,
    playerLogicalOriginPropagationCount: 0,
    playerLogicalOriginFailureCount: 0,
    playerLogicalOriginSourceTrackUri: "",
    playerLogicalOriginLocalUri: "",
    playerEventLifecycleEpoch: 0,
    playerEventReceiptSequence: 0,
    latestAcceptedPlayerEventReceipt: 0,
    playerPresentationRetryTimers: new Set(),
    latestTrustedPlayerSnapshot: null,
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
    mappingGeneration: 0,
    mappingCacheFingerprint: "",
    mappingSource: "missing",
    mappingReadyAt: 0,
    playbackRevalidationSource: "",
    warmPlaybackRevalidationCount: 0,
    rejectedOfflinePlaybackRevalidationCount: 0,
    apiCallCounts: {},
    apiCallDurationMs: {},
    observerCallbackCount: 0,
    observerRelevantCount: 0,
    observerIgnoredCount: 0,
    incrementalRenderCount: 0,
    scheduledRenderCount: 0,
    completedRenderCount: 0,
    skippedRenderCount: 0,
    totalRenderDurationMs: 0,
    lastRenderDurationMs: 0,
    maxRenderDurationMs: 0,
    renderSnapshots: [],
    routeChangedAt: 0,
    modeChangeReceivedAt: 0,
    offlineChangeReceivedAt: 0,
    warmRenderCount: 0,
    coldRefreshCount: 0,
    firstNativeRowMountedAt: 0,
    firstRowClassifiedAt: 0,
    allVisibleRowsClassifiedAt: 0,
    lastClassificationLatencyMs: null,
    pendingRowMountAt: 0,
    classificationLatenciesMs: [],
    lastRenderSignature: "",
    lastRenderedRoute: "",
    lastRenderedMappingGeneration: 0,
    renderedRows: [],
    renderedHost: null,
    observerRoot: null,
    observerBindTimer: 0,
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
    controlledNodes: new Set(),
    rowOriginalAriaSelected: new Map(),
    sourcePlaylistTitleText: "",
    sourcePlaylistTitleNodeCount: 0,
    sourcePlaylistTitleApplyCount: 0,
    originObserver: null,
    originSyncTimer: 0
  };

  const ROW_SELECTOR = "[data-testid='tracklist-row'],[role='row'][aria-rowindex]";
  const ENHANCED_SELECTOR = "[data-studify-native-local-row='true']";
  const PLAYLIST_PAGE_SELECTOR = "[data-testid='playlist-page']";
  const CENTER_ROOT_SELECTOR = "[data-testid='main-view-container'],.main-view-container,main,[role='main']";
  const TRACK_LIST_SELECTOR = "[role='grid'][aria-label],.main-trackList-trackList";
  const PLAYLIST_HEADER_WRAPPER_SELECTOR = ".main-playButton-PlayButton";
  const PLAYLIST_HEADER_BUTTON_SELECTOR = "button[data-encore-id='buttonPrimary'][data-is-icon-only='true']";
  const ROW_CONTROL_SELECTOR = "button[aria-label*='play' i],button[aria-label*='pause' i],button[data-testid*='play' i]";
  const NOW_PLAYING_VIEW_ROOT_SELECTOR = [
    "[data-testid='now-playing-view']",
    "[data-testid='right-sidebar']",
    ".Root__right-sidebar"
  ].join(",");
  const NOW_PLAYING_VIEW_TITLE_SELECTOR =
    ".main-watchFeed-contentWrapper > h1";
  const sourcePlaylistTitleOriginals = new Map();
  // Spotify 1.2.81's own Local Files route uses this internal context URI.
  // The queue items themselves retain their public spotify:local:* URIs.
  const LOCAL_FILES_CONTEXT_URI = "spotify:internal:local-files";

  function runtimeConfig() {
    return global.__studifyEmbeddedFixture && global.__studifyEmbeddedFixture.studifyRuntimeConfig ||
      global.__studifyRuntimeConfig || {};
  }

  function isMacRuntime() {
    return String(runtimeConfig().platform || "").trim().toLowerCase() === "macos";
  }

  function now() {
    return Date.now();
  }

  function percentile(values, fraction) {
    const sorted = (values || []).map(Number).filter(Number.isFinite).sort(function ascending(left, right) {
      return left - right;
    });
    if (!sorted.length) return null;
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))];
  }

  async function timedApiCall(name, callback) {
    const key = String(name || "unknown");
    const startedAt = now();
    state.apiCallCounts[key] = Number(state.apiCallCounts[key] || 0) + 1;
    try {
      return await Promise.resolve(callback());
    }
    finally {
      state.apiCallDurationMs[key] = Number(state.apiCallDurationMs[key] || 0) +
        Math.max(0, now() - startedAt);
    }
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

  function connectOwnership() {
    const adapter = global.__studifyNativeConnectOwnership;
    return adapter && typeof adapter.validatePlaybackState === "function" ? adapter : null;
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
    text = text.replace(/^file:\/\/localhost(?=\/)/i, "").replace(/^file:\/\//i, "");
    if (/^\/[A-Za-z]:[\\/]/.test(text)) text = text.slice(1);
    if (/^[A-Za-z]:[\\/]/.test(text) || text.indexOf("\\") >= 0) {
      return text.replace(/\//g, "\\").replace(/\\+/g, "\\").toLowerCase();
    }
    return text.replace(/\/+/g, "/");
  }

  function usesWindowsPath(value) {
    const text = String(value || "").trim();
    return /^[A-Za-z]:[\\/]/.test(text) || /^file:\/\/\/?[A-Za-z]:[\\/]/i.test(text) || text.indexOf("\\") >= 0;
  }

  function appendDisplayPath(root, relative) {
    const left = String(root || "").replace(/[\\/]+$/, "");
    const right = String(relative || "").replace(/^[\\/]+/, "");
    const separator = usesWindowsPath(left) ? "\\" : "/";
    return left + (left && right ? separator : "") + right;
  }

  function joinPath(root, relative) {
    return decodePath(appendDisplayPath(root, relative));
  }

  function isAbsolutePath(value) {
    const text = String(value || "");
    return /^[A-Za-z]:[\\/]/.test(text) || text.charAt(0) === "/" || /^file:/i.test(text);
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
          config && config.downloadCacheRoot ? appendDisplayPath(config.downloadCacheRoot, "audio") : ""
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

  function cacheFingerprint(cache) {
    if (!cache || cache.schemaVersion !== 3) return "";
    const playlistKeys = Object.keys(cache.playlists || {});
    const songKeys = Object.keys(cache.songs || {});
    let audioCount = 0;
    songKeys.forEach(function countAudio(key) {
      const music = cache.songs[key] && cache.songs[key].music || {};
      if (String(music.status || "").toLowerCase() === "audio" && music.local) audioCount += 1;
    });
    return [
      String(cache.updatedAt || ""),
      playlistKeys.length,
      songKeys.length,
      audioCount
    ].join("|");
  }

  function warmMappingsAvailable() {
    const cache = downloadCache();
    return Boolean(
      state.mappingGeneration > 0 &&
      state.playlistStates.size > 0 &&
      state.mappingCacheFingerprint &&
      state.mappingCacheFingerprint === cacheFingerprint(cache)
    );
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

  function queueItem(localTrack, song, sourceUri) {
    const names = artistNames(song);
    const sourceTitle = String(song && (song.name || song.title) || "");
    const sourceAlbum = typeof (song && song.album) === "string" ? song.album : String(song && song.album && song.album.name || "");
    const sourceImage = song && song.image || {};
    const config = runtimeConfig();
    const localArtwork = String(sourceImage.local || "");
    const cacheArtworkBase = String(config.downloadCacheBaseUrl || "").replace(/\/+$/, "");
    const artworkUrl = localArtwork && cacheArtworkBase
      ? cacheArtworkBase + "/" + localArtwork.replace(/\\/g, "/").replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/")
      : String(sourceImage.remote || asArray(sourceImage.candidates)[0] || "");
    const durationMs = Number(song && (song.lengthMs || song.durationMs) || song && song.music && song.music.durationMs || 0);
    const item = Object.assign({}, localTrack, {
      uri: localTrackUri(localTrack),
      uid: localTrack && localTrack.uid,
      provider: null
    });
    // The schema identifies the source Spotify song. Overlay that canonical
    // metadata while retaining Spotify's indexed local URI/UID and native
    // object shapes so the bottom player and Windows media session remain
    // Spotify-owned.
    if (sourceTitle) {
      item.name = sourceTitle;
      item.title = sourceTitle;
    }
    if (names.length) {
      const indexedArtists = Array.isArray(item.artists) ? item.artists : [];
      item.artists = names.map(function artist(name, index) {
        const indexed = indexedArtists[index];
        return typeof indexed === "object"
          ? Object.assign({}, indexed, { name: name })
          : { name: name, type: "artist", uri: "spotify:local:" };
      });
    }
    if (sourceAlbum) {
      item.album = item.album && typeof item.album === "object"
        ? Object.assign({}, item.album, { name: sourceAlbum })
        : { name: sourceAlbum, type: "album", uri: "spotify:local:" };
    }
    if (Number.isFinite(durationMs) && durationMs > 0) {
      item.duration = durationMs;
      item.durationMs = durationMs;
    }
    if (artworkUrl) {
      item.imageUrl = artworkUrl;
      item.images = [{ url: artworkUrl }];
      item.covers = [{ url: artworkUrl }];
    }
    return item;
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
    if (isAbsolutePath(local)) return decodePath(local);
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
      const trackBySourceUri = new Map();
      const trackBySpotifyId = new Map();
      const tracksByTitle = new Map();
      tracks.forEach(function indexTrack(track) {
        trackBySourceUri.set(track.sourceUri, track);
        trackBySpotifyId.set(track.sourceUri.split(":").pop(), track);
        const title = normalizeText(track.title);
        if (!title) return;
        const entries = tracksByTitle.get(title) || [];
        entries.push(track);
        tracksByTitle.set(title, entries);
      });
      state.playlistStates.set(uri, {
        playlistUri: uri,
        name: String(playlist.name || ""),
        kind: String(playlist.kind || (uri === "spotify:collection:tracks" ? "liked-songs" : "playlist")),
        tracks: tracks,
        trackBySourceUri: trackBySourceUri,
        trackBySpotifyId: trackBySpotifyId,
        tracksByTitle: tracksByTitle,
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
    state.mappingGeneration += 1;
    state.mappingCacheFingerprint = cacheFingerprint(downloadCache());
    state.mappingReadyAt = now();
    previousSources.forEach(function countInvalidated(sourceUri) {
      if (!state.localBySource.has(sourceUri)) state.mappingInvalidatedCount += 1;
    });
  }

  async function queryAndRebuildMappings(api, source) {
    const publicTracks = asArray(await timedApiCall("getTracks", function getPublicTracks() {
      return api.getTracks();
    }));
    const rawTracks = asArray(await timedApiCall("getRawTracks", function getRawTracks() {
      return api._client.getTracks({ query: {} });
    }));
    rebuildMappings(publicTracks, rawTracks);
    state.mappingSource = String(source || "refreshed");
    return { publicTracks: publicTracks, rawTracks: rawTracks };
  }

  async function requestNativeIndex(api) {
    if (!api || !api._client || typeof api._client.notifyDefaultSources !== "function") {
      throw new Error("spotify-local-files-index-trigger-unavailable");
    }
    await timedApiCall("notifyDefaultSources", function notifySources() {
      return api._client.notifyDefaultSources({});
    });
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
      state.localFilesEnabled = (await timedApiCall("getIsEnabled", function getIsEnabled() {
        return api.getIsEnabled();
      })) === true;
      if (!state.localFilesEnabled) throw new Error("spotify-local-files-disabled");
    }
    else {
      state.localFilesEnabled = true;
    }
    let sources = [];
    if (typeof api.getSources === "function") {
      try {
        const response = await timedApiCall("getSources", function getSources() {
          return api.getSources();
        });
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
        await timedApiCall("addFolder", function addFolder() {
          return api.addFolder({ path: folderPath });
        });
        if (typeof api.getSources === "function") {
          const updated = await timedApiCall("getSources", function confirmSources() {
            return api.getSources();
          });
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

  function rowSectionDescendantSelectors(prefix) {
    return ["Start", "Index", "Variable", "End"].map(function scope(section) {
      return prefix + " .main-trackList-rowSection" + section +
        ">:not([data-encore-id='buttonTertiary'])";
    }).join(",");
  }

  function ensureStyle() {
    if (global.document.getElementById("studify-native-local-files-style")) return;
    const style = global.document.createElement("style");
    style.id = "studify-native-local-files-style";
    const playableRowSelector =
      "[data-studify-native-local-row='true'][data-studify-native-local-playable='true']";
    const macPlayableDescendantOpacityRule =
      String(runtimeConfig().platform || "").trim().toLowerCase() === "macos"
        ? rowSectionDescendantSelectors(playableRowSelector) +
          "{opacity:1!important;}"
        : "";
    style.textContent = [
      playableRowSelector + "{opacity:1!important;pointer-events:auto!important;}",
      macPlayableDescendantOpacityRule,
      "[data-studify-native-local-row='true'][data-studify-native-local-playable='true'].main-trackList-disabled .main-trackList-rowSectionStart>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'].main-trackList-disabled .main-trackList-rowSectionIndex>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'].main-trackList-disabled .main-trackList-rowSectionVariable>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'].main-trackList-disabled .main-trackList-rowSectionEnd>:not([data-encore-id='buttonTertiary']){opacity:1!important;}",
      "[data-studify-native-local-row='true'][data-studify-native-local-playable='true'] .main-trackList-disabled .main-trackList-rowSectionStart>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'] .main-trackList-disabled .main-trackList-rowSectionIndex>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'] .main-trackList-disabled .main-trackList-rowSectionVariable>:not([data-encore-id='buttonTertiary']),[data-studify-native-local-row='true'][data-studify-native-local-playable='true'] .main-trackList-disabled .main-trackList-rowSectionEnd>:not([data-encore-id='buttonTertiary']){opacity:1!important;}",
      scopedControlSelectors(playableRowSelector) + "{pointer-events:auto!important;}",
      [
        "[data-studify-native-local-row='true'][data-studify-native-local-playable='true']:hover",
        "[data-studify-native-local-row='true'][data-studify-native-local-playable='true']:focus-within"
      ].map(scopedControlSelectors).join(",") + "{opacity:1!important;visibility:visible!important;top:0!important;}",
      "[data-studify-native-local-row='true'][data-studify-native-local-playable='true']:hover .main-trackList-rowMarker>span,[data-studify-native-local-row='true'][data-studify-native-local-playable='true']:focus-within .main-trackList-rowMarker>span{opacity:0!important;visibility:hidden!important;}",
      "[data-studify-native-local-row='true'][data-studify-native-local-playable='false']{opacity:.45!important;}",
      "[data-studify-native-local-row='true'][data-studify-native-local-playing='true'] .main-trackList-rowMarker,[data-studify-native-local-row='true'][data-studify-native-local-playing='true'] .main-trackList-rowMainContentTitle,[data-studify-native-local-row='true'][data-studify-native-local-paused='true'] .main-trackList-rowMarker,[data-studify-native-local-row='true'][data-studify-native-local-paused='true'] .main-trackList-rowMainContentTitle{color:var(--text-bright-accent)!important;}",
      "[data-studify-native-local-playing-indicator='true']{width:14px!important;height:14px!important;object-fit:contain!important;}",
      "[data-studify-native-local-row='true'][data-studify-native-local-playing='true']:hover [data-studify-native-local-playing-indicator='true'],[data-studify-native-local-row='true'][data-studify-native-local-playing='true']:focus-within [data-studify-native-local-playing-indicator='true']{display:none!important;}",
      "[data-studify-native-local-control-state='pause']{position:relative!important;}",
      "[data-studify-native-local-control-state='pause'] svg{visibility:hidden!important;}",
      "[data-studify-native-local-control-state='pause']::after{content:'';position:absolute;left:50%;top:50%;width:12px;height:14px;transform:translate(-50%,-50%);background:linear-gradient(to right,currentColor 0 4px,transparent 4px 8px,currentColor 8px 12px);pointer-events:none;}",
      "[data-studify-native-local-control='playlist-header'][data-studify-native-local-control-state='pause']::after{background:linear-gradient(to right,#000 0 4px,transparent 4px 8px,#000 8px 12px);}"
    ].filter(Boolean).join("\n");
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

  function nativeNowPlayingViewTitles() {
    const titles = [];
    Array.prototype.forEach.call(
      global.document.querySelectorAll(
        NOW_PLAYING_VIEW_ROOT_SELECTOR
      ),
      function collect(root) {
        Array.prototype.forEach.call(
          root.querySelectorAll(
            NOW_PLAYING_VIEW_TITLE_SELECTOR
          ),
          function add(title) {
            if (titles.indexOf(title) < 0) titles.push(title);
          }
        );
      }
    );
    return titles;
  }

  function restoreSourcePlaylistNowPlayingTitles() {
    sourcePlaylistTitleOriginals.forEach(
      function restore(record, title) {
        if (
          title &&
          String(title.textContent || "") === record.appliedText
        ) {
          title.textContent = record.originalText;
        }
      }
    );
    sourcePlaylistTitleOriginals.clear();
    state.sourcePlaylistTitleText = "";
    state.sourcePlaylistTitleNodeCount = 0;
  }

  function syncSourcePlaylistNowPlayingTitle(snapshot) {
    const player = snapshot && snapshot.localUri
      ? snapshot
      : isMacRuntime() && state.latestTrustedPlayerSnapshot
        ? state.latestTrustedPlayerSnapshot
        : playerSnapshot();
    const playlistState =
      state.playlistStates.get(state.activePlaylistUri);
    const playlistName = String(
      playlistState && playlistState.name || ""
    ).replace(/\s+/g, " ").trim();
    const eligible = Boolean(
      isMacRuntime() &&
      mode() === "offline" &&
      playlistName &&
      player &&
      player.localUri &&
      player.localUri === state.activeLocalUri &&
      player.contextUri === LOCAL_FILES_CONTEXT_URI &&
      playlistOwnsLocalUri(
        state.activePlaylistUri,
        player.localUri
      )
    );
    if (!eligible) {
      restoreSourcePlaylistNowPlayingTitles();
      return false;
    }
    const titles = nativeNowPlayingViewTitles();
    sourcePlaylistTitleOriginals.forEach(
      function restoreDetached(record, title) {
        if (titles.indexOf(title) >= 0) return;
        if (
          title &&
          String(title.textContent || "") === record.appliedText
        ) {
          title.textContent = record.originalText;
        }
        sourcePlaylistTitleOriginals.delete(title);
      }
    );
    titles.forEach(function apply(title) {
      const currentText = String(title.textContent || "");
      let record = sourcePlaylistTitleOriginals.get(title);
      if (!record) {
        record = {
          originalText: currentText,
          appliedText: ""
        };
        sourcePlaylistTitleOriginals.set(title, record);
      }
      else if (
        currentText !== record.appliedText &&
        currentText !== playlistName
      ) {
        record.originalText = currentText;
      }
      if (currentText !== playlistName) {
        title.textContent = playlistName;
        state.sourcePlaylistTitleApplyCount += 1;
      }
      record.appliedText = playlistName;
    });
    state.sourcePlaylistTitleText =
      titles.length ? playlistName : "";
    state.sourcePlaylistTitleNodeCount = titles.length;
    return titles.length > 0;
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

  function captureTransportRollbackState() {
    return {
      activePlaylistUri: state.activePlaylistUri,
      activeSourceTrackUri: state.activeSourceTrackUri,
      activeLocalUri: state.activeLocalUri,
      lastContextUri: state.lastContextUri,
      lastQueueSourceUris:
        state.lastQueueSourceUris.slice(),
      activeQueueFingerprint:
        state.activeQueueFingerprint,
      previousActivePlaylistUri:
        state.previousActivePlaylistUri,
      previousQueueSourceUris:
        state.previousQueueSourceUris.slice(),
      previousQueueFingerprint:
        state.previousQueueFingerprint,
      contextSwitchCount: state.contextSwitchCount,
      lastContextSwitchFrom: state.lastContextSwitchFrom,
      lastContextSwitchTo: state.lastContextSwitchTo,
      selectedQueuePosition: state.selectedQueuePosition,
      targetPredecessorSourceUri:
        state.targetPredecessorSourceUri,
      restartPositionMs: state.restartPositionMs
    };
  }

  function cloneTransportRollbackState(snapshot) {
    if (!snapshot) return null;
    return Object.assign({}, snapshot, {
      lastQueueSourceUris:
        Array.isArray(snapshot.lastQueueSourceUris)
          ? snapshot.lastQueueSourceUris.slice()
          : [],
      previousQueueSourceUris:
        Array.isArray(snapshot.previousQueueSourceUris)
          ? snapshot.previousQueueSourceUris.slice()
          : []
    });
  }

  function restoreTransportRollbackState(snapshot) {
    if (!snapshot) return false;
    state.activePlaylistUri = snapshot.activePlaylistUri;
    state.activeSourceTrackUri =
      snapshot.activeSourceTrackUri;
    state.activeLocalUri = snapshot.activeLocalUri;
    state.lastContextUri = snapshot.lastContextUri;
    state.lastQueueSourceUris =
      snapshot.lastQueueSourceUris.slice();
    state.activeQueueFingerprint =
      snapshot.activeQueueFingerprint;
    state.previousActivePlaylistUri =
      snapshot.previousActivePlaylistUri;
    state.previousQueueSourceUris =
      snapshot.previousQueueSourceUris.slice();
    state.previousQueueFingerprint =
      snapshot.previousQueueFingerprint;
    state.contextSwitchCount = snapshot.contextSwitchCount;
    state.lastContextSwitchFrom =
      snapshot.lastContextSwitchFrom;
    state.lastContextSwitchTo =
      snapshot.lastContextSwitchTo;
    state.selectedQueuePosition =
      snapshot.selectedQueuePosition;
    state.targetPredecessorSourceUri =
      snapshot.targetPredecessorSourceUri;
    state.restartPositionMs = snapshot.restartPositionMs;
    return true;
  }

  function markMacTransportOperationSuperseded(
    operation,
    reason,
    supersededByLocalUri
  ) {
    if (
      !operation ||
      operation.superseded === true
    ) return false;
    if (operation.connectOwnershipIntent) {
      const ownership = connectOwnership();
      if (
        ownership &&
        typeof ownership.supersedeLocalTransportIntent ===
          "function"
      ) {
        try {
          ownership.supersedeLocalTransportIntent(
            operation.connectOwnershipIntent
          );
        }
        catch (_) {}
      }
    }
    operation.superseded = true;
    operation.supersededReason = String(
      reason || "newer-transport"
    );
    operation.supersededByLocalUri = String(
      supersededByLocalUri || ""
    );
    state.transportSupersededCount += 1;
    state.lastTransportSupersededReason =
      operation.supersededReason;
    state.lastTransportSupersededByLocalUri =
      operation.supersededByLocalUri;
    if (state.activeTransportOperation === operation) {
      state.activeTransportOperation = null;
      state.transportOperationGeneration += 1;
    }
    return true;
  }

  function beginMacTransportOperation(action, expectedLocalUri) {
    if (!isMacRuntime()) return null;
    const previousOperation = state.activeTransportOperation;
    // The active operation may already have written provisional queue state.
    // A newer operation inherits its last committed rollback point so failure
    // cannot resurrect the superseded operation's playlist or row identity.
    const rollbackState = previousOperation &&
      previousOperation.rollbackState
      ? cloneTransportRollbackState(
          previousOperation.rollbackState
        )
      : captureTransportRollbackState();
    if (previousOperation) {
      markMacTransportOperationSuperseded(
        previousOperation,
        "newer-helper-transport",
        expectedLocalUri
      );
    }
    const operation = {
      generation: ++state.transportOperationGeneration,
      action: String(action || "transport"),
      expectedLocalUri: String(expectedLocalUri || ""),
      allowedTransientLocalUri: "",
      connectOwnershipIntent: null,
      rollbackState: rollbackState,
      superseded: false,
      supersededReason: "",
      supersededByLocalUri: ""
    };
    state.activeTransportOperation = operation;
    return operation;
  }

  function macTransportOperationIsCurrent(operation) {
    return Boolean(
      !operation ||
      (
        isMacRuntime() &&
        operation.superseded !== true &&
        state.activeTransportOperation === operation &&
        state.transportOperationGeneration ===
          operation.generation &&
        state.destroyed !== true
      )
    );
  }

  function macTransportSupersededError(operation) {
    const error = new Error(
      "studify-native-transport-superseded"
    );
    error.code = "STUDIFY_NATIVE_TRANSPORT_SUPERSEDED";
    error.operation = operation || null;
    return error;
  }

  function assertMacTransportOperationCurrent(operation) {
    if (
      operation &&
      !macTransportOperationIsCurrent(operation)
    ) {
      throw macTransportSupersededError(operation);
    }
  }

  function finishMacTransportOperation(operation) {
    if (
      operation &&
      state.activeTransportOperation === operation
    ) {
      state.activeTransportOperation = null;
    }
  }

  function macTransportSupersededResult(
    operation,
    details
  ) {
    return Object.assign({
      ok: true,
      superseded: true,
      action: operation && operation.action || "transport",
      supersededReason:
        operation && operation.supersededReason ||
        state.lastTransportSupersededReason ||
        "newer-transport",
      supersededByLocalUri:
        operation && operation.supersededByLocalUri ||
        state.lastTransportSupersededByLocalUri ||
        ""
    }, details || {});
  }

  function supersedeMacTransportForTrustedPlayerEvent(
    name,
    snapshot,
    observedTransportGeneration
  ) {
    if (!isMacRuntime()) return false;
    const operation = state.activeTransportOperation;
    const localUri = String(
      snapshot && snapshot.localUri || ""
    );
    if (
      !operation ||
      operation.generation !== observedTransportGeneration ||
      !localUri ||
      localUri === operation.expectedLocalUri ||
      localUri === operation.allowedTransientLocalUri
    ) return false;
    const superseded = markMacTransportOperationSuperseded(
      operation,
      "spotify-owned-" + String(name || "player-event"),
      localUri
    );
    if (superseded) cancelTransportTransition();
    return superseded;
  }

  async function finishTransportTransition(applyPresentation, confirmedPlayerSnapshot) {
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
    if (confirmedPlayerSnapshot) {
      rememberTrustedPlayerSnapshot(confirmedPlayerSnapshot);
    }
    const result = renderRows({
      confirmedPresentation: true,
      snapshot: confirmedPlayerSnapshot || null
    });
    if (renderPending && (!result || !result.presentationApplied)) scheduleRender(80);
    return Boolean(result && result.presentationApplied);
  }

  function cancelTransportTransition() {
    state.presentationSuspended = false;
    state.transportTransition = "";
    state.renderPending = false;
  }

  function visibleElement(node) {
    if (!node || node.isConnected === false) return false;
    if (typeof node.getBoundingClientRect === "function") {
      const bounds = node.getBoundingClientRect();
      if (!bounds || Number(bounds.width) <= 0 || Number(bounds.height) <= 0) return false;
    }
    if (typeof global.getComputedStyle === "function") {
      const style = global.getComputedStyle(node);
      if (style && (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse")) {
        return false;
      }
    }
    return true;
  }

  function expectedPlaylistName() {
    const playlistState = state.playlistStates.get(currentPlaylistUri());
    return normalizeText(playlistState && playlistState.name || "");
  }

  function centerRoot() {
    return global.document.querySelector(CENTER_ROOT_SELECTOR) || null;
  }

  function playlistRoot() {
    const expectedName = expectedPlaylistName();
    const pages = Array.prototype.slice.call(global.document.querySelectorAll(PLAYLIST_PAGE_SELECTOR));
    const exact = pages.find(function matchingHeading(page) {
      return Array.prototype.some.call(page.querySelectorAll("h1"), function headingMatches(heading) {
        return visibleElement(heading) && normalizeText(heading.textContent || "") === expectedName;
      });
    });
    if (exact) return exact;
    return pages.find(visibleElement) || centerRoot();
  }

  function trackListRoot() {
    const page = playlistRoot();
    if (!page) return null;
    const grids = Array.prototype.slice.call(page.querySelectorAll(TRACK_LIST_SELECTOR)).filter(visibleElement);
    const expectedName = expectedPlaylistName();
    const exact = grids.find(function matchingLabel(grid) {
      return normalizeText(grid.getAttribute && grid.getAttribute("aria-label") || "") === expectedName;
    });
    if (exact) return exact;
    const playlistState = state.playlistStates.get(currentPlaylistUri());
    if (playlistState && grids.length > 1) {
      const ranked = grids.map(function score(grid) {
        const matches = Array.prototype.reduce.call(grid.querySelectorAll(ROW_SELECTOR), function count(total, row) {
          const uri = rowTrackUri(row);
          return total + Number(Boolean(uri && playlistState.trackBySourceUri.has(uri)));
        }, 0);
        return { grid: grid, matches: matches };
      }).sort(function descending(left, right) { return right.matches - left.matches; });
      if (ranked[0] && ranked[0].matches > 0) return ranked[0].grid;
    }
    return grids[0] || page;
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

  function restoreMacNativeRowPresentation(row) {
    if (!row) return;
    const indicator = row.querySelector &&
      row.querySelector("[data-studify-native-local-playing-indicator='true']");
    if (indicator && typeof indicator.remove === "function") indicator.remove();
    if (!state.rowOriginalAriaSelected.has(row)) return;
    const original = state.rowOriginalAriaSelected.get(row);
    if (original === null) row.removeAttribute("aria-selected");
    else row.setAttribute("aria-selected", original);
    state.rowOriginalAriaSelected.delete(row);
  }

  function syncMacNativeRowPresentation(row, active, playing) {
    if (!isMacRuntime() || !row) return;
    if (!active) {
      restoreMacNativeRowPresentation(row);
      return;
    }
    if (!state.rowOriginalAriaSelected.has(row)) {
      state.rowOriginalAriaSelected.set(
        row,
        row.hasAttribute("aria-selected")
          ? row.getAttribute("aria-selected")
          : null
      );
    }
    setAttributeIfChanged(row, "aria-selected", "true");
    const current = row.querySelector &&
      row.querySelector("[data-studify-native-local-playing-indicator='true']");
    if (!playing) {
      if (current && typeof current.remove === "function") current.remove();
      return;
    }
    if (current) return;
    const marker = row.querySelector && row.querySelector(".main-trackList-rowMarker");
    if (!marker || !global.document || typeof global.document.createElement !== "function") return;
    const indicator = global.document.createElement("img");
    indicator.setAttribute("data-studify-native-local-playing-indicator", "true");
    indicator.setAttribute("class", "main-trackList-rowPlayingIndicator");
    indicator.setAttribute("width", "14");
    indicator.setAttribute("height", "14");
    indicator.setAttribute("alt", "");
    indicator.setAttribute("src", "/images/equaliser-animated-green.gif");
    if (marker.firstChild && typeof marker.insertBefore === "function") {
      marker.insertBefore(indicator, marker.firstChild);
    }
    else {
      marker.appendChild(indicator);
    }
  }

  function clearRowEnhancement(row) {
    if (!row) return;
    restoreMacNativeRowPresentation(row);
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
  }

  function restoreControlsWithin(root) {
    if (!root) {
      restoreControls();
      return;
    }
    Array.from(state.controlledNodes).forEach(function restoreScoped(control) {
      const detached = global.document.body && typeof global.document.body.contains === "function" &&
        !global.document.body.contains(control);
      if (detached || (typeof root.contains === "function" && root.contains(control))) restoreControl(control);
    });
  }

  function clearEnhancements(root) {
    const scope = root && typeof root.querySelectorAll === "function" ? root : global.document;
    if (!root) restoreSourcePlaylistNowPlayingTitles();
    restoreControlsWithin(root || null);
    Array.prototype.forEach.call(scope.querySelectorAll(ENHANCED_SELECTOR), clearRowEnhancement);
    state.playableRowCount = 0;
    state.unavailableRowCount = 0;
    state.enhancedRowCount = 0;
    state.visibleNativeRowCount = 0;
    state.fullyVisiblePlayableRowCount = 0;
    state.activeAccentRowCount = 0;
    if (!root || root === state.renderedHost) {
      state.lastRenderSignature = "";
      state.lastRenderedRoute = "";
      state.lastRenderedMappingGeneration = 0;
      state.renderedRows = [];
      state.renderedHost = null;
    }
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

  function canonicalTrackUriFromRowProps(props) {
    if (!props || typeof props !== "object") return "";
    const candidates = [
      props.uri,
      props.item && props.item.uri,
      props.track && props.track.uri,
      props.spec && props.spec._path && props.spec._path[0] && props.spec._path[0].uri,
      props.menu && props.menu.props && props.menu.props.item && props.menu.props.item.uri,
      props.children && props.children.props && props.children.props.uri
    ];
    for (let index = 0; index < candidates.length; index += 1) {
      const uri = canonicalTrackUri(candidates[index]);
      if (uri) return uri;
    }
    return "";
  }

  function reactTrackUriFromRow(row) {
    if (!row || typeof Object.getOwnPropertyNames !== "function") return "";
    let fiber = null;
    try {
      const key = Object.getOwnPropertyNames(row).find(function reactFiberKey(name) {
        return /^__reactFiber\$/.test(name);
      });
      fiber = key ? row[key] : null;
    } catch (_) {
      return "";
    }
    for (let level = 0; fiber && level < 10; level += 1) {
      const uri = canonicalTrackUriFromRowProps(fiber.memoizedProps) ||
        canonicalTrackUriFromRowProps(fiber.pendingProps);
      if (uri) return uri;
      fiber = fiber.return;
    }
    return "";
  }

  function rowTrackUri(row) {
    const identity = rowIdentityText(row);
    const match = identity.match(/(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})/i);
    return match ? "spotify:track:" + match[1] : reactTrackUriFromRow(row);
  }

  function rowTitleText(row) {
    const node = row && row.querySelector && row.querySelector(
      "[data-testid='track-title'],.main-trackList-rowMainContentTitle,a[href*='/track/']"
    );
    return normalizeText(node && (node.textContent || node.innerText) || "");
  }

  function mapNativeRows(rows, playlistState) {
    const used = new Set();
    return rows.map(function mapRow(row) {
      const rowUri = rowTrackUri(row);
      let candidates = [];
      if (rowUri) {
        const track = playlistState.trackBySourceUri.get(rowUri);
        if (track && !used.has(track.sourceUri)) candidates = [track];
      }
      let method = rowIdentityText(row).match(/(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})/i) ? "uri" : "react-uri";
      if (candidates.length !== 1) {
        const text = normalizeText(row.textContent || row.innerText || "");
        const title = rowTitleText(row);
        const possibleTitles = title ? (playlistState.tracksByTitle.get(title) || []) : [];
        candidates = possibleTitles.filter(function textMatch(track) {
          if (used.has(track.sourceUri)) return false;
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
    const root = trackListRoot() || playlistRoot() || global.document;
    return Array.prototype.slice.call(root.querySelectorAll(ROW_SELECTOR)).filter(function trackRow(row) {
      const text = normalizeText(row.textContent || "");
      if (!text || /^(# )?title album|date added|custom order$/.test(text)) return false;
      return visibleElement(row);
    });
  }

  function sameRowNodes(left, right) {
    if (!Array.isArray(left) || left.length !== right.length) return false;
    return right.every(function same(row, index) { return left[index] === row; });
  }

  function beginRowMountCycle(timestamp) {
    const mountedAt = Number(timestamp) || now();
    if (!state.pendingRowMountAt || mountedAt < state.pendingRowMountAt) {
      state.pendingRowMountAt = mountedAt;
    }
    if (!state.firstNativeRowMountedAt) state.firstNativeRowMountedAt = mountedAt;
  }

  function completeRowMountCycle(timestamp) {
    if (!state.pendingRowMountAt) return;
    const completedAt = Number(timestamp) || now();
    const latency = Math.max(0, completedAt - state.pendingRowMountAt);
    state.allVisibleRowsClassifiedAt = completedAt;
    state.lastClassificationLatencyMs = latency;
    state.classificationLatenciesMs.push(latency);
    if (state.classificationLatenciesMs.length > 100) state.classificationLatenciesMs.shift();
    state.pendingRowMountAt = 0;
  }

  function playerSnapshot() {
    const player = spotifyPlayer();
    const playerApi = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.PlayerAPI;
    let apiState = null;
    let item = null;
    let paused = null;
    let buffering = false;
    let progressMs = 0;
    try {
      const candidate = playerApi && typeof playerApi.getState === "function" ? playerApi.getState() : null;
      apiState = candidate && typeof candidate.then !== "function" ? candidate : null;
    } catch (_) {}
    try { item = apiState && apiState.item || player && player.data && player.data.item || null; } catch (_) {}
    try {
      if (apiState && typeof apiState.isPaused === "boolean") paused = apiState.isPaused;
      else if (player && player.data && typeof player.data.isPaused === "boolean") paused = player.data.isPaused;
      else if (player && typeof player.isPlaying === "function") paused = !Boolean(player.isPlaying());
    } catch (_) {}
    try {
      buffering = apiState && typeof apiState.isBuffering === "boolean"
        ? apiState.isBuffering
        : Boolean(player && player.data && player.data.isBuffering === true);
    } catch (_) {}
    try {
      progressMs = Number(player && typeof player.getProgress === "function"
        ? player.getProgress()
        : player && player.data && (player.data.progressMs != null ? player.data.progressMs : player.data.progress)) || 0;
    } catch (_) {}
    const restriction = String(item && item.metadata && item.metadata.availability_restrictions || "");
    const localUri = localTrackUri(item);
    const identityState = Object.assign({}, player && player.data || {}, apiState || {});
    const context = identityState.context || {};
    const unavailable = Boolean(localUri) &&
      /local_file_not_found|not_available|unavailable|restricted/i.test(restriction);
    return {
      localUri: localUri,
      playbackId: String(identityState.playbackId || identityState.playback_id || ""),
      sessionId: String(identityState.sessionId || identityState.session_id || ""),
      contextUri: String(identityState.contextUri || context.uri || ""),
      playing: Boolean(localUri && paused === false && !buffering && !unavailable),
      paused: paused,
      buffering: buffering,
      restriction: restriction,
      progressMs: progressMs
    };
  }

  async function readPlayerSnapshot() {
    const player = spotifyPlayer();
    const api = playerApi();
    let apiState = null;
    try {
      apiState = api && typeof api.getState === "function"
        ? await Promise.resolve(api.getState())
        : null;
    }
    catch (_) {}
    if (!apiState || typeof apiState !== "object") {
      return playerSnapshot();
    }
    const playerData = player && player.data || {};
    const merged = Object.assign({}, playerData, apiState);
    const item = merged.item || {};
    const context = merged.context || {};
    const localUri = localTrackUri(item);
    const paused = typeof merged.isPaused === "boolean"
      ? merged.isPaused
      : player && typeof player.isPlaying === "function"
        ? !Boolean(player.isPlaying())
        : true;
    const buffering = merged.isBuffering === true;
    const restriction = String(
      item && item.metadata &&
      item.metadata.availability_restrictions || ""
    );
    const unavailable = Boolean(localUri) &&
      /local_file_not_found|not_available|unavailable|restricted/i.test(
        restriction
      );
    let progressMs = 0;
    try {
      progressMs = Number(
        player && typeof player.getProgress === "function"
          ? player.getProgress()
          : merged.progressMs != null
            ? merged.progressMs
            : merged.progress
      ) || 0;
    }
    catch (_) {}
    return {
      localUri: localUri,
      playbackId: String(
        merged.playbackId || merged.playback_id || ""
      ),
      sessionId: String(
        merged.sessionId || merged.session_id || ""
      ),
      contextUri: String(
        merged.contextUri || context.uri || ""
      ),
      playing: Boolean(
        localUri &&
        paused === false &&
        !buffering &&
        !unavailable
      ),
      paused: paused,
      buffering: buffering,
      restriction: restriction,
      progressMs: progressMs
    };
  }

  function rememberTrustedPlayerSnapshot(snapshot) {
    if (
      !isMacRuntime() ||
      mode() !== "offline" ||
      !snapshot ||
      !snapshot.localUri
    ) return null;
    state.latestTrustedPlayerSnapshot = {
      localUri: String(snapshot.localUri || ""),
      playbackId: String(snapshot.playbackId || ""),
      sessionId: String(snapshot.sessionId || ""),
      contextUri: String(snapshot.contextUri || ""),
      playing: snapshot.playing === true,
      paused: snapshot.paused === true,
      buffering: snapshot.buffering === true,
      restriction: String(snapshot.restriction || ""),
      progressMs: Number(snapshot.progressMs || 0)
    };
    return state.latestTrustedPlayerSnapshot;
  }

  function clearTrustedPlayerSnapshot() {
    state.latestTrustedPlayerSnapshot = null;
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
    const snapshot = options && options.snapshot && options.snapshot.localUri
      ? options.snapshot
      : isMacRuntime() && state.latestTrustedPlayerSnapshot
        ? state.latestTrustedPlayerSnapshot
        : playerSnapshot();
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
    let matchedActiveRow = false;
    const enhancedRows = Array.prototype.slice.call(global.document.querySelectorAll(ENHANCED_SELECTOR));
    enhancedRows.forEach(function sync(row) {
      const same = Boolean(sourceUri && row.getAttribute("data-studify-native-local-source-uri") === sourceUri);
      if (same) matchedActiveRow = true;
      setAttributeIfChanged(row, "data-studify-native-local-playing", same && snapshot.playing ? "true" : "false");
      setAttributeIfChanged(row, "data-studify-native-local-paused", same && !snapshot.playing ? "true" : "false");
      syncMacNativeRowPresentation(row, same, same && snapshot.playing);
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
    syncSourcePlaylistNowPlayingTitle(snapshot);
    updateVisualDiagnostics();
    if ((options && options.confirmedPresentation) || (matchedActiveRow && state.presentationConfirmationPending)) {
      state.presentationAppliedAt = Date.now();
      state.presentationApplyCount += 1;
      if (matchedActiveRow) state.presentationConfirmationPending = false;
    }
    return Boolean(!sourceUri || matchedActiveRow);
  }

  function nativeRowSignature(rows, uri) {
    return [
      uri,
      state.mappingGeneration,
      rows.map(function rowIdentity(row) {
        return [
          row.getAttribute && row.getAttribute("aria-rowindex") || "",
          rowTrackUri(row).split(":").pop() || "",
          rowTitleText(row)
        ].join(":");
      }).join("|")
    ].join(";");
  }

  function finishRender(startedAt, result) {
    const duration = Math.max(0, now() - startedAt);
    state.lastRenderDurationMs = duration;
    state.totalRenderDurationMs += duration;
    state.maxRenderDurationMs = Math.max(state.maxRenderDurationMs, duration);
    state.completedRenderCount += 1;
    return result;
  }

  function renderRows(options) {
    const startedAt = now();
    if (state.destroyed) return finishRender(startedAt, { ok: false, reason: "destroyed" });
    if (state.presentationSuspended) {
      state.renderPending = true;
      return finishRender(startedAt, { ok: true, reason: "transport-transition", mappedCount: state.enhancedRowCount, presentationApplied: false });
    }
    if (mode() !== "offline") {
      clearEnhancements();
      return finishRender(startedAt, { ok: true, reason: "online", mappedCount: 0 });
    }
    const uri = currentPlaylistUri();
    if (uri !== state.lastRenderedRoute) {
      state.routeChangedAt = now();
      state.firstNativeRowMountedAt = 0;
      state.firstRowClassifiedAt = 0;
      state.allVisibleRowsClassifiedAt = 0;
      state.lastClassificationLatencyMs = null;
      state.pendingRowMountAt = 0;
      state.classificationLatenciesMs = [];
      state.lastRenderSignature = "";
      state.renderedRows = [];
    }
    state.currentPlaylistUri = uri;
    const playlistState = state.playlistStates.get(uri);
    state.currentPlaylistKind = playlistState && playlistState.kind || "";
    state.currentTrackCount = playlistState && playlistState.tracks.length || 0;
    state.nativeRoutePrepared = false;
    if (!playlistState) {
      state.lastFailureReason = uri ? "playlist-not-cached" : "not-on-playlist-route";
      return finishRender(startedAt, { ok: false, reason: state.lastFailureReason, mappedCount: 0 });
    }
    ensureStyle();
    const host = playlistRoot();
    if (state.renderedHost && state.renderedHost !== host) clearEnhancements(state.renderedHost);
    const rows = nativeRows();
    state.visibleNativeRowCount = rows.length;
    if (!rows.length) {
      state.lastFailureReason = "native-route-unavailable";
      return finishRender(startedAt, { ok: false, reason: state.lastFailureReason, mappedCount: 0 });
    }
    const rowNodesUnchanged = sameRowNodes(state.renderedRows, rows);
    if (!rowNodesUnchanged) beginRowMountCycle(now());
    const signature = nativeRowSignature(rows, uri);
    if (!(options && options.force === true) &&
        signature === state.lastRenderSignature &&
        rowNodesUnchanged &&
        state.lastRenderedRoute === uri &&
        state.lastRenderedMappingGeneration === state.mappingGeneration) {
      state.skippedRenderCount += 1;
      const presentationApplied = syncPlayingRows(options);
      return finishRender(startedAt, {
        ok: state.enhancedRowCount > 0,
        reason: state.lastFailureReason || "unchanged",
        mappedCount: state.enhancedRowCount,
        presentationApplied: presentationApplied,
        skipped: true
      });
    }
    state.nativeRoutePrepared = true;
    const mapped = mapNativeRows(rows, playlistState);
    const mappedRowsForSnapshot = new Set(mapped.map(function snapshotRow(entry) { return entry.row; }));
    state.renderSnapshots.push({
      at: now(),
      route: uri,
      rowCount: rows.length,
      mappedCount: mapped.length,
      rows: rows.map(function snapshotIdentity(row) {
        return {
          rowIndex: String(row.getAttribute && row.getAttribute("aria-rowindex") || ""),
          title: rowTitleText(row),
          mapped: mappedRowsForSnapshot.has(row)
        };
      })
    });
    if (state.renderSnapshots.length > 20) state.renderSnapshots.shift();
    const mappedRows = new Set(mapped.map(function row(entry) { return entry.row; }));
    Array.prototype.forEach.call(host.querySelectorAll(ENHANCED_SELECTOR), function clearStale(row) {
      if (!mappedRows.has(row)) clearRowEnhancement(row);
    });
    mapped.forEach(function annotate(entry) {
      const row = entry.row;
      const track = entry.track;
      setAttributeIfChanged(row, "data-studify-native-local-row", "true");
      setAttributeIfChanged(row, "data-studify-native-local-playable", track.playable ? "true" : "false");
      setAttributeIfChanged(row, "data-studify-native-local-source-uri", track.sourceUri);
      setAttributeIfChanged(row, "data-studify-native-local-uri", track.localUri || "");
      setAttributeIfChanged(row, "data-studify-native-local-map-method", entry.method);
      setAttributeIfChanged(row, "data-studify-native-local-unavailable-reason", track.reason || "");
    });
    state.playableRowCount = mapped.filter(function playable(entry) { return entry.track.playable; }).length;
    state.unavailableRowCount = mapped.filter(function unavailable(entry) { return !entry.track.playable; }).length;
    state.enhancedRowCount = mapped.length;
    state.lastFailureReason = mapped.length ? "" : "native-rows-unmapped";
    state.lastRenderSignature = signature;
    state.lastRenderedRoute = uri;
    state.lastRenderedMappingGeneration = state.mappingGeneration;
    state.renderedRows = rows.slice();
    state.renderedHost = host;
    if (mapped.length && !state.firstRowClassifiedAt) state.firstRowClassifiedAt = now();
    if (mapped.length === rows.length) {
      completeRowMountCycle(now());
    }
    const presentationApplied = syncPlayingRows(options);
    return finishRender(startedAt, {
      ok: mapped.length > 0,
      reason: state.lastFailureReason || "ok",
      mappedCount: mapped.length,
      presentationApplied: presentationApplied
    });
  }

  function scheduleRender(delay) {
    state.scheduledRenderCount += 1;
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
    }, Math.max(0, Number(delay == null ? 16 : delay)));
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
        await queryAndRebuildMappings(api, options && options.mappingSource || "refreshed");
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

  async function waitForPlayer(
    expectedPlaying,
    expectedLocalUri,
    timeoutMs,
    transportOperation
  ) {
    const deadline = Date.now() + Number(timeoutMs || 1200);
    assertMacTransportOperationCurrent(
      transportOperation
    );
    let snapshot = playerSnapshot();
    while ((snapshot.playing !== expectedPlaying || expectedLocalUri && snapshot.localUri !== expectedLocalUri) && !/local_file_not_found/i.test(snapshot.restriction) && Date.now() < deadline) {
      await new Promise(function wait(resolve) { global.setTimeout(resolve, 80); });
      assertMacTransportOperationCurrent(
        transportOperation
      );
      snapshot = playerSnapshot();
    }
    assertMacTransportOperationCurrent(
      transportOperation
    );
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

  function validatedPlaybackSelection(
    sourceUri,
    playlistUri
  ) {
    const playlistState = state.playlistStates.get(playlistUri);
    const indexedPlaylistTrack = playlistState && playlistState.trackBySourceUri.get(sourceUri);
    const playlistTrack = indexedPlaylistTrack && indexedPlaylistTrack.playable ? indexedPlaylistTrack : null;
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

  async function revalidatePlaybackSelection(sourceUri, playlistUri) {
    if (isMacRuntime() && mode() === "offline") {
      // Spotify's LocalFilesAPI can remain pending after native Offline
      // isolation is active. The helper already built an exact public/raw UID
      // and path join while Online, so reuse it only while the canonical
      // schema fingerprint and complete queue remain unchanged. A cold,
      // refreshing, or invalidated mapping fails closed without starting an
      // unbounded request that would leave row input suspended.
      if (
        state.refreshPromise ||
        !warmMappingsAvailable()
      ) {
        state.playbackRevalidationSource =
          "rejected-offline-stale";
        state.rejectedOfflinePlaybackRevalidationCount += 1;
        throw new Error(
          "spotify-local-files-offline-mapping-stale"
        );
      }
      const selection = validatedPlaybackSelection(
        sourceUri,
        playlistUri
      );
      state.playbackRevalidationSource = "warm-offline";
      state.warmPlaybackRevalidationCount += 1;
      return selection;
    }
    const api = localFilesApi();
    if (!api || typeof api.getTracks !== "function" || !api._client || typeof api._client.getTracks !== "function") {
      throw new Error("spotify-local-files-api-unavailable");
    }
    if (state.refreshPromise) await state.refreshPromise;
    await queryAndRebuildMappings(api, "playback-revalidation");
    const selection = validatedPlaybackSelection(
      sourceUri,
      playlistUri
    );
    state.playbackRevalidationSource = "live-api";
    return selection;
  }

  async function pauseActiveRemoteItem(
    api,
    transportOperation
  ) {
    const snapshot = playerSnapshot();
    if (!snapshot.playing || !snapshot.localUri || /^spotify:local(?::|$)/.test(snapshot.localUri)) return false;
    if (!api || typeof api.pause !== "function") throw new Error("spotify-player-api-pause-unavailable");
    if (transportOperation) {
      transportOperation.allowedTransientLocalUri =
        snapshot.localUri;
    }
    try {
      await Promise.resolve(api.pause());
      assertMacTransportOperationCurrent(
        transportOperation
      );
      const paused = await waitForPlayer(
        false,
        snapshot.localUri,
        1200,
        transportOperation
      );
      if (paused.playing || paused.localUri !== snapshot.localUri) throw new Error("spotify-remote-preflight-pause-not-confirmed");
      state.remotePreflightPauseCount += 1;
      return true;
    }
    finally {
      if (
        transportOperation &&
        transportOperation.allowedTransientLocalUri ===
          snapshot.localUri
      ) {
        transportOperation.allowedTransientLocalUri = "";
      }
    }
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
    const transportOperation = beginMacTransportOperation(
      "play",
      localTrackUri(mapping.localTrack)
    );
    const rollbackState = transportOperation
      ? cloneTransportRollbackState(
          transportOperation.rollbackState
        )
      : captureTransportRollbackState();
    const previous = {
      playlistUri: rollbackState.activePlaylistUri,
      sourceUri: rollbackState.activeSourceTrackUri,
      localUri: rollbackState.activeLocalUri,
      contextUri: rollbackState.lastContextUri,
      queueSourceUris:
        rollbackState.lastQueueSourceUris.slice(),
      queueFingerprint:
        rollbackState.activeQueueFingerprint
    };
    beginTransportTransition("play");
    state.presentationConfirmationPending = true;
    try {
      const validated = await revalidatePlaybackSelection(sourceUri, uri);
      assertMacTransportOperationCurrent(
        transportOperation
      );
      const validatedPlaylistState = validated.playlistState;
      const validatedMapping = validated.mapping;
      const targetQueueSources = validatedPlaylistState.tracks.filter(function playable(track) {
        return track.playable;
      }).map(function source(track) {
        return track.sourceUri;
      });
      const targetQueueLocalUris = targetQueueSources.map(function localUri(source) {
        const queuedMapping = state.localBySource.get(source);
        return queuedMapping && localTrackUri(queuedMapping.localTrack) || "";
      }).filter(function genuineLocalUri(localUri) {
        return /^spotify:local(?::|$)/.test(localUri);
      });
      const targetPosition = targetQueueSources.indexOf(sourceUri);
      const targetQueueFingerprint =
        uri + "|" + targetQueueSources.join("|");
      const ownership = connectOwnership();
      if (!ownership || typeof ownership.validatePlaybackState !== "function") {
        throw new Error("connect-ownership-adapter-unavailable");
      }
      const ownershipRequest = {
        sourcePlaylistUri: uri,
        sourceTrackUri: sourceUri,
        expectedLocalUri: localTrackUri(validatedMapping.localTrack),
        contextUri: LOCAL_FILES_CONTEXT_URI,
        allowedLocalUris: targetQueueLocalUris,
        queueFingerprint: targetQueueFingerprint
      };
      if (transportOperation) {
        if (
          typeof ownership.beginLocalTransportIntent !==
          "function"
        ) {
          throw new Error(
            "connect-local-transport-intent-unavailable"
          );
        }
        transportOperation.connectOwnershipIntent =
          ownership.beginLocalTransportIntent(
            ownershipRequest
          );
        if (!transportOperation.connectOwnershipIntent) {
          throw new Error(
            "connect-local-transport-intent-rejected"
          );
        }
        ownershipRequest.transportIntent =
          transportOperation.connectOwnershipIntent;
      }
      const ownershipValidation = await Promise.resolve(
        ownership.validatePlaybackState(ownershipRequest)
      );
      assertMacTransportOperationCurrent(
        transportOperation
      );
      if (!ownershipValidation || ownershipValidation.ok !== true) {
        throw new Error(ownershipValidation && ownershipValidation.failureReason || "connect-ownership-validation-failed");
      }
      // A confirmed isolated renderer may create its own Local Files queue, but
      // the account-level current item can still belong to another device. Only
      // a confirmed local Connect owner may receive this compatibility pause.
      if (ownershipValidation.mayPauseAccountItem === true) {
        await pauseActiveRemoteItem(
          api,
          transportOperation
        );
      }
      assertMacTransportOperationCurrent(
        transportOperation
      );
      state.playRequestCount += 1;
      state.lastTransportAction = "play";
      state.previousActivePlaylistUri = previous.playlistUri;
      state.previousQueueSourceUris = previous.queueSourceUris.slice();
      state.previousQueueFingerprint = previous.queueFingerprint;
      state.lastQueueSourceUris = targetQueueSources.slice();
      state.activeQueueFingerprint =
        targetQueueFingerprint;
      state.selectedQueuePosition = targetPosition >= 0 ? targetPosition + 1 : 0;
      state.targetPredecessorSourceUri = targetPosition > 0 ? targetQueueSources[targetPosition - 1] : "";
      state.restartPositionMs = null;
      if (previous.playlistUri && previous.playlistUri !== uri) {
        state.contextSwitchCount += 1;
        state.lastContextSwitchFrom = previous.playlistUri;
        state.lastContextSwitchTo = uri;
      }
      state.activePlaylistUri = uri;
      state.activeSourceTrackUri = sourceUri;
      state.activeLocalUri = localTrackUri(validatedMapping.localTrack);
      state.lastContextUri = LOCAL_FILES_CONTEXT_URI;
      const playbackContext = {
        uri: LOCAL_FILES_CONTEXT_URI,
        pages: [{ items: validatedPlaylistState.queueItems }]
      };
      if (isMacRuntime()) {
        // Spotify's macOS PlayerAPI routes page-backed Local Files contexts
        // through its native list player only when `url` is absent. Supplying
        // the logical playlist as a context URL selects the generic streaming
        // path, which resolves the play request but clears playback Offline.
        playbackContext.metadata = {
          context_description: String(validatedPlaylistState.name || ""),
          source_playlist_uri: uri,
          source_playlist_kind: String(validatedPlaylistState.kind || "")
        };
      }
      await Promise.resolve(api.play(
        playbackContext,
        { featureIdentifier: "local_files" },
        { skipTo: { uri: state.activeLocalUri } }
      ));
      assertMacTransportOperationCurrent(
        transportOperation
      );
      const expectedLocalUri = transportOperation
        ? transportOperation.expectedLocalUri
        : state.activeLocalUri;
      const snapshot = await waitForPlayer(
        true,
        expectedLocalUri,
        1800,
        transportOperation
      );
      if (!snapshot.playing || snapshot.localUri !== expectedLocalUri) throw new Error("spotify-local-files-playback-not-started");
      if (typeof ownership.confirmLocalPlaybackSession !== "function") {
        throw new Error("connect-local-session-confirmation-unavailable");
      }
      // PlayerAPI.play creates a fresh Spotify playback/session identity. Rebind
      // the already-authorized local owner token before accepting player events
      // so a previous local item cannot leave stale row state behind.
      const confirmationRequest = {
        playbackId: snapshot.playbackId,
        sessionId: snapshot.sessionId,
        contextUri: snapshot.contextUri || LOCAL_FILES_CONTEXT_URI,
        expectedLocalUri: snapshot.localUri,
        sourcePlaylistUri: uri,
        sourceTrackUri: sourceUri,
        allowedLocalUris: targetQueueLocalUris,
        queueFingerprint: transportOperation
          ? targetQueueFingerprint
          : state.activeQueueFingerprint
      };
      if (
        transportOperation &&
        transportOperation.connectOwnershipIntent
      ) {
        confirmationRequest.transportIntent =
          transportOperation.connectOwnershipIntent;
      }
      const confirmedSession = await Promise.resolve(
        ownership.confirmLocalPlaybackSession(
          confirmationRequest
        )
      );
      assertMacTransportOperationCurrent(
        transportOperation
      );
      if (!confirmedSession || confirmedSession.ok !== true) {
        throw new Error(confirmedSession && confirmedSession.failureReason || "connect-local-session-confirmation-failed");
      }
      state.restartPositionMs = snapshot.progressMs;
      state.lastFailureReason = "";
      state.lastActivationFailureReason = "";
      finishActivation();
      await finishTransportTransition(true, snapshot);
      finishMacTransportOperation(
        transportOperation
      );
      return { ok: true, action: "play", sourceTrackUri: sourceUri, localUri: expectedLocalUri, playlistUri: uri, contextUri: state.lastContextUri, queueCount: validatedPlaylistState.queueItems.length };
    }
    catch (error) {
      if (
        transportOperation &&
        !macTransportOperationIsCurrent(
          transportOperation
        )
      ) {
        return macTransportSupersededResult(
          transportOperation,
          {
            sourceTrackUri: sourceUri,
            localUri:
              transportOperation.expectedLocalUri,
            playlistUri: uri
          }
        );
      }
      const reason = error && error.message || String(error);
      if (reason === "spotify-local-file-not-found") observeLocalFileRestriction(sourceUri);
      if (transportOperation) {
        restoreTransportRollbackState(
          transportOperation.rollbackState
        );
      }
      else {
        state.activePlaylistUri = previous.playlistUri;
        state.activeSourceTrackUri = previous.sourceUri;
        state.activeLocalUri = previous.localUri;
        state.lastContextUri = previous.contextUri;
        state.lastQueueSourceUris =
          previous.queueSourceUris.slice();
        state.activeQueueFingerprint =
          previous.queueFingerprint;
      }
      state.lastFailureReason = reason;
      state.lastActivationFailureReason = reason;
      state.lastTransportAction = "failed";
      state.presentationConfirmationPending = false;
      finishActivation();
      await finishTransportTransition(false);
      finishMacTransportOperation(
        transportOperation
      );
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
    const operationPlaylistUri =
      state.activePlaylistUri;
    const operationSourceTrackUri =
      state.activeSourceTrackUri;
    const operationLocalUri = state.activeLocalUri;
    const operationContextUri = state.lastContextUri;
    const transportOperation = beginMacTransportOperation(
      action,
      operationLocalUri
    );
    if (shouldPause) state.pauseRequestCount += 1;
    else state.resumeRequestCount += 1;
    state.lastTransportAction = action;
    beginTransportTransition(action);
    state.presentationConfirmationPending = true;
    try {
      // PlayerAPI.pause/resume accept an optional native origin enum. The
      // local_files feature identifier belongs to PlayerAPI.play's options,
      // not to these transport methods.
      await Promise.resolve(api[action]());
      assertMacTransportOperationCurrent(
        transportOperation
      );
      const expectedLocalUri = transportOperation
        ? operationLocalUri
        : state.activeLocalUri;
      const next = await waitForPlayer(
        !shouldPause,
        expectedLocalUri,
        1200,
        transportOperation
      );
      if (next.playing === shouldPause) throw new Error("spotify-local-files-" + action + "-not-confirmed");
      state.lastFailureReason = "";
      state.lastActivationFailureReason = "";
      finishActivation();
      await finishTransportTransition(true, next);
      finishMacTransportOperation(
        transportOperation
      );
      return {
        ok: true,
        action: action,
        playlistUri: transportOperation
          ? operationPlaylistUri
          : state.activePlaylistUri,
        sourceTrackUri: transportOperation
          ? operationSourceTrackUri
          : state.activeSourceTrackUri,
        localUri: expectedLocalUri,
        contextUri: transportOperation
          ? operationContextUri
          : state.lastContextUri
      };
    }
    catch (error) {
      if (
        transportOperation &&
        !macTransportOperationIsCurrent(
          transportOperation
        )
      ) {
        return macTransportSupersededResult(
          transportOperation,
          {
            playlistUri: operationPlaylistUri,
            sourceTrackUri:
              operationSourceTrackUri,
            localUri: operationLocalUri,
            contextUri: operationContextUri
          }
        );
      }
      const reason = error && error.message || String(error);
      if (reason === "spotify-local-file-not-found") observeLocalFileRestriction(operationSourceTrackUri);
      if (transportOperation) {
        restoreTransportRollbackState(
          transportOperation.rollbackState
        );
      }
      state.lastFailureReason = reason;
      state.lastActivationFailureReason = reason;
      state.lastTransportAction = "failed";
      state.presentationConfirmationPending = false;
      finishActivation();
      await finishTransportTransition(false);
      finishMacTransportOperation(
        transportOperation
      );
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

  function playlistHeaderGestureIntent(uri, headerButton) {
    const controlState = String(
      headerButton &&
      headerButton.getAttribute &&
      headerButton.getAttribute(
        "data-studify-native-local-control-state"
      ) ||
      ""
    );
    if (controlState === "pause") return "pause";
    const ownsActiveContext = Boolean(
      state.activePlaylistUri === uri &&
      state.activeLocalUri &&
      playlistOwnsLocalUri(uri, state.activeLocalUri)
    );
    if (controlState === "play" && ownsActiveContext) return "resume";
    return "initial-play";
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
      if (!claimGesture("row:" + currentPlaylistUri() + ":" + sourceUri)) return;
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
    const gestureKey = isMacRuntime()
      ? "playlist-header:" + uri + ":" +
        playlistHeaderGestureIntent(uri, headerButton)
      : "playlist-header:" + uri;
    if (!claimGesture(gestureKey)) return;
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

  function observeMacPlayerProgress() {
    if (
      !isMacRuntime() ||
      state.destroyed ||
      mode() !== "offline"
    ) return;
    const ownership = connectOwnership();
    if (
      !ownership ||
      typeof ownership.observeLocalPlaybackProgress !== "function"
    ) {
      state.playerProgressObservationFailureCount += 1;
      return;
    }
    const player = spotifyPlayer();
    const mapping =
      state.localBySource.get(state.activeSourceTrackUri);
    const song = mapping && mapping.song || {};
    const music = song.music || {};
    let progressMs = 0;
    try {
      progressMs = Number(
        player && typeof player.getProgress === "function"
          ? player.getProgress()
          : player && player.data &&
            (
              player.data.progressMs != null
                ? player.data.progressMs
                : player.data.progress
            )
      );
    }
    catch (_) {
      state.playerProgressObservationFailureCount += 1;
      return;
    }
    const durationMs = Number(
      song.lengthMs ||
      song.durationMs ||
      music.durationMs ||
      0
    );
    state.playerProgressObservationCount += 1;
    try {
      const result = ownership.observeLocalPlaybackProgress({
        expectedLocalUri: state.activeLocalUri,
        progressMs: progressMs,
        durationMs: durationMs
      });
      if (result && result.armed === true) {
        state.playerProgressObservationArmedCount += 1;
      }
    }
    catch (_) {
      state.playerProgressObservationFailureCount += 1;
    }
  }

  function cancelMacPlayerPresentationRetries() {
    if (!isMacRuntime()) return 0;
    const timers = Array.from(
      state.playerPresentationRetryTimers
    );
    timers.forEach(function cancel(timer) {
      try { global.clearTimeout(timer); } catch (_) {}
    });
    state.playerPresentationRetryTimers.clear();
    return timers.length;
  }

  function invalidateMacPlayerEventLifecycle() {
    if (!isMacRuntime()) return false;
    state.playerEventLifecycleEpoch += 1;
    cancelMacPlayerPresentationRetries();
    return true;
  }

  function beginMacPlayerEventReceipt() {
    return {
      lifecycleEpoch: state.playerEventLifecycleEpoch,
      receipt: ++state.playerEventReceiptSequence
    };
  }

  function macPlayerEventIsCurrent(eventReceipt) {
    return Boolean(
      isMacRuntime() &&
      eventReceipt &&
      state.destroyed !== true &&
      mode() === "offline" &&
      eventReceipt.lifecycleEpoch ===
        state.playerEventLifecycleEpoch
    );
  }

  function acceptMacPlayerEventReceipt(eventReceipt) {
    if (
      !macPlayerEventIsCurrent(eventReceipt) ||
      eventReceipt.receipt <=
        state.latestAcceptedPlayerEventReceipt
    ) return false;
    state.latestAcceptedPlayerEventReceipt =
      eventReceipt.receipt;
    cancelMacPlayerPresentationRetries();
    return true;
  }

  function scheduleMacPlayerPresentationRetry(
    delay,
    callback
  ) {
    let timer = 0;
    timer = global.setTimeout(function retry() {
      state.playerPresentationRetryTimers.delete(timer);
      callback();
    }, delay);
    state.playerPresentationRetryTimers.add(timer);
    return timer;
  }

  function macPlayerPresentationSignature(snapshot) {
    return JSON.stringify([
      String(snapshot && snapshot.localUri || ""),
      String(snapshot && snapshot.playbackId || ""),
      String(snapshot && snapshot.sessionId || ""),
      String(snapshot && snapshot.contextUri || ""),
      Boolean(snapshot && snapshot.playing),
      Boolean(snapshot && snapshot.paused),
      Boolean(snapshot && snapshot.buffering),
      String(snapshot && snapshot.restriction || "")
    ]);
  }

  function macPlayerIdentityChanged(anchor, latest) {
    return Boolean(
      anchor &&
      latest &&
      (
        latest.playbackId !== anchor.playbackId ||
        latest.sessionId !== anchor.sessionId ||
        latest.contextUri !== anchor.contextUri
      )
    );
  }

  function macPlayerPresentationRetryDelays(name) {
    return name === "songchange"
      ? [32, 96, 250, 500, 1000, 2000]
      : [32, 96];
  }

  function macPlayerEventLogicalOrigin(name, snapshot) {
    if (
      name !== "songchange" ||
      !isMacRuntime() ||
      mode() !== "offline" ||
      !snapshot ||
      !snapshot.localUri ||
      snapshot.contextUri !== LOCAL_FILES_CONTEXT_URI
    ) return null;
    const playlistUri =
      canonicalPlaylistUri(state.activePlaylistUri);
    const playlistState =
      state.playlistStates.get(playlistUri);
    const queueSourceUris =
      state.lastQueueSourceUris.map(canonicalTrackUri);
    if (
      !playlistUri ||
      !playlistState ||
      !queueSourceUris.length ||
      queueSourceUris.some(function missing(uri) {
        return !uri;
      })
    ) return null;
    const queueFingerprint =
      playlistUri + "|" + queueSourceUris.join("|");
    if (
      !state.activeQueueFingerprint ||
      state.activeQueueFingerprint !== queueFingerprint ||
      !playlistOwnsLocalUri(playlistUri, snapshot.localUri)
    ) return null;
    const allowedLocalUris = queueSourceUris.map(
      function mapLocalUri(sourceUri) {
        const mapping = state.localBySource.get(sourceUri);
        return mapping &&
          localTrackUri(mapping.localTrack) || "";
      }
    );
    if (
      allowedLocalUris.some(function missing(localUri) {
        return !/^spotify:local(?::|$)/.test(localUri);
      })
    ) return null;
    const sourceTrackUri = canonicalTrackUri(
      state.sourceByLocal.get(snapshot.localUri)
    );
    const queueIndex =
      queueSourceUris.indexOf(sourceTrackUri);
    if (
      queueIndex < 0 ||
      allowedLocalUris[queueIndex] !== snapshot.localUri
    ) return null;
    return {
      sourcePlaylistUri: playlistUri,
      sourceTrackUri: sourceTrackUri,
      allowedLocalUris: allowedLocalUris,
      queueFingerprint: queueFingerprint
    };
  }

  function macPlayerEventOwnershipRequest(name, snapshot) {
    const request = {
      event: name,
      playbackId: snapshot.playbackId,
      sessionId: snapshot.sessionId,
      expectedLocalUri: snapshot.localUri,
      contextUri: snapshot.contextUri
    };
    const origin = macPlayerEventLogicalOrigin(
      name,
      snapshot
    );
    if (origin) {
      state.playerLogicalOriginPropagationCount += 1;
      state.playerLogicalOriginSourceTrackUri =
        origin.sourceTrackUri;
      state.playerLogicalOriginLocalUri =
        snapshot.localUri;
      Object.assign(request, origin);
    }
    else if (
      name === "songchange" &&
      state.activePlaylistUri &&
      state.activeQueueFingerprint
    ) {
      state.playerLogicalOriginFailureCount += 1;
    }
    return request;
  }

  function connectFilteredPlayerEvent(name) {
    return function handlePlayerEvent() {
      const ownership = connectOwnership();
      if (!ownership || typeof ownership.validatePlayerEvent !== "function") {
        state.lastFailureReason = "connect-ownership-adapter-unavailable";
        return;
      }
      if (!isMacRuntime()) {
        const snapshot = playerSnapshot();
        Promise.resolve(ownership.validatePlayerEvent({
          event: name,
          playbackId: snapshot.playbackId,
          sessionId: snapshot.sessionId,
          expectedLocalUri: snapshot.localUri,
          contextUri: snapshot.contextUri
        })).then(function accepted(result) {
          if (!result || result.ok !== true) return;
          syncPlayingRows();
        }).catch(function rejected(error) {
          state.lastFailureReason = error && error.message ||
            "connect-player-event-validation-failed";
        });
        return;
      }
      if (state.destroyed || mode() !== "offline") return;
      const eventReceipt = beginMacPlayerEventReceipt();
      const observedTransportGeneration =
        state.transportOperationGeneration;
      let presentationSequence = 0;
      let retryObservationSequence = 0;
      let latestAppliedRetryObservation = 0;
      let latestAppliedPresentationSignature = "";
      let retriesSettled = false;
      const pendingRevalidationSignatures = new Set();
      Promise.resolve(readPlayerSnapshot()).then(
        function validateTrustedSnapshot(snapshot) {
          if (!macPlayerEventIsCurrent(eventReceipt)) {
            return null;
          }
          return Promise.resolve(ownership.validatePlayerEvent(
            macPlayerEventOwnershipRequest(
              name,
              snapshot
            )
          )).then(function attachSnapshot(result) {
            return { result: result, snapshot: snapshot };
          });
        }
      ).then(function accepted(outcome) {
        if (!outcome) return;
        if (
          !outcome.result ||
          outcome.result.ok !== true ||
          !acceptMacPlayerEventReceipt(eventReceipt)
        ) return;
        supersedeMacTransportForTrustedPlayerEvent(
          name,
          outcome.snapshot,
          observedTransportGeneration
        );
        // Only a trusted event may supersede a prior presentation update.
        // In particular, a concurrent onplaypause event cannot cancel the
        // songchange that is authorized to rebind a rotated Mac session.
        presentationSequence =
          ++state.playerPresentationSequence;
        rememberTrustedPlayerSnapshot(outcome.snapshot);
        latestAppliedPresentationSignature =
          macPlayerPresentationSignature(outcome.snapshot);
        const applied = syncPlayingRows({
          snapshot: outcome.snapshot
        });
        if (!applied) {
          const rendered = renderRows({
            force: true,
            snapshot: outcome.snapshot
          });
          if (
            !rendered ||
            rendered.presentationApplied !== true
          ) {
            scheduleRender(16);
          }
        }
        macPlayerPresentationRetryDelays(name).forEach(
          function retryDelay(delay) {
            scheduleMacPlayerPresentationRetry(
              delay,
              function retryAfterSpotifyCommit() {
                if (
                  retriesSettled ||
                  !macPlayerEventIsCurrent(eventReceipt) ||
                  eventReceipt.receipt !==
                    state.latestAcceptedPlayerEventReceipt ||
                  presentationSequence !==
                    state.playerPresentationSequence
                ) return;
                const retryObservation =
                  ++retryObservationSequence;
                Promise.resolve(readPlayerSnapshot()).then(
                  function applyLatest(latest) {
                  state.playerPresentationRetryReadCount += 1;
                  if (
                    retriesSettled ||
                    !macPlayerEventIsCurrent(eventReceipt) ||
                    eventReceipt.receipt !==
                      state.latestAcceptedPlayerEventReceipt ||
                    presentationSequence !==
                      state.playerPresentationSequence ||
                    !latest.localUri ||
                    latest.localUri !== outcome.snapshot.localUri
                  ) return;
                  const latestSignature =
                    macPlayerPresentationSignature(latest);
                  const identityChanged =
                    macPlayerIdentityChanged(
                      outcome.snapshot,
                      latest
                    );
                  const forcePresentationRepair =
                    delay <= 96 && !identityChanged;
                  if (
                    !forcePresentationRepair &&
                    latestSignature ===
                      latestAppliedPresentationSignature
                  ) return;

                  const applyTrustedLatest =
                    function applyTrustedLatest() {
                      if (
                        retriesSettled ||
                        !macPlayerEventIsCurrent(eventReceipt) ||
                        eventReceipt.receipt !==
                          state.latestAcceptedPlayerEventReceipt ||
                        presentationSequence !==
                          state.playerPresentationSequence ||
                        retryObservation <=
                          latestAppliedRetryObservation
                      ) return;
                      if (
                        !forcePresentationRepair &&
                        latestSignature ===
                          latestAppliedPresentationSignature
                      ) return;
                      latestAppliedRetryObservation =
                        retryObservation;
                      latestAppliedPresentationSignature =
                        latestSignature;
                      state.playerPresentationRetryCount += 1;
                      rememberTrustedPlayerSnapshot(latest);
                      const rendered = renderRows({
                        force: true,
                        snapshot: latest
                      });
                      if (
                        !rendered ||
                        rendered.presentationApplied !== true
                      ) {
                        scheduleRender(16);
                      }
                      if (
                        identityChanged &&
                        latest.playing === true &&
                        latest.buffering !== true
                      ) {
                        retriesSettled = true;
                        state.playerPresentationSettledCount += 1;
                        cancelMacPlayerPresentationRetries();
                      }
                    };

                  if (!identityChanged) {
                    applyTrustedLatest();
                    return;
                  }
                  if (
                    name !== "songchange" ||
                    pendingRevalidationSignatures.has(
                      latestSignature
                    )
                  ) return;
                  pendingRevalidationSignatures.add(
                    latestSignature
                  );
                  state.playerPresentationRevalidationCount += 1;
                  return Promise.resolve(
                    ownership.validatePlayerEvent(
                      macPlayerEventOwnershipRequest(
                        name,
                        latest
                      )
                    )
                  ).then(
                    function applyRevalidatedLatest(result) {
                      pendingRevalidationSignatures.delete(
                        latestSignature
                      );
                      if (!result || result.ok !== true) {
                        state
                          .playerPresentationRevalidationRejectedCount += 1;
                        return;
                      }
                      applyTrustedLatest();
                    },
                    function rejectRevalidation() {
                      pendingRevalidationSignatures.delete(
                        latestSignature
                      );
                      state
                        .playerPresentationRevalidationRejectedCount += 1;
                    }
                  );
                  }
                ).catch(function ignoredRetryFailure() {});
              }
            );
          }
        );
      }).catch(function rejected(error) {
        if (!macPlayerEventIsCurrent(eventReceipt)) return;
        state.lastFailureReason = error && error.message || "connect-player-event-validation-failed";
      });
    };
  }

  function addLifecycleListener(target, name, handler, options) {
    if (!target || typeof target.addEventListener !== "function") return;
    target.addEventListener(name, handler, options);
    state.lifecycleListeners.push({ target: target, name: name, handler: handler, options: options });
  }

  function nodeTouchesNativeRows(node) {
    if (!node || typeof node !== "object") return false;
    if (typeof node.matches === "function" && node.matches(ROW_SELECTOR)) return true;
    if (typeof node.closest === "function" && node.closest(ROW_SELECTOR)) return true;
    return Boolean(typeof node.querySelector === "function" && node.querySelector(ROW_SELECTOR));
  }

  function relevantRowMutations(records) {
    return (records || []).some(function relevant(record) {
      if (nodeTouchesNativeRows(record && record.target)) return true;
      return Array.prototype.some.call(record && record.addedNodes || [], nodeTouchesNativeRows) ||
        Array.prototype.some.call(record && record.removedNodes || [], nodeTouchesNativeRows);
    });
  }

  function nodeTouchesNowPlayingView(node) {
    if (!node || typeof node !== "object") return false;
    if (
      typeof node.matches === "function" &&
      (
        node.matches(NOW_PLAYING_VIEW_ROOT_SELECTOR) ||
        node.matches(".main-watchFeed-contentWrapper") ||
        node.matches("h1")
      ) &&
      (
        node.matches(NOW_PLAYING_VIEW_ROOT_SELECTOR) ||
        typeof node.closest === "function" &&
        Boolean(node.closest(NOW_PLAYING_VIEW_ROOT_SELECTOR))
      )
    ) return true;
    if (
      typeof node.closest === "function" &&
      node.closest(NOW_PLAYING_VIEW_ROOT_SELECTOR)
    ) return true;
    return Boolean(
      typeof node.querySelector === "function" &&
      (
        node.querySelector(NOW_PLAYING_VIEW_ROOT_SELECTOR) ||
        node.querySelector(NOW_PLAYING_VIEW_TITLE_SELECTOR)
      )
    );
  }

  function relevantNowPlayingViewMutations(records) {
    return (records || []).some(function relevant(record) {
      if (nodeTouchesNowPlayingView(record && record.target)) {
        return true;
      }
      return Array.prototype.some.call(
        record && record.addedNodes || [],
        nodeTouchesNowPlayingView
      ) || Array.prototype.some.call(
        record && record.removedNodes || [],
        nodeTouchesNowPlayingView
      );
    });
  }

  function scheduleSourcePlaylistTitleSync() {
    if (state.originSyncTimer || state.destroyed) return;
    state.originSyncTimer = global.setTimeout(
      function syncLater() {
        state.originSyncTimer = 0;
        syncSourcePlaylistNowPlayingTitle();
      },
      0
    );
  }

  function bindNowPlayingOriginObserver() {
    if (
      !isMacRuntime() ||
      !global.MutationObserver ||
      state.destroyed ||
      state.originObserver ||
      !global.document.body
    ) return false;
    state.originObserver = new global.MutationObserver(
      function changed(records) {
        if (!relevantNowPlayingViewMutations(records)) return;
        scheduleSourcePlaylistTitleSync();
      }
    );
    state.originObserver.observe(global.document.body, {
      childList: true,
      characterData: true,
      subtree: true
    });
    return true;
  }

  function bindPlaylistObserver() {
    if (!global.MutationObserver || state.destroyed) return false;
    const root = centerRoot() || playlistRoot();
    if (!root) return false;
    if (state.observer && state.observerRoot === root) return true;
    if (state.observer) state.observer.disconnect();
    state.observerRoot = root;
    state.observer = new global.MutationObserver(function changed(records) {
      state.observerCallbackCount += 1;
      if (!relevantRowMutations(records)) {
        state.observerIgnoredCount += 1;
        return;
      }
      state.observerRelevantCount += 1;
      const rows = nativeRows();
      const rowsChanged = Boolean(rows.length && !sameRowNodes(state.renderedRows, rows));
      if (rowsChanged) {
        beginRowMountCycle(now());
        if (mode() === "offline" && warmMappingsAvailable() && !state.presentationSuspended) {
          state.incrementalRenderCount += 1;
          renderRows({ incrementalMount: true });
        }
      }
      // Keep one delayed consistency pass for removals, React node reuse, and
      // presentation state that changes after the mount callback.
      scheduleRender(16);
    });
    state.observer.observe(root, { childList: true, subtree: true });
    return true;
  }

  function scheduleObserverBind() {
    if (state.observerBindTimer) return;
    state.observerBindTimer = global.setTimeout(function bindLater() {
      state.observerBindTimer = 0;
      bindPlaylistObserver();
    }, 0);
  }

  function markRouteChanged() {
    state.routeChangedAt = now();
    state.firstNativeRowMountedAt = 0;
    state.firstRowClassifiedAt = 0;
    state.allVisibleRowsClassifiedAt = 0;
    state.lastClassificationLatencyMs = null;
    state.pendingRowMountAt = 0;
    state.classificationLatenciesMs = [];
    state.lastRenderSignature = "";
    state.renderedRows = [];
    scheduleObserverBind();
    scheduleRender(16);
  }

  function installLifecycle() {
    addLifecycleListener(global.document, "click", interceptActivation, true);
    addLifecycleListener(global.document, "dblclick", interceptActivation, true);
    addLifecycleListener(global, "studify:download-cache-updated", function cacheUpdated() {
      state.mappingCacheFingerprint = "";
      state.mappingSource = "stale-cache";
      refresh({ requestIndex: true, timeoutMs: 5000, mappingSource: "cache-update" });
    });
    addLifecycleListener(global, "popstate", markRouteChanged);
    addLifecycleListener(global, "studify:modechange", function modeChanged(event) {
      const next = event && event.detail && event.detail.mode || mode();
      if (next === "offline") {
        state.modeChangeReceivedAt = now();
        if (nativeRows().length) beginRowMountCycle(state.modeChangeReceivedAt);
        state.offlineRenderSequence += 1;
        beginTransportTransition("native-offline-render");
      }
      else {
        state.offlineRenderSequence += 1;
        invalidateMacPlayerEventLifecycle();
        if (state.activeTransportOperation) {
          markMacTransportOperationSuperseded(
            state.activeTransportOperation,
            "mode-online",
            ""
          );
        }
        cancelTransportTransition();
        resetInteractionDedup();
        clearTrustedPlayerSnapshot();
        clearEnhancements();
      }
    });
    addLifecycleListener(global, "studify:offlinechange", function connectivityChanged(event) {
      const offline = Boolean(event && event.detail && event.detail.offline);
      if (!offline) return;
      state.offlineChangeReceivedAt = now();
      const sequence = state.offlineRenderSequence;
      scheduleObserverBind();
      Promise.resolve().then(async function settleNativeOfflineRender() {
        if (sequence !== state.offlineRenderSequence || mode() !== "offline") return;
        if (warmMappingsAvailable()) {
          state.mappingSource = "warm";
          state.warmRenderCount += 1;
        }
        else {
          state.coldRefreshCount += 1;
          await refresh({ timeoutMs: 3000, mappingSource: "offline-cold-refresh" });
        }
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
    bindPlaylistObserver();
    bindNowPlayingOriginObserver();
    try {
      const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
      if (history && typeof history.listen === "function") state.historyUnlisten = history.listen(markRouteChanged);
    }
    catch (_) {}
    const playerEvents = ["songchange", "onplaypause"];
    if (isMacRuntime()) {
      addPlayerListener("onprogress", observeMacPlayerProgress);
    }
    else {
      playerEvents.push("onprogress");
    }
    playerEvents.forEach(function listen(name) {
      addPlayerListener(name, connectFilteredPlayerEvent(name));
    });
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
      visibleNativeRowCount: state.visibleNativeRowCount,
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
      previousActivePlaylistUri: state.previousActivePlaylistUri,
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
      activeArtworkUrl: String(activeItem.imageUrl || activeItem.images && activeItem.images[0] && activeItem.images[0].url || ""),
      lastActivationSurface: state.lastActivationSurface,
      lastTransportAction: state.lastTransportAction,
      routeBeforeActivation: state.routeBeforeActivation,
      routeAfterActivation: state.routeAfterActivation,
      playlistHeaderState: state.playlistHeaderState,
      lastContextUri: state.lastContextUri,
      previousQueueSourceUris: state.previousQueueSourceUris.slice(),
      lastQueueSourceUris: state.lastQueueSourceUris.slice(),
      previousQueueFingerprint: state.previousQueueFingerprint,
      activeQueueFingerprint: state.activeQueueFingerprint,
      sourcePlaylistTitleText: state.sourcePlaylistTitleText,
      sourcePlaylistTitleNodeCount:
        state.sourcePlaylistTitleNodeCount,
      sourcePlaylistTitleApplyCount:
        state.sourcePlaylistTitleApplyCount,
      contextSwitchCount: state.contextSwitchCount,
      lastContextSwitchFrom: state.lastContextSwitchFrom,
      lastContextSwitchTo: state.lastContextSwitchTo,
      selectedQueuePosition: state.selectedQueuePosition,
      targetPredecessorSourceUri: state.targetPredecessorSourceUri,
      restartPositionMs: state.restartPositionMs,
      lastFailureReason: state.lastActivationFailureReason || state.lastFailureReason,
      lastActivationFailureReason: state.lastActivationFailureReason,
      refreshCount: state.refreshCount,
      indexRequestCount: state.indexRequestCount,
      folderRescanCount: state.folderRescanCount,
      playRequestCount: state.playRequestCount,
      pauseRequestCount: state.pauseRequestCount,
      resumeRequestCount: state.resumeRequestCount,
      remotePreflightPauseCount: state.remotePreflightPauseCount,
      duplicateSuppressedCount: state.duplicateSuppressedCount,
      transportOperationGeneration:
        state.transportOperationGeneration,
      transportSupersededCount:
        state.transportSupersededCount,
      activeTransportOperationAction:
        state.activeTransportOperation &&
        state.activeTransportOperation.action || "",
      activeTransportExpectedLocalUri:
        state.activeTransportOperation &&
        state.activeTransportOperation.expectedLocalUri || "",
      lastTransportSupersededReason:
        state.lastTransportSupersededReason,
      lastTransportSupersededByLocalUri:
        state.lastTransportSupersededByLocalUri,
      validatedMappings: validatedMappings,
      validatedMappingCount: validatedMappings.length,
      mappingInvalidatedCount: state.mappingInvalidatedCount,
      mappingGeneration: state.mappingGeneration,
      mappingCacheFingerprint: state.mappingCacheFingerprint,
      mappingSource: state.mappingSource,
      mappingReadyAt: state.mappingReadyAt,
      playbackRevalidationSource:
        state.playbackRevalidationSource,
      warmPlaybackRevalidationCount:
        state.warmPlaybackRevalidationCount,
      rejectedOfflinePlaybackRevalidationCount:
        state.rejectedOfflinePlaybackRevalidationCount,
      performance: {
        apiCallCounts: Object.assign({}, state.apiCallCounts),
        apiCallDurationMs: Object.assign({}, state.apiCallDurationMs),
        observerCallbackCount: state.observerCallbackCount,
        observerRelevantCount: state.observerRelevantCount,
        observerIgnoredCount: state.observerIgnoredCount,
        incrementalRenderCount: state.incrementalRenderCount,
        scheduledRenderCount: state.scheduledRenderCount,
        completedRenderCount: state.completedRenderCount,
        skippedRenderCount: state.skippedRenderCount,
        totalRenderDurationMs: state.totalRenderDurationMs,
        lastRenderDurationMs: state.lastRenderDurationMs,
        maxRenderDurationMs: state.maxRenderDurationMs,
        renderSnapshots: state.renderSnapshots.map(function copy(snapshot) {
          return {
            at: snapshot.at,
            route: snapshot.route,
            rowCount: snapshot.rowCount,
            mappedCount: snapshot.mappedCount,
            rows: snapshot.rows.map(function copyRow(row) { return Object.assign({}, row); })
          };
        }),
        routeChangedAt: state.routeChangedAt,
        modeChangeReceivedAt: state.modeChangeReceivedAt,
        offlineChangeReceivedAt: state.offlineChangeReceivedAt,
        firstNativeRowMountedAt: state.firstNativeRowMountedAt,
        firstRowClassifiedAt: state.firstRowClassifiedAt,
        allVisibleRowsClassifiedAt: state.allVisibleRowsClassifiedAt,
        classificationLatencyMs: state.lastClassificationLatencyMs,
        classificationLatencySamplesMs: state.classificationLatenciesMs.slice(),
        classificationMedianMs: percentile(state.classificationLatenciesMs, 0.5),
        classificationP95Ms: percentile(state.classificationLatenciesMs, 0.95),
        classificationMaximumMs: state.classificationLatenciesMs.length
          ? Math.max.apply(Math, state.classificationLatenciesMs)
          : null,
        pendingRowMountAt: state.pendingRowMountAt,
        warmRenderCount: state.warmRenderCount,
        coldRefreshCount: state.coldRefreshCount,
        observerScoped: Boolean(state.observerRoot),
        renderedRoute: state.lastRenderedRoute
      },
      presentationAppliedAt: state.presentationAppliedAt,
      presentationApplyCount: state.presentationApplyCount,
      restrictionObservedAt: state.restrictionObservedAt,
      presentationSuspended: state.presentationSuspended,
      transportTransition: state.transportTransition,
      playerPresentationSequence:
        state.playerPresentationSequence,
      playerPresentationRetryCount:
        state.playerPresentationRetryCount,
      playerPresentationRetryReadCount:
        state.playerPresentationRetryReadCount,
      playerPresentationRevalidationCount:
        state.playerPresentationRevalidationCount,
      playerPresentationRevalidationRejectedCount:
        state.playerPresentationRevalidationRejectedCount,
      playerPresentationSettledCount:
        state.playerPresentationSettledCount,
      playerProgressObservationCount:
        state.playerProgressObservationCount,
      playerProgressObservationArmedCount:
        state.playerProgressObservationArmedCount,
      playerProgressObservationFailureCount:
        state.playerProgressObservationFailureCount,
      playerLogicalOriginPropagationCount:
        state.playerLogicalOriginPropagationCount,
      playerLogicalOriginFailureCount:
        state.playerLogicalOriginFailureCount,
      playerLogicalOriginSourceTrackUri:
        state.playerLogicalOriginSourceTrackUri,
      playerLogicalOriginLocalUri:
        state.playerLogicalOriginLocalUri,
      playerEventLifecycleEpoch:
        state.playerEventLifecycleEpoch,
      playerEventReceiptSequence:
        state.playerEventReceiptSequence,
      latestAcceptedPlayerEventReceipt:
        state.latestAcceptedPlayerEventReceipt,
      playerPresentationRetryTimerCount:
        state.playerPresentationRetryTimers.size,
      mode: mode()
    };
  }

  function resetPerformanceMetrics() {
    state.apiCallCounts = {};
    state.apiCallDurationMs = {};
    state.observerCallbackCount = 0;
    state.observerRelevantCount = 0;
    state.observerIgnoredCount = 0;
    state.incrementalRenderCount = 0;
    state.scheduledRenderCount = 0;
    state.completedRenderCount = 0;
    state.skippedRenderCount = 0;
    state.totalRenderDurationMs = 0;
    state.lastRenderDurationMs = 0;
    state.maxRenderDurationMs = 0;
    state.renderSnapshots = [];
    state.routeChangedAt = 0;
    state.modeChangeReceivedAt = 0;
    state.offlineChangeReceivedAt = 0;
    state.firstNativeRowMountedAt = 0;
    state.firstRowClassifiedAt = 0;
    state.allVisibleRowsClassifiedAt = 0;
    state.lastClassificationLatencyMs = null;
    state.pendingRowMountAt = 0;
    state.classificationLatenciesMs = [];
    state.warmRenderCount = 0;
    state.coldRefreshCount = 0;
    return getState().performance;
  }

  function destroy() {
    state.destroyed = true;
    invalidateMacPlayerEventLifecycle();
    if (state.activeTransportOperation) {
      markMacTransportOperationSuperseded(
        state.activeTransportOperation,
        "destroyed",
        ""
      );
    }
    cancelTransportTransition();
    resetInteractionDedup();
    clearTrustedPlayerSnapshot();
    if (state.bootstrapTimer) global.clearTimeout(state.bootstrapTimer);
    if (state.renderTimer) global.clearTimeout(state.renderTimer);
    if (state.observerBindTimer) global.clearTimeout(state.observerBindTimer);
    if (state.originSyncTimer) global.clearTimeout(state.originSyncTimer);
    if (state.observer) state.observer.disconnect();
    if (state.originObserver) state.originObserver.disconnect();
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
    resetPerformanceMetrics: resetPerformanceMetrics,
    getState: getState,
    destroy: destroy
  };

  installLifecycle();
  function bootstrap() {
    if (state.destroyed) return;
    if (localFilesApi() && playerApi()) {
      refresh({ timeoutMs: 1500, mappingSource: "bootstrap" });
      return;
    }
    state.bootstrapTimer = global.setTimeout(bootstrap, 400);
  }
  bootstrap();
})(window);
