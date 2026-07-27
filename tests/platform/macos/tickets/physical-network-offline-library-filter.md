# Physical network Offline hides prepared playlists

Status: fixed and verified in the Spotify renderer

## Symptom

Starting Online and physically disconnecting the Mac from the internet leaves
Your Library showing only Local Files. The same library remains visible when
Offline is entered through the Studify mode button.

Expected: physical network loss and the visible Studify Offline button preserve
the same pre-existing native library selection. Spotify may show its native
Offline Home surface, but it must not silently leave the Downloaded filter
selected when the user did not select it.

## Diagnosis

The schema-v3 cache is intact: it currently contains five playlist identities,
290 songs, and the expected playlist-to-track memberships. This is not a
catalog, download, or mapping loss.

Spotify selects its native `Downloaded` library filter after receiving an
Offline connectivity event. The Studify button path anticipates that behavior:

1. `modeStore.set("offline")` calls `offlineSignal.setMode("offline")`.
2. `offlineSignal` captures the current native library selection.
3. It blocks remote transports and dispatches the native Offline event.
4. `nativeLibrarySelectionGuard` detects an automatically added `Downloaded`
   filter and clears it while preserving an intentional user selection.

Physical network loss takes a different path:

1. The browser dispatches its native `offline` event directly.
2. `modeStore.handleNativeOffline()` force-sets Offline.
3. It publishes with `skipOfflineSignal: true`.
4. `offlineSignal.active` remains false, so neither
   `captureBeforeOffline()` nor `settleAfterNativeOffline()` runs.
5. Spotify's automatically selected `Downloaded` filter remains active. Only
   Spotify-native downloaded entries, currently Local Files, remain visible.

The regression was created by combining the physical-network shortcut added in
`557950a` with the library-preservation guard added in `dfbc2e7`. Each isolated
unit contract passes, but there is no integration contract requiring physical
network loss to start the same preservation lifecycle.

## Plan

1. Add one lifecycle entry for both simulated and physical Offline transitions.
2. On physical Offline, capture library selection before Spotify's filter
   remount when possible; otherwise treat an unrequested Downloaded selection as
   transition-owned using the last stable Online snapshot.
3. Run the same bounded preservation settlement without activating simulated
   network blocking or emitting a duplicate Offline event.
4. Preserve intentional user-selected Downloaded filters.
5. Add an integration regression covering:
   - Online with multiple playlist identities visible;
   - physical Offline event;
   - `offlineSignal.active === false`;
   - network lock remains active;
   - Downloaded is neutral after settlement;
   - all pre-transition playlist identities remain visible.
6. Verify the exact workflow by physically disconnecting and reconnecting the
   Mac, with before/Offline/after screenshots and machine-readable state.

## Verification

Focused regression and lifecycle contracts:

```text
node --test \
  tests/unit/js/studify-mode-store.test.js \
  tests/unit/js/studify-offline-signal.test.js \
  tests/unit/js/studify-native-library-selection-guard.test.js

24 passed, 0 failed
```

The two new contracts were known-red before implementation:

- physical connectivity did not invoke library capture/settlement;
- a Spotify-selected Downloaded filter was mistaken for a pre-existing user
  selection.

Both pass after the shared lifecycle change.

Runtime/runner contracts:

```text
50 passed, 0 failed
```

Onboarding/rebuild:

```text
71 passed, 0 failed
ONBOARDING_READY
helper fingerprint:
aabf7df90426615f90e6b4974ae38af76322376b1ed5e71ff8878f85ccf85320
```

Full portable JavaScript suite:

```text
472 total, 469 passed, 3 platform skips, 0 failed
```

Live target-local physical-network reproduction:

`tests/platform/artifacts/macos/2026-07-27T03-09-08-615Z-physical-network-offline-library-filter/`

The run used Chromium's target-local network emulation to deliver a native
Offline state to the real Spotify renderer without disconnecting the user's
entire Mac. It recorded:

- `navigator.onLine=false` and physical network state false;
- simulated Studify blocking remained inactive;
- no duplicate Offline event was dispatched;
- the guard settled with source `physical-network`;
- the automatically selected Downloaded filter was cleared once;
- all five pre-transition playlist identities remained visible;
- the screenshot shows Spotify's native `You're offline` viewport with Liked
  Songs, Local Files, My First Radio, Test, Kale, and Peak Humanity visible;
- Online cleanup succeeded through a real CDP coordinate pointer click.

The Mac's system Wi-Fi was not disabled, to avoid interrupting the user's active
network. That manual hardware/network-boundary acceptance remains separate from
the verified renderer-native transition.
