(function installStudifyOfflinePlaybackSelectors(global) {
  const API_NAME = "__studifyOfflinePlaybackSelectors";

  function currentTrack(snapshot) {
    if (!snapshot || !snapshot.queue || snapshot.queueIndex < 0) return null;
    return snapshot.queue.entries[snapshot.queueIndex] || null;
  }

  function hasPlayableTracks(snapshot) {
    return Boolean(snapshot && snapshot.queue && snapshot.queue.playableIndexes.length > 0);
  }

  function queueIntegrity(snapshot) {
    const queue = snapshot && snapshot.queue;
    if (!queue) {
      return {
        ok: false,
        reason: "missing-queue"
      };
    }
    const current = currentTrack(snapshot);
    return {
      ok: queue.trackKeys.length === queue.entries.length &&
        queue.playableTrackKeys.length === queue.playableIndexes.length &&
        (!current || current.key === snapshot.currentTrackKey),
      trackCount: queue.entries.length,
      playableTrackCount: queue.playableIndexes.length,
      currentTrackKey: current && current.key || ""
    };
  }

  function uiSnapshot(snapshot) {
    const current = currentTrack(snapshot);
    return {
      playlistKey: snapshot && snapshot.playlistKey || "",
      currentTrackKey: current && current.key || "",
      currentTrackTitle: current && current.title || "",
      currentTrackArtists: current && (current.artists || current.artistList && current.artistList.join(", ")) || "",
      isPlaying: Boolean(snapshot && snapshot.isPlaying),
      repeatMode: snapshot && snapshot.repeatMode || "off",
      shuffleEnabled: Boolean(snapshot && snapshot.shuffleEnabled),
      shuffleMode: snapshot && snapshot.shuffleMode || (snapshot && snapshot.shuffleEnabled ? "shuffle" : "off"),
      positionMs: Number(snapshot && snapshot.positionMs || 0),
      durationMs: Number(snapshot && snapshot.durationMs || current && current.durationMs || 0),
      hasPlayableTracks: hasPlayableTracks(snapshot),
      queueTrackCount: snapshot && snapshot.queue ? snapshot.queue.entries.length : 0,
      playableTrackCount: snapshot && snapshot.queue ? snapshot.queue.playableIndexes.length : 0
    };
  }

  const api = {
    version: "1.0.0",
    currentTrack: currentTrack,
    hasPlayableTracks: hasPlayableTracks,
    queueIntegrity: queueIntegrity,
    uiSnapshot: uiSnapshot
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (global) {
    global[API_NAME] = api;
  }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null));
