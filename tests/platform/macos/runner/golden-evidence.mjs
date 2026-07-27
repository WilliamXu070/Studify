import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildSpecializedEvidenceReports,
  classifyRunStatus,
  exitCodeForStatus,
  requiredEvidenceNamesForFlow
} from "./artifacts.mjs";

const RUNNER_ROOT = path.dirname(fileURLToPath(import.meta.url));
const PLATFORM_ROOT = path.resolve(RUNNER_ROOT, "../..");
const DEFAULT_ARTIFACTS_ROOT = path.join(PLATFORM_ROOT, "artifacts/macos");
const DEFAULT_FLOWS_ROOT = path.join(PLATFORM_ROOT, "macos/flows");
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
]);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function sameArray(left, right) {
  return Array.isArray(left) &&
    Array.isArray(right) &&
    left.length === right.length &&
    left.every((value, index) => value === right[index]);
}

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function validFingerprint(value) {
  return /^[a-f0-9]{64}$/.test(String(value || ""));
}

function validRunId(value) {
  return /^[A-Za-z0-9_.-]+$/.test(String(value || ""));
}

function validDate(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function canonicalPath(value) {
  const resolved = path.resolve(String(value || ""));
  return fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
}

function cleanOnlineState(state, expectedFingerprint) {
  return Boolean(
    state &&
    state.studifyMode === "online" &&
    state.navigatorOnline === true &&
    state.studifyOfflineSignalActive === false &&
    state.studifyOfflineSignalPhysicalOnline === true &&
    state.spotifyOfflineMode === false &&
    state.spotxNativeOfflineMode === false &&
    state.helperFingerprint === expectedFingerprint
  );
}

function screenshotNamesForFlow(flow) {
  return (Array.isArray(flow && flow.actions) ? flow.actions : [])
    .filter((step) =>
      (step && step.type === "screenshot") ||
      (step && step.action === "screenshot")
    )
    .map((step) => String(step.file || ""))
    .filter((name) => name.endsWith(".png"));
}

function validatePng(file) {
  const buffer = fs.readFileSync(file);
  return buffer.length >= 24 &&
    buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) &&
    buffer.subarray(12, 16).toString("ascii") === "IHDR" &&
    buffer.readUInt32BE(16) > 0 &&
    buffer.readUInt32BE(20) > 0;
}

function lifecycleStep(summary, name) {
  const matches = (Array.isArray(summary && summary.steps) ? summary.steps : [])
    .filter((step) => step && step.name === name);
  return matches.length === 1 ? matches[0] : null;
}

function hasPassingSuiteExitProof(artifactDirectory, flowId, artifactsRoot) {
  const suiteSummaryPath = path.resolve(
    artifactDirectory,
    "..",
    "..",
    "suite-summary.json"
  );
  const realArtifactsRoot = fs.realpathSync(artifactsRoot);
  if (
    !isWithin(realArtifactsRoot, suiteSummaryPath) ||
    !fs.existsSync(suiteSummaryPath)
  ) {
    return false;
  }
  try {
    if (!isWithin(realArtifactsRoot, fs.realpathSync(suiteSummaryPath))) {
      return false;
    }
    const suiteSummary = readJson(suiteSummaryPath);
    const matches = (Array.isArray(suiteSummary.runs) ? suiteSummary.runs : [])
      .filter((run) => {
        if (!run || run.flowId !== flowId) return false;
        if (
          run.status !== "passed" ||
          run.reportedStatus !== "passed" ||
          run.processExitCode !== exitCodeForStatus("passed")
        ) {
          return false;
        }
        if (typeof run.artifactDirectory !== "string") return false;
        const resolved = canonicalPath(run.artifactDirectory);
        return resolved === artifactDirectory &&
          canonicalPath(run.summaryPath) ===
            path.join(artifactDirectory, "flow-summary.json");
      });
    return matches.length === 1;
  }
  catch {
    return false;
  }
}

function validateFlowSteps(flow, summary, addError, artifactDirectory) {
  const steps = Array.isArray(summary && summary.steps) ? summary.steps : [];
  let cursor = -1;
  for (const expected of flow.actions) {
    const index = steps.findIndex((step, stepIndex) =>
      stepIndex > cursor && step && step.name === expected.name
    );
    if (index < 0) {
      addError("missing-flow-step", {
        flowId: flow.id,
        artifactDirectory,
        step: String(expected.name || "")
      });
      continue;
    }
    cursor = index;
    const observed = steps[index];
    if (expected.required !== false && observed.status !== "passed") {
      addError("required-flow-step-not-passed", {
        flowId: flow.id,
        artifactDirectory,
        step: String(expected.name || ""),
        observedStatus: String(observed.status || "")
      });
    }
  }
}

