const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const {
  createSoulseekBootstrap,
  verifyPinnedFfmpegSuite,
  verifyPinnedTool
} = require("../src/soulseek-bootstrap");

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-soulseek-bootstrap-"));
  const cacheRoot = path.join(root, "state", "soulseek-first-run", "studify-download-cache");
  const sldlBin = path.join(root, "scripts", "tools", "sldl.exe");
  return { root, cacheRoot, sldlBin };
}

function existenceVerifier(sldlBin) {
  return async () => fs.existsSync(sldlBin)
    ? { ok: true, toolState: "ready", lastErrorCode: "" }
    : { ok: false, toolState: "missing", lastErrorCode: "sldl_missing" };
}

test("managed mode installs once, creates one managed identity, and is idempotent", async () => {
  const paths = fixture();
  let installCount = 0;
  let identityCount = 0;
  let verifyCount = 0;
  const bootstrap = createSoulseekBootstrap({
    repoRoot: paths.root,
    cacheRoot: paths.cacheRoot,
    sldlBin: paths.sldlBin,
    platform: "win32",
    mode: "managed",
    verifyTool: async () => {
      verifyCount += 1;
      return existenceVerifier(paths.sldlBin)();
    },
    credentialStatus: async () => ({ found: true }),
    installTool: async () => {
      installCount += 1;
      fs.mkdirSync(path.dirname(paths.sldlBin), { recursive: true });
      fs.writeFileSync(paths.sldlBin, "fake-sldl");
    },
    ensureIdentity: async () => {
      identityCount += 1;
      return { ready: true, lastErrorCode: "" };
    }
  });

  const first = await bootstrap.ensureReady();
  const second = await bootstrap.ensureReady();
  assert.equal(first.ready, true);
  assert.equal(first.mode, "managed");
  assert.equal(first.toolState, "ready");
  assert.equal(first.identityState, "ready");
  assert.equal(second.ready, true);
  assert.equal(installCount, 1);
  assert.equal(identityCount, 1);
  assert.equal(verifyCount, 3);
  assert.deepEqual(Object.keys(first).sort(), [
    "converterState",
    "identityState",
    "lastErrorCode",
    "mode",
    "ok",
    "ready",
    "startedAt",
    "status",
    "toolState",
    "updatedAt",
    "verifiedAt"
  ]);
});

test("prepared mode fails closed without installing or provisioning", async () => {
  const paths = fixture();
  let installCount = 0;
  let identityCount = 0;
  const bootstrap = createSoulseekBootstrap({
    repoRoot: paths.root,
    cacheRoot: paths.cacheRoot,
    sldlBin: paths.sldlBin,
    platform: "win32",
    mode: "prepared",
    verifyTool: existenceVerifier(paths.sldlBin),
    installTool: async () => { installCount += 1; },
    credentialStatus: async () => ({ found: false }),
    ensureIdentity: async () => {
      identityCount += 1;
      return { ready: true };
    }
  });

  const status = await bootstrap.ensureReady();
  assert.equal(status.ready, false);
  assert.equal(status.mode, "prepared");
  assert.equal(status.lastErrorCode, "download_environment_not_prepared");
  assert.equal(installCount, 0);
  assert.equal(identityCount, 0);
});

test("prepared mode accepts only an already verified tool and stored identity", async () => {
  const paths = fixture();
  fs.mkdirSync(path.dirname(paths.sldlBin), { recursive: true });
  fs.writeFileSync(paths.sldlBin, "fake-sldl");
  let identityCount = 0;
  const bootstrap = createSoulseekBootstrap({
    repoRoot: paths.root,
    cacheRoot: paths.cacheRoot,
    sldlBin: paths.sldlBin,
    platform: "win32",
    mode: "prepared",
    verifyTool: existenceVerifier(paths.sldlBin),
    credentialStatus: async () => ({ found: true }),
    ensureIdentity: async () => {
      identityCount += 1;
      return { ready: true };
    }
  });

  const status = await bootstrap.ensureReady();
  assert.equal(status.ready, true);
  assert.equal(status.status, "ready");
  assert.equal(identityCount, 0);
});

