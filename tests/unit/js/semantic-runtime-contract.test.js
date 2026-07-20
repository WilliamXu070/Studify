const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = process.cwd();
const semanticRoot = path.join(root, "tests", "platform", "core", "semantic");
const flowRoot = path.join(root, "tests", "platform", "flows");

function retainedVocabulary() {
  const actions = new Set();
  const assertions = new Set();
  for (const name of fs.readdirSync(flowRoot).filter((file) => file.endsWith(".json"))) {
    const flow = JSON.parse(fs.readFileSync(path.join(flowRoot, name), "utf8"));
    for (const step of flow.actions || []) {
      if (step.action) actions.add(step.action);
      if (step.assert) assertions.add(step.assert);
    }
  }
  return { actions, assertions };
}

function loadOwnershipModules() {
  const window = { __studifySemanticModules: {} };
  const context = vm.createContext({ window, globalThis: window });
  for (const name of fs.readdirSync(semanticRoot).filter((file) => file.endsWith(".js")).sort()) {
    vm.runInContext(fs.readFileSync(path.join(semanticRoot, name), "utf8"), context, { filename: name });
  }
  return window.__studifySemanticModules;
}

test("retained flows are fully owned by split semantic modules", () => {
  const vocabulary = retainedVocabulary();
  const modules = loadOwnershipModules();
  const owners = [modules.readiness, modules.navigationMode, modules.playback, modules.downloadCacheSoulseek, modules.diagnostics];
  const actions = new Set(owners.flatMap((owner) => Object.keys(owner.actions || {})));
  const assertions = new Set(owners.flatMap((owner) => Object.keys(owner.assertions || {})));

  for (const action of vocabulary.actions) {
    assert.equal(actions.has(action), true, `retained action ${action} has no semantic module owner`);
  }
  for (const assertion of vocabulary.assertions) {
    assert.equal(assertions.has(assertion), true, `retained assertion ${assertion} has no semantic module owner`);
  }
});

test("semantic entrypoint installs the stable window facade", () => {
  const window = { __studifySemanticModules: {} };
  const context = vm.createContext({ window, globalThis: window });
  for (const name of fs.readdirSync(semanticRoot).filter((file) => file.endsWith(".js")).sort()) {
    vm.runInContext(fs.readFileSync(path.join(semanticRoot, name), "utf8"), context, { filename: name });
  }
  vm.runInContext(fs.readFileSync(path.join(root, "tests", "platform", "core", "semantic-runtime.js"), "utf8"), context);

  assert.equal(window.__studifySemanticRuntime.version, "2.0.0");
  assert.equal(typeof window.__studifySemanticRuntime.probe, "function");
  assert.equal(typeof window.__studifySemanticRuntime.action, "function");
  assert.equal(typeof window.__studifySemanticRuntime.assert, "function");
});

test("semantic runtime detects but never owns legacy replacement surfaces", () => {
  const entrypoint = path.join(root, "tests", "platform", "core", "semantic-runtime.js");
  const moduleFiles = fs.readdirSync(semanticRoot).filter((file) => file.endsWith(".js"));
  const rendererSource = [entrypoint]
    .concat(moduleFiles.filter((file) => file !== "stateProbe.js").map((file) => path.join(semanticRoot, file)))
    .map((file) => fs.readFileSync(file, "utf8"))
    .join("\n");
  const probeSource = fs.readFileSync(path.join(semanticRoot, "stateProbe.js"), "utf8");

  assert.doesNotMatch(rendererSource, /data-studify-seeded-playlist|studifyOfflinePlaylistRowsFallbackRendered|studifyOfflineSeededPlaylistIntegrated/);
  assert.match(probeSource, /legacyReplacementSurfaceVisible/);
  assert.match(probeSource, /data-studify-seeded-playlist/);
});
