const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const sourcePath = path.resolve(process.cwd(), "labs/spotx-lab/helpers/js-helper/studify/backendClient.js");
const source = fs.readFileSync(sourcePath, "utf8");

function loadClient(fixture, mode = "offline", storage = new Map()) {
  const context = {
    window: null,
    URL,
    Promise,
    __studifyEmbeddedFixture: fixture,
    localStorage: {
      getItem(key) {
        return storage.get(key) || null;
      },
      setItem(key, value) {
        storage.set(key, value);
      }
    },
    __studifyModeStore: {
      mode,
      get() {
        return this.mode;
      },
      set(nextMode) {
        this.mode = nextMode === "offline" ? "offline" : "online";
        return this.mode;
      }
    }
  };
  context.window = context;
  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);
  return context.__studifyBackendClient;
}

test("backend client materializes Stage 1 library manifests", async () => {
  const client = loadClient({
    library: {
      schemaVersion: 1,
      playlists: {
        "spotify:playlist:test": {
          key: "spotify:playlist:test",
          uri: "spotify:playlist:test",
          name: "Kale wll def like",
          ownerName: "William",
          source: "seed-cache",
          downloadStatus: "partial",
          trackCount: 2,
          availableTrackCount: 1,
          unavailableTrackCount: 1
        }
      },
      tracks: {
        "spotify:track:one": {
          key: "spotify:track:one",
          uri: "spotify:track:one",
          title: "summer depression",
          artists: ["girl in red"],
          album: "summer depression",
          duration: "2:32"
        },
        "spotify:track:two": {
          key: "spotify:track:two",
          uri: "spotify:track:two",
          title: "Another Day Of Sun",
          artists: ["La La Land Cast"],
          album: "La La Land",
          duration: "3:48"
        }
      },
      playlistTracks: {
        "spotify:playlist:test": [
          { playlistKey: "spotify:playlist:test", trackKey: "spotify:track:one", position: 1, availableOffline: true },
          { playlistKey: "spotify:playlist:test", trackKey: "spotify:track:two", position: 2, availableOffline: false }
        ]
      },
      downloads: {
        "spotify:track:one": {
          trackKey: "spotify:track:one",
          available: true,
          localMediaUrl: "http://127.0.0.1:43879/media/summer%20depression.mp3",
          localFileName: "summer depression.mp3"
        },
        "spotify:track:two": {
          trackKey: "spotify:track:two",
          available: false,
          unavailableReason: "missing"
        }
      },
      indexes: {
        defaultPlaylistKey: "spotify:playlist:test"
      }
    }
  });

  const state = await client.getOfflineState();

  assert.equal(client.version, "1.7.0");
  assert.equal(state.mode, "offline");
  assert.equal(state.playlist.name, "Kale wll def like");
  assert.equal(state.playlist.downloadStatus, "partial");
  assert.equal(state.library.defaultPlaylistKey, "spotify:playlist:test");
  assert.equal(state.tracks.length, 2);
  assert.equal(state.tracks[0].title, "summer depression");
  assert.equal(state.tracks[0].artists, "girl in red");
  assert.equal(state.tracks[0].localDownloadAvailable, true);
  assert.equal(state.tracks[0].downloadState, "downloaded");
  assert.equal(state.tracks[1].localDownloadAvailable, false);
  assert.equal(state.tracks[1].downloadState, "unavailable");
});

