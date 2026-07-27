const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const root = process.cwd();
const moduleUrl = (relativePath) =>
  pathToFileURL(path.resolve(root, relativePath)).href;
const read = (relativePath) =>
  fs.readFileSync(path.resolve(root, relativePath), "utf8");

test("macOS CDP selection requires exactly one Spotify page target", async () => {
  const { InfrastructureError, selectSpotifyTarget } = await import(
    moduleUrl("tests/platform/macos/runner/cdp-session.mjs")
  );
  const target = {
    id: "spotify-page",
    type: "page",
    title: "Spotify",
    url: "https://xpui.app.spotify.com/index.html",
    webSocketDebuggerUrl: "ws://127.0.0.1/devtools/page/spotify-page"
  };

  assert.equal(selectSpotifyTarget([target]).id, "spotify-page");
  assert.throws(() => selectSpotifyTarget([]), InfrastructureError);
  assert.throws(() => selectSpotifyTarget([target, { ...target, id: "second" }]), {
    name: "InfrastructureError",
    message: "Spotify CDP target selection is ambiguous"
  });
});

test("macOS runner statuses have deterministic nonzero propagation", async () => {
  const {
    classifyRunStatus,
    exitCodeForStatus
  } = await import(moduleUrl("tests/platform/macos/runner/artifacts.mjs"));

  assert.equal(classifyRunStatus([{ status: "passed" }]), "passed");
  assert.equal(classifyRunStatus([{ status: "infrastructure-blocked" }]), "infrastructure-blocked");
  assert.equal(classifyRunStatus([
    { status: "feature-failed" },
    { status: "not-run" }
  ]), "feature-failed");
  assert.equal(classifyRunStatus([{ status: "unverified" }]), "unverified");
  assert.equal(exitCodeForStatus("passed"), 0);
  assert.notEqual(exitCodeForStatus("feature-failed"), 0);
  assert.notEqual(exitCodeForStatus("infrastructure-blocked"), 0);
  assert.notEqual(exitCodeForStatus("unverified"), 0);
});

