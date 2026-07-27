import { createHash } from "node:crypto";

import { parseSpotifyRepeatState } from "./repeat-state.mjs";

const REPEAT_KEY = /repeat|repeating/i;
const IDENTIFIER_KEY = /(?:playback|session|device)(?:_|-)?id$/i;

export function fingerprintOpaqueIdentifier(value) {
  const text = String(value || "");
  if (!text) return "";
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

export function collectRepeatFields(
  value,
  path = "",
  depth = 0,
  output = [],
  seen = new WeakSet()
) {
  if (output.length >= 64 || depth > 5 || value == null) return output;
  if (typeof value !== "object") {
    if (REPEAT_KEY.test(path)) output.push({ path, value });
    return output;
  }
  if (seen.has(value)) return output;
  seen.add(value);
  for (const [key, child] of Object.entries(value).slice(0, 160)) {
    const childPath = path ? `${path}.${key}` : key;
    if (
      child == null ||
      typeof child === "string" ||
      typeof child === "number" ||
      typeof child === "boolean"
    ) {
      if (REPEAT_KEY.test(childPath)) {
        output.push({ path: childPath, value: child });
      }
    }
    else {
      collectRepeatFields(child, childPath, depth + 1, output, seen);
    }
    if (output.length >= 64) break;
  }
  return output;
}

function normalizeRepeatString(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return "";
  if (/^(?:2|one|track|repeat[_ -]?one|single)$/.test(text)) return "one";
  if (/^(?:1|context|all|repeat[_ -]?(?:context|all))$/.test(text)) {
    return "context";
  }
  if (/^(?:off|none|disabled|false|0)$/.test(text)) return "off";
  return "";
}

export function selectAuthoritativeRepeatState(fields) {
  const entries = (Array.isArray(fields) ? fields : [])
    .filter((entry) => entry && REPEAT_KEY.test(String(entry.path || "")));
  const stateEntries = entries.filter((entry) =>
    !/(?:restriction|capabil|canToggle|allowed|disallow)/i.test(
      String(entry.path || "")
    ) &&
    !/(?:^|\.)metadata(?:\.|$)/i.test(String(entry.path || ""))
  );
  const evidence = stateEntries.map((entry) => ({
    path: String(entry.path || ""),
    value: entry.value
  }));
  const ignoredEvidence = entries
    .filter((entry) => !stateEntries.includes(entry))
    .map((entry) => ({
      path: String(entry.path || ""),
      value: entry.value
    }));
  const trackTrue = stateEntries.some((entry) =>
    /(?:track|one)/i.test(String(entry.path || "")) &&
    entry.value === true
  );
  const contextTrue = stateEntries.some((entry) =>
    /(?:context|all)/i.test(String(entry.path || "")) &&
    entry.value === true
  );
  const explicit = stateEntries
    .map((entry) => normalizeRepeatString(entry.value))
    .filter(Boolean);
  let state = "";
  if (trackTrue || explicit.includes("one")) state = "one";
  else if (contextTrue || explicit.includes("context")) state = "context";
  else if (explicit.includes("off") || stateEntries.some((entry) =>
    REPEAT_KEY.test(String(entry.path || "")) &&
    entry.value === false
  )) state = "off";
  return {
    exposed: stateEntries.length > 0,
    state,
    evidence,
    ignoredEvidence
  };
}

function safeIdentity(value) {
  const text = String(value || "");
  return {
    present: Boolean(text),
    fingerprint: fingerprintOpaqueIdentifier(text)
  };
}

export function normalizeRepeatOwnerSnapshot(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const player = source.player || {};
  const connect = source.connect || {};
  const activeDevice = connect.activeDevice || {};
  const dom = source.repeat && source.repeat.dom || {};
  const domState = parseSpotifyRepeatState(
    String(dom.checked || ""),
    String(dom.label || "")
  );
  const playerApi = selectAuthoritativeRepeatState(
    source.repeat && source.repeat.playerApiFields
  );
  const durationMs = Math.max(0, Number(player.durationMs || 0));
  const progressMs = Math.max(0, Number(player.progressMs || 0));
  return {
    schemaVersion: 1,
    capturedAt: String(source.capturedAt || ""),
    mode: String(source.mode || ""),
    route: String(source.route || ""),
    repeat: {
      dom: {
        count: Number(dom.count || 0),
        state: domState,
        label: String(dom.label || ""),
        checked: String(dom.checked || ""),
        title: String(dom.title || "")
      },
      playerApi
    },
    player: {
      uri: String(player.uri || ""),
      title: String(player.title || ""),
      artist: String(player.artist || ""),
      playing: player.playing === true,
      progressMs,
      durationMs,
      progressRatio: durationMs > 0 ? progressMs / durationMs : null,
      contextUri: String(player.contextUri || ""),
      playbackIdentity: safeIdentity(player.playbackId),
      sessionIdentity: safeIdentity(player.sessionId)
    },
    connect: {
      status: String(connect.status || ""),
      activeOwner: String(connect.activeOwner || ""),
      settledOwner: String(connect.settledOwner || ""),
      activeDevice: {
        name: String(activeDevice.name || ""),
        isLocal: activeDevice.isLocal === true,
        isActive: activeDevice.isActive === true,
        isAvailable: activeDevice.isAvailable !== false,
        isOnline: activeDevice.isOnline !== false,
        identity: safeIdentity(activeDevice.id || activeDevice.deviceId)
      },
      transferRequestCount: Number(connect.transferRequestCount || 0),
      transferSuccessCount: Number(connect.transferSuccessCount || 0),
      transferCount: Number(
        connect.transferCount || connect.transferRequestCount || 0
      ),
      lastFailureReason: String(
        connect.lastFailureReason || connect.failureReason || ""
      )
    }
  };
}

export function sameOpaqueIdentity(left, right) {
  return Boolean(
    left && right &&
    left.present === true &&
    right.present === true &&
    left.fingerprint &&
    left.fingerprint === right.fingerprint
  );
}

export function evaluateRepeatOwnerPrecondition(snapshot, step = {}) {
  const expectedMode = String(step.expectedMode || "");
  const expectedOwner = String(step.expectedOwner || "");
  const repeat = snapshot && snapshot.repeat || {};
  const playerApi = repeat.playerApi || {};
  const dom = repeat.dom || {};
  const connect = snapshot && snapshot.connect || {};
  const device = connect.activeDevice || {};
  const player = snapshot && snapshot.player || {};
  const checks = {
    expectedMode:
      !expectedMode || snapshot && snapshot.mode === expectedMode,
    connectReady: connect.status === "ready",
    expectedOwner:
      !expectedOwner || connect.activeOwner === expectedOwner,
    ownerSettled:
      connect.activeOwner &&
      connect.activeOwner === connect.settledOwner,
    activeDevicePresent:
      device.isActive === true &&
      device.identity &&
      device.identity.present === true,
    ownerMatchesDevice:
      expectedOwner === "local"
        ? device.isLocal === true
        : expectedOwner === "remote"
          ? device.isLocal === false
          : true,
    playerActive:
      Boolean(player.uri) &&
      player.playing === true &&
      Boolean(player.contextUri),
    nativeRepeatControl:
      dom.count === 1 &&
      Boolean(dom.state),
    authoritativeRepeatExposed:
      playerApi.exposed === true &&
      Boolean(playerApi.state),
    repeatSurfacesAgree:
      Boolean(dom.state) &&
      dom.state === playerApi.state
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  const infrastructureMismatches = [
    "expectedMode",
    "connectReady",
    "expectedOwner",
    "ownerSettled",
    "activeDevicePresent",
    "ownerMatchesDevice",
    "playerActive",
    "nativeRepeatControl"
  ].filter((name) => checks[name] !== true);
  return {
    pass: mismatches.length === 0,
    infrastructureFailure: infrastructureMismatches.length > 0,
    failureStatus:
      infrastructureMismatches.length > 0
        ? "infrastructure-blocked"
        : playerApi.exposed !== true || !playerApi.state
          ? "unverified"
          : "feature-failed",
    assertion: "spotifyRepeatOwnerPrecondition",
    expected:
      `Spotify is ${expectedMode || "in the requested mode"} with one settled ${expectedOwner || "requested"} playback owner and matching DOM/PlayerAPI Repeat state`,
    checks,
    mismatches,
    infrastructureMismatches,
    observed: {
      mode: String(snapshot && snapshot.mode || ""),
      activeOwner: String(connect.activeOwner || ""),
      settledOwner: String(connect.settledOwner || ""),
      deviceName: String(device.name || ""),
      deviceIsLocal: device.isLocal === true,
      playerUri: String(player.uri || ""),
      contextUri: String(player.contextUri || ""),
      domRepeatState: String(dom.state || ""),
      playerApiRepeatState: String(playerApi.state || "")
    }
  };
}

export function evaluateRepeatOwnerState(
  snapshot,
  baseline,
  action,
  step = {}
) {
  const expectedOwner = String(step.expectedOwner || "");
  const expectedState = String(step.expectedRepeatState || "");
  const connect = snapshot && snapshot.connect || {};
  const device = connect.activeDevice || {};
  const baselineConnect = baseline && baseline.connect || {};
  const baselineDevice = baselineConnect.activeDevice || {};
  const repeat = snapshot && snapshot.repeat || {};
  const dom = repeat.dom || {};
  const playerApi = repeat.playerApi || {};
  const transitions = Array.isArray(action && action.transitions)
    ? action.transitions
    : [];
  const alreadySet = Boolean(
    action && action.before &&
    action.before.state === expectedState &&
    transitions.length === 0
  );
  const transferRequestDelta =
    Number(connect.transferRequestCount || 0) -
    Number(baselineConnect.transferRequestCount || 0);
  const transferSuccessDelta =
    Number(connect.transferSuccessCount || 0) -
    Number(baselineConnect.transferSuccessCount || 0);
  const checks = {
    baselineAvailable: Boolean(
      baseline &&
      baselineDevice.identity &&
      baselineDevice.identity.present
    ),
    expectedOwner:
      !expectedOwner ||
      connect.activeOwner === expectedOwner,
    ownerSettled:
      connect.activeOwner === connect.settledOwner,
    activeDeviceUnchanged:
      sameOpaqueIdentity(
        baselineDevice.identity,
        device.identity
      ),
    noTransfer:
      transferRequestDelta === 0 &&
      transferSuccessDelta === 0,
    requestedState:
      action && action.targetState === expectedState,
    realPointerOrAlreadySet:
      alreadySet ||
      transitions.length > 0 &&
      transitions.every((transition) =>
        /^cdp-coordinate-pointer/.test(
          String(transition && transition.input || "")
        )
      ),
    domRepeatState: dom.state === expectedState,
    authoritativeRepeatExposed:
      playerApi.exposed === true &&
      Boolean(playerApi.state),
    authoritativeRepeatState:
      playerApi.state === expectedState
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    failureStatus:
      playerApi.exposed !== true || !playerApi.state
        ? "unverified"
        : "feature-failed",
    assertion: "spotifyOwnerRepeatStateReached",
    expected:
      `real Spotify pointer input sets Repeat ${expectedState} on the unchanged ${expectedOwner} owner with matching PlayerAPI state and zero transfer`,
    checks,
    mismatches,
    observed: {
      expectedOwner,
      expectedState,
      activeOwner: String(connect.activeOwner || ""),
      settledOwner: String(connect.settledOwner || ""),
      deviceName: String(device.name || ""),
      domRepeatState: String(dom.state || ""),
      playerApiRepeatState: String(playerApi.state || ""),
      transitionCount: transitions.length,
      transitionInputs: transitions.map((transition) =>
        String(transition && transition.input || "")
      ),
      transferRequestDelta,
      transferSuccessDelta
    }
  };
}

export function evaluateRepeatOwnerRestoration(
  snapshot,
  baseline,
  action,
  step = {}
) {
  const expectedOwner = String(
    step.expectedOwner ||
    baseline && baseline.connect &&
    baseline.connect.activeOwner || ""
  );
  const expectedRepeatState = String(
    baseline && baseline.repeat &&
    baseline.repeat.playerApi &&
    baseline.repeat.playerApi.state || ""
  );
  const verdict = evaluateRepeatOwnerState(
    snapshot,
    baseline,
    action,
    {
      ...step,
      expectedOwner,
      expectedRepeatState
    }
  );
  const infrastructureMismatches = [
    "baselineAvailable"
  ].filter((name) => verdict.checks[name] !== true);
  return {
    ...verdict,
    infrastructureFailure:
      infrastructureMismatches.length > 0,
    infrastructureMismatches,
    assertion: "spotifyRepeatOwnerRestored",
    expected:
      `cleanup restores the baseline Repeat ${expectedRepeatState || "state"} authoritatively on the unchanged ${expectedOwner || "playback"} owner with zero transfer`,
    observed: {
      ...verdict.observed,
      baselineRepeatState: expectedRepeatState
    }
  };
}

export function evaluateRepeatOwnerNaturalEnd(
  before,
  after,
  options = {}
) {
  const expectedOwner = String(options.expectedOwner || "");
  const expectedRepeatState = String(options.expectedRepeatState || "");
  const beforePlayer = before && before.player || {};
  const afterPlayer = after && after.player || {};
  const beforeConnect = before && before.connect || {};
  const afterConnect = after && after.connect || {};
  const beforeDevice = beforeConnect.activeDevice || {};
  const afterDevice = afterConnect.activeDevice || {};
  const authoritativeState = String(
    after && after.repeat && after.repeat.playerApi &&
    after.repeat.playerApi.state || ""
  );
  const domState = String(
    after && after.repeat && after.repeat.dom &&
    after.repeat.dom.state || ""
  );
  const sameItem = Boolean(
    beforePlayer.uri && beforePlayer.uri === afterPlayer.uri
  );
  const changedItem = Boolean(
    beforePlayer.uri && afterPlayer.uri &&
    beforePlayer.uri !== afterPlayer.uri
  );
  const samples = Array.isArray(options.samples)
    ? options.samples.filter(Boolean)
    : [];
  const minimumNearEndRatio = Math.max(
    0.8,
    Math.min(0.999, Number(options.minimumNearEndRatio || 0.97))
  );
  const maximumRestartProgressMs = Number(
    options.maximumRestartProgressMs || 5_000
  );
  const nearEndIndex = samples.findIndex((sample) => {
    const player = sample && sample.player || {};
    const durationMs = Number(player.durationMs || 0);
    return Boolean(
      beforePlayer.uri &&
      player.uri === beforePlayer.uri &&
      durationMs > 0 &&
      Number(player.progressMs || 0) / durationMs >=
        minimumNearEndRatio
    );
  });
  const nearEndSample = nearEndIndex >= 0
    ? samples[nearEndIndex]
    : null;
  const nearEndPlayer = nearEndSample && nearEndSample.player || {};
  const postNearEndSamples = nearEndIndex >= 0
    ? samples.slice(nearEndIndex + 1)
    : [];
  const sampledProgressWrap = postNearEndSamples.some((sample) => {
    const player = sample && sample.player || {};
    return Boolean(
      nearEndPlayer.uri &&
      player.uri === nearEndPlayer.uri &&
      Number(nearEndPlayer.progressMs || 0) >
        Number(player.progressMs || 0) + 1_500 &&
      Number(player.progressMs || 0) <= maximumRestartProgressMs
    );
  });
  const sampledItemChange = postNearEndSamples.some((sample) => {
    const player = sample && sample.player || {};
    return Boolean(
      nearEndPlayer.uri &&
      player.uri &&
      player.uri !== nearEndPlayer.uri
    );
  });
  const progressWrapped = sameItem &&
    Number(beforePlayer.progressMs || 0) >
      Number(afterPlayer.progressMs || 0) + 1_500 &&
    Number(afterPlayer.progressMs || 0) <=
      maximumRestartProgressMs;
  const naturalTransitionObserved =
    nearEndIndex >= 0 &&
    (sampledItemChange || sampledProgressWrap);
  const playbackIdentityAvailable = Boolean(
    beforePlayer.playbackIdentity &&
    beforePlayer.playbackIdentity.present === true &&
    afterPlayer.playbackIdentity &&
    afterPlayer.playbackIdentity.present === true
  );
  const playbackIdentityRotated =
    playbackIdentityAvailable &&
    !sameOpaqueIdentity(
      nearEndPlayer.playbackIdentity ||
        beforePlayer.playbackIdentity,
      afterPlayer.playbackIdentity
    );
  const sessionIdentityStable = sameOpaqueIdentity(
    beforePlayer.sessionIdentity,
    afterPlayer.sessionIdentity
  );
  const transferRequestDelta =
    Number(afterConnect.transferRequestCount || 0) -
    Number(beforeConnect.transferRequestCount || 0);
  const transferSuccessDelta =
    Number(afterConnect.transferSuccessCount || 0) -
    Number(beforeConnect.transferSuccessCount || 0);
  const checks = {
    expectedOwnerBefore:
      !expectedOwner ||
      beforeConnect.activeOwner === expectedOwner,
    expectedOwnerAfter:
      !expectedOwner ||
      afterConnect.activeOwner === expectedOwner,
    ownerSettled:
      afterConnect.activeOwner === afterConnect.settledOwner,
    activeDeviceUnchanged:
      sameOpaqueIdentity(beforeDevice.identity, afterDevice.identity),
    activeDeviceStillActive: afterDevice.isActive === true,
    contextUnchanged:
      Boolean(beforePlayer.contextUri) &&
      beforePlayer.contextUri === afterPlayer.contextUri,
    noTransfer:
      transferRequestDelta === 0 && transferSuccessDelta === 0,
    repeatStateAuthoritative:
      !expectedRepeatState ||
      authoritativeState === expectedRepeatState,
    repeatStateVisible:
      !expectedRepeatState ||
      domState === expectedRepeatState,
    nearEndWitness: nearEndIndex >= 0,
    playbackIdentityAvailable,
    playbackIdentityRotated,
    sessionIdentityStable,
    naturalTransitionObserved,
    expectedRepeatBehavior:
      expectedRepeatState === "one"
        ? sampledProgressWrap
        : expectedRepeatState === "context"
          ? sampledItemChange || sampledProgressWrap
          : naturalTransitionObserved,
    playbackContinues: afterPlayer.playing === true
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    failureStatus:
      after && after.repeat && after.repeat.playerApi &&
      after.repeat.playerApi.exposed === true &&
      playbackIdentityAvailable
        ? "feature-failed"
        : "unverified",
    assertion: "spotifyOwnerRepeatNaturalEnd",
    expected:
      "the requested Repeat state survives natural completion on the unchanged active playback owner with zero Connect transfer",
    checks,
    mismatches,
    observed: {
      expectedOwner,
      expectedRepeatState,
      beforeOwner: String(beforeConnect.activeOwner || ""),
      afterOwner: String(afterConnect.activeOwner || ""),
      deviceName: String(afterDevice.name || ""),
      sameItem,
      changedItem,
      progressWrapped,
      sampledProgressWrap,
      sampledItemChange,
      nearEndWitness: nearEndIndex >= 0,
      nearEndProgressMs: Number(nearEndPlayer.progressMs || 0),
      playbackIdentityAvailable,
      playbackIdentityRotated,
      sessionIdentityStable,
      beforeProgressMs: Number(beforePlayer.progressMs || 0),
      afterProgressMs: Number(afterPlayer.progressMs || 0),
      authoritativeState,
      domState,
      transferRequestDelta,
      transferSuccessDelta
    }
  };
}

export function evaluateRepeatOwnerExactEndpoint(
  before,
  after,
  options = {}
) {
  const natural = evaluateRepeatOwnerNaturalEnd(
    before,
    after,
    options
  );
  const pointer = options.pointer || {};
  const fractions = pointer.fractions || {};
  const input = pointer.input || {};
  const rect = pointer.target &&
    (pointer.target.pointerRect || pointer.target.rect) || {};
  const rightEdgeX = Number(rect.left || 0) + Number(rect.width || 0);
  const releaseX = Number(input.end && input.end.x);
  const endpointErrorPx = Number.isFinite(releaseX) &&
    Number.isFinite(rightEdgeX)
    ? Math.abs(releaseX - rightEdgeX)
    : null;
  const exactEndpointReleased = Boolean(
    fractions.allowHorizontalEdge === true &&
    Number(fractions.requestedEnd) === 1 &&
    Number(fractions.appliedEnd) === 1 &&
    endpointErrorPx !== null &&
    endpointErrorPx <= 0.01
  );
  const expectedRepeatState = String(options.expectedRepeatState || "");
  const beforePlayer = before && before.player || {};
  const afterPlayer = after && after.player || {};
  const maximumRestartProgressMs = Number(
    options.maximumRestartProgressMs || 5_000
  );
  const sameItemRestarted = Boolean(
    beforePlayer.uri &&
    beforePlayer.uri === afterPlayer.uri &&
    Number(afterPlayer.progressMs || 0) <= maximumRestartProgressMs &&
    natural.checks.playbackIdentityRotated === true
  );
  const contextAdvancedOrWrapped = Boolean(
    beforePlayer.uri &&
    afterPlayer.uri &&
    (
      beforePlayer.uri !== afterPlayer.uri ||
      sameItemRestarted
    )
  );
  const expectedEndpointBehavior =
    expectedRepeatState === "one"
      ? sameItemRestarted
      : expectedRepeatState === "context"
        ? contextAdvancedOrWrapped
        : false;
  const checks = {
    ...natural.checks,
    exactEndpointReleased,
    expectedEndpointBehavior
  };
  delete checks.nearEndWitness;
  delete checks.naturalTransitionObserved;
  delete checks.expectedRepeatBehavior;
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    ...natural,
    pass: mismatches.length === 0,
    assertion: "spotifyOwnerRepeatExactEndpoint",
    expected:
      "a real pointer release at the exact progress endpoint produces the requested Repeat behavior on the unchanged active playback owner",
    checks,
    mismatches,
    observed: {
      ...natural.observed,
      exactEndpointReleased,
      endpointErrorPx,
      rightEdgeX,
      releaseX,
      sameItemRestarted,
      contextAdvancedOrWrapped,
      expectedEndpointBehavior
    }
  };
}

export function buildRepeatOwnerSnapshotExpression() {
  return `(async () => {
    const REPEAT_KEY = /repeat|repeating/i;
    const collectRepeatFields = ${collectRepeatFields.toString()};
    const player = window.Spicetify && window.Spicetify.Player;
    const platform = window.Spicetify && window.Spicetify.Platform || {};
    const api = platform.PlayerAPI;
    let apiState = null;
    try {
      apiState = api && typeof api.getState === "function"
        ? await Promise.resolve(api.getState())
        : null;
    }
    catch (_) {}
    const playerData = player && player.data || {};
    const merged = Object.assign({}, playerData, apiState || {});
    const item = merged.item || {};
    const context = merged.context || {};
    const connectAdapter = window.__studifyNativeConnectOwnership;
    const connect = connectAdapter &&
      typeof connectAdapter.getState === "function"
      ? connectAdapter.getState()
      : {};
    const repeatNodes = Array.from(document.querySelectorAll(
      "[data-testid='control-button-repeat']," +
      "button[aria-label*='repeat' i]"
    ));
    const repeatNode = repeatNodes[0] || null;
    const artists = Array.isArray(item.artists) ? item.artists : [];
    let durationMs = Number(
      item.duration && item.duration.milliseconds ||
      item.duration_ms ||
      merged.durationMs ||
      merged.duration ||
      0
    );
    try {
      if (!durationMs && player && typeof player.getDuration === "function") {
        durationMs = Number(player.getDuration() || 0);
      }
    }
    catch (_) {}
    let progressMs = Number(playerData.progressMs || playerData.progress || 0);
    try {
      if (player && typeof player.getProgress === "function") {
        progressMs = Number(player.getProgress() || 0);
      }
    }
    catch (_) {}
    return {
      capturedAt: new Date().toISOString(),
      mode: String(
        window.__studifyModeStore &&
        typeof window.__studifyModeStore.get === "function"
          ? window.__studifyModeStore.get()
          : window.__spotifyOfflineMode ? "offline" : "online"
      ),
      route: String(
        platform.History && platform.History.location &&
        platform.History.location.pathname ||
        location.pathname ||
        ""
      ),
      repeat: {
        dom: {
          count: repeatNodes.length,
          label: String(
            repeatNode && repeatNode.getAttribute("aria-label") || ""
          ),
          checked: String(
            repeatNode && repeatNode.getAttribute("aria-checked") || ""
          ),
          title: String(
            repeatNode &&
            (repeatNode.getAttribute("title") || repeatNode.title) || ""
          )
        },
        playerApiFields: collectRepeatFields(apiState || {}, "PlayerAPI")
      },
      player: {
        uri: String(item.uri || ""),
        title: String(item.name || item.title || ""),
        artist: String(
          artists[0] && artists[0].name ||
          item.artist && (item.artist.name || item.artist) ||
          ""
        ),
        playing: merged.isPaused === false,
        progressMs,
        durationMs,
        contextUri: String(merged.contextUri || context.uri || ""),
        playbackId: String(
          merged.playbackId || merged.playback_id || ""
        ),
        sessionId: String(
          merged.sessionId || merged.session_id || ""
        )
      },
      connect: {
        status: String(connect.status || ""),
        activeOwner: String(connect.activeOwner || ""),
        settledOwner: String(connect.settledOwner || ""),
        activeDevice: connect.activeDevice
          ? {
              id: String(
                connect.activeDevice.id ||
                connect.activeDevice.deviceId ||
                ""
              ),
              name: String(connect.activeDevice.name || ""),
              isLocal: connect.activeDevice.isLocal === true,
              isActive: connect.activeDevice.isActive === true,
              isAvailable: connect.activeDevice.isAvailable !== false,
              isOnline: connect.activeDevice.isOnline !== false
            }
          : null,
        transferRequestCount: Number(
          connect.transferRequestCount || 0
        ),
        transferSuccessCount: Number(
          connect.transferSuccessCount || 0
        ),
        transferCount: Number(
          connect.transferCount || connect.transferRequestCount || 0
        ),
        lastFailureReason: String(
          connect.lastFailureReason ||
          connect.failureReason ||
          ""
        )
      }
    };
  })()`;
}

export async function captureRepeatOwnerSnapshot(session) {
  const raw = await session.evaluate(
    buildRepeatOwnerSnapshotExpression(),
    { timeoutMs: 10_000 }
  );
  return normalizeRepeatOwnerSnapshot(raw);
}

export async function observeRepeatOwnerNaturalEnd(
  session,
  options = {}
) {
  const observeMs = Math.max(0, Number(options.observeMs || 0));
  const intervalMs = Math.max(50, Number(options.intervalMs || 250));
  const before = await captureRepeatOwnerSnapshot(session);
  const samples = [before];
  const deadline = Date.now() + observeMs;
  let after = before;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    after = await captureRepeatOwnerSnapshot(session);
    samples.push(after);
    const sameItem = before.player.uri === after.player.uri;
    const wrapped = sameItem &&
      Number(after.player.progressMs || 0) + 1_500 <
        Number(before.player.progressMs || 0);
    if (!sameItem || wrapped) break;
  }
  return {
    schemaVersion: 1,
    diagnostic: "repeat-owner-current-state",
    readOnly: true,
    observeMs,
    intervalMs,
    before,
    after,
    naturalTransitionObserved:
      before.player.uri !== after.player.uri ||
      (
        before.player.uri === after.player.uri &&
        Number(after.player.progressMs || 0) + 1_500 <
          Number(before.player.progressMs || 0)
      ),
    samples
  };
}

export function containsRawOpaqueIdentifiers(value, key = "") {
  if (IDENTIFIER_KEY.test(key)) {
    return Boolean(value && value !== "[redacted]");
  }
  if (Array.isArray(value)) {
    return value.some((entry) => containsRawOpaqueIdentifiers(entry));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).some(([childKey, childValue]) =>
      containsRawOpaqueIdentifiers(childValue, childKey)
    );
  }
  return false;
}
