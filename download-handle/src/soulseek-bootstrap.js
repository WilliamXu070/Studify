const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const sldl = require("./sldl");

const MODES = new Set(["prepared", "managed"]);

function isoNow() {
  return new Date().toISOString();
}

function normalizeMode(value) {
  const mode = String(value || "prepared").trim().toLowerCase();
  if (!MODES.has(mode)) {
    const error = new Error("Soulseek bootstrap mode must be prepared or managed.");
    error.code = "soulseek_bootstrap_mode_invalid";
    throw error;
  }
  return mode;
}

function publicStatus(state) {
  return {
    ok: state.status !== "failed",
    status: state.status,
    mode: state.mode,
    toolState: state.toolState,
    converterState: state.converterState,
    identityState: state.identityState,
    ready: state.ready === true,
    lastErrorCode: state.lastErrorCode || "",
    startedAt: state.startedAt || "",
    updatedAt: state.updatedAt || "",
    verifiedAt: state.verifiedAt || ""
  };
}

function runCaptured(executable, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish({ code: -1, timedOut: true, stdout, stderr });
    }, Number(options.timeoutMs || 15000));
    child.stdout.on("data", (chunk) => {
      if (stdout.length < 64 * 1024) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString("utf8");
    });
    child.on("error", () => finish({ code: -1, timedOut: false, stdout, stderr }));
    child.on("close", (code) => finish({ code: code ?? -1, timedOut: false, stdout, stderr }));
  });
}

function readPinnedSldlManifest(manifestPath) {
  const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const manifest = parsed && parsed.tools && parsed.tools.sldl;
  if (
    !manifest ||
    !/^[A-Fa-f0-9]{64}$/.test(String(manifest.binarySha256 || "")) ||
    !String(manifest.versionNeedle || "") ||
    !String(manifest.binaryName || "")
  ) {
    const error = new Error("Studify sldl manifest is invalid.");
    error.code = "sldl_manifest_invalid";
    throw error;
  }
  return manifest;
}

function readPinnedFfmpegManifest(manifestPath) {
  const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const manifest = parsed && parsed.tools && parsed.tools.ffmpeg;
  if (
    !manifest ||
    !/^[A-Fa-f0-9]{64}$/.test(String(manifest.binarySha256 || "")) ||
    !/^[A-Fa-f0-9]{64}$/.test(String(manifest.probeBinarySha256 || "")) ||
    !String(manifest.binaryName || "") ||
    !String(manifest.probeBinaryName || "") ||
    !String(manifest.versionNeedle || "") ||
    !String(manifest.probeVersionNeedle || "") ||
    String(manifest.requiredEncoder || "") !== "flac" ||
    String(manifest.requiredMuxer || "") !== "flac"
  ) {
    const error = new Error("Studify FFmpeg manifest is invalid.");
    error.code = "flac_converter_manifest_invalid";
    throw error;
  }
  return manifest;
}

async function verifyPinnedTool({ sldlBin, manifestPath, cwd, env }) {
  if (!fs.existsSync(sldlBin) || !fs.statSync(sldlBin).isFile()) {
    return { ok: false, toolState: "missing", lastErrorCode: "sldl_missing" };
  }
  let manifest;
  try {
    manifest = readPinnedSldlManifest(manifestPath);
  } catch (error) {
    return {
      ok: false,
      toolState: "failed",
      lastErrorCode: String(error.code || "sldl_manifest_invalid")
    };
  }
  const digest = crypto.createHash("sha256").update(fs.readFileSync(sldlBin)).digest("hex");
  if (digest.toLowerCase() !== String(manifest.binarySha256).toLowerCase()) {
    return { ok: false, toolState: "failed", lastErrorCode: "sldl_hash_mismatch" };
  }
  const args = Array.isArray(manifest.versionArgs) && manifest.versionArgs.length
    ? manifest.versionArgs.map(String)
    : ["--version"];
  const probe = await runCaptured(sldlBin, args, { cwd, env, timeoutMs: 15000 });
  const output = `${probe.stdout}\n${probe.stderr}`;
  if (probe.code !== 0 || probe.timedOut || !output.includes(String(manifest.versionNeedle))) {
    return { ok: false, toolState: "failed", lastErrorCode: "sldl_version_mismatch" };
  }
  return { ok: true, toolState: "ready", lastErrorCode: "" };
}

