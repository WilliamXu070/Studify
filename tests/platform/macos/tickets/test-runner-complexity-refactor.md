# macOS runner complexity refactor

Status: stabilization snapshot green; extraction not started. All 13 strict
flows passed twice from clean Online at one helper fingerprint. Freeze
feature-flow expansion when extraction starts. This pathway changes runner
structure only; it may not alter product behavior, flow identities, evidence,
Windows behavior, or the Mac golden manifest.

Before extraction, the separately authorized
`repeat-owner-conditioned-coverage.md` extension added two owner-conditioned
flows, four action identities, four assertion identities, and one coherent
diagnostic module. The original 13-flow/48-action/58-assertion snapshot remains
the frozen golden checkpoint; the extraction compatibility set is now
15 flows, 52 actions, and 62 assertions after adding the required authoritative
cleanup assertion.

## 1. Frozen checkpoint and public contracts

Snapshot captured 2026-07-26 on `codex/macos-spotx-bash-testing`,
commit `dfbc2e7f5d6daa73afa5a7be38f6bc8c89d5877e`, dirty worktree,
helper fingerprint
`a19efdf74d2e0d16b3517816ae8c7f0e84fb0ea1ad1a7178d2601b6b899b0fd8`.
Before extraction, add exact-set characterization for the registries below
and freeze flow IDs, ordered steps, artifacts, redaction, statuses, exits, and
lifecycle materialization. Any public identity change needs a separate ticket.

Two independent regression suites passed 13/13 flows with exit `0`, exact
fingerprint readiness, Online-first setup, verified Offline gates, and Online
cleanup:

- `tests/platform/artifacts/macos/2026-07-26T21-33-16-882Z-macos-regressions/`
- `tests/platform/artifacts/macos/2026-07-26T21-41-13-390Z-macos-regressions/`

| Flow | Frozen live outcome |
|---|---|
| `macos-runner-readiness` | Passed in both suites |
| `macos-native-offline-home` | Passed in both suites |
| `macos-native-offline-library-selection` | Passed in both suites |
| `macos-native-offline-playlist-downloads` | Passed in both suites |
| `macos-native-local-files-row` | Passed in both suites; same-item native progress proof is renderer-baseline scoped |
| `macos-native-local-files-controls` | Passed in both suites |
| `macos-native-local-files-post-next-row-selection` | Passed in both suites: one settled Next checkpoint plus 8/8 zero-delay real-pointer Next-to-row races each |
| `macos-native-local-files-skip-latency` | Passed twice standalone at `21-19-38-364Z` and `21-20-19-261Z`, then in both suites |
| `macos-native-local-files-repeat-modes` | Passed twice standalone at `21-21-12-040Z` and `21-21-38-933Z`, then in both suites |
| `macos-native-local-files-playing-presentation` | Passed in both suites with native equalizer/hover evidence and no replacement surface |
| `macos-native-local-files-origin-context` | Passed in both suites with exact source playlist context |
| `macos-connect-owner-isolation` | Passed in both suites with zero unauthorized transfer |
| `macos-online-recovery` | Passed in both suites with traffic and state restored |

Repeat's final green behavior is frozen: exact progress-wrap witness, real
progress drag, stable queue fingerprint, Context wrap, One same-URI restart,
ownership rebind, and Online cleanup. Post-Next must retain its settled
checkpoint and immediate race trace; an intermediate Next item need not become
visibly stable before the intentional target supersedes it. Skip must retain
separate player/row timing and bounded event/long-task evidence.

Original public action registry snapshot: 48 identities.

```text
activatePreparedNativeLocalRowWithRealPointer
captureBaseline
captureConnectState
captureConnectivityReport
captureNativeLibraryCatalog
captureNativeLibrarySelectionReport
captureNativeLibrarySelectionState
captureNativeLocalFilesDiagnostics
captureNativeLocalFilesReport
captureOnlineNativePlayingPresentationReference
captureOnlineRecoveryReport
capturePlaybackBaseline
capturePlaylistPresentationDiagnostics
captureSnapshot
captureSpotifyHomeViewport
exercisePreservedLibraryEntriesWithRealPointer
markConnectivityRoute
markNativeLocalFilesPlaybackBaseline
markNativeLocalInteractionBaseline
markNativeLocalInteractionTraceBaseline
markNativeLocalProgressBaseline
markSpotifyNativeNaturalEndBaseline
nextThenActivatePreparedNativeLocalRowWithRealPointer
openHome
openPlaylist
openProfilePlaylistWithRealPointer
prepareMacNativeLocalPlaybackPlan
realAdvanceSpotifyNativeQueueToEnd
realClick
realClickSpotifyNativeBottomControl
realClickSpotifyNativePlaylistHeaderControl
realClickSpotifyNativeRepeatControl
realClickUntilRoute
realDoubleClick
realDoubleClickOnlineReferenceTrack
realDoubleClickPreparedNativeLocalTrack
realDragSpotifyNativeProgress
realEnsureSpotifyNativeNowPlayingViewOpen
realHoverPreparedNativeLocalTrack
realPressSpotifyKey
realScrollSpotifyMainViewToTop
runNativeLocalSkipLatencyWithRealPointer
screenshot
setStudifyModeWithRealPointer
setVirtualConnectScenario
settleMacConnectOwnerOnline
startRunnerAuthorizedVirtualConnectSession
stopRunnerAuthorizedVirtualConnectSession
```

