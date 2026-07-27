import fs from "node:fs";
import path from "node:path";

import { InfrastructureError } from "./cdp-session.mjs";

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function parseJsonValue(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  }
  catch {
    return value;
  }
}

export async function installSemanticRuntime(session, platformRoot) {
  const coreRoot = path.join(platformRoot, "core");
  const moduleRoot = path.join(coreRoot, "semantic");
  const registryPath = path.join(coreRoot, "spotify-component-registry.json");
  const runtimePath = path.join(coreRoot, "semantic-runtime.js");
  const required = [registryPath, runtimePath, moduleRoot];
  for (const requiredPath of required) {
    if (!fs.existsSync(requiredPath)) {
      throw new InfrastructureError("Semantic runtime source is missing", {
        requiredPath
      });
    }
  }

  // The Spotify renderer survives across strict flows. Semantic modules are
  // intentionally self-installing, so leaving their prior registry in place
  // would make a source change invisible until Spotify restarts. Recreate the
  // stateless test runtime on every attachment so assertions always execute
  // the exact checked-out source.
  await session.evaluate(`(() => {
    const previousVersion = String(
      window.__studifySemanticRuntime &&
      window.__studifySemanticRuntime.version || ""
    );
    window.__studifySemanticModules = {};
    try {
      delete window.__studifySemanticRuntime;
    }
    catch (_) {
      window.__studifySemanticRuntime = undefined;
    }
    return {
      success: true,
      action: "reset-semantic-runtime",
      previousVersion
    };
  })()`);

  const registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  await session.evaluate(
    `window.__studifyComponentRegistry = ${JSON.stringify(registry)};` +
    `({ success: true, registryVersion: window.__studifyComponentRegistry.version });`
  );

  const moduleFiles = fs.readdirSync(moduleRoot)
    .filter((name) => name.endsWith(".js"))
    .sort()
    .map((name) => path.join(moduleRoot, name));
  const source = [
    ...moduleFiles.map((file) => fs.readFileSync(file, "utf8")),
    fs.readFileSync(runtimePath, "utf8")
  ].join("\n");
  const installed = await session.evaluate(source, { timeoutMs: 15_000 });
  if (!installed || installed.success !== true) {
    throw new InfrastructureError("Failed to install the semantic runtime", {
      installed
    });
  }
  return installed;
}

export async function getRuntimeReadiness(session, expectedFingerprint) {
  const expression = `(() => {
    const platform = window.Spicetify && window.Spicetify.Platform || {};
    const fingerprint = String(window.__studifyHelperFingerprint || "");
    const button = document.querySelector("[data-studify-mode-toggle]");
    const rect = button && button.getBoundingClientRect();
    const buttonStyle = button && getComputedStyle(button);
    const readiness = {
      fingerprint,
      expectedFingerprint: ${JSON.stringify(expectedFingerprint)},
      exactFingerprint: Boolean(${JSON.stringify(expectedFingerprint)} && fingerprint === ${JSON.stringify(expectedFingerprint)}),
      spicetify: Boolean(window.Spicetify),
      bridge: Boolean(window.__studifyBridge),
      modeStore: Boolean(window.__studifyModeStore && window.__studifyModeStore.get),
      offlineSignal: Boolean(window.__studifyOfflineSignal && window.__studifyOfflineSignal.getState),
      nativeLocalFiles: Boolean(window.__studifyNativeLocalFiles),
      localFilesApi: Boolean(platform.LocalFilesAPI),
      playerApi: Boolean(platform.PlayerAPI),
      connectApi: Boolean(platform.ConnectAPI),
      historyApi: Boolean(platform.History),
      toggleVisible: Boolean(rect && rect.width >= 2 && rect.height >= 2),
      toggleNoDrag: Boolean(
        buttonStyle &&
        String(buttonStyle.webkitAppRegion ||
          buttonStyle.getPropertyValue("-webkit-app-region") || "") === "no-drag"
      ),
      mode: window.__studifyModeStore && window.__studifyModeStore.get
        ? String(window.__studifyModeStore.get())
        : String(window.__spotxLabRuntimeMode || ""),
      navigatorOnline: navigator.onLine,
      route: String(platform.History && platform.History.location &&
        (platform.History.location.pathname || platform.History.location.href) || location.href)
    };
    readiness.ok = readiness.exactFingerprint && readiness.spicetify &&
      readiness.bridge && readiness.modeStore && readiness.offlineSignal &&
      readiness.nativeLocalFiles && readiness.localFilesApi &&
      readiness.playerApi && readiness.connectApi && readiness.historyApi &&
      readiness.toggleVisible && readiness.toggleNoDrag;
    return readiness;
  })()`;
  return session.evaluate(expression, { timeoutMs: 8_000 });
}

