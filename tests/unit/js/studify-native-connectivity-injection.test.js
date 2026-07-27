import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const root = process.cwd();
const injection = fs.readFileSync(path.resolve(root, 'scripts/lib/SpotXLab.HelperInjection.ps1'), 'utf8');
const helperManifest = JSON.parse(fs.readFileSync(
  path.resolve(root, 'labs/spotx-lab/helpers/js-helper/studify/helper-manifest.json'),
  'utf8'
));
const injectedModules = helperManifest.studifyModules.join('\n');
const bridge = fs.readFileSync(path.resolve(root, 'labs/spotx-lab/helpers/js-helper/studify/bridge.js'), 'utf8');
const offlineSignal = fs.readFileSync(path.resolve(root, 'labs/spotx-lab/helpers/js-helper/studify/offlineSignal.js'), 'utf8');
const localFilesPlayback = fs.readFileSync(path.resolve(root, 'labs/spotx-lab/helpers/js-helper/studify/nativeLocalFilesPlayback.js'), 'utf8');

test('production helper injection excludes every Studify-owned offline surface module', () => {
  assert.match(injection, /studify\\helper-manifest\.json/);
  assert.match(injection, /helperManifest\.studifyModules/);
  assert.match(injectedModules, /studify\/offlineSignal\.js/);
  assert.match(injectedModules, /studify\/nativeLibrarySelectionGuard\.js/);
  assert.match(injectedModules, /studify\/modeStore\.js/);
  assert.match(injectedModules, /studify\/bridge\.js/);
  assert.match(injectedModules, /studify\/nativeConnectOwnership\.js/);
  assert.match(injectedModules, /studify\/nativeLocalFilesPlayback\.js/);
  assert.doesNotMatch(injectedModules, /studify\/offline\//);
  assert.doesNotMatch(injectedModules, /studify\/offlineShell\.js/);
  assert.doesNotMatch(injectedModules, /studify\/networkMonitor\.js/);
  assert.doesNotMatch(injectedModules, /nativePlaylistRowsAdapter|nativeBottomPlayerAdapter|playbackCoordinator/);
  assert.doesNotMatch(injectedModules, /webAudioTransport|windowsMediaBridge/);
});

test('visible connectivity toggle has no seed, cache, route, playback, or DOM-adapter call path', () => {
  assert.doesNotMatch(bridge, /prepareOfflineSeed|studifyDownloadCacheSeed|importDownloadCache/);
  assert.doesNotMatch(bridge, /__studifyBackendClient|__studifyOfflineShell|__studifyPlaylistScrollCapture/);
  assert.doesNotMatch(bridge, /playbackCoordinator|nativePlaylistRowsAdapter|routingState/);
  assert.match(bridge, /__studifyModeStore\.set\(normalized\)/);
});

test('Connect ownership is injected before Local Files playback and the toggle remains ownership-neutral', () => {
  const connectIndex = helperManifest.studifyModules.indexOf('studify/nativeConnectOwnership.js');
  const localFilesIndex = helperManifest.studifyModules.indexOf('studify/nativeLocalFilesPlayback.js');
  assert.ok(connectIndex >= 0);
  assert.ok(localFilesIndex > connectIndex);
  assert.doesNotMatch(bridge, /pullToLocalDevice|transferPlayback|ensureLocalOwner/);
  assert.doesNotMatch(offlineSignal, /pullToLocalDevice|transferPlayback|PlayerAPI\.(?:play|pause|resume)/);
});

test('offline transition captures Connect ownership before changing the simulated online state', () => {
  const captureIndex = offlineSignal.indexOf('connectGuard.captureBeforeOffline');
  const activeFlipIndex = offlineSignal.indexOf('active = normalized', captureIndex);
  assert.ok(captureIndex >= 0);
  assert.ok(activeFlipIndex > captureIndex);
});

test('Local Files checks ownership before any compatibility pause or queue submission', () => {
  const startTrackIndex = localFilesPlayback.indexOf('async function startTrack');
  const validationIndex = localFilesPlayback.indexOf('ownership.validatePlaybackState', startTrackIndex);
  const pauseIndex = localFilesPlayback.indexOf('await pauseActiveRemoteItem(', validationIndex);
  const countIndex = localFilesPlayback.indexOf('state.playRequestCount += 1', validationIndex);
  const playIndex = localFilesPlayback.indexOf('await Promise.resolve(api.play(', validationIndex);
  assert.ok(startTrackIndex >= 0);
  assert.ok(validationIndex >= 0);
  assert.ok(pauseIndex > validationIndex);
  assert.ok(countIndex > pauseIndex);
  assert.ok(playIndex > countIndex);
  assert.match(localFilesPlayback, /ownershipValidation\.mayPauseAccountItem === true/);
});
