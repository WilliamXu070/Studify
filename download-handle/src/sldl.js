const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const {
  applyAudioFilesToCache,
  migrateToV3,
  trackIdFromUri,
  writeJsonAtomicSync
} = require("./studify-cache");
const {
  matchProbeToSong,
  probeMediaFile,
  walkAudioFiles: walkLegacyAudioFiles
} = require("./legacy-import");

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".opus", ".ogg", ".flac", ".wav", ".aac", ".webm"]);
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
const DEFAULT_SOULSEEK_USERNAME = "william_xu";
const DEFAULT_SOULSEEK_PASSWORD = "wILLiam9750@";

function repoRootFromHere() {
  return path.resolve(__dirname, "..", "..");
}

function defaultToolsDir() {
  return path.join(repoRootFromHere(), "scripts", "tools");
}

function defaultDownloadSldlDir() {
  return path.join(process.env.USERPROFILE || process.env.HOME || "", "Downloads", "sldl_win-x86_self-contained");
}

function ensureSldlDirs(cacheRoot, mediaRoot = "") {
  const dirs = {
    audio: path.resolve(mediaRoot || path.join(cacheRoot, "audio")),
    logs: path.join(cacheRoot, "logs"),
    tmp: path.join(cacheRoot, "tmp"),
    sldlHome: path.join(cacheRoot, "sldl-home")
  };
  for (const dir of Object.values(dirs)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dirs;
}

function commandExists(command, env = process.env) {
  const probe = process.platform === "win32"
    ? spawnSync("where.exe", [command], { encoding: "utf8", env })
    : spawnSync("sh", ["-lc", `command -v ${JSON.stringify(command)}`], { encoding: "utf8", env });
  if (probe.status !== 0) return "";
  return String(probe.stdout || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0] || "";
}

function buildSldlEnv(options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  const dirs = options.dirs || {};
  const toolsDir = path.resolve(options.toolsDir || env.STUDIFY_TOOLS_DIR || defaultToolsDir());
  const downloadDir = defaultDownloadSldlDir();
  const pathEntries = [];
  if (fs.existsSync(toolsDir)) pathEntries.push(toolsDir);
  if (downloadDir && fs.existsSync(downloadDir)) pathEntries.push(downloadDir);
  if (pathEntries.length) {
    env.PATH = `${pathEntries.join(path.delimiter)}${path.delimiter}${env.PATH || ""}`;
  }
  if (dirs.sldlHome) {
    env.USERPROFILE = dirs.sldlHome;
    env.HOME = dirs.sldlHome;
  }
  return { env, toolsDir, downloadDir };
}

function resolveSldlBin(env = process.env) {
  const configured = String(env.SLDL_BIN || env.STUDIFY_SLDL_BIN || "").trim();
  if (configured) return configured;
  const found = commandExists("sldl", env) || commandExists("sldl.exe", env);
  if (!found) {
    throw new Error("sldl executable not found. Install slsk-batchdl/sldl or set SLDL_BIN.");
  }
  return found;
}

function soulseekCredentials(env = process.env) {
  const username = String(env.STUDIFY_SOULSEEK_USER || env.SOULSEEK_USER || DEFAULT_SOULSEEK_USERNAME).trim();
  const password = String(env.STUDIFY_SOULSEEK_PASS || env.SOULSEEK_PASS || DEFAULT_SOULSEEK_PASSWORD);
  if (!username || !password) {
    throw new Error("Soulseek username/password are required for sldl downloads.");
  }
  return { username, password };
}

function walkAudioFiles(root) {
  const found = [];
  if (!fs.existsSync(root)) return found;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      found.push(...walkAudioFiles(fullPath));
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (AUDIO_EXTENSIONS.has(ext)) found.push(fullPath);
  }
  return found;
}

function relativeToRoot(root, filePath) {
  return path.relative(path.resolve(root), path.resolve(filePath)).replace(/\\/g, "/");
}