test("backend client materializes schema v3 download-handle cache with local artwork and audio URLs", async () => {
  const storage = new Map();
  storage.set("studify.playlistDownloadCache.v1", JSON.stringify({
    schemaVersion: 3,
    updatedAt: "2026-06-07T21:40:15.750Z",
    playlists: {
      "spotify:playlist:0SyuhUlfpZqeSQHFreDBYX": {
        uri: "spotify:playlist:0SyuhUlfpZqeSQHFreDBYX",
        id: "0SyuhUlfpZqeSQHFreDBYX",
        name: "Test",
        owner: "William",
        image: {
          local: "artwork/playlists/0SyuhUlfpZqeSQHFreDBYX.jpg",
          remote: "https://i.scdn.co/image/playlist",
          candidates: ["https://i.scdn.co/image/playlist"]
        },
        tracks: [
          {
            uri: "spotify:track:2MSgFefjK0T7Iwjvr3OKqV",
            position: 1,
            dateAdded: "2026-05-27T14:25:31Z",
            dateAddedTimestamp: 1779891931000
          }
        ]
      }
    },
    songs: {
      "spotify:track:2MSgFefjK0T7Iwjvr3OKqV": {
        uri: "spotify:track:2MSgFefjK0T7Iwjvr3OKqV",
        id: "2MSgFefjK0T7Iwjvr3OKqV",
        name: "Small Song",
        authors: ["Artist One"],
        album: "Small Album",
        image: {
          local: "artwork/tracks/2MSgFefjK0T7Iwjvr3OKqV.jpg",
          remote: "https://i.scdn.co/image/track",
          candidates: ["https://i.scdn.co/image/track"]
        },
        music: {
          local: "audio/2MSgFefjK0T7Iwjvr3OKqV.mp3",
          status: "audio"
        },
        lengthMs: 123000,
        lengthText: "2:03",
        playlists: [
          {
            uri: "spotify:playlist:0SyuhUlfpZqeSQHFreDBYX",
            name: "Test",
            position: 1
          }
        ]
      }
    }
  }));
  const client = loadClient({}, "offline", storage);
  const state = await client.getPlaylistState({ name: "Test" });

  assert.equal(state.seeded, true);
  assert.equal(state.playlist.name, "Test");
  assert.equal(state.playlist.imageUrl, "http://127.0.0.1:43879/media-cache/artwork/playlists/0SyuhUlfpZqeSQHFreDBYX.jpg");
  assert.equal(state.playlist.availableTrackCount, 1);
  assert.equal(state.tracks.length, 1);
  assert.equal(state.tracks[0].title, "Small Song");
  assert.equal(state.tracks[0].artists, "Artist One");
  assert.equal(state.tracks[0].imageUrl, "http://127.0.0.1:43879/media-cache/artwork/tracks/2MSgFefjK0T7Iwjvr3OKqV.jpg");
  assert.equal(state.tracks[0].localDownloadUrl, "http://127.0.0.1:43879/media-cache/audio/2MSgFefjK0T7Iwjvr3OKqV.mp3");
  assert.equal(state.tracks[0].localDownloadAvailable, true);
  assert.equal(state.tracks[0].downloadState, "downloaded");
});

test("backend client materializes new download cache playlists by oldest date added first", async () => {
  const storage = new Map();
  storage.set("studify.playlistDownloadCache.v1", JSON.stringify({
    schemaVersion: 1,
    playlists: {
      "spotify:playlist:kale": {
        key: "spotify:playlist:kale",
        uri: "spotify:playlist:kale",
        name: "Kale wll def like",
        ownerName: "William",
        imageUrl: "https://image/playlist.jpg",
        trackCountText: "2 items",
        durationText: "4 min",
        subtitleText: "William • 2 items • 4 min",
        dominantColor: "rgb(8, 35, 111)",
        trackKeys: ["spotify:track:old", "spotify:track:new"]
      }
    },
    tracks: {
      "spotify:track:old": {
        key: "spotify:track:old",
        uri: "spotify:track:old",
        title: "Old Song",
        artists: ["Old Artist"],
        album: "Old Album",
        duration: "1:00",
        position: 1,
        dateAddedText: "Jan 1, 2020",
        dateAddedTimestamp: Date.parse("Jan 1, 2020")
      },
      "spotify:track:new": {
        key: "spotify:track:new",
        uri: "spotify:track:new",
        title: "New Song",
        artists: ["New Artist"],
        album: "New Album",
        duration: "2:00",
        position: 2,
        dateAddedText: "Jan 1, 2024",
        dateAddedTimestamp: Date.parse("Jan 1, 2024")
      }
    }
  }));
  const client = loadClient({}, "offline", storage);
  const state = await client.getPlaylistState({ name: "Kale wll def like" });

  assert.equal(state.seeded, true);
  assert.equal(state.playlist.source, "studify-download-cache");
  assert.equal(state.playlist.ownerName, "William");
  assert.equal(state.playlist.imageUrl, "https://image/playlist.jpg");
  assert.equal(state.playlist.subtitleText, "William • 2 items • 4 min");
  assert.equal(state.playlist.dominantColor, "rgb(8, 35, 111)");
  assert.equal(state.tracks.length, 2);
  assert.equal(state.tracks[0].title, "Old Song");
  assert.equal(state.tracks[1].title, "New Song");
  assert.equal(state.tracks[0].downloadState, "metadata");
  assert.equal(state.tracks[0].metadataAvailable, true);
});

