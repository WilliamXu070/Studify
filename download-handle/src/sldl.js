const fs = require("fs");
const crypto = require("crypto");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const {
  applyAudioFilesToCache,
  migrateToV3,
  trackIdFromUri,
  writeJsonAtomicSync
} = require("./studify-cache");
const {
  matchProbeToSong,
  probeMediaFile,
  walkAudioFiles: walkLegacyAudioFiles
} = require("./legacy-import");
const { normalizeToCanonicalFlac } = require("./flac-normalizer");
const { filterPlaylistCsvByTrackIds } = require("./csv");
const {
  artistMatchesPath,
  candidateTransferTimeoutMs,
  directSoulseekLink,
  durationToleranceSeconds,
  parseSldlJsonCandidates,
  rankSoulseekCandidates,
  tokenRecall,
  validateDownloadedCandidate
} = require("./soulseek-search");

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".opus", ".ogg", ".flac", ".wav", ".aac", ".webm"]);
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
const SOULSEEK_CREDENTIAL_PREFIX = "Studify/Soulseek";
const SLDL_CREDENTIAL_TEMP_PREFIX = "sldl-credentials-";
const SLDL_CREDENTIAL_OWNER_FILE = ".studify-owner.json";
const ACTIVE_SLDL_CREDENTIAL_DIRS = new Set();

function repoRootFromHere() {
  return path.resolve(__dirname, "..", "..");
}

function defaultToolsDir() {
  return path.join(repoRootFromHere(), "scripts", "tools");
}

function defaultCredentialHelperPath() {
  return path.join(repoRootFromHere(), "scripts", "lib", "StudifySoulseekCredential.ps1");
}

function ensureSldlDirs(cacheRoot, mediaRoot = "") {
  const dirs = {
    audio: path.resolve(mediaRoot || path.join(cacheRoot, "audio")),
    logs: path.join(cacheRoot, "logs"),
    tmp: path.join(cacheRoot, "tmp"),
    sldlHome: path.join(cacheRoot, "sldl-home")
  };
  for (const dir of Object.values(dirs)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dirs;
}

function buildCredentialHelperEnv(options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  delete env.STUDIFY_SOULSEEK_USER;
  delete env.STUDIFY_SOULSEEK_PASS;
  delete env.SOULSEEK_USER;
  delete env.SOULSEEK_PASS;
  return env;
}

function buildSldlEnv(options = {}) {
  const env = buildCredentialHelperEnv(options);
  const dirs = options.dirs || {};
  const toolsDir = path.resolve(options.toolsDir || env.STUDIFY_TOOLS_DIR || defaultToolsDir());
  const pathEntries = [];
  if (fs.existsSync(toolsDir)) pathEntries.push(toolsDir);
  if (pathEntries.length) {
    env.PATH = `${pathEntries.join(path.delimiter)}${path.delimiter}${env.PATH || ""}`;
  }
  if (dirs.sldlHome) {
    env.USERPROFILE = dirs.sldlHome;
    env.HOME = dirs.sldlHome;
  }
  return { env, toolsDir, downloadDir: "" };
}

function resolveSldlBin() {
  return path.join(defaultToolsDir(), "sldl.exe");
}

function soulseekError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function validateSoulseekCredentials(credentials, source = "Soulseek credential provider") {
  const username = String(credentials && credentials.username || "").trim();
  const password = String(credentials && credentials.password || "");
  if (!username || !password) {
    throw soulseekError(`${source} did not return a username and password.`, "soulseek_credentials_missing");
  }
  if (/[\r\n\0]/.test(username) || /[\r\n\0]/.test(password)) {
    throw soulseekError(`${source} returned a credential containing unsupported control characters.`, "soulseek_credentials_invalid");
  }
  return { username, password };
}

function soulseekCredentials() {
  throw soulseekError(
    "Soulseek credentials must be loaded from the managed per-profile credential store.",
    "soulseek_credentials_missing"
  );
}

function resolveSoulseekProfile({ profile = "", cacheRoot = "", env = process.env } = {}) {
  const explicit = String(profile || env.STUDIFY_PROFILE || "").trim();
  let resolved = explicit;
  if (!resolved && cacheRoot && path.basename(path.resolve(cacheRoot)).toLowerCase() === "studify-download-cache") {
    resolved = path.basename(path.dirname(path.resolve(cacheRoot)));
  }
  if (!resolved) resolved = "default";
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(resolved)) {
    throw soulseekError(
      "Studify profile names used for Soulseek credentials may contain only letters, numbers, dot, underscore, and hyphen.",
      "soulseek_profile_invalid"
    );
  }
  return resolved;
}

function soulseekCredentialTarget(profile = "default") {
  const resolved = resolveSoulseekProfile({ profile, env: {} });
  return `${SOULSEEK_CREDENTIAL_PREFIX}/${resolved}`;
}

function credentialRequestContext(options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  const profile = resolveSoulseekProfile({
    profile: options.profile,
    cacheRoot: options.cacheRoot,
    env
  });
  return {
    env,
    profile,
    target: soulseekCredentialTarget(profile),
    helperPath: path.resolve(options.helperPath || env.STUDIFY_SOULSEEK_CREDENTIAL_HELPER || defaultCredentialHelperPath())
  };
}

function runWindowsCredentialHelper(action, options = {}) {
  const context = credentialRequestContext(options);
  if (process.platform !== "win32" && !options.allowNonWindowsHelper) {
    return Promise.reject(soulseekError(
      "Windows Credential Manager is unavailable on this platform.",
      "soulseek_credential_store_unavailable"
    ));
  }
  if (!fs.existsSync(context.helperPath)) {
    return Promise.reject(soulseekError(
      `Studify Soulseek credential helper was not found: ${context.helperPath}`,
      "soulseek_credential_helper_missing"
    ));
  }
  const payload = {
    action,
    target: context.target
  };
  if (action === "write") {
    const credentials = validateSoulseekCredentials(options.credentials);
    payload.username = credentials.username;
    payload.password = credentials.password;
  }
  const powershellBin = String(
    options.powershellBin ||
    context.env.STUDIFY_POWERSHELL_BIN ||
    (process.platform === "win32" ? "powershell.exe" : "pwsh")
  );
  return new Promise((resolve, reject) => {
    const child = spawn(powershellBin, [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy", "Bypass",
      "-File", context.helperPath
    ], {
      env: context.env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(value);
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish(reject, soulseekError("Soulseek credential helper timed out.", "soulseek_credential_helper_timeout"));
    }, Number(options.timeoutMs || 15000));
    child.stdout.on("data", (chunk) => {
      if (stdout.length < 1024 * 1024) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      finish(reject, soulseekError(
        `Soulseek credential helper could not start: ${String(error.message || error)}`,
        "soulseek_credential_helper_failed"
      ));
    });
    child.on("close", (code) => {
      if (settled) return;
      if (code !== 0) {
        finish(reject, soulseekError(
          `Soulseek credential helper failed${stderr.trim() ? `: ${stderr.trim()}` : "."}`,
          "soulseek_credential_helper_failed"
        ));
        return;
      }
      try {
        const result = JSON.parse(stdout.trim() || "{}");
        if (result.ok !== true) {
          throw new Error("Credential helper returned an unsuccessful response.");
        }
        finish(resolve, { ...result, profile: context.profile, target: context.target });
      } catch (error) {
        finish(reject, soulseekError(
          `Soulseek credential helper returned invalid output: ${String(error.message || error)}`,
          "soulseek_credential_helper_invalid"
        ));
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload), "utf8");
  });
}

async function providerCall(provider, action, request) {
  if (!provider) return null;
  if (typeof provider === "function" && action === "read") {
    return provider(request);
  }
  if (typeof provider[action] !== "function") {
    throw soulseekError(
      `Injected Soulseek credential provider does not implement ${action}().`,
      "soulseek_credential_provider_invalid"
    );
  }
  return provider[action](request);
}

async function readSoulseekCredential(options = {}) {
  const context = credentialRequestContext(options);
  const injected = await providerCall(options.credentialProvider, "read", {
    profile: context.profile,
    target: context.target
  });
  const result = injected === null
    ? await runWindowsCredentialHelper("read", options)
    : injected;
  if (!result || result.found === false) {
    return { profile: context.profile, target: context.target, found: false };
  }
  return {
    profile: context.profile,
    target: context.target,
    found: true,
    ...validateSoulseekCredentials(result, "Soulseek credential store")
  };
}

async function writeSoulseekCredential(options = {}) {
  const context = credentialRequestContext(options);
  const credentials = validateSoulseekCredentials(options.credentials);
  const injected = await providerCall(options.credentialProvider, "write", {
    profile: context.profile,
    target: context.target,
    credentials
  });
  if (injected === null) {
    await runWindowsCredentialHelper("write", { ...options, credentials });
  } else if (!injected || (injected.ok === false) || (injected.stored === false)) {
    throw soulseekError("Injected Soulseek credential provider did not store the credential.", "soulseek_credential_write_failed");
  }
  return { profile: context.profile, target: context.target, stored: true };
}

async function deleteSoulseekCredential(options = {}) {
  const context = credentialRequestContext(options);
  const injected = await providerCall(options.credentialProvider, "delete", {
    profile: context.profile,
    target: context.target
  });
  const result = injected === null
    ? await runWindowsCredentialHelper("delete", options)
    : injected;
  return {
    profile: context.profile,
    target: context.target,
    deleted: Boolean(result && result.deleted)
  };
}

async function soulseekCredentialStatus(options = {}) {
  const context = credentialRequestContext(options);
  let result = await providerCall(options.credentialProvider, "status", {
    profile: context.profile,
    target: context.target
  });
  if (result === null) {
    result = await runWindowsCredentialHelper("status", options);
  }
  const found = Boolean(result && result.found);
  return {
    profile: context.profile,
    target: context.target,
    found,
    identityState: found ? "stored" : "missing",
    ready: found
  };
}

async function resolveSoulseekCredentials(options = {}) {
  if (options.credentials) {
    return validateSoulseekCredentials(options.credentials, "Explicit Soulseek credentials");
  }
  const env = { ...process.env, ...(options.env || {}) };
  const stored = await readSoulseekCredential({ ...options, env });
  if (!stored.found) {
    throw soulseekError(
      `Managed Soulseek identity is missing for profile ${stored.profile}.`,
      "soulseek_credentials_missing"
    );
  }
  return { username: stored.username, password: stored.password };
}

function redactSecrets(text, secrets = []) {
  let redacted = String(text || "");
  for (const secret of secrets.map(String).filter(Boolean).sort((left, right) => right.length - left.length)) {
    redacted = redacted.split(secret).join("<redacted>");
  }
  return redacted;
}

function currentWindowsUserSid(env = process.env) {
  const probe = spawnSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
    encoding: "utf8",
    env,
    windowsHide: true
  });
  const sid = String(probe.stdout || "").match(/\bS-\d+(?:-\d+)+\b/i);
  if (probe.status !== 0 || !sid) {
    throw soulseekError("Could not resolve the current Windows user SID for the temporary sldl config ACL.", "sldl_config_acl_failed");
  }
  return sid[0];
}