function scanAudioFiles(cacheRoot, options = {}) {
  const audioDir = path.resolve(options.mediaRoot || path.join(cacheRoot, "audio"));
  const localRoot = path.resolve(options.localRoot || (options.mediaRoot ? audioDir : cacheRoot));
  const found = {};
  for (const filePath of walkAudioFiles(audioDir)) {
    const normalized = filePath.replace(/\\/g, "/");
    if (/(?:^|\/)studify-test-[^/]*\.(?:wav|mp3|flac|m4a|ogg|opus|aac|webm)$/i.test(normalized)) continue;
    const match = normalized.match(/(?:spotify[^A-Za-z0-9]+track[^A-Za-z0-9]+)?([A-Za-z0-9]{22})(?=\.[A-Za-z0-9]+$|[^A-Za-z0-9])/i);
    if (!match) continue;
    if (options.records === true) {
      const stat = fs.statSync(filePath);
      found[match[1]] = {
        local: relativeToRoot(localRoot, filePath),
        localRoot,
        status: "audio",
        size: stat.size,
        mtime: stat.mtime.toISOString(),
        mtimeMs: Math.round(stat.mtimeMs),
        artworkIdentity: `spotify:track:${match[1]}`,
        provenance: {
          source: String(options.source || "soulseek-download"),
          method: "canonical-track-id",
          importedAt: String(options.importedAt || new Date().toISOString()),
          downloader: String(options.downloader || "sldl")
        }
      };
    } else {
      found[match[1]] = relativeToRoot(localRoot, filePath);
    }
  }
  return found;
}

function audioFileSignatures(mediaRoot) {
  const result = {};
  for (const filePath of walkLegacyAudioFiles(mediaRoot)) {
    const stat = fs.statSync(filePath);
    result[path.resolve(filePath).toLowerCase()] = `${stat.size}|${Math.round(stat.mtimeMs)}`;
  }
  return result;
}

function mediaMapping(filePath, mediaRoot, songUri, options = {}) {
  const stat = fs.statSync(filePath);
  const durationMs = Number.isFinite(Number(options.durationMs)) ? Number(options.durationMs) : null;
  return {
    local: relativeToRoot(mediaRoot, filePath),
    localRoot: path.resolve(mediaRoot),
    status: "audio",
    duration: durationMs === null ? null : durationMs / 1000,
    durationMs,
    size: stat.size,
    mtime: stat.mtime.toISOString(),
    mtimeMs: Math.round(stat.mtimeMs),
    artworkIdentity: songUri,
    provenance: {
      source: "soulseek-download",
      method: String(options.method || "canonical-track-id"),
      importedAt: String(options.importedAt || new Date().toISOString()),
      downloader: "sldl"
    },
    error: ""
  };
}

function mapFinalizedAudioFiles({ cache, mediaRoot, trackIds = [], beforeSignatures = {}, probe } = {}) {
  const importedAt = new Date().toISOString();
  const allowedUris = new Set(trackIds.map((id) => `spotify:track:${id}`));
  const mappings = scanAudioFiles("", {
    mediaRoot,
    localRoot: mediaRoot,
    records: true,
    source: "soulseek-download",
    importedAt,
    downloader: "sldl"
  });
  for (const [trackId, mapping] of Object.entries(mappings)) {
    const song = cache.songs && cache.songs[`spotify:track:${trackId}`];
    const durationMs = Number(song && song.lengthMs);
    if (Number.isFinite(durationMs)) {
      mapping.durationMs = durationMs;
      mapping.duration = durationMs / 1000;
    }
  }

  const metadataMatches = new Map();
  const probeFile = typeof probe === "function" ? probe : probeMediaFile;
  for (const filePath of walkLegacyAudioFiles(mediaRoot)) {
    const resolved = path.resolve(filePath);
    const stat = fs.statSync(resolved);
    const key = resolved.toLowerCase();
    const signature = `${stat.size}|${Math.round(stat.mtimeMs)}`;
    if (beforeSignatures[key] === signature) continue;
    if (canonicalTrackIdFromPath(resolved)) continue;
    const mediaProbe = probeFile(resolved);
    const matched = matchProbeToSong(cache, resolved, mediaProbe);
    if (!matched.songUri || (allowedUris.size && !allowedUris.has(matched.songUri))) continue;
    if (!metadataMatches.has(matched.songUri)) metadataMatches.set(matched.songUri, []);
    metadataMatches.get(matched.songUri).push({ filePath: resolved, mediaProbe, method: matched.method });
  }
  const ambiguousSongUris = [];
  for (const [songUri, matches] of metadataMatches.entries()) {
    const trackId = trackIdFromUri(songUri);
    if (mappings[trackId]) continue;
    if (matches.length !== 1) {
      ambiguousSongUris.push(songUri);
      continue;
    }
    const match = matches[0];
    const song = cache.songs && cache.songs[songUri];
    mappings[trackId] = mediaMapping(match.filePath, mediaRoot, songUri, {
      durationMs: Number.isFinite(Number(match.mediaProbe.durationMs))
        ? Number(match.mediaProbe.durationMs)
        : song && song.lengthMs,
      method: match.method,
      importedAt
    });
  }
  return { mappings, ambiguousSongUris };
}

