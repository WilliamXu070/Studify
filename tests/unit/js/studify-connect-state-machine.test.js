const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = process.cwd();
const source = fs.readFileSync(
  path.join(root, "tests", "platform", "core", "semantic", "connect.js"),
  "utf8"
);

function loadModel() {
  const window = { __studifySemanticModules: {} };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  return window.__studifySemanticModules.connect.model;
}

test("generated Connect matrix keeps Offline and Online toggles playback-neutral", () => {
  const model = loadModel();
  const owners = ["none", "local", "remote"];
  const media = ["downloaded", "metadata", "missing"];
  const playback = ["stopped", "playing", "paused"];
  const booleans = [false, true];
  let cases = 0;

  for (const localOnline of booleans) {
    for (const remoteOnline of booleans) {
      for (const activeOwner of owners) {
        for (const mediaState of media) {
          for (const localPlayback of playback) {
            const initial = model.createState({
              harnessActive: true,
              harness: "Virtual",
              sessionId: "runner-session-1234567890",
              local: { online: localOnline, reachable: localOnline, visible: true },
              remote: { online: remoteOnline, reachable: remoteOnline, visible: true },
              activeOwner,
              media: mediaState,
              localPlayback,
              remotePlayback: "playing",
              playbackMutationCount: 7,
              localTransportCount: 5,
              remoteTransportCount: 3,
              transferCount: 2
            });
            const offline = model.transition(initial, "offline");
            const online = model.transition(offline, "online");
            for (const candidate of [offline, online]) {
              assert.equal(candidate.localPlayback, initial.localPlayback);
              assert.equal(candidate.remotePlayback, initial.remotePlayback);
              assert.equal(candidate.playbackMutationCount, initial.playbackMutationCount);
              assert.equal(candidate.localTransportCount, initial.localTransportCount);
              assert.equal(candidate.remoteTransportCount, initial.remoteTransportCount);
              assert.equal(candidate.transferCount, initial.transferCount);
              assert.equal(model.invariants(candidate).oneOnlineOwner, true);
            }
            cases += 1;
          }
        }
      }
    }
  }

  assert.equal(cases, 108);
});

test("remote ownership gates local playback unless a separate isolated local session is confirmed", () => {
  const model = loadModel();
  const remoteOwned = model.createState({
    activeOwner: "remote",
    media: "downloaded",
    local: { online: false, reachable: false, visible: true },
    remote: { online: true, reachable: true, visible: true },
    remotePlayback: "playing"
  });
  const blocked = model.transition(remoteOwned, "play-local");
  assert.equal(blocked.failureReason, "remote-connect-device-active");
  assert.equal(blocked.playbackMutationCount, 0);
  assert.equal(blocked.remotePlayback, "playing");

  const isolated = model.transition({
    ...remoteOwned,
    harnessActive: true,
    sessionId: "runner-session-1234567890"
  }, "isolate", {
    sessionId: "runner-session-1234567890",
    strategy: "virtual-native-isolation"
  });
  const playing = model.transition(isolated, "play-local");
  assert.equal(playing.activeOwner, "remote", "isolated Windows is not the account Connect owner");
  assert.equal(playing.localSessionIsolated, true);
  assert.equal(playing.localPlayback, "playing");
  assert.equal(playing.remotePlayback, "playing");
  assert.equal(playing.playbackMutationCount, 1);
  assert.equal(model.invariants(playing).isolatedIndependence, true);
});

test("metadata-only and missing media fail locally without remote fallback", () => {
  const model = loadModel();
  for (const media of ["metadata", "missing"]) {
    const state = model.createState({
      harnessActive: true,
      sessionId: "runner-session-1234567890",
      activeOwner: "remote",
      isolationConfirmed: true,
      localSessionIsolated: true,
      media,
      remotePlayback: "playing"
    });
    const result = model.transition(state, "play-local");
    assert.match(result.failureReason, /^local-media-/);
    assert.equal(result.localPlayback, "stopped");
    assert.equal(result.remotePlayback, "playing");
    assert.equal(result.playbackMutationCount, 0);
  }
});

