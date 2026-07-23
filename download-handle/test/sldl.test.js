const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const { buildMetadataCache } = require("../src/studify-cache");
const {
  applyAudioFilesToCache,
  mapFinalizedAudioFiles,
  planSldl,
  reconcileDownloadedMedia,
  runSldlForCache,
  scanAudioFiles,
  soulseekCredentials
} = require("../src/sldl");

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

test("planSldl treats valid schema-mapped Desktop files as already downloaded", () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-schema-plan-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-schema-plan-media-"));
  const csvPath = path.join(cacheRoot, "Test.csv");
  fs.writeFileSync(csvPath, "Track URI,Track Name,Artist Name(s)\n");
  fs.writeFileSync(path.join(mediaRoot, "ordinary-name.flac"), "audio");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  cache.songs[FIRST_TRACK].music = {
    local: "ordinary-name.flac",
    localRoot: mediaRoot,
    status: "audio"
  };
  const plan = planSldl({
    cache,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    sldlBin: "sldl",
    credentials: { username: "user", password: "pass" }
  });

  assert.deepEqual(plan.alreadyDownloadedTrackIds, ["aaaaaaaaaaaaaaaaaaaaaa"]);
  assert.deepEqual(plan.missingTrackIds, ["bbbbbbbbbbbbbbbbbbbbbb"]);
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

test("reconcileDownloadedMedia ignores generated samples and maps Soulseek files through canonical records", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-reconcile-"));
  const cachePath = path.join(root, "studify-cache.json");
  const audioRoot = path.join(root, "audio");
  const playlistArtwork = path.join(root, "artwork", "playlists", `${PLAYLIST_ID}-cover.jpg`);
  const trackArtwork = path.join(root, "artwork", "tracks", "aaaaaaaaaaaaaaaaaaaaaa-cover.jpg");
  fs.mkdirSync(audioRoot, { recursive: true });
  fs.mkdirSync(path.dirname(playlistArtwork), { recursive: true });
  fs.mkdirSync(path.dirname(trackArtwork), { recursive: true });
  fs.writeFileSync(playlistArtwork, "playlist artwork");
  fs.writeFileSync(trackArtwork, "track artwork");
  fs.writeFileSync(path.join(audioRoot, "studify-test-v4-aaaaaaaaaaaaaaaaaaaaaa.wav"), "generated sample");
  fs.writeFileSync(path.join(audioRoot, "spotify_track_bbbbbbbbbbbbbbbbbbbbbb.flac"), "soulseek audio");

  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  cache.songs[FIRST_TRACK].music = { local: "audio/missing-aaaaaaaaaaaaaaaaaaaaaa.mp3", status: "audio" };
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, "utf8");

  const result = reconcileDownloadedMedia({ cachePath, cacheRoot: root, playlistKey: PLAYLIST_KEY });
  const persisted = JSON.parse(fs.readFileSync(cachePath, "utf8"));

  assert.equal(result.status, "reconciled");
  assert.equal(result.records.length, 2);
  assert.equal(result.mappedAudioCount, 1);
  assert.equal(result.records[0].playlistImageExists, true);
  assert.equal(result.records[0].imageExists, true);
  assert.equal(result.records[0].playlistPosition, 1);
  assert.equal(persisted.songs[FIRST_TRACK].music.status, "metadata");
  assert.equal(persisted.songs[FIRST_TRACK].music.local, "");
  assert.equal(persisted.songs[SECOND_TRACK].music.status, "audio");
  assert.equal(persisted.songs[SECOND_TRACK].music.local, "audio/spotify_track_bbbbbbbbbbbbbbbbbbbbbb.flac");
  assert.equal(persisted.playlists[PLAYLIST_KEY].image.local, `artwork/playlists/${PLAYLIST_ID}-cover.jpg`);
  assert.equal(persisted.songs[FIRST_TRACK].image.local, "artwork/tracks/aaaaaaaaaaaaaaaaaaaaaa-cover.jpg");
  assert.deepEqual(persisted.songs[SECOND_TRACK].playlists.map((playlist) => playlist.uri), [PLAYLIST_KEY]);
});

test("runSldlForCache persists finalized Desktop-root files with exact schema mapping metadata", async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-desktop-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  const csvPath = path.join(cacheRoot, "Test.csv");
  const audioPath = path.join(mediaRoot, "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) });
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`);
  fs.writeFileSync(csvPath, "Track URI,Track Name,Artist Name(s),Album Name,Duration (ms)\n");
  fs.writeFileSync(audioPath, "real finalized audio");

  const result = await runSldlForCache({
    cachePath,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    dryRun: true,
    sldlBin: "sldl-test",
    credentials: { username: "test", password: "secret" }
  });
  const persisted = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const music = persisted.songs[FIRST_TRACK].music;

  assert.equal(result.mediaRoot, mediaRoot);
  assert.equal(result.audioCount, 1);
  assert.equal(music.status, "audio");
  assert.equal(music.local, path.basename(audioPath));
  assert.equal(music.localRoot, mediaRoot);
  assert.equal(music.durationMs, 1);
  assert.equal(music.size, fs.statSync(audioPath).size);
  assert.equal(music.artworkIdentity, FIRST_TRACK);
  assert.equal(music.provenance.source, "soulseek-download");
  assert.equal(music.provenance.downloader, "sldl");
  assert.equal(persisted.playlists[PLAYLIST_KEY].downloadStatus, "complete");
});

test("mapFinalizedAudioFiles maps a newly finalized non-ID filename from exact tags without scanning at Offline time", () => {
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-finalized-"));
  const filePath = path.join(mediaRoot, "Artist One - First.flac");
  fs.writeFileSync(filePath, "finalized Soulseek audio");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) });
  const result = mapFinalizedAudioFiles({
    cache,
    mediaRoot,
    trackIds: ["aaaaaaaaaaaaaaaaaaaaaa"],
    beforeSignatures: {},
    probe: () => ({
      ok: true,
      tags: { title: "First", artist: "A", album: "One" },
      durationMs: 1,
      error: ""
    })
  });
  const mapping = result.mappings.aaaaaaaaaaaaaaaaaaaaaa;

  assert.equal(result.ambiguousSongUris.length, 0);
  assert.equal(mapping.local, path.basename(filePath));
  assert.equal(mapping.localRoot, mediaRoot);
  assert.equal(mapping.durationMs, 1);
  assert.equal(mapping.provenance.source, "soulseek-download");
  assert.equal(mapping.provenance.method, "exact-title-artist");
});
