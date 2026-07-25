import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const sourcePath = path.resolve(process.cwd(), 'labs/spotx-lab/helpers/js-helper/studify/nativeConnectOwnership.js');
const source = fs.readFileSync(sourcePath, 'utf8');

function createHarness({
  devices = [],
  mode = 'online',
  withConnectApi = true,
  withTransferApi = true,
  playerData = { playbackId: 'playback-default', sessionId: 'session-default' },
  asyncPlayerState = false,
  runnerAuthorization = null,
  transferDelayMs = 0
} = {}) {
  let currentMode = mode;
  const transferCalls = [];
  const listeners = new Map();
  const connectState = { devices: devices.map((device) => ({ ...device })) };
  const window = {
    ...(runnerAuthorization ? { __studifyConnectRunnerAuthorization: { ...runnerAuthorization } } : {}),
    __studifyModeStore: { get() { return currentMode; } },
    Spicetify: {
      Platform: {
        ...(withConnectApi ? { ConnectAPI: { state: connectState } } : {}),
        ...(withTransferApi ? {
          ConnectTransferAPI: {
            async pullToLocalDevice(options) {
              transferCalls.push(options);
              const update = () => connectState.devices.forEach((device) => { device.isActive = device.isLocal === true; });
              if (transferDelayMs > 0) setTimeout(update, transferDelayMs);
              else update();
            }
          }
        } : {}),
        PlayerAPI: { getState() {
          const snapshot = { ...playerData };
          return asyncPlayerState ? Promise.resolve(snapshot) : snapshot;
        } }
      },
      Player: { data: { ...playerData } }
    },
    addEventListener(name, handler) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(handler);
    },
    removeEventListener(name, handler) {
      listeners.set(name, (listeners.get(name) || []).filter((candidate) => candidate !== handler));
    },
    dispatch(name, detail) {
      (listeners.get(name) || []).slice().forEach((handler) => handler({ type: name, detail }));
    },
    Date,
    Promise,
    setTimeout,
    clearTimeout,
    console
  };
  window.window = window;
  vm.createContext(window);
  new vm.Script(source, { filename: sourcePath }).runInContext(window);
  return {
    window,
    adapter: window.__studifyNativeConnectOwnership,
    connectState,
    transferCalls,
    setMode(next) { currentMode = next; }
  };
}

const localDevice = {
  id: 'windows-local-id',
  name: 'Windows',
  isLocal: true,
  isActive: true,
  isAvailable: true,
  isOnline: true
};
const remoteDevice = {
  id: 'mac-remote-id',
  name: 'MacBook',
  isLocal: false,
  isActive: false,
  isAvailable: true,
  isOnline: true
};
const nativeIsolationAuthorization = {
  authorized: true,
  connectHarness: 'Virtual',
  connectPolicy: 'NativeIsolation',
  runnerGenerated: true,
  sessionId: 'runner-generated-session-0001',
  nonce: 'runner-generated-nonce-000001'
};

test('resolves Windows exclusively through isLocal and captures a session-scoped online owner token', () => {
  const harness = createHarness({
    devices: [
      { ...remoteDevice, name: 'Windows-looking remote' },
      { ...localDevice, name: 'Arbitrary local renderer' }
    ],
    playerData: { playbackId: 'playback-1', sessionId: 'session-1' }
  });

  harness.adapter.captureBeforeOffline();
  const state = harness.adapter.getState();
  assert.equal(state.localDevice.id, localDevice.id);
  assert.equal(state.activeOwner, 'local');
  assert.equal(state.localOwnerToken.deviceId, localDevice.id);
  assert.equal(state.localOwnerToken.playbackId, 'playback-1');
  assert.equal(state.localOwnerToken.sessionId, 'session-1');
});

test('explicit online preparation is the only path that pulls playback to the local device', async () => {
  const harness = createHarness({
    devices: [{ ...localDevice, isActive: false }, { ...remoteDevice, isActive: true }]
  });

  const preserved = await harness.adapter.ensureLocalOwner({ transfer: false });
  assert.equal(preserved.ok, false);
  assert.equal(preserved.failureReason, 'remote-connect-device-active');
  assert.equal(harness.transferCalls.length, 0);

  const transferred = await harness.adapter.ensureLocalOwner({ transfer: true });
  assert.equal(transferred.ok, true);
  assert.equal(transferred.transferred, true);
  assert.equal(harness.transferCalls.length, 1);
  assert.equal(Object.keys(harness.transferCalls[0]).length, 0);
  assert.equal(harness.adapter.getState().activeOwner, 'local');
});

