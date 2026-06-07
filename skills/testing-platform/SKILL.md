# Testing platform skill

Use when adding, changing, or running Studify tests.

For new tests or tests generated after code changes, first use `skills/test-generation/SKILL.md`. This skill keeps runner commands and artifact locations; `test-generation` defines the implementation path for test design, semantic probes, screenshots, and targeted regressions.

## Rules

- Never initialize offline tests directly into offline mode.
- Always start online, then toggle offline through the UI when testing offline behavior.
- Keep flow waits short unless diagnosing load problems.
- Prefer platform flows for UI behavior and unit tests for pure logic.
- Do not commit generated artifacts unless explicitly requested.
- For keyboard boundary bugs, use `nativeKeyPress` when the real Windows/GUI path is the behavior under test. Keep `keyPress` for CDP synthetic input only.

## Common platform command

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow <flow-id> -Profile default -RemoteDebugPort 9223 -Online -StudifyHelper -StudifyInitialMode online -NoStopSession -ArtifactsDir .\tests\platform\artifacts\<run-name>
```

## Important flows

```text
studify-mode-toggle-visual
studify-offline-home-visual
studify-offline-playlist-render
online-playlist-download-intercept
online-click-playlist-view
online-playlist-play-song
online-playlist-next-previous
```

## Golden testing principle

A flow should verify user-visible behavior and preserve Spotify chrome unless the test explicitly targets a full offline replacement.

## Good platform test shape

- Start online.
- Wait no more than 1 second per readiness assertion unless diagnosing startup.
- Use semantic actions such as `toggleStudifyMode`, `openPlaylist`, `triggerDownload`, and `playTrack`, not raw selectors.
- Use semantic assertions that probe runtime state, not only screenshots.
- Add one screenshot at the moment a human would judge correctness.
- Inspect `flow-summary.json` first, then screenshot only if the semantic state is ambiguous.
- If a Spacebar test passes with `keyPress` but fails for a user, switch that step to `nativeKeyPress` before changing runtime code.

## Platform flow authoring path

Use this order when creating a new platform flow:

1. Name the behavior in the flow `description`.
2. Start with the readiness assertion that proves the app is in the intended mode.
3. Use semantic actions for UI work whenever `semantic-runtime.js` supports the behavior.
4. Add or extend a semantic assertion when the behavior needs runtime state proof.
5. Add one screenshot or snapshot after the assertion, not before it.
6. Run the single new flow first, then only the closest suite if regression coverage is needed.

## Artifact locations

```text
tests/platform/artifacts/<run-name>/flow-summary.json
tests/platform/artifacts/<run-name>/flow-start-screenshot.png
tests/platform/artifacts/<run-name>/*screenshot*.png
```

## Common failure reading

If an assertion fails, inspect `flow-summary.json` first. It includes semantic state such as:

```text
studifyMode
studifyModeToggleVisible
studifyOfflineShellVisible
studifySeededTrackRowCount
studifyDownloadInterceptCount
premiumDownloadPopupVisible
playlistRowCount
isPlaying
currentTrack
```

If the runner says Spotify started but the flow never attaches, check the remote-debug port before debugging the assertion:

```powershell
netstat -ano | findstr :9223
```

If no listener exists, the platform flow did not execute. That is a lab startup/CDP binding issue, not proof that the tested feature failed.

Current platform readiness rule:
`Start-TestSession.ps1` must not report session success until `http://127.0.0.1:<port>/json/list` returns a page target with `webSocketDebuggerUrl`. A Spotify PID alone is not a valid ready signal.

If a Studify source helper exists but the matching runtime global is missing in a platform probe, check `scripts/Start-SpotXLab-OneClick.ps1` first. The helper may be absent from the Studify module injection list even though the source file and unit tests exist.

For manual online Studify-helper launches, `Start-SpotXLab-OneClick.ps1 -Online -StudifyHelper` sets `resetPlaylistCaptureCache` in the embedded runtime config. `playlistScrollCapture.js` uses that launch token to clear only `studify.playlistDownloadCache.v1` once per generated config so stale playlist headers/tracks do not bleed into a fresh manual capture.
