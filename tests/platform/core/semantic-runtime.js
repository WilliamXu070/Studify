(() => {
  "use strict";

  const modules = window.__studifySemanticModules || {};
  const dispatcher = modules.runtimeDispatcher;
  const shared = modules.shared;
  const stateProbe = modules.stateProbe;
  const owners = [
    modules.readiness,
    modules.navigationMode,
    modules.catalog,
    modules.connectivity,
    modules.connect,
    modules.nativeLocalFiles,
    modules.playback,
    modules.downloadCacheSoulseek,
    modules.diagnostics
  ].filter(Boolean);

  if (window.__studifySemanticRuntime && window.__studifySemanticRuntime.version === "2.3.0") {
    return { success: true, status: "already-installed", version: "2.3.0" };
  }
  if (!dispatcher || !shared || !stateProbe || owners.length !== 9) {
    const missing = [
      "runtimeDispatcher",
      "shared",
      "stateProbe",
      "readiness",
      "navigationMode",
      "catalog",
      "connectivity",
      "connect",
      "nativeLocalFiles",
      "playback",
      "downloadCacheSoulseek",
      "diagnostics"
    ].filter((name) => !modules[name]);
    return { success: false, status: "semantic-modules-missing", missing };
  }

  const findOwner = (kind, name) => owners.find((owner) => owner[kind] && owner[kind][name]);
  const probe = () => stateProbe.probe();
  const context = () => ({ window, document, shared, probe });

  const action = (name, payload = {}) => {
    const owner = findOwner("actions", name);
    if (!owner) {
      return { success: false, action: name, reason: `Unknown semantic action: ${name}`, probe: probe() };
    }
    try {
      return owner.actions[name](payload, context());
    }
    catch (error) {
      return {
        success: false,
        action: name,
        reason: error && error.message || String(error),
        probe: probe()
      };
    }
  };

  const assertState = (name, payload = {}) => {
    const owner = findOwner("assertions", name);
    const state = probe();
    if (!owner) {
      return { pass: false, assertion: name, expected: `Unknown semantic assertion: ${name}`, state };
    }
    try {
      const result = owner.assertions[name](payload, state, context());
      return Object.assign({ assertion: name, state }, result);
    }
    catch (error) {
      return {
        pass: false,
        assertion: name,
        expected: "assertion executes without an exception",
        reason: error && error.message || String(error),
        state
      };
    }
  };

  dispatcher.register({
    version: "2.3.0",
    selectors: shared.selectors,
    probe,
    action,
    assert: assertState
  });

  return {
    success: true,
    status: "installed",
    version: window.__studifySemanticRuntime.version,
    actions: owners.flatMap((owner) => Object.keys(owner.actions || {})),
    assertions: owners.flatMap((owner) => Object.keys(owner.assertions || {}))
  };
})();
