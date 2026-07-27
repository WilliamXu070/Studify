const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const root = process.cwd();
const moduleUrl = (relativePath) =>
  pathToFileURL(path.resolve(root, relativePath)).href;
const read = (relativePath) =>
  fs.readFileSync(path.resolve(root, relativePath), "utf8");

const strictFlowIds = [
  "macos-native-offline-library-selection",
  "macos-native-local-files-row",
  "macos-native-local-files-post-next-row-selection",
  "macos-native-local-files-skip-latency",
  "macos-native-local-files-controls",
  "macos-native-local-files-repeat-modes",
  "macos-native-local-files-playing-presentation",
  "macos-native-local-files-origin-context",
  "macos-connect-owner-isolation",
  "macos-online-recovery"
];

test("Mac Phase 3-7 runner registers every strict action, assertion, and cleanup", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const { createAssertionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const context = {
    session: {},
    artifacts: {},
    runtimeReadiness: { ok: true },
    connectivityReports: [],
    snapshots: [],
    flow: { metadata: {} }
  };
  const actions = createActionRegistry(context);
  const assertions = createAssertionRegistry(context);

  for (const flowId of strictFlowIds) {
    const flow = JSON.parse(read(
      `tests/platform/macos/flows/${flowId}.json`
    ));
    const steps = [
      ...flow.actions,
      ...(flow.cleanupActions || [])
    ];
    for (const step of steps) {
      if (step.assert) {
        assert.ok(assertions.has(step.assert), `${flowId}:${step.assert}`);
      }
      else {
        const identity = step.type === "screenshot"
          ? "screenshot"
          : step.action || step.type;
        assert.ok(actions.has(identity), `${flowId}:${identity}`);
      }
    }
  }
});

test("prepared row actions preserve an immediate machine-readable playback failure reason", () => {
  const source = read("tests/platform/macos/runner/actions.mjs");
  assert.match(source, /observePreparedPlaybackOutcome/);
  assert.match(source, /lastActivationFailureReason/);
  assert.match(source, /lastTransportAction === "failed"/);
  assert.match(source, /playbackOutcome/);
});

test("post-Next reliability preserves settled Next and proves the immediate real-pointer race", async () => {
  const { evaluateMacPostNextRowSelection } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const settledCheckpoint = {
    success: true,
    startInput: "cdp-coordinate-pointer-double-click",
    sourceReadyWithoutInput: false,
    nextInput: "cdp-coordinate-pointer",
    resetInput: "cdp-coordinate-pointer-double-click",
    playbackIdRotated: true,
    sessionPreserved: true,
    sessionRotated: false,
    sessionTransition: "preserved",
    ownerSessionSettledAfterNext: true,
    ownerSessionSettledAfterReset: true,
    exactLocalFilesContext: true,
    activePlayingRowsAfterReset: 1,
    failureReason: "",
    nextLatencyMs: 65
  };
  const record = {
    success: true,
    startInput: "cdp-coordinate-pointer-double-click",
    sourceReadyWithoutInput: false,
    nextInput: "cdp-coordinate-pointer",
    targetInput: "cdp-coordinate-pointer-double-click",
    nextInputStartedMonotonicMs: 100,
    nextInputCompletedMonotonicMs: 104,
    targetInputStartedMonotonicMs: 104,
    targetInputCompletedMonotonicMs: 122,
    configuredTargetDelayMs: 0,
    targetDispatchStartDelayMs: 0,
    targetDispatchDelayMs: 18,
    intermediateTrackRequired: false,
    nextInputPrecededTargetInput: true,
    finalTargetExact: true,
    ownerSessionSettledAfterTarget: true,
    exactLocalFilesContext: true,
    activePlayingRows: 1,
    failureReason: "",
    targetLatencyMs: 82
  };
  const trace = {
    kind: "post-next-row-selection",
    profile: "macos-native-post-next-row-v1",
    immediateTargetDelayMs: 0,
    settledCheckpoint,
    successCount: 2,
    records: [record, { ...record }]
  };
  const step = {
    interactionProfile: "macos-native-post-next-row-v1",
    expectedCycles: 2,
    expectedSuccesses: 2,
    expectedImmediateTargetDelayMs: 0,
    maximumTargetDispatchDelayMs: 150
  };
  const offline = {
    studifyMode: "offline",
    navigatorOnline: false,
    studifyOfflineSignalActive: true
  };

  assert.equal(
    evaluateMacPostNextRowSelection(trace, step, offline).pass,
    true
  );
  assert.equal(
    evaluateMacPostNextRowSelection({
      ...trace,
      records: [
        {
          ...record,
          startInput: "",
          sourceReadyWithoutInput: true
        },
        { ...record }
      ]
    }, step, offline).pass,
    true
  );
  assert.equal(
    evaluateMacPostNextRowSelection(trace, step, {
      ...offline,
      studifyMode: "online",
      navigatorOnline: true,
      studifyOfflineSignalActive: false
    }).pass,
    false
  );
  assert.equal(
    evaluateMacPostNextRowSelection({
      ...trace,
      settledCheckpoint: {
        ...settledCheckpoint,
        sessionPreserved: false,
        sessionRotated: true,
        sessionTransition: "rotated"
      }
    }, step, offline).pass,
    true
  );
  assert.equal(
    evaluateMacPostNextRowSelection({
      ...trace,
      settledCheckpoint: {
        ...settledCheckpoint,
        sessionPreserved: false,
        sessionRotated: false,
        sessionTransition: "unobserved"
      }
    }, step, offline).pass,
    false
  );
  assert.equal(
    evaluateMacPostNextRowSelection({
      ...trace,
      records: [
        record,
        { ...record, ownerSessionSettledAfterTarget: false }
      ]
    }, step, offline).pass,
    false
  );
  for (const brokenRecord of [
    {
      ...record,
      nextInputPrecededTargetInput: false,
      targetInputStartedMonotonicMs: 103
    },
    { ...record, targetDispatchDelayMs: 151 },
    { ...record, intermediateTrackRequired: true },
    { ...record, finalTargetExact: false }
  ]) {
    assert.equal(
      evaluateMacPostNextRowSelection({
        ...trace,
        records: [record, brokenRecord]
      }, step, offline).pass,
      false
    );
  }
});

