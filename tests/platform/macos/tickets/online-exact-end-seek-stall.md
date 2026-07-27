# Online exact-end seek stall

Status: correctness resolved for the reproduced Online Repeat Off path;
exact-end transition latency diagnosed

## Symptom

While Spotify is Online and playing, dragging the native bottom progress control
to its absolute right edge can leave the current item at `duration / duration`
with the Pause control still visible. No natural completion, Next, or native
Repeat transition follows. Offline genuine Local Files does complete normally.

Exact acceptance sequence:

1. Start Online playback without transferring the current Connect owner.
2. Record the current item, context, playback/session identity, owner, Repeat
   state, duration, and playing state.
3. Release a real pointer drag at 100% of the visible Spotify progress control.
4. Require the native transport to leave the stuck `duration / duration` state
   through its normal completion behavior.
5. Require unchanged Connect ownership and Repeat state, no Studify queue
   rebuild, and no effect on Offline playback.

## Diagnosis

The active Mac helper does not intercept the Spotify bottom progress control.
Its Mac progress observer is Offline-only and only settles Local Files ownership
identity after Spotify has already completed or restarted an item.

The inactive replacement-audio controller had an explicit near-end `seekTo()`
normalization, but it is absent from the active helper manifest and must remain
inactive. Restoring that replacement player would violate Spotify-owned
transport and Connect ownership.

The defect is therefore an Online native seek/end boundary: Spotify's installed
progress component computes `fraction * duration` and calls its context player's
`seekTo()` directly. At `fraction=1`, that commits the exact duration without
producing a naturally elapsed end event.

A first central-wrapper implementation proved that the progress component's
context player is not the same object exposed as `Spicetify.Player.origin` in
this build. The exact live drag remained stuck and the wrapper counter stayed
zero:

`tests/platform/artifacts/macos/2026-07-27T01-59-26-889Z-macos-native-online-repeat-off-exact-endpoint/`

The bounded fallback leaves the native pointer event untouched. Only if the
same playing item and playback/session identity remain observed at the endpoint
after the real release does it issue one native seek slightly before duration.
The remaining fraction then elapses through Spotify's own transport, so its
current Off, Repeat Context, or Repeat One policy remains authoritative.

## Plan

1. Add a Mac-only runtime endpoint observer through the existing Mac runtime
   builder.
2. Observe Online real pointer drags without preventing or replacing native
   input.
3. Detect only an absolute-right-edge release and confirm the exact same
   playing identity remains stuck at the endpoint.
4. Issue at most one bounded native seek to just before the end; never call
   Next, mutate Repeat, rebuild a queue, or transfer Connect ownership.
5. Add focused contracts for successful correction, native-transition no-op,
   identity-rotation no-op, non-edge no-op, Offline/non-Mac no-op, and
   unchanged builder/Windows paths.

## Verification

Focused contracts:

```text
node --test \
  tests/unit/js/studify-macos-online-endpoint.test.js \
  tests/unit/js/studify-macos-runtime-builder.test.js

18 passed, 0 failed
```

Full portable JavaScript suite:

```text
node --test tests/unit/js/*.test.js

470 total, 467 passed, 3 platform skips, 0 failed
```

The rebuilt helper reached `ONBOARDING_READY` with fingerprint:

`c1cf8d6c6f0a2946832329684285545467a2b281935a7d43ce610ce84f722c4a`

Known-red central-wrapper evidence:

`tests/platform/artifacts/macos/2026-07-27T01-59-26-889Z-macos-native-online-repeat-off-exact-endpoint/`

Passing exact live pointer evidence:

`tests/platform/artifacts/macos/2026-07-27T02-02-43-780Z-macos-native-online-repeat-off-exact-endpoint/`

The passing run recorded:

- real CDP pointer drag with requested/applied endpoint `1.0`;
- `0 px` release error at the visible right edge;
- exactly one `1000 ms` native seek inset;
- `Come and Get Your Love` advancing to `Moon River` near `0:00`;
- playback continuing with Repeat Off unchanged;
- zero Connect transfer request/success delta;
- before/after screenshots and redacted machine-readable state.

### Transition latency follow-up

A live real-pointer comparison on 2026-07-27 isolated the perceived chaining
delay:

- ordinary native Next changed item identity in `58 ms`;
- a real drag to the exact progress endpoint changed item identity in
  `1640 ms`;
- the endpoint helper inspected the stuck state at `100 ms`, then issued its
  configured `1000 ms` inset seek;
- Spotify published the next item roughly `540 ms` after that remaining second
  elapsed;
- the native Local Files adapter recorded zero observer callbacks, zero
  scheduled renders, and zero player-presentation retries during the Online
  comparison;
- the transition sample recorded no Long Task entry.

This is therefore not evidence of general renderer overload. The dominant delay
is intentionally introduced by the endpoint fallback's `100 ms` detection
checkpoint plus its up-to-`1000 ms` natural-end inset. Removing the helper would
remove that bounded delay only by restoring the original indefinite exact-end
stall demonstrated by the known-red artifact; it would not resolve chaining.

Any latency optimization must preserve Spotify-native Repeat behavior and
Connect ownership. The narrow follow-up is to reduce the detection/inset delay
and rerun the exact real-pointer Off, Context, and One cases rather than remove
unrelated Offline/download scripts.

### Pristine Spotify A/B

The preserved Spotify 1.2.94.583 application backup was launched from
`/private/tmp` on a separate CDP port. Runtime inspection confirmed
`Spicetify=false` and no Studify globals or scripts.

With Repeat Off and the same real-pointer path:

- exact `100%` remained on `Africa` at `4:55 / 4:55`, visibly playing, for the
  full `5024 ms` observation;
- `99.5%` advanced from `Africa` to `La Vie en rose` in `1906 ms`;
- the stock and SpotX-patched `1361.js` files contain the same
  `seekTo(fraction * duration)` behavior; SpotX changed presentation classes,
  not the seek calculation.

This proves the exact-duration stall exists without the new Mac runtime,
Spicetify, network wrappers, Local Files adapter, Connect adapter, or test
runner. The user may have observed a prior Spotify build, a non-exact drag, or
a Repeat/owner state whose native completion rotated before the boundary
stalled. The current Mac code did not introduce the underlying `100%` defect.

## Status

Correctness is resolved for the reported Online, playing, Repeat Off, non-final
queue item. The exact-end fallback currently adds about `1.6 s` in the live
sample and remains a performance optimization opportunity.
The current live Connect adapter exposed no active device identity, so the exact
remote-owner variant remains unverified live. The runtime path never calls a
transfer API and its contracts prove Repeat, Next, Play, Offline, and non-Mac
paths remain untouched.
