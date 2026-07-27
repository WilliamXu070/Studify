import fs from "node:fs";
import path from "node:path";

export const RUN_STATUSES = Object.freeze([
  "passed",
  "feature-failed",
  "infrastructure-blocked",
  "unverified",
  "not-run"
]);

const EXIT_CODES = Object.freeze({
  passed: 0,
  "feature-failed": 1,
  "infrastructure-blocked": 2,
  unverified: 3,
  "not-run": 4
});

const STRICT_BASE_EVIDENCE = Object.freeze([
  "run-metadata.json",
  "flow-summary.json",
  "before.png",
  "after-action.png",
  "final-state.json",
  "connectivity-report.json"
]);

const PLAYBACK_EVIDENCE = Object.freeze([
  "native-local-files-report.json",
  "playing.png"
]);

const CONNECT_EVIDENCE = Object.freeze([
  "connect-report.json"
]);

const REPEAT_OWNER_EVIDENCE = Object.freeze([
  "repeat-owner-diagnostic.json",
  "repeat-owner-cleanup.json"
]);

const PLAYBACK_ASSERTIONS = new Set([
  "macosPreparedNativeLocalExactPlayback",
  "macosPreparedNativeLocalHeaderPlaybackPaused",
  "macosPreparedNativeLocalHeaderPlaybackResumed",
  "macosPreparedNativeLocalExactPaused",
  "macosPreparedNativeLocalExactResumed",
  "macosNativeBottomQueueAdvanced",
  "macosNativeBottomQueueReturned",
  "macosNativeShuffleEnabled",
  "macosNativeShuffleQueueRemainsDownloaded",
  "macosNativeShuffleDisabled",
  "macosNativeQueueAtPreparedEnd",
  "macosNativeRepeatDisabled",
  "macosNativeRepeatContextEnabled",
  "macosNativeRepeatContextNaturallyWrapped",
  "macosNativeRepeatOneEnabled",
  "macosNativeRepeatOneNaturallyRestarted",
  "studifyNativeLocalProgressAdvanced",
  "studifyNativeLocalRouteStable"
]);

const CONNECT_ASSERTIONS = new Set([
  "connectOwnershipUnchanged",
  "playbackConnectOwnershipPreserved",
  "studifyConnectSingleOnlineOwner",
  "studifyConnectRemoteOwnerPreservedOffline",
  "studifyConnectRemoteOwnerPlaybackBlocked",
  "spotifyRepeatOwnerPrecondition",
  "spotifyOwnerRepeatStateReached",
  "spotifyOwnerRepeatNaturalEnd",
  "spotifyRepeatOwnerRestored"
]);

const REPEAT_OWNER_ASSERTIONS = new Set([
  "spotifyRepeatOwnerPrecondition",
  "spotifyOwnerRepeatStateReached",
  "spotifyOwnerRepeatNaturalEnd",
  "spotifyRepeatOwnerRestored"
]);

export function exitCodeForStatus(status) {
  return EXIT_CODES[status] ?? EXIT_CODES["infrastructure-blocked"];
}

export function classifyRunStatus(steps) {
  const statuses = (Array.isArray(steps) ? steps : [])
    .filter((step) => step.required !== false)
    .map((step) => step.status);
  if (statuses.includes("feature-failed")) return "feature-failed";
  if (statuses.includes("infrastructure-blocked")) return "infrastructure-blocked";
  if (statuses.includes("unverified")) return "unverified";
  if (statuses.includes("not-run") || statuses.length === 0) return "not-run";
  return statuses.every((status) => status === "passed") ? "passed" : "infrastructure-blocked";
}

export function createRunId(flowId, now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const safeFlow = String(flowId || "macos-flow").replace(/[^A-Za-z0-9_.-]+/g, "-");
  return `${stamp}-${safeFlow}`;
}

function redact(value, key = "") {
  if (
    /token|authorization|password|passwd|cookie|secret|nonce/i.test(key) ||
    /(?:playback|session|device)Id$/i.test(key)
  ) {
    return "[redacted]";
  }
  if (Array.isArray(value)) return value.map((entry) => redact(entry));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [
      childKey,
      redact(childValue, childKey)
    ]));
  }
  if (typeof value === "string" && /\bBearer\s+[A-Za-z0-9._~+/=-]+/i.test(value)) {
    return value.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/ig, "Bearer [redacted]");
  }
  return value;
}

