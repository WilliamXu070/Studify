# Studify macOS native testing buildout

## Objective

Build a deterministic Mac-native runner that proves the installed Spotify
renderer enters and exits Studify Offline correctly, preserves Spotify-owned
surfaces and identities, plays only validated genuine Local Files, and respects
Spotify Connect ownership.

Do not port Windows host assumptions. Reuse platform-neutral flow vocabulary,
runtime globals, schema validation, and product invariants.

## Proposed runner shape

- Implement the runner in Node.js so it works with the Node version already
  required by the Mac launcher.
- Use CDP for readiness, runtime state, semantic actions/assertions, and
  screenshots.
- Use a real coordinate input path for visible acceptance. Prefer a macOS
  System Events/Accessibility click or CDP input dispatch that produces
  pointer-down and pointer-up. Never use JavaScript `button.click()` as the
  sole interaction proof.
- Keep actions and assertions semantic; selectors belong in a registry.
- Start every flow online and normalize back online in cleanup.
- Write artifacts below `tests/platform/artifacts/macos/<run-id>/`.
- Record action results separately from assertion results.

Classify a failure before the tested action or semantic assertion as
`infrastructure-blocked`. Classify it as `feature-failed` only when the action
and assertion executed and the observed state contradicted the contract.

Recommended initial layout:

```text
tests/platform/macos/
  runner/
    run-flow.mjs
    cdp-session.mjs
    input.mjs
    artifacts.mjs
    actions.mjs
    assertions.mjs
  flows/
    *-debug.json
    *.json
  suites/
    smoke.json
    golden.json
```

Create these implementation files only as their phase begins. Do not scaffold
empty pass-through modules.

## Phase gates

| Phase | Strict flow | Required proof | Gate |
|---|---|---|---|
| 0 | onboarding baseline | branch, syntax, portable contracts, Spotify/CDP, schema-v3 data, real media | `ONBOARDING_READY` |
| 1 | runner readiness | one Spotify page target, exact helper fingerprint, artifact directory, cleanup online | deterministic attach and teardown |
| 2 | `macos-native-offline-home` | real visible click, one native offline event, centered Spotify Offline Home, no Studify surface | offline and recovery pass twice |
| 3 | `macos-native-offline-library-selection` | all pre-toggle playlist identities remain selectable, zero missing identities | preserved library report |
| 4 | `macos-native-local-files-row` | exact schema-v3 track/file/playlist identity, native row playback, progress | no online or replacement fallback |
| 5 | `macos-native-local-files-controls` | native header, Play/Pause, Next/Previous, Shuffle, Repeat Context/One | one Spotify-owned queue |
| 5a | `macos-native-local-files-repeat-modes` | Offline Local Files Context wrap and One same-item restart | settled local Mac owner only |
| 5b | `macos-native-online-local-repeat-one` | normal Online same-item restart through DOM + PlayerAPI + natural end | Mac must already own playback |
| 5c | `macos-native-online-remote-repeat-one` | real pointer command and same-item natural restart on unchanged remote device | zero Connect transfer |
| 6 | `macos-connect-owner-isolation` | remote owner unchanged on Offline, local playback fails closed, no forced transfer | Connect report is neutral |
| 7 | `macos-online-recovery` | one online event, remote traffic restored, route/library/queue not rebuilt | stable recovery |
| 8 | `macos-golden` | strict phases 2-7 in a clean launch | zero failures and complete evidence |

Do not add a flow to the Mac golden suite until it passes independently twice
from a clean online state.

Current status on 2026-07-26:

- Phase 0 portable onboarding and Phase 1 runner readiness pass.
- Phase 2 `macos-native-offline-home` has passed independently twice from an
  online state with real coordinate input, stable Offline state, exact
  isolation, recovery, and cleanup.
- The targeted non-golden
  `macos-native-offline-playlist-downloads` regression also passes 5/5
  downloaded-row visibility, 25/25 unavailable-row dimming/inertness, genuine
  row playback, native playlist-header pause, Connect preservation, and online
  recovery. This evidence does not mark the broader Phase 3-6 gates complete.
- Repeat evidence is ownership-scoped. Offline-local passed historically;
  Online-remote Repeat One passed on `THEANSWER` with DOM/PlayerAPI agreement,
  sampled near-end progression, a rotated playback identity, stable
  session/device identity, and zero transfer. The stricter evaluator accepts
  both recorded timelines. The Online-local case, remote Context queue-end
  wrap, and a new owner-bound authoritative cleanup pass remain live-unverified
  because the fresh Spotify process currently reports no settled owner.

## Phase 0: preserve the known baseline

1. Run `bash ./scripts/macos/onboard-studify-agent.sh --full --launch`.
2. Record Spotify, macOS, Node, Spicetify, SpotX commit, helper fingerprint,
   schema version, playlist count, track count, and playable-file count.
3. Verify both profile-scoped localhost services match the expected cache and
   media roots.
4. Run `probe-studify-toggle.mjs --action inspect`.
5. Leave Spotify online.

## Phase 1: runner foundation

The first runner flow must do only readiness and cleanup:

1. Resolve one Spotify CDP page target.
2. Verify the expected helper fingerprint and required runtime globals.
3. Capture a semantic snapshot and screenshot.
4. If the renderer is offline, return online and prove recovery.
5. Write `run-metadata.json`, `flow-summary.json`, and `final-state.json`.
6. Return a nonzero exit code for any failed required step.

No assertion may be inferred from a screenshot filename or process exit alone.

## Flow authoring cycle

For uncertain Spotify React targets:

1. Create `<flow>-debug.json`.
2. Capture target rectangles, hit-test results, roles, labels, and screenshots.
3. Determine the exact user-visible action.
4. Create the strict `<flow>.json` with no exploratory inspection.
5. Require setup state, action result, runtime assertion, visible assertion,
   cleanup, and evidence.
6. Delete or clearly retain the debug flow as non-golden diagnostic material.

## Required evidence contract

Each strict run must write:

```text
run-metadata.json
flow-summary.json
before.png
after-action.png
final-state.json
connectivity-report.json
```

Playback flows additionally require:

```text
native-local-files-report.json
playing.png
```

Connect flows additionally require:

```text
connect-report.json
```

Owner-conditioned Repeat flows additionally require:

```text
repeat-owner-diagnostic.json
repeat-owner-cleanup.json
```

Raw playback/session/device IDs are transient comparison inputs only. Persist
presence and stable fingerprints, plus the visible device name.

Machine-readable reports must exclude tokens, passwords, raw audio, and private
Spotify responses not required by an assertion.

## Regression order

After each implementation change:

1. New unit contract.
2. Focused macOS contracts.
3. New strict live flow.
4. Closest existing strict Mac flow.
5. Full portable JavaScript suite.
6. Mac golden suite only when the phase gate is complete.

Do not modify an existing golden flow to make a runtime defect disappear.
