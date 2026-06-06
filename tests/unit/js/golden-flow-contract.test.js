import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

const root = process.cwd();
const suite = readJson(path.join(root, 'tests', 'platform', 'suites', 'golden-flows.json'));
const flowRoot = path.join(root, 'tests', 'platform', 'flows');
const registry = readJson(path.join(root, 'tests', 'platform', 'core', 'spotify-component-registry.json'));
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
      assert.equal(Boolean(step.selector || step.selectorKey || step.selectors), false, `${flowId} should not hard-code selectors`);
    }
  }
});

test('semantic component registry includes required component slots for Studify/OFFLINE integration probes', () => {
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
      assert.ok(slot.fallback.length > 0, `${componentName}.${slotName} must include at least one fallback selector`);
    }
  }
});

test('offline registry slots include known probe-backed UI attributes', () => {
  const playlistSlot = registry.components?.Playlist || {};
  const trackRowSlot = registry.components?.TrackRow || {};
  assert.ok((playlistSlot.headerTitle?.studify || []).includes('[data-studify-playlist-title=\'true\']'), 'Playlist.headerTitle should map to offline title probe hook');
  assert.ok((playlistSlot.headerSummary?.studify || []).includes('[data-studify-playlist-summary=\'true\']'), 'Playlist.headerSummary should map to offline summary probe hook');
  assert.ok((playlistSlot.headerCover?.studify || []).includes('.studify-playlist-cover img'), 'Playlist.headerCover should map to offline cover probe hook');
  assert.ok((trackRowSlot.title?.studify || []).includes('[data-studify-track-row=\'true\'] .studify-row-title'), 'TrackRow.title should map to offline title field');
  assert.ok((trackRowSlot.artists?.studify || []).includes('[data-studify-track-row=\'true\'] .studify-row-artists'), 'TrackRow.artists should map to offline artists field');
  assert.ok((trackRowSlot.album?.studify || []).includes('[data-studify-track-row=\'true\'] .studify-row-album'), 'TrackRow.album should map to offline album field');
  assert.ok((trackRowSlot.dateAdded?.studify || []).includes('[data-studify-track-row=\'true\'] .studify-row-date'), 'TrackRow.dateAdded should map to offline date field');
  assert.ok((trackRowSlot.duration?.studify || []).includes('[data-studify-track-row=\'true\'] .studify-row-duration'), 'TrackRow.duration should map to offline duration field');
  assert.ok((trackRowSlot.downloadIcon?.studify || []).includes('[data-studify-offline-download-icon=\'true\']'), 'TrackRow.downloadIcon should map to offline downloaded marker');

  const librarySlot = registry.components?.Library || {};
  assert.ok((librarySlot.playlistItemDownloadState?.studify || []).includes('[data-studify-offline-playlist=\'true\'][data-studify-playlist-key]'), 'Library.playlistItemDownloadState should map to offline playlist marker');
  assert.ok((librarySlot.playlistItemKey?.studify || []).includes('[data-studify-playlist-key]'), 'Library.playlistItemKey should map to offline key marker');
});

test('suite entries map to flow files', () => {
  const suiteFlowIds = new Set(suite.flows.map((flow) => flow.id));
  for (const requiredId of suite.requiredFlowIds) {
    assert.equal(suiteFlowIds.has(requiredId), true, `Missing suite entry for ${requiredId}`);
    assert.equal(fs.existsSync(path.join(flowRoot, `${requiredId}.json`)), true, `Missing flow file for ${requiredId}`);
  }
});

test('authored platform flows do not hard-code UI selectors', () => {
  const flowFiles = fs.readdirSync(flowRoot).filter((file) => file.endsWith('.json'));
  for (const file of flowFiles) {
    const flow = readJson(path.join(flowRoot, file));
    for (const step of flow.actions || []) {
      assert.equal(Boolean(step.selector || step.selectorKey || step.selectors), false, `${file} should use semantic actions instead of selector fields`);
      const serialized = JSON.stringify(step);
      assert.equal(/data-testid|data-spotx-lab|data-studify-testid|aria-label|role=/.test(serialized), false, `${file} should not embed UI selectors in step content`);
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

      const firstCustomTierHasValues = slot.studify.length > 0 || slot.spotx.length > 0;
      if (firstCustomTierHasValues) {
        const firstSpotify = slot.spotify[0] || '';
        assert.match(firstSpotify, /data-testid|role=|aria-label|href|main|footer|body|nav|#Desktop_LeftSidebar_Id/, `${componentName}.${slotName} first selector should reference Spotify/native UI surface`);
      }
    }
  }
});