test("concurrent managed bootstrap calls share one installer and identity operation", async () => {
  const paths = fixture();
  let releaseInstall;
  let installCount = 0;
  let identityCount = 0;
  const installGate = new Promise((resolve) => {
    releaseInstall = resolve;
  });
  const bootstrap = createSoulseekBootstrap({
    repoRoot: paths.root,
    cacheRoot: paths.cacheRoot,
    sldlBin: paths.sldlBin,
    platform: "win32",
    mode: "managed",
    verifyTool: existenceVerifier(paths.sldlBin),
    credentialStatus: async () => ({ found: true }),
    installTool: async () => {
      installCount += 1;
      await installGate;
      fs.mkdirSync(path.dirname(paths.sldlBin), { recursive: true });
      fs.writeFileSync(paths.sldlBin, "fake-sldl");
    },
    ensureIdentity: async () => {
      identityCount += 1;
      return { ready: true, lastErrorCode: "" };
    }
  });

  const first = bootstrap.ensureReady();
  const second = bootstrap.ensureReady();
  releaseInstall();
  const statuses = await Promise.all([first, second]);
  assert.equal(statuses[0].ready, true);
  assert.deepEqual(statuses[0], statuses[1]);
  assert.equal(installCount, 1);
  assert.equal(identityCount, 1);
});

test("managed identity rejection is stable and exposes no secret or internal path", async () => {
  const paths = fixture();
  const secret = "never-return-this-password";
  fs.mkdirSync(path.dirname(paths.sldlBin), { recursive: true });
  fs.writeFileSync(paths.sldlBin, "fake-sldl");
  const bootstrap = createSoulseekBootstrap({
    repoRoot: paths.root,
    cacheRoot: paths.cacheRoot,
    sldlBin: paths.sldlBin,
    platform: "win32",
    mode: "managed",
    verifyTool: existenceVerifier(paths.sldlBin),
    ensureIdentity: async () => ({
      ready: false,
      lastErrorCode: "managed_identity_unsupported",
      password: secret,
      target: "Studify/Soulseek/soulseek-first-run"
    })
  });

  const status = await bootstrap.ensureReady();
  const serialized = JSON.stringify(status);
  assert.equal(status.ok, false);
  assert.equal(status.ready, false);
  assert.equal(status.identityState, "managed_identity_unsupported");
  assert.equal(status.lastErrorCode, "managed_identity_unsupported");
  assert.doesNotMatch(serialized, new RegExp(secret));
  assert.doesNotMatch(serialized, /Studify\/Soulseek|sldl\.exe|cacheRoot|profile/);
});

test("production ignores downloader environment overrides and uses the pinned path", () => {
  const paths = fixture();
  const bootstrap = createSoulseekBootstrap({
    repoRoot: paths.root,
    cacheRoot: paths.cacheRoot,
    platform: "win32",
    env: {
      STUDIFY_SLDL_BIN: "C:\\Users\\Public\\Downloads\\sldl.exe",
      SLDL_BIN: "C:\\temp\\sldl.exe"
    }
  });
  assert.equal(
    bootstrap.sldlBin,
    path.join(paths.root, "scripts", "tools", "sldl.exe")
  );
});

