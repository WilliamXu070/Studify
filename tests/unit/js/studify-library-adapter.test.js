const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const repoRoot = path.resolve(__dirname, "..", "..", "..");
const windowsPowerShellOnly = {
  skip: process.platform === "win32" ? false : "requires Windows PowerShell"
};

function run(command, args) {
  const result = spawnSync(command, args, { cwd: repoRoot, encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, `${command} failed\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function seed(name, uri, tracks) {
  return { capturedAt: "2026-06-05T00:00:00.000Z", playlistName: name, playlistUri: uri, ownerName: "Fixture Owner", tracks };
}

function track(uri, title, artist, duration) {
  return { index: 1, uri, title, artists: [artist], album: `${title} Album`, duration };
}

function build(tempRoot, seedPath, outputPath, downloadsPath) {
  run("powershell", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
    path.join(repoRoot, "scripts", "Build-SpotXLabOfflineFixtureFromSeed.ps1"),
    "-Profile", "unit", "-SeedPath", seedPath,
    "-LocalDownloadsPath", downloadsPath,
    "-LocalMediaBaseUrl", "http://127.0.0.1:43879/media",
    "-OutputDirectory", outputPath, "-NoForceOffline"
  ]);
}

test("seed builder embeds a canonical schema-v3 library on the first build", windowsPowerShellOnly, () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "studify-library-v3-"));
  try {
    const downloadsPath = path.join(tempRoot, "downloads");
    const outputPath = path.join(tempRoot, "fixture");
    const seedPath = path.join(tempRoot, "primary.json");
    fs.mkdirSync(downloadsPath, { recursive: true });
    fs.writeFileSync(path.join(downloadsPath, "Small Song.mp3"), "audio");
    fs.writeFileSync(seedPath, JSON.stringify(seed("Primary", "spotify:playlist:primary", [
      track("spotify:track:small", "Small Song", "Artist One", "2:03"),
      track("spotify:track:missing", "Missing Song", "Artist Two", "3:04")
    ])));

    build(tempRoot, seedPath, outputPath, downloadsPath);
    const fixture = JSON.parse(fs.readFileSync(path.join(outputPath, "offline-fixtures.json"), "utf8"));
    const library = JSON.parse(fs.readFileSync(path.join(outputPath, "studify-library.json"), "utf8"));

    assert.deepEqual(fixture.library, library);
    assert.equal(library.schemaVersion, 3);
    assert.deepEqual(Object.keys(library), ["schemaVersion", "updatedAt", "playlists", "songs"]);
    assert.deepEqual(library.playlists["spotify:playlist:primary"].tracks.map((ref) => ref.uri), ["spotify:track:small", "spotify:track:missing"]);
    assert.equal(library.songs["spotify:track:small"].music.status, "audio");
    assert.match(library.songs["spotify:track:small"].music.local, /^http:\/\/127\.0\.0\.1:43879\/media\//);
    assert.equal(library.songs["spotify:track:missing"].music.status, "metadata");

    const summary = JSON.parse(run(process.execPath, [path.join(repoRoot, "scripts", "Test-StudifyLibraryAdapter.js"), path.join(outputPath, "offline-fixtures.json")]));
    assert.equal(summary.schemaVersion, 3);
    assert.equal(summary.playlists, 1);
    assert.equal(summary.materializedSongs, 2);
    assert.equal(summary.availableSongs, 1);
    assert.equal(summary.playlistTrackRefs, 2);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("seed builder merges playlists and shared-song memberships without losing audio", windowsPowerShellOnly, () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "studify-library-merge-v3-"));
  try {
    const downloadsPath = path.join(tempRoot, "downloads");
    const outputPath = path.join(tempRoot, "fixture");
    fs.mkdirSync(downloadsPath, { recursive: true });
    fs.writeFileSync(path.join(downloadsPath, "Shared Song.mp3"), "audio");
    const first = path.join(tempRoot, "first.json");
    const second = path.join(tempRoot, "second.json");
    fs.writeFileSync(first, JSON.stringify(seed("Primary", "spotify:playlist:primary", [track("spotify:track:shared", "Shared Song", "Artist", "2:00")])));
    fs.writeFileSync(second, JSON.stringify(seed("Secondary", "spotify:playlist:secondary", [track("spotify:track:shared", "Shared Song", "Artist", "2:00")])));

    build(tempRoot, first, outputPath, downloadsPath);
    build(tempRoot, second, outputPath, downloadsPath);
    const library = JSON.parse(fs.readFileSync(path.join(outputPath, "studify-library.json"), "utf8"));

    assert.equal(Object.keys(library.playlists).length, 2);
    assert.equal(Object.keys(library.songs).length, 1);
    assert.deepEqual(library.songs["spotify:track:shared"].playlists.map((entry) => entry.uri).sort(), ["spotify:playlist:primary", "spotify:playlist:secondary"]);
    assert.equal(library.songs["spotify:track:shared"].music.status, "audio");
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
