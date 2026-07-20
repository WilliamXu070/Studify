(function installSpotxOfflineFixture(global) {
  "use strict";

  if (!global || global.__spotxOfflineFixtureInstalled) return;

  const fixtures = /* SPOTX_OFFLINE_FIXTURES_JSON */ {"enabled":false,"tracks":[]};
  const modules = global.__spotxOfflineFixtureModules || {};
  const bootstrap = modules.bootstrap;
  const configuredMode = fixtures.studifyRuntimeConfig && fixtures.studifyRuntimeConfig.mode;
  const mode = bootstrap && bootstrap.resolveInitialRuntimeMode({
    configuredRuntimeMode: configuredMode || fixtures.runtimeMode,
    forceOffline: fixtures.forceOffline === true,
    runtimeModeStorageKey: "spotx-lab-runtime-mode"
  }) || (configuredMode === "offline" ? "offline" : "online");
  const rawLibrary = fixtures.studifyLibrary || fixtures.library || null;
  const materialized = bootstrap && bootstrap.materializeLibrary
    ? bootstrap.materializeLibrary(rawLibrary)
    : { validation: { ok: false, schemaVersion: null, errors: ["missing-schema-v3-bootstrap"] }, library: null };

  const report = {
    version: "2.0.0",
    mode: mode,
    schemaVersion: materialized.validation.schemaVersion,
    schemaValid: materialized.validation.ok,
    ok: mode !== "offline" || materialized.validation.ok,
    status: materialized.validation.ok ? "schema-v3-ready" : "schema-v3-unavailable",
    errors: materialized.validation.errors.slice(),
    nativeOnly: true,
    updatedAt: Date.now()
  };

  function setRuntimeMode(nextMode) {
    const normalized = nextMode === "offline" ? "offline" : "online";
    report.mode = normalized;
    report.ok = normalized !== "offline" || report.schemaValid;
    report.updatedAt = Date.now();
    global.__spotxLabRuntimeMode = normalized;
    if (global.__studifyOfflineSignal && typeof global.__studifyOfflineSignal.setMode === "function") {
      global.__studifyOfflineSignal.setMode(normalized);
    }
    if (global.__studifyModeStore && typeof global.__studifyModeStore.set === "function") {
      global.__studifyModeStore.set(normalized);
    }
    return normalized;
  }

  global.__spotxOfflineFixtureInstalled = true;
  global.__spotxOfflineFixtures = fixtures;
  global.__spotxLabRuntimeMode = mode;
  global.__spotxOfflineFixtureReport = report;
  global.__spotxLabStudifyLibrary = materialized.library;
  global.__spotxLabSetRuntimeMode = setRuntimeMode;

  if (global.document && global.document.documentElement) {
    global.document.documentElement.setAttribute("data-spotx-lab-runtime-mode", mode);
    global.document.documentElement.setAttribute("data-studify-fixture-schema", report.schemaValid ? "3" : "invalid");
    global.document.documentElement.setAttribute("data-studify-native-only", "true");
  }

  if (!report.ok && global.console && typeof global.console.error === "function") {
    global.console.error("[Studify] Offline cache rejected", report);
  }
})(typeof window !== "undefined" ? window : globalThis);
