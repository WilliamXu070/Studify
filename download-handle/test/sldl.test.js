const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const { buildMetadataCache } = require("../src/studify-cache");
const { applyAudioFilesToCache, planSldl, scanAudioFiles, soulseekCredentials } = require("../src/sldl");

const PLAYLIST_ID = "AbCdEfGhIjKlMnOpQrStUv";
const PLAYLIST_KEY = `spotify:playlist:${PLAYLIST_ID}`;
const FIRST_TRACK = "spotify:track:aaaaaaaaaaaaaaaaaaaaaa";
const SECOND_TRACK = "spotify:track:bbbbbbbbbbbbbbbbbbbbbb";

function mockPlaylist() {
  return {
    id: PLAYLIST_ID,
    uri: PLAYLIST_KEY,
    name: "Test",
    owner: { display_name: "William" },
    images: []
  };
}

function mockItems() {
  return [
    {
      track: {
        type: "track",
        id: "aaaaaaaaaaaaaaaaaaaaaa",
        uri: FIRST_TRACK,
        name: "First",
        artists: [{ name: "A" }],
        album: { name: "One", images: [] },
        duration_ms: 1
      }
    },
    {
      track: {
        type: "track",
        id: "bbbbbbbbbbbbbbbbbbbbbb",
        uri: SECOND_TRACK,
        name: "Second",
        artists: [{ name: "B" }],
        album: { name: "Two", images: [] },
        duration_ms: 2
      }
    }
  ];
}

test("soulseekCredentials uses the Studify test credentials by default", () => {
  const credentials = soulseekCredentials({});
  assert.equal(credentials.username, "william_xu");
  assert.equal(credentials.password.length > 0, true);
});

test("scanAudioFiles indexes sldl files that include a Spotify track uri", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-audio-"));
  fs.mkdirSync(path.join(root, "audio"), { recursive: true });
  fs.writeFileSync(path.join(root, "audio", "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac"), "audio");
  fs.writeFileSync(path.join(root, "audio", "unmatched.flac"), "audio");
  assert.deepEqual(scanAudioFiles(root), {
    aaaaaaaaaaaaaaaaaaaaaa: "audio/spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac"
  });
});

test("planSldl uses generated CSV and explicit Exportify-style columns", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-plan-"));
  const csvPath = path.join(root, "Test.csv");
  fs.writeFileSync(csvPath, "Track URI,Track Name,Artist Name(s)\n");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const plan = planSldl({
    cache,
    cacheRoot: root,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    sldlBin: "sldl",
    credentials: { username: "user", password: "pass" }
  });
  assert.equal(plan.mode, "csv");
  assert.equal(plan.commands.length, 1);
  assert.deepEqual(plan.missingTrackIds, ["aaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbb"]);
  assert.deepEqual(plan.commands[0].args.slice(0, 5), ["sldl", csvPath, "--input-type", "csv", "--artist-col"]);
  assert.ok(plan.commands[0].args.includes("Artist Name(s)"));
  assert.ok(plan.commands[0].args.includes("Track Name"));
  assert.ok(plan.commands[0].args.includes("Duration (ms)"));
  assert.ok(plan.commands[0].args.includes("ms"));
  assert.ok(plan.commands[0].args.includes("{uri}"));
});

test("applyAudioFilesToCache marks schema v3 songs as audio from sldl output", () => {
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const updated = applyAudioFilesToCache(cache, {
    aaaaaaaaaaaaaaaaaaaaaa: "audio/spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac"
  });
  assert.equal(updated.songs[FIRST_TRACK].music.status, "audio");
  assert.equal(updated.songs[FIRST_TRACK].music.local, "audio/spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac");
  assert.equal(updated.songs[SECOND_TRACK].music.status, "metadata");
});