export function projectSemanticState(state) {
  const source = state && typeof state === "object" ? state : {};
  const keys = [
    "helperFingerprint",
    "studifyMode",
    "navigatorOnline",
    "currentRoute",
    "spotifyPageHeading",
    "studifyModeToggleVisible",
    "studifyOfflineSignalInstalled",
    "studifyOfflineSignalActive",
    "studifyOfflineSignalPhysicalOnline",
    "studifyOfflineSignalTransitionSequence",
    "studifyNativeOfflineEventCount",
    "studifyNativeOnlineEventCount",
    "studifySuppressedOfflineEventCount",
    "studifyOfflineEventSuppressionReason",
    "studifyRemoteUrlBlockedByPolicy",
    "studifyLocalUrlBlockedByPolicy",
    "studifyXpuiShellBlockedByPolicy",
    "spotifyOfflineMode",
    "spotxNativeOfflineMode",
    "studifyOwnedOfflineSurfaceCount",
    "studifyOwnedReplacementSurfaceCount",
    "studifyOfflineShellInstalled",
    "studifyLibrarySelectionCurrentFilters",
    "studifyLibrarySelectionGuardInstalled",
    "studifyLibrarySelectionMissingAfterOfflineUris",
    "studifyLocalFilesStatus",
    "studifyLocalFilesMappedCount",
    "studifyLocalFilesValidatedMappingCount",
    "studifyLocalFilesCurrentPlaylistUri",
    "studifyLocalFilesCurrentTrackCount",
    "studifyNativeEnhancedRowCount",
    "studifyNativeLocalVisibleRowCount",
    "studifyNativeLocalPlayableRowCount",
    "studifyNativeLocalUnavailableRowCount",
    "studifyNativeLocalFullyVisiblePlayableRowCount",
    "studifyNativeLocalAdapterFullyVisiblePlayableRowCount",
    "studifyNativeLocalDimUnavailableRowCount",
    "studifyNativeLocalInertUnavailableRowCount",
    "studifyNativeLocalPlaylistHeaderControlCount",
    "studifyNativeLocalPlaylistHeaderControlState",
    "studifyNativeLocalPlayingRowCount",
    "studifyNativeLocalPausedRowCount",
    "studifyNativeLocalActiveAccentRowCount",
    "studifyNativeLocalActiveRowControlState",
    "studifyLocalFilesPlayRequestCount",
    "studifyLocalFilesPauseRequestCount",
    "studifyLocalFilesResumeRequestCount",
    "studifyLocalFilesDuplicateSuppressionCount",
    "studifyLocalFilesActiveQueueFingerprint",
    "studifyLocalFilesPlayerItemUri",
    "studifyLocalFilesPlayerItemTitle",
    "studifyLocalFilesPlayerItemArtists",
    "studifyLocalFilesPlayerItemAlbum",
    "studifyLocalFilesPlayerItemDurationMs",
    "studifyLocalFilesPlayerProgressMs",
    "studifyLocalFilesPlayerIsPlaying",
    "studifyLocalFilesContextUri",
    "studifyLocalFilesActivePlaylistUri",
    "studifyLocalFilesActiveSourceTrackUri",
    "studifyLocalFilesActiveLocalUri",
    "studifyLocalFilesActiveDurationMs",
    "studifyLocalFilesActiveArtworkIdentity",
    "studifyLocalFilesActiveArtworkUrl",
    "studifyLocalFilesQueueSourceUris",
    "studifyLocalFilesLastActivationSurface",
    "studifyLocalFilesLastTransportAction",
    "studifyLocalFilesLastActivationRouteBefore",
    "studifyLocalFilesLastActivationRouteAfter",
    "studifyLocalFilesPlayerAvailabilityRestriction",
    "studifyLocalFilesPresentationAppliedAt",
    "studifyOwnedHtmlAudioCount",
    "spotifyNativeBottomTitle",
    "spotifyNativeBottomArtist",
    "spotifyNativeBottomArtworkSrc",
    "spotifyNativeBottomArtworkNaturalWidth",
    "spotifyNativeBottomArtworkNaturalHeight",
    "spotifyNativeShuffleControlCount",
    "spotifyNativeShuffleState",
    "spotifyNativeRepeatControlCount",
    "spotifyNativeRepeatState",
    "spotifyNativeRepeatAria",
    "spotifyNativeRepeatChecked",
    "studifyConnectStatus",
    "studifyConnectPolicy",
    "studifyConnectHarness",
    "studifyConnectActiveOwner",
    "studifyConnectSettledOwner",
    "studifyConnectTransferCount",
    "studifyConnectTransferRequestCount",
    "studifyConnectTransportCount",
    "studifyConnectRemoteTransportCount"
  ];
  return Object.fromEntries(keys.map((key) => [key, source[key]]));
}

