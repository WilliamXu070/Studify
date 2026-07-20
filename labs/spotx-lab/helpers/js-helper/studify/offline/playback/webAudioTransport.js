(function installStudifyWebAudioTransport(global) {
  "use strict";

  function createTransport(options) {
    const opts = options || {};
    const AudioContextCtor = opts.AudioContextCtor || global.AudioContext || global.webkitAudioContext;
    const fetchImpl = opts.fetch || global.fetch;
    if (typeof AudioContextCtor !== "function" || typeof fetchImpl !== "function") return null;

    const context = new AudioContextCtor({ latencyHint: "interactive" });
    const gain = context.createGain();
    gain.connect(context.destination);
    const listeners = {};
    let sourceUrl = "";
    let buffer = null;
    let bufferPromise = null;
    let source = null;
    let offsetSeconds = 0;
    let startedAt = 0;
    let playing = false;
    let muted = false;
    let volume = 1;
    let stopping = false;
    let progressTimer = 0;
    let lastError = null;
    let loadGeneration = 0;

    function emit(type) {
      (listeners[type] || []).slice().forEach(function notify(listener) {
        try { listener(); } catch (_) {}
      });
    }

    function currentTime() {
      const duration = buffer && Number(buffer.duration || 0) || 0;
      const value = playing ? context.currentTime - startedAt : offsetSeconds;
      return Math.max(0, duration ? Math.min(value, duration) : value);
    }

    function stopSource() {
      if (!source) return;
      const active = source;
      source = null;
      stopping = true;
      active.onended = null;
      try { active.stop(0); } catch (_) {}
      try { active.disconnect(); } catch (_) {}
      stopping = false;
    }

    function stopProgress() {
      if (progressTimer) global.clearInterval(progressTimer);
      progressTimer = 0;
    }

    function startProgress() {
      stopProgress();
      progressTimer = global.setInterval(function tick() { emit("timeupdate"); }, 200);
    }

    function loadBuffer() {
      if (buffer) return Promise.resolve(buffer);
      if (bufferPromise) return bufferPromise;
      if (!sourceUrl) return Promise.reject(new Error("Audio source is empty."));
      const requestedUrl = sourceUrl;
      const requestedGeneration = loadGeneration;
      bufferPromise = Promise.resolve(fetchImpl.call(global, requestedUrl, { cache: "no-store", mode: "cors" }))
        .then(function read(response) {
          if (!response || response.ok === false) throw new Error("Local audio request failed.");
          return response.arrayBuffer();
        }).then(function decode(bytes) {
          return context.decodeAudioData(bytes.slice(0));
        }).then(function loaded(decoded) {
          if (requestedGeneration !== loadGeneration || requestedUrl !== sourceUrl) {
            const stale = new Error("Audio source changed while loading.");
            stale.code = "studify-stale-audio-load";
            throw stale;
          }
          buffer = decoded;
          lastError = null;
          emit("loadedmetadata");
          return decoded;
        }).catch(function failed(error) {
          if (requestedGeneration === loadGeneration && requestedUrl === sourceUrl) {
            lastError = error;
            bufferPromise = null;
            emit("error");
          }
          throw error;
        });
      return bufferPromise;
    }

    function startAtOffset() {
      stopSource();
      const duration = Number(buffer && buffer.duration || 0);
      if (!duration) throw new Error("Decoded audio has no duration.");
      offsetSeconds = Math.max(0, Math.min(offsetSeconds, Math.max(0, duration - 0.02)));
      source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      source.onended = function ended() {
        if (stopping || !source) return;
        source = null;
        playing = false;
        offsetSeconds = duration;
        stopProgress();
        emit("timeupdate");
        emit("ended");
      };
      startedAt = context.currentTime - offsetSeconds;
      playing = true;
      source.start(0, offsetSeconds);
      startProgress();
    }

    const transport = {
      __studifyWebAudioTransport: true,
      addEventListener(type, listener) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(listener);
      },
      removeEventListener(type, listener) {
        listeners[type] = (listeners[type] || []).filter(function keep(entry) { return entry !== listener; });
      },
      load() { return loadBuffer().catch(function ignore() {}); },
      play() {
        return loadBuffer().then(function resume() {
          return context.state === "suspended" ? context.resume() : undefined;
        }).then(function start() {
          if (!playing) startAtOffset();
        });
      },
      pause() {
        if (!playing) return;
        offsetSeconds = currentTime();
        playing = false;
        stopSource();
        stopProgress();
        emit("timeupdate");
      },
      destroy() {
        loadGeneration += 1;
        transport.pause();
        stopProgress();
        try { context.close(); } catch (_) {}
      },
      get src() { return sourceUrl; },
      set src(value) {
        const next = String(value || "");
        if (next === sourceUrl) return;
        loadGeneration += 1;
        transport.pause();
        sourceUrl = next;
        buffer = null;
        bufferPromise = null;
        offsetSeconds = 0;
        lastError = null;
      },
      get currentSrc() { return sourceUrl; },
      get currentTime() { return currentTime(); },
      set currentTime(value) {
        const wasPlaying = playing;
        if (wasPlaying) transport.pause();
        offsetSeconds = Math.max(0, Number(value || 0));
        if (wasPlaying && buffer) startAtOffset();
        emit("timeupdate");
      },
      get duration() { return buffer ? Number(buffer.duration || 0) : NaN; },
      get paused() { return !playing; },
      get readyState() { return buffer ? 4 : 0; },
      get networkState() { return bufferPromise && !buffer ? 2 : 1; },
      get error() { return lastError; },
      get muted() { return muted; },
      set muted(value) { muted = Boolean(value); gain.gain.value = muted ? 0 : volume; },
      get volume() { return volume; },
      set volume(value) { volume = Math.max(0, Math.min(1, Number(value || 0))); gain.gain.value = muted ? 0 : volume; }
    };
    return transport;
  }

  const api = { version: "1.0.0", createTransport: createTransport };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (global) global.__studifyWebAudioTransport = api;
})(typeof window !== "undefined" ? window : globalThis);
