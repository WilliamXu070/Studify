# Studify platform tests

The supported path starts Spotify online with the Studify helper, opens a profile-defined playlist through native Spotify UI, and switches offline through the visible Studify toggle.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 `
  -Flow studify-smoke-offline-playlist-ready `
  -Profile default `
  -Online -StudifyHelper -StudifyInitialMode online
```

Playlist-dependent steps use `playlistAlias`. `run-platform.ps1` resolves aliases from `labs/spotx-lab/profiles/<profile>.json` before launching Spotify, writes `resolved-flow.json`, and records the resolved values in `run-metadata.json`.

Suites are `smoke-online`, `smoke-offline`, `golden-production`, `feature-download-cache`, `feature-soulseek`, `feature-system-media`, and `diagnostics`.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-golden-suite.ps1 -Suite golden-production
```

Only the diagnostics suite may rely on investigation-specific state. The production and feature suites must use profile aliases and online-first launches.
