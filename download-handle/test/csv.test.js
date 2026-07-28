const assert = require("assert");
const test = require("node:test");
const { filterPlaylistCsvByTrackIds, parseCsv, playlistCsv, safeFileName } = require("../src/csv");

test("playlistCsv escapes commas and quotes in Exportify-style columns", () => {
  const csv = playlistCsv([
    {
      added_at: "2026-01-01T00:00:00Z",
      added_by: { id: "william" },
      track: {
        uri: "spotify:track:abc",
        name: 'Song, "A"',
        duration_ms: 123000,
        popularity: 42,
        explicit: false,
        artists: [{ name: "Artist One" }, { name: "Artist, Two" }],
        album: {
          name: 'Album "X"',
          release_date: "2025-12-31"
        }
      }
    }
  ]);
  assert.match(csv, /^Track URI,Track Name,Album Name,Artist Name\(s\),Release Date/m);
  assert.match(csv, /spotify:track:abc,"Song, ""A""","Album ""X""","Artist One;Artist, Two"/);
  assert.match(csv, /,123000,123,42,false,/);
});

test("safeFileName matches Exportify's playlist filename idea", () => {
  assert.equal(safeFileName('My / Playlist: "Test"'), "My_Playlist_Test");
});

test("filterPlaylistCsvByTrackIds preserves quoted metadata and selects only missing canonical identities", () => {
  const csv = playlistCsv([
    {
      track: {
        uri: "spotify:track:aaaaaaaaaaaaaaaaaaaaaa",
        name: 'Already, "Downloaded"',
        album: { name: "Existing" },
        artists: [{ name: "Artist A" }],
        duration_ms: 120000
      }
    },
    {
      track: {
        uri: "spotify:track:bbbbbbbbbbbbbbbbbbbbbb",
        name: "Missing\nTrack",
        album: { name: "Wanted" },
        artists: [{ name: "Artist B" }],
        duration_ms: 180000
      }
    }
  ]);

  const filtered = filterPlaylistCsvByTrackIds(csv, ["bbbbbbbbbbbbbbbbbbbbbb"]);
  const rows = parseCsv(filtered);
  assert.equal(rows.length, 2);
  assert.equal(rows[1][0], "spotify:track:bbbbbbbbbbbbbbbbbbbbbb");
  assert.equal(rows[1][1], "Missing\nTrack");
  assert.doesNotMatch(filtered, /aaaaaaaaaaaaaaaaaaaaaa/);
});
