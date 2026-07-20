(function installStudifySemanticRuntimeDispatcher(global) {
  global.__studifySemanticModules = global.__studifySemanticModules || {};
  if (global.__studifySemanticModules.runtimeDispatcher) return;

  let implementation = null;
  const unavailable = (method) => ({
    success: false,
    pass: false,
    reason: `Semantic runtime implementation is unavailable for ${method}`
  });
  const facade = {
    get version() {
      return implementation && implementation.version || "dispatcher-1.0.0";
    },
    get selectors() {
      return implementation && implementation.selectors || {};
    },
    probe(...args) {
      return implementation && typeof implementation.probe === "function"
        ? implementation.probe(...args)
        : unavailable("probe");
    },
    action(...args) {
      return implementation && typeof implementation.action === "function"
        ? implementation.action(...args)
        : unavailable("action");
    },
    assert(...args) {
      return implementation && typeof implementation.assert === "function"
        ? implementation.assert(...args)
        : unavailable("assert");
    }
  };

  const dispatcher = {
    version: "1.0.0",
    register(nextImplementation) {
      if (!nextImplementation || typeof nextImplementation.probe !== "function" ||
          typeof nextImplementation.action !== "function" || typeof nextImplementation.assert !== "function") {
        throw new Error("Invalid Studify semantic runtime implementation");
      }
      implementation = nextImplementation;
      global.__studifySemanticRuntime = facade;
      return facade;
    },
    hasImplementation() {
      return implementation !== null;
    }
  };

  global.__studifySemanticModules.runtimeDispatcher = dispatcher;
  global.__studifySemanticRuntime = facade;
})(window);
