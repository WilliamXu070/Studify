const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const { probeMediaFile } = require("./legacy-import");

const TRACK_ID_PATTERN = /^[A-Za-z0-9]{22}$/;
const LOSSY_CODECS = new Set(["aac", "mp3", "opus", "vorbis"]);

function flacError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function repoRootFromHere() {
  return path.resolve(__dirname, "..", "..");
}

function defaultFfmpegBin() {
  return path.join(
    repoRootFromHere(),
    "scripts",
    "tools",
    process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"
  );
}

function resolveFfmpegBin(configured = "") {
  const candidate = path.resolve(String(configured || defaultFfmpegBin()));
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    throw flacError("Studify's FLAC converter is not installed.", "flac_converter_missing");
  }
  return candidate;
}

function isInside(root, target) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep);
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function probeAudioCodec(mediaProbe) {
  return String(
    mediaProbe && (
      mediaProbe.audioCodec ||
      mediaProbe.codecName ||
      mediaProbe.codec
    ) || ""
  ).trim().toLowerCase();
}

function requireValidProbe(mediaProbe, validateProbe, prefix = "flac_conversion") {
  if (!mediaProbe || mediaProbe.ok !== true) {
    throw flacError("Studify could not validate converted audio.", `${prefix}_probe_failed`);
  }
  if (typeof validateProbe === "function") {
    const validation = validateProbe(mediaProbe);
    if (!validation || validation.ok !== true) {
      const reason = String(validation && validation.reason || "validation_failed")
        .replace(/[^a-z0-9_]+/gi, "_")
        .toLowerCase();
      throw flacError("Studify rejected converted audio.", `${prefix}_${reason}`);
    }
    return validation;
  }
  return {
    ok: true,
    durationMs: Number.isFinite(Number(mediaProbe.durationMs))
      ? Number(mediaProbe.durationMs)
      : null
  };
}

function metadataArgs(song, trackId) {
  const title = String(song && song.name || "").trim();
  const artists = (Array.isArray(song && song.authors) ? song.authors : [])
    .map((artist) => String(artist || "").trim())
    .filter(Boolean)
    .join("; ");
  const album = String(song && song.album || "").trim();
  const args = [
    "-metadata", `spotify_track_id=${trackId}`,
    "-metadata", `comment=spotify:track:${trackId}`
  ];
  if (title) args.push("-metadata", `title=${title}`);
  if (artists) args.push("-metadata", `artist=${artists}`);
  if (album) args.push("-metadata", `album=${album}`);
  return args;
}

function buildFfmpegArgs({ ffmpegBin, sourcePath, outputPath, song, trackId }) {
  return [
    ffmpegBin,
    "-hide_banner",
    "-loglevel", "error",
    "-nostdin",
    "-y",
    "-i", sourcePath,
    "-map", "0:a:0",
    "-map_metadata", "0",
    "-vn",
    ...metadataArgs(song, trackId),
    "-c:a", "flac",
    "-compression_level", "8",
    "-f", "flac",
    outputPath
  ];
}

