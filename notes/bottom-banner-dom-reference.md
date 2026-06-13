# Bottom Banner DOM Reference

Captured with a temporary Spicetify extension running inside the SpotX lab Spotify XPUI runtime on 2026-06-12.

Raw artifact:

`tests/platform/artifacts/spicetify-bottom-banner-probe/bottom-banner-capture.latest.json`

Key recovered measurements:

- Root selector: `[data-testid='now-playing-bar']`
- Root class: `main-nowPlayingBar-container`
- Root rect: `2058.81 x 72`
- Root display: `flex`
- Root min width: `620px`
- Now playing widget selector: `[data-testid='now-playing-widget']`
- Now playing widget rect: `609.64 x 56`
- Cover art rect: `56 x 56`
- Title text: `Music is mine`
- Title font: `14px`, weight `400`, white-space `nowrap`
- Artist text: `Nujabes`
- Artist font: `12px`, weight `400`, white-space `nowrap`
- Player controls selector: `[data-testid='player-controls']`
- Player controls rect: `722 x 56.79`
- Play/pause selector: `[data-testid='control-button-playpause']`
- Play/pause rect: `32 x 32`
- Progress selector: `[data-testid='playback-progressbar']`
- Progress rect: `606.01 x 12`
- Volume selector: `[data-testid='volume-bar']`
- Volume rect: `125 x 32`
- Captured subtree size: `130` DOM nodes

Integration notes:

- Keep Studify behavior attributes such as `data-studify-bottom-control`, `data-studify-banner-control`, and slider roles intact.
- Match the online bar as a flex shell with left, center, and right regions rather than a root CSS grid.
- Preserve the offline-owned playback routing; this reference is visual/structural only.
