# Offline transport, repeat, and playlist presentation

Status: fixed and frozen green. Repeat, post-Next, skip latency, presentation,
and playlist origin passed both clean regression suites at the final helper
fingerprint; Repeat and skip also passed twice standalone.

## Exact Offline reproduction

Precondition:

- `studifyMode=offline`
- `navigator.onLine=false`
- Studify offline signal active
- physical network still online
- My First Radio mounted with five genuine schema-v3 Mac Local Files rows

Sequence:

1. Real-double-click `Another Day Of Sun`.
2. Confirm Spotify Local Files playback and one `PlayerAPI.play` request.
3. Real-click Spotify native Next.
4. Immediately real-double-click another downloaded row.

Observed on 2026-07-26:

- Next changed the player item to `Revvin' my CJ7` in about 61 ms.
- `playbackId` changed from
  `c7c0cc242b6c90d56de6a95ea36c62c4` to
  `93041da72381677d7e13002335764591`.
- `sessionId` remained `17D0F1CThqP35fYKni4KBf`.
- Context remained `spotify:internal:local-files`.
- The Connect token retained the old `playbackId`.
- During the next two seconds, one `songchange` and twenty `onprogress`
  events were rejected as `stale-connect-session-token`.
- The second row received a valid, uncovered real pointer double-click, but
  playback did not change for twelve seconds and `playRequestCount` remained
  one.

Evidence:

- `/private/tmp/studify-macos-live-diagnosis/diagnosis-report.json`
- `/private/tmp/studify-macos-live-diagnosis/03-offline-playing-before-next.png`
- `/private/tmp/studify-macos-live-diagnosis/04-offline-after-next.png`
- `/private/tmp/studify-macos-live-diagnosis/05-offline-after-next-row-click.png`

## Diagnosis

The original local Connect token treated `playbackId` and `sessionId` as
immutable. Native Next normally rotates the Mac playback ID inside the same
confirmed local session; it can also publish a full playback/session rotation
before `songchange` settles. The old path rejected the legitimate queue
transition and then rejected the immediate row submission. Playback changed
promptly, but rejected events left presentation stale, which looked like skip
lag.

The Mac-only fix accepts same-session playback-ID rotation only through an
exact owned Local Files `songchange`. For the immediate full-session race, only
the current exact transport intent may adopt the trusted PlayerAPI identity;
playlist, ordered allowlist, queue fingerprint, source/local mapping, local
owner, Offline mode, and Local Files context must all match. Superseded intent,
wrong queue/origin/item, Online, Windows, or remote ownership still fail
closed. Receipt ordering and transport generations prevent an older Next or
row completion from overwriting the newer exact target.

Separate presentation gaps confirmed at the original failure checkpoint:

- The active Offline row had zero animated elements. The helper supplied only
  a green accent and static pseudo pause glyph.
- `PlayerAPI.play` correctly retained
  `spotify:internal:local-files`, but the player event/token path did not
  propagate the logical source-playlist metadata, so Spotify presented Local
  Files instead of the originating playlist.

Repeat button state can cycle Off, Context, and One. Natural-end behavior is
now covered by a strict live trace. In
`2026-07-26T19-26-41-839Z-macos-native-local-files-repeat-modes`, Repeat
Context passed, while Repeat One restarted the same genuine local URI and
rotated the native playback ID without settling the local-owner token. No new
Studify play request, stale-session rejection, or queue rebuild occurred.

Source inspection found that the accepted same-item `songchange` is the only
anchor for delayed Repeat One ownership settlement, and its PlayerAPI reads
ended after 500 ms. The previous artifact did not record the exact PlayerAPI
publication latency, but a red regression proved that an otherwise valid
identity published after that cutoff could never be adopted.

The Mac-only watcher now remains bounded through 2 seconds, retains the exact
confirmed local URI and queue restrictions, and reports its read and
settlement timing through `getState()`. The delayed-publication regression
failed with the old 500 ms schedule and passes with the extended schedule.
Windows behavior and immediate full-session event validation are unchanged.

