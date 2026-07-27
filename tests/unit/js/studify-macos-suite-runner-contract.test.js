const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const root = process.cwd();
const runnerPath = path.resolve(
  root,
  "tests/platform/macos/runner/run-suite.mjs"
);
const moduleUrl = pathToFileURL(runnerPath).href;

function temporarySuite(data) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "studify-macos-suite-contract-")
  );
  const suitePath = path.join(directory, "suite.json");
  fs.writeFileSync(suitePath, `${JSON.stringify(data, null, 2)}\n`);
  return { directory, suitePath };
}

function options(suitePath, artifactsDir, overrides = {}) {
  return {
    suite: suitePath,
    port: 9444,
    profile: "suite-profile",
    artifactsDir,
    runId: "suite-contract",
    expectedFingerprint: "fingerprint-contract",
    mediaRoot: path.join(artifactsDir, "media"),
    allowUnvalidated: false,
    ...overrides
  };
}

test("macOS suite runner parses inherited runner options and explicit golden override", async () => {
  const { parseArgs } = await import(moduleUrl);
  const parsed = parseArgs([
    "--suite", "golden",
    "--port", "9333",
    "--profile", "default",
    "--artifacts-dir", "./suite-artifacts",
    "--run-id", "fixed-suite-id",
    "--expected-fingerprint", "expected-fingerprint",
    "--media-root", "./media",
    "--allow-unvalidated"
  ]);

  assert.equal(parsed.suite, "golden");
  assert.equal(parsed.port, 9333);
  assert.equal(parsed.profile, "default");
  assert.equal(parsed.runId, "fixed-suite-id");
  assert.equal(parsed.expectedFingerprint, "expected-fingerprint");
  assert.equal(parsed.allowUnvalidated, true);
  assert.equal(parsed.artifactsDir, path.resolve("./suite-artifacts"));
  assert.equal(parsed.mediaRoot, path.resolve("./media"));
  assert.throws(() => parseArgs(["--port", "0"]), /Invalid CDP port/);
  assert.throws(() => parseArgs(["--profile", "../default"]), /Invalid profile/);
  assert.throws(() => parseArgs(["--unknown"]), /Unsupported argument/);
});

test("macOS suite runner resolves registered manifests and rejects unsafe identities", async () => {
  const { resolveSuite } = await import(moduleUrl);
  const smoke = resolveSuite("smoke");
  assert.equal(smoke.suite.id, "macos-smoke");
  assert.deepEqual(smoke.suite.flows, [
    "macos-runner-readiness",
    "macos-native-offline-home"
  ]);

  const regressions = resolveSuite("regressions");
  assert.equal(regressions.suite.id, "macos-regressions");
  assert.deepEqual(regressions.suite.flows, [
    "macos-runner-readiness",
    "macos-native-offline-home",
    "macos-native-offline-library-selection",
    "macos-native-offline-playlist-downloads",
    "macos-native-local-files-row",
    "macos-native-local-files-controls",
    "macos-native-local-files-post-next-row-selection",
    "macos-native-local-files-skip-latency",
    "macos-native-local-files-repeat-modes",
    "macos-native-local-files-playing-presentation",
    "macos-native-local-files-origin-context",
    "macos-connect-owner-isolation",
    "macos-online-recovery"
  ]);

  const unsafe = temporarySuite({
    id: "unsafe-suite",
    flows: ["../flow"]
  });
  assert.throws(() => resolveSuite(unsafe.suitePath), /Invalid suite flow id/);

  const duplicate = temporarySuite({
    id: "duplicate-suite",
    flows: ["one", "one"]
  });
  assert.throws(() => resolveSuite(duplicate.suitePath), /duplicate flow ids/);
});

test("unvalidated macOS golden is unverified and never starts a child flow", async () => {
  const { runSuite } = await import(moduleUrl);
  const fixture = temporarySuite({
    id: "macos-golden-contract",
    validated: false,
    flows: ["phase-two", "phase-three"]
  });
  const artifactsDir = path.join(fixture.directory, "artifacts");
  let calls = 0;

  const result = await runSuite(
    options(fixture.suitePath, artifactsDir),
    {
      executeFlow: async () => {
        calls += 1;
        return { reportedStatus: "passed", processExitCode: 0 };
      }
    }
  );
  const written = JSON.parse(fs.readFileSync(
    path.join(artifactsDir, "suite-summary.json"),
    "utf8"
  ));

  assert.equal(calls, 0);
  assert.equal(result.summary.status, "unverified");
  assert.equal(result.summary.exitCode, 3);
  assert.equal(result.summary.validation.gate, "blocked-unvalidated-golden");
  assert.deepEqual(
    result.summary.runs.map((run) => run.status),
    ["not-run", "not-run"]
  );
  assert.equal(written.status, "unverified");
});

