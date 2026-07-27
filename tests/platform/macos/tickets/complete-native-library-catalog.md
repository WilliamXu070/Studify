# Complete macOS native library catalog capture

## Symptom

The strict post-Next flow failed while capturing the complete library:
Spotify mounted five native playlist rows, but the complete catalog contained
zero identities. The Online recovery flow failed through the same dedicated
catalog action.

## Expected behavior

Both macOS capture actions enumerate every distinct native playlist identity,
prove the virtualized library was scanned completely, and leave each offscreen
identity mountable for the existing CDP coordinate-pointer exercise.

## Diagnosis

Spotify 1.2.94 exposes the library as native
`data-encore-id="listRow"` nodes whose `aria-labelledby` values contain
`spotify:playlist:*`. The rows advertise their total and position with
`aria-setsize` and `aria-posinset`. The shared semantic catalog scans only
playlist anchors, and this renderer has no anchors under `.Root__nav-bar`.

Confirmed artifacts:

- `2026-07-26T19-50-24-522Z-macos-native-local-files-post-next-row-selection`:
  mounted count 5, complete count 0.
- `2026-07-26T19-54-26-814Z-macos-online-recovery`: dedicated complete
  catalog count 0.

## Plan

1. Add a Mac-runner-only collector for anchor and native-row identities.
2. Walk the Spotify library scroller, use ARIA set positions to prove the
   virtualized scan is complete, and restore its original position.
3. Use the collector in both macOS catalog capture actions.
4. Reveal each offscreen captured row before the existing CDP coordinate click.
5. Add focused contracts for distinct identities, completeness, both action
   paths, and real pointer activation.

## Verification

- Native-row regression file: 9 passed, 0 failed.
- Related Phase 3/7 and runner contracts: 58 passed, 0 failed.
- All `studify-macos-*` unit contracts: 114 passed, 0 failed.
- `node --check` passes for both changed runner modules.
- `git diff --check` passes.
- Strict live rerun is delegated to the orchestrator after the shared runtime
  rebuild.

## Status

Implemented and focused-contract verified; strict live verification pending.
