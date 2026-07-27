# Repeat behavior must be conditioned on the active playback owner

Status: owner-specific diagnostic and strict cases implemented. Online-remote
Repeat One passed twice on `THEANSWER`; Online-local correctly blocked because
the Mac was not the active owner. Natural-end and cleanup evidence have been
hardened. Remote Repeat Context queue-end wrap, live Online-local natural end,
and a new authoritative owner-bound cleanup pass remain unverified.

## Symptom

The user reports that Repeat does not behave correctly while Spotify is
Online and the Now Playing device is `THEANSWER`. Accessibility inspection
shows `LOVE TRIP` by `間宮貴子`, Repeat Context visibly selected
(`Value 1`, description `Enable repeat one`), and `Playing on THEANSWER`.
The control changes visually, but natural-end behavior on the active device
has not been captured.

Expected behavior: a Repeat command must affect the queue owned by the active
device. A test may not silently transfer playback to the Mac, and visual
`aria-checked` state alone is not proof. The actual owner must remain stable
through a natural media completion and exhibit the requested Repeat behavior,
or the run must report `feature-failed`/`unsupported` with zero transfer.

## Diagnosis

This is an ownership-conditioned coverage gap, not a contradiction of the
existing green Offline Repeat evidence.

`macos-native-local-files-repeat-modes` explicitly:

1. requires `settleMacConnectOwnerOnline(requiredOwner=local)`;
2. enters Studify Offline;
3. starts a genuine Mac Local Files queue;
4. requires `activeOwner=local`, `settledOwner=local`, and exact local
   playback/session identity for both Repeat state and natural-end verdicts.

It therefore proves only Offline + local Mac ownership. It does not exercise
normal Online playback or a remote Spotify Connect owner. The current user
reproduction is Online + remote owner `THEANSWER`, so the prior pass cannot be
used as evidence for it.

Confirmed facts:

- Existing Repeat state and natural-end evaluators reject any non-local owner.
- Existing natural-end assertions require the local owner token to match the
  PlayerAPI playback/session identity.
- The live accessibility state is Online, remote-owned, and visually at Repeat
  Context.
- No existing strict flow observes natural completion on a real remote owner.

The completed diagnostic established:

- DOM Context (`aria-checked=true`, `Enable repeat one`) matched
  `PlayerAPI.repeat=1`.
- `PlayerAPI.repeat=2` matched native Repeat One; capability fields under
  `restrictions.canToggleRepeat*` are permissions and are excluded from state
  normalization.
- ConnectAPI reported `activeOwner=remote`, `settledOwner=remote`, and active
  device `THEANSWER`.
- The remote Repeat One strict flow changed Context → One through one real CDP
  pointer click, then restarted the same track from `153226 ms` to `354 ms`
  after a real progress drag.
- Owner and device fingerprints remained unchanged, transfer request/success
  deltas were both zero, and cleanup restored Context.
- The hardened pure verdict requires a sampled near-end point followed by the
  same-item wrap, a rotated playback fingerprint, stable session/device
  fingerprints, authoritative Repeat state, and zero transfer. Both prior
  `THEANSWER` observations pass it with no mismatches.
- Cleanup is now two required steps: visible pointer restoration followed by
  baseline-derived DOM, PlayerAPI, owner, device, and transfer verification in
  `repeat-owner-cleanup.json`. Missing authoritative proof propagates nonzero.

Remaining coverage:

- Repeat Context has authoritative remote state but no remote queue-end wrap
  witness.
- The Online-local flow has not executed past its precondition because
  `THEANSWER`, not the Mac, was active.

## Plan

### 1. Read-only current-state diagnostic — complete

Add a CDP diagnostic that performs no click, key, seek, transfer, mode change,
or PlayerAPI mutation. Record:

- DOM Repeat state: parsed state, label, `aria-checked`, count;
- PlayerAPI Repeat state, including the source field/path when exposed;
- Studify Connect `activeOwner`, `settledOwner`, active device name, locality,
  availability, and online state;
- active device, playback, and session identity presence plus stable
  fingerprints;
