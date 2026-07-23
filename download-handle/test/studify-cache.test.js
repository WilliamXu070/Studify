const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const {
  applyAudioFilesToCache,
  buildMetadataCache,
  mergeStudifyCaches,
  migrateToV3,
  readAndMigrateStudifyCache,
  writeCatalogCache,
  writeStudifyCache
} = require("../src/studify-cache");

const PLAYLIST_ID = "AbCdEfGhIjKlMnOpQrStUv";
const PLAYLIST_KEY = `spotify:playlist:${PLAYLIST_ID}`;
const FIRST_TRACK = "spotify:track:aaaaaaaaaaaaaaaaaaaaaa";
const SECOND_TRACK = "spotify:track:bbbbbbbbbbbbbbbbbbbbbb";
const REMOVED_TRACK = "spotify:track:cccccccccccccccccccccc";

function mockPlaylist() {
  return {
    id: PLAYLIST_ID,
    uri: PLAYLIST_KEY,
    name: "Test",
    external_urls: { spotify: `https://open.spotify.com/playlist/${PLAYLIST_ID}` },
    owner: { display_name: "William" },
    images: [{ url: "https://images.example/playlist.jpg", width: 640, height: 640 }]
  };
}

function mockItems() {
  return [
    {
      added_at: "2026-01-01T00:00:00Z",
      added_by: { id: "william" },
      track: {
        type: "track",
        id: "aaaaaaaaaaaaaaaaaaaaaa",
        uri: FIRST_TRACK,
        name: "First Track",
        duration_ms: 123000,
        explicit: false,
        external_urls: { spotify: "https://open.spotify.com/track/aaaaaaaaaaaaaaaaaaaaaa" },
        artists: [{ name: "Artist One" }],
        album: {
          name: "Album One",
          uri: "spotify:album:one",
          images: [{ url: "https://images.example/album-one.jpg", width: 640, height: 640 }]
        }
      }
    },
    {
      added_at: "2026-01-02T00:00:00Z",
      track: {
        type: "track",
        id: "bbbbbbbbbbbbbbbbbbbbbb",
        uri: SECOND_TRACK,
        name: "Second Track",
        duration_ms: 61000,
        artists: [{ name: "Artist Two" }],
        album: {
          name: "Album Two",
          images: [{ url: "https://images.example/album-two.jpg", width: 300, height: 300 }]
        }
      }
    }
  ];
}

test("buildMetadataCache creates schema v3 playlist order and deduped global songs", () => {
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });

  assert.equal(cache.schemaVersion, 3);
  assert.equal(cache.playlists[PLAYLIST_KEY].name, "Test");
  assert.deepEqual(cache.playlists[PLAYLIST_KEY].tracks.map((track) => track.uri), [FIRST_TRACK, SECOND_TRACK]);
  assert.equal(cache.songs[FIRST_TRACK].name, "First Track");
  assert.deepEqual(cache.songs[FIRST_TRACK].authors, ["Artist One"]);
  assert.equal(cache.songs[FIRST_TRACK].music.status, "metadata");
  assert.equal(cache.songs[FIRST_TRACK].music.local, "");
  assert.deepEqual(cache.songs[FIRST_TRACK].playlists.map((playlist) => playlist.uri), [PLAYLIST_KEY]);
});

test("mergeStudifyCaches preserves existing audio and does not duplicate memberships", () => {
  const incoming = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const existing = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) });
  existing.songs[FIRST_TRACK].music = {
    status: "audio",
    local: "audio/aaaaaaaaaaaaaaaaaaaaaa.mp3"
  };
  existing.songs[FIRST_TRACK].playlists.push({
    uri: PLAYLIST_KEY,
    name: "Test",
    position: 99,
    dateAdded: "stale"
  });

  const merged = mergeStudifyCaches(existing, incoming);
  assert.equal(merged.songs[FIRST_TRACK].music.status, "audio");
  assert.equal(merged.songs[FIRST_TRACK].music.local, "audio/aaaaaaaaaaaaaaaaaaaaaa.mp3");
  assert.equal(merged.songs[FIRST_TRACK].playlists.filter((playlist) => playlist.uri === PLAYLIST_KEY).length, 1);
  assert.equal(merged.songs[FIRST_TRACK].playlists[0].position, 1);
  assert.equal(merged.playlists[PLAYLIST_KEY].tracks.length, 2);
});

