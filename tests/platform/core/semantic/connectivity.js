(function installStudifySemanticConnectivity(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.connectivity) return;

  function currentRoute() {
    try {
      const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
      return String(history && history.location && (history.location.pathname || history.location.href) || global.location && global.location.href || "");
    }
    catch (_) {
      return String(global.location && global.location.href || "");
    }
  }

  function mainViewport(shared) {
    return shared.queryVisible([
      "[data-testid='main-view-container']",
      "[data-testid='main']",
      "[role='main']",
      "main"
    ]).find((node) => !node.closest("nav,header,footer,[data-testid='now-playing-bar']")) || null;
  }

  function hasStudifyOwnership(node) {
    let current = node;
    while (current && current.nodeType === 1) {
      // The document element carries global Studify mode/diagnostic attributes.
      // They describe the renderer and do not make Spotify-owned descendants
      // into Studify replacement surfaces.
      if (current === global.document.body || current === global.document.documentElement) break;
      if (/studify/i.test(String(current.id || ""))) return true;
      const attributes = Array.from(current.attributes || []);
      if (attributes.some((attribute) => /^data-studify(?:-|$)/i.test(attribute.name))) return true;
      current = current.parentElement;
    }
    return false;
  }

  function elementRecord(node) {
    if (!node || typeof node.getBoundingClientRect !== "function") return null;
    const rect = node.getBoundingClientRect();
    return {
      tag: String(node.tagName || "").toLowerCase(),
      text: String(node.innerText || node.textContent || "").replace(/\s+/g, " ").trim(),
      bounds: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      },
      studifyOwned: hasStudifyOwnership(node)
    };
  }

  function nativeOfflineViewport(shared) {
    const main = mainViewport(shared);
    if (!main) return { mounted: false, reason: "spotify-main-viewport-not-mounted" };
    const headings = shared.queryVisible(["h1", "[role='heading'][aria-level='1']", "[role='heading']"], main);
    const heading = headings.find((node) => /you(?:'|’)?re offline/i.test(String(node.innerText || node.textContent || ""))) || null;
    const messageCandidates = shared.queryVisible(["h2", "p", "[data-encore-id='text']", "span", "div"], main)
      .filter((node) => node !== heading && !node.contains(heading) && !(heading && heading.contains(node)))
      .map((node) => ({ node, text: String(node.innerText || node.textContent || "").replace(/\s+/g, " ").trim() }))
      .filter((entry) => entry.text.length >= 8 && entry.text.length <= 240)
      .filter((entry) => /\b(offline|internet|connection|connect|online|downloaded)\b/i.test(entry.text));
    const supporting = messageCandidates.find((entry) => !/^\s*you(?:'|’)?re offline\s*$/i.test(entry.text)) || null;
    const mainRecord = elementRecord(main);
    const headingRecord = elementRecord(heading);
    const supportingRecord = elementRecord(supporting && supporting.node);
    const centerX = mainRecord ? mainRecord.bounds.left + (mainRecord.bounds.width / 2) : 0;
    const headingCenterX = headingRecord ? headingRecord.bounds.left + (headingRecord.bounds.width / 2) : 0;
    const insideMain = (record) => Boolean(record && mainRecord &&
      record.bounds.left >= mainRecord.bounds.left &&
      record.bounds.right <= mainRecord.bounds.right &&
      record.bounds.top >= mainRecord.bounds.top &&
      record.bounds.bottom <= mainRecord.bounds.bottom);
    return {
      mounted: true,
      main: mainRecord,
      heading: headingRecord,
      supporting: supportingRecord,
      headingCentered: Boolean(headingRecord && mainRecord && Math.abs(headingCenterX - centerX) <= Math.max(80, mainRecord.bounds.width * 0.2)),
      headingInsideMain: insideMain(headingRecord),
      supportingInsideMain: insideMain(supportingRecord),
      spotifyOwned: Boolean(headingRecord && supportingRecord && !headingRecord.studifyOwned && !supportingRecord.studifyOwned),
      text: String(main.innerText || main.textContent || "").replace(/\s+/g, " ").trim().slice(0, 2000)
    };
  }

  function playbackFingerprint() {
    const player = global.Spicetify && global.Spicetify.Player;
    const playerApi = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.PlayerAPI;
    let apiState = null;
    let item = null;
    let paused = null;
    let buffering = false;
    let progress = 0;
    try {
      const candidate = playerApi && typeof playerApi.getState === "function" ? playerApi.getState() : null;
      apiState = candidate && typeof candidate.then !== "function" ? candidate : null;
    }
    catch (_) {}
    try { item = apiState && apiState.item || player && player.data && player.data.item || null; } catch (_) {}
    try {
      if (apiState && typeof apiState.isPaused === "boolean") paused = apiState.isPaused;
      else if (player && player.data && typeof player.data.isPaused === "boolean") paused = player.data.isPaused;
      else if (player && typeof player.isPlaying === "function") paused = !Boolean(player.isPlaying());
    }
    catch (_) {}
    try {
      buffering = apiState && typeof apiState.isBuffering === "boolean"
        ? apiState.isBuffering
        : Boolean(player && player.data && player.data.isBuffering === true);
    }
    catch (_) {}
    try { progress = player && typeof player.getProgress === "function" ? Number(player.getProgress() || 0) : Number(player && player.data && player.data.progress || 0); } catch (_) {}
    const itemUri = String(item && (item.uri || item.link) || "");
    const restriction = String(item && item.metadata && item.metadata.availability_restrictions || "");
    const unavailableLocalItem = /^spotify:local(?::|$)/.test(itemUri) &&
      /local_file_not_found|not_available|unavailable|restricted/i.test(restriction);
    return {
      itemUri,
      contextUri: String(
        apiState && apiState.context && apiState.context.uri ||
        player && player.data && player.data.context && player.data.context.uri ||
        ""
      ),
      playing: Boolean(itemUri && paused === false && !buffering && !unavailableLocalItem),
      paused,
      buffering,
      restriction,
      progressBucket: Math.floor(progress / 1000)
    };
  }

  function availabilitySignature() {
    const nodes = Array.from(global.document.querySelectorAll("[aria-disabled='true'],button:disabled,[data-testid='tracklist-row'],[role='row'][aria-rowindex],nav a[href*='/playlist/']"));
    return nodes.slice(0, 100).map((node) => {
      const style = global.getComputedStyle ? global.getComputedStyle(node) : null;
      return {
        tag: String(node.tagName || "").toLowerCase(),
        disabled: node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true",
        opacity: style && style.opacity || "",
        pointerEvents: style && style.pointerEvents || "",
        href: String(node.getAttribute("href") || "").replace(/[?#].*$/, "")
      };
    });
  }

  function normalizedAvailability(signature) {
    return (signature || []).map((entry) => [
      entry.tag,
      Boolean(entry.disabled),
      Number.isFinite(Number(entry.opacity)) ? Math.round(Number(entry.opacity) * 10) / 10 : entry.opacity,
      entry.pointerEvents,
      entry.href
    ]);
  }

  function nativeLibrarySelectionSnapshot() {
    const root = global.document.querySelector(
      "[role='grid'][aria-label='Your Library'],.main-yourLibraryX-libraryContainer"
    );
    if (!root) {
      return {
        mounted: false,
        selectedFilters: [],
        visibleUris: [],
        downloadedSelected: false
      };
    }
    const selectedFilters = Array.from(root.querySelectorAll("[data-encore-id='chip'][aria-label]"))
      .filter((node) => node.getAttribute("aria-checked") === "true" ||
        node.getAttribute("aria-pressed") === "true" ||
        node.getAttribute("aria-selected") === "true")
      .map((node) => String(node.getAttribute("aria-label") || node.textContent || "").trim())
      .filter(Boolean);
    const visibleUris = Array.from(root.querySelectorAll(
      "[role='row'],[aria-labelledby*='spotify:playlist:'],[aria-labelledby*='spotify:collection:tracks']"
    )).map((node) => {
      const identity = [
        node.getAttribute && node.getAttribute("aria-labelledby"),
        node.getAttribute && node.getAttribute("aria-describedby"),
        node.getAttribute && node.getAttribute("id"),
        node.getAttribute && node.getAttribute("data-uri")
      ].filter(Boolean).join(" ");
      const playlist = identity.match(/spotify:playlist:[A-Za-z0-9]{22}/);
      if (playlist) return playlist[0];
      if (/spotify:collection:tracks/.test(identity)) return "spotify:collection:tracks";
      return "";
    }).filter(Boolean);
    return {
      mounted: true,
      selectedFilters: Array.from(new Set(selectedFilters)),
      visibleUris: Array.from(new Set(visibleUris)),
      downloadedSelected: selectedFilters.some((label) => label.toLowerCase() === "downloaded")
    };
  }

  async function probeRemoteFetch() {
    try {
      await global.fetch("https://example.invalid/studify-connectivity-probe?ts=" + Date.now(), { cache: "no-store" });
      return { blocked: false, error: "" };
    }
    catch (error) {
      return { blocked: true, error: String(error && error.message || error) };
    }
  }

  async function probeLocalFetch() {
    try {
      const response = await global.fetch("http://127.0.0.1:43879/health?studify_connectivity_probe=" + Date.now(), { cache: "no-store" });
      return { reachable: Boolean(response && response.ok), status: Number(response && response.status || 0), error: "" };
    }
    catch (error) {
      return { reachable: false, status: 0, error: String(error && error.message || error) };
    }
  }

  function probeXhrBlock() {
    try {
      const xhr = new global.XMLHttpRequest();
      xhr.open("GET", "https://example.invalid/studify-xhr-probe?ts=" + Date.now());
      xhr.send();
      try { xhr.abort(); } catch (_) {}
      return { blocked: false, error: "" };
    }
    catch (error) {
      return { blocked: true, error: String(error && error.message || error) };
    }
  }

  function probeWebSocketBlock() {
    try {
      const socket = new global.WebSocket("wss://example.invalid/studify-websocket-probe");
      try { socket.close(); } catch (_) {}
      return { blocked: false, error: "" };
    }
    catch (error) {
      return { blocked: true, error: String(error && error.message || error) };
    }
  }

  const actions = {
    captureNativeLibrarySelectionState(payload, context) {
      const label = String(payload.label || "library-selection");
      const snapshot = Object.assign({
        capturedAt: new Date().toISOString(),
        label,
        route: currentRoute()
      }, nativeLibrarySelectionSnapshot());
      const snapshots = global.__studifyNativeLibrarySelectionSnapshots ||
        (global.__studifyNativeLibrarySelectionSnapshots = {});
      snapshots[label] = snapshot;
      return {
        success: snapshot.mounted,
        action: "captureNativeLibrarySelectionState",
        reason: snapshot.mounted ? "" : "spotify-native-library-not-mounted",
        snapshot,
        probe: context.probe()
      };
    },

    markConnectivityRoute(payload, context) {
      const route = currentRoute();
      global.__studifyConnectivityTransition = {
        routeBefore: route,
        markedAt: new Date().toISOString(),
        label: String(payload.label || "")
      };
      return { success: true, action: "markConnectivityRoute", routeBefore: route, probe: context.probe() };
    },

    captureNativeControl(payload, context) {
      const state = context.probe();
      const control = {
        capturedAt: new Date().toISOString(),
        label: String(payload.label || "native-control"),
        route: state.currentRoute,
        navigatorOnline: state.navigatorOnline,
        playlistRowCount: state.playlistRowCount,
        spotifyPageHeading: state.spotifyPageHeading,
        studifyOfflineSignalActive: state.studifyOfflineSignalActive,
        bodyText: String(global.document.body && global.document.body.innerText || "").replace(/\s+/g, " ").slice(0, 1000),
        unavailableElementCount: state.spotifyNativeUnavailableElementCount,
        availabilitySignature: availabilitySignature()
      };
      global.__studifyNativeConnectivityControl = control;
      return { success: true, action: "captureNativeControl", control, probe: state };
    },

    captureSpotifyHomeViewport(payload, context) {
      const state = context.probe();
      const viewport = nativeOfflineViewport(context.shared);
      const baseline = {
        capturedAt: new Date().toISOString(),
        label: String(payload.label || "online-home"),
        route: state.currentRoute,
        viewport,
        text: viewport.text || "",
        nativeOfflineEventCount: state.studifyNativeOfflineEventCount,
        nativeOnlineEventCount: state.studifyNativeOnlineEventCount,
        suppressedOfflineEventCount: state.studifySuppressedOfflineEventCount,
        transitionSequence: state.studifyOfflineSignalTransitionSequence,
        playRequestCount: state.studifyLocalFilesPlayRequestCount,
        pauseRequestCount: state.studifyLocalFilesPauseRequestCount,
        resumeRequestCount: state.studifyLocalFilesResumeRequestCount,
        playback: playbackFingerprint()
      };
      global.__studifySpotifyHomeViewportBaseline = baseline;
      return {
        success: Boolean(viewport.mounted && viewport.main),
        action: "captureSpotifyHomeViewport",
        reason: viewport.mounted ? "" : viewport.reason,
        baseline,
        probe: state
      };
    },

    async captureConnectivityReport(payload, context) {
      const state = context.probe();
      const offline = state.studifyOfflineSignalActive === true;
      const remoteFetch = offline ? await probeRemoteFetch() : { blocked: false, skipped: true, error: "" };
      const localFetch = await probeLocalFetch();
      const xhr = offline ? probeXhrBlock() : { blocked: false, skipped: true, error: "" };
      const webSocket = offline ? probeWebSocketBlock() : { blocked: false, skipped: true, error: "" };
      const transition = global.__studifyConnectivityTransition || {};
      const control = global.__studifyNativeConnectivityControl || null;
      const currentAvailability = availabilitySignature();
      const librarySnapshots = state.studifyNativeLibraryCatalogSnapshots || {};
      const beforeLibrary = librarySnapshots["before-offline"] || null;
      const afterLibrary = librarySnapshots["after-offline"] || null;
      const beforeUris = beforeLibrary && Array.isArray(beforeLibrary.uris) ? beforeLibrary.uris : [];
      const afterUris = afterLibrary && Array.isArray(afterLibrary.uris) ? afterLibrary.uris : [];
      const report = {
        schemaVersion: 1,
        capturedAt: new Date().toISOString(),
        label: String(payload.label || "connectivity"),
        mode: state.studifyMode,
        navigatorState: {
          online: state.navigatorOnline,
          physicalOnline: state.studifyOfflineSignalPhysicalOnline,
          simulatedOffline: state.studifyOfflineSignalActive
        },
        nativeEventCounts: {
          offline: state.studifyNativeOfflineEventCount,
          online: state.studifyNativeOnlineEventCount,
          suppressedOffline: state.studifySuppressedOfflineEventCount,
          suppressionReason: state.studifyOfflineEventSuppressionReason
        },
        transitionTiming: Object.assign({}, state.studifyOfflineSignalTiming || {}),
        requestBlockingChecks: {
          remotePolicyBlocked: state.studifyRemoteUrlBlockedByPolicy,
          localhostPolicyBlocked: state.studifyLocalUrlBlockedByPolicy,
          xpuiShellPolicyBlocked: state.studifyXpuiShellBlockedByPolicy,
          remoteFetch,
          remoteXhr: xhr,
          remoteWebSocket: webSocket,
          localFetch
        },
        routeBefore: String(transition.routeBefore || state.currentRoute),
        routeAfter: state.currentRoute,
        helperFingerprint: state.helperFingerprint,
        studifyOwnedOfflineSurfaceCount: state.studifyOwnedOfflineSurfaceCount,
        studifyOwnedReplacementSurfaceCount: state.studifyOwnedReplacementSurfaceCount,
        studifyNativeEnhancedRowCount: state.studifyNativeEnhancedRowCount,
        catalog: {
          status: state.studifyOfflineCatalogStatus,
          fingerprint: state.studifyOfflineCatalogFingerprint,
          playlistCount: state.studifyOfflineCatalogPlaylistCount,
          likedSongsTrackCount: state.studifyOfflineCatalogLikedSongsTrackCount,
          fullPlaylistCount: state.studifyOfflineCatalogFullPlaylistCount,
          partialPlaylistCount: state.studifyOfflineCatalogPartialPlaylistCount,
          emptyPlaylistCount: state.studifyOfflineCatalogEmptyPlaylistCount,
          lastSuccessfulSyncAt: state.studifyOfflineCatalogLastSuccessfulSyncAt,
          failureReason: state.studifyOfflineCatalogFailureReason
        },
        library: {
          beforeOfflineUris: state.studifyLibrarySelectionBeforeOfflineUris.length
            ? state.studifyLibrarySelectionBeforeOfflineUris
            : beforeUris,
          afterOfflineUris: state.studifyLibrarySelectionAfterOfflineUris.length
            ? state.studifyLibrarySelectionAfterOfflineUris
            : afterUris,
          missingAfterOfflineUris: state.studifyLibrarySelectionMissingAfterOfflineUris.length
            ? state.studifyLibrarySelectionMissingAfterOfflineUris
            : beforeUris.filter((uri) => !afterUris.includes(uri)),
          preSelectedFilters: state.studifyLibrarySelectionPreFilters,
          currentSelectedFilters: state.studifyLibrarySelectionCurrentFilters,
          autoDownloadedDetected: state.studifyLibrarySelectionAutoDownloadedDetected,
          restorationAttempts: state.studifyLibrarySelectionRestorationAttempts,
          successfulRestorations: state.studifyLibrarySelectionSuccessfulRestorations,
          settleStartedAt: state.studifyLibrarySelectionSettleStartedAt,
          settledAt: state.studifyLibrarySelectionSettledAt,
          settleDurationMs: state.studifyLibrarySelectionSettleDurationMs,
          settleInspectionCount: state.studifyLibrarySelectionSettleInspectionCount,
          nativeOfflineEventSuppressed: false
        },
        localFiles: {
          status: state.studifyLocalFilesStatus,
          folderRegistered: state.studifyLocalFilesFolderRegistered,
          indexedCount: state.studifyLocalFilesIndexedCount,
          mappedCount: state.studifyLocalFilesMappedCount,
          mappingGeneration: state.studifyLocalFilesMappingGeneration,
          mappingFingerprint: state.studifyLocalFilesMappingCacheFingerprint,
          mappingSource: state.studifyLocalFilesMappingSource,
          mappingReadyAt: state.studifyLocalFilesMappingReadyAt,
          performance: Object.assign({}, state.studifyLocalFilesPerformance || {}),
          playableRows: state.studifyNativeLocalPlayableRowCount,
          unavailableRows: state.studifyNativeLocalUnavailableRowCount,
          currentPlaylistKind: state.studifyLocalFilesCurrentPlaylistKind,
          currentTrackCount: state.studifyLocalFilesCurrentTrackCount,
          queueSourceUris: state.studifyLocalFilesQueueSourceUris,
          nativeRoutePrepared: state.studifyLocalFilesNativeRoutePrepared,
          activeSourceTrackUri: state.studifyLocalFilesActiveSourceTrackUri,
          activeLocalUri: state.studifyLocalFilesActiveLocalUri,
          previousActivePlaylistUri: state.studifyLocalFilesPreviousActivePlaylistUri,
          activePlaylistUri: state.studifyLocalFilesActivePlaylistUri,
          previousQueueSourceUris: state.studifyLocalFilesPreviousQueueSourceUris,
          lastQueueSourceUris: state.studifyLocalFilesLastQueueSourceUris,
          previousQueueFingerprint: state.studifyLocalFilesPreviousQueueFingerprint,
          activeQueueFingerprint: state.studifyLocalFilesActiveQueueFingerprint,
          contextSwitchCount: state.studifyLocalFilesContextSwitchCount,
          lastContextSwitchFrom: state.studifyLocalFilesLastContextSwitchFrom,
          lastContextSwitchTo: state.studifyLocalFilesLastContextSwitchTo,
          selectedQueuePosition: state.studifyLocalFilesSelectedQueuePosition,
          targetPredecessorSourceUri: state.studifyLocalFilesTargetPredecessorSourceUri,
          restartPositionMs: state.studifyLocalFilesRestartPositionMs,
          contextUri: state.studifyLocalFilesContextUri,
          failureReason: state.studifyLocalFilesFailureReason
        },
        connect: {
          status: state.studifyConnectStatus,
          policy: state.studifyConnectPolicy,
          harness: state.studifyConnectHarness,
          harnessActive: state.studifyConnectHarnessActive,
          testSessionId: state.studifyConnectTestSessionId,
          activeOwner: state.studifyConnectActiveOwner,
          settledOwner: state.studifyConnectSettledOwner,
          onlineOwnerCount: state.studifyConnectOnlineOwnerCount,
          local: {
            deviceId: state.studifyConnectLocalDeviceId,
            visible: state.studifyConnectLocalVisible,
            online: state.studifyConnectLocalOnline,
            reachable: state.studifyConnectLocalReachable,
            playbackId: state.studifyConnectLocalPlaybackId,
            sessionId: state.studifyConnectLocalSessionId,
            playbackState: state.studifyConnectLocalPlaybackState
          },
          remote: {
            deviceId: state.studifyConnectRemoteDeviceId,
            name: state.studifyConnectRemoteName,
            visible: state.studifyConnectRemoteVisible,
            online: state.studifyConnectRemoteOnline,
            reachable: state.studifyConnectRemoteReachable,
            playbackId: state.studifyConnectRemotePlaybackId,
            sessionId: state.studifyConnectRemoteSessionId,
            playbackState: state.studifyConnectRemotePlaybackState
          },
          isolationConfirmed: state.studifyConnectIsolationConfirmed,
          isolationStrategy: state.studifyConnectIsolationStrategy,
          transferCount: state.studifyConnectTransferCount,
          transferRequestCount: state.studifyConnectTransferRequestCount,
          transportCount: state.studifyConnectTransportCount,
          remoteTransportCount: state.studifyConnectRemoteTransportCount,
          ignoredRemoteEventCount: state.studifyConnectIgnoredRemoteEventCount,
          rejectedTransferCount: state.studifyConnectRejectedTransferCount,
          staleTokenRejectCount: state.studifyConnectStaleTokenRejectCount,
          failureReason: state.studifyConnectFailureReason
        },
        overlap: global.__studifyOfflineOverlapCase || null,
        spotifyNativeUnavailableElementCount: state.spotifyNativeUnavailableElementCount,
        spotifyNativeAvailabilitySignature: currentAvailability,
        nativeControl: control,
        availabilityMatchesControl: control ? JSON.stringify(normalizedAvailability(control.availabilitySignature)) === JSON.stringify(normalizedAvailability(currentAvailability)) : null
      };
      const reports = global.__studifyConnectivityReports || (global.__studifyConnectivityReports = []);
      reports.push(report);
      const checksPass = localFetch.reachable === true && (!offline || (
        remoteFetch.blocked === true && xhr.blocked === true && webSocket.blocked === true
      ));
      return {
        success: checksPass,
        action: "captureConnectivityReport",
        reason: checksPass ? "" : "connectivity-request-check-failed",
        report,
        probe: state
      };
    }
  };

  const pass = (value, expected) => ({ pass: Boolean(value), expected });
  const assertions = {
    spotifyHomeCenterMounted(payload, state) {
      const viewport = nativeOfflineViewport(modules.shared);
      return pass(
        state.studifyMode === "online" && viewport.mounted && viewport.main && !viewport.heading,
        "Spotify's normal online Home center viewport is mounted before the connectivity transition"
      );
    },
    nativeSpotifyConnectivityOffline(payload, state) {
      const baseline = global.__studifySpotifyHomeViewportBaseline || {};
      const expectedNativeOfflineEvents = Number(baseline.nativeOfflineEventCount || 0) + 1;
      return pass(
        state.studifyMode === "offline" &&
          state.studifyOfflineSignalActive === true &&
          state.navigatorOnline === false &&
          state.studifyNativeOfflineEventCount === expectedNativeOfflineEvents &&
          state.studifySuppressedOfflineEventCount === Number(baseline.suppressedOfflineEventCount || 0) &&
          state.studifyRemoteUrlBlockedByPolicy === true &&
          state.studifyLocalUrlBlockedByPolicy === false &&
          state.studifyXpuiShellBlockedByPolicy === false &&
          state.studifyOwnedOfflineSurfaceCount === 0 &&
          state.studifyOfflineShellInstalled === false,
        "Spotify networking is blocked, navigator is offline, and exactly one native offline event has transitioned Spotify"
      );
    },
    nativeSpotifyPlaylistConnectivityOffline(payload, state) {
      const baseline = global.__studifySpotifyHomeViewportBaseline || {};
      const expectedNativeOfflineEvents = Number(baseline.nativeOfflineEventCount || 0) + 1;
      return pass(
        state.studifyMode === "offline" &&
          state.studifyOfflineSignalActive === true &&
          state.navigatorOnline === false &&
          state.studifyNativeOfflineEventCount >= expectedNativeOfflineEvents &&
          state.studifySuppressedOfflineEventCount === Number(baseline.suppressedOfflineEventCount || 0) &&
          state.studifyRemoteUrlBlockedByPolicy === true &&
          state.studifyLocalUrlBlockedByPolicy === false &&
          state.studifyXpuiShellBlockedByPolicy === false &&
          state.spotifyBottomPlayerVisible === true &&
          state.playlistRowCount > 0 &&
          state.studifyOwnedReplacementSurfaceCount === 0 &&
          state.studifyOfflineShellInstalled === false,
        "Spotify playlist connectivity is offline through a native event while Spotify retains the mounted playlist and bottom player"
      );
    },
    nativeSpotifyConnectivityOnline(payload, state) {
      const offlineViewport = nativeOfflineViewport(modules.shared);
      return pass(
        state.studifyMode === "online" &&
          state.studifyOfflineSignalActive === false &&
          state.navigatorOnline === true &&
          state.studifyRemoteUrlBlockedByPolicy === false &&
          state.studifyOwnedOfflineSurfaceCount === 0 &&
          !offlineViewport.heading,
        "Spotify renderer recovered online, removed the native Offline viewport, and retained Spotify ownership"
      );
    },
    spotifyNativeOfflineHomeViewport(payload, state) {
      const baseline = global.__studifySpotifyHomeViewportBaseline || {};
      const viewport = nativeOfflineViewport(modules.shared);
      const textChanged = Boolean(baseline.text && viewport.text && modules.shared.normalize(baseline.text) !== modules.shared.normalize(viewport.text));
      const baselineDidNotContainOffline = !/you(?:'|’)?re offline/i.test(String(baseline.text || ""));
      return pass(
        state.studifyMode === "offline" &&
          viewport.mounted && viewport.heading && viewport.supporting &&
          viewport.headingInsideMain && viewport.supportingInsideMain &&
          viewport.headingCentered && viewport.spotifyOwned &&
          textChanged && baselineDidNotContainOffline,
        "Spotify-owned centered main content visibly says You're offline with a supporting message and differs from online Home"
      );
    },
    spotifyNativeOfflineHomeCleared(payload, state) {
      const viewport = nativeOfflineViewport(modules.shared);
      return pass(
        state.studifyMode === "online" && !viewport.heading &&
          !/you(?:'|’)?re offline/i.test(String(viewport.text || "")),
        "the Spotify-owned Offline heading and supporting center content disappear after returning online"
      );
    },
    studifyOfflineToggleDidNotMutatePlayback(payload, state) {
      const baseline = global.__studifySpotifyHomeViewportBaseline || {};
      const current = playbackFingerprint();
      return pass(
        Boolean(baseline.playback) &&
          current.itemUri === String(baseline.playback.itemUri || "") &&
          current.contextUri === String(baseline.playback.contextUri || "") &&
          current.playing === baseline.playback.playing &&
          state.studifyLocalFilesPlayRequestCount === Number(baseline.playRequestCount || 0) &&
          state.studifyLocalFilesPauseRequestCount === Number(baseline.pauseRequestCount || 0) &&
          state.studifyLocalFilesResumeRequestCount === Number(baseline.resumeRequestCount || 0),
        "the visible Offline toggle does not start, pause, resume, replace, or rebuild playback"
      );
    },
    studifyNativeLibrarySelectionPreserved(payload, state) {
      const snapshots = global.__studifyNativeLibrarySelectionSnapshots || {};
      const before = snapshots[String(payload.beforeLabel || "before-offline")] || {};
      const after = nativeLibrarySelectionSnapshot();
      const offlineViewport = nativeOfflineViewport(modules.shared);
      const beforeUris = Array.isArray(before.visibleUris) ? before.visibleUris : [];
      const afterUris = Array.isArray(after.visibleUris) ? after.visibleUris : [];
      const missing = beforeUris.filter((uri) => !afterUris.includes(uri));
      return pass(
        before.mounted === true && before.downloadedSelected === false &&
          state.studifyMode === "offline" &&
          state.studifyLibrarySelectionGuardInstalled === true &&
          Boolean(offlineViewport.heading && offlineViewport.supporting) &&
          state.studifyLibrarySelectionDownloadedWasSelected === false &&
          state.studifyLibrarySelectionCurrentFilters.every((label) => String(label).toLowerCase() !== "downloaded") &&
          after.downloadedSelected === false &&
          missing.length === 0 &&
          state.studifyLibrarySelectionMissingAfterOfflineUris.length === 0 &&
          (!state.studifyLibrarySelectionAutoDownloadedDetected ||
            state.studifyLibrarySelectionSuccessfulRestorations >= 1),
        "Spotify's native Offline Home is retained while only a transition-added Downloaded filter is removed and every previously visible library entry remains selectable"
      );
    },
    studifyNativeLibraryEntriesRestored(payload, state) {
      const snapshots = global.__studifyNativeLibrarySelectionSnapshots || {};
      const before = snapshots[String(payload.beforeLabel || "before-offline")] || {};
      const after = nativeLibrarySelectionSnapshot();
      const beforeUris = Array.isArray(before.visibleUris) ? before.visibleUris : [];
      const afterUris = Array.isArray(after.visibleUris) ? after.visibleUris : [];
      const missing = beforeUris.filter((uri) => !afterUris.includes(uri));
      return pass(
        before.mounted === true && before.downloadedSelected === false &&
          state.studifyMode === "offline" &&
          state.studifyLibrarySelectionGuardInstalled === true &&
          state.studifyLibrarySelectionCurrentFilters.every((label) => String(label).toLowerCase() !== "downloaded") &&
          after.downloadedSelected === false &&
          missing.length === 0 &&
          state.studifyLibrarySelectionMissingAfterOfflineUris.length === 0 &&
          (!state.studifyLibrarySelectionAutoDownloadedDetected ||
            state.studifyLibrarySelectionSuccessfulRestorations >= 1),
        "every pre-offline native library entry is selectable after Spotify's Downloaded-only transition is removed"
      );
    },
    noStudifyOwnedOfflineSurface(payload, state) {
      return pass(
        state.studifyOwnedOfflineSurfaceCount === 0 && state.studifyOfflineShellInstalled === false,
        "no Studify replacement shell, legacy rows, player, right panel, or fallback DOM exists"
      );
    },
    nativeAvailabilityMatchesControl() {
      const control = global.__studifyNativeConnectivityControl;
      return pass(
        Boolean(control) &&
          control.navigatorOnline === false &&
          control.studifyOfflineSignalActive === false &&
          Number(control.playlistRowCount || 0) > 0 &&
          Number(control.unavailableElementCount || 0) > 0 &&
          JSON.stringify(normalizedAvailability(control.availabilitySignature)) === JSON.stringify(normalizedAvailability(availabilitySignature())),
        "a non-empty Spotify playlist has the same availability and greying signature under native control and the visible toggle"
      );
    }
  };

  modules.connectivity = { actions, assertions, playbackFingerprint };
})(window);
