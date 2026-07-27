import { randomBytes, randomUUID } from "node:crypto";

import {
  dispatchCoordinateHover,
  dispatchNativeKeyPress,
  realClick,
  realClickUntilRoute,
  realDoubleClick,
  realDrag,
  realHover,
  realScrollToTop
} from "./input.mjs";
import {
  invokeSemanticAction,
  snapshotSemanticState,
  waitForSemanticState
} from "./semantic-runtime.mjs";
import {
  capturePlaylistPresentationDiagnostics,
  evaluatePlaylistPresentationDriftDiagnosis,
  evaluatePlaylistPresentationRestored
} from "./presentation-diagnostics.mjs";
import { parseSpotifyRepeatState } from "./repeat-state.mjs";
import {
  captureRepeatOwnerSnapshot,
  evaluateRepeatOwnerExactEndpoint,
  evaluateRepeatOwnerNaturalEnd
} from "./repeat-owner-diagnostic.mjs";

function payloadForStep(step) {
  return Object.fromEntries(Object.entries(step).filter(([key]) =>
    !["name", "type", "action", "assert", "timeoutMs", "intervalMs", "required", "failureStatus"].includes(key)
  ));
}

const SPOTIFY_LIKED_SONGS_LOOKUP_URI =
  "spotify:playlist:37i9dQZF1F5p3rmiWPIYgZ";

export function macNativeLibraryPointerSelector(uri) {
  const identity = String(uri || "");
  const roots = [
    "[role='grid'][aria-label='Your Library']",
    ".main-yourLibraryX-libraryContainer",
    "[data-testid='Root__nav-bar']",
    "[data-testid='left-sidebar']",
    "nav[aria-label='Your Library']",
    ".Root__nav-bar"
  ];
  let targets = [];
  if (identity === "spotify:collection:tracks") {
    targets = [
      "a[href*='/collection/tracks']",
      "[data-uri='spotify:collection:tracks']",
      "[aria-labelledby*='spotify:collection:tracks']",
      "[aria-describedby*='spotify:collection:tracks']",
      `[data-uri=${JSON.stringify(
        SPOTIFY_LIKED_SONGS_LOOKUP_URI
      )}]`,
      `[aria-labelledby*=${JSON.stringify(
        SPOTIFY_LIKED_SONGS_LOOKUP_URI
      )}]`,
      `[aria-describedby*=${JSON.stringify(
        SPOTIFY_LIKED_SONGS_LOOKUP_URI
      )}]`
    ];
  }
  else {
    const match = identity.match(
      /^spotify:playlist:([A-Za-z0-9]{22})$/
    );
    if (!match) return "";
    const route = `/playlist/${match[1]}`;
    targets = [
      `a[href*=${JSON.stringify(route)}]`,
      `[data-uri=${JSON.stringify(identity)}]`,
      `[aria-labelledby*=${JSON.stringify(identity)}]`,
      `[aria-describedby*=${JSON.stringify(identity)}]`
    ];
  }
  return roots.flatMap((root) =>
    targets.map((target) => `${root} ${target}`)
  ).join(",");
}

export function buildMacNativeLibraryCatalogExpression(options = {}) {
  const settleMs = Math.max(
    0,
    Math.min(500, Number(options.settleMs ?? 80))
  );
  const maximumPasses = Math.max(
    1,
    Math.min(160, Number(options.maximumPasses ?? 80))
  );
  return String.raw`(async () => {
    const marker = "studify-macos-native-library-catalog-v1";
    const root = document.querySelector(
      "[data-testid='Root__nav-bar']," +
      "[data-testid='left-sidebar']," +
      "nav[aria-label='Your Library']," +
      ".Root__nav-bar"
    );
    if (!root) {
      return {
        success: false,
        complete: false,
        completeStatus: "incomplete",
        reason: "macos-native-library-root-not-mounted",
        source: marker,
        uris: [],
        count: 0
      };
    }
    const canonicalUri = (value) => {
      const raw = String(value || "");
      if (
        /spotify:collection:tracks/i.test(raw) ||
        /\/collection\/tracks(?:[/?#]|$)/i.test(raw)
      ) return "spotify:collection:tracks";
      const match = raw.match(
        /(?:spotify:playlist:|\/playlist\/)([A-Za-z0-9]{22})/i
      );
      return match ? "spotify:playlist:" + match[1] : "";
    };
    const likedSongsLookupUri =
      ${JSON.stringify(SPOTIFY_LIKED_SONGS_LOOKUP_URI)};
    const identityText = (node) => [
      node && node.getAttribute && node.getAttribute("href"),
      node && node.href,
      node && node.getAttribute && node.getAttribute("aria-labelledby"),
      node && node.getAttribute && node.getAttribute("aria-describedby"),
      node && node.getAttribute && node.getAttribute("id"),
      node && node.getAttribute && node.getAttribute("data-uri")
    ].filter(Boolean).join(" ");
    const navigationText = (node) => {
      const link = node &&
        typeof node.querySelector === "function" &&
        node.querySelector("a[href]");
      return [
        node && node.getAttribute && node.getAttribute("href"),
        node && node.href,
        link && link.getAttribute && link.getAttribute("href"),
        link && link.href
      ].filter(Boolean).join(" ");
    };
    const canonicalNodeUri = (node) => {
      const navigationUri = canonicalUri(
        navigationText(node)
      );
      if (navigationUri) return navigationUri;
      const renderedUri = canonicalUri(identityText(node));
      return renderedUri === likedSongsLookupUri
        ? "spotify:collection:tracks"
        : renderedUri;
    };
    const rowSelector = [
      "a[href*='/playlist/']",
      "a[href='/collection/tracks']",
      "a[href*='/collection/tracks?']",
      "[data-encore-id='listRow']",
      "[role='row']",
      "[role='listitem']",
      "[aria-labelledby*='spotify:playlist:']",
      "[aria-labelledby*='spotify:collection:tracks']",
      "[aria-describedby*='spotify:playlist:']",
      "[aria-describedby*='spotify:collection:tracks']",
      "[data-uri^='spotify:playlist:']",
      "[data-uri='spotify:collection:tracks']"
    ].join(",");
    const rowNodes = () => Array.from(root.querySelectorAll(rowSelector));
    const allUris = new Set();
    const seenPositions = new Set();
    const seenNativeRows = new Set();
    let expectedSetSize = 0;
    let mountedMaximum = 0;
    const collect = () => {
      const nodes = rowNodes();
      mountedMaximum = Math.max(mountedMaximum, nodes.length);
      nodes.forEach((node) => {
        const identity = identityText(node);
        const uri = canonicalNodeUri(node);
        if (uri) allUris.add(uri);
        const setSize = Number(
          node && node.getAttribute &&
          node.getAttribute("aria-setsize") || 0
        );
        const position = Number(
          node && node.getAttribute &&
          node.getAttribute("aria-posinset") || 0
        );
        if (Number.isInteger(setSize) && setSize > 0) {
          expectedSetSize = Math.max(expectedSetSize, setSize);
          const nativeKey = [
            position > 0 ? String(position) : "",
            identity,
            String(node && node.textContent || "")
              .replace(/\s+/g, " ")
              .trim()
          ].filter(Boolean).join("|");
          if (nativeKey) seenNativeRows.add(nativeKey);
        }
        if (Number.isInteger(position) && position > 0) {
          seenPositions.add(position);
        }
      });
      return nodes.length;
    };
    const descendants = Array.from(root.querySelectorAll("*"));
    const scrollables = [root].concat(descendants).filter((node) =>
      Number(node && node.scrollHeight || 0) >
        Number(node && node.clientHeight || 0) + 20
    );
    const mountedRows = rowNodes();
    const ownsMountedRow = (node) => mountedRows.some((row) =>
      node === root ||
      node === row ||
      typeof node.contains === "function" && node.contains(row)
    );
    const depth = (node) => {
      let value = 0;
      let current = node;
      while (current && current !== root) {
        value += 1;
        current = current.parentElement;
      }
      return value;
    };
    scrollables.sort((left, right) => {
      const ownershipDelta =
        Number(ownsMountedRow(right)) -
        Number(ownsMountedRow(left));
      if (ownershipDelta) return ownershipDelta;
      const depthDelta = depth(right) - depth(left);
      if (depthDelta) return depthDelta;
      const leftRange = Number(left.scrollHeight || 0) -
        Number(left.clientHeight || 0);
      const rightRange = Number(right.scrollHeight || 0) -
        Number(right.clientHeight || 0);
      return rightRange - leftRange;
    });
    const scroller = scrollables[0] || null;
    const originalTop = Number(scroller && scroller.scrollTop || 0);
    const emitScroll = () => {
      if (!scroller || typeof scroller.dispatchEvent !== "function") return;
      try {
        scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
      }
      catch (_) {}
    };
    const delay = () => new Promise((resolve) =>
      setTimeout(resolve, ${JSON.stringify(settleMs)})
    );
    let passes = 0;
    let reachedBottom = !scroller;
    let bottomPasses = 0;
    try {
      if (scroller) {
        scroller.scrollTop = 0;
        emitScroll();
        await delay();
      }
      collect();
      while (scroller && passes < ${JSON.stringify(maximumPasses)}) {
        const scrollHeight = Number(scroller.scrollHeight || 0);
        const clientHeight = Number(scroller.clientHeight || 0);
        const maximumTop = Math.max(0, scrollHeight - clientHeight);
        const currentTop = Number(scroller.scrollTop || 0);
        if (maximumTop <= 1) {
          reachedBottom = true;
          break;
        }
        const step = Math.max(
          120,
          Math.floor(Math.max(1, clientHeight) * 0.8)
        );
        const nextTop = Math.min(
          maximumTop,
          Math.max(currentTop + step, passes === 0 ? step : 0)
        );
        scroller.scrollTop = nextTop;
        emitScroll();
        await delay();
        collect();
        passes += 1;
        const settledTop = Number(scroller.scrollTop || nextTop);
        if (settledTop >= maximumTop - 1) {
          reachedBottom = true;
          bottomPasses += 1;
          const observedRowCount = seenPositions.size > 0
            ? seenPositions.size
            : seenNativeRows.size;
          if (
            expectedSetSize <= 0 ||
            observedRowCount >= expectedSetSize ||
            bottomPasses >= 2
          ) break;
        }
        else {
          bottomPasses = 0;
        }
      }
    }
    finally {
      if (scroller) {
        scroller.scrollTop = originalTop;
        emitScroll();
        await delay();
      }
    }
    const observedRowCount = seenPositions.size > 0
      ? seenPositions.size
      : seenNativeRows.size;
    const complete = expectedSetSize > 0
      ? observedRowCount >= expectedSetSize
      : reachedBottom;
    const uris = Array.from(allUris).sort();
    return {
      success: complete && uris.length > 0,
      complete,
      completeStatus: complete ? "complete" : "incomplete",
      reason: complete
        ? ""
        : "macos-native-library-virtual-scan-incomplete",
      source: marker,
      uris,
      count: uris.length,
      expectedSetSize,
      observedRowCount,
      seenPositions: Array.from(seenPositions).sort((a, b) => a - b),
      mountedMaximum,
      scrollerFound: Boolean(scroller),
      reachedBottom,
      passes,
      restoredScrollTop: originalTop
    };
  })()`;
}

export async function captureMacNativeLibraryCatalog(
  session,
  options = {}
) {
  return session.evaluate(
    buildMacNativeLibraryCatalogExpression(options),
    {
      timeoutMs: Math.max(
        5_000,
        Number(options.timeoutMs || 20_000)
      )
    }
  );
}

export function buildMacNativeLibraryIdentityRevealExpression(
  uri,
  options = {}
) {
  const settleMs = Math.max(
    0,
    Math.min(500, Number(options.settleMs ?? 80))
  );
  const maximumPasses = Math.max(
    1,
    Math.min(160, Number(options.maximumPasses ?? 80))
  );
  return String.raw`(async () => {
    const marker = "studify-macos-native-library-reveal-v1";
    const wantedUri = ${JSON.stringify(String(uri || ""))};
    const root = document.querySelector(
      "[data-testid='Root__nav-bar']," +
      "[data-testid='left-sidebar']," +
      "nav[aria-label='Your Library']," +
      ".Root__nav-bar"
    );
    if (!root) {
      return {
        success: false,
        reason: "macos-native-library-root-not-mounted",
        source: marker,
        uri: wantedUri
      };
    }
    const canonicalUri = (value) => {
      const raw = String(value || "");
      if (
        /spotify:collection:tracks/i.test(raw) ||
        /\/collection\/tracks(?:[/?#]|$)/i.test(raw)
      ) return "spotify:collection:tracks";
      const match = raw.match(
        /(?:spotify:playlist:|\/playlist\/)([A-Za-z0-9]{22})/i
      );
      return match ? "spotify:playlist:" + match[1] : "";
    };
    const likedSongsLookupUri =
      ${JSON.stringify(SPOTIFY_LIKED_SONGS_LOOKUP_URI)};
    const identityText = (node) => [
      node && node.getAttribute && node.getAttribute("href"),
      node && node.href,
      node && node.getAttribute && node.getAttribute("aria-labelledby"),
      node && node.getAttribute && node.getAttribute("aria-describedby"),
      node && node.getAttribute && node.getAttribute("id"),
      node && node.getAttribute && node.getAttribute("data-uri")
    ].filter(Boolean).join(" ");
    const navigationText = (node) => {
      const link = node &&
        typeof node.querySelector === "function" &&
        node.querySelector("a[href]");
      return [
        node && node.getAttribute && node.getAttribute("href"),
        node && node.href,
        link && link.getAttribute && link.getAttribute("href"),
        link && link.href
      ].filter(Boolean).join(" ");
    };
    const canonicalNodeUri = (node) => {
      const navigationUri = canonicalUri(
        navigationText(node)
      );
      if (navigationUri) return navigationUri;
      const renderedUri = canonicalUri(identityText(node));
      return renderedUri === likedSongsLookupUri
        ? "spotify:collection:tracks"
        : renderedUri;
    };
    const rowSelector = [
      "a[href*='/playlist/']",
      "a[href='/collection/tracks']",
      "a[href*='/collection/tracks?']",
      "[data-encore-id='listRow']",
      "[role='row']",
      "[role='listitem']",
      "[aria-labelledby*='spotify:playlist:']",
      "[aria-labelledby*='spotify:collection:tracks']",
      "[aria-describedby*='spotify:playlist:']",
      "[aria-describedby*='spotify:collection:tracks']",
      "[data-uri^='spotify:playlist:']",
      "[data-uri='spotify:collection:tracks']"
    ].join(",");
    const findTarget = () => Array.from(
      root.querySelectorAll(rowSelector)
    ).find((node) =>
      canonicalNodeUri(node) === wantedUri
    ) || null;
    const descendants = Array.from(root.querySelectorAll("*"));
    const scrollables = [root].concat(descendants).filter((node) =>
      Number(node && node.scrollHeight || 0) >
        Number(node && node.clientHeight || 0) + 20
    );
    const mountedRows = Array.from(
      root.querySelectorAll(rowSelector)
    );
    const ownsMountedRow = (node) => mountedRows.some((row) =>
      node === root ||
      node === row ||
      typeof node.contains === "function" && node.contains(row)
    );
    const depth = (node) => {
      let value = 0;
      let current = node;
      while (current && current !== root) {
        value += 1;
        current = current.parentElement;
      }
      return value;
    };
    scrollables.sort((left, right) => {
      const ownershipDelta =
        Number(ownsMountedRow(right)) -
        Number(ownsMountedRow(left));
      if (ownershipDelta) return ownershipDelta;
      const depthDelta = depth(right) - depth(left);
      if (depthDelta) return depthDelta;
      return (
        Number(right.scrollHeight || 0) -
        Number(right.clientHeight || 0)
      ) - (
        Number(left.scrollHeight || 0) -
        Number(left.clientHeight || 0)
      );
    });
    const scroller = scrollables[0] || null;
    const emitScroll = () => {
      if (!scroller || typeof scroller.dispatchEvent !== "function") return;
      try {
        scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
      }
      catch (_) {}
    };
    const delay = () => new Promise((resolve) =>
      setTimeout(resolve, ${JSON.stringify(settleMs)})
    );
    const settleTarget = async (target, passes) => {
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({
          behavior: "instant",
          block: "center",
          inline: "nearest"
        });
        await delay();
      }
      return {
        success: Boolean(target),
        reason: target ? "" : "macos-native-library-identity-not-mounted",
        source: marker,
        uri: wantedUri,
        passes,
        scrollerFound: Boolean(scroller),
        scrollTop: Number(scroller && scroller.scrollTop || 0)
      };
    };
    let target = findTarget();
    if (target) return settleTarget(target, 0);
    if (!scroller) return settleTarget(null, 0);
    scroller.scrollTop = 0;
    emitScroll();
    await delay();
    target = findTarget();
    if (target) return settleTarget(target, 1);
    for (let pass = 1; pass <= ${JSON.stringify(maximumPasses)}; pass += 1) {
      const maximumTop = Math.max(
        0,
        Number(scroller.scrollHeight || 0) -
          Number(scroller.clientHeight || 0)
      );
      const currentTop = Number(scroller.scrollTop || 0);
      const step = Math.max(
        120,
        Math.floor(
          Math.max(1, Number(scroller.clientHeight || 0)) * 0.8
        )
      );
      const nextTop = Math.min(maximumTop, currentTop + step);
      scroller.scrollTop = nextTop;
      emitScroll();
      await delay();
      target = findTarget();
      if (target) return settleTarget(target, pass + 1);
      if (nextTop >= maximumTop - 1) break;
    }
    return settleTarget(null, ${JSON.stringify(maximumPasses)});
  })()`;
}

export async function revealMacNativeLibraryIdentity(
  session,
  uri,
  options = {}
) {
  return session.evaluate(
    buildMacNativeLibraryIdentityRevealExpression(uri, options),
    {
      timeoutMs: Math.max(
        5_000,
        Number(options.timeoutMs || 15_000)
      )
    }
  );
}

export async function captureCompleteMacNativeLibraryCatalog(
  session,
  options = {}
) {
  const semantic = await invokeSemanticAction(
    session,
    "captureNativeLibraryCatalog",
    {
      label: String(options.label || "macos-native-library")
    }
  );
  const native = await captureMacNativeLibraryCatalog(
    session,
    options
  );
  const uris = Array.from(new Set([
    ...(
      Array.isArray(semantic && semantic.uris)
        ? semantic.uris
        : []
    ),
    ...(
      Array.isArray(native && native.uris)
        ? native.uris
        : []
    )
  ])).sort();
  const complete = Boolean(
    native &&
    native.success === true &&
    native.complete === true
  );
  return {
    success: complete && uris.length > 0,
    complete,
    completeStatus: complete ? "complete" : "incomplete",
    source: "macos-runner-native-library",
    uris,
    count: uris.length,
    expectedSetSize: Number(
      native && native.expectedSetSize || 0
    ),
    observedRowCount: Number(
      native && native.observedRowCount || 0
    ),
    semantic: {
      success: Boolean(semantic && semantic.success),
      count: Number(semantic && semantic.count || 0)
    },
    native
  };
}