async function verifyPinnedFfmpegSuite({
  ffmpegBin,
  ffprobeBin,
  manifestPath,
  cwd,
  env,
  runner = runCaptured
}) {
  if (
    !fs.existsSync(ffmpegBin) ||
    !fs.statSync(ffmpegBin).isFile() ||
    !fs.existsSync(ffprobeBin) ||
    !fs.statSync(ffprobeBin).isFile()
  ) {
    return {
      ok: false,
      converterState: "missing",
      lastErrorCode: "flac_converter_missing"
    };
  }
  let manifest;
  try {
    manifest = readPinnedFfmpegManifest(manifestPath);
  } catch (error) {
    return {
      ok: false,
      converterState: "failed",
      lastErrorCode: String(error.code || "flac_converter_manifest_invalid")
    };
  }
  const ffmpegDigest = crypto.createHash("sha256").update(fs.readFileSync(ffmpegBin)).digest("hex");
  const ffprobeDigest = crypto.createHash("sha256").update(fs.readFileSync(ffprobeBin)).digest("hex");
  if (
    ffmpegDigest.toLowerCase() !== String(manifest.binarySha256).toLowerCase() ||
    ffprobeDigest.toLowerCase() !== String(manifest.probeBinarySha256).toLowerCase()
  ) {
    return {
      ok: false,
      converterState: "failed",
      lastErrorCode: "flac_converter_hash_mismatch"
    };
  }
  const versionArgs = Array.isArray(manifest.versionArgs) && manifest.versionArgs.length
    ? manifest.versionArgs.map(String)
    : ["-version"];
  const [ffmpegVersion, ffprobeVersion, encoders, muxers] = await Promise.all([
    runner(ffmpegBin, versionArgs, { cwd, env, timeoutMs: 15000 }),
    runner(ffprobeBin, versionArgs, { cwd, env, timeoutMs: 15000 }),
    runner(ffmpegBin, ["-hide_banner", "-encoders"], { cwd, env, timeoutMs: 15000 }),
    runner(ffmpegBin, ["-hide_banner", "-muxers"], { cwd, env, timeoutMs: 15000 })
  ]);
  if (
    ffmpegVersion.code !== 0 ||
    ffprobeVersion.code !== 0 ||
    ffmpegVersion.timedOut ||
    ffprobeVersion.timedOut ||
    !`${ffmpegVersion.stdout}\n${ffmpegVersion.stderr}`.includes(String(manifest.versionNeedle)) ||
    !`${ffprobeVersion.stdout}\n${ffprobeVersion.stderr}`.includes(String(manifest.probeVersionNeedle))
  ) {
    return {
      ok: false,
      converterState: "failed",
      lastErrorCode: "flac_converter_version_mismatch"
    };
  }
  if (
    encoders.code !== 0 ||
    muxers.code !== 0 ||
    encoders.timedOut ||
    muxers.timedOut ||
    !/\bflac\b/i.test(`${encoders.stdout}\n${encoders.stderr}`) ||
    !/\bflac\b/i.test(`${muxers.stdout}\n${muxers.stderr}`)
  ) {
    return {
      ok: false,
      converterState: "failed",
      lastErrorCode: "flac_converter_capability_missing"
    };
  }
  return { ok: true, converterState: "ready", lastErrorCode: "" };
}

function runInstaller({ powershellBin, installerPath, cwd, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(powershellBin, [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy", "Bypass",
      "-File", installerPath,
      "-SkipDeno",
      "-Quiet"
    ], {
      cwd,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout.resume();
    child.stderr.resume();
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const error = new Error(`Studify tool installer exited with code ${code}.`);
      error.code = "sldl_install_failed";
      reject(error);
    });
  });
}

