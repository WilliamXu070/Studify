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
    'studify-native-local-files-offline-row',
    'studify-native-local-files-offline-playlist-button',
  ]);
});

test('golden production requires Home, viewport, row, header, and transport', () => {
  assert.deepEqual(suite('golden-production').requiredFlowIds, [
    'studify-native-offline-home',
    'studify-native-offline-home-viewport',
    'studify-native-local-files-offline-row',
    'studify-native-local-files-offline-playlist-button',
    'studify-native-local-files-transport-controls',
  ]);
  assert.deepEqual(suite('feature-system-media').requiredFlowIds, ['studify-native-local-files-transport-controls']);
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
    assert.equal(actions.some((step) => step.type === 'hostAction'), false);
  }
});

test('native Windows media probes remain Spotify-owned', () => {
  const runner = fs.readFileSync(path.join(root, 'tests', 'run-platform.ps1'), 'utf8');
  const probe = fs.readFileSync(path.join(root, 'tests', 'platform', 'probes', 'Invoke-WindowsMediaSession.ps1'), 'utf8');
  assert.match(runner, /\$requiresWindowsMediaBridge\s*=\s*\$resolvedFlowSource\s*-match\s*'"bridgeCommand"/);
  assert.match(probe, /Where-Object\s*\{\s*Test-SpotifyMediaSession/);
});
