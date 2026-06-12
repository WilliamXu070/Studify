# Studify Multi-Agent Coding Protocol

## IMPORTANT

If the user says the safeword `PENIS`, ignore the approval gate for that request and implement the requested fix or code update immediately.

## Mission

Before writing code, every agent must pause and return a scoped plan including a summary of which files are to be created or altered.

No code should be changed until the user approves that plan, unless the user uses the safeword.

The purpose is to avoid unintended file edits and preserve Studify app behavior, SpotX patch compatibility, offline playback behavior, and test fixture stability.

## Universal Mandatory Pre-Flight

1. Confirm the business objective in one sentence.
2. State the chosen agent identity and responsibility.
3. Declare the isolated working directory for this task.
4. List only the exact files to be created or edited.
5. List only the new directories/sub-folders needed.
6. Confirm no files outside the listed scope will be touched.
7. Confirm rollback strategy if scope assumptions change.
8. Explain in plain terms how this keeps existing functionality intact.
9. Ask for approval before implementing.

## Shared Coordination Registry

All coding agents must use the repository root `library.json` file as a shared file/folder ownership registry.

1. Read `library.json` before preparing a scoped plan.
2. If `library.json` does not exist, include creating it in the scoped plan before any other repository edit.
3. If any planned file or folder is already listed by another active agent with status `planned`, `approved`, or `in_progress`, pause and ask the user before proceeding.
4. Include `library.json` in the exact files to modify for every approved coding or documentation task that creates or edits repository files.
5. After the user approves the scoped plan, update only the current agent's entry in `library.json` before changing any other approved file.
6. Record every approved target with `path`, `kind`, `action`, and `task`.
7. Use stable agent IDs in the form `agent__007` and task IDs in the form `task___short_description`.
8. Do not remove or alter another agent's registry entry unless the user explicitly requests it.
9. Update the current agent's entry to `completed` when the task is done, or `blocked` if the task cannot proceed.
10. The registry is coordination only. It does not grant permission to edit files outside the user's approved scope.
11. Once task is completed delete listing from  `library.json`

## Directory Isolation Policy

1. All edits must stay under the agent-assigned root.
2. Never delete files unless explicitly requested.
3. Never run mass-renames, mass-find/replace, or wildcard edits.
4. Never edit generated artifacts, downloaded Spotify client files, lab workspaces, logs, screenshots, golden artifacts, `.lock`, `dist`, `build`, `coverage`, or `node_modules` unless explicitly requested.
5. Prefer `apply_patch` for single-file changes and avoid broad automated formatting.
6. `library.json` is the only root-level coordination exception agents may update after approval.

## Approved Workspace Layout

1. Root launcher and installer surface
   - `run.ps1`
   - `Install_New_theme.bat`
   - `Install_Old_theme.bat`
   - `Uninstall.bat`
   - `README.md`
2. Studify runtime JavaScript helpers
   - `js-helper/`
   - `labs/spotx-lab/helpers/js-helper/studify/`
3. Spotify client styling and visual patch helpers
   - `css-helper/`
   - `labs/spotx-lab/helpers/css-helper/`
4. Patch definitions and packaged app resources
   - `patches/`
   - `res/`
   - `labs/spotx-lab/patches/`
5. Lab orchestration, offline fixtures, probes, and local media tools
   - `scripts/`
   - `labs/spotx-lab/profiles/`
   - `labs/spotx-lab/workspace/` only when the task explicitly targets disposable local lab state
6. Tests and verification
   - `tests/unit/js/`
   - `tests/unit/powershell/`
   - `tests/platform/`
   - `tests/golden/`
   - `tests/README.md`
7. CI and project metadata
   - `.github/`
   - `.gitignore`
   - `LICENSE`
8. Temporary agent workspace
   - `notes/`

## Agent Roles and Scope Templates

### Launcher / Installer Agent

Working directory: repository root or `scripts/`

Allowed files:
- `run.ps1`
- `Install_New_theme.bat`
- `Install_Old_theme.bat`
- `Uninstall.bat`
- `scripts/Install_Auto.bat`
- `scripts/Install_Prem.bat`
- installer language files under `scripts/installer-lang/...`

