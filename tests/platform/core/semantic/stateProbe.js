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

  function numericOpacity(style) {
    const value = Number(style && style.opacity);
    return Number.isFinite(value) ? value : 1;
  }

  function canonicalColor(value) {
    const text = String(value || "").trim().toLowerCase().replace(/\s+/g, "");
    const short = text.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
    if (short) {
      return `rgb(${parseInt(short[1] + short[1], 16)},${parseInt(short[2] + short[2], 16)},${parseInt(short[3] + short[3], 16)})`;
    }
    const full = text.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    if (full) {
      return `rgb(${parseInt(full[1], 16)},${parseInt(full[2], 16)},${parseInt(full[3], 16)})`;
    }
    return text.replace(/^rgba\((\d+),(\d+),(\d+),1\)$/, "rgb($1,$2,$3)");
  }

  function controlState(node) {
    const label = String(node && (node.getAttribute("aria-label") || node.getAttribute("title")) || "").toLowerCase();
    if (label.includes("pause")) return "pause";
    if (label.includes("play")) return "play";
    return "unknown";
  }

  function normalizedArtists(item) {
    const artists = item && (item.artists || item.artist) || [];
    return (Array.isArray(artists) ? artists : [artists]).map((artist) =>
      typeof artist === "string" ? artist : String(artist && artist.name || "")
    ).filter(Boolean);
  }

  function itemArtwork(item) {
    const candidates = [
      item && item.imageUrl,
      item && item.image_url,
      item && item.metadata && (item.metadata.image_url || item.metadata.imageUrl),
      item && item.images && item.images[0] && item.images[0].url,
      item && item.covers && item.covers[0] && item.covers[0].url,
      item && item.album && item.album.images && item.album.images[0] && item.album.images[0].url
    ];
    return String(candidates.find(Boolean) || "");
  }

  function itemDurationMs(item) {
    const value = Number(item && (item.durationMs || item.duration || item.lengthMs) ||
      item && item.metadata && (item.metadata.duration_ms || item.metadata.durationMs) || 0);
    return Number.isFinite(value) ? value : 0;
  }

  function nativeToggleState(node, kind) {
    if (!node) return "missing";
    const label = String(node.getAttribute("aria-label") || node.getAttribute("title") || "").toLowerCase();
    const pressed = node.getAttribute("aria-pressed");
    const checked = node.getAttribute("aria-checked");
    if (kind === "shuffle") {
      if (/disable shuffle|shuffle on/.test(label) || pressed === "true" || checked === "true") return "on";
      if (/enable shuffle|shuffle off/.test(label) || pressed === "false" || checked === "false") return "off";
    }
    if (kind === "repeat") {
      if (/disable repeat one|repeat one on/.test(label)) return "one";
      if (/disable repeat|repeat context/.test(label)) return "context";
      if (/enable repeat one/.test(label)) return "context";
      if (/enable repeat/.test(label)) return "off";
    }
    return "unknown";
  }

  function mountedPlaylistPrimaryButtons(document, shared) {
    const main = document.querySelector("[data-testid='playlist-page'],[data-testid='main-view-container'],main,[role='main']");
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

  function declaredPlaylistTrackCount(document, heading) {
    const main = document.querySelector("[data-testid='playlist-page'],[data-testid='main-view-container'],main,[role='main']");
    if (!main) return 0;
    let text = String(main.innerText || main.textContent || "").replace(/\s+/g, " ").trim();
    const headingText = String(heading && heading.textContent || "").replace(/\s+/g, " ").trim();
    if (headingText) {
      const headingIndex = text.toLowerCase().indexOf(headingText.toLowerCase());
      if (headingIndex >= 0) text = text.slice(headingIndex + headingText.length);
    }
    const match = text.match(/\b([0-9][0-9,]*)\s+(?:songs?|tracks?)\b/i);
    return match ? Number(match[1].replace(/,/g, "")) : 0;
  }

  function nativeRowPresentation(row) {
    const presentationSelector = [
      ".main-trackList-rowSectionStart > :not([data-encore-id='buttonTertiary'])",
      ".main-trackList-rowSectionIndex > :not([data-encore-id='buttonTertiary'])",
      ".main-trackList-rowSectionVariable > :not([data-encore-id='buttonTertiary'])",
      ".main-trackList-rowSectionEnd > :not([data-encore-id='buttonTertiary'])"
    ].join(",");
    const descendants = Array.from(row.querySelectorAll(presentationSelector));
    const styles = descendants.map((node) => global.getComputedStyle ? global.getComputedStyle(node) : null);
    const rowStyle = global.getComputedStyle ? global.getComputedStyle(row) : null;
    const control = row.querySelector("button[aria-label*='play' i],button[aria-label*='pause' i]");
    const controlStyle = control && global.getComputedStyle ? global.getComputedStyle(control) : null;
    const title = row.querySelector(".main-trackList-rowMainContentTitle,a[href*='/track/'],[data-testid='internal-track-link']");
    const marker = row.querySelector(".main-trackList-rowMarker");
    const titleStyle = title && global.getComputedStyle ? global.getComputedStyle(title) : null;
    const markerStyle = marker && global.getComputedStyle ? global.getComputedStyle(marker) : null;
    // Spotify scopes theme variables below documentElement in some desktop
    // builds. Read the inherited value from the row first, where the rule is
    // actually applied, and retain the root lookup only as a fallback.
    const rowAccentRaw = rowStyle && typeof rowStyle.getPropertyValue === "function"
      ? rowStyle.getPropertyValue("--text-bright-accent")
      : "";
    const rootStyle = global.getComputedStyle ? global.getComputedStyle(global.document.documentElement) : null;
    let accentRaw = rowAccentRaw;
    if (!accentRaw && rootStyle && typeof rootStyle.getPropertyValue === "function") {
      accentRaw = rootStyle.getPropertyValue("--text-bright-accent");
    }
    const accentColor = canonicalColor(accentRaw);
    const titleColor = canonicalColor(titleStyle && titleStyle.color);
    const markerColor = canonicalColor(markerStyle && markerStyle.color);
    const fullyVisible = descendants.length > 0 && styles.every((style) =>
      numericOpacity(style) >= 0.95 && (!style || (style.visibility !== "hidden" && style.display !== "none"))
    );
    const dim = numericOpacity(rowStyle) <= 0.55 || styles.some((style) => numericOpacity(style) <= 0.55);
    const inert = !control || control.hasAttribute("disabled") || control.getAttribute("aria-disabled") === "true" ||
      Boolean(controlStyle && controlStyle.pointerEvents === "none");
    return {
      sourceTrackUri: String(row.getAttribute("data-studify-native-local-source-uri") || ""),
      playable: row.getAttribute("data-studify-native-local-playable") === "true",
      playing: row.getAttribute("data-studify-native-local-playing") === "true",
      paused: row.getAttribute("data-studify-native-local-paused") === "true",
      descendantCount: descendants.length,
      visibleDescendantCount: styles.filter((style) => numericOpacity(style) >= 0.95).length,
      fullyVisible,
      dim,
      inert,
      controlAria: String(control && (control.getAttribute("aria-label") || control.getAttribute("title")) || ""),
      controlState: controlState(control),
      titleColor,
      markerColor,
      accentColor,
      accent: Boolean(accentColor && titleColor === accentColor && markerColor === accentColor)
    };
  }

  function probe() {
    const shared = modules.shared;
    const document = global.document;
    const shell = global.__studifyOfflineShell || null;
    const modeStore = global.__studifyModeStore || null;
    const signal = safeCall(global.__studifyOfflineSignal, "getState", {});
    const signalCounts = signal.counts || {};
    const localFiles = safeCall(global.__studifyNativeLocalFiles, "getState", {});
    const validatedMappings = Array.isArray(localFiles.validatedMappings) ? localFiles.validatedMappings : [];
    const validatedMappingCount = Number(localFiles.validatedMappingCount == null
      ? validatedMappings.length
      : localFiles.validatedMappingCount);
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
    const catalog = safeCall(backend, "getOfflineCatalogState", {});
    const download = safeCall(backend, "getDownloadJobState", {});
    const soulseek = safeCall(backend, "getSoulseekAuthState", global.__studifySoulseekAuth || {});
    const cacheSummaries = shared.cacheSummaries();
    const onlineMarkers = shared.queryVisible("[data-studify-download-marker]");
    const onlinePendingMarkers = onlineMarkers.filter((marker) => marker.getAttribute("data-studify-download-marker") === "pending");
    const onlineDownloadedMarkers = onlineMarkers.filter((marker) => marker.getAttribute("data-studify-download-marker") === "downloaded");
    const offlineMarkers = rows.flatMap((row) => Array.from(row.querySelectorAll("[data-studify-download-marker],[data-studify-offline-download-icon]"))).filter(shared.visible);
    const downloadControl = document.querySelector("[data-studify-download-control='true']");
    const soulseekPopover = document.querySelector("[data-studify-soulseek-popover='true']");
    const soulseekStatus = document.querySelector("[data-studify-soulseek-status='true']");
    const bodyText = String(document.body && document.body.innerText || "");
    const title = selectedRow && selectedRow.getAttribute("data-studify-track-title") || "";
    const bottomTitle = bottomHost && bottomHost.getAttribute("data-studify-native-bottom-title") || "";
    const rightTitle = rightHost && rightHost.getAttribute("data-studify-current-track-title") || "";
    const nextPreviousBaseline = global.__studifyNextPrevBaseline || {};
    const progressBaseline = global.__studifyProgressBaseline || {};
    const currentRoute = (() => {
      try {
        const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
        return String(history && history.location && (history.location.pathname || history.location.href) || global.location && global.location.href || "");
      }
      catch (_) {
        return String(global.location && global.location.href || "");
      }
    })();
    const studifyOwnedReplacementSurfaceSelector = [
      "#studify-offline-root",
      "[data-studify-offline-root]",
      "[data-studify-offline-shell='true']",
      "[data-studify-seeded-playlist]",
      "[data-studify-track-row='true']",
      "[data-studify-native-playlist-rows='true']",
      "[data-studify-native-bottom-player='true']",
      "[data-studify-native-right-panel='true']"
    ].join(",");
    const studifyOwnedReplacementSurfaceCount = document.querySelectorAll(studifyOwnedReplacementSurfaceSelector).length;
    const nativeEnhancedRows = Array.from(document.querySelectorAll("[data-studify-native-local-row='true']"));
    const nativeLocalPlayableRows = nativeEnhancedRows.filter((row) => row.getAttribute("data-studify-native-local-playable") === "true");
    const nativeLocalUnavailableRows = nativeEnhancedRows.filter((row) => row.getAttribute("data-studify-native-local-playable") === "false");
    const nativeLocalPlayingRows = nativeEnhancedRows.filter((row) => row.getAttribute("data-studify-native-local-playing") === "true");
    const nativeLocalPausedRows = nativeEnhancedRows.filter((row) => row.getAttribute("data-studify-native-local-paused") === "true");
    const nativeLocalRowPresentation = nativeEnhancedRows.map(nativeRowPresentation);
    const playablePresentation = nativeLocalRowPresentation.filter((row) => row.playable);
    const unavailablePresentation = nativeLocalRowPresentation.filter((row) => !row.playable);
    const activePresentation = nativeLocalRowPresentation.find((row) => row.sourceTrackUri === localFiles.activeSourceTrackUri) || null;
    const playlistHeaderButtons = mountedPlaylistPrimaryButtons(document, shared);
    const playlistHeaderButton = playlistHeaderButtons.length === 1 ? playlistHeaderButtons[0] : null;
    const spotifyPlayer = global.Spicetify && global.Spicetify.Player || null;
    let playerItem = null;
    let playerIsPlaying = false;
    try { playerItem = spotifyPlayer && spotifyPlayer.data && spotifyPlayer.data.item || null; } catch (_) {}
    try {
      playerIsPlaying = Boolean(spotifyPlayer && typeof spotifyPlayer.isPlaying === "function"
        ? spotifyPlayer.isPlaying()
        : spotifyPlayer && spotifyPlayer.data && spotifyPlayer.data.isPaused === false);
    }
    catch (_) {}
    const playerItemUri = String(playerItem && (playerItem.uri || playerItem.link) || localFiles.activeLocalUri || "");
    const activeSourceRow = nativeEnhancedRows.find((row) => row.getAttribute("data-studify-native-local-source-uri") === localFiles.activeSourceTrackUri) || null;
    const activeSourceTitleNode = activeSourceRow && activeSourceRow.querySelector("a[href*='/track/'],[data-testid='internal-track-link'],[dir='auto']");
    const nativeNowPlayingNode = shared.choose(shared.selectors.nowPlaying);
    const spotifyBottomTitleNode = spotifyBottom && spotifyBottom.querySelector("[data-testid='context-item-info-title'],[data-testid='nowplaying-track-link'],a[href*='/track/']");
    const spotifyBottomArtistNode = spotifyBottom && spotifyBottom.querySelector("[data-testid='context-item-info-artist'],[data-testid='nowplaying-artist'],a[href*='/artist/']");
    const spotifyBottomArtworkNode = spotifyBottom && spotifyBottom.querySelector("img");
    const spotifyBottomDurationNode = spotifyBottom && spotifyBottom.querySelector("[data-testid='playback-duration'],[data-testid='playback-position'] + div,.playback-bar__progress-time:last-child");
    const spotifyBottomProgressNode = spotifyBottom && spotifyBottom.querySelector("[data-testid='playback-progressbar'],[data-testid='progress-bar'],[role='slider'][aria-label*='seek' i]");
    const spotifyShuffleControls = spotifyBottom ? shared.queryVisible([
      "[data-testid='control-button-shuffle']",
      "button[aria-label*='shuffle' i]"
    ], spotifyBottom) : [];
    const spotifyRepeatControls = spotifyBottom ? shared.queryVisible([
      "[data-testid='control-button-repeat']",
      "button[aria-label*='repeat' i]"
    ], spotifyBottom) : [];
    let playerProgressMs = 0;
    try {
      playerProgressMs = Number(spotifyPlayer && typeof spotifyPlayer.getProgress === "function"
        ? spotifyPlayer.getProgress()
        : spotifyPlayer && spotifyPlayer.data && spotifyPlayer.data.progress || 0);
    }
    catch (_) {}
    const nativeAvailabilityNodes = Array.from(document.querySelectorAll("[aria-disabled='true'],button:disabled,[data-testid='tracklist-row'],[role='row'][aria-rowindex],nav a[href*='/playlist/']"));
    const nativeAvailabilitySignature = nativeAvailabilityNodes.slice(0, 100).map((node) => {
      const style = global.getComputedStyle ? global.getComputedStyle(node) : null;
      return {
        tag: String(node.tagName || "").toLowerCase(),
        disabled: node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true",
        opacity: style && style.opacity || "",
        pointerEvents: style && style.pointerEvents || "",
        href: String(node.getAttribute("href") || "").replace(/[?#].*$/, "")
      };
    });

    return {
      readyState: document.readyState,
      currentRoute: currentRoute,
      helperFingerprint: String(global.__studifyHelperFingerprint || ""),
      runtimeMode: global.__spotxLabRuntimeMode || "",
      studifyMode: mode,
      title: document.title || "",
      spotifyPageHeading: heading && heading.textContent || "",
      playlistRowCount: allTrackRows.length,
      playlistDeclaredTrackCount: declaredPlaylistTrackCount(document, heading),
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
      studifyOfflineSignalPhysicalOnline: signal.physicalOnline,
      studifyOfflineSignalTransitionSequence: Number(signal.transitionSequence || 0),
      studifyNativeOfflineEventCount: Number(signalCounts.nativeOfflineEvents || 0),
      studifyNativeOnlineEventCount: Number(signalCounts.nativeOnlineEvents || 0),
      studifySuppressedOfflineEventCount: Number(signalCounts.suppressedOfflineEvents || 0),
      studifyOfflineEventSuppressionReason: String(signal.lastOfflineEventSuppressionReason || ""),
      studifyBlockedFetchCount: Number(signalCounts.blockedFetch || 0),
      studifyBlockedXhrCount: Number(signalCounts.blockedXhr || 0),
      studifyBlockedWebSocketCount: Number(signalCounts.blockedWebSocket || 0),
      studifyActiveRemoteFetchCount: Number(signal.activeRemoteFetchCount || 0),
      studifyActiveRemoteXhrCount: Number(signal.activeRemoteXhrCount || 0),
      studifyActiveRemoteSocketCount: Number(signal.activeRemoteSocketCount || 0),
      studifyRemoteUrlBlockedByPolicy: Boolean(global.__studifyOfflineSignal && global.__studifyOfflineSignal.isBlockedRemoteUrl("https://example.invalid/studify-probe")),
      studifyLocalUrlBlockedByPolicy: Boolean(global.__studifyOfflineSignal && global.__studifyOfflineSignal.isBlockedRemoteUrl("http://127.0.0.1:43879/health")),
      studifyXpuiShellBlockedByPolicy: Boolean(global.__studifyOfflineSignal && global.__studifyOfflineSignal.isBlockedRemoteUrl("https://xpui.app.spotify.com/assets/app.js")),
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
      studifyOwnedOfflineSurfaceCount: studifyOwnedReplacementSurfaceCount,
      studifyOwnedReplacementSurfaceCount: studifyOwnedReplacementSurfaceCount,
      studifyNativeEnhancedRowCount: nativeEnhancedRows.length,
      studifyNativeLocalPlayableRowCount: nativeLocalPlayableRows.length,
      studifyNativeLocalUnavailableRowCount: nativeLocalUnavailableRows.length,
      studifyNativeLocalPlayingRowCount: nativeLocalPlayingRows.length,
      studifyNativeLocalPausedRowCount: nativeLocalPausedRows.length,
      studifyNativeLocalFullyVisiblePlayableRowCount: playablePresentation.filter((row) => row.fullyVisible).length,
      studifyNativeLocalDimUnavailableRowCount: unavailablePresentation.filter((row) => row.dim).length,
      studifyNativeLocalInertUnavailableRowCount: unavailablePresentation.filter((row) => row.inert).length,
      studifyNativeLocalActiveAccentRowCount: activePresentation && activePresentation.accent ? 1 : 0,
      studifyNativeLocalActiveRowControlAria: activePresentation && activePresentation.controlAria || "",
      studifyNativeLocalActiveRowControlState: activePresentation && activePresentation.controlState || "unknown",
      studifyNativeLocalRowPresentation: nativeLocalRowPresentation,
      studifyNativeLocalPlaylistHeaderControlCount: playlistHeaderButtons.length,
      studifyNativeLocalPlaylistHeaderControlAria: playlistHeaderButton && (playlistHeaderButton.getAttribute("aria-label") || playlistHeaderButton.getAttribute("title")) || "",
      studifyNativeLocalPlaylistHeaderControlState: controlState(playlistHeaderButton),
      studifyNativeLocalAdapterFullyVisiblePlayableRowCount: Number(localFiles.fullyVisiblePlayableRowCount || 0),
      studifyNativeLocalAdapterActiveAccentRowCount: Number(localFiles.activeAccentRowCount || 0),
      studifyNativeLocalAdapterPlaylistHeaderState: String(localFiles.playlistHeaderState || ""),
      studifyLocalFilesInstalled: Boolean(global.__studifyNativeLocalFiles),
      studifyLocalFilesStatus: String(localFiles.status || ""),
      studifyLocalFilesFolderPath: String(localFiles.folderPath || ""),
      studifyLocalFilesFolderRegistered: localFiles.folderRegistered === true,
      studifyLocalFilesEnabled: localFiles.localFilesEnabled === true,
      studifyLocalFilesEnabledByStudify: localFiles.localFilesEnabledByStudify === true,
      studifyLocalFilesIndexedCount: Number(localFiles.indexedCount || 0),
      studifyLocalFilesMappedCount: Number(localFiles.mappedCount || 0),
      studifyLocalFilesValidatedMappingCount: validatedMappingCount,
      studifyLocalFilesValidatedMappings: validatedMappings,
      studifyLocalFilesMappingInvalidatedCount: Number(localFiles.mappingInvalidatedCount || 0),
      studifyLocalFilesFolderRescanCount: Number(localFiles.folderRescanCount || 0),
      studifyLocalFilesRestrictionObservedAt: String(localFiles.restrictionObservedAt || ""),
      studifyLocalFilesPresentationAppliedAt: String(localFiles.presentationAppliedAt || ""),
      studifyLocalFilesCurrentPlaylistUri: String(localFiles.currentPlaylistUri || ""),
      studifyLocalFilesCurrentPlaylistKind: String(localFiles.currentPlaylistKind || ""),
      studifyLocalFilesCurrentTrackCount: Number(localFiles.currentTrackCount || 0),
      studifyLocalFilesQueueSourceUris: Array.isArray(localFiles.queueSourceUris) ? localFiles.queueSourceUris.slice() : [],
      studifyLocalFilesNativeRoutePrepared: localFiles.nativeRoutePrepared === true,
      studifyLocalFilesActivePlaylistUri: String(localFiles.activePlaylistUri || ""),
      studifyLocalFilesActiveSourceTrackUri: String(localFiles.activeSourceTrackUri || ""),
      studifyLocalFilesActiveSourceTitle: activeSourceTitleNode && activeSourceTitleNode.textContent || "",
      studifyLocalFilesActiveLocalUri: String(localFiles.activeLocalUri || ""),
      studifyLocalFilesContextUri: String(localFiles.lastContextUri || ""),
      studifyLocalFilesFailureReason: String(localFiles.lastFailureReason || ""),
      studifyLocalFilesLastActivationFailureReason: String(localFiles.lastActivationFailureReason || ""),
      studifyLocalFilesRefreshCount: Number(localFiles.refreshCount || 0),
      studifyLocalFilesIndexRequestCount: Number(localFiles.indexRequestCount || 0),
      studifyLocalFilesPlayRequestCount: Number(localFiles.playRequestCount || 0),
      studifyLocalFilesPauseRequestCount: Number(localFiles.pauseRequestCount || 0),
      studifyLocalFilesResumeRequestCount: Number(localFiles.resumeRequestCount || 0),
      studifyLocalFilesRemotePreflightPauseCount: Number(localFiles.remotePreflightPauseCount || 0),
      studifyLocalFilesDuplicateSuppressionCount: Number(localFiles.duplicateSuppressionCount || localFiles.duplicateSuppressedCount || 0),
      studifyLocalFilesLastActivationSurface: String(localFiles.lastActivationSurface || localFiles.activationSurface || ""),
      studifyLocalFilesLastTransportAction: String(localFiles.lastTransportAction || localFiles.lastActivationAction || ""),
      studifyLocalFilesLastActivationRouteBefore: String(localFiles.routeBeforeActivation || localFiles.lastActivationRouteBefore || ""),
      studifyLocalFilesLastActivationRouteAfter: String(localFiles.routeAfterActivation || localFiles.lastActivationRouteAfter || ""),
      studifyLocalFilesPlayerItemUri: playerItemUri,
      studifyLocalFilesPlayerItemTitle: String(playerItem && (playerItem.name || playerItem.title) || ""),
      studifyLocalFilesPlayerItemArtists: normalizedArtists(playerItem),
      studifyLocalFilesPlayerItemAlbum: String(playerItem && (typeof playerItem.album === "string" ? playerItem.album : playerItem.album && playerItem.album.name) || ""),
      studifyLocalFilesPlayerItemArtwork: itemArtwork(playerItem),
      studifyLocalFilesPlayerItemDurationMs: itemDurationMs(playerItem),
      studifyLocalFilesPlayerProgressMs: Number.isFinite(playerProgressMs) ? playerProgressMs : 0,
      studifyLocalFilesPlayerAvailabilityRestriction: String(playerItem && playerItem.metadata && playerItem.metadata.availability_restrictions || ""),
      studifyLocalFilesPlayerIsPlaying: playerIsPlaying,
      spotifyNativeNowPlayingText: nativeNowPlayingNode && shared.labelOf(nativeNowPlayingNode) || "",
      spotifyNativeBottomTitle: String(spotifyBottomTitleNode && spotifyBottomTitleNode.textContent || ""),
      spotifyNativeBottomArtist: String(spotifyBottomArtistNode && spotifyBottomArtistNode.textContent || ""),
      spotifyNativeBottomArtworkSrc: String(spotifyBottomArtworkNode && (spotifyBottomArtworkNode.currentSrc || spotifyBottomArtworkNode.src) || ""),
      spotifyNativeBottomArtworkNaturalWidth: Number(spotifyBottomArtworkNode && spotifyBottomArtworkNode.naturalWidth || 0),
      spotifyNativeBottomArtworkNaturalHeight: Number(spotifyBottomArtworkNode && spotifyBottomArtworkNode.naturalHeight || 0),
      spotifyNativeBottomDurationText: String(spotifyBottomDurationNode && spotifyBottomDurationNode.textContent || ""),
      spotifyNativeBottomProgressValue: Number(spotifyBottomProgressNode && (spotifyBottomProgressNode.getAttribute("aria-valuenow") || spotifyBottomProgressNode.value) || 0),
      spotifyNativeShuffleControlCount: spotifyShuffleControls.length,
      spotifyNativeShuffleState: nativeToggleState(spotifyShuffleControls.length === 1 ? spotifyShuffleControls[0] : null, "shuffle"),
      spotifyNativeRepeatControlCount: spotifyRepeatControls.length,
      spotifyNativeRepeatState: nativeToggleState(spotifyRepeatControls.length === 1 ? spotifyRepeatControls[0] : null, "repeat"),
      studifyOwnedHtmlAudioCount: document.querySelectorAll("audio[data-studify],audio[id*='studify' i],[data-studify-offline-root] audio").length,
      spotifyNativeUnavailableElementCount: nativeAvailabilitySignature.filter((entry) => entry.disabled || Number(entry.opacity) < 0.7 || entry.pointerEvents === "none").length,
      spotifyNativeAvailabilitySignature: nativeAvailabilitySignature,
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
      studifyOfflineCatalogStatus: String(catalog.status || ""),
      studifyOfflineCatalogFingerprint: String(catalog.fingerprint || ""),
      studifyOfflineCatalogPlaylistCount: Number(catalog.playlistCount || 0),
      studifyOfflineCatalogLikedSongsTrackCount: Number(catalog.likedSongsTrackCount || 0),
      studifyOfflineCatalogTrackCount: Number(catalog.trackCount || 0),
      studifyOfflineCatalogFullPlaylistCount: Number(catalog.fullPlaylistCount || 0),
      studifyOfflineCatalogPartialPlaylistCount: Number(catalog.partialPlaylistCount || 0),
      studifyOfflineCatalogEmptyPlaylistCount: Number(catalog.emptyPlaylistCount || 0),
      studifyOfflineCatalogLastSuccessfulSyncAt: String(catalog.lastSuccessfulSyncAt || ""),
      studifyOfflineCatalogFailureReason: String(catalog.failureReason || ""),
      studifyOfflineCatalogCases: Object.assign({}, global.__studifyOfflineCatalogCases || {}),
      studifyNativeLibraryCatalogSnapshots: Object.assign({}, global.__studifyNativeLibraryCatalogSnapshots || {}),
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
      studifyBackendDownloadJobId: download.lastJob && download.lastJob.jobId || "",
      studifyBackendDownloadJobPhase: download.lastJob && (download.lastJob.phase || download.lastJob.status) || "",
      studifyBackendDownloadJobHistory: download.lastJob && Array.isArray(download.lastJob.history) ? download.lastJob.history : [],
      studifyBackendDownloadLastErrorCode: download.lastResult && download.lastResult.lastErrorCode || "",
      studifyBackendDownloadAlreadyDownloadedCount: Number(download.lastResult && download.lastResult.alreadyDownloadedCount || 0),
      studifyBackendDownloadRequestedDownloadCount: Number(download.lastResult && download.lastResult.requestedDownloadCount || 0),
      studifyBackendDownloadTrackCount: Number(download.lastResult && download.lastResult.trackCount || 0),
      studifyBackendDownloadResultOk: Boolean(download.lastResult && download.lastResult.ok),
      studifyBackendDownloadAudioCount: Number(download.lastResult && (download.lastResult.audioCount || download.lastResult.downloadedAudioCount) || 0),
      studifyBackendDownloadCacheImportedAt: download.cacheImportedAt || "",
      studifyBackendDownloadRequestTargetUrl: download.lastRequest && (download.lastRequest.targetUrl || download.lastRequest.url) || "",
      studifyBackendDownloadRequestSpotifyTokenSent: Boolean(download.lastRequest && download.lastRequest.spotifyTokenSent),
      studifyBackendDownloadRequestPlaylistName: download.lastRequest && (download.lastRequest.playlistName || download.lastRequest.playlist && download.lastRequest.playlist.name) || "",
      studifyBackendDownloadRequestPlaylistRef: download.lastRequest && download.lastRequest.playlistRef || "",
      studifyDownloadIdempotencyBaseline: global.__studifyDownloadIdempotencyBaseline || null,
      studifyDownloadCacheTotalAudioCount: cacheSummaries.reduce((total, item) => total + Number(item.audioTrackCount || 0), 0),
      studifyOnlineDownloadMarkerCount: onlineMarkers.length,
      studifyOnlinePendingDownloadMarkerCount: onlinePendingMarkers.length,
      studifyOnlineDownloadedMarkerCount: onlineDownloadedMarkers.length,
      studifyPlaylistDownloadControlState: downloadControl && downloadControl.getAttribute("data-studify-download-state") || "",
      studifyPlaylistDownloadControlPhase: downloadControl && downloadControl.getAttribute("data-studify-download-phase") || "",
      studifyPlaylistDownloadControlLabel: downloadControl && (downloadControl.getAttribute("aria-label") || downloadControl.textContent) || "",
      studifyOfflineDownloadIconArtistPlacementCount: offlineMarkers.length,
      studifyOfflineDownloadIconCellPlacementCount: 0,
      studifySoulseekBannerVisible: shared.visible(document.querySelector("[data-studify-soulseek-banner='true']")),
      studifySoulseekProfileMenuVisible: Boolean(document.querySelector("[role='menu']")),
      studifySoulseekProfileSectionVisible: shared.visible(document.querySelector("[data-studify-soulseek-profile-section='true']")),
      studifySoulseekProfileRowVisible: shared.visible(document.querySelector("[data-studify-soulseek-profile-row='true']")),
      studifySoulseekProfileRowText: document.querySelector("[data-studify-soulseek-profile-row='true']")?.textContent || "",
      studifySoulseekPopoverVisible: shared.visible(soulseekPopover),
      studifySoulseekCredentialInputsAbsent: !soulseekPopover || !soulseekPopover.querySelector("input,[data-studify-soulseek-username],[data-studify-soulseek-password]"),
      studifySoulseekBootstrapButtonVisible: shared.visible(document.querySelector("[data-studify-soulseek-bootstrap='true']")),
      studifySoulseekStatusVisible: shared.visible(soulseekStatus),
      studifySoulseekStatusText: soulseekStatus && soulseekStatus.textContent || "",
      studifySoulseekStatusState: soulseek.status || "",
      studifySoulseekBootstrapMode: soulseek.mode || "",
      studifySoulseekReady: soulseek.ready === true,
      studifySoulseekToolState: soulseek.toolState || "",
      studifySoulseekIdentityState: soulseek.identityState || "",
      studifySoulseekLastErrorCode: soulseek.lastErrorCode || "",
      studifySoulseekAuthLastError: soulseek.lastError || "",
      studifyOnlineDownloadMarkers: onlineMarkers.length,
      studifyOfflinePlaylistName: shellState.playlist && shellState.playlist.name || ""
    };
  }

  modules.stateProbe = { probe };
})(window);
