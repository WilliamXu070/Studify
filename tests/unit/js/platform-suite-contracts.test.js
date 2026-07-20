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

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

test('production suites use the online Studify helper launch path', () => {
  for (const suiteName of ['smoke-online', 'smoke-offline', 'golden-production']) {
    const definition = suite(suiteName);
    assert.ok(definition.flows.length > 0, `${suiteName} should contain flows`);

    for (const entry of definition.flows) {
      assert.equal(entry.online, true, `${suiteName}:${entry.id} should launch online`);
      assert.equal(entry.studifyHelper, true, `${suiteName}:${entry.id} should enable StudifyHelper`);
      assert.equal(entry.studifyInitialMode, 'online', `${suiteName}:${entry.id} should start Studify in online mode`);
      assert.equal(hasOwn(entry, 'expectedSuccess'), true, `${suiteName}:${entry.id} should declare expectedSuccess explicitly`);
      assert.equal(entry.expectedSuccess, true, `${suiteName}:${entry.id} should be required to pass`);
    }
  }
});

test('production flows avoid personal playlist names', () => {
  const forbidden = /Kale wll def like/i;
  const production = suite('golden-production');
  for (const entry of production.flows) {
    const source = fs.readFileSync(path.join(flowsDir, `${entry.id}.json`), 'utf8');
    assert.equal(forbidden.test(source), false, `${entry.id} should use canonical fixture playlists`);
  }
});

test('all suite entries point at parseable flow files with named steps', () => {
  for (const file of fs.readdirSync(suitesDir).filter((name) => name.endsWith('.json'))) {
    const definition = readJson(path.join(suitesDir, file));
    const required = new Set((definition.requiredFlowIds || []).map(String));
    const ids = new Set((definition.flows || []).map((entry) => String(entry.id)));
    for (const requiredId of required) {
      assert.equal(ids.has(requiredId), true, `${file} is missing required flow ${requiredId}`);
    }

    for (const entry of definition.flows || []) {
      const parsed = flow(entry.id);
      assert.ok(Array.isArray(parsed.actions), `${entry.id} should have actions`);
      parsed.actions.forEach((step, index) => {
        assert.ok(String(step.name || '').trim(), `${entry.id} step ${index + 1} should have a name`);
      });
    }
  }
});

test('production acceptance retains native readiness, repeat, volume, and online release coverage', () => {
  const offlineSmoke = flow('studify-smoke-offline-playlist-ready').actions;
  assert.ok(offlineSmoke.some((step) => step.assert === 'studifyNativeOfflineSurfacesReady'));

  const playback = flow('studify-offline-playback-next-previous-ui').actions;
  assert.ok(playback.some((step) => step.action === 'studifySetOfflineVolume'));
  assert.ok(playback.some((step) => step.action === 'studifyCycleOfflineRepeat'));
  assert.ok(playback.some((step) => step.assert === 'studifyOfflineRepeatMode' && step.mode === 'one'));

  const onlineReturn = flow('studify-online-return-native-bottom-player-release').actions;
  assert.ok(onlineReturn.some((step) => step.type === 'realClick' && step.playlistAlias === 'secondaryCachedPlaylist'));
});
