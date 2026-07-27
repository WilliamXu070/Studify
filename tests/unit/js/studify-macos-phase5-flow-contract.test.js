const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const vm = require("node:vm");

const root = process.cwd();
const moduleUrl = (relativePath) =>
  pathToFileURL(path.resolve(root, relativePath)).href;
const flowPath = (id) => path.resolve(
  root,
  "tests/platform/macos/flows",
  `${id}.json`
);
const readFlow = (id) => JSON.parse(
  fs.readFileSync(flowPath(id), "utf8")
);

const flowIds = [
  "macos-native-local-files-controls",
  "macos-native-local-files-repeat-modes",
  "macos-native-local-files-playing-presentation",
  "macos-native-local-files-origin-context"
];

const actionIndex = (flow, predicate) =>
  flow.actions.findIndex(predicate);

const offlineToggleIndex = (flow) => actionIndex(flow, (step) =>
  step.type === "realClick" &&
  step.selector === "[data-studify-mode-toggle]" &&
  /Offline toggle/.test(step.name)
);

const onlineToggleIndex = (flow) => actionIndex(flow, (step) =>
  step.type === "realClick" &&
  step.selector === "[data-studify-mode-toggle]" &&
  /Online toggle/.test(step.name)
);

test("strict Phase 5 Mac regressions start online, reproduce only Offline, and clean up online", () => {
  for (const id of flowIds) {
    const flow = readFlow(id);
    const offlineIndex = offlineToggleIndex(flow);
    const offlineReadyIndex = actionIndex(flow, (step) =>
      step.assert === "nativeSpotifyConnectivityOffline"
    );
    const offlinePlaylistIndex = actionIndex(flow, (step) =>
      step.type === "realClickUntilRoute"
    );
    const diagnosticIndex = actionIndex(flow, (step) =>
      step.action === "captureNativeLocalFilesDiagnostics"
    );
    const offlineReportIndex = actionIndex(flow, (step) =>
      step.action === "captureConnectivityReport" &&
      /^macos-offline-/.test(String(step.label || ""))
    );
    const onlineIndex = onlineToggleIndex(flow);
    const onlineReadyIndex = actionIndex(flow, (step) =>
      step.assert === "nativeSpotifyConnectivityOnline"
    );
    const onlineReportIndex = actionIndex(flow, (step) =>
      step.action === "captureConnectivityReport" &&
      /^macos-online-/.test(String(step.label || ""))
    );

    assert.equal(flow.id, id);
    assert.equal(flow.metadata.phase, 5);
    assert.equal(flow.metadata.runtimeMode, "online");
    assert.equal(flow.metadata.strict, true);
    assert.equal(flow.metadata.diagnostic, true);
    assert.equal(flow.actions[0].assert, "runnerReady");
    assert.equal(flow.actions[1].assert, "spotifyOnlineReady");
    assert.ok(offlineIndex >= 0, `${id}: Offline pointer toggle`);
    assert.ok(offlineReadyIndex > offlineIndex, `${id}: Offline readiness`);
    assert.ok(
      offlinePlaylistIndex > offlineReadyIndex,
      `${id}: playlist opens only after Offline`
    );
    assert.ok(
      diagnosticIndex > offlinePlaylistIndex,
      `${id}: diagnostic captured after Offline reproduction`
    );
    assert.match(
      String(flow.actions[diagnosticIndex].file || ""),
      /\.json$/,
      `${id}: machine-readable diagnostic`
    );
    assert.ok(
      offlineReportIndex > diagnosticIndex,
      `${id}: Offline connectivity report follows feature evidence`
    );
    assert.ok(onlineIndex > offlineReportIndex, `${id}: deliberate cleanup`);
    assert.ok(onlineReadyIndex > onlineIndex, `${id}: online recovery assertion`);
    assert.ok(
      onlineReportIndex > onlineReadyIndex,
      `${id}: online recovery report`
    );
    assert.ok(
      flow.actions.some((step) => step.file === "playing.png"),
      `${id}: required playback screenshot`
    );
    assert.ok(
      flow.actions.some((step) => step.file === "after-action.png"),
      `${id}: required post-action screenshot`
    );
    assert.ok(
      flow.actions.some((step) =>
        step.assert === "noStudifyOwnedOfflineSurface"
      ),
      `${id}: no replacement surface assertion`
    );
  }
});

