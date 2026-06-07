"""CSV shaping and serialization for Spotify playlist tracks."""

from __future__ import annotations

import csv
from pathlib import Path
from typing import Any, Iterable

from . import EXPECTED_HEADER


def _join_csv_list(items: Iterable[dict[str, Any]], key: str) -> str:
    out = []
    for item in items:
        value = item.get(key)
        if value:
            out.append(str(value))
    return ", ".join(out)


def normalize_track(item: dict[str, Any]) -> dict[str, str]:
    track = item.get("track") or {}
    added_by = item.get("added_by") or {}
    album = track.get("album") or {}
    album_artists = album.get("artists") or []
    artists = track.get("artists") or []
    images = album.get("images") or []
    album_image = ""
    if images:
        album_image = images[0].get("url", "")

    return {
        "Track URI": track.get("uri", "") or "",
        "Track Name": track.get("name", "") or "",
        "Artist URI(s)": _join_csv_list(artists, "uri"),
        "Artist Name(s)": _join_csv_list(artists, "name"),
        "Album URI": album.get("uri", "") or "",
        "Album Name": album.get("name", "") or "",
        "Album Artist URI(s)": _join_csv_list(album_artists, "uri"),
        "Album Artist Name(s)": _join_csv_list(album_artists, "name"),
        "Album Release Date": album.get("release_date", "") or "",
        "Album Image URL": album_image,
        "Disc Number": str(track.get("disc_number") or ""),
        "Track Number": str(track.get("track_number") or ""),
        "Track Duration (ms)": str(track.get("duration_ms") or ""),
        "Track Preview URL": track.get("preview_url", "") or "",
        "Explicit": "true" if track.get("explicit") is True else "false",
        "Popularity": str(track.get("popularity") or ""),
        "ISRC": ((track.get("external_ids") or {}).get("isrc", "")) or "",
        "Added By": added_by.get("id", "") or added_by.get("uri", "") or "",
        "Added At": item.get("added_at", "") or "",
    }


def write_playlist_csv(rows: list[dict[str, str]], out_path: Path) -> Path:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(
            fh,
            fieldnames=EXPECTED_HEADER,
            quoting=csv.QUOTE_ALL,
            extrasaction="ignore",
        )
        writer.writeheader()
        for row in rows:
            writer.writerow(row)
    return out_path
