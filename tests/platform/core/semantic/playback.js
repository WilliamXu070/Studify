(function installStudifySemanticPlayback(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.playback) return;

  function clickControl(name, selectors, context) {
    const node = context.shared.choose(selectors);
    return {
      success: context.shared.interact(node, "click"),
      action: name,
      target: node ? context.shared.labelOf(node).slice(0, 200) : "",
      probe: context.probe()
    };
  }

  const actions = {
    playTrack(payload, context) {
      const rows = context.shared.trackRows();
      const row = rows[Number.isInteger(payload.index) ? payload.index : 0] || rows[0] || null;
      const button = row && context.shared.queryVisible([
        "button[aria-label*='play' i]",
        "[data-testid*='play' i]"
      ], row)[0] || null;
      return {
        success: context.shared.interact(button || row, "click"),
        action: "playTrack",
        target: row ? context.shared.labelOf(row).slice(0, 200) : "",
        probe: context.probe()
      };
    },
    togglePlay(payload, context) {
      return clickControl("togglePlay", context.shared.selectors.playPause, context);
    },
    pause(payload, context) {
      return clickControl("pause", context.shared.selectors.playPause, context);
    },
    play(payload, context) {
      return clickControl("play", context.shared.selectors.playPause, context);
    },
    next(payload, context) {
      return clickControl("next", context.shared.selectors.next, context);
    },
    previous(payload, context) {
      return clickControl("previous", context.shared.selectors.previous, context);
    },
    studifyCycleOfflineRepeat(payload, context) {
      return clickControl("studifyCycleOfflineRepeat", ["[data-studify-native-bottom-control='repeat']"], context);
    },
    studifySetOfflineVolume(payload, context) {
      const node = global.document.querySelector("[data-studify-native-bottom-volume='true']");
      const value = Math.max(0, Math.min(1, Number(payload.value == null ? 0.35 : payload.value)));
      if (!node) return { success: false, action: "studifySetOfflineVolume", reason: "native-volume-unavailable", probe: context.probe() };
      const maximum = Number(node.max || node.getAttribute && node.getAttribute("max") || 0) || 100;
      if ("value" in node) node.value = String(value * maximum);
      if (node.setAttribute) node.setAttribute("aria-valuenow", String(Math.round(value * 100)));
      node.dispatchEvent(new Event("input", { bubbles: true }));
      return { success: true, action: "studifySetOfflineVolume", value, probe: context.probe() };
    },
    studifyPlaySelectedOfflineRow(payload, context) {
      const shell = global.__studifyOfflineShell;
      if (!shell || typeof shell.playSelected !== "function") {
        return { success: false, action: "studifyPlaySelectedOfflineRow", reason: "offline-playback-coordinator-unavailable", probe: context.probe() };
      }
      shell.playSelected();
      return { success: true, action: "studifyPlaySelectedOfflineRow", probe: context.probe() };
    }
  };

  const pass = (value, expected) => ({ pass: Boolean(value), expected });
  const titlesSynchronized = (state) => {
    const shared = modules.shared;
    const controller = state.studifyOfflinePlaybackCurrentTrackTitle;
    return Boolean(controller) &&
      shared.sameText(controller, state.studifyOfflineSelectedTrackTitle) &&
      shared.sameText(controller, state.studifyOfflineNowPlayingTitle) &&
      shared.sameText(controller, state.studifyOfflineRightPanelTitle);
  };
  const playing = (state) => state.studifyOfflinePlaybackIsPlaying && !state.studifyOfflinePlaybackAudioPaused &&
    Boolean(state.studifyOfflinePlaybackAudioSrc) && !state.studifyOfflinePlaybackAudioError;

  const assertions = {
    playbackStarted(payload, state) {
      return pass(state.isPlaying === true, "Spotify playback is active");
    },
    studifyOfflineNativeRowSelectedWithoutPlayback(payload, state) {
      return pass(
        state.studifyMode === "offline" && state.studifyOfflineSignalActive &&
          state.studifyNativePlaylistRowsSubjugated && state.studifyOfflineSelectedRowCount === 1 &&
          Boolean(state.studifyOfflineSelectedTrackTitle) && !state.studifyOfflinePlaybackIsPlaying &&
          !state.studifyOfflinePlaybackAudioSrc && !state.studifyOfflinePlaybackAudioError &&
          !state.spotifyContentUnavailableVisible,
        "a native unavailable row selects without audio or Spotify unavailable-content UI"
      );
    },
    studifyOfflineRowSelectionNowPlayingVisible(payload, state) {
      return pass(
        state.studifyMode === "offline" && state.studifyOfflineSelectedRowCount === 1 &&
          modules.shared.sameText(state.studifyOfflineSelectedTrackTitle, state.studifyOfflineNowPlayingTitle) &&
          modules.shared.sameText(state.studifyOfflineSelectedTrackTitle, state.studifyOfflineRightPanelTitle),
        "native row selection updates native bottom-player and right-panel metadata"
      );
    },
    studifyOfflineFirstPlayableRowTopmostTarget(payload, state) {
      const row = global.document.querySelector("[data-studify-track-row][data-studify-track-playable='true']");
      if (!row || !row.getBoundingClientRect || !global.document.elementFromPoint) {
        return pass(false, "first playable native row is hit-testable");
      }
      const rect = row.getBoundingClientRect();
      const hit = global.document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return pass(hit === row || row.contains(hit), "first playable native row is the topmost hit-test target");
    },
    studifyOfflinePlaybackControllerSyncedToUi(payload, state) {
      return pass(
        state.studifyMode === "offline" && titlesSynchronized(state) &&
          state.studifyOfflinePlaybackCurrentTrackKey === state.studifyOfflinePlaybackSelectedTrackKey &&
          state.studifyOfflinePlaybackQueueTrackCount > 0 && state.studifyOfflinePlaybackPlayableTrackCount > 0 &&
          playing(state),
        "playback coordinator, selected row, native bottom player, and right panel reference the same playing track"
      );
    },
    studifyOfflineNextChangedVisibleUi(payload, state) {
      return pass(
        state.studifyMode === "offline" && Boolean(state.studifyOfflineNextPrevBaselineKey) &&
          state.studifyOfflinePlaybackCurrentTrackKey !== state.studifyOfflineNextPrevBaselineKey &&
          titlesSynchronized(state),
        "next changes the coordinator and every native metadata surface"
      );
    },
    studifyOfflineSequentialNextLandsOnSecondTrack(payload, state) {
      return pass(
        state.studifyMode === "offline" && state.studifyOfflinePlaybackQueueIndex === 1 &&
          state.studifyOfflinePlaybackQueueTrackCount >= 2 && !state.studifyOfflinePlaybackShuffleEnabled && titlesSynchronized(state),
        "normal next advances to the second playable queue entry"
      );
    },
    studifyOfflinePreviousReturnedVisibleUi(payload, state) {
      return pass(
        state.studifyMode === "offline" && Boolean(state.studifyOfflineNextPrevBaselineKey) &&
          state.studifyOfflinePlaybackCurrentTrackKey === state.studifyOfflineNextPrevBaselineKey && titlesSynchronized(state),
        "previous restores the initial track across native playback surfaces"
      );
    },
    studifyOfflineRowClickStartsOfflineAudio(payload, state) {
      return pass(
        state.studifyMode === "offline" && state.studifyOfflineSelectedRowCount === 1 && titlesSynchronized(state) && playing(state),
        "playing a selected cached row starts local audio through the playback coordinator"
      );
    },
    studifyOfflineNativePlayPausePausesOfflineAudio(payload, state) {
      return pass(
        state.studifyMode === "offline" && titlesSynchronized(state) && !state.studifyOfflinePlaybackIsPlaying &&
          state.studifyOfflinePlaybackAudioPaused && Boolean(state.studifyOfflinePlaybackAudioSrc),
        "native play/pause pauses Studify local audio"
      );
    },
    studifyOfflineNativeClickPausedStudifyAudio(payload, state) {
      return assertions.studifyOfflineNativePlayPausePausesOfflineAudio(payload, state);
    },
    studifyOfflineNativeClickResumedStudifyAudio(payload, state) {
      return pass(
        state.studifyMode === "offline" && titlesSynchronized(state) && playing(state),
        "native play/pause resumes Studify local audio"
      );
    },
    studifyOfflineAudioProgressAdvancedSinceBaseline(payload, state) {
      return pass(
        Boolean(state.studifyOfflineProgressBaselineTrackKey) &&
          state.studifyOfflineProgressBaselineTrackKey === state.studifyOfflinePlaybackCurrentTrackKey &&
          state.studifyOfflinePlaybackAudioCurrentTimeMs - state.studifyOfflineProgressBaselineCurrentTimeMs >= Number(payload.minDeltaMs || 250),
        "local audio progress advances for the same selected track"
      );
    },
    studifyOfflineRowClickBannerPlayingState(payload, state) {
      return pass(
        state.studifyMode === "offline" && titlesSynchronized(state) && playing(state) &&
          state.studifyOfflineBottomPlayerProgressVisible && state.studifyOfflineBottomPlayerVolumeVisible,
        "native bottom-player metadata, controls, and local audio show the selected track playing"
      );
    },
    studifyOfflineRepeatMode(payload, state) {
      const expected = String(payload.mode || "off");
      return pass(state.studifyOfflinePlaybackRepeatMode === expected, "native repeat control sets Studify repeat mode to " + expected);
    },
    studifyOfflineVolume(payload, state) {
      const expected = Number(payload.value == null ? 0.35 : payload.value);
      return pass(Math.abs(state.studifyOfflinePlaybackAudioVolume - expected) <= 0.02, "native volume control updates local audio volume");
    }
  };

  modules.playback = { actions, assertions };
})(window);
