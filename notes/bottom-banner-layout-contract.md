# Bottom Banner Layout Contract

Source: `tests/platform/artifacts/spicetify-bottom-banner-probe/bottom-banner-capture.latest.json`

The current offline bottom banner follows the first Spicetify probe contract without using Spotify-owned runtime classes.

Captured reference:
- Root selector: `[data-testid='now-playing-bar']`
- Root size: `2058.81 x 72`
- Root display: `flex`
- Root minimum width: `620px`
- Now-playing widget: `[data-testid='now-playing-widget']`, `609.64 x 56`
- Cover art: `56 x 56`
- Player controls: `[data-testid='player-controls']`, `722 x 56.79`
- Play/pause button: `32 x 32`
- Progress bar: `[data-testid='playback-progressbar']`, `606.01 x 12`
- Volume cluster: `[data-testid='volume-bar']`, `125 x 32`

Implementation contract:
- `bottomPlayerTemplate.js` owns the DOM wrapper tree.
- `bottomPlayer.js` owns playback state, labels, icons, timing, and Studify control attributes.
- `bottomPlayer.css` owns the visual contract using Studify-owned `studify-npb-*` classes.
- Runtime must not reuse broad Spotify classes such as `player-controls`, `main-nowPlayingBar-*`, or `main-nowPlayingWidget-*`; those classes let Spotify's stylesheet alter the injected DOM.

Current known limitation:
- This is based on the first captured probe. Exact parity still needs a second probe that captures parent wrappers above `[data-testid='now-playing-bar']` and compares online/offline screenshots at the same viewport and right-panel state.
