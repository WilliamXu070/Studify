import assert from "node:assert/strict";
import test from "node:test";

import {
  buildRepeatOwnerSnapshotExpression,
  collectRepeatFields,
  containsRawOpaqueIdentifiers,
  evaluateRepeatOwnerExactEndpoint,
  evaluateRepeatOwnerNaturalEnd,
  evaluateRepeatOwnerPrecondition,
  evaluateRepeatOwnerRestoration,
  evaluateRepeatOwnerState,
  fingerprintOpaqueIdentifier,
  normalizeRepeatOwnerSnapshot,
  selectAuthoritativeRepeatState
} from "../../platform/macos/runner/repeat-owner-diagnostic.mjs";
import {
  createAssertionRegistry
} from "../../platform/macos/runner/assertions.mjs";

function rawSnapshot(overrides = {}) {
  return {
    capturedAt: "2026-07-26T22:30:00.000Z",
    mode: "online",
    route: "/playlist/example",
    repeat: {
      dom: {
        count: 1,
        label: "Enable repeat one",
        checked: "true",
        title: ""
      },
      playerApiFields: [
        { path: "PlayerAPI.options.repeating_context", value: true },
        { path: "PlayerAPI.options.repeating_track", value: false }
      ]
    },
    player: {
      uri: "spotify:track:example",
      title: "LOVE TRIP",
      artist: "間宮貴子",
      playing: true,
      progressMs: 198000,
      durationMs: 200000,
      contextUri: "spotify:playlist:example",
      playbackId: "private-playback",
      sessionId: "private-session"
    },
    connect: {
      status: "ready",
      activeOwner: "remote",
      settledOwner: "remote",
      activeDevice: {
        id: "private-device",
        name: "THEANSWER",
        isLocal: false,
        isActive: true,
        isAvailable: true,
        isOnline: true
      },
      transferRequestCount: 0,
      transferSuccessCount: 0
    },
    ...overrides
  };
}

test("collects nested PlayerAPI Repeat fields without unrelated state", () => {
  const fields = collectRepeatFields({
    options: {
      repeating_context: true,
      repeating_track: false,
      shuffle: true
    },
    unrelated: "ignored"
  }, "PlayerAPI");
  assert.deepEqual(fields, [
    {
      path: "PlayerAPI.options.repeating_context",
      value: true
    },
    {
      path: "PlayerAPI.options.repeating_track",
      value: false
    }
  ]);
});

test("renderer expression defines every serialized helper dependency", () => {
  const expression = buildRepeatOwnerSnapshotExpression();
  assert.ok(
    expression.includes("const REPEAT_KEY = /repeat|repeating/i;")
  );
  assert.ok(
    expression.indexOf("const REPEAT_KEY") <
    expression.indexOf("const collectRepeatFields")
  );
});

test("prefers Repeat One over Context and exposes authoritative evidence", () => {
  assert.deepEqual(selectAuthoritativeRepeatState([
    { path: "state.repeating_context", value: true },
    { path: "state.repeating_track", value: true }
  ]), {
    exposed: true,
    state: "one",
    evidence: [
      { path: "state.repeating_context", value: true },
      { path: "state.repeating_track", value: true }
    ],
    ignoredEvidence: []
  });
});

test("maps Spotify numeric repeat state and ignores capability restrictions", () => {
  assert.deepEqual(selectAuthoritativeRepeatState([
    { path: "PlayerAPI.repeat", value: 1 },
    {
      path: "PlayerAPI.restrictions.canToggleRepeatContext",
      value: true
    },
    {
      path: "PlayerAPI.restrictions.canToggleRepeatTrack",
      value: true
    }
  ]), {
    exposed: true,
    state: "context",
    evidence: [
      { path: "PlayerAPI.repeat", value: 1 }
    ],
    ignoredEvidence: [
      {
        path: "PlayerAPI.restrictions.canToggleRepeatContext",
        value: true
      },
      {
        path: "PlayerAPI.restrictions.canToggleRepeatTrack",
        value: true
      }
    ]
  });
});

