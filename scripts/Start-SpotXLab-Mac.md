# Studify on macOS

This launcher patches the installed `/Applications/Spotify.app` with the pinned SpotX-Bash build, applies Spicetify, installs the current Studify helper, starts the local services, and opens Spotify online for manual Offline-toggle testing.

Plain launcher invocations intentionally open Spotify in the foreground for
manual acceptance. Automated onboarding and live test setup pass
`--background-launch`, which uses `open -g -na` so Spotify remains visible and
rendering behind the current app. Do not hide or minimize Spotify: CDP pointer
input and screenshots do not require focus, while a hidden Electron window can
throttle the rendering that the tests verify.

## Mac-native development branch

Use `codex/macos-spotx-bash-testing` as the macOS build-and-test branch. The
checkout builds the Studify extension directly on the Mac; Windows, SCP, and
VNC are not part of the normal build loop.

For a Mac testing agent, run the complete onboarding and live readiness gate:

```bash
bash ./scripts/macos/onboard-studify-agent.sh --full --launch
```

The agent must then follow:

```text
tests/platform/macos/AGENT-ONBOARDING.md
tests/platform/macos/TEST-PLAN.md
tests/platform/macos/EVIDENCE-TEMPLATE.md
```

From the Mac checkout:

```bash
git switch codex/macos-spotx-bash-testing
git pull --ff-only
node --test tests/unit/js/*.test.js
bash -n ./scripts/Start-SpotXLab-Mac.sh
bash ./scripts/Start-SpotXLab-Mac.sh
```

The launcher fingerprints the helper sources and rebuilds/reapplies the
extension when they change. For a live mode-transition diagnostic:

```bash
node ./scripts/macos/probe-studify-toggle.mjs --action inspect
node ./scripts/macos/probe-studify-toggle.mjs --action click
```

The profile cache and real audio remain Mac-local and are intentionally not
committed to the branch. They are a one-time data migration, not a build
artifact. Once present, they are reused by every native build and test run.

## First-time files

The prepared `Studify-SpotX-MacLab` checkout already has its Mac-local profile
state and reuses it on every build. Do not reseed it from Windows.

A brand-new Mac checkout needs one initial canonical schema-v3 profile state.
Prefer copying it from the existing prepared Mac checkout into:

```text
labs/spotx-lab/state/default/studify-download-cache/
```

Keep the matching genuine audio files in the shared Mac-local root:

```text
~/Desktop/Spotify/
```

Only an initial cross-platform migration may originate from a Windows cache.
The schema builder converts copied Windows Desktop roots to the portable
`desktop-spotify` identity. It preserves playlist memberships and creates a
timestamped schema backup before changing the copied cache. Missing files
become metadata-only.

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
bash ./scripts/Start-SpotXLab-Mac.sh --background-launch
bash ./scripts/Start-SpotXLab-Mac.sh --restore
```

The first mutation creates a complete recoverable `Spotify.app` backup under `~/Library/Application Support/Studify/SpotXLab/backups/`. Readiness and service logs are stored under `~/Library/Application Support/Studify/SpotXLab/default/`.

## Manual acceptance

Spotify starts online. Press the visible Studify Offline toggle and verify the centered native Spotify Offline viewport. Then open a prepared playlist and verify downloaded-row classification, row and playlist-header playback, artwork, metadata, progress, Previous/Next, Shuffle, and both Repeat states. Return Online and confirm Studify does not force a route or queue rebuild.