test("real Mac pointer input dispatches coordinate press and release without DOM click", async () => {
  const { realClick } = await import(
    moduleUrl("tests/platform/macos/runner/input.mjs")
  );
  const calls = [];
  const session = {
    evaluate: async () => ({
      found: true,
      hitInsideTarget: true,
      center: { x: 300, y: 40 },
      rect: { left: 280, top: 20, width: 40, height: 40 },
      target: { tagName: "button" },
      hitTarget: { tagName: "svg" }
    }),
    send: async (method, params) => {
      calls.push({ method, params });
      return {};
    }
  };

  const result = await realClick(session, {
    selector: "[data-studify-mode-toggle]",
    strictTarget: true
  });

  assert.equal(result.input.input, "cdp-coordinate-pointer");
  assert.deepEqual(
    calls.filter((entry) => entry.method === "Input.dispatchMouseEvent")
      .map((entry) => entry.params.type),
    ["mouseMoved", "mousePressed", "mouseReleased"]
  );
  assert.equal(
    calls.some((entry) => entry.method === "Page.bringToFront"),
    false
  );
  assert.doesNotMatch(
    read("tests/platform/macos/runner/input.mjs"),
    /\.click\s*\(/
  );
});

test("Mac progress drags preserve the safe inset unless exact-edge input is explicit", async () => {
  const { realDrag } = await import(
    moduleUrl("tests/platform/macos/runner/input.mjs")
  );
  const createSession = () => {
    const calls = [];
    return {
      calls,
      session: {
        evaluate: async () => ({
          found: true,
          hitInsideTarget: true,
          center: { x: 150, y: 20 },
          rect: { left: 100, top: 10, width: 100, height: 20 },
          target: { tagName: "div", role: "slider" },
          hitTarget: { tagName: "div", role: "slider" }
        }),
        send: async (method, params) => {
          calls.push({ method, params });
          return {};
        }
      }
    };
  };
  const inset = createSession();
  const exact = createSession();

  const insetResult = await realDrag(inset.session, {
    selector: "[role='slider']",
    startFraction: 0.25,
    endFraction: 1,
    strictTarget: true
  });
  const exactResult = await realDrag(exact.session, {
    selector: "[role='slider']",
    startFraction: 0.25,
    endFraction: 1,
    allowHorizontalEdge: true,
    strictTarget: true
  });
  const releasedX = (calls) => calls.find((entry) =>
    entry.method === "Input.dispatchMouseEvent" &&
    entry.params.type === "mouseReleased"
  ).params.x;

  assert.equal(releasedX(inset.calls), 198);
  assert.equal(releasedX(exact.calls), 200);
  assert.equal(insetResult.fractions.requestedEnd, 1);
  assert.equal(insetResult.fractions.appliedEnd, 0.98);
  assert.equal(exactResult.fractions.requestedEnd, 1);
  assert.equal(exactResult.fractions.appliedEnd, 1);
  assert.equal(exactResult.fractions.allowHorizontalEdge, true);
  assert.equal(
    exact.calls.some((entry) => entry.method === "Page.bringToFront"),
    false
  );
});

test("exact endpoint Repeat One restart is a valid drag outcome", async () => {
  const { evaluateMacProgressDragOutcome } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const before = {
    player: {
      uri: "spotify:local:artist:album:title:228",
      progressMs: 40_000
    }
  };
  const observed = {
    player: {
      uri: before.player.uri,
      playing: true,
      progressMs: 1_945
    },
    localFiles: {
      transportTransition: "",
      lastActivationFailureReason: "",
      lastFailureReason: ""
    },
    ownership: {
      playerSessionMatchesLocalOwner: true,
      playerItemAllowedByLocalOwner: true,
      failureReason: ""
    }
  };
  const exactPointer = {
    fractions: {
      requestedEnd: 1,
      appliedEnd: 1,
      allowHorizontalEdge: true
    },
    target: {
      pointerRect: { left: 823, width: 606 }
    },
    input: {
      end: { x: 1429 }
    }
  };

  const exact = evaluateMacProgressDragOutcome(
    before,
    observed,
    exactPointer,
    { expectedProgressMs: 222_000 }
  );
  const inset = evaluateMacProgressDragOutcome(
    before,
    observed,
    {
      ...exactPointer,
      fractions: {
        requestedEnd: 1,
        appliedEnd: 0.98,
        allowHorizontalEdge: false
      },
      input: { end: { x: 1416.88 } }
    },
    { expectedProgressMs: 222_000 }
  );

  assert.equal(exact.success, true);
  assert.equal(exact.sameItemRestartStarted, true);
  assert.equal(exact.exactEndpointReleased, true);
  assert.equal(exact.endpointErrorPx, 0);
  assert.equal(inset.success, false);
  assert.equal(inset.sameItemRestartStarted, false);
});

test("real Mac pointer input can resolve an offline native list row by text", async () => {
  const { realClick } = await import(
    moduleUrl("tests/platform/macos/runner/input.mjs")
  );
  let evaluated = "";
  const calls = [];
  const session = {
    evaluate: async (expression) => {
      evaluated = expression;
      return {
        found: true,
        hitInsideTarget: true,
        center: { x: 100, y: 300 },
        target: { tagName: "div", role: "listitem" },
        hitTarget: { tagName: "span" }
      };
    },
    send: async (method, params) => {
      calls.push({ method, params });
      return {};
    }
  };

  await realClick(session, {
    selector: "[data-encore-id='listRow'],[role='listitem']",
    text: "My First Radio",
    strictTarget: true
  });

  assert.match(evaluated, /My First Radio/);
  assert.match(evaluated, /wantedText/);
  assert.deepEqual(
    calls.filter((entry) => entry.method === "Input.dispatchMouseEvent")
      .map((entry) => entry.params.type),
    ["mouseMoved", "mousePressed", "mouseReleased"]
  );
});

test("real Mac pointer navigation retries CDP clicks until the exact route mounts", async () => {
  const { realClickUntilRoute } = await import(
    moduleUrl("tests/platform/macos/runner/input.mjs")
  );
  const expectedRoute = "/playlist/7pINtMYShAk7PW0rN0D7nf";
  const calls = [];
  let routeReads = 0;
  let targetReads = 0;
  const session = {
    evaluate: async (expression) => {
      if (expression.includes("document.querySelectorAll")) {
        targetReads += 1;
        if (targetReads < 3) {
          return {
            found: false,
            visibleCount: 0
          };
        }
        return {
          found: true,
          hitInsideTarget: true,
          center: { x: 203, y: 374 },
          target: { tagName: "div", role: "row" },
          hitTarget: { tagName: "div", role: "button" }
        };
      }
      routeReads += 1;
      return routeReads >= 3 ? expectedRoute : "/";
    },
    send: async (method, params) => {
      calls.push({ method, params });
      return {};
    }
  };

  const result = await realClickUntilRoute(session, {
    selector: "[data-encore-id='listRow'],[role='row']",
    text: "My First Radio",
    expectedRoute,
    strictTarget: true,
    maxAttempts: 3,
    timeoutMs: 1_000,
    settleTimeoutMs: 0,
    intervalMs: 0
  });

  assert.equal(result.success, true);
  assert.equal(result.route, expectedRoute);
  assert.equal(result.attempts, 2);
  assert.equal(targetReads, 4);
  assert.equal(
    calls.filter((entry) =>
      entry.method === "Input.dispatchMouseEvent" &&
      entry.params.type === "mouseReleased"
    ).length,
    2
  );
});

test("real Mac pointer input double-clicks a downloaded row through CDP", async () => {
  const { realDoubleClick } = await import(
    moduleUrl("tests/platform/macos/runner/input.mjs")
  );
  const calls = [];
  let evaluated = "";
  const session = {
    evaluate: async (expression) => {
      evaluated = expression;
      return {
        found: true,
        hitInsideTarget: true,
        hitInsidePointerTarget: true,
        center: { x: 460, y: 720 },
        target: { tagName: "div", role: "row" },
        pointerTarget: {
          tagName: "div",
          classes: ["main-trackList-rowSectionIndex"]
        },
        hitTarget: { tagName: "div" }
      };
    },
    send: async (method, params) => {
      calls.push({ method, params });
      return {};
    }
  };

  const result = await realDoubleClick(session, {
    selector:
      "[data-studify-native-local-playable='true']",
    text: "Another Day Of Sun",
    pointerSelector: ".main-trackList-rowSectionIndex",
    strictTarget: true
  });
  const pointerEvents = calls.filter((entry) =>
    entry.method === "Input.dispatchMouseEvent"
  );

  assert.equal(
    result.input.input,
    "cdp-coordinate-pointer-double-click"
  );
  assert.deepEqual(
    pointerEvents.map((entry) => entry.params.type),
    [
      "mouseMoved",
      "mousePressed",
      "mouseReleased",
      "mousePressed",
      "mouseReleased"
    ]
  );
  assert.deepEqual(
    pointerEvents.slice(1).map((entry) => entry.params.clickCount),
    [1, 1, 2, 2]
  );
  assert.equal(
    calls.some((entry) => entry.method === "Page.bringToFront"),
    false
  );
  assert.match(evaluated, /main-trackList-rowSectionIndex/);
  assert.match(evaluated, /pointerTarget/);
});

test("prepared Mac playback double-clicks a non-active schema track by source identity", async () => {
  const { realDoubleClickPreparedNativeLocalTrack } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const calls = [];
  let targetExpression = "";
  const session = {
    evaluate: async (expression) => {
      if (!expression.includes("document.querySelectorAll")) {
        return {
          sourceUri: "spotify:track:6PVx8IYQJdeLa2AIJnnFrj",
          localUri: "spotify:local:Ryan+Gosling:La+La+Land:City+Of+Stars:149",
          title: "City Of Stars",
          trackIndex: 1
        };
      }
      targetExpression = expression;
      return {
        found: true,
        hitInsideTarget: true,
        hitInsidePointerTarget: true,
        center: { x: 455, y: 1040 },
        target: { tagName: "div", role: "row" },
        pointerTarget: {
          tagName: "div",
          classes: ["main-trackList-rowSectionIndex"]
        },
        hitTarget: { tagName: "div" }
      };
    },
    send: async (method, params) => {
      calls.push({ method, params });
      return {};
    }
  };

  const result = await realDoubleClickPreparedNativeLocalTrack(session, {
    strictTarget: true
  });

  assert.equal(result.success, true);
  assert.equal(
    result.preparedSourceTrackUri,
    "spotify:track:6PVx8IYQJdeLa2AIJnnFrj"
  );
  assert.equal(
    result.preparedLocalUri,
    "spotify:local:Ryan+Gosling:La+La+Land:City+Of+Stars:149"
  );
  assert.equal(result.preparedTrackIndex, 1);
  assert.match(targetExpression, /6PVx8IYQJdeLa2AIJnnFrj/);
  assert.match(targetExpression, /main-trackList-rowSectionIndex/);
  assert.equal(
    calls.filter((entry) =>
      entry.method === "Input.dispatchMouseEvent" &&
      entry.params.type === "mouseReleased"
    ).length,
    2
  );
});

test("dynamic prepared playback reselects if Spotify advanced onto the planned row", () => {
  const source = read("tests/platform/macos/runner/actions.mjs");
  assert.match(source, /adapter\.getState\(\)\.activeLocalUri/);
  assert.match(source, /const requestedTrackIndex =/);
  assert.match(
    source,
    /Number\.isInteger\(requestedTrackIndex\)/
  );
  assert.match(source, /plan\.tracks\[trackIndex\]\.localUri === activeLocalUri/);
  assert.match(source, /plan\.selectedTrackIndex = trackIndex/);
  assert.doesNotMatch(
    source,
    /if \(Object\.prototype\.hasOwnProperty\.call\(options, "trackIndex"\)\) \{\s+return realDoubleClickPreparedTrackAtIndex/
  );
});

test("macOS action and assertion registries cover all implemented flows", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const { createAssertionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const context = {
    session: {},
    artifacts: {},
    runtimeReadiness: { ok: true },
    connectivityReports: [],
    snapshots: []
  };
  const actions = createActionRegistry(context);
  const assertions = createAssertionRegistry(context);
  const flowNames = [
    "tests/platform/macos/flows/macos-runner-readiness.json",
    "tests/platform/macos/flows/macos-native-offline-home.json",
    "tests/platform/macos/flows/macos-native-offline-playlist-downloads.json"
  ];

  for (const flowName of flowNames) {
    const flow = JSON.parse(read(flowName));
    for (const step of flow.actions) {
      if (step.assert) assert.ok(assertions.has(step.assert), step.assert);
      else {
        const actionName = step.type === "screenshot" ? "screenshot" : step.action || step.type;
        assert.ok(actions.has(actionName), actionName);
      }
    }
  }
});

test("Phase 1 readiness writes the globally required connectivity evidence", () => {
  const flow = JSON.parse(read(
    "tests/platform/macos/flows/macos-runner-readiness.json"
  ));
  const report = flow.actions.find((step) =>
    step.action === "captureConnectivityReport"
  );

  assert.ok(report);
  assert.equal(report.label, "macos-runner-readiness");
  assert.equal(report.required, true);
});

test("strict Offline Home flow starts online and uses real pointer input", () => {
  const flow = JSON.parse(read(
    "tests/platform/macos/flows/macos-native-offline-home.json"
  ));
  const source = JSON.stringify(flow);

  assert.equal(flow.metadata.runtimeMode, "online");
  assert.equal(flow.metadata.strict, true);
  assert.ok(flow.actions.some((step) =>
    step.type === "realClick" &&
    step.selector === "[data-studify-mode-toggle]" &&
    step.strictTarget === true
  ));
  assert.ok(flow.actions.some((step) => step.assert === "nativeSpotifyConnectivityOffline"));
  assert.ok(flow.actions.some((step) => step.assert === "spotifyNativeOfflineHomeViewport"));
  assert.ok(flow.actions.some((step) => step.assert === "connectOwnershipUnchanged"));
  const connectSettlementIndex = flow.actions.findIndex((step) =>
    step.action === "settleMacConnectOwnerOnline" &&
    step.requiredOwner === "local" &&
    step.failureStatus === "infrastructure-blocked"
  );
  const baselineIndex = flow.actions.findIndex((step) =>
    step.action === "captureBaseline"
  );
  assert.ok(connectSettlementIndex >= 0);
  assert.ok(baselineIndex > connectSettlementIndex);
  const stabilityIndex = flow.actions.findIndex((step) =>
    step.assert === "offlineStateRemainsStable" && step.durationMs >= 3000
  );
  const onlineClickIndex = flow.actions.findIndex((step) =>
    step.name === "real-click visible Studify Online toggle"
  );
  assert.ok(stabilityIndex >= 0);
  assert.ok(onlineClickIndex > stabilityIndex);
  assert.ok(flow.actions.some((step) => step.assert === "onlineRecoveryNeutral"));
  assert.doesNotMatch(source, /button\.click|powershell|Windows/i);
});

test("strict macOS downloaded-playlist flow proves visibility and genuine pointer playback", () => {
  const flow = JSON.parse(read(
    "tests/platform/macos/flows/macos-native-offline-playlist-downloads.json"
  ));
  const classificationIndex = flow.actions.findIndex((step) =>
    step.assert === "downloadedPlaylistRowsClassified"
  );
  const eventBaselineIndex = flow.actions.findIndex((step) =>
    step.action === "captureSpotifyHomeViewport"
  );
  const offlineToggleIndex = flow.actions.findIndex((step) =>
    step.name === "real-click visible Studify Offline toggle"
  );
  const offlineHomeIndex = flow.actions.findIndex((step) =>
    step.assert === "spotifyNativeOfflineHomeViewport"
  );
  const offlinePlaylistClickIndex = flow.actions.findIndex((step) =>
    step.type === "realClickUntilRoute" &&
    step.text === "My First Radio"
  );
  const offlinePlaylistTransitionIndex = flow.actions.findIndex((step) =>
    step.assert === "nativeSpotifyPlaylistConnectivityOffline"
  );
  const diagnosticCaptureIndex = flow.actions.findIndex((step) =>
    step.action === "capturePlaylistPresentationDiagnostics"
  );
  const diagnosticAssertionIndex = flow.actions.findIndex((step) =>
    step.assert === "downloadedPlaylistPresentationRestored"
  );
  const screenshotIndex = flow.actions.findIndex((step) =>
    step.file === "offline-playlist-classified.png"
  );
  const visibilityIndex = flow.actions.findIndex((step) =>
    step.assert === "macosDownloadedPlaylistRowsVisible"
  );
  const playbackBaselineIndex = flow.actions.findIndex((step) =>
    step.action === "capturePlaybackBaseline"
  );
  const rowPlaybackIndex = flow.actions.findIndex((step) =>
    step.action === "realDoubleClickPreparedNativeLocalTrack"
  );
  const exactPlaybackIndex = flow.actions.findIndex((step) =>
    step.assert === "macosPreparedNativeLocalExactPlayback"
  );
  const playbackConnectIndex = flow.actions.findIndex((step) =>
    step.assert === "playbackConnectOwnershipPreserved"
  );
  const playingScreenshotIndex = flow.actions.findIndex((step) =>
    step.file === "playing.png"
  );
  const pauseIndex = flow.actions.findIndex((step) =>
    step.name === "real-click Spotify playlist Pause control"
  );
  const pausedIndex = flow.actions.findIndex((step) =>
    step.assert === "macosPreparedNativeLocalHeaderPlaybackPaused"
  );
  const stabilityIndex = flow.actions.findIndex((step) =>
    step.assert === "offlineStateRemainsStable"
  );
  const offlineReportIndex = flow.actions.findIndex((step) =>
    step.action === "captureConnectivityReport" &&
    step.label === "macos-offline-playlist-downloads"
  );
  const onlineToggleIndex = flow.actions.findIndex((step) =>
    step.name === "real-click visible Studify Online toggle"
  );
  const onlineReportIndex = flow.actions.findIndex((step) =>
    step.action === "captureConnectivityReport" &&
    step.label === "macos-online-playlist-recovery"
  );
  const classification = flow.actions[classificationIndex];
  const visibility = flow.actions[visibilityIndex];

  assert.equal(flow.metadata.runtimeMode, "online");
  assert.equal(flow.metadata.strict, true);
  assert.equal(classification.playlistUri, "spotify:playlist:7pINtMYShAk7PW0rN0D7nf");
  assert.equal(classification.expectedTrackCount, 30);
  assert.equal(classification.minPlayableRows, 1);
  assert.equal(classification.minUnavailableRows, 1);
  assert.equal(visibility.expectedPlayableRows, 5);
  assert.equal(visibility.expectedUnavailableRows, 25);
  assert.ok(eventBaselineIndex >= 0);
  assert.ok(offlineToggleIndex > eventBaselineIndex);
  assert.ok(offlineHomeIndex > offlineToggleIndex);
  assert.ok(offlinePlaylistClickIndex > offlineHomeIndex);
  assert.equal(flow.actions[offlinePlaylistClickIndex].strictTarget, true);
  assert.equal(
    flow.actions[offlinePlaylistClickIndex].expectedRoute,
    "/playlist/7pINtMYShAk7PW0rN0D7nf"
  );
  assert.match(
    flow.actions[offlinePlaylistClickIndex].selector,
    /data-encore-id='listRow'/
  );
  assert.ok(
    offlinePlaylistTransitionIndex > offlinePlaylistClickIndex
  );
  assert.ok(classificationIndex > offlinePlaylistTransitionIndex);
  assert.ok(diagnosticCaptureIndex > classificationIndex);
  assert.equal(
    flow.actions[diagnosticCaptureIndex].file,
    "playlist-presentation-diagnostics.json"
  );
  assert.equal(
    flow.actions[diagnosticCaptureIndex].expectedPlaylistPlayableRows,
    5
  );
  assert.equal(
    flow.actions[diagnosticCaptureIndex].expectedPlaylistUnavailableRows,
    25
  );
  assert.ok(diagnosticAssertionIndex > diagnosticCaptureIndex);
  assert.ok(screenshotIndex > diagnosticAssertionIndex);
  assert.ok(visibilityIndex > screenshotIndex);
  assert.ok(playbackBaselineIndex > visibilityIndex);
  assert.ok(rowPlaybackIndex > playbackBaselineIndex);
  assert.equal(
    flow.actions[rowPlaybackIndex].pointerSelector,
    ".main-trackList-rowSectionIndex"
  );
  assert.equal(flow.actions[rowPlaybackIndex].strictTarget, true);
  assert.ok(exactPlaybackIndex > rowPlaybackIndex);
  assert.equal(flow.actions[exactPlaybackIndex].expectedSurface, "row");
  assert.equal(
    flow.actions[exactPlaybackIndex].expectedDedupDelta,
    2
  );
  assert.ok(playbackConnectIndex > exactPlaybackIndex);
  assert.ok(playingScreenshotIndex > playbackConnectIndex);
  assert.ok(pauseIndex > playingScreenshotIndex);
  assert.ok(pausedIndex > pauseIndex);
  assert.equal(flow.actions[pausedIndex].expectedPlayDelta, 1);
  assert.equal(flow.actions[pausedIndex].expectedPauseDelta, 1);
  assert.equal(flow.actions[pausedIndex].expectedResumeDelta, 0);
  assert.equal(flow.actions[pausedIndex].expectedDedupDelta, 2);
  assert.ok(stabilityIndex > pausedIndex);
  assert.equal(flow.actions[stabilityIndex].durationMs, 3000);
  assert.ok(offlineReportIndex > stabilityIndex);
  assert.ok(onlineToggleIndex > offlineReportIndex);
  assert.ok(onlineReportIndex > onlineToggleIndex);
  assert.ok(flow.actions.some((step) =>
    step.type === "realClick" &&
    step.selector === "[data-studify-mode-toggle]" &&
    step.strictTarget === true
  ));
});

test("downloaded playlist classification distinguishes mapping from visual opacity", async () => {
  const { evaluateDownloadedPlaylistRowsClassified } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const step = {
    playlistUri: "spotify:playlist:7pINtMYShAk7PW0rN0D7nf",
    expectedTrackCount: 30,
    expectedPlayableRows: 5,
    expectedUnavailableRows: 25
  };
  const result = evaluateDownloadedPlaylistRowsClassified({
    studifyMode: "offline",
    studifyOfflineSignalActive: true,
    studifyLocalFilesCurrentPlaylistUri: step.playlistUri,
    studifyLocalFilesCurrentTrackCount: 30,
    studifyNativeEnhancedRowCount: 30,
    studifyNativeLocalVisibleRowCount: 30,
    studifyNativeLocalPlayableRowCount: 5,
    studifyNativeLocalUnavailableRowCount: 25,
    studifyNativeLocalFullyVisiblePlayableRowCount: 0
  }, step);

  assert.equal(result.pass, true);
  assert.equal(result.observed.fullyVisiblePlayableRows, 0);
});

test("Mac downloaded-row visibility accepts a native Pause header during existing playback", async () => {
  const { evaluateMacDownloadedPlaylistRowsVisible } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const result = evaluateMacDownloadedPlaylistRowsVisible({
    studifyMode: "offline",
    studifyOfflineSignalActive: true,
    studifyLocalFilesCurrentTrackCount: 30,
    studifyNativeEnhancedRowCount: 30,
    studifyNativeLocalVisibleRowCount: 30,
    studifyNativeLocalPlayableRowCount: 5,
    studifyNativeLocalUnavailableRowCount: 25,
    studifyNativeLocalFullyVisiblePlayableRowCount: 5,
    studifyNativeLocalAdapterFullyVisiblePlayableRowCount: 5,
    studifyNativeLocalDimUnavailableRowCount: 25,
    studifyNativeLocalInertUnavailableRowCount: 25,
    studifyNativeLocalPlaylistHeaderControlCount: 1,
    studifyNativeLocalPlaylistHeaderControlState: "pause",
    studifyOwnedReplacementSurfaceCount: 0,
    studifyOwnedHtmlAudioCount: 0
  }, {
    expectedPlayableRows: 5,
    expectedUnavailableRows: 25
  });

  assert.equal(result.pass, true);
  assert.equal(result.observed.headerControlState, "pause");
  assert.equal(result.observed.fullyVisiblePlayableRows, 5);
});

test("Mac downloaded-row visibility accepts a correctly classified virtualized slice", async () => {
  const { evaluateMacDownloadedPlaylistRowsVisible } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const result = evaluateMacDownloadedPlaylistRowsVisible({
    studifyMode: "offline",
    studifyOfflineSignalActive: true,
    studifyLocalFilesCurrentTrackCount: 30,
    studifyNativeEnhancedRowCount: 15,
    studifyNativeLocalVisibleRowCount: 15,
    studifyNativeLocalPlayableRowCount: 2,
    studifyNativeLocalUnavailableRowCount: 13,
    studifyNativeLocalFullyVisiblePlayableRowCount: 2,
    studifyNativeLocalAdapterFullyVisiblePlayableRowCount: 2,
    studifyNativeLocalDimUnavailableRowCount: 13,
    studifyNativeLocalInertUnavailableRowCount: 13,
    studifyNativeLocalPlaylistHeaderControlCount: 1,
    studifyNativeLocalPlaylistHeaderControlState: "play",
    studifyOwnedReplacementSurfaceCount: 0,
    studifyOwnedHtmlAudioCount: 0
  }, {
    expectedPlayableRows: 5,
    expectedUnavailableRows: 25
  });

  assert.equal(result.pass, true);
  assert.equal(result.observed.virtualized, true);
  assert.equal(result.observed.playlistTrackCount, 30);
  assert.equal(result.observed.visibleRows, 15);
});

test("genuine local row playback preserves Connect ownership without transfer", async () => {
  const { evaluatePlaybackConnectOwnershipPreserved } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const baseline = {
    studifyConnectActiveOwner: "local",
    studifyConnectSettledOwner: "local",
    studifyConnectTransferCount: 0,
    studifyConnectTransferRequestCount: 0,
    studifyConnectRemoteTransportCount: 0,
    studifyLocalFilesPlayRequestCount: 3
  };
  const state = {
    ...baseline,
    studifyMode: "offline",
    navigatorOnline: false,
    studifyOfflineSignalActive: true,
    studifyConnectPolicy: "PreserveRemote",
    studifyConnectHarness: "None",
    studifyLocalFilesPlayRequestCount: 4,
    studifyLocalFilesPlayerItemUri:
      "spotify:local:La%20La%20Land%20Cast:Another%20Day%20Of%20Sun:228"
  };

  assert.equal(
    evaluatePlaybackConnectOwnershipPreserved(baseline, state).pass,
    true
  );
  assert.equal(
    evaluatePlaybackConnectOwnershipPreserved(
      baseline,
      { ...state, studifyConnectTransferCount: 1 }
    ).pass,
    false
  );
  assert.equal(
    evaluatePlaybackConnectOwnershipPreserved(
      baseline,
      { ...state, studifyLocalFilesPlayerItemUri: "spotify:track:remote" }
    ).pass,
    false
  );
});

test("playlist presentation diagnosis proves CSS drift only with intact mappings", async () => {
  const { evaluatePlaylistPresentationDriftDiagnosis } = await import(
    moduleUrl(
      "tests/platform/macos/runner/presentation-diagnostics.mjs"
    )
  );
  const playableRows = Array.from({ length: 5 }, (_, index) => ({
    sourceTrackUri: `spotify:track:Downloaded${index}`,
    hasLocalUri: true,
    mapMethod: "react-uri",
    rowClasses: ["main-trackList-trackListRow", "generated-current-wrapper"],
    legacyDisabledOnRow: false,
    nestedLegacyDisabledCount: 0,
    presentationDescendantCount: 6,
    dimDescendantCount: 6,
    fullyVisible: false,
    matchedStudifyOuterOpacityRuleCount: 1,
    matchedStudifyDescendantOpacityRuleCount: 0,
    matchedSpotifyDimRuleCount: 6
  }));
  const diagnostic = {
    studifyStylePresent: true,
    counts: {
      enhancedRowCount: 30,
      playableRowCount: 5,
      unavailableRowCount: 25,
      fullyVisiblePlayableRowCount: 0,
      adapterFullyVisiblePlayableRowCount: 0,
      playableRowsWithDimDescendants: 5,
      playableRowsWithLegacyDisabledClass: 0,
      playableRowsWithStudifyOuterOpacityRule: 5,
      playableRowsWithStudifyDescendantOpacityRule: 0,
      playableRowsWithSpotifyDimRule: 5
    },
    playableRows,
    generatedSpotifyDimSelectors: [
      ".main-trackList-trackListRow.generated-current-wrapper .generated-inner"
    ]
  };
  const expected = {
    expectedEnhancedRows: 30,
    expectedPlayableRows: 5,
    expectedUnavailableRows: 25
  };

  const diagnosed = evaluatePlaylistPresentationDriftDiagnosis(
    diagnostic,
    expected
  );
  assert.equal(diagnosed.pass, true);
  assert.equal(diagnosed.identitiesIntact, true);
  assert.equal(
    diagnosed.observed.playableRowsWithStudifyDescendantOpacityRule,
    0
  );

  const missingMapping = JSON.parse(JSON.stringify(diagnostic));
  missingMapping.playableRows[0].hasLocalUri = false;
  assert.equal(
    evaluatePlaylistPresentationDriftDiagnosis(missingMapping, expected).pass,
    false
  );

  const legacyFixture = JSON.parse(JSON.stringify(diagnostic));
  legacyFixture.counts.fullyVisiblePlayableRowCount = 5;
  legacyFixture.counts.adapterFullyVisiblePlayableRowCount = 5;
  legacyFixture.counts.playableRowsWithDimDescendants = 0;
  legacyFixture.counts.playableRowsWithLegacyDisabledClass = 5;
  legacyFixture.counts.playableRowsWithStudifyDescendantOpacityRule = 5;
  legacyFixture.counts.playableRowsWithSpotifyDimRule = 0;
  assert.equal(
    evaluatePlaylistPresentationDriftDiagnosis(legacyFixture, expected).pass,
    false
  );

  const virtualizedOfflineMount = JSON.parse(JSON.stringify(diagnostic));
  virtualizedOfflineMount.schemaPlaylist = {
    playlistUri: "spotify:playlist:7pINtMYShAk7PW0rN0D7nf",
    trackCount: 30,
    validatedPlayableCount: 5,
    unavailableCount: 25,
    validatedPlayableSourceUris: playableRows.map((row) => row.sourceTrackUri)
  };
  virtualizedOfflineMount.playableRows = playableRows.slice(0, 2);
  Object.assign(virtualizedOfflineMount.counts, {
    enhancedRowCount: 15,
    playableRowCount: 2,
    unavailableRowCount: 13,
    fullyVisiblePlayableRowCount: 0,
    adapterFullyVisiblePlayableRowCount: 0,
    playableRowsWithDimDescendants: 2,
    playableRowsWithLegacyDisabledClass: 0,
    playableRowsWithStudifyOuterOpacityRule: 2,
    playableRowsWithStudifyDescendantOpacityRule: 0,
    playableRowsWithSpotifyDimRule: 2
  });
  assert.equal(evaluatePlaylistPresentationDriftDiagnosis(
    virtualizedOfflineMount,
    {
      expectedTrackCount: 30,
      expectedPlaylistPlayableRows: 5,
      expectedPlaylistUnavailableRows: 25,
      minimumMountedEnhancedRows: 2,
      minimumMountedPlayableRows: 1,
      minimumMountedUnavailableRows: 1
    }
  ).pass, true);
});

test("playlist presentation restoration proves the macOS rule wins without legacy classes", async () => {
  const {
    evaluatePlaylistPresentationDriftDiagnosis,
    evaluatePlaylistPresentationRestored
  } = await import(moduleUrl(
    "tests/platform/macos/runner/presentation-diagnostics.mjs"
  ));
  const playableRows = Array.from({ length: 2 }, (_, index) => ({
    sourceTrackUri: `spotify:track:Downloaded${index}`,
    hasLocalUri: true,
    mapMethod: "react-uri",
    rowClasses: [
      "main-trackList-trackListRow",
      "generated-current-wrapper"
    ],
    legacyDisabledOnRow: false,
    nestedLegacyDisabledCount: 0,
    presentationDescendantCount: 6,
    dimDescendantCount: 0,
    fullyVisible: true,
    matchedStudifyOuterOpacityRuleCount: 1,
    matchedStudifyDescendantOpacityRuleCount: 6,
    matchedSpotifyDimRuleCount: 6
  }));
  const diagnostic = {
    studifyStylePresent: true,
    schemaPlaylist: {
      trackCount: 30,
      validatedPlayableCount: 5,
      unavailableCount: 25
    },
    counts: {
      enhancedRowCount: 15,
      playableRowCount: 2,
      unavailableRowCount: 13,
      fullyVisiblePlayableRowCount: 2,
      adapterFullyVisiblePlayableRowCount: 2,
      playableRowsWithDimDescendants: 0,
      playableRowsWithLegacyDisabledClass: 0,
      playableRowsWithStudifyOuterOpacityRule: 2,
      playableRowsWithStudifyDescendantOpacityRule: 2,
      playableRowsWithSpotifyDimRule: 2
    },
    playableRows,
    generatedSpotifyDimSelectors: [
      ".main-trackList-trackListRow.generated-current-wrapper .generated-inner"
    ]
  };
  const expected = {
    expectedTrackCount: 30,
    expectedPlaylistPlayableRows: 5,
    expectedPlaylistUnavailableRows: 25,
    minimumMountedEnhancedRows: 2,
    minimumMountedPlayableRows: 1,
    minimumMountedUnavailableRows: 1
  };

  const restored = evaluatePlaylistPresentationRestored(
    diagnostic,
    expected
  );
  assert.equal(restored.pass, true);
  assert.equal(restored.visibilityRestored, true);
  assert.equal(
    restored.observed.playableRowsWithStudifyDescendantOpacityRule,
    2
  );
  assert.equal(
    evaluatePlaylistPresentationDriftDiagnosis(diagnostic, expected).pass,
    false
  );

  const dimmed = JSON.parse(JSON.stringify(diagnostic));
  dimmed.playableRows[0].fullyVisible = false;
  dimmed.playableRows[0].dimDescendantCount = 6;
  dimmed.counts.fullyVisiblePlayableRowCount = 1;
  dimmed.counts.adapterFullyVisiblePlayableRowCount = 1;
  dimmed.counts.playableRowsWithDimDescendants = 1;
  assert.equal(
    evaluatePlaylistPresentationRestored(dimmed, expected).pass,
    false
  );
});

test("playlist presentation capture writes inspectable CSS ownership evidence", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const diagnostic = {
    studifyStylePresent: true,
    counts: {
      enhancedRowCount: 30,
      playableRowCount: 5,
      unavailableRowCount: 25
    },
    playableRows: [],
    generatedSpotifyDimSelectors: []
  };
  const writes = [];
  const context = {
    session: { evaluate: async () => diagnostic },
    artifacts: {
      writeJson(name, value) {
        writes.push({ name, value });
        return `/tmp/${name}`;
      }
    },
    connectivityReports: [],
    snapshots: []
  };
  const result = await createActionRegistry(context)
    .get("capturePlaylistPresentationDiagnostics")({
      file: "playlist-presentation-diagnostics.json",
      expectedEnhancedRows: 30,
      expectedPlayableRows: 5,
      expectedUnavailableRows: 25
    });

  assert.equal(result.success, true);
  assert.equal(result.evidence, "playlist-presentation-diagnostics.json");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].value, diagnostic);
  assert.equal(context.playlistPresentationDiagnostic, diagnostic);
});

