# Native Spotify offline and downloaded playback testing

The Studify globe toggle is only a Spotify-scoped connectivity switch. It never captures a playlist, scans files, starts a download, or generates test audio. The authoritative schema-v3 cache maps canonical playlist membership directly to genuine files under `C:\Users\William\Desktop\Spotify`.

In simulated Offline mode Studify blocks Spotify's remote traffic, reports `navigator.onLine=false`, and dispatches Spotify's native `offline` event. The fastest acceptance check is the obvious Spotify-owned centered "You're offline" Home viewport. On a previously mounted native playlist, Studify re-enables only rows with an indexed downloaded file. Spotify owns the playlist DOM, bottom player, queue, audio engine, and Windows media session; metadata-only rows stay grey and unavailable.

Catalog metadata, localized artwork, logs, and import state persist under `labs/spotx-lab/state/<profile>/studify-download-cache/`. Genuine audio remains under `C:\Users\William\Desktop\Spotify`. Recreating the Spotify workspace does not remove either location.

## One-time bootstrap

Run this after cloning, deleting the workspace, or changing Spotify base versions:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Start-SpotXLab-OneClick.ps1 -Profile default -ForceRecreate -Online -StudifyHelper -StudifyInitialMode online -RemoteDebugPort 9223
```

This is the slow path. It copies and patches the isolated Spotify workspace.

## Runtime/helper edit loop

After changing injected JavaScript, restart only the prepared Spotify instance and update the helper entry:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Start-SpotXLab-Dev.ps1 -Profile default -RemoteDebugPort 9223
```

The development launcher refuses to bootstrap automatically. It preserves BrowserUserData and runtime caches, reuses healthy helper services, skips archive writes for an unchanged fingerprint, and never calls the full SpotX patch adapter. Do not use `-Repatch` in this loop.

If the launcher reports that an older profile service cannot be stopped, open PowerShell as Administrator and terminate only the PIDs printed by that error. Then rerun the development launcher. The root-aware health check intentionally refuses to reuse a service that predates the current schema/media-root contract.

## Import existing Desktop media once

With the development Spotify window and helper service running, execute:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Import-StudifyDesktopLibrary.ps1 -Profile default -LocalMediaRoot "$env:USERPROFILE\Desktop\Spotify"
```

This is the only recursive legacy scan. It writes unique mappings into schema v3 and records a fingerprint. Normal Offline entry and playback tests never scan, reconcile, or run `ffprobe`.

If playback reports `spotify-local-file-not-found`, try the same item on Spotify's own **Local Files** page. The adapter fails closed when Spotify indexes a file but its native player cannot open it; it never falls back to WebAudio, a replacement player, or a Studify-owned Windows media session.

## Manual visual and playback check

With the development Spotify window open:

1. Confirm Spotify is online and the prepared playlist is visible.
2. From Home, press the visible Studify globe toggle and confirm the center says "You're offline".
3. Return Online, open the prepared playlist, then press Offline again.
4. Confirm downloaded rows return to normal opacity while metadata-only rows remain grey.
5. Press the playlist's green Play button. It should start the first downloaded row through Spotify Local Files; pressing it again should pause and then resume without switching to the online playlist path.
6. Hover another downloaded row and press its native play affordance, or double-click the row. The active title and row marker should use Spotify's accent color while unavailable rows stay grey.
7. Confirm Spotify's native bottom player, progress, Play/Pause, Next/Previous, Shuffle, Repeat, and Windows media notification control the same local queue.
8. Confirm there is no Studify-created center playlist, right panel, playback banner, or bottom-player replacement.
9. Press the same toggle again. Row and playlist-button annotations should clear without a forced route change or playback stop.

## Flow/assertion edit loop

Flow, selector, assertion, and runner edits do not need a Spotify restart:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Attach -Flow studify-native-offline-home -Profile default -RemoteDebugPort 9223
```

Run the minimal centered-viewport canary:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Attach -Flow studify-native-offline-home-viewport -Profile default -RemoteDebugPort 9223
```

An attached run verifies the requested workspace profile, Spotify version, and helper fingerprint; resets simulated connectivity to online; reloads the existing page; and leaves Spotify running.

Run the attached production suite against the same process:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-golden-suite.ps1 -Attach -Suite golden-production -Profile default -RemoteDebugPort 9223
```

Each flow writes `connectivity-report.json` with renderer mode, navigator state, native event counts, remote/local request checks, routes, helper fingerprint, session mode, and Studify-owned offline surface count.

The `studify-native-offline-control-comparison` flow remains in the diagnostics suite as an expected incompatibility for Spotify 1.2.81.264: CDP network-offline emulation crashes this build's playlist shell, so its empty error page is not used as a production visual baseline.

Run the focused playback flows against the existing Spotify process:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Attach -Flow studify-native-local-files-offline-row -Profile default -RemoteDebugPort 9223
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Attach -Flow studify-native-local-files-offline-playlist-button -Profile default -RemoteDebugPort 9223
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Attach -Flow studify-native-local-files-transport-controls -Profile default -RemoteDebugPort 9223
```

The playback flows write connectivity/native-local-files reports and screenshots. They verify exact source URI, Desktop path, local URI, metadata, artwork, duration, progress, route stability, downloaded-only queue order, and Spotify's sole Windows media session.

## Final clean acceptance

Use one full rebuild only as the release gate:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-golden-suite.ps1 -Suite golden-production -Profile default -ForceRecreate
```

To open this guide from PowerShell:

```powershell
Invoke-Item .\tests\MANUAL-TESTING.md
```