function sanitizeRequestCheck(check) {
  if (!check || typeof check !== "object") return check;
  return {
    blocked: check.blocked,
    reachable: check.reachable,
    skipped: check.skipped,
    status: check.status,
    error: check.error ? String(check.error).slice(0, 300) : ""
  };
}

export function sanitizeConnectivityReport(report) {
  const source = report && typeof report === "object" ? report : {};
  const requestChecks = source.requestBlockingChecks || {};
  return {
    schemaVersion: source.schemaVersion,
    capturedAt: source.capturedAt,
    label: source.label,
    mode: source.mode,
    navigatorState: source.navigatorState,
    nativeEventCounts: source.nativeEventCounts,
    transitionTiming: source.transitionTiming,
    requestBlockingChecks: {
      remotePolicyBlocked: requestChecks.remotePolicyBlocked,
      localhostPolicyBlocked: requestChecks.localhostPolicyBlocked,
      xpuiShellPolicyBlocked: requestChecks.xpuiShellPolicyBlocked,
      remoteFetch: sanitizeRequestCheck(requestChecks.remoteFetch),
      remoteXhr: sanitizeRequestCheck(requestChecks.remoteXhr),
      remoteWebSocket: sanitizeRequestCheck(requestChecks.remoteWebSocket),
      localFetch: sanitizeRequestCheck(requestChecks.localFetch)
    },
    routeBefore: source.routeBefore,
    routeAfter: source.routeAfter,
    helperFingerprint: source.helperFingerprint,
    studifyOwnedOfflineSurfaceCount: source.studifyOwnedOfflineSurfaceCount,
    studifyOwnedReplacementSurfaceCount: source.studifyOwnedReplacementSurfaceCount,
    localFiles: source.localFiles ? {
      status: source.localFiles.status,
      folderRegistered: source.localFiles.folderRegistered,
      indexedCount: source.localFiles.indexedCount,
      mappedCount: source.localFiles.mappedCount,
      mappingGeneration: source.localFiles.mappingGeneration,
      mappingSource: source.localFiles.mappingSource,
      playableRows: source.localFiles.playableRows,
      unavailableRows: source.localFiles.unavailableRows,
      playRequestCount: source.localFiles.playRequestCount
    } : null,
    connect: source.connect ? {
      status: source.connect.status,
      policy: source.connect.policy,
      harness: source.connect.harness,
      activeOwner: source.connect.activeOwner,
      settledOwner: source.connect.settledOwner,
      onlineOwnerCount: source.connect.onlineOwnerCount,
      isolationConfirmed: source.connect.isolationConfirmed,
      isolationStrategy: source.connect.isolationStrategy,
      transferCount: source.connect.transferCount,
      transferRequestCount: source.connect.transferRequestCount,
      transportCount: source.connect.transportCount,
      remoteTransportCount: source.connect.remoteTransportCount,
      failureReason: source.connect.failureReason
    } : null
  };
}

function sanitizeSpotifyRendererReachability(
  raw,
  timeoutMs
) {
  const source = raw && typeof raw === "object" ? raw : {};
  const allowedErrors = new Set([
    "",
    "aborted",
    "fetch-failed",
    "not-online",
    "probe-unavailable",
    "renderer-evaluation-failed"
  ]);
  const error = String(source.error || "");
  const durationMs = Number(source.durationMs);
  const status = source.status == null
    ? null
    : Number(source.status);
  return {
    attempted: source.attempted === true,
    reached: source.reached === true,
    skipped: false,
    host: source.host === "api-partner.spotify.com"
      ? source.host
      : "",
    transport: source.transport === "renderer-fetch"
      ? source.transport
      : "",
    mode: source.mode === "no-cors" ? source.mode : "",
    credentials: source.credentials === "omit"
      ? source.credentials
      : "",
    status: status !== null && Number.isFinite(status)
      ? status
      : null,
    responseType: [
      "opaque",
      "basic",
      "cors",
      "default",
      "error"
    ].includes(String(source.responseType || ""))
      ? String(source.responseType)
      : "",
    timedOut: source.timedOut === true,
    timeoutMs,
    durationMs: Number.isFinite(durationMs)
      ? Math.max(0, Math.round(durationMs))
      : null,
    error: allowedErrors.has(error) ? error : "fetch-failed"
  };
}

export async function probeSpotifyRendererReachability(
  session,
  options = {}
) {
  const requestedTimeoutMs = Number(options.timeoutMs);
  const timeoutMs = Math.min(
    10_000,
    Math.max(
      250,
      Number.isFinite(requestedTimeoutMs)
        ? requestedTimeoutMs
        : 5_000
    )
  );
  let raw;
  try {
    raw = await session.evaluate(`(async () => {
      const timeoutMs = ${JSON.stringify(timeoutMs)};
      const modeStore = window.__studifyModeStore;
      let currentMode = "";
      try {
        currentMode = String(
          modeStore && typeof modeStore.get === "function"
            ? modeStore.get()
            : ""
        );
      }
      catch (_) {}
      if (
        currentMode !== "online" ||
        navigator.onLine !== true
      ) {
        return {
          attempted: false,
          reached: false,
          skipped: false,
          host: "api-partner.spotify.com",
          transport: "renderer-fetch",
          mode: "no-cors",
          credentials: "omit",
          status: null,
          responseType: "",
          timedOut: false,
          durationMs: 0,
          error: "not-online"
        };
      }
      const startedAt = performance.now();
      let timeout = 0;
      let timedOut = false;
      try {
        if (
          typeof AbortController !== "function" ||
          typeof fetch !== "function"
        ) {
          return {
            attempted: false,
            reached: false,
            skipped: false,
            host: "api-partner.spotify.com",
            transport: "renderer-fetch",
            mode: "no-cors",
            credentials: "omit",
            status: null,
            responseType: "",
            timedOut: false,
            durationMs: Math.max(0, performance.now() - startedAt),
            error: "probe-unavailable"
          };
        }
        const controller = new AbortController();
        timeout = setTimeout(function abortProbe() {
          timedOut = true;
          controller.abort();
        }, timeoutMs);
        const response = await fetch(
          "https://api-partner.spotify.com/pathfinder/v1/query",
          {
            method: "GET",
            mode: "no-cors",
            credentials: "omit",
            cache: "no-store",
            redirect: "follow",
            signal: controller.signal
          }
        );
        return {
          attempted: true,
          reached: true,
          skipped: false,
          host: "api-partner.spotify.com",
          transport: "renderer-fetch",
          mode: "no-cors",
          credentials: "omit",
          status: Number(response && response.status || 0),
          responseType: String(
            response && response.type || ""
          ),
          timedOut: false,
          durationMs: Math.max(0, performance.now() - startedAt),
          error: ""
        };
      }
      catch (error) {
        return {
          attempted: true,
          reached: false,
          skipped: false,
          host: "api-partner.spotify.com",
          transport: "renderer-fetch",
          mode: "no-cors",
          credentials: "omit",
          status: null,
          responseType: "",
          timedOut,
          durationMs: Math.max(0, performance.now() - startedAt),
          error: timedOut ||
            error && error.name === "AbortError"
            ? "aborted"
            : "fetch-failed"
        };
      }
      finally {
        if (timeout) clearTimeout(timeout);
      }
    })()`, {
      timeoutMs: timeoutMs + 2_000
    });
  }
  catch (_) {
    raw = {
      attempted: false,
      reached: false,
      skipped: false,
      host: "api-partner.spotify.com",
      transport: "renderer-fetch",
      mode: "no-cors",
      credentials: "omit",
      timedOut: false,
      error: "renderer-evaluation-failed"
    };
  }
  return sanitizeSpotifyRendererReachability(
    raw,
    timeoutMs
  );
}

function summarizeSemanticAction(result) {
  return {
    success: Boolean(result && result.success),
    action: String(result && result.action || ""),
    reason: String(result && result.reason || ""),
    source: String(result && result.source || ""),
    route: String(result && (result.route || result.routeBefore) || "")
  };
}

const delay = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export function evaluateNativeLibrarySelectionSettlement(raw) {
  const snapshot = raw && raw.snapshot || {};
  const probe = raw && raw.probe || {};
  const selectedFilters = Array.isArray(snapshot.selectedFilters)
    ? snapshot.selectedFilters
    : [];
  const currentFilters = Array.isArray(
    probe.studifyLibrarySelectionCurrentFilters
  )
    ? probe.studifyLibrarySelectionCurrentFilters
    : [];
  const missingUris = Array.isArray(
    probe.studifyLibrarySelectionMissingAfterOfflineUris
  )
    ? probe.studifyLibrarySelectionMissingAfterOfflineUris
    : [];
  const isDownloaded = (label) =>
    String(label || "").trim().toLowerCase() === "downloaded";
  const checks = {
    captured: Boolean(
      raw && raw.success && snapshot.mounted === true
    ),
    offline:
      probe.studifyMode === "offline" &&
      probe.navigatorOnline === false &&
      probe.studifyOfflineSignalActive === true,
    guardReady:
      probe.studifyLibrarySelectionGuardInstalled === true,
    snapshotNeutral:
      snapshot.downloadedSelected !== true &&
      selectedFilters.every((label) => !isDownloaded(label)),
    liveStateNeutral:
      currentFilters.every((label) => !isDownloaded(label)),
    noMissingUris: missingUris.length === 0
  };
  return {
    settled: Object.values(checks).every(
      (value) => value === true
    ),
    checks
  };
}

export async function captureSettledNativeLibrarySelection(
  session,
  payload,
  options = {}
) {
  const timeoutMs = Math.max(
    1,
    Number(options.timeoutMs || 5_000)
  );
  const intervalMs = Math.max(
    0,
    Number(options.intervalMs ?? 100)
  );
  const requiredStableSamples = Math.max(
    1,
    Number(options.stableSamples || 2)
  );
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let attempts = 0;
  let stableSamples = 0;
  let raw = null;
  let assessment = {
    settled: false,
    checks: {}
  };

  do {
    raw = await invokeSemanticAction(
      session,
      "captureNativeLibrarySelectionState",
      payload
    );
    attempts += 1;
    assessment = evaluateNativeLibrarySelectionSettlement(raw);
    stableSamples = assessment.settled
      ? stableSamples + 1
      : 0;
    if (stableSamples >= requiredStableSamples) break;
    if (Date.now() < deadline && intervalMs > 0) {
      await delay(intervalMs);
    }
  } while (Date.now() < deadline);

  return {
    success:
      assessment.settled === true &&
      stableSamples >= requiredStableSamples,
    raw,
    attempts,
    stableSamples,
    requiredStableSamples,
    elapsedMs: Math.max(0, Date.now() - startedAt),
    checks: assessment.checks
  };
}

function percentile(values, fraction) {
  const sorted = (Array.isArray(values) ? values : [])
    .map(Number)
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  if (!sorted.length) return null;
  return sorted[Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * fraction) - 1)
  )];
}

async function readMacPlaybackRuntime(session) {
  return session.evaluate(`(async () => {
    const player = window.Spicetify && window.Spicetify.Player;
    const api = window.Spicetify && window.Spicetify.Platform &&
      window.Spicetify.Platform.PlayerAPI;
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
    const adapter = window.__studifyNativeLocalFiles &&
      typeof window.__studifyNativeLocalFiles.getState === "function"
      ? window.__studifyNativeLocalFiles.getState()
      : {};
    const connect = window.__studifyNativeConnectOwnership &&
      typeof window.__studifyNativeConnectOwnership.getState === "function"
      ? window.__studifyNativeConnectOwnership.getState()
      : {};
    const ownerToken = connect.localOwnerToken || {};
    const playerPlaybackId = String(
      merged.playbackId || merged.playback_id || ""
    );
    const playerSessionId = String(
      merged.sessionId || merged.session_id || ""
    );
    const playerLocalUri = String(item.uri || "");
    return {
      capturedAt: new Date().toISOString(),
      monotonicMs: performance.now(),
      route: String(
        window.Spicetify && window.Spicetify.Platform &&
        window.Spicetify.Platform.History &&
        window.Spicetify.Platform.History.location &&
        window.Spicetify.Platform.History.location.pathname ||
        location.pathname || ""
      ),
      player: {
        uri: String(item.uri || ""),
        title: String(item.name || item.title || ""),
        playbackId: playerPlaybackId,
        sessionId: playerSessionId,
        contextUri: String(merged.contextUri || context.uri || ""),
        contextUrl: String(context.url || ""),
        contextMetadata: Object.assign({}, context.metadata || {}),
        playing: merged.isPaused === false,
        progressMs: Number(
          player && typeof player.getProgress === "function"
            ? player.getProgress()
            : playerData.progressMs || playerData.progress || 0
        )
      },
      localFiles: adapter,
      connect: connect,
      ownership: {
        playerSessionMatchesLocalOwner: Boolean(
          playerPlaybackId &&
          playerSessionId &&
          ownerToken.playbackId === playerPlaybackId &&
          ownerToken.sessionId === playerSessionId
        ),
        playerItemAllowedByLocalOwner: Boolean(
          /^spotify:local(?::|$)/.test(playerLocalUri) &&
          Array.isArray(ownerToken.allowedLocalUris) &&
          ownerToken.allowedLocalUris.indexOf(playerLocalUri) >= 0
        ),
        failureReason: String(
          connect.lastFailureReason || connect.failureReason || ""
        )
      },
      activePlayingRows: document.querySelectorAll(
        "[data-studify-native-local-playing='true']"
      ).length,
      activeEqualizers: document.querySelectorAll(
        "img[src='/images/equaliser-animated-green.gif']"
      ).length,
      activeSelectedRows: document.querySelectorAll(
        "[data-studify-native-local-row='true'][aria-selected='true']"
      ).length
    };
  })()`, { timeoutMs: 8_000 });
}

function macPlaybackSessionSettled(sample) {
  const localFiles = sample && sample.localFiles || {};
  const ownership = sample && sample.ownership || {};
  return Boolean(
    localFiles.transportTransition === "" &&
    ownership.playerSessionMatchesLocalOwner === true &&
    ownership.playerItemAllowedByLocalOwner === true &&
    !ownership.failureReason &&
    !localFiles.lastActivationFailureReason &&
    !localFiles.lastFailureReason
  );
}

export function evaluateMacProgressDragOutcome(
  before,
  observed,
  pointer,
  options = {}
) {
  const beforePlayer = before && before.player || {};
  const player = observed && observed.player || {};
  const fractions = pointer && pointer.fractions || {};
  const input = pointer && pointer.input || {};
  const rect = pointer && pointer.target &&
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
  const expectedProgressMs = Math.max(
    0,
    Number(options.expectedProgressMs || 0)
  );
  const maximumRestartProgressMs = Math.max(
    0,
    Number(options.maximumRestartProgressMs || 5_000)
  );
  const sameItem = Boolean(
    beforePlayer.uri &&
    player.uri === beforePlayer.uri
  );
  const settled = macPlaybackSessionSettled(observed);
  const seekCommitted = Boolean(
    sameItem &&
    expectedProgressMs > 0 &&
    Number(player.progressMs || 0) >= expectedProgressMs
  );
  const naturalTransitionStarted = Boolean(
    player.uri &&
    player.uri !== beforePlayer.uri &&
    player.playing === true &&
    settled
  );
  const sameItemRestartStarted = Boolean(
    exactEndpointReleased &&
    sameItem &&
    player.playing === true &&
    Number(player.progressMs || 0) <= maximumRestartProgressMs &&
    settled
  );
  return {
    success:
      seekCommitted ||
      naturalTransitionStarted ||
      sameItemRestartStarted,
    seekCommitted,
    naturalTransitionStarted,
    sameItemRestartStarted,
    exactEndpointReleased,
    endpointErrorPx,
    rightEdgeX,
    releaseX,
    maximumRestartProgressMs
  };
}

async function waitForMacPlayback(
  session,
  predicate,
  options = {}
) {
  const timeoutMs = Math.max(1, Number(options.timeoutMs || 2_000));
  const intervalMs = Math.max(0, Number(options.intervalMs || 20));
  const deadline = Date.now() + timeoutMs;
  let sample = null;
  do {
    sample = await readMacPlaybackRuntime(session);
    if (predicate(sample)) return sample;
    if (Date.now() < deadline && intervalMs > 0) await delay(intervalMs);
  } while (Date.now() < deadline);
  return sample;
}

function summarizePlaybackOutcome(sample, expectedLocalUri = "") {
  const player = sample && sample.player || {};
  const localFiles = sample && sample.localFiles || {};
  const expected = String(expectedLocalUri || "");
  const failureReason = String(
    localFiles.lastActivationFailureReason ||
    localFiles.lastFailureReason ||
    ""
  );
  return {
    confirmed: Boolean(
      expected &&
      player.uri === expected &&
      player.playing === true &&
      localFiles.activeLocalUri === expected &&
      macPlaybackSessionSettled(sample)
    ),
    playerUri: String(player.uri || ""),
    playing: player.playing === true,
    contextUri: String(player.contextUri || ""),
    activePlaylistUri: String(localFiles.activePlaylistUri || ""),
    activeSourceTrackUri: String(
      localFiles.activeSourceTrackUri || ""
    ),
    activeLocalUri: String(localFiles.activeLocalUri || ""),
    lastTransportAction: String(
      localFiles.lastTransportAction || ""
    ),
    sessionSettled: macPlaybackSessionSettled(sample),
    failureReason
  };
}

async function observePreparedPlaybackOutcome(
  session,
  expectedLocalUri,
  options = {}
) {
  const sample = await waitForMacPlayback(
    session,
    (candidate) => {
      const outcome = summarizePlaybackOutcome(
        candidate,
        expectedLocalUri
      );
      return outcome.confirmed ||
        outcome.lastTransportAction === "failed" ||
        Boolean(outcome.failureReason);
    },
    {
      timeoutMs: Number(options.outcomeTimeoutMs || 3_000),
      intervalMs: Number(options.outcomeIntervalMs || 20)
    }
  );
  return summarizePlaybackOutcome(sample, expectedLocalUri);
}

