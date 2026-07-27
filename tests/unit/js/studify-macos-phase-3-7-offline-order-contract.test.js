const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const flowRoot = path.resolve(
  process.cwd(),
  "tests/platform/macos/flows"
);

const defectContracts = {
  "macos-native-offline-library-selection": {
    actions: ["exercisePreservedLibraryEntriesWithRealPointer"],
    assertions: [
      "studifyNativeLibrarySelectionPreserved",
      "studifyNativeLibraryEntriesRestored",
      "studifyOfflineToggleDidNotMutatePlayback"
    ]
  },
  "macos-native-local-files-row": {
    actions: ["activatePreparedNativeLocalRowWithRealPointer"],
    assertions: [
      "studifyNativeOfflineDownloadedRowsVisible",
      "macosPreparedNativeLocalExactPlayback",
      "studifyNativeLocalRouteStable",
      "studifyNativeLocalProgressAdvanced",
      "playbackConnectOwnershipPreserved"
    ]
  },
  "macos-native-local-files-post-next-row-selection": {
    actions: [
      "activatePreparedNativeLocalRowWithRealPointer",
      "nextThenActivatePreparedNativeLocalRowWithRealPointer"
    ],
    assertions: [
      "studifyNativeOfflineDownloadedRowsVisible",
      "macosPreparedNativeLocalExactPlayback",
      "macosNativePostNextRowSelectionReliable",
      "studifyNativeLocalRouteStable"
    ]
  },
  "macos-native-local-files-skip-latency": {
    actions: [
      "activatePreparedNativeLocalRowWithRealPointer",
      "runNativeLocalSkipLatencyWithRealPointer"
    ],
    assertions: [
      "studifyNativeOfflineDownloadedRowsVisible",
      "macosPreparedNativeLocalExactPlayback",
      "macosNativeSkipLatencyProfileSatisfied",
      "macosNativeSkipEventBurstBounded",
      "studifyNativeLocalRouteStable"
    ]
  },
  "macos-native-local-files-controls": {
    actions: [
      "realDoubleClickPreparedNativeLocalTrack",
      "realClickSpotifyNativePlaylistHeaderControl",
      "realClickSpotifyNativeBottomControl"
    ],
    assertions: [
      "macosDownloadedPlaylistRowsVisible",
      "macosPreparedNativeLocalExactPlayback",
      "macosPreparedNativeLocalHeaderPlaybackPaused",
      "macosPreparedNativeLocalHeaderPlaybackResumed",
      "macosPreparedNativeLocalExactPaused",
      "macosPreparedNativeLocalExactResumed",
      "macosNativeBottomQueueAdvanced",
      "macosNativeBottomQueueReturned",
      "macosNativeShuffleEnabled",
      "macosNativeShuffleQueueRemainsDownloaded",
      "macosNativeShuffleDisabled"
    ]
  },
  "macos-native-local-files-repeat-modes": {
    actions: [
      "realDoubleClickPreparedNativeLocalTrack",
      "realClickSpotifyNativeRepeatControl",
      "realAdvanceSpotifyNativeQueueToEnd",
      "realDragSpotifyNativeProgress"
    ],
    assertions: [
      "macosPreparedNativeLocalExactPlayback",
      "macosNativeRepeatDisabled",
      "macosNativeQueueAtPreparedEnd",
      "macosNativeRepeatContextEnabled",
      "macosNativeRepeatContextNaturallyWrapped",
      "macosNativeRepeatOneEnabled",
      "macosNativeRepeatOneNaturallyRestarted"
    ]
  },
  "macos-native-local-files-repeat-exact-endpoint": {
    actions: [
      "realDoubleClickPreparedNativeLocalTrack",
      "realClickSpotifyNativeRepeatControl",
      "realAdvanceSpotifyNativeQueueToEnd",
      "realDragSpotifyNativeProgress"
    ],
    assertions: [
      "macosPreparedNativeLocalExactPlayback",
      "macosNativeRepeatDisabled",
      "macosNativeQueueAtPreparedEnd",
      "macosNativeRepeatContextEnabled",
      "macosNativeRepeatContextNaturallyWrapped",
      "macosNativeRepeatOneEnabled",
      "macosNativeRepeatOneExactEndpointRestarted"
    ]
  },
  "macos-native-local-files-playing-presentation": {
    actions: [
      "realDoubleClickPreparedNativeLocalTrack",
      "realHoverPreparedNativeLocalTrack"
    ],
    assertions: [
      "macosDownloadedPlaylistRowsVisible",
      "macosPreparedNativeLocalExactPlayback",
      "macosOfflineNativePlayingPresentationMatchesReference",
      "macosNativePlayingPresentationHoverExact"
    ]
  },
  "macos-native-local-files-origin-context": {
    actions: [
      "realDoubleClickPreparedNativeLocalTrack",
      "realClickSpotifyNativeBottomControl"
    ],
    assertions: [
      "macosPreparedNativeLocalExactPlayback",
      "macosNativePlaylistOriginContextExact"
    ]
  },
  "macos-connect-owner-isolation": {
    actions: ["realDoubleClickPreparedNativeLocalTrack"],
    assertions: [
      "studifyConnectRemoteOwnerPreservedOffline",
      "studifyConnectRemoteOwnerPlaybackBlocked",
      "connectOwnershipUnchanged"
    ]
  },
  "macos-online-recovery": {
    actions: ["realDoubleClickPreparedNativeLocalTrack"],
    assertions: [
      "macosPreparedNativeLocalExactPlayback",
      "onlineRecoveryNeutral",
      "macosOnlineRecoveryStatePreserved",
      "studifyNativeLibraryPreserved",
      "macosOnlineTrafficRestored"
    ]
  }
};