export function sanitizeArtifact(value) {
  return redact(value);
}

function flowActions(flow) {
  return Array.isArray(flow && flow.actions) ? flow.actions : [];
}

function isPlaybackFlow(flow) {
  const component = String(
    flow && flow.metadata && flow.metadata.component || ""
  );
  return component.startsWith("NativeLocalFiles") ||
    flowActions(flow).some((step) =>
      PLAYBACK_ASSERTIONS.has(String(step && step.assert || "")) ||
      /^(?:captureNativeLocalFilesReport|captureNativeLocalFilesDiagnostics)$/
        .test(String(step && step.action || ""))
    );
}

function isConnectFlow(flow) {
  const component = String(
    flow && flow.metadata && flow.metadata.component || ""
  );
  return component === "StudifyConnectOwnership" ||
    flowActions(flow).some((step) =>
      CONNECT_ASSERTIONS.has(String(step && step.assert || ""))
    );
}

function isRepeatOwnerFlow(flow) {
  return flowActions(flow).some((step) =>
    REPEAT_OWNER_ASSERTIONS.has(String(step && step.assert || ""))
  );
}

export function requiredEvidenceNamesForFlow(flow) {
  if (!flow || !flow.metadata || flow.metadata.strict !== true) return [];
  return [
    ...STRICT_BASE_EVIDENCE,
    ...(isPlaybackFlow(flow) ? PLAYBACK_EVIDENCE : []),
    ...(isConnectFlow(flow) ? CONNECT_EVIDENCE : []),
    ...(isRepeatOwnerFlow(flow) ? REPEAT_OWNER_EVIDENCE : [])
  ];
}

export function evaluateStrictEvidenceCompleteness(
  flow,
  runStatus,
  artifactNames
) {
  const required = requiredEvidenceNamesForFlow(flow);
  const applies = runStatus === "passed" && required.length > 0;
  if (!applies) {
    return {
      applies: false,
      pass: true,
      required,
      present: [],
      missing: []
    };
  }
  const available = new Set(
    Array.isArray(artifactNames) ? artifactNames.map(String) : []
  );
  const present = required.filter((name) => available.has(name));
  const missing = required.filter((name) => !available.has(name));
  return {
    applies: true,
    pass: missing.length === 0,
    required,
    present,
    missing
  };
}

export function mergeArtifactReports(existing, incoming) {
  const current = existing && typeof existing === "object" &&
    !Array.isArray(existing)
    ? existing
    : {};
  const next = incoming && typeof incoming === "object" &&
    !Array.isArray(incoming)
    ? incoming
    : {};
  const currentVerdicts = Array.isArray(current.verdicts)
    ? current.verdicts
    : [];
  const nextVerdicts = Array.isArray(next.verdicts)
    ? next.verdicts
    : [];
  const merged = {
    ...current,
    ...next
  };
  if (currentVerdicts.length || nextVerdicts.length) {
    merged.verdicts = [...currentVerdicts, ...nextVerdicts];
  }
  return merged;
}

export function buildSpecializedEvidenceReports(flowId, steps) {
  const records = (Array.isArray(steps) ? steps : [])
    .filter((step) => step && step.result && step.result.assertion)
    .map((step) => ({
      step: String(step.name || ""),
      status: String(step.status || ""),
      verdict: step.result
    }));
  const performanceAssertions = new Set([
    "macosNativePostNextRowSelectionReliable",
    "macosNativeSkipLatencyProfileSatisfied",
    "macosNativeSkipEventBurstBounded",
    "macosNativeControlTransitionResponsive"
  ]);
  const presentationAssertions = new Set([
    "macosOnlineNativePlayingPresentationReferenceReady",
    "macosOfflineNativePlayingPresentationMatchesReference",
    "macosNativePlayingPresentationHoverExact",
    "macosNativePlaylistOriginContextExact"
  ]);
  const recoveryAssertions = new Set([
    "macosOnlineRecoveryStatePreserved",
    "macosOnlineTrafficRestored",
    "studifyNativeLibraryPreserved",
    "studifyNativeLibrarySelectionPreserved",
    "studifyNativeLibraryEntriesRestored"
  ]);
  const playback = records.filter((record) =>
    PLAYBACK_ASSERTIONS.has(record.verdict.assertion)
  );
  const connect = records.filter((record) =>
    CONNECT_ASSERTIONS.has(record.verdict.assertion)
  );
  const performance = records.filter((record) =>
    performanceAssertions.has(record.verdict.assertion)
  );
  const presentation = records.filter((record) =>
    presentationAssertions.has(record.verdict.assertion)
  );
  const recovery = records.filter((record) =>
    recoveryAssertions.has(record.verdict.assertion)
  );
  const reports = {};
  if (playback.length) {
    reports["native-local-files-report.json"] = {
      schemaVersion: 1,
      flowId,
      verdicts: playback
    };
  }
  if (connect.length) {
    reports["connect-report.json"] = {
      schemaVersion: 1,
      flowId,
      verdicts: connect
    };
  }
  if (performance.length) {
    reports["performance-report.json"] = {
      schemaVersion: 1,
      flowId,
      verdicts: performance
    };
  }
  if (presentation.length) {
    reports["presentation-report.json"] = {
      schemaVersion: 1,
      flowId,
      verdicts: presentation
    };
  }
  if (recovery.length) {
    reports["recovery-report.json"] = {
      schemaVersion: 1,
      flowId,
      verdicts: recovery
    };
  }
  return reports;
}