function resolveEvidenceDirectory(artifactsRoot, value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const candidate = path.isAbsolute(value)
    ? path.resolve(value)
    : path.resolve(artifactsRoot, value);
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isDirectory()) return null;
  const realRoot = fs.realpathSync(artifactsRoot);
  const realCandidate = fs.realpathSync(candidate);
  return isWithin(realRoot, realCandidate) ? realCandidate : null;
}

function validateRequiredArtifacts({
  artifactDirectory,
  flow,
  summary,
  addError
}) {
  const generatedReports = Object.keys(
    buildSpecializedEvidenceReports(flow.id, summary.steps)
  );
  const requiredNames = Array.from(new Set([
    ...requiredEvidenceNamesForFlow(flow),
    ...screenshotNamesForFlow(flow),
    ...generatedReports,
    "REPORT.md"
  ])).sort();
  const declared = new Set(
    Array.isArray(summary.artifacts) ? summary.artifacts.map(String) : []
  );

  for (const name of requiredNames) {
    if (!declared.has(name)) {
      addError("required-artifact-not-declared", {
        flowId: flow.id,
        artifactDirectory,
        artifact: name
      });
    }
  }

  const artifactNames = new Set([...declared, ...requiredNames]);
  for (const name of artifactNames) {
    if (!name || path.basename(name) !== name) {
      addError("unsafe-artifact-name", {
        flowId: flow.id,
        artifactDirectory,
        artifact: name
      });
      continue;
    }
    const file = path.join(artifactDirectory, name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || fs.statSync(file).size === 0) {
      addError("required-artifact-missing", {
        flowId: flow.id,
        artifactDirectory,
        artifact: name
      });
      continue;
    }
    if (!isWithin(artifactDirectory, fs.realpathSync(file))) {
      addError("artifact-outside-evidence-directory", {
        flowId: flow.id,
        artifactDirectory,
        artifact: name
      });
      continue;
    }
    if (name.endsWith(".png") && !validatePng(file)) {
      addError("invalid-screenshot-artifact", {
        flowId: flow.id,
        artifactDirectory,
        artifact: name
      });
    }
    if (name.endsWith(".json")) {
      try {
        const report = readJson(file);
        if (name.endsWith("report.json") && report.flowId !== flow.id) {
          addError("report-flow-id-mismatch", {
            flowId: flow.id,
            artifactDirectory,
            artifact: name
          });
        }
        if (
          name === "connectivity-report.json" &&
          (!Array.isArray(report.reports) || report.reports.length === 0)
        ) {
          addError("connectivity-report-empty", {
            flowId: flow.id,
            artifactDirectory
          });
        }
      }
      catch {
        addError("invalid-json-artifact", {
          flowId: flow.id,
          artifactDirectory,
          artifact: name
        });
      }
    }
  }

  const reportPath = path.join(artifactDirectory, "REPORT.md");
  if (
    fs.existsSync(reportPath) &&
    !fs.readFileSync(reportPath, "utf8").includes("- Overall status: passed")
  ) {
    addError("human-report-status-mismatch", {
      flowId: flow.id,
      artifactDirectory
    });
  }
  return requiredNames;
}

