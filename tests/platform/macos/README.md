# Studify macOS platform testing

This directory is the orchestration home for native Mac testing. It keeps Mac
runner development separate from the established Windows/PowerShell platform
runner while sharing the same product invariants and semantic vocabulary.

## Start here

```bash
bash ./scripts/macos/onboard-studify-agent.sh --full --launch
```

This automated launch is focus-safe: onboarding passes
`--background-launch`, so Spotify remains visible and rendering behind the
current app while CDP drives real coordinate input and captures screenshots.
The runner attaches to the existing CDP target and never calls
`Page.bringToFront`; manual launcher use remains foreground by design.

Then read:

- `AGENT-ONBOARDING.md` for ownership, safety, and acceptance rules.
- `TEST-PLAN.md` for phased runner and flow implementation.
- `EVIDENCE-TEMPLATE.md` for every live execution report.

## Implemented today

- A one-command Mac launcher that builds the helper on the Mac, applies pinned
  SpotX-Bash and Spicetify, starts profile-scoped services, and opens online.
- Schema-v3 migration with Mac Local Files path validation.
- CDP runtime readiness verification.
- A live toggle/state probe with `inspect`, `click`, `toggle`, `set-online`,
  and `set-offline` diagnostics.
- A Node-based Mac runner with exact single-target CDP attachment, shared
  semantic action/assertion registries, coordinate pointer input, screenshots,
  machine-readable artifacts, online-first setup, online cleanup, and nonzero
  status propagation.
- Independently passing Phase 1 `macos-runner-readiness` and Phase 2
  `macos-native-offline-home` flows.
- A passing strict `macos-native-offline-playlist-downloads` regression that
  separates schema/native row classification from computed visual opacity,
  proves all downloaded rows are visible, and uses real pointer input to prove
  exact genuine playback plus native pause and neutral Connect ownership.
- Portable macOS launcher, runtime-builder, bridge, offline, playback, and
  Connect contracts.
- All 13 strict flows passing in two independent clean-Online regression
  suites at fingerprint `a19efdf74d2e0d16b3517816ae8c7f0e84fb0ea1ad1a7178d2601b6b899b0fd8`.
- Evidence-gated `macos-golden` passing 6/6 with 12 validated independent
  evidence passes and zero validation errors.
- Owner-conditioned Repeat coverage that keeps the historical Offline-local
  pass separate from Online-local and Online-remote. The `THEANSWER` remote
  Repeat One flow passes twice with real pointer/drag input, PlayerAPI
  confirmation, sampled near-end progression, a new playback identity,
  natural same-item restart, stable session/device identity, and zero transfer.
  Required cleanup now independently proves the baseline DOM and PlayerAPI
  Repeat state on the unchanged owner or returns nonzero.

## Current validation boundary

- Standalone manifests cover library preservation, genuine row playback,
  post-Next selection, skip latency, native controls, Repeat, playing
  presentation, playlist origin, Connect isolation, and Online recovery.
- Clean regression suites passed at
  `2026-07-26T21-33-16-882Z-macos-regressions` and
  `2026-07-26T21-41-13-390Z-macos-regressions`.
- Evidence-gated golden passed at
  `2026-07-26T21-46-38-571Z-macos-golden`. Final focused contracts are
  318 total: 316 passed, two Windows-only skips, zero failed. Final full
  onboarding is 453 total: 450 passed, three platform skips, zero failed, and
  `ONBOARDING_READY`. The pre-owner-extension frozen checkpoint was
  293/291/two skips and 428/425/three skips respectively.
- Runner simplification is planned, not started. Its frozen contracts and
  migration gates are in
  `tickets/test-runner-complexity-refactor.md`.
- Online-local Repeat remains live-unverified. After the final fresh launch,
  Connect reported no settled owner, so the hardened owner flow correctly
  stopped before Repeat or seek input. Remote Repeat Context queue-end wrap
  and a live authoritative post-cleanup owner check remain unverified.

Per-run evidence is written below:

```text
tests/platform/artifacts/macos/<run-id>/
```

That artifact directory is ignored by Git. Do not commit generated screenshots,
logs, captured profile data, tokens, or real audio.

## Fast commands

Portable and focused checks:

```bash
bash ./scripts/macos/onboard-studify-agent.sh
```

All portable JavaScript contracts:

```bash
bash ./scripts/macos/onboard-studify-agent.sh --full
```

Inspect an already-running live Spotify session:

```bash
bash ./scripts/macos/onboard-studify-agent.sh --live
```

Run Phase 1 readiness:

```bash
node ./tests/platform/macos/runner/run-flow.mjs \
  --flow macos-runner-readiness \
  --port 9223 \
  --profile default
```

Run the strict Phase 2 Offline Home flow:

```bash
node ./tests/platform/macos/runner/run-flow.mjs \
  --flow macos-native-offline-home \
  --port 9223 \
  --profile default
```

Run the strict downloaded-playlist visibility flow:

```bash
node ./tests/platform/macos/runner/run-flow.mjs \
  --flow macos-native-offline-playlist-downloads \
  --port 9223 \
  --profile default
```

Run all strict regressions or the evidence-gated golden suite:

```bash
node ./tests/platform/macos/runner/run-suite.mjs \
  --suite regressions \
  --port 9223 \
  --profile default

node ./tests/platform/macos/runner/run-suite.mjs \
  --suite golden \
  --port 9223 \
  --profile default
```

This flow captures `My First Radio` Online, returns to Home, enters Offline
through the real toggle, verifies Spotify's native Offline Home, then
real-clicks `My First Radio` while already Offline. It proves the playlist's
schema and validated mappings contain 5 downloaded and 25 metadata-only
tracks, verifies every currently virtualized native row is classified, writes
`playlist-presentation-diagnostics.json` and
`offline-playlist-classified.png`, then requires every downloaded row's
Spotify-owned descendants to be fully opaque. The diagnostic records computed
opacity, matched Spotify/Studify opacity selectors, legacy disabled-wrapper
presence, and source/local mapping integrity without pinning Spotify's
generated class hash. It then selects a non-active canonical download and
real-double-clicks its Spotify row index, proving exact local identity,
metadata, artwork, progress, canonical queue order, Spotify-owned row/player
state, unchanged Connect ownership, and native playlist-header pause before
recovering online.

The original failing evidence showed all 5 validated rows still dim because
Spotify's current generated wrapper no longer carries the legacy disabled
class. Native Local Files Playback 2.1.1 restores only validated playable
descendants through Mac-scoped semantic selectors. Current evidence requires
5/5 playable rows fully visible while all 25 metadata-only rows remain dim and
inert.

The strict flow proves that Offline remains continuously active before it
deliberately clicks the toggle back to Online. The runner then always performs
online cleanup, including after a failure. Do not use the app's final online
state during an active run as evidence that a manual Offline click rebounded.

For a manual click, use the colored circular globe in Spotify's top navigation,
between the search field and the notification/friend/profile controls. Green
means Online and blue means Offline. The Mac runtime marks that control as a
native `no-drag` hit target so Spotify's title-bar drag strip cannot consume the
mouse click.

The process exits `0` only for `passed`. `feature-failed`,
`infrastructure-blocked`, `unverified`, and `not-run` are distinct nonzero
results in `flow-summary.json`.

Rebuild, apply, launch, and inspect:

```bash
bash ./scripts/macos/onboard-studify-agent.sh --full --launch
```