export class ArtifactWriter {
  constructor(directory) {
    this.directory = path.resolve(directory);
    this.written = new Set();
    fs.mkdirSync(this.directory, { recursive: true });
  }

  resolve(name) {
    const safeName = path.basename(String(name));
    if (!safeName || safeName !== String(name)) {
      throw new Error(`Invalid artifact name: ${name}`);
    }
    return path.join(this.directory, safeName);
  }

  writeJson(name, value) {
    const output = this.resolve(name);
    const temporary = `${output}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(sanitizeArtifact(value), null, 2)}\n`);
    fs.renameSync(temporary, output);
    this.written.add(name);
    return output;
  }

  mergeJson(name, value) {
    const output = this.resolve(name);
    let existing = {};
    if (fs.existsSync(output)) {
      existing = JSON.parse(fs.readFileSync(output, "utf8"));
    }
    return this.writeJson(name, mergeArtifactReports(existing, value));
  }

  writeText(name, value) {
    const output = this.resolve(name);
    fs.writeFileSync(output, String(value));
    this.written.add(name);
    return output;
  }

  writeScreenshot(name, buffer) {
    const output = this.resolve(name);
    fs.writeFileSync(output, buffer);
    this.written.add(name);
    return output;
  }

  list() {
    return Array.from(this.written).sort();
  }
}

