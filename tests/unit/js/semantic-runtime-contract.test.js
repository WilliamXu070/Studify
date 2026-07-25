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
  const owners = [modules.readiness, modules.navigationMode, modules.catalog, modules.connectivity, modules.connect, modules.nativeLocalFiles, modules.playback, modules.downloadCacheSoulseek, modules.diagnostics];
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

  assert.equal(window.__studifySemanticRuntime.version, "2.3.0");
  assert.equal(typeof window.__studifySemanticRuntime.probe, "function");
  assert.equal(typeof window.__studifySemanticRuntime.action, "function");
  assert.equal(typeof window.__studifySemanticRuntime.assert, "function");
});

test("Connect semantic module proxies the production adapter and exposes ownership diagnostics", () => {
  const connectSource = fs.readFileSync(path.join(semanticRoot, "connect.js"), "utf8");
  const probeSource = fs.readFileSync(path.join(semanticRoot, "stateProbe.js"), "utf8");
  assert.match(connectSource, /global\.__studifyNativeConnectOwnership/);
  for (const method of [
    "startVirtualConnectSession",
    "setVirtualConnectScenario",
    "emitVirtualRemotePlayback",
    "emitVirtualRemoteTransfer",
    "reconnectVirtualDevice",
    "stopVirtualConnectSession"
  ]) {
    assert.match(connectSource, new RegExp(`invokeAdapter\\("${method}"`));
  }
  assert.doesNotMatch(connectSource, /new Audio|AudioContext|HTMLAudioElement/);
  for (const field of [
    "studifyConnectActiveOwner",
    "studifyConnectLocalReachable",
    "studifyConnectRemoteReachable",
    "studifyConnectIsolationConfirmed",
    "studifyConnectLocalPlaybackId",
    "studifyConnectRemoteSessionId",
    "studifyConnectIgnoredRemoteEventCount",
    "studifyConnectFailureReason"
  ]) {
    assert.match(probeSource, new RegExp(field));
  }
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
  assert.match(nativeSource, /waitForPreparedPlaylistAdapter/);
  assert.match(nativeSource, /adapter\.refresh\(\{ timeoutMs:/,
    "cross-playlist activation should wait for the adapter to remap the newly mounted native route");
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

test("offline toggle playback fingerprint treats a restricted buffering local item as non-playing", () => {
  const source = fs.readFileSync(path.join(semanticRoot, "connectivity.js"), "utf8");
  const item = {
    uri: "spotify:local:artist:album:unavailable:12000",
    metadata: { availability_restrictions: "local_file_not_found" }
  };
  function runAssertion(playerState) {
    const window = {
      __studifySemanticModules: { shared: {} },
      __studifySpotifyHomeViewportBaseline: {
        playback: {
          itemUri: item.uri,
          contextUri: "spotify:internal:local-files",
          playing: false
        },
        playRequestCount: 0,
        pauseRequestCount: 0,
        resumeRequestCount: 0
      },
      Spicetify: {
        Player: {
          data: {
            item,
            context: { uri: "spotify:internal:local-files" },
            isPaused: false,
            isBuffering: true
          },
          isPlaying: () => true,
          getProgress: () => 0
        },
        Platform: {
          PlayerAPI: { getState: () => playerState }
        }
      }
    };
    vm.runInContext(source, vm.createContext({ window, globalThis: window }));
    const connectivity = window.__studifySemanticModules.connectivity;
    return {
      fingerprint: connectivity.playbackFingerprint(),
      pass: connectivity.assertions.studifyOfflineToggleDidNotMutatePlayback({}, {
        studifyLocalFilesPlayRequestCount: 0,
        studifyLocalFilesPauseRequestCount: 0,
        studifyLocalFilesResumeRequestCount: 0
      }).pass
    };
  }

  const restricted = runAssertion({
    item,
    context: { uri: "spotify:internal:local-files" },
    isPaused: false,
    isBuffering: true
  });
  assert.equal(restricted.fingerprint.playing, false);
  assert.equal(restricted.pass, true);
  const playing = runAssertion({
    item: { ...item, metadata: {} },
    context: { uri: "spotify:internal:local-files" },
    isPaused: false,
    isBuffering: false
  });
  assert.equal(playing.fingerprint.playing, true, JSON.stringify(playing.fingerprint));
  assert.equal(playing.pass, false,
    "a genuinely playing local item must still be detected as a playback mutation");
});

test("Spotify native repeat tri-state maps false, true, and mixed to Off, Context, and One", () => {
  const source = fs.readFileSync(path.join(semanticRoot, "stateProbe.js"), "utf8");
  const window = { __studifySemanticModules: {} };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const decode = window.__studifySemanticModules.stateProbe.nativeToggleState;
  const control = (label, checked) => ({
    getAttribute(name) {
      if (name === "aria-label") return label;
      if (name === "aria-checked") return checked;
      return "";
    }
  });

  assert.equal(decode(control("Enable repeat", "false"), "repeat"), "off");
  assert.equal(decode(control("Enable repeat one", "true"), "repeat"), "context");
  assert.equal(decode(control("Disable repeat", "mixed"), "repeat"), "one");
});

test("repeat state action deterministically cycles Off to Context to One and back Off", async () => {
  const source = fs.readFileSync(path.join(semanticRoot, "nativeLocalFiles.js"), "utf8");
  const states = [
    { mode: "off", aria: "Enable repeat", checked: "false" },
    { mode: "context", aria: "Enable repeat one", checked: "true" },
    { mode: "one", aria: "Disable repeat", checked: "mixed" }
  ];
  let index = 0;
  const button = {
    getAttribute(name) {
      if (name === "aria-label") return states[index].aria;
      if (name === "aria-checked") return states[index].checked;
      return "";
    },
    closest: () => null
  };
  const bottom = {};
  const shared = {
    normalize: (value) => String(value || "").trim().toLowerCase(),
    queryVisible: () => [button],
    interact() {
      index = (index + 1) % states.length;
      return true;
    }
  };
  const window = {
    __studifySemanticModules: { shared },
    __studifyNativeLocalFilesAcceptancePlan: { tracks: [{ sourceUri: "spotify:track:1234567890123456789012" }] },
    document: { querySelector: () => bottom },
    location: { href: "https://xpui.app.spotify.com/playlist/1234567890123456789012" },
    setTimeout
  };
  const probe = () => ({
    studifyMode: "offline",
    spotifyNativeRepeatState: states[index].mode,
    spotifyNativeRepeatAria: states[index].aria,
    spotifyNativeRepeatChecked: states[index].checked
  });
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const action = window.__studifySemanticModules.nativeLocalFiles.actions.setSpotifyNativeRepeatState;

  const one = await action({ state: "one", transitionTimeoutMs: 200 }, { shared, probe });
  assert.equal(one.success, true);
  assert.equal(one.attempts, 2);
  assert.deepEqual(Array.from(one.transitions, (entry) => entry.to), ["context", "one"]);

  const off = await action({ state: "off", transitionTimeoutMs: 200 }, { shared, probe });
  assert.equal(off.success, true);
  assert.equal(off.attempts, 1);
  assert.equal(off.transitions[0].checkedAfter, "false");
});

test('native Next under Repeat One skips explicitly and returns Spotify to playlist repeat', async () => {
  const source = fs.readFileSync(path.join(semanticRoot, 'nativeLocalFiles.js'), 'utf8');
  const tracks = [
    { sourceUri: 'spotify:track:1111111111111111111111', localUri: 'spotify:local:Artist:Album:One:200', title: 'One' },
    { sourceUri: 'spotify:track:2222222222222222222222', localUri: 'spotify:local:Artist:Album:Two:200', title: 'Two' },
    { sourceUri: 'spotify:track:3333333333333333333333', localUri: 'spotify:local:Artist:Album:Three:200', title: 'Three' }
  ];
  const nextButton = { closest: () => null };
  const bottom = {};
  let state = {
    currentRoute: '/playlist/1234567890123456789012',
    studifyLocalFilesActiveSourceTrackUri: tracks[0].sourceUri,
    studifyLocalFilesActiveLocalUri: tracks[0].localUri,
    studifyLocalFilesPlayerItemUri: tracks[0].localUri,
    studifyLocalFilesPlayerItemTitle: tracks[0].title,
    studifyLocalFilesPlayerIsPlaying: true,
    studifyLocalFilesPlayRequestCount: 1,
    spotifyNativeRepeatState: 'one'
  };
  const shared = {
    normalize: (value) => String(value || '').trim().toLowerCase(),
    queryVisible: () => [nextButton],
    interact() {
      state = {
        ...state,
        studifyLocalFilesActiveSourceTrackUri: tracks[1].sourceUri,
        studifyLocalFilesActiveLocalUri: tracks[1].localUri,
        studifyLocalFilesPlayerItemUri: tracks[1].localUri,
        studifyLocalFilesPlayerItemTitle: tracks[1].title,
        spotifyNativeRepeatState: 'context'
      };
      return true;
    }
  };
  const window = {
    __studifySemanticModules: { shared },
    __studifyNativeLocalFilesAcceptancePlan: { tracks },
    __studifyNativeLocalFilesPlaybackBaseline: { route: state.currentRoute },
    document: { querySelector: () => bottom },
    location: { href: 'https://xpui.app.spotify.com/playlist/1234567890123456789012' },
    setTimeout
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const module = window.__studifySemanticModules.nativeLocalFiles;

  const result = await module.actions.clickSpotifyNativeNext(
    { expectedTrackIndex: 1, transitionTimeoutMs: 500, transitionSettleMs: 0 },
    { shared, probe: () => state }
  );
  const assertion = module.assertions.studifyNativeManualNextReachedPreparedTrack(
    { expectedTrackIndex: 1, expectedRepeatState: 'context', expectedPlayDelta: 1 },
    state
  );

  assert.equal(result.success, true);
  assert.equal(result.beforeIndex, 0);
  assert.equal(result.actualSourceUri, tracks[1].sourceUri);
  assert.equal(window.__studifyNativeManualNextBaseline.repeatState, 'one');
  assert.equal(state.spotifyNativeRepeatState, 'context');
  assert.equal(assertion.pass, true);
});

test('native Next follows Spotify player-item identity when adapter presentation state is stale', async () => {
  const source = fs.readFileSync(path.join(semanticRoot, 'nativeLocalFiles.js'), 'utf8');
  const tracks = [
    { sourceUri: 'spotify:track:1111111111111111111111', localUri: 'spotify:local:Artist:Album:One:200', title: 'One' },
    { sourceUri: 'spotify:track:2222222222222222222222', localUri: 'spotify:local:Artist:Album:Two:200', title: 'Two' },
    { sourceUri: 'spotify:track:3333333333333333333333', localUri: 'spotify:local:Artist:Album:Three:200', title: 'Three' }
  ];
  const nextButton = { closest: () => null };
  const bottom = {};
  let state = {
    currentRoute: '/playlist/1234567890123456789012',
    studifyLocalFilesActiveSourceTrackUri: tracks[2].sourceUri,
    studifyLocalFilesActiveLocalUri: tracks[2].localUri,
    studifyLocalFilesPlayerItemUri: tracks[0].localUri,
    studifyLocalFilesPlayerItemTitle: tracks[0].title,
    studifyLocalFilesPlayerIsPlaying: true,
    studifyLocalFilesPlayRequestCount: 1,
    spotifyNativeRepeatState: 'context'
  };
  const shared = {
    normalize: (value) => String(value || '').trim().toLowerCase(),
    queryVisible: () => [nextButton],
    interact() {
      state = {
        ...state,
        studifyLocalFilesPlayerItemUri: tracks[1].localUri,
        studifyLocalFilesPlayerItemTitle: tracks[1].title
      };
      return true;
    }
  };
  const window = {
    __studifySemanticModules: { shared },
    __studifyNativeLocalFilesAcceptancePlan: { tracks },
    __studifyNativeLocalFilesPlaybackBaseline: { route: state.currentRoute },
    document: { querySelector: () => bottom },
    location: { href: 'https://xpui.app.spotify.com/playlist/1234567890123456789012' },
    setTimeout
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const module = window.__studifySemanticModules.nativeLocalFiles;

  const result = await module.actions.clickSpotifyNativeNext(
    { expectedTrackIndex: 1, transitionTimeoutMs: 500, transitionSettleMs: 0 },
    { shared, probe: () => state }
  );
  const assertion = module.assertions.studifyNativeManualNextReachedPreparedTrack(
    { expectedTrackIndex: 1, expectedRepeatState: 'context', expectedPlayDelta: 1 },
    state
  );

  assert.equal(result.success, true);
  assert.equal(result.beforeIndex, 0);
  assert.equal(result.actualSourceUri, tracks[1].sourceUri);
  assert.equal(assertion.pass, true);
});

test('repeat bootstrap pauses inherited Windows playback but never touches a remote Connect owner', async () => {
  const source = fs.readFileSync(path.join(semanticRoot, 'nativeLocalFiles.js'), 'utf8');
  const playPause = {
    getAttribute: (name) => name === 'aria-label' ? state.spotifyPlayPauseAria : '',
    closest: () => null
  };
  let owner = 'local';
  let clickCount = 0;
  let state = {
    spotifyPlayPauseAria: 'Pause',
    studifyLocalFilesPlayerIsPlaying: true
  };
  const shared = {
    normalize: (value) => String(value || '').trim().toLowerCase(),
    queryVisible: () => [playPause],
    interact() {
      clickCount += 1;
      state = { ...state, spotifyPlayPauseAria: 'Play', studifyLocalFilesPlayerIsPlaying: false };
      return true;
    }
  };
  const window = {
    __studifySemanticModules: { shared },
    __studifyNativeConnectOwnership: { refresh: () => ({ activeOwner: owner }) },
    document: { querySelector: () => ({}) },
    location: { href: 'https://xpui.app.spotify.com/' },
    setTimeout
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const action = window.__studifySemanticModules.nativeLocalFiles.actions.pauseCurrentLocalPlaybackForTestBootstrap;

  const local = await action({ transitionTimeoutMs: 200 }, { shared, probe: () => state });
  owner = 'remote';
  state = { spotifyPlayPauseAria: 'Pause', studifyLocalFilesPlayerIsPlaying: true };
  const remote = await action({ transitionTimeoutMs: 200 }, { shared, probe: () => state });

  assert.equal(local.success, true);
  assert.equal(local.changed, true);
  assert.equal(remote.success, true);
  assert.equal(remote.changed, false);
  assert.equal(remote.reason, 'non-local-owner-left-untouched');
  assert.equal(clickCount, 1);
});

test("repeat flow can deterministically normalize Spotify Shuffle to Off", async () => {
  const source = fs.readFileSync(path.join(semanticRoot, "nativeLocalFiles.js"), "utf8");
  let shuffleState = "on";
  let clicks = 0;
  const button = {
    getAttribute: () => "",
    closest: () => null
  };
  const shared = {
    normalize: (value) => String(value || "").trim().toLowerCase(),
    queryVisible: () => [button],
    interact() {
      clicks += 1;
      shuffleState = shuffleState === "on" ? "off" : "on";
      return true;
    }
  };
  const window = {
    __studifySemanticModules: { shared },
    __studifyNativeLocalFilesAcceptancePlan: { tracks: [{ sourceUri: "spotify:track:1234567890123456789012" }] },
    document: { querySelector: () => ({}) },
    location: { href: "https://xpui.app.spotify.com/playlist/1234567890123456789012" },
    setTimeout
  };
  const probe = () => ({
    studifyMode: "offline",
    spotifyNativeShuffleState: shuffleState
  });
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const action = window.__studifySemanticModules.nativeLocalFiles.actions.setSpotifyNativeShuffleState;

  const changed = await action({ state: "off", transitionTimeoutMs: 200 }, { shared, probe });
  const unchanged = await action({ state: "off", transitionTimeoutMs: 200 }, { shared, probe });

  assert.equal(changed.success, true);
  assert.equal(changed.changed, true);
  assert.equal(unchanged.success, true);
  assert.equal(unchanged.changed, false);
  assert.equal(clicks, 1);
});

test('real progress drag baseline uses schema duration without invoking a seek API', () => {
  const source = fs.readFileSync(path.join(semanticRoot, 'nativeLocalFiles.js'), 'utf8');
  const sourceUri = 'spotify:track:1234567890123456789012';
  let seekCalls = 0;
  const shared = {
    normalize: (value) => String(value || '').trim().toLowerCase(),
    queryVisible: () => [],
    interact: () => false
  };
  const state = {
    studifyLocalFilesActiveSourceTrackUri: sourceUri,
    studifyLocalFilesActiveLocalUri: 'spotify:local:Artist:Album:Song:266',
    studifyLocalFilesPlayerItemDurationMs: 0,
    studifyLocalFilesPlayerProgressMs: 4000,
    studifyLocalFilesPlayRequestCount: 1,
    spotifyNativeRepeatState: 'context',
    studifyLocalFilesValidatedMappings: []
  };
  const window = {
    __studifySemanticModules: { shared },
    __studifyNativeLocalFilesAcceptancePlan: {
      tracks: [{ sourceUri, durationMs: 266000 }]
    },
    document: { querySelector: () => null },
    location: { href: 'https://xpui.app.spotify.com/playlist/1234567890123456789012' },
    Spicetify: { Player: { seek: () => { seekCalls += 1; } } },
    setTimeout
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const action = window.__studifySemanticModules.nativeLocalFiles.actions.markSpotifyNativeRepeatEndBaseline;

  const result = action({ targetRatio: 0.995 }, { shared, probe: () => state });

  assert.equal(result.success, true);
  assert.equal(result.baseline.inputMethod, 'real-progress-drag');
  assert.equal(result.baseline.durationMs, 266000);
  assert.equal(result.baseline.targetMs, 264670);
  assert.equal(seekCalls, 0);
});

test("repeat near-end seek falls back to prepared schema duration when Spotify reports zero", () => {
  const source = fs.readFileSync(path.join(semanticRoot, "nativeLocalFiles.js"), "utf8");
  const sourceUri = "spotify:track:1234567890123456789012";
  let seekTarget = -1;
  const shared = {
    normalize: (value) => String(value || "").trim().toLowerCase(),
    queryVisible: () => [],
    interact: () => false
  };
  const state = {
    studifyLocalFilesActiveSourceTrackUri: sourceUri,
    studifyLocalFilesActiveLocalUri: "spotify:local:Artist:Album:Song:266",
    studifyLocalFilesPlayerItemDurationMs: 0,
    studifyLocalFilesPlayerProgressMs: 4000,
    studifyLocalFilesPlayRequestCount: 1,
    spotifyNativeRepeatState: "context",
    studifyLocalFilesValidatedMappings: []
  };
  const window = {
    __studifySemanticModules: { shared },
    __studifyNativeLocalFilesAcceptancePlan: {
      tracks: [{ sourceUri, durationMs: 266000 }]
    },
    document: { querySelector: () => null },
    location: { href: "https://xpui.app.spotify.com/playlist/1234567890123456789012" },
    Spicetify: { Player: { seek: (target) => { seekTarget = target; } } },
    setTimeout
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const action = window.__studifySemanticModules.nativeLocalFiles.actions.seekSpotifyNativePlaybackNearEnd;

  const result = action({ remainingMs: 900 }, { shared, probe: () => state });

  assert.equal(result.success, true);
  assert.equal(result.durationSource, "prepared-schema");
  assert.equal(result.baseline.durationMs, 266000);
  assert.equal(result.baseline.targetMs, 265100);
  assert.equal(seekTarget, 265100);
});

test("exact local playback accepts Spotify's zero duration and localfile artwork when the validated schema identity is exact", () => {
  const source = fs.readFileSync(path.join(semanticRoot, "nativeLocalFiles.js"), "utf8");
  const sourceUri = "spotify:track:1234567890123456789012";
  const localUri = "spotify:local:Artist:Album:Song:266";
  const localPath = "C:\\Users\\William\\Desktop\\Spotify\\Song.mp3";
  const artworkIdentity = "artwork/tracks/1234567890123456789012-cover.jpg";
  const window = {
    __studifySemanticModules: {
      shared: {
        normalize: (value) => String(value || "").trim().toLowerCase()
      }
    },
    __studifyNativeLocalFilesAcceptancePlan: {
      tracks: [{
        sourceUri,
        localUri,
        localPath,
        title: "Song",
        artists: ["Artist"],
        album: "Album",
        artworkIdentity,
        durationMs: 266200
      }]
    },
    __studifyNativeLocalFilesPlaybackBaseline: {
      route: "/playlist/1234567890123456789012",
      studifyLocalFilesPlayRequestCount: 0
    },
    location: { href: "https://xpui.app.spotify.com/playlist/1234567890123456789012" }
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const assertion = window.__studifySemanticModules.nativeLocalFiles.assertions.studifyNativeLocalExactPlayback;
  const result = assertion({ expectedSurface: "row", expectedPlayDelta: 1 }, {
    currentRoute: "/playlist/1234567890123456789012",
    studifyLocalFilesPlayerIsPlaying: true,
    studifyLocalFilesPlayerItemUri: localUri,
    studifyLocalFilesContextUri: "spotify:internal:local-files",
    studifyLocalFilesActiveSourceTrackUri: sourceUri,
    studifyLocalFilesActiveLocalUri: localUri,
    studifyLocalFilesValidatedMappings: [{ sourceUri, normalizedPath: localPath, durationMs: 266200, artworkIdentity }],
    studifyLocalFilesPlayerItemTitle: "Song",
    studifyLocalFilesPlayerItemArtists: ["Artist"],
    studifyLocalFilesPlayerItemAlbum: "Album",
    studifyLocalFilesPlayerItemArtwork: "spotify:localfileimage:C%3A%5CUsers%5CWilliam%5CDesktop%5CSpotify%5CSong.mp3",
    studifyLocalFilesPlayerItemDurationMs: 0,
    studifyLocalFilesActiveDurationMs: 266200,
    studifyLocalFilesActiveArtworkIdentity: artworkIdentity,
    spotifyNativeBottomText: "Song Artist",
    spotifyNativeBottomArtworkSrc: "spotify:localfileimage:C%3A%5CUsers%5CWilliam%5CDesktop%5CSpotify%5CSong.mp3",
    spotifyNativeBottomArtworkNaturalWidth: 640,
    spotifyNativeBottomArtworkNaturalHeight: 640,
    studifyLocalFilesPresentationAppliedAt: "now",
    studifyLocalFilesPlayerAvailabilityRestriction: "",
    studifyLocalFilesPlayRequestCount: 1,
    studifyLocalFilesLastActivationSurface: "row",
    studifyNativeLocalPlayingRowCount: 1,
    studifyNativeLocalActiveAccentRowCount: 1,
    studifyNativeLocalActiveRowControlState: "pause",
    studifyLocalFilesPlayerProgressMs: 1000,
    studifyLocalFilesQueueSourceUris: [sourceUri],
    studifyRemoteUrlBlockedByPolicy: true,
    studifyOwnedReplacementSurfaceCount: 0,
    studifyOwnedHtmlAudioCount: 0
  });

  assert.equal(result.pass, true);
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
