# Studify Tools

Vendored development tools required for the Studify offline download pipeline.

## What's in here

| Binary       | Required by             | Used for                                    | Source                                                       |
| ------------ | ----------------------- | ------------------------------------------- | ------------------------------------------------------------ |
| `ffmpeg.exe` | Studify FLAC normalizer | Convert validated downloads to canonical FLAC | `https://www.gyan.dev/ffmpeg/builds/` (essentials build)   |
| `deno.exe`   | `spotdl` 4.x (YouTube)  | Run the YouTube extractor JavaScript bundle | `https://github.com/denoland/deno/releases/latest/download`  |
| `ffprobe.exe`| Studify media validation | Verify codec, duration, stream count, and tags | (bundled with ffmpeg essentials)                           |
| `sldl.exe`   | Studify Soulseek path   | Resolve and download authorized local media | `https://github.com/fiso64/sockseek/releases/tag/v2.6.0`     |

The binaries and temporary archives are **gitignored**. The checked-in
`manifest.json` pins the official self-contained Windows x86 `sldl` v2.6.0
asset, archive SHA-256, executable SHA-256, and expected `--version` result.
It also pins the FFmpeg 8.1.1 `ffmpeg.exe` and `ffprobe.exe` SHA-256 values,
version strings, and required FLAC encoder/muxer capabilities. The FFmpeg
download URL is an upstream moving alias, so the extracted hashes are the
authoritative fail-closed boundary.
Studify intentionally remains on the stable 2.6.0 CLI rather than adopting the
breaking Sockseek 3.x command/configuration changes.

Upstream v2.6.0 does not publish a Windows x64 archive. Its Windows release
assets are x86 (the self-contained executable has PE machine `0x014C`) and run
on supported 64-bit Windows systems through the normal Windows compatibility
layer.

## How the binaries get here

The 4 spotx installer `.bat` files (`Install_New_theme.bat`,
`Install_Old_theme.bat`, `scripts/Install_Auto.bat`, `scripts/Install_Prem.bat`)
chain a call to `scripts/Install-StudifyTools.ps1` after the upstream SpotX
install completes. The installer is **idempotent** — re-running it on a
machine that already has the tools is a ~1 second fast path that just
verifies `-version`.

To install or refresh manually:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Install-StudifyTools.ps1
```

Useful flags:

| Flag           | Effect                                                |
| -------------- | ----------------------------------------------------- |
| `-Force`       | Re-download and re-extract even if binaries are present |
| `-SkipFfmpeg`  | Do not verify or install ffmpeg                        |
| `-SkipDeno`    | Do not verify or install deno                          |
| `-SkipSldl`    | Do not verify or install sldl                          |
| `-Quiet`       | Suppress progress output                              |
| `-ToolsDir`    | Override the destination directory (default = sibling `tools/`) |
| `-Status`      | Verify required tools without installing anything      |

`sldl` and the FFmpeg suite install through uniquely named partial archives and
staging directories. Candidates are hash/version checked before publication;
FFmpeg and ffprobe are also checked for FLAC support and committed as one
rollback-safe pair. A failed download, extraction, hash, version, or capability
check leaves the previous valid binaries intact. The installer never discovers
or copies an arbitrary executable from the user's Downloads folder.

## How Studify uses the vendored tools

`scripts/StudifyLocalMediaServer.py` and
`scripts/studify-exporter/src/studify_exporter/spotdl_runner.py` prepend this
directory to `PATH` for subprocesses. This means:

1. `spotdl`'s YouTube extractor finds `deno.exe` automatically (it does
   `shutil.which("deno")` internally).
2. `spotdl`'s transcoder finds `ffmpeg.exe` automatically.
3. A user's globally-installed `ffmpeg` or `deno` cannot shadow the
   vendored copies, because we **prepend** (not append) to `PATH`.
4. The Soulseek download path can select the pinned `sldl.exe` directly instead
   of relying on a user-managed Downloads folder. Production downloader code
   ignores `SLDL_BIN`, `STUDIFY_SLDL_BIN`, `PATH`, and arbitrary copies.
5. Soulseek candidates remain format-flexible, but they are staged outside the
   Spotify Local Files root and only a validated
   `spotify_track_<track-id>.flac` file is published and written to schema v3.

For the isolated prepared-first development profile, run this from William's
normal Windows desktop login:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Prepare-StudifySoulseekProfile.ps1 -Profile soulseek-first-run
```

That command verifies or installs the pinned downloader and FFmpeg suite,
creates and probes a profile-specific private identity, and stores it in Windows Credential Manager
under `Studify/Soulseek/soulseek-first-run`. It prints only non-secret status.
Use `-Status` for a read-only readiness check.

The prepend path is `scripts/tools/` (this directory). On a fresh install
the prepend is harmless because the binaries aren't there yet — `spotdl`
will just fail with its usual `FFmpegError` until `Install-StudifyTools.ps1`
finishes.

## Why vendor instead of using system installs?

`spotdl` 4.x is the only place in this pipeline that needs both tools.
Vendoring keeps the Studify dev experience "clone → run install .bat →
build offline playlists" with no extra global setup. The repo stays slim
because the binaries are gitignored; only the installer and this README
are tracked.

## Verification

`tests/unit/python/test_spotdl_prereqs.py` asserts that ffmpeg, ffprobe, and
deno respond within 5 seconds, that FFmpeg exposes the FLAC encoder/muxer, and that
`spotdl.utils.ffmpeg.is_ffmpeg_installed(vendored_path)` returns True.
The test is invoked automatically by `tests/run.ps1` and as the first
step of any platform run.

`tests/unit/powershell/StudifyToolsInstaller.Tests.ps1` verifies the pinned
manifest and exercises install, idempotency, force, skip/status, and hash
rejection with a local fake archive. It never reaches the network or writes to
the production `scripts/tools` directory.
