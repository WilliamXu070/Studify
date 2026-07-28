(function installStudifyBackendClient(global) {
  if (!global || global.__studifyBackendClient && global.__studifyBackendClient.version === "2.2.0") {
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
    ready: false,
    connected: false,
    toolState: "unknown",
    converterState: "unknown",
    identityState: "unknown",
    lastErrorCode: "",
    lastError: "",
    downloaderInstalled: false,
    verifiedAt: "",
    updatedAt: ""
  };
  const catalogState = {
    status: "idle",
    fingerprint: "",
    playlistCount: 0,
    likedSongsTrackCount: 0,
    trackCount: 0,
    fullPlaylistCount: 0,
    partialPlaylistCount: 0,
    emptyPlaylistCount: 0,
    lastAttemptAt: "",
    lastSuccessfulSyncAt: "",
    failureReason: "",
    syncCount: 0,
    skippedCount: 0
  };
  let catalogSyncPromise = null;
  let catalogSyncTimer = 0;
  let catalogSyncInterval = 0;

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
    return normalizeDownloadCache(fixture.library);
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

  // The former deterministic fixture used short generated tones named
  // studify-test-v3-*. They may still exist in an ignored profile cache after
  // an upgrade, but they are never production downloads and must not make a
  // Spotify row playable before the next service reconciliation.
  function isRetiredFixtureAudioPath(value) {
    return /(?:^|[\\/])studify-test-v3-[^\\/]+\.(?:wav|mp3|flac|m4a|ogg|opus|aac|webm)$/i.test(String(value || ""));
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
    Object.keys(parsed.playlists).forEach(function normalizePlaylistRecord(key) {
      const playlist = parsed.playlists[key];
      const uri = playlistKeyFromUri(playlist.uri) || String(playlist.uri);
      const normalizedTracks = playlist.tracks.map(function normalizeTrackRef(ref, index) {
        return Object.assign({}, ref, {
          uri: String(ref && ref.uri || ""),
          position: Number(ref && ref.position || index + 1),
          dateAdded: String(ref && ref.dateAdded || ""),
          dateAddedTimestamp: ref && ref.dateAddedTimestamp != null ? Number(ref.dateAddedTimestamp) : null,
          addedBy: String(ref && ref.addedBy || "")
        });
      }).filter(function hasUri(ref) { return Boolean(ref.uri); });
      const previous = cache.playlists[uri];
      const tracksByUri = new Map();
      toArray(previous && previous.tracks).concat(normalizedTracks).forEach(function indexTrack(ref) { tracksByUri.set(ref.uri, ref); });
      cache.playlists[uri] = Object.assign({}, previous || {}, playlist, {
        uri: uri,
        kind: String(playlist.kind || (uri === "spotify:collection:tracks" ? "liked-songs" : "playlist")),
        image: Object.assign({ local: "", remote: "", candidates: [] }, playlist.image || {}),
        tracks: Array.from(tracksByUri.values()).sort(function byPosition(left, right) { return left.position - right.position; })
      });
    });
    Object.keys(parsed.songs).forEach(function normalizeSongRecord(key) {
      const song = parsed.songs[key];
      const uri = String(song.uri);
      const declaredLocal = String(song.music.local || "");
      const local = isRetiredFixtureAudioPath(declaredLocal) ? "" : declaredLocal;
      const status = normalizeDownloadStatus(song.music.status || (local ? "audio" : "metadata"));
      cache.songs[uri] = Object.assign({}, song, {
        uri: uri,
        authors: toArtistList(song.authors),
        image: Object.assign({ local: "", remote: "", candidates: [] }, song.image || {}),
        music: Object.assign({}, song.music, {
          local: local,
          status: local && status === "audio" ? "audio" : status === "missing" ? "missing" : "metadata",
          error: isRetiredFixtureAudioPath(declaredLocal)
            ? "obsolete generated fixture; reconcile or download real local media"
            : String(song.music.error || "")
        }),
        playlists: Array.from(new Map(toArray(song.playlists).map(function normalizeMembership(membership) {
          const uri = playlistKeyFromUri(membership && membership.uri) || String(membership && membership.uri || "");
          const normalized = Object.assign({}, membership, { uri: uri });
          return [uri, normalized];
        }).filter(function validMembership(entry) { return Boolean(entry[0]); })).values())
      });
    });
    return cache;
  }

  function songIdentity(song) {
    const artists = toArtistList(song && song.authors);
    return normalize(song && song.name) + "|" + normalize(artists[0] || "");
  }

  function mergeEmbeddedAudio(runtimeCache, embeddedCache) {
    if (!runtimeCache) return embeddedCache || emptyDownloadCache();
    if (!embeddedCache) return runtimeCache;

    const merged = normalizeDownloadCache(runtimeCache);
    const fixturePlaylists = Object.keys(embeddedCache.playlists).map(function fixturePlaylist(key) {
      return embeddedCache.playlists[key];
    });
    const matchedFixtureUris = {};

    Object.keys(merged.playlists).forEach(function mergePlaylist(runtimeUri) {
      const runtimePlaylist = merged.playlists[runtimeUri];
      const fixturePlaylist = fixturePlaylists.find(function samePlaylist(candidate) {
        return normalize(candidate && candidate.name) === normalize(runtimePlaylist && runtimePlaylist.name);
      });
      if (!fixturePlaylist) return;
      matchedFixtureUris[fixturePlaylist.uri] = true;

      const fixtureSongs = toArray(fixturePlaylist.tracks).map(function fixtureSong(ref) {
        return embeddedCache.songs[ref.uri];
      }).filter(Boolean);
      const fixtureByIdentity = {};
      fixtureSongs.forEach(function indexFixtureSong(song) {
        const identity = songIdentity(song);
        if (identity && identity !== "|" && !fixtureByIdentity[identity]) fixtureByIdentity[identity] = song;
      });

      toArray(runtimePlaylist.tracks).forEach(function mergeTrack(ref) {
        const runtimeSong = merged.songs[ref.uri];
        if (!runtimeSong) return;
        const fixtureSong = fixtureByIdentity[songIdentity(runtimeSong)];
        const fixtureMusic = fixtureSong && fixtureSong.music || {};
        if (!fixtureMusic.local || normalizeDownloadStatus(fixtureMusic.status) !== "audio") return;
        const runtimeMusic = runtimeSong.music || {};
        if (runtimeMusic.local && normalizeDownloadStatus(runtimeMusic.status) === "audio") return;
        runtimeSong.music = Object.assign({}, runtimeMusic, fixtureMusic, { status: "audio" });
        if (!runtimeSong.image || !runtimeSong.image.local) {
          runtimeSong.image = Object.assign({}, runtimeSong.image || {}, fixtureSong.image || {});
        }
      });
    });

    Object.keys(embeddedCache.playlists).forEach(function retainFixturePlaylist(uri) {
      if (matchedFixtureUris[uri]) return;
      merged.playlists[uri] = embeddedCache.playlists[uri];
      toArray(embeddedCache.playlists[uri].tracks).forEach(function retainFixtureSong(ref) {
        if (embeddedCache.songs[ref.uri]) merged.songs[ref.uri] = embeddedCache.songs[ref.uri];
      });
    });
    return merged;
  }

  function getDownloadCache() {
    try {
      const embedded = normalizeDownloadCache(fixture.library);
      const raw = global.localStorage && global.localStorage.getItem && global.localStorage.getItem(DOWNLOAD_CACHE_KEY);
      if (raw) {
        const parsed = normalizeDownloadCache(JSON.parse(raw));
        if (parsed) {
          const merged = mergeEmbeddedAudio(parsed, embedded);
          const serialized = JSON.stringify(merged);
          if (serialized !== raw && global.localStorage && global.localStorage.setItem) {
            global.localStorage.setItem(DOWNLOAD_CACHE_KEY, serialized);
          }
          return merged;
        }
        downloadState.lastError = "unsupported-cache-schema";
      }
      return embedded || emptyDownloadCache();
    }
    catch (_) {
      return emptyDownloadCache();
    }
  }

  function saveDownloadCache(cache) {
    try {
      if (!global.localStorage || !global.localStorage.setItem) return false;
      const normalized = normalizeDownloadCache(cache || {});
      if (!normalized) {
        downloadState.lastError = "unsupported-cache-schema";
        return false;
      }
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
    if (!normalizeDownloadCache(cache)) return false;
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

  function getRuntimeDownloadCache() {
    return getDownloadCache();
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
          const error = new Error(message);
          error.statusCode = response.status;
          error.payload = parsed;
          throw error;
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

  function applyDownloadHandleProgress(job) {
    const phase = String(job && (job.phase || job.status) || "queued");
    downloadState.status = phase;
    downloadState.lastJob = job || null;
    if (["installing_downloader", "creating_identity", "searching", "downloading", "converting", "mapping", "indexing"].indexOf(phase) >= 0) {
      updateSoulseekState({
        status: phase,
        ready: phase === "installing_downloader" || phase === "creating_identity"
          ? false
          : soulseekState.ready,
        lastErrorCode: "",
        lastError: ""
      });
    }
    try {
      global.dispatchEvent(new CustomEvent("studify:download-job-updated", { detail: Object.assign({}, job || {}) }));
    }
    catch (_) {
    }
    return job;
  }

  function pollDownloadHandleJob(jobId, startedAt) {
    const maxElapsedMs = 60 * 60 * 1000;
    return requestJson(downloadHandleBaseUrl() + "/download/status?id=" + encodeURIComponent(jobId))
      .then(function handleDownloadHandleJob(job) {
        applyDownloadHandleProgress(job);
        if (["completed", "audio_incomplete", "needs_auth", "failed"].indexOf(String(job.status || "")) >= 0) {
          return job;
        }
        if (Date.now() - startedAt > maxElapsedMs) {
          const error = new Error("Studify download job timed out.");
          error.payload = { ok: false, status: "failed", lastErrorCode: "download_timeout" };
          throw error;
        }
        return wait(500).then(function pollAgain() {
          return pollDownloadHandleJob(jobId, startedAt);
        });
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
      if (!normalizeDownloadCache(cache)) {
        throw new Error("Studify backend returned an invalid cache.");
      }
      const normalized = normalizeDownloadCache(cache);
      importDownloadCache(cache);
      return {
        ok: true,
        status: "cache-imported",
        playlistCount: Object.keys(normalized.playlists || {}).length,
        downloadCount: Object.keys(normalized.songs || {}).length,
        audioCount: Object.keys(normalized.songs || {}).filter(function isAudio(songKey) {
          const music = normalized.songs[songKey] && normalized.songs[songKey].music || {};
          return normalizeDownloadStatus(music.status) === "audio" && Boolean(music.local);
        }).length
      };
    });
  }

  function modeIsOnline() {
    try {
      return !global.__studifyModeStore || global.__studifyModeStore.get() === "online";
    }
    catch (_) {
      return true;
    }
  }

  function physicalConnectivityAvailable() {
    try {
      const signal = global.__studifyOfflineSignal;
      const snapshot = signal && typeof signal.getState === "function" ? signal.getState() : null;
      if (snapshot && snapshot.physicalOnline === false) return false;
      return !snapshot || snapshot.active !== true;
    }
    catch (_) {
      return global.navigator ? global.navigator.onLine !== false : true;
    }
  }

  function classifyCatalog(cache) {
    const counts = { full: 0, partial: 0, empty: 0, liked: 0 };
    Object.keys(cache && cache.playlists || {}).forEach(function classify(key) {
      const playlist = cache.playlists[key] || {};
      const refs = toArray(playlist.tracks);
      if (playlist.kind === "liked-songs" || playlist.uri === "spotify:collection:tracks") counts.liked = refs.length;
      if (!refs.length) return;
      const playable = refs.filter(function available(ref) {
        const song = cache.songs && cache.songs[ref.uri] || {};
        return song.music && normalizeDownloadStatus(song.music.status) === "audio" && Boolean(song.music.local);
      }).length;
      if (playable === refs.length) counts.full += 1;
      else if (playable > 0) counts.partial += 1;
      else counts.empty += 1;
    });
    return counts;
  }

  function getOfflineCatalogState() {
    return Object.assign({}, catalogState, {
      inFlight: Boolean(catalogSyncPromise),
      autoSyncEnabled: runtimeConfig().offlineCatalogSync === true && runtimeConfig().offlineCatalogAutoSync === true
    });
  }

  function syncOfflineCatalog(options) {
    const settings = options || {};
    if (catalogSyncPromise) return catalogSyncPromise;
    if (!modeIsOnline() || !physicalConnectivityAvailable()) {
      catalogState.skippedCount += 1;
      catalogState.status = "skipped-offline";
      return Promise.resolve(Object.assign({ ok: false, skipped: true, reason: "offline" }, getOfflineCatalogState()));
    }
    catalogState.status = "syncing";
    catalogState.failureReason = "";
    catalogState.lastAttemptAt = new Date().toISOString();
    catalogSyncPromise = requestJson(downloadHandleBaseUrl() + "/catalog/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        includeLikedSongs: settings.includeLikedSongs !== false,
        force: settings.force === true
      })
    }).then(function synced(report) {
      if (!report || report.ok !== true || report.complete !== true) {
        throw new Error(report && report.error || "offline catalog synchronization was incomplete");
      }
      return fetchAndImportCache().then(function imported(cacheResult) {
        const cache = getDownloadCache();
        const classifications = classifyCatalog(cache);
        catalogState.status = "ready";
        catalogState.fingerprint = String(report.catalogFingerprint || "");
        catalogState.playlistCount = Number(report.playlistCount || cacheResult.playlistCount || 0);
        catalogState.likedSongsTrackCount = Number(report.likedTrackCount || classifications.liked || 0);
        catalogState.trackCount = Number(report.trackCount || 0);
        catalogState.fullPlaylistCount = classifications.full;
        catalogState.partialPlaylistCount = classifications.partial;
        catalogState.emptyPlaylistCount = classifications.empty;
        catalogState.lastSuccessfulSyncAt = String(report.syncedAt || new Date().toISOString());
        catalogState.failureReason = "";
        catalogState.syncCount += 1;
        try {
          const adapter = global.__studifyNativeLocalFiles;
          if (adapter && typeof adapter.refresh === "function") adapter.refresh({ requestIndex: false });
        }
        catch (_) {}
        return Object.assign({ ok: true }, report, cacheResult, getOfflineCatalogState());
      });
    }).catch(function failed(error) {
      catalogState.status = "failed";
      catalogState.failureReason = String(error && error.message || error);
      return Object.assign({ ok: false, complete: false, error: catalogState.failureReason }, getOfflineCatalogState());
    }).finally(function clearInFlight() {
      catalogSyncPromise = null;
    });
    return catalogSyncPromise;
  }

  function scheduleCatalogSync(delayMs) {
    const config = runtimeConfig();
    if (config.offlineCatalogSync !== true || config.offlineCatalogAutoSync !== true || catalogSyncTimer) return;
    catalogSyncTimer = global.setTimeout(function scheduledSync() {
      catalogSyncTimer = 0;
      syncOfflineCatalog({ includeLikedSongs: config.offlineCatalogIncludeLikedSongs !== false });
    }, Math.max(0, Number(delayMs || 0)));
  }

  function installCatalogSyncLifecycle() {
    const config = runtimeConfig();
    // Schema/download writes and the explicit legacy importer are authoritative.
    // Keep catalog synchronization as a manual compatibility API unless a
    // dedicated integration environment opts into background scheduling.
    if (config.offlineCatalogSync !== true || config.offlineCatalogAutoSync !== true) return;
    scheduleCatalogSync(5000);
    const intervalMs = Math.max(60000, Number(config.offlineCatalogSyncIntervalMs || 900000));
    catalogSyncInterval = global.setInterval(function recurringCatalogSync() {
      scheduleCatalogSync(0);
    }, intervalMs);
    global.addEventListener("studify:offlinechange", function catalogOnline(event) {
      if (event && event.detail && event.detail.offline === false) scheduleCatalogSync(1000);
    });
    global.addEventListener("online", function physicalCatalogOnline() {
      scheduleCatalogSync(1000);
    });
  }

  function updateSoulseekState(payload) {
    const update = payload || {};
    const next = Object.assign({}, soulseekState, update);
    const hasReady = Object.prototype.hasOwnProperty.call(update, "ready");
    const hasConnected = Object.prototype.hasOwnProperty.call(update, "connected");
    next.ready = hasReady
      ? Boolean(update.ready)
      : hasConnected ? Boolean(update.connected) : Boolean(next.ready || next.connected);
    next.connected = next.ready;
    next.toolState = String(next.toolState || (next.downloaderInstalled ? "ready" : "missing"));
    next.converterState = String(next.converterState || (next.ready ? "ready" : "missing"));
    next.identityState = String(next.identityState || (next.ready ? "ready" : "missing"));
    next.lastErrorCode = String(next.lastErrorCode || "");
    next.lastError = String(next.lastError || next.error || "");
    next.status = String(next.status || (next.ready ? "ready" : "setup_required"));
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
    return requestJson(downloadHandleBaseUrl() + "/soulseek/status")
      .then(updateSoulseekState)
      .catch(function failed(error) {
        const payload = error && error.payload || {};
        return updateSoulseekState({
          ok: false,
          status: payload.status || "failed",
          ready: false,
          toolState: payload.toolState || soulseekState.toolState,
          converterState: payload.converterState || soulseekState.converterState,
          identityState: payload.identityState || soulseekState.identityState,
          lastErrorCode: payload.lastErrorCode || "",
          lastError: payload.error || error && error.message || String(error)
        });
      });
  }

  function bootstrapSoulseek() {
    return requestJson(downloadHandleBaseUrl() + "/soulseek/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    }).then(updateSoulseekState).catch(function failed(error) {
      const payload = error && error.payload || {};
      return updateSoulseekState({
        ok: false,
        status: payload.status || "failed",
        ready: false,
        toolState: payload.toolState || soulseekState.toolState,
        converterState: payload.converterState || soulseekState.converterState,
        identityState: payload.identityState || soulseekState.identityState,
        lastErrorCode: payload.lastErrorCode || "",
        lastError: payload.error || error && error.message || String(error)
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

  function normalizedFsPath(value) {
    return String(value || "").replace(/^file:\/{2,3}/i, "").replace(/\//g, "\\").replace(/\\+/g, "\\").replace(/\\+$/, "").toLowerCase();
  }

  function encodedMediaUrl(baseUrl, value) {
    const raw = String(value || "");
    if (!raw) return "";
    const normalized = raw.replace(/\\/g, "/").replace(/^\/+/, "");
    return String(baseUrl || "").replace(/\/+$/, "") + "/" + normalized.split("/").map(encodeURIComponent).join("/");
  }

  function localAudioUrl(music) {
    const record = music && typeof music === "object" ? music : {};
    const local = String(record.local || "");
    if (!local) return "";
    const config = runtimeConfig();
    const mediaRoot = normalizedFsPath(config.localMediaRoot);
    const declaredRoot = normalizedFsPath(record.localRoot);
    if (declaredRoot && mediaRoot && declaredRoot === mediaRoot) {
      return encodedMediaUrl(config.localMediaBaseUrl || localServerOrigin() + "/media", local);
    }
    if (/^[A-Za-z]:[\\/]/.test(local) && mediaRoot) {
      const normalizedLocal = normalizedFsPath(local);
      if (normalizedLocal.indexOf(mediaRoot + "\\") === 0) {
        return encodedMediaUrl(config.localMediaBaseUrl || localServerOrigin() + "/media", local.slice(String(config.localMediaRoot || "").length));
      }
    }
    return mediaCacheUrl(local);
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
        uri: uri,
        id: trackId,
        spotifyHref: String(track.external_urls && track.external_urls.spotify || (trackId ? "https://open.spotify.com/track/" + trackId : "")),
        name: String(track.name || "Untitled track"),
        authors: artistNames,
        album: String(album.name || ""),
        albumUri: String(album.uri || ""),
        lengthText: formatDurationMs(durationMs),
        lengthMs: durationMs || null,
        explicit: Boolean(track.explicit),
        image: { local: "", remote: remoteImage, candidates: imageCandidates(albumImages) },
        music: { local: "", status: "metadata" },
        playlists: [{
          uri: pKey,
          name: String(playlist.name || ""),
          position: index + 1,
          dateAdded: addedAt,
          dateAddedTimestamp: addedTs
        }]
      };

      const ref = {
        uri: songKey,
        position: index + 1,
        dateAdded: addedAt,
        dateAddedTimestamp: addedTs,
        addedBy: String(item.added_by && (item.added_by.id || item.added_by.uri) || "")
      };
      refs.push(ref);
    });

    const playlistImage = bestImageUrl(playlistImages);
    cache.playlists[pKey] = {
      uri: String(playlist.uri || pKey),
      id: playlistId,
      href: String(playlist.external_urls && playlist.external_urls.spotify || playlistUrlFromId(playlistId)),
      name: String(playlist.name || "Cached playlist"),
      owner: String(owner.display_name || owner.id || ""),
      image: { local: "", remote: playlistImage, candidates: imageCandidates(playlistImages) },
      tracks: refs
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

  function persistDownloadCache(cache) {
    if (!normalizeDownloadCache(cache)) {
      return Promise.reject(new Error("Studify cache persistence requires canonical schema v3 data."));
    }
    return importCacheToBackend(cache);
  }

  function reconcileDownloadedMedia(options) {
    const settings = options || {};
    const playlistKey = String(settings.playlistKey || settings.playlistUri || "");
    return requestJson(downloadHandleBaseUrl() + "/cache/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playlistKey: playlistKey })
    }).then(function importReconciledCache(report) {
      return fetchAndImportCache().then(function withImportedCache(cacheResult) {
        return Object.assign({}, report, {
          cacheImported: true,
          playlistCount: cacheResult.playlistCount,
          downloadCount: cacheResult.downloadCount,
          audioCount: cacheResult.audioCount
        });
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
      if (!normalizeDownloadCache(cache)) {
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
    if (/collection\/tracks/i.test(raw) || /spotify:collection:tracks/i.test(raw) || /studify:special:liked-songs/i.test(raw)) {
      return "spotify:collection:tracks";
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
    const cache = getRuntimeDownloadCache();
    return Object.keys(cache.playlists || {}).map(function mapCachedPlaylist(key) {
      const playlist = cache.playlists[key] || {};
      const tracks = toArray(playlist.tracks);
      const image = playlist.image || {};
      const imageCandidatesList = [mediaCacheUrl(image.local || ""), String(image.remote || "")]
        .concat(imageObjectCandidates(image)).filter(Boolean);
      const availableTrackCount = tracks.filter(function available(ref) {
        const song = cache.songs && cache.songs[ref.uri] || {};
        const music = song.music || {};
        return normalizeDownloadStatus(music.status) === "audio" && Boolean(music.local);
      }).length;
      return {
        key: String(playlist.uri || key),
        uri: String(playlist.uri || key),
        href: String(playlist.href || spotifyPlaylistUrlFromUri(playlist.uri || key)),
        name: String(playlist.name || "Cached playlist"),
        ownerName: String(playlist.owner || ""),
        imageUrl: imageCandidatesList[0] || "",
        imageCandidates: imageCandidatesList,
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
        tracks: tracks,
        capturedAt: String(playlist.capturedAt || "")
      };
    });
  }

  function getPlaylists() {
    return cachedPlaylistEntries();
  }

  function resolvePlaylistKey(selection) {
    const cached = cachedPlaylistEntries();
    const directKey = selection && String(selection.key || selection.playlistKey || "");
    const cachedDirect = cached.find(function findDirect(playlist) {
      return directKey && playlist.key === directKey;
    });
    if (cachedDirect) return cachedDirect.key;

    const uri = selection && String(selection.uri || selection.href || "");
    const uriKey = playlistKeyFromUri(uri);
    const allowHrefMatch = uri && !isGenericPlaylistHref(uri);
    const cachedUri = cached.find(function findByUri(playlist) {
      return uriKey && (playlist.key === uriKey || playlist.uri === uriKey) || allowHrefMatch && playlist.href === uri;
    });
    if (cachedUri) return cachedUri.key;

    const wantedName = normalize(selection && selection.name);
    if (wantedName) {
      const cachedName = cached.find(function findCachedByName(playlist) {
        return normalize(playlist.name) === wantedName;
      });
      if (cachedName) return cachedName.key;
    }

    return "";
  }

  function materializeCachedState(selection) {
    const cache = getRuntimeDownloadCache();
    const playlists = cache.playlists || {};
    const resolvedKey = resolvePlaylistKey(selection || {});
    const hasSelection = Boolean(selection && (selection.key || selection.playlistKey || selection.uri || selection.href || selection.name));
    const playlist = playlists[resolvedKey] || (hasSelection ? null : firstObjectValue(playlists));
    if (!playlist) return null;
    const playlistKey = playlist.uri || resolvedKey || playlistCacheKeyFromPlaylist(playlist);
    const tracks = toArray(playlist.tracks).map(function mapCachedTrack(ref, index) {
      const trackKey = String(ref.uri || "");
      const song = cache.songs && cache.songs[trackKey] || {};
      const music = song.music || {};
      const artistList = toArtistList(song.authors);
      const localUrl = localAudioUrl(music);
      const status = normalizeDownloadStatus(music.status || (localUrl ? "audio" : "metadata"));
      const image = song.image || {};
      const imageCandidatesList = [mediaCacheUrl(image.local || ""), String(image.remote || "")]
        .concat(imageObjectCandidates(image)).filter(Boolean);
      return {
        index: index,
        position: Number(ref.position || index + 1),
        key: String(song.uri || trackKey || "cached:" + index),
        songKey: String(song.uri || trackKey || "cached:" + index),
        uri: String(song.uri || trackKey),
        spotifyHref: String(song.spotifyHref || spotifyTrackUrlFromUri(song.uri || trackKey)),
        title: String(song.name || "Untitled track"),
        artists: artistList.join(", "),
        artistList: artistList,
        album: String(song.album || ""),
        duration: String(song.lengthText || ""),
        durationMs: song.lengthMs || null,
        explicit: Boolean(song.explicit),
        dateAdded: String(ref.dateAdded || ""),
        dateAddedText: String(ref.dateAdded || ""),
        dateAddedTimestamp: Number(ref.dateAddedTimestamp || 0) || null,
        imageUrl: imageCandidatesList[0] || "",
        imageCandidates: imageCandidatesList,
        metadataAvailable: true,
        localDownloadAvailable: status === "audio" && Boolean(localUrl),
        globallyDownloaded: status !== "missing" && Boolean(cache.songs && cache.songs[trackKey]),
        downloadState: status === "audio" ? "downloaded" : status,
        localDownloadUrl: localUrl,
        unavailableReason: localUrl ? "" : String(music.error || "metadata cached; local audio pending")
      };
    }).map(function reindex(track, index) {
      return Object.assign({}, track, { index: index });
    });
    return {
      playlist: {
        key: String(playlist.uri || playlistKey || ""),
        uri: String(playlist.uri || playlistKey || ""),
        href: String(playlist.href || spotifyPlaylistUrlFromUri(playlist.uri || playlistKey)),
        name: String(playlist.name || fixture.playlistName || "Cached playlist"),
        ownerName: String(playlist.owner || ""),
        imageUrl: mediaCacheUrl(playlist.image && playlist.image.local || "") || String(playlist.image && playlist.image.remote || ""),
        imageCandidates: [mediaCacheUrl(playlist.image && playlist.image.local || ""), String(playlist.image && playlist.image.remote || "")]
          .concat(imageObjectCandidates(playlist.image || {})).filter(Boolean),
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
      library: cache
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
    const libraryState = materializeCachedState(selection);
    const tracks = libraryState ? libraryState.tracks : [];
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
    const key = resolvePlaylistKey(selection || {});
    const cachedState = key ? materializeCachedState({ key: key }) : null;
    if (cachedState) {
      cachedState.mode = global.__studifyModeStore ? global.__studifyModeStore.get() : "online";
      cachedState.seeded = true;
      cachedState.selection = selection || null;
      return Promise.resolve(cachedState);
    }
    if (!key) {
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
        library: null
      });
    }
    return Promise.resolve(cachedState);
  }

  function setMode(mode) {
    if (global.__studifyModeStore) {
      global.__studifyModeStore.set(mode);
    }
    return Promise.resolve({ ok: true, mode: global.__studifyModeStore ? global.__studifyModeStore.get() : mode });
  }

  function startDownload(context) {
    const configuredLimit = Number(global.__studifyTestDownloadLimit || runtimeConfig().downloadLimit || 0);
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
    const requestedLimit = Number(context && context.limit || playlist.limit || configuredLimit || 0);
    if (Number.isFinite(requestedLimit) && requestedLimit > 0) {
      request.limit = Math.floor(requestedLimit);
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
    }).then(function queued(job) {
      applyDownloadHandleProgress(job);
      if (!job || !job.jobId) {
        throw new Error("Studify download service did not return a job id.");
      }
      return pollDownloadHandleJob(job.jobId, Date.now());
    }).then(function completed(job) {
      if (job.status === "needs_auth") {
        downloadState.lastError = job.error || "Exportify OAuth required.";
        downloadState.lastResult = job;
        return job;
      }
      if (["completed", "audio_incomplete"].indexOf(job.status) < 0) {
        const failure = new Error(job.error || "Studify download-handle request failed.");
        failure.payload = job;
        throw failure;
      }
      applyDownloadHandleProgress(Object.assign({}, job, {
        status: "indexing",
        phase: "indexing"
      }));
      return fetchAndImportCache().then(function withCache(cacheResult) {
        const result = Object.assign({}, cacheResult, job, {
          cacheAudioCount: Number(cacheResult.audioCount || 0),
          status: job.status === "audio_incomplete" ? "audio_incomplete" : "completed"
        });
        downloadState.status = result.status;
        downloadState.lastResult = result;
        if (result.status === "audio_incomplete") {
          downloadState.lastError = result.error || "One or more requested tracks were not mapped to genuine audio.";
          updateSoulseekState({
            status: "ready",
            ready: true,
            lastErrorCode: "",
            lastError: ""
          });
        }
        else {
          updateSoulseekState({ status: "ready", ready: true, lastErrorCode: "", lastError: "" });
        }
        return result;
      });
    }).catch(function failed(error) {
      const payload = error && error.payload || {};
      downloadState.status = payload.status || "failed";
      downloadState.lastError = payload.error || error && error.message || String(error);
      downloadState.lastResult = Object.assign({
        ok: false,
        status: downloadState.status,
        error: downloadState.lastError,
        lastErrorCode: payload.lastErrorCode || ""
      }, payload);
      if (payload.lastErrorCode || payload.toolState || payload.converterState || payload.identityState) {
        updateSoulseekState({
          status: payload.status || "failed",
          ready: false,
          toolState: payload.toolState || soulseekState.toolState,
          converterState: payload.converterState || soulseekState.converterState,
          identityState: payload.identityState || soulseekState.identityState,
          lastErrorCode: payload.lastErrorCode || "",
          lastError: downloadState.lastError
        });
      }
      return downloadState.lastResult;
    });
  }

  if (runtimeConfig().downloadAudio === true) {
    installSpotifyTokenCapture();
  }
  installCatalogSyncLifecycle();

  global.__studifyBackendClient = {
    version: "2.2.0",
    getOfflineState: getOfflineState,
    getPlaylistState: getPlaylistState,
    getPlaylists: getPlaylists,
    resolvePlaylistKey: resolvePlaylistKey,
    setMode: setMode,
    startDownload: startDownload,
    importDownloadCache: importDownloadCache,
    persistDownloadCache: persistDownloadCache,
    reconcileDownloadedMedia: reconcileDownloadedMedia,
    syncOfflineCatalog: syncOfflineCatalog,
    getOfflineCatalogState: getOfflineCatalogState,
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
    bootstrapSoulseek: bootstrapSoulseek,
    getSoulseekAuthState: function getSoulseekAuthState() { return Object.assign({}, soulseekState); }
  };
  getSoulseekStatus();
})(window);
