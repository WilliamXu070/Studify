import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const sourcePath = path.resolve(process.cwd(), "labs/spotx-lab/helpers/js-helper/studify/playlistScrollCapture.js");
const source = fs.readFileSync(sourcePath, "utf8");
const cacheKey = "studify.playlistDownloadCache.v1";

function element(tagName = "div", options = {}) {
  const attrs = new Map(Object.entries(options.attrs || {}));
  const children = [];
  const node = {
    tagName: tagName.toUpperCase(), children, parentElement: null, style: {},
    textContent: options.text || "", innerText: options.text || "",
    scrollTop: options.scrollTop || 0, scrollHeight: options.scrollHeight || 300, clientHeight: options.clientHeight || 300,
    naturalWidth: options.naturalWidth || 40, naturalHeight: options.naturalHeight || 40,
    currentSrc: options.currentSrc || "", src: options.src || "",
    setAttribute(name, value) { attrs.set(name, String(value)); if (name === "id") this.id = String(value); },
    getAttribute(name) { return attrs.get(name) || null; },
    removeAttribute(name) { attrs.delete(name); },
    appendChild(child) { child.parentElement = this; children.push(child); return child; },
    insertBefore(child, reference) {
      child.parentElement = this;
      const index = children.indexOf(reference);
      if (index < 0) children.push(child); else children.splice(index, 0, child);
      return child;
    },
    removeChild(child) { const index = children.indexOf(child); if (index >= 0) children.splice(index, 1); child.parentElement = null; },
    matches(selector) { return selector === "img" ? this.tagName === "IMG" : false; },
    closest() { return null; },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector) {
      const descendants = [];
      const collect = (child) => { descendants.push(child); child.children?.forEach(collect); };
      children.forEach(collect);
      if (selector.includes("a[href*=")) return descendants.filter((child) => child.tagName === "A");
      if (selector.includes("img")) return descendants.filter((child) => child.tagName === "IMG");
      if (selector.includes("[data-studify-download-marker]")) return descendants.filter((child) => child.getAttribute?.("data-studify-download-marker"));
      if (selector.includes("[role='gridcell']") || selector.includes("[role='cell']")) return descendants.filter((child) => ["gridcell", "cell"].includes(child.getAttribute?.("role")));
      return [];
    },
    dispatchEvent() {},
    getBoundingClientRect() { return { width: options.width || 500, height: options.height || 56, left: 0, top: 0 }; }
  };
  return node;
}

function row(position, title, artist, id) {
  const result = element("div", { text: `${position}\n${title}\n${artist}\nFixture Album\n2:03` });
  result.appendChild(element("a", { attrs: { href: `/track/${id}` }, text: title }));
  return result;
}

function v3Cache(playlists = {}, songs = {}) {
  return { schemaVersion: 3, updatedAt: "2026-06-05T00:00:00.000Z", playlists, songs };
}

function createHarness({ initialCache = null, fixture = {}, initialRows = [], title = "Primary" } = {}) {
  const storage = new Map();
  if (initialCache) storage.set(cacheKey, JSON.stringify(initialCache));
  const session = new Map();
  let rows = initialRows;
  let playlistTitle = title;
  let observerCallback = null;
  const main = element("main", { scrollHeight: 300, clientHeight: 300 });
  main.querySelectorAll = (selector) => selector.includes("tracklist-row") || selector.includes("role='row'") ? rows : [];
  const body = element("body", { text: "Fixture Owner · 2 songs" });
  const context = {
    window: null,
    document: {
      title: "",
      body,
      documentElement: main,
      scrollingElement: main,
      createElement: element,
      getElementById() { return null; },
      querySelector(selector) {
        if (selector === "main") return main;
        if (selector === "h1") return element("h1", { text: playlistTitle });
        return null;
      },
      querySelectorAll(selector) { return selector === "*" ? [] : main.querySelectorAll(selector); },
      head: { appendChild() {} }
    },
    location: { href: "https://xpui.app.spotify.com/index.html" },
    Event: class Event { constructor(type) { this.type = type; } },
    MutationObserver: class MutationObserver {
      constructor(callback) { observerCallback = callback; }
      observe() {}
    },
    setTimeout(callback) { callback(); return 1; },
    clearTimeout() {},
    addEventListener() {},
    getComputedStyle() { return { display: "block", visibility: "visible", opacity: "1", backgroundImage: "", backgroundColor: "" }; },
    localStorage: {
      getItem(key) { return storage.get(key) || null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); }
    },
    sessionStorage: {
      getItem(key) { return session.get(key) || null; },
      setItem(key, value) { session.set(key, value); }
    },
    __studifyEmbeddedFixture: fixture
  };
  context.window = context;
  vm.createContext(context);
  new vm.Script(source, { filename: sourcePath }).runInContext(context);
  return {
    api: context.__studifyPlaylistScrollCapture,
    storage,
    session,
    setRows(next) { rows = next; },
    setTitle(next) { playlistTitle = next; },
    notifyRowsChanged() { observerCallback?.([{ type: "childList", addedNodes: rows, removedNodes: [] }]); }
  };
}