test("explicit override executes an unvalidated golden sequentially with inherited options", async () => {
  const { runSuite } = await import(moduleUrl);
  const fixture = temporarySuite({
    id: "macos-golden-contract",
    validated: false,
    flows: ["phase-two", "phase-three", "phase-four"]
  });
  const artifactsDir = path.join(fixture.directory, "artifacts");
  const calls = [];
  let active = 0;
  let maximumActive = 0;
  const outcomes = [
    { reportedStatus: "passed", processExitCode: 0 },
    { reportedStatus: "feature-failed", processExitCode: 1 },
    { reportedStatus: "unverified", processExitCode: 3 }
  ];

  const result = await runSuite(
    options(fixture.suitePath, artifactsDir, { allowUnvalidated: true }),
    {
      executeFlow: async (request) => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        calls.push(request);
        await new Promise((resolve) => setImmediate(resolve));
        active -= 1;
        return {
          ...outcomes[request.index],
          summaryPath: path.join(
            request.artifactDirectory,
            "flow-summary.json"
          )
        };
      }
    }
  );

  assert.equal(maximumActive, 1);
  assert.deepEqual(calls.map((call) => call.flowId), [
    "phase-two",
    "phase-three",
    "phase-four"
  ]);
  for (const call of calls) {
    assert.deepEqual(call.args.slice(1, 7), [
      "--flow", call.flowId,
      "--port", "9444",
      "--profile", "suite-profile"
    ]);
    assert.ok(call.args.includes("--artifacts-dir"));
    assert.ok(call.args.includes("--expected-fingerprint"));
    assert.ok(call.args.includes("--media-root"));
    assert.ok(call.artifactDirectory.startsWith(
      path.join(artifactsDir, "flows")
    ));
  }
  assert.equal(result.summary.validation.gate, "passed");
  assert.equal(result.summary.status, "feature-failed");
  assert.deepEqual(
    result.summary.runs.map((run) => run.status),
    ["passed", "feature-failed", "unverified"]
  );
});

test("suite outcome treats missing summaries and exit mismatches as infrastructure blockers", async () => {
  const { normalizeFlowOutcome } = await import(moduleUrl);

  assert.deepEqual(
    normalizeFlowOutcome({ reportedStatus: "", processExitCode: 2 }),
    {
      status: "infrastructure-blocked",
      reportedStatus: "",
      processExitCode: 2,
      reason: "missing-or-invalid-flow-summary"
    }
  );
  assert.deepEqual(
    normalizeFlowOutcome({ reportedStatus: "passed", processExitCode: 1 }),
    {
      status: "infrastructure-blocked",
      reportedStatus: "passed",
      processExitCode: 1,
      reason: "flow-status-exit-code-mismatch"
    }
  );
  assert.deepEqual(
    normalizeFlowOutcome({ reportedStatus: "not-run", processExitCode: 4 }),
    {
      status: "unverified",
      reportedStatus: "not-run",
      processExitCode: 4,
      reason: "flow-not-run"
    }
  );
});

test("suite status and exact nonzero code propagate from child flow summaries", async () => {
  const { runSuite } = await import(moduleUrl);
  const { exitCodeForStatus } = await import(
    pathToFileURL(path.resolve(
      root,
      "tests/platform/macos/runner/artifacts.mjs"
    )).href
  );
  const cases = [
    ["passed", 0],
    ["feature-failed", 1],
    ["infrastructure-blocked", 2],
    ["unverified", 3]
  ];

  for (const [status, expectedExitCode] of cases) {
    const fixture = temporarySuite({
      id: `macos-${status}`,
      validated: true,
      flows: ["only-flow"]
    });
    const result = await runSuite(
      options(fixture.suitePath, path.join(fixture.directory, "artifacts")),
      {
        executeFlow: async () => ({
          reportedStatus: status,
          processExitCode: expectedExitCode,
          summaryPath: "/contract/flow-summary.json"
        })
      }
    );
    assert.equal(result.summary.status, status);
    assert.equal(result.summary.exitCode, expectedExitCode);
    assert.equal(exitCodeForStatus(result.summary.status), expectedExitCode);
  }
});

test("repository golden runs only after its two-pass machine evidence validates", async () => {
  const { runSuite } = await import(moduleUrl);
  const artifactsDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "studify-macos-golden-gate-")
  );
  const calls = [];
  const result = await runSuite({
    suite: "golden",
    port: 9444,
    profile: "contract",
    artifactsDir,
    runId: "repository-golden-contract",
    expectedFingerprint:
      "a19efdf74d2e0d16b3517816ae8c7f0e84fb0ea1ad1a7178d2601b6b899b0fd8",
    mediaRoot: path.join(artifactsDir, "media"),
    allowUnvalidated: false
  }, {
    executeFlow: async (request) => {
      calls.push(request.flowId);
      return {
        reportedStatus: "passed",
        processExitCode: 0,
        summaryPath: path.join(
          request.artifactDirectory,
          "flow-summary.json"
        )
      };
    }
  });

  assert.deepEqual(calls, result.suite.requiredFlowIds);
  assert.equal(result.suite.validated, true);
  assert.equal(result.suite.validationStatus, "passed");
  assert.equal(result.summary.status, "passed");
  assert.equal(result.summary.exitCode, 0);
  assert.equal(
    result.summary.validation.gate,
    "passed-validated-golden-evidence"
  );
  assert.equal(result.summary.validation.evidence.pass, true);
  assert.equal(result.summary.validation.evidence.validatedPasses.length, 12);
  assert.deepEqual(result.summary.validation.evidence.errors, []);
  assert.equal(
    result.summary.validation.evidence.expectedFingerprint,
    "a19efdf74d2e0d16b3517816ae8c7f0e84fb0ea1ad1a7178d2601b6b899b0fd8"
  );
  for (const flowId of result.suite.requiredFlowIds) {
    assert.equal(
      result.summary.validation.evidence.validatedPasses.filter((entry) =>
        entry.flowId === flowId
      ).length,
      result.suite.requiredIndependentPasses
    );
  }
  assert.deepEqual(
    Array.from(new Set(
      result.suite.validationEvidence.passes.map((entry) =>
        entry.artifactDirectory.split("/")[0]
      )
    )).sort(),
    [
      "2026-07-26T21-33-16-882Z-macos-regressions",
      "2026-07-26T21-41-13-390Z-macos-regressions"
    ]
  );
});
