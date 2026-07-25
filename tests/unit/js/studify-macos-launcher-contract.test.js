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

test("macOS launcher protects the installed application with backup and restore", () => {
  assert.match(launcher, /ditto -c -k --sequesterRsrc --keepParent/);
  assert.match(launcher, /Refusing to restore unexpected Spotify target/);
  assert.match(launcher, /restore_backup "\$\{BACKUP_PATH\}"/);
});

test("macOS launcher starts online and requires manual visible-toggle acceptance", () => {
  assert.match(launcher, /--mode online/);
  assert.match(launcher, /Press the visible Studify Offline toggle/);
  assert.doesNotMatch(launcher, /--mode offline/);
});

test("macOS launcher reuses services only when their profile roots match", () => {
  assert.match(launcher, /service_health_matches/);
  assert.match(launcher, /payload\.cacheRoot/);
  assert.match(launcher, /payload\.localMediaRoot/);
  assert.match(launcher, /curl --noproxy '\*' -g -fsS/);
  assert.match(launcher, /"\$\{PROFILE_STATE\}" \\\n+  "\$\{MEDIA_ROOT\}"/);
});
