(function installStudifySemanticDownloadCacheSoulseek(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.downloadCacheSoulseek) return;

  function actionResult(success, name, context, extra) {
    return Object.assign({ success: Boolean(success), action: name, probe: context.probe() }, extra || {});
  }

  const actions = {
    triggerDownload(payload, context) {
      const shared = context.shared;
      if (Number(payload && payload.limit) > 0) {
        global.__studifyTestDownloadLimit = Math.max(1, Math.min(500, Math.floor(Number(payload.limit))));
      }
      const interceptor = global.__studifyDownloadInterceptor;
      const ensured = interceptor && typeof interceptor.ensureDownloadControl === "function" ? interceptor.ensureDownloadControl() : null;
      const candidates = shared.queryVisible(shared.selectors.download).filter((node) => {
        const label = shared.normalize(shared.labelOf(node));
        const inNativeMain = Boolean(node.closest && node.closest("main,[role='main'],[data-testid='main-view-container']"));
        const studifyOwned = Boolean(node.closest && node.closest("[data-studify-mode-toggle],[data-studify-soulseek-banner],[data-studify-soulseek-popover]"));
        return (label.includes("download") || label.includes("offline")) &&
          inNativeMain && !studifyOwned &&
          !/studify|switch to|back|forward|home|search|library/.test(label);
      }).sort((left, right) => {
        const score = (node) => {
          const label = shared.normalize(shared.labelOf(node));
          return (/^download\b|^remove download\b/.test(label) ? 10 : 0) +
            (node.matches && node.matches("[data-testid*='download' i]") ? 5 : 0);
        };
        return score(right) - score(left);
      });
      const node = ensured && shared.visible(ensured) ? ensured : candidates[0] || null;
      const success = shared.interact(node, "click");
      global.__studifyLastDownloadAction = {
        success,
        target: node ? shared.labelOf(node).slice(0, 200) : "",
        targetLabel: node ? shared.labelOf(node) : "",
        source: "native-playlist-control",
        reason: success ? "" : "native-download-control-not-found"
      };
      return actionResult(success, "triggerDownload", context, global.__studifyLastDownloadAction);
    },
    captureDownloadIdempotencyBaseline(payload, context) {
      const backend = global.__studifyBackendClient;
      const job = backend && typeof backend.getDownloadJobState === "function"
        ? backend.getDownloadJobState()
        : {};
      const summaries = context.shared.cacheSummaries();
      global.__studifyDownloadIdempotencyBaseline = {
        jobId: job.lastJob && job.lastJob.jobId || "",
        audioCount: summaries.reduce((total, item) => total + Number(item.audioTrackCount || 0), 0),
        playlistCount: summaries.length
      };
      return actionResult(true, "captureDownloadIdempotencyBaseline", context, global.__studifyDownloadIdempotencyBaseline);
    },
    studifyOpenProfileMenu(payload, context) {
      return actionResult(false, "studifyOpenProfileMenu", context, {
        reason: "spotify-private-profile-menu-unsupported",
        replacementAction: "studifyOpenSoulseekSetup"
      });
    },
    studifyOpenSoulseekSetup(payload, context) {
      const anchor = global.document.querySelector("[data-studify-soulseek-profile-row='true'],[data-studify-soulseek-banner='true']");
      const patch = global.__studifyReactPatch;
      if (patch && typeof patch.openSoulseekPopover === "function") {
        patch.openSoulseekPopover(anchor);
        return actionResult(true, "studifyOpenSoulseekSetup", context);
      }
      return actionResult(context.shared.interact(anchor, "click"), "studifyOpenSoulseekSetup", context, {
        reason: anchor ? "" : "soulseek-anchor-not-found"
      });
    },
    studifyTriggerManagedSoulseekBootstrap(payload, context) {
      const setup = global.document.querySelector("[data-studify-soulseek-bootstrap='true']");
      return actionResult(context.shared.interact(setup, "click"), "studifyTriggerManagedSoulseekBootstrap", context, {
        reason: setup ? "" : "managed-soulseek-setup-control-not-found"
      });
    }
  };

  const pass = (value, expected) => ({ pass: Boolean(value), expected });
  const assertions = {
    studifyDownloadCanaryStartsClean(payload, state) {
      const wanted = modules.shared.normalize(payload.playlist || payload.playlistName);
      const playlist = state.studifyDownloadCachePlaylistSummaries.find((item) =>
        !wanted || modules.shared.normalize(item.name).includes(wanted));
      return pass(
        state.studifyMode === "online" &&
          (!playlist || Number(playlist.audioTrackCount || 0) === 0) &&
          state.studifyOnlinePendingDownloadMarkerCount === 0 &&
          state.studifyOnlineDownloadedMarkerCount === 0 &&
          state.studifyPlaylistDownloadControlState === "idle",
        "authorized playlist starts online with no cached audio, pending marker, downloaded marker, or completed control"
      );
    },
    studifyDownloadRowsVisiblyPending(payload, state) {
      const requiredMarkers = Math.max(Number(payload.minIcons || 0), Number(payload.expectedTracks || 1));
      return pass(
        state.studifyMode === "online" &&
          state.studifyOnlinePendingDownloadMarkerCount >= requiredMarkers &&
          state.studifyPlaylistDownloadControlState === "downloading" &&
          /downloading/i.test(state.studifyPlaylistDownloadControlLabel),
        "target rows and the playlist control visibly report Downloading while the Soulseek job is active"
      );
    },
    studifyDownloadJobPhaseHistoryComplete(payload, state) {
      const required = Array.isArray(payload.phases) && payload.phases.length
        ? payload.phases
        : ["queued", "preflight", "exporting_metadata", "searching", "downloading", "converting", "mapping", "completed"];
      const history = (state.studifyBackendDownloadJobHistory || []).map((entry) => String(entry && entry.phase || ""));
      let cursor = -1;
      const ordered = required.every((phase) => {
        cursor = history.indexOf(phase, cursor + 1);
        return cursor >= 0;
      });
      return pass(ordered, "download job records every required phase in order");
    },
    studifyPlaylistDownloadControlCompleted(payload, state) {
      return pass(
        state.studifyMode === "online" &&
          state.studifyPlaylistDownloadControlState === "downloaded" &&
          /downloaded/i.test(state.studifyPlaylistDownloadControlLabel),
        "playlist Download control visibly becomes Downloaded after mapping and indexing"
      );
    },
    studifyDownloadTargetReal(payload, state) {
      const target = modules.shared.normalize(`${state.studifyDownloadActionTarget} ${state.studifyDownloadActionTargetLabel}`);
      return pass(state.studifyDownloadActionSuccess && /download|offline/.test(target) && !/back|forward|home|search|library/.test(target),
        "download action targets a native playlist download control");
    },
    studifyDownloadIntercepted(payload, state) {
      return pass(state.studifyDownloadInterceptorInstalled && state.studifyDownloadInterceptCount > 0 &&
        modules.shared.normalize(state.studifyDownloadInterceptMessage) === "backend download requested",
      "Studify intercepts the native playlist download control");
    },
    studifyBackendDownloadHandleCompleted(payload, state) {
      const wanted = modules.shared.normalize(payload.playlist || payload.playlistName);
      const playlist = state.studifyDownloadCachePlaylistSummaries.find((item) => !wanted || modules.shared.normalize(item.name).includes(wanted));
      const requiredAudio = Math.max(Number(payload.minAudio || 0), Number(payload.expectedTracks || 1));
      const result = pass(
        state.studifyBackendClientInstalled &&
          /:\/\/(\[::1\]|localhost|127\.0\.0\.1):8000\/download$/i.test(state.studifyBackendDownloadRequestTargetUrl) &&
          !state.studifyBackendDownloadRequestSpotifyTokenSent && state.studifyBackendDownloadStatus === "completed" &&
          (!Number(payload.expectedTracks || 0) || state.studifyBackendDownloadTrackCount === Number(payload.expectedTracks)) &&
          Boolean(state.studifyBackendDownloadCacheImportedAt) && Boolean(playlist && playlist.audioTrackCount >= requiredAudio),
        "download-handle completes without a Spotify bearer token and imports schema-v3 audio cache"
      );
      const status = String(state.studifyBackendDownloadStatus || state.studifyBackendDownloadJobPhase || "");
      if (!result.pass && ["audio_incomplete", "failed", "needs_auth"].includes(status)) {
        result.terminalFailure = true;
        result.actual = {
          status,
          lastErrorCode: String(state.studifyBackendDownloadLastErrorCode || ""),
          expectedAudioCount: requiredAudio,
          actualAudioCount: Number(playlist && playlist.audioTrackCount || 0)
        };
      }
      return result;
    },
    studifyDownloadedAudioCacheContainsPlaylist(payload, state) {
      const wanted = modules.shared.normalize(payload.playlist || payload.playlistName);
      const requiredAudio = Math.max(Number(payload.minAudio || 0), Number(payload.expectedTracks || 1));
      return pass(state.studifyDownloadCachePlaylistSummaries.some((item) =>
        (!wanted || modules.shared.normalize(item.name).includes(wanted)) && item.audioTrackCount >= requiredAudio),
      "schema-v3 cache contains the requested playlist and local audio");
    },
    studifyDownloadIdempotent(payload, state) {
      const baseline = state.studifyDownloadIdempotencyBaseline || {};
      return pass(
        Boolean(baseline.jobId) &&
          state.studifyBackendDownloadStatus === "completed" &&
          Boolean(state.studifyBackendDownloadJobId) &&
          state.studifyBackendDownloadJobId !== baseline.jobId &&
          state.studifyBackendDownloadRequestedDownloadCount === 0 &&
          state.studifyBackendDownloadAlreadyDownloadedCount >= Number(payload.minAlreadyDownloaded || 1) &&
          state.studifyDownloadCacheTotalAudioCount === Number(baseline.audioCount || 0) &&
          state.studifyDownloadCachePlaylistSummaries.length === Number(baseline.playlistCount || 0),
        "a repeated click reuses the same identity, file, and schema mapping"
      );
    },
    studifyDownloadCacheHasPlaylists(payload, state) {
      const wanted = (payload.playlists || []).map(modules.shared.normalize).filter(Boolean);
      const names = state.studifyDownloadCachePlaylistNames.map(modules.shared.normalize);
      return pass(wanted.length > 0 && wanted.every((name) => names.includes(name)) &&
        new Set(state.studifyDownloadCachePlaylistKeys).size >= wanted.length,
      "schema-v3 cache contains distinct entries for every requested playlist");
    },
    studifyPlaylistScrollCaptureCompleted(payload, state) {
      return pass(state.studifyPlaylistScrollCaptureInstalled && state.studifyPlaylistScrollCaptureStatus === "completed" &&
        state.studifyPlaylistScrollCaptureRowCount > Number(payload.minRows || 0),
      "native Spotify playlist capture completes with track rows");
    },
    studifyOnlineDownloadIconsBesideArtists(payload, state) {
      const markers = modules.shared.queryVisible("[data-studify-download-marker='downloaded']");
      const correctlyPlaced = markers.filter((marker) => {
        const row = marker.closest("[data-testid='tracklist-row'],[role='row']");
        if (!row || marker.closest("a[href*='/track/'],[data-testid='internal-track-link']")) return false;
        const cells = Array.from(row.querySelectorAll("[role='gridcell'],[role='cell']"));
        return !cells.length || marker.closest("[role='gridcell'],[role='cell']") !== cells[0];
      });
      const requiredMarkers = Math.max(Number(payload.minIcons || 0), Number(payload.expectedTracks || 1));
      return pass(correctlyPlaced.length >= requiredMarkers, "online downloaded markers sit beside row metadata");
    },
    studifyOfflinePlaylistFullyDownloaded(payload, state) {
      const wanted = modules.shared.normalize(payload.playlist || payload.playlistName);
      const playlist = state.studifyDownloadCachePlaylistSummaries.find((item) =>
        !wanted || modules.shared.normalize(item.name).includes(wanted));
      const expectedTracks = Number(payload.expectedTracks || 1);
      return pass(
        state.studifyMode === "offline" &&
          Boolean(playlist) &&
          Number(playlist.trackCount || 0) === expectedTracks &&
          Number(playlist.audioTrackCount || 0) === expectedTracks &&
          state.studifyLocalFilesMappedCount >= expectedTracks,
        "offline playlist is fully downloaded in schema v3 and mapped into Spotify Local Files"
      );
    },
    studifyOfflineDownloadIconsBesideArtists(payload, state) {
      const requiredMarkers = Math.max(Number(payload.minIcons || 0), Number(payload.expectedTracks || 1));
      return pass(state.studifyMode === "offline" &&
        state.studifyOfflineDownloadIconArtistPlacementCount >= requiredMarkers &&
        state.studifyOfflineDownloadIconCellPlacementCount === 0,
      "offline downloaded markers remain on native row metadata surfaces");
    },
    studifySoulseekSetupBannerVisible(payload, state) {
      return pass(state.studifyMode === "online" && state.studifySoulseekBannerVisible, "managed downloader setup banner is visible online");
    },
    studifySoulseekProfileMenuRowVisible(payload, state) {
      const text = modules.shared.normalize(state.studifySoulseekProfileRowText);
      return pass(state.studifyMode === "online" && state.studifySoulseekProfileMenuVisible &&
        state.studifySoulseekProfileSectionVisible && state.studifySoulseekProfileRowVisible &&
        text.includes("downloader") && !text.includes("password") && !text.includes("username"),
      "Spotify profile menu contains the managed downloader row without credential controls");
    },
    studifySoulseekManagedSetupControlsVisible(payload, state) {
      return pass(state.studifyMode === "online" && state.studifySoulseekPopoverVisible &&
        state.studifySoulseekCredentialInputsAbsent && state.studifySoulseekBootstrapButtonVisible &&
        state.studifySoulseekStatusVisible,
      "managed downloader setup exposes status and retry without credential controls");
    },
    studifySoulseekManagedReady(payload, state) {
      return pass(state.studifyMode === "online" && state.studifySoulseekReady &&
        state.studifySoulseekToolState === "ready" && state.studifySoulseekIdentityState === "ready" &&
        state.studifySoulseekCredentialInputsAbsent,
      "managed downloader and private identity are ready without credential controls");
    },
    studifySoulseekManagedFailureVisible(payload, state) {
      const text = modules.shared.normalize(`${state.studifySoulseekStatusText} ${state.studifySoulseekAuthLastError}`);
      return pass(state.studifyMode === "online" && state.studifySoulseekPopoverVisible && !state.studifySoulseekReady &&
        (state.studifySoulseekStatusState === "failed" || Boolean(state.studifySoulseekLastErrorCode)) &&
        Boolean(text),
      "managed downloader setup produces a visible stable failure without exposing credentials");
    }
  };

  modules.downloadCacheSoulseek = { actions, assertions };
})(window);
