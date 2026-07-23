const API_BASE = "https://api.spotify.com/v1";

async function spotifyJson(url, token, attempt = 0) {
  const target = /^https?:\/\//i.test(String(url || "")) ? url : `${API_BASE}${url}`;
  const response = await fetch(target, {
    headers: {
      "Accept": "application/json",
      "Authorization": `Bearer ${token}`
    }
  });
  const text = await response.text();
  let parsed = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch (_) {
    parsed = { raw: text };
  }
  if (response.status === 429 && attempt < 3) {
    const retryAfter = Math.max(1, Math.min(30, Number(response.headers.get("Retry-After") || 1)));
    await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
    return spotifyJson(target, token, attempt + 1);
  }
  if (!response.ok) {
    const err = parsed.error || {};
    throw new Error(`Spotify Web API failed: HTTP ${response.status} ${err.message || JSON.stringify(parsed)}`);
  }
  return parsed;
}

async function collectPages(firstUrl, token, limit = 0) {
  const items = [];
  let next = firstUrl;
  while (next) {
    const page = await spotifyJson(next, token);
    if (Array.isArray(page.items)) {
      items.push(...page.items);
    }
    if (limit && items.length >= limit) {
      return items.slice(0, limit);
    }
    next = page.next || "";
  }
  return items;
}

function normalizeName(value) {
  return String(value || "").trim().toLowerCase();
}

async function getUserPlaylists(token) {
  return collectPages(`${API_BASE}/me/playlists?limit=50`, token);
}

async function getSavedTracks(token, limit = 0) {
  return collectPages(`${API_BASE}/me/tracks?limit=50`, token, limit);
}

async function resolvePlaylistByName(token, playlistName) {
  const wanted = normalizeName(playlistName);
  if (!wanted) {
    throw new Error("download requires playlistName.");
  }
  const playlists = await getUserPlaylists(token);
  const matches = playlists.filter((playlist) => normalizeName(playlist && playlist.name) === wanted);
  if (matches.length === 0) {
    throw new Error(`No Spotify playlist matched name "${playlistName}".`);
  }
  if (matches.length > 1) {
    const ids = matches.map((playlist) => playlist.id || playlist.uri || playlist.href).filter(Boolean);
    throw new Error(`Multiple Spotify playlists matched name "${playlistName}": ${ids.join(", ")}`);
  }
  return matches[0];
}

function playlistIdFromValue(value) {
  const raw = String(value || "").trim();
  if (/^[A-Za-z0-9]{22}$/.test(raw)) return raw;
  const match = raw.match(/(?:spotify:playlist:|\/playlist\/)([A-Za-z0-9]{22})(?:[/?#]|$)?/i);
  return match ? match[1] : "";
}

async function resolvePlaylist(token, value) {
  const id = playlistIdFromValue(value);
  if (!id) return resolvePlaylistByName(token, value);
  const playlists = await getUserPlaylists(token);
  const playlist = playlists.find((candidate) => String(candidate && candidate.id || "") === id);
  if (playlist) return playlist;
  return spotifyJson(`/playlists/${encodeURIComponent(id)}`, token);
}

async function getPlaylistTracks(token, playlist, limit = 0) {
  const href = playlist && playlist.tracks && playlist.tracks.href;
  if (!href) {
    throw new Error("Resolved playlist did not include a tracks.href field.");
  }
  return collectPages(`${href}${href.includes("?") ? "&" : "?"}limit=100`, token, limit);
}

async function getExportData(token, playlistName, limit = 0) {
  const playlist = await resolvePlaylist(token, playlistName);
  const items = await getPlaylistTracks(token, playlist, limit);
  return { playlist, items };
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }
  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), Math.max(1, items.length)) }, () => worker());
  await Promise.all(workers);
  return results;
}

function filterCatalogTrackItems(items, ignored) {
  return items.filter((item) => {
    const track = item && item.track;
    if (track && track.type === "episode") {
      ignored.episodeCount += 1;
      return false;
    }
    if (!track || track.type !== "track" || !/^spotify:track:[A-Za-z0-9]{22}$/.test(String(track.uri || ""))) {
      ignored.malformedTrackCount += 1;
      return false;
    }
    return true;
  });
}

async function getOfflineCatalog(token, options = {}) {
  const playlists = await getUserPlaylists(token);
  const ignored = { episodeCount: 0, malformedTrackCount: 0 };
  const entries = await mapWithConcurrency(playlists, 2, async (playlist) => ({
    kind: "playlist",
    playlist,
    items: filterCatalogTrackItems(await getPlaylistTracks(token, playlist), ignored)
  }));
  if (options.includeLikedSongs !== false) {
    entries.push({
      kind: "liked-songs",
      playlist: {
        uri: "spotify:collection:tracks",
        name: "Liked Songs",
        kind: "liked-songs",
        owner: { display_name: "" },
        images: []
      },
      items: filterCatalogTrackItems(await getSavedTracks(token), ignored)
    });
  }
  return { playlists, entries, ignored };
}

module.exports = {
  collectPages,
  getExportData,
  getOfflineCatalog,
  getPlaylistTracks,
  getSavedTracks,
  getUserPlaylists,
  filterCatalogTrackItems,
  mapWithConcurrency,
  resolvePlaylist,
  resolvePlaylistByName,
  spotifyJson
};
