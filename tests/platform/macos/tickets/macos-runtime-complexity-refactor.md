# macOS runtime complexity refactor

Status: diagnosed and planned; runtime extraction not started

## Evidence boundary

The current worktree adds about 2,669 production lines to
`nativeLocalFilesPlayback.js` and `nativeConnectOwnership.js`, plus the
450-line Mac endpoint helper. This is legitimate complexity risk, but it did
not create the Online exact-100% stall:

- pristine Spotify 1.2.94.583, with no Spicetify or Studify, remained stuck for
  more than five seconds after the exact drag;
- the pristine 99.5% control advanced normally;
- current normal Next changed item identity in 58 ms;
- current exact-end fallback changed identity in 1640 ms;
- the Local Files adapter recorded zero observer/render/retry activity during
  the Online comparison.

The exact-end helper explains the bounded delay, not the original stall.
Deleting it restores the indefinite stock defect.

## Target

```text
native Spotify progress input
  -> one Mac boundary correction
  -> native context player
  -> native Repeat, queue, end transition, and Connect owner

Online
  -> mode/toggle/download entrypoints only

Offline
  -> lazy Local Files index, ownership validation, row presentation,
     transport listeners, and bounded recovery
```

Keep the endpoint correction Mac-only and version-guarded. Prefer correcting
the exact native seek argument before it reaches the context player over
reimplementing Repeat or calling Next. Do not mutate Repeat, rebuild queues,
transfer Connect ownership, replace Spotify playback, or change Windows.

## Incremental pathway

1. Characterize first:
   - pristine 100% known-red and 99.5% known-green;
   - current normal Next latency;
   - Online Off, Context, and One exact-end behavior;
   - fresh Online and Offline-to-Online recovery;
   - local and remote owner cases without transfer.
2. Replace the delayed endpoint watchdog:
   - one version/fingerprint-guarded Mac boundary correction;
   - clamp only an exact-duration user seek to a small proven inset;
   - fail closed if the Spotify source signature changes;
   - remove the watchdog only after two clean live passes per state.
3. Make Offline runtime lifecycle-bound:
   - install player listeners and row/origin observers on verified Offline
     entry;
   - remove them on Online cleanup;
   - defer Local Files enumeration until preparation or Offline entry;
   - expose one lifecycle state and one teardown path.
4. Extract coherent production domains:
   - Local Files catalog/mapping;
   - native transport and queue intent;
   - presentation/origin;
   - Connect ownership/session validation;
   - test-only virtual diagnostics.
   Keep facades stable and avoid many tiny files.
5. Gate deletion:
   - focused characterization/contracts green;
   - exact live flows pass twice from clean Online;
   - Offline skip remains within its frozen latency profile;
   - full portable suite has zero failures;
   - Windows and existing golden identities remain unchanged.

## Separation from runner refactor

`test-runner-complexity-refactor.md` covers test orchestration only. It should
still extract probes, pure contracts, polling, verdicts, and lifecycle
composition, but those files are external Node processes and cannot cause
Spotify playback lag. Do not combine runner cleanup with production runtime
changes in one patch or one validation claim.
