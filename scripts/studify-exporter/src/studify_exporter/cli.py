"""CLI entrypoint for searching and exporting Spotify playlists."""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from . import EXPECTED_HEADER
from .auth import get_access_token
from .config import resolve_access_token, resolve_cache_path, resolve_client_id
from .exporter import normalize_track, write_playlist_csv
from .spotdl_runner import (
    ensure_cache_dirs,
    missing_audio_urls,
    run_spotdl_for_playlist,
    run_spotdl_for_song_list,
)
from .studify_library import (
    build_studify_cache,
    merge_studify_caches,
    playlist_key,
    read_studify_cache,
    track_id_from_uri,
    update_download_records_from_audio,
    write_studify_cache,
)
from .spotify_client import (
    create_session,
    get_playlist_tracks,
    resolve_playlist,
    search_playlist_by_query,
)
from .validator import validate_csv


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Export Spotify playlist tracks as CSV."
    )
    parser.add_argument(
        "--client-id",
        default=None,
        help="Spotify OAuth client id (or SPOTIFY_CLIENT_ID env)",
    )
    parser.add_argument(
        "--token",
        default=None,
        help="Explicit Spotify access token (or SPOTIFY_ACCESS_TOKEN env) to skip browser login if valid.",
    )
    parser.add_argument(
        "--cache",
        default=None,
        help="Token cache path (default ~/.studify-exporter/token.json)",
    )
    parser.add_argument("--port", type=int, default=8888, help="OAuth callback port")
    parser.add_argument(
        "--redirect-uri",
        default="http://127.0.0.1:8888/callback",
        help="Spotify OAuth redirect URI",
    )
    parser.add_argument(
        "--playlist",
        default=None,
        help="Playlist name, URI, URL, or ID",
        required=False,
    )
    parser.add_argument(
        "--out", default=None, help="Output CSV path. Required for export."
    )
    parser.add_argument(
        "--cache-root",
        default=None,
        help="Stable Studify download cache root. Defaults --out to studify-cache.json when used with studify-json.",
    )
    parser.add_argument(
        "--format",
        choices=["csv", "studify-json"],
        default="csv",
        help="Export format. Use studify-json for Studify offline cache schema.",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Limit exported playlist items, useful for first-3 verification.",
    )
    parser.add_argument(
        "--artwork-dir",
        default=None,
        help="Directory for downloaded artwork when --format studify-json is used.",
    )
    parser.add_argument(
        "--no-artwork-download",
        action="store_true",
        help="Keep remote artwork URLs in JSON without downloading image files.",
    )
    parser.add_argument(
        "--download-audio",
        action="store_true",
        help="Use spotDL to download missing audio into --cache-root/audio.",
    )
    parser.add_argument(
        "--spotdl-dry-run",
        action="store_true",
        help=argparse.SUPPRESS,
    )
    parser.add_argument(
        "--validate",
        action="store_true",
        help="Only validate a previously generated CSV output path",
    )
    parser.add_argument(
        "--no-interactive",
        action="store_true",
        help="Do not open browser if token is missing/expired; fail fast instead.",
    )
    parser.add_argument(
        "--tools-dir",
        default=None,
        help="Path to the vendored Studify tools directory (containing ffmpeg.exe and deno.exe). "
        "If omitted, defaults to <cwd>/scripts/tools. StudifyLocalMediaServer passes this "
        "explicitly so the spotdl subprocess can locate ffmpeg and deno without a system install.",
    )
    parser.add_argument(
        "--query", default=None, help="Search playlist by name if --playlist not exact."
    )
    return parser


def _resolve_playlist_reference(session, playlist: str | None, query: str | None):
    if playlist:
        if (
            playlist.startswith("spotify:playlist:")
            or "open.spotify.com/playlist/" in playlist
        ):
            return resolve_playlist(session, playlist)
        if re.fullmatch(r"[A-Za-z0-9]{22}", playlist) is not None:
            try:
                return resolve_playlist(session, playlist)
            except Exception:
                pass
        candidates = search_playlist_by_query(session, playlist, limit=50)
        if candidates:
            return candidates[0]
        raise RuntimeError(f"No playlist matched for {playlist!r}")

    if query:
        candidates = search_playlist_by_query(session, query, limit=50)
        if candidates:
            return candidates[0]
        raise RuntimeError(f"No playlist matched query {query!r}")

    raise ValueError(
        "Either --playlist or --query is required unless --validate is set."
    )


