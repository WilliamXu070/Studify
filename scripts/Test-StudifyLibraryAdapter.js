const fs = require("fs");
const path = require("path");
const vm = require("vm");

const repoRoot = path.resolve(__dirname, "..");
const fixturePath = process.argv[2] || path.join(repoRoot, "labs", "spotx-lab", "workspace", "default", "offline-fixtures.json");
const bootstrapPath = process.argv[3] || path.join(repoRoot, "labs", "spotx-lab", "helpers", "js-helper", "spotxOfflineFixture", "bootstrap.js");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
assert(fixture.library, "fixture is missing embedded library");
assert(fixture.library.schemaVersion === 3, "fixture library must use schema v3");

const context = { window: null, sessionStorage: { getItem() { return null; } } };
context.window = context;
context.globalThis = context;
vm.createContext(context);
vm.runInContext(fs.readFileSync(bootstrapPath, "utf8"), context, { filename: bootstrapPath });

const bootstrap = context.__spotxOfflineFixtureModules && context.__spotxOfflineFixtureModules.bootstrap;
assert(bootstrap, "fixture bootstrap did not register");
const result = bootstrap.materializeLibrary(fixture.library);
assert(result.validation.ok, `schema-v3 validation failed: ${result.validation.errors.join(", ")}`);

const library = result.library;
const playlists = Array.from(library.playlistsByKey.values());
const songs = Array.from(library.songsByUri.values());
const unresolvedRefs = playlists.flatMap((playlist) => playlist.tracks || []).filter((ref) => !library.songsByUri.has(String(ref.uri || "")));
assert(playlists.length > 0, "runtime library has no playlists");
assert(unresolvedRefs.length === 0, "runtime library contains unresolved playlist track references");

console.log(JSON.stringify({
  schemaVersion: library.schemaVersion,
  playlists: playlists.length,
  defaultPlaylistKey: library.defaultPlaylistKey,
  firstPlaylist: playlists[0] && playlists[0].name,
  materializedSongs: songs.length,
  availableSongs: songs.filter((song) => song.music && song.music.status === "audio" && song.music.local).length,
  playlistTrackRefs: playlists.reduce((count, playlist) => count + (playlist.tracks || []).length, 0)
}, null, 2));