- player URI/title/artist, context URI, playing state, progress, and duration;
- samples around a naturally occurring item transition when observation is
  requested, including owner/device/identity stability.

Artifact redaction remains mandatory. Raw playback/session/device IDs may be
used transiently for equality checks but artifacts store only presence and
stable fingerprints; device name remains visible.

### 2. Strict owner-specific cases — implemented

Keep `macos-native-local-files-repeat-modes` unchanged as the historical and
continuing **Offline + local owner** case.

Add **Online + local owner**:

- fail closed unless Online and local ownership are already settled;
- use Spotify-owned Online playback and real Repeat/progress pointer input;
- require authoritative Repeat state plus natural-end Context and One
  behavior on the unchanged local owner;
- never enter Studify Offline.

Add **Online + remote owner**:

- fail closed unless one remote owner is already settled;
- snapshot the exact active device and transport identities;
- use only Spotify's visible Repeat/progress controls;
- require zero transfer requests/successes and unchanged remote device;
- require natural-end behavior on that owner, not only an ARIA change;
- pass only if the requested Repeat behavior is observed on the same remote
  owner; otherwise return `feature-failed` or `unverified` when the remote
  transport lacks enough authoritative state.

Do not automate ownership transfer to manufacture either precondition.

### 3. Focused contracts and live evidence

- Characterize all three flow manifests and prove the remote case contains no
  transfer or Offline action.
- Unit-test Repeat-state field discovery, identity fingerprinting, redaction,
  owner-stability verdicts, and natural-end verdicts.
- Run the read-only diagnostic against the user's current `THEANSWER` session.
- Run Online-local only when the Mac is already the owner.
- Run remote-owner only while `THEANSWER` remains the owner.
- Preserve current Offline-local passes as scoped historical evidence.

Evidence:

- Read-only current snapshot:
  `tests/platform/artifacts/macos/2026-07-26T23-18-06-017Z-repeat-owner-current-state/`
- Read-only 45-second observation:
  `tests/platform/artifacts/macos/2026-07-26T23-19-11-005Z-repeat-owner-current-state/`
- Online-remote strict Repeat One pass:
  `tests/platform/artifacts/macos/2026-07-26T23-27-54-561Z-macos-native-online-remote-repeat-one/`
- Second independent Online-remote strict pass:
  `tests/platform/artifacts/macos/2026-07-26T23-31-57-465Z-macos-native-online-remote-repeat-one/`
- Online-local precondition block:
  `tests/platform/artifacts/macos/2026-07-26T23-28-56-944Z-macos-native-online-local-repeat-one/`
- Focused Mac/product contracts: 318 total, 316 passed, two intentional
  Windows-only skips, zero failed.
- Full portable onboarding: 453 total, 450 passed, three intentional platform
  skips, zero failed, `ONBOARDING_READY`.
- Fresh-process read-only snapshots with no settled Connect owner:
  `tests/platform/artifacts/macos/2026-07-27T00-12-51-702Z-repeat-owner-current-state/`
  and
  `tests/platform/artifacts/macos/2026-07-27T00-14-38-134Z-repeat-owner-current-state/`
- Hardened strict owner precondition block with zero Repeat/seek input and a
  machine-readable cleanup report:
  `tests/platform/artifacts/macos/2026-07-27T00-14-05-907Z-macos-repeat-online-remote/`

The first strict attempt at
`2026-07-26T23-26-52-416Z-macos-native-online-remote-repeat-one` was
`infrastructure-blocked` before CDP attachment because the requested launcher
profile did not exist. It made no Spotify input.

## Acceptance

- Reports explicitly identify `online-local`, `offline-local`, or
  `online-remote`; no generic Repeat pass spans owners.
- Natural-end evidence includes before/after owner, active device, context,
  item, progress, playback/session fingerprints, and transfer deltas.
- Remote playback remains on the same device with zero transfer.
- `aria-checked` without natural-end evidence can never pass a strict Repeat
  case.
- Existing schema-v3 Local Files, Spotify-owned surfaces, golden flow, Windows
  behavior, artifact schemas/statuses, and background launch remain unchanged.
