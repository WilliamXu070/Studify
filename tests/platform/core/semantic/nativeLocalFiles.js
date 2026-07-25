(function installStudifySemanticNativeLocalFiles(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.nativeLocalFiles) return;

  const pass = (value, expected) => ({ pass: Boolean(value), expected });
  const DEFAULT_DESKTOP_ROOT = "C:\\Users\\William\\Desktop\\Spotify";
  const DEFAULT_PREPARATION_COMMAND = "powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\Import-StudifyDesktopLibrary.ps1 -Profile default -LocalMediaRoot \"C:\\Users\\William\\Desktop\\Spotify\"";

  function currentRoute() {
    try {
      const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
      return String(history && history.location && (history.location.pathname || history.location.href) || global.location && global.location.href || "");
    }
    catch (_) {
      return String(global.location && global.location.href || "");
    }
  }

  function runtimeConfig() {
    return global.__studifyEmbeddedFixture && global.__studifyEmbeddedFixture.studifyRuntimeConfig ||
      global.__studifyRuntimeConfig || global.StudifyRuntimeConfig || {};
  }

  function preparationCommand() {
    const config = runtimeConfig();
    const profile = String(config.profile || config.profileName || "default");
    const root = String(config.localMediaRoot || config.desktopMediaRoot || DEFAULT_DESKTOP_ROOT);
    if (profile === "default" && root.toLowerCase() === DEFAULT_DESKTOP_ROOT.toLowerCase()) {
      return DEFAULT_PREPARATION_COMMAND;
    }
    return `powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\Import-StudifyDesktopLibrary.ps1 -Profile ${profile} -LocalMediaRoot "${root}"`;
  }

  function canonicalTrackUri(value) {
    const match = String(value || "").match(/(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})/i);
    return match ? `spotify:track:${match[1]}` : "";
  }

  function canonicalPlaylistUri(value) {
    const raw = String(value || "");
    if (/spotify:collection:tracks/i.test(raw) || /\/collection\/tracks(?:[/?#]|$)/i.test(raw)) return "spotify:collection:tracks";
    const match = raw.match(/(?:spotify:playlist:|\/playlist\/)([A-Za-z0-9]{22})/i);
    return match ? `spotify:playlist:${match[1]}` : "";
  }

  function normalizedPath(value) {
    let decoded = String(value || "").trim();
    try {
      if (/^file:/i.test(decoded)) decoded = decodeURIComponent(decoded.replace(/^file:\/\/\/?/i, ""));
      else decoded = decodeURIComponent(decoded);
    }
    catch (_) {}
    return decoded.replace(/\//g, "\\").replace(/^\\+([A-Za-z]:\\)/, "$1").replace(/\\+/g, "\\").replace(/\\$/, "").toLowerCase();
  }

  function joinPath(root, relative) {
    const right = String(relative || "");
    if (/^[A-Za-z]:[\\/]/.test(right) || /^file:/i.test(right)) return right;
    return String(root || "").replace(/[\\/]+$/, "") + "\\" + right.replace(/^[\\/]+/, "");
  }

  function songArtists(song) {
    const values = song && (song.authors || song.artists || song.artistList) || [];
    return (Array.isArray(values) ? values : [values]).map((artist) =>
      typeof artist === "string" ? artist : String(artist && artist.name || "")
    ).filter(Boolean);
  }

  function songAlbum(song) {
    return typeof (song && song.album) === "string"
      ? String(song.album)
      : String(song && song.album && song.album.name || "");
  }

  function songDurationMs(song) {
    const value = Number(song && (song.lengthMs || song.durationMs) ||
      song && song.music && (song.music.durationMs || song.music.duration) || 0);
    return Number.isFinite(value) ? value : 0;
  }

  function songArtworkIdentity(song) {
    const image = song && song.image || {};
    const candidates = [
      typeof image === "string" ? image : "",
      image.local,
      image.remote,
      image.url,
      Array.isArray(image.candidates) ? image.candidates[0] : ""
    ];
    return String(candidates.find(Boolean) || "");
  }

  function declaredRoot(music) {
    const config = runtimeConfig();
    const declared = music && music.localRoot;
    if (typeof declared === "string" && /^[A-Za-z]:[\\/]/.test(declared)) return declared;
    if (declared && typeof declared === "object") {
      const path = declared.path || declared.absolutePath || declared.root;
      if (path) return String(path);
    }
    return String(config.localMediaRoot || config.desktopMediaRoot || DEFAULT_DESKTOP_ROOT);
  }

  function expectedSongRecord(song, sourceUri, mapping) {
    const music = song && song.music || {};
    const root = declaredRoot(music);
    const local = String(music.local || "");
    const expectedPath = joinPath(root, local);
    const durationMs = songDurationMs(song);
    const mappingPath = String(mapping && (mapping.normalizedPath || mapping.path) || "");
    const localUri = String(mapping && mapping.localUri || "");
    const expectedRoot = String(runtimeConfig().localMediaRoot || runtimeConfig().desktopMediaRoot || DEFAULT_DESKTOP_ROOT);
    const isReal = String(music.status || "").toLowerCase() === "audio" &&
      Boolean(local) &&
      normalizedPath(root) === normalizedPath(expectedRoot) &&
      !/studify-test-v3|fixture|sample/i.test(local) &&
      durationMs > 15000 &&
      Math.abs(durationMs - 12000) > 2000 &&
      normalizedPath(mappingPath) === normalizedPath(expectedPath) &&
      /^spotify:local(?::|$)/.test(localUri);
    return {
      sourceUri,
      localUri,
      localPath: expectedPath,
      localRoot: root,
      title: String(song && (song.name || song.title) || ""),
      artists: songArtists(song),
      album: songAlbum(song),
      artworkIdentity: songArtworkIdentity(song),
      durationMs,
      isReal
    };
  }

  function acceptancePlan() {
    return global.__studifyNativeLocalFilesAcceptancePlan || null;
  }

  function nativePlayerSourceUri(state, plan) {
    const prepared = plan || acceptancePlan();
    const tracks = prepared && Array.isArray(prepared.tracks) ? prepared.tracks : [];
    const playerItemUri = String(state && state.studifyLocalFilesPlayerItemUri || "");
    const exactLocalMatch = tracks.find((track) => String(track && track.localUri || "") === playerItemUri);
    if (exactLocalMatch) return canonicalTrackUri(exactLocalMatch.sourceUri);

    const playerTitle = modules.shared.normalize(state && state.studifyLocalFilesPlayerItemTitle);
    if (playerTitle) {
      const titleMatches = tracks.filter((track) => modules.shared.normalize(track && track.title) === playerTitle);
      if (titleMatches.length === 1) return canonicalTrackUri(titleMatches[0].sourceUri);
    }

    return canonicalTrackUri(state && state.studifyLocalFilesActiveSourceTrackUri);
  }

  function nativePlayerLocalUri(state, plan) {
    const playerItemUri = String(state && state.studifyLocalFilesPlayerItemUri || "");
    if (/^spotify:local(?::|$)/.test(playerItemUri)) return playerItemUri;
    const prepared = plan || acceptancePlan();
    const sourceUri = nativePlayerSourceUri(state, prepared);
    const track = prepared && Array.isArray(prepared.tracks)
      ? prepared.tracks.find((candidate) => canonicalTrackUri(candidate && candidate.sourceUri) === sourceUri)
      : null;
    return String(track && track.localUri || state && state.studifyLocalFilesActiveLocalUri || "");
  }

  function offlineOverlapCase() {
    return global.__studifyOfflineOverlapCase || null;
  }

  function playlistIdentityFromPayload(payload, side) {
    const prefix = side === "target" ? "target" : "source";
    return {
      uri: canonicalPlaylistUri(payload[`${prefix}PlaylistUri`] || payload[`${prefix}Uri`] || ""),
      name: String(payload[`${prefix}PlaylistName`] || payload[`${prefix}Playlist`] || "")
    };
  }

  function expectedTrack(payload) {
    const plan = acceptancePlan();
    const index = Number(payload && payload.trackIndex || 0);
    return plan && Array.isArray(plan.tracks) ? plan.tracks[index] || null : null;
  }

  function textMatches(left, right) {
    const a = modules.shared.normalize(left);
    const b = modules.shared.normalize(right);
    return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
  }

  function artistsMatch(expected, playerArtists, visibleArtist) {
    const wanted = (expected || []).map(modules.shared.normalize).filter(Boolean);
    const actual = (playerArtists || []).map(modules.shared.normalize).filter(Boolean);
    const visible = modules.shared.normalize(visibleArtist);
    return wanted.length > 0 && wanted.every((artist) =>
      actual.some((candidate) => textMatches(candidate, artist)) || visible.includes(artist)
    );
  }

  function artworkIdentityMatches(expected, playerArtwork, bottomArtwork) {
    if (!expected) return false;
    const normalizeArtwork = (value) => {
      let text = String(value || "").split(/[?#]/)[0];
      try { text = decodeURIComponent(text); } catch (_) {}
      return text.replace(/\\/g, "/").toLowerCase();
    };
    const wanted = normalizeArtwork(expected);
    const basename = wanted.split("/").pop();
    return [playerArtwork, bottomArtwork].some((candidate) => {
      const actual = normalizeArtwork(candidate);
      return Boolean(actual && (actual === wanted || actual.includes(wanted) || wanted.includes(actual) || (basename && actual.includes(basename))));
    });
  }

  function durationMatches(expectedMs, actualMs) {
    return Number(expectedMs) > 0 && Number(actualMs) > 0 && Math.abs(Number(expectedMs) - Number(actualMs)) <= 2000;
  }

  function exactTrackMatches(expected, state) {
    if (!expected) return false;
    const mapped = (state.studifyLocalFilesValidatedMappings || []).find((mapping) =>
      canonicalTrackUri(mapping && mapping.sourceUri) === expected.sourceUri
    );
    const visibleBottomText = state.spotifyNativeBottomTitle ||
      state.spotifyNativeNowPlayingText ||
      state.spotifyNativeBottomText;
    const visibleArtistText = state.spotifyNativeBottomArtist ||
      state.spotifyNativeBottomText;
    const durationMs = Number(state.studifyLocalFilesPlayerItemDurationMs || 0) > 0
      ? Number(state.studifyLocalFilesPlayerItemDurationMs)
      : Number(state.studifyLocalFilesActiveDurationMs || mapped && mapped.durationMs || 0);
    const canonicalArtwork = state.studifyLocalFilesActiveArtworkIdentity ||
      mapped && mapped.artworkIdentity ||
      "";
    const canonicalArtworkUrl = state.studifyLocalFilesActiveArtworkUrl || "";
    return state.studifyLocalFilesActiveSourceTrackUri === expected.sourceUri &&
      state.studifyLocalFilesActiveLocalUri === expected.localUri &&
      normalizedPath(mapped && mapped.normalizedPath) === normalizedPath(expected.localPath) &&
      textMatches(state.studifyLocalFilesPlayerItemTitle, expected.title) &&
      textMatches(visibleBottomText, expected.title) &&
      artistsMatch(expected.artists, state.studifyLocalFilesPlayerItemArtists, visibleArtistText) &&
      (!expected.album || textMatches(state.studifyLocalFilesPlayerItemAlbum, expected.album)) &&
      durationMatches(expected.durationMs, durationMs) &&
      artworkIdentityMatches(expected.artworkIdentity, canonicalArtworkUrl, canonicalArtwork) &&
      Boolean(state.spotifyNativeBottomArtworkSrc) &&
      state.spotifyNativeBottomArtworkNaturalWidth > 0 &&
      state.spotifyNativeBottomArtworkNaturalHeight > 0;
  }

  function nativeBottomControl(shared, control) {
    const bottom = global.document.querySelector("[data-testid='now-playing-bar'],.Root__now-playing-bar,footer");
    if (!bottom) return [];
    const selectors = {
      playPause: ["[data-testid='control-button-playpause']", "[data-testid='play-pause-button']"],
      next: ["[data-testid='control-button-skip-forward']", "button[aria-label='Next']"],
      previous: ["[data-testid='control-button-skip-back']", "button[aria-label='Previous']"],
      shuffle: ["[data-testid='control-button-shuffle']", "button[aria-label*='shuffle' i]"],
      repeat: ["[data-testid='control-button-repeat']", "button[aria-label*='repeat' i]"]
    };
    return shared.queryVisible(selectors[control] || [], bottom).filter((node) =>
      !node.closest("[data-testid='tracklist-row'],[role='row'][aria-rowindex],.main-actionBar-ActionBarRow")
    );
  }

  function transportSnapshot(state) {
    return {
      route: String(state.currentRoute || currentRoute()),
      playerItemUri: String(state.studifyLocalFilesPlayerItemUri || ""),
      activeLocalUri: String(state.studifyLocalFilesActiveLocalUri || ""),
      playRequestCount: Number(state.studifyLocalFilesPlayRequestCount || 0),
      pauseRequestCount: Number(state.studifyLocalFilesPauseRequestCount || 0),
      resumeRequestCount: Number(state.studifyLocalFilesResumeRequestCount || 0),
      duplicateSuppressionCount: Number(state.studifyLocalFilesDuplicateSuppressionCount || 0),
      connectActiveOwner: String(state.studifyConnectActiveOwner || ""),
      connectIsolationConfirmed: state.studifyConnectIsolationConfirmed === true,
      connectLocalPlaybackId: String(state.studifyConnectLocalPlaybackId || ""),
      connectLocalSessionId: String(state.studifyConnectLocalSessionId || ""),
      connectTransferCount: Number(state.studifyConnectTransferCount || 0),
      connectTransportCount: Number(state.studifyConnectTransportCount || 0)
    };
  }

  function baselineDelta(state, key) {
    const baseline = global.__studifyNativeLocalFilesPlaybackBaseline || {};
    return Number(state[key] || 0) - Number(baseline[key] || 0);
  }

  function expectedDelta(payload, name, fallback) {
    return Number(Object.prototype.hasOwnProperty.call(payload, name) ? payload[name] : fallback);
  }

  function routeStable(state) {
    const baseline = global.__studifyNativeLocalFilesPlaybackBaseline || {};
    return Boolean(baseline.route) && String(state.currentRoute || "") === String(baseline.route);
  }

  function playlistPrimaryButtons(shared) {
    const main = global.document.querySelector("[data-testid='playlist-page'],[data-testid='main-view-container'],main,[role='main']");
    if (!main || !main.querySelectorAll) return [];
    const candidates = Array.from(main.querySelectorAll([
      ".main-playButton-PlayButton > button[data-encore-id='buttonPrimary'][data-is-icon-only='true']",
      ".main-actionBar-ActionBarRow button[data-encore-id='buttonPrimary'][data-is-icon-only='true']"
    ].join(",")));
    return candidates.filter((button, index) => {
      if (candidates.indexOf(button) !== index || !shared.visible(button)) return false;
      if (button.closest("[data-testid='tracklist-row'],[role='row'][aria-rowindex],footer,nav,[data-testid='now-playing-bar']")) return false;
      if (!button.closest(".main-playButton-PlayButton,.main-actionBar-ActionBarRow")) return false;
      return /\b(play|pause)\b/i.test(String(button.getAttribute("aria-label") || button.getAttribute("title") || ""));
    });
  }

  function localPlaybackIdentity(state) {
    return /^spotify:local(?::|$)/.test(state.studifyLocalFilesPlayerItemUri) &&
      state.studifyLocalFilesContextUri === "spotify:internal:local-files" &&
      Boolean(state.studifyLocalFilesActiveSourceTrackUri);
  }

  function nativePlaybackVisiblyActive(state) {
    return state.studifyLocalFilesPlayerIsPlaying === true ||
      state.isPlaying === true ||
      /\bpause\b/i.test(String(state.spotifyPlayPauseAria || ""));
  }

  function nestedValue(value, path) {
    let current = value;
    for (const key of path) {
      if (!current || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, key)) return undefined;
      current = current[key];
    }
    return current;
  }

  function hasTrueFlag(mapping, paths) {
    return paths.some((path) => nestedValue(mapping, path) === true);
  }

  function validatedMappingPlayable(mapping) {
    return Boolean(mapping) &&
      hasTrueFlag(mapping, [["publicIsPlayable"], ["publicPlayable"], ["isPlayable"], ["public", "isPlayable"]]) &&
      hasTrueFlag(mapping, [["rawPlayable"], ["rawMetadataPlayable"], ["metadataPlayable"], ["raw", "metadataPlayable"], ["raw", "metadata", "playable"]]) &&
      hasTrueFlag(mapping, [["rawPlayableLocalTrack"], ["playableLocalTrack"], ["raw", "playableLocalTrack"]]) &&
      hasTrueFlag(mapping, [["rawLocallyPlayable"], ["locallyPlayable"], ["raw", "locallyPlayable"]]);
  }

  function successfulPlaybackPresentation(state) {
    return !String(state.studifyLocalFilesPlayerAvailabilityRestriction || "").trim() &&
      Boolean(String(state.studifyLocalFilesPresentationAppliedAt || "").trim());
  }

  function mountedPreparedOverlapRow(sourceTrackUri) {
    return global.document.querySelector(
      `[data-studify-native-local-row='true'][data-studify-native-local-playable='true'][data-studify-native-local-source-uri='${sourceTrackUri}']`
    );
  }

  function playlistScrollHost() {
    const child = global.document.querySelector(".main-view-container__scroll-node-child");
    const candidates = [
      child && child.parentElement,
      global.document.querySelector("[data-overlayscrollbars-viewport]"),
      global.document.querySelector("main"),
      global.document.querySelector("#main-view")
    ].filter(Boolean);
    Array.from(global.document.querySelectorAll("*")).some((node) => {
      if (candidates.length >= 30) return true;
      if (node && typeof node.scrollTop === "number" && node.scrollHeight > node.clientHeight + 120) {
        candidates.push(node);
      }
      return false;
    });
    return candidates.find((node) =>
      node && typeof node.scrollTop === "number" && node.scrollHeight > node.clientHeight + 80
    ) || global.document.scrollingElement || global.document.documentElement;
  }

  async function ensurePreparedOverlapRowMounted(prepared, side, timeoutMs) {
    let row = mountedPreparedOverlapRow(prepared.sharedTrackUri);
    if (row) return row;
    const host = playlistScrollHost();
    if (!host || typeof host.scrollTop !== "number") return null;
    const trackCount = Number(prepared[`${side}TrackCount`] || 0);
    const position = Number(prepared[`${side}SharedPosition`] || 0);
    const maxScroll = Math.max(0, Number(host.scrollHeight || 0) - Number(host.clientHeight || 0));
    const estimated = trackCount > 1 && position > 0
      ? maxScroll * Math.max(0, Math.min(1, (position - 1) / (trackCount - 1)))
      : 0;
    const viewport = Math.max(240, Number(host.clientHeight || 600) * 0.82);
    const candidates = [estimated];
    for (let distance = 1; distance <= 4; distance += 1) {
      candidates.push(estimated - viewport * distance, estimated + viewport * distance);
    }
    for (let top = 0; top <= maxScroll; top += viewport) candidates.push(top);
    candidates.push(maxScroll);
    const startedAt = Date.now();
    const visited = new Set();
    for (const candidate of candidates) {
      if (Date.now() - startedAt >= timeoutMs) break;
      const top = Math.max(0, Math.min(maxScroll, Math.round(candidate)));
      if (visited.has(top)) continue;
      visited.add(top);
      host.scrollTop = top;
      try { host.dispatchEvent(new Event("scroll", { bubbles: true })); } catch (_) {}
      await new Promise((resolve) => global.setTimeout(resolve, 160));
      row = mountedPreparedOverlapRow(prepared.sharedTrackUri);
      if (row) return row;
    }
    return null;
  }

  async function waitForPreparedPlaylistAdapter(context, expectedPlaylistUri, timeoutMs) {
    const expected = canonicalPlaylistUri(expectedPlaylistUri);
    const adapter = global.__studifyNativeLocalFiles;
    let state = context.probe();
    if (state.studifyLocalFilesCurrentPlaylistUri === expected) return state;
    if (adapter && typeof adapter.refresh === "function") {
      try {
        await adapter.refresh({ timeoutMs: Math.min(2000, Math.max(250, Number(timeoutMs || 4000))) });
      }
      catch (_) {}
      state = context.probe();
      if (state.studifyLocalFilesCurrentPlaylistUri === expected) return state;
    }
    const startedAt = Date.now();
    while (Date.now() - startedAt < Number(timeoutMs || 4000)) {
      await new Promise((resolve) => global.setTimeout(resolve, 100));
      state = context.probe();
      if (state.studifyLocalFilesCurrentPlaylistUri === expected) return state;
    }
    return state;
  }

  function transportDeltasMatch(payload, state, defaults) {
    return baselineDelta(state, "studifyLocalFilesPlayRequestCount") === expectedDelta(payload, "expectedPlayDelta", defaults.play) &&
      baselineDelta(state, "studifyLocalFilesPauseRequestCount") === expectedDelta(payload, "expectedPauseDelta", defaults.pause) &&
      baselineDelta(state, "studifyLocalFilesResumeRequestCount") === expectedDelta(payload, "expectedResumeDelta", defaults.resume) &&
      baselineDelta(state, "studifyLocalFilesDuplicateSuppressionCount") === expectedDelta(payload, "expectedDedupDelta", defaults.dedup);
  }

  const actions = {
    resetOfflineRowPerformance(payload, context) {
      const adapter = global.__studifyNativeLocalFiles;
      if (!adapter || typeof adapter.resetPerformanceMetrics !== "function") {
        return {
          success: false,
          action: "resetOfflineRowPerformance",
          reason: "native-local-files-performance-api-unavailable",
          probe: context.probe()
        };
      }
      if (payload.clearSamples === true) global.__studifyOfflineRowPerformanceSamples = [];
      const performance = adapter.resetPerformanceMetrics();
      return {
        success: true,
        action: "resetOfflineRowPerformance",
        label: String(payload.label || "offline-row-performance"),
        performance,
        probe: context.probe()
      };
    },

    captureOfflineRowPerformanceSample(payload, context) {
      const state = context.probe();
      const performance = Object.assign({}, state.studifyLocalFilesPerformance || {});
      const classificationLatencyMs = performance.classificationP95Ms == null
        ? Number(performance.classificationLatencyMs)
        : Number(performance.classificationP95Ms);
      const signalTiming = Object.assign({}, state.studifyOfflineSignalTiming || {});
      const sample = {
        label: String(payload.label || "offline-row-performance"),
        capturedAt: new Date().toISOString(),
        route: String(state.currentRoute || ""),
        playlistUri: String(state.studifyLocalFilesCurrentPlaylistUri || ""),
        nativeRowCount: Number(state.studifyNativeLocalVisibleRowCount || 0),
        enhancedRowCount: Number(state.studifyNativeEnhancedRowCount || 0),
        playableRowCount: Number(state.studifyNativeLocalPlayableRowCount || 0),
        unavailableRowCount: Number(state.studifyNativeLocalUnavailableRowCount || 0),
        mappingSource: String(state.studifyLocalFilesMappingSource || ""),
        mappingGeneration: Number(state.studifyLocalFilesMappingGeneration || 0),
        classificationLatencyMs,
        signalTiming,
        performance,
        replacementSurfaceCount: Number(state.studifyOwnedReplacementSurfaceCount || 0)
      };
      const samples = global.__studifyOfflineRowPerformanceSamples ||
        (global.__studifyOfflineRowPerformanceSamples = []);
      samples.push(sample);
      return {
        success: Number.isFinite(classificationLatencyMs) &&
          sample.enhancedRowCount > 0 &&
          sample.replacementSurfaceCount === 0,
        action: "captureOfflineRowPerformanceSample",
        reason: sample.enhancedRowCount > 0 ? "" : "offline-native-rows-not-classified",
        sample,
        probe: state
      };
    },

    summarizeOfflineRowPerformance(payload, context) {
      const samples = (global.__studifyOfflineRowPerformanceSamples || []).slice();
      const latencies = samples.map((sample) => Number(sample.classificationLatencyMs))
        .filter(Number.isFinite)
        .sort((left, right) => left - right);
      const percentile = (fraction) => {
        if (!latencies.length) return null;
        return latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * fraction) - 1)];
      };
      const summary = {
        sampleCount: samples.length,
        medianClassificationLatencyMs: percentile(0.5),
        p95ClassificationLatencyMs: percentile(0.95),
        maximumClassificationLatencyMs: latencies.length ? latencies[latencies.length - 1] : null,
        warmSampleCount: samples.filter((sample) => sample.mappingSource === "warm").length,
        samples
      };
      return {
        success: samples.length > 0 && Number(summary.p95ClassificationLatencyMs) <= Number(payload.maximumP95Ms || 150),
        action: "summarizeOfflineRowPerformance",
        reason: samples.length ? "" : "offline-row-performance-samples-missing",
        summary,
        probe: context.probe()
      };
    },

    selectPreparedOfflineOverlapCase(payload, context) {
      const state = context.probe();
      const cache = context.shared.readCache();
      const adapter = global.__studifyNativeLocalFiles;
      const source = playlistIdentityFromPayload(payload, "source");
      const target = playlistIdentityFromPayload(payload, "target");
      const sharedTrackUri = canonicalTrackUri(payload.sharedTrackUri);
      const requireSourceFullyDownloaded = payload.requireSourceFullyDownloaded !== false;
      if (!cache || Number(cache.schemaVersion) !== 3 || !adapter || typeof adapter.getPlaylistState !== "function") {
        return {
          success: false,
          action: "selectPreparedOfflineOverlapCase",
          reason: !cache ? "schema-v3-cache-unavailable" : "native-local-files-adapter-unavailable",
          preparationCommand: preparationCommand(),
          probe: state
        };
      }
      const sourceSchema = cache.playlists && cache.playlists[source.uri];
      const targetSchema = cache.playlists && cache.playlists[target.uri];
      const sourceState = adapter.getPlaylistState(source.uri);
      const targetState = adapter.getPlaylistState(target.uri);
      const mappings = new Map((state.studifyLocalFilesValidatedMappings || []).map((mapping) => [
        canonicalTrackUri(mapping && mapping.sourceUri),
        mapping
      ]));
      const sharedSong = cache.songs && cache.songs[sharedTrackUri];
      const shared = expectedSongRecord(sharedSong, sharedTrackUri, mappings.get(sharedTrackUri));
      const sourceTracks = sourceState && sourceState.tracks || [];
      const targetTracks = targetState && targetState.tracks || [];
      const sourceQueueSourceUris = sourceTracks.filter((track) => track.playable).map((track) => canonicalTrackUri(track.sourceUri));
      const targetQueueSourceUris = targetTracks.filter((track) => track.playable).map((track) => canonicalTrackUri(track.sourceUri));
      const sourceShared = sourceTracks.find((track) => canonicalTrackUri(track.sourceUri) === sharedTrackUri && track.playable);
      const targetShared = targetTracks.find((track) => canonicalTrackUri(track.sourceUri) === sharedTrackUri && track.playable);
      const sourceSharedIndex = sourceTracks.findIndex((track) => canonicalTrackUri(track.sourceUri) === sharedTrackUri);
      const targetSharedIndex = targetTracks.findIndex((track) => canonicalTrackUri(track.sourceUri) === sharedTrackUri);
      let predecessor = null;
      for (let index = targetSharedIndex - 1; index >= 0; index -= 1) {
        if (targetTracks[index].playable) {
          predecessor = targetTracks[index];
          break;
        }
      }
      const sourceSchemaUris = sourceSchema && Array.isArray(sourceSchema.tracks)
        ? sourceSchema.tracks.map((entry) => canonicalTrackUri(entry && (entry.uri || entry.songKey) || entry)).filter(Boolean)
        : [];
      const sourceFullyDownloaded = sourceSchemaUris.length >= 2 &&
        sourceSchemaUris.every((uri) => sourceQueueSourceUris.includes(uri));
      const valid = Boolean(
        source.uri && target.uri && sharedTrackUri &&
        sourceSchema && targetSchema &&
        (!requireSourceFullyDownloaded || sourceFullyDownloaded) &&
        sourceQueueSourceUris.length >= 1 &&
        sourceShared && targetShared && predecessor &&
        shared.isReal &&
        sourceShared.localUri === targetShared.localUri &&
        normalizedPath(sourceShared.path) === normalizedPath(targetShared.path)
      );
      if (!valid) {
        return {
          success: false,
          action: "selectPreparedOfflineOverlapCase",
          reason: !sourceSchema || !targetSchema ? "overlap-playlist-schema-unavailable" :
            requireSourceFullyDownloaded && !sourceFullyDownloaded ? "source-playlist-not-fully-downloaded" :
              !sourceQueueSourceUris.length ? "source-playlist-has-no-real-downloads" :
              !sourceShared || !targetShared ? "shared-track-not-playable-in-both-playlists" :
                !predecessor ? "target-downloaded-predecessor-unavailable" :
                  !shared.isReal ? "shared-track-is-not-real-desktop-media" :
                    "shared-local-files-mapping-mismatch",
          source,
          target,
          sharedTrackUri,
          preparationCommand: preparationCommand(),
          probe: state
        };
      }
      global.__studifyOfflineOverlapCase = {
        schemaVersion: 1,
        selectedAt: new Date().toISOString(),
        source,
        target,
        shared,
        sharedTrackUri,
        sharedLocalUri: sourceShared.localUri,
        sharedPath: sourceShared.path,
        sourceQueueSourceUris,
        targetQueueSourceUris,
        sourceFullyDownloaded,
        requireSourceFullyDownloaded,
        sourceQueueFingerprint: source.uri + "|" + sourceQueueSourceUris.join("|"),
        targetQueueFingerprint: target.uri + "|" + targetQueueSourceUris.join("|"),
        sourceTrackCount: sourceTracks.length,
        targetTrackCount: targetTracks.length,
        sourceSharedPosition: sourceSharedIndex + 1,
        targetSharedPosition: targetSharedIndex + 1,
        targetPredecessorSourceUri: canonicalTrackUri(predecessor.sourceUri),
        contexts: {}
      };
      return {
        success: true,
        action: "selectPreparedOfflineOverlapCase",
        overlapCase: global.__studifyOfflineOverlapCase,
        probe: state
      };
    },

    openPreparedOfflinePlaylist(payload, context) {
      const prepared = offlineOverlapCase();
      const side = String(payload.case || payload.side || "source").toLowerCase() === "target" ? "target" : "source";
      const identity = prepared && prepared[side];
      if (!identity || !identity.uri) {
        return {
          success: false,
          action: "openPreparedOfflinePlaylist",
          reason: "prepared-overlap-case-unavailable",
          probe: context.probe()
        };
      }
      const root = global.document.querySelector(
        "[role='grid'][aria-label='Your Library'],.main-yourLibraryX-libraryContainer"
      );
      const routeMatches = () => currentRoute().toLowerCase().includes(
        `/playlist/${identity.uri.split(":").pop()}`.toLowerCase()
      );
      if (routeMatches()) {
        return {
          success: true,
          action: "openPreparedOfflinePlaylist",
          side,
          playlistUri: identity.uri,
          route: currentRoute(),
          source: "already-mounted",
          probe: context.probe()
        };
      }
      if (!root) {
        return {
          success: false,
          action: "openPreparedOfflinePlaylist",
          reason: "spotify-native-library-not-mounted",
          side,
          probe: context.probe()
        };
      }
      const rows = Array.from(root.querySelectorAll("[role='row'],[data-encore-id='listRow']"));
      const id = identity.uri.split(":").pop();
      const wantedName = modules.shared.normalize(identity.name);
      const row = rows.find((candidate) => {
        const labels = [
          candidate.getAttribute && candidate.getAttribute("aria-labelledby"),
          candidate.getAttribute && candidate.getAttribute("aria-describedby"),
          candidate.textContent
        ].filter(Boolean).join(" ");
        return labels.includes(identity.uri) || labels.includes(id) ||
          (wantedName && modules.shared.normalize(labels).includes(wantedName));
      });
      const target = row && (row.querySelector("[role='button']") || row);
      if (!target || !context.shared.interact(target, "click")) {
        return {
          success: false,
          action: "openPreparedOfflinePlaylist",
          reason: "prepared-native-sidebar-row-not-clickable",
          side,
          playlistUri: identity.uri,
          probe: context.probe()
        };
      }
      const startedAt = Date.now();
      return new Promise((resolve) => {
        function settle() {
          if (routeMatches()) {
            resolve({
              success: true,
              action: "openPreparedOfflinePlaylist",
              side,
              playlistUri: identity.uri,
              route: currentRoute(),
              source: "native-sidebar-click",
              probe: context.probe()
            });
            return;
          }
          if (Date.now() - startedAt >= Number(payload.timeoutMs || 8000)) {
            resolve({
              success: false,
              action: "openPreparedOfflinePlaylist",
              reason: "prepared-native-playlist-route-not-reached",
              side,
              playlistUri: identity.uri,
              route: currentRoute(),
              probe: context.probe()
            });
            return;
          }
          global.setTimeout(settle, 100);
        }
        settle();
      });
    },

    async clickPreparedOverlapRow(payload, context) {
      const prepared = offlineOverlapCase();
      let state = context.probe();
      if (!prepared || !prepared.sharedTrackUri) {
        return {
          success: false,
          action: "clickPreparedOverlapRow",
          reason: "prepared-overlap-case-unavailable",
          probe: state
        };
      }
      const side = String(payload.case || payload.side || "source").toLowerCase() === "target" ? "target" : "source";
      state = await waitForPreparedPlaylistAdapter(
        context,
        prepared[side].uri,
        Number(payload.adapterTimeoutMs || 4000)
      );
      if (state.studifyLocalFilesCurrentPlaylistUri !== prepared[side].uri) {
        return {
          success: false,
          action: "clickPreparedOverlapRow",
          reason: "prepared-overlap-playlist-is-not-mounted",
          expectedPlaylistUri: prepared[side].uri,
          currentPlaylistUri: state.studifyLocalFilesCurrentPlaylistUri,
          probe: state
        };
      }
      const row = await ensurePreparedOverlapRowMounted(prepared, side, Number(payload.scrollTimeoutMs || 6500));
      const control = row && row.querySelector("button[aria-label*='play' i],button[aria-label*='pause' i]");
      if (!row || !control) {
        return {
          success: false,
          action: "clickPreparedOverlapRow",
          reason: !row ? "prepared-shared-row-not-mounted" : "prepared-shared-row-control-not-found",
          probe: state
        };
      }
      state = context.probe();
      if (state.studifyLocalFilesCurrentPlaylistUri !== prepared[side].uri) {
        return {
          success: false,
          action: "clickPreparedOverlapRow",
          reason: "prepared-overlap-playlist-changed-while-scrolling",
          expectedPlaylistUri: prepared[side].uri,
          currentPlaylistUri: state.studifyLocalFilesCurrentPlaylistUri,
          probe: state
        };
      }
      global.__studifyOfflineOverlapActivationBaseline = {
        capturedAt: new Date().toISOString(),
        route: state.currentRoute,
        currentPlaylistUri: state.studifyLocalFilesCurrentPlaylistUri,
        activePlaylistUri: state.studifyLocalFilesActivePlaylistUri,
        activeSourceTrackUri: state.studifyLocalFilesActiveSourceTrackUri,
        activeLocalUri: state.studifyLocalFilesActiveLocalUri,
        progressMs: state.studifyLocalFilesPlayerProgressMs,
        playRequestCount: state.studifyLocalFilesPlayRequestCount,
        contextSwitchCount: state.studifyLocalFilesContextSwitchCount
      };
      const success = context.shared.interact(control, "click");
      return {
        success,
        action: "clickPreparedOverlapRow",
        side,
        reason: success ? "" : "prepared-shared-row-click-failed",
        baseline: global.__studifyOfflineOverlapActivationBaseline,
        probe: context.probe()
      };
    },

    markOfflinePlaylistContext(payload, context) {
      const prepared = offlineOverlapCase();
      const state = context.probe();
      if (!prepared) {
        return {
          success: false,
          action: "markOfflinePlaylistContext",
          reason: "prepared-overlap-case-unavailable",
          probe: state
        };
      }
      const label = String(payload.label || "context");
      prepared.contexts[label] = {
        capturedAt: new Date().toISOString(),
        route: state.currentRoute,
        currentPlaylistUri: state.studifyLocalFilesCurrentPlaylistUri,
        activePlaylistUri: state.studifyLocalFilesActivePlaylistUri,
        activeSourceTrackUri: state.studifyLocalFilesActiveSourceTrackUri,
        activeLocalUri: state.studifyLocalFilesActiveLocalUri,
        queueSourceUris: (state.studifyLocalFilesQueueSourceUris || []).slice(),
        activeQueueFingerprint: state.studifyLocalFilesActiveQueueFingerprint,
        playRequestCount: state.studifyLocalFilesPlayRequestCount,
        contextSwitchCount: state.studifyLocalFilesContextSwitchCount,
        progressMs: state.studifyLocalFilesPlayerProgressMs
      };
      return {
        success: true,
        action: "markOfflinePlaylistContext",
        label,
        snapshot: prepared.contexts[label],
        probe: state
      };
    },

    selectPreparedNativeLocalFilesTracks(payload, context) {
      const state = context.probe();
      const cache = context.shared.readCache();
      const playlistUri = canonicalPlaylistUri(state.studifyLocalFilesCurrentPlaylistUri || state.currentRoute || currentRoute());
      const playlist = cache && cache.playlists && (cache.playlists[playlistUri] ||
        Object.values(cache.playlists).find((candidate) => canonicalPlaylistUri(candidate && candidate.uri) === playlistUri));
      const minimum = Math.max(1, Number(payload.minimumDownloads || 1));
      const mappings = new Map((state.studifyLocalFilesValidatedMappings || []).map((mapping) => [
        canonicalTrackUri(mapping && mapping.sourceUri),
        mapping
      ]));
      const tracks = playlist && Array.isArray(playlist.tracks) ? playlist.tracks.map((reference) => {
        const sourceUri = canonicalTrackUri(reference && (reference.uri || reference.songKey) || reference);
        const song = cache.songs && cache.songs[sourceUri];
        return expectedSongRecord(song, sourceUri, mappings.get(sourceUri));
      }).filter((track) =>
        track.sourceUri && track.isReal && track.title && track.artists.length > 0 && track.artworkIdentity
      ) : [];
      if (!playlistUri || !playlist || tracks.length < minimum) {
        return {
          success: false,
          action: "selectPreparedNativeLocalFilesTracks",
          reason: !playlistUri ? "mounted-playlist-uri-unavailable" :
            !playlist ? "mounted-playlist-missing-from-schema-v3" :
              `prepared-real-media-count-${tracks.length}-below-${minimum}`,
          playlistUri,
          preparedTrackCount: tracks.length,
          requiredTrackCount: minimum,
          preparationCommand: preparationCommand(),
          probe: state
        };
      }
      global.__studifyNativeLocalFilesAcceptancePlan = {
        schemaVersion: 1,
        selectedAt: new Date().toISOString(),
        playlistUri,
        route: state.currentRoute,
        tracks,
        queueSourceUris: tracks.map((track) => track.sourceUri),
        preparationCommand: preparationCommand()
      };
      return {
        success: true,
        action: "selectPreparedNativeLocalFilesTracks",
        plan: global.__studifyNativeLocalFilesAcceptancePlan,
        probe: state
      };
    },
    refreshNativeLocalFiles(payload, context) {
      const adapter = global.__studifyNativeLocalFiles;
      if (!adapter || typeof adapter.refresh !== "function") {
        return { success: false, action: "refreshNativeLocalFiles", reason: "native-local-files-adapter-unavailable", probe: context.probe() };
      }
      return Promise.resolve(adapter.refresh({ timeoutMs: Number(payload.timeoutMs || 5000) })).then((localFiles) => ({
        success: localFiles && localFiles.status === "ready",
        action: "refreshNativeLocalFiles",
        localFiles,
        probe: context.probe()
      }));
    },
    markNativeLocalFilesPlaybackBaseline(payload, context) {
      const state = context.probe();
      global.__studifyNativeLocalFilesPlaybackBaseline = Object.assign(transportSnapshot(state), {
        label: String(payload.label || "native-local-files"),
        capturedAt: new Date().toISOString(),
        currentPlaylistUri: String(state.studifyLocalFilesCurrentPlaylistUri || "")
      });
      return {
        success: true,
        action: "markNativeLocalFilesPlaybackBaseline",
        baseline: global.__studifyNativeLocalFilesPlaybackBaseline,
        probe: state
      };
    },
    markNativeLocalProgressBaseline(payload, context) {
      const state = context.probe();
      global.__studifyNativeLocalProgressBaseline = {
        capturedAt: new Date().toISOString(),
        label: String(payload.label || "progress"),
        sourceUri: state.studifyLocalFilesActiveSourceTrackUri,
        localUri: state.studifyLocalFilesActiveLocalUri,
        progressMs: Number(state.studifyLocalFilesPlayerProgressMs || 0),
        playRequestCount: Number(state.studifyLocalFilesPlayRequestCount || 0)
      };
      return {
        success: Boolean(state.studifyLocalFilesActiveLocalUri),
        action: "markNativeLocalProgressBaseline",
        baseline: global.__studifyNativeLocalProgressBaseline,
        probe: state
      };
    },
    clickMountedPlaylistPrimaryPlay(payload, context) {
      const before = context.probe();
      const candidates = playlistPrimaryButtons(context.shared);
      if (before.studifyMode !== "offline") {
        return { success: false, action: "clickMountedPlaylistPrimaryPlay", reason: "studify-mode-not-offline", candidateCount: candidates.length, probe: before };
      }
      if (!before.studifyLocalFilesCurrentPlaylistUri || before.studifyNativeLocalPlayableRowCount < 1) {
        return { success: false, action: "clickMountedPlaylistPrimaryPlay", reason: "mounted-playlist-has-no-downloaded-rows", candidateCount: candidates.length, probe: before };
      }
      if (candidates.length !== 1) {
        return { success: false, action: "clickMountedPlaylistPrimaryPlay", reason: candidates.length ? "playlist-primary-play-button-ambiguous" : "playlist-primary-play-button-not-found", candidateCount: candidates.length, probe: before };
      }
      const button = candidates[0];
      const labelBefore = String(button.getAttribute("aria-label") || button.getAttribute("title") || "");
      const routeBefore = currentRoute();
      const success = context.shared.interact(button, "click");
      return {
        success,
        action: "clickMountedPlaylistPrimaryPlay",
        reason: success ? "" : "playlist-primary-play-button-click-failed",
        candidateCount: candidates.length,
        labelBefore,
        routeBefore,
        routeAfter: currentRoute(),
        probe: context.probe()
      };
    },
    async pauseCurrentLocalPlaybackForTestBootstrap(payload, context) {
      const adapter = global.__studifyNativeConnectOwnership;
      const connectState = adapter && typeof adapter.refresh === "function"
        ? await Promise.resolve(adapter.refresh())
        : adapter && typeof adapter.getState === "function" ? adapter.getState() : null;
      let state = context.probe();
      if (!connectState || connectState.activeOwner !== "local") {
        return {
          success: true,
          action: "pauseCurrentLocalPlaybackForTestBootstrap",
          changed: false,
          reason: connectState ? "non-local-owner-left-untouched" : "connect-state-unavailable-left-untouched",
          probe: state
        };
      }
      const candidates = nativeBottomControl(context.shared, "playPause");
      const labelBefore = candidates.length === 1
        ? String(candidates[0].getAttribute("aria-label") || candidates[0].getAttribute("title") || "")
        : "";
      const shouldPause = /\bpause\b/i.test(labelBefore) || state.studifyLocalFilesPlayerIsPlaying === true;
      if (!shouldPause) {
        return {
          success: true,
          action: "pauseCurrentLocalPlaybackForTestBootstrap",
          changed: false,
          reason: "already-paused-or-stopped",
          labelBefore,
          probe: state
        };
      }
      if (candidates.length !== 1 || !context.shared.interact(candidates[0], "click")) {
        return {
          success: false,
          action: "pauseCurrentLocalPlaybackForTestBootstrap",
          changed: false,
          reason: candidates.length ? "native-bottom-pause-click-failed" : "native-bottom-play-pause-not-found",
          candidateCount: candidates.length,
          probe: state
        };
      }
      const deadline = Date.now() + Number(payload.transitionTimeoutMs || 3000);
      while (Date.now() < deadline) {
        await new Promise((resolve) => global.setTimeout(resolve, 75));
        state = context.probe();
        if (!/\bpause\b/i.test(String(state.spotifyPlayPauseAria || "")) && state.studifyLocalFilesPlayerIsPlaying !== true) {
          return {
            success: true,
            action: "pauseCurrentLocalPlaybackForTestBootstrap",
            changed: true,
            reason: "",
            labelBefore,
            labelAfter: state.spotifyPlayPauseAria,
            probe: state
          };
        }
      }
      return {
        success: false,
        action: "pauseCurrentLocalPlaybackForTestBootstrap",
        changed: true,
        reason: "native-local-playback-did-not-pause",
        labelBefore,
        probe: state
      };
    },
    clickSpotifyNativeBottomControl(payload, context) {
      const control = String(payload.control || "");
      const state = context.probe();
      const candidates = nativeBottomControl(context.shared, control);
      if (state.studifyMode !== "offline" || (!acceptancePlan() && !offlineOverlapCase())) {
        return {
          success: false,
          action: "clickSpotifyNativeBottomControl",
          reason: state.studifyMode !== "offline" ? "studify-mode-not-offline" : "prepared-playback-plan-missing",
          control,
          candidateCount: candidates.length,
          preparationCommand: preparationCommand(),
          probe: state
        };
      }
      if (candidates.length !== 1) {
        return {
          success: false,
          action: "clickSpotifyNativeBottomControl",
          reason: candidates.length ? `native-bottom-${control}-ambiguous` : `native-bottom-${control}-not-found`,
          control,
          candidateCount: candidates.length,
          probe: state
        };
      }
      const labelBefore = String(candidates[0].getAttribute("aria-label") || candidates[0].getAttribute("title") || "");
      const success = context.shared.interact(candidates[0], "click");
      return {
        success,
        action: "clickSpotifyNativeBottomControl",
        control,
        labelBefore,
        candidateCount: candidates.length,
        probe: context.probe()
      };
    },
    async setSpotifyNativeShuffleState(payload, context) {
      const target = String(payload.state || payload.mode || "off").toLowerCase();
      let state = context.probe();
      if (!["off", "on"].includes(target)) {
        return {
          success: false,
          action: "setSpotifyNativeShuffleState",
          reason: "unsupported-native-shuffle-state",
          target,
          probe: state
        };
      }
      if (state.studifyMode !== "offline" || (!acceptancePlan() && !offlineOverlapCase())) {
        return {
          success: false,
          action: "setSpotifyNativeShuffleState",
          reason: state.studifyMode !== "offline" ? "studify-mode-not-offline" : "prepared-playback-plan-missing",
          target,
          preparationCommand: preparationCommand(),
          probe: state
        };
      }
      if (state.spotifyNativeShuffleState === target) {
        return {
          success: true,
          action: "setSpotifyNativeShuffleState",
          target,
          changed: false,
          probe: state
        };
      }
      const candidates = nativeBottomControl(context.shared, "shuffle");
      if (candidates.length !== 1 || !context.shared.interact(candidates[0], "click")) {
        return {
          success: false,
          action: "setSpotifyNativeShuffleState",
          reason: candidates.length ? "native-bottom-shuffle-click-failed" : "native-bottom-shuffle-not-found",
          target,
          candidateCount: candidates.length,
          probe: state
        };
      }
      const deadline = Date.now() + Number(payload.transitionTimeoutMs || 1500);
      while (Date.now() < deadline) {
        await new Promise((resolve) => global.setTimeout(resolve, 75));
        state = context.probe();
        if (state.spotifyNativeShuffleState === target) break;
      }
      return {
        success: state.spotifyNativeShuffleState === target,
        action: "setSpotifyNativeShuffleState",
        reason: state.spotifyNativeShuffleState === target ? "" : "native-shuffle-state-not-reached",
        target,
        changed: true,
        probe: state
      };
    },
    async setSpotifyNativeRepeatState(payload, context) {
      const target = String(payload.state || payload.mode || "off").toLowerCase();
      const allowed = ["off", "context", "one"];
      let state = context.probe();
      const transitions = [];
      if (!allowed.includes(target)) {
        return {
          success: false,
          action: "setSpotifyNativeRepeatState",
          reason: "unsupported-native-repeat-state",
          target,
          probe: state
        };
      }
      if (state.studifyMode !== "offline" || (!acceptancePlan() && !offlineOverlapCase())) {
        return {
          success: false,
          action: "setSpotifyNativeRepeatState",
          reason: state.studifyMode !== "offline" ? "studify-mode-not-offline" : "prepared-playback-plan-missing",
          target,
          preparationCommand: preparationCommand(),
          probe: state
        };
      }
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (state.spotifyNativeRepeatState === target) {
          global.__studifyNativeRepeatStateTransitions = transitions.slice();
          return {
            success: true,
            action: "setSpotifyNativeRepeatState",
            target,
            attempts: transitions.length,
            transitions,
            probe: state
          };
        }
        const candidates = nativeBottomControl(context.shared, "repeat");
        if (candidates.length !== 1) {
          return {
            success: false,
            action: "setSpotifyNativeRepeatState",
            reason: candidates.length ? "native-bottom-repeat-ambiguous" : "native-bottom-repeat-not-found",
            target,
            candidateCount: candidates.length,
            transitions,
            probe: state
          };
        }
        const before = state.spotifyNativeRepeatState;
        const labelBefore = String(candidates[0].getAttribute("aria-label") || candidates[0].getAttribute("title") || "");
        const checkedBefore = String(candidates[0].getAttribute("aria-checked") || "");
        if (!context.shared.interact(candidates[0], "click")) {
          return {
            success: false,
            action: "setSpotifyNativeRepeatState",
            reason: "native-bottom-repeat-click-failed",
            target,
            transitions,
            probe: state
          };
        }
        const deadline = Date.now() + Number(payload.transitionTimeoutMs || 1500);
        let next = state;
        while (Date.now() < deadline) {
          await new Promise((resolve) => global.setTimeout(resolve, 75));
          next = context.probe();
          if (next.spotifyNativeRepeatState !== before) break;
        }
        transitions.push({
          from: before,
          to: next.spotifyNativeRepeatState,
          labelBefore,
          checkedBefore,
          labelAfter: next.spotifyNativeRepeatAria,
          checkedAfter: next.spotifyNativeRepeatChecked
        });
        state = next;
      }
      global.__studifyNativeRepeatStateTransitions = transitions.slice();
      return {
        success: state.spotifyNativeRepeatState === target,
        action: "setSpotifyNativeRepeatState",
        reason: state.spotifyNativeRepeatState === target ? "" : "native-repeat-state-not-reached",
        target,
        attempts: transitions.length,
        transitions,
        probe: state
      };
    },
    async clickSpotifyNativeNext(payload, context) {
      const plan = acceptancePlan();
      const state = context.probe();
      if (!plan || !Array.isArray(plan.tracks) || plan.tracks.length < 2) {
        return {
          success: false,
          action: 'clickSpotifyNativeNext',
          reason: 'prepared-native-next-queue-missing',
          preparationCommand: preparationCommand(),
          probe: state
        };
      }
      const beforeSourceUri = nativePlayerSourceUri(state, plan);
      const beforeIndex = plan.tracks.findIndex((track) => canonicalTrackUri(track && track.sourceUri) === beforeSourceUri);
      const candidates = nativeBottomControl(context.shared, 'next');
      if (candidates.length !== 1 || !context.shared.interact(candidates[0], 'click')) {
        return {
          success: false,
          action: 'clickSpotifyNativeNext',
          reason: candidates.length ? 'native-bottom-next-click-failed' : 'native-bottom-next-not-found',
          candidateCount: candidates.length,
          probe: state
        };
      }
      const deadline = Date.now() + Number(payload.transitionTimeoutMs || 3500);
      let next = state;
      let stableSourceUri = "";
      let stableSamples = 0;
      const requiredStableSamples = Math.max(1, Number(payload.transitionStableSamples || 3));
      while (Date.now() < deadline) {
        await new Promise((resolve) => global.setTimeout(resolve, 100));
        next = context.probe();
        const currentSourceUri = nativePlayerSourceUri(next, plan);
        if (currentSourceUri && currentSourceUri !== beforeSourceUri) {
          if (currentSourceUri === stableSourceUri) stableSamples += 1;
          else {
            stableSourceUri = currentSourceUri;
            stableSamples = 1;
          }
          if (stableSamples >= requiredStableSamples) break;
        }
        else {
          stableSourceUri = "";
          stableSamples = 0;
        }
      }
      const settleMs = Object.prototype.hasOwnProperty.call(payload, "transitionSettleMs")
        ? Math.max(0, Number(payload.transitionSettleMs || 0))
        : 750;
      if (stableSamples >= requiredStableSamples && settleMs > 0) {
        await new Promise((resolve) => global.setTimeout(resolve, settleMs));
        next = context.probe();
      }
      const requestedIndex = Number(payload.expectedTrackIndex);
      const expectedIndex = Number.isInteger(requestedIndex) && requestedIndex >= 0 ? requestedIndex : null;
      const expected = expectedIndex == null ? null : plan.tracks[expectedIndex];
      global.__studifyNativeManualNextBaseline = {
        capturedAt: new Date().toISOString(),
        sourceUri: beforeSourceUri,
        localUri: String(state.studifyLocalFilesActiveLocalUri || ''),
        sourceIndex: beforeIndex,
        repeatState: String(state.spotifyNativeRepeatState || ''),
        expectedTrackIndex: expectedIndex,
        expectedSourceUri: canonicalTrackUri(expected && expected.sourceUri),
        playRequestCount: Number(state.studifyLocalFilesPlayRequestCount || 0)
      };
      const actualSourceUri = nativePlayerSourceUri(next, plan);
      const changed = actualSourceUri !== beforeSourceUri;
      const expectedSourceUri = canonicalTrackUri(expected && expected.sourceUri);
      return {
        success: changed && (!expectedSourceUri || actualSourceUri === expectedSourceUri),
        action: 'clickSpotifyNativeNext',
        reason: !changed ? 'native-bottom-next-did-not-change-local-item' :
          expectedSourceUri && actualSourceUri !== expectedSourceUri ? 'native-bottom-next-reached-unexpected-local-item' : '',
        beforeSourceUri,
        beforeIndex,
        expectedTrackIndex: expectedIndex,
        expectedSourceUri,
        actualSourceUri,
        probe: next
      };
    },
    async advanceSpotifyNativeQueueToEnd(payload, context) {
      const plan = acceptancePlan();
      if (!plan || !Array.isArray(plan.tracks) || plan.tracks.length < 1) {
        return {
          success: false,
          action: "advanceSpotifyNativeQueueToEnd",
          reason: "prepared-playback-plan-missing",
          preparationCommand: preparationCommand(),
          probe: context.probe()
        };
      }
      const expected = plan.tracks[plan.tracks.length - 1];
      const waitForChange = async (previous) => {
        const deadline = Date.now() + Number(payload.transitionTimeoutMs || 3500);
        let stableState = context.probe();
        let stableSourceUri = "";
        let stableSamples = 0;
        const requiredStableSamples = Math.max(1, Number(payload.transitionStableSamples || 3));
        while (Date.now() < deadline) {
          await new Promise((resolve) => global.setTimeout(resolve, 100));
          const current = context.probe();
          const currentSourceUri = nativePlayerSourceUri(current, plan);
          stableState = current;
          if (currentSourceUri && currentSourceUri !== previous) {
            if (currentSourceUri === stableSourceUri) stableSamples += 1;
            else {
              stableSourceUri = currentSourceUri;
              stableSamples = 1;
            }
            if (stableSamples >= requiredStableSamples) return current;
          }
          else {
            stableSourceUri = "";
            stableSamples = 0;
          }
        }
        return stableState;
      };
      let state = context.probe();
      for (let index = 0; index < plan.tracks.length + 1 && nativePlayerSourceUri(state, plan) !== expected.sourceUri; index += 1) {
        const candidates = nativeBottomControl(context.shared, "next");
        if (candidates.length !== 1 || !context.shared.interact(candidates[0], "click")) {
          return {
            success: false,
            action: "advanceSpotifyNativeQueueToEnd",
            reason: candidates.length ? "native-bottom-next-click-failed" : "native-bottom-next-not-found",
            expectedSourceUri: expected.sourceUri,
            probe: state
          };
        }
        state = await waitForChange(nativePlayerSourceUri(state, plan));
        const settleMs = Object.prototype.hasOwnProperty.call(payload, "transitionSettleMs")
          ? Math.max(0, Number(payload.transitionSettleMs || 0))
          : 750;
        if (settleMs > 0) {
          await new Promise((resolve) => global.setTimeout(resolve, settleMs));
          state = context.probe();
        }
      }
      const actualSourceUri = nativePlayerSourceUri(state, plan);
      return {
        success: actualSourceUri === expected.sourceUri,
        action: "advanceSpotifyNativeQueueToEnd",
        reason: actualSourceUri === expected.sourceUri ? "" : "native-queue-did-not-reach-last-downloaded-track",
        expectedSourceUri: expected.sourceUri,
        actualSourceUri,
        probe: state
      };
    },
    markSpotifyNativeRepeatEndBaseline(payload, context) {
      const state = context.probe();
      const plan = acceptancePlan();
      const sourceUri = nativePlayerSourceUri(state, plan);
      const localUri = nativePlayerLocalUri(state, plan);
      const preparedTrack = plan && Array.isArray(plan.tracks)
        ? plan.tracks.find((track) => canonicalTrackUri(track && track.sourceUri) === sourceUri)
        : null;
      const validatedMapping = (state.studifyLocalFilesValidatedMappings || []).find((mapping) =>
        canonicalTrackUri(mapping && mapping.sourceUri) === sourceUri
      );
      const localUriDuration = Number(localUri.split(':').pop() || 0) * 1000;
      const durationMs = [
        state.studifyLocalFilesPlayerItemDurationMs,
        preparedTrack && preparedTrack.durationMs,
        validatedMapping && validatedMapping.durationMs,
        localUriDuration
      ].map((value) => Number(value || 0)).find((value) => Number.isFinite(value) && value > 2000) || 0;
      const targetRatio = Math.max(0, Math.min(1, Number(payload.targetRatio || 0.995)));
      global.__studifyNativeRepeatBaseline = {
        capturedAt: new Date().toISOString(),
        sourceUri,
        localUri,
        durationMs,
        targetMs: Math.round(durationMs * targetRatio),
        progressMs: Number(state.studifyLocalFilesPlayerProgressMs || 0),
        repeatState: state.spotifyNativeRepeatState,
        playRequestCount: Number(state.studifyLocalFilesPlayRequestCount || 0),
        inputMethod: 'real-progress-drag',
        targetRatio
      };
      return {
        success: durationMs > 2000,
        action: 'markSpotifyNativeRepeatEndBaseline',
        reason: durationMs > 2000 ? '' : 'native-player-duration-unavailable',
        baseline: global.__studifyNativeRepeatBaseline,
        probe: state
      };
    },
    seekSpotifyNativePlaybackNearEnd(payload, context) {
      const state = context.probe();
      const player = global.Spicetify && global.Spicetify.Player;
      const api = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.PlayerAPI;
      const plan = acceptancePlan();
      const preparedTrack = plan && Array.isArray(plan.tracks)
        ? plan.tracks.find((track) => canonicalTrackUri(track && track.sourceUri) === canonicalTrackUri(state.studifyLocalFilesActiveSourceTrackUri))
        : null;
      const validatedMapping = (state.studifyLocalFilesValidatedMappings || []).find((mapping) =>
        canonicalTrackUri(mapping && mapping.sourceUri) === canonicalTrackUri(state.studifyLocalFilesActiveSourceTrackUri)
      );
      const localUriDuration = Number(String(state.studifyLocalFilesActiveLocalUri || "").split(":").pop() || 0) * 1000;
      const durationMs = [
        state.studifyLocalFilesPlayerItemDurationMs,
        preparedTrack && preparedTrack.durationMs,
        validatedMapping && validatedMapping.durationMs,
        localUriDuration
      ].map((value) => Number(value || 0)).find((value) => Number.isFinite(value) && value > 2000) || 0;
      const targetMs = Math.max(0, durationMs - Number(payload.remainingMs || 900));
      global.__studifyNativeRepeatBaseline = {
        capturedAt: new Date().toISOString(),
        sourceUri: state.studifyLocalFilesActiveSourceTrackUri,
        localUri: state.studifyLocalFilesActiveLocalUri,
        durationMs,
        targetMs,
        progressMs: Number(state.studifyLocalFilesPlayerProgressMs || 0),
        repeatState: state.spotifyNativeRepeatState,
        playRequestCount: Number(state.studifyLocalFilesPlayRequestCount || 0)
      };
      try {
        if (player && typeof player.seek === "function") player.seek(targetMs);
        else if (api && typeof api.seekTo === "function") api.seekTo(targetMs);
        else if (api && typeof api.seek === "function") api.seek(targetMs);
        else throw new Error("spotify-native-seek-unavailable");
      }
      catch (error) {
        return {
          success: false,
          action: "seekSpotifyNativePlaybackNearEnd",
          reason: String(error && error.message || error),
          baseline: global.__studifyNativeRepeatBaseline,
          probe: state
        };
      }
      return {
        success: durationMs > 2000,
        action: "seekSpotifyNativePlaybackNearEnd",
        reason: durationMs > 2000 ? "" : "native-player-duration-unavailable",
        durationSource: Number(state.studifyLocalFilesPlayerItemDurationMs || 0) > 2000 ? "player" :
          Number(preparedTrack && preparedTrack.durationMs || 0) > 2000 ? "prepared-schema" :
          Number(validatedMapping && validatedMapping.durationMs || 0) > 2000 ? "validated-mapping" :
          localUriDuration > 2000 ? "local-uri" : "unavailable",
        baseline: global.__studifyNativeRepeatBaseline,
        probe: context.probe()
      };
    },
    markNativeLocalFilesOnlineCleanupBaseline(payload, context) {
      const state = context.probe();
      global.__studifyNativeLocalFilesOnlineCleanupBaseline = Object.assign(transportSnapshot(state), {
        label: String(payload.label || "before-online"),
        capturedAt: new Date().toISOString(),
        activePlaylistUri: String(state.studifyLocalFilesActivePlaylistUri || ""),
        lastTransportAction: String(state.studifyLocalFilesLastTransportAction || "")
      });
      return {
        success: true,
        action: "markNativeLocalFilesOnlineCleanupBaseline",
        baseline: global.__studifyNativeLocalFilesOnlineCleanupBaseline,
        probe: state
      };
    }
  };

  const assertions = {
    studifyOfflineRowsClassifiedWithinBudget(payload, state) {
      const performance = state.studifyLocalFilesPerformance || {};
      const apiCalls = performance.apiCallCounts || {};
      const maximumMs = Number(payload.maximumMs || 150);
      const classificationP95Ms = performance.classificationP95Ms == null
        ? Number(performance.classificationLatencyMs)
        : Number(performance.classificationP95Ms);
      const zeroWarmApiCalls = ["getIsEnabled", "getSources", "getTracks", "getRawTracks", "notifyDefaultSources"]
        .every((name) => Number(apiCalls[name] || 0) === 0);
      const visibleRowCount = Number(state.studifyNativeLocalVisibleRowCount || 0);
      return pass(
        state.studifyMode === "offline" &&
          state.studifyOfflineSignalActive === true &&
          state.studifyLocalFilesMappingSource === "warm" &&
          classificationP95Ms >= 0 &&
          classificationP95Ms <= maximumMs &&
          visibleRowCount > 0 &&
          state.studifyNativeEnhancedRowCount === visibleRowCount &&
          state.studifyNativeLocalPlayableRowCount + state.studifyNativeLocalUnavailableRowCount === visibleRowCount &&
          zeroWarmApiCalls &&
          state.studifyOwnedReplacementSurfaceCount === 0,
        `all mounted Spotify rows classify from warm schema/Local Files mappings within ${maximumMs} ms with zero Local Files API calls`
      );
    },

    studifyNativeLocalConnectivityOffline(payload, state) {
      const baseline = global.__studifyNativeLocalFilesPlaybackBaseline || {};
      return pass(
          state.studifyMode === "offline" && state.studifyOfflineSignalActive === true && state.navigatorOnline === false &&
          state.studifyRemoteUrlBlockedByPolicy === true && state.studifyLocalUrlBlockedByPolicy === false &&
          state.studifyXpuiShellBlockedByPolicy === false && state.studifyNativeOfflineEventCount >= 1 &&
          state.spotifyBottomPlayerVisible === true && state.playlistRowCount > 0 && state.studifyOwnedReplacementSurfaceCount === 0,
        "Spotify connectivity is blocked after a native offline event while the mounted native playlist and Spotify bottom player remain available"
      );
    },
    studifyNativeLocalFilesReady(payload, state) {
      const minimum = Number(payload.minValidatedMappings || payload.minMapped || payload.minPlayableRows || 1);
      const minimumRescans = Number(payload.minFolderRescans || 0);
      const mappings = Array.isArray(state.studifyLocalFilesValidatedMappings)
        ? state.studifyLocalFilesValidatedMappings
        : [];
      return pass(
        state.studifyLocalFilesStatus === "ready" && state.studifyLocalFilesEnabled && state.studifyLocalFilesFolderRegistered &&
          state.studifyLocalFilesIndexedCount >= Number(payload.minIndexed || payload.minPlayableRows || 1) &&
          state.studifyLocalFilesMappedCount >= Number(payload.minMapped || payload.minPlayableRows || 1) &&
          state.studifyLocalFilesValidatedMappingCount >= minimum && mappings.length >= minimum &&
          mappings.every(validatedMappingPlayable) && state.studifyLocalFilesFolderRescanCount >= minimumRescans,
        "Spotify Local Files indexes and validates public/raw playability for every prepared schema-v3 download without recycling native identities"
      );
    },
    studifyNativeLocalPlayableRowsMounted(payload, state) {
      const plan = acceptancePlan();
      const minimum = Number(payload.minPlayableRows || 1);
      return pass(
        Boolean(plan && plan.playlistUri) &&
          state.studifyMode === "offline" &&
          state.studifyLocalFilesCurrentPlaylistUri === plan.playlistUri &&
          state.studifyNativeEnhancedRowCount >= minimum &&
          state.studifyNativeLocalPlayableRowCount >= minimum &&
          state.studifyNativeLocalFullyVisiblePlayableRowCount >= minimum,
        "the prepared native playlist is mounted offline and its downloaded rows are enhanced and visible before a real gesture"
      );
    },
    studifyNativeOfflineDownloadedRowsVisible(payload, state) {
      const minPlayable = Number(payload.minPlayableRows || 1);
      const minUnavailable = Number(payload.minUnavailableRows || 1);
      return pass(
        state.studifyMode === "offline" && state.studifyOfflineSignalActive &&
          state.studifyNativeEnhancedRowCount >= Number(payload.minRows || 2) &&
          state.studifyNativeLocalPlayableRowCount >= minPlayable &&
          state.studifyNativeLocalUnavailableRowCount >= minUnavailable &&
          state.studifyNativeLocalFullyVisiblePlayableRowCount >= minPlayable &&
          state.studifyNativeLocalDimUnavailableRowCount >= minUnavailable &&
          state.studifyNativeLocalInertUnavailableRowCount >= minUnavailable &&
          state.studifyNativeLocalPlaylistHeaderControlCount === 1 &&
          state.studifyNativeLocalPlaylistHeaderControlState === "play" &&
          state.studifyOwnedReplacementSurfaceCount === 0,
        "downloaded native row descendants are fully visible, metadata-only rows stay dim and inert, and one Spotify playlist Play control remains"
      );
    },
    studifyNativeLocalExactPlayback(payload, state) {
      const expected = expectedTrack(payload);
      const plan = acceptancePlan();
      const expectedSurface = String(payload.expectedSurface || "");
      const expectedPlayDelta = Number(Object.prototype.hasOwnProperty.call(payload, "expectedPlayDelta") ? payload.expectedPlayDelta : 1);
      const queueExpected = plan && plan.tracks.map((track) => track.sourceUri) || [];
      const queueActual = (state.studifyLocalFilesQueueSourceUris || []).map(canonicalTrackUri);
      return pass(
        Boolean(expected && plan) &&
          state.studifyLocalFilesPlayerIsPlaying &&
          localPlaybackIdentity(state) &&
          exactTrackMatches(expected, state) &&
          successfulPlaybackPresentation(state) &&
          routeStable(state) &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === expectedPlayDelta &&
          (!expectedSurface || state.studifyLocalFilesLastActivationSurface === expectedSurface) &&
          state.studifyNativeLocalPlayingRowCount === 1 &&
          state.studifyNativeLocalActiveAccentRowCount === 1 &&
          state.studifyNativeLocalActiveRowControlState === "pause" &&
          state.studifyLocalFilesPlayerProgressMs > 0 &&
          JSON.stringify(queueActual) === JSON.stringify(queueExpected) &&
          state.studifyRemoteUrlBlockedByPolicy === true &&
          state.studifyOwnedReplacementSurfaceCount === 0 &&
          state.studifyOwnedHtmlAudioCount === 0,
        "the exact prepared Desktop song owns Spotify Local Files playback, metadata, artwork, duration, progress, row accent, route, and downloaded-only queue with no remote or second-audio fallthrough"
      );
    },
    studifyNativeRepeatPlaybackReady(payload, state) {
      const expected = expectedTrack(payload);
      const plan = acceptancePlan();
      const expectedSurface = String(payload.expectedSurface || "playlist-header");
      const expectedPlayDelta = Number(Object.prototype.hasOwnProperty.call(payload, "expectedPlayDelta") ? payload.expectedPlayDelta : 1);
      const queueExpected = plan && plan.tracks.map((track) => canonicalTrackUri(track.sourceUri)) || [];
      const queueActual = (state.studifyLocalFilesQueueSourceUris || []).map(canonicalTrackUri);
      const mapped = expected && (state.studifyLocalFilesValidatedMappings || []).find((mapping) =>
        canonicalTrackUri(mapping && mapping.sourceUri) === expected.sourceUri
      );
      return pass(
        Boolean(expected && plan && queueExpected.length >= 3) &&
          state.studifyLocalFilesPlayerIsPlaying === true &&
          localPlaybackIdentity(state) &&
          state.studifyLocalFilesActiveSourceTrackUri === expected.sourceUri &&
          state.studifyLocalFilesActiveLocalUri === expected.localUri &&
          normalizedPath(mapped && mapped.normalizedPath) === normalizedPath(expected.localPath) &&
          JSON.stringify(queueActual) === JSON.stringify(queueExpected) &&
          !String(state.studifyLocalFilesPlayerAvailabilityRestriction || "").trim() &&
          state.studifyLocalFilesLastActivationSurface === expectedSurface &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === expectedPlayDelta &&
          routeStable(state) &&
          state.studifyRemoteUrlBlockedByPolicy === true &&
          state.studifyOwnedReplacementSurfaceCount === 0 &&
          state.studifyOwnedHtmlAudioCount === 0,
        "repeat testing begins only after Spotify is playing the expected real local file in the exact prepared three-song queue with one Studify queue start"
      );
    },
    studifyNativeLocalExactPaused(payload, state) {
      const expected = expectedTrack(payload);
      const expectedPlayDelta = Number(payload.expectedPlayDelta || 1);
      return pass(
        Boolean(expected) && !state.studifyLocalFilesPlayerIsPlaying &&
          localPlaybackIdentity(state) && exactTrackMatches(expected, state) &&
          routeStable(state) && successfulPlaybackPresentation(state) &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === expectedPlayDelta &&
          state.studifyNativeLocalPausedRowCount === 1 &&
          state.studifyNativeLocalActiveAccentRowCount === 1 &&
          state.studifyNativeLocalActiveRowControlState === "play",
        "Spotify pauses the exact prepared local item without rebuilding or replacing its queue"
      );
    },
    studifyNativeLocalExactResumed(payload, state) {
      const expected = expectedTrack(payload);
      const expectedPlayDelta = Number(payload.expectedPlayDelta || 1);
      return pass(
        Boolean(expected) && state.studifyLocalFilesPlayerIsPlaying &&
          localPlaybackIdentity(state) && exactTrackMatches(expected, state) &&
          routeStable(state) && successfulPlaybackPresentation(state) &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === expectedPlayDelta &&
          state.studifyNativeLocalPlayingRowCount === 1 &&
          state.studifyNativeLocalActiveAccentRowCount === 1 &&
          state.studifyNativeLocalActiveRowControlState === "pause",
        "Spotify resumes the same exact prepared local item without another Local Files queue start"
      );
    },
    studifyNativeLocalProgressAdvanced(payload, state) {
      const baseline = global.__studifyNativeLocalProgressBaseline || {};
      return pass(
        Boolean(baseline.localUri) &&
          state.studifyLocalFilesActiveLocalUri === baseline.localUri &&
          state.studifyLocalFilesPlayerIsPlaying &&
          state.studifyLocalFilesPlayerProgressMs >= Number(baseline.progressMs || 0) + Number(payload.minimumAdvanceMs || 250) &&
          state.studifyLocalFilesPlayRequestCount === Number(baseline.playRequestCount || 0),
        "Spotify native Local Files progress advances on the same item without rebuilding the queue"
      );
    },
    studifyNativeBottomQueueAdvanced(payload, state) {
      const expected = expectedTrack({ trackIndex: Number(payload.trackIndex || 1) });
      const expectedPlayDelta = Number(payload.expectedPlayDelta || 1);
      return pass(
        Boolean(expected) && state.studifyLocalFilesPlayerIsPlaying &&
          exactTrackMatches(expected, state) && routeStable(state) &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === expectedPlayDelta &&
          state.studifyNativeLocalPlayingRowCount === 1 &&
          state.studifyNativeLocalActiveAccentRowCount === 1,
        "Spotify native Next advances to the next prepared downloaded queue item without a Studify queue start"
      );
    },
    studifyNativeBottomQueueReturned(payload, state) {
      const expected = expectedTrack({ trackIndex: Number(payload.trackIndex || 0) });
      const expectedPlayDelta = Number(payload.expectedPlayDelta || 1);
      return pass(
        Boolean(expected) && state.studifyLocalFilesPlayerIsPlaying &&
          exactTrackMatches(expected, state) && routeStable(state) &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === expectedPlayDelta &&
          state.studifyNativeLocalPlayingRowCount === 1 &&
          state.studifyNativeLocalActiveAccentRowCount === 1,
        "Spotify native Previous returns within the prepared downloaded queue without a Studify queue start"
      );
    },
    studifyNativeShuffleEnabled(payload, state) {
      const plan = acceptancePlan();
      const allowed = plan && plan.tracks.map((track) => track.sourceUri) || [];
      return pass(
        state.spotifyNativeShuffleControlCount === 1 &&
          state.spotifyNativeShuffleState === "on" &&
          allowed.includes(state.studifyLocalFilesActiveSourceTrackUri) &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === Number(payload.expectedPlayDelta || 1) &&
          (state.studifyLocalFilesQueueSourceUris || []).every((uri) => allowed.includes(canonicalTrackUri(uri))),
        "Spotify native Shuffle is active and navigation remains inside the downloaded schema subset without rebuilding the queue"
      );
    },
    studifyNativeShuffleDisabled(payload, state) {
      return pass(
        state.spotifyNativeShuffleControlCount === 1 &&
          state.spotifyNativeShuffleState === "off" &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === Number(payload.expectedPlayDelta || 1),
        "Spotify native Shuffle is disabled again without a Studify queue start"
      );
    },
    studifyNativeQueueAtPreparedEnd(payload, state) {
      const plan = acceptancePlan();
      const expected = plan && plan.tracks[plan.tracks.length - 1];
      return pass(
        Boolean(expected) &&
          nativePlayerSourceUri(state, plan) === expected.sourceUri &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === Number(payload.expectedPlayDelta || 1) &&
          routeStable(state),
        "native Next reaches the final downloaded queue item without entering an unavailable track"
      );
    },
    studifyNativeManualNextReachedPreparedTrack(payload, state) {
      const plan = acceptancePlan();
      const expectedIndex = Number(payload.expectedTrackIndex);
      const expected = plan && Array.isArray(plan.tracks) ? plan.tracks[expectedIndex] : null;
      const baseline = global.__studifyNativeManualNextBaseline || {};
      const expectedRepeatState = String(payload.expectedRepeatState || baseline.repeatState || '');
      return pass(
        Boolean(expected && baseline.sourceUri) &&
          canonicalTrackUri(baseline.sourceUri) !== canonicalTrackUri(expected.sourceUri) &&
          nativePlayerSourceUri(state, plan) === expected.sourceUri &&
          nativePlaybackVisiblyActive(state) &&
          (!expectedRepeatState || state.spotifyNativeRepeatState === expectedRepeatState) &&
          baselineDelta(state, 'studifyLocalFilesPlayRequestCount') === Number(payload.expectedPlayDelta || 1) &&
          routeStable(state),
        'a manual click on Spotify native Next reaches the expected downloaded local item without rebuilding the queue'
      );
    },
    studifyNativeRepeatContextEnabled(payload, state) {
      return pass(
        state.spotifyNativeRepeatControlCount === 1 &&
          state.spotifyNativeRepeatState === "context" &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === Number(payload.expectedPlayDelta || 1),
        "Spotify native Repeat Context is enabled without rebuilding the Local Files queue"
      );
    },
    studifyNativeRepeatDisabled(payload, state) {
      return pass(
        state.spotifyNativeRepeatControlCount === 1 &&
          state.spotifyNativeRepeatState === "off" &&
          state.spotifyNativeRepeatChecked === "false" &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === Number(payload.expectedPlayDelta || 1),
        "Spotify native Repeat is Off without rebuilding the Local Files queue"
      );
    },
    studifyNativeRepeatContextWrapped(payload, state) {
      const plan = acceptancePlan();
      const expected = plan && plan.tracks[0];
      const baseline = global.__studifyNativeRepeatBaseline || {};
      return pass(
        Boolean(expected && baseline.sourceUri) &&
          state.spotifyNativeRepeatState === "context" &&
          nativePlayerSourceUri(state, plan) === expected.sourceUri &&
          nativePlaybackVisiblyActive(state) &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === Number(payload.expectedPlayDelta || 1),
        "Repeat Context wraps from the final downloaded item to the first downloaded item without a Studify queue start"
      );
    },
    studifyNativeRepeatOneEnabled(payload, state) {
      return pass(
        state.spotifyNativeRepeatControlCount === 1 &&
          state.spotifyNativeRepeatState === "one" &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === Number(payload.expectedPlayDelta || 1),
        "Spotify native Repeat One is enabled without rebuilding the Local Files queue"
      );
    },
    studifyNativeRepeatOneRestarted(payload, state) {
      const baseline = global.__studifyNativeRepeatBaseline || {};
      const plan = acceptancePlan();
      return pass(
        Boolean(baseline.sourceUri) &&
          state.spotifyNativeRepeatState === "one" &&
          nativePlayerSourceUri(state, plan) === baseline.sourceUri &&
          nativePlayerLocalUri(state, plan) === baseline.localUri &&
          nativePlaybackVisiblyActive(state) &&
          state.studifyLocalFilesPlayerProgressMs < Math.max(5000, Number(baseline.targetMs || 0) * 0.25) &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === Number(payload.expectedPlayDelta || 1),
        "Repeat One restarts the same local URI near its beginning without a Studify queue start"
      );
    },
    studifyNativeLocalPlaybackActive(payload, state) {
      const wantedTitle = modules.shared.normalize(state.studifyLocalFilesActiveSourceTitle);
      const visibleTitle = modules.shared.normalize(state.spotifyNativeNowPlayingText);
      const expectedSurface = String(payload.expectedSurface || "");
      const expectedAction = String(payload.expectedAction || "");
      const countMatch = Object.prototype.hasOwnProperty.call(payload, "expectedPlayDelta")
        ? transportDeltasMatch(payload, state, { play: 1, pause: 0, resume: 0, dedup: 0 })
        : state.studifyLocalFilesPlayRequestCount === Number(payload.expectedPlayRequests || 1);
      return pass(
        state.studifyLocalFilesPlayerIsPlaying && localPlaybackIdentity(state) && state.studifyNativeLocalPlayingRowCount === 1 &&
          successfulPlaybackPresentation(state) && countMatch && state.studifyNativeLocalActiveAccentRowCount === 1 &&
          state.studifyNativeLocalActiveRowControlState === "pause" &&
          (!expectedSurface || state.studifyLocalFilesLastActivationSurface === expectedSurface) &&
          (!expectedAction || state.studifyLocalFilesLastTransportAction === expectedAction) &&
          (!wantedTitle || !visibleTitle || visibleTitle.includes(wantedTitle) || wantedTitle.includes(visibleTitle)),
        "Spotify owns active local-files playback with one accented native row, a Pause affordance, and deterministic transport deltas"
      );
    },
    studifyNativeLocalPlaybackPaused(payload, state) {
      const countMatch = Object.prototype.hasOwnProperty.call(payload, "expectedPlayDelta")
        ? transportDeltasMatch(payload, state, { play: 1, pause: 0, resume: 0, dedup: 0 })
        : state.studifyLocalFilesPlayRequestCount === Number(payload.expectedPlayRequests || 1);
      return pass(
        !state.studifyLocalFilesPlayerIsPlaying && /^spotify:local(?::|$)/.test(state.studifyLocalFilesPlayerItemUri) &&
          successfulPlaybackPresentation(state) && state.studifyNativeLocalPausedRowCount === 1 && countMatch && state.studifyNativeLocalActiveAccentRowCount === 1 &&
          state.studifyNativeLocalActiveRowControlState === "play",
        "Spotify pauses the existing accented local item without an unexpected transport request"
      );
    },
    studifyNativeLocalHeaderPlaybackActive(payload, state) {
      return pass(
        state.studifyLocalFilesPlayerIsPlaying && localPlaybackIdentity(state) && routeStable(state) &&
          successfulPlaybackPresentation(state) &&
          state.studifyLocalFilesActivePlaylistUri === state.studifyLocalFilesCurrentPlaylistUri &&
          state.studifyLocalFilesLastActivationSurface === "playlist-header" &&
          state.studifyLocalFilesLastTransportAction === "play" &&
          state.studifyNativeLocalPlayingRowCount === 1 && state.studifyNativeLocalActiveAccentRowCount === 1 &&
          state.studifyNativeLocalActiveRowControlState === "pause" &&
          state.studifyNativeLocalPlaylistHeaderControlState === "pause" &&
          transportDeltasMatch(payload, state, { play: 1, pause: 0, resume: 0, dedup: 0 }),
        "the mounted playlist header starts one native Local Files queue, keeps the route stable, and shows Spotify Play/Pause state"
      );
    },
    studifyNativeLocalHeaderPlaybackPaused(payload, state) {
      return pass(
        !state.studifyLocalFilesPlayerIsPlaying && localPlaybackIdentity(state) && routeStable(state) &&
          successfulPlaybackPresentation(state) &&
          state.studifyLocalFilesLastActivationSurface === "playlist-header" &&
          state.studifyLocalFilesLastTransportAction === "pause" &&
          state.studifyNativeLocalPausedRowCount === 1 && state.studifyNativeLocalActiveAccentRowCount === 1 &&
          state.studifyNativeLocalActiveRowControlState === "play" &&
          state.studifyNativeLocalPlaylistHeaderControlState === "play" &&
          transportDeltasMatch(payload, state, { play: 1, pause: 1, resume: 0, dedup: 0 }),
        "the mounted playlist header pauses the current local item without replaying it"
      );
    },
    studifyNativeLocalHeaderPlaybackResumed(payload, state) {
      return pass(
        state.studifyLocalFilesPlayerIsPlaying && localPlaybackIdentity(state) && routeStable(state) &&
          successfulPlaybackPresentation(state) &&
          state.studifyLocalFilesLastActivationSurface === "playlist-header" &&
          state.studifyLocalFilesLastTransportAction === "resume" &&
          state.studifyNativeLocalPlayingRowCount === 1 && state.studifyNativeLocalActiveAccentRowCount === 1 &&
          state.studifyNativeLocalActiveRowControlState === "pause" &&
          state.studifyNativeLocalPlaylistHeaderControlState === "pause" &&
          transportDeltasMatch(payload, state, { play: 1, pause: 1, resume: 1, dedup: 0 }),
        "the mounted playlist header resumes the same local item without rebuilding its queue"
      );
    },
    studifyNativeLocalRowPlaybackActive(payload, state) {
      return pass(
        state.studifyLocalFilesPlayerIsPlaying && localPlaybackIdentity(state) && routeStable(state) &&
          successfulPlaybackPresentation(state) &&
          state.studifyLocalFilesLastActivationSurface === "row" &&
          state.studifyLocalFilesLastTransportAction === "play" &&
          state.studifyNativeLocalPlayingRowCount === 1 && state.studifyNativeLocalActiveAccentRowCount === 1 &&
          state.studifyNativeLocalActiveRowControlState === "pause" &&
          state.studifyNativeLocalPlaylistHeaderControlState === "pause" &&
          transportDeltasMatch(payload, state, { play: 2, pause: 1, resume: 1, dedup: 0 }),
        "one row gesture starts one different downloaded item while preserving the Spotify-owned playlist context and UI state"
      );
    },
    studifyNativeLocalRouteStable(payload, state) {
      return pass(routeStable(state), "offline playback interactions do not replace or navigate away from the mounted playlist route");
    },
    studifyNativeLocalPlaybackMoved(payload, state) {
      const previous = String(payload.previousLocalUri || "");
      return pass(
        state.studifyLocalFilesPlayerIsPlaying && Boolean(previous) &&
          successfulPlaybackPresentation(state) &&
          state.studifyLocalFilesActiveLocalUri !== previous && state.studifyNativeLocalPlayingRowCount === 1 &&
          state.studifyNativeLocalActiveAccentRowCount === 1 && routeStable(state) &&
          transportDeltasMatch(payload, state, { play: 1, pause: 1, resume: 1, dedup: 0 }),
        "Spotify Next advances within the existing local-files queue without a second Studify play request"
      );
    },
    studifyNativeLocalPlaybackReturned(payload, state) {
      const expected = String(payload.expectedLocalUri || "");
      return pass(
        state.studifyLocalFilesPlayerIsPlaying && Boolean(expected) &&
          successfulPlaybackPresentation(state) &&
          state.studifyLocalFilesActiveLocalUri === expected && state.studifyNativeLocalPlayingRowCount === 1 &&
          state.studifyNativeLocalActiveAccentRowCount === 1 && routeStable(state) &&
          transportDeltasMatch(payload, state, { play: 1, pause: 1, resume: 1, dedup: 0 }),
        "Spotify Previous returns to the original local item without a second Studify play request"
      );
    },
    studifyOfflineOverlapSourcePlayback(payload, state) {
      const prepared = offlineOverlapCase();
      return pass(
        Boolean(prepared) &&
          state.studifyMode === "offline" &&
          state.studifyLocalFilesPlayerIsPlaying &&
          state.studifyLocalFilesCurrentPlaylistUri === prepared.source.uri &&
          state.studifyLocalFilesActivePlaylistUri === prepared.source.uri &&
          state.studifyLocalFilesActiveSourceTrackUri === prepared.sharedTrackUri &&
          state.studifyLocalFilesActiveLocalUri === prepared.sharedLocalUri &&
          JSON.stringify(state.studifyLocalFilesQueueSourceUris || []) === JSON.stringify(prepared.sourceQueueSourceUris) &&
          state.studifyLocalFilesActiveQueueFingerprint === prepared.sourceQueueFingerprint &&
          state.studifyLocalFilesLastActivationSurface === "row" &&
          state.studifyNativeLocalPlayingRowCount === 1 &&
          state.studifyOwnedReplacementSurfaceCount === 0,
        "the shared real Desktop song starts once from the source playlist and owns the source playlist's Spotify Local Files queue"
      );
    },
    studifyOfflineOverlapPlaybackContinuesOnTarget(payload, state) {
      const prepared = offlineOverlapCase();
      const source = prepared && prepared.contexts && prepared.contexts[String(payload.sourceLabel || "source-playing")];
      return pass(
        Boolean(prepared && source) &&
          state.studifyMode === "offline" &&
          state.studifyLocalFilesPlayerIsPlaying &&
          state.studifyLocalFilesCurrentPlaylistUri === prepared.target.uri &&
          state.studifyLocalFilesActivePlaylistUri === prepared.source.uri &&
          state.studifyLocalFilesActiveSourceTrackUri === prepared.sharedTrackUri &&
          state.studifyLocalFilesActiveLocalUri === prepared.sharedLocalUri &&
          state.studifyLocalFilesPlayRequestCount === Number(source.playRequestCount || 0) &&
          state.studifyLocalFilesContextSwitchCount === Number(source.contextSwitchCount || 0) &&
          state.studifyNativeLocalPlaylistHeaderControlState === "play" &&
          state.studifyOwnedReplacementSurfaceCount === 0,
        "opening the target playlist through the preserved native library does not interrupt playback or incorrectly claim the target playlist queue"
      );
    },
    studifyOfflineOverlapContextSwitched(payload, state) {
      const prepared = offlineOverlapCase();
      const baseline = global.__studifyOfflineOverlapActivationBaseline || {};
      return pass(
        Boolean(prepared && baseline.activePlaylistUri) &&
          state.studifyMode === "offline" &&
          state.studifyLocalFilesPlayerIsPlaying &&
          state.studifyLocalFilesCurrentPlaylistUri === prepared.target.uri &&
          state.studifyLocalFilesPreviousActivePlaylistUri === prepared.source.uri &&
          state.studifyLocalFilesActivePlaylistUri === prepared.target.uri &&
          state.studifyLocalFilesActiveSourceTrackUri === prepared.sharedTrackUri &&
          state.studifyLocalFilesActiveLocalUri === prepared.sharedLocalUri &&
          state.studifyLocalFilesPlayRequestCount === Number(baseline.playRequestCount || 0) + 1 &&
          state.studifyLocalFilesContextSwitchCount === Number(baseline.contextSwitchCount || 0) + 1 &&
          state.studifyLocalFilesLastContextSwitchFrom === prepared.source.uri &&
          state.studifyLocalFilesLastContextSwitchTo === prepared.target.uri &&
          JSON.stringify(state.studifyLocalFilesQueueSourceUris || []) === JSON.stringify(prepared.targetQueueSourceUris) &&
          state.studifyLocalFilesActiveQueueFingerprint === prepared.targetQueueFingerprint &&
          state.studifyLocalFilesTargetPredecessorSourceUri === prepared.targetPredecessorSourceUri &&
          Number(state.studifyLocalFilesRestartPositionMs) <= Number(payload.maximumRestartPositionMs || 2000) &&
          state.studifyLocalFilesLastActivationSurface === "row" &&
          routeStable(state) &&
          state.studifyNativeLocalPlayingRowCount === 1 &&
          state.studifyOwnedReplacementSurfaceCount === 0,
        "clicking the same shared row in the target playlist submits one new target-context queue, restarts near zero, and keeps the native route and player"
      );
    },
    studifyOfflineOverlapPreviousUsesTargetQueue(payload, state) {
      const prepared = offlineOverlapCase();
      const switched = prepared && prepared.contexts && prepared.contexts[String(payload.switchedLabel || "target-switched")];
      return pass(
        Boolean(prepared && switched && prepared.targetPredecessorSourceUri) &&
          state.studifyMode === "offline" &&
          state.studifyLocalFilesPlayerIsPlaying &&
          state.studifyLocalFilesCurrentPlaylistUri === prepared.target.uri &&
          state.studifyLocalFilesActivePlaylistUri === prepared.target.uri &&
          state.studifyLocalFilesActiveSourceTrackUri === prepared.targetPredecessorSourceUri &&
          state.studifyLocalFilesActiveLocalUri !== prepared.sharedLocalUri &&
          state.studifyLocalFilesPlayRequestCount === Number(switched.playRequestCount || 0) &&
          state.studifyLocalFilesContextSwitchCount === Number(switched.contextSwitchCount || 0) &&
          state.studifyOwnedReplacementSurfaceCount === 0,
        "Spotify native Previous follows the target playlist's downloaded predecessor without another Studify queue start"
      );
    },
    studifyNativeLocalOnlineCleanup(payload, state) {
      const baseline = global.__studifyNativeLocalFilesOnlineCleanupBaseline || {};
      return pass(
        state.studifyMode === "online" && !state.studifyOfflineSignalActive &&
          state.studifyNativeEnhancedRowCount === 0 && state.studifyOwnedReplacementSurfaceCount === 0 &&
          state.studifyNativeLocalPlaylistHeaderControlState === "play" &&
          String(state.currentRoute || "") === String(baseline.route || "") &&
          String(state.studifyLocalFilesPlayerItemUri || "") === String(baseline.playerItemUri || "") &&
          state.studifyLocalFilesPlayRequestCount === Number(baseline.playRequestCount || 0) &&
          state.studifyLocalFilesPauseRequestCount === Number(baseline.pauseRequestCount || 0) &&
          state.studifyLocalFilesResumeRequestCount === Number(baseline.resumeRequestCount || 0) &&
          state.studifyLocalFilesLastTransportAction !== "stop",
        "returning online removes row/header enhancements without navigation, replacement surfaces, another transport request, or stopping the local item"
      );
    }
  };

  modules.nativeLocalFiles = { actions, assertions };
})(window);
