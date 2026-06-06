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
```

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