test("Phase 5 visible interactions are named as real pointer or drag actions", () => {
  const forbidden = new Set([
    "clickSpotifyNativeBottomControl",
    "clickSpotifyNativeNext",
    "setSpotifyNativeRepeatState",
    "seekSpotifyNativePlaybackNearEnd",
    "advanceSpotifyNativeQueueToEnd"
  ]);

  for (const id of flowIds) {
    const flow = readFlow(id);
    const source = JSON.stringify(flow);
    assert.doesNotMatch(source, /button\.click\s*\(/);
    assert.doesNotMatch(source, /PowerShell|windowsMediaSession|hostAction/i);

    for (const step of flow.actions) {
      const identity = String(step.action || step.type || "");
      assert.equal(
        forbidden.has(identity),
        false,
        `${id}: synthetic interaction ${identity} is forbidden`
      );
      if (
        step.control ||
        identity.includes("PreparedNativeLocalTrack") ||
        identity.includes("PreparedNativeQueueToEnd") ||
        identity.includes("SpotifyNativeProgress")
      ) {
        assert.match(
          identity,
          /^real(?:Click|DoubleClick|Hover|Drag|Advance)/,
          `${id}: ${identity} must advertise its real input path`
        );
        assert.equal(
          step.strictTarget,
          true,
          `${id}: ${identity} must require an exact visible hit target`
        );
      }
    }
  }
});

test("Phase 5 normalizes restored playlist virtualization with real CDP wheel input", () => {
  for (const id of flowIds) {
    const flow = readFlow(id);
    const playlistReadyIndex = actionIndex(flow, (step) =>
      step.assert === "nativeSpotifyPlaylistConnectivityOffline"
    );
    const wheelIndex = actionIndex(flow, (step) =>
      step.action === "realScrollSpotifyMainViewToTop"
    );
    const firstRowVerdictIndex = actionIndex(flow, (step) =>
      [
        "downloadedPlaylistRowsClassified",
        "macosDownloadedPlaylistRowsVisible"
      ].includes(step.assert)
    );
    const wheel = flow.actions[wheelIndex];

    assert.ok(wheelIndex > playlistReadyIndex, `${id}: wheel after route`);
    assert.ok(
      wheelIndex < firstRowVerdictIndex,
      `${id}: wheel before row verdict`
    );
    assert.equal(wheel.maximumWheels, 12);
    assert.equal(wheel.wheelDeltaY, 1200);
  }

  const inputSource = fs.readFileSync(
    path.resolve(root, "tests/platform/macos/runner/input.mjs"),
    "utf8"
  );
  assert.match(inputSource, /type: "mouseWheel"/);
  assert.match(inputSource, /cdp-coordinate-pointer-wheel/);
  assert.doesNotMatch(inputSource, /\.scrollTop\s*=/);
  assert.doesNotMatch(inputSource, /\.scrollTo\s*\(/);
});

test("controls flow reproduces post-Next row selection and measures UI responsiveness", () => {
  const flow = readFlow("macos-native-local-files-controls");
  const preparation = flow.actions.find((step) =>
    step.action === "prepareMacNativeLocalPlaybackPlan"
  );
  const offlineReadyIndex = actionIndex(flow, (step) =>
    step.assert === "nativeSpotifyConnectivityOffline"
  );
  const firstHeaderControl = actionIndex(flow, (step) =>
    step.action === "realClickSpotifyNativePlaylistHeaderControl"
  );
  const firstBottomControl = actionIndex(flow, (step) =>
    step.action === "realClickSpotifyNativeBottomControl"
  );
  const nextIndex = actionIndex(flow, (step) =>
    step.action === "realClickSpotifyNativeBottomControl" &&
    step.control === "next"
  );
  const rowAfterNextIndex = actionIndex(flow, (step) =>
    step.action === "realDoubleClickPreparedNativeLocalTrack" &&
    /after native Next/.test(step.name)
  );
  const exactRowIndex = flow.actions.findIndex((step, index) =>
    index > rowAfterNextIndex &&
    step.assert === "macosPreparedNativeLocalExactPlayback"
  );
  const rowLatencyIndex = actionIndex(flow, (step) =>
    step.assert === "macosNativeControlTransitionResponsive" &&
    step.label === "prepared-row-after-next"
  );

  assert.ok(firstHeaderControl > offlineReadyIndex);
  assert.equal(
    preparation.playlistUri,
    "spotify:playlist:7pINtMYShAk7PW0rN0D7nf"
  );
  assert.ok(firstBottomControl > offlineReadyIndex);
  assert.ok(nextIndex > firstBottomControl);
  assert.ok(rowAfterNextIndex > nextIndex);
  assert.ok(exactRowIndex > rowAfterNextIndex);
  assert.ok(rowLatencyIndex > exactRowIndex);
  assert.ok(flow.actions.some((step) =>
    step.assert === "macosNativeBottomQueueReturned"
  ));
  assert.ok(flow.actions.some((step) =>
    step.assert === "macosNativeShuffleQueueRemainsDownloaded"
  ));
  const strictDedupAssertions = flow.actions.filter((step) =>
    [
      "macosPreparedNativeLocalExactPlayback",
      "macosPreparedNativeLocalHeaderPlaybackPaused",
      "macosPreparedNativeLocalHeaderPlaybackResumed",
      "macosPreparedNativeLocalExactPaused",
      "macosPreparedNativeLocalExactResumed"
    ].includes(step.assert)
  );
  assert.equal(strictDedupAssertions.length, 6);
  assert.deepEqual(
    strictDedupAssertions.map((step) => step.expectedDedupDelta),
    [2, 2, 2, 2, 2, 2],
    "each real row double-click has exactly two safe gesture suppressions, and controls add none"
  );
  const bottomPause = flow.actions.find((step) =>
    step.assert === "macosPreparedNativeLocalExactPaused"
  );
  const bottomResume = flow.actions.find((step) =>
    step.assert === "macosPreparedNativeLocalExactResumed"
  );
  const bottomPlayAction = flow.actions.find((step) =>
    step.action === "realClickSpotifyNativeBottomControl" &&
    step.control === "playPause" &&
    /bottom Play/.test(step.name)
  );
  assert.deepEqual(
    [
      bottomPause.expectedPauseDelta,
      bottomPause.expectedResumeDelta,
      bottomResume.expectedPauseDelta,
      bottomResume.expectedResumeDelta
    ],
    [1, 1, 1, 1],
    "Spotify-owned bottom controls must not issue helper pause/resume requests"
  );
  assert.equal(bottomPlayAction.minimumPreviousInputGapMs, 450);
  const actionSource = fs.readFileSync(
    path.resolve(root, "tests/platform/macos/runner/actions.mjs"),
    "utf8"
  );
  assert.match(actionSource, /minimumPreviousInputGapMs/);
  assert.match(actionSource, /if \(inputGapWaitMs > 0\) await delay/);
  assert.match(
    actionSource,
    /const SPOTIFY_NATIVE_BOTTOM_ROOT_SELECTORS = \[/
  );
  assert.match(
    actionSource,
    /const selector = nativeBottomControlSelector\(kind\)/
  );
  assert.match(actionSource, /\.Root__now-playing-bar/);
});

test("Mac playback planning prefers the explicit or mounted route over stale adapter state", () => {
  const source = fs.readFileSync(
    path.resolve(root, "tests/platform/macos/runner/actions.mjs"),
    "utf8"
  );
  assert.match(
    source,
    /const playlistUri = String\(\s*hintedPlaylistUri \|\|\s*routePlaylistUri \|\|\s*state && state\.currentPlaylistUri/
  );
  assert.match(
    source,
    /step\.playlistUri \|\|\s*context\.activeProfilePlaylist/
  );
});

test("native queue navigation resolves the dynamic prepared offset and settled owner", async () => {
  const { pathToFileURL } = require("node:url");
  const {
    evaluateMacNativeQueueNavigation,
    evaluateMacNativeShuffleState,
    evaluateMacNativeRepeatState,
    evaluateMacNativeQueueAtPreparedEnd
  } = await import(
    pathToFileURL(path.resolve(
      root,
      "tests/platform/macos/runner/assertions.mjs"
    )).href
  );
  const tracks = [0, 1, 2].map((index) => ({
    sourceUri: `spotify:track:${String(index).padStart(22, "0")}`,
    localUri: `spotify:local:artist:album:track-${index}:180`,
    isReal: true
  }));
  const expected = tracks[2];
  const bundle = {
    state: {
      studifyMode: "offline",
      navigatorOnline: false,
      studifyOfflineSignalActive: true,
      currentRoute: "/playlist/test",
      studifyNativeLocalPlayingRowCount: 1,
      studifyNativeLocalActiveAccentRowCount: 1,
      studifyNativeLocalActiveRowControlState: "pause"
    },
    plan: {
      selectedTrackIndex: 1,
      tracks
    },
    baseline: {
      route: "/playlist/test",
      playRequestCount: 5
    },
    adapter: {
      activeSourceTrackUri: expected.sourceUri,
      activeLocalUri: expected.localUri,
      queueSourceUris: tracks.map((track) => track.sourceUri),
      playRequestCount: 6,
      lastActivationFailureReason: "",
      lastFailureReason: ""
    },
    player: {
      uri: expected.localUri,
      contextUri: "spotify:internal:local-files",
      playbackId: "playback-next",
      sessionId: "session-next",
      playing: true
    },
    connect: {
      activeOwner: "local",
      settledOwner: "local",
      transferCount: 0,
      transferRequestCount: 0,
      lastFailureReason: "",
      localOwnerToken: {
        playbackId: "playback-next",
        sessionId: "session-next",
        allowedLocalUris: tracks.map((track) => track.localUri)
      }
    }
  };
  const action = {
    control: "next",
    pointerInput: "cdp-coordinate-pointer",
    runtimeBefore: {
      localFiles: {
        playRequestCount: 6
      }
    },
    before: {
      localFiles: {
        playRequestCount: 6
      }
    }
  };
  const result = evaluateMacNativeQueueNavigation(
    bundle,
    {
      expectedPreparedOffset: 1,
      expectedPlayDelta: 1
    },
    action,
    {
      assertion: "macosNativeBottomQueueAdvanced",
      control: "next"
    }
  );

  assert.equal(result.pass, true);
  assert.equal(result.observed.expectedIndex, 2);
  assert.equal(result.observed.queueStartDelta, 0);

  const staleFixedIndex = evaluateMacNativeQueueNavigation(
    {
      ...bundle,
      adapter: {
        ...bundle.adapter,
        activeSourceTrackUri: tracks[1].sourceUri,
        activeLocalUri: tracks[1].localUri
      },
      player: {
        ...bundle.player,
        uri: tracks[1].localUri
      }
    },
    {
      expectedPreparedOffset: 1,
      expectedPlayDelta: 1
    },
    action,
    { control: "next" }
  );
  assert.equal(staleFixedIndex.pass, false);
  assert.ok(
    staleFixedIndex.mismatches.includes("exactSourceIdentity")
  );

  const shuffleAction = {
    ...action,
    control: "shuffle",
    before: {
      count: 1,
      state: "off",
      label: "enable shuffle",
      checked: "false"
    }
  };
  const shuffleEnabled = evaluateMacNativeShuffleState(
    {
      ...bundle,
      shuffle: {
        count: 1,
        state: "on",
        label: "disable shuffle",
        checked: "true"
      }
    },
    { expectedPlayDelta: 1 },
    shuffleAction,
    "on",
    { control: "shuffle" }
  );
  assert.equal(shuffleEnabled.pass, true);
  assert.equal(shuffleEnabled.observed.queueStartDelta, 0);

  const ambiguousShuffle = evaluateMacNativeShuffleState(
    {
      ...bundle,
      shuffle: {
        count: 2,
        state: "unknown",
        label: "",
        checked: ""
      }
    },
    { expectedPlayDelta: 1 },
    shuffleAction,
    "on",
    { control: "shuffle" }
  );
  assert.equal(ambiguousShuffle.pass, false);
  assert.ok(
    ambiguousShuffle.mismatches.includes("exactNativeShuffleState")
  );

  const repeatOff = evaluateMacNativeRepeatState(
    {
      ...bundle,
      repeat: {
        count: 1,
        state: "off",
        label: "enable repeat",
        checked: "false"
      }
    },
    { expectedPlayDelta: 1 },
    {
      targetState: "off",
      before: { state: "off" },
      runtimeBefore: {
        localFiles: { playRequestCount: 6 }
      },
      transitions: []
    },
    "off",
    { assertion: "macosNativeRepeatDisabled" }
  );
  assert.equal(repeatOff.pass, true);
  assert.equal(repeatOff.observed.queueStartDelta, 0);

  const repeatOne = evaluateMacNativeRepeatState(
    {
      ...bundle,
      repeat: {
        count: 1,
        state: "one",
        label: "disable repeat",
        checked: "mixed"
      }
    },
    { expectedPlayDelta: 1 },
    {
      targetState: "one",
      before: { state: "context" },
      runtimeBefore: {
        localFiles: { playRequestCount: 6 }
      },
      transitions: [{
        from: "context",
        to: "one",
        input: "cdp-coordinate-pointer"
      }]
    },
    "one",
    { assertion: "macosNativeRepeatOneEnabled" }
  );
  assert.equal(repeatOne.pass, true);

  const repeatOneWithoutMixedState = evaluateMacNativeRepeatState(
    {
      ...bundle,
      repeat: {
        count: 1,
        state: "one",
        label: "disable repeat",
        checked: "true"
      }
    },
    { expectedPlayDelta: 1 },
    {
      targetState: "one",
      before: { state: "context" },
      runtimeBefore: {
        localFiles: { playRequestCount: 6 }
      },
      transitions: [{
        from: "context",
        to: "one",
        input: "cdp-coordinate-pointer"
      }]
    },
    "one"
  );
  assert.equal(repeatOneWithoutMixedState.pass, false);
  assert.ok(
    repeatOneWithoutMixedState.mismatches.includes(
      "exactNativeRepeatSemantics"
    )
  );

  const queueEnd = evaluateMacNativeQueueAtPreparedEnd(
    bundle,
    { expectedPlayDelta: 1 },
    {
      targetLocalUri: expected.localUri,
      runtimeBefore: {
        localFiles: { playRequestCount: 6 }
      },
      records: [{
        click: 1,
        uri: expected.localUri,
        expectedUri: expected.localUri,
        expectedSourceTrackUri: expected.sourceUri,
        settled: true,
        input: "cdp-coordinate-pointer"
      }]
    }
  );
  assert.equal(queueEnd.pass, true);
  assert.equal(queueEnd.observed.queueStartDelta, 0);

  const queueEndWithDomClick = evaluateMacNativeQueueAtPreparedEnd(
    bundle,
    { expectedPlayDelta: 1 },
    {
      targetLocalUri: expected.localUri,
      runtimeBefore: {
        localFiles: { playRequestCount: 6 }
      },
      records: [{
        click: 1,
        uri: expected.localUri,
        expectedUri: expected.localUri,
        expectedSourceTrackUri: expected.sourceUri,
        settled: true,
        input: "dom-click"
      }]
    }
  );
  assert.equal(queueEndWithDomClick.pass, false);
  assert.ok(
    queueEndWithDomClick.mismatches.includes(
      "everyNativeTransitionSettled"
    )
  );
});

test("ordered Phase 5 queue flows normalize retained native Shuffle state", () => {
  for (const id of [
    "macos-native-local-files-controls",
    "macos-native-local-files-repeat-modes",
    "macos-native-local-files-origin-context"
  ]) {
    const flow = readFlow(id);
    const playbackIndex = actionIndex(flow, (step) =>
      step.assert === "macosPreparedNativeLocalExactPlayback"
    );
    const shuffleOffIndex = actionIndex(flow, (step) =>
      step.action === "realClickSpotifyNativeBottomControl" &&
      step.control === "shuffle" &&
      step.targetState === "off"
    );
    const orderedNextIndex = actionIndex(flow, (step) =>
      step.action === "realAdvanceSpotifyNativeQueueToEnd" ||
      step.action === "realClickSpotifyNativeBottomControl" &&
        step.control === "next"
    );

    assert.ok(shuffleOffIndex > playbackIndex, `${id}: after local queue`);
    assert.ok(shuffleOffIndex < orderedNextIndex, `${id}: before Next`);
    assert.equal(flow.actions[shuffleOffIndex].strictTarget, true);
  }
});

test("Phase 5 settles the Online local Connect owner before Home and Offline entry", () => {
  const source = fs.readFileSync(
    path.resolve(root, "tests/platform/macos/runner/actions.mjs"),
    "utf8"
  );

  for (const id of flowIds) {
    const flow = readFlow(id);
    const preparationIndex = actionIndex(flow, (step) =>
      step.action === "prepareMacNativeLocalPlaybackPlan"
    );
    const settlementIndex = actionIndex(flow, (step) =>
      step.action === "settleMacConnectOwnerOnline"
    );
    const homeIndex = actionIndex(flow, (step) =>
      step.action === "openHome"
    );
    const baselineIndex = actionIndex(flow, (step) =>
      step.action === "captureBaseline"
    );
    const offlineIndex = offlineToggleIndex(flow);
    const settlement = flow.actions[settlementIndex];

    assert.ok(
      settlementIndex > preparationIndex,
      `${id}: settle only after the downloaded playback plan is ready`
    );
    assert.ok(settlementIndex < homeIndex, `${id}: settle before Home`);
    assert.ok(
      settlementIndex < baselineIndex,
      `${id}: settle before the ownership baseline`
    );
    assert.ok(settlementIndex < offlineIndex, `${id}: settle before Offline`);
    assert.equal(settlement.requiredOwner, "local");
    assert.equal(settlement.failureStatus, "infrastructure-blocked");
  }

  assert.match(
    source,
    /\["settleMacConnectOwnerOnline", async \(step\) =>/
  );
  assert.match(source, /await Promise\.resolve\(adapter\.refresh\(\)\)/);
  assert.match(source, /current\.connect\.status === "ready"/);
  assert.match(source, /current\.connect\.settledOwner ===\s*current\.connect\.activeOwner/);
  assert.match(source, /transferDelta === 0/);
  assert.match(source, /transferRequestDelta === 0/);
});

test("repeat flow proves Context and One through real drags and natural-end counters", () => {
  const flow = readFlow("macos-native-local-files-repeat-modes");
  const preparation = flow.actions.find((step) =>
    step.action === "prepareMacNativeLocalPlaybackPlan"
  );
  const offlineReadyIndex = actionIndex(flow, (step) =>
    step.assert === "nativeSpotifyConnectivityOffline"
  );
  const contextClickIndex = actionIndex(flow, (step) =>
    step.action === "realClickSpotifyNativeRepeatControl" &&
    step.targetState === "context"
  );
  const queueEndAction = flow.actions.find((step) =>
    step.action === "realAdvanceSpotifyNativeQueueToEnd"
  );
  const contextBaselineIndex = actionIndex(flow, (step) =>
    step.action === "markSpotifyNativeNaturalEndBaseline" &&
    step.label === "repeat-context-natural-end"
  );
  const contextDragIndex = flow.actions.findIndex((step, index) =>
    index > contextBaselineIndex &&
    step.action === "realDragSpotifyNativeProgress"
  );
  const contextNaturalIndex = actionIndex(flow, (step) =>
    step.assert === "macosNativeRepeatContextNaturallyWrapped"
  );
  const oneClickIndex = actionIndex(flow, (step) =>
    step.action === "realClickSpotifyNativeRepeatControl" &&
    step.targetState === "one"
  );
  const oneBaselineIndex = actionIndex(flow, (step) =>
    step.action === "markSpotifyNativeNaturalEndBaseline" &&
    step.label === "repeat-one-natural-end"
  );
  const oneDragIndex = flow.actions.findIndex((step, index) =>
    index > oneBaselineIndex &&
    step.action === "realDragSpotifyNativeProgress"
  );
  const oneNaturalIndex = actionIndex(flow, (step) =>
    step.assert === "macosNativeRepeatOneNaturallyRestarted"
  );

  assert.ok(contextClickIndex > offlineReadyIndex);
  assert.equal(
    preparation.playlistUri,
    "spotify:playlist:7pINtMYShAk7PW0rN0D7nf"
  );
  assert.equal(queueEndAction.minimumInputGapMs, 200);
  assert.ok(contextBaselineIndex > contextClickIndex);
  assert.ok(contextDragIndex > contextBaselineIndex);
  assert.ok(contextNaturalIndex > contextDragIndex);
  assert.equal(flow.actions[contextNaturalIndex].requiredNaturalEndDelta, 1);
  assert.equal(flow.actions[contextNaturalIndex].expectedPlayRequestDelta, 0);
  assert.ok(oneClickIndex > contextNaturalIndex);
  assert.ok(oneBaselineIndex > oneClickIndex);
  assert.ok(oneDragIndex > oneBaselineIndex);
  assert.ok(oneNaturalIndex > oneDragIndex);
  assert.equal(flow.actions[oneNaturalIndex].requiredNaturalEndDelta, 1);
  assert.equal(flow.actions[oneNaturalIndex].expectedPlayRequestDelta, 0);
  assert.equal(
    flow.actions[oneNaturalIndex].maximumRestartProgressMs,
    2500
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      flow.actions[oneNaturalIndex],
      "maximumRestartPositionMs"
    ),
    false
  );
  assert.ok(flow.actions.every((step) =>
    step.action !== "seekSpotifyNativePlaybackNearEnd"
  ));
});

test("repeat setup waits for settled ownership and proves the real drag committed", () => {
  const source = fs.readFileSync(
    path.resolve(root, "tests/platform/macos/runner/actions.mjs"),
    "utf8"
  );
  assert.match(
    source,
    /sample\.player\.uri === expected\.localUri[\s\S]*sample\.activePlayingRows === 1[\s\S]*macPlaybackSessionSettled\(sample\)/
  );
  assert.match(source, /runtime\.localFiles\.playRequestCount \|\| 0/);
  assert.match(source, /evaluateMacProgressDragOutcome/);
  assert.match(source, /sameItemRestartStarted/);
  assert.match(source, /exactEndpointReleased/);
});

test("natural Repeat accepts a trusted full-session rebind and enforces the 2.5 second restart bound", async () => {
  const { evaluateNaturalRepeat } = await import(
    `file://${path.resolve(
      root,
      "tests/platform/macos/runner/assertions.mjs"
    )}`
  );
  const bundle = {
    state: {
      studifyMode: "offline",
      navigatorOnline: false
    },
    plan: {
      tracks: [
        {
          localUri: "spotify:local:first",
          sourceUri: "spotify:track:first"
        },
        {
          localUri: "spotify:local:last",
          sourceUri: "spotify:track:last"
        }
      ]
    },
    naturalEndBaseline: {
      player: {
        uri: "spotify:local:last",
        playbackId: "playback-before",
        sessionId: "session-before"
      },
      activeSourceTrackUri: "spotify:track:last",
      playRequestCount: 1,
      connectPlaybackIdRebindCount: 3,
      staleSessionRejectionCount: 0
    },
    player: {
      uri: "spotify:local:last",
      playbackId: "playback-after",
      sessionId: "session-after",
      contextUri: "spotify:internal:local-files",
      playing: true,
      progressMs: 2_000
    },
    adapter: {
      activeSourceTrackUri: "spotify:track:last",
      playRequestCount: 1
    },
    repeat: {
      state: "one"
    },
    connect: {
      activeOwner: "local",
      settledOwner: "local",
      localOwnerToken: {
        playbackId: "playback-after",
        sessionId: "session-after"
      },
      playbackIdRebindCount: 4,
      staleSessionRejectionCount: 0,
      macRepeatOneWatchCount: 1,
      macRepeatOneWatchReadCount: 5,
      macRepeatOneWatchLastDelayMs: 1_000,
      macRepeatOneWatchSettlementDelayMs: 1_004,
      macRepeatOneWatchTrigger: "progress-wrap",
      macRepeatOneProgressObservationCount: 54,
      macRepeatOneProgressWrapCount: 1,
      macRepeatOneWatchPendingCount: 0
    }
  };
  const step = {
    expectedPlayRequestDelta: 0,
    requiredNaturalEndDelta: 1,
    maximumRestartProgressMs: 2_500
  };
  const passed = evaluateNaturalRepeat(bundle, step, "one");
  assert.equal(passed.pass, true);
  assert.equal(passed.checks.ownerSessionSettled, true);
  assert.deepEqual(
    {
      count: passed.observed.repeatOneWatchCount,
      reads: passed.observed.repeatOneWatchReadCount,
      lastDelayMs:
        passed.observed.repeatOneWatchLastDelayMs,
      settlementDelayMs:
        passed.observed.repeatOneWatchSettlementDelayMs,
      trigger: passed.observed.repeatOneWatchTrigger,
      progressObservations:
        passed.observed.repeatOneProgressObservationCount,
      progressWraps:
        passed.observed.repeatOneProgressWrapCount,
      pending:
        passed.observed.repeatOneWatchPendingCount
    },
    {
      count: 1,
      reads: 5,
      lastDelayMs: 1_000,
      settlementDelayMs: 1_004,
      trigger: "progress-wrap",
      progressObservations: 54,
      progressWraps: 1,
      pending: 0
    }
  );

  bundle.player.progressMs = 2_501;
  const failed = evaluateNaturalRepeat(bundle, step, "one");
  assert.equal(failed.pass, false);
  assert.ok(failed.mismatches.includes("restartedNearBeginning"));
});

test("Offline exact endpoint Repeat requires endpoint pointer evidence", async () => {
  const { evaluateExactEndpointRepeat } = await import(
    `file://${path.resolve(
      root,
      "tests/platform/macos/runner/assertions.mjs"
    )}`
  );
  const bundle = {
    state: {
      studifyMode: "offline",
      navigatorOnline: false
    },
    plan: {
      tracks: [{
        localUri: "spotify:local:one",
        sourceUri: "spotify:track:one"
      }]
    },
    naturalEndBaseline: {
      player: {
        uri: "spotify:local:one",
        playbackId: "playback-before"
      },
      activeSourceTrackUri: "spotify:track:one",
      playRequestCount: 1,
      connectPlaybackIdRebindCount: 2,
      staleSessionRejectionCount: 0
    },
    player: {
      uri: "spotify:local:one",
      playbackId: "playback-after",
      sessionId: "session-after",
      contextUri: "spotify:internal:local-files",
      playing: true,
      progressMs: 188
    },
    adapter: {
      activeSourceTrackUri: "spotify:track:one",
      playRequestCount: 1
    },
    repeat: { state: "one" },
    connect: {
      activeOwner: "local",
      settledOwner: "local",
      localOwnerToken: {
        playbackId: "playback-after",
        sessionId: "session-after"
      },
      playbackIdRebindCount: 3,
      staleSessionRejectionCount: 0
    }
  };
  const action = {
    pointer: {
      input: { input: "cdp-coordinate-pointer-drag" }
    },
    outcome: {
      exactEndpointReleased: true,
      endpointErrorPx: 0,
      releaseX: 1429,
      rightEdgeX: 1429,
      sameItemRestartStarted: true
    }
  };
  const step = {
    expectedPlayRequestDelta: 0,
    requiredEndpointRotationDelta: 1,
    maximumRestartProgressMs: 2_500
  };

  const passed = evaluateExactEndpointRepeat(bundle, step, action);
  assert.equal(passed.pass, true);
  assert.equal(passed.checks.exactEndpointReleased, true);
  assert.equal(passed.checks.exactSameItemRestart, true);
  assert.equal(passed.checks.exactEndpointRotation, true);

  action.outcome.endpointErrorPx = 12.12;
  const inset = evaluateExactEndpointRepeat(bundle, step, action);
  assert.equal(inset.pass, false);
  assert.ok(inset.mismatches.includes("exactEndpointReleased"));
});

test("Mac repeat parser matches Spotify's live tri-state labels", async () => {
  const { parseSpotifyRepeatState } = await import(
    `file://${path.resolve(
      root,
      "tests/platform/macos/runner/repeat-state.mjs"
    )}`
  );
  const cases = [
    ["false", "Enable repeat", "off"],
    ["true", "Enable repeat one", "context"],
    ["mixed", "Disable repeat", "one"],
    ["", "Repeat context", "context"],
    ["", "Disable repeat one", "one"]
  ];
  for (const [checked, label, expected] of cases) {
    assert.equal(
      parseSpotifyRepeatState(checked, label),
      expected,
      `${checked}/${label}`
    );
  }

  for (const file of ["actions.mjs", "assertions.mjs"]) {
    const source = fs.readFileSync(
      path.resolve(root, "tests/platform/macos/runner", file),
      "utf8"
    );
    assert.match(source, /parseSpotifyRepeatState\.toString\(\)/);
    assert.match(source, /state = parseRepeatState\(checked, label\)/);
  }
});

test("presentation reference is captured only online and compared only after Offline", () => {
  const flow = readFlow(
    "macos-native-local-files-playing-presentation"
  );
  const offlineReadyIndex = actionIndex(flow, (step) =>
    step.assert === "nativeSpotifyConnectivityOffline"
  );
  const onlineReferenceInputIndex = actionIndex(flow, (step) =>
    step.action === "realDoubleClickOnlineReferenceTrack" &&
    /native online row for reference only/.test(step.name)
  );
  const referenceIndex = actionIndex(flow, (step) =>
    step.action === "captureOnlineNativePlayingPresentationReference"
  );
  const onlineFocusAwayIndex = actionIndex(flow, (step) =>
    step.action === "realPressSpotifyKey" &&
    /online equalizer/.test(step.name)
  );
  const referenceAssertionIndex = actionIndex(flow, (step) =>
    step.assert === "macosOnlineNativePlayingPresentationReferenceReady"
  );
  const offlineComparisonIndex = actionIndex(flow, (step) =>
    step.assert === "macosOfflineNativePlayingPresentationMatchesReference"
  );
  const offlineFocusAwayIndex = actionIndex(flow, (step) =>
    step.action === "realPressSpotifyKey" &&
    /Offline equalizer/.test(step.name)
  );
  const hoverActionIndex = actionIndex(flow, (step) =>
    step.action === "realHoverPreparedNativeLocalTrack"
  );
  const hoverAssertionIndex = actionIndex(flow, (step) =>
    step.assert === "macosNativePlayingPresentationHoverExact"
  );
  const referenceCaptures = flow.actions
    .map((step, index) => ({ step, index }))
    .filter(({ step }) =>
      /^captureOnline.*Reference$/.test(String(step.action || ""))
    );

  assert.ok(referenceIndex >= 0);
  assert.ok(onlineReferenceInputIndex >= 0);
  assert.ok(onlineReferenceInputIndex < onlineFocusAwayIndex);
  assert.ok(onlineFocusAwayIndex < referenceIndex);
  assert.equal(flow.actions[onlineFocusAwayIndex].key, "Tab");
  assert.equal(
    flow.actions[onlineReferenceInputIndex].pointerSelector,
    ".main-trackList-rowSectionIndex"
  );
  assert.equal(flow.actions[onlineReferenceInputIndex].strictTarget, true);
  assert.doesNotMatch(
    JSON.stringify(flow.actions.slice(0, offlineReadyIndex)),
    /data-studify-native-local-(?:row|playable|source-uri)/
  );
  assert.equal(
    flow.actions.slice(0, offlineReadyIndex).some((step) =>
      step.action === "realDoubleClickPreparedNativeLocalTrack"
    ),
    false
  );
  assert.ok(referenceAssertionIndex > referenceIndex);
  assert.ok(referenceAssertionIndex < offlineReadyIndex);
  assert.equal(referenceCaptures.length, 1);
  assert.ok(referenceCaptures.every(({ index }) =>
    index < offlineReadyIndex
  ));
  assert.ok(offlineComparisonIndex > offlineReadyIndex);
  assert.ok(offlineFocusAwayIndex > offlineReadyIndex);
  assert.ok(offlineFocusAwayIndex < offlineComparisonIndex);
  assert.equal(flow.actions[offlineFocusAwayIndex].key, "Tab");
  assert.ok(hoverActionIndex > offlineComparisonIndex);
  assert.equal(
    flow.actions[hoverActionIndex].followLastPlayback,
    true
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      flow.actions[hoverActionIndex],
      "trackIndex"
    ),
    false
  );
  assert.ok(hoverAssertionIndex > hoverActionIndex);
});

test("online reference selection always chooses a non-current prepared track", async () => {
  const { selectOnlineReferenceTrackIndex } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const tracks = [
    {
      sourceUri: "spotify:track:first",
      localUri: "spotify:local:first"
    },
    {
      sourceUri: "spotify:track:second",
      localUri: "spotify:local:second"
    }
  ];

  assert.equal(
    selectOnlineReferenceTrackIndex(
      tracks,
      "spotify:track:first"
    ),
    1
  );
  assert.equal(
    selectOnlineReferenceTrackIndex(
      tracks,
      "spotify:local:first"
    ),
    1
  );
  assert.equal(
    selectOnlineReferenceTrackIndex(tracks, ""),
    0
  );
  assert.equal(
    selectOnlineReferenceTrackIndex([], "spotify:track:first"),
    0
  );
});

test("playing-presentation focus transfer uses a real CDP Tab key pair", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const calls = [];
  const session = {
    async send(method, params) {
      calls.push({ method, params });
      return {};
    }
  };

  const result = await createActionRegistry({ session })
    .get("realPressSpotifyKey")({ key: "Tab" });

  assert.equal(result.success, true);
  assert.equal(result.result.input.input, "cdp-native-keyboard");
  assert.equal(result.result.input.key, "Tab");
  assert.equal(
    result.result.pointer.input,
    "cdp-coordinate-pointer-hover"
  );
  assert.deepEqual(
    calls.map(({ method, params }) => ({
      method,
      type: params.type,
      key: params.key,
      code: params.code,
      windowsVirtualKeyCode: params.windowsVirtualKeyCode,
      nativeVirtualKeyCode: params.nativeVirtualKeyCode
    })),
    [
      {
        method: "Input.dispatchKeyEvent",
        type: "keyDown",
        key: "Tab",
        code: "Tab",
        windowsVirtualKeyCode: 9,
        nativeVirtualKeyCode: 48
      },
      {
        method: "Input.dispatchKeyEvent",
        type: "keyUp",
        key: "Tab",
        code: "Tab",
        windowsVirtualKeyCode: 9,
        nativeVirtualKeyCode: 48
      },
      {
        method: "Input.dispatchMouseEvent",
        type: "mouseMoved",
        key: undefined,
        code: undefined,
        windowsVirtualKeyCode: undefined,
        nativeVirtualKeyCode: undefined
      }
    ]
  );
});

test("hover presentation keeps the hidden equalizer mounted while Pause is visible", async () => {
  const { evaluateNativePlayingPresentationHover } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const bundle = {
    state: {
      studifyMode: "offline",
      navigatorOnline: false,
      studifyOfflineSignalActive: true
    },
    presentation: {
      rowFound: true,
      equalizerCount: 1,
      visibleEqualizerCount: 0,
      pauseControlCount: 1,
      visiblePauseControlCount: 1,
      pauseLabels: ["Pause Another Day Of Sun"],
      studifyOwnedSurfaceCount: 0
    }
  };

  const passed = evaluateNativePlayingPresentationHover(
    bundle,
    0,
    0
  );
  assert.equal(passed.pass, true);
  assert.equal(
    passed.checks.spotifyEqualizerStillPresent,
    true
  );

  const wrongTrack = evaluateNativePlayingPresentationHover(
    bundle,
    0,
    1
  );
  assert.equal(wrongTrack.pass, false);
  assert.ok(wrongTrack.mismatches.includes("exactHoveredTrack"));
});

test("online presentation capture ignores a selected Your Library row before the playing main track row", async () => {
  const { captureNativePlayingPresentation } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const sourceUri = "spotify:track:5kRBzRZmZTXVg8okC7SJFZ";
  const equalizerUrl =
    "https://xpui.app.spotify.com/images/equaliser-animated-green.gif";
  const visibleRect = {
    left: 100,
    top: 100,
    right: 140,
    bottom: 140,
    width: 40,
    height: 40
  };
  const leaf = (attributes = {}) => ({
    currentSrc: String(attributes.src || ""),
    src: String(attributes.src || ""),
    textContent: String(attributes.textContent || ""),
    getAttribute(name) {
      return String(attributes[name] || "");
    },
    getBoundingClientRect() {
      return visibleRect;
    }
  });
  const sidebarPause = leaf({
    "aria-label": "Pause My First Radio"
  });
  const trackLink = leaf({
    href: `/track/${sourceUri.split(":").pop()}`
  });
  const equalizer = leaf({ src: equalizerUrl });
  const sidebarRow = {
    textContent: "My First Radio",
    getAttribute(name) {
      return name === "aria-selected" ? "true" : "";
    },
    querySelectorAll(selector) {
      if (selector === "button[aria-label*='pause' i]") {
        return [sidebarPause];
      }
      return [];
    },
    closest(selector) {
      return /nav|aside|sidebar|your-library/i.test(selector)
        ? this
        : null;
    }
  };
  const mainRow = {
    textContent: "Another Day Of Sun",
    getAttribute(name) {
      if (name === "aria-selected") return "true";
      if (name === "aria-rowindex") return "12";
      return "";
    },
    querySelectorAll(selector) {
      if (selector === "[href]") return [trackLink];
      if (selector === "img[src*='equaliser-animated-green.gif']") {
        return [equalizer];
      }
      return [];
    },
    closest() {
      return null;
    }
  };
  const mainTracklist = {
    getAttribute(name) {
      return name === "aria-label" ? "My First Radio" : "";
    },
    querySelectorAll(selector) {
      return selector.includes("tracklist-row") ||
        selector.includes("aria-rowindex")
        ? [mainRow]
        : [];
    },
    querySelector(selector) {
      if (selector.includes("tracklist-row") ||
          selector.includes("aria-rowindex")) {
        return mainRow;
      }
      return null;
    },
    contains(node) {
      return [
        mainRow,
        trackLink,
        equalizer
      ].includes(node);
    },
    closest() {
      return null;
    },
    matches(selector) {
      return selector.includes("main-trackList-trackList");
    }
  };
  const mainRoot = {
    querySelectorAll(selector) {
      if (selector.includes("main-trackList-trackList") ||
          selector.includes("[role='grid']")) {
        return [mainTracklist];
      }
      if (selector.includes("tracklist-row") ||
          selector.includes("aria-rowindex")) {
        return [mainRow];
      }
      return [];
    },
    querySelector(selector) {
      if (selector.includes("main-trackList-trackList") ||
          selector.includes("playlist-tracklist")) {
        return mainTracklist;
      }
      return null;
    },
    contains(node) {
      return mainTracklist.contains(node) || node === mainTracklist;
    }
  };
  const document = {
    querySelector(selector) {
      return /main-view-container|Root__main-view|role='main'|^main/.test(
        selector
      )
        ? mainRoot
        : null;
    },
    querySelectorAll(selector) {
      if (selector.includes("data-studify-owned")) return [];
      if (selector.includes("tracklist-row") ||
          selector.includes("aria-rowindex")) {
        return [sidebarRow, mainRow];
      }
      return [];
    }
  };
  const session = {
    async evaluate(expression) {
      return vm.runInNewContext(expression, {
        document,
        getComputedStyle() {
          return {
            display: "block",
            visibility: "visible",
            opacity: "1",
            pointerEvents: "auto"
          };
        },
        location: { pathname: `/playlist/reference` },
        window: {
          __studifyModeStore: { get: () => "online" },
          __studifyNativeLocalFilesAcceptancePlan: {
            tracks: [{
              sourceUri,
              localUri: "spotify:local:fixture",
              title: "Another Day Of Sun"
            }]
          }
        }
      });
    }
  };

  const result = await captureNativePlayingPresentation(session, {
    trackIndex: 0
  });

  assert.equal(result.rowFound, true);
  assert.equal(result.mainRootFound, true);
  assert.equal(result.tracklistFound, true);
  assert.equal(result.candidateCount, 1);
  assert.equal(result.rowInMainTracklist, true);
  assert.equal(result.rowResolution, "source-href");
  assert.equal(result.rowAriaRowIndex, "12");
  assert.equal(result.equalizerCount, 1);
  assert.equal(result.visibleEqualizerCount, 1);
  assert.deepEqual(Array.from(result.equalizerSources), [equalizerUrl]);
  assert.deepEqual(Array.from(result.pauseLabels), []);
});

test("online presentation capture waits for three consecutive Spotify equalizer samples", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const spotifyAsset =
    "https://xpui.app.spotify.com/equaliser-animated-green.gif";
  const samples = [
    {
      mode: "online",
      sourceUri: "spotify:track:reference",
      rowFound: true,
      ariaSelected: "true",
      equalizerCount: 0,
      visibleEqualizerCount: 0,
      equalizerSources: [],
      studifyOwnedSurfaceCount: 0
    },
    ...Array.from({ length: 3 }, () => ({
      mode: "online",
      sourceUri: "spotify:track:reference",
      rowFound: true,
      ariaSelected: "true",
      equalizerCount: 1,
      visibleEqualizerCount: 1,
      equalizerSources: [spotifyAsset],
      studifyOwnedSurfaceCount: 0
    }))
  ];
  let reads = 0;
  const writes = [];
  const context = {
    session: {
      async evaluate() {
        const sample = samples[Math.min(reads, samples.length - 1)];
        reads += 1;
        return {
          capturedAt: `sample-${reads}`,
          route: "/playlist/reference",
          playingAttribute: "",
          pauseControlCount: 0,
          visiblePauseControlCount: 0,
          pauseLabels: [],
          ...sample
        };
      }
    },
    artifacts: {
      writeJson(name, value) {
        writes.push({ name, value });
        return `/tmp/${name}`;
      }
    }
  };
  const result = await createActionRegistry(context)
    .get("captureOnlineNativePlayingPresentationReference")({
      file: "online-playing-presentation-reference.json",
      requiredStableSamples: 3,
      sampleIntervalMs: 0,
      timeoutMs: 100,
      failureStatus: "feature-failed"
    });

  assert.equal(result.success, true);
  assert.equal(reads, 4);
  assert.equal(result.result.reference.sampling.stableSampleCount, 3);
  assert.equal(result.result.reference.sampling.requiredStableSamples, 3);
  assert.equal(result.result.reference.samples.length, 4);
  assert.deepEqual(
    result.result.reference.samples.map((sample) => sample.ready),
    [false, true, true, true]
  );
  assert.equal(writes.length, 1);
  assert.equal(writes[0].value.samples.length, 4);
  assert.equal(
    context.onlinePlayingPresentationReference.equalizerSources[0],
    spotifyAsset
  );
});

test("online presentation capture feature-fails with complete samples when animation never appears", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const writes = [];
  const context = {
    session: {
      async evaluate() {
        return {
          capturedAt: new Date().toISOString(),
          mode: "online",
          route: "/playlist/reference",
          sourceUri: "spotify:track:reference",
          rowFound: true,
          ariaSelected: "true",
          playingAttribute: "",
          equalizerCount: 0,
          visibleEqualizerCount: 0,
          equalizerSources: [],
          pauseControlCount: 0,
          visiblePauseControlCount: 0,
          pauseLabels: [],
          studifyOwnedSurfaceCount: 0
        };
      }
    },
    artifacts: {
      writeJson(name, value) {
        writes.push({ name, value });
        return `/tmp/${name}`;
      }
    }
  };
  const result = await createActionRegistry(context)
    .get("captureOnlineNativePlayingPresentationReference")({
      file: "online-playing-presentation-reference.json",
      requiredStableSamples: 2,
      sampleIntervalMs: 1,
      timeoutMs: 4
    });

  assert.equal(result.success, false);
  assert.equal(result.failureStatus, "feature-failed");
  assert.equal(result.result.reference.sampling.stableSampleCount, 0);
  assert.ok(result.result.reference.samples.length >= 1);
  assert.ok(result.result.reference.samples.every((sample) =>
    sample.ready === false
  ));
  assert.equal(writes.length, 1);
});

