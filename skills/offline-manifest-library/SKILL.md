# Offline manifest library skill

Use when working with offline playlist metadata, seeded rows, and local media references.

## Source of truth

Offline UI should read from:

```text
labs/spotx-lab/workspace/<profile>/studify-library.json
```

Launch embeds it into:

```text
labs/spotx-lab/workspace/<profile>/offline-fixtures.json
```

## Manifest shape

```text
schemaVersion
profile
playlists
tracks
playlistTracks
downloads
artwork
indexes.defaultPlaylistKey
```

## Required per-track fields for offline UI

```text
track key or Spotify URI
title
artists
album
duration or durationMs
imageUrl / imageCandidates
playlist position
localDownloadAvailable
localMediaUrl / localDownloadUrl if playable
localFileName / localPath if available
unavailableReason if missing
```

## Important distinction

Metadata exists does not mean audio exists.

Offline UI should support:

```text
downloaded
pending
missing
failed
unavailable
```

## Current builder

```powershell
$profile = Get-Content .\labs\spotx-lab\profiles\default.json -Raw | ConvertFrom-Json
powershell -ExecutionPolicy Bypass -File .\scripts\Build-SpotXLabOfflineFixtureFromSeed.ps1 -Profile default -PlaylistName $profile.testAliases.primaryCachedPlaylist.name -NoForceOffline
```

## Future direction

Replace DOM seed capture with backend-owned manifest generation:

```text
download intercept -> backend job -> resolve metadata -> match/download MP3 -> atomic studify-library.json update
```
