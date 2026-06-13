# Spotify DOM Subjugation Component Adapter Plan

## Objective

Replace Studify-owned offline visual replicas with adapters that subjugate Spotify's existing DOM, while preserving Studify's playback, cache, download, and mode logic.

The goal is:

- 100 percent Studify offline functionality.
- Near-zero visual drift from Spotify online UI.
- No broad hardcoded CSS recreation where native Spotify structure already exists.
- Current Studify renderers kept only as fallback until each adapter is proven.

## Current Architecture

Current runtime path:

```text
modeStore.js
  -> runtimeBoundary.js
  -> reactPatch.js / bridge.js
  -> offlineShell.js
  -> backendClient.js
  -> playbackStore.js / playbackController.js
  -> Studify-owned renderers
       homeView.js
       playlistPage.js
       bottomPlayer.js
       bottomPlayerTemplate.js
       rightPanel.js
       offline/styles/*.css
```

Target runtime path:

```text
modeStore.js
  -> runtimeBoundary.js
  -> offlineShell.js as coordinator
  -> backendClient.js normalized cache/state
  -> playbackStore.js / playbackController.js
  -> Spotify DOM adapters
       spotifyBottomPlayerAdapter
       spotifyPlaylistPageAdapter
       spotifyTrackRowsAdapter
       spotifyActionBarAdapter
       spotifyRightPanelAdapter
       spotifySidebarAdapter
       spotifyHomeAdapter
```

## Shared Adapter Contract

Every adapter should follow the same shape:

```js
function createSpotifyDomAdapter(global, dependencies) {
  let cleanup = [];

  function findHost() {
    return null;
  }

  function mount(state) {
    const host = findHost();
    if (!host) return { ok: false, reason: "missing-host" };
    bindEvents(host, state);
    render(state);
    observe(host, state);
    return { ok: true, host };
  }

  function render(state) {
    // Mutate leaf nodes and attributes only.
  }

  function bindEvents(host, state) {
    // Capture native clicks before Spotify consumes them.
  }

  function observe(host, state) {
    // Reapply Studify state after Spotify React rerenders.
  }

  function unmount() {
    cleanup.forEach((fn) => {
      try { fn(); } catch (_) {}
    });
    cleanup = [];
  }

  return { mount, render, unmount };
}
```

Rules:

- Mutate native Spotify DOM leaves, not whole parent containers.
- Capture events in offline mode and route to Studify playback.
- Never let native Spotify playback mutate offline selected row, banner, right panel, or audio source.
- Keep Studify-owned renderer as fallback until the matching adapter passes golden flows.
- Do not delete fallback code until the adapter has passed unit, semantic, and platform coverage.

## Adapter 1: Bottom Player / Banner

Priority: highest.

Current files:

- `labs/spotx-lab/helpers/js-helper/studify/offline/components/bottomPlayer.js`
- `labs/spotx-lab/helpers/js-helper/studify/offline/components/bottomPlayerTemplate.js`
- `labs/spotx-lab/helpers/js-helper/studify/offline/styles/bottomPlayer.css`
- `labs/spotx-lab/helpers/js-helper/studify/offlineShell.js`

Current injected UI:

- `[data-studify-bottom-player-injection='true']`
- `.studify-npb-left`
- `.studify-npb-now-playing`
- `.studify-npb-center`
- `.studify-npb-controls`
- `.studify-npb-progress`
- `.studify-npb-right`
- `.studify-npb-volume`

Preserve:

- Playback store/controller.
- Play/pause/previous/next/repeat/shuffle commands.
- Local Studify audio source.
- Spacebar and native-control interception.
- Progress/seek behavior.
- Volume routing if Studify audio volume remains user-controlled.

Replace:

- Stop injecting a complete fake now-playing bar when native `[data-testid='now-playing-bar']` exists.
- Use native Spotify bar as host.
- Mutate native now-playing artwork, title, artist, play button aria/state, progress bar, time labels, and active control states.

Adapter skeleton:

