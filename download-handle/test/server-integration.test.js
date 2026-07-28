const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

test("non-Windows audio jobs fail before the Windows bootstrap or credential-backed downloader", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "..", "server.js"), "utf8");
  const platformGate = source.indexOf('process.platform !== "win32"');
  const bootstrapCall = source.indexOf("soulseekBootstrap.ensureReady", platformGate);
  const downloaderCall = source.indexOf("sldl.runSldlForCache", platformGate);
  assert.ok(platformGate >= 0);
  assert.match(source.slice(platformGate, bootstrapCall), /soulseek_windows_only/);
  assert.ok(platformGate < bootstrapCall);
  assert.ok(platformGate < downloaderCall);
});

test("health and POST /cache/import-legacy expose the Desktop media integration contract", async (context) => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "download-handle-server-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "download-handle-server-media-"));
  fs.writeFileSync(path.join(cacheRoot, "studify-cache.json"), `${JSON.stringify({
    schemaVersion: 3,
    updatedAt: "",
    playlists: {},
    songs: {}
  }, null, 2)}\n`);
  process.env.DOWNLOAD_HANDLE_HOST = "127.0.0.1";
  process.env.DOWNLOAD_HANDLE_PORT = "0";
  process.env.STUDIFY_DOWNLOAD_CACHE_ROOT = cacheRoot;
  process.env.STUDIFY_LOCAL_MEDIA_ROOT = mediaRoot;
  process.env.STUDIFY_PROFILE = "soulseek-first-run";
  process.env.STUDIFY_SOULSEEK_BOOTSTRAP_MODE = "prepared";
  const { server, startServer } = require("../server");
  startServer();
  await new Promise((resolve, reject) => {
    if (server.listening) resolve();
    else {
      server.once("listening", resolve);
      server.once("error", reject);
    }
  });
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;

  const health = await fetch(`${origin}/health`).then((response) => response.json());
  assert.equal(health.ok, true);
  assert.equal(health.cacheRoot, cacheRoot);
  assert.equal(health.localMediaRoot, mediaRoot);
  assert.equal(health.profile, "soulseek-first-run");
  assert.equal(health.soulseekBootstrapMode, "prepared");

  const soulseek = await fetch(`${origin}/soulseek/status`).then((response) => response.json());
  assert.equal(soulseek.ready, false);
  assert.match(soulseek.toolState, /^(missing|unverified)$/);
  assert.equal(soulseek.identityState, "missing");
  assert.deepEqual(Object.keys(soulseek).sort(), [
    "converterState",
    "identityState",
    "lastErrorCode",
    "mode",
    "ok",
    "ready",
    "startedAt",
    "status",
    "toolState",
    "updatedAt",
    "verifiedAt"
  ]);
  assert.equal(soulseek.mode, "prepared");

  const missingJobResponse = await fetch(`${origin}/download/status?id=missing`);
  const missingJob = await missingJobResponse.json();
  assert.equal(missingJobResponse.status, 404);
  assert.equal(missingJob.lastErrorCode, "download_job_not_found");

  const invalidDownloadResponse = await fetch(`${origin}/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      playlistName: "Invalid",
      playlistRef: "https://open.spotify.com/playlist/not-canonical",
      limit: 1
    })
  });
  const invalidDownload = await invalidDownloadResponse.json();
  assert.equal(invalidDownloadResponse.status, 400);
  assert.equal(invalidDownload.lastErrorCode, "canonical_playlist_required");

  const imported = await fetch(`${origin}/cache/import-legacy`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ force: false })
  }).then((response) => response.json());
  assert.equal(imported.ok, true);
  assert.equal(imported.status, "completed");
  assert.equal(imported.scannedCount, 0);
  assert.equal(imported.mappedCount, 0);
  assert.equal(imported.ambiguousCount, 0);
  assert.equal(imported.missingCount, 0);
  assert.equal(imported.alreadyCompleted, false);
  assert.equal(imported.cachePath, path.join(cacheRoot, "studify-cache.json"));
  assert.equal(imported.manifestPath, path.join(cacheRoot, "legacy-desktop-import.json"));
  assert.ok(imported.fingerprint);
});