function readPhaseFlows() {
  return fs.readdirSync(flowRoot)
    .filter((file) => file.endsWith(".json"))
    .map((file) => JSON.parse(fs.readFileSync(
      path.join(flowRoot, file),
      "utf8"
    )))
    .filter((flow) =>
      flow.metadata.phase >= 3 &&
      flow.metadata.phase <= 7 &&
      !["online-local", "online-remote"].includes(
        String(flow.metadata.ownerScope || "")
      )
    )
    .sort((left, right) => left.id.localeCompare(right.id));
}

test("every strict Phase 3-7 defect action and verdict follows verified Offline", () => {
  const flows = readPhaseFlows();
  assert.deepEqual(
    flows.map((flow) => flow.id),
    Object.keys(defectContracts).sort(),
    "every Phase 3-7 flow must have an explicit Offline ordering contract"
  );

  for (const flow of flows) {
    const contract = defectContracts[flow.id];
    const offlineProofIndex = flow.actions.findIndex((step) =>
      step.assert === "nativeSpotifyConnectivityOffline"
    );
    assert.ok(
      offlineProofIndex >= 0,
      `${flow.id}: verified Offline gate is required`
    );

    for (const action of contract.actions) {
      const matches = flow.actions
        .map((step, index) => ({ step, index }))
        .filter(({ step }) => step.action === action);
      assert.ok(matches.length > 0, `${flow.id}: ${action} is present`);
      assert.ok(
        matches.every(({ index }) => index > offlineProofIndex),
        `${flow.id}: ${action} runs only after verified Offline`
      );
    }

    for (const assertion of contract.assertions) {
      const matches = flow.actions
        .map((step, index) => ({ step, index }))
        .filter(({ step }) => step.assert === assertion);
      assert.ok(matches.length > 0, `${flow.id}: ${assertion} is present`);
      assert.ok(
        matches.every(({ index }) => index > offlineProofIndex),
        `${flow.id}: ${assertion} runs only after verified Offline`
      );
    }
  }
});

test("only explicit owner-conditioned Repeat flows bypass the Offline gate", () => {
  const flows = fs.readdirSync(flowRoot)
    .filter((file) => file.endsWith(".json"))
    .map((file) => JSON.parse(fs.readFileSync(
      path.join(flowRoot, file),
      "utf8"
    )))
    .filter((flow) =>
      ["online-local", "online-remote"].includes(
        String(flow.metadata.ownerScope || "")
      )
    )
    .sort((left, right) => left.id.localeCompare(right.id));

  assert.deepEqual(
    flows.map((flow) => flow.id),
    [
      "macos-native-online-local-repeat-one",
      "macos-native-online-local-repeat-one-exact-endpoint",
      "macos-native-online-remote-repeat-one"
    ]
  );
  for (const flow of flows) {
    assert.equal(flow.metadata.runtimeMode, "online");
    assert.equal(flow.metadata.strict, true);
    assert.equal(
      flow.actions.some((step) =>
        step.assert === "nativeSpotifyConnectivityOffline"
      ),
      false
    );
    assert.ok(flow.actions.some((step) =>
      step.assert === "spotifyRepeatOwnerPrecondition" &&
      step.expectedMode === "online"
    ));
    assert.ok(flow.actions.some((step) =>
      [
        "spotifyOwnerRepeatNaturalEnd",
        "spotifyOwnerRepeatExactEndpoint"
      ].includes(step.assert)
    ));
  }
});