test("macOS playback preparation reads backend schema v3 without mutating browser cache", async () => {
  const { prepareMacNativeLocalPlaybackPlan } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  let expression = "";
  const result = await prepareMacNativeLocalPlaybackPlan({
    async evaluate(source) {
      expression = source;
      return {
        success: true,
        action: "prepareMacNativeLocalPlaybackPlan",
        preparedTrackCount: 5
      };
    }
  }, 5, "spotify:playlist:0SyuhUlfpZqeSQHFreDBYX");

  assert.equal(result.success, true);
  assert.match(expression, /__studifyBackendClient/);
  assert.match(expression, /backend\.getLibrary\(\)/);
  assert.match(expression, /__studifyNativeLocalFilesAcceptancePlan/);
  assert.match(expression, /const minimum = 5/);
  assert.match(
    expression,
    /hintedPlaylistUri = "spotify:playlist:0SyuhUlfpZqeSQHFreDBYX"/
  );
  assert.match(expression, /routePlaylistUri/);
  assert.match(expression, /activeLocalUri/);
  assert.match(expression, /selectedTrackIndex/);
  assert.doesNotMatch(expression, /localStorage\.(?:setItem|removeItem|clear)/);
});

test("Mac playback evaluators report precise active and paused presentation mismatches", async () => {
  const {
    evaluateMacPreparedNativeLocalExactPlayback,
    evaluateMacPreparedNativeLocalHeaderPlaybackPaused
  } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const sourceUri = "spotify:track:5kRBzRZmZTXVg8okC7SJFZ";
  const localUri =
    "spotify:local:La+La+Land+Cast:Another+Day+Of+Sun:228";
  const track = {
    sourceUri,
    localUri,
    localPath:
      "/Users/williamxu/Desktop/Spotify/Another Day Of Sun.flac",
    title: "Another Day Of Sun",
    artists: ["La La Land Cast"],
    album: "La La Land",
    artworkIdentity: "artwork/tracks/5kRBzRZmZTXVg8okC7SJFZ.jpg",
    durationMs: 228173,
    isReal: true
  };
  const bundle = {
    plan: {
      tracks: [track],
      selectedTrackIndex: 0
    },
    baseline: {
      route: "/playlist/7pINtMYShAk7PW0rN0D7nf",
      playRequestCount: 9,
      pauseRequestCount: 0,
      resumeRequestCount: 0,
      duplicateSuppressionCount: 4
    },
    state: {
      studifyMode: "offline",
      navigatorOnline: false,
      studifyOfflineSignalActive: true,
      currentRoute: "/playlist/7pINtMYShAk7PW0rN0D7nf",
      studifyLocalFilesPlayerIsPlaying: true,
      studifyLocalFilesPlayerItemUri: localUri,
      studifyLocalFilesContextUri: "spotify:internal:local-files",
      studifyLocalFilesActiveSourceTrackUri: sourceUri,
      studifyLocalFilesActiveLocalUri: localUri,
      studifyLocalFilesValidatedMappings: [{
        sourceUri,
        normalizedPath: track.localPath
      }],
      studifyLocalFilesPlayerItemTitle: track.title,
      studifyLocalFilesPlayerItemArtists: track.artists,
      studifyLocalFilesPlayerItemAlbum: track.album,
      studifyLocalFilesActiveDurationMs: track.durationMs,
      studifyLocalFilesActiveArtworkUrl:
        `http://127.0.0.1/artwork/tracks/${sourceUri.slice(14)}.jpg`,
      spotifyNativeBottomText:
        "Another Day Of Sun La La Land Cast 0:02 3:48",
      spotifyNativeBottomArtworkSrc:
        "spotify:localfileimage:Another%20Day%20Of%20Sun.flac",
      spotifyNativeBottomArtworkNaturalWidth: 1280,
      spotifyNativeBottomArtworkNaturalHeight: 1280,
      studifyLocalFilesPresentationAppliedAt: "1785067499172",
      studifyLocalFilesPlayRequestCount: 10,
      studifyLocalFilesPauseRequestCount: 0,
      studifyLocalFilesResumeRequestCount: 0,
      studifyLocalFilesDuplicateSuppressionCount: 6,
      studifyLocalFilesLastActivationSurface: "row",
      studifyLocalFilesLastActivationRouteBefore:
        "/playlist/7pINtMYShAk7PW0rN0D7nf",
      studifyLocalFilesLastActivationRouteAfter:
        "/playlist/7pINtMYShAk7PW0rN0D7nf",
      studifyNativeLocalPlayingRowCount: 1,
      studifyNativeLocalActiveAccentRowCount: 1,
      studifyNativeLocalActiveRowControlState: "pause",
      studifyLocalFilesPlayerProgressMs: 1800,
      studifyLocalFilesQueueSourceUris: [sourceUri],
      studifyRemoteUrlBlockedByPolicy: true,
      studifyOwnedReplacementSurfaceCount: 0,
      studifyOwnedHtmlAudioCount: 0
    }
  };
  const result = evaluateMacPreparedNativeLocalExactPlayback(bundle, {
    expectedSurface: "row",
    expectedPlayDelta: 1,
    expectedDedupDelta: 2
  });
  assert.equal(result.pass, true);
  assert.deepEqual(result.mismatches, []);

  const impossibleProgress = evaluateMacPreparedNativeLocalExactPlayback({
    ...bundle,
    state: {
      ...bundle.state,
      studifyLocalFilesPlayerProgressMs: Date.now()
    }
  }, {
    expectedSurface: "row",
    expectedPlayDelta: 1,
    expectedDedupDelta: 2
  });
  assert.equal(impossibleProgress.pass, false);
  assert.ok(impossibleProgress.mismatches.includes("progress"));

  const missingArtwork = evaluateMacPreparedNativeLocalExactPlayback({
    ...bundle,
    state: {
      ...bundle.state,
      spotifyNativeBottomArtworkNaturalWidth: 0
    }
  }, {
    expectedSurface: "row",
    expectedPlayDelta: 1,
    expectedDedupDelta: 2
  });
  assert.equal(missingArtwork.pass, false);
  assert.ok(missingArtwork.mismatches.includes("bottomArtworkLoaded"));

  const wrongDedup = evaluateMacPreparedNativeLocalExactPlayback({
    ...bundle,
    state: {
      ...bundle.state,
      studifyLocalFilesDuplicateSuppressionCount: 5
    }
  }, {
    expectedSurface: "row",
    expectedPlayDelta: 1,
    expectedDedupDelta: 2
  });
  assert.equal(wrongDedup.pass, false);
  assert.ok(
    wrongDedup.mismatches.includes("duplicateSuppressionDelta")
  );

  const paused = evaluateMacPreparedNativeLocalHeaderPlaybackPaused({
    ...bundle,
    state: {
      ...bundle.state,
      studifyLocalFilesPlayerIsPlaying: false,
      studifyLocalFilesPauseRequestCount: 1,
      studifyLocalFilesLastActivationSurface: "playlist-header",
      studifyLocalFilesLastTransportAction: "pause",
      studifyNativeLocalPlayingRowCount: 0,
      studifyNativeLocalPausedRowCount: 1,
      studifyNativeLocalActiveRowControlState: "play",
      studifyNativeLocalPlaylistHeaderControlState: "play"
    }
  }, {
    expectedPlayDelta: 1,
    expectedPauseDelta: 1,
    expectedResumeDelta: 0,
    expectedDedupDelta: 2
  });
  assert.equal(paused.pass, true);
  assert.deepEqual(paused.mismatches, []);

  const extraPauseSuppression =
    evaluateMacPreparedNativeLocalHeaderPlaybackPaused({
      ...bundle,
      state: {
        ...bundle.state,
        studifyLocalFilesPlayerIsPlaying: false,
        studifyLocalFilesPauseRequestCount: 1,
        studifyLocalFilesDuplicateSuppressionCount: 7,
        studifyLocalFilesLastActivationSurface: "playlist-header",
        studifyLocalFilesLastTransportAction: "pause",
        studifyNativeLocalPlayingRowCount: 0,
        studifyNativeLocalPausedRowCount: 1,
        studifyNativeLocalActiveRowControlState: "play",
        studifyNativeLocalPlaylistHeaderControlState: "play"
      }
    }, {
      expectedPlayDelta: 1,
      expectedPauseDelta: 1,
      expectedResumeDelta: 0,
      expectedDedupDelta: 2
    });
  assert.equal(extraPauseSuppression.pass, false);
  assert.ok(
    extraPauseSuppression.mismatches.includes(
      "duplicateSuppressionDelta"
    )
  );

  const wrongHeader = evaluateMacPreparedNativeLocalHeaderPlaybackPaused({
    ...bundle,
    state: {
      ...bundle.state,
      studifyLocalFilesPlayerIsPlaying: false,
      studifyLocalFilesPauseRequestCount: 1,
      studifyLocalFilesLastActivationSurface: "playlist-header",
      studifyLocalFilesLastTransportAction: "pause",
      studifyNativeLocalPlayingRowCount: 0,
      studifyNativeLocalPausedRowCount: 1,
      studifyNativeLocalActiveRowControlState: "play",
      studifyNativeLocalPlaylistHeaderControlState: "pause"
    }
  }, {
    expectedPlayDelta: 1,
    expectedPauseDelta: 1,
    expectedResumeDelta: 0,
    expectedDedupDelta: 2
  });
  assert.equal(wrongHeader.pass, false);
  assert.ok(wrongHeader.mismatches.includes("headerControlPlay"));
});

