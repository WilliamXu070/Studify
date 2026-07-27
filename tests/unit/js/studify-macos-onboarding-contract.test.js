const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = process.cwd();
const read = (relativePath) =>
  fs.readFileSync(path.resolve(root, relativePath), "utf8");

const script = read("scripts/macos/onboard-studify-agent.sh");
const onboarding = read("tests/platform/macos/AGENT-ONBOARDING.md");
const plan = read("tests/platform/macos/TEST-PLAN.md");
const evidence = read("tests/platform/macos/EVIDENCE-TEMPLATE.md");
const libraryAdapterTest = read("tests/unit/js/studify-library-adapter.test.js");
const probe = read("scripts/macos/probe-studify-toggle.mjs");

test("macOS onboarding command is branch-bound and performs portable validation", () => {
  assert.match(script, /EXPECTED_BRANCH="codex\/macos-spotx-bash-testing"/);
  assert.match(script, /uname -s.*Darwin/);
  assert.match(script, /git diff --check/);
  assert.match(script, /bash -n scripts\/Start-SpotXLab-Mac\.sh/);
  assert.match(script, /node --check scripts\/macos\/build-studify-runtime\.mjs/);
  assert.match(script, /studify\/helper-manifest\.json/);
  assert.match(script, /node --test "\$\{FOCUSED_TESTS\[@\]\}"/);
  assert.match(script, /node --test tests\/unit\/js\/\*\.test\.js/);
  assert.doesNotMatch(script, /\bgit (?:add|commit|push|reset|checkout)\b/);
});

test("live onboarding requires explicit launch and genuine Mac-local runtime data", () => {
  assert.match(script, /--launch\) LAUNCH="true"; LIVE="true"/);
  assert.match(script, /Canonical schema-v3 profile state is missing or empty/);
  assert.match(script, /Real Mac-local audio root is missing or empty/);
  assert.match(script, /bash \.\/scripts\/Start-SpotXLab-Mac\.sh/);
  assert.match(script, /--background-launch/);
  assert.match(script, /probe-studify-toggle\.mjs/);
  assert.doesNotMatch(script, /--mode offline/);
  assert.doesNotMatch(script, /^\s*(?:open|osascript)\b/m);
});

test("read-only Mac probe exposes safe transport supersession diagnostics", () => {
  assert.match(probe, /localFilesDiagnostics/);
  assert.match(probe, /transportOperationGeneration/);
  assert.match(probe, /transportSupersededCount/);
  assert.match(probe, /lastTransportSupersededReason/);
  assert.match(probe, /connectDiagnostics/);
  assert.match(probe, /macSessionRebindCount/);
  assert.doesNotMatch(
    probe,
    /localFilesDiagnostics[\s\S]*localOwnerToken/
  );
});

test("Windows PowerShell schema-builder contracts remain mandatory on Windows and explicit skips elsewhere", () => {
  assert.match(libraryAdapterTest, /process\.platform === "win32" \? false : "requires Windows PowerShell"/);
  assert.match(libraryAdapterTest, /Build-SpotXLabOfflineFixtureFromSeed\.ps1/);
});

test("agent onboarding preserves native Spotify, schema-v3, and Connect contracts", () => {
  assert.match(onboarding, /Start Spotify online/);
  assert.match(onboarding, /synthetic `button\.click\(\)` is a diagnostic/);
  assert.match(onboarding, /canonical schema-v3/);
  assert.match(onboarding, /exact Mac Local Files root and file identity/);
  assert.match(onboarding, /Spotify Connect (?:transfer|ownership)/);
  assert.match(onboarding, /Never add generated sample audio/);
  assert.match(onboarding, /replacement playback\s+surface/);
  assert.match(onboarding, /Do not change Windows launchers/);
});

test("macOS test plan separates action, semantic, visual, and infrastructure evidence", () => {
  assert.match(plan, /real coordinate input path/);
  assert.match(plan, /Never use JavaScript `button\.click\(\)` as the\s+sole interaction proof/);
  assert.match(plan, /action results separately from assertion results/);
  assert.match(plan, /infrastructure-blocked/);
  assert.match(plan, /Do not add a flow to the Mac golden suite until it passes independently twice/);
  assert.match(evidence, /Native offline event delta/);
  assert.match(evidence, /Missing playlist identities/);
  assert.match(evidence, /Connect ownership unchanged/);
  assert.match(evidence, /Unverified Mac-only observations/);
});
