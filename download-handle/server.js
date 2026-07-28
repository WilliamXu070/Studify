const fs = require("fs");
const http = require("http");
const path = require("path");
const { URL } = require("url");

const auth = require("./src/auth");
const csv = require("./src/csv");
const discoveryManifest = require("./src/discovery-manifest");
const { createDownloadJobManager } = require("./src/download-jobs");
const legacyImport = require("./src/legacy-import");
const sldl = require("./src/sldl");
const { createSoulseekBootstrap } = require("./src/soulseek-bootstrap");
const spotify = require("./src/spotify");
const studifyCache = require("./src/studify-cache");

const PORT = Number(process.env.DOWNLOAD_HANDLE_PORT || process.env.PORT || 8000);
const HOST = process.env.DOWNLOAD_HANDLE_HOST || "::1";
const EXPORTS_DIR = path.join(__dirname, "exports");
const REPO_ROOT = path.resolve(__dirname, "..");
const CACHE_ROOT = path.resolve(
  process.env.STUDIFY_DOWNLOAD_CACHE_ROOT ||
  path.join(REPO_ROOT, "labs", "spotx-lab", "state", "default", "studify-download-cache")
);
const LOCAL_MEDIA_ROOT = legacyImport.defaultLocalMediaRoot(process.env);
const PROFILE = sldl.resolveSoulseekProfile({
  profile: process.env.STUDIFY_PROFILE,
  cacheRoot: CACHE_ROOT,
  env: process.env
});
const SOULSEEK_BOOTSTRAP_MODE = String(
  process.env.STUDIFY_SOULSEEK_BOOTSTRAP_MODE || "prepared"
).trim().toLowerCase();
const soulseekBootstrap = createSoulseekBootstrap({
  repoRoot: REPO_ROOT,
  cacheRoot: CACHE_ROOT,
  profile: PROFILE,
  mode: SOULSEEK_BOOTSTRAP_MODE,
  env: process.env
});
const downloadJobs = createDownloadJobManager({ profile: PROFILE });

function isLoopbackRequest(req) {
  const address = String(req.socket && req.socket.remoteAddress || "").toLowerCase();
  return address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1";
}

