const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const sourcePath = path.resolve(process.cwd(), "labs/spotx-lab/helpers/js-helper/studify/offlineShell.js");
const source = fs.readFileSync(sourcePath, "utf8");

function createElement(tagName, document) {
  const listeners = new Map();
  const attributes = new Map();
  let html = "";
  const element = {
    tagName: String(tagName || "div").toUpperCase(),
    id: "",
    hidden: false,
    parentElement: null,
    children: [],
    textContent: "",
    innerText: "",
    style: {
      display: "",
      removeProperty(name) {
        if (name === "display") this.display = "";
      }
    },
    set innerHTML(value) {
      html = String(value || "");
      this.children = parseStudifyHtml(html, document, this);
    },
    get innerHTML() {
      return html;
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
      if (name === "id") this.id = String(value);
    },
    removeAttribute(name) {
      attributes.delete(name);
      if (name === "id") this.id = "";
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      if (child.id) document.nodesById.set(child.id, child);
      return child;
    },
    querySelector(selector) {
      const local = queryAll(this, selector)[0] || null;
      if (local || this === document.body) return local;
      return document.body.querySelector(selector);
    },
    querySelectorAll(selector) {
      const local = queryAll(this, selector);
      if (local.length || this === document.body) return local;
      return document.body.querySelectorAll(selector);
    },
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(callback);
    },
    click() {
      const event = {
        preventDefault() {},
        stopPropagation() {},
        target: this
      };
      for (const callback of listeners.get("click") || []) callback(event);
      for (const callback of document.eventListeners && document.eventListeners.get("click") || []) callback(event);
    },
    matches(selector) {
      return matchesSelector(this, selector);
    },
    closest(selector) {
      let node = this;
      while (node) {
        if (matchesSelector(node, selector)) return node;
        node = node.parentElement;
      }
      return null;
    },
    remove() {
      this.removed = true;
    }
  };
  return element;
}

function parseAttributes(raw) {
  const attrs = new Map();
  const attrPattern = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
  let match;
  while ((match = attrPattern.exec(raw))) {
    attrs.set(match[1], match[2] == null ? "true" : match[2]);
  }
  return attrs;
}

function parseStudifyHtml(html, document, parent) {
  const nodes = [];
  const tagPattern = /<(section|button|div|h1|p|span)\b([^>]*)>/g;
  let match;
  while ((match = tagPattern.exec(html))) {
    const node = createElement(match[1], document);
    const attrs = parseAttributes(match[2]);
    for (const [name, value] of attrs) node.setAttribute(name, value);
    const closeTag = "</" + match[1] + ">";
    const closeIndex = html.indexOf(closeTag, tagPattern.lastIndex);
    node.textContent = closeIndex >= 0 ? stripTags(html.slice(tagPattern.lastIndex, closeIndex)).trim() : "";
    node.parentElement = parent;
    nodes.push(node);
    if (node.id) document.nodesById.set(node.id, node);
  }
  return nodes;
}

function stripTags(value) {
  return String(value || "").replace(/<[^>]+>/g, "");
}

function walk(node, visit) {
  for (const child of node.children || []) {
    visit(child);
    walk(child, visit);
  }
}

function matchesSelector(node, selector) {
  const attr = selector.match(/^\[([^=\]]+)(?:=['"]?([^'"\]]+)['"]?)?\]$/);
  if (attr) {
    const value = node.getAttribute(attr[1]);
    return attr[2] == null ? value != null : value === attr[2];
  }
  if (selector.startsWith("#")) return node.id === selector.slice(1);
  return node.tagName.toLowerCase() === selector.toLowerCase();
}

function queryAll(root, selector) {
  const results = [];
  walk(root, (node) => {
    if (matchesSelector(node, selector)) results.push(node);
  });
  return results;
}

