const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const root = process.cwd();
const goldenModuleUrl = pathToFileURL(path.resolve(
  root,
  "tests/platform/macos/runner/golden-evidence.mjs"
)).href;
const suiteModuleUrl = pathToFileURL(path.resolve(
  root,
  "tests/platform/macos/runner/run-suite.mjs"
)).href;
const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function onlineState(fingerprint) {
  return {
    helperFingerprint: fingerprint,
    studifyMode: "online",
    navigatorOnline: true,
    studifyOfflineSignalActive: false,
    studifyOfflineSignalPhysicalOnline: true,
    spotifyOfflineMode: false,
    spotxNativeOfflineMode: false
  };
}

function goldenFixture() {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "studify-macos-golden-evidence-")
  );
  const artifactsRoot = path.join(directory, "artifacts");
  const flowsRoot = path.join(directory, "flows");
  const fingerprint = "a".repeat(64);
  const flowIds = ["phase-two", "phase-three"];
  const evidencePasses = [];
  const artifactDirectories = new Map();

  fs.mkdirSync(artifactsRoot, { recursive: true });
  fs.mkdirSync(flowsRoot, { recursive: true });
  for (const flowId of flowIds) {
    writeJson(path.join(flowsRoot, `${flowId}.json`), {
      id: flowId,
      description: `${flowId} strict contract fixture`,
      metadata: {
        phase: flowId === "phase-two" ? 2 : 3,
        component: "NativeSpotifyConnectivity",
        strict: true
      },
      actions: [
        {
          name: "runtime is ready",
          assert: "runnerReady"
        },
        {
          name: "capture proof screenshot",
          action: "screenshot",
          file: "proof.png"
        }
      ]
    });
  }

  for (let passIndex = 0; passIndex < 2; passIndex += 1) {
    const suiteDirectory = path.join(
      artifactsRoot,
      `independent-pass-${passIndex + 1}`
    );
    const suiteRuns = [];
    for (let flowIndex = 0; flowIndex < flowIds.length; flowIndex += 1) {
      const flowId = flowIds[flowIndex];
      const artifactDirectory = path.join(
        suiteDirectory,
        "flows",
        `${String(flowIndex + 1).padStart(2, "0")}-${flowId}`
      );
      const runId = `${flowId}-pass-${passIndex + 1}`;
      const startedAt = `2026-07-2${passIndex + 1}T12:00:0${flowIndex}.000Z`;
      const finishedAt = `2026-07-2${passIndex + 1}T12:00:1${flowIndex}.000Z`;
      const state = onlineState(fingerprint);
      const requiredArtifacts = [
        "REPORT.md",
        "after-action.png",
        "before.png",
        "connectivity-report.json",
        "final-state.json",
        "flow-summary.json",
        "proof.png",
        "run-metadata.json"
      ];
      const summary = {
        schemaVersion: 1,
        flowId,
        description: `${flowId} strict contract fixture`,
        startedAt,
        finishedAt,
        status: "passed",
        steps: [
          {
            name: "attach and install semantic runtime",
            status: "passed",
            required: true
          },
          {
            name: "online-first setup",
            status: "passed",
            required: true,
            result: {
              success: true,
              action: "online-first setup",
              state
            }
          },
          {
            name: "runtime is ready",
            status: "passed",
            required: true,
            result: {
              assertion: "runnerReady"
            }
          },
          {
            name: "capture proof screenshot",
            status: "passed",
            required: true,
            result: {
              action: "screenshot",
              file: "proof.png"
            }
          },
          {
            name: "online cleanup",
            status: "passed",
            required: true,
            result: {
              success: true,
              action: "online cleanup",
              state
            }
          },
          {
            name: "strict evidence completeness",
            status: "passed",
            required: true,
            result: {
              applies: true,
              pass: true,
              required: requiredArtifacts,
              present: requiredArtifacts,
              missing: []
            }
          }
        ],
        artifacts: requiredArtifacts
      };
      if (passIndex === 1) summary.exitCode = 0;

      fs.mkdirSync(artifactDirectory, { recursive: true });
      writeJson(path.join(artifactDirectory, "run-metadata.json"), {
        schemaVersion: 1,
        runId,
        flowId,
        startedAt,
        artifactDirectory,
        expectedFingerprint: fingerprint
      });
      writeJson(path.join(artifactDirectory, "flow-summary.json"), summary);
      writeJson(path.join(artifactDirectory, "final-state.json"), {
        capturedAt: finishedAt,
        cleanup: {
          success: true,
          state
        },
        state
      });
      writeJson(path.join(artifactDirectory, "connectivity-report.json"), {
        schemaVersion: 1,
        flowId,
        reports: [{
          mode: "offline",
          capturedAt: startedAt
        }]
      });
      fs.writeFileSync(
        path.join(artifactDirectory, "REPORT.md"),
        `# Fixture report\n\n- Overall status: passed\n`
      );
      for (const screenshot of ["before.png", "after-action.png", "proof.png"]) {
        fs.writeFileSync(path.join(artifactDirectory, screenshot), ONE_PIXEL_PNG);
      }

      suiteRuns.push({
        index: flowIndex + 1,
        flowId,
        status: "passed",
        reportedStatus: "passed",
        processExitCode: 0,
        reason: "",
        artifactDirectory,
        summaryPath: path.join(artifactDirectory, "flow-summary.json")
      });
      evidencePasses.push({
        flowId,
        artifactDirectory: path.relative(artifactsRoot, artifactDirectory)
      });
      artifactDirectories.set(`${flowId}:${passIndex}`, artifactDirectory);
    }
    writeJson(path.join(suiteDirectory, "suite-summary.json"), {
      schemaVersion: 1,
      suiteId: `independent-pass-${passIndex + 1}`,
      status: "passed",
      exitCode: 0,
      runs: suiteRuns
    });
  }

  const suite = {
    id: "macos-golden-contract",
    validated: true,
    validationStatus: "passed",
    requiredIndependentPasses: 2,
    requiredFlowIds: flowIds,
    flows: flowIds,
    validationEvidence: {
      schemaVersion: 1,
      expectedFingerprint: fingerprint,
      passes: evidencePasses
    }
  };
  const suitePath = path.join(directory, "golden.json");
  writeJson(suitePath, suite);
  return {
    artifactDirectories,
    artifactsRoot,
    directory,
    fingerprint,
    flowIds,
    flowsRoot,
    suite,
    suitePath
  };
}

