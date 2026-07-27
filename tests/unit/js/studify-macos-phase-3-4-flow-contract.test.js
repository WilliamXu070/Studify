const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = process.cwd();
const flowRoot = path.resolve(root, "tests/platform/macos/flows");
const flowIds = [
  "macos-native-offline-library-selection",
  "macos-native-local-files-row",
  "macos-native-local-files-post-next-row-selection",
  "macos-native-local-files-skip-latency"
];

function readFlow(flowId) {
  return JSON.parse(fs.readFileSync(
    path.join(flowRoot, `${flowId}.json`),
    "utf8"
  ));
}

function indexOfAction(flow, action, predicate = () => true) {
  return flow.actions.findIndex((step) =>
    step.action === action && predicate(step)
  );
}

function indexOfAssertion(flow, assertion) {
  return flow.actions.findIndex((step) => step.assert === assertion);
}

test("strict Mac Phase 3 and 4 flows declare an online lifecycle and default profile", () => {
  for (const flowId of flowIds) {
    const flow = readFlow(flowId);
    assert.equal(flow.id, flowId);
    assert.equal(flow.metadata.runtimeMode, "online");
    assert.equal(flow.metadata.strict, true);
    assert.equal(flow.metadata.profile, "default");
    assert.ok(flow.metadata.profileRequirements);
    assert.ok(Array.isArray(
      flow.metadata.profileRequirements.requiredPlaylistAliases
    ));
    assert.ok(
      flow.metadata.profileRequirements.requiredPlaylistAliases.length > 0
    );

    const onlineSetup = indexOfAssertion(flow, "spotifyOnlineReady");
    const offlineInput = indexOfAction(
      flow,
      "setStudifyModeWithRealPointer",
      (step) => step.mode === "offline"
    );
    const onlineViewportBaseline = indexOfAction(
      flow,
      "captureSpotifyHomeViewport"
    );
    const offlineProof = indexOfAssertion(
      flow,
      "nativeSpotifyConnectivityOffline"
    );
    const defectAction = indexOfAction(flow, flow.metadata.defectAction);
    const onlineCleanup = indexOfAction(
      flow,
      "setStudifyModeWithRealPointer",
      (step) => step.mode === "online"
    );
    const cleanupProof = flow.actions.findIndex((step, index) =>
      index > onlineCleanup &&
      step.assert === "nativeSpotifyConnectivityOnline"
    );

    assert.ok(onlineSetup >= 0, `${flowId}: online setup`);
    assert.ok(
      onlineViewportBaseline > onlineSetup &&
      onlineViewportBaseline < offlineInput,
      `${flowId}: Online Home evidence before Offline`
    );
    assert.ok(offlineInput > onlineSetup, `${flowId}: Offline pointer input`);
    assert.ok(offlineProof > offlineInput, `${flowId}: Offline proof`);
    assert.ok(defectAction > offlineProof, `${flowId}: Offline before defect`);
    assert.ok(onlineCleanup > defectAction, `${flowId}: Online cleanup`);
    assert.ok(cleanupProof > onlineCleanup, `${flowId}: cleanup proof`);
  }
});

test("strict Mac Phase 3 and 4 flows use only required named semantic steps", () => {
  for (const flowId of flowIds) {
    const flow = readFlow(flowId);
    const source = JSON.stringify(flow);

    for (const [index, step] of flow.actions.entries()) {
      assert.equal(
        Boolean(step.action) !== Boolean(step.assert),
        true,
        `${flowId} step ${index + 1} must name exactly one action or assertion`
      );
      assert.equal(step.required, true, `${flowId} step ${index + 1}`);
      assert.equal("type" in step, false, `${flowId} step ${index + 1}`);
      assert.equal("selector" in step, false, `${flowId} step ${index + 1}`);
      assert.equal("expression" in step, false, `${flowId} step ${index + 1}`);
    }

    assert.doesNotMatch(source, /button\.click|hostAction|windowsMediaSession/i);
  }
});