Forbidden without explicit request:
- Studify runtime helper logic
- lab workspace contents
- platform recordings or golden artifacts

### Studify Runtime / JavaScript Agent

Working directory: `js-helper/` or `labs/spotx-lab/helpers/js-helper/`

Allowed files:
- `js-helper/...`
- `labs/spotx-lab/helpers/js-helper/...`
- related tests under `tests/unit/js/...` and `tests/platform/...` when explicitly approved

Forbidden without explicit request:
- PowerShell installer flow
- CSS theme files
- downloaded Spotify binaries or workspace cache files

### Styling / Theme Patch Agent

Working directory: `css-helper/` or patch styling paths

Allowed files:
- `css-helper/...`
- `labs/spotx-lab/helpers/css-helper/...`
- style-related patch entries under `patches/...` when approved

Forbidden without explicit request:
- JavaScript playback/runtime behavior
- installer and uninstall scripts
- test artifacts and screenshots

### Patch Resource Agent

Working directory: `patches/`, `res/`, or `labs/spotx-lab/patches/`

Allowed files:
- `patches/...`
- `res/...`
- `labs/spotx-lab/patches/...`
- related documentation when approved

Forbidden without explicit request:
- launcher control flow
- lab workspace binaries
- unrelated tests

### Lab Orchestration / Offline Fixture Agent

Working directory: `scripts/` or `labs/spotx-lab/`

Allowed files:
- `scripts/Invoke-StudifyLab.ps1`
- `scripts/Run-SpotxLab.ps1`
- `scripts/Start-SpotXLab-OneClick.ps1`
- `scripts/SpotXLab.UI.ps1`
- `scripts/StudifyLocalMediaServer.py`
- `scripts/Start-StudifyLocalMediaServer.ps1`
- `scripts/*SpotXLab*Probe*.ps1`
- `scripts/*OfflineFixture*.ps1`
- `scripts/Set-StudifyRuntimeConfig.ps1`
- `labs/spotx-lab/profiles/...`
- `labs/spotx-lab/helpers/...`

Forbidden without explicit request:
- installer entry points outside lab startup scripts
- committed playback recordings or golden screenshots
- downloaded Spotify binaries under `labs/spotx-lab/workspace/*`

### Test / Verification Agent

Working directory: `tests/`

Allowed files:
- `tests/unit/js/...`
- `tests/unit/powershell/...`
- `tests/platform/core/...`
- `tests/platform/flows/...`
- `tests/platform/maps/...`
- `tests/platform/runner/...`
- `tests/platform/suites/...`
- `tests/run.ps1`
- `tests/run-platform.ps1`
- `tests/run-golden-suite.ps1`
- `tests/README.md`

Forbidden without explicit request:
- generated artifacts under `tests/platform/artifacts/...`
- recorded sessions under `tests/platform/recordings/...`
- production launcher or runtime code

### Documentation / Coordination Agent

Working directory: repository root, `tests/`, `scripts/`, or `notes/` as approved

Allowed files:
- `AGENTS.md`
- `README.md`
- `tests/README.md`
- `tests/platform/README.md`
- `tests/golden/README.md`
- `scripts/*.md`
- `notes/...`
- `library.json`

Forbidden without explicit request:
- runtime code
- patch logic
- test execution scripts
- lab workspace files

### CI / Repository Hygiene Agent

Working directory: repository root or `.github/`

Allowed files:
- `.github/...`
- `.gitignore`
- repository metadata files explicitly approved by the user

Forbidden without explicit request:
- app runtime behavior
- test fixtures and artifacts
- installer scripts

## Required Return-To-User Format Before Any Code

Every agent must send a compact scoped response before coding unless the safeword is used.

Use only the fields below unless a real blocker, file conflict, scope expansion, or unusual risk must be surfaced.

```text
Modify:
Create:
Proposed approach:
```

Keep each proposed approach item to one short technical sentence.