Pre-extraction action extension:

```text
captureRepeatOwnerDiagnostic
markRepeatOwnerNaturalEndBaseline
realDragSpotifyOwnerProgress
restoreRepeatOwnerRepeatState
```

Original public assertion registry snapshot: 58 identities.

```text
connectOwnershipUnchanged
downloadedPlaylistPresentationDriftDiagnosed
downloadedPlaylistPresentationRestored
downloadedPlaylistRowsClassified
macosDownloadedPlaylistRowsVisible
macosNativeBottomQueueAdvanced
macosNativeBottomQueueReturned
macosNativeControlTransitionResponsive
macosNativePlayingPresentationHoverExact
macosNativePlaylistOriginContextExact
macosNativePostNextRowSelectionReliable
macosNativeQueueAtPreparedEnd
macosNativeRepeatContextEnabled
macosNativeRepeatContextNaturallyWrapped
macosNativeRepeatDisabled
macosNativeRepeatOneEnabled
macosNativeRepeatOneNaturallyRestarted
macosNativeShuffleDisabled
macosNativeShuffleEnabled
macosNativeShuffleQueueRemainsDownloaded
macosNativeSkipEventBurstBounded
macosNativeSkipLatencyProfileSatisfied
macosOfflineNativePlayingPresentationMatchesReference
macosOnlineNativePlayingPresentationReferenceReady
macosOnlineRecoveryStatePreserved
macosOnlineTrafficRestored
macosPreparedNativeLocalExactPaused
macosPreparedNativeLocalExactPlayback
macosPreparedNativeLocalExactResumed
macosPreparedNativeLocalHeaderPlaybackPaused
macosPreparedNativeLocalHeaderPlaybackResumed
nativeSpotifyConnectivityOffline
nativeSpotifyConnectivityOnline
nativeSpotifyPlaylistConnectivityOffline
noStudifyOwnedOfflineSurface
offlineStateRemainsStable
onlineRecoveryNeutral
playbackConnectOwnershipPreserved
runnerReady
spotifyHomeCenterMounted
spotifyNativeOfflineHomeCleared
spotifyNativeOfflineHomeViewport
spotifyOnlineReady
spotifyPlaylistRowsLoaded
spotifyPlaylistTitleMatches
studifyConnectRemoteOwnerPlaybackBlocked
studifyConnectRemoteOwnerPreservedOffline
studifyConnectSingleOnlineOwner
studifyNativeLibraryEntriesRestored
studifyNativeLibraryPreserved
studifyNativeLibrarySelectionPreserved
studifyNativeLocalExactPlayback
studifyNativeLocalFilesReady
studifyNativeLocalHeaderPlaybackPaused
studifyNativeLocalProgressAdvanced
studifyNativeLocalRouteStable
studifyNativeOfflineDownloadedRowsVisible
studifyOfflineToggleDidNotMutatePlayback
```

Pre-extraction assertion extension:

```text
spotifyOwnerRepeatNaturalEnd
spotifyOwnerRepeatStateReached
spotifyRepeatOwnerRestored
spotifyRepeatOwnerPrecondition
```

The extension preserves the original Offline-local Repeat flow. Its
Online-remote Repeat One case passed on `THEANSWER` with a same-item natural
restart and zero transfer. Online-local is implemented but precondition-blocked
until the Mac is already the owner; remote Context queue-end wrap remains
unverified. Refactoring may not merge these owner scopes into one verdict.

Artifact and verdict contracts to freeze:

- Flow IDs, ordered named steps, and metadata remain unchanged. Every strict
  run requires schema-1 `run-metadata.json`, `flow-summary.json`, and
  `final-state.json`, plus `before.png`, `after-action.png`, and
  `connectivity-report.json`.
- Playback flows additionally require `native-local-files-report.json` and
  `playing.png`; Connect flows additionally require `connect-report.json`.
  Existing `performance-report.json`, `presentation-report.json`,
  `recovery-report.json`, flow-defined screenshots, and diagnostic JSON names
  remain unchanged.