test("migrateToV3 collapses old v2 duplicate fallback song when Spotify URI exists", () => {
  const oldCache = {
    schemaVersion: 2,
    playlists: {
      [PLAYLIST_KEY.toLowerCase()]: {
        key: PLAYLIST_KEY.toLowerCase(),
        uri: PLAYLIST_KEY.toLowerCase(),
        name: "Test",
        trackRefs: [
          { songKey: "fallback:first-track:artist-one:2-03", position: 1 }
        ]
      }
    },
    songs: {
      "fallback:first-track:artist-one:2-03": {
        songKey: "fallback:first-track:artist-one:2-03",
        title: "First Track",
        artists: ["Artist One"],
        durationMs: 123000
      },
      [FIRST_TRACK]: {
        songKey: FIRST_TRACK,
        uri: FIRST_TRACK,
        title: "First Track",
        artists: ["Artist One"],
        durationMs: 123000
      }
    },
    songPlaylists: {
      "fallback:first-track:artist-one:2-03": [{ playlistKey: PLAYLIST_KEY.toLowerCase(), playlistName: "Test", position: 1 }],
      [FIRST_TRACK]: [{ playlistKey: PLAYLIST_KEY, playlistName: "Test", position: 1 }]
    },
    downloads: {}
  };

  const migrated = mergeStudifyCaches(oldCache, buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) }));
  assert.equal(migrated.schemaVersion, 3);
  assert.equal(Object.keys(migrated.songs).filter((key) => key.includes("first-track")).length, 0);
  assert.ok(migrated.songs[FIRST_TRACK]);
  assert.equal(migrated.songs[FIRST_TRACK].playlists.filter((playlist) => playlist.uri === PLAYLIST_KEY).length, 1);
  assert.deepEqual(Object.keys(migrated.playlists).filter((key) => key.toLowerCase() === PLAYLIST_KEY.toLowerCase()), [PLAYLIST_KEY]);
});

test("writeStudifyCache writes schema v3 JSON and relative artwork paths under cache root", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-cache-"));
  const result = await writeStudifyCache({
    playlist: mockPlaylist(),
    items: mockItems().slice(0, 1),
    cacheRoot: root,
    downloader: async (url, destinationBase) => {
      const filePath = `${destinationBase}.jpg`;
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, `mock image for ${url}`);
      return filePath;
    }
  });

  assert.equal(result.trackCount, 1);
  assert.equal(result.artworkDownloadedCount, 2);
  assert.ok(fs.existsSync(result.cachePath));
  assert.ok(fs.existsSync(path.join(root, "media")));

  const parsed = JSON.parse(fs.readFileSync(result.cachePath, "utf8"));
  const playlist = parsed.playlists[result.playlistKey];
  const song = parsed.songs[FIRST_TRACK];
  assert.equal(parsed.schemaVersion, 3);
  assert.equal(playlist.tracks.length, 1);
  assert.match(playlist.image.local, /^artwork\/playlists\//);
  assert.match(song.image.local, /^artwork\/tracks\//);
  assert.equal(song.image.remote, "https://images.example/album-one.jpg");
});

