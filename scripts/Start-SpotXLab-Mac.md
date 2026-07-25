# Studify on macOS

This launcher patches the installed `/Applications/Spotify.app` with the pinned SpotX-Bash build, applies Spicetify, installs the current Studify helper, starts the local services, and opens Spotify online for manual Offline-toggle testing.

## First-time files

Clone this repository on the Mac, then copy the Windows profile cache into:

```text
labs/spotx-lab/state/default/studify-download-cache/
```

Copy the matching real audio files into:

```text
~/Desktop/Spotify/
```

The schema builder converts copied Windows Desktop roots to the portable `desktop-spotify` identity. It preserves playlist memberships and creates a timestamped schema backup before changing the copied cache. Missing files become metadata-only.

Spotify itself must already be installed, signed in, and quit before the first patch. The launcher installs missing Homebrew-managed Node.js, Python, and Spicetify dependencies, but it never installs or replaces Spotify.

## One command

From the repository root:

```bash
bash ./scripts/Start-SpotXLab-Mac.sh
```

After the first successful run, use the same command. Unchanged SpotX, Spotify, and Studify fingerprints skip archive writes. Use `--fast` when you want the command to fail instead of rebuilding if the prepared base no longer matches.

Useful checks:

```bash
bash ./scripts/Start-SpotXLab-Mac.sh --verify-only
bash ./scripts/Start-SpotXLab-Mac.sh --fast
bash ./scripts/Start-SpotXLab-Mac.sh --restore
```

The first mutation creates a complete recoverable `Spotify.app` backup under `~/Library/Application Support/Studify/SpotXLab/backups/`. Readiness and service logs are stored under `~/Library/Application Support/Studify/SpotXLab/default/`.

## Manual acceptance

Spotify starts online. Press the visible Studify Offline toggle and verify the centered native Spotify Offline viewport. Then open a prepared playlist and verify downloaded-row classification, row and playlist-header playback, artwork, metadata, progress, Previous/Next, Shuffle, and both Repeat states. Return Online and confirm Studify does not force a route or queue rebuild.