test("backend client preserves legacy fixture track fallback", async () => {
  const client = loadClient({
    playlistName: "Legacy playlist",
    tracks: [
      {
        uri: "spotify:track:legacy",
        title: "Legacy Song",
        artists: ["Legacy Artist"],
        album: "Legacy Album",
        duration: "1:11",
        localDownloadUrl: "http://127.0.0.1:43879/media/legacy.mp3",
        localDownloadFile: "legacy.mp3"
      }
    ]
  });

  const state = await client.getOfflineState();

  assert.equal(state.playlist.name, "Legacy playlist");
  assert.equal(state.playlist.source, "studify-fixture");
  assert.equal(state.tracks.length, 1);
  assert.equal(state.tracks[0].title, "Legacy Song");
  assert.equal(state.tracks[0].localDownloadAvailable, true);
  assert.equal(state.library, null);
});

test("backend client resolves playlists by key, uri, and normalized name", async () => {
  const fixture = {
    library: {
      schemaVersion: 1,
      playlists: {
        "spotify:playlist:kale": {
          key: "spotify:playlist:kale",
          uri: "spotify:playlist:kale",
          name: "Kale wll def like",
          trackCount: 1,
          availableTrackCount: 1,
          unavailableTrackCount: 0
        }
      },
      tracks: {
        "spotify:track:one": {
          key: "spotify:track:one",
          uri: "spotify:track:one",
          title: "summer depression",
          artists: ["girl in red"],
          album: "summer depression",
          duration: "2:32"
        }
      },
      playlistTracks: {
        "spotify:playlist:kale": [
          { playlistKey: "spotify:playlist:kale", trackKey: "spotify:track:one", position: 1, availableOffline: true }
        ]
      },
      downloads: {
        "spotify:track:one": {
          trackKey: "spotify:track:one",
          available: true,
          localMediaUrl: "http://127.0.0.1:43879/media/summer.mp3"
        }
      },
      indexes: {
        defaultPlaylistKey: "spotify:playlist:kale"
      }
    }
  };
  const client = loadClient(fixture);

  assert.equal(client.resolvePlaylistKey({ key: "spotify:playlist:kale" }), "spotify:playlist:kale");
  assert.equal(client.resolvePlaylistKey({ uri: "https://open.spotify.com/playlist/kale" }), "spotify:playlist:kale");
  assert.equal(client.resolvePlaylistKey({ name: "kale WLL def like" }), "spotify:playlist:kale");
  assert.equal(client.getPlaylists().length, 1);

  const state = await client.getPlaylistState({ name: "Kale wll def like" });
  assert.equal(state.seeded, true);
  assert.equal(state.playlist.key, "spotify:playlist:kale");
  assert.equal(state.tracks.length, 1);
});

test("backend client returns unavailable playlist state for unknown offline selections", async () => {
  const client = loadClient({
    library: {
      schemaVersion: 1,
      playlists: {},
      tracks: {},
      playlistTracks: {},
      downloads: {},
      indexes: {}
    }
  });

  const state = await client.getPlaylistState({ name: "Unknown playlist", uri: "spotify:playlist:missing" });

  assert.equal(state.seeded, false);
  assert.equal(state.playlist.name, "Unknown playlist");
  assert.equal(state.playlist.downloadStatus, "none");
  assert.equal(state.tracks.length, 0);
});

