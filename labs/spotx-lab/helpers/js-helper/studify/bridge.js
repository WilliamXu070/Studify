(function installStudifyBridge(global) {
  if (!global || global.__studifyBridge && global.__studifyBridge.version === "1.0.0") {
    return;
  }

  function ensureStyle() {
    if (document.getElementById("studify-bridge-style")) return;
    const style = document.createElement("style");
    style.id = "studify-bridge-style";
    style.textContent = [
      "[data-studify-mode-toggle]{position:fixed;right:18px;bottom:92px;z-index:2147483600;border:0;border-radius:999px;padding:10px 14px;background:#1ed760;color:#000;font:700 13px/1.2 sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);cursor:pointer;}",
      "[data-studify-mode-toggle][data-studify-mode='offline']{background:#ffb86b;color:#111;}",
      "[data-studify-status]{position:fixed;right:18px;bottom:142px;z-index:2147483600;max-width:280px;border-radius:12px;padding:10px 12px;background:rgba(0,0,0,.82);color:#fff;font:600 12px/1.35 sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);}"
    ].join("\n");
    document.head.appendChild(style);
  }

  function setStatus(message) {
    let status = document.querySelector("[data-studify-status]");
    if (!message) {
      if (status) status.remove();
      return;
    }
    if (!status) {
      status = document.createElement("div");
      status.setAttribute("data-studify-status", "true");
      document.body.appendChild(status);
    }
    status.textContent = message;
  }

  function updateButton(button) {
    const mode = global.__studifyModeStore ? global.__studifyModeStore.get() : "online";
    const nextMode = mode === "offline" ? "online" : "offline";
    button.setAttribute("data-studify-mode", mode);
    button.setAttribute("aria-label", "Studify mode is " + mode + ". Switch to " + nextMode + ".");
    button.textContent = mode === "offline" ? "Studify Offline" : "Studify Online";
  }

  function ensureButton() {
    if (!document.body || !global.__studifyModeStore) return;
    ensureStyle();
    let button = document.querySelector("[data-studify-mode-toggle]");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-studify-mode-toggle", "true");
      button.addEventListener("click", function onModeClick(event) {
        event.preventDefault();
        event.stopPropagation();
        const current = global.__studifyModeStore.get();
        const next = current === "offline" ? "online" : "offline";
        const client = global.__studifyBackendClient;
        const apply = client && typeof client.setMode === "function"
          ? client.setMode(next)
          : Promise.resolve(global.__studifyModeStore.set(next));
        apply.then(function done(result) {
          updateButton(button);
          setStatus("Studify mode: " + (result && result.mode || next));
          global.setTimeout(function clear() { setStatus(""); }, 1600);
        });
      }, true);
      document.body.appendChild(button);
    }
    updateButton(button);
  }

  function probeContext() {
    return {
      href: String(location.href || ""),
      title: String(document.title || ""),
      heading: (document.querySelector("h1") && document.querySelector("h1").textContent || "").trim()
    };
  }

  global.__studifyBridge = {
    version: "1.0.0",
    ensureButton: ensureButton,
    probeContext: probeContext,
    setStatus: setStatus
  };

  if (global.__studifyModeStore) {
    global.__studifyModeStore.subscribe(function onModeChange() {
      const button = document.querySelector("[data-studify-mode-toggle]");
      if (button) updateButton(button);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensureButton, { once: true });
  } else {
    ensureButton();
  }
})(window);
