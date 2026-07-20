(function installStudifyOfflineShell(global) {
  "use strict";

  if (!global || global.__studifyOfflineShell && global.__studifyOfflineShell.version === "1.3.6") return;

  const diagnostics = global.__studifyDiagnosticLogs || (global.__studifyDiagnosticLogs = []);
  let state = { playlist: {}, tracks: [] };
  let routing = null;
  let playback = null;
  let mediaBridge = null;
  let lifecycle = null;
  let observer = null;
  let renderTimer = null;
  let loadToken = 0;
  let nativeRowsStatus = { ok: false, reason: "not-rendered", rowCount: 0, mappedCount: 0 };
  let adapterStatus = emptyAdapterStatus("not-started");
  let offlineEntryReconcile = { modeEnteredAt: 0, nativeTitle: "", nativeArtist: "", matched: false, matchedTrackKey: "", cleared: false };

  function log(message) {
    diagnostics.push(message);
    try { global.console.log(message); } catch (_) {}
  }

  function emptyAdapterStatus(reason) {
    return {
      version: "1.0.0",
      ok: false,
      nativeOnly: true,
      reason: reason,
      required: {
        navigation: { ok: false, reason: "not-checked" },
        sidebar: { ok: false, reason: "not-checked" },
        playlistRows: { ok: false, reason: "not-checked" },
        rightPanel: { ok: false, reason: "not-checked" },
        bottomPlayer: { ok: false, reason: "not-checked" }
      },
      failures: [],
      updatedAt: Date.now()
    };
  }

  function isOffline() {
    return Boolean(global.__studifyModeStore && global.__studifyModeStore.get() === "offline");
  }

  function trackKey(track) {
    return String(track && (track.key || track.uri || track.trackKey || track.songKey) || "");
  }

  function currentTrack(snapshot) {
    const key = String(snapshot && snapshot.currentTrackKey || "");
    return state.tracks.find(function find(track) { return trackKey(track) === key; }) || playback && playback.getSelectedTrack() || null;
  }

  function publishAdapterStatus(required) {
    const failures = Object.keys(required).filter(function failed(name) { return !required[name] || required[name].ok !== true; })
      .map(function toFailure(name) { return { adapter: name, reason: required[name] && required[name].reason || "unavailable" }; });
    adapterStatus = {
      version: "1.0.0",
      ok: failures.length === 0,
      nativeOnly: true,
      reason: failures.length ? "required-native-surface-unavailable" : "ready",
      required: required,
      failures: failures,
      updatedAt: Date.now()
    };
    global.__studifyOfflineAdapterStatus = adapterStatus;
    const root = global.document && global.document.documentElement;
    if (root) {
      root.setAttribute("data-studify-native-only", "true");
      root.setAttribute("data-studify-native-adapters-ready", adapterStatus.ok ? "true" : "false");
      root.setAttribute("data-studify-native-adapter-failure", failures.map(function reason(item) { return item.adapter + ":" + item.reason; }).join(","));
    }
    return adapterStatus;
  }

  function renderNativeSurfaces() {
    if (!isOffline() || !playback) return adapterStatus;
    const rows = global.__studifyNativePlaylistRowsAdapter;
    const bottom = global.__studifyNativeBottomPlayerAdapter;
    const surfaces = global.__studifyNativeSurfaceAdapters;
    const snapshot = playback.snapshot();
    const track = currentTrack(snapshot);
    const callbacks = {
      onSelectIndex: function onSelect(index) { playback.selectIndex(index); scheduleRender(); },
      onPlayIndex: function onPlay(index) { playback.playIndex(index).then(scheduleRender); },
      onBlockedTrack: function onBlocked(index) { playback.selectIndex(index); scheduleRender(); },
      onHoverTrackKey: function onHover() {}
    };
    nativeRowsStatus = rows && typeof rows.render === "function"
      ? rows.render({ document: global.document, tracks: state.tracks, selectedTrackKey: snapshot.selectedTrackKey, playingTrackKey: snapshot.currentTrackKey, playbackIsPlaying: snapshot.isPlaying, callbacks: callbacks })
      : { ok: false, reason: "missing-native-playlist-rows-adapter", rowCount: 0, mappedCount: 0 };
    if (rows) rows.offlineActive = true;
    const bottomStatus = bottom && typeof bottom.render === "function"
      ? bottom.render({
        document: global.document,
        offlineActive: true,
        track: track,
        snapshot: snapshot,
        callbacks: {
          onControl: function onControl(name, value, meta) { playback.control(name, value, meta).then(scheduleRender); },
          onSeek: function onSeek(value) { playback.control("seek", value, { source: "native-bottom-player", eventType: "input" }).then(scheduleRender); },
          onVolume: function onVolume(value) { playback.control("volume", value, { source: "native-bottom-player", eventType: "input" }).then(scheduleRender); }
        }
      })
      : { ok: false, reason: "missing-native-bottom-player-adapter" };
    const rightStatus = surfaces && typeof surfaces.renderRightPanel === "function"
      ? surfaces.renderRightPanel({ document: global.document, track: track, snapshot: snapshot })
      : { ok: false, reason: "missing-native-right-panel-adapter" };
    const sidebarStatus = surfaces && typeof surfaces.renderSidebar === "function"
      ? surfaces.renderSidebar({ document: global.document, playlists: routing ? routing.playlists() : [] })
      : { ok: false, reason: "missing-native-sidebar-adapter" };
    if (mediaBridge) mediaBridge.sync(track, snapshot);
    return publishAdapterStatus({
      navigation: { ok: Boolean(routing), reason: routing ? "ok" : "missing-routing-state" },
      sidebar: sidebarStatus,
      playlistRows: nativeRowsStatus,
      rightPanel: rightStatus,
      bottomPlayer: bottomStatus
    });
  }

  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = global.setTimeout(function renderSoon() {
      renderTimer = null;
      renderNativeSurfaces();
    }, 0);
  }

  function loadSelection(selection) {
    if (!routing || !isOffline()) return Promise.resolve(false);
    const token = ++loadToken;
    return routing.load(selection).then(function loaded(nextState) {
      if (token !== loadToken || !isOffline()) return false;
      state = nextState && typeof nextState === "object" ? nextState : { playlist: {}, tracks: [] };
      state.tracks = Array.isArray(state.tracks) ? state.tracks : [];
      playback.load(state);
      renderNativeSurfaces();
      return adapterStatus.ok;
    }).catch(function failed(error) {
      publishAdapterStatus(Object.assign({}, adapterStatus.required, {
        navigation: { ok: false, reason: "playlist-state-load-failed", error: error && error.message || String(error) }
      }));
      return false;
    });
  }

  function enterOffline(status) {
    offlineEntryReconcile = { modeEnteredAt: Date.now(), nativeTitle: "", nativeArtist: "", matched: false, matchedTrackKey: "", cleared: false };
    if (mediaBridge) mediaBridge.activate(function routeMediaAction(action, details) {
      const value = action === "seekto" ? Number(details && details.seekTime || 0) * 1000 : null;
      playback.control(action === "seekto" ? "seek" : action, value, { source: "media-session", eventType: "action" }).then(scheduleRender);
    });
    if (routing) routing.installSidebarRouting();
    observeNativeDom();
    log("[Studify:offlineShell] Entered native-only offline mode");
    return loadSelection();
  }

  function enterOnline(status) {
    loadToken += 1;
    stopObservingNativeDom();
    if (global.__studifyNativePlaylistRowsAdapter) {
      global.__studifyNativePlaylistRowsAdapter.offlineActive = false;
      global.__studifyNativePlaylistRowsAdapter.clear(global.document);
    }
    if (global.__studifyNativeBottomPlayerAdapter) global.__studifyNativeBottomPlayerAdapter.clear(global.document);
    if (global.__studifyNativeSurfaceAdapters) global.__studifyNativeSurfaceAdapters.clear(global.document);
    if (mediaBridge) mediaBridge.deactivate();
    if (playback) playback.destroy();
    state = { playlist: {}, tracks: [] };
    adapterStatus = emptyAdapterStatus("online");
    global.__studifyOfflineAdapterStatus = adapterStatus;
    log("[Studify:offlineShell] Released native surfaces for online mode");
    return status;
  }

  function observeNativeDom() {
    if (observer || !global.MutationObserver || !global.document || !global.document.body) return;
    observer = new global.MutationObserver(scheduleRender);
    observer.observe(global.document.body, { childList: true, subtree: true });
  }

  function stopObservingNativeDom() {
    if (observer && typeof observer.disconnect === "function") observer.disconnect();
    observer = null;
  }

  function initializeModules() {
    const coordinatorFactory = global.__studifyOfflinePlaybackCoordinator;
    const routingFactory = global.__studifyOfflineRoutingState;
    const mediaFactory = global.__studifyOfflineMediaBridge;
    const lifecycleFactory = global.__studifyOfflineLifecycle;
    if (!coordinatorFactory || !routingFactory || !mediaFactory || !lifecycleFactory) {
      publishAdapterStatus(Object.assign({}, adapterStatus.required, { navigation: { ok: false, reason: "required-runtime-module-missing" } }));
      return false;
    }
    playback = coordinatorFactory.createCoordinator({ onChange: scheduleRender });
    mediaBridge = mediaFactory.createMediaBridge();
    routing = routingFactory.createRoutingState({ client: global.__studifyBackendClient, isOffline: isOffline, onSelection: function onSelection(selection) { if (isOffline()) loadSelection(selection); } });
    lifecycle = lifecycleFactory.createLifecycle({
      isStudifyPlaying: function isPlaying() { return Boolean(playback && playback.snapshot().isPlaying); },
      onEnterOffline: enterOffline,
      onEnterOnline: enterOnline
    });
    lifecycle.start();
    return true;
  }

  global.__studifyOfflineShell = {
    version: "1.3.6",
    render: function render() { return isOffline() ? (state.tracks.length ? renderNativeSurfaces() : loadSelection()) : enterOnline({}); },
    openCachedPlaylistByName: function openCachedPlaylistByName(name) { return Boolean(routing && routing.openByName(name)); },
    selectIndex: function selectIndex(index) { const result = playback && playback.selectIndex(index); scheduleRender(); return result; },
    playSelected: function playSelected() { return playback ? playback.playSelected() : Promise.resolve({}); },
    getState: function getState() { return state; },
    getPlaybackSnapshot: function getPlaybackSnapshot() { return playback ? playback.snapshot() : {}; },
    getNativePlaylistRowsStatus: function getNativePlaylistRowsStatus() { return Object.assign({}, nativeRowsStatus); },
    getOfflineEntryPlaybackStatus: function getOfflineEntryPlaybackStatus() { return lifecycle ? lifecycle.getOfflineStatus() : Object.assign({}, global.__studifyOfflineEntryPlaybackStatus || {}); },
    getOnlineEntryPlaybackStatus: function getOnlineEntryPlaybackStatus() { return lifecycle ? lifecycle.getOnlineStatus() : Object.assign({}, global.__studifyOnlineEntryPlaybackStatus || {}); },
    getOfflineEntryReconcile: function getOfflineEntryReconcile() { return Object.assign({}, offlineEntryReconcile); },
    getAdapterStatus: function getAdapterStatus() { return JSON.parse(JSON.stringify(adapterStatus)); }
  };

  function start() {
    if (!global.document || !global.document.body) return;
    initializeModules();
  }

  if (global.document && global.document.readyState === "loading") global.document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})(typeof window !== "undefined" ? window : globalThis);
