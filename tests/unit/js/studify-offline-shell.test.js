const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helperRoot = path.resolve(process.cwd(), "labs/spotx-lab/helpers/js-helper/studify");
const rowAdapterSource = fs.readFileSync(path.join(helperRoot, "offline/components/nativePlaylistRowsAdapter.js"), "utf8");
const routingSource = fs.readFileSync(path.join(helperRoot, "offline/core/routingState.js"), "utf8");
const shellSource = fs.readFileSync(path.join(helperRoot, "offlineShell.js"), "utf8");

function createNode(text = "") {
  const attributes = new Map();
  const listeners = new Map();
  return {
    textContent: text,
    innerText: text,
    children: [],
    parentElement: null,
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.has(name) ? attributes.get(name) : null; },
    removeAttribute(name) { attributes.delete(name); },
    addEventListener(type, listener) {
      const callbacks = listeners.get(type) || [];
      callbacks.push(listener);
      listeners.set(type, callbacks);
    },
    dispatch(type) {
      const event = {
        type,
        target: this,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        stopImmediatePropagation() { this.propagationStopped = true; }
      };
      for (const listener of listeners.get(type) || []) listener(event);
      return event;
    },
    closest(selector) {
      return selector === "[data-studify-track-row='true']" && this.getAttribute("data-studify-track-row") === "true"
        ? this
        : null;
    },
    contains(node) { return node === this || this.children.includes(node); },
    getBoundingClientRect() { return { width: 100, height: 32 }; },
    querySelectorAll() { return []; }
  };
}

function createDocument(rows) {
  const root = createNode();
  const body = createNode();
  const host = rows ? createNode() : null;
  if (host) {
    host.children = rows;
    rows.forEach((row) => { row.parentElement = host; });
    host.querySelectorAll = (selector) => selector === "[data-testid='tracklist-row']" ? rows : [];
  }
  const allNodes = () => [root, body, host, ...(rows || [])].filter(Boolean);
  return {
    readyState: "complete",
    documentElement: root,
    body,
    querySelector(selector) {
      if (!host) return null;
      return selector === "[data-testid='playlist-page']" ? host : null;
    },
    querySelectorAll(selector) {
      if (selector === "audio,video") return [];
      const attribute = selector.match(/^\[([^=\]]+)(?:='([^']*)')?\]$/);
      if (!attribute) return [];
      return allNodes().filter((node) => {
        const value = node.getAttribute && node.getAttribute(attribute[1]);
        return attribute[2] == null ? value != null : value === attribute[2];
      });
    },
    addEventListener() {}
  };
}

function tracks() {
  return [
    {
      key: "spotify:track:unavailable",
      title: "Unavailable Track",
      artists: "Fixture Artist",
      localDownloadAvailable: false
    },
    {
      key: "spotify:track:playable",
      title: "Playable Track",
      artists: "Fixture Artist",
      localDownloadAvailable: true,
      localDownloadUrl: "http://127.0.0.1/media/playable.mp3"
    }
  ];
}