test("ignores repeating-track metadata when PlayerAPI exposes the repeat enum", () => {
  assert.deepEqual(selectAuthoritativeRepeatState([
    {
      path: "PlayerAPI.item.metadata.repeating_track.count",
      value: "1"
    },
    { path: "PlayerAPI.repeat", value: 0 }
  ]), {
    exposed: true,
    state: "off",
    evidence: [
      { path: "PlayerAPI.repeat", value: 0 }
    ],
    ignoredEvidence: [
      {
        path: "PlayerAPI.item.metadata.repeating_track.count",
        value: "1"
      }
    ]
  });
});

test("exact endpoint Repeat One requires true edge input and same-item rotation", () => {
  const repeatOne = {
    dom: {
      count: 1,
      label: "Disable repeat",
      checked: "mixed",
      title: ""
    },
    playerApiFields: [
      { path: "PlayerAPI.repeat", value: 2 }
    ]
  };
  const before = normalizeRepeatOwnerSnapshot(rawSnapshot({
    repeat: repeatOne,
    player: {
      ...rawSnapshot().player,
      progressMs: 132_582,
      durationMs: 228_000,
      playbackId: "playback-before",
      sessionId: "stable-session"
    }
  }));
  const after = normalizeRepeatOwnerSnapshot(rawSnapshot({
    repeat: repeatOne,
    player: {
      ...rawSnapshot().player,
      progressMs: 863,
      durationMs: 228_000,
      playbackId: "playback-after",
      sessionId: "stable-session"
    }
  }));
  const pointer = {
    fractions: {
      requestedEnd: 1,
      appliedEnd: 1,
      allowHorizontalEdge: true
    },
    target: {
      pointerRect: { left: 823, width: 606 }
    },
    input: {
      input: "cdp-coordinate-pointer-drag",
      end: { x: 1429 }
    }
  };

  const passed = evaluateRepeatOwnerExactEndpoint(
    before,
    after,
    {
      expectedOwner: "remote",
      expectedRepeatState: "one",
      maximumRestartProgressMs: 5_000,
      pointer,
      samples: [after]
    }
  );
  const inset = evaluateRepeatOwnerExactEndpoint(
    before,
    after,
    {
      expectedOwner: "remote",
      expectedRepeatState: "one",
      maximumRestartProgressMs: 5_000,
      pointer: {
        ...pointer,
        fractions: {
          requestedEnd: 1,
          appliedEnd: 0.98,
          allowHorizontalEdge: false
        },
        input: {
          input: "cdp-coordinate-pointer-drag",
          end: { x: 1416.88 }
        }
      },
      samples: [after]
    }
  );

  assert.equal(passed.pass, true);
  assert.equal(passed.checks.exactEndpointReleased, true);
  assert.equal(passed.checks.expectedEndpointBehavior, true);
  assert.equal(passed.observed.sameItemRestarted, true);
  assert.equal(passed.observed.endpointErrorPx, 0);
  assert.equal(inset.pass, false);
  assert.ok(inset.mismatches.includes("exactEndpointReleased"));
});

test("normalizes remote owner state and fingerprints every opaque identity", () => {
  const snapshot = normalizeRepeatOwnerSnapshot(rawSnapshot());
  assert.equal(snapshot.repeat.dom.state, "context");
  assert.equal(snapshot.repeat.playerApi.state, "context");
  assert.equal(snapshot.connect.activeOwner, "remote");
  assert.equal(snapshot.connect.activeDevice.name, "THEANSWER");
  assert.equal(snapshot.connect.activeDevice.identity.present, true);
  assert.equal(
    snapshot.connect.activeDevice.identity.fingerprint,
    fingerprintOpaqueIdentifier("private-device")
  );
  assert.equal(snapshot.player.playbackIdentity.present, true);
  assert.equal(snapshot.player.sessionIdentity.present, true);
  assert.equal(JSON.stringify(snapshot).includes("private-device"), false);
  assert.equal(JSON.stringify(snapshot).includes("private-playback"), false);
  assert.equal(JSON.stringify(snapshot).includes("private-session"), false);
  assert.equal(containsRawOpaqueIdentifiers(snapshot), false);
});

