const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const vm = require("node:vm");

const root = process.cwd();
const moduleUrl = (relativePath) =>
  pathToFileURL(path.resolve(root, relativePath)).href;
const readFlow = () => JSON.parse(fs.readFileSync(
  path.resolve(
    root,
    "tests/platform/macos/flows/macos-native-offline-library-selection.json"
  ),
  "utf8"
));

const playlistUris = [
  "spotify:playlist:alpha",
  "spotify:playlist:middle",
  "spotify:playlist:zulu"
];
const nativePlaylistUris = Array.from(
  { length: 6 },
  (_, index) =>
    `spotify:playlist:${String(index + 1).padStart(22, "0")}`
);

function createVirtualNativeLibraryFixture(options = {}) {
  const includeLast = options.includeLast !== false;
  let scrollTop = Number(options.originalTop || 0);
  let rootNode = null;
  const scroller = {
    clientHeight: 400,
    scrollHeight: 800,
    parentElement: null,
    dispatchEvent() {
      return true;
    }
  };
  Object.defineProperty(scroller, "scrollTop", {
    get() {
      return scrollTop;
    },
    set(value) {
      scrollTop = Number(value || 0);
    }
  });
  const row = (uri, position) => ({
    parentElement: scroller,
    textContent: `Playlist ${position}`,
    href: "",
    getAttribute(name) {
      const attributes = {
        "data-encore-id": "listRow",
        "aria-labelledby": `listrow-title-${uri}`,
        "aria-setsize": "6",
        "aria-posinset": String(position)
      };
      return attributes[name] || null;
    }
  });
  const rows = nativePlaylistUris.map(
    (uri, index) => row(uri, index + 1)
  );
  const duplicateTitle = {
    parentElement: scroller,
    textContent: "Playlist 1",
    href: "",
    getAttribute(name) {
      return name === "aria-labelledby"
        ? `listrow-title-${nativePlaylistUris[0]}`
        : null;
    }
  };
  const mountedRows = () => {
    if (!includeLast || scrollTop < 399) {
      return rows.slice(0, 5).concat(duplicateTitle);
    }
    return rows.slice(1).concat(duplicateTitle);
  };
  rootNode = {
    clientHeight: 0,
    scrollHeight: 0,
    parentElement: null,
    querySelectorAll(selector) {
      if (selector === "*") return [scroller];
      return mountedRows();
    }
  };
  scroller.parentElement = rootNode;
  return {
    sandbox: {
      document: {
        querySelector() {
          return rootNode;
        }
      },
      Event: class Event {
        constructor(type, init) {
          this.type = type;
          this.bubbles = Boolean(init && init.bubbles);
        }
      },
      setTimeout(callback) {
        callback();
        return 1;
      }
    },
    scroller
  };
}

test("Phase 3 requests complete native catalogs before and after Offline", () => {
  const flow = readFlow();
  const captures = flow.actions.filter((step) =>
    step.action === "captureNativeLibrarySelectionState"
  );
  const exercise = flow.actions.find((step) =>
    step.action === "exercisePreservedLibraryEntriesWithRealPointer"
  );

  assert.deepEqual(
    captures.map((step) => ({
      label: step.label,
      scope: step.scope
    })),
    [
      {
        label: "before-offline",
        scope: "all-playlist-identities"
      },
      {
        label: "after-offline",
        scope: "all-playlist-identities"
      }
    ]
  );
  assert.equal(exercise.beforeLabel, "before-offline");
  assert.equal(exercise.strictTarget, true);
  assert.equal(exercise.requireExactRoute, true);
});

