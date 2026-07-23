# Studify platform tests

The supported path starts Spotify online and makes the renderer lose remote connectivity through the visible Studify toggle. Simulated offline entry dispatches Spotify's native `offline` event so Home must visibly transition to Spotify's centered “You're offline” viewport. Spotify owns every route, playlist, player, queue, and Windows media surface. Studify restores interactivity only on native playlist rows that map to persisted genuine Local Files.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 `
  -Flow studify-native-offline-playlist `
  -Profile default `
  -Online -StudifyHelper -StudifyInitialMode online
```

Playlist-dependent steps use `playlistAlias`. `run-platform.ps1` resolves aliases from `labs/spotx-lab/profiles/<profile>.json` before launching Spotify, writes `resolved-flow.json`, and records the resolved values in `run-metadata.json`.

Suites are `smoke-online`, `smoke-offline`, `golden-production`, `feature-download-cache`, `feature-soulseek`, `feature-system-media`, and `diagnostics`.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-golden-suite.ps1 -Suite golden-production
```

For the fast loop, start the prepared workspace with `scripts/Start-SpotXLab-Dev.ps1`, then add `-Attach` to either runner. Attached runs reuse the same Spotify process and leave it running. See `tests/MANUAL-TESTING.md` for the complete bootstrap, development, manual, and release commands.

Production flows must report zero Studify-owned replacement surfaces. Import existing Desktop media once with `scripts/Import-StudifyDesktopLibrary.ps1`, then run the Home viewport, native-row, playlist-header, and transport-control flows. Playback flows do not synchronize, reconcile, scan, download, or generate media. The toggle remains independent from catalog work, downloads, navigation, and playback.
