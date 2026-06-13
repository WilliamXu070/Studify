(function spotxOfflineFixture() {
  const fixtures = /* SPOTX_OFFLINE_FIXTURES_JSON */ {"enabled":false,"tracks":[]};
  const enabled = Boolean(fixtures && fixtures.enabled);
  const forceOffline = Boolean(fixtures && fixtures.forceOffline);
  const showMarkers = Boolean(fixtures && fixtures.showMarkers);
  const probe = Boolean(fixtures && fixtures.probe);
  const deepElementPatch = Boolean(fixtures && fixtures.deepElementPatch);
  const patchNetworkData = Boolean(fixtures && fixtures.patchNetworkData);
  const renderSeededPlaylistFallback = Boolean(fixtures && fixtures.renderSeededPlaylistFallback);
  const legacyTracks = Array.isArray(fixtures && fixtures.tracks) ? fixtures.tracks : [];
  const rawLibrary = fixtures && fixtures.library && typeof fixtures.library === "object" ? fixtures.library : null;
  const rawLibraryHasData = Boolean(rawLibrary && rawLibrary.playlists && rawLibrary.tracks && rawLibrary.playlistTracks);
  const patchTracks = enabled && (legacyTracks.length > 0 || rawLibraryHasData);
  const runtimeModeStorageKey = "spotx-lab-runtime-mode";
  const configuredRuntimeMode = fixtures && (fixtures.runtimeMode === "online" || fixtures.runtimeMode === "offline")
    ? fixtures.runtimeMode
    : "";

  function readStoredRuntimeMode() {
    try {
      const value = window.sessionStorage && window.sessionStorage.getItem(runtimeModeStorageKey);
      if (value === "offline" || value === "online") return value;
    } catch (_) {}
    return "";
  }

  const initialRuntimeMode = configuredRuntimeMode || readStoredRuntimeMode() || (forceOffline ? "offline" : "online");

  const cleanOnlineRuntime = configuredRuntimeMode === "online" &&
    !enabled &&
    !forceOffline &&
    !patchTracks &&
    !probe &&
    !deepElementPatch &&
    !patchNetworkData &&
    !renderSeededPlaylistFallback;

  const runtimeBoundary = window.__studifyRuntimeBoundary || null;
  const runtimeBoundaryConfig = runtimeBoundary && typeof runtimeBoundary.resolve === "function"
    ? runtimeBoundary.resolve(fixtures, {
      enabled,
      forceOffline,
      probe,
      deepElementPatch,
      patchNetworkData,
      renderSeededPlaylistFallback,
      patchTracks,
      configuredRuntimeMode,
      initialRuntimeMode
    })
    : null;

  if (runtimeBoundaryConfig && typeof runtimeBoundary.publish === "function") {
    runtimeBoundary.publish(runtimeBoundaryConfig);
  }

  if ((runtimeBoundaryConfig && !runtimeBoundaryConfig.installOfflineOverlay) || cleanOnlineRuntime || (!forceOffline && !patchTracks && !configuredRuntimeMode) || window.__spotxOfflineFixtureInstalled) {
    return;
  }

  window.__spotxOfflineFixtureInstalled = true;
  window.__spotxOfflineFixtures = fixtures;
  window.__spotxLabRuntimeMode = initialRuntimeMode;
  window.__spotxOfflineFixtureReport = window.__spotxOfflineFixtureReport || {
    matchedObjects: [],
    patchedObjects: 0,
    downloadKeys: {},
    discoveredUris: [],
    seenAvailabilityUris: [],
    nativeAvailabilityHits: [],
    nativePatches: [],
    rowPlayabilityPatches: [],
    elementPlayabilityPatches: [],
    rowClickIntercepts: [],
    messages: [],
  };

  function recordMessage(message, payload) {
    if (!probe) return;
    const report = window.__spotxOfflineFixtureReport;
    report.messages.push({
      time: Date.now(),
      message,
      payload,
    });
    if (report.messages.length > 200) report.messages.shift();
  }

  function normalize(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function toArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
  }

  function readNameList(value) {
    if (!value) return [];
    if (Array.isArray(value)) {
      return value
        .map(function mapArtist(item) {
          if (!item) return "";
          return typeof item === "string" ? item : item.name || item.title || "";
        })
        .filter(Boolean);
    }
    if (typeof value === "string") return [value];
    return [value.name || value.title || ""].filter(Boolean);
  }

  function isFixtureTrackAvailable(track) {
    if (!track) return false;
    const state = normalize(track.downloadState || track.download_state || track.offlineState || "");
    if (track.localDownloadAvailable === false || track.available === false || track.isAvailable === false) return false;
    if (state === "unavailable" || state === "missing" || state === "disabled" || state === "not available") return false;
    return true;
  }

  function objectValues(value) {
    if (!value || typeof value !== "object") return [];
    return Object.keys(value).map(function mapObjectValue(key) { return value[key]; });
  }

  function normalizeKeyPart(value) {
    return normalize(value).replace(/\s+/g, "-") || "unknown";
  }

  function trackKeyFromUriValue(uri) {
    const id = getTrackIdFromUri(uri);
    if (id) return "spotify:track:" + id;
    return String(uri || "");
  }

  function playlistKeyFromUriValue(uri) {
    const match = String(uri || "").match(/playlist[:/]([^:?/#]+)/i);
    if (match) return "spotify:playlist:" + match[1];
    return String(uri || "");
  }

  function legacyPlaylistKey(name, uri) {
    const uriKey = playlistKeyFromUriValue(uri);
    if (uriKey) return uriKey;
    return "playlist:" + normalizeKeyPart(name || "seeded playlist");
  }

  function legacyTrackKey(track) {
    const uriKey = trackKeyFromUriValue(track && track.uri);
    if (uriKey) return uriKey;
    const artists = readNameList(track && (track.artists || track.artist)).join(" ");
    return [
      "track",
      normalizeKeyPart(track && (track.title || track.name)),
      normalizeKeyPart(artists),
      normalizeKeyPart(track && track.duration),
    ].join(":");
  }

  function durationLabelFromMs(value) {
    const ms = Number(value || 0);
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const totalSeconds = Math.max(0, Math.round(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) return hours + ":" + String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
    return minutes + ":" + String(seconds).padStart(2, "0");
  }

  function createEmptyStudifyLibrary(raw) {
    return {
      raw: raw || null,
      playlistsByKey: new Map(),
      playlistKeyByUri: new Map(),
      playlistKeyByName: new Map(),
      tracksByKey: new Map(),
      downloadsByTrackKey: new Map(),
      playlistTracksByKey: new Map(),
      allTracks: [],
      defaultPlaylistKey: "",
    };
  }

  function indexStudifyPlaylist(library, playlist) {
    if (!playlist || !playlist.key) return;
    library.playlistsByKey.set(playlist.key, playlist);
    if (!library.defaultPlaylistKey) library.defaultPlaylistKey = playlist.key;
    const uriKey = playlistKeyFromUriValue(playlist.uri);
    if (uriKey) library.playlistKeyByUri.set(uriKey, playlist.key);
    if (playlist.uri) library.playlistKeyByUri.set(String(playlist.uri), playlist.key);
    const nameKey = normalize(playlist.name);
    if (nameKey && !library.playlistKeyByName.has(nameKey)) library.playlistKeyByName.set(nameKey, playlist.key);
  }

  function resolveStudifyPlaylistKey(library, selection) {
    if (!library || !selection) return "";
    const directKey = selection.key || selection.playlistKey || "";
    if (directKey && library.playlistsByKey.has(directKey)) return directKey;
    const uriKey = playlistKeyFromUriValue(selection.uri);
    if (uriKey && library.playlistKeyByUri.has(uriKey)) return library.playlistKeyByUri.get(uriKey);
    if (selection.uri && library.playlistKeyByUri.has(String(selection.uri))) return library.playlistKeyByUri.get(String(selection.uri));
    const nameKey = normalize(selection.name);
    if (nameKey && library.playlistKeyByName.has(nameKey)) return library.playlistKeyByName.get(nameKey);
    return "";
  }

  function materializeStudifyTrack(library, playlist, membership) {
    if (!library || !playlist || !membership) return null;
    const track = library.tracksByKey.get(membership.trackKey);
    if (!track) return null;
    const download = library.downloadsByTrackKey.get(membership.trackKey) || {};
    const available = Boolean(membership.availableOffline && download.available !== false);
    const artists = readNameList(track.artists || track.artist);
    return {
      downloadState: available ? "downloaded" : "unavailable",
      localDownloadAvailable: available,
      sourcePlaylist: playlist.name || "",
      playlistName: playlist.name || "",
      playlistUri: playlist.uri || "",
      sourcePlaylistUri: playlist.uri || "",
      contextUri: playlist.uri || "",
      studifyTrackKey: membership.trackKey,
      studifyPlaylistKey: playlist.key,
      position: membership.position || 0,
      unavailableReason: available ? "" : (membership.unavailableReason || download.unavailableReason || "Unavailable offline"),
      localDownloadFile: download.localFileName || "",
      localDownloadPath: download.localPath || "",
      localDownloadUrl: download.localMediaUrl || "",
      title: track.title || track.name || "",
      name: track.title || track.name || "",
      artists,
      album: track.album || "",
      uri: track.uri || "",
      duration: track.duration || durationLabelFromMs(track.durationMs),
      durationMs: track.durationMs || 0,
      imageUrl: track.imageUrl || "",
      imageCandidates: Array.isArray(track.imageCandidates) ? track.imageCandidates : [],
    };
  }

  function buildStudifyLibraryFromManifest(manifest) {
    const library = createEmptyStudifyLibrary(manifest);
    objectValues(manifest && manifest.playlists).forEach(function addPlaylist(playlist) {
      if (!playlist || !playlist.key) return;
      indexStudifyPlaylist(library, playlist);
    });
    objectValues(manifest && manifest.tracks).forEach(function addTrack(track) {
      if (track && track.key) library.tracksByKey.set(track.key, track);
    });
    objectValues(manifest && manifest.downloads).forEach(function addDownload(download) {
      if (download && download.trackKey) library.downloadsByTrackKey.set(download.trackKey, download);
    });
    Object.keys(manifest && manifest.playlistTracks || {}).forEach(function addPlaylistTracks(playlistKey) {
      const playlist = library.playlistsByKey.get(playlistKey);
      const memberships = Array.isArray(manifest.playlistTracks[playlistKey]) ? manifest.playlistTracks[playlistKey] : [];
      const rows = memberships
        .slice()
        .sort(function sortMembership(a, b) { return Number(a.position || 0) - Number(b.position || 0); })
        .map(function materializeMembership(membership) { return materializeStudifyTrack(library, playlist, membership); })
        .filter(Boolean);
      library.playlistTracksByKey.set(playlistKey, rows);
      rows.forEach(function addMaterializedTrack(row) { library.allTracks.push(row); });
    });
    const defaultKey = manifest && manifest.indexes && manifest.indexes.defaultPlaylistKey;
    if (defaultKey && library.playlistsByKey.has(defaultKey)) library.defaultPlaylistKey = defaultKey;
    return library;
  }

  function buildStudifyLibraryFromLegacyFixture(fixtureTracks) {
    const library = createEmptyStudifyLibrary(null);
    const playlistName = fixtures.playlistName || (fixtureTracks[0] && fixtureTracks[0].sourcePlaylist) || "Seeded playlist";
    const playlistUri = fixtures.playlistUri || (fixtureTracks[0] && (fixtureTracks[0].playlistUri || fixtureTracks[0].contextUri || fixtureTracks[0].sourcePlaylistUri)) || "";
    const playlistKey = legacyPlaylistKey(playlistName, playlistUri);
    const playlist = {
      key: playlistKey,
      uri: playlistUri,
      name: playlistName,
      ownerName: "",
      ownerType: "",
      imageUrl: "",
      imageCandidates: [],
      source: "legacy-fixture",
      trackCount: fixtureTracks.length,
      downloadStatus: "partial",
      availableTrackCount: 0,
      unavailableTrackCount: 0,
    };
    indexStudifyPlaylist(library, playlist);
    const rows = fixtureTracks.map(function mapLegacyTrack(track, index) {
      const trackKey = legacyTrackKey(track);
      const available = isFixtureTrackAvailable(track);
      if (available) playlist.availableTrackCount += 1;
      else playlist.unavailableTrackCount += 1;
      const normalizedTrack = Object.assign({}, track, {
        studifyTrackKey: trackKey,
        studifyPlaylistKey: playlistKey,
        sourcePlaylist: track.sourcePlaylist || playlistName,
        playlistName: track.playlistName || playlistName,
        playlistUri: track.playlistUri || playlistUri,
        sourcePlaylistUri: track.sourcePlaylistUri || playlistUri,
        contextUri: track.contextUri || playlistUri,
        position: index + 1,
      });
      library.tracksByKey.set(trackKey, normalizedTrack);
      library.downloadsByTrackKey.set(trackKey, {
        trackKey,
        available,
        localPath: track.localDownloadPath || "",
        localFileName: track.localDownloadFile || "",
        localMediaUrl: track.localDownloadUrl || "",
        unavailableReason: available ? "" : (track.unavailableReason || "Unavailable offline"),
      });
      return normalizedTrack;
    });
    playlist.downloadStatus = playlist.availableTrackCount <= 0 ? "none" : (playlist.unavailableTrackCount <= 0 ? "complete" : "partial");
    library.playlistTracksByKey.set(playlistKey, rows);
    library.allTracks = rows.slice();
    library.defaultPlaylistKey = playlistKey;
    return library;
  }

  function loadStudifyLibrary() {
    if (rawLibraryHasData) return buildStudifyLibraryFromManifest(rawLibrary);
    return buildStudifyLibraryFromLegacyFixture(legacyTracks);
  }

  const studifyLibrary = loadStudifyLibrary();
  const tracks = studifyLibrary.allTracks;
  window.__spotxLabStudifyLibrary = studifyLibrary;

  const compiledTracks = tracks
    .map(function compileTrack(track) {
      const names = toArray(track && (track.title || track.name)).map(normalize).filter(Boolean);
      const artists = toArray(track && (track.artist || track.artists)).map(normalize).filter(Boolean);
      const albums = toArray(track && track.album).map(normalize).filter(Boolean);
      return {
        raw: track,
        available: isFixtureTrackAvailable(track),
        ids: new Set(toArray(track && (track.id || track.gid || track.uid)).map(String).filter(Boolean)),
        uris: new Set(toArray(track && (track.uri || track.link || track.context_uri)).map(String).filter(Boolean)),
        isrcs: new Set(toArray(track && track.isrc).map(String).filter(Boolean)),
        names,
        artists,
        albums,
      };
    })
    .filter(function keepTrack(track) {
      return (
        track.ids.size > 0 ||
        track.uris.size > 0 ||
        track.isrcs.size > 0 ||
        track.names.length > 0
      );
    });
  const networkPatchNeedles = (function buildNetworkPatchNeedles() {
    const needles = [];
    const seen = new Set();
    function addNeedle(value) {
      const text = String(value || "").trim();
      if (text.length < 3 || text.length > 220 || seen.has(text)) return;
      seen.add(text);
      needles.push(text);
    }
    compiledTracks.forEach(function collectTrackNeedles(compiled) {
      compiled.ids.forEach(addNeedle);
      compiled.uris.forEach(addNeedle);
      compiled.isrcs.forEach(addNeedle);
      addNeedle(compiled.raw && (compiled.raw.title || compiled.raw.name));
      addNeedle(compiled.raw && compiled.raw.album);
      toArray(compiled.raw && (compiled.raw.artist || compiled.raw.artists)).forEach(addNeedle);
    });
    return needles;
  })();
  const fixtureUris = new Set();
  const shouldInstallNetworkDataPatches = patchTracks && patchNetworkData && initialRuntimeMode === "offline";
  const shouldInstallNativeOfflineHooks = patchTracks && initialRuntimeMode === "offline";
  const nativeServices = new Set();
  const nativeState = {
    yes: "yes",
    updateAvailability: "update_availability",
  };
  const elementPatchCache = new WeakMap();
  const seededAudioState = {
    audio: null,
    audioContext: null,
    audioContextLatencyHint: 0.005,
    audioContextLatencyApplied: "",
    gainNode: null,
    outputMuted: false,
    outputGainValue: 1,
    outputVolume: 1,
    outputRampStartTime: 0,
    outputRampEndTime: 0,
    outputRampStartGain: 1,
    outputRampTargetGain: 1,
    // Audible playback envelope tuning. Values are seconds; ramps are linear.
    pauseFadeSeconds: 0.3,
    playFadeSeconds: 0.3,
    volumeSyncFadeSeconds: 0.035,
    pendingSourceStopTimer: 0,
    buffer: null,
    buffers: new Map(),
    bufferPromises: new Map(),
    bufferMeta: new Map(),
    maxDecodedBuffers: 1,
    maxDecodedBytes: 128 * 1024 * 1024,
    activeBufferKey: "",
    prewarmBufferKey: "",
    bufferGeneration: 0,
    source: null,
    isPlaying: false,
    desiredPlaying: false,
    playbackCommandSeq: 0,
    lastPlaybackCommandAt: 0,
    startedAt: 0,
    offset: 0,
    duration: 0,
    mediaUrl: "",
    row: null,
    view: null,
    track: null,
    blobUrls: new Map(),
    shuffleEnabled: false,
    shuffleBag: [],
    shuffleHistory: [],
    repeatMode: "off",
    raf: 0,
    uiSyncRaf: 0,
    chromeRefreshTimers: [],
    progressPointerActive: false,
    progressPointerWasPlaying: false,
    progressPointerRect: null,
    tooltipPatchTimer: 0,
    nextQueueHoverTimer: 0,
    nextQueueHoverToken: 0,
    nextQueueHoverActive: false,
    nextQueueTarget: null,
    nextQueueTooltipNode: null,
    nextQueueTooltipImageKey: "",
    nextQueueEpoch: 0,
    nextQueueVisible: false,
    nextQueuePointerInside: false,
    spaceKeyActive: false,
    suppressSpaceUntil: 0,
    suppressKeyboardClickUntil: 0,
    suppressProgressKeyboardInputUntil: 0,
    lastSpaceToggleAt: 0,
    lastSidebarPlayButtonAt: 0,
    lastModeToggleAt: 0,
    suppressPlayerControlClickUntil: 0,
    lastPlayerControlPointerAt: 0,
    lastPlayerControlKey: "",
    nativeProgressNodeCache: null,
    lastChromePlaying: null,
    lastChromeRow: null,
    lastChromeShuffleEnabled: null,
    lastChromeRepeatMode: null,
    prewarmTimer: 0,
    activeOfflinePlaylist: null,
    activePlaybackPlaylistName: "",
    activePlaybackPlaylistKey: "",
    offlinePlaylistRows: Object.create(null),
    lastRenderedOfflineRoute: "",
    runtimeMode: initialRuntimeMode,
    metrics: {
      cacheHits: 0,
      cacheMisses: 0,
      promiseHits: 0,
      fetches: 0,
      decodes: 0,
      fetchMs: 0,
      decodeMs: 0,
      evictions: 0,
      decodedBytes: 0,
      directPauseCalls: 0,
      directResumeCalls: 0,
      directToggleCalls: 0,
      directSeekCalls: 0,
      gainMuteCalls: 0,
      gainUnmuteCalls: 0,
      gainRampCalls: 0,
      gainRampMs: 0,
      playbackCommands: 0,
      staleResumeDrops: 0,
    },
  };
  window.__spotxLabSeededAudioState = seededAudioState;
  window.__spotxLabSetRuntimeMode = setStudifyRuntimeMode;
  let scanScheduled = false;

  function getStudifyRuntimeMode() {
    return seededAudioState.runtimeMode === "online" ? "online" : "offline";
  }

  function isStudifyRuntimeOfflineMode() {
    return getStudifyRuntimeMode() === "offline";
  }

  function setStudifyRuntimeMode(mode, reload) {
    const nextMode = mode === "online" ? "online" : "offline";
    seededAudioState.runtimeMode = nextMode;
    window.__spotxLabRuntimeMode = nextMode;
    try {
      if (window.sessionStorage) window.sessionStorage.setItem(runtimeModeStorageKey, nextMode);
    } catch (_) {}
    try {
      document.documentElement.setAttribute("data-spotx-lab-runtime-mode", nextMode);
    } catch (_) {}
    updateStudifyModeToggleButton();
    if (!isStudifyRuntimeOfflineMode()) {
      cleanupStudifyOfflineUiForOnlineMode();
    } else {
      seededAudioState.lastRenderedOfflineRoute = "";
      renderSeededPlaylistFallbackView();
    }
    if (reload && nextMode === "online") {
      window.setTimeout(function reloadStudifyRuntimeMode() {
        try { window.location.reload(); } catch (_) {}
      }, 80);
    }
  }

  try {
    document.documentElement.setAttribute("data-spotx-lab-runtime-mode", getStudifyRuntimeMode());
  } catch (_) {}

  function pushUniqueReportList(name, value, limit) {
    if (!probe) return;
    const report = window.__spotxOfflineFixtureReport;
    if (!Array.isArray(report[name])) report[name] = [];
    report[name].push(value);
    while (report[name].length > limit) report[name].shift();
  }

  function getTrackIdFromUri(uri) {
    const text = String(uri || "");
    const spotifyMatch = text.match(/^spotify:track:([^:?/#]+)/i);
    if (spotifyMatch) return spotifyMatch[1];
    const urlMatch = text.match(/\/track\/([^?/#]+)/i);
    if (urlMatch) return urlMatch[1];
    return "";
  }

  function toSpotifyTrackUri(value) {
    const text = String(value || "").trim();
    if (!text) return "";
    if (/^spotify:track:/i.test(text)) return text;
    const id = getTrackIdFromUri(text);
    if (id) return "spotify:track:" + id;
    if (/^[A-Za-z0-9]{16,32}$/.test(text)) return "spotify:track:" + text;
    return text;
  }

  function addFixtureUri(uri, source) {
    const spotifyUri = toSpotifyTrackUri(uri);
    if (!spotifyUri || fixtureUris.has(spotifyUri)) return false;
    fixtureUris.add(spotifyUri);
    pushUniqueReportList("discoveredUris", { time: Date.now(), uri: spotifyUri, source }, 100);
    for (const service of nativeServices) {
      forceServiceAvailability(service, spotifyUri, source || "fixture-uri");
    }
    return true;
  }

  function uriMatchesFixture(uri) {
    const spotifyUri = toSpotifyTrackUri(uri);
    if (spotifyUri && fixtureUris.has(spotifyUri)) return true;
    const id = getTrackIdFromUri(spotifyUri);
    if (!id) return false;
    return compiledTracks.some(function hasMatchingId(track) {
      return track.available && (track.ids.has(id) || track.uris.has(spotifyUri));
    });
  }

  function getFixtureUriFromText(text) {
    const normalized = normalize(text);
    if (!normalized) return "";
    for (const compiled of compiledTracks) {
      if (!compiled.available) continue;
      if (!compiled.names.some(function hasName(name) { return textMatches(normalized, name); })) continue;
      if (compiled.artists.length > 0) {
        if (!compiled.artists.some(function hasArtist(artist) { return textMatches(normalized, artist); })) continue;
      }
      for (const uri of compiled.uris) return toSpotifyTrackUri(uri);
      for (const id of compiled.ids) return toSpotifyTrackUri(id);
    }
    return "";
  }

  for (const compiled of compiledTracks) {
    if (!compiled.available) continue;
    compiled.uris.forEach(function seedUri(uri) { addFixtureUri(uri, "configured-uri"); });
    compiled.ids.forEach(function seedId(id) { addFixtureUri("spotify:track:" + id, "configured-id"); });
  }

  function installOfflineSignals() {
    try {
      Object.defineProperty(Navigator.prototype, "onLine", {
        configurable: true,
        get: function getSpotXLabOnlineState() {
          return false;
        },
      });
    } catch (error) {
      try {
        Object.defineProperty(window.navigator, "onLine", {
          configurable: true,
          get: function getSpotXLabOnlineState() {
            return false;
          },
        });
      } catch (_) {}
    }

    const originalAddEventListener = window.addEventListener;
    if (typeof originalAddEventListener === "function") {
      window.addEventListener = function patchedAddEventListener(type, listener, options) {
        if (type === "online") return undefined;
        return originalAddEventListener.call(this, type, listener, options);
      };
    }

    window.setTimeout(function announceSpotXLabOffline() {
      try {
        window.dispatchEvent(new Event("offline"));
      } catch (_) {}
    }, 250);
  }

  if (forceOffline && isStudifyRuntimeOfflineMode()) {
    installOfflineSignals();
  }

  function getObjectUri(value) {
    return value && (value.uri || value.link || value.context_uri || value.track_uri || value.trackUri);
  }

  function getObjectId(value) {
    return value && (value.id || value.gid || value.uid || value.track_id || value.trackId);
  }

  function getObjectIsrc(value) {
    return (
      value &&
      (value.isrc ||
        (value.external_ids && value.external_ids.isrc) ||
        (value.externalIds && value.externalIds.isrc))
    );
  }

  function getObjectName(value) {
    return value && (value.name || value.title || value.trackName || value.track_name);
  }

  function getObjectAlbum(value) {
    if (!value) return "";
    const album = value.album || value.albumOfTrack || value.release;
    if (!album) return "";
    return typeof album === "string" ? album : album.name || album.title || "";
  }

  function getObjectArtists(value) {
    if (!value) return [];
    return readNameList(value.artists || value.artist || value.artistName || value.artist_names);
  }

  function textMatches(haystack, needle) {
    return Boolean(haystack && needle && (haystack === needle || haystack.includes(needle)));
  }

  function matchesCompiledTrack(value, compiled) {
    if (!value || typeof value !== "object") return false;

    const uri = getObjectUri(value);
    if (uri && compiled.uris.has(String(uri))) return true;

    const id = getObjectId(value);
    if (id && compiled.ids.has(String(id))) return true;

    const isrc = getObjectIsrc(value);
    if (isrc && compiled.isrcs.has(String(isrc))) return true;

    const objectName = normalize(getObjectName(value));
    if (!compiled.names.some(function hasName(name) { return textMatches(objectName, name); })) {
      return false;
    }

    if (compiled.artists.length > 0) {
      const objectArtists = getObjectArtists(value).map(normalize).join(" ");
      if (!compiled.artists.some(function hasArtist(artist) { return textMatches(objectArtists, artist); })) {
        return false;
      }
    }

    if (compiled.albums.length > 0) {
      const objectAlbum = normalize(getObjectAlbum(value));
      if (!compiled.albums.some(function hasAlbum(album) { return textMatches(objectAlbum, album); })) {
        return false;
      }
    }

    return true;
  }

  function getMatchedFixture(value) {
    if (!value || typeof value !== "object") return null;
    for (const compiled of compiledTracks) {
      if (matchesCompiledTrack(value, compiled)) return compiled.raw || {};
    }
    return null;
  }

  function markDownloaded(value, fixture) {
    if (!value || typeof value !== "object") return value;
    if (!isFixtureTrackAvailable(fixture)) return markUnavailable(value, fixture);

    const state = (fixture && fixture.downloadState) || "downloaded";
    const completeStates = ["downloaded", "complete", "completed", "done", "available", "cached"];
    value.downloaded = true;
    value.isDownloaded = true;
    value.is_downloaded = true;
    value.isDownloadedAndPlayable = true;
    value.isAvailableOffline = true;
    value.is_available_offline = true;
    value.availableOffline = true;
    value.available_offline = true;
    value.offline = true;
    value.offlinePlayable = true;
    value.offline_playable = true;
    value.playableOffline = true;
    value.playable_offline = true;
    value.playable = true;
    value.isPlayable = true;
    value.is_playable = true;
    value.available = true;
    value.isAvailable = true;
    value.is_available = true;
    value.unavailable = false;
    value.isUnavailable = false;
    value.is_unavailable = false;
    value.downloadState = state;
    value.download_state = state;
    value.downloadStatus = state;
    value.download_status = state;
    value.downloadedState = state;
    value.downloaded_state = state;
    value.offlineState = state;
    value.offline_state = state;
    value.offlineStatus = state;
    value.offline_status = state;
    value.cacheState = state;
    value.cache_state = state;
    value.cached = true;
    value.inCache = true;
    value.in_cache = true;
    value.locallyAvailable = true;
    value.locally_available = true;
    value.local = true;
    value.isLocal = false;
    value.is_local = false;
    value.availability = value.availability || {};
    if (typeof value.availability === "object") {
      value.availability.available = true;
      value.availability.playable = true;
      value.availability.offline = true;
      value.availability.unavailable = false;
    }
    value.download = value.download || {};
    if (typeof value.download === "object") {
      value.download.state = state;
      value.download.status = state;
      value.download.progress = 1;
      value.download.percent = 100;
      value.download.downloaded = true;
      value.download.complete = true;
      value.download.completed = true;
      value.download.available = true;
    }
    value.offlineAvailability = value.offlineAvailability || {};
    if (typeof value.offlineAvailability === "object") {
      value.offlineAvailability.state = state;
      value.offlineAvailability.status = state;
      value.offlineAvailability.available = true;
      value.offlineAvailability.playable = true;
    }
    value.offlineStorage = value.offlineStorage || {};
    if (typeof value.offlineStorage === "object") {
      value.offlineStorage.state = state;
      value.offlineStorage.status = state;
      value.offlineStorage.cached = true;
      value.offlineStorage.available = true;
    }
    value.progress = typeof value.progress === "number" ? Math.max(value.progress, 1) : value.progress;
    value.downloadProgress = 1;
    value.download_progress = 1;
    value.downloadPercentage = 100;
    value.download_percentage = 100;
    value.downloadStatusCode = 3;
    value.offlineStatusCode = 3;
    value.downloadStates = completeStates;
    value.restrictions = Array.isArray(value.restrictions) ? [] : value.restrictions;
    value.offlineLab = true;
    value.spotxLabOffline = true;

    if (probe) {
      const report = window.__spotxOfflineFixtureReport;
      report.patchedObjects += 1;
      report.matchedObjects.push({
        time: Date.now(),
        name: getObjectName(value),
        artists: getObjectArtists(value),
        uri: getObjectUri(value),
        id: getObjectId(value),
        keys: Object.keys(value).slice(0, 80),
      });
      if (report.matchedObjects.length > 200) report.matchedObjects.shift();
    }

    return value;
  }

  function markUnavailable(value, fixture) {
    if (!value || typeof value !== "object") return value;
    const state = (fixture && fixture.downloadState) || "unavailable";
    value.downloaded = false;
    value.isDownloaded = false;
    value.is_downloaded = false;
    value.isDownloadedAndPlayable = false;
    value.isAvailableOffline = false;
    value.is_available_offline = false;
    value.availableOffline = false;
    value.available_offline = false;
    value.offlinePlayable = false;
    value.offline_playable = false;
    value.playableOffline = false;
    value.playable_offline = false;
    value.playable = false;
    value.isPlayable = false;
    value.is_playable = false;
    value.available = false;
    value.isAvailable = false;
    value.is_available = false;
    value.unavailable = true;
    value.isUnavailable = true;
    value.is_unavailable = true;
    value.downloadState = state;
    value.download_state = state;
    value.downloadStatus = state;
    value.download_status = state;
    value.offlineState = state;
    value.offline_state = state;
    value.offlineStatus = state;
    value.offline_status = state;
    value.cached = false;
    value.inCache = false;
    value.in_cache = false;
    value.locallyAvailable = false;
    value.locally_available = false;
    value.availability = value.availability || {};
    if (typeof value.availability === "object") {
      value.availability.available = false;
      value.availability.playable = false;
      value.availability.offline = false;
      value.availability.unavailable = true;
    }
    return value;
  }

  function walk(value, depth) {
    if (!value || depth > 10) return value;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return value;
    }
    if (typeof value !== "object") return value;

    const fixture = getMatchedFixture(value);
    if (fixture) markDownloaded(value, fixture);

    if (value.track && typeof value.track === "object") {
      const trackFixture = getMatchedFixture(value.track);
      if (trackFixture) {
        markDownloaded(value.track, trackFixture);
        markDownloaded(value, trackFixture);
      }
    }
    if (value.item && typeof value.item === "object") {
      const itemFixture = getMatchedFixture(value.item);
      if (itemFixture) {
        markDownloaded(value.item, itemFixture);
        markDownloaded(value, itemFixture);
      }
    }

    for (const key of Object.keys(value)) {
      const child = value[key];
      if (child && typeof child === "object") walk(child, depth + 1);
    }
    return value;
  }

  function patchData(data) {
    if (!shouldInstallNetworkDataPatches) return data;
    try {
      if (probe) collectDownloadKeys(data, 0);
      return walk(data, 0);
    } catch (_) {
      return data;
    }
  }

  function getNetworkPatchUrl(input) {
    try {
      if (typeof input === "string") return input;
      if (input && typeof input.url === "string") return input.url;
    } catch (_) {}
    return "";
  }

  function shouldPatchNetworkUrl(url) {
    const text = String(url || "");
    return !text || /playlist|track|metadata|collection|offline|download|spclient|api/i.test(text);
  }

  function shouldPatchNetworkText(text) {
    if (typeof text !== "string" || text.length === 0 || text.length >= 3000000) return false;
    if (!/(spotify:track|track|playlist|download|offline|available|playable|uri|gid|isrc|name)/i.test(text)) return false;
    if (networkPatchNeedles.length === 0) return true;
    for (let i = 0; i < networkPatchNeedles.length; i++) {
      if (text.indexOf(networkPatchNeedles[i]) !== -1) return true;
    }
    return false;
  }

  function forceServiceAvailability(service, uri, source) {
    if (!service || !uri) return;
    try {
      if (service._cache && typeof service._cache.set === "function") {
        service._cache.set(uri, nativeState.yes);
      }

      const events = typeof service.getEvents === "function" ? service.getEvents() : null;
      if (events && typeof events.emit === "function") {
        events.emit(nativeState.updateAvailability, { uri, availability: nativeState.yes });
      }

      pushUniqueReportList(
        "nativeAvailabilityHits",
        { time: Date.now(), uri, source: source || "native-service" },
        200
      );
    } catch (error) {
      recordMessage("native-availability-error", { message: String(error && error.message || error) });
    }
  }

  function patchOfflineService(service) {
    if (!service || service.__spotxLabOfflinePatched) return service;
    try {
      Object.defineProperty(service, "__spotxLabOfflinePatched", {
        configurable: true,
        value: true,
      });
    } catch (_) {
      service.__spotxLabOfflinePatched = true;
    }

    nativeServices.add(service);

    if (typeof service.getAvailabilitySync === "function") {
      const originalGetAvailabilitySync = service.getAvailabilitySync;
      service.getAvailabilitySync = function spotxLabGetAvailabilitySync(uri) {
        if (uriMatchesFixture(uri)) {
          const spotifyUri = toSpotifyTrackUri(uri);
          forceServiceAvailability(service, spotifyUri, "getAvailabilitySync");
          return nativeState.yes;
        }
        return originalGetAvailabilitySync.apply(this, arguments);
      };
    }

    if (typeof service.getDownloads === "function") {
      const originalGetDownloads = service.getDownloads;
      service.getDownloads = async function spotxLabGetDownloads() {
        const downloads = await originalGetDownloads.apply(this, arguments);
        pushUniqueReportList("nativePatches", { time: Date.now(), target: "getDownloads" }, 50);
        return downloads;
      };
    }

    for (const uri of fixtureUris) {
      forceServiceAvailability(service, uri, "service-patched");
    }

    pushUniqueReportList("nativePatches", { time: Date.now(), target: "OfflineAPI" }, 50);
    return service;
  }

  function patchWebpackRequire(requireFn) {
    if (!shouldInstallNativeOfflineHooks || typeof requireFn !== "function" || requireFn.__spotxLabOfflinePatched) return;
    try {
      const stateModule = requireFn(32619);
      if (stateModule && stateModule.kw && stateModule.kw.YES) nativeState.yes = stateModule.kw.YES;
      const eventModule = requireFn(67784);
      if (eventModule && eventModule.I && eventModule.I.UPDATE_AVAILABILITY) {
        nativeState.updateAvailability = eventModule.I.UPDATE_AVAILABILITY;
      }

      const offlineModule = requireFn(40908);
      if (offlineModule && typeof offlineModule.B === "function" && !offlineModule.B.__spotxLabOfflinePatched) {
        const originalUseOfflineApi = offlineModule.B;
        offlineModule.B = function spotxLabUseOfflineApi() {
          return patchOfflineService(originalUseOfflineApi.apply(this, arguments));
        };
        try {
          Object.defineProperty(offlineModule.B, "__spotxLabOfflinePatched", {
            configurable: true,
            value: true,
          });
        } catch (_) {
          offlineModule.B.__spotxLabOfflinePatched = true;
        }
        pushUniqueReportList("nativePatches", { time: Date.now(), target: "module:40908.B" }, 50);
      }

      const availabilityModule = requireFn(96882);
      if (availabilityModule && typeof availabilityModule.T === "function" && !availabilityModule.T.__spotxLabOfflinePatched) {
        const originalUseAvailability = availabilityModule.T;
        availabilityModule.T = function spotxLabUseAvailability(uri) {
          const availability = originalUseAvailability.apply(this, arguments);
          if (probe && uri) {
            pushUniqueReportList("seenAvailabilityUris", { time: Date.now(), uri: toSpotifyTrackUri(uri) }, 200);
          }
          if (uriMatchesFixture(uri)) {
            const spotifyUri = toSpotifyTrackUri(uri);
            pushUniqueReportList(
              "nativeAvailabilityHits",
              { time: Date.now(), uri: spotifyUri, source: "module:96882.T" },
              200
            );
            return nativeState.yes;
          }
          return availability;
        };
        try {
          Object.defineProperty(availabilityModule.T, "__spotxLabOfflinePatched", {
            configurable: true,
            value: true,
          });
        } catch (_) {
          availabilityModule.T.__spotxLabOfflinePatched = true;
        }
        pushUniqueReportList("nativePatches", { time: Date.now(), target: "module:96882.T" }, 50);
      }
    } catch (error) {
      recordMessage("webpack-native-patch-error", { message: String(error && error.message || error) });
    }
  }

  function installNativeDownloadHooks() {
    if (!shouldInstallNativeOfflineHooks) return;

    const existingRequire = window.__spotxWebpackRequire;
    if (existingRequire) patchWebpackRequire(existingRequire);

    const chunk = window.webpackChunkclient_web;
    if (!Array.isArray(chunk) || chunk.__spotxLabOfflinePatched) return;
    try {
      chunk.push([
        ["spotx-lab-offline-fixture-" + Date.now()],
        {},
        function captureWebpackRequire(requireFn) {
          window.__spotxWebpackRequire = requireFn;
          patchWebpackRequire(requireFn);
        },
      ]);
      Object.defineProperty(chunk, "__spotxLabOfflinePatched", {
        configurable: true,
        value: true,
      });
    } catch (error) {
      recordMessage("webpack-hook-error", { message: String(error && error.message || error) });
    }
  }

  function collectDownloadKeys(value, depth) {
    if (!value || depth > 8) return;
    if (Array.isArray(value)) {
      for (const item of value) collectDownloadKeys(item, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const report = window.__spotxOfflineFixtureReport;
    for (const key of Object.keys(value)) {
      if (/download|offline|cache|avail|playable/i.test(key)) {
        report.downloadKeys[key] = (report.downloadKeys[key] || 0) + 1;
      }
      const child = value[key];
      if (child && typeof child === "object") collectDownloadKeys(child, depth + 1);
    }
  }

  const originalFetch = window.fetch;
  if (shouldInstallNetworkDataPatches && typeof originalFetch === "function") {
    window.fetch = async function patchedFetch(input, init) {
      const response = await originalFetch.call(this, input, init);
      const url = getNetworkPatchUrl(input) || getNetworkPatchUrl(response);
      if (!shouldPatchNetworkUrl(url)) return response;
      const contentType = response.headers && response.headers.get && response.headers.get("content-type");
      if (!contentType || !contentType.includes("application/json")) return response;

      try {
        const text = await response.clone().text();
        if (!shouldPatchNetworkText(text)) return response;
        const data = patchData(JSON.parse(text));
        const headers = new Headers(response.headers);
        headers.set("content-type", "application/json");
        return new Response(JSON.stringify(data), {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      } catch (_) {
        return response;
      }
    };
  }

  if (shouldInstallNetworkDataPatches && window.Response && window.Response.prototype) {
    const originalJson = window.Response.prototype.json;
    if (typeof originalJson === "function") {
      window.Response.prototype.json = function patchedResponseJson() {
        if (!shouldPatchNetworkUrl(getNetworkPatchUrl(this))) {
          return originalJson.call(this);
        }
        return originalJson.call(this).then(patchData);
      };
    }
  }

  if (shouldInstallNetworkDataPatches && window.JSON && typeof window.JSON.parse === "function") {
    const originalParse = window.JSON.parse;
    window.JSON.parse = function patchedJsonParse(text, reviver) {
      const data = originalParse.call(this, text, reviver);
      if (shouldPatchNetworkText(text)) patchData(data);
      return data;
    };
  }

  if (shouldInstallNetworkDataPatches && window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
    const originalOpen = window.XMLHttpRequest.prototype.open;
    const originalSend = window.XMLHttpRequest.prototype.send;
    window.XMLHttpRequest.prototype.open = function patchedXhrOpen(method, url) {
      this.__spotxLabUrl = String(url || "");
      return originalOpen.apply(this, arguments);
    };
    window.XMLHttpRequest.prototype.send = function patchedXhrSend() {
      this.addEventListener("loadend", function onSpotXLabXhrLoadEnd() {
        try {
          const text = this.responseText;
          if (shouldPatchNetworkUrl(this.__spotxLabUrl) && shouldPatchNetworkText(text)) {
            const data = JSON.parse(text);
            patchData(data);
            recordMessage("xhr-json", { url: this.__spotxLabUrl, status: this.status });
          }
        } catch (_) {}
      });
      return originalSend.apply(this, arguments);
    };
  }

  if (probe && shouldInstallNetworkDataPatches && window.WebSocket) {
    const OriginalWebSocket = window.WebSocket;
    window.WebSocket = function SpotXLabWebSocket(url, protocols) {
      const socket = protocols === undefined ? new OriginalWebSocket(url) : new OriginalWebSocket(url, protocols);
      socket.addEventListener("message", function onSpotXLabSocketMessage(event) {
        try {
          if (typeof event.data === "string" && /download|offline|cache|available|playable/i.test(event.data)) {
            recordMessage("websocket-message", { url: String(url), sample: event.data.slice(0, 500) });
          }
        } catch (_) {}
      });
      return socket;
    };
    window.WebSocket.prototype = OriginalWebSocket.prototype;
    Object.assign(window.WebSocket, OriginalWebSocket);
  }

  function rowMatchesFixture(row, compiled) {
    const text = normalize(row && row.textContent);
    if (!text) return false;
    if (!compiled.names.some(function hasName(name) { return textMatches(text, name); })) return false;
    if (compiled.artists.length === 0) return true;
    return compiled.artists.some(function hasArtist(artist) { return textMatches(text, artist); });
  }

  function extractTrackUrisFromRow(row) {
    const uris = [];
    if (!row || !row.querySelectorAll) return uris;
    const links = row.querySelectorAll("a[href]");
    for (const link of links) {
      const href = link.getAttribute("href") || "";
      const uri = toSpotifyTrackUri(href);
      if (/^spotify:track:/i.test(uri)) uris.push(uri);
    }
    const attrs = ["data-uri", "data-testid", "aria-label"];
    for (const attr of attrs) {
      const value = row.getAttribute && row.getAttribute(attr);
      const uri = toSpotifyTrackUri(value);
      if (/^spotify:track:/i.test(uri)) uris.push(uri);
    }
    return uris;
  }

  function getReactFiber(element) {
    if (!element) return null;
    const key = Object.getOwnPropertyNames(element).find(function isFiberKey(name) {
      return name.indexOf("__reactFiber$") === 0;
    });
    return key ? element[key] : null;
  }

  function getFiberUri(fiber) {
    let cursor = fiber;
    for (let i = 0; cursor && i < 28; i += 1, cursor = cursor.return) {
      const props = cursor.memoizedProps || cursor.pendingProps;
      const uri = props && (props.uri || props.trackUri || props.track_uri);
      if (uri && uriMatchesFixture(uri)) return toSpotifyTrackUri(uri);
    }
    return "";
  }

  function patchPropsPlayable(props) {
    if (!props || typeof props !== "object") return false;
    let changed = false;
    const trueKeys = [
      "isPlayable",
      "playable",
      "isLocallyPlayable",
      "isAvailable",
      "available",
      "isDownloaded",
      "downloaded",
      "availableOffline",
      "isAvailableOffline",
      "offlinePlayable",
      "playableOffline",
    ];
    const falseKeys = [
      "isLocked",
      "locked",
      "disabled",
      "isDisabled",
      "isUnavailable",
      "unavailable",
      "isBannedInContext",
      "isArtistBanned",
    ];
    for (const key of trueKeys) {
      if (key in props && props[key] !== true) {
        try { props[key] = true; changed = true; } catch (_) {}
      }
    }
    for (const key of falseKeys) {
      if (key in props && props[key] !== false) {
        try { props[key] = false; changed = true; } catch (_) {}
      }
    }
    if ("playabilityRestriction" in props) {
      try { props.playabilityRestriction = 0; changed = true; } catch (_) {}
    }
    if ("availability" in props && props.availability !== nativeState.yes) {
      try { props.availability = nativeState.yes; changed = true; } catch (_) {}
    }
    if ("downloadState" in props && props.downloadState !== nativeState.yes) {
      try { props.downloadState = nativeState.yes; changed = true; } catch (_) {}
    }
    return changed;
  }

  function walkFiberForPlayable(fiber, uri, stats, depth) {
    if (!fiber || depth > 12 || stats.props > 24) return;
    const propsList = [fiber.memoizedProps, fiber.pendingProps].filter(Boolean);
    for (const props of propsList) {
      if (patchPropsPlayable(props)) {
        stats.props += 1;
      }
      if (props && typeof props === "object" && props.uri && uriMatchesFixture(props.uri)) {
        props.uri = uri || toSpotifyTrackUri(props.uri);
      }
    }
    if (fiber.child) walkFiberForPlayable(fiber.child, uri, stats, depth + 1);
  }

  function patchRowDom(row, uri) {
    if (row && row.matches && row.matches("[data-spotx-lab-seeded-row='true'][data-spotx-lab-available='false']")) return;
    row.setAttribute("data-spotx-lab-playable", "true");
    row.setAttribute("data-spotx-lab-uri", uri || "");
    row.removeAttribute("aria-disabled");
    patchElementDom(row, uri, "row-dom");
  }

  function patchElementDom(element, uri, reason) {
    if (!element || element.nodeType !== 1) return;
    if (element.closest && element.closest("[data-spotx-lab-seeded-row='true'][data-spotx-lab-available='false']")) return;
    const now = Date.now();
    const cacheKey = (uri || "") + "|" + (reason || "");
    const cached = elementPatchCache.get(element);
    if (cached && cached.key === cacheKey && now - cached.time < 5000) return;
    elementPatchCache.set(element, { key: cacheKey, time: now });

    element.setAttribute("data-spotx-lab-playable", "true");
    if (uri) element.setAttribute("data-spotx-lab-uri", uri);
    element.removeAttribute("disabled");
    element.setAttribute("aria-disabled", "false");
    element.setAttribute("data-disabled", "false");

    const disabledNodes = element.querySelectorAll("[disabled], [aria-disabled='true'], [data-disabled='true']");
    for (const node of disabledNodes) {
      node.removeAttribute("disabled");
      node.setAttribute("aria-disabled", "false");
      node.setAttribute("data-disabled", "false");
    }

    const buttons = element.matches("button, [role='button'], a")
      ? [element]
      : Array.from(element.querySelectorAll("button, [role='button'], a")).slice(0, 8);
    for (const button of buttons) {
      button.removeAttribute("disabled");
      button.setAttribute("aria-disabled", "false");
      button.setAttribute("data-spotx-lab-playable", "true");
      if (uri) button.setAttribute("data-spotx-lab-uri", uri);
      const label = button.getAttribute("aria-label") || "";
      if (/not available|unavailable|disabled/i.test(label)) {
        button.setAttribute("aria-label", label.replace(/not available|unavailable|disabled/gi, "playable"));
      }
    }

    if (reason !== "element-parent-loop") {
      pushUniqueReportList(
        "elementPlayabilityPatches",
        {
          time: now,
          uri: uri || "",
          reason: reason || "element-dom",
          tag: element.tagName,
          testid: element.getAttribute("data-testid") || "",
          text: normalize(element.textContent).slice(0, 120),
        },
        80
      );
    }
  }

  function patchTrackRowPlayable(row, reason) {
    if (!row) return false;
    const fiber = getReactFiber(row);
    const textUri = getFixtureUriFromText(row.textContent || "");
    const fiberUri = getFiberUri(fiber);
    const attrUris = extractTrackUrisFromRow(row);
    const uri = fiberUri || textUri || attrUris.find(uriMatchesFixture) || "";
    if (!uri || !uriMatchesFixture(uri)) return false;

    addFixtureUri(uri, reason || "row-playability");
    patchRowDom(row, uri);

    const stats = { props: 0 };
    walkFiberForPlayable(fiber, uri, stats, 0);
    pushUniqueReportList(
      "rowPlayabilityPatches",
      {
        time: Date.now(),
        uri,
        reason: reason || "row-loop",
        text: normalize(row.textContent).slice(0, 120),
        props: stats.props,
      },
      200
    );
    return true;
  }

  function getElementFixtureUri(element) {
    if (!element || element.nodeType !== 1) return "";
    const directUri =
      element.getAttribute("data-spotx-lab-uri") ||
      element.getAttribute("data-uri") ||
      element.getAttribute("href") ||
      element.getAttribute("aria-label") ||
      "";
    const normalizedDirect = toSpotifyTrackUri(directUri);
    if (normalizedDirect && uriMatchesFixture(normalizedDirect)) return normalizedDirect;

    const fiberUri = getFiberUri(getReactFiber(element));
    if (fiberUri && uriMatchesFixture(fiberUri)) return fiberUri;

    const textUri = getFixtureUriFromText(element.textContent || "");
    if (textUri && uriMatchesFixture(textUri)) return textUri;

    return "";
  }

  function patchFixtureElement(element, reason) {
    const uri = getElementFixtureUri(element);
    if (!uri) return false;
    if (!isFixtureRelevantElement(element)) return false;
    addFixtureUri(uri, reason || "element-playability");
    patchElementDom(element, uri, reason || "element-playability");
    const fiber = getReactFiber(element);
    const stats = { props: 0 };
    walkFiberForPlayable(fiber, uri, stats, 0);
    if (stats.props > 0) {
      pushUniqueReportList(
        "rowPlayabilityPatches",
        {
          time: Date.now(),
          uri,
          reason: reason || "element-fiber",
          text: normalize(element.textContent).slice(0, 120),
          props: stats.props,
        },
        300
      );
    }
    return true;
  }

  function isFixtureRelevantElement(element) {
    if (!element || element.nodeType !== 1) return false;
    const testid = element.getAttribute("data-testid") || "";
    const role = element.getAttribute("role") || "";
    const text = normalize(element.textContent || "");
    const aria = normalize(element.getAttribute("aria-label") || "");
    const href = element.getAttribute("href") || "";
    if (testid === "root" || element.id === "main" || element.tagName === "HTML" || element.tagName === "BODY") {
      return false;
    }
    if (/volume|queue|lyrics|fullscreen|pip|language|location|search|friend|whats-new/i.test(testid)) {
      return false;
    }
    if (/volume|queue|lyrics|fullscreen|picture in picture|language|location|search/i.test(aria)) {
      return false;
    }
    if (href && !/\/(track|album|artist)\//i.test(href)) return false;
    if (element.matches("[data-testid='tracklist-row'], [data-testid='now-playing-widget'], [data-testid='context-item-info-title'], [data-testid='context-item-link']")) {
      return true;
    }
    if (element.matches("[role='row'], [role='gridcell']")) {
      return compiledTracks.some(function hasTrackText(compiled) {
        return compiled.names.some(function hasName(name) { return textMatches(text, name); });
      });
    }
    if (element.matches("button, [role='button'], a")) {
      return compiledTracks.some(function hasTrackSignal(compiled) {
        return compiled.names.some(function hasName(name) {
          return textMatches(text, name) || textMatches(aria, name);
        });
      }) || /^spotify:track:/i.test(element.getAttribute("data-spotx-lab-uri") || "");
    }
    return compiledTracks.some(function hasRelevantText(compiled) {
      return compiled.names.some(function hasName(name) { return textMatches(text, name); });
    });
  }

  function shouldPatchParentElement(parent) {
    if (!parent || parent.nodeType !== 1) return false;
    const testid = parent.getAttribute("data-testid") || "";
    if (testid === "root" || parent.id === "main" || parent.tagName === "HTML" || parent.tagName === "BODY") return false;
    if (/volume|queue|lyrics|fullscreen|pip|language|location|search|friend|whats-new/i.test(testid)) return false;
    return true;
  }

  function scanFixtureElements() {
    if (!patchTracks || !document.body) return;
    const selectors = [
      "[data-testid='tracklist-row']",
      "[data-testid='now-playing-widget']",
      "[data-testid='context-item-info-title']",
      "[data-testid='context-item-link']",
      "[data-testid*='play']",
      "a[href*='/track/']",
    ];
    const elements = new Set();
    for (const selector of selectors) {
      try {
        document.querySelectorAll(selector).forEach(function addElement(element) {
          if (elements.size < 80) elements.add(element);
        });
      } catch (_) {}
    }

    for (const element of elements) {
      if (patchFixtureElement(element, "element-loop")) {
        let parent = element.parentElement;
        for (let i = 0; parent && i < 2 && shouldPatchParentElement(parent); i += 1, parent = parent.parentElement) {
          patchElementDom(parent, element.getAttribute("data-spotx-lab-uri") || "", "element-parent-loop");
        }
      }
    }
  }

  function installRowClickInterceptor() {
    if (window.__spotxLabRowClickInterceptorInstalled) return;
    window.__spotxLabRowClickInterceptorInstalled = true;
    document.addEventListener(
      "click",
      function onSpotXLabRowClick(event) {
        const row = event.target && event.target.closest && event.target.closest("[data-testid='tracklist-row']");
        const fixtureElement =
          row ||
          (event.target && event.target.closest && event.target.closest("[data-spotx-lab-playable], [data-testid*='play'], [data-testid='now-playing-widget']"));
        if (!fixtureElement) return;
        const patched = row
          ? patchTrackRowPlayable(row, "click-capture")
          : patchFixtureElement(fixtureElement, "click-capture");
        if (!patched) return;
        pushUniqueReportList(
          "rowClickIntercepts",
          {
            time: Date.now(),
            uri: fixtureElement.getAttribute("data-spotx-lab-uri") || "",
            target: event.target && event.target.tagName,
          },
          100
        );
      },
      true
    );
  }

  function ensureStyle() {
    if (document.getElementById("spotx-lab-offline-fixture-style")) return;
    const style = document.createElement("style");
    style.id = "spotx-lab-offline-fixture-style";
    style.textContent = [
      "[data-spotx-lab-playable='true']{opacity:1!important;filter:none!important;}",
      "[data-spotx-lab-playable='true'] *{opacity:1!important;filter:none!important;}",
      "[data-spotx-lab-playable='true'] button,[data-spotx-lab-playable='true'][role='button']{pointer-events:auto!important;cursor:pointer!important;}",
      "[data-spotx-lab-offline-row='true']{outline:1px solid rgba(30,215,96,.35);outline-offset:-1px;}",
      "[data-spotx-lab-seeded-row='true']:hover{background:rgba(255,255,255,.1)!important;}",
      "[data-spotx-lab-seeded-row='true']:hover [data-spotx-lab-row-title]{text-decoration:underline;}",
      "[data-spotx-lab-seeded-row='true'][data-spotx-lab-available='false']{opacity:.58;cursor:not-allowed!important;}",
      "[data-spotx-lab-seeded-row='true'][data-spotx-lab-available='false']:hover{background:transparent!important;}",
      "[data-spotx-lab-seeded-row='true'][data-spotx-lab-available='false'] [data-spotx-lab-row-title]{color:#727272!important;text-decoration:none!important;}",
      "[data-spotx-lab-seeded-row='true'][data-spotx-lab-available='false'] [data-spotx-lab-row-artwork]{filter:grayscale(1);}",
      "[data-spotx-lab-seeded-row='true'][data-spotx-lab-selected='true']{background:rgba(255,255,255,.14)!important;}",
      "[data-spotx-lab-seeded-row='true'][data-spotx-lab-selected='true'] [data-spotx-lab-row-title]{color:#1ed760!important;text-decoration:none!important;}",
      "[data-spotx-lab-playing-indicator]{display:inline-flex;align-items:flex-end;justify-content:center;gap:2px;height:14px;width:18px;margin:0 auto;}",
      "[data-spotx-lab-playing-indicator] span{display:block;width:3px;border-radius:2px;background:#1ed760;animation:spotxLabPlayingBar .72s ease-in-out infinite;}",
      "[data-spotx-lab-playing-indicator] span:nth-child(1){height:6px;animation-delay:0s;}",
      "[data-spotx-lab-playing-indicator] span:nth-child(2){height:13px;animation-delay:.12s;}",
      "[data-spotx-lab-playing-indicator] span:nth-child(3){height:9px;animation-delay:.24s;}",
      "@keyframes spotxLabPlayingBar{0%,100%{transform:scaleY(.45);}50%{transform:scaleY(1);}}",
      "[data-spotx-lab-bottom-ribbon] a:hover,[data-spotx-lab-side-panel] [data-spotx-lab-side-title]:hover{text-decoration:underline;}",
      "[data-spotx-lab-download-marker]{display:inline-flex;align-items:center;gap:6px;margin-left:8px;padding:2px 7px;border-radius:999px;background:rgba(30,215,96,.16);color:#1ed760;font-size:11px;font-weight:700;line-height:16px;vertical-align:middle;}",
      "[data-spotx-lab-download-marker]::before{content:'';width:6px;height:6px;border-radius:50%;background:#1ed760;display:inline-block;}",
      "#Desktop_LeftSidebar_Id [data-encore-id='chip'][aria-label='Playlists'],#Desktop_LeftSidebar_Id [data-encore-id='chip'][aria-label='By you'],#Desktop_LeftSidebar_Id [data-encore-id='chip'][aria-label='By Spotify']{display:none!important;}",
      "#Desktop_LeftSidebar_Id[data-spotx-lab-sidebar-collapsed='true'] [role='row'] [data-encore-id='listRowTitle'],#Desktop_LeftSidebar_Id[data-spotx-lab-sidebar-collapsed='true'] [role='row'] [data-encore-id='listRowSubtitle'],#Desktop_LeftSidebar_Id[data-spotx-lab-sidebar-collapsed='true'] [role='row'] [id^='listrow-title-'],#Desktop_LeftSidebar_Id[data-spotx-lab-sidebar-collapsed='true'] [role='row'] [id^='listrow-subtitle-']{visibility:hidden!important;opacity:0!important;max-width:0!important;width:0!important;max-height:0!important;height:0!important;margin:0!important;overflow:hidden!important;pointer-events:none!important;}",
      "#Desktop_LeftSidebar_Id [role='search'][data-spotx-lab-library-search-collapsed='true']{width:32px!important;min-width:32px!important;max-width:32px!important;height:32px!important;overflow:hidden!important;border-radius:50%!important;}",
      "#Desktop_LeftSidebar_Id [role='search'][data-spotx-lab-library-search-collapsed='true'] input[role='searchbox'],#Desktop_LeftSidebar_Id [role='search'][data-spotx-lab-library-search-collapsed='true'] input[placeholder*='Search']{color:transparent!important;caret-color:transparent!important;text-shadow:none!important;opacity:0!important;width:32px!important;min-width:32px!important;max-width:32px!important;padding:0!important;pointer-events:none!important;background:transparent!important;border-color:transparent!important;}",
      "#Desktop_LeftSidebar_Id [role='search'][data-spotx-lab-library-search-collapsed='true'] input::placeholder{color:transparent!important;opacity:0!important;}",
      "#Desktop_LeftSidebar_Id [role='search'][data-spotx-lab-library-search-collapsed='true'] button[data-testid='expand-button']{position:absolute!important;inset:0!important;width:32px!important;height:32px!important;display:flex!important;align-items:center!important;justify-content:center!important;z-index:2!important;}",
    ].join("");
    document.documentElement.appendChild(style);
  }

  function ensureModeToggleStyle() {
    if (document.getElementById("spotx-lab-mode-toggle-style")) return;
    const style = document.createElement("style");
    style.id = "spotx-lab-mode-toggle-style";
    style.textContent = [
      "[data-spotx-lab-mode-toggle]{position:fixed!important;top:14px!important;right:262px!important;width:34px!important;height:34px!important;border-radius:50%!important;border:0!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;padding:0!important;z-index:2147483647!important;box-shadow:0 4px 14px rgba(0,0,0,.35)!important;cursor:pointer!important;pointer-events:auto!important;color:#fff!important;}",
      "[data-spotx-lab-mode-toggle][data-spotx-lab-runtime-mode='offline']{background:#1f6feb!important;}",
      "[data-spotx-lab-mode-toggle][data-spotx-lab-runtime-mode='online']{background:#1ed760!important;color:#000!important;}",
      "[data-spotx-lab-mode-toggle]:hover{transform:scale(1.04)!important;}",
      "[data-spotx-lab-mode-toggle] svg{width:20px!important;height:20px!important;display:block!important;fill:currentColor!important;}",
    ].join("");
    document.documentElement.appendChild(style);
  }

  function studifyModeToggleIconSvg(mode) {
    if (mode === "online") {
      return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3.5a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 1.5c1.06 0 2.03 1.08 2.58 2.8h-5.16C9.97 6.08 10.94 5 12 5m-3.02 4.3h6.04c.13.65.2 1.36.2 2.2s-.07 1.55-.2 2.2H8.98a11 11 0 0 1-.2-2.2c0-.84.07-1.55.2-2.2M5 12c0-.78.13-1.53.38-2.2h3.07a12.6 12.6 0 0 0 0 4.4H5.38A6.9 6.9 0 0 1 5 12m1.24 3.7h2.78c.31 1.18.8 2.15 1.42 2.82a7.05 7.05 0 0 1-4.2-2.82M12 20c-1.06 0-2.03-1.08-2.58-2.8h5.16C14.03 18.92 13.06 20 12 20m1.56-1.48c.62-.67 1.11-1.84 1.42-3.02h2.78a7.05 7.05 0 0 1-4.2 3.02M15.55 14.2c.08-.7.12-1.43.12-2.2s-.04-1.5-.12-2.2h3.07c.25.67.38 1.42.38 2.2s-.13 1.53-.38 2.2z"></path></svg>';
    }
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3.5a9 9 0 0 1 8.18 12.75l-1.15-1.15c.3-.95.36-1.96.17-2.94H16.3l-1.5-1.5h3.78a6.9 6.9 0 0 0-.42-1.16h-4.52l-1.5-1.5h5.4A7.02 7.02 0 0 0 12 5c-1.06 0-2.03 1.08-2.58 2.8h1.7l1.5 1.5H8.98c-.09.44-.15.9-.18 1.4L6.95 8.85c.08-.3.17-.58.27-.85H5.38a6.9 6.9 0 0 0-.2 4.06l-1.21-1.21A9 9 0 0 1 12 3.5M2.72 3.78l1.06-1.06 18 18-1.06 1.06-3.03-3.03A8.96 8.96 0 0 1 12 21.5a9 9 0 0 1-8.18-12.75zM6.1 11.9A6.95 6.95 0 0 0 12 20c1.06 0 2.03-1.08 2.58-2.8H9.42c.18.56.4 1.04.66 1.44L6.1 14.66a13 13 0 0 1-.1-1.66c0-.38.02-.75.06-1.1m2.57 2.57 1.73 1.73h4.3c.11-.46.2-.95.25-1.5H8.98a7.9 7.9 0 0 1-.31-.23"></path></svg>';
  }

  function updateStudifyModeToggleButton() {
    const button = document.querySelector("[data-spotx-lab-mode-toggle]");
    if (!button) return;
    const mode = getStudifyRuntimeMode();
    const nextMode = mode === "offline" ? "online" : "offline";
    button.setAttribute("data-spotx-lab-runtime-mode", mode);
    button.setAttribute("aria-label", "Studify " + mode + " mode. Switch to " + nextMode + " mode.");
    button.title = "Studify " + mode + " mode. Click to switch to " + nextMode + ".";
    button.innerHTML = studifyModeToggleIconSvg(mode);
  }

  function installStudifyModeToggle() {
    if (!document.body) return;
    ensureModeToggleStyle();
    let button = document.querySelector("[data-spotx-lab-mode-toggle]");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-spotx-lab-mode-toggle", "true");
      button.setAttribute("data-spotx-lab-keep-visible", "true");
      button.addEventListener("pointerdown", function onStudifyModePointerDown(event) {
        stopEventNow(event);
        const now = Date.now();
        if (now - seededAudioState.lastModeToggleAt < 650) return;
        seededAudioState.lastModeToggleAt = now;
        const nextMode = getStudifyRuntimeMode() === "offline" ? "online" : "offline";
        setStudifyRuntimeMode(nextMode, nextMode === "online");
      }, true);
      button.addEventListener("click", function onStudifyModeClick(event) {
        stopEventNow(event);
      }, true);
      document.body.appendChild(button);
    }
    updateStudifyModeToggleButton();
  }

  function hideSeededLibraryFilterPills() {
    document.querySelectorAll(
      "#Desktop_LeftSidebar_Id [data-encore-id='chip'][aria-label='Playlists'], #Desktop_LeftSidebar_Id [data-encore-id='chip'][aria-label='By you'], #Desktop_LeftSidebar_Id [data-encore-id='chip'][aria-label='By Spotify']"
    ).forEach(function hideLibraryFilterPill(chip) {
      chip.style.display = "none";
      chip.setAttribute("data-spotx-lab-filter-hidden", "true");
    });
  }

  function getSeededLibrarySidebarRoot() {
    return document.querySelector("#Desktop_LeftSidebar_Id") ||
      document.querySelector("[data-testid='Root__nav-bar']") ||
      document.querySelector("[data-testid='left-sidebar']");
  }

  function patchCollapsedLibrarySidebarText() {
    const root = getSeededLibrarySidebarRoot();
    if (!root || !root.getBoundingClientRect) return;
    const rect = root.getBoundingClientRect();
    const cssWidth = Number.parseFloat(getComputedStyle(root).getPropertyValue("--left-sidebar-width") || "");
    const width = Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : rect.width;
    const collapsed = width > 0 && width <= 96;
    root.setAttribute("data-spotx-lab-sidebar-collapsed", collapsed ? "true" : "false");
    document.documentElement.setAttribute("data-spotx-lab-sidebar-collapsed", collapsed ? "true" : "false");
  }

  function installCollapsedLibrarySidebarObserver() {
    if (document.__spotxLabCollapsedSidebarObserverInstalled) return;
    document.__spotxLabCollapsedSidebarObserverInstalled = true;
    const schedule = function scheduleCollapsedSidebarPatch() {
      window.setTimeout(patchCollapsedLibrarySidebarText, 0);
    };
    window.addEventListener("resize", schedule);
    window.setInterval(patchCollapsedLibrarySidebarText, 1000);
    try {
      if (window.ResizeObserver) {
        const observer = new ResizeObserver(schedule);
        const root = getSeededLibrarySidebarRoot();
        if (root) observer.observe(root);
      }
    } catch (_) {}
  }

  function patchSeededLibrarySearchControls() {
    const root = getSeededLibrarySidebarRoot();
    if (!root || !root.querySelectorAll) return;
    Array.from(root.querySelectorAll("[role='search']")).forEach(function patchLibrarySearch(search) {
      const input = search.querySelector("input[role='searchbox'], input[placeholder*='Search']");
      const expandButton = search.querySelector("button[data-testid='expand-button'], button[aria-label*='Search']");
      if (!input || !expandButton || !search.getBoundingClientRect) return;
      const rect = search.getBoundingClientRect();
      const inputFocused = document.activeElement === input;
      const collapsed = rect.width > 0 && rect.width <= 48 && !inputFocused;
      search.setAttribute("data-spotx-lab-library-search-collapsed", collapsed ? "true" : "false");
      input.setAttribute("data-spotx-lab-library-search-input", "true");
      expandButton.setAttribute("data-spotx-lab-library-search-button", "true");
      if (collapsed) input.tabIndex = -1;
      else input.removeAttribute("tabindex");
    });
  }

  function installSeededLibrarySearchObserver() {
    if (document.__spotxLabLibrarySearchObserverInstalled) return;
    document.__spotxLabLibrarySearchObserverInstalled = true;
    const schedule = function scheduleLibrarySearchPatch() {
      window.setTimeout(patchSeededLibrarySearchControls, 0);
      window.setTimeout(patchSeededLibrarySearchControls, 120);
    };
    document.addEventListener("click", function onLibrarySearchClick(event) {
      if (event.target && event.target.closest && event.target.closest("#Desktop_LeftSidebar_Id [role='search'], #Desktop_LeftSidebar_Id button[aria-label*='Search']")) {
        schedule();
      }
    }, true);
    document.addEventListener("focusin", schedule, true);
    window.addEventListener("resize", schedule);
    window.setInterval(patchSeededLibrarySearchControls, 1000);
    try {
      const observer = new MutationObserver(schedule);
      const root = getSeededLibrarySidebarRoot();
      if (root) observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "aria-expanded"] });
    } catch (_) {}
  }

  function addMarker(row) {
    if (!row || row.querySelector("[data-spotx-lab-download-marker]")) return;
    row.setAttribute("data-spotx-lab-offline-row", "true");
    const marker = document.createElement("span");
    marker.setAttribute("data-spotx-lab-download-marker", "true");
    marker.textContent = "Offline lab";
    const target =
      row.querySelector("[data-testid='internal-track-link']") ||
      row.querySelector("a[href*='track']") ||
      row.querySelector("[dir='auto']") ||
      row;
    target.appendChild(marker);
  }

  function scanDom() {
    if (!patchTracks || !document.body) return;
    installStudifyModeToggle();
    if (!isStudifyRuntimeOfflineMode()) {
      cleanupStudifyOfflineUiForOnlineMode();
      return;
    }
    ensureStyle();
    renderSeededPlaylistFallbackView();
    installRowClickInterceptor();
    hideSeededLibraryFilterPills();
    installCollapsedLibrarySidebarObserver();
    patchCollapsedLibrarySidebarText();
    installSeededLibrarySearchObserver();
    patchSeededLibrarySearchControls();

    const trackRows = document.querySelectorAll("[data-testid='tracklist-row']");
    for (const row of trackRows) {
      patchTrackRowPlayable(row, "tracklist-row-loop");
      if (showMarkers) {
        for (const compiled of compiledTracks) {
          if (rowMatchesFixture(row, compiled)) {
            addMarker(row);
            break;
          }
        }
      }
    }
    if (deepElementPatch || showMarkers) {
      scanFixtureElements();
    }
  }

  function escapeText(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getTrackImageCandidates(track) {
    if (!track) return "";
    const candidates = [];
    function addCandidate(value) {
      const text = String(value || "").trim();
      if (!text) return;
      const match = text.match(/^spotify:image:(.+)$/);
      if (candidates.indexOf(text) === -1) candidates.push(text);
      if (match) {
        const cdnUrl = "https://i.scdn.co/image/" + match[1];
        if (candidates.indexOf(cdnUrl) === -1) candidates.push(cdnUrl);
      }
    }

    toArray(track.imageCandidates).forEach(addCandidate);
    addCandidate(track.imageUrl);
    addCandidate(track.artworkUrl);
    addCandidate(track.coverUrl);
    addCandidate(track.thumbnailUrl);
    addCandidate(track.imageUri);
    addCandidate(track.image);
    return candidates;
  }

  function getTrackImageUrl(track) {
    const candidates = getTrackImageCandidates(track);
    return candidates[0] || "";
  }

  function readImageCandidatesAttr(value) {
    if (!value) return [];
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
    } catch (_) {
      return [];
    }
  }

  function hashText(value) {
    const text = String(value || "");
    let hash = 0;
    for (let index = 0; index < text.length; index += 1) {
      hash = ((hash << 5) - hash + text.charCodeAt(index)) | 0;
    }
    return Math.abs(hash);
  }

  function fallbackCoverDataUrl(label) {
    const text = String(label || "Album art").trim() || "Album art";
    const words = text.split(/\s+/).filter(Boolean);
    const initials = (words[0] || "?").slice(0, 1) + (words[1] || "").slice(0, 1);
    const hue = hashText(text) % 360;
    const svg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">',
      '<defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="1">',
      '<stop offset="0" stop-color="hsl(' + hue + ' 62% 42%)"/>',
      '<stop offset="1" stop-color="hsl(' + ((hue + 58) % 360) + ' 58% 22%)"/>',
      '</linearGradient></defs>',
      '<rect width="120" height="120" rx="8" fill="url(#g)"/>',
      '<circle cx="92" cy="26" r="18" fill="rgba(255,255,255,.16)"/>',
      '<text x="60" y="70" text-anchor="middle" font-family="Arial,sans-serif" font-size="34" font-weight="800" fill="#fff">' + escapeText(initials.toUpperCase()) + '</text>',
      '</svg>',
    ].join("");
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  function advanceTrackImage(img) {
    if (!img || !img.getAttribute) return;
    const candidates = readImageCandidatesAttr(img.getAttribute("data-spotx-lab-image-candidates"));
    const nextIndex = Number(img.getAttribute("data-spotx-lab-image-index") || 0) + 1;
    if (nextIndex < candidates.length) {
      img.setAttribute("data-spotx-lab-image-index", String(nextIndex));
      img.src = candidates[nextIndex];
      return;
    }

    img.setAttribute("data-spotx-lab-generated-cover", "true");
    img.removeAttribute("onerror");
    img.src = fallbackCoverDataUrl(img.alt || "Album art");
  }
  window.__spotxLabAdvanceImage = advanceTrackImage;

  function trackImageMarkup(src, label, size, candidates) {
    const safeLabel = escapeText(label || "Album art");
    const dimension = size || 40;
    const imageCandidates = (Array.isArray(candidates) && candidates.length > 0 ? candidates : [src]).filter(Boolean);
    const fallback = '<span data-spotx-lab-image-fallback="true" aria-label="' + safeLabel + '" style="width:' + dimension + 'px;height:' + dimension + 'px;border-radius:4px;background:#282828;display:none;align-items:center;justify-content:center;color:#b3b3b3;font-size:' + Math.max(16, Math.round(dimension * .48)) + 'px;">♪</span>';
    if (src) {
      return '<img src="' + escapeText(src) + '" alt="' + safeLabel + '" data-spotx-lab-image-index="0" data-spotx-lab-image-candidates="' + escapeText(JSON.stringify(imageCandidates)) + '" loading="eager" decoding="async" referrerpolicy="no-referrer" onerror="window.__spotxLabAdvanceImage&&window.__spotxLabAdvanceImage(this)" style="width:' + dimension + 'px;height:' + dimension + 'px;border-radius:4px;object-fit:cover;background:#282828;display:block;" />' + fallback;
    }
    return '<div aria-label="' + safeLabel + '" style="width:' + dimension + 'px;height:' + dimension + 'px;border-radius:4px;background:#282828;display:flex;align-items:center;justify-content:center;color:#b3b3b3;font-size:' + Math.max(16, Math.round(dimension * .48)) + 'px;">♪</div>';
  }

  function playlistIdFromFixture() {
    const defaultPlaylist = studifyLibrary.playlistsByKey.get(studifyLibrary.defaultPlaylistKey);
    const raw = defaultPlaylist && defaultPlaylist.uri || fixtures && (fixtures.playlistUri || (tracks[0] && tracks[0].contextUri));
    const match = String(raw || "").match(/playlist[:/]([A-Za-z0-9]+)/);
    return match ? match[1] : "";
  }

  function fixturePlaylistName() {
    const defaultPlaylist = studifyLibrary.playlistsByKey.get(studifyLibrary.defaultPlaylistKey);
    return defaultPlaylist && defaultPlaylist.name || fixtures.playlistName || (tracks[0] && tracks[0].sourcePlaylist) || "Seeded playlist";
  }

  function playlistKeyFromUri(uri) {
    const match = String(uri || "").match(/playlist[:/]([A-Za-z0-9]+)/i);
    return match ? match[1] : "";
  }

  function playlistSelectionKey(selection) {
    if (!selection) return "offline-home";
    const libraryKey = resolveStudifyPlaylistKey(studifyLibrary, selection);
    if (libraryKey) return libraryKey;
    return (selection.uri && playlistKeyFromUri(selection.uri)) || normalize(selection.name || "") || "playlist";
  }

  function playlistSelectionFromView(view) {
    if (!view) return null;
    return {
      name: view.getAttribute("aria-label") || "",
      uri: view.getAttribute("data-spotx-lab-playlist-uri") || "",
      key: view.getAttribute("data-spotx-lab-playlist-key") || "",
      source: "view",
    };
  }

  function markActivePlaybackPlaylist(view) {
    const selection = playlistSelectionFromView(view) || seededAudioState.activeOfflinePlaylist || {
      name: fixturePlaylistName(),
      uri: fixtures.playlistUri || "",
      key: studifyLibrary.defaultPlaylistKey || "",
    };
    const playlist = getStudifyPlaylistForSelection(selection);
    seededAudioState.activePlaybackPlaylistName = selection.name || "";
    if (playlist && playlist.name) seededAudioState.activePlaybackPlaylistName = playlist.name;
    seededAudioState.activePlaybackPlaylistKey = playlist && playlist.key || playlistSelectionKey(selection);
  }

  function selectionMatchesActivePlayback(selection) {
    if (!selection || !seededAudioState.track) return false;
    const selectedKey = playlistSelectionKey(selection);
    if (seededAudioState.activePlaybackPlaylistKey && selectedKey === seededAudioState.activePlaybackPlaylistKey) return true;
    if (!seededAudioState.activePlaybackPlaylistKey && !seededAudioState.activePlaybackPlaylistName) return playlistMatchesSeed(selection);
    return normalize(selection.name || "") === normalize(seededAudioState.activePlaybackPlaylistName || "");
  }

  function viewMatchesActivePlayback(view) {
    return selectionMatchesActivePlayback(playlistSelectionFromView(view));
  }

  function viewMatchesPlaylistSelection(view, selection) {
    if (!view || !selection) return false;
    const viewSelection = playlistSelectionFromView(view);
    const viewKey = playlistSelectionKey(viewSelection);
    const selectedKey = playlistSelectionKey(selection);
    return viewKey === selectedKey || normalize(viewSelection.name || "") === normalize(selection.name || "");
  }

  function getPlaylistCachedRows(selection) {
    const key = playlistSelectionKey(selection);
    return (key && Array.isArray(seededAudioState.offlinePlaylistRows[key])) ? seededAudioState.offlinePlaylistRows[key] : [];
  }

  function setPlaylistCachedRows(selection, rows) {
    const key = playlistSelectionKey(selection);
    if (!key || !Array.isArray(rows) || rows.length === 0) return;
    seededAudioState.offlinePlaylistRows[key] = rows;
  }

  function playlistMatchesSeed(selection) {
    return Boolean(getStudifyPlaylistForSelection(selection));
  }

  function getStudifyPlaylistForSelection(selection) {
    const key = resolveStudifyPlaylistKey(studifyLibrary, selection);
    return key ? studifyLibrary.playlistsByKey.get(key) || null : null;
  }

  function getStudifyTracksForPlaylistKey(playlistKey) {
    return playlistKey && studifyLibrary.playlistTracksByKey.has(playlistKey)
      ? studifyLibrary.playlistTracksByKey.get(playlistKey)
      : [];
  }

  function playlistHasPlayableTracks(selection) {
    const playlist = getStudifyPlaylistForSelection(selection);
    if (!playlist) return false;
    return getStudifyTracksForPlaylistKey(playlist.key).some(isFixtureTrackAvailable);
  }

  function cleanPlaylistSelectionName(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .replace(/\s+Playlist\s*[•\-].*$/i, "")
      .replace(/\s+Podcast\s*[•\-].*$/i, "")
      .replace(/\s+Album\s*[•\-].*$/i, "")
      .replace(/\s+Artist\s*[•\-].*$/i, "")
      .trim();
  }

  function readPlaylistTitleFromRow(row) {
    if (!row || !row.querySelector) return "";
    const titleNode = row.querySelector("[data-encore-id='listRowTitle'], [id^='listrow-title-']");
    if (!titleNode) return "";
    return cleanPlaylistSelectionName(titleNode.textContent || titleNode.innerText || "");
  }

  function readPlaylistSelectionFromElement(element) {
    if (!element || !element.closest) return null;
    const row = element.closest("[role='row']") || element.closest("[data-encore-id='listRow']") || element.closest("a,button,[role='button']");
    if (!row) return null;
    const text = String(row.innerText || row.textContent || "").trim();
    const blocked = /Your Library|Create|Recents|Custom order|Search in/i;
    const lines = text.split(/\n+/).map(function trimLine(line) { return line.trim(); }).filter(Boolean);
    const inLibrary = Boolean(row.closest("#Desktop_LeftSidebar_Id, [data-testid='Root__nav-bar'], [data-testid='left-sidebar']"));
    const looksLikePlaylist = /Playlist/i.test(text) || /Liked Songs/i.test(text) || (inLibrary && lines.length >= 2);
    if (!looksLikePlaylist) return null;
    const name = readPlaylistTitleFromRow(row) || cleanPlaylistSelectionName(lines.find(function findPlaylistName(line) {
      return !blocked.test(line) && !/^Playlist\b/i.test(line) && !/^William$/i.test(line) && !/^Spotify$/i.test(line) && !/^#?$/.test(line);
    }) || "");
    if (!name) return null;
    const html = row.outerHTML || "";
    const uriMatch = html.match(/spotify:playlist:([A-Za-z0-9]+)/i) || html.match(/\/playlist\/([A-Za-z0-9]+)/i);
    const image = row.querySelector && row.querySelector("img");
    return {
      name,
      uri: uriMatch ? "spotify:playlist:" + uriMatch[1] : "",
      imageUrl: image ? String(image.currentSrc || image.src || "") : "",
      source: "library-click",
    };
  }

  function readSidebarPlaylistPlayAction(target) {
    if (!target || !target.closest) return null;
    const playButton = target.closest("[data-spotx-lab-sidebar-play], [data-testid='play-button']");
    if (!playButton) return null;
    const row = playButton.closest("[role='row']");
    if (!row || !row.closest("#Desktop_LeftSidebar_Id, [data-testid='Root__nav-bar'], [data-testid='left-sidebar']")) return null;
    const selection = readPlaylistSelectionFromElement(row);
    if (!selection) return null;
    return { button: playButton, row, selection };
  }

  function extractTrackFromNativeRow(row, selection) {
    if (!row || row.getAttribute("data-spotx-lab-seeded-row") === "true") return null;
    const lines = String(row.innerText || row.textContent || "")
      .split(/\n+/)
      .map(function trimLine(line) { return line.trim(); })
      .filter(Boolean)
      .filter(function keepLine(line) {
        return !/^#?$/.test(line) && !/^title$/i.test(line) && !/^album\b/i.test(line) &&
          !/^date added$/i.test(line) && !/^\d+$/.test(line) && !/^ok$/i.test(line) &&
          !/^unavailable$/i.test(line) && !/^explicit$/i.test(line) && line !== "E";
      });
    if (lines.length === 0) return null;
    const durationIndex = lines.findIndex(function isDuration(line) { return /^\d{1,2}:\d{2}$/.test(line); });
    const duration = durationIndex >= 0 ? lines[durationIndex] : "";
    const content = durationIndex >= 0 ? lines.slice(0, durationIndex) : lines.slice();
    while (content.length > 0 && /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(content[content.length - 1])) content.pop();
    const title = content[0] || "";
    if (!title) return null;
    const artist = content[1] || "";
    const album = content[2] || "";
    const html = row.outerHTML || "";
    const trackMatch = html.match(/spotify:track:([A-Za-z0-9]+)/i) || html.match(/\/track\/([A-Za-z0-9]+)/i);
    const image = row.querySelector && row.querySelector("img");
    const imageUrl = image ? String(image.currentSrc || image.src || "") : "";
    return {
      title,
      name: title,
      artists: artist ? [artist] : [],
      album,
      uri: trackMatch ? "spotify:track:" + trackMatch[1] : "",
      duration,
      imageUrl,
      imageCandidates: imageUrl ? [imageUrl] : [],
      sourcePlaylist: selection && selection.name ? selection.name : "",
      downloadState: "unavailable",
      localDownloadAvailable: false,
    };
  }

  function captureNativePlaylistRows(selection) {
    if (!selection || playlistMatchesSeed(selection)) return [];
    const nativeRows = Array.from(document.querySelectorAll("[data-testid='tracklist-row']"))
      .filter(function isNativeTrackRow(row) { return row.getAttribute("data-spotx-lab-seeded-row") !== "true"; })
      .map(function mapNativeTrackRow(row) { return extractTrackFromNativeRow(row, selection); })
      .filter(Boolean);
    if (nativeRows.length > 0) setPlaylistCachedRows(selection, nativeRows);
    return nativeRows;
  }

  function tracksForPlaylistSelection(selection, seededMatch) {
    const playlist = getStudifyPlaylistForSelection(selection);
    if (playlist) return getStudifyTracksForPlaylistKey(playlist.key);
    const cachedRows = getPlaylistCachedRows(selection);
    if (cachedRows.length > 0) return cachedRows;
    const selectedName = normalize(selection && selection.name);
    const selectedUri = selection && selection.uri ? String(selection.uri) : "";
    const selectedId = playlistKeyFromUri(selectedUri);
    const matchingFixtureRows = tracks.filter(function fixtureTrackBelongsToSelection(track) {
      if (!track) return false;
      const names = [track.sourcePlaylist, track.playlistName, track.contextName].map(normalize).filter(Boolean);
      const uris = [track.playlistUri, track.contextUri, track.sourcePlaylistUri].map(function stringify(value) { return String(value || ""); });
      const trackPlaylistId = uris.map(playlistKeyFromUri).find(Boolean);
      return (selectedName && names.indexOf(selectedName) !== -1) || (selectedId && trackPlaylistId === selectedId);
    });
    return matchingFixtureRows;
  }

  function currentOfflinePlaylistSelection() {
    if (seededAudioState.activeOfflinePlaylist) return seededAudioState.activeOfflinePlaylist;
    const href = String(location.href || "");
    const matchedPlaylist = Array.from(studifyLibrary.playlistsByKey.values()).find(function findLocationPlaylist(playlist) {
      const id = playlistKeyFromUri(playlist && playlist.uri);
      return id && href.indexOf(id) !== -1;
    });
    if (matchedPlaylist) {
      return { name: matchedPlaylist.name || fixturePlaylistName(), uri: matchedPlaylist.uri || "", key: matchedPlaylist.key, source: "location" };
    }
    const fixtureId = playlistIdFromFixture();
    if (fixtureId && href.indexOf(fixtureId) !== -1) {
      return { name: fixturePlaylistName(), uri: fixtures.playlistUri || "", key: studifyLibrary.defaultPlaylistKey || "", source: "location" };
    }
    return null;
  }

  function playFirstRenderedRowForSelection(selection, source) {
    const view = document.querySelector("[data-spotx-lab-seeded-playlist]");
    if (!view || !viewMatchesPlaylistSelection(view, selection)) return false;
    const rows = Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true']"));
    const firstRow = findSeededPlayableRow(rows, 0, 1);
    if (!firstRow) return false;
    primeSeededAudioGesture(source || "sidebar-play-button");
    selectSeededPlaylistRow(firstRow, source || "sidebar-play-button");
    return true;
  }

  function showPlaylistUnavailableFromSelection(selection) {
    invalidateSeededNextQueueTooltip();
    seededAudioState.activeOfflinePlaylist = selection;
    seededAudioState.lastRenderedOfflineRoute = "";
    renderSeededPlaylistFallbackView();
    window.setTimeout(function showUnavailablePlaylistStatus() {
      const view = document.querySelector("[data-spotx-lab-seeded-playlist]");
      const status = view && view.querySelector("[data-spotx-lab-selection-status]");
      if (status && viewMatchesPlaylistSelection(view, selection)) {
        status.textContent = "This playlist is unavailable to play offline";
        status.style.color = "#f15e6c";
        status.setAttribute("data-spotx-lab-message-kind", "unavailable");
      }
      updateSeededProgressChrome();
    }, 0);
  }

  function playPlaylistFromSidebarAction(selection) {
    if (!selection) return;
    invalidateSeededNextQueueTooltip();
    if (selectionMatchesActivePlayback(selection) && seededAudioState.track) {
      toggleSeededAudio();
      return;
    }
    if (!playlistMatchesSeed(selection) || !playlistHasPlayableTracks(selection)) {
      showPlaylistUnavailableFromSelection(selection);
      return;
    }
    seededAudioState.activeOfflinePlaylist = selection;
    seededAudioState.lastRenderedOfflineRoute = "";
    renderSeededPlaylistFallbackView();
    if (!playFirstRenderedRowForSelection(selection, "sidebar-play-button")) {
      window.setTimeout(function playAfterRender() {
        playFirstRenderedRowForSelection(selection, "sidebar-play-button");
        updateSeededProgressChrome();
      }, 80);
    }
  }

  function stopEventNow(event) {
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
  }

  function handleSidebarPlaylistPlayEvent(event) {
    const action = readSidebarPlaylistPlayAction(event.target);
    if (!action) return false;
    stopEventNow(event);
    const now = Date.now();
    if (event.type === "click" && now - seededAudioState.lastSidebarPlayButtonAt < 450) return true;
    seededAudioState.lastSidebarPlayButtonAt = now;
    playPlaylistFromSidebarAction(action.selection);
    return true;
  }

  function removeSpotxOfflineFallbackViews() {
    restoreSeededViewportHeaderChrome();
    document.querySelectorAll("[data-spotx-lab-seeded-playlist], [data-spotx-lab-offline-home]").forEach(function removeView(view) {
      try { view.remove(); } catch (_) {}
    });
  }

  function restoreChildrenDisplay(element) {
    if (!element || !element.children) return;
    Array.from(element.children).forEach(function restoreChildDisplay(child) {
      if (!child || !child.style) return;
      try { child.style.display = ""; } catch (_) {}
    });
  }

  function cleanupStudifyOfflineUiForOnlineMode() {
    installStudifyModeToggle();
    try {
      const style = document.getElementById("spotx-lab-offline-fixture-style");
      if (style) style.remove();
    } catch (_) {}
    removeSpotxOfflineFallbackViews();
    stopSeededSource();
    seededAudioState.isPlaying = false;
    seededAudioState.desiredPlaying = false;
    seededAudioState.row = null;
    seededAudioState.view = null;
    seededAudioState.track = null;
    seededAudioState.activeOfflinePlaylist = null;
    seededAudioState.lastRenderedOfflineRoute = "runtime-online";
    document.querySelectorAll("[data-spotx-lab-bottom-ribbon]").forEach(function removeBottomRibbon(ribbon) {
      const parent = ribbon.parentElement;
      try { ribbon.remove(); } catch (_) {}
      restoreChildrenDisplay(parent);
    });
    document.querySelectorAll("[data-spotx-lab-side-panel]").forEach(function removeSidePanel(panel) {
      const parent = panel.parentElement;
      try { panel.remove(); } catch (_) {}
      restoreChildrenDisplay(parent);
      if (parent && parent.style) {
        try { parent.style.display = ""; } catch (_) {}
      }
    });
    document.querySelectorAll("[data-spotx-lab-inline-side-panel]").forEach(function resetInlineSidePanel(panel) {
      restoreChildrenDisplay(panel);
      try {
        panel.innerHTML = "";
        panel.style.display = "none";
      } catch (_) {}
    });
    document.querySelectorAll("[data-spotx-lab-offline-row], [data-spotx-lab-playable], [data-spotx-lab-seeded-row], [data-spotx-lab-search-hidden]").forEach(function clearStudifyAttributes(node) {
      if (!node || !node.removeAttribute) return;
      [
        "data-spotx-lab-offline-row",
        "data-spotx-lab-playable",
        "data-spotx-lab-uri",
        "data-spotx-lab-search-hidden",
        "data-spotx-lab-selected",
        "data-spotx-lab-available",
      ].forEach(function removeAttr(name) {
        node.removeAttribute(name);
      });
    });
    document.querySelectorAll("[data-spotx-lab-download-marker]").forEach(function removeMarker(marker) {
      try { marker.remove(); } catch (_) {}
    });
  }

  function restoreSeededViewportHeaderChrome() {
    document.querySelectorAll("[data-spotx-lab-main-header-patched='true']").forEach(function restoreHeader(header) {
      const previousStyle = header.getAttribute("data-spotx-lab-previous-style");
      if (previousStyle !== null) header.setAttribute("style", previousStyle);
      else header.removeAttribute("style");
      header.removeAttribute("data-spotx-lab-previous-style");
      header.removeAttribute("data-spotx-lab-main-header-patched");
    });
  }

  function patchSeededViewportHeaderChrome(host) {
    if (!host || !host.getBoundingClientRect) return;
    const rect = host.getBoundingClientRect();
    const x = Math.max(0, Math.min(window.innerWidth - 1, rect.left + 16));
    const y = Math.max(0, Math.min(window.innerHeight - 1, rect.top + 16));
    const candidates = Array.from(document.elementsFromPoint(x, y)).filter(function isMainViewportHeader(element) {
      if (!element || element.tagName !== "HEADER" || !element.getBoundingClientRect) return false;
      const headerRect = element.getBoundingClientRect();
      return Math.abs(headerRect.left - rect.left) < 4 && Math.abs(headerRect.top - rect.top) < 4 && headerRect.height <= 128;
    });
    candidates.forEach(function patchHeader(header) {
      if (header.getAttribute("data-spotx-lab-main-header-patched") !== "true") {
        header.setAttribute("data-spotx-lab-previous-style", header.getAttribute("style") || "");
        header.setAttribute("data-spotx-lab-main-header-patched", "true");
      }
      header.style.background = "linear-gradient(180deg,#8f334b 0%,#7a1f39 100%)";
      header.style.pointerEvents = "none";
      header.style.backdropFilter = "none";
      header.style.boxShadow = "none";
      header.style.borderTopLeftRadius = "8px";
      header.style.borderTopRightRadius = "8px";
    });
  }

  function installOfflineFallbackNavigation() {
    if (document.__spotxLabOfflineNavigationInstalled) return;
    document.__spotxLabOfflineNavigationInstalled = true;

    function isOfflineHomeNavigationTarget(target) {
      if (!target || !target.closest) return false;
      const explicitHome = target.closest("[data-testid='home-button'], button[aria-label='Home']");
      if (explicitHome) return true;
      const link = target.closest("a[href]");
      if (!link) return false;
      const href = String(link.getAttribute("href") || "");
      const label = String(link.getAttribute("aria-label") || link.textContent || "");
      if (/spotify:playlist:|\/playlist\//i.test(href)) return false;
      return (href === "/" || href === "/intl" || /\/home(?:\?|#|$)/i.test(href)) && /home/i.test(label);
    }

    function scheduleOfflineFallbackRender() {
      window.setTimeout(renderSeededPlaylistFallbackView, 0);
      window.setTimeout(renderSeededPlaylistFallbackView, 80);
      window.setTimeout(renderSeededPlaylistFallbackView, 220);
    }

    function onOfflineNavigationEvent(event) {
      const target = event.target;
      if (!target || !target.closest) return;

      if (handleSidebarPlaylistPlayEvent(event)) return;

      const selection = readPlaylistSelectionFromElement(target);
      if (selection) {
        invalidateSeededNextQueueTooltip();
        seededAudioState.activeOfflinePlaylist = selection;
        seededAudioState.lastRenderedOfflineRoute = "";
        scheduleOfflineFallbackRender();
        return;
      }

      if (isOfflineHomeNavigationTarget(target) && !target.closest("[role='row']")) {
        invalidateSeededNextQueueTooltip();
        seededAudioState.activeOfflinePlaylist = null;
        seededAudioState.lastRenderedOfflineRoute = "";
        scheduleOfflineFallbackRender();
      }
    }

    document.addEventListener("pointerdown", onOfflineNavigationEvent, true);
    document.addEventListener("click", onOfflineNavigationEvent, true);
    window.addEventListener("popstate", function onOfflinePopState() {
      invalidateSeededNextQueueTooltip();
      seededAudioState.activeOfflinePlaylist = null;
      seededAudioState.lastRenderedOfflineRoute = "";
      scheduleOfflineFallbackRender();
    });
  }

  function getSeededPlaylistHost() {
    const selectors = [
      "[data-testid='main-view-container']",
      "main",
      "[data-overlayscrollbars-viewport][data-overlayscrollbars-viewport*='overflowYScroll']",
      "[data-overlayscrollbars-viewport][style*='overflow']",
    ];
    for (const selector of selectors) {
      try {
        const host = document.querySelector(selector);
        if (host && host.nodeType === 1 && host.id !== "main" && !host.querySelector("#Desktop_LeftSidebar_Id")) return host;
      } catch (_) {}
    }
    return null;
  }

  function setChildrenDisplay(element, display) {
    if (!element || !element.children) return;
    Array.from(element.children).forEach(function setChildDisplay(child) {
      if (child && child.getAttribute && child.getAttribute("data-spotx-lab-keep-visible") === "true") return;
      try { child.style.display = display; } catch (_) {}
    });
  }

  function formatPlaybackTime(seconds) {
    const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const minutes = Math.floor(safeSeconds / 60);
    const remaining = String(safeSeconds % 60).padStart(2, "0");
    return minutes + ":" + remaining;
  }

  function playPauseIconSvg(isPlaying, size) {
    const dimension = Number(size) || 24;
    return isPlaying
      ? '<svg data-spotx-lab-pause-icon="true" data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" style="width:' + dimension + 'px;height:' + dimension + 'px;display:block;fill:currentColor;"><path d="M6 5h4v14H6zm8 0h4v14h-4z"></path></svg>'
      : '<svg data-spotx-lab-play-icon="true" data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" style="width:' + dimension + 'px;height:' + dimension + 'px;display:block;fill:currentColor;"><path d="m7.05 3.606 13.49 7.788a.7.7 0 0 1 0 1.212L7.05 20.394A.7.7 0 0 1 6 19.788V4.212a.7.7 0 0 1 1.05-.606"></path></svg>';
  }

  function normalizeSeededNativeControl(button) {
    if (!button) return;
    if (button.hasAttribute("disabled")) button.removeAttribute("disabled");
    if (button.getAttribute("aria-disabled") !== "false") button.setAttribute("aria-disabled", "false");
    if (button.getAttribute("data-disabled") !== "false") button.setAttribute("data-disabled", "false");
    if (button.getAttribute("data-spotx-lab-native-control") !== "true") button.setAttribute("data-spotx-lab-native-control", "true");
    if (button.tabIndex < 0) button.tabIndex = 0;
    if (button.style.pointerEvents !== "auto") button.style.pointerEvents = "auto";
    if (button.style.cursor !== "pointer") button.style.cursor = "pointer";
    if (button.style.opacity !== "1") button.style.opacity = "1";
    if (button.style.filter !== "none") button.style.filter = "none";
  }

  function getSeededNativeControlButtons() {
    const controls = document.querySelector("[data-testid='player-controls']") || document;
    const buttons = [
      controls.querySelector("[data-testid='control-button-playpause']"),
      controls.querySelector("[data-testid='control-button-skip-forward']"),
      controls.querySelector("[data-testid='control-button-skip-back']"),
      findNativeShuffleButton(),
      findNativeRepeatButton(),
    ];
    return buttons.filter(Boolean).filter(function uniqueButton(button, index, list) {
      return list.indexOf(button) === index;
    });
  }

  function normalizeSeededNativeControls() {
    if (!hasSeededPlaybackSurface()) return;
    getSeededNativeControlButtons().forEach(normalizeSeededNativeControl);
  }

  function updateNativePlayPauseButton(isPlaying) {
    const button = document.querySelector("[data-testid='control-button-playpause']");
    const icon = playPauseIconSvg(isPlaying, 24);
    if (button) {
      normalizeSeededNativeControl(button);
      button.setAttribute("aria-label", isPlaying ? "Pause" : "Play");
      button.setAttribute("data-spotx-lab-seeded-playing", isPlaying ? "true" : "false");
      button.innerHTML = icon;
    }
    normalizeSeededNativeControls();

    document.querySelectorAll("[data-spotx-lab-seeded-play]").forEach(function updateSeededPlayButton(seededPlay) {
      const view = seededPlay.closest("[data-spotx-lab-seeded-playlist]");
      const activeForView = isPlaying && viewMatchesActivePlayback(view);
      seededPlay.setAttribute("aria-label", activeForView ? "Pause seeded playlist" : "Play seeded playlist");
      seededPlay.setAttribute("data-spotx-lab-seeded-playing", activeForView ? "true" : "false");
      seededPlay.innerHTML = playPauseIconSvg(activeForView, 34);
    });

    document.querySelectorAll("[data-spotx-lab-side-play]").forEach(function updateSidePlayButton(sidePlay) {
      sidePlay.setAttribute("aria-label", isPlaying ? "Pause" : "Play");
      sidePlay.setAttribute("data-spotx-lab-seeded-playing", isPlaying ? "true" : "false");
      sidePlay.innerHTML = playPauseIconSvg(isPlaying, 22);
    });
  }

  function shuffleIconSvg(size) {
    const dimension = Number(size) || 16;
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" style="width:' + dimension + 'px;height:' + dimension + 'px;display:block;fill:currentColor;"><path d="M13.151.922a.75.75 0 1 0-1.06 1.06L13.109 3H11.16a3.75 3.75 0 0 0-2.873 1.34l-6.173 7.356A2.25 2.25 0 0 1 .39 12.5H0V14h.391a3.75 3.75 0 0 0 2.873-1.34l6.173-7.356a2.25 2.25 0 0 1 1.724-.804h1.947l-1.017 1.018a.75.75 0 0 0 1.06 1.06L15.98 3.75zM.391 3.5H0V2h.391c1.109 0 2.16.49 2.873 1.34L4.89 5.277l-.979 1.167-1.796-2.14A2.25 2.25 0 0 0 .39 3.5z"></path><path d="m7.5 10.723.98-1.167.957 1.14a2.25 2.25 0 0 0 1.724.804h1.947l-1.017-1.018a.75.75 0 1 1 1.06-1.06l2.829 2.828-2.829 2.828a.75.75 0 1 1-1.06-1.06L13.109 13H11.16a3.75 3.75 0 0 1-2.873-1.34l-.787-.938z"></path></svg>';
  }

  function repeatIconSvg(mode, size) {
    const dimension = Number(size) || 16;
    const iconStyle = 'width:' + dimension + 'px;height:' + dimension + 'px;display:block;fill:currentColor;';
    if (mode === "track") {
      return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" style="' + iconStyle + '"><path d="M0 4.75A3.75 3.75 0 0 1 3.75 1h.75v1.5h-.75A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75zM12.25 2.5a2.25 2.25 0 0 1 2.25 2.25v5A2.25 2.25 0 0 1 12.25 12H9.81l1.018-1.018a.75.75 0 0 0-1.06-1.06L6.939 12.75l2.829 2.828a.75.75 0 1 0 1.06-1.06L9.811 13.5h2.439A3.75 3.75 0 0 0 16 9.75v-5A3.75 3.75 0 0 0 12.25 1h-.75v1.5z"></path><path d="m8 1.85.77.694H6.095V1.488q1.046-.077 1.507-.385.474-.308.583-.913h1.32V8H8z"></path><path d="M8.77 2.544 8 1.85v.693z"></path></svg>';
    }
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" style="' + iconStyle + '"><path d="M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5A3.75 3.75 0 0 1 16 4.75v5a3.75 3.75 0 0 1-3.75 3.75H9.81l1.018 1.018a.75.75 0 1 1-1.06 1.06L6.939 12.75l2.829-2.828a.75.75 0 1 1 1.06 1.06L9.811 12h2.439a2.25 2.25 0 0 0 2.25-2.25v-5a2.25 2.25 0 0 0-2.25-2.25h-8.5A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75z"></path></svg>';
  }

  function repeatIconMarkup(mode) {
    return '<span aria-hidden="true" class="e-91000-button__icon-wrapper">' + repeatIconSvg(mode, 16) + '</span>';
  }

  function seededRepeatLabel(mode) {
    return mode === "track" ? "Disable repeat" : mode === "context" ? "Enable repeat one" : "Enable repeat";
  }

  function seededRepeatCheckedValue(mode) {
    return mode === "track" ? "mixed" : mode === "context" ? "true" : "false";
  }

  function moreIconSvg() {
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" style="width:24px;height:24px;display:block;fill:currentColor;"><path d="M3 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0m6.5 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M16 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0"></path></svg>';
  }

  function searchIconSvg() {
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" style="width:24px;height:24px;display:block;fill:currentColor;"><path d="M7 1.75a5.25 5.25 0 1 0 0 10.5A5.25 5.25 0 0 0 7 1.75M.25 7a6.75 6.75 0 1 1 12.096 4.12l3.184 3.184a.75.75 0 1 1-1.06 1.06l-3.184-3.184A6.75 6.75 0 0 1 .25 7"></path></svg>';
  }

  function closeIconSvg(size) {
    const dimension = Number(size) || 16;
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" style="width:' + dimension + 'px;height:' + dimension + 'px;display:block;fill:currentColor;"><path d="M2.47 2.47a.75.75 0 0 1 1.06 0L8 6.94l4.47-4.47a.75.75 0 1 1 1.06 1.06L9.06 8l4.47 4.47a.75.75 0 1 1-1.06 1.06L8 9.06l-4.47 4.47a.75.75 0 0 1-1.06-1.06L6.94 8 2.47 3.53a.75.75 0 0 1 0-1.06"></path></svg>';
  }

  function listIconSvg() {
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" style="width:24px;height:24px;display:block;fill:currentColor;"><path d="M15 14.5H5v-1.5h10zm0-5.75H5v-1.5h10zM15 3H5V1.5h10zM1.5 13a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3m0-5.75a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3m0-5.75a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3"></path></svg>';
  }

  function findNativeShuffleButton() {
    const controls = document.querySelector("[data-testid='player-controls']") || document;
    return Array.from(controls.querySelectorAll("button")).find(function isShuffleButton(button) {
      return /shuffle/i.test(button.getAttribute("aria-label") || "") || button.getAttribute("data-spotx-lab-shuffle-button") === "true";
    }) || null;
  }

  function updateSeededShuffleButtons() {
    const enabled = Boolean(seededAudioState.shuffleEnabled);
    const label = (enabled ? "Disable" : "Enable") + " Shuffle for " + (fixtures.playlistName || "seeded playlist");
    const nativeButton = findNativeShuffleButton();
    [nativeButton, document.querySelector("[data-spotx-lab-seeded-shuffle]")].forEach(function patchShuffleButton(button) {
      if (!button) return;
      if (button === nativeButton) normalizeSeededNativeControl(button);
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-checked", enabled ? "true" : "false");
      button.setAttribute("role", "checkbox");
      button.setAttribute("data-spotx-lab-shuffle-button", "true");
      button.setAttribute("data-spotx-lab-shuffle-enabled", enabled ? "true" : "false");
      button.title = label;
      button.style.color = enabled ? "#1ed760" : "#b3b3b3";
      if (button.getAttribute("data-spotx-lab-seeded-shuffle") === "true") {
        button.innerHTML = '<span aria-hidden="true" style="display:inline-flex;align-items:center;justify-content:center;">' + shuffleIconSvg(32) + '</span><span data-spotx-lab-shuffle-dot="true" style="position:absolute;left:50%;bottom:4px;width:5px;height:5px;border-radius:50%;background:#1ed760;transform:translateX(-50%);display:' + (enabled ? "block" : "none") + ';"></span>';
      }
    });
    document.documentElement.setAttribute("data-spotx-lab-shuffle-enabled", enabled ? "true" : "false");
  }

  function toggleSeededShuffle() {
    invalidateSeededNextQueueTooltip();
    seededAudioState.shuffleEnabled = !seededAudioState.shuffleEnabled;
    seededAudioState.shuffleBag = [];
    seededAudioState.shuffleHistory = [];
    updateSeededShuffleButtons();
  }

  function findNativeRepeatButton() {
    const controls = document.querySelector("[data-testid='player-controls']") || document;
    return controls.querySelector("[data-testid='control-button-repeat']") ||
      Array.from(controls.querySelectorAll("button")).find(function isRepeatButton(button) {
        return /repeat/i.test(button.getAttribute("aria-label") || "") || button.getAttribute("data-spotx-lab-repeat-button") === "true";
      }) || null;
  }

  function updateSeededRepeatButtons() {
    const mode = seededAudioState.repeatMode || "off";
    const label = seededRepeatLabel(mode);
    const checked = seededRepeatCheckedValue(mode);
    const nativeButton = findNativeRepeatButton();
    [nativeButton].forEach(function patchRepeatButton(button) {
      if (!button) return;
      normalizeSeededNativeControl(button);
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-checked", checked);
      button.setAttribute("role", "checkbox");
      button.setAttribute("data-spotx-lab-repeat-button", "true");
      button.setAttribute("data-spotx-lab-repeat-mode", mode);
      button.title = label;
      button.style.color = mode !== "off" ? "#1ed760" : "#b3b3b3";
      button.innerHTML = repeatIconMarkup(mode);
    });
    document.documentElement.setAttribute("data-spotx-lab-repeat-mode", mode);
  }

  function isSeededRepeatButtonSynced() {
    const mode = seededAudioState.repeatMode || "off";
    const button = findNativeRepeatButton();
    if (!button) return true;
    if (button.getAttribute("data-spotx-lab-repeat-mode") !== mode) return false;
    if (button.getAttribute("aria-label") !== seededRepeatLabel(mode)) return false;
    if (button.getAttribute("aria-checked") !== seededRepeatCheckedValue(mode)) return false;
    const pathCount = button.querySelectorAll("svg path").length;
    return mode === "track" ? pathCount >= 3 : pathCount === 1;
  }

  function toggleSeededRepeat() {
    invalidateSeededNextQueueTooltip();
    const mode = seededAudioState.repeatMode || "off";
    seededAudioState.repeatMode = mode === "off" ? "context" : mode === "context" ? "track" : "off";
    updateSeededRepeatButtons();
  }

  function updateSeededRowPlaybackVisual(row, isPlaying) {
    if (!row) return;
    const indexNode = row.querySelector("[data-spotx-lab-row-index]");
    if (!indexNode) return;
    if (isPlaying) {
      indexNode.innerHTML = '<span data-spotx-lab-playing-indicator="true"><span></span><span></span><span></span></span>';
      indexNode.style.color = "#1ed760";
    } else {
      indexNode.textContent = row.getAttribute("data-spotx-lab-seeded-index") || "";
      indexNode.style.color = row.getAttribute("data-spotx-lab-selected") === "true" ? "#1ed760" : "#b3b3b3";
    }
  }

  function sidebarSpeakerIconSvg() {
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 16 16" style="width:20px;height:20px;display:block;fill:#1ed760;"><path d="M10.016 1.125A.75.75 0 0 0 8.99.85l-6.925 4a3.64 3.64 0 0 0 0 6.299l6.925 4a.75.75 0 0 0 1.125-.65v-13a.75.75 0 0 0-.1-.375zM11.5 5.56a2.75 2.75 0 0 1 0 4.88v-1.8a1.25 1.25 0 0 0 0-1.28zM13 3.885a4.75 4.75 0 0 1 0 8.23v-1.68a3.25 3.25 0 0 0 0-4.87z"></path></svg>';
  }

  function findSeededSidebarPlaylistRow() {
    const playlistName = fixtures.playlistName || "Seeded playlist";
    const rows = Array.from(document.querySelectorAll("[role='row']"));
    return rows.find(function matchesSeededSidebarRow(row) {
      const text = row && row.innerText || "";
      return text.indexOf(playlistName) !== -1 && /Playlist/i.test(text);
    }) || null;
  }

  function patchSeededSidebarPlaybackButtons(isPlaying) {
    const rows = Array.from(document.querySelectorAll("#Desktop_LeftSidebar_Id [role='row'], [data-testid='Root__nav-bar'] [role='row'], [data-testid='left-sidebar'] [role='row']"));
    rows.forEach(function patchSidebarPlaybackButton(row) {
      const selection = readPlaylistSelectionFromElement(row);
      if (!selection) return;
      const playButton = row.querySelector("[data-testid='play-button']");
      if (!playButton) return;
      const activeForPlaylist = isPlaying && selectionMatchesActivePlayback(selection);
      playButton.setAttribute("data-spotx-lab-sidebar-play", "true");
      playButton.setAttribute("data-spotx-lab-sidebar-playlist-key", playlistSelectionKey(selection));
      playButton.setAttribute("data-spotx-lab-seeded-playing", activeForPlaylist ? "true" : "false");
      playButton.setAttribute("aria-label", (activeForPlaylist ? "Pause " : "Play ") + selection.name);
      playButton.innerHTML = '<span aria-hidden="true" class="e-91000-button__icon-wrapper">' + playPauseIconSvg(activeForPlaylist, 24) + '</span>';
    });
  }

  function patchSeededSidebarPlayingIndicator(isPlaying) {
    patchSeededSidebarPlaybackButtons(isPlaying);
    const row = findSeededSidebarPlaylistRow();
    if (!row) return;
    const shouldShowSpeaker = !isPlaying && Boolean(seededAudioState.track);
    row.setAttribute("data-spotx-lab-sidebar-playing-reversed", shouldShowSpeaker ? "paused" : "playing");

    const nativeSpeakerIcons = Array.from(row.querySelectorAll("svg[viewBox='0 0 16 16']")).filter(function isSpeakerIcon(svg) {
      if (svg.closest("[data-spotx-lab-sidebar-reversed-speaker]")) return false;
      const path = svg.querySelector("path");
      return path && String(path.getAttribute("d") || "").indexOf("M10.016 1.125") === 0;
    });
    nativeSpeakerIcons.forEach(function patchNativeSpeaker(svg) {
      const host = svg.closest("span") || svg;
      host.setAttribute("data-spotx-lab-native-sidebar-speaker", "true");
      host.style.display = "none";
    });

    let injected = row.querySelector("[data-spotx-lab-sidebar-reversed-speaker]");
    if (!injected) {
      injected = document.createElement("span");
      injected.setAttribute("data-spotx-lab-sidebar-reversed-speaker", "true");
      injected.setAttribute("aria-hidden", "true");
      injected.innerHTML = sidebarSpeakerIconSvg();
      injected.style.cssText = "position:absolute;right:16px;top:50%;transform:translateY(-50%);display:none;align-items:center;justify-content:center;color:#1ed760;pointer-events:none;";
      const host = row.querySelector("[data-encore-id='listRow']") || row;
      host.style.position = host.style.position || "relative";
      host.appendChild(injected);
    }
    injected.style.display = shouldShowSpeaker ? "inline-flex" : "none";
  }

  function removeSeededProgressShell() {
    document.querySelectorAll("[data-spotx-lab-progress-shell]").forEach(function removeShell(shell) {
      try {
        shell.remove();
      } catch (_) {}
    });
  }

  function nativePlaybackProgressNodes() {
    const cached = seededAudioState.nativeProgressNodeCache;
    if (cached && cached.bar && cached.bar.isConnected) return cached;
    const bar = document.querySelector("[data-testid='playback-progressbar']");
    seededAudioState.nativeProgressNodeCache = {
      bar,
      position: document.querySelector("[data-testid='playback-position']"),
      duration: document.querySelector("[data-testid='playback-duration']"),
      range: bar && bar.querySelector("input[type='range']"),
      progress: bar && bar.querySelector("[data-testid='progress-bar']"),
    };
    return seededAudioState.nativeProgressNodeCache;
  }

  function getNativeProgressSeekSeconds(event) {
    const duration = getSeededDuration();
    if (!duration) return 0;
    const bar = event.target && event.target.closest && event.target.closest("[data-testid='playback-progressbar']");
    const progress = bar && (bar.querySelector("[data-testid='progress-bar']") || bar);
    const rect = seededAudioState.progressPointerRect || (progress && progress.getBoundingClientRect && progress.getBoundingClientRect());
    if (!rect || !rect.width) return 0;
    const ratio = Math.max(0, Math.min(1, ((event.clientX || rect.left) - rect.left) / rect.width));
    return ratio * duration;
  }

  function setSeededSeekPreview(seconds) {
    seededAudioState.offset = clampSeededOffset(seconds);
    updateSeededProgressChrome();
  }

  function beginSeededProgressDrag(event) {
    const target = event.target;
    const bar = target && target.closest && target.closest("[data-testid='playback-progressbar']");
    if (!bar || !seededAudioState.track || !getSeededDuration()) return false;

    const progress = bar.querySelector("[data-testid='progress-bar']") || bar;
    seededAudioState.progressPointerActive = true;
    seededAudioState.progressPointerWasPlaying = Boolean(seededAudioState.isPlaying);
    seededAudioState.progressPointerRect = progress.getBoundingClientRect();
    if (seededAudioState.isPlaying) {
      muteSeededOutputNow("progress-drag-start");
      seededAudioState.offset = clampSeededOffset(getSeededCurrentTime());
      stopSeededSource();
      seededAudioState.isPlaying = false;
    }
    setSeededSeekPreview(getNativeProgressSeekSeconds(event));
    return true;
  }

  function moveSeededProgressDrag(event) {
    if (!seededAudioState.progressPointerActive) return false;
    setSeededSeekPreview(getNativeProgressSeekSeconds(event));
    return true;
  }

  function endSeededProgressDrag(event) {
    if (!seededAudioState.progressPointerActive) return false;
    setSeededSeekPreview(getNativeProgressSeekSeconds(event));
    const shouldResume = Boolean(seededAudioState.progressPointerWasPlaying);
    seededAudioState.progressPointerActive = false;
    seededAudioState.progressPointerWasPlaying = false;
    seededAudioState.progressPointerRect = null;
    if (shouldResume) {
      const commandSeq = beginSeededPlaybackCommand(true, "progress-drag-release");
      if (!startSeededBufferAt(seededAudioState.offset)) {
        resumeSeededAudio(commandSeq, "progress-drag-release").catch(function onDragResumeFailed() {
          if (seededAudioState.row) showSeededUnavailableMessage(seededAudioState.row, "audio-seek-failed");
          updateSeededProgressChrome();
        });
      }
    } else {
      updateSeededProgressChrome();
      scheduleSeededChromeRefreshBurst();
    }
    return true;
  }

  function installNativePlaybackProgressSeek() {
    if (document.__spotxLabNativeProgressSeekInstalled) return;
    document.__spotxLabNativeProgressSeekInstalled = true;
    const onNativeProgressSeek = function onNativeProgressSeek(event) {
      const target = event.target;
      if (!target || !target.closest || !target.closest("[data-testid='playback-progressbar']")) return;
      if (Date.now() < seededAudioState.suppressProgressKeyboardInputUntil && !seededAudioState.progressPointerActive) {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
        updateSeededProgressChrome();
        return;
      }
      if (!seededAudioState.track) return;
      const duration = getSeededDuration();
      if (!duration) return;
      const rawMax = Number(target.max || target.getAttribute("max") || 0);
      const rawValue = Number(target.value || 0);
      const seconds = rawMax > 1000 ? rawValue / 1000 : rawValue;
      event.preventDefault();
      event.stopPropagation();
      seekSeededAudio(Math.max(0, Math.min(seconds, duration)));
    };
    const onNativeProgressPointerDown = function onNativeProgressPointerDown(event) {
      if (!beginSeededProgressDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onNativeProgressPointerMove = function onNativeProgressPointerMove(event) {
      if (!moveSeededProgressDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onNativeProgressPointerUp = function onNativeProgressPointerUp(event) {
      if (!endSeededProgressDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("input", onNativeProgressSeek, true);
    document.addEventListener("change", onNativeProgressSeek, true);
    document.addEventListener("pointerdown", onNativeProgressPointerDown, true);
    document.addEventListener("pointermove", onNativeProgressPointerMove, true);
    document.addEventListener("pointerup", onNativeProgressPointerUp, true);
    document.addEventListener("pointercancel", function cancelNativeProgressPointer(event) {
      endSeededProgressDrag(event);
    }, true);
  }

  function installSeededProgressRangeKeyboardGuard(range) {
    if (!range || range.__spotxLabProgressKeyboardGuardInstalled) return;
    range.__spotxLabProgressKeyboardGuardInstalled = true;
    const onRangeSpaceKey = function onRangeSpaceKey(event) {
      if (shouldIgnoreSeededSpaceToggle(event)) return;
      if (!hasSeededPlaybackSurface()) return;
      stopSeededSpaceEvent(event);
      markSeededSpaceSuppressionWindow();
      neutralizeSeededSpaceFocusTarget(event.target);
      if (event.type === "keydown") {
        if (seededAudioState.spaceKeyActive || event.repeat) return;
        seededAudioState.spaceKeyActive = true;
        toggleSeededAudioFromSpace();
        return;
      }
      if (event.type === "keyup") {
        seededAudioState.spaceKeyActive = false;
        seededAudioState.suppressSpaceUntil = Date.now() + 150;
      }
    };
    const onRangeTextInput = function onRangeTextInput(event) {
      if (!event || Date.now() > seededAudioState.suppressProgressKeyboardInputUntil) return;
      stopSeededSpaceEvent(event);
      updateSeededProgressChrome();
    };
    const onRangeValueInput = function onRangeValueInput(event) {
      if (Date.now() > seededAudioState.suppressProgressKeyboardInputUntil || seededAudioState.progressPointerActive) return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      updateSeededProgressChrome();
    };
    range.addEventListener("keydown", onRangeSpaceKey, true);
    range.addEventListener("keypress", onRangeSpaceKey, true);
    range.addEventListener("keyup", onRangeSpaceKey, true);
    range.addEventListener("beforeinput", onRangeTextInput, true);
    range.addEventListener("textInput", onRangeTextInput, true);
    range.addEventListener("input", onRangeValueInput, true);
    range.addEventListener("change", onRangeValueInput, true);
  }

  function applySeededNativeProgressFill(target, percent) {
    if (!target || !target.style) return;
    const percentText = percent + "%";
    target.style.setProperty("--progress-bar-transform", percentText);
    target.style.setProperty("--hover-bar-transform", "0%");
    target.style.setProperty("--progress-bar-duration", "0ms");
    target.style.transition = "none";
  }

  function updateNativePlaybackProgress(currentTime, duration) {
    removeSeededProgressShell();
    installNativePlaybackProgressSeek();
    const nodes = nativePlaybackProgressNodes();
    const safeDuration = duration || 0;
    const safeCurrent = Math.max(0, Math.min(currentTime || 0, safeDuration || currentTime || 0));
    const percent = safeDuration ? Math.max(0, Math.min(100, (safeCurrent / safeDuration) * 100)) : 0;
    const currentLabel = formatPlaybackTime(safeCurrent);
    const durationLabel = formatPlaybackTime(safeDuration);

    if (nodes.position) {
      nodes.position.textContent = currentLabel;
      nodes.position.setAttribute("data-spotx-lab-seeded-progress", "true");
    }
    if (nodes.duration) {
      nodes.duration.textContent = durationLabel;
      nodes.duration.setAttribute("data-spotx-lab-seeded-progress", "true");
    }
    if (nodes.range) {
      const rangeMax = String(Math.round(safeDuration * 1000));
      const rangeValue = String(Math.round(safeCurrent * 1000));
      nodes.range.max = rangeMax;
      nodes.range.step = "1";
      nodes.range.value = rangeValue;
      nodes.range.setAttribute("max", rangeMax);
      nodes.range.setAttribute("step", "1");
      nodes.range.setAttribute("value", rangeValue);
      nodes.range.setAttribute("aria-valuenow", rangeValue);
      nodes.range.setAttribute("aria-valuetext", currentLabel + "/" + durationLabel);
      nodes.range.setAttribute("data-spotx-lab-seeded-progress", "true");
      nodes.range.tabIndex = -1;
      nodes.range.setAttribute("tabindex", "-1");
      installSeededProgressRangeKeyboardGuard(nodes.range);
      if (!seededAudioState.progressPointerActive && document.activeElement === nodes.range) {
        neutralizeSeededSpaceFocusTarget(nodes.range);
      }
    }
    if (nodes.progress) {
      applySeededNativeProgressFill(nodes.progress, percent);
      Array.from(nodes.progress.querySelectorAll("*")).forEach(function disableNativeProgressAnimation(node) {
        applySeededNativeProgressFill(node, percent);
      });
      nodes.progress.setAttribute("data-spotx-lab-seeded-progress", "true");
    }
    if (nodes.bar) {
      applySeededNativeProgressFill(nodes.bar, percent);
      nodes.bar.setAttribute("data-spotx-lab-seeded-progress", "true");
    }
  }

  function scheduleSeededUiSync() {
    if (seededAudioState.uiSyncRaf) return;
    const scheduler = window.requestAnimationFrame || function timeoutFrame(callback) {
      return window.setTimeout(callback, 0);
    };
    seededAudioState.uiSyncRaf = scheduler(function syncSeededUi() {
      seededAudioState.uiSyncRaf = 0;
      updateSeededProgressChrome();
    });
  }

  function scheduleSeededChromeRefreshBurst() {
    if (seededAudioState.chromeRefreshTimers && seededAudioState.chromeRefreshTimers.length) {
      seededAudioState.chromeRefreshTimers.forEach(function clearChromeTimer(timer) {
        window.clearTimeout(timer);
      });
      seededAudioState.chromeRefreshTimers = [];
    }
    scheduleSeededUiSync();
    [0, 16, 33, 66, 120, 220].forEach(function scheduleChromeRefresh(delay) {
      const timer = window.setTimeout(function runChromeRefresh() {
        updateSeededProgressChrome();
      }, delay);
      seededAudioState.chromeRefreshTimers.push(timer);
    });
  }

  function getSeededAudioContext() {
    if (seededAudioState.audioContext) return seededAudioState.audioContext;
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) throw new Error("Web Audio is not available");
    try {
      seededAudioState.audioContext = new AudioContextCtor({ latencyHint: seededAudioState.audioContextLatencyHint });
      seededAudioState.audioContextLatencyApplied = String(seededAudioState.audioContextLatencyHint);
    } catch (_) {
      try {
        seededAudioState.audioContext = new AudioContextCtor({ latencyHint: "interactive" });
        seededAudioState.audioContextLatencyApplied = "interactive";
      } catch (_) {
        seededAudioState.audioContext = new AudioContextCtor();
        seededAudioState.audioContextLatencyApplied = "default";
      }
    }
    ensureSeededGainNode();
    publishSeededAudioGlobals();
    return seededAudioState.audioContext;
  }

  function ensureSeededGainNode() {
    const context = seededAudioState.audioContext;
    if (!context) return null;
    if (seededAudioState.gainNode && seededAudioState.gainNode.context === context) return seededAudioState.gainNode;
    const gainNode = context.createGain();
    seededAudioState.outputVolume = getSeededOutputVolumeTarget();
    seededAudioState.outputGainValue = seededAudioState.outputMuted ? 0 : seededAudioState.outputVolume;
    seededAudioState.outputRampStartGain = seededAudioState.outputGainValue;
    seededAudioState.outputRampTargetGain = seededAudioState.outputGainValue;
    gainNode.gain.value = seededAudioState.outputGainValue;
    gainNode.connect(context.destination);
    seededAudioState.gainNode = gainNode;
    return gainNode;
  }

  function parseSeededVolumeScalar(value, maxValue) {
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    const max = Number(maxValue);
    if (Number.isFinite(max) && max > 0) {
      return Math.max(0, Math.min(1, number / max));
    }
    if (number > 1) return Math.max(0, Math.min(1, number / 100));
    return Math.max(0, Math.min(1, number));
  }

  function findSeededVolumeElement() {
    const selectors = [
      "[data-testid='volume-bar'] input[type='range']",
      "[data-testid='volume-bar'] [role='slider']",
      "input[type='range'][aria-label*='volume' i]",
      "[role='slider'][aria-label*='volume' i]",
      "[aria-label*='change volume' i]",
      "[aria-label*='volume' i]",
    ];
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      if (node) return node;
    }
    return null;
  }

  function readSeededVolumeFromElement(element) {
    if (!element) return null;
    const ariaValue = element.getAttribute("aria-valuenow");
    const ariaMax = element.getAttribute("aria-valuemax");
    let parsed = parseSeededVolumeScalar(ariaValue, ariaMax);
    if (parsed !== null) return parsed;
    parsed = parseSeededVolumeScalar(element.value, element.max);
    if (parsed !== null) return parsed;
    return null;
  }

  function nativeSeededVolumeLooksMuted() {
    const muteButton = document.querySelector("[data-testid='volume-bar-toggle-mute-button']");
    const muteText = String(muteButton && (muteButton.getAttribute("aria-label") || muteButton.innerText) || "");
    if (/unmute|muted|volume off/i.test(muteText)) return true;
    const volumeIcon = document.querySelector("[data-testid='volume-bar'] [aria-label*='volume' i], [aria-label*='volume off' i], [aria-label*='volume muted' i]");
    const iconText = String(volumeIcon && volumeIcon.getAttribute("aria-label") || "");
    return /volume off|volume muted/i.test(iconText);
  }

  function getSeededOutputVolumeTarget() {
    let volume = readSeededVolumeFromElement(findSeededVolumeElement());
    if (volume !== null) {
      if (volume <= 0.001 && !nativeSeededVolumeLooksMuted()) {
        volume = seededAudioState.outputVolume > 0.001 ? seededAudioState.outputVolume : 1;
      }
      seededAudioState.outputVolume = volume;
      return volume;
    }
    seededAudioState.outputVolume = Number.isFinite(seededAudioState.outputVolume)
      ? Math.max(0, Math.min(1, seededAudioState.outputVolume))
      : 1;
    return seededAudioState.outputVolume;
  }

  function readSeededOutputGainNow() {
    const context = seededAudioState.audioContext;
    const start = seededAudioState.outputRampStartTime || 0;
    const end = seededAudioState.outputRampEndTime || 0;
    if (!context || !end || end <= start) return seededAudioState.outputGainValue;
    const now = context.currentTime;
    if (now >= end) return seededAudioState.outputRampTargetGain;
    if (now <= start) return seededAudioState.outputRampStartGain;
    const progress = (now - start) / (end - start);
    return seededAudioState.outputRampStartGain +
      (seededAudioState.outputRampTargetGain - seededAudioState.outputRampStartGain) * progress;
  }

  function rampSeededOutputGain(targetGain, fadeSeconds, source) {
    const context = seededAudioState.audioContext;
    if (!context) {
      seededAudioState.outputGainValue = Math.max(0, Math.min(1, targetGain));
      return;
    }
    const gainNode = ensureSeededGainNode();
    if (!context || !gainNode) return;
    const now = context.currentTime;
    const target = Math.max(0, Math.min(1, Number.isFinite(targetGain) ? targetGain : 0));
    const duration = Math.max(0, Number.isFinite(fadeSeconds) ? fadeSeconds : 0);
    const current = Math.max(0, Math.min(1, readSeededOutputGainNow()));
    try {
      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(current, now);
      if (duration > 0 && Math.abs(target - current) > 0.0001) {
        gainNode.gain.linearRampToValueAtTime(target, now + duration);
      } else {
        gainNode.gain.setValueAtTime(target, now);
      }
    } catch (_) {
      gainNode.gain.value = target;
    }
    seededAudioState.outputRampStartTime = now;
    seededAudioState.outputRampEndTime = now + duration;
    seededAudioState.outputRampStartGain = current;
    seededAudioState.outputRampTargetGain = target;
    seededAudioState.outputGainValue = target;
    seededAudioState.metrics.gainRampCalls += 1;
    seededAudioState.metrics.gainRampMs += duration * 1000;
    recordMessage("seeded-output-gain-ramp", {
      source: source || "",
      from: current,
      to: target,
      ms: Math.round(duration * 1000),
    });
  }

  function setSeededOutputMuted(muted, source, options) {
    const shouldMute = Boolean(muted);
    const fadeSeconds = options && Number.isFinite(options.fadeSeconds) ? options.fadeSeconds : 0;
    const targetGain = shouldMute ? 0 : getSeededOutputVolumeTarget();
    seededAudioState.outputMuted = shouldMute;
    if (shouldMute) seededAudioState.metrics.gainMuteCalls += 1;
    else seededAudioState.metrics.gainUnmuteCalls += 1;
    rampSeededOutputGain(targetGain, fadeSeconds, source);
    recordMessage(shouldMute ? "seeded-output-muted" : "seeded-output-unmuted", {
      source: source || "",
      fadeMs: Math.round(fadeSeconds * 1000),
      targetGain,
    });
  }

  function taperSeededOutputMuted(muted, source, fadeSeconds) {
    setSeededOutputMuted(muted, source, { fadeSeconds });
  }

  function syncSeededOutputVolume(source) {
    if (seededAudioState.outputMuted || !seededAudioState.gainNode) return;
    const targetGain = getSeededOutputVolumeTarget();
    if (Math.abs(targetGain - seededAudioState.outputGainValue) < 0.01) return;
    rampSeededOutputGain(targetGain, seededAudioState.volumeSyncFadeSeconds, source || "volume-sync");
  }

  function clearSeededPendingSourceStop() {
    if (!seededAudioState.pendingSourceStopTimer) return;
    window.clearTimeout(seededAudioState.pendingSourceStopTimer);
    seededAudioState.pendingSourceStopTimer = 0;
  }

  function stopSeededSourceAfterTaper(source, commandSeq, fadeSeconds, sourceLabel) {
    clearSeededPendingSourceStop();
    if (!source) return;
    source.onended = null;
    const delayMs = Math.max(0, Math.round((fadeSeconds || 0) * 1000) + 24);
    seededAudioState.pendingSourceStopTimer = window.setTimeout(function finishSeededTaperedStop() {
      seededAudioState.pendingSourceStopTimer = 0;
      if (commandSeq && commandSeq !== seededAudioState.playbackCommandSeq) return;
      if (seededAudioState.desiredPlaying) return;
      if (seededAudioState.source !== source) return;
      recordMessage("seeded-source-stopped-after-taper", { source: sourceLabel || "" });
      stopSeededSource();
    }, delayMs);
  }

  function muteSeededOutputNow(source) {
    setSeededOutputMuted(true, source, { fadeSeconds: 0 });
  }

  function unmuteSeededOutputNow(source) {
    setSeededOutputMuted(false, source, { fadeSeconds: 0 });
  }

  function taperSeededOutputDown(source) {
    taperSeededOutputMuted(true, source, seededAudioState.pauseFadeSeconds);
  }

  function taperSeededOutputUp(source) {
    taperSeededOutputMuted(false, source, seededAudioState.playFadeSeconds);
  }

  function outputSeededGainNowForSnapshot() {
    return Math.max(0, Math.min(1, readSeededOutputGainNow()));
  }

  function isSeededOutputRamping() {
    const context = seededAudioState.audioContext;
    return Boolean(context && seededAudioState.outputRampEndTime > context.currentTime);
  }

  function seededOutputRampRemainingMs() {
    const context = seededAudioState.audioContext;
    if (!context) return 0;
    return Math.max(0, Math.round((seededAudioState.outputRampEndTime - context.currentTime) * 1000));
  }

  function seededOutputRampTarget() {
    return seededAudioState.outputRampTargetGain;
  }

  function seededOutputRampStart() {
    return seededAudioState.outputRampStartGain;
  }

  function seededOutputRampEndTime() {
    return seededAudioState.outputRampEndTime;
  }

  function seededOutputRampStartTime() {
    return seededAudioState.outputRampStartTime;
  }

  function seededOutputRampDebug() {
    return {
      gainNow: outputSeededGainNowForSnapshot(),
      targetGain: seededOutputRampTarget(),
      startGain: seededOutputRampStart(),
      ramping: isSeededOutputRamping(),
      remainingMs: seededOutputRampRemainingMs(),
      startTime: seededOutputRampStartTime(),
      endTime: seededOutputRampEndTime(),
    };
  }

  function seededOutputStateSnapshot() {
    return {
      muted: Boolean(seededAudioState.outputMuted),
      volume: seededAudioState.outputVolume,
      gain: outputSeededGainNowForSnapshot(),
      ramp: seededOutputRampDebug(),
    };
  }

  function seededOutputMetricSnapshot(metrics) {
    return {
      gainMuteCalls: metrics.gainMuteCalls,
      gainUnmuteCalls: metrics.gainUnmuteCalls,
      gainRampCalls: metrics.gainRampCalls,
      gainRampMs: metrics.gainRampMs,
    };
  }

  function primeSeededAudioGesture(source) {
    try {
      const context = getSeededAudioContext();
      ensureSeededGainNode();
      if (context && context.state !== "running" && context.resume) {
        context.resume().catch(function ignoreSeededPrimeResumeFailure() {});
      }
      recordMessage("seeded-audio-gesture-primed", { source: source || "" });
    } catch (error) {
      recordMessage("seeded-audio-gesture-prime-failed", {
        source: source || "",
        message: error && error.message || String(error || ""),
      });
    }
  }

  function publishSeededAudioGlobals() {
    window.__spotxLabSeededAudioState = seededAudioState;
    publishStudifyDirectControls();
    if (window.__spotxLabSeededAudio && window.__spotxLabSeededAudio.__spotxLabProxy) return;
    const proxy = {
      __spotxLabProxy: true,
      get currentTime() {
        return getSeededCurrentTime();
      },
      set currentTime(value) {
        seekSeededAudio(Number(value) || 0);
      },
      get duration() {
        return getSeededDuration();
      },
      get paused() {
        return !seededAudioState.isPlaying;
      },
      get ended() {
        return Boolean(seededAudioState.track && getSeededDuration() && getSeededCurrentTime() >= getSeededDuration());
      },
      get src() {
        return seededAudioState.mediaUrl || "";
      },
      get readyState() {
        return seededAudioState.buffer ? 4 : 0;
      },
      get error() {
        return null;
      },
      play: function playSeededAudioProxy() {
        return requestSeededResume("audio-proxy-play");
      },
      pause: function pauseSeededAudioProxy() {
        requestSeededPause("audio-proxy-pause");
      },
    };
    window.__spotxLabSeededAudio = proxy;
  }

  function seededPlaybackSnapshot() {
    return {
      isPlaying: Boolean(seededAudioState.isPlaying),
      hasSource: Boolean(seededAudioState.source),
      currentTime: getSeededCurrentTime(),
      duration: getSeededDuration(),
      outputMuted: Boolean(seededAudioState.outputMuted),
      output: seededOutputStateSnapshot(),
      audioContextLatencyHint: seededAudioState.audioContextLatencyHint,
      audioContextLatencyApplied: seededAudioState.audioContextLatencyApplied,
      trackTitle: seededAudioState.track && seededAudioState.track.title || "",
      trackUri: seededAudioState.track && seededAudioState.track.uri || "",
      metrics: seededAudioMetricsSnapshot(),
    };
  }

  function publishStudifyDirectControls() {
    if (window.__studifyPlaybackControls && window.__studifyPlaybackControls.__studifyDirectControls) return;
    const controls = {
      __studifyDirectControls: true,
      pauseNow: function pauseNow() {
        seededAudioState.metrics.directPauseCalls += 1;
        return requestSeededPause("direct-pause-api");
      },
      resumeNow: function resumeNow() {
        seededAudioState.metrics.directResumeCalls += 1;
        return requestSeededResume("direct-resume-api");
      },
      toggleNow: function toggleNow() {
        return toggleSeededAudioDirect("direct-toggle-api");
      },
      seekTo: function seekTo(seconds) {
        seededAudioState.metrics.directSeekCalls += 1;
        seekSeededAudio(Number(seconds) || 0);
        return seededPlaybackSnapshot();
      },
      metrics: seededAudioMetricsSnapshot,
      snapshot: seededPlaybackSnapshot,
    };
    window.__studifyPlaybackControls = controls;
    window.__studifyPauseNow = controls.pauseNow;
    window.__studifyResumeNow = controls.resumeNow;
    window.__studifyToggleNow = controls.toggleNow;
    window.__studifySeekTo = controls.seekTo;
    window.__studifyAudioMetrics = controls.metrics;
  }

  function getSeededDuration() {
    return Number.isFinite(seededAudioState.duration) && seededAudioState.duration > 0 ? seededAudioState.duration : 0;
  }

  function getSeededCurrentTime() {
    const duration = getSeededDuration();
    if (seededAudioState.isPlaying && seededAudioState.audioContext) {
      return Math.max(0, Math.min(duration || Infinity, seededAudioState.audioContext.currentTime - seededAudioState.startedAt));
    }
    return Math.max(0, Math.min(duration || Infinity, seededAudioState.offset || 0));
  }

  function stopSeededSource() {
    clearSeededPendingSourceStop();
    const source = seededAudioState.source;
    seededAudioState.source = null;
    if (!source) return;
    source.onended = null;
    try {
      source.stop(0);
    } catch (_) {}
    try {
      source.disconnect();
    } catch (_) {}
  }

  function clampSeededOffset(seconds) {
    const duration = getSeededDuration();
    const value = Number.isFinite(seconds) ? seconds : 0;
    if (!duration) return Math.max(0, value);
    return Math.max(0, Math.min(value, Math.max(0, duration - 0.02)));
  }

  function stopSeededPlayback(resetOffset) {
    beginSeededPlaybackCommand(false, resetOffset ? "stop-reset" : "stop");
    muteSeededOutputNow(resetOffset ? "stop-reset" : "stop");
    stopSeededSource();
    seededAudioState.isPlaying = false;
    if (resetOffset) {
      seededAudioState.offset = 0;
      seededAudioState.buffer = null;
      seededAudioState.activeBufferKey = "";
      seededAudioState.prewarmBufferKey = "";
      seededAudioState.bufferGeneration += 1;
      pruneSeededBuffers([]);
    }
    scheduleSeededUiSync();
  }

  function startSeededBufferAt(offset) {
    const context = seededAudioState.audioContext;
    const buffer = seededAudioState.buffer;
    if (!context || !buffer || context.state !== "running") return false;

    stopSeededSource();
    const safeOffset = clampSeededOffset(offset);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gainNode = ensureSeededGainNode();
    if (!gainNode) return false;
    source.connect(gainNode);
    source.onended = function onSeededBufferEnded() {
      if (seededAudioState.source !== source) return;
      seededAudioState.source = null;
      seededAudioState.isPlaying = false;
      seededAudioState.offset = getSeededDuration();
      scheduleSeededUiSync();
      handleSeededAudioEnded();
    };
    seededAudioState.source = source;
    seededAudioState.offset = safeOffset;
    seededAudioState.startedAt = context.currentTime - safeOffset;
    seededAudioState.isPlaying = true;
    taperSeededOutputUp("start-buffer");
    source.start(0, safeOffset);
    scheduleSeededProgressLoop();
    scheduleSeededUiSync();
    return true;
  }

  function updateSeededProgressChrome() {
    const duration = getSeededDuration();
    const currentTime = getSeededCurrentTime();
    const isPlaying = Boolean(seededAudioState.isPlaying);
    const playingChanged = seededAudioState.lastChromePlaying !== isPlaying;
    const rowChanged = seededAudioState.lastChromeRow !== seededAudioState.row;
    const shuffleChanged = seededAudioState.lastChromeShuffleEnabled !== seededAudioState.shuffleEnabled;
    const repeatChanged = seededAudioState.lastChromeRepeatMode !== seededAudioState.repeatMode;

    updateNativePlayPauseButton(isPlaying);
    if (isPlaying) syncSeededOutputVolume("progress-chrome");
    if (shuffleChanged) updateSeededShuffleButtons();
    if (repeatChanged || !isSeededRepeatButtonSynced()) updateSeededRepeatButtons();
    if (playingChanged || rowChanged) {
      updateSeededRowPlaybackVisual(seededAudioState.row, isPlaying);
    }
    patchSeededSidebarPlayingIndicator(isPlaying);
    seededAudioState.lastChromePlaying = isPlaying;
    seededAudioState.lastChromeRow = seededAudioState.row;
    seededAudioState.lastChromeShuffleEnabled = seededAudioState.shuffleEnabled;
    seededAudioState.lastChromeRepeatMode = seededAudioState.repeatMode;

    const status = seededAudioState.view && seededAudioState.view.querySelector("[data-spotx-lab-selection-status]");
    if (status && seededAudioState.track && status.getAttribute("data-spotx-lab-message-kind") !== "unavailable") {
      status.style.color = "#b3b3b3";
      status.textContent = "";
    }
    updateNativePlaybackProgress(currentTime, duration);
  }

  function scheduleSeededProgressLoop() {
    if (seededAudioState.raf) return;
    const tick = function tickSeededProgress() {
      seededAudioState.raf = 0;
      updateSeededProgressChrome();
      if (seededAudioState.isPlaying) {
        seededAudioState.raf = window.setTimeout(tick, 100);
      }
    };
    seededAudioState.raf = window.setTimeout(tick, 0);
  }

  function seededTrackCacheKey(selected) {
    return selected && (selected.studifyTrackKey || selected.uri || selected.localDownloadUrl || selected.localDownloadFile || selected.title) || "";
  }

  function estimateSeededBufferBytes(buffer) {
    if (!buffer) return 0;
    return Math.max(0, Math.round((buffer.length || 0) * (buffer.numberOfChannels || 2) * 4));
  }

  function touchSeededBufferCache(key) {
    if (!key || !seededAudioState.bufferMeta.has(key)) return;
    const meta = seededAudioState.bufferMeta.get(key);
    meta.lastUsed = Date.now();
    seededAudioState.bufferMeta.delete(key);
    seededAudioState.bufferMeta.set(key, meta);
  }

  function releaseSeededBuffer(key) {
    if (!key) return;
    const meta = seededAudioState.bufferMeta.get(key) || {};
    seededAudioState.buffers.delete(key);
    seededAudioState.bufferMeta.delete(key);
    seededAudioState.metrics.decodedBytes = Math.max(0, seededAudioState.metrics.decodedBytes - (meta.bytes || 0));
    seededAudioState.metrics.evictions += 1;
  }

  function pruneSeededBuffers(keepKeys) {
    const keep = new Set((keepKeys || []).filter(Boolean));
    Array.from(seededAudioState.buffers.keys()).forEach(function releaseUnneededBuffer(key) {
      if (!keep.has(key)) releaseSeededBuffer(key);
    });
  }

  function cacheSeededAudioBuffer(key, buffer, selected) {
    if (!key || !buffer) return;
    const previous = seededAudioState.bufferMeta.get(key);
    if (previous) seededAudioState.metrics.decodedBytes -= previous.bytes || 0;
    const bytes = estimateSeededBufferBytes(buffer);
    seededAudioState.buffers.set(key, buffer);
    seededAudioState.bufferMeta.delete(key);
    seededAudioState.bufferMeta.set(key, {
      bytes,
      duration: buffer.duration || 0,
      channels: buffer.numberOfChannels || 0,
      sampleRate: buffer.sampleRate || 0,
      title: selected && (selected.title || selected.name) || "",
      lastUsed: Date.now(),
    });
    seededAudioState.metrics.decodedBytes += bytes;
    evictSeededAudioBuffers();
  }

  function evictSeededAudioBuffers() {
    const currentKey = seededTrackCacheKey(seededAudioState.track);
    const protectedKeys = new Set([currentKey, seededAudioState.prewarmBufferKey].filter(Boolean));
    while (
      seededAudioState.buffers.size > seededAudioState.maxDecodedBuffers ||
      seededAudioState.metrics.decodedBytes > seededAudioState.maxDecodedBytes
    ) {
      const first = seededAudioState.bufferMeta.keys().next();
      if (first.done) break;
      let evictKey = first.value;
      if (protectedKeys.has(evictKey) && seededAudioState.bufferMeta.size > 1) {
        const meta = seededAudioState.bufferMeta.get(evictKey);
        seededAudioState.bufferMeta.delete(evictKey);
        seededAudioState.bufferMeta.set(evictKey, meta);
        evictKey = seededAudioState.bufferMeta.keys().next().value;
      }
      if (!evictKey || protectedKeys.has(evictKey)) break;
      releaseSeededBuffer(evictKey);
    }
  }

  function seededAudioMetricsSnapshot() {
    const metrics = seededAudioState.metrics;
    return {
      cacheHits: metrics.cacheHits,
      cacheMisses: metrics.cacheMisses,
      promiseHits: metrics.promiseHits,
      fetches: metrics.fetches,
      decodes: metrics.decodes,
      fetchMs: metrics.fetchMs,
      decodeMs: metrics.decodeMs,
      evictions: metrics.evictions,
      decodedBytes: metrics.decodedBytes,
      decodedMB: metrics.decodedBytes / 1024 / 1024,
      bufferCount: seededAudioState.buffers.size,
      pendingBuffers: seededAudioState.bufferPromises.size,
      maxDecodedBuffers: seededAudioState.maxDecodedBuffers,
      maxDecodedMB: seededAudioState.maxDecodedBytes / 1024 / 1024,
      activeBufferKey: seededAudioState.activeBufferKey,
      prewarmBufferKey: seededAudioState.prewarmBufferKey,
      outputMuted: Boolean(seededAudioState.outputMuted),
      audioContextLatencyHint: seededAudioState.audioContextLatencyHint,
      audioContextLatencyApplied: seededAudioState.audioContextLatencyApplied,
      output: seededOutputStateSnapshot(),
      outputMetrics: seededOutputMetricSnapshot(metrics),
      gainMuteCalls: metrics.gainMuteCalls,
      gainUnmuteCalls: metrics.gainUnmuteCalls,
      gainRampCalls: metrics.gainRampCalls,
      gainRampMs: metrics.gainRampMs,
      playbackCommands: metrics.playbackCommands,
      staleResumeDrops: metrics.staleResumeDrops,
      directPauseCalls: metrics.directPauseCalls,
      directResumeCalls: metrics.directResumeCalls,
      directToggleCalls: metrics.directToggleCalls,
      directSeekCalls: metrics.directSeekCalls,
    };
  }

  function beginSeededPlaybackCommand(shouldPlay, source) {
    seededAudioState.playbackCommandSeq += 1;
    seededAudioState.desiredPlaying = Boolean(shouldPlay);
    seededAudioState.lastPlaybackCommandAt = performance.now();
    seededAudioState.metrics.playbackCommands += 1;
    recordMessage("seeded-playback-command", {
      seq: seededAudioState.playbackCommandSeq,
      shouldPlay: Boolean(shouldPlay),
      source: source || "",
    });
    return seededAudioState.playbackCommandSeq;
  }

  function isCurrentSeededPlaybackCommand(commandSeq, shouldPlay) {
    return commandSeq === seededAudioState.playbackCommandSeq && seededAudioState.desiredPlaying === Boolean(shouldPlay);
  }

  async function getSeededAudioBuffer(selected, purpose, generation) {
    const key = seededTrackCacheKey(selected);
    if (key && seededAudioState.buffers.has(key)) {
      seededAudioState.metrics.cacheHits += 1;
      touchSeededBufferCache(key);
      return seededAudioState.buffers.get(key);
    }
    if (key && seededAudioState.bufferPromises.has(key)) {
      seededAudioState.metrics.promiseHits += 1;
      return seededAudioState.bufferPromises.get(key);
    }
    seededAudioState.metrics.cacheMisses += 1;

    const promise = (async function loadSeededBuffer() {
      const fetchStart = performance.now();
      seededAudioState.metrics.fetches += 1;
      const response = await fetch(selected.localDownloadUrl);
      if (!response.ok) {
        throw new Error("Local media request failed: " + response.status);
      }
      const arrayBuffer = await response.arrayBuffer();
      seededAudioState.metrics.fetchMs += performance.now() - fetchStart;
      const context = getSeededAudioContext();
      const decodeStart = performance.now();
      const buffer = await context.decodeAudioData(arrayBuffer.slice(0));
      seededAudioState.metrics.decodeMs += performance.now() - decodeStart;
      seededAudioState.metrics.decodes += 1;
      if (
        key &&
        (
          purpose !== "prewarm" ||
          generation === seededAudioState.bufferGeneration &&
          key === seededAudioState.prewarmBufferKey
        )
      ) {
        cacheSeededAudioBuffer(key, buffer, selected);
      }
      return buffer;
    })();
    if (key) {
      seededAudioState.bufferPromises.set(key, promise);
      promise.then(function clearSeededBufferPromise() {
        seededAudioState.bufferPromises.delete(key);
      }, function clearRejectedSeededBufferPromise() {
        seededAudioState.bufferPromises.delete(key);
      });
    }
    return promise;
  }

  function prewarmSeededTrack(selected) {
    return;
    if (!selected || !selected.localDownloadUrl) return;
    const key = seededTrackCacheKey(selected);
    if (key && (seededAudioState.buffers.has(key) || seededAudioState.bufferPromises.has(key))) return;
    seededAudioState.prewarmBufferKey = key;
    const generation = seededAudioState.bufferGeneration;
    pruneSeededBuffers([seededAudioState.activeBufferKey, key]);
    getSeededAudioBuffer(selected, "prewarm", generation).catch(function ignoreSeededPrewarmFailure() {});
  }

  function scheduleSeededAudioPrewarm(view, anchorRow) {
    return;
    if (!view) return;
    if (seededAudioState.prewarmTimer) window.clearTimeout(seededAudioState.prewarmTimer);
    seededAudioState.prewarmTimer = window.setTimeout(function runSeededAudioPrewarm() {
      seededAudioState.prewarmTimer = 0;
      const rows = Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true'][data-spotx-lab-available='true']"));
      if (!rows.length) return;
      const anchorIndex = Math.max(0, rows.indexOf(anchorRow || seededAudioState.row || rows[0]));
      const nextRow = seededAudioState.shuffleEnabled
        ? peekSeededShuffleRow(rows, anchorRow || seededAudioState.row)
        : findSeededPlayableRow(rows, anchorIndex + 1, 1);
      if (nextRow && nextRow !== seededAudioState.row) {
        prewarmSeededTrack(readSeededTrackFromRow(nextRow, "audio-prewarm-next"));
      }
    }, 350);
  }

  async function resumeSeededAudio(commandSeq, source) {
    if (!commandSeq) commandSeq = beginSeededPlaybackCommand(true, source || "resume");
    if (!seededAudioState.track) {
      const view = document.querySelector("[data-spotx-lab-seeded-playlist]");
      const row = view && findSeededPlayableRow(Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true']")), 0, 1);
      if (row) selectSeededPlaylistRow(row, "control-button-playpause");
      return Promise.resolve();
    }
    if (!seededAudioState.buffer) {
      seededAudioState.buffer = await getSeededAudioBuffer(seededAudioState.track);
      seededAudioState.duration = seededAudioState.buffer.duration || 0;
    }
    if (!isCurrentSeededPlaybackCommand(commandSeq, true)) {
      seededAudioState.metrics.staleResumeDrops += 1;
      return Promise.resolve();
    }
    if (seededAudioState.isPlaying) return Promise.resolve();

    const context = getSeededAudioContext();
    if (context.state !== "running" && context.resume) {
      await context.resume();
    }
    if (!isCurrentSeededPlaybackCommand(commandSeq, true)) {
      seededAudioState.metrics.staleResumeDrops += 1;
      return Promise.resolve();
    }

    startSeededBufferAt(seededAudioState.offset);
    return Promise.resolve();
  }

  function pauseSeededAudio(source, commandSeq) {
    if (!commandSeq) commandSeq = beginSeededPlaybackCommand(false, source || "pause");
    if (!seededAudioState.isPlaying && !seededAudioState.source) {
      seededAudioState.desiredPlaying = false;
      muteSeededOutputNow(source || "pause-idle");
      scheduleSeededUiSync();
      return;
    }
    const activeSource = seededAudioState.source;
    const fadeSeconds = seededAudioState.pauseFadeSeconds;
    taperSeededOutputDown(source || "pause");
    seededAudioState.offset = clampSeededOffset(getSeededCurrentTime());
    seededAudioState.isPlaying = false;
    stopSeededSourceAfterTaper(activeSource, commandSeq, fadeSeconds, source || "pause");
    updateSeededProgressChrome();
    scheduleSeededChromeRefreshBurst();
  }

  function requestSeededPause(source) {
    const commandSeq = beginSeededPlaybackCommand(false, source || "request-pause");
    pauseSeededAudio(source || "request-pause", commandSeq);
    return seededPlaybackSnapshot();
  }

  function requestSeededResume(source) {
    const commandSeq = beginSeededPlaybackCommand(true, source || "request-resume");
    return resumeSeededAudio(commandSeq, source || "request-resume").then(seededPlaybackSnapshot);
  }

  function seekSeededAudio(seconds) {
    const shouldResume = Boolean(seededAudioState.isPlaying);
    const commandSeq = shouldResume ? beginSeededPlaybackCommand(true, "seek-resume") : 0;
    if (shouldResume) muteSeededOutputNow("seek");
    seededAudioState.offset = clampSeededOffset(seconds);
    if (shouldResume && startSeededBufferAt(seededAudioState.offset)) {
      return;
    }
    stopSeededSource();
    seededAudioState.isPlaying = false;
    updateSeededProgressChrome();
    if (shouldResume) {
      resumeSeededAudio(commandSeq, "seek-resume").catch(function onSeekResumeFailed() {
        if (seededAudioState.row) showSeededUnavailableMessage(seededAudioState.row, "audio-seek-failed");
        updateSeededProgressChrome();
      });
    } else {
      scheduleSeededChromeRefreshBurst();
    }
  }

  function toggleSeededAudioDirect(source) {
    publishSeededAudioGlobals();
    if (source === "direct-toggle-api") seededAudioState.metrics.directToggleCalls += 1;
    if (!seededAudioState.track) {
      beginSeededPlaybackCommand(true, source || "direct-toggle");
      const view = document.querySelector("[data-spotx-lab-seeded-playlist]");
      const row = view && findSeededPlayableRow(Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true']")), 0, 1);
      if (row) selectSeededPlaylistRow(row, source || "direct-toggle");
      return seededPlaybackSnapshot();
    }
    const shouldPlay = !(seededAudioState.desiredPlaying || seededAudioState.isPlaying);
    if (shouldPlay) {
      const commandSeq = beginSeededPlaybackCommand(true, source || "toggle-resume");
      return resumeSeededAudio(commandSeq, source || "toggle-resume").then(seededPlaybackSnapshot).catch(function onDirectTogglePlayRejected() {
        if (seededAudioState.row) showSeededUnavailableMessage(seededAudioState.row, "audio-play-rejected");
        updateSeededProgressChrome();
        return seededPlaybackSnapshot();
      });
    }
    requestSeededPause(source || "toggle-pause");
    return seededPlaybackSnapshot();
  }

  async function playSeededAudio(row, selected, view) {
    if (!selected || !selected.localDownloadUrl) {
      showSeededUnavailableMessage(row, "missing-local-audio");
      return;
    }

    publishSeededAudioGlobals();
    primeSeededAudioGesture("play-track");
    const commandSeq = beginSeededPlaybackCommand(true, "play-track");
    const selectedKey = seededTrackCacheKey(selected);
    seededAudioState.bufferGeneration += 1;
    seededAudioState.activeBufferKey = selectedKey;
    seededAudioState.prewarmBufferKey = "";
    seededAudioState.bufferPromises.clear();
    pruneSeededBuffers([selectedKey]);
    muteSeededOutputNow("play-track-reset");
    stopSeededSource();
    seededAudioState.isPlaying = false;
    seededAudioState.offset = 0;
    seededAudioState.row = row;
    seededAudioState.view = view;
    seededAudioState.track = selected;
    markActivePlaybackPlaylist(view);
    seededAudioState.buffer = null;
    seededAudioState.duration = 0;
    seededAudioState.mediaUrl = selected.localDownloadUrl || "";
    const status = view && view.querySelector("[data-spotx-lab-selection-status]");
    if (status) {
      status.removeAttribute("data-spotx-lab-message-kind");
      status.style.color = "#b3b3b3";
      status.textContent = "";
    }
    try {
      const buffer = await getSeededAudioBuffer(selected, "play", seededAudioState.bufferGeneration);
      if (seededAudioState.track !== selected) return;
      seededAudioState.buffer = buffer;
      seededAudioState.duration = buffer.duration || 0;
      seededAudioState.offset = 0;
      pruneSeededBuffers([selectedKey, seededAudioState.prewarmBufferKey]);
      await resumeSeededAudio(commandSeq, "play-track");
      scheduleSeededAudioPrewarm(view, row);
    } catch (_) {
      showSeededUnavailableMessage(row, "audio-load-failed");
      updateSeededProgressChrome();
      return;
    }
    updateSeededProgressChrome();
  }

  function toggleSeededAudio() {
    toggleSeededAudioDirect("control-button-playpause");
    updateSeededProgressChrome();
  }

  function getSeededPlaybackQueueView() {
    if (seededAudioState.view && seededAudioState.view.querySelector("[data-spotx-lab-seeded-row='true']")) {
      return seededAudioState.view;
    }
    return document.querySelector("[data-spotx-lab-seeded-playlist]");
  }

  function handleSeededAudioEnded() {
    const view = getSeededPlaybackQueueView();
    const current = seededAudioState.row || (view && view.querySelector("[data-spotx-lab-selected='true']"));
    if (seededAudioState.repeatMode === "track" && current) {
      seededAudioState.offset = 0;
      selectSeededPlaylistRow(current, "repeat-track");
      return;
    }
    if (seededAudioState.repeatMode === "context") {
      playAdjacentSeededTrack(1, "audio-ended-repeat-context");
      return;
    }
    if (!view || !current) {
      updateSeededProgressChrome();
      return;
    }
    const rows = Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true']"));
    const currentIndex = rows.indexOf(current);
    const nextRow = rows.slice(currentIndex + 1).find(function findNextPlayable(row) {
      return row && row.getAttribute("data-spotx-lab-available") !== "false";
    });
    if (nextRow) {
      selectSeededPlaylistRow(nextRow, "audio-ended");
      return;
    }
    seededAudioState.desiredPlaying = false;
    seededAudioState.offset = getSeededDuration();
    muteSeededOutputNow("audio-ended-stop");
    updateSeededProgressChrome();
  }

  function playAdjacentSeededTrack(direction, source) {
    invalidateSeededNextQueueTooltip();
    const view = getSeededPlaybackQueueView();
    if (!view) return;
    const rows = Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true']"));
    if (rows.length === 0) return;
    const current = seededAudioState.row || view.querySelector("[data-spotx-lab-selected='true']");

    if (seededAudioState.shuffleEnabled) {
      if (direction < 0) {
        while (seededAudioState.shuffleHistory.length) {
          const previous = getSeededRowByKey(rows, seededAudioState.shuffleHistory.pop());
          if (previous && previous !== current && previous.getAttribute("data-spotx-lab-available") !== "false") {
            selectSeededPlaylistRow(previous, source || "shuffle-back");
            return;
          }
        }
      }
      const nextShuffleRow = consumeSeededShuffleRow(rows, current);
      if (nextShuffleRow) {
        const currentKey = seededRowKey(current);
        if (currentKey) seededAudioState.shuffleHistory.push(currentKey);
        selectSeededPlaylistRow(nextShuffleRow, source || "shuffle-next");
      }
      return;
    }

    let index = current ? rows.indexOf(current) : 0;
    index = (index + (direction < 0 ? -1 : 1) + rows.length) % rows.length;
    const nextRow = findSeededPlayableRow(rows, index, direction || 1);
    if (nextRow) selectSeededPlaylistRow(nextRow, source || "adjacent");
  }

  function updateSeededBottomRibbon(selected) {
    const widget = document.querySelector("[data-testid='now-playing-widget']");
    if (!widget || !selected) return;
    widget.setAttribute("aria-label", "Now playing: " + selected.title + (selected.artists ? " by " + selected.artists : ""));
    widget.setAttribute("data-spotx-lab-now-playing-uri", selected.uri || "");
    setChildrenDisplay(widget, "none");

    let ribbon = widget.querySelector("[data-spotx-lab-bottom-ribbon]");
    if (!ribbon) {
      ribbon = document.createElement("div");
      ribbon.setAttribute("data-spotx-lab-bottom-ribbon", "true");
      ribbon.setAttribute("data-spotx-lab-keep-visible", "true");
      ribbon.style.cssText = [
        "display:flex",
        "align-items:center",
        "gap:12px",
        "min-width:0",
        "color:#fff",
        "font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif)",
      ].join(";");
      widget.appendChild(ribbon);
    }

    ribbon.style.display = "flex";
    ribbon.innerHTML = [
      trackImageMarkup(selected.imageUrl, selected.title, 48, selected.imageCandidates),
      '<div style="min-width:0;display:flex;flex-direction:column;gap:2px;">',
      '<a data-spotx-lab-bottom-title="true" style="color:#fff;font-size:14px;font-weight:600;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeText(selected.title || "Selected track") + '</a>',
      '<span data-spotx-lab-bottom-artist="true" style="color:#b3b3b3;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeText(selected.artists || "") + '</span>',
      '</div>',
      '<span style="width:14px;height:14px;border-radius:50%;background:#1ed760;color:#000;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:900;">✓</span>',
    ].join("");
  }

  function updateSeededActionCover(selected) {
    const cover = document.querySelector("[data-spotx-lab-action-cover]");
    if (!cover || !selected) return;
    const candidates = selected.imageCandidates && selected.imageCandidates.length
      ? selected.imageCandidates
      : getTrackImageCandidates(selected);
    const imageUrl = candidates[0] || selected.imageUrl || fallbackCoverDataUrl(selected.title || "Album art");
    cover.innerHTML = trackImageMarkup(imageUrl, selected.title || "Selected track", 48, candidates);
  }

  function sidePanelArtworkMarkup(selected) {
    const candidates = selected && selected.imageCandidates && selected.imageCandidates.length
      ? selected.imageCandidates
      : getTrackImageCandidates(selected || {});
    const imageUrl = candidates[0] || selected && selected.imageUrl || fallbackCoverDataUrl(selected && selected.title || "Album art");
    const safeLabel = escapeText(selected && selected.title || "Album art");
    return [
      '<div data-spotx-lab-side-artwork="true" style="width:100%;max-width:100%;aspect-ratio:1/1;border-radius:6px;overflow:hidden;background:#282828;box-sizing:border-box;flex:0 0 auto;">',
      '<img src="' + escapeText(imageUrl) + '" alt="' + safeLabel + '" data-spotx-lab-image-index="0" data-spotx-lab-image-candidates="' + escapeText(JSON.stringify(candidates.filter(Boolean))) + '" loading="eager" decoding="async" referrerpolicy="no-referrer" onerror="window.__spotxLabAdvanceImage&&window.__spotxLabAdvanceImage(this)" style="width:100%;height:100%;border-radius:6px;object-fit:cover;background:#282828;display:block;" />',
      '</div>',
    ].join("");
  }

  function isVisibleSeededPanelTarget(panel) {
    if (!panel || !panel.getBoundingClientRect) return false;
    const rect = panel.getBoundingClientRect();
    const style = getComputedStyle(panel);
    return rect.width > 160 && rect.height > 240 && style.display !== "none" && style.visibility !== "hidden";
  }

  function updateSeededSidePanel(selected, seededView) {
    const panel = document.querySelector("#Desktop_PanelContainer_Id, aside[aria-label='Now playing view']");
    if (!selected) return;
    let targetPanel = isVisibleSeededPanelTarget(panel) ? panel : null;
    let usingInlinePanel = false;
    if (!targetPanel && seededView) {
      targetPanel = seededView.querySelector("[data-spotx-lab-inline-side-panel]");
      if (targetPanel) {
        seededView.style.gridTemplateColumns = "minmax(0,1fr) minmax(320px,380px)";
        usingInlinePanel = true;
        targetPanel.style.cssText = [
          "display:flex",
          "flex-direction:column",
          "position:sticky",
          "top:0",
          "align-self:start",
          "width:100%",
          "height:calc(100vh - 152px)",
          "max-height:calc(100vh - 152px)",
          "min-width:0",
          "overflow:hidden",
          "box-sizing:border-box",
          "border-left:1px solid rgba(255,255,255,.08)",
          "background:#121212",
        ].join(";");
      }
    }
    if (!targetPanel || !selected) return;
    targetPanel.setAttribute("data-spotx-lab-now-playing-uri", selected.uri || "");
    setChildrenDisplay(targetPanel, "none");

    let content = targetPanel.querySelector("[data-spotx-lab-side-panel]");
    if (!content) {
      content = document.createElement("section");
      content.setAttribute("data-spotx-lab-side-panel", "true");
      content.setAttribute("data-spotx-lab-keep-visible", "true");
      targetPanel.appendChild(content);
    }

    content.style.cssText = [
      "display:flex",
      "flex-direction:column",
      "gap:18px",
      "position:relative",
      "width:100%",
      "min-width:0",
      "max-width:100%",
      "height:100%",
      "max-height:100%",
      "flex:1 1 auto",
      "overflow:auto",
      "box-sizing:border-box",
      "padding:20px 16px",
      "background:#121212",
      "color:#fff",
      "font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif)",
    ].join(";");
    const selectedPlaylist = selected && selected.studifyPlaylistKey ? studifyLibrary.playlistsByKey.get(selected.studifyPlaylistKey) : null;
    const activePlaylist = seededAudioState.activePlaybackPlaylistKey ? studifyLibrary.playlistsByKey.get(seededAudioState.activePlaybackPlaylistKey) : null;
    const panelTitle = seededAudioState.activePlaybackPlaylistName || activePlaylist && activePlaylist.name || selectedPlaylist && selectedPlaylist.name || selected.sourcePlaylist || fixturePlaylistName() || "Now playing";
    content.innerHTML = [
      '<div style="font-size:16px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;width:100%;">' + escapeText(panelTitle) + '</div>',
      sidePanelArtworkMarkup(selected),
      '<div style="display:grid;grid-template-columns:minmax(0,1fr) 46px;align-items:center;gap:12px;min-width:0;width:100%;">',
      '<div style="min-width:0;flex:1;">',
      '<div data-spotx-lab-side-title="true" style="font-size:22px;font-weight:800;line-height:1.15;margin-bottom:6px;overflow:hidden;text-overflow:ellipsis;">' + escapeText(selected.title || "Selected track") + '</div>',
      '<div style="color:#b3b3b3;font-size:14px;overflow:hidden;text-overflow:ellipsis;">' + escapeText(selected.artists || "") + '</div></div>',
      '<button type="button" data-spotx-lab-side-play="true" aria-label="' + (seededAudioState.isPlaying ? "Pause" : "Play") + '" data-spotx-lab-seeded-playing="' + (seededAudioState.isPlaying ? "true" : "false") + '" style="width:46px;height:46px;border-radius:50%;border:0;background:#1ed760;color:#000;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;">' + playPauseIconSvg(seededAudioState.isPlaying, 22) + '</button>',
      '</div>',
      '<div style="display:flex;align-items:center;gap:8px;color:#1ed760;font-size:14px;font-weight:700;width:100%;min-width:0;"><span style="width:16px;height:16px;border-radius:50%;background:#1ed760;color:#000;display:inline-flex;align-items:center;justify-content:center;font-size:11px;flex:0 0 16px;">✓</span><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Available in offline seed</span></div>',
      '<div style="width:100%;box-sizing:border-box;background:#1f1f1f;border-radius:8px;padding:14px;"><div style="font-size:13px;font-weight:700;margin-bottom:8px;">Track details</div>',
      '<div style="color:#b3b3b3;font-size:13px;line-height:1.5;">Album: ' + escapeText(selected.album || "Unknown") + '<br>Duration: ' + escapeText(selected.duration || "") + '</div></div>',
    ].join("");
  }

  function selectSeededPlaylistRow(row, source) {
    if (!row || !row.matches || !row.matches("[data-spotx-lab-seeded-row='true']")) return;
    const view = row.closest("[data-spotx-lab-seeded-playlist]");
    if (!view) return;
    invalidateSeededNextQueueTooltip();
    if (row.getAttribute("data-spotx-lab-available") === "false") {
      row.setAttribute("aria-disabled", "true");
      showSeededUnavailableMessage(row, source);
      return;
    }

    const rows = view.querySelectorAll("[data-spotx-lab-seeded-row='true']");
    rows.forEach(function resetSeededRow(item) {
      item.setAttribute("aria-selected", "false");
      item.removeAttribute("data-spotx-lab-selected");
      item.style.background = "";
      const indexNode = item.querySelector("[data-spotx-lab-row-index]");
      if (indexNode) indexNode.textContent = item.getAttribute("data-spotx-lab-seeded-index") || "";
      if (indexNode) indexNode.style.color = "#b3b3b3";
      const titleNode = item.querySelector("[data-spotx-lab-row-title]");
      if (titleNode) titleNode.style.color = "";
    });

    row.setAttribute("aria-selected", "true");
    row.setAttribute("data-spotx-lab-selected", "true");
    row.style.background = "rgba(255,255,255,.14)";
    const selectedIndex = row.querySelector("[data-spotx-lab-row-index]");
    if (selectedIndex) selectedIndex.innerHTML = '<span data-spotx-lab-playing-indicator="true"><span></span><span></span><span></span></span>';
    if (selectedIndex) selectedIndex.style.color = "#1ed760";
    const selectedTitle = row.querySelector("[data-spotx-lab-row-title]");
    if (selectedTitle) selectedTitle.style.color = "#1ed760";

    const selected = readSeededTrackFromRow(row, source) || {};

    window.__spotxLabSelectedSeededTrack = selected;
    document.documentElement.setAttribute("data-spotx-lab-selected-uri", selected.uri);
    document.documentElement.setAttribute("data-spotx-lab-selected-title", selected.title);

    const status = view.querySelector("[data-spotx-lab-selection-status]");
    if (status) {
      status.removeAttribute("data-spotx-lab-message-kind");
      status.style.color = "#b3b3b3";
      status.textContent = "";
    }

    updateSeededSidePanel(selected, view);
    updateSeededActionCover(selected);
    if (/click|keyboard|play|skip|adjacent|shuffle|control-button-playpause|audio-ended|repeat-track/i.test(source || "")) {
      updateSeededBottomRibbon(selected);
      playSeededAudio(row, selected, view);
    }

    pushUniqueReportList("seededSelections", selected, 80);
    try {
      window.dispatchEvent(new CustomEvent("spotx-lab-seeded-track-select", { detail: selected }));
    } catch (_) {}
  }

  function showSeededUnavailableMessage(row, source) {
    if (!row) return;
    const view = row.closest("[data-spotx-lab-seeded-playlist]");
    const title = row.getAttribute("data-spotx-lab-title") || "This song";
    const message = title + " is unavailable to play offline";
    const status = view && view.querySelector("[data-spotx-lab-selection-status]");
    if (status) {
      status.textContent = message;
      status.style.color = "#f15e6c";
      status.setAttribute("data-spotx-lab-message-kind", "unavailable");
    }
    row.setAttribute("data-spotx-lab-unavailable-pulse", "true");
    window.setTimeout(function clearUnavailablePulse() {
      row.removeAttribute("data-spotx-lab-unavailable-pulse");
      if (status && status.textContent === message) {
        status.textContent = "";
        status.style.color = "#b3b3b3";
        status.removeAttribute("data-spotx-lab-message-kind");
      }
    }, 2600);
    pushUniqueReportList("seededUnavailableAttempts", {
      time: Date.now(),
      source: source || "row",
      index: Number(row.getAttribute("data-spotx-lab-seeded-index") || 0),
      uri: row.getAttribute("data-uri") || "",
      title,
    }, 80);
  }

  function findSeededPlayableRow(rows, startIndex, direction) {
    if (!rows || rows.length === 0) return null;
    const step = direction < 0 ? -1 : 1;
    for (let offset = 0; offset < rows.length; offset += 1) {
      const index = (startIndex + (offset * step) + rows.length) % rows.length;
      const row = rows[index];
      if (row && row.getAttribute("data-spotx-lab-available") !== "false") return row;
    }
    return null;
  }

  function seededRowKey(row) {
    return row ? row.getAttribute("data-spotx-lab-track-key") || row.getAttribute("data-uri") || row.getAttribute("data-spotx-lab-seeded-index") || "" : "";
  }

  function getSeededPlayableRows(rows) {
    return (rows || []).filter(function keepPlayableRow(row) {
      return row && row.getAttribute("data-spotx-lab-available") !== "false";
    });
  }

  function getSeededRowByKey(rows, key) {
    return (rows || []).find(function findRow(row) {
      return seededRowKey(row) === key;
    }) || null;
  }

  function shuffledSeededKeys(rows, current) {
    const currentKey = seededRowKey(current);
    const keys = getSeededPlayableRows(rows)
      .map(seededRowKey)
      .filter(function keepKey(key) {
        return key && key !== currentKey;
      });
    for (let index = keys.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      const tmp = keys[index];
      keys[index] = keys[swapIndex];
      keys[swapIndex] = tmp;
    }
    return keys;
  }

  function ensureSeededShuffleBag(rows, current) {
    const currentKey = seededRowKey(current);
    seededAudioState.shuffleBag = (seededAudioState.shuffleBag || []).filter(function keepQueuedKey(key) {
      const row = getSeededRowByKey(rows, key);
      return row && row.getAttribute("data-spotx-lab-available") !== "false" && key !== currentKey;
    });
    if (seededAudioState.shuffleBag.length === 0) {
      seededAudioState.shuffleBag = shuffledSeededKeys(rows, current);
    }
    return seededAudioState.shuffleBag;
  }

  function peekSeededShuffleRow(rows, current) {
    const bag = ensureSeededShuffleBag(rows, current);
    return bag.length ? getSeededRowByKey(rows, bag[0]) : null;
  }

  function consumeSeededShuffleRow(rows, current) {
    const bag = ensureSeededShuffleBag(rows, current);
    while (bag.length) {
      const row = getSeededRowByKey(rows, bag.shift());
      if (row && row !== current && row.getAttribute("data-spotx-lab-available") !== "false") return row;
    }
    seededAudioState.shuffleBag = shuffledSeededKeys(rows, current);
    return seededAudioState.shuffleBag.length ? getSeededRowByKey(rows, seededAudioState.shuffleBag.shift()) : null;
  }

  function getLiveSeededRowImageCandidates(row) {
    const candidates = [];
    function addCandidate(value) {
      const text = String(value || "").trim();
      if (text && candidates.indexOf(text) === -1) candidates.push(text);
    }
    const img = row && row.querySelector && row.querySelector("[data-spotx-lab-row-artwork] img, img");
    if (img) {
      addCandidate(img.currentSrc);
      addCandidate(img.getAttribute("src"));
      readImageCandidatesAttr(img.getAttribute("data-spotx-lab-image-candidates") || "").forEach(addCandidate);
    }
    readImageCandidatesAttr(row && row.getAttribute && row.getAttribute("data-spotx-lab-image-candidates") || "").forEach(addCandidate);
    addCandidate(row && row.getAttribute && row.getAttribute("data-spotx-lab-image-url"));
    return candidates;
  }

  function readSeededTrackFromRow(row, source) {
    if (!row) return null;
    const imageCandidates = getLiveSeededRowImageCandidates(row);
    return {
      time: Date.now(),
      source: source || "row",
      index: Number(row.getAttribute("data-spotx-lab-seeded-index") || 0),
      studifyPlaylistKey: row.getAttribute("data-spotx-lab-playlist-key") || "",
      studifyTrackKey: row.getAttribute("data-spotx-lab-track-key") || "",
      uri: row.getAttribute("data-uri") || "",
      title: row.getAttribute("data-spotx-lab-title") || "",
      artists: row.getAttribute("data-spotx-lab-artists") || "",
      album: row.getAttribute("data-spotx-lab-album") || "",
      duration: row.getAttribute("data-spotx-lab-duration") || "",
      imageUrl: imageCandidates[0] || row.getAttribute("data-spotx-lab-image-url") || "",
      imageCandidates: imageCandidates,
      localDownloadUrl: row.getAttribute("data-spotx-lab-local-download-url") || "",
      localDownloadFile: row.getAttribute("data-spotx-lab-local-download-file") || "",
    };
  }

  function getNextSeededQueueRow() {
    const view = getSeededPlaybackQueueView();
    if (!view) return null;
    const rows = Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true']"));
    if (rows.length === 0) return null;
    const current = seededAudioState.row || view.querySelector("[data-spotx-lab-selected='true']");
    if (seededAudioState.shuffleEnabled) {
      return peekSeededShuffleRow(rows, current);
    }
    let index = current ? rows.indexOf(current) : -1;
    index = (index + 1 + rows.length) % rows.length;
    return findSeededPlayableRow(rows, index, 1);
  }

  function preferredTooltipImageCandidate(candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) return "";
    return candidates.find(function findCdnCandidate(candidate) {
      return /^https?:\/\//i.test(candidate);
    }) || candidates[0] || "";
  }

  function seededNextQueueTrackKey(track) {
    if (!track) return "";
    return [
      track.uri,
      track.localDownloadUrl,
      track.localDownloadFile,
      track.title,
      track.artists,
      track.album,
      track.duration,
    ].filter(Boolean).join("|");
  }

  function isSeededCustomNextQueueTooltip(node) {
    return Boolean(node && node.getAttribute && node.getAttribute("data-spotx-lab-next-queue-tooltip") === "custom");
  }

  function hideNativeNextQueueTooltips() {
    Array.from(document.querySelectorAll("[data-testid='hover-or-focus-tooltip'], [role='tooltip'], [data-testid='context-menu']"))
      .forEach(function hideNativeTooltip(node) {
        if (!node || isSeededCustomNextQueueTooltip(node)) return;
        const text = node.innerText || node.textContent || "";
        const isNextQueue = /Next in queue/i.test(text) ||
          node.getAttribute("data-spotx-lab-next-queue-native") === "hidden" ||
          node.getAttribute("data-spotx-lab-next-queue-tooltip") === "true";
        if (!isNextQueue) return;
        node.setAttribute("data-spotx-lab-next-queue-native", "hidden");
        node.style.display = "none";
        node.style.visibility = "hidden";
        node.style.opacity = "0";
        node.style.pointerEvents = "none";
      });
  }

  function ensureSeededNextQueueTooltipNode() {
    if (seededAudioState.nextQueueTooltipNode && document.body && document.body.contains(seededAudioState.nextQueueTooltipNode)) {
      return seededAudioState.nextQueueTooltipNode;
    }
    if (!document.body) return null;
    const node = document.createElement("div");
    node.setAttribute("role", "tooltip");
    node.setAttribute("data-spotx-lab-next-queue-tooltip", "custom");
    node.setAttribute("data-testid", "spotx-lab-next-queue-tooltip");
    node.style.cssText = [
      "position:fixed",
      "display:none",
      "z-index:2147483647",
      "pointer-events:none",
      "box-sizing:border-box",
      "min-width:260px",
      "max-width:min(360px,calc(100vw - 16px))",
      "padding:12px",
      "border-radius:8px",
      "background:#282828",
      "box-shadow:0 16px 32px rgba(0,0,0,.45)",
      "color:#fff",
      "font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif)",
      "line-height:1.25",
    ].join(";");
    document.body.appendChild(node);
    seededAudioState.nextQueueTooltipNode = node;
    return node;
  }

  function hideSeededNextQueueTooltip() {
    const node = seededAudioState.nextQueueTooltipNode;
    seededAudioState.nextQueueVisible = false;
    seededAudioState.nextQueueTooltipImageKey = "";
    if (!node) return;
    node.style.display = "none";
    node.style.visibility = "hidden";
    node.removeAttribute("data-spotx-lab-next-track-key");
  }

  function positionSeededNextQueueTooltip(node, target) {
    if (!node || !target || !target.getBoundingClientRect) return;
    const targetRect = target.getBoundingClientRect();
    const width = node.offsetWidth || 320;
    const height = node.offsetHeight || 88;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const maxTop = Math.max(8, window.innerHeight - height - 8);
    let left = targetRect.left + (targetRect.width / 2) - (width / 2);
    let top = targetRect.top - height - 12;
    if (top < 8) top = targetRect.bottom + 12;
    left = Math.min(maxLeft, Math.max(8, left));
    top = Math.min(maxTop, Math.max(8, top));
    node.style.left = Math.round(left) + "px";
    node.style.top = Math.round(top) + "px";
  }

  function preloadSeededNextQueueImage(imageUrl, token, epoch, callback) {
    if (!imageUrl || /^(data:|blob:|spotify:image:)/i.test(imageUrl)) {
      callback(imageUrl || "");
      return;
    }
    let resolved = false;
    function complete(resolvedUrl) {
      if (resolved) return;
      resolved = true;
      if (token !== seededAudioState.nextQueueHoverToken || epoch !== seededAudioState.nextQueueEpoch) return;
      callback(resolvedUrl || "");
    }
    const timeout = window.setTimeout(function finishTooltipImageTimeout() {
      complete(imageUrl);
    }, 250);
    const img = new Image();
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.onload = function onTooltipImageLoad() {
      window.clearTimeout(timeout);
      complete(imageUrl);
    };
    img.onerror = function onTooltipImageError() {
      window.clearTimeout(timeout);
      complete("");
    };
    img.src = imageUrl;
  }

  function renderSeededNextQueueTooltip(nextTrack, target, token, epoch) {
    if (!nextTrack || !target) {
      hideSeededNextQueueTooltip();
      return;
    }
    const trackKey = seededNextQueueTrackKey(nextTrack);
    const candidates = getTrackImageCandidates(nextTrack);
    const fallback = fallbackCoverDataUrl(nextTrack.title || "Album art");
    const preferredImageUrl = nextTrack.imageUrl || preferredTooltipImageCandidate(candidates) || fallback;

    preloadSeededNextQueueImage(preferredImageUrl, token, epoch, function commitSeededNextQueueTooltip(loadedImageUrl) {
      if (token !== seededAudioState.nextQueueHoverToken || epoch !== seededAudioState.nextQueueEpoch) return;
      if (!seededAudioState.nextQueueHoverActive || seededAudioState.nextQueueTarget !== target) return;
      if (!document.body || !document.body.contains(target)) {
        hideSeededNextQueueTooltip();
        return;
      }

      const node = ensureSeededNextQueueTooltipNode();
      if (!node) return;
      const imageUrl = loadedImageUrl || fallback;
      const imageCandidates = candidates.concat([fallback]).filter(Boolean);
      node.setAttribute("data-spotx-lab-next-track-key", trackKey);
      node.innerHTML = [
        '<div style="display:flex;align-items:center;gap:12px;min-width:0;">',
        trackImageMarkup(imageUrl, nextTrack.title, 56, imageCandidates),
        '<div style="min-width:0;display:flex;flex-direction:column;gap:4px;">',
        '<div style="color:#b3b3b3;font-size:12px;font-weight:700;letter-spacing:0;">Next in queue</div>',
        '<div data-spotx-lab-next-queue-title="true" style="color:#fff;font-size:14px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:250px;">' + escapeText(nextTrack.title || "Next seeded track") + '</div>',
        '<div data-spotx-lab-next-queue-artists="true" style="color:#b3b3b3;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:250px;">' + escapeText(nextTrack.artists || "") + '</div>',
        '</div>',
        '</div>',
      ].join("");
      node.style.display = "block";
      node.style.visibility = "hidden";
      positionSeededNextQueueTooltip(node, target);
      node.style.visibility = "visible";
      seededAudioState.nextQueueVisible = true;
      seededAudioState.nextQueueTooltipImageKey = trackKey;
      hideNativeNextQueueTooltips();
    });
  }

  function patchSeededNextQueueTooltip() {
    hideNativeNextQueueTooltips();
    const target = seededAudioState.nextQueueTarget;
    if (!seededAudioState.nextQueueHoverActive || !target || !document.body || !document.body.contains(target)) {
      hideSeededNextQueueTooltip();
      return;
    }
    const nextRow = getNextSeededQueueRow();
    const nextTrack = readSeededTrackFromRow(nextRow, "next-queue-tooltip");
    if (!nextTrack) {
      hideSeededNextQueueTooltip();
      return;
    }
    renderSeededNextQueueTooltip(nextTrack, target, seededAudioState.nextQueueHoverToken, seededAudioState.nextQueueEpoch);
  }

  function scheduleSeededNextQueueTooltipPatch(target) {
    if (seededAudioState.nextQueueHoverTimer) {
      window.clearTimeout(seededAudioState.nextQueueHoverTimer);
      seededAudioState.nextQueueHoverTimer = 0;
    }
    hideSeededNextQueueTooltip();
    hideNativeNextQueueTooltips();
    seededAudioState.nextQueueHoverToken += 1;
    seededAudioState.nextQueueHoverActive = false;
    seededAudioState.nextQueueTarget = target || null;
    const token = seededAudioState.nextQueueHoverToken;
    const epoch = seededAudioState.nextQueueEpoch;
    seededAudioState.nextQueueHoverTimer = window.setTimeout(function runDelayedNextQueuePatch() {
      seededAudioState.nextQueueHoverTimer = 0;
      if (token !== seededAudioState.nextQueueHoverToken || epoch !== seededAudioState.nextQueueEpoch) return;
      seededAudioState.nextQueueHoverActive = true;
      patchSeededNextQueueTooltip();
    }, 1000);
  }

  function cancelSeededNextQueueTooltipPatch(options) {
    if (options && options.bumpEpoch) seededAudioState.nextQueueEpoch += 1;
    seededAudioState.nextQueueHoverToken += 1;
    seededAudioState.nextQueueHoverActive = false;
    seededAudioState.nextQueueTarget = null;
    if (seededAudioState.nextQueueHoverTimer) {
      window.clearTimeout(seededAudioState.nextQueueHoverTimer);
      seededAudioState.nextQueueHoverTimer = 0;
    }
    hideSeededNextQueueTooltip();
    hideNativeNextQueueTooltips();
  }

  function invalidateSeededNextQueueTooltip() {
    cancelSeededNextQueueTooltipPatch({ bumpEpoch: true });
  }

  function rescheduleSeededNextQueueTooltipIfStillHovering(target) {
    if (!target) return;
    window.setTimeout(function restartNextQueueHoverAfterInteraction() {
      if (!target || !document.body || !document.body.contains(target)) return;
      const stillHovering = seededAudioState.nextQueuePointerInside ||
        document.activeElement === target ||
        (target.matches && target.matches(":hover"));
      if (!stillHovering) return;
      scheduleSeededNextQueueTooltipPatch(target);
    }, 0);
  }
  window.__spotxLabPatchSeededNextQueueTooltip = patchSeededNextQueueTooltip;

  function installSeededNextQueueTooltipPatch() {
    if (document.__spotxLabNextQueueTooltipPatchInstalled) return;
    document.__spotxLabNextQueueTooltipPatchInstalled = true;
    const nextButtonSelector = "[data-testid='control-button-skip-forward']";
    document.addEventListener("pointerover", function onNextButtonPointerOver(event) {
      const button = event.target && event.target.closest && event.target.closest(nextButtonSelector);
      if (button && (!event.relatedTarget || !button.contains(event.relatedTarget))) {
        seededAudioState.nextQueuePointerInside = true;
        scheduleSeededNextQueueTooltipPatch(button);
      }
    }, true);
    document.addEventListener("pointerout", function onNextButtonPointerOut(event) {
      const button = event.target && event.target.closest && event.target.closest(nextButtonSelector);
      if (button && (!event.relatedTarget || !button.contains(event.relatedTarget))) {
        seededAudioState.nextQueuePointerInside = false;
        cancelSeededNextQueueTooltipPatch();
      }
    }, true);
    document.addEventListener("focusin", function onNextButtonFocus(event) {
      const button = event.target && event.target.closest && event.target.closest(nextButtonSelector);
      if (button) scheduleSeededNextQueueTooltipPatch(button);
    }, true);
    document.addEventListener("focusout", function onNextButtonBlur(event) {
      const button = event.target && event.target.closest && event.target.closest(nextButtonSelector);
      if (button) cancelSeededNextQueueTooltipPatch();
    }, true);
    document.addEventListener("pointerdown", function onNextQueuePointerDown(event) {
      const target = event.target;
      if (!target || !target.closest) return;
      if (target.closest(nextButtonSelector)) {
        seededAudioState.nextQueuePointerInside = true;
        invalidateSeededNextQueueTooltip();
        return;
      }
      if (!target.closest("[data-spotx-lab-next-queue-tooltip='custom']")) cancelSeededNextQueueTooltipPatch();
    }, true);
    function cancelTooltipOnViewportMotion() {
      cancelSeededNextQueueTooltipPatch();
    }
    document.addEventListener("scroll", cancelTooltipOnViewportMotion, true);
    window.addEventListener("scroll", cancelTooltipOnViewportMotion, true);
    document.addEventListener("wheel", cancelTooltipOnViewportMotion, { capture: true, passive: true });
    document.addEventListener("touchmove", cancelTooltipOnViewportMotion, { capture: true, passive: true });
    window.addEventListener("resize", function repositionOrHideNextQueueTooltip() {
      if (seededAudioState.nextQueueVisible && seededAudioState.nextQueueTarget) {
        positionSeededNextQueueTooltip(seededAudioState.nextQueueTooltipNode, seededAudioState.nextQueueTarget);
      } else {
        cancelSeededNextQueueTooltipPatch();
      }
    });
    try {
      const observer = new MutationObserver(function observeNextQueueTooltip() {
        if (seededAudioState.tooltipPatchTimer) return;
        seededAudioState.tooltipPatchTimer = window.setTimeout(function hideObservedNativeTooltip() {
          seededAudioState.tooltipPatchTimer = 0;
          hideNativeNextQueueTooltips();
        }, 25);
      });
      observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
    } catch (_) {}
  }

  function isSeededSpaceKey(event) {
    if (!event) return false;
    return event.key === " " || event.key === "Space" || event.key === "Spacebar" || event.code === "Space" || event.keyCode === 32 || event.which === 32;
  }

  function getSeededEventElement(target) {
    if (!target) return null;
    if (target.nodeType === 1) return target;
    return target.parentElement || null;
  }

  function isSeededTextEntryTarget(target) {
    const element = getSeededEventElement(target);
    if (!element) return false;
    if (element.isContentEditable) return true;
    const editable = element.closest && element.closest("input, textarea, select, [contenteditable='true'], [role='textbox'], [role='searchbox'], [role='combobox']");
    if (!editable) return false;
    if (editable.isContentEditable) return true;
    const tag = String(editable.tagName || "").toLowerCase();
    if (tag === "textarea" || tag === "select") return true;
    if (tag === "input") {
      const inputType = String(editable.getAttribute("type") || "text").toLowerCase();
      return !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(inputType);
    }
    const role = editable.getAttribute && editable.getAttribute("role");
    return role === "textbox" || role === "searchbox" || role === "combobox";
  }

  function markSeededSpaceSuppressionWindow() {
    const now = Date.now();
    seededAudioState.suppressSpaceUntil = now + 1200;
    seededAudioState.suppressKeyboardClickUntil = now + 900;
    seededAudioState.suppressProgressKeyboardInputUntil = now + 1200;
  }

  function neutralizeSeededSpaceFocusTarget(target) {
    const element = getSeededEventElement(target);
    if (!element || isSeededTextEntryTarget(element)) return;
    const active = getSeededEventElement(document.activeElement);
    if (active && active !== document.body && active !== document.documentElement && !isSeededTextEntryTarget(active)) {
      try { active.blur(); } catch (_) {}
    }
    if (document.body && document.body.focus && document.activeElement !== document.body) {
      try {
        if (!document.body.hasAttribute("tabindex")) {
          document.body.setAttribute("tabindex", "-1");
          document.body.setAttribute("data-spotx-lab-body-focus-target", "true");
        }
        document.body.focus({ preventScroll: true });
      } catch (_) {}
    }
  }

  function shouldIgnoreSeededSpaceToggle(event) {
    console.log("penis5");
    if (!event) return true;
    if (!isSeededSpaceKey(event)) return true;
    if (event.ctrlKey || event.metaKey || event.altKey) return true;
    return isSeededTextEntryTarget(event.target);
  }

  function stopSeededSpaceEvent(event) {
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
  }

  function hasSeededPlaybackSurface() {
    return Boolean(seededAudioState.track || document.querySelector("[data-spotx-lab-seeded-playlist]"));
  }

  function suppressSeededKeyboardClick(event) {
    if (!event || Date.now() > seededAudioState.suppressKeyboardClickUntil) return false;
    if (!hasSeededPlaybackSurface()) return false;
    if (isSeededTextEntryTarget(event.target)) return false;
    stopSeededSpaceEvent(event);
    return true;
  }

  function logDiag(msg) {
    (window.__studifyDiagnosticLogs || (window.__studifyDiagnosticLogs = [])).push(msg);
    try { console.log(msg); } catch(e) {}
  }

  function toggleSeededAudioFromSpace() {
    console.log("penis6");
    const now = Date.now();
    if (now - seededAudioState.lastSpaceToggleAt < 25) return;
    seededAudioState.lastSpaceToggleAt = now;
    logDiag("[Studify:offlineFixture] Space keydown intercepted - initiating seeded audio toggle");
    const playPauseButton =
      document.querySelector("[data-testid='control-button-playpause']") ||
      document.querySelector("[data-spotx-lab-side-play]") ||
      document.querySelector("[data-spotx-lab-seeded-play]");
    if (playPauseButton) {
      logDiag("[Studify:offlineFixture] Dispatching synthetic pointerdown to play/pause button");
      const PointerEventCtor = window.PointerEvent || window.MouseEvent;
      const proxyEvent = new PointerEventCtor("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerId: 501,
        pointerType: "keyboard",
      });
      playPauseButton.dispatchEvent(proxyEvent);
      return;
    }
    logDiag("[Studify:offlineFixture] Toggling seeded audio directly (no button found)");
    toggleSeededAudio();
  }

  function installSeededKeyboardShortcuts() {
    console.log("penis");
    if (document.__spotxLabKeyboardShortcutsInstalled) return;
    document.__spotxLabKeyboardShortcutsInstalled = true;
    const onSeededGlobalKeydown = function onSeededGlobalKeydown(event) {
      if (shouldIgnoreSeededSpaceToggle(event)) return;
      if (!hasSeededPlaybackSurface()) return;
      stopSeededSpaceEvent(event);
      markSeededSpaceSuppressionWindow();
      neutralizeSeededSpaceFocusTarget(event.target);
      if (seededAudioState.spaceKeyActive || event.repeat) return;
      seededAudioState.spaceKeyActive = true;
      toggleSeededAudioFromSpace();
    };
    const onSeededGlobalSpaceSuppress = function onSeededGlobalSpaceSuppress(event) {
      if (shouldIgnoreSeededSpaceToggle(event)) return;
      if (event.type === "keyup" && !seededAudioState.spaceKeyActive && hasSeededPlaybackSurface()) {
        stopSeededSpaceEvent(event);
        markSeededSpaceSuppressionWindow();
        seededAudioState.suppressSpaceUntil = Date.now() + 150;
        toggleSeededAudioFromSpace();
        return;
      }
      if (Date.now() > seededAudioState.suppressSpaceUntil && !seededAudioState.spaceKeyActive) return;
      stopSeededSpaceEvent(event);
      seededAudioState.suppressKeyboardClickUntil = Date.now() + 900;
      seededAudioState.suppressProgressKeyboardInputUntil = Date.now() + 900;
      if (event.type === "keyup") {
        seededAudioState.spaceKeyActive = false;
        seededAudioState.suppressSpaceUntil = Date.now() + 150;
      }
    };
    const onSeededGlobalBeforeInput = function onSeededGlobalBeforeInput(event) {
      if (!event || !hasSeededPlaybackSurface()) return;
      if (isSeededTextEntryTarget(event.target)) return;
      const data = typeof event.data === "string" ? event.data : "";
      const inputType = String(event.inputType || "");
      if ((inputType === "insertText" || inputType === "insertReplacementText" || event.type === "textInput") && data.indexOf(" ") !== -1) {
        stopSeededSpaceEvent(event);
        seededAudioState.suppressProgressKeyboardInputUntil = Date.now() + 900;
      }
    };
    const onSeededKeyboardClickSuppress = function onSeededKeyboardClickSuppress(event) {
      suppressSeededKeyboardClick(event);
    };
    function addSeededSpaceListenerSet(target) {
      if (!target) return;
      [true, false].forEach(function addSeededSpacePhase(capture) {
        const options = { capture: capture, passive: false };
        target.addEventListener("keydown", onSeededGlobalKeydown, options);
        target.addEventListener("keypress", onSeededGlobalSpaceSuppress, options);
        target.addEventListener("keyup", onSeededGlobalSpaceSuppress, options);
        target.addEventListener("beforeinput", onSeededGlobalBeforeInput, options);
        target.addEventListener("textInput", onSeededGlobalBeforeInput, options);
        target.addEventListener("click", onSeededKeyboardClickSuppress, options);
      });
    }
    [window, document, document.documentElement, document.body].forEach(addSeededSpaceListenerSet);
  }

  function installSeededPlayerControlHandlers() {
    if (document.__spotxLabSeededPlayerControlsInstalled) return;
    document.__spotxLabSeededPlayerControlsInstalled = true;

    function getSeededPlayerControlKey(control) {
      if (!control) return "";
      const testid = control.getAttribute("data-testid") || "";
      if (testid === "control-button-playpause" || control.getAttribute("data-spotx-lab-side-play") === "true") return "playpause";
      if (testid === "control-button-skip-forward") return "skip-forward";
      if (testid === "control-button-skip-back") return "skip-back";
      if (/shuffle/i.test(control.getAttribute("aria-label") || "") || control.getAttribute("data-spotx-lab-shuffle-button") === "true" || control.getAttribute("data-spotx-lab-seeded-shuffle") === "true") return "shuffle";
      if (testid === "control-button-repeat" || /repeat/i.test(control.getAttribute("aria-label") || "") || control.getAttribute("data-spotx-lab-repeat-button") === "true") return "repeat";
      return "";
    }

    function handleSeededPlayerControl(event, sourceEventType) {
      const target = event.target;
      const control = target && target.closest && target.closest("[data-testid='control-button-skip-forward'], [data-testid='control-button-skip-back'], [data-testid='control-button-playpause'], [data-testid='control-button-repeat'], [data-spotx-lab-seeded-shuffle], [data-spotx-lab-side-play], button");
      if (!control) return;

      const activeView = getSeededPlaybackQueueView();
      if (!activeView && !seededAudioState.track) return;

      const controlKey = getSeededPlayerControlKey(control);
      if (!controlKey) return;

      normalizeSeededNativeControl(control);
      normalizeSeededNativeControls();

      if (sourceEventType === "click" && Date.now() - seededAudioState.lastPlayerControlPointerAt < 650 && seededAudioState.lastPlayerControlKey === controlKey) {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();

      if (sourceEventType === "pointerdown") {
        seededAudioState.lastPlayerControlPointerAt = Date.now();
        seededAudioState.lastPlayerControlKey = controlKey;
        seededAudioState.suppressPlayerControlClickUntil = Date.now() + 650;
      } else if (sourceEventType === "click" && Date.now() < seededAudioState.suppressPlayerControlClickUntil) {
        return;
      }

      if (controlKey === "playpause") {
        toggleSeededAudio();
      } else if (controlKey === "skip-forward") {
        playAdjacentSeededTrack(1, "control-button-skip-forward");
        rescheduleSeededNextQueueTooltipIfStillHovering(control);
      } else if (controlKey === "skip-back") {
        playAdjacentSeededTrack(-1, "control-button-skip-back");
      } else if (controlKey === "shuffle") {
        toggleSeededShuffle();
      } else if (controlKey === "repeat") {
        toggleSeededRepeat();
      }
    }

    document.addEventListener("pointerdown", function onSeededPlayerControlPointerDown(event) {
      handleSeededPlayerControl(event, "pointerdown");
    }, true);
    document.addEventListener("click", function onSeededPlayerControlClick(event) {
      handleSeededPlayerControl(event, "click");
    }, true);
    normalizeSeededNativeControls();
    window.setInterval(normalizeSeededNativeControls, 1000);
    try {
      let normalizeQueued = false;
      function queueSeededNativeControlNormalize() {
        if (normalizeQueued) return;
        normalizeQueued = true;
        window.requestAnimationFrame(function runSeededNativeControlNormalize() {
          normalizeQueued = false;
          normalizeSeededNativeControls();
        });
      }
      const observer = new MutationObserver(function observeSeededPlayerControls() {
        queueSeededNativeControlNormalize();
      });
      observer.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["disabled", "aria-disabled", "data-disabled"],
      });
    } catch (_) {}
  }

  function setSeededPlaylistSearchExpanded(view, expanded) {
    if (!view) return;
    const search = view.querySelector("[data-spotx-lab-playlist-search]");
    const input = view.querySelector("[data-spotx-lab-playlist-search-input]");
    const openButton = view.querySelector("[data-spotx-lab-playlist-search-open]");
    const clearButton = view.querySelector("[data-spotx-lab-playlist-search-clear]");
    const leadingIcon = view.querySelector("[data-spotx-lab-playlist-search-leading]");
    if (!search || !input || !openButton || !clearButton) return;
    const isExpanded = Boolean(expanded);
    search.setAttribute("data-spotx-lab-search-expanded", isExpanded ? "true" : "false");
    search.style.width = isExpanded ? "min(220px,32vw)" : "40px";
    search.style.flex = isExpanded ? "0 1 220px" : "0 0 40px";
    search.style.background = isExpanded ? "#242424" : "transparent";
    search.style.borderRadius = isExpanded ? "4px" : "20px";
    input.setAttribute("aria-hidden", isExpanded ? "false" : "true");
    input.tabIndex = isExpanded ? 0 : -1;
    input.style.visibility = isExpanded ? "visible" : "hidden";
    input.style.opacity = isExpanded ? "1" : "0";
    input.style.pointerEvents = isExpanded ? "auto" : "none";
    openButton.setAttribute("aria-hidden", isExpanded ? "true" : "false");
    openButton.tabIndex = isExpanded ? -1 : 0;
    openButton.style.opacity = isExpanded ? "0" : "1";
    openButton.style.zIndex = isExpanded ? "-1" : "1";
    clearButton.style.opacity = isExpanded ? "1" : "0";
    clearButton.style.visibility = isExpanded ? "visible" : "hidden";
    clearButton.style.pointerEvents = isExpanded ? "auto" : "none";
    clearButton.tabIndex = isExpanded ? 0 : -1;
    if (leadingIcon) leadingIcon.style.opacity = isExpanded ? "1" : "0";
    if (isExpanded) {
      window.setTimeout(function focusSeededPlaylistSearchInput() {
        try { input.focus(); } catch (_) {}
      }, 0);
    }
  }

  function getSeededPlaylistSearchText(view) {
    const input = view && view.querySelector("[data-spotx-lab-playlist-search-input]");
    return normalize(input && input.value || "");
  }

  function rowMatchesSeededPlaylistSearch(row, query) {
    if (!query) return true;
    const haystack = normalize([
      row.getAttribute("data-spotx-lab-title") || "",
      row.getAttribute("data-spotx-lab-artists") || "",
      row.getAttribute("data-spotx-lab-album") || "",
    ].join(" "));
    return haystack.indexOf(query) !== -1;
  }

  function applySeededPlaylistSearch(view) {
    if (!view) return;
    const query = getSeededPlaylistSearchText(view);
    const rows = Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true']"));
    let visibleCount = 0;
    rows.forEach(function filterSeededSearchRow(row) {
      const matches = rowMatchesSeededPlaylistSearch(row, query);
      row.style.display = matches ? "grid" : "none";
      row.setAttribute("data-spotx-lab-search-hidden", matches ? "false" : "true");
      if (matches) visibleCount += 1;
    });
    const empty = view.querySelector("[data-spotx-lab-search-empty]");
    if (empty) {
      empty.style.display = query && visibleCount === 0 ? "block" : "none";
      empty.textContent = query ? 'No results found for "' + query + '"' : "";
    }
    view.setAttribute("data-spotx-lab-search-query", query);
    view.setAttribute("data-spotx-lab-search-visible-count", String(visibleCount));
  }

  function clearSeededPlaylistSearch(view, collapse) {
    const input = view && view.querySelector("[data-spotx-lab-playlist-search-input]");
    if (input) input.value = "";
    applySeededPlaylistSearch(view);
    if (collapse) setSeededPlaylistSearchExpanded(view, false);
  }

  function installSeededPlaylistInteractions(view) {
    if (!view || view.__spotxLabSeededInteractionsInstalled) return;
    view.__spotxLabSeededInteractionsInstalled = true;
    installSeededNextQueueTooltipPatch();
    installSeededKeyboardShortcuts();
    installSeededPlayerControlHandlers();
    updateSeededShuffleButtons();
    updateSeededRepeatButtons();
    setSeededPlaylistSearchExpanded(view, false);
    applySeededPlaylistSearch(view);

    view.addEventListener("click", function onSeededPlaylistClick(event) {
      const row = event.target && event.target.closest && event.target.closest("[data-spotx-lab-seeded-row='true']");
      if (row) {
        primeSeededAudioGesture("playlist-row-click");
        selectSeededPlaylistRow(row, "click");
        return;
      }

      const playButton = event.target && event.target.closest && event.target.closest("[data-spotx-lab-seeded-play], [data-spotx-lab-action-cover]");
      if (playButton) {
        event.preventDefault();
        event.stopPropagation();
        if (seededAudioState.track && viewMatchesActivePlayback(view)) {
          primeSeededAudioGesture("seeded-play-button-toggle");
          toggleSeededAudio();
          return;
        }
        const firstRow = findSeededPlayableRow(Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true']")), 0, 1);
        if (firstRow) {
          primeSeededAudioGesture("seeded-play-button");
          selectSeededPlaylistRow(firstRow, "play-button");
        }
      }

      const shuffleButton = event.target && event.target.closest && event.target.closest("[data-spotx-lab-seeded-shuffle]");
      if (shuffleButton) {
        event.preventDefault();
        event.stopPropagation();
        toggleSeededShuffle();
        return;
      }

      const searchOpen = event.target && event.target.closest && event.target.closest("[data-spotx-lab-playlist-search-open]");
      if (searchOpen) {
        event.preventDefault();
        event.stopPropagation();
        setSeededPlaylistSearchExpanded(view, true);
        return;
      }

      const searchClear = event.target && event.target.closest && event.target.closest("[data-spotx-lab-playlist-search-clear]");
      if (searchClear) {
        event.preventDefault();
        event.stopPropagation();
        const input = view.querySelector("[data-spotx-lab-playlist-search-input]");
        clearSeededPlaylistSearch(view, !(input && input.value));
      }
    });

    const searchInput = view.querySelector("[data-spotx-lab-playlist-search-input]");
    if (searchInput) {
      searchInput.addEventListener("input", function onSeededPlaylistSearchInput() {
        applySeededPlaylistSearch(view);
      });
      searchInput.addEventListener("focus", function onSeededPlaylistSearchFocus() {
        setSeededPlaylistSearchExpanded(view, true);
      });
      searchInput.addEventListener("keydown", function onSeededPlaylistSearchKeydown(event) {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (searchInput.value) clearSeededPlaylistSearch(view, false);
        else setSeededPlaylistSearchExpanded(view, false);
      });
      searchInput.addEventListener("blur", function onSeededPlaylistSearchBlur() {
        window.setTimeout(function collapseEmptySeededPlaylistSearch() {
          if (!searchInput.value && document.activeElement !== searchInput) setSeededPlaylistSearchExpanded(view, false);
        }, 120);
      });
    }

    view.addEventListener("keydown", function onSeededPlaylistKeydown(event) {
      if (event.key !== "Enter" && event.key !== " ") return;
      const row = event.target && event.target.closest && event.target.closest("[data-spotx-lab-seeded-row='true']");
      if (!row) return;
      event.preventDefault();
      primeSeededAudioGesture("playlist-row-keyboard");
      selectSeededPlaylistRow(row, "keyboard");
    });

  }

  function renderSeededPlaylistFallbackView() {
    if (!renderSeededPlaylistFallback || !patchTracks || !document.body) return;
    installStudifyModeToggle();
    if (!isStudifyRuntimeOfflineMode()) {
      cleanupStudifyOfflineUiForOnlineMode();
      seededAudioState.lastRenderedOfflineRoute = "runtime-online";
      return;
    }
    installOfflineFallbackNavigation();

    const bodyText = document.body.innerText || "";
    const isOfflinePlaceholder = bodyText.indexOf("You're offline") !== -1;
    const selection = currentOfflinePlaylistSelection();
    const renderKey = playlistSelectionKey(selection);
    if (!selection) {
      if (!isOfflinePlaceholder && document.querySelector("[data-testid='tracklist-row']")) return;
      if (seededAudioState.lastRenderedOfflineRoute === "offline-home" && document.querySelector("[data-spotx-lab-offline-home]")) return;
      removeSpotxOfflineFallbackViews();
      const homeView = document.createElement("section");
      homeView.setAttribute("data-spotx-lab-offline-home", "true");
      homeView.setAttribute("aria-label", "Offline");
      homeView.style.cssText = [
        "min-height:100%",
        "display:flex",
        "align-items:center",
        "justify-content:center",
        "background:#121212",
        "color:#fff",
        "font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif)",
        "padding:48px",
        "text-align:center",
      ].join(";");
      homeView.innerHTML = [
        '<div style="max-width:620px;">',
        '<div style="font-size:13px;font-weight:800;color:#1ed760;text-transform:uppercase;letter-spacing:.08em;margin-bottom:18px;">Studify Lab</div>',
        '<h1 style="font-size:72px;line-height:.95;margin:0 0 18px;font-weight:900;letter-spacing:0;">OFFLINE</h1>',
        '<div style="font-size:18px;line-height:1.45;color:#b3b3b3;">Choose a playlist from Your Library. Seeded playlists show downloaded songs as playable; everything else stays unavailable offline.</div>',
        '</div>',
      ].join("");
      const homeHost = getSeededPlaylistHost();
      if (!homeHost) return;
      homeHost.setAttribute("data-spotx-lab-seeded-playlist-host", "true");
      if (typeof homeHost.replaceChildren === "function") homeHost.replaceChildren(homeView);
      else homeHost.appendChild(homeView);
      seededAudioState.lastRenderedOfflineRoute = "offline-home";
      return;
    }

    const playlist = getStudifyPlaylistForSelection(selection);
    const seededMatch = Boolean(playlist);
    if (seededAudioState.lastRenderedOfflineRoute === renderKey && document.querySelector("[data-spotx-lab-seeded-playlist]")) return;
    captureNativePlaylistRows(selection);
    removeSpotxOfflineFallbackViews();

    const playlistName = playlist && playlist.name || selection.name || fixturePlaylistName();
    const playlistTracks = tracksForPlaylistSelection(selection, seededMatch);
    const displayedTracks = playlistTracks;
    const playlistPlayable = displayedTracks.some(isFixtureTrackAvailable);
    const durationText = playlistTracks.length
      ? (playlistTracks.length === 1 ? "1 cached song" : playlistTracks.length + " cached songs")
      : "not downloaded";
    const emptyRows = playlistTracks.length === 0
      ? [
          '<div data-spotx-lab-empty-playlist="true" style="padding:38px 22px 56px;color:#b3b3b3;font-size:15px;line-height:1.45;max-width:680px;overflow-wrap:anywhere;">',
          '<div style="font-weight:700;color:#fff;margin-bottom:6px;">No cached song metadata for this playlist</div>',
          '<div>This playlist has not been seeded into the offline lab yet, so the lab will not reuse another playlist&apos;s songs.</div>',
          '</div>',
        ].join("")
      : "";
    const rows = displayedTracks
      .map(function mapTrack(track, index) {
        const artists = readNameList(track.artists || track.artist).join(", ");
        const title = track.title || track.name || "Untitled";
        const imageCandidates = getTrackImageCandidates(track);
        const imageUrl = imageCandidates[0] || "";
        const isAvailable = isFixtureTrackAvailable(track);
        const availabilityText = isAvailable ? "OK" : "Unavailable";
        const rowColor = isAvailable ? "#fff" : "#727272";
        const statusColor = isAvailable ? "#1ed760" : "#727272";
        return [
          '<div data-testid="tracklist-row" role="row" tabindex="0" aria-selected="false" aria-disabled="' + (isAvailable ? "false" : "true") + '" data-spotx-lab-seeded-row="true" data-spotx-lab-available="' + (isAvailable ? "true" : "false") + '" data-spotx-lab-seeded-index="' + (index + 1) + '" data-uri="' + escapeText(track.uri || "") + '"',
          ' data-spotx-lab-playlist-key="' + escapeText(track.studifyPlaylistKey || playlist && playlist.key || "") + '" data-spotx-lab-track-key="' + escapeText(track.studifyTrackKey || legacyTrackKey(track)) + '" data-spotx-lab-title="' + escapeText(title) + '" data-spotx-lab-artists="' + escapeText(artists) + '" data-spotx-lab-album="' + escapeText(track.album || "") + '" data-spotx-lab-duration="' + escapeText(track.duration || "") + '" data-spotx-lab-image-url="' + escapeText(imageUrl) + '" data-spotx-lab-image-candidates="' + escapeText(JSON.stringify(imageCandidates)) + '" data-spotx-lab-local-download-url="' + escapeText(track.localDownloadUrl || "") + '" data-spotx-lab-local-download-file="' + escapeText(track.localDownloadFile || "") + '"',
          ' style="display:grid;grid-template-columns:42px 40px minmax(220px,1.4fr) minmax(180px,1fr) 112px;align-items:center;gap:18px;min-height:56px;padding:0 22px;border-radius:4px;color:' + rowColor + ';cursor:' + (isAvailable ? "pointer" : "not-allowed") + ';opacity:' + (isAvailable ? "1" : ".58") + ';outline:none;">',
          '<div data-spotx-lab-row-index="true" style="color:#b3b3b3;text-align:right;">' + (index + 1) + '</div>',
          '<div data-spotx-lab-row-artwork="true">' + trackImageMarkup(imageUrl, title, 40, imageCandidates) + '</div>',
          '<div style="min-width:0;"><div data-spotx-lab-row-title="true" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;">' + escapeText(title) + '</div>',
          '<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#b3b3b3;font-size:13px;">' + escapeText(artists) + '</div></div>',
          '<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#b3b3b3;">' + escapeText(track.album || "") + '</div>',
          '<div style="display:flex;justify-content:flex-end;gap:16px;color:#b3b3b3;"><span style="color:' + statusColor + ';">' + availabilityText + '</span><span>' + escapeText(track.duration || "") + '</span></div>',
          "</div>",
        ].join("");
      })
      .join("");

    const actionTrack = playlistTracks.find(isFixtureTrackAvailable) || playlistTracks[0] || {};
    const actionTitle = actionTrack.title || actionTrack.name || playlistName;
    const actionImageCandidates = getTrackImageCandidates(actionTrack);
    const actionImageUrl = actionImageCandidates[0] || fallbackCoverDataUrl(actionTitle);
    const view = document.createElement("section");
    view.setAttribute("data-spotx-lab-seeded-playlist", "true");
    view.setAttribute("aria-label", playlistName);
    view.setAttribute("data-spotx-lab-playlist-uri", playlist && playlist.uri || selection.uri || "");
    view.setAttribute("data-spotx-lab-playlist-key", playlist && playlist.key || playlistSelectionKey(selection));
    view.style.cssText = [
      "position:relative",
      "display:grid",
      "grid-template-columns:minmax(0,1fr)",
      "gap:8px",
      "width:100%",
      "min-height:100%",
      "overflow:visible",
      "background:#121212",
      "color:#fff",
      "font-family:var(--font-family,SpotifyMixUI,CircularSp,Arial,sans-serif)",
    ].join(";");
    view.innerHTML = [
      '<div data-spotx-lab-main-panel="true" style="min-width:0;background:linear-gradient(180deg,#8f334b 0%,#8f334b 64px,transparent 64px);">',
      '<div style="margin-top:64px;min-height:288px;background:linear-gradient(180deg,#8f334b 0%,#581125 100%);display:flex;align-items:flex-end;padding:64px 32px 32px;">',
      '<div style="width:152px;height:152px;background:#282828;display:flex;align-items:center;justify-content:center;color:#b3b3b3;font-size:52px;font-weight:700;margin-right:24px;">#</div>',
      '<div style="min-width:0;flex:1;"><div style="font-size:13px;font-weight:700;margin-bottom:10px;">Playlist</div>',
      '<h1 style="font-size:clamp(44px,4.8vw,64px);line-height:1;margin:0 0 18px;font-weight:900;letter-spacing:0;overflow-wrap:anywhere;">' + escapeText(playlistName) + '</h1>',
      '<div style="font-size:14px;color:#ddd;">' + (seededMatch ? "Offline library - " : "Offline - ") + escapeText(durationText) + '</div></div></div>',
      '<div style="padding:22px 32px 40px;background:linear-gradient(180deg,rgba(88,17,37,.38),#121212 150px);">',
      '<div data-spotx-lab-controls="true" style="display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:20px;margin-bottom:24px;">',
      '<div style="display:flex;align-items:center;gap:24px;min-width:0;"><button type="button" data-spotx-lab-seeded-play="true" aria-label="' + (playlistPlayable ? "Play seeded playlist" : "Playlist unavailable offline") + '" ' + (playlistPlayable ? "" : "disabled ") + 'style="width:72px;height:72px;border-radius:50%;border:0;background:' + (playlistPlayable ? "#1ed760" : "#535353") + ';color:#000;cursor:' + (playlistPlayable ? "pointer" : "not-allowed") + ';display:inline-flex;align-items:center;justify-content:center;padding:0;box-shadow:0 8px 24px rgba(0,0,0,.28);opacity:' + (playlistPlayable ? "1" : ".55") + ';">' + '<svg data-spotx-lab-play-icon="true" data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" style="width:34px;height:34px;display:block;fill:currentColor;"><path d="m7.05 3.606 13.49 7.788a.7.7 0 0 1 0 1.212L7.05 20.394A.7.7 0 0 1 6 19.788V4.212a.7.7 0 0 1 1.05-.606"></path></svg></button><button type="button" data-spotx-lab-action-cover="true" aria-label="Current seeded track artwork" style="width:56px;height:56px;border-radius:9px;border:3px solid #b3b3b3;background:#282828;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;overflow:hidden;">' + trackImageMarkup(actionImageUrl, actionTitle, 48, actionImageCandidates) + '</button><button type="button" data-spotx-lab-seeded-shuffle="true" role="checkbox" aria-checked="false" aria-label="Enable Shuffle for ' + escapeText(playlistName) + '" ' + (playlistPlayable ? "" : "disabled ") + 'style="position:relative;width:56px;height:56px;border:0;background:transparent;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;cursor:' + (playlistPlayable ? "pointer" : "not-allowed") + ';padding:0;opacity:' + (playlistPlayable ? "1" : ".45") + ';">' + '<span aria-hidden="true" style="display:inline-flex;align-items:center;justify-content:center;">' + shuffleIconSvg(32) + '</span><span data-spotx-lab-shuffle-dot="true" style="position:absolute;left:50%;bottom:4px;width:5px;height:5px;border-radius:50%;background:#1ed760;transform:translateX(-50%);display:none;"></span></button><button type="button" aria-label="More options for ' + escapeText(playlistName) + '" style="width:48px;height:48px;border:0;background:transparent;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;">' + moreIconSvg() + '</button><span data-spotx-lab-selection-status="true" style="color:#b3b3b3;font-size:13px;min-width:1px;max-width:520px;white-space:normal;overflow-wrap:anywhere;">' + (playlistPlayable ? "" : "This playlist has no playable local downloads.") + '</span></div>',
      '<div style="display:flex;align-items:center;justify-content:flex-end;gap:18px;color:#b3b3b3;min-width:0;">',
      '<div data-spotx-lab-playlist-search="true" data-spotx-lab-search-expanded="false" role="search" style="position:relative;width:40px;height:32px;display:flex;align-items:center;justify-content:flex-start;background:transparent;border-radius:20px;overflow:hidden;transition:width .16s ease,background-color .16s ease;flex:0 0 40px;min-width:40px;">',
      '<input data-spotx-lab-playlist-search-input="true" role="searchbox" type="text" maxlength="80" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Search in playlist" aria-label="Search in playlist" aria-hidden="true" tabindex="-1" style="width:100%;height:32px;border:0;background:transparent;color:#fff;outline:none;padding:0 34px 0 34px;font-size:14px;line-height:32px;visibility:hidden;opacity:0;pointer-events:none;box-sizing:border-box;font-family:inherit;" />',
      '<button type="button" data-spotx-lab-playlist-search-open="true" aria-label="Search in playlist" style="position:absolute;left:0;top:0;width:40px;height:32px;border:0;background:transparent;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;opacity:1;z-index:1;">' + searchIconSvg() + '</button>',
      '<span aria-hidden="true" data-spotx-lab-playlist-search-leading="true" style="position:absolute;left:8px;top:50%;transform:translateY(-50%);width:16px;height:16px;color:#b3b3b3;display:flex;align-items:center;justify-content:center;pointer-events:none;opacity:0;">' + searchIconSvg() + '</span>',
      '<button type="button" data-spotx-lab-playlist-search-clear="true" aria-label="Clear playlist search" tabindex="-1" style="position:absolute;right:4px;top:0;width:32px;height:32px;border:0;background:transparent;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;visibility:hidden;opacity:0;pointer-events:none;">' + closeIconSvg(16) + '</button>',
      '</div>',
      '<button type="button" aria-label="Sort by custom order" style="border:0;background:transparent;color:#b3b3b3;font-size:18px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;white-space:nowrap;flex:0 0 auto;">Custom order</button><button type="button" aria-label="Change view" style="width:40px;height:40px;border:0;background:transparent;color:#b3b3b3;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;flex:0 0 40px;">' + listIconSvg() + '</button></div>',
      '</div>',
      '<div style="display:grid;grid-template-columns:42px 40px minmax(220px,1.4fr) minmax(180px,1fr) 92px;gap:18px;padding:0 22px 10px;border-bottom:1px solid rgba(255,255,255,.12);color:#b3b3b3;font-size:13px;">',
      '<div style="text-align:right;">#</div><div></div><div>Title</div><div>Album</div><div style="text-align:right;">Duration</div></div>',
      '<div style="padding-top:6px;">' + (rows || emptyRows) + '<div data-spotx-lab-search-empty="true" style="display:none;padding:34px 22px;color:#b3b3b3;font-size:15px;"></div></div></div>',
      '</div>',
      '<aside data-spotx-lab-inline-side-panel="true" aria-label="Now playing view" style="display:none;min-width:0;border-left:1px solid rgba(255,255,255,.08);background:#121212;"></aside>',
    ].join("");

    const host = getSeededPlaylistHost();
    if (!host) return;
    host.setAttribute("data-spotx-lab-seeded-playlist-host", "true");
    if (typeof host.replaceChildren === "function") {
      host.replaceChildren(view);
    } else {
      host.appendChild(view);
    }
    patchSeededViewportHeaderChrome(host);
    window.setTimeout(function refreshSeededHeaderChrome() {
      patchSeededViewportHeaderChrome(host);
    }, 80);
    seededAudioState.lastRenderedOfflineRoute = renderKey;
    scheduleSeededUiSync();
    if (seededMatch) {
      installSeededPlaylistInteractions(view);
      if (seededAudioState.track) {
        const activeTrackKey = seededTrackCacheKey(seededAudioState.track);
        const activeRow = Array.from(view.querySelectorAll("[data-spotx-lab-seeded-row='true']")).find(function findActiveRenderedRow(row) {
          return row.getAttribute("data-uri") === seededAudioState.track.uri ||
            row.getAttribute("data-spotx-lab-local-download-url") === seededAudioState.track.localDownloadUrl ||
            seededRowKey(row) === activeTrackKey ||
            normalize(row.getAttribute("data-spotx-lab-title")) === normalize(seededAudioState.track.title);
        });
        if (activeRow) {
          seededAudioState.view = view;
          seededAudioState.row = activeRow;
          selectSeededPlaylistRow(activeRow, "restore-view");
          updateSeededRowPlaybackVisual(activeRow, seededAudioState.isPlaying);
        }
      }
    }
  }
  window.__spotxLabRenderSeededPlaylistFallbackView = renderSeededPlaylistFallbackView;

  function scheduleScanDom() {
    if (scanScheduled) return;
    scanScheduled = true;
    const runScheduledScan = function runScheduledScan() {
      scanScheduled = false;
      scanDom();
    };
    if (window.requestIdleCallback) {
      window.requestIdleCallback(runScheduledScan, { timeout: 1000 });
    } else if (window.requestAnimationFrame) {
      window.requestAnimationFrame(runScheduledScan);
    } else {
      window.setTimeout(runScheduledScan, 250);
    }
  }

  if (shouldInstallNativeOfflineHooks) installNativeDownloadHooks();
  window.setTimeout(installStudifyModeToggle, 0);
  window.setTimeout(installStudifyModeToggle, 500);
  window.setInterval(installStudifyModeToggle, 2000);
  if (shouldInstallNativeOfflineHooks) {
    window.setInterval(scanDom, deepElementPatch ? 3000 : 6000);
    window.setInterval(installNativeDownloadHooks, 5000);
    const observer = new MutationObserver(scheduleScanDom);
    window.setTimeout(function startObserver() {
      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
        scheduleScanDom();
      }
    }, 500);
  }

  console.info("[SpotX Lab] Offline fixture hook enabled", {
    forceOffline,
    showMarkers,
    probe,
    deepElementPatch,
    patchNetworkData,
    renderSeededPlaylistFallback,
    tracks,
  });
  console.info("[SpotX Lab] Inspect native patch report with window.__spotxOfflineFixtureReport");
})();