function createDocument() {
  const eventListeners = new Map();
  const document = {
    readyState: "complete",
    nodesById: new Map(),
    eventListeners,
    head: null,
    body: null,
    createElement(tagName) {
      return createElement(tagName, document);
    },
    getElementById(id) {
      if (id === "studify-offline-root") {
        return this.body.children.find((child) => child.id === id) || null;
      }
      return this.nodesById.get(id) || null;
    },
    querySelector(selector) {
      return this.body.querySelector(selector);
    },
    querySelectorAll(selector) {
      return this.body.querySelectorAll(selector);
    },
    addEventListener(type, callback) {
      if (!eventListeners.has(type)) eventListeners.set(type, []);
      eventListeners.get(type).push(callback);
    },
    dispatchEvent(event) {
      const { type } = event || {};
      for (const callback of eventListeners.get(type) || []) callback(event);
    }
  };
  document.head = createElement("head", document);
  document.body = createElement("body", document);
  return document;
}

function loadShell({
  mode = "offline",
  shellEnabled = true,
  disableOfflineHome = false,
  disableOfflinePlaylists = false,
  href = "https://xpui.app.spotify.com/playlist/testplaylist"
} = {}) {
  const document = createDocument();
  const topChrome = document.createElement("div");
  topChrome.setAttribute("data-testid", "top-chrome");
  const leftSidebar = document.createElement("div");
  leftSidebar.setAttribute("data-testid", "left-sidebar");
  const bottomPlayer = document.createElement("div");
  bottomPlayer.setAttribute("data-testid", "bottom-player");
  const mainViewContainer = document.createElement("section");
  mainViewContainer.setAttribute("data-testid", "main-view-container");
  const homeFilterChips = document.createElement("div");
  homeFilterChips.setAttribute("data-testid", "home-filter-chips");
  homeFilterChips.textContent = "All Music Podcasts Audiobooks";
  homeFilterChips.innerText = "All Music Podcasts Audiobooks";
  const homeHost = document.createElement("main");
  homeHost.setAttribute("data-testid", "home-page");
  const discoveryShelf = document.createElement("section");
  discoveryShelf.setAttribute("data-testid", "discovery-shelf");
  const seededSidebarRow = document.createElement("div");
  seededSidebarRow.setAttribute("role", "row");
  seededSidebarRow.setAttribute("aria-label", "Your Library");
  seededSidebarRow.textContent = "Kale wll def like\nPlaylist";
  seededSidebarRow.innerText = "Kale wll def like\nPlaylist";
  const unknownSidebarRow = document.createElement("div");
  unknownSidebarRow.setAttribute("role", "row");
  unknownSidebarRow.textContent = "Unknown Playlist\nPlaylist";
  unknownSidebarRow.innerText = "Unknown Playlist\nPlaylist";
  leftSidebar.appendChild(seededSidebarRow);
  leftSidebar.appendChild(unknownSidebarRow);
  homeHost.appendChild(discoveryShelf);
  mainViewContainer.appendChild(homeFilterChips);
  mainViewContainer.appendChild(homeHost);
  document.body.appendChild(topChrome);
  document.body.appendChild(leftSidebar);
  document.body.appendChild(mainViewContainer);
  document.body.appendChild(bottomPlayer);
  const audioCalls = [];
  let subscriber = null;
  const globalListeners = new Map();
  function Audio() {
    this.paused = true;
    this.src = "";
    this.play = () => {
      this.paused = false;
      audioCalls.push({ type: "play", src: this.src });
      return Promise.resolve();
    };
    this.pause = () => {
      this.paused = true;
      audioCalls.push({ type: "pause", src: this.src });
    };
  }

  const context = {
    window: null,
    document,
    addEventListener(type, callback) {
      if (!globalListeners.has(type)) globalListeners.set(type, []);
      globalListeners.get(type).push(callback);
    },
    dispatchEvent(event) {
      const { type } = event || {};
      for (const callback of globalListeners.get(type) || []) callback(event);
    },
    location: { href },
    history: {
      __studifyOfflineShellPatched: false,
      pushState(_state, _title, newUrl) {
        if (newUrl) context.location.href = newUrl;
        return true;
      },
      replaceState(_state, _title, newUrl) {
        if (newUrl) context.location.href = newUrl;
        return true;
      }
    },
    Promise,
    Audio,
    __studifyEmbeddedFixture: {
      studifyRuntimeConfig: {
        capabilities: {
          offlineShell: shellEnabled,
          disableOfflineHome: disableOfflineHome,
          disableOfflinePlaylists: disableOfflinePlaylists
        }
      }
    },
    __studifyModeStore: {
      get() {
        return mode;
      },
      set(nextMode) {
        mode = nextMode;
        if (subscriber) subscriber();
      },
      subscribe(callback) {
        subscriber = callback;
        return () => {};
      }
    },
    __studifyBackendClient: {
      resolvePlaylistKey(selection) {
        return selection && /kale wll def like/i.test(selection.name || "") ? "spotify:playlist:kale" : "";
      },
      getOfflineState() {
        return this.getPlaylistState({ name: "Kale wll def like" });
      },
      getPlaylistState(selection) {
        if (selection && selection.name && !/kale wll def like/i.test(selection.name || "")) {
          return Promise.resolve({
            mode,
            seeded: false,
            playlist: {
              name: selection && selection.name || "Unavailable playlist",
              trackCount: 0,
              availableTrackCount: 0,
              unavailableTrackCount: 0
            },
            tracks: []
          });
        }
        return Promise.resolve({
          mode,
          seeded: true,
          playlist: {
            key: "spotify:playlist:kale",
            name: "Kale wll def like",
            ownerName: "William",
            imageUrl: "https://image/playlist.jpg",
            subtitleText: "William • 3 items • 7 min",
            dominantColor: "rgb(8, 35, 111)",
            trackCount: 3,
            availableTrackCount: 2,
            unavailableTrackCount: 1
          },
          tracks: [
            {
              key: "spotify:track:one",
              title: "summer depression",
              artists: "girl in red",
              dateAddedText: "Jan 1, 2020",
              dateAddedTimestamp: Date.parse("Jan 1, 2020"),
              localDownloadAvailable: true,
              localDownloadUrl: "http://127.0.0.1:43879/media/summer.mp3"
            },
            {
              key: "spotify:track:two",
              title: "Another Day Of Sun",
              artists: "La La Land Cast",
              dateAddedText: "Jan 1, 2024",
              dateAddedTimestamp: Date.parse("Jan 1, 2024"),
              localDownloadAvailable: false,
              localDownloadUrl: ""
            },
            {
              key: "spotify:track:three",
              title: "Grace",
              artists: "Surfaces",
              dateAddedText: "Jan 1, 2022",
              dateAddedTimestamp: Date.parse("Jan 1, 2022"),
              localDownloadAvailable: true,
              localDownloadUrl: "http://127.0.0.1:43879/media/grace.mp3"
            }
          ]
        });
      }
    },
    __studifyPlaylistIconCache: {
      start() {},
      captureFromDocument() {},
      captureElement(row, selection) {
        if (selection && /kale wll def like/i.test(selection.name || "")) {
          return {
            key: "spotify:playlist:kale",
            imageUrl: "https://image/sidebar-kale.jpg"
          };
        }
        return null;
      },
      get(selection) {
        if (selection && /kale wll def like/i.test(selection.name || "")) {
          return {
            key: "spotify:playlist:kale",
            imageUrl: "https://image/sidebar-kale.jpg"
          };
        }
        return null;
      }
    },
    __studifyBridge: {
      ensureButton() {}
    }
  };
  context.window = context;
  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);

  return {
    context,
    document,
    topChrome,
    leftSidebar,
    bottomPlayer,
    mainViewContainer,
    homeFilterChips,
    homeHost,
    discoveryShelf,
    seededSidebarRow,
    unknownSidebarRow,
    audioCalls,
    setMode(nextMode) {
      mode = nextMode;
      if (subscriber) subscriber();
    }
  };
}