test("remote Repeat One passes only after same-item natural progress wrap", () => {
  const before = normalizeRepeatOwnerSnapshot(rawSnapshot({
    repeat: {
      dom: {
        count: 1,
        label: "Disable repeat",
        checked: "mixed"
      },
      playerApiFields: [
        { path: "PlayerAPI.options.repeating_track", value: true }
      ]
    }
  }));
  const after = structuredClone(before);
  after.capturedAt = "2026-07-26T22:30:03.000Z";
  after.player.progressMs = 820;
  after.player.progressRatio = 0.0041;
  after.player.playbackIdentity.fingerprint =
    fingerprintOpaqueIdentifier("next-playback");
  const nearEnd = structuredClone(before);
  nearEnd.player.progressMs = 199500;
  nearEnd.player.progressRatio = 0.9975;
  const verdict = evaluateRepeatOwnerNaturalEnd(before, after, {
    expectedOwner: "remote",
    expectedRepeatState: "one",
    samples: [nearEnd, after]
  });
  assert.equal(verdict.pass, true);
  assert.equal(verdict.checks.nearEndWitness, true);
  assert.equal(verdict.checks.playbackIdentityRotated, true);
  assert.equal(verdict.observed.progressWrapped, true);
  assert.equal(verdict.observed.sampledProgressWrap, true);
  assert.equal(verdict.observed.transferRequestDelta, 0);
});

test("endpoint progress wrap cannot pass without a sampled near-end witness", () => {
  const before = normalizeRepeatOwnerSnapshot(rawSnapshot({
    repeat: {
      dom: {
        count: 1,
        label: "Disable repeat",
        checked: "mixed"
      },
      playerApiFields: [
        { path: "PlayerAPI.options.repeating_track", value: true }
      ]
    }
  }));
  before.player.progressMs = 120000;
  before.player.progressRatio = 0.6;
  const after = structuredClone(before);
  after.player.progressMs = 500;
  after.player.progressRatio = 0.0025;
  after.player.playbackIdentity.fingerprint =
    fingerprintOpaqueIdentifier("next-playback");
  const verdict = evaluateRepeatOwnerNaturalEnd(before, after, {
    expectedOwner: "remote",
    expectedRepeatState: "one",
    samples: [after]
  });
  assert.equal(verdict.pass, false);
  assert.ok(verdict.mismatches.includes("nearEndWitness"));
  assert.ok(verdict.mismatches.includes("naturalTransitionObserved"));
});

test("near-end wrap cannot pass without a new playback identity", () => {
  const before = normalizeRepeatOwnerSnapshot(rawSnapshot({
    repeat: {
      dom: {
        count: 1,
        label: "Disable repeat",
        checked: "mixed"
      },
      playerApiFields: [
        { path: "PlayerAPI.options.repeating_track", value: true }
      ]
    }
  }));
  const nearEnd = structuredClone(before);
  nearEnd.player.progressMs = 199500;
  nearEnd.player.progressRatio = 0.9975;
  const after = structuredClone(before);
  after.player.progressMs = 500;
  after.player.progressRatio = 0.0025;
  const verdict = evaluateRepeatOwnerNaturalEnd(before, after, {
    expectedOwner: "remote",
    expectedRepeatState: "one",
    samples: [nearEnd, after]
  });
  assert.equal(verdict.pass, false);
  assert.ok(verdict.mismatches.includes("playbackIdentityRotated"));
});

