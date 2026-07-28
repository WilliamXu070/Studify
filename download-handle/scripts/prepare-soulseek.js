const path = require("path");

const { createSoulseekBootstrap } = require("../src/soulseek-bootstrap");

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? String(process.argv[index + 1] || "") : "";
}

async function main() {
  const profile = argument("--profile") || "soulseek-first-run";
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(profile)) {
    throw Object.assign(new Error("Invalid Studify profile name."), { code: "soulseek_profile_invalid" });
  }
  const repoRoot = path.resolve(__dirname, "..", "..");
  const cacheRoot = path.join(repoRoot, "labs", "spotx-lab", "state", profile, "studify-download-cache");
  const statusOnly = process.argv.includes("--status");
  const bootstrap = createSoulseekBootstrap({
    repoRoot,
    cacheRoot,
    profile,
    mode: statusOnly ? "prepared" : "managed",
    env: process.env
  });
  const status = statusOnly
    ? await bootstrap.checkPrepared()
    : await bootstrap.ensureReady();
  process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
  process.exitCode = status.ready ? 0 : 1;
}

main().catch((error) => {
  process.stdout.write(`${JSON.stringify({
    ok: false,
    status: "failed",
    ready: false,
    lastErrorCode: String(error && error.code || "soulseek_prepare_failed")
  }, null, 2)}\n`);
  process.exitCode = 1;
});
