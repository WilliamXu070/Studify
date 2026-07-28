const path = require("path");
const { normalizeIdentity } = require("./legacy-import");

const AUDIO_FORMAT_PRIORITY = new Map([
  [".flac", 120],
  [".wav", 100],
  [".mp3", 70],
  [".m4a", 60],
  [".aac", 55],
  [".opus", 40],
  [".ogg", 35]
]);
const VERSION_TERMS = new Set([
  "arr",
  "arrangement",
  "arranged",
  "cover",
  "karaoke",
  "live",
  "remix",
  "remixed",
  "transcr",
  "transcription"
]);

function meaningfulTokens(value) {
  return normalizeIdentity(value).split(" ").filter((token) => token.length > 1 || /^\d+$/.test(token));
}

function numericTokens(value) {
  return meaningfulTokens(value).filter((token) => /^\d+$/.test(token));
}

function tokenRecall(expected, actual) {
  const wanted = Array.from(new Set(meaningfulTokens(expected)));
  if (!wanted.length) return 0;
  const present = new Set(meaningfulTokens(actual));
  return wanted.filter((token) => present.has(token)).length / wanted.length;
}

function normalizedArtists(song) {
  return Array.from(new Set(
    (Array.isArray(song && song.authors) ? song.authors : [])
      .map((artist) => String(artist || "").trim())
      .filter(Boolean)
  ));
}

function artistMatchesPath(artist, candidatePath) {
  const normalizedArtist = normalizeIdentity(artist).replace(/^the\s+/, "");
  const normalizedPath = ` ${normalizeIdentity(candidatePath).replace(/^the\s+/, "")} `;
  if (!normalizedArtist) return false;
  if (normalizedPath.includes(` ${normalizedArtist} `)) return true;
  const parts = normalizedArtist.split(" ").filter(Boolean);
  const surname = parts.at(-1) || "";
  return surname.length >= 4 && normalizedPath.includes(` ${surname} `);
}

function durationToleranceSeconds(expectedSeconds) {
  const expected = Number(expectedSeconds);
  if (!Number.isFinite(expected) || expected <= 0) return 0;
  return Math.max(5, Math.min(10, expected * 0.04));
}

function candidateTransferTimeoutMs(candidate, {
  connectTimeoutMs = 20000,
  maxStaleTimeMs = 30000
} = {}) {
  const connectMs = Math.max(1000, Number(connectTimeoutMs || 20000));
  const staleMs = Math.max(1000, Number(maxStaleTimeMs || 30000));
  const size = Math.max(0, Number(candidate && candidate.size || 0));
  // Allow three peer-connect attempts, the configured inactivity window, and
  // a conservative 32 KiB/s transfer estimate plus shutdown grace. This is a
  // total-process cap; sldl's max-stale-time still handles stalled peers.
  const estimatedTransferMs = Math.ceil(size / (32 * 1024)) * 1000;
  return Math.max(
    180000,
    Math.min(600000, connectMs * 3 + staleMs + estimatedTransferMs + 15000)
  );
}