function sendJson(res, status, payload) {
  const body = Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  const body = Buffer.from(String(html || ""), "utf8");
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error("Request body is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function authStartUrl() {
  const bracketed = HOST.includes(":") && !HOST.startsWith("[") ? `[${HOST}]` : HOST;
  return `http://${bracketed}:${PORT}/auth/start`;
}

async function startAuthFlow(openBrowser = true) {
  const authorizeUrl = auth.createAuthUrl(PORT, HOST);
  if (openBrowser) {
    await auth.openDefaultBrowser(authorizeUrl);
  }
  return {
    authUrl: authorizeUrl,
    openedBrowser: Boolean(openBrowser)
  };
}

async function handleAuthStart(req, res, parsedUrl) {
  const openBrowser = parsedUrl.searchParams.get("open") !== "0";
  const authFlow = await startAuthFlow(openBrowser);
  sendJson(res, 200, {
    ok: true,
    status: "needs_auth",
    authUrl: authFlow.authUrl,
    openedBrowser: authFlow.openedBrowser,
    clientId: auth.CLIENT_ID
  });
}

async function handleCallback(req, res, parsedUrl) {
  const error = parsedUrl.searchParams.get("error") || "";
  const code = parsedUrl.searchParams.get("code") || "";
  const state = parsedUrl.searchParams.get("state") || "";
  if (error) {
    sendHtml(res, 400, `<h3>download-handle OAuth failed</h3><p>${error}</p>`);
    return;
  }
  if (!code || !state) {
    sendHtml(res, 400, "<h3>download-handle OAuth failed</h3><p>Missing code or state.</p>");
    return;
  }
  try {
    await auth.exchangeCode({ code, state });
    sendHtml(res, 200, "<h3>download-handle OAuth complete</h3><p>You can close this tab and retry the playlist download.</p>");
  } catch (err) {
    sendHtml(res, 500, `<h3>download-handle OAuth failed</h3><p>${String(err.message || err)}</p>`);
  }
}

function downloadFailure(message, code) {
  const error = new Error(message);
  error.code = code;
  error.publicMessage = message;
  return error;
}

function bootstrapPhase(status) {
  const current = String(status && status.status || "");
  if (current === "installing_downloader") return "installing_downloader";
  if (current === "creating_identity" || current === "checking_identity") return "creating_identity";
  return "preflight";
}

async function executeDownloadJob(request, controls) {
  controls.setPhase("preflight");
  if (!request.skipAudio && !request.discoveryOnly && process.platform !== "win32") {
    throw downloadFailure(
      "The managed Soulseek download stage is available only on Windows.",
      "soulseek_windows_only"
    );
  }
  if (!request.skipAudio && !request.discoveryOnly && process.platform === "win32") {
    const bootstrap = await soulseekBootstrap.ensureReady({
      onProgress: (status) => controls.setPhase(bootstrapPhase(status))
    });
    if (!bootstrap.ready) {
      throw downloadFailure(
        "The private downloader environment is not ready.",
        bootstrap.lastErrorCode || "download_environment_not_prepared"
      );
    }
  }

  controls.setPhase("exporting_metadata");
  let token = "";
  try {
    token = await auth.getAccessToken();
  } catch (error) {
    token = "";
  }
  if (!token) {
    const authFlow = await startAuthFlow(true);
    return {
      ok: false,
      status: "needs_auth",
      phase: "needs_auth",
      lastErrorCode: "spotify_auth_required",
      error: "Spotify authorization is required.",
      authUrl: authFlow.authUrl
    };
  }

  const data = await spotify.getExportData(
    token,
    request.playlistRef || request.playlistName,
    request.limit
  );
  if (request.discoveryOnly) {
    const discovery = discoveryManifest.buildDiscoveryManifest({
      playlist: data.playlist,
      items: data.items,
      expectedTrackCount: request.expectedTrackCount
    });
    discoveryManifest.writeDiscoveryFiles({
      manifest: discovery.manifest,
      report: discovery.report,
      exportsDir: EXPORTS_DIR
    });
    if (!discovery.validation.ok) {
      throw downloadFailure("Spotify discovery metadata failed validation.", "discovery_failed");
    }
    return {
      ok: true,
      status: "completed",
      phase: "completed",
      playlistKey: discovery.manifest.playlistUri,
      playlistName: discovery.manifest.playlistName,
      trackCount: discovery.validation.actualTrackCount,
      audioCount: 0,
      schemaVersion: 3
    };
  }

  const result = await studifyCache.writeStudifyCache({
    playlist: data.playlist,
    items: data.items,
    cacheRoot: CACHE_ROOT
  });
  const csvResult = csv.writePlaylistCsv({
    playlist: data.playlist,
    items: data.items,
    exportsDir: EXPORTS_DIR
  });
  let audioResult = {
    ok: true,
    mode: "disabled",
    alreadyDownloadedCount: 0,
    requestedDownloadCount: 0,
    audioCount: 0,
    missingAfterDownload: []
  };
  if (!request.skipAudio) {
    audioResult = await sldl.runSldlForCache({
      cachePath: result.cachePath,
      cacheRoot: result.cacheRoot,
      mediaRoot: LOCAL_MEDIA_ROOT,
      playlistKey: result.playlistKey,
      csvPath: csvResult.csvPath,
      dryRun: request.dryRunAudio,
      profile: PROFILE,
      sldlBin: soulseekBootstrap.sldlBin,
      ffmpegBin: soulseekBootstrap.ffmpegBin,
      onProgress: (phase) => controls.setPhase(String(phase || "downloading"))
    });
  }
  controls.setPhase("indexing", {
    playlistKey: result.playlistKey,
    trackCount: result.trackCount,
    audioCount: audioResult.audioCount,
    schemaVersion: 3
  });
  return {
    ok: audioResult.ok,
    status: audioResult.ok ? "completed" : "audio_incomplete",
    phase: audioResult.ok ? "completed" : "audio_incomplete",
    playlistKey: result.playlistKey,
    playlistName: result.playlistName,
    trackCount: result.trackCount,
    audioCount: audioResult.audioCount,
    alreadyDownloadedCount: audioResult.alreadyDownloadedCount,
    requestedDownloadCount: audioResult.requestedDownloadCount,
    schemaVersion: 3,
    lastErrorCode: audioResult.ok ? "" : String(audioResult.lastErrorCode || "audio_incomplete"),
    error: audioResult.ok ? "" : "One or more requested tracks were not mapped to genuine audio."
  };
}

async function handleDownload(req, res) {
  if (!isLoopbackRequest(req)) {
    sendJson(res, 403, { ok: false, status: "failed", lastErrorCode: "local_access_only", error: "Local access only." });
    return;
  }
  let payload = {};
  try {
    const raw = await readBody(req);
    payload = raw ? JSON.parse(raw) : {};
  } catch (error) {
    sendJson(res, 400, { ok: false, status: "failed", lastErrorCode: "invalid_request", error: "Request body must be JSON." });
    return;
  }
  const playlistName = String(payload.playlistName || "").trim();
  const playlistRef = String(payload.playlistRef || payload.playlistUri || "").trim();
  const limit = Math.max(0, Math.min(500, Number(payload.limit || 0) || 0));
  const skipAudio = Boolean(payload.skipAudio);
  const dryRunAudio = Boolean(payload.dryRunAudio);
  const discoveryOnly = Boolean(payload.discoveryOnly || payload.mode === "discovery");
  const expectedTrackCount = Math.max(0, Number(payload.expectedTrackCount || 0) || 0);
  if (!playlistName || !/^spotify:playlist:[A-Za-z0-9]{22}$/.test(playlistRef)) {
    sendJson(res, 400, {
      ok: false,
      status: "failed",
      lastErrorCode: "canonical_playlist_required",
      error: "POST /download requires playlistName and a canonical spotify:playlist URI."
    });
    return;
  }
  if (
    !skipAudio &&
    !discoveryOnly &&
    process.platform === "win32" &&
    soulseekBootstrap.mode === "prepared"
  ) {
    const prepared = await soulseekBootstrap.checkPrepared();
    if (!prepared.ready) {
      sendJson(res, 409, {
        ...prepared,
        ok: false,
        lastErrorCode: "download_environment_not_prepared",
        error: "Run the Studify developer downloader preparation command first."
      });
      return;
    }
  }
  const request = {
    playlistName,
    playlistRef,
    limit,
    skipAudio,
    dryRunAudio,
    discoveryOnly,
    expectedTrackCount
  };
  const key = [
    PROFILE,
    playlistRef,
    String(limit),
    skipAudio ? "metadata" : "audio",
    discoveryOnly ? "discovery" : "download"
  ].join("|");
  const queued = downloadJobs.enqueue(
    { key, playlistName, playlistKey: playlistRef, limit },
    (controls) => executeDownloadJob(request, controls)
  );
  if (!queued.accepted) {
    sendJson(res, 409, {
      ok: false,
      status: "failed",
      lastErrorCode: queued.lastErrorCode || "download_busy",
      error: "Another playlist download is already running.",
      activeJob: queued.job
    });
    return;
  }
  sendJson(res, 202, queued.job);
}

async function handleCatalogSync(req, res) {
  let payload = {};
  try {
    const raw = await readBody(req);
    payload = raw ? JSON.parse(raw) : {};
  } catch (err) {
    sendJson(res, 400, { ok: false, status: "failed", complete: false, error: String(err.message || err) });
    return;
  }
  let token = "";
  try {
    token = await auth.getAccessToken();
  } catch (err) {
    const authFlow = await startAuthFlow(true);
    sendJson(res, 200, {
      ok: false,
      status: "needs_auth",
      complete: false,
      authUrl: authFlow.authUrl,
      openedBrowser: authFlow.openedBrowser,
      error: String(err.message || err)
    });
    return;
  }
  if (!token) {
    const authFlow = await startAuthFlow(true);
    sendJson(res, 200, {
      ok: false,
      status: "needs_auth",
      complete: false,
      authUrl: authFlow.authUrl,
      openedBrowser: authFlow.openedBrowser,
      error: "Exportify OAuth token is missing or expired."
    });
    return;
  }
  try {
    const catalog = await spotify.getOfflineCatalog(token, { includeLikedSongs: payload.includeLikedSongs !== false });
    const result = await studifyCache.writeCatalogCache({
      entries: catalog.entries,
      cacheRoot: CACHE_ROOT,
      complete: true
    });
    sendJson(res, 200, {
      ok: true,
      status: "completed",
      complete: true,
      playlistCount: result.playlistCount,
      likedTrackCount: result.likedTrackCount,
      trackCount: result.trackCount,
      preservedAudioCount: result.preservedAudioCount,
      localizedArtworkCount: result.localizedArtworkCount,
      artworkFailureCount: 0,
      ignoredEpisodeCount: Number(catalog.ignored && catalog.ignored.episodeCount || 0),
      ignoredMalformedTrackCount: Number(catalog.ignored && catalog.ignored.malformedTrackCount || 0),
      prunedPlaylistCount: result.prunedPlaylistCount,
      cachePath: result.cachePath,
      catalogFingerprint: result.catalogFingerprint,
      syncedAt: result.syncedAt,
      force: payload.force === true
    });
  } catch (err) {
    sendJson(res, 502, {
      ok: false,
      status: "failed",
      complete: false,
      error: String(err.message || err)
    });
  }
}

async function handleCacheReconcile(req, res) {
  let payload = {};
  try {
    const raw = await readBody(req);
    payload = raw ? JSON.parse(raw) : {};
  } catch (err) {
    sendJson(res, 400, { ok: false, status: "failed", error: String(err.message || err) });
    return;
  }
  const playlistKey = String(payload.playlistKey || payload.playlistUri || "").trim();
  if (playlistKey && !/^spotify:playlist:[A-Za-z0-9]{22}$/.test(playlistKey)) {
    sendJson(res, 400, {
      ok: false,
      status: "failed",
      error: "cache reconciliation requires a canonical spotify:playlist URI."
    });
    return;
  }
  try {
    const result = sldl.reconcileDownloadedMedia({
      cachePath: path.join(CACHE_ROOT, "studify-cache.json"),
      cacheRoot: CACHE_ROOT,
      mediaRoot: LOCAL_MEDIA_ROOT,
      playlistKey
    });
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, 500, { ok: false, status: "failed", error: String(err.message || err) });
  }
}