test("backend client materializes the selected playlist from a cumulative library", async () => {
  const client = loadClient({
    library: {
      schemaVersion: 1,
      playlists: {
        "spotify:playlist:kale": {
          key: "spotify:playlist:kale",
          uri: "spotify:playlist:kale",
          name: "Kale wll def like",
          trackCount: 1,
          availableTrackCount: 1,
          unavailableTrackCount: 0
        },
        "spotify:playlist:test": {
          key: "spotify:playlist:test",
          uri: "spotify:playlist:test",
          name: "Test",
          trackCount: 1,
          availableTrackCount: 1,
          unavailableTrackCount: 0
        }
      },
      tracks: {
        "spotify:track:summer": {
          key: "spotify:track:summer",
          uri: "spotify:track:summer",
          title: "summer depression",
          artists: ["girl in red"],
          album: "summer depression",
          duration: "2:32"
        },
        "spotify:track:grilled": {
          key: "spotify:track:grilled",
          uri: "spotify:track:grilled",
          title: "Grilled Cheese",
          artists: ["Peach Face"],
          album: "Grilled Cheese",
          duration: "4:32"
        }
      },
      playlistTracks: {
        "spotify:playlist:kale": [
          { playlistKey: "spotify:playlist:kale", trackKey: "spotify:track:summer", position: 1, availableOffline: true }
        ],
        "spotify:playlist:test": [
          { playlistKey: "spotify:playlist:test", trackKey: "spotify:track:grilled", position: 1, availableOffline: true }
        ]
      },
      downloads: {
        "spotify:track:summer": {
          trackKey: "spotify:track:summer",
          available: true,
          localMediaUrl: "http://127.0.0.1:43879/media/summer%20depression.mp3"
        },
        "spotify:track:grilled": {
          trackKey: "spotify:track:grilled",
          available: true,
          localMediaUrl: "http://127.0.0.1:43879/media/grilled%20cheese.mp3"
        }
      },
      indexes: {
        defaultPlaylistKey: "spotify:playlist:kale"
      }
    }
  });

  const kale = await client.getPlaylistState({ name: "Kale wll def like" });
  const testPlaylist = await client.getPlaylistState({ uri: "https://open.spotify.com/playlist/test" });

  assert.equal(kale.seeded, true);
  assert.equal(kale.playlist.name, "Kale wll def like");
  assert.equal(kale.tracks.length, 1);
  assert.equal(kale.tracks[0].title, "summer depression");
  assert.equal(testPlaylist.seeded, true);
  assert.equal(testPlaylist.playlist.name, "Test");
  assert.equal(testPlaylist.tracks.length, 1);
  assert.equal(testPlaylist.tracks[0].title, "Grilled Cheese");
});

test("backend client keeps cached playlists isolated and does not fallback on unresolved selections", async () => {
  const storage = new Map();
  storage.set("studify.playlistDownloadCache.v1", JSON.stringify({
    schemaVersion: 1,
    playlists: {
      "studify:name:peak-humanity": {
        key: "studify:name:peak-humanity",
        uri: "",
        href: "https://xpui.app.spotify.com/index.html",
        name: "Peak Humanity",
        trackKeys: ["spotify:track:peak"]
      },
      "studify:name:test": {
        key: "studify:name:test",
        uri: "",
        href: "https://xpui.app.spotify.com/index.html",
        name: "Test",
        trackKeys: ["spotify:track:test"]
      }
    },
    tracks: {
      "spotify:track:peak": {
        key: "spotify:track:peak",
        title: "Peak Track",
        artists: ["Peak Artist"],
        duration: "2:00"
      },
      "spotify:track:test": {
        key: "spotify:track:test",
        title: "Test Track",
        artists: ["Test Artist"],
        duration: "3:00"
      }
    }
  }));
  const client = loadClient({}, "offline", storage);

  const peak = await client.getPlaylistState({ name: "Peak Humanity", href: "https://xpui.app.spotify.com/index.html" });
  const testPlaylist = await client.getPlaylistState({ name: "Test", href: "https://xpui.app.spotify.com/index.html" });
  const unknown = await client.getPlaylistState({ name: "Unknown Playlist", href: "https://xpui.app.spotify.com/index.html" });

  assert.equal(peak.seeded, true);
  assert.equal(peak.playlist.name, "Peak Humanity");
  assert.equal(peak.tracks[0].title, "Peak Track");
  assert.equal(testPlaylist.seeded, true);
  assert.equal(testPlaylist.playlist.name, "Test");
  assert.equal(testPlaylist.tracks[0].title, "Test Track");
  assert.equal(unknown.seeded, false);
  assert.equal(unknown.tracks.length, 0);
});

