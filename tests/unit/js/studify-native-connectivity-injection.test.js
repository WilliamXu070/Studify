import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const root = process.cwd();
const injection = fs.readFileSync(path.resolve(root, 'scripts/lib/SpotXLab.HelperInjection.ps1'), 'utf8');
const bridge = fs.readFileSync(path.resolve(root, 'labs/spotx-lab/helpers/js-helper/studify/bridge.js'), 'utf8');

test('production helper injection excludes every Studify-owned offline surface module', () => {
  assert.match(injection, /studify\\offlineSignal\.js/);
  assert.match(injection, /studify\\modeStore\.js/);
  assert.match(injection, /studify\\bridge\.js/);
  assert.match(injection, /studify\\nativeLocalFilesPlayback\.js/);
  assert.doesNotMatch(injection, /studify\\offline\\/);
  assert.doesNotMatch(injection, /studify\\offlineShell\.js/);
  assert.doesNotMatch(injection, /studify\\networkMonitor\.js/);
  assert.doesNotMatch(injection, /nativePlaylistRowsAdapter|nativeBottomPlayerAdapter|playbackCoordinator/);
  assert.doesNotMatch(injection, /webAudioTransport|windowsMediaBridge/);
});

test('visible connectivity toggle has no seed, cache, route, playback, or DOM-adapter call path', () => {
  assert.doesNotMatch(bridge, /prepareOfflineSeed|studifyDownloadCacheSeed|importDownloadCache/);
  assert.doesNotMatch(bridge, /__studifyBackendClient|__studifyOfflineShell|__studifyPlaylistScrollCapture/);
  assert.doesNotMatch(bridge, /playbackCoordinator|nativePlaylistRowsAdapter|routingState/);
  assert.match(bridge, /__studifyModeStore\.set\(normalized\)/);
});
