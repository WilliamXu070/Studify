"""Spotify OAuth helpers using Authorization Code + PKCE."""

from __future__ import annotations

import base64
import hashlib
import json
import random
import string
import threading
import time
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse
import webbrowser

import requests


SPOTIFY_AUTH_URL = "https://accounts.spotify.com/authorize"
SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token"


@dataclass
class TokenData:
    access_token: str
    token_type: str
    expires_at: float
    refresh_token: str | None
    scope: str
    account_id: str | None = None
    last_used_at: float | None = None

    def is_expired(self, skew_seconds: int = 120) -> bool:
        return time.time() + skew_seconds >= self.expires_at


def _random_text(length: int) -> str:
    alphabet = string.ascii_letters + string.digits + "-._~"
    return "".join(random.choice(alphabet) for _ in range(length))


def _code_verifier() -> str:
    # Spotify requires between 43-128 chars.
    return _random_text(64)


def _code_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("utf-8")).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def _load_raw_token(cache_path: Path) -> dict[str, Any] | None:
    if not cache_path.exists():
        return None
    try:
        return json.loads(cache_path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _write_raw_token(cache_path: Path, payload: dict[str, Any]) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _to_token_data(payload: dict[str, Any]) -> TokenData:
    expires_in = int(payload["expires_in"])
    return TokenData(
        access_token=payload["access_token"],
        token_type=payload.get("token_type", "Bearer"),
        expires_at=time.time() + max(0, expires_in),
        refresh_token=payload.get("refresh_token"),
        scope=payload.get("scope", ""),
    )


def _fetch_profile(token: str, timeout_seconds: float = 5.0) -> dict[str, Any] | None:
    try:
        response = requests.get(
            "https://api.spotify.com/v1/me",
            headers={"Authorization": f"Bearer {token}"},
            timeout=timeout_seconds,
        )
    except Exception:
        return None
    if response.status_code != 200:
        return None
    try:
        return response.json()
    except Exception:
        return None


def _token_is_reachable(token: str, timeout_seconds: float = 5.0) -> bool:
    return _fetch_profile(token, timeout_seconds=timeout_seconds) is not None


def load_stored_token(cache_path: Path) -> list[TokenData]:
    raw = _load_raw_token(cache_path)
    if not raw:
        return []

    if isinstance(raw, dict) and "tokens" in raw and isinstance(raw["tokens"], list):
        tokens = []
        for item in raw["tokens"]:
            if not isinstance(item, dict):
                continue
            try:
                token = TokenData(
                    access_token=item["access_token"],
                    token_type=item.get("token_type", "Bearer"),
                    expires_at=float(item["expires_at"]),
                    refresh_token=item.get("refresh_token"),
                    scope=item.get("scope", ""),
                    account_id=item.get("account_id"),
                    last_used_at=item.get("last_used_at"),
                )
            except Exception:
                continue
            tokens.append(token)
        return tokens

    # Backwards compatibility for the original single-token schema.
    if isinstance(raw, dict) and "access_token" in raw:
        try:
            return [
                TokenData(
                    access_token=raw["access_token"],
                    token_type=raw.get("token_type", "Bearer"),
                    expires_at=float(raw["expires_at"]),
                    refresh_token=raw.get("refresh_token"),
                    scope=raw.get("scope", ""),
                    account_id=raw.get("account_id"),
                    last_used_at=raw.get("last_used_at"),
                )
            ]
        except Exception:
            return []

    return []


def _serialize_token(token: TokenData) -> dict[str, Any]:
    return {
        "access_token": token.access_token,
        "token_type": token.token_type,
        "scope": token.scope,
        "expires_at": token.expires_at,
        "refresh_token": token.refresh_token,
        "account_id": token.account_id,
        "last_used_at": token.last_used_at,
    }


def save_tokens(cache_path: Path, tokens: list[TokenData]) -> None:
    # Keep newest items first for faster “most recently used” resolution.
    normalized = sorted(tokens, key=lambda t: t.last_used_at or 0.0, reverse=True)
    payload: dict[str, Any] = {
        "version": 2,
        "updated_at": time.time(),
        "tokens": [_serialize_token(token) for token in normalized],
    }
    _write_raw_token(cache_path, payload)


def _merge_cached_token(tokens: list[TokenData], updated: TokenData) -> list[TokenData]:
    merged = []
    replaced = False
    for token in tokens:
        if token.access_token == updated.access_token:
            if not replaced:
                merged.append(updated)
                replaced = True
            continue
        if (
            token.account_id is not None
            and updated.account_id is not None
            and token.account_id == updated.account_id
            and token.refresh_token == updated.refresh_token
        ):
            if not replaced:
                merged.append(updated)
                replaced = True
            continue
        merged.append(token)
    if not replaced:
        merged.append(updated)
    return merged


def _mark_recent_token(cache_path: Path, token: TokenData, tokens: list[TokenData]) -> str:
    now = time.time()
    token.last_used_at = now
    cache = _merge_cached_token(tokens, token)
    save_tokens(cache_path, cache)
    return token.access_token


def _parse_redirect_code(auth_port: int, expected_state: str, timeout_seconds: int = 300) -> str:
    state_holder: dict[str, str | None] = {"code": None, "state": None, "error": None}
    done = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            query = parse_qs(parsed.query)
            state = (query.get("state") or [None])[0]
            code = (query.get("code") or [None])[0]
            error = (query.get("error") or [None])[0]

            state_holder["state"] = state
            state_holder["code"] = code
            state_holder["error"] = error

            done.set()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            if error:
                self.wfile.write(
                    b"<h3>Spotify auth error.</h3><p>Check your terminal for details.</p>"
                )
            else:
                self.wfile.write(
                    b"<h3>Login successful.</h3><p>You can close this tab now.</p>"
                )

        def log_message(self, format: str, *args: object) -> None:
            return

    with HTTPServer(("127.0.0.1", auth_port), Handler) as httpd:
        httpd.timeout = 1
        start = time.time()
        while True:
            if done.is_set():
                break
            httpd.handle_request()
            if time.time() - start > timeout_seconds:
                break

    if state_holder["error"]:
        raise RuntimeError(f"OAuth failed: {state_holder['error']}")

    if not state_holder["code"]:
        raise TimeoutError("No callback code received from Spotify.")

    if state_holder["state"] != expected_state:
        raise RuntimeError("OAuth state mismatch; aborting for safety.")

    return state_holder["code"]


def _exchange_code_for_token(client_id: str, code: str, verifier: str, redirect_uri: str) -> TokenData:
    payload = {
        "client_id": client_id,
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
        "code_verifier": verifier,
    }
    response = requests.post(SPOTIFY_TOKEN_URL, data=payload, timeout=15)
    if response.status_code >= 400:
        raise RuntimeError(f"Token exchange failed: {response.text}")
    return _to_token_data(response.json())


def _refresh_token(client_id: str, refresh_token: str) -> TokenData:
    payload = {
        "client_id": client_id,
        "grant_type": "refresh_token",
        "refresh_token": refresh_token,
    }
    response = requests.post(SPOTIFY_TOKEN_URL, data=payload, timeout=15)
    if response.status_code >= 400:
        raise RuntimeError(f"Token refresh failed: {response.text}")
    refreshed = response.json()
    refreshed["refresh_token"] = refresh_token
    return _to_token_data(refreshed)


def get_access_token(
    *,
    client_id: str,
    redirect_uri: str,
    cache_path: Path,
    auth_port: int = 8888,
    scope: str = "playlist-read-private playlist-read-collaborative",
    access_token: str | None = None,
    allow_interactive: bool = True,
    verify_access_token: bool = False,
) -> str:
    if access_token:
        token = access_token.strip()
    else:
        token = ""

    if token:
        if not verify_access_token or _token_is_reachable(token):
            if cache_path:
                token_record = TokenData(
                    access_token=token,
                    token_type="Bearer",
                    expires_at=time.time() + 3600,
                    refresh_token=None,
                    scope="",
                    account_id=( _fetch_profile(token) or {}).get("id") if verify_access_token else None,
                    last_used_at=time.time(),
                )
                cached = load_stored_token(cache_path)
                cached = _merge_cached_token(cached, token_record)
                save_tokens(cache_path, cached)
            return token

    cached = load_stored_token(cache_path)
    cached.sort(key=lambda token_data: token_data.last_used_at or 0.0, reverse=True)

    for token_record in cached:
        if token_record.access_token == "":
            continue
        if not token_record.is_expired():
            if not verify_access_token or _token_is_reachable(token_record.access_token):
                return _mark_recent_token(cache_path, token_record, cached)
            continue

        if token_record.refresh_token:
            try:
                refreshed = _refresh_token(client_id, token_record.refresh_token)
                refreshed.account_id = token_record.account_id
                if not verify_access_token or _token_is_reachable(refreshed.access_token):
                    return _mark_recent_token(
                        cache_path,
                        refreshed,
                        cached,
                    )
            except Exception:
                continue

    if not allow_interactive:
        raise RuntimeError("No valid access token available and interactive login is disabled.")

    verifier = _code_verifier()
    challenge = _code_challenge(verifier)
    state = _random_text(16)
    params = {
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "scope": scope,
        "code_challenge_method": "S256",
        "code_challenge": challenge,
        "state": state,
    }

    from urllib.parse import urlencode

    auth_url = f"{SPOTIFY_AUTH_URL}?{urlencode(params)}"
    print(f"Open this URL in browser:\n{auth_url}")
    try:
        webbrowser.open(auth_url)
    except Exception:
        pass

    code = _parse_redirect_code(auth_port=auth_port, expected_state=state)
    token = _exchange_code_for_token(
        client_id=client_id,
        code=code,
        verifier=verifier,
        redirect_uri=redirect_uri,
    )
    token.account_id = (_fetch_profile(token.access_token) or {}).get("id")
    token.last_used_at = time.time()
    existing = load_stored_token(cache_path)
    existing = _merge_cached_token(existing, token)
    save_tokens(cache_path, existing)
    return token.access_token
