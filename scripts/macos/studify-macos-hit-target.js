(function installStudifyMacHitTarget(global) {
  "use strict";

  const VERSION = "1.0.0";
  const STYLE_ID = "studify-macos-hit-target-style";
  if (!global || global.__studifyMacHitTarget &&
    global.__studifyMacHitTarget.version === VERSION) {
    return;
  }

  function ensureStyle() {
    const doc = global.document;
    if (!doc || !doc.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      "[data-studify-mode-toggle],",
      "[data-studify-react-toggle-host='true']{",
      "  -webkit-app-region:no-drag!important;",
      "}"
    ].join("\n");
    doc.head.appendChild(style);
  }

  global.__studifyMacHitTarget = {
    version: VERSION,
    ensureStyle: ensureStyle
  };

  if (global.document && global.document.readyState === "loading") {
    global.document.addEventListener("DOMContentLoaded", ensureStyle, { once: true });
  } else {
    ensureStyle();
  }
})(window);
