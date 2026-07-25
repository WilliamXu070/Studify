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
      // Spotify's native tri-state checkbox is authoritative:
      // false = Off, true = Repeat Context, mixed = Repeat One.
      if (checked === "mixed" || /disable repeat one|repeat one on/.test(label)) return "one";
      if (checked === "true" || /enable repeat one|repeat context/.test(label)) return "context";
      if (checked === "false" || /^enable repeat$/.test(label)) return "off";
      if (/disable repeat/.test(label)) return "one";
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
    const librarySelection = signal.librarySelection ||
      safeCall(global.__studifyNativeLibrarySelectionGuard, "getState", {});
    const localFiles = safeCall(global.__studifyNativeLocalFiles, "getState", {});
    const connectAdapter = global.__studifyNativeConnectOwnership ||
      global.__studifyNativeConnect ||
      global.__studifyConnectOwnership ||
      null;
    const connect = safeCall(connectAdapter, "getState", {});
    const connectDevices = Array.isArray(connect.devices) ? connect.devices : [];
    const connectLocal = connect.localDevice ||
      connect.local ||
      connectDevices.find((device) => device && device.isLocal === true) ||
      {};
    const connectRemote = connect.remoteDevice ||
      connect.remote ||
      connectDevices.find((device) => device && device.isLocal !== true) ||
      {};
    const connectVirtual = connect.virtual || connect.harnessState || {};
    const connectVirtualScenario = connect.virtualScenario || connectVirtual.scenario || {};
    const connectVirtualPlayback = connect.virtualRemotePlayback || connectVirtual.remotePlayback || {};
    const connectSemanticDiagnostics = global.__studifyConnectSemanticDiagnostics || {};
    const connectToken = connect.localOwnerToken || connect.ownerToken || {};
    const connectActiveOwner = String(connect.activeOwner || connect.owner || "none").toLowerCase();
    const connectLocalOnline = connectLocal.online != null
      ? connectLocal.online === true
      : connectLocal.isOnline != null
        ? connectLocal.isOnline === true
        : connect.localOnline === true || connectVirtualScenario.localOnline === true;
    const connectRemoteOnline = connectRemote.online != null
      ? connectRemote.online === true
      : connectRemote.isOnline != null
        ? connectRemote.isOnline === true
        : connect.remoteOnline === true || connectVirtualScenario.remoteOnline === true;
    const connectLocalReachable = connectLocal.reachable != null
      ? connectLocal.reachable === true
      : connectLocal.isReachable != null
        ? connectLocal.isReachable === true
        : connect.localReachable === true || (
          connectLocalOnline &&
          connectVirtualScenario.localOnline !== false &&
          connectLocal.isAvailable !== false
        );
    const connectRemoteReachable = connectRemote.reachable != null
      ? connectRemote.reachable === true
      : connectRemote.isReachable != null
        ? connectRemote.isReachable === true
        : connect.remoteReachable === true || (
          connectRemoteOnline &&
          connectVirtualScenario.remoteOnline !== false &&
          connectRemote.isAvailable !== false
        );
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
    const spotifyPlayerApi = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.PlayerAPI || null;
    let playerApiState = null;
    let playerItem = null;
    let playerIsPaused = null;
    let playerIsBuffering = false;
    let playerIsPlaying = false;
    let playerVolume = null;
    try {
      const candidate = spotifyPlayerApi && typeof spotifyPlayerApi.getState === "function"
        ? spotifyPlayerApi.getState()
        : null;
      playerApiState = candidate && typeof candidate.then !== "function" ? candidate : null;
    }
    catch (_) {}
    try {
      const candidateVolume = spotifyPlayer && typeof spotifyPlayer.getVolume === "function"
        ? spotifyPlayer.getVolume()
        : spotifyPlayer && spotifyPlayer.data && spotifyPlayer.data.volume;
      playerVolume = Number.isFinite(Number(candidateVolume)) ? Number(candidateVolume) : null;
    }
    catch (_) {}
    try { playerItem = playerApiState && playerApiState.item || spotifyPlayer && spotifyPlayer.data && spotifyPlayer.data.item || null; } catch (_) {}
    try {
      if (playerApiState && typeof playerApiState.isPaused === "boolean") playerIsPaused = playerApiState.isPaused;
      else if (spotifyPlayer && spotifyPlayer.data && typeof spotifyPlayer.data.isPaused === "boolean") playerIsPaused = spotifyPlayer.data.isPaused;
      else if (spotifyPlayer && typeof spotifyPlayer.isPlaying === "function") playerIsPaused = !Boolean(spotifyPlayer.isPlaying());
    }
    catch (_) {}
    try {
      playerIsBuffering = playerApiState && typeof playerApiState.isBuffering === "boolean"
        ? playerApiState.isBuffering
        : Boolean(spotifyPlayer && spotifyPlayer.data && spotifyPlayer.data.isBuffering === true);
    }
    catch (_) {}
    const playerItemUri = String(playerItem && (playerItem.uri || playerItem.link) || localFiles.activeLocalUri || "");
    const playerAvailabilityRestriction = String(playerItem && playerItem.metadata && playerItem.metadata.availability_restrictions || "");
    const unavailableLocalPlayerItem = /^spotify:local(?::|$)/.test(playerItemUri) &&
      /local_file_not_found|not_available|unavailable|restricted/i.test(playerAvailabilityRestriction);
    playerIsPlaying = Boolean(
      playerItemUri &&
      playerIsPaused === false &&
      !playerIsBuffering &&
      !unavailableLocalPlayerItem
    );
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
      studifyOfflineSignalTiming: Object.assign({}, signal.timing || {}),
      studifyNativeOfflineEventCount: Number(signalCounts.nativeOfflineEvents || 0),
      studifyNativeOnlineEventCount: Number(signalCounts.nativeOnlineEvents || 0),
      studifySuppressedOfflineEventCount: Number(signalCounts.suppressedOfflineEvents || 0),
      studifyOfflineEventSuppressionReason: String(signal.lastOfflineEventSuppressionReason || ""),
      studifyLibrarySelectionGuardInstalled: Boolean(global.__studifyNativeLibrarySelectionGuard),
      studifyLibrarySelectionStatus: String(librarySelection.status || ""),
      studifyLibrarySelectionSettleStartedAt: Number(librarySelection.settleStartedAt || 0),
      studifyLibrarySelectionSettledAt: Number(librarySelection.settledAt || 0),
      studifyLibrarySelectionSettleDurationMs: Number(librarySelection.settleDurationMs || 0),
      studifyLibrarySelectionSettleInspectionCount: Number(librarySelection.settleInspectionCount || 0),
      studifyLibrarySelectionPreFilters: Array.isArray(librarySelection.preSelectedFilters) ? librarySelection.preSelectedFilters.slice() : [],
      studifyLibrarySelectionCurrentFilters: Array.isArray(librarySelection.currentSelectedFilters) ? librarySelection.currentSelectedFilters.slice() : [],
      studifyLibrarySelectionDownloadedWasSelected: librarySelection.downloadedWasSelected === true,
      studifyLibrarySelectionAutoDownloadedDetected: librarySelection.autoDownloadedDetected === true,
      studifyLibrarySelectionRestorationAttempts: Number(librarySelection.restorationAttempts || 0),
      studifyLibrarySelectionSuccessfulRestorations: Number(librarySelection.successfulRestorations || 0),
      studifyLibrarySelectionUserDownloadedSelectionChanged: librarySelection.userDownloadedSelectionChanged === true,
      studifyLibrarySelectionNativeOfflineHomeObserved: librarySelection.nativeOfflineHomeObserved === true,
      studifyLibrarySelectionBeforeOfflineUris: Array.isArray(librarySelection.beforeOfflineUris) ? librarySelection.beforeOfflineUris.slice() : [],
      studifyLibrarySelectionAfterOfflineUris: Array.isArray(librarySelection.afterOfflineUris) ? librarySelection.afterOfflineUris.slice() : [],
      studifyLibrarySelectionMissingAfterOfflineUris: Array.isArray(librarySelection.missingAfterOfflineUris) ? librarySelection.missingAfterOfflineUris.slice() : [],
      studifyLibrarySelectionFailureReason: String(librarySelection.lastFailureReason || ""),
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
      studifyNativeLocalVisibleRowCount: Number(localFiles.visibleNativeRowCount || 0),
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
      studifyLocalFilesMappingGeneration: Number(localFiles.mappingGeneration || 0),
      studifyLocalFilesMappingCacheFingerprint: String(localFiles.mappingCacheFingerprint || ""),
      studifyLocalFilesMappingSource: String(localFiles.mappingSource || ""),
      studifyLocalFilesMappingReadyAt: Number(localFiles.mappingReadyAt || 0),
      studifyLocalFilesPerformance: Object.assign({}, localFiles.performance || {}),
      studifyLocalFilesFolderRescanCount: Number(localFiles.folderRescanCount || 0),
      studifyLocalFilesRestrictionObservedAt: String(localFiles.restrictionObservedAt || ""),
      studifyLocalFilesPresentationAppliedAt: String(localFiles.presentationAppliedAt || ""),
      studifyLocalFilesCurrentPlaylistUri: String(localFiles.currentPlaylistUri || ""),
      studifyLocalFilesCurrentPlaylistKind: String(localFiles.currentPlaylistKind || ""),
      studifyLocalFilesCurrentTrackCount: Number(localFiles.currentTrackCount || 0),
      studifyLocalFilesQueueSourceUris: Array.isArray(localFiles.queueSourceUris) ? localFiles.queueSourceUris.slice() : [],
      studifyLocalFilesNativeRoutePrepared: localFiles.nativeRoutePrepared === true,
      studifyLocalFilesActivePlaylistUri: String(localFiles.activePlaylistUri || ""),
      studifyLocalFilesPreviousActivePlaylistUri: String(localFiles.previousActivePlaylistUri || ""),
      studifyLocalFilesActiveSourceTrackUri: String(localFiles.activeSourceTrackUri || ""),
      studifyLocalFilesActiveSourceTitle: activeSourceTitleNode && activeSourceTitleNode.textContent || "",
      studifyLocalFilesActiveLocalUri: String(localFiles.activeLocalUri || ""),
      studifyLocalFilesActiveDurationMs: Number(localFiles.activeDurationMs || 0),
      studifyLocalFilesActiveArtworkIdentity: String(localFiles.activeArtworkIdentity || ""),
      studifyLocalFilesActiveArtworkUrl: String(localFiles.activeArtworkUrl || ""),
      studifyLocalFilesContextUri: String(localFiles.lastContextUri || ""),
      studifyLocalFilesPreviousQueueSourceUris: Array.isArray(localFiles.previousQueueSourceUris) ? localFiles.previousQueueSourceUris.slice() : [],
      studifyLocalFilesLastQueueSourceUris: Array.isArray(localFiles.lastQueueSourceUris) ? localFiles.lastQueueSourceUris.slice() : [],
      studifyLocalFilesPreviousQueueFingerprint: String(localFiles.previousQueueFingerprint || ""),
      studifyLocalFilesActiveQueueFingerprint: String(localFiles.activeQueueFingerprint || ""),
      studifyLocalFilesContextSwitchCount: Number(localFiles.contextSwitchCount || 0),
      studifyLocalFilesLastContextSwitchFrom: String(localFiles.lastContextSwitchFrom || ""),
      studifyLocalFilesLastContextSwitchTo: String(localFiles.lastContextSwitchTo || ""),
      studifyLocalFilesSelectedQueuePosition: Number(localFiles.selectedQueuePosition || 0),
      studifyLocalFilesTargetPredecessorSourceUri: String(localFiles.targetPredecessorSourceUri || ""),
      studifyLocalFilesRestartPositionMs: localFiles.restartPositionMs == null ? null : Number(localFiles.restartPositionMs),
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
      studifyLocalFilesPlayerAvailabilityRestriction: playerAvailabilityRestriction,
      studifyLocalFilesPlayerIsPaused: playerIsPaused,
      studifyLocalFilesPlayerIsBuffering: playerIsBuffering,
      studifyLocalFilesPlayerIsPlaying: playerIsPlaying,
      studifyConnectInstalled: Boolean(connectAdapter),
      studifyConnectStatus: String(connect.status || ""),
      studifyConnectPolicy: String(connect.policy || connect.connectPolicy || ""),
      studifyConnectHarness: String(connect.harness || connect.connectHarness || (connect.virtualSessionActive ? "Virtual" : "None")),
      studifyConnectHarnessActive: connect.virtualSessionActive === true || connectVirtual.active === true || connect.harnessActive === true,
      studifyConnectTestSessionId: String(connect.testSessionId || connectVirtual.sessionId || ""),
      studifyConnectActiveOwner: connectActiveOwner,
      studifyConnectSettledOwner: String(connect.settledOwner || connect.reconnectWinner || connectActiveOwner),
      studifyConnectOnlineOwnerCount: Number(connect.onlineOwnerCount != null
        ? connect.onlineOwnerCount
        : ["local", "remote"].filter((owner) =>
          connectActiveOwner === owner &&
          (owner === "local" ? connectLocalOnline && connectLocalReachable : connectRemoteOnline && connectRemoteReachable)
        ).length),
      studifyConnectLocalDeviceId: String(connectLocal.id || connect.localDeviceId || connectVirtualScenario.localDeviceId || ""),
      studifyConnectLocalVisible: connectLocal.visible !== false && connectLocal.isVisible !== false && connectLocal.isAvailable !== false,
      studifyConnectLocalOnline: connectLocalOnline,
      studifyConnectLocalReachable: connectLocalReachable,
      studifyConnectRemoteDeviceId: String(connectRemote.id || connect.remoteDeviceId || connectVirtualScenario.remoteDeviceId || ""),
      studifyConnectRemoteName: String(connectRemote.name || connect.remoteName || ""),
      studifyConnectRemoteVisible: connectRemote.visible !== false && connectRemote.isVisible !== false && connectRemote.isAvailable !== false,
      studifyConnectRemoteOnline: connectRemoteOnline,
      studifyConnectRemoteReachable: connectRemoteReachable,
      studifyConnectIsolationConfirmed: connect.isolationConfirmed === true || connect.nativeIsolationConfirmed === true,
      studifyConnectIsolationStrategy: String(connect.isolationStrategy || ""),
      studifyConnectLocalOwnerTokenDeviceId: String(connectToken.deviceId || ""),
      studifyConnectLocalOwnerTokenPlaybackId: String(connectToken.playbackId || ""),
      studifyConnectLocalOwnerTokenSessionId: String(connectToken.sessionId || ""),
      studifyConnectLocalPlaybackId: String(connect.localPlaybackId || connectLocal.playbackId || connectVirtualScenario.localPlaybackId || ""),
      studifyConnectLocalSessionId: String(connect.localSessionId || connectLocal.sessionId || connectVirtualScenario.localSessionId || ""),
      studifyConnectRemotePlaybackId: String(connect.remotePlaybackId || connectRemote.playbackId || connectVirtualScenario.remotePlaybackId || ""),
      studifyConnectRemoteSessionId: String(connect.remoteSessionId || connectRemote.sessionId || connectVirtualScenario.remoteSessionId || ""),
      studifyConnectLocalPlaybackState: String(connect.localPlaybackState || connectLocal.playbackState || (playerIsPlaying ? "playing" : playerIsPaused === true ? "paused" : "stopped")),
      studifyConnectRemotePlaybackState: String(connect.remotePlaybackState || connectRemote.playbackState ||
        (connectVirtualPlayback.playing === true ? "playing" : connectVirtualPlayback.paused === true ? "paused" : "stopped")),
      studifyConnectTransferCount: Number(connect.transferCount || connect.transferSuccessCount || 0),
      studifyConnectTransferRequestCount: Number(connect.transferRequestCount || 0) + Number(connect.virtualTransferCount || 0),
      studifyConnectTransportCount: Number(connect.transportCount || connect.localTransportCount || connect.transportValidationCount || 0),
      studifyConnectRemoteTransportCount: Number(connect.remoteTransportCount || 0),
      studifyConnectIgnoredRemoteEventCount: Number(connect.ignoredRemoteEventCount != null
        ? connect.ignoredRemoteEventCount
        : typeof connect.ignoredRemoteEvents === "number"
          ? connect.ignoredRemoteEvents
          : 0),
      studifyConnectRejectedTransferCount: Number(connect.rejectedTransferCount || connectSemanticDiagnostics.rejectedTransferCount || 0),
      studifyConnectStaleTokenRejectCount: Number(connect.staleTokenRejectCount || connect.staleSessionRejectionCount || 0),
      studifyConnectIndependentSessionCount: Number(connect.independentSessionCount || (
        connect.isolationConfirmed === true &&
        connectVirtualScenario.localOnline === false &&
        connectVirtualScenario.remoteOnline === false ? 2 : 0
      )),
      studifyConnectCrossSessionMutationCount: Number(connect.crossSessionMutationCount || 0),
      studifyConnectFailureReason: String(connect.failureReason || connect.lastFailureReason ||
        connectSemanticDiagnostics.lastResult && connectSemanticDiagnostics.lastResult.failureReason || ""),
      spotifyNativeNowPlayingText: nativeNowPlayingNode && shared.labelOf(nativeNowPlayingNode) || "",
      spotifyNativeBottomTitle: String(spotifyBottomTitleNode && spotifyBottomTitleNode.textContent || ""),
      spotifyNativeBottomArtist: String(spotifyBottomArtistNode && spotifyBottomArtistNode.textContent || ""),
      spotifyNativeBottomText: String(spotifyBottom && spotifyBottom.textContent || ""),
      spotifyNativeBottomArtworkSrc: String(spotifyBottomArtworkNode && (spotifyBottomArtworkNode.currentSrc || spotifyBottomArtworkNode.src) || ""),
      spotifyNativeBottomArtworkNaturalWidth: Number(spotifyBottomArtworkNode && spotifyBottomArtworkNode.naturalWidth || 0),
      spotifyNativeBottomArtworkNaturalHeight: Number(spotifyBottomArtworkNode && spotifyBottomArtworkNode.naturalHeight || 0),
      spotifyNativeBottomDurationText: String(spotifyBottomDurationNode && spotifyBottomDurationNode.textContent || ""),
      spotifyNativeBottomProgressValue: Number(spotifyBottomProgressNode && (spotifyBottomProgressNode.getAttribute("aria-valuenow") || spotifyBottomProgressNode.value) || 0),
      spotifyNativeVolume: playerVolume,
      spotifyNativeShuffleControlCount: spotifyShuffleControls.length,
      spotifyNativeShuffleState: nativeToggleState(spotifyShuffleControls.length === 1 ? spotifyShuffleControls[0] : null, "shuffle"),
      spotifyNativeRepeatControlCount: spotifyRepeatControls.length,
      spotifyNativeRepeatState: nativeToggleState(spotifyRepeatControls.length === 1 ? spotifyRepeatControls[0] : null, "repeat"),
      spotifyNativeRepeatAria: spotifyRepeatControls.length === 1
        ? String(spotifyRepeatControls[0].getAttribute("aria-label") || spotifyRepeatControls[0].getAttribute("title") || "")
        : "",
      spotifyNativeRepeatChecked: spotifyRepeatControls.length === 1
        ? String(spotifyRepeatControls[0].getAttribute("aria-checked") || "")
        : "",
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

  modules.stateProbe = { probe, nativeToggleState };
})(window);
