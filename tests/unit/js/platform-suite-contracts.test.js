import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const root = process.cwd();
const suitesDir = path.join(root, 'tests', 'platform', 'suites');
const flowsDir = path.join(root, 'tests', 'platform', 'flows');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function suite(name) {
  return readJson(path.join(suitesDir, `${name}.json`));
}

function flow(id) {
  return readJson(path.join(flowsDir, `${id}.json`));
}

test('production suites launch online with Studify enabled and explicit success', () => {
  for (const suiteName of ['smoke-online', 'smoke-offline', 'golden-production']) {
    for (const entry of suite(suiteName).flows) {
      assert.equal(entry.online, true);
      assert.equal(entry.studifyHelper, true);
      assert.equal(entry.studifyInitialMode, 'online');
      assert.equal(entry.expectedSuccess, true);
    }
  }
});

test('every suite entry maps to a parseable named-step flow', () => {
  for (const file of fs.readdirSync(suitesDir).filter((name) => name.endsWith('.json'))) {
    const definition = readJson(path.join(suitesDir, file));
    const ids = definition.flows.map((entry) => entry.id);
    for (const requiredId of definition.requiredFlowIds || []) {
      assert.ok(ids.includes(requiredId), `${file} missing required flow ${requiredId}`);
    }
    for (const id of ids) {
      const definitionFlow = flow(id);
      assert.ok(Array.isArray(definitionFlow.actions) && definitionFlow.actions.length > 0);
      for (const [index, step] of definitionFlow.actions.entries()) {
        assert.ok(String(step.name || '').trim(), `${id} step ${index + 1} must be named`);
      }
    }
  }
});

test('smoke starts with the minimal viewport canary', () => {
  const smoke = suite('smoke-offline');
  assert.equal(smoke.requiredFlowIds[0], 'studify-native-offline-home-viewport');
  assert.equal(smoke.flows[0].id, 'studify-native-offline-home-viewport');
  assert.deepEqual(smoke.requiredFlowIds, [
    'studify-native-offline-home-viewport',
    'studify-native-offline-library-selection',
    'studify-offline-row-render-performance',
    'studify-offline-remote-owner-entry',
    'studify-offline-local-playback-isolated',
    'studify-online-reconnect-remote-wins',
    'studify-native-local-files-offline-row',
    'studify-native-local-files-offline-playlist-button',
  ]);
});

test('golden production requires Home, library preservation, focused playback, repeat modes, and cross-playlist overlap', () => {
  assert.deepEqual(suite('golden-production').requiredFlowIds, [
    'studify-native-offline-home',
    'studify-native-offline-home-viewport',
    'studify-native-offline-library-selection',
    'studify-offline-row-render-performance',
    'studify-native-local-files-offline-row',
    'studify-native-local-files-offline-playlist-button',
    'studify-native-local-files-transport-controls',
    'studify-native-local-files-repeat-modes',
    'studify-native-offline-cross-playlist-overlap',
    'studify-offline-remote-owner-fail-closed',
    'studify-offline-ignore-remote-events',
    'studify-online-reconnect-remote-wins',
    'studify-online-reconnect-local-wins',
  ]);
  assert.deepEqual(suite('feature-system-media').requiredFlowIds, [
    'studify-native-local-files-transport-controls',
    'studify-native-local-files-repeat-modes',
  ]);
});

test('offline row performance flow enforces warm exact classification within 150 ms', () => {
  const definition = flow('studify-offline-row-render-performance');
  const actions = definition.actions;
  const resets = actions.filter((step) => step.action === 'resetOfflineRowPerformance');
  const captures = actions.filter((step) => step.action === 'captureOfflineRowPerformanceSample');
  const budgets = actions.filter((step) => step.assert === 'studifyOfflineRowsClassifiedWithinBudget');
  const summary = actions.find((step) => step.action === 'summarizeOfflineRowPerformance');

  assert.equal(resets.length, 3);
  assert.equal(resets[0].clearSamples, true);
  assert.equal(captures.length, 3);
  assert.equal(budgets.length, 3);
  assert.ok(budgets.every((step) => step.maximumMs === 150));
  assert.equal(summary.maximumP95Ms, 150);
  assert.ok(actions.some((step) => step.assert === 'studifyNativeLibrarySelectionPreserved'));
  assert.ok(actions.some((step) => step.assert === 'studifyOfflineToggleDidNotMutatePlayback'));
  assert.equal(actions.some((step) => step.type === 'hostAction'), false);
});

