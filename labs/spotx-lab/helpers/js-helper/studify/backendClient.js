(function installStudifyBackendClient(global) {
  if (!global || global.__studifyBackendClient && global.__studifyBackendClient.version === "1.8.0") {
    return;
  }

  const DOWNLOAD_CACHE_KEY = "studify.playlistDownloadCache.v1";
  const SPOTIFY_TOKEN_SESSION_KEY = "studify.spotifyAccessToken.v1";
  const EXPORTIFY_TOKEN_SESSION_KEY = "studify.exportifyAccessToken.v1";
  const EXPORTIFY_TOKEN_EXPIRES_KEY = "studify.exportifyAccessTokenExpiresAt.v1";
  const EXPORTIFY_CLIENT_ID = "d99b082b01d74d61a100c9a0e056380b";
  const EXPORTIFY_SCOPE = "playlist-read-private playlist-read-collaborative user-library-read";
  const fixture = global.__studifyEmbeddedFixture || {};
  const downloadState = {
    status: "idle",
    lastRequest: null,
    lastJob: null,
    lastResult: null,
    lastError: "",
    cacheImportedAt: "",
    spotifyTokenCapturedAt: "",
    spotifyTokenSource: "",
    spotifyTokenAvailable: false
  };
  const soulseekState = {
    status: "unknown",
    connected: false,
    username: "",
    lastError: "",
    soulseekQtInstalled: false,
    soulseekQtRunning: false,
    downloaderInstalled: false,
    verifiedAt: ""
  };

  function toArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function toArtistList(value) {
    return toArray(value).map(function mapArtist(artist) {
      if (typeof artist === "string") return artist;
      if (artist && artist.name) return String(artist.name);
      return String(artist || "");
    }).filter(Boolean);
  }

  function firstObjectValue(value) {
    if (!value || typeof value !== "object") return null;
    const keys = Object.keys(value);
    return keys.length ? value[keys[0]] : null;
  }

  function getLibrary() {
    return fixture.library && fixture.library.schemaVersion === 1 ? fixture.library : null;
  }

  function runtimeConfig() {
    return fixture.studifyRuntimeConfig || global.__studifyRuntimeConfig || {};
  }

  function backendBaseUrl() {
    return String(runtimeConfig().backendBaseUrl || "http://127.0.0.1:43879/studify").replace(/\/+$/, "");
  }

  function downloadHandleBaseUrl() {
    return String(runtimeConfig().downloadHandleBaseUrl || "http://[::1]:8000").replace(/\/+$/, "");
  }

  function localServerOrigin() {
    try {
      const url = new URL(backendBaseUrl());
      return url.origin;
    }
    catch (_) {
      return "http://127.0.0.1:43879";
    }
  }

  function exportifyRedirectUri() {
    return localServerOrigin() + "/studify/oauth-callback";
  }

  function randomText(length) {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
    const bytes = new Uint8Array(length);
    if (global.crypto && global.crypto.getRandomValues) {
      global.crypto.getRandomValues(bytes);
    }
    else {
      for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes).map(function mapByte(byte) {
      return alphabet[byte % alphabet.length];
    }).join("");
  }

  function base64Url(bytes) {
    let binary = "";
    Array.from(bytes).forEach(function append(byte) { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  }

  function sha256Base64Url(value) {
    if (!global.crypto || !global.crypto.subtle || !global.TextEncoder) {
      return Promise.reject(new Error("PKCE requires crypto.subtle support."));
    }
    return global.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)).then(function encoded(buffer) {
      return base64Url(new Uint8Array(buffer));
    });
  }

  function readExportifyToken() {
    try {
      const token = global.sessionStorage && global.sessionStorage.getItem && global.sessionStorage.getItem(EXPORTIFY_TOKEN_SESSION_KEY);
      const expiresAt = Number(global.sessionStorage && global.sessionStorage.getItem && global.sessionStorage.getItem(EXPORTIFY_TOKEN_EXPIRES_KEY) || 0);
      if (token && Date.now() + 120000 < expiresAt) return String(token);
    }
    catch (_) {
    }
    return "";
  }

  function saveExportifyToken(payload) {
    const token = String(payload && payload.access_token || "");
    if (!token) return "";
    const expiresIn = Math.max(1, Number(payload.expires_in || 3600));
    try {
      if (global.sessionStorage && global.sessionStorage.setItem) {
        global.sessionStorage.setItem(EXPORTIFY_TOKEN_SESSION_KEY, token);
        global.sessionStorage.setItem(EXPORTIFY_TOKEN_EXPIRES_KEY, String(Date.now() + expiresIn * 1000));
      }
    }
    catch (_) {
    }
    return token;
  }

  function pollOauthState(state, startedAt) {
    if (Date.now() - startedAt > 45000) {
      return Promise.reject(new Error("Exportify OAuth did not complete headlessly."));
    }
    return requestJson(backendBaseUrl() + "/oauth-state?state=" + encodeURIComponent(state)).then(function handle(record) {
      if (record && record.status === "completed") {
        if (record.error) throw new Error("Exportify OAuth failed: " + record.error);
        if (!record.code) throw new Error("Exportify OAuth completed without a code.");
        return record.code;
      }
      return wait(750).then(function again() { return pollOauthState(state, startedAt); });
    });
  }

  function hiddenAuthorize(authorizeUrl) {
    return new Promise(function authorize(resolve) {
      let frame = null;
      let resolved = false;
      function done() {
        if (resolved) return;
        resolved = true;
        resolve();
        if (frame && frame.parentNode) {
          try { frame.parentNode.removeChild(frame); } catch (_) {}
        }
      }
      try {
        frame = document.createElement("iframe");
        frame.setAttribute("aria-hidden", "true");
        frame.style.cssText = "position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;border:0;";
        frame.src = authorizeUrl;
        document.documentElement.appendChild(frame);
        setTimeout(done, 1200);
      }
      catch (_) {
        done();
      }
    });
  }

  function ensureExportifyToken() {
    const cached = readExportifyToken();
    if (cached) return Promise.resolve(cached);
    const verifier = randomText(64);
    const state = randomText(24);
    const redirectUri = exportifyRedirectUri();
    downloadState.status = "oauth";
    downloadState.lastError = "Requesting Exportify OAuth token.";
    return sha256Base64Url(verifier).then(function withChallenge(challenge) {
      const params = new URLSearchParams({
        client_id: EXPORTIFY_CLIENT_ID,
        response_type: "code",
        redirect_uri: redirectUri,
        scope: EXPORTIFY_SCOPE,
        code_challenge_method: "S256",
        code_challenge: challenge,
        state: state
      });
      const authorizeUrl = "https://accounts.spotify.com/authorize?" + params.toString();
      return hiddenAuthorize(authorizeUrl).then(function pollCallback() {
        return pollOauthState(state, Date.now());
      });
    }).then(function exchange(code) {
      return requestJson(backendBaseUrl() + "/oauth-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: EXPORTIFY_CLIENT_ID,
          code: code,
          redirectUri: redirectUri,
          codeVerifier: verifier
        })
      });
    }).then(function save(tokenPayload) {
      const token = saveExportifyToken(tokenPayload);
      if (!token) throw new Error("Exportify OAuth token exchange returned no access token.");
      return token;
    });
  }

  function getHeaderValue(headers, name) {
    const target = String(name || "").toLowerCase();
    if (!headers || !target) return "";
    try {
      if (typeof Headers !== "undefined" && headers instanceof Headers) {
        return headers.get(target) || "";
      }
      if (Array.isArray(headers)) {
        const item = headers.find(function sameHeader(entry) {
          return entry && String(entry[0] || "").toLowerCase() === target;
        });
        return item ? String(item[1] || "") : "";
      }
      if (typeof headers === "object") {
        const key = Object.keys(headers).find(function sameKey(candidate) {
          return String(candidate || "").toLowerCase() === target;
        });
        return key ? String(headers[key] || "") : "";
      }
    }
    catch (_) {
    }
    return "";
  }

  function requestUrl(input) {
    try {
      if (typeof input === "string") return input;
      if (typeof URL !== "undefined" && input instanceof URL) return input.toString();
      if (typeof Request !== "undefined" && input instanceof Request) return input.url || "";
      return String(input && input.url || "");
    }
    catch (_) {
      return "";
    }
  }

  function authorizationHeader(input, init) {
    return getHeaderValue(init && init.headers, "authorization") ||
      getHeaderValue(input && input.headers, "authorization");
  }

  function spotifyTokenFromAuthorization(value) {
    const match = String(value || "").match(/^Bearer\s+(.+)$/i);
    return match ? String(match[1] || "").trim() : "";
  }

  function isSpotifyAuthorizedRequest(url, authorization) {
    return Boolean(
      authorization &&
      /^Bearer\s+/i.test(String(authorization)) &&
      /(^https:\/\/api\.spotify\.com\/|\/\/spclient\.wg\.spotify\.com\/|\/\/api-partner\.spotify\.com\/)/i.test(String(url || ""))
    );
  }

  function storeSpotifyAccessToken(token, source) {
    const value = String(token || "").trim();
    if (!value) return false;
    const capturedAt = new Date().toISOString();
    downloadState.spotifyTokenCapturedAt = capturedAt;
    downloadState.spotifyTokenSource = String(source || "fetch");
    downloadState.spotifyTokenAvailable = true;
    try {
      if (global.sessionStorage && global.sessionStorage.setItem) {
        global.sessionStorage.setItem(SPOTIFY_TOKEN_SESSION_KEY, value);
      }
    }
    catch (_) {
    }
    try {
      const endpoint = backendBaseUrl() + "/token-store";
      if (typeof fetch === "function") {
        fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: value, capturedAt: capturedAt, source: String(source || "fetch") }),
          keepalive: true
        }).catch(function () {});
      }
    }
    catch (_) {
    }
    return true;
  }

  function readSpotifyAccessToken() {
    try {
      const value = global.sessionStorage && global.sessionStorage.getItem && global.sessionStorage.getItem(SPOTIFY_TOKEN_SESSION_KEY);
      if (value) {
        downloadState.spotifyTokenAvailable = true;
        return String(value);
      }
    }
    catch (_) {
    }
    return "";
  }

  function captureSpotifyTokenFromRequest(input, init) {
    const authorization = authorizationHeader(input, init);
    const url = requestUrl(input);
    if (!isSpotifyAuthorizedRequest(url, authorization)) return false;
    return storeSpotifyAccessToken(spotifyTokenFromAuthorization(authorization), url);
  }

  function installSpotifyTokenCapture() {
    if (!global.fetch || global.__studifySpotifyTokenCaptureInstalled) return;
    const delegate = global.fetch;
    global.fetch = function studifyFetchWithSpotifyTokenCapture() {
      try {
        captureSpotifyTokenFromRequest(arguments[0], arguments[1]);
      }
      catch (_) {
      }
      return delegate.apply(this, arguments);
    };
    global.__studifySpotifyTokenCaptureInstalled = true;
  }

  function emptyDownloadCache() {
    return {
      schemaVersion: 2,
      playlists: {},
      songs: {},
      songPlaylists: {},
      downloads: {},
      indexes: {
        playlistAliases: {},
        songAliases: {},
        downloadedSongKeys: []
      }
    };
  }

  function normalizeDownloadStatus(value) {
    const status = String(value || "").toLowerCase();
    if (status === "audio" || status === "downloaded") return "audio";
    if (status === "missing" || status === "unavailable") return "missing";
    return "metadata";
  }

  function trackRefFromLegacyTrack(trackKey, track, playlistKey, playlistName, index, capturedAt) {
    return {
      songKey: String(trackKey || track && (track.songKey || track.key) || ""),
      trackKey: String(trackKey || track && (track.songKey || track.key) || ""),
      playlistKey: String(playlistKey || ""),
      playlistName: String(playlistName || ""),
      position: Number(track && track.position || index + 1),
      dateAdded: String(track && (track.dateAdded || track.dateAddedText) || ""),
      dateAddedText: String(track && (track.dateAddedText || track.dateAdded) || ""),
      dateAddedTimestamp: Number(track && track.dateAddedTimestamp || 0) || null,
      addedBy: String(track && track.addedBy || ""),
      capturedAt: String(capturedAt || "")
    };
  }

  function songFromTrack(trackKey, track, seenAt) {
    const artistList = toArtistList(track && (track.artistList || track.artists));
    return {
      songKey: String(track && (track.songKey || track.key) || trackKey || ""),
      key: String(track && (track.songKey || track.key) || trackKey || ""),
      uri: String(track && track.uri || ""),
      spotifyHref: String(track && track.spotifyHref || ""),
      title: String(track && track.title || "Untitled track"),
      artists: artistList,
      artistList: artistList,
      album: String(track && track.album || ""),
      albumUri: String(track && track.albumUri || ""),
      albumHref: String(track && track.albumHref || ""),
      duration: String(track && track.duration || ""),
      durationMs: track && track.durationMs || null,
      explicit: Boolean(track && track.explicit),
      imageUrl: String(track && track.imageUrl || ""),
      imageCandidates: toArray(track && track.imageCandidates),
      rowText: String(track && track.rowText || ""),
      capturedFrom: String(track && track.capturedFrom || ""),
      firstSeenAt: String(track && track.firstSeenAt || seenAt || ""),
      lastSeenAt: String(track && track.lastSeenAt || seenAt || ""),
      metadataAvailable: track && track.metadataAvailable !== false
    };
  }

  function upsertSongPlaylist(cache, songKey, ref) {
    if (!songKey) return;
    cache.songPlaylists[songKey] = toArray(cache.songPlaylists[songKey]);
    const index = cache.songPlaylists[songKey].findIndex(function samePlaylist(membership) {
      return membership && membership.playlistKey === ref.playlistKey;
    });
    const membership = {
      playlistKey: ref.playlistKey,
      playlistName: ref.playlistName,
      position: ref.position,
      dateAddedText: ref.dateAddedText,
      dateAddedTimestamp: ref.dateAddedTimestamp,
      seenAt: ref.capturedAt
    };
    if (index >= 0) {
      cache.songPlaylists[songKey][index] = Object.assign({}, cache.songPlaylists[songKey][index], membership);
    }
    else {
      cache.songPlaylists[songKey].push(membership);
    }
  }

  function normalizeV3DownloadCache(parsed) {
    const cache = emptyDownloadCache();
    const playlists = parsed.playlists || {};
    const songs = parsed.songs || {};
    cache.updatedAt = String(parsed.updatedAt || "");
    Object.keys(songs).forEach(function mapSong(songKey) {
      const song = songs[songKey] || {};
      const uri = String(song.uri || songKey);
      const image = song.image || {};
      const music = song.music || {};
      const localAudioUrl = mediaCacheUrl(music.local || music.localUrl || music.path || "");
      const remoteImage = String(image.remote || image.url || "");
      const localImage = mediaCacheUrl(image.local || "");
      const imageCandidatesList = [localImage, remoteImage].concat(imageObjectCandidates(image)).filter(Boolean);
      const artistList = toArtistList(song.authors || song.artists || song.artistList);
      cache.songs[uri] = {
        songKey: uri,
        key: uri,
        uri: uri,
        spotifyHref: String(song.spotifyHref || song.href || spotifyTrackUrlFromUri(uri)),
        title: String(song.name || song.title || "Untitled track"),
        artists: artistList,
        artistList: artistList,
        album: String(song.album || ""),
        albumUri: String(song.albumUri || ""),
        albumHref: String(song.albumHref || ""),
        duration: String(song.lengthText || song.duration || ""),
        durationMs: song.lengthMs || song.durationMs || null,
        explicit: Boolean(song.explicit),
        imageUrl: imageCandidatesList[0] || "",
        imageCandidates: imageCandidatesList,
        rowText: String(song.rowText || ""),
        capturedFrom: "download-handle-v3",
        firstSeenAt: String(parsed.updatedAt || ""),
        lastSeenAt: String(parsed.updatedAt || ""),
        metadataAvailable: true
      };
      const status = normalizeDownloadStatus(music.status || (localAudioUrl ? "audio" : "metadata"));
      cache.downloads[uri] = {
        songKey: uri,
        status: localAudioUrl && status !== "missing" ? "audio" : status,
        localMediaUrl: localAudioUrl,
        localDownloadUrl: localAudioUrl,
        localFileName: String(music.local || ""),
        localDownloadFile: String(music.local || ""),
        localFilePath: String(music.local || ""),
        downloadedAt: String(parsed.updatedAt || ""),
        sourcePlaylistKey: "",
        sourcePlaylistName: "",
        unavailableReason: localAudioUrl ? "" : String(music.error || "")
      };
      cache.indexes.songAliases[uri] = uri;
      if (song.id) cache.indexes.songAliases[String(song.id)] = uri;
    });
    Object.keys(playlists).forEach(function mapPlaylist(playlistKey) {
      const playlist = playlists[playlistKey] || {};
      const uri = String(playlist.uri || playlistKey);
      const image = playlist.image || {};
      const localImage = mediaCacheUrl(image.local || "");
      const remoteImage = String(image.remote || image.url || "");
      const imageCandidatesList = [localImage, remoteImage].concat(imageObjectCandidates(image)).filter(Boolean);
      const refs = toArray(playlist.tracks).map(function mapTrackRef(ref, index) {
        const songKey = String(ref && (ref.uri || ref.songKey || ref.trackKey) || "");
        return {
          songKey: songKey,
          trackKey: songKey,
          playlistKey: uri,
          playlistName: String(playlist.name || ""),
          position: Number(ref && ref.position || index + 1),
          dateAdded: String(ref && (ref.dateAdded || ref.dateAddedText) || ""),
          dateAddedText: String(ref && (ref.dateAddedText || ref.dateAdded) || ""),
          dateAddedTimestamp: Number(ref && ref.dateAddedTimestamp || 0) || null,
          addedBy: String(ref && ref.addedBy || ""),
          capturedAt: String(parsed.updatedAt || "")
        };
      }).filter(function hasSong(ref) { return Boolean(ref.songKey); });
      const availableCount = refs.filter(function hasAudio(ref) {
        const download = cache.downloads[ref.songKey] || {};
        return normalizeDownloadStatus(download.status) === "audio" && Boolean(download.localMediaUrl || download.localDownloadUrl);
      }).length;
      cache.playlists[uri] = {
        key: uri,
        playlistKey: uri,
        uri: uri,
        href: String(playlist.href || spotifyPlaylistUrlFromUri(uri)),
        name: String(playlist.name || "Cached playlist"),
        ownerName: String(playlist.owner || playlist.ownerName || ""),
        imageUrl: imageCandidatesList[0] || "",
        remoteImageUrl: remoteImage,
        imageCandidates: imageCandidatesList,
        source: "download-handle-v3",
        trackCount: refs.length,
        availableTrackCount: availableCount,
        unavailableTrackCount: Math.max(0, refs.length - availableCount),
        downloadStatus: availableCount > 0 ? "audio" : "metadata",
        trackRefs: refs,
        trackKeys: refs.map(function keyOf(ref) { return ref.songKey; }),
        capturedAt: String(parsed.updatedAt || "")
      };
      cache.indexes.playlistAliases[String(playlist.name || "")] = uri;
      cache.indexes.playlistAliases[uri] = uri;
      if (playlist.id) cache.indexes.playlistAliases[String(playlist.id)] = uri;
      refs.forEach(function addMembership(ref) {
        upsertSongPlaylist(cache, ref.songKey, ref);
        if (cache.downloads[ref.songKey]) {
          cache.downloads[ref.songKey].sourcePlaylistKey = cache.downloads[ref.songKey].sourcePlaylistKey || uri;
          cache.downloads[ref.songKey].sourcePlaylistName = cache.downloads[ref.songKey].sourcePlaylistName || String(playlist.name || "");
        }
      });
    });
    return cache;
  }

  function normalizeDownloadCache(parsed) {
    const cache = emptyDownloadCache();
    if (!parsed || typeof parsed !== "object") return cache;

    if (parsed.schemaVersion === 3) {
      return normalizeV3DownloadCache(parsed);
    }
    else if (parsed.schemaVersion === 2) {
      cache.playlists = parsed.playlists || {};
      cache.songs = parsed.songs || {};
      cache.songPlaylists = parsed.songPlaylists || {};
      cache.downloads = parsed.downloads || {};
      cache.indexes = Object.assign(cache.indexes, parsed.indexes || {});
    }
    else if (parsed.schemaVersion === 1) {
      const tracks = parsed.tracks || {};
      const playlists = parsed.playlists || {};
      Object.keys(tracks).forEach(function migrateTrack(trackKey) {
        const track = tracks[trackKey] || {};
        cache.songs[trackKey] = songFromTrack(trackKey, track, track.updatedAt || parsed.updatedAt || "");
        if (track.metadataAvailable || track.downloadState === "downloaded") {
          cache.downloads[trackKey] = {
            songKey: trackKey,
            status: normalizeDownloadStatus(track.localDownloadUrl || track.localMediaUrl ? "audio" : "metadata"),
            localMediaUrl: String(track.localDownloadUrl || track.localMediaUrl || ""),
            localFileName: String(track.localDownloadFile || track.localFileName || ""),
            downloadedAt: String(track.updatedAt || parsed.updatedAt || ""),
            sourcePlaylistKey: "",
            sourcePlaylistName: "",
            unavailableReason: String(track.unavailableReason || "")
          };
        }
      });
      Object.keys(playlists).forEach(function migratePlaylist(playlistKey) {
        const playlist = playlists[playlistKey] || {};
        const refs = toArray(playlist.trackKeys).map(function mapRef(trackKey, index) {
          return trackRefFromLegacyTrack(trackKey, tracks[trackKey], playlistKey, playlist.name, index, playlist.capturedAt || parsed.updatedAt || "");
        });
        cache.playlists[playlistKey] = Object.assign({}, playlist, {
          key: String(playlist.key || playlistKey),
          playlistKey: String(playlist.playlistKey || playlist.key || playlistKey),
          trackRefs: refs,
          trackKeys: refs.map(function keyOf(ref) { return ref.songKey; })
        });
        refs.forEach(function addMembership(ref) { upsertSongPlaylist(cache, ref.songKey, ref); });
      });
    }

    Object.keys(cache.playlists || {}).forEach(function normalizePlaylist(playlistKey) {
      const playlist = cache.playlists[playlistKey] || {};
      const refs = toArray(playlist.trackRefs).length
        ? toArray(playlist.trackRefs)
        : toArray(playlist.trackKeys).map(function mapKey(songKey, index) {
          return trackRefFromLegacyTrack(songKey, cache.songs && cache.songs[songKey], playlistKey, playlist.name, index, playlist.capturedAt || playlist.updatedAt || "");
        });
      playlist.trackRefs = refs.map(function normalizeRef(ref, index) {
        return Object.assign({}, ref, {
          songKey: String(ref.songKey || ref.trackKey || ""),
          trackKey: String(ref.songKey || ref.trackKey || ""),
          playlistKey: String(ref.playlistKey || playlist.key || playlistKey),
          playlistName: String(ref.playlistName || playlist.name || ""),
          position: Number(ref.position || index + 1)
        });
      }).filter(function hasSong(ref) { return Boolean(ref.songKey); });
      playlist.trackKeys = playlist.trackRefs.map(function keyOf(ref) { return ref.songKey; });
      playlist.key = String(playlist.key || playlistKey);
      playlist.playlistKey = String(playlist.playlistKey || playlist.key || playlistKey);
      cache.playlists[playlistKey] = playlist;
      playlist.trackRefs.forEach(function addMembership(ref) { upsertSongPlaylist(cache, ref.songKey, ref); });
    });

    cache.indexes.downloadedSongKeys = Object.keys(cache.downloads || {}).filter(function isDownloaded(songKey) {
      const download = cache.downloads[songKey];
      return download && normalizeDownloadStatus(download.status) !== "missing";
    });
    return cache;
  }

  function getDownloadCache() {
    try {
      const raw = global.localStorage && global.localStorage.getItem && global.localStorage.getItem(DOWNLOAD_CACHE_KEY);
      if (!raw) return emptyDownloadCache();
      const parsed = JSON.parse(raw);
      return normalizeDownloadCache(parsed);
    }
    catch (_) {
      return emptyDownloadCache();
    }
  }

  function saveDownloadCache(cache) {
    try {
      if (!global.localStorage || !global.localStorage.setItem) return false;
      const normalized = normalizeDownloadCache(cache || {});
      normalized.updatedAt = new Date().toISOString();
      global.localStorage.setItem(DOWNLOAD_CACHE_KEY, JSON.stringify(normalized));
      downloadState.cacheImportedAt = normalized.updatedAt;
      return true;
    }
    catch (_) {
      return false;
    }
  }

  function importDownloadCache(cache) {
    const ok = saveDownloadCache(cache);
    if (ok) {
      try {
        global.dispatchEvent(new CustomEvent("studify:download-cache-updated", { detail: { cache: getDownloadCache() } }));
      }
      catch (_) {
      }
    }
    return ok;
  }

  function requestJson(url, options) {
    if (!global.fetch) {
      return Promise.reject(new Error("fetch is not available"));
    }
    return global.fetch(url, Object.assign({ cache: "no-store" }, options || {})).then(function parse(response) {
      return response.text().then(function parseText(text) {
        let parsed = {};
        try {
          parsed = text ? JSON.parse(text) : {};
        }
        catch (_) {
          parsed = { raw: text };
        }
        if (!response.ok) {
          const message = parsed && parsed.error || response.status + " " + response.statusText;
          throw new Error(message);
        }
        return parsed;
      });
    });
  }

  function wait(ms) {
    return new Promise(function delay(resolve) {
      global.setTimeout(resolve, ms);
    });
  }

  function pollDownloadJob(jobId, startedAt) {
    const maxElapsedMs = 60 * 60 * 1000;
    return requestJson(backendBaseUrl() + "/download-job?id=" + encodeURIComponent(jobId)).then(function handle(job) {
      downloadState.lastJob = job;
      if (job.status === "completed" || job.status === "failed" || job.status === "missing" || job.status === "needs_auth" || job.status === "rate_limited" || job.status === "auth_completed") {
        return job;
      }
      if (Date.now() - startedAt > maxElapsedMs) {
        throw new Error("Studify download job timed out.");
      }
      return wait(2000).then(function pollAgain() {
        return pollDownloadJob(jobId, startedAt);
      });
    });
  }

  function fetchAndImportCache() {
    return requestJson(backendBaseUrl() + "/cache").then(function importCache(payload) {
      const cache = payload && payload.cache || null;
      if (!cache || cache.schemaVersion !== 2 && cache.schemaVersion !== 3) {
        throw new Error("Studify backend returned an invalid cache.");
      }
      const normalized = normalizeDownloadCache(cache);
      importDownloadCache(cache);
      return {
        ok: true,
        status: "cache-imported",
        playlistCount: Object.keys(normalized.playlists || {}).length,
        downloadCount: Object.keys(normalized.downloads || {}).length,
        audioCount: Object.keys(normalized.downloads || {}).filter(function isAudio(songKey) {
          const download = normalized.downloads[songKey] || {};
          return normalizeDownloadStatus(download.status) === "audio" && Boolean(download.localMediaUrl || download.localDownloadUrl);
        }).length
      };
    });
  }

  function updateSoulseekState(payload) {
    const next = Object.assign({}, soulseekState, payload || {});
    next.connected = Boolean(next.connected);
    next.username = String(next.username || "");
    next.lastError = String(next.lastError || next.error || "");
    next.status = String(next.status || (next.connected ? "connected" : "needs_signin"));
    Object.keys(soulseekState).forEach(function assign(key) {
      soulseekState[key] = next[key];
    });
    try {
      global.__studifySoulseekAuth = Object.assign({}, soulseekState);
      global.dispatchEvent(new CustomEvent("studify:soulseek-auth-updated", { detail: Object.assign({}, soulseekState) }));
    }
    catch (_) {
    }
    return Object.assign({}, soulseekState);
  }

  function getSoulseekStatus() {
    return requestJson(backendBaseUrl() + "/soulseek/status")
      .then(updateSoulseekState)
      .catch(function failed(error) {
        return updateSoulseekState({
          ok: false,
          status: "failed",
          connected: false,
          lastError: error && error.message || String(error)
        });
      });
  }

  function openSoulseekSetup() {
    return requestJson(backendBaseUrl() + "/soulseek/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ installIfMissing: true })
    }).then(updateSoulseekState).catch(function failed(error) {
      return updateSoulseekState({
        ok: false,
        status: "failed",
        connected: false,
        lastError: error && error.message || String(error)
      });
    });
  }

  function verifySoulseekCredentials(credentials) {
    const payload = {
      username: String(credentials && credentials.username || ""),
      password: String(credentials && credentials.password || "")
    };
    return requestJson(backendBaseUrl() + "/soulseek/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(updateSoulseekState).catch(function failed(error) {
      return updateSoulseekState({
        ok: false,
        status: "failed",
        connected: false,
        username: payload.username,
        lastError: error && error.message || String(error)
      });
    });
  }

  function spotifyRequestJson(path, token, attempt) {
    const tries = Number(attempt || 0);
    const url = /^https?:\/\//i.test(String(path || "")) ? String(path) : "https://api.spotify.com/v1" + path;
    return global.fetch(url, {
      cache: "no-store",
      headers: {
        "Authorization": "Bearer " + token,
        "Accept": "application/json"
      }
    }).then(function parseSpotifyResponse(response) {
      return response.text().then(function parseSpotifyText(text) {
        let parsed = {};
        try {
          parsed = text ? JSON.parse(text) : {};
        }
        catch (_) {
          parsed = { raw: text };
        }
        if (response.status === 429 && tries < 2) {
          const retryAfter = Math.max(1, Math.min(60, Number(response.headers && response.headers.get("Retry-After") || 1)));
          downloadState.status = "rate-limited";
          downloadState.lastError = "Spotify API rate limited metadata export; retrying in " + retryAfter + "s.";
          return wait(retryAfter * 1000).then(function retrySpotifyRequest() {
            return spotifyRequestJson(url, token, tries + 1);
          });
        }
        if (!response.ok) {
          const spotifyError = parsed && parsed.error;
          const message = spotifyError && (spotifyError.message || spotifyError.status) || response.status + " " + response.statusText;
          throw new Error("Spotify Web API " + response.status + ": " + message);
        }
        return parsed;
      });
    });
  }

  function bestImageUrl(images) {
    const list = toArray(images);
    return list.length ? String(list[0] && list[0].url || "") : "";
  }

  function imageCandidates(images) {
    return toArray(images).map(function mapImage(image) {
      return String(image && image.url || "");
    }).filter(Boolean);
  }

  function trackIdFromUri(uri) {
    const raw = String(uri || "");
    if (raw.indexOf("spotify:track:") === 0) return raw.split(":").pop();
    return raw;
  }

  function formatDurationMs(value) {
    const totalSeconds = Math.max(0, Math.floor(Number(value || 0) / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = String(totalSeconds % 60).padStart(2, "0");
    return minutes + ":" + seconds;
  }

  function timestampMs(value) {
    const time = Date.parse(String(value || ""));
    return Number.isFinite(time) ? time : null;
  }

  function playlistUrlFromId(id) {
    return "https://open.spotify.com/playlist/" + id;
  }

  function spotifyTrackUrlFromUri(uri) {
    const raw = String(uri || "");
    if (raw.indexOf("spotify:track:") === 0) {
      return "https://open.spotify.com/track/" + encodeURIComponent(raw.split(":").pop());
    }
    return "";
  }

  function spotifyPlaylistUrlFromUri(uri) {
    const raw = String(uri || "");
    if (raw.indexOf("spotify:playlist:") === 0) {
      return "https://open.spotify.com/playlist/" + encodeURIComponent(raw.split(":").pop());
    }
    return "";
  }

  function mediaCacheUrl(value) {
    const raw = String(value || "");
    if (!raw) return "";
    if (/^(https?|file|data|blob):/i.test(raw)) return raw;
    const normalized = raw.replace(/\\/g, "/").replace(/^\/+/, "");
    return localServerOrigin() + "/media-cache/" + normalized.split("/").map(encodeURIComponent).join("/");
  }

  function imageObjectCandidates(image) {
    if (!image || typeof image !== "object") return [];
    return toArray(image.candidates).map(function mapCandidate(candidate) {
      return typeof candidate === "string" ? candidate : String(candidate && candidate.url || "");
    }).filter(Boolean);
  }

  function buildMetadataCache(playlist, items) {
    const now = new Date().toISOString();
    const playlistId = String(playlist && playlist.id || "");
    const pKey = "spotify:playlist:" + playlistId;
    const playlistImages = toArray(playlist && playlist.images);
    const owner = playlist && playlist.owner || {};
    const cache = emptyDownloadCache();
    cache.updatedAt = now;
    cache.indexes.playlistAliases[String(playlist && playlist.name || "")] = pKey;
    cache.indexes.playlistAliases[pKey] = pKey;
    cache.indexes.playlistAliases[playlistUrlFromId(playlistId)] = pKey;

    const refs = [];
    toArray(items).forEach(function addItem(item, index) {
      const track = item && item.track || {};
      const uri = String(track.uri || "");
      if (!uri) return;
      const songKey = uri;
      const album = track.album || {};
      const artists = toArray(track.artists);
      const artistNames = artists.map(function artistName(artist) { return String(artist && artist.name || ""); }).filter(Boolean);
      const albumImages = toArray(album.images);
      const addedAt = String(item.added_at || "");
      const addedTs = timestampMs(addedAt);
      const durationMs = track.duration_ms;
      const remoteImage = bestImageUrl(albumImages);
      const trackId = trackIdFromUri(songKey);

      cache.songs[songKey] = {
        songKey: songKey,
        key: songKey,
        uri: uri,
        spotifyHref: String(track.external_urls && track.external_urls.spotify || (trackId ? "https://open.spotify.com/track/" + trackId : "")),
        title: String(track.name || "Untitled track"),
        artists: artistNames,
        artistList: artistNames,
        album: String(album.name || ""),
        albumUri: String(album.uri || ""),
        duration: formatDurationMs(durationMs),
        durationMs: durationMs || null,
        explicit: Boolean(track.explicit),
        imageUrl: remoteImage,
        remoteImageUrl: remoteImage,
        imageCandidates: imageCandidates(albumImages),
        metadataAvailable: true
      };

      const ref = {
        songKey: songKey,
        trackKey: songKey,
        playlistKey: pKey,
        playlistName: String(playlist.name || ""),
        position: index + 1,
        dateAdded: addedAt,
        dateAddedText: addedAt,
        dateAddedTimestamp: addedTs,
        addedBy: String(item.added_by && (item.added_by.id || item.added_by.uri) || ""),
        capturedAt: now
      };
      refs.push(ref);
      cache.songPlaylists[songKey] = [{
        playlistKey: pKey,
        playlistName: String(playlist.name || ""),
        position: index + 1,
        dateAddedText: addedAt,
        dateAddedTimestamp: addedTs,
        seenAt: now
      }];
      cache.downloads[songKey] = {
        songKey: songKey,
        status: "metadata",
        localMediaUrl: "",
        localDownloadUrl: "",
        localFileName: "",
        localDownloadFile: "",
        localFilePath: "",
        downloadedAt: now,
        sourcePlaylistKey: pKey,
        sourcePlaylistName: String(playlist.name || ""),
        unavailableReason: "metadata exported; local audio not matched"
      };
      cache.indexes.songAliases[songKey] = songKey;
      cache.indexes.songAliases[trackId] = songKey;
    });

    const playlistImage = bestImageUrl(playlistImages);
    cache.playlists[pKey] = {
      key: pKey,
      playlistKey: pKey,
      uri: String(playlist.uri || pKey),
      href: String(playlist.external_urls && playlist.external_urls.spotify || playlistUrlFromId(playlistId)),
      name: String(playlist.name || "Cached playlist"),
      ownerName: String(owner.display_name || owner.id || ""),
      imageUrl: playlistImage,
      remoteImageUrl: playlistImage,
      imageCandidates: imageCandidates(playlistImages),
      source: "studify-browser-web-api",
      trackCount: refs.length,
      availableTrackCount: 0,
      unavailableTrackCount: refs.length,
      downloadStatus: "metadata",
      trackRefs: refs,
      trackKeys: refs.map(function keyOf(ref) { return ref.songKey; }),
      capturedAt: now
    };
    return cache;
  }

  function fetchPlaylistMetadataCache(playlist, token, limit) {
    const playlistId = playlistIdFromValue(playlist && (playlist.canonicalRef || playlist.uri || playlist.href || playlist.id));
    if (!playlistId) {
      return Promise.reject(new Error("Unable to resolve playlist id for metadata export."));
    }
    const fields = "items(added_at,added_by(id,uri),track(name,uri,duration_ms,explicit,external_urls(spotify),artists(id,name,uri),album(name,uri,images))),next,total,limit,offset";
    return spotifyRequestJson("/playlists/" + encodeURIComponent(playlistId), token).then(function withPlaylist(playlistData) {
      const items = [];
      const maxItems = Number(limit || 0) > 0 ? Number(limit) : 0;
      function fetchPage(url, offset) {
        const pageLimit = maxItems ? Math.min(100, Math.max(1, maxItems - items.length)) : 100;
        const path = url || "/playlists/" + encodeURIComponent(playlistId) + "/tracks?limit=" + pageLimit + "&offset=" + offset + "&fields=" + encodeURIComponent(fields);
        return spotifyRequestJson(path, token).then(function withPage(page) {
          toArray(page.items).forEach(function add(item) {
            if (!item || !item.track || maxItems && items.length >= maxItems) return;
            items.push(item);
          });
          if (maxItems && items.length >= maxItems) return items;
          if (page.next) return fetchPage(page.next, 0);
          return items;
        });
      }
      return fetchPage("", 0).then(function toCache(trackItems) {
        return buildMetadataCache(playlistData, trackItems);
      });
    });
  }

  function importCacheToBackend(cache) {
    downloadState.status = "writing";
    return requestJson(backendBaseUrl() + "/cache-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cache: cache, requestedAt: new Date().toISOString() })
    }).then(function imported(result) {
      downloadState.lastJob = Object.assign({}, result, { id: "browser-cache-import", metadataOnly: true });
      return fetchAndImportCache().then(function withCache(cacheResult) {
        return Object.assign({}, result, cacheResult, { ok: true, status: "completed", metadataOnly: true });
      });
    });
  }

  function captureVisiblePlaylistCache(playlist) {
    const capture = global.__studifyPlaylistScrollCapture;
    if (!capture || typeof capture.start !== "function") {
      return Promise.reject(new Error("Spotify Web API rate limited and playlist DOM capture is unavailable."));
    }
    downloadState.status = "capturing";
    return Promise.resolve(capture.start({
      captureMode: "membership",
      playlist: playlist
    }, {
      maxSteps: 80,
      delayMs: 180,
      maxElapsedMs: 15000
    })).then(function captured(snapshot) {
      if (!snapshot || !snapshot.tracks || !snapshot.tracks.length) {
        throw new Error("Spotify Web API rate limited and playlist DOM capture found no tracks.");
      }
      const cache = typeof capture.getDownloadCache === "function" ? capture.getDownloadCache() : getDownloadCache();
      if (!cache || cache.schemaVersion !== 2) {
        throw new Error("Spotify Web API rate limited and playlist DOM capture did not produce a valid cache.");
      }
      return cache;
    });
  }

  function normalize(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function labelOf(node) {
    if (!node) return "";
    return [
      node.getAttribute && node.getAttribute("aria-label"),
      node.getAttribute && node.getAttribute("title"),
      node.textContent
    ].filter(Boolean).join(" ");
  }

  function isGenericPlaylistHref(value) {
    const href = String(value || "");
    return /xpui\.app\.spotify\.com\/index\.html/i.test(href) || /^about:blank$/i.test(href);
  }

  function safeDecode(value) {
    try {
      return decodeURIComponent(String(value || ""));
    }
    catch (_) {
      return String(value || "");
    }
  }

  function playlistIdFromValue(value) {
    const raw = String(value || "").trim();
    if (!raw || isGenericPlaylistHref(raw)) return "";
    const candidates = [raw, safeDecode(raw)].filter(Boolean);
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      if (/^[A-Za-z0-9]{22}$/.test(candidate)) return candidate;
      let match = candidate.match(/spotify:playlist:([A-Za-z0-9]{22})/i);
      if (match) return match[1];
      match = candidate.match(/\/playlist\/([A-Za-z0-9]{22})(?:[/?#]|$)/i);
      if (match) return match[1];
      match = candidate.match(/playlist[:/]([A-Za-z0-9]{22})(?:[/?#]|$)/i);
      if (match) return match[1];
    }
    return "";
  }

  function canonicalPlaylistFromId(id, source) {
    const playlistId = String(id || "").trim();
    if (!/^[A-Za-z0-9]{22}$/.test(playlistId)) return null;
    const uri = "spotify:playlist:" + playlistId;
    return {
      id: playlistId,
      uri: uri,
      href: "https://open.spotify.com/playlist/" + playlistId,
      url: "https://open.spotify.com/playlist/" + playlistId,
      canonicalRef: uri,
      canonicalSource: String(source || "")
    };
  }

  function playlistIdentityFromValue(value, source) {
    const id = playlistIdFromValue(value);
    return id ? canonicalPlaylistFromId(id, source) : null;
  }

  function applyCanonicalPlaylistIdentity(base, identity) {
    if (!identity) return base;
    base.id = identity.id;
    base.uri = identity.uri;
    base.href = identity.href;
    base.url = identity.url;
    base.canonicalRef = identity.canonicalRef;
    base.canonicalSource = identity.canonicalSource;
    return base;
  }

  function playlistIdentityFromDom(playlistName) {
    const wantedName = normalize(playlistName);
    const current = playlistIdentityFromValue(global.location && global.location.href, "location.href");
    if (current && !wantedName) return current;
    const candidates = Array.from(document.querySelectorAll("a[href*='/playlist/'],[href*='/playlist/']")).filter(function usableHref(node) {
      const href = String(node.getAttribute && node.getAttribute("href") || node.href || "");
      return href && !isGenericPlaylistHref(href) && playlistIdFromValue(href);
    });
    const matched = candidates.find(function matchesName(node) {
      return wantedName && normalize(labelOf(node)).includes(wantedName);
    }) || (wantedName ? null : candidates[0]);
    if (!matched) return current;
    const href = String(matched.getAttribute && matched.getAttribute("href") || matched.href || "");
    return playlistIdentityFromValue(href, "dom.href") || current;
  }

  function playlistIdentityFromIconCache(playlistName) {
    const wantedName = normalize(playlistName);
    if (!wantedName || !global.__studifyPlaylistIconCache || typeof global.__studifyPlaylistIconCache.entries !== "function") {
      return null;
    }
    try {
      const entries = global.__studifyPlaylistIconCache.entries();
      const matched = entries.find(function exact(entry) {
        return normalize(entry && (entry.title || entry.name)) === wantedName;
      }) || entries.find(function contains(entry) {
        const label = normalize(entry && (entry.title || entry.name));
        return label && (label.includes(wantedName) || wantedName.includes(label));
      });
      return matched ? playlistIdentityFromValue(matched.uri, "icon-cache.uri") ||
        playlistIdentityFromValue(matched.href, "icon-cache.href") ||
        playlistIdentityFromValue(matched.key, "icon-cache.key") : null;
    }
    catch (_) {
      return null;
    }
  }

  function playlistIdentityFromLastOpened(playlistName) {
    const opened = global.__studifyLastOpenedPlaylist || null;
    if (!opened || typeof opened !== "object") return null;
    const wantedName = normalize(playlistName);
    const openedName = normalize(opened.name || opened.title || opened.label);
    if (wantedName && openedName && !openedName.includes(wantedName) && !wantedName.includes(openedName)) {
      return null;
    }
    return playlistIdentityFromValue(opened.uri, "last-opened.uri") ||
      playlistIdentityFromValue(opened.href, "last-opened.href") ||
      playlistIdentityFromValue(opened.key, "last-opened.key");
  }

  function playlistHrefFromDom(playlistName) {
    const identity = playlistIdentityFromDom(playlistName);
    return identity ? identity.href : "";
  }

  function enrichPlaylistForDownload(playlist) {
    const base = Object.assign({}, playlist || {});
    const identity =
      playlistIdentityFromValue(base.canonicalRef, "playlist.canonicalRef") ||
      playlistIdentityFromValue(base.uri, "playlist.uri") ||
      playlistIdentityFromValue(base.href, "playlist.href") ||
      playlistIdentityFromValue(base.url, "playlist.url") ||
      playlistIdentityFromValue(base.id, "playlist.id") ||
      playlistIdentityFromValue(base.key, "playlist.key") ||
      playlistIdentityFromLastOpened(base.name || "") ||
      playlistIdentityFromIconCache(base.name || "") ||
      playlistIdentityFromDom(base.name || "");
    if (identity) {
      applyCanonicalPlaylistIdentity(base, identity);
    }
    else {
      if (isGenericPlaylistHref(base.href) || /xpui\.app\.spotify\.com/i.test(String(base.href || ""))) {
        base.href = "";
      }
      if (!base.canonicalRef) {
        base.canonicalRef = String(base.uri || base.href || base.url || base.name || "").trim();
      }
    }
    return base;
  }

  function playlistKeyFromUri(uri) {
    const raw = String(uri || "").trim();
    if (!raw || isGenericPlaylistHref(raw)) return "";
    if (/collection\/tracks/i.test(raw) || /spotify:collection:tracks/i.test(raw)) {
      return "studify:special:liked-songs";
    }
    const playlistId = playlistIdFromValue(raw);
    if (playlistId) return "spotify:playlist:" + playlistId;
    const match = raw.match(/playlist[:/]([^:?/#]+)/i);
    return match ? "spotify:playlist:" + match[1] : raw;
  }

  function compareNewestDateFirst(a, b) {
    const aTime = Number(a && (a.dateAddedTimestamp || a.addedAtTimestamp || 0)) || 0;
    const bTime = Number(b && (b.dateAddedTimestamp || b.addedAtTimestamp || 0)) || 0;
    if (aTime !== bTime) return bTime - aTime;
    return Number(a && a.position || 0) - Number(b && b.position || 0);
  }

  function compareDateAddedOldestFirst(a, b) {
    const aTime = Number(a && (a.dateAddedTimestamp || a.addedAtTimestamp || 0)) || 0;
    const bTime = Number(b && (b.dateAddedTimestamp || b.addedAtTimestamp || 0)) || 0;
    if (aTime && bTime && aTime !== bTime) return aTime - bTime;
    if (aTime && !bTime) return -1;
    if (!aTime && bTime) return 1;
    return Number(a && a.position || 0) - Number(b && b.position || 0);
  }

  function cachedPlaylistEntries() {
    const cache = getDownloadCache();
    return Object.keys(cache.playlists || {}).map(function mapCachedPlaylist(key) {
      const playlist = cache.playlists[key] || {};
      const trackRefs = toArray(playlist.trackRefs);
      const trackKeys = trackRefs.map(function keyOf(ref) { return ref.songKey || ref.trackKey; }).filter(Boolean);
      const tracks = trackRefs.map(function mapTrack(ref, index) {
        const songKey = ref.songKey || ref.trackKey;
        const song = cache.songs && cache.songs[songKey] || {};
        const download = cache.downloads && cache.downloads[songKey] || {};
        return Object.assign({ position: index + 1 }, song, ref, { key: songKey, songKey: songKey, download: download });
      });
      const availableTrackCount = tracks.filter(function available(track) {
        const download = track.download || {};
        return normalizeDownloadStatus(download.status) === "audio" && Boolean(download.localMediaUrl || download.localDownloadUrl);
      }).length;
      return {
        key: String(playlist.key || key),
        uri: String(playlist.uri || ""),
        href: String(playlist.href || ""),
        name: String(playlist.name || "Cached playlist"),
        ownerName: String(playlist.ownerName || ""),
        imageUrl: String(playlist.imageUrl || ""),
        imageCandidates: toArray(playlist.imageCandidates),
        trackCountText: String(playlist.trackCountText || ""),
        durationText: String(playlist.durationText || ""),
        subtitleText: String(playlist.subtitleText || ""),
        descriptionText: String(playlist.descriptionText || ""),
        heroBackground: String(playlist.heroBackground || ""),
        dominantColor: String(playlist.dominantColor || ""),
        source: "studify-download-cache",
        downloadStatus: "metadata",
        trackCount: Number(playlist.trackCount || tracks.length),
        availableTrackCount: availableTrackCount,
        unavailableTrackCount: Math.max(0, tracks.length - availableTrackCount),
        trackRefs: trackRefs,
        trackKeys: trackKeys,
        capturedAt: String(playlist.capturedAt || "")
      };
    });
  }

  function getPlaylists() {
    const library = getLibrary();
    const cached = cachedPlaylistEntries();
    if (!library || !library.playlists) return cached;
    const libraryPlaylists = Object.keys(library.playlists).map(function mapPlaylist(key) {
      const playlist = library.playlists[key] || {};
      return {
        key: String(playlist.key || key),
        uri: String(playlist.uri || ""),
        name: String(playlist.name || "Seeded playlist"),
        ownerName: String(playlist.ownerName || ""),
        downloadStatus: String(playlist.downloadStatus || ""),
        trackCount: Number(playlist.trackCount || 0),
        availableTrackCount: Number(playlist.availableTrackCount || 0),
        unavailableTrackCount: Number(playlist.unavailableTrackCount || 0)
      };
    });
    const known = new Set(libraryPlaylists.map(function keyOf(playlist) { return playlist.key; }));
    return libraryPlaylists.concat(cached.filter(function uniqueCached(playlist) { return !known.has(playlist.key); }));
  }

  function resolvePlaylistKey(selection) {
    const library = getLibrary();
    const playlists = library && library.playlists || {};
    const directKey = selection && String(selection.key || selection.playlistKey || "");
    if (directKey && playlists[directKey]) return directKey;
    const cachedDirect = cachedPlaylistEntries().find(function findDirect(playlist) {
      return directKey && playlist.key === directKey;
    });
    if (cachedDirect) return cachedDirect.key;

    const uri = selection && String(selection.uri || selection.href || "");
    const uriKey = playlistKeyFromUri(uri);
    if (uriKey && playlists[uriKey]) return uriKey;
    const allowHrefMatch = uri && !isGenericPlaylistHref(uri);
    const cachedUri = cachedPlaylistEntries().find(function findByUri(playlist) {
      return uriKey && (playlist.key === uriKey || playlist.uri === uriKey) || allowHrefMatch && playlist.href === uri;
    });
    if (cachedUri) return cachedUri.key;

    const wantedName = normalize(selection && selection.name);
    if (wantedName) {
      const matched = Object.keys(playlists).find(function findByName(key) {
        return normalize(playlists[key] && playlists[key].name) === wantedName;
      });
      if (matched) return matched;
      const cachedName = cachedPlaylistEntries().find(function findCachedByName(playlist) {
        return normalize(playlist.name) === wantedName;
      });
      if (cachedName) return cachedName.key;
    }

    return "";
  }

  function normalizeLegacyTracks() {
    const tracks = Array.isArray(fixture.tracks) ? fixture.tracks : [];
    return tracks.map(function mapTrack(track, index) {
      const artistList = toArtistList(track.artists);
      const artists = artistList.length ? artistList.join(", ") : String(track.artists || "");
      const available = Boolean(track.localDownloadAvailable || track.localDownloadUrl);
      return {
        index: index,
        position: index + 1,
        key: String(track.key || track.uri || "legacy:" + index),
        uri: String(track.uri || ""),
        title: String(track.title || "Untitled track"),
        artists: artists,
        artistList: artistList,
        album: String(track.album || ""),
        duration: String(track.duration || ""),
        durationMs: track.durationMs || null,
        localDownloadAvailable: available,
        downloadState: String(track.downloadState || track.download_state || (available ? "downloaded" : "unavailable")),
        localDownloadUrl: String(track.localDownloadUrl || ""),
        localDownloadFile: String(track.localDownloadFile || ""),
        unavailableReason: String(track.unavailableReason || "")
      };
    });
  }

  function materializeLibraryState(selection) {
    const library = getLibrary();
    if (!library) return null;

    const playlists = library.playlists || {};
    const playlistTracks = library.playlistTracks || {};
    const tracksByKey = library.tracks || {};
    const downloadsByKey = library.downloads || {};
    const defaultPlaylistKey = library.indexes && library.indexes.defaultPlaylistKey || Object.keys(playlists)[0] || "";
    const resolvedPlaylistKey = resolvePlaylistKey(selection) || defaultPlaylistKey;
    const playlist = playlists[resolvedPlaylistKey] || playlists[defaultPlaylistKey] || firstObjectValue(playlists) || {};
    const playlistKey = playlist.key || resolvedPlaylistKey || defaultPlaylistKey;
    const rows = toArray(playlistTracks[playlistKey] || playlistTracks[defaultPlaylistKey]);
    const fallbackTrackKeys = Object.keys(tracksByKey);
    const sourceRows = rows.length ? rows : fallbackTrackKeys.map(function mapKey(trackKey, index) {
      return {
        playlistKey: playlistKey,
        trackKey: trackKey,
        position: index + 1
      };
    });

    const tracks = sourceRows.map(function mapRow(row, index) {
      const trackKey = row.trackKey || fallbackTrackKeys[index] || "";
      const track = tracksByKey[trackKey] || {};
      const download = downloadsByKey[trackKey] || {};
      const artistList = toArtistList(track.artists);
      const available = Boolean(download.available || row.availableOffline || track.localDownloadAvailable || download.localMediaUrl);
      return {
        index: index,
        position: Number(row.position || index + 1),
        key: String(track.key || trackKey || track.uri || "track:" + index),
        uri: String(track.uri || ""),
        title: String(track.title || "Untitled track"),
        artists: artistList.join(", "),
        artistList: artistList,
        album: String(track.album || ""),
        duration: String(track.duration || ""),
        durationMs: track.durationMs || null,
        imageUrl: String(track.imageUrl || ""),
        imageCandidates: toArray(track.imageCandidates),
        localDownloadAvailable: available,
        downloadState: available ? "downloaded" : "unavailable",
        localDownloadUrl: String(download.localMediaUrl || track.localDownloadUrl || ""),
        localDownloadFile: String(download.localFileName || track.localDownloadFile || ""),
        unavailableReason: String(download.unavailableReason || row.unavailableReason || "")
      };
    });

    return {
      playlist: {
        key: String(playlist.key || playlistKey || ""),
        uri: String(playlist.uri || ""),
        name: String(playlist.name || fixture.playlistName || "Studify offline playlist"),
        ownerName: String(playlist.ownerName || ""),
        source: String(playlist.source || "studify-library"),
        downloadStatus: String(playlist.downloadStatus || ""),
        trackCount: Number(playlist.trackCount || tracks.length),
        availableTrackCount: Number(playlist.availableTrackCount || tracks.filter(function isAvailable(track) { return track.localDownloadAvailable; }).length),
        unavailableTrackCount: Number(playlist.unavailableTrackCount || tracks.filter(function isUnavailable(track) { return !track.localDownloadAvailable; }).length)
      },
      tracks: tracks,
      library: {
        schemaVersion: library.schemaVersion,
        defaultPlaylistKey: defaultPlaylistKey
      }
    };
  }

  function materializeCachedState(selection) {
    const cache = getDownloadCache();
    const playlists = cache.playlists || {};
    const resolvedKey = resolvePlaylistKey(selection || {});
    const hasSelection = Boolean(selection && (selection.key || selection.playlistKey || selection.uri || selection.href || selection.name));
    const playlist = playlists[resolvedKey] || (hasSelection ? null : firstObjectValue(playlists));
    if (!playlist) return null;
    const playlistKey = playlist.key || resolvedKey || playlistCacheKeyFromPlaylist(playlist);
    const trackRefs = toArray(playlist.trackRefs).length
      ? toArray(playlist.trackRefs)
      : toArray(playlist.trackKeys).map(function fallbackRef(trackKey, index) {
        return { songKey: trackKey, trackKey: trackKey, position: index + 1 };
      });
    const tracks = trackRefs.map(function mapCachedTrack(ref, index) {
      const trackKey = String(ref.songKey || ref.trackKey || "");
      const song = cache.songs && cache.songs[trackKey] || {};
      const download = cache.downloads && cache.downloads[trackKey] || {};
      const artistList = toArtistList(song.artists || song.artistList);
      const localUrl = String(download.localMediaUrl || download.localDownloadUrl || song.localDownloadUrl || song.localMediaUrl || "");
      const localFile = String(download.localFileName || download.localDownloadFile || song.localDownloadFile || song.localFileName || "");
      const localFilePath = String(download.localFilePath || song.localFilePath || "");
      const status = normalizeDownloadStatus(download.status || (localUrl ? "audio" : "metadata"));
      return {
        index: index,
        position: Number(ref.position || index + 1),
        key: String(song.key || song.songKey || trackKey || "cached:" + index),
        songKey: String(song.songKey || song.key || trackKey || "cached:" + index),
        uri: String(song.uri || ""),
        spotifyHref: String(song.spotifyHref || ""),
        title: String(song.title || "Untitled track"),
        artists: artistList.length ? artistList.join(", ") : String(song.artists || ""),
        artistList: artistList,
        album: String(song.album || ""),
        duration: String(song.duration || ""),
        durationMs: song.durationMs || null,
        explicit: Boolean(song.explicit),
        dateAdded: String(ref.dateAdded || ref.dateAddedText || ""),
        dateAddedText: String(ref.dateAddedText || ref.dateAdded || ""),
        dateAddedTimestamp: Number(ref.dateAddedTimestamp || 0) || null,
        imageUrl: String(song.imageUrl || ""),
        imageCandidates: toArray(song.imageCandidates),
        metadataAvailable: true,
        localDownloadAvailable: status === "audio" && Boolean(localUrl),
        globallyDownloaded: status !== "missing" && Boolean(cache.downloads && cache.downloads[trackKey]),
        downloadState: status === "audio" ? "downloaded" : status,
        localDownloadUrl: localUrl,
        localDownloadFile: localFile,
        localFilePath: localFilePath,
        unavailableReason: localUrl ? "" : String(download.unavailableReason || "metadata cached; local audio pending")
      };
    }).map(function reindex(track, index) {
      return Object.assign({}, track, { index: index });
    });
    return {
      playlist: {
        key: String(playlist.key || playlistKey || ""),
        uri: String(playlist.uri || ""),
        href: String(playlist.href || ""),
        name: String(playlist.name || fixture.playlistName || "Cached playlist"),
        ownerName: String(playlist.ownerName || ""),
        imageUrl: String(playlist.imageUrl || ""),
        imageCandidates: toArray(playlist.imageCandidates),
        trackCountText: String(playlist.trackCountText || ""),
        durationText: String(playlist.durationText || ""),
        subtitleText: String(playlist.subtitleText || ""),
        descriptionText: String(playlist.descriptionText || ""),
        heroBackground: String(playlist.heroBackground || ""),
        dominantColor: String(playlist.dominantColor || ""),
        capturedAt: String(playlist.capturedAt || ""),
        capturedFrom: String(playlist.capturedFrom || ""),
        source: "studify-download-cache",
        downloadStatus: "metadata",
        trackCount: Number(playlist.trackCount || tracks.length),
        availableTrackCount: tracks.filter(function available(track) { return track.localDownloadAvailable; }).length,
        unavailableTrackCount: tracks.filter(function unavailable(track) { return !track.localDownloadAvailable; }).length
      },
      tracks: tracks,
      library: {
        schemaVersion: 1,
        defaultPlaylistKey: playlistKey,
        source: "studify-download-cache"
      }
    };
  }

  function playlistCacheKeyFromPlaylist(playlist) {
    const uriKey = playlistKeyFromUri(playlist && playlist.uri);
    if (uriKey) return uriKey.toLowerCase();
    const hrefKey = playlistKeyFromUri(playlist && playlist.href);
    if (hrefKey) return hrefKey.toLowerCase();
    const nameKey = normalize(playlist && playlist.name).replace(/\s+/g, "-");
    return nameKey ? "studify:name:" + nameKey : "cached-playlist";
  }

  function getOfflineState(selection) {
    const libraryState = materializeCachedState(selection) || materializeLibraryState(selection);
    const tracks = libraryState ? libraryState.tracks : normalizeLegacyTracks();
    const playlist = libraryState ? libraryState.playlist : {
      name: tracks[0] && fixture.playlistName ? String(fixture.playlistName) : String(fixture.name || "Studify offline playlist"),
      source: "studify-fixture",
      trackCount: tracks.length,
      availableTrackCount: tracks.filter(function isAvailable(track) { return track.localDownloadAvailable; }).length,
      unavailableTrackCount: tracks.filter(function isUnavailable(track) { return !track.localDownloadAvailable; }).length
    };
    return Promise.resolve({
      mode: global.__studifyModeStore ? global.__studifyModeStore.get() : "online",
      playlist: playlist,
      tracks: tracks,
      library: libraryState && libraryState.library || null
    });
  }

  function getPlaylistState(selection) {
    const library = getLibrary();
    const key = resolvePlaylistKey(selection || {});
    const cachedState = key ? materializeCachedState({ key: key }) : null;
    if (cachedState) {
      cachedState.mode = global.__studifyModeStore ? global.__studifyModeStore.get() : "online";
      cachedState.seeded = true;
      cachedState.selection = selection || null;
      return Promise.resolve(cachedState);
    }
    if ((!library || !key)) {
      return Promise.resolve({
        mode: global.__studifyModeStore ? global.__studifyModeStore.get() : "online",
        seeded: false,
        selection: selection || null,
        playlist: {
          key: "",
          uri: String(selection && selection.uri || ""),
          name: String(selection && selection.name || "Unavailable playlist"),
          source: "studify-library",
          downloadStatus: "none",
          trackCount: 0,
          availableTrackCount: 0,
          unavailableTrackCount: 0
        },
        tracks: [],
        library: library ? { schemaVersion: library.schemaVersion, defaultPlaylistKey: library.indexes && library.indexes.defaultPlaylistKey || "" } : null
      });
    }
    return getOfflineState({ key: key }).then(function withSeededFlag(state) {
      state.seeded = true;
      state.selection = selection || null;
      return state;
    });
  }

  function setMode(mode) {
    if (global.__studifyModeStore) {
      global.__studifyModeStore.set(mode);
    }
    return Promise.resolve({ ok: true, mode: global.__studifyModeStore ? global.__studifyModeStore.get() : mode });
  }

  function startDownload(context) {
    const configuredLimit = Number(runtimeConfig().downloadLimit || 0);
    const skipAudio = runtimeConfig().downloadAudio === false || runtimeConfig().skipDownloadAudio === true;
    const playlist = enrichPlaylistForDownload(context && context.playlist || context || {});
    const endpoint = downloadHandleBaseUrl() + "/download";
    const request = {
      playlistName: String(playlist.name || context && context.name || ""),
      playlist: playlist,
      playlistRef: playlist.canonicalRef || playlist.uri || playlist.href || playlist.name || "",
      requestedAt: new Date().toISOString()
    };
    if (skipAudio) {
      request.skipAudio = true;
    }
    if (Number.isFinite(configuredLimit) && configuredLimit > 0) {
      request.limit = Math.floor(configuredLimit);
    }
    downloadState.status = "queued";
    downloadState.lastRequest = Object.assign({}, request, {
      targetUrl: endpoint,
      spotifyAccessToken: ""
    });
    downloadState.lastJob = null;
    downloadState.lastResult = null;
    downloadState.lastError = "";
    return requestJson(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request)
    }).then(function completed(job) {
      downloadState.status = job.status || "completed";
      downloadState.lastJob = job;
      if (job.status === "needs_auth") {
        downloadState.lastError = job.error || "Exportify OAuth required.";
        downloadState.lastResult = job;
        return job;
      }
      if (!job.ok || ["completed", "audio_incomplete"].indexOf(job.status) < 0) {
        throw new Error(job.error || "Studify download-handle request failed.");
      }
      return fetchAndImportCache().then(function withCache(cacheResult) {
        const result = Object.assign({}, job, cacheResult, { status: job.status === "audio_incomplete" ? "audio_incomplete" : "completed" });
        downloadState.status = result.status;
        downloadState.lastResult = result;
        return result;
      });
    }).catch(function failed(error) {
      downloadState.status = "failed";
      downloadState.lastError = error && error.message || String(error);
      downloadState.lastResult = { ok: false, status: "failed", error: downloadState.lastError };
      return downloadState.lastResult;
    });
  }

  if (runtimeConfig().downloadAudio === true) {
    installSpotifyTokenCapture();
  }

  global.__studifyBackendClient = {
    version: "1.8.0",
    getOfflineState: getOfflineState,
    getPlaylistState: getPlaylistState,
    getPlaylists: getPlaylists,
    resolvePlaylistKey: resolvePlaylistKey,
    setMode: setMode,
    startDownload: startDownload,
    importDownloadCache: importDownloadCache,
    fetchAndImportCache: fetchAndImportCache,
    getLibrary: getLibrary,
    getDownloadCache: getDownloadCache,
    getDownloadJobState: function getDownloadJobState() { return Object.assign({}, downloadState); },
    getBackendBaseUrl: backendBaseUrl,
    getDownloadHandleBaseUrl: downloadHandleBaseUrl,
    getSpotifyAccessToken: readSpotifyAccessToken,
    getExportifyAccessToken: readExportifyToken,
    ensureExportifyToken: ensureExportifyToken,
    captureSpotifyTokenFromRequest: captureSpotifyTokenFromRequest,
    canonicalizePlaylistForDownload: enrichPlaylistForDownload,
    getSoulseekStatus: getSoulseekStatus,
    openSoulseekSetup: openSoulseekSetup,
    verifySoulseekCredentials: verifySoulseekCredentials,
    getSoulseekAuthState: function getSoulseekAuthState() { return Object.assign({}, soulseekState); }
  };
  getSoulseekStatus();
})(window);