test("playlist capture rejects v1 and v2 imports at the browser boundary", () => {
  const { api, storage } = createHarness({ initialCache: { schemaVersion: 2, playlists: {}, songs: {} } });
  assert.equal(api.getDownloadCache().schemaVersion, 3);
  assert.equal(api.error, "unsupported-cache-schema");
  assert.equal(api.importDownloadCache({ schemaVersion: 1, playlists: {}, tracks: {} }), false);
  assert.equal(api.importDownloadCache({ schemaVersion: 2, playlists: {}, songs: {} }), false);
  assert.equal(api.importDownloadCache({ schemaVersion: 3, playlists: { broken: { uri: "broken", tracks: [{}] } }, songs: {} }), false);
  assert.equal(JSON.parse(storage.get(cacheKey)).schemaVersion, 2);
});

test("playlist capture normalizes the legacy Liked Songs identity", () => {
  const legacyUri = "studify:special:liked-songs";
  const canonicalUri = "spotify:collection:tracks";
  const songUri = "spotify:track:liked";
  const legacy = v3Cache(
    { [legacyUri]: { uri: legacyUri, name: "Liked Songs", tracks: [{ uri: songUri, position: 1 }] } },
    { [songUri]: { uri: songUri, name: "Liked", authors: ["Artist"], image: {}, music: { local: "", status: "metadata" }, playlists: [{ uri: legacyUri, position: 1 }] } }
  );
  const { api, storage } = createHarness({ initialCache: legacy });
  const normalized = api.getDownloadCache();
  assert.equal(normalized.playlists[legacyUri], undefined);
  assert.equal(normalized.playlists[canonicalUri].kind, "liked-songs");
  assert.deepEqual(JSON.parse(JSON.stringify(normalized.songs[songUri].playlists.map((entry) => entry.uri))), [canonicalUri]);
  assert.ok(JSON.parse(storage.get(cacheKey)).playlists[canonicalUri]);
});

test("playlist capture persists canonical v3 and preserves existing audio", async () => {
  const playlistUri = "spotify:playlist:primary";
  const songUri = "spotify:track:one";
  const existing = v3Cache(
    { [playlistUri]: { uri: playlistUri, name: "Primary", owner: "", image: { local: "", remote: "", candidates: [] }, tracks: [{ uri: songUri, position: 1 }] } },
    {
      [songUri]: {
        uri: songUri,
        name: "One",
        authors: ["Artist"],
        album: "",
        image: { local: "artwork/one.jpg", remote: "", candidates: [] },
        music: {
          local: "Artist/One.mp3",
          localRoot: "C:\\Users\\Fixture\\Desktop\\Spotify",
          status: "audio",
          durationMs: 183000,
          size: 123456,
          mtimeMs: 1770000000000,
          artworkIdentity: "spotify-image:one",
          provenance: { type: "desktop-import", fingerprint: "fixture" }
        },
        playlists: [{ uri: playlistUri, name: "Primary", position: 1 }]
      }
    }
  );
  const harness = createHarness({ initialCache: existing, initialRows: [row(1, "One", "Artist", "one"), row(2, "Two", "Artist", "two")] });
  await harness.api.start({ playlist: { uri: playlistUri, name: "Primary" } }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });

  const persisted = JSON.parse(harness.storage.get(cacheKey));
  assert.equal(persisted.schemaVersion, 3);
  assert.equal("downloads" in persisted, false);
  assert.equal("songPlaylists" in persisted, false);
  assert.deepEqual(persisted.playlists[playlistUri].tracks.map((ref) => ref.uri), [songUri, "spotify:track:two"]);
  assert.deepEqual(persisted.songs[songUri].music, existing.songs[songUri].music);
  assert.equal(persisted.songs["spotify:track:two"].music.status, "metadata");
});

