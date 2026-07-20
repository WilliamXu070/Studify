---
name: test-generation
description: Generate targeted Studify tests after code changes, especially for UI/runtime behavior in the SpotX lab. Use after every code implementation, bug fix, runtime helper change, platform flow change, or when the user asks to verify behavior with Playwright, screenshots, semantic probes, golden flows, or regression coverage.
---

# Studify test generation

Use this after every code change before final response.

Use the available UI planning tool while applying this skill. Track the test design, implementation, validation, and reporting phases explicitly so the user can see what is happening during approval and execution.

## Required workflow

1. Name the exact behavior changed in one sentence.
2. Describe the implementation pathway that needs proof: setup state, action, runtime signal, and user-visible result.
3. Choose the narrowest test type:
   - Use `tests/unit/js` for pure functions, state stores, caches, DOM-free contracts, and fixture transforms.
   - Use `tests/platform/flows` for Spotify UI behavior, Playwright-style interactions, screenshots, runtime globals, and real DOM integration.
   - Use both when logic is pure but must also prove it is wired into Spotify.
4. Create one unique test that would fail before the change and pass after it.
5. Run the new test plus the closest existing regression tests when validation is requested.
6. Report the exact command, pass/fail result, artifact path, assertion name, and any implementation constraint that remains.
7. If a platform flow cannot attach to Spotify/CDP, report it as infrastructure-blocked. Do not call the feature failed unless the semantic assertion actually ran and failed.

## Platform UI test pattern

Always start online. Never initialize directly into offline mode.