function restrictSldlCredentialDirectory(tempDir, options = {}) {
  fs.chmodSync(tempDir, 0o700);
  const platform = options.platform || process.platform;
  if (platform !== "win32") return;
  if (typeof options.aclRestrictor === "function") {
    options.aclRestrictor({ phase: "directory", tempDir, configPath: "" });
    return;
  }
  const env = { ...process.env, ...(options.env || {}) };
  const userSid = currentWindowsUserSid(env);
  const systemSid = "S-1-5-18";
  const result = spawnSync("icacls.exe", [
    tempDir,
    "/inheritance:r",
    "/grant:r", `*${userSid}:(OI)(CI)F`,
    "/grant:r", `*${systemSid}:(OI)(CI)F`
  ], { encoding: "utf8", env, windowsHide: true });
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || "").trim();
    throw soulseekError(
      `Could not restrict the temporary sldl credential directory ACL${detail ? `: ${detail}` : "."}`,
      "sldl_config_acl_failed"
    );
  }
}

function restrictSldlCredentialConfig(tempDir, configPath, options = {}) {
  fs.chmodSync(configPath, 0o600);
  const platform = options.platform || process.platform;
  if (platform !== "win32") return;
  if (typeof options.aclRestrictor === "function") {
    options.aclRestrictor({ phase: "config", tempDir, configPath });
    return;
  }
  const env = { ...process.env, ...(options.env || {}) };
  const userSid = currentWindowsUserSid(env);
  const systemSid = "S-1-5-18";
  const result = spawnSync("icacls.exe", [
    configPath,
    "/inheritance:r",
    "/grant:r", `*${userSid}:F`,
    "/grant:r", `*${systemSid}:F`
  ], { encoding: "utf8", env, windowsHide: true });
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || "").trim();
    throw soulseekError(
      `Could not restrict the temporary sldl credential config ACL${detail ? `: ${detail}` : "."}`,
      "sldl_config_acl_failed"
    );
  }
}

function removeSldlCredentialConfig(configState) {
  if (!configState || !configState.tempDir) return;
  const tempDir = path.resolve(configState.tempDir);
  const tmpRoot = path.resolve(configState.tmpRoot || "");
  if (
    !configState.tmpRoot ||
    path.dirname(tempDir) !== tmpRoot ||
    !path.basename(tempDir).startsWith(SLDL_CREDENTIAL_TEMP_PREFIX)
  ) {
    throw soulseekError("Refusing to remove an unexpected sldl credential config path.", "sldl_config_cleanup_refused");
  }
  ACTIVE_SLDL_CREDENTIAL_DIRS.delete(tempDir);
  if (fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function sweepStaleSldlCredentialConfigs(tmpRoot) {
  const root = path.resolve(tmpRoot);
  if (!fs.existsSync(root)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.name.startsWith(SLDL_CREDENTIAL_TEMP_PREFIX)) continue;
    const candidate = path.resolve(root, entry.name);
    if (path.dirname(candidate) !== root) continue;
    if (ACTIVE_SLDL_CREDENTIAL_DIRS.has(candidate)) continue;
    const stat = fs.lstatSync(candidate);
    if (stat.isSymbolicLink()) continue;
    if (!stat.isDirectory() && !stat.isFile()) continue;
    if (stat.isDirectory()) {
      try {
        const owner = JSON.parse(fs.readFileSync(path.join(candidate, SLDL_CREDENTIAL_OWNER_FILE), "utf8"));
        const ownerPid = Number(owner && owner.pid || 0);
        if (ownerPid > 0) {
          try {
            process.kill(ownerPid, 0);
            continue;
          } catch (error) {
            if (error && error.code === "EPERM") continue;
          }
        }
      } catch {}
    }
    fs.rmSync(candidate, { recursive: stat.isDirectory(), force: true });
    removed += 1;
  }
  return removed;
}

function createSldlCredentialConfig(tmpRoot, credentials, options = {}) {
  const validated = validateSoulseekCredentials(credentials);
  const root = path.resolve(tmpRoot);
  fs.mkdirSync(root, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(root, SLDL_CREDENTIAL_TEMP_PREFIX));
  const configPath = path.join(tempDir, "sldl.conf");
  try {
    fs.writeFileSync(
      path.join(tempDir, SLDL_CREDENTIAL_OWNER_FILE),
      `${JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() })}\n`,
      { encoding: "utf8", flag: "wx", mode: 0o600 }
    );
    restrictSldlCredentialDirectory(tempDir, options);
    fs.writeFileSync(
      configPath,
      `username = ${validated.username}\npassword = ${validated.password}\n`,
      { encoding: "utf8", flag: "wx", mode: 0o600 }
    );
    restrictSldlCredentialConfig(tempDir, configPath, options);
    ACTIVE_SLDL_CREDENTIAL_DIRS.add(path.resolve(tempDir));
    return { tmpRoot: root, tempDir, configPath };
  } catch (error) {
    try {
      removeSldlCredentialConfig({ tmpRoot: root, tempDir });
    } catch {}
    throw error;
  }
}

function runCapturedCommand(args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(args[0], args.slice(1), {
      cwd: options.cwd || repoRootFromHere(),
      env: options.env,
      windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const timeoutMs = Number(options.timeoutMs || 30000);
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      if (stdout.length < 1024 * 1024) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 1024 * 1024) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => finish({
      returncode: -1,
      timedOut,
      error: String(error.message || error),
      stdout: redactSecrets(stdout, options.redactions),
      stderr: redactSecrets(stderr, options.redactions)
    }));
    child.on("close", (code) => finish({
      returncode: code ?? -1,
      timedOut,
      error: "",
      stdout: redactSecrets(stdout, options.redactions),
      stderr: redactSecrets(stderr, options.redactions)
    }));
  });
}