test("backend client renders shared downloaded songs across playlists from global download state", async () => {
  const storage = new Map();
  storage.set("studify.playlistDownloadCache.v1", JSON.stringify({
    schemaVersion: 2,
    playlists: {
      "spotify:playlist:kale": {
        key: "spotify:playlist:kale",
        playlistKey: "spotify:playlist:kale",
        name: "Kale wll def like",
        trackRefs: [
          {
            songKey: "spotify:track:shared",
            playlistKey: "spotify:playlist:kale",
            playlistName: "Kale wll def like",
            position: 1,
            dateAddedText: "Sep 27, 2020",
            dateAddedTimestamp: Date.parse("Sep 27, 2020")
          }
        ]
      },
      "spotify:playlist:peak": {
        key: "spotify:playlist:peak",
        playlistKey: "spotify:playlist:peak",
        name: "Peak Humanity",
        trackRefs: [
          {
            songKey: "spotify:track:shared",
            playlistKey: "spotify:playlist:peak",
            playlistName: "Peak Humanity",
            position: 7,
            dateAddedText: "Jan 15, 2021",
            dateAddedTimestamp: Date.parse("Jan 15, 2021")
          }
        ]
      }
    },
    songs: {
      "spotify:track:shared": {
        songKey: "spotify:track:shared",
        key: "spotify:track:shared",
        uri: "spotify:track:shared",
        title: "Shared Song",
        artists: ["Shared Artist"],
        artistList: ["Shared Artist"],
        album: "Shared Album",
        duration: "2:32",
        imageUrl: "https://image/shared.jpg",
        imageCandidates: [{ url: "https://image/shared.jpg", width: 64, height: 64, quality: "visible" }],
        metadataAvailable: true
      }
    },
    songPlaylists: {
      "spotify:track:shared": [
        { playlistKey: "spotify:playlist:kale", playlistName: "Kale wll def like", position: 1 },
        { playlistKey: "spotify:playlist:peak", playlistName: "Peak Humanity", position: 7 }
      ]
    },
    downloads: {
      "spotify:track:shared": {
        songKey: "spotify:track:shared",
        status: "metadata",
        sourcePlaylistKey: "spotify:playlist:kale",
        sourcePlaylistName: "Kale wll def like"
      }
    },
    indexes: {
      downloadedSongKeys: ["spotify:track:shared"]
    }
  }));
  const client = loadClient({}, "offline", storage);

  const peak = await client.getPlaylistState({ name: "Peak Humanity" });

  assert.equal(peak.seeded, true);
  assert.equal(peak.playlist.name, "Peak Humanity");
  assert.equal(peak.tracks.length, 1);
  assert.equal(peak.tracks[0].title, "Shared Song");
  assert.equal(peak.tracks[0].songKey, "spotify:track:shared");
  assert.equal(peak.tracks[0].position, 7);
  assert.equal(peak.tracks[0].dateAddedText, "Jan 15, 2021");
  assert.equal(peak.tracks[0].downloadState, "metadata");
  assert.equal(peak.tracks[0].globallyDownloaded, true);
  assert.equal(peak.tracks[0].imageUrl, "https://image/shared.jpg");
});

test("backend client materializes audio and metadata-only download states from seeded cache", async () => {
  const storage = new Map();
  storage.set("studify.playlistDownloadCache.v1", JSON.stringify({
    schemaVersion: 2,
    playlists: {
      "spotify:playlist:kale": {
        key: "spotify:playlist:kale",
        name: "Kale wll def like",
        trackRefs: [
          { songKey: "spotify:track:audio", position: 1 },
          { songKey: "spotify:track:metadata", position: 2 }
        ]
      }
    },
    songs: {
      "spotify:track:audio": {
        songKey: "spotify:track:audio",
        key: "spotify:track:audio",
        title: "Audio Song",
        artists: ["Audio Artist"],
        album: "Audio Album",
        duration: "1:00"
      },
      "spotify:track:metadata": {
        songKey: "spotify:track:metadata",
        key: "spotify:track:metadata",
        title: "Metadata Song",
        artists: ["Metadata Artist"],
        album: "Metadata Album",
        duration: "2:00"
      }
    },
    songPlaylists: {},
    downloads: {
      "spotify:track:audio": {
        songKey: "spotify:track:audio",
        status: "audio",
        localMediaUrl: "file:///C:/Spotify/audio.mp3",
        localFileName: "audio.mp3",
        localFilePath: "C:\\Spotify\\audio.mp3"
      },
      "spotify:track:metadata": {
        songKey: "spotify:track:metadata",
        status: "metadata",
        unavailableReason: "local audio file not matched"
      }
    },
    indexes: {}
  }));
  const client = loadClient({}, "offline", storage);

  const state = await client.getPlaylistState({ name: "Kale wll def like" });

  assert.equal(state.tracks.length, 2);
  assert.equal(state.tracks[0].downloadState, "downloaded");
  assert.equal(state.tracks[0].localDownloadAvailable, true);
  assert.equal(state.tracks[0].localDownloadUrl, "file:///C:/Spotify/audio.mp3");
  assert.equal(state.tracks[0].localFilePath, "C:\\Spotify\\audio.mp3");
  assert.equal(state.tracks[1].downloadState, "metadata");
  assert.equal(state.tracks[1].localDownloadAvailable, false);
  assert.equal(state.tracks[1].unavailableReason, "local audio file not matched");
});
