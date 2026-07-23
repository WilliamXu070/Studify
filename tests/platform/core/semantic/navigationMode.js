(function installStudifySemanticNavigationMode(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.navigationMode) return;

  function openPlaylist(payload, context) {
    const shared = context.shared;
    const name = String(payload.playlist || payload.playlistName || "").trim();
    const id = shared.playlistId(payload.playlistId || payload.playlistUri || payload.uri || payload.href);
    const startedAt = Date.now();
    return new Promise((resolve) => {
      let target = null;
      let source = "";
      let lastInteractionAt = 0;
      let historyAttempts = 0;

      function currentRoute() {
        try {
          const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
          return String(history && history.location && (history.location.pathname || history.location.href) || global.location && global.location.href || "");
        }
        catch (_) { return ""; }
      }

      function routeMatches() {
        const heading = global.document.querySelector("main h1,h1");
        const visibleTitle = shared.normalize(`${heading && heading.textContent || ""} ${global.document.title || ""}`);
        if (name && visibleTitle.includes(shared.normalize(name))) return true;
        if (!id) return false;
        return currentRoute().toLowerCase().includes(`/playlist/${id}`.toLowerCase());
      }

      function finish(success) {
        global.__studifyLastOpenedPlaylist = { name, href: id ? `/playlist/${id}` : "", source, capturedAt: Date.now() };
        resolve({
          success,
          action: "openPlaylist",
          target: target ? shared.labelOf(target).slice(0, 200) : name,
          targetHref: target && target.getAttribute ? String(target.getAttribute("href") || "") : "",
          observedRoute: currentRoute(),
          reason: success ? "" : "native-playlist-route-not-reached",
          probe: context.probe()
        });
      }

      function attempt() {
        if (routeMatches()) {
          finish(true);
          return;
        }
        const exactLinks = id ? shared.queryVisible("a[href*='/playlist/']").filter((node) => {
          return String(node.getAttribute && node.getAttribute("href") || "").toLowerCase().includes(id.toLowerCase());
        }) : [];
        const candidates = shared.queryVisible([
          "a[href*='/playlist/']",
          "[data-testid*='playlist' i]",
          "[data-encore-id='listRow']",
          "[role='row']",
          "[role='listitem']",
          "[role='link']"
        ]).filter((node) => name && shared.normalize(shared.labelOf(node)).includes(shared.normalize(name)))
          .sort((left, right) => shared.labelOf(left).length - shared.labelOf(right).length);
        const exact = exactLinks[0] || null;
        const candidate = exact || candidates[0] || null;
        const row = !exact && candidate && candidate.closest && candidate.closest("[data-encore-id='listRow'],[role='row'],[role='listitem']");
        target = exact || row && (candidate.closest("a[href*='/playlist/']") || row.querySelector("a[href*='/playlist/']") || row) || candidate || target;
        if (target && Date.now() - lastInteractionAt >= 1000) {
          lastInteractionAt = Date.now();
          if (typeof target.click === "function") {
            target.click();
            source = "native-anchor-activation";
          }
          else if (shared.interact(target, "click")) {
            source = "native-playlist-click";
          }
        }
        if (id && historyAttempts < 3 && Date.now() - startedAt >= 1500 + historyAttempts * 1500) {
          historyAttempts += 1;
          try {
            const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
            if (history && typeof history.push === "function") {
              if (historyAttempts % 2 === 1) history.push(`/playlist/${id}`);
              else history.push({ pathname: `/playlist/${id}` });
              source = "spicetify-history";
            }
          }
          catch (_) {}
        }
        if (Date.now() - startedAt < 8000) {
          global.setTimeout(attempt, 250);
          return;
        }
        finish(false);
      }
      attempt();
    });
  }

  const actions = {
    openPlaylist,
    openHome(payload, context) {
      const shared = context.shared;
      const home = shared.queryVisible(["a[href='/']", "a[href='/home']", "[data-testid='home-tab']", "[aria-label='Home']"])[0] || null;
      let source = "";
      if (home && shared.interact(home, "click")) {
        source = "native-home-link";
      }
      else {
        try {
          const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
          if (history && typeof history.push === "function") {
            history.push("/");
            source = "spicetify-history";
          }
        }
        catch (_) {}
      }
      return {
        success: Boolean(source),
        action: "openHome",
        source,
        route: String(global.location && global.location.href || ""),
        probe: context.probe()
      };
    },
    toggleStudifyMode(payload, context) {
      const node = context.shared.choose(context.shared.selectors.modeToggle);
      return {
        success: context.shared.interact(node, "click"),
        action: "toggleStudifyMode",
        target: node ? context.shared.labelOf(node).slice(0, 200) : "",
        probe: context.probe()
      };
    }
  };

  const pass = (value, expected) => ({ pass: Boolean(value), expected });
  const assertions = {
    studifyOfflinePlaylistAvailabilityStateVisible(payload, state) {
      const minimumPlayable = Number(payload.minPlayableRows || 0);
      const minimumUnavailable = Number(payload.minUnplayableRows || 0);
      const wanted = modules.shared.normalize(payload.playlist || payload.playlistName);
      const title = modules.shared.normalize(`${state.studifyOfflinePlaylistName} ${state.spotifyPageHeading}`);
      return pass(
        state.studifyMode === "offline" &&
          state.studifyNativePlaylistRowsSubjugated &&
          state.studifyNativeMappedRowCount > 0 &&
          state.studifyNativePlayableRowCount >= minimumPlayable &&
          state.studifyNativeUnavailableRowCount >= minimumUnavailable &&
          state.studifyNativePlayableRowCount + state.studifyNativeUnavailableRowCount === state.studifyNativeMappedRowCount &&
          (!wanted || title.includes(wanted)),
        "native Spotify rows expose complete cached playable/unavailable state"
      );
    },
    studifyOfflinePlaylistRowsNativeSubjugated(payload, state) {
      return pass(
        state.studifyMode === "offline" &&
          state.studifyNativePlaylistRowsSubjugated &&
          state.studifyTrackRowsUsingNativeHost &&
          !state.legacyReplacementSurfaceVisible &&
          state.studifyNativePlaylistRowsMappedCount >= Number(payload.minRows || 1),
        "offline rows are mapped onto native Spotify DOM without a replacement renderer"
      );
    },
    studifyOfflineRenderedPlaylistMatchesDownloadCache(payload, state) {
      const wanted = modules.shared.normalize(payload.playlist || payload.playlistName);
      const summary = state.studifyDownloadCachePlaylistSummaries.find((item) => modules.shared.normalize(item.name) === wanted);
      return pass(
        state.studifyMode === "offline" && Boolean(summary) &&
          modules.shared.normalize(state.studifyOfflinePlaylistName).includes(wanted) &&
          state.studifyNativeMappedRowCount === Number(summary.trackCount),
        "native offline playlist identity and mapped row count match schema-v3 cache data"
      );
    },
    studifyOfflineEntryLoggedAndPausedNativePlayback(payload, state) {
      return pass(
        state.studifyMode === "offline" && state.studifyOfflineEntryPlaybackInferredPlaying &&
          state.studifyOfflineEntryPlaybackPauseAttempted &&
          (state.studifyOfflineEntryPlaybackNativeButtonClicked || state.studifyOfflineEntryPlaybackDomMediaPausedCount > 0),
        "offline lifecycle records and pauses active native Spotify playback"
      );
    },
    studifyOnlineEntryStoppedOfflinePlayback(payload, state) {
      return pass(
        state.studifyMode === "online" && state.studifyOnlineEntryPlaybackStopAttempted && !state.studifyOfflinePlaybackIsPlaying,
        "online lifecycle stops Studify local playback"
      );
    },
    studifyOnlineNativeBottomPlayerReleased(payload, state) {
      return pass(
        state.studifyMode === "online" && state.studifyNativeBottomPlayerSubjugatedCount === 0 &&
          state.studifyNativeBottomPlayerOfflineAttrCount === 0 && state.studifyNativeBottomPlayerDisabledAttrCount === 0 &&
          state.studifyNativeBottomPlayerKeyboardTrapCount === 0 && !state.studifyOfflinePlaybackIsPlaying,
        "returning online releases the native Spotify bottom player"
      );
    }
  };

  modules.navigationMode = { actions, assertions };
})(window);
