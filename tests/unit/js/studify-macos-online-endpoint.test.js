const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const source = fs.readFileSync(
  path.resolve(
    process.cwd(),
    "scripts/macos/studify-macos-online-endpoint.js"
  ),
  "utf8"
);

function fixture(options = {}) {
  const listeners = new Map();
  const timers = [];
  const seeks = [];
  let progressMs = Number(options.progressMs || 30_000);
  let mode = String(options.mode || "online");
  const playerData = {
    playbackId: "playback-1",
    sessionId: "session-1",
    isPaused: false,
    repeat: Number(options.repeat || 0),
    item: {
      uri: "spotify:track:AAAAAAAAAAAAAAAAAAAAAA",
      duration: {
        milliseconds: Number(options.durationMs || 205_000)
      }
    }
  };
  const progress = {
    matches(selector) {
      return selector.includes("playback-progressbar");
    },
    closest() {
      return this;
    },
    getBoundingClientRect() {
      return { left: 100, right: 700, width: 600 };
    }
  };
  const document = {
    addEventListener(type, listener) {
      const entries = listeners.get(type) || [];
      entries.push(listener);
      listeners.set(type, entries);
    },
    removeEventListener(type, listener) {
      listeners.set(
        type,
        (listeners.get(type) || []).filter(
          (candidate) => candidate !== listener
        )
      );
    }
  };
  const window = {
    document,
    __studifyEmbeddedFixture: {
      studifyRuntimeConfig: {
        platform: String(options.platform || "macos"),
        mode: "online"
      }
    },
    __studifyModeStore: {
      get() {
        return mode;
      }
    },
    Spicetify: {
      Player: {
        data: playerData,
        getDuration() {
          return Number(
            playerData.item.duration.milliseconds
          );
        },
        getProgress() {
          return progressMs;
        },
        isPlaying() {
          return playerData.isPaused === false;
        },
        seek(targetMs) {
          seeks.push(targetMs);
          progressMs = targetMs;
          return options.seekResult;
        }
      },
      Platform: {
        PlayerAPI: {}
      }
    },
    setTimeout(callback, delayMs) {
      const timer = {
        callback,
        delayMs,
        canceled: false,
        ran: false
      };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      timer.canceled = true;
    }
  };

  Function("window", source)(window);

  function dispatch(type, overrides = {}) {
    const event = {
      pointerId: 7,
      clientX: 700,
      target: progress,
      composedPath() {
        return [progress, document];
      },
      ...overrides
    };
    for (const listener of listeners.get(type) || []) {
      listener(event);
    }
    return event;
  }

  function runNextTimer() {
    const timer = timers
      .filter((candidate) =>
        !candidate.canceled && !candidate.ran
      )
      .sort((left, right) => left.delayMs - right.delayMs)[0];
    if (!timer) return false;
    timer.ran = true;
    timer.callback();
    return true;
  }

  return {
    dispatch,
    playerData,
    progress,
    runNextTimer,
    seeks,
    timers,
    window,
    setMode(next) {
      mode = String(next);
    },
    setProgress(next) {
      progressMs = Number(next);
    }
  };
}

for (const repeat of [0, 1, 2]) {
  test(`stuck Online endpoint is normalized with repeat=${repeat} unchanged`, async () => {
    const runtime = fixture({ repeat });

    runtime.dispatch("pointerdown");
    runtime.setProgress(205_000);
    runtime.dispatch("pointerup");
    assert.equal(runtime.runNextTimer(), true);
    await Promise.resolve();

    assert.deepEqual(runtime.seeks, [204_000]);
    assert.equal(runtime.playerData.repeat, repeat);
    const state =
      runtime.window.__studifyMacOnlineEndpointCompletion.getState();
    assert.equal(state.exactEndpointReleaseCount, 1);
    assert.equal(state.normalizationCount, 1);
    assert.equal(state.normalizationAcceptedCount, 1);
    assert.equal(state.normalizationFailureCount, 0);
    assert.equal(state.lastNormalization.insetMs, 1000);
    assert.equal(runtime.runNextTimer(), false);
  });
}

test("short playable endpoint uses the bounded 250ms inset", () => {
  const runtime = fixture({ durationMs: 20_000 });

  runtime.dispatch("pointerdown");
  runtime.setProgress(20_000);
  runtime.dispatch("pointerup");
  runtime.runNextTimer();

  assert.deepEqual(runtime.seeks, [19_750]);
  assert.equal(
    runtime.window.__studifyMacOnlineEndpointCompletion
      .getState().lastNormalization.insetMs,
    250
  );
});

