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
  platform = 'windows',
  withConnectApi = true,
  withTransferApi = true,
  playerData = { playbackId: 'playback-default', sessionId: 'session-default' },
  asyncPlayerState = false,
  runnerAuthorization = null,
  transferDelayMs = 0
} = {}) {
  let currentMode = mode;
  let playerStateReader = null;
  const transferCalls = [];
  const listeners = new Map();
  const connectState = { devices: devices.map((device) => ({ ...device })) };
  const window = {
    ...(runnerAuthorization ? { __studifyConnectRunnerAuthorization: { ...runnerAuthorization } } : {}),
    __studifyRuntimeConfig: { platform },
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
          if (typeof playerStateReader === 'function') {
            return playerStateReader(snapshot);
          }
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
    setMode(next) { currentMode = next; },
    setPlayerStateReader(next) {
      playerStateReader =
        typeof next === 'function' ? next : null;
    },
    setPlayerData(next) {
      Object.keys(playerData).forEach((key) => delete playerData[key]);
      Object.assign(playerData, next || {});
      window.Spicetify.Player.data = { ...playerData };
    }
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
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

test('macOS may bootstrap an exact Local Files session from a confirmed idle local owner', async () => {
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData: {},
    platform: 'macos'
  });
  const localUri = 'spotify:local:Fixture:Album:Track:180';
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const trackUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const queueFingerprint = `${playlistUri}|${trackUri}`;
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const validation = await harness.adapter.validatePlaybackState({
    expectedLocalUri: localUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri: trackUri,
    contextUri: 'spotify:internal:local-files',
    allowedLocalUris: [localUri],
    queueFingerprint
  });

  assert.equal(validation.ok, true);
  assert.equal(validation.owner, 'local-bootstrap');
  assert.equal(validation.mayPauseAccountItem, false);
  assert.equal(
    harness.adapter.getState().macSessionBootstrapCount,
    1
  );

  harness.setPlayerData({
    playbackId: 'mac-local-files-playback',
    sessionId: 'mac-local-files-session',
    contextUri: 'spotify:internal:local-files',
    item: { uri: localUri }
  });
  const confirmed = await harness.adapter.confirmLocalPlaybackSession({
    playbackId: 'mac-local-files-playback',
    sessionId: 'mac-local-files-session',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: localUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri: trackUri,
    allowedLocalUris: [localUri],
    queueFingerprint
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.token.playbackId, 'mac-local-files-playback');
  assert.equal(confirmed.token.sessionId, 'mac-local-files-session');
});

test('macOS idle-session bootstrap rejects incomplete or unallowlisted Local Files queues', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const trackUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const localUri = 'spotify:local:Fixture:Album:Track:180';
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData: {},
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const validation = await harness.adapter.validatePlaybackState({
    expectedLocalUri: localUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri: trackUri,
    contextUri: 'spotify:internal:local-files',
    allowedLocalUris: ['spotify:local:Fixture:Album:Other:181'],
    queueFingerprint: `${playlistUri}|${trackUri}`
  });

  assert.equal(validation.ok, false);
  assert.equal(
    validation.failureReason,
    'invalid-local-files-queue-intent'
  );
  assert.equal(
    harness.adapter.getState().macSessionBootstrapCount,
    0
  );
});

