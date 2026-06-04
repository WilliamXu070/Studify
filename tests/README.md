# tests

This folder is the canonical location for automated and manual protection around the project.

## Layout

`tests/unit/js`
- Core JavaScript unit tests and syntax sanity checks.

`tests/unit/powershell`
- PowerShell test shells for operational scripts and startup/runtime probes.

`tests/golden`
- Regression checks for critical user flows that must never break.
- `requiredFlowIds` in `tests/platform/suites/golden-flows.json`
  maps directly to golden coverage and is verified by integration tests.

`tests/run.ps1`
- One command to execute locally available test stacks.

Run golden flow integration suite:

```powershell
node --test tests/unit/js/golden-flow-regression.test.js
```

## Current golden flows

- Play a song
- Pause/resume
- Skip next
- Queue remains stable
- Open playlist without starting playback
- Play a playlist from playlist play icon
- Repeat one song behavior
- Cached playlist songs render correctly
- Download action does not affect playback

## Branch/process contract

This test tree is part of the AGENTS requirements:
- Every bug fix => add/update test.
- Every feature => add tests.
- At least one regression test for affected golden flows.

## Platform runner

Run the first UI flow:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow home-load-check -OfflineMode
```
