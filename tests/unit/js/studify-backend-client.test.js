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

function loadClient(fixture = {}, mode = "offline", storage = new Map(), fetchImpl = null) {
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
  if (fetchImpl) context.fetch = fetchImpl;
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

test("backend client serves schema-mapped Desktop media from the configured local media root", async () => {
  const playlistUri = "spotify:playlist:desktop";
  const songUri = "spotify:track:desktop";
  const library = cache(
    { [playlistUri]: playlist(playlistUri, "Desktop", [songUri]) },
    { [songUri]: song(songUri, "Desktop Song", [playlistUri], "Chopin/Desktop Song.mp3") }
  );
  library.songs[songUri].music.localRoot = "C:\\Users\\Fixture\\Desktop\\Spotify";
  library.songs[songUri].music.durationMs = 266200;
  library.songs[songUri].music.artworkIdentity = "spotify-image:desktop";
  const storage = new Map([[cacheKey, JSON.stringify(library)]]);
  const { client } = loadClient({
    studifyRuntimeConfig: {
      localMediaRoot: "C:\\Users\\Fixture\\Desktop\\Spotify",
      localMediaBaseUrl: "http://127.0.0.1:43879/media"
    }
  }, "offline", storage);

  const state = await client.getPlaylistState({ uri: playlistUri });
  assert.equal(state.tracks[0].localDownloadAvailable, true);
  assert.equal(state.tracks[0].localDownloadUrl, "http://127.0.0.1:43879/media/Chopin/Desktop%20Song.mp3");
  assert.equal(client.getDownloadCache().songs[songUri].music.localRoot, "C:\\Users\\Fixture\\Desktop\\Spotify");
  assert.equal(client.getDownloadCache().songs[songUri].music.durationMs, 266200);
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

test("backend client demotes retired deterministic v3 fixture audio before exposing playlist state", async () => {
  const playlistUri = "spotify:playlist:primary";
  const songUri = "spotify:track:fixture";
  const sourceCache = cache(
    { [playlistUri]: playlist(playlistUri, "Primary", [songUri]) },
    { [songUri]: song(songUri, "Former fixture", [playlistUri], "audio/studify-test-v3-fixture.mp3") }
  );
  const { client } = loadClient({ library: sourceCache });

  const state = await client.getPlaylistState({ uri: playlistUri });
  assert.equal(state.library.songs[songUri].music.local, "");
  assert.equal(state.library.songs[songUri].music.status, "metadata");
  assert.match(state.library.songs[songUri].music.error, /obsolete generated fixture/);
  assert.equal(state.tracks[0].localDownloadAvailable, false);
});

test("backend client migrates the legacy Liked Songs key during schema-v3 normalization", () => {
  const legacyUri = "studify:special:liked-songs";
  const canonicalUri = "spotify:collection:tracks";
  const songUri = "spotify:track:liked";
  const sourceCache = cache(
    { [legacyUri]: playlist(legacyUri, "Liked Songs", [songUri]) },
    { [songUri]: song(songUri, "Liked", [legacyUri]) }
  );
  const storage = new Map([[cacheKey, JSON.stringify(sourceCache)]]);
  const { client } = loadClient({}, "offline", storage);
  const normalized = client.getDownloadCache();
  assert.equal(normalized.playlists[legacyUri], undefined);
  assert.equal(normalized.playlists[canonicalUri].kind, "liked-songs");
  assert.deepEqual(JSON.parse(JSON.stringify(normalized.songs[songUri].playlists.map((entry) => entry.uri))), [canonicalUri]);
  assert.ok(JSON.parse(storage.get(cacheKey)).playlists[canonicalUri]);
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

test("backend client persists metadata then reconciles local media through production services", async () => {
  const playlistUri = "spotify:playlist:AbCdEfGhIjKlMnOpQrStUv";
  const songUri = "spotify:track:aaaaaaaaaaaaaaaaaaaaaa";
  const sourceCache = cache(
    { [playlistUri]: playlist(playlistUri, "Production Mapping", [songUri]) },
    { [songUri]: song(songUri, "Mapped Song", [playlistUri], "audio/aaaaaaaaaaaaaaaaaaaaaa.flac") }
  );
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    let payload;
    if (String(url).endsWith("/cache-import")) {
      payload = { ok: true, status: "completed", playlistCount: 1, songCount: 1 };
    } else if (String(url).endsWith("/cache/reconcile")) {
      payload = { ok: true, status: "reconciled", records: [{ sourceTrackUri: songUri, imageLocal: "artwork/tracks/a.jpg", musicLocal: "audio/aaaaaaaaaaaaaaaaaaaaaa.flac" }] };
    } else {
      payload = { ok: true, cache: sourceCache };
    }
    return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify(payload) };
  };
  const { client } = loadClient({}, "online", new Map(), fetchImpl);

  await client.persistDownloadCache(sourceCache);
  const result = await client.reconcileDownloadedMedia({ playlistUri });

  assert.equal(result.status, "reconciled");
  assert.equal(result.cacheImported, true);
  assert.equal(requests.some((request) => request.url.endsWith("/studify/cache-import")), true);
  const reconcileRequest = requests.find((request) => request.url.endsWith("/cache/reconcile"));
  assert.ok(reconcileRequest);
  assert.equal(JSON.parse(reconcileRequest.options.body).playlistKey, playlistUri);
});

test("offline catalog synchronization is online-only, single-flight, imports schema v3, and classifies playlists", async () => {
  const fullUri = "spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA";
  const partialUri = "spotify:playlist:BBBBBBBBBBBBBBBBBBBBBB";
  const emptyUri = "spotify:playlist:CCCCCCCCCCCCCCCCCCCCCC";
  const first = "spotify:track:aaaaaaaaaaaaaaaaaaaaaa";
  const second = "spotify:track:bbbbbbbbbbbbbbbbbbbbbb";
  const third = "spotify:track:cccccccccccccccccccccc";
  const catalogCache = cache(
    {
      [fullUri]: playlist(fullUri, "Full", [first]),
      [partialUri]: playlist(partialUri, "Partial", [first, second]),
      [emptyUri]: playlist(emptyUri, "Empty", [third]),
      "spotify:collection:tracks": { ...playlist("spotify:collection:tracks", "Liked Songs", [first]), kind: "liked-songs" }
    },
    {
      [first]: song(first, "One", [fullUri, partialUri, "spotify:collection:tracks"], "audio/one.flac"),
      [second]: song(second, "Two", [partialUri]),
      [third]: song(third, "Three", [emptyUri])
    }
  );
  const requests = [];
  let releaseSync;
  const syncGate = new Promise((resolve) => { releaseSync = resolve; });
  const fetchImpl = async (url) => {
    const target = String(url);
    requests.push(target);
    if (target.endsWith("/catalog/sync")) {
      await syncGate;
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, complete: true, status: "completed", playlistCount: 4, likedTrackCount: 1, trackCount: 5, catalogFingerprint: "abc", syncedAt: "2026-07-22T00:00:00Z" }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, cache: catalogCache }) };
  };
  const { client } = loadClient({}, "online", new Map(), fetchImpl);
  const firstCall = client.syncOfflineCatalog({ includeLikedSongs: true });
  const secondCall = client.syncOfflineCatalog({ includeLikedSongs: true });
  assert.equal(firstCall, secondCall);
  releaseSync();
  const result = await firstCall;
  assert.equal(result.ok, true);
  assert.equal(requests.filter((url) => url.endsWith("/catalog/sync")).length, 1);
  assert.equal(client.getOfflineCatalogState().fullPlaylistCount, 2);
  assert.equal(client.getOfflineCatalogState().partialPlaylistCount, 1);
  assert.equal(client.getOfflineCatalogState().emptyPlaylistCount, 1);
  client.setMode("offline");
  const skipped = await client.syncOfflineCatalog();
  assert.equal(skipped.skipped, true);
  assert.equal(requests.filter((url) => url.endsWith("/catalog/sync")).length, 1);
});