test('macOS newer exact queue intent supersedes deferred validation even for the same local URI', async () => {
  const localUri = 'spotify:local:Fixture:Album:Track:180';
  const playerData = {
    playbackId: 'mac-intent-playback-base',
    sessionId: 'mac-intent-session-base',
    contextUri: 'spotify:internal:local-files',
    item: { uri: localUri }
  };
  const firstQueue = {
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: localUri,
    sourcePlaylistUri:
      'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri:
      'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [localUri],
    queueFingerprint: 'first-queue-fingerprint'
  };
  const latestQueue = {
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: localUri,
    sourcePlaylistUri:
      'spotify:playlist:CCCCCCCCCCCCCCCCCCCCCC',
    sourceTrackUri:
      'spotify:track:DDDDDDDDDDDDDDDDDDDDDD',
    allowedLocalUris: [localUri],
    queueFingerprint: 'latest-queue-fingerprint'
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const firstIntent =
    harness.adapter.beginLocalTransportIntent(firstQueue);
  assert.equal(firstIntent.generation, 1);
  const firstRead = deferred();
  let firstSnapshot = null;
  let reads = 0;
  harness.setPlayerStateReader((snapshot) => {
    reads += 1;
    if (reads === 1) {
      firstSnapshot = snapshot;
      return firstRead.promise;
    }
    return Promise.resolve(snapshot);
  });
  const staleValidation =
    harness.adapter.validatePlaybackState({
      ...firstQueue,
      transportIntent: firstIntent
    });
  await Promise.resolve();
  assert.equal(reads, 1);

  const latestIntent =
    harness.adapter.beginLocalTransportIntent(latestQueue);
  assert.equal(latestIntent.generation, 2);
  const latestValidation =
    await harness.adapter.validatePlaybackState({
      ...latestQueue,
      transportIntent: latestIntent
    });
  assert.equal(latestValidation.ok, true);
  assert.equal(
    latestValidation.token.sourcePlaylistUri,
    latestQueue.sourcePlaylistUri
  );

  firstRead.resolve(firstSnapshot);
  const staleResult = await staleValidation;
  assert.equal(staleResult.ok, false);
  assert.equal(staleResult.superseded, true);
  assert.equal(
    staleResult.failureReason,
    'mac-transport-intent-superseded'
  );
  const state = harness.adapter.getState();
  assert.equal(
    state.localOwnerToken.sourcePlaylistUri,
    latestQueue.sourcePlaylistUri
  );
  assert.equal(
    state.localOwnerToken.sourceTrackUri,
    latestQueue.sourceTrackUri
  );
  assert.equal(
    state.localOwnerToken.queueFingerprint,
    latestQueue.queueFingerprint
  );
  assert.equal(state.localOwnerToken.expectedLocalUri, localUri);
  assert.equal(state.macTransportIntentSupersededCount, 1);
  assert.equal(
    harness.adapter.supersedeLocalTransportIntent(firstIntent),
    false
  );
  assert.equal(
    harness.adapter.supersedeLocalTransportIntent(latestIntent),
    true
  );
});

test('macOS newer exact queue intent prevents deferred confirmation from restoring an older session', async () => {
  const localUri = 'spotify:local:Fixture:Album:Track:180';
  const basePlayerData = {
    playbackId: 'mac-confirm-playback-base',
    sessionId: 'mac-confirm-session-base',
    contextUri: 'spotify:internal:local-files',
    item: { uri: localUri }
  };
  const firstQueue = {
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: localUri,
    sourcePlaylistUri:
      'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri:
      'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [localUri],
    queueFingerprint: 'first-confirm-queue'
  };
  const latestQueue = {
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: localUri,
    sourcePlaylistUri:
      'spotify:playlist:CCCCCCCCCCCCCCCCCCCCCC',
    sourceTrackUri:
      'spotify:track:DDDDDDDDDDDDDDDDDDDDDD',
    allowedLocalUris: [localUri],
    queueFingerprint: 'latest-confirm-queue'
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData: {
      ...basePlayerData,
      item: { ...basePlayerData.item }
    },
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const firstIntent =
    harness.adapter.beginLocalTransportIntent(firstQueue);
  assert.equal(
    (await harness.adapter.validatePlaybackState({
      ...firstQueue,
      transportIntent: firstIntent
    })).ok,
    true
  );

  harness.setPlayerData({
    playbackId: 'mac-confirm-playback-stale',
    sessionId: 'mac-confirm-session-stale',
    contextUri: 'spotify:internal:local-files',
    item: { uri: localUri }
  });
  const firstRead = deferred();
  let firstSnapshot = null;
  let reads = 0;
  harness.setPlayerStateReader((snapshot) => {
    reads += 1;
    if (reads === 1) {
      firstSnapshot = snapshot;
      return firstRead.promise;
    }
    return Promise.resolve(snapshot);
  });
  const staleConfirmation =
    harness.adapter.confirmLocalPlaybackSession({
      ...firstQueue,
      playbackId: 'mac-confirm-playback-stale',
      sessionId: 'mac-confirm-session-stale',
      transportIntent: firstIntent
    });
  await Promise.resolve();
  assert.equal(reads, 1);

  const latestIntent =
    harness.adapter.beginLocalTransportIntent(latestQueue);
  harness.setPlayerData(basePlayerData);
  assert.equal(
    (await harness.adapter.validatePlaybackState({
      ...latestQueue,
      transportIntent: latestIntent
    })).ok,
    true
  );
  harness.setPlayerData({
    playbackId: 'mac-confirm-playback-latest',
    sessionId: 'mac-confirm-session-latest',
    contextUri: 'spotify:internal:local-files',
    item: { uri: localUri }
  });
  const latestConfirmation =
    await harness.adapter.confirmLocalPlaybackSession({
      ...latestQueue,
      playbackId: 'mac-confirm-playback-latest',
      sessionId: 'mac-confirm-session-latest',
      transportIntent: latestIntent
    });
  assert.equal(latestConfirmation.ok, true);

  firstRead.resolve(firstSnapshot);
  const staleResult = await staleConfirmation;
  assert.equal(staleResult.ok, false);
  assert.equal(staleResult.superseded, true);
  const finalState = harness.adapter.getState();
  assert.equal(
    finalState.localOwnerToken.playbackId,
    'mac-confirm-playback-latest'
  );
  assert.equal(
    finalState.localOwnerToken.sessionId,
    'mac-confirm-session-latest'
  );
  assert.equal(
    finalState.localOwnerToken.sourcePlaylistUri,
    latestQueue.sourcePlaylistUri
  );
  assert.equal(
    finalState.localOwnerToken.sourceTrackUri,
    latestQueue.sourceTrackUri
  );
  assert.equal(
    finalState.localOwnerToken.queueFingerprint,
    latestQueue.queueFingerprint
  );
  assert.equal(finalState.localOwnerToken.expectedLocalUri, localUri);
  assert.equal(finalState.macTransportIntentSupersededCount, 1);

  harness.setMode('online');
  harness.window.Spicetify.Player.data = {};
  harness.setPlayerStateReader(() => new Promise(() => {}));
  harness.adapter.captureBeforeOffline();
  const recaptured = harness.adapter.getState();
  assert.equal(
    recaptured.localOwnerToken.playbackId,
    'mac-confirm-playback-latest'
  );
  assert.equal(
    recaptured.localOwnerToken.sessionId,
    'mac-confirm-session-latest'
  );
});

test('local transport intent ticketing is inactive outside macOS Offline mode', () => {
  const queueIntent = {
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri:
      'spotify:local:Fixture:Album:Track:180',
    sourcePlaylistUri:
      'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri:
      'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [
      'spotify:local:Fixture:Album:Track:180'
    ],
    queueFingerprint: 'platform-gate-queue'
  };
  const windows = createHarness({
    devices: [{ ...localDevice }],
    mode: 'offline',
    platform: 'windows'
  });
  const onlineMac = createHarness({
    devices: [{ ...localDevice }],
    mode: 'online',
    platform: 'macos'
  });

  assert.equal(
    windows.adapter.beginLocalTransportIntent(queueIntent),
    null
  );
  assert.equal(
    onlineMac.adapter.beginLocalTransportIntent(queueIntent),
    null
  );
  assert.equal(
    windows.adapter.getState().macTransportIntentGeneration,
    0
  );
  assert.equal(
    onlineMac.adapter.getState().macTransportIntentGeneration,
    0
  );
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

test('runner authorization can be cleared exactly and leaves no virtual Connect state', () => {
  const authorization = {
    ...nativeIsolationAuthorization,
    connectPolicy: 'RequireLocal'
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    runnerAuthorization: authorization
  });
  harness.adapter.configureTestSession({ ...authorization });
  harness.adapter.startVirtualConnectSession({
    remoteName: 'Virtual cleanup target'
  });
  assert.equal(harness.adapter.getState().testAuthorized, true);
  assert.equal(harness.adapter.getState().harnessActive, true);

  assert.throws(
    () => harness.adapter.clearTestSession({
      ...authorization,
      nonce: 'wrong-runner-generated-nonce'
    }),
    /virtual-connect-test-authorization-required/
  );

  const cleared = harness.adapter.clearTestSession({ ...authorization });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.cleared, true);
  const state = harness.adapter.getState();
  assert.equal(state.testAuthorized, false);
  assert.equal(state.testSessionConfigured, false);
  assert.equal(state.harnessActive, false);
  assert.equal(state.connectHarness, 'None');
  assert.equal(state.connectPolicy, 'PreserveRemote');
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

test('Windows rejects a token when the current playback or session identity rotates', async () => {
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

test('Windows keeps rejecting full session rotation even for an otherwise exact Local Files queue', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const sourceTrackUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const firstLocalUri = 'spotify:local:Fixture:One:id';
  const secondLocalUri = 'spotify:local:Fixture:Two:id';
  const playerData = {
    playbackId: 'windows-playback-before-rotation',
    sessionId: 'windows-session-before-rotation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: firstLocalUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'windows'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  await harness.adapter.confirmLocalPlaybackSession({
    ...playerData,
    expectedLocalUri: firstLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri,
    allowedLocalUris: [firstLocalUri, secondLocalUri],
    queueFingerprint: 'fixture-queue'
  });

  harness.setPlayerData({
    playbackId: 'windows-playback-after-rotation',
    sessionId: 'windows-session-after-rotation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: secondLocalUri }
  });
  const validation = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'windows-playback-after-rotation',
    sessionId: 'windows-session-after-rotation',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: secondLocalUri
  });

  assert.equal(validation.ok, false);
  assert.equal(validation.failureReason, 'stale-connect-session-token');
  assert.equal(harness.adapter.getState().macSessionRebindCount, 0);
});

test('macOS rebinds a rotated playback ID inside the same confirmed local-files session', async () => {
  const playerData = {
    playbackId: 'mac-playback-before-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Fixture:One:id' }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  const preparation = await harness.adapter.validatePlaybackState({
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:One:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [
      'spotify:local:Fixture:One:id',
      'spotify:local:Fixture:Two:id',
      'spotify:local:Fixture:Three:id'
    ],
    queueFingerprint: 'fixture-queue'
  });
  assert.equal(preparation.ok, true);
  const confirmation = await harness.adapter.confirmLocalPlaybackSession({
    playbackId: 'mac-playback-before-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:One:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [
      'spotify:local:Fixture:One:id',
      'spotify:local:Fixture:Two:id',
      'spotify:local:Fixture:Three:id'
    ],
    queueFingerprint: 'fixture-queue'
  });
  assert.equal(confirmation.ok, true);
  assert.deepEqual(
    Array.from(confirmation.token.allowedLocalUris || []),
    [
      'spotify:local:Fixture:One:id',
      'spotify:local:Fixture:Two:id',
      'spotify:local:Fixture:Three:id'
    ]
  );

  harness.setPlayerData({
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Fixture:Two:id' }
  });
  const nextEvent = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:Two:id'
  });

  assert.equal(nextEvent.ok, true);
  assert.equal(nextEvent.token.playbackId, 'mac-playback-after-next');
  assert.equal(nextEvent.token.sessionId, 'mac-session-stable');
  assert.equal(
    nextEvent.token.expectedLocalUri,
    'spotify:local:Fixture:Two:id'
  );
  assert.equal(harness.adapter.getState().staleSessionRejectionCount, 0);

  const rowSubmission = await harness.adapter.validatePlaybackState({
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:Three:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [
      'spotify:local:Fixture:One:id',
      'spotify:local:Fixture:Two:id',
      'spotify:local:Fixture:Three:id'
    ],
    queueFingerprint: 'fixture-queue'
  });
  assert.equal(rowSubmission.ok, true);
  assert.equal(rowSubmission.token.playbackId, 'mac-playback-after-next');

  harness.setPlayerData({
    playbackId: 'mac-playback-new-session',
    sessionId: 'mac-session-foreign',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Fixture:Four:id' }
  });
  const changedSession = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'mac-playback-new-session',
    sessionId: 'mac-session-foreign',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:Four:id'
  });
  assert.equal(changedSession.ok, false);
  assert.equal(changedSession.failureReason, 'stale-connect-session-token');
});

