# UI Platform Tests

This folder contains the current Spotify UI platform runner:

- `run-platform.ps1` runs one flow.
- `run-golden-suite.ps1` runs a suite definition from `platform/suites`.
- `orchestrator/` handles session lifecycle.
- `runner/Execute-Flow.ps1` executes flow steps and records protocol hooks.
- `core/semantic-runtime.js` owns high-level UI actions, probes, and assertions.
- `core/spotify-component-registry.json` owns component-to-selector mapping.
- `flows/` stores executable flow specs.
- `recordings/` stores raw recorder output. Promote recordings into semantic flows before adding them to a suite.
- `suites/` stores grouped golden-flow definitions.
- `maps/spotify-selectors.json` maps legacy/manual replay selector keys. Do not use it for new golden flows.

Runtime timing:
- Flow `wait` steps are capped at 1 second.
- The runner waits 1 second between action steps.

## Run a single flow

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 `
  -Flow home-load-check `
  -Profile default `
  -RemoteDebugPort 9223 `
  -OfflineMode
```

- `-Online` and `-OfflineMode` are mutually exclusive launch controls.
- `-OfflineMode` runs UI offline behavior without firewall isolation by default, so it works from a normal PowerShell terminal.
- Add `-NetworkBlock` only when you specifically want hard firewall isolation; that requires an elevated terminal unless matching firewall rules already exist.
- `-ArtifactsDir` can set a custom output path.

Artifacts are written to `tests/platform/artifacts/<run-id>/` and include:
- `session.json` launch metadata
- `spotx-launcher.stdout.log` and `spotx-launcher.stderr.log` startup logs
- `screenshot-*.png` screenshots
- `snapshot-*.json` UI capture snapshots
- `hooks.jsonl` CDP method in/out messages
- `flow-summary.json` per-flow status

## Run golden suite

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-golden-suite.ps1 -Suite golden-flows
```

## Run base online suite

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-golden-suite.ps1 -Suite base-online-flows
```

Base online flows cover:
- opening `Kale wll def like`
- playing a playlist song and checking the bottom player
- pressing next and previous during playlist playback

## Run Studify online/offline toggle probe

This keeps Spotify online, installs only the Studify helper, and starts the Studify mode value as `online`:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 `
  -Flow studify-mode-toggle-detect `
  -Profile default `
  -RemoteDebugPort 9223 `
  -Online `
  -StudifyHelper `
  -StudifyInitialMode online `
  -NoStopSession
```

Expected behavior:
- top-right Studify button is neutral while `online`
- first click changes `document.documentElement[data-studify-mode]` to `offline` and turns the button blue
- second click restores `online`

Suite output:
- `tests/platform/artifacts/golden-suite-<timestamp>/`
  - one folder per flow with that flow's artifacts
- `suite-results.json`
- `suite-summary.txt`

`tests/platform/suites/golden-flows.json` now includes:
- `requiredFlowIds` for the AGENTS mandatory list
- per-flow `online` mode and `expectedSuccess` expectations

## Record a live interaction session

Use this command to open Spotify, listen to your UI actions, and generate a flow file:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\platform\runner\Record-UserSession.ps1 `
  -Profile default `
  -RemoteDebugPort 9223 `
  -OfflineMode
```

By default, the recorder runs until you press `Ctrl+K`, then saves the run artifacts and generated flow.

To hard-stop after a maximum duration instead, add:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\platform\runner\Record-UserSession.ps1 `
  -Profile default `
  -RemoteDebugPort 9223 `
  -Online `
  -DurationSeconds 60
```

`DurationSeconds` is a soft cap: if unset it waits indefinitely, and in all cases `Ctrl+K` stops early.

Artifacts are stored under `tests/platform/artifacts/recordings/<timestamp>/`:
- `screenshot-before.png`
- `snapshot-before.json`
- `recording-events.json` (raw interaction events)
- `screenshot-after.png`
- `snapshot-after.json`
- `hooks.jsonl` (CDP protocol in/out)
- `recording-summary.json`

Generated recording replay is written to `tests/platform/recordings/` by default as `recorded-<timestamp>.json`.

## Golden flow suite execution from unit tests

`tests/unit/js/golden-flow-regression.test.js` verifies required flow coverage by default. Set
`STUDIFY_RUN_UI_GOLDEN=1` to execute each required flow from
`tests/platform/suites/golden-flows.json` by mode (`-Online` / `-OfflineMode`) and validate:

- flow status pass/fail
- all steps pass
- visual artifacts are produced (`screenshot-*` or `snapshot-*`)

## Flow authoring model

Golden flows should be written as component contracts, not DOM scripts. Prefer:

```json
{ "action": "openPlaylist", "name": "playlist.open", "playlist": "Kale wll def like" }
{ "assert": "playlistLoaded", "name": "playlist.loaded", "timeoutMs": 15000 }
```

Component selectors live in `core/spotify-component-registry.json`. If the UI changes, update one component slot there or add an app test hook instead of rewriting every flow.

Registry priority is intentional:
- `spotify`: original Spotify component/test IDs, roles, and accessible labels.
- `studify`: stable project-owned hooks for places Spotify does not expose a durable surface.
- `spotx`: lab/offline fixture compatibility hooks.
- `fallback`: broad selectors used only after the higher-confidence tiers fail.

## Native keyboard actions

Use `type: "nativeKeyPress"` when a regression must match a real desktop keyboard event. It brings the lab Spotify page to the front, activates the Spotify process from `session.json`, and sends the key through Windows `SendKeys`.

Use `type: "keyPress"` only when CDP synthetic input is acceptable. For offline Spacebar ownership, prefer `nativeKeyPress` because Spotify can handle real GUI Space differently than `Input.dispatchKeyEvent`.

Supported semantic actions:
- `openHome`
- `openPlaylist`
- `playPlaylist`
- `playTrack`
- `pause`
- `resume`
- `next`
- `previous`
- `toggleRepeat`
- `hoverQueue`
- `triggerDownload`

Supported semantic assertions:
- `homeLoaded`
- `playlistLoaded`
- `offlineModeClean`
- `noAutoplay`
- `playbackStarted`
- `playbackPaused`
- `queueStable`
- `trackChanged`
- `trackUnchanged`
- `repeatOne`
- `downloadCompleted`
- `downloadDidNotAffectPlayback`

## Low-level action types supported

- `screenshot`
- `snapshot`
- `click`
- `hover`
- `wait`
- `assert`
- `waitFor`

Use selector keys from `maps/spotify-selectors.json` in flow steps using `selectorKey`.
