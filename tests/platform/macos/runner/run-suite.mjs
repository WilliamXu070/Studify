#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  ArtifactWriter,
  RUN_STATUSES,
  classifyRunStatus,
  createRunId,
  exitCodeForStatus
} from "./artifacts.mjs";
import { validateGoldenEvidence } from "./golden-evidence.mjs";

const RUNNER_ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(RUNNER_ROOT, "../../../..");
const PLATFORM_ROOT = path.join(REPO_ROOT, "tests/platform");
const MACOS_ROOT = path.join(PLATFORM_ROOT, "macos");
const FLOW_RUNNER = path.join(RUNNER_ROOT, "run-flow.mjs");
const SUITE_STATUSES = new Set([
  "passed",
  "feature-failed",
  "infrastructure-blocked",
  "unverified"
]);

export function parseArgs(argv) {
  const options = {
    suite: "smoke",
    port: 9223,
    profile: "default",
    artifactsDir: "",
    runId: "",
    expectedFingerprint: "",
    mediaRoot: "",
    allowUnvalidated: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) throw new Error(`${token} requires a value`);
      index += 1;
      return argv[index];
    };
    if (token === "--suite") options.suite = next();
    else if (token === "--port") options.port = Number(next());
    else if (token === "--profile") options.profile = next();
    else if (token === "--artifacts-dir") options.artifactsDir = path.resolve(next());
    else if (token === "--run-id") options.runId = next();
    else if (token === "--expected-fingerprint") options.expectedFingerprint = next();
    else if (token === "--media-root") options.mediaRoot = path.resolve(next());
    else if (token === "--allow-unvalidated") options.allowUnvalidated = true;
    else throw new Error(`Unsupported argument: ${token}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error("Invalid CDP port");
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(options.profile)) throw new Error("Invalid profile");
  if (options.runId && !/^[A-Za-z0-9_.-]+$/.test(options.runId)) {
    throw new Error("Invalid suite run id");
  }
  return options;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function safeIdentity(value, label) {
  const identity = String(value || "").replace(/\.json$/i, "");
  if (!identity || !/^[A-Za-z0-9_.-]+$/.test(identity)) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return identity;
}

export function resolveSuite(suiteOption) {
  const direct = path.resolve(suiteOption);
  const candidate = fs.existsSync(direct)
    ? direct
    : path.join(MACOS_ROOT, "suites", `${String(suiteOption).replace(/\.json$/i, "")}.json`);
  if (!fs.existsSync(candidate)) throw new Error(`macOS suite not found: ${suiteOption}`);
  const suite = readJson(candidate);
  if (!suite || typeof suite.id !== "string" || !Array.isArray(suite.flows)) {
    throw new Error(`Invalid macOS suite: ${candidate}`);
  }
  safeIdentity(suite.id, "suite id");
  if (suite.flows.length === 0) {
    throw new Error(`macOS suite has no flows: ${candidate}`);
  }
  const flows = suite.flows.map((flow) => safeIdentity(flow, "suite flow id"));
  if (new Set(flows).size !== flows.length) {
    throw new Error(`macOS suite contains duplicate flow ids: ${candidate}`);
  }
  return {
    suite: { ...suite, flows },
    suitePath: candidate
  };
}

export function isGoldenSuite(suite, suitePath = "") {
  const id = String(suite && suite.id || "").toLowerCase();
  const base = path.basename(String(suitePath || "")).toLowerCase();
  return id.includes("golden") || base === "golden.json";
}

export function isUnvalidatedGoldenSuite(suite, suitePath = "") {
  return isGoldenSuite(suite, suitePath) && suite.validated !== true;
}

function childArtifactDirectory(suiteArtifactDirectory, flowId, index) {
  return path.join(
    suiteArtifactDirectory,
    "flows",
    `${String(index + 1).padStart(2, "0")}-${flowId}`
  );
}

export function buildFlowRunnerArgs(options, flowId, artifactDirectory) {
  const args = [
    FLOW_RUNNER,
    "--flow", flowId,
    "--port", String(options.port),
    "--profile", options.profile,
    "--artifacts-dir", artifactDirectory
  ];
  if (options.expectedFingerprint) {
    args.push("--expected-fingerprint", options.expectedFingerprint);
  }
  if (options.mediaRoot) {
    args.push("--media-root", options.mediaRoot);
  }
  return args;
}

function readFlowSummary(artifactDirectory) {
  const summaryPath = path.join(artifactDirectory, "flow-summary.json");
  if (!fs.existsSync(summaryPath)) return { summary: null, summaryPath };
  try {
    return { summary: readJson(summaryPath), summaryPath };
  }
  catch {
    return { summary: null, summaryPath };
  }
}

export function executeFlowProcess({ args, artifactDirectory }) {
  const child = spawnSync(process.execPath, args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 4 * 1024 * 1024
  });
  const { summary, summaryPath } = readFlowSummary(artifactDirectory);
  return {
    reportedStatus: summary && summary.status,
    processExitCode: Number.isInteger(child.status) ? child.status : null,
    signal: child.signal || "",
    processError: child.error
      ? {
          name: String(child.error.name || "Error"),
          message: String(child.error.message || child.error)
        }
      : null,
    summaryPath,
    summaryPresent: Boolean(summary)
  };
}

export function normalizeFlowOutcome(outcome) {
  const reportedStatus = String(outcome && outcome.reportedStatus || "");
  const processExitCode = outcome && Number.isInteger(outcome.processExitCode)
    ? outcome.processExitCode
    : null;
  if (outcome && outcome.processError) {
    return {
      status: "infrastructure-blocked",
      reportedStatus,
      processExitCode,
      reason: "flow-runner-process-error"
    };
  }
  if (!RUN_STATUSES.includes(reportedStatus)) {
    return {
      status: "infrastructure-blocked",
      reportedStatus,
      processExitCode,
      reason: "missing-or-invalid-flow-summary"
    };
  }
  const expectedExitCode = exitCodeForStatus(reportedStatus);
  if (processExitCode !== expectedExitCode) {
    return {
      status: "infrastructure-blocked",
      reportedStatus,
      processExitCode,
      reason: "flow-status-exit-code-mismatch"
    };
  }
  if (reportedStatus === "not-run") {
    return {
      status: "unverified",
      reportedStatus,
      processExitCode,
      reason: "flow-not-run"
    };
  }
  return {
    status: reportedStatus,
    reportedStatus,
    processExitCode,
    reason: ""
  };
}

function suiteStatus(runs) {
  const classified = classifyRunStatus(
    runs.map((run) => ({ required: true, status: run.status }))
  );
  return SUITE_STATUSES.has(classified) ? classified : "unverified";
}

function writeSummary(artifacts, summary) {
  summary.exitCode = exitCodeForStatus(summary.status);
  summary.artifacts = Array.from(new Set([
    ...(summary.artifacts || []),
    "suite-summary.json"
  ])).sort();
  artifacts.writeJson("suite-summary.json", summary);
}

function blockGoldenSuite({
  artifacts,
  artifactDirectory,
  reason,
  summary,
  suite
}) {
  summary.runs = suite.flows.map((flowId, index) => ({
    index: index + 1,
    flowId,
    status: "not-run",
    reportedStatus: "",
    processExitCode: null,
    reason,
    artifactDirectory: childArtifactDirectory(artifactDirectory, flowId, index),
    summaryPath: ""
  }));
  summary.finishedAt = new Date().toISOString();
  summary.status = "unverified";
  writeSummary(artifacts, summary);
}

export async function runSuite(options, dependencies = {}) {
  const { suite, suitePath } = resolveSuite(options.suite);
  const runId = options.runId || createRunId(suite.id);
  const artifactDirectory = options.artifactsDir ||
    path.join(PLATFORM_ROOT, "artifacts/macos", runId);
  const artifacts = new ArtifactWriter(artifactDirectory);
  const executeFlow = dependencies.executeFlow || executeFlowProcess;
  const startedAt = new Date().toISOString();
  const summary = {
    schemaVersion: 1,
    suiteId: suite.id,
    description: String(suite.description || ""),
    suitePath,
    runId,
    profile: options.profile,
    port: options.port,
    startedAt,
    finishedAt: null,
    status: "unverified",
    validation: {
      golden: isGoldenSuite(suite, suitePath),
      manifestValidated: suite.validated === true,
      allowUnvalidated: options.allowUnvalidated === true,
      gate: "passed"
    },
    runs: [],
    artifacts: []
  };

  if (isUnvalidatedGoldenSuite(suite, suitePath) && !options.allowUnvalidated) {
    summary.validation.gate = "blocked-unvalidated-golden";
    blockGoldenSuite({
      artifacts,
      artifactDirectory,
      reason: "unvalidated-golden-manifest",
      summary,
      suite
    });
    return { summary, suite, suitePath, artifactDirectory };
  }

  if (isGoldenSuite(suite, suitePath) && suite.validated === true) {
    const validateEvidence = dependencies.validateGoldenEvidence ||
      validateGoldenEvidence;
    let evidence;
    try {
      evidence = validateEvidence(suite, {
        artifactsRoot: dependencies.goldenArtifactsRoot ||
          path.join(PLATFORM_ROOT, "artifacts/macos"),
        flowsRoot: dependencies.goldenFlowsRoot ||
          path.join(MACOS_ROOT, "flows")
      });
    }
    catch (error) {
      evidence = {
        schemaVersion: 1,
        pass: false,
        validatedPasses: [],
        errors: [{
          code: "golden-evidence-validator-error",
          message: String(error && error.message || error)
        }]
      };
    }
    summary.validation.evidence = evidence;
    if (!evidence || evidence.pass !== true) {
      summary.validation.gate = "blocked-invalid-golden-evidence";
      blockGoldenSuite({
        artifacts,
        artifactDirectory,
        reason: "invalid-golden-validation-evidence",
        summary,
        suite
      });
      return { summary, suite, suitePath, artifactDirectory };
    }
    summary.validation.gate = "passed-validated-golden-evidence";
  }

  for (let index = 0; index < suite.flows.length; index += 1) {
    const flowId = suite.flows[index];
    const flowArtifactDirectory = childArtifactDirectory(
      artifactDirectory,
      flowId,
      index
    );
    const args = buildFlowRunnerArgs(options, flowId, flowArtifactDirectory);
    const flowStartedAt = new Date().toISOString();
    const started = Date.now();
    let outcome;
    try {
      outcome = await executeFlow({
        args,
        artifactDirectory: flowArtifactDirectory,
        flowId,
        index,
        options
      });
    }
    catch (error) {
      outcome = {
        reportedStatus: "",
        processExitCode: null,
        processError: {
          name: String(error && error.name || "Error"),
          message: String(error && error.message || error)
        },
        summaryPath: ""
      };
    }
    const normalized = normalizeFlowOutcome(outcome);
    summary.runs.push({
      index: index + 1,
      flowId,
      status: normalized.status,
      reportedStatus: normalized.reportedStatus,
      processExitCode: normalized.processExitCode,
      reason: normalized.reason,
      artifactDirectory: flowArtifactDirectory,
      summaryPath: String(outcome && outcome.summaryPath || ""),
      startedAt: flowStartedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started
    });
  }

  summary.finishedAt = new Date().toISOString();
  summary.status = suiteStatus(summary.runs);
  writeSummary(artifacts, summary);
  return { summary, suite, suitePath, artifactDirectory };
}

async function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    const result = await runSuite(options);
    const exitCode = result.summary.exitCode;
    process.stdout.write(`${JSON.stringify({
      suiteId: result.summary.suiteId,
      status: result.summary.status,
      artifactDirectory: result.artifactDirectory,
      exitCode
    }, null, 2)}\n`);
    process.exitCode = exitCode;
  }
  catch (error) {
    process.stderr.write(`[studify-macos-suite-runner] ${error && error.stack || error}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
