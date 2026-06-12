const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const {
  buildDiscoveryManifest,
  expectedCountForPlaylist,
  manifestToCsv,
  writeDiscoveryFiles
} = require("../src/discovery-manifest");

const PLAYLIST_ID = "AbCdEfGhIjKlMnOpQrStUv";
const PLAYLIST_URI = `spotify:playlist:${PLAYLIST_ID}`;

function mockPlaylist(name = "Kale") {
  return {
    id: PLAYLIST_ID,
    uri: PLAYLIST_URI,
    href: `https://api.spotify.com/v1/playlists/${PLAYLIST_ID}`,
    name,
    owner: { display_name: "William" },
    external_urls: { spotify: `https://open.spotify.com/playlist/${PLAYLIST_ID}` }
  };
}

function mockItem(id, name, position) {
  return {
    added_at: `2026-01-${String(position).padStart(2, "0")}T00:00:00Z`,
    added_by: { id: "william" },
    track: {
      type: "track",
      id,
      uri: `spotify:track:${id}`,
      name,
      duration_ms: 123000 + position,
      external_ids: { isrc: `USRC1760783${position}` },
      artists: [{ name: "Artist One" }, { name: "Artist Two" }],
      album: { name: "Album One" }
    }
  };
}

test("expectedCountForPlaylist defaults Kale to 208", () => {
  assert.equal(expectedCountForPlaylist("Kale", 0), 208);
  assert.equal(expectedCountForPlaylist("kale", 0), 208);
  assert.equal(expectedCountForPlaylist("Test", 3), 3);
  assert.equal(expectedCountForPlaylist("Test", 0), 0);
});

test("buildDiscoveryManifest preserves Spotify identity and marks every track pending_search", () => {
  const result = buildDiscoveryManifest({
    playlist: mockPlaylist("Test"),
    items: [
      mockItem("aaaaaaaaaaaaaaaaaaaaaa", "First", 1),
      mockItem("bbbbbbbbbbbbbbbbbbbbbb", "Second", 2)
    ],
    expectedTrackCount: 2
  });

  assert.equal(result.validation.ok, true);
  assert.equal(result.manifest.playlistUri, PLAYLIST_URI);
  assert.equal(result.manifest.trackCount, 2);
  assert.deepEqual(result.manifest.tracks.map((track) => track.spotifyTrackId), [
    "aaaaaaaaaaaaaaaaaaaaaa",
    "bbbbbbbbbbbbbbbbbbbbbb"
  ]);
  assert.deepEqual(result.report.discovery.map((track) => track.status), ["pending_search", "pending_search"]);
  assert.equal(result.report.discovery[0].acceptedCandidate, null);
  assert.deepEqual(result.report.discovery[0].candidates, []);
});

test("buildDiscoveryManifest fails when Kale does not resolve to 208 source rows", () => {
  const result = buildDiscoveryManifest({
    playlist: mockPlaylist("Kale"),
    items: [mockItem("aaaaaaaaaaaaaaaaaaaaaa", "First", 1)]
  });

  assert.equal(result.validation.ok, false);
  assert.equal(result.validation.expectedTrackCount, 208);
  assert.ok(result.validation.failures.includes("track_count_expected_208_actual_1"));
});

test("buildDiscoveryManifest fails duplicate Spotify track ids", () => {
  const result = buildDiscoveryManifest({
    playlist: mockPlaylist("Test"),
    items: [
      mockItem("aaaaaaaaaaaaaaaaaaaaaa", "First", 1),
      mockItem("aaaaaaaaaaaaaaaaaaaaaa", "First again", 2)
    ],
    expectedTrackCount: 2
  });

  assert.equal(result.validation.ok, false);
  assert.ok(result.validation.failures.includes("duplicate_track_ids_aaaaaaaaaaaaaaaaaaaaaa"));
});

test("buildDiscoveryManifest keeps unavailable rows and fails them explicitly", () => {
  const result = buildDiscoveryManifest({
    playlist: mockPlaylist("Test"),
    items: [
      mockItem("aaaaaaaaaaaaaaaaaaaaaa", "First", 1),
      { added_at: "2026-01-02T00:00:00Z", track: null }
    ],
    expectedTrackCount: 2
  });

  assert.equal(result.manifest.trackCount, 2);
  assert.equal(result.manifest.tracks[1].sourceStatus, "missing_track");
  assert.equal(result.validation.ok, false);
  assert.ok(result.validation.failures.includes("missing_track_ids_at_positions_2"));
  assert.ok(result.validation.failures.includes("non_spotify_rows_2:missing_track"));
});

test("manifestToCsv matches JSON row order", () => {
  const result = buildDiscoveryManifest({
    playlist: mockPlaylist("Test"),
    items: [
      mockItem("aaaaaaaaaaaaaaaaaaaaaa", "First", 1),
      mockItem("bbbbbbbbbbbbbbbbbbbbbb", "Second", 2)
    ],
    expectedTrackCount: 2
  });
  const csv = manifestToCsv(result.manifest);

  const firstIndex = csv.indexOf("spotify:track:aaaaaaaaaaaaaaaaaaaaaa");
  const secondIndex = csv.indexOf("spotify:track:bbbbbbbbbbbbbbbbbbbbbb");
  assert.ok(firstIndex > 0);
  assert.ok(secondIndex > firstIndex);
});

test("writeDiscoveryFiles writes manifest json, manifest csv, and report json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studify-discovery-"));
  const result = buildDiscoveryManifest({
    playlist: mockPlaylist("Test"),
    items: [mockItem("aaaaaaaaaaaaaaaaaaaaaa", "First", 1)],
    expectedTrackCount: 1
  });
  const files = writeDiscoveryFiles({
    manifest: result.manifest,
    report: result.report,
    exportsDir: dir
  });

  assert.equal(files.manifestCsvRowCount, 1);
  assert.equal(files.reportPendingSearchCount, 1);
  assert.ok(fs.existsSync(files.manifestJsonPath));
  assert.ok(fs.existsSync(files.manifestCsvPath));
  assert.ok(fs.existsSync(files.reportJsonPath));
});
