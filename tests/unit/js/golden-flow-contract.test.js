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
];

function assertOwnedOrAliasedNativeSelector(step, label) {
  if (!step.selector) return;
  if (step.playlistAlias) {
    assert.equal(step.type, 'realClick', `${label} alias navigation must use native real input`);
    return;
  }
  assert.match(String(step.selector), /^\[data-studify-/, `${label} may directly target only Studify-owned hooks`);
}

test('golden suite composition includes focused playback and Connect isolation contracts', () => {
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
  assert.ok(actions.slice(0, toggleIndex).some((step) => step.action === 'openHome'));
  assert.ok(actions.slice(toggleIndex + 1, rowClickIndex).some((step) => step.playlistAlias === 'primaryCachedPlaylist'));
  assert.ok(actions.slice(toggleIndex + 1, rowClickIndex).some((step) => step.assert === 'studifyNativeLibrarySelectionPreserved'));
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
  for (const control of ['playPause', 'next', 'previous', 'shuffle']) {
    assert.ok(controls.includes(control), `transport flow must exercise ${control}`);
  }
  assert.deepEqual(
    actions.filter((step) => step.action === 'setSpotifyNativeRepeatState').map((step) => step.state),
    ['off', 'context', 'one', 'off'],
    'transport flow must normalize and verify every native repeat state deterministically'
  );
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

test('repeat-only flow independently proves Context and One behavior from the native tri-state control', () => {
  const actions = flow('studify-native-local-files-repeat-modes').actions;
  const playlistAliases = actions.map((step) => step.playlistAlias).filter(Boolean);
  const playlistPlayIndex = actions.findIndex((step) => step.action === 'clickMountedPlaylistPrimaryPlay');
  const playbackIndex = actions.findIndex((step) => step.assert === 'studifyNativeRepeatPlaybackReady');
  const shuffleOffIndex = actions.findIndex((step) => step.action === 'setSpotifyNativeShuffleState' && step.state === 'off');
  const firstRepeatIndex = actions.findIndex((step) => step.action === 'setSpotifyNativeRepeatState');
  assert.equal(actions.find((step) => step.action === 'selectPreparedNativeLocalFilesTracks').minimumDownloads, 3);
  assert.ok(playlistAliases.length >= 4);
  assert.ok(playlistAliases.every((alias) => alias === 'overlapSourcePlaylist'));
  assert.ok(playlistPlayIndex >= 0 && playlistPlayIndex < playbackIndex && playbackIndex < shuffleOffIndex && shuffleOffIndex < firstRepeatIndex);
  assert.equal(actions[playbackIndex].expectedSurface, 'playlist-header');
  assert.ok(actions.some((step) => step.assert === 'studifyNativeShuffleDisabled'));
  assert.deepEqual(
    actions.filter((step) => step.action === 'setSpotifyNativeRepeatState').map((step) => step.state),
    ['off', 'context', 'one', 'one', 'off']
  );
  assert.ok(actions.some((step) => step.assert === 'studifyNativeRepeatDisabled'));
  assert.ok(actions.some((step) => step.assert === 'studifyNativeRepeatContextWrapped'));
  assert.ok(actions.some((step) => step.assert === 'studifyNativeRepeatOneRestarted'));
  const progressDrags = actions.filter((step) => step.type === 'realDrag' && step.selectorKey === 'progress_control');
  assert.equal(progressDrags.length, 2);
  assert.ok(progressDrags.every((step) => step.targetRatio === 0.995));
  assert.equal(actions.some((step) => step.action === 'seekSpotifyNativePlaybackNearEnd'), false);
  assert.deepEqual(
    actions.filter((step) => step.action === 'clickSpotifyNativeNext').map((step) => step.expectedTrackIndex),
    [1, 0, 1]
  );
  assert.deepEqual(
    actions.filter((step) => step.assert === 'studifyNativeManualNextReachedPreparedTrack')
      .map((step) => [step.expectedRepeatState, step.expectedTrackIndex]),
    [['off', 1], ['context', 0], ['context', 1]]
  );
  assert.equal(actions.filter((step) => step.type === 'screenshot').length, 2);
  assert.deepEqual(
    actions.filter((step) => step.type === 'hostAction').map((step) => [step.action, step.strategy]),
    [['ensureLocalConnectOwner', 'transfer-local']]
  );
});

test('library-selection flow preserves native Offline Home and opens two normal playlists without playback', () => {
  const actions = flow('studify-native-offline-library-selection').actions;
  const toggleIndex = actions.findIndex((step) => step.type === 'realClick' && step.selector === '[data-studify-mode-toggle]');
  const preserveIndex = actions.findIndex((step) => step.assert === 'studifyNativeLibrarySelectionPreserved');
  const sourceIndex = actions.findIndex((step) => step.playlistAlias === 'primaryCachedPlaylist' && step.type === 'realClick');
  const targetIndex = actions.findIndex((step) => step.playlistAlias === 'overlapTargetPlaylist' && step.type === 'realClick');
  assert.ok(actions.some((step) => step.action === 'captureNativeLibrarySelectionState' && step.label === 'before-offline'));
  assert.ok(toggleIndex >= 0 && toggleIndex < preserveIndex && preserveIndex < sourceIndex && sourceIndex < targetIndex);
  assert.ok(actions.some((step) => step.assert === 'spotifyNativeOfflineHomeViewport'));
  assert.ok(actions.some((step) => step.assert === 'studifyOfflineToggleDidNotMutatePlayback'));
  assert.equal(actions.some((step) => step.type === 'hostAction'), false);
});

test('cross-playlist overlap flow switches the same real item from Peak Humanity into Kale and proves Previous uses that context', () => {
  const actions = flow('studify-native-offline-cross-playlist-overlap').actions;
  const select = actions.find((step) => step.action === 'selectPreparedOfflineOverlapCase');
  const opens = actions.filter((step) => step.action === 'openPreparedOfflinePlaylist').map((step) => step.case);
  const clicks = actions.filter((step) => step.action === 'clickPreparedOverlapRow').map((step) => step.case);
  assert.equal(select.sourcePlaylistAlias, 'overlapSourcePlaylist');
  assert.equal(select.targetPlaylistAlias, 'overlapTargetPlaylist');
  assert.equal(select.sharedTrackUri, 'spotify:track:0FFRAdBmkWoMRNS5R6f14l');
  assert.equal(select.requireSourceFullyDownloaded, false);
  assert.deepEqual(opens, ['source', 'target']);
  assert.deepEqual(clicks, ['source', 'target']);
  assert.ok(actions.some((step) => step.assert === 'studifyOfflineOverlapSourcePlayback'));
  assert.ok(actions.some((step) => step.assert === 'studifyOfflineOverlapPlaybackContinuesOnTarget'));
  assert.ok(actions.some((step) => step.assert === 'studifyOfflineOverlapContextSwitched'));
  assert.ok(actions.some((step) => step.action === 'clickSpotifyNativeBottomControl' && step.control === 'previous'));
  assert.ok(actions.some((step) => step.assert === 'studifyOfflineOverlapPreviousUsesTargetQueue'));
  assert.deepEqual(
    actions.filter((step) => step.type === 'hostAction').map((step) => [step.action, step.strategy]),
    [['ensureLocalConnectOwner', 'transfer-local']]
  );
  const semanticSource = fs.readFileSync(path.join(root, 'tests', 'platform', 'core', 'semantic', 'nativeLocalFiles.js'), 'utf8');
  assert.match(semanticSource, /ensurePreparedOverlapRowMounted/);
  assert.match(semanticSource, /sourceSharedPosition/);
  assert.match(semanticSource, /targetSharedPosition/);
});

test('focused playback flows never sync, reconcile, scan, download, or generate media', () => {
  for (const id of [
    'studify-native-local-files-offline-row',
    'studify-native-local-files-offline-playlist-button',
    'studify-native-local-files-transport-controls',
    'studify-native-local-files-repeat-modes',
    'studify-native-offline-cross-playlist-overlap',
  ]) {
    const actions = flow(id).actions;
    const vocabulary = actions.map((step) => String(step.action || '')).join(' ');
    assert.doesNotMatch(vocabulary, /syncOfflineCatalog|reconcileOfflineCatalogMedia|prepareLocalFilesFixture|scan|generate|download/i);
    const hostActions = actions.filter((step) => step.type === 'hostAction');
    assert.deepEqual(
      hostActions.map((step) => [step.action, step.strategy]),
      [['ensureLocalConnectOwner', 'transfer-local']],
      `${id} may use only the explicit online Connect ownership preparation`
    );
    const ownerIndex = actions.indexOf(hostActions[0]);
    const offlineIndex = actions.findIndex((step) => step.type === 'realClick' && step.selector === '[data-studify-mode-toggle]');
    assert.ok(ownerIndex >= 0 && ownerIndex < offlineIndex, `${id} must establish local ownership before Offline`);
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
  assert.equal(fs.existsSync(path.join(flowRoot, 'studify-prepare-test-kale-offline-overlap.json')), true);
});