test("writeStudifyCache preserves existing playlists, memberships, and same-song audio", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-cache-"));
  const cachePath = path.join(root, "studify-cache.json");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify({
    schemaVersion: 3,
    updatedAt: "old",
    playlists: {
      "spotify:playlist:kale": {
        uri: "spotify:playlist:kale",
        id: "kale",
        name: "Kale",
        owner: "",
        image: { local: "", remote: "", candidates: [] },
        tracks: [{ uri: "kale-track-1", position: 1 }]
      },
      [PLAYLIST_KEY]: {
        uri: PLAYLIST_KEY,
        id: PLAYLIST_ID,
        name: "Test",
        owner: "",
        image: { local: "", remote: "", candidates: [] },
        tracks: [{ uri: FIRST_TRACK, position: 1 }]
      }
    },
    songs: {
      "kale-track-1": {
        uri: "kale-track-1",
        id: "kale-track-1",
        name: "Dreams",
        authors: ["Fleetwood Mac"],
        image: { local: "", remote: "", candidates: [] },
        music: { local: "", status: "metadata" },
        playlists: [{ uri: "spotify:playlist:kale", name: "Kale", position: 1 }]
      },
      [FIRST_TRACK]: {
        uri: FIRST_TRACK,
        id: "aaaaaaaaaaaaaaaaaaaaaa",
        name: "First Track",
        authors: ["Artist One"],
        image: { local: "", remote: "", candidates: [] },
        music: { local: "audio/aaaaaaaaaaaaaaaaaaaaaa.mp3", status: "audio" },
        playlists: [{ uri: PLAYLIST_KEY, name: "Test", position: 1 }]
      }
    }
  }, null, 2));

  const result = await writeStudifyCache({
    playlist: mockPlaylist(),
    items: mockItems(),
    cacheRoot: root,
    downloader: async (url, destinationBase) => {
      const filePath = `${destinationBase}.jpg`;
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, `mock image for ${url}`);
      return filePath;
    }
  });

  const parsed = JSON.parse(fs.readFileSync(result.cachePath, "utf8"));
  assert.deepEqual(Object.keys(parsed.playlists).sort(), [PLAYLIST_KEY, "spotify:playlist:kale"].sort());
  assert.deepEqual(Object.keys(parsed.songs).sort(), [FIRST_TRACK, SECOND_TRACK, "kale-track-1"].sort());
  assert.deepEqual(parsed.playlists["spotify:playlist:kale"].tracks.map((track) => track.uri), ["kale-track-1"]);
  assert.equal(parsed.songs["kale-track-1"].playlists.filter((playlist) => playlist.uri === "spotify:playlist:kale").length, 1);
  assert.equal(parsed.songs[FIRST_TRACK].music.status, "audio");
  assert.equal(parsed.songs[FIRST_TRACK].music.local, "audio/aaaaaaaaaaaaaaaaaaaaaa.mp3");
  assert.equal(parsed.songs[SECOND_TRACK].music.status, "metadata");
  assert.equal(parsed.songs[FIRST_TRACK].playlists.filter((playlist) => playlist.uri === PLAYLIST_KEY).length, 1);
  assert.equal(result.songCount, 3);
});

test("applyAudioFilesToCache marks matching schema v3 songs as audio", () => {
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const updated = applyAudioFilesToCache(cache, {
    aaaaaaaaaaaaaaaaaaaaaa: "audio/aaaaaaaaaaaaaaaaaaaaaa.mp3"
  });
  assert.equal(updated.songs[FIRST_TRACK].music.status, "audio");
  assert.equal(updated.songs[FIRST_TRACK].music.local, "audio/aaaaaaaaaaaaaaaaaaaaaa.mp3");
  assert.equal(updated.songs[SECOND_TRACK].music.status, "metadata");
});

test("schema v3 preserves rich Desktop mappings and derives playlist download classifications", () => {
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const mapped = applyAudioFilesToCache(cache, {
    aaaaaaaaaaaaaaaaaaaaaa: {
      local: "Artist One/First Track.flac",
      localRoot: "C:/Users/William/Desktop/Spotify",
      status: "audio",
      duration: 123,
      durationMs: 123000,
      size: 456789,
      mtime: "2026-07-22T12:00:00.000Z",
      mtimeMs: 1784721600000,
      artworkIdentity: FIRST_TRACK,
      provenance: {
        source: "soulseek-download",
        downloader: "sldl",
        importedAt: "2026-07-22T12:00:00.000Z"
      }
    }
  });

  assert.equal(mapped.playlists[PLAYLIST_KEY].downloadStatus, "partial");
  assert.equal(mapped.playlists[PLAYLIST_KEY].trackCount, 2);
  assert.equal(mapped.playlists[PLAYLIST_KEY].downloadedTrackCount, 1);
  assert.equal(mapped.playlists[PLAYLIST_KEY].unavailableTrackCount, 1);
  assert.deepEqual(mapped.songs[FIRST_TRACK].music, {
    local: "Artist One/First Track.flac",
    localRoot: "C:/Users/William/Desktop/Spotify",
    status: "audio",
    duration: 123,
    durationMs: 123000,
    size: 456789,
    mtime: "2026-07-22T12:00:00.000Z",
    mtimeMs: 1784721600000,
    artworkIdentity: FIRST_TRACK,
    provenance: {
      source: "soulseek-download",
      downloader: "sldl",
      importedAt: "2026-07-22T12:00:00.000Z"
    },
    error: ""
  });

  const roundTrip = migrateToV3(JSON.parse(JSON.stringify(mapped)));
  assert.deepEqual(roundTrip.songs[FIRST_TRACK].music, mapped.songs[FIRST_TRACK].music);
  assert.equal(roundTrip.playlists[PLAYLIST_KEY].downloadStatus, "partial");
});