test("live opacity diagnostic discovers generated selectors without pinning their hash", async () => {
  const { DIAGNOSTIC_EXPRESSION } = await import(
    moduleUrl(
      "tests/platform/macos/runner/presentation-diagnostics.mjs"
    )
  );

  assert.match(DIAGNOSTIC_EXPRESSION, /document\.styleSheets/);
  assert.match(DIAGNOSTIC_EXPRESSION, /getComputedStyle/);
  assert.match(DIAGNOSTIC_EXPRESSION, /main-trackList-disabled/);
  assert.match(DIAGNOSTIC_EXPRESSION, /ancestorPath/);
  assert.match(DIAGNOSTIC_EXPRESSION, /matchedPlayableDescendantCount/);
  assert.doesNotMatch(DIAGNOSTIC_EXPRESSION, /UmAgXoqvtCcFGNtZ/);
});

test("macOS runner reinstalls exact semantic source for every persistent renderer attachment", async () => {
  const { installSemanticRuntime } = await import(
    moduleUrl("tests/platform/macos/runner/semantic-runtime.mjs")
  );
  const expressions = [];
  const session = {
    async evaluate(expression) {
      expressions.push(expression);
      return { success: true, status: "installed", version: "test" };
    }
  };

  await installSemanticRuntime(
    session,
    path.resolve(root, "tests/platform")
  );

  assert.equal(expressions.length, 3);
  assert.match(expressions[0], /window\.__studifySemanticModules = \{\}/);
  assert.match(expressions[0], /delete window\.__studifySemanticRuntime/);
  assert.match(expressions[1], /window\.__studifyComponentRegistry/);
  assert.match(expressions[2], /installStudifySemanticStateProbe/);
});

