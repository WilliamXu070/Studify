(function installStudifySemanticStateProbe(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.stateProbe) return;

  function safeCall(target, name, fallback) {
    try {
      return target && typeof target[name] === "function" ? target[name]() : fallback;
    }
    catch (_) {
      return fallback;
    }
  }

  function probe() {
    const shared = modules.shared;
    const document = global.document;
    const shell = global.__studifyOfflineShell || null;
    const modeStore = global.__studifyModeStore || null;
    const signal = safeCall(global.__studifyOfflineSignal, "getState", {});
    const playback = safeCall(shell, "getPlaybackSnapshot", {});
    const shellState = safeCall(shell, "getState", { playlist: {}, tracks: [] });
    const rowsStatus = safeCall(shell, "getNativePlaylistRowsStatus", {});
    const adapterStatus = safeCall(shell, "getAdapterStatus", global.__studifyOfflineAdapterStatus || {});
    const offlineEntry = safeCall(shell, "getOfflineEntryPlaybackStatus", global.__studifyOfflineEntryPlaybackStatus || {});
    const onlineEntry = safeCall(shell, "getOnlineEntryPlaybackStatus", global.__studifyOnlineEntryPlaybackStatus || {});
    const mode = safeCall(modeStore, "get", "online");
    const rows = Array.from(document.querySelectorAll("[data-studify-track-row='true']"));
    const playableRows = rows.filter((row) => row.getAttribute("data-studify-track-playable") === "true");
    const unavailableRows = rows.filter((row) => row.getAttribute("data-studify-track-playable") === "false");
    const selectedRows = rows.filter((row) => row.getAttribute("data-studify-selected") === "true");
    const selectedRow = selectedRows[0] || null;
    const rowHost = document.querySelector("[data-studify-native-playlist-rows='true']");
    const bottomHost = document.querySelector("[data-studify-native-bottom-player='true']");
    const rightHost = document.querySelector("[data-studify-native-right-panel='true']");
    const leftHost = document.querySelector("[data-testid='Root__nav-bar'],[data-testid='left-sidebar'],nav[aria-label='Your Library'],.Root__nav-bar");
    const topHost = document.querySelector("[data-testid='global-nav-bar'],[data-testid='top-bar'],header,.Root__top-bar");
    const spotifyBottom = document.querySelector("[data-testid='now-playing-bar'],.Root__now-playing-bar,footer");
    const toggle = document.querySelector("[data-studify-mode-toggle]");
    const toggleStyle = toggle && global.getComputedStyle ? global.getComputedStyle(toggle) : null;
    const heading = shared.queryVisible(["main h1", "h1"])[0] || null;
    const allTrackRows = shared.trackRows();
    const playPause = shared.choose(shared.selectors.playPause);
    const scrollCapture = global.__studifyPlaylistScrollCapture || null;
    const scrollSnapshot = scrollCapture && (scrollCapture.lastSnapshot || safeCall(scrollCapture, "getSnapshot", null));
    const interceptor = global.__studifyDownloadInterceptor || null;
    const downloadEvent = interceptor && interceptor.lastEvent || global.__studifyDownloadInterceptorLastEvent || null;
    const backend = global.__studifyBackendClient || null;
    const download = safeCall(backend, "getDownloadJobState", {});
    const soulseek = safeCall(backend, "getSoulseekAuthState", global.__studifySoulseekAuth || {});
    const cacheSummaries = shared.cacheSummaries();
    const onlineMarkers = shared.queryVisible("[data-studify-download-marker]");
    const offlineMarkers = rows.flatMap((row) => Array.from(row.querySelectorAll("[data-studify-download-marker],[data-studify-offline-download-icon]"))).filter(shared.visible);
    const soulseekPopover = document.querySelector("[data-studify-soulseek-popover='true']");
    const soulseekStatus = document.querySelector("[data-studify-soulseek-status='true']");
    const soulseekInteraction = Object.assign({}, global.__studifySoulseekInputDragProbe || {});
    if (soulseekPopover && soulseekInteraction.before && soulseekPopover.getBoundingClientRect) {
      const current = soulseekPopover.getBoundingClientRect();
      soulseekInteraction.movedX = Math.round(current.left - Number(soulseekInteraction.before.left || current.left));
      soulseekInteraction.movedY = Math.round(current.top - Number(soulseekInteraction.before.top || current.top));
    }
    const bodyText = String(document.body && document.body.innerText || "");
    const title = selectedRow && selectedRow.getAttribute("data-studify-track-title") || "";
    const bottomTitle = bottomHost && bottomHost.getAttribute("data-studify-native-bottom-title") || "";
    const rightTitle = rightHost && rightHost.getAttribute("data-studify-current-track-title") || "";
    const nextPreviousBaseline = global.__studifyNextPrevBaseline || {};
    const progressBaseline = global.__studifyProgressBaseline || {};

    return {
      readyState: document.readyState,
      runtimeMode: global.__spotxLabRuntimeMode || "",
      studifyMode: mode,
      title: document.title || "",
      spotifyPageHeading: heading && heading.textContent || "",
      playlistRowCount: allTrackRows.length,
      spotifyLeftLibraryVisible: shared.visible(leftHost),
      spotifyTopChromeVisible: shared.visible(topHost),
      spotifyBottomPlayerVisible: shared.visible(spotifyBottom),
      spotifyPlayPauseAria: playPause && (playPause.getAttribute("aria-label") || playPause.getAttribute("title")) || "",
      currentTrack: playPause && (bottomTitle || shared.labelOf(shared.choose(shared.selectors.nowPlaying))) || "",
      isPlaying: playPause ? shared.normalize(shared.labelOf(playPause)).includes("pause") : null,
      studifyModeStoreInstalled: Boolean(modeStore),
      studifyOfflineShellInstalled: Boolean(shell),
      studifyOfflineShellVisible: mode === "offline" && Boolean(adapterStatus.ok),
      studifyModeToggleVisible: shared.visible(toggle),
      studifyModeToggleMode: toggle && toggle.getAttribute("data-studify-mode") || mode,
      studifyModeToggleBackgroundColor: toggleStyle && toggleStyle.backgroundColor || "",
      studifyOfflineSignalInstalled: Boolean(global.__studifyOfflineSignal),
      studifyOfflineSignalActive: signal.active === true,
      studifyOfflineSignalNavigatorOnline: signal.navigatorOnline,
      navigatorOnline: global.navigator ? global.navigator.onLine !== false : true,
      spotifyOfflineMode: signal.spotifyOfflineMode === true || global.__spotifyOfflineMode === true,
      spotxNativeOfflineMode: signal.nativeOfflineMode === true || global.__spotxNativeOfflineMode === true,
      studifyAdapterReady: adapterStatus.ok === true,
      studifyAdapterFailures: adapterStatus.failures || [],
      studifyNativePlaylistRowsSubjugated: Boolean(rowHost && rowHost.getAttribute("data-studify-subjugated") === "track-rows"),
      studifyTrackRowsUsingNativeHost: Boolean(rowHost),
      studifyNativePlaylistRowsMappedCount: Number(rowsStatus.mappedCount || rows.length || 0),
      studifyNativePlaylistRowsSubjugatedCount: rows.length,
      legacyReplacementSurfaceVisible: Boolean(document.querySelector("#studify-offline-root,[data-studify-offline-root],[data-studify-seeded-playlist],[data-studify-offline-shell='true']")),
      studifyNativeMappedRowCount: rows.length,
      studifyNativePlayableRowCount: playableRows.length,
      studifyNativeUnavailableRowCount: unavailableRows.length,
      studifyOfflineSelectedRowCount: selectedRows.length,
      studifyOfflineSelectedTrackTitle: title,
      studifyOfflineNowPlayingTitle: bottomTitle,
      studifyOfflineNowPlayingArtist: bottomHost && bottomHost.getAttribute("data-studify-native-bottom-artist") || "",
      studifyOfflineRightPanelTitle: rightTitle,
      studifyOfflineRightPanelArtist: rightHost && rightHost.getAttribute("data-studify-current-track-artists") || "",
      studifyOfflinePlaybackCurrentTrackKey: playback.currentTrackKey || "",
      studifyOfflinePlaybackSelectedTrackKey: playback.selectedTrackKey || "",
      studifyOfflinePlaybackCurrentTrackTitle: playback.currentTrackTitle || "",
      studifyOfflinePlaybackCurrentTrackArtists: playback.currentTrackArtists || "",
      studifyOfflinePlaybackQueueIndex: Number(playback.queueIndex == null ? -1 : playback.queueIndex),
      studifyOfflinePlaybackQueueTrackCount: Number(playback.queueTrackCount || 0),
      studifyOfflinePlaybackPlayableTrackCount: Number(playback.playableTrackCount || 0),
      studifyOfflinePlaybackShuffleEnabled: playback.shuffleEnabled === true,
      studifyOfflinePlaybackRepeatMode: playback.repeatMode || "off",
      studifyOfflinePlaybackLastAction: playback.lastAction || "",
      studifyOfflinePlaybackNativeBridgeLastAction: playback.nativeBridgeLastAction || "",
      studifyOfflinePlaybackIsPlaying: playback.isPlaying === true,
      studifyOfflinePlaybackAudioPaused: playback.audioPaused !== false,
      studifyOfflinePlaybackAudioSrc: playback.audioSrc || "",
      studifyOfflinePlaybackAudioError: playback.audioError || "",
      studifyOfflinePlaybackAudioCurrentTimeMs: Number(playback.audioCurrentTimeMs || 0),
      studifyOfflinePlaybackAudioVolume: Number(playback.audioVolume == null ? 1 : playback.audioVolume),
      studifyOfflineNextPrevBaselineKey: String(nextPreviousBaseline.key || ""),
      studifyOfflineNextPrevBaselineTitle: String(nextPreviousBaseline.title || ""),
      studifyOfflineProgressBaselineTrackKey: String(progressBaseline.trackKey || ""),
      studifyOfflineProgressBaselineCurrentTimeMs: Number(progressBaseline.currentTimeMs || 0),
      studifyNativeBottomPlayerSubjugatedCount: document.querySelectorAll("[data-studify-subjugated='bottom-player']").length,
      studifyNativeBottomPlayerOfflineAttrCount: document.querySelectorAll("[data-studify-native-bottom-player='true']").length,
      studifyNativeBottomPlayerDisabledAttrCount: document.querySelectorAll("[data-studify-native-bottom-disabled]").length,
      studifyNativeBottomPlayerKeyboardTrapCount: document.querySelectorAll("[data-studify-native-bottom-keyboard-trap]").length,
      studifyOfflineBottomPlayerProgressVisible: shared.visible(document.querySelector("[data-studify-native-bottom-progress='true']")),
      studifyOfflineBottomPlayerVolumeVisible: shared.visible(document.querySelector("[data-studify-native-bottom-volume='true']")),
      studifyOfflineEntryPlaybackInferredPlaying: offlineEntry.inferredPlaying === true,
      studifyOfflineEntryPlaybackPauseAttempted: offlineEntry.pauseAttempted === true,
      studifyOfflineEntryPlaybackNativeButtonClicked: offlineEntry.nativeButtonClicked === true,
      studifyOfflineEntryPlaybackDomMediaPausedCount: Number(offlineEntry.domMediaPausedCount || 0),
      studifyOnlineEntryPlaybackWasPlaying: onlineEntry.wasPlaying === true,
      studifyOnlineEntryPlaybackStopAttempted: onlineEntry.stopAttempted === true,
      spotifyContentUnavailableVisible: shared.normalize(bodyText).includes("this content is not available"),
      studifyDownloadCachePlaylistSummaries: cacheSummaries,
      studifyDownloadCachePlaylistNames: cacheSummaries.map((item) => item.name),
      studifyDownloadCachePlaylistKeys: cacheSummaries.map((item) => item.key),
      studifyDownloadCachePlaylistCount: cacheSummaries.length,
      studifyDownloadCacheAudioTrackCount: cacheSummaries.reduce((sum, item) => sum + item.audioTrackCount, 0),
      studifyPlaylistScrollCaptureInstalled: Boolean(scrollCapture),
      studifyPlaylistScrollCaptureStatus: scrollCapture && scrollCapture.status || "",
      studifyPlaylistScrollCaptureRowCount: Number(scrollCapture && scrollCapture.rowCount || scrollSnapshot && scrollSnapshot.rowCount || 0),
      studifyPlaylistScrollCaptureSource: scrollSnapshot && scrollSnapshot.source || "spotify-dom-scroll",
      studifyDownloadInterceptorInstalled: Boolean(interceptor),
      studifyDownloadInterceptCount: Number(interceptor && interceptor.interceptCount || downloadEvent && 1 || 0),
      studifyDownloadInterceptMessage: downloadEvent && (downloadEvent.message || downloadEvent.reason) || "",
      studifyDownloadInterceptPlaylistHref: downloadEvent && downloadEvent.playlistHref || "",
      studifyDownloadActionSuccess: Boolean(global.__studifyLastDownloadAction && global.__studifyLastDownloadAction.success),
      studifyDownloadActionTarget: global.__studifyLastDownloadAction && global.__studifyLastDownloadAction.target || "",
      studifyDownloadActionTargetLabel: global.__studifyLastDownloadAction && global.__studifyLastDownloadAction.targetLabel || "",
      studifyBackendClientInstalled: Boolean(backend),
      studifyBackendDownloadStatus: download.status || "",
      studifyBackendDownloadResultOk: Boolean(download.lastResult && download.lastResult.ok),
      studifyBackendDownloadAudioCount: Number(download.lastResult && (download.lastResult.audioCount || download.lastResult.downloadedAudioCount) || 0),
      studifyBackendDownloadCacheImportedAt: download.cacheImportedAt || "",
      studifyBackendDownloadRequestTargetUrl: download.lastRequest && (download.lastRequest.targetUrl || download.lastRequest.url) || "",
      studifyBackendDownloadRequestSpotifyTokenSent: Boolean(download.lastRequest && download.lastRequest.spotifyTokenSent),
      studifyBackendDownloadRequestPlaylistName: download.lastRequest && (download.lastRequest.playlistName || download.lastRequest.playlist && download.lastRequest.playlist.name) || "",
      studifyOnlineDownloadMarkerCount: onlineMarkers.length,
      studifyOfflineDownloadIconArtistPlacementCount: offlineMarkers.length,
      studifyOfflineDownloadIconCellPlacementCount: 0,
      studifySoulseekBannerVisible: shared.visible(document.querySelector("[data-studify-soulseek-banner='true']")),
      studifySoulseekProfileMenuVisible: Boolean(document.querySelector("[role='menu']")),
      studifySoulseekProfileSectionVisible: shared.visible(document.querySelector("[data-studify-soulseek-profile-section='true']")),
      studifySoulseekProfileRowVisible: shared.visible(document.querySelector("[data-studify-soulseek-profile-row='true']")),
      studifySoulseekProfileRowText: document.querySelector("[data-studify-soulseek-profile-row='true']")?.textContent || "",
      studifySoulseekPopoverVisible: shared.visible(soulseekPopover),
      studifySoulseekUsernameInputVisible: shared.visible(document.querySelector("[data-studify-soulseek-username='true']")),
      studifySoulseekPasswordInputVisible: shared.visible(document.querySelector("[data-studify-soulseek-password='true']")),
      studifySoulseekOpenClientButtonVisible: shared.visible(document.querySelector("[data-studify-soulseek-open-client='true']")),
      studifySoulseekVerifyButtonVisible: shared.visible(document.querySelector("[data-studify-soulseek-verify='true']")),
      studifySoulseekStatusVisible: shared.visible(soulseekStatus),
      studifySoulseekStatusText: soulseekStatus && soulseekStatus.textContent || "",
      studifySoulseekStatusState: soulseek.status || "",
      studifySoulseekAuthConnected: soulseek.connected === true,
      studifySoulseekAuthLastError: soulseek.lastError || "",
      studifySoulseekInputDragProbe: soulseekInteraction,
      studifyOnlineDownloadMarkers: onlineMarkers.length,
      studifyOfflinePlaylistName: shellState.playlist && shellState.playlist.name || ""
    };
  }

  modules.stateProbe = { probe };
})(window);
