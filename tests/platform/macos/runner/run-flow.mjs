#!/usr/bin/env node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  ArtifactWriter,
  buildEvidenceReport,
  buildSpecializedEvidenceReports,
  classifyRunStatus,
  createRunId,
  evaluateStrictEvidenceCompleteness,
  exitCodeForStatus
} from "./artifacts.mjs";
import { createActionRegistry, executeActionStep } from "./actions.mjs";
import { createAssertionRegistry, executeAssertionStep } from "./assertions.mjs";
import {
  InfrastructureError,
  attachToSpotify
} from "./cdp-session.mjs";
import { realClick } from "./input.mjs";
import {
  getRuntimeReadiness,
  installSemanticRuntime,
  snapshotSemanticState,
  waitForSemanticState
} from "./semantic-runtime.mjs";

const RUNNER_ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(RUNNER_ROOT, "../../../..");
const PLATFORM_ROOT = path.join(REPO_ROOT, "tests/platform");
const MACOS_ROOT = path.join(PLATFORM_ROOT, "macos");

export function parseArgs(argv) {
  const options = {
    flow: "macos-runner-readiness",
    port: 9223,
    profile: "default",
    artifactsDir: "",
    runId: "",
    expectedFingerprint: "",
    mediaRoot: path.join(os.homedir(), "Desktop/Spotify")
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) throw new Error(`${token} requires a value`);
      index += 1;
      return argv[index];
    };
    if (token === "--flow") options.flow = next();
    else if (token === "--port") options.port = Number(next());
    else if (token === "--profile") options.profile = next();
    else if (token === "--artifacts-dir") options.artifactsDir = path.resolve(next());
    else if (token === "--run-id") options.runId = next();
    else if (token === "--expected-fingerprint") options.expectedFingerprint = next();
    else if (token === "--media-root") options.mediaRoot = path.resolve(next());
    else throw new Error(`Unsupported argument: ${token}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error("Invalid CDP port");
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(options.profile)) throw new Error("Invalid profile");
  return options;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function command(commandName, args, fallback = "") {
  try {
    return execFileSync(commandName, args, {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  }
  catch {
    return fallback;
  }
}

function resolveFlow(flowOption) {
  const direct = path.resolve(flowOption);
  const candidate = fs.existsSync(direct)
    ? direct
    : path.join(MACOS_ROOT, "flows", `${flowOption.replace(/\.json$/i, "")}.json`);
  if (!fs.existsSync(candidate)) throw new Error(`macOS flow not found: ${flowOption}`);
  const flow = readJson(candidate);
  if (!flow || typeof flow.id !== "string" || !Array.isArray(flow.actions)) {
    throw new Error(`Invalid macOS flow: ${candidate}`);
  }
  return { flow, flowPath: candidate };
}

function loadExpectedFingerprint(options) {
  if (options.expectedFingerprint) return options.expectedFingerprint;
  const readinessPath = path.join(
    os.homedir(),
    "Library/Application Support/Studify/SpotXLab",
    options.profile,
    "readiness.json"
  );
  if (!fs.existsSync(readinessPath)) {
    throw new InfrastructureError("The launcher readiness report is missing", {
      readinessPath
    });
  }
  const readiness = readJson(readinessPath);
  const fingerprint = String(readiness.expectedFingerprint || readiness.helperFingerprint || "");
  if (!fingerprint) {
    throw new InfrastructureError("The launcher readiness report has no helper fingerprint", {
      readinessPath
    });
  }
  return fingerprint;
}

function librarySummary(options) {
  const cacheRoot = path.join(
    REPO_ROOT,
    "labs/spotx-lab/state",
    options.profile,
    "studify-download-cache"
  );
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  if (!fs.existsSync(cachePath)) {
    return {
      schemaVersion: null,
      playlistCount: 0,
      trackCount: 0,
      playableFileCount: 0,
      missingPlayableFileCount: 0,
      mediaRoot: options.mediaRoot
    };
  }
  const cache = readJson(cachePath);
  const songs = Object.values(cache.songs || {});
  const audio = songs.filter((song) => song && song.music && song.music.status === "audio");
  const playable = audio.filter((song) =>
    song.music.local && fs.existsSync(path.join(options.mediaRoot, song.music.local))
  );
  return {
    schemaVersion: cache.schemaVersion,
    playlistCount: Object.keys(cache.playlists || {}).length,
    trackCount: songs.length,
    playableFileCount: playable.length,
    missingPlayableFileCount: audio.length - playable.length,
    mediaRoot: options.mediaRoot
  };
}

function environmentSummary() {
  const lockPath = path.join(REPO_ROOT, "scripts/macos/spotx-bash.lock.json");
  const lock = fs.existsSync(lockPath) ? readJson(lockPath) : {};
  return {
    macos: command("sw_vers", ["-productVersion"], os.release()),
    spotify: command(
      "defaults",
      ["read", "/Applications/Spotify.app/Contents/Info", "CFBundleShortVersionString"]
    ),
    node: process.version,
    spicetify: command("spicetify", ["--version"]),
    spotxCommit: String(lock.commit || "")
  };
}

function gitSummary() {
  const status = command("git", ["status", "--short"]);
  return {
    branch: command("git", ["branch", "--show-current"]),
    commit: command("git", ["rev-parse", "HEAD"]),
    dirty: Boolean(status),
    changes: status ? status.split(/\r?\n/).filter(Boolean) : []
  };
}

function stepRecord(step, index) {
  return {
    index: index + 1,
    name: String(step.name || step.assert || step.action || step.type || `step-${index + 1}`),
    kind: step.assert ? "assertion" : "action",
    required: step.required !== false,
    status: "not-run",
    startedAt: null,
    finishedAt: null,
    durationMs: null,
    evidence: "",
    result: null
  };
}

function errorResult(error) {
  return {
    name: String(error && error.name || "Error"),
    message: String(error && error.message || error),
    details: error && error.details || undefined
  };
}

async function normalizeOnline(context, label) {
  const state = await snapshotSemanticState(context.session);
  if (state.studifyMode === "online" && state.navigatorOnline === true) {
    return { success: true, action: label, changed: false, state };
  }
  if (state.studifyOfflineSignalPhysicalOnline === false) {
    throw new InfrastructureError("Physical network is offline; online normalization is unavailable", {
      state
    });
  }
  const input = await realClick(context.session, {
    selector: "[data-studify-mode-toggle]",
    strictTarget: true
  });
  const recovered = await waitForSemanticState(
    context.session,
    (next) => next.studifyMode === "online" &&
      next.navigatorOnline === true &&
      next.studifyOfflineSignalActive === false,
    { timeoutMs: 20_000, intervalMs: 100 }
  );
  return { success: true, action: label, changed: true, input, state: recovered };
}

export async function executeFlowSteps(context, flow, summary) {
  const records = flow.actions.map(stepRecord);
  summary.steps.push(...records);
  for (let index = 0; index < flow.actions.length; index += 1) {
    const step = flow.actions[index];
    const record = records[index];
    record.startedAt = new Date().toISOString();
    const started = Date.now();
    try {
      if (step.assert) {
        const result = await executeAssertionStep(context.assertions, step);
        record.result = result;
        record.status = result.pass
          ? "passed"
          : result.infrastructureFailure
            ? "infrastructure-blocked"
            : result.failureStatus === "unverified"
              ? "unverified"
              : "feature-failed";
      }
      else {
        const result = await executeActionStep(context.actions, step);
        record.result = result.result;
        record.evidence = result.evidence || "";
        record.status = result.success
          ? "passed"
          : result.failureStatus || "infrastructure-blocked";
      }
    }
    catch (error) {
      record.status = error instanceof InfrastructureError
        ? "infrastructure-blocked"
        : "infrastructure-blocked";
      record.result = errorResult(error);
    }
    finally {
      record.finishedAt = new Date().toISOString();
      record.durationMs = Date.now() - started;
    }
    if (record.status !== "passed" && record.required) break;
  }
}

export async function executeCleanupSteps(context, flow, summary) {
  const cleanupActions = Array.isArray(flow.cleanupActions)
    ? flow.cleanupActions
    : [];
  const records = cleanupActions.map((step, index) => ({
    ...stepRecord(step, index),
    kind: "cleanup"
  }));
  summary.steps.push(...records);
  for (let index = 0; index < cleanupActions.length; index += 1) {
    const step = cleanupActions[index];
    const record = records[index];
    record.startedAt = new Date().toISOString();
    const started = Date.now();
    try {
      if (!context.actions || !context.assertions) {
        record.status = "infrastructure-blocked";
        record.result = {
          reason: "cleanup-registry-unavailable"
        };
      }
      else if (step.assert) {
        const result = await executeAssertionStep(
          context.assertions,
          step
        );
        record.result = result;
        record.evidence = result.evidence || "";
        record.status = result.pass
          ? "passed"
          : result.infrastructureFailure
            ? "infrastructure-blocked"
            : result.failureStatus === "unverified"
              ? "unverified"
              : "feature-failed";
      }
      else {
        const result = await executeActionStep(context.actions, step);
        record.result = result.result;
        record.evidence = result.evidence || "";
        record.status = result.success
          ? "passed"
          : result.failureStatus || "infrastructure-blocked";
      }
    }
    catch (error) {
      record.status = "infrastructure-blocked";
      record.result = errorResult(error);
    }
    finally {
      record.finishedAt = new Date().toISOString();
      record.durationMs = Date.now() - started;
    }
  }
  return records;
}

function addLifecycleStep(summary, name, status, result, startedAt, evidence = "") {
  summary.steps.push({
    index: summary.steps.length + 1,
    name,
    kind: "lifecycle",
    required: true,
    status,
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - new Date(startedAt).getTime(),
    evidence,
    result
  });
}

export function reindexSteps(steps) {
  (Array.isArray(steps) ? steps : []).forEach((step, index) => {
    step.index = index + 1;
  });
  return steps;
}

export async function run(options) {
  const { flow, flowPath } = resolveFlow(options.flow);
  const runId = options.runId || createRunId(flow.id);
  const artifactDirectory = options.artifactsDir ||
    path.join(PLATFORM_ROOT, "artifacts/macos", runId);
  const artifacts = new ArtifactWriter(artifactDirectory);
  const startedAt = new Date().toISOString();
  const summary = {
    schemaVersion: 1,
    flowId: flow.id,
    description: flow.description,
    startedAt,
    finishedAt: null,
    status: "not-run",
    steps: [],
    artifacts: []
  };
  const metadata = {
    schemaVersion: 1,
    runId,
    flowId: flow.id,
    flowPath,
    startedAt,
    artifactDirectory,
    profile: options.profile,
    port: options.port,
    expectedFingerprint: "",
    target: null,
    git: gitSummary(),
    environment: environmentSummary(),
    library: librarySummary(options)
  };
  const context = {
    flow,
    session: null,
    artifacts,
    runtimeReadiness: null,
    actions: null,
    assertions: null,
    baseline: null,
    playbackBaseline: null,
    snapshots: [],
    connectivityReports: [],
    playlistPresentationDiagnostic: null,
    profileAliases: null,
    activeProfilePlaylist: null,
    librarySelectionSnapshots: {},
    librarySelectionExercise: null,
    progressBaseline: null,
    interactionTraceBaseline: null,
    interactionTrace: null,
    nativeInteractionBaseline: null,
    lastNativeControlAction: null,
    lastNativeRepeatAction: null,
    repeatTransitions: [],
    naturalEndBaselines: {},
    onlinePlayingPresentationReference: null,
    lastHoveredPreparedTrackIndex: null,
    nativeLocalFilesDiagnostic: null,
    connectAuthorization: null,
    nativeLibraryCatalogs: {},
    onlineRecoveryReport: null,
    lastOriginContext: null
  };

  artifacts.writeJson("run-metadata.json", metadata);

  let setupPassed = false;
  let finalState = null;
  try {
    metadata.expectedFingerprint = loadExpectedFingerprint(options);
    const attachedAt = new Date().toISOString();
    const attached = await attachToSpotify(options.port);
    context.session = attached.session;
    metadata.target = {
      id: String(attached.target.id || ""),
      title: String(attached.target.title || ""),
      url: String(attached.target.url || "")
    };
    context.runtimeReadiness = await getRuntimeReadiness(
      context.session,
      metadata.expectedFingerprint
    );
    if (!context.runtimeReadiness || !context.runtimeReadiness.ok) {
      throw new InfrastructureError("Spotify runtime readiness failed", {
        readiness: context.runtimeReadiness
      });
    }
    const installed = await installSemanticRuntime(context.session, PLATFORM_ROOT);
    addLifecycleStep(summary, "attach and install semantic runtime", "passed", {
      target: metadata.target,
      readiness: context.runtimeReadiness,
      semanticRuntime: installed
    }, attachedAt);

    const setupAt = new Date().toISOString();
    const online = await normalizeOnline(context, "online-first setup");
    addLifecycleStep(summary, "online-first setup", "passed", online, setupAt);
    setupPassed = true;

    artifacts.writeScreenshot("before.png", await context.session.captureScreenshot());
    context.actions = createActionRegistry(context);
    context.assertions = createAssertionRegistry(context);
    artifacts.writeJson("run-metadata.json", metadata);
    await executeFlowSteps(context, flow, summary);
  }
  catch (error) {
    addLifecycleStep(
      summary,
      setupPassed ? "runner infrastructure" : "attach and online setup",
      "infrastructure-blocked",
      errorResult(error),
      new Date().toISOString()
    );
  }
  finally {
    if (context.session) {
      if (!artifacts.written.has("after-action.png")) {
        try {
          artifacts.writeScreenshot(
            "after-action.png",
            await context.session.captureScreenshot()
          );
        }
        catch {}
      }
      await executeCleanupSteps(context, flow, summary);
      const cleanupAt = new Date().toISOString();
      try {
        const cleanup = await normalizeOnline(context, "online cleanup");
        finalState = {
          capturedAt: new Date().toISOString(),
          cleanup,
          state: await snapshotSemanticState(context.session)
        };
        addLifecycleStep(summary, "online cleanup", "passed", cleanup, cleanupAt);
      }
      catch (error) {
        finalState = {
          capturedAt: new Date().toISOString(),
          cleanup: { success: false, error: errorResult(error) }
        };
        addLifecycleStep(
          summary,
          "online cleanup",
          "infrastructure-blocked",
          errorResult(error),
          cleanupAt
        );
      }
      await context.session.close();
    }
    else {
      finalState = {
        capturedAt: new Date().toISOString(),
        cleanup: { success: false, reason: "no-cdp-session" }
      };
    }
  }

  if (context.connectivityReports.length) {
    artifacts.writeJson("connectivity-report.json", {
      schemaVersion: 1,
      flowId: flow.id,
      reports: context.connectivityReports
    });
  }
  for (const [name, report] of Object.entries(
    buildSpecializedEvidenceReports(flow.id, summary.steps)
  )) {
    if (
      name === "native-local-files-report.json" &&
      context.nativeLocalFilesDiagnostic
    ) {
      artifacts.mergeJson(name, context.nativeLocalFilesDiagnostic);
    }
    artifacts.mergeJson(name, report);
  }
  artifacts.writeJson("run-metadata.json", metadata);
  artifacts.writeJson("final-state.json", finalState);
  const writeTerminalArtifacts = () => {
    summary.finishedAt = new Date().toISOString();
    reindexSteps(summary.steps);
    summary.status = classifyRunStatus(summary.steps);
    summary.exitCode = exitCodeForStatus(summary.status);
    summary.artifacts = Array.from(new Set([
      ...artifacts.list(),
      "flow-summary.json",
      "REPORT.md"
    ])).sort();
    artifacts.writeJson("flow-summary.json", summary);
    artifacts.writeText(
      "REPORT.md",
      buildEvidenceReport(
        metadata,
        summary,
        finalState,
        context.connectivityReports
      )
    );
  };
  writeTerminalArtifacts();
  const evidenceCompleteness = evaluateStrictEvidenceCompleteness(
    flow,
    summary.status,
    artifacts.list()
  );
  if (evidenceCompleteness.applies) {
    const gateAt = new Date().toISOString();
    addLifecycleStep(
      summary,
      "strict evidence completeness",
      evidenceCompleteness.pass ? "passed" : "infrastructure-blocked",
      evidenceCompleteness,
      gateAt
    );
    writeTerminalArtifacts();
  }
  process.stdout.write(`${JSON.stringify({
    flowId: flow.id,
    status: summary.status,
    artifactDirectory,
    exitCode: exitCodeForStatus(summary.status)
  }, null, 2)}\n`);
  return { summary, metadata, artifactDirectory };
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
    const result = await run(options);
    process.exitCode = exitCodeForStatus(result.summary.status);
  }
  catch (error) {
    process.stderr.write(`[studify-macos-runner] ${error && error.stack || error}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