test("macOS semantic projection retains downloaded-row visual diagnostics", async () => {
  const { projectSemanticState } = await import(
    moduleUrl("tests/platform/macos/runner/semantic-runtime.mjs")
  );
  const state = projectSemanticState({
    studifyNativeEnhancedRowCount: 30,
    studifyNativeLocalVisibleRowCount: 30,
    studifyNativeLocalPlayableRowCount: 5,
    studifyNativeLocalUnavailableRowCount: 25,
    studifyNativeLocalFullyVisiblePlayableRowCount: 0,
    studifyNativeLocalAdapterFullyVisiblePlayableRowCount: 0,
    studifyNativeLocalDimUnavailableRowCount: 25,
    studifyNativeLocalInertUnavailableRowCount: 25,
    studifyNativeLocalPlaylistHeaderControlCount: 1,
    studifyNativeLocalPlaylistHeaderControlState: "play",
    studifyNativeLocalPlayingRowCount: 0,
    studifyNativeLocalPausedRowCount: 1,
    studifyNativeLocalActiveAccentRowCount: 1,
    studifyNativeLocalActiveRowControlState: "play",
    studifyLocalFilesPlayerItemUri:
      "spotify:local:La%20La%20Land%20Cast:Another%20Day%20Of%20Sun:228",
    studifyLocalFilesPlayerItemTitle: "Another Day Of Sun",
    studifyLocalFilesPlayerItemArtists: ["La La Land Cast"],
    studifyLocalFilesPlayerItemAlbum:
      "La La Land (Original Motion Picture Soundtrack)",
    studifyLocalFilesPlayerItemDurationMs: 228173,
    studifyLocalFilesPlayerProgressMs: 1800,
    studifyLocalFilesPlayerIsPlaying: true,
    studifyLocalFilesContextUri: "spotify:internal:local-files",
    studifyLocalFilesActivePlaylistUri:
      "spotify:playlist:7pINtMYShAk7PW0rN0D7nf",
    studifyLocalFilesActiveSourceTrackUri:
      "spotify:track:5kRBzRZmZTXVg8okC7SJFZ",
    studifyLocalFilesActiveLocalUri:
      "spotify:local:La%20La%20Land%20Cast:Another%20Day%20Of%20Sun:228",
    studifyLocalFilesLastActivationSurface: "row",
    studifyLocalFilesLastTransportAction: "pause",
    studifyLocalFilesLastActivationRouteBefore:
      "/playlist/7pINtMYShAk7PW0rN0D7nf",
    studifyLocalFilesLastActivationRouteAfter:
      "/playlist/7pINtMYShAk7PW0rN0D7nf",
    studifyLocalFilesPlayerAvailabilityRestriction: "",
    studifyLocalFilesPresentationAppliedAt: "2026-07-26T11:54:49.000Z",
    studifyLocalFilesQueueSourceUris: [
      "spotify:track:5kRBzRZmZTXVg8okC7SJFZ"
    ],
    studifyLocalFilesActiveDurationMs: 228173,
    studifyLocalFilesActiveArtworkIdentity:
      "artwork/tracks/5kRBzRZmZTXVg8okC7SJFZ.jpg",
    studifyLocalFilesActiveArtworkUrl:
      "http://127.0.0.1:43879/media-cache/artwork/tracks/5kRBzRZmZTXVg8okC7SJFZ.jpg",
    spotifyNativeBottomTitle: "Another Day Of Sun",
    spotifyNativeBottomArtist: "La La Land Cast",
    spotifyNativeBottomArtworkSrc:
      "spotify:localfileimage:Another%20Day%20Of%20Sun.flac",
    spotifyNativeBottomArtworkNaturalWidth: 1280,
    spotifyNativeBottomArtworkNaturalHeight: 1280,
    spotifyNativeShuffleControlCount: 1,
    spotifyNativeShuffleState: "off",
    spotifyNativeRepeatControlCount: 1,
    spotifyNativeRepeatState: "context",
    spotifyNativeRepeatAria: "Enable repeat one",
    spotifyNativeRepeatChecked: "true",
    studifyLocalFilesDuplicateSuppressionCount: 0,
    studifyOwnedHtmlAudioCount: 0,
    studifyLocalFilesCurrentPlaylistUri: "spotify:playlist:7pINtMYShAk7PW0rN0D7nf",
    studifyLocalFilesCurrentTrackCount: 30
  });

  assert.equal(state.studifyNativeLocalFullyVisiblePlayableRowCount, 0);
  assert.equal(
    state.studifyNativeLocalAdapterFullyVisiblePlayableRowCount,
    0
  );
  assert.equal(state.studifyNativeLocalDimUnavailableRowCount, 25);
  assert.equal(state.studifyNativeLocalPlaylistHeaderControlCount, 1);
  assert.equal(state.studifyNativeLocalPausedRowCount, 1);
  assert.equal(state.studifyNativeLocalActiveAccentRowCount, 1);
  assert.equal(state.studifyNativeLocalActiveRowControlState, "play");
  assert.equal(
    state.studifyLocalFilesCurrentPlaylistUri,
    "spotify:playlist:7pINtMYShAk7PW0rN0D7nf"
  );
  assert.equal(state.studifyLocalFilesPlayerIsPlaying, true);
  assert.equal(
    state.studifyLocalFilesPlayerItemTitle,
    "Another Day Of Sun"
  );
  assert.deepEqual(
    state.studifyLocalFilesPlayerItemArtists,
    ["La La Land Cast"]
  );
  assert.equal(state.studifyLocalFilesPlayerProgressMs, 1800);
  assert.equal(
    state.studifyLocalFilesContextUri,
    "spotify:internal:local-files"
  );
  assert.equal(state.spotifyNativeBottomTitle, "Another Day Of Sun");
  assert.equal(state.spotifyNativeBottomArtworkNaturalWidth, 1280);
  assert.equal(state.spotifyNativeRepeatControlCount, 1);
  assert.equal(state.spotifyNativeRepeatState, "context");
  assert.equal(state.spotifyNativeRepeatChecked, "true");
  assert.equal(state.spotifyNativeShuffleState, "off");
  assert.equal(
    state.studifyLocalFilesLastTransportAction,
    "pause"
  );
  assert.equal(
    state.studifyLocalFilesLastActivationRouteAfter,
    "/playlist/7pINtMYShAk7PW0rN0D7nf"
  );
  assert.equal(state.studifyLocalFilesPresentationAppliedAt.length > 0, true);
  assert.equal(state.studifyOwnedHtmlAudioCount, 0);
  assert.equal(
    state.studifyLocalFilesActiveSourceTrackUri,
    "spotify:track:5kRBzRZmZTXVg8okC7SJFZ"
  );
  assert.equal(state.studifyLocalFilesLastActivationSurface, "row");
});