function distinctTrackIndexCount(rows) {
  return new Set(rows.map((row) => row.getAttribute("data-studify-track-index"))).size;
}

test("offline shell stays hidden while Studify mode is online", async () => {
  const app = loadShell({ mode: "online", shellEnabled: true });
  await Promise.resolve();

  const root = app.document.getElementById("studify-offline-root");
  assert.ok(root);
  assert.equal(root.hidden, true);
  assert.equal(app.document.querySelector("[data-studify-track-row]"), null);
});

test("offline shell renders home message on non-playlist routes", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  const root = app.document.getElementById("studify-offline-root");
  const home = app.document.querySelector("[data-studify-offline-home]");
  const title = app.document.querySelector("[data-studify-offline-home-title]");
  const message = app.document.querySelector("[data-studify-offline-home-message]");

  assert.equal(root.hidden, false);
  assert.equal(root.parentElement, app.homeHost);
  assert.ok(home);
  assert.equal(title.textContent, "OFFLINE");
  assert.match(message.textContent, /Seeded playlists show downloaded songs as playable/);
  assert.equal(app.document.querySelector("[data-studify-track-row]"), null);
  assert.equal(app.discoveryShelf.getAttribute("data-studify-hidden-by-offline-home"), "true");
  assert.equal(app.discoveryShelf.style.display, "none");
  assert.notEqual(app.topChrome.style.display, "none");
  assert.notEqual(app.leftSidebar.style.display, "none");
  assert.notEqual(app.bottomPlayer.style.display, "none");

  app.setMode("online");
  assert.equal(root.hidden, true);
  assert.equal(app.discoveryShelf.getAttribute("data-studify-hidden-by-offline-home"), null);
  assert.equal(app.discoveryShelf.style.display, "");
});

