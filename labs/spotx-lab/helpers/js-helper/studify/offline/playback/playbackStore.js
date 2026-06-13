(function installStudifyOfflinePlaybackStore(global) {
  const API_NAME = "__studifyOfflinePlaybackStoreFactory";
  const queueApi = global && global.__studifyOfflinePlaybackQueue || (typeof require === "function" ? require("./playbackQueue.js") : null);

  function createPlaybackStore(options) {
    const queue = queueApi && queueApi.createQueue ? queueApi : null;
    if (!queue) {
      throw new Error("Studify playback queue module is required.");
    }

    const listeners = [];
    let state = initialState(options || {});

    function snapshot() {
      return freezeSnapshot(state);
    }

    function emit() {
      const next = snapshot();
      listeners.slice().forEach(function notify(listener) {
        listener(next);
      });
      return next;
    }

    function setState(patch) {
      state = Object.assign({}, state, patch, { updatedAt: Date.now() });
      return emit();
    }

    function loadPlaylist(payload) {
      const nextQueue = queue.createQueue(payload && payload.tracks || []);
      const requestedIndex = queue.indexOfTrack(nextQueue, payload && (payload.startTrackKey || payload.currentTrackKey));
      const queueIndex = queue.playableOrFirst(nextQueue, requestedIndex);
      const currentTrack = queueIndex >= 0 ? nextQueue.entries[queueIndex] : null;
      return setState({
        playlistKey: String(payload && (payload.playlistKey || payload.key) || ""),
        playlistName: String(payload && payload.playlistName || ""),
        queue: nextQueue,
        queueIndex: queueIndex,
        currentTrackKey: currentTrack ? currentTrack.key : "",
        isPlaying: Boolean(payload && payload.autoPlay && currentTrack),
        positionMs: 0,
        durationMs: Number(currentTrack && currentTrack.durationMs || 0),
        lastAction: "loadPlaylist"
      });
    }

    function play() {
      if (!currentPlayableTrack()) {
        return setState({ isPlaying: false, lastAction: "playBlocked" });
      }
      return setState({ isPlaying: true, lastAction: "play" });
    }

    function pause() {
      return setState({ isPlaying: false, lastAction: "pause" });
    }

    function togglePlay() {
      return state.isPlaying ? pause() : play();
    }

    function playTrack(trackKey) {
      const index = queue.indexOfTrack(state.queue, trackKey);
      if (index < 0) {
        return setState({ isPlaying: false, lastAction: "playTrackMissing" });
      }
      const track = state.queue.entries[index];
      if (!track || !track.playable) {
        return setState({
          selectedTrackKey: track ? track.key : "",
          isPlaying: false,
          lastAction: "playTrackBlocked"
        });
      }
      return setState({
        queueIndex: index,
        currentTrackKey: track.key,
        selectedTrackKey: track.key,
        isPlaying: true,
        positionMs: 0,
        durationMs: Number(track.durationMs || 0),
        lastAction: "playTrack"
      });
    }

    function next(options) {
      return move(1, options || {});
    }

    function previous(options) {
      return move(-1, options || {});
    }

    function markEnded() {
      return next({ fromEnded: true });
    }

    function move(direction, options) {
      const repeatMode = state.repeatMode;
      const naturalEndedNext = Boolean(options.fromEnded && direction > 0);
      const continuousForwardNext = direction > 0 && repeatMode !== "one";
      const effectiveRepeatMode = continuousForwardNext && repeatMode === "off" ? "all" : repeatMode;
      let nextShuffleSeed = "";
      let index = -1;

      if (state.shuffleMode !== "off") {
        if (direction < 0) {
          index = queue.previousShuffleIndex(state.queue, state.queueIndex, effectiveRepeatMode, state.shuffleSeed);
        }
        else {
          index = queue.nextShuffleIndex(state.queue, state.queueIndex, continuousForwardNext ? "off" : effectiveRepeatMode, state.shuffleSeed);
          if (index < 0 && continuousForwardNext) {
            nextShuffleSeed = String(Date.now()) + ":" + String(Math.random());
            const shuffled = typeof queue.shuffledPlayableIndexes === "function"
              ? queue.shuffledPlayableIndexes(state.queue, nextShuffleSeed)
              : [];
            index = shuffled.find(function findDifferentTrack(nextIndex) {
              return nextIndex !== state.queueIndex;
            });
            if (typeof index !== "number") {
              index = shuffled.length ? shuffled[0] : queue.firstPlayableIndex(state.queue);
            }
          }
        }
      }
      else {
        index = direction < 0
          ? queue.previousLinearIndex(state.queue, state.queueIndex, effectiveRepeatMode)
          : queue.nextLinearIndex(state.queue, state.queueIndex, effectiveRepeatMode);
      }

      if (index < 0) {
        return setState({
          isPlaying: false,
          positionMs: 0,
          lastAction: options.fromEnded ? "ended" : (direction < 0 ? "previousBlocked" : "nextBlocked")
        });
      }

      const track = state.queue.entries[index];
      return setState({
        queueIndex: index,
        currentTrackKey: track ? track.key : "",
        selectedTrackKey: track ? track.key : "",
        isPlaying: options.fromEnded ? true : state.isPlaying,
        shuffleSeed: nextShuffleSeed || state.shuffleSeed,
        positionMs: 0,
        durationMs: Number(track && track.durationMs || 0),
        lastAction: direction < 0 ? "previous" : "next"
      });
    }

    function cycleRepeat() {
      const nextMode = state.repeatMode === "off" ? "all" : (state.repeatMode === "all" ? "one" : "off");
      return setState({ repeatMode: nextMode, lastAction: "cycleRepeat" });
    }

    function setRepeatMode(mode) {
      const nextMode = mode === "one" || mode === "all" ? mode : "off";
      return setState({ repeatMode: nextMode, lastAction: "setRepeatMode" });
    }

    function toggleShuffle() {
      const nextMode = state.shuffleMode === "off" ? "smart" : (state.shuffleMode === "smart" ? "shuffle" : "off");
      return setState({
        shuffleMode: nextMode,
        shuffleEnabled: nextMode !== "off",
        shuffleSeed: nextMode !== "off" ? (state.shuffleSeed || String(Date.now())) : "",
        lastAction: "toggleShuffle"
      });
    }

    function seekTo(positionMs) {
      const duration = Number(state.durationMs || currentPlayableTrack() && currentPlayableTrack().durationMs || 0);
      const nextPosition = Math.max(0, duration ? Math.min(Number(positionMs || 0), duration) : Number(positionMs || 0));
      return setState({ positionMs: nextPosition, lastAction: "seekTo" });
    }

    function updateProgress(positionMs, durationMs) {
      const nextDuration = Number(durationMs || state.durationMs || 0);
      const nextPosition = Math.max(0, nextDuration ? Math.min(Number(positionMs || 0), nextDuration) : Number(positionMs || 0));
      return setState({
        positionMs: nextPosition,
        durationMs: nextDuration,
        lastAction: "updateProgress"
      });
    }

    function subscribe(listener) {
      if (typeof listener !== "function") {
        return function noop() {};
      }
      listeners.push(listener);
      listener(snapshot());
      return function unsubscribe() {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      };
    }

    function currentPlayableTrack() {
      const track = state.queue && state.queue.entries[state.queueIndex];
      return track && track.playable ? track : null;
    }

    return {
      version: "1.0.0",
      cycleRepeat: cycleRepeat,
      loadPlaylist: loadPlaylist,
      markEnded: markEnded,
      next: next,
      pause: pause,
      play: play,
      playTrack: playTrack,
      previous: previous,
      seekTo: seekTo,
      setRepeatMode: setRepeatMode,
      snapshot: snapshot,
      subscribe: subscribe,
      togglePlay: togglePlay,
      toggleShuffle: toggleShuffle,
      updateProgress: updateProgress
    };
  }

  function initialState(options) {
    const queue = queueApi.createQueue(options.tracks || []);
    const queueIndex = queueApi.firstPlayableIndex(queue);
    const currentTrack = queueIndex >= 0 ? queue.entries[queueIndex] : null;
    return {
      playlistKey: String(options.playlistKey || ""),
      playlistName: String(options.playlistName || ""),
      queue: queue,
      queueIndex: queueIndex,
      currentTrackKey: currentTrack ? currentTrack.key : "",
      selectedTrackKey: currentTrack ? currentTrack.key : "",
      isPlaying: false,
      repeatMode: "off",
      shuffleMode: "off",
      shuffleEnabled: false,
      shuffleSeed: "",
      positionMs: 0,
      durationMs: Number(currentTrack && currentTrack.durationMs || 0),
      lastAction: "initial",
      updatedAt: Date.now()
    };
  }

  function freezeSnapshot(state) {
    return Object.freeze(Object.assign({}, state, {
      queue: Object.freeze({
        entries: Object.freeze(state.queue.entries.slice()),
        playableIndexes: Object.freeze(state.queue.playableIndexes.slice()),
        trackKeys: Object.freeze(state.queue.trackKeys.slice()),
        playableTrackKeys: Object.freeze(state.queue.playableTrackKeys.slice())
      })
    }));
  }

  const api = {
    version: "1.0.0",
    createPlaybackStore: createPlaybackStore
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (global) {
    global[API_NAME] = api;
  }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null));
