const fs = require("fs");
const http = require("http");
const path = require("path");
const { URL } = require("url");

const auth = require("./src/auth");
const csv = require("./src/csv");
const discoveryManifest = require("./src/discovery-manifest");
const legacyImport = require("./src/legacy-import");
const sldl = require("./src/sldl");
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

async function handleDownload(req, res) {
  let payload = {};
  try {
    const raw = await readBody(req);
    payload = raw ? JSON.parse(raw) : {};
  } catch (err) {
    sendJson(res, 400, { ok: false, status: "failed", error: String(err.message || err) });
    return;
  }
  const playlistName = String(payload.playlistName || "").trim();
  const playlistRef = String(payload.playlistRef || payload.playlistUri || "").trim();
  const limit = Math.max(0, Math.min(500, Number(payload.limit || 0) || 0));
  const skipAudio = Boolean(payload.skipAudio);
  const dryRunAudio = Boolean(payload.dryRunAudio);
  const discoveryOnly = Boolean(payload.discoveryOnly || payload.mode === "discovery");
  const expectedTrackCount = Math.max(0, Number(payload.expectedTrackCount || 0) || 0);
  if (!playlistName) {
    sendJson(res, 400, { ok: false, status: "failed", error: "POST /download requires playlistName." });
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
      authUrl: authFlow.authUrl,
      openedBrowser: authFlow.openedBrowser,
      authStartUrl: authStartUrl(),
      error: String(err.message || err),
      retry: { method: "POST", url: "/download", body: { playlistName, limit } }
    });
    return;
  }
  if (!token) {
    const authFlow = await startAuthFlow(true);
    sendJson(res, 200, {
      ok: false,
      status: "needs_auth",
      authUrl: authFlow.authUrl,
      openedBrowser: authFlow.openedBrowser,
      authStartUrl: authStartUrl(),
      error: "Exportify OAuth token is missing or expired.",
      retry: { method: "POST", url: "/download", body: { playlistName, limit } }
    });
    return;
  }
  try {
    const data = await spotify.getExportData(token, playlistRef || playlistName, limit);
    if (discoveryOnly) {
      const discovery = discoveryManifest.buildDiscoveryManifest({
        playlist: data.playlist,
        items: data.items,
        expectedTrackCount
      });
      const files = discoveryManifest.writeDiscoveryFiles({
        manifest: discovery.manifest,
        report: discovery.report,
        exportsDir: EXPORTS_DIR
      });
      sendJson(res, discovery.validation.ok ? 200 : 422, {
        ok: discovery.validation.ok,
        status: discovery.validation.ok ? "discovery_ready" : "discovery_failed",
        mode: "discovery",
        playlistName: discovery.manifest.playlistName,
        playlistKey: discovery.manifest.playlistUri,
        expectedTrackCount: discovery.validation.expectedTrackCount,
        trackCount: discovery.validation.actualTrackCount,
        uniqueTrackIdCount: discovery.validation.uniqueTrackIdCount,
        validation: discovery.validation,
        manifestJsonPath: files.manifestJsonPath,
        manifestCsvPath: files.manifestCsvPath,
        reportJsonPath: files.reportJsonPath,
        manifestCsvRowCount: files.manifestCsvRowCount,
        reportPendingSearchCount: files.reportPendingSearchCount,
        searchStarted: false,
        sldlStarted: false,
        message: discovery.validation.ok
          ? "Discovery manifest written and stopped before sldl search."
          : "Discovery manifest failed strict source metadata gates; search was not started."
      });
      return;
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
      trackCount: result.trackCount,
      alreadyDownloadedCount: 0,
      requestedDownloadCount: 0,
      audioCount: 0,
      missingAfterDownload: [],
      commands: [],
      commandResults: []
    };
    if (!skipAudio) {
      audioResult = await sldl.runSldlForCache({
        cachePath: result.cachePath,
        cacheRoot: result.cacheRoot,
        mediaRoot: LOCAL_MEDIA_ROOT,
        playlistKey: result.playlistKey,
        csvPath: csvResult.csvPath,
        dryRun: dryRunAudio
      });
    }
    sendJson(res, 200, {
      ok: true,
      status: audioResult.ok ? "completed" : "audio_incomplete",
      playlistName: result.playlistName,
      trackCount: result.trackCount,
      songCount: result.songCount,
      artworkDownloadedCount: result.artworkDownloadedCount,
      artworkFailureCount: result.artworkFailures.length,
      artworkFailures: result.artworkFailures,
      playlistKey: result.playlistKey,
      cachePath: result.cachePath,
      cacheRoot: result.cacheRoot,
      csvPath: csvResult.csvPath,
      csvFileName: csvResult.fileName,
      csvTrackCount: csvResult.trackCount,
      schemaVersion: 3,
      audioStatus: audioResult.audioCount > 0 ? "audio" : "metadata-only",
      sldlMode: audioResult.mode,
      alreadyDownloadedCount: audioResult.alreadyDownloadedCount,
      requestedDownloadCount: audioResult.requestedDownloadCount,
      audioCount: audioResult.audioCount,
      missingAfterDownload: audioResult.missingAfterDownload,
      ambiguousAfterDownload: audioResult.ambiguousAfterDownload || [],
      sldlCommands: audioResult.commands,
      sldlCommandResults: audioResult.commandResults,
      sldlStdoutLog: audioResult.stdoutLog || "",
      sldlStderrLog: audioResult.stderrLog || "",
      sldlBin: audioResult.sldlBin || "",
      toolsDir: audioResult.toolsDir || "",
      downloadDir: audioResult.downloadDir || "",
      localMediaRoot: audioResult.mediaRoot || LOCAL_MEDIA_ROOT,
      message: skipAudio
        ? "Studify schema v3 JSON and CSV written; audio download skipped by request."
        : "Studify schema v3 JSON and CSV written; sldl audio stage completed or reported missing tracks."
    });
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      status: "failed",
      playlistName,
      error: String(err.message || err)
    });
  }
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
      auth: auth.authStatus()
    });
    return;
  }
  if (req.method === "GET" && parsedUrl.pathname === "/auth/status") {
    sendJson(res, 200, { ok: true, ...auth.authStatus(), authUrl: authStartUrl() });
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
  LOCAL_MEDIA_ROOT,
  route,
  server,
  startServer
};
