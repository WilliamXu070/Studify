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
    studifyOpenProfileMenu(payload, context) {
      return actionResult(false, "studifyOpenProfileMenu", context, {
        reason: "spotify-private-profile-menu-unsupported",
        replacementAction: "studifyOpenSoulseekSigninPopover"
      });
    },
    studifyOpenSoulseekSigninPopover(payload, context) {
      const anchor = global.document.querySelector("[data-studify-soulseek-profile-row='true'],[data-studify-soulseek-banner='true']");
      const patch = global.__studifyReactPatch;
      if (patch && typeof patch.openSoulseekPopover === "function") {
        patch.openSoulseekPopover(anchor);
        return actionResult(true, "studifyOpenSoulseekSigninPopover", context);
      }
      return actionResult(context.shared.interact(anchor, "click"), "studifyOpenSoulseekSigninPopover", context, {
        reason: anchor ? "" : "soulseek-anchor-not-found"
      });
    },
    studifyExerciseSoulseekInputAndDrag(payload, context) {
      const popover = global.document.querySelector("[data-studify-soulseek-popover='true']");
      const username = popover && popover.querySelector("[data-studify-soulseek-username='true']");
      const password = popover && popover.querySelector("[data-studify-soulseek-password='true']");
      if (!popover || !username || !password) {
        return actionResult(false, "studifyExerciseSoulseekInputAndDrag", context, { reason: "soulseek-popover-controls-not-found" });
      }
      username.focus({ preventScroll: true });
      username.value = "drag_focus_probe";
      username.setSelectionRange(4, 9);
      username.dispatchEvent(new Event("input", { bubbles: true }));
      const usernameFocused = global.document.activeElement === username;
      const usernameSelectionStart = username.selectionStart;
      const usernameSelectionEnd = username.selectionEnd;
      password.focus({ preventScroll: true });
      password.value = "password_probe";
      password.setSelectionRange(0, 8);
      password.dispatchEvent(new Event("input", { bubbles: true }));
      const rect = popover.getBoundingClientRect();
      const style = global.getComputedStyle ? global.getComputedStyle(username) : null;
      global.__studifySoulseekInputDragProbe = {
        usernameFocused,
        passwordFocused: global.document.activeElement === password,
        usernameSelectionStart,
        usernameSelectionEnd,
        passwordSelectionStart: password.selectionStart,
        passwordSelectionEnd: password.selectionEnd,
        usernameUserSelect: style && style.userSelect || "",
        before: { left: Math.round(rect.left), top: Math.round(rect.top) }
      };
      return actionResult(true, "studifyExerciseSoulseekInputAndDrag", context);
    },
    studifyFillSoulseekCredentialsAndVerify(payload, context) {
      const username = global.document.querySelector("[data-studify-soulseek-username='true']");
      const password = global.document.querySelector("[data-studify-soulseek-password='true']");
      const verify = global.document.querySelector("[data-studify-soulseek-verify='true']");
      if (!username || !password || !verify) {
        return actionResult(false, "studifyFillSoulseekCredentialsAndVerify", context, { reason: "soulseek-verify-controls-not-found" });
      }
      username.value = String(payload.username || "studify_probe_user");
      password.value = String(payload.password || "studify_probe_password");
      username.dispatchEvent(new Event("input", { bubbles: true }));
      password.dispatchEvent(new Event("input", { bubbles: true }));
      context.shared.interact(verify, "click");
      return actionResult(true, "studifyFillSoulseekCredentialsAndVerify", context);
    }
  };

  const pass = (value, expected) => ({ pass: Boolean(value), expected });
  const assertions = {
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
      return pass(
        state.studifyBackendClientInstalled &&
          /:\/\/(\[::1\]|localhost|127\.0\.0\.1):8000\/download$/i.test(state.studifyBackendDownloadRequestTargetUrl) &&
          !state.studifyBackendDownloadRequestSpotifyTokenSent && state.studifyBackendDownloadStatus === "completed" &&
          Boolean(state.studifyBackendDownloadCacheImportedAt) && Boolean(playlist && playlist.audioTrackCount >= Number(payload.minAudio || 1)),
        "download-handle completes without a Spotify bearer token and imports schema-v3 audio cache"
      );
    },
    studifyDownloadedAudioCacheContainsPlaylist(payload, state) {
      const wanted = modules.shared.normalize(payload.playlist || payload.playlistName);
      return pass(state.studifyDownloadCachePlaylistSummaries.some((item) =>
        (!wanted || modules.shared.normalize(item.name).includes(wanted)) && item.audioTrackCount >= Number(payload.minAudio || 1)),
      "schema-v3 cache contains the requested playlist and local audio");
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
      const markers = modules.shared.queryVisible("[data-studify-download-marker]");
      const correctlyPlaced = markers.filter((marker) => {
        const row = marker.closest("[data-testid='tracklist-row'],[role='row']");
        if (!row || marker.closest("a[href*='/track/'],[data-testid='internal-track-link']")) return false;
        const cells = Array.from(row.querySelectorAll("[role='gridcell'],[role='cell']"));
        return !cells.length || marker.closest("[role='gridcell'],[role='cell']") !== cells[0];
      });
      return pass(correctlyPlaced.length >= Number(payload.minIcons || 1), "online downloaded markers sit beside row metadata");
    },
    studifyOfflineDownloadIconsBesideArtists(payload, state) {
      return pass(state.studifyMode === "offline" &&
        state.studifyOfflineDownloadIconArtistPlacementCount >= Number(payload.minIcons || 1) &&
        state.studifyOfflineDownloadIconCellPlacementCount === 0,
      "offline downloaded markers remain on native row metadata surfaces");
    },
    studifySoulseekUnsignedBannerVisible(payload, state) {
      return pass(state.studifyMode === "online" && state.studifySoulseekBannerVisible, "unsigned Soulseek banner is visible online");
    },
    studifySoulseekProfileMenuRowVisible(payload, state) {
      const text = modules.shared.normalize(state.studifySoulseekProfileRowText);
      return pass(state.studifyMode === "online" && state.studifySoulseekProfileMenuVisible &&
        state.studifySoulseekProfileSectionVisible && state.studifySoulseekProfileRowVisible &&
        text.includes("soulseek sign in") && text.includes("not connected"),
      "Spotify profile menu contains the disconnected Soulseek row");
    },
    studifySoulseekSetupControlsVisible(payload, state) {
      return pass(state.studifyMode === "online" && state.studifySoulseekPopoverVisible &&
        state.studifySoulseekUsernameInputVisible && state.studifySoulseekPasswordInputVisible &&
        state.studifySoulseekOpenClientButtonVisible && state.studifySoulseekVerifyButtonVisible && state.studifySoulseekStatusVisible,
      "Soulseek popover exposes credentials, setup, status, and verification controls");
    },
    studifySoulseekInputAndDragWorks(payload, state) {
      const interaction = state.studifySoulseekInputDragProbe || {};
      return pass(interaction.usernameFocused && interaction.passwordFocused &&
        Number(interaction.usernameSelectionStart) === 4 && Number(interaction.usernameSelectionEnd) === 9 &&
        Number(interaction.passwordSelectionStart) === 0 && Number(interaction.passwordSelectionEnd) === 8 &&
        modules.shared.normalize(interaction.usernameUserSelect) !== "none" &&
        (Math.abs(Number(interaction.movedX || 0)) >= 20 || Math.abs(Number(interaction.movedY || 0)) >= 20),
      "Soulseek credential fields accept selection and the popover moves by its header");
    },
    studifySoulseekVerifyFailureVisible(payload, state) {
      const text = modules.shared.normalize(`${state.studifySoulseekStatusText} ${state.studifySoulseekAuthLastError}`);
      return pass(state.studifyMode === "online" && state.studifySoulseekPopoverVisible && !state.studifySoulseekAuthConnected &&
        (state.studifySoulseekStatusState === "failed" || Boolean(state.studifySoulseekAuthLastError)) &&
        Boolean(text),
      "invalid Soulseek credentials produce a visible backend failure");
    }
  };

  modules.downloadCacheSoulseek = { actions, assertions };
})(window);