test('macOS exact queued row intent adopts a native Next full-session rotation before songchange settles', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const firstSourceUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const secondSourceUri = 'spotify:track:CCCCCCCCCCCCCCCCCCCCCC';
  const targetSourceUri = 'spotify:track:DDDDDDDDDDDDDDDDDDDDDD';
  const firstLocalUri = 'spotify:local:Fixture:One:id';
  const secondLocalUri = 'spotify:local:Fixture:Two:id';
  const targetLocalUri = 'spotify:local:Fixture:Three:id';
  const allowedLocalUris = [
    firstLocalUri,
    secondLocalUri,
    targetLocalUri
  ];
  const queueFingerprint = [
    playlistUri,
    firstSourceUri,
    secondSourceUri,
    targetSourceUri
  ].join('|');
  const initialPlayer = {
    playbackId: 'mac-before-immediate-next-playback',
    sessionId: 'mac-before-immediate-next-session',
    contextUri: 'spotify:internal:local-files',
    item: { uri: firstLocalUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData: initialPlayer,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');

  const initialQueue = {
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: firstLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri: firstSourceUri,
    allowedLocalUris,
    queueFingerprint
  };
  const initialIntent =
    harness.adapter.beginLocalTransportIntent(initialQueue);
  assert.equal(
    (await harness.adapter.validatePlaybackState({
      ...initialQueue,
      transportIntent: initialIntent
    })).ok,
    true
  );
  assert.equal(
    (await harness.adapter.confirmLocalPlaybackSession({
      ...initialPlayer,
      expectedLocalUri: firstLocalUri,
      sourcePlaylistUri: playlistUri,
      sourceTrackUri: firstSourceUri,
      allowedLocalUris,
      queueFingerprint,
      transportIntent: initialIntent
    })).ok,
    true
  );

  // Spotify native Next has committed a genuine item in the same exact queue,
  // but its asynchronous songchange validation has not settled yet.
  harness.setPlayerData({
    playbackId: 'mac-after-immediate-next-playback',
    sessionId: 'mac-after-immediate-next-session',
    contextUri: 'spotify:internal:local-files',
    item: { uri: secondLocalUri }
  });
  const targetQueue = {
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: targetLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri: targetSourceUri,
    allowedLocalUris,
    queueFingerprint
  };
  const targetIntent =
    harness.adapter.beginLocalTransportIntent(targetQueue);
  const rowSubmission =
    await harness.adapter.validatePlaybackState({
      ...targetQueue,
      transportIntent: targetIntent
    });

  assert.equal(rowSubmission.ok, true);
  assert.equal(
    rowSubmission.token.playbackId,
    'mac-after-immediate-next-playback'
  );
  assert.equal(
    rowSubmission.token.sessionId,
    'mac-after-immediate-next-session'
  );
  assert.equal(rowSubmission.token.expectedLocalUri, targetLocalUri);
  assert.equal(rowSubmission.token.sourceTrackUri, targetSourceUri);
  assert.deepEqual(
    Array.from(rowSubmission.token.allowedLocalUris || []),
    allowedLocalUris
  );
  const state = harness.adapter.getState();
  assert.equal(state.staleSessionRejectionCount, 0);
  assert.equal(state.macTransportSessionRebindCount, 1);
});

test('macOS transport-session adoption rejects every non-exact ownership boundary', async (t) => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const otherPlaylistUri =
    'spotify:playlist:EEEEEEEEEEEEEEEEEEEEEE';
  const sourceUris = [
    'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    'spotify:track:CCCCCCCCCCCCCCCCCCCCCC',
    'spotify:track:DDDDDDDDDDDDDDDDDDDDDD'
  ];
  const localUris = [
    'spotify:local:Fixture:One:id',
    'spotify:local:Fixture:Two:id',
    'spotify:local:Fixture:Three:id'
  ];
  const queueFingerprint =
    [playlistUri, ...sourceUris].join('|');

  async function attempt({
    platform = 'macos',
    validationMode = 'offline',
    activeOwner = 'local',
    currentLocalUri = localUris[1],
    requestPlaylistUri = playlistUri,
    requestSourceTrackUri = sourceUris[2],
    requestLocalUri = localUris[2],
    requestQueueFingerprint = queueFingerprint,
    supersedeIntent = false
  } = {}) {
    const initialPlayer = {
      playbackId: 'boundary-before-playback',
      sessionId: 'boundary-before-session',
      contextUri: 'spotify:internal:local-files',
      item: { uri: localUris[0] }
    };
    const harness = createHarness({
      devices: [{ ...localDevice }, { ...remoteDevice }],
      playerData: initialPlayer,
      platform
    });
    harness.adapter.captureBeforeOffline();
    harness.setMode('offline');
    const initialQueue = {
      contextUri: 'spotify:internal:local-files',
      expectedLocalUri: localUris[0],
      sourcePlaylistUri: playlistUri,
      sourceTrackUri: sourceUris[0],
      allowedLocalUris: localUris,
      queueFingerprint
    };
    const initialIntent =
      harness.adapter.beginLocalTransportIntent(initialQueue);
    assert.equal(
      (await harness.adapter.validatePlaybackState({
        ...initialQueue,
        transportIntent: initialIntent
      })).ok,
      true
    );
    assert.equal(
      (await harness.adapter.confirmLocalPlaybackSession({
        ...initialPlayer,
        expectedLocalUri: localUris[0],
        sourcePlaylistUri: playlistUri,
        sourceTrackUri: sourceUris[0],
        allowedLocalUris: localUris,
        queueFingerprint,
        transportIntent: initialIntent
      })).ok,
      true
    );

    if (activeOwner === 'remote') {
      harness.connectState.devices[0].isActive = false;
      harness.connectState.devices[1].isActive = true;
    }
    harness.setMode(validationMode);
    harness.setPlayerData({
      playbackId: 'boundary-after-playback',
      sessionId: 'boundary-after-session',
      contextUri: 'spotify:internal:local-files',
      item: { uri: currentLocalUri }
    });
    const request = {
      contextUri: 'spotify:internal:local-files',
      expectedLocalUri: requestLocalUri,
      sourcePlaylistUri: requestPlaylistUri,
      sourceTrackUri: requestSourceTrackUri,
      allowedLocalUris: localUris,
      queueFingerprint: requestQueueFingerprint
    };
    const transportIntent =
      harness.adapter.beginLocalTransportIntent(request);
    if (supersedeIntent && transportIntent) {
      harness.adapter.beginLocalTransportIntent({
        ...request,
        expectedLocalUri: localUris[1],
        sourceTrackUri: sourceUris[1]
      });
    }
    const result = await harness.adapter.validatePlaybackState({
      ...request,
      transportIntent
    });
    return { harness, result };
  }

  const boundaries = [
    {
      name: 'stale transport intent',
      options: { supersedeIntent: true },
      reason: 'mac-transport-intent-superseded'
    },
    {
      name: 'wrong queue fingerprint',
      options: {
        requestQueueFingerprint:
          `${queueFingerprint}|unexpected`
      },
      reason: 'stale-connect-session-token'
    },
    {
      name: 'wrong source playlist',
      options: { requestPlaylistUri: otherPlaylistUri },
      reason: 'stale-connect-session-token'
    },
    {
      name: 'wrong source-to-local mapping',
      options: { requestSourceTrackUri: sourceUris[1] },
      reason: 'stale-connect-session-token'
    },
    {
      name: 'current player item outside the allowlist',
      options: {
        currentLocalUri: 'spotify:local:Fixture:Unknown:id'
      },
      reason: 'stale-connect-session-token'
    },
    {
      name: 'Online mode',
      options: { validationMode: 'online' },
      reason: 'stale-connect-session-token'
    },
    {
      name: 'Windows runtime',
      options: { platform: 'windows' },
      reason: 'stale-connect-session-token'
    },
    {
      name: 'remote Connect owner',
      options: { activeOwner: 'remote' },
      reason: 'remote-connect-device-active'
    }
  ];
  for (const boundary of boundaries) {
    await t.test(boundary.name, async () => {
      const { harness, result } = await attempt(
        boundary.options
      );
      assert.equal(result.ok, false);
      assert.equal(result.failureReason, boundary.reason);
      assert.equal(
        harness.adapter.getState()
          .macTransportSessionRebindCount,
        0
      );
    });
  }
});

