const DIAGNOSTIC_EXPRESSION = `(() => {
  const ROW_SELECTOR = "[data-studify-native-local-row='true']";
  const PLAYABLE_VALUE = "true";
  const LEGACY_DISABLED_CLASS = "main-trackList-disabled";
  const PRESENTATION_SELECTOR = [
    ".main-trackList-rowSectionStart > :not([data-encore-id='buttonTertiary'])",
    ".main-trackList-rowSectionIndex > :not([data-encore-id='buttonTertiary'])",
    ".main-trackList-rowSectionVariable > :not([data-encore-id='buttonTertiary'])",
    ".main-trackList-rowSectionEnd > :not([data-encore-id='buttonTertiary'])"
  ].join(",");

  function classTokens(node) {
    return String(node && node.className && (node.className.baseVal || node.className) || "")
      .split(/\\s+/)
      .filter(Boolean);
  }

  function opacity(style) {
    const value = Number(style && style.opacity);
    return Number.isFinite(value) ? value : 1;
  }

  function sheetLabel(sheet) {
    const owner = sheet && sheet.ownerNode;
    if (owner && owner.id) return "#" + owner.id;
    if (!sheet || !sheet.href) return "inline";
    try {
      const url = new URL(sheet.href, location.href);
      const name = url.pathname.split("/").filter(Boolean).pop();
      return name || url.origin;
    }
    catch (_) {
      return "external";
    }
  }

  function collectOpacityRules() {
    const rules = [];
    let accessibleSheetCount = 0;
    let inaccessibleSheetCount = 0;

    function visit(ruleList, sheet, source) {
      for (const rule of Array.from(ruleList || [])) {
        if (rule.cssRules) {
          try { visit(rule.cssRules, sheet, source); }
          catch (_) {}
        }
        if (!rule.selectorText || !rule.style || !rule.style.opacity) continue;
        rules.push({
          selector: String(rule.selectorText),
          opacity: String(rule.style.opacity),
          important: rule.style.getPropertyPriority("opacity") === "important",
          source,
          sheet: sheetLabel(sheet)
        });
      }
    }

    for (const sheet of Array.from(document.styleSheets || [])) {
      const source = sheet && sheet.ownerNode &&
        sheet.ownerNode.id === "studify-native-local-files-style"
        ? "studify"
        : "spotify";
      try {
        visit(sheet.cssRules, sheet, source);
        accessibleSheetCount += 1;
      }
      catch (_) {
        inaccessibleSheetCount += 1;
      }
    }
    return { rules, accessibleSheetCount, inaccessibleSheetCount };
  }

  function matches(node, selector) {
    try { return Boolean(node && node.matches(selector)); }
    catch (_) { return false; }
  }

  const stylesheetProbe = collectOpacityRules();
  const opacityRules = stylesheetProbe.rules;
  const rows = Array.from(document.querySelectorAll(ROW_SELECTOR));
  const playableRows = rows.filter((row) =>
    row.getAttribute("data-studify-native-local-playable") === PLAYABLE_VALUE
  );
  const unavailableRows = rows.filter((row) =>
    row.getAttribute("data-studify-native-local-playable") !== PLAYABLE_VALUE
  );
  const studifyStyle = document.getElementById("studify-native-local-files-style");
  const adapterState = window.__studifyNativeLocalFiles &&
    typeof window.__studifyNativeLocalFiles.getState === "function"
    ? window.__studifyNativeLocalFiles.getState()
    : {};
  const currentRoute = String(
    window.Spicetify &&
    window.Spicetify.Platform &&
    window.Spicetify.Platform.History &&
    window.Spicetify.Platform.History.location &&
    (window.Spicetify.Platform.History.location.pathname ||
      window.Spicetify.Platform.History.location.href) ||
    location.pathname ||
    location.href
  );

  function canonicalPlaylistUri(value) {
    const text = String(value || "");
    const direct = text.match(/^spotify:playlist:([A-Za-z0-9]+)$/i);
    if (direct) return "spotify:playlist:" + direct[1];
    const route = text.match(/\\/playlist\\/([A-Za-z0-9]+)/i);
    return route ? "spotify:playlist:" + route[1] : "";
  }

  function canonicalTrackUri(reference) {
    const value = typeof reference === "string"
      ? reference
      : reference && (reference.uri || reference.songKey || reference.id);
    const match = String(value || "").match(
      /^(?:spotify:track:|https?:\\/\\/open\\.spotify\\.com\\/track\\/)([A-Za-z0-9]+)/i
    );
    return match ? "spotify:track:" + match[1] : "";
  }

  function readSchemaPlaylist() {
    let cache = null;
    try {
      const raw = localStorage.getItem("studify.playlistDownloadCache.v1");
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.schemaVersion === 3) cache = parsed;
    }
    catch (_) {}
    if (!cache) {
      try {
        const backend = window.__studifyBackendClient;
        const library = backend && typeof backend.getLibrary === "function"
          ? backend.getLibrary()
          : null;
        if (library && library.schemaVersion === 3) cache = library;
      }
      catch (_) {}
    }
    const playlistUri = canonicalPlaylistUri(currentRoute);
    const entries = Object.entries(cache && cache.playlists || {});
    const entry = entries.find(([key, playlist]) =>
      canonicalPlaylistUri(playlist && playlist.uri || key) === playlistUri
    );
    const references = entry && Array.isArray(entry[1] && entry[1].tracks)
      ? entry[1].tracks
      : [];
    const sourceUris = references.map(canonicalTrackUri).filter(Boolean);
    const validatedSources = new Set(
      (Array.isArray(adapterState.validatedMappings)
        ? adapterState.validatedMappings
        : []
      ).map((mapping) => String(mapping && mapping.sourceUri || ""))
    );
    const validatedPlayableSourceUris = sourceUris.filter((uri) =>
      validatedSources.has(uri)
    );
    return {
      playlistUri,
      trackCount: sourceUris.length,
      validatedPlayableCount: validatedPlayableSourceUris.length,
      unavailableCount: Math.max(
        0,
        sourceUris.length - validatedPlayableSourceUris.length
      ),
      validatedPlayableSourceUris
    };
  }

  const schemaPlaylist = readSchemaPlaylist();

  function matchingRules(node) {
    return opacityRules.filter((rule) => matches(node, rule.selector));
  }

  function nodeDiagnostic(node) {
    const style = getComputedStyle(node);
    const matchedRules = matchingRules(node);
    const enhancedRow = node.closest(ROW_SELECTOR);
    const ancestorPath = [];
    let ancestor = node.parentElement;
    while (ancestor) {
      ancestorPath.push({
        tag: String(ancestor.tagName || "").toLowerCase(),
        classes: classTokens(ancestor)
      });
      if (ancestor === enhancedRow) break;
      ancestor = ancestor.parentElement;
    }
    return {
      tag: String(node.tagName || "").toLowerCase(),
      semanticClasses: classTokens(node).filter((token) =>
        token.startsWith("main-trackList-")
      ),
      allClasses: classTokens(node),
      computedOpacity: opacity(style),
      visibility: String(style.visibility || ""),
      display: String(style.display || ""),
      pointerEvents: String(style.pointerEvents || ""),
      ancestorPath,
      matchedOpacityRules: matchedRules
    };
  }

  const rowDiagnostics = playableRows.map((row) => {
    const descendants = Array.from(row.querySelectorAll(PRESENTATION_SELECTOR));
    const nodes = descendants.map(nodeDiagnostic);
    const rowRules = matchingRules(row);
    const dimNodes = nodes.filter((node) => node.computedOpacity <= 0.55);
    const spotifyDimRules = nodes.flatMap((node) =>
      node.matchedOpacityRules.filter((rule) =>
        rule.source === "spotify" && Number(rule.opacity) <= 0.55
      )
    );
    const studifyDescendantRules = nodes.flatMap((node) =>
      node.matchedOpacityRules.filter((rule) => rule.source === "studify")
    );
    return {
      sourceTrackUri: String(
        row.getAttribute("data-studify-native-local-source-uri") || ""
      ),
      hasLocalUri: /^spotify:local(?::|$)/.test(String(
        row.getAttribute("data-studify-native-local-uri") || ""
      )),
      mapMethod: String(
        row.getAttribute("data-studify-native-local-map-method") || ""
      ),
      rowClasses: classTokens(row),
      rowComputedOpacity: opacity(getComputedStyle(row)),
      legacyDisabledOnRow: row.classList.contains(LEGACY_DISABLED_CLASS),
      nestedLegacyDisabledCount: row.querySelectorAll(
        "." + LEGACY_DISABLED_CLASS
      ).length,
      presentationDescendantCount: nodes.length,
      dimDescendantCount: dimNodes.length,
      fullyVisible: nodes.length > 0 && nodes.every((node) =>
        node.computedOpacity >= 0.95 &&
        node.visibility !== "hidden" &&
        node.display !== "none"
      ),
      matchedStudifyOuterOpacityRuleCount: rowRules.filter((rule) =>
        rule.source === "studify"
      ).length,
      matchedStudifyDescendantOpacityRuleCount: studifyDescendantRules.length,
      matchedSpotifyDimRuleCount: spotifyDimRules.length,
      descendants: nodes
    };
  });

  const studifyOpacityRules = opacityRules.filter((rule) =>
    rule.source === "studify"
  ).map((rule) => ({
    ...rule,
    matchedPlayableRowCount: playableRows.filter((row) =>
      matches(row, rule.selector)
    ).length,
    matchedPlayableDescendantCount: playableRows.reduce((count, row) =>
      count + Array.from(row.querySelectorAll(PRESENTATION_SELECTOR))
        .filter((node) => matches(node, rule.selector)).length, 0
    )
  }));

  const generatedSpotifyDimSelectors = Array.from(new Set(
    rowDiagnostics.flatMap((row) =>
      row.descendants.flatMap((node) =>
        node.matchedOpacityRules
          .filter((rule) =>
            rule.source === "spotify" && Number(rule.opacity) <= 0.55
          )
          .map((rule) => rule.selector)
      )
    )
  ));

  return {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    route: currentRoute,
    schemaPlaylist,
    studifyStylePresent: Boolean(studifyStyle),
    styleAccess: {
      accessibleSheetCount: stylesheetProbe.accessibleSheetCount,
      inaccessibleSheetCount: stylesheetProbe.inaccessibleSheetCount
    },
    counts: {
      enhancedRowCount: rows.length,
      playableRowCount: playableRows.length,
      unavailableRowCount: unavailableRows.length,
      fullyVisiblePlayableRowCount: rowDiagnostics.filter((row) =>
        row.fullyVisible
      ).length,
      playableRowsWithDimDescendants: rowDiagnostics.filter((row) =>
        row.dimDescendantCount > 0
      ).length,
      playableRowsWithLegacyDisabledClass: rowDiagnostics.filter((row) =>
        row.legacyDisabledOnRow || row.nestedLegacyDisabledCount > 0
      ).length,
      playableRowsWithStudifyOuterOpacityRule: rowDiagnostics.filter((row) =>
        row.matchedStudifyOuterOpacityRuleCount > 0
      ).length,
      playableRowsWithStudifyDescendantOpacityRule: rowDiagnostics.filter((row) =>
        row.matchedStudifyDescendantOpacityRuleCount > 0
      ).length,
      playableRowsWithSpotifyDimRule: rowDiagnostics.filter((row) =>
        row.matchedSpotifyDimRuleCount > 0
      ).length,
      adapterFullyVisiblePlayableRowCount: Number(
        adapterState.fullyVisiblePlayableRowCount || 0
      )
    },
    playableRows: rowDiagnostics,
    studifyOpacityRules,
    generatedSpotifyDimSelectors
  };
})()`;

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function evaluatePlaylistPresentationDriftDiagnosis(
  diagnostic,
  expected = {}
) {
  const report = diagnostic && typeof diagnostic === "object"
    ? diagnostic
    : {};
  const counts = report.counts || {};
  const playableRows = Array.isArray(report.playableRows)
    ? report.playableRows
    : [];
  const schemaPlaylist = report.schemaPlaylist || {};
  const exactPlayable = Object.prototype.hasOwnProperty.call(
    expected,
    "expectedPlayableRows"
  );
  const exactUnavailable = Object.prototype.hasOwnProperty.call(
    expected,
    "expectedUnavailableRows"
  );
  const exactEnhanced = Object.prototype.hasOwnProperty.call(
    expected,
    "expectedEnhancedRows"
  );
  const expectedPlayableRows = number(expected.expectedPlayableRows);
  const expectedUnavailableRows = number(expected.expectedUnavailableRows);
  const expectedEnhancedRows = number(expected.expectedEnhancedRows);
  const minimumPlayableRows = number(
    expected.minimumMountedPlayableRows ||
    expected.minPlayableRows ||
    expectedPlayableRows ||
    1
  );
  const minimumUnavailableRows = number(
    expected.minimumMountedUnavailableRows ||
    expected.minUnavailableRows ||
    expectedUnavailableRows
  );
  const minimumEnhancedRows = number(
    expected.minimumMountedEnhancedRows ||
    expected.minEnhancedRows ||
    expectedEnhancedRows ||
    minimumPlayableRows + minimumUnavailableRows
  );
  const expectedSchemaTrackCount = number(expected.expectedTrackCount);
  const expectedSchemaPlayableRows = number(
    expected.expectedPlaylistPlayableRows
  );
  const expectedSchemaUnavailableRows = number(
    expected.expectedPlaylistUnavailableRows
  );
  const observed = {
    schemaTrackCount: number(schemaPlaylist.trackCount),
    schemaValidatedPlayableRows: number(
      schemaPlaylist.validatedPlayableCount
    ),
    schemaUnavailableRows: number(schemaPlaylist.unavailableCount),
    enhancedRows: number(counts.enhancedRowCount),
    playableRows: number(counts.playableRowCount),
    unavailableRows: number(counts.unavailableRowCount),
    fullyVisiblePlayableRows: number(counts.fullyVisiblePlayableRowCount),
    adapterFullyVisiblePlayableRows: number(
      counts.adapterFullyVisiblePlayableRowCount
    ),
    playableRowsWithDimDescendants: number(
      counts.playableRowsWithDimDescendants
    ),
    playableRowsWithLegacyDisabledClass: number(
      counts.playableRowsWithLegacyDisabledClass
    ),
    playableRowsWithStudifyOuterOpacityRule: number(
      counts.playableRowsWithStudifyOuterOpacityRule
    ),
    playableRowsWithStudifyDescendantOpacityRule: number(
      counts.playableRowsWithStudifyDescendantOpacityRule
    ),
    playableRowsWithSpotifyDimRule: number(
      counts.playableRowsWithSpotifyDimRule
    ),
    generatedSpotifyDimSelectorCount: Array.isArray(
      report.generatedSpotifyDimSelectors
    )
      ? report.generatedSpotifyDimSelectors.length
      : 0
  };
  const identitiesIntact =
    playableRows.length === observed.playableRows &&
    playableRows.length >= minimumPlayableRows &&
    playableRows.every((row) =>
      /^spotify:track:[A-Za-z0-9]+$/.test(String(row.sourceTrackUri || "")) &&
      row.hasLocalUri === true &&
      String(row.mapMethod || "").length > 0
    );
  const descendantsMeasured = playableRows.every((row) =>
    number(row.presentationDescendantCount) > 0 &&
    number(row.dimDescendantCount) > 0
  );

  return {
    pass: report.studifyStylePresent === true &&
      (!expectedSchemaTrackCount ||
        observed.schemaTrackCount === expectedSchemaTrackCount) &&
      (!expectedSchemaPlayableRows ||
        observed.schemaValidatedPlayableRows ===
          expectedSchemaPlayableRows) &&
      (!expectedSchemaUnavailableRows ||
        observed.schemaUnavailableRows ===
          expectedSchemaUnavailableRows) &&
      (exactEnhanced
        ? observed.enhancedRows === expectedEnhancedRows
        : observed.enhancedRows >= minimumEnhancedRows) &&
      (exactPlayable
        ? observed.playableRows === expectedPlayableRows
        : observed.playableRows >= minimumPlayableRows) &&
      (exactUnavailable
        ? observed.unavailableRows === expectedUnavailableRows
        : observed.unavailableRows >= minimumUnavailableRows) &&
      observed.enhancedRows ===
        observed.playableRows + observed.unavailableRows &&
      identitiesIntact &&
      descendantsMeasured &&
      observed.fullyVisiblePlayableRows === 0 &&
      observed.adapterFullyVisiblePlayableRows === 0 &&
      observed.playableRowsWithDimDescendants === observed.playableRows &&
      observed.playableRowsWithLegacyDisabledClass === 0 &&
      observed.playableRowsWithStudifyOuterOpacityRule ===
        observed.playableRows &&
      observed.playableRowsWithStudifyDescendantOpacityRule === 0 &&
      observed.playableRowsWithSpotifyDimRule === observed.playableRows &&
      observed.generatedSpotifyDimSelectorCount > 0,
    assertion: "downloadedPlaylistPresentationDriftDiagnosed",
    expected: "schema/local identities remain intact while Spotify dims every playable row descendant and Studify's legacy-gated descendant opacity rule matches none",
    identitiesIntact,
    descendantsMeasured,
    observed
  };
}