test("all-playlist-identities captures the full sorted catalog, not mounted rows", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const expressions = [];
  const context = {
    session: {
      async evaluate(expression) {
        expressions.push(expression);
        if (
          expression.includes("__studifySemanticRuntime.action") &&
          expression.includes('"captureNativeLibrarySelectionState"')
        ) {
          return JSON.stringify({
            success: true,
            snapshot: {
              visibleUris: ["spotify:playlist:middle"],
              downloadedSelected: false
            }
          });
        }
        if (
          expression.includes("__studifySemanticRuntime.action") &&
          expression.includes('"captureNativeLibraryCatalog"')
        ) {
          return JSON.stringify({
            success: false,
            count: 0,
            uris: []
          });
        }
        if (
          expression.includes(
            "studify-macos-native-library-catalog-v1"
          )
        ) {
          return {
            success: true,
            complete: true,
            completeStatus: "complete",
            count: 4,
            expectedSetSize: 3,
            observedRowCount: 3,
            uris: [
              "spotify:playlist:zulu",
              "spotify:playlist:alpha",
              "spotify:playlist:middle",
              "spotify:playlist:alpha"
            ]
          };
        }
        if (expression.includes("__studifyNativeLibrarySelectionSnapshots")) {
          return true;
        }
        throw new Error(`Unexpected evaluation: ${expression.slice(0, 120)}`);
      }
    },
    librarySelectionSnapshots: {}
  };
  const result = await createActionRegistry(context)
    .get("captureNativeLibrarySelectionState")({
      label: "before-offline",
      scope: "all-playlist-identities",
      failureStatus: "feature-failed"
    });

  assert.equal(result.success, true);
  assert.equal(
    expressions.filter((expression) =>
      expression.includes('"captureNativeLibraryCatalog"')
    ).length,
    1
  );
  assert.deepEqual(result.result.snapshot.mountedUris, [
    "spotify:playlist:middle"
  ]);
  assert.deepEqual(result.result.snapshot.visibleUris, playlistUris);
  assert.notDeepEqual(
    result.result.snapshot.visibleUris,
    result.result.snapshot.mountedUris
  );
  assert.equal(result.result.snapshot.scope, "all-playlist-identities");
  assert.equal(result.result.snapshot.completeCatalogCaptured, true);
  assert.equal(
    result.result.snapshot.completeCatalogStatus,
    "complete"
  );
  assert.equal(
    result.result.snapshot.completeCatalogExpectedSetSize,
    playlistUris.length
  );
  assert.equal(
    expressions.filter((expression) =>
      expression.includes(
        "studify-macos-native-library-catalog-v1"
      )
    ).length,
    1
  );
  assert.deepEqual(
    context.librarySelectionSnapshots["before-offline"].visibleUris,
    playlistUris
  );
});

test("after-Offline capture replaces a transient Downloaded snapshot with two stable neutral samples", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  let captureCount = 0;
  const transientSnapshot = {
    mounted: true,
    selectedFilters: ["Downloaded"],
    visibleUris: [],
    downloadedSelected: true
  };
  const neutralSnapshot = {
    mounted: true,
    selectedFilters: [],
    visibleUris: playlistUris,
    downloadedSelected: false
  };
  const offlineProbe = {
    studifyMode: "offline",
    navigatorOnline: false,
    studifyOfflineSignalActive: true,
    studifyLibrarySelectionGuardInstalled: true,
    studifyLibrarySelectionCurrentFilters: [],
    studifyLibrarySelectionMissingAfterOfflineUris: []
  };
  const context = {
    session: {
      async evaluate(expression) {
        if (
          expression.includes("__studifySemanticRuntime.action") &&
          expression.includes('"captureNativeLibrarySelectionState"')
        ) {
          captureCount += 1;
          const snapshot = captureCount <= 2
            ? transientSnapshot
            : neutralSnapshot;
          return JSON.stringify({
            success: true,
            snapshot,
            probe: offlineProbe
          });
        }
        if (
          expression.includes("__studifySemanticRuntime.action") &&
          expression.includes('"captureNativeLibraryCatalog"')
        ) {
          return JSON.stringify({
            success: false,
            count: 0,
            uris: []
          });
        }
        if (
          expression.includes(
            "studify-macos-native-library-catalog-v1"
          )
        ) {
          return {
            success: true,
            complete: true,
            completeStatus: "complete",
            source: "studify-macos-native-library-catalog-v1",
            uris: playlistUris,
            expectedSetSize: playlistUris.length,
            observedRowCount: playlistUris.length
          };
        }
        if (
          expression.includes(
            "__studifyNativeLibrarySelectionSnapshots"
          )
        ) return true;
        throw new Error(
          `Unexpected evaluation: ${expression.slice(0, 120)}`
        );
      }
    },
    librarySelectionSnapshots: {}
  };

  const result = await createActionRegistry(context)
    .get("captureNativeLibrarySelectionState")({
      label: "after-offline",
      scope: "all-playlist-identities",
      waitForOfflineSelectionSettlement: true,
      offlineSelectionIntervalMs: 0,
      offlineSelectionStableSamples: 2,
      failureStatus: "feature-failed"
    });

  assert.equal(result.success, true);
  assert.equal(captureCount, 4);
  assert.equal(result.result.snapshot.downloadedSelected, false);
  assert.deepEqual(result.result.snapshot.selectedFilters, []);
  assert.equal(
    result.result.snapshot.offlineSelectionSettled,
    true
  );
  assert.equal(
    result.result.snapshot.offlineSelectionSettleAttempts,
    3
  );
  assert.equal(
    result.result.snapshot.offlineSelectionStableSamples,
    2
  );
  assert.deepEqual(
    context.librarySelectionSnapshots["after-offline"].visibleUris,
    playlistUris
  );
});