function canonicalTrackIdFromPath(filePath) {
  const normalized = String(filePath || "").replace(/\\/g, "/");
  const match = normalized.match(/(?:spotify[^A-Za-z0-9]+track[^A-Za-z0-9]+)?([A-Za-z0-9]{22})(?=\.[A-Za-z0-9]+$|[^A-Za-z0-9])/i);
  return match ? match[1] : "";
}

function walkFiles(root) {
  const found = [];
  if (!fs.existsSync(root)) return found;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) found.push(...walkFiles(fullPath));
    else if (entry.isFile()) found.push(fullPath);
  }
  return found;
}

function scanArtworkFiles(cacheRoot) {
  const scan = (root) => {
    const found = {};
    for (const filePath of walkFiles(root)) {
      if (!IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) continue;
      const match = path.basename(filePath).match(/(?:^|[^A-Za-z0-9])([A-Za-z0-9]{22})(?=[^A-Za-z0-9]|\.)/i);
      if (!match) continue;
      found[match[1]] = relativeToRoot(cacheRoot, filePath);
    }
    return found;
  };
  return {
    playlists: scan(path.join(cacheRoot, "artwork", "playlists")),
    tracks: scan(path.join(cacheRoot, "artwork", "tracks"))
  };
}

function applyArtworkFilesToCache(cache, artworkByIdentity) {
  const next = migrateToV3(cache);
  const playlistArtwork = artworkByIdentity && artworkByIdentity.playlists || {};
  const trackArtwork = artworkByIdentity && artworkByIdentity.tracks || {};
  for (const playlist of Object.values(next.playlists || {})) {
    const playlistId = String(playlist && playlist.id || playlist && playlist.uri || "").split(":").pop();
    const local = playlistArtwork[playlistId];
    if (local) playlist.image = { ...(playlist.image || {}), local };
  }
  for (const [songUri, song] of Object.entries(next.songs || {})) {
    const local = trackArtwork[trackIdFromUri(songUri)];
    if (local) song.image = { ...(song.image || {}), local };
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

function playlistTrackIds(cache, playlistKey) {
  const playlist = cache && cache.playlists && cache.playlists[playlistKey] || {};
  return (Array.isArray(playlist.tracks) ? playlist.tracks : [])
    .map((track) => trackIdFromUri(track && track.uri))
    .filter((id) => /^[A-Za-z0-9]{22}$/.test(id));
}

function schemaAudioMappings(cache, cacheRoot) {
  const found = {};
  for (const [songUri, song] of Object.entries(cache && cache.songs || {})) {
    const trackId = trackIdFromUri(songUri);
    const music = song && song.music || {};
    if (!trackId || music.status !== "audio" || !music.local) continue;
    const localRoot = path.resolve(String(music.localRoot || cacheRoot));
    const filePath = path.isAbsolute(music.local) ? path.resolve(music.local) : path.resolve(localRoot, music.local);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) continue;
    found[trackId] = {
      ...music,
      local: path.isAbsolute(music.local) ? filePath.replace(/\\/g, "/") : String(music.local).replace(/\\/g, "/"),
      localRoot,
      status: "audio"
    };
  }
  return found;
}

function planSldl({ cache, cacheRoot, mediaRoot = "", playlistKey, csvPath, sldlBin = "sldl", credentials = soulseekCredentials() }) {
  if (!csvPath) throw new Error("planSldl requires csvPath.");
  const dirs = ensureSldlDirs(cacheRoot, mediaRoot);
  const audioBefore = {
    ...scanAudioFiles(cacheRoot, { mediaRoot: dirs.audio, localRoot: dirs.audio }),
    ...schemaAudioMappings(cache, cacheRoot)
  };
  const trackIds = playlistTrackIds(cache, playlistKey);
  const missingTrackIds = trackIds.filter((id) => !audioBefore[id]);
  const commands = [];
  let mode = "skipped";
  if (missingTrackIds.length > 0) {
    mode = "csv";
    commands.push({
      mode,
      args: [
        sldlBin,
        csvPath,
        "--input-type", "csv",
        "--artist-col", "Artist Name(s)",
        "--title-col", "Track Name",
        "--album-col", "Album Name",
        "--length-col", "Duration (ms)",
        "--time-format", "ms",
        "--path", dirs.audio,
        "--user", credentials.username,
        "--pass", credentials.password,
        "--name-format", "{uri}",
        "--pref-format", "flac,mp3,m4a,opus,ogg,wav,aac",
        "--config", "none",
        "--no-progress",
        "--skip-music-dir", dirs.audio
      ],
      requestedTrackIds: missingTrackIds
    });
  }
  return {
    mode,
    dirs,
    trackIds,
    audioBefore,
    alreadyDownloadedTrackIds: trackIds.filter((id) => audioBefore[id]),
    missingTrackIds,
    commands
  };
}

function timestampForFile() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function appendLine(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${text}\n`, "utf8");
}

function displayArgs(args) {
  return args.map((arg, index) => {
    const previous = index > 0 ? args[index - 1] : "";
    return previous === "--pass" ? "<redacted>" : arg;
  });
}

function runCommand(command, options = {}) {
  return new Promise((resolve) => {
    const startedAt = new Date().toISOString();
    const child = spawn(command.args[0], command.args.slice(1), {
      cwd: options.cwd || repoRootFromHere(),
      env: options.env,
      windowsHide: true
    });
    let timedOut = false;
    const timeoutMs = Number(options.timeoutMs || 60 * 60 * 1000);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    appendLine(options.stdoutLog, `\n=== ${startedAt} START ${displayArgs(command.args).join(" ")} ===`);
    appendLine(options.stderrLog, `\n=== ${startedAt} START ${displayArgs(command.args).join(" ")} ===`);
    child.stdout.on("data", (chunk) => fs.appendFileSync(options.stdoutLog, chunk));
    child.stderr.on("data", (chunk) => fs.appendFileSync(options.stderrLog, chunk));
    child.on("error", (err) => {
      clearTimeout(timer);
      appendLine(options.stderrLog, `PROCESS_ERROR: ${String(err.message || err)}`);
      resolve({ ...command, args: displayArgs(command.args), pid: child.pid || null, returncode: -1, timedOut, error: String(err.message || err) });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      appendLine(options.stdoutLog, `=== END code=${code} signal=${signal || ""} timeout=${timedOut} ===`);
      appendLine(options.stderrLog, `=== END code=${code} signal=${signal || ""} timeout=${timedOut} ===`);
      resolve({ ...command, args: displayArgs(command.args), pid: child.pid || null, returncode: code ?? -1, signal: signal || "", timedOut, error: "" });
    });
  });
}

function localAssetState(cacheRoot, relativePath) {
  const relative = String(relativePath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!relative || /^[a-z]+:/i.test(relative)) return { relativePath: relative, exists: false };
  const root = path.resolve(cacheRoot);
  const absolutePath = path.resolve(root, relative);
  const insideRoot = absolutePath === root || absolutePath.startsWith(root + path.sep);
  return {
    relativePath: relative,
    exists: insideRoot && fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile()
  };
}

function playlistMediaRecords(cache, cacheRoot, playlistKey = "") {
  const normalized = migrateToV3(cache, { cacheRoot });
  const keys = playlistKey ? [playlistKey] : Object.keys(normalized.playlists || {});
  const records = [];
  for (const key of keys) {
    const playlist = normalized.playlists && normalized.playlists[key];
    if (!playlist) continue;
    const playlistImage = localAssetState(cacheRoot, playlist.image && playlist.image.local);
    for (const reference of Array.isArray(playlist.tracks) ? playlist.tracks : []) {
      const song = normalized.songs && normalized.songs[reference.uri];
      if (!song) continue;
      const audioRoot = String(song.music && song.music.localRoot || cacheRoot);
      const audio = localAssetState(audioRoot, song.music && song.music.local);
      const image = localAssetState(cacheRoot, song.image && song.image.local);
      records.push({
        playlistUri: String(playlist.uri || key),
        playlistName: String(playlist.name || ""),
        playlistPosition: Number(reference.position || records.length + 1),
        playlistImageLocal: playlistImage.relativePath,
        playlistImageExists: playlistImage.exists,
        sourceTrackUri: String(song.uri || reference.uri),
        sourceTrackId: trackIdFromUri(song.uri || reference.uri),
        title: String(song.name || ""),
        artists: Array.isArray(song.authors) ? song.authors.map(String) : [],
        album: String(song.album || ""),
        imageLocal: image.relativePath,
        imageRemote: String(song.image && song.image.remote || ""),
        imageExists: image.exists,
        musicLocal: audio.relativePath,
        musicLocalRoot: audioRoot,
        musicStatus: String(song.music && song.music.status || "metadata"),
        audioExists: audio.exists
      });
    }
  }
  return records;
}

function reconcileDownloadedMedia({ cachePath, cacheRoot, mediaRoot = "", playlistKey = "" } = {}) {
  if (!cachePath || !cacheRoot) {
    throw new Error("reconcileDownloadedMedia requires cachePath and cacheRoot.");
  }
  if (!fs.existsSync(cachePath)) {
    throw new Error(`Studify cache does not exist: ${cachePath}`);
  }
  const cache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const resolvedMediaRoot = path.resolve(mediaRoot || path.join(cacheRoot, "audio"));
  const mappingRoot = mediaRoot ? resolvedMediaRoot : path.resolve(cacheRoot);
  const audioByTrackId = scanAudioFiles(cacheRoot, {
    mediaRoot: resolvedMediaRoot,
    localRoot: mappingRoot,
    records: true,
    source: "explicit-reconciliation"
  });
  const artworkByIdentity = scanArtworkFiles(cacheRoot);
  const audioCache = applyAudioFilesToCache(cache, audioByTrackId, { clearMissingAudio: true, clearAllMissing: true });
  const updatedCache = applyArtworkFilesToCache(audioCache, artworkByIdentity);
  writeJsonAtomicSync(cachePath, updatedCache);
  const records = playlistMediaRecords(updatedCache, cacheRoot, playlistKey);
  return {
    ok: true,
    status: "reconciled",
    schemaVersion: 3,
    cachePath,
    cacheRoot,
    mediaRoot: resolvedMediaRoot,
    playlistKey,
    scannedAudioCount: Object.keys(audioByTrackId).length,
    scannedArtworkCount: Object.keys(artworkByIdentity.playlists).length + Object.keys(artworkByIdentity.tracks).length,
    mappedAudioCount: records.filter((record) => record.musicStatus === "audio" && record.audioExists).length,
    mappedArtworkCount: records.filter((record) => record.imageExists).length,
    records
  };
}

async function runSldlForCache({
  cachePath,
  cacheRoot,
  mediaRoot = "",
  playlistKey,
  csvPath,
  dryRun = false,
  timeoutMs,
  mockFilesDir,
  sldlBin: configuredSldlBin = "",
  credentials: configuredCredentials = null
} = {}) {
  if (!cachePath || !cacheRoot || !playlistKey || !csvPath) {
    throw new Error("runSldlForCache requires cachePath, cacheRoot, playlistKey, and csvPath.");
  }
  const cache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const dirs = ensureSldlDirs(cacheRoot, mediaRoot);
  const { env, toolsDir, downloadDir } = buildSldlEnv({ dirs });
  const sldlBin = configuredSldlBin || resolveSldlBin(env);
  const credentials = configuredCredentials || soulseekCredentials(env);
  const plan = planSldl({ cache, cacheRoot, mediaRoot: dirs.audio, playlistKey, csvPath, sldlBin, credentials });
  const beforeSignatures = audioFileSignatures(dirs.audio);
  if (mockFilesDir) {
    for (const command of plan.commands) {
      command.args.push("--mock-files-dir", mockFilesDir, "--mock-files-no-read-tags");
    }
  }
  const stamp = timestampForFile();
  const stdoutLog = path.join(dirs.logs, `sldl-${stamp}.stdout.log`);
  const stderrLog = path.join(dirs.logs, `sldl-${stamp}.stderr.log`);
  const commandResults = [];
  if (dryRun) {
    for (const command of plan.commands) {
      commandResults.push({ ...command, args: displayArgs(command.args), returncode: 0, dryRun: true, pid: null });
    }
  } else {
    for (const command of plan.commands) {
      commandResults.push(await runCommand(command, { env, stdoutLog, stderrLog, timeoutMs }));
      const last = commandResults[commandResults.length - 1];
      if (last.returncode !== 0) break;
    }
  }
  const finalized = mapFinalizedAudioFiles({
    cache,
    mediaRoot: dirs.audio,
    trackIds: plan.trackIds,
    beforeSignatures
  });
  const audioAfter = {
    ...schemaAudioMappings(cache, cacheRoot),
    ...finalized.mappings
  };
  const audioCache = applyAudioFilesToCache(cache, audioAfter);
  const updatedCache = applyArtworkFilesToCache(audioCache, scanArtworkFiles(cacheRoot));
  writeJsonAtomicSync(cachePath, updatedCache);
  const audioTrackIds = plan.trackIds.filter((id) => audioAfter[id]);
  const missingAfterDownload = plan.trackIds.filter((id) => !audioAfter[id]);
  const failed = commandResults.some((result) => result.returncode !== 0);
  return {
    ok: !failed && missingAfterDownload.length === 0,
    mode: plan.mode,
    trackCount: plan.trackIds.length,
    alreadyDownloadedCount: plan.alreadyDownloadedTrackIds.length,
    requestedDownloadCount: plan.missingTrackIds.length,
    audioCount: audioTrackIds.length,
    missingAfterDownload,
    ambiguousAfterDownload: finalized.ambiguousSongUris,
    commands: plan.commands.map((command) => displayArgs(command.args)),
    commandResults,
    stdoutLog,
    stderrLog,
    toolsDir,
    downloadDir,
    mediaRoot: dirs.audio,
    sldlBin,
    cachePath,
    csvPath
  };
}

module.exports = {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  applyArtworkFilesToCache,
  audioFileSignatures,
  applyAudioFilesToCache,
  buildSldlEnv,
  ensureSldlDirs,
  mapFinalizedAudioFiles,
  planSldl,
  playlistMediaRecords,
  reconcileDownloadedMedia,
  playlistTrackIds,
  runSldlForCache,
  scanAudioFiles,
  scanArtworkFiles,
  schemaAudioMappings,
  soulseekCredentials
};