export function evaluatePlaylistPresentationRestored(
  diagnostic,
  expected = {}
) {
  const report = diagnostic && typeof diagnostic === "object"
    ? diagnostic
    : {};
  const inspected = evaluatePlaylistPresentationDriftDiagnosis(
    report,
    expected
  );
  const observed = inspected.observed;
  const playableRows = Array.isArray(report.playableRows)
    ? report.playableRows
    : [];
  const exactPlayable = Object.prototype.hasOwnProperty.call(
    expected,
    "expectedPlayableRows"
  );
  const exactUnavailable = Object.prototype.hasOwnProperty.call(
    expected,
    "expectedUnavailableRows"
  );
  const exactEnhanced = Object.prototype.hasOwnProperty.call(
    expected,
    "expectedEnhancedRows"
  );
  const expectedPlayableRows = number(expected.expectedPlayableRows);
  const expectedUnavailableRows = number(expected.expectedUnavailableRows);
  const expectedEnhancedRows = number(expected.expectedEnhancedRows);
  const minimumPlayableRows = number(
    expected.minimumMountedPlayableRows ||
    expected.minPlayableRows ||
    expectedPlayableRows ||
    1
  );
  const minimumUnavailableRows = number(
    expected.minimumMountedUnavailableRows ||
    expected.minUnavailableRows ||
    expectedUnavailableRows
  );
  const minimumEnhancedRows = number(
    expected.minimumMountedEnhancedRows ||
    expected.minEnhancedRows ||
    expectedEnhancedRows ||
    minimumPlayableRows + minimumUnavailableRows
  );
  const expectedSchemaTrackCount = number(expected.expectedTrackCount);
  const expectedSchemaPlayableRows = number(
    expected.expectedPlaylistPlayableRows
  );
  const expectedSchemaUnavailableRows = number(
    expected.expectedPlaylistUnavailableRows
  );
  const descendantsMeasured = playableRows.every((row) =>
    number(row.presentationDescendantCount) > 0
  );
  const visibilityRestored = playableRows.every((row) =>
    row.fullyVisible === true &&
    number(row.dimDescendantCount) === 0
  );

  return {
    pass: report.studifyStylePresent === true &&
      (!expectedSchemaTrackCount ||
        observed.schemaTrackCount === expectedSchemaTrackCount) &&
      (!expectedSchemaPlayableRows ||
        observed.schemaValidatedPlayableRows ===
          expectedSchemaPlayableRows) &&
      (!expectedSchemaUnavailableRows ||
        observed.schemaUnavailableRows ===
          expectedSchemaUnavailableRows) &&
      (exactEnhanced
        ? observed.enhancedRows === expectedEnhancedRows
        : observed.enhancedRows >= minimumEnhancedRows) &&
      (exactPlayable
        ? observed.playableRows === expectedPlayableRows
        : observed.playableRows >= minimumPlayableRows) &&
      (exactUnavailable
        ? observed.unavailableRows === expectedUnavailableRows
        : observed.unavailableRows >= minimumUnavailableRows) &&
      observed.enhancedRows ===
        observed.playableRows + observed.unavailableRows &&
      inspected.identitiesIntact &&
      descendantsMeasured &&
      visibilityRestored &&
      observed.fullyVisiblePlayableRows === observed.playableRows &&
      observed.adapterFullyVisiblePlayableRows === observed.playableRows &&
      observed.playableRowsWithDimDescendants === 0 &&
      observed.playableRowsWithLegacyDisabledClass === 0 &&
      observed.playableRowsWithStudifyOuterOpacityRule ===
        observed.playableRows &&
      observed.playableRowsWithStudifyDescendantOpacityRule ===
        observed.playableRows &&
      observed.playableRowsWithSpotifyDimRule === observed.playableRows &&
      observed.generatedSpotifyDimSelectorCount > 0,
    assertion: "downloadedPlaylistPresentationRestored",
    expected: "schema/local identities remain intact while the macOS playable-descendant rule wins over Spotify's generated dim rule without relying on the legacy disabled class",
    identitiesIntact: inspected.identitiesIntact,
    descendantsMeasured,
    visibilityRestored,
    observed
  };
}

export async function capturePlaylistPresentationDiagnostics(session) {
  return session.evaluate(DIAGNOSTIC_EXPRESSION, { timeoutMs: 15_000 });
}

export { DIAGNOSTIC_EXPRESSION };
