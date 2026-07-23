(function installStudifySemanticCatalog(global) {
  "use strict";

  const modules = global.__studifySemanticModules || (global.__studifySemanticModules = {});
  if (modules.catalog) return;
  const pass = (value, expected) => ({ pass: Boolean(value), expected });

  function canonicalPlaylistUri(value) {
    const raw = String(value || "");
    if (/\/collection\/tracks(?:[/?#]|$)/i.test(raw) || /spotify:collection:tracks/i.test(raw)) return "spotify:collection:tracks";
    const match = raw.match(/(?:spotify:playlist:|\/playlist\/)([A-Za-z0-9]{22})/i);
    return match ? "spotify:playlist:" + match[1] : "";
  }

  function collectLibraryUris(root) {
    const host = root || global.document;
    const uris = new Set();
    Array.from(host.querySelectorAll("a[href*='/playlist/'],a[href='/collection/tracks'],a[href*='/collection/tracks?']")).forEach((node) => {
      const uri = canonicalPlaylistUri(node.getAttribute("href") || node.href || "");
      if (uri) uris.add(uri);
    });
    return Array.from(uris).sort();
  }

  function libraryRoot() {
    return global.document.querySelector("[data-testid='Root__nav-bar'],[data-testid='left-sidebar'],nav[aria-label='Your Library'],.Root__nav-bar") || global.document;
  }

  function libraryScroller(root) {
    const nodes = [root].concat(Array.from(root.querySelectorAll("div")));
    return nodes.find((node) => Number(node.scrollHeight || 0) > Number(node.clientHeight || 0) + 20) || null;
  }

  async function captureCompleteLibrary() {
    const root = libraryRoot();
    const scroller = libraryScroller(root);
    const collected = new Set();
    const collect = () => collectLibraryUris(root).forEach((uri) => collected.add(uri));
    collect();
    if (!scroller) return Array.from(collected).sort();
    const originalTop = Number(scroller.scrollTop || 0);
    const step = Math.max(120, Math.floor(Number(scroller.clientHeight || 400) * 0.8));
    const maximum = Number(scroller.scrollHeight || 0);
    for (let top = 0, attempts = 0; top <= maximum && attempts < 80; top += step, attempts += 1) {
      scroller.scrollTop = top;
      scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
      await new Promise((resolve) => global.setTimeout(resolve, 80));
      collect();
    }
    scroller.scrollTop = originalTop;
    scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
    return Array.from(collected).sort();
  }

  function classifyCases() {
    const cache = modules.shared.readCache();
    const cases = { full: null, partial: null, empty: null, likedSongs: null };
    Object.keys(cache.playlists || {}).sort().forEach((key) => {
      const playlist = cache.playlists[key] || {};
      const uri = canonicalPlaylistUri(playlist.uri || key) || String(playlist.uri || key);
      const refs = Array.isArray(playlist.tracks) ? playlist.tracks : [];
      const playable = refs.filter((ref) => {
        const song = cache.songs && cache.songs[String(ref && ref.uri || "")] || {};
        return Boolean(song.music && song.music.status === "audio" && song.music.local);
      }).length;
      const record = { uri, name: String(playlist.name || key), kind: String(playlist.kind || "playlist"), trackCount: refs.length, playableCount: playable, unavailableCount: refs.length - playable };
      if (uri === "spotify:collection:tracks") cases.likedSongs = record;
      if (refs.length && playable === refs.length && !cases.full) cases.full = record;
      if (playable > 0 && playable < refs.length && !cases.partial) cases.partial = record;
      if (uri !== "spotify:collection:tracks" && refs.length && playable === 0 && !cases.empty) cases.empty = record;
    });
    global.__studifyOfflineCatalogCases = cases;
    return cases;
  }

  function routeForUri(uri) {
    if (uri === "spotify:collection:tracks") return "/collection/tracks";
    const match = String(uri || "").match(/^spotify:playlist:([A-Za-z0-9]{22})$/);
    return match ? "/playlist/" + match[1] : "";
  }

  function openNativePlaylistUri(uri, context) {
    const route = routeForUri(uri);
    if (!route) return { success: false, reason: "catalog-playlist-uri-invalid", uri };
    let source = "";
    const anchor = Array.from(global.document.querySelectorAll("a[href]")).find((node) => canonicalPlaylistUri(node.getAttribute("href") || node.href) === uri);
    if (anchor && context.shared.interact(anchor, "click")) source = "native-library-link";
    if (!source) {
      const history = global.Spicetify && global.Spicetify.Platform && global.Spicetify.Platform.History;
      if (history && typeof history.push === "function") {
        history.push(route);
        source = "spicetify-history";
      }
    }
    return { success: Boolean(source), route, source };
  }

  const actions = {
    async captureNativeLibraryCatalog(payload, context) {
      const label = String(payload.label || "library");
      const uris = await captureCompleteLibrary();
      const snapshots = global.__studifyNativeLibraryCatalogSnapshots || (global.__studifyNativeLibraryCatalogSnapshots = {});
      snapshots[label] = { label, uris, capturedAt: new Date().toISOString() };
      return { success: uris.length > 0, action: "captureNativeLibraryCatalog", label, uris, count: uris.length, probe: context.probe() };
    },
    selectOfflineCatalogCases(payload, context) {
      const cases = classifyCases();
      return { success: Boolean(cases.full && cases.partial && cases.empty && cases.likedSongs), action: "selectOfflineCatalogCases", cases, probe: context.probe() };
    },
    async preparePartialRealPlaylist(payload, context) {
      let cases = classifyCases();
      if (cases.partial) return { success: true, action: "preparePartialRealPlaylist", status: "already-partial", selected: cases.partial, probe: context.probe() };
      const selected = cases.empty;
      const client = global.__studifyBackendClient;
      if (!selected || !client || typeof client.startDownload !== "function") {
        return { success: false, action: "preparePartialRealPlaylist", reason: "metadata-only-playlist-or-downloader-unavailable", cases, probe: context.probe() };
      }
      const download = await client.startDownload({ playlist: { uri: selected.uri, name: selected.name, canonicalRef: selected.uri }, limit: 1 });
      if (!download || download.ok !== true || ["completed", "audio_incomplete"].indexOf(download.status) < 0) {
        return { success: false, action: "preparePartialRealPlaylist", reason: download && download.error || "production-download-failed", selected, download, probe: context.probe() };
      }
      const sync = await client.syncOfflineCatalog({ force: true, includeLikedSongs: true });
      const reconcile = await client.reconcileDownloadedMedia({ playlistUri: selected.uri });
      const adapter = global.__studifyNativeLocalFiles;
      if (adapter && typeof adapter.refresh === "function") await adapter.refresh({ requestIndex: true, timeoutMs: 15000 });
      cases = classifyCases();
      return { success: Boolean(cases.partial), action: "preparePartialRealPlaylist", status: cases.partial ? "prepared" : "not-partial-after-download", selected, download, sync, reconcile, cases, probe: context.probe() };
    },
    openCatalogCase(payload, context) {
      const cases = global.__studifyOfflineCatalogCases || classifyCases();
      const selected = cases[String(payload.case || "")];
      if (!selected) return { success: false, action: "openCatalogCase", reason: "catalog-case-unavailable", case: payload.case, cases };
      return Object.assign({ action: "openCatalogCase", case: payload.case, selected, probe: context.probe() }, openNativePlaylistUri(selected.uri, context));
    },
    openOfflineCatalogPlaylist(payload, context) {
      const uri = canonicalPlaylistUri(payload.playlistUri || payload.uri || payload.cacheKey);
      return Object.assign({ action: "openOfflineCatalogPlaylist", playlistUri: uri, probe: context.probe() }, openNativePlaylistUri(uri, context));
    },
    clickEmptyPlaylistPrimaryPlay(payload, context) {
      const main = global.document.querySelector("[data-testid='playlist-page'],[data-testid='main-view-container'],main,[role='main']");
      const button = main && Array.from(main.querySelectorAll(".main-playButton-PlayButton > button[data-encore-id='buttonPrimary'][data-is-icon-only='true'],.main-actionBar-ActionBarRow button[data-encore-id='buttonPrimary'][data-is-icon-only='true']")).find((candidate) => !candidate.closest("[data-testid='tracklist-row'],[role='row'][aria-rowindex],footer,nav,[data-testid='now-playing-bar']"));
      return { success: Boolean(button && context.shared.interact(button, "click")), action: "clickEmptyPlaylistPrimaryPlay", probe: context.probe() };
    },
    markOfflineLibraryTransportBaseline(payload, context) {
      const state = context.probe();
      global.__studifyOfflineLibraryTransportBaseline = {
        playerItemUri: String(state.studifyLocalFilesPlayerItemUri || ""),
        activeLocalUri: String(state.studifyLocalFilesActiveLocalUri || ""),
        playRequestCount: Number(state.studifyLocalFilesPlayRequestCount || 0),
        pauseRequestCount: Number(state.studifyLocalFilesPauseRequestCount || 0),
        resumeRequestCount: Number(state.studifyLocalFilesResumeRequestCount || 0),
        route: String(state.currentRoute || "")
      };
      return { success: true, action: "markOfflineLibraryTransportBaseline", baseline: global.__studifyOfflineLibraryTransportBaseline, probe: state };
    }
  };

  const assertions = {
    studifyOfflineCatalogReady(payload, state) {
      return pass(state.studifyOfflineCatalogStatus === "ready" && state.studifyOfflineCatalogPlaylistCount >= Number(payload.minPlaylists || 1) && state.studifyOfflineCatalogLikedSongsTrackCount >= Number(payload.minLikedTracks || 1), "complete schema-v3 playlist and Liked Songs catalog is synchronized");
    },
    studifyOfflineCatalogCasesResolved() {
      const cases = global.__studifyOfflineCatalogCases || {};
      return pass(Boolean(cases.full && cases.partial && cases.empty && cases.likedSongs), "full, partial, empty, and Liked Songs catalog cases are available");
    },
    studifyCatalogPlaylistUsesRealAudio(payload, state) {
      const cache = modules.shared.readCache();
      const uri = canonicalPlaylistUri(payload.playlistUri || payload.uri || state.studifyLocalFilesCurrentPlaylistUri || global.location.href);
      const playlist = cache.playlists && cache.playlists[uri];
      const refs = playlist && Array.isArray(playlist.tracks) ? playlist.tracks : [];
      const songs = refs.map((ref) => cache.songs && cache.songs[ref.uri]).filter(Boolean);
      const real = refs.length > 0 && songs.length === refs.length && songs.every((song) => {
        const local = String(song.music && song.music.local || "");
        return song.music && song.music.status === "audio" && Boolean(local) && !/(?:^|\/)studify-test-/i.test(local) && Number(song.lengthMs || 0) !== 12000;
      });
      return pass(real && state.studifyLocalFilesMappedCount >= refs.length, "every playlist track maps to real production audio rather than a generated sample");
    },
    studifyCatalogPlaylistArtworkReady(payload, state) {
      const cache = modules.shared.readCache();
      const uri = canonicalPlaylistUri(payload.playlistUri || payload.uri || state.studifyLocalFilesCurrentPlaylistUri || global.location.href);
      const playlist = cache.playlists && cache.playlists[uri];
      const refs = playlist && Array.isArray(playlist.tracks) ? playlist.tracks : [];
      const songs = refs.map((ref) => cache.songs && cache.songs[ref.uri]).filter(Boolean);
      return pass(Boolean(playlist && playlist.image && playlist.image.local && refs.length && songs.length === refs.length && songs.every((song) => song.image && song.image.local)), "playlist and every track have localized production artwork");
    },
    studifyNativeLibraryPreserved(payload) {
      const snapshots = global.__studifyNativeLibraryCatalogSnapshots || {};
      const before = snapshots[String(payload.beforeLabel || "before-offline")];
      const after = snapshots[String(payload.afterLabel || "after-offline")];
      return pass(Boolean(before && after && JSON.stringify(before.uris) === JSON.stringify(after.uris)), "native Spotify library URI set is unchanged after simulated offline entry");
    },
    studifyOfflineToggleDidNotStartPlayback(payload, state) {
      const baseline = global.__studifyOfflineLibraryTransportBaseline || {};
      return pass(state.studifyMode === "offline" && String(state.currentRoute || "") === String(baseline.route || "") && String(state.studifyLocalFilesPlayerItemUri || "") === String(baseline.playerItemUri || "") && String(state.studifyLocalFilesActiveLocalUri || "") === String(baseline.activeLocalUri || "") && Number(state.studifyLocalFilesPlayRequestCount || 0) === Number(baseline.playRequestCount || 0) && Number(state.studifyLocalFilesPauseRequestCount || 0) === Number(baseline.pauseRequestCount || 0) && Number(state.studifyLocalFilesResumeRequestCount || 0) === Number(baseline.resumeRequestCount || 0), "offline toggle changes connectivity without changing route, playback, or transport counts");
    },
    studifyPartialCatalogPlaylistMapped(payload, state) {
      const selected = (global.__studifyOfflineCatalogCases || {}).partial || {};
      return pass(state.studifyMode === "offline" && state.studifyLocalFilesCurrentPlaylistUri === selected.uri && state.studifyNativeLocalPlayableRowCount >= 1 && state.studifyNativeLocalUnavailableRowCount >= 1 && state.studifyOwnedReplacementSurfaceCount === 0, "partial native playlist keeps downloaded and unavailable rows on the Spotify surface");
    },
    studifyPartialCatalogQueueOrdered(payload, state) {
      const cache = modules.shared.readCache();
      const selected = (global.__studifyOfflineCatalogCases || {}).partial || {};
      const playlist = cache.playlists && cache.playlists[selected.uri];
      const expected = (playlist && Array.isArray(playlist.tracks) ? playlist.tracks : []).filter((ref) => {
        const song = cache.songs && cache.songs[String(ref && ref.uri || "")];
        return Boolean(song && song.music && song.music.status === "audio" && song.music.local);
      }).map((ref) => String(ref.uri));
      return pass(expected.length > 0 && JSON.stringify(state.studifyLocalFilesQueueSourceUris || []) === JSON.stringify(expected), "partial Spotify Local Files queue contains only downloaded tracks in canonical playlist order");
    },
    studifyEmptyCatalogPlaylistUnavailable(payload, state) {
      const selected = (global.__studifyOfflineCatalogCases || {}).empty || {};
      return pass(state.studifyMode === "offline" && state.studifyLocalFilesCurrentPlaylistUri === selected.uri && state.studifyLocalFilesCurrentTrackCount > 0 && state.studifyNativeLocalPlayableRowCount === 0 && state.studifyNativeLocalUnavailableRowCount === state.studifyLocalFilesCurrentTrackCount, "metadata-only playlist remains visible and entirely unavailable without remote playback");
    },
    studifyLikedSongsCatalogMapped(payload, state) {
      return pass(state.studifyMode === "offline" && state.studifyLocalFilesCurrentPlaylistUri === "spotify:collection:tracks" && state.studifyLocalFilesCurrentPlaylistKind === "liked-songs", "native Liked Songs route maps through the canonical collection identity");
    }
  };

  modules.catalog = { actions, assertions };
})(window);