async function startMacInteractionLagProbe(session) {
  return session.evaluate(`(() => {
    const previous = window.__studifyMacInteractionLagProbe;
    if (previous && previous.timer) clearInterval(previous.timer);
    if (previous && previous.observer) {
      try { previous.observer.disconnect(); } catch (_) {}
    }
    const probe = {
      intervalMs: 16,
      lastTick: performance.now(),
      sampleCount: 0,
      maxEventLoopLagMs: 0,
      longTasks: [],
      timer: null,
      observer: null
    };
    probe.timer = setInterval(() => {
      const now = performance.now();
      const lag = Math.max(
        0,
        now - probe.lastTick - probe.intervalMs
      );
      probe.sampleCount += 1;
      probe.maxEventLoopLagMs = Math.max(
        probe.maxEventLoopLagMs,
        lag
      );
      probe.lastTick = now;
    }, probe.intervalMs);
    if (typeof PerformanceObserver === "function") {
      try {
        probe.observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            probe.longTasks.push({
              startTime: Number(entry.startTime || 0),
              durationMs: Number(entry.duration || 0)
            });
          }
        });
        probe.observer.observe({ entryTypes: ["longtask"] });
      }
      catch (_) {}
    }
    window.__studifyMacInteractionLagProbe = probe;
    return { success: true, intervalMs: probe.intervalMs };
  })()`, { timeoutMs: 5_000 });
}

async function stopMacInteractionLagProbe(session) {
  return session.evaluate(`(() => {
    const probe = window.__studifyMacInteractionLagProbe;
    if (!probe) {
      return {
        sampleCount: 0,
        maxEventLoopLagMs: 0,
        longTaskCount: 0,
        maxLongTaskDurationMs: 0,
        totalLongTaskDurationMs: 0
      };
    }
    if (probe.timer) clearInterval(probe.timer);
    if (probe.observer) {
      try { probe.observer.disconnect(); } catch (_) {}
    }
    const durations = (probe.longTasks || []).map((entry) =>
      Number(entry.durationMs || 0)
    );
    const result = {
      sampleCount: Number(probe.sampleCount || 0),
      maxEventLoopLagMs: Number(probe.maxEventLoopLagMs || 0),
      longTaskCount: durations.length,
      maxLongTaskDurationMs: durations.length
        ? Math.max(...durations)
        : 0,
      totalLongTaskDurationMs: durations.reduce(
        (sum, value) => sum + value,
        0
      )
    };
    delete window.__studifyMacInteractionLagProbe;
    return result;
  })()`, { timeoutMs: 5_000 });
}

function planTrackSelector(sourceUri) {
  return "[data-studify-native-local-row='true']" +
    "[data-studify-native-local-playable='true']" +
    `[data-studify-native-local-source-uri=${JSON.stringify(sourceUri)}]`;
}

async function readPreparedPlan(session) {
  return session.evaluate(`(() => {
    const plan = window.__studifyNativeLocalFilesAcceptancePlan;
    return plan ? JSON.parse(JSON.stringify(plan)) : null;
  })()`, { timeoutMs: 5_000 });
}

async function realDoubleClickPreparedTrackAtIndex(
  session,
  trackIndex,
  options = {}
) {
  const plan = await readPreparedPlan(session);
  const index = Number(trackIndex);
  const track = plan && Array.isArray(plan.tracks) && plan.tracks[index];
  if (!track || !/^spotify:track:[A-Za-z0-9]+$/i.test(
    String(track.sourceUri || "")
  )) {
    return {
      success: false,
      action: "realDoubleClickPreparedTrackAtIndex",
      reason: "prepared-schema-track-unavailable",
      trackIndex: index
    };
  }
  await session.evaluate(`(() => {
    const plan = window.__studifyNativeLocalFilesAcceptancePlan;
    if (!plan || !Array.isArray(plan.tracks) || !plan.tracks[
      ${JSON.stringify(index)}
    ]) return false;
    plan.selectedTrackIndex = ${JSON.stringify(index)};
    return true;
  })()`, { timeoutMs: 5_000 });
  const pointer = await realDoubleClick(session, {
    ...options,
    selector: planTrackSelector(track.sourceUri),
    pointerSelector: options.pointerSelector ||
      ".main-trackList-rowSectionIndex",
    text: ""
  });
  return {
    ...pointer,
    action: "realDoubleClickPreparedTrackAtIndex",
    preparedSourceTrackUri: String(track.sourceUri || ""),
    preparedLocalUri: String(track.localUri || ""),
    preparedTitle: String(track.title || ""),
    preparedTrackIndex: index
  };
}

async function resolveProfileAliases(session, requirements = {}) {
  const minimum = Math.max(
    1,
    Number(requirements.minimumValidatedDownloads || 1)
  );
  return session.evaluate(`(() => {
    const minimum = ${JSON.stringify(minimum)};
    const backend = window.__studifyBackendClient;
    const adapter = window.__studifyNativeLocalFiles;
    const library = backend && typeof backend.getLibrary === "function"
      ? backend.getLibrary()
      : null;
    const adapterState = adapter &&
      typeof adapter.getState === "function"
      ? adapter.getState()
      : {};
    const mapped = new Set(
      (adapterState.validatedMappings || [])
        .map((entry) => String(entry && entry.sourceUri || ""))
        .filter(Boolean)
    );
    const canonical = (value) => {
      const raw = typeof value === "string"
        ? value
        : value && (value.uri || value.songKey || value.id);
      const match = String(raw || "").match(
        /^(?:spotify:track:|https?:\\/\\/open\\.spotify\\.com\\/track\\/)([A-Za-z0-9]+)$/i
      );
      return match ? "spotify:track:" + match[1] : "";
    };
    const playlists = Object.entries(library && library.playlists || {})
      .map(([key, value]) => {
        const uri = String(value && value.uri || key);
        const tracks = (value && Array.isArray(value.tracks)
          ? value.tracks
          : []
        ).map(canonical).filter(Boolean);
        return {
          uri,
          name: String(value && value.name || ""),
          kind: String(value && value.kind || "playlist"),
          route: uri === "spotify:collection:tracks"
            ? "/collection/tracks"
            : "/playlist/" + uri.split(":").pop(),
          tracks,
          mappedCount: tracks.filter((track) => mapped.has(track)).length
        };
      })
      .filter((entry) => /^spotify:playlist:/.test(entry.uri))
      .sort((left, right) =>
        left.tracks.length - right.tracks.length ||
        right.mappedCount - left.mappedCount ||
        left.name.localeCompare(right.name)
      );
    const eligible = playlists.filter((entry) =>
      entry.mappedCount >= minimum
    );
    const primary = eligible[0] || null;
    const secondary = eligible.find((entry) =>
      !primary || entry.uri !== primary.uri
    ) || null;
    let overlapSource = null;
    let overlapTarget = null;
    for (let left = 0; left < playlists.length && !overlapSource; left += 1) {
      const sourceTracks = new Set(playlists[left].tracks);
      for (let right = left + 1; right < playlists.length; right += 1) {
        if (playlists[right].tracks.some((track) =>
          sourceTracks.has(track)
        )) {
          overlapSource = playlists[left];
          overlapTarget = playlists[right];
          break;
        }
      }
    }
    return {
      primaryCachedPlaylist: primary,
      secondaryCachedPlaylist: secondary,
      overlapSourcePlaylist: overlapSource,
      overlapTargetPlaylist: overlapTarget,
      eligibleCount: eligible.length,
      playlistCount: playlists.length,
      minimumValidatedDownloads: minimum
    };
  })()`, { timeoutMs: 8_000 });
}

export async function prepareMacNativeLocalPlaybackPlan(
  session,
  minimumDownloads,
  playlistUriHint = ""
) {
  const minimum = Math.max(1, Number(minimumDownloads || 1));
  const hintedPlaylistUri = String(playlistUriHint || "");
  return session.evaluate(`(() => {
    const minimum = ${JSON.stringify(minimum)};
    const hintedPlaylistUri = ${JSON.stringify(hintedPlaylistUri)};
    const adapter = window.__studifyNativeLocalFiles;
    const backend = window.__studifyBackendClient;
    const state = adapter && typeof adapter.getState === "function"
      ? adapter.getState()
      : null;
    const spotifyPlayer = window.Spicetify && window.Spicetify.Player;
    const spotifyPlayerItem = spotifyPlayer && spotifyPlayer.data &&
      spotifyPlayer.data.item;
    const activeLocalUri = String(
      state && state.activeLocalUri ||
      spotifyPlayerItem && spotifyPlayerItem.uri ||
      ""
    );
    const library = backend && typeof backend.getLibrary === "function"
      ? backend.getLibrary()
      : null;
    const routeMatch = String(location.pathname || "").match(
      /^\\/playlist\\/([A-Za-z0-9]+)/
    );
    const routePlaylistUri = routeMatch
      ? "spotify:playlist:" + routeMatch[1]
      : "";
    const playlistUri = String(
      hintedPlaylistUri ||
      routePlaylistUri ||
      state && state.currentPlaylistUri ||
      ""
    );
    const canonicalTrackUri = (value) => {
      const raw = typeof value === "string"
        ? value
        : value && (value.uri || value.songKey || value.id);
      const match = String(raw || "").match(
        /^(?:spotify:track:|https?:\\/\\/open\\.spotify\\.com\\/track\\/)([A-Za-z0-9]+)$/i
      );
      return match ? "spotify:track:" + match[1] : "";
    };
    const playlistEntries = Object.entries(
      library && library.playlists || {}
    );
    const playlistEntry = playlistEntries.find(([key, playlist]) =>
      String(playlist && playlist.uri || key) === playlistUri
    );
    const playlist = playlistEntry && playlistEntry[1];
    const mappings = new Map(
      (Array.isArray(state && state.validatedMappings)
        ? state.validatedMappings
        : []
      ).map((mapping) => [
        String(mapping && mapping.sourceUri || ""),
        mapping
      ])
    );
    const config = window.__studifyEmbeddedFixture &&
      window.__studifyEmbeddedFixture.studifyRuntimeConfig ||
      window.__studifyRuntimeConfig ||
      {};
    const tracks = (
      playlist && Array.isArray(playlist.tracks)
        ? playlist.tracks
        : []
    ).map((reference) => {
      const sourceUri = canonicalTrackUri(reference);
      const song = library && library.songs && library.songs[sourceUri];
      const music = song && song.music || {};
      const image = song && song.image || {};
      const mapping = mappings.get(sourceUri);
      const artists = song && (song.authors || song.artists) || [];
      const durationMs = Number(
        song && (song.durationMs || song.lengthMs) ||
        music.durationMs ||
        Number(music.duration || 0) * 1000 ||
        0
      );
      if (!song || !mapping ||
          String(music.status || "").toLowerCase() !== "audio" ||
          !/^spotify:local(?::|$)/.test(String(mapping.localUri || ""))) {
        return null;
      }
      return {
        sourceUri,
        localUri: String(mapping.localUri || ""),
        localPath: String(
          mapping.normalizedPath || mapping.path || ""
        ),
        localRoot: String(config.localMediaRoot || ""),
        title: String(song.name || song.title || ""),
        artists: (Array.isArray(artists) ? artists : [artists]).map(
          (artist) => typeof artist === "string"
            ? artist
            : String(artist && artist.name || "")
        ).filter(Boolean),
        album: typeof song.album === "string"
          ? song.album
          : String(song.album && song.album.name || ""),
        artworkIdentity: String(
          typeof image === "string" ? image :
          image.local || image.remote || image.url ||
          Array.isArray(image.candidates) && image.candidates[0] ||
          mapping.artworkIdentity ||
          music.artworkIdentity ||
          ""
        ),
        durationMs,
        isReal: true
      };
    }).filter(Boolean);
    let selectedTrackIndex = tracks.findIndex((track) =>
      !activeLocalUri || track.localUri !== activeLocalUri
    );
    if (selectedTrackIndex < 0) selectedTrackIndex = 0;
    if (!playlistUri || !playlist || tracks.length < minimum) {
      return {
        success: false,
        action: "prepareMacNativeLocalPlaybackPlan",
        reason: !playlistUri
          ? "mounted-playlist-uri-unavailable"
          : !playlist
            ? "mounted-playlist-missing-from-backend-schema-v3"
            : "prepared-real-media-count-" + tracks.length +
              "-below-" + minimum,
        preparedTrackCount: tracks.length
      };
    }
    window.__studifyNativeLocalFilesAcceptancePlan = {
      schemaVersion: 1,
      selectedAt: new Date().toISOString(),
      playlistUri,
      route: String(location.pathname || location.href || ""),
      tracks,
      queueSourceUris: tracks.map((track) => track.sourceUri),
      selectedTrackIndex,
      source: "macos-backend-schema-v3"
    };
    return {
      success: true,
      action: "prepareMacNativeLocalPlaybackPlan",
      source: "macos-backend-schema-v3",
      route: String(location.pathname || ""),
      playlistUri,
      preparedTrackCount: tracks.length,
      selectedTrackIndex,
      selectedSourceTrackUri: tracks[selectedTrackIndex].sourceUri,
      activeTrackDeferred: Boolean(
        activeLocalUri &&
        tracks[selectedTrackIndex].localUri !== activeLocalUri
      )
    };
  })()`, { timeoutMs: 8_000 });
}

export async function realDoubleClickPreparedNativeLocalTrack(
  session,
  options = {}
) {
  const requestedTrackIndex =
    Object.prototype.hasOwnProperty.call(options, "trackIndex")
      ? Number(options.trackIndex)
      : null;
  const prepared = await session.evaluate(`(() => {
    const plan = window.__studifyNativeLocalFilesAcceptancePlan;
    const adapter = window.__studifyNativeLocalFiles;
    const activeLocalUri = String(
      adapter && typeof adapter.getState === "function" &&
      adapter.getState().activeLocalUri || ""
    );
    const requestedTrackIndex = ${JSON.stringify(requestedTrackIndex)};
    let trackIndex = Number.isInteger(requestedTrackIndex)
      ? requestedTrackIndex
      : Number(plan && plan.selectedTrackIndex || 0);
    if (plan && Array.isArray(plan.tracks) &&
        plan.tracks[trackIndex] &&
        plan.tracks[trackIndex].localUri === activeLocalUri) {
      const nonActiveIndex = plan.tracks.findIndex((track) =>
        String(track && track.localUri || "") &&
        String(track.localUri) !== activeLocalUri
      );
      if (nonActiveIndex >= 0) trackIndex = nonActiveIndex;
    }
    if (plan) plan.selectedTrackIndex = trackIndex;
    const track = plan && Array.isArray(plan.tracks) &&
      plan.tracks[trackIndex];
    return track ? {
      sourceUri: String(track.sourceUri || ""),
      localUri: String(track.localUri || ""),
      title: String(track.title || ""),
      trackIndex
    } : null;
  })()`, { timeoutMs: 5_000 });
  const sourceUri = String(prepared && prepared.sourceUri || "");
  if (!/^spotify:track:[A-Za-z0-9]+$/i.test(sourceUri)) {
    return {
      success: false,
      action: "realDoubleClickPreparedNativeLocalTrack",
      reason: "prepared-schema-track-unavailable"
    };
  }
  const selector =
    "[data-studify-native-local-row='true']" +
    "[data-studify-native-local-playable='true']" +
    `[data-studify-native-local-source-uri=${JSON.stringify(sourceUri)}]`;
  const pointer = await realDoubleClick(session, {
    ...options,
    selector,
    pointerSelector: options.pointerSelector ||
      ".main-trackList-rowSectionIndex",
    text: ""
  });
  return {
    ...pointer,
    success: true,
    action: "realDoubleClickPreparedNativeLocalTrack",
    preparedSourceTrackUri: sourceUri,
    preparedLocalUri: String(prepared.localUri || ""),
    preparedTitle: String(prepared.title || ""),
    preparedTrackIndex: Number(prepared.trackIndex || 0),
    requestedTrackIndex
  };
}

export function selectOnlineReferenceTrackIndex(
  tracks,
  currentPlayerUri
) {
  const candidates = Array.isArray(tracks) ? tracks : [];
  const current = String(currentPlayerUri || "");
  const differentIndex = candidates.findIndex((track) =>
    String(track && track.sourceUri || "") !== current &&
    String(track && track.localUri || "") !== current
  );
  return differentIndex >= 0 ? differentIndex : 0;
}

export async function setStudifyModeWithRealPointer(
  session,
  mode,
  options = {}
) {
  const targetMode = String(mode || "").trim().toLowerCase();
  if (!["online", "offline"].includes(targetMode)) {
    return {
      success: false,
      action: "setStudifyModeWithRealPointer",
      reason: "unsupported-studify-mode"
    };
  }
  const before = await snapshotSemanticState(session);
  const targetOnline = targetMode === "online";
  if (before.studifyMode === targetMode &&
      before.navigatorOnline === targetOnline) {
    return {
      success: true,
      action: "setStudifyModeWithRealPointer",
      changed: false,
      mode: targetMode,
      state: before
    };
  }
  if (targetOnline &&
      before.studifyOfflineSignalPhysicalOnline === false) {
    return {
      success: false,
      action: "setStudifyModeWithRealPointer",
      reason: "physical-network-offline"
    };
  }
  const pointer = await realClick(session, {
    selector: "[data-studify-mode-toggle]",
    strictTarget: options.strictTarget !== false
  });
  const state = await waitForSemanticState(
    session,
    (candidate) => candidate.studifyMode === targetMode &&
      candidate.navigatorOnline === targetOnline &&
      candidate.studifyOfflineSignalActive === !targetOnline,
    {
      timeoutMs: Number(options.timeoutMs || 20_000),
      intervalMs: Number(options.intervalMs || 100)
    }
  );
  return {
    success: true,
    action: "setStudifyModeWithRealPointer",
    changed: true,
    mode: targetMode,
    pointer,
    state
  };
}

export async function openProfilePlaylistWithRealPointer(
  context,
  step
) {
  if (!context.profileAliases) {
    context.profileAliases = await resolveProfileAliases(
      context.session,
      context.flow && context.flow.metadata &&
        context.flow.metadata.profileRequirements || {}
    );
  }
  const alias = String(step.playlistAlias || "primaryCachedPlaylist");
  const playlist = context.profileAliases[alias];
  if (!playlist || !/^spotify:playlist:[A-Za-z0-9]+$/.test(
    String(playlist.uri || "")
  )) {
    return {
      success: false,
      action: "openProfilePlaylistWithRealPointer",
      reason: `profile-playlist-alias-unavailable:${alias}`,
      alias
    };
  }
  const pointer = await realClickUntilRoute(context.session, {
    selector: "[data-encore-id='listRow'],[role='listitem']," +
      "[role='row'],[role='link']",
    text: playlist.name,
    expectedRoute: playlist.route,
    strictTarget: step.strictTarget !== false,
    timeoutMs: Number(step.timeoutMs || 10_000),
    settleTimeoutMs: Number(step.settleTimeoutMs || 1_500),
    intervalMs: Number(step.intervalMs || 100),
    maxAttempts: Number(step.maxAttempts || 4)
  });
  context.activeProfilePlaylist = playlist;
  return {
    ...pointer,
    action: "openProfilePlaylistWithRealPointer",
    alias,
    playlist
  };
}

