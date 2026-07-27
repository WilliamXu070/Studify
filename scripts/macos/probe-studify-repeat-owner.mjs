#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

import {
  attachToSpotify
} from "../../tests/platform/macos/runner/cdp-session.mjs";
import {
  containsRawOpaqueIdentifiers,
  observeRepeatOwnerNaturalEnd
} from "../../tests/platform/macos/runner/repeat-owner-diagnostic.mjs";
import {
  sanitizeArtifact
} from "../../tests/platform/macos/runner/artifacts.mjs";

function parseArgs(argv) {
  const options = {
    port: 9223,
    observeMs: 0,
    intervalMs: 250,
    output: ""
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = () => {
      if (index + 1 >= argv.length) {
        throw new Error(`${token} requires a value`);
      }
      index += 1;
      return argv[index];
    };
    if (token === "--port") options.port = Number(next());
    else if (token === "--observe-ms") options.observeMs = Number(next());
    else if (token === "--interval-ms") {
      options.intervalMs = Number(next());
    }
    else if (token === "--output") options.output = next();
    else throw new Error(`Unsupported argument: ${token}`);
  }
  if (!Number.isInteger(options.port) ||
      options.port < 1 ||
      options.port > 65535) {
    throw new Error("Invalid CDP port");
  }
  if (!Number.isFinite(options.observeMs) || options.observeMs < 0) {
    throw new Error("Invalid observation duration");
  }
  if (!Number.isFinite(options.intervalMs) || options.intervalMs < 50) {
    throw new Error("Invalid observation interval");
  }
  return options;
}

function defaultOutput(repoRoot, now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  return path.join(
    repoRoot,
    "tests",
    "platform",
    "artifacts",
    "macos",
    `${stamp}-repeat-owner-current-state`,
    "repeat-owner-diagnostic.json"
  );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const repoRoot = path.resolve(
    path.dirname(new URL(import.meta.url).pathname),
    "..",
    ".."
  );
  const output = options.output
    ? path.resolve(options.output)
    : defaultOutput(repoRoot);
  const { session, target } = await attachToSpotify(options.port);
  let report;
  try {
    report = await observeRepeatOwnerNaturalEnd(session, options);
  }
  finally {
    await session.close();
  }
  report.target = {
    title: String(target.title || ""),
    url: String(target.url || "")
  };
  const sanitized = sanitizeArtifact(report);
  if (containsRawOpaqueIdentifiers(sanitized)) {
    throw new Error("Repeat-owner diagnostic contains a raw opaque identifier");
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(
    output,
    `${JSON.stringify(sanitized, null, 2)}\n`,
    "utf8"
  );
  process.stdout.write(`${JSON.stringify({
    status: "passed",
    readOnly: true,
    output,
    mode: sanitized.after.mode,
    repeatDomState: sanitized.after.repeat.dom.state,
    repeatPlayerApiState:
      sanitized.after.repeat.playerApi.state,
    activeOwner: sanitized.after.connect.activeOwner,
    settledOwner: sanitized.after.connect.settledOwner,
    deviceName:
      sanitized.after.connect.activeDevice.name,
    naturalTransitionObserved:
      sanitized.naturalTransitionObserved
  }, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(
    `[studify-repeat-owner-probe] ${error && error.stack || error}\n`
  );
  process.exitCode = 1;
});