function createSoulseekBootstrap(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || path.join(__dirname, "..", ".."));
  const cacheRoot = path.resolve(options.cacheRoot || path.join(
    repoRoot,
    "labs",
    "spotx-lab",
    "state",
    "default",
    "studify-download-cache"
  ));
  const env = options.env || process.env;
  const mode = normalizeMode(options.mode || env.STUDIFY_SOULSEEK_BOOTSTRAP_MODE || "prepared");
  const profile = sldl.resolveSoulseekProfile({ profile: options.profile, cacheRoot, env });
  const installerPath = path.resolve(
    options.installerPath || path.join(repoRoot, "scripts", "Install-StudifyTools.ps1")
  );
  const manifestPath = path.resolve(
    options.manifestPath || path.join(repoRoot, "scripts", "tools", "manifest.json")
  );
  // sldlBin is dependency injection for tests. Production never reads an environment override.
  const sldlBin = path.resolve(
    options.sldlBin || path.join(repoRoot, "scripts", "tools", "sldl.exe")
  );
  const ffmpegBin = path.resolve(
    options.ffmpegBin || path.join(repoRoot, "scripts", "tools", "ffmpeg.exe")
  );
  const ffprobeBin = path.resolve(
    options.ffprobeBin || path.join(repoRoot, "scripts", "tools", "ffprobe.exe")
  );
  const platform = options.platform || process.platform;
  const sldlDirs = sldl.ensureSldlDirs(cacheRoot, options.mediaRoot);
  sldl.sweepStaleSldlCredentialConfigs(sldlDirs.tmp);
  const installer = options.installTool || (() => runInstaller({
    powershellBin: options.powershellBin || "powershell.exe",
    installerPath,
    cwd: repoRoot,
    env
  }));
  const verifier = options.verifyTool || (() => verifyPinnedTool({
    sldlBin,
    manifestPath,
    cwd: repoRoot,
    env
  }));
  const converterVerifier = options.verifyConverter || (
    options.verifyTool
      ? async () => ({ ok: true, converterState: "ready", lastErrorCode: "" })
      : () => verifyPinnedFfmpegSuite({
        ffmpegBin,
        ffprobeBin,
        manifestPath,
        cwd: repoRoot,
        env
      })
  );
  const credentialStatus = options.credentialStatus || sldl.soulseekCredentialStatus;
  const ensureIdentity = options.ensureIdentity || sldl.ensureManagedSoulseekIdentity;
  let inFlight = null;
  let state = {
    status: "idle",
    mode,
    toolState: fs.existsSync(sldlBin) ? "unverified" : "missing",
    converterState: fs.existsSync(ffmpegBin) && fs.existsSync(ffprobeBin) ? "unverified" : "missing",
    identityState: "missing",
    ready: false,
    lastErrorCode: "",
    startedAt: "",
    updatedAt: isoNow(),
    verifiedAt: ""
  };

  function update(patch, onProgress) {
    state = { ...state, ...patch, updatedAt: isoNow() };
    const current = publicStatus(state);
    if (typeof onProgress === "function") onProgress(current);
    return current;
  }

  function identityOptions() {
    return {
      cacheRoot,
      profile,
      sldlBin,
      env,
      credentialProvider: options.credentialProvider,
      helperPath: options.helperPath,
      powershellBin: options.powershellBin,
      configOptions: options.configOptions,
      probe: options.probe,
      generateCredentials: options.generateCredentials
    };
  }

  async function checkPrepared(onProgress) {
    if (platform !== "win32") {
      return update({
        status: "failed",
        toolState: "failed",
        identityState: "failed",
        ready: false,
        lastErrorCode: "managed_identity_windows_only"
      }, onProgress);
    }
    const [tool, converter] = await Promise.all([verifier(), converterVerifier()]);
    if (!tool.ok || !converter.ok) {
      return update({
        status: "failed",
        toolState: tool.toolState || "failed",
        converterState: converter.converterState || "failed",
        identityState: "missing",
        ready: false,
        lastErrorCode: mode === "prepared"
          ? "download_environment_not_prepared"
          : String(
            !tool.ok
              ? tool.lastErrorCode || "sldl_verification_failed"
              : converter.lastErrorCode || "flac_converter_verification_failed"
          )
      }, onProgress);
    }
    update({
      status: "checking_identity",
      toolState: "ready",
      converterState: "ready"
    }, onProgress);
    try {
      const identity = await credentialStatus(identityOptions());
      if (!identity || identity.found !== true) {
        return update({
          status: "failed",
          toolState: "ready",
          converterState: "ready",
          identityState: "missing",
          ready: false,
          lastErrorCode: mode === "prepared"
            ? "download_environment_not_prepared"
            : "soulseek_credentials_missing"
        }, onProgress);
      }
      return update({
        status: "ready",
        toolState: "ready",
        converterState: "ready",
        identityState: "ready",
        ready: true,
        lastErrorCode: "",
        verifiedAt: isoNow()
      }, onProgress);
    } catch (error) {
      return update({
        status: "failed",
        toolState: "ready",
        converterState: "ready",
        identityState: "failed",
        ready: false,
        lastErrorCode: String(error && error.code || "soulseek_credential_status_failed")
      }, onProgress);
    }
  }

  async function performBootstrap(onProgress) {
    const startedAt = isoNow();
    update({
      status: "preflight",
      toolState: "checking",
      converterState: "checking",
      identityState: "missing",
      ready: false,
      lastErrorCode: "",
      startedAt,
      verifiedAt: ""
    }, onProgress);
    if (mode === "prepared") return checkPrepared(onProgress);
    if (platform !== "win32") return checkPrepared(onProgress);
    try {
      let [tool, converter] = await Promise.all([verifier(), converterVerifier()]);
      if (!tool.ok || !converter.ok) {
        update({
          status: "installing_downloader",
          toolState: "installing",
          converterState: "installing",
          identityState: "missing"
        }, onProgress);
        await installer();
        [tool, converter] = await Promise.all([verifier(), converterVerifier()]);
      }
      if (!tool.ok || !converter.ok) {
        return update({
          status: "failed",
          toolState: tool.toolState || "failed",
          converterState: converter.converterState || "failed",
          identityState: "missing",
          ready: false,
          lastErrorCode: String(
            !tool.ok
              ? tool.lastErrorCode || "sldl_verification_failed"
              : converter.lastErrorCode || "flac_converter_verification_failed"
          )
        }, onProgress);
      }
      update({
        status: "creating_identity",
        toolState: "ready",
        converterState: "ready",
        identityState: "creating"
      }, onProgress);
      const identity = await ensureIdentity(identityOptions());
      if (!identity || identity.ready !== true) {
        return update({
          status: "failed",
          toolState: "ready",
          converterState: "ready",
          identityState: identity && identity.lastErrorCode === "managed_identity_unsupported"
            ? "managed_identity_unsupported"
            : "failed",
          ready: false,
          lastErrorCode: String(identity && identity.lastErrorCode || "managed_identity_unsupported")
        }, onProgress);
      }
      return update({
        status: "ready",
        toolState: "ready",
        converterState: "ready",
        identityState: "ready",
        ready: true,
        lastErrorCode: "",
        verifiedAt: isoNow()
      }, onProgress);
    } catch (error) {
      return update({
        status: "failed",
        toolState: fs.existsSync(sldlBin) ? "failed" : "missing",
        converterState: fs.existsSync(ffmpegBin) && fs.existsSync(ffprobeBin) ? "failed" : "missing",
        identityState: "failed",
        ready: false,
        lastErrorCode: String(error && error.code || "soulseek_bootstrap_failed")
      }, onProgress);
    }
  }

  function ensureReady(optionsForCall = {}) {
    if (inFlight) return inFlight;
    const operation = state.ready
      ? checkPrepared(optionsForCall.onProgress).then((checked) => {
        if (checked.ready || mode === "prepared") return checked;
        return performBootstrap(optionsForCall.onProgress);
      })
      : performBootstrap(optionsForCall.onProgress);
    inFlight = operation.finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return {
    checkPrepared: (onProgress) => checkPrepared(onProgress),
    ensureReady,
    getStatus: () => publicStatus(state),
    mode,
    profile,
    sldlBin,
    ffmpegBin,
    ffprobeBin
  };
}

module.exports = {
  createSoulseekBootstrap,
  normalizeMode,
  publicStatus,
  readPinnedFfmpegManifest,
  readPinnedSldlManifest,
  runInstaller,
  verifyPinnedFfmpegSuite,
  verifyPinnedTool
};