The rebuilt strict flow
`2026-07-26T19-45-17-620Z-macos-native-local-files-repeat-modes` disproved
timing as the remaining live blocker: Repeat One again restarted the exact
same URI and rotated its playback ID, but `macRepeatOneWatchCount` and
`macRepeatOneWatchReadCount` both remained zero. At that checkpoint the watcher
was reachable only from an accepted same-item `songchange`; native same-item
Repeat One supplied no such event, while Mac `onprogress` had been excluded to
prevent the prior identity-read and row-render storm.

The final Mac-only fix keeps ordinary progress handling synchronous and cheap.
It recognizes only an exact owned local URI moving from near its known end to
near its beginning, then arms the bounded identity watcher. The watcher still
performs every authoritative Connect, context, queue, and URI check before
rebinding; ordinary progress, a changed URI, Online mode, remote ownership, and
Windows cannot arm it.

## Required regression contracts

- Accept a playback-ID rotation only when the confirmed local device,
  `sessionId`, Local Files context, and mapped local queue remain unchanged.
- Accept a full-session rotation only for the current exact Mac Offline
  transport intent and trusted PlayerAPI item; otherwise reject changed
  session, remote owner, unknown local URI, or non-Local-Files context.
- Coalesce or remove Mac `onprogress` ownership/presentation work; one progress
  burst must not create one async identity read and full row scan per event.
- After native Next, a real row gesture must start the exact selected genuine
  local file once with no stale-token failure.
- Next-to-row readiness and presentation latency must be machine measured.
- Offline playing presentation and originating-playlist presentation need
  screenshot plus DOM/computed-state proof without a replacement player.
- Repeat Context and Repeat One require natural-end behavioral proof with a
  stable queue fingerprint and no new Studify queue submission.

## Fix boundary

- Preserve the Windows token and `spotify:internal:local-files` contracts.
- Gate Mac behavior using the runtime platform where behavior differs.
- Preserve schema-v3 identity, genuine Mac Local Files, Spotify player/queue
  ownership, offline isolation, and Connect ownership.
- Do not add generated media, HTML audio, or a replacement playlist/player.

## Repeat One verification status

- Red: the delayed-publication contract failed with the old 500 ms watcher;
  the token retained `mac-repeat-one-playback-before`.
- Green: the focused Repeat One contract passes after the bounded extension.
- Red then green: the exact no-`songchange` progress-wrap contract and the
  lightweight Mac progress-forwarding contract both failed before the fix and
  pass after it.
- Green standalone twice at
  `2026-07-26T21-21-12-040Z-macos-native-local-files-repeat-modes` and
  `2026-07-26T21-21-38-933Z-macos-native-local-files-repeat-modes`, then green
  in both final regression suites. Repeat One retained the exact genuine local
  URI, progress-wrap witness, ownership rebind, queue fingerprint, and zero new
  Studify play requests.

## Playing-presentation verification status

- Green in both final regression suites.
- `playing.png` shows the selected Offline `Revvin' my CJ7` row with Spotify's
  animated green equalizer, genuine artwork/player state, and `My First Radio`
  on Spotify's Now Playing surface.
- `after-action.png` shows real-pointer hover exposing Spotify's native Pause
  affordance; diagnostics retain the equalizer asset and report zero
  Studify-owned replacement surfaces.
- Machine-readable evidence preserves the exact schema-v3 source/local
  identity, five-track queue fingerprint, playlist origin, local Connect owner,
  zero transfers, and Online cleanup.

## Final transport and suite verification

- Post-Next passed both suites with one settled native Next checkpoint and 8/8
  zero-delay real-pointer Next-to-row races per run. Exact target, one active
  row, owner settlement, monotonic input ordering, and bounded dispatch all
  passed without requiring the intermediate item to stabilize visibly.
- Skip latency passed standalone at `21-19-38-364Z` and `21-20-19-261Z`, then
  in both suites with separate player/row timing and bounded event/long-task
  evidence. Playlist origin passed both suites.
- Regression suites `21-33-16-882Z` and `21-41-13-390Z` each passed 13/13
  flows from clean Online with exit `0`.
- Evidence-gated golden
  `2026-07-26T21-46-38-571Z-macos-golden` passed 6/6, validated 12 independent
  evidence passes, reported zero errors, and exited `0`.
- Final focused Mac/product contracts: 291 passed, two Windows-only skips,
  zero failed. Full onboarding: 425 passed, three platform skips, zero failed,
  `ONBOARDING_READY`.
