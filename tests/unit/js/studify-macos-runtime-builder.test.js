const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const builderPath = path.resolve(process.cwd(), "scripts/macos/build-studify-runtime.mjs");
let builderPromise;

function builder() {
  builderPromise ||= import(pathToFileURL(builderPath).href);
  return builderPromise;
}

function libraryWithMusic(music) {
  const trackUri = "spotify:track:AAAAAAAAAAAAAAAAAAAAAA";
  const playlistUri = "spotify:playlist:BBBBBBBBBBBBBBBBBBBBBB";
  return {
    schemaVersion: 3,
    playlists: {
      [playlistUri]: {
        uri: playlistUri,
        name: "Test",
        tracks: [{ uri: trackUri, position: 1 }]
      }
    },
    songs: {
      [trackUri]: {
        uri: trackUri,
        name: "Fixture",
        authors: ["Artist"],
        music
      }
    }
  };
}

test("macOS migration converts copied Windows Desktop roots to a portable root", async () => {
  const { migrateLibraryForMac } = await builder();
  const source = libraryWithMusic({
    status: "audio",
    localRoot: "C:\\Users\\William\\Desktop\\Spotify",
    local: "Artist\\Album\\Song.flac"
  });
  const result = migrateLibraryForMac(source, {
    mediaRoot: "/Users/william/Desktop/Spotify",
    cacheRoot: "/Users/william/Studify/cache",
    fileExists(candidate) {
      return candidate === "/Users/william/Desktop/Spotify/Artist/Album/Song.flac";
    }
  });
  const music = result.library.songs["spotify:track:AAAAAAAAAAAAAAAAAAAAAA"].music;
  assert.equal(music.localRoot, "desktop-spotify");
  assert.equal(music.local, "Artist/Album/Song.flac");
  assert.equal(music.status, "audio");
  assert.equal(result.report.playableCount, 1);
  assert.equal(result.report.migratedRootCount, 1);
});

test("macOS migration relativizes an absolute copied Windows media path", async () => {
  const { migrateLibraryForMac } = await builder();
  const source = libraryWithMusic({
    status: "audio",
    local: "C:\\Users\\William\\Desktop\\Spotify\\Artist\\Song.mp3"
  });
  const result = migrateLibraryForMac(source, {
    mediaRoot: "/Users/william/Desktop/Spotify",
    cacheRoot: "/Users/william/Studify/cache",
    fileExists() { return true; }
  });
  const music = result.library.songs["spotify:track:AAAAAAAAAAAAAAAAAAAAAA"].music;
  assert.equal(music.localRoot, "desktop-spotify");
  assert.equal(music.local, "Artist/Song.mp3");
  assert.equal(result.report.migratedAbsolutePathCount, 1);
});

test("macOS migration recognizes a file URL Local Files root", async () => {
  const { migrateLibraryForMac } = await builder();
  const source = libraryWithMusic({
    status: "audio",
    localRoot: "file:///Users/william/Desktop/Spotify",
    local: "Artist/Song.mp3"
  });
  const result = migrateLibraryForMac(source, {
    mediaRoot: "/Users/william/Desktop/Spotify",
    cacheRoot: "/Users/william/Studify/cache",
    fileExists(candidate) {
      return candidate === "/Users/william/Desktop/Spotify/Artist/Song.mp3";
    }
  });
  const music = result.library.songs["spotify:track:AAAAAAAAAAAAAAAAAAAAAA"].music;
  assert.equal(music.localRoot, "desktop-spotify");
  assert.equal(music.local, "Artist/Song.mp3");
  assert.equal(music.status, "audio");
  assert.equal(result.report.playableCount, 1);
});

test("missing copied media fails closed as metadata-only", async () => {
  const { migrateLibraryForMac } = await builder();
  const source = libraryWithMusic({
    status: "audio",
    localRoot: "desktop-spotify",
    local: "Artist/Missing.flac"
  });
  const result = migrateLibraryForMac(source, {
    mediaRoot: "/Users/william/Desktop/Spotify",
    cacheRoot: "/Users/william/Studify/cache",
    fileExists() { return false; }
  });
  const music = result.library.songs["spotify:track:AAAAAAAAAAAAAAAAAAAAAA"].music;
  assert.equal(music.status, "metadata");
  assert.equal(music.missingLocalFile, true);
  assert.equal(result.report.degradedMissingCount, 1);
  assert.equal(result.report.playableCount, 0);
});

