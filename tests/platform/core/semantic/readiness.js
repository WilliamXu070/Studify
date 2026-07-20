(function installStudifySemanticReadiness(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.readiness) return;

  const result = (pass, expected) => ({ pass: Boolean(pass), expected });
  const assertions = {
    homeLoaded(payload, state) {
      const online = modules.onlineReadiness && modules.onlineReadiness.probe();
      const offlineReady = state.studifyMode === "offline" && state.studifyAdapterReady;
      return result(offlineReady || online && online.ready, "Spotify is mounted online or the native offline adapters are ready");
    },
    spotifyOnlineReady(payload, state) {
      const online = modules.onlineReadiness && modules.onlineReadiness.probe();
      return result(
        state.studifyMode === "online" && online && online.ready === true && online.spicetifyReady === true,
        "online Spotify shell is mounted with injected runtime and visible interactive content"
      );
    },
    playlistLoaded(payload, state) {
      return result(state.playlistRowCount > 0, "playlist rows are visible");
    },
    spotifyPlaylistRowsLoaded(payload, state) {
      return result(
        state.studifyMode === "online" && state.playlistRowCount > 0 && !state.legacyReplacementSurfaceVisible,
        "native online Spotify playlist rows are visible"
      );
    },
    spotifyPlaylistTitleMatches(payload, state) {
      const wanted = modules.shared.normalize(payload.playlist || payload.playlistName);
      const actual = modules.shared.normalize(`${state.spotifyPageHeading} ${state.title}`);
      return result(Boolean(wanted && actual.includes(wanted)), "visible Spotify playlist title matches the requested playlist");
    },
    studifyModeOnline(payload, state) {
      return result(state.studifyMode === "online", "Studify mode value is online");
    },
    studifyModeOffline(payload, state) {
      return result(state.studifyMode === "offline", "Studify mode value is offline");
    },
    spotifyOfflineSignalActive(payload, state) {
      return result(
        state.studifyMode === "offline" &&
          state.studifyOfflineSignalInstalled &&
          state.studifyOfflineSignalActive &&
          state.studifyOfflineSignalNavigatorOnline === false &&
          state.navigatorOnline === false &&
          state.spotifyOfflineMode &&
          state.spotxNativeOfflineMode,
        "Studify drives the browser and Spotify offline signal"
      );
    },
    studifyNativeOfflineSurfacesReady(payload, state) {
      return result(
        state.studifyMode === "offline" && state.studifyAdapterReady === true &&
          Array.isArray(state.studifyAdapterFailures) && state.studifyAdapterFailures.length === 0 &&
          state.studifyNativePlaylistRowsSubjugated === true && state.studifyNativeBottomPlayerSubjugatedCount > 0,
        "every required native Spotify offline surface adapter is ready"
      );
    },
    studifyToggleGreenOnline(payload, state) {
      const color = modules.shared.normalize(state.studifyModeToggleBackgroundColor);
      return result(
        state.studifyMode === "online" && state.studifyModeToggleVisible &&
          (state.studifyModeToggleMode === "online" || color.includes("30, 215, 96")),
        "Studify toggle is visible in online mode"
      );
    }
  };

  modules.readiness = { actions: {}, assertions };
})(window);
