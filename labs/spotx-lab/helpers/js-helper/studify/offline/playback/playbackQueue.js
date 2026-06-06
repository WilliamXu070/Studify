(function installStudifyOfflinePlaybackQueue(global) {
  const API_NAME = "__studifyOfflinePlaybackQueue";

  function normalizeKey(value) {
    return String(value || "").trim();
  }

  function trackKey(track, fallbackIndex) {
    return normalizeKey(track && (track.songKey || track.key || track.uri || track.trackKey)) || "track:" + fallbackIndex;
  }

  function isPlayableTrack(track) {
    if (!track) return false;
    if (track.playable === false) return false;
    if (track.localDownloadAvailable === false) return false;
    return Boolean(track.localDownloadUrl || track.localMediaUrl || track.audioUrl || track.src);
  }

  function normalizeTrack(track, index) {
    const key = trackKey(track, index);
    const playable = isPlayableTrack(track);
    return Object.assign({}, track || {}, {
      index: index,
      queueIndex: index,
      key: key,
      songKey: normalizeKey(track && track.songKey) || key,
      localDownloadUrl: String(track && (track.localDownloadUrl || track.localMediaUrl || track.audioUrl || track.src) || ""),
      playable: playable
    });
  }

  function createQueue(tracks) {
    const entries = (Array.isArray(tracks) ? tracks : []).map(normalizeTrack);
    const playableIndexes = entries
      .map(function mapPlayable(entry, index) { return entry.playable ? index : -1; })
      .filter(function keepPlayable(index) { return index >= 0; });
    return {
      entries: entries,
      playableIndexes: playableIndexes,
      trackKeys: entries.map(function keyOf(entry) { return entry.key; }),
      playableTrackKeys: playableIndexes.map(function keyAt(index) { return entries[index].key; })
    };
  }

  function indexOfTrack(queue, key) {
    const wanted = normalizeKey(key);
    if (!queue || !wanted) return -1;
    return queue.entries.findIndex(function find(entry) {
      return entry.key === wanted || entry.songKey === wanted || normalizeKey(entry.uri) === wanted;
    });
  }

  function firstPlayableIndex(queue) {
    return queue && queue.playableIndexes.length ? queue.playableIndexes[0] : -1;
  }

  function playableOrFirst(queue, preferredIndex) {
    if (!queue || !queue.entries.length) return -1;
    if (queue.playableIndexes.indexOf(preferredIndex) >= 0) return preferredIndex;
    return firstPlayableIndex(queue);
  }

  function nextLinearIndex(queue, currentIndex, repeatMode) {
    if (!queue || !queue.playableIndexes.length) return -1;
    if (repeatMode === "one" && currentIndex >= 0) return currentIndex;
    const playable = queue.playableIndexes;
    const position = playable.indexOf(currentIndex);
    if (position < 0) return playable[0];
    if (position < playable.length - 1) return playable[position + 1];
    return repeatMode === "all" ? playable[0] : -1;
  }

  function previousLinearIndex(queue, currentIndex, repeatMode) {
    if (!queue || !queue.playableIndexes.length) return -1;
    if (repeatMode === "one" && currentIndex >= 0) return currentIndex;
    const playable = queue.playableIndexes;
    const position = playable.indexOf(currentIndex);
    if (position < 0) return playable[0];
    if (position > 0) return playable[position - 1];
    return repeatMode === "all" ? playable[playable.length - 1] : playable[0];
  }

  function shuffledPlayableIndexes(queue, seedKey) {
    const playable = queue && queue.playableIndexes ? queue.playableIndexes.slice() : [];
    const seed = normalizeKey(seedKey);
    return playable.sort(function sortStable(a, b) {
      const left = normalizeKey(queue.entries[a] && queue.entries[a].key) + "|" + seed;
      const right = normalizeKey(queue.entries[b] && queue.entries[b].key) + "|" + seed;
      return hashText(left) - hashText(right);
    });
  }

  function nextShuffleIndex(queue, currentIndex, repeatMode, seedKey) {
    if (!queue || !queue.playableIndexes.length) return -1;
    if (repeatMode === "one" && currentIndex >= 0) return currentIndex;
    const shuffled = shuffledPlayableIndexes(queue, seedKey);
    const position = shuffled.indexOf(currentIndex);
    if (position < 0) return shuffled[0];
    if (position < shuffled.length - 1) return shuffled[position + 1];
    return repeatMode === "all" ? shuffled[0] : -1;
  }

  function previousShuffleIndex(queue, currentIndex, repeatMode, seedKey) {
    if (!queue || !queue.playableIndexes.length) return -1;
    if (repeatMode === "one" && currentIndex >= 0) return currentIndex;
    const shuffled = shuffledPlayableIndexes(queue, seedKey);
    const position = shuffled.indexOf(currentIndex);
    if (position < 0) return shuffled[0];
    if (position > 0) return shuffled[position - 1];
    return repeatMode === "all" ? shuffled[shuffled.length - 1] : shuffled[0];
  }

  function hashText(value) {
    let hash = 2166136261;
    const text = String(value || "");
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  const api = {
    version: "1.0.0",
    createQueue: createQueue,
    firstPlayableIndex: firstPlayableIndex,
    indexOfTrack: indexOfTrack,
    isPlayableTrack: isPlayableTrack,
    nextLinearIndex: nextLinearIndex,
    nextShuffleIndex: nextShuffleIndex,
    playableOrFirst: playableOrFirst,
    previousLinearIndex: previousLinearIndex,
    previousShuffleIndex: previousShuffleIndex,
    shuffledPlayableIndexes: shuffledPlayableIndexes,
    trackKey: trackKey
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (global) {
    global[API_NAME] = api;
  }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null));