function runFfmpegCommand(args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(args[0], args.slice(1), {
      cwd: options.cwd || repoRootFromHere(),
      env: options.env || process.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    const maxBytes = Math.max(1024, Number(options.maxBytes || 64 * 1024));
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    const capture = (current, chunk) => {
      if (Buffer.byteLength(current, "utf8") >= maxBytes) return current;
      const remaining = maxBytes - Buffer.byteLength(current, "utf8");
      return current + Buffer.from(chunk).subarray(0, remaining).toString("utf8");
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, Math.max(1000, Number(options.timeoutMs || 15 * 60 * 1000)));
    child.stdout.on("data", (chunk) => {
      stdout = capture(stdout, chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr = capture(stderr, chunk);
    });
    child.on("error", (error) => {
      finish({
        returncode: -1,
        timedOut,
        stdout,
        stderr,
        error: String(error && error.message || error)
      });
    });
    child.on("close", (code) => {
      finish({
        returncode: code ?? -1,
        timedOut,
        stdout,
        stderr,
        error: ""
      });
    });
  });
}

async function normalizeToCanonicalFlac({
  sourcePath,
  sourceRoot,
  mediaRoot,
  trackId,
  song,
  ffmpegBin: configuredFfmpegBin = "",
  commandRunner = runFfmpegCommand,
  probe = probeMediaFile,
  validateProbe = null,
  timeoutMs,
  env = process.env
} = {}) {
  if (!TRACK_ID_PATTERN.test(String(trackId || ""))) {
    throw flacError("Studify requires a canonical Spotify track ID.", "flac_conversion_track_id_invalid");
  }
  if (!sourcePath || !sourceRoot || !mediaRoot) {
    throw flacError("Studify requires bounded conversion paths.", "flac_conversion_path_missing");
  }
  const resolvedSourceRoot = path.resolve(sourceRoot);
  const resolvedSource = path.resolve(sourcePath);
  const resolvedMediaRoot = path.resolve(mediaRoot);
  if (!isInside(resolvedSourceRoot, resolvedSource) || resolvedSource === resolvedSourceRoot) {
    throw flacError("The downloaded source is outside its staging root.", "flac_conversion_source_outside_staging");
  }
  if (!fs.existsSync(resolvedSource) || !fs.statSync(resolvedSource).isFile()) {
    throw flacError("The downloaded source is missing.", "flac_conversion_source_missing");
  }
  fs.mkdirSync(resolvedMediaRoot, { recursive: true });
  const destinationPath = path.join(resolvedMediaRoot, `spotify_track_${trackId}.flac`);
  const sourceProbe = probe(resolvedSource);
  const sourceValidation = requireValidProbe(sourceProbe, validateProbe, "flac_source");
  const sourceCodec = probeAudioCodec(sourceProbe);
  const sourceExtension = path.extname(resolvedSource).toLowerCase().replace(/^\./, "");
  if (!sourceCodec) {
    throw flacError("Studify could not identify the downloaded audio codec.", "flac_source_codec_missing");
  }
  if (sourceExtension === "flac" && sourceCodec !== "flac") {
    throw flacError("A downloaded .flac file did not contain FLAC audio.", "flac_source_codec_mismatch");
  }

  if (fs.existsSync(destinationPath)) {
    const existingProbe = probe(destinationPath);
    const existingCodec = probeAudioCodec(existingProbe);
    const existingValidation = requireValidProbe(existingProbe, validateProbe);
    if (existingCodec !== "flac") {
      throw flacError("The canonical FLAC destination contains another codec.", "flac_conversion_destination_invalid");
    }
    return {
      ok: true,
      reused: true,
      destinationPath,
      durationMs: existingValidation.durationMs,
      sourceCodec,
      sourceExtension,
      outputCodec: "flac",
      transcoded: false,
      transcodedFromLossy: false,
      sourceSha256: sha256File(resolvedSource),
      outputSha256: sha256File(destinationPath)
    };
  }

  const partialPath = path.join(
    resolvedMediaRoot,
    `.spotify_track_${trackId}.${process.pid}-${crypto.randomBytes(8).toString("hex")}.flac.studify-partial`
  );
  const sourceSha256 = sha256File(resolvedSource);
  const transcoded = sourceCodec !== "flac";
  try {
    if (transcoded) {
      const ffmpegBin = resolveFfmpegBin(configuredFfmpegBin);
      const args = buildFfmpegArgs({
        ffmpegBin,
        sourcePath: resolvedSource,
        outputPath: partialPath,
        song,
        trackId
      });
      const result = await commandRunner(args, {
        cwd: repoRootFromHere(),
        env,
        timeoutMs
      });
      if (!result || result.timedOut) {
        throw flacError("Studify's FLAC conversion timed out.", "flac_conversion_timeout");
      }
      if (Number(result.returncode) !== 0) {
        throw flacError("Studify's FLAC converter rejected the downloaded audio.", "flac_conversion_failed");
      }
    } else {
      fs.copyFileSync(resolvedSource, partialPath, fs.constants.COPYFILE_EXCL);
    }
    if (!fs.existsSync(partialPath) || fs.statSync(partialPath).size <= 0) {
      throw flacError("Studify's FLAC converter produced no audio.", "flac_conversion_output_missing");
    }
    const outputProbe = probe(partialPath);
    const outputCodec = probeAudioCodec(outputProbe);
    if (outputCodec !== "flac") {
      throw flacError("Studify's converter output was not FLAC audio.", "flac_conversion_codec_mismatch");
    }
    if (
      Number.isFinite(Number(outputProbe && outputProbe.audioStreamCount)) &&
      Number(outputProbe.audioStreamCount) !== 1
    ) {
      throw flacError("Studify's converter output did not contain exactly one audio stream.", "flac_conversion_stream_count_mismatch");
    }
    const formatName = String(outputProbe && outputProbe.formatName || "").toLowerCase();
    if (formatName && !formatName.split(",").includes("flac")) {
      throw flacError("Studify's converter output was not in a FLAC container.", "flac_conversion_container_mismatch");
    }
    const sourceDurationMs = Number(sourceProbe && sourceProbe.durationMs);
    const outputDurationMs = Number(outputProbe && outputProbe.durationMs);
    if (
      Number.isFinite(sourceDurationMs) &&
      Number.isFinite(outputDurationMs) &&
      Math.abs(sourceDurationMs - outputDurationMs) > 2500
    ) {
      throw flacError("Studify's converter changed the audio duration.", "flac_conversion_duration_drift");
    }
    for (const key of ["title", "artist", "album"]) {
      if (
        String(sourceProbe && sourceProbe.tags && sourceProbe.tags[key] || "").trim() &&
        !String(outputProbe && outputProbe.tags && outputProbe.tags[key] || "").trim()
      ) {
        throw flacError("Studify's converter did not preserve required metadata.", "flac_conversion_metadata_missing");
      }
    }
    const outputValidation = requireValidProbe(outputProbe, validateProbe);
    fs.renameSync(partialPath, destinationPath);
    return {
      ok: true,
      reused: false,
      destinationPath,
      durationMs: Number.isFinite(Number(outputValidation.durationMs))
        ? Number(outputValidation.durationMs)
        : Number(sourceValidation.durationMs),
      sourceCodec,
      sourceExtension,
      outputCodec: "flac",
      transcoded,
      transcodedFromLossy: transcoded && LOSSY_CODECS.has(sourceCodec),
      sourceSha256,
      outputSha256: sha256File(destinationPath)
    };
  } finally {
    try {
      if (fs.existsSync(partialPath)) fs.rmSync(partialPath, { force: true });
    } catch {}
  }
}

module.exports = {
  LOSSY_CODECS,
  buildFfmpegArgs,
  defaultFfmpegBin,
  flacError,
  normalizeToCanonicalFlac,
  probeAudioCodec,
  resolveFfmpegBin,
  runFfmpegCommand,
  sha256File
};
