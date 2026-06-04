(function installStudifyRuntimeBoundary(global) {
  if (!global || global.__studifyRuntimeBoundary && global.__studifyRuntimeBoundary.version === "1.0.0") {
    return;
  }

  function bool(value) {
    return value === true;
  }

  function pickMode(fixtures, legacy) {
    const config = fixtures && fixtures.studifyRuntimeConfig;
    if (config && (config.mode === "online" || config.mode === "offline")) {
      return config.mode;
    }
    if (fixtures && (fixtures.runtimeMode === "online" || fixtures.runtimeMode === "offline")) {
      return fixtures.runtimeMode;
    }
    if (legacy && (legacy.initialRuntimeMode === "online" || legacy.initialRuntimeMode === "offline")) {
      return legacy.initialRuntimeMode;
    }
    return fixtures && fixtures.forceOffline ? "offline" : "online";
  }

  function resolve(fixtures, legacy) {
    const safeFixtures = fixtures || {};
    const safeLegacy = legacy || {};
    const declared = safeFixtures.studifyRuntimeConfig || {};
    const declaredCapabilities = declared.capabilities || {};
    const mode = pickMode(safeFixtures, safeLegacy);
    const offlineMode = mode === "offline";

    const capabilities = {
      offlineFixture: offlineMode && (bool(declaredCapabilities.offlineFixture) || bool(safeFixtures.enabled) || bool(safeLegacy.enabled)),
      networkPatches: offlineMode && (bool(declaredCapabilities.networkPatches) || bool(safeFixtures.patchNetworkData) || bool(safeLegacy.patchNetworkData)),
      nativeSpotifyPatches: offlineMode && (bool(declaredCapabilities.nativeSpotifyPatches) || bool(safeLegacy.patchTracks)),
      seededPlayback: offlineMode && (bool(declaredCapabilities.seededPlayback) || bool(safeLegacy.patchTracks)),
      seededUi: offlineMode && (bool(declaredCapabilities.seededUi) || bool(safeFixtures.renderSeededPlaylistFallback) || bool(safeLegacy.renderSeededPlaylistFallback)),
      probe: offlineMode && (bool(declaredCapabilities.probe) || bool(safeFixtures.probe) || bool(safeLegacy.probe)),
      deepDomPatch: offlineMode && (bool(declaredCapabilities.deepDomPatch) || bool(safeFixtures.deepElementPatch) || bool(safeLegacy.deepElementPatch)),
      downloadMarkers: offlineMode && (bool(declaredCapabilities.downloadMarkers) || bool(safeLegacy.patchTracks)),
      onlineSignalsPatch: offlineMode && (bool(declaredCapabilities.onlineSignalsPatch) || bool(safeFixtures.forceOffline) || bool(safeLegacy.forceOffline))
    };

    const installOfflineOverlay = offlineMode && (
      capabilities.offlineFixture ||
      capabilities.networkPatches ||
      capabilities.nativeSpotifyPatches ||
      capabilities.seededPlayback ||
      capabilities.seededUi ||
      capabilities.probe ||
      capabilities.deepDomPatch ||
      capabilities.downloadMarkers ||
      capabilities.onlineSignalsPatch
    );

    return {
      version: "1.0.0",
      mode,
      installOfflineOverlay,
      capabilities,
      raw: declared
    };
  }

  function publish(config) {
    global.__studifyRuntimeConfig = config;
    if (global.document && global.document.documentElement) {
      global.document.documentElement.setAttribute("data-studify-runtime-mode", config.mode);
      global.document.documentElement.setAttribute("data-studify-offline-overlay", config.installOfflineOverlay ? "true" : "false");
    }
    return config;
  }

  global.__studifyRuntimeBoundary = {
    version: "1.0.0",
    resolve,
    publish
  };
})(window);
