const fs = require("fs");
const path = require("path");
const vm = require("vm");

const repoRoot = path.resolve(__dirname, "..");
const fixturePath = process.argv[2] || path.join(repoRoot, "labs", "spotx-lab", "workspace", "default", "offline-fixtures.json");
const defaultHelperCandidates = [
  path.join(repoRoot, "labs", "spotx-lab", "helpers", "js-helper", "offlineFixture.js"),
  path.join(repoRoot, "js-helper", "offlineFixture.js"),
];
const helperPath = process.argv[3] || defaultHelperCandidates.find((candidate) => fs.existsSync(candidate)) || defaultHelperCandidates[0];

function noop() {}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function createBrowserContext() {
  const quietConsole = {
    log: noop,
    info: noop,
    warn: noop,
    error: noop,
    debug: noop,
  };

  class MutationObserver {
    observe() {}
    disconnect() {}
  }

  function XMLHttpRequest() {}
  XMLHttpRequest.prototype.open = function open() {};
  XMLHttpRequest.prototype.send = function send() {};
  XMLHttpRequest.prototype.addEventListener = function addEventListener() {};

  const document = {
    body: null,
    documentElement: {
      setAttribute: noop,
      getAttribute: () => "",
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: noop,
    createElement: () => ({
      setAttribute: noop,
      removeAttribute: noop,
      appendChild: noop,
      querySelector: () => null,
      querySelectorAll: () => [],
      getAttribute: () => "",
      style: {},
    }),
  };

  const window = {
    document,
    console: quietConsole,
    JSON,
    webpackChunkclient_web: [],
    setInterval: () => 0,
    setTimeout: () => 0,
    clearTimeout: noop,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: noop,
    requestIdleCallback: (callback) => {
      callback();
      return 0;
    },
    addEventListener: noop,
    dispatchEvent: noop,
    fetch: null,
    XMLHttpRequest,
    navigator: {},
    location: { href: "" },
  };

  const context = {
    window,
    document,
    console: quietConsole,
    JSON,
    MutationObserver,
    Navigator: function Navigator() {},
    Event: function Event() {},
    CustomEvent: function CustomEvent() {},
    setInterval: window.setInterval,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
    location: window.location,
  };
  context.globalThis = context;
  return context;
}

const placeholder = '/* SPOTX_OFFLINE_FIXTURES_JSON */ {"enabled":false,"tracks":[]}';
const helperSource = fs.readFileSync(helperPath, "utf8");

function prepareFixture(value) {
  const fixture = JSON.parse(JSON.stringify(value));
  fixture.forceOffline = false;
  fixture.patchNetworkData = false;
  fixture.deepElementPatch = false;
  fixture.renderSeededPlaylistFallback = false;
  return fixture;
}

function runHelperWithFixture(fixture) {
  const helperCode = helperSource.replace(placeholder, JSON.stringify(fixture));
  const context = createBrowserContext();
  vm.createContext(context);
  vm.runInContext(helperCode, context, { filename: helperPath });
  const library = context.window.__spotxLabStudifyLibrary;
  assert(library, "runtime helper did not expose __spotxLabStudifyLibrary");
  assert(library.playlistsByKey.size > 0, "runtime library has no playlists");
  assert(library.allTracks.length === fixture.tracks.length, "runtime materialized track count differs from legacy fixture count");
  return library;
}

const fixture = prepareFixture(JSON.parse(fs.readFileSync(fixturePath, "utf8")));
assert(fixture.library, "fixture is missing embedded library");
assert(fixture.library.schemaVersion === 1, "unexpected library schema version");

const library = runHelperWithFixture(fixture);

const legacyFixture = prepareFixture(fixture);
delete legacyFixture.library;
const legacyLibrary = runHelperWithFixture(legacyFixture);

const playlist = Array.from(library.playlistsByKey.values())[0];
const available = library.allTracks.filter((track) => track.localDownloadAvailable).length;

console.log(JSON.stringify({
  schemaVersion: fixture.library.schemaVersion,
  playlists: library.playlistsByKey.size,
  defaultPlaylistKey: library.defaultPlaylistKey,
  firstPlaylist: playlist && playlist.name,
  materializedTracks: library.allTracks.length,
  availableTracks: available,
  legacyFallbackTracks: legacyLibrary.allTracks.length,
}, null, 2));