test("offline shell hides home only when home flag is enabled", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    disableOfflineHome: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  const root = app.document.getElementById("studify-offline-root");
  assert.equal(root.hidden, true);
  assert.equal(app.document.querySelector("[data-studify-offline-home]"), null);
  assert.equal(app.document.querySelector("[data-studify-seeded-playlist]"), null);
  assert.equal(app.discoveryShelf.getAttribute("data-studify-hidden-by-offline-home"), null);
});

test("offline shell disables playlist surface when playlist flag is enabled", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    disableOfflinePlaylists: true,
    href: "https://xpui.app.spotify.com/playlist/kale"
  });
  await Promise.resolve();

  const root = app.document.getElementById("studify-offline-root");
  assert.equal(root.hidden, true);
  assert.equal(app.document.querySelector("[data-studify-seeded-playlist]"), null);
  assert.equal(app.document.querySelector("[data-studify-track-row]"), null);
});

test("offline shell can disable both home and playlist surfaces", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    disableOfflineHome: true,
    disableOfflinePlaylists: true,
    href: "https://xpui.app.spotify.com/playlist/kale"
  });
  await Promise.resolve();

  const root = app.document.getElementById("studify-offline-root");
  assert.equal(root.hidden, true);
  assert.equal(app.document.querySelector("[data-studify-offline-home]"), null);
  assert.equal(app.document.querySelector("[data-studify-seeded-playlist]"), null);
});

test("offline shell does not auto-open a fallback seeded playlist on playlist routes", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/playlist/unknown-playlist"
  });
  await Promise.resolve();

  assert.ok(app.document.querySelector("[data-studify-offline-home]"));
  assert.equal(app.document.querySelector("[data-studify-seeded-playlist]"), null);
});

test("offline shell clears stale playlist selection when playlist route no longer matches", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  app.seededSidebarRow.click();
  await Promise.resolve();
  assert.ok(app.document.querySelector("[data-studify-seeded-playlist]"));

  app.context.location.href = "https://xpui.app.spotify.com/playlist/other-playlist";
  app.context.__studifyOfflineShell.render();
  await Promise.resolve();

  assert.ok(app.document.querySelector("[data-studify-offline-home]"));
  assert.equal(app.document.querySelector("[data-studify-seeded-playlist]"), null);
});