test("shared songs keep one media mapping and every playlist membership", () => {
  const first = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const secondPlaylist = {
    ...mockPlaylist(),
    id: "ZyXwVuTsRqPoNmLkJiHgFe",
    uri: "spotify:playlist:ZyXwVuTsRqPoNmLkJiHgFe",
    name: "Shared"
  };
  const second = buildMetadataCache({ playlist: secondPlaylist, items: mockItems().slice(0, 1) });
  const merged = mergeStudifyCaches(first, second);
  const mapped = applyAudioFilesToCache(merged, {
    aaaaaaaaaaaaaaaaaaaaaa: {
      local: "shared.flac",
      localRoot: "C:/Users/William/Desktop/Spotify",
      provenance: { source: "legacy-desktop-import" }
    }
  });

  assert.equal(Object.keys(mapped.songs).filter((uri) => uri === FIRST_TRACK).length, 1);
  assert.deepEqual(
    mapped.songs[FIRST_TRACK].playlists.map((membership) => membership.uri).sort(),
    [PLAYLIST_KEY, secondPlaylist.uri].sort()
  );
  assert.equal(mapped.playlists[PLAYLIST_KEY].downloadStatus, "partial");
  assert.equal(mapped.playlists[secondPlaylist.uri].downloadStatus, "complete");
  assert.equal(mapped.songs[FIRST_TRACK].music.local, "shared.flac");
});

test("readAndMigrateStudifyCache atomically migrates v2 once and preserves backup, order, memberships, artwork, and audio", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-cache-v2-"));
  const cachePath = path.join(root, "studify-cache.json");
  const source = {
    schemaVersion: 2,
    updatedAt: "2026-01-01T00:00:00Z",
    playlists: {
      [PLAYLIST_KEY]: {
        key: PLAYLIST_KEY,
        name: "Migration Test",
        ownerName: "Owner",
        imageUrl: path.join(root, "artwork", "playlist.jpg"),
        remoteImageUrl: "https://images.example/playlist.jpg",
        trackRefs: [
          { songKey: SECOND_TRACK, position: 1 },
          { songKey: FIRST_TRACK, position: 2 }
        ]
      }
    },
    songs: {
      [FIRST_TRACK]: { uri: FIRST_TRACK, title: "First", artists: ["One"], imageUrl: "https://images.example/first.jpg" },
      [SECOND_TRACK]: { uri: SECOND_TRACK, title: "Second", artists: ["Two"] }
    },
    songPlaylists: {
      [FIRST_TRACK]: [{ playlistKey: PLAYLIST_KEY, playlistName: "Migration Test", position: 2 }],
      [SECOND_TRACK]: [{ playlistKey: PLAYLIST_KEY, playlistName: "Migration Test", position: 1 }]
    },
    downloads: {
      [FIRST_TRACK]: { status: "audio", localFilePath: path.join(root, "media", "first.mp3") },
      [SECOND_TRACK]: { status: "metadata" }
    }
  };
  const original = `${JSON.stringify(source, null, 2)}\n`;
  fs.mkdirSync(path.join(root, "media"), { recursive: true });
  fs.writeFileSync(path.join(root, "media", "first.mp3"), "audio");
  fs.writeFileSync(cachePath, original);

  const first = readAndMigrateStudifyCache(cachePath, { cacheRoot: root });
  assert.equal(first.migrated, true);
  assert.equal(first.sourceVersion, 2);
  assert.equal(first.cache.schemaVersion, 3);
  assert.deepEqual(first.cache.playlists[PLAYLIST_KEY].tracks.map((track) => track.uri), [SECOND_TRACK, FIRST_TRACK]);
  assert.equal(first.cache.songs[FIRST_TRACK].playlists[0].position, 2);
  assert.equal(first.cache.playlists[PLAYLIST_KEY].image.local, "artwork/playlist.jpg");
  assert.equal(first.cache.songs[FIRST_TRACK].music.local, "media/first.mp3");
  assert.equal(fs.readFileSync(path.join(root, "studify-cache.pre-v3.json"), "utf8"), original);

  const second = readAndMigrateStudifyCache(cachePath, { cacheRoot: root });
  assert.equal(second.migrated, false);
  assert.equal(second.sourceVersion, 3);
  assert.equal(fs.readFileSync(path.join(root, "studify-cache.pre-v3.json"), "utf8"), original);
});

