# macOS Phase 3-8 implementation

Status: implemented and evidence-gated. Runner extraction has not started.

## Frozen outcome

- All 13 strict flows passed twice from clean Online in
  `2026-07-26T21-33-16-882Z-macos-regressions` and
  `2026-07-26T21-41-13-390Z-macos-regressions`.
- Post-Next passed one settled checkpoint plus 8/8 zero-delay real-pointer
  races per suite. Skip latency passed twice standalone and twice in-suite.
  Repeat passed twice standalone and twice in-suite.
- Evidence-gated golden passed 6/6 at
  `2026-07-26T21-46-38-571Z-macos-golden` using 12 independent evidence
  passes with zero errors.
- Focused Mac/product contracts: 293 total, 291 passed, two Windows-only
  skips, zero failed. Full onboarding: 428 total, 425 passed, three platform
  skips, zero failed, `ONBOARDING_READY`.
- The frozen Repeat result is specifically Offline + local owner. A later
  owner-conditioned extension added separate Online-local and Online-remote
  flows. Online-remote Repeat One passed twice on the unchanged `THEANSWER`
  device with real pointer/drag input and zero transfer; Online-local remains
  blocked until the Mac is already the owner. After that extension, focused
  contracts are 318 total, 316 passed, two Windows-only skips, zero failed;
  full onboarding is 453 total, 450 passed, three platform skips, zero failed,
  `ONBOARDING_READY`.
- Natural-end evidence now requires an ordered sampled near-end witness,
  playback-identity rotation, stable session/device, authoritative Repeat
  state, and zero transfer. Required cleanup separately verifies the original
  Repeat state through DOM and PlayerAPI on the unchanged baseline owner.
  The earlier two `THEANSWER` timelines pass the stricter pure verdict. A new
  live owner-bound cleanup pass is blocked because the fresh Spotify process
  currently reports no settled Connect owner.

## Maintenance order

For each behavior change: add a red contract, apply the narrow Mac-only fix,
run the exact strict Offline reproduction, then run focused contracts,
regressions, golden evidence, and full portable onboarding. Preserve Online
setup and cleanup, real coordinate input, exact artifacts/statuses, and leave
Spotify Online.

## Gates

| Gate | Required proof |
|---|---|
| Library | Every pre-Offline playlist URI remains selectable; zero missing |
| Row | Exact schema-v3 source, local path/URI, metadata, artwork, duration, and progress |
| Post-Next | Native Next followed immediately by a real row gesture reaches the selected item once |
| Latency | Pointer-to-player and player-to-row timings, event counts, p50/p95/max, no event storm |
| Presentation | Animated active row and originating playlist visible on Spotify-owned surfaces |
| Controls | Header, Play/Pause, Next/Previous, Shuffle, Repeat Context, and Repeat One stay in one Offline local-owner queue |
| Owner-conditioned Repeat | Online-local and Online-remote are separate strict cases; DOM and PlayerAPI state, sampled near-end crossing, playback-identity rotation, stable session/device, zero transfer, and authoritative cleanup |
| Connect | Remote owner unchanged; local attempt fails closed; zero transfer |
| Recovery | One Online event; traffic restored; route, library, queue, playback, and owner preserved |
| Golden | Clean Phase 2-7 aggregate with complete child artifacts and zero required failures |

## Refactor boundary

The planned simplification path is
`tickets/test-runner-complexity-refactor.md`: characterize frozen public
contracts, migrate playback → controls → repeat → presentation/origin →
library/Connect/recovery, then centralize lifecycle composition. Do not bulk
rewrite assertions or change Windows/golden behavior.

## Result classification

- `passed`: every required product and evidence contract passed.
- `feature-failed`: real input reached the intended product surface but product
  state contradicted the contract.
- `infrastructure-blocked`: CDP, runtime readiness, physical network, pointer
  hit target, media root, or test authorization made the contract impossible
  to execute.
- `unverified`: an explicitly optional observation lacks enough proof.

All required non-passing statuses propagate a nonzero exit code.