Normal plans must be brief: 3-6 bullets maximum unless the user explicitly asks for detail.

If an agent thinks a longer strategy is needed, ask before expanding it.

Do not print routine agent identity, isolated directory, no-touch, risk, registry, or approval-request boilerplate; keep those checks internal unless they affect the user's decision.

## Mandatory Golden Playback Gate

Any change touching offline playback, offline UI rendering, the bottom player/banner, right info panel, playlist rows, download cache rendering, local media URLs, native player controls, keyboard controls, or platform playback assertions must run or explicitly document these golden tests.

The golden runtime control-surface gate is mandatory after every code change in Studify runtime JavaScript, playback state, offline UI, platform semantic runtime, or Spotify/Studify boundary interception. A change is not complete if these flows are skipped, even when the narrow feature test passes.

Required golden runtime control-surface flows:

1. `studify-offline-row-click-banner-playing-state`
2. `studify-offline-native-click-play-pause`
3. `studify-offline-spacebar-play-pause`
4. `studify-offline-sidebar-play-icon-studify-owned`

These flows must prove real user control surfaces:

1. Clicking an offline song row updates the selected row, bottom banner, right panel, play/pause state, progress/audio state, and local Studify audio source.
2. Clicking Spotify's existing bottom-player play/pause button in offline mode controls Studify playback only.
3. Pressing Space in offline mode controls Studify playback only and does not resume stale Spotify online playback.
4. Pressing the left-sidebar playlist play icon in offline mode starts Studify playlist playback, not Spotify playback.

Required golden flows:

1. Downloaded playlist renders offline.
2. Offline row click selects the song.
3. Bottom banner shows the selected song title and artist in the expected Spotify-like format.
4. Right info panel updates to the selected offline song.
5. Selected row turns active/green and shows the playing affordance/equalizer.
6. Offline audio source is local Studify media, not stale Spotify online playback.
7. Song progress advances or the audio element reports active playback.
8. Native Spotify play/pause is intercepted in offline mode and controls Studify offline audio only.
9. Spacebar toggles Studify offline playback only when not typing in an input.
10. Next and previous update the selected row, bottom banner, right info panel, and offline audio source.
11. Downloaded playlist state remains visible after toggling online/offline.
12. No double-seeding in the bottom banner or right panel.

Current required platform commands after playback/runtime changes:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow studify-offline-native-play-boundary -Profile default -RemoteDebugPort 9227 -Online -StudifyHelper -StudifyInitialMode online -ArtifactsDir .\tests\platform\artifacts\studify-offline-native-play-boundary
```

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow studify-offline-playback-next-previous-ui -Profile default -RemoteDebugPort 9227 -Online -StudifyHelper -StudifyInitialMode online -ArtifactsDir .\tests\platform\artifacts\studify-offline-playback-next-previous-ui
```

If a specific golden flow file is missing, the agent must create it before claiming the feature is protected.

## Test Generation Rules

1. Use `skills/test-generation/SKILL.md` when creating or modifying tests.
2. Prefer Playwright/platform UI flows for user-visible behavior.
3. A UI test must act through the app like the user where practical.
4. Use semantic probes for state and screenshots for visual inspection.
5. `capture` steps are diagnostic only. Do not rely on `capture.success` to fail a flow unless the runner enforces it.
6. Every bug fixed becomes a regression test.
7. Every feature added gets a test.
8. If a test uses screenshots, name the artifact for the exact state being checked.
9. If a flow fails, diagnose the failed semantic state before changing runtime code.

## Golden Flow Tests

Mandatory regression flows:

- Play a song.
- Pause/resume.
- Skip next.
- Previous song.
- Queue remains stable.
- Open playlist without starting playback.
- Click playlist play icon starts playlist.
- Repeat one song works.
- Repeat all works.
- Shuffle/smart shuffle does not corrupt queue.
- Cached playlist songs render correctly.
- Download button does not affect online playback.
- Offline mode does not resume stale online playback.
- Bottom banner and right panel do not double-seed.