def _playlist_url(playlist) -> str:
    if playlist.href:
        return playlist.href
    return f"https://open.spotify.com/playlist/{playlist.id}"


def _write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def _mark_unmatched_requested_audio(
    cache: dict, requested_urls: list[str], audio_dir: Path
) -> None:
    requested_ids = {
        match.group(1)
        for url in requested_urls
        for match in [re.search(r"/track/([^/?#]+)", url)]
        if match
    }
    songs = cache.get("songs") or {}
    for song_key, song in songs.items():
        track_id = track_id_from_uri(song_key)
        music = song.get("music") if isinstance(song, dict) and isinstance(song.get("music"), dict) else {}
        if track_id not in requested_ids or music.get("status") == "audio":
            continue
        song["music"] = {"local": "", "status": "metadata"}


def _write_run_artifacts(
    *,
    cache_root: Path,
    cache: dict,
    playlist,
    p_key: str,
    run_result,
    missing_before: list[str],
    limit: int | None,
) -> None:
    playlist_data = (cache.get("playlists") or {}).get(p_key) or {}
    track_keys = [
        str(track.get("uri") or "")
        for track in playlist_data.get("tracks") or []
        if isinstance(track, dict) and track.get("uri")
    ]
    songs = cache.get("songs") or {}
    playlist_audio = [
        key
        for key in track_keys
        if isinstance(songs.get(key), dict)
        and isinstance(songs[key].get("music"), dict)
        and songs[key]["music"].get("status") == "audio"
    ]
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    manifest = {
        "schemaVersion": 1,
        "generatedAt": now,
        "playlist": {
            "key": p_key,
            "id": playlist.id,
            "name": playlist.name,
            "url": _playlist_url(playlist),
            "limit": limit,
        },
        "cacheRoot": str(cache_root.resolve()),
        "cachePath": str((cache_root / "studify-cache.json").resolve()),
        "audioDir": str((cache_root / "audio").resolve()),
        "artworkDir": str((cache_root / "artwork").resolve()),
        "trackCount": len(track_keys),
        "audioCount": len(playlist_audio),
        "missingBeforeDownload": len(missing_before),
        "spotdl": {
            "mode": run_result.mode if run_result else "none",
            "command": run_result.command if run_result else [],
            "songsFile": str(run_result.songs_file.resolve())
            if run_result and run_result.songs_file
            else "",
            "returncode": run_result.returncode if run_result else 0,
            "requestedCount": len(run_result.requested_urls) if run_result else 0,
            "stdout": str(run_result.stdout_path.resolve()) if run_result else "",
            "stderr": str(run_result.stderr_path.resolve()) if run_result else "",
        },
    }
    verification = {
        "schemaVersion": 1,
        "generatedAt": now,
        "success": (
            cache.get("schemaVersion") == 3
            and p_key in (cache.get("playlists") or {})
            and (cache_root / "studify-cache.json").exists()
            and (cache_root / "audio").exists()
            and (cache_root / "artwork").exists()
            and (run_result is None or run_result.returncode == 0)
        ),
        "checks": {
            "cacheJsonExists": (cache_root / "studify-cache.json").exists(),
            "schemaVersion3": cache.get("schemaVersion") == 3,
            "playlistExists": p_key in (cache.get("playlists") or {}),
            "audioDirExists": (cache_root / "audio").exists(),
            "artworkDirExists": (cache_root / "artwork").exists(),
            "spotdlReturncode": run_result.returncode if run_result else 0,
            "spotdlRequestedCount": len(run_result.requested_urls) if run_result else 0,
        },
        "trackCount": len(track_keys),
        "audioCount": len(playlist_audio),
        "missingBeforeDownload": len(missing_before),
    }
    _write_json(cache_root / "manifest.json", manifest)
    _write_json(cache_root / "logs" / "verification.json", verification)


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)

    if args.validate:
        if not args.out:
            raise SystemExit("--validate requires --out path.")
        try:
            validate_csv(Path(args.out))
            print(f"CSV ok: {args.out}")
            return 0
        except Exception as exc:
            raise SystemExit(f"CSV validation failed: {exc}") from exc

    playlist_ref = args.playlist or args.query
    if not playlist_ref:
        raise SystemExit("Either --playlist or --query is required.")

    if not args.out and not (args.format == "studify-json" and args.cache_root):
        raise SystemExit("--out is required for export.")
    if args.download_audio and not args.cache_root:
        raise SystemExit("--download-audio requires --cache-root.")

    token = resolve_access_token(args.token)
    client_id = (
        resolve_client_id(args.client_id) if not token else (args.client_id or "")
    )
    cache_path = resolve_cache_path(args.cache)
    redirect_uri = args.redirect_uri

    access_token = get_access_token(
        client_id=client_id,
        redirect_uri=redirect_uri,
        cache_path=cache_path,
        auth_port=args.port,
        access_token=token,
        allow_interactive=not args.no_interactive,
    )
    session = create_session(access_token)
    playlist = _resolve_playlist_reference(session, args.playlist, args.query)
    tracks = get_playlist_tracks(
        session, playlist.id, page_size=100, max_items=args.limit
    )

    cache_root = Path(args.cache_root).expanduser() if args.cache_root else None
    cache_dirs = ensure_cache_dirs(cache_root) if cache_root else None
    out_path = (
        Path(args.out).expanduser()
        if args.out
        else cache_dirs["root"] / "studify-cache.json"
    )
    if args.format == "studify-json":
        artwork_dir = (
            Path(args.artwork_dir).expanduser()
            if args.artwork_dir
            else (cache_dirs["artwork"] if cache_dirs else out_path.parent / "artwork")
        )
        incoming_cache = build_studify_cache(
            playlist,
            tracks,
            artwork_dir=artwork_dir,
            download_images=not args.no_artwork_download,
        )
        cache = incoming_cache
        run_result = None
        missing_before: list[str] = []
        p_key = playlist_key(playlist)
        if cache_dirs:
            existing = read_studify_cache(out_path)
            cache = merge_studify_caches(existing, incoming_cache)
            cache = update_download_records_from_audio(cache, cache_dirs["audio"])
        if args.download_audio and cache_dirs:
            missing_before = missing_audio_urls(cache, p_key, cache_dirs["audio"])
            playlist_tracks = [
                track.get("uri")
                for track in ((cache.get("playlists") or {}).get(p_key) or {}).get("tracks") or []
                if isinstance(track, dict) and track.get("uri")
            ]
            use_playlist_command = (
                args.limit is None
                and len(missing_before) == len(playlist_tracks)
                and len(missing_before) > 0
            )
            tools_dir_path = (
                Path(args.tools_dir).expanduser() if args.tools_dir else None
            )
            if use_playlist_command:
                run_result = run_spotdl_for_playlist(
                    playlist_url=_playlist_url(playlist),
                    audio_dir=cache_dirs["audio"],
                    spotdl_home=cache_dirs["spotdl_home"],
                    logs_dir=cache_dirs["logs"],
                    dry_run=args.spotdl_dry_run,
                    tools_dir=tools_dir_path,
                )
            else:
                run_result = run_spotdl_for_song_list(
                    urls=missing_before,
                    songs_file=cache_dirs["tmp"] / "songs.txt",
                    audio_dir=cache_dirs["audio"],
                    spotdl_home=cache_dirs["spotdl_home"],
                    logs_dir=cache_dirs["logs"],
                    dry_run=args.spotdl_dry_run,
                    tools_dir=tools_dir_path,
                )
            cache = update_download_records_from_audio(cache, cache_dirs["audio"])
            _mark_unmatched_requested_audio(
                cache, run_result.requested_urls, cache_dirs["audio"]
            )
        write_studify_cache(cache, out_path)
        if cache_dirs:
            _write_run_artifacts(
                cache_root=cache_dirs["root"],
                cache=cache,
                playlist=playlist,
                p_key=p_key,
                run_result=run_result,
                missing_before=missing_before,
                limit=args.limit,
            )
        if run_result and run_result.returncode != 0:
            raise SystemExit(
                f"spotDL failed with exit code {run_result.returncode}; see {run_result.stderr_path}"
            )
        print(
            f"Exported {len(tracks)} tracks -> {out_path} (Studify JSON schemaVersion 3)"
        )
        return 0

    rows = [normalize_track(item) for item in tracks]
    write_playlist_csv(rows, out_path)
    print(f"Exported {len(rows)} tracks -> {out_path} ({len(EXPECTED_HEADER)} columns)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