test("background catalog synchronization stays disabled unless explicitly auto-sync enabled", async () => {
  const requests = [];
  const fetchImpl = async (url) => {
    requests.push(String(url));
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
  };
  const { client } = loadClient({
    studifyRuntimeConfig: {
      offlineCatalogSync: true,
      offlineCatalogAutoSync: false
    }
  }, "online", new Map(), fetchImpl);

  assert.equal(requests.some((url) => url.endsWith("/catalog/sync") || url.endsWith("/cache/reconcile")), false);
  assert.equal(client.getOfflineCatalogState().autoSyncEnabled, false);
  client.setMode("offline");
  client.setMode("online");
  assert.equal(
    requests.some((url) => url.endsWith("/catalog/sync") || url.endsWith("/cache/reconcile")),
    false,
    "mode transitions must not auto-sync or reconcile"
  );
});

test("Soulseek bootstrap preserves structured non-2xx failure codes", async () => {
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.endsWith("/soulseek/bootstrap")) {
      return {
        ok: false,
        status: 503,
        statusText: "Service Unavailable",
        text: async () => JSON.stringify({
          ok: false,
          status: "failed",
          mode: "managed",
          toolState: "ready",
          identityState: "managed_identity_unsupported",
          ready: false,
          lastErrorCode: "managed_identity_unsupported",
          error: "Automatic identity creation is unavailable."
        })
      };
    }
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      text: async () => JSON.stringify({
        ok: true,
        status: "idle",
        mode: "managed",
        toolState: "missing",
        identityState: "missing",
        ready: false,
        lastErrorCode: ""
      })
    };
  };
  const { client } = loadClient({}, "online", new Map(), fetchImpl);
  const result = await client.bootstrapSoulseek();

  assert.equal(result.ready, false);
  assert.equal(result.lastErrorCode, "managed_identity_unsupported");
  assert.equal(result.identityState, "managed_identity_unsupported");
  assert.match(result.lastError, /Automatic identity creation/);
});