test('macOS advances the Connect logical source track only from an exact queue-bound native songchange', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const firstSourceUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const secondSourceUri = 'spotify:track:CCCCCCCCCCCCCCCCCCCCCC';
  const firstLocalUri = 'spotify:local:Fixture:One:id';
  const secondLocalUri = 'spotify:local:Fixture:Two:id';
  const allowedLocalUris = [firstLocalUri, secondLocalUri];
  const queueFingerprint =
    `${playlistUri}|${firstSourceUri}|${secondSourceUri}`;
  const playerData = {
    playbackId: 'mac-origin-before-next',
    sessionId: 'mac-origin-stable-session',
    contextUri: 'spotify:internal:local-files',
    item: { uri: firstLocalUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  assert.equal(
    (await harness.adapter.validatePlaybackState({
      contextUri: 'spotify:internal:local-files',
      expectedLocalUri: firstLocalUri,
      sourcePlaylistUri: playlistUri,
      sourceTrackUri: firstSourceUri,
      allowedLocalUris,
      queueFingerprint
    })).ok,
    true
  );
  assert.equal(
    (await harness.adapter.confirmLocalPlaybackSession({
      ...playerData,
      expectedLocalUri: firstLocalUri,
      sourcePlaylistUri: playlistUri,
      sourceTrackUri: firstSourceUri,
      allowedLocalUris,
      queueFingerprint
    })).ok,
    true
  );

  harness.setPlayerData({
    playbackId: 'mac-origin-after-next',
    sessionId: 'mac-origin-stable-session',
    contextUri: 'spotify:internal:local-files',
    item: { uri: secondLocalUri }
  });
  const nextEvent = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'mac-origin-after-next',
    sessionId: 'mac-origin-stable-session',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: secondLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri: secondSourceUri,
    allowedLocalUris,
    queueFingerprint
  });

  assert.equal(nextEvent.ok, true);
  assert.equal(nextEvent.token.contextUri, 'spotify:internal:local-files');
  assert.equal(nextEvent.token.expectedLocalUri, secondLocalUri);
  assert.equal(nextEvent.token.sourcePlaylistUri, playlistUri);
  assert.equal(nextEvent.token.sourceTrackUri, secondSourceUri);
  assert.deepEqual(
    Array.from(nextEvent.token.allowedLocalUris || []),
    allowedLocalUris
  );
  assert.equal(nextEvent.token.queueFingerprint, queueFingerprint);
  const state = harness.adapter.getState();
  assert.equal(state.macLogicalOriginValidationCount, 1);
  assert.equal(state.macLogicalOriginAdvanceCount, 1);
  assert.equal(state.macLogicalOriginRejectedCount, 0);
  assert.equal(state.macLogicalOriginSourceTrackUri, secondSourceUri);
  assert.equal(state.macLogicalOriginLocalUri, secondLocalUri);
});

