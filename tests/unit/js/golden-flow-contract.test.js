import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

const root = process.cwd();
const suite = readJson(path.join(root, 'tests', 'platform', 'suites', 'golden-production.json'));
const flowRoot = path.join(root, 'tests', 'platform', 'flows');
const registry = readJson(path.join(root, 'tests', 'platform', 'core', 'spotify-component-registry.json'));
const productionFlowIds = new Set(suite.requiredFlowIds.map(String));
function assertOwnedOrAliasedNativeSelector(step, label) {
  if (!step.selector) return;
  if (step.playlistAlias) {
    assert.equal(step.type, 'realClick', `${label} alias navigation must use native real input`);
    assert.match(String(step.playlistAlias), /^[A-Za-z][A-Za-z0-9]*$/, `${label} must use a canonical fixture alias`);
    return;
  }
  assert.match(String(step.selector), /^\[data-studify-/, `${label} should only target Studify-owned hooks directly`);
}
const requiredRegistrySlots = {
  Home: ['root'],
  Library: ['root', 'playlistItem', 'playlistSectionTitle', 'playlistItemDownloadState', 'playlistItemKey'],
  Playlist: ['root', 'headerTitle', 'headerSummary', 'headerCover', 'trackHeader', 'playButton', 'downloadButton'],
  TrackRow: ['root', 'index', 'title', 'artists', 'album', 'dateAdded', 'duration', 'downloadIcon', 'playButton'],
  PlayerControls: ['root', 'playPause', 'next', 'previous', 'repeat', 'progress', 'volume'],
  NowPlaying: ['root'],
  DownloadState: ['indicator']
};

test('golden flows are high-level component contracts', () => {
  for (const flowId of suite.requiredFlowIds) {
    const flow = readJson(path.join(flowRoot, `${flowId}.json`));
    assert.equal(flow.id, flowId);
    assert.ok(flow.metadata?.component, `${flowId} must declare metadata.component`);
    assert.ok(Array.isArray(flow.actions) && flow.actions.length > 0, `${flowId} must contain actions`);

    const semanticSteps = flow.actions.filter((step) => step.action || step.assert);
    assert.ok(semanticSteps.length > 0, `${flowId} must use semantic action/assert steps`);

    for (const step of flow.actions) {
      assert.ok(step.name, `${flowId} contains an unnamed step`);
      assert.equal(Boolean(step.selectors), false, `${flowId} should not hard-code selector arrays`);
      assertOwnedOrAliasedNativeSelector(step, flowId);
    }
  }
});

test('semantic component registry includes required native Spotify component slots', () => {
  for (const [componentName, requiredSlots] of Object.entries(requiredRegistrySlots)) {
    const component = registry.components?.[componentName];
    assert.ok(component, `registry missing component ${componentName}`);
    for (const slotName of requiredSlots) {
      const slot = component[slotName];
      assert.ok(slot, `registry missing required slot ${componentName}.${slotName}`);
      assert.ok(Array.isArray(slot.spotify), `${componentName}.${slotName} spotify selectors must be an array`);
      assert.ok(Array.isArray(slot.studify), `${componentName}.${slotName} studify selectors must be an array`);
      assert.ok(Array.isArray(slot.spotx), `${componentName}.${slotName} spotx selectors must be an array`);
      assert.ok(Array.isArray(slot.fallback), `${componentName}.${slotName} fallback selectors must be an array`);
      assert.ok(slot.spotify.length > 0, `${componentName}.${slotName} must include at least one spotify selector`);
      assert.deepEqual(slot.spotx, [], `${componentName}.${slotName} must not depend on SpotX-owned UI`);
      assert.deepEqual(slot.fallback, [], `${componentName}.${slotName} must not accept fallback UI`);
    }
  }
});

test('offline registry slots use behavior attributes applied to native Spotify nodes', () => {
  const playlistSlot = registry.components?.Playlist || {};
  const trackRowSlot = registry.components?.TrackRow || {};
  assert.ok((playlistSlot.root?.studify || []).includes('[data-studify-native-playlist=\'true\']'), 'Playlist.root should identify the adapted native host');
  assert.ok((trackRowSlot.root?.studify || []).includes('[data-studify-track-row]'), 'TrackRow.root should identify mapped native rows');
  assert.ok((trackRowSlot.playButton?.studify || []).includes('[data-studify-track-row][data-studify-track-playable=\'true\']'), 'TrackRow.playButton should require a playable mapped native row');
  assert.ok((trackRowSlot.downloadIcon?.studify || []).includes('[data-studify-download-marker]'), 'TrackRow.downloadIcon should use the native-row marker');
});

test('suite entries map to flow files', () => {
  const suiteFlowIds = new Set(suite.flows.map((flow) => flow.id));
  for (const requiredId of suite.requiredFlowIds) {
    assert.equal(suiteFlowIds.has(requiredId), true, `Missing suite entry for ${requiredId}`);
    assert.equal(fs.existsSync(path.join(flowRoot, `${requiredId}.json`)), true, `Missing flow file for ${requiredId}`);
  }
});

test('production platform flows do not hard-code native UI selectors', () => {
  const flowFiles = fs.readdirSync(flowRoot)
    .filter((file) => file.endsWith('.json'))
    .filter((file) => productionFlowIds.has(file.replace(/\.json$/, '')));
  for (const file of flowFiles) {
    const flow = readJson(path.join(flowRoot, file));
    for (const step of flow.actions || []) {
      assert.equal(Boolean(step.selectors), false, `${file} should use semantic actions instead of selector arrays`);
      assertOwnedOrAliasedNativeSelector(step, file);
    }
  }
});

test('raw recordings are kept outside authored flow directory', () => {
  const flowFiles = fs.readdirSync(flowRoot).filter((file) => file.endsWith('.json'));
  assert.deepEqual(flowFiles.filter((file) => file.startsWith('recorded-')), []);
});

test('semantic component registry prefers base Spotify component selectors', () => {
  assert.ok(registry.components, 'registry must define components');

  for (const [componentName, component] of Object.entries(registry.components)) {
    for (const [slotName, slot] of Object.entries(component)) {
      assert.ok(Array.isArray(slot.spotify), `${componentName}.${slotName} must declare spotify selectors`);
      assert.ok(slot.spotify.length > 0, `${componentName}.${slotName} must prefer at least one base Spotify selector`);
      assert.ok(Array.isArray(slot.studify), `${componentName}.${slotName} must declare studify selector tier`);
      assert.ok(Array.isArray(slot.spotx), `${componentName}.${slotName} must declare spotx selector tier`);
      assert.ok(Array.isArray(slot.fallback), `${componentName}.${slotName} must declare fallback selector tier`);
      assert.equal(slot.spotx.length, 0, `${componentName}.${slotName} must not use SpotX UI selectors`);
      assert.equal(slot.fallback.length, 0, `${componentName}.${slotName} must not use fallback selectors`);

      const firstCustomTierHasValues = slot.studify.length > 0 || slot.spotx.length > 0;
      if (firstCustomTierHasValues) {
        const firstSpotify = slot.spotify[0] || '';
        assert.match(firstSpotify, /data-testid|role=|aria-label|href|main|footer|body|nav|#Desktop_LeftSidebar_Id/, `${componentName}.${slotName} first selector should reference Spotify/native UI surface`);
      }
    }
  }
});
