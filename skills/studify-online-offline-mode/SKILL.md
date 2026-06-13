# Studify online/offline mode skill

Use when changing the Studify online/offline toggle or offline shell.

## Core rule

Online/offline mode is Studify UI state, not Spotify client network state.

Expected flow:

```text
Start app online
Studify toggle begins green/online
User clicks toggle
Studify mode becomes blue/offline
Offline shell replaces only main content
Spotify top bar, left library, and bottom player remain visible
```

## Do not do this

```text
Do not regenerate Spotify DOM on every mode switch.
Do not clear Spotify caches for a UI-only mode change.
Do not initialize offline tests directly in offline mode.
Do not patch Spotify network/native download behavior for normal UI switching.
Do not route offline keyboard controls straight to the playback bridge when a visible Studify-owned control exists.
```

## Offline keyboard ownership

Spacebar in offline mode must activate the Studify-owned bottom player play/pause control path, then that control may call the playback bridge. This keeps keyboard, click, aria, and banner state under one interaction contract instead of allowing Spotify's native player or a direct bridge shortcut to own Space.

Example regression shape:

```text
Capture bottom-player last control action timestamp
Press Space
Assert bottom-player last control action is playpause
Assert action source is spacebar-banner
Assert the timestamp advanced
Assert the banner play/pause aria flipped to Play or Pause
```

Native GUI Space in the Spotify desktop shell can bypass page `keydown`,
`HTMLMediaElement.play/pause`, and `navigator.mediaSession` handlers while still
mutating the page title to the stale online Spotify track. When fixing this
boundary, monitor that stale native title mutation in offline mode, neutralize
the native Spotify state, and route the action through the Studify bottom-player
play/pause control with source `spacebar-banner`.

Example:

```text
User presses real OS Space while an offline Studify track is selected
Spotify mutates document.title to an old online track
Studify detects the title leak, resets the native title, pauses native Spotify,
and activates [data-studify-bottom-control='playpause']
```

This is better than relying only on DOM focus traps or synthetic CDP key events:
those can pass while the real GUI Space key is still consumed by Spotify native
playback.

## Neutralize Spotify before toggling offline playback

Every offline playback toggle path (`toggleOfflinePlaybackFromNativeControl`, `movePlayback`) must call `pauseNativeSpotifyPlaybackForOfflineEntry()` first — even if the capture-phase keydown listener already fired. Spotify's capture-phase listener may have registered before Studify's, meaning Spotify already started playing before Studify's `stopImmediatePropagation()` runs. The neutralization at the start of the toggle function catches this case by clicking Spotify's pause button before Studify touches its own audio.

Example regression shape:

```text
Start online
Toggle offline
Open cached playlist
Click playable row (Studify audio plays)
Press Space (native key)
If Spotify's capture listener fired first, it would start Spotify online playback.
Studify's handler neutralizes Spotify, then toggles Studify audio.
Assert document title did not change to Spotify track name.
Assert playlist view is still visible (not replaced by Spotify now-playing UI).
Assert studifyOfflinePlaybackNativeBridgeLastAction is 'play' or 'pause'.
```

This is better than relying solely on capture-phase `stopImmediatePropagation()` because listener registration order on `window`/`document` is unpredictable when Studify loads as a patch after Spotify's React init. The neutralization works regardless of which capture listener fires first.

## Bottom player repeat ownership

Bottom-player repeat controls must be targeted by Studify-owned attributes, not
by visible text or generic Spotify registry selectors. Labels such as
`Repeat one` can also be playlist names, so document-level offline playlist
routing must reject events from `[data-studify-bottom-player-injection]`,
`[data-studify-bottom-control]`, `[data-studify-banner-control]`, and
`[data-studify-slider]` before reading a playlist selection.

Example regression shape:

```text
Seed a cached playlist named Repeat one
Open a different offline playlist
Play a local row
Click [data-studify-bottom-control='repeat'] once or twice
Assert repeat mode changed
Assert the visible playlist title did not become Repeat one
```

For repeat end behavior, test the GUI slider path instead of mutating store
state directly:

```text
Play the first playable offline row
Click [data-studify-bottom-control='repeat'] once
Drag [data-studify-slider='progress'] to ratio 1
Assert the same track is still selected/current and audio restarted near 0ms
```

This is better than asserting only `cycleRepeat()`: the bug can sit in the
boundary between the bottom-player gesture, document-level playlist routing,
`seekTo()`, and the audio element restart.

Studify's first repeat state is infinite current-song replay for offline
playback end/seek-end handling. It is not Spotify playlist repeat-all
semantics. Manual next/previous controls may still move through the queue, but
an ended offline track with repeat mode `all` must restart that same track and
keep repeat mode `all`.

## Files usually involved

```text
labs/spotx-lab/helpers/js-helper/studify/modeStore.js
labs/spotx-lab/helpers/js-helper/studify/bridge.js
labs/spotx-lab/helpers/js-helper/studify/reactPatch.js
labs/spotx-lab/helpers/js-helper/studify/offlineShell.js
```

## Tests to run when approved

```powershell
node --test tests/unit/js/studify-mode-store.test.js tests/unit/js/studify-mode-bridge.test.js tests/unit/js/studify-react-patch.test.js tests/unit/js/studify-offline-shell.test.js
```

Platform:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow studify-mode-toggle-visual -Profile default -RemoteDebugPort 9223 -Online -StudifyHelper -StudifyInitialMode online -NoStopSession -ArtifactsDir .\tests\platform\artifacts\mode-toggle-check
```