test("macOS live readiness requires a native no-drag toggle hit target", () => {
  const source = read("tests/platform/macos/runner/semantic-runtime.mjs");

  assert.match(source, /toggleNoDrag/);
  assert.match(source, /getPropertyValue\\?\("-webkit-app-region"\)|getPropertyValue\("-webkit-app-region"\)/);
  assert.match(source, /readiness\.toggleVisible && readiness\.toggleNoDrag/);
});

test("read-only Mac toggle probe reports native hit-target and screen location", () => {
  const source = read("scripts/macos/probe-studify-toggle.mjs");

  assert.match(source, /webkitAppRegion/);
  assert.match(source, /overlappingDragRegions/);
  assert.match(source, /estimatedScreenCenter/);
  assert.match(source, /if \(\$\{JSON\.stringify\(action\)\} === "click"\)/);
  assert.doesNotMatch(
    source,
    /if \(\$\{JSON\.stringify\(action\)\} === "inspect"\)[\s\S]{0,120}(?:click|toggleStudifyMode)/
  );
});

test("offline stability assertion rejects any transient rebound", async () => {
  const { observeStableState } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  let clock = 0;
  const states = ["offline", "offline", "online"];
  const result = await observeStableState(
    async () => ({
      studifyMode: states.shift() || "offline",
      navigatorOnline: false,
      studifyOfflineSignalActive: true
    }),
    (state) => state.studifyMode === "offline",
    {
      durationMs: 200,
      intervalMs: 100,
      now: () => clock,
      wait: async (milliseconds) => { clock += milliseconds; }
    }
  );

  assert.equal(result.pass, false);
  assert.equal(result.sampleCount, 3);
  assert.equal(result.elapsedMs, 200);
  assert.equal(result.state.studifyMode, "online");
});

