# Repeat Once exact endpoint

Status: resolved for Repeat One in the Mac runner; true-edge Online and Offline
Repeat One behavior is verified green. Repeat Off exact-end behavior is tracked
separately in `online-exact-end-seek-stall.md`.

## Symptom

With Spotify's bottom Now Playing Repeat control visibly green with `1`, dragging
the progress thumb fully to the right should restart the same track. The user
reports that Online playback stops or advances and Offline Local Files advances
to the next track.

Exact acceptance sequence:

1. Start one Spotify-owned playback item.
2. Set the native bottom Repeat control to Repeat One (`aria-checked=mixed`,
   `Disable repeat`, authoritative `PlayerAPI.repeat=2` when exposed).
3. Dispatch a real coordinate pointer drag and release at 100% of the visible
   progress track.
4. Require the same item URI near zero, continued playback, unchanged owner and
   queue/context, and no Studify `play` request or Connect transfer.
5. Capture before/after screenshots and machine-readable pointer, Repeat,
   player, queue, owner, and session evidence.

## Diagnosis

The current Mac runner cannot execute step 3. `realDrag()` clamps every requested
horizontal fraction to `[0.02, 0.98]`. A flow requesting `targetRatio: 1.0`
recorded its release at 98% of the progress element and passed the existing
near-end natural-completion contract. That pass does not cover the user's
workflow.

The active Studify Local Files implementation creates a genuine Spotify
page-backed Local Files queue and observes native player events. It does not call
Next from progress input. The separate replacement-audio coordinator containing
`seekTo()` and `cycleRepeat()` is absent from the active helper manifest.

Two more runner defects hid the correct result:

- The generic drag action treated same-item Repeat One restart near zero as a
  failed seek because it only accepted a high committed seek or a changed URI.
- The owner-conditioned "natural end" assertion required a sampled near-end
  frame. Spotify can rotate the playback identity and restart atomically after
  an exact endpoint release, so no such frame is guaranteed.

The repeat-owner diagnostic also treated
`item.metadata.repeating_track.count="1"` as repeat state and could override the
real `PlayerAPI.repeat` enum. Metadata is now excluded from authoritative repeat
selection.

No Repeat One playback product patch was justified. The exact trace proves
Spotify's native transport works for that repeat state:

- Repeat Context advances/wraps the queue. This is Spotify's repeat-context
  behavior; it is not same-song repeat.
- Repeat One (`1`) restarts the same URI near zero in both Online and Offline.
- The playback identity rotates, owner/session settlement completes, queue and
  context remain intact, and no Studify play request or Connect transfer occurs.

## Plan

Implemented:

1. Explicit opt-in exact-edge drag; the safe 98% inset remains the default.
2. Requested/applied fractions, right edge, release coordinate, and endpoint
   error are recorded in machine-readable artifacts.
3. Separate endpoint-specific assertions for Online owners and Offline native
   Local Files; natural-completion contracts remain unchanged.
4. Dedicated Online and Offline exact-endpoint flows plus a local-owner suite.
5. Focused contracts distinguish 98% inset, exact release, same-item restart,
   and misleading repeat metadata.

## Verification

Pre-fix false-positive artifact:

`tests/platform/artifacts/macos/2026-07-27T00-56-28-725Z-macos-native-local-files-repeat-exact-endpoint/`

The flow requested `targetRatio: 1.0`, but the `606 px` progress rectangle
released at `x=1416.88` instead of its `x=1429` right edge.

Pre-fix true-edge reproduction:

`tests/platform/artifacts/macos/2026-07-27T01-04-28-639Z-macos-native-local-files-repeat-exact-endpoint/`

The pointer released at `x=1429`, Spotify restarted the same URI near zero, but
the old action returned `feature-failed`.

Verified Offline:

`tests/platform/artifacts/macos/2026-07-27T01-16-28-609Z-macos-native-local-files-repeat-exact-endpoint/`

Verified Online:

`tests/platform/artifacts/macos/2026-07-27T01-13-06-400Z-macos-native-online-local-repeat-one-exact-endpoint/`

Both flows recorded an exact `1.0` applied endpoint with `0 px` error, the same
URI restarted near zero, a rotated playback identity, continued playback,
unchanged local owner/device, and zero transfer. Their screenshots show the
green Repeat One `1` and the progress bar back at `0:00`.

## Status

Resolved for Repeat One. No Repeat One product playback code was changed because
the evidenced behavior is correct; the false failures and false repeat-state
reading were in the Mac test toolkit. This ticket does not claim Repeat Off
exact-end completion coverage.