async function handleLegacyImport(req, res) {
  let payload = {};
  try {
    const raw = await readBody(req);
    payload = raw ? JSON.parse(raw) : {};
  } catch (err) {
    sendJson(res, 400, { ok: false, status: "failed", error: String(err.message || err) });
    return;
  }
  try {
    const result = legacyImport.importLegacyDesktopMedia({
      cacheRoot: CACHE_ROOT,
      cachePath: path.join(CACHE_ROOT, "studify-cache.json"),
      rootPath: String(payload.rootPath || "").trim() || LOCAL_MEDIA_ROOT,
      force: payload.force === true
    });
    sendJson(res, 200, {
      ok: true,
      status: result.status,
      scannedCount: result.scannedCount,
      mappedCount: result.mappedCount,
      ambiguousCount: result.ambiguousCount,
      missingCount: result.missingCount,
      probeFailureCount: result.probeFailureCount,
      fingerprint: result.fingerprint,
      alreadyCompleted: result.alreadyCompleted,
      cachePath: result.cachePath,
      manifestPath: result.manifestPath,
      rootPath: result.rootPath
    });
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      status: "failed",
      scannedCount: 0,
      mappedCount: 0,
      ambiguousCount: 0,
      missingCount: 0,
      fingerprint: "",
      alreadyCompleted: false,
      cachePath: path.join(CACHE_ROOT, "studify-cache.json"),
      manifestPath: path.join(CACHE_ROOT, "legacy-desktop-import.json"),
      error: String(err.message || err)
    });
  }
}

