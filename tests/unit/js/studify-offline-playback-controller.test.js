const assert = require("node:assert/strict");
const test = require("node:test");

const { createPlaybackStore } = require("../../../labs/spotx-lab/helpers/js-helper/studify/offline/playback/playbackStore.js");
const { createPlaybackController } = require("../../../labs/spotx-lab/helpers/js-helper/studify/offline/playback/playbackController.js");

class FakeAudio {
  constructor() {
    this.src = "";
    this.currentTime = 0;
    this.duration = 10;
    this.playCount = 0;
    this.pauseCount = 0;
    this.listeners = new Map();
    this.failPlay = false;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    this.listeners.set(type, listeners.filter((entry) => entry !== listener));
  }

  emit(type) {
    for (const listener of this.listeners.get(type) || []) {
      listener();
    }
  }

  play() {
    this.playCount += 1;
    return this.failPlay ? Promise.reject(new Error("blocked")) : Promise.resolve();
  }

  pause() {
    this.pauseCount += 1;
  }
}

function tracks() {
  return [
    {
      key: "summer",
      title: "summer depression",
      durationMs: 152000,
      localDownloadUrl: "file:///music/summer.flac"
    },
    {
      key: "missing",
      title: "Missing",
      durationMs: 90000,
      localDownloadAvailable: false
    },
    {
      key: "grace",
      title: "Grace",
      durationMs: 147000,
      localMediaUrl: "file:///music/grace.flac"
    }
  ];
}

function controllerFixture() {
  const store = createPlaybackStore({ tracks: tracks() });
  const audio = new FakeAudio();
  const controller = createPlaybackController({ store, audio });
  return { audio, controller, store };
}

function mediaUrl(fileName) {
  return `http://127.0.0.1:43879/media/${fileName}`;
}

test("playTrack sets audio source and starts transport", async () => {
  const { audio, controller } = controllerFixture();

  const snapshot = await controller.playTrack("summer");

  assert.equal(audio.src, mediaUrl("summer.flac"));
  assert.equal(audio.playCount, 1);
  assert.equal(snapshot.isPlaying, true);
  assert.equal(snapshot.currentTrackKey, "summer");
});

test("pause pauses transport and state", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  const snapshot = controller.pause();

  assert.equal(audio.pauseCount, 1);
  assert.equal(snapshot.isPlaying, false);
});

test("next changes audio source to next playable track", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  const snapshot = await controller.next();

  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(audio.src, mediaUrl("grace.flac"));
  assert.equal(audio.playCount, 2);
});

test("ended restarts current track and keeps playing when repeat all is active", async () => {
  const { audio, controller, store } = controllerFixture();

  store.setRepeatMode("all");
  await controller.playTrack("summer");
  audio.currentTime = 152;
  audio.emit("ended");

  assert.equal(controller.snapshot().currentTrackKey, "summer");
  assert.equal(controller.snapshot().isPlaying, true);
  assert.equal(audio.src, mediaUrl("summer.flac"));
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.playCount, 2);
});

test("repeat one restarts the same track after ended", async () => {
  const { audio, controller, store } = controllerFixture();

  store.setRepeatMode("one");
  await controller.playTrack("summer");
  audio.currentTime = 12;
  audio.emit("ended");

  assert.equal(controller.snapshot().currentTrackKey, "summer");
  assert.equal(controller.snapshot().positionMs, 0);
  assert.equal(controller.snapshot().isPlaying, true);
  assert.equal(controller.snapshot().repeatMode, "off");
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.playCount, 2);
  assert.equal(audio.src, mediaUrl("summer.flac"));
});

test("seek to end with one-click repeat all restarts the current track", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  controller.cycleRepeat();
  audio.currentTime = 151.5;
  const snapshot = controller.seekTo(152000);

  assert.equal(snapshot.repeatMode, "all");
  assert.equal(snapshot.currentTrackKey, "summer");
  assert.equal(snapshot.positionMs, 0);
  assert.equal(snapshot.isPlaying, true);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.src, mediaUrl("summer.flac"));
  assert.equal(audio.playCount, 2);
});

test("seek to end with repeat one restarts the same audio source", async () => {
  const { audio, controller, store } = controllerFixture();

  store.setRepeatMode("one");
  await controller.playTrack("summer");
  audio.currentTime = 151.5;
  const snapshot = controller.seekTo(152000);

  assert.equal(snapshot.repeatMode, "off");
  assert.equal(snapshot.currentTrackKey, "summer");
  assert.equal(snapshot.positionMs, 0);
  assert.equal(snapshot.isPlaying, true);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.src, mediaUrl("summer.flac"));
  assert.equal(audio.playCount, 2);
});

test("seek near end follows repeat handling", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  controller.cycleRepeat();
  const snapshot = controller.seekTo(151500);

  assert.equal(snapshot.repeatMode, "all");
  assert.equal(snapshot.currentTrackKey, "summer");
  assert.equal(snapshot.positionMs, 0);
  assert.equal(snapshot.isPlaying, true);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.playCount, 2);
});

test("unavailable track does not replace current audio source", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  const snapshot = await controller.playTrack("missing");

  assert.equal(audio.src, mediaUrl("summer.flac"));
  assert.equal(snapshot.currentTrackKey, "summer");
  assert.equal(snapshot.selectedTrackKey, "missing");
  assert.equal(snapshot.isPlaying, false);
});

test("timeupdate synchronizes position and duration", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  audio.currentTime = 2.25;
  audio.duration = 8.5;
  audio.emit("timeupdate");

  assert.equal(controller.snapshot().positionMs, 2250);
  assert.equal(controller.snapshot().durationMs, 8500);
});

test("transport error pauses playback state", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  audio.emit("error");

  assert.equal(controller.snapshot().isPlaying, false);
});

test("destroy removes transport listeners and pauses", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  controller.destroy();
  audio.currentTime = 6;
  audio.emit("timeupdate");

  assert.equal(audio.pauseCount, 1);
  assert.notEqual(controller.snapshot().positionMs, 6000);
});
