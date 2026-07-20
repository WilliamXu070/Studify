const assert = require("node:assert/strict");
const test = require("node:test");

const queue = require("../../../labs/spotx-lab/helpers/js-helper/studify/offline/playback/playbackQueue.js");
const selectors = require("../../../labs/spotx-lab/helpers/js-helper/studify/offline/playback/playbackSelectors.js");
const { createPlaybackStore } = require("../../../labs/spotx-lab/helpers/js-helper/studify/offline/playback/playbackStore.js");

function tracks() {
  return [
    {
      key: "metadata-only",
      title: "Metadata Only",
      artists: "No File",
      durationMs: 1000,
      localDownloadAvailable: false
    },
    {
      key: "summer",
      title: "summer depression",
      artists: "girl in red",
      durationMs: 152000,
      localDownloadAvailable: true,
      localDownloadUrl: "file:///music/summer.flac"
    },
    {
      key: "grace",
      title: "Grace",
      artists: "Surfaces",
      durationMs: 147000,
      localMediaUrl: "file:///music/grace.flac"
    },
    {
      key: "pending",
      title: "Pending Audio",
      artists: "No File",
      durationMs: 120000,
      localDownloadAvailable: true
    }
  ];
}

test("queue marks playable rows only when local audio exists", () => {
  const built = queue.createQueue(tracks());

  assert.deepEqual(built.trackKeys, ["metadata-only", "summer", "grace", "pending"]);
  assert.deepEqual(built.playableTrackKeys, ["summer", "grace"]);
  assert.equal(built.entries[0].playable, false);
  assert.equal(built.entries[1].playable, true);
  assert.equal(built.entries[2].playable, true);
  assert.equal(built.entries[3].playable, false);
});

test("store loads first playable track and keeps unavailable rows in queue", () => {
  const store = createPlaybackStore();
  const snapshot = store.loadPlaylist({
    playlistKey: "spotify:playlist:primary",
    playlistName: "Primary cached playlist",
    tracks: tracks()
  });

  assert.equal(snapshot.playlistKey, "spotify:playlist:primary");
  assert.equal(snapshot.queue.entries.length, 4);
  assert.equal(snapshot.currentTrackKey, "summer");
  assert.equal(snapshot.queueIndex, 1);
  assert.equal(snapshot.isPlaying, false);
  assert.equal(selectors.queueIntegrity(snapshot).ok, true);
});

test("playTrack starts playable rows and blocks metadata-only rows", () => {
  const store = createPlaybackStore({ tracks: tracks() });

  let snapshot = store.playTrack("grace");
  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.isPlaying, true);
  assert.equal(snapshot.lastAction, "playTrack");

  snapshot = store.playTrack("metadata-only");
  assert.equal(snapshot.selectedTrackKey, "metadata-only");
  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.isPlaying, false);
  assert.equal(snapshot.lastAction, "playTrackBlocked");
});

test("play, pause, and togglePlay respect playable current track", () => {
  const store = createPlaybackStore({ tracks: tracks() });

  assert.equal(store.play().isPlaying, true);
  assert.equal(store.pause().isPlaying, false);
  assert.equal(store.togglePlay().isPlaying, true);
  assert.equal(store.togglePlay().isPlaying, false);
});

test("next and previous skip unavailable rows", () => {
  const store = createPlaybackStore({ tracks: tracks() });

  let snapshot = store.play();
  assert.equal(snapshot.currentTrackKey, "summer");
  assert.equal(snapshot.isPlaying, true);

  snapshot = store.next();
  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.isPlaying, true);

  snapshot = store.next();
  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.isPlaying, false);
  assert.equal(snapshot.lastAction, "nextBlocked");

  snapshot = store.previous();
  assert.equal(snapshot.currentTrackKey, "summer");
});

test("natural end advances and stops at the queue boundary when repeat is off", () => {
  const store = createPlaybackStore({ tracks: tracks() });

  store.playTrack("summer");
  let snapshot = store.markEnded();
  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.isPlaying, true);

  snapshot = store.markEnded();
  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.isPlaying, false);
  assert.equal(snapshot.lastAction, "ended");
});

test("repeat all advances and wraps only at queue end", () => {
  const store = createPlaybackStore({ tracks: tracks() });

  store.playTrack("summer");
  store.setRepeatMode("all");
  let snapshot = store.markEnded();
  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.positionMs, 0);
  assert.equal(snapshot.isPlaying, true);

  snapshot = store.markEnded();
  assert.equal(snapshot.currentTrackKey, "summer");
  assert.equal(snapshot.isPlaying, true);
});

test("repeat one restarts the current track and remains enabled", () => {
  const store = createPlaybackStore({ tracks: tracks() });

  store.playTrack("summer");
  store.setRepeatMode("one");
  const snapshot = store.markEnded();
  assert.equal(snapshot.currentTrackKey, "summer");
  assert.equal(snapshot.positionMs, 0);
  assert.equal(snapshot.isPlaying, true);
  assert.equal(snapshot.repeatMode, "one");
});

test("shuffle navigation remains inside playable queue", () => {
  const store = createPlaybackStore({ tracks: tracks() });
  store.setRepeatMode("all");
  let snapshot = store.toggleShuffle();
  assert.equal(snapshot.shuffleEnabled, true);

  const seen = new Set();
  for (let index = 0; index < 6; index += 1) {
    snapshot = store.next();
    seen.add(snapshot.currentTrackKey);
    assert.equal(snapshot.queue.playableTrackKeys.includes(snapshot.currentTrackKey), true);
  }
  assert.equal(seen.size >= 1, true);
});

test("seek clamps to known duration", () => {
  const store = createPlaybackStore({ tracks: tracks() });

  let snapshot = store.seekTo(999999);
  assert.equal(snapshot.positionMs, 152000);

  snapshot = store.seekTo(-100);
  assert.equal(snapshot.positionMs, 0);
});

test("subscribers receive initial and changed snapshots", () => {
  const store = createPlaybackStore({ tracks: tracks() });
  const received = [];
  const unsubscribe = store.subscribe((snapshot) => {
    received.push(selectors.uiSnapshot(snapshot));
  });

  store.play();
  store.next();
  unsubscribe();
  store.pause();

  assert.equal(received.length, 3);
  assert.equal(received[0].currentTrackKey, "summer");
  assert.equal(received[1].isPlaying, true);
  assert.equal(received[2].currentTrackKey, "grace");
});