function parseSldlJsonCandidates(output) {
  const text = String(output || "").replace(/\u001b\[[0-9;]*m/g, "");
  for (let start = text.indexOf("["); start >= 0; start = text.indexOf("[", start + 1)) {
    for (let end = text.lastIndexOf("]"); end > start; end = text.lastIndexOf("]", end - 1)) {
      try {
        const parsed = JSON.parse(text.slice(start, end + 1));
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
  }
  return [];
}

function candidateRecord(raw) {
  const user = raw && raw.User || {};
  const file = raw && raw.File || {};
  const username = String(user.Username || "").trim();
  const filename = String(file.Filename || "").trim();
  const extension = path.extname(filename).toLowerCase();
  const lengthSeconds = Number(file.Length);
  const size = Number(file.Size);
  if (!username || !filename) return null;
  return {
    username,
    filename,
    extension,
    lengthSeconds: Number.isFinite(lengthSeconds) ? lengthSeconds : null,
    size: Number.isFinite(size) ? size : null,
    bitrate: Number.isFinite(Number(file.Bitrate)) ? Number(file.Bitrate) : null,
    sampleRate: Number.isFinite(Number(file.SampleRate)) ? Number(file.SampleRate) : null,
    bitDepth: Number.isFinite(Number(file.BitDepth)) ? Number(file.BitDepth) : null,
    uploadSpeed: Number.isFinite(Number(user.UploadSpeed)) ? Number(user.UploadSpeed) : 0,
    hasFreeUploadSlot: user.HasFreeUploadSlot === true
  };
}

function unexpectedVersionTerm(songTitle, candidatePath) {
  const expected = new Set(meaningfulTokens(songTitle));
  return meaningfulTokens(candidatePath).find((token) => VERSION_TERMS.has(token) && !expected.has(token)) || "";
}

function qualifyCandidate(song, raw) {
  const candidate = candidateRecord(raw);
  if (!candidate) return { ok: false, reason: "invalid_candidate" };
  if (!AUDIO_FORMAT_PRIORITY.has(candidate.extension)) return { ok: false, reason: "unsupported_format", candidate };
  if (!Number.isFinite(candidate.size) || candidate.size < 64 * 1024) return { ok: false, reason: "invalid_size", candidate };
  const expectedSeconds = Number(song && song.lengthMs) / 1000;
  const tolerance = durationToleranceSeconds(expectedSeconds);
  if (!Number.isFinite(candidate.lengthSeconds) || !tolerance) return { ok: false, reason: "missing_duration", candidate };
  const durationDelta = Math.abs(candidate.lengthSeconds - expectedSeconds);
  if (durationDelta > tolerance) return { ok: false, reason: "duration_mismatch", candidate };
  const artists = normalizedArtists(song);
  if (!artists.length || !artists.every((artist) => artistMatchesPath(artist, candidate.filename))) {
    return { ok: false, reason: "artist_mismatch", candidate };
  }
  const recall = tokenRecall(song && song.name, candidate.filename);
  if (recall < 0.75) return { ok: false, reason: "title_mismatch", candidate };
  const pathTokens = new Set(meaningfulTokens(candidate.filename));
  if (!numericTokens(song && song.name).every((token) => pathTokens.has(token))) {
    return { ok: false, reason: "title_number_mismatch", candidate };
  }
  const versionTerm = unexpectedVersionTerm(song && song.name, candidate.filename);
  if (versionTerm) return { ok: false, reason: `unexpected_${versionTerm}`, candidate };
  const formatScore = AUDIO_FORMAT_PRIORITY.get(candidate.extension) || 0;
  const qualityScore = Math.min(20, Math.max(0, Number(candidate.bitrate || 0) / 16));
  const availabilityScore = (candidate.hasFreeUploadSlot ? 15 : 0) + Math.min(10, Math.max(0, candidate.uploadSpeed));
  const score = Math.round(
    recall * 1000 +
    (tolerance - durationDelta) * 25 +
    formatScore +
    qualityScore +
    availabilityScore
  );
  return {
    ok: true,
    candidate: {
      ...candidate,
      durationDelta,
      titleRecall: recall,
      score
    }
  };
}

function rankSoulseekCandidates(song, rawCandidates) {
  const rejected = [];
  const qualified = [];
  for (const raw of Array.isArray(rawCandidates) ? rawCandidates : []) {
    const result = qualifyCandidate(song, raw);
    if (result.ok) qualified.push(result.candidate);
    else rejected.push({ reason: result.reason });
  }
  qualified.sort((left, right) => (
    right.score - left.score ||
    left.durationDelta - right.durationDelta ||
    Number(right.bitrate || 0) - Number(left.bitrate || 0) ||
    left.username.localeCompare(right.username) ||
    left.filename.localeCompare(right.filename)
  ));
  return {
    selected: qualified[0] || null,
    qualified,
    rejected,
    candidateCount: (Array.isArray(rawCandidates) ? rawCandidates : []).length
  };
}

function directSoulseekLink(candidate) {
  if (!candidate || !candidate.username || !candidate.filename) {
    throw new Error("A selected Soulseek candidate is required.");
  }
  const username = encodeURIComponent(candidate.username);
  const remotePath = candidate.filename
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `slsk://${username}/${remotePath}`;
}

function validateDownloadedCandidate({ song, candidate, filePath, stat, probe } = {}) {
  if (!song || !candidate || !filePath || !stat || !probe || probe.ok !== true) {
    return { ok: false, reason: "audio_probe_failed" };
  }
  const extension = path.extname(filePath).toLowerCase();
  if (extension !== candidate.extension || !AUDIO_FORMAT_PRIORITY.has(extension)) {
    return { ok: false, reason: "downloaded_format_mismatch" };
  }
  if (!Number.isFinite(Number(stat.size)) || Number(stat.size) !== Number(candidate.size)) {
    return { ok: false, reason: "downloaded_size_mismatch" };
  }
  const actualSeconds = Number(probe.durationMs) / 1000;
  const expectedSeconds = Number(song.lengthMs) / 1000;
  const tolerance = durationToleranceSeconds(expectedSeconds);
  if (!Number.isFinite(actualSeconds) || Math.abs(actualSeconds - expectedSeconds) > tolerance) {
    return { ok: false, reason: "downloaded_duration_mismatch" };
  }
  if (Number.isFinite(candidate.lengthSeconds) && Math.abs(actualSeconds - candidate.lengthSeconds) > 2.5) {
    return { ok: false, reason: "downloaded_candidate_duration_mismatch" };
  }
  const taggedTitle = String(probe.tags && probe.tags.title || "").trim();
  if (taggedTitle && tokenRecall(song.name, taggedTitle) < 0.7) {
    return { ok: false, reason: "downloaded_title_mismatch" };
  }
  return {
    ok: true,
    durationMs: Number(probe.durationMs),
    extension
  };
}

module.exports = {
  AUDIO_FORMAT_PRIORITY,
  artistMatchesPath,
  candidateTransferTimeoutMs,
  directSoulseekLink,
  durationToleranceSeconds,
  parseSldlJsonCandidates,
  qualifyCandidate,
  rankSoulseekCandidates,
  tokenRecall,
  validateDownloadedCandidate
};