async function probeSoulseekCredentials(options = {}) {
  const credentials = validateSoulseekCredentials(options.credentials, "Soulseek identity probe");
  if (!options.cacheRoot) {
    throw soulseekError("Soulseek identity probe requires cacheRoot.", "soulseek_probe_invalid");
  }
  const dirs = ensureSldlDirs(options.cacheRoot, options.mediaRoot);
  sweepStaleSldlCredentialConfigs(dirs.tmp);
  const { env } = buildSldlEnv({ dirs, env: options.env, toolsDir: options.toolsDir });
  const sldlBin = options.sldlBin || resolveSldlBin(env);
  const profile = resolveSoulseekProfile({ profile: options.profile, cacheRoot: options.cacheRoot, env });
  const target = soulseekCredentialTarget(profile);
  let configState = null;
  let probeOutputDir = "";
  try {
    configState = createSldlCredentialConfig(dirs.tmp, credentials, options.configOptions);
    probeOutputDir = fs.mkdtempSync(path.join(dirs.tmp, "sldl-probe-output-"));
    const probeInput = String(options.probeInput || `studify-identity-probe-${crypto.randomBytes(8).toString("hex")}`);
    const result = await runCapturedCommand([
      sldlBin,
      probeInput,
      "--input-type", "string",
      "--number", "1",
      "--path", probeOutputDir,
      "--config", configState.configPath,
      "--print", "results",
      "--search-timeout", String(Number(options.searchTimeoutMs || 4000)),
      "--no-progress"
    ], {
      env,
      timeoutMs: options.timeoutMs || 15000,
      redactions: [credentials.username, credentials.password]
    });
    const ok = result.returncode === 0 && !result.timedOut;
    return {
      ok,
      status: ok ? "verified" : "failed",
      profile,
      target,
      returncode: result.returncode,
      timedOut: result.timedOut,
      lastErrorCode: result.timedOut
        ? "soulseek_probe_timeout"
        : ok ? "" : "soulseek_probe_rejected"
    };
  } finally {
    try {
      removeSldlCredentialConfig(configState);
    } finally {
      if (probeOutputDir && fs.existsSync(probeOutputDir)) {
        fs.rmSync(probeOutputDir, { recursive: true, force: true });
      }
    }
  }
}

function generateManagedSoulseekCredentials() {
  const machine = os.hostname().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "device";
  return {
    username: `studify_${machine}_${crypto.randomBytes(4).toString("hex")}`,
    password: crypto.randomBytes(24).toString("base64url")
  };
}

async function ensureManagedSoulseekIdentity(options = {}) {
  const context = credentialRequestContext(options);
  const stored = await readSoulseekCredential(options);
  const probe = typeof options.probe === "function" ? options.probe : probeSoulseekCredentials;
  if (stored.found) {
    const result = await probe({
      ...options,
      profile: context.profile,
      credentials: { username: stored.username, password: stored.password }
    });
    return {
      ok: result.ok === true,
      profile: context.profile,
      target: context.target,
      toolState: "ready",
      identityState: result.ok === true ? "ready" : "rejected",
      ready: result.ok === true,
      created: false,
      lastErrorCode: result.ok === true ? "" : String(result.lastErrorCode || "soulseek_probe_rejected")
    };
  }

  const attempts = Math.max(1, Math.min(3, Number(options.attempts || 3)));
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const credentials = typeof options.generateCredentials === "function"
      ? validateSoulseekCredentials(options.generateCredentials({ attempt, profile: context.profile }))
      : generateManagedSoulseekCredentials();
    const result = await probe({ ...options, profile: context.profile, credentials });
    if (result.ok !== true) continue;
    await writeSoulseekCredential({ ...options, profile: context.profile, credentials });
    return {
      ok: true,
      profile: context.profile,
      target: context.target,
      toolState: "ready",
      identityState: "ready",
      ready: true,
      created: true,
      attempts: attempt,
      lastErrorCode: ""
    };
  }
  return {
    ok: false,
    profile: context.profile,
    target: context.target,
    toolState: "ready",
    identityState: "unsupported",
    ready: false,
    created: false,
    attempts,
    lastErrorCode: "managed_identity_unsupported"
  };
}

function walkAudioFiles(root) {
  const found = [];
  if (!fs.existsSync(root)) return found;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      found.push(...walkAudioFiles(fullPath));
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (AUDIO_EXTENSIONS.has(ext)) found.push(fullPath);
  }
  return found;
}

function relativeToRoot(root, filePath) {
  return path.relative(path.resolve(root), path.resolve(filePath)).replace(/\\/g, "/");
}

function scanAudioFiles(cacheRoot, options = {}) {
  const audioDir = path.resolve(options.mediaRoot || path.join(cacheRoot, "audio"));
  const localRoot = path.resolve(options.localRoot || (options.mediaRoot ? audioDir : cacheRoot));
  const found = {};
  const ambiguousTrackIds = new Set();
  for (const filePath of walkAudioFiles(audioDir)) {
    const normalized = filePath.replace(/\\/g, "/");
    if (/(?:^|\/)studify-test-[^/]*\.(?:wav|mp3|flac|m4a|ogg|opus|aac|webm)$/i.test(normalized)) continue;
    const match = normalized.match(/(?:spotify[^A-Za-z0-9]+track[^A-Za-z0-9]+)?([A-Za-z0-9]{22})(?=\.[A-Za-z0-9]+$|[^A-Za-z0-9])/i);
    if (!match) continue;
    const trackId = match[1];
    if (ambiguousTrackIds.has(trackId)) continue;
    if (Object.prototype.hasOwnProperty.call(found, trackId)) {
      delete found[trackId];
      ambiguousTrackIds.add(trackId);
      continue;
    }
    if (options.records === true) {
      const stat = fs.statSync(filePath);
      found[trackId] = {
        local: relativeToRoot(localRoot, filePath),
        localRoot,
        status: "audio",
        size: stat.size,
        mtime: stat.mtime.toISOString(),
        mtimeMs: Math.round(stat.mtimeMs),
        artworkIdentity: `spotify:track:${trackId}`,
        provenance: {
          source: String(options.source || "soulseek-download"),
          method: "canonical-track-id",
          importedAt: String(options.importedAt || new Date().toISOString()),
          downloader: String(options.downloader || "sldl")
        }
      };
    } else {
      found[trackId] = relativeToRoot(localRoot, filePath);
    }
  }
  return found;
}

function audioFileSignatures(mediaRoot) {
  const result = {};
  for (const filePath of walkLegacyAudioFiles(mediaRoot)) {
    const stat = fs.statSync(filePath);
    result[path.resolve(filePath).toLowerCase()] = `${stat.size}|${Math.round(stat.mtimeMs)}`;
  }
  return result;
}

function mediaMapping(filePath, mediaRoot, songUri, options = {}) {
  const stat = fs.statSync(filePath);
  const durationMs = Number.isFinite(Number(options.durationMs)) ? Number(options.durationMs) : null;
  return {
    local: relativeToRoot(mediaRoot, filePath),
    localRoot: path.resolve(mediaRoot),
    status: "audio",
    duration: durationMs === null ? null : durationMs / 1000,
    durationMs,
    size: stat.size,
    mtime: stat.mtime.toISOString(),
    mtimeMs: Math.round(stat.mtimeMs),
    artworkIdentity: songUri,
    provenance: {
      source: "soulseek-download",
      method: String(options.method || "canonical-track-id"),
      importedAt: String(options.importedAt || new Date().toISOString()),
      downloader: "sldl",
      ...(options.provenance && typeof options.provenance === "object"
        ? options.provenance
        : {})
    },
    error: ""
  };
}

function canonicalAudioCoreValidation(song, mediaProbe) {
  if (!song || !mediaProbe || mediaProbe.ok !== true) {
    return { ok: false, reason: "audio_probe_failed" };
  }
  const expectedSeconds = Number(song.lengthMs) / 1000;
  const actualSeconds = Number(mediaProbe.durationMs) / 1000;
  const tolerance = durationToleranceSeconds(expectedSeconds);
  if (!tolerance || !Number.isFinite(actualSeconds) || Math.abs(actualSeconds - expectedSeconds) > tolerance) {
    return { ok: false, reason: "downloaded_duration_mismatch" };
  }
  const tags = mediaProbe.tags || {};
  const taggedTitle = String(tags.title || "").trim();
  if (taggedTitle && tokenRecall(song.name, taggedTitle) < 0.7) {
    return { ok: false, reason: "downloaded_title_mismatch" };
  }
  return {
    ok: true,
    durationMs: Number(mediaProbe.durationMs)
  };
}

function canonicalAudioValidation(song, mediaProbe) {
  const core = canonicalAudioCoreValidation(song, mediaProbe);
  if (!core.ok) return core;
  const tags = mediaProbe.tags || {};
  const taggedArtists = [
    tags.artist,
    tags.album_artist,
    tags.albumartist,
    tags.composer,
    tags.performer
  ].filter(Boolean).join(" ");
  const expectedArtists = (Array.isArray(song.authors) ? song.authors : [])
    .map((artist) => String(artist || "").trim())
    .filter(Boolean);
  if (taggedArtists && expectedArtists.length &&
      !expectedArtists.every((artist) => artistMatchesPath(artist, taggedArtists))) {
    return { ok: false, reason: "downloaded_artist_mismatch" };
  }
  return core;
}

