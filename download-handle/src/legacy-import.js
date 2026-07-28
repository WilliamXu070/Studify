const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const {
  migrateToV3,
  trackIdFromUri,
  updatePlaylistDownloadSummaries,
  writeJsonAtomicSync
} = require("./studify-cache");

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".opus", ".ogg", ".flac", ".wav", ".aac", ".webm"]);

function defaultLocalMediaRoot(env = process.env) {
  return path.resolve(
    String(env.STUDIFY_LOCAL_MEDIA_ROOT || "").trim() ||
    path.join(env.USERPROFILE || os.homedir(), "Desktop", "Spotify")
  );
}

function walkAudioFiles(root) {
  const found = [];
  if (!fs.existsSync(root)) return found;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const filePath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      found.push(...walkAudioFiles(filePath));
      continue;
    }
    if (entry.isFile() && AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) found.push(filePath);
  }
  return found;
}

function normalizeIdentity(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function canonicalTrackIdFromText(value) {
  const text = String(value || "");
  const explicit = text.match(/(?:spotify[\s:_-]*track[\s:_-]*|open\.spotify\.com\/track\/)([A-Za-z0-9]{22})(?:[^A-Za-z0-9]|$)/i);
  if (explicit) return explicit[1];
  const standalone = text.match(/(?:^|[^A-Za-z0-9])([A-Za-z0-9]{22})(?:[^A-Za-z0-9]|$)/);
  return standalone ? standalone[1] : "";
}

function resolveFfprobe(env = process.env) {
  const configured = String(env.STUDIFY_FFPROBE_BIN || env.FFPROBE_BIN || "").trim();
  const candidates = [
    configured,
    path.join(path.resolve(__dirname, "..", ".."), "scripts", "tools", process.platform === "win32" ? "ffprobe.exe" : "ffprobe")
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  const probe = process.platform === "win32"
    ? spawnSync("where.exe", ["ffprobe.exe"], { encoding: "utf8", env })
    : spawnSync("sh", ["-lc", "command -v ffprobe"], { encoding: "utf8", env });
  if (probe.status !== 0) return "";
  return String(probe.stdout || "").split(/\r?\n/).map((line) => line.trim()).find(Boolean) || "";
}

function probeMediaFile(filePath, options = {}) {
  const ffprobeBin = options.ffprobeBin || resolveFfprobe(options.env);
  if (!ffprobeBin) {
    return { ok: false, tags: {}, durationMs: null, error: "ffprobe is unavailable" };
  }
  const result = spawnSync(ffprobeBin, [
    "-v", "error",
    "-show_entries", "format=format_name,duration:format_tags:stream=codec_type,codec_name",
    "-of", "json",
    filePath
  ], {
    encoding: "utf8",
    windowsHide: true,
    timeout: Number(options.timeoutMs || 30000)
  });
  if (result.status !== 0) {
    return {
      ok: false,
      tags: {},
      durationMs: null,
      error: String(result.stderr || result.error && result.error.message || `ffprobe exited ${result.status}`).trim()
    };
  }
  try {
    const parsed = JSON.parse(String(result.stdout || "{}"));
    const format = parsed && parsed.format || {};
    const audioStreams = (Array.isArray(parsed && parsed.streams) ? parsed.streams : [])
      .filter((stream) => String(stream && stream.codec_type || "").toLowerCase() === "audio");
    const tags = Object.fromEntries(
      Object.entries(format.tags || {}).map(([key, value]) => [String(key).toLowerCase(), String(value || "")])
    );
    const durationSeconds = Number(format.duration);
    return {
      ok: true,
      tags,
      durationMs: Number.isFinite(durationSeconds) ? Math.round(durationSeconds * 1000) : null,
      formatName: String(format.format_name || "").toLowerCase(),
      audioCodec: String(audioStreams[0] && audioStreams[0].codec_name || "").toLowerCase(),
      audioStreamCount: audioStreams.length,
      error: ""
    };
  } catch (error) {
    return { ok: false, tags: {}, durationMs: null, error: `invalid ffprobe JSON: ${error.message}` };
  }
}

function fileSignature(root, filePath) {
  const stat = fs.statSync(filePath);
  return {
    relativePath: path.relative(root, filePath).replace(/\\/g, "/"),
    size: stat.size,
    mtimeMs: Math.round(stat.mtimeMs)
  };
}

function signatureKey(signature) {
  return `${signature.relativePath.toLowerCase()}|${signature.size}|${signature.mtimeMs}`;
}

function tagsTrackId(tags) {
  const preferredKeys = ["spotify_track_id", "spotifytrackid", "spotify_id", "spotifyid", "uri", "url", "comment", "description"];
  for (const key of preferredKeys) {
    const id = canonicalTrackIdFromText(tags && tags[key]);
    if (id) return id;
  }
  for (const value of Object.values(tags || {})) {
    const id = canonicalTrackIdFromText(value);
    if (id) return id;
  }
  return "";
}

function tagValue(tags, keys) {
  for (const key of keys) {
    const value = String(tags && tags[key] || "").trim();
    if (value) return value;
  }
  return "";
}

function artistMatches(song, taggedArtist) {
  const wanted = normalizeIdentity(taggedArtist);
  if (!wanted) return false;
  const authors = Array.isArray(song && song.authors) ? song.authors.map(normalizeIdentity).filter(Boolean) : [];
  return authors.includes(wanted) || normalizeIdentity(authors.join(" ")) === wanted;
}

function matchProbeToSong(cache, filePath, probe) {
  const songs = Object.values(cache && cache.songs || {});
  const canonicalId = canonicalTrackIdFromText(path.basename(filePath)) || tagsTrackId(probe.tags);
  if (canonicalId) {
    const canonicalUri = `spotify:track:${canonicalId}`;
    return cache.songs && cache.songs[canonicalUri]
      ? { songUri: canonicalUri, method: "canonical-track-id", candidates: [canonicalUri] }
      : { songUri: "", method: "canonical-track-id-missing", candidates: [] };
  }

  const title = tagValue(probe.tags, ["title"]);
  const artist = tagValue(probe.tags, ["artist", "album_artist", "albumartist"]);
  if (!title || !artist) return { songUri: "", method: "insufficient-tags", candidates: [] };
  let candidates = songs.filter((song) => normalizeIdentity(song && song.name) === normalizeIdentity(title) && artistMatches(song, artist));
  if (candidates.length > 1) {
    const album = tagValue(probe.tags, ["album"]);
    if (album) {
      const albumMatches = candidates.filter((song) => normalizeIdentity(song && song.album) === normalizeIdentity(album));
      if (albumMatches.length) candidates = albumMatches;
    }
  }
  if (candidates.length > 1 && Number.isFinite(Number(probe.durationMs))) {
    const durationMatches = candidates.filter((song) => {
      const expected = Number(song && song.lengthMs);
      return Number.isFinite(expected) && Math.abs(expected - Number(probe.durationMs)) <= 2000;
    });
    if (durationMatches.length) candidates = durationMatches;
  }
  return {
    songUri: candidates.length === 1 ? candidates[0].uri : "",
    method: candidates.length === 1 ? "exact-title-artist" : (candidates.length > 1 ? "ambiguous-metadata" : "metadata-no-match"),
    candidates: candidates.map((song) => song.uri)
  };
}

function resolveMappedPath(music, cacheRoot) {
  const local = String(music && music.local || "");
  if (!local) return "";
  if (path.isAbsolute(local)) return path.resolve(local);
  const root = String(music && music.localRoot || "").trim();
  return path.resolve(root || cacheRoot, local);
}

function degradeMissingMappings(cache, cacheRoot) {
  let missingCount = 0;
  for (const song of Object.values(cache && cache.songs || {})) {
    const music = song && song.music || {};
    if (music.status !== "audio" || !music.local) continue;
    const mappedPath = resolveMappedPath(music, cacheRoot);
    if (mappedPath && fs.existsSync(mappedPath) && fs.statSync(mappedPath).isFile()) continue;
    song.music = {
      ...music,
      local: "",
      localRoot: "",
      status: "metadata",
      error: "local audio file is no longer present"
    };
    missingCount += 1;
  }
  return missingCount;
}

function importLegacyDesktopMedia(options = {}) {
  const cacheRoot = path.resolve(String(options.cacheRoot || ""));
  const cachePath = path.resolve(String(options.cachePath || path.join(cacheRoot, "studify-cache.json")));
  const rootPath = path.resolve(String(options.rootPath || defaultLocalMediaRoot(options.env)));
  const manifestPath = path.resolve(String(options.manifestPath || path.join(cacheRoot, "legacy-desktop-import.json")));
  if (!cacheRoot || !fs.existsSync(cachePath)) throw new Error(`Studify schema v3 cache does not exist: ${cachePath}`);
  if (!fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) {
    throw new Error(`Legacy media root does not exist: ${rootPath}`);
  }

  const cache = migrateToV3(JSON.parse(fs.readFileSync(cachePath, "utf8")), { cacheRoot });
  const files = walkAudioFiles(rootPath).sort((a, b) => a.localeCompare(b));
  const signatures = files.map((filePath) => fileSignature(rootPath, filePath));
  const catalogSignature = Object.values(cache.songs || {})
    .map((song) => [song.uri, song.name, song.authors, song.album, song.lengthMs])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const fingerprint = crypto.createHash("sha256")
    .update(JSON.stringify({ rootPath: rootPath.toLowerCase(), signatures, catalogSignature }))
    .digest("hex");
  let previousManifest = {};
  if (fs.existsSync(manifestPath)) {
    try { previousManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); } catch (_) {}
  }
  if (
    options.force !== true &&
    previousManifest.status === "completed" &&
    previousManifest.fingerprint === fingerprint
  ) {
    return {
      ok: true,
      status: "completed",
      scannedCount: files.length,
      mappedCount: Number(previousManifest.mappedCount || 0),
      ambiguousCount: Number(previousManifest.ambiguousCount || 0),
      missingCount: Number(previousManifest.missingCount || 0),
      probeFailureCount: Number(previousManifest.probeFailureCount || 0),
      fingerprint,
      alreadyCompleted: true,
      cachePath,
      manifestPath,
      rootPath
    };
  }

  const previousProbeCache = previousManifest.probeCache && typeof previousManifest.probeCache === "object"
    ? previousManifest.probeCache
    : {};
  const nextProbeCache = {};
  const probe = typeof options.probe === "function" ? options.probe : (filePath) => probeMediaFile(filePath, options);
  const matches = [];
  let probeFailureCount = 0;
  for (let index = 0; index < files.length; index += 1) {
    const filePath = files[index];
    const signature = signatures[index];
    const key = signatureKey(signature);
    const mediaProbe = previousProbeCache[key] || probe(filePath);
    nextProbeCache[key] = mediaProbe;
    if (!mediaProbe.ok) probeFailureCount += 1;
    const matched = matchProbeToSong(cache, filePath, mediaProbe);
    matches.push({ filePath, signature, probe: mediaProbe, ...matched });
  }

  const bySong = new Map();
  for (const match of matches.filter((entry) => entry.songUri)) {
    if (!bySong.has(match.songUri)) bySong.set(match.songUri, []);
    bySong.get(match.songUri).push(match);
  }
  const ambiguousPaths = new Set(matches.filter((entry) => entry.candidates.length > 1).map((entry) => entry.filePath));
  let mappedCount = 0;
  const importedAt = new Date().toISOString();
  for (const [songUri, songMatches] of bySong.entries()) {
    const canonicalMatches = songMatches.filter((entry) => entry.method === "canonical-track-id");
    const preferred = canonicalMatches.length ? canonicalMatches : songMatches;
    if (preferred.length !== 1) {
      for (const entry of preferred) ambiguousPaths.add(entry.filePath);
      continue;
    }
    const match = preferred[0];
    const song = cache.songs[songUri];
    const durationMs = Number.isFinite(Number(match.probe.durationMs))
      ? Number(match.probe.durationMs)
      : Number.isFinite(Number(song.lengthMs)) ? Number(song.lengthMs) : null;
    song.music = {
      ...(song.music || {}),
      local: match.signature.relativePath,
      localRoot: rootPath,
      status: "audio",
      duration: durationMs === null ? null : durationMs / 1000,
      durationMs,
      size: match.signature.size,
      mtime: new Date(match.signature.mtimeMs).toISOString(),
      mtimeMs: match.signature.mtimeMs,
      artworkIdentity: song.uri,
      provenance: {
        source: "legacy-desktop-import",
        method: match.method,
        importedAt,
        fingerprint
      },
      error: ""
    };
    mappedCount += 1;
  }

  const missingCount = degradeMissingMappings(cache, cacheRoot);
  updatePlaylistDownloadSummaries(cache);
  cache.updatedAt = importedAt;
  writeJsonAtomicSync(cachePath, cache);
  const manifest = {
    schemaVersion: 1,
    status: "completed",
    completedAt: importedAt,
    rootPath,
    fingerprint,
    scannedCount: files.length,
    mappedCount,
    ambiguousCount: ambiguousPaths.size,
    missingCount,
    probeFailureCount,
    ambiguous: matches
      .filter((entry) => ambiguousPaths.has(entry.filePath))
      .map((entry) => ({
        relativePath: entry.signature.relativePath,
        method: entry.method,
        candidates: entry.candidates
      })),
    probeFailures: matches
      .filter((entry) => !entry.probe.ok)
      .map((entry) => ({
        relativePath: entry.signature.relativePath,
        error: String(entry.probe.error || "ffprobe failed")
      })),
    probeCache: nextProbeCache,
    files: signatures
  };
  writeJsonAtomicSync(manifestPath, manifest);
  return {
    ok: true,
    status: "completed",
    scannedCount: files.length,
    mappedCount,
    ambiguousCount: ambiguousPaths.size,
    missingCount,
    probeFailureCount,
    fingerprint,
    alreadyCompleted: false,
    cachePath,
    manifestPath,
    rootPath
  };
}

module.exports = {
  AUDIO_EXTENSIONS,
  canonicalTrackIdFromText,
  defaultLocalMediaRoot,
  degradeMissingMappings,
  importLegacyDesktopMedia,
  matchProbeToSong,
  normalizeIdentity,
  probeMediaFile,
  resolveFfprobe,
  walkAudioFiles
};