test("origin-context flow separates genuine local transport from visible source playlist", () => {
  const flow = readFlow("macos-native-local-files-origin-context");
  const playbackPlan = flow.actions.find((step) =>
    step.action === "prepareMacNativeLocalPlaybackPlan"
  );
  const mountedRowGate = flow.actions.find((step) =>
    step.assert === "downloadedPlaylistRowsClassified"
  );
  const offlineReadyIndex = actionIndex(flow, (step) =>
    step.assert === "nativeSpotifyConnectivityOffline"
  );
  const originAssertions = flow.actions
    .map((step, index) => ({ step, index }))
    .filter(({ step }) =>
      step.assert === "macosNativePlaylistOriginContextExact"
    );
  const npvOpenActions = flow.actions
    .map((step, index) => ({ step, index }))
    .filter(({ step }) =>
      step.action ===
        "realEnsureSpotifyNativeNowPlayingViewOpen"
    );
  const nextIndex = actionIndex(flow, (step) =>
    step.action === "realClickSpotifyNativeBottomControl" &&
    step.control === "next"
  );
  const playingScreenshotIndex = actionIndex(flow, (step) =>
    step.type === "screenshot" &&
    step.file === "playing.png"
  );
  const afterActionScreenshotIndex = actionIndex(flow, (step) =>
    step.type === "screenshot" &&
    step.file === "after-action.png"
  );

  assert.equal(playbackPlan.minimumDownloads, 3);
  assert.equal(mountedRowGate.expectedTrackCount, 30);
  assert.equal(mountedRowGate.minPlayableRows, 1);
  assert.equal(mountedRowGate.minUnavailableRows, 1);
  assert.equal(originAssertions.length, 2);
  assert.equal(npvOpenActions.length, 2);
  assert.ok(originAssertions[0].index > offlineReadyIndex);
  assert.ok(npvOpenActions[0].index > offlineReadyIndex);
  assert.ok(npvOpenActions[0].index < originAssertions[0].index);
  assert.ok(originAssertions[0].index < nextIndex);
  assert.ok(playingScreenshotIndex > originAssertions[0].index);
  assert.ok(npvOpenActions[1].index > nextIndex);
  assert.ok(npvOpenActions[1].index < originAssertions[1].index);
  assert.ok(originAssertions[1].index > nextIndex);
  assert.ok(afterActionScreenshotIndex > originAssertions[1].index);
  for (const { step } of npvOpenActions) {
    assert.equal(step.strictTarget, true);
    assert.equal(step.failureStatus, "infrastructure-blocked");
  }
  for (const { step } of originAssertions) {
    assert.equal(
      step.expectedLogicalPlaylistUri,
      "spotify:playlist:7pINtMYShAk7PW0rN0D7nf"
    );
    assert.equal(step.expectedLogicalPlaylistName, "My First Radio");
    assert.equal(
      step.expectedTransportContextUri,
      "spotify:internal:local-files"
    );
    assert.equal(step.forbiddenVisibleOriginLabel, "Local Files");
    assert.equal(step.requireSpotifyOwnedSurface, true);
  }
});