function errorCodes(result) {
  return result.errors.map((error) => error.code);
}

test("validated Mac golden requires two distinct clean-Online passes for every flow", async () => {
  const { validateGoldenEvidence } = await import(goldenModuleUrl);
  const fixture = goldenFixture();
  const result = validateGoldenEvidence(fixture.suite, {
    artifactsRoot: fixture.artifactsRoot,
    flowsRoot: fixture.flowsRoot
  });

  assert.equal(result.pass, true, JSON.stringify(result.errors, null, 2));
  assert.deepEqual(result.errors, []);
  assert.equal(result.validatedPasses.length, 4);
  assert.deepEqual(
    result.validatedPasses.map((entry) => entry.flowId).sort(),
    ["phase-three", "phase-three", "phase-two", "phase-two"]
  );
  assert.deepEqual(
    new Set(result.validatedPasses.map((entry) => entry.expectedFingerprint)),
    new Set([fixture.fingerprint])
  );
  assert.ok(result.validatedPasses.some((entry) =>
    entry.exitProof === "suite-summary"
  ));
  assert.ok(result.validatedPasses.some((entry) =>
    entry.exitProof === "flow-summary"
  ));
});

test("validated Mac golden rejects missing, duplicate, or mismatched pass identities", async (t) => {
  const { validateGoldenEvidence } = await import(goldenModuleUrl);

  await t.test("missing second pass", () => {
    const fixture = goldenFixture();
    fixture.suite.validationEvidence.passes.pop();
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("missing-required-flow-pass"));
  });

  await t.test("duplicate artifact directory and run identity", () => {
    const fixture = goldenFixture();
    fixture.suite.validationEvidence.passes[2].artifactDirectory =
      fixture.suite.validationEvidence.passes[0].artifactDirectory;
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("duplicate-artifact-directory"));
  });

  await t.test("duplicate run identity in distinct directories", () => {
    const fixture = goldenFixture();
    const firstMetadata = readJson(path.join(
      fixture.artifactDirectories.get("phase-two:0"),
      "run-metadata.json"
    ));
    const secondMetadataPath = path.join(
      fixture.artifactDirectories.get("phase-two:1"),
      "run-metadata.json"
    );
    const secondMetadata = readJson(secondMetadataPath);
    secondMetadata.runId = firstMetadata.runId;
    writeJson(secondMetadataPath, secondMetadata);
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("duplicate-run-id"));
  });

  await t.test("fingerprint mismatch", () => {
    const fixture = goldenFixture();
    const metadataPath = path.join(
      fixture.artifactDirectories.get("phase-two:0"),
      "run-metadata.json"
    );
    const metadata = readJson(metadataPath);
    metadata.expectedFingerprint = "b".repeat(64);
    writeJson(metadataPath, metadata);
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("fingerprint-mismatch"));
  });

  await t.test("flow id mismatch", () => {
    const fixture = goldenFixture();
    const summaryPath = path.join(
      fixture.artifactDirectories.get("phase-two:0"),
      "flow-summary.json"
    );
    const summary = readJson(summaryPath);
    summary.flowId = "wrong-flow";
    writeJson(summaryPath, summary);
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("flow-id-mismatch"));
  });
});

