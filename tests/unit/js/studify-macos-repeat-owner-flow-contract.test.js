const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const root = process.cwd();
const read = (relativePath) =>
  fs.readFileSync(path.join(root, relativePath), "utf8");
const readJson = (relativePath) =>
  JSON.parse(read(relativePath));
const moduleUrl = (relativePath) =>
  pathToFileURL(path.resolve(root, relativePath)).href;

const offlineLocal = readJson(
  "tests/platform/macos/flows/" +
  "macos-native-local-files-repeat-modes.json"
);
const onlineLocal = readJson(
  "tests/platform/macos/flows/" +
  "macos-native-online-local-repeat-one.json"
);
const onlineRemote = readJson(
  "tests/platform/macos/flows/" +
  "macos-native-online-remote-repeat-one.json"
);
const offlineExactEndpoint = readJson(
  "tests/platform/macos/flows/" +
  "macos-native-local-files-repeat-exact-endpoint.json"
);
const onlineExactEndpoint = readJson(
  "tests/platform/macos/flows/" +
  "macos-native-online-local-repeat-one-exact-endpoint.json"
);

function allSteps(flow) {
  return [
    ...(flow.actions || []),
    ...(flow.cleanupActions || [])
  ];
}

function names(flow, field) {
  return allSteps(flow)
    .map((step) => String(step[field] || ""))
    .filter(Boolean);
}

test("existing Repeat flow remains explicitly Offline plus local owner", () => {
  const settle = offlineLocal.actions.find((step) =>
    step.action === "settleMacConnectOwnerOnline"
  );
  assert.equal(settle.requiredOwner, "local");
  assert.ok(offlineLocal.actions.some((step) =>
    step.type === "realClick" &&
    step.selector === "[data-studify-mode-toggle]"
  ));
  assert.ok(names(offlineLocal, "assert").includes(
    "macosNativeRepeatContextNaturallyWrapped"
  ));
  assert.ok(names(offlineLocal, "assert").includes(
    "macosNativeRepeatOneNaturallyRestarted"
  ));
});

test("Online local-owner Repeat case never enters Offline or transfers", () => {
  assert.equal(onlineLocal.metadata.ownerScope, "online-local");
  const precondition = onlineLocal.actions.find((step) =>
    step.assert === "spotifyRepeatOwnerPrecondition"
  );
  assert.equal(precondition.expectedOwner, "local");
  assert.equal(precondition.expectedMode, "online");
  assert.ok(names(onlineLocal, "assert").includes(
    "spotifyOwnerRepeatNaturalEnd"
  ));
  const source = JSON.stringify(onlineLocal);
  assert.doesNotMatch(source, /data-studify-mode-toggle/);
  assert.doesNotMatch(
    source,
    /startRunnerAuthorizedVirtualConnectSession|transferPlayback|pullToLocal/
  );
});

test("remote-owner Repeat case preserves THEANSWER-class ownership", () => {
  assert.equal(onlineRemote.metadata.ownerScope, "online-remote");
  const precondition = onlineRemote.actions.find((step) =>
    step.assert === "spotifyRepeatOwnerPrecondition"
  );
  assert.equal(precondition.expectedOwner, "remote");
  assert.equal(precondition.expectedMode, "online");
  const naturalEnd = onlineRemote.actions.find((step) =>
    step.assert === "spotifyOwnerRepeatNaturalEnd"
  );
  assert.equal(naturalEnd.expectedOwner, "remote");
  assert.equal(naturalEnd.expectedRepeatState, "one");
  assert.ok(names(onlineRemote, "action").includes(
    "realDragSpotifyOwnerProgress"
  ));
  assert.ok(names(onlineRemote, "action").includes(
    "restoreRepeatOwnerRepeatState"
  ));
  const source = JSON.stringify(onlineRemote);
  assert.doesNotMatch(source, /data-studify-mode-toggle/);
  assert.doesNotMatch(
    source,
    /settleMacConnectOwnerOnline|startRunnerAuthorizedVirtualConnectSession|transferPlayback|pullToLocal/
  );
});

