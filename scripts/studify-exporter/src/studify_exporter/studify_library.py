"""Build Studify offline cache JSON from Spotify playlist API data."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from .assets import download_artwork, path_to_file_uri
from .spotify_client import Playlist


ArtworkDownloader = Callable[[str, Path, str], str]


def format_duration_ms(value: Any) -> str:
    try:
        total_seconds = max(0, int(value) // 1000)
    except (TypeError, ValueError):
        return ""
    minutes, seconds = divmod(total_seconds, 60)
    return f"{minutes}:{seconds:02d}"


def timestamp_ms(value: str) -> int | None:
    if not value:
        return None
    text = value.replace("Z", "+00:00")
    try:
        return int(datetime.fromisoformat(text).timestamp() * 1000)
    except ValueError:
        return None


def track_id_from_uri(uri: str) -> str:
    if uri.startswith("spotify:track:"):
        return uri.rsplit(":", 1)[-1]
    return uri


def playlist_key(playlist: Playlist) -> str:
    return f"spotify:playlist:{playlist.id}"


def empty_studify_cache() -> dict[str, Any]:
    return {
        "schemaVersion": 2,
        "updatedAt": "",
        "playlists": {},
        "songs": {},
        "songPlaylists": {},
        "downloads": {},
        "indexes": {
            "playlistAliases": {},
            "songAliases": {},
            "downloadedSongKeys": [],
        },
    }


def best_image_url(images: list[dict[str, Any]]) -> str:
    if not images:
        return ""
    return str(images[0].get("url") or "")


def build_studify_cache(
    playlist: Playlist,
    items: list[dict[str, Any]],
    *,
    artwork_dir: Path | None = None,
    download_images: bool = True,
    artwork_downloader: ArtworkDownloader = download_artwork,
) -> dict[str, Any]:
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    p_key = playlist_key(playlist)
    playlist_remote_image = playlist.image_url
    playlist_image = playlist_remote_image
    if download_images and artwork_dir and playlist_remote_image:
        playlist_image = artwork_downloader(playlist_remote_image, artwork_dir, f"playlist-{playlist.id}")

    cache: dict[str, Any] = empty_studify_cache()
    cache["updatedAt"] = now
    cache["indexes"]["playlistAliases"][playlist.name] = p_key
    cache["indexes"]["playlistAliases"][playlist.uri] = p_key

    refs: list[dict[str, Any]] = []
    for index, item in enumerate(items, start=1):
        track = item.get("track") or {}
        uri = str(track.get("uri") or "")
        if not uri:
            continue
        song_key = uri
        album = track.get("album") or {}
        artists = track.get("artists") or []
        artist_names = [str(artist.get("name") or "") for artist in artists if artist.get("name")]
        remote_image = best_image_url(album.get("images") or [])
        image_url = remote_image
        if download_images and artwork_dir and remote_image:
            image_url = artwork_downloader(remote_image, artwork_dir, f"track-{track_id_from_uri(song_key)}")
        added_at = str(item.get("added_at") or "")
        added_ts = timestamp_ms(added_at)
        duration_ms = track.get("duration_ms")

        cache["songs"][song_key] = {
            "songKey": song_key,
            "key": song_key,
            "uri": uri,
            "spotifyHref": ((track.get("external_urls") or {}).get("spotify") or ""),
            "title": str(track.get("name") or "Untitled track"),
            "artists": artist_names,
            "artistList": artist_names,
            "album": str(album.get("name") or ""),
            "albumUri": str(album.get("uri") or ""),
            "duration": format_duration_ms(duration_ms),
            "durationMs": duration_ms,
            "explicit": bool(track.get("explicit")),
            "imageUrl": image_url,
            "remoteImageUrl": remote_image,
            "imageCandidates": [candidate for candidate in [image_url, remote_image] if candidate],
            "metadataAvailable": True,
        }

        ref = {
            "songKey": song_key,
            "trackKey": song_key,
            "playlistKey": p_key,
            "playlistName": playlist.name,
            "position": index,
            "dateAdded": added_at,
            "dateAddedText": added_at,
            "dateAddedTimestamp": added_ts,
            "addedBy": str((item.get("added_by") or {}).get("id") or (item.get("added_by") or {}).get("uri") or ""),
            "capturedAt": now,
        }
        refs.append(ref)
        cache["songPlaylists"][song_key] = [
            {
                "playlistKey": p_key,
                "playlistName": playlist.name,
                "position": index,
                "dateAddedText": added_at,
                "dateAddedTimestamp": added_ts,
                "seenAt": now,
            }
        ]
        cache["downloads"][song_key] = {
            "songKey": song_key,
            "status": "metadata",
            "localMediaUrl": "",
            "localDownloadUrl": "",
            "localFileName": "",
            "localDownloadFile": "",
            "localFilePath": "",
            "downloadedAt": now,
            "sourcePlaylistKey": p_key,
            "sourcePlaylistName": playlist.name,
            "unavailableReason": "metadata exported; local audio not matched",
        }
        cache["indexes"]["songAliases"][song_key] = song_key
        cache["indexes"]["songAliases"][track_id_from_uri(song_key)] = song_key

    cache["playlists"][p_key] = {
        "key": p_key,
        "playlistKey": p_key,
        "uri": playlist.uri,
        "href": playlist.href,
        "name": playlist.name,
        "ownerName": playlist.owner_name,
        "imageUrl": playlist_image,
        "remoteImageUrl": playlist_remote_image,
        "imageCandidates": [candidate for candidate in [playlist_image, playlist_remote_image] if candidate],
        "source": "studify-exporter",
        "trackCount": len(refs),
        "availableTrackCount": 0,
        "unavailableTrackCount": len(refs),
        "downloadStatus": "metadata",
        "trackRefs": refs,
        "trackKeys": [ref["songKey"] for ref in refs],
        "capturedAt": now,
    }
    return cache


def write_studify_cache(cache: dict[str, Any], out_path: Path) -> Path:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(cache, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return out_path


def read_studify_cache(path: Path) -> dict[str, Any]:
    if not path.exists():
        return empty_studify_cache()
    parsed = json.loads(path.read_text(encoding="utf-8"))
    if parsed.get("schemaVersion") != 2:
        raise ValueError(f"Studify cache must be schemaVersion 2: {path}")
    return normalize_studify_cache(parsed)


def normalize_studify_cache(cache: dict[str, Any] | None) -> dict[str, Any]:
    normalized = empty_studify_cache()
    if not isinstance(cache, dict):
        return normalized
    normalized["updatedAt"] = str(cache.get("updatedAt") or "")
    for key in ("playlists", "songs", "songPlaylists", "downloads"):
        value = cache.get(key)
        normalized[key] = value if isinstance(value, dict) else {}
    indexes = cache.get("indexes") if isinstance(cache.get("indexes"), dict) else {}
    normalized["indexes"]["playlistAliases"] = indexes.get("playlistAliases") if isinstance(indexes.get("playlistAliases"), dict) else {}
    normalized["indexes"]["songAliases"] = indexes.get("songAliases") if isinstance(indexes.get("songAliases"), dict) else {}
    normalized["indexes"]["downloadedSongKeys"] = indexes.get("downloadedSongKeys") if isinstance(indexes.get("downloadedSongKeys"), list) else []
    return normalized


def merge_studify_caches(existing: dict[str, Any], incoming: dict[str, Any]) -> dict[str, Any]:
    merged = normalize_studify_cache(existing)
    next_cache = normalize_studify_cache(incoming)
    merged["updatedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    merged["playlists"].update(next_cache["playlists"])
    merged["songs"].update(next_cache["songs"])
    for song_key, memberships in next_cache["songPlaylists"].items():
        current = merged["songPlaylists"].get(song_key)
        merged["songPlaylists"][song_key] = merge_memberships(current, memberships)
    for song_key, next_download in next_cache["downloads"].items():
        current_download = merged["downloads"].get(song_key)
        if current_download and current_download.get("status") == "audio":
            merged["downloads"][song_key] = dict(current_download)
        else:
            merged["downloads"][song_key] = dict(next_download)
    merged["indexes"]["playlistAliases"].update(next_cache["indexes"]["playlistAliases"])
    merged["indexes"]["songAliases"].update(next_cache["indexes"]["songAliases"])
    refresh_downloaded_song_keys(merged)
    return merged


def merge_memberships(current: Any, incoming: Any) -> list[dict[str, Any]]:
    by_playlist: dict[str, dict[str, Any]] = {}
    for membership in listify(current) + listify(incoming):
        if not isinstance(membership, dict):
            continue
        playlist = str(membership.get("playlistKey") or "")
        if not playlist:
            continue
        by_playlist[playlist] = {**by_playlist.get(playlist, {}), **membership}
    return list(by_playlist.values())


def listify(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def refresh_downloaded_song_keys(cache: dict[str, Any]) -> None:
    downloads = cache.get("downloads") if isinstance(cache.get("downloads"), dict) else {}
    cache.setdefault("indexes", {}).setdefault("downloadedSongKeys", [])
    cache["indexes"]["downloadedSongKeys"] = [
        song_key for song_key, download in downloads.items()
        if isinstance(download, dict) and download.get("status") == "audio"
    ]


def find_audio_file(audio_dir: Path, track_id: str) -> Path | None:
    for suffix in (".mp3", ".m4a", ".opus", ".ogg", ".flac", ".wav"):
        candidate = audio_dir / f"{track_id}{suffix}"
        if candidate.exists():
            return candidate
    return None


def update_download_records_from_audio(cache: dict[str, Any], audio_dir: Path) -> dict[str, Any]:
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    for song_key, song in (cache.get("songs") or {}).items():
        track_id = track_id_from_uri(song_key)
        audio_path = find_audio_file(audio_dir, track_id)
        current = dict((cache.get("downloads") or {}).get(song_key) or {})
        if audio_path:
            cache["downloads"][song_key] = {
                **current,
                "songKey": song_key,
                "status": "audio",
                "localMediaUrl": path_to_file_uri(audio_path),
                "localDownloadUrl": path_to_file_uri(audio_path),
                "localFileName": audio_path.name,
                "localDownloadFile": audio_path.name,
                "localFilePath": str(audio_path.resolve()),
                "downloadedAt": current.get("downloadedAt") or now,
                "unavailableReason": "",
            }
        else:
            cache["downloads"][song_key] = {
                **current,
                "songKey": song_key,
                "status": current.get("status") or "metadata",
                "unavailableReason": current.get("unavailableReason") or "metadata exported; local audio not matched",
            }
    refresh_downloaded_song_keys(cache)
    return cache