test('focused flows exclude obsolete catalog and generated-fixture dependencies', () => {
  for (const suiteName of ['smoke-offline', 'golden-production', 'feature-system-media']) {
    const source = JSON.stringify(suite(suiteName));
    assert.doesNotMatch(source, /offline-library-catalog|all-playlists-availability|prepare-real-offline-library|prepare-native-local-files-manual|fixture|seeded/i);
  }
  for (const id of suite('golden-production').requiredFlowIds) {
    const source = JSON.stringify(flow(id));
    assert.doesNotMatch(source, /prepareLocalFilesFixture|syncOfflineCatalog|reconcileOfflineCatalogMedia/i);
  }
});

test('Home viewport canary contains no catalog, playlist, or playback work', () => {
  const actions = flow('studify-native-offline-home-viewport').actions;
  assert.equal(actions.some((step) => step.type === 'hostAction'), false);
  assert.equal(actions.some((step) => /playlist|LocalFiles|Playback|Queue/.test(String(step.action || step.assert || ''))), false);
  assert.ok(actions.some((step) => step.assert === 'spotifyNativeOfflineHomeViewport'));
  assert.ok(actions.some((step) => step.type === 'visualIcon' && step.selectorKey === 'home_root'));
});

test('native Offline viewport recognizes Spotify supporting copy rendered as an h2', () => {
  const semanticSource = fs.readFileSync(
    path.join(root, 'tests', 'platform', 'core', 'semantic', 'connectivity.js'),
    'utf8'
  );
  assert.match(
    semanticSource,
    /queryVisible\(\["h2", "p", "\[data-encore-id='text'\]", "span", "div"\], main\)/
  );
  assert.match(
    semanticSource,
    /current === global\.document\.body \|\| current === global\.document\.documentElement/
  );
});

test('native playlist readiness accepts preserved Spotify rows while Offline', () => {
  const readinessSource = fs.readFileSync(
    path.join(root, 'tests', 'platform', 'core', 'semantic', 'readiness.js'),
    'utf8'
  );
  assert.match(
    readinessSource,
    /state\.studifyMode === "online" \|\| state\.studifyMode === "offline"/
  );
  assert.match(readinessSource, /state\.studifyOwnedReplacementSurfaceCount === 0/);
  assert.doesNotMatch(
    readinessSource,
    /state\.studifyMode === "online" && state\.playlistRowCount > 0/
  );
});

test('playback flows use persisted schema validation before the visible Offline click', () => {
  for (const id of [
    'studify-native-local-files-offline-row',
    'studify-native-local-files-offline-playlist-button',
    'studify-native-local-files-transport-controls',
  ]) {
    const actions = flow(id).actions;
    const selectionIndex = actions.findIndex((step) => step.action === 'selectPreparedNativeLocalFilesTracks');
    const toggleIndex = actions.findIndex((step) => step.type === 'realClick' && step.selector === '[data-studify-mode-toggle]');
    assert.ok(selectionIndex >= 0 && selectionIndex < toggleIndex, `${id} must fail for missing persisted media before Offline`);
    assert.ok(actions.slice(0, toggleIndex).some((step) => step.action === 'openHome'), `${id} must enter Offline from Home`);
    assert.ok(actions.slice(toggleIndex + 1).some((step) => step.playlistAlias === 'primaryCachedPlaylist'), `${id} must reopen the playlist from the preserved native library`);
    const ownership = actions.findIndex((step) =>
      step.type === 'hostAction' &&
      step.action === 'ensureLocalConnectOwner' &&
      step.strategy === 'transfer-local'
    );
    assert.ok(ownership >= 0 && ownership < toggleIndex, `${id} must establish Windows Connect ownership online before Offline`);
  }
});