test('macOS rejects forged logical-origin fields before rebinding the confirmed Connect session', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const otherPlaylistUri =
    'spotify:playlist:DDDDDDDDDDDDDDDDDDDDDD';
  const firstSourceUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const secondSourceUri = 'spotify:track:CCCCCCCCCCCCCCCCCCCCCC';
  const firstLocalUri = 'spotify:local:Fixture:One:id';
  const secondLocalUri = 'spotify:local:Fixture:Two:id';
  const allowedLocalUris = [firstLocalUri, secondLocalUri];
  const queueFingerprint =
    `${playlistUri}|${firstSourceUri}|${secondSourceUri}`;
  const playerData = {
    playbackId: 'mac-forged-origin-before',
    sessionId: 'mac-forged-origin-session',
    contextUri: 'spotify:internal:local-files',
    item: { uri: firstLocalUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  await harness.adapter.validatePlaybackState({
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: firstLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri: firstSourceUri,
    allowedLocalUris,
    queueFingerprint
  });
  await harness.adapter.confirmLocalPlaybackSession({
    ...playerData,
    expectedLocalUri: firstLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri: firstSourceUri,
    allowedLocalUris,
    queueFingerprint
  });
  harness.setPlayerData({
    playbackId: 'mac-forged-origin-after',
    sessionId: 'mac-forged-origin-session',
    contextUri: 'spotify:internal:local-files',
    item: { uri: secondLocalUri }
  });

  const baseEvent = {
    event: 'songchange',
    playbackId: 'mac-forged-origin-after',
    sessionId: 'mac-forged-origin-session',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: secondLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri: secondSourceUri,
    allowedLocalUris,
    queueFingerprint
  };
  const forgedEvents = [
    { ...baseEvent, sourceTrackUri: firstSourceUri },
    { ...baseEvent, sourcePlaylistUri: otherPlaylistUri },
    {
      ...baseEvent,
      queueFingerprint:
        `${playlistUri}|${secondSourceUri}|${firstSourceUri}`
    },
    {
      ...baseEvent,
      allowedLocalUris: [secondLocalUri, firstLocalUri]
    }
  ];
  for (const event of forgedEvents) {
    const result = await harness.adapter.validatePlayerEvent(event);
    assert.equal(result.ok, false);
    assert.equal(
      result.failureReason,
      'player-event-logical-origin-mismatch'
    );
  }

  const state = harness.adapter.getState();
  assert.equal(
    state.localOwnerToken.playbackId,
    'mac-forged-origin-before'
  );
  assert.equal(state.localOwnerToken.expectedLocalUri, firstLocalUri);
  assert.equal(state.localOwnerToken.sourceTrackUri, firstSourceUri);
  assert.equal(state.playbackIdRebindCount, 0);
  assert.equal(state.macLogicalOriginValidationCount, 4);
  assert.equal(state.macLogicalOriginAdvanceCount, 0);
  assert.equal(state.macLogicalOriginRejectedCount, 4);
});

test('macOS rebinds a rotated PlayerAPI session only inside the exact confirmed offline Local Files queue', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const sourceTrackUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const firstLocalUri = 'spotify:local:Fixture:One:id';
  const secondLocalUri = 'spotify:local:Fixture:Two:id';
  const thirdLocalUri = 'spotify:local:Fixture:Three:id';
  const allowedLocalUris = [
    firstLocalUri,
    secondLocalUri,
    thirdLocalUri
  ];
  const queueFingerprint =
    `${playlistUri}|${sourceTrackUri}|fixture-queue`;
  const playerData = {
    playbackId: 'mac-playback-before-session-rotation',
    sessionId: 'mac-session-before-rotation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: firstLocalUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  const preparation = await harness.adapter.validatePlaybackState({
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: firstLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri,
    allowedLocalUris,
    queueFingerprint
  });
  assert.equal(preparation.ok, true);
  const confirmation =
    await harness.adapter.confirmLocalPlaybackSession({
      ...playerData,
      expectedLocalUri: firstLocalUri,
      sourcePlaylistUri: playlistUri,
      sourceTrackUri,
      allowedLocalUris,
      queueFingerprint
  });
  assert.equal(confirmation.ok, true);

  harness.setPlayerData({
    playbackId: 'mac-playback-after-session-rotation',
    sessionId: 'mac-session-after-rotation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: secondLocalUri }
  });
  const nextEvent = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'mac-playback-after-session-rotation',
    sessionId: 'mac-session-after-rotation',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: secondLocalUri
  });
  assert.equal(nextEvent.ok, true);
  assert.equal(
    nextEvent.token.playbackId,
    'mac-playback-after-session-rotation'
  );
  assert.equal(
    nextEvent.token.sessionId,
    'mac-session-after-rotation'
  );
  assert.equal(nextEvent.token.expectedLocalUri, secondLocalUri);

  const rowSubmission =
    await harness.adapter.validatePlaybackState({
      contextUri: 'spotify:internal:local-files',
      expectedLocalUri: thirdLocalUri,
      sourcePlaylistUri: playlistUri,
      sourceTrackUri,
      allowedLocalUris,
      queueFingerprint
    });
  assert.equal(rowSubmission.ok, true);
  assert.equal(
    rowSubmission.token.sessionId,
    'mac-session-after-rotation'
  );
  const state = harness.adapter.getState();
  assert.equal(state.macSessionRebindCount, 1);
  assert.equal(state.playbackIdRebindCount, 1);
  assert.equal(state.staleSessionRejectionCount, 0);
});