function createHarness(options = {}) {
  let mode = "offline";
  let lifecycleOptions;
  let selectedIndex = 1;
  let currentTrackKey = "spotify:track:playable";
  let isPlaying = false;
  let destroyed = false;
  let playCalls = 0;
  let bottomClears = 0;
  let surfaceClears = 0;
  let mediaDeactivations = 0;
  const rows = options.withRows === false
    ? null
    : [createNode("Unavailable Track Fixture Artist"), createNode("Playable Track Fixture Artist")];
  const document = createDocument(rows);
  const globalListeners = new Map();
  const playlistTracks = tracks();

  const coordinator = {
    load() { return this.snapshot(); },
    snapshot() {
      return {
        selectedTrackKey: playlistTracks[selectedIndex] && playlistTracks[selectedIndex].key || "",
        currentTrackKey,
        isPlaying
      };
    },
    selectIndex(index) { selectedIndex = index; return playlistTracks[index] || null; },
    playIndex(index) {
      selectedIndex = index;
      if (playlistTracks[index] && playlistTracks[index].localDownloadUrl) {
        currentTrackKey = playlistTracks[index].key;
        isPlaying = true;
        playCalls += 1;
      }
      return Promise.resolve(this.snapshot());
    },
    playSelected() { return this.playIndex(selectedIndex); },
    getSelectedTrack() { return playlistTracks[selectedIndex] || null; },
    control() { return Promise.resolve(this.snapshot()); },
    destroy() { destroyed = true; isPlaying = false; },
    get destroyed() { return destroyed; }
  };

  const context = {
    window: null,
    globalThis: null,
    document,
    location: { href: "https://open.spotify.com/playlist/primary" },
    history: { pushState() {} },
    console: { log() {}, error() {} },
    MutationObserver: null,
    setTimeout,
    clearTimeout,
    addEventListener(type, listener) {
      const listeners = globalListeners.get(type) || [];
      listeners.push(listener);
      globalListeners.set(type, listeners);
    },
    __studifyModeStore: {
      get() { return mode; },
      subscribe() { return () => {}; }
    },
    __studifyBackendClient: {},
    __studifyOfflinePlaybackCoordinator: { createCoordinator() { return coordinator; } },
    __studifyOfflineRoutingState: {
      createRoutingState() {
        return {
          load() { return Promise.resolve({ playlist: { key: "spotify:playlist:primary", name: "Primary" }, tracks: playlistTracks }); },
          playlists() { return [{ key: "spotify:playlist:primary", name: "Primary" }]; },
          installSidebarRouting() {},
          openByName() { return true; }
        };
      }
    },
    __studifyOfflineMediaBridge: {
      createMediaBridge() {
        return { activate() {}, sync() {}, deactivate() { mediaDeactivations += 1; } };
      }
    },
    __studifyOfflineLifecycle: {
      createLifecycle(callbacks) {
        lifecycleOptions = callbacks;
        return {
          start() { return callbacks.onEnterOffline({}); },
          getOfflineStatus() { return {}; },
          getOnlineStatus() { return {}; }
        };
      }
    },
    __studifyNativeBottomPlayerAdapter: {
      render() { return options.surfacesReady === false ? { ok: false, reason: "missing-native-bottom-player" } : { ok: true, reason: "ok" }; },
      clear() { bottomClears += 1; }
    },
    __studifyNativeSurfaceAdapters: {
      renderRightPanel() { return options.surfacesReady === false ? { ok: false, reason: "missing-native-right-panel" } : { ok: true, reason: "ok" }; },
      renderSidebar() { return options.surfacesReady === false ? { ok: false, reason: "missing-native-sidebar" } : { ok: true, reason: "ok" }; },
      clear() { surfaceClears += 1; }
    }
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  new vm.Script(rowAdapterSource, { filename: "nativePlaylistRowsAdapter.js" }).runInContext(context);
  new vm.Script(shellSource, { filename: "offlineShell.js" }).runInContext(context);

  return {
    context,
    rows,
    coordinator,
    dispatchGlobal(type, target) {
      const event = { target, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} };
      for (const listener of globalListeners.get(type) || []) listener(event);
    },
    enterOnline() { mode = "online"; return lifecycleOptions.onEnterOnline({}); },
    counts() { return { playCalls, bottomClears, surfaceClears, mediaDeactivations }; }
  };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

test("offline routing preserves the playlist opened through native Spotify UI", async () => {
  const playlist = { key: "spotify:playlist:primary", uri: "spotify:playlist:primary", name: "Primary" };
  const context = {
    window: null,
    globalThis: null,
    location: { href: "https://xpui.app.spotify.com/index.html" },
    document: { querySelector() { return null; }, addEventListener() {} },
    __studifyLastOpenedPlaylist: { name: "Primary", href: "/playlist/primary" },
    __studifyBackendClient: {
      getPlaylists() { return [playlist]; },
      resolvePlaylistKey(selection) { return selection && selection.name === "Primary" ? playlist.key : ""; },
      getPlaylistState(selection) { return Promise.resolve({ playlist: selection, tracks: [] }); }
    }
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  new vm.Script(routingSource, { filename: "routingState.js" }).runInContext(context);

  const routing = context.__studifyOfflineRoutingState.createRoutingState({ client: context.__studifyBackendClient });
  const state = await routing.load();
  assert.equal(state.playlist.uri, playlist.uri);
});

test("offline shell fails closed when required native surfaces are missing", async () => {
  const harness = createHarness({ withRows: false, surfacesReady: false });
  await flush();

  const status = harness.context.__studifyOfflineShell.getAdapterStatus();
  assert.equal(status.ok, false);
  assert.equal(status.nativeOnly, true);
  assert.equal(status.reason, "required-native-surface-unavailable");
  assert.ok(status.failures.some((failure) => failure.adapter === "playlistRows"));
});

test("native rows map and unavailable selection never starts playback", async () => {
  const harness = createHarness();
  await flush();

  assert.equal(harness.context.__studifyOfflineShell.getNativePlaylistRowsStatus().ok, true);
  assert.equal(harness.rows[0].getAttribute("data-studify-track-playable"), "false");
  const click = harness.rows[0].dispatch("click");
  await flush();

  assert.equal(click.defaultPrevented, true);
  assert.equal(harness.context.__studifyOfflineShell.getPlaybackSnapshot().selectedTrackKey, "spotify:track:unavailable");
  assert.equal(harness.context.__studifyOfflineShell.getPlaybackSnapshot().isPlaying, false);
  assert.equal(harness.counts().playCalls, 0);

  harness.rows[0].dispatch("dblclick");
  await flush();
  assert.equal(harness.counts().playCalls, 0);
  assert.equal(harness.rows[0].getAttribute("data-studify-playback-blocked"), "true");
});

test("playable native row activation delegates to the playback coordinator", async () => {
  const harness = createHarness();
  await flush();

  harness.rows[1].dispatch("dblclick");
  await flush();

  assert.equal(harness.counts().playCalls, 1);
  assert.equal(harness.context.__studifyOfflineShell.getPlaybackSnapshot().currentTrackKey, "spotify:track:playable");
  assert.equal(harness.context.__studifyOfflineShell.getPlaybackSnapshot().isPlaying, true);
});

test("returning online clears native annotations and releases playback ownership", async () => {
  const harness = createHarness();
  await flush();
  assert.equal(harness.rows[0].getAttribute("data-studify-track-row"), "true");

  await harness.enterOnline();

  assert.equal(harness.rows[0].getAttribute("data-studify-track-row"), null);
  assert.equal(harness.coordinator.destroyed, true);
  assert.deepEqual(harness.counts(), { playCalls: 0, bottomClears: 1, surfaceClears: 1, mediaDeactivations: 1 });
  assert.equal(harness.context.__studifyOfflineShell.getAdapterStatus().reason, "online");
});