test("origin-context mounted-row gate accepts the observed virtualized slice without weakening its three-track queue", async () => {
  const { evaluateDownloadedPlaylistRowsClassified } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const flow = readFlow("macos-native-local-files-origin-context");
  const playbackPlan = flow.actions.find((step) =>
    step.action === "prepareMacNativeLocalPlaybackPlan"
  );
  const mountedRowGate = flow.actions.find((step) =>
    step.assert === "downloadedPlaylistRowsClassified"
  );
  const result = evaluateDownloadedPlaylistRowsClassified({
    studifyMode: "offline",
    studifyOfflineSignalActive: true,
    studifyLocalFilesCurrentPlaylistUri:
      "spotify:playlist:7pINtMYShAk7PW0rN0D7nf",
    studifyLocalFilesCurrentTrackCount: 30,
    studifyNativeEnhancedRowCount: 15,
    studifyNativeLocalVisibleRowCount: 15,
    studifyNativeLocalPlayableRowCount: 2,
    studifyNativeLocalUnavailableRowCount: 13,
    studifyNativeLocalFullyVisiblePlayableRowCount: 2,
    studifyNativeLocalAdapterFullyVisiblePlayableRowCount: 2
  }, mountedRowGate);

  assert.equal(playbackPlan.minimumDownloads, 3);
  assert.equal(result.pass, true);
  assert.deepEqual(result.observed, {
    playlistUri: "spotify:playlist:7pINtMYShAk7PW0rN0D7nf",
    trackCount: 30,
    playableRows: 2,
    unavailableRows: 13,
    enhancedRows: 15,
    visibleRows: 15,
    fullyVisiblePlayableRows: 2,
    adapterFullyVisiblePlayableRows: 2
  });
});