test('macOS settles a Repeat One session rotation committed more than 500ms after the accepted same-item songchange', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const sourceTrackUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const localUri = 'spotify:local:Fixture:One:id';
  const nextLocalUri = 'spotify:local:Fixture:Two:id';
  const queueIntent = {
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: localUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri,
    allowedLocalUris: [localUri, nextLocalUri],
    queueFingerprint: `${playlistUri}|${sourceTrackUri}`
  };
  const playerData = {
    playbackId: 'mac-repeat-one-playback-before',
    sessionId: 'mac-repeat-one-session-before',
    contextUri: 'spotify:internal:local-files',
    item: { uri: localUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  assert.equal(
    (await harness.adapter.validatePlaybackState(queueIntent)).ok,
    true
  );
  assert.equal(
    (await harness.adapter.confirmLocalPlaybackSession({
      ...queueIntent,
      ...playerData
    })).ok,
    true
  );

  const acceptedBeforeCommit =
    await harness.adapter.validatePlayerEvent({
      event: 'songchange',
      playbackId: 'mac-repeat-one-playback-before',
      sessionId: 'mac-repeat-one-session-before',
      contextUri: 'spotify:internal:local-files',
      expectedLocalUri: localUri
    });
  assert.equal(acceptedBeforeCommit.ok, true);
  assert.equal(
    harness.adapter.getState().playbackIdRebindCount,
    0
  );

  await new Promise((resolve) => setTimeout(() => {
    harness.setPlayerData({
      playbackId: 'mac-repeat-one-playback-after',
      sessionId: 'mac-repeat-one-session-after',
      contextUri: 'spotify:internal:local-files',
      item: { uri: localUri }
    });
    resolve();
  }, 650));
  await new Promise((resolve) => setTimeout(resolve, 450));

  const settled = harness.adapter.getState();
  assert.equal(
    settled.localOwnerToken.playbackId,
    'mac-repeat-one-playback-after'
  );
  assert.equal(
    settled.localOwnerToken.sessionId,
    'mac-repeat-one-session-after'
  );
  assert.equal(settled.localOwnerToken.expectedLocalUri, localUri);
  assert.equal(settled.playbackIdRebindCount, 1);
  assert.equal(settled.macSessionRebindCount, 1);
  assert.equal(settled.staleSessionRejectionCount, 0);
  assert.equal(settled.macRepeatOneWatchCount, 1);
  assert.ok(settled.macRepeatOneWatchReadCount >= 5);
  assert.equal(settled.macRepeatOneWatchLastDelayMs, 1000);
  assert.ok(
    settled.macRepeatOneWatchSettlementDelayMs >= 650
  );
  assert.equal(settled.macRepeatOneWatchPendingCount, 0);

  const acceptedBeforeDifferentItemCommit =
    await harness.adapter.validatePlayerEvent({
      event: 'songchange',
      playbackId: 'mac-repeat-one-playback-after',
      sessionId: 'mac-repeat-one-session-after',
      contextUri: 'spotify:internal:local-files',
      expectedLocalUri: localUri
    });
  assert.equal(acceptedBeforeDifferentItemCommit.ok, true);
  harness.setPlayerData({
    playbackId: 'mac-next-playback',
    sessionId: 'mac-next-session',
    contextUri: 'spotify:internal:local-files',
    item: { uri: nextLocalUri }
  });
  await new Promise((resolve) => setTimeout(resolve, 140));

  const differentItem = harness.adapter.getState();
  assert.equal(
    differentItem.localOwnerToken.playbackId,
    'mac-repeat-one-playback-after'
  );
  assert.equal(
    differentItem.localOwnerToken.sessionId,
    'mac-repeat-one-session-after'
  );
  assert.equal(differentItem.localOwnerToken.expectedLocalUri, localUri);
  assert.equal(differentItem.playbackIdRebindCount, 1);
  assert.equal(differentItem.macSessionRebindCount, 1);
  harness.adapter.destroy();
});

test('macOS progress wrap arms Repeat One settlement when Spotify emits no songchange', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const sourceTrackUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const localUri = 'spotify:local:Fixture:One:id';
  const durationMs = 228173;
  const queueIntent = {
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: localUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri,
    allowedLocalUris: [localUri],
    queueFingerprint: `${playlistUri}|${sourceTrackUri}`
  };
  const playerData = {
    playbackId: 'mac-progress-wrap-playback-before',
    sessionId: 'mac-progress-wrap-session-before',
    contextUri: 'spotify:internal:local-files',
    item: { uri: localUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  assert.equal(
    (await harness.adapter.validatePlaybackState(queueIntent)).ok,
    true
  );
  assert.equal(
    (await harness.adapter.confirmLocalPlaybackSession({
      ...queueIntent,
      ...playerData
    })).ok,
    true
  );

  const ordinaryProgress =
    harness.adapter.observeLocalPlaybackProgress({
      expectedLocalUri: localUri,
      progressMs: 120,
      durationMs
    });
  assert.equal(ordinaryProgress.ok, true);
  assert.equal(ordinaryProgress.armed, false);
  const wrongUri =
    harness.adapter.observeLocalPlaybackProgress({
      expectedLocalUri: 'spotify:local:Fixture:Foreign:id',
      progressMs: 223574,
      durationMs
    });
  assert.equal(wrongUri.ok, false);
  assert.equal(wrongUri.armed, false);
  assert.equal(
    harness.adapter.getState().macRepeatOneWatchCount,
    0
  );

  const nearEnd =
    harness.adapter.observeLocalPlaybackProgress({
      expectedLocalUri: localUri,
      progressMs: 223574,
      durationMs
    });
  assert.equal(nearEnd.ok, true);
  assert.equal(nearEnd.armed, false);

  const wrapped =
    harness.adapter.observeLocalPlaybackProgress({
      expectedLocalUri: localUri,
      progressMs: 120,
      durationMs
    });
  assert.equal(wrapped.ok, true);
  assert.equal(wrapped.armed, true);
  assert.equal(
    harness.adapter.getState().macRepeatOneWatchCount,
    1
  );

  await new Promise((resolve) => setTimeout(() => {
    harness.setPlayerData({
      playbackId: 'mac-progress-wrap-playback-after',
      sessionId: 'mac-progress-wrap-session-after',
      contextUri: 'spotify:internal:local-files',
      item: { uri: localUri }
    });
    resolve();
  }, 650));
  await new Promise((resolve) => setTimeout(resolve, 450));

  const settled = harness.adapter.getState();
  assert.equal(
    settled.localOwnerToken.playbackId,
    'mac-progress-wrap-playback-after'
  );
  assert.equal(
    settled.localOwnerToken.sessionId,
    'mac-progress-wrap-session-after'
  );
  assert.equal(settled.playbackIdRebindCount, 1);
  assert.equal(settled.macSessionRebindCount, 1);
  assert.equal(settled.staleSessionRejectionCount, 0);
  assert.equal(settled.macRepeatOneWatchTrigger, 'progress-wrap');
  assert.equal(settled.macRepeatOneProgressWrapCount, 1);
  assert.equal(settled.macRepeatOneWatchPendingCount, 0);
  harness.adapter.destroy();

  const windowsHarness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'windows'
  });
  const windowsObservation =
    windowsHarness.adapter.observeLocalPlaybackProgress({
      expectedLocalUri: localUri,
      progressMs: 120,
      durationMs
    });
  assert.equal(windowsObservation.ok, false);
  assert.equal(windowsObservation.observed, false);
  assert.equal(
    windowsHarness.adapter.getState()
      .macRepeatOneProgressObservationCount,
    0
  );
  windowsHarness.adapter.destroy();
});