test("post-Next live flow starts from the prepared non-active schema row", () => {
  const flow = JSON.parse(read(
    "tests/platform/macos/flows/macos-native-local-files-post-next-row-selection.json"
  ));
  const start = flow.actions.find((step) =>
    step.action === "activatePreparedNativeLocalRowWithRealPointer"
  );
  const profile = flow.actions.find((step) =>
    step.action ===
      "nextThenActivatePreparedNativeLocalRowWithRealPointer"
  );

  assert.equal(
    Object.prototype.hasOwnProperty.call(start, "trackIndex"),
    false
  );
  for (const key of [
    "sourceTrackIndex",
    "nextExpectedTrackIndex",
    "targetTrackIndex"
  ]) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(profile, key),
      false
    );
  }
  assert.equal(profile.immediateTargetDelayMs, 0);
  const verdict = flow.actions.find((step) =>
    step.assert === "macosNativePostNextRowSelectionReliable"
  );
  assert.equal(verdict.expectedImmediateTargetDelayMs, 0);
  assert.equal(verdict.maximumTargetDispatchDelayMs, 150);
});

test("strict Mac row readiness accepts Spotify Play or Pause on independent reruns", () => {
  const source = read("tests/platform/macos/runner/assertions.mjs");
  assert.match(
    source,
    /registry\.set\(\s*"studifyNativeOfflineDownloadedRowsVisible"[\s\S]*evaluateMacDownloadedPlaylistRowsVisible/
  );
  assert.match(source, /\/\^\(\?:play\|pause\)\$\//);
});

test("skip profile separates responsive transitions from stale-token or render storms", async () => {
  const {
    evaluateMacSkipEventBurst,
    evaluateMacSkipLatencyTrace
  } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const records = [
    {
      control: "next",
      success: true,
      latencyMs: 60,
      input: "cdp-coordinate-pointer"
    },
    {
      control: "previous",
      success: true,
      latencyMs: 75,
      input: "cdp-coordinate-pointer"
    }
  ];
  const trace = {
    kind: "skip-latency",
    profile: "macos-native-offline-skip-v1",
    records,
    summary: {
      p50Ms: 60,
      p95Ms: 75,
      maxMs: 75,
      staleSessionRejectionDelta: 0,
      ignoredRemoteEventDelta: 0,
      playbackIdRebindDelta: 2,
      completedRenderDelta: 4,
      maxRenderDurationMs: 8,
      maxEventLoopLagMs: 12,
      longTaskCount: 0
    }
  };
  const step = {
    timingProfile: "macos-native-offline-skip-v1",
    expectedCycles: 1,
    requiredSamplesPerControl: 1
  };
  const offline = {
    studifyMode: "offline",
    navigatorOnline: false,
    studifyOfflineSignalActive: true
  };

  assert.equal(
    evaluateMacSkipLatencyTrace(trace, step, offline).pass,
    true
  );
  assert.equal(
    evaluateMacSkipEventBurst(trace, step, offline).pass,
    true
  );
  assert.equal(
    evaluateMacSkipEventBurst({
      ...trace,
      summary: {
        ...trace.summary,
        staleSessionRejectionDelta: 1
      }
    }, step, offline).pass,
    false
  );
  assert.equal(
    evaluateMacSkipEventBurst({
      ...trace,
      summary: {
        ...trace.summary,
        longTaskCount: 1
      }
    }, step, offline).pass,
    false
  );

  const actionsSource = read(
    "tests/platform/macos/runner/actions.mjs"
  );
  const skipSource = actionsSource.slice(
    actionsSource.indexOf(
      "export async function runSkipLatencyProfile"
    ),
    actionsSource.indexOf(
      "export async function",
      actionsSource.indexOf(
        "export async function runSkipLatencyProfile"
      ) + 1
    )
  );
  assert.match(
    skipSource,
    /const plannedSourceIndex[\s\S]*sourceObserved[\s\S]*realDoubleClickPreparedTrackAtIndex[\s\S]*for \(let cycle/
  );
  assert.doesNotMatch(
    skipSource,
    /for \(let cycle[\s\S]*realDoubleClickPreparedTrackAtIndex/
  );
  assert.match(skipSource, /macPlaybackSessionSettled\(sample\)/);
});

test("skip trace separates player readiness from row presentation readiness", () => {
  const source = read("tests/platform/macos/runner/actions.mjs");
  assert.match(source, /const playerObserved = await waitForMacPlayback/);
  assert.match(source, /const playerReady = Boolean/);
  assert.match(source, /const presentationReady = Boolean/);
  for (const field of [
    "playerLatencyMs",
    "presentationLatencyMs",
    "activeEqualizers",
    "activeSelectedRows",
    "playerPresentationSequence",
    "playerPresentationRetryCount"
  ]) {
    assert.match(source, new RegExp(`\\b${field}\\b`));
  }
});

test("Mac exact pause and resume contracts enforce every transport counter", async () => {
  const { evaluateMacPreparedNativeLocalTransport } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const track = {
    sourceUri: "spotify:track:1234567890123456789012",
    localUri: "spotify:local:artist:album:title:180",
    isReal: true
  };
  const baseline = {
    route: "/playlist/test",
    playRequestCount: 4,
    pauseRequestCount: 2,
    resumeRequestCount: 1,
    duplicateSuppressionCount: 0
  };
  const state = {
    studifyMode: "offline",
    navigatorOnline: false,
    studifyOfflineSignalActive: true,
    studifyLocalFilesPlayerIsPlaying: false,
    studifyLocalFilesActiveSourceTrackUri: track.sourceUri,
    studifyLocalFilesActiveLocalUri: track.localUri,
    studifyLocalFilesPlayerItemUri: track.localUri,
    studifyLocalFilesContextUri: "spotify:internal:local-files",
    currentRoute: baseline.route,
    studifyLocalFilesQueueSourceUris: [track.sourceUri],
    studifyLocalFilesPlayRequestCount: 5,
    studifyLocalFilesPauseRequestCount: 3,
    studifyLocalFilesResumeRequestCount: 1,
    studifyLocalFilesDuplicateSuppressionCount: 0,
    studifyNativeLocalPlayingRowCount: 0,
    studifyNativeLocalPausedRowCount: 1,
    studifyNativeLocalActiveRowControlState: "play",
    studifyNativeLocalActiveAccentRowCount: 1,
    studifyLocalFilesLastActivationFailureReason: "",
    studifyRemoteUrlBlockedByPolicy: true,
    studifyOwnedReplacementSurfaceCount: 0,
    studifyOwnedHtmlAudioCount: 0
  };
  const bundle = {
    state,
    plan: {
      selectedTrackIndex: 0,
      tracks: [track]
    },
    baseline
  };
  const step = {
    expectedPlayDelta: 1,
    expectedPauseDelta: 1,
    expectedResumeDelta: 0
  };

  assert.equal(
    evaluateMacPreparedNativeLocalTransport(
      bundle,
      step,
      { playing: false }
    ).pass,
    true
  );
  assert.equal(
    evaluateMacPreparedNativeLocalTransport({
      ...bundle,
      state: {
        ...state,
        studifyLocalFilesPauseRequestCount: 4
      }
    }, step, { playing: false }).pass,
    false
  );
});

test("required cleanup actions execute even after a required feature step has failed", async () => {
  const { executeCleanupSteps } = await import(
    moduleUrl("tests/platform/macos/runner/run-flow.mjs")
  );
  const calls = [];
  const context = {
    actions: new Map([
      ["firstCleanup", async () => {
        calls.push("first");
        return {
          success: false,
          failureStatus: "feature-failed",
          result: { reason: "first-cleanup-failed" }
        };
      }],
      ["secondCleanup", async () => {
        calls.push("second");
        return {
          success: true,
          result: { changed: true }
        };
      }]
    ]),
    assertions: new Map()
  };
  const flow = {
    cleanupActions: [
      {
        name: "first cleanup",
        action: "firstCleanup",
        required: true
      },
      {
        name: "second cleanup",
        action: "secondCleanup",
        required: true
      }
    ]
  };
  const summary = {
    steps: [{
      name: "failed reproduction",
      required: true,
      status: "feature-failed"
    }]
  };

  const records = await executeCleanupSteps(context, flow, summary);

  assert.deepEqual(calls, ["first", "second"]);
  assert.deepEqual(
    records.map((record) => record.status),
    ["feature-failed", "passed"]
  );
  assert.equal(summary.steps.at(-1).kind, "cleanup");
});

test("machine-readable Mac artifacts redact ownership identities and runner authorization", async () => {
  const {
    buildSpecializedEvidenceReports,
    sanitizeArtifact
  } = await import(
    moduleUrl("tests/platform/macos/runner/artifacts.mjs")
  );
  const sanitized = sanitizeArtifact({
    playbackId: "playback-raw",
    sessionId: "session-raw",
    localDeviceId: "device-raw",
    nonce: "nonce-raw",
    authorization: { runnerGenerated: true },
    sourceTrackUri: "spotify:track:1234567890123456789012"
  });

  assert.equal(sanitized.playbackId, "[redacted]");
  assert.equal(sanitized.sessionId, "[redacted]");
  assert.equal(sanitized.localDeviceId, "[redacted]");
  assert.equal(sanitized.nonce, "[redacted]");
  assert.equal(sanitized.authorization, "[redacted]");
  assert.equal(
    sanitized.sourceTrackUri,
    "spotify:track:1234567890123456789012"
  );

  const reports = buildSpecializedEvidenceReports("macos-test", [
    {
      name: "skip profile",
      status: "passed",
      result: {
        assertion: "macosNativeSkipLatencyProfileSatisfied",
        observed: { p95Ms: 80 }
      }
    },
    {
      name: "origin",
      status: "passed",
      result: {
        assertion: "macosNativePlaylistOriginContextExact",
        observed: { contextDescription: "Test" }
      }
    },
    {
      name: "recovery",
      status: "passed",
      result: {
        assertion: "macosOnlineTrafficRestored",
        observed: { navigatorOnline: true }
      }
    }
  ]);
  assert.ok(reports["performance-report.json"]);
  assert.ok(reports["presentation-report.json"]);
  assert.ok(reports["recovery-report.json"]);
});

test("skip diagnostics install an event-loop and Chromium long-task probe", () => {
  const source = read("tests/platform/macos/runner/actions.mjs");

  assert.match(source, /__studifyMacInteractionLagProbe/);
  assert.match(source, /PerformanceObserver/);
  assert.match(source, /entryTypes:\s*\["longtask"\]/);
  assert.match(source, /maxEventLoopLagMs/);
  assert.match(source, /longTaskCount/);
});

test("real pointer targeting scrolls hidden Spotify rows and clicks only their visible intersection", () => {
  const source = read("tests/platform/macos/runner/input.mjs");

  assert.match(source, /scrollIntoView/);
  assert.match(source, /outsideViewport/);
  assert.match(source, /hasVisibleIntersection/);
  assert.match(source, /visibleLeft \+ \(visibleRight - visibleLeft\) \/ 2/);
  assert.doesNotMatch(source, /\.click\s*\(/);
});

test("all Mac coordinate input remains background-safe without activating Spotify", () => {
  const source = read("tests/platform/macos/runner/input.mjs");

  assert.doesNotMatch(source, /Page\.bringToFront|osascript|activate/);
  assert.match(source, /Input\.dispatchMouseEvent/);
});
