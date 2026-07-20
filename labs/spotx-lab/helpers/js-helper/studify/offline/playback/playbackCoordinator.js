(function installStudifyOfflinePlaybackCoordinator(global) {
  "use strict";

  if (!global || global.__studifyOfflinePlaybackCoordinator) return;

  function createCoordinator(options) {
    const opts = options || {};
    const factory = opts.factory || global.__studifyOfflinePlaybackControllerFactory;
    let controller = null;
    let tracks = [];
    let selectedTrackKey = "";
    let selectedIndex = -1;
    let unsubscribe = null;
    let nativeBridgeLastAction = "";
    let lastControl = { name: "", source: "", eventType: "", at: 0 };

    function ensureController() {
      if (controller) return controller;
      if (!factory || typeof factory.createPlaybackController !== "function") {
        throw new Error("Studify playback controller factory is required.");
      }
      controller = factory.createPlaybackController({ localMediaBaseUrl: global.__studifyLocalMediaBaseUrl });
      if (controller.audio) controller.audio.__studifyOfflineAudio = true;
      unsubscribe = controller.subscribe(function onPlaybackChange(base) {
        const nextKey = String(base && (base.selectedTrackKey || base.currentTrackKey) || "");
        if (nextKey) {
          selectedTrackKey = nextKey;
          selectedIndex = tracks.findIndex(function find(track) { return trackKey(track) === nextKey; });
        }
        publishProbe();
        if (typeof opts.onChange === "function") opts.onChange(snapshot());
      });
      return controller;
    }

    function trackKey(track) {
      return String(track && (track.key || track.uri || track.trackKey || track.songKey) || "");
    }

    function selectedTrack() {
      return selectedIndex >= 0 && tracks[selectedIndex] || tracks.find(function find(track) { return trackKey(track) === selectedTrackKey; }) || null;
    }

    function currentTrack(base) {
      return tracks.find(function find(track) { return trackKey(track) === String(base.currentTrackKey || ""); }) || null;
    }

    function snapshot() {
      const base = controller ? controller.snapshot() : {};
      const current = currentTrack(base);
      const audio = controller && controller.audio || null;
      return Object.assign({}, base, {
        selectedTrackKey: selectedTrackKey || base.selectedTrackKey || "",
        currentTrackTitle: current && (current.title || current.name) || "",
        currentTrackArtists: current && current.artists || "",
        queueTrackCount: tracks.length,
        playableTrackCount: tracks.filter(function playable(track) { return track && track.playable !== false && track.localDownloadUrl; }).length,
        nativeBridgeLastAction: nativeBridgeLastAction,
        bottomPlayerControlLastActionName: lastControl.name,
        bottomPlayerControlLastActionSource: lastControl.source,
        bottomPlayerControlLastActionEventType: lastControl.eventType,
        bottomPlayerControlLastActionAt: lastControl.at,
        audioSrc: String(audio && (audio.currentSrc || audio.src) || ""),
        audioPaused: audio ? Boolean(audio.paused) : true,
        audioMuted: audio ? Boolean(audio.muted) : false,
        audioVolume: audio && audio.volume != null ? Number(audio.volume) : 1,
        audioCurrentTimeMs: Math.round(Number(audio && audio.currentTime || 0) * 1000),
        audioReadyState: Number(audio && audio.readyState || 0),
        audioError: String(audio && audio.error && (audio.error.message || audio.error.code) || "")
      });
    }

    function publishProbe() {
      const next = snapshot();
      global.__studifyOfflineAudioExecutionProbe = {
        currentTrackKey: next.currentTrackKey || "",
        selectedTrackKey: next.selectedTrackKey || "",
        isPlaying: Boolean(next.isPlaying),
        audioSrc: next.audioSrc,
        audioPaused: next.audioPaused,
        lastAction: next.lastAction || "",
        updatedAt: Date.now()
      };
    }

    function load(state) {
      const next = state || {};
      tracks = Array.isArray(next.tracks) ? next.tracks.slice() : [];
      const instance = ensureController();
      instance.loadPlaylist({
        playlistKey: next.playlist && (next.playlist.key || next.playlist.uri) || "",
        playlistName: next.playlist && next.playlist.name || "",
        tracks: tracks,
        autoPlay: false
      });
      const initial = instance.snapshot();
      selectedTrackKey = String(initial.selectedTrackKey || initial.currentTrackKey || "");
      selectedIndex = tracks.findIndex(function find(track) { return trackKey(track) === selectedTrackKey; });
      publishProbe();
      return snapshot();
    }

    function selectIndex(index) {
      const nextIndex = Number(index);
      if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex >= tracks.length) return null;
      selectedIndex = nextIndex;
      selectedTrackKey = trackKey(tracks[nextIndex]);
      nativeBridgeLastAction = "select";
      publishProbe();
      if (typeof opts.onChange === "function") opts.onChange(snapshot());
      return tracks[nextIndex];
    }

    function playIndex(index) {
      const track = selectIndex(index);
      if (!track) return Promise.resolve(snapshot());
      nativeBridgeLastAction = "row-play";
      return ensureController().playTrack(trackKey(track));
    }

    function playSelected() {
      if (!selectedTrackKey) return Promise.resolve(snapshot());
      nativeBridgeLastAction = "play-selected";
      return ensureController().playTrack(selectedTrackKey);
    }

    function recordControl(name, meta) {
      nativeBridgeLastAction = name;
      lastControl = {
        name: name,
        source: meta && meta.source || "native-bottom-player",
        eventType: meta && meta.eventType || "click",
        at: Date.now()
      };
    }

    function control(name, value, meta) {
      recordControl(name, meta);
      const instance = ensureController();
      if (name === "playpause") return instance.togglePlay();
      if (name === "play") return instance.play();
      if (name === "pause") return Promise.resolve(instance.pause());
      if (name === "next") return instance.next();
      if (name === "previous") return instance.previous();
      if (name === "repeat") return Promise.resolve(instance.cycleRepeat());
      if (name === "shuffle") return Promise.resolve(instance.toggleShuffle());
      if (name === "seek") return Promise.resolve(instance.seekTo(Number(value || 0)));
      if (name === "volume" && instance.audio) {
        instance.audio.volume = Math.max(0, Math.min(1, Number(value || 0)));
        instance.audio.muted = false;
      }
      publishProbe();
      return Promise.resolve(snapshot());
    }

    function destroy() {
      if (typeof unsubscribe === "function") unsubscribe();
      unsubscribe = null;
      if (controller) controller.destroy();
      controller = null;
      tracks = [];
      selectedIndex = -1;
      selectedTrackKey = "";
      publishProbe();
    }

    return {
      version: "1.0.0",
      control: control,
      destroy: destroy,
      getAudio: function getAudio() { return controller && controller.audio || null; },
      getSelectedTrack: selectedTrack,
      getTracks: function getTracks() { return tracks.slice(); },
      load: load,
      playIndex: playIndex,
      playSelected: playSelected,
      selectIndex: selectIndex,
      snapshot: snapshot
    };
  }

  global.__studifyOfflinePlaybackCoordinator = { version: "1.0.0", createCoordinator: createCoordinator };
})(typeof window !== "undefined" ? window : globalThis);