```js
function createSpotifyBottomPlayerAdapter(global, controller) {
  function host() {
    return document.querySelector("[data-testid='now-playing-bar'], footer, .Root__now-playing-bar");
  }

  function parts(root) {
    return {
      widget: root.querySelector("[data-testid='now-playing-widget']"),
      play: root.querySelector("[data-testid='control-button-playpause'],button[aria-label*='Play'],button[aria-label*='Pause']"),
      next: root.querySelector("[data-testid='control-button-skip-forward'],button[aria-label*='Next']"),
      previous: root.querySelector("[data-testid='control-button-skip-back'],button[aria-label*='Previous']"),
      shuffle: root.querySelector("[data-testid='control-button-shuffle'],button[aria-label*='Shuffle']"),
      repeat: root.querySelector("[data-testid='control-button-repeat'],button[aria-label*='Repeat']"),
      progress: root.querySelector("[data-testid='playback-progressbar'],[role='progressbar']"),
      volume: root.querySelector("[data-testid='volume-bar'],[aria-label*='Volume']")
    };
  }

  function render(snapshot) {
    const root = host();
    if (!root) return false;
    const p = parts(root);
    root.setAttribute("data-studify-subjugated", "bottom-player");
    root.setAttribute("data-studify-offline-playing", snapshot.isPlaying ? "true" : "false");
    writeNowPlaying(p.widget, snapshot);
    writePlaybackButton(p.play, snapshot);
    writeProgress(p.progress, snapshot);
    return true;
  }

  function intercept(root) {
    root.addEventListener("click", function onClick(event) {
      if (!isOfflineMode()) return;
      const p = parts(root);
      if (p.play && p.play.contains(event.target)) return stop(event, () => controller.togglePlay());
      if (p.next && p.next.contains(event.target)) return stop(event, () => controller.next());
      if (p.previous && p.previous.contains(event.target)) return stop(event, () => controller.previous());
      if (p.shuffle && p.shuffle.contains(event.target)) return stop(event, () => controller.toggleShuffle());
      if (p.repeat && p.repeat.contains(event.target)) return stop(event, () => controller.cycleRepeat());
    }, true);
  }

  return { render, intercept };
}
```

Delete/demote after proven:

- `bottomPlayerTemplate.js` becomes fallback-only.
- Most of `bottomPlayer.css` is removed or moved behind fallback selector.
- `renderBottomPlayerMarkup`, `patchBottomPlayerInjection`, and full subtree replacement in `offlineShell.js` become adapter calls.

Golden tests:

- `studify-offline-row-click-banner-playing-state`
- `studify-offline-native-click-play-pause`
- `studify-offline-spacebar-play-pause`
- `studify-offline-playback-next-previous-ui`
- `studify-offline-bottom-player-seek-drag`
- `studify-offline-bottom-player-volume-drag`

## Adapter 2: Playlist Page Shell

Priority: high.

Current files:

- `offlineShell.js`
- `offline/components/playlistPage.js`
- `offline/styles/playlistPage.css`
- `offline/styles/trackRows.css`

Current injected UI:

- `#studify-offline-root`
- `[data-studify-seeded-playlist]`
- `.studify-playlist-page`
- `.studify-playlist-hero`
- `.studify-playlist-body`

Preserve:

- Route sync.
- Playlist key resolution.
- Cached playlist materialization from `backendClient.js`.
- No fallback to wrong playlist when route is unresolved.

Replace:

- Do not create a whole playlist page when Spotify already has playlist containers.
- Reuse the current main view host.
- Either subjugate existing online playlist DOM after route switch, or clone a native Spotify playlist skeleton once and mutate it.

Adapter skeleton:

```js
function createSpotifyPlaylistPageAdapter(global, stateProvider) {
  function host() {
    return document.querySelector("main,[data-testid='rootlist-container'],[data-testid='playlist-page']");
  }

  function render(playlistState) {
    const root = host();
    if (!root) return false;
    root.setAttribute("data-studify-subjugated", "playlist-page");
    writeHero(root, playlistState.playlist);
    writeActionBar(root, playlistState);
    writeRows(root, playlistState.tracks);
    return true;
  }

  return { render };
}
```