function qualifiedCandidateAudioValidation(song, mediaProbe) {
  const core = canonicalAudioCoreValidation(song, mediaProbe);
  if (!core.ok) return core;
  const tags = mediaProbe.tags || {};
  const expectedArtists = (Array.isArray(song.authors) ? song.authors : [])
    .map((artist) => String(artist || "").trim())
    .filter(Boolean);
  const primaryArtistTags = [tags.artist, tags.performer].filter(Boolean).join(" ");
  const albumArtistTags = [tags.album_artist, tags.albumartist].filter(Boolean).join(" ");
  const taggedPerformers = primaryArtistTags || albumArtistTags;
  if (taggedPerformers && expectedArtists.length &&
      !expectedArtists.some((artist) => artistMatchesPath(artist, taggedPerformers))) {
    return { ok: false, reason: "downloaded_artist_mismatch" };
  }
  const taggedComposer = String(tags.composer || "").trim();
  if (taggedComposer && expectedArtists.length &&
      !expectedArtists.some((artist) => artistMatchesPath(artist, taggedComposer))) {
    return { ok: false, reason: "downloaded_composer_mismatch" };
  }
  return core;
}

function quarantineRejectedAudio(filePath) {
  const resolved = path.resolve(filePath);
  const target = `${resolved}.${Date.now()}-${crypto.randomBytes(4).toString("hex")}.studify-rejected`;
  fs.renameSync(resolved, target);
  return target;
}

function mapFinalizedAudioFiles({ cache, mediaRoot, trackIds = [], beforeSignatures = {}, probe } = {}) {
  const importedAt = new Date().toISOString();
  const allowedUris = new Set(trackIds.map((id) => `spotify:track:${id}`));
  const mappings = scanAudioFiles("", {
    mediaRoot,
    localRoot: mediaRoot,
    records: true,
    source: "soulseek-download",
    importedAt,
    downloader: "sldl"
  });
  const probeFile = typeof probe === "function" ? probe : probeMediaFile;
  const rejectedCanonicalFiles = [];
  for (const [trackId, mapping] of Object.entries(mappings)) {
    const songUri = `spotify:track:${trackId}`;
    const song = cache.songs && cache.songs[songUri];
    const filePath = path.resolve(mediaRoot, mapping.local);
    const stat = fs.statSync(filePath);
    const signature = `${stat.size}|${Math.round(stat.mtimeMs)}`;
    const changed = beforeSignatures[filePath.toLowerCase()] !== signature;
    if (!song) continue;
    if (!changed) {
      const expectedDurationMs = Number(song.lengthMs);
      if (Number.isFinite(expectedDurationMs)) {
        mapping.durationMs = expectedDurationMs;
        mapping.duration = expectedDurationMs / 1000;
      }
      continue;
    }
    let validation;
    try {
      validation = canonicalAudioValidation(song, probeFile(filePath));
    } catch {
      validation = { ok: false, reason: "audio_probe_failed" };
    }
    if (!validation.ok) {
      delete mappings[trackId];
      rejectedCanonicalFiles.push({
        songUri,
        reason: validation.reason,
        quarantinedPath: quarantineRejectedAudio(filePath)
      });
      continue;
    }
    mapping.durationMs = validation.durationMs;
    mapping.duration = validation.durationMs / 1000;
    mapping.provenance.method = "canonical-track-id-validated";
  }

  const metadataMatches = new Map();
  for (const filePath of walkLegacyAudioFiles(mediaRoot)) {
    const resolved = path.resolve(filePath);
    const stat = fs.statSync(resolved);
    const key = resolved.toLowerCase();
    const signature = `${stat.size}|${Math.round(stat.mtimeMs)}`;
    if (beforeSignatures[key] === signature) continue;
    if (canonicalTrackIdFromPath(resolved)) continue;
    const mediaProbe = probeFile(resolved);
    const matched = matchProbeToSong(cache, resolved, mediaProbe);
    if (!matched.songUri || (allowedUris.size && !allowedUris.has(matched.songUri))) continue;
    if (!metadataMatches.has(matched.songUri)) metadataMatches.set(matched.songUri, []);
    metadataMatches.get(matched.songUri).push({ filePath: resolved, mediaProbe, method: matched.method });
  }
  const ambiguousSongUris = [];
  for (const [songUri, matches] of metadataMatches.entries()) {
    const trackId = trackIdFromUri(songUri);
    if (mappings[trackId]) continue;
    if (matches.length !== 1) {
      ambiguousSongUris.push(songUri);
      continue;
    }
    const match = matches[0];
    const song = cache.songs && cache.songs[songUri];
    mappings[trackId] = mediaMapping(match.filePath, mediaRoot, songUri, {
      durationMs: Number.isFinite(Number(match.mediaProbe.durationMs))
        ? Number(match.mediaProbe.durationMs)
        : song && song.lengthMs,
      method: match.method,
      importedAt
    });
  }
  return { mappings, ambiguousSongUris, rejectedCanonicalFiles };
}

async function normalizeStagedAudioFiles({
  cache,
  sourceRoot,
  mediaRoot,
  trackIds = [],
  probe = probeMediaFile,
  normalizer = normalizeToCanonicalFlac,
  ffmpegBin = "",
  converterRunner,
  timeoutMs,
  env = process.env,
  onProgress = null
} = {}) {
  const resolvedSourceRoot = path.resolve(sourceRoot || "");
  const resolvedMediaRoot = path.resolve(mediaRoot || "");
  const allowedUris = new Set(trackIds.map((id) => `spotify:track:${id}`));
  const candidates = new Map();
  const rejected = [];
  const failures = {};
  const mappings = {};
  const publishedPaths = [];
  if (!sourceRoot || !mediaRoot || !fs.existsSync(resolvedSourceRoot)) {
    return { mappings, ambiguousSongUris: [], rejected, failures, publishedPaths };
  }
  for (const filePath of walkLegacyAudioFiles(resolvedSourceRoot)) {
    const resolved = path.resolve(filePath);
    let mediaProbe;
    try {
      mediaProbe = probe(resolved);
    } catch {
      rejected.push({ reason: "audio_probe_failed" });
      continue;
    }
    let songUri = "";
    let method = "";
    const canonicalTrackId = canonicalTrackIdFromPath(resolved);
    if (canonicalTrackId) {
      const candidateUri = `spotify:track:${canonicalTrackId}`;
      if (cache.songs && cache.songs[candidateUri]) {
        songUri = candidateUri;
        method = "canonical-track-id-validated";
      }
    } else {
      const matched = matchProbeToSong(cache, resolved, mediaProbe);
      songUri = matched.songUri;
      method = matched.method;
    }
    if (!songUri || (allowedUris.size && !allowedUris.has(songUri))) continue;
    const song = cache.songs && cache.songs[songUri];
    const validation = canonicalAudioValidation(song, mediaProbe);
    if (!validation.ok) {
      rejected.push({ songUri, reason: validation.reason });
      continue;
    }
    if (!candidates.has(songUri)) candidates.set(songUri, []);
    candidates.get(songUri).push({
      filePath: resolved,
      mediaProbe,
      method,
      durationMs: validation.durationMs
    });
  }

  const ambiguousSongUris = [];
  for (const [songUri, matches] of candidates.entries()) {
    if (matches.length !== 1) {
      ambiguousSongUris.push(songUri);
      continue;
    }
    const trackId = trackIdFromUri(songUri);
    const song = cache.songs && cache.songs[songUri];
    const match = matches[0];
    let normalized = null;
    try {
      if (typeof onProgress === "function") onProgress("converting");
      normalized = await normalizer({
        sourcePath: match.filePath,
        sourceRoot: resolvedSourceRoot,
        mediaRoot: resolvedMediaRoot,
        trackId,
        song,
        ffmpegBin,
        commandRunner: converterRunner,
        probe,
        validateProbe: (mediaProbe) => canonicalAudioValidation(song, mediaProbe),
        timeoutMs,
        env
      });
      mappings[trackId] = mediaMapping(normalized.destinationPath, resolvedMediaRoot, songUri, {
        durationMs: normalized.durationMs,
        method: match.method,
        provenance: {
          sourceFormat: normalized.sourceExtension,
          sourceCodec: normalized.sourceCodec,
          storedFormat: "flac",
          outputCodec: normalized.outputCodec,
          transcoded: normalized.transcoded === true,
          transcodedFromLossy: normalized.transcodedFromLossy === true,
          converter: normalized.transcoded ? "ffmpeg" : "validated-flac-copy",
          normalizedAt: new Date().toISOString(),
          sourceSha256: normalized.sourceSha256,
          outputSha256: normalized.outputSha256
        }
      });
      if (!normalized.reused) publishedPaths.push(normalized.destinationPath);
    } catch (error) {
      if (normalized && !normalized.reused && normalized.destinationPath) {
        try { fs.rmSync(normalized.destinationPath, { force: true }); } catch {}
      }
      failures[trackId] = String(error && error.code || "flac_conversion_failed");
    }
  }
  return { mappings, ambiguousSongUris, rejected, failures, publishedPaths };
}

function canonicalTrackIdFromPath(filePath) {
  const normalized = String(filePath || "").replace(/\\/g, "/");
  const match = normalized.match(/(?:spotify[^A-Za-z0-9]+track[^A-Za-z0-9]+)?([A-Za-z0-9]{22})(?=\.[A-Za-z0-9]+$|[^A-Za-z0-9])/i);
  return match ? match[1] : "";
}

