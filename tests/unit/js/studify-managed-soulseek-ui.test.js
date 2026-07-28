import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const helperRoot = path.resolve(process.cwd(), "labs/spotx-lab/helpers/js-helper/studify");
const backend = fs.readFileSync(path.join(helperRoot, "backendClient.js"), "utf8");
const reactPatch = fs.readFileSync(path.join(helperRoot, "reactPatch.js"), "utf8");
const realClickRunner = fs.readFileSync(
  path.resolve(process.cwd(), "tests/platform/runner/lib/ElementInput.ps1"),
  "utf8"
);
const stepRunner = fs.readFileSync(
  path.resolve(process.cwd(), "tests/platform/runner/lib/StepExecution.ps1"),
  "utf8"
);
const liveFlow = JSON.parse(
  fs.readFileSync(
    path.resolve(process.cwd(), "tests/platform/flows/studify-soulseek-first-run-download.json"),
    "utf8"
  )
);

test("managed Soulseek UI never renders or submits credential controls", () => {
  assert.doesNotMatch(reactPatch, /data-studify-soulseek-(?:username|password|verify|open-client)/);
  assert.doesNotMatch(reactPatch, /Soulseek sign in|Verify sign in|Open SoulseekQt/);
  assert.match(reactPatch, /data-studify-soulseek-bootstrap/);
  assert.match(reactPatch, /Creating a private downloader identity/);
  assert.match(reactPatch, /High-quality downloader ready/);

  assert.doesNotMatch(backend, /soulseek\/verify|verifySoulseekCredentials|openSoulseekSetup/);
  assert.match(backend, /downloadHandleBaseUrl\(\) \+ "\/soulseek\/status"/);
  assert.match(backend, /downloadHandleBaseUrl\(\) \+ "\/soulseek\/bootstrap"/);
});

test("managed Soulseek status exposes only non-secret readiness fields", () => {
  for (const field of ["mode", "toolState", "converterState", "identityState", "ready", "lastErrorCode", "updatedAt", "verifiedAt"]) {
    assert.match(backend, new RegExp(`\\b${field}\\b`));
  }
  assert.match(reactPatch, /Converting the downloaded track to FLAC/);
  assert.doesNotMatch(backend, /soulseekState\s*=\s*\{[^}]*\busername\b/s);
});

test("playlist download UI preserves service error codes and polls observable jobs", () => {
  assert.match(backend, /error\.payload\s*=\s*parsed/);
  assert.match(backend, /error\.statusCode\s*=\s*response\.status/);
  assert.match(backend, /\/download\/status\?id=/);
  assert.match(backend, /pollDownloadHandleJob\(job\.jobId/);
  assert.match(backend, /status:\s*"indexing"/);
  assert.match(
    backend,
    /result\.status\s*===\s*"audio_incomplete"[\s\S]*downloadState\.lastError\s*=[\s\S]*status:\s*"ready"[\s\S]*ready:\s*true[\s\S]*lastErrorCode:\s*""/
  );
  for (const phase of [
    "installing_downloader",
    "creating_identity",
    "searching",
    "downloading",
    "converting",
    "mapping",
    "indexing"
  ]) {
    assert.match(backend, new RegExp(phase));
  }
  assert.match(reactPatch, /download_environment_not_prepared/);
  assert.match(reactPatch, /Developer preparation is required/);
});

test("live canary navigation targets the exact playlist identity instead of name substrings", () => {
  const homeIndex = liveFlow.actions.findIndex((step) => step.action === "openHome");
  const playlistIndex = liveFlow.actions.findIndex(
    (step) => step.type === "realClick" && step.playlistAlias === "authorizedCanaryPlaylist"
  );
  assert.ok(homeIndex >= 0 && homeIndex < playlistIndex);
  assert.match(stepRunner, /-PlaylistUri \$playlistUri/);
  assert.match(realClickRunner, /wantedPlaylistId/);
  assert.match(realClickRunner, /querySelectorAll\('a\[href\]'\)/);
  assert.match(realClickRunner, /wantedPlaylistId[\s\S]*return 100/);
});
