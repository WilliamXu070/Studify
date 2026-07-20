const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const sourcePath = path.resolve(process.cwd(), "labs/spotx-lab/helpers/js-helper/studify/backendClient.js");
const source = fs.readFileSync(sourcePath, "utf8");
const cacheKey = "studify.playlistDownloadCache.v1";

function song(uri, name, playlistUris, local = "") {
  return {
    uri,
    id: uri.split(":").pop(),
    name,
    authors: ["Fixture Artist"],
    album: "Fixture Album",
    image: { local: `artwork/${name}.jpg`, remote: "", candidates: [] },
    music: { local, status: local ? "audio" : "metadata" },
    lengthMs: 123000,
    lengthText: "2:03",
    playlists: playlistUris.map((playlistUri, index) => ({ uri: playlistUri, name: playlistUri.split(":").pop(), position: index + 1 }))
  };
}

function playlist(uri, name, songUris) {
  return {
    uri,
    id: uri.split(":").pop(),
    name,
    owner: "Fixture Owner",
    image: { local: `artwork/${name}.jpg`, remote: "", candidates: [] },
    tracks: songUris.map((songUri, index) => ({ uri: songUri, position: index + 1, dateAdded: `2026-01-0${index + 1}`, dateAddedTimestamp: index + 1 }))
  };
}

function cache(playlists, songs) {
  return { schemaVersion: 3, updatedAt: "2026-06-07T21:40:15.750Z", playlists, songs };
}

function loadClient(fixture = {}, mode = "offline", storage = new Map()) {
  const context = {
    window: null,
    URL,
    Promise,
    __studifyEmbeddedFixture: fixture,
    localStorage: {
      getItem(key) { return storage.get(key) || null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); }
    },
    sessionStorage: { getItem() { return null; }, setItem() {} },
    __studifyModeStore: {
      mode,
      get() { return this.mode; },
      set(nextMode) { this.mode = nextMode === "offline" ? "offline" : "online"; return this.mode; }
    },
    CustomEvent: class CustomEvent { constructor(type, options) { this.type = type; this.detail = options && options.detail; } },
    dispatchEvent() {},
    setTimeout(callback) { callback(); return 1; }
  };
  context.window = context;
  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);
  return { client: context.__studifyBackendClient, storage };
}

test("backend client materializes canonical v3 fixture data for native playback", async () => {
  const playlistUri = "spotify:playlist:primary";
  const songUri = "spotify:track:small";
  const library = cache(
    { [playlistUri]: playlist(playlistUri, "Primary", [songUri]) },
    { [songUri]: song(songUri, "Small Song", [playlistUri], "audio/small.mp3") }
  );
  const { client } = loadClient({ library });
  const state = await client.getPlaylistState({ name: "primary" });

  assert.equal(state.seeded, true);
  assert.equal(state.library.schemaVersion, 3);
  assert.equal(state.playlist.name, "Primary");
  assert.equal(state.playlist.imageUrl, "http://127.0.0.1:43879/media-cache/artwork/Primary.jpg");
  assert.equal(state.tracks[0].title, "Small Song");
  assert.equal(state.tracks[0].artists, "Fixture Artist");
  assert.equal(state.tracks[0].localDownloadUrl, "http://127.0.0.1:43879/media-cache/audio/small.mp3");
  assert.equal(state.tracks[0].localDownloadAvailable, true);
  assert.equal("localDownloadFile" in state.tracks[0], false);
  assert.equal("localFilePath" in state.tracks[0], false);
  assert.deepEqual(JSON.parse(JSON.stringify(state.library.playlists[playlistUri].tracks)), [{
    uri: songUri,
    position: 1,
    dateAdded: "2026-01-01",
    dateAddedTimestamp: 1,
    addedBy: ""
  }]);
  assert.equal(state.library.songs[songUri].music.local, "audio/small.mp3");
  assert.equal(client.getDownloadCache().schemaVersion, 3);
  const listed = client.getPlaylists()[0];
  assert.deepEqual(JSON.parse(JSON.stringify(listed.tracks)), JSON.parse(JSON.stringify(state.library.playlists[playlistUri].tracks)));
  assert.equal("trackRefs" in listed, false);
  assert.equal("trackKeys" in listed, false);
});

test("backend client rejects v1 and v2 browser caches instead of migrating them", () => {
  for (const schemaVersion of [1, 2]) {
    const storage = new Map([[cacheKey, JSON.stringify({ schemaVersion, playlists: {}, songs: {} })]]);
    const { client } = loadClient({}, "offline", storage);
    const result = client.getDownloadCache();
    assert.equal(result.schemaVersion, 3);
    assert.equal(Object.keys(result.playlists).length, 0);
    assert.equal(client.importDownloadCache({ schemaVersion, playlists: {}, songs: {} }), false);
    assert.equal(client.getDownloadJobState().lastError, "unsupported-cache-schema");
  }
});

