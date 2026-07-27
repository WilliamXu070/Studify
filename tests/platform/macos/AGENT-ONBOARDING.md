# Studify macOS testing agent onboarding

## Assignment

Own native macOS build and testing work on branch
`codex/macos-spotx-bash-testing` in:

```text
/Users/williamxu/Desktop/Projects/Studify-SpotX-MacLab
```

Develop a Mac-native platform runner and strict testing flows that prove the
existing Studify helper works inside the installed Spotify application. Build,
apply, probe, and test directly on the MacBook. Windows and VNC are not build
dependencies; VNC may be used only for human visual observation.

## First command

```bash
bash ./scripts/macos/onboard-studify-agent.sh --full --launch
```

Automated launch uses the launcher's `--background-launch` path. Spotify stays
visible and unminimized behind the current app; CDP real-pointer input and
screenshots remain valid without foreground activation. The runner is
attach-only and never calls `Page.bringToFront`; the launcher's foreground
default is reserved for intentional manual acceptance.

Do not begin implementation unless the command reaches `ONBOARDING_READY`.
Classify a missing CDP listener, missing real media, or missing schema cache as
infrastructure-blocked rather than a feature failure.

## Required reading order

1. `scripts/Start-SpotXLab-Mac.md`
2. `tests/platform/macos/TEST-PLAN.md`
3. `tests/platform/macos/EVIDENCE-TEMPLATE.md`
4. `tests/platform/README.md`
5. `tests/MANUAL-TESTING.md`
6. `skills/test-generation/SKILL.md`
7. `skills/testing-platform/SKILL.md`

The existing platform runner is Windows/PowerShell-specific. Its semantic
contracts are reference behavior, not evidence that the macOS path has run.

## Non-negotiable product contracts

- Start Spotify online and enter Offline only through the visible Studify
  toggle.
- A synthetic `button.click()` is a diagnostic, not final user-input proof.
- Never activate, hide, or minimize Spotify for automation. Attach through CDP
  and keep the visible renderer alive behind the current app.
- Offline must produce one native renderer connectivity transition,
  `navigator.onLine=false`, blocked remote traffic, and reachable localhost
  services.
- Returning online must produce one recovery transition without forcing a
  route, queue, playback, or Spotify Connect transfer.
- Use only canonical schema-v3 library/cache data and validated native Spotify
  track identities.
- Preserve the exact Mac Local Files root and file identity; fail closed when a
  file is missing or Spotify cannot open it.
- Preserve Spotify-owned Home, playlists, rows, queue, player, audio engine,
  artwork, metadata, controls, and Connect ownership.
- Never add generated sample audio, WebAudio fallback, a replacement playback
  surface, or a Studify-owned offline center.
- Do not change Windows launchers, PowerShell runner behavior, existing golden
  flows, or shared schema-v3/Connect contracts to make a Mac test pass.

## Agent working loop

1. Record the exact behavior and the pre-fix failure.
2. Select the next incomplete phase from `TEST-PLAN.md`.
3. Add a debug flow only when the native input or Spotify target is uncertain.
4. Convert the learned path into a strict flow with semantic assertions.
5. Add the narrowest unit contract for pure logic.
6. Run the new test, its closest regression set, and the full portable suite.
7. Run the strict flow against the live Mac Spotify process.
8. Capture evidence using `EVIDENCE-TEMPLATE.md`.
9. Report changed files, commands, pass/fail counts, artifacts, and remaining
   Mac-only uncertainty.

Do not commit, push, merge, rewrite history, or edit existing golden flow files
without William's explicit approval.

## Completion standard

A flow passes only when its action executed, its semantic assertion passed, and
its user-visible state matched. Use these statuses:

- `passed`: action, semantic state, and required visual proof all succeeded.
- `feature-failed`: the assertion ran and contradicted the expected behavior.
- `infrastructure-blocked`: the runner could not reach the tested behavior.
- `unverified`: a required physical/macOS-only observation was unavailable.
- `not-run`: no execution was attempted.

Never convert `infrastructure-blocked`, `unverified`, or `not-run` into a pass.
