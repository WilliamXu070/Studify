const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const launcherPath = path.resolve(process.cwd(), "scripts/Start-SpotXLab-Mac.sh");
const launcher = fs.readFileSync(launcherPath, "utf8");
const lock = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "scripts/macos/spotx-bash.lock.json"), "utf8"));

test("macOS launcher exposes the one-command production interface", () => {
  assert.match(launcher, /--profile <name>/);
  assert.match(launcher, /--spotify-app <path>/);
  assert.match(launcher, /--media-root <path>/);
  assert.match(launcher, /--remote-debug-port <port>/);
  assert.match(launcher, /--restore/);
  assert.match(launcher, /--verify-only/);
  assert.match(launcher, /--background-launch/);
});

test("macOS launcher preserves required SpotX-Bash then Spicetify ordering", () => {
  const spotx = launcher.indexOf('bash "${SPOTX_SCRIPT}"');
  const wrapper = launcher.indexOf("spicetify backup apply enable-devtools");
  const extension = launcher.indexOf("spicetify apply --no-restart", wrapper);
  assert.ok(spotx >= 0);
  assert.ok(wrapper > spotx);
  assert.ok(extension > wrapper);
});

test("macOS launcher never invokes SpotX-Bash installmac", () => {
  assert.doesNotMatch(launcher, /--installmac/);
  assert.match(launcher, /Install and sign in to Spotify first/);
});

test("macOS launcher pins and verifies SpotX-Bash", () => {
  assert.equal(lock.schemaVersion, 1);
  assert.match(lock.commit, /^[a-f0-9]{40}$/);
  assert.match(lock.sha256, /^[a-f0-9]{64}$/);
  assert.match(launcher, /raw\.githubusercontent\.com\/SpotX-Official\/SpotX-Bash/);
  assert.match(launcher, /SpotX-Bash hash mismatch/);
});

test("macOS launcher inline Node expressions use valid Bash single-quote contents", () => {
  assert.doesNotMatch(launcher, /node -(?:p|e) '[^\n]*\\"/);
});

test("macOS launcher protects the installed application with backup and restore", () => {
  assert.match(launcher, /ditto -c -k --sequesterRsrc --keepParent/);
  assert.match(launcher, /Refusing to restore unexpected Spotify target/);
  assert.match(launcher, /ditto is required to restore Spotify\.app/);
  assert.match(launcher, /unzip -tqq "\$\{backup_path\}"/);
  assert.match(launcher, /restore_backup "\$\{BACKUP_PATH\}"/);
});

test("macOS launcher accepts both pristine and Spicetify-unpacked XPUI layouts", () => {
  assert.match(launcher, /XPUI_ARCHIVE=.*xpui\.spa/);
  assert.match(launcher, /XPUI_UNPACKED=.*Apps\/xpui/);
  assert.match(
    launcher,
    /if \[\[ ! -f "\$\{XPUI_ARCHIVE\}" && ! -d "\$\{XPUI_UNPACKED\}" \]\]/
  );
});

test("macOS launcher starts online and requires manual visible-toggle acceptance", () => {
  assert.match(launcher, /--mode online/);
  assert.match(launcher, /Press the visible Studify Offline toggle/);
  assert.doesNotMatch(launcher, /--mode offline/);
});

test("macOS launcher keeps manual launches foregrounded and supports focus-safe automated launches", () => {
  assert.match(launcher, /--background-launch\) BACKGROUND_LAUNCH="true"; shift/);
  assert.match(
    launcher,
    /if \[\[ "\$\{BACKGROUND_LAUNCH\}" == "true" \]\]; then[\s\S]*open -g -na "\$\{SPOTIFY_APP\}" --args/
  );
  assert.match(
    launcher,
    /else[\s\S]*Launching Spotify online in the foreground[\s\S]*open -na "\$\{SPOTIFY_APP\}" --args/
  );
});

test("background automation disables renderer throttling without changing manual launch", () => {
  const backgroundStart = launcher.indexOf(
    'if [[ "${BACKGROUND_LAUNCH}" == "true" ]]'
  );
  const manualStart = launcher.indexOf(
    "Launching Spotify online in the foreground",
    backgroundStart
  );
  const branchEnd = launcher.indexOf(
    "\nfi",
    manualStart
  );
  assert.ok(backgroundStart >= 0);
  assert.ok(manualStart > backgroundStart);
  assert.ok(branchEnd > manualStart);
  const backgroundBranch = launcher.slice(
    backgroundStart,
    manualStart
  );
  const manualBranch = launcher.slice(
    manualStart,
    branchEnd
  );
  const switches = [
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding"
  ];
  for (const chromiumSwitch of switches) {
    assert.match(backgroundBranch, new RegExp(chromiumSwitch));
    assert.doesNotMatch(manualBranch, new RegExp(chromiumSwitch));
  }
});

test("macOS launcher never hides, minimizes, or foreground-activates Spotify", () => {
  assert.doesNotMatch(launcher, /\bopen\s+(?:-[^\n]*\s)?-j\b/);
  assert.doesNotMatch(launcher, /tell application ["']Spotify["'] to (?:activate|set miniaturized)/i);
  assert.doesNotMatch(launcher, /System Events[\s\S]{0,120}(?:frontmost|AXMinimized)/i);
});

test("macOS Spotify shutdown succeeds when Spotify is already stopped", () => {
  assert.match(
    launcher,
    /pgrep -x Spotify >\/dev\/null 2>&1 && fail "Spotify did not stop\."\n  return 0\n}/
  );
});

test("macOS local-media service uses an isolated Python runtime with declared requirements", () => {
  assert.match(launcher, /python3 -m venv "\$\{PYTHON_RUNTIME_ROOT\}"/);
  assert.match(launcher, /-m pip install --disable-pip-version-check -r "\$\{PYTHON_REQUIREMENTS\}"/);
  assert.match(launcher, /"\$\{PYTHON_RUNTIME\}" "\$\{LOCAL_MEDIA_SERVER\}"/);
  assert.match(launcher, /--python-exe "\$\{PYTHON_RUNTIME\}"/);
});

test("macOS launcher reuses services only when their profile roots match", () => {
  assert.match(launcher, /service_health_matches/);
  assert.match(launcher, /payload\.cacheRoot/);
  assert.match(launcher, /payload\.localMediaRoot/);
  assert.match(launcher, /if ! health_payload="\$\(curl --noproxy '\*' -g -fsS/);
  assert.match(launcher, /"\$\{PROFILE_STATE\}" \\\n+  "\$\{MEDIA_ROOT\}"/);
});
