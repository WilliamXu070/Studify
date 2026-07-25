"""Build, migrate, and persist the Studify schema-v3 offline cache."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.parse import unquote, urlparse

from .assets import download_artwork
from .spotify_client import Playlist


ArtworkDownloader = Callable[[str, Path, str], str]
SCHEMA_VERSION = 3
BACKUP_NAME = "studify-cache.pre-v3.json"


class CacheMigrationError(ValueError):
    """An existing cache cannot be migrated without rebuilding it."""


def _rebuild_required(detail: str) -> CacheMigrationError:
    return CacheMigrationError(f"rebuild-required: {detail}")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _mapping(value: Any, field: str) -> dict[str, Any]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise _rebuild_required(f"{field} must be an object")
    return value


def _unique_strings(values: Any) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for value in _list(values):
        text = str(value.get("url") if isinstance(value, dict) else value or "").strip()
        key = text.casefold()
        if text and key not in seen:
            seen.add(key)
            result.append(text)
    return result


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
    try:
        return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return None


def track_id_from_uri(uri: str) -> str:
    return uri.rsplit(":", 1)[-1] if uri.startswith("spotify:track:") else uri


def playlist_key(playlist: Playlist) -> str:
    return f"spotify:playlist:{playlist.id}"


def empty_studify_cache() -> dict[str, Any]:
    return {"schemaVersion": SCHEMA_VERSION, "updatedAt": "", "playlists": {}, "songs": {}}


def _canonical_playlist_uri(value: Any) -> str:
    raw = str(value or "").strip()
    if raw.startswith("spotify:playlist:"):
        return raw
    marker = "/playlist/"
    if marker in raw:
        identifier = raw.split(marker, 1)[1].split("?", 1)[0].split("/", 1)[0]
        return f"spotify:playlist:{identifier}" if identifier else ""
    return raw


def _canonical_song_uri(value: Any) -> str:
    raw = str(value or "").strip()
    if raw.startswith("spotify:track:"):
        return raw
    marker = "/track/"
    if marker in raw:
        identifier = raw.split(marker, 1)[1].split("?", 1)[0].split("/", 1)[0]
        return f"spotify:track:{identifier}" if identifier else ""
    return raw


def _split_location(value: Any, cache_root: Path | None = None) -> str:
    raw = str(value or "").strip()
    if not raw or raw.startswith(("http://", "https://")):
        return ""
    candidate = raw
    if raw.startswith("file:"):
        parsed = urlparse(raw)
        candidate = unquote(parsed.path)
        if os.name == "nt" and candidate.startswith("/") and len(candidate) > 2 and candidate[2] == ":":
            candidate = candidate[1:]
    if cache_root:
        try:
            return Path(candidate).resolve().relative_to(cache_root.resolve()).as_posix()
        except (OSError, ValueError):
            pass
    return candidate.replace("\\", "/")


def _image(local: Any = "", remote: Any = "", candidates: Any = None, cache_root: Path | None = None) -> dict[str, Any]:
    local_text = str(local or "")
    remote_text = str(remote or "")
    if local_text.startswith(("http://", "https://")) and not remote_text:
        remote_text, local_text = local_text, ""
    all_candidates = _unique_strings(_list(candidates) + ([remote_text] if remote_text else []))
    return {
        "local": _split_location(local_text, cache_root),
        "remote": remote_text,
        "candidates": all_candidates,
    }


def _music(
    local: Any = "",
    status: Any = "metadata",
    cache_root: Path | None = None,
    details: Any = None,
) -> dict[str, Any]:
    local_text = _split_location(local, cache_root)
    result: dict[str, Any] = {
        "local": local_text,
        "status": "audio" if local_text else "metadata",
    }
    source = details if isinstance(details, dict) else {}
    if not local_text:
        return result
    for field in (
        "localRoot",
        "duration",
        "durationMs",
        "size",
        "mtime",
        "mtimeMs",
        "artworkIdentity",
        "error",
    ):
        if field in source and source[field] is not None:
            result[field] = source[field]
    if isinstance(source.get("provenance"), dict):
        result["provenance"] = dict(source["provenance"])
    return result


def _merge_images(current: Any, incoming: Any) -> dict[str, Any]:
    current_image = current if isinstance(current, dict) else {}
    incoming_image = incoming if isinstance(incoming, dict) else {}
    local = incoming_image.get("local") or current_image.get("local") or ""
    remote = incoming_image.get("remote") or current_image.get("remote") or ""
    candidates = _unique_strings(
        _list(incoming_image.get("candidates"))
        + _list(current_image.get("candidates"))
        + ([remote] if remote else [])
    )
    return _image(local, remote, candidates)


def _membership(uri: str, name: Any, position: Any, date_added: Any = "", timestamp: Any = None) -> dict[str, Any]:
    try:
        normalized_position = int(position)
    except (TypeError, ValueError):
        normalized_position = None
    date_text = str(date_added or "")
    return {
        "uri": uri,
        "name": str(name or ""),
        "position": normalized_position,
        "dateAdded": date_text,
        "dateAddedTimestamp": timestamp if timestamp is not None else timestamp_ms(date_text),
    }


def _merge_memberships(*groups: Any) -> list[dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}
    for group in groups:
        for item in _list(group):
            if not isinstance(item, dict):
                continue
            uri = _canonical_playlist_uri(item.get("uri") or item.get("playlistKey"))
            if uri:
                merged[uri.casefold()] = {**merged.get(uri.casefold(), {}), **item, "uri": uri}
    return sorted(merged.values(), key=lambda item: (str(item.get("name") or ""), int(item.get("position") or 0)))


def _normalize_v3(cache: dict[str, Any], cache_root: Path | None = None) -> dict[str, Any]:
    playlists = _mapping(cache.get("playlists"), "playlists")
    songs = _mapping(cache.get("songs"), "songs")
    normalized = empty_studify_cache()
    normalized["updatedAt"] = str(cache.get("updatedAt") or "")

    for key, source in playlists.items():
        if not isinstance(source, dict):
            raise _rebuild_required(f"playlist {key!r} must be an object")
        uri = _canonical_playlist_uri(source.get("uri") or source.get("playlistKey") or source.get("key") or key)
        if not uri:
            raise _rebuild_required(f"playlist {key!r} has no identity")
        tracks: list[dict[str, Any]] = []
        for index, item in enumerate(_list(source.get("tracks")), start=1):
            if not isinstance(item, dict):
                raise _rebuild_required(f"playlist {uri!r} contains a malformed track reference")
            song_uri = _canonical_song_uri(item.get("uri") or item.get("songKey") or item.get("trackKey"))
            if song_uri:
                tracks.append({
                    "uri": song_uri,
                    "position": int(item.get("position") or index),
                    "dateAdded": str(item.get("dateAdded") or item.get("dateAddedText") or ""),
                    "dateAddedTimestamp": item.get("dateAddedTimestamp"),
                    "addedBy": str(item.get("addedBy") or ""),
                })
        tracks.sort(key=lambda item: item["position"])
        image = source.get("image") if isinstance(source.get("image"), dict) else {}
        normalized["playlists"][uri] = {
            "uri": uri,
            "id": str(source.get("id") or uri.rsplit(":", 1)[-1]),
            "name": str(source.get("name") or "Spotify playlist"),
            "owner": str(source.get("owner") or source.get("ownerName") or ""),
            "kind": str(source.get("kind") or ("liked-songs" if uri == "spotify:collection:tracks" else "playlist")),
            "catalogSource": str(source.get("catalogSource") or ""),
            "catalogSeenAt": str(source.get("catalogSeenAt") or ""),
            "nativeMountedAt": str(source.get("nativeMountedAt") or ""),
            "image": _image(image.get("local"), image.get("remote"), image.get("candidates"), cache_root),
            "tracks": tracks,
        }

    for key, source in songs.items():
        if not isinstance(source, dict):
            raise _rebuild_required(f"song {key!r} must be an object")
        uri = _canonical_song_uri(source.get("uri") or source.get("songKey") or source.get("key") or key)
        if not uri:
            raise _rebuild_required(f"song {key!r} has no identity")
        image = source.get("image") if isinstance(source.get("image"), dict) else {}
        music = source.get("music") if isinstance(source.get("music"), dict) else {}
        normalized["songs"][uri] = {
            "uri": uri,
            "id": str(source.get("id") or track_id_from_uri(uri)),
            "name": str(source.get("name") or source.get("title") or "Untitled track"),
            "authors": _unique_strings(source.get("authors") or source.get("artists") or source.get("artistList")),
            "album": str(source.get("album") or ""),
            "image": _image(image.get("local"), image.get("remote"), image.get("candidates"), cache_root),
            "music": _music(music.get("local"), music.get("status"), cache_root, music),
            "lengthMs": source.get("lengthMs", source.get("durationMs")),
            "lengthText": str(source.get("lengthText") or source.get("duration") or ""),
            "playlists": _merge_memberships(source.get("playlists")),
        }

    playlist_uris = {key.casefold() for key in normalized["playlists"]}
    for playlist in normalized["playlists"].values():
        for track in playlist["tracks"]:
            song = normalized["songs"].get(track["uri"])
            if song:
                song["playlists"] = _merge_memberships(song["playlists"], [
                    _membership(playlist["uri"], playlist["name"], track["position"], track["dateAdded"], track["dateAddedTimestamp"])
                ])
    for song in normalized["songs"].values():
        song["playlists"] = [item for item in song["playlists"] if item["uri"].casefold() in playlist_uris]
    return normalized


def _migrate_v2(cache: dict[str, Any], cache_root: Path | None = None) -> dict[str, Any]:
    playlists = _mapping(cache.get("playlists"), "playlists")
    songs = _mapping(cache.get("songs"), "songs")
    downloads = _mapping(cache.get("downloads"), "downloads")
    reverse = _mapping(cache.get("songPlaylists"), "songPlaylists")
    migrated = empty_studify_cache()
    migrated["updatedAt"] = str(cache.get("updatedAt") or "")

    for key, source in playlists.items():
        if not isinstance(source, dict):
            raise _rebuild_required(f"playlist {key!r} must be an object")
        uri = _canonical_playlist_uri(source.get("uri") or source.get("playlistKey") or source.get("key") or key)
        refs = _list(source.get("trackRefs")) or [
            {"songKey": song_key, "position": index}
            for index, song_key in enumerate(_list(source.get("trackKeys")), start=1)
        ]
        tracks = []
        for index, ref in enumerate(refs, start=1):
            if not isinstance(ref, dict):
                raise _rebuild_required(f"playlist {uri!r} contains a malformed track reference")
            song_uri = _canonical_song_uri(ref.get("songKey") or ref.get("trackKey"))
            if song_uri:
                tracks.append({
                    "uri": song_uri,
                    "position": int(ref.get("position") or index),
                    "dateAdded": str(ref.get("dateAdded") or ref.get("dateAddedText") or ""),
                    "dateAddedTimestamp": ref.get("dateAddedTimestamp"),
                    "addedBy": str(ref.get("addedBy") or ""),
                })
        migrated["playlists"][uri] = {
            "uri": uri,
            "id": uri.rsplit(":", 1)[-1],
            "name": str(source.get("name") or "Spotify playlist"),
            "owner": str(source.get("ownerName") or source.get("owner") or ""),
            "image": _image(source.get("imageUrl"), source.get("remoteImageUrl"), source.get("imageCandidates"), cache_root),
            "tracks": sorted(tracks, key=lambda item: item["position"]),
        }

    for key, source in songs.items():
        if not isinstance(source, dict):
            raise _rebuild_required(f"song {key!r} must be an object")
        uri = _canonical_song_uri(source.get("uri") or source.get("songKey") or source.get("key") or key)
        download = downloads.get(key) or downloads.get(uri) or {}
        if not isinstance(download, dict):
            raise _rebuild_required(f"download {key!r} must be an object")
        local = download.get("localMediaUrl") or download.get("localDownloadUrl") or download.get("localFilePath") or source.get("localMediaUrl")
        memberships = []
        for item in _list(reverse.get(key) or reverse.get(uri)):
            if isinstance(item, dict):
                playlist_uri = _canonical_playlist_uri(item.get("playlistKey") or item.get("uri"))
                if playlist_uri:
                    memberships.append(_membership(playlist_uri, item.get("playlistName") or item.get("name"), item.get("position"), item.get("dateAdded") or item.get("dateAddedText"), item.get("dateAddedTimestamp")))
        migrated["songs"][uri] = {
            "uri": uri,
            "id": track_id_from_uri(uri),
            "name": str(source.get("title") or source.get("name") or "Untitled track"),
            "authors": _unique_strings(source.get("artists") or source.get("artistList") or source.get("authors")),
            "album": str(source.get("album") or ""),
            "image": _image(source.get("imageUrl"), source.get("remoteImageUrl"), source.get("imageCandidates"), cache_root),
            "music": _music(local, download.get("status"), cache_root),
            "lengthMs": source.get("durationMs", source.get("lengthMs")),
            "lengthText": str(source.get("duration") or source.get("lengthText") or ""),
            "playlists": memberships,
        }
    return _normalize_v3(migrated, cache_root)


def _migrate_v1(cache: dict[str, Any], cache_root: Path | None = None) -> dict[str, Any]:
    playlists = _mapping(cache.get("playlists"), "playlists")
    tracks = _mapping(cache.get("tracks"), "tracks")
    playlist_tracks = _mapping(cache.get("playlistTracks"), "playlistTracks")
    downloads = _mapping(cache.get("downloads"), "downloads")
    synthetic_v2 = {
        "schemaVersion": 2,
        "updatedAt": str((cache.get("profile") or {}).get("builtAt") if isinstance(cache.get("profile"), dict) else ""),
        "playlists": {},
        "songs": tracks,
        "songPlaylists": {},
        "downloads": downloads,
    }
    for key, source in playlists.items():
        if not isinstance(source, dict):
            raise _rebuild_required(f"playlist {key!r} must be an object")
        refs = playlist_tracks.get(key) or source.get("trackRefs") or source.get("trackKeys") or []
        normalized_refs = []
        for index, item in enumerate(_list(refs), start=1):
            if isinstance(item, dict):
                normalized_refs.append({**item, "songKey": item.get("songKey") or item.get("trackKey") or item.get("key") or item.get("uri")})
            else:
                normalized_refs.append({"songKey": item, "position": index})
        synthetic_v2["playlists"][key] = {**source, "trackRefs": normalized_refs}
        for index, ref in enumerate(normalized_refs, start=1):
            song_key = str(ref.get("songKey") or "")
            if song_key:
                synthetic_v2["songPlaylists"].setdefault(song_key, []).append({
                    "playlistKey": key,
                    "playlistName": source.get("name"),
                    "position": ref.get("position") or index,
                    "dateAdded": ref.get("dateAdded") or ref.get("dateAddedText"),
                    "dateAddedTimestamp": ref.get("dateAddedTimestamp"),
                })
    return _migrate_v2(synthetic_v2, cache_root)


def migrate_to_v3(cache: dict[str, Any], cache_root: Path | None = None) -> dict[str, Any]:
    if not isinstance(cache, dict):
        raise _rebuild_required("cache root must be an object")
    version = cache.get("schemaVersion")
    if version == 3:
        return _normalize_v3(cache, cache_root)
    if version == 2:
        return _migrate_v2(cache, cache_root)
    if version == 1 and isinstance(cache.get("tracks"), dict) and isinstance(cache.get("playlistTracks"), dict):
        return _migrate_v1(cache, cache_root)
    raise _rebuild_required(f"unsupported or unrecognizable cache schemaVersion {version!r}")


def best_image_url(images: list[dict[str, Any]]) -> str:
    return str(images[0].get("url") or "") if images else ""


def build_studify_cache(
    playlist: Playlist,
    items: list[dict[str, Any]],
    *,
    artwork_dir: Path | None = None,
    download_images: bool = True,
    artwork_downloader: ArtworkDownloader = download_artwork,
) -> dict[str, Any]:
    now = _now()
    p_key = playlist_key(playlist)
    playlist_remote = playlist.image_url
    playlist_local = ""
    if download_images and artwork_dir and playlist_remote:
        playlist_local = artwork_downloader(playlist_remote, artwork_dir, f"playlist-{playlist.id}")
    cache = empty_studify_cache()
    cache["updatedAt"] = now
    refs: list[dict[str, Any]] = []
    for index, item in enumerate(items, start=1):
        track = item.get("track") or {}
        uri = _canonical_song_uri(track.get("uri"))
        if not uri:
            continue
        album = track.get("album") or {}
        authors = [str(artist.get("name") or "") for artist in _list(track.get("artists")) if isinstance(artist, dict) and artist.get("name")]
        remote = best_image_url(_list(album.get("images")))
        local = ""
        if download_images and artwork_dir and remote:
            local = artwork_downloader(remote, artwork_dir, f"track-{track_id_from_uri(uri)}")
        added_at = str(item.get("added_at") or "")
        ref = {"uri": uri, "position": index, "dateAdded": added_at, "dateAddedTimestamp": timestamp_ms(added_at), "addedBy": str((item.get("added_by") or {}).get("id") or (item.get("added_by") or {}).get("uri") or "")}
        refs.append(ref)
        cache["songs"][uri] = {
            "uri": uri,
            "id": track_id_from_uri(uri),
            "name": str(track.get("name") or "Untitled track"),
            "authors": authors,
            "album": str(album.get("name") or ""),
            "image": _image(local, remote, [remote] if remote else []),
            "music": _music(),
            "lengthMs": track.get("duration_ms"),
            "lengthText": format_duration_ms(track.get("duration_ms")),
            "playlists": [_membership(p_key, playlist.name, index, added_at, timestamp_ms(added_at))],
        }
    cache["playlists"][p_key] = {
        "uri": p_key,
        "id": playlist.id,
        "name": playlist.name,
        "owner": playlist.owner_name,
        "image": _image(playlist_local, playlist_remote, [playlist_remote] if playlist_remote else []),
        "tracks": refs,
    }
    return cache


def _atomic_json_write(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(payload, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    except Exception:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise


def write_studify_cache(cache: dict[str, Any], out_path: Path) -> Path:
    _atomic_json_write(out_path, migrate_to_v3(cache, out_path.parent))
    return out_path


def read_studify_cache(path: Path) -> dict[str, Any]:
    if not path.exists():
        return empty_studify_cache()
    try:
        parsed = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as exc:
        raise _rebuild_required(f"cannot parse {path}: {exc}") from exc
    migrated = migrate_to_v3(parsed, path.parent)
    if parsed.get("schemaVersion") in (1, 2):
        backup = path.with_name(BACKUP_NAME)
        if not backup.exists():
            descriptor, temporary = tempfile.mkstemp(prefix=f".{backup.name}.", suffix=".tmp", dir=path.parent)
            os.close(descriptor)
            try:
                shutil.copyfile(path, temporary)
                os.replace(temporary, backup)
            except Exception:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
                raise
        _atomic_json_write(path, migrated)
    return migrated


def merge_studify_caches(existing: dict[str, Any], incoming: dict[str, Any]) -> dict[str, Any]:
    merged = migrate_to_v3(existing)
    next_cache = migrate_to_v3(incoming)
    merged["updatedAt"] = _now()
    for uri, playlist in next_cache["playlists"].items():
        current = merged["playlists"].get(uri) or {}
        merged["playlists"][uri] = {
            **playlist,
            "image": _merge_images(current.get("image"), playlist.get("image")),
        }
    for uri, song in next_cache["songs"].items():
        current = merged["songs"].get(uri) or {}
        music = current.get("music") if isinstance(current.get("music"), dict) else {}
        merged["songs"][uri] = {
            **song,
            "image": _merge_images(current.get("image"), song.get("image")),
            "music": music if music.get("local") else song["music"],
            "playlists": _merge_memberships(current.get("playlists"), song.get("playlists")),
        }
    return _normalize_v3(merged)


def find_audio_file(audio_dir: Path, track_id: str) -> Path | None:
    for suffix in (".mp3", ".m4a", ".opus", ".ogg", ".flac", ".wav"):
        candidate = audio_dir / f"{track_id}{suffix}"
        if candidate.exists():
            return candidate
    return None


def update_download_records_from_audio(cache: dict[str, Any], audio_dir: Path) -> dict[str, Any]:
    normalized = migrate_to_v3(cache)
    for song_uri, song in normalized["songs"].items():
        audio_path = find_audio_file(audio_dir, track_id_from_uri(song_uri))
        if audio_path:
            song["music"] = _music(audio_path, "audio", audio_dir.parent)
        elif not song.get("music", {}).get("local"):
            song["music"] = _music()
    return normalized
