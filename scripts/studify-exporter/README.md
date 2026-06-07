# Studify Spotify Exporter

Backend-only service for resolving a Spotify playlist and exporting it as CSV or
Studify offline-cache JSON.

## Output contract

Rows are emitted with these columns in this order:

`Track URI, Track Name, Artist URI(s), Artist Name(s), Album URI, Album Name, Album Artist URI(s), Album Artist Name(s), Album Release Date, Album Image URL, Disc Number, Track Number, Track Duration (ms), Track Preview URL, Explicit, Popularity, ISRC, Added By, Added At`

## Install

```powershell
python -m pip install -r scripts/studify-exporter/requirements.txt
```

## Run

You need a Spotify app/client id and a configured redirect URI set in Spotify Dashboard:

`http://127.0.0.1:8888/callback`

```powershell
$env:SPOTIFY_CLIENT_ID="your_client_id"
python -m studify_exporter --playlist "test" --out "$HOME\Downloads\test.csv"
```

If you already have a raw Spotify access token (from a prior login), you can skip
the browser login step:

```powershell
$env:SPOTIFY_ACCESS_TOKEN="your_access_token"
python -m studify_exporter --playlist "test" --out "$HOME\Downloads\test.csv" --no-interactive
```

Or pass token explicitly:

```powershell
python -m studify_exporter --playlist "test" --token "your_access_token" --no-interactive --out "$HOME\Downloads\test.csv"
```

`--no-interactive` makes the command fail fast if the token is missing/invalid
instead of opening a Spotify login browser tab.

From this repo path directly (without install), use:

```powershell
$env:PYTHONPATH="$($env:USERPROFILE)\Desktop\Projects\Studify_App\scripts\studify-exporter\src"
python -m studify_exporter --playlist "test" --out "$env:USERPROFILE\Downloads\test.csv"
```

### Search mode

```powershell
python -m studify_exporter --query "My Playlist" --out "$HOME\Downloads\my.csv"
```

If multiple playlists match, the first matched playlist by name is chosen.

## Validate output

```powershell
python -m studify_exporter --validate --out "$HOME\Downloads\test.csv"
```

## Studify JSON export

Use `studify-json` when the output should feed Studify offline cache rendering
instead of CSV validation. `--limit 3` exports only the first three tracks in the
playlist order returned by Spotify, and artwork is downloaded beside the JSON by
default.

```powershell
$env:PYTHONPATH="$($env:USERPROFILE)\Desktop\Projects\Studify_App\scripts\studify-exporter\src"
python -m studify_exporter --playlist "test" --format studify-json --limit 3 --out "$env:USERPROFILE\Desktop\Projects\Studify_App\scripts\studify-exporter\output\test.json" --artwork-dir "$env:USERPROFILE\Desktop\Projects\Studify_App\scripts\studify-exporter\output\artwork"
```

The JSON uses Studify cache `schemaVersion` 2 and includes playlist metadata,
ordered `trackRefs`, song metadata, image candidates, and metadata-only download
records. Audio file matching remains a separate step.

## Stable Studify download cache with spotDL

Use `--cache-root` when the export should update the same durable Studify cache
folder on every run. Existing songs and artwork are reused by Spotify id, so
overlapping playlists point at the same `audio/<track-id>.*` file instead of
downloading duplicates.

```powershell
$env:PYTHONPATH="$($env:USERPROFILE)\Desktop\Projects\Studify_App\scripts\studify-exporter\src"
python -m studify_exporter --playlist "test" --format studify-json --limit 3 --cache-root "$($env:USERPROFILE)\Desktop\Projects\Studify_App\labs\spotx-lab\workspace\default\studify-download-cache" --download-audio
```

The cache root layout is stable:

```text
studify-download-cache/
  studify-cache.json
  manifest.json
  audio/
    <track-id>.mp3
  artwork/
    playlist-<playlist-id>.jpg
    track-<track-id>.jpg
  logs/
    spotdl-songs.stdout.log
    spotdl-songs.stderr.log
    verification.json
  tmp/
    songs.txt
  spotdl-home/
```

When every playlist track is missing and no `--limit` is used, the exporter runs
spotDL once with the playlist URL. When only some songs are missing, it writes
`tmp/songs.txt` with one Spotify track URL per line and runs the xargs batch
path so existing audio is skipped:

```bash
xargs -n 1 spotdl download --output "<cache-root>/audio/{track-id}.{output-ext}" < "<cache-root>/tmp/songs.txt"
```

On Windows, install/use Git Bash or another `xargs` provider on `PATH`. The
wrapper also sets `USERPROFILE` and `HOME` to `spotdl-home/` so spotDL keeps its
own cache inside the Studify cache root.

## Notes

- Token cache defaults to `~/.studify-exporter/token.json` and can be overridden with `--cache`.
- `--redirect-uri` and `--port` control OAuth callback handling for browser flow.
- `--token` and `SPOTIFY_ACCESS_TOKEN` provide a direct access-token fast-path.
- `--no-interactive` skips OAuth redirect/login when a valid token is not available.
- `--format studify-json` writes Studify cache JSON; omit it to preserve the CSV default.
- `--no-artwork-download` keeps Spotify image URLs in JSON without writing local artwork files.
- `--download-audio` requires `--cache-root` and uses spotDL to fill missing local audio.
- This module is designed to be wrapped by a server/worker later without changing core export logic.
- The cache supports multiple Spotify sign-ins. Each successful login/token refresh is stored
  as a separate entry, and next runs use the most recently used non-expired token first.
  This means account A and account B can alternate across exports, and the most recent
  one is automatically chosen when `--token` is not supplied.