test('macOS full-session rebinding rejects non-songchange, partial rotation, and forged event identity', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const sourceTrackUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const firstLocalUri = 'spotify:local:Fixture:One:id';
  const secondLocalUri = 'spotify:local:Fixture:Two:id';
  const queueIntent = {
    contextUri: 'spotify:internal:local-files',
    sourcePlaylistUri: playlistUri,
    sourceTrackUri,
    allowedLocalUris: [firstLocalUri, secondLocalUri],
    queueFingerprint: 'fixture-queue'
  };
  const playerData = {
    playbackId: 'mac-playback-before-rotation',
    sessionId: 'mac-session-before-rotation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: firstLocalUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  await harness.adapter.validatePlaybackState({
    ...queueIntent,
    expectedLocalUri: firstLocalUri
  });
  await harness.adapter.confirmLocalPlaybackSession({
    ...queueIntent,
    ...playerData,
    expectedLocalUri: firstLocalUri
  });

  harness.setPlayerData({
    playbackId: 'mac-playback-after-rotation',
    sessionId: 'mac-session-after-rotation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: secondLocalUri }
  });
  const playPause = await harness.adapter.validatePlayerEvent({
    event: 'onplaypause',
    playbackId: 'mac-playback-after-rotation',
    sessionId: 'mac-session-after-rotation',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: secondLocalUri
  });
  assert.equal(playPause.ok, false);
  assert.equal(
    playPause.failureReason,
    'stale-connect-session-token'
  );

  harness.setPlayerData({
    playbackId: 'mac-playback-before-rotation',
    sessionId: 'mac-session-after-rotation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: secondLocalUri }
  });
  const partialRotation = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'mac-playback-before-rotation',
    sessionId: 'mac-session-after-rotation',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: secondLocalUri
  });
  assert.equal(partialRotation.ok, false);
  assert.equal(
    partialRotation.failureReason,
    'stale-connect-session-token'
  );

  harness.setPlayerData({
    playbackId: 'mac-playback-after-rotation',
    sessionId: 'mac-session-after-rotation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: secondLocalUri }
  });
  const forged = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'forged-playback-id',
    sessionId: 'forged-session-id',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: secondLocalUri
  });
  assert.equal(forged.ok, false);
  assert.equal(
    forged.failureReason,
    'player-event-identity-mismatch'
  );
  assert.equal(harness.adapter.getState().macSessionRebindCount, 0);
});

test('macOS rejects a rotated playback ID for a Local Files URI outside the confirmed queue', async () => {
  const playerData = {
    playbackId: 'mac-playback-before-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Fixture:One:id' }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  await harness.adapter.confirmLocalPlaybackSession({
    ...playerData,
    expectedLocalUri: 'spotify:local:Fixture:One:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [
      'spotify:local:Fixture:One:id',
      'spotify:local:Fixture:Two:id'
    ],
    queueFingerprint: 'fixture-queue'
  });

  harness.setPlayerData({
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-rotated',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Unknown:Track:id' }
  });
  const validation = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-rotated',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Unknown:Track:id'
  });

  assert.equal(validation.ok, false);
  assert.equal(validation.failureReason, 'stale-connect-session-token');
  assert.equal(harness.adapter.getState().playbackIdRebindCount, 0);
});

test('macOS same-session rebinding trusts the current PlayerAPI item instead of the requested target row', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const sourceTrackUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const firstLocalUri = 'spotify:local:Fixture:One:id';
  const secondLocalUri = 'spotify:local:Fixture:Two:id';
  const playerData = {
    playbackId: 'mac-playback-before-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    item: { uri: firstLocalUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  await harness.adapter.validatePlaybackState({
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: firstLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri,
    allowedLocalUris: [firstLocalUri, secondLocalUri],
    queueFingerprint: 'fixture-queue'
  });
  await harness.adapter.confirmLocalPlaybackSession({
    ...playerData,
    expectedLocalUri: firstLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri,
    allowedLocalUris: [firstLocalUri, secondLocalUri],
    queueFingerprint: 'fixture-queue'
  });

  harness.setPlayerData({
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Unknown:Current:id' }
  });
  const validation = await harness.adapter.validatePlaybackState({
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: secondLocalUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri,
    allowedLocalUris: [firstLocalUri, secondLocalUri],
    queueFingerprint: 'fixture-queue'
  });

  assert.equal(validation.ok, false);
  assert.equal(validation.failureReason, 'stale-connect-session-token');
  assert.equal(harness.adapter.getState().playbackIdRebindCount, 0);
});

