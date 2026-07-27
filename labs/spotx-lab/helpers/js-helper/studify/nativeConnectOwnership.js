(function installStudifyNativeConnectOwnership(global) {
  "use strict";

  const VERSION = "1.0.12";
  const LOCAL_FILES_CONTEXT_URI = "spotify:internal:local-files";
  const VIRTUAL_HARNESS = "Virtual";
  const MAC_REPEAT_ONE_SETTLEMENT_DELAYS_MS = [
    32,
    96,
    250,
    500,
    1000,
    2000
  ];
  if (!global || global.__studifyNativeConnectOwnership && global.__studifyNativeConnectOwnership.version === VERSION) {
    return;
  }
  if (global.__studifyNativeConnectOwnership && typeof global.__studifyNativeConnectOwnership.destroy === "function") {
    try { global.__studifyNativeConnectOwnership.destroy(); } catch (_) {}
  }

  const state = {
    status: "starting",
    devices: [],
    localDevice: null,
    activeDevice: null,
    activeOwner: "none",
    localOnline: false,
    remoteOnline: false,
    localOwnerToken: null,
    capturedBeforeOffline: null,
    isolationConfirmed: false,
    isolationStrategy: "",
    transferRequestCount: 0,
    transferSuccessCount: 0,
    rejectedTransferCount: 0,
    transportValidationCount: 0,
    rejectedPlaybackCount: 0,
    lastMayPauseAccountItem: false,
    ignoredRemoteEventCount: 0,
    ignoredRemoteEvents: {},
    remoteEventCount: 0,
    remoteTransportCounts: {},
    crossSessionMutationCount: 0,
    settledOwner: "none",
    staleSessionRejectionCount: 0,
    playbackIdRebindCount: 0,
    macSessionRebindCount: 0,
    macSessionBootstrapCount: 0,
    macLogicalOriginValidationCount: 0,
    macLogicalOriginAdvanceCount: 0,
    macLogicalOriginRejectedCount: 0,
    macLogicalOriginSourceTrackUri: "",
    macLogicalOriginLocalUri: "",
    macLogicalOriginUpdatedAt: 0,
    macRepeatOneWatchSequence: 0,
    macRepeatOneWatchTimers: [],
    macRepeatOneWatchCount: 0,
    macRepeatOneWatchReadCount: 0,
    macRepeatOneWatchLastDelayMs: 0,
    macRepeatOneWatchSettlementDelayMs: 0,
    macRepeatOneWatchTrigger: "",
    macRepeatOneProgressObservationCount: 0,
    macRepeatOneProgressWrapCount: 0,
    macRepeatOneProgressWitness: null,
    macTransportIntentGeneration: 0,
    activeMacTransportIntent: null,
    macTransportIntentSupersededCount: 0,
    macTransportSessionRebindCount: 0,
    lastFailureReason: "",
    lastRefreshAt: 0,
    playerIdentityCache: null,
    connectPolicy: "PreserveRemote",
    testAuthorization: null,
    virtual: null,
    destroyed: false,
    listeners: []
  };

  function mode() {
    try {
      return global.__studifyModeStore && global.__studifyModeStore.get() || (global.__spotifyOfflineMode ? "offline" : "online");
    }
    catch (_) {
      return global.__spotifyOfflineMode ? "offline" : "online";
    }
  }

  function runtimeConfig() {
    return global.__studifyEmbeddedFixture && global.__studifyEmbeddedFixture.studifyRuntimeConfig ||
      global.__studifyRuntimeConfig || {};
  }

  function isMacRuntime() {
    return String(runtimeConfig().platform || "").trim().toLowerCase() === "macos";
  }

  function connectApi() {
    return global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.ConnectAPI || null;
  }

  function transferApi() {
    return global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.ConnectTransferAPI || null;
  }

  function cloneDevice(device) {
    if (!device || typeof device !== "object") return null;
    return {
      id: String(device.id || device.deviceId || ""),
      name: String(device.name || ""),
      isLocal: device.isLocal === true,
      isActive: device.isActive === true,
      isAvailable: device.isAvailable !== false,
      isOnline: device.isOnline !== false
    };
  }

  function nativeDevices() {
    const api = connectApi();
    const source = api && api.state && api.state.devices;
    return Array.isArray(source) ? source.map(cloneDevice).filter(Boolean) : [];
  }

  function identityFrom(playerState, apiState, playerData, useCache) {
    const source = playerState && typeof playerState === "object" ? playerState : {};
    const merged = Object.assign({}, useCache === true ? state.playerIdentityCache || {} : {}, playerData || {}, apiState || {}, source);
    const item = source.item || merged.item || {};
    const context = source.context || merged.context || {};
    const allowedLocalUris = (
      Array.isArray(source.allowedLocalUris)
        ? source.allowedLocalUris
        : Array.isArray(merged.allowedLocalUris)
          ? merged.allowedLocalUris
          : []
    ).map(String).filter(function localUri(uri) {
      return /^spotify:local(?::|$)/.test(uri);
    });
    return {
      playbackId: String(source.playbackId || merged.playbackId || merged.playback_id || ""),
      sessionId: String(source.sessionId || merged.sessionId || merged.session_id || ""),
      contextUri: String(source.contextUri || context.uri || merged.contextUri || ""),
      localUri: String(source.expectedLocalUri || source.localUri || item.uri || ""),
      sourcePlaylistUri: String(source.sourcePlaylistUri || ""),
      sourceTrackUri: String(source.sourceTrackUri || ""),
      allowedLocalUris: Array.from(new Set(allowedLocalUris)),
      queueFingerprint: String(source.queueFingerprint || merged.queueFingerprint || "")
    };
  }

  function playerIdentity(playerState) {
    let playerData = null;
    let apiState = null;
    let asyncStatePending = false;
    try { playerData = global.Spicetify && global.Spicetify.Player && global.Spicetify.Player.data || null; } catch (_) {}
    try {
      const playerApi = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.PlayerAPI;
      const candidate = playerApi && typeof playerApi.getState === "function" ? playerApi.getState() : null;
      apiState = candidate && typeof candidate.then !== "function" ? candidate : null;
      if (candidate && typeof candidate.then === "function") {
        asyncStatePending = true;
        Promise.resolve(candidate).then(function cacheAsyncIdentity(resolved) {
          state.playerIdentityCache = identityFrom(null, resolved, playerData, false);
        }).catch(function ignoreIdentityFailure() {});
      }
    } catch (_) {}
    const identity = identityFrom(playerState, apiState, playerData, asyncStatePending);
    state.playerIdentityCache = identity;
    return identity;
  }

  async function readPlayerIdentity(playerState, mayCache) {
    let playerData = null;
    let apiState = null;
    try { playerData = global.Spicetify && global.Spicetify.Player && global.Spicetify.Player.data || null; } catch (_) {}
    try {
      const playerApi = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.PlayerAPI;
      apiState = playerApi && typeof playerApi.getState === "function"
        ? await Promise.resolve(playerApi.getState())
        : null;
    } catch (_) {}
    const identity = identityFrom(playerState, apiState, playerData, false);
    if (
      typeof mayCache !== "function" ||
      mayCache(identity) === true
    ) {
      state.playerIdentityCache = identity;
    }
    return identity;
  }

  function virtualAuthorized() {
    const installed = global.__studifyConnectRunnerAuthorization;
    return Boolean(
      installed &&
      state.testAuthorization &&
      state.testAuthorization.authorized === true &&
      installed.authorized === true &&
      state.testAuthorization.connectHarness === VIRTUAL_HARNESS &&
      state.testAuthorization.connectHarness === installed.connectHarness &&
      state.testAuthorization.connectPolicy === installed.connectPolicy &&
      state.testAuthorization.runnerGenerated === true &&
      installed.runnerGenerated === true &&
      typeof state.testAuthorization.sessionId === "string" &&
      state.testAuthorization.sessionId.length >= 16 &&
      state.testAuthorization.sessionId === installed.sessionId &&
      typeof state.testAuthorization.nonce === "string" &&
      state.testAuthorization.nonce.length >= 16 &&
      state.testAuthorization.nonce === installed.nonce
    );
  }

  function requireVirtualAuthorization() {
    if (!virtualAuthorized()) {
      state.lastFailureReason = "virtual-connect-test-authorization-required";
      throw new Error(state.lastFailureReason);
    }
  }

  function virtualDevices() {
    if (!virtualAuthorized() || !state.virtual || state.virtual.started !== true) return null;
    const scenario = state.virtual.scenario;
    return [
      {
        id: scenario.localDeviceId,
        name: "Studify Windows",
        isLocal: true,
        isActive: scenario.activeOwner === "local",
        isAvailable: scenario.localVisible !== false,
        isOnline: scenario.localOnline === true
      },
      {
        id: scenario.remoteDeviceId,
        name: state.virtual.remoteName,
        isLocal: false,
        isActive: scenario.activeOwner === "remote",
        isAvailable: scenario.remoteVisible !== false,
        isOnline: scenario.remoteOnline === true
      }
    ];
  }

  function resolvedDevices() {
    return virtualDevices() || nativeDevices();
  }

  function ownerFromDevices(devices) {
    const active = devices.filter(function active(device) { return device.isActive; });
    if (active.length > 1) return "invalid-multiple";
    if (!active.length) return "none";
    return active[0].isLocal ? "local" : "remote";
  }

  function tokenMatchesLocalDevice(token, localDevice) {
    return Boolean(token && localDevice && token.deviceId && token.deviceId === localDevice.id);
  }

  function tokenSessionIsFresh(token, identity) {
    if (!token) return true;
    if (token.playbackId && token.playbackId !== identity.playbackId) return false;
    if (token.sessionId && token.sessionId !== identity.sessionId) return false;
    return true;
  }

  function localFilesIdentity(identity) {
    return Boolean(
      identity &&
      (identity.contextUri === LOCAL_FILES_CONTEXT_URI ||
        /^spotify:local(?::|$)/.test(identity.localUri))
    );
  }

  function canRebindMacPlaybackId(token, identity) {
    return Boolean(
      mode() === "offline" &&
      isMacRuntime() &&
      token &&
      identity &&
      token.playbackId &&
      identity.playbackId &&
      token.playbackId !== identity.playbackId &&
      token.sessionId &&
      identity.sessionId &&
      token.sessionId === identity.sessionId &&
      identity.contextUri === LOCAL_FILES_CONTEXT_URI &&
      /^spotify:local(?::|$)/.test(identity.localUri) &&
      token.queueFingerprint &&
      Array.isArray(token.allowedLocalUris) &&
      token.allowedLocalUris.indexOf(identity.localUri) >= 0
    );
  }

  function rebindMacPlaybackId(token, identity) {
    if (!canRebindMacPlaybackId(token, identity)) return false;
    token.playbackId = identity.playbackId;
    state.playbackIdRebindCount += 1;
    return true;
  }

  function exactMacLocalQueueIntent(identity) {
    return Boolean(
      identity &&
      identity.contextUri === LOCAL_FILES_CONTEXT_URI &&
      /^spotify:local(?::|$)/.test(identity.localUri) &&
      /^spotify:playlist:[A-Za-z0-9]+$/.test(
        identity.sourcePlaylistUri
      ) &&
      /^spotify:track:[A-Za-z0-9]+$/.test(
        identity.sourceTrackUri
      ) &&
      identity.queueFingerprint &&
      Array.isArray(identity.allowedLocalUris) &&
      identity.allowedLocalUris.length > 0 &&
      identity.allowedLocalUris.indexOf(identity.localUri) >= 0
    );
  }

  function macLocalQueueIntentKey(identity) {
    return JSON.stringify([
      String(identity && identity.contextUri || ""),
      String(identity && identity.localUri || ""),
      String(identity && identity.sourcePlaylistUri || ""),
      String(identity && identity.sourceTrackUri || ""),
      String(identity && identity.queueFingerprint || ""),
      Array.isArray(identity && identity.allowedLocalUris)
        ? identity.allowedLocalUris.map(String)
        : []
    ]);
  }

  function cloneMacTransportIntent(intent) {
    if (!intent) return null;
    return {
      generation: Number(intent.generation || 0),
      key: String(intent.key || "")
    };
  }

  function beginLocalTransportIntent(playerState) {
    if (!isMacRuntime() || mode() !== "offline") return null;
    const identity = identityFrom(
      playerState,
      null,
      null,
      false
    );
    if (!exactMacLocalQueueIntent(identity)) return null;
    const intent = {
      generation: ++state.macTransportIntentGeneration,
      key: macLocalQueueIntentKey(identity),
      expectedLocalUri: identity.localUri,
      sourcePlaylistUri: identity.sourcePlaylistUri,
      sourceTrackUri: identity.sourceTrackUri,
      queueFingerprint: identity.queueFingerprint
    };
    state.activeMacTransportIntent = intent;
    return cloneMacTransportIntent(intent);
  }

  function requestedMacTransportIntent(playerState) {
    const requested = playerState &&
      typeof playerState === "object" &&
      playerState.transportIntent;
    if (!requested || typeof requested !== "object") return null;
    return {
      generation: Number(requested.generation || 0),
      key: String(requested.key || "")
    };
  }

  function macTransportIntentIsCurrent(intent, identity) {
    const active = state.activeMacTransportIntent;
    return Boolean(
      !state.destroyed &&
      mode() === "offline" &&
      isMacRuntime() &&
      intent &&
      Number.isSafeInteger(intent.generation) &&
      intent.generation > 0 &&
      intent.key &&
      active &&
      active.generation === intent.generation &&
      active.key === intent.key &&
      intent.key === macLocalQueueIntentKey(identity)
    );
  }

  function supersededMacTransportIntentResult(intent) {
    state.macTransportIntentSupersededCount += 1;
    return {
      ok: false,
      superseded: true,
      failureReason: "mac-transport-intent-superseded",
      mayPauseAccountItem: false,
      transportIntent: cloneMacTransportIntent(intent)
    };
  }

  function supersedeLocalTransportIntent(intent) {
    if (!isMacRuntime() || mode() !== "offline") return false;
    const active = state.activeMacTransportIntent;
    if (!active) return false;
    const requested = intent && typeof intent === "object"
      ? {
          generation: Number(intent.generation || 0),
          key: String(intent.key || "")
        }
      : null;
    if (
      requested &&
      (
        active.generation !== requested.generation ||
        active.key !== requested.key
      )
    ) return false;
    state.macTransportIntentGeneration += 1;
    state.activeMacTransportIntent = null;
    return true;
  }

  function clearMacTransportIntent() {
    if (state.activeMacTransportIntent) {
      state.macTransportIntentGeneration += 1;
    }
    state.activeMacTransportIntent = null;
  }

  function sameOrderedStrings(left, right) {
    return Boolean(
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every(function same(value, index) {
        return String(value) === String(right[index]);
      })
    );
  }

  function macLogicalQueueSourceUris(token) {
    if (
      !token ||
      !/^spotify:playlist:[A-Za-z0-9]+$/.test(
        token.sourcePlaylistUri
      ) ||
      !token.queueFingerprint ||
      !Array.isArray(token.allowedLocalUris)
    ) return [];
    const prefix = token.sourcePlaylistUri + "|";
    if (token.queueFingerprint.indexOf(prefix) !== 0) {
      return [];
    }
    const sourceUris =
      token.queueFingerprint.slice(prefix.length).split("|");
    if (
      sourceUris.length !== token.allowedLocalUris.length ||
      sourceUris.some(function invalid(uri) {
        return !/^spotify:track:[A-Za-z0-9]+$/.test(uri);
      }) ||
      token.queueFingerprint !==
        [token.sourcePlaylistUri].concat(sourceUris).join("|")
    ) return [];
    return sourceUris;
  }

  function macLogicalOriginRequested(playerState) {
    if (
      !isMacRuntime() ||
      mode() !== "offline" ||
      !playerState ||
      typeof playerState !== "object"
    ) return false;
    return [
      "sourcePlaylistUri",
      "sourceTrackUri",
      "allowedLocalUris",
      "queueFingerprint"
    ].some(function present(field) {
      return Object.prototype.hasOwnProperty.call(
        playerState,
        field
      );
    });
  }

  function attestMacLogicalOrigin(
    token,
    reportedIdentity,
    currentIdentity,
    eventKind,
    requested
  ) {
    if (!requested) {
      return { requested: false, ok: true };
    }
    const queueSourceUris =
      macLogicalQueueSourceUris(token);
    const queueIndex = token &&
      Array.isArray(token.allowedLocalUris)
      ? token.allowedLocalUris.indexOf(
          currentIdentity.localUri
        )
      : -1;
    const expectedSourceTrackUri =
      queueIndex >= 0 &&
      queueIndex < queueSourceUris.length
        ? queueSourceUris[queueIndex]
        : "";
    const ok = Boolean(
      eventKind === "songchange" &&
      mode() === "offline" &&
      isMacRuntime() &&
      state.activeOwner === "local" &&
      state.localOwnerToken === token &&
      tokenMatchesLocalDevice(token, state.localDevice) &&
      tokenHasSessionIdentity(token) &&
      token.contextUri === LOCAL_FILES_CONTEXT_URI &&
      currentIdentity.contextUri ===
        LOCAL_FILES_CONTEXT_URI &&
      reportedIdentity.contextUri ===
        LOCAL_FILES_CONTEXT_URI &&
      /^spotify:local(?::|$)/.test(
        currentIdentity.localUri
      ) &&
      reportedIdentity.localUri ===
        currentIdentity.localUri &&
      reportedIdentity.sourcePlaylistUri ===
        token.sourcePlaylistUri &&
      reportedIdentity.queueFingerprint ===
        token.queueFingerprint &&
      sameOrderedStrings(
        reportedIdentity.allowedLocalUris,
        token.allowedLocalUris
      ) &&
      queueIndex >= 0 &&
      expectedSourceTrackUri &&
      reportedIdentity.sourceTrackUri ===
        expectedSourceTrackUri
    );
    return {
      requested: true,
      ok: ok,
      sourceTrackUri: expectedSourceTrackUri,
      localUri: String(currentIdentity.localUri || "")
    };
  }

  function canRebindMacLocalSession(token, identity, eventKind) {
    return Boolean(
      eventKind === "songchange" &&
      mode() === "offline" &&
      isMacRuntime() &&
      state.activeOwner === "local" &&
      tokenMatchesLocalDevice(token, state.localDevice) &&
      tokenHasSessionIdentity(token) &&
      identity &&
      identity.playbackId &&
      identity.sessionId &&
      token.playbackId !== identity.playbackId &&
      token.sessionId !== identity.sessionId &&
      token.contextUri === LOCAL_FILES_CONTEXT_URI &&
      identity.contextUri === LOCAL_FILES_CONTEXT_URI &&
      /^spotify:playlist:[A-Za-z0-9]+$/.test(
        token.sourcePlaylistUri
      ) &&
      /^spotify:track:[A-Za-z0-9]+$/.test(
        token.sourceTrackUri
      ) &&
      /^spotify:local(?::|$)/.test(identity.localUri) &&
      token.queueFingerprint &&
      Array.isArray(token.allowedLocalUris) &&
      token.allowedLocalUris.indexOf(identity.localUri) >= 0 &&
      (!identity.queueFingerprint ||
        identity.queueFingerprint === token.queueFingerprint) &&
      (!identity.sourcePlaylistUri ||
        identity.sourcePlaylistUri === token.sourcePlaylistUri)
    );
  }

  function rebindMacLocalSession(token, identity, eventKind) {
    if (rebindMacPlaybackId(token, identity)) return true;
    if (!canRebindMacLocalSession(token, identity, eventKind)) return false;
    if (token.playbackId !== identity.playbackId) {
      state.playbackIdRebindCount += 1;
    }
    token.playbackId = identity.playbackId;
    token.sessionId = identity.sessionId;
    token.contextUri = identity.contextUri;
    token.expectedLocalUri = identity.localUri;
    state.macSessionRebindCount += 1;
    return true;
  }

  function canRebindMacTransportSession(
    token,
    currentIdentity,
    requestedIdentity,
    transportIntent
  ) {
    const queueSourceUris =
      macLogicalQueueSourceUris(token);
    const requestedQueueIndex =
      token && Array.isArray(token.allowedLocalUris)
        ? token.allowedLocalUris.indexOf(
            requestedIdentity && requestedIdentity.localUri
          )
        : -1;
    return Boolean(
      mode() === "offline" &&
      isMacRuntime() &&
      state.activeOwner === "local" &&
      tokenMatchesLocalDevice(token, state.localDevice) &&
      tokenHasSessionIdentity(token) &&
      macTransportIntentIsCurrent(
        transportIntent,
        requestedIdentity
      ) &&
      exactMacLocalQueueIntent(requestedIdentity) &&
      currentIdentity &&
      currentIdentity.playbackId &&
      currentIdentity.sessionId &&
      token.playbackId !== currentIdentity.playbackId &&
      token.sessionId !== currentIdentity.sessionId &&
      token.contextUri === LOCAL_FILES_CONTEXT_URI &&
      currentIdentity.contextUri === LOCAL_FILES_CONTEXT_URI &&
      /^spotify:local(?::|$)/.test(
        currentIdentity.localUri
      ) &&
      token.sourcePlaylistUri ===
        requestedIdentity.sourcePlaylistUri &&
      token.queueFingerprint ===
        requestedIdentity.queueFingerprint &&
      sameOrderedStrings(
        token.allowedLocalUris,
        requestedIdentity.allowedLocalUris
      ) &&
      requestedQueueIndex >= 0 &&
      queueSourceUris[requestedQueueIndex] ===
        requestedIdentity.sourceTrackUri &&
      token.allowedLocalUris.indexOf(
        currentIdentity.localUri
      ) >= 0
    );
  }

  function rebindMacTransportSession(
    token,
    currentIdentity,
    requestedIdentity,
    transportIntent
  ) {
    if (!canRebindMacTransportSession(
      token,
      currentIdentity,
      requestedIdentity,
      transportIntent
    )) return false;
    token.playbackId = currentIdentity.playbackId;
    token.sessionId = currentIdentity.sessionId;
    token.contextUri = currentIdentity.contextUri;
    token.expectedLocalUri = currentIdentity.localUri;
    state.playbackIdRebindCount += 1;
    state.macSessionRebindCount += 1;
    state.macTransportSessionRebindCount += 1;
    return true;
  }

  function canSettleMacRepeatOneSession(
    token,
    identity,
    expectedLocalUri
  ) {
    return Boolean(
      mode() === "offline" &&
      isMacRuntime() &&
      state.activeOwner === "local" &&
      state.localOwnerToken === token &&
      tokenMatchesLocalDevice(token, state.localDevice) &&
      tokenHasSessionIdentity(token) &&
      identity &&
      token.playbackId !== identity.playbackId &&
      token.sessionId !== identity.sessionId &&
      identity.playbackId &&
      identity.sessionId &&
      token.contextUri === LOCAL_FILES_CONTEXT_URI &&
      identity.contextUri === LOCAL_FILES_CONTEXT_URI &&
      expectedLocalUri &&
      token.expectedLocalUri === expectedLocalUri &&
      identity.localUri === expectedLocalUri &&
      /^spotify:playlist:[A-Za-z0-9]+$/.test(
        token.sourcePlaylistUri
      ) &&
      /^spotify:track:[A-Za-z0-9]+$/.test(
        token.sourceTrackUri
      ) &&
      token.queueFingerprint &&
      Array.isArray(token.allowedLocalUris) &&
      token.allowedLocalUris.indexOf(expectedLocalUri) >= 0
    );
  }

  function settleMacRepeatOneSession(
    token,
    identity,
    expectedLocalUri
  ) {
    if (
      mode() !== "offline" ||
      !isMacRuntime() ||
      state.activeOwner !== "local" ||
      state.localOwnerToken !== token ||
      token.expectedLocalUri !== expectedLocalUri ||
      identity.localUri !== expectedLocalUri
    ) return false;
    if (rebindMacPlaybackId(token, identity)) return true;
    if (!canSettleMacRepeatOneSession(
      token,
      identity,
      expectedLocalUri
    )) return false;
    state.playbackIdRebindCount += 1;
    token.playbackId = identity.playbackId;
    token.sessionId = identity.sessionId;
    token.contextUri = identity.contextUri;
    state.macSessionRebindCount += 1;
    return true;
  }

  function cancelMacRepeatOneSessionSettlement() {
    state.macRepeatOneWatchSequence += 1;
    state.macRepeatOneWatchTimers.forEach(function cancel(timer) {
      try { global.clearTimeout(timer); } catch (_) {}
    });
    state.macRepeatOneWatchTimers = [];
  }

  function scheduleMacRepeatOneSessionSettlement(
    token,
    identity,
    eventKind
  ) {
    // macOS can publish Repeat One's restarted playback/session IDs after its
    // same-item signal. The signal is either an accepted songchange or a
    // witnessed near-end to near-start progress wrap for the exact owned URI.
    // Only that exact confirmed URI may be rebound by this bounded watch.
    if (
      (
        eventKind !== "songchange" &&
        eventKind !== "progress-wrap"
      ) ||
      mode() !== "offline" ||
      !isMacRuntime() ||
      state.activeOwner !== "local" ||
      state.localOwnerToken !== token ||
      !tokenSessionIsFresh(token, identity) ||
      !identity.localUri ||
      token.expectedLocalUri !== identity.localUri
    ) return;
    cancelMacRepeatOneSessionSettlement();
    const expectedLocalUri = identity.localUri;
    const sequence = state.macRepeatOneWatchSequence;
    const startedAt = Date.now();
    state.macRepeatOneWatchCount += 1;
    state.macRepeatOneWatchLastDelayMs = 0;
    state.macRepeatOneWatchSettlementDelayMs = 0;
    state.macRepeatOneWatchTrigger = eventKind;
    state.macRepeatOneProgressWitness = null;
    MAC_REPEAT_ONE_SETTLEMENT_DELAYS_MS.forEach(function schedule(
      delayMs
    ) {
      const timer = global.setTimeout(function settleAfterPlayerCommit() {
        state.macRepeatOneWatchTimers =
          state.macRepeatOneWatchTimers.filter(
            function pending(candidate) {
              return candidate !== timer;
            }
          );
        if (
          state.destroyed ||
          sequence !== state.macRepeatOneWatchSequence ||
          state.localOwnerToken !== token
        ) return;
        refresh();
        if (
          mode() !== "offline" ||
          state.activeOwner !== "local" ||
          state.localOwnerToken !== token
        ) return;
        state.macRepeatOneWatchReadCount += 1;
        state.macRepeatOneWatchLastDelayMs = delayMs;
        Promise.resolve(readPlayerIdentity()).then(
          function settleTrustedIdentity(currentIdentity) {
            if (
              state.destroyed ||
              sequence !== state.macRepeatOneWatchSequence ||
              state.localOwnerToken !== token ||
              tokenSessionIsFresh(token, currentIdentity)
            ) return;
            if (settleMacRepeatOneSession(
              token,
              currentIdentity,
              expectedLocalUri
            )) {
              state.macRepeatOneWatchSettlementDelayMs =
                Math.max(0, Date.now() - startedAt);
              cancelMacRepeatOneSessionSettlement();
            }
          }
        ).catch(function ignoreSettlementFailure() {});
      }, delayMs);
      state.macRepeatOneWatchTimers.push(timer);
    });
  }

  function clearMacRepeatOneProgressWitness() {
    state.macRepeatOneProgressWitness = null;
  }

  function currentPlayerDataIdentity() {
    let playerData = null;
    try {
      playerData = global.Spicetify &&
        global.Spicetify.Player &&
        global.Spicetify.Player.data || null;
    }
    catch (_) {}
    return identityFrom(null, null, playerData, false);
  }

  function observeLocalPlaybackProgress(playerState) {
    if (!isMacRuntime()) {
      clearMacRepeatOneProgressWitness();
      return {
        ok: false,
        observed: false,
        armed: false,
        failureReason: "mac-progress-observation-disabled"
      };
    }
    state.macRepeatOneProgressObservationCount += 1;
    const token = state.localOwnerToken;
    const requested = playerState && typeof playerState === "object"
      ? playerState
      : {};
    const expectedLocalUri = String(
      requested.expectedLocalUri || ""
    );
    const progressMs = Number(requested.progressMs);
    const durationMs = Number(requested.durationMs);
    const currentIdentity = currentPlayerDataIdentity();
    const authorized = Boolean(
      !state.destroyed &&
      mode() === "offline" &&
      state.activeOwner === "local" &&
      tokenMatchesLocalDevice(token, state.localDevice) &&
      tokenHasSessionIdentity(token) &&
      token.contextUri === LOCAL_FILES_CONTEXT_URI &&
      /^spotify:playlist:[A-Za-z0-9]+$/.test(
        token.sourcePlaylistUri
      ) &&
      /^spotify:track:[A-Za-z0-9]+$/.test(
        token.sourceTrackUri
      ) &&
      token.queueFingerprint &&
      Array.isArray(token.allowedLocalUris) &&
      token.allowedLocalUris.indexOf(expectedLocalUri) >= 0 &&
      token.expectedLocalUri === expectedLocalUri &&
      currentIdentity.localUri === expectedLocalUri &&
      (
        !currentIdentity.contextUri ||
        currentIdentity.contextUri === LOCAL_FILES_CONTEXT_URI
      ) &&
      Number.isFinite(progressMs) &&
      progressMs >= 0 &&
      Number.isFinite(durationMs) &&
      durationMs >= 1000 &&
      progressMs <= durationMs + 5000
    );
    if (!authorized) {
      clearMacRepeatOneProgressWitness();
      return {
        ok: false,
        observed: true,
        armed: false,
        failureReason: "mac-progress-observation-not-authorized"
      };
    }

    const nearEndAt = Math.max(
      durationMs * 0.85,
      durationMs - 15000
    );
    const nearStartAt = Math.min(
      durationMs * 0.15,
      15000
    );
    const witnessKey = JSON.stringify([
      token.deviceId,
      token.playbackId,
      token.sessionId,
      expectedLocalUri,
      token.queueFingerprint,
      durationMs
    ]);
    const witness = state.macRepeatOneProgressWitness;
    if (witness && witness.key !== witnessKey) {
      clearMacRepeatOneProgressWitness();
    }
    if (progressMs >= nearEndAt) {
      state.macRepeatOneProgressWitness = {
        key: witnessKey,
        token: token,
        expectedLocalUri: expectedLocalUri,
        durationMs: durationMs,
        highProgressMs: progressMs,
        nearStartAt: nearStartAt,
        observedAt: Date.now()
      };
      return {
        ok: true,
        observed: true,
        armed: false,
        phase: "near-end"
      };
    }

    const currentWitness = state.macRepeatOneProgressWitness;
    if (
      !currentWitness ||
      currentWitness.key !== witnessKey ||
      currentWitness.token !== token ||
      progressMs > currentWitness.nearStartAt
    ) {
      return {
        ok: true,
        observed: true,
        armed: false,
        phase: "progress"
      };
    }

    state.macRepeatOneProgressWrapCount += 1;
    clearMacRepeatOneProgressWitness();
    scheduleMacRepeatOneSessionSettlement(
      token,
      {
        playbackId: token.playbackId,
        sessionId: token.sessionId,
        contextUri: token.contextUri,
        localUri: expectedLocalUri
      },
      "progress-wrap"
    );
    return {
      ok: true,
      observed: true,
      armed: true,
      phase: "wrapped"
    };
  }

  function tokenHasSessionIdentity(token) {
    return Boolean(token && token.playbackId && token.sessionId);
  }

  function canBootstrapMacLocalSession(token, identity) {
    return Boolean(
      mode() === "offline" &&
      isMacRuntime() &&
      state.activeOwner === "local" &&
      tokenMatchesLocalDevice(token, state.localDevice) &&
      !tokenHasSessionIdentity(token) &&
      exactMacLocalQueueIntent(identity) &&
      !identity.playbackId &&
      !identity.sessionId &&
      identity.contextUri === LOCAL_FILES_CONTEXT_URI
    );
  }

  function virtualIsolationIdentity(identity) {
    const scenario = state.virtual && state.virtual.scenario;
    if (!scenario) return identity;
    return Object.assign({}, identity, {
      playbackId: String(scenario.localPlaybackId || identity.playbackId || ""),
      sessionId: String(scenario.localSessionId || identity.sessionId || "")
    });
  }

  function makeLocalOwnerToken(localDevice, identity) {
    return {
      deviceId: String(localDevice && localDevice.id || ""),
      deviceName: String(localDevice && localDevice.name || ""),
      playbackId: String(identity && identity.playbackId || ""),
      sessionId: String(identity && identity.sessionId || ""),
      contextUri: String(identity && identity.contextUri || ""),
      expectedLocalUri: String(identity && identity.localUri || ""),
      sourcePlaylistUri: String(identity && identity.sourcePlaylistUri || ""),
      sourceTrackUri: String(identity && identity.sourceTrackUri || ""),
      allowedLocalUris: Array.isArray(identity && identity.allowedLocalUris)
        ? identity.allowedLocalUris.slice()
        : [],
      queueFingerprint: String(identity && identity.queueFingerprint || ""),
      capturedAt: Date.now()
    };
  }

  function refresh() {
    if (state.destroyed) return getState();
    const devices = resolvedDevices();
    const local = devices.filter(function localDevice(device) { return device.isLocal; });
    const active = devices.filter(function activeDevice(device) { return device.isActive; });
    state.devices = devices;
    state.localDevice = local.length === 1 ? local[0] : null;
    state.activeDevice = active.length === 1 ? active[0] : null;
    state.activeOwner = ownerFromDevices(devices);
    state.settledOwner = state.activeOwner === "local" || state.activeOwner === "remote" ? state.activeOwner : "none";
    state.localOnline = Boolean(state.localDevice && state.localDevice.isOnline !== false);
    state.remoteOnline = devices.some(function remote(device) { return !device.isLocal && device.isOnline !== false; });
    state.lastRefreshAt = Date.now();
    state.status = state.localDevice && state.activeOwner !== "invalid-multiple" ? "ready" : "unavailable";
    if (!state.localDevice) state.lastFailureReason = "local-connect-device-unavailable";
    else if (state.activeOwner === "invalid-multiple") state.lastFailureReason = "multiple-connect-owners";
    else if (state.lastFailureReason === "local-connect-device-unavailable" || state.lastFailureReason === "multiple-connect-owners") state.lastFailureReason = "";
    if (state.localOwnerToken && !tokenMatchesLocalDevice(state.localOwnerToken, state.localDevice)) {
      state.localOwnerToken = null;
      clearMacRepeatOneProgressWitness();
      state.staleSessionRejectionCount += 1;
      state.lastFailureReason = "stale-connect-session-token";
    }
    return getState();
  }

  function captureBeforeOffline() {
    refresh();
    const identity = playerIdentity();
    state.capturedBeforeOffline = {
      activeOwner: state.activeOwner,
      localDeviceId: String(state.localDevice && state.localDevice.id || ""),
      playbackId: identity.playbackId,
      sessionId: identity.sessionId,
      capturedAt: Date.now()
    };
    if (state.activeOwner === "local" && state.localDevice && state.localOnline) {
      state.localOwnerToken = makeLocalOwnerToken(state.localDevice, identity);
    } else {
      state.localOwnerToken = null;
    }
    const virtualScenario = state.virtual && state.virtual.scenario;
    state.isolationConfirmed = Boolean(
      virtualAuthorized() &&
      state.connectPolicy === "NativeIsolation" &&
      virtualScenario &&
      virtualScenario.nativeIsolation === true &&
      virtualScenario.localOnline === false
    );
    state.isolationStrategy = state.isolationConfirmed ? "virtual-native-isolation" : "";
    return getState();
  }

  function delay(milliseconds) {
    return new Promise(function wait(resolve) {
      const schedule = typeof global.setTimeout === "function" ? global.setTimeout.bind(global) : setTimeout;
      schedule(resolve, milliseconds);
    });
  }

  async function waitForLocalOwner(timeoutMs) {
    const deadline = Date.now() + Math.max(100, Number(timeoutMs || 5000));
    do {
      refresh();
      if (state.activeOwner === "local" && state.localDevice) return true;
      await delay(100);
    } while (Date.now() < deadline);
    refresh();
    return state.activeOwner === "local" && Boolean(state.localDevice);
  }

  async function ensureLocalOwner(options) {
    const transfer = Boolean(options && options.transfer === true);
    refresh();
    if (mode() !== "online") {
      state.lastFailureReason = "connect-transfer-requires-online-mode";
      return { ok: false, failureReason: state.lastFailureReason };
    }
    if (!state.localDevice) {
      state.lastFailureReason = "local-connect-device-unavailable";
      return { ok: false, failureReason: state.lastFailureReason };
    }
    if (state.activeOwner === "local") {
      state.localOwnerToken = makeLocalOwnerToken(state.localDevice, await readPlayerIdentity());
      if (!tokenHasSessionIdentity(state.localOwnerToken)) {
        state.localOwnerToken = null;
        if (state.connectPolicy === "NativeIsolation") {
          state.lastFailureReason = "";
          return { ok: true, transferred: false, ownershipOnly: true, owner: "local", token: null };
        }
        state.lastFailureReason = "connect-session-identity-unavailable";
        return { ok: false, failureReason: state.lastFailureReason };
      }
      state.lastFailureReason = "";
      return { ok: true, transferred: false, owner: "local", token: Object.assign({}, state.localOwnerToken) };
    }
    if (!transfer) {
      state.lastFailureReason = state.activeOwner === "remote" ? "remote-connect-device-active" : "local-connect-owner-required";
      return { ok: false, failureReason: state.lastFailureReason };
    }
    if (virtualAuthorized() && state.virtual && state.virtual.started === true) {
      state.transferRequestCount += 1;
      state.virtual.transferCount += 1;
      if (state.virtual.scenario.localOnline !== true || state.virtual.scenario.localVisible === false) {
        state.rejectedTransferCount += 1;
        state.lastFailureReason = "offline-local-device-unreachable";
        return { ok: false, failureReason: state.lastFailureReason, virtual: true };
      }
      state.virtual.scenario.activeOwner = "local";
      state.transferSuccessCount += 1;
      refresh();
      state.localOwnerToken = makeLocalOwnerToken(state.localDevice, {
        playbackId: state.virtual.scenario.localPlaybackId,
        sessionId: state.virtual.scenario.localSessionId
      });
      state.lastFailureReason = "";
      return { ok: true, transferred: true, virtual: true, owner: "local", token: Object.assign({}, state.localOwnerToken) };
    }
    const api = transferApi();
    if (!api || typeof api.pullToLocalDevice !== "function") {
      state.rejectedTransferCount += 1;
      state.lastFailureReason = "connect-transfer-api-unavailable";
      return { ok: false, failureReason: state.lastFailureReason };
    }
    state.transferRequestCount += 1;
    try {
      await Promise.resolve(api.pullToLocalDevice({}));
    }
    catch (error) {
      state.rejectedTransferCount += 1;
      state.lastFailureReason = error && error.message || "connect-transfer-failed";
      return { ok: false, failureReason: state.lastFailureReason };
    }
    if (!await waitForLocalOwner(5000)) {
      state.rejectedTransferCount += 1;
      state.lastFailureReason = "connect-transfer-not-confirmed";
      return { ok: false, failureReason: state.lastFailureReason };
    }
    state.transferSuccessCount += 1;
    state.localOwnerToken = makeLocalOwnerToken(state.localDevice, await readPlayerIdentity());
    if (!tokenHasSessionIdentity(state.localOwnerToken)) {
      state.localOwnerToken = null;
      if (state.connectPolicy === "NativeIsolation") {
        state.lastFailureReason = "";
        return { ok: true, transferred: true, ownershipOnly: true, owner: "local", token: null };
      }
      state.lastFailureReason = "connect-session-identity-unavailable";
      return { ok: false, failureReason: state.lastFailureReason };
    }
    state.lastFailureReason = "";
    return { ok: true, transferred: true, owner: "local", token: Object.assign({}, state.localOwnerToken) };
  }

  function rejectPlayback(reason) {
    state.rejectedPlaybackCount += 1;
    state.lastMayPauseAccountItem = false;
    state.lastFailureReason = reason;
    return { ok: false, failureReason: reason, mayPauseAccountItem: false };
  }

  async function validatePlaybackState(playerState) {
    state.transportValidationCount += 1;
    refresh();
    const offline = mode() === "offline";
    let identity;
    let trustedCurrentIdentity = null;
    let transportIntent = null;
    if (offline && isMacRuntime()) {
      const requestedIdentity = identityFrom(
        playerState,
        null,
        null,
        false
      );
      transportIntent =
        requestedMacTransportIntent(playerState);
      if (
        transportIntent &&
        !macTransportIntentIsCurrent(
          transportIntent,
          requestedIdentity
        )
      ) {
        return supersededMacTransportIntentResult(
          transportIntent
        );
      }
      const currentIdentity = await readPlayerIdentity(
        null,
        function cacheCurrentTransportIdentity() {
          return !transportIntent ||
            macTransportIntentIsCurrent(
              transportIntent,
              requestedIdentity
            );
        }
      );
      if (
        transportIntent &&
        !macTransportIntentIsCurrent(
          transportIntent,
          requestedIdentity
        )
      ) {
        return supersededMacTransportIntentResult(
          transportIntent
        );
      }
      trustedCurrentIdentity = currentIdentity;
      identity = Object.assign({}, requestedIdentity, {
        playbackId: currentIdentity.playbackId,
        sessionId: currentIdentity.sessionId
      });
    }
    else {
      identity = await readPlayerIdentity(playerState);
    }
    const token = state.localOwnerToken;
    if (!state.localDevice) return rejectPlayback("local-connect-device-unavailable");
    if (state.activeOwner === "invalid-multiple") return rejectPlayback("multiple-connect-owners");
    if (offline && state.isolationConfirmed) {
      const isolatedIdentity = virtualIsolationIdentity(identity);
      if (!tokenMatchesLocalDevice(token, state.localDevice)) {
        state.localOwnerToken = makeLocalOwnerToken(state.localDevice, isolatedIdentity);
      } else {
        Object.assign(state.localOwnerToken, {
          playbackId: isolatedIdentity.playbackId || state.localOwnerToken.playbackId,
          sessionId: isolatedIdentity.sessionId || state.localOwnerToken.sessionId,
          contextUri: isolatedIdentity.contextUri || state.localOwnerToken.contextUri,
          expectedLocalUri: isolatedIdentity.localUri || state.localOwnerToken.expectedLocalUri,
          sourcePlaylistUri: isolatedIdentity.sourcePlaylistUri || state.localOwnerToken.sourcePlaylistUri,
          sourceTrackUri: isolatedIdentity.sourceTrackUri || state.localOwnerToken.sourceTrackUri
        });
      }
      state.lastFailureReason = "";
      state.lastMayPauseAccountItem = false;
      return {
        ok: true,
        owner: "isolated-local",
        isolationStrategy: state.isolationStrategy,
        mayPauseAccountItem: false,
        token: Object.assign({}, state.localOwnerToken)
      };
    }
    if (state.activeOwner === "remote") return rejectPlayback("remote-connect-device-active");
    if (offline && !tokenMatchesLocalDevice(token, state.localDevice)) return rejectPlayback("local-connect-owner-token-required");
    if (!offline && state.activeOwner !== "local") return rejectPlayback("local-connect-owner-required");
    if (
      offline &&
      isMacRuntime() &&
      !exactMacLocalQueueIntent(identity)
    ) {
      return rejectPlayback("invalid-local-files-queue-intent");
    }
    if (token && !tokenHasSessionIdentity(token)) {
      if (canBootstrapMacLocalSession(token, identity)) {
        Object.assign(token, {
          contextUri: LOCAL_FILES_CONTEXT_URI,
          expectedLocalUri: identity.localUri,
          sourcePlaylistUri: identity.sourcePlaylistUri,
          sourceTrackUri: identity.sourceTrackUri,
          allowedLocalUris: identity.allowedLocalUris.slice(),
          queueFingerprint: identity.queueFingerprint
        });
        state.macSessionBootstrapCount += 1;
        state.lastFailureReason = "";
        state.lastMayPauseAccountItem = false;
        return {
          ok: true,
          owner: "local-bootstrap",
          isolationStrategy: state.isolationStrategy,
          mayPauseAccountItem: false,
          token: Object.assign({}, token)
        };
      }
      state.localOwnerToken = null;
      state.staleSessionRejectionCount += 1;
      return rejectPlayback("connect-session-identity-unavailable");
    }
    const rebindIdentity = trustedCurrentIdentity
      ? Object.assign({}, trustedCurrentIdentity, {
          allowedLocalUris: identity.allowedLocalUris,
          queueFingerprint: identity.queueFingerprint
        })
      : identity;
    const transportSessionRebound = Boolean(
      token &&
      trustedCurrentIdentity &&
      rebindMacTransportSession(
        token,
        trustedCurrentIdentity,
        identity,
        transportIntent
      )
    );
    if (
      token &&
      !tokenSessionIsFresh(token, identity) &&
      !transportSessionRebound &&
      !rebindMacPlaybackId(token, rebindIdentity)
    ) {
      state.localOwnerToken = null;
      state.staleSessionRejectionCount += 1;
      return rejectPlayback("stale-connect-session-token");
    }
    if (!state.localOwnerToken) state.localOwnerToken = makeLocalOwnerToken(state.localDevice, identity);
    Object.assign(state.localOwnerToken, {
      playbackId: identity.playbackId || state.localOwnerToken.playbackId,
      sessionId: identity.sessionId || state.localOwnerToken.sessionId,
      contextUri: identity.contextUri || state.localOwnerToken.contextUri || LOCAL_FILES_CONTEXT_URI,
      expectedLocalUri: identity.localUri || state.localOwnerToken.expectedLocalUri,
      sourcePlaylistUri: identity.sourcePlaylistUri || state.localOwnerToken.sourcePlaylistUri,
      sourceTrackUri: identity.sourceTrackUri || state.localOwnerToken.sourceTrackUri
    });
    if (offline && isMacRuntime()) {
      state.localOwnerToken.allowedLocalUris =
        identity.allowedLocalUris.slice();
      state.localOwnerToken.queueFingerprint =
        identity.queueFingerprint;
    }
    state.lastFailureReason = "";
    state.lastMayPauseAccountItem = true;
    return {
      ok: true,
      owner: "local",
      isolationStrategy: state.isolationStrategy,
      mayPauseAccountItem: true,
      token: Object.assign({}, state.localOwnerToken)
    };
  }

  async function validatePlayerEvent(playerState) {
    refresh();
    const reportedIdentity = identityFrom(
      playerState,
      null,
      null,
      false
    );
    const identity = await readPlayerIdentity();
    const token = state.localOwnerToken;
    const eventKind = String(playerState && playerState.event || "player");
    const shouldWatchRepeatOneSession = Boolean(
      eventKind === "songchange" &&
      token &&
      tokenSessionIsFresh(token, identity) &&
      token.expectedLocalUri &&
      token.expectedLocalUri === identity.localUri
    );
    const rejectEvent = function reject(reason) {
      state.ignoredRemoteEventCount += 1;
      state.ignoredRemoteEvents[eventKind] = (state.ignoredRemoteEvents[eventKind] || 0) + 1;
      state.lastFailureReason = reason;
      return { ok: false, ignored: true, failureReason: reason };
    };
    const reportedIdentityMatches = [
      "playbackId",
      "sessionId",
      "contextUri",
      "localUri"
    ].every(function matches(field) {
      return !reportedIdentity[field] ||
        reportedIdentity[field] === identity[field];
    });
    if (!reportedIdentityMatches) {
      return rejectEvent("player-event-identity-mismatch");
    }
    if (!state.localDevice || !tokenMatchesLocalDevice(token, state.localDevice)) {
      return rejectEvent("local-connect-owner-token-required");
    }
    if (!tokenHasSessionIdentity(token)) {
      state.staleSessionRejectionCount += 1;
      return rejectEvent("stale-connect-session-token");
    }
    const localContext = localFilesIdentity(identity);
    if (!localContext) return rejectEvent("remote-connect-player-event");
    if (mode() === "offline" && state.isolationConfirmed !== true && state.activeOwner === "remote") {
      return rejectEvent("remote-connect-device-active");
    }
    const logicalOrigin = attestMacLogicalOrigin(
      token,
      reportedIdentity,
      identity,
      eventKind,
      macLogicalOriginRequested(playerState)
    );
    if (logicalOrigin.requested) {
      state.macLogicalOriginValidationCount += 1;
      if (!logicalOrigin.ok) {
        state.macLogicalOriginRejectedCount += 1;
        return rejectEvent(
          "player-event-logical-origin-mismatch"
        );
      }
    }
    if (!tokenSessionIsFresh(token, identity) && !rebindMacLocalSession(token, identity, eventKind)) {
      state.staleSessionRejectionCount += 1;
      return rejectEvent("stale-connect-session-token");
    }
    state.localOwnerToken.playbackId = identity.playbackId || state.localOwnerToken.playbackId;
    state.localOwnerToken.sessionId = identity.sessionId || state.localOwnerToken.sessionId;
    state.localOwnerToken.contextUri = identity.contextUri || state.localOwnerToken.contextUri || LOCAL_FILES_CONTEXT_URI;
    state.localOwnerToken.expectedLocalUri = identity.localUri || state.localOwnerToken.expectedLocalUri;
    if (logicalOrigin.requested) {
      if (
        state.localOwnerToken.sourceTrackUri !==
          logicalOrigin.sourceTrackUri
      ) {
        state.macLogicalOriginAdvanceCount += 1;
      }
      state.localOwnerToken.sourceTrackUri =
        logicalOrigin.sourceTrackUri;
      state.macLogicalOriginSourceTrackUri =
        logicalOrigin.sourceTrackUri;
      state.macLogicalOriginLocalUri =
        logicalOrigin.localUri;
      state.macLogicalOriginUpdatedAt = Date.now();
    }
    if (shouldWatchRepeatOneSession) {
      scheduleMacRepeatOneSessionSettlement(
        state.localOwnerToken,
        identity,
        eventKind
      );
    }
    state.lastFailureReason = "";
    return { ok: true, ignored: false, token: Object.assign({}, state.localOwnerToken) };
  }

  async function confirmLocalPlaybackSession(playerState) {
    refresh();
    const strictMacConfirmation =
      isMacRuntime() && mode() === "offline";
    const requestedIdentity = identityFrom(
      playerState,
      null,
      null,
      false
    );
    const transportIntent = strictMacConfirmation
      ? requestedMacTransportIntent(playerState)
      : null;
    if (
      transportIntent &&
      !macTransportIntentIsCurrent(
        transportIntent,
        requestedIdentity
      )
    ) {
      return supersededMacTransportIntentResult(
        transportIntent
      );
    }
    const isolated = mode() === "offline" && state.isolationConfirmed === true;
    const confirmedLocalOwner = state.activeOwner === "local" &&
      tokenMatchesLocalDevice(state.localOwnerToken, state.localDevice) &&
      tokenHasSessionIdentity(state.localOwnerToken);
    const bootstrapLocalOwner = mode() === "offline" &&
      isMacRuntime() &&
      state.activeOwner === "local" &&
      tokenMatchesLocalDevice(state.localOwnerToken, state.localDevice) &&
      !tokenHasSessionIdentity(state.localOwnerToken) &&
      state.localOwnerToken.queueFingerprint &&
      Array.isArray(state.localOwnerToken.allowedLocalUris) &&
      state.localOwnerToken.allowedLocalUris.length > 0;
    if (!state.localDevice ||
        (!isolated && !confirmedLocalOwner && !bootstrapLocalOwner)) {
      return { ok: false, failureReason: "local-playback-session-confirmation-not-authorized" };
    }
    const trustedIdentity = strictMacConfirmation
      ? await readPlayerIdentity(
          null,
          function cacheCurrentTransportIdentity() {
            return !transportIntent ||
              macTransportIntentIsCurrent(
                transportIntent,
                requestedIdentity
              );
          }
        )
      : await readPlayerIdentity(playerState);
    if (
      transportIntent &&
      !macTransportIntentIsCurrent(
        transportIntent,
        requestedIdentity
      )
    ) {
      return supersededMacTransportIntentResult(
        transportIntent
      );
    }
    const identity = strictMacConfirmation
      ? Object.assign({}, trustedIdentity, {
          sourcePlaylistUri: requestedIdentity.sourcePlaylistUri,
          sourceTrackUri: requestedIdentity.sourceTrackUri,
          allowedLocalUris: requestedIdentity.allowedLocalUris,
          queueFingerprint: requestedIdentity.queueFingerprint
        })
      : trustedIdentity;
    const localContext = strictMacConfirmation
      ? identity.contextUri === LOCAL_FILES_CONTEXT_URI
      : identity.contextUri === LOCAL_FILES_CONTEXT_URI ||
        /^spotify:local(?::|$)/.test(identity.localUri);
    const bootstrapIdentityMatches = !bootstrapLocalOwner || Boolean(
      identity.contextUri === LOCAL_FILES_CONTEXT_URI &&
      state.localOwnerToken.allowedLocalUris.indexOf(
        identity.localUri
      ) >= 0 &&
      identity.queueFingerprint ===
        state.localOwnerToken.queueFingerprint &&
      identity.sourcePlaylistUri ===
        state.localOwnerToken.sourcePlaylistUri &&
      identity.sourceTrackUri ===
        state.localOwnerToken.sourceTrackUri
    );
    const trustedMacConfirmation = !(
      isMacRuntime() &&
      mode() === "offline"
    ) || Boolean(
      requestedIdentity.playbackId === identity.playbackId &&
      requestedIdentity.sessionId === identity.sessionId &&
      requestedIdentity.contextUri ===
        LOCAL_FILES_CONTEXT_URI &&
      requestedIdentity.localUri === identity.localUri &&
      exactMacLocalQueueIntent(requestedIdentity) &&
      state.localOwnerToken.queueFingerprint ===
        requestedIdentity.queueFingerprint &&
      state.localOwnerToken.sourcePlaylistUri ===
        requestedIdentity.sourcePlaylistUri &&
      state.localOwnerToken.sourceTrackUri ===
        requestedIdentity.sourceTrackUri &&
      Array.isArray(state.localOwnerToken.allowedLocalUris) &&
      state.localOwnerToken.allowedLocalUris.length ===
        requestedIdentity.allowedLocalUris.length &&
      requestedIdentity.allowedLocalUris.every(function allowed(uri) {
        return state.localOwnerToken.allowedLocalUris.indexOf(uri) >= 0;
      }) &&
      state.localOwnerToken.allowedLocalUris.indexOf(
        identity.localUri
      ) >= 0
    );
    if (!localContext || !identity.playbackId || !identity.sessionId ||
        !bootstrapIdentityMatches || !trustedMacConfirmation) {
      return rejectPlayback("connect-local-session-confirmation-failed");
    }
    state.localOwnerToken = makeLocalOwnerToken(state.localDevice, identity);
    state.lastFailureReason = "";
    return { ok: true, token: Object.assign({}, state.localOwnerToken) };
  }

  function configureTestSession(authorization) {
    const installed = global.__studifyConnectRunnerAuthorization;
    const validPolicy = authorization && ["PreserveRemote", "RequireLocal", "TransferLocal", "NativeIsolation"].indexOf(String(authorization.connectPolicy || "")) >= 0;
    const validHarness = authorization && ["None", VIRTUAL_HARNESS].indexOf(String(authorization.connectHarness || "")) >= 0;
    if (!installed || !authorization || !validHarness ||
        installed.authorized !== true || authorization.authorized !== true ||
        installed.connectHarness !== authorization.connectHarness ||
        installed.connectPolicy !== authorization.connectPolicy ||
        installed.runnerGenerated !== true || authorization.runnerGenerated !== true ||
        typeof authorization.sessionId !== "string" || authorization.sessionId.length < 16 ||
        installed.sessionId !== authorization.sessionId ||
        typeof authorization.nonce !== "string" || authorization.nonce.length < 16 ||
        installed.nonce !== authorization.nonce ||
        !validPolicy) {
      state.testAuthorization = null;
      state.virtual = null;
      state.connectPolicy = "PreserveRemote";
      state.lastFailureReason = "virtual-connect-test-authorization-required";
      throw new Error(state.lastFailureReason);
    }
    state.testAuthorization = {
      authorized: true,
      connectHarness: String(authorization.connectHarness),
      connectPolicy: String(authorization.connectPolicy || "PreserveRemote"),
      runnerGenerated: true,
      sessionId: authorization.sessionId,
      nonce: authorization.nonce
    };
    state.connectPolicy = state.testAuthorization.connectPolicy;
    if (state.testAuthorization.connectHarness !== VIRTUAL_HARNESS) state.virtual = null;
    state.lastFailureReason = "";
    return {
      ok: true,
      sessionId: authorization.sessionId,
      connectHarness: state.testAuthorization.connectHarness,
      connectPolicy: state.connectPolicy,
      virtualAuthorized: virtualAuthorized()
    };
  }

  function clearTestSession(authorization) {
    const installed = global.__studifyConnectRunnerAuthorization;
    const configured = state.testAuthorization;
    const exact = Boolean(
      installed &&
      configured &&
      authorization &&
      installed.authorized === true &&
      configured.authorized === true &&
      authorization.authorized === true &&
      installed.runnerGenerated === true &&
      configured.runnerGenerated === true &&
      authorization.runnerGenerated === true &&
      installed.connectHarness === configured.connectHarness &&
      installed.connectHarness === authorization.connectHarness &&
      installed.connectPolicy === configured.connectPolicy &&
      installed.connectPolicy === authorization.connectPolicy &&
      installed.sessionId === configured.sessionId &&
      installed.sessionId === authorization.sessionId &&
      installed.nonce === configured.nonce &&
      installed.nonce === authorization.nonce
    );
    if (!exact) {
      state.lastFailureReason =
        "virtual-connect-test-authorization-required";
      throw new Error(state.lastFailureReason);
    }
    state.virtual = null;
    state.testAuthorization = null;
    state.connectPolicy = "PreserveRemote";
    state.isolationConfirmed = false;
    state.isolationStrategy = "";
    clearMacTransportIntent();
    state.localOwnerToken = null;
    state.capturedBeforeOffline = null;
    state.lastFailureReason = "";
    refresh();
    return { ok: true, cleared: true, harness: "None" };
  }

  function defaultVirtualScenario() {
    const suffix = state.testAuthorization.sessionId.slice(-8);
    return {
      localOnline: true,
      remoteOnline: true,
      localVisible: true,
      remoteVisible: true,
      activeOwner: "remote",
      nativeIsolation: false,
      localDeviceId: "virtual-local-" + suffix,
      remoteDeviceId: "virtual-remote-" + suffix,
      localPlaybackId: "local-playback-" + suffix,
      localSessionId: "local-session-" + suffix,
      remotePlaybackId: "remote-playback-" + suffix,
      remoteSessionId: "remote-session-" + suffix
    };
  }

  function startVirtualConnectSession(options) {
    requireVirtualAuthorization();
    state.virtual = {
      started: true,
      remoteName: String(options && options.remoteName || "Virtual macOS"),
      scenario: defaultVirtualScenario(),
      remotePlayback: {
        playbackId: "",
        sessionId: "",
        playing: false,
        paused: true,
        trackUri: "",
        progressMs: 0,
        repeat: 0,
        shuffle: false,
        volume: 1
      },
      transferCount: 0
    };
    state.virtual.remotePlayback.playbackId = state.virtual.scenario.remotePlaybackId;
    state.virtual.remotePlayback.sessionId = state.virtual.scenario.remoteSessionId;
    refresh();
    return getState();
  }

  function setVirtualConnectScenario(scenario) {
    requireVirtualAuthorization();
    if (!state.virtual || state.virtual.started !== true) throw new Error("virtual-connect-session-not-started");
    const next = scenario || {};
    if (next.remotePlayback && typeof next.remotePlayback === "object") {
      Object.assign(state.virtual.remotePlayback, next.remotePlayback);
    }
    else if (typeof next.remotePlayback === "string") {
      const playbackState = String(next.remotePlayback);
      if (playbackState === "playing") {
        state.virtual.remotePlayback.playing = true;
        state.virtual.remotePlayback.paused = false;
      }
      else if (playbackState === "paused") {
        state.virtual.remotePlayback.playing = false;
        state.virtual.remotePlayback.paused = true;
      }
      else if (playbackState === "stopped") {
        state.virtual.remotePlayback.playing = false;
        state.virtual.remotePlayback.paused = false;
      }
    }
    Object.keys(next).filter(function scenarioField(name) { return name !== "remotePlayback"; }).forEach(function assign(name) {
      state.virtual.scenario[name] = next[name];
    });
    if (next.remotePlaybackId != null) {
      state.virtual.scenario.remotePlaybackId = String(next.remotePlaybackId);
      state.virtual.remotePlayback.playbackId = String(next.remotePlaybackId);
    }
    if (next.remoteSessionId != null) {
      state.virtual.scenario.remoteSessionId = String(next.remoteSessionId);
      state.virtual.remotePlayback.sessionId = String(next.remoteSessionId);
    }
    if (["none", "local", "remote"].indexOf(state.virtual.scenario.activeOwner) < 0) {
      throw new Error("invalid-virtual-connect-owner");
    }
    if (mode() === "offline" && state.connectPolicy === "NativeIsolation" &&
        state.virtual.scenario.nativeIsolation === true &&
        state.virtual.scenario.localOnline === false) {
      state.isolationConfirmed = true;
      state.isolationStrategy = "virtual-native-isolation";
    }
    refresh();
    return getState();
  }

  function emitVirtualRemotePlayback(event) {
    requireVirtualAuthorization();
    if (!state.virtual || state.virtual.started !== true) throw new Error("virtual-connect-session-not-started");
    const kind = String(event && event.event || "");
    state.remoteEventCount += 1;
    state.remoteTransportCounts[kind || "unknown"] = (state.remoteTransportCounts[kind || "unknown"] || 0) + 1;
    if (mode() === "offline" && state.isolationConfirmed) {
      state.ignoredRemoteEventCount += 1;
      state.ignoredRemoteEvents[kind || "unknown"] = (state.ignoredRemoteEvents[kind || "unknown"] || 0) + 1;
      return { ok: true, ignored: true, event: kind };
    }
    const playback = state.virtual.remotePlayback;
    if (event && event.trackUri) playback.trackUri = String(event.trackUri);
    if (event && event.progressMs != null) playback.progressMs = Number(event.progressMs) || 0;
    if (event && event.volume != null) playback.volume = Number(event.volume);
    if (event && event.repeat != null) playback.repeat = Number(event.repeat) || 0;
    if (event && event.shuffle != null) playback.shuffle = event.shuffle === true;
    if (kind === "play") { playback.playing = true; playback.paused = false; }
    if (kind === "pause") { playback.playing = false; playback.paused = true; }
    if (kind === "resume") { playback.playing = true; playback.paused = false; }
    state.virtual.scenario.activeOwner = "remote";
    refresh();
    return { ok: true, ignored: false, event: kind };
  }

  function emitVirtualRemoteTransfer(options) {
    requireVirtualAuthorization();
    if (!state.virtual || state.virtual.started !== true) throw new Error("virtual-connect-session-not-started");
    const target = String(options && options.target || "");
    state.virtual.transferCount += 1;
    if (target === "local" && (state.virtual.scenario.localOnline !== true || state.isolationConfirmed)) {
      state.rejectedTransferCount += 1;
      return { ok: false, rejected: true, failureReason: "offline-local-device-unreachable" };
    }
    if (target !== "local" && target !== "remote") throw new Error("invalid-virtual-transfer-target");
    state.virtual.scenario.activeOwner = target;
    refresh();
    return { ok: true, target: target };
  }

  function reconnectVirtualDevice(options) {
    requireVirtualAuthorization();
    if (!state.virtual || state.virtual.started !== true) throw new Error("virtual-connect-session-not-started");
    const device = String(options && options.device || "");
    const winner = String(options && options.winner || "");
    if (device === "local") state.virtual.scenario.localOnline = true;
    else if (device === "remote") state.virtual.scenario.remoteOnline = true;
    else throw new Error("invalid-virtual-device");
    if (winner === "local" || winner === "remote" || winner === "none") state.virtual.scenario.activeOwner = winner;
    else throw new Error("invalid-virtual-connect-owner");
    if (device === "local") {
      state.isolationConfirmed = false;
      state.isolationStrategy = "";
    }
    refresh();
    return getState();
  }

  function stopVirtualConnectSession() {
    requireVirtualAuthorization();
    state.virtual = null;
    state.isolationConfirmed = false;
    state.isolationStrategy = "";
    clearMacTransportIntent();
    state.localOwnerToken = null;
    refresh();
    return getState();
  }

  function handleOfflineChange(event) {
    const offline = Boolean(event && event.detail && event.detail.offline);
    if (offline) return;
    cancelMacRepeatOneSessionSettlement();
    clearMacRepeatOneProgressWitness();
    clearMacTransportIntent();
    state.isolationConfirmed = false;
    state.isolationStrategy = "";
    state.localOwnerToken = null;
    state.capturedBeforeOffline = null;
    state.lastFailureReason = "";
    refresh();
  }

  function addListener(target, name, handler) {
    if (!target || typeof target.addEventListener !== "function") return;
    target.addEventListener(name, handler);
    state.listeners.push({ target: target, name: name, handler: handler });
  }

  function getState() {
    const virtual = state.virtual;
    const localVisible = Boolean(state.localDevice && state.localDevice.isAvailable !== false);
    const remoteDevices = state.devices.filter(function remote(device) { return !device.isLocal; });
    const remoteVisible = remoteDevices.some(function visible(device) { return device.isAvailable !== false; });
    const localReachable = mode() === "online" && state.localOnline;
    const sessionIds = [];
    if (state.localOwnerToken && state.localOwnerToken.sessionId) {
      sessionIds.push(state.localOwnerToken.sessionId);
    }
    else if (virtual && virtual.scenario.localSessionId) {
      sessionIds.push(String(virtual.scenario.localSessionId));
    }
    if (virtual && virtual.scenario.remoteSessionId) sessionIds.push(String(virtual.scenario.remoteSessionId));
    const independentSessionCount = Array.from(new Set(sessionIds.filter(Boolean))).length;
    return {
      version: VERSION,
      status: state.status,
      mode: mode(),
      devices: state.devices.map(function copy(device) { return Object.assign({}, device); }),
      localDevice: state.localDevice ? Object.assign({}, state.localDevice) : null,
      activeDevice: state.activeDevice ? Object.assign({}, state.activeDevice) : null,
      activeOwner: state.activeOwner,
      settledOwner: state.settledOwner,
      onlineOwnerCount: state.activeOwner === "local"
        ? Number(localReachable)
        : state.activeOwner === "remote"
          ? Number(state.remoteOnline)
          : 0,
      localOnline: state.localOnline,
      remoteOnline: state.remoteOnline,
      localVisible: localVisible,
      remoteVisible: remoteVisible,
      localReachable: localReachable,
      remoteReachable: state.remoteOnline,
      localOwnerToken: state.localOwnerToken ? Object.assign({}, state.localOwnerToken) : null,
      capturedBeforeOffline: state.capturedBeforeOffline ? Object.assign({}, state.capturedBeforeOffline) : null,
      isolationConfirmed: state.isolationConfirmed,
      isolationStrategy: state.isolationStrategy,
      transferRequestCount: state.transferRequestCount,
      transferSuccessCount: state.transferSuccessCount,
      transferCount: state.transferRequestCount,
      rejectedTransferCount: state.rejectedTransferCount,
      transportValidationCount: state.transportValidationCount,
      transportCount: state.transportValidationCount,
      localTransportCount: state.transportValidationCount,
      rejectedPlaybackCount: state.rejectedPlaybackCount,
      lastMayPauseAccountItem: state.lastMayPauseAccountItem,
      ignoredRemoteEventCount: state.ignoredRemoteEventCount,
      ignoredRemoteEvents: Object.assign({}, state.ignoredRemoteEvents),
      remoteEventCount: state.remoteEventCount,
      remoteTransportCount: state.remoteEventCount,
      remoteTransportCounts: Object.assign({}, state.remoteTransportCounts),
      independentSessionCount: independentSessionCount,
      crossSessionMutationCount: state.crossSessionMutationCount,
      staleSessionRejectionCount: state.staleSessionRejectionCount,
      staleTokenRejectCount: state.staleSessionRejectionCount,
      playbackIdRebindCount: state.playbackIdRebindCount,
      macSessionRebindCount: state.macSessionRebindCount,
      macSessionBootstrapCount: state.macSessionBootstrapCount,
      macLogicalOriginValidationCount:
        state.macLogicalOriginValidationCount,
      macLogicalOriginAdvanceCount:
        state.macLogicalOriginAdvanceCount,
      macLogicalOriginRejectedCount:
        state.macLogicalOriginRejectedCount,
      macLogicalOriginSourceTrackUri:
        state.macLogicalOriginSourceTrackUri,
      macLogicalOriginLocalUri:
        state.macLogicalOriginLocalUri,
      macLogicalOriginUpdatedAt:
        state.macLogicalOriginUpdatedAt,
      macRepeatOneWatchCount: state.macRepeatOneWatchCount,
      macRepeatOneWatchReadCount:
        state.macRepeatOneWatchReadCount,
      macRepeatOneWatchLastDelayMs:
        state.macRepeatOneWatchLastDelayMs,
      macRepeatOneWatchSettlementDelayMs:
        state.macRepeatOneWatchSettlementDelayMs,
      macRepeatOneWatchTrigger:
        state.macRepeatOneWatchTrigger,
      macRepeatOneProgressObservationCount:
        state.macRepeatOneProgressObservationCount,
      macRepeatOneProgressWrapCount:
        state.macRepeatOneProgressWrapCount,
      macRepeatOneWatchPendingCount:
        state.macRepeatOneWatchTimers.length,
      macTransportIntentGeneration:
        state.macTransportIntentGeneration,
      activeMacTransportIntent:
        cloneMacTransportIntent(
          state.activeMacTransportIntent
        ),
      macTransportIntentSupersededCount:
        state.macTransportIntentSupersededCount,
      macTransportSessionRebindCount:
        state.macTransportSessionRebindCount,
      lastFailureReason: state.lastFailureReason,
      failureReason: state.lastFailureReason,
      lastRefreshAt: state.lastRefreshAt,
      connectPolicy: state.connectPolicy,
      policy: state.connectPolicy,
      connectHarness: state.testAuthorization && state.testAuthorization.connectHarness || "None",
      harness: state.testAuthorization && state.testAuthorization.connectHarness || "None",
      testAuthorized: virtualAuthorized(),
      testSessionConfigured: Boolean(state.testAuthorization),
      testSessionId: state.testAuthorization && state.testAuthorization.sessionId || "",
      harnessActive: Boolean(virtual && virtual.started),
      virtualSessionActive: Boolean(virtual && virtual.started),
      virtual: virtual ? {
        active: virtual.started === true,
        sessionId: state.testAuthorization && state.testAuthorization.sessionId || "",
        remoteName: virtual.remoteName
      } : null,
      virtualRemoteName: virtual && virtual.remoteName || "",
      remoteName: virtual && virtual.remoteName || "",
      remoteDevice: remoteDevices.length === 1 ? Object.assign({}, remoteDevices[0]) : null,
      virtualScenario: virtual ? Object.assign({}, virtual.scenario) : null,
      virtualRemotePlayback: virtual ? Object.assign({}, virtual.remotePlayback) : null,
      virtualTransferCount: virtual && virtual.transferCount || 0,
      localPlaybackId: state.localOwnerToken && state.localOwnerToken.playbackId || virtual && virtual.scenario.localPlaybackId || "",
      localSessionId: state.localOwnerToken && state.localOwnerToken.sessionId || virtual && virtual.scenario.localSessionId || "",
      remotePlaybackId: virtual && virtual.scenario.remotePlaybackId || "",
      remoteSessionId: virtual && virtual.scenario.remoteSessionId || "",
      localPlaybackState: state.localOwnerToken && state.localOwnerToken.expectedLocalUri ? "playing" : "stopped",
      remotePlaybackState: virtual
        ? virtual.remotePlayback.playing === true ? "playing" : virtual.remotePlayback.paused === true ? "paused" : "stopped"
        : "stopped",
      transportCounts: {
        ownershipValidations: state.transportValidationCount,
        transferRequests: state.transferRequestCount,
        transferSuccesses: state.transferSuccessCount,
        rejectedTransfers: state.rejectedTransferCount,
        remoteEvents: state.remoteEventCount,
        ignoredRemoteEvents: state.ignoredRemoteEventCount
      }
    };
  }

  function destroy() {
    state.destroyed = true;
    cancelMacRepeatOneSessionSettlement();
    clearMacRepeatOneProgressWitness();
    clearMacTransportIntent();
    state.listeners.forEach(function remove(record) {
      try { record.target.removeEventListener(record.name, record.handler); } catch (_) {}
    });
    state.listeners = [];
    state.virtual = null;
    state.testAuthorization = null;
    state.localOwnerToken = null;
    state.isolationConfirmed = false;
    state.status = "destroyed";
  }

  global.__studifyNativeConnectOwnership = {
    version: VERSION,
    refresh: refresh,
    captureBeforeOffline: captureBeforeOffline,
    ensureLocalOwner: ensureLocalOwner,
    beginLocalTransportIntent: beginLocalTransportIntent,
    supersedeLocalTransportIntent:
      supersedeLocalTransportIntent,
    validatePlaybackState: validatePlaybackState,
    validatePlayerEvent: validatePlayerEvent,
    observeLocalPlaybackProgress:
      observeLocalPlaybackProgress,
    confirmLocalPlaybackSession: confirmLocalPlaybackSession,
    getState: getState,
    destroy: destroy,
    configureTestSession: configureTestSession,
    clearTestSession: clearTestSession,
    startVirtualConnectSession: startVirtualConnectSession,
    setVirtualConnectScenario: setVirtualConnectScenario,
    emitVirtualRemotePlayback: emitVirtualRemotePlayback,
    emitVirtualRemoteTransfer: emitVirtualRemoteTransfer,
    reconnectVirtualDevice: reconnectVirtualDevice,
    stopVirtualConnectSession: stopVirtualConnectSession
  };

  addListener(global, "studify:offlinechange", handleOfflineChange);
  refresh();
})(window);