export async function snapshotSemanticState(session) {
  const raw = await session.evaluate(`(() => {
    if (!window.__studifySemanticRuntime) {
      return { unavailable: true, reason: "semantic-runtime-missing" };
    }
    return window.__studifySemanticRuntime.probe();
  })()`, { timeoutMs: 8_000 });
  if (!raw || raw.unavailable) {
    throw new InfrastructureError("Semantic state probe is unavailable", { raw });
  }
  return projectSemanticState(raw);
}

export async function invokeSemanticAction(session, name, payload = {}) {
  const expression = `(() => {
    if (!window.__studifySemanticRuntime) {
      return JSON.stringify({ success: false, reason: "semantic-runtime-missing" });
    }
    return Promise.resolve(window.__studifySemanticRuntime.action(
      ${JSON.stringify(name)},
      ${JSON.stringify(payload)}
    )).then((result) => JSON.stringify(result));
  })()`;
  return parseJsonValue(await session.evaluate(expression, { timeoutMs: 15_000 }));
}

export async function invokeSemanticAssertion(session, name, payload = {}, options = {}) {
  const timeoutMs = Number(options.timeoutMs || 1_000);
  const intervalMs = Number(options.intervalMs || 100);
  const deadline = Date.now() + timeoutMs;
  let result = null;
  do {
    const expression = `(() => {
      if (!window.__studifySemanticRuntime) {
        return JSON.stringify({
          pass: false,
          assertion: ${JSON.stringify(name)},
          expected: "semantic runtime is installed"
        });
      }
      return JSON.stringify(window.__studifySemanticRuntime.assert(
        ${JSON.stringify(name)},
        ${JSON.stringify(payload)}
      ));
    })()`;
    result = parseJsonValue(await session.evaluate(expression, {
      timeoutMs: Math.max(2_000, Math.min(8_000, timeoutMs))
    }));
    if (result && result.pass === true) break;
    if (Date.now() < deadline) await delay(intervalMs);
  } while (Date.now() < deadline);

  const projected = {
    pass: Boolean(result && result.pass),
    assertion: String(result && result.assertion || name),
    expected: String(result && result.expected || ""),
    reason: String(result && result.reason || ""),
    state: projectSemanticState(result && result.state)
  };
  if (!projected.pass) projected.timeout = `Condition timeout after ${timeoutMs}ms`;
  return projected;
}

export async function waitForSemanticState(session, predicate, options = {}) {
  const timeoutMs = Number(options.timeoutMs || 10_000);
  const intervalMs = Number(options.intervalMs || 100);
  const deadline = Date.now() + timeoutMs;
  let state = null;
  do {
    state = await snapshotSemanticState(session);
    if (predicate(state)) return state;
    if (Date.now() < deadline) await delay(intervalMs);
  } while (Date.now() < deadline);
  throw new InfrastructureError("Semantic state condition timed out", {
    timeoutMs,
    state
  });
}
