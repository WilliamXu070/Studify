const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { migrateToV3, trackIdFromUri } = require("./studify-cache");

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".opus", ".ogg", ".flac", ".wav", ".aac", ".webm"]);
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

function ensureSldlDirs(cacheRoot) {
  const dirs = {
    audio: path.join(cacheRoot, "audio"),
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

function relativeToCache(cacheRoot, filePath) {
  return path.relative(path.resolve(cacheRoot), path.resolve(filePath)).replace(/\\/g, "/");
}

function scanAudioFiles(cacheRoot) {
  const audioDir = path.join(cacheRoot, "audio");
  const found = {};
  for (const filePath of walkAudioFiles(audioDir)) {
    const normalized = filePath.replace(/\\/g, "/");
    const match = normalized.match(/(?:spotify[^A-Za-z0-9]+track[^A-Za-z0-9]+)?([A-Za-z0-9]{22})(?=\.[A-Za-z0-9]+$|[^A-Za-z0-9])/i);
    if (!match) continue;
    found[match[1]] = relativeToCache(cacheRoot, filePath);
  }
  return found;
}

function playlistTrackIds(cache, playlistKey) {
  const playlist = cache && cache.playlists && cache.playlists[playlistKey] || {};
  return (Array.isArray(playlist.tracks) ? playlist.tracks : [])
    .map((track) => trackIdFromUri(track && track.uri))
    .filter((id) => /^[A-Za-z0-9]{22}$/.test(id));
}

function planSldl({ cache, cacheRoot, playlistKey, csvPath, sldlBin = "sldl", credentials = soulseekCredentials() }) {
  if (!csvPath) throw new Error("planSldl requires csvPath.");
  const dirs = ensureSldlDirs(cacheRoot);
  const audioBefore = scanAudioFiles(cacheRoot);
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

function applyAudioFilesToCache(cache, audioByTrackId) {
  const next = migrateToV3(cache);
  for (const [songUri, song] of Object.entries(next.songs || {})) {
    const trackId = trackIdFromUri(songUri) || trackIdFromUri(song && song.uri);
    const local = trackId && audioByTrackId[trackId];
    if (!local) continue;
    song.music = {
      ...(song.music || {}),
      local,
      status: "audio"
    };
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

function writeCache(cachePath, cache) {
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
}

async function runSldlForCache({ cachePath, cacheRoot, playlistKey, csvPath, dryRun = false, timeoutMs, mockFilesDir } = {}) {
  if (!cachePath || !cacheRoot || !playlistKey || !csvPath) {
    throw new Error("runSldlForCache requires cachePath, cacheRoot, playlistKey, and csvPath.");
  }
  const cache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const dirs = ensureSldlDirs(cacheRoot);
  const { env, toolsDir, downloadDir } = buildSldlEnv({ dirs });
  const sldlBin = resolveSldlBin(env);
  const credentials = soulseekCredentials(env);
  const plan = planSldl({ cache, cacheRoot, playlistKey, csvPath, sldlBin, credentials });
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
    commands: plan.commands.map((command) => displayArgs(command.args)),
    commandResults,
    stdoutLog,
    stderrLog,
    toolsDir,
    downloadDir,
    sldlBin,
    cachePath,
    csvPath
  };
}

module.exports = {
  AUDIO_EXTENSIONS,
  applyAudioFilesToCache,
  buildSldlEnv,
  ensureSldlDirs,
  planSldl,
  playlistTrackIds,
  runSldlForCache,
  scanAudioFiles,
  soulseekCredentials
};