function validatePassArtifact({
  artifactDirectory,
  expectedFlowId,
  expectedFingerprint,
  flow,
  artifactsRoot,
  addError
}) {
  const metadataPath = path.join(artifactDirectory, "run-metadata.json");
  const summaryPath = path.join(artifactDirectory, "flow-summary.json");
  const finalStatePath = path.join(artifactDirectory, "final-state.json");
  let metadata;
  let summary;
  let finalState;
  try {
    metadata = readJson(metadataPath);
    summary = readJson(summaryPath);
    finalState = readJson(finalStatePath);
  }
  catch {
    addError("core-evidence-unreadable", {
      flowId: expectedFlowId,
      artifactDirectory
    });
    return null;
  }

  if (metadata.flowId !== expectedFlowId || summary.flowId !== expectedFlowId) {
    addError("flow-id-mismatch", {
      flowId: expectedFlowId,
      artifactDirectory,
      metadataFlowId: String(metadata.flowId || ""),
      summaryFlowId: String(summary.flowId || "")
    });
  }
  if (metadata.expectedFingerprint !== expectedFingerprint) {
    addError("fingerprint-mismatch", {
      flowId: expectedFlowId,
      artifactDirectory
    });
  }
  const summaryHasExit = Object.prototype.hasOwnProperty.call(
    summary,
    "exitCode"
  );
  const summaryExitPassed = summary.exitCode === exitCodeForStatus("passed");
  const suiteExitPassed = hasPassingSuiteExitProof(
    artifactDirectory,
    expectedFlowId,
    artifactsRoot
  );
  if (
    summary.status !== "passed" ||
    (
      !summaryExitPassed &&
      (summaryHasExit || !suiteExitPassed)
    )
  ) {
    addError("status-exit-mismatch", {
      flowId: expectedFlowId,
      artifactDirectory,
      status: String(summary.status || ""),
      exitCode: summary.exitCode,
      suiteExitProof: suiteExitPassed
    });
  }
  if (classifyRunStatus(summary.steps) !== "passed") {
    addError("step-status-mismatch", {
      flowId: expectedFlowId,
      artifactDirectory
    });
  }
  if (!validRunId(metadata.runId)) {
    addError("invalid-run-id", {
      flowId: expectedFlowId,
      artifactDirectory
    });
  }
  if (
    !validDate(metadata.startedAt) ||
    !validDate(summary.startedAt) ||
    metadata.startedAt !== summary.startedAt ||
    !validDate(summary.finishedAt) ||
    Date.parse(summary.finishedAt) < Date.parse(summary.startedAt)
  ) {
    addError("invalid-run-timestamps", {
      flowId: expectedFlowId,
      artifactDirectory
    });
  }
  if (canonicalPath(metadata.artifactDirectory) !== artifactDirectory) {
    addError("artifact-directory-mismatch", {
      flowId: expectedFlowId,
      artifactDirectory
    });
  }

  const setup = lifecycleStep(summary, "online-first setup");
  if (
    !setup ||
    setup.status !== "passed" ||
    setup.result && setup.result.success !== true ||
    !cleanOnlineState(setup.result && setup.result.state, expectedFingerprint)
  ) {
    addError("clean-online-setup-missing", {
      flowId: expectedFlowId,
      artifactDirectory
    });
  }
  const cleanup = lifecycleStep(summary, "online cleanup");
  if (
    !cleanup ||
    cleanup.status !== "passed" ||
    cleanup.result && cleanup.result.success !== true ||
    !cleanOnlineState(cleanup.result && cleanup.result.state, expectedFingerprint) ||
    finalState.cleanup && finalState.cleanup.success !== true ||
    !cleanOnlineState(finalState.cleanup && finalState.cleanup.state, expectedFingerprint) ||
    !cleanOnlineState(finalState.state, expectedFingerprint)
  ) {
    addError("clean-online-cleanup-missing", {
      flowId: expectedFlowId,
      artifactDirectory
    });
  }
  const completeness = lifecycleStep(summary, "strict evidence completeness");
  if (
    !completeness ||
    completeness.status !== "passed" ||
    !completeness.result ||
    completeness.result.pass !== true ||
    !Array.isArray(completeness.result.missing) ||
    completeness.result.missing.length !== 0
  ) {
    addError("strict-evidence-step-missing", {
      flowId: expectedFlowId,
      artifactDirectory
    });
  }

  validateFlowSteps(flow, summary, addError, artifactDirectory);
  const requiredArtifacts = validateRequiredArtifacts({
    artifactDirectory,
    flow,
    summary,
    addError
  });
  return {
    flowId: expectedFlowId,
    artifactDirectory,
    runId: String(metadata.runId || ""),
    startedAt: String(metadata.startedAt || ""),
    status: String(summary.status || ""),
    exitCode: summaryExitPassed
      ? summary.exitCode
      : exitCodeForStatus("passed"),
    exitProof: summaryExitPassed ? "flow-summary" : "suite-summary",
    expectedFingerprint,
    requiredArtifacts
  };
}

