# macOS toggle emits multiple connectivity transitions

## Symptom

One real CDP coordinate click on the visible Mac mode toggle ended Offline only
after an Offline/Online/Offline sequence. In
`2026-07-26T19-29-56-214Z-macos-native-offline-home`, the transition sequence
rose from 2 to 5, Offline events from 1 to 3, and Online events from 1 to 2.

## Diagnosis

The bridge changes mode on Mac `pointerdown` and suppresses the following
`click`. The original timestamp lived inside one listener closure, so duplicate
`pointerdown` delivery could toggle the store more than once. Bridge `1.3.1`
replaced that with a transaction, but closed it only on `click`; CDP can omit
that click after the prevented pointer sequence, leaving the next gesture
latched. The unit fake previously covered neither event shape.

## Plan

- Store the Mac gesture gate on the shared button rather than one closure.
- Complete the active gesture on `pointerup`, retain a separate one-shot click
  suppressor, and let the next `pointerdown` expire stale suppression.
- Suppress every duplicate `pointerdown` plus its synthesized `click`.
- Preserve the existing Windows event path.
- Regress the full pointerdown/mousedown/mouseup/click sequence with duplicate
  listener delivery.

## Verification

- Focused bridge contract.
- macOS runtime builder and mode-store contracts.
- Live strict Offline Home flow after the rebuilt helper is installed.

## Status

Implemented in bridge `1.3.2` and verified by the later strict Offline Home,
regression, and golden runs. Those runs no longer show the original
Offline/Online/Offline sequence from one pointer gesture.

## Post-golden transition audit

The validated `macos-golden` run at
`2026-07-26T21-46-38-571Z-macos-golden` passed 6/6 and exited zero. Its final
Online cleanup was captured at `2026-07-26T21:47:24.111Z` with matching native
event counts (`48` Offline and `48` Online), simulated Offline inactive,
physical Online true, and transition sequence `96`.

A later read-only probe found two transitions after the suite had already
exited:

| Sequence | Timestamp | State | Correlation |
| --- | --- | --- | --- |
| 96 | `2026-07-26T21:47:24.118Z` | Online | final golden cleanup |
| 97 | `2026-07-26T21:49:15.514Z` | Offline | 111.396 seconds after cleanup, while portable unit contracts were running |
| 98 | `2026-07-26T21:50:13.501Z` | Online | 57.987 seconds after sequence 97 |

The golden runner had exited before sequences 97 and 98, and no golden action
or cleanup timer remained active. The built Mac helper does not install
`networkMonitor.js`; static inspection found no delayed mode writer that
matches this timing. Historical runtime state did not retain caller provenance,
so the source of sequences 97 and 98 cannot be attributed.

### Bounded provenance reproduction

At `2026-07-26T22:00:01.488Z`, nonpersistent wrappers were installed around
the mode store, bridge, and Offline signal writer APIs. Event listeners also
recorded native and Studify connectivity events with state snapshots and call
stacks.

One real background CDP pointer gesture changed Online sequence `98` to Offline
sequence `99` at `2026-07-26T22:00:01.621Z`. Offline then remained stable for
the complete 72.002-second observation:

- all provenance wrappers remained intact;
- the trace entry count did not change during the observation;
- no `setFromConfig`, `setNetworkOnline`, bridge writer, native Online/Offline
  event, runtime-change event, or reinjection occurred;
- only the expected pointer handler -> mode store -> Offline signal writer
  chain was recorded.

The cleanup real pointer gesture restored Online sequence `100` at
`2026-07-26T22:01:13.763Z`. The final snapshot confirmed the mode store,
session storage, configured mode, runtime mode, document mode, navigator, and
Offline signal were all Online; physical Online was true and the lock reason
was empty. The wrappers and listeners were then removed.

Evidence:
`tests/platform/artifacts/macos/2026-07-26T22-00-01Z-mode-writer-provenance/mode-writer-trace.json`.

Classification: **unverified external/post-suite transition**. The delayed
rebound did not reproduce, so no speculative runtime or runner fix was made.