test("macOS onboarding keeps runner contracts in its focused gate", () => {
  const onboardingScript = read("scripts/macos/onboard-studify-agent.sh");

  assert.match(onboardingScript, /studify-macos-runner-contract\.test\.js/);
});

test("artifact writer produces machine-readable output and redacts secrets", async () => {
  const {
    ArtifactWriter,
    buildEvidenceReport,
    buildSpecializedEvidenceReports
  } = await import(
    moduleUrl("tests/platform/macos/runner/artifacts.mjs")
  );
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "studify-macos-artifacts-"));
  const writer = new ArtifactWriter(directory);
  writer.writeJson("flow-summary.json", {
    status: "passed",
    rowClasses: ["main-trackList-trackListRow", "generated-current-wrapper"],
    accessToken: "private-value",
    authorization: "Bearer private-value"
  });
  const written = JSON.parse(fs.readFileSync(
    path.join(directory, "flow-summary.json"),
    "utf8"
  ));

  assert.equal(written.status, "passed");
  assert.deepEqual(
    written.rowClasses,
    ["main-trackList-trackListRow", "generated-current-wrapper"]
  );
  assert.equal(written.accessToken, "[redacted]");
  assert.equal(written.authorization, "[redacted]");

  const report = buildEvidenceReport({
    startedAt: "2026-07-26T00:00:00.000Z",
    flowId: "macos-native-offline-home",
    artifactDirectory: directory,
    expectedFingerprint: "fingerprint",
    profile: "default",
    port: 9223,
    target: { title: "Spotify" },
    git: { branch: "codex/macos-spotx-bash-testing", commit: "commit", dirty: true },
    environment: {},
    library: {}
  }, {
    status: "passed",
    steps: [],
    artifacts: ["flow-summary.json"]
  });
  for (const heading of [
    "## Setup",
    "## Execution",
    "## Required contract results",
    "## Artifacts",
    "## Result",
    "## Changes made",
    "## Next action"
  ]) {
    assert.match(report, new RegExp(heading));
  }

  const specialized = buildSpecializedEvidenceReports("macos-playback", [
    {
      name: "exact playback",
      status: "passed",
      result: {
        assertion: "macosPreparedNativeLocalExactPlayback",
        checks: { sourceIdentity: true },
        mismatches: []
      }
    },
    {
      name: "Connect preserved",
      status: "passed",
      result: {
        assertion: "playbackConnectOwnershipPreserved",
        mismatches: []
      }
    }
  ]);
  assert.deepEqual(
    Object.keys(specialized).sort(),
    ["connect-report.json", "native-local-files-report.json"]
  );
  assert.equal(
    specialized["native-local-files-report.json"].verdicts[0]
      .verdict.assertion,
    "macosPreparedNativeLocalExactPlayback"
  );
  assert.equal(
    specialized["connect-report.json"].verdicts[0].verdict.assertion,
    "playbackConnectOwnershipPreserved"
  );
});