export async function runPostNextRowSelection(
  context,
  step
) {
  const plan = await readPreparedPlan(context.session);
  const tracks = plan && Array.isArray(plan.tracks) ? plan.tracks : [];
  const sourceIndex = Object.prototype.hasOwnProperty.call(
    step,
    "sourceTrackIndex"
  )
    ? Number(step.sourceTrackIndex)
    : Number(plan && plan.selectedTrackIndex || 0);
  const nextIndex = Object.prototype.hasOwnProperty.call(
    step,
    "nextExpectedTrackIndex"
  )
    ? Number(step.nextExpectedTrackIndex)
    : sourceIndex + 1;
  const targetIndex = Object.prototype.hasOwnProperty.call(
    step,
    "targetTrackIndex"
  )
    ? Number(step.targetTrackIndex)
    : (sourceIndex + 2) % Math.max(1, tracks.length);
  const source = tracks[sourceIndex];
  const next = tracks[nextIndex];
  const target = tracks[targetIndex];
  if (![source, next, target].every(Boolean)) {
    return {
      success: false,
      action: "nextThenActivatePreparedNativeLocalRowWithRealPointer",
      reason: "three-prepared-tracks-required"
    };
  }
  const cycles = Math.max(1, Number(step.cycles || 1));
  const immediateTargetDelayMs = Math.max(
    0,
    Number(step.immediateTargetDelayMs ?? 0)
  );
  const records = [];
  const playbackFailureReason = (sample, fallback) => String(
    sample && sample.localFiles &&
    (
      sample.localFiles.lastActivationFailureReason ||
      sample.localFiles.lastFailureReason
    ) ||
    sample && sample.ownership &&
    sample.ownership.failureReason ||
    fallback ||
    ""
  );
  const prepareSource = async () => {
    let started = await readMacPlaybackRuntime(context.session);
    let startPointer = null;
    const sourceAlreadyPlaying = Boolean(
      started.player.uri === source.localUri &&
      started.player.playing === true
    );
    if (sourceAlreadyPlaying) {
      started = await waitForMacPlayback(
        context.session,
        (sample) => sample.player.uri === source.localUri &&
          sample.player.playing === true &&
          macPlaybackSessionSettled(sample),
        { timeoutMs: 3_000, intervalMs: 20 }
      );
    }
    let sourceReadyWithoutInput = Boolean(
      started.player.uri === source.localUri &&
      started.player.playing === true &&
      macPlaybackSessionSettled(started)
    );
    if (!sourceReadyWithoutInput) {
      if (!sourceAlreadyPlaying) {
        startPointer = await realDoubleClickPreparedTrackAtIndex(
          context.session,
          sourceIndex,
          step
        );
        started = await waitForMacPlayback(
          context.session,
          (sample) => sample.player.uri === source.localUri &&
            sample.player.playing === true &&
            macPlaybackSessionSettled(sample),
          { timeoutMs: 3_000, intervalMs: 20 }
        );
      }
      sourceReadyWithoutInput = false;
    }
    return {
      success: Boolean(
        started.player.uri === source.localUri &&
        started.player.playing === true &&
        started.localFiles.activeSourceTrackUri ===
          source.sourceUri &&
        macPlaybackSessionSettled(started)
      ),
      observed: started,
      startPointer,
      startInput:
        startPointer && startPointer.input &&
        startPointer.input.input || "",
      sourceReadyWithoutInput,
      failureReason: playbackFailureReason(
        started,
        "local-owner-session-not-settled"
      )
    };
  };
  const nextPointerOptions = {
    selector: "[data-testid='control-button-skip-forward']," +
      "[data-testid='control-button-next']," +
      "button[aria-label='Next']",
    strictTarget: step.strictTarget !== false
  };

  const checkpointSource = await prepareSource();
  let settledCheckpoint = {
    success: false,
    sourceTrackUri: source.sourceUri,
    nextTrackUri: next.sourceUri,
    startInput: checkpointSource.startInput,
    sourceReadyWithoutInput:
      checkpointSource.sourceReadyWithoutInput,
    nextInput: "",
    resetInput: "",
    playbackIdRotated: false,
    sessionPreserved: false,
    sessionRotated: false,
    sessionTransition: "unobserved",
    exactLocalFilesContext: false,
    ownerSessionSettledAfterNext: false,
    ownerSessionSettledAfterReset: false,
    activePlayingRowsAfterReset: 0,
    failureReason: checkpointSource.failureReason
  };
  if (checkpointSource.success) {
    const checkpointNextStartedAt = performance.now();
    const checkpointNextPointer = await realClick(
      context.session,
      nextPointerOptions
    );
    const checkpointNextInputCompletedAt = performance.now();
    const checkpointNextObserved = await waitForMacPlayback(
      context.session,
      (sample) => sample.player.uri === next.localUri &&
        sample.player.playing === true &&
        sample.localFiles.activeSourceTrackUri === next.sourceUri &&
        macPlaybackSessionSettled(sample),
      { timeoutMs: 2_500, intervalMs: 20 }
    );
    const checkpointNextReadyAt = performance.now();
    const checkpointResetStartedAt = performance.now();
    const checkpointResetPointer =
      await realDoubleClickPreparedTrackAtIndex(
        context.session,
        sourceIndex,
        step
      );
    const checkpointResetInputCompletedAt = performance.now();
    const checkpointResetObserved = await waitForMacPlayback(
      context.session,
      (sample) => sample.player.uri === source.localUri &&
        sample.player.playing === true &&
        sample.localFiles.activeSourceTrackUri ===
          source.sourceUri &&
        sample.activePlayingRows === 1 &&
        macPlaybackSessionSettled(sample),
      { timeoutMs: 3_000, intervalMs: 20 }
    );
    const checkpointResetReadyAt = performance.now();
    const nextReached = Boolean(
      checkpointNextObserved &&
      checkpointNextObserved.player.uri === next.localUri &&
      checkpointNextObserved.player.playing === true &&
      checkpointNextObserved.localFiles.activeSourceTrackUri ===
        next.sourceUri &&
      macPlaybackSessionSettled(checkpointNextObserved)
    );
    const sourceRestored = Boolean(
      checkpointResetObserved &&
      checkpointResetObserved.player.uri === source.localUri &&
      checkpointResetObserved.player.playing === true &&
      checkpointResetObserved.localFiles.activeSourceTrackUri ===
        source.sourceUri &&
      checkpointResetObserved.activePlayingRows === 1 &&
      macPlaybackSessionSettled(checkpointResetObserved)
    );
    const sessionPreserved = Boolean(
      checkpointSource.observed &&
      checkpointNextObserved &&
      checkpointSource.observed.player.sessionId &&
      checkpointSource.observed.player.sessionId ===
        checkpointNextObserved.player.sessionId
    );
    const sessionRotated = Boolean(
      checkpointSource.observed &&
      checkpointNextObserved &&
      checkpointSource.observed.player.sessionId &&
      checkpointNextObserved.player.sessionId &&
      checkpointSource.observed.player.sessionId !==
        checkpointNextObserved.player.sessionId
    );
    settledCheckpoint = {
      success: Boolean(nextReached && sourceRestored),
      sourceTrackUri: source.sourceUri,
      nextTrackUri: next.sourceUri,
      startInput: checkpointSource.startInput,
      sourceReadyWithoutInput:
        checkpointSource.sourceReadyWithoutInput,
      nextInput:
        checkpointNextPointer.input &&
        checkpointNextPointer.input.input || "",
      resetInput:
        checkpointResetPointer.input &&
        checkpointResetPointer.input.input || "",
      nextInputStartedMonotonicMs: checkpointNextStartedAt,
      nextInputCompletedMonotonicMs:
        checkpointNextInputCompletedAt,
      resetInputStartedMonotonicMs: checkpointResetStartedAt,
      resetInputCompletedMonotonicMs:
        checkpointResetInputCompletedAt,
      nextLatencyMs:
        checkpointNextReadyAt - checkpointNextStartedAt,
      resetLatencyMs:
        checkpointResetReadyAt - checkpointResetStartedAt,
      playbackIdRotated: Boolean(
        checkpointSource.observed &&
        checkpointNextObserved &&
        checkpointSource.observed.player.playbackId &&
        checkpointNextObserved.player.playbackId &&
        checkpointSource.observed.player.playbackId !==
          checkpointNextObserved.player.playbackId
      ),
      sessionPreserved,
      sessionRotated,
      sessionTransition: sessionPreserved
        ? "preserved"
        : sessionRotated
          ? "rotated"
          : "unobserved",
      exactLocalFilesContext: Boolean(
        checkpointNextObserved &&
        checkpointNextObserved.player.contextUri ===
          "spotify:internal:local-files"
      ),
      ownerSessionSettledAfterNext:
        macPlaybackSessionSettled(checkpointNextObserved),
      ownerSessionSettledAfterReset:
        macPlaybackSessionSettled(checkpointResetObserved),
      activePlayingRowsAfterReset: Number(
        checkpointResetObserved &&
        checkpointResetObserved.activePlayingRows || 0
      ),
      failureReason: nextReached && sourceRestored
        ? ""
        : playbackFailureReason(
            sourceRestored
              ? checkpointNextObserved
              : checkpointResetObserved,
            nextReached
              ? "source-reset-not-settled"
              : "settled-next-checkpoint-not-observed"
          )
    };
  }

  if (settledCheckpoint.success) {
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      const prepared = await prepareSource();
      if (!prepared.success) {
        records.push({
          cycle: cycle + 1,
          success: false,
          sourceTrackUri: source.sourceUri,
          nextTrackUri: next.sourceUri,
          targetTrackUri: target.sourceUri,
          startInput: prepared.startInput,
          sourceReadyWithoutInput:
            prepared.sourceReadyWithoutInput,
          nextInput: "",
          targetInput: "",
          intermediateTrackRequired: false,
          nextInputPrecededTargetInput: false,
          finalTargetExact: false,
          ownerSessionSettledAfterTarget: false,
          exactLocalFilesContext: false,
          activePlayingRows: 0,
          failureReason: prepared.failureReason
        });
        break;
      }

      const nextInputStartedAt = performance.now();
      const nextPointer = await realClick(
        context.session,
        nextPointerOptions
      );
      const nextInputCompletedAt = performance.now();
      if (immediateTargetDelayMs > 0) {
        await delay(immediateTargetDelayMs);
      }
      const targetInputStartedAt = performance.now();
      const targetPointer =
        await realDoubleClickPreparedTrackAtIndex(
          context.session,
          targetIndex,
          step
        );
      const targetInputCompletedAt = performance.now();
      const targetObserved = await waitForMacPlayback(
        context.session,
        (sample) => sample.player.uri === target.localUri &&
          sample.player.playing === true &&
          sample.localFiles.activeSourceTrackUri ===
            target.sourceUri &&
          sample.activePlayingRows === 1 &&
          macPlaybackSessionSettled(sample),
        { timeoutMs: 3_000, intervalMs: 20 }
      );
      const finishedAt = performance.now();
      const finalTargetExact = Boolean(
        targetObserved &&
        targetObserved.player.uri === target.localUri &&
        targetObserved.player.playing === true &&
        targetObserved.localFiles.activeSourceTrackUri ===
          target.sourceUri
      );
      records.push({
        cycle: cycle + 1,
        success: Boolean(
          finalTargetExact &&
          targetObserved.activePlayingRows === 1 &&
          macPlaybackSessionSettled(targetObserved)
        ),
        nextInputDurationMs:
          nextInputCompletedAt - nextInputStartedAt,
        targetDispatchStartDelayMs:
          targetInputStartedAt - nextInputCompletedAt,
        targetDispatchDelayMs:
          targetInputCompletedAt - nextInputCompletedAt,
        targetLatencyMs: finishedAt - targetInputStartedAt,
        sourceTrackUri: source.sourceUri,
        nextTrackUri: next.sourceUri,
        targetTrackUri: target.sourceUri,
        startInput: prepared.startInput,
        sourceReadyWithoutInput:
          prepared.sourceReadyWithoutInput,
        nextInput:
          nextPointer.input && nextPointer.input.input,
        targetInput:
          targetPointer.input && targetPointer.input.input,
        nextInputStartedMonotonicMs: nextInputStartedAt,
        nextInputCompletedMonotonicMs:
          nextInputCompletedAt,
        targetInputStartedMonotonicMs:
          targetInputStartedAt,
        targetInputCompletedMonotonicMs:
          targetInputCompletedAt,
        configuredTargetDelayMs: immediateTargetDelayMs,
        intermediateTrackRequired: false,
        nextInputPrecededTargetInput: Boolean(
          nextInputCompletedAt <= targetInputStartedAt &&
          targetInputStartedAt <= targetInputCompletedAt
        ),
        finalTargetExact,
        exactLocalFilesContext: Boolean(
          targetObserved &&
          targetObserved.player.contextUri ===
            "spotify:internal:local-files"
        ),
        ownerSessionSettledAfterTarget:
          macPlaybackSessionSettled(targetObserved),
        activePlayingRows: Number(
          targetObserved && targetObserved.activePlayingRows || 0
        ),
        failureReason: playbackFailureReason(
          targetObserved,
          macPlaybackSessionSettled(targetObserved)
            ? ""
            : "local-owner-session-not-settled"
        )
      });
    }
  }

  context.interactionTrace = {
    schemaVersion: 1,
    kind: "post-next-row-selection",
    profile: String(step.interactionProfile || ""),
    cycles,
    immediateTargetDelayMs,
    settledCheckpoint,
    records,
    successCount: records.filter((record) => record.success).length,
    nextLatencyMs: [settledCheckpoint.nextLatencyMs]
      .filter(Number.isFinite),
    targetLatencyMs: records.map((record) =>
      record.targetLatencyMs
    ).filter(Number.isFinite)
  };
  return {
    success: Boolean(
      settledCheckpoint.success &&
      records.length === cycles &&
      records.every((record) => record.success)
    ),
    action: "nextThenActivatePreparedNativeLocalRowWithRealPointer",
    trace: context.interactionTrace
  };
}

