const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { applyAudioFilesToCache, trackIdFromUri } = require("./studify-cache");

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".opus", ".ogg", ".flac", ".wav", ".aac", ".webm"]);

function ensureSpotdlDirs(cacheRoot) {
  const dirs = {
    audio: path.join(cacheRoot, "audio"),
    logs: path.join(cacheRoot, "logs"),
    tmp: path.join(cacheRoot, "tmp"),
    spotdlHome: path.join(cacheRoot, "spotdl-home")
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

function repoRootFromHere() {
  return path.resolve(__dirname, "..", "..");
}

function defaultToolsDir() {
  return path.join(repoRootFromHere(), "scripts", "tools");
}

function buildSpotdlEnv(options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  const dirs = options.dirs || {};
  const toolsDir = path.resolve(options.toolsDir || env.STUDIFY_TOOLS_DIR || defaultToolsDir());
  if (fs.existsSync(toolsDir)) {
    env.PATH = `${toolsDir}${path.delimiter}${env.PATH || ""}`;
  }
  if (dirs.spotdlHome) {
    env.USERPROFILE = dirs.spotdlHome;
    env.HOME = dirs.spotdlHome;
  }
  return { env, toolsDir };
}

function resolveSpotdlBin(env = process.env) {
  const configured = String(env.SPOTDL_BIN || "").trim();
  if (configured) return configured;
  const found = commandExists("spotdl", env);
  if (!found) {
    throw new Error("spotdl executable not found. Install spotdl or set SPOTDL_BIN.");
  }
  return found;
}

function scanAudioFiles(cacheRoot) {
  const audioDir = path.join(cacheRoot, "audio");
  const found = {};
  if (!fs.existsSync(audioDir)) return found;
  for (const entry of fs.readdirSync(audioDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) continue;
    const trackId = path.basename(entry.name, ext);
    if (!/^[A-Za-z0-9]{22}$/.test(trackId)) continue;
    found[trackId] = path.join("audio", entry.name).replace(/\\/g, "/");
  }
  return found;
}

function playlistUrlFromKey(playlistKey) {
  const id = String(playlistKey || "").replace(/^spotify:playlist:/i, "");
  if (!/^[A-Za-z0-9]{22}$/.test(id)) {
    throw new Error(`Cannot build playlist URL from playlist key: ${playlistKey}`);
  }
  return `https://open.spotify.com/playlist/${id}`;
}

function trackUrlFromId(trackId) {
  return `https://open.spotify.com/track/${trackId}`;
}

function playlistTrackIds(cache, playlistKey) {
  const playlist = cache && cache.playlists && cache.playlists[playlistKey] || {};
  return (Array.isArray(playlist.tracks) ? playlist.tracks : [])
    .map((track) => trackIdFromUri(track && track.uri))
    .filter((id) => /^[A-Za-z0-9]{22}$/.test(id));
}

function planSpotdl({ cache, cacheRoot, playlistKey, spotdlBin = "spotdl" }) {
  const dirs = ensureSpotdlDirs(cacheRoot);
  const audioBefore = scanAudioFiles(cacheRoot);
  const trackIds = playlistTrackIds(cache, playlistKey);
  const missingTrackIds = trackIds.filter((id) => !audioBefore[id]);
  const outputTemplate = path.join(dirs.audio, "{track-id}.{output-ext}");
  const commands = [];
  let mode = "skipped";
  if (missingTrackIds.length === trackIds.length && trackIds.length > 0) {
    mode = "playlist";
    commands.push({
      mode,
      args: [spotdlBin, "download", playlistUrlFromKey(playlistKey), "--output", outputTemplate],
      requestedTrackIds: missingTrackIds
    });
  } else if (missingTrackIds.length > 0) {
    mode = "tracks";
    for (const trackId of missingTrackIds) {
      commands.push({
        mode: "track",
        args: [spotdlBin, "download", trackUrlFromId(trackId), "--output", outputTemplate],
        requestedTrackIds: [trackId]
      });
    }
  }
  return {
    mode,
    dirs,
    trackIds,
    audioBefore,
    alreadyDownloadedTrackIds: trackIds.filter((id) => audioBefore[id]),
    missingTrackIds,
    outputTemplate,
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
    appendLine(options.stdoutLog, `\n=== ${startedAt} START ${command.args.join(" ")} ===`);
    appendLine(options.stderrLog, `\n=== ${startedAt} START ${command.args.join(" ")} ===`);
    child.stdout.on("data", (chunk) => fs.appendFileSync(options.stdoutLog, chunk));
    child.stderr.on("data", (chunk) => fs.appendFileSync(options.stderrLog, chunk));
    child.on("error", (err) => {
      clearTimeout(timer);
      appendLine(options.stderrLog, `PROCESS_ERROR: ${String(err.message || err)}`);
      resolve({ ...command, pid: child.pid || null, returncode: -1, timedOut, error: String(err.message || err) });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      appendLine(options.stdoutLog, `=== END code=${code} signal=${signal || ""} timeout=${timedOut} ===`);
      appendLine(options.stderrLog, `=== END code=${code} signal=${signal || ""} timeout=${timedOut} ===`);
      resolve({ ...command, pid: child.pid || null, returncode: code ?? -1, signal: signal || "", timedOut, error: "" });
    });
  });
}

function writeCache(cachePath, cache) {
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
}

async function runSpotdlForCache({ cachePath, cacheRoot, playlistKey, dryRun = false, timeoutMs } = {}) {
  if (!cachePath || !cacheRoot || !playlistKey) {
    throw new Error("runSpotdlForCache requires cachePath, cacheRoot, and playlistKey.");
  }
  const cache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const dirs = ensureSpotdlDirs(cacheRoot);
  const { env, toolsDir } = buildSpotdlEnv({ dirs });
  const spotdlBin = resolveSpotdlBin(env);
  const plan = planSpotdl({ cache, cacheRoot, playlistKey, spotdlBin });
  const stamp = timestampForFile();
  const stdoutLog = path.join(dirs.logs, `spotdl-${stamp}.stdout.log`);
  const stderrLog = path.join(dirs.logs, `spotdl-${stamp}.stderr.log`);
  const commandResults = [];
  if (dryRun) {
    for (const command of plan.commands) {
      commandResults.push({ ...command, returncode: 0, dryRun: true, pid: null });
    }
  } else {
    for (const command of plan.commands) {
      commandResults.push(await runCommand(command, { env, stdoutLog, stderrLog, timeoutMs }));
      const last = commandResults[commandResults.length - 1];
      if (last.returncode !== 0) break;
    }
  }
  const audioAfter = scanAudioFiles(cacheRoot);
  const updatedCache = applyAudioFilesToCache(cache, audioAfter);
  writeCache(cachePath, updatedCache);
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
    commands: plan.commands.map((command) => command.args),
    commandResults,
    stdoutLog,
    stderrLog,
    toolsDir,
    spotdlBin,
    cachePath
  };
}

module.exports = {
  AUDIO_EXTENSIONS,
  buildSpotdlEnv,
  ensureSpotdlDirs,
  planSpotdl,
  playlistTrackIds,
  runSpotdlForCache,
  scanAudioFiles
};
