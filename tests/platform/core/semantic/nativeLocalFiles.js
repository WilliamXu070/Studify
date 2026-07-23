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
    return state.studifyLocalFilesActiveSourceTrackUri === expected.sourceUri &&
      state.studifyLocalFilesActiveLocalUri === expected.localUri &&
      normalizedPath(mapped && mapped.normalizedPath) === normalizedPath(expected.localPath) &&
      textMatches(state.studifyLocalFilesPlayerItemTitle, expected.title) &&
      textMatches(state.spotifyNativeBottomTitle || state.spotifyNativeNowPlayingText, expected.title) &&
      artistsMatch(expected.artists, state.studifyLocalFilesPlayerItemArtists, state.spotifyNativeBottomArtist) &&
      (!expected.album || textMatches(state.studifyLocalFilesPlayerItemAlbum, expected.album)) &&
      durationMatches(expected.durationMs, state.studifyLocalFilesPlayerItemDurationMs) &&
      artworkIdentityMatches(expected.artworkIdentity, state.studifyLocalFilesPlayerItemArtwork, state.spotifyNativeBottomArtworkSrc) &&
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
      duplicateSuppressionCount: Number(state.studifyLocalFilesDuplicateSuppressionCount || 0)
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

  function transportDeltasMatch(payload, state, defaults) {
    return baselineDelta(state, "studifyLocalFilesPlayRequestCount") === expectedDelta(payload, "expectedPlayDelta", defaults.play) &&
      baselineDelta(state, "studifyLocalFilesPauseRequestCount") === expectedDelta(payload, "expectedPauseDelta", defaults.pause) &&
      baselineDelta(state, "studifyLocalFilesResumeRequestCount") === expectedDelta(payload, "expectedResumeDelta", defaults.resume) &&
      baselineDelta(state, "studifyLocalFilesDuplicateSuppressionCount") === expectedDelta(payload, "expectedDedupDelta", defaults.dedup);
  }

  const actions = {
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
    clickSpotifyNativeBottomControl(payload, context) {
      const control = String(payload.control || "");
      const state = context.probe();
      const candidates = nativeBottomControl(context.shared, control);
      if (state.studifyMode !== "offline" || !acceptancePlan()) {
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
        while (Date.now() < deadline) {
          await new Promise((resolve) => global.setTimeout(resolve, 100));
          const current = context.probe();
          if (current.studifyLocalFilesActiveSourceTrackUri && current.studifyLocalFilesActiveSourceTrackUri !== previous) return current;
        }
        return context.probe();
      };
      let state = context.probe();
      for (let index = 0; index < plan.tracks.length + 1 && state.studifyLocalFilesActiveSourceTrackUri !== expected.sourceUri; index += 1) {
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
        state = await waitForChange(state.studifyLocalFilesActiveSourceTrackUri);
      }
      return {
        success: state.studifyLocalFilesActiveSourceTrackUri === expected.sourceUri,
        action: "advanceSpotifyNativeQueueToEnd",
        reason: state.studifyLocalFilesActiveSourceTrackUri === expected.sourceUri ? "" : "native-queue-did-not-reach-last-downloaded-track",
        expectedSourceUri: expected.sourceUri,
        probe: state
      };
    },
    seekSpotifyNativePlaybackNearEnd(payload, context) {
      const state = context.probe();
      const player = global.Spicetify && global.Spicetify.Player;
      const api = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.PlayerAPI;
      const durationMs = Number(state.studifyLocalFilesPlayerItemDurationMs || 0);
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
          state.studifyLocalFilesActiveSourceTrackUri === expected.sourceUri &&
          baselineDelta(state, "studifyLocalFilesPlayRequestCount") === Number(payload.expectedPlayDelta || 1) &&
          routeStable(state),
        "native Next reaches the final downloaded queue item without entering an unavailable track"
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
    studifyNativeRepeatContextWrapped(payload, state) {
      const plan = acceptancePlan();
      const expected = plan && plan.tracks[0];
      const baseline = global.__studifyNativeRepeatBaseline || {};
      return pass(
        Boolean(expected && baseline.sourceUri) &&
          state.spotifyNativeRepeatState === "context" &&
          state.studifyLocalFilesActiveSourceTrackUri === expected.sourceUri &&
          state.studifyLocalFilesPlayerIsPlaying &&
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
      return pass(
        Boolean(baseline.sourceUri) &&
          state.spotifyNativeRepeatState === "one" &&
          state.studifyLocalFilesActiveSourceTrackUri === baseline.sourceUri &&
          state.studifyLocalFilesActiveLocalUri === baseline.localUri &&
          state.studifyLocalFilesPlayerIsPlaying &&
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
