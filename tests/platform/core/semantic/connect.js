(function installStudifySemanticConnect(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.connect) return;

  const OWNER_VALUES = new Set(["none", "local", "remote"]);
  const MEDIA_VALUES = new Set(["downloaded", "metadata", "missing"]);
  const PLAYBACK_VALUES = new Set(["stopped", "playing", "paused"]);

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function createState(overrides) {
    const state = {
      harnessActive: false,
      harness: "None",
      sessionId: "",
      local: { id: "local-1", visible: true, online: true, reachable: true },
      remote: { id: "remote-1", name: "Virtual macOS", visible: true, online: true, reachable: true },
      activeOwner: "none",
      isolationConfirmed: false,
      isolationStrategy: "",
      localSessionIsolated: false,
      media: "downloaded",
      localPlayback: "stopped",
      remotePlayback: "stopped",
      localPlaybackId: "",
      localSessionId: "",
      remotePlaybackId: "",
      remoteSessionId: "",
      localOwnerToken: null,
      transferCount: 0,
      localTransportCount: 0,
      remoteTransportCount: 0,
      ignoredRemoteEventCount: 0,
      rejectedTransferCount: 0,
      staleTokenRejectCount: 0,
      playbackMutationCount: 0,
      failureReason: "",
      settledOwner: "none"
    };
    const baseLocal = state.local;
    const baseRemote = state.remote;
    const next = Object.assign(state, copy(overrides || {}));
    next.local = Object.assign(baseLocal, copy(overrides && overrides.local || {}));
    next.remote = Object.assign(baseRemote, copy(overrides && overrides.remote || {}));
    return next;
  }

  function normalizeScenario(state, payload) {
    const next = createState(state);
    if (typeof payload.localOnline === "boolean") {
      next.local.online = payload.localOnline;
      next.local.reachable = payload.localOnline;
    }
    if (typeof payload.remoteOnline === "boolean") {
      next.remote.online = payload.remoteOnline;
      next.remote.reachable = payload.remoteOnline;
    }
    if (typeof payload.localVisible === "boolean") next.local.visible = payload.localVisible;
    if (typeof payload.remoteVisible === "boolean") next.remote.visible = payload.remoteVisible;
    if (payload.localDeviceId) next.local.id = String(payload.localDeviceId);
    if (payload.remoteDeviceId) next.remote.id = String(payload.remoteDeviceId);
    if (payload.activeOwner && OWNER_VALUES.has(String(payload.activeOwner))) next.activeOwner = String(payload.activeOwner);
    if (payload.media && MEDIA_VALUES.has(String(payload.media))) next.media = String(payload.media);
    if (payload.localPlayback && PLAYBACK_VALUES.has(String(payload.localPlayback))) next.localPlayback = String(payload.localPlayback);
    if (payload.remotePlayback && PLAYBACK_VALUES.has(String(payload.remotePlayback))) next.remotePlayback = String(payload.remotePlayback);
    if (payload.localPlaybackId != null) next.localPlaybackId = String(payload.localPlaybackId);
    if (payload.localSessionId != null) next.localSessionId = String(payload.localSessionId);
    if (payload.remotePlaybackId != null) next.remotePlaybackId = String(payload.remotePlaybackId);
    if (payload.remoteSessionId != null) next.remoteSessionId = String(payload.remoteSessionId);
    if (payload.nativeIsolation === true || payload.isolationConfirmed === true) {
      next.isolationConfirmed = true;
      next.isolationStrategy = String(payload.isolationStrategy || "virtual-native-isolation");
      next.localSessionIsolated = true;
    }
    else if (payload.isolationConfirmed === false) {
      next.isolationConfirmed = false;
      next.isolationStrategy = "";
      next.localSessionIsolated = false;
    }
    if (next.activeOwner === "local" && (!next.local.online || !next.local.reachable)) next.failureReason = "local-owner-unreachable";
    if (next.activeOwner === "remote" && (!next.remote.online || !next.remote.reachable)) next.failureReason = "remote-owner-unreachable";
    return next;
  }

  function transition(input, action, payload) {
    const state = createState(input);
    const options = payload || {};
    state.failureReason = "";
    switch (action) {
      case "start":
        if (!options.sessionId) {
          state.failureReason = "virtual-connect-session-id-required";
          return state;
        }
        state.harnessActive = true;
        state.harness = "Virtual";
        state.sessionId = String(options.sessionId);
        state.remote.name = String(options.remoteName || "Virtual macOS");
        return state;
      case "stop":
        return createState();
      case "scenario":
        if (!state.harnessActive || String(options.sessionId || state.sessionId) !== state.sessionId) {
          state.failureReason = "virtual-connect-session-inactive";
          return state;
        }
        return normalizeScenario(state, options);
      case "offline":
        state.local.online = false;
        state.local.reachable = false;
        return state;
      case "online":
        state.local.online = true;
        state.local.reachable = true;
        state.isolationConfirmed = false;
        state.isolationStrategy = "";
        state.localSessionIsolated = false;
        return state;
      case "transfer-local":
        if (!state.local.online || !state.local.reachable) {
          state.rejectedTransferCount += 1;
          state.failureReason = "local-connect-device-unreachable";
          return state;
        }
        state.activeOwner = "local";
        state.settledOwner = "local";
        state.transferCount += 1;
        state.remotePlayback = "paused";
        state.localOwnerToken = {
          deviceId: state.local.id,
          playbackId: String(options.playbackId || state.localPlaybackId || "local-playback"),
          sessionId: String(options.playbackSessionId || state.localSessionId || "local-session")
        };
        return state;
      case "isolate":
        if (String(options.sessionId || "") !== state.sessionId || !state.harnessActive) {
          state.failureReason = "native-isolation-session-invalid";
          return state;
        }
        state.isolationConfirmed = true;
        state.isolationStrategy = String(options.strategy || "virtual-native-isolation");
        state.localSessionIsolated = true;
        return state;
      case "play-local": {
        const token = state.localOwnerToken;
        const tokenCurrent = token && token.deviceId === state.local.id &&
          (!state.localPlaybackId || token.playbackId === state.localPlaybackId) &&
          (!state.localSessionId || token.sessionId === state.localSessionId);
        if (state.media !== "downloaded") {
          state.failureReason = state.media === "missing" ? "local-media-missing" : "local-media-unavailable";
          return state;
        }
        if (!state.isolationConfirmed && state.activeOwner === "remote") {
          state.failureReason = "remote-connect-device-active";
          return state;
        }
        if (!state.isolationConfirmed && (state.activeOwner !== "local" || !tokenCurrent)) {
          if (token && !tokenCurrent) state.staleTokenRejectCount += 1;
          state.failureReason = token && !tokenCurrent ? "stale-local-owner-token" : "local-connect-owner-required";
          if (!state.local.reachable) state.activeOwner = "none";
          return state;
        }
        state.localPlayback = "playing";
        state.localTransportCount += 1;
        state.playbackMutationCount += 1;
        return state;
      }
      case "local-transport":
        if (state.localPlayback === "stopped") {
          state.failureReason = "local-playback-not-active";
          return state;
        }
        state.localTransportCount += 1;
        if (options.event === "pause") state.localPlayback = "paused";
        if (options.event === "play") state.localPlayback = "playing";
        return state;
      case "remote-event":
        if (state.isolationConfirmed && !state.local.online) {
          state.ignoredRemoteEventCount += 1;
          return state;
        }
        state.remoteTransportCount += 1;
        if (options.event === "pause") state.remotePlayback = "paused";
        if (options.event === "play") state.remotePlayback = "playing";
        return state;
      case "remote-transfer-local":
        if (!state.local.reachable || state.isolationConfirmed) {
          state.rejectedTransferCount += 1;
          state.failureReason = "offline-local-connect-transfer-rejected";
          return state;
        }
        state.activeOwner = "local";
        state.transferCount += 1;
        return state;
      case "rotate-identities":
        state.local.id = String(options.localDeviceId || `${state.local.id}-next`);
        state.remote.id = String(options.remoteDeviceId || `${state.remote.id}-next`);
        state.localPlaybackId = String(options.localPlaybackId || `${state.localPlaybackId || "local-playback"}-next`);
        state.localSessionId = String(options.localSessionId || `${state.localSessionId || "local-session"}-next`);
        return state;
      case "reconnect": {
        const winner = String(options.winner || "none");
        state.local.online = true;
        state.local.reachable = true;
        state.isolationConfirmed = false;
        state.isolationStrategy = "";
        state.localSessionIsolated = false;
        state.activeOwner = winner === "local" || winner === "remote" ? winner : "none";
        state.settledOwner = state.activeOwner;
        return state;
      }
      default:
        state.failureReason = `unknown-connect-transition:${action}`;
        return state;
    }
  }

  function invariants(state) {
    const onlineOwners = ["local", "remote"].filter((owner) =>
      state.activeOwner === owner && state[owner].online && state[owner].reachable
    );
    return {
      oneOnlineOwner: onlineOwners.length <= 1,
      visibilityDoesNotGrantReachability: !(state.local.visible && !state.local.reachable && state.activeOwner === "local"),
      isolatedIndependence: !state.isolationConfirmed || state.localSessionIsolated === true,
      settledReconnectOwner: state.settledOwner === "none" || state.settledOwner === "local" || state.settledOwner === "remote"
    };
  }

  function adapter() {
    return global.__studifyNativeConnectOwnership ||
      global.__studifyNativeConnect ||
      global.__studifyConnectOwnership ||
      null;
  }

  function adapterState() {
    const target = adapter();
    try {
      return target && typeof target.getState === "function" ? target.getState() || {} : {};
    }
    catch (_) {
      return {};
    }
  }

  function invokeAdapter(name, payload, context) {
    const target = adapter();
    if (!target || typeof target[name] !== "function") {
      return {
        success: false,
        action: name,
        reason: "native-connect-adapter-action-unavailable",
        probe: context.probe()
      };
    }
    return Promise.resolve(target[name](payload || {})).then((result) => {
      const next = result && typeof result === "object" ? result : {};
      const diagnostics = global.__studifyConnectSemanticDiagnostics ||
        (global.__studifyConnectSemanticDiagnostics = {
          rejectedTransferCount: 0,
          actionCount: 0,
          lastAction: "",
          lastResult: null
        });
      diagnostics.actionCount += 1;
      diagnostics.lastAction = name;
      diagnostics.lastResult = copy(next);
      if (name === "emitVirtualRemoteTransfer" && next.rejected === true) {
        diagnostics.rejectedTransferCount += 1;
      }
      return Object.assign({
        success: next.success !== false,
        action: name,
        connect: adapterState(),
        probe: context.probe()
      }, next);
    });
  }

  function snapshotFromState(state) {
    return {
      capturedAt: new Date().toISOString(),
      activeOwner: state.studifyConnectActiveOwner,
      localOnline: state.studifyConnectLocalOnline,
      localReachable: state.studifyConnectLocalReachable,
      remoteOnline: state.studifyConnectRemoteOnline,
      remoteReachable: state.studifyConnectRemoteReachable,
      isolationConfirmed: state.studifyConnectIsolationConfirmed,
      localPlaybackId: state.studifyConnectLocalPlaybackId,
      localSessionId: state.studifyConnectLocalSessionId,
      remotePlaybackId: state.studifyConnectRemotePlaybackId,
      remoteSessionId: state.studifyConnectRemoteSessionId,
      remotePlaybackState: state.studifyConnectRemotePlaybackState,
      transferCount: state.studifyConnectTransferCount,
      transportCount: state.studifyConnectTransportCount,
      remoteTransportCount: state.studifyConnectRemoteTransportCount,
      ignoredRemoteEventCount: state.studifyConnectIgnoredRemoteEventCount,
      rejectedTransferCount: state.studifyConnectRejectedTransferCount,
      playRequestCount: state.studifyLocalFilesPlayRequestCount,
      playerItemUri: state.studifyLocalFilesPlayerItemUri,
      activeLocalUri: state.studifyLocalFilesActiveLocalUri,
      repeatState: state.spotifyNativeRepeatState,
      shuffleState: state.spotifyNativeShuffleState,
      volume: state.spotifyNativeVolume,
      failureReason: state.studifyConnectFailureReason
    };
  }

  const actions = {
    startVirtualConnectSession(payload, context) {
      return invokeAdapter("startVirtualConnectSession", payload, context);
    },
    setVirtualConnectScenario(payload, context) {
      return invokeAdapter("setVirtualConnectScenario", payload, context);
    },
    emitVirtualRemotePlayback(payload, context) {
      return invokeAdapter("emitVirtualRemotePlayback", payload, context);
    },
    emitVirtualRemoteTransfer(payload, context) {
      return invokeAdapter("emitVirtualRemoteTransfer", payload, context);
    },
    reconnectVirtualDevice(payload, context) {
      return invokeAdapter("reconnectVirtualDevice", payload, context);
    },
    stopVirtualConnectSession(payload, context) {
      return invokeAdapter("stopVirtualConnectSession", payload, context);
    },
    captureConnectState(payload, context) {
      const label = String(payload.label || "connect");
      const snapshots = global.__studifyConnectSnapshots || (global.__studifyConnectSnapshots = {});
      snapshots[label] = snapshotFromState(context.probe());
      return { success: true, action: "captureConnectState", label, snapshot: snapshots[label], probe: context.probe() };
    }
  };

  const pass = (value, expected) => ({ pass: Boolean(value), expected });
  const baseline = (payload) => (global.__studifyConnectSnapshots || {})[String(payload.label || payload.beforeLabel || "connect")] || {};
  const assertions = {
    studifyConnectSingleOnlineOwner(payload, state) {
      const expectedOwner = String(payload.expectedOwner || "");
      return pass(
        state.studifyConnectOnlineOwnerCount <= 1 &&
          ["none", "local", "remote"].includes(state.studifyConnectActiveOwner) &&
          (!expectedOwner || state.studifyConnectActiveOwner === expectedOwner),
        expectedOwner
          ? `Spotify Connect reports exactly one settled ${expectedOwner} owner`
          : "Spotify Connect reports at most one reachable online owner"
      );
    },
    studifyConnectRemoteOwnerPreservedOffline(payload, state) {
      const before = baseline(payload);
      return pass(
        state.studifyMode === "offline" &&
          state.studifyConnectActiveOwner === "remote" &&
          state.studifyConnectRemotePlaybackState === before.remotePlaybackState &&
          state.studifyConnectTransferCount === Number(before.transferCount || 0) &&
          state.studifyConnectTransportCount === Number(before.transportCount || 0),
        "entering Windows Offline preserves remote ownership and playback without transfer or transport mutation"
      );
    },
    studifyConnectRemoteOwnerPlaybackBlocked(payload, state) {
      const before = baseline(payload);
      return pass(
        state.studifyConnectActiveOwner === "remote" &&
          state.studifyConnectIsolationConfirmed === false &&
          /remote-connect-device-active/.test(
            state.studifyLocalFilesLastActivationFailureReason ||
            state.studifyLocalFilesFailureReason ||
            state.studifyConnectFailureReason
          ) &&
          state.studifyLocalFilesPlayRequestCount === Number(before.playRequestCount || 0),
        "a remote Connect owner blocks Local Files queue submission with remote-connect-device-active"
      );
    },
    studifyConnectLocalPlaybackIsolated(payload, state) {
      const before = baseline(payload);
      return pass(
        state.studifyMode === "offline" &&
          state.studifyConnectIsolationConfirmed === true &&
          state.studifyConnectActiveOwner === "remote" &&
          /^spotify:local(?::|$)/.test(state.studifyLocalFilesPlayerItemUri) &&
          state.studifyConnectRemotePlaybackState === before.remotePlaybackState &&
          state.studifyConnectRemoteSessionId === before.remoteSessionId,
        "Windows plays real Local Files in an isolated session while the remote session remains unchanged"
      );
    },
    studifyConnectLocalControlsIsolated(payload, state) {
      const before = baseline(payload);
      return pass(
        state.studifyConnectIsolationConfirmed === true &&
          state.studifyConnectRemotePlaybackId === before.remotePlaybackId &&
          state.studifyConnectRemoteSessionId === before.remoteSessionId &&
          state.studifyConnectRemoteTransportCount === Number(before.remoteTransportCount || 0),
        "Windows transport, shuffle, and repeat controls never mutate the isolated remote session"
      );
    },
    studifyConnectRemoteEventsIgnored(payload, state) {
      const before = baseline(payload);
      return pass(
        state.studifyConnectIsolationConfirmed === true &&
          state.studifyConnectIgnoredRemoteEventCount > Number(before.ignoredRemoteEventCount || 0) &&
          state.studifyLocalFilesActiveLocalUri === before.activeLocalUri &&
          state.studifyLocalFilesPlayerItemUri === before.playerItemUri &&
          state.spotifyNativeRepeatState === before.repeatState &&
          state.spotifyNativeShuffleState === before.shuffleState &&
          state.spotifyNativeVolume === before.volume,
        "remote events are counted and ignored without changing Windows offline playback or controls"
      );
    },
    studifyConnectRemoteTransferRejected(payload, state) {
      const before = baseline(payload);
      return pass(
        state.studifyMode === "offline" &&
          state.studifyConnectRejectedTransferCount > Number(before.rejectedTransferCount || 0) &&
          state.studifyConnectTransferCount === Number(before.transferCount || 0) &&
          state.studifyLocalFilesPlayRequestCount === Number(before.playRequestCount || 0) &&
          state.studifyLocalFilesActiveLocalUri === before.activeLocalUri,
        "a remote request cannot transfer playback to an isolated offline Windows device"
      );
    },
    studifyConnectReconnectRemoteOwner(payload, state) {
      return pass(
        state.studifyMode === "online" &&
          state.studifyConnectIsolationConfirmed === false &&
          state.studifyConnectActiveOwner === "remote" &&
          state.studifyConnectSettledOwner === "remote" &&
          state.studifyConnectOnlineOwnerCount === 1,
        "online recovery accepts Spotify's remote winner without an automatic local transfer"
      );
    },
    studifyConnectReconnectLocalOwner(payload, state) {
      return pass(
        state.studifyMode === "online" &&
          state.studifyConnectIsolationConfirmed === false &&
          state.studifyConnectActiveOwner === "local" &&
          state.studifyConnectSettledOwner === "local" &&
          state.studifyConnectOnlineOwnerCount === 1,
        "online recovery accepts Spotify's local winner without rebuilding the local queue"
      );
    },
    studifyConnectBothOfflineIndependent(payload, state) {
      return pass(
        state.studifyConnectLocalOnline === false &&
          state.studifyConnectRemoteOnline === false &&
          state.studifyConnectIsolationConfirmed === true &&
          state.studifyConnectIndependentSessionCount === 2 &&
          state.studifyConnectCrossSessionMutationCount === 0,
        "both offline devices retain independent local sessions with no cross-session mutation"
      );
    },
    studifyConnectUnavailableMediaFailsLocally(payload, state) {
      const before = baseline(payload);
      return pass(
        state.studifyNativeLocalUnavailableRowCount > 0 &&
          state.studifyLocalFilesPlayRequestCount === Number(before.playRequestCount || 0) &&
          state.studifyLocalFilesActiveLocalUri === before.activeLocalUri &&
          state.studifyConnectRemotePlaybackState === before.remotePlaybackState &&
          state.studifyConnectRemoteTransportCount === Number(before.remoteTransportCount || 0),
        "metadata-only and missing Windows media fail locally with no online or remote fallback"
      );
    },
    studifyConnectStaleStateRejected(payload, state) {
      return pass(
        state.studifyConnectStaleTokenRejectCount > 0 &&
          state.studifyConnectLocalVisible === true &&
          state.studifyConnectLocalReachable === false,
        "rotated device/session IDs reject stale owner tokens and visibility alone does not grant reachability"
      );
    }
  };

  modules.connect = {
    actions,
    assertions,
    model: { createState, normalizeScenario, transition, invariants }
  };
})(window);