test("native Online item transition wins without normalization", () => {
  const runtime = fixture();

  runtime.dispatch("pointerdown");
  runtime.setProgress(205_000);
  runtime.dispatch("pointerup");
  runtime.playerData.item = {
    uri: "spotify:track:BBBBBBBBBBBBBBBBBBBBBB",
    duration: { milliseconds: 190_000 }
  };
  runtime.playerData.playbackId = "playback-2";
  runtime.playerData.sessionId = "session-2";
  runtime.setProgress(80);

  assert.equal(runtime.runNextTimer(), true);
  assert.deepEqual(runtime.seeks, []);
  const state =
    runtime.window.__studifyMacOnlineEndpointCompletion.getState();
  assert.equal(state.nativeTransitionCount, 1);
  assert.equal(state.normalizationCount, 0);
  assert.equal(runtime.runNextTimer(), false);
});

test("same-item Repeat One identity rotation is not normalized", () => {
  const runtime = fixture({ repeat: 2 });

  runtime.dispatch("pointerdown");
  runtime.setProgress(205_000);
  runtime.dispatch("pointerup");
  runtime.playerData.playbackId = "repeat-playback-2";
  runtime.playerData.sessionId = "repeat-session-2";
  runtime.setProgress(120);

  assert.equal(runtime.runNextTimer(), true);
  assert.deepEqual(runtime.seeks, []);
  const state =
    runtime.window.__studifyMacOnlineEndpointCompletion.getState();
  assert.equal(state.nativeTransitionCount, 1);
  assert.equal(state.normalizationCount, 0);
});

test("non-endpoint Online release is left entirely native", () => {
  const runtime = fixture();

  runtime.dispatch("pointerdown");
  runtime.dispatch("pointerup", { clientX: 680 });

  assert.deepEqual(runtime.seeks, []);
  assert.equal(runtime.timers.length, 0);
  const state =
    runtime.window.__studifyMacOnlineEndpointCompletion.getState();
  assert.equal(state.exactEndpointReleaseCount, 0);
  assert.equal(
    state.lastIgnoredReason,
    "pointer-release-not-at-endpoint"
  );
});

test("Offline and non-mac progress input are never observed", () => {
  for (const options of [
    { mode: "offline" },
    { platform: "windows" }
  ]) {
    const runtime = fixture(options);
    runtime.dispatch("pointerdown");
    runtime.setProgress(205_000);
    runtime.dispatch("pointerup");
    assert.deepEqual(runtime.seeks, []);
    assert.equal(runtime.timers.length, 0);
  }
});

test("mode transition to Offline cancels pending normalization", () => {
  const runtime = fixture();

  runtime.dispatch("pointerdown");
  runtime.setProgress(205_000);
  runtime.dispatch("pointerup");
  runtime.setMode("offline");

  assert.equal(runtime.runNextTimer(), true);
  assert.deepEqual(runtime.seeks, []);
  const state =
    runtime.window.__studifyMacOnlineEndpointCompletion.getState();
  assert.equal(state.normalizationCount, 0);
  assert.equal(state.lastIgnoredReason, "mode-not-online");
});

test("normalization never invokes Next, Play, Repeat, or Connect transfer", () => {
  const runtime = fixture();
  const forbidden = {
    next: 0,
    play: 0,
    setRepeat: 0,
    pullToLocalDevice: 0
  };
  runtime.window.Spicetify.Player.next = () => {
    forbidden.next += 1;
  };
  runtime.window.Spicetify.Player.play = () => {
    forbidden.play += 1;
  };
  runtime.window.Spicetify.Platform.PlayerAPI.setRepeat = () => {
    forbidden.setRepeat += 1;
  };
  runtime.window.Spicetify.Platform.ConnectAPI = {
    pullToLocalDevice() {
      forbidden.pullToLocalDevice += 1;
    }
  };

  runtime.dispatch("pointerdown");
  runtime.setProgress(205_000);
  runtime.dispatch("pointerup");
  runtime.runNextTimer();

  assert.deepEqual(forbidden, {
    next: 0,
    play: 0,
    setRepeat: 0,
    pullToLocalDevice: 0
  });
  assert.deepEqual(runtime.seeks, [204_000]);
});
