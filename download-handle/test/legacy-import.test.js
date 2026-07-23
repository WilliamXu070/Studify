const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const { importLegacyDesktopMedia, matchProbeToSong } = require("../src/legacy-import");
const { applyAudioFilesToCache, buildMetadataCache } = require("../src/studify-cache");

const PLAYLIST_ID = "AbCdEfGhIjKlMnOpQrStUv";
const PLAYLIST_URI = `spotify:playlist:${PLAYLIST_ID}`;
const FIRST_URI = "spotify:track:aaaaaaaaaaaaaaaaaaaaaa";
const SECOND_URI = "spotify:track:bbbbbbbbbbbbbbbbbbbbbb";
const THIRD_URI = "spotify:track:cccccccccccccccccccccc";

function playlist() {
  return { id: PLAYLIST_ID, uri: PLAYLIST_URI, name: "Legacy", owner: { display_name: "William" }, images: [] };
}

function item(id, name, artist, album, durationMs) {
  return {
    track: {
      type: "track",
      id,
      uri: `spotify:track:${id}`,
      name,
      artists: [{ name: artist }],
      album: { name: album, images: [] },
      duration_ms: durationMs
    }
  };
}

function fixtureCache() {
  return buildMetadataCache({
    playlist: playlist(),
    items: [
      item("aaaaaaaaaaaaaaaaaaaaaa", "First Track", "Artist One", "Album One", 123000),
      item("bbbbbbbbbbbbbbbbbbbbbb", "Shared Title", "Shared Artist", "Album Two", 61000),
      item("cccccccccccccccccccccc", "Shared Title", "Shared Artist", "Album Three", 180000)
    ]
  });
}

test("matchProbeToSong prefers canonical identity and uses album and duration only as metadata tie-breakers", () => {
  const cache = fixtureCache();
  const canonical = matchProbeToSong(
    cache,
    "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac",
    { tags: { title: "Wrong" }, durationMs: 1 }
  );
  assert.equal(canonical.songUri, FIRST_URI);
  assert.equal(canonical.method, "canonical-track-id");

  const metadata = matchProbeToSong(
    cache,
    "ordinary.flac",
    { tags: { title: "Shared Title", artist: "Shared Artist", album: "Album Three" }, durationMs: 179500 }
  );
  assert.equal(metadata.songUri, THIRD_URI);
  assert.equal(metadata.method, "exact-title-artist");

  const ambiguous = matchProbeToSong(
    cache,
    "ambiguous.flac",
    { tags: { title: "Shared Title", artist: "Shared Artist" }, durationMs: null }
  );
  assert.equal(ambiguous.songUri, "");
  assert.deepEqual(ambiguous.candidates.sort(), [SECOND_URI, THIRD_URI].sort());
});

test("explicit legacy import maps unique Desktop files, degrades missing mappings, and never alters media", () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-media-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  const canonicalFile = path.join(mediaRoot, "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac");
  const taggedFile = path.join(mediaRoot, "album-three.flac");
  const ambiguousFile = path.join(mediaRoot, "ambiguous.flac");
  fs.writeFileSync(canonicalFile, "canonical audio");
  fs.writeFileSync(taggedFile, "tagged audio");
  fs.writeFileSync(ambiguousFile, "ambiguous audio");

  let cache = fixtureCache();
  cache = applyAudioFilesToCache(cache, {
    bbbbbbbbbbbbbbbbbbbbbb: {
      local: "missing.flac",
      localRoot: mediaRoot,
      status: "audio",
      provenance: { source: "old-import" }
    }
  });
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`);
  const before = Object.fromEntries(
    [canonicalFile, taggedFile, ambiguousFile].map((filePath) => [filePath, fs.readFileSync(filePath, "utf8")])
  );

  const result = importLegacyDesktopMedia({
    cacheRoot,
    cachePath,
    rootPath: mediaRoot,
    probe: (filePath) => {
      if (filePath === taggedFile) {
        return {
          ok: true,
          tags: { title: "Shared Title", artist: "Shared Artist", album: "Album Three" },
          durationMs: 180500,
          error: ""
        };
      }
      if (filePath === ambiguousFile) {
        return {
          ok: true,
          tags: { title: "Shared Title", artist: "Shared Artist" },
          durationMs: null,
          error: ""
        };
      }
      return { ok: true, tags: {}, durationMs: 123100, error: "" };
    }
  });
  const persisted = JSON.parse(fs.readFileSync(cachePath, "utf8"));

  assert.equal(result.ok, true);
  assert.equal(result.alreadyCompleted, false);
  assert.equal(result.scannedCount, 3);
  assert.equal(result.mappedCount, 2);
  assert.equal(result.ambiguousCount, 1);
  assert.equal(result.missingCount, 1);
  assert.ok(fs.existsSync(result.manifestPath));
  assert.equal(persisted.songs[FIRST_URI].music.local, path.basename(canonicalFile));
  assert.equal(persisted.songs[FIRST_URI].music.localRoot, mediaRoot);
  assert.equal(persisted.songs[FIRST_URI].music.provenance.source, "legacy-desktop-import");
  assert.equal(persisted.songs[THIRD_URI].music.local, path.basename(taggedFile));
  assert.equal(persisted.songs[SECOND_URI].music.status, "metadata");
  assert.equal(persisted.songs[SECOND_URI].music.local, "");
  assert.equal(persisted.playlists[PLAYLIST_URI].downloadStatus, "partial");
  for (const [filePath, contents] of Object.entries(before)) {
    assert.equal(fs.readFileSync(filePath, "utf8"), contents);
  }
});

test("legacy import fingerprint is idempotent and avoids reprobe when media and catalog are unchanged", () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-idempotent-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-idempotent-media-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  fs.writeFileSync(cachePath, `${JSON.stringify(fixtureCache(), null, 2)}\n`);
  fs.writeFileSync(path.join(mediaRoot, "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac"), "audio");
  let probes = 0;
  const options = {
    cacheRoot,
    cachePath,
    rootPath: mediaRoot,
    probe: () => {
      probes += 1;
      return { ok: true, tags: {}, durationMs: 123000, error: "" };
    }
  };

  const first = importLegacyDesktopMedia(options);
  const second = importLegacyDesktopMedia(options);

  assert.equal(first.alreadyCompleted, false);
  assert.equal(second.alreadyCompleted, true);
  assert.equal(second.fingerprint, first.fingerprint);
  assert.equal(probes, 1);
});