test("playlist download polls queued jobs through progress and imports terminal schema v3", async () => {
  const playlistUri = "spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA";
  const requests = [];
  let statusReads = 0;
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    requests.push({ target, options });
    let status = 200;
    let payload;
    if (target.endsWith("/soulseek/status")) {
      payload = {
        ok: true,
        status: "ready",
        mode: "prepared",
        toolState: "ready",
        identityState: "ready",
        ready: true,
        lastErrorCode: ""
      };
    } else if (target.endsWith("/download")) {
      status = 202;
      payload = { ok: false, jobId: "job-1", status: "queued", phase: "queued" };
    } else if (target.includes("/download/status?id=job-1")) {
      statusReads += 1;
      payload = statusReads === 1
        ? { ok: false, jobId: "job-1", status: "downloading", phase: "downloading" }
        : {
          ok: true,
          jobId: "job-1",
          status: "completed",
          phase: "completed",
          trackCount: 1,
          audioCount: 1,
          schemaVersion: 3
        };
    } else if (target.endsWith("/cache")) {
      payload = { ok: true, cache: cache({}, {}) };
    } else {
      throw new Error(`Unexpected request: ${target}`);
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 202 ? "Accepted" : "OK",
      text: async () => JSON.stringify(payload)
    };
  };
  const { client } = loadClient({
    studifyRuntimeConfig: {
      downloadLimit: 1,
      downloadAudio: true
    }
  }, "online", new Map(), fetchImpl);

  const result = await client.startDownload({
    playlist: { uri: playlistUri, name: "Authorized Canary" }
  });

  assert.equal(result.status, "completed");
  assert.equal(result.audioCount, 1);
  assert.equal(statusReads, 2);
  const post = requests.find((request) => request.target.endsWith("/download"));
  assert.ok(post);
  const submitted = JSON.parse(post.options.body);
  assert.equal(submitted.playlistRef, playlistUri);
  assert.equal(submitted.limit, 1);
  assert.equal(client.getDownloadJobState().lastError, "");
  assert.equal(client.getSoulseekAuthState().status, "ready");
});

