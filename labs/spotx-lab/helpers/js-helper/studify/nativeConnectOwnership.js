(function installStudifyNativeConnectOwnership(global) {
  "use strict";

  const VERSION = "1.0.1";
  const LOCAL_FILES_CONTEXT_URI = "spotify:internal:local-files";
  const VIRTUAL_HARNESS = "Virtual";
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
    return {
      playbackId: String(source.playbackId || merged.playbackId || merged.playback_id || ""),
      sessionId: String(source.sessionId || merged.sessionId || merged.session_id || ""),
      contextUri: String(source.contextUri || context.uri || merged.contextUri || ""),
      localUri: String(source.expectedLocalUri || source.localUri || item.uri || ""),
      sourcePlaylistUri: String(source.sourcePlaylistUri || ""),
      sourceTrackUri: String(source.sourceTrackUri || "")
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

  async function readPlayerIdentity(playerState) {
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
    state.playerIdentityCache = identity;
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

  function tokenHasSessionIdentity(token) {
    return Boolean(token && token.playbackId && token.sessionId);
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
    const identity = await readPlayerIdentity(playerState);
    const offline = mode() === "offline";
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
    if (token && !tokenHasSessionIdentity(token)) {
      state.localOwnerToken = null;
      state.staleSessionRejectionCount += 1;
      return rejectPlayback("connect-session-identity-unavailable");
    }
    if (token && !tokenSessionIsFresh(token, identity)) {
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
    const identity = await readPlayerIdentity(playerState);
    const token = state.localOwnerToken;
    const eventKind = String(playerState && playerState.event || "player");
    const rejectEvent = function reject(reason) {
      state.ignoredRemoteEventCount += 1;
      state.ignoredRemoteEvents[eventKind] = (state.ignoredRemoteEvents[eventKind] || 0) + 1;
      state.lastFailureReason = reason;
      return { ok: false, ignored: true, failureReason: reason };
    };
    if (!state.localDevice || !tokenMatchesLocalDevice(token, state.localDevice)) {
      return rejectEvent("local-connect-owner-token-required");
    }
    if (!tokenHasSessionIdentity(token) || !tokenSessionIsFresh(token, identity)) {
      state.staleSessionRejectionCount += 1;
      return rejectEvent("stale-connect-session-token");
    }
    const localContext = identity.contextUri === LOCAL_FILES_CONTEXT_URI || /^spotify:local(?::|$)/.test(identity.localUri);
    if (!localContext) return rejectEvent("remote-connect-player-event");
    if (mode() === "offline" && state.isolationConfirmed !== true && state.activeOwner === "remote") {
      return rejectEvent("remote-connect-device-active");
    }
    state.localOwnerToken.contextUri = identity.contextUri || state.localOwnerToken.contextUri || LOCAL_FILES_CONTEXT_URI;
    state.localOwnerToken.expectedLocalUri = identity.localUri || state.localOwnerToken.expectedLocalUri;
    state.lastFailureReason = "";
    return { ok: true, ignored: false, token: Object.assign({}, state.localOwnerToken) };
  }

  async function confirmLocalPlaybackSession(playerState) {
    refresh();
    const isolated = mode() === "offline" && state.isolationConfirmed === true;
    const confirmedLocalOwner = state.activeOwner === "local" &&
      tokenMatchesLocalDevice(state.localOwnerToken, state.localDevice) &&
      tokenHasSessionIdentity(state.localOwnerToken);
    if (!state.localDevice || (!isolated && !confirmedLocalOwner)) {
      return { ok: false, failureReason: "local-playback-session-confirmation-not-authorized" };
    }
    const identity = await readPlayerIdentity(playerState);
    const localContext = identity.contextUri === LOCAL_FILES_CONTEXT_URI || /^spotify:local(?::|$)/.test(identity.localUri);
    if (!localContext || !identity.playbackId || !identity.sessionId) {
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
    state.localOwnerToken = null;
    refresh();
    return getState();
  }

  function handleOfflineChange(event) {
    const offline = Boolean(event && event.detail && event.detail.offline);
    if (offline) return;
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
    validatePlaybackState: validatePlaybackState,
    validatePlayerEvent: validatePlayerEvent,
    confirmLocalPlaybackSession: confirmLocalPlaybackSession,
    getState: getState,
    destroy: destroy,
    configureTestSession: configureTestSession,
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
