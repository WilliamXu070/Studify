# macOS manual mode toggle is inside Spotify's drag region

## Symptom

A hardware mouse cannot reliably activate the visible Studify Online/Offline
globe in Spotify's top bar, although CDP and macOS Accessibility activation
work.

## Expected behavior

The visible globe accepts a normal mouse click without moving the Spotify
window. One click changes Online to Offline and the mode remains Offline until
the user clicks it again.

## Diagnosis

Live inspection on Spotify 1.2.94.583 found:

- one visible 34px Studify button at CSS bounds `1980,14` to `2014,48`;
- the button is topmost in `elementsFromPoint`, with pointer events enabled;
- Spotify's `.body-drag-top` covers the full viewport from `y=0` to `y=60`;
- that native title-bar layer has `-webkit-app-region: drag`;
- the Studify button has no `no-drag` exclusion.

CDP and Accessibility bypass or directly invoke renderer actions, so their
success did not prove hardware-mouse reachability.

## Plan

1. Inject a Mac-only `-webkit-app-region: no-drag` rule from the macOS runtime
   builder without changing the shared bridge or Windows runtime.
2. Add builder and live-runner regressions for the native hit-target contract.
3. Rebuild and relaunch Spotify.
4. Verify the visible button computes to `no-drag`, remains topmost, and
   changes mode through the headed macOS UI path.
5. Run focused macOS contracts, the strict Offline Home flow, and the portable
   suite.

## Verification

- Focused onboarding contracts: 41 passed, 0 failed.
- Rebuilt helper fingerprint:
  `b999484a4532b8af23850e4f2828edad4abdcaea4677f7e5d77bdef76709d643`.
- Live button computed `-webkit-app-region: no-drag`, remained the topmost
  hit-tested element, and reported pointer events enabled.
- Current display estimate: screen center `(1823, 67)`.
- No macOS runner, onboarding, or toggle-probe process remained active during
  the persistent Offline observation.
- Full portable suite: 256 passed, 0 failed, 3 expected skips.

## Status

Implemented and live runtime verified. Awaiting the user's final hardware-mouse
confirmation; no automated click will be substituted.