function handleExportFile(req, res, parsedUrl) {
  const rawName = decodeURIComponent(parsedUrl.pathname.replace(/^\/exports\//, ""));
  const candidate = path.resolve(EXPORTS_DIR, rawName);
  if (!candidate.startsWith(path.resolve(EXPORTS_DIR) + path.sep)) {
    sendJson(res, 403, { ok: false, error: "Invalid export path." });
    return;
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    sendJson(res, 404, { ok: false, error: "Export file not found." });
    return;
  }
  const body = fs.readFileSync(candidate);
  res.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="${path.basename(candidate).replace(/"/g, "")}"`
  });
  res.end(body);
}

async function route(req, res) {
  const parsedUrl = new URL(req.url, authStartUrl());
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }
  if (req.method === "GET" && parsedUrl.pathname === "/health") {
    sendJson(res, 200, {
      ok: true,
      status: "ok",
      service: "studify-download-handle",
      cacheRoot: CACHE_ROOT,
      localMediaRoot: LOCAL_MEDIA_ROOT,
      profile: PROFILE,
      soulseekBootstrapMode: soulseekBootstrap.mode,
      auth: auth.authStatus()
    });
    return;
  }
  if (req.method === "GET" && parsedUrl.pathname === "/auth/status") {
    sendJson(res, 200, { ok: true, ...auth.authStatus(), authUrl: authStartUrl() });
    return;
  }
  if (
    (
      parsedUrl.pathname === "/soulseek/status" ||
      parsedUrl.pathname === "/soulseek/bootstrap" ||
      parsedUrl.pathname === "/download/status"
    ) &&
    !isLoopbackRequest(req)
  ) {
    sendJson(res, 403, { ok: false, status: "failed", error: "Local access only." });
    return;
  }
  if (req.method === "GET" && parsedUrl.pathname === "/soulseek/status") {
    sendJson(res, 200, soulseekBootstrap.getStatus());
    return;
  }
  if (req.method === "POST" && parsedUrl.pathname === "/soulseek/bootstrap") {
    const status = await soulseekBootstrap.ensureReady();
    sendJson(res, status.ready ? 200 : 503, status);
    return;
  }
  if (req.method === "GET" && parsedUrl.pathname === "/download/status") {
    const job = downloadJobs.get(parsedUrl.searchParams.get("id"));
    if (!job) {
      sendJson(res, 404, {
        ok: false,
        status: "failed",
        lastErrorCode: "download_job_not_found",
        error: "Download job not found."
      });
      return;
    }
    sendJson(res, 200, job);
    return;
  }
  if (req.method === "GET" && parsedUrl.pathname === "/auth/start") {
    await handleAuthStart(req, res, parsedUrl);
    return;
  }
  if (
    req.method === "GET" &&
    (parsedUrl.pathname === "/" || parsedUrl.pathname === "/callback") &&
    (parsedUrl.searchParams.has("code") || parsedUrl.searchParams.has("error"))
  ) {
    await handleCallback(req, res, parsedUrl);
    return;
  }
  if (req.method === "POST" && parsedUrl.pathname === "/download") {
    await handleDownload(req, res);
    return;
  }
  if (req.method === "POST" && parsedUrl.pathname === "/catalog/sync") {
    await handleCatalogSync(req, res);
    return;
  }
  if (req.method === "POST" && parsedUrl.pathname === "/cache/reconcile") {
    await handleCacheReconcile(req, res);
    return;
  }
  if (req.method === "POST" && parsedUrl.pathname === "/cache/import-legacy") {
    await handleLegacyImport(req, res);
    return;
  }
  if (req.method === "GET" && parsedUrl.pathname.startsWith("/exports/")) {
    handleExportFile(req, res, parsedUrl);
    return;
  }
  sendJson(res, 404, { ok: false, error: "Not found." });
}

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    sendJson(res, 500, { ok: false, status: "failed", error: String(err.message || err) });
  });
});

function startServer() {
  server.listen(PORT, HOST, () => {
    fs.mkdirSync(EXPORTS_DIR, { recursive: true });
    const address = server.address();
    const boundPort = address && typeof address === "object" ? address.port : PORT;
    const bracketed = HOST.includes(":") && !HOST.startsWith("[") ? `[${HOST}]` : HOST;
    console.log(`download-handle listening at http://${bracketed}:${boundPort}`);
    console.log(`auth start: http://${bracketed}:${boundPort}/auth/start`);
    console.log(`exports: ${EXPORTS_DIR}`);
    console.log(`studify cache: ${CACHE_ROOT}`);
    console.log(`local media: ${LOCAL_MEDIA_ROOT}`);
  });
  return server;
}

if (require.main === module) startServer();

module.exports = {
  CACHE_ROOT,
  PROFILE,
  LOCAL_MEDIA_ROOT,
  SOULSEEK_BOOTSTRAP_MODE,
  downloadJobs,
  route,
  server,
  soulseekBootstrap,
  startServer
};
