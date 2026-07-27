# Online playing-reference capture races Spotify presentation

## Symptom

`2026-07-26T19-48-05-573Z-macos-native-local-files-playing-presentation`
captured the online row two milliseconds after its real double-click. The row
was selected, but its Spotify equalizer had not mounted, so the next strict
assertion failed.

## Diagnosis

The flow declared three stable samples at 150 ms intervals, but
`captureOnlineNativePlayingPresentationReference` ignored both fields and
sampled once.

## Fix

The capture action now polls for the unchanged strict Spotify-owned equalizer
contract, requires the configured consecutive sample count, writes every
sample and sampling decision, and feature-fails with evidence if the reference
never stabilizes.

## Verification

- Stable reference regression: passed.
- Never-animated feature-failure regression: passed.
- Phase 5 and runner contracts: 31/31 passed.
- Live playing-presentation rerun: passed at
  `tests/platform/artifacts/macos/2026-07-26T20-30-06-524Z-macos-native-local-files-playing-presentation/`.
- The Online capture produced three stable samples at 150 ms intervals with one
  visible Spotify equalizer and zero replacement surfaces.
- The later Offline assertion matched the same Spotify equalizer asset on the
  exact selected local row; the hover assertion then exposed Spotify's native
  Pause affordance while the equalizer asset remained mounted.

## Status

Resolved and live verified once. The full regression gate still requires a
second independent clean-Online pass.
