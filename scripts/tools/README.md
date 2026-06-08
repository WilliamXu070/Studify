# Studify Tools

Vendored development tools required for the Studify offline download pipeline.

## What's in here

| Binary       | Required by             | Used for                                    | Source                                                       |
| ------------ | ----------------------- | ------------------------------------------- | ------------------------------------------------------------ |
| `ffmpeg.exe` | `spotdl` (transcoding)  | Convert downloaded audio to MP3/Opus/etc.   | `https://www.gyan.dev/ffmpeg/builds/` (essentials build)     |
| `deno.exe`   | `spotdl` 4.x (YouTube)  | Run the YouTube extractor JavaScript bundle | `https://github.com/denoland/deno/releases/latest/download`  |
| `ffprobe.exe`| `spotdl`                | Probe downloaded audio metadata             | (bundled with ffmpeg essentials)                             |

All three are **gitignored**; only this README and the local `.gitignore` are tracked.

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
| `-SkipFfmpeg`  | Only (re)install deno                                 |
| `-SkipDeno`    | Only (re)install ffmpeg                               |
| `-Quiet`       | Suppress progress output                              |
| `-ToolsDir`    | Override the destination directory (default = sibling `tools/`) |

## How the server uses the vendored tools

`scripts/StudifyLocalMediaServer.py` and
`scripts/studify-exporter/src/studify_exporter/spotdl_runner.py` prepend this
directory to `PATH` for every subprocess that runs `spotdl`. This means:

1. `spotdl`'s YouTube extractor finds `deno.exe` automatically (it does
   `shutil.which("deno")` internally).
2. `spotdl`'s transcoder finds `ffmpeg.exe` automatically.
3. A user's globally-installed `ffmpeg` or `deno` cannot shadow the
   vendored copies, because we **prepend** (not append) to `PATH`.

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

## Smoke test

`tests/unit/python/test_spotdl_prereqs.py` asserts that both binaries
respond to `-version` within 5 seconds and that
`spotdl.utils.ffmpeg.is_ffmpeg_installed(vendored_path)` returns True.
The test is invoked automatically by `tests/run.ps1` and as the first
step of any platform run.