test("every strict Mac post-Offline library capture requests settlement", () => {
  const flowNames = [
    "macos-native-local-files-row.json",
    "macos-native-local-files-post-next-row-selection.json",
    "macos-native-local-files-skip-latency.json",
    "macos-native-offline-library-selection.json"
  ];
  for (const flowName of flowNames) {
    const flow = JSON.parse(fs.readFileSync(
      path.resolve(
        root,
        "tests/platform/macos/flows",
        flowName
      ),
      "utf8"
    ));
    const afterCapture = flow.actions.find((step) =>
      step.action === "captureNativeLibrarySelectionState" &&
      step.label === "after-offline"
    );
    assert.ok(afterCapture, `${flowName} has an after-Offline capture`);
    assert.equal(
      afterCapture.waitForOfflineSelectionSettlement,
      true,
      `${flowName} waits for the native filter guard`
    );
  }
});

test("Mac native listRow collector deduplicates and completes a virtualized six-row library", async () => {
  const { buildMacNativeLibraryCatalogExpression } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const expression = buildMacNativeLibraryCatalogExpression({
    settleMs: 0
  });
  assert.match(expression, /data-encore-id='listRow'/);
  assert.match(expression, /aria-labelledby/);
  assert.match(expression, /aria-setsize/);
  assert.match(expression, /aria-posinset/);
  assert.match(expression, /scroller\.scrollTop = nextTop/);
  const fixture = createVirtualNativeLibraryFixture({
    originalTop: 57
  });
  const result = await vm.runInNewContext(
    expression,
    fixture.sandbox
  );

  assert.equal(result.success, true);
  assert.equal(result.complete, true);
  assert.equal(result.completeStatus, "complete");
  assert.equal(result.expectedSetSize, 6);
  assert.equal(result.observedRowCount, 6);
  assert.equal(result.count, 6);
  assert.deepEqual(Array.from(result.uris), nativePlaylistUris);
  assert.deepEqual(
    Array.from(result.seenPositions),
    [1, 2, 3, 4, 5, 6]
  );
  assert.equal(result.scrollerFound, true);
  assert.equal(result.reachedBottom, true);
  assert.equal(result.restoredScrollTop, 57);
  assert.equal(fixture.scroller.scrollTop, 57);
});

test("Mac native listRow collector reports incomplete when aria-setsize is not exhausted", async () => {
  const { buildMacNativeLibraryCatalogExpression } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const fixture = createVirtualNativeLibraryFixture({
    includeLast: false
  });
  const result = await vm.runInNewContext(
    buildMacNativeLibraryCatalogExpression({
      settleMs: 0,
      maximumPasses: 4
    }),
    fixture.sandbox
  );

  assert.equal(result.success, false);
  assert.equal(result.complete, false);
  assert.equal(result.completeStatus, "incomplete");
  assert.equal(result.expectedSetSize, 6);
  assert.equal(result.observedRowCount, 5);
  assert.equal(result.count, 5);
  assert.equal(
    result.reason,
    "macos-native-library-virtual-scan-incomplete"
  );
});

test("Mac native identity reveal scrolls an offscreen virtual row into the mounted set", async () => {
  const {
    buildMacNativeLibraryIdentityRevealExpression
  } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const fixture = createVirtualNativeLibraryFixture({
    originalTop: 0
  });
  const expression =
    buildMacNativeLibraryIdentityRevealExpression(
      nativePlaylistUris.at(-1),
      {
        settleMs: 0,
        maximumPasses: 4
      }
    );
  assert.doesNotMatch(expression, /Page\.bringToFront|\.click\(\)/);
  const result = await vm.runInNewContext(
    expression,
    fixture.sandbox
  );

  assert.equal(result.success, true);
  assert.equal(result.uri, nativePlaylistUris.at(-1));
  assert.equal(
    result.source,
    "studify-macos-native-library-reveal-v1"
  );
  assert.ok(result.passes >= 2);
  assert.equal(result.scrollerFound, true);
  assert.equal(fixture.scroller.scrollTop, 400);
});

