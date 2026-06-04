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