test("missing playback identity leaves natural-end behavior unverified", () => {
  const before = normalizeRepeatOwnerSnapshot(rawSnapshot({
    repeat: {
      dom: {
        count: 1,
        label: "Disable repeat",
        checked: "mixed"
      },
      playerApiFields: [
        { path: "PlayerAPI.options.repeating_track", value: true }
      ]
    }
  }));
  before.player.playbackIdentity = {
    present: false,
    fingerprint: ""
  };
  const nearEnd = structuredClone(before);
  nearEnd.player.progressMs = 199500;
  nearEnd.player.progressRatio = 0.9975;
  const after = structuredClone(before);
  after.player.progressMs = 500;
  after.player.progressRatio = 0.0025;
  const verdict = evaluateRepeatOwnerNaturalEnd(before, after, {
    expectedOwner: "remote",
    expectedRepeatState: "one",
    samples: [nearEnd, after]
  });
  assert.equal(verdict.pass, false);
  assert.equal(verdict.failureStatus, "unverified");
  assert.ok(verdict.mismatches.includes("playbackIdentityAvailable"));
});

test("ARIA-only remote Repeat state fails without natural-end behavior", () => {
  const before = normalizeRepeatOwnerSnapshot(rawSnapshot());
  const after = structuredClone(before);
  after.player.progressMs = 199000;
  const verdict = evaluateRepeatOwnerNaturalEnd(before, after, {
    expectedOwner: "remote",
    expectedRepeatState: "context"
  });
  assert.equal(verdict.pass, false);
  assert.ok(verdict.mismatches.includes("naturalTransitionObserved"));
  assert.ok(verdict.mismatches.includes("expectedRepeatBehavior"));
});

test("remote Repeat fails when ownership transfers even if progress wraps", () => {
  const before = normalizeRepeatOwnerSnapshot(rawSnapshot({
    repeat: {
      dom: {
        count: 1,
        label: "Disable repeat",
        checked: "mixed"
      },
      playerApiFields: [
        { path: "PlayerAPI.options.repeating_track", value: true }
      ]
    }
  }));
  const after = structuredClone(before);
  after.player.progressMs = 500;
  after.connect.activeOwner = "local";
  after.connect.settledOwner = "local";
  after.connect.transferRequestCount = 1;
  const verdict = evaluateRepeatOwnerNaturalEnd(before, after, {
    expectedOwner: "remote",
    expectedRepeatState: "one"
  });
  assert.equal(verdict.pass, false);
  assert.ok(verdict.mismatches.includes("expectedOwnerAfter"));
  assert.ok(verdict.mismatches.includes("noTransfer"));
});

test("remote owner precondition requires matching DOM and PlayerAPI state", () => {
  const snapshot = normalizeRepeatOwnerSnapshot(rawSnapshot());
  const verdict = evaluateRepeatOwnerPrecondition(snapshot, {
    expectedMode: "online",
    expectedOwner: "remote"
  });
  assert.equal(verdict.pass, true);
  assert.equal(verdict.infrastructureFailure, false);

  snapshot.repeat.playerApi.state = "one";
  const mismatch = evaluateRepeatOwnerPrecondition(snapshot, {
    expectedMode: "online",
    expectedOwner: "remote"
  });
  assert.equal(mismatch.pass, false);
  assert.equal(mismatch.failureStatus, "feature-failed");
  assert.ok(mismatch.mismatches.includes("repeatSurfacesAgree"));
});