test("backend client rejects malformed objects that only claim schema v3", () => {
  const { client } = loadClient();
  assert.equal(client.importDownloadCache({
    schemaVersion: 3,
    playlists: { broken: { uri: "spotify:playlist:broken", tracks: [{ position: 1 }] } },
    songs: {}
  }), false);
});

test("backend client imports and persists only normalized canonical v3", () => {
  const playlistUri = "spotify:playlist:primary";
  const songUri = "spotify:track:one";
  const sourceCache = cache(
    { ignoredKey: playlist(playlistUri, "Primary", [songUri]) },
    { ignoredKey: song(songUri, "One", [playlistUri]) }
  );
  const { client, storage } = loadClient();

  assert.equal(client.importDownloadCache(sourceCache), true);
  const persisted = JSON.parse(storage.get(cacheKey));
  assert.equal(persisted.schemaVersion, 3);
  assert.deepEqual(Object.keys(persisted.playlists), [playlistUri]);
  assert.deepEqual(Object.keys(persisted.songs), [songUri]);
  assert.equal("downloads" in persisted, false);
  assert.equal("songPlaylists" in persisted, false);
  assert.deepEqual(persisted.playlists[playlistUri].tracks.map((ref) => ref.uri), [songUri]);
  assert.equal(persisted.songs[songUri].music.status, "metadata");
});

test("backend client keeps playlists isolated while sharing global song audio", async () => {
  const primaryUri = "spotify:playlist:primary";
  const secondaryUri = "spotify:playlist:secondary";
  const sharedUri = "spotify:track:shared";
  const storage = new Map([[cacheKey, JSON.stringify(cache(
    {
      [primaryUri]: playlist(primaryUri, "Primary", [sharedUri]),
      [secondaryUri]: playlist(secondaryUri, "Secondary", [sharedUri])
    },
    { [sharedUri]: song(sharedUri, "Shared Song", [primaryUri, secondaryUri], "audio/shared.mp3") }
  ))]]);
  const { client } = loadClient({}, "offline", storage);

  const primary = await client.getPlaylistState({ uri: primaryUri });
  const secondary = await client.getPlaylistState({ name: "secondary" });
  assert.equal(primary.playlist.name, "Primary");
  assert.equal(secondary.playlist.name, "Secondary");
  assert.equal(primary.tracks[0].localDownloadUrl, secondary.tracks[0].localDownloadUrl);
  assert.equal(client.getPlaylists().length, 2);
});

test("backend client overlays embedded audio onto the live Spotify playlist identity", async () => {
  const livePlaylistUri = "spotify:playlist:live-primary";
  const liveSongUri = "spotify:track:live-small";
  const fixturePlaylistUri = "playlist:primary-capture";
  const fixtureSongUri = "track:captured-small";
  const storage = new Map([[cacheKey, JSON.stringify(cache(
    { [livePlaylistUri]: playlist(livePlaylistUri, "Primary", [liveSongUri]) },
    { [liveSongUri]: song(liveSongUri, "Small Song", [livePlaylistUri]) }
  ))]]);
  const library = cache(
    { [fixturePlaylistUri]: playlist(fixturePlaylistUri, "Primary", [fixtureSongUri]) },
    { [fixtureSongUri]: song(fixtureSongUri, "Small Song", [fixturePlaylistUri], "audio/small.mp3") }
  );
  const { client } = loadClient({ library }, "offline", storage);

  const state = await client.getPlaylistState({ uri: livePlaylistUri });
  assert.equal(state.playlist.uri, livePlaylistUri);
  assert.equal(state.tracks[0].uri, liveSongUri);
  assert.equal(state.tracks[0].localDownloadAvailable, true);
  assert.equal(state.tracks[0].localDownloadUrl, "http://127.0.0.1:43879/media-cache/audio/small.mp3");
  assert.equal(client.getPlaylists().length, 1);
  assert.equal(JSON.parse(storage.get(cacheKey)).songs[liveSongUri].music.status, "audio");
});

test("backend client returns an empty unavailable state for unknown selections", async () => {
  const { client } = loadClient();
  const state = await client.getPlaylistState({ name: "Missing" });
  assert.equal(state.seeded, false);
  assert.equal(state.playlist.name, "Missing");
  assert.equal(state.tracks.length, 0);
});