test("strict Mac Phase 3 and 4 flows capture screenshots and machine-readable reports", () => {
  for (const flowId of flowIds) {
    const flow = readFlow(flowId);
    const screenshots = flow.actions.filter((step) =>
      step.action === "screenshot" && /\.png$/i.test(String(step.file || ""))
    );
    const reports = flow.actions.filter((step) =>
      /^capture.+Report$/.test(String(step.action || "")) &&
      /\.json$/i.test(String(step.file || ""))
    );
    const connectivity = flow.actions.filter((step) =>
      step.action === "captureConnectivityReport"
    );

    assert.ok(
      screenshots.some((step) => step.file === "after-action.png"),
      `${flowId}: after-action screenshot`
    );
    assert.ok(screenshots.length >= 3, `${flowId}: screenshot coverage`);
    assert.ok(reports.length >= 1, `${flowId}: specialized report`);
    assert.ok(connectivity.length >= 2, `${flowId}: Offline and cleanup reports`);
  }
});

test("every Phase 4 library-preservation gate captures both complete identity snapshots", () => {
  for (const flowId of flowIds.filter((id) =>
    id !== "macos-native-offline-library-selection"
  )) {
    const flow = readFlow(flowId);
    const offlineProof = indexOfAssertion(
      flow,
      "nativeSpotifyConnectivityOffline"
    );
    const afterCapture = indexOfAction(
      flow,
      "captureNativeLibrarySelectionState",
      (step) =>
        step.label === "after-offline" &&
        step.scope === "all-playlist-identities"
    );
    const preservation = indexOfAssertion(
      flow,
      "studifyNativeLibrarySelectionPreserved"
    );
    const verdict = flow.actions[preservation];

    assert.ok(
      afterCapture > offlineProof,
      `${flowId}: capture the complete library only after verified Offline`
    );
    assert.ok(
      preservation > afterCapture,
      `${flowId}: compare only after the after-Offline snapshot exists`
    );
    assert.equal(verdict.beforeLabel, "before-offline");
    assert.equal(verdict.afterLabel, "after-offline");
  }
});

test("post-Next and skip-latency defects are exercised only after exact Offline playback", () => {
  const postNext = readFlow(
    "macos-native-local-files-post-next-row-selection"
  );
  const latency = readFlow("macos-native-local-files-skip-latency");

  for (const flow of [postNext, latency]) {
    const offlineProof = indexOfAssertion(
      flow,
      "nativeSpotifyConnectivityOffline"
    );
    const exactPlayback = indexOfAssertion(
      flow,
      "macosPreparedNativeLocalExactPlayback"
    );
    const defectAction = indexOfAction(flow, flow.metadata.defectAction);

    assert.ok(exactPlayback > offlineProof);
    assert.ok(defectAction > exactPlayback);
  }

  const postNextAction = postNext.actions.find((step) =>
    step.action === "nextThenActivatePreparedNativeLocalRowWithRealPointer"
  );
  assert.equal(postNextAction.allowRetry, false);
  assert.equal(postNextAction.cycles, 8);
  assert.equal(postNextAction.immediateTargetDelayMs, 0);
  const postNextVerdict = postNext.actions.find((step) =>
    step.assert === "macosNativePostNextRowSelectionReliable"
  );
  assert.equal(
    postNextVerdict.expectedImmediateTargetDelayMs,
    0
  );
  assert.equal(
    postNextVerdict.maximumTargetDispatchDelayMs,
    150
  );

  const latencyAction = latency.actions.find((step) =>
    step.action === "runNativeLocalSkipLatencyWithRealPointer"
  );
  assert.equal(latencyAction.allowRetry, false);
  assert.equal(latencyAction.cycles, 12);
  assert.deepEqual(latencyAction.controlSequence, ["next", "previous"]);
});