test("origin-context diagnostics persist the queue-bound Connect logical-origin handoff", () => {
  const actionsSource = fs.readFileSync(
    path.resolve(
      root,
      "tests/platform/macos/runner/actions.mjs"
    ),
    "utf8"
  );
  const start = actionsSource.indexOf(
    "async function captureNativeDiagnostics"
  );
  const end = actionsSource.indexOf(
    "export function createActionRegistry",
    start
  );
  const diagnosticSource = actionsSource.slice(start, end);
  assert.ok(start >= 0);
  assert.ok(end > start);
  for (const field of [
    "playerLogicalOriginPropagationCount",
    "playerLogicalOriginFailureCount",
    "sourcePlaylistUri",
    "sourceTrackUri",
    "expectedLocalUri",
    "queueFingerprint",
    "macLogicalOriginValidationCount",
    "macLogicalOriginAdvanceCount",
    "macLogicalOriginRejectedCount"
  ]) {
    assert.match(
      diagnosticSource,
      new RegExp(`\\b${field}\\b`),
      `origin diagnostic omits ${field}`
    );
  }
});

test("native NPV opener uses strict CDP pointer input and is idempotent", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const evaluated = [];
  const sent = [];
  let npvReads = 0;
  const context = {
    session: {
      async evaluate(expression) {
        evaluated.push(expression);
        if (expression.includes("document.elementFromPoint")) {
          return {
            found: true,
            hitInsideTarget: true,
            hitInsidePointerTarget: true,
            center: { x: 1180, y: 742 }
          };
        }
        if (expression.includes(
          ".main-watchFeed-contentWrapper > h1"
        )) {
          npvReads += 1;
          const open = npvReads > 1;
          return {
            open,
            visibleTitleCount: open ? 1 : 0,
            titles: open
              ? [{
                  tagName: "h1",
                  text: "My First Radio",
                  spotifyOwned: true
                }]
              : []
          };
        }
        throw new Error("unexpected CDP evaluation");
      },
      async send(method, params) {
        sent.push({ method, params });
        return {};
      }
    },
    artifacts: {},
    connectivityReports: [],
    snapshots: [],
    flow: { metadata: {} }
  };
  const action = createActionRegistry(context).get(
    "realEnsureSpotifyNativeNowPlayingViewOpen"
  );

  const first = await action({
    strictTarget: true,
    timeoutMs: 250,
    intervalMs: 0
  });
  assert.equal(first.success, true);
  assert.equal(first.failureStatus, "infrastructure-blocked");
  assert.equal(first.result.changed, true);
  assert.equal(first.result.input, "cdp-coordinate-pointer");
  assert.deepEqual(
    sent.map((entry) => entry.method),
    [
      "Input.dispatchMouseEvent",
      "Input.dispatchMouseEvent",
      "Input.dispatchMouseEvent"
    ]
  );
  const pointerEvaluation = evaluated.find((expression) =>
    expression.includes("document.elementFromPoint")
  );
  assert.match(pointerEvaluation, /control-button-npv/);
  assert.doesNotMatch(pointerEvaluation, /\.click\s*\(/);

  const sentBeforeIdempotentCall = sent.length;
  const second = await action({
    strictTarget: true,
    timeoutMs: 250,
    intervalMs: 0
  });
  assert.equal(second.success, true);
  assert.equal(second.result.changed, false);
  assert.equal(sent.length, sentBeforeIdempotentCall);
});

