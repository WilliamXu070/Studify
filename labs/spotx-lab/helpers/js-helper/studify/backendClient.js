(function installStudifyBackendClient(global) {
  if (!global || global.__studifyBackendClient && global.__studifyBackendClient.version === "1.4.0") {
    return;
  }

  const DOWNLOAD_CACHE_KEY = "studify.playlistDownloadCache.v1";
  const fixture = global.__studifyEmbeddedFixture || {};

  function toArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function toArtistList(value) {
    return toArray(value).map(function mapArtist(artist) {
      if (typeof artist === "string") return artist;
      if (artist && artist.name) return String(artist.name);
      return String(artist || "");
    }).filter(Boolean);
  }

  function firstObjectValue(value) {
    if (!value || typeof value !== "object") return null;
    const keys = Object.keys(value);
    return keys.length ? value[keys[0]] : null;
  }

  function getLibrary() {
    return fixture.library && fixture.library.schemaVersion === 1 ? fixture.library : null;
  }

  function emptyDownloadCache() {
    return {
      schemaVersion: 2,
      playlists: {},
      songs: {},
      songPlaylists: {},
      downloads: {},
      indexes: {
        playlistAliases: {},
        songAliases: {},
        downloadedSongKeys: []
      }
    };
  }

  function normalizeDownloadStatus(value) {
    const status = String(value || "").toLowerCase();
    if (status === "audio" || status === "downloaded") return "audio";
    if (status === "missing" || status === "unavailable") return "missing";
    return "metadata";
  }

  function trackRefFromLegacyTrack(trackKey, track, playlistKey, playlistName, index, capturedAt) {
    return {
      songKey: String(trackKey || track && (track.songKey || track.key) || ""),
      trackKey: String(trackKey || track && (track.songKey || track.key) || ""),
      playlistKey: String(playlistKey || ""),
      playlistName: String(playlistName || ""),
      position: Number(track && track.position || index + 1),
      dateAdded: String(track && (track.dateAdded || track.dateAddedText) || ""),
      dateAddedText: String(track && (track.dateAddedText || track.dateAdded) || ""),
      dateAddedTimestamp: Number(track && track.dateAddedTimestamp || 0) || null,
      addedBy: String(track && track.addedBy || ""),
      capturedAt: String(capturedAt || "")
    };
  }

  function songFromTrack(trackKey, track, seenAt) {
    const artistList = toArtistList(track && (track.artistList || track.artists));
    return {
      songKey: String(track && (track.songKey || track.key) || trackKey || ""),
      key: String(track && (track.songKey || track.key) || trackKey || ""),
      uri: String(track && track.uri || ""),
      spotifyHref: String(track && track.spotifyHref || ""),
      title: String(track && track.title || "Untitled track"),
      artists: artistList,
      artistList: artistList,
      album: String(track && track.album || ""),
      albumUri: String(track && track.albumUri || ""),
      albumHref: String(track && track.albumHref || ""),
      duration: String(track && track.duration || ""),
      durationMs: track && track.durationMs || null,
      explicit: Boolean(track && track.explicit),
      imageUrl: String(track && track.imageUrl || ""),
      imageCandidates: toArray(track && track.imageCandidates),
      rowText: String(track && track.rowText || ""),
      capturedFrom: String(track && track.capturedFrom || ""),
      firstSeenAt: String(track && track.firstSeenAt || seenAt || ""),
      lastSeenAt: String(track && track.lastSeenAt || seenAt || ""),
      metadataAvailable: track && track.metadataAvailable !== false
    };
  }

  function upsertSongPlaylist(cache, songKey, ref) {
    if (!songKey) return;
    cache.songPlaylists[songKey] = toArray(cache.songPlaylists[songKey]);
    const index = cache.songPlaylists[songKey].findIndex(function samePlaylist(membership) {
      return membership && membership.playlistKey === ref.playlistKey;
    });
    const membership = {
      playlistKey: ref.playlistKey,
      playlistName: ref.playlistName,
      position: ref.position,
      dateAddedText: ref.dateAddedText,
      dateAddedTimestamp: ref.dateAddedTimestamp,
      seenAt: ref.capturedAt
    };
    if (index >= 0) {
      cache.songPlaylists[songKey][index] = Object.assign({}, cache.songPlaylists[songKey][index], membership);
    }
    else {
      cache.songPlaylists[songKey].push(membership);
    }
  }

  function normalizeDownloadCache(parsed) {
    const cache = emptyDownloadCache();
    if (!parsed || typeof parsed !== "object") return cache;

    if (parsed.schemaVersion === 2) {
      cache.playlists = parsed.playlists || {};
      cache.songs = parsed.songs || {};
      cache.songPlaylists = parsed.songPlaylists || {};
      cache.downloads = parsed.downloads || {};
      cache.indexes = Object.assign(cache.indexes, parsed.indexes || {});
    }
    else if (parsed.schemaVersion === 1) {
      const tracks = parsed.tracks || {};
      const playlists = parsed.playlists || {};
      Object.keys(tracks).forEach(function migrateTrack(trackKey) {
        const track = tracks[trackKey] || {};
        cache.songs[trackKey] = songFromTrack(trackKey, track, track.updatedAt || parsed.updatedAt || "");
        if (track.metadataAvailable || track.downloadState === "downloaded") {
          cache.downloads[trackKey] = {
            songKey: trackKey,
            status: normalizeDownloadStatus(track.localDownloadUrl || track.localMediaUrl ? "audio" : "metadata"),
            localMediaUrl: String(track.localDownloadUrl || track.localMediaUrl || ""),
            localFileName: String(track.localDownloadFile || track.localFileName || ""),
            downloadedAt: String(track.updatedAt || parsed.updatedAt || ""),
            sourcePlaylistKey: "",
            sourcePlaylistName: "",
            unavailableReason: String(track.unavailableReason || "")
          };
        }
      });
      Object.keys(playlists).forEach(function migratePlaylist(playlistKey) {
        const playlist = playlists[playlistKey] || {};
        const refs = toArray(playlist.trackKeys).map(function mapRef(trackKey, index) {
          return trackRefFromLegacyTrack(trackKey, tracks[trackKey], playlistKey, playlist.name, index, playlist.capturedAt || parsed.updatedAt || "");
        });
        cache.playlists[playlistKey] = Object.assign({}, playlist, {
          key: String(playlist.key || playlistKey),
          playlistKey: String(playlist.playlistKey || playlist.key || playlistKey),
          trackRefs: refs,
          trackKeys: refs.map(function keyOf(ref) { return ref.songKey; })
        });
        refs.forEach(function addMembership(ref) { upsertSongPlaylist(cache, ref.songKey, ref); });
      });
    }

    Object.keys(cache.playlists || {}).forEach(function normalizePlaylist(playlistKey) {
      const playlist = cache.playlists[playlistKey] || {};
      const refs = toArray(playlist.trackRefs).length
        ? toArray(playlist.trackRefs)
        : toArray(playlist.trackKeys).map(function mapKey(songKey, index) {
          return trackRefFromLegacyTrack(songKey, cache.songs && cache.songs[songKey], playlistKey, playlist.name, index, playlist.capturedAt || playlist.updatedAt || "");
        });
      playlist.trackRefs = refs.map(function normalizeRef(ref, index) {
        return Object.assign({}, ref, {
          songKey: String(ref.songKey || ref.trackKey || ""),
          trackKey: String(ref.songKey || ref.trackKey || ""),
          playlistKey: String(ref.playlistKey || playlist.key || playlistKey),
          playlistName: String(ref.playlistName || playlist.name || ""),
          position: Number(ref.position || index + 1)
        });
      }).filter(function hasSong(ref) { return Boolean(ref.songKey); });
      playlist.trackKeys = playlist.trackRefs.map(function keyOf(ref) { return ref.songKey; });
      playlist.key = String(playlist.key || playlistKey);
      playlist.playlistKey = String(playlist.playlistKey || playlist.key || playlistKey);
      cache.playlists[playlistKey] = playlist;
      playlist.trackRefs.forEach(function addMembership(ref) { upsertSongPlaylist(cache, ref.songKey, ref); });
    });

    cache.indexes.downloadedSongKeys = Object.keys(cache.downloads || {}).filter(function isDownloaded(songKey) {
      const download = cache.downloads[songKey];
      return download && normalizeDownloadStatus(download.status) !== "missing";
    });
    return cache;
  }

  function getDownloadCache() {
    try {
      const raw = global.localStorage && global.localStorage.getItem && global.localStorage.getItem(DOWNLOAD_CACHE_KEY);
      if (!raw) return emptyDownloadCache();
      const parsed = JSON.parse(raw);
      return normalizeDownloadCache(parsed);
    }
    catch (_) {
      return emptyDownloadCache();
    }
  }

  function normalize(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function isGenericPlaylistHref(value) {
    const href = String(value || "");
    return /xpui\.app\.spotify\.com\/index\.html/i.test(href) || /^about:blank$/i.test(href);
  }

  function playlistKeyFromUri(uri) {
    const raw = String(uri || "").trim();
    if (!raw || isGenericPlaylistHref(raw)) return "";
    if (/collection\/tracks/i.test(raw) || /spotify:collection:tracks/i.test(raw)) {
      return "studify:special:liked-songs";
    }
    const match = raw.match(/playlist[:/]([^:?/#]+)/i);
    return match ? "spotify:playlist:" + match[1] : raw;
  }

  function compareNewestDateFirst(a, b) {
    const aTime = Number(a && (a.dateAddedTimestamp || a.addedAtTimestamp || 0)) || 0;
    const bTime = Number(b && (b.dateAddedTimestamp || b.addedAtTimestamp || 0)) || 0;
    if (aTime !== bTime) return bTime - aTime;
    return Number(a && a.position || 0) - Number(b && b.position || 0);
  }

  function compareDateAddedOldestFirst(a, b) {
    const aTime = Number(a && (a.dateAddedTimestamp || a.addedAtTimestamp || 0)) || 0;
    const bTime = Number(b && (b.dateAddedTimestamp || b.addedAtTimestamp || 0)) || 0;
    if (aTime && bTime && aTime !== bTime) return aTime - bTime;
    if (aTime && !bTime) return -1;
    if (!aTime && bTime) return 1;
    return Number(a && a.position || 0) - Number(b && b.position || 0);
  }

  function cachedPlaylistEntries() {
    const cache = getDownloadCache();
    return Object.keys(cache.playlists || {}).map(function mapCachedPlaylist(key) {
      const playlist = cache.playlists[key] || {};
      const trackRefs = toArray(playlist.trackRefs);
      const trackKeys = trackRefs.map(function keyOf(ref) { return ref.songKey || ref.trackKey; }).filter(Boolean);
      const tracks = trackRefs.map(function mapTrack(ref, index) {
        const songKey = ref.songKey || ref.trackKey;
        const song = cache.songs && cache.songs[songKey] || {};
        const download = cache.downloads && cache.downloads[songKey] || {};
        return Object.assign({ position: index + 1 }, song, ref, { key: songKey, songKey: songKey, download: download });
      });
      const availableTrackCount = tracks.filter(function available(track) {
        const download = track.download || {};
        return normalizeDownloadStatus(download.status) === "audio" && Boolean(download.localMediaUrl || download.localDownloadUrl);
      }).length;
      return {
        key: String(playlist.key || key),
        uri: String(playlist.uri || ""),
        href: String(playlist.href || ""),
        name: String(playlist.name || "Cached playlist"),
        ownerName: String(playlist.ownerName || ""),
        imageUrl: String(playlist.imageUrl || ""),
        imageCandidates: toArray(playlist.imageCandidates),
        trackCountText: String(playlist.trackCountText || ""),
        durationText: String(playlist.durationText || ""),
        subtitleText: String(playlist.subtitleText || ""),
        descriptionText: String(playlist.descriptionText || ""),
        heroBackground: String(playlist.heroBackground || ""),
        dominantColor: String(playlist.dominantColor || ""),
        source: "studify-download-cache",
        downloadStatus: "metadata",
        trackCount: Number(playlist.trackCount || tracks.length),
        availableTrackCount: availableTrackCount,
        unavailableTrackCount: Math.max(0, tracks.length - availableTrackCount),
        trackRefs: trackRefs,
        trackKeys: trackKeys,
        capturedAt: String(playlist.capturedAt || "")
      };
    });
  }

  function getPlaylists() {
    const library = getLibrary();
    const cached = cachedPlaylistEntries();
    if (!library || !library.playlists) return cached;
    const libraryPlaylists = Object.keys(library.playlists).map(function mapPlaylist(key) {
      const playlist = library.playlists[key] || {};
      return {
        key: String(playlist.key || key),
        uri: String(playlist.uri || ""),
        name: String(playlist.name || "Seeded playlist"),
        ownerName: String(playlist.ownerName || ""),
        downloadStatus: String(playlist.downloadStatus || ""),
        trackCount: Number(playlist.trackCount || 0),
        availableTrackCount: Number(playlist.availableTrackCount || 0),
        unavailableTrackCount: Number(playlist.unavailableTrackCount || 0)
      };
    });
    const known = new Set(libraryPlaylists.map(function keyOf(playlist) { return playlist.key; }));
    return libraryPlaylists.concat(cached.filter(function uniqueCached(playlist) { return !known.has(playlist.key); }));
  }

  function resolvePlaylistKey(selection) {
    const library = getLibrary();
    const playlists = library && library.playlists || {};
    const directKey = selection && String(selection.key || selection.playlistKey || "");
    if (directKey && playlists[directKey]) return directKey;
    const cachedDirect = cachedPlaylistEntries().find(function findDirect(playlist) {
      return directKey && playlist.key === directKey;
    });
    if (cachedDirect) return cachedDirect.key;

    const uri = selection && String(selection.uri || selection.href || "");
    const uriKey = playlistKeyFromUri(uri);
    if (uriKey && playlists[uriKey]) return uriKey;
    const allowHrefMatch = uri && !isGenericPlaylistHref(uri);
    const cachedUri = cachedPlaylistEntries().find(function findByUri(playlist) {
      return uriKey && (playlist.key === uriKey || playlist.uri === uriKey) || allowHrefMatch && playlist.href === uri;
    });
    if (cachedUri) return cachedUri.key;

    const wantedName = normalize(selection && selection.name);
    if (wantedName) {
      const matched = Object.keys(playlists).find(function findByName(key) {
        return normalize(playlists[key] && playlists[key].name) === wantedName;
      });
      if (matched) return matched;
      const cachedName = cachedPlaylistEntries().find(function findCachedByName(playlist) {
        return normalize(playlist.name) === wantedName;
      });
      if (cachedName) return cachedName.key;
    }

    return "";
  }

  function normalizeLegacyTracks() {
    const tracks = Array.isArray(fixture.tracks) ? fixture.tracks : [];
    return tracks.map(function mapTrack(track, index) {
      const artistList = toArtistList(track.artists);
      const artists = artistList.length ? artistList.join(", ") : String(track.artists || "");
      const available = Boolean(track.localDownloadAvailable || track.localDownloadUrl);
      return {
        index: index,
        position: index + 1,
        key: String(track.key || track.uri || "legacy:" + index),
        uri: String(track.uri || ""),
        title: String(track.title || "Untitled track"),
        artists: artists,
        artistList: artistList,
        album: String(track.album || ""),
        duration: String(track.duration || ""),
        durationMs: track.durationMs || null,
        localDownloadAvailable: available,
        downloadState: String(track.downloadState || track.download_state || (available ? "downloaded" : "unavailable")),
        localDownloadUrl: String(track.localDownloadUrl || ""),
        localDownloadFile: String(track.localDownloadFile || ""),
        unavailableReason: String(track.unavailableReason || "")
      };
    });
  }

  function materializeLibraryState(selection) {
    const library = getLibrary();
    if (!library) return null;

    const playlists = library.playlists || {};
    const playlistTracks = library.playlistTracks || {};
    const tracksByKey = library.tracks || {};
    const downloadsByKey = library.downloads || {};
    const defaultPlaylistKey = library.indexes && library.indexes.defaultPlaylistKey || Object.keys(playlists)[0] || "";
    const resolvedPlaylistKey = resolvePlaylistKey(selection) || defaultPlaylistKey;
    const playlist = playlists[resolvedPlaylistKey] || playlists[defaultPlaylistKey] || firstObjectValue(playlists) || {};
    const playlistKey = playlist.key || resolvedPlaylistKey || defaultPlaylistKey;
    const rows = toArray(playlistTracks[playlistKey] || playlistTracks[defaultPlaylistKey]);
    const fallbackTrackKeys = Object.keys(tracksByKey);
    const sourceRows = rows.length ? rows : fallbackTrackKeys.map(function mapKey(trackKey, index) {
      return {
        playlistKey: playlistKey,
        trackKey: trackKey,
        position: index + 1
      };
    });

    const tracks = sourceRows.map(function mapRow(row, index) {
      const trackKey = row.trackKey || fallbackTrackKeys[index] || "";
      const track = tracksByKey[trackKey] || {};
      const download = downloadsByKey[trackKey] || {};
      const artistList = toArtistList(track.artists);
      const available = Boolean(download.available || row.availableOffline || track.localDownloadAvailable || download.localMediaUrl);
      return {
        index: index,
        position: Number(row.position || index + 1),
        key: String(track.key || trackKey || track.uri || "track:" + index),
        uri: String(track.uri || ""),
        title: String(track.title || "Untitled track"),
        artists: artistList.join(", "),
        artistList: artistList,
        album: String(track.album || ""),
        duration: String(track.duration || ""),
        durationMs: track.durationMs || null,
        imageUrl: String(track.imageUrl || ""),
        imageCandidates: toArray(track.imageCandidates),
        localDownloadAvailable: available,
        downloadState: available ? "downloaded" : "unavailable",
        localDownloadUrl: String(download.localMediaUrl || track.localDownloadUrl || ""),
        localDownloadFile: String(download.localFileName || track.localDownloadFile || ""),
        unavailableReason: String(download.unavailableReason || row.unavailableReason || "")
      };
    });

    return {
      playlist: {
        key: String(playlist.key || playlistKey || ""),
        uri: String(playlist.uri || ""),
        name: String(playlist.name || fixture.playlistName || "Studify offline playlist"),
        ownerName: String(playlist.ownerName || ""),
        source: String(playlist.source || "studify-library"),
        downloadStatus: String(playlist.downloadStatus || ""),
        trackCount: Number(playlist.trackCount || tracks.length),
        availableTrackCount: Number(playlist.availableTrackCount || tracks.filter(function isAvailable(track) { return track.localDownloadAvailable; }).length),
        unavailableTrackCount: Number(playlist.unavailableTrackCount || tracks.filter(function isUnavailable(track) { return !track.localDownloadAvailable; }).length)
      },
      tracks: tracks,
      library: {
        schemaVersion: library.schemaVersion,
        defaultPlaylistKey: defaultPlaylistKey
      }
    };
  }

  function materializeCachedState(selection) {
    const cache = getDownloadCache();
    const playlists = cache.playlists || {};
    const resolvedKey = resolvePlaylistKey(selection || {});
    const hasSelection = Boolean(selection && (selection.key || selection.playlistKey || selection.uri || selection.href || selection.name));
    const playlist = playlists[resolvedKey] || (hasSelection ? null : firstObjectValue(playlists));
    if (!playlist) return null;
    const playlistKey = playlist.key || resolvedKey || playlistCacheKeyFromPlaylist(playlist);
    const trackRefs = toArray(playlist.trackRefs).length
      ? toArray(playlist.trackRefs)
      : toArray(playlist.trackKeys).map(function fallbackRef(trackKey, index) {
        return { songKey: trackKey, trackKey: trackKey, position: index + 1 };
      });
    const tracks = trackRefs.map(function mapCachedTrack(ref, index) {
      const trackKey = String(ref.songKey || ref.trackKey || "");
      const song = cache.songs && cache.songs[trackKey] || {};
      const download = cache.downloads && cache.downloads[trackKey] || {};
      const artistList = toArtistList(song.artists || song.artistList);
      const localUrl = String(download.localMediaUrl || download.localDownloadUrl || song.localDownloadUrl || song.localMediaUrl || "");
      const localFile = String(download.localFileName || download.localDownloadFile || song.localDownloadFile || song.localFileName || "");
      const localFilePath = String(download.localFilePath || song.localFilePath || "");
      const status = normalizeDownloadStatus(download.status || (localUrl ? "audio" : "metadata"));
      return {
        index: index,
        position: Number(ref.position || index + 1),
        key: String(song.key || song.songKey || trackKey || "cached:" + index),
        songKey: String(song.songKey || song.key || trackKey || "cached:" + index),
        uri: String(song.uri || ""),
        spotifyHref: String(song.spotifyHref || ""),
        title: String(song.title || "Untitled track"),
        artists: artistList.length ? artistList.join(", ") : String(song.artists || ""),
        artistList: artistList,
        album: String(song.album || ""),
        duration: String(song.duration || ""),
        durationMs: song.durationMs || null,
        explicit: Boolean(song.explicit),
        dateAdded: String(ref.dateAdded || ref.dateAddedText || ""),
        dateAddedText: String(ref.dateAddedText || ref.dateAdded || ""),
        dateAddedTimestamp: Number(ref.dateAddedTimestamp || 0) || null,
        imageUrl: String(song.imageUrl || ""),
        imageCandidates: toArray(song.imageCandidates),
        metadataAvailable: true,
        localDownloadAvailable: status === "audio" && Boolean(localUrl),
        globallyDownloaded: status !== "missing" && Boolean(cache.downloads && cache.downloads[trackKey]),
        downloadState: status === "audio" ? "downloaded" : status,
        localDownloadUrl: localUrl,
        localDownloadFile: localFile,
        localFilePath: localFilePath,
        unavailableReason: localUrl ? "" : String(download.unavailableReason || "metadata cached; local audio pending")
      };
    }).sort(compareDateAddedOldestFirst).map(function reindex(track, index) {
      return Object.assign({}, track, { index: index });
    });
    return {
      playlist: {
        key: String(playlist.key || playlistKey || ""),
        uri: String(playlist.uri || ""),
        href: String(playlist.href || ""),
        name: String(playlist.name || fixture.playlistName || "Cached playlist"),
        ownerName: String(playlist.ownerName || ""),
        imageUrl: String(playlist.imageUrl || ""),
        imageCandidates: toArray(playlist.imageCandidates),
        trackCountText: String(playlist.trackCountText || ""),
        durationText: String(playlist.durationText || ""),
        subtitleText: String(playlist.subtitleText || ""),
        descriptionText: String(playlist.descriptionText || ""),
        heroBackground: String(playlist.heroBackground || ""),
        dominantColor: String(playlist.dominantColor || ""),
        capturedAt: String(playlist.capturedAt || ""),
        capturedFrom: String(playlist.capturedFrom || ""),
        source: "studify-download-cache",
        downloadStatus: "metadata",
        trackCount: Number(playlist.trackCount || tracks.length),
        availableTrackCount: tracks.filter(function available(track) { return track.localDownloadAvailable; }).length,
        unavailableTrackCount: tracks.filter(function unavailable(track) { return !track.localDownloadAvailable; }).length
      },
      tracks: tracks,
      library: {
        schemaVersion: 1,
        defaultPlaylistKey: playlistKey,
        source: "studify-download-cache"
      }
    };
  }

  function playlistCacheKeyFromPlaylist(playlist) {
    const uriKey = playlistKeyFromUri(playlist && playlist.uri);
    if (uriKey) return uriKey.toLowerCase();
    const hrefKey = playlistKeyFromUri(playlist && playlist.href);
    if (hrefKey) return hrefKey.toLowerCase();
    const nameKey = normalize(playlist && playlist.name).replace(/\s+/g, "-");
    return nameKey ? "studify:name:" + nameKey : "cached-playlist";
  }

  function getOfflineState(selection) {
    const libraryState = materializeCachedState(selection) || materializeLibraryState(selection);
    const tracks = libraryState ? libraryState.tracks : normalizeLegacyTracks();
    const playlist = libraryState ? libraryState.playlist : {
      name: tracks[0] && fixture.playlistName ? String(fixture.playlistName) : String(fixture.name || "Studify offline playlist"),
      source: "studify-fixture",
      trackCount: tracks.length,
      availableTrackCount: tracks.filter(function isAvailable(track) { return track.localDownloadAvailable; }).length,
      unavailableTrackCount: tracks.filter(function isUnavailable(track) { return !track.localDownloadAvailable; }).length
    };
    return Promise.resolve({
      mode: global.__studifyModeStore ? global.__studifyModeStore.get() : "online",
      playlist: playlist,
      tracks: tracks,
      library: libraryState && libraryState.library || null
    });
  }

  function getPlaylistState(selection) {
    const library = getLibrary();
    const key = resolvePlaylistKey(selection || {});
    const cachedState = key ? materializeCachedState({ key: key }) : null;
    if (cachedState) {
      cachedState.mode = global.__studifyModeStore ? global.__studifyModeStore.get() : "online";
      cachedState.seeded = true;
      cachedState.selection = selection || null;
      return Promise.resolve(cachedState);
    }
    if ((!library || !key)) {
      return Promise.resolve({
        mode: global.__studifyModeStore ? global.__studifyModeStore.get() : "online",
        seeded: false,
        selection: selection || null,
        playlist: {
          key: "",
          uri: String(selection && selection.uri || ""),
          name: String(selection && selection.name || "Unavailable playlist"),
          source: "studify-library",
          downloadStatus: "none",
          trackCount: 0,
          availableTrackCount: 0,
          unavailableTrackCount: 0
        },
        tracks: [],
        library: library ? { schemaVersion: library.schemaVersion, defaultPlaylistKey: library.indexes && library.indexes.defaultPlaylistKey || "" } : null
      });
    }
    return getOfflineState({ key: key }).then(function withSeededFlag(state) {
      state.seeded = true;
      state.selection = selection || null;
      return state;
    });
  }

  function setMode(mode) {
    if (global.__studifyModeStore) {
      global.__studifyModeStore.set(mode);
    }
    return Promise.resolve({ ok: true, mode: global.__studifyModeStore ? global.__studifyModeStore.get() : mode });
  }

  function startDownload(context) {
    return Promise.resolve({
      ok: true,
      status: "queued",
      context: context || null,
      note: "Backend adapter not connected; bridge event captured locally."
    });
  }

  global.__studifyBackendClient = {
    version: "1.4.0",
    getOfflineState: getOfflineState,
    getPlaylistState: getPlaylistState,
    getPlaylists: getPlaylists,
    resolvePlaylistKey: resolvePlaylistKey,
    setMode: setMode,
    startDownload: startDownload,
    getLibrary: getLibrary,
    getDownloadCache: getDownloadCache
  };
})(window);