test("pinned verification rejects a hash mismatch and accepts matching hash and version", async () => {
  const paths = fixture();
  const manifestPath = path.join(paths.root, "scripts", "tools", "manifest.json");
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  const digest = crypto.createHash("sha256").update(fs.readFileSync(process.execPath)).digest("hex");
  const writeManifest = (binarySha256) => fs.writeFileSync(manifestPath, JSON.stringify({
    tools: {
      sldl: {
        binaryName: "sldl.exe",
        binarySha256,
        versionNeedle: process.version,
        versionArgs: ["--version"]
      }
    }
  }));

  writeManifest("0".repeat(64));
  const mismatch = await verifyPinnedTool({
    sldlBin: process.execPath,
    manifestPath,
    cwd: paths.root,
    env: process.env
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.lastErrorCode, "sldl_hash_mismatch");

  writeManifest(digest);
  const verified = await verifyPinnedTool({
    sldlBin: process.execPath,
    manifestPath,
    cwd: paths.root,
    env: process.env
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.toolState, "ready");
});

test("pinned FLAC converter verification requires both hashes, versions, encoder, and muxer", async () => {
  const paths = fixture();
  const toolsDir = path.join(paths.root, "scripts", "tools");
  const ffmpegBin = path.join(toolsDir, "ffmpeg.exe");
  const ffprobeBin = path.join(toolsDir, "ffprobe.exe");
  const manifestPath = path.join(toolsDir, "manifest.json");
  fs.mkdirSync(toolsDir, { recursive: true });
  fs.writeFileSync(ffmpegBin, "fake-ffmpeg");
  fs.writeFileSync(ffprobeBin, "fake-ffprobe");
  const hash = (filePath) => crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
  const manifest = {
    tools: {
      ffmpeg: {
        binaryName: "ffmpeg.exe",
        binarySha256: hash(ffmpegBin),
        probeBinaryName: "ffprobe.exe",
        probeBinarySha256: hash(ffprobeBin),
        versionArgs: ["-version"],
        versionNeedle: "ffmpeg version test",
        probeVersionNeedle: "ffprobe version test",
        requiredEncoder: "flac",
        requiredMuxer: "flac"
      }
    }
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  const runner = async (executable, args) => {
    if (args.includes("-encoders")) {
      return { code: 0, timedOut: false, stdout: " A....D flac FLAC encoder", stderr: "" };
    }
    if (args.includes("-muxers")) {
      return { code: 0, timedOut: false, stdout: " E flac raw FLAC", stderr: "" };
    }
    return {
      code: 0,
      timedOut: false,
      stdout: executable === ffprobeBin ? "ffprobe version test" : "ffmpeg version test",
      stderr: ""
    };
  };

  const verified = await verifyPinnedFfmpegSuite({
    ffmpegBin,
    ffprobeBin,
    manifestPath,
    cwd: paths.root,
    env: process.env,
    runner
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.converterState, "ready");

  manifest.tools.ffmpeg.probeBinarySha256 = "0".repeat(64);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  const mismatch = await verifyPinnedFfmpegSuite({
    ffmpegBin,
    ffprobeBin,
    manifestPath,
    cwd: paths.root,
    env: process.env,
    runner
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.lastErrorCode, "flac_converter_hash_mismatch");
});

test("managed mode installs when only the FLAC converter is missing", async () => {
  const paths = fixture();
  let converterReady = false;
  let installCount = 0;
  const bootstrap = createSoulseekBootstrap({
    repoRoot: paths.root,
    cacheRoot: paths.cacheRoot,
    sldlBin: paths.sldlBin,
    platform: "win32",
    mode: "managed",
    verifyTool: async () => ({ ok: true, toolState: "ready", lastErrorCode: "" }),
    verifyConverter: async () => converterReady
      ? { ok: true, converterState: "ready", lastErrorCode: "" }
      : { ok: false, converterState: "missing", lastErrorCode: "flac_converter_missing" },
    installTool: async () => {
      installCount += 1;
      converterReady = true;
    },
    credentialStatus: async () => ({ found: true }),
    ensureIdentity: async () => ({ ready: true, lastErrorCode: "" })
  });

  const status = await bootstrap.ensureReady();
  assert.equal(status.ready, true);
  assert.equal(status.converterState, "ready");
  assert.equal(installCount, 1);
});

test("non-Windows managed bootstrap fails closed without invoking the installer", async () => {
  const paths = fixture();
  let installCount = 0;
  const bootstrap = createSoulseekBootstrap({
    repoRoot: paths.root,
    cacheRoot: paths.cacheRoot,
    sldlBin: paths.sldlBin,
    platform: "darwin",
    mode: "managed",
    installTool: async () => {
      installCount += 1;
    }
  });
  const status = await bootstrap.ensureReady();
  assert.equal(status.ready, false);
  assert.equal(status.lastErrorCode, "managed_identity_windows_only");
  assert.equal(installCount, 0);
});