function walkFiles(root) {
  const found = [];
  if (!fs.existsSync(root)) return found;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) found.push(...walkFiles(fullPath));
    else if (entry.isFile()) found.push(fullPath);
  }
  return found;
}

function scanArtworkFiles(cacheRoot) {
  const scan = (root) => {
    const found = {};
    for (const filePath of walkFiles(root)) {
      if (!IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) continue;
      const match = path.basename(filePath).match(/(?:^|[^A-Za-z0-9])([A-Za-z0-9]{22})(?=[^A-Za-z0-9]|\.)/i);
      if (!match) continue;
      found[match[1]] = relativeToRoot(cacheRoot, filePath);
    }
    return found;
  };
  return {
    playlists: scan(path.join(cacheRoot, "artwork", "playlists")),
    tracks: scan(path.join(cacheRoot, "artwork", "tracks"))
  };
}

function applyArtworkFilesToCache(cache, artworkByIdentity) {
  const next = migrateToV3(cache);
  const playlistArtwork = artworkByIdentity && artworkByIdentity.playlists || {};
  const trackArtwork = artworkByIdentity && artworkByIdentity.tracks || {};
  for (const playlist of Object.values(next.playlists || {})) {
    const playlistId = String(playlist && playlist.id || playlist && playlist.uri || "").split(":").pop();
    const local = playlistArtwork[playlistId];
    if (local) playlist.image = { ...(playlist.image || {}), local };
  }
  for (const [songUri, song] of Object.entries(next.songs || {})) {
    const local = trackArtwork[trackIdFromUri(songUri)];
    if (local) song.image = { ...(song.image || {}), local };
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

function playlistTrackIds(cache, playlistKey) {
  const playlist = cache && cache.playlists && cache.playlists[playlistKey] || {};
  return (Array.isArray(playlist.tracks) ? playlist.tracks : [])
    .map((track) => trackIdFromUri(track && track.uri))
    .filter((id) => /^[A-Za-z0-9]{22}$/.test(id));
}

function schemaAudioMappings(cache, cacheRoot) {
  const found = {};
  for (const [songUri, song] of Object.entries(cache && cache.songs || {})) {
    const trackId = trackIdFromUri(songUri);
    const music = song && song.music || {};
    if (!trackId || music.status !== "audio" || !music.local) continue;
    const localRoot = path.resolve(String(music.localRoot || cacheRoot));
    const filePath = path.isAbsolute(music.local) ? path.resolve(music.local) : path.resolve(localRoot, music.local);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) continue;
    found[trackId] = {
      ...music,
      local: path.isAbsolute(music.local) ? filePath.replace(/\\/g, "/") : String(music.local).replace(/\\/g, "/"),
      localRoot,
      status: "audio"
    };
  }
  return found;
}

function planSldl({
  cache,
  cacheRoot,
  mediaRoot = "",
  downloadRoot = "",
  playlistKey,
  csvPath,
  sldlBin = "sldl",
  configPath = ""
}) {
  if (!csvPath) throw new Error("planSldl requires csvPath.");
  const dirs = ensureSldlDirs(cacheRoot, mediaRoot);
  const scannedAudio = scanAudioFiles(cacheRoot, {
    mediaRoot: dirs.audio,
    localRoot: dirs.audio,
    records: true
  });
  for (const [trackId, mapping] of Object.entries(scannedAudio)) {
    const expectedDurationMs = Number(cache.songs && cache.songs[`spotify:track:${trackId}`] &&
      cache.songs[`spotify:track:${trackId}`].lengthMs);
    if (Number.isFinite(expectedDurationMs)) {
      mapping.durationMs = expectedDurationMs;
      mapping.duration = expectedDurationMs / 1000;
    }
  }
  const audioBefore = {
    ...scannedAudio,
    ...schemaAudioMappings(cache, cacheRoot)
  };
  const trackIds = playlistTrackIds(cache, playlistKey);
  const missingTrackIds = trackIds.filter((id) => !audioBefore[id]);
  const resolvedDownloadRoot = path.resolve(downloadRoot || dirs.audio);
  fs.mkdirSync(resolvedDownloadRoot, { recursive: true });
  const commands = [];
  let mode = "skipped";
  if (missingTrackIds.length > 0) {
    if (!configPath) {
      throw soulseekError("planSldl requires an sldl config path when tracks are missing.", "sldl_config_missing");
    }
    mode = "csv";
    commands.push({
      mode,
      args: [
        sldlBin,
        csvPath,
        "--input-type", "csv",
        "--artist-col", "Artist Name(s)",
        "--title-col", "Track Name",
        "--album-col", "Album Name",
        "--length-col", "Duration (s)",
        "--yt-id-col", "Track URI",
        "--time-format", "s",
        "--path", resolvedDownloadRoot,
        "--name-format", "{uri}",
        "--pref-format", "flac,mp3,m4a,opus,ogg,wav,aac",
        "--desperate",
        "--no-write-index",
        "--config", configPath,
        "--no-progress",
        "--skip-music-dir", dirs.audio
      ],
      requestedTrackIds: missingTrackIds
    });
  }
  return {
    mode,
    dirs,
    downloadRoot: resolvedDownloadRoot,
    trackIds,
    audioBefore,
    alreadyDownloadedTrackIds: trackIds.filter((id) => audioBefore[id]),
    missingTrackIds,
    commands
  };
}

function prepareSldlInputCsv({ csvPath, requestedTrackIds, allTrackIds, tmpDir }) {
  const requested = Array.isArray(requestedTrackIds) ? requestedTrackIds : [];
  const all = Array.isArray(allTrackIds) ? allTrackIds : [];
  if (!requested.length || requested.length === all.length) {
    return { csvPath, temporary: false };
  }
  fs.mkdirSync(tmpDir, { recursive: true });
  const filtered = filterPlaylistCsvByTrackIds(fs.readFileSync(csvPath, "utf8"), requested);
  const temporaryPath = path.join(
    tmpDir,
    `sldl-missing-${process.pid}-${crypto.randomBytes(8).toString("hex")}.csv`
  );
  fs.writeFileSync(temporaryPath, `\uFEFF${filtered}`, "utf8");
  return { csvPath: temporaryPath, temporary: true };
}

function timestampForFile() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function appendLine(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${text}\n`, "utf8");
}

function displayArgs(args) {
  return args.map((arg, index) => {
    const previous = index > 0 ? args[index - 1] : "";
    if (/^slsk:\/\//i.test(String(arg || ""))) return "<soulseek-result>";
    return previous === "--pass" ? "<redacted>" : arg;
  });
}

function runCommand(command, options = {}) {
  return new Promise((resolve) => {
    const startedAt = new Date().toISOString();
    const child = spawn(command.args[0], command.args.slice(1), {
      cwd: options.cwd || repoRootFromHere(),
      env: options.env,
      windowsHide: true
    });
    let timedOut = false;
    let settled = false;
    let stdout = "";
    let stderr = "";
    let stdoutTruncated = false;
    let stderrTruncated = false;
    const maxLogBytes = Math.max(1024, Number(options.maxLogBytes || 10 * 1024 * 1024));
    const capture = (current, chunk, markTruncated) => {
      if (Buffer.byteLength(current, "utf8") >= maxLogBytes) {
        markTruncated();
        return current;
      }
      const remaining = maxLogBytes - Buffer.byteLength(current, "utf8");
      const bytes = Buffer.from(chunk);
      if (bytes.length > remaining) markTruncated();
      return current + bytes.subarray(0, remaining).toString("utf8");
    };
    const flushCapturedOutput = () => {
      if (stdout) fs.appendFileSync(options.stdoutLog, redactSecrets(stdout, options.redactions), "utf8");
      if (stderr) fs.appendFileSync(options.stderrLog, redactSecrets(stderr, options.redactions), "utf8");
      if (stdoutTruncated) appendLine(options.stdoutLog, "\n<output truncated>");
      if (stderrTruncated) appendLine(options.stderrLog, "\n<output truncated>");
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      flushCapturedOutput();
      resolve(result);
    };
    const timeoutMs = Number(options.timeoutMs || 60 * 60 * 1000);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    appendLine(options.stdoutLog, `\n=== ${startedAt} START ${displayArgs(command.args).join(" ")} ===`);
    appendLine(options.stderrLog, `\n=== ${startedAt} START ${displayArgs(command.args).join(" ")} ===`);
    if (typeof options.onStarted === "function") {
      try { options.onStarted(); } catch {}
    }
    child.stdout.on("data", (chunk) => {
      stdout = capture(stdout, chunk, () => { stdoutTruncated = true; });
    });
    child.stderr.on("data", (chunk) => {
      stderr = capture(stderr, chunk, () => { stderrTruncated = true; });
    });
    child.on("error", (err) => {
      appendLine(options.stderrLog, `PROCESS_ERROR: ${String(err.message || err)}`);
      finish({ ...command, args: displayArgs(command.args), pid: child.pid || null, returncode: -1, timedOut, error: String(err.message || err) });
    });
    child.on("close", (code, signal) => {
      appendLine(options.stdoutLog, `=== END code=${code} signal=${signal || ""} timeout=${timedOut} ===`);
      appendLine(options.stderrLog, `=== END code=${code} signal=${signal || ""} timeout=${timedOut} ===`);
      finish({ ...command, args: displayArgs(command.args), pid: child.pid || null, returncode: code ?? -1, signal: signal || "", timedOut, error: "" });
    });
  });
}

function safeCommandResult(result, fallbackArgs, extra = {}) {
  const source = result && typeof result === "object" ? result : {};
  return {
    mode: String(extra.mode || source.mode || ""),
    args: displayArgs(Array.isArray(source.args) ? source.args : fallbackArgs),
    requestedTrackIds: Array.isArray(extra.requestedTrackIds) ? extra.requestedTrackIds : [],
    returncode: Number.isFinite(Number(source.returncode)) ? Number(source.returncode) : -1,
    timedOut: source.timedOut === true,
    error: String(source.error || ""),
    ...extra
  };
}

function soulseekSearchArgs({
  sldlBin,
  songTitle,
  configPath,
  outputPath,
  searchTimeoutMs = 15000,
  connectTimeoutMs = 20000
}) {
  const title = String(songTitle || "").trim();
  if (!title) {
    throw soulseekError("Validated Soulseek search requires a track title.", "candidate_search_title_missing");
  }
  return [
    sldlBin,
    `title=${title}`,
    "--input-type", "string",
    "--number", "1",
    "--path", outputPath,
    "--config", configPath,
    "--print", "json-all",
    "--search-timeout", String(Number(searchTimeoutMs || 15000)),
    "--connect-timeout", String(Number(connectTimeoutMs || 20000)),
    "--no-progress"
  ];
}

function soulseekSearchProcessTimeoutMs(searchTimeoutMs = 15000, connectTimeoutMs = 20000) {
  const searchMs = Math.max(1000, Number(searchTimeoutMs || 15000));
  const connectMs = Math.max(1000, Number(connectTimeoutMs || 20000));
  // sldl v2.6.0 retries a transient Soulseek login up to three times before
  // starting the bounded search. Include both retry delays and shutdown grace.
  return connectMs * 3 + searchMs + 10000;
}

function soulseekDirectArgs({
  sldlBin,
  candidate,
  configPath,
  outputPath,
  trackId,
  connectTimeoutMs = 20000,
  maxStaleTimeMs = 30000
}) {
  return [
    sldlBin,
    directSoulseekLink(candidate),
    "--path", outputPath,
    "--name-format", `spotify_track_${trackId}`,
    "--config", configPath,
    "--connect-timeout", String(Number(connectTimeoutMs || 20000)),
    "--max-stale-time", String(Number(maxStaleTimeMs || 30000)),
    "--no-write-index",
    "--no-progress"
  ];
}

async function downloadValidatedSoulseekFallback({
  cache,
  trackId,
  csvPath,
  mediaRoot,
  tmpRoot,
  sldlBin,
  configPath,
  env,
  stdoutLog,
  stderrLog,
  timeoutMs,
  credentials,
  commandRunner = runCommand,
  capturedCommandRunner = runCapturedCommand,
  converterRunner,
  normalizer = normalizeToCanonicalFlac,
  ffmpegBin = "",
  probe = probeMediaFile,
  onProgress = null,
  searchTimeoutMs = 15000,
  connectTimeoutMs = 20000,
  maxStaleTimeMs = 30000,
  maxCandidates = 3
} = {}) {
  const songUri = `spotify:track:${trackId}`;
  const song = cache && cache.songs && cache.songs[songUri];
  if (!song) {
    return { mapping: null, commandResults: [], reason: "song_metadata_missing" };
  }
  if (!csvPath || !fs.existsSync(csvPath)) {
    return { mapping: null, commandResults: [], reason: "candidate_search_input_missing" };
  }
  if (typeof onProgress === "function") onProgress("searching");
  const searchOutput = fs.mkdtempSync(path.join(tmpRoot, `sldl-search-${trackId}-`));
  try {
    const singleTrackCsv = filterPlaylistCsvByTrackIds(fs.readFileSync(csvPath, "utf8"), [trackId]);
    if (!singleTrackCsv.includes(trackId)) throw new Error("Track is absent from playlist CSV.");
  } catch {
    fs.rmSync(searchOutput, { recursive: true, force: true });
    return { mapping: null, commandResults: [], reason: "candidate_search_input_invalid" };
  }
  const searchArgs = soulseekSearchArgs({
    sldlBin,
    songTitle: song.name,
    configPath,
    outputPath: searchOutput,
    searchTimeoutMs,
    connectTimeoutMs
  });
  const redactions = credentials ? [credentials.username, credentials.password] : [];
  let searchResult;
  try {
    searchResult = await capturedCommandRunner(searchArgs, {
      env,
      timeoutMs: soulseekSearchProcessTimeoutMs(searchTimeoutMs, connectTimeoutMs),
      redactions
    });
  } finally {
    fs.rmSync(searchOutput, { recursive: true, force: true });
  }
  const rawCandidates = parseSldlJsonCandidates(searchResult && searchResult.stdout);
  const ranking = rankSoulseekCandidates(song, rawCandidates);
  appendLine(
    stdoutLog,
    `VALIDATED_SEARCH track=${trackId} timeoutMs=${Number(searchTimeoutMs || 15000)} ` +
      `connectTimeoutMs=${Number(connectTimeoutMs || 20000)} ` +
      `returncode=${Number(searchResult && searchResult.returncode)} timedOut=${Boolean(searchResult && searchResult.timedOut)} ` +
      `stdoutBytes=${Buffer.byteLength(String(searchResult && searchResult.stdout || ""), "utf8")} ` +
      `candidates=${ranking.candidateCount} qualified=${ranking.qualified.length}`
  );
  const commandResults = [safeCommandResult(searchResult, searchArgs, {
    mode: "candidate-search",
    requestedTrackIds: [trackId],
    candidateCount: ranking.candidateCount,
    qualifiedCount: ranking.qualified.length
  })];
  if (!searchResult || searchResult.returncode !== 0 || searchResult.timedOut || !ranking.qualified.length) {
    return {
      mapping: null,
      commandResults,
      reason: searchResult && searchResult.timedOut
        ? "candidate_search_timeout"
        : ranking.qualified.length ? "candidate_search_failed" : "no_validated_candidate"
    };
  }

  const candidates = ranking.qualified.slice(0, Math.max(1, Number(maxCandidates || 3)));
  let lastReason = "candidate_download_failed";
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const stageRoot = fs.mkdtempSync(path.join(tmpRoot, `sldl-stage-${trackId}-`));
    const directArgs = soulseekDirectArgs({
      sldlBin,
      candidate,
      configPath,
      outputPath: stageRoot,
      trackId,
      connectTimeoutMs,
      maxStaleTimeMs
    });
    const command = {
      mode: "candidate-direct",
      args: directArgs,
      requestedTrackIds: [trackId]
    };
    try {
      if (typeof onProgress === "function") onProgress("downloading");
      const directResult = await commandRunner(command, {
        env,
        stdoutLog,
        stderrLog,
        timeoutMs: Math.min(
          Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
            ? Number(timeoutMs)
            : Number.POSITIVE_INFINITY,
          candidateTransferTimeoutMs(candidate, { connectTimeoutMs, maxStaleTimeMs })
        ),
        redactions: [
          ...redactions,
          candidate.username,
          candidate.filename,
          directSoulseekLink(candidate)
        ]
      });
      commandResults.push(safeCommandResult(directResult, directArgs, {
        mode: "candidate-direct",
        requestedTrackIds: [trackId],
        candidateAttempt: index + 1
      }));
      if (!directResult || directResult.returncode !== 0 || directResult.timedOut) {
        lastReason = directResult && directResult.timedOut
          ? "candidate_download_timeout"
          : "candidate_download_failed";
        appendLine(stderrLog, `VALIDATED_DOWNLOAD track=${trackId} attempt=${index + 1} result=${lastReason}`);
        continue;
      }
      const stagedFiles = walkLegacyAudioFiles(stageRoot);
      if (stagedFiles.length !== 1) {
        lastReason = "candidate_file_count_mismatch";
        appendLine(stderrLog, `VALIDATED_DOWNLOAD track=${trackId} attempt=${index + 1} result=${lastReason}`);
        continue;
      }
      const stagedFile = path.resolve(stagedFiles[0]);
      const stat = fs.statSync(stagedFile);
      const mediaProbe = probe(stagedFile);
      const validation = validateDownloadedCandidate({
        song,
        candidate,
        filePath: stagedFile,
        stat,
        probe: mediaProbe
      });
      if (!validation.ok) {
        lastReason = validation.reason;
        appendLine(stderrLog, `VALIDATED_DOWNLOAD track=${trackId} attempt=${index + 1} result=${lastReason}`);
        continue;
      }
      let normalized;
      try {
        if (typeof onProgress === "function") onProgress("converting");
        normalized = await normalizer({
          sourcePath: stagedFile,
          sourceRoot: stageRoot,
          mediaRoot,
          trackId,
          song,
          ffmpegBin,
          commandRunner: converterRunner,
          probe,
          validateProbe: (outputProbe) => qualifiedCandidateAudioValidation(song, outputProbe),
          timeoutMs,
          env
        });
      } catch (error) {
        lastReason = String(error && error.code || "flac_conversion_failed");
        appendLine(stderrLog, `VALIDATED_DOWNLOAD track=${trackId} attempt=${index + 1} result=${lastReason}`);
        continue;
      }
      let mapping;
      try {
        mapping = mediaMapping(normalized.destinationPath, mediaRoot, songUri, {
          durationMs: normalized.durationMs,
          method: "validated-search-fallback",
          provenance: {
            sourceFormat: normalized.sourceExtension,
            sourceCodec: normalized.sourceCodec,
            storedFormat: "flac",
            outputCodec: normalized.outputCodec,
            transcoded: normalized.transcoded === true,
            transcodedFromLossy: normalized.transcodedFromLossy === true,
            converter: normalized.transcoded ? "ffmpeg" : "validated-flac-copy",
            normalizedAt: new Date().toISOString(),
            sourceSha256: normalized.sourceSha256,
            outputSha256: normalized.outputSha256
          }
        });
      } catch {
        if (!normalized.reused) {
          try { fs.rmSync(normalized.destinationPath, { force: true }); } catch {}
        }
        lastReason = "flac_mapping_failed";
        appendLine(stderrLog, `VALIDATED_DOWNLOAD track=${trackId} attempt=${index + 1} result=${lastReason}`);
        continue;
      }
      appendLine(stdoutLog, `VALIDATED_DOWNLOAD track=${trackId} attempt=${index + 1} result=normalized_flac`);
      return {
        mapping,
        publishedPath: normalized.reused ? "" : normalized.destinationPath,
        commandResults,
        reason: ""
      };
    } finally {
      fs.rmSync(stageRoot, { recursive: true, force: true });
    }
  }
  return { mapping: null, commandResults, reason: lastReason };
}

function localAssetState(cacheRoot, relativePath) {
  const relative = String(relativePath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!relative || /^[a-z]+:/i.test(relative)) return { relativePath: relative, exists: false };
  const root = path.resolve(cacheRoot);
  const absolutePath = path.resolve(root, relative);
  const insideRoot = absolutePath === root || absolutePath.startsWith(root + path.sep);
  return {
    relativePath: relative,
    exists: insideRoot && fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile()
  };
}

function playlistMediaRecords(cache, cacheRoot, playlistKey = "") {
  const normalized = migrateToV3(cache, { cacheRoot });
  const keys = playlistKey ? [playlistKey] : Object.keys(normalized.playlists || {});
  const records = [];
  for (const key of keys) {
    const playlist = normalized.playlists && normalized.playlists[key];
    if (!playlist) continue;
    const playlistImage = localAssetState(cacheRoot, playlist.image && playlist.image.local);
    for (const reference of Array.isArray(playlist.tracks) ? playlist.tracks : []) {
      const song = normalized.songs && normalized.songs[reference.uri];
      if (!song) continue;
      const audioRoot = String(song.music && song.music.localRoot || cacheRoot);
      const audio = localAssetState(audioRoot, song.music && song.music.local);
      const image = localAssetState(cacheRoot, song.image && song.image.local);
      records.push({
        playlistUri: String(playlist.uri || key),
        playlistName: String(playlist.name || ""),
        playlistPosition: Number(reference.position || records.length + 1),
        playlistImageLocal: playlistImage.relativePath,
        playlistImageExists: playlistImage.exists,
        sourceTrackUri: String(song.uri || reference.uri),
        sourceTrackId: trackIdFromUri(song.uri || reference.uri),
        title: String(song.name || ""),
        artists: Array.isArray(song.authors) ? song.authors.map(String) : [],
        album: String(song.album || ""),
        imageLocal: image.relativePath,
        imageRemote: String(song.image && song.image.remote || ""),
        imageExists: image.exists,
        musicLocal: audio.relativePath,
        musicLocalRoot: audioRoot,
        musicStatus: String(song.music && song.music.status || "metadata"),
        audioExists: audio.exists
      });
    }
  }
  return records;
}

function reconcileDownloadedMedia({ cachePath, cacheRoot, mediaRoot = "", playlistKey = "" } = {}) {
  if (!cachePath || !cacheRoot) {
    throw new Error("reconcileDownloadedMedia requires cachePath and cacheRoot.");
  }
  if (!fs.existsSync(cachePath)) {
    throw new Error(`Studify cache does not exist: ${cachePath}`);
  }
  const cache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const resolvedMediaRoot = path.resolve(mediaRoot || path.join(cacheRoot, "audio"));
  const mappingRoot = mediaRoot ? resolvedMediaRoot : path.resolve(cacheRoot);
  const audioByTrackId = scanAudioFiles(cacheRoot, {
    mediaRoot: resolvedMediaRoot,
    localRoot: mappingRoot,
    records: true,
    source: "explicit-reconciliation"
  });
  const artworkByIdentity = scanArtworkFiles(cacheRoot);
  const audioCache = applyAudioFilesToCache(cache, audioByTrackId, { clearMissingAudio: true, clearAllMissing: true });
  const updatedCache = applyArtworkFilesToCache(audioCache, artworkByIdentity);
  writeJsonAtomicSync(cachePath, updatedCache);
  const records = playlistMediaRecords(updatedCache, cacheRoot, playlistKey);
  return {
    ok: true,
    status: "reconciled",
    schemaVersion: 3,
    cachePath,
    cacheRoot,
    mediaRoot: resolvedMediaRoot,
    playlistKey,
    scannedAudioCount: Object.keys(audioByTrackId).length,
    scannedArtworkCount: Object.keys(artworkByIdentity.playlists).length + Object.keys(artworkByIdentity.tracks).length,
    mappedAudioCount: records.filter((record) => record.musicStatus === "audio" && record.audioExists).length,
    mappedArtworkCount: records.filter((record) => record.imageExists).length,
    records
  };
}

async function runSldlForCache({
  cachePath,
  cacheRoot,
  mediaRoot = "",
  playlistKey,
  csvPath,
  dryRun = false,
  timeoutMs,
  mockFilesDir,
  sldlBin: configuredSldlBin = "",
  credentials: configuredCredentials = null,
  credentialProvider = null,
  credentialHelperPath = "",
  powershellBin = "",
  profile = "",
  env: configuredEnv = {},
  configOptions = {},
  onProgress = null,
  commandRunner = runCommand,
  capturedCommandRunner = runCapturedCommand,
  converterRunner,
  normalizer = normalizeToCanonicalFlac,
  ffmpegBin = "",
  probe: configuredProbe = null,
  fallbackSearchTimeoutMs = 15000,
  fallbackConnectTimeoutMs = 20000,
  fallbackMaxCandidates = 3
} = {}) {
  if (!cachePath || !cacheRoot || !playlistKey || !csvPath) {
    throw new Error("runSldlForCache requires cachePath, cacheRoot, playlistKey, and csvPath.");
  }
  const cache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const dirs = ensureSldlDirs(cacheRoot, mediaRoot);
  const credentialEnv = buildCredentialHelperEnv({ env: configuredEnv });
  const { env, toolsDir, downloadDir } = buildSldlEnv({ dirs, env: configuredEnv });
  const sldlBin = configuredSldlBin || resolveSldlBin(env);
  const resolvedProfile = resolveSoulseekProfile({ profile, cacheRoot, env: credentialEnv });
  sweepStaleSldlCredentialConfigs(dirs.tmp);
  let configState = null;
  let inputCsvState = null;
  let strictInputCsvState = null;
  let baseStageRoot = null;
  let credentials = null;
  try {
    let plan = planSldl({
      cache,
      cacheRoot,
      mediaRoot: dirs.audio,
      playlistKey,
      csvPath,
      sldlBin,
      configPath: path.join(dirs.tmp, "pending-sldl.conf")
    });
    inputCsvState = prepareSldlInputCsv({
      csvPath,
      requestedTrackIds: plan.missingTrackIds,
      allTrackIds: plan.trackIds,
      tmpDir: dirs.tmp
    });
    if (plan.commands.length > 0) {
      credentials = await resolveSoulseekCredentials({
        credentials: configuredCredentials,
        credentialProvider,
        helperPath: credentialHelperPath,
        powershellBin,
        profile: resolvedProfile,
        cacheRoot,
        env: credentialEnv
      });
      configState = createSldlCredentialConfig(dirs.tmp, credentials, { ...configOptions, env: credentialEnv });
      baseStageRoot = fs.mkdtempSync(path.join(dirs.tmp, "sldl-base-"));
      plan = planSldl({
        cache,
        cacheRoot,
        mediaRoot: dirs.audio,
        downloadRoot: baseStageRoot,
        playlistKey,
        csvPath: inputCsvState.csvPath,
        sldlBin,
        configPath: configState.configPath
      });
      const strictTrackIds = plan.missingTrackIds.filter((trackId) => {
        const song = cache.songs && cache.songs[`spotify:track:${trackId}`];
        const artists = Array.isArray(song && song.authors)
          ? Array.from(new Set(song.authors.map((artist) => String(artist || "").trim()).filter(Boolean)))
          : [];
        return artists.length <= 1;
      });
      if (strictTrackIds.length !== plan.missingTrackIds.length) {
        if (!strictTrackIds.length) {
          plan = { ...plan, mode: "validated-search", commands: [] };
        } else {
          strictInputCsvState = prepareSldlInputCsv({
            csvPath: inputCsvState.csvPath,
            requestedTrackIds: strictTrackIds,
            allTrackIds: plan.missingTrackIds,
            tmpDir: dirs.tmp
          });
          plan = {
            ...plan,
            mode: "csv+validated-search",
            commands: plan.commands.map((command) => ({
              ...command,
              args: command.args.map((arg, index) => index === 1 ? strictInputCsvState.csvPath : arg),
              requestedTrackIds: strictTrackIds
            }))
          };
        }
      }
    }
    if (mockFilesDir) {
      for (const command of plan.commands) {
        command.args.push("--mock-files-dir", mockFilesDir, "--mock-files-no-read-tags");
      }
    }
    const stamp = timestampForFile();
    const stdoutLog = path.join(dirs.logs, `sldl-${stamp}.stdout.log`);
    const stderrLog = path.join(dirs.logs, `sldl-${stamp}.stderr.log`);
    const commandResults = [];
    let baseCommandResultCount = 0;
    if (dryRun) {
      for (const command of plan.commands) {
        commandResults.push({ ...command, args: displayArgs(command.args), returncode: 0, dryRun: true, pid: null });
      }
    } else {
      for (const command of plan.commands) {
        if (typeof onProgress === "function") onProgress("searching");
        commandResults.push(await commandRunner(command, {
          env,
          stdoutLog,
          stderrLog,
          timeoutMs,
          redactions: credentials ? [credentials.username, credentials.password] : [],
          onStarted: () => {
            if (typeof onProgress === "function") onProgress("downloading");
          }
        }));
        const last = commandResults[commandResults.length - 1];
        if (last.returncode !== 0) break;
      }
    }
    baseCommandResultCount = commandResults.length;
    const baseFailed = commandResults
      .slice(0, baseCommandResultCount)
      .some((result) => result.returncode !== 0 || result.timedOut);
    const finalized = !dryRun && !baseFailed && baseStageRoot
      ? await normalizeStagedAudioFiles({
        cache,
        sourceRoot: baseStageRoot,
        mediaRoot: dirs.audio,
        trackIds: plan.trackIds,
        probe: configuredProbe || probeMediaFile,
        normalizer,
        ffmpegBin,
        converterRunner,
        timeoutMs,
        env,
        onProgress
      })
      : { mappings: {}, ambiguousSongUris: [], rejected: [], failures: {}, publishedPaths: [] };
    const audioAfterBase = {
      ...plan.audioBefore,
      ...finalized.mappings
    };
    const validatedFallbackMappings = {};
    const validatedFallbackPublishedPaths = [];
    const fallbackReasons = { ...finalized.failures };
    if (!dryRun && !baseFailed && configState) {
      const unresolvedTrackIds = plan.missingTrackIds.filter((trackId) => !audioAfterBase[trackId]);
      for (const trackId of unresolvedTrackIds) {
        const fallback = await downloadValidatedSoulseekFallback({
          cache,
          trackId,
          csvPath: inputCsvState.csvPath,
          mediaRoot: dirs.audio,
          tmpRoot: dirs.tmp,
          sldlBin,
          configPath: configState.configPath,
          env,
          stdoutLog,
          stderrLog,
          timeoutMs,
          credentials,
          commandRunner,
          capturedCommandRunner,
          converterRunner,
          normalizer,
          ffmpegBin,
          probe: configuredProbe || probeMediaFile,
          onProgress,
          searchTimeoutMs: fallbackSearchTimeoutMs,
          connectTimeoutMs: fallbackConnectTimeoutMs,
          maxCandidates: fallbackMaxCandidates
        });
        commandResults.push(...fallback.commandResults);
        if (fallback.mapping) {
          validatedFallbackMappings[trackId] = fallback.mapping;
          if (fallback.publishedPath) validatedFallbackPublishedPaths.push(fallback.publishedPath);
          delete fallbackReasons[trackId];
        } else {
          fallbackReasons[trackId] = fallbackReasons[trackId] || fallback.reason;
        }
      }
    }
    if (typeof onProgress === "function") onProgress("mapping");
    const audioAfter = {
      ...audioAfterBase,
      ...validatedFallbackMappings
    };
    const audioCache = applyAudioFilesToCache(cache, audioAfter);
    const updatedCache = applyArtworkFilesToCache(audioCache, scanArtworkFiles(cacheRoot));
    try {
      writeJsonAtomicSync(cachePath, updatedCache);
    } catch (error) {
      for (const publishedPath of [
        ...finalized.publishedPaths,
        ...validatedFallbackPublishedPaths
      ]) {
        try { fs.rmSync(publishedPath, { force: true }); } catch {}
      }
      throw error;
    }
    const audioTrackIds = plan.trackIds.filter((id) => audioAfter[id]);
    const missingAfterDownload = plan.trackIds.filter((id) => !audioAfter[id]);
    const failed = baseFailed;
    const firstFailureCode = missingAfterDownload
      .map((trackId) => fallbackReasons[trackId])
      .find(Boolean);
    return {
      ok: !failed && missingAfterDownload.length === 0,
      lastErrorCode: failed
        ? "sldl_download_failed"
        : String(firstFailureCode || (missingAfterDownload.length ? "audio_incomplete" : "")),
      mode: plan.mode,
      trackCount: plan.trackIds.length,
      alreadyDownloadedCount: plan.alreadyDownloadedTrackIds.length,
      requestedDownloadCount: plan.missingTrackIds.length,
      audioCount: audioTrackIds.length,
      missingAfterDownload,
      ambiguousAfterDownload: finalized.ambiguousSongUris,
      rejectedCanonicalCount: finalized.rejected.length,
      fallbackReasons,
      commands: plan.commands.map((command) => displayArgs(command.args)),
      commandResults,
      stdoutLog,
      stderrLog,
      toolsDir,
      downloadDir,
      mediaRoot: dirs.audio,
      sldlBin,
      profile: resolvedProfile,
      credentialTarget: soulseekCredentialTarget(resolvedProfile),
      cachePath,
      csvPath
    };
  } finally {
    removeSldlCredentialConfig(configState);
    if (inputCsvState && inputCsvState.temporary) {
      try { fs.rmSync(inputCsvState.csvPath, { force: true }); } catch (_) {}
    }
    if (strictInputCsvState && strictInputCsvState.temporary) {
      try { fs.rmSync(strictInputCsvState.csvPath, { force: true }); } catch (_) {}
    }
    if (baseStageRoot) {
      try { fs.rmSync(baseStageRoot, { recursive: true, force: true }); } catch (_) {}
    }
  }
}

module.exports = {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  applyArtworkFilesToCache,
  audioFileSignatures,
  applyAudioFilesToCache,
  buildCredentialHelperEnv,
  buildSldlEnv,
  canonicalAudioValidation,
  qualifiedCandidateAudioValidation,
  createSldlCredentialConfig,
  deleteSoulseekCredential,
  displayArgs,
  downloadValidatedSoulseekFallback,
  ensureSldlDirs,
  ensureManagedSoulseekIdentity,
  generateManagedSoulseekCredentials,
  mapFinalizedAudioFiles,
  normalizeStagedAudioFiles,
  planSldl,
  prepareSldlInputCsv,
  playlistMediaRecords,
  probeSoulseekCredentials,
  readSoulseekCredential,
  reconcileDownloadedMedia,
  removeSldlCredentialConfig,
  resolveSoulseekCredentials,
  resolveSoulseekProfile,
  playlistTrackIds,
  runSldlForCache,
  scanAudioFiles,
  scanArtworkFiles,
  schemaAudioMappings,
  soulseekCredentialStatus,
  soulseekCredentials,
  soulseekCredentialTarget,
  sweepStaleSldlCredentialConfigs,
  writeSoulseekCredential
};