test("terminal download-job errors retain stable service codes in client state", async () => {
  const playlistUri = "spotify:playlist:BBBBBBBBBBBBBBBBBBBBBB";
  const fetchImpl = async (url) => {
    const target = String(url);
    let status = 200;
    let payload;
    if (target.endsWith("/soulseek/status")) {
      payload = { ok: true, status: "ready", toolState: "ready", identityState: "ready", ready: true };
    } else if (target.endsWith("/download")) {
      status = 202;
      payload = { ok: false, jobId: "job-failed", status: "queued", phase: "queued" };
    } else if (target.includes("/download/status?id=job-failed")) {
      payload = {
        ok: false,
        jobId: "job-failed",
        status: "failed",
        phase: "failed",
        lastErrorCode: "managed_identity_unsupported",
        error: "Automatic identity creation is unavailable."
      };
    } else {
      throw new Error(`Unexpected request: ${target}`);
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 202 ? "Accepted" : "OK",
      text: async () => JSON.stringify(payload)
    };
  };
  const { client } = loadClient({
    studifyRuntimeConfig: { downloadAudio: true }
  }, "online", new Map(), fetchImpl);
  const result = await client.startDownload({
    playlist: { uri: playlistUri, name: "Authorized Canary" }
  });

  assert.equal(result.status, "failed");
  assert.equal(result.lastErrorCode, "managed_identity_unsupported");
  assert.equal(client.getDownloadJobState().lastError, "Automatic identity creation is unavailable.");
  assert.equal(client.getSoulseekAuthState().lastErrorCode, "managed_identity_unsupported");
});

test("audio-incomplete jobs remain visible and retryable after cache import", async () => {
  const playlistUri = "spotify:playlist:CCCCCCCCCCCCCCCCCCCCCC";
  const fetchImpl = async (url) => {
    const target = String(url);
    let status = 200;
    let payload;
    if (target.endsWith("/soulseek/status")) {
      payload = { ok: true, status: "ready", toolState: "ready", identityState: "ready", ready: true };
    } else if (target.endsWith("/download")) {
      status = 202;
      payload = { ok: false, jobId: "job-incomplete", status: "queued", phase: "queued" };
    } else if (target.includes("/download/status?id=job-incomplete")) {
      payload = {
        ok: false,
        jobId: "job-incomplete",
        status: "audio_incomplete",
        phase: "audio_incomplete",
        lastErrorCode: "audio_incomplete",
        error: "No genuine audio mapping was finalized."
      };
    } else if (target.endsWith("/cache")) {
      payload = { ok: true, cache: cache({}, {}) };
    } else {
      throw new Error(`Unexpected request: ${target}`);
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 202 ? "Accepted" : "OK",
      text: async () => JSON.stringify(payload)
    };
  };
  const { client } = loadClient({
    studifyRuntimeConfig: { downloadAudio: true }
  }, "online", new Map(), fetchImpl);
  const result = await client.startDownload({
    playlist: { uri: playlistUri, name: "Authorized Canary" }
  });

  assert.equal(result.status, "audio_incomplete");
  assert.equal(result.lastErrorCode, "audio_incomplete");
  assert.equal(client.getDownloadJobState().lastError, "No genuine audio mapping was finalized.");
  assert.equal(client.getSoulseekAuthState().status, "ready");
  assert.equal(client.getSoulseekAuthState().ready, true);
  assert.equal(client.getSoulseekAuthState().toolState, "ready");
  assert.equal(client.getSoulseekAuthState().identityState, "ready");
  assert.equal(client.getSoulseekAuthState().lastErrorCode, "");
});