test("remote events and transfers cannot cross into an isolated offline Windows session", () => {
  const model = loadModel();
  let state = model.createState({
    harnessActive: true,
    sessionId: "runner-session-1234567890",
    activeOwner: "remote",
    isolationConfirmed: true,
    localSessionIsolated: true,
    local: { online: false, reachable: false, visible: true },
    remote: { online: true, reachable: true, visible: true },
    localPlayback: "playing",
    remotePlayback: "playing"
  });
  for (const event of ["track", "progress", "play", "pause", "repeat", "shuffle", "volume"]) {
    state = model.transition(state, "remote-event", { event });
  }
  assert.equal(state.ignoredRemoteEventCount, 7);
  assert.equal(state.localPlayback, "playing");
  const transfer = model.transition(state, "remote-transfer-local");
  assert.equal(transfer.rejectedTransferCount, 1);
  assert.equal(transfer.activeOwner, "remote");
  assert.equal(transfer.localPlayback, "playing");
});

test("stale tokens and visible-but-unreachable devices never grant local ownership", () => {
  const model = loadModel();
  const state = model.createState({
    activeOwner: "local",
    media: "downloaded",
    local: { id: "local-next", online: false, reachable: false, visible: true },
    localPlaybackId: "playback-next",
    localSessionId: "session-next",
    localOwnerToken: {
      deviceId: "local-stale",
      playbackId: "playback-stale",
      sessionId: "session-stale"
    }
  });
  const result = model.transition(state, "play-local");
  assert.equal(result.failureReason, "stale-local-owner-token");
  assert.equal(result.staleTokenRejectCount, 1);
  assert.equal(result.playbackMutationCount, 0);
  assert.equal(result.activeOwner, "none");
  assert.equal(model.invariants(result).visibilityDoesNotGrantReachability, true);
});

test("reconnection settles one reported owner without an automatic transfer", () => {
  const model = loadModel();
  const isolated = model.createState({
    activeOwner: "remote",
    isolationConfirmed: true,
    localSessionIsolated: true,
    local: { online: false, reachable: false, visible: true },
    remote: { online: true, reachable: true, visible: true },
    transferCount: 4
  });
  for (const winner of ["remote", "local", "none"]) {
    const result = model.transition(isolated, "reconnect", { winner });
    assert.equal(result.activeOwner, winner);
    assert.equal(result.settledOwner, winner);
    assert.equal(result.isolationConfirmed, false);
    assert.equal(result.localSessionIsolated, false);
    assert.equal(result.transferCount, 4);
    assert.equal(model.invariants(result).oneOnlineOwner, true);
    assert.equal(model.invariants(result).settledReconnectOwner, true);
  }
});

test("virtual semantic actions proxy only the native Connect ownership adapter", async () => {
  const calls = [];
  const adapter = {
    getState: () => ({ activeOwner: "remote" })
  };
  for (const name of [
    "startVirtualConnectSession",
    "setVirtualConnectScenario",
    "emitVirtualRemotePlayback",
    "emitVirtualRemoteTransfer",
    "reconnectVirtualDevice",
    "stopVirtualConnectSession"
  ]) {
    adapter[name] = (payload) => {
      calls.push({ name, payload });
      return { ok: true };
    };
  }
  const window = {
    __studifySemanticModules: {},
    __studifyNativeConnectOwnership: adapter
  };
  vm.runInContext(source, vm.createContext({ window, globalThis: window }));
  const actions = window.__studifySemanticModules.connect.actions;
  const context = { probe: () => ({}) };
  for (const name of Object.keys(adapter).filter((name) => name !== "getState")) {
    await actions[name]({ marker: name }, context);
  }
  assert.deepEqual(calls.map((entry) => entry.name), [
    "startVirtualConnectSession",
    "setVirtualConnectScenario",
    "emitVirtualRemotePlayback",
    "emitVirtualRemoteTransfer",
    "reconnectVirtualDevice",
    "stopVirtualConnectSession"
  ]);
});
