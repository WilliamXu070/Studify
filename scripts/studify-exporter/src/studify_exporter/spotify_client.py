"""Spotify API client helpers for playlist lookup and track extraction."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

import requests


def _api_request(
    session: requests.Session, method: str, url: str, *, timeout: float = 15.0, **kwargs: Any
) -> dict[str, Any]:
    while True:
        if "timeout" not in kwargs:
            kwargs["timeout"] = timeout
        resp = session.request(method, url, **kwargs)
        if resp.status_code == 429:
            retry_after = float(resp.headers.get("Retry-After", "1"))
            time.sleep(min(retry_after, 30))
            continue
        if resp.status_code >= 400:
            raise RuntimeError(f"{method} {url} failed: {resp.status_code} {resp.text}")
        return resp.json()


def _strip_playlist_id(value: str) -> str:
    if value.startswith("spotify:playlist:"):
        return value.split(":", 2)[-1]
    if "open.spotify.com/playlist/" in value:
        marker = "open.spotify.com/playlist/"
        after = value.split(marker, 1)[1]
        return after.split("?", 1)[0]
    return value


@dataclass(frozen=True)
class Playlist:
    id: str
    name: str
    tracks_total: int
    owner_name: str = ""
    uri: str = ""
    href: str = ""
    image_url: str = ""


def _playlist_from_api(item: dict[str, Any]) -> Playlist:
    images = item.get("images") or []
    owner = item.get("owner") or {}
    external_urls = item.get("external_urls") or {}
    playlist_id = item.get("id", "") or ""
    return Playlist(
        id=playlist_id,
        name=item.get("name", "") or "",
        tracks_total=(item.get("tracks") or {}).get("total", 0),
        owner_name=owner.get("display_name", "") or owner.get("id", "") or "",
        uri=item.get("uri", "") or (f"spotify:playlist:{playlist_id}" if playlist_id else ""),
        href=external_urls.get("spotify", "") or "",
        image_url=(images[0].get("url", "") if images else "") or "",
    )


def list_user_playlists(session: requests.Session, *, limit: int = 50) -> list[Playlist]:
    endpoint = "https://api.spotify.com/v1/me/playlists"
    playlists: list[Playlist] = []
    params = {"limit": limit}
    while endpoint:
        payload = _api_request(session, "GET", endpoint, params=params)
        for item in payload.get("items", []):
            playlists.append(_playlist_from_api(item))
        endpoint = payload.get("next")
        params = {}
    return playlists


def search_playlist_by_query(session: requests.Session, query: str, *, limit: int = 50) -> list[Playlist]:
    # Query user's playlists first (stable + fast, avoids global API noise).
    query_lower = query.lower()
    playlists = list_user_playlists(session, limit=50)
    exact = [p for p in playlists if p.name.lower() == query_lower]
    if exact:
        return exact
    contains = [p for p in playlists if query_lower in p.name.lower()]
    return contains[:limit]


def resolve_playlist(session: requests.Session, playlist_ref: str) -> Playlist:
    playlist_id = _strip_playlist_id(playlist_ref.strip())
    if ":" in playlist_id or "open.spotify.com" in playlist_id:
        raise ValueError(f"Could not parse playlist reference: {playlist_ref}")
    candidate = _api_request(
        session,
        "GET",
        f"https://api.spotify.com/v1/playlists/{playlist_id}",
    )
    if not candidate.get("id"):
        raise RuntimeError("Playlist not found or no permission.")
    return _playlist_from_api(candidate)


def get_playlist_tracks(
    session: requests.Session,
    playlist_id: str,
    *,
    page_size: int = 100,
    max_items: int | None = None,
) -> list[dict[str, Any]]:
    endpoint = f"https://api.spotify.com/v1/playlists/{playlist_id}/tracks"
    params = {
        "fields": (
            "items(added_at,added_by(id,uri),track(name,uri,duration_ms,disc_number,track_number,"
            "preview_url,explicit,popularity,external_ids(isrc),external_urls(spotify),artists(id,name,uri),"
            "album(name,uri,release_date,images,url,artists(id,name,uri))),next,limit,offset,total"
        ),
        "limit": min(page_size, max_items) if max_items else page_size,
    }
    tracks: list[dict[str, Any]] = []
    while endpoint:
        payload = _api_request(session, "GET", endpoint, params=params)
        for item in payload.get("items", []):
            if not item or not item.get("track"):
                continue
            tracks.append(item)
            if max_items and len(tracks) >= max_items:
                return tracks
        endpoint = payload.get("next")
        params = {}
    return tracks


def create_session(access_token: str) -> requests.Session:
    sess = requests.Session()
    sess.headers.update(
        {
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json",
        }
    )
    return sess
