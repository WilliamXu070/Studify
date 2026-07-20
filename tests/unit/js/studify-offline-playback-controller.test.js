const assert = require("node:assert/strict");
const test = require("node:test");

const { createPlaybackStore } = require("../../../labs/spotx-lab/helpers/js-helper/studify/offline/playback/playbackStore.js");
const { createPlaybackController } = require("../../../labs/spotx-lab/helpers/js-helper/studify/offline/playback/playbackController.js");
const { createTransport } = require("../../../labs/spotx-lab/helpers/js-helper/studify/offline/playback/webAudioTransport.js");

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

test("local HTTP audio is fetched into a browser-safe blob source", async () => {
  const url = mediaUrl("summer.mp3");
  const store = createPlaybackStore({ tracks: [{ key: "summer", localDownloadUrl: url }] });
  const audio = new FakeAudio();
  let requested = "";
  const controller = createPlaybackController({
    store,
    audio,
    fetch(input) {
      requested = input;
      return Promise.resolve({ ok: true, blob() { return Promise.resolve(new Blob(["audio"])); } });
    }
  });

  await controller.playTrack("summer");
  assert.equal(requested, url);
  assert.match(audio.src, /^blob:/);
  assert.equal(audio.playCount, 1);
});

test("Web Audio transport decodes bytes and reports real context progress", async () => {
  const source = { connect() {}, start() {}, stop() {}, disconnect() {}, onended: null };
  const context = {
    currentTime: 0,
    state: "running",
    destination: {},
    createGain() { return { gain: { value: 1 }, connect() {} }; },
    createBufferSource() { return source; },
    decodeAudioData() { return Promise.resolve({ duration: 10 }); },
    close() {},
    resume() { return Promise.resolve(); }
  };
  function FakeAudioContext() { return context; }
  const transport = createTransport({
    AudioContextCtor: FakeAudioContext,
    fetch() { return Promise.resolve({ ok: true, arrayBuffer() { return Promise.resolve(new ArrayBuffer(8)); } }); }
  });
  transport.src = mediaUrl("summer.mp3");

  await transport.play();
  context.currentTime = 1.25;
  assert.equal(transport.paused, false);
  assert.equal(transport.readyState, 4);
  assert.equal(transport.currentTime, 1.25);
  transport.pause();
  assert.equal(transport.currentTime, 1.25);
  transport.destroy();
});

test("Web Audio transport ignores a stale decode after the source changes", async () => {
  const requests = [];
  const context = {
    currentTime: 0,
    state: "running",
    destination: {},
    createGain() { return { gain: { value: 1 }, connect() {} }; },
    createBufferSource() { return { connect() {}, start() {}, stop() {}, disconnect() {}, onended: null }; },
    decodeAudioData(bytes) { return Promise.resolve({ duration: new Uint8Array(bytes)[0] }); },
    close() {},
    resume() { return Promise.resolve(); }
  };
  const transport = createTransport({
    AudioContextCtor: function FakeAudioContext() { return context; },
    fetch(url) {
      return new Promise((resolve) => requests.push({ url, resolve }));
    }
  });

  transport.src = mediaUrl("first.mp3");
  const firstLoad = transport.load();
  await Promise.resolve();
  transport.src = mediaUrl("second.mp3");
  const secondPlay = transport.play();
  await Promise.resolve();

  requests[1].resolve({ ok: true, arrayBuffer() { return Promise.resolve(Uint8Array.of(8).buffer); } });
  await secondPlay;
  requests[0].resolve({ ok: true, arrayBuffer() { return Promise.resolve(Uint8Array.of(3).buffer); } });
  await firstLoad;

  assert.equal(transport.currentSrc, mediaUrl("second.mp3"));
  assert.equal(transport.duration, 8);
  assert.equal(transport.error, null);
  transport.destroy();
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

test("ended advances to the next playable track when repeat all is active", async () => {
  const { audio, controller, store } = controllerFixture();

  store.setRepeatMode("all");
  await controller.playTrack("summer");
  audio.currentTime = 152;
  audio.emit("ended");

  assert.equal(controller.snapshot().currentTrackKey, "grace");
  assert.equal(controller.snapshot().isPlaying, true);
  assert.equal(audio.src, mediaUrl("grace.flac"));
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
  assert.equal(controller.snapshot().repeatMode, "one");
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.playCount, 2);
  assert.equal(audio.src, mediaUrl("summer.flac"));
});

test("seek to end with repeat all advances to the next playable track", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  controller.cycleRepeat();
  audio.currentTime = 151.5;
  const snapshot = controller.seekTo(152000);

  assert.equal(snapshot.repeatMode, "all");
  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.positionMs, 0);
  assert.equal(snapshot.isPlaying, true);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.src, mediaUrl("grace.flac"));
  assert.equal(audio.playCount, 2);
});

test("seek to end with repeat one restarts the same audio source", async () => {
  const { audio, controller, store } = controllerFixture();

  store.setRepeatMode("one");
  await controller.playTrack("summer");
  audio.currentTime = 151.5;
  const snapshot = controller.seekTo(152000);

  assert.equal(snapshot.repeatMode, "one");
  assert.equal(snapshot.currentTrackKey, "summer");
  assert.equal(snapshot.positionMs, 0);
  assert.equal(snapshot.isPlaying, true);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.src, mediaUrl("summer.flac"));
  assert.equal(audio.playCount, 2);
});

test("seek near end follows repeat-all advancement", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("summer");
  controller.cycleRepeat();
  const snapshot = controller.seekTo(151500);

  assert.equal(snapshot.repeatMode, "all");
  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.positionMs, 0);
  assert.equal(snapshot.isPlaying, true);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.playCount, 2);
});

test("natural end stops after the last playable track when repeat is off", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("grace");
  audio.emit("ended");

  assert.equal(controller.snapshot().currentTrackKey, "grace");
  assert.equal(controller.snapshot().isPlaying, false);
  assert.equal(controller.snapshot().lastAction, "ended");
  assert.equal(audio.playCount, 1);
});

test("next at the queue boundary does not replay the current track", async () => {
  const { audio, controller } = controllerFixture();

  await controller.playTrack("grace");
  const snapshot = await controller.next();

  assert.equal(snapshot.currentTrackKey, "grace");
  assert.equal(snapshot.isPlaying, false);
  assert.equal(snapshot.lastAction, "nextBlocked");
  assert.equal(audio.playCount, 1);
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