export function buildEvidenceReport(metadata, summary, finalState = {}, connectivityReports = []) {
  const steps = Array.isArray(summary.steps) ? summary.steps : [];
  const count = (status) => steps.filter((step) => step.status === status).length;
  const assertionPassed = (name) => steps.some((step) =>
    step.result && step.result.assertion === name && step.status === "passed"
  );
  const pointerUsed = steps.some((step) =>
    step.result && step.result.action === "realClick" &&
    step.result.input && step.result.input.input === "cdp-coordinate-pointer" &&
    step.status === "passed"
  );
  const reports = Array.isArray(connectivityReports) ? connectivityReports : [];
  const offline = reports.find((report) => report && report.mode === "offline") || {};
  const online = [...reports].reverse().find((report) => report && report.mode === "online") || {};
  const offlineRequests = offline.requestBlockingChecks || {};
  const localFetch = offlineRequests.localFetch || online.requestBlockingChecks &&
    online.requestBlockingChecks.localFetch || {};
  const finalMode = finalState.state && finalState.state.studifyMode || "";
  const setupOnline = steps.some((step) =>
    step.name === "online-first setup" && step.status === "passed"
  );
  const rows = steps.map((step, index) =>
    `| ${index + 1} | ${String(step.name || step.type || "").replace(/\|/g, "\\|")} | \`${step.status}\` | ${String(step.evidence || "").replace(/\|/g, "\\|")} |`
  ).join("\n");
  return `# Studify macOS test evidence

## Run identity

- Date/time: ${metadata.startedAt}
- Agent: Codex
- Branch: ${metadata.git && metadata.git.branch || ""}
- Commit: ${metadata.git && metadata.git.commit || ""}
- Worktree status: ${metadata.git && metadata.git.dirty ? "dirty" : "clean"}
- Flow or suite: ${metadata.flowId}
- Artifact directory: ${metadata.artifactDirectory}

## Environment

- macOS: ${metadata.environment && metadata.environment.macos || ""}
- Spotify: ${metadata.environment && metadata.environment.spotify || ""}
- Node: ${metadata.environment && metadata.environment.node || ""}
- Spicetify: ${metadata.environment && metadata.environment.spicetify || ""}
- SpotX-Bash commit: ${metadata.environment && metadata.environment.spotxCommit || ""}
- Studify helper fingerprint: ${metadata.expectedFingerprint || ""}
- Profile: ${metadata.profile || ""}
- Schema version: ${metadata.library && metadata.library.schemaVersion || ""}
- Media root identity: ${metadata.library && metadata.library.mediaRoot || ""}
- Playlist/track/playable counts: ${metadata.library ? `${metadata.library.playlistCount}/${metadata.library.trackCount}/${metadata.library.playableFileCount}` : ""}

## Setup

- Initial renderer mode: ${setupOnline ? "online" : "not verified"}
- Physical network state: ${offline.navigatorState && offline.navigatorState.physicalOnline === true ? "online" : "not captured"}
- Local media service health/root: ${localFetch.reachable === true ? `healthy; ${metadata.library && metadata.library.mediaRoot || ""}` : "not verified"}
- Download service health/root: not required by this flow
- CDP target and port: ${metadata.target ? `${metadata.target.title} on ${metadata.port}` : `not attached on ${metadata.port}`}
- Spotify Connect owner: ${offline.connect && offline.connect.activeOwner || online.connect && online.connect.activeOwner || "not captured"}

## Execution

| Step | Action or assertion | Status | Evidence |
|---|---|---|---|
${rows}

## Required contract results

- Started online: ${setupOnline ? "passed" : "not-run"}
- Visible real-input toggle used: ${pointerUsed ? "passed; cdp-coordinate-pointer" : "not-run"}
- Native offline event delta: ${assertionPassed("nativeSpotifyConnectivityOffline") ? "passed; exactly one for this transition" : "not-run"}
- \`navigator.onLine\` offline: ${offline.navigatorState && offline.navigatorState.online === false ? "passed" : "not-run"}
- Remote traffic blocked: ${offlineRequests.remotePolicyBlocked === true ? "passed" : "not-run"}
- Localhost reachable: ${localFetch.reachable === true ? "passed" : "not-run"}
- Spotify-owned Offline Home visible: ${assertionPassed("spotifyNativeOfflineHomeViewport") ? "passed" : "not-run"}
- Offline state remained stable before deliberate recovery: ${assertionPassed("offlineStateRemainsStable") ? "passed" : "not-run"}
- Studify-owned replacement surfaces: ${Number.isFinite(offline.studifyOwnedOfflineSurfaceCount) ? offline.studifyOwnedOfflineSurfaceCount : "not captured"}
- Playlist identities before/after: not required by this flow
- Missing playlist identities: not required by this flow
- Exact Local Files identity: not required by this flow
- Native playback/progress: not required by this flow
- Connect ownership unchanged: ${assertionPassed("connectOwnershipUnchanged") ? "passed" : "not-run"}
- Native online event delta: ${assertionPassed("onlineRecoveryNeutral") ? "passed; exactly one for this transition" : "not-run"}
- Returned online without route/queue rebuild: ${assertionPassed("onlineRecoveryNeutral") && finalMode === "online" ? "passed" : "not-run"}

## Artifacts

${(summary.artifacts || []).map((name) => `- \`${name}\``).join("\n")}

## Result

- Overall status: ${summary.status}
- Final online mode: ${finalMode === "online" ? "expected; the strict flow deliberately recovers online and always performs online cleanup" : "not verified"}
- Passed steps: ${count("passed")}
- Feature failures: ${count("feature-failed")}
- Infrastructure blockers: ${count("infrastructure-blocked")}
- Unverified observations: ${count("unverified")}
- Not run: ${count("not-run")}

## Changes made

- Changed files: see repository handoff
- New regression test: \`tests/unit/js/studify-macos-runner-contract.test.js\`
- Focused test result: recorded in repository handoff
- Full portable test result: recorded in repository handoff
- Live strict-flow result: ${summary.status}

## Next action

- Remaining phase: ${metadata.flowId === "macos-native-offline-home" ? "Phase 3 library selection" : "Phase 2 native Offline Home"}
- Exact next command: see \`tests/platform/macos/README.md\`
- Approval required: no
`;
}
