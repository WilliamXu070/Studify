#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
const AUDIO_ROOT_KEYS = new Set(["desktop", "desktop-spotify", "local-media"]);
const CACHE_ROOT_KEYS = new Set(["download-cache", "cache"]);
const AUDIO_CACHE_ROOT_KEYS = new Set(["download-audio", "audio-cache"]);

function expandHome(value) {
  const text = String(value || "").trim();
  if (text === "~") return os.homedir();
  if (text.startsWith("~/")) return path.join(os.homedir(), text.slice(2));
  return text;
}

function parseArgs(argv) {
  const options = {
    repoRoot: DEFAULT_REPO_ROOT,
    profile: "default",
    mediaRoot: path.join(os.homedir(), "Desktop", "Spotify"),
    mode: "online",
    output: "",
    fixtureOutput: "",
    reportOutput: "",
    cacheRoot: "",
    requirePlayable: true
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) throw new Error(`${token} requires a value`);
      index += 1;
      return argv[index];
    };
    if (token === "--repo-root") options.repoRoot = path.resolve(expandHome(next()));
    else if (token === "--profile") options.profile = next();
    else if (token === "--media-root") options.mediaRoot = path.resolve(expandHome(next()));
    else if (token === "--cache-root") options.cacheRoot = path.resolve(expandHome(next()));
    else if (token === "--output") options.output = path.resolve(expandHome(next()));
    else if (token === "--fixture-output") options.fixtureOutput = path.resolve(expandHome(next()));
    else if (token === "--report-output") options.reportOutput = path.resolve(expandHome(next()));
    else if (token === "--mode") options.mode = next();
    else if (token === "--allow-empty-library") options.requirePlayable = false;
    else throw new Error(`Unsupported argument: ${token}`);
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(options.profile)) throw new Error(`Invalid profile: ${options.profile}`);
  if (!["online", "offline"].includes(options.mode)) throw new Error(`Invalid mode: ${options.mode}`);
  options.repoRoot = path.resolve(options.repoRoot);
  options.mediaRoot = path.resolve(options.mediaRoot);
  options.cacheRoot = options.cacheRoot || path.join(
    options.repoRoot,
    "labs",
    "spotx-lab",
    "state",
    options.profile,
    "studify-download-cache"
  );
  const workspaceRoot = path.join(options.repoRoot, "labs", "spotx-lab", "workspace", options.profile, "macos");
  options.output = options.output || path.join(workspaceRoot, "studify.js");
  options.fixtureOutput = options.fixtureOutput || path.join(workspaceRoot, "offline-fixtures.json");
  options.reportOutput = options.reportOutput || path.join(workspaceRoot, "runtime-build-report.json");
  return options;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, content);
  fs.renameSync(temporary, filePath);
}

function normalizeRootKey(value) {
  return String(value || "").trim().toLowerCase().replace(/[_\s]+/g, "-");
}

function portableSlashes(value) {
  return String(value || "").trim().replace(/\\/g, "/").replace(/\/+/g, "/");
}

function isWindowsAbsolute(value) {
  return /^[A-Za-z]:[\\/]/.test(String(value || ""));
}

function isPosixAbsolute(value) {
  return String(value || "").startsWith("/");
}

function isAbsoluteMediaPath(value) {
  return isWindowsAbsolute(value) || isPosixAbsolute(value) || /^file:/i.test(String(value || ""));
}

function normalizeRootPath(value) {
  const text = String(value || "").trim();
  if (isWindowsAbsolute(text)) return path.win32.normalize(text);
  if (isPosixAbsolute(text)) return path.posix.normalize(text);
  return path.resolve(text);
}

function joinRootPath(root, ...segments) {
  return isWindowsAbsolute(root)
    ? path.win32.join(root, ...segments)
    : path.posix.join(root, ...segments);
}

