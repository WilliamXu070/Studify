import {
  invokeSemanticAssertion,
  projectSemanticState,
  snapshotSemanticState
} from "./semantic-runtime.mjs";
import {
  evaluatePlaylistPresentationDriftDiagnosis,
  evaluatePlaylistPresentationRestored
} from "./presentation-diagnostics.mjs";
import { parseSpotifyRepeatState } from "./repeat-state.mjs";
import {
  captureRepeatOwnerSnapshot,
  evaluateRepeatOwnerExactEndpoint,
  evaluateRepeatOwnerNaturalEnd,
  evaluateRepeatOwnerPrecondition,
  evaluateRepeatOwnerRestoration,
  evaluateRepeatOwnerState
} from "./repeat-owner-diagnostic.mjs";

const SEMANTIC_ASSERTIONS = [
  "spotifyOnlineReady",
  "spotifyHomeCenterMounted",
  "nativeSpotifyConnectivityOffline",
  "nativeSpotifyPlaylistConnectivityOffline",
  "spotifyNativeOfflineHomeViewport",
  "studifyNativeLocalFilesReady",
  "studifyNativeOfflineDownloadedRowsVisible",
  "studifyNativeLocalExactPlayback",
  "studifyNativeLocalHeaderPlaybackPaused",
  "spotifyPlaylistRowsLoaded",
  "spotifyPlaylistTitleMatches",
  "studifyNativeLibrarySelectionPreserved",
  "studifyNativeLibraryEntriesRestored",
  "studifyNativeLocalProgressAdvanced",
  "studifyNativeLocalRouteStable",
  "studifyConnectSingleOnlineOwner",
  "studifyConnectRemoteOwnerPreservedOffline",
  "studifyConnectRemoteOwnerPlaybackBlocked",
  "studifyNativeLibraryPreserved",
  "studifyOfflineToggleDidNotMutatePlayback",
  "noStudifyOwnedOfflineSurface",
  "nativeSpotifyConnectivityOnline",
  "spotifyNativeOfflineHomeCleared"
];

const SEMANTIC_ASSERTION_ALIASES = new Map([
  [
    "macosPreparedNativeLocalHeaderPlaybackResumed",
    "studifyNativeLocalHeaderPlaybackResumed"
  ],
  [
    "macosPreparedNativeLocalExactPaused",
    "studifyNativeLocalExactPaused"
  ],
  [
    "macosPreparedNativeLocalExactResumed",
    "studifyNativeLocalExactResumed"
  ],
  [
    "macosNativeBottomQueueAdvanced",
    "studifyNativeBottomQueueAdvanced"
  ],
  [
    "macosNativeBottomQueueReturned",
    "studifyNativeBottomQueueReturned"
  ],
  [
    "macosNativeShuffleEnabled",
    "studifyNativeShuffleEnabled"
  ],
  [
    "macosNativeShuffleQueueRemainsDownloaded",
    "studifyNativeShuffleEnabled"
  ],
  [
    "macosNativeShuffleDisabled",
    "studifyNativeShuffleDisabled"
  ],
  [
    "macosNativeQueueAtPreparedEnd",
    "studifyNativeQueueAtPreparedEnd"
  ],
  [
    "macosNativeRepeatDisabled",
    "studifyNativeRepeatDisabled"
  ],
  [
    "macosNativeRepeatContextEnabled",
    "studifyNativeRepeatContextEnabled"
  ],
  [
    "macosNativeRepeatOneEnabled",
    "studifyNativeRepeatOneEnabled"
  ]
]);

function payloadForStep(step) {
  return Object.fromEntries(Object.entries(step).filter(([key]) =>
    !["name", "type", "action", "assert", "timeoutMs", "intervalMs", "required"].includes(key)
  ));
}

function compareNeutralState(baseline, state, includeRoute) {
  const fields = [
    "studifyConnectActiveOwner",
    "studifyConnectSettledOwner",
    "studifyConnectTransferCount",
    "studifyConnectTransferRequestCount",
    "studifyLocalFilesPlayRequestCount",
    "studifyLocalFilesPauseRequestCount",
    "studifyLocalFilesResumeRequestCount",
    "studifyLocalFilesActiveQueueFingerprint"
  ];
  if (includeRoute) fields.push("currentRoute");
  return fields.filter((field) => state[field] !== baseline[field]);
}