test('real explicit transfer polls until Connect reports the local device active', async () => {
  const harness = createHarness({
    devices: [{ ...localDevice, isActive: false }, { ...remoteDevice, isActive: true }],
    transferDelayMs: 120
  });
  const transferred = await harness.adapter.ensureLocalOwner({ transfer: true });
  assert.equal(transferred.ok, true);
  assert.equal(harness.transferCalls.length, 1);
  assert.equal(harness.adapter.getState().activeOwner, 'local');
  assert.equal(harness.adapter.getState().transferRequestCount, 1);
  assert.equal(harness.adapter.getState().transferSuccessCount, 1);
});

test('NativeIsolation preparation may establish the real local owner before a playback session identity exists', async () => {
  const authorization = {
    ...nativeIsolationAuthorization,
    sessionId: 'runner-generated-session-owner-only',
    nonce: 'runner-generated-nonce-owner-only'
  };
  const harness = createHarness({
    devices: [{ ...localDevice, isActive: false }, { ...remoteDevice, isActive: true }],
    playerData: {},
    runnerAuthorization: authorization
  });
  harness.adapter.configureTestSession({ ...authorization });

  const result = await harness.adapter.ensureLocalOwner({ transfer: true });

  assert.equal(result.ok, true);
  assert.equal(result.transferred, true);
  assert.equal(result.ownershipOnly, true);
  assert.equal(result.token, null);
  assert.equal(harness.adapter.getState().activeOwner, 'local');
  assert.equal(harness.adapter.getState().localOwnerToken, null);
  assert.equal(harness.transferCalls.length, 1);
});

test('missing Connect and transfer APIs fail closed', async () => {
  const missingConnect = createHarness({ withConnectApi: false });
  const validation = await missingConnect.adapter.validatePlaybackState({ expectedLocalUri: 'spotify:local:test' });
  assert.equal(validation.ok, false);
  assert.equal(validation.failureReason, 'local-connect-device-unavailable');

  const missingTransfer = createHarness({
    devices: [{ ...localDevice, isActive: false }, { ...remoteDevice, isActive: true }],
    withTransferApi: false
  });
  const result = await missingTransfer.adapter.ensureLocalOwner({ transfer: true });
  assert.equal(result.ok, false);
  assert.equal(result.failureReason, 'connect-transfer-api-unavailable');
});

