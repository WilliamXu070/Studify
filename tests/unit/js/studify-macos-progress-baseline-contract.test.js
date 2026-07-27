const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const root = process.cwd();
const moduleUrl = (relativePath) =>
  pathToFileURL(path.resolve(root, relativePath)).href;

test("Mac progress baseline replaces stale renderer state through the shared semantic action", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const { createAssertionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const current = {
    sourceUri: "spotify:track:BBBBBBBBBBBBBBBBBBBBBB",
    localUri: "spotify:local:Fixture:Current:id",
    progressMs: 169,
    playRequestCount: 6
  };
  let rendererBaseline = {
    sourceUri: "spotify:track:AAAAAAAAAAAAAAAAAAAAAA",
    localUri: "spotify:local:Fixture:Previous:id",
    progressMs: 45_000,
    playRequestCount: 2
  };
  let currentProgressMs = 5_130;
  const semanticActions = [];
  const session = {
    async evaluate(expression) {
      if (expression.includes("__studifySemanticRuntime.action")) {
        semanticActions.push(expression);
        rendererBaseline = {
          capturedAt: "2026-07-26T21:22:43.108Z",
          label: "macos-native-row-playing",
          ...current
        };
        return JSON.stringify({
          success: true,
          action: "markNativeLocalProgressBaseline",
          baseline: rendererBaseline
        });
      }
      if (expression.includes("__studifySemanticRuntime.assert")) {
        const pass = Boolean(
          rendererBaseline.localUri === current.localUri &&
          currentProgressMs >= rendererBaseline.progressMs + 250 &&
          rendererBaseline.playRequestCount ===
            current.playRequestCount
        );
        return JSON.stringify({
          pass,
          assertion: "studifyNativeLocalProgressAdvanced",
          expected: "same exact item advances without a queue rebuild",
          state: {
            studifyMode: "offline",
            navigatorOnline: false,
            studifyOfflineSignalActive: true,
            studifyLocalFilesActiveSourceTrackUri:
              current.sourceUri,
            studifyLocalFilesActiveLocalUri: current.localUri,
            studifyLocalFilesPlayerItemUri: current.localUri,
            studifyLocalFilesPlayerProgressMs:
              currentProgressMs,
            studifyLocalFilesPlayerIsPlaying: true,
            studifyLocalFilesPlayRequestCount:
              current.playRequestCount,
            studifyConnectActiveOwner: "local",
            studifyConnectSettledOwner: "local"
          }
        });
      }
      throw new Error("unexpected renderer expression");
    }
  };
  const context = {
    session,
    artifacts: {},
    flow: { metadata: {} },
    progressBaseline: {
      localUri: "spotify:local:Fixture:NodeOnly:id",
      progressMs: 90_000
    }
  };
  const actions = createActionRegistry(context);
  const assertions = createAssertionRegistry(context);
  const assertionStep = {
    minimumAdvanceMs: 250,
    timeoutMs: 1,
    intervalMs: 0
  };

  const contaminated = await assertions.get(
    "studifyNativeLocalProgressAdvanced"
  )(assertionStep);
  assert.equal(contaminated.pass, false);

  const baselineResult = await actions.get(
    "markNativeLocalProgressBaseline"
  )({
    action: "markNativeLocalProgressBaseline",
    label: "macos-native-row-playing"
  });
  assert.equal(baselineResult.success, true);
  assert.equal(semanticActions.length, 1);
  assert.match(
    semanticActions[0],
    /markNativeLocalProgressBaseline/
  );
  assert.deepEqual(context.progressBaseline, rendererBaseline);
  assert.equal(baselineResult.result.uri, current.localUri);
  assert.equal(baselineResult.result.progressMs, 169);
  assert.equal(baselineResult.result.playRequestCount, 6);

  currentProgressMs = 5_130;
  const advanced = await assertions.get(
    "studifyNativeLocalProgressAdvanced"
  )(assertionStep);
  assert.equal(advanced.pass, true);
});