test("dedicated Mac catalog action uses the same complete native-row fallback", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const expressions = [];
  const context = {
    session: {
      async evaluate(expression) {
        expressions.push(expression);
        if (
          expression.includes("__studifySemanticRuntime.action") &&
          expression.includes('"captureNativeLibraryCatalog"')
        ) {
          return JSON.stringify({
            success: false,
            count: 0,
            uris: []
          });
        }
        if (
          expression.includes(
            "studify-macos-native-library-catalog-v1"
          )
        ) {
          return {
            success: true,
            complete: true,
            completeStatus: "complete",
            expectedSetSize: 6,
            observedRowCount: 6,
            uris: nativePlaylistUris,
            count: nativePlaylistUris.length
          };
        }
        throw new Error(
          `Unexpected evaluation: ${expression.slice(0, 120)}`
        );
      }
    }
  };
  const result = await createActionRegistry(context)
    .get("captureNativeLibraryCatalog")({
      label: "macos-online-before-offline",
      failureStatus: "feature-failed"
    });

  assert.equal(result.success, true);
  assert.equal(result.result.complete, true);
  assert.equal(result.result.completeStatus, "complete");
  assert.equal(result.result.count, nativePlaylistUris.length);
  assert.equal(result.result.expectedSetSize, 6);
  assert.equal(
    context.nativeLibraryCatalogs[
      "macos-online-before-offline"
    ].complete,
    true
  );
  assert.deepEqual(
    context.nativeLibraryCatalogs[
      "macos-online-before-offline"
    ].uris,
    nativePlaylistUris
  );
  assert.equal(
    expressions.filter((expression) =>
      expression.includes(
        "studify-macos-native-library-catalog-v1"
      )
    ).length,
    1
  );
});