Delete/demote after proven:

- `renderPlaylistMarkup` becomes fallback.
- `.studify-playlist-page` CSS becomes fallback-only.
- `findPlaylistHost` remains, but should return Spotify host for adapter mounting.

Golden tests:

- `cached-playlist-render`
- `studify-offline-playlist-render`
- `studify-offline-restore-playlist-from-route`
- `studify-offline-schema-v3-test-playlist-loads`

## Adapter 3: Playlist Header / Hero

Priority: high after page shell.

Current files:

- `playlistPage.js`
- `playlistPage.css`
- `playlistIconCache.js`
- `backendClient.js`

Current injected UI:

- `.studify-playlist-cover`
- `.studify-playlist-title`
- `.studify-playlist-meta`
- `.studify-playlist-type`

Preserve:

- Playlist image fallback from backend/cache/sidebar.
- Owner, count, duration, description text.
- Download status counts.

Replace:

- Mutate native playlist cover/title/meta nodes.
- Preserve Spotify's own responsive title sizing instead of hardcoding `96px`.

Replacement logic:

```js
function writeHero(root, playlist) {
  const title = root.querySelector("h1");
  const image = root.querySelector("img[alt], [data-testid='entity-image'] img");
  const meta = findLikelyPlaylistMetaNode(root);

  if (title) title.textContent = playlist.name || "Cached playlist";
  if (image && playlist.imageUrl) image.src = playlist.imageUrl;
  if (meta) meta.textContent = playlist.subtitleText || buildPlaylistMeta(playlist);
}
```

Delete/demote after proven:

- Hardcoded hero gradients, cover sizes, title sizes in `playlistPage.css`.
- Custom cover/title/meta markup from `playlistPage.js`.

Golden tests:

- playlist title matches selected cache.
- cover source survives online/offline toggle.
- route restoration does not render wrong playlist.

## Adapter 4: Playlist Action Bar

Priority: high.

Current files:

- `playlistPage.js`
- `downloadInterceptor.js`
- `offlineShell.js`

Current injected UI:

- `.studify-playlist-play`
- `.studify-playlist-shuffle`
- `.studify-playlist-download`
- `.studify-playlist-more`
- `.studify-playlist-actionbar-search`
- `.studify-playlist-combobox`

Preserve:

- Playlist play starts Studify queue in offline mode.
- Shuffle state stays in Studify playback store.
- Download button routes to Studify download backend in online mode.
- Download button does not affect playback.

Replace:

- Bind existing Spotify play/shuffle/download/more controls when present.
- Only inject missing action buttons if Spotify has no usable native control.

Replacement logic:

```js
function bindPlaylistActionBar(root, controller, downloadClient) {
  root.addEventListener("click", function onActionBarClick(event) {
    const button = event.target.closest("button,[role='button']");
    if (!button) return;

    if (isPlaylistPlayButton(button) && isOfflineMode()) {
      return stop(event, () => controller.playCurrentPlaylist());
    }

    if (isShuffleButton(button) && isOfflineMode()) {
      return stop(event, () => controller.toggleShuffle());
    }

    if (isDownloadButton(button)) {
      return stop(event, () => downloadClient.startCurrentPlaylistDownload());
    }
  }, true);
}
```

Delete/demote after proven:

- Custom action bar buttons in `playlistPage.js`.
- Actionbar-specific icon sizing CSS except fallback.

Golden tests:

- `playlist-play-icon-starts-playlist`
- `download-button-does-not-affect-playback`
- `online-playlist-download-intercept`
- `studify-online-download-button-download-handle-v3`

## Adapter 5: Track Rows

Priority: highest after bottom player.

Current files:

- `playlistPage.js`
- `trackRows.css`
- `offlineShell.js`
- `backendClient.js`

Current injected UI:

- `.studify-track-header`
- `.studify-seeded-row`
- `.studify-row-index`
- `.studify-row-art`
- `.studify-row-title`
- `.studify-row-artists`
- `.studify-row-album`
- `.studify-row-date`
- `.studify-row-duration`
- `.studify-equalizer`

Preserve:

- Track key mapping.
- Row click starts local Studify audio.
- Unavailable tracks stay grey and non-playable.
- Selected track active/green state.
- Equalizer/play affordance behavior.
- Downloaded marker beside artists.

Replace:

- Use Spotify row structure for grid sizing.
- Mutate row cells instead of rendering custom grid.
- Capture row click and row play affordance in offline mode.

Replacement logic:

```js
function writeRows(root, tracks, playbackSnapshot) {
  const rowHost = findTrackListHost(root);
  if (!rowHost) return false;

  const nativeRows = Array.from(rowHost.querySelectorAll("[role='row'],[data-testid='tracklist-row']"));
  ensureRowCount(rowHost, nativeRows, tracks.length);

  tracks.forEach((track, index) => {
    const row = nativeRows[index] || createNativeLikeRowFromTemplate(rowHost);
    row.setAttribute("data-studify-track-key", track.key);
    row.setAttribute("data-studify-track-playable", track.localDownloadAvailable ? "true" : "false");
    row.setAttribute("data-studify-selected", playbackSnapshot.currentTrackKey === track.key ? "true" : "false");
    writeRowCells(row, track, index, playbackSnapshot);
  });
}

function bindRowClicks(root, controller) {
  root.addEventListener("click", function onRowClick(event) {
    if (!isOfflineMode()) return;
    const row = event.target.closest("[data-studify-track-key]");
    if (!row) return;
    const key = row.getAttribute("data-studify-track-key");
    if (row.getAttribute("data-studify-track-playable") !== "true") return stop(event);
    return stop(event, () => controller.playTrack(key));
  }, true);
}
```

Delete/demote after proven:

- `renderTrackRow`.
- `.studify-seeded-row` row grid as primary UI.
- Custom header row as primary UI.

Golden tests:

- `studify-offline-row-click-banner-playing-state`
- `studify-offline-row-selection-now-playing-ui`
- `studify-offline-playback-next-previous-ui`
- `studify-offline-playlist-availability-state-visible` assertions through existing flows.

## Adapter 6: Right Info Panel

Priority: medium.

Current files:

- `offline/components/rightPanel.js`
- `offline/styles/rightPanel.css`
- `offlineShell.js`

Current injected UI:

- `[data-studify-right-panel-injection='true']`
- `[data-studify-right-panel-cover='true']`
- `[data-studify-right-panel-title='true']`
- `[data-studify-right-panel-artist='true']`
- `[data-studify-right-panel-card='true']`

Preserve:

- Selected track title/artist/album.
- Downloaded/unavailable status.
- Right panel updates on row click, next, previous.
- No double-seeding.

Replace:

- Find native right panel / now-playing view.
- Mutate native cover, title, artist, album/status fields.
- If right panel is closed, do not force a custom panel unless a test explicitly requires visible right panel.

Replacement logic:

```js
function renderRightPanel(snapshot) {
  const root = document.querySelector("aside,[data-testid='now-playing-view'],[data-testid='right-sidebar']");
  if (!root) return false;
  root.setAttribute("data-studify-subjugated", "right-panel");
  writeImage(root, snapshot.coverUrl);
  writeFirstTitle(root, snapshot.currentTrackTitle);
  writeFirstArtist(root, snapshot.currentTrackArtist);
  writeOfflineStatus(root, snapshot);
  return true;
}
```

Delete/demote after proven:

- Full right panel injection markup.
- Most `rightPanel.css`, except fallback.

Golden tests:

- right panel updates after row click.
- right panel updates after next/previous.
- no double-seeding.

## Adapter 7: Sidebar Playlist Entries

Priority: medium.

Current files:

- `offlineShell.js`
- `playlistIconCache.js`
- `downloadInterceptor.js`

Current behavior:

- Offline sidebar click rewrites route to cached playlist.
- Sidebar artwork can seed cached playlist images.
- Sidebar play icon should start Studify playback in offline mode.

Preserve:

- Playlist identity resolution.
- Cached image fallback.
- Offline route update.
- Sidebar play icon ownership.

Replace:

- Avoid Studify-only sidebar markers where native Spotify affordances can be intercepted.
- Bind native sidebar row and play button in capture phase.

Replacement logic:

```js
function bindSidebar(root, navigation, controller) {
  root.addEventListener("click", function onSidebarClick(event) {
    if (!isOfflineMode()) return;
    const item = event.target.closest("a[href*='/playlist/'],[role='row'],[role='listitem']");
    if (!item) return;

    const identity = readPlaylistIdentityFromSidebarItem(item);
    if (!identity) return;

    if (isSidebarPlayAffordance(event.target)) {
      return stop(event, () => controller.playPlaylist(identity));
    }

    return stop(event, () => navigation.openCachedPlaylist(identity));
  }, true);
}
```

Delete/demote after proven:

- Ad hoc sidebar click fallbacks that guess playlist from text only.
- Any permanent visual marker not required for downloaded state.

Golden tests:

- `studify-offline-sidebar-play-icon-studify-owned`
- `studify-offline-sidebar-play-icon-ownership`
- playlist route restore flows.

## Adapter 8: Offline Home

Priority: low.

Current files:

- `offline/components/homeView.js`
- `offline/styles/homeView.css`
- `offlineShell.js`

Current injected UI:

- `[data-studify-offline-home]`
- `.studify-offline-home`
- `.studify-offline-home-card`

Preserve:

- Offline mode can show a stable home surface.
- Home button returns from playlist route to home.
- Online Spotify home is restored when returning online.

Replace:

- Render into Spotify main host with minimal native-compatible content.
- Do not hide top chrome, sidebar, or bottom player.

Delete/demote after proven:

- Current full custom home card can remain fallback.

Golden tests:

- `studify-offline-home-visual`
- `studify-offline-home-button-return`
- `studify-offline-home-button-return-with-status`

## Adapter 9: Mode Toggle / Top Chrome

Priority: low unless placement breaks.

Current files:

- `reactPatch.js`
- `bridge.js`
- `modeStore.js`

Preserve:

- Current online/offline state transitions.
- Small state boundary, not full DOM rebuild.
- Network-forced offline lock.

Replace:

- If possible, mount into a stable Spotify topbar slot instead of fixed overlay positioning.

Golden tests:

- `studify-mode-toggle-visual`
- `studify-mode-toggle-detect`
- `switch-mode-ui-state-only`

## Adapter 10: Download / Soulseek Online Surfaces

Priority: separate from visual parity.

Current files:

- `downloadInterceptor.js`
- `backendClient.js`
- `reactPatch.js`
- `playlistScrollCapture.js`

Preserve:

- Online download click interception.
- Metadata JSON/cache generation.
- Backend download job state.
- Soulseek auth/status UI.
- Download button does not affect active Spotify playback.

Replace:

- Keep visual use of native Spotify download button where possible.
- Use Studify UI only for Soulseek auth/setup surfaces, because Spotify has no native equivalent.

Golden tests:

- `studify-online-download-button-json-cache`
- `studify-online-download-button-download-handle-v3`
- `studify-online-download-progress-icons`
- `studify-online-soulseek-profile-menu-ui`
- `studify-online-soulseek-signin-verify`

## Files To Keep Stable

These should mostly remain as logic/state layers:

- `modeStore.js`
- `runtimeBoundary.js`
- `backendClient.js`
- `offline/playback/playbackStore.js`
- `offline/playback/playbackController.js`
- `offline/playback/playbackQueue.js`
- `offline/playback/playbackSelectors.js`

These should be slimmed or adapterized:

- `offlineShell.js`
- `offline/components/bottomPlayer.js`
- `offline/components/bottomPlayerTemplate.js`
- `offline/components/playlistPage.js`
- `offline/components/rightPanel.js`
- `offline/components/homeView.js`
- `offline/styles/*.css`

