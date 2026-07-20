import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw.replace(/^\uFEFF/, ''));
}

function readTextFile(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function hasNamedStep(flowStep) {
  return Boolean(flowStep && typeof flowStep === 'object' && flowStep.name && String(flowStep.name).trim().length > 0);
}

function assertNamedSteps(flowId, actions) {
  for (const step of actions) {
    if (!hasNamedStep(step)) {
      throw new Error(`Flow ${flowId} contains unnamed step: type=${step.type}`);
    }
  }
}

const root = process.cwd();
const suitePath = path.join(root, 'tests', 'platform', 'suites', 'golden-production.json');
const runPlatform = path.join(root, 'tests', 'run-platform.ps1');
const suite = readJsonFile(suitePath);
const requiredFlowIds = new Set((suite.requiredFlowIds || []).map((flowId) => String(flowId)));
const flowMap = new Map(suite.flows.map((flow) => [flow.id, flow]));
const flowFileMap = new Map(
  suite.flows.map((flow) => {
    const flowPath = path.join(root, 'tests', 'platform', 'flows', `${flow.id}.json`);
    return [flow.id, readJsonFile(flowPath)];
  })
);
const runUiGoldenFlows = process.env.STUDIFY_RUN_UI_GOLDEN === '1';

function nextRunDir() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(root, 'tests', 'platform', 'artifacts', 'unit-golden-flows', stamp);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

test('Golden required flow coverage', () => {
  for (const expectedFlowId of requiredFlowIds.values()) {
    if (!flowMap.has(expectedFlowId)) {
      assert.fail(`Missing required flow in suite: ${expectedFlowId}`);
    }
  }

  for (const expectedFlowId of requiredFlowIds.values()) {
    const flow = flowFileMap.get(expectedFlowId);
    assert.ok(Array.isArray(flow.actions), `Flow ${expectedFlowId} has no actions array`);
    assert.ok(flow.actions.length > 0, `Flow ${expectedFlowId} has no actions`);
    assertNamedSteps(expectedFlowId, flow.actions);
    assert.ok(flow.metadata?.component, `Flow ${expectedFlowId} should declare a high-level component`);
  }
});

(runUiGoldenFlows ? test : test.skip)('Golden flow execution', (suiteTest) => {
  for (const flowId of requiredFlowIds.values()) {
    const flow = flowMap.get(flowId);
    const expectedSuccess = Object.prototype.hasOwnProperty.call(flow, 'expectedSuccess') ? Boolean(flow.expectedSuccess) : true;
    suiteTest.test(`flow:${flowId}`, () => {
      const runId = `${flowId}-${Date.now()}`;
      const flowArtifacts = path.join(nextRunDir(), runId);
      fs.mkdirSync(flowArtifacts, { recursive: true });

      const args = [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        runPlatform,
        '-Flow',
        flowId,
        '-Profile',
        'default',
        '-ArtifactsDir',
        flowArtifacts,
      ];

      if (flow.online === true) {
        args.push('-Online');
        if (flow.studifyHelper !== false) {
          args.push('-StudifyHelper', '-StudifyInitialMode', flow.studifyInitialMode || 'online');
        }
      }
      else {
        args.push('-OfflineMode');
      }

      const result = spawnSync('powershell', args, {
        encoding: 'utf8',
        stdio: 'pipe',
      });
      const actualSuccess = result.status === 0;

      const summaryPath = path.join(flowArtifacts, 'flow-summary.json');
      assert.ok(fs.existsSync(summaryPath), `Missing flow-summary for ${flowId}`);

      const summary = readJsonFile(summaryPath);
      const failedSteps = (summary.steps || []).filter((step) => step.status !== 'ok');
      const hasFlowHooks = fs.existsSync(path.join(flowArtifacts, 'hooks.jsonl'));
      const hasAnyHooks = hasFlowHooks && readTextFile(path.join(flowArtifacts, 'hooks.jsonl')).trim().length > 0;
      const visualFiles = fs.readdirSync(flowArtifacts);
      const screenshots = visualFiles.filter((file) => file.startsWith('screenshot-') && file.endsWith('.png'));
      const snapshots = visualFiles.filter((file) => file.startsWith('snapshot-') && file.endsWith('.json'));
      const autoArtifacts = visualFiles.includes('flow-start-screenshot.png')
        && visualFiles.includes('flow-start-snapshot.json')
        && visualFiles.includes('flow-end-screenshot.png')
        && visualFiles.includes('flow-end-snapshot.json');

      if (expectedSuccess) {
        if (!actualSuccess) {
          const stderr = result.stderr?.trim();
          throw new Error(`Flow runner failed for ${flowId}: exit ${result.status} ${stderr}`);
        }
        assert.equal(summary.status, 'passed', `Flow ${flowId} reported failure`);
        assert.equal(failedSteps.length, 0, `Flow ${flowId} had failed steps`);
        assert.equal(hasAnyHooks, true, `Flow ${flowId} should emit hook logs`);
        assert.equal(autoArtifacts, true, `Flow ${flowId} should emit startup/end visual artifacts`);
        assert.ok(screenshots.length > 0 || snapshots.length > 0, `Flow ${flowId} should capture visual artifacts`);
      }
      else {
        if (actualSuccess) {
          throw new Error(`Flow ${flowId} is marked expectedSuccess=false, but runner exited successfully.`);
        }
        assert.equal(summary.status, 'failed', `Flow ${flowId} should report failed status`);
        assert.ok(failedSteps.length > 0 || summary.steps?.length > 0, `Flow ${flowId} should emit failed step details`);
      }
    });
  }
});
