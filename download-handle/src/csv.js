const fs = require("fs");
const path = require("path");

const HEADER = [
  "Track URI",
  "Track Name",
  "Album Name",
  "Artist Name(s)",
  "Release Date",
  "Duration (ms)",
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
  playlistCsv,
  safeFileName,
  trackRow,
  writePlaylistCsv
};