test("Mac preservation assertion compares complete runner catalogs rather than empty semantic snapshots", async () => {
  const { createAssertionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  let semanticProbeCount = 0;
  const completeCatalog = {
    uris: nativePlaylistUris,
    count: nativePlaylistUris.length,
    complete: true,
    completeStatus: "complete",
    expectedSetSize: 6,
    observedRowCount: 6
  };
  const context = {
    session: {
      async evaluate() {
        semanticProbeCount += 1;
        throw new Error(
          "complete Mac catalog assertion must not use semantic snapshots"
        );
      }
    },
    nativeLibraryCatalogs: {
      before: completeCatalog,
      after: {
        ...completeCatalog,
        uris: [...nativePlaylistUris].reverse()
      }
    }
  };
  const registry = createAssertionRegistry(context);
  const preserved = await registry
    .get("studifyNativeLibraryPreserved")({
      beforeLabel: "before",
      afterLabel: "after"
    });

  assert.equal(preserved.pass, true);
  assert.equal(preserved.checks.beforeComplete, true);
  assert.equal(preserved.checks.afterComplete, true);
  assert.equal(preserved.checks.exactIdentitySet, true);
  assert.equal(semanticProbeCount, 0);

  context.nativeLibraryCatalogs.after = {
    ...completeCatalog,
    complete: false,
    completeStatus: "incomplete",
    uris: nativePlaylistUris.slice(0, -1)
  };
  const incomplete = await registry
    .get("studifyNativeLibraryPreserved")({
      beforeLabel: "before",
      afterLabel: "after"
    });
  assert.equal(incomplete.pass, false);
  assert.ok(incomplete.mismatches.includes("afterComplete"));
  assert.ok(incomplete.mismatches.includes("exactIdentitySet"));
});

test("Phase 3 exercises every complete identity through CDP coordinates", async () => {
  const { createActionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/actions.mjs")
  );
  const exerciseUris = nativePlaylistUris.slice(0, 3);
  let route = "/";
  let pendingRoute = "";
  const pointerEvents = [];
  const revealedUris = [];
  const session = {
    async evaluate(expression) {
      if (
        expression.includes(
          "studify-macos-native-library-reveal-v1"
        )
      ) {
        const uri = exerciseUris.find((candidate) =>
          expression.includes(candidate)
        );
        assert.ok(uri, "the reveal must use a captured playlist URI");
        revealedUris.push(uri);
        return {
          success: true,
          source: "studify-macos-native-library-reveal-v1",
          uri,
          passes: uri === exerciseUris.at(-1) ? 2 : 0
        };
      }
      if (expression.includes("document.querySelectorAll")) {
        const uri = exerciseUris.find((candidate) =>
          expression.includes(candidate)
        );
        assert.ok(uri, "the pointer target must use a captured playlist URI");
        pendingRoute = `/playlist/${uri.split(":").pop()}`;
        return {
          found: true,
          hitInsideTarget: true,
          center: { x: 180, y: 240 },
          target: { tagName: "a", role: "link" },
          hitTarget: { tagName: "span" }
        };
      }
      if (expression.includes("Platform.History.location")) return route;
      throw new Error(`Unexpected evaluation: ${expression.slice(0, 120)}`);
    },
    async send(method, params) {
      pointerEvents.push({ method, params });
      if (
        method === "Input.dispatchMouseEvent" &&
        params.type === "mouseReleased"
      ) {
        route = pendingRoute;
      }
      return {};
    }
  };
  const context = {
    session,
    librarySelectionSnapshots: {
      "before-offline": {
        scope: "all-playlist-identities",
        visibleUris: exerciseUris
      }
    }
  };
  const result = await createActionRegistry(context)
    .get("exercisePreservedLibraryEntriesWithRealPointer")({
      beforeLabel: "before-offline",
      strictTarget: true,
      requireExactRoute: true,
      timeoutMs: 1_000,
      failureStatus: "feature-failed"
    });

  assert.equal(result.success, true);
  assert.equal(result.result.exercise.expectedCount, exerciseUris.length);
  assert.equal(result.result.exercise.selectedCount, exerciseUris.length);
  assert.deepEqual(
    result.result.exercise.records.map((record) => record.uri),
    exerciseUris
  );
  assert.deepEqual(revealedUris, exerciseUris);
  assert.ok(result.result.exercise.records.every((record) =>
    record.reveal && record.reveal.success === true
  ));
  assert.ok(result.result.exercise.records.every((record) =>
    record.input === "cdp-coordinate-pointer"
  ));
  assert.equal(
    pointerEvents.filter((event) =>
      event.method === "Input.dispatchMouseEvent" &&
      event.params.type === "mouseReleased"
    ).length,
    exerciseUris.length
  );
  assert.equal(
    pointerEvents.some((event) => event.method === "Page.bringToFront"),
    false
  );
});

test("Phase 3 assertions require complete before/after sets and real pointer records", async () => {
  const { createAssertionRegistry } = await import(
    moduleUrl("tests/platform/macos/runner/assertions.mjs")
  );
  const state = {
    studifyMode: "offline",
    navigatorOnline: false,
    studifyOfflineSignalActive: true,
    studifyLibrarySelectionCurrentFilters: [],
    studifyLibrarySelectionGuardInstalled: true,
    studifyLibrarySelectionMissingAfterOfflineUris: []
  };
  const snapshot = (mountedUris) => ({
    scope: "all-playlist-identities",
    completeCatalogCaptured: true,
    downloadedSelected: false,
    mountedUris,
    visibleUris: playlistUris
  });
  const context = {
    session: {
      async evaluate(expression) {
        if (expression.includes("__studifySemanticRuntime.probe")) {
          return state;
        }
        throw new Error(`Unexpected evaluation: ${expression.slice(0, 120)}`);
      }
    },
    librarySelectionSnapshots: {
      "before-offline": snapshot(["spotify:playlist:alpha"]),
      "after-offline": snapshot(["spotify:playlist:zulu"])
    },
    librarySelectionExercise: {
      expectedCount: playlistUris.length,
      selectedCount: playlistUris.length,
      records: playlistUris.map((uri) => ({
        uri,
        success: true,
        input: "cdp-coordinate-pointer"
      }))
    }
  };
  const registry = createAssertionRegistry(context);
  const step = {
    beforeLabel: "before-offline",
    afterLabel: "after-offline",
    expectedMissingCount: 0,
    timeoutMs: 1,
    intervalMs: 1
  };

  const preserved = await registry
    .get("studifyNativeLibrarySelectionPreserved")(step);
  assert.equal(preserved.pass, true);
  assert.equal(preserved.checks.fullScope, true);
  assert.equal(preserved.checks.completeCatalogs, true);
  assert.equal(preserved.checks.exactIdentitySet, true);
  assert.equal(preserved.observed.beforeMountedCount, 1);
  assert.equal(preserved.observed.beforeCount, playlistUris.length);

  const exercised = await registry
    .get("studifyNativeLibraryEntriesRestored")(step);
  assert.equal(exercised.pass, true);
  assert.equal(exercised.exercise.exactRealPointerExercise, true);

  context.librarySelectionSnapshots["after-offline"] = {
    ...snapshot(["spotify:playlist:zulu"]),
    visibleUris: playlistUris.slice(0, -1)
  };
  const incomplete = await registry
    .get("studifyNativeLibrarySelectionPreserved")(step);
  assert.equal(incomplete.pass, false);
  assert.ok(incomplete.mismatches.includes("exactIdentitySet"));

  context.librarySelectionSnapshots["after-offline"] =
    snapshot(["spotify:playlist:zulu"]);
  context.librarySelectionExercise.records[0].input = "dom-click";
  const synthetic = await registry
    .get("studifyNativeLibraryEntriesRestored")(step);
  assert.equal(synthetic.pass, false);
  assert.equal(synthetic.exercise.exactRealPointerExercise, false);
});