export function validateGoldenEvidence(suite, options = {}) {
  const artifactsRoot = path.resolve(
    options.artifactsRoot || DEFAULT_ARTIFACTS_ROOT
  );
  const flowsRoot = path.resolve(options.flowsRoot || DEFAULT_FLOWS_ROOT);
  const errors = [];
  const addError = (code, details = {}) => {
    errors.push({ code, ...details });
  };
  const evidence = suite && suite.validationEvidence;
  const requiredFlowIds = Array.isArray(suite && suite.requiredFlowIds)
    ? suite.requiredFlowIds.map(String)
    : [];
  const requiredIndependentPasses = suite &&
    suite.requiredIndependentPasses;

  if (!suite || suite.validated !== true) {
    addError("manifest-not-validated");
  }
  if (suite && suite.validationStatus !== "passed") {
    addError("validation-status-not-passed");
  }
  if (
    requiredFlowIds.length === 0 ||
    new Set(requiredFlowIds).size !== requiredFlowIds.length ||
    !sameArray(requiredFlowIds, suite && suite.flows)
  ) {
    addError("required-flow-ids-mismatch");
  }
  if (
    !Number.isInteger(requiredIndependentPasses) ||
    requiredIndependentPasses < 2
  ) {
    addError("invalid-independent-pass-count");
  }
  if (!evidence || evidence.schemaVersion !== 1 || !Array.isArray(evidence.passes)) {
    addError("validation-evidence-missing");
  }
  const expectedFingerprint = String(evidence && evidence.expectedFingerprint || "");
  if (!validFingerprint(expectedFingerprint)) {
    addError("invalid-expected-fingerprint");
  }
  if (!fs.existsSync(artifactsRoot) || !fs.statSync(artifactsRoot).isDirectory()) {
    addError("golden-artifacts-root-missing", { artifactsRoot });
  }
  if (!fs.existsSync(flowsRoot) || !fs.statSync(flowsRoot).isDirectory()) {
    addError("golden-flows-root-missing", { flowsRoot });
  }

  const flowDefinitions = new Map();
  if (fs.existsSync(flowsRoot)) {
    for (const flowId of requiredFlowIds) {
      try {
        const flow = readJson(path.join(flowsRoot, `${flowId}.json`));
        if (
          flow.id !== flowId ||
          !Array.isArray(flow.actions) ||
          !flow.metadata ||
          flow.metadata.strict !== true
        ) {
          throw new Error("invalid strict flow");
        }
        flowDefinitions.set(flowId, flow);
      }
      catch {
        addError("required-flow-definition-invalid", { flowId });
      }
    }
  }

  const passes = evidence && Array.isArray(evidence.passes)
    ? evidence.passes
    : [];
  for (const flowId of requiredFlowIds) {
    const count = passes.filter((entry) => entry && entry.flowId === flowId).length;
    if (
      Number.isInteger(requiredIndependentPasses) &&
      count < requiredIndependentPasses
    ) {
      addError("missing-required-flow-pass", {
        flowId,
        required: requiredIndependentPasses,
        observed: count
      });
    }
  }

  const seenDirectories = new Set();
  const seenRunIds = new Set();
  const validatedPasses = [];
  for (const entry of passes) {
    const flowId = String(entry && entry.flowId || "");
    if (!requiredFlowIds.includes(flowId)) {
      addError("unexpected-evidence-flow-id", { flowId });
      continue;
    }
    const artifactDirectory = fs.existsSync(artifactsRoot)
      ? resolveEvidenceDirectory(artifactsRoot, entry && entry.artifactDirectory)
      : null;
    if (!artifactDirectory) {
      addError("invalid-evidence-directory", {
        flowId,
        artifactDirectory: String(entry && entry.artifactDirectory || "")
      });
      continue;
    }
    if (seenDirectories.has(artifactDirectory)) {
      addError("duplicate-artifact-directory", { flowId, artifactDirectory });
      continue;
    }
    seenDirectories.add(artifactDirectory);
    const flow = flowDefinitions.get(flowId);
    if (!flow) continue;
    const validated = validatePassArtifact({
      artifactDirectory,
      expectedFlowId: flowId,
      expectedFingerprint,
      flow,
      artifactsRoot,
      addError
    });
    if (!validated) continue;
    if (seenRunIds.has(validated.runId)) {
      addError("duplicate-run-id", {
        flowId,
        artifactDirectory,
        runId: validated.runId
      });
    }
    seenRunIds.add(validated.runId);
    validatedPasses.push(validated);
  }

  return {
    schemaVersion: 1,
    pass: errors.length === 0,
    expectedFingerprint,
    requiredIndependentPasses: Number.isInteger(requiredIndependentPasses)
      ? requiredIndependentPasses
      : null,
    requiredFlowIds,
    validatedPasses,
    errors
  };
}
