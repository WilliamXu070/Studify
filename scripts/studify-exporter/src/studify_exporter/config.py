"""Configuration helpers for the Studify Spotify playlist exporter."""

from __future__ import annotations

import os
from pathlib import Path


def _default_cache_path() -> Path:
    base = os.environ.get("STUDIFY_EXPORTER_CACHE_DIR")
    if base:
        return Path(base).expanduser()
    return Path.home() / ".studify-exporter" / "token.json"


def resolve_client_id(explicit: str | None) -> str:
    value = (explicit or "").strip()
    if value:
        return value

    env_value = os.environ.get("SPOTIFY_CLIENT_ID", "").strip()
    if env_value:
        return env_value

    raise ValueError(
        "Missing Spotify client id. Set SPOTIFY_CLIENT_ID or pass --client-id."
    )


def resolve_access_token(explicit: str | None) -> str | None:
    value = (explicit or "").strip()
    if value:
        return value

    env_value = os.environ.get("SPOTIFY_ACCESS_TOKEN", "").strip()
    if env_value:
        return env_value

    return None


def resolve_cache_path(explicit: str | None = None) -> Path:
    if explicit:
        return Path(explicit).expanduser()
    return _default_cache_path()
