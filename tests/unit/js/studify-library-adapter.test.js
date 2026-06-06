const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const repoRoot = path.resolve(__dirname, "..", "..", "..");

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
  });

  assert.equal(
    result.status,
    0,
    [
      `${command} ${args.join(" ")} failed`,
      "stdout:",
      result.stdout,
      "stderr:",
      result.stderr,
    ].join("\n"),
  );

  return result.stdout;
}

test("builds a Studify library manifest from a seed and materializes it in the runtime adapter", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "studify-library-"));
  const seedPath = path.join(tempRoot, "kale-seed.json");
  const downloadsPath = path.join(tempRoot, "downloads");
  const outputPath = path.join(tempRoot, "fixture");
  fs.mkdirSync(downloadsPath, { recursive: true });
  fs.writeFileSync(path.join(downloadsPath, "summer depression.mp3"), "fake audio bytes");

  const seed = {
    capturedAt: "2026-06-05T00:00:00.000Z",
    playlistName: "Kale wll def like",
    playlistUri: "spotify:playlist:testplaylist",
    ownerName: "William",
    tracks: [
      {
        index: 1,
        uri: "spotify:track:summerdepression",
        title: "summer depression",
        artists: ["girl in red"],
        album: "summer depression",
        duration: "2:32",
      },
      {
        index: 2,
        uri: "spotify:track:anotherdayofsun",
        title: "Another Day Of Sun",
        artists: ["La La Land Cast"],
        album: "La La Land (Original Motion Picture Soundtrack)",
        duration: "3:48",
      },
    ],
  };

  fs.writeFileSync(seedPath, `${JSON.stringify(seed, null, 2)}\n`);

  run("powershell", [
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    path.join(repoRoot, "scripts", "Build-SpotXLabOfflineFixtureFromSeed.ps1"),
    "-Profile",
    "unit",
    "-SeedPath",
    seedPath,
    "-PlaylistName",
    "Kale wll def like",
    "-LocalDownloadsPath",
    downloadsPath,
    "-LocalMediaBaseUrl",
    "http://127.0.0.1:43879/media",
    "-OutputDirectory",
    outputPath,
    "-NoForceOffline",
  ]);

  const fixturePath = path.join(outputPath, "offline-fixtures.json");
  const libraryPath = path.join(outputPath, "studify-library.json");
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  const libraryFile = JSON.parse(fs.readFileSync(libraryPath, "utf8"));

  assert.equal(fixture.enabled, true);
  assert.equal(fixture.forceOffline, false);
  assert.equal(fixture.library.schemaVersion, 1);
  assert.equal(libraryFile.schemaVersion, 1);
  assert.equal(fixture.library.indexes.defaultPlaylistKey, "spotify:playlist:testplaylist");
  assert.equal(fixture.library.playlists["spotify:playlist:testplaylist"].downloadStatus, "partial");
  assert.equal(fixture.tracks.length, 2);
  assert.equal(fixture.tracks[0].localDownloadAvailable, true);
  assert.equal(fixture.tracks[0].localDownloadFile, "summer depression.mp3");
  assert.equal(fixture.tracks[1].localDownloadAvailable, false);

  const adapterOutput = run(process.execPath, [
    path.join(repoRoot, "scripts", "Test-StudifyLibraryAdapter.js"),
    fixturePath,
  ]);
  const adapterSummary = JSON.parse(adapterOutput);

  assert.equal(adapterSummary.schemaVersion, 1);
  assert.equal(adapterSummary.playlists, 1);
  assert.equal(adapterSummary.defaultPlaylistKey, "spotify:playlist:testplaylist");
  assert.equal(adapterSummary.firstPlaylist, "Kale wll def like");
  assert.equal(adapterSummary.materializedTracks, 2);
  assert.equal(adapterSummary.availableTracks, 1);
  assert.equal(adapterSummary.legacyFallbackTracks, 2);

  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test("merges multiple playlist seeds into one cumulative Studify library", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "studify-library-merge-"));
  const downloadsPath = path.join(tempRoot, "downloads");
  const outputPath = path.join(tempRoot, "fixture");
  fs.mkdirSync(downloadsPath, { recursive: true });
  fs.writeFileSync(path.join(downloadsPath, "summer depression.mp3"), "fake audio bytes");
  fs.writeFileSync(path.join(downloadsPath, "grilled cheese.mp3"), "fake audio bytes");

  const kaleSeedPath = path.join(tempRoot, "kale-seed.json");
  const testSeedPath = path.join(tempRoot, "test-seed.json");
  fs.writeFileSync(kaleSeedPath, `${JSON.stringify({
    capturedAt: "2026-06-05T00:00:00.000Z",
    playlistName: "Kale wll def like",
    playlistUri: "spotify:playlist:kale",
    ownerName: "William",
    tracks: [
      {
        index: 1,
        uri: "spotify:track:summerdepression",
        title: "summer depression",
        artists: ["girl in red"],
        album: "summer depression",
        duration: "2:32",
      },
    ],
  }, null, 2)}\n`);
  fs.writeFileSync(testSeedPath, `${JSON.stringify({
    capturedAt: "2026-06-05T00:01:00.000Z",
    playlistName: "Test",
    playlistUri: "spotify:playlist:test",
    ownerName: "William",
    tracks: [
      {
        index: 1,
        uri: "spotify:track:grilledcheese",
        title: "Grilled Cheese",
        artists: ["Peach Face"],
        album: "Grilled Cheese",
        duration: "4:32",
      },
    ],
  }, null, 2)}\n`);

  const baseArgs = [
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    path.join(repoRoot, "scripts", "Build-SpotXLabOfflineFixtureFromSeed.ps1"),
    "-Profile",
    "unit",
    "-LocalDownloadsPath",
    downloadsPath,
    "-LocalMediaBaseUrl",
    "http://127.0.0.1:43879/media",
    "-OutputDirectory",
    outputPath,
    "-NoForceOffline",
  ];

  run("powershell", [
    ...baseArgs,
    "-SeedPath",
    kaleSeedPath,
    "-PlaylistName",
    "Kale wll def like",
  ]);
  run("powershell", [
    ...baseArgs,
    "-SeedPath",
    testSeedPath,
    "-PlaylistName",
    "Test",
  ]);

  const fixture = JSON.parse(fs.readFileSync(path.join(outputPath, "offline-fixtures.json"), "utf8"));
  const library = JSON.parse(fs.readFileSync(path.join(outputPath, "studify-library.json"), "utf8"));

  assert.equal(Object.keys(library.playlists).length, 2);
  assert.equal(Object.keys(library.tracks).length, 2);
  assert.equal(library.playlists["spotify:playlist:kale"].name, "Kale wll def like");
  assert.equal(library.playlists["spotify:playlist:test"].name, "Test");
  assert.equal(library.playlistTracks["spotify:playlist:kale"][0].trackKey, "spotify:track:summerdepression");
  assert.equal(library.playlistTracks["spotify:playlist:test"][0].trackKey, "spotify:track:grilledcheese");
  assert.equal(fixture.library.playlists["spotify:playlist:kale"].name, "Kale wll def like");
  assert.equal(fixture.library.playlists["spotify:playlist:test"].name, "Test");
  assert.equal(fixture.tracks.length, 1);
  assert.equal(fixture.tracks[0].title, "Grilled Cheese");

  fs.rmSync(tempRoot, { recursive: true, force: true });
});