- `flow-summary.steps` keeps every action, assertion, cleanup, and lifecycle
  step with its name, order, kind, required flag, status, timestamps, duration,
  evidence, and result. Composed lifecycle steps may not disappear.
- `suite-summary.json` remains schema 1 and keeps each child's flow ID,
  normalized/reported status, process exit, timestamps, artifact directory,
  and summary path. Golden evidence keeps exact fingerprint, distinct run IDs
  and directories, two passes per required flow, valid PNG/report artifacts,
  clean Online setup/cleanup, strict-evidence completeness, and suite/flow exit
  proof.
- Status/exit mapping remains: `passed=0`, `feature-failed=1`,
  `infrastructure-blocked=2`, `unverified=3`, `not-run=4`. Required-step
  precedence remains feature failure, infrastructure blocker, unverified,
  not-run, then passed. Suite normalization keeps invalid/missing summaries or
  exit mismatches infrastructure-blocked and maps a reported `not-run` flow to
  unverified.
- Assertion contradiction remains `feature-failed`; an unavailable prerequisite,
  thrown runner/CDP error, or missing required evidence remains
  `infrastructure-blocked`. Required failures stop main execution but cleanup
  still runs.
- Artifact redaction still removes credentials, tokens, secrets, bearer values,
  and playback/session/device IDs. No raw audio or private Spotify response is
  added.

## 2. Target module map

```text
flow manifest
  -> actions.mjs / assertions.mjs (stable, thin registries)
  -> probes/runtime.mjs (all CDP runtime reads)
  -> contracts/* (small pure checks composed by domain)
  -> core/poll.mjs + core/verdict.mjs
  -> unchanged step records, reports, screenshots, statuses, and exits
```

| Target | Responsibility |
|---|---|
| `runner/core/verdict.mjs` | Pure `check`, `all`, mismatch formatting, and common observed-field construction; one verdict shape only |
| `runner/core/poll.mjs` | One timeout/interval/stability API; sampling is outside pure evaluators |
| `runner/probes/runtime.mjs` | All `session.evaluate` runtime-bundle reads and normalization |
| `runner/contracts/playback.mjs` | Exact schema-v3 row playback, progress, post-Next, and skip contracts |
| `runner/contracts/controls.mjs` | Header/bottom pause/resume, queue navigation, shuffle, and transition contracts |
| `runner/contracts/repeat.mjs` | Owner-conditioned Repeat state and natural-end Context/One contracts; absorb `repeat-state.mjs` and the pure parts of `repeat-owner-diagnostic.mjs` if that deletes indirection |
| `runner/contracts/presentation.mjs` | Online reference, Offline parity, hover, playlist-origin, and presentation diagnostics |
| `runner/contracts/connect.mjs` | Neutral ownership, remote-owner isolation, and playback ownership contracts |
| `runner/contracts/recovery.mjs` | Complete library/catalog preservation and Online traffic/state recovery |
| `runner/lifecycle.mjs` | Online-first setup, verified Offline entry, and Online cleanup composition while returning explicit materialized steps |
| `actions.mjs` / `assertions.mjs` | Registry lookup, payload/context wiring, polling invocation, and no domain verdict logic |

Reuse `tests/platform/core/semantic/{readiness,onlineReadiness,stateProbe,
connectivity,connect,nativeLocalFiles,playback,catalog}.js` only where the
contract is genuinely portable. Mac-only code remains limited to CDP
coordinate pointer/drag/key/hover input, Spotify macOS selectors and
virtualized-row reveal, screenshots, background launch, and native visual
presentation. Portable reuse must not change an export or observable used by
Windows.

## 3. Incremental migration

For every domain: add characterization tests, extract probes and pure
evaluators, run focused contracts, run the exact strict live flow twice from a
clean Online state, then delete replaced logic. Never keep both old and new
pollers/verdict paths, and never bulk-rewrite all assertions.

1. Playback, post-Next, and skip:
   `macos-native-local-files-row`,
   `macos-native-local-files-post-next-row-selection`, and
   `macos-native-local-files-skip-latency`. Characterize same-item progress,
   the settled Next checkpoint, 8 zero-delay Next-to-row races, final exact
   target, stale-completion ordering, and separate player/row latency.
2. Controls: `macos-native-local-files-controls`.
3. Repeat: `macos-native-local-files-repeat-modes`,
   `macos-native-online-local-repeat-one`, and
   `macos-native-online-remote-repeat-one`. Preserve the frozen Offline-local
   natural-end/progress-wrap behavior and the remote `THEANSWER` same-item
   restart. Keep owner preconditions and verdicts separate; a refactor may not
   reinterpret Online-local's current prerequisite block as a product failure
   or use the remote One pass as Context queue-wrap proof.
