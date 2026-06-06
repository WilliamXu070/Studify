# SpotX lab launch skill

Use when launching Spotify/SpotX for manual or automated verification.

## Normal online launch with Studify helper

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Start-SpotXLab-OneClick.ps1 -Profile default -RemoteDebugPort 9223 -Online -StudifyHelper -StudifyInitialMode online
```

## Preferred test launch

Use `tests/run-platform.ps1` instead of calling the launcher directly when testing a flow.

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow studify-mode-toggle-visual -Profile default -RemoteDebugPort 9223 -Online -StudifyHelper -StudifyInitialMode online -NoStopSession -ArtifactsDir .\tests\platform\artifacts\manual-check
```

## Rules

- Use `-Online -StudifyHelper -StudifyInitialMode online` for Studify UI tests.
- Do not use direct offline startup for offline UI tests unless the task explicitly asks.
- Use `-NoStopSession` when the user wants manual visual verification.
- The lab workspace under `labs/spotx-lab/workspace/` is disposable local state.
- Do not edit or commit workspace binaries, screenshots, logs, or generated artifacts unless explicitly requested.

## Runtime helper injection

`Start-SpotXLab-OneClick.ps1` injects Studify helper modules into `xpui.spa` when `-StudifyHelper` is active.

Current Studify helper modules include:

```text
modeStore.js
networkMonitor.js
backendClient.js
bridge.js
reactPatch.js
downloadInterceptor.js
offlineShell.js
```
