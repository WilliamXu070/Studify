(function installStudifyOfflinePlaybackController(global) {
  const API_NAME = "__studifyOfflinePlaybackControllerFactory";
  const storeApi = global && global.__studifyOfflinePlaybackStoreFactory || (typeof require === "function" ? require("./playbackStore.js") : null);
  const selectorApi = global && global.__studifyOfflinePlaybackSelectors || (typeof require === "function" ? require("./playbackSelectors.js") : null);

  function createPlaybackController(options) {
    const opts = options || {};
    const store = opts.store || storeApi.createPlaybackStore(opts);
    const selectors = opts.selectors || selectorApi;
    const webAudioFactory = global && global.__studifyWebAudioTransport;
    const audio = opts.audio || webAudioFactory && webAudioFactory.createTransport({
      AudioContextCtor: global && (global.AudioContext || global.webkitAudioContext),
      fetch: global && global.fetch
    }) || createAudio(opts.AudioCtor || (global && global.Audio));
    const listeners = [];
    const sourcePromises = {};
    const objectUrls = [];
    let destroyed = false;
    let lastSrc = "";

    function addAudioListener(type, listener) {
      if (!audio || typeof audio.addEventListener !== "function") return;
      audio.addEventListener(type, listener);
      listeners.push({ type: type, listener: listener });
    }

    function removeAudioListeners() {
      if (!audio || typeof audio.removeEventListener !== "function") return;
      listeners.splice(0).forEach(function remove(entry) {
        audio.removeEventListener(entry.type, entry.listener);
      });
    }

    function currentTrack() {
      return selectors.currentTrack(store.snapshot());
    }

    function trackAudioSource(track) {
      return normalizeAudioSource(String(track && (track.localDownloadUrl || track.localMediaUrl || track.audioUrl || track.src) || ""));
    }

    function prepareAudioSource(track) {
      const src = trackAudioSource(track);
      if (audio && audio.__studifyWebAudioTransport) return src;
      const fetchImpl = opts.fetch || global && global.document && global.fetch;
      const urlApi = global && global.URL;
      if (!src || !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(src) ||
          typeof fetchImpl !== "function" || !urlApi || typeof urlApi.createObjectURL !== "function") {
        return src;
      }
      if (!sourcePromises[src]) {
        sourcePromises[src] = Promise.resolve(fetchImpl.call(global, src, { cache: "no-store", mode: "cors" }))
          .then(function read(response) {
            if (!response || response.ok === false || typeof response.blob !== "function") {
              throw new Error("Local audio request failed.");
            }
            return response.blob();
          }).then(function createUrl(blob) {
            const objectUrl = urlApi.createObjectURL(blob);
            objectUrls.push(objectUrl);
            return objectUrl;
          });
      }
      return sourcePromises[src];
    }

    function syncAudioSource(src) {
      if (!src) return "";
      if (audio.src !== src) {
        audio.src = src;
        try { audio.currentTime = 0; } catch (_) {}
        try { if (typeof audio.load === "function") audio.load(); } catch (_) {}
      }
      lastSrc = src;
      return src;
    }

    function normalizeAudioSource(src) {
      if (!src || !/^file:\/\//i.test(src)) return src;
      const base = String(opts.localMediaBaseUrl || global && global.__studifyLocalMediaBaseUrl || "http://127.0.0.1:43879/media").replace(/\/+$/, "");
      const path = decodeURIComponent(src.replace(/^file:\/\/\/?/i, ""));
      const normalized = path.replace(/\\/g, "/");
      const fileName = normalized.split("/").filter(Boolean).pop() || "";
      return fileName ? base + "/" + encodeURIComponent(fileName) : src;
    }

    function playCurrent() {
      if (destroyed) return Promise.resolve(store.snapshot());
      const track = currentTrack();
      const requestedKey = String(track && track.key || "");
      if (!track || !track.playable || !trackAudioSource(track)) {
        store.pause();
        return Promise.resolve(store.snapshot());
      }
      function playPrepared(src) {
        if (requestedKey !== String(currentTrack() && currentTrack().key || "")) return store.snapshot();
        syncAudioSource(src);
        const playResult = typeof audio.play === "function" ? audio.play() : Promise.resolve();
        store.play();
        return Promise.resolve(playResult).then(function played() {
          return store.snapshot();
        }).catch(function failed() {
          if (!audio || audio.paused !== false) store.pause();
          return store.snapshot();
        });
      }
      const prepared = prepareAudioSource(track);
      if (!prepared || typeof prepared.then !== "function") return playPrepared(prepared);
      return prepared.then(playPrepared).catch(function sourceFailed() {
        store.pause();
        return store.snapshot();
      });
    }

    function playTrack(trackKey) {
      const nextSnapshot = store.playTrack(trackKey);
      if (
        !nextSnapshot ||
        nextSnapshot.lastAction === "playTrackBlocked" ||
        nextSnapshot.lastAction === "playTrackMissing"
      ) {
        pause();
        return Promise.resolve(store.snapshot());
      }
      return playCurrent();
    }

    function play() {
      return playCurrent();
    }

    function pause() {
      if (audio && typeof audio.pause === "function") {
        audio.pause();
      }
      return store.pause();
    }

    function togglePlay() {
      return store.snapshot().isPlaying ? Promise.resolve(pause()) : play();
    }

    function next() {
      const snapshot = store.next();
      if (!snapshot.isPlaying && snapshot.lastAction === "nextBlocked") {
        if (audio && typeof audio.pause === "function") audio.pause();
        return Promise.resolve(snapshot);
      }
      return playCurrent();
    }

    function previous() {
      store.previous();
      return playCurrent();
    }

    function cycleRepeat() {
      return store.cycleRepeat();
    }

    function toggleShuffle() {
      return store.toggleShuffle();
    }

    function seekTo(positionMs) {
      const nextPosition = Number(positionMs || 0);
      const snapshot = store.snapshot();
      const durationMs = Number(snapshot.durationMs || currentTrack() && currentTrack().durationMs || 0);
      const endThresholdMs = Math.max(250, Math.min(1000, durationMs * 0.01));
      if (durationMs > 0 && nextPosition >= durationMs - endThresholdMs) {
        return finishCurrentTrack();
      }
      if (audio) {
        audio.currentTime = Math.max(0, nextPosition / 1000);
      }
      return store.seekTo(nextPosition);
    }

    function finishCurrentTrack() {
      store.markEnded();
      const snapshot = store.snapshot();
      if (!snapshot.isPlaying || !snapshot.currentTrackKey) {
        if (audio) {
          if (typeof audio.pause === "function") {
            audio.pause();
          }
          audio.currentTime = 0;
        }
        return snapshot;
      }
      if (audio) {
        audio.currentTime = 0;
      }
      playCurrent();
      return store.snapshot();
    }

    function onEnded() {
      finishCurrentTrack();
    }

    function onTimeUpdate() {
      const positionMs = Math.round(Number(audio && audio.currentTime || 0) * 1000);
      const durationMs = Number.isFinite(Number(audio && audio.duration)) ? Math.round(Number(audio.duration || 0) * 1000) : store.snapshot().durationMs;
      store.updateProgress(positionMs, durationMs);
    }

    function onError() {
      store.pause();
    }

    function loadPlaylist(payload) {
      return store.loadPlaylist(payload || {});
    }

    function destroy() {
      destroyed = true;
      pause();
      removeAudioListeners();
      if (audio && typeof audio.destroy === "function") audio.destroy();
      if (global && global.URL && typeof global.URL.revokeObjectURL === "function") {
        objectUrls.splice(0).forEach(function revoke(url) { global.URL.revokeObjectURL(url); });
      }
    }

    addAudioListener("ended", onEnded);
    addAudioListener("timeupdate", onTimeUpdate);
    addAudioListener("error", onError);

    return {
      version: "1.0.0",
      audio: audio,
      cycleRepeat: cycleRepeat,
      destroy: destroy,
      lastSrc: function getLastSrc() { return lastSrc; },
      loadPlaylist: loadPlaylist,
      next: next,
      pause: pause,
      play: play,
      playTrack: playTrack,
      previous: previous,
      seekTo: seekTo,
      snapshot: store.snapshot,
      subscribe: store.subscribe,
      togglePlay: togglePlay,
      toggleShuffle: toggleShuffle
    };
  }

  function createAudio(AudioCtor) {
    if (typeof AudioCtor !== "function") {
      throw new Error("Audio constructor is required for Studify playback controller.");
    }
    return new AudioCtor();
  }

  const api = {
    version: "1.0.0",
    createPlaybackController: createPlaybackController
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (global) {
    global[API_NAME] = api;
  }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null));
