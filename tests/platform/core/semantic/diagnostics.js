(function installStudifySemanticDiagnostics(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.diagnostics) return;

  const actions = {
    get(payload, context) {
      return { success: true, action: "get", probe: context.probe() };
    },
    inspectClickables(payload, context) {
      const limit = Math.max(1, Number(payload.limit || 40));
      const items = context.shared.queryVisible("button,a,[role='button'],[role='link'],[data-studify-track-row]")
        .slice(0, limit)
        .map((node) => {
          const rect = node.getBoundingClientRect();
          return {
            tag: String(node.tagName || "").toLowerCase(),
            label: context.shared.labelOf(node).slice(0, 200),
            testid: node.getAttribute && node.getAttribute("data-testid") || "",
            studifyTrackKey: node.getAttribute && node.getAttribute("data-studify-track-key") || "",
            rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
          };
        });
      global.__studifySemanticClickableProbe = { capturedAt: Date.now(), items };
      return { success: true, action: "inspectClickables", count: items.length, items, probe: context.probe() };
    }
  };

  modules.diagnostics = { actions, assertions: {} };
})(window);