Use this command shape:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow <flow-id> -Profile default -RemoteDebugPort 9223 -Online -StudifyHelper -StudifyInitialMode online -ArtifactsDir .\tests\platform\artifacts\<run-name>
```

Keep readiness/action waits at `1000ms` with `100ms` polling unless the test is specifically diagnosing slow startup.

## Debug-to-strict UI test generation cycle

Use this cycle whenever the UI path is uncertain, a playlist/sidebar click does not navigate, or the target element might be hidden behind Spotify React behavior.

1. Build a debug flow first.
2. Insert `inspectClickables` before and after each uncertain action.
3. Capture screenshots at each checkpoint.
4. Read `flow-summary.json` to identify the actual visible target text, role, selector, and box.
5. Replace uncertain debug steps with strict actions.
6. Run the strict flow without viewer pauses.
7. Treat any interrupted action, missing assertion, wrong screenshot state, or final mismatch as test failure.

Keep two flow types:

- `*-debug.json`: exploratory generation flow with clickable inspection, screenshots, and state dumps.
- `*.json`: strict regression flow with direct actions, semantic assertions, minimal screenshots, and fail-fast behavior.

Do not leave debug-only steps in the strict test unless the user is explicitly asking for test generation rather than regression execution.

## Real click versus semantic click

Use semantic actions for Studify-owned UI and direct runtime state transitions.

Use `realClick` for Spotify-owned navigation when synthetic JavaScript clicks can hit the wrong child element or fail to trigger React navigation. `realClick` sends CDP mouse input to element coordinates and is closer to Playwright behavior than `element.click()`.

Practical rule:

- Online Spotify playlist/sidebar navigation: prefer `realClick` after debug inspection proves the row target.
- Studify offline shell routing: prefer semantic `openPlaylist`, because it exercises Studify's own offline routing listener.
- Studify-owned song row selection: use `realClick` when verifying behavior that the user performs manually with the mouse. Semantic row actions can prove state plumbing, but they do not prove topmost hit-testing, child element bubbling, or overlay interference.
- Download buttons: prefer semantic `triggerDownload` when it is already wired to the Studify interceptor.

Example usage:
The offline row selection test originally used a semantic `studifyClickFirstPlayableOfflineRow` action and passed even though manual clicking could fail. The corrected strict flow uses:

```json
{
  "name": "real click first playable offline row",
  "type": "realClick",
  "selector": "[data-studify-track-row][data-studify-track-playable='true']",
  "index": 0
}
```

Problem prevented:
Avoids false passes where `dispatchEvent()` selects a row even though the real visible row center is covered, intercepted, or routed through the wrong child element.

Verification method:
Add a semantic hit-test assertion before the real click, such as `studifyOfflineFirstPlayableRowTopmostTarget`, then assert the post-click state and capture a screenshot. Keep a `*-debug.json` version with `inspectClickables` before and after the real click.

## Offline bottom player injection tests

When testing offline song selection, do not accept a custom playlist-body banner as proof of now-playing behavior. The selected offline song must update Spotify's existing bottom player region.

Good verification:

- Real-click the visible offline song row.
- Assert no fake `[data-studify-now-playing-banner]` exists.
- Assert `[data-studify-bottom-player-injection]` is visible.
- Assert the injection is inside `[data-testid='now-playing-widget']`, `[data-testid='now-playing-bar']`, `.Root__now-playing-bar`, or `footer`.
- Assert the injected title, artist, and duration match the clicked row.
- Capture a screenshot showing the row and bottom player.

Problem prevented:
Avoids passing tests with a Studify-owned sticky banner that looks and behaves unlike Spotify's real bottom player.

Verification method:
Use the strict flow `studify-offline-row-selection-now-playing-ui` for regression and `studify-offline-bottom-player-dom-debug` when diagnosing player DOM target drift.

## What a good UI test verifies

A good UI test has two proof channels:

- Semantic probe: assert runtime facts that screenshots cannot prove.
- Screenshot: capture the final visual state a human cares about.

Examples of semantic facts:

- mode is `online` before toggling and `offline` after toggling
- Studify-owned UI is visible while Spotify chrome remains visible
- cache is installed and contains URL references
- no `data:image/...base64` entries are stored
- Premium download popup is suppressed
- downloaded markers persist after leaving and returning to playlist

## Approval plan content

When a code change needs a generated test, the approval plan should include:

1. Behavior under test.
2. Test asset to create or update.
3. Existing regression asset to run or document.
4. UI planning tool phases that will be tracked during implementation.
5. Expected proof signal, such as `studifyPlaylistIconCacheSeeded` or a named unit test.

Do not fill the plan with generic risk notes. Convert risks into implementation constraints. Example: "If Spotify has not rendered sidebar artwork yet, the assertion proves the cache is installed and validates captured URL artwork only when visible artwork exists."

## Example: cache seeding test

Problem solved:
Playlist artwork was rendered by Spotify online but offline UI could miss it or duplicate image data.

Good test:

```json
{
  "id": "studify-playlist-icon-cache-seeding",
  "actions": [
    { "name": "home loaded online", "assert": "homeLoaded", "timeoutMs": 1000, "intervalMs": 100 },
    { "name": "toggle visible", "assert": "studifyToggleVisible", "timeoutMs": 1000, "intervalMs": 100 },
    { "name": "playlist icon cache seeded", "assert": "studifyPlaylistIconCacheSeeded", "timeoutMs": 1000, "intervalMs": 100 },
    { "type": "screenshot", "name": "playlist-icon-cache-seeded" }
  ]
}
```

Why this is good:
It proves the runtime cache exists in the app, captures visible playlist artwork when Spotify renders it, and avoids base64 memory waste. The screenshot confirms the tested Spotify shell was actually loaded.

## Example: offline playlist UI test

Problem solved:
Offline playlist UI was mounted too low and stale home chips remained visible.

Good process:

- Start online.
- Assert the toggle starts online and green.
- Click the toggle to offline.
- Click a cached playlist through semantic action.
- Assert Spotify-shaped playlist layout is visible.
- Assert stale home chip count is zero through probe.
- Take a screenshot.

## Example: multiple-playlist cache isolation

Problem solved:
Two online playlist downloads were cached separately, but test navigation initially clicked the wrong Spotify row child or failed to navigate, making the second download recapture the first playlist.

Good generation process:

- Start online.
- Run a debug flow with `inspectClickables` before the first playlist click, before download, and before the second playlist click.
- Confirm the second playlist row exists in `flow-summary.json` with text, role, and box.
- Use `realClick` for online playlist row navigation.
- Use semantic `triggerDownload` for the Studify download button.
- Assert `studifyDownloadCacheHasPlaylists` before switching offline.
- Toggle offline.
- Use semantic `openPlaylist` for offline Studify routing.
- Assert `studifyOfflineRenderedPlaylistMatchesDownloadCache`.
- Save screenshots for online-after-downloads and each offline playlist render.

Good strict flow pattern:

```json
{
  "id": "studify-multiple-playlist-download-cache-isolation",
  "actions": [
    { "name": "online Spotify ready", "assert": "spotifyOnlineReady", "timeoutMs": 15000, "intervalMs": 250 },
    { "name": "open playlist A online", "action": "openPlaylist", "playlistAlias": "primaryCachedPlaylist", "forceClick": true },
    { "name": "download playlist A", "action": "triggerDownload" },
    { "name": "capture A completed", "assert": "studifyPlaylistScrollCaptureCompleted", "minRows": 1, "timeoutMs": 17000, "intervalMs": 250 },
    { "name": "open playlist B online", "action": "openPlaylist", "playlistAlias": "secondaryCachedPlaylist", "forceClick": true },
    { "name": "download playlist B", "action": "triggerDownload" },
    { "name": "both playlists cached", "assert": "studifyDownloadCacheHasPlaylists", "playlistAliases": ["primaryCachedPlaylist", "secondaryCachedPlaylist"], "timeoutMs": 1000, "intervalMs": 100 },
    { "name": "toggle offline", "action": "toggleStudifyMode" },
    { "name": "offline signal active", "assert": "spotifyOfflineSignalActive", "timeoutMs": 5000, "intervalMs": 250 },
    { "name": "playlist A uses native rows", "assert": "studifyOfflinePlaylistRowsNativeSubjugated", "playlistAlias": "primaryCachedPlaylist", "timeoutMs": 5000, "intervalMs": 250 }
  ]
}
```

Problem prevented:
Avoids a false test pass where the runner reports a click succeeded but Spotify stays on the previous playlist, and avoids a false feature diagnosis when the real problem is synthetic click behavior.

Verification method:
Use the strict platform flow and report `flow-summary.json`, screenshot artifacts, and the named semantic assertions. The successful reference flow is `studify-multiple-playlist-download-cache-isolation`.

## Example: cross-playlist shared song download

Problem solved:
A song downloaded from one playlist must appear as downloaded in another playlist that contains the same Spotify track, without duplicating song metadata per playlist.

Good data model:

- `songs[songKey]` stores reusable song metadata once.
- `playlists[playlistKey].trackRefs` stores playlist-specific order and date-added data.
- `songPlaylists[songKey]` stores reverse membership across playlists.
- `downloads[songKey]` stores global availability/download state.

Good generation process:

- Start online.
- Open playlist B first and capture membership only, so the app knows that playlist contains the shared song without marking it downloaded.
- Open playlist A and trigger the real Studify download/capture.
- Assert `studifyDownloadCacheHasSharedSongAcrossPlaylists`.
- Toggle offline.
- Open playlist B.
- Assert `studifyOfflinePlaylistHasDownloadedSharedSong`.
- Take a screenshot of playlist B offline.

Good strict flow reference:

```json
{
  "id": "studify-overlap-download-visible-across-playlists",
  "actions": [
    { "name": "online Spotify ready", "assert": "spotifyOnlineReady", "timeoutMs": 15000, "intervalMs": 250 },
    { "name": "open secondary playlist for membership capture", "action": "openPlaylist", "playlistAlias": "secondaryCachedPlaylist", "forceClick": true },
    { "name": "capture secondary membership only", "action": "capturePlaylistMembership", "playlistAlias": "secondaryCachedPlaylist" },
    { "name": "secondary membership capture completed", "assert": "studifyPlaylistScrollCaptureCompleted", "minRows": 1, "timeoutMs": 17000, "intervalMs": 250 },
    { "name": "open primary playlist online", "action": "openPlaylist", "playlistAlias": "primaryCachedPlaylist", "forceClick": true },
    { "name": "download primary through UI", "action": "triggerDownload" },
    { "name": "shared song exists globally", "assert": "studifyDownloadCacheHasSharedSongAcrossPlaylists", "playlistAliases": ["primaryCachedPlaylist", "secondaryCachedPlaylist"] },
    { "name": "toggle to offline", "action": "toggleStudifyMode" },
    { "name": "offline signal active", "assert": "spotifyOfflineSignalActive", "timeoutMs": 5000, "intervalMs": 250 },
    { "name": "shared downloaded song visible in secondary", "assert": "studifyOfflinePlaylistHasDownloadedSharedSong", "playlistAlias": "secondaryCachedPlaylist" }
  ]
}
```

Problem prevented:
Avoids a false pass where capturing two playlists duplicates full song objects or marks both playlists as downloaded locally. The test proves three separate facts: playlist membership is known, the song identity is shared, and download state follows the global song key.

Verification method:
Run unit tests for `playlistScrollCapture.js` and `backendClient.js`, then run the strict platform flow `studify-overlap-download-visible-across-playlists` and report screenshot artifacts.

## Golden flow protection

Existing golden flow test files under `tests/platform/flows/` are the regression suite. Never alter them without explicit user approval.

Violations caught in practice:
- Changing `nativeKeyPress` to `keyPress` in a golden flow to work around a real keyboard interception bug bypasses the entire purpose of the test.

Rules:
1. Golden flow files are read-only unless the user explicitly says "edit this flow" or grants approval.
2. If a golden flow fails, fix the runtime code, not the flow.
3. If you need a different key dispatch mechanism for diagnosis, create a debug flow (`*-debug.json`), do not modify the golden flow.
4. If the golden flow's test technique (e.g. `nativeKeyPress` via `SendKeys`) is unreliable, document the limitation and propose an infrastructure fix — do not silently substitute a different dispatch method.

## Bad tests

- Only checking that a file exists.
- Only taking a screenshot with no semantic assertion.
- Using hardcoded DOM selectors in a flow when `semantic-runtime.js` already exposes an action/assertion.
- Starting directly in offline mode for offline UI behavior.
- Sleeping for many seconds instead of polling a condition.
- Writing a broad test that passes even if the changed behavior is broken.
- Treating a successful synthetic click as proof of navigation without checking title, cache state, or rendered UI state.
- Keeping `inspectClickables` in the final regression flow instead of compiling the learned path into direct strict steps.

## Updating skills after insight

When a bug fix reveals a reusable pattern, update the related skill with:

- Content change: the new rule or pattern.
- Example usage: the concrete flow/test/code case.
- Problem prevented: the failure mode this avoids.
- Verification method: unit test, platform flow, semantic probe, screenshot, or all relevant methods.

If the insight came from a failed platform test, include the failing symptom and the corrected test action. Example: "Synthetic JS click found the playlist row but clicked the play child or did not trigger Spotify React navigation; use debug `inspectClickables`, then `realClick` for Spotify-owned navigation and semantic actions for Studify-owned offline routing."