test("specialized playback verdicts merge into the detailed native report", async () => {
  const {
    ArtifactWriter,
    buildSpecializedEvidenceReports
  } = await import(
    moduleUrl("tests/platform/macos/runner/artifacts.mjs")
  );
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "studify-macos-report-merge-")
  );
  const writer = new ArtifactWriter(directory);
  const specialized = buildSpecializedEvidenceReports("macos-playback", [{
    name: "exact playback",
    status: "passed",
    result: {
      assertion: "macosPreparedNativeLocalExactPlayback",
      checks: { sourceIdentity: true },
      mismatches: []
    }
  }]);
  writer.writeJson("native-local-files-report.json", {
    schemaVersion: 1,
    flowId: "macos-playback",
    player: {
      uri: "spotify:local:artist:album:title:180",
      progressMs: 12_345
    },
    localFiles: {
      activeSourceTrackUri: "spotify:track:source",
      activeLocalUri: "spotify:local:artist:album:title:180"
    }
  });
  writer.mergeJson(
    "native-local-files-report.json",
    specialized["native-local-files-report.json"]
  );
  const mergedPlayback = JSON.parse(fs.readFileSync(
    path.join(directory, "native-local-files-report.json"),
    "utf8"
  ));
  assert.equal(mergedPlayback.player.progressMs, 12_345);
  assert.equal(
    mergedPlayback.localFiles.activeSourceTrackUri,
    "spotify:track:source"
  );
  assert.equal(
    mergedPlayback.verdicts[0].verdict.assertion,
    "macosPreparedNativeLocalExactPlayback"
  );
});

test("strict evidence completeness blocks only otherwise-passed runs", async () => {
  const {
    evaluateStrictEvidenceCompleteness,
    requiredEvidenceNamesForFlow
  } = await import(
    moduleUrl("tests/platform/macos/runner/artifacts.mjs")
  );
  const strictPlaybackFlow = JSON.parse(read(
    "tests/platform/macos/flows/macos-native-offline-playlist-downloads.json"
  ));
  const required = requiredEvidenceNamesForFlow(strictPlaybackFlow);
  for (const name of [
    "run-metadata.json",
    "flow-summary.json",
    "before.png",
    "after-action.png",
    "final-state.json",
    "connectivity-report.json",
    "native-local-files-report.json",
    "playing.png",
    "connect-report.json"
  ]) {
    assert.ok(required.includes(name), name);
  }
  const complete = evaluateStrictEvidenceCompleteness(
    strictPlaybackFlow,
    "passed",
    required
  );
  assert.equal(complete.applies, true);
  assert.equal(complete.pass, true);
  const incomplete = evaluateStrictEvidenceCompleteness(
    strictPlaybackFlow,
    "passed",
    required.filter((name) => name !== "playing.png")
  );
  assert.equal(incomplete.pass, false);
  assert.deepEqual(incomplete.missing, ["playing.png"]);
  const earlyFailure = evaluateStrictEvidenceCompleteness(
    strictPlaybackFlow,
    "feature-failed",
    ["run-metadata.json", "flow-summary.json"]
  );
  assert.equal(earlyFailure.applies, false);
  assert.equal(earlyFailure.pass, true);
  assert.deepEqual(earlyFailure.missing, []);
  assert.match(
    read("tests/platform/macos/runner/run-flow.mjs"),
    /strict evidence completeness/
  );
});

test("connectivity artifacts omit raw device and playback identities", async () => {
  const { sanitizeConnectivityReport } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const sanitized = sanitizeConnectivityReport({
    schemaVersion: 1,
    mode: "offline",
    requestBlockingChecks: {
      remoteFetch: { blocked: true },
      localFetch: { reachable: true, status: 200 }
    },
    connect: {
      activeOwner: "local",
      transferCount: 0,
      local: { deviceId: "private-device", playbackId: "private-playback" }
    },
    localFiles: {
      activeSourceTrackUri: "spotify:track:private",
      queueSourceUris: ["spotify:track:private"]
    }
  });
  const source = JSON.stringify(sanitized);

  assert.equal(sanitized.connect.activeOwner, "local");
  assert.doesNotMatch(source, /private-device|private-playback|spotify:track:private/);
});

test("runner preserves an early strict-flow summary when CDP is unreachable", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "studify-macos-runner-"));
  const runner = path.resolve(
    root,
    "tests/platform/macos/runner/run-flow.mjs"
  );
  const result = spawnSync(process.execPath, [
    runner,
    "--flow", "macos-native-offline-home",
    "--port", "1",
    "--expected-fingerprint", "test-fingerprint",
    "--artifacts-dir", directory
  ], {
    cwd: root,
    encoding: "utf8",
    timeout: 10_000
  });
  const summary = JSON.parse(fs.readFileSync(
    path.join(directory, "flow-summary.json"),
    "utf8"
  ));
  const metadata = JSON.parse(fs.readFileSync(
    path.join(directory, "run-metadata.json"),
    "utf8"
  ));

  assert.equal(result.status, 2);
  assert.equal(summary.status, "infrastructure-blocked");
  assert.equal(summary.exitCode, 2);
  assert.ok(summary.steps.some((step) => step.status === "infrastructure-blocked"));
  assert.equal(
    summary.steps.some((step) => step.name === "strict evidence completeness"),
    false
  );
  assert.deepEqual(summary.steps.map((step) => step.index), [1]);
  assert.equal(metadata.expectedFingerprint, "test-fingerprint");
  assert.ok(fs.existsSync(path.join(directory, "run-metadata.json")));
  assert.ok(fs.existsSync(path.join(directory, "final-state.json")));
  assert.ok(fs.existsSync(path.join(directory, "REPORT.md")));
});

test("flow summary indexes remain sequential across lifecycle and flow steps", async () => {
  const { reindexSteps } = await import(
    moduleUrl("tests/platform/macos/runner/run-flow.mjs")
  );
  const steps = [
    { index: 1, name: "attach" },
    { index: 2, name: "setup" },
    { index: 1, name: "flow step" },
    { index: 4, name: "cleanup" }
  ];

  reindexSteps(steps);

  assert.deepEqual(steps.map((step) => step.index), [1, 2, 3, 4]);
});