test("playlist capture normalization never strips schema-v3 Desktop media identity", () => {
  const playlistUri = "spotify:playlist:primary";
  const songUri = "spotify:track:one";
  const music = {
    local: "Artist/One.flac",
    localRoot: "C:\\Users\\Fixture\\Desktop\\Spotify",
    status: "audio",
    duration: 183,
    durationMs: 183000,
    size: 654321,
    mtime: 1770000000,
    mtimeMs: 1770000000000,
    artworkIdentity: "spotify-image:one",
    provenance: { type: "soulseek-download", jobId: "job-one" }
  };
  const cache = v3Cache(
    { [playlistUri]: { uri: playlistUri, name: "Primary", tracks: [{ uri: songUri, position: 1 }] } },
    {
      [songUri]: {
        uri: songUri,
        name: "One",
        authors: ["Artist"],
        image: {},
        music,
        playlists: [{ uri: playlistUri, position: 1 }]
      }
    }
  );

  const { api, storage } = createHarness({ initialCache: cache });
  assert.deepEqual(JSON.parse(JSON.stringify(api.getDownloadCache().songs[songUri].music)), music);
  assert.deepEqual(JSON.parse(storage.get(cacheKey)).songs[songUri].music, music);
});

test("playlist capture isolates playlists and records shared-song memberships", async () => {
  const sharedRow = row(1, "Shared", "Artist", "shared");
  const harness = createHarness({ initialRows: [sharedRow], title: "Primary" });
  await harness.api.start({ captureMode: "membership", playlist: { uri: "spotify:playlist:primary", name: "Primary" } }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });
  harness.setTitle("Secondary");
  harness.setRows([row(1, "Shared", "Artist", "shared")]);
  await harness.api.start({ captureMode: "membership", playlist: { uri: "spotify:playlist:secondary", name: "Secondary" } }, { maxSteps: 1, delayMs: 1, maxElapsedMs: 100 });

  const persisted = JSON.parse(harness.storage.get(cacheKey));
  assert.deepEqual(Object.keys(persisted.playlists).sort(), ["spotify:playlist:primary", "spotify:playlist:secondary"]);
  assert.equal(Object.keys(persisted.songs).length, 1);
  assert.deepEqual(persisted.songs["spotify:track:shared"].playlists.map((entry) => entry.uri).sort(), ["spotify:playlist:primary", "spotify:playlist:secondary"]);
});

test("playlist capture imports v3 seeds without overwriting existing song audio", () => {
  const songUri = "spotify:track:shared";
  const existing = v3Cache({}, {
    [songUri]: { uri: songUri, name: "Shared", authors: [], album: "", image: { local: "", remote: "", candidates: [] }, music: { local: "audio/shared.mp3", status: "audio" }, playlists: [] }
  });
  const incoming = v3Cache({}, {
    [songUri]: { uri: songUri, name: "Shared Updated", authors: ["Artist"], album: "Album", image: { local: "", remote: "", candidates: [] }, music: { local: "", status: "metadata" }, playlists: [] }
  });
  const { api } = createHarness({ initialCache: existing });
  assert.equal(api.importDownloadCache(incoming), true);
  const merged = api.getDownloadCache();
  assert.equal(merged.songs[songUri].name, "Shared Updated");
  assert.equal(merged.songs[songUri].music.local, "audio/shared.mp3");
});

test("playlist capture reapplies downloaded markers after native rows are recreated", () => {
  const playlistUri = "spotify:playlist:primary";
  const songUri = "spotify:track:one";
  const cached = v3Cache(
    { [playlistUri]: { uri: playlistUri, name: "Primary", owner: "", image: { local: "", remote: "", candidates: [] }, tracks: [{ uri: songUri, position: 1 }] } },
    { [songUri]: { uri: songUri, name: "One", authors: ["Artist"], album: "", image: { local: "", remote: "", candidates: [] }, music: { local: "audio/one.mp3", status: "audio" }, playlists: [{ uri: playlistUri, name: "Primary", position: 1 }] } }
  );
  const first = row(1, "One", "Artist", "one");
  const harness = createHarness({ initialCache: cached, initialRows: [first] });
  harness.api.applyCachedDownloadedMarkers();
  assert.equal(first.querySelector("[data-studify-download-marker]").getAttribute("aria-label"), "Downloaded");

  const replacement = row(1, "One", "Artist", "one");
  harness.setRows([replacement]);
  harness.notifyRowsChanged();
  assert.equal(replacement.querySelector("[data-studify-download-marker]").getAttribute("aria-label"), "Downloaded");
});
