const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const { buildMetadataCache } = require("../src/studify-cache");
const { planSpotdl, scanAudioFiles } = require("../src/spotdl");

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

test("scanAudioFiles indexes existing audio by Spotify track id", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spotdl-audio-"));
  fs.mkdirSync(path.join(root, "audio"), { recursive: true });
  fs.writeFileSync(path.join(root, "audio", "aaaaaaaaaaaaaaaaaaaaaa.mp3"), "audio");
  fs.writeFileSync(path.join(root, "audio", "not-a-track.mp3"), "audio");
  assert.deepEqual(scanAudioFiles(root), {
    aaaaaaaaaaaaaaaaaaaaaa: "audio/aaaaaaaaaaaaaaaaaaaaaa.mp3"
  });
});

test("planSpotdl uses playlist mode when no songs are downloaded", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spotdl-plan-"));
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const plan = planSpotdl({ cache, cacheRoot: root, playlistKey: PLAYLIST_KEY, spotdlBin: "spotdl" });
  assert.equal(plan.mode, "playlist");
  assert.equal(plan.commands.length, 1);
  assert.deepEqual(plan.missingTrackIds, ["aaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbb"]);
  assert.deepEqual(plan.commands[0].args.slice(0, 3), ["spotdl", "download", `https://open.spotify.com/playlist/${PLAYLIST_ID}`]);
});

test("planSpotdl uses per-track mode for only missing songs", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spotdl-plan-"));
  fs.mkdirSync(path.join(root, "audio"), { recursive: true });
  fs.writeFileSync(path.join(root, "audio", "aaaaaaaaaaaaaaaaaaaaaa.mp3"), "audio");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const plan = planSpotdl({ cache, cacheRoot: root, playlistKey: PLAYLIST_KEY, spotdlBin: "spotdl" });
  assert.equal(plan.mode, "tracks");
  assert.equal(plan.commands.length, 1);
  assert.deepEqual(plan.alreadyDownloadedTrackIds, ["aaaaaaaaaaaaaaaaaaaaaa"]);
  assert.deepEqual(plan.missingTrackIds, ["bbbbbbbbbbbbbbbbbbbbbb"]);
  assert.deepEqual(plan.commands[0].args.slice(0, 3), ["spotdl", "download", "https://open.spotify.com/track/bbbbbbbbbbbbbbbbbbbbbb"]);
});

test("planSpotdl skips when all songs already exist", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spotdl-plan-"));
  fs.mkdirSync(path.join(root, "audio"), { recursive: true });
  fs.writeFileSync(path.join(root, "audio", "aaaaaaaaaaaaaaaaaaaaaa.mp3"), "audio");
  fs.writeFileSync(path.join(root, "audio", "bbbbbbbbbbbbbbbbbbbbbb.m4a"), "audio");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const plan = planSpotdl({ cache, cacheRoot: root, playlistKey: PLAYLIST_KEY, spotdlBin: "spotdl" });
  assert.equal(plan.mode, "skipped");
  assert.equal(plan.commands.length, 0);
  assert.deepEqual(plan.missingTrackIds, []);
});