test('acceptance flows never prepare, import, reconcile, download, or generate media', () => {
  for (const id of [
    'studify-native-offline-library-selection',
    'studify-offline-row-render-performance',
    'studify-native-local-files-offline-row',
    'studify-native-local-files-offline-playlist-button',
    'studify-native-local-files-transport-controls',
    'studify-native-offline-cross-playlist-overlap',
  ]) {
    const definition = flow(id);
    const source = JSON.stringify(definition);
    const hostActions = definition.actions.filter((step) => step.type === 'hostAction');
    assert.ok(hostActions.every((step) => step.action === 'ensureLocalConnectOwner'), id);
    assert.doesNotMatch(source, /prepareOfflinePlaylistOverlap|syncOfflineCatalog|reconcileOfflineCatalogMedia|prepareLocalFilesFixture|import-legacy|startDownload/i, id);
  }
  const preparation = flow('studify-prepare-test-kale-offline-overlap');
  assert.ok(preparation.actions.some((step) => step.type === 'hostAction' && step.action === 'prepareOfflinePlaylistOverlap'));
});

test('virtual Connect flows and suite entries carry explicit harness and policy contracts', () => {
  const matrix = suite('connect-matrix');
  assert.equal(matrix.requiredFlowIds.length, 12);
  assert.deepEqual(matrix.requiredFlowIds, matrix.flows.map((entry) => entry.id));
  const allowedPolicies = new Set(['PreserveRemote', 'RequireLocal', 'TransferLocal', 'NativeIsolation']);
  for (const entry of matrix.flows) {
    const definition = flow(entry.id);
    assert.equal(entry.connectHarness, 'Virtual', entry.id);
    assert.equal(definition.connectHarness, 'Virtual', entry.id);
    assert.equal(entry.connectPolicy, definition.connectPolicy, entry.id);
    assert.equal(allowedPolicies.has(entry.connectPolicy), true, entry.id);
    assert.ok(definition.actions.some((step) => step.action === 'startVirtualConnectSession'), entry.id);
    assert.ok(definition.actions.some((step) => step.action === 'stopVirtualConnectSession'), entry.id);
    assert.doesNotMatch(JSON.stringify(definition), /"activeOwner":"isolated"/, entry.id);
    if (entry.connectPolicy === 'NativeIsolation') {
      const isolatedScenario = definition.actions.find((step) =>
        step.action === 'setVirtualConnectScenario' && step.nativeIsolation === true
      );
      assert.ok(isolatedScenario, `${entry.id} must explicitly request native isolation`);
      assert.equal(isolatedScenario.localOnline, false, entry.id);
      assert.ok(['none', 'remote'].includes(isolatedScenario.activeOwner), entry.id);
    }
  }
});

test('virtual flows that play real Windows media establish the real local owner before starting the harness', () => {
  for (const id of [
    'studify-offline-local-playback-isolated',
    'studify-offline-local-controls-isolated',
    'studify-offline-ignore-remote-events',
    'studify-both-devices-offline'
  ]) {
    const actions = flow(id).actions;
    const ownerIndex = actions.findIndex((step) =>
      step.type === 'hostAction' &&
      step.action === 'ensureLocalConnectOwner' &&
      step.strategy === 'transfer-local'
    );
    const harnessIndex = actions.findIndex((step) => step.action === 'startVirtualConnectSession');
    const toggleIndex = actions.findIndex((step) =>
      step.type === 'realClick' && step.selector === '[data-studify-mode-toggle]'
    );
    assert.ok(ownerIndex >= 0 && ownerIndex < harnessIndex, `${id} must establish real Windows ownership before virtual state exists`);
    assert.ok(harnessIndex < toggleIndex, `${id} must configure the virtual peer before Offline`);
  }
});

test('Connect suites integrate the focused ownership scenarios without changing Home canaries', () => {
  const smoke = suite('smoke-offline');
  for (const id of [
    'studify-offline-remote-owner-entry',
    'studify-offline-local-playback-isolated',
    'studify-online-reconnect-remote-wins'
  ]) {
    assert.ok(smoke.requiredFlowIds.includes(id), id);
  }
  const golden = suite('golden-production');
  for (const id of [
    'studify-offline-remote-owner-fail-closed',
    'studify-offline-ignore-remote-events',
    'studify-online-reconnect-remote-wins',
    'studify-online-reconnect-local-wins'
  ]) {
    assert.ok(golden.requiredFlowIds.includes(id), id);
  }
  for (const suiteName of ['smoke-offline', 'golden-production']) {
    for (const entry of suite(suiteName).flows.filter((item) => item.connectHarness === 'Virtual')) {
      assert.equal(entry.connectHarness, 'Virtual');
      assert.ok(entry.connectPolicy);
    }
  }
  for (const id of ['studify-native-offline-home', 'studify-native-offline-home-viewport']) {
    assert.equal(flow(id).actions.some((step) => step.action === 'ensureLocalConnectOwner'), false);
  }
});

