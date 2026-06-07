"""Artwork asset helpers for Studify JSON exports."""

from __future__ import annotations

import mimetypes
import re
from pathlib import Path
from urllib.parse import urlparse

import requests


def safe_asset_stem(value: str) -> str:
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", value.strip()).strip("-")
    return stem or "asset"


def path_to_file_uri(path: Path) -> str:
    return path.resolve().as_uri()


def extension_from_url(url: str, content_type: str = "") -> str:
    parsed = urlparse(url)
    suffix = Path(parsed.path).suffix.lower()
    if suffix in {".jpg", ".jpeg", ".png", ".webp"}:
        return suffix
    guessed = mimetypes.guess_extension(content_type.split(";", 1)[0].strip()) if content_type else None
    if guessed in {".jpg", ".jpeg", ".png", ".webp"}:
        return guessed
    return ".jpg"


def download_artwork(url: str, output_dir: Path, stem: str, session: requests.Session | None = None) -> str:
    if not url:
        return ""
    output_dir.mkdir(parents=True, exist_ok=True)
    safe_stem = safe_asset_stem(stem)
    for suffix in (".jpg", ".jpeg", ".png", ".webp"):
        existing = output_dir / f"{safe_stem}{suffix}"
        if existing.exists():
            return path_to_file_uri(existing)
    http = session or requests.Session()
    response = http.get(url, timeout=20)
    response.raise_for_status()
    suffix = extension_from_url(url, response.headers.get("Content-Type", ""))
    path = output_dir / f"{safe_stem}{suffix}"
    path.write_bytes(response.content)
    return path_to_file_uri(path)
