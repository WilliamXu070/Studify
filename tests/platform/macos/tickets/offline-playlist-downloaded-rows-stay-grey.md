# macOS Offline downloaded playlist rows stay grey

## Symptom

In Studify Offline mode, genuine downloaded songs are present and playable on
Spotify's Local Files route, but the corresponding songs in their original
Spotify playlists remain visually grey.

Expected behavior: schema-v3 tracks with a validated Mac Local Files mapping
remain fully opaque and expose Studify's local playback control in their
Spotify-owned playlist rows. Metadata-only tracks remain grey.

## Diagnosis

The Windows-developed identity and membership backend is working on macOS.
Live inspection of `My First Radio` proved:

- schema v3 declares 30 canonical tracks and 5 genuine audio mappings;
- all 5 files exist under `/Users/williamxu/Desktop/Spotify`;
- Spotify indexed 176 Local Files and the adapter validated all 121
  schema-declared source-to-local mappings;
- the 5 expected rows carry `data-studify-native-local-playable="true"`,
  canonical `spotify:track:*` source URIs, and valid `spotify:local:*` URIs;
- the adapter reports 5 playable and 25 metadata-only rows.

The failure is CSS presentation drift in Spotify 1.2.94.583 on macOS. It is
reliably exposed only by matching the user's route sequence: capture the
playlist Online, return to Home, real-click Offline, wait for Spotify's native
Offline Home, then real-click the playlist while already Offline. Reusing a
playlist DOM mounted Online can temporarily retain a different, bright wrapper
and conceal the defect.

On a fresh Offline playlist mount, Spotify applies `opacity: .4` through a
generated inner-row class. The diagnostic discovers this rule through CSSOM
instead of pinning the generated class name:
`.main-trackList-trackListRow.<generated> ...`.

Studify's un-grey rule only overrides the descendants when the mapped row or a
descendant also has the older semantic class `.main-trackList-disabled`. The
current live row does not have that class. Consequently:

- the annotated playable row itself computes to opacity 1;
- its marker, artwork, main content, album/date text, and duration remain at
  opacity 0.4;
- `fullyVisiblePlayableRowCount` is 0 even though all 5 schema-validated rows
  eventually mount as playable.

Spotify virtualizes this playlist. At diagnostic capture, 15 of 30 rows were
mounted: 2 validated playable and 13 unavailable. Both playable rows had six
dim descendants, both matched Spotify's generated dim rule, both matched
Studify's outer-row opacity rule, and neither matched Studify's
legacy-class-gated descendant rule. The final visibility verdict waited until
all 30 rows mounted and still observed 5 playable, 25 unavailable, and 0 of 5
fully visible.

The focused unit fixture models the older Windows-era DOM by putting
`.main-trackList-disabled` on the row. Its fake `getComputedStyle` also returns
opacity 1 for every playable row without evaluating the generated CSS. That
test therefore could not detect this live selector mismatch.

Ruled out:

- missing schema-declared Mac audio files;
- lost schema-v3 playlist membership;
- a Mac path-root translation failure;
- missing or unplayable native Local Files records;
- source-track-to-local-track identity failure;
- slow row classification;
- the separate 56 non-schema files, which do not explain why these 5 validated
  rows remain grey.

## Plan

1. [x] Scope opacity restoration directly to validated playable rows and
   Spotify's semantic row sections; do not pin a generated class hash or
   require `.main-trackList-disabled`.
2. [x] Preserve Spotify-owned layout, text, artwork, buttons, player, row
   surfaces, and unavailable-row behavior.
3. [x] Add a current-wrapper regression while retaining the existing
   Windows-era selector contracts unchanged.
4. [x] Require all 5 downloaded rows to be fully visible and all 25
   metadata-only rows to remain dim and inert.
5. [x] Capture CSSOM ownership and computed descendant opacity before the
   visibility verdict.
6. [x] Exercise the exact headed route sequence with real coordinate pointer
   input.
7. [x] Prove exact genuine Local Files playback, canonical queue order,
   Spotify-owned artwork/player/row controls, native pause, offline isolation,
   unchanged Connect ownership, and online cleanup.

## Verification

Completed on 2026-07-26:

- The exact headed workflow passed all 42 required steps with exit code 0.
- `My First Radio` reported 30 schema rows, 5 playable, 25 unavailable, 5
  fully visible playable rows, and 25 dim/inert unavailable rows.
- A real CDP coordinate double-click started the selected non-active genuine
  file (`Another Day Of Sun` in the final rebuilt run) with its exact
  source/local identity, metadata, 1280-by-1280 artwork, five-track canonical
  queue, advancing progress, one Spotify-owned playing row, and no replacement
  audio or playback surface.
- Native playlist-header pause produced one pause and no replay/resume.
- Connect stayed on the existing local owner with zero transfers and zero
  remote transports.
- Online recovery and mandatory online cleanup passed.
- Focused native-local/runner contracts: 86 passed, 0 failed.
- Full portable suite: 273 passed, 3 expected Windows-only skips, 0 failed;
  onboarding ended at `ONBOARDING_READY`.

## Status

Resolved locally. Native Local Files Playback 2.1.1 adds a Mac-only direct
semantic-descendant opacity rule. The legacy rules remain in place, and the
new regression proves the Windows presentation source is unchanged. Installed
helper fingerprint:
`425cc5d90ebdb59eab938d9aefe39201b3cf644c18a96685dc9f6c93bcf90c45`.

Before-fix evidence (expected `feature-failed`, exit 1, 0/5 fully visible):

`tests/platform/artifacts/macos/2026-07-26T06-42-44-256Z-macos-native-offline-playlist-downloads/`

After-fix evidence (`passed`, exit 0, 5/5 fully visible):

`tests/platform/artifacts/macos/2026-07-26T12-29-07-254Z-macos-native-offline-playlist-downloads/`

The after-fix `offline-playlist-classified.png`,
`offline-playlist-playing.png`, and `offline-playlist-paused.png` were each
visually inspected against their machine-readable verdicts. Current Phase 1
and strict Offline Home evidence:

- `tests/platform/artifacts/macos/2026-07-26T12-29-42-183Z-macos-runner-readiness/`
- `tests/platform/artifacts/macos/2026-07-26T12-30-04-099Z-macos-native-offline-home/`