test("readAndMigrateStudifyCache migrates v1 library manifests", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-cache-v1-"));
  const cachePath = path.join(root, "studify-cache.json");
  fs.writeFileSync(cachePath, JSON.stringify({
    schemaVersion: 1,
    profile: { builtAt: "2026-01-01T00:00:00Z" },
    playlists: { [PLAYLIST_KEY]: { uri: PLAYLIST_KEY, name: "Legacy" } },
    tracks: { [FIRST_TRACK]: { uri: FIRST_TRACK, title: "First", artists: ["One"] } },
    playlistTracks: { [PLAYLIST_KEY]: [{ trackKey: FIRST_TRACK, position: 1 }] },
    downloads: { [FIRST_TRACK]: { status: "audio", localMediaUrl: path.join(root, "media", "first.mp3") } },
    artwork: {},
    indexes: { defaultPlaylistKey: PLAYLIST_KEY }
  }));

  const result = readAndMigrateStudifyCache(cachePath, { cacheRoot: root });
  assert.equal(result.cache.schemaVersion, 3);
  assert.equal(result.cache.playlists[PLAYLIST_KEY].tracks[0].uri, FIRST_TRACK);
  assert.equal(result.cache.songs[FIRST_TRACK].playlists[0].uri, PLAYLIST_KEY);
  assert.equal(result.cache.songs[FIRST_TRACK].music.local, "media/first.mp3");
});

test("readAndMigrateStudifyCache rejects malformed caches without replacing them", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-cache-bad-"));
  const cachePath = path.join(root, "studify-cache.json");
  const original = '{"schemaVersion":2,"playlists":[]}';
  fs.writeFileSync(cachePath, original);
  assert.throws(
    () => readAndMigrateStudifyCache(cachePath, { cacheRoot: root }),
    (error) => error.code === "STUDIFY_CACHE_REBUILD_REQUIRED" && /rebuild-required/.test(error.message)
  );
  assert.equal(fs.readFileSync(cachePath, "utf8"), original);
  assert.equal(fs.existsSync(path.join(root, "studify-cache.pre-v3.json")), false);
});

test("schema v3 normalizes legacy Liked Songs identity", () => {
  const migrated = migrateToV3({
    schemaVersion: 3,
    playlists: {
      "studify:special:liked-songs": {
        uri: "studify:special:liked-songs",
        name: "Liked Songs",
        tracks: [{ uri: FIRST_TRACK, position: 1 }]
      }
    },
    songs: {
      [FIRST_TRACK]: {
        uri: FIRST_TRACK,
        name: "First Track",
        authors: ["Artist One"],
        image: { local: "", remote: "", candidates: [] },
        music: { local: "", status: "metadata" },
        playlists: [{ uri: "studify:special:liked-songs", name: "Liked Songs", position: 1 }]
      }
    }
  });
  assert.ok(migrated.playlists["spotify:collection:tracks"]);
  assert.equal(migrated.playlists["spotify:collection:tracks"].kind, "liked-songs");
  assert.deepEqual(migrated.songs[FIRST_TRACK].playlists.map((entry) => entry.uri), ["spotify:collection:tracks"]);
});