4. Presentation and origin:
   `macos-native-local-files-playing-presentation` and
   `macos-native-local-files-origin-context`. Preserve native equalizer, hover,
   Spotify-owned Now Playing, exact playlist origin, and zero replacement
   surfaces. Origin remains a separate verdict.
5. Library, Connect, and recovery:
   `macos-native-offline-library-selection`,
   `macos-native-offline-playlist-downloads`,
   `macos-connect-owner-isolation`, and `macos-online-recovery`.

After runtime extraction, centralize repeated Online setup, verified real-input
Offline entry, and Online cleanup in `lifecycle.mjs`. Flow JSON remains
declarative and every composed action/assertion is expanded back into ordered
`flow-summary.steps`; flow IDs, step names, screenshots, and evidence remain
reviewable.

## 4. Non-negotiable gates

- No Windows source/behavior change, existing Windows golden change, Mac flow
  ID change, or mutation of the validated Mac golden evidence during
  extraction.
- Preserve genuine Mac Local Files, schema-v3 identities, Spotify-owned
  UI/player/queue surfaces, Offline isolation, Connect ownership, real CDP
  pointer input, and background `open -g -na` automated launch. Never hide,
  minimize, activate, use DOM `click()`, generate audio, or add replacement
  playback/presentation.
- Pure contract evaluators accept snapshots and return verdict data. They may
  not call `session.evaluate`, sleep, poll, capture screenshots, mutate
  context, or read files.
- Exactly one poll/stability implementation, one verdict/mismatch formatter,
  one runtime-probe layer, and one Offline prerequisite/lifecycle path.
- Aim for each facade at or below about 300 lines, each evaluator at 80-100
  lines, and each domain file at 500-700 lines. Prefer fewer coherent modules
  over many tiny pass-through files.
- Target a safe 25-30% reduction in duplicated Mac-runner code, but reject a
  LOC win that duplicates portable semantics, obscures evidence, or weakens a
  live gate.

## 5. Verification and finish record

Current line-count baseline:

| Module | Frozen snapshot | Owner extension | After extraction |
|---|---:|---:|---:|
| `actions.mjs` | 4,497 | 4,731 | pending |
| `assertions.mjs` | 3,397 | 3,559 | pending |
| `artifacts.mjs` | 446 | 469 | pending |
| `cdp-session.mjs` | 203 | 203 | pending |
| `golden-evidence.mjs` | 584 | 584 | pending |
| `input.mjs` | 690 | 690 | pending |
| `presentation-diagnostics.mjs` | 570 | 570 | pending |
| `repeat-owner-diagnostic.mjs` | 0 | 790 | pending |
| `repeat-state.mjs` | 27 | 27 | pending |
| `run-flow.mjs` | 588 | 593 | pending |
| `run-suite.mjs` | 409 | 409 | pending |
| `semantic-runtime.mjs` | 297 | 297 | pending |
| New `core/`, `probes/`, `contracts/`, `lifecycle.mjs` | 0 | 0 | pending |
| Total Mac runner | 11,708 | 12,922 | pending |

Frozen verification:

- Two regression suites: 13/13 flows passed twice, exit `0`.
- Evidence-gated golden:
  `tests/platform/artifacts/macos/2026-07-26T21-46-38-571Z-macos-golden/`;
  6/6 flows, 12 validated evidence passes, zero errors, exit `0`,
  `passed-validated-golden-evidence`.
- Focused Mac/product contracts: 293 total, 291 passed, two Windows-only
  skips, zero failures.
- Full onboarding portable suite: `ONBOARDING_READY`; 428 total, 425 passed,
  three platform skips, zero failures.

Current pre-extraction verification after the owner-conditioned Repeat
extension:

- Focused Mac/product contracts: 318 total, 316 passed, two Windows-only
  skips, zero failures.
- Full onboarding portable suite: `ONBOARDING_READY`; 453 total, 450 passed,
  three platform skips, zero failures.

Finish only when:

- registry, artifact, redaction, status, exit, and lifecycle characterization
  contracts are green;
- every migrated strict flow passes twice independently from clean Online,
  with any newly discovered red behavior remaining honestly red until fixed
  outside the refactor;
- screenshots and machine-readable reports prove the same Spotify-owned
  surfaces and exact identities;
- the focused Mac contracts and full portable JavaScript suite have zero
  failures;
- the validated golden evidence and its 6/6 gated run remain unchanged;
- this table records final line counts, percentage change, deleted duplicate
  helpers, the final module map, portable semantic modules reused, and any
  behavior still unverified.

Do not commit or push this pathway without explicit user instruction.