export async function runSkipLatencyProfile(context, step) {
  const plan = await readPreparedPlan(context.session);
  const tracks = plan && Array.isArray(plan.tracks) ? plan.tracks : [];
  const plannedSourceIndex = Number(
    plan && plan.selectedTrackIndex || 0
  );
  const sourceIndex = Object.prototype.hasOwnProperty.call(
    step,
    "sourceTrackIndex"
  )
    ? Number(step.sourceTrackIndex)
    : plannedSourceIndex < tracks.length - 1
      ? plannedSourceIndex
      : 0;
  const nextIndex = sourceIndex + 1;
  const source = tracks[sourceIndex];
  const next = tracks[nextIndex];
  if (!source || !next) {
    return {
      success: false,
      action: "runNativeLocalSkipLatencyWithRealPointer",
      reason: "two-prepared-tracks-required"
    };
  }
  const cycles = Math.max(1, Number(step.cycles || 1));
  let sourceObserved = await readMacPlaybackRuntime(context.session);
  if (
    sourceObserved.player.uri === source.localUri &&
    sourceObserved.player.playing === true
  ) {
    sourceObserved = await waitForMacPlayback(
      context.session,
      (sample) => sample.player.uri === source.localUri &&
        sample.player.playing === true &&
        sample.localFiles.activeSourceTrackUri === source.sourceUri &&
        macPlaybackSessionSettled(sample),
      { timeoutMs: 3_000, intervalMs: 20 }
    );
  }
  if (
    sourceObserved.player.uri !== source.localUri ||
    sourceObserved.player.playing !== true ||
    !macPlaybackSessionSettled(sourceObserved)
  ) {
    await realDoubleClickPreparedTrackAtIndex(
      context.session,
      sourceIndex,
      step
    );
    sourceObserved = await waitForMacPlayback(
      context.session,
      (sample) => sample.player.uri === source.localUri &&
        sample.player.playing === true &&
        sample.localFiles.activeSourceTrackUri === source.sourceUri &&
        macPlaybackSessionSettled(sample),
      { timeoutMs: 3_000, intervalMs: 20 }
    );
  }
  if (
    sourceObserved.player.uri !== source.localUri ||
    sourceObserved.player.playing !== true ||
    !macPlaybackSessionSettled(sourceObserved)
  ) {
    return {
      success: false,
      action: "runNativeLocalSkipLatencyWithRealPointer",
      reason: String(
        sourceObserved && sourceObserved.ownership &&
        sourceObserved.ownership.failureReason ||
        sourceObserved && sourceObserved.localFiles &&
        (
          sourceObserved.localFiles.lastActivationFailureReason ||
          sourceObserved.localFiles.lastFailureReason
        ) ||
        "skip-latency-source-not-settled"
      )
    };
  }
  const before = sourceObserved;
  const records = [];
  await startMacInteractionLagProbe(context.session);
  let lag = null;
  try {
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      for (const control of ["next", "previous"]) {
        const expected = control === "next" ? next : source;
        const startedAt = Date.now();
        const pointer = await realClick(context.session, {
          selector: control === "next"
            ? "[data-testid='control-button-skip-forward']," +
              "[data-testid='control-button-next']," +
              "button[aria-label='Next']"
            : "[data-testid='control-button-skip-back']," +
              "[data-testid='control-button-previous']," +
              "button[aria-label='Previous']",
          strictTarget: step.strictTarget !== false
        });
        const deadline = startedAt + 2_500;
        const playerObserved = await waitForMacPlayback(
          context.session,
          (sample) => sample.player.uri === expected.localUri &&
            sample.player.playing === true &&
            sample.localFiles.activeSourceTrackUri ===
              expected.sourceUri &&
            macPlaybackSessionSettled(sample),
          { timeoutMs: 2_500, intervalMs: 20 }
        );
        const playerReady = Boolean(
          playerObserved &&
          playerObserved.player.uri === expected.localUri &&
          playerObserved.player.playing === true &&
          playerObserved.localFiles.activeSourceTrackUri ===
            expected.sourceUri &&
          macPlaybackSessionSettled(playerObserved)
        );
        const playerReadyAt = Date.now();
        const observed = playerReady
          ? await waitForMacPlayback(
              context.session,
              (sample) => sample.player.uri === expected.localUri &&
                sample.player.playing === true &&
                sample.localFiles.activeSourceTrackUri ===
                  expected.sourceUri &&
                sample.activePlayingRows === 1 &&
                macPlaybackSessionSettled(sample),
              {
                timeoutMs: Math.max(1, deadline - Date.now()),
                intervalMs: 20
              }
            )
          : playerObserved;
        const finishedAt = Date.now();
        const presentationReady = Boolean(
          playerReady &&
          observed &&
          observed.activePlayingRows === 1 &&
          observed.player.uri === expected.localUri &&
          observed.localFiles.activeSourceTrackUri ===
            expected.sourceUri &&
          macPlaybackSessionSettled(observed)
        );
        records.push({
          cycle: cycle + 1,
          control,
          success: presentationReady,
          latencyMs: finishedAt - startedAt,
          playerReady,
          playerLatencyMs: playerReadyAt - startedAt,
          presentationReady,
          presentationLatencyMs: playerReady
            ? finishedAt - playerReadyAt
            : null,
          expectedSourceTrackUri: expected.sourceUri,
          input: pointer.input && pointer.input.input,
          observedPlayerUri: String(
            observed && observed.player && observed.player.uri || ""
          ),
          observedSourceTrackUri: String(
            observed && observed.localFiles &&
            observed.localFiles.activeSourceTrackUri || ""
          ),
          observedPlayerPlaying: Boolean(
            observed && observed.player && observed.player.playing
          ),
          activePlayingRows: Number(
            observed && observed.activePlayingRows || 0
          ),
          activeEqualizers: Number(
            observed && observed.activeEqualizers || 0
          ),
          activeSelectedRows: Number(
            observed && observed.activeSelectedRows || 0
          ),
          playerPresentationSequence: Number(
            observed && observed.localFiles &&
            observed.localFiles.playerPresentationSequence || 0
          ),
          playerPresentationRetryCount: Number(
            observed && observed.localFiles &&
            observed.localFiles.playerPresentationRetryCount || 0
          ),
          completedRenderCount: Number(
            observed && observed.localFiles &&
            observed.localFiles.performance &&
            observed.localFiles.performance.completedRenderCount || 0
          ),
          failureReason: String(
            observed && observed.localFiles &&
            (
              observed.localFiles.lastActivationFailureReason ||
              observed.localFiles.lastFailureReason
            ) ||
            observed && observed.ownership &&
            observed.ownership.failureReason ||
            (
              !macPlaybackSessionSettled(observed)
                ? "local-owner-session-not-settled"
                : ""
            )
          )
        });
      }
    }
  }
  finally {
    lag = await stopMacInteractionLagProbe(context.session);
  }
  const after = await readMacPlaybackRuntime(context.session);
  const latencies = records.map((record) => record.latencyMs);
  const connectBefore = before && before.connect || {};
  const connectAfter = after && after.connect || {};
  const performanceBefore = before && before.localFiles &&
    before.localFiles.performance || {};
  const performanceAfter = after && after.localFiles &&
    after.localFiles.performance || {};
  context.interactionTrace = {
    schemaVersion: 1,
    kind: "skip-latency",
    profile: String(step.timingProfile || ""),
    cycles,
    records,
    summary: {
      sampleCount: records.length,
      p50Ms: percentile(latencies, 0.5),
      p95Ms: percentile(latencies, 0.95),
      maxMs: latencies.length ? Math.max(...latencies) : null,
      staleSessionRejectionDelta:
        Number(connectAfter.staleSessionRejectionCount || 0) -
        Number(connectBefore.staleSessionRejectionCount || 0),
      ignoredRemoteEventDelta:
        Number(connectAfter.ignoredRemoteEventCount || 0) -
        Number(connectBefore.ignoredRemoteEventCount || 0),
      playbackIdRebindDelta:
        Number(connectAfter.playbackIdRebindCount || 0) -
        Number(connectBefore.playbackIdRebindCount || 0),
      completedRenderDelta:
        Number(performanceAfter.completedRenderCount || 0) -
        Number(performanceBefore.completedRenderCount || 0),
      maxRenderDurationMs: Number(
        performanceAfter.maxRenderDurationMs || 0
      ),
      eventLoopSampleCount: Number(lag && lag.sampleCount || 0),
      maxEventLoopLagMs: Number(
        lag && lag.maxEventLoopLagMs || 0
      ),
      longTaskCount: Number(lag && lag.longTaskCount || 0),
      maxLongTaskDurationMs: Number(
        lag && lag.maxLongTaskDurationMs || 0
      ),
      totalLongTaskDurationMs: Number(
        lag && lag.totalLongTaskDurationMs || 0
      )
    }
  };
  return {
    success: records.every((record) => record.success),
    action: "runNativeLocalSkipLatencyWithRealPointer",
    trace: context.interactionTrace
  };
}

async function readNativeToggleState(session, kind) {
  const selector = nativeBottomControlSelector(kind);
  return session.evaluate(`(() => {
    const kind = ${JSON.stringify(String(kind || ""))};
    const selector = ${JSON.stringify(selector)};
    const nodes = Array.from(document.querySelectorAll(selector)).filter((node) => {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width >= 2 && rect.height >= 2 &&
        style.display !== "none" && style.visibility !== "hidden";
    });
    const node = nodes.length === 1 ? nodes[0] : null;
    const label = String(node && (
      node.getAttribute("aria-label") ||
      node.getAttribute("title")
    ) || "").toLowerCase();
    const checked = String(node && (
      node.getAttribute("aria-checked") ||
      node.getAttribute("aria-pressed")
    ) || "").toLowerCase();
    const parseRepeatState = ${parseSpotifyRepeatState.toString()};
    let state = "unknown";
    if (kind === "repeat") {
      state = parseRepeatState(checked, label);
    }
    else {
      if (checked === "true" || /disable shuffle|shuffle on/.test(label)) state = "on";
      else if (checked === "false" || /enable shuffle|shuffle off/.test(label)) state = "off";
    }
    return {
      found: Boolean(node),
      count: nodes.length,
      state,
      label,
      checked
    };
  })()`, { timeoutMs: 5_000 });
}

const SPOTIFY_NATIVE_BOTTOM_ROOT_SELECTORS = [
  "[data-testid='now-playing-bar']",
  ".Root__now-playing-bar",
  "footer"
];

function nativeBottomControlSelector(control) {
  const children = {
    playPause: [
      "[data-testid='control-button-playpause']",
      "[data-testid='play-pause-button']"
    ],
    next: [
      "[data-testid='control-button-skip-forward']",
      "[data-testid='control-button-next']",
      "button[aria-label='Next']"
    ],
    previous: [
      "[data-testid='control-button-skip-back']",
      "[data-testid='control-button-previous']",
      "button[aria-label='Previous']"
    ],
    shuffle: [
      "[data-testid='control-button-shuffle']",
      "button[aria-label*='shuffle' i]"
    ],
    repeat: [
      "[data-testid='control-button-repeat']",
      "button[aria-label*='repeat' i]"
    ]
  };
  const selected = children[String(control || "")] || [];
  return SPOTIFY_NATIVE_BOTTOM_ROOT_SELECTORS.flatMap((root) =>
    selected.map((child) => `${root} ${child}`)
  ).join(",");
}

const SPOTIFY_NATIVE_NPV_CONTROL_SELECTOR =
  "[data-testid='control-button-npv']," +
  "button[aria-label='Now playing view' i]";

const SPOTIFY_NATIVE_NPV_ROOT_SELECTOR =
  "[data-testid='now-playing-view']," +
  "[data-testid='right-sidebar']," +
  ".Root__right-sidebar";

const SPOTIFY_NATIVE_NPV_TITLE_SELECTOR =
  "[data-testid='now-playing-view'] " +
    ".main-watchFeed-contentWrapper > h1," +
  "[data-testid='right-sidebar'] " +
    ".main-watchFeed-contentWrapper > h1," +
  ".Root__right-sidebar " +
    ".main-watchFeed-contentWrapper > h1";

async function readSpotifyNativeNowPlayingView(session) {
  return session.evaluate(`(() => {
    const rootSelector =
      ${JSON.stringify(SPOTIFY_NATIVE_NPV_ROOT_SELECTOR)};
    const titleSelector =
      ${JSON.stringify(SPOTIFY_NATIVE_NPV_TITLE_SELECTOR)};
    const replacementSelector =
      "[data-studify-owned-offline-surface]," +
      "[data-studify-owned-replacement-surface]";
    const visible = (node) => {
      if (!node || typeof node.getBoundingClientRect !== "function") {
        return false;
      }
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width >= 2 && rect.height >= 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < innerWidth && rect.top < innerHeight &&
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        style.opacity !== "0";
    };
    const titles = Array.from(
      document.querySelectorAll(titleSelector)
    ).filter(visible).map((node) => {
      const root = node.closest(rootSelector);
      const replacement = node.closest(replacementSelector);
      const rect = node.getBoundingClientRect();
      return {
        tagName: String(node.tagName || "").toLowerCase(),
        text: String(node.textContent || "")
          .replace(/\\s+/g, " ")
          .trim(),
        spotifyOwned: Boolean(root && !replacement),
        rootTestId: String(
          root && root.getAttribute("data-testid") || ""
        ),
        replacementAncestor: Boolean(replacement),
        rect: {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        }
      };
    });
    return {
      open: titles.some((title) =>
        title.tagName === "h1" &&
        title.spotifyOwned === true
      ),
      titleSelector,
      visibleTitleCount: titles.length,
      titles
    };
  })()`, { timeoutMs: 5_000 });
}

async function ensureSpotifyNativeNowPlayingViewOpen(context, step) {
  const before = await readSpotifyNativeNowPlayingView(
    context.session
  );
  if (before.open === true) {
    const result = {
      success: true,
      action: "realEnsureSpotifyNativeNowPlayingViewOpen",
      changed: false,
      input: null,
      before,
      after: before
    };
    context.lastNativeNpvOpenAction = result;
    return result;
  }

  const pointer = await realClick(context.session, {
    selector: SPOTIFY_NATIVE_NPV_CONTROL_SELECTOR,
    strictTarget: true
  });
  const timeoutMs = Math.max(1, Number(step.timeoutMs || 5_000));
  const intervalMs = Math.max(0, Number(step.intervalMs || 50));
  const deadline = Date.now() + timeoutMs;
  let after = null;
  do {
    after = await readSpotifyNativeNowPlayingView(context.session);
    if (after.open === true) break;
    if (Date.now() < deadline && intervalMs > 0) {
      await delay(intervalMs);
    }
  } while (Date.now() < deadline);

  const result = {
    success: Boolean(after && after.open === true),
    action: "realEnsureSpotifyNativeNowPlayingViewOpen",
    changed: true,
    reason: after && after.open === true
      ? ""
      : "spotify-native-now-playing-view-did-not-open",
    input: pointer.input && pointer.input.input,
    pointer,
    before,
    after
  };
  context.lastNativeNpvOpenAction = result;
  return result;
}

async function clickNativeBottomControl(context, step) {
  const control = String(step.control || "");
  const selector = nativeBottomControlSelector(control);
  if (!selector) {
    return {
      success: false,
      action: "realClickSpotifyNativeBottomControl",
      reason: `unsupported-native-bottom-control:${control}`
    };
  }
  const minimumPreviousInputGapMs = Math.max(
    0,
    Number(step.minimumPreviousInputGapMs || 0)
  );
  const previousInputAt = Number(
    context.lastNativeControlAction &&
    (
      context.lastNativeControlAction.dispatchedAt ||
      context.lastNativeControlAction.startedAt
    ) || 0
  );
  const inputGapWaitMs = previousInputAt
    ? Math.max(
        0,
        minimumPreviousInputGapMs - (Date.now() - previousInputAt)
      )
    : 0;
  if (inputGapWaitMs > 0) await delay(inputGapWaitMs);
  const targetState = String(step.targetState || "");
  const stateKind = control === "shuffle" || control === "repeat"
    ? control
    : "";
  const runtimeBefore = await readMacPlaybackRuntime(context.session);
  const before = stateKind
    ? await readNativeToggleState(context.session, stateKind)
    : runtimeBefore;
  if (stateKind && targetState && before.state === targetState) {
    return {
      success: true,
      action: "realClickSpotifyNativeBottomControl",
      control,
      targetState,
      changed: false,
      before,
      after: before
    };
  }
  const startedAt = Date.now();
  const pointer = await realClick(context.session, {
    selector,
    strictTarget: step.strictTarget !== false
  });
  const after = stateKind
    ? await (async () => {
        const deadline = Date.now() + Number(step.timeoutMs || 2_500);
        let observed;
        do {
          observed = await readNativeToggleState(
            context.session,
            stateKind
          );
          if (!targetState || observed.state === targetState) break;
          if (Date.now() < deadline) await delay(25);
        } while (Date.now() < deadline);
        return observed;
      })()
    : await readMacPlaybackRuntime(context.session);
  context.lastNativeControlAction = {
    control,
    targetState,
    startedAt,
    dispatchedAt: Date.now(),
    before,
    runtimeBefore,
    after,
    pointerInput: pointer.input && pointer.input.input
  };
  return {
    success: !targetState || after && after.state === targetState,
    action: "realClickSpotifyNativeBottomControl",
    control,
    targetState,
    minimumPreviousInputGapMs,
    inputGapWaitMs,
    pointer,
    before,
    after
  };
}

async function clickNativeRepeatToState(context, step) {
  const targetState = String(step.targetState || "");
  const maximumClicks = Math.max(1, Number(step.maximumClicks || 3));
  const transitions = [];
  const startedAt = Date.now();
  const runtimeBefore = await readMacPlaybackRuntime(context.session);
  let current = await readNativeToggleState(context.session, "repeat");
  const before = current;
  for (let index = 0;
    index < maximumClicks && current.state !== targetState;
    index += 1) {
    const pointer = await realClick(context.session, {
      selector: nativeBottomControlSelector("repeat"),
      strictTarget: step.strictTarget !== false
    });
    const beforeState = current.state;
    const deadline = Date.now() + Number(step.transitionTimeoutMs || 2_000);
    do {
      current = await readNativeToggleState(context.session, "repeat");
      if (current.state !== beforeState) break;
      if (Date.now() < deadline) await delay(25);
    } while (Date.now() < deadline);
    transitions.push({
      from: beforeState,
      to: current.state,
      input: pointer.input && pointer.input.input
    });
  }
  context.repeatTransitions = (
    context.repeatTransitions || []
  ).concat(transitions);
  context.lastNativeRepeatAction = {
    control: "repeat",
    targetState,
    startedAt,
    dispatchedAt: Date.now(),
    before,
    runtimeBefore,
    after: current,
    transitions,
    pointerInput: String(
      transitions.at(-1) && transitions.at(-1).input || ""
    )
  };
  return {
    success: current.state === targetState,
    action: "realClickSpotifyNativeRepeatControl",
    targetState,
    before,
    transitions,
    state: current
  };
}

export async function captureNativePlayingPresentation(session, options = {}) {
  const trackIndex = Number(options.trackIndex || 0);
  return session.evaluate(`(() => {
    const plan = window.__studifyNativeLocalFilesAcceptancePlan || {};
    const track = Array.isArray(plan.tracks)
      ? plan.tracks[${JSON.stringify(trackIndex)}]
      : null;
    const sourceUri = String(track && track.sourceUri || "");
    const routeId = sourceUri.split(":").pop();
    const title = String(track && track.title || "");
    const normalize = (value) => String(value || "")
      .replace(/\\s+/g, " ")
      .trim()
      .toLowerCase();
    const mainRoot = document.querySelector(
      "[data-testid='main-view-container']," +
      ".Root__main-view,main,[role='main']"
    );
    const tracklist = mainRoot && mainRoot.querySelector(
      ".main-trackList-trackList," +
      "[data-testid='playlist-tracklist']," +
      "[role='grid'][aria-label]"
    );
    const rowRoot = tracklist || mainRoot;
    const candidates = rowRoot
      ? Array.from(rowRoot.querySelectorAll(
          "[data-testid='tracklist-row']," +
          "[role='row'][aria-rowindex]"
        ))
      : [];
    const resolveRow = () => {
      const sourceAttribute = candidates.find((candidate) =>
        candidate.getAttribute(
          "data-studify-native-local-source-uri"
        ) === sourceUri
      );
      if (sourceAttribute) {
        return {
          row: sourceAttribute,
          resolution: "source-attribute"
        };
      }
      const sourceHref = candidates.find((candidate) =>
        routeId &&
        Array.from(candidate.querySelectorAll("[href]")).some((link) =>
          String(link.getAttribute("href") || "").includes(routeId)
        )
      );
      if (sourceHref) {
        return { row: sourceHref, resolution: "source-href" };
      }
      const exactTitle = normalize(title);
      const titleText = exactTitle && candidates.find((candidate) =>
        Array.from(candidate.querySelectorAll(
          "[data-encore-id='text'],a,span"
        )).some((node) =>
          normalize(node.textContent) === exactTitle
        )
      );
      if (titleText) {
        return { row: titleText, resolution: "title-text" };
      }
      const selectedEqualizer = candidates.find((candidate) =>
        candidate.getAttribute("aria-selected") === "true" &&
        candidate.querySelector(
          "img[src*='equaliser-animated-green.gif']"
        )
      );
      if (selectedEqualizer) {
        return {
          row: selectedEqualizer,
          resolution: "selected-equalizer"
        };
      }
      const selected = candidates.find((candidate) =>
        candidate.getAttribute("aria-selected") === "true"
      );
      return selected
        ? { row: selected, resolution: "selected-main-row" }
        : { row: null, resolution: "" };
    };
    const resolved = resolveRow();
    const row = resolved.row;
    const equalizers = row
      ? Array.from(row.querySelectorAll(
          "img[src*='equaliser-animated-green.gif']"
        ))
      : [];
    const pauseControls = row
      ? Array.from(row.querySelectorAll(
          "button[aria-label*='pause' i]"
        ))
      : [];
    const visible = (node) => {
      if (!node) return false;
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width >= 2 && rect.height >= 2 &&
        style.display !== "none" && style.visibility !== "hidden" &&
        style.opacity !== "0";
    };
    return {
      capturedAt: new Date().toISOString(),
      mode: window.__studifyModeStore &&
        window.__studifyModeStore.get(),
      route: String(
        window.Spicetify &&
        window.Spicetify.Platform &&
        window.Spicetify.Platform.History &&
        window.Spicetify.Platform.History.location &&
        window.Spicetify.Platform.History.location.pathname ||
        location.pathname ||
        ""
      ),
      sourceUri,
      mainRootFound: Boolean(mainRoot),
      tracklistFound: Boolean(tracklist),
      candidateCount: candidates.length,
      rowInMainTracklist: Boolean(
        row &&
        tracklist &&
        typeof tracklist.contains === "function" &&
        tracklist.contains(row)
      ),
      rowResolution: resolved.resolution,
      rowAriaRowIndex: String(
        row && row.getAttribute("aria-rowindex") || ""
      ),
      rowFound: Boolean(row),
      ariaSelected: String(
        row && row.getAttribute("aria-selected") || ""
      ),
      playingAttribute: String(
        row && row.getAttribute(
          "data-studify-native-local-playing"
        ) || ""
      ),
      equalizerCount: equalizers.length,
      visibleEqualizerCount: equalizers.filter(visible).length,
      equalizerSources: equalizers.map((node) =>
        String(node.currentSrc || node.src ||
          node.getAttribute("src") || "")
      ),
      pauseControlCount: pauseControls.length,
      visiblePauseControlCount: pauseControls.filter(visible).length,
      pauseLabels: pauseControls.map((node) =>
        String(node.getAttribute("aria-label") || "")
      ),
      studifyOwnedSurfaceCount: document.querySelectorAll(
        "[data-studify-owned-offline-surface]," +
        "[data-studify-owned-replacement-surface]"
      ).length
    };
  })()`, { timeoutMs: 8_000 });
}