test("writeCatalogCache preserves audio, replaces managed membership, and prunes only stale managed playlists", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-catalog-"));
  const cachePath = path.join(root, "studify-cache.json");
  const staleUri = "spotify:playlist:ZZZZZZZZZZZZZZZZZZZZZZ";
  const manualUri = "spotify:playlist:YYYYYYYYYYYYYYYYYYYYYY";
  fs.writeFileSync(cachePath, JSON.stringify({
    schemaVersion: 3,
    playlists: {
      [PLAYLIST_KEY]: { ...mockPlaylist(), kind: "playlist", catalogSource: "spotify-user-playlists", tracks: [{ uri: FIRST_TRACK, position: 1 }, { uri: REMOVED_TRACK, position: 2 }] },
      [staleUri]: { uri: staleUri, name: "Stale", kind: "playlist", catalogSource: "spotify-user-playlists", tracks: [] },
      [manualUri]: { uri: manualUri, name: "Manual", kind: "playlist", catalogSource: "mounted-capture", tracks: [] }
    },
    songs: {
      [FIRST_TRACK]: {
        uri: FIRST_TRACK,
        name: "First Track",
        authors: ["Artist One"],
        image: { local: "artwork/tracks/first.jpg", remote: "", candidates: [] },
        music: { local: "audio/aaaaaaaaaaaaaaaaaaaaaa.flac", status: "audio" },
        playlists: [{ uri: PLAYLIST_KEY, name: "Test", position: 1 }]
      },
      [REMOVED_TRACK]: {
        uri: REMOVED_TRACK,
        name: "Removed Track",
        authors: ["Former Artist"],
        image: { local: "", remote: "", candidates: [] },
        music: { local: "", status: "metadata" },
        playlists: [{ uri: PLAYLIST_KEY, name: "Test", position: 2 }]
      }
    }
  }));
  const result = await writeCatalogCache({
    cacheRoot: root,
    entries: [
      { kind: "playlist", playlist: mockPlaylist(), items: mockItems() },
      { kind: "liked-songs", playlist: { uri: "spotify:collection:tracks", name: "Liked Songs" }, items: mockItems().slice(0, 1) }
    ],
    downloader: async () => ""
  });
  assert.equal(result.complete, true);
  assert.equal(result.playlistCount, 2);
  assert.equal(result.likedTrackCount, 1);
  assert.equal(result.prunedPlaylistCount, 1);
  assert.equal(result.cache.songs[FIRST_TRACK].music.local, "audio/aaaaaaaaaaaaaaaaaaaaaa.flac");
  assert.equal(result.cache.songs[REMOVED_TRACK], undefined, "removed metadata-only membership should not survive a complete catalog replacement");
  assert.ok(result.cache.playlists[manualUri]);
  assert.equal(result.cache.playlists[staleUri], undefined);
  assert.ok(result.cache.playlists["spotify:collection:tracks"]);
});

test("writeCatalogCache preserves the previous cache when artwork localization is incomplete", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-catalog-artwork-failure-"));
  const cachePath = path.join(root, "studify-cache.json");
  const original = JSON.stringify(buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) }));
  fs.writeFileSync(cachePath, original);

  await assert.rejects(
    writeCatalogCache({
      cacheRoot: root,
      entries: [{ kind: "playlist", playlist: mockPlaylist(), items: mockItems() }],
      downloader: async () => { throw new Error("artwork unavailable"); }
    }),
    (error) => error.code === "STUDIFY_CATALOG_ARTWORK_FAILED"
  );
  assert.equal(fs.readFileSync(cachePath, "utf8"), original);
});

test("writeCatalogCache reuses existing localized artwork without downloading it again", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-catalog-artwork-reuse-"));
  const cachePath = path.join(root, "studify-cache.json");
  const existing = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) });
  existing.playlists[PLAYLIST_KEY].image.local = "artwork/playlists/existing.jpg";
  existing.songs[FIRST_TRACK].image.local = "artwork/tracks/existing.jpg";
  for (const relative of [existing.playlists[PLAYLIST_KEY].image.local, existing.songs[FIRST_TRACK].image.local]) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), "image");
  }
  fs.writeFileSync(cachePath, JSON.stringify(existing));

  let downloads = 0;
  const result = await writeCatalogCache({
    cacheRoot: root,
    entries: [{ kind: "playlist", playlist: mockPlaylist(), items: mockItems().slice(0, 1) }],
    downloader: async () => { downloads += 1; throw new Error("should not download retained artwork"); }
  });
  assert.equal(downloads, 0);
  assert.equal(result.localizedArtworkCount, 2);
  assert.equal(result.cache.playlists[PLAYLIST_KEY].image.local, "artwork/playlists/existing.jpg");
  assert.equal(result.cache.songs[FIRST_TRACK].image.local, "artwork/tracks/existing.jpg");
});
