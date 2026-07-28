(function installStudifyPlaylistScrollCapture(global) {
  if (!global || global.__studifyPlaylistScrollCapture && global.__studifyPlaylistScrollCapture.version === "1.6.2") {
    return;
  }

  const CACHE_KEY = "studify.playlistDownloadCache.v1";

  const state = {
    version: "1.6.2",
    status: "idle",
    lastSnapshot: null,
    rowsByKey: new Map(),
    activeJob: null,
    error: null,
    cacheResetAt: null,
    applyTimer: null,
    observer: null,
    captureMode: "download",
    pendingTrackKeys: new Set(),
    failedTrackKeys: new Set()
  };

  function normalize(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function runtimeConfig() {
    return global.__studifyEmbeddedFixture && global.__studifyEmbeddedFixture.studifyRuntimeConfig || {};
  }

  function embeddedFixture() {
    return global.__studifyEmbeddedFixture || {};
  }

  function resetToken() {
    const config = runtimeConfig();
    return String(config.generatedAt || "manual");
  }

  function keyPart(value) {
    return normalize(value).replace(/\s+/g, "-") || "unknown";
  }

  function visible(node) {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = global.getComputedStyle ? global.getComputedStyle(node) : null;
    return !(style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0"));
  }

  function toArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function unique(items) {
    const seen = new Set();
    return items.filter(function keep(item) {
      const key = item && item.url || item;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function parseSrcset(value) {
    return String(value || "").split(",").map(function parseCandidate(part) {
      const pieces = part.trim().split(/\s+/);
      const url = pieces[0] || "";
      const size = pieces[1] || "";
      const widthMatch = size.match(/^(\d+)w$/);
      return url ? {
        url: url,
        width: widthMatch ? Number(widthMatch[1]) : null,
        height: widthMatch ? Number(widthMatch[1]) : null,
        quality: widthMatch && Number(widthMatch[1]) >= 300 ? "high" : "visible"
      } : null;
    }).filter(Boolean);
  }

  function imageCandidatesFrom(node, fallbackQuality) {
    if (!node) return [];
    const candidates = [];
    const imageNodes = [];
    if (node.matches && node.matches("img")) imageNodes.push(node);
    if (node.querySelectorAll) {
      Array.prototype.forEach.call(node.querySelectorAll("img"), function add(img) { imageNodes.push(img); });
    }
    imageNodes.forEach(function addImage(img) {
      const src = img.currentSrc || img.src || img.getAttribute("src") || "";
      if (src) {
        candidates.push({
          url: src,
          width: img.naturalWidth || null,
          height: img.naturalHeight || null,
          quality: fallbackQuality || "visible"
        });
      }
      parseSrcset(img.getAttribute("srcset")).forEach(function add(candidate) { candidates.push(candidate); });
    });
    if (global.getComputedStyle) {
      const style = global.getComputedStyle(node);
      const background = style && style.backgroundImage || "";
      const match = background.match(/url\(["']?([^"')]+)["']?\)/);
      if (match) {
        candidates.push({ url: match[1], width: null, height: null, quality: fallbackQuality || "visible" });
      }
    }
    return unique(candidates);
  }

  function durationToMs(duration) {
    const text = String(duration || "");
    if (!/^\d+:\d{2}(:\d{2})?$/.test(text)) return null;
    const parts = text.split(":").map(function number(part) { return Number(part); });
    if (parts.length === 2) return ((parts[0] * 60) + parts[1]) * 1000;
    return ((parts[0] * 3600) + (parts[1] * 60) + parts[2]) * 1000;
  }

  function parseDateAddedText(lines) {
    const text = toArray(lines).find(function findDate(line) {
      return /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\s+\d{1,2},\s+\d{4}$/i.test(String(line || "").trim()) ||
        /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(String(line || "").trim()) ||
        /^\d{4}-\d{2}-\d{2}$/.test(String(line || "").trim());
    });
    return text || "";
  }

  function dateAddedTimestamp(value) {
    const parsed = Date.parse(String(value || ""));
    return Number.isFinite(parsed) ? parsed : null;
  }

  function escapeRegExp(value) {
    return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function getTrackHref(row) {
    const link = row && row.querySelector && row.querySelector("a[href*='/track/'],a[href*='spotify:track:']");
    const href = link && (link.getAttribute("href") || link.href) || "";
    const match = String(href).match(/track[:/]([^:?/#]+)/i);
    return {
      href: href,
      uri: match ? "spotify:track:" + match[1] : ""
    };
  }

  function rowTextLines(row) {
    return String(row && (row.innerText || row.textContent) || "")
      .split(/\n+/)
      .map(function trim(line) { return line.trim(); })
      .filter(Boolean);
  }

  function looksLikeTrackRow(row) {
    if (!row || !visible(row)) return false;
    if (row.closest && row.closest("[data-studify-owned],[data-studify-track-row]")) return false;
    const lines = rowTextLines(row);
    if (!lines.length) return false;
    const text = normalize(lines.join(" "));
    if (/^(# )?title album|date added|custom order|your library|create|recents$/.test(text)) return false;
    return Boolean(getTrackHref(row).uri || lines.some(function hasDuration(line) { return /^\d+:\d{2}(:\d{2})?$/.test(line); }));
  }

  function readRow(row, index) {
    const captureMode = arguments.length > 2 && arguments[2] === "capture";
    if (!looksLikeTrackRow(row)) return null;
    const lines = rowTextLines(row);
    const numericFirst = lines[0] && /^\d+$/.test(lines[0]);
    const position = numericFirst ? Number(lines[0]) : index + 1;
    const offset = numericFirst ? 1 : 0;
    const duration = lines.slice().reverse().find(function isDuration(line) { return /^\d+:\d{2}(:\d{2})?$/.test(line); }) || "";
    const durationIndex = duration ? lines.indexOf(duration) : -1;
    const content = durationIndex >= 0 ? lines.slice(offset, durationIndex) : lines.slice(offset);
    const title = content[0] || "";
    if (!title || /^(title|album|date added)$/i.test(title)) return null;
    const explicitOffset = content[1] === "E" ? 1 : 0;
    const artistLine = content[1 + explicitOffset] || "";
    const album = content[2 + explicitOffset] || "";
    const dateAddedText = parseDateAddedText(content);
    const trackRef = getTrackHref(row);
    const artists = artistLine ? artistLine.split(",").map(function trim(artist) { return artist.trim(); }).filter(Boolean) : [];
    const key = trackRef.uri || ["fallback", keyPart(title), keyPart(artistLine), keyPart(duration)].join(":");
    const images = imageCandidatesFrom(row, "visible");
    return {
      position: position,
      key: key,
      uri: trackRef.uri,
      spotifyHref: trackRef.href,
      title: title,
      artists: artists,
      album: album,
      duration: duration,
      durationMs: durationToMs(duration),
      dateAdded: dateAddedText,
      dateAddedText: dateAddedText,
      dateAddedTimestamp: dateAddedTimestamp(dateAddedText),
      explicit: content[1] === "E",
      imageUrl: images[0] && images[0].url || "",
      imageCandidates: images,
      rowText: lines.join("\n"),
      downloadState: captureMode ? "downloaded" : getDownloadStateForTrack(key, row),
      capturedFrom: "dom-row"
    };
  }

  function emptyDownloadCache() {
    return {
      schemaVersion: 3,
      updatedAt: "",
      playlists: {},
      songs: {}
    };
  }

  function normalizeDownloadStatus(value) {
    const status = String(value || "").toLowerCase();
    if (status === "audio" || status === "downloaded") return "audio";
    if (status === "missing" || status === "unavailable") return "missing";
    return "metadata";
  }

  function normalizeMediaText(value) {
    return normalize(value).replace(/\b(official|audio|video|lyrics|lyric|remaster|remastered|feat|ft)\b/g, " ").replace(/\s+/g, " ").trim();
  }

  function getLocalMediaIndex() {
    const raw = embeddedFixture().studifyLocalMediaIndex || [];
    return toArray(raw).map(function mapMedia(entry) {
      const fileName = String(entry && entry.fileName || "");
      const baseName = String(entry && entry.baseName || fileName.replace(/\.[^.]+$/, ""));
      const normalizedName = String(entry && entry.normalizedName || normalizeMediaText(baseName));
      return {
        fileName: fileName,
        baseName: baseName,
        normalizedName: normalizedName,
        localFilePath: String(entry && entry.localFilePath || ""),
        localMediaUrl: String(entry && entry.localMediaUrl || ""),
        lengthBytes: Number(entry && entry.lengthBytes || 0) || 0
      };
    }).filter(function hasUrl(entry) { return Boolean(entry.localMediaUrl); });
  }

  function matchLocalMedia(track) {
    const mediaIndex = getLocalMediaIndex();
    if (!track || !mediaIndex.length) return null;
    const title = normalizeMediaText(track.title);
    const artists = normalizeMediaText(toArray(track.artists).join(" "));
    const titleArtist = normalizeMediaText([track.title, toArray(track.artists).join(" ")].filter(Boolean).join(" "));
    if (!title) return null;
    return mediaIndex.find(function exact(media) {
      return media.normalizedName === title || media.normalizedName === titleArtist;
    }) || mediaIndex.find(function contains(media) {
      return media.normalizedName.includes(title) && (!artists || media.normalizedName.includes(artists.split(" ")[0] || artists));
    }) || mediaIndex.find(function titleOnly(media) {
      return media.normalizedName.includes(title) || title.includes(media.normalizedName);
    }) || null;
  }

  function mergeDownloadCache(base, incoming) {
    const cache = normalizeDownloadCache(base) || emptyDownloadCache();
    const seed = normalizeDownloadCache(incoming);
    if (!seed) return cache;
    cache.playlists = Object.assign({}, cache.playlists, seed.playlists);
    Object.keys(seed.songs).forEach(function mergeSongByUri(songUri) {
      const previous = cache.songs[songUri] || {};
      const next = seed.songs[songUri];
      const previousMusic = previous.music || {};
      const nextMusic = next.music || {};
      const memberships = new Map();
      toArray(previous.playlists).concat(toArray(next.playlists)).forEach(function indexMembership(membership) {
        if (membership && membership.uri) memberships.set(String(membership.uri), membership);
      });
      cache.songs[songUri] = Object.assign({}, previous, next, {
        music: nextMusic.local ? nextMusic : previousMusic.local ? previousMusic : nextMusic,
        playlists: Array.from(memberships.values())
      });
    });
    cache.updatedAt = seed.updatedAt || cache.updatedAt;
    return cache;
  }

  function importDownloadCache(incoming) {
    if (!normalizeDownloadCache(incoming)) return false;
    const cache = loadDownloadCache();
    const merged = mergeDownloadCache(cache, incoming);
    saveDownloadCache(merged);
    scheduleApplyCachedDownloadedMarkers();
    return true;
  }

  function songFromTrack(track, seenAt) {
    const uri = String(track && (track.uri || track.songKey || track.key) || "");
    return {
      uri: uri,
      id: uri.indexOf("spotify:track:") === 0 ? uri.split(":").pop() : "",
      spotifyHref: String(track && track.spotifyHref || ""),
      name: String(track && track.title || ""),
      authors: toArray(track && track.artistList || track && track.artists),
      album: String(track && track.album || ""),
      albumUri: String(track && track.albumUri || ""),
      albumHref: String(track && track.albumHref || ""),
      lengthText: String(track && track.duration || ""),
      lengthMs: track && track.durationMs || null,
      explicit: Boolean(track && track.explicit),
      image: {
        local: "",
        remote: String(track && track.imageUrl || ""),
        candidates: toArray(track && track.imageCandidates).map(function imageUrl(candidate) {
          return typeof candidate === "string" ? candidate : String(candidate && candidate.url || "");
        }).filter(Boolean)
      },
      music: { local: "", status: "metadata" },
      playlists: [],
      rowText: String(track && track.rowText || ""),
      capturedFrom: String(track && track.capturedFrom || "dom-row"),
      firstSeenAt: String(track && track.firstSeenAt || seenAt || ""),
      lastSeenAt: String(seenAt || track && track.lastSeenAt || "")
    };
  }

  function trackRefFromTrack(track, playlistKey, playlistName, capturedAt, index) {
    return {
      uri: String(track && (track.uri || track.songKey || track.key) || ""),
      position: Number(track && track.position || index + 1),
      dateAdded: String(track && (track.dateAdded || track.dateAddedText) || ""),
      dateAddedTimestamp: Number(track && track.dateAddedTimestamp || 0) || null,
      addedBy: String(track && track.addedBy || "")
    };
  }

  function mergeSong(previous, next) {
    const merged = Object.assign({}, previous || {}, next || {});
    merged.uri = String(merged.uri || "");
    merged.authors = toArray(merged.authors);
    merged.image = Object.assign({ local: "", remote: "", candidates: [] }, previous && previous.image, next && next.image);
    merged.image.candidates = unique(toArray(previous && previous.image && previous.image.candidates).concat(toArray(next && next.image && next.image.candidates)));
    const previousMusic = previous && previous.music || {};
    const nextMusic = next && next.music || {};
    merged.music = nextMusic.local ? nextMusic : previousMusic.local ? previousMusic : Object.assign({ local: "", status: "metadata" }, nextMusic);
    merged.playlists = toArray(previous && previous.playlists).concat(toArray(next && next.playlists));
    merged.firstSeenAt = String(previous && previous.firstSeenAt || next && next.firstSeenAt || "");
    merged.lastSeenAt = String(next && next.lastSeenAt || previous && previous.lastSeenAt || "");
    return merged;
  }

  function upsertSongPlaylist(cache, songUri, playlistUri, playlistName, ref) {
    if (!songUri || !cache.songs[songUri]) return;
    const memberships = toArray(cache.songs[songUri].playlists);
    const existingIndex = memberships.findIndex(function sameMembership(membership) {
      return membership && membership.uri === playlistUri;
    });
    const membership = {
      uri: playlistUri,
      name: String(playlistName || ""),
      position: ref.position,
      dateAdded: ref.dateAdded,
      dateAddedTimestamp: ref.dateAddedTimestamp
    };
    if (existingIndex >= 0) {
      memberships[existingIndex] = Object.assign({}, memberships[existingIndex], membership);
    }
    else {
      memberships.push(membership);
    }
    cache.songs[songUri].playlists = memberships;
  }

  function normalizeDownloadCache(parsed) {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.schemaVersion !== 3) return null;
    if (!parsed.playlists || typeof parsed.playlists !== "object" || Array.isArray(parsed.playlists)) return null;
    if (!parsed.songs || typeof parsed.songs !== "object" || Array.isArray(parsed.songs)) return null;
    const invalidPlaylist = Object.keys(parsed.playlists).some(function invalidPlaylistRecord(key) {
      const playlist = parsed.playlists[key];
      return !playlist || typeof playlist !== "object" || !playlist.uri || !Array.isArray(playlist.tracks) ||
        playlist.tracks.some(function invalidTrackRef(ref) { return !ref || typeof ref !== "object" || !ref.uri; });
    });
    const invalidSong = Object.keys(parsed.songs).some(function invalidSongRecord(key) {
      const song = parsed.songs[key];
      return !song || typeof song !== "object" || !song.uri || !song.music || typeof song.music !== "object" || Array.isArray(song.music);
    });
    if (invalidPlaylist || invalidSong) return null;
    const cache = emptyDownloadCache();
    cache.updatedAt = String(parsed.updatedAt || "");
    Object.keys(parsed.playlists).forEach(function normalizePlaylist(key) {
      const playlist = parsed.playlists[key];
      const uri = playlistKeyFromUri(playlist.uri) || String(playlist.uri);
      const normalizedTracks = playlist.tracks.map(function normalizeRef(ref, index) {
        return {
          uri: String(ref && ref.uri || ""),
          position: Number(ref && ref.position || index + 1),
          dateAdded: String(ref && ref.dateAdded || ""),
          dateAddedTimestamp: ref && ref.dateAddedTimestamp != null ? Number(ref.dateAddedTimestamp) : null,
          addedBy: String(ref && ref.addedBy || "")
        };
      }).filter(function hasUri(ref) { return Boolean(ref.uri); });
      const previous = cache.playlists[uri];
      const tracksByUri = new Map();
      toArray(previous && previous.tracks).concat(normalizedTracks).forEach(function indexTrack(ref) { tracksByUri.set(ref.uri, ref); });
      cache.playlists[uri] = Object.assign({}, previous || {}, playlist, {
        uri: uri,
        kind: String(playlist.kind || (uri === "spotify:collection:tracks" ? "liked-songs" : "playlist")),
        tracks: Array.from(tracksByUri.values()).sort(function byPosition(left, right) { return left.position - right.position; })
      });
    });
    Object.keys(parsed.songs).forEach(function normalizeSongRecord(key) {
      const song = parsed.songs[key];
      cache.songs[String(song.uri)] = Object.assign({}, song, {
        uri: String(song.uri),
        authors: toArray(song.authors),
        image: Object.assign({ local: "", remote: "", candidates: [] }, song.image || {}),
        music: {
          local: String(song.music.local || ""),
          status: song.music.local && normalizeDownloadStatus(song.music.status) === "audio" ? "audio" : "metadata"
        },
        playlists: Array.from(new Map(toArray(song.playlists).map(function normalizeMembership(membership) {
          const uri = playlistKeyFromUri(membership && membership.uri) || String(membership && membership.uri || "");
          const normalized = Object.assign({}, membership, { uri: uri });
          return [uri, normalized];
        }).filter(function validMembership(entry) { return Boolean(entry[0]); })).values())
      });
    });
    return cache;
  }

  function loadDownloadCache() {
    try {
      const storage = global.localStorage;
      const raw = storage && storage.getItem && storage.getItem(CACHE_KEY);
      if (!raw) return emptyDownloadCache();
      const parsed = JSON.parse(raw);
      const normalized = normalizeDownloadCache(parsed);
      if (!normalized) {
        state.error = "unsupported-cache-schema";
        return emptyDownloadCache();
      }
      const serialized = JSON.stringify(normalized);
      if (serialized !== raw && storage && storage.setItem) storage.setItem(CACHE_KEY, serialized);
      return normalized;
    }
    catch (_) {
      return emptyDownloadCache();
    }
  }

  function saveDownloadCache(cache) {
    try {
      const storage = global.localStorage;
      if (!storage || !storage.setItem) return false;
      const normalized = normalizeDownloadCache(cache);
      if (!normalized) return false;
      normalized.updatedAt = new Date().toISOString();
      storage.setItem(CACHE_KEY, JSON.stringify(normalized));
      return true;
    }
    catch (_) { return false; }
  }

  function resetDownloadCacheIfRequested() {
    const config = runtimeConfig();
    const capabilities = config.capabilities || {};
    if (capabilities.resetPlaylistCaptureCache !== true) return false;

    const guardKey = CACHE_KEY + ".resetToken";
    const token = resetToken();
    try {
      const session = global.sessionStorage;
      if (session && session.getItem && session.getItem(guardKey) === token) return false;
      const storage = global.localStorage;
      if (storage && storage.removeItem) {
        storage.removeItem(CACHE_KEY);
      }
      else if (storage && storage.setItem) {
        storage.setItem(CACHE_KEY, "");
      }
      if (session && session.setItem) session.setItem(guardKey, token);
      state.cacheResetAt = new Date().toISOString();
      return true;
    }
    catch (_) {
      return false;
    }
  }

  function isGenericPlaylistHref(value) {
    const href = String(value || "");
    return /xpui\.app\.spotify\.com\/index\.html/i.test(href) || /^about:blank$/i.test(href);
  }

  function playlistKeyFromUri(value) {
    const raw = String(value || "").trim();
    if (!raw || isGenericPlaylistHref(raw)) return "";
    if (/collection\/tracks/i.test(raw) || /spotify:collection:tracks/i.test(raw) || /studify:special:liked-songs/i.test(raw)) {
      return "spotify:collection:tracks";
    }
    const match = raw.match(/playlist[:/]([^:?/#]+)/i);
    if (match) return "spotify:playlist:" + match[1];
    return "";
  }

  function playlistCacheKey(playlist) {
    const uriKey = playlistKeyFromUri(playlist && playlist.uri);
    if (uriKey) return uriKey.toLowerCase();
    const hrefKey = playlistKeyFromUri(playlist && playlist.href);
    if (hrefKey) return hrefKey.toLowerCase();
    const nameKey = keyPart(playlist && playlist.name);
    return nameKey && nameKey !== "unknown" ? "studify:name:" + nameKey : "unknown-playlist";
  }

  function persistSnapshot(snapshotValue) {
    if (!snapshotValue || !snapshotValue.tracks) return;
    const cache = loadDownloadCache();
    const playlist = snapshotValue.playlist || {};
    const key = playlistCacheKey(playlist);
    const capturedAt = snapshotValue.capturedAt || new Date().toISOString();
    const refs = snapshotValue.tracks.map(function mapRef(track, index) {
      return trackRefFromTrack(track, key, playlist.name, capturedAt, index);
    }).filter(function hasSong(ref) { return Boolean(ref.uri); });
    cache.playlists[key] = {
      uri: key,
      id: key.indexOf("spotify:playlist:") === 0 ? key.split(":").pop() : "",
      kind: key === "spotify:collection:tracks" ? "liked-songs" : "playlist",
      catalogSource: "mounted-capture",
      nativeMountedAt: capturedAt,
      name: String(playlist.name || "Cached playlist"),
      owner: String(playlist.ownerName || playlist.owner || ""),
      image: { local: "", remote: String(playlist.imageUrl || ""), candidates: toArray(playlist.imageCandidates) },
      tracks: refs
    };
    const shouldMarkDownloaded = snapshotValue.captureMode !== "membership";
    snapshotValue.tracks.forEach(function storeTrack(track) {
      if (!track || !track.key) return;
      const songKey = String(track.uri || track.songKey || track.key);
      cache.songs[songKey] = mergeSong(cache.songs[songKey], songFromTrack(Object.assign({}, track, { uri: songKey }), capturedAt));
      if (shouldMarkDownloaded) {
        const localMedia = matchLocalMedia(track);
        const local = String(track.localDownloadUrl || track.localMediaUrl || localMedia && localMedia.localMediaUrl || "");
        if (local || !cache.songs[songKey].music || !cache.songs[songKey].music.local) {
          cache.songs[songKey].music = { local: local, status: local ? "audio" : "metadata" };
        }
      }
      const ref = refs.find(function sameRef(candidate) { return candidate.uri === songKey; });
      if (ref) upsertSongPlaylist(cache, songKey, key, playlist.name, ref);
    });
    saveDownloadCache(cache);
  }

  function getFixtureLibrary() {
    const fixture = global.__studifyEmbeddedFixture || {};
    return fixture.library && fixture.library.schemaVersion === 3 ? fixture.library : null;
  }

  function getDownloadStateForTrack(trackKey, row) {
    const cache = loadDownloadCache();
    const cachedSong = cache.songs && cache.songs[trackKey];
    if (cachedSong && cachedSong.music && cachedSong.music.local && normalizeDownloadStatus(cachedSong.music.status) === "audio") return "downloaded";
    const rowText = normalizeMediaText(row && (row.getAttribute("aria-label") || row.innerText || row.textContent) || "");
    const matchedSongKey = Object.keys(cache.songs || {}).find(function matchCachedSong(songKey) {
      const song = cache.songs[songKey] || {};
      const title = normalizeMediaText(song.title || song.name || "");
      const artists = normalizeMediaText(toArray(song.artistList || song.artists || song.authors).join(" "));
      const firstArtist = artists.split(" ")[0] || "";
      if (!title || !rowText.includes(title)) return false;
      return !firstArtist || rowText.includes(firstArtist);
    });
    const matchedSong = matchedSongKey && cache.songs && cache.songs[matchedSongKey];
    if (matchedSong && matchedSong.music && matchedSong.music.local && normalizeDownloadStatus(matchedSong.music.status) === "audio") return "downloaded";
    const library = getFixtureLibrary();
    const fixtureSong = library && library.songs && library.songs[trackKey];
    if (fixtureSong && fixtureSong.music && fixtureSong.music.local && normalizeDownloadStatus(fixtureSong.music.status) === "audio") return "downloaded";
    const normalizedRowText = normalize(row && (row.getAttribute("aria-label") || row.innerText || row.textContent) || "");
    if (normalizedRowText.includes("downloaded") || normalizedRowText.includes("available offline")) return "downloaded";
    return "none";
  }

  function ensureStyle() {
    if (document.getElementById("studify-playlist-scroll-capture-style")) return;
    const style = document.createElement("style");
    style.id = "studify-playlist-scroll-capture-style";
    style.textContent = [
      "[data-studify-download-marker]{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;min-width:16px;min-height:16px;margin-right:6px;color:#1ed760;vertical-align:-3px;line-height:1;font-size:0;position:relative;flex:0 0 auto;}",
      "[data-studify-download-marker='pending']{color:var(--text-subdued,#b3b3b3);opacity:.9;}",
      "[data-studify-download-marker='pending'] svg{animation:studify-download-pulse 1s ease-in-out infinite;}",
      "[data-studify-download-marker='downloaded']{color:#1ed760;}",
      "[data-studify-download-marker='failed']{color:#ffb4a9;}",
      "@keyframes studify-download-pulse{0%,100%{opacity:.45;transform:scale(.86)}50%{opacity:1;transform:scale(1)}}",
      "[data-studify-download-marker] svg{width:16px;height:16px;display:block;fill:currentColor;}",
      "[data-studify-download-marker-host='artist']{display:inline-flex!important;align-items:center;min-width:0;max-width:100%;vertical-align:middle;}",
      "[data-studify-download-marker][hidden]{display:none;}"
    ].join("\n");
    document.head.appendChild(style);
  }

  function markerSvg(markerState) {
    if (markerState === "downloaded") {
      return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path fill="currentColor" d="M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22Zm5.21 8.71-6 6a1 1 0 0 1-1.42 0l-3-3a1 1 0 1 1 1.42-1.42l2.29 2.3 5.29-5.3a1 1 0 0 1 1.42 1.42Z"></path></svg>';
    }
    if (markerState === "failed") {
      return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path fill="currentColor" d="M12 2a10 10 0 1 0 7.1 17.05l-1.42-1.42A8 8 0 1 1 20 12h-3l4 4 4-4h-3A10 10 0 0 0 12 2Z"></path></svg>';
    }
    return '<svg data-encore-id="icon" role="img" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path fill="currentColor" d="M12 2a10 10 0 1 0 10 10A10.01 10.01 0 0 0 12 2Zm1 5v6.59l2.3-2.3a1 1 0 1 1 1.4 1.42l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.42l2.3 2.3V7a1 1 0 0 1 2 0Z"></path></svg>';
  }

  function artistMarkerAnchor(row, track) {
    if (!row || !row.querySelectorAll) return null;
    const artistNames = toArray(track && (track.artistList || track.artists)).map(function asText(artist) {
      return typeof artist === "string" ? artist : String(artist && artist.name || "");
    }).filter(Boolean);
    const wanted = normalize(artistNames[0] || "");
    const titleText = normalize(track && (track.title || track.name) || "");
    function matchesArtist(node) {
      if (!node || !visible(node)) return false;
      const text = String(node.textContent || "").trim();
      const normalizedText = normalize(text);
      if (!text || normalizedText === titleText) return false;
      if (wanted) {
        if (!normalizedText.includes(wanted)) return false;
        if (titleText && normalizedText.includes(titleText)) return false;
        return true;
      }
      return node.closest && node.closest("[data-testid='tracklist-row']") && /artist|subtitle|secondary/i.test(String(node.className || ""));
    }
    return Array.prototype.slice.call(row.querySelectorAll("a,span")).find(matchesArtist) ||
      Array.prototype.slice.call(row.querySelectorAll("div")).find(matchesArtist) ||
      null;
  }

  function firstNonMarkerChild(node) {
    if (!node || !node.childNodes) return null;
    return Array.prototype.slice.call(node.childNodes).find(function isStableAnchor(child) {
      return !(child && child.nodeType === 1 && child.matches && child.matches("[data-studify-download-marker]"));
    }) || null;
  }

  function artistLineContainer(row, anchor, track) {
    if (!row || !anchor) return null;
    const titleText = normalize(track && (track.title || track.name) || "");
    let node = anchor;
    let best = anchor;
    while (node && node.parentElement && node.parentElement !== row) {
      const parentText = normalize(node.parentElement.textContent || "");
      if (titleText && parentText.includes(titleText)) break;
      best = node.parentElement;
      node = node.parentElement;
    }
    return best || anchor;
  }

  function markerTarget(row, track) {
    if (!row || !row.querySelectorAll) return row;
    const anchor = artistMarkerAnchor(row, track);
    const artistLine = artistLineContainer(row, anchor, track);
    if (artistLine) return artistLine;
    return row.querySelector("[dir='auto']") ||
      row;
  }

  function markerPlacement(row, track) {
    const anchor = artistMarkerAnchor(row, track);
    if (anchor && anchor.insertBefore) {
      return { target: anchor, before: firstNonMarkerChild(anchor), hostKind: "artist" };
    }
    const fallback = markerTarget(row, track);
    return { target: fallback, before: firstNonMarkerChild(fallback), hostKind: "" };
  }

  function removeMarker(row) {
    if (!row || !row.querySelector) return;
    const marker = row.querySelector("[data-studify-download-marker]");
    if (marker && marker.parentNode) marker.parentNode.removeChild(marker);
  }

  function markRow(row, track, stateName) {
    const markerState = stateName || track && track.downloadState || "";
    if (!row || !track || !["downloaded", "pending", "failed"].includes(markerState)) return;
    ensureStyle();
    row.setAttribute("data-studify-scroll-captured", "true");
    row.setAttribute("data-studify-scroll-track-key", track.key || "");
    let marker = row.querySelector("[data-studify-download-marker]");
    if (!marker) {
      marker = document.createElement("span");
      marker.setAttribute("role", "img");
    }
    const needsSvg = marker.getAttribute("data-studify-download-marker") !== markerState || !marker.querySelector("svg");
    const markerLabel = markerState === "downloaded"
      ? "Downloaded"
      : markerState === "failed" ? "Download failed. Retry available" : "Downloading";
    marker.setAttribute("aria-label", markerLabel);
    marker.setAttribute("title", markerLabel);
    marker.setAttribute("data-studify-download-marker", markerState);
    if (needsSvg) marker.innerHTML = markerSvg(markerState);
    const placement = markerPlacement(row, track);
    const target = placement && placement.target;
    if (!target || typeof target.appendChild !== "function") {
      removeMarker(row);
      return;
    }
    Array.prototype.forEach.call(row.querySelectorAll("[data-studify-download-marker-host]"), function clearHost(host) {
      host.removeAttribute("data-studify-download-marker-host");
    });
    const anchorChild = placement.before || firstNonMarkerChild(target);
    if (marker.parentNode !== target || marker.nextSibling !== anchorChild) {
      target.insertBefore(marker, anchorChild || null);
    }
    if (placement.hostKind) {
      target.setAttribute("data-studify-download-marker-host", placement.hostKind);
    }
    marker.style.left = "";
    marker.style.top = "";
  }

  function getPlaylistRows() {
    const host = findMainHost();
    const root = host || document;
    const selectors = [
      "[data-testid='tracklist-row']",
      "[role='row'][aria-rowindex]",
      "[role='row']"
    ];
    const seen = [];
    selectors.forEach(function collect(selector) {
      Array.prototype.forEach.call(root.querySelectorAll(selector), function add(row) {
        if (seen.indexOf(row) === -1 && looksLikeTrackRow(row)) seen.push(row);
      });
    });
    return seen;
  }

  function findMainHost() {
    return document.querySelector(".main-view-container__scroll-node-child") ||
      document.querySelector("[data-testid='playlist-page']") ||
      document.querySelector("main") ||
      document.querySelector("#main-view") ||
      document.body;
  }

  function findScrollHost() {
    const child = document.querySelector(".main-view-container__scroll-node-child");
    const candidates = [
      child && child.parentElement,
      document.querySelector("[data-overlayscrollbars-viewport]"),
      document.querySelector("main"),
      document.querySelector("#main-view")
    ].filter(Boolean);
    Array.prototype.forEach.call(document.querySelectorAll("*"), function addScrollable(node) {
      if (candidates.length > 30) return;
      if (node && node.scrollHeight > node.clientHeight + 120 && typeof node.scrollTop === "number") candidates.push(node);
    });
    return candidates.find(function isScrollable(node) {
      return node && node.scrollHeight > node.clientHeight + 80 && typeof node.scrollTop === "number";
    }) || document.scrollingElement || document.documentElement;
  }

  function readPlaylist(detail) {
    const heading = document.querySelector("h1");
    const host = findMainHost();
    const images = imageCandidatesFrom(host, "high");
    const bodyText = String(document.body && document.body.innerText || "");
    const titleMatch = String(document.title || "").match(/^(.+?)\s+-\s+playlist\s+by\s+(.+?)(?:\s+\|\s+Spotify)?$/i);
    const titleName = titleMatch && titleMatch[1] ? titleMatch[1].trim() : "";
    const titleOwner = titleMatch && titleMatch[2] ? titleMatch[2].trim() : "";
    const headingName = heading && String(heading.textContent || "").trim() || "";
    const ownerMatch = bodyText.match(/(?:^|\n)\s*([^\n•·]{1,80})\s*[•·]\s*(\d[\d,]*)\s+(items|songs|tracks)(?:,\s*([^\n]+))?/i);
    const ownerName = titleOwner || ownerMatch && ownerMatch[1] ? (titleOwner || ownerMatch[1]).trim() : "";
    const ownerStatsMatch = ownerName
      ? bodyText.match(new RegExp(escapeRegExp(ownerName) + "\\s*[•·]\\s*(\\d[\\d,]*)\\s+(items|songs|tracks)(?:,\\s*([^\\n]+))?", "i"))
      : null;
    const countMatch = ownerStatsMatch || bodyText.match(/(\d[\d,]*)\s+(items|songs|tracks)/i);
    const durationMatch = ownerStatsMatch && ownerStatsMatch[4]
      ? [ownerStatsMatch[4], ownerStatsMatch[4]]
      : bodyText.match(/(\d+\s*hr(?:\s*\d+\s*min)?|\d+\s*min)/i);
    const trackCount = countMatch ? Number(String(countMatch[1]).replace(/,/g, "")) : null;
    const style = global.getComputedStyle && host ? global.getComputedStyle(host) : null;
    const backgroundColor = style && style.backgroundColor || "";
    const backgroundImage = style && style.backgroundImage || "";
    const dominantColor = backgroundColor && backgroundColor !== "rgba(0, 0, 0, 0)" ? backgroundColor : "";
    const trackCountText = countMatch ? countMatch[1] + " " + (countMatch[2] || "items") : "";
    const durationText = durationMatch ? durationMatch[0] : "";
    const subtitleText = [ownerName, trackCountText, durationText].filter(Boolean).join(" • ");
    return {
      name: titleName || detail && detail.playlist && detail.playlist.name || headingName,
      uri: detail && detail.playlist && detail.playlist.uri || "",
      href: detail && detail.playlist && detail.playlist.href || String(global.location && global.location.href || ""),
      ownerName: ownerName,
      trackCount: trackCount,
      trackCountText: trackCountText,
      durationText: durationText,
      subtitleText: subtitleText,
      descriptionText: "",
      imageUrl: images[0] && images[0].url || "",
      imageCandidates: images,
      heroBackground: backgroundImage || backgroundColor || "",
      dominantColor: dominantColor,
      capturedFrom: "playlist-header-dom"
    };
  }

  function captureVisibleRows() {
    const rows = getPlaylistRows();
    rows.forEach(function capture(row, index) {
      const track = readRow(row, index, state.captureMode === "membership" ? "membership" : "capture");
      if (!track) return;
      state.rowsByKey.set(track.key, track);
      if (state.captureMode !== "membership") markRow(row, track);
    });
  }

  function applyCachedDownloadedMarkers() {
    getPlaylistRows().forEach(function apply(row, index) {
      const track = readRow(row, index);
      if (track && track.downloadState === "downloaded") {
        state.pendingTrackKeys.delete(track.key);
        state.failedTrackKeys.delete(track.key);
        markRow(row, track, "downloaded");
      }
      else if (track && state.pendingTrackKeys.has(track.key)) markRow(row, track, "pending");
      else if (track && state.failedTrackKeys.has(track.key)) markRow(row, track, "failed");
      else removeMarker(row);
    });
  }

  function requestedDownloadLimit(detail) {
    const config = runtimeConfig();
    const value = Number(detail && detail.limit || global.__studifyTestDownloadLimit || config.downloadLimit || 0);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }

  function applyPendingMarkers(detail) {
    state.pendingTrackKeys.clear();
    const limit = requestedDownloadLimit(detail);
    let pendingAdded = 0;
    getPlaylistRows().forEach(function apply(row, index) {
      const track = readRow(row, index);
      if (!track) return;
      if (track.downloadState === "downloaded") {
        state.failedTrackKeys.delete(track.key);
        markRow(row, track, "downloaded");
        return;
      }
      if (limit && pendingAdded >= limit) return;
      pendingAdded += 1;
      state.failedTrackKeys.delete(track.key);
      state.pendingTrackKeys.add(track.key);
      markRow(row, track, "pending");
    });
  }

  function finishPendingMarkers(event) {
    const detail = event && event.detail || {};
    const status = String(detail.status || "");
    if (["audio_incomplete", "failed", "needs_auth"].indexOf(status) >= 0) {
      state.pendingTrackKeys.forEach(function failed(key) {
        state.failedTrackKeys.add(key);
      });
    }
    else {
      state.failedTrackKeys.clear();
    }
    state.pendingTrackKeys.clear();
    scheduleApplyCachedDownloadedMarkers();
  }

  function scheduleApplyCachedDownloadedMarkers() {
    if (state.applyTimer || typeof global.setTimeout !== "function") return;
    state.applyTimer = true;
    global.setTimeout(function apply() {
      state.applyTimer = null;
      applyCachedDownloadedMarkers();
    }, 120);
  }

  function installCachedMarkerObserver() {
    if (state.observer || typeof global.MutationObserver !== "function") return;
    const target = document.body || document.documentElement;
    if (!target) return;
    state.observer = new global.MutationObserver(function onMutations(mutations) {
      const shouldApply = mutations.some(function relevant(mutation) {
        return mutation && mutation.type === "childList" &&
          ((mutation.addedNodes && mutation.addedNodes.length) || (mutation.removedNodes && mutation.removedNodes.length));
      });
      if (shouldApply) scheduleApplyCachedDownloadedMarkers();
    });
    state.observer.observe(target, { childList: true, subtree: true });
  }

  function snapshot(startedAt, detail, stats) {
    const tracks = Array.from(state.rowsByKey.values()).sort(function sortRows(a, b) {
      return Number(a.position || 0) - Number(b.position || 0);
    });
    return {
      schemaVersion: 3,
      source: "spotify-dom-scroll",
      captureMode: detail && detail.captureMode || "download",
      capturedAt: new Date().toISOString(),
      playlist: readPlaylist(detail || {}),
      tracks: tracks,
      stats: Object.assign({
        rowCount: tracks.length,
        downloadedMarkerCount: tracks.filter(function downloaded(track) { return track.downloadState === "downloaded"; }).length,
        scrollSteps: 0,
        elapsedMs: Date.now() - startedAt
      }, stats || {})
    };
  }

  function start(detail, options) {
    if (state.status === "running" && state.activeJob) return state.activeJob;
    const startedAt = Date.now();
    const settings = Object.assign({ maxSteps: 80, delayMs: 180, maxElapsedMs: 15000 }, options || {});
    state.status = "running";
    state.error = null;
    state.rowsByKey = new Map();
    state.captureMode = detail && detail.captureMode === "membership" ? "membership" : "download";
    const scrollHost = findScrollHost();
    let staleRounds = 0;
    let lastCount = 0;
    let step = 0;
    if (scrollHost && typeof scrollHost.scrollTop === "number") {
      scrollHost.scrollTop = 0;
    }
    state.activeJob = new Promise(function run(resolve) {
      function tick() {
        try {
          captureVisibleRows();
          const count = state.rowsByKey.size;
          staleRounds = count === lastCount ? staleRounds + 1 : 0;
          lastCount = count;
          const atBottom = !scrollHost || scrollHost.scrollTop + scrollHost.clientHeight >= scrollHost.scrollHeight - 8;
          const timedOut = Date.now() - startedAt > settings.maxElapsedMs;
          if (atBottom || step >= settings.maxSteps || staleRounds >= 4 || timedOut) {
            state.status = "completed";
            state.lastSnapshot = snapshot(startedAt, detail, { scrollSteps: step, elapsedMs: Date.now() - startedAt });
            persistSnapshot(state.lastSnapshot);
            scheduleApplyCachedDownloadedMarkers();
            global.__studifyPlaylistScrollCaptureLastSnapshot = state.lastSnapshot;
            state.activeJob = null;
            resolve(state.lastSnapshot);
            return;
          }
          step += 1;
          scrollHost.scrollTop = Math.min(scrollHost.scrollHeight, scrollHost.scrollTop + Math.max(160, scrollHost.clientHeight * 0.82));
          scrollHost.dispatchEvent(new Event("scroll", { bubbles: true }));
          setTimeout(tick, settings.delayMs);
        }
        catch (error) {
          state.status = "failed";
          state.error = error && error.message || String(error);
          state.lastSnapshot = snapshot(startedAt, detail, { scrollSteps: step, elapsedMs: Date.now() - startedAt, error: state.error });
          state.activeJob = null;
          resolve(state.lastSnapshot);
        }
      }
      setTimeout(tick, 80);
    });
    return state.activeJob;
  }

  global.addEventListener("studify:playlist-download-requested", function onDownloadRequested(event) {
    const detail = event && event.detail || {};
    if (detail && detail.captureMode) {
      start(detail);
      return;
    }
    applyPendingMarkers(detail);
    scheduleApplyCachedDownloadedMarkers();
  });

  global.addEventListener("studify:download-cache-updated", function onDownloadCacheUpdated(event) {
    const detail = event && event.detail || {};
    if (detail.cache) importDownloadCache(detail.cache);
    scheduleApplyCachedDownloadedMarkers();
  });

  global.addEventListener("studify:playlist-download-completed", finishPendingMarkers);

  resetDownloadCacheIfRequested();

  if (typeof global.setTimeout === "function") {
    global.setTimeout(applyCachedDownloadedMarkers, 500);
    global.setTimeout(applyCachedDownloadedMarkers, 1500);
  }
  installCachedMarkerObserver();
  global.addEventListener("popstate", scheduleApplyCachedDownloadedMarkers);
  global.addEventListener("hashchange", scheduleApplyCachedDownloadedMarkers);

  global.__studifyPlaylistScrollCapture = {
    version: state.version,
    start: start,
    resetDownloadCacheIfRequested: resetDownloadCacheIfRequested,
    importDownloadCache: importDownloadCache,
    scheduleApplyCachedDownloadedMarkers: scheduleApplyCachedDownloadedMarkers,
    applyCachedDownloadedMarkers: applyCachedDownloadedMarkers,
    getDownloadCache: loadDownloadCache,
    getSnapshot: function getSnapshot() { return state.lastSnapshot; },
    get status() { return state.status; },
    get lastSnapshot() { return state.lastSnapshot; },
    get rowCount() { return state.rowsByKey.size; },
    get pendingTrackCount() { return state.pendingTrackKeys.size; },
    get failedTrackCount() { return state.failedTrackKeys.size; },
    get cacheResetAt() { return state.cacheResetAt; },
    get error() { return state.error; }
  };
})(window);
