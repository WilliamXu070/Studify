const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = process.cwd();
const semanticRoot = path.join(root, "tests", "platform", "core", "semantic");
const flowRoot = path.join(root, "tests", "platform", "flows");

function retainedVocabulary() {
  const actions = new Set();
  const assertions = new Set();
  for (const name of fs.readdirSync(flowRoot).filter((file) => file.endsWith(".json"))) {
    const flow = JSON.parse(fs.readFileSync(path.join(flowRoot, name), "utf8"));
    for (const step of flow.actions || []) {
      if (step.action && (!step.type || step.type === "semanticAction")) actions.add(step.action);
      if (step.assert) assertions.add(step.assert);
    }
  }
  return { actions, assertions };
}

function loadOwnershipModules() {
  const window = { __studifySemanticModules: {} };
  const context = vm.createContext({ window, globalThis: window });
  for (const name of fs.readdirSync(semanticRoot).filter((file) => file.endsWith(".js")).sort()) {
    vm.runInContext(fs.readFileSync(path.join(semanticRoot, name), "utf8"), context, { filename: name });
  }
  return window.__studifySemanticModules;
}

test("retained flows are fully owned by split semantic modules", () => {
  const vocabulary = retainedVocabulary();
  const modules = loadOwnershipModules();
  const owners = [modules.readiness, modules.navigationMode, modules.catalog, modules.connectivity, modules.nativeLocalFiles, modules.playback, modules.downloadCacheSoulseek, modules.diagnostics];
  const actions = new Set(owners.flatMap((owner) => Object.keys(owner.actions || {})));
  const assertions = new Set(owners.flatMap((owner) => Object.keys(owner.assertions || {})));

  for (const action of vocabulary.actions) {
    assert.equal(actions.has(action), true, `retained action ${action} has no semantic module owner`);
  }
  for (const assertion of vocabulary.assertions) {
    assert.equal(assertions.has(assertion), true, `retained assertion ${assertion} has no semantic module owner`);
  }
});

test("semantic entrypoint installs the stable window facade", () => {
  const window = { __studifySemanticModules: {} };
  const context = vm.createContext({ window, globalThis: window });
  for (const name of fs.readdirSync(semanticRoot).filter((file) => file.endsWith(".js")).sort()) {
    vm.runInContext(fs.readFileSync(path.join(semanticRoot, name), "utf8"), context, { filename: name });
  }
  vm.runInContext(fs.readFileSync(path.join(root, "tests", "platform", "core", "semantic-runtime.js"), "utf8"), context);

  assert.equal(window.__studifySemanticRuntime.version, "2.2.0");
  assert.equal(typeof window.__studifySemanticRuntime.probe, "function");
  assert.equal(typeof window.__studifySemanticRuntime.action, "function");
  assert.equal(typeof window.__studifySemanticRuntime.assert, "function");
});