function onlinePlayingPresentationReady(reference) {
  const source = reference || {};
  return source.mode === "online" &&
    source.rowFound === true &&
    source.ariaSelected === "true" &&
    Number(source.equalizerCount || 0) >= 1 &&
    Number(source.visibleEqualizerCount || 0) >= 1 &&
    (source.equalizerSources || []).some((uri) =>
      /equaliser-animated-green\.gif(?:$|[?#])/i.test(String(uri || ""))
    ) &&
    Number(source.studifyOwnedSurfaceCount || 0) === 0;
}

function onlinePlayingPresentationSignature(reference) {
  const source = reference || {};
  return JSON.stringify({
    mode: String(source.mode || ""),
    sourceUri: String(source.sourceUri || ""),
    ariaSelected: String(source.ariaSelected || ""),
    equalizerCount: Number(source.equalizerCount || 0),
    visibleEqualizerCount: Number(source.visibleEqualizerCount || 0),
    equalizerSources: (source.equalizerSources || [])
      .map((uri) => String(uri || "").split(/[?#]/)[0])
      .sort()
  });
}

async function captureStableOnlinePlayingPresentation(
  session,
  options = {}
) {
  const configuredStableSamples = Number(options.requiredStableSamples);
  const requiredStableSamples = Number.isFinite(configuredStableSamples)
    ? Math.max(1, Math.min(20, configuredStableSamples))
    : 1;
  const configuredInterval = Number(options.sampleIntervalMs);
  const sampleIntervalMs = Number.isFinite(configuredInterval)
    ? Math.max(0, Math.min(5_000, configuredInterval))
    : 150;
  const configuredTimeout = Number(options.timeoutMs);
  const timeoutMs = Number.isFinite(configuredTimeout)
    ? Math.max(1, Math.min(30_000, configuredTimeout))
    : Math.max(
        5_000,
        requiredStableSamples * sampleIntervalMs + 2_000
      );
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const deadline = started + timeoutMs;
  const samples = [];
  let stableSampleCount = 0;
  let stableSignature = "";
  let stableReference = null;

  do {
    const reference = await captureNativePlayingPresentation(
      session,
      { trackIndex: Number(options.trackIndex || 0) }
    );
    const ready = onlinePlayingPresentationReady(reference);
    const signature = ready
      ? onlinePlayingPresentationSignature(reference)
      : "";
    if (ready) {
      stableSampleCount = signature === stableSignature
        ? stableSampleCount + 1
        : 1;
      stableSignature = signature;
    }
    else {
      stableSampleCount = 0;
      stableSignature = "";
    }
    samples.push({
      ...reference,
      ready,
      consecutiveStableSamples: stableSampleCount,
      stableSignature: signature
    });
    if (ready && stableSampleCount >= requiredStableSamples) {
      stableReference = reference;
      break;
    }
    if (Date.now() >= deadline) break;
    if (sampleIntervalMs > 0) await delay(sampleIntervalMs);
  } while (Date.now() <= deadline);

  const completedAt = new Date().toISOString();
  const reference = {
    ...(stableReference || samples.at(-1) || {}),
    samples,
    sampling: {
      startedAt,
      completedAt,
      elapsedMs: Math.max(0, Date.now() - started),
      timeoutMs,
      sampleIntervalMs,
      sampleCount: samples.length,
      requiredStableSamples,
      stableSampleCount,
      stable: Boolean(stableReference)
    }
  };
  return {
    success: Boolean(stableReference),
    reference
  };
}

async function captureNativeDiagnostics(context, step) {
  const runtime = await readMacPlaybackRuntime(context.session);
  const inferredTrackIndex = Math.max(
    0,
    Number(
      runtime.localFiles &&
      runtime.localFiles.selectedQueuePosition || 1
    ) - 1
  );
  const presentation = await captureNativePlayingPresentation(
    context.session,
    {
      trackIndex: Object.prototype.hasOwnProperty.call(
        step,
        "trackIndex"
      )
        ? Number(step.trackIndex)
        : inferredTrackIndex
    }
  );
  const report = {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    flowId: context.flow && context.flow.id || "",
    reportKind: String(step.reportKind || ""),
    mode: String(
      runtime.localFiles && runtime.localFiles.mode ||
      context.baseline && context.baseline.studifyMode ||
      ""
    ),
    route: runtime.route,
    player: {
      uri: runtime.player.uri,
      title: runtime.player.title,
      contextUri: runtime.player.contextUri,
      contextUrl: runtime.player.contextUrl,
      contextMetadata: runtime.player.contextMetadata,
      playing: runtime.player.playing,
      progressMs: runtime.player.progressMs
    },
    localFiles: {
      status: runtime.localFiles.status,
      activePlaylistUri: runtime.localFiles.activePlaylistUri,
      activeSourceTrackUri:
        runtime.localFiles.activeSourceTrackUri,
      activeLocalUri: runtime.localFiles.activeLocalUri,
      queueSourceUris: runtime.localFiles.queueSourceUris,
      activeQueueFingerprint:
        runtime.localFiles.activeQueueFingerprint,
      playRequestCount: runtime.localFiles.playRequestCount,
      playerLogicalOriginPropagationCount: Number(
        runtime.localFiles
          .playerLogicalOriginPropagationCount || 0
      ),
      playerLogicalOriginFailureCount: Number(
        runtime.localFiles.playerLogicalOriginFailureCount || 0
      ),
      lastFailureReason: runtime.localFiles.lastFailureReason,
      lastActivationFailureReason:
        runtime.localFiles.lastActivationFailureReason
    },
    connect: {
      activeOwner: runtime.connect.activeOwner,
      settledOwner: runtime.connect.settledOwner,
      transferCount: runtime.connect.transferCount,
      transportCount: runtime.connect.transportCount,
      staleSessionRejectionCount:
        runtime.connect.staleSessionRejectionCount,
      playbackIdRebindCount:
        runtime.connect.playbackIdRebindCount,
      sourcePlaylistUri: String(
        runtime.connect.localOwnerToken &&
        runtime.connect.localOwnerToken.sourcePlaylistUri || ""
      ),
      sourceTrackUri: String(
        runtime.connect.localOwnerToken &&
        runtime.connect.localOwnerToken.sourceTrackUri || ""
      ),
      expectedLocalUri: String(
        runtime.connect.localOwnerToken &&
        runtime.connect.localOwnerToken.expectedLocalUri || ""
      ),
      queueFingerprint: String(
        runtime.connect.localOwnerToken &&
        runtime.connect.localOwnerToken.queueFingerprint || ""
      ),
      macLogicalOriginValidationCount: Number(
        runtime.connect.macLogicalOriginValidationCount || 0
      ),
      macLogicalOriginAdvanceCount: Number(
        runtime.connect.macLogicalOriginAdvanceCount || 0
      ),
      macLogicalOriginRejectedCount: Number(
        runtime.connect.macLogicalOriginRejectedCount || 0
      ),
      failureReason: runtime.connect.failureReason
    },
    presentation,
    interactionTrace: context.interactionTrace || null,
    repeatTransitions: context.repeatTransitions || [],
    naturalEndBaselines: context.naturalEndBaselines || {},
    originContext: context.lastOriginContext || null
  };
  const file = String(
    step.file || "native-local-files-diagnostics.json"
  );
  const output = context.artifacts.writeJson(file, report);
  context.nativeLocalFilesDiagnostic = report;
  return {
    success: true,
    action: "captureNativeLocalFilesDiagnostics",
    file: output,
    report
  };
}

export function createActionRegistry(context) {
  const semantic = async (step) => {
    const result = await invokeSemanticAction(
      context.session,
      step.action,
      payloadForStep(step)
    );
    return {
      success: Boolean(result && result.success),
      result: summarizeSemanticAction(result),
      failureStatus: step.failureStatus || "infrastructure-blocked"
    };
  };

  const registry = new Map([
    ["openHome", semantic],
    ["openPlaylist", semantic],
    ["markNativeLocalFilesPlaybackBaseline", semantic],
    ["prepareMacNativeLocalPlaybackPlan", async (step) => {
      const result = await prepareMacNativeLocalPlaybackPlan(
        context.session,
        step.minimumDownloads,
        step.playlistUri ||
          context.activeProfilePlaylist &&
          context.activeProfilePlaylist.uri
      );
      return {
        success: Boolean(result && result.success),
        result: summarizeSemanticAction(result),
        failureStatus: step.failureStatus || "feature-failed"
      };
    }],
    ["captureSpotifyHomeViewport", semantic],
    ["markConnectivityRoute", semantic],
    ["settleMacConnectOwnerOnline", async (step) => {
      const before = await readMacPlaybackRuntime(context.session);
      await context.session.evaluate(`(async () => {
        const adapter = window.__studifyNativeConnectOwnership;
        if (!adapter || typeof adapter.refresh !== "function") {
          return false;
        }
        await Promise.resolve(adapter.refresh());
        return true;
      })()`, { timeoutMs: 8_000 });
      const requiredOwner = String(step.requiredOwner || "");
      const timeoutMs = Number(step.timeoutMs || 5_000);
      const deadline = Date.now() + timeoutMs;
      let current = null;
      do {
        current = await readMacPlaybackRuntime(context.session);
        const ready = current.connect.status === "ready" &&
          (!requiredOwner ||
            current.connect.activeOwner === requiredOwner) &&
          current.connect.settledOwner ===
            current.connect.activeOwner;
        if (ready) break;
        if (Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      } while (Date.now() < deadline);
      const transferDelta =
        Number(current && current.connect &&
          current.connect.transferCount || 0) -
        Number(before.connect && before.connect.transferCount || 0);
      const transferRequestDelta =
        Number(current && current.connect &&
          current.connect.transferRequestCount || 0) -
        Number(before.connect &&
          before.connect.transferRequestCount || 0);
      const success = Boolean(
        current &&
        current.connect.status === "ready" &&
        (!requiredOwner ||
          current.connect.activeOwner === requiredOwner) &&
        current.connect.settledOwner ===
          current.connect.activeOwner &&
        transferDelta === 0 &&
        transferRequestDelta === 0
      );
      return {
        success,
        result: {
          action: "settleMacConnectOwnerOnline",
          status: String(
            current && current.connect &&
            current.connect.status || ""
          ),
          activeOwner: String(
            current && current.connect &&
            current.connect.activeOwner || ""
          ),
          settledOwner: String(
            current && current.connect &&
            current.connect.settledOwner || ""
          ),
          requiredOwner,
          transferDelta,
          transferRequestDelta
        },
        failureStatus: "infrastructure-blocked"
      };
    }],
    ["captureConnectivityReport", async (step) => {
      const raw = await invokeSemanticAction(
        context.session,
        "captureConnectivityReport",
        payloadForStep(step)
      );
      const report = sanitizeConnectivityReport(raw && raw.report);
      context.connectivityReports.push(report);
      return {
        success: Boolean(raw && raw.success),
        result: {
          ...summarizeSemanticAction(raw),
          report
        },
        failureStatus: "feature-failed"
      };
    }],
    ["captureBaseline", async () => {
      context.baseline = await snapshotSemanticState(context.session);
      return {
        success: true,
        result: { action: "captureBaseline", state: context.baseline }
      };
    }],
    ["capturePlaybackBaseline", async () => {
      context.playbackBaseline = await snapshotSemanticState(context.session);
      return {
        success: true,
        result: {
          action: "capturePlaybackBaseline",
          state: context.playbackBaseline
        }
      };
    }],
    ["captureSnapshot", async (step) => {
      const state = await snapshotSemanticState(context.session);
      context.snapshots.push({
        label: String(step.label || step.name || "snapshot"),
        capturedAt: new Date().toISOString(),
        state
      });
      return {
        success: true,
        result: { action: "captureSnapshot", state }
      };
    }],
    ["capturePlaylistPresentationDiagnostics", async (step) => {
      const diagnostic = await capturePlaylistPresentationDiagnostics(
        context.session
      );
      const analysis = {
        drift: evaluatePlaylistPresentationDriftDiagnosis(diagnostic, step),
        restored: evaluatePlaylistPresentationRestored(diagnostic, step)
      };
      const name = String(
        step.file || "playlist-presentation-diagnostics.json"
      );
      const output = context.artifacts.writeJson(name, diagnostic);
      context.playlistPresentationDiagnostic = diagnostic;
      return {
        success: Boolean(
          diagnostic &&
          diagnostic.studifyStylePresent === true &&
          !diagnostic.error
        ),
        evidence: name,
        result: {
          action: "capturePlaylistPresentationDiagnostics",
          file: output,
          analysis
        },
        failureStatus: "infrastructure-blocked"
      };
    }],
    ["realClick", async (step) => ({
      success: true,
      result: await realClick(context.session, step)
    })],
    ["realClickUntilRoute", async (step) => {
      const result = await realClickUntilRoute(context.session, step);
      return {
        success: Boolean(result && result.success),
        result,
        failureStatus: step.failureStatus || "feature-failed"
      };
    }],
    ["realScrollSpotifyMainViewToTop", async (step) => {
      const result = await realScrollToTop(context.session, {
        selector:
          ".main-view-container__scroll-node," +
          "[data-testid='main-view-container']," +
          ".Root__main-view",
        maximumWheels: step.maximumWheels,
        wheelDeltaY: step.wheelDeltaY,
        intervalMs: step.intervalMs
      });
      return {
        success: Boolean(result && result.success),
        result: {
          ...result,
          action: "realScrollSpotifyMainViewToTop"
        },
        failureStatus: step.failureStatus || "feature-failed"
      };
    }],
    ["realDoubleClick", async (step) => ({
      success: true,
      result: await realDoubleClick(context.session, step)
    })],
    ["realDoubleClickOnlineReferenceTrack", async (step) => {
      const prepared = await context.session.evaluate(`(() => {
        const plan = window.__studifyNativeLocalFilesAcceptancePlan || {};
        const tracks = Array.isArray(plan.tracks) ? plan.tracks : [];
        const player = window.Spicetify && window.Spicetify.Player;
        const currentPlayerUri = String(
          player && player.data && player.data.item &&
          player.data.item.uri || ""
        );
        const choose = ${selectOnlineReferenceTrackIndex.toString()};
        const trackIndex = choose(tracks, currentPlayerUri);
        const track = tracks[trackIndex];
        if (!track) return null;
        plan.onlineReferenceTrackIndex = trackIndex;
        return {
          trackIndex,
          currentPlayerUri,
          sourceUri: String(track.sourceUri || ""),
          title: String(track.title || "")
        };
      })()`, { timeoutMs: 5_000 });
      if (!prepared || !prepared.title) {
        return {
          success: false,
          result: {
            action: "realDoubleClickOnlineReferenceTrack",
            reason: "online-reference-track-unavailable"
          },
          failureStatus: step.failureStatus || "feature-failed"
        };
      }
      const pointer = await realDoubleClick(context.session, {
        selector:
          "[data-testid='tracklist-row']," +
          "[role='row'][aria-rowindex]",
        text: prepared.title,
        pointerSelector: step.pointerSelector ||
          ".main-trackList-rowSectionIndex",
        strictTarget: step.strictTarget !== false
      });
      context.onlinePlayingReferenceTrackIndex =
        Number(prepared.trackIndex || 0);
      return {
        success: true,
        result: {
          action: "realDoubleClickOnlineReferenceTrack",
          ...prepared,
          pointer
        }
      };
    }],
    ["realPressSpotifyKey", async (step) => ({
      success: true,
      result: {
        action: "realPressSpotifyKey",
        input: await dispatchNativeKeyPress(
          context.session,
          String(step.key || "")
        ),
        pointer: await dispatchCoordinateHover(
          context.session,
          { x: 4, y: 4 }
        )
      }
    })],
    ["realDoubleClickPreparedNativeLocalTrack", async (step) => {
      const startedAt = Date.now();
      const before = await readMacPlaybackRuntime(context.session);
      const result = await realDoubleClickPreparedNativeLocalTrack(
        context.session,
        step
      );
      const playbackOutcome = await observePreparedPlaybackOutcome(
        context.session,
        result.preparedLocalUri,
        step
      );
      context.lastNativeControlAction = {
        control: "prepared-native-local-row",
        startedAt,
        before,
        after: await readMacPlaybackRuntime(context.session),
        playbackOutcome,
        pointerInput: result.input && result.input.input
      };
      context.lastPreparedNativeLocalTrackIndex =
        Number(result.preparedTrackIndex || 0);
      return {
        success: Boolean(result && result.success),
        result: { ...result, playbackOutcome },
        failureStatus: step.failureStatus || "feature-failed"
      };
    }],
    ["screenshot", async (step) => {
      const name = `${String(step.file || step.label || step.name || "screenshot")
        .replace(/[^A-Za-z0-9_.-]+/g, "-")
        .replace(/\.png$/i, "")}.png`;
      const image = await context.session.captureScreenshot();
      const output = context.artifacts.writeScreenshot(name, image);
      return {
        success: true,
        evidence: name,
        result: { action: "screenshot", file: output }
      };
    }]
  ]);

  registry.set("setStudifyModeWithRealPointer", async (step) => {
    const result = await setStudifyModeWithRealPointer(
      context.session,
      step.mode,
      step
    );
    return {
      success: Boolean(result && result.success),
      result,
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("openProfilePlaylistWithRealPointer", async (step) => {
    const result = await openProfilePlaylistWithRealPointer(
      context,
      step
    );
    return {
      success: Boolean(result && result.success),
      result,
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("captureNativeLibrarySelectionState", async (step) => {
    let raw = await invokeSemanticAction(
      context.session,
      "captureNativeLibrarySelectionState",
      payloadForStep(step)
    );
    const label = String(step.label || "library-selection");
    const allPlaylistIdentities =
      String(step.scope || "") ===
      "all-playlist-identities";
    const catalog = allPlaylistIdentities
      ? await captureCompleteMacNativeLibraryCatalog(
          context.session,
          {
            label: `macos-selection-${label}`,
            timeoutMs: Number(step.timeoutMs || 20_000)
          }
        )
      : null;
    const mountedUris = Array.isArray(
      raw && raw.snapshot && raw.snapshot.visibleUris
    )
      ? raw.snapshot.visibleUris
      : [];
    const completeUris = allPlaylistIdentities &&
      Array.isArray(catalog && catalog.uris)
      ? catalog.uris
      : mountedUris;
    const settlement = step.waitForOfflineSelectionSettlement === true
      ? await captureSettledNativeLibrarySelection(
          context.session,
          payloadForStep(step),
          {
            timeoutMs: Number(
              step.offlineSelectionTimeoutMs || 5_000
            ),
            intervalMs: Number(
              step.offlineSelectionIntervalMs ?? 100
            ),
            stableSamples: Number(
              step.offlineSelectionStableSamples || 2
            )
          }
        )
      : null;
    if (settlement) raw = settlement.raw;
    const finalMountedUris = Array.isArray(
      raw && raw.snapshot && raw.snapshot.visibleUris
    )
      ? raw.snapshot.visibleUris
      : [];
    const snapshot = {
      ...(raw && raw.snapshot || {}),
      scope: allPlaylistIdentities
        ? "all-playlist-identities"
        : "mounted-playlist-identities",
      mountedUris: Array.from(new Set(finalMountedUris)).sort(),
      visibleUris: Array.from(new Set(completeUris)).sort(),
      completeCatalogCount: completeUris.length,
      completeCatalogCaptured:
        !allPlaylistIdentities ||
        Boolean(
          catalog &&
          catalog.success &&
          catalog.complete
        ),
      completeCatalogStatus: allPlaylistIdentities
        ? String(
            catalog && catalog.completeStatus || "incomplete"
          )
        : "mounted-only",
      completeCatalogSource: allPlaylistIdentities
        ? String(catalog && catalog.source || "")
        : "",
      completeCatalogExpectedSetSize:
        allPlaylistIdentities
          ? Number(catalog && catalog.expectedSetSize || 0)
          : 0,
      completeCatalogObservedRowCount:
        allPlaylistIdentities
          ? Number(catalog && catalog.observedRowCount || 0)
          : finalMountedUris.length,
      offlineSelectionSettlementRequired: Boolean(settlement),
      offlineSelectionSettled:
        settlement ? settlement.success === true : null,
      offlineSelectionSettleAttempts:
        settlement ? settlement.attempts : 0,
      offlineSelectionStableSamples:
        settlement ? settlement.stableSamples : 0,
      offlineSelectionSettleElapsedMs:
        settlement ? settlement.elapsedMs : 0,
      offlineSelectionSettlementChecks:
        settlement ? settlement.checks : {}
    };
    await context.session.evaluate(`(() => {
      const snapshots =
        window.__studifyNativeLibrarySelectionSnapshots ||
        (window.__studifyNativeLibrarySelectionSnapshots = {});
      snapshots[${JSON.stringify(label)}] =
        ${JSON.stringify(snapshot)};
      return true;
    })()`, { timeoutMs: 5_000 });
    context.librarySelectionSnapshots =
      context.librarySelectionSnapshots || {};
    context.librarySelectionSnapshots[label] = snapshot;
    return {
      success: Boolean(
        raw && raw.success &&
        (!settlement || settlement.success) &&
        completeUris.length > 0 &&
        (
          !allPlaylistIdentities ||
          catalog &&
          catalog.success &&
          catalog.complete
        )
      ),
      result: {
        action: "captureNativeLibrarySelectionState",
        label,
        scope: snapshot.scope,
        mountedCount: snapshot.mountedUris.length,
        completeCatalogCount:
          snapshot.completeCatalogCount,
        snapshot
      },
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set(
    "exercisePreservedLibraryEntriesWithRealPointer",
    async (step) => {
      const label = String(step.beforeLabel || "before-offline");
      let snapshot = context.librarySelectionSnapshots &&
        context.librarySelectionSnapshots[label];
      if (!snapshot) {
        snapshot = await context.session.evaluate(`(() => {
          const snapshots =
            window.__studifyNativeLibrarySelectionSnapshots || {};
          return snapshots[${JSON.stringify(label)}] || null;
        })()`, { timeoutMs: 5_000 });
      }
      const uris = Array.isArray(snapshot && snapshot.visibleUris)
        ? snapshot.visibleUris
        : [];
      const records = [];
      for (const uri of uris) {
        const expectedRoute = uri === "spotify:collection:tracks"
          ? "/collection/tracks"
          : `/playlist/${String(uri).split(":").pop()}`;
        const reveal = await revealMacNativeLibraryIdentity(
          context.session,
          uri,
          {
            timeoutMs: Number(step.timeoutMs || 8_000)
          }
        );
        if (!reveal || reveal.success !== true) {
          records.push({
            uri,
            expectedRoute,
            success: false,
            attempts: 0,
            input: "",
            reason: String(
              reveal && reveal.reason ||
              "macos-native-library-identity-not-mounted"
            ),
            reveal
          });
          break;
        }
        const selector =
          macNativeLibraryPointerSelector(uri);
        if (!selector) {
          records.push({
            uri,
            expectedRoute,
            success: false,
            attempts: 0,
            input: "",
            reason:
              "macos-native-library-pointer-selector-unavailable",
            reveal
          });
          break;
        }
        const pointer = await realClickUntilRoute(context.session, {
          selector,
          expectedRoute,
          strictTarget: step.strictTarget !== false,
          maxAttempts: 2,
          timeoutMs: Number(step.timeoutMs || 8_000),
          settleTimeoutMs: 1_500,
          intervalMs: 100
        });
        records.push({
          uri,
          expectedRoute,
          success: pointer.success === true,
          attempts: pointer.attempts,
          input: pointer.input && pointer.input.input,
          reason: pointer.reason || "",
          reveal
        });
        if (!pointer.success) break;
      }
      context.librarySelectionExercise = {
        capturedAt: new Date().toISOString(),
        beforeLabel: label,
        expectedCount: uris.length,
        selectedCount: records.filter((entry) => entry.success).length,
        records
      };
      return {
        success: uris.length > 0 &&
          records.length === uris.length &&
          records.every((entry) => entry.success),
        result: {
          action: "exercisePreservedLibraryEntriesWithRealPointer",
          exercise: context.librarySelectionExercise
        },
        failureStatus: step.failureStatus || "feature-failed"
      };
    }
  );

  registry.set("captureNativeLibrarySelectionReport", async (step) => {
    const report = {
      schemaVersion: 1,
      flowId: context.flow && context.flow.id || "",
      capturedAt: new Date().toISOString(),
      snapshots: context.librarySelectionSnapshots || {},
      exercise: context.librarySelectionExercise || null,
      profileAliases: context.profileAliases || null
    };
    const file = String(step.file || "native-library-selection-report.json");
    const output = context.artifacts.writeJson(file, report);
    return {
      success: true,
      evidence: file,
      result: {
        action: "captureNativeLibrarySelectionReport",
        file: output,
        report
      }
    };
  });

  registry.set("activatePreparedNativeLocalRowWithRealPointer", async (step) => {
    const startedAt = Date.now();
    const before = await readMacPlaybackRuntime(context.session);
    const result = await realDoubleClickPreparedNativeLocalTrack(
      context.session,
      step
    );
    const playbackOutcome = await observePreparedPlaybackOutcome(
      context.session,
      result.preparedLocalUri,
      step
    );
    context.lastNativeControlAction = {
      control: "prepared-native-local-row",
      startedAt,
      before,
      after: await readMacPlaybackRuntime(context.session),
      playbackOutcome,
      pointerInput: result.input && result.input.input
    };
    return {
      success: Boolean(result && result.success),
      result: {
        ...result,
        action: "activatePreparedNativeLocalRowWithRealPointer",
        playbackOutcome
      },
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("markNativeLocalProgressBaseline", async (step) => {
    const semanticResult = await invokeSemanticAction(
      context.session,
      "markNativeLocalProgressBaseline",
      payloadForStep(step)
    );
    const baseline = semanticResult && semanticResult.baseline || {};
    context.progressBaseline = baseline;
    return {
      success: Boolean(
        semanticResult &&
        semanticResult.success === true &&
        baseline.localUri
      ),
      result: {
        action: "markNativeLocalProgressBaseline",
        label: String(baseline.label || step.label || ""),
        sourceUri: String(baseline.sourceUri || ""),
        uri: String(baseline.localUri || ""),
        progressMs: Number(baseline.progressMs || 0),
        playRequestCount: Number(
          baseline.playRequestCount || 0
        ),
        capturedAt: String(baseline.capturedAt || "")
      },
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("markNativeLocalInteractionTraceBaseline", async (step) => {
    context.interactionTraceBaseline = await readMacPlaybackRuntime(
      context.session
    );
    return {
      success: true,
      result: {
        action: "markNativeLocalInteractionTraceBaseline",
        label: String(step.label || ""),
        capturedAt: context.interactionTraceBaseline.capturedAt
      }
    };
  });

  registry.set(
    "nextThenActivatePreparedNativeLocalRowWithRealPointer",
    async (step) => {
      const result = await runPostNextRowSelection(context, step);
      return {
        success: Boolean(result && result.success),
        result,
        failureStatus: step.failureStatus || "feature-failed"
      };
    }
  );

  registry.set(
    "runNativeLocalSkipLatencyWithRealPointer",
    async (step) => {
      const result = await runSkipLatencyProfile(context, step);
      return {
        success: Boolean(result && result.success),
        result,
        failureStatus: step.failureStatus || "feature-failed"
      };
    }
  );

  registry.set("captureNativeLocalFilesReport", async (step) => {
    const result = await captureNativeDiagnostics(context, step);
    return {
      success: result.success,
      evidence: String(step.file || "native-local-files-report.json"),
      result: {
        ...result,
        action: "captureNativeLocalFilesReport"
      }
    };
  });

  registry.set("markNativeLocalInteractionBaseline", async (step) => {
    context.nativeInteractionBaseline = {
      label: String(step.label || step.name || ""),
      startedAt: Date.now(),
      runtime: await readMacPlaybackRuntime(context.session)
    };
    return {
      success: true,
      result: {
        action: "markNativeLocalInteractionBaseline",
        label: context.nativeInteractionBaseline.label,
        startedAt: context.nativeInteractionBaseline.startedAt
      }
    };
  });

  registry.set(
    "realClickSpotifyNativePlaylistHeaderControl",
    async (step) => {
      const startedAt = Date.now();
      const before = await readMacPlaybackRuntime(context.session);
      const pointer = await realClick(context.session, {
        selector:
          ".main-playButton-PlayButton > " +
          "button[data-encore-id='buttonPrimary']" +
          "[data-is-icon-only='true']",
        strictTarget: step.strictTarget !== false
      });
      context.lastNativeControlAction = {
        control: "playlist-header-playPause",
        startedAt,
        before,
        pointerInput: pointer.input && pointer.input.input
      };
      return {
        success: true,
        result: {
          action: "realClickSpotifyNativePlaylistHeaderControl",
          control: String(step.control || "playPause"),
          pointer
        }
      };
    }
  );

  registry.set(
    "realEnsureSpotifyNativeNowPlayingViewOpen",
    async (step) => {
      const result = await ensureSpotifyNativeNowPlayingViewOpen(
        context,
        step
      );
      return {
        success: Boolean(result && result.success),
        result,
        failureStatus: "infrastructure-blocked"
      };
    }
  );

  registry.set("realClickSpotifyNativeBottomControl", async (step) => {
    const result = await clickNativeBottomControl(context, step);
    return {
      success: Boolean(result && result.success),
      result,
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("realClickSpotifyNativeRepeatControl", async (step) => {
    const result = await clickNativeRepeatToState(context, step);
    return {
      success: Boolean(result && result.success),
      result,
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("restoreRepeatOwnerRepeatState", async (step) => {
    const label = String(
      step.baselineLabel || "repeat-owner-precondition"
    );
    const baseline = context.repeatOwnerSnapshots &&
      context.repeatOwnerSnapshots[label];
    const targetState = String(
      baseline && baseline.repeat &&
      baseline.repeat.playerApi &&
      baseline.repeat.playerApi.state || ""
    );
    if (!baseline || !targetState) {
      return {
        success: false,
        result: {
          action: "restoreRepeatOwnerRepeatState",
          baselineLabel: label,
          reason: "repeat-owner-baseline-state-unavailable"
        },
        failureStatus: "infrastructure-blocked"
      };
    }
    const result = await clickNativeRepeatToState(context, {
      ...step,
      targetState,
      maximumClicks: Number(step.maximumClicks || 3)
    });
    context.repeatOwnerRestorationActions =
      context.repeatOwnerRestorationActions || {};
    context.repeatOwnerRestorationActions[label] = result;
    return {
      success: Boolean(result && result.success),
      result: {
        ...result,
        action: "restoreRepeatOwnerRepeatState",
        baselineLabel: label,
        restoredState: targetState
      },
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("captureRepeatOwnerDiagnostic", async (step) => {
    const label = String(step.label || "repeat-owner-current");
    const snapshot = await captureRepeatOwnerSnapshot(context.session);
    context.repeatOwnerSnapshots =
      context.repeatOwnerSnapshots || {};
    context.repeatOwnerSnapshots[label] = snapshot;
    const observationLabel = String(step.observationLabel || "");
    const observation = observationLabel &&
      context.repeatOwnerNaturalEndObservations &&
      context.repeatOwnerNaturalEndObservations[observationLabel] ||
      null;
    const report = {
      schemaVersion: 1,
      flowId: String(context.flow && context.flow.id || ""),
      diagnostic: "repeat-owner-current-state",
      readOnly: step.readOnly !== false,
      label,
      snapshot,
      observation
    };
    const file = String(
      step.file || "repeat-owner-diagnostic.json"
    );
    const output = context.artifacts.writeJson(file, report);
    return {
      success: true,
      evidence: file,
      result: {
        action: "captureRepeatOwnerDiagnostic",
        file: output,
        label,
        mode: snapshot.mode,
        activeOwner: snapshot.connect.activeOwner,
        settledOwner: snapshot.connect.settledOwner,
        deviceName: snapshot.connect.activeDevice.name,
        domRepeatState: snapshot.repeat.dom.state,
        playerApiRepeatState:
          snapshot.repeat.playerApi.state,
        observationIncluded: Boolean(observation)
      }
    };
  });

  registry.set("markRepeatOwnerNaturalEndBaseline", async (step) => {
    const label = String(step.label || "repeat-owner-natural-end");
    const snapshot = await captureRepeatOwnerSnapshot(context.session);
    context.repeatOwnerNaturalEndBaselines =
      context.repeatOwnerNaturalEndBaselines || {};
    context.repeatOwnerNaturalEndBaselines[label] = snapshot;
    return {
      success: Boolean(
        snapshot.player.uri &&
        snapshot.player.playing === true &&
        snapshot.connect.activeOwner &&
        snapshot.connect.activeOwner ===
          snapshot.connect.settledOwner &&
        snapshot.connect.activeDevice.isActive === true
      ),
      result: {
        action: "markRepeatOwnerNaturalEndBaseline",
        label,
        mode: snapshot.mode,
        activeOwner: snapshot.connect.activeOwner,
        deviceName: snapshot.connect.activeDevice.name,
        repeatState: snapshot.repeat.playerApi.state,
        playerUri: snapshot.player.uri,
        contextUri: snapshot.player.contextUri,
        progressMs: snapshot.player.progressMs,
        durationMs: snapshot.player.durationMs
      },
      failureStatus: "infrastructure-blocked"
    };
  });

  registry.set("realDragSpotifyOwnerProgress", async (step) => {
    const label = String(
      step.baselineLabel || "repeat-owner-natural-end"
    );
    const baseline = context.repeatOwnerNaturalEndBaselines &&
      context.repeatOwnerNaturalEndBaselines[label];
    if (!baseline) {
      return {
        success: false,
        result: {
          action: "realDragSpotifyOwnerProgress",
          reason: "repeat-owner-natural-end-baseline-missing",
          baselineLabel: label
        },
        failureStatus: "infrastructure-blocked"
      };
    }
    const targetRatio = Number(step.targetRatio || 0.985);
    const pointer = await realDrag(context.session, {
      selector:
        "[data-testid='playback-progressbar']," +
        "[data-testid='progress-bar']," +
        "[role='slider'][aria-label*='seek' i]," +
        "[role='slider'][aria-label*='progress' i]",
      startFraction: Number(
        baseline.player.progressRatio || 0.25
      ),
      endFraction: targetRatio,
      allowHorizontalEdge: step.allowHorizontalEdge === true,
      strictTarget: step.strictTarget !== false,
      steps: Number(step.steps || 12)
    });
    const observeMs = Math.max(
      1,
      Number(step.observeMs || step.timeoutMs || 15_000)
    );
    const intervalMs = Math.max(
      50,
      Number(step.intervalMs || 100)
    );
    const deadline = Date.now() + observeMs;
    const samples = [];
    let after = await captureRepeatOwnerSnapshot(context.session);
    samples.push(after);
    const evaluateRepeatCompletion =
      step.allowHorizontalEdge === true
        ? evaluateRepeatOwnerExactEndpoint
        : evaluateRepeatOwnerNaturalEnd;
    const verdictOptions = {
      expectedOwner: step.expectedOwner,
      expectedRepeatState: step.expectedRepeatState,
      maximumRestartProgressMs:
        step.maximumRestartProgressMs,
      minimumNearEndRatio: step.minimumNearEndRatio,
      pointer,
      samples
    };
    let verdict = evaluateRepeatCompletion(
      baseline,
      after,
      verdictOptions
    );
    while (
      Date.now() < deadline &&
      (
        step.allowHorizontalEdge === true
          ? verdict.checks.expectedEndpointBehavior !== true
          : verdict.checks.naturalTransitionObserved !== true
      ) &&
      verdict.checks.expectedOwnerAfter === true &&
      verdict.checks.noTransfer === true
    ) {
      await delay(intervalMs);
      after = await captureRepeatOwnerSnapshot(context.session);
      samples.push(after);
      verdict = evaluateRepeatCompletion(
        baseline,
        after,
        {
          ...verdictOptions,
          samples
        }
      );
    }
    context.repeatOwnerNaturalEndObservations =
      context.repeatOwnerNaturalEndObservations || {};
    context.repeatOwnerNaturalEndObservations[label] = {
      schemaVersion: 1,
      baselineLabel: label,
      targetRatio,
      pointer,
      pointerFractions: pointer.fractions,
      pointerInput: String(
        pointer.input && pointer.input.input || ""
      ),
      baseline,
      after,
      samples,
      verdict
    };
    return {
      success: true,
      result: {
        action: "realDragSpotifyOwnerProgress",
        baselineLabel: label,
        targetRatio,
        pointerFractions: pointer.fractions,
        pointerInput: String(
          pointer.input && pointer.input.input || ""
        ),
        sampleCount: samples.length,
        naturalTransitionObserved:
          verdict.checks.naturalTransitionObserved === true,
        exactEndpointBehaviorObserved:
          verdict.checks.expectedEndpointBehavior === true,
        activeOwner: after.connect.activeOwner,
        deviceName: after.connect.activeDevice.name,
        beforeProgressMs: baseline.player.progressMs,
        afterProgressMs: after.player.progressMs,
        beforeUri: baseline.player.uri,
        afterUri: after.player.uri
      },
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("realAdvanceSpotifyNativeQueueToEnd", async (step) => {
    const plan = await readPreparedPlan(context.session);
    const tracks = plan && Array.isArray(plan.tracks) ? plan.tracks : [];
    const target = tracks.at(-1);
    const records = [];
    let current = await readMacPlaybackRuntime(context.session);
    const runtimeBefore = current;
    const minimumInputGapMs = Math.max(
      0,
      Number(step.minimumInputGapMs || 0)
    );
    let lastInputAt = 0;
    let failureReason = "";
    for (let index = 0;
      target && current.player.uri !== target.localUri &&
      index < Number(step.maximumClicks || 8);
      index += 1) {
      const beforeIndex = tracks.findIndex((track) =>
        track.localUri === current.player.uri
      );
      const expected = beforeIndex >= 0
        ? tracks[beforeIndex + 1]
        : null;
      if (!expected) {
        failureReason = "prepared-queue-current-item-unavailable";
        break;
      }
      const inputGapWaitMs = lastInputAt
        ? Math.max(
            0,
            minimumInputGapMs - (Date.now() - lastInputAt)
          )
        : 0;
      if (inputGapWaitMs > 0) await delay(inputGapWaitMs);
      const pointer = await realClick(context.session, {
        selector: nativeBottomControlSelector("next"),
        strictTarget: step.strictTarget !== false
      });
      lastInputAt = Date.now();
      current = await waitForMacPlayback(
        context.session,
        (sample) => sample.player.uri === expected.localUri &&
          sample.player.playing === true &&
          sample.localFiles.activeSourceTrackUri ===
            expected.sourceUri &&
          sample.activePlayingRows === 1 &&
          macPlaybackSessionSettled(sample),
        {
          timeoutMs: Number(step.transitionTimeoutMs || 3_500),
          intervalMs: 20
        }
      );
      const settled = Boolean(
        current.player.uri === expected.localUri &&
        current.player.playing === true &&
        current.localFiles.activeSourceTrackUri ===
          expected.sourceUri &&
        current.activePlayingRows === 1 &&
        macPlaybackSessionSettled(current)
      );
      records.push({
        click: index + 1,
        uri: current && current.player.uri || "",
        expectedUri: expected.localUri,
        expectedSourceTrackUri: expected.sourceUri,
        settled,
        minimumInputGapMs,
        inputGapWaitMs,
        input: pointer.input && pointer.input.input
      });
      if (!settled) {
        failureReason = String(
          current && current.ownership &&
          current.ownership.failureReason ||
          current && current.localFiles &&
          (
            current.localFiles.lastActivationFailureReason ||
            current.localFiles.lastFailureReason
          ) ||
          "prepared-queue-transition-not-settled"
        );
        break;
      }
    }
    context.queueEndAdvance = {
      records,
      targetLocalUri: target && target.localUri,
      runtimeBefore,
      runtimeAfter: current
    };
    return {
      success: Boolean(
        target &&
        current.player.uri === target.localUri &&
        current.player.playing === true &&
        macPlaybackSessionSettled(current) &&
        records.every((record) => record.settled === true)
      ),
      result: {
        action: "realAdvanceSpotifyNativeQueueToEnd",
        records,
        targetSourceTrackUri: target && target.sourceUri || "",
        reason: failureReason
      },
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("markSpotifyNativeNaturalEndBaseline", async (step) => {
    const label = String(step.label || "natural-end");
    const runtime = await readMacPlaybackRuntime(context.session);
    const repeat = await readNativeToggleState(context.session, "repeat");
    const plan = await readPreparedPlan(context.session);
    const tracks = plan && Array.isArray(plan.tracks)
      ? plan.tracks
      : [];
    const currentIndex = tracks.findIndex((track) =>
      track.localUri === runtime.player.uri &&
      track.sourceUri === runtime.localFiles.activeSourceTrackUri
    );
    const expectedCurrent = String(step.expectedCurrent || "");
    const currentMatches = expectedCurrent === "last-prepared-track"
      ? currentIndex === tracks.length - 1
      : expectedCurrent === "current-prepared-track"
        ? currentIndex >= 0
        : true;
    const ownerSessionSettled = macPlaybackSessionSettled(runtime);
    context.naturalEndBaselines = context.naturalEndBaselines || {};
    context.naturalEndBaselines[label] = {
      capturedAt: new Date().toISOString(),
      player: runtime.player,
      repeat,
      playRequestCount: Number(
        runtime.localFiles.playRequestCount || 0
      ),
      connectPlaybackIdRebindCount: Number(
        runtime.connect &&
        runtime.connect.playbackIdRebindCount || 0
      ),
      staleSessionRejectionCount: Number(
        runtime.connect &&
        runtime.connect.staleSessionRejectionCount || 0
      ),
      activeSourceTrackUri:
        runtime.localFiles.activeSourceTrackUri
    };
    return {
      success: Boolean(
        currentMatches &&
        runtime.player.playing === true &&
        ownerSessionSettled
      ),
      result: {
        action: "markSpotifyNativeNaturalEndBaseline",
        label,
        uri: runtime.player.uri,
        progressMs: runtime.player.progressMs,
        repeatState: repeat.state,
        currentIndex,
        expectedCurrent,
        currentMatches,
        ownerSessionSettled
      },
      failureStatus: "infrastructure-blocked"
    };
  });

  registry.set("realDragSpotifyNativeProgress", async (step) => {
    const before = await readMacPlaybackRuntime(context.session);
    const plan = await readPreparedPlan(context.session);
    const tracks = plan && Array.isArray(plan.tracks)
      ? plan.tracks
      : [];
    const current = tracks.find((track) =>
      track.localUri === before.player.uri
    );
    const targetRatio = Number(step.targetRatio || 0.985);
    const expectedProgressMs = Number(
      current && current.durationMs || 0
    ) * Math.max(0, Math.min(1, targetRatio - 0.025));
    const slider = await context.session.evaluate(`(() => {
      const node = document.querySelector(
        "[data-testid='playback-progressbar']," +
        "[data-testid='progress-bar']," +
        "[role='slider'][aria-label*='seek' i]," +
        "[role='slider'][aria-label*='progress' i]"
      );
      if (!node) return null;
      const minimum = Number(node.getAttribute("aria-valuemin") || 0);
      const maximum = Number(node.getAttribute("aria-valuemax") || 100);
      const current = Number(node.getAttribute("aria-valuenow") || minimum);
      return {
        fraction: maximum > minimum
          ? (current - minimum) / (maximum - minimum)
          : 0
      };
    })()`, { timeoutMs: 5_000 });
    const pointer = await realDrag(context.session, {
      selector:
        "[data-testid='playback-progressbar']," +
        "[data-testid='progress-bar']," +
        "[role='slider'][aria-label*='seek' i]," +
        "[role='slider'][aria-label*='progress' i]",
      startFraction: Number(slider && slider.fraction || 0.25),
      endFraction: targetRatio,
      allowHorizontalEdge: step.allowHorizontalEdge === true,
      strictTarget: step.strictTarget !== false,
      steps: Number(step.steps || 12)
    });
    const observed = await waitForMacPlayback(
      context.session,
      (sample) => evaluateMacProgressDragOutcome(
        before,
        sample,
        pointer,
        {
          expectedProgressMs,
          maximumRestartProgressMs:
            Number(step.maximumRestartProgressMs || 5_000)
        }
      ).success,
      {
        timeoutMs: Number(step.commitTimeoutMs || 2_000),
        intervalMs: 20
      }
    );
    const outcome = evaluateMacProgressDragOutcome(
      before,
      observed,
      pointer,
      {
        expectedProgressMs,
        maximumRestartProgressMs:
          Number(step.maximumRestartProgressMs || 5_000)
      }
    );
    context.lastNativeProgressDrag = {
      before,
      observed,
      pointer,
      outcome
    };
    return {
      success: outcome.success,
      result: {
        action: "realDragSpotifyNativeProgress",
        targetRatio,
        pointerFractions: pointer.fractions,
        expectedProgressMs,
        observedProgressMs: Number(
          observed && observed.player &&
          observed.player.progressMs || 0
        ),
        ...outcome,
        pointer
      },
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set(
    "captureOnlineNativePlayingPresentationReference",
    async (step) => {
      const captured = await captureStableOnlinePlayingPresentation(
        context.session,
        {
          trackIndex: Object.prototype.hasOwnProperty.call(
            step,
            "trackIndex"
          )
            ? Number(step.trackIndex)
            : Number(
                context.onlinePlayingReferenceTrackIndex || 0
              ),
          requiredStableSamples: step.requiredStableSamples,
          sampleIntervalMs: step.sampleIntervalMs,
          timeoutMs: step.timeoutMs
        }
      );
      const reference = captured.reference;
      context.onlinePlayingPresentationReference = reference;
      const file = String(
        step.file || "online-playing-presentation-reference.json"
      );
      const output = context.artifacts.writeJson(file, reference);
      return {
        success: captured.success,
        evidence: file,
        result: {
          action: "captureOnlineNativePlayingPresentationReference",
          file: output,
          reference
        },
        failureStatus: step.failureStatus || "feature-failed"
      };
    }
  );

  registry.set("realHoverPreparedNativeLocalTrack", async (step) => {
    const plan = await readPreparedPlan(context.session);
    const index = step.followLastPlayback !== false &&
      Number.isInteger(
        context.lastPreparedNativeLocalTrackIndex
      )
      ? context.lastPreparedNativeLocalTrackIndex
      : Number(step.trackIndex || 0);
    const track = plan && Array.isArray(plan.tracks) &&
      plan.tracks[index];
    if (!track) {
      return {
        success: false,
        result: {
          action: "realHoverPreparedNativeLocalTrack",
          reason: "prepared-schema-track-unavailable"
        },
        failureStatus: step.failureStatus || "feature-failed"
      };
    }
    const pointer = await realHover(context.session, {
      selector: planTrackSelector(track.sourceUri),
      pointerSelector: ".main-trackList-rowSectionIndex",
      strictTarget: step.strictTarget !== false
    });
    context.lastHoveredPreparedTrackIndex = index;
    return {
      success: true,
      result: {
        action: "realHoverPreparedNativeLocalTrack",
        requestedTrackIndex:
          Object.prototype.hasOwnProperty.call(step, "trackIndex")
            ? Number(step.trackIndex)
            : null,
        trackIndex: index,
        sourceTrackUri: track.sourceUri,
        pointer
      }
    };
  });

  registry.set("captureNativeLocalFilesDiagnostics", async (step) => {
    const result = await captureNativeDiagnostics(context, step);
    return {
      success: result.success,
      evidence: String(
        step.file || "native-local-files-diagnostics.json"
      ),
      result
    };
  });

  registry.set(
    "startRunnerAuthorizedVirtualConnectSession",
    async (step) => {
      const authorization = {
        authorized: true,
        connectHarness: String(step.connectHarness || "Virtual"),
        connectPolicy: String(step.connectPolicy || "RequireLocal"),
        runnerGenerated: true,
        sessionId: `macos-runner-${randomUUID()}`,
        nonce: randomBytes(24).toString("hex")
      };
      context.connectAuthorization = authorization;
      const configured = await context.session.evaluate(`(() => {
        const authorization = ${JSON.stringify(authorization)};
        const adapter = window.__studifyNativeConnectOwnership;
        if (!adapter ||
            typeof adapter.configureTestSession !== "function" ||
            typeof adapter.startVirtualConnectSession !== "function") {
          return {
            success: false,
            reason: "connect-runner-harness-unavailable"
          };
        }
        window.__studifyConnectRunnerAuthorization =
          Object.assign({}, authorization);
        adapter.configureTestSession(authorization);
        adapter.startVirtualConnectSession({
          remoteName: ${JSON.stringify(
            String(step.remoteName || "Virtual remote Spotify")
          )}
        });
        const state = adapter.getState();
        return {
          success: state.harnessActive === true &&
            state.testAuthorized === true,
          harness: state.harness,
          policy: state.policy,
          activeOwner: state.activeOwner
        };
      })()`, { timeoutMs: 8_000 });
      return {
        success: Boolean(configured && configured.success),
        result: {
          action: "startRunnerAuthorizedVirtualConnectSession",
          harness: configured && configured.harness,
          policy: configured && configured.policy,
          activeOwner: configured && configured.activeOwner
        },
        failureStatus: step.failureStatus || "infrastructure-blocked"
      };
    }
  );

  for (const name of ["setVirtualConnectScenario", "captureConnectState"]) {
    registry.set(name, semantic);
  }

  registry.set(
    "stopRunnerAuthorizedVirtualConnectSession",
    async () => {
      const authorization = context.connectAuthorization;
      if (!authorization) {
        return {
          success: true,
          result: {
            action: "stopRunnerAuthorizedVirtualConnectSession",
            changed: false
          }
        };
      }
      const stopped = await context.session.evaluate(`(() => {
        const adapter = window.__studifyNativeConnectOwnership;
        const authorization = ${JSON.stringify(authorization)};
        if (!adapter) {
          delete window.__studifyConnectRunnerAuthorization;
          return { success: true, changed: false };
        }
        if (typeof adapter.stopVirtualConnectSession === "function") {
          adapter.stopVirtualConnectSession();
        }
        if (typeof adapter.clearTestSession === "function") {
          adapter.clearTestSession(authorization);
        }
        delete window.__studifyConnectRunnerAuthorization;
        const state = typeof adapter.getState === "function"
          ? adapter.getState()
          : {};
        return {
          success: state.harnessActive !== true &&
            state.testAuthorized !== true &&
            state.connectHarness !== "Virtual",
          changed: true,
          harness: state.harness || state.connectHarness || "None",
          harnessActive: state.harnessActive === true
        };
      })()`, { timeoutMs: 8_000 });
      context.connectAuthorization = null;
      return {
        success: Boolean(stopped && stopped.success),
        result: {
          action: "stopRunnerAuthorizedVirtualConnectSession",
          changed: stopped && stopped.changed,
          harness: stopped && stopped.harness,
          harnessActive: stopped && stopped.harnessActive
        },
        failureStatus: "infrastructure-blocked"
      };
    }
  );

  registry.set("captureNativeLibraryCatalog", async (step) => {
    const raw = await captureCompleteMacNativeLibraryCatalog(
      context.session,
      {
        ...payloadForStep(step),
        timeoutMs: Number(step.timeoutMs || 20_000)
      }
    );
    const label = String(step.label || "native-library");
    context.nativeLibraryCatalogs = context.nativeLibraryCatalogs || {};
    context.nativeLibraryCatalogs[label] = {
      uris: raw && raw.uris || [],
      count: Number(raw && raw.count || 0),
      complete: Boolean(raw && raw.complete),
      completeStatus: String(
        raw && raw.completeStatus || "incomplete"
      ),
      source: String(raw && raw.source || ""),
      expectedSetSize: Number(
        raw && raw.expectedSetSize || 0
      ),
      observedRowCount: Number(
        raw && raw.observedRowCount || 0
      )
    };
    return {
      success: Boolean(
        raw &&
        raw.success &&
        raw.complete
      ),
      result: {
        action: "captureNativeLibraryCatalog",
        label,
        count: Number(raw && raw.count || 0),
        complete: Boolean(raw && raw.complete),
        completeStatus: String(
          raw && raw.completeStatus || "incomplete"
        ),
        source: String(raw && raw.source || ""),
        expectedSetSize: Number(
          raw && raw.expectedSetSize || 0
        ),
        observedRowCount: Number(
          raw && raw.observedRowCount || 0
        )
      },
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  registry.set("captureOnlineRecoveryReport", async (step) => {
    const raw = await invokeSemanticAction(
      context.session,
      "captureConnectivityReport",
      payloadForStep(step)
    );
    const connectivity = sanitizeConnectivityReport(raw && raw.report);
    const remoteReachability =
      await probeSpotifyRendererReachability(
        context.session,
        {
          timeoutMs: Number(
            step.remoteProbeTimeoutMs || 5_000
          )
        }
      );
    context.connectivityReports.push(connectivity);
    const state = await snapshotSemanticState(context.session);
    const report = {
      schemaVersion: 1,
      flowId: context.flow && context.flow.id || "",
      capturedAt: new Date().toISOString(),
      connectivity,
      catalogs: context.nativeLibraryCatalogs || {},
      recovery: {
        mode: state.studifyMode,
        navigatorOnline: state.navigatorOnline,
        currentRoute: state.currentRoute,
        activeQueueFingerprint:
          state.studifyLocalFilesActiveQueueFingerprint,
        playerItemUri: state.studifyLocalFilesPlayerItemUri,
        playerIsPlaying: state.studifyLocalFilesPlayerIsPlaying,
        activeOwner: state.studifyConnectActiveOwner,
        remoteReachability
      }
    };
    const file = String(step.file || "online-recovery-report.json");
    const output = context.artifacts.writeJson(file, report);
    context.onlineRecoveryReport = report;
    return {
      success: Boolean(
        raw && raw.success &&
        remoteReachability.attempted === true &&
        remoteReachability.reached === true &&
        remoteReachability.skipped === false
      ),
      evidence: file,
      result: {
        action: "captureOnlineRecoveryReport",
        file: output,
        report
      },
      failureStatus: step.failureStatus || "feature-failed"
    };
  });

  return registry;
}

export async function executeActionStep(registry, step) {
  const key = step.type === "screenshot" ? "screenshot" : String(step.action || step.type || "");
  const handler = registry.get(key);
  if (!handler) {
    return {
      success: false,
      failureStatus: "infrastructure-blocked",
      result: { reason: `Unknown macOS action: ${key}` }
    };
  }
  return handler(step);
}
