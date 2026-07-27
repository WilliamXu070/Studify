const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const root = process.cwd();
const moduleUrl = (relativePath) =>
  pathToFileURL(path.resolve(root, relativePath)).href;

function onlineRecoveryReport(remoteReachability = {}) {
  return {
    connectivity: {
      mode: "online",
      navigatorState: {
        online: true,
        simulatedOffline: false
      },
      requestBlockingChecks: {
        remotePolicyBlocked: false,
        localhostPolicyBlocked: false,
        xpuiShellPolicyBlocked: false,
        remoteFetch: {
          blocked: false,
          skipped: true
        },
        remoteXhr: {
          blocked: false,
          skipped: true
        },
        remoteWebSocket: {
          blocked: false,
          skipped: true
        },
        localFetch: {
          reachable: true,
          skipped: false
        }
      }
    },
    recovery: {
      remoteReachability
    }
  };
}

test("Phase 7 Online traffic requires a real non-skipped Spotify HTTPS renderer probe", async () => {
  const { evaluateMacOnlineTrafficRestored } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const reached = {
    attempted: true,
    reached: true,
    skipped: false,
    host: "api-partner.spotify.com",
    transport: "renderer-fetch",
    mode: "no-cors",
    credentials: "omit",
    timedOut: false
  };

  assert.equal(
    evaluateMacOnlineTrafficRestored(
      onlineRecoveryReport(reached)
    ).pass,
    true
  );
  for (const invalid of [
    {},
    { ...reached, attempted: false },
    { ...reached, reached: false },
    { ...reached, skipped: true },
    { ...reached, host: "example.com" },
    { ...reached, credentials: "include" }
  ]) {
    assert.equal(
      evaluateMacOnlineTrafficRestored(
        onlineRecoveryReport(invalid)
      ).pass,
      false
    );
  }

  const skippedCoreTransport =
    onlineRecoveryReport(reached);
  skippedCoreTransport.connectivity.requestBlockingChecks
    .remoteFetch.blocked = true;
  assert.equal(
    evaluateMacOnlineTrafficRestored(
      skippedCoreTransport
    ).pass,
    false,
    "the real probe supplements rather than replaces policy checks"
  );
});

test("Phase 7 renderer probe is bounded, credentialless, and sanitized", async () => {
  const { probeSpotifyRendererReachability } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  let evaluatedSource = "";
  let evaluateOptions = null;
  const session = {
    async evaluate(source, options) {
      evaluatedSource = source;
      evaluateOptions = options;
      return {
        attempted: true,
        reached: true,
        skipped: false,
        host: "api-partner.spotify.com",
        transport: "renderer-fetch",
        mode: "no-cors",
        credentials: "omit",
        status: 0,
        responseType: "opaque",
        timedOut: false,
        durationMs: 42,
        error: "",
        secret: "must-not-survive"
      };
    }
  };

  const probe = await probeSpotifyRendererReachability(
    session,
    { timeoutMs: 1_250 }
  );

  assert.deepEqual(probe, {
    attempted: true,
    reached: true,
    skipped: false,
    host: "api-partner.spotify.com",
    transport: "renderer-fetch",
    mode: "no-cors",
    credentials: "omit",
    status: 0,
    responseType: "opaque",
    timedOut: false,
    timeoutMs: 1_250,
    durationMs: 42,
    error: ""
  });
  assert.match(
    evaluatedSource,
    /https:\/\/api-partner\.spotify\.com\//
  );
  assert.match(evaluatedSource, /new AbortController\(\)/);
  assert.match(evaluatedSource, /controller\.abort\(\)/);
  assert.match(evaluatedSource, /mode:\s*"no-cors"/);
  assert.match(evaluatedSource, /credentials:\s*"omit"/);
  assert.doesNotMatch(
    evaluatedSource,
    /Authorization|Bearer|access[_-]?token/i
  );
  assert.equal(evaluateOptions.timeoutMs, 3_250);
});