test("offline shell keeps selected playlist when playlist route matches cached selection", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  app.seededSidebarRow.click();
  await Promise.resolve();
  assert.ok(app.document.querySelector("[data-studify-seeded-playlist]"));

  app.context.location.href = "https://xpui.app.spotify.com/playlist/kale";
  app.context.__studifyOfflineShell.render();
  await Promise.resolve();

  const title = app.document.querySelector("[data-studify-playlist-title]");
  assert.equal(title.textContent, "Kale wll def like");
});

test("offline sidebar playlist click updates location to playlist route", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  app.seededSidebarRow.click();
  await Promise.resolve();

  assert.ok(app.context.location.href === "https://xpui.app.spotify.com/playlist/kale" || app.context.location.href === "/playlist/kale");
  assert.ok(app.document.querySelector("[data-studify-seeded-playlist]"));
});

test("offline shell returns to home when history navigation goes back to home route", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  app.seededSidebarRow.click();
  await Promise.resolve();
  assert.ok(app.document.querySelector("[data-studify-seeded-playlist]"));

  app.context.location.href = "https://xpui.app.spotify.com/playlist/kale";
  app.context.history.replaceState({}, "", "https://xpui.app.spotify.com/playlist/kale");
  await Promise.resolve();
  assert.ok(app.document.querySelector("[data-studify-seeded-playlist]"));

  app.context.location.href = "https://xpui.app.spotify.com/";
  app.context.history.pushState({}, "", "https://xpui.app.spotify.com/");
  await Promise.resolve();

  assert.ok(app.document.querySelector("[data-studify-offline-home]"));
  assert.equal(app.document.querySelector("[data-studify-seeded-playlist]"), null);
});

test("offline shell recovers from a playlist view after coming online then entering offline mode", async () => {
  const app = loadShell({
    mode: "online",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  const root = app.document.getElementById("studify-offline-root");
  assert.equal(root.hidden, true);

  app.setMode("offline");
  await Promise.resolve();
  assert.ok(app.document.querySelector("[data-studify-offline-home]"));

  app.seededSidebarRow.click();
  await Promise.resolve();
  assert.ok(app.document.querySelector("[data-studify-seeded-playlist]"));

  app.context.location.href = "https://xpui.app.spotify.com/";
  app.context.history.pushState({}, "", "https://xpui.app.spotify.com/");
  await Promise.resolve();

  assert.ok(app.document.querySelector("[data-studify-offline-home]"));
  assert.equal(app.document.querySelector("[data-studify-seeded-playlist]"), null);
});

test("offline shell renders seeded playlist when cached sidebar playlist is clicked", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  assert.ok(app.document.querySelector("[data-studify-offline-home]"));

  app.seededSidebarRow.click();
  await Promise.resolve();

  const playlist = app.document.querySelector("[data-studify-seeded-playlist]");
  const title = app.document.querySelector("[data-studify-playlist-title]");
  const summary = app.document.querySelector("[data-studify-playlist-summary]");
  const controls = app.document.querySelector("[data-studify-playlist-controls]");
  const controlsRight = app.document.querySelector("[data-studify-playlist-controls-right]");
  const rows = app.document.querySelectorAll("[data-studify-track-row]");

  assert.ok(playlist);
  assert.equal(playlist.getAttribute("data-studify-layout"), "spotify-shaped");
  assert.ok(controls);
  assert.ok(controlsRight);
  assert.equal(title.textContent, "Kale wll def like");
  assert.equal(summary.textContent, "William • 3 items • 7 min");
  assert.equal(distinctTrackIndexCount(rows), 3);
  assert.equal(rows[0].getAttribute("data-studify-track-key"), "spotify:track:one");
  assert.equal(app.document.querySelector("[data-studify-download-marker]"), null);
  assert.ok(app.document.querySelector("[data-studify-offline-download-icon]"));
  assert.equal(app.document.querySelector("[data-studify-offline-home]"), null);
  assert.equal(app.document.getElementById("studify-offline-root").parentElement, app.mainViewContainer);
  assert.equal(app.homeFilterChips.getAttribute("data-studify-hidden-by-offline-home"), "true");
  assert.equal(app.homeFilterChips.style.display, "none");
  assert.equal(app.homeHost.getAttribute("data-studify-hidden-by-offline-home"), "true");
});

test("offline shell renders unavailable playlist state for uncached sidebar playlist", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  app.unknownSidebarRow.click();
  await Promise.resolve();

  const title = app.document.querySelector("[data-studify-playlist-title]");
  const empty = app.document.querySelector("[data-studify-empty-playlist]");
  const rows = app.document.querySelectorAll("[data-studify-track-row]");

  assert.equal(title.textContent, "Unknown Playlist");
  assert.ok(empty);
  assert.match(empty.textContent, /No cached song metadata/);
  assert.equal(distinctTrackIndexCount(rows), 0);
});

