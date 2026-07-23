import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const root = process.cwd();
const flowRoot = path.join(root, 'tests', 'platform', 'flows');
const suitePath = path.join(root, 'tests', 'platform', 'suites', 'golden-production.json');
const registryPath = path.join(root, 'tests', 'platform', 'core', 'spotify-component-registry.json');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function flow(id) {
  return readJson(path.join(flowRoot, `${id}.json`));
}

const suite = readJson(suitePath);
const registry = readJson(registryPath);
const expectedGoldenIds = [
  'studify-native-offline-home',
  'studify-native-offline-home-viewport',
  'studify-native-local-files-offline-row',
  'studify-native-local-files-offline-playlist-button',
  'studify-native-local-files-transport-controls',
];

function assertOwnedOrAliasedNativeSelector(step, label) {
  if (!step.selector) return;
  if (step.playlistAlias) {
    assert.equal(step.type, 'realClick', `${label} alias navigation must use native real input`);
    return;
  }
  assert.match(String(step.selector), /^\[data-studify-/, `${label} may directly target only Studify-owned hooks`);
}

test('golden suite composition is the focused five-flow contract', () => {
  assert.deepEqual(suite.requiredFlowIds, expectedGoldenIds);
  assert.deepEqual(suite.flows.map((entry) => entry.id), expectedGoldenIds);
  for (const entry of suite.flows) {
    assert.equal(entry.expectedSuccess, true);
    assert.equal(entry.online, true);
    assert.equal(entry.studifyHelper, true);
    assert.equal(entry.studifyInitialMode, 'online');
  }
});

test('golden flows are named high-level contracts without native selector arrays', () => {
  for (const id of expectedGoldenIds) {
    const definition = flow(id);
    assert.equal(definition.id, id);
    assert.ok(definition.metadata?.component);
    assert.ok(definition.actions.length > 0);
    for (const step of definition.actions) {
      assert.ok(String(step.name || '').trim(), `${id} contains an unnamed step`);
      assert.equal(Boolean(step.selectors), false, `${id} must not hard-code selector arrays`);
      assertOwnedOrAliasedNativeSelector(step, id);
    }
  }
});

test('Home flows require a real Spotify-owned centered Offline viewport', () => {
  const home = flow('studify-native-offline-home').actions;
  const viewport = flow('studify-native-offline-home-viewport').actions;
  for (const actions of [home, viewport]) {
    assert.ok(actions.some((step) => step.action === 'captureSpotifyHomeViewport'));
    assert.ok(actions.some((step) => step.assert === 'spotifyNativeOfflineHomeViewport'));
    assert.ok(actions.some((step) => step.assert === 'spotifyNativeOfflineHomeCleared'));
    assert.ok(actions.some((step) => step.type === 'visualIcon' && step.selectorKey === 'home_root' && step.mode === 'capture'));
    assert.ok(actions.some((step) => step.type === 'screenshot'));
    assert.ok(actions.some((step) => step.type === 'realClick' && step.selector === '[data-studify-mode-toggle]'));
  }
  assert.ok(home.some((step) => step.assert === 'nativeSpotifyConnectivityOffline'));
  assert.ok(home.some((step) => step.action === 'captureConnectivityReport'));
  assert.ok(home.some((step) => step.assert === 'studifyOfflineToggleDidNotMutatePlayback'));

  const forbiddenViewportActions = /syncOfflineCatalog|reconcileOfflineCatalogMedia|selectPreparedNativeLocalFilesTracks|clickMountedPlaylistPrimaryPlay|clickSpotifyNativeBottomControl/;
  assert.doesNotMatch(JSON.stringify(viewport), forbiddenViewportActions);
  assert.equal(viewport.some((step) => step.type === 'hostAction'), false);
});

test('row flow validates persisted real Desktop media before Offline and exact playback afterward', () => {
  const actions = flow('studify-native-local-files-offline-row').actions;
  const selectIndex = actions.findIndex((step) => step.action === 'selectPreparedNativeLocalFilesTracks');
  const toggleIndex = actions.findIndex((step) => step.type === 'realClick' && step.selector === '[data-studify-mode-toggle]');
  const rowClickIndex = actions.findIndex((step) => step.type === 'realClick' && /native-local-row/.test(step.selector || ''));
  const exactIndex = actions.findIndex((step) => step.assert === 'studifyNativeLocalExactPlayback');
  assert.ok(selectIndex >= 0 && selectIndex < toggleIndex);
  assert.equal(actions[selectIndex].minimumDownloads, 1);
  assert.ok(toggleIndex < rowClickIndex && rowClickIndex < exactIndex);
  assert.equal(actions[exactIndex].trackIndex, 0);
  assert.equal(actions[exactIndex].expectedSurface, 'row');
  assert.equal(actions[exactIndex].expectedPlayDelta, 1);
  assert.ok(actions.some((step) => step.assert === 'studifyNativeLocalProgressAdvanced'));
  assert.ok(actions.some((step) => step.type === 'windowsMediaSession' && step.expectedTitle && step.expectedArtist));
});

test('playlist-header flow verifies first song pause/resume then exact second row', () => {
  const actions = flow('studify-native-local-files-offline-playlist-button').actions;
  const select = actions.find((step) => step.action === 'selectPreparedNativeLocalFilesTracks');
  const headers = actions.filter((step) => step.action === 'clickMountedPlaylistPrimaryPlay');
  const exact = actions.filter((step) => step.assert === 'studifyNativeLocalExactPlayback');
  assert.equal(select.minimumDownloads, 2);
  assert.equal(headers.length, 3);
  assert.deepEqual(exact.map((step) => step.trackIndex), [0, 1]);
  assert.deepEqual(exact.map((step) => step.expectedPlayDelta), [1, 2]);
  assert.ok(actions.some((step) => step.assert === 'studifyNativeLocalExactPaused' && step.trackIndex === 0));
  assert.ok(actions.some((step) => step.assert === 'studifyNativeLocalExactResumed' && step.trackIndex === 0));
  assert.ok(actions.some((step) => step.type === 'realClick' && step.index === 1 && /native-local-row/.test(step.selector || '')));
  assert.ok(actions.filter((step) => step.type === 'windowsMediaSession' && step.expectedTitle).length >= 2);
});

test('transport flow aborts on exact row-playback failure before native controls', () => {
  const actions = flow('studify-native-local-files-transport-controls').actions;
  const rowClickIndex = actions.findIndex((step) => step.type === 'realClick' && /native-local-row/.test(step.selector || ''));
  const preconditionIndex = actions.findIndex((step) => step.assert === 'studifyNativeLocalExactPlayback');
  const firstTransportIndex = actions.findIndex((step) => step.action === 'clickSpotifyNativeBottomControl');
  assert.equal(actions.find((step) => step.action === 'selectPreparedNativeLocalFilesTracks').minimumDownloads, 3);
  assert.ok(rowClickIndex >= 0 && rowClickIndex < preconditionIndex && preconditionIndex < firstTransportIndex);
  const controls = actions.filter((step) => step.action === 'clickSpotifyNativeBottomControl').map((step) => step.control);
  for (const control of ['playPause', 'next', 'previous', 'shuffle', 'repeat']) {
    assert.ok(controls.includes(control), `transport flow must exercise ${control}`);
  }
  for (const assertion of [
    'studifyNativeBottomQueueAdvanced',
    'studifyNativeBottomQueueReturned',
    'studifyNativeShuffleEnabled',
    'studifyNativeRepeatContextWrapped',
    'studifyNativeRepeatOneRestarted',
  ]) {
    assert.ok(actions.some((step) => step.assert === assertion), `transport flow must assert ${assertion}`);
  }
  assert.ok(actions.some((step) => step.type === 'windowsMediaSession' && step.action === 'get'));
});

test('focused playback flows never sync, reconcile, scan, download, or generate media', () => {
  for (const id of expectedGoldenIds.slice(2)) {
    const actions = flow(id).actions;
    const vocabulary = actions.map((step) => String(step.action || '')).join(' ');
    assert.doesNotMatch(vocabulary, /syncOfflineCatalog|reconcileOfflineCatalogMedia|prepareLocalFilesFixture|scan|generate|download/i);
    assert.equal(actions.some((step) => step.type === 'hostAction'), false);
  }
  const semanticSource = fs.readFileSync(path.join(root, 'tests', 'platform', 'core', 'semantic', 'nativeLocalFiles.js'), 'utf8');
  assert.match(semanticSource, /powershell -NoProfile -ExecutionPolicy Bypass -File \.\\\\scripts\\\\Import-StudifyDesktopLibrary\.ps1 -Profile default -LocalMediaRoot \\"C:\\\\Users\\\\William\\\\Desktop\\\\Spotify\\"/);
});

test('component registry covers strict Home, playlist, row, and native bottom controls', () => {
  const required = {
    Home: ['root', 'offlineHeading', 'offlineSupportingMessage'],
    Playlist: ['root', 'playButton'],
    TrackRow: ['root', 'playButton', 'downloadIcon'],
    PlayerControls: ['root', 'playPause', 'next', 'previous', 'shuffle', 'repeat', 'progress', 'volume'],
    NowPlaying: ['root'],
  };
  for (const [componentName, slots] of Object.entries(required)) {
    const component = registry.components[componentName];
    assert.ok(component);
    for (const slotName of slots) {
      const slot = component[slotName];
      assert.ok(slot, `missing ${componentName}.${slotName}`);
      assert.ok(slot.spotify.length > 0);
      assert.deepEqual(slot.spotx, []);
      assert.deepEqual(slot.fallback, []);
    }
  }
});

test('obsolete preparation and catalog platform flows are removed', () => {
  for (const id of [
    'studify-prepare-real-offline-library',
    'studify-prepare-native-local-files-manual',
    'studify-offline-library-catalog',
    'studify-offline-all-playlists-availability',
  ]) {
    assert.equal(fs.existsSync(path.join(flowRoot, `${id}.json`)), false, `${id} should not remain an authored platform flow`);
  }
});