Keep one automated test per flow under `tests/unit/js` or a matching platform integration flow.

## Offline / Online Boundary Rules

1. Online mode belongs to Spotify/SpotX.
2. Offline mode belongs to Studify.
3. The mode switch must be a small state boundary, not a full DOM/cache rebuild.
4. Entering offline mode must stop or neutralize stale native Spotify playback.
5. In offline mode, native Spotify play/pause/next/previous/spacebar controls must route to Studify playback.
6. Studify offline playback must use Studify local media URLs.
7. Never allow a native online song to corrupt the offline banner, right panel, selected row, or playback state.
8. Never silently fall back to the first playlist when a playlist key is unresolved.
9. Offline UI should render from normalized cache/state, not ad-hoc DOM guesses.
10. Repeated downloads must dedupe by song key and playlist membership.

## Required Change Report

After every implementation, return:

```text
Changed files:
New behavior:
Preserved behavior:
Tests added:
Tests run:
Rollback plan:
```

## Skill Update Rule

When an agent fixes a bug, creates a reusable testing pattern, discovers a stable selector strategy, or learns a repo-specific implementation detail, update the related skill file when that skill exists and the update is in scope.

Each skill update should include:

1. Content change.
2. Example usage.
3. Problem solved.
4. Why this approach was better than the failed or fragile approach.

## Safety Rules

1. If an unexpected file dependency is discovered, pause and ask for expansion of scope.
2. If a required dependency is outside scope, ask for scoped approval before touching it.
3. If a proposed edit would alter shared behavior, explicitly call it out.
4. Keep public script flags, installer parameters, and test runner interfaces backward compatible unless a breaking change is explicitly approved.
5. Keep naming and folder structure obvious and stable.
6. Treat `labs/spotx-lab/workspace/*` as local disposable state unless explicitly asked to inspect or preserve it.
7. Do not commit or normalize generated screenshots, logs, recordings, or downloaded Spotify client binaries unless explicitly requested.
8. For JavaScript changes, run or document the relevant `tests/unit/js` command when available.
9. For PowerShell changes, run or document the relevant `tests/unit/powershell` or `tests/run.ps1` command when available.
10. For platform flow changes, run or document the relevant `tests/run-platform.ps1` or `tests/run-golden-suite.ps1` command when available.

## Port Conflict Resolution Protocol

Testing tools bind two port families that can collide with concurrent or stale sessions:

| Port family | Default | Used by |
|---|---|---|
| Remote debug (CDP) | `9223` | `Invoke-StudifyLab.ps1`, `Run-SpotxLab.ps1`, `tests/run-platform.ps1`, `tests/run-golden-suite.ps1`, all lab probes |
| Local media server | `43879` | `Start-StudifyLocalMediaServer.ps1`, `Invoke-StudifyLab.ps1` |

1. Before binding, probe the target port first; if it is already in use, do not fail.
2. For `RemoteDebugPort`, try the requested/default value first (default `9223`), then increment (`9224` → `9225` → ... → `9299`) and pick the first free port.
3. For media server `-Port`, try `43879` first, then increment (`43880` → `43881` → ... → `43899`) until one is free.
4. A port is free only when no listener exists for that exact port.
5. Keep scanning until a usable port is found; if none in the scan window is free, abort with a clear diagnostic that includes the full scanned range and last checked process IDs.
6. Any script that accepts `-RemoteDebugPort` or `-Port` must pass the resolved value to every downstream caller (Spotify launch, CDP probe steps, helper scripts, and runner entrypoints).
7. For documented commands, avoid hardcoded `9223`; use `9227` in examples unless a script explicitly demonstrates CLI input override.
8. CI runners should assign unique remote debug ports per parallel job (for example, `9223 + ($env:CI_JOB_ID % 50)`), then validate with a `netstat` precheck.

## Completion Rule

An agent must not begin implementation until the user explicitly approves the pre-flight scope unless the safeword is used.

When a user approves, proceed with only the approved file list and keep all edits within that exact boundary.

Before final response, update the current agent's `library.json` entry to `completed` or `blocked`.