test("offline shell keeps clicked playlist identity when backend returns generic library state", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  app.context.__studifyBackendClient.getPlaylistState = () => Promise.resolve({
    mode: "offline",
    seeded: false,
    playlist: {
      name: "Your Library",
      subtitleText: "Playlist \u2022 3 songs",
      trackCount: 0
    },
    tracks: []
  });

  app.seededSidebarRow.click();
  await Promise.resolve();

  const title = app.document.querySelector("[data-studify-playlist-title]");
  const summary = app.document.querySelector("[data-studify-playlist-summary]");

  assert.equal(title.textContent, "Kale wll def like");
  assert.equal(summary.textContent, "Playlist \u2022 3 songs");
});

test("offline shell uses cached sidebar playlist icon when backend playlist image is missing", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  app.context.__studifyBackendClient.getPlaylistState = () => Promise.resolve({
    mode: "offline",
    seeded: true,
    playlist: {
      key: "spotify:playlist:kale",
      name: "Kale wll def like",
      ownerName: "William",
      subtitleText: "William â€¢ 3 items â€¢ 7 min",
      trackCount: 0
    },
    tracks: []
  });

  app.seededSidebarRow.click();
  await Promise.resolve();

  const root = app.document.getElementById("studify-offline-root");
  assert.match(root.innerHTML, /https:\/\/image\/sidebar-kale\.jpg/);
});

test("offline shell renders manifest tracks and row playback in offline mode", async () => {
  const app = loadShell({
    mode: "offline",
    shellEnabled: true,
    href: "https://xpui.app.spotify.com/"
  });
  await Promise.resolve();

  app.seededSidebarRow.click();
  await Promise.resolve();

  const root = app.document.getElementById("studify-offline-root");
  const title = app.document.querySelector("[data-studify-playlist-title]");
  const rows = app.document.querySelectorAll("[data-studify-track-row]");

  assert.equal(root.hidden, false);
  assert.equal(title.textContent, "Kale wll def like");
  assert.equal(distinctTrackIndexCount(rows), 3);
  assert.equal(rows[0].getAttribute("data-studify-track-available"), "true");
  assert.equal(rows[0].getAttribute("data-studify-track-playable"), "true");
  assert.equal(rows[0].getAttribute("data-studify-track-key"), "spotify:track:one");

  rows[0].click();
  await Promise.resolve();
  assert.equal(app.audioCalls.at(-1).type, "play");
  assert.equal(app.audioCalls.at(-1).src, "http://127.0.0.1:43879/media/summer.mp3");

  rows[1].click();
  await Promise.resolve();
  assert.equal(app.audioCalls.at(-1).src, "http://127.0.0.1:43879/media/summer.mp3");
});