test('macOS confirmation rejects a trusted wrong context or mismatched prepared source track', async () => {
  const playlistUri = 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA';
  const sourceTrackUri = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB';
  const differentSourceTrackUri =
    'spotify:track:CCCCCCCCCCCCCCCCCCCCCC';
  const localUri = 'spotify:local:Fixture:One:id';
  const playerData = {
    playbackId: 'mac-playback-before-confirmation',
    sessionId: 'mac-session-before-confirmation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: localUri }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  const queueIntent = {
    expectedLocalUri: localUri,
    sourcePlaylistUri: playlistUri,
    sourceTrackUri,
    allowedLocalUris: [localUri],
    queueFingerprint: 'fixture-queue'
  };
  await harness.adapter.validatePlaybackState({
    ...queueIntent,
    contextUri: 'spotify:internal:local-files'
  });

  harness.setPlayerData({
    playbackId: 'mac-playback-after-confirmation',
    sessionId: 'mac-session-after-confirmation',
    contextUri: playlistUri,
    item: { uri: localUri }
  });
  const wrongContext =
    await harness.adapter.confirmLocalPlaybackSession({
      ...queueIntent,
      playbackId: 'mac-playback-after-confirmation',
      sessionId: 'mac-session-after-confirmation',
      contextUri: 'spotify:internal:local-files'
    });
  assert.equal(wrongContext.ok, false);
  assert.equal(
    wrongContext.failureReason,
    'connect-local-session-confirmation-failed'
  );

  harness.setPlayerData({
    playbackId: 'mac-playback-after-confirmation',
    sessionId: 'mac-session-after-confirmation',
    contextUri: 'spotify:internal:local-files',
    item: { uri: localUri }
  });
  const wrongSource =
    await harness.adapter.confirmLocalPlaybackSession({
      ...queueIntent,
      sourceTrackUri: differentSourceTrackUri,
      playbackId: 'mac-playback-after-confirmation',
      sessionId: 'mac-session-after-confirmation',
      contextUri: 'spotify:internal:local-files'
    });
  assert.equal(wrongSource.ok, false);
  assert.equal(
    wrongSource.failureReason,
    'connect-local-session-confirmation-failed'
  );
});

test('macOS playback-ID rebinding remains disabled online and for a remote Connect owner', async () => {
  const playerData = {
    playbackId: 'mac-playback-before-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Fixture:One:id' }
  };
  const online = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  online.adapter.captureBeforeOffline();
  await online.adapter.confirmLocalPlaybackSession({
    ...playerData,
    expectedLocalUri: 'spotify:local:Fixture:One:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [
      'spotify:local:Fixture:One:id',
      'spotify:local:Fixture:Two:id'
    ],
    queueFingerprint: 'fixture-queue'
  });
  online.setPlayerData({
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-rotated',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Fixture:Two:id' }
  });
  const onlineValidation = await online.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-rotated',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:Two:id'
  });
  assert.equal(onlineValidation.ok, false);
  assert.equal(onlineValidation.failureReason, 'stale-connect-session-token');

  const remote = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  remote.adapter.captureBeforeOffline();
  remote.setMode('offline');
  await remote.adapter.confirmLocalPlaybackSession({
    ...playerData,
    expectedLocalUri: 'spotify:local:Fixture:One:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [
      'spotify:local:Fixture:One:id',
      'spotify:local:Fixture:Two:id'
    ],
    queueFingerprint: 'fixture-queue'
  });
  remote.connectState.devices.forEach((device) => {
    device.isActive = device.isLocal !== true;
  });
  remote.adapter.refresh();
  remote.setPlayerData({
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-rotated',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Fixture:Two:id' }
  });
  const remoteValidation = await remote.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-rotated',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:Two:id'
  });
  assert.equal(remoteValidation.ok, false);
  assert.equal(remoteValidation.failureReason, 'remote-connect-device-active');
  assert.equal(remote.adapter.getState().playbackIdRebindCount, 0);
});

test('macOS rejects same-session playback-ID rotation outside the exact Local Files engine context', async () => {
  const playerData = {
    playbackId: 'mac-playback-before-next',
    sessionId: 'mac-session-stable',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Fixture:One:id' }
  };
  const harness = createHarness({
    devices: [{ ...localDevice }, { ...remoteDevice }],
    playerData,
    platform: 'macos'
  });
  harness.adapter.captureBeforeOffline();
  harness.setMode('offline');
  await harness.adapter.confirmLocalPlaybackSession({
    ...playerData,
    expectedLocalUri: 'spotify:local:Fixture:One:id',
    sourcePlaylistUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    sourceTrackUri: 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB',
    allowedLocalUris: [
      'spotify:local:Fixture:One:id',
      'spotify:local:Fixture:Two:id'
    ],
    queueFingerprint: 'fixture-queue'
  });

  harness.setPlayerData({
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-rotated',
    contextUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    item: { uri: 'spotify:local:Fixture:Two:id' }
  });
  const validation = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'mac-playback-after-next',
    sessionId: 'mac-session-rotated',
    contextUri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA',
    expectedLocalUri: 'spotify:local:Fixture:Two:id'
  });

  assert.equal(validation.ok, false);
  assert.equal(validation.failureReason, 'stale-connect-session-token');
  assert.equal(harness.adapter.getState().playbackIdRebindCount, 0);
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

  harness.setPlayerData({
    playbackId: 'playback-local',
    sessionId: 'session-local',
    contextUri: 'spotify:internal:local-files',
    item: { uri: 'spotify:local:Fixture:Two:id' }
  });
  harness.window.Spicetify.Player.data = {};
  const localEvent = await harness.adapter.validatePlayerEvent({
    event: 'songchange',
    playbackId: 'playback-local',
    sessionId: 'session-local',
    contextUri: 'spotify:internal:local-files',
    expectedLocalUri: 'spotify:local:Fixture:Two:id'
  });
  assert.equal(localEvent.ok, true);

  harness.setPlayerData({
    playbackId: 'remote-playback',
    sessionId: 'remote-session',
    contextUri: 'spotify:playlist:REMOTE_REMOTE_REMOTE_1',
    item: { uri: 'spotify:track:CCCCCCCCCCCCCCCCCCCCCC' }
  });
  harness.window.Spicetify.Player.data = {};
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
