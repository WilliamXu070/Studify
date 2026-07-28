const fs = require("fs");
const path = require("path");

const HEADER = [
  "Track URI",
  "Track Name",
  "Album Name",
  "Artist Name(s)",
  "Release Date",
  "Duration (ms)",
  "Duration (s)",
  "Popularity",
  "Explicit",
  "Added By",
  "Added At",
  "Genres",
  "Record Label",
  "Danceability",
  "Energy",
  "Key",
  "Loudness",
  "Mode",
  "Speechiness",
  "Acousticness",
  "Instrumentalness",
  "Liveness",
  "Valence",
  "Tempo",
  "Time Signature"
];

function cell(value) {
  if (value === null || value === undefined) return "";
  const text = Array.isArray(value) ? value.join(";") : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function trackRow(item) {
  const track = item && item.track ? item.track : {};
  const album = track.album || {};
  const artists = Array.isArray(track.artists) ? track.artists : [];
  const artistNames = artists.map((artist) => artist && artist.name).filter(Boolean);
  return [
    track.uri || "",
    track.name || "",
    album.name || "",
    artistNames,
    album.release_date || "",
    track.duration_ms ?? "",
    Number.isFinite(Number(track.duration_ms)) ? Number(track.duration_ms) / 1000 : "",
    track.popularity ?? "",
    track.explicit ?? "",
    item && item.added_by && (item.added_by.id || item.added_by.uri) || "",
    item && item.added_at || "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    ""
  ];
}

function playlistCsv(items) {
  const rows = [HEADER, ...items.map(trackRow)];
  return `${rows.map((row) => row.map(cell).join(",")).join("\n")}\n`;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  const source = String(text || "").replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        value += '"';
        index += 1;
      }
      else if (character === '"') {
        quoted = false;
      }
      else {
        value += character;
      }
      continue;
    }
    if (character === '"' && value.length === 0) {
      quoted = true;
    }
    else if (character === ",") {
      row.push(value);
      value = "";
    }
    else if (character === "\r" || character === "\n") {
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
      if (character === "\r" && source[index + 1] === "\n") index += 1;
    }
    else {
      value += character;
    }
  }
  if (quoted) throw new Error("CSV contains an unterminated quoted field.");
  if (value.length || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows;
}

function filterPlaylistCsvByTrackIds(csvText, trackIds) {
  const wanted = new Set((trackIds || []).map((value) => {
    const match = String(value || "").match(/(?:spotify:track:)?([A-Za-z0-9]{22})$/);
    return match ? match[1] : "";
  }).filter(Boolean));
  if (!wanted.size) throw new Error("At least one canonical Spotify track ID is required.");
  const rows = parseCsv(csvText);
  if (!rows.length) throw new Error("Playlist CSV is empty.");
  const uriIndex = rows[0].findIndex((value) => String(value || "").trim().toLowerCase() === "track uri");
  if (uriIndex < 0) throw new Error("Playlist CSV is missing the Track URI column.");
  const selected = rows.slice(1).filter((row) => {
    const match = String(row[uriIndex] || "").match(/^spotify:track:([A-Za-z0-9]{22})$/);
    return Boolean(match && wanted.has(match[1]));
  });
  const selectedIds = new Set(selected.map((row) => String(row[uriIndex]).slice("spotify:track:".length)));
  const missing = Array.from(wanted).filter((id) => !selectedIds.has(id));
  if (missing.length) {
    throw new Error(`Playlist CSV is missing requested Spotify track IDs: ${missing.join(", ")}`);
  }
  return `${[rows[0], ...selected].map((row) => row.map(cell).join(",")).join("\n")}\n`;
}

function safeFileName(value) {
  const cleaned = String(value || "playlist")
    .replace(/[\/\\:*?"<>|]/g, "")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "playlist";
}

function writePlaylistCsv({ playlist, items, exportsDir }) {
  const dir = exportsDir || path.join(__dirname, "..", "exports");
  fs.mkdirSync(dir, { recursive: true });
  const name = safeFileName(playlist && playlist.name);
  const filePath = path.join(dir, `${name}.csv`);
  const csv = playlistCsv(items);
  fs.writeFileSync(filePath, `\uFEFF${csv}`, "utf8");
  return {
    csv,
    csvPath: filePath,
    fileName: path.basename(filePath),
    playlistName: playlist && playlist.name || "",
    trackCount: items.length
  };
}

module.exports = {
  HEADER,
  cell,
  filterPlaylistCsvByTrackIds,
  parseCsv,
  playlistCsv,
  safeFileName,
  trackRow,
  writePlaylistCsv
};
