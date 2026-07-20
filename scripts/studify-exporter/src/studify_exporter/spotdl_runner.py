"""spotDL orchestration for Studify stable download caches."""

from __future__ import annotations

import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from .studify_library import find_audio_file, track_id_from_uri


@dataclass(frozen=True)
class SpotdlRunResult:
    mode: str
    command: list[str]
    songs_file: Path | None
    returncode: int
    stdout_path: Path
    stderr_path: Path
    requested_urls: list[str]


def spotify_track_url(song_key: str) -> str:
    track_id = track_id_from_uri(song_key)
    return f"https://open.spotify.com/track/{track_id}"


def ensure_cache_dirs(cache_root: Path) -> dict[str, Path]:
    paths = {
        "root": cache_root,
        "audio": cache_root / "audio",
        "artwork": cache_root / "artwork",
        "logs": cache_root / "logs",
        "tmp": cache_root / "tmp",
        "spotdl_home": cache_root / "spotdl-home",
    }
    for path in paths.values():
        path.mkdir(parents=True, exist_ok=True)
    return paths


def playlist_track_keys(cache: dict, playlist_key: str) -> list[str]:
    playlist = (cache.get("playlists") or {}).get(playlist_key) or {}
    tracks = playlist.get("tracks") if isinstance(playlist.get("tracks"), list) else []
    if tracks:
        return [
            str(ref.get("uri") or "")
            for ref in tracks
            if isinstance(ref, dict) and ref.get("uri")
        ]
    keys = playlist.get("trackKeys")
    if isinstance(keys, list) and keys:
        return [str(key) for key in keys if key]
    refs = (
        playlist.get("trackRefs") if isinstance(playlist.get("trackRefs"), list) else []
    )
    return [
        str(ref.get("songKey") or ref.get("trackKey") or "")
        for ref in refs
        if isinstance(ref, dict)
    ]


def missing_audio_urls(cache: dict, playlist_key: str, audio_dir: Path) -> list[str]:
    urls: list[str] = []
    for song_key in playlist_track_keys(cache, playlist_key):
        track_id = track_id_from_uri(song_key)
        if not track_id or find_audio_file(audio_dir, track_id):
            continue
        song = (cache.get("songs") or {}).get(song_key) or {}
        urls.append(spotify_track_url(str(song.get("uri") or song_key)))
    return urls


def write_songs_file(path: Path, urls: Iterable[str]) -> list[str]:
    requested = [str(url).strip() for url in urls if str(url).strip()]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "\n".join(requested) + ("\n" if requested else ""), encoding="utf-8"
    )
    return requested


def default_tools_dir() -> Path:
    return Path.cwd() / "scripts" / "tools"


def build_env(spotdl_home: Path, tools_dir: Path | None = None) -> dict[str, str]:
    env = os.environ.copy()
    home = str(spotdl_home.resolve())
    env["USERPROFILE"] = home
    env["HOME"] = home
    resolved_tools = tools_dir or default_tools_dir()
    if resolved_tools and Path(resolved_tools).exists():
        ffmpeg_exe = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"
        deno_exe = "deno.exe" if os.name == "nt" else "deno"
        if (Path(resolved_tools) / ffmpeg_exe).exists() or (
            Path(resolved_tools) / deno_exe
        ).exists():
            tools_path = str(Path(resolved_tools).resolve())
            existing = env.get("PATH", "")
            env["PATH"] = tools_path + (os.pathsep + existing if existing else "")
    return env


def spotdl_executable() -> str:
    executable = shutil.which("spotdl")
    if executable:
        return executable
    raise FileNotFoundError("spotdl executable not found on PATH")


def xargs_executable() -> str:
    executable = shutil.which("xargs")
    if executable:
        return executable
    for candidate in (
        Path("C:/Program Files/Git/usr/bin/xargs.exe"),
        Path("C:/Program Files (x86)/Git/usr/bin/xargs.exe"),
    ):
        if candidate.exists():
            return str(candidate)
    raise FileNotFoundError(
        "xargs executable not found on PATH; install/use Git Bash xargs for partial downloads"
    )


def run_command(
    command: list[str],
    *,
    env: dict[str, str],
    stdin_text: str | None,
    stdout_path: Path,
    stderr_path: Path,
) -> int:
    stdout_path.parent.mkdir(parents=True, exist_ok=True)
    stderr_path.parent.mkdir(parents=True, exist_ok=True)
    with (
        stdout_path.open("w", encoding="utf-8") as stdout_file,
        stderr_path.open("w", encoding="utf-8") as stderr_file,
    ):
        completed = subprocess.run(
            command,
            input=stdin_text,
            text=True,
            stdout=stdout_file,
            stderr=stderr_file,
            env=env,
            check=False,
        )
    return completed.returncode


def run_spotdl_for_playlist(
    *,
    playlist_url: str,
    audio_dir: Path,
    spotdl_home: Path,
    logs_dir: Path,
    dry_run: bool = False,
    tools_dir: Path | None = None,
) -> SpotdlRunResult:
    output = str((audio_dir / "{track-id}.{output-ext}").resolve())
    command = [spotdl_executable(), "download", playlist_url, "--output", output]
    stdout_path = logs_dir / "spotdl-playlist.stdout.log"
    stderr_path = logs_dir / "spotdl-playlist.stderr.log"
    if dry_run:
        return SpotdlRunResult(
            "playlist", command, None, 0, stdout_path, stderr_path, [playlist_url]
        )
    returncode = run_command(
        command,
        env=build_env(spotdl_home, tools_dir),
        stdin_text=None,
        stdout_path=stdout_path,
        stderr_path=stderr_path,
    )
    return SpotdlRunResult(
        "playlist", command, None, returncode, stdout_path, stderr_path, [playlist_url]
    )


def run_spotdl_for_song_list(
    *,
    urls: list[str],
    songs_file: Path,
    audio_dir: Path,
    spotdl_home: Path,
    logs_dir: Path,
    dry_run: bool = False,
    tools_dir: Path | None = None,
) -> SpotdlRunResult:
    requested = write_songs_file(songs_file, urls)
    output = str((audio_dir / "{track-id}.{output-ext}").resolve())
    command = [
        xargs_executable(),
        "-n",
        "1",
        spotdl_executable(),
        "download",
        "--output",
        output,
    ]
    stdout_path = logs_dir / "spotdl-songs.stdout.log"
    stderr_path = logs_dir / "spotdl-songs.stderr.log"
    if dry_run or not requested:
        return SpotdlRunResult(
            "songs", command, songs_file, 0, stdout_path, stderr_path, requested
        )
    returncode = run_command(
        command,
        env=build_env(spotdl_home, tools_dir),
        stdin_text=songs_file.read_text(encoding="utf-8"),
        stdout_path=stdout_path,
        stderr_path=stderr_path,
    )
    return SpotdlRunResult(
        "songs", command, songs_file, returncode, stdout_path, stderr_path, requested
    )