test("owner-conditioned suites cannot be mixed into one ownership setup", () => {
  assert.deepEqual(
    readJson(
      "tests/platform/macos/suites/repeat-online-local.json"
    ).flows,
    ["macos-native-online-local-repeat-one"]
  );
  assert.deepEqual(
    readJson(
      "tests/platform/macos/suites/repeat-online-remote.json"
    ).flows,
    ["macos-native-online-remote-repeat-one"]
  );
  const regressions = readJson(
    "tests/platform/macos/suites/regressions.json"
  );
  assert.equal(
    regressions.flows.includes(
      "macos-native-online-local-repeat-one"
    ),
    false
  );
  assert.equal(
    regressions.flows.includes(
      "macos-native-online-remote-repeat-one"
    ),
    false
  );
});

test("exact endpoint flows require a true edge release and endpoint verdict", () => {
  const onlineDrag = onlineExactEndpoint.actions.find((step) =>
    step.action === "realDragSpotifyOwnerProgress"
  );
  const onlineVerdict = onlineExactEndpoint.actions.find((step) =>
    step.assert === "spotifyOwnerRepeatExactEndpoint"
  );
  const offlineDrag = offlineExactEndpoint.actions.find((step) =>
    step.action === "realDragSpotifyNativeProgress" &&
    /Repeat One/.test(step.name)
  );
  const offlineVerdict = offlineExactEndpoint.actions.find((step) =>
    step.assert === "macosNativeRepeatOneExactEndpointRestarted"
  );

  for (const drag of [onlineDrag, offlineDrag]) {
    assert.equal(drag.targetRatio, 1);
    assert.equal(drag.allowHorizontalEdge, true);
    assert.equal(drag.strictTarget, true);
  }
  assert.ok(onlineVerdict);
  assert.ok(offlineVerdict);
  assert.deepEqual(
    readJson(
      "tests/platform/macos/suites/repeat-exact-endpoint-local.json"
    ).flows,
    [
      "macos-native-online-local-repeat-one-exact-endpoint",
      "macos-native-local-files-repeat-exact-endpoint"
    ]
  );
});

test("Online Repeat cleanup requires authoritative baseline restoration", () => {
  for (const [flow, label] of [
    [onlineLocal, "local-owner-online-baseline"],
    [onlineRemote, "remote-owner-baseline"]
  ]) {
    assert.equal(flow.cleanupActions.length, 2);
    const [restore, verify] = flow.cleanupActions;
    assert.equal(restore.action, "restoreRepeatOwnerRepeatState");
    assert.equal(verify.assert, "spotifyRepeatOwnerRestored");
    assert.equal(restore.baselineLabel, label);
    assert.equal(verify.baselineLabel, label);
    assert.equal(verify.expectedOwner, undefined);
    assert.equal(verify.required, true);
    assert.equal(verify.expectedRepeatState, undefined);
    assert.equal(verify.file, "repeat-owner-cleanup.json");
  }
});

test("runner registries expose all owner-conditioned Repeat identities", () => {
  const actions = read(
    "tests/platform/macos/runner/actions.mjs"
  );
  const assertions = read(
    "tests/platform/macos/runner/assertions.mjs"
  );
  for (const identity of [
    "captureRepeatOwnerDiagnostic",
    "markRepeatOwnerNaturalEndBaseline",
    "realDragSpotifyOwnerProgress",
    "restoreRepeatOwnerRepeatState"
  ]) {
    assert.match(
      actions,
      new RegExp(`registry\\.set\\(\"${identity}\"`)
    );
  }
  for (const identity of [
    "spotifyRepeatOwnerPrecondition",
    "spotifyOwnerRepeatStateReached",
    "spotifyOwnerRepeatNaturalEnd",
    "spotifyOwnerRepeatExactEndpoint",
    "spotifyRepeatOwnerRestored"
  ]) {
    assert.match(
      assertions,
      new RegExp(`\"${identity}\"`)
    );
  }
});

test("strict evidence requires machine-readable Repeat-owner report", async () => {
  const {
    requiredEvidenceNamesForFlow
  } = await import(
    moduleUrl("tests/platform/macos/runner/artifacts.mjs")
  );
  for (const flow of [onlineLocal, onlineRemote]) {
    const required = requiredEvidenceNamesForFlow(flow);
    assert.ok(required.includes("repeat-owner-diagnostic.json"));
    assert.ok(required.includes("repeat-owner-cleanup.json"));
    assert.ok(required.includes("connect-report.json"));
    assert.ok(required.includes("connectivity-report.json"));
  }
});