function decodeFilePath(value) {
  let text = String(value || "").trim();
  if (!text) return "";
  if (/^file:/i.test(text)) {
    try {
      const parsed = new URL(text);
      text = decodeURIComponent(parsed.pathname || "");
      if (/^\/[A-Za-z]:\//.test(text)) text = text.slice(1);
    }
    catch {
      text = text.replace(/^file:\/{2,3}/i, "");
    }
  }
  try {
    text = decodeURIComponent(text);
  }
  catch {
    // Keep Spotify's literal path when percent decoding is invalid.
  }
  return portableSlashes(text);
}

function desktopSpotifyRelative(value) {
  const normalized = decodeFilePath(value);
  const match = normalized.match(/^[A-Za-z]:\/Users\/[^/]+\/Desktop\/Spotify(?:\/(.*))?$/i);
  return match ? String(match[1] || "") : null;
}

function relativeInside(root, candidate, caseInsensitive = false) {
  const normalizedRoot = portableSlashes(root).replace(/\/+$/, "");
  const normalizedCandidate = decodeFilePath(candidate);
  const comparedRoot = caseInsensitive ? normalizedRoot.toLowerCase() : normalizedRoot;
  const comparedCandidate = caseInsensitive ? normalizedCandidate.toLowerCase() : normalizedCandidate;
  if (comparedCandidate === comparedRoot) return "";
  if (!comparedCandidate.startsWith(`${comparedRoot}/`)) return null;
  return normalizedCandidate.slice(normalizedRoot.length + 1);
}

function safeRelativePath(value) {
  const normalized = portableSlashes(value).replace(/^\.\/+/, "").replace(/^\/+/, "");
  if (!normalized || isAbsoluteMediaPath(normalized)) return "";
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return "";
  return segments.join("/");
}

function resolveMusicPath(music, { mediaRoot, cacheRoot }) {
  const local = String(music && music.local || "").trim();
  if (!local) return "";
  if (isPosixAbsolute(local)) return path.posix.normalize(local);
  if (isWindowsAbsolute(local) || /^file:/i.test(local)) return "";
  const relative = safeRelativePath(local);
  if (!relative) return "";
  const rootKey = normalizeRootKey(music && music.localRoot);
  if (AUDIO_ROOT_KEYS.has(rootKey)) return joinRootPath(mediaRoot, ...relative.split("/"));
  if (CACHE_ROOT_KEYS.has(rootKey)) return joinRootPath(cacheRoot, ...relative.split("/"));
  if (AUDIO_CACHE_ROOT_KEYS.has(rootKey)) {
    const audioRelative = relative.replace(/^audio\//i, "");
    return joinRootPath(cacheRoot, "audio", ...audioRelative.split("/"));
  }
  if (music && music.localRoot) return "";
  if (/^audio\//i.test(relative)) return joinRootPath(cacheRoot, ...relative.split("/"));
  return joinRootPath(mediaRoot, ...relative.split("/"));
}

function validateSchemaV3(library, source = "library") {
  if (!library || library.schemaVersion !== 3) throw new Error(`${source} must use schemaVersion 3`);
  if (!library.playlists || typeof library.playlists !== "object" || Array.isArray(library.playlists)) {
    throw new Error(`${source} is missing playlists`);
  }
  if (!library.songs || typeof library.songs !== "object" || Array.isArray(library.songs)) {
    throw new Error(`${source} is missing songs`);
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function migrateLibraryForMac(library, options) {
  validateSchemaV3(library);
  const mediaRoot = normalizeRootPath(options.mediaRoot);
  const cacheRoot = normalizeRootPath(options.cacheRoot);
  const fileExists = options.fileExists || fs.existsSync;
  const next = clone(library);
  let migratedRootCount = 0;
  let migratedAbsolutePathCount = 0;
  let playableCount = 0;
  let degradedMissingCount = 0;
  const unsupportedRoots = [];

  Object.entries(next.songs).forEach(([sourceUri, song]) => {
    const music = song && song.music;
    if (!music || !music.local) return;
    let local = String(music.local || "").trim();
    let root = String(music.localRoot || "").trim();
    const rootKey = normalizeRootKey(root);

    if (AUDIO_ROOT_KEYS.has(rootKey)) {
      if (root !== "desktop-spotify") {
        music.localRoot = "desktop-spotify";
        migratedRootCount += 1;
      }
    }
    else {
      const windowsRootRelative = desktopSpotifyRelative(root);
      const decodedRoot = decodeFilePath(root);
      const macRootRelative = isPosixAbsolute(decodedRoot)
        ? relativeInside(mediaRoot, decodedRoot, false)
        : null;
      if (windowsRootRelative !== null || macRootRelative !== null) {
        if (isAbsoluteMediaPath(local)) {
          const relative = isWindowsAbsolute(local)
            ? relativeInside(root, local, true) ?? desktopSpotifyRelative(local)
            : relativeInside(mediaRoot, local, false);
          if (relative !== null) {
            local = relative;
            migratedAbsolutePathCount += 1;
          }
        }
        music.localRoot = "desktop-spotify";
        migratedRootCount += 1;
      }
      else if (!root && isAbsoluteMediaPath(local)) {
        const relative = isWindowsAbsolute(local)
          ? desktopSpotifyRelative(local)
          : relativeInside(mediaRoot, local, false);
        if (relative !== null) {
          local = relative;
          music.localRoot = "desktop-spotify";
          migratedRootCount += 1;
          migratedAbsolutePathCount += 1;
        }
      }
      else if (root && !CACHE_ROOT_KEYS.has(rootKey) && !AUDIO_CACHE_ROOT_KEYS.has(rootKey)) {
        unsupportedRoots.push({ sourceUri, localRoot: root });
      }
    }

    if (!isAbsoluteMediaPath(local)) {
      const relative = safeRelativePath(local);
      if (relative) music.local = relative;
    }

    if (String(music.status || "").toLowerCase() !== "audio") return;
    const resolvedPath = resolveMusicPath(music, { mediaRoot, cacheRoot });
    if (!resolvedPath || !fileExists(resolvedPath)) {
      music.status = "metadata";
      music.missingLocalFile = true;
      degradedMissingCount += 1;
      return;
    }
    delete music.missingLocalFile;
    playableCount += 1;
  });

  return {
    library: next,
    report: {
      migratedRootCount,
      migratedAbsolutePathCount,
      playableCount,
      degradedMissingCount,
      unsupportedRoots
    }
  };
}

function readCanonicalLibrary(cacheRoot) {
  const candidates = [
    path.join(cacheRoot, "studify-cache.json"),
    path.join(cacheRoot, "studify-library.json")
  ];
  const selected = candidates.find((candidate) => fs.existsSync(candidate));
  if (!selected) {
    throw new Error(
      `Schema-v3 cache not found under ${cacheRoot}. Copy the Windows studify-download-cache directory to this profile before launching.`
    );
  }
  const library = readJson(selected);
  validateSchemaV3(library, selected);
  return { path: selected, library };
}

function writeMigratedLibrary(cachePath, original, migrated) {
  const before = JSON.stringify(original);
  const after = JSON.stringify(migrated);
  if (before === after) return { changed: false, backupPath: "" };
  const backupPath = `${cachePath}.pre-macos-${new Date().toISOString().replace(/[:.]/g, "-")}.bak`;
  fs.copyFileSync(cachePath, backupPath);
  writeAtomic(cachePath, `${JSON.stringify(migrated, null, 2)}\n`);
  return { changed: true, backupPath };
}

function buildRuntimeFixture(baseFixture, library, options) {
  const cacheRoot = path.resolve(options.cacheRoot);
  const mediaRoot = path.resolve(options.mediaRoot);
  const downloadAudioRoot = path.join(cacheRoot, "audio");
  return {
    ...baseFixture,
    enabled: false,
    runtimeMode: options.mode,
    forceOffline: false,
    probe: false,
    library,
    studifyRuntimeConfig: {
      schemaVersion: 3,
      platform: "macos",
      mode: options.mode,
      generatedAt: new Date().toISOString(),
      backendBaseUrl: "http://127.0.0.1:43879/studify",
      localMediaBaseUrl: "http://127.0.0.1:43879/media",
      downloadCacheBaseUrl: "http://127.0.0.1:43879/media-cache",
      windowsMediaBridgeBaseUrl: "",
      downloadHandleBaseUrl: "http://[::1]:8000",
      downloadCacheRoot: cacheRoot,
      downloadAudioRoot,
      localMediaRoot: mediaRoot,
      localFilesRoots: [mediaRoot, downloadAudioRoot],
      offlineCatalogSync: false,
      offlineCatalogIncludeLikedSongs: true,
      offlineCatalogSyncIntervalMs: 900000,
      capabilities: {
        nativeSpotifySurfaces: true,
        offlineSignal: true,
        nativeConnectivitySimulation: true,
        nativeLocalFilesPlayback: true,
        nativePlaylistRowEnhancement: true,
        studifyOfflineSurfaces: false,
        offlineShell: false,
        playbackCoordinator: false,
        downloadHandle: true,
        probe: false,
        disableOfflineHome: false,
        disableOfflinePlaylists: false,
        resetPlaylistCaptureCache: false
      }
    }
  };
}

function readHelperManifest(repoRoot) {
  const sourceRoot = path.join(repoRoot, "labs", "spotx-lab", "helpers", "js-helper");
  const manifestPath = path.join(sourceRoot, "studify", "helper-manifest.json");
  const manifest = readJson(manifestPath);
  if (!manifest || manifest.schemaVersion !== 1) throw new Error(`Unsupported helper manifest: ${manifestPath}`);
  const resolveEntries = (entries) => entries.map((entry) => path.resolve(sourceRoot, entry));
  return {
    sourceRoot,
    manifestPath,
    offlineFixtureModules: resolveEntries(manifest.offlineFixtureModules || []),
    studifyModules: resolveEntries(manifest.studifyModules || [])
  };
}

function readRequired(filePath) {
  if (!fs.existsSync(filePath)) throw new Error(`Required helper source is missing: ${filePath}`);
  return fs.readFileSync(filePath, "utf8");
}

export function buildHelper(repoRoot, fixture) {
  const helperRoot = path.join(repoRoot, "labs", "spotx-lab", "helpers", "js-helper");
  const templatePath = path.join(helperRoot, "offlineFixture.js");
  const macHitTargetPath = path.join(
    repoRoot,
    "scripts",
    "macos",
    "studify-macos-hit-target.js"
  );
  const macOnlineEndpointPath = path.join(
    repoRoot,
    "scripts",
    "macos",
    "studify-macos-online-endpoint.js"
  );
  const manifest = readHelperManifest(repoRoot);
  const fixtureJson = JSON.stringify(fixture);
  const template = readRequired(templatePath);
  const macHitTargetSource = readRequired(macHitTargetPath);
  const macOnlineEndpointSource =
    readRequired(macOnlineEndpointPath);
  const marker = "/* SPOTX_OFFLINE_FIXTURES_JSON */ {\"enabled\":false,\"tracks\":[]}";
  if (!template.includes(marker)) throw new Error(`Offline fixture marker changed: ${templatePath}`);
  const offlineSource = manifest.offlineFixtureModules.map(readRequired).join("\n");
  const studifySource = manifest.studifyModules.map(readRequired).join("\n");
  const fingerprintInput = [
    readRequired(templatePath),
    ...manifest.offlineFixtureModules.map(readRequired),
    ...manifest.studifyModules.map(readRequired),
    macHitTargetSource,
    macOnlineEndpointSource,
    fixtureJson,
    "macos-extension-v1"
  ].join("\n|\n");
  const fingerprint = crypto.createHash("sha256").update(fingerprintInput).digest("hex");
  const materializedTemplate = template.replace(marker, fixtureJson);
  const source = [
    `window.__studifyHelperFingerprint = '${fingerprint}';`,
    `window.__studifyEmbeddedFixture = ${fixtureJson};`,
    offlineSource,
    materializedTemplate,
    studifySource,
    macHitTargetSource,
    macOnlineEndpointSource
  ].join("\n");
  return { source, fingerprint, manifestPath: manifest.manifestPath };
}

export function buildMacRuntime(options) {
  const baseFixturePath = path.join(
    options.repoRoot,
    "labs",
    "spotx-lab",
    "fixtures",
    "offline-fixtures.default.json"
  );
  const baseFixture = readJson(baseFixturePath);
  const canonical = readCanonicalLibrary(options.cacheRoot);
  const migration = migrateLibraryForMac(canonical.library, {
    mediaRoot: options.mediaRoot,
    cacheRoot: options.cacheRoot
  });
  if (options.requirePlayable && migration.report.playableCount < 1) {
    throw new Error(
      `No playable copied media remains after macOS path validation. Copy the matching audio tree to ${options.mediaRoot} and rerun.`
    );
  }
  const cacheWrite = writeMigratedLibrary(canonical.path, canonical.library, migration.library);
  const fixture = buildRuntimeFixture(baseFixture, migration.library, options);
  const helper = buildHelper(options.repoRoot, fixture);
  writeAtomic(options.fixtureOutput, `${JSON.stringify(fixture, null, 2)}\n`);
  writeAtomic(options.output, helper.source);
  const report = {
    ok: true,
    platform: "macos",
    profile: options.profile,
    generatedAt: new Date().toISOString(),
    helperFingerprint: helper.fingerprint,
    helperPath: options.output,
    fixturePath: options.fixtureOutput,
    cachePath: canonical.path,
    cacheChanged: cacheWrite.changed,
    cacheBackupPath: cacheWrite.backupPath,
    mediaRoot: options.mediaRoot,
    cacheRoot: options.cacheRoot,
    playlistCount: Object.keys(migration.library.playlists).length,
    trackCount: Object.keys(migration.library.songs).length,
    ...migration.report
  };
  writeAtomic(options.reportOutput, `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const report = buildMacRuntime(options);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`[studify-macos-runtime] ${error && error.stack || error}\n`);
    process.exitCode = 1;
  });
}

export { parseArgs, resolveMusicPath, safeRelativePath, validateSchemaV3 };
