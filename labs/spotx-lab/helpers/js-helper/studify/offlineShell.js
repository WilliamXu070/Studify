(function installStudifyOfflineShell(global) {
  if (!global || global.__studifyOfflineShell && global.__studifyOfflineShell.version === "1.0.0") {
    return;
  }

  let audio = null;
  let currentIndex = -1;
  let state = { tracks: [], playlist: { name: "Studify offline playlist" } };

  function ensureStyle() {
    if (document.getElementById("studify-offline-shell-style")) return;
    const style = document.createElement("style");
    style.id = "studify-offline-shell-style";
    style.textContent = [
      "#studify-offline-root{position:fixed;inset:0;z-index:2147483500;background:#101010;color:#fff;font-family:Segoe UI,Arial,sans-serif;overflow:auto;}",
      "#studify-offline-root[hidden]{display:none!important;}",
      "#studify-offline-root *{box-sizing:border-box;}",
      ".studify-shell{min-height:100%;padding:36px;background:radial-gradient(circle at top left,rgba(30,215,96,.18),transparent 34%),#101010;}",
      ".studify-shell h1{margin:0 0 8px;font-size:34px;letter-spacing:-.03em;}",
      ".studify-shell p{margin:0 0 24px;color:#b3b3b3;}",
      ".studify-track{display:grid;grid-template-columns:44px 1fr 110px;gap:14px;align-items:center;min-height:54px;border-radius:10px;padding:8px 12px;color:#fff;background:rgba(255,255,255,.035);margin-bottom:8px;}",
      ".studify-track button{width:34px;height:34px;border:0;border-radius:50%;background:#1ed760;color:#000;font-weight:900;cursor:pointer;}",
      ".studify-track-title{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
      ".studify-track-meta{font-size:12px;color:#b3b3b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
      ".studify-track-state{font-size:12px;color:#1ed760;text-align:right;}",
      ".studify-player{position:sticky;bottom:0;margin-top:28px;padding:16px;border-radius:16px;background:rgba(0,0,0,.72);display:flex;align-items:center;gap:12px;backdrop-filter:blur(12px);}",
      ".studify-player button{border:0;border-radius:999px;padding:9px 13px;background:#fff;color:#000;font-weight:800;cursor:pointer;}",
      ".studify-player [data-studify-now-playing]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#fff;}"
    ].join("\n");
    document.head.appendChild(style);
  }

  function root() {
    let node = document.getElementById("studify-offline-root");
    if (!node) {
      node = document.createElement("div");
      node.id = "studify-offline-root";
      node.setAttribute("data-studify-owned", "true");
      document.body.appendChild(node);
    }
    return node;
  }

  function playIndex(index) {
    const track = state.tracks[index];
    if (!track) return;
    currentIndex = index;
    if (!audio) audio = new Audio();
    if (track.localDownloadUrl) {
      audio.src = track.localDownloadUrl;
      audio.play().catch(function ignore() {});
    }
    renderPlayer();
  }

  function renderPlayer() {
    const player = document.querySelector("[data-studify-player]");
    if (!player) return;
    const track = state.tracks[currentIndex];
    const label = track ? track.title + (track.artists ? " - " + track.artists : "") : "No track selected";
    const now = player.querySelector("[data-studify-now-playing]");
    if (now) now.textContent = label;
  }

  function renderOffline() {
    const node = root();
    node.hidden = false;
    const rows = state.tracks.map(function row(track, index) {
      return [
        '<div class="studify-track" data-studify-track-row="true" data-studify-track-index="' + index + '">',
        '<button type="button" data-studify-track-play="' + index + '" aria-label="Play ' + escapeHtml(track.title) + '">Play</button>',
        '<div><div class="studify-track-title">' + escapeHtml(track.title) + '</div><div class="studify-track-meta">' + escapeHtml(track.artists || track.album || "") + '</div></div>',
        '<div class="studify-track-state">' + escapeHtml(track.downloadState || "") + '</div>',
        '</div>'
      ].join("");
    }).join("");
    node.innerHTML = [
      '<div class="studify-shell">',
      '<h1>' + escapeHtml(state.playlist && state.playlist.name || "Studify offline playlist") + '</h1>',
      '<p>Offline mode is rendering Studify-owned UI from local fixture/data files. Spotify DOM is not rewritten.</p>',
      '<div data-studify-track-list="true">' + (rows || '<p>No offline tracks available.</p>') + '</div>',
      '<div class="studify-player" data-studify-player="true">',
      '<button type="button" data-studify-prev="true">Prev</button>',
      '<button type="button" data-studify-toggle-play="true">Play/Pause</button>',
      '<button type="button" data-studify-next="true">Next</button>',
      '<div data-studify-now-playing="true">No track selected</div>',
      '</div>',
      '</div>'
    ].join("");
    node.querySelectorAll("[data-studify-track-play]").forEach(function bind(button) {
      button.addEventListener("click", function onPlay(event) {
        event.preventDefault();
        event.stopPropagation();
        playIndex(Number(button.getAttribute("data-studify-track-play")));
      });
    });
    const previous = node.querySelector("[data-studify-prev]");
    const next = node.querySelector("[data-studify-next]");
    const toggle = node.querySelector("[data-studify-toggle-play]");
    if (previous) previous.addEventListener("click", function () { playIndex(Math.max(0, currentIndex - 1)); });
    if (next) next.addEventListener("click", function () { playIndex(Math.min(state.tracks.length - 1, currentIndex + 1)); });
    if (toggle) toggle.addEventListener("click", function () {
      if (!audio || audio.paused) playIndex(currentIndex >= 0 ? currentIndex : 0);
      else audio.pause();
    });
    renderPlayer();
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function hideOffline() {
    const node = root();
    node.hidden = true;
    if (audio) audio.pause();
  }

  function renderForMode() {
    const mode = global.__studifyModeStore ? global.__studifyModeStore.get() : "online";
    if (mode !== "offline") {
      hideOffline();
      return;
    }
    const client = global.__studifyBackendClient;
    const load = client && typeof client.getOfflineState === "function"
      ? client.getOfflineState()
      : Promise.resolve(state);
    load.then(function loaded(nextState) {
      state = nextState || state;
      renderOffline();
    });
  }

  global.__studifyOfflineShell = {
    version: "1.0.0",
    render: renderForMode,
    getState: function getState() { return state; }
  };

  function start() {
    if (!document.body) return;
    ensureStyle();
    root();
    if (global.__studifyModeStore) {
      global.__studifyModeStore.subscribe(renderForMode);
    }
    renderForMode();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})(window);