test("origin assertion requires the exact native NPV h1 and intact Local Files ownership", async () => {
  const { evaluatePlaylistOrigin } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const playlistUri =
    "spotify:playlist:7pINtMYShAk7PW0rN0D7nf";
  const firstSource = `spotify:track:${"A".repeat(22)}`;
  const secondSource = `spotify:track:${"B".repeat(22)}`;
  const firstLocal = "spotify:local:Artist:Album:First:181";
  const secondLocal = "spotify:local:Artist:Album:Second:182";
  const step = {
    expectedLogicalPlaylistUri: playlistUri,
    expectedLogicalPlaylistName: "My First Radio",
    expectedTransportContextUri:
      "spotify:internal:local-files",
    forbiddenVisibleOriginLabel: "Local Files",
    requireSpotifyOwnedSurface: true
  };
  const bundle = {
    state: {
      studifyMode: "offline",
      navigatorOnline: false,
      studifyOfflineSignalActive: true,
      studifyOwnedReplacementSurfaceCount: 0
    },
    plan: {
      playlistUri,
      tracks: [
        { sourceUri: firstSource, localUri: firstLocal },
        { sourceUri: secondSource, localUri: secondLocal }
      ],
      queueSourceUris: [firstSource, secondSource]
    },
    adapter: {
      activePlaylistUri: playlistUri,
      currentPlaylistUri: playlistUri,
      activeSourceTrackUri: firstSource,
      activeLocalUri: firstLocal,
      queueSourceUris: [firstSource, secondSource],
      lastActivationFailureReason: "",
      lastFailureReason: ""
    },
    connect: {
      activeOwner: "local",
      settledOwner: "local",
      lastFailureReason: "",
      localOwnerToken: {
        playbackId: "playback-1",
        sessionId: "session-1",
        contextUri: "spotify:internal:local-files",
        expectedLocalUri: firstLocal,
        sourcePlaylistUri: playlistUri,
        sourceTrackUri: firstSource,
        allowedLocalUris: [firstLocal, secondLocal]
      }
    },
    player: {
      uri: firstLocal,
      playbackId: "playback-1",
      sessionId: "session-1",
      contextUri: "spotify:internal:local-files",
      contextUrl: "",
      contextMetadata: {},
      playing: true
    },
    presentation: {
      studifyOwnedSurfaceCount: 0
    },
    origin: {
      visibleTitleCount: 1,
      replacementAncestorCount: 0,
      studifyOwnedSurfaceCount: 0,
      titles: [{
        tagName: "h1",
        text: "My First Radio",
        spotifyOwned: true,
        replacementAncestor: false,
        rootTestId: "now-playing-view"
      }]
    }
  };

  const passing = evaluatePlaylistOrigin(bundle, step);
  assert.equal(passing.pass, true);
  assert.equal(passing.checks.exactSpotifyOwnedNpvTitle, true);
  assert.equal(passing.checks.genuineTransportContext, true);
  assert.equal(passing.checks.connectSessionIdentity, true);

  const wrongNativeTitle = evaluatePlaylistOrigin({
    ...bundle,
    origin: {
      ...bundle.origin,
      text: "My First Radio",
      titles: [{
        tagName: "h1",
        text: "Local Files",
        spotifyOwned: true,
        replacementAncestor: false,
        rootTestId: "now-playing-view"
      }]
    }
  }, step);
  assert.equal(wrongNativeTitle.pass, false);
  assert.ok(
    wrongNativeTitle.mismatches.includes(
      "exactSpotifyOwnedNpvTitle"
    )
  );
  assert.ok(
    wrongNativeTitle.mismatches.includes(
      "noVisibleLocalFilesAttribution"
    )
  );

  const staleOwner = evaluatePlaylistOrigin({
    ...bundle,
    connect: {
      ...bundle.connect,
      localOwnerToken: {
        ...bundle.connect.localOwnerToken,
        playbackId: "stale-playback"
      }
    }
  }, step);
  assert.equal(staleOwner.pass, false);
  assert.ok(
    staleOwner.mismatches.includes("connectSessionIdentity")
  );
});
