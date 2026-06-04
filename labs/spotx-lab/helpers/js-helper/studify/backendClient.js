(function installStudifyBackendClient(global) {
  if (!global || global.__studifyBackendClient && global.__studifyBackendClient.version === "1.0.0") {
    return;
  }

  const fixture = global.__studifyEmbeddedFixture || {};

  function normalizeTracks() {
    const tracks = Array.isArray(fixture.tracks) ? fixture.tracks : [];
    return tracks.map(function mapTrack(track, index) {
      const artists = Array.isArray(track.artists) ? track.artists.join(", ") : String(track.artists || "");
      return {
        index: index,
        uri: String(track.uri || ""),
        title: String(track.title || "Untitled track"),
        artists: artists,
        album: String(track.album || ""),
        duration: String(track.duration || ""),
        downloadState: String(track.downloadState || track.download_state || "unknown"),
        localDownloadUrl: String(track.localDownloadUrl || ""),
        localDownloadFile: String(track.localDownloadFile || "")
      };
    });
  }

  function getOfflineState() {
    const tracks = normalizeTracks();
    return Promise.resolve({
      mode: global.__studifyModeStore ? global.__studifyModeStore.get() : "online",
      playlist: {
        name: tracks[0] && fixture.playlistName ? String(fixture.playlistName) : String(fixture.name || "Studify offline playlist"),
        source: "studify-fixture"
      },
      tracks: tracks
    });
  }

  function setMode(mode) {
    if (global.__studifyModeStore) {
      global.__studifyModeStore.set(mode);
    }
    return Promise.resolve({ ok: true, mode: global.__studifyModeStore ? global.__studifyModeStore.get() : mode });
  }

  function startDownload(context) {
    return Promise.resolve({
      ok: true,
      status: "queued",
      context: context || null,
      note: "Backend adapter not connected; bridge event captured locally."
    });
  }

  global.__studifyBackendClient = {
    version: "1.0.0",
    getOfflineState: getOfflineState,
    setMode: setMode,
    startDownload: startDownload
  };
})(window);
