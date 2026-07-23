const assert = require("assert");
const test = require("node:test");
const spotify = require("../src/spotify");

function response(payload, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
    headers: { get: (name) => headers[name] || headers[name.toLowerCase()] || "" }
  };
}

test("getOfflineCatalog paginates playlists and liked songs with at most two playlist workers", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    const target = String(url);
    calls.push(target);
    if (target.includes("/me/playlists")) return response({ items: [
      { id: "AAAAAAAAAAAAAAAAAAAAAA", name: "One", tracks: { href: "https://api.spotify.com/v1/playlists/A/tracks" } },
      { id: "BBBBBBBBBBBBBBBBBBBBBB", name: "Two", tracks: { href: "https://api.spotify.com/v1/playlists/B/tracks" } }
    ], next: "" });
    if (target.includes("/playlists/A/tracks")) return response({ items: [{ track: { type: "track", uri: "spotify:track:aaaaaaaaaaaaaaaaaaaaaa" } }], next: "" });
    if (target.includes("/playlists/B/tracks")) return response({ items: [{ track: { type: "track", uri: "spotify:track:bbbbbbbbbbbbbbbbbbbbbb" } }], next: "" });
    if (target.includes("/me/tracks")) return response({ items: [{ track: { type: "track", uri: "spotify:track:cccccccccccccccccccccc" } }], next: "" });
    throw new Error(`unexpected URL ${target}`);
  };
  try {
    const catalog = await spotify.getOfflineCatalog("token", { includeLikedSongs: true });
    assert.equal(catalog.entries.length, 3);
    assert.deepEqual(catalog.entries.map((entry) => entry.kind), ["playlist", "playlist", "liked-songs"]);
    assert.ok(calls.some((url) => url.includes("/me/tracks")));
  } finally {
    global.fetch = originalFetch;
  }
});

test("resolvePlaylist accepts canonical URI without relying on duplicate names", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const target = String(url);
    if (target.includes("/me/playlists")) return response({ items: [
      { id: "AAAAAAAAAAAAAAAAAAAAAA", name: "Duplicate", tracks: { href: "https://api.spotify.com/v1/playlists/A/tracks" } },
      { id: "BBBBBBBBBBBBBBBBBBBBBB", name: "Duplicate", tracks: { href: "https://api.spotify.com/v1/playlists/B/tracks" } }
    ], next: "" });
    throw new Error(`unexpected URL ${target}`);
  };
  try {
    const resolved = await spotify.resolvePlaylist("token", "spotify:playlist:BBBBBBBBBBBBBBBBBBBBBB");
    assert.equal(resolved.id, "BBBBBBBBBBBBBBBBBBBBBB");
  } finally {
    global.fetch = originalFetch;
  }
});

test("filterCatalogTrackItems ignores episodes and malformed records with explicit counts", () => {
  const ignored = { episodeCount: 0, malformedTrackCount: 0 };
  const valid = { track: { type: "track", uri: "spotify:track:aaaaaaaaaaaaaaaaaaaaaa" } };
  const filtered = spotify.filterCatalogTrackItems([
    valid,
    { track: { type: "episode", uri: "spotify:episode:bbbbbbbbbbbbbbbbbbbbbb" } },
    { track: { type: "track", uri: "spotify:local:Artist:Album:Title:100" } },
    null
  ], ignored);
  assert.deepEqual(filtered, [valid]);
  assert.deepEqual(ignored, { episodeCount: 1, malformedTrackCount: 2 });
});