test('remote ownership rejects repeated playback attempts without transfer or remote fallthrough', async () => {
  const harness = createHarness({
    devices: [{ ...localDevice, isActive: false }, { ...remoteDevice, isActive: true }]
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const first = await harness.adapter.validatePlaybackState({
    expectedLocalUri: 'spotify:local:Fixture:One:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA'
  });
  const second = await harness.adapter.validatePlaybackState({
    expectedLocalUri: 'spotify:local:Fixture:One:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA'
  });

  assert.equal(first.ok, false);
  assert.equal(first.failureReason, 'remote-connect-device-active');
  assert.equal(first.mayPauseAccountItem, false);
  assert.equal(second.ok, false);
  assert.equal(harness.transferCalls.length, 0);
  assert.equal(harness.adapter.getState().rejectedPlaybackCount, 2);
});

test('local owner token captured online authorizes offline playback and may pause only the local account item', async () => {
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData: { playbackId: 'playback-local', sessionId: 'session-local' }
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const validation = await harness.adapter.validatePlaybackState({
    expectedLocalUri: 'spotify:local:Fixture:One:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    contextUri: 'spotify:internal:local-files'
  });
  assert.equal(validation.ok, true);
  assert.equal(validation.owner, 'local');
  assert.equal(validation.mayPauseAccountItem, true);
  assert.equal(validation.token.expectedLocalUri, 'spotify:local:Fixture:One:id');
  assert.equal(validation.token.sourcePlaylistUri, 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA');
});

test('production sessions reject every virtual harness entry point', () => {
  const harness = createHarness({ devices: [{ ...localDevice }, { ...remoteDevice }] });
  const calls = [
    () => harness.adapter.startVirtualConnectSession({ remoteName: 'Virtual macOS' }),
    () => harness.adapter.setVirtualConnectScenario({ activeOwner: 'remote' }),
    () => harness.adapter.emitVirtualRemotePlayback({ event: 'play' }),
    () => harness.adapter.emitVirtualRemoteTransfer({ target: 'local' }),
    () => harness.adapter.reconnectVirtualDevice({ device: 'local', winner: 'remote' }),
    () => harness.adapter.stopVirtualConnectSession()
  ];
  calls.forEach((call) => assert.throws(call, /virtual-connect-test-authorization-required/));
  assert.throws(
    () => harness.adapter.configureTestSession({
      connectHarness: 'Virtual',
      connectPolicy: 'NativeIsolation',
      authorized: true,
      runnerGenerated: true,
      sessionId: 'runner-session-123456',
      nonce: 'self-asserted-nonce-123456'
    }),
    /virtual-connect-test-authorization-required/
  );
});

test('exact runner authorization configures ConnectHarness None without authorizing virtual APIs', () => {
  const authorization = {
    authorized: true,
    connectHarness: 'None',
    connectPolicy: 'RequireLocal',
    runnerGenerated: true,
    sessionId: 'runner-generated-session-none',
    nonce: 'runner-generated-nonce-none-01'
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    runnerAuthorization: authorization
  });
  const configured = harness.adapter.configureTestSession({ ...authorization });
  assert.equal(configured.ok, true);
  assert.equal(configured.connectHarness, 'None');
  assert.equal(configured.connectPolicy, 'RequireLocal');
  assert.equal(configured.virtualAuthorized, false);
  assert.equal(harness.adapter.getState().connectPolicy, 'RequireLocal');
  assert.equal(harness.adapter.getState().testAuthorized, false);
  assert.throws(
    () => harness.adapter.startVirtualConnectSession({ remoteName: 'Virtual macOS' }),
    /virtual-connect-test-authorization-required/
  );
});

test('authorized native isolation permits only the local queue start and ignores remote events', async () => {
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    runnerAuthorization: nativeIsolationAuthorization
  });
  harness.adapter.configureTestSession({ ...nativeIsolationAuthorization });
  harness.adapter.startVirtualConnectSession({ remoteName: 'Virtual macOS' });
  harness.adapter.setVirtualConnectScenario({
    localOnline: false,
    remoteOnline: true,
    activeOwner: 'remote',
    nativeIsolation: true
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const validation = await harness.adapter.validatePlaybackState({
    expectedLocalUri: 'spotify:local:Fixture:Isolated:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    contextUri: 'spotify:internal:local-files'
  });
  assert.equal(validation.ok, true);
  assert.equal(validation.owner, 'isolated-local');
  assert.equal(validation.mayPauseAccountItem, false);
  const confirmed = await harness.adapter.confirmLocalPlaybackSession({
    playbackId: 'windows-isolated-playback',
    sessionId: 'windows-isolated-session',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:Isolated:id'
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.token.playbackId, 'windows-isolated-playback');

  const remotePlay = harness.adapter.emitVirtualRemotePlayback({
    event: 'play',
    trackUri: 'spotify:track:CCCCCCCCCCCCCCCCCCCCCC'
  });
  const remotePause = harness.adapter.emitVirtualRemotePlayback({ event: 'pause' });
  assert.equal(remotePlay.ignored, true);
  assert.equal(remotePause.ignored, true);
  const state = harness.adapter.getState();
  assert.equal(state.ignoredRemoteEventCount, 2);
  assert.equal(state.ignoredRemoteEvents.play, 1);
  assert.equal(state.ignoredRemoteEvents.pause, 1);
  assert.equal(state.virtualRemotePlayback.playing, false);
  assert.equal(state.independentSessionCount, 2);
});

test('confirmed local ownership rebinds to the Local Files session created by PlayerAPI.play', async () => {
  const harness = createHarness({
    devices: [{ ...localDevice }],
    playerData: {
      playbackId: 'online-playback',
      sessionId: 'online-session',
      contextUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
      item: { uri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB' }
    }
  });
  const prepared = await harness.adapter.ensureLocalOwner({ transfer: false });
  assert.equal(prepared.ok, true);
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const confirmed = await harness.adapter.confirmLocalPlaybackSession({
    playbackId: 'local-files-playback',
    sessionId: 'local-files-session',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:Track:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB'
  });

  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.token.playbackId, 'local-files-playback');
  assert.equal(confirmed.token.sessionId, 'local-files-session');
  assert.equal(confirmed.token.expectedLocalUri, 'spotify:local:Fixture:Track:id');
});

test('authorized virtual transfer changes only harness ownership and never calls the real transfer API', async () => {
  const authorization = {
    ...nativeIsolationAuthorization,
    connectPolicy: 'TransferLocal',
    sessionId: 'runner-generated-session-0004',
    nonce: 'runner-generated-nonce-000004'
  };
  const harness = createHarness({
    devices: [{ ...localDevice, isActive: false }, { ...remoteDevice, isActive: true }],
    runnerAuthorization: authorization
  });
  harness.adapter.configureTestSession({ ...authorization });
  harness.adapter.startVirtualConnectSession({ remoteName: 'Virtual macOS' });
  harness.adapter.setVirtualConnectScenario({ localOnline: true, remoteOnline: true, activeOwner: 'remote' });

  const result = await harness.adapter.ensureLocalOwner({ transfer: true });
  assert.equal(result.ok, true);
  assert.equal(result.virtual, true);
  assert.equal(harness.transferCalls.length, 0);
  const state = harness.adapter.getState();
  assert.equal(state.activeOwner, 'local');
  assert.equal(state.transferRequestCount, 1);
  assert.equal(state.transferSuccessCount, 1);
  assert.equal(state.virtualTransferCount, 1);
});

test('semantic virtual scenario preserves remote playback identity, reachability, and independent-session diagnostics', () => {
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    runnerAuthorization: nativeIsolationAuthorization
  });
  harness.adapter.configureTestSession({ ...nativeIsolationAuthorization });
  harness.adapter.startVirtualConnectSession({ remoteName: 'Virtual macOS' });
  harness.adapter.setVirtualConnectScenario({
    localOnline: false,
    remoteOnline: true,
    localVisible: true,
    remoteVisible: true,
    activeOwner: 'remote',
    nativeIsolation: true,
    remotePlayback: 'playing',
    remotePlaybackId: 'remote-semantic-playback',
    remoteSessionId: 'remote-semantic-session'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const state = harness.adapter.getState();
  assert.equal(state.activeOwner, 'remote');
  assert.equal(state.isolationConfirmed, true);
  assert.equal(state.localVisible, true);
  assert.equal(state.localReachable, false);
  assert.equal(state.remoteVisible, true);
  assert.equal(state.remoteReachable, true);
  assert.equal(state.remotePlaybackId, 'remote-semantic-playback');
  assert.equal(state.remoteSessionId, 'remote-semantic-session');
  assert.equal(state.remotePlaybackState, 'playing');
  assert.equal(state.virtualRemotePlayback.playbackId, 'remote-semantic-playback');
  assert.equal(state.virtualRemotePlayback.sessionId, 'remote-semantic-session');
  assert.equal(state.independentSessionCount, 2);
  assert.equal(state.crossSessionMutationCount, 0);
  assert.equal(state.settledOwner, 'remote');
  assert.equal(state.transportCounts.rejectedTransfers, 0);
});

test('offline event never transfers and online recovery clears isolation without forcing ownership', () => {
  const authorization = {
    ...nativeIsolationAuthorization,
    sessionId: 'runner-generated-session-0002',
    nonce: 'runner-generated-nonce-000002'
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    runnerAuthorization: authorization
  });
  harness.adapter.configureTestSession({ ...authorization });
  harness.adapter.startVirtualConnectSession({ remoteName: 'Virtual macOS' });
  harness.adapter.setVirtualConnectScenario({
    localOnline: false,
    remoteOnline: true,
    activeOwner: 'remote',
    nativeIsolation: true
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  assert.equal(harness.adapter.getState().isolationConfirmed, true);
  assert.equal(harness.transferCalls.length, 0);

  harness.adapter.setVirtualConnectScenario({
    localOnline: true,
    activeOwner: 'remote',
    nativeIsolation: false
  });
  harness.setMode('online');
  harness.window.dispatch('studify:offlinechange', { offline: false });
  const recovered = harness.adapter.getState();
  assert.equal(recovered.isolationConfirmed, false);
  assert.equal(recovered.localOwnerToken, null);
  assert.equal(recovered.activeOwner, 'remote');
  assert.equal(harness.transferCalls.length, 0);
});

test('rotated local device identity invalidates stale owner tokens', () => {
  const harness = createHarness({ devices: [{ ...localDevice }, { ...remoteDevice }] });
  harness.adapter.captureBeforeOffline();
  harness.connectState.devices[0].id = 'rotated-windows-id';
  harness.adapter.refresh();
  const state = harness.adapter.getState();
  assert.equal(state.localOwnerToken, null);
  assert.equal(state.staleSessionRejectionCount, 1);
});

test('rejects a token when the current playback or session identity rotates', async () => {
  const playerData = { playbackId: 'playback-original', sessionId: 'session-original' };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const validation = await harness.adapter.validatePlaybackState({
    playbackId: 'playback-rotated',
    sessionId: 'session-original',
    expectedLocalUri: 'spotify:local:Fixture:One:id'
  });
  assert.equal(validation.ok, false);
  assert.equal(validation.failureReason, 'stale-connect-session-token');
  assert.equal(validation.mayPauseAccountItem, false);
  assert.equal(harness.adapter.getState().staleSessionRejectionCount, 1);
});

test('rejects a previously identified token when the current session identity disappears', async () => {
  const playerData = { playbackId: 'playback-original', sessionId: 'session-original' };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData
  });
  harness.adapter.captureBeforeOffline();
  delete playerData.playbackId;
  delete playerData.sessionId;
  harness.window.Spicetify.Player.data = {};
  harness.setMode('offline');

  const validation = await harness.adapter.validatePlaybackState({
    expectedLocalUri: 'spotify:local:Fixture:One:id'
  });
  assert.equal(validation.ok, false);
  assert.equal(validation.failureReason, 'stale-connect-session-token');
});

test('awaits asynchronous PlayerAPI identity and filters remote production player events', async () => {
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData: {
      playbackId: 'playback-local',
      sessionId: 'session-local',
      contextUri: 'spotify:internal:local-files',
      item: { uri: 'spotify:local:Fixture:One:id' }
    },
    asyncPlayerState: true
  });
  harness.window.Spicetify.Player.data = {};
  const prepared = await harness.adapter.ensureLocalOwner({ transfer: false });
  assert.equal(prepared.ok, true);
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const localEvent = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'playback-local',
    sessionId: 'session-local',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:Two:id'
  });
  assert.equal(localEvent.ok, true);

  const remoteEvent = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'remote-playback',
    sessionId: 'remote-session',
    contextUri: 'spotify:playlist:REMOTE_REMOTE_REMOTE_1',
    expectedLocalUri: 'spotify:track:CCCCCCCCCCCCCCCCCCCCCC'
  });
  assert.equal(remoteEvent.ok, false);
  assert.equal(remoteEvent.ignored, true);
  assert.equal(harness.adapter.getState().ignoredRemoteEvents.songchange, 1);
});

test('NativeIsolation cannot be confirmed by a virtual scenario under another policy', async () => {
  const authorization = {
    ...nativeIsolationAuthorization,
    connectPolicy: 'PreserveRemote',
    sessionId: 'runner-generated-session-0003',
    nonce: 'runner-generated-nonce-000003'
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    runnerAuthorization: authorization
  });
  harness.adapter.configureTestSession({ ...authorization });
  harness.adapter.startVirtualConnectSession({ remoteName: 'Virtual macOS' });
  harness.adapter.setVirtualConnectScenario({
    localOnline: false,
    remoteOnline: true,
    activeOwner: 'remote',
    nativeIsolation: true
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  const validation = await harness.adapter.validatePlaybackState({ expectedLocalUri: 'spotify:local:test' });
  assert.equal(validation.ok, false);
  assert.equal(validation.failureReason, 'remote-connect-device-active');
  assert.equal(harness.adapter.getState().connectPolicy, 'PreserveRemote');
  assert.equal(harness.adapter.getState().isolationConfirmed, false);
});