async function pollCustom(context, step, evaluator) {
  const timeoutMs = Number(step.timeoutMs || 1_000);
  const intervalMs = Number(step.intervalMs || 100);
  const deadline = Date.now() + timeoutMs;
  let result;
  do {
    const state = await snapshotSemanticState(context.session);
    result = evaluator(state);
    result.state = state;
    if (result.pass) return result;
    if (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  } while (Date.now() < deadline);
  return {
    ...result,
    timeout: `Condition timeout after ${timeoutMs}ms`
  };
}

async function pollRepeatOwner(context, step, evaluator) {
  const timeoutMs = Math.max(1, Number(step.timeoutMs || 3_000));
  const intervalMs = Math.max(25, Number(step.intervalMs || 100));
  const deadline = Date.now() + timeoutMs;
  let result = null;
  do {
    const snapshot = await captureRepeatOwnerSnapshot(context.session);
    result = evaluator(snapshot);
    if (result && result.pass === true) return result;
    if (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  } while (Date.now() < deadline);
  return result || {
    pass: false,
    infrastructureFailure: true,
    assertion: String(step.assert || ""),
    expected: "a repeat-owner diagnostic snapshot"
  };
}

export async function observeStableState(sampleState, predicate, options = {}) {
  const durationMs = Math.max(0, Number(options.durationMs || 0));
  const intervalMs = Math.max(1, Number(options.intervalMs || 100));
  const now = typeof options.now === "function" ? options.now : Date.now;
  const wait = typeof options.wait === "function"
    ? options.wait
    : (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const startedAt = now();
  let sampleCount = 0;
  let state = null;

  while (true) {
    state = await sampleState();
    sampleCount += 1;
    const elapsedMs = Math.max(0, now() - startedAt);
    if (!predicate(state)) {
      return {
        pass: false,
        sampleCount,
        elapsedMs,
        requiredDurationMs: durationMs,
        state
      };
    }
    if (elapsedMs >= durationMs) {
      return {
        pass: true,
        sampleCount,
        elapsedMs,
        requiredDurationMs: durationMs,
        state
      };
    }
    await wait(Math.min(intervalMs, durationMs - elapsedMs));
  }
}

export function evaluateDownloadedPlaylistRowsClassified(state, step = {}) {
  const expectedPlaylistUri = String(step.playlistUri || "");
  const expectedTrackCount = Number(step.expectedTrackCount || 0);
  const exactPlayable = Object.prototype.hasOwnProperty.call(
    step,
    "expectedPlayableRows"
  );
  const exactUnavailable = Object.prototype.hasOwnProperty.call(
    step,
    "expectedUnavailableRows"
  );
  const expectedPlayableRows = Number(step.expectedPlayableRows || 0);
  const expectedUnavailableRows = Number(step.expectedUnavailableRows || 0);
  const minimumPlayableRows = Number(
    step.minPlayableRows || expectedPlayableRows || 1
  );
  const minimumUnavailableRows = Number(
    step.minUnavailableRows || expectedUnavailableRows || 0
  );
  const minimumEnhancedRows = Number(
    step.minEnhancedRows ||
    minimumPlayableRows + minimumUnavailableRows
  );
  const playableRows = Number(state.studifyNativeLocalPlayableRowCount || 0);
  const unavailableRows = Number(state.studifyNativeLocalUnavailableRowCount || 0);
  const enhancedRows = Number(state.studifyNativeEnhancedRowCount || 0);
  const visibleRows = Number(state.studifyNativeLocalVisibleRowCount || 0);
  const observedPlaylistUri = String(state.studifyLocalFilesCurrentPlaylistUri || "");
  const observedTrackCount = Number(state.studifyLocalFilesCurrentTrackCount || 0);
  return {
    pass: state.studifyMode === "offline" &&
      state.studifyOfflineSignalActive === true &&
      (!expectedPlaylistUri || observedPlaylistUri === expectedPlaylistUri) &&
      (!expectedTrackCount || observedTrackCount === expectedTrackCount) &&
      (exactPlayable
        ? playableRows === expectedPlayableRows
        : playableRows >= minimumPlayableRows) &&
      (exactUnavailable
        ? unavailableRows === expectedUnavailableRows
        : unavailableRows >= minimumUnavailableRows) &&
      enhancedRows === playableRows + unavailableRows &&
      enhancedRows >= minimumEnhancedRows &&
      visibleRows === enhancedRows,
    assertion: "downloadedPlaylistRowsClassified",
    expected: exactPlayable && exactUnavailable
      ? `${expectedPlayableRows} downloaded and ${expectedUnavailableRows} metadata-only rows are classified on the native Spotify playlist before visual verification`
      : `every mounted native row is classified with at least ${minimumPlayableRows} downloaded and ${minimumUnavailableRows} metadata-only rows before visual verification`,
    observed: {
      playlistUri: observedPlaylistUri,
      trackCount: observedTrackCount,
      playableRows,
      unavailableRows,
      enhancedRows,
      visibleRows,
      fullyVisiblePlayableRows: Number(
        state.studifyNativeLocalFullyVisiblePlayableRowCount || 0
      ),
      adapterFullyVisiblePlayableRows: Number(
        state.studifyNativeLocalAdapterFullyVisiblePlayableRowCount || 0
      )
    }
  };
}

export function evaluateMacDownloadedPlaylistRowsVisible(
  state,
  step = {}
) {
  const playableRows = Number(
    state.studifyNativeLocalPlayableRowCount || 0
  );
  const unavailableRows = Number(
    state.studifyNativeLocalUnavailableRowCount || 0
  );
  const enhancedRows = Number(state.studifyNativeEnhancedRowCount || 0);
  const visibleRows = Number(
    state.studifyNativeLocalVisibleRowCount || 0
  );
  const fullyVisiblePlayableRows = Number(
    state.studifyNativeLocalFullyVisiblePlayableRowCount || 0
  );
  const adapterFullyVisiblePlayableRows = Number(
    state.studifyNativeLocalAdapterFullyVisiblePlayableRowCount || 0
  );
  const dimUnavailableRows = Number(
    state.studifyNativeLocalDimUnavailableRowCount || 0
  );
  const inertUnavailableRows = Number(
    state.studifyNativeLocalInertUnavailableRowCount || 0
  );
  const expectedPlayableRows = Number(
    step.expectedPlayableRows || playableRows
  );
  const expectedUnavailableRows = Number(
    step.expectedUnavailableRows || unavailableRows
  );
  const expectedTotalRows =
    expectedPlayableRows + expectedUnavailableRows;
  const playlistTrackCount = Number(
    state.studifyLocalFilesCurrentTrackCount || 0
  );
  const virtualized = expectedTotalRows > 0 &&
    visibleRows < expectedTotalRows;
  const mountedPartitionMatches = virtualized
    ? playableRows >= Math.min(1, expectedPlayableRows) &&
      unavailableRows >= Math.min(1, expectedUnavailableRows) &&
      playableRows <= expectedPlayableRows &&
      unavailableRows <= expectedUnavailableRows
    : playableRows === expectedPlayableRows &&
      unavailableRows === expectedUnavailableRows;
  const headerControlState = String(
    state.studifyNativeLocalPlaylistHeaderControlState || ""
  );
  return {
    pass: state.studifyMode === "offline" &&
      state.studifyOfflineSignalActive === true &&
      (!expectedTotalRows ||
        playlistTrackCount === expectedTotalRows) &&
      mountedPartitionMatches &&
      enhancedRows === playableRows + unavailableRows &&
      visibleRows === enhancedRows &&
      fullyVisiblePlayableRows === playableRows &&
      adapterFullyVisiblePlayableRows === playableRows &&
      dimUnavailableRows === unavailableRows &&
      inertUnavailableRows === unavailableRows &&
      Number(
        state.studifyNativeLocalPlaylistHeaderControlCount || 0
      ) === 1 &&
      /^(?:play|pause)$/.test(headerControlState) &&
      Number(state.studifyOwnedReplacementSurfaceCount || 0) === 0 &&
      Number(state.studifyOwnedHtmlAudioCount || 0) === 0,
    assertion: "macosDownloadedPlaylistRowsVisible",
    expected: `${expectedPlayableRows} downloaded and ${expectedUnavailableRows} metadata-only rows exist across the playlist; every mounted virtualized row is correctly visible or dim and Spotify owns the native player`,
    observed: {
      playlistTrackCount,
      expectedTotalRows,
      virtualized,
      playableRows,
      unavailableRows,
      enhancedRows,
      visibleRows,
      fullyVisiblePlayableRows,
      adapterFullyVisiblePlayableRows,
      dimUnavailableRows,
      inertUnavailableRows,
      headerControlState
    }
  };
}

function canonicalTrackUri(value) {
  const match = String(value || "").match(
    /(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})/i
  );
  return match ? `spotify:track:${match[1]}` : "";
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function textMatches(left, right) {
  const a = normalizeText(left);
  const b = normalizeText(right);
  return Boolean(
    a && b && (a === b || a.includes(b) || b.includes(a))
  );
}

function normalizedPath(value) {
  let decoded = String(value || "").trim();
  try {
    if (/^file:/i.test(decoded)) {
      decoded = decodeURIComponent(
        decoded.replace(/^file:\/\/\/?/i, "")
      );
    }
    else decoded = decodeURIComponent(decoded);
  }
  catch {}
  return decoded
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "")
    .toLowerCase();
}

function normalizedArtwork(value) {
  let text = String(value || "").split(/[?#]/)[0];
  try {
    text = decodeURIComponent(text);
  }
  catch {}
  return text.replace(/\\/g, "/").toLowerCase();
}

export function evaluateMacPreparedNativeLocalExactPlayback(
  bundle,
  step = {}
) {
  const source = bundle && bundle.state || {};
  const plan = bundle && bundle.plan || {};
  const baseline = bundle && bundle.baseline || {};
  const tracks = Array.isArray(plan.tracks) ? plan.tracks : [];
  const selectedTrackIndex = Number(plan.selectedTrackIndex);
  const expected = Number.isInteger(selectedTrackIndex)
    ? tracks[selectedTrackIndex]
    : null;
  const mappings = Array.isArray(
    source.studifyLocalFilesValidatedMappings
  )
    ? source.studifyLocalFilesValidatedMappings
    : [];
  const mapping = expected && mappings.find((candidate) =>
    canonicalTrackUri(candidate && candidate.sourceUri) ===
      canonicalTrackUri(expected.sourceUri)
  );
  const visibleTitle = source.spotifyNativeBottomTitle ||
    source.spotifyNativeNowPlayingText ||
    source.spotifyNativeBottomText;
  const visibleArtist = source.spotifyNativeBottomArtist ||
    source.spotifyNativeBottomText;
  const expectedArtists = expected && Array.isArray(expected.artists)
    ? expected.artists
    : [];
  const playerArtists = Array.isArray(
    source.studifyLocalFilesPlayerItemArtists
  )
    ? source.studifyLocalFilesPlayerItemArtists
    : [];
  const durationMs = Number(
    source.studifyLocalFilesPlayerItemDurationMs ||
    source.studifyLocalFilesActiveDurationMs ||
    mapping && mapping.durationMs ||
    0
  );
  const progressMs = Number(
    source.studifyLocalFilesPlayerProgressMs || 0
  );
  const wantedArtwork = normalizedArtwork(
    expected && expected.artworkIdentity
  );
  const wantedArtworkBasename = wantedArtwork.split("/").pop();
  const artworkCandidates = [
    source.studifyLocalFilesActiveArtworkUrl,
    source.studifyLocalFilesActiveArtworkIdentity
  ].map(normalizedArtwork);
  const queueExpected = tracks.map((track) =>
    canonicalTrackUri(track && track.sourceUri)
  );
  const queueActual = (
    Array.isArray(source.studifyLocalFilesQueueSourceUris)
      ? source.studifyLocalFilesQueueSourceUris
      : []
  ).map(canonicalTrackUri);
  const expectedSurface = String(step.expectedSurface || "");
  const expectedPlayDelta = Number(
    Object.prototype.hasOwnProperty.call(step, "expectedPlayDelta")
      ? step.expectedPlayDelta
      : 1
  );
  const expectedDedupDelta =
    Object.prototype.hasOwnProperty.call(step, "expectedDedupDelta")
      ? Number(step.expectedDedupDelta)
      : null;
  const checks = {
    offlineFirst:
      source.studifyMode === "offline" &&
      source.navigatorOnline === false &&
      source.studifyOfflineSignalActive === true,
    schemaTrackSelected: Boolean(
      expected &&
      expected.isReal === true &&
      /^spotify:track:[A-Za-z0-9]{22}$/i.test(
        String(expected.sourceUri || "")
      ) &&
      /^spotify:local(?::|$)/.test(String(expected.localUri || ""))
    ),
    playerPlaying: source.studifyLocalFilesPlayerIsPlaying === true,
    localFilesContext:
      source.studifyLocalFilesContextUri ===
        "spotify:internal:local-files",
    playerItemLocal: /^spotify:local(?::|$)/.test(
      String(source.studifyLocalFilesPlayerItemUri || "")
    ),
    sourceIdentity: Boolean(
      expected &&
      source.studifyLocalFilesActiveSourceTrackUri ===
        expected.sourceUri
    ),
    localIdentity: Boolean(
      expected &&
      source.studifyLocalFilesActiveLocalUri === expected.localUri &&
      source.studifyLocalFilesPlayerItemUri === expected.localUri
    ),
    mappedPath: Boolean(
      expected &&
      mapping &&
      normalizedPath(mapping.normalizedPath) ===
        normalizedPath(expected.localPath)
    ),
    itemTitle: Boolean(
      expected &&
      textMatches(
        source.studifyLocalFilesPlayerItemTitle,
        expected.title
      )
    ),
    visibleTitle: Boolean(
      expected && textMatches(visibleTitle, expected.title)
    ),
    artists: Boolean(
      expectedArtists.length &&
      expectedArtists.every((artist) =>
        playerArtists.some((candidate) =>
          textMatches(candidate, artist)
        ) ||
        normalizeText(visibleArtist).includes(normalizeText(artist))
      )
    ),
    album: Boolean(
      expected &&
      (
        !expected.album ||
        textMatches(
          source.studifyLocalFilesPlayerItemAlbum,
          expected.album
        )
      )
    ),
    duration: Boolean(
      expected &&
      Number(expected.durationMs) > 0 &&
      durationMs > 0 &&
      Math.abs(Number(expected.durationMs) - durationMs) <= 2_000
    ),
    canonicalArtwork: Boolean(
      wantedArtwork &&
      artworkCandidates.some((candidate) =>
        candidate && (
          candidate === wantedArtwork ||
          candidate.includes(wantedArtwork) ||
          wantedArtwork.includes(candidate) ||
          wantedArtworkBasename &&
            candidate.includes(wantedArtworkBasename)
        )
      )
    ),
    bottomArtworkLoaded: Boolean(
      source.spotifyNativeBottomArtworkSrc &&
      Number(source.spotifyNativeBottomArtworkNaturalWidth || 0) > 0 &&
      Number(source.spotifyNativeBottomArtworkNaturalHeight || 0) > 0
    ),
    presentationApplied: Boolean(
      !String(
        source.studifyLocalFilesPlayerAvailabilityRestriction || ""
      ).trim() &&
      String(
        source.studifyLocalFilesPresentationAppliedAt || ""
      ).trim()
    ),
    routeStable: Boolean(
      baseline.route &&
      source.currentRoute === baseline.route &&
      source.studifyLocalFilesLastActivationRouteBefore ===
        baseline.route &&
      source.studifyLocalFilesLastActivationRouteAfter ===
        baseline.route
    ),
    playRequestDelta:
      Number(source.studifyLocalFilesPlayRequestCount || 0) -
        Number(baseline.playRequestCount || 0) === expectedPlayDelta,
    duplicateSuppressionDelta:
      expectedDedupDelta === null ||
      Number(
        source.studifyLocalFilesDuplicateSuppressionCount || 0
      ) -
        Number(baseline.duplicateSuppressionCount || 0) ===
          expectedDedupDelta,
    activationSurface: Boolean(
      !expectedSurface ||
      source.studifyLocalFilesLastActivationSurface ===
        expectedSurface
    ),
    onePlayingRow:
      Number(source.studifyNativeLocalPlayingRowCount || 0) === 1,
    oneAccentedRow:
      Number(source.studifyNativeLocalActiveAccentRowCount || 0) === 1,
    rowControlPause:
      source.studifyNativeLocalActiveRowControlState === "pause",
    progress: Boolean(
      /^spotify:local(?::|$)/.test(
        String(source.studifyLocalFilesPlayerItemUri || "")
      ) &&
      Number.isFinite(progressMs) &&
      progressMs > 0 &&
      durationMs > 0 &&
      progressMs <= durationMs + 2_000
    ),
    canonicalQueue:
      JSON.stringify(queueActual) === JSON.stringify(queueExpected),
    offlineRemoteIsolation:
      source.studifyRemoteUrlBlockedByPolicy === true,
    noReplacementSurface:
      Number(source.studifyOwnedReplacementSurfaceCount || 0) === 0,
    noReplacementAudio:
      Number(source.studifyOwnedHtmlAudioCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosPreparedNativeLocalExactPlayback",
    expected: "the dynamically selected genuine schema-v3 download owns Spotify Local Files playback, metadata, artwork, progress, native row state, canonical queue, and offline isolation",
    selectedTrackIndex,
    checks,
    mismatches,
    observed: {
      sourceTrackUri: String(
        source.studifyLocalFilesActiveSourceTrackUri || ""
      ),
      itemTitle: String(
        source.studifyLocalFilesPlayerItemTitle || ""
      ),
      progressMs,
      playRequestDelta:
        Number(source.studifyLocalFilesPlayRequestCount || 0) -
        Number(baseline.playRequestCount || 0),
      duplicateSuppressionDelta:
        Number(
          source.studifyLocalFilesDuplicateSuppressionCount || 0
        ) -
        Number(baseline.duplicateSuppressionCount || 0),
      queueLength: queueActual.length,
      bottomArtworkWidth: Number(
        source.spotifyNativeBottomArtworkNaturalWidth || 0
      ),
      bottomArtworkHeight: Number(
        source.spotifyNativeBottomArtworkNaturalHeight || 0
      )
    }
  };
}

export function evaluateMacPreparedNativeLocalHeaderPlaybackPaused(
  bundle,
  step = {}
) {
  const source = bundle && bundle.state || {};
  const plan = bundle && bundle.plan || {};
  const baseline = bundle && bundle.baseline || {};
  const tracks = Array.isArray(plan.tracks) ? plan.tracks : [];
  const selectedTrackIndex = Number(plan.selectedTrackIndex);
  const expected = Number.isInteger(selectedTrackIndex)
    ? tracks[selectedTrackIndex]
    : null;
  const queueExpected = tracks.map((track) =>
    canonicalTrackUri(track && track.sourceUri)
  );
  const queueActual = (
    Array.isArray(source.studifyLocalFilesQueueSourceUris)
      ? source.studifyLocalFilesQueueSourceUris
      : []
  ).map(canonicalTrackUri);
  const delta = (stateKey, baselineKey) =>
    Number(source[stateKey] || 0) -
    Number(baseline[baselineKey] || 0);
  const expectedDelta = (name, fallback) =>
    Number(
      Object.prototype.hasOwnProperty.call(step, name)
        ? step[name]
        : fallback
    );
  const checks = {
    offlineFirst:
      source.studifyMode === "offline" &&
      source.navigatorOnline === false &&
      source.studifyOfflineSignalActive === true,
    schemaTrackSelected: Boolean(
      expected &&
      expected.isReal === true &&
      /^spotify:local(?::|$)/.test(String(expected.localUri || ""))
    ),
    playerPaused: source.studifyLocalFilesPlayerIsPlaying === false,
    localFilesContext:
      source.studifyLocalFilesContextUri ===
        "spotify:internal:local-files",
    playerItemLocal: /^spotify:local(?::|$)/.test(
      String(source.studifyLocalFilesPlayerItemUri || "")
    ),
    sourceIdentity: Boolean(
      expected &&
      source.studifyLocalFilesActiveSourceTrackUri ===
        expected.sourceUri
    ),
    localIdentity: Boolean(
      expected &&
      source.studifyLocalFilesActiveLocalUri === expected.localUri &&
      source.studifyLocalFilesPlayerItemUri === expected.localUri
    ),
    presentationApplied: Boolean(
      !String(
        source.studifyLocalFilesPlayerAvailabilityRestriction || ""
      ).trim() &&
      String(
        source.studifyLocalFilesPresentationAppliedAt || ""
      ).trim()
    ),
    routeStable: Boolean(
      baseline.route &&
      source.currentRoute === baseline.route &&
      source.studifyLocalFilesLastActivationRouteBefore ===
        baseline.route &&
      source.studifyLocalFilesLastActivationRouteAfter ===
        baseline.route
    ),
    headerActivation:
      source.studifyLocalFilesLastActivationSurface ===
        "playlist-header" &&
      source.studifyLocalFilesLastTransportAction === "pause",
    onePausedRow:
      Number(source.studifyNativeLocalPausedRowCount || 0) === 1 &&
      Number(source.studifyNativeLocalPlayingRowCount || 0) === 0,
    oneAccentedRow:
      Number(source.studifyNativeLocalActiveAccentRowCount || 0) === 1,
    rowControlPlay:
      source.studifyNativeLocalActiveRowControlState === "play",
    headerControlPlay:
      source.studifyNativeLocalPlaylistHeaderControlState === "play",
    playRequestDelta:
      delta("studifyLocalFilesPlayRequestCount", "playRequestCount") ===
        expectedDelta("expectedPlayDelta", 1),
    pauseRequestDelta:
      delta("studifyLocalFilesPauseRequestCount", "pauseRequestCount") ===
        expectedDelta("expectedPauseDelta", 1),
    resumeRequestDelta:
      delta("studifyLocalFilesResumeRequestCount", "resumeRequestCount") ===
        expectedDelta("expectedResumeDelta", 0),
    duplicateSuppressionDelta:
      delta(
        "studifyLocalFilesDuplicateSuppressionCount",
        "duplicateSuppressionCount"
      ) === expectedDelta("expectedDedupDelta", 0),
    canonicalQueue:
      JSON.stringify(queueActual) === JSON.stringify(queueExpected),
    offlineRemoteIsolation:
      source.studifyRemoteUrlBlockedByPolicy === true,
    noReplacementSurface:
      Number(source.studifyOwnedReplacementSurfaceCount || 0) === 0,
    noReplacementAudio:
      Number(source.studifyOwnedHtmlAudioCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosPreparedNativeLocalHeaderPlaybackPaused",
    expected: "the Spotify playlist header pauses the selected genuine local item once while preserving its route, queue, native row state, and offline isolation",
    selectedTrackIndex,
    checks,
    mismatches,
    observed: {
      sourceTrackUri: String(
        source.studifyLocalFilesActiveSourceTrackUri || ""
      ),
      itemTitle: String(
        source.studifyLocalFilesPlayerItemTitle || ""
      ),
      playRequestDelta: delta(
        "studifyLocalFilesPlayRequestCount",
        "playRequestCount"
      ),
      pauseRequestDelta: delta(
        "studifyLocalFilesPauseRequestCount",
        "pauseRequestCount"
      ),
      resumeRequestDelta: delta(
        "studifyLocalFilesResumeRequestCount",
        "resumeRequestCount"
      ),
      duplicateSuppressionDelta: delta(
        "studifyLocalFilesDuplicateSuppressionCount",
        "duplicateSuppressionCount"
      ),
      headerControlState: String(
        source.studifyNativeLocalPlaylistHeaderControlState || ""
      ),
      rowControlState: String(
        source.studifyNativeLocalActiveRowControlState || ""
      )
    }
  };
}

export function evaluateMacPreparedNativeLocalTransport(
  bundle,
  step = {},
  options = {}
) {
  const source = bundle && bundle.state || {};
  const plan = bundle && bundle.plan || {};
  const baseline = bundle && bundle.baseline || {};
  const tracks = Array.isArray(plan.tracks) ? plan.tracks : [];
  const selectedTrackIndex = Number(plan.selectedTrackIndex);
  const expected = Number.isInteger(selectedTrackIndex)
    ? tracks[selectedTrackIndex]
    : null;
  const expectedQueue = sanitizeUriList(
    tracks.map((track) => track && track.sourceUri)
  );
  const actualQueue = sanitizeUriList(
    source.studifyLocalFilesQueueSourceUris
  );
  const playing = options.playing === true;
  const delta = (stateKey, baselineKey) =>
    Number(source[stateKey] || 0) -
    Number(baseline[baselineKey] || 0);
  const expectedDelta = (name, fallback) =>
    Number(
      Object.prototype.hasOwnProperty.call(step, name)
        ? step[name]
        : fallback
    );
  const checks = {
    offlineFirst:
      source.studifyMode === "offline" &&
      source.navigatorOnline === false &&
      source.studifyOfflineSignalActive === true,
    schemaTrackSelected: Boolean(
      expected &&
      expected.isReal === true &&
      /^spotify:local(?::|$)/.test(
        String(expected.localUri || "")
      )
    ),
    exactPlayerState:
      source.studifyLocalFilesPlayerIsPlaying === playing,
    exactSourceIdentity: Boolean(
      expected &&
      source.studifyLocalFilesActiveSourceTrackUri ===
        expected.sourceUri
    ),
    exactLocalIdentity: Boolean(
      expected &&
      source.studifyLocalFilesActiveLocalUri ===
        expected.localUri &&
      source.studifyLocalFilesPlayerItemUri === expected.localUri
    ),
    exactTransportContext:
      source.studifyLocalFilesContextUri ===
        "spotify:internal:local-files",
    routeStable: Boolean(
      baseline.route &&
      source.currentRoute === baseline.route
    ),
    canonicalQueue:
      JSON.stringify(actualQueue) === JSON.stringify(expectedQueue),
    playRequestDelta:
      delta("studifyLocalFilesPlayRequestCount", "playRequestCount") ===
        expectedDelta("expectedPlayDelta", 1),
    pauseRequestDelta:
      delta(
        "studifyLocalFilesPauseRequestCount",
        "pauseRequestCount"
      ) === expectedDelta("expectedPauseDelta", playing ? 0 : 1),
    resumeRequestDelta:
      delta(
        "studifyLocalFilesResumeRequestCount",
        "resumeRequestCount"
      ) === expectedDelta("expectedResumeDelta", playing ? 1 : 0),
    duplicateSuppressionDelta:
      delta(
        "studifyLocalFilesDuplicateSuppressionCount",
        "duplicateSuppressionCount"
      ) === expectedDelta("expectedDedupDelta", 0),
    exactRowState: playing
      ? Number(source.studifyNativeLocalPlayingRowCount || 0) === 1 &&
        Number(source.studifyNativeLocalPausedRowCount || 0) === 0 &&
        source.studifyNativeLocalActiveRowControlState === "pause"
      : Number(source.studifyNativeLocalPausedRowCount || 0) === 1 &&
        Number(source.studifyNativeLocalPlayingRowCount || 0) === 0 &&
        source.studifyNativeLocalActiveRowControlState === "play",
    oneAccentedRow:
      Number(source.studifyNativeLocalActiveAccentRowCount || 0) === 1,
    exactHeaderState:
      !options.requireHeader ||
      source.studifyNativeLocalPlaylistHeaderControlState ===
        (playing ? "pause" : "play"),
    noActivationFailure:
      !String(
        source.studifyLocalFilesLastActivationFailureReason ||
        source.studifyLocalFilesFailureReason ||
        ""
      ),
    offlineRemoteIsolation:
      source.studifyRemoteUrlBlockedByPolicy === true,
    noReplacementSurface:
      Number(source.studifyOwnedReplacementSurfaceCount || 0) === 0,
    noReplacementAudio:
      Number(source.studifyOwnedHtmlAudioCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: String(
      options.assertion ||
      (playing
        ? "macosPreparedNativeLocalExactResumed"
        : "macosPreparedNativeLocalExactPaused")
    ),
    expected: playing
      ? "Spotify resumes the exact genuine Offline local item without rebuilding its canonical queue"
      : "Spotify pauses the exact genuine Offline local item without rebuilding its canonical queue",
    selectedTrackIndex,
    checks,
    mismatches,
    observed: {
      playRequestDelta: delta(
        "studifyLocalFilesPlayRequestCount",
        "playRequestCount"
      ),
      pauseRequestDelta: delta(
        "studifyLocalFilesPauseRequestCount",
        "pauseRequestCount"
      ),
      resumeRequestDelta: delta(
        "studifyLocalFilesResumeRequestCount",
        "resumeRequestCount"
      ),
      queueLength: actualQueue.length,
      playerIsPlaying:
        source.studifyLocalFilesPlayerIsPlaying === true
    }
  };
}

export function evaluateMacNativeQueueNavigation(
  bundle,
  step = {},
  action = {},
  options = {}
) {
  const state = bundle && bundle.state || {};
  const plan = bundle && bundle.plan || {};
  const baseline = bundle && bundle.baseline || {};
  const adapter = bundle && bundle.adapter || {};
  const player = bundle && bundle.player || {};
  const connect = bundle && bundle.connect || {};
  const tracks = Array.isArray(plan.tracks) ? plan.tracks : [];
  const selectedIndex = Number(plan.selectedTrackIndex);
  const offset = Number(step.expectedPreparedOffset || 0);
  const expectedIndex = tracks.length && Number.isInteger(selectedIndex)
    ? (selectedIndex + offset + tracks.length) % tracks.length
    : -1;
  const expected = expectedIndex >= 0 ? tracks[expectedIndex] : null;
  const expectedQueue = sanitizeUriList(
    tracks.map((track) => track && track.sourceUri)
  );
  const actualQueue = sanitizeUriList(adapter.queueSourceUris);
  const beforeRuntime = action && action.runtimeBefore ||
    action && action.before || {};
  const beforeAdapter = beforeRuntime.localFiles || {};
  const token = connect.localOwnerToken || {};
  const expectedControl = String(options.control || "");
  const expectedPlayDelta = Number(step.expectedPlayDelta || 1);
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    preparedTarget: Boolean(
      expected &&
      expected.isReal === true &&
      /^spotify:local(?::|$)/.test(String(expected.localUri || ""))
    ),
    exactSourceIdentity: Boolean(
      expected &&
      adapter.activeSourceTrackUri === expected.sourceUri
    ),
    exactLocalIdentity: Boolean(
      expected &&
      adapter.activeLocalUri === expected.localUri &&
      player.uri === expected.localUri
    ),
    playing: player.playing === true,
    exactTransportContext:
      player.contextUri === "spotify:internal:local-files",
    canonicalQueue:
      JSON.stringify(actualQueue) === JSON.stringify(expectedQueue),
    noQueueStartFromNativeControl:
      Number(adapter.playRequestCount || 0) ===
        Number(beforeAdapter.playRequestCount || 0),
    cumulativePlayDelta:
      Number(adapter.playRequestCount || 0) -
        Number(baseline.playRequestCount || 0) === expectedPlayDelta,
    routeStable: Boolean(
      baseline.route && state.currentRoute === baseline.route
    ),
    realPointer: /^cdp-coordinate-pointer/.test(
      String(action.pointerInput || "")
    ),
    expectedControl:
      !expectedControl || action.control === expectedControl,
    activePresentation:
      Number(state.studifyNativeLocalPlayingRowCount || 0) === 1 &&
      Number(state.studifyNativeLocalActiveAccentRowCount || 0) === 1 &&
      state.studifyNativeLocalActiveRowControlState === "pause",
    ownerSessionSettled: Boolean(
      connect.activeOwner === "local" &&
      connect.settledOwner === "local" &&
      token.playbackId === player.playbackId &&
      token.sessionId === player.sessionId &&
      Array.isArray(token.allowedLocalUris) &&
      expected &&
      token.allowedLocalUris.includes(expected.localUri)
    ),
    noOwnershipFailure:
      !String(
        connect.lastFailureReason ||
        connect.failureReason ||
        adapter.lastActivationFailureReason ||
        adapter.lastFailureReason ||
        ""
      ),
    noTransfer:
      Number(connect.transferCount || 0) === 0 &&
      Number(connect.transferRequestCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: String(
      options.assertion || "macosNativeQueueNavigation"
    ),
    expected:
      "a real Spotify native queue control reaches the dynamically prepared genuine local item without a Studify queue start or ownership transfer",
    checks,
    mismatches,
    observed: {
      selectedIndex,
      expectedPreparedOffset: offset,
      expectedIndex,
      expectedSourceUri: String(expected && expected.sourceUri || ""),
      actualSourceUri: String(adapter.activeSourceTrackUri || ""),
      expectedLocalUri: String(expected && expected.localUri || ""),
      actualLocalUri: String(player.uri || ""),
      control: String(action.control || ""),
      playRequestDelta:
        Number(adapter.playRequestCount || 0) -
        Number(baseline.playRequestCount || 0),
      queueStartDelta:
        Number(adapter.playRequestCount || 0) -
        Number(beforeAdapter.playRequestCount || 0)
    }
  };
}

export function evaluateMacNativeShuffleState(
  bundle,
  step = {},
  action = {},
  expectedState = "off",
  options = {}
) {
  const state = bundle && bundle.state || {};
  const plan = bundle && bundle.plan || {};
  const baseline = bundle && bundle.baseline || {};
  const adapter = bundle && bundle.adapter || {};
  const player = bundle && bundle.player || {};
  const connect = bundle && bundle.connect || {};
  const shuffle = bundle && bundle.shuffle || {};
  const tracks = Array.isArray(plan.tracks) ? plan.tracks : [];
  const expectedSources = sanitizeUriList(
    tracks.map((track) => track && track.sourceUri)
  );
  const expectedLocalUris = tracks.map((track) =>
    String(track && track.localUri || "")
  );
  const actualQueue = sanitizeUriList(adapter.queueSourceUris);
  const beforeRuntime = action && action.runtimeBefore ||
    action && action.before || {};
  const beforeAdapter = beforeRuntime.localFiles || {};
  const token = connect.localOwnerToken || {};
  const expectedControl = String(options.control || "");
  const expectedPlayDelta = Number(step.expectedPlayDelta || 1);
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    exactNativeShuffleState:
      shuffle.count === 1 && shuffle.state === expectedState,
    currentSourceDownloaded: expectedSources.includes(
      canonicalTrackUri(adapter.activeSourceTrackUri)
    ),
    currentLocalDownloaded:
      /^spotify:local(?::|$)/.test(String(player.uri || "")) &&
      expectedLocalUris.includes(player.uri) &&
      adapter.activeLocalUri === player.uri,
    playing: player.playing === true,
    exactTransportContext:
      player.contextUri === "spotify:internal:local-files",
    canonicalQueue:
      JSON.stringify(actualQueue) === JSON.stringify(expectedSources),
    noQueueStartFromNativeControl:
      Number(adapter.playRequestCount || 0) ===
        Number(beforeAdapter.playRequestCount || 0),
    cumulativePlayDelta:
      Number(adapter.playRequestCount || 0) -
        Number(baseline.playRequestCount || 0) === expectedPlayDelta,
    realPointer: /^cdp-coordinate-pointer/.test(
      String(action.pointerInput || "")
    ),
    expectedControl:
      !expectedControl || action.control === expectedControl,
    activePresentation:
      Number(state.studifyNativeLocalPlayingRowCount || 0) === 1 &&
      Number(state.studifyNativeLocalActiveAccentRowCount || 0) === 1,
    ownerSessionSettled: Boolean(
      connect.activeOwner === "local" &&
      connect.settledOwner === "local" &&
      token.playbackId === player.playbackId &&
      token.sessionId === player.sessionId &&
      Array.isArray(token.allowedLocalUris) &&
      token.allowedLocalUris.includes(player.uri)
    ),
    noOwnershipFailure:
      !String(
        connect.lastFailureReason ||
        connect.failureReason ||
        adapter.lastActivationFailureReason ||
        adapter.lastFailureReason ||
        ""
      ),
    noTransfer:
      Number(connect.transferCount || 0) === 0 &&
      Number(connect.transferRequestCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: String(
      options.assertion || "macosNativeShuffleState"
    ),
    expected:
      `Spotify's scoped native Shuffle is ${expectedState} while the exact downloaded queue and local owner remain intact`,
    checks,
    mismatches,
    observed: {
      shuffleCount: Number(shuffle.count || 0),
      shuffleState: String(shuffle.state || ""),
      shuffleLabel: String(shuffle.label || ""),
      shuffleChecked: String(shuffle.checked || ""),
      control: String(action.control || ""),
      sourceUri: String(adapter.activeSourceTrackUri || ""),
      localUri: String(player.uri || ""),
      playRequestDelta:
        Number(adapter.playRequestCount || 0) -
        Number(baseline.playRequestCount || 0),
      queueStartDelta:
        Number(adapter.playRequestCount || 0) -
        Number(beforeAdapter.playRequestCount || 0)
    }
  };
}

export function evaluateMacNativeRepeatState(
  bundle,
  step = {},
  action = {},
  expectedState = "off",
  options = {}
) {
  const state = bundle && bundle.state || {};
  const plan = bundle && bundle.plan || {};
  const baseline = bundle && bundle.baseline || {};
  const adapter = bundle && bundle.adapter || {};
  const player = bundle && bundle.player || {};
  const connect = bundle && bundle.connect || {};
  const repeat = bundle && bundle.repeat || {};
  const tracks = Array.isArray(plan.tracks) ? plan.tracks : [];
  const expectedSources = sanitizeUriList(
    tracks.map((track) => track && track.sourceUri)
  );
  const expectedLocalUris = tracks.map((track) =>
    String(track && track.localUri || "")
  );
  const actualQueue = sanitizeUriList(adapter.queueSourceUris);
  const beforeRuntime = action && action.runtimeBefore || {};
  const beforeAdapter = beforeRuntime.localFiles || {};
  const token = connect.localOwnerToken || {};
  const transitions = Array.isArray(action && action.transitions)
    ? action.transitions
    : [];
  const targetAlreadySet = Boolean(
    action && action.before &&
    action.before.state === expectedState &&
    transitions.length === 0
  );
  const expectedChecked = {
    off: "false",
    context: "true",
    one: "mixed"
  }[expectedState] || "";
  const expectedLabel = {
    off: /enable repeat$/i,
    context: /enable repeat one$/i,
    one: /disable repeat$/i
  }[expectedState] || /./;
  const expectedPlayDelta = Number(step.expectedPlayDelta || 1);
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    exactNativeRepeatState:
      repeat.count === 1 && repeat.state === expectedState,
    exactNativeRepeatSemantics:
      repeat.checked === expectedChecked &&
      expectedLabel.test(String(repeat.label || "")),
    requestedState:
      action && action.targetState === expectedState,
    realPointerOrAlreadySet:
      targetAlreadySet ||
      transitions.length >= 1 &&
      transitions.every((transition) =>
        /^cdp-coordinate-pointer/.test(
          String(transition && transition.input || "")
        )
      ),
    currentSourceDownloaded: expectedSources.includes(
      canonicalTrackUri(adapter.activeSourceTrackUri)
    ),
    currentLocalDownloaded:
      /^spotify:local(?::|$)/.test(String(player.uri || "")) &&
      expectedLocalUris.includes(player.uri) &&
      adapter.activeLocalUri === player.uri,
    playing: player.playing === true,
    exactTransportContext:
      player.contextUri === "spotify:internal:local-files",
    canonicalQueue:
      JSON.stringify(actualQueue) === JSON.stringify(expectedSources),
    noQueueStartFromNativeControl:
      Number(adapter.playRequestCount || 0) ===
        Number(beforeAdapter.playRequestCount || 0),
    cumulativePlayDelta:
      Number(adapter.playRequestCount || 0) -
        Number(baseline.playRequestCount || 0) === expectedPlayDelta,
    routeStable: Boolean(
      baseline.route && state.currentRoute === baseline.route
    ),
    ownerSessionSettled: Boolean(
      connect.activeOwner === "local" &&
      connect.settledOwner === "local" &&
      token.playbackId === player.playbackId &&
      token.sessionId === player.sessionId &&
      Array.isArray(token.allowedLocalUris) &&
      token.allowedLocalUris.includes(player.uri)
    ),
    noOwnershipFailure:
      !String(
        connect.lastFailureReason ||
        connect.failureReason ||
        adapter.lastActivationFailureReason ||
        adapter.lastFailureReason ||
        ""
      ),
    noTransfer:
      Number(connect.transferCount || 0) === 0 &&
      Number(connect.transferRequestCount || 0) === 0,
    noReplacementSurface:
      Number(
        state.studifyOwnedReplacementSurfaceCount || 0
      ) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: String(
      options.assertion || "macosNativeRepeatState"
    ),
    expected:
      `Spotify's scoped native Repeat is ${expectedState} while the exact downloaded queue and local owner remain intact`,
    checks,
    mismatches,
    observed: {
      repeatCount: Number(repeat.count || 0),
      repeatState: String(repeat.state || ""),
      repeatLabel: String(repeat.label || ""),
      repeatChecked: String(repeat.checked || ""),
      targetState: String(action && action.targetState || ""),
      transitionCount: transitions.length,
      transitionInputs: transitions.map((transition) =>
        String(transition && transition.input || "")
      ),
      sourceUri: String(adapter.activeSourceTrackUri || ""),
      localUri: String(player.uri || ""),
      playRequestDelta:
        Number(adapter.playRequestCount || 0) -
        Number(baseline.playRequestCount || 0),
      queueStartDelta:
        Number(adapter.playRequestCount || 0) -
        Number(beforeAdapter.playRequestCount || 0)
    }
  };
}

export function evaluateMacNativeQueueAtPreparedEnd(
  bundle,
  step = {},
  advance = {}
) {
  const state = bundle && bundle.state || {};
  const plan = bundle && bundle.plan || {};
  const baseline = bundle && bundle.baseline || {};
  const adapter = bundle && bundle.adapter || {};
  const player = bundle && bundle.player || {};
  const connect = bundle && bundle.connect || {};
  const tracks = Array.isArray(plan.tracks) ? plan.tracks : [];
  const expected = tracks.at(-1);
  const expectedSources = sanitizeUriList(
    tracks.map((track) => track && track.sourceUri)
  );
  const actualQueue = sanitizeUriList(adapter.queueSourceUris);
  const beforeAdapter =
    advance && advance.runtimeBefore &&
    advance.runtimeBefore.localFiles || {};
  const records = Array.isArray(advance && advance.records)
    ? advance.records
    : [];
  const token = connect.localOwnerToken || {};
  const expectedPlayDelta = Number(step.expectedPlayDelta || 1);
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    exactPreparedEnd: Boolean(
      expected &&
      adapter.activeSourceTrackUri === expected.sourceUri &&
      adapter.activeLocalUri === expected.localUri &&
      player.uri === expected.localUri
    ),
    everyNativeTransitionSettled:
      records.length >= 1 &&
      records.every((record) =>
        record && record.settled === true &&
        /^cdp-coordinate-pointer/.test(String(record.input || ""))
      ),
    recordedPreparedEnd: Boolean(
      expected &&
      advance.targetLocalUri === expected.localUri &&
      records.at(-1) &&
      records.at(-1).expectedUri === expected.localUri &&
      records.at(-1).expectedSourceTrackUri === expected.sourceUri
    ),
    playing: player.playing === true,
    exactTransportContext:
      player.contextUri === "spotify:internal:local-files",
    canonicalQueue:
      JSON.stringify(actualQueue) === JSON.stringify(expectedSources),
    noQueueStartFromNativeControls:
      Number(adapter.playRequestCount || 0) ===
        Number(beforeAdapter.playRequestCount || 0),
    cumulativePlayDelta:
      Number(adapter.playRequestCount || 0) -
        Number(baseline.playRequestCount || 0) === expectedPlayDelta,
    routeStable: Boolean(
      baseline.route && state.currentRoute === baseline.route
    ),
    activePresentation:
      Number(state.studifyNativeLocalPlayingRowCount || 0) === 1 &&
      Number(state.studifyNativeLocalActiveAccentRowCount || 0) === 1,
    ownerSessionSettled: Boolean(
      connect.activeOwner === "local" &&
      connect.settledOwner === "local" &&
      token.playbackId === player.playbackId &&
      token.sessionId === player.sessionId &&
      Array.isArray(token.allowedLocalUris) &&
      expected &&
      token.allowedLocalUris.includes(expected.localUri)
    ),
    noOwnershipFailure:
      !String(
        connect.lastFailureReason ||
        connect.failureReason ||
        adapter.lastActivationFailureReason ||
        adapter.lastFailureReason ||
        ""
      ),
    noTransfer:
      Number(connect.transferCount || 0) === 0 &&
      Number(connect.transferRequestCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosNativeQueueAtPreparedEnd",
    expected:
      "real Spotify native Next gestures reach the final genuine downloaded queue item without a Studify queue start or ownership transfer",
    checks,
    mismatches,
    observed: {
      expectedSourceUri: String(expected && expected.sourceUri || ""),
      actualSourceUri: String(adapter.activeSourceTrackUri || ""),
      expectedLocalUri: String(expected && expected.localUri || ""),
      actualLocalUri: String(player.uri || ""),
      nativeTransitionCount: records.length,
      playRequestDelta:
        Number(adapter.playRequestCount || 0) -
        Number(baseline.playRequestCount || 0),
      queueStartDelta:
        Number(adapter.playRequestCount || 0) -
        Number(beforeAdapter.playRequestCount || 0)
    }
  };
}

async function pollMacPreparedPlayback(
  context,
  step,
  evaluator
) {
  const timeoutMs = Number(step.timeoutMs || 1_000);
  const intervalMs = Number(step.intervalMs || 100);
  const deadline = Date.now() + timeoutMs;
  let result;
  do {
    const bundle = await context.session.evaluate(`(() => ({
      state: window.__studifySemanticRuntime &&
        window.__studifySemanticRuntime.probe(),
      plan: window.__studifyNativeLocalFilesAcceptancePlan || null,
      baseline: window.__studifyNativeLocalFilesPlaybackBaseline || null
    }))()`, { timeoutMs: 8_000 });
    result = evaluator(bundle, step);
    result.state = projectSemanticState(bundle && bundle.state);
    if (result.pass) return result;
    if (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  } while (Date.now() < deadline);
  return {
    ...result,
    timeout: `Condition timeout after ${timeoutMs}ms`
  };
}

async function readMacRuntimeBundle(context, step = {}) {
  const trackIndex = Object.prototype.hasOwnProperty.call(step, "trackIndex")
    ? Number(step.trackIndex)
    : null;
  return context.session.evaluate(`(async () => {
    const rawState = window.__studifySemanticRuntime &&
      window.__studifySemanticRuntime.probe();
    const plan = window.__studifyNativeLocalFilesAcceptancePlan || null;
    const baseline =
      window.__studifyNativeLocalFilesPlaybackBaseline || null;
    const adapter = window.__studifyNativeLocalFiles &&
      typeof window.__studifyNativeLocalFiles.getState === "function"
      ? window.__studifyNativeLocalFiles.getState()
      : {};
    const connect = window.__studifyNativeConnectOwnership &&
      typeof window.__studifyNativeConnectOwnership.getState === "function"
      ? window.__studifyNativeConnectOwnership.getState()
      : {};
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
    const playerContext = merged.context || {};
    const visible = (node) => {
      if (!node || typeof node.getBoundingClientRect !== "function") {
        return false;
      }
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width >= 2 && rect.height >= 2 &&
        style.display !== "none" && style.visibility !== "hidden" &&
        style.opacity !== "0";
    };
    const toggle = (kind) => {
      const root = Array.from(document.querySelectorAll(
        "[data-testid='now-playing-bar']," +
        ".Root__now-playing-bar,footer"
      )).find(visible) || null;
      const selector = kind === "repeat"
        ? "[data-testid='control-button-repeat']," +
          "button[aria-label*='repeat' i]"
        : "[data-testid='control-button-shuffle']," +
          "button[aria-label*='shuffle' i]";
      const nodes = root
        ? Array.from(root.querySelectorAll(selector)).filter(visible)
        : [];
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
      else if (
        checked === "true" ||
        /disable shuffle|shuffle on/.test(label)
      ) {
        state = "on";
      }
      else if (
        checked === "false" ||
        /enable shuffle|shuffle off/.test(label)
      ) {
        state = "off";
      }
      return { count: nodes.length, state, label, checked };
    };
    const requestedIndex = ${JSON.stringify(trackIndex)};
    const selectedIndex = Number.isInteger(requestedIndex)
      ? requestedIndex
      : Number(plan && plan.selectedTrackIndex || 0);
    const selectedTrack = plan && Array.isArray(plan.tracks)
      ? plan.tracks[selectedIndex]
      : null;
    const sourceUri = String(
      selectedTrack && selectedTrack.sourceUri ||
      adapter.activeSourceTrackUri ||
      ""
    );
    const routeId = sourceUri.split(":").pop();
    const rows = Array.from(document.querySelectorAll(
      "[data-testid='tracklist-row']," +
      "[role='row'][aria-rowindex]," +
      "[data-studify-native-local-row='true']"
    ));
    const activeRow = rows.find((row) =>
      row.getAttribute("data-studify-native-local-source-uri") ===
        sourceUri ||
      row.getAttribute("aria-selected") === "true" &&
        row.getAttribute("data-studify-native-local-playing") ===
          "true" ||
      routeId && Array.from(row.querySelectorAll("[href]")).some(
        (link) => String(link.getAttribute("href") || "")
          .includes(routeId)
      ) && row.getAttribute("aria-selected") === "true"
    ) || null;
    const equalizers = activeRow
      ? Array.from(activeRow.querySelectorAll(
          "img[src*='equaliser-animated-green.gif']"
        ))
      : [];
    const pauseControls = activeRow
      ? Array.from(activeRow.querySelectorAll(
          "button[aria-label*='pause' i]"
        ))
      : [];
    const npvRootSelector = [
      "[data-testid='now-playing-view']",
      "[data-testid='right-sidebar']",
      ".Root__right-sidebar"
    ].join(",");
    const npvTitleSelector = [
      "[data-testid='now-playing-view'] " +
        ".main-watchFeed-contentWrapper > h1",
      "[data-testid='right-sidebar'] " +
        ".main-watchFeed-contentWrapper > h1",
      ".Root__right-sidebar " +
        ".main-watchFeed-contentWrapper > h1"
    ].join(",");
    const replacementSelector =
      "[data-studify-owned-offline-surface]," +
      "[data-studify-owned-replacement-surface]";
    const visibleInViewport = (node) => {
      if (!visible(node)) return false;
      const rect = node.getBoundingClientRect();
      return rect.right > 0 && rect.bottom > 0 &&
        rect.left < innerWidth && rect.top < innerHeight;
    };
    const nativeNpvTitles = Array.from(
      document.querySelectorAll(npvTitleSelector)
    ).filter(visibleInViewport).map((node) => {
      const root = node.closest(npvRootSelector);
      const replacement = node.closest(replacementSelector);
      return {
        tagName: String(node.tagName || "").toLowerCase(),
        text: String(node.textContent || "")
          .replace(/\\s+/g, " ")
          .trim(),
        spotifyOwned: Boolean(root && !replacement),
        rootTestId: String(
          root && root.getAttribute("data-testid") || ""
        ),
        replacementAncestor: Boolean(replacement)
      };
    });
    return {
      state: rawState || {},
      plan,
      baseline,
      adapter,
      connect,
      player: {
        uri: String(item.uri || ""),
        playbackId: String(
          merged.playbackId || merged.playback_id || ""
        ),
        sessionId: String(
          merged.sessionId || merged.session_id || ""
        ),
        contextUri: String(
          merged.contextUri || playerContext.uri || ""
        ),
        contextUrl: String(playerContext.url || ""),
        contextMetadata: Object.assign(
          {},
          playerContext.metadata || {}
        ),
        playing: merged.isPaused === false,
        progressMs: Number(
          player && typeof player.getProgress === "function"
            ? player.getProgress()
            : playerData.progressMs || playerData.progress || 0
        )
      },
      repeat: toggle("repeat"),
      shuffle: toggle("shuffle"),
      presentation: {
        sourceUri,
        rowFound: Boolean(activeRow),
        ariaSelected: String(
          activeRow && activeRow.getAttribute("aria-selected") || ""
        ),
        playingAttribute: String(
          activeRow && activeRow.getAttribute(
            "data-studify-native-local-playing"
          ) || ""
        ),
        equalizerCount: equalizers.length,
        visibleEqualizerCount: equalizers.filter(visible).length,
        equalizerSources: equalizers.map((node) =>
          String(
            node.currentSrc || node.src ||
            node.getAttribute("src") || ""
          )
        ),
        pauseControlCount: pauseControls.length,
        visiblePauseControlCount:
          pauseControls.filter(visible).length,
        pauseLabels: pauseControls.map((node) =>
          String(node.getAttribute("aria-label") || "")
        ),
        studifyOwnedSurfaceCount: document.querySelectorAll(
          "[data-studify-owned-offline-surface]," +
          "[data-studify-owned-replacement-surface]"
        ).length
      },
      origin: {
        titleSelector: npvTitleSelector,
        visibleTitleCount: nativeNpvTitles.length,
        titles: nativeNpvTitles,
        replacementAncestorCount: nativeNpvTitles.filter((title) =>
          title.replacementAncestor === true
        ).length,
        studifyOwnedSurfaceCount: document.querySelectorAll(
          replacementSelector
        ).length
      }
    };
  })()`, { timeoutMs: 8_000 });
}

async function pollMacRuntime(context, step, evaluator) {
  const timeoutMs = Number(step.timeoutMs || 1_000);
  const intervalMs = Number(step.intervalMs || 100);
  const deadline = Date.now() + timeoutMs;
  let result = null;
  do {
    const bundle = await readMacRuntimeBundle(context, step);
    result = evaluator(bundle, step);
    result.state = projectSemanticState(bundle && bundle.state);
    if (result.pass) return result;
    if (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  } while (Date.now() < deadline);
  return {
    ...result,
    timeout: `Condition timeout after ${timeoutMs}ms`
  };
}

function sanitizeUriList(values) {
  return (Array.isArray(values) ? values : []).map((value) =>
    canonicalTrackUri(value)
  );
}

function tracePointerInputs(record) {
  return [
    record && record.startInput,
    record && record.nextInput,
    record && record.targetInput,
    record && record.input
  ].filter(Boolean);
}

export function evaluateMacPostNextRowSelection(
  trace,
  step = {},
  state = {}
) {
  const records = Array.isArray(trace && trace.records)
    ? trace.records
    : [];
  const checkpoint = trace && trace.settledCheckpoint || {};
  const expectedCycles = Number(step.expectedCycles || 1);
  const expectedSuccesses = Number(
    step.expectedSuccesses || expectedCycles
  );
  const expectedImmediateTargetDelayMs = Math.max(
    0,
    Number(step.expectedImmediateTargetDelayMs ?? 0)
  );
  const maximumTargetDispatchDelayMs = Math.max(
    expectedImmediateTargetDelayMs,
    Number(step.maximumTargetDispatchDelayMs || 150)
  );
  const maximumTargetStartSlackMs = Math.max(
    0,
    Number(step.maximumTargetStartSlackMs || 25)
  );
  const pointerInputs = records.flatMap(tracePointerInputs);
  const corePointerInputs = records.flatMap((record) => [
    record && record.nextInput,
    record && record.targetInput
  ]).filter(Boolean);
  const setupPointerInputs = records.map((record) =>
    record && record.startInput
  ).filter(Boolean);
  const checkpointPointerInputs = [
    checkpoint.startInput,
    checkpoint.nextInput,
    checkpoint.resetInput
  ].filter(Boolean);
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    exactProfile:
      trace && trace.kind === "post-next-row-selection" &&
      (!step.interactionProfile ||
        trace.profile === step.interactionProfile),
    exactCycleCount: records.length === expectedCycles,
    exactSuccessCount:
      Number(trace && trace.successCount || 0) === expectedSuccesses,
    everyCycleSucceeded:
      records.length > 0 &&
      records.every((record) => record.success === true),
    settledNextCheckpoint:
      checkpoint.success === true &&
      checkpoint.ownerSessionSettledAfterNext === true &&
      checkpoint.ownerSessionSettledAfterReset === true,
    realPointerOnly:
      corePointerInputs.length === records.length * 2 &&
      records.every((record) =>
        record.sourceReadyWithoutInput === true ||
        Boolean(record.startInput)
      ) &&
      Boolean(checkpoint.nextInput) &&
      Boolean(checkpoint.resetInput) &&
      (
        checkpoint.sourceReadyWithoutInput === true ||
        Boolean(checkpoint.startInput)
      ) &&
      pointerInputs.every((input) =>
        /^cdp-coordinate-pointer/.test(String(input || ""))
      ) &&
      setupPointerInputs.every((input) =>
        /^cdp-coordinate-pointer/.test(String(input || ""))
      ) &&
      checkpointPointerInputs.every((input) =>
        /^cdp-coordinate-pointer/.test(String(input || ""))
      ),
    exactSessionTransition:
      checkpoint.sessionTransition === "preserved"
        ? checkpoint.sessionPreserved === true &&
          checkpoint.sessionRotated === false
        : checkpoint.sessionTransition === "rotated" &&
          checkpoint.sessionPreserved === false &&
          checkpoint.sessionRotated === true,
    ownerSessionSettled:
      records.every((record) =>
        record.ownerSessionSettledAfterTarget === true
      ),
    playbackIdentityRebound:
      checkpoint.playbackIdRotated === true,
    exactLocalFilesContext:
      checkpoint.exactLocalFilesContext === true &&
      records.every((record) =>
        record.exactLocalFilesContext === true
      ),
    immediateWithoutIntermediateWait:
      Number(trace && trace.immediateTargetDelayMs) ===
        expectedImmediateTargetDelayMs &&
      records.every((record) =>
        record.intermediateTrackRequired === false &&
        Number(record.configuredTargetDelayMs) ===
          expectedImmediateTargetDelayMs
      ),
    monotonicInputOrdering:
      records.every((record) => {
        const timestamps = [
          record.nextInputStartedMonotonicMs,
          record.nextInputCompletedMonotonicMs,
          record.targetInputStartedMonotonicMs,
          record.targetInputCompletedMonotonicMs
        ].map(Number);
        return timestamps.every(Number.isFinite) &&
          timestamps[0] <= timestamps[1] &&
          timestamps[1] <= timestamps[2] &&
          timestamps[2] <= timestamps[3] &&
          record.nextInputPrecededTargetInput === true;
      }),
    targetDispatchBounded:
      records.every((record) =>
        Number.isFinite(
          Number(record.targetDispatchStartDelayMs)
        ) &&
        Number(record.targetDispatchStartDelayMs) >=
          expectedImmediateTargetDelayMs &&
        Number(record.targetDispatchStartDelayMs) <=
          expectedImmediateTargetDelayMs +
            maximumTargetStartSlackMs &&
        Number.isFinite(Number(record.targetDispatchDelayMs)) &&
        Number(record.targetDispatchDelayMs) <=
          maximumTargetDispatchDelayMs
      ),
    exactFinalTarget:
      records.every((record) =>
        record.finalTargetExact === true
      ),
    oneActiveRow:
      records.every((record) =>
        Number(record.activePlayingRows || 0) === 1
      ),
    noActivationFailure:
      !String(checkpoint.failureReason || "") &&
      records.every((record) => !String(record.failureReason || ""))
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosNativePostNextRowSelectionReliable",
    expected: `one settled Offline native Next checkpoint plus ${expectedCycles} exact zero-wait Next-to-row races succeed through real CDP pointer input`,
    checks,
    mismatches,
    observed: {
      cycles: records.length,
      successes: Number(trace && trace.successCount || 0),
      settledNextLatencyMs: Number.isFinite(
        Number(checkpoint.nextLatencyMs)
      )
        ? Number(checkpoint.nextLatencyMs)
        : null,
      maximumTargetDispatchDelayMs: records.length
        ? Math.max(...records.map((record) =>
          Number(record.targetDispatchDelayMs || 0)
        ))
        : null,
      maximumTargetLatencyMs: records.length
        ? Math.max(...records.map((record) =>
          Number(record.targetLatencyMs || 0)
        ))
        : null
    }
  };
}

export function evaluateMacSkipLatencyTrace(
  trace,
  step = {},
  state = {}
) {
  const records = Array.isArray(trace && trace.records)
    ? trace.records
    : [];
  const summary = trace && trace.summary || {};
  const expectedCycles = Number(step.expectedCycles || 1);
  const requiredPerControl = Number(
    step.requiredSamplesPerControl || expectedCycles
  );
  const nextCount = records.filter((record) =>
    record.control === "next"
  ).length;
  const previousCount = records.filter((record) =>
    record.control === "previous"
  ).length;
  const thresholds = {
    p50Ms: Number(step.maximumP50Ms || 500),
    p95Ms: Number(step.maximumP95Ms || 1_000),
    maxMs: Number(step.maximumLatencyMs || 1_800)
  };
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    exactProfile:
      trace && trace.kind === "skip-latency" &&
      (!step.timingProfile || trace.profile === step.timingProfile),
    sampleCount: records.length === expectedCycles * 2,
    samplesPerControl:
      nextCount === requiredPerControl &&
      previousCount === requiredPerControl,
    everyTransitionSucceeded:
      records.length > 0 &&
      records.every((record) => record.success === true),
    realPointerOnly:
      records.every((record) =>
        /^cdp-coordinate-pointer/.test(String(record.input || ""))
      ),
    p50Bounded:
      Number.isFinite(Number(summary.p50Ms)) &&
      Number(summary.p50Ms) <= thresholds.p50Ms,
    p95Bounded:
      Number.isFinite(Number(summary.p95Ms)) &&
      Number(summary.p95Ms) <= thresholds.p95Ms,
    maxBounded:
      Number.isFinite(Number(summary.maxMs)) &&
      Number(summary.maxMs) <= thresholds.maxMs
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosNativeSkipLatencyProfileSatisfied",
    expected: `Offline native Next and Previous each produce ${requiredPerControl} exact real-pointer samples within ${thresholds.p50Ms}/${thresholds.p95Ms}/${thresholds.maxMs}ms p50/p95/max`,
    checks,
    mismatches,
    observed: {
      sampleCount: records.length,
      nextCount,
      previousCount,
      p50Ms: summary.p50Ms,
      p95Ms: summary.p95Ms,
      maxMs: summary.maxMs
    }
  };
}

export function evaluateMacSkipEventBurst(
  trace,
  step = {},
  state = {}
) {
  const records = Array.isArray(trace && trace.records)
    ? trace.records
    : [];
  const summary = trace && trace.summary || {};
  const maximumRenders = Number(
    step.maximumRenderPasses ||
    Math.max(8, records.length * 4)
  );
  const maximumRenderDurationMs = Number(
    step.maximumRenderDurationMs || 100
  );
  const maximumEventLoopLagMs = Number(
    step.maximumEventLoopLagMs || 100
  );
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    everyTransitionSucceeded:
      records.length > 0 &&
      records.every((record) => record.success === true),
    noStaleOwnershipStorm:
      Number(summary.staleSessionRejectionDelta || 0) === 0,
    noRemoteEventStorm:
      Number(summary.ignoredRemoteEventDelta || 0) === 0,
    playbackRotationsRebound:
      Number(summary.playbackIdRebindDelta || 0) >= records.length,
    renderPassesBounded:
      Number(summary.completedRenderDelta || 0) >= 0 &&
      Number(summary.completedRenderDelta || 0) <= maximumRenders,
    renderDurationBounded:
      Number(summary.maxRenderDurationMs || 0) <=
        maximumRenderDurationMs,
    eventLoopLagBounded:
      Number(summary.maxEventLoopLagMs || 0) <=
        maximumEventLoopLagMs,
    noLongTasks:
      Number(summary.longTaskCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosNativeSkipEventBurstBounded",
    expected: "Offline native skipping produces one accepted ownership rebind per transport transition with bounded rendering and no stale-token, remote-event, or long-task storm",
    checks,
    mismatches,
    observed: {
      sampleCount: records.length,
      staleSessionRejectionDelta:
        Number(summary.staleSessionRejectionDelta || 0),
      ignoredRemoteEventDelta:
        Number(summary.ignoredRemoteEventDelta || 0),
      playbackIdRebindDelta:
        Number(summary.playbackIdRebindDelta || 0),
      completedRenderDelta:
        Number(summary.completedRenderDelta || 0),
      maxRenderDurationMs:
        Number(summary.maxRenderDurationMs || 0),
      maxEventLoopLagMs:
        Number(summary.maxEventLoopLagMs || 0),
      longTaskCount: Number(summary.longTaskCount || 0)
    }
  };
}

export function evaluateNaturalRepeat(bundle, step, kind) {
  const baseline = bundle && bundle.naturalEndBaseline || {};
  const plan = bundle && bundle.plan || {};
  const tracks = Array.isArray(plan.tracks) ? plan.tracks : [];
  const expected = kind === "context"
    ? tracks[Number(step.expectedTrackIndex || 0)]
    : baseline && {
      localUri: baseline.player && baseline.player.uri,
      sourceUri: baseline.activeSourceTrackUri
    };
  const player = bundle && bundle.player || {};
  const adapter = bundle && bundle.adapter || {};
  const repeat = bundle && bundle.repeat || {};
  const baselinePlayer = baseline.player || {};
  const currentPlayRequests = Number(
    adapter.performance && adapter.performance.playRequestCount ||
    adapter.playRequestCount ||
    0
  );
  const expectedPlayDelta = Number(
    step.expectedPlayRequestDelta || 0
  );
  const playbackIdRebindDelta = Number(
    bundle && bundle.connect &&
    bundle.connect.playbackIdRebindCount || 0
  ) - Number(baseline.connectPlaybackIdRebindCount || 0);
  const requiredNaturalEndDelta = Number(
    step.requiredNaturalEndDelta || 1
  );
  const token = bundle && bundle.connect &&
    bundle.connect.localOwnerToken || {};
  const ownerSessionSettled = Boolean(
    bundle && bundle.connect &&
    bundle.connect.activeOwner === "local" &&
    bundle.connect.settledOwner === "local" &&
    token.playbackId === player.playbackId &&
    token.sessionId === player.sessionId
  );
  const staleSessionRejectionDelta = Number(
    bundle && bundle.connect &&
    bundle.connect.staleSessionRejectionCount || 0
  ) - Number(baseline.staleSessionRejectionCount || 0);
  const maximumRestartProgressMs = Number(
    step.maximumRestartProgressMs ??
    step.maximumRestartPositionMs ??
    5_000
  );
  const checks = {
    baselineAvailable: Boolean(
      baselinePlayer.uri && baselinePlayer.playbackId
    ),
    offlineFirst:
      bundle && bundle.state &&
      bundle.state.studifyMode === "offline" &&
      bundle.state.navigatorOnline === false,
    repeatState: repeat.state === kind,
    expectedLocalUri: Boolean(
      expected && player.uri === expected.localUri
    ),
    expectedSourceUri: Boolean(
      expected &&
      adapter.activeSourceTrackUri === expected.sourceUri
    ),
    playing: player.playing === true,
    restartedNearBeginning:
      Number(player.progressMs || 0) <=
        maximumRestartProgressMs,
    playbackIdRotated: Boolean(
      player.playbackId &&
      player.playbackId !== baselinePlayer.playbackId
    ),
    ownerSessionSettled,
    noStaleSessionRejection:
      staleSessionRejectionDelta === 0,
    exactTransportContext:
      player.contextUri === "spotify:internal:local-files",
    exactNaturalEndRotation:
      playbackIdRebindDelta === requiredNaturalEndDelta,
    noQueueRebuild:
      currentPlayRequests -
        Number(baseline.playRequestCount || 0) === expectedPlayDelta
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: kind === "context"
      ? "macosNativeRepeatContextNaturallyWrapped"
      : "macosNativeRepeatOneNaturallyRestarted",
    expected: kind === "context"
      ? "natural Offline completion wraps the native queue to its first genuine download without a new Studify play request"
      : "natural Offline completion restarts the same genuine local URI near zero without a new Studify play request",
    checks,
    mismatches,
    observed: {
      repeatState: repeat.state,
      progressMs: Number(player.progressMs || 0),
      maximumRestartProgressMs,
      playbackIdRotated: checks.playbackIdRotated,
      ownerSessionSettled,
      staleSessionRejectionDelta,
      playbackIdRebindDelta,
      repeatOneWatchCount: Number(
        bundle && bundle.connect &&
        bundle.connect.macRepeatOneWatchCount || 0
      ),
      repeatOneWatchReadCount: Number(
        bundle && bundle.connect &&
        bundle.connect.macRepeatOneWatchReadCount || 0
      ),
      repeatOneWatchLastDelayMs: Number(
        bundle && bundle.connect &&
        bundle.connect.macRepeatOneWatchLastDelayMs || 0
      ),
      repeatOneWatchSettlementDelayMs: Number(
        bundle && bundle.connect &&
        bundle.connect.macRepeatOneWatchSettlementDelayMs || 0
      ),
      repeatOneWatchTrigger: String(
        bundle && bundle.connect &&
        bundle.connect.macRepeatOneWatchTrigger || ""
      ),
      repeatOneProgressObservationCount: Number(
        bundle && bundle.connect &&
        bundle.connect.macRepeatOneProgressObservationCount || 0
      ),
      repeatOneProgressWrapCount: Number(
        bundle && bundle.connect &&
        bundle.connect.macRepeatOneProgressWrapCount || 0
      ),
      repeatOneWatchPendingCount: Number(
        bundle && bundle.connect &&
        bundle.connect.macRepeatOneWatchPendingCount || 0
      ),
      playRequestDelta:
        currentPlayRequests - Number(baseline.playRequestCount || 0)
    }
  };
}

export function evaluateExactEndpointRepeat(bundle, step, action) {
  const natural = evaluateNaturalRepeat(bundle, step, "one");
  const pointer = action && action.pointer || {};
  const outcome = action && action.outcome || {};
  const checks = {
    ...natural.checks,
    exactEndpointReleased:
      outcome.exactEndpointReleased === true &&
      Number(outcome.endpointErrorPx) === 0 &&
      pointer.input &&
      pointer.input.input === "cdp-coordinate-pointer-drag",
    exactSameItemRestart:
      outcome.sameItemRestartStarted === true
  };
  delete checks.exactNaturalEndRotation;
  checks.exactEndpointRotation =
    Number(natural.observed.playbackIdRebindDelta || 0) ===
    Number(step.requiredEndpointRotationDelta || 1);
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    ...natural,
    pass: mismatches.length === 0,
    assertion: "macosNativeRepeatOneExactEndpointRestarted",
    expected:
      "an exact CDP pointer release at the progress endpoint restarts the same genuine local URI under Repeat One without queue rebuild or ownership drift",
    checks,
    mismatches,
    observed: {
      ...natural.observed,
      exactEndpointReleased:
        outcome.exactEndpointReleased === true,
      endpointErrorPx: Number(outcome.endpointErrorPx),
      releaseX: Number(outcome.releaseX),
      rightEdgeX: Number(outcome.rightEdgeX),
      sameItemRestartStarted:
        outcome.sameItemRestartStarted === true
    }
  };
}

function evaluateOnlinePresentationReference(reference) {
  const source = reference || {};
  const checks = {
    onlineReference: source.mode === "online",
    rowFound: source.rowFound === true,
    rowSelected: source.ariaSelected === "true",
    animatedIndicator:
      Number(source.equalizerCount || 0) >= 1 &&
      Number(source.visibleEqualizerCount || 0) >= 1,
    spotifyAsset: (source.equalizerSources || []).some((uri) =>
      /equaliser-animated-green\.gif(?:$|[?#])/i.test(String(uri || ""))
    ),
    noReplacementSurface:
      Number(source.studifyOwnedSurfaceCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosOnlineNativePlayingPresentationReferenceReady",
    expected: "the online Spotify row exposes its selected state and Spotify-owned animated equalizer reference",
    checks,
    mismatches
  };
}

function evaluateOfflinePresentation(bundle, reference) {
  const state = bundle && bundle.state || {};
  const presentation = bundle && bundle.presentation || {};
  const referenceAsset = (reference && reference.equalizerSources || [])
    .map((uri) => String(uri || "").split(/[?#]/)[0].split("/").pop())
    .find(Boolean);
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    exactActiveRow: presentation.rowFound === true,
    rowSelected: presentation.ariaSelected === "true",
    playingAttribute: presentation.playingAttribute === "true",
    animatedIndicator:
      Number(presentation.equalizerCount || 0) >= 1 &&
      Number(presentation.visibleEqualizerCount || 0) >= 1,
    sameSpotifyAsset: Boolean(
      referenceAsset &&
      (presentation.equalizerSources || []).some((uri) =>
        String(uri || "").includes(referenceAsset)
      )
    ),
    noReplacementSurface:
      Number(presentation.studifyOwnedSurfaceCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosOfflineNativePlayingPresentationMatchesReference",
    expected: "the exact Offline playing row uses the same Spotify equalizer asset and selected-row contract as the online reference",
    checks,
    mismatches,
    observed: {
      equalizerCount: Number(presentation.equalizerCount || 0),
      visibleEqualizerCount:
        Number(presentation.visibleEqualizerCount || 0),
      rowSelected: presentation.ariaSelected,
      playingAttribute: presentation.playingAttribute
    }
  };
}

export function evaluateNativePlayingPresentationHover(
  bundle,
  expectedIndex,
  hoveredIndex
) {
  const state = bundle && bundle.state || {};
  const presentation = bundle && bundle.presentation || {};
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    exactHoveredTrack:
      Number(hoveredIndex) === Number(expectedIndex),
    activeRowFound: presentation.rowFound === true,
    pauseAffordance:
      Number(presentation.pauseControlCount || 0) >= 1 &&
      Number(presentation.visiblePauseControlCount || 0) >= 1 &&
      (presentation.pauseLabels || []).some((label) =>
        /\bpause\b/i.test(String(label || ""))
      ),
    spotifyEqualizerStillPresent:
      Number(presentation.equalizerCount || 0) >= 1,
    noReplacementSurface:
      Number(presentation.studifyOwnedSurfaceCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosNativePlayingPresentationHoverExact",
    expected: "real pointer hover over the exact Offline active row exposes Spotify's native Pause affordance while its equalizer asset remains mounted",
    checks,
    mismatches
  };
}

export function evaluatePlaylistOrigin(bundle, step = {}) {
  const state = bundle && bundle.state || {};
  const plan = bundle && bundle.plan || {};
  const adapter = bundle && bundle.adapter || {};
  const connect = bundle && bundle.connect || {};
  const player = bundle && bundle.player || {};
  const presentation = bundle && bundle.presentation || {};
  const origin = bundle && bundle.origin || {};
  const expectedUri = String(step.expectedLogicalPlaylistUri || "");
  const expectedName = normalizeText(
    step.expectedLogicalPlaylistName || ""
  );
  const transportContextUri = String(
    step.expectedTransportContextUri ||
    "spotify:internal:local-files"
  );
  const forbidden = normalizeText(
    step.forbiddenVisibleOriginLabel || ""
  );
  const planTracks = Array.isArray(plan.tracks)
    ? plan.tracks
    : [];
  const expectedQueue = sanitizeUriList(
    Array.isArray(plan.queueSourceUris) &&
      plan.queueSourceUris.length
      ? plan.queueSourceUris
      : planTracks.map((track) => track && track.sourceUri)
  );
  const adapterQueue = sanitizeUriList(adapter.queueSourceUris);
  const preparedLocalUris = planTracks.map((track) =>
    String(track && track.localUri || "")
  ).filter((uri) => /^spotify:local(?::|$)/.test(uri));
  const currentPreparedTrack = planTracks.find((track) =>
    String(track && track.localUri || "") ===
      String(player.uri || "")
  ) || null;
  const activeSourceUri = canonicalTrackUri(
    adapter.activeSourceTrackUri
  );
  const ownerToken = connect.localOwnerToken || {};
  const ownerAllowedLocalUris = Array.isArray(
    ownerToken.allowedLocalUris
  )
    ? ownerToken.allowedLocalUris.map(String)
    : [];
  const nativeTitles = (Array.isArray(origin.titles)
    ? origin.titles
    : []).filter((title) =>
    title &&
    title.tagName === "h1" &&
    title.spotifyOwned === true &&
    title.replacementAncestor !== true
  );
  const matchingTitles = nativeTitles.filter((title) =>
    normalizeText(title.text || "") === expectedName
  );
  const checks = {
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    logicalPlaylist:
      adapter.activePlaylistUri === expectedUri &&
      adapter.currentPlaylistUri === expectedUri,
    genuineTransportContext:
      player.contextUri === transportContextUri,
    localFilesListContext:
      String(player.contextUrl || "") === "",
    genuineLocalFilePlaying:
      /^spotify:local(?::|$)/.test(String(player.uri || "")) &&
      player.playing === true,
    preparedTrackIdentity:
      Boolean(
        currentPreparedTrack &&
        String(adapter.activeLocalUri || "") ===
          String(player.uri || "") &&
        canonicalTrackUri(currentPreparedTrack.sourceUri) ===
          activeSourceUri
      ),
    preparedDownloadedQueue:
      expectedQueue.length > 0 &&
      adapterQueue.length === expectedQueue.length &&
      expectedQueue.every((uri, index) =>
        adapterQueue[index] === uri
      ),
    localConnectOwner:
      connect.activeOwner === "local" &&
      connect.settledOwner === "local",
    connectSessionIdentity:
      Boolean(
        player.playbackId &&
        player.sessionId &&
        ownerToken.playbackId === player.playbackId &&
        ownerToken.sessionId === player.sessionId
      ),
    connectTransportIdentity:
      ownerToken.contextUri === transportContextUri &&
      ownerToken.expectedLocalUri === player.uri,
    connectLogicalOrigin:
      ownerToken.sourcePlaylistUri === expectedUri &&
      canonicalTrackUri(ownerToken.sourceTrackUri) ===
        activeSourceUri,
    connectAllowedQueue:
      preparedLocalUris.length > 0 &&
      ownerAllowedLocalUris.length === preparedLocalUris.length &&
      preparedLocalUris.every((uri) =>
        ownerAllowedLocalUris.includes(uri)
      ),
    connectHealthy:
      !String(
        connect.lastFailureReason ||
        connect.failureReason ||
        ""
      ) &&
      !String(adapter.lastActivationFailureReason || "") &&
      !String(adapter.lastFailureReason || ""),
    exactSpotifyOwnedNpvTitle:
      Boolean(expectedName) &&
      matchingTitles.length === 1,
    noVisibleLocalFilesAttribution:
      !forbidden ||
      nativeTitles.every((title) =>
        normalizeText(title.text || "") !== forbidden
      ),
    noReplacementSurface:
      Number(
        state.studifyOwnedReplacementSurfaceCount || 0
      ) === 0 &&
      Number(presentation.studifyOwnedSurfaceCount || 0) === 0 &&
      Number(origin.replacementAncestorCount || 0) === 0 &&
      Number(origin.studifyOwnedSurfaceCount || 0) === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosNativePlaylistOriginContextExact",
    expected: `Spotify's Offline player visibly attributes the genuine Local Files transport to ${step.expectedLogicalPlaylistName}`,
    checks,
    mismatches,
    observed: {
      activePlaylistUri: String(adapter.activePlaylistUri || ""),
      activeSourceTrackUri: String(
        adapter.activeSourceTrackUri || ""
      ),
      playerUri: String(player.uri || ""),
      transportContextUri: String(player.contextUri || ""),
      contextUrl: String(player.contextUrl || ""),
      contextDescription: String(
        player.contextMetadata &&
        player.contextMetadata.context_description || ""
      ),
      preparedQueueSourceUris: expectedQueue,
      adapterQueueSourceUris: adapterQueue,
      connectOwner: String(connect.activeOwner || ""),
      connectSettledOwner: String(connect.settledOwner || ""),
      connectSourcePlaylistUri: String(
        ownerToken.sourcePlaylistUri || ""
      ),
      visibleNpvTitles: nativeTitles.map((title) => ({
        tagName: title.tagName,
        text: String(title.text || ""),
        rootTestId: String(title.rootTestId || ""),
        spotifyOwned: title.spotifyOwned === true
      }))
    }
  };
}

export function evaluatePlaybackConnectOwnershipPreserved(
  baseline,
  state
) {
  const before = baseline && typeof baseline === "object" ? baseline : {};
  const current = state && typeof state === "object" ? state : {};
  const unchangedFields = [
    "studifyConnectActiveOwner",
    "studifyConnectSettledOwner",
    "studifyConnectTransferCount",
    "studifyConnectTransferRequestCount",
    "studifyConnectRemoteTransportCount"
  ];
  const mismatches = unchangedFields.filter((field) =>
    current[field] !== before[field]
  );
  return {
    pass: Boolean(baseline) &&
      current.studifyMode === "offline" &&
      current.navigatorOnline === false &&
      current.studifyOfflineSignalActive === true &&
      before.studifyConnectActiveOwner === "local" &&
      current.studifyConnectActiveOwner === "local" &&
      current.studifyConnectPolicy === "PreserveRemote" &&
      current.studifyConnectHarness === "None" &&
      mismatches.length === 0 &&
      Number(current.studifyLocalFilesPlayRequestCount || 0) ===
        Number(before.studifyLocalFilesPlayRequestCount || 0) + 1 &&
      /^spotify:local(?::|$)/.test(String(
        current.studifyLocalFilesPlayerItemUri || ""
      )),
    assertion: "playbackConnectOwnershipPreserved",
    expected: "one genuine local row playback request keeps the existing local Connect owner and performs no transfer or remote transport",
    mismatches
  };
}

function evaluateCompleteNativeLibrarySelection(
  context,
  step,
  state
) {
  const snapshots = context.librarySelectionSnapshots || {};
  const beforeLabel = String(
    step.beforeLabel || "before-offline"
  );
  const afterLabel = String(
    step.afterLabel || "after-offline"
  );
  const beforeSnapshotCaptured =
    Object.prototype.hasOwnProperty.call(
      snapshots,
      beforeLabel
    ) &&
    Boolean(
      snapshots[beforeLabel] &&
      typeof snapshots[beforeLabel] === "object" &&
      !Array.isArray(snapshots[beforeLabel])
    );
  const afterSnapshotCaptured =
    Object.prototype.hasOwnProperty.call(
      snapshots,
      afterLabel
    ) &&
    Boolean(
      snapshots[afterLabel] &&
      typeof snapshots[afterLabel] === "object" &&
      !Array.isArray(snapshots[afterLabel])
    );
  const before = beforeSnapshotCaptured
    ? snapshots[beforeLabel]
    : {};
  const after = afterSnapshotCaptured
    ? snapshots[afterLabel]
    : {};
  const beforeIdentitySetCaptured =
    beforeSnapshotCaptured &&
    Array.isArray(before.visibleUris);
  const afterIdentitySetCaptured =
    afterSnapshotCaptured &&
    Array.isArray(after.visibleUris);
  const beforeUris = Array.isArray(before.visibleUris)
    ? before.visibleUris
    : [];
  const afterUris = Array.isArray(after.visibleUris)
    ? after.visibleUris
    : [];
  const missing = beforeUris.filter(
    (uri) => !afterUris.includes(uri)
  );
  const unexpected = afterUris.filter(
    (uri) => !beforeUris.includes(uri)
  );
  const currentFilters = Array.isArray(
    state.studifyLibrarySelectionCurrentFilters
  )
    ? state.studifyLibrarySelectionCurrentFilters
    : [];
  const evidenceChecks = {
    beforeSnapshotCaptured,
    afterSnapshotCaptured,
    beforeIdentitySetCaptured,
    afterIdentitySetCaptured,
    fullScope:
      before.scope === "all-playlist-identities" &&
      after.scope === "all-playlist-identities",
    completeCatalogs:
      before.completeCatalogCaptured === true &&
      after.completeCatalogCaptured === true,
    nonEmptyIdentitySet: beforeUris.length > 0
  };
  const checks = {
    ...evidenceChecks,
    offlineFirst:
      state.studifyMode === "offline" &&
      state.navigatorOnline === false &&
      state.studifyOfflineSignalActive === true,
    exactIdentitySet:
      missing.length ===
        Number(step.expectedMissingCount || 0) &&
      unexpected.length === 0,
    noDownloadedFilter:
      before.downloadedSelected !== true &&
      after.downloadedSelected !== true &&
      currentFilters.every(
        (label) =>
          String(label || "").toLowerCase() !==
          "downloaded"
      ),
    guardReady:
      state.studifyLibrarySelectionGuardInstalled === true,
    guardReportsNoMissing:
      Array.isArray(
        state.studifyLibrarySelectionMissingAfterOfflineUris
      ) &&
      state.studifyLibrarySelectionMissingAfterOfflineUris
        .length === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  const infrastructureMismatches = Object.entries(
    evidenceChecks
  )
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    infrastructureFailure:
      infrastructureMismatches.length > 0,
    assertion: "studifyNativeLibrarySelectionPreserved",
    expected: "the complete pre-Offline Spotify playlist identity set remains present after Offline entry with no transition-added Downloaded filter",
    checks,
    mismatches,
    infrastructureMismatches,
    observed: {
      beforeLabel,
      afterLabel,
      beforeCount: beforeUris.length,
      afterCount: afterUris.length,
      beforeMountedCount: Number(
        before.mountedUris &&
        before.mountedUris.length || 0
      ),
      afterMountedCount: Number(
        after.mountedUris &&
        after.mountedUris.length || 0
      ),
      missing,
      unexpected
    }
  };
}

export function evaluateCompleteMacNativeLibraryCatalogPreserved(
  context,
  step
) {
  const catalogs = context.nativeLibraryCatalogs || {};
  const before = catalogs[
    String(step.beforeLabel || "before-offline")
  ] || {};
  const after = catalogs[
    String(step.afterLabel || "after-offline")
  ] || {};
  const beforeUris = Array.from(new Set(
    Array.isArray(before.uris) ? before.uris : []
  )).sort();
  const afterUris = Array.from(new Set(
    Array.isArray(after.uris) ? after.uris : []
  )).sort();
  const missing = beforeUris.filter(
    (uri) => !afterUris.includes(uri)
  );
  const unexpected = afterUris.filter(
    (uri) => !beforeUris.includes(uri)
  );
  const checks = {
    beforeComplete:
      before.complete === true &&
      before.completeStatus === "complete",
    afterComplete:
      after.complete === true &&
      after.completeStatus === "complete",
    nonEmptyIdentitySet: beforeUris.length > 0,
    exactIdentitySet:
      missing.length === 0 &&
      unexpected.length === 0
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "studifyNativeLibraryPreserved",
    expected: "the complete Mac native library identity set is unchanged",
    checks,
    mismatches,
    observed: {
      beforeCount: beforeUris.length,
      afterCount: afterUris.length,
      beforeExpectedSetSize: Number(
        before.expectedSetSize || 0
      ),
      afterExpectedSetSize: Number(
        after.expectedSetSize || 0
      ),
      missing,
      unexpected
    }
  };
}

export function evaluateMacOnlineTrafficRestored(
  report = {}
) {
  const connectivity = report.connectivity || {};
  const requestChecks =
    connectivity.requestBlockingChecks || {};
  const navigatorState = connectivity.navigatorState || {};
  const recovery = report.recovery || {};
  const remoteReachability =
    recovery.remoteReachability || {};
  const checks = {
    onlineMode: connectivity.mode === "online",
    navigatorOnline: navigatorState.online === true,
    simulatedOfflineCleared:
      navigatorState.simulatedOffline === false,
    remotePolicyRestored:
      requestChecks.remotePolicyBlocked === false,
    localhostPolicyPreserved:
      requestChecks.localhostPolicyBlocked === false,
    xpuiShellPolicyPreserved:
      requestChecks.xpuiShellPolicyBlocked === false,
    remoteFetchPolicyRestored:
      requestChecks.remoteFetch &&
      requestChecks.remoteFetch.blocked === false,
    remoteXhrPolicyRestored:
      requestChecks.remoteXhr &&
      requestChecks.remoteXhr.blocked === false,
    remoteWebSocketPolicyRestored:
      requestChecks.remoteWebSocket &&
      requestChecks.remoteWebSocket.blocked === false,
    localhostReached:
      requestChecks.localFetch &&
      requestChecks.localFetch.reachable === true,
    spotifyHttpsProbeAttempted:
      remoteReachability.attempted === true,
    spotifyHttpsProbeReached:
      remoteReachability.reached === true,
    spotifyHttpsProbeNotSkipped:
      remoteReachability.skipped === false,
    spotifyHttpsProbeTarget:
      remoteReachability.host ===
        "api-partner.spotify.com",
    rendererFetchTransport:
      remoteReachability.transport === "renderer-fetch",
    credentiallessNoCors:
      remoteReachability.mode === "no-cors" &&
      remoteReachability.credentials === "omit",
    probeDidNotTimeOut:
      remoteReachability.timedOut === false,
    probeReportedNoError:
      !remoteReachability.error
  };
  const mismatches = Object.entries(checks)
    .filter(([, value]) => value !== true)
    .map(([name]) => name);
  return {
    pass: mismatches.length === 0,
    assertion: "macosOnlineTrafficRestored",
    expected: "Online cleanup restores request policy, localhost, and one real credentialless renderer fetch to Spotify HTTPS",
    checks,
    mismatches,
    observed: {
      mode: connectivity.mode || "",
      navigatorOnline: navigatorState.online,
      remotePolicyBlocked:
        requestChecks.remotePolicyBlocked,
      localhostPolicyBlocked:
        requestChecks.localhostPolicyBlocked,
      xpuiShellPolicyBlocked:
        requestChecks.xpuiShellPolicyBlocked,
      remoteFetchBlocked:
        requestChecks.remoteFetch &&
        requestChecks.remoteFetch.blocked,
      remoteFetchSkipped:
        requestChecks.remoteFetch &&
        requestChecks.remoteFetch.skipped,
      remoteXhrBlocked:
        requestChecks.remoteXhr &&
        requestChecks.remoteXhr.blocked,
      remoteWebSocketBlocked:
        requestChecks.remoteWebSocket &&
        requestChecks.remoteWebSocket.blocked,
      localFetchReachable:
        requestChecks.localFetch &&
        requestChecks.localFetch.reachable,
      remoteReachability: {
        attempted: remoteReachability.attempted,
        reached: remoteReachability.reached,
        skipped: remoteReachability.skipped,
        host: String(remoteReachability.host || ""),
        transport: String(
          remoteReachability.transport || ""
        ),
        mode: String(remoteReachability.mode || ""),
        credentials: String(
          remoteReachability.credentials || ""
        ),
        status: remoteReachability.status,
        responseType: String(
          remoteReachability.responseType || ""
        ),
        timedOut: remoteReachability.timedOut,
        timeoutMs: remoteReachability.timeoutMs,
        durationMs: remoteReachability.durationMs,
        error: String(remoteReachability.error || "")
      }
    }
  };
}

export function createAssertionRegistry(context) {
  const registry = new Map();
  for (const name of SEMANTIC_ASSERTIONS) {
    registry.set(name, (step) => invokeSemanticAssertion(
      context.session,
      name,
      payloadForStep(step),
      step
    ));
  }
  registry.set(
    "studifyNativeLibraryPreserved",
    async (step) =>
      evaluateCompleteMacNativeLibraryCatalogPreserved(
        context,
        step
      )
  );
  for (const [name, semanticName] of SEMANTIC_ASSERTION_ALIASES) {
    registry.set(name, async (step) => {
      const payload = payloadForStep(step);
      if (Object.prototype.hasOwnProperty.call(
        step,
        "expectedPreparedOffset"
      )) {
        payload.trackIndex = Number(step.expectedPreparedOffset);
      }
      const result = await invokeSemanticAssertion(
        context.session,
        semanticName,
        payload,
        step
      );
      const offlineFirst =
        result.state &&
        result.state.studifyMode === "offline" &&
        result.state.navigatorOnline === false &&
        result.state.studifyOfflineSignalActive === true;
      return {
        ...result,
        pass: result.pass === true && offlineFirst,
        assertion: name,
        offlineFirst
      };
    });
  }

  registry.set("spotifyPlaylistTitleMatches", (step) => {
    const active = context.activeProfilePlaylist || {};
    return invokeSemanticAssertion(
      context.session,
      "spotifyPlaylistTitleMatches",
      {
        ...payloadForStep(step),
        playlistName: String(
          step.playlistName || step.playlist ||
          active.name || ""
        )
      },
      step
    );
  });

  registry.set("runnerReady", async () => ({
    pass: Boolean(context.runtimeReadiness && context.runtimeReadiness.ok),
    assertion: "runnerReady",
    expected: "one Spotify target has the exact helper fingerprint and required native runtime globals",
    state: context.runtimeReadiness
  }));

  registry.set("connectOwnershipUnchanged", (step) => pollCustom(context, step, (state) => {
    const baseline = context.baseline || {};
    const mismatches = compareNeutralState(baseline, state, false);
    return {
      pass: Boolean(context.baseline) && mismatches.length === 0,
      assertion: "connectOwnershipUnchanged",
      expected: "Offline entry preserves Connect ownership and performs no transfer or local playback mutation",
      mismatches
    };
  }));

  registry.set("playbackConnectOwnershipPreserved", (step) =>
    pollCustom(context, step, (state) =>
      evaluatePlaybackConnectOwnershipPreserved(
        context.playbackBaseline,
        state
      )
    )
  );

  registry.set("onlineRecoveryNeutral", (step) => pollCustom(context, step, (state) => {
    const baseline = context.baseline || {};
    const mismatches = compareNeutralState(baseline, state, true);
    const expectedOnlineEvents = Number(baseline.studifyNativeOnlineEventCount || 0) + 1;
    return {
      pass: Boolean(context.baseline) &&
        state.studifyMode === "online" &&
        state.navigatorOnline === true &&
        state.studifyNativeOnlineEventCount === expectedOnlineEvents &&
        mismatches.length === 0,
      assertion: "onlineRecoveryNeutral",
      expected: "one native online event restores traffic without changing route, queue, playback, or Connect ownership",
      expectedOnlineEvents,
      observedOnlineEvents: state.studifyNativeOnlineEventCount,
      mismatches
    };
  }));

  registry.set("offlineStateRemainsStable", async (step) => {
    const result = await observeStableState(
      () => snapshotSemanticState(context.session),
      (state) => state.studifyMode === "offline" &&
        state.navigatorOnline === false &&
        state.studifyOfflineSignalActive === true,
      {
        durationMs: Number(step.durationMs || 3_000),
        intervalMs: Number(step.intervalMs || 250)
      }
    );
    return {
      ...result,
      assertion: "offlineStateRemainsStable",
      expected: `Offline mode remains continuously active for at least ${Number(step.durationMs || 3_000)}ms before deliberate online recovery`
    };
  });

  registry.set("downloadedPlaylistRowsClassified", (step) =>
    pollCustom(context, step, (state) =>
      evaluateDownloadedPlaylistRowsClassified(state, step)
    )
  );

  registry.set(
    "studifyNativeOfflineDownloadedRowsVisible",
    (step) => pollCustom(context, step, (state) =>
      evaluateMacDownloadedPlaylistRowsVisible(state, step)
    )
  );

  registry.set("macosDownloadedPlaylistRowsVisible", (step) =>
    pollCustom(context, step, (state) =>
      evaluateMacDownloadedPlaylistRowsVisible(state, step)
    )
  );

  registry.set(
    "studifyNativeLibrarySelectionPreserved",
    (step) => pollCustom(context, step, (state) =>
      evaluateCompleteNativeLibrarySelection(
        context,
        step,
        state
      )
    )
  );

  registry.set("studifyNativeLibraryEntriesRestored", async (step) => {
    const state = await snapshotSemanticState(context.session);
    const preserved = evaluateCompleteNativeLibrarySelection(
      context,
      step,
      state
    );
    const exercise = context.librarySelectionExercise || {};
    const records = Array.isArray(exercise.records)
      ? exercise.records
      : [];
    const expectedCount = Number(exercise.expectedCount || 0);
    const exactExercise = expectedCount > 0 &&
      records.length === expectedCount &&
      Number(exercise.selectedCount || 0) === expectedCount &&
      records.every((record) =>
        record.success === true &&
        /^cdp-coordinate-pointer/.test(String(record.input || ""))
      );
    return {
      ...preserved,
      pass: preserved.pass === true && exactExercise,
      assertion: "studifyNativeLibraryEntriesRestored",
      expected: "every pre-Offline Spotify library identity remains present and is actually selected once with real pointer input while Offline",
      exercise: {
        expectedCount,
        attemptedCount: records.length,
        selectedCount: Number(exercise.selectedCount || 0),
        exactRealPointerExercise: exactExercise
      }
    };
  });

  registry.set(
    "macosPreparedNativeLocalExactPlayback",
    (step) => pollMacPreparedPlayback(
      context,
      step,
      evaluateMacPreparedNativeLocalExactPlayback
    )
  );

  registry.set(
    "macosPreparedNativeLocalHeaderPlaybackPaused",
    (step) => pollMacPreparedPlayback(
      context,
      step,
      evaluateMacPreparedNativeLocalHeaderPlaybackPaused
    )
  );

  registry.set(
    "macosPreparedNativeLocalHeaderPlaybackResumed",
    (step) => pollMacPreparedPlayback(
      context,
      step,
      (bundle, payload) =>
        evaluateMacPreparedNativeLocalTransport(
          bundle,
          payload,
          {
            playing: true,
            requireHeader: true,
            assertion:
              "macosPreparedNativeLocalHeaderPlaybackResumed"
          }
        )
    )
  );

  registry.set(
    "macosPreparedNativeLocalExactPaused",
    (step) => pollMacPreparedPlayback(
      context,
      step,
      (bundle, payload) =>
        evaluateMacPreparedNativeLocalTransport(
          bundle,
          payload,
          {
            playing: false,
            assertion: "macosPreparedNativeLocalExactPaused"
          }
        )
    )
  );

  registry.set(
    "macosPreparedNativeLocalExactResumed",
    (step) => pollMacPreparedPlayback(
      context,
      step,
      (bundle, payload) =>
        evaluateMacPreparedNativeLocalTransport(
          bundle,
          payload,
          {
            playing: true,
            assertion: "macosPreparedNativeLocalExactResumed"
          }
        )
    )
  );

  registry.set(
    "macosNativePostNextRowSelectionReliable",
    (step) => pollCustom(context, step, (state) =>
      evaluateMacPostNextRowSelection(
        context.interactionTrace,
        step,
        state
      )
    )
  );

  registry.set(
    "macosNativeSkipLatencyProfileSatisfied",
    (step) => pollCustom(context, step, (state) =>
      evaluateMacSkipLatencyTrace(
        context.interactionTrace,
        step,
        state
      )
    )
  );

  registry.set(
    "macosNativeSkipEventBurstBounded",
    (step) => pollCustom(context, step, (state) =>
      evaluateMacSkipEventBurst(
        context.interactionTrace,
        step,
        state
      )
    )
  );

  registry.set("macosNativeControlTransitionResponsive", (step) =>
    pollCustom(context, step, (state) => {
      const baseline = context.nativeInteractionBaseline || {};
      const action = context.lastNativeControlAction || {};
      const elapsedMs = Math.max(
        0,
        Date.now() - Number(action.startedAt || baseline.startedAt || 0)
      );
      const maximumTransitionMs = Number(
        step.maximumTransitionMs || 1_500
      );
      const expectedLabel = String(step.label || "");
      const checks = {
        offlineFirst:
          state.studifyMode === "offline" &&
          state.navigatorOnline === false &&
          state.studifyOfflineSignalActive === true,
        baselineMatches:
          Boolean(baseline.startedAt) &&
          (!expectedLabel || baseline.label === expectedLabel),
        actionOccurredAfterBaseline:
          Number(action.startedAt || 0) >=
          Number(baseline.startedAt || 0),
        realPointer:
          /^cdp-coordinate-pointer/.test(
            String(action.pointerInput || "")
          ),
        latencyBounded: elapsedMs <= maximumTransitionMs
      };
      const mismatches = Object.entries(checks)
        .filter(([, value]) => value !== true)
        .map(([name]) => name);
      return {
        pass: mismatches.length === 0,
        assertion: "macosNativeControlTransitionResponsive",
        expected: `the named Offline Spotify-native transition settles through real pointer input within ${maximumTransitionMs}ms`,
        checks,
        mismatches,
        observed: {
          label: baseline.label || "",
          control: action.control || "",
          elapsedMs,
          maximumTransitionMs
        }
      };
    })
  );

  registry.set(
    "macosNativeRepeatContextNaturallyWrapped",
    (step) => pollMacRuntime(context, step, (bundle) => {
      bundle.naturalEndBaseline =
        context.naturalEndBaselines &&
        context.naturalEndBaselines[
          String(step.baselineLabel || "")
        ] || null;
      return evaluateNaturalRepeat(bundle, step, "context");
    })
  );

  registry.set(
    "spotifyRepeatOwnerPrecondition",
    (step) => pollRepeatOwner(context, step, (snapshot) => {
      const result = evaluateRepeatOwnerPrecondition(
        snapshot,
        step
      );
      if (result.pass) {
        const label = String(
          step.snapshotLabel || "repeat-owner-precondition"
        );
        context.repeatOwnerSnapshots =
          context.repeatOwnerSnapshots || {};
        context.repeatOwnerSnapshots[label] = snapshot;
      }
      return result;
    })
  );

  registry.set(
    "spotifyOwnerRepeatStateReached",
    (step) => pollRepeatOwner(context, step, (snapshot) => {
      const label = String(
        step.baselineLabel || "repeat-owner-precondition"
      );
      const baseline = context.repeatOwnerSnapshots &&
        context.repeatOwnerSnapshots[label];
      if (!baseline) {
        return {
          pass: false,
          infrastructureFailure: true,
          assertion: "spotifyOwnerRepeatStateReached",
          expected: `captured repeat-owner baseline ${label}`,
          mismatches: ["baselineAvailable"]
        };
      }
      return evaluateRepeatOwnerState(
        snapshot,
        baseline,
        context.lastNativeRepeatAction,
        step
      );
    })
  );

  registry.set(
    "spotifyOwnerRepeatNaturalEnd",
    async (step) => {
      const label = String(
        step.baselineLabel || "repeat-owner-natural-end"
      );
      const observation =
        context.repeatOwnerNaturalEndObservations &&
        context.repeatOwnerNaturalEndObservations[label];
      if (!observation) {
        return {
          pass: false,
          infrastructureFailure: true,
          assertion: "spotifyOwnerRepeatNaturalEnd",
          expected: `captured repeat-owner natural-end observation ${label}`,
          mismatches: ["observationAvailable"]
        };
      }
      return evaluateRepeatOwnerNaturalEnd(
        observation.baseline,
        observation.after,
        {
          ...step,
          samples: observation.samples
        }
      );
    }
  );

  registry.set(
    "spotifyOwnerRepeatExactEndpoint",
    async (step) => {
      const label = String(
        step.baselineLabel || "repeat-owner-exact-endpoint"
      );
      const observation =
        context.repeatOwnerNaturalEndObservations &&
        context.repeatOwnerNaturalEndObservations[label];
      if (!observation) {
        return {
          pass: false,
          infrastructureFailure: true,
          assertion: "spotifyOwnerRepeatExactEndpoint",
          expected:
            `captured repeat-owner exact-endpoint observation ${label}`,
          mismatches: ["observationAvailable"]
        };
      }
      return evaluateRepeatOwnerExactEndpoint(
        observation.baseline,
        observation.after,
        {
          ...step,
          pointer: observation.pointer,
          samples: observation.samples
        }
      );
    }
  );

  registry.set(
    "spotifyRepeatOwnerRestored",
    async (step) => {
      const label = String(
        step.baselineLabel || "repeat-owner-precondition"
      );
      const baseline = context.repeatOwnerSnapshots &&
        context.repeatOwnerSnapshots[label];
      const action = context.repeatOwnerRestorationActions &&
        context.repeatOwnerRestorationActions[label];
      if (!baseline || !action) {
        return {
          pass: false,
          infrastructureFailure: true,
          assertion: "spotifyRepeatOwnerRestored",
          expected:
            `captured Repeat baseline and restoration action ${label}`,
          mismatches: [
            ...(!baseline ? ["baselineAvailable"] : []),
            ...(!action ? ["restorationActionAvailable"] : [])
          ]
        };
      }
      let snapshot = null;
      const verdict = await pollRepeatOwner(
        context,
        step,
        (current) => {
          snapshot = current;
          return evaluateRepeatOwnerRestoration(
            current,
            baseline,
            action,
            step
          );
        }
      );
      let evidence = "";
      if (
        context.artifacts &&
        typeof context.artifacts.writeJson === "function"
      ) {
        evidence = context.artifacts.writeJson(
          String(step.file || "repeat-owner-cleanup.json"),
          {
            schemaVersion: 1,
            flowId: String(context.flow && context.flow.id || ""),
            diagnostic: "repeat-owner-cleanup",
            baselineLabel: label,
            baseline,
            action,
            snapshot,
            verdict
          }
        );
      }
      return { ...verdict, evidence };
    }
  );

  registry.set(
    "macosNativeRepeatDisabled",
    (step) => pollMacRuntime(context, step, (bundle) =>
      evaluateMacNativeRepeatState(
        bundle,
        step,
        context.lastNativeRepeatAction,
        "off",
        { assertion: "macosNativeRepeatDisabled" }
      )
    )
  );

  registry.set(
    "macosNativeRepeatContextEnabled",
    (step) => pollMacRuntime(context, step, (bundle) =>
      evaluateMacNativeRepeatState(
        bundle,
        step,
        context.lastNativeRepeatAction,
        "context",
        { assertion: "macosNativeRepeatContextEnabled" }
      )
    )
  );

  registry.set(
    "macosNativeRepeatOneEnabled",
    (step) => pollMacRuntime(context, step, (bundle) =>
      evaluateMacNativeRepeatState(
        bundle,
        step,
        context.lastNativeRepeatAction,
        "one",
        { assertion: "macosNativeRepeatOneEnabled" }
      )
    )
  );

  registry.set(
    "macosNativeQueueAtPreparedEnd",
    (step) => pollMacRuntime(context, step, (bundle) =>
      evaluateMacNativeQueueAtPreparedEnd(
        bundle,
        step,
        context.queueEndAdvance
      )
    )
  );

  registry.set(
    "macosNativeBottomQueueAdvanced",
    (step) => pollMacRuntime(context, step, (bundle) =>
      evaluateMacNativeQueueNavigation(
        bundle,
        step,
        context.lastNativeControlAction,
        {
          assertion: "macosNativeBottomQueueAdvanced",
          control: "next"
        }
      )
    )
  );

  registry.set(
    "macosNativeBottomQueueReturned",
    (step) => pollMacRuntime(context, step, (bundle) =>
      evaluateMacNativeQueueNavigation(
        bundle,
        step,
        context.lastNativeControlAction,
        {
          assertion: "macosNativeBottomQueueReturned",
          control: "previous"
        }
      )
    )
  );

  registry.set(
    "macosNativeShuffleEnabled",
    (step) => pollMacRuntime(context, step, (bundle) =>
      evaluateMacNativeShuffleState(
        bundle,
        step,
        context.lastNativeControlAction,
        "on",
        {
          assertion: "macosNativeShuffleEnabled",
          control: "shuffle"
        }
      )
    )
  );

  registry.set(
    "macosNativeShuffleQueueRemainsDownloaded",
    (step) => pollMacRuntime(context, step, (bundle) =>
      evaluateMacNativeShuffleState(
        bundle,
        step,
        context.lastNativeControlAction,
        "on",
        {
          assertion: "macosNativeShuffleQueueRemainsDownloaded",
          control: "next"
        }
      )
    )
  );

  registry.set(
    "macosNativeShuffleDisabled",
    (step) => pollMacRuntime(context, step, (bundle) =>
      evaluateMacNativeShuffleState(
        bundle,
        step,
        context.lastNativeControlAction,
        "off",
        {
          assertion: "macosNativeShuffleDisabled",
          control: "shuffle"
        }
      )
    )
  );

  registry.set(
    "macosNativeRepeatOneNaturallyRestarted",
    (step) => pollMacRuntime(context, step, (bundle) => {
      bundle.naturalEndBaseline =
        context.naturalEndBaselines &&
        context.naturalEndBaselines[
          String(step.baselineLabel || "")
        ] || null;
      return evaluateNaturalRepeat(bundle, step, "one");
    })
  );

  registry.set(
    "macosNativeRepeatOneExactEndpointRestarted",
    (step) => pollMacRuntime(context, step, (bundle) => {
      bundle.naturalEndBaseline =
        context.naturalEndBaselines &&
        context.naturalEndBaselines[
          String(step.baselineLabel || "")
        ] || null;
      return evaluateExactEndpointRepeat(
        bundle,
        step,
        context.lastNativeProgressDrag
      );
    })
  );

  registry.set(
    "macosOnlineNativePlayingPresentationReferenceReady",
    async () => evaluateOnlinePresentationReference(
      context.onlinePlayingPresentationReference
    )
  );

  registry.set(
    "macosOfflineNativePlayingPresentationMatchesReference",
    (step) => {
      const trackIndex = Number.isInteger(
        context.lastPreparedNativeLocalTrackIndex
      )
        ? context.lastPreparedNativeLocalTrackIndex
        : Number(step.trackIndex || 0);
      return pollMacRuntime(
        context,
        { ...step, trackIndex },
        (bundle) =>
      evaluateOfflinePresentation(
        bundle,
        context.onlinePlayingPresentationReference
      )
      );
    }
  );

  registry.set(
    "macosNativePlayingPresentationHoverExact",
    (step) => {
      const expectedIndex = Number.isInteger(
        context.lastPreparedNativeLocalTrackIndex
      )
        ? context.lastPreparedNativeLocalTrackIndex
        : Number(step.trackIndex || 0);
      return pollMacRuntime(
        context,
        { ...step, trackIndex: expectedIndex },
        (bundle) => evaluateNativePlayingPresentationHover(
          bundle,
          expectedIndex,
          context.lastHoveredPreparedTrackIndex
        )
      );
    }
  );

  registry.set(
    "macosNativePlaylistOriginContextExact",
    (step) => pollMacRuntime(context, step, (bundle) => {
      const result = evaluatePlaylistOrigin(bundle, step);
      context.lastOriginContext = result.observed;
      return result;
    })
  );

  registry.set("macosOnlineRecoveryStatePreserved", (step) =>
    pollCustom(context, step, (state) => {
      const baseline = context.baseline || {};
      const fields = [
        "currentRoute",
        "studifyLocalFilesActiveQueueFingerprint",
        "studifyLocalFilesPlayerItemUri",
        "studifyLocalFilesPlayerIsPlaying",
        "studifyConnectActiveOwner",
        "studifyLocalFilesPlayRequestCount",
        "studifyLocalFilesPauseRequestCount",
        "studifyLocalFilesResumeRequestCount"
      ];
      const mismatches = fields.filter((field) =>
        state[field] !== baseline[field]
      );
      return {
        pass: Boolean(context.baseline) &&
          state.studifyMode === "online" &&
          state.navigatorOnline === true &&
          mismatches.length === 0,
        assertion: "macosOnlineRecoveryStatePreserved",
        expected: "deliberate Online recovery preserves the exact route, genuine local queue item, playback state, Connect owner, and transport counts",
        mismatches
      };
    })
  );

  registry.set("macosOnlineTrafficRestored", async () =>
    evaluateMacOnlineTrafficRestored(
      context.onlineRecoveryReport || {}
    )
  );

  registry.set("downloadedPlaylistPresentationDriftDiagnosed", async (step) =>
    evaluatePlaylistPresentationDriftDiagnosis(
      context.playlistPresentationDiagnostic,
      step
    )
  );

  registry.set("downloadedPlaylistPresentationRestored", async (step) =>
    evaluatePlaylistPresentationRestored(
      context.playlistPresentationDiagnostic,
      step
    )
  );

  return registry;
}

export async function executeAssertionStep(registry, step) {
  const key = String(step.assert || "");
  const handler = registry.get(key);
  if (!handler) {
    return {
      pass: false,
      infrastructureFailure: true,
      assertion: key,
      expected: `registered macOS assertion named ${key}`
    };
  }
  return handler(step);
}

export { SEMANTIC_ASSERTIONS };
