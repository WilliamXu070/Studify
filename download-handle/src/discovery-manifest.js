const fs = require("fs");
const path = require("path");
const { safeFileName } = require("./csv");

const MANIFEST_COLUMNS = [
  "Position",
  "Spotify Track URI",
  "Spotify Track ID",
  "Track Name",
  "Primary Artist",
  "All Artists",
  "Album Name",
  "Duration (ms)",
  "ISRC",
  "Added By",
  "Added At",
  "Source Status"
];

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const text = Array.isArray(value) ? value.join(";") : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function playlistIdFromRef(value) {
  const raw = String(value || "").trim();
  if (/^[A-Za-z0-9]{22}$/.test(raw)) return raw;
  const match = raw.match(/(?:spotify:playlist:|\/playlist\/)([A-Za-z0-9]{22})(?:[/?#]|$)?/i);
  return match ? match[1] : "";
}

function trackIdFromRef(value) {
  const raw = String(value || "").trim();
  if (/^[A-Za-z0-9]{22}$/.test(raw)) return raw;
  const match = raw.match(/(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})(?:[/?#]|$)?/i);
  return match ? match[1] : "";
}

function canonicalPlaylistUri(playlist) {
  const id = playlistIdFromRef(playlist && (playlist.id || playlist.uri || playlist.href));
  return id ? `spotify:playlist:${id}` : "";
}

function expectedCountForPlaylist(playlistName, expectedTrackCount) {
  const explicit = Number(expectedTrackCount || 0);
  if (Number.isInteger(explicit) && explicit > 0) return explicit;
  if (String(playlistName || "").trim().toLowerCase() === "kale") return 208;
  return 0;
}

function buildRow(item, position) {
  const hasTrack = Boolean(item && item.track && typeof item.track === "object");
  const track = hasTrack ? item.track : {};
  const trackType = String(track.type || "").toLowerCase();
  const album = track.album && typeof track.album === "object" ? track.album : {};
  const artists = toArray(track.artists)
    .map((artist) => String(artist && artist.name || "").trim())
    .filter(Boolean);
  const trackId = trackIdFromRef(track.id || track.uri || track.href);
  const trackUri = trackId ? `spotify:track:${trackId}` : String(track.uri || "");
  let sourceStatus = "spotify_track";
  if (!hasTrack) sourceStatus = "missing_track";
  else if (trackType && trackType !== "track") sourceStatus = `non_track_${trackType}`;
  else if (!trackId) sourceStatus = "missing_spotify_track_id";
  return {
    position,
    sourceStatus,
    sourceTrackType: trackType || "",
    spotifyTrackUri: trackUri,
    spotifyTrackId: trackId,
    trackName: String(track.name || ""),
    primaryArtist: artists[0] || "",
    allArtists: artists,
    albumName: String(album.name || ""),
    durationMs: Number.isFinite(Number(track.duration_ms)) ? Number(track.duration_ms) : null,
    isrc: String(track.external_ids && track.external_ids.isrc || ""),
    addedBy: String(item && item.added_by && (item.added_by.id || item.added_by.uri) || ""),
    addedAt: String(item && item.added_at || "")
  };
}

function rowToCsv(row) {
  return [
    row.position,
    row.spotifyTrackUri,
    row.spotifyTrackId,
    row.trackName,
    row.primaryArtist,
    row.allArtists,
    row.albumName,
    row.durationMs,
    row.isrc,
    row.addedBy,
    row.addedAt,
    row.sourceStatus
  ].map(csvCell).join(",");
}

function manifestToCsv(manifest) {
  return `${[MANIFEST_COLUMNS.join(","), ...manifest.tracks.map(rowToCsv)].join("\n")}\n`;
}

function duplicateValues(values) {
  const seen = new Set();
  const duplicates = new Set();
  for (const value of values) {
    if (!value) continue;
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return Array.from(duplicates).sort();
}

function validateManifest(manifest, expectedTrackCount = 0) {
  const tracks = toArray(manifest && manifest.tracks);
  const failures = [];
  const warnings = [];
  if (!manifest.playlistUri) failures.push("playlist_uri_missing");
  if (expectedTrackCount > 0 && tracks.length !== expectedTrackCount) {
    failures.push(`track_count_expected_${expectedTrackCount}_actual_${tracks.length}`);
  }
  const missingIds = tracks.filter((track) => !track.spotifyTrackId).map((track) => track.position);
  if (missingIds.length) failures.push(`missing_track_ids_at_positions_${missingIds.join("_")}`);
  const nonSpotifyRows = tracks.filter((track) => track.sourceStatus !== "spotify_track").map((track) => `${track.position}:${track.sourceStatus}`);
  if (nonSpotifyRows.length) failures.push(`non_spotify_rows_${nonSpotifyRows.join("_")}`);
  const duplicateIds = duplicateValues(tracks.map((track) => track.spotifyTrackId));
  if (duplicateIds.length) failures.push(`duplicate_track_ids_${duplicateIds.join("_")}`);
  const expectedPositions = tracks.map((_, index) => index + 1);
  const actualPositions = tracks.map((track) => track.position);
  if (actualPositions.some((position, index) => position !== expectedPositions[index])) {
    failures.push("positions_not_strictly_sequential");
  }
  const missingIsrc = tracks.filter((track) => !track.isrc).length;
  if (missingIsrc) warnings.push(`missing_isrc_count_${missingIsrc}`);
  return {
    ok: failures.length === 0,
    failures,
    warnings,
    expectedTrackCount,
    actualTrackCount: tracks.length,
    uniqueTrackIdCount: new Set(tracks.map((track) => track.spotifyTrackId).filter(Boolean)).size
  };
}

function buildDiscoveryManifest({ playlist, items, expectedTrackCount } = {}) {
  const playlistName = String(playlist && playlist.name || "");
  const expected = expectedCountForPlaylist(playlistName, expectedTrackCount);
  const playlistId = playlistIdFromRef(playlist && (playlist.id || playlist.uri || playlist.href));
  const playlistUri = canonicalPlaylistUri(playlist);
  const rows = toArray(items).map((item, index) => buildRow(item, index + 1));
  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: "spotify-web-api",
    playlist: {
      id: playlistId,
      uri: playlistUri,
      href: String(playlist && (playlist.href || playlist.external_urls && playlist.external_urls.spotify) || ""),
      name: playlistName,
      owner: String(playlist && playlist.owner && (playlist.owner.display_name || playlist.owner.id) || "")
    },
    playlistId,
    playlistUri,
    playlistName,
    expectedTrackCount: expected,
    trackCount: rows.length,
    tracks: rows
  };
  const validation = validateManifest(manifest, expected);
  const report = {
    schemaVersion: 1,
    generatedAt: manifest.generatedAt,
    phase: "pre_search_discovery",
    ok: validation.ok,
    status: validation.ok ? "ready_for_search_design" : "manifest_failed",
    validation,
    playlist: manifest.playlist,
    trackCount: rows.length,
    discovery: rows.map((row) => ({
      spotifyTrackId: row.spotifyTrackId,
      spotifyTrackUri: row.spotifyTrackUri,
      position: row.position,
      trackName: row.trackName,
      artists: row.allArtists,
      albumName: row.albumName,
      durationMs: row.durationMs,
      isrc: row.isrc,
      sourceStatus: row.sourceStatus,
      sourceTrackType: row.sourceTrackType,
      status: "pending_search",
      acceptedCandidate: null,
      candidates: []
    }))
  };
  return { manifest, report, validation };
}

function writeDiscoveryFiles({ manifest, report, exportsDir } = {}) {
  if (!manifest || !report) throw new Error("writeDiscoveryFiles requires manifest and report.");
  const dir = exportsDir || path.join(__dirname, "..", "exports");
  fs.mkdirSync(dir, { recursive: true });
  const baseName = safeFileName(`${manifest.playlistName || "playlist"}-discovery`);
  const manifestJsonPath = path.join(dir, `${baseName}.manifest.json`);
  const manifestCsvPath = path.join(dir, `${baseName}.manifest.csv`);
  const reportJsonPath = path.join(dir, `${baseName}.report.json`);
  fs.writeFileSync(manifestJsonPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  fs.writeFileSync(manifestCsvPath, manifestToCsv(manifest), "utf8");
  fs.writeFileSync(reportJsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return {
    manifestJsonPath,
    manifestCsvPath,
    reportJsonPath,
    manifestCsvRowCount: manifest.tracks.length,
    reportPendingSearchCount: report.discovery.filter((row) => row.status === "pending_search").length
  };
}

module.exports = {
  MANIFEST_COLUMNS,
  buildDiscoveryManifest,
  expectedCountForPlaylist,
  manifestToCsv,
  validateManifest,
  writeDiscoveryFiles
};
