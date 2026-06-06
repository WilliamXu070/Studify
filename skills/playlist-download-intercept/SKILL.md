# Playlist download intercept skill

Use when modifying the online playlist download button behavior.

## Current intent

Spotify's playlist download icon should be intercepted in online mode so Studify can start its own playlist metadata/download job.

The helper should:

```text
Suppress Spotify Premium popup
Record a Studify event
Extract playlist identity if available
Send the request to backend later
Keep online playback unaffected
```

## Current file

```text
labs/spotx-lab/helpers/js-helper/studify/downloadInterceptor.js
```

## Current test flow

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow online-playlist-download-intercept -Profile default -RemoteDebugPort 9223 -Online -StudifyHelper -StudifyInitialMode online -NoStopSession -ArtifactsDir .\tests\platform\artifacts\online-download-intercept-check
```

## Event contract

Current proof event:

```text
window.__studifyDownloadInterceptor.lastEvent.message == "hello world"
```

Future backend job event should become:

```json
{
  "type": "playlist_download_requested",
  "playlistUrl": "https://open.spotify.com/playlist/...",
  "playlistUri": "spotify:playlist:...",
  "playlistName": "...",
  "requestedAt": "..."
}
```

## Architecture rule

Keep Spotify runtime thin. Do not put full metadata resolution or MP3 download logic inside Spotify. Send playlist identity to a local backend/job pipeline.
