# macOS toolkit implementation report

Branch: `codex/macos-spotx-bash-testing`

No commit or push was made.

## Outcome

- Phase 1 readiness through the strict Phase 2-7 Mac flows is implemented.
- All 13 established strict flows passed twice from clean Online; validated
  golden evidence passed 6/6.
- Offline-local Repeat Context and Repeat One passed. Online-remote Repeat One
  passed twice on `THEANSWER` with real CDP pointer/drag input, DOM and
  PlayerAPI agreement, sampled near-end progression, playback-identity
  rotation, stable session/device identity, and zero transfer.
- Natural-end proof now rejects endpoint-only backward seeks. Owner Repeat
  cleanup is a separate required baseline-derived DOM/PlayerAPI/owner/device
  assertion and missing proof propagates nonzero.
- Automated launch uses `open -g -na` and never hides, minimizes, activates, or
  calls `Page.bringToFront`.

## Final tests

| Check | Result |
|---|---|
| Owner evidence contracts | 27/27 passed |
| Focused Mac/product contracts | 318 total; 316 passed; two intentional Windows-only skips; zero failed |
| Full portable onboarding | 453 total; 450 passed; three intentional platform skips; zero failed; `ONBOARDING_READY` |
| Established strict regressions | 13/13 passed twice |
| Evidence-gated golden | 6/6 passed; 12 independent evidence passes; zero validation errors |
| Stricter replay of both real `THEANSWER` timelines | 2/2 passed; zero mismatches |
| Final source/manifest checks | Node syntax, four JSON manifests, redaction, whitespace, registry counts, and artifact inventory passed |

The initial hardened live retry without a CDP listener was
`infrastructure-blocked`. After a background relaunch, the fresh Spotify
process reported no settled Connect owner. The owner-gated retry therefore
stopped `infrastructure-blocked` before every Repeat/seek mutation and wrote
the cleanup diagnostic.

## Artifacts

Every one of the 138 top-level artifact roots and its status is listed in
`tests/platform/macos/ARTIFACT-INVENTORY-2026-07-26.md`; the inventory and disk
sets match exactly.

Key final evidence:

- `tests/platform/artifacts/macos/2026-07-26T21-33-16-882Z-macos-regressions/`
- `tests/platform/artifacts/macos/2026-07-26T21-41-13-390Z-macos-regressions/`
- `tests/platform/artifacts/macos/2026-07-26T21-46-38-571Z-macos-golden/`
- `tests/platform/artifacts/macos/2026-07-26T23-27-54-561Z-macos-native-online-remote-repeat-one/`
- `tests/platform/artifacts/macos/2026-07-26T23-31-57-465Z-macos-native-online-remote-repeat-one/`
- `tests/platform/artifacts/macos/2026-07-27T00-12-51-702Z-repeat-owner-current-state/`
- `tests/platform/artifacts/macos/2026-07-27T00-14-05-907Z-macos-repeat-online-remote/`
- `tests/platform/artifacts/macos/2026-07-27T00-14-38-134Z-repeat-owner-current-state/`

## Remaining unverified

- Online-local Repeat natural end when the Mac is already the settled owner.
- Remote Repeat Context behavior at the queue boundary on the actual remote
  owner.
- A live owner-bound pass of the new authoritative cleanup assertion. The old
  screenshots/final state visibly restore Context, but predate this assertion.
- The unattributed post-suite Online/Offline transition reported earlier; a
  72.002-second provenance trace did not reproduce it.
- Human hardware-mouse acceptance of the toggle and independence across
  completely fresh Spotify launches.
- Native Windows execution. Portable Windows contracts pass or skip explicitly;
  no Windows runtime/golden behavior was changed.

## Changed files

The working tree contains exactly these 80 changed or new files:

```text
M  labs/spotx-lab/helpers/js-helper/studify/bridge.js
M  labs/spotx-lab/helpers/js-helper/studify/nativeConnectOwnership.js
M  labs/spotx-lab/helpers/js-helper/studify/nativeLocalFilesPlayback.js
M  scripts/Start-SpotXLab-Mac.md
M  scripts/Start-SpotXLab-Mac.sh
M  scripts/macos/build-studify-runtime.mjs
?? scripts/macos/onboard-studify-agent.sh
?? scripts/macos/probe-studify-repeat-owner.mjs
?? scripts/macos/probe-studify-toggle.mjs
?? scripts/macos/studify-macos-hit-target.js
?? tests/platform/macos/AGENT-ONBOARDING.md
?? tests/platform/macos/ARTIFACT-INVENTORY-2026-07-26.md
?? tests/platform/macos/EVIDENCE-TEMPLATE.md
?? tests/platform/macos/IMPLEMENTATION-REPORT-2026-07-26.md
?? tests/platform/macos/PHASE-3-8-IMPLEMENTATION.md
?? tests/platform/macos/README.md
?? tests/platform/macos/TEST-PLAN.md
?? tests/platform/macos/flows/macos-connect-owner-isolation.json
?? tests/platform/macos/flows/macos-native-local-files-controls.json
?? tests/platform/macos/flows/macos-native-local-files-origin-context.json
?? tests/platform/macos/flows/macos-native-local-files-playing-presentation.json
?? tests/platform/macos/flows/macos-native-local-files-post-next-row-selection.json
?? tests/platform/macos/flows/macos-native-local-files-repeat-modes.json
?? tests/platform/macos/flows/macos-native-local-files-row.json
?? tests/platform/macos/flows/macos-native-local-files-skip-latency.json
?? tests/platform/macos/flows/macos-native-offline-home.json
?? tests/platform/macos/flows/macos-native-offline-library-selection.json
?? tests/platform/macos/flows/macos-native-offline-playlist-downloads.json
?? tests/platform/macos/flows/macos-native-online-local-repeat-one.json
?? tests/platform/macos/flows/macos-native-online-remote-repeat-one.json
?? tests/platform/macos/flows/macos-online-recovery.json
?? tests/platform/macos/flows/macos-runner-readiness.json
?? tests/platform/macos/runner/actions.mjs
?? tests/platform/macos/runner/artifacts.mjs
?? tests/platform/macos/runner/assertions.mjs
?? tests/platform/macos/runner/cdp-session.mjs
?? tests/platform/macos/runner/golden-evidence.mjs
?? tests/platform/macos/runner/input.mjs
?? tests/platform/macos/runner/presentation-diagnostics.mjs
?? tests/platform/macos/runner/repeat-owner-diagnostic.mjs
?? tests/platform/macos/runner/repeat-state.mjs
?? tests/platform/macos/runner/run-flow.mjs
?? tests/platform/macos/runner/run-suite.mjs
?? tests/platform/macos/runner/semantic-runtime.mjs
?? tests/platform/macos/suites/golden.json
?? tests/platform/macos/suites/regressions.json
?? tests/platform/macos/suites/repeat-online-local.json
?? tests/platform/macos/suites/repeat-online-remote.json
?? tests/platform/macos/suites/smoke.json
?? tests/platform/macos/tickets/background-launch-focus.md
?? tests/platform/macos/tickets/complete-native-library-catalog.md
?? tests/platform/macos/tickets/manual-toggle-drag-region.md
?? tests/platform/macos/tickets/offline-playlist-downloaded-rows-stay-grey.md
?? tests/platform/macos/tickets/offline-toggle-multiple-transitions.md
?? tests/platform/macos/tickets/offline-transport-session-and-presentation.md
?? tests/platform/macos/tickets/online-playing-reference-race.md
?? tests/platform/macos/tickets/repeat-owner-conditioned-coverage.md
?? tests/platform/macos/tickets/test-runner-complexity-refactor.md
M  tests/unit/js/studify-library-adapter.test.js
M  tests/unit/js/studify-macos-launcher-contract.test.js
M  tests/unit/js/studify-macos-runtime-builder.test.js
M  tests/unit/js/studify-mode-bridge.test.js
M  tests/unit/js/studify-native-connect-ownership.test.js
M  tests/unit/js/studify-native-connectivity-injection.test.js
M  tests/unit/js/studify-native-local-files.test.js
?? tests/unit/js/studify-macos-assertion-status-contract.test.js
?? tests/unit/js/studify-macos-golden-evidence-contract.test.js
?? tests/unit/js/studify-macos-liked-songs-library-identity-contract.test.js
?? tests/unit/js/studify-macos-onboarding-contract.test.js
?? tests/unit/js/studify-macos-online-recovery-contract.test.js
?? tests/unit/js/studify-macos-phase-3-4-flow-contract.test.js
?? tests/unit/js/studify-macos-phase-3-7-offline-order-contract.test.js
?? tests/unit/js/studify-macos-phase-3-8-runner-contract.test.js
?? tests/unit/js/studify-macos-phase3-complete-library-contract.test.js
?? tests/unit/js/studify-macos-phase5-flow-contract.test.js
?? tests/unit/js/studify-macos-progress-baseline-contract.test.js
?? tests/unit/js/studify-macos-repeat-owner-diagnostic.test.js
?? tests/unit/js/studify-macos-repeat-owner-flow-contract.test.js
?? tests/unit/js/studify-macos-runner-contract.test.js
?? tests/unit/js/studify-macos-suite-runner-contract.test.js
```