test('single-owner and both-offline flows prove the intended ownership and real playback transitions', () => {
  const singleOwner = flow('studify-connect-online-single-owner');
  const ownerAssertion = singleOwner.actions.find((step) => step.assert === 'studifyConnectSingleOnlineOwner');
  assert.equal(ownerAssertion.expectedOwner, 'local');
  assert.ok(singleOwner.actions.some((step) =>
    step.action === 'emitVirtualRemoteTransfer' && step.target === 'local'
  ));

  const bothOffline = flow('studify-both-devices-offline');
  const toggleIndex = bothOffline.actions.findIndex((step) =>
    step.type === 'realClick' && step.selector === '[data-studify-mode-toggle]'
  );
  assert.ok(bothOffline.actions.slice(0, toggleIndex).some((step) =>
    step.action === 'selectPreparedNativeLocalFilesTracks' && step.minimumDownloads >= 1
  ));
  assert.ok(bothOffline.actions.slice(toggleIndex + 1).some((step) =>
    step.playlistAlias === 'primaryCachedPlaylist'
  ));
  assert.ok(bothOffline.actions.some((step) => step.assert === 'studifyNativeLocalExactPlayback'));
  assert.ok(bothOffline.actions.some((step) => step.assert === 'studifyNativeLocalExactPaused'));
  assert.ok(bothOffline.actions.some((step) => step.assert === 'studifyNativeLocalExactResumed'));
  assert.ok(bothOffline.actions.some((step) =>
    step.action === 'reconnectVirtualDevice' && step.winner === 'remote'
  ));
  assert.ok(bothOffline.actions.some((step) =>
    step.action === 'reconnectVirtualDevice' && step.winner === 'local'
  ));
});

test('Connect row flows reveal native controls before clicking and cover both fail-closed surfaces', () => {
  const rowFlowIds = [
    'studify-offline-remote-owner-fail-closed',
    'studify-offline-local-playback-isolated',
    'studify-offline-local-controls-isolated',
    'studify-offline-ignore-remote-events',
    'studify-both-devices-offline'
  ];
  for (const id of rowFlowIds) {
    const actions = flow(id).actions;
    const clickIndex = actions.findIndex((step) =>
      step.type === 'realClick' && /data-studify-native-local-row/.test(step.selector || '') && /button/.test(step.selector || '')
    );
    assert.ok(clickIndex > 0, id);
    assert.equal(actions[clickIndex - 1].type, 'realHover', id);
    assert.match(actions[clickIndex - 1].selector, /data-studify-native-local-playable/, id);
  }

  const failClosed = flow('studify-offline-remote-owner-fail-closed');
  assert.ok(failClosed.actions.some((step) =>
    step.type === 'realClick' && step.selector === "[data-studify-native-local-control='playlist-header']"
  ));
  assert.equal(
    failClosed.actions.filter((step) => step.assert === 'studifyConnectRemoteOwnerPlaybackBlocked').length,
    2
  );
});

test('remote-event isolation snapshots and compares native Windows volume', () => {
  const connectSource = fs.readFileSync(path.join(root, 'tests', 'platform', 'core', 'semantic', 'connect.js'), 'utf8');
  const probeSource = fs.readFileSync(path.join(root, 'tests', 'platform', 'core', 'semantic', 'stateProbe.js'), 'utf8');
  assert.match(connectSource, /volume:\s*state\.spotifyNativeVolume/);
  assert.match(connectSource, /state\.spotifyNativeVolume === before\.volume/);
  assert.match(probeSource, /spotifyNativeVolume:\s*playerVolume/);
});

test('native Windows media probes remain Spotify-owned', () => {
  const runner = fs.readFileSync(path.join(root, 'tests', 'run-platform.ps1'), 'utf8');
  const probe = fs.readFileSync(path.join(root, 'tests', 'platform', 'probes', 'Invoke-WindowsMediaSession.ps1'), 'utf8');
  assert.match(runner, /\$requiresWindowsMediaBridge\s*=\s*\$resolvedFlowSource\s*-match\s*'"bridgeCommand"/);
  assert.match(probe, /Where-Object\s*\{\s*Test-SpotifyMediaSession/);
});