test("validated Mac golden rejects bad status/exit, Online lifecycle, and evidence completeness", async (t) => {
  const { validateGoldenEvidence } = await import(goldenModuleUrl);

  await t.test("status and exit mismatch", () => {
    const fixture = goldenFixture();
    const summaryPath = path.join(
      fixture.artifactDirectories.get("phase-two:1"),
      "flow-summary.json"
    );
    const summary = readJson(summaryPath);
    summary.status = "feature-failed";
    summary.exitCode = 1;
    writeJson(summaryPath, summary);
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("status-exit-mismatch"));
  });

  await t.test("explicit wrong exit cannot fall back to suite proof", () => {
    const fixture = goldenFixture();
    const summaryPath = path.join(
      fixture.artifactDirectories.get("phase-two:0"),
      "flow-summary.json"
    );
    const summary = readJson(summaryPath);
    summary.exitCode = 1;
    writeJson(summaryPath, summary);
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("status-exit-mismatch"));
  });

  await t.test("not clean Online at setup", () => {
    const fixture = goldenFixture();
    const summaryPath = path.join(
      fixture.artifactDirectories.get("phase-two:1"),
      "flow-summary.json"
    );
    const summary = readJson(summaryPath);
    const setup = summary.steps.find((step) =>
      step.name === "online-first setup"
    );
    setup.result.state.studifyMode = "offline";
    writeJson(summaryPath, summary);
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("clean-online-setup-missing"));
  });

  await t.test("required screenshot missing", () => {
    const fixture = goldenFixture();
    fs.unlinkSync(path.join(
      fixture.artifactDirectories.get("phase-two:1"),
      "proof.png"
    ));
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("required-artifact-missing"));
  });

  await t.test("required report has wrong flow id", () => {
    const fixture = goldenFixture();
    const reportPath = path.join(
      fixture.artifactDirectories.get("phase-two:1"),
      "connectivity-report.json"
    );
    const report = readJson(reportPath);
    report.flowId = "wrong-flow";
    writeJson(reportPath, report);
    const result = validateGoldenEvidence(fixture.suite, {
      artifactsRoot: fixture.artifactsRoot,
      flowsRoot: fixture.flowsRoot
    });
    assert.ok(errorCodes(result).includes("report-flow-id-mismatch"));
  });
});

test("suite runner blocks validated=true before child execution when evidence is absent", async () => {
  const { runSuite } = await import(suiteModuleUrl);
  const fixture = goldenFixture();
  const invalidSuite = {
    ...fixture.suite,
    validationEvidence: undefined
  };
  writeJson(fixture.suitePath, invalidSuite);
  const outputDirectory = path.join(fixture.directory, "suite-output");
  let calls = 0;

  const result = await runSuite({
    suite: fixture.suitePath,
    port: 9444,
    profile: "contract",
    artifactsDir: outputDirectory,
    runId: "golden-invalid",
    expectedFingerprint: fixture.fingerprint,
    mediaRoot: path.join(fixture.directory, "media"),
    allowUnvalidated: true
  }, {
    goldenArtifactsRoot: fixture.artifactsRoot,
    goldenFlowsRoot: fixture.flowsRoot,
    executeFlow: async () => {
      calls += 1;
      return {
        reportedStatus: "passed",
        processExitCode: 0
      };
    }
  });

  assert.equal(calls, 0);
  assert.equal(result.summary.status, "unverified");
  assert.equal(result.summary.exitCode, 3);
  assert.equal(
    result.summary.validation.gate,
    "blocked-invalid-golden-evidence"
  );
  assert.equal(result.summary.validation.evidence.pass, false);
  assert.ok(result.summary.runs.every((run) =>
    run.status === "not-run" &&
    run.reason === "invalid-golden-validation-evidence"
  ));
});

test("suite runner accepts a validated Mac golden only after the evidence gate passes", async () => {
  const { runSuite } = await import(suiteModuleUrl);
  const fixture = goldenFixture();
  const outputDirectory = path.join(fixture.directory, "suite-output");
  const calls = [];

  const result = await runSuite({
    suite: fixture.suitePath,
    port: 9444,
    profile: "contract",
    artifactsDir: outputDirectory,
    runId: "golden-valid",
    expectedFingerprint: fixture.fingerprint,
    mediaRoot: path.join(fixture.directory, "media"),
    allowUnvalidated: false
  }, {
    goldenArtifactsRoot: fixture.artifactsRoot,
    goldenFlowsRoot: fixture.flowsRoot,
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

  assert.deepEqual(
    calls,
    fixture.flowIds,
    JSON.stringify(result.summary.validation.evidence.errors, null, 2)
  );
  assert.equal(result.summary.status, "passed");
  assert.equal(result.summary.exitCode, 0);
  assert.equal(
    result.summary.validation.gate,
    "passed-validated-golden-evidence"
  );
  assert.equal(result.summary.validation.evidence.pass, true);
});