test("helper builder follows the shared manifest and includes current ownership modules", async () => {
  const { buildHelper } = await builder();
  const result = buildHelper(process.cwd(), {
    enabled: false,
    runtimeMode: "online",
    library: { schemaVersion: 3, playlists: {}, songs: {} },
    studifyRuntimeConfig: { schemaVersion: 3, platform: "macos", mode: "online" }
  });
  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
  assert.match(result.source, /__studifyNativeConnectOwnership/);
  assert.match(result.source, /__studifyNativeLocalFiles/);
  assert.match(result.source, /__studifyMacHitTarget/);
  assert.match(
    result.source,
    /__studifyMacOnlineEndpointCompletion/
  );
  assert.match(result.source, /-webkit-app-region:no-drag!important/);
  assert.ok(
    result.source.indexOf("installStudifyNativeConnectOwnership") <
      result.source.indexOf("installStudifyNativeLocalFilesPlayback"),
    "Connect ownership must load before Local Files playback"
  );
});

test("macOS runtime includes Online endpoint recovery without replacement transport", async () => {
  const { buildHelper } = await builder();
  const result = buildHelper(process.cwd(), {
    enabled: false,
    runtimeMode: "online",
    library: { schemaVersion: 3, playlists: {}, songs: {} },
    studifyRuntimeConfig: {
      schemaVersion: 3,
      platform: "macos",
      mode: "online"
    }
  });

  assert.match(
    result.source,
    /installStudifyMacOnlineEndpointCompletion/
  );
  assert.match(
    result.source,
    /mode\(\) !== "online"/
  );
  assert.match(
    result.source,
    /player\.seek\(targetMs\)/
  );
  assert.doesNotMatch(
    result.source,
    /__studifyMacOnlineEndpointCompletion[\s\S]*pullToLocalDevice/
  );
});

test("macOS runtime makes the visible mode toggle a native no-drag hit target", async () => {
  const { buildHelper } = await builder();
  const result = buildHelper(process.cwd(), {
    enabled: false,
    runtimeMode: "online",
    library: { schemaVersion: 3, playlists: {}, songs: {} },
    studifyRuntimeConfig: { schemaVersion: 3, platform: "macos", mode: "online" }
  });

  assert.match(result.source, /studify-macos-hit-target-style/);
  assert.match(
    result.source,
    /\[data-studify-mode-toggle\][\s\S]*-webkit-app-region:no-drag!important/
  );
  assert.doesNotMatch(
    result.source,
    /\.body-drag-top[^}]*-webkit-app-region\s*:\s*none/
  );
});

test("full macOS runtime build writes a valid extension and atomic migration backup", async () => {
  const { buildMacRuntime } = await builder();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-macos-builder-"));
  const cacheRoot = path.join(root, "cache");
  const mediaRoot = path.join(root, "Spotify");
  const output = path.join(root, "workspace", "studify.js");
  const fixtureOutput = path.join(root, "workspace", "offline-fixtures.json");
  const reportOutput = path.join(root, "workspace", "report.json");
  fs.mkdirSync(path.join(mediaRoot, "Artist"), { recursive: true });
  fs.mkdirSync(cacheRoot, { recursive: true });
  fs.writeFileSync(path.join(mediaRoot, "Artist", "Song.flac"), "real-audio-placeholder");
  fs.writeFileSync(
    path.join(cacheRoot, "studify-cache.json"),
    `${JSON.stringify(libraryWithMusic({
      status: "audio",
      localRoot: "C:\\Users\\William\\Desktop\\Spotify",
      local: "Artist\\Song.flac"
    }), null, 2)}\n`
  );

  const report = buildMacRuntime({
    repoRoot: process.cwd(),
    profile: "default",
    mediaRoot,
    cacheRoot,
    output,
    fixtureOutput,
    reportOutput,
    mode: "online",
    requirePlayable: true
  });

  assert.equal(report.ok, true);
  assert.equal(report.playableCount, 1);
  assert.equal(report.cacheChanged, true);
  assert.ok(fs.existsSync(report.cacheBackupPath));
  assert.match(fs.readFileSync(output, "utf8"), /window\.__studifyHelperFingerprint/);
  const fixture = JSON.parse(fs.readFileSync(fixtureOutput, "utf8"));
  assert.equal(fixture.studifyRuntimeConfig.platform, "macos");
  assert.equal(fixture.library.schemaVersion, 3);
});
