const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const root = process.cwd();
const moduleUrl = (relativePath) =>
  pathToFileURL(path.resolve(root, relativePath)).href;

const playlistUris = [
  "spotify:playlist:alpha",
  "spotify:playlist:beta"
];

function completeSnapshot(uris = playlistUris) {
  return {
    scope: "all-playlist-identities",
    completeCatalogCaptured: true,
    downloadedSelected: false,
    mountedUris: uris,
    visibleUris: uris
  };
}

function offlineState() {
  return {
    studifyMode: "offline",
    navigatorOnline: false,
    studifyOfflineSignalActive: true,
    studifyLibrarySelectionCurrentFilters: [],
    studifyLibrarySelectionGuardInstalled: true,
    studifyLibrarySelectionMissingAfterOfflineUris: []
  };
}

function contextWithSnapshots(librarySelectionSnapshots) {
  const state = offlineState();
  return {
    session: {
      async evaluate(expression) {
        assert.match(expression, /__studifySemanticRuntime\.probe/);
        return state;
      }
    },
    librarySelectionSnapshots
  };
}

const assertionStep = {
  assert: "studifyNativeLibrarySelectionPreserved",
  beforeLabel: "before-offline",
  afterLabel: "after-offline",
  expectedMissingCount: 0,
  timeoutMs: 1,
  intervalMs: 1,
  required: true
};

test("missing native-library snapshots classify the required assertion as infrastructure-blocked", async () => {
  const {
    createAssertionRegistry
  } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const {
    executeFlowSteps
  } = await import(
    moduleUrl("tests/platform/macos/runner/run-flow.mjs")
  );
  const context = contextWithSnapshots({});
  context.assertions = createAssertionRegistry(context);
  const summary = { steps: [] };

  await executeFlowSteps(context, {
    actions: [assertionStep]
  }, summary);

  assert.equal(summary.steps[0].status, "infrastructure-blocked");
  assert.equal(summary.steps[0].result.infrastructureFailure, true);
  assert.deepEqual(
    summary.steps[0].result.infrastructureMismatches,
    [
      "beforeSnapshotCaptured",
      "afterSnapshotCaptured",
      "beforeIdentitySetCaptured",
      "afterIdentitySetCaptured",
      "fullScope",
      "completeCatalogs",
      "nonEmptyIdentitySet"
    ]
  );
});

test("incomplete native-library catalogs classify the required assertion as infrastructure-blocked", async () => {
  const {
    createAssertionRegistry
  } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const {
    executeFlowSteps
  } = await import(
    moduleUrl("tests/platform/macos/runner/run-flow.mjs")
  );
  const context = contextWithSnapshots({
    "before-offline": completeSnapshot(),
    "after-offline": {
      ...completeSnapshot(),
      completeCatalogCaptured: false
    }
  });
  context.assertions = createAssertionRegistry(context);
  const summary = { steps: [] };

  await executeFlowSteps(context, {
    actions: [assertionStep]
  }, summary);

  assert.equal(summary.steps[0].status, "infrastructure-blocked");
  assert.equal(summary.steps[0].result.infrastructureFailure, true);
  assert.deepEqual(
    summary.steps[0].result.infrastructureMismatches,
    ["completeCatalogs"]
  );
});

test("complete native-library catalog drift remains feature-failed", async () => {
  const {
    createAssertionRegistry
  } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const {
    executeFlowSteps
  } = await import(
    moduleUrl("tests/platform/macos/runner/run-flow.mjs")
  );
  const context = contextWithSnapshots({
    "before-offline": completeSnapshot(),
    "after-offline": completeSnapshot(
      playlistUris.slice(0, -1)
    )
  });
  context.assertions = createAssertionRegistry(context);
  const summary = { steps: [] };

  await executeFlowSteps(context, {
    actions: [assertionStep]
  }, summary);

  assert.equal(summary.steps[0].status, "feature-failed");
  assert.equal(
    summary.steps[0].result.infrastructureFailure,
    false
  );
  assert.deepEqual(
    summary.steps[0].result.infrastructureMismatches,
    []
  );
  assert.ok(
    summary.steps[0].result.mismatches.includes(
      "exactIdentitySet"
    )
  );
});

test("required assertion can explicitly classify unavailable proof as unverified", async () => {
  const {
    executeFlowSteps
  } = await import(
    moduleUrl("tests/platform/macos/runner/run-flow.mjs")
  );
  const context = {
    assertions: new Map([
      [
        "ownerConditionedProof",
        async () => ({
          pass: false,
          failureStatus: "unverified",
          assertion: "ownerConditionedProof",
          expected: "authoritative remote-owner natural-end proof"
        })
      ]
    ])
  };
  const summary = { steps: [] };

  await executeFlowSteps(context, {
    actions: [
      {
        name: "remote proof is unavailable",
        assert: "ownerConditionedProof",
        required: true
      }
    ]
  }, summary);

  assert.equal(summary.steps[0].status, "unverified");
});

test("unverified authoritative cleanup propagates exit code 3", async () => {
  const {
    executeCleanupSteps
  } = await import(
    moduleUrl("tests/platform/macos/runner/run-flow.mjs")
  );
  const {
    classifyRunStatus,
    exitCodeForStatus
  } = await import(
    moduleUrl("tests/platform/macos/runner/artifacts.mjs")
  );
  const context = {
    actions: new Map([
      [
        "restoreRepeatOwnerRepeatState",
        async () => ({
          success: true,
          result: { restoredState: "context" }
        })
      ]
    ]),
    assertions: new Map([
      [
        "spotifyRepeatOwnerRestored",
        async () => ({
          pass: false,
          failureStatus: "unverified",
          assertion: "spotifyRepeatOwnerRestored",
          expected: "authoritative PlayerAPI cleanup proof"
        })
      ]
    ])
  };
  const flow = {
    cleanupActions: [
      {
        name: "visible Repeat cleanup",
        action: "restoreRepeatOwnerRepeatState",
        required: true
      },
      {
        name: "authoritative Repeat cleanup",
        assert: "spotifyRepeatOwnerRestored",
        required: true
      }
    ]
  };
  const summary = {
    steps: [
      {
        name: "required live behavior",
        required: true,
        status: "passed"
      }
    ]
  };

  await executeCleanupSteps(context, flow, summary);

  assert.equal(summary.steps[1].status, "passed");
  assert.equal(summary.steps[2].status, "unverified");
  const status = classifyRunStatus(summary.steps);
  assert.equal(status, "unverified");
  assert.equal(exitCodeForStatus(status), 3);
});