test("owner repeat-state verdict requires real input and zero transfer", () => {
  const baseline = normalizeRepeatOwnerSnapshot(rawSnapshot());
  const current = structuredClone(baseline);
  current.repeat.dom.state = "one";
  current.repeat.dom.label = "Disable repeat";
  current.repeat.dom.checked = "mixed";
  current.repeat.playerApi.state = "one";
  const verdict = evaluateRepeatOwnerState(
    current,
    baseline,
    {
      targetState: "one",
      before: { state: "context" },
      transitions: [
        {
          from: "context",
          to: "one",
          input: "cdp-coordinate-pointer"
        }
      ]
    },
    {
      expectedOwner: "remote",
      expectedRepeatState: "one"
    }
  );
  assert.equal(verdict.pass, true);

  current.connect.transferRequestCount = 1;
  const transferred = evaluateRepeatOwnerState(
    current,
    baseline,
    {
      targetState: "one",
      before: { state: "context" },
      transitions: [
        {
          from: "context",
          to: "one",
          input: "cdp-coordinate-pointer"
        }
      ]
    },
    {
      expectedOwner: "remote",
      expectedRepeatState: "one"
    }
  );
  assert.equal(transferred.pass, false);
  assert.ok(transferred.mismatches.includes("noTransfer"));
});

test("authoritative cleanup restores the baseline state and owner", () => {
  const baseline = normalizeRepeatOwnerSnapshot(rawSnapshot());
  const restored = structuredClone(baseline);
  const action = {
    targetState: "context",
    before: { state: "one" },
    transitions: [
      {
        from: "one",
        to: "off",
        input: "cdp-coordinate-pointer"
      },
      {
        from: "off",
        to: "context",
        input: "cdp-coordinate-pointer"
      }
    ]
  };
  const valid = evaluateRepeatOwnerRestoration(
    restored,
    baseline,
    action
  );
  assert.equal(valid.pass, true);
  assert.equal(valid.assertion, "spotifyRepeatOwnerRestored");

  const cases = [
    {
      mismatch: "authoritativeRepeatState",
      mutate(snapshot) {
        snapshot.repeat.playerApi.state = "one";
      }
    },
    {
      mismatch: "activeDeviceUnchanged",
      mutate(snapshot) {
        snapshot.connect.activeDevice.identity.fingerprint =
          fingerprintOpaqueIdentifier("different-device");
      }
    },
    {
      mismatch: "noTransfer",
      mutate(snapshot) {
        snapshot.connect.transferRequestCount += 1;
      }
    },
    {
      mismatch: "expectedOwner",
      mutate(snapshot) {
        snapshot.connect.activeOwner = "local";
        snapshot.connect.settledOwner = "local";
      }
    }
  ];
  for (const entry of cases) {
    const snapshot = structuredClone(restored);
    entry.mutate(snapshot);
    const verdict = evaluateRepeatOwnerRestoration(
      snapshot,
      baseline,
      action
    );
    assert.equal(verdict.pass, false, entry.mismatch);
    assert.ok(
      verdict.mismatches.includes(entry.mismatch),
      entry.mismatch
    );
  }
});

test("natural-end assertion consumes the recorded sample timeline", async () => {
  const baseline = normalizeRepeatOwnerSnapshot(rawSnapshot({
    repeat: {
      dom: {
        count: 1,
        label: "Disable repeat",
        checked: "mixed"
      },
      playerApiFields: [
        { path: "PlayerAPI.options.repeating_track", value: true }
      ]
    }
  }));
  const nearEnd = structuredClone(baseline);
  nearEnd.player.progressMs = 199500;
  nearEnd.player.progressRatio = 0.9975;
  const after = structuredClone(baseline);
  after.player.progressMs = 500;
  after.player.progressRatio = 0.0025;
  after.player.playbackIdentity.fingerprint =
    fingerprintOpaqueIdentifier("next-playback");
  const observation = {
    baseline,
    after,
    samples: [nearEnd, after]
  };
  const context = {
    repeatOwnerNaturalEndObservations: {
      witness: observation
    }
  };
  const handler = createAssertionRegistry(context).get(
    "spotifyOwnerRepeatNaturalEnd"
  );
  const step = {
    baselineLabel: "witness",
    expectedOwner: "remote",
    expectedRepeatState: "one"
  };
  assert.equal((await handler(step)).pass, true);

  observation.samples = [after];
  const missingWitness = await handler(step);
  assert.equal(missingWitness.pass, false);
  assert.ok(missingWitness.mismatches.includes("nearEndWitness"));
});
