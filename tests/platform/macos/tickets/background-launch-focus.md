# Background Spotify launch for automated macOS tests

## Symptom

Automated onboarding brought Spotify to the foreground, interrupting the app
the user was actively using.

## Diagnosis

The old automated path called `open -na`, causing the initial foreground jump.
CDP `Input.dispatchMouseEvent`, keyboard input, hit-testing, navigation, drag,
and `Page.captureScreenshot` do not require activation and continue to work
while the visible Spotify window remains behind the current app.

The current runner is attach-only. It does not call `Page.bringToFront`, launch
Spotify, use DOM `click()`, or invoke AppleScript activation. The launcher's
only AppleScript use is a quit request before a rebuild, never foregrounding.

## Implemented path

- Automated onboarding explicitly passes `--background-launch`; the launcher
  uses `open -g -na`.
- The launcher's default remains `open -na` for intentional manual acceptance.
- Live flow/suite runners only attach to the existing exact CDP target.
- Hiding, minimizing, `open -j`, `Page.bringToFront`, and activation are
  forbidden because they either steal focus or weaken renderer/screenshot
  evidence.

## Verification

- `bash -n` passes for both launch scripts.
- Focused launcher and onboarding Node contracts pass 18/18.
- Inspect-only live onboarding passes 59/59 focused contracts, attaches through
  CDP, and reaches `ONBOARDING_READY` without relaunching Spotify.
- Source contracts prove automated `open -g -na`, intentional manual
  `open -na`, attach-only runners, and no activation/foregrounding call.
- A fresh automated launch still needs a human focus observation to prove the
  current app never lost focus; CDP cannot itself attest to macOS focus.

## Status

Implemented and contract verified. Fresh-launch human focus observation remains
unverified; this does not block attach-only live flow capability.
