const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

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
