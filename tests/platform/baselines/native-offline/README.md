# Native offline baseline

This baseline records the accepted native Spotify online-to-offline path for the
`golden-production` suite. It was captured from a passing run that launched the
real Spotify UI online, opened `primaryCachedPlaylist`, and used the Studify UI
toggle to activate offline signaling and native row adaptation.

The baseline intentionally contains no profile paths, process IDs, credentials,
request logs, cache audio, or generated SpotX workspace files.

- `online.png`: scrubbed center crop of the native Spotify playlist before the offline transition.
- `native-offline-playlist.png`: scrubbed center crop of the same native playlist after the transition.
- `run-metadata.json`: scrubbed launch and version contract.
- `flow-summary.json`: scrubbed acceptance results.