## Migration Order

1. Add adapter registry and bottom player adapter behind a feature flag.
2. Bind native bottom controls to Studify playback and keep old injection fallback.
3. Replace bottom now-playing and progress mutations with native DOM writes.
4. Run bottom player golden flows.
5. Add track rows adapter behind a feature flag.
6. Bind native row clicks to Studify playback.
7. Mutate row selected/playing/unavailable/downloaded states.
8. Run row and next/previous golden flows.
9. Add playlist header/actionbar adapters.
10. Route playlist play/shuffle/download through native controls.
11. Run playlist/download golden flows.
12. Add right panel adapter.
13. Run row/right-panel/no-double-seeding golden flows.
14. Add sidebar adapter.
15. Run sidebar golden flows.
16. Demote Studify-owned renderers to fallback-only.
17. Remove unused CSS and dead injection paths once all adapters pass.

## Deletion Strategy

Do not delete primary injected UI immediately. Use this sequence:

```text
phase 1: current injected UI remains primary
phase 2: native adapter primary, injected UI fallback
phase 3: injected UI disabled by default
phase 4: injected UI code removed after golden stability
```

Per component:

- Bottom player: delete full custom injected banner last.
- Rows: delete custom rows only after native row count, click, selected, unavailable, and progress tests pass.
- Right panel: delete custom right panel only after no-double-seeding tests pass.
- Playlist page: delete custom shell only after route restore and cached playlist render tests pass.
- Home: delete last, because it is low-risk but useful as fallback.

## Test Gates

Mandatory after bottom/player/row/runtime changes:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow studify-offline-row-click-banner-playing-state -Profile default -RemoteDebugPort 9227 -Online -StudifyHelper -StudifyInitialMode online -ArtifactsDir .\tests\platform\artifacts\studify-offline-row-click-banner-playing-state
```

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow studify-offline-native-click-play-pause -Profile default -RemoteDebugPort 9227 -Online -StudifyHelper -StudifyInitialMode online -ArtifactsDir .\tests\platform\artifacts\studify-offline-native-click-play-pause
```

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow studify-offline-spacebar-play-pause -Profile default -RemoteDebugPort 9227 -Online -StudifyHelper -StudifyInitialMode online -ArtifactsDir .\tests\platform\artifacts\studify-offline-spacebar-play-pause
```

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow studify-offline-sidebar-play-icon-studify-owned -Profile default -RemoteDebugPort 9227 -Online -StudifyHelper -StudifyInitialMode online -ArtifactsDir .\tests\platform\artifacts\studify-offline-sidebar-play-icon-studify-owned
```

Also run:

```powershell
node --test tests/unit/js/studify-offline-shell.test.js
```

## Semantic Probe Updates Needed

`tests/platform/core/semantic-runtime.js` should expose these adapter-level signals:

- `studifySubjugatedBottomPlayer`
- `studifySubjugatedPlaylistPage`
- `studifySubjugatedTrackRows`
- `studifySubjugatedRightPanel`
- `studifySubjugatedSidebar`
- `studifyBottomPlayerUsingNativeHost`
- `studifyTrackRowsUsingNativeHost`
- `studifyRightPanelUsingNativeHost`
- `studifyFallbackRendererActive`

This allows tests to prove we are no longer just rendering Studify-owned fake UI.

## Rollback Plan

Every adapter should be guarded:

```js
const useNativeAdapter = runtimeConfig().nativeSpotifyDomAdapters === true;
```

Rollback is:

```text
nativeSpotifyDomAdapters=false
```

That should restore current Studify-owned renderers without changing cache, playback, or download logic.

## Implementation Boundary

The first real code implementation should affect only the bottom player:

- Add bottom-player native adapter.
- Route bottom player native controls to existing playback controller.
- Keep `bottomPlayerTemplate.js` fallback.
- Add semantic probe flags.
- Run the four golden control-surface flows.

No playlist row or right-panel rewrite should be mixed into the first bottom-player adapter change.