test("native Local Files semantics strictly target the mounted playlist primary control", () => {
  const source = fs.readFileSync(path.join(semanticRoot, "nativeLocalFiles.js"), "utf8");
  const interactions = [];
  const container = {};
  const makeButton = (kind, label) => ({
    kind,
    getAttribute(name) {
      if (name === "aria-label") return label;
      if (name === "data-encore-id") return "buttonPrimary";
      if (name === "data-is-icon-only") return "true";
      return "";
    },
    closest(selector) {
      if (/tracklist-row|footer|nav|now-playing-bar/.test(selector)) return kind === "header" ? null : container;
      if (/main-playButton-PlayButton|main-actionBar-ActionBarRow/.test(selector)) return kind === "header" ? container : null;
      return null;
    }
  });
  const header = makeButton("header", "Play Test");
  const row = makeButton("row", "Play Chopin");
  const bottom = makeButton("bottom", "Pause");
  const main = { querySelectorAll: () => [row, header, bottom] };
  const window = {
    __studifySemanticModules: {
      shared: {
        visible: () => true,
        interact(node) {
          interactions.push(node);
          return true;
        }
      }
    },
    document: { querySelector: () => main },
    location: { href: "https://xpui.app.spotify.com/playlist/1234567890123456789012" }
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const action = window.__studifySemanticModules.nativeLocalFiles.actions.clickMountedPlaylistPrimaryPlay;
  const state = {
    studifyMode: "offline",
    studifyLocalFilesCurrentPlaylistUri: "spotify:playlist:1234567890123456789012",
    studifyNativeLocalPlayableRowCount: 3
  };
  const result = action({}, { shared: window.__studifySemanticModules.shared, probe: () => state });

  assert.equal(result.success, true);
  assert.equal(result.candidateCount, 1);
  assert.deepEqual(interactions, [header]);
  assert.match(source, /\.main-playButton-PlayButton/);
  assert.match(source, /playlist-primary-play-button-ambiguous/);
});

test("native Local Files probe and assertions expose deterministic transport and computed presentation contracts", () => {
  const probeSource = fs.readFileSync(path.join(semanticRoot, "stateProbe.js"), "utf8");
  const nativeSource = fs.readFileSync(path.join(semanticRoot, "nativeLocalFiles.js"), "utf8");
  for (const field of [
    "studifyLocalFilesActivePlaylistUri",
    "studifyLocalFilesLastActivationSurface",
    "studifyLocalFilesLastTransportAction",
    "studifyLocalFilesPauseRequestCount",
    "studifyLocalFilesResumeRequestCount",
    "studifyLocalFilesDuplicateSuppressionCount",
    "studifyLocalFilesValidatedMappingCount",
    "studifyLocalFilesValidatedMappings",
    "studifyLocalFilesMappingInvalidatedCount",
    "studifyLocalFilesFolderRescanCount",
    "studifyLocalFilesRestrictionObservedAt",
    "studifyLocalFilesPresentationAppliedAt",
    "studifyNativeLocalFullyVisiblePlayableRowCount",
    "studifyNativeLocalDimUnavailableRowCount",
    "studifyNativeLocalInertUnavailableRowCount",
    "studifyNativeLocalActiveAccentRowCount",
    "studifyNativeLocalActiveRowControlState",
    "studifyNativeLocalPlaylistHeaderControlState"
  ]) {
    assert.match(probeSource, new RegExp(field), `state probe should expose ${field}`);
  }
  for (const contract of [
    "markNativeLocalFilesPlaybackBaseline",
    "markNativeLocalFilesOnlineCleanupBaseline",
    "studifyNativeLocalHeaderPlaybackActive",
    "studifyNativeLocalHeaderPlaybackPaused",
    "studifyNativeLocalHeaderPlaybackResumed",
    "studifyNativeLocalRowPlaybackActive",
    "studifyNativeLocalRouteStable"
  ]) {
    assert.match(nativeSource, new RegExp(contract), `native Local Files semantics should own ${contract}`);
  }
  assert.match(nativeSource, /expectedPlayDelta/);
  assert.match(nativeSource, /expectedDedupDelta/);
  assert.match(nativeSource, /spotify:internal:local-files/);
  assert.match(nativeSource, /successfulPlaybackPresentation/);
  assert.match(probeSource, /rowStyle\.getPropertyValue\("--text-bright-accent"\)/,
    "accent diagnostics should resolve Spotify's inherited row-scoped theme variable");
  assert.ok((nativeSource.match(/successfulPlaybackPresentation\(state\)/g) || []).length >= 9,
    "every active, paused, resumed, moved, and returned playback contract should require failure-safe presentation evidence");
});

test("native Local Files readiness requires the enabled setting and four explicit public/raw playability flags", () => {
  const source = fs.readFileSync(path.join(semanticRoot, "nativeLocalFiles.js"), "utf8");
  const window = {
    __studifySemanticModules: { shared: { normalize: (value) => String(value || "").trim().toLowerCase() } },
    location: { href: "https://xpui.app.spotify.com/playlist/1234567890123456789012" }
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const assertions = window.__studifySemanticModules.nativeLocalFiles.assertions;
  const mapping = {
    publicPlayable: true,
    rawPlayable: true,
    playableLocalTrack: true,
    locallyPlayable: true
  };
  const readyState = {
    studifyLocalFilesStatus: "ready",
    studifyLocalFilesEnabled: true,
    studifyLocalFilesFolderRegistered: true,
    studifyLocalFilesIndexedCount: 3,
    studifyLocalFilesMappedCount: 3,
    studifyLocalFilesValidatedMappingCount: 3,
    studifyLocalFilesValidatedMappings: [mapping, mapping, mapping],
    studifyLocalFilesFolderRescanCount: 1
  };
  const payload = { minPlayableRows: 3, minValidatedMappings: 3 };

  assert.equal(assertions.studifyNativeLocalFilesReady(payload, readyState).pass, true);
  assert.equal(assertions.studifyNativeLocalFilesReady(payload, { ...readyState, studifyLocalFilesEnabled: false }).pass, false);
  assert.equal(assertions.studifyNativeLocalFilesReady(payload, {
    ...readyState,
    studifyLocalFilesValidatedMappings: [mapping, mapping, { ...mapping, locallyPlayable: false }]
  }).pass, false);
});

test("native Local Files playback cannot report successful UI before presentation or with an availability restriction", () => {
  const source = fs.readFileSync(path.join(semanticRoot, "nativeLocalFiles.js"), "utf8");
  const window = {
    __studifySemanticModules: { shared: { normalize: (value) => String(value || "").trim().toLowerCase() } },
    location: { href: "https://xpui.app.spotify.com/playlist/1234567890123456789012" }
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const assertion = window.__studifySemanticModules.nativeLocalFiles.assertions.studifyNativeLocalPlaybackActive;
  const successfulState = {
    studifyLocalFilesPlayerIsPlaying: true,
    studifyLocalFilesPlayerItemUri: "spotify:local:artist:album:title:12000",
    studifyLocalFilesContextUri: "spotify:internal:local-files",
    studifyLocalFilesActiveSourceTrackUri: "spotify:track:1234567890123456789012",
    studifyLocalFilesActiveSourceTitle: "Fixture",
    spotifyNativeNowPlayingText: "Fixture",
    studifyNativeLocalPlayingRowCount: 1,
    studifyLocalFilesPlayRequestCount: 1,
    studifyNativeLocalActiveAccentRowCount: 1,
    studifyNativeLocalActiveRowControlState: "pause",
    studifyLocalFilesPlayerAvailabilityRestriction: "",
    studifyLocalFilesPresentationAppliedAt: "2026-07-22T12:00:00.000Z"
  };

  assert.equal(assertion({}, successfulState).pass, true);
  assert.equal(assertion({}, { ...successfulState, studifyLocalFilesPresentationAppliedAt: "" }).pass, false);
  assert.equal(assertion({}, {
    ...successfulState,
    studifyLocalFilesPlayerAvailabilityRestriction: "local_file_not_found",
    studifyLocalFilesRestrictionObservedAt: "2026-07-22T12:00:01.000Z"
  }).pass, false);
});

test("Soulseek completion reports stable terminal failures without waiting for the full download timeout", () => {
  const source = fs.readFileSync(path.join(semanticRoot, "downloadCacheSoulseek.js"), "utf8");
  const window = {
    __studifySemanticModules: {
      shared: {
        normalize: (value) => String(value || "").trim().toLowerCase(),
        queryVisible: () => []
      }
    },
    document: { querySelector: () => null }
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const assertion = window.__studifySemanticModules.downloadCacheSoulseek.assertions.studifyBackendDownloadHandleCompleted;
  const result = assertion(
    { playlist: "Test", expectedTracks: 4 },
    {
      studifyBackendClientInstalled: true,
      studifyBackendDownloadRequestTargetUrl: "http://127.0.0.1:8000/download",
      studifyBackendDownloadRequestSpotifyTokenSent: false,
      studifyBackendDownloadStatus: "audio_incomplete",
      studifyBackendDownloadLastErrorCode: "audio_incomplete",
      studifyBackendDownloadTrackCount: 4,
      studifyDownloadCachePlaylistSummaries: [{ name: "Test", audioTrackCount: 3 }]
    }
  );

  assert.equal(result.pass, false);
  assert.equal(result.terminalFailure, true);
  assert.equal(result.actual.status, "audio_incomplete");
  assert.equal(result.actual.lastErrorCode, "audio_incomplete");
  assert.equal(result.actual.expectedAudioCount, 4);
  assert.equal(result.actual.actualAudioCount, 3);
  assert.match(
    fs.readFileSync(path.join(root, "tests", "platform", "runner", "lib", "SemanticExecution.ps1"), "utf8"),
    /terminalFailure/
  );
});

test("semantic runtime detects but never owns legacy replacement surfaces", () => {
  const entrypoint = path.join(root, "tests", "platform", "core", "semantic-runtime.js");
  const moduleFiles = fs.readdirSync(semanticRoot).filter((file) => file.endsWith(".js"));
  const rendererSource = [entrypoint]
    .concat(moduleFiles.filter((file) => file !== "stateProbe.js").map((file) => path.join(semanticRoot, file)))
    .map((file) => fs.readFileSync(file, "utf8"))
    .join("\n");
  const probeSource = fs.readFileSync(path.join(semanticRoot, "stateProbe.js"), "utf8");

  assert.doesNotMatch(rendererSource, /data-studify-seeded-playlist|studifyOfflinePlaylistRowsFallbackRendered|studifyOfflineSeededPlaylistIntegrated/);
  assert.match(probeSource, /legacyReplacementSurfaceVisible/);
  assert.match(probeSource, /data-studify-seeded-playlist/);
});
