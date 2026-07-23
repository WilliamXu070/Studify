const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { fileURLToPath } = require("url");

function emptyStudifyCache() {
  return {
    schemaVersion: 3,
    updatedAt: "",
    playlists: {},
    songs: {}
  };
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function durationTextFromMs(value) {
  const totalSeconds = Math.max(0, Math.floor(Number(value || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function timestampMs(value) {
  const time = Date.parse(String(value || ""));
  return Number.isFinite(time) ? time : null;
}

function spotifyIdFromRef(value, type) {
  const raw = String(value || "").trim();
  if (/^[A-Za-z0-9]{22}$/.test(raw)) return raw;
  const expression = new RegExp(`(?:spotify:${type}:|/${type}/)([A-Za-z0-9]{22})(?:[/?#]|$)?`, "i");
  const match = raw.match(expression);
  return match ? match[1] : "";
}

function playlistIdFromRef(value) {
  return spotifyIdFromRef(value, "playlist");
}

function trackIdFromUri(uri) {
  return spotifyIdFromRef(uri, "track") || String(uri || "").replace(/^spotify:track:/i, "");
}

function canonicalPlaylistUri(value) {
  const raw = String(value || "").trim();
  if (/^(?:spotify:collection:tracks|studify:special:liked-songs)$/i.test(raw) || /\/collection\/tracks(?:[/?#]|$)/i.test(raw)) {
    return "spotify:collection:tracks";
  }
  const id = playlistIdFromRef(value);
  if (id) return `spotify:playlist:${id}`;
  return raw;
}

function canonicalSongUri(value) {
  const id = trackIdFromUri(value);
  if (id && /^[A-Za-z0-9]{22}$/.test(id)) return `spotify:track:${id}`;
  return String(value || "").trim();
}

function bestImageUrl(images) {
  const image = toArray(images).find((candidate) => candidate && candidate.url);
  return image ? String(image.url || "") : "";
}

function imageCandidates(images) {
  const seen = new Set();
  return toArray(images)
    .map((image) => String(image && image.url || ""))
    .filter((url) => {
      if (!url || seen.has(url)) return false;
      seen.add(url);
      return true;
    });
}

function candidateUrls(values) {
  return toArray(values)
    .map((value) => {
      if (value && typeof value === "object") return String(value.url || "");
      return String(value || "");
    })
    .filter((value) => /^https?:\/\//i.test(value));
}

function playlistUrlFromId(id) {
  return id ? `https://open.spotify.com/playlist/${id}` : "";
}

function trackUrlFromId(id) {
  return id ? `https://open.spotify.com/track/${id}` : "";
}

function safeSegment(value) {
  return String(value || "asset")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 96) || "asset";
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];
  for (const value of toArray(values)) {
    const text = String(value || "").trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    result.push(text);
  }
  return result;
}

function toRelativeLocation(value, cacheRoot = "") {
  const raw = String(value || "").trim();
  if (!raw || /^https?:\/\//i.test(raw)) return "";
  let filePath = raw;
  if (/^file:/i.test(raw)) {
    try {
      filePath = fileURLToPath(raw);
    } catch (_) {
      return raw;
    }
  }
  if (!cacheRoot) return filePath.replace(/\\/g, "/");
  try {
    const relative = path.relative(path.resolve(cacheRoot), path.resolve(filePath));
    if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
      return relative.replace(/\\/g, "/");
    }
  } catch (_) {
    return filePath.replace(/\\/g, "/");
  }
  return filePath.replace(/\\/g, "/");
}

function splitImageLocations(imageUrl, remoteImageUrl, candidates, cacheRoot) {
  const remote = String(remoteImageUrl || (/^https?:\/\//i.test(String(imageUrl || "")) ? imageUrl : "") || "").trim();
  const local = toRelativeLocation(/^https?:\/\//i.test(String(imageUrl || "")) ? "" : imageUrl, cacheRoot);
  return {
    local,
    remote,
    candidates: uniqueStrings(candidateUrls(candidates).concat(remote ? [remote] : []))
  };
}

function splitMusicLocation(download, song, cacheRoot) {
  const local = toRelativeLocation(
    download && (download.localMediaUrl || download.localDownloadUrl || download.localFilePath) ||
    song && (song.localMediaUrl || song.localDownloadUrl || song.localFilePath) ||
    "",
    cacheRoot
  );
  const status = local ? "audio" : String(download && download.status || "metadata").toLowerCase();
  return {
    local,
    status: status === "audio" && local ? "audio" : "metadata"
  };
}

function emptyImage(remote = "") {
  return { local: "", remote: String(remote || ""), candidates: remote ? [String(remote)] : [] };
}

function emptyMusic() {
  return {
    local: "",
    localRoot: "",
    status: "metadata",
    duration: null,
    durationMs: null,
    size: null,
    mtime: "",
    mtimeMs: null,
    artworkIdentity: "",
    provenance: {},
    error: ""
  };
}

function finiteNumberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeProvenance(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, entry]) => key && entry !== undefined && entry !== null)
      .map(([key, entry]) => [String(key), typeof entry === "object" ? JSON.parse(JSON.stringify(entry)) : entry])
  );
}

function normalizeMusicRecord(music) {
  const source = music && typeof music === "object" ? music : {};
  const local = String(source.local || "").replace(/\\/g, "/");
  const durationMs = finiteNumberOrNull(source.durationMs);
  const duration = finiteNumberOrNull(source.duration);
  return {
    local,
    localRoot: String(source.localRoot || ""),
    status: local && String(source.status || "audio").toLowerCase() === "audio" ? "audio" : "metadata",
    duration: duration !== null ? duration : (durationMs !== null ? durationMs / 1000 : null),
    durationMs: durationMs !== null ? durationMs : (duration !== null ? Math.round(duration * 1000) : null),
    size: finiteNumberOrNull(source.size),
    mtime: String(source.mtime || ""),
    mtimeMs: finiteNumberOrNull(source.mtimeMs),
    artworkIdentity: String(source.artworkIdentity || ""),
    provenance: normalizeProvenance(source.provenance),
    error: String(source.error || "")
  };
}

function normalizePlaylistRecord(playlist) {
  const uri = canonicalPlaylistUri(playlist && (playlist.uri || playlist.playlistKey || playlist.key || playlist.id));
  const id = playlistIdFromRef(uri);
  return {
    uri,
    id,
    kind: String(playlist && playlist.kind || (uri === "spotify:collection:tracks" ? "liked-songs" : "playlist")),
    catalogSource: String(playlist && playlist.catalogSource || ""),
    catalogSeenAt: String(playlist && playlist.catalogSeenAt || ""),
    nativeMountedAt: String(playlist && playlist.nativeMountedAt || ""),
    downloadStatus: String(playlist && playlist.downloadStatus || "metadata-only"),
    downloadedTrackCount: Math.max(0, Number(playlist && playlist.downloadedTrackCount || 0) || 0),
    unavailableTrackCount: Math.max(0, Number(playlist && playlist.unavailableTrackCount || 0) || 0),
    trackCount: Math.max(0, Number(playlist && playlist.trackCount || 0) || 0),
    name: String(playlist && playlist.name || "Spotify playlist"),
    owner: String(playlist && (playlist.owner || playlist.ownerName) || ""),
    image: playlist && playlist.image && typeof playlist.image === "object"
      ? {
        local: String(playlist.image.local || ""),
        remote: String(playlist.image.remote || ""),
        candidates: uniqueStrings(playlist.image.candidates)
      }
      : emptyImage(),
    tracks: toArray(playlist && playlist.tracks)
      .map((track, index) => ({
        uri: canonicalSongUri(track && (track.uri || track.songKey || track.trackKey)),
        position: Number(track && track.position || index + 1),
        dateAdded: String(track && (track.dateAdded || track.dateAddedText) || ""),
        dateAddedTimestamp: track && track.dateAddedTimestamp !== undefined ? track.dateAddedTimestamp : timestampMs(track && track.dateAdded),
        addedBy: String(track && track.addedBy || "")
      }))
      .filter((track) => track.uri)
  };
}

function normalizeSongRecord(song) {
  const uri = canonicalSongUri(song && (song.uri || song.songKey || song.key || song.id));
  const id = trackIdFromUri(uri);
  const image = song && song.image && typeof song.image === "object" ? song.image : emptyImage();
  const music = song && song.music && typeof song.music === "object" ? song.music : emptyMusic();
  return {
    uri,
    id,
    name: String(song && (song.name || song.title) || "Untitled track"),
    authors: uniqueStrings(song && (song.authors || song.artists || song.artistList)),
    album: String(song && song.album || ""),
    image: {
      local: String(image.local || ""),
      remote: String(image.remote || ""),
      candidates: uniqueStrings(image.candidates)
    },
    music: normalizeMusicRecord(music),
    lengthMs: song && song.lengthMs !== undefined ? song.lengthMs : song && song.durationMs !== undefined ? song.durationMs : null,
    lengthText: String(song && (song.lengthText || song.duration) || ""),
    playlists: toArray(song && song.playlists)
      .map((membership) => ({
        uri: canonicalPlaylistUri(membership && (membership.uri || membership.playlistKey)),
        name: String(membership && membership.name || membership && membership.playlistName || ""),
        position: Number(membership && membership.position || 0) || null,
        dateAdded: String(membership && (membership.dateAdded || membership.dateAddedText) || ""),
        dateAddedTimestamp: membership && membership.dateAddedTimestamp !== undefined ? membership.dateAddedTimestamp : timestampMs(membership && membership.dateAdded)
      }))
      .filter((membership) => membership.uri)
  };
}

function mergePlaylistTracks(current, incoming, replace = false) {
  const byUri = new Map();
  for (const track of replace ? [] : toArray(current)) {
    if (track && track.uri) byUri.set(track.uri.toLowerCase(), { ...track });
  }
  for (const track of toArray(incoming)) {
    if (!track || !track.uri) continue;
    byUri.set(track.uri.toLowerCase(), { ...track });
  }
  return Array.from(byUri.values()).sort((a, b) => Number(a.position || 0) - Number(b.position || 0));
}

function mergeSongMemberships(current, incoming) {
  const byUri = new Map();
  for (const membership of [...toArray(current), ...toArray(incoming)]) {
    if (!membership || !membership.uri) continue;
    byUri.set(membership.uri.toLowerCase(), { ...(byUri.get(membership.uri.toLowerCase()) || {}), ...membership });
  }
  return Array.from(byUri.values()).sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")) || Number(a.position || 0) - Number(b.position || 0));
}

function mergeImage(current, incoming) {
  const remote = incoming.remote || current.remote || "";
  return {
    local: incoming.local || current.local || "",
    remote,
    candidates: uniqueStrings(candidateUrls(incoming.candidates).concat(candidateUrls(current.candidates), remote ? [remote] : []))
  };
}

function mergeMusic(current, incoming) {
  const existing = normalizeMusicRecord(current);
  const next = normalizeMusicRecord(incoming);
  if (!next.local && existing.local) return existing;
  if (!next.local) return { ...existing, ...next, local: "", localRoot: "", status: "metadata" };
  return normalizeMusicRecord({
    ...existing,
    ...next,
    local: next.local,
    localRoot: next.localRoot || existing.localRoot,
    status: "audio",
    provenance: {
      ...normalizeProvenance(existing.provenance),
      ...normalizeProvenance(next.provenance)
    }
  });
}

function updatePlaylistDownloadSummaries(cache) {
  for (const playlist of Object.values(cache && cache.playlists || {})) {
    const tracks = toArray(playlist && playlist.tracks);
    let downloadedTrackCount = 0;
    for (const track of tracks) {
      const song = cache.songs && cache.songs[canonicalSongUri(track && track.uri)];
      const music = song && song.music || {};
      if (music.status === "audio" && music.local) downloadedTrackCount += 1;
    }
    const trackCount = tracks.length;
    const unavailableTrackCount = Math.max(0, trackCount - downloadedTrackCount);
    playlist.trackCount = trackCount;
    playlist.downloadedTrackCount = downloadedTrackCount;
    playlist.unavailableTrackCount = unavailableTrackCount;
    playlist.downloadStatus = trackCount > 0 && downloadedTrackCount === trackCount
      ? "complete"
      : downloadedTrackCount > 0
        ? "partial"
        : "metadata-only";
  }
  return cache;
}

function applyAudioFilesToCache(cache, audioByTrackId, options = {}) {
  const next = migrateToV3(cache);
  const clearMissingAudio = options.clearMissingAudio === true;
  for (const [songUri, song] of Object.entries(next.songs || {})) {
    const trackId = trackIdFromUri(songUri);
    const mapping = trackId ? audioByTrackId && audioByTrackId[trackId] : "";
    if (mapping) {
      const record = typeof mapping === "string" ? { local: mapping } : mapping;
      song.music = normalizeMusicRecord({
        ...(song.music || {}),
        ...record,
        local: String(record.local || "").replace(/\\/g, "/"),
        status: "audio",
        artworkIdentity: record.artworkIdentity || song.uri || songUri,
        error: ""
      });
      continue;
    }
    const currentLocal = String(song && song.music && song.music.local || "").replace(/\\/g, "/");
    if (clearMissingAudio && (options.clearAllMissing === true || /^audio\//i.test(currentLocal))) {
      song.music = normalizeMusicRecord({
        ...(song.music || {}),
        local: "",
        localRoot: "",
        status: "metadata",
        error: "local audio file is no longer present"
      });
    }
  }
  next.updatedAt = new Date().toISOString();
  return updatePlaylistDownloadSummaries(next);
}

function upsertPlaylist(cache, playlist, replaceTracks = false) {
  const record = normalizePlaylistRecord(playlist);
  if (!record.uri) return "";
  const existingKey = Object.keys(cache.playlists).find((key) => key.toLowerCase() === record.uri.toLowerCase());
  const key = existingKey || record.uri;
  const current = existingKey ? cache.playlists[existingKey] : {};
  if (existingKey && existingKey !== record.uri) delete cache.playlists[existingKey];
  cache.playlists[record.uri] = {
    uri: record.uri,
    id: record.id || current.id || "",
    kind: record.kind || current.kind || (record.uri === "spotify:collection:tracks" ? "liked-songs" : "playlist"),
    catalogSource: record.catalogSource || current.catalogSource || "",
    catalogSeenAt: record.catalogSeenAt || current.catalogSeenAt || "",
    nativeMountedAt: record.nativeMountedAt || current.nativeMountedAt || "",
    downloadStatus: record.downloadStatus || current.downloadStatus || "metadata-only",
    downloadedTrackCount: record.downloadedTrackCount || current.downloadedTrackCount || 0,
    unavailableTrackCount: record.unavailableTrackCount || current.unavailableTrackCount || 0,
    trackCount: record.trackCount || current.trackCount || 0,
    name: record.name || current.name || "",
    owner: record.owner || current.owner || "",
    image: mergeImage(current.image || emptyImage(), record.image || emptyImage()),
    tracks: mergePlaylistTracks(current.tracks, record.tracks, replaceTracks)
  };
  return record.uri || key;
}

function upsertSong(cache, song) {
  const record = normalizeSongRecord(song);
  if (!record.uri) return "";
  const existingKey = Object.keys(cache.songs).find((key) => key.toLowerCase() === record.uri.toLowerCase());
  const current = existingKey ? cache.songs[existingKey] : {};
  if (existingKey && existingKey !== record.uri) delete cache.songs[existingKey];
  cache.songs[record.uri] = {
    uri: record.uri,
    id: record.id || current.id || "",
    name: record.name || current.name || "",
    authors: record.authors.length ? record.authors : toArray(current.authors),
    album: record.album || current.album || "",
    image: mergeImage(current.image || emptyImage(), record.image || emptyImage()),
    music: mergeMusic(current.music || emptyMusic(), record.music || emptyMusic()),
    lengthMs: record.lengthMs !== null && record.lengthMs !== undefined ? record.lengthMs : current.lengthMs ?? null,
    lengthText: record.lengthText || current.lengthText || "",
    playlists: mergeSongMemberships(current.playlists, record.playlists)
  };
  return record.uri;
}

function songSignature(song) {
  return [
    normalizeText(song && song.name),
    toArray(song && song.authors).map(normalizeText).sort().join(";")
  ].join("|");
}

function collapseDuplicateSongs(cache) {
  const canonicalBySignature = new Map();
  for (const [uri, song] of Object.entries(cache.songs)) {
    if (/^spotify:track:/i.test(uri)) {
      const signature = songSignature(song);
      if (signature !== "||") canonicalBySignature.set(signature, uri);
    }
  }
  for (const [uri, song] of Object.entries({ ...cache.songs })) {
    if (/^spotify:track:/i.test(uri)) continue;
    const canonicalUri = canonicalBySignature.get(songSignature(song));
    if (!canonicalUri || !cache.songs[canonicalUri]) continue;
    cache.songs[canonicalUri].playlists = mergeSongMemberships(cache.songs[canonicalUri].playlists, song.playlists);
    cache.songs[canonicalUri].music = mergeMusic(cache.songs[canonicalUri].music, song.music || emptyMusic());
    delete cache.songs[uri];
    for (const playlist of Object.values(cache.playlists)) {
      playlist.tracks = toArray(playlist.tracks)
        .map((track) => track.uri === uri ? { ...track, uri: canonicalUri } : track);
      playlist.tracks = mergePlaylistTracks([], playlist.tracks, true);
    }
  }
}

function pruneOrphanMemberships(cache) {
  const playlistUris = new Set(Object.keys(cache.playlists).map((key) => key.toLowerCase()));
  for (const song of Object.values(cache.songs)) {
    song.playlists = toArray(song.playlists).filter((membership) => playlistUris.has(String(membership.uri || "").toLowerCase()));
  }
}

function pruneOrphanSongs(cache) {
  for (const [uri, song] of Object.entries(cache.songs || {})) {
    const memberships = toArray(song && song.playlists);
    const local = String(song && song.music && song.music.local || "");
    if (!memberships.length && !local) delete cache.songs[uri];
  }
}

function normalizeV3(cache) {
  const normalized = emptyStudifyCache();
  normalized.updatedAt = String(cache && cache.updatedAt || "");
  for (const playlist of Object.values(cache && cache.playlists || {})) {
    upsertPlaylist(normalized, playlist, true);
  }
  for (const song of Object.values(cache && cache.songs || {})) {
    upsertSong(normalized, song);
  }
  pruneOrphanMemberships(normalized);
  collapseDuplicateSongs(normalized);
  return updatePlaylistDownloadSummaries(normalized);
}

function migrateV2ToV3(cache, options = {}) {
  const migrated = emptyStudifyCache();
  migrated.updatedAt = String(cache && cache.updatedAt || "");
  const cacheRoot = options.cacheRoot || "";
  const v2Playlists = cache && cache.playlists || {};
  const v2Songs = cache && cache.songs || {};
  const v2Downloads = cache && cache.downloads || {};
  const v2SongPlaylists = cache && cache.songPlaylists || {};

  for (const [playlistKey, playlist] of Object.entries(v2Playlists)) {
    const uri = canonicalPlaylistUri(playlist && (playlist.uri || playlist.playlistKey || playlist.key || playlistKey));
    const playlistImage = splitImageLocations(playlist && playlist.imageUrl, playlist && playlist.remoteImageUrl, playlist && playlist.imageCandidates, cacheRoot);
    const tracks = (toArray(playlist && playlist.trackRefs).length ? toArray(playlist.trackRefs) : toArray(playlist && playlist.trackKeys).map((trackKey, index) => ({ songKey: trackKey, position: index + 1 })))
      .map((ref, index) => ({
        uri: canonicalSongUri(ref && (ref.songKey || ref.trackKey)),
        position: Number(ref && ref.position || index + 1),
        dateAdded: String(ref && (ref.dateAdded || ref.dateAddedText) || ""),
        dateAddedTimestamp: ref && ref.dateAddedTimestamp !== undefined ? ref.dateAddedTimestamp : timestampMs(ref && ref.dateAdded),
        addedBy: String(ref && ref.addedBy || "")
      }))
      .filter((track) => track.uri);
    upsertPlaylist(migrated, {
      uri,
      id: playlistIdFromRef(uri),
      name: playlist && playlist.name,
      owner: playlist && (playlist.ownerName || playlist.owner),
      image: playlistImage,
      tracks
    }, true);
  }

  for (const [songKey, song] of Object.entries(v2Songs)) {
    const uri = canonicalSongUri(song && (song.uri || song.songKey || song.key || songKey));
    const download = v2Downloads[songKey] || v2Downloads[uri] || {};
    const memberships = toArray(v2SongPlaylists[songKey] || v2SongPlaylists[uri])
      .map((entry) => ({
        uri: canonicalPlaylistUri(entry && (entry.playlistKey || entry.uri)),
        name: entry && (entry.playlistName || entry.name),
        position: entry && entry.position,
        dateAdded: entry && (entry.dateAdded || entry.dateAddedText),
        dateAddedTimestamp: entry && entry.dateAddedTimestamp
      }));
    upsertSong(migrated, {
      uri,
      name: song && (song.title || song.name),
      authors: song && (song.artists || song.artistList || song.authors),
      album: song && song.album,
      image: splitImageLocations(song && song.imageUrl, song && song.remoteImageUrl, song && song.imageCandidates, cacheRoot),
      music: splitMusicLocation(download, song, cacheRoot),
      lengthMs: song && song.durationMs,
      lengthText: song && song.duration,
      playlists: memberships
    });
  }

  for (const playlist of Object.values(migrated.playlists)) {
    for (const track of playlist.tracks) {
      const song = migrated.songs[track.uri];
      if (!song) continue;
      song.playlists = mergeSongMemberships(song.playlists, [{
        uri: playlist.uri,
        name: playlist.name,
        position: track.position,
        dateAdded: track.dateAdded,
        dateAddedTimestamp: track.dateAddedTimestamp
      }]);
    }
  }

  pruneOrphanMemberships(migrated);
  collapseDuplicateSongs(migrated);
  return migrated;
}

function migrationError(detail) {
  const error = new Error(`rebuild-required: ${detail}`);
  error.code = "STUDIFY_CACHE_REBUILD_REQUIRED";
  return error;
}

function requireObject(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw migrationError(`${field} must be an object`);
  }
  return value;
}

function migrateV1ToV3(cache, options = {}) {
  const playlists = requireObject(cache.playlists, "playlists");
  const tracks = requireObject(cache.tracks, "tracks");
  const playlistTracks = requireObject(cache.playlistTracks, "playlistTracks");
  const downloads = cache.downloads === undefined ? {} : requireObject(cache.downloads, "downloads");
  const syntheticV2 = {
    schemaVersion: 2,
    updatedAt: String(cache.profile && cache.profile.builtAt || cache.updatedAt || ""),
    playlists: {},
    songs: tracks,
    songPlaylists: {},
    downloads
  };
  for (const [playlistKey, playlistValue] of Object.entries(playlists)) {
    const playlist = requireObject(playlistValue, `playlist ${playlistKey}`);
    const rawRefs = toArray(playlistTracks[playlistKey]).length
      ? toArray(playlistTracks[playlistKey])
      : toArray(playlist.trackRefs).length
        ? toArray(playlist.trackRefs)
        : toArray(playlist.trackKeys);
    const refs = rawRefs.map((entry, index) => {
      if (entry && typeof entry === "object") {
        return {
          ...entry,
          songKey: entry.songKey || entry.trackKey || entry.key || entry.uri,
          position: Number(entry.position || index + 1)
        };
      }
      return { songKey: String(entry || ""), position: index + 1 };
    }).filter((entry) => entry.songKey);
    syntheticV2.playlists[playlistKey] = { ...playlist, trackRefs: refs };
    for (const ref of refs) {
      if (!syntheticV2.songPlaylists[ref.songKey]) syntheticV2.songPlaylists[ref.songKey] = [];
      syntheticV2.songPlaylists[ref.songKey].push({
        playlistKey,
        playlistName: playlist.name || "",
        position: ref.position,
        dateAdded: ref.dateAdded || ref.dateAddedText || "",
        dateAddedTimestamp: ref.dateAddedTimestamp
      });
    }
  }
  return migrateV2ToV3(syntheticV2, options);
}

function migrateToV3(cache, options = {}) {
  requireObject(cache, "cache root");
  const version = Number(cache.schemaVersion);
  if (version === 3) {
    requireObject(cache.playlists, "playlists");
    requireObject(cache.songs, "songs");
    return normalizeV3(cache);
  }
  if (version === 2) {
    requireObject(cache.playlists, "playlists");
    requireObject(cache.songs, "songs");
    requireObject(cache.songPlaylists, "songPlaylists");
    requireObject(cache.downloads, "downloads");
    return migrateV2ToV3(cache, options);
  }
  if (version === 1 && cache.tracks && cache.playlistTracks) {
    return migrateV1ToV3(cache, options);
  }
  throw migrationError(`unsupported or unrecognizable cache schemaVersion ${String(cache.schemaVersion)}`);
}

function mergeStudifyCaches(existing, incoming, options = {}) {
  const merged = migrateToV3(existing, options);
  const next = migrateToV3(incoming, options);
  merged.updatedAt = new Date().toISOString();
  for (const playlist of Object.values(next.playlists)) {
    upsertPlaylist(merged, playlist, true);
  }
  for (const song of Object.values(next.songs)) {
    upsertSong(merged, song);
  }
  pruneOrphanMemberships(merged);
  collapseDuplicateSongs(merged);
  return updatePlaylistDownloadSummaries(merged);
}

function buildMetadataCache({ playlist, items } = {}) {
  const now = new Date().toISOString();
  const requestedUri = canonicalPlaylistUri(playlist && (playlist.uri || playlist.id));
  const likedSongs = requestedUri === "spotify:collection:tracks" || playlist && playlist.kind === "liked-songs";
  const playlistId = likedSongs ? "" : String(playlist && (playlist.id || playlistIdFromRef(playlist.uri)) || "");
  if (!playlistId && !likedSongs) {
    throw new Error("Spotify playlist response did not include an id.");
  }
  const playlistUri = likedSongs ? "spotify:collection:tracks" : `spotify:playlist:${playlistId}`;
  const playlistName = String(playlist.name || (likedSongs ? "Liked Songs" : "Spotify playlist"));
  const owner = playlist.owner && typeof playlist.owner === "object" ? playlist.owner : {};
  const playlistImages = toArray(playlist.images);
  const cache = emptyStudifyCache();
  cache.updatedAt = now;

  const tracks = [];
  for (const item of toArray(items)) {
    const track = item && item.track && typeof item.track === "object" ? item.track : {};
    if (!track || String(track.type || "track").toLowerCase() !== "track") continue;
    const trackId = String(track.id || trackIdFromUri(track.uri) || "");
    const songUri = trackId ? `spotify:track:${trackId}` : canonicalSongUri(track.uri);
    if (!songUri) continue;

    const album = track.album && typeof track.album === "object" ? track.album : {};
    const artists = toArray(track.artists);
    const authorNames = artists.map((artist) => String(artist && artist.name || "")).filter(Boolean);
    const albumImages = toArray(album.images);
    const addedAt = String(item.added_at || "");
    const durationMs = Number.isFinite(Number(track.duration_ms)) ? Number(track.duration_ms) : null;
    const position = tracks.length + 1;

    tracks.push({
      uri: songUri,
      position,
      dateAdded: addedAt,
      dateAddedTimestamp: timestampMs(addedAt),
      addedBy: String(item.added_by && (item.added_by.id || item.added_by.uri) || "")
    });

    upsertSong(cache, {
      uri: songUri,
      id: trackId,
      name: String(track.name || "Untitled track"),
      authors: authorNames,
      album: String(album.name || ""),
      image: emptyImage(bestImageUrl(albumImages)),
      music: emptyMusic(),
      lengthMs: durationMs,
      lengthText: durationTextFromMs(durationMs),
      playlists: [{
        uri: playlistUri,
        name: playlistName,
        position,
        dateAdded: addedAt,
        dateAddedTimestamp: timestampMs(addedAt)
      }]
    });
    cache.songs[songUri].image.candidates = imageCandidates(albumImages);
  }

  upsertPlaylist(cache, {
    uri: playlistUri,
    id: playlistId,
    kind: likedSongs ? "liked-songs" : "playlist",
    catalogSource: String(playlist.catalogSource || (likedSongs ? "spotify-liked-songs" : "")),
    catalogSeenAt: String(playlist.catalogSeenAt || ""),
    nativeMountedAt: String(playlist.nativeMountedAt || ""),
    name: playlistName,
    owner: String(owner.display_name || owner.id || ""),
    image: emptyImage(bestImageUrl(playlistImages)),
    tracks
  }, true);
  cache.playlists[playlistUri].image.candidates = imageCandidates(playlistImages);
  return cache;
}

function extensionFromContentType(contentType) {
  const lower = String(contentType || "").toLowerCase();
  if (lower.includes("png")) return ".png";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("gif")) return ".gif";
  return ".jpg";
}

async function defaultArtworkDownloader(url, destinationBase) {
  const response = await fetch(url, { headers: { "Accept": "image/*,*/*;q=0.8" } });
  if (!response.ok) {
    throw new Error(`Artwork download failed: HTTP ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const filePath = `${destinationBase}${extensionFromContentType(response.headers.get("content-type"))}`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, bytes);
  return filePath;
}

async function localizeArtwork(cache, cacheRoot, options = {}) {
  const downloader = options.downloader || defaultArtworkDownloader;
  const seen = new Map();
  const failures = [];
  const downloaded = [];
  const retained = [];

  async function localize(remote, destinationBase) {
    const url = String(remote || "");
    if (!/^https?:\/\//i.test(url)) return "";
    if (seen.has(url)) return seen.get(url);
    const hash = crypto.createHash("sha1").update(url).digest("hex").slice(0, 10);
    try {
      const localPath = await downloader(url, `${destinationBase}-${hash}`);
      const relative = toRelativeLocation(localPath, cacheRoot);
      seen.set(url, relative);
      downloaded.push(relative);
      return relative;
    } catch (err) {
      failures.push({ url, error: String(err.message || err) });
      seen.set(url, "");
      return "";
    }
  }

  for (const playlist of Object.values(cache.playlists || {})) {
    if (playlist.image && playlist.image.local) {
      const localPath = path.isAbsolute(playlist.image.local) ? playlist.image.local : path.join(cacheRoot, playlist.image.local);
      if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
        retained.push(playlist.image.local);
        continue;
      }
    }
    const local = await localize(playlist.image && playlist.image.remote, path.join(cacheRoot, "artwork", "playlists", safeSegment(playlist.id || playlist.uri)));
    if (local) playlist.image.local = local;
  }
  for (const song of Object.values(cache.songs || {})) {
    if (song.image && song.image.local) {
      const localPath = path.isAbsolute(song.image.local) ? song.image.local : path.join(cacheRoot, song.image.local);
      if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
        retained.push(song.image.local);
        continue;
      }
    }
    const local = await localize(song.image && song.image.remote, path.join(cacheRoot, "artwork", "tracks", safeSegment(song.id || song.uri)));
    if (local) song.image.local = local;
  }
  return { downloaded, retained, failures };
}

async function writeCatalogCache({ entries, cacheRoot, complete = true, downloader } = {}) {
  if (!cacheRoot) throw new Error("writeCatalogCache requires cacheRoot.");
  if (!Array.isArray(entries)) throw new Error("writeCatalogCache requires catalog entries.");
  fs.mkdirSync(cacheRoot, { recursive: true });
  fs.mkdirSync(path.join(cacheRoot, "audio"), { recursive: true });
  fs.mkdirSync(path.join(cacheRoot, "artwork", "playlists"), { recursive: true });
  fs.mkdirSync(path.join(cacheRoot, "artwork", "tracks"), { recursive: true });

  const syncedAt = new Date().toISOString();
  let incoming = emptyStudifyCache();
  let likedTrackCount = 0;
  for (const entry of entries) {
    const playlist = { ...(entry && entry.playlist || {}) };
    const kind = String(entry && entry.kind || playlist.kind || "playlist");
    playlist.kind = kind;
    playlist.catalogSource = kind === "liked-songs" ? "spotify-liked-songs" : "spotify-user-playlists";
    playlist.catalogSeenAt = syncedAt;
    if (kind === "liked-songs") {
      playlist.uri = "spotify:collection:tracks";
      playlist.name = playlist.name || "Liked Songs";
      likedTrackCount = toArray(entry && entry.items).length;
    }
    const built = buildMetadataCache({ playlist, items: toArray(entry && entry.items) });
    incoming = mergeStudifyCaches(incoming, built, { cacheRoot });
  }

  const cachePath = path.join(cacheRoot, "studify-cache.json");
  let existing = emptyStudifyCache();
  if (fs.existsSync(cachePath)) existing = readAndMigrateStudifyCache(cachePath, { cacheRoot }).cache;
  for (const [uri, playlist] of Object.entries(incoming.playlists)) {
    const previous = existing.playlists && existing.playlists[uri];
    if (previous && previous.image && previous.image.local) playlist.image.local = previous.image.local;
  }
  for (const [uri, song] of Object.entries(incoming.songs)) {
    const previous = existing.songs && existing.songs[uri];
    if (previous && previous.image && previous.image.local) song.image.local = previous.image.local;
  }
  const artwork = await localizeArtwork(incoming, cacheRoot, { downloader });
  if (artwork.failures.length) {
    const error = new Error(`Catalog artwork stage failed for ${artwork.failures.length} item(s).`);
    error.code = "STUDIFY_CATALOG_ARTWORK_FAILED";
    error.failures = artwork.failures;
    throw error;
  }
  const activeCatalogUris = new Set(Object.keys(incoming.playlists).map((uri) => uri.toLowerCase()));

  // A successful catalog page is authoritative for that playlist's membership.
  // Remove the old memberships before merging so tracks removed on Spotify do not
  // remain attached to a still-existing playlist. Audio and artwork stay on the
  // song record and are preserved by the normal merge below.
  for (const incomingUri of Object.keys(incoming.playlists)) {
    for (const song of Object.values(existing.songs || {})) {
      song.playlists = toArray(song.playlists).filter((membership) => (
        canonicalPlaylistUri(membership && (membership.uri || membership.playlistUri || membership.key)) !== incomingUri
      ));
    }
  }
  const output = mergeStudifyCaches(existing, incoming, { cacheRoot });
  let prunedPlaylistCount = 0;
  if (complete) {
    for (const [uri, playlist] of Object.entries({ ...output.playlists })) {
      const managed = /^(?:spotify-user-playlists|spotify-liked-songs)$/.test(String(playlist && playlist.catalogSource || ""));
      if (managed && !activeCatalogUris.has(uri.toLowerCase())) {
        delete output.playlists[uri];
        prunedPlaylistCount += 1;
      }
    }
    pruneOrphanMemberships(output);
    pruneOrphanSongs(output);
  }
  updatePlaylistDownloadSummaries(output);
  output.updatedAt = syncedAt;
  writeJsonAtomicSync(cachePath, output);
  const playlistCount = Object.keys(incoming.playlists).length;
  const trackCount = Object.values(incoming.playlists).reduce((sum, playlist) => sum + toArray(playlist.tracks).length, 0);
  const preservedAudioCount = Object.values(output.songs).filter((song) => song && song.music && song.music.local && song.music.status === "audio").length;
  const fingerprintPayload = Object.values(incoming.playlists)
    .sort((a, b) => String(a.uri).localeCompare(String(b.uri)))
    .map((playlist) => ({ uri: playlist.uri, tracks: toArray(playlist.tracks).map((track) => track.uri) }));
  return {
    cache: output,
    cachePath,
    complete: complete === true,
    playlistCount,
    likedTrackCount,
    trackCount,
    preservedAudioCount,
    localizedArtworkCount: artwork.downloaded.length + artwork.retained.length,
    artworkFailures: artwork.failures,
    prunedPlaylistCount,
    catalogFingerprint: crypto.createHash("sha256").update(JSON.stringify(fingerprintPayload)).digest("hex"),
    syncedAt
  };
}

async function writeStudifyCache({ playlist, items, cacheRoot, artwork = true, downloader } = {}) {
  if (!cacheRoot) {
    throw new Error("writeStudifyCache requires cacheRoot.");
  }
  fs.mkdirSync(cacheRoot, { recursive: true });
  fs.mkdirSync(path.join(cacheRoot, "media"), { recursive: true });
  fs.mkdirSync(path.join(cacheRoot, "artwork", "playlists"), { recursive: true });
  fs.mkdirSync(path.join(cacheRoot, "artwork", "tracks"), { recursive: true });

  const incoming = buildMetadataCache({ playlist, items });
  const artworkResult = artwork ? await localizeArtwork(incoming, cacheRoot, { downloader }) : { downloaded: [], failures: [] };
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  let existing = emptyStudifyCache();
  if (fs.existsSync(cachePath)) {
    try {
      existing = readAndMigrateStudifyCache(cachePath, { cacheRoot }).cache;
    } catch (error) {
      if (error && error.code === "STUDIFY_CACHE_REBUILD_REQUIRED") throw error;
      throw migrationError(`cannot read ${cachePath}: ${error && error.message || error}`);
    }
  }
  const existingV3 = migrateToV3(existing, { cacheRoot });
  for (const [songUri, song] of Object.entries(incoming.songs || {})) {
    const existingSong = existingV3.songs[songUri];
    if (existingSong && existingSong.music && existingSong.music.local) {
      song.music = mergeMusic(existingSong.music, song.music || emptyMusic());
    }
  }
  const output = mergeStudifyCaches(existingV3, incoming, { cacheRoot });
  output.updatedAt = new Date().toISOString();
  writeJsonAtomicSync(cachePath, output);
  const playlistUri = canonicalPlaylistUri(playlist && (playlist.uri || playlist.id));
  const playlistRecord = output.playlists[playlistUri] || {};
  return {
    cache: output,
    cachePath,
    cacheRoot,
    playlistKey: playlistUri,
    playlistName: playlistRecord.name || "",
    trackCount: toArray(playlistRecord.tracks).length,
    songCount: Object.keys(output.songs || {}).length,
    artworkDownloadedCount: artworkResult.downloaded.length,
    artworkFailures: artworkResult.failures
  };
}

function writeJsonAtomicSync(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`
  );
  try {
    const descriptor = fs.openSync(temporaryPath, "wx");
    try {
      fs.writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`, "utf8");
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    fs.renameSync(temporaryPath, filePath);
  } catch (error) {
    try { fs.unlinkSync(temporaryPath); } catch (_) {}
    throw error;
  }
}

function readAndMigrateStudifyCache(cachePath, options = {}) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  } catch (error) {
    throw migrationError(`cannot parse ${cachePath}: ${error && error.message || error}`);
  }
  const sourceVersion = Number(parsed && parsed.schemaVersion);
  const migrated = migrateToV3(parsed, { ...options, cacheRoot: options.cacheRoot || path.dirname(cachePath) });
  let backupPath = "";
  if (sourceVersion === 1 || sourceVersion === 2) {
    backupPath = path.join(path.dirname(cachePath), "studify-cache.pre-v3.json");
    if (!fs.existsSync(backupPath)) {
      const temporaryBackup = `${backupPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      try {
        fs.copyFileSync(cachePath, temporaryBackup, fs.constants.COPYFILE_EXCL);
        fs.renameSync(temporaryBackup, backupPath);
      } catch (error) {
        try { fs.unlinkSync(temporaryBackup); } catch (_) {}
        throw error;
      }
    }
    writeJsonAtomicSync(cachePath, migrated);
  }
  return { cache: migrated, cachePath, backupPath, migrated: sourceVersion === 1 || sourceVersion === 2, sourceVersion };
}

module.exports = {
  applyAudioFilesToCache,
  buildMetadataCache,
  canonicalPlaylistUri,
  canonicalSongUri,
  emptyStudifyCache,
  imageCandidates,
  localizeArtwork,
  mergeStudifyCaches,
  migrateV1ToV3,
  migrateToV3,
  normalizeMusicRecord,
  readAndMigrateStudifyCache,
  safeSegment,
  trackIdFromUri,
  updatePlaylistDownloadSummaries,
  writeJsonAtomicSync,
  writeCatalogCache,
  writeStudifyCache
};
