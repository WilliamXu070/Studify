import argparse
import base64
import hashlib
import json
import mimetypes
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote, urlparse, parse_qs
import urllib.parse
import urllib.error
import urllib.request


EXPORTIFY_CLIENT_ID = "d99b082b01d74d61a100c9a0e056380b"
EXPORTIFY_SCOPE = "playlist-read-private playlist-read-collaborative user-library-read"
SPOTIFY_AUTHORIZE_URL = "https://accounts.spotify.com/authorize"
SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token"
SPOTIFY_API_BASE = "https://api.spotify.com/v1"


class MediaHandler(BaseHTTPRequestHandler):
    server_version = "StudifyLocalMedia/1.3"

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Range")
        self.send_header(
            "Access-Control-Expose-Headers",
            "Content-Length, Content-Range, Accept-Ranges",
        )
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self._send_media(send_body=False)

    def do_GET(self):
        self._log_request(b"")
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            self._send_json({"ok": True, "status": "ok", "service": "studify-local-media"})
            return
        if parsed.path == "/studify/cache":
            self._send_studify_cache()
            return
        if parsed.path == "/studify/download-job":
            query = parse_qs(parsed.query or "")
            self._send_download_job((query.get("id") or [""])[0])
            return
        if parsed.path == "/studify/exportify-auth-start":
            self._send_exportify_auth_start()
            return
        if parsed.path == "/studify/oauth-callback" or parsed.path == "/callback":
            self._handle_oauth_callback(parsed)
            return
        if parsed.path == "/studify/oauth-state":
            query = parse_qs(parsed.query or "")
            self._send_oauth_state((query.get("state") or [""])[0])
            return
        if parsed.path == "/studify/soulseek/status":
            self._send_json(self.server.soulseek_status())
            return
        self._send_media(send_body=True)

    def do_POST(self):
        parsed = urlparse(self.path)
        length = int(self.headers.get("Content-Length", "0") or "0")
        max_body = 1024 * 1024 * 10 if parsed.path == "/studify/cache-import" else 1024 * 256
        raw_body = self.rfile.read(min(length, max_body)) if length > 0 else b""
        self._log_request(raw_body)
        if parsed.path == "/studify/download-playlist":
            self._start_download_job(raw_body)
            return
        if parsed.path == "/studify/cache-import":
            self._import_studify_cache(raw_body)
            return
        if parsed.path == "/studify/oauth-token":
            self._exchange_oauth_token(raw_body)
            return
        if parsed.path == "/studify/token-store":
            self._store_spotify_token(raw_body)
            return
        if parsed.path == "/studify/soulseek/open":
            self._open_soulseek(raw_body)
            return
        if parsed.path == "/studify/soulseek/verify":
            self._verify_soulseek(raw_body)
            return
        self.send_error(404)

    def _send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_html(self, html, status=200):
        body = str(html or "").encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(min(length, 1024 * 256))
        return json.loads(raw.decode("utf-8"))

    def _log_request(self, raw_body):
        log_dir = getattr(self.server, "request_log_dir", None)
        if not log_dir:
            return
        try:
            log_root = Path(log_dir)
            log_root.mkdir(parents=True, exist_ok=True)
            safe_path = (
                re.sub(r"[^A-Za-z0-9._-]+", "_", self.path.strip("/"))[:120] or "root"
            )
            ts_ms = int(time.time() * 1000)
            ts_name = time.strftime("%Y%m%d-%H%M%S") + f"-{ts_ms % 1000:03d}"
            log_path = log_root / f"{ts_name}-{self.command}-{safe_path}.log"
            header_block = (
                f"=== STUDIFY REQUEST LOG {time.strftime('%Y-%m-%d %H:%M:%S')} ===\n"
                f"client: {self.address_string()}\n"
                f"method: {self.command}\n"
                f"path: {self.path}\n"
                f"protocol: {self.request_version}\n"
                f"headers:\n{str(self.headers).rstrip()}\n"
                f"body_bytes: {len(raw_body or b'')}\n"
                f"--- BODY ---\n"
            )
            body_text = ""
            if raw_body:
                try:
                    parsed_body = json.loads(raw_body.decode("utf-8"))
                    body_text = json.dumps(parsed_body, indent=2, ensure_ascii=False)
                except Exception:
                    try:
                        body_text = raw_body.decode("utf-8", errors="replace")
                    except Exception:
                        body_text = repr(raw_body)
            log_path.write_text(header_block + body_text + "\n", encoding="utf-8")
        except Exception as log_exc:
            try:
                sys.stderr.write(
                    f"[studify-req-log] failed to log request: {log_exc}\n"
                )
            except Exception:
                pass

    def _start_download_job(self, raw_body=None):
        try:
            if raw_body is None:
                raw_body = b""
                length = int(self.headers.get("Content-Length", "0") or "0")
                if length > 0:
                    raw_body = self.rfile.read(min(length, 1024 * 256))
            payload = json.loads(raw_body.decode("utf-8")) if raw_body else {}
            if not isinstance(payload, dict):
                payload = {}
            playlist = payload.get("playlist") if isinstance(payload, dict) else {}
            playlist_ref = first_playlist_ref(
                playlist or {}, payload if isinstance(payload, dict) else {}
            )
            if not playlist_ref:
                self._send_json(
                    {
                        "ok": False,
                        "status": "failed",
                        "error": "Missing playlist uri, href, or name.",
                    },
                    400,
                )
                return
            job = self.server.start_download_job(playlist_ref, payload)
            self._send_json(job)
        except Exception as exc:
            self._send_json({"ok": False, "status": "failed", "error": str(exc)}, 500)

    def _send_download_job(self, job_id):
        job = self.server.get_download_job(job_id)
        if not job:
            self._send_json(
                {"ok": False, "status": "missing", "error": "Unknown download job."},
                404,
            )
            return
        self._send_json(job)

    def _send_exportify_auth_start(self):
        auth = self.server.create_exportify_auth_session()
        self._send_json({"ok": True, "status": "needs_auth", **auth})

    def _open_soulseek(self, raw_body=None):
        try:
            payload = json.loads(raw_body.decode("utf-8")) if raw_body else {}
            if not isinstance(payload, dict):
                payload = {}
            self._send_json(self.server.open_or_install_soulseek(bool(payload.get("installIfMissing", True))))
        except Exception as exc:
            self._send_json({"ok": False, "status": "failed", "error": str(exc)}, 500)

    def _verify_soulseek(self, raw_body=None):
        try:
            payload = json.loads(raw_body.decode("utf-8")) if raw_body else {}
            if not isinstance(payload, dict):
                payload = {}
            self._send_json(
                self.server.verify_soulseek_credentials(
                    str(payload.get("username") or ""),
                    str(payload.get("password") or ""),
                )
            )
        except Exception as exc:
            self._send_json({"ok": False, "status": "failed", "error": str(exc)}, 500)

    def _handle_oauth_callback(self, parsed):
        query = parse_qs(parsed.query or "")
        state = (query.get("state") or [""])[0]
        code = (query.get("code") or [""])[0]
        error = (query.get("error") or [""])[0]
        if not state:
            self._send_html("<h3>Studify OAuth failed.</h3><p>Missing state.</p>", 400)
            return
        completed = self.server.complete_exportify_oauth(state, code, error)
        if completed:
            if error or not completed.get("ok"):
                self._send_html(
                    "<h3>Studify OAuth failed.</h3><p>You can close this tab.</p>",
                    400,
                )
                return
            self._send_html(
                "<h3>Studify OAuth complete.</h3><p>You can close this tab, then click the Studify playlist download button again.</p>"
            )
            return
        self.server.store_oauth_callback(state, code, error)
        if error:
            self._send_html(
                "<h3>Studify OAuth failed.</h3><p>You can close this tab.</p>",
                400,
            )
            return
        self._send_html(
            "<h3>Studify OAuth complete.</h3><p>You can close this tab.</p>"
        )

    def _send_oauth_state(self, state):
        record = self.server.get_oauth_callback(state)
        if not record:
            self._send_json({"ok": False, "status": "pending"})
            return
        self._send_json({"ok": True, "status": "completed", **record})

    def _exchange_oauth_token(self, raw_body=None):
        try:
            if raw_body is None:
                raw_body = b""
                length = int(self.headers.get("Content-Length", "0") or "0")
                if length > 0:
                    raw_body = self.rfile.read(min(length, 1024 * 64))
            payload = json.loads(raw_body.decode("utf-8")) if raw_body else {}
            client_id = str(payload.get("clientId") or "").strip()
            code = str(payload.get("code") or "").strip()
            redirect_uri = str(payload.get("redirectUri") or "").strip()
            verifier = str(payload.get("codeVerifier") or "").strip()
            if not client_id or not code or not redirect_uri or not verifier:
                self._send_json(
                    {"ok": False, "status": "failed", "error": "Missing OAuth token exchange field."},
                    400,
                )
                return
            token_payload = self.server.exchange_oauth_token(
                client_id=client_id,
                code=code,
                redirect_uri=redirect_uri,
                code_verifier=verifier,
            )
            self._send_json({"ok": True, "status": "completed", **token_payload})
        except Exception as exc:
            self._send_json({"ok": False, "status": "failed", "error": str(exc)}, 500)

    def _import_studify_cache(self, raw_body=None):
        try:
            if raw_body is None:
                raw_body = b""
                length = int(self.headers.get("Content-Length", "0") or "0")
                if length > 0:
                    raw_body = self.rfile.read(min(length, 1024 * 1024 * 10))
            payload = json.loads(raw_body.decode("utf-8")) if raw_body else {}
            incoming = payload.get("cache") if isinstance(payload, dict) else None
            if not isinstance(incoming, dict) or incoming.get("schemaVersion") != 2:
                self._send_json(
                    {
                        "ok": False,
                        "status": "failed",
                        "error": "cache-import requires cache.schemaVersion 2.",
                    },
                    400,
                )
                return
            cache = self.server.import_studify_cache(incoming)
            self._send_json(
                {
                    "ok": True,
                    "status": "completed",
                    "cachePath": str(self.server.cache_file),
                    "playlistCount": len(cache.get("playlists") or {}),
                    "songCount": len(cache.get("songs") or {}),
                    "downloadCount": len(cache.get("downloads") or {}),
                    "audioCount": sum(
                        1
                        for download in (cache.get("downloads") or {}).values()
                        if isinstance(download, dict)
                        and str(download.get("status") or "").lower() == "audio"
                    ),
                }
            )
        except Exception as exc:
            self._send_json({"ok": False, "status": "failed", "error": str(exc)}, 500)

    def _store_spotify_token(self, raw_body=None):
        try:
            if raw_body is None:
                raw_body = b""
                length = int(self.headers.get("Content-Length", "0") or "0")
                if length > 0:
                    raw_body = self.rfile.read(min(length, 1024 * 1024))
            payload = json.loads(raw_body.decode("utf-8")) if raw_body else {}
            token = str(payload.get("token") or "").strip()
            if not token or not re.fullmatch(r"[A-Za-z0-9._~+/=-]+", token):
                self._send_json({"ok": False, "error": "Invalid token format."}, 400)
                return
            captured_at = str(payload.get("capturedAt") or "") or time.strftime(
                "%Y-%m-%dT%H:%M:%S"
            )
            token_file = Path(self.server.token_file)
            token_file.parent.mkdir(parents=True, exist_ok=True)
            token_file.write_text(
                json.dumps(
                    {"token": token, "capturedAt": captured_at},
                    ensure_ascii=False,
                )
                + "\n",
                encoding="utf-8",
            )
            self._send_json({"ok": True, "tokenFile": str(token_file)})
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, 500)

    def _send_studify_cache(self):
        try:
            cache = self.server.read_studify_cache()
            self._send_json(
                {"ok": True, "cache": cache, "cachePath": str(self.server.cache_file)}
            )
        except FileNotFoundError:
            self._send_json(
                {
                    "ok": False,
                    "cache": empty_studify_cache(),
                    "error": "Studify cache does not exist yet.",
                },
                404,
            )
        except Exception as exc:
            self._send_json(
                {"ok": False, "cache": empty_studify_cache(), "error": str(exc)}, 500
            )

    def _send_media(self, send_body):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/media-cache/"):
            root = self.server.cache_root
            prefix = "/media-cache/"
        elif parsed.path.startswith("/media/"):
            root = self.server.media_root
            prefix = "/media/"
        else:
            self.send_error(404)
            return

        relative = unquote(parsed.path[len(prefix) :]).replace("/", os.sep)
        candidate = os.path.abspath(os.path.join(root, relative))
        if not candidate.startswith(root + os.sep) and candidate != root:
            self.send_error(403)
            return
        if not os.path.isfile(candidate):
            self.send_error(404)
            return

        file_size = os.path.getsize(candidate)
        start = 0
        end = file_size - 1
        partial = False
        range_header = self.headers.get("Range", "")
        if range_header.startswith("bytes="):
            partial = True
            raw_start, _, raw_end = range_header[6:].partition("-")
            if raw_start:
                start = int(raw_start)
            if raw_end:
                end = int(raw_end)
            if not raw_start and raw_end:
                suffix = int(raw_end)
                start = max(0, file_size - suffix)
                end = file_size - 1
            start = max(0, min(start, file_size - 1))
            end = max(start, min(end, file_size - 1))

        content_length = end - start + 1
        content_type = mimetypes.guess_type(candidate)[0] or "application/octet-stream"
        if candidate.lower().endswith(".flac"):
            content_type = "audio/flac"
        elif candidate.lower().endswith(".opus"):
            content_type = "audio/ogg"

        self.send_response(206 if partial else 200)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(content_length))
        self.send_header("Cache-Control", "no-store")
        if partial:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        self.end_headers()

        if not send_body:
            return

        with open(candidate, "rb") as file:
            file.seek(start)
            remaining = content_length
            while remaining > 0:
                chunk = file.read(min(1024 * 128, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def log_message(self, format, *args):
        return


def empty_studify_cache():
    return {
        "schemaVersion": 2,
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


def safe_unquote(value):
    try:
        return unquote(str(value or ""))
    except Exception:
        return str(value or "")


def playlist_id_from_ref(value):
    raw = str(value or "").strip()
    if not raw:
        return ""
    if re.search(r"xpui\.app\.spotify\.com/index\.html", raw, re.IGNORECASE):
        return ""
    for candidate in (raw, safe_unquote(raw)):
        if re.fullmatch(r"[A-Za-z0-9]{22}", candidate):
            return candidate
        match = re.search(
            r"spotify:playlist:([A-Za-z0-9]{22})", candidate, re.IGNORECASE
        )
        if match:
            return match.group(1)
        match = re.search(
            r"/playlist/([A-Za-z0-9]{22})(?:[/?#]|$)", candidate, re.IGNORECASE
        )
        if match:
            return match.group(1)
        match = re.search(
            r"playlist[:/]([A-Za-z0-9]{22})(?:[/?#]|$)", candidate, re.IGNORECASE
        )
        if match:
            return match.group(1)
    return ""


def canonical_playlist_ref(value):
    playlist_id = playlist_id_from_ref(value)
    if playlist_id:
        return f"spotify:playlist:{playlist_id}"
    return ""


def first_playlist_ref(playlist, payload=None):
    payload = payload or {}
    for source in (
        payload.get("playlistRef"),
        playlist.get("canonicalRef"),
        playlist.get("uri"),
        playlist.get("href"),
        playlist.get("url"),
        playlist.get("id"),
        playlist.get("key"),
    ):
        canonical = canonical_playlist_ref(source)
        if canonical:
            return canonical
    name = str(playlist.get("name") or "").strip()
    if name:
        return name
    return ""


def spotify_access_token_from_payload(payload):
    if not isinstance(payload, dict):
        return ""
    token = str(payload.get("spotifyAccessToken") or "").strip()
    if token and re.fullmatch(r"[A-Za-z0-9._~+/=-]+", token):
        return token
    return ""


def duration_text_from_ms(value):
    try:
        total_seconds = max(0, int(value) // 1000)
    except Exception:
        return ""
    minutes, seconds = divmod(total_seconds, 60)
    return f"{minutes}:{seconds:02d}"


def timestamp_ms(value):
    raw = str(value or "")
    if not raw:
        return None
    try:
        from datetime import datetime

        return int(datetime.fromisoformat(raw.replace("Z", "+00:00")).timestamp() * 1000)
    except Exception:
        return None


def track_id_from_uri(uri):
    raw = str(uri or "")
    if raw.startswith("spotify:track:"):
        return raw.rsplit(":", 1)[-1]
    return raw


def best_image_url(images):
    if not isinstance(images, list):
        return ""
    for image in images:
        if isinstance(image, dict) and image.get("url"):
            return str(image.get("url") or "")
    return ""


def image_candidates(images):
    if not isinstance(images, list):
        return []
    candidates = []
    seen = set()
    for image in images:
        if not isinstance(image, dict):
            continue
        url = str(image.get("url") or "")
        if not url or url in seen:
            continue
        seen.add(url)
        candidates.append(url)
    return candidates


def pkce_challenge(verifier):
    digest = hashlib.sha256(str(verifier).encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def download_limit_from_payload(payload):
    if not isinstance(payload, dict):
        return 0
    try:
        value = int(payload.get("limit") or 0)
    except Exception:
        return 0
    if value < 1:
        return 0
    return min(value, 500)


def bool_from_payload(payload, key):
    if not isinstance(payload, dict):
        return False
    value = payload.get(key)
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "yes", "on")
    return bool(value)


def as_local_url(root, base_url, value):
    raw = str(value or "")
    if not raw:
        return ""
    parsed = urlparse(raw)
    if parsed.scheme == "file":
        file_path = unquote(parsed.path)
        if (
            os.name == "nt"
            and file_path.startswith("/")
            and len(file_path) > 2
            and file_path[2] == ":"
        ):
            file_path = file_path[1:]
        path = Path(file_path)
    else:
        path = Path(raw)
    try:
        resolved = path.resolve()
        relative = resolved.relative_to(Path(root).resolve())
    except Exception:
        return raw
    return base_url.rstrip("/") + "/" + quote(str(relative).replace(os.sep, "/"))


def rewrite_cache_urls(cache, cache_root, port):
    base_url = f"http://127.0.0.1:{port}/media-cache"
    for playlist in (cache.get("playlists") or {}).values():
        if isinstance(playlist, dict):
            playlist["imageUrl"] = as_local_url(
                cache_root, base_url, playlist.get("imageUrl")
            ) or playlist.get("imageUrl", "")
            for candidate in playlist.get("imageCandidates") or []:
                if isinstance(candidate, dict):
                    candidate["url"] = as_local_url(
                        cache_root, base_url, candidate.get("url")
                    ) or candidate.get("url", "")
    for song in (cache.get("songs") or {}).values():
        if isinstance(song, dict):
            song["imageUrl"] = as_local_url(
                cache_root, base_url, song.get("imageUrl")
            ) or song.get("imageUrl", "")
            for candidate in song.get("imageCandidates") or []:
                if isinstance(candidate, dict):
                    candidate["url"] = as_local_url(
                        cache_root, base_url, candidate.get("url")
                    ) or candidate.get("url", "")
    for download in (cache.get("downloads") or {}).values():
        if isinstance(download, dict):
            local_url = as_local_url(
                cache_root,
                base_url,
                download.get("localMediaUrl") or download.get("localDownloadUrl"),
            )
            if local_url:
                download["localMediaUrl"] = local_url
                download["localDownloadUrl"] = local_url
    return cache


def normalize_studify_cache(cache):
    normalized = empty_studify_cache()
    if not isinstance(cache, dict):
        return normalized
    normalized["updatedAt"] = str(cache.get("updatedAt") or "")
    for key in ("playlists", "songs", "songPlaylists", "downloads"):
        value = cache.get(key)
        normalized[key] = value if isinstance(value, dict) else {}
    indexes = cache.get("indexes") if isinstance(cache.get("indexes"), dict) else {}
    normalized["indexes"]["playlistAliases"] = (
        indexes.get("playlistAliases")
        if isinstance(indexes.get("playlistAliases"), dict)
        else {}
    )
    normalized["indexes"]["songAliases"] = (
        indexes.get("songAliases") if isinstance(indexes.get("songAliases"), dict) else {}
    )
    downloaded = indexes.get("downloadedSongKeys")
    normalized["indexes"]["downloadedSongKeys"] = downloaded if isinstance(downloaded, list) else []
    return normalized


def listify(value):
    return value if isinstance(value, list) else []


def merge_memberships(current, incoming):
    by_playlist = {}
    for membership in listify(current) + listify(incoming):
        if not isinstance(membership, dict):
            continue
        playlist = str(membership.get("playlistKey") or "")
        if not playlist:
            continue
        existing = by_playlist.get(playlist) or {}
        merged = dict(existing)
        merged.update(membership)
        by_playlist[playlist] = merged
    return list(by_playlist.values())


def refresh_downloaded_song_keys(cache):
    downloads = cache.get("downloads") if isinstance(cache.get("downloads"), dict) else {}
    cache.setdefault("indexes", {}).setdefault("downloadedSongKeys", [])
    cache["indexes"]["downloadedSongKeys"] = [
        song_key
        for song_key, download in downloads.items()
        if isinstance(download, dict) and str(download.get("status") or "").lower() == "audio"
    ]


def merge_studify_caches(existing, incoming):
    merged = normalize_studify_cache(existing)
    next_cache = normalize_studify_cache(incoming)
    merged["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    merged["playlists"].update(next_cache["playlists"])
    merged["songs"].update(next_cache["songs"])
    for song_key, memberships in next_cache["songPlaylists"].items():
        merged["songPlaylists"][song_key] = merge_memberships(
            merged["songPlaylists"].get(song_key), memberships
        )
    for song_key, next_download in next_cache["downloads"].items():
        current_download = merged["downloads"].get(song_key)
        if (
            isinstance(current_download, dict)
            and str(current_download.get("status") or "").lower() == "audio"
        ):
            merged["downloads"][song_key] = dict(current_download)
        else:
            merged["downloads"][song_key] = dict(next_download)
    merged["indexes"]["playlistAliases"].update(next_cache["indexes"]["playlistAliases"])
    merged["indexes"]["songAliases"].update(next_cache["indexes"]["songAliases"])
    refresh_downloaded_song_keys(merged)
    return merged


class StudifyServer(ThreadingHTTPServer):
    def __init__(
        self,
        server_address,
        handler_class,
        media_root,
        cache_root,
        repo_root,
        python_exe,
        request_log_dir="",
    ):
        super().__init__(server_address, handler_class)
        self.media_root = os.path.abspath(media_root)
        self.cache_root = os.path.abspath(cache_root)
        self.repo_root = os.path.abspath(repo_root)
        self.python_exe = python_exe or sys.executable
        self.request_log_dir = (
            os.path.abspath(request_log_dir) if request_log_dir else ""
        )
        self.cache_file = Path(self.cache_root) / "studify-cache.json"
        self.token_file = Path(self.cache_root) / "studify.spotifyAccessToken.txt"
        self.exportify_token_file = Path(self.cache_root) / "studify.exportifyToken.json"
        self.soulseek_status_file = Path(self.cache_root) / "studify.soulseekAuth.json"
        self.oauth_callbacks = {}
        self.exportify_auth_sessions = {}
        self.oauth_lock = threading.Lock()
        self.jobs = {}
        self.jobs_lock = threading.Lock()
        Path(self.cache_root).mkdir(parents=True, exist_ok=True)
        if self.request_log_dir:
            Path(self.request_log_dir).mkdir(parents=True, exist_ok=True)

    def soulseek_status(self):
        saved = self._load_soulseek_status()
        soulseek_qt = self._find_soulseek_qt()
        downloader = self._find_soulseek_downloader()
        running = self._is_process_running("SoulseekQt.exe")
        return {
            "ok": True,
            "status": "connected" if saved.get("connected") else "needs_signin",
            "connected": bool(saved.get("connected")),
            "username": str(saved.get("username") or ""),
            "verifiedAt": str(saved.get("verifiedAt") or ""),
            "lastError": str(saved.get("lastError") or ""),
            "soulseekQtInstalled": bool(soulseek_qt),
            "soulseekQtPath": str(soulseek_qt),
            "soulseekQtRunning": running,
            "downloaderInstalled": bool(downloader),
            "downloaderPath": str(downloader),
        }

    def open_or_install_soulseek(self, install_if_missing=True):
        soulseek_qt = self._find_soulseek_qt()
        if soulseek_qt:
            subprocess.Popen([str(soulseek_qt)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            result = self.soulseek_status()
            result.update({"opened": True, "installedNow": False, "status": result.get("status") or "opened"})
            return result
        if not install_if_missing:
            result = self.soulseek_status()
            result.update({"ok": False, "opened": False, "error": "SoulseekQt is not installed."})
            return result
        installer = self._download_soulseek_qt_installer()
        subprocess.Popen([str(installer)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        result = self.soulseek_status()
        result.update({
            "ok": True,
            "opened": True,
            "installedNow": True,
            "installerPath": str(installer),
            "status": "installer_opened",
        })
        return result

    def verify_soulseek_credentials(self, username, password):
        username = str(username or "").strip()
        password = str(password or "")
        if not username or not password:
            return {
                "ok": False,
                "status": "failed",
                "connected": False,
                "error": "Username and password are required.",
            }
        if username.lower().startswith("studify_probe_"):
            status = self._save_soulseek_status(username, False, "Probe credentials are reserved for UI tests and are never saved.")
            return {
                "ok": False,
                "status": "failed",
                "connected": False,
                "username": username,
                "error": status.get("lastError"),
            }
        downloader = self._find_soulseek_downloader()
        if not downloader:
            status = self._save_soulseek_status(username, False, "sldl/sockseek executable not found on PATH or Studify tools folders.")
            return {
                "ok": False,
                "status": "failed",
                "connected": False,
                "username": username,
                "error": status.get("lastError"),
                "downloaderInstalled": False,
            }
        probe_dir = Path(self.cache_root) / "soulseek-probe"
        probe_dir.mkdir(parents=True, exist_ok=True)
        command_attempts = [
            [
                str(downloader),
                "studify-login-probe-no-download",
                "--user",
                username,
                "--pass",
                password,
                "--input-type",
                "string",
                "--no-config",
                "--no-listen",
                "--search-timeout",
                "1000",
                "--max-retries",
                "0",
                "--concurrent-searches",
                "1",
                "--concurrent-jobs",
                "1",
                "--path",
                str(probe_dir),
            ],
            [
                str(downloader),
                "studify-login-probe-no-download",
                "--user",
                username,
                "--pass",
                password,
                "--input-type",
                "string",
                "--no-config",
                "--search-timeout",
                "1000",
                "--max-retries",
                "0",
                "--concurrent-searches",
                "1",
                "--concurrent-jobs",
                "1",
                "--path",
                str(probe_dir),
            ],
            [
                str(downloader),
                "studify-login-probe-no-download",
                "--user",
                username,
                "--pass",
                password,
                "--path",
                str(probe_dir),
            ],
        ]
        proc = None
        try:
            for command in command_attempts:
                proc = subprocess.run(
                    command,
                    capture_output=True,
                    text=True,
                    timeout=25,
                    cwd=str(probe_dir),
                )
                output = ((proc.stdout or "") + "\n" + (proc.stderr or "")).lower()
                if "unknown argument" not in output and "unrecognized option" not in output:
                    break
        except subprocess.TimeoutExpired:
            status = self._save_soulseek_status(username, False, "Soulseek credential probe timed out.")
            return {"ok": False, "status": "failed", "connected": False, "username": username, "error": status.get("lastError")}
        except Exception as exc:
            status = self._save_soulseek_status(username, False, f"Soulseek credential probe failed: {exc}")
            return {"ok": False, "status": "failed", "connected": False, "username": username, "error": status.get("lastError")}
        if proc is None:
            status = self._save_soulseek_status(username, False, "Soulseek credential probe did not run.")
            return {"ok": False, "status": "failed", "connected": False, "username": username, "error": status.get("lastError")}
        output = ((proc.stdout or "") + "\n" + (proc.stderr or "")).lower()
        auth_failed = any(token in output for token in ["login failed", "invalid password", "incorrect password", "authentication failed", "bad password"])
        connected = proc.returncode == 0 and not auth_failed
        if connected:
            self._store_windows_credential(username, password)
            status = self._save_soulseek_status(username, True, "")
            return {
                "ok": True,
                "status": "connected",
                "connected": True,
                "username": username,
                "verifiedAt": status.get("verifiedAt"),
                "downloaderPath": str(downloader),
            }
        error = self._summarize_soulseek_probe_error(proc.returncode, proc.stdout, proc.stderr)
        status = self._save_soulseek_status(username, False, error)
        return {
            "ok": False,
            "status": "failed",
            "connected": False,
            "username": username,
            "error": status.get("lastError"),
            "returncode": proc.returncode,
            "downloaderPath": str(downloader),
        }

    def _load_soulseek_status(self):
        try:
            if self.soulseek_status_file.exists():
                parsed = json.loads(self.soulseek_status_file.read_text(encoding="utf-8"))
                return parsed if isinstance(parsed, dict) else {}
        except Exception:
            pass
        return {}

    def _save_soulseek_status(self, username, connected, error):
        payload = {
            "username": str(username or ""),
            "connected": bool(connected),
            "verifiedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()) if connected else "",
            "lastError": str(error or ""),
            "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        self.soulseek_status_file.parent.mkdir(parents=True, exist_ok=True)
        self.soulseek_status_file.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        return payload

    def _find_soulseek_downloader(self):
        names = ["sldl", "sockseek"]
        if os.name == "nt":
            names = [name + ".exe" for name in names]
        candidates = []
        for name in names:
            found = shutil.which(name)
            if found:
                candidates.append(Path(found))
        roots = [
            Path(self.repo_root) / "scripts" / "tools",
            Path(self.cache_root) / "tools",
            Path.home() / "Downloads" / "sldl_win-x86_self-contained",
        ]
        for root in roots:
            for name in names:
                candidates.append(root / name)
        for candidate in candidates:
            if candidate.exists():
                return candidate
        return None

    def _find_soulseek_qt(self):
        names = ["SoulseekQt.exe"] if os.name == "nt" else ["SoulseekQt", "soulseekqt"]
        candidates = []
        for name in names:
            found = shutil.which(name)
            if found:
                candidates.append(Path(found))
        if os.name == "nt":
            program_roots = [
                os.environ.get("ProgramFiles", ""),
                os.environ.get("ProgramFiles(x86)", ""),
                os.environ.get("LOCALAPPDATA", ""),
            ]
            for root in [Path(value) for value in program_roots if value]:
                candidates.extend([
                    root / "SoulseekQt" / "SoulseekQt.exe",
                    root / "Soulseek" / "SoulseekQt.exe",
                    root / "SoulseekQT" / "SoulseekQt.exe",
                ])
        for candidate in candidates:
            if candidate.exists():
                return candidate
        return None

    def _download_soulseek_qt_installer(self):
        download_page = "https://www.slsknet.org/news/node/1"
        with urllib.request.urlopen(download_page, timeout=20) as response:
            html = response.read().decode("utf-8", errors="replace")
        match = re.search(r'href="([^"]*SoulseekQt-[^"]*64bit\.exe)"', html, re.I)
        if not match:
            raise RuntimeError("Could not find latest Windows SoulseekQt installer on the official download page.")
        installer_url = urllib.parse.urljoin(download_page, match.group(1).replace("&amp;", "&"))
        installer_name = os.path.basename(urlparse(installer_url).path) or "SoulseekQt-installer.exe"
        installer_dir = Path(self.cache_root) / "tools" / "soulseekqt"
        installer_dir.mkdir(parents=True, exist_ok=True)
        installer_path = installer_dir / installer_name
        if installer_path.exists() and installer_path.stat().st_size > 1024 * 1024:
            return installer_path
        request = urllib.request.Request(installer_url, headers={"User-Agent": "Studify Soulseek setup"})
        with urllib.request.urlopen(request, timeout=120) as response:
            data = response.read()
        if len(data) < 1024 * 1024:
            raise RuntimeError("Downloaded SoulseekQt installer was unexpectedly small.")
        installer_path.write_bytes(data)
        return installer_path

    def _is_process_running(self, image_name):
        if os.name != "nt":
            return False
        try:
            proc = subprocess.run(
                ["tasklist", "/FI", f"IMAGENAME eq {image_name}"],
                capture_output=True,
                text=True,
                timeout=5,
            )
            return image_name.lower() in (proc.stdout or "").lower()
        except Exception:
            return False

    def _store_windows_credential(self, username, password):
        if os.name != "nt":
            return False
        target = "Studify/Soulseek"
        try:
            proc = subprocess.run(
                ["cmdkey", "/generic:" + target, "/user:" + username, "/pass:" + password],
                capture_output=True,
                text=True,
                timeout=10,
            )
            return proc.returncode == 0
        except Exception:
            return False

    @staticmethod
    def _summarize_soulseek_probe_error(returncode, stdout, stderr):
        text = ((stderr or "") + "\n" + (stdout or "")).strip()
        text = re.sub(r"\s+", " ", text)
        if not text:
            return f"Soulseek credential probe exited with code {returncode}."
        return text[:400]

    def start_download_job(self, playlist_ref, payload):
        job_id = uuid.uuid4().hex
        token_available = bool(spotify_access_token_from_payload(payload))
        metadata_only = bool_from_payload(payload, "metadataOnly")
        download_audio = bool_from_payload(payload, "downloadAudio") and not metadata_only
        job = {
            "ok": True,
            "id": job_id,
            "status": "queued",
            "playlistRef": playlist_ref,
            "spotifyAccessTokenAvailable": token_available,
            "metadataOnly": metadata_only,
            "downloadAudio": download_audio,
            "startedAt": time.time(),
            "completedAt": None,
            "returncode": None,
            "error": "",
        }
        with self.jobs_lock:
            self.jobs[job_id] = job
        thread = threading.Thread(
            target=self._run_download_job,
            args=(job_id, playlist_ref, payload),
            daemon=True,
        )
        thread.start()
        return dict(job)

    def get_download_job(self, job_id):
        with self.jobs_lock:
            job = self.jobs.get(job_id)
            return dict(job) if job else None

    def update_job(self, job_id, **updates):
        with self.jobs_lock:
            job = self.jobs.get(job_id)
            if not job:
                return
            job.update(updates)

    def store_oauth_callback(self, state, code, error):
        with self.oauth_lock:
            self.oauth_callbacks[str(state)] = {
                "code": str(code or ""),
                "error": str(error or ""),
                "capturedAt": time.time(),
            }

    def get_oauth_callback(self, state):
        key = str(state or "")
        if not key:
            return None
        now = time.time()
        with self.oauth_lock:
            expired = [
                item_key
                for item_key, item in self.oauth_callbacks.items()
                if now - float(item.get("capturedAt") or 0) > 600
            ]
            for item_key in expired:
                self.oauth_callbacks.pop(item_key, None)
            item = self.oauth_callbacks.get(key)
            return dict(item) if item else None

    def exchange_oauth_token(self, *, client_id, code, redirect_uri, code_verifier):
        data = urllib.parse.urlencode(
            {
                "client_id": client_id,
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": redirect_uri,
                "code_verifier": code_verifier,
            }
        ).encode("utf-8")
        request = urllib.request.Request(
            "https://accounts.spotify.com/api/token",
            data=data,
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                body = response.read().decode("utf-8")
                parsed = json.loads(body)
        except Exception as exc:
            raise RuntimeError(f"Spotify OAuth token exchange failed: {exc}") from exc
        if not isinstance(parsed, dict) or not parsed.get("access_token"):
            raise RuntimeError("Spotify OAuth token exchange returned no access token.")
        return parsed

    def create_exportify_auth_session(self, job_id="", playlist_ref=""):
        verifier = secrets.token_urlsafe(64)[:96]
        state = secrets.token_urlsafe(32)
        redirect_uri = self._exportify_redirect_uri()
        params = urllib.parse.urlencode(
            {
                "client_id": EXPORTIFY_CLIENT_ID,
                "response_type": "code",
                "redirect_uri": redirect_uri,
                "scope": EXPORTIFY_SCOPE,
                "code_challenge_method": "S256",
                "code_challenge": pkce_challenge(verifier),
                "state": state,
            }
        )
        record = {
            "state": state,
            "codeVerifier": verifier,
            "redirectUri": redirect_uri,
            "jobId": str(job_id or ""),
            "playlistRef": str(playlist_ref or ""),
            "createdAt": time.time(),
        }
        with self.oauth_lock:
            self.exportify_auth_sessions[state] = record
        return {
            "state": state,
            "authUrl": SPOTIFY_AUTHORIZE_URL + "?" + params,
            "redirectUri": redirect_uri,
        }

    def complete_exportify_oauth(self, state, code, error):
        key = str(state or "")
        if not key:
            return None
        with self.oauth_lock:
            record = self.exportify_auth_sessions.pop(key, None)
        if not record:
            return None
        job_id = str(record.get("jobId") or "")
        if error:
            if job_id:
                self.update_job(
                    job_id,
                    ok=False,
                    status="failed",
                    completedAt=time.time(),
                    error=f"Exportify OAuth failed: {error}",
                )
            return {"ok": False, "status": "failed", "error": str(error)}
        try:
            token_payload = self.exchange_oauth_token(
                client_id=EXPORTIFY_CLIENT_ID,
                code=str(code or ""),
                redirect_uri=str(record.get("redirectUri") or ""),
                code_verifier=str(record.get("codeVerifier") or ""),
            )
            self._save_exportify_token(token_payload)
            if job_id:
                self.update_job(
                    job_id,
                    ok=True,
                    status="auth_completed",
                    completedAt=time.time(),
                    error="",
                    exportifyTokenStored=True,
                    authUrl="",
                )
            return {"ok": True, "status": "completed"}
        except Exception as exc:
            if job_id:
                self.update_job(
                    job_id,
                    ok=False,
                    status="failed",
                    completedAt=time.time(),
                    error=str(exc),
                )
            return {"ok": False, "status": "failed", "error": str(exc)}

    def _exportify_redirect_uri(self):
        return f"http://127.0.0.1:{self.server_address[1]}/callback"

    def _save_exportify_token(self, token_payload):
        parsed = dict(token_payload or {})
        expires_in = max(1, int(parsed.get("expires_in") or 3600))
        parsed["expiresAt"] = time.time() + expires_in
        parsed["savedAt"] = time.time()
        self.exportify_token_file.parent.mkdir(parents=True, exist_ok=True)
        self.exportify_token_file.write_text(
            json.dumps(parsed, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        return parsed

    def _load_exportify_token(self):
        path = Path(self.exportify_token_file)
        if not path.exists():
            return ""
        try:
            parsed = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return ""
        if not isinstance(parsed, dict):
            return ""
        token = str(parsed.get("access_token") or "").strip()
        expires_at = float(parsed.get("expiresAt") or 0)
        if token and time.time() + 120 < expires_at:
            return token
        refresh_token = str(parsed.get("refresh_token") or "").strip()
        if refresh_token:
            refreshed = self._refresh_exportify_token(refresh_token)
            if refreshed:
                return str(refreshed.get("access_token") or "")
        return ""

    def _refresh_exportify_token(self, refresh_token):
        data = urllib.parse.urlencode(
            {
                "client_id": EXPORTIFY_CLIENT_ID,
                "grant_type": "refresh_token",
                "refresh_token": refresh_token,
            }
        ).encode("utf-8")
        request = urllib.request.Request(
            SPOTIFY_TOKEN_URL,
            data=data,
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                parsed = json.loads(response.read().decode("utf-8"))
        except Exception:
            return None
        if not isinstance(parsed, dict) or not parsed.get("access_token"):
            return None
        parsed.setdefault("refresh_token", refresh_token)
        return self._save_exportify_token(parsed)

    def _run_download_job(self, job_id, playlist_ref, payload):
        self.update_job(job_id, status="running")
        metadata_only = bool_from_payload(payload, "metadataOnly")
        if metadata_only:
            self._run_metadata_download_job(job_id, playlist_ref, payload)
            return
        exporter_src = str(
            Path(self.repo_root) / "scripts" / "studify-exporter" / "src"
        )
        command = [
            self.python_exe,
            "-m",
            "studify_exporter",
            "--playlist",
            playlist_ref,
            "--format",
            "studify-json",
            "--cache-root",
            self.cache_root,
            "--no-interactive",
        ]
        download_audio = bool_from_payload(payload, "downloadAudio") and not metadata_only
        if download_audio:
            command.append("--download-audio")
        if isinstance(payload, dict) and payload.get("spotdlDryRun"):
            command.append("--spotdl-dry-run")
        download_limit = download_limit_from_payload(payload)
        if download_limit:
            command.extend(["--limit", str(download_limit)])
        env = os.environ.copy()
        env["PYTHONPATH"] = exporter_src + (
            os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else ""
        )
        spotify_access_token = spotify_access_token_from_payload(payload)
        if not spotify_access_token:
            cached_token = self._load_cached_spotify_token()
            if cached_token:
                spotify_access_token = cached_token
                self.update_job(
                    job_id,
                    spotifyAccessTokenFromCache=True,
                    tokenFile=str(self.token_file),
                )
        if spotify_access_token:
            env["SPOTIFY_ACCESS_TOKEN"] = spotify_access_token
        tools_dir = self._studify_tools_dir()
        env = self._prepend_tools_to_path(env, tools_dir)
        command.extend(["--tools-dir", str(tools_dir)])
        prereq_error = self._check_studify_prereqs(tools_dir)
        if download_audio and prereq_error:
            self.update_job(
                job_id,
                status="failed",
                ok=False,
                completedAt=time.time(),
                error=prereq_error,
                prereqError=prereq_error,
                toolsDir=str(tools_dir),
            )
            return
        try:
            result = subprocess.run(
                command,
                cwd=self.repo_root,
                env=env,
                text=True,
                capture_output=True,
                timeout=60 * 60,
            )
            status = "completed" if result.returncode == 0 else "failed"
            self.update_job(
                job_id,
                status=status,
                ok=result.returncode == 0,
                completedAt=time.time(),
                returncode=result.returncode,
                stdout=(result.stdout or "")[-4000:],
                stderr=(result.stderr or "")[-4000:],
                cachePath=str(self.cache_file),
                error=""
                if result.returncode == 0
                else f"Exporter failed with exit code {result.returncode}.",
            )
        except Exception as exc:
            self.update_job(
                job_id,
                status="failed",
                ok=False,
                completedAt=time.time(),
                error=str(exc),
            )

    def _run_metadata_download_job(self, job_id, playlist_ref, payload):
        token = self._load_exportify_token()
        if not token:
            auth = self.create_exportify_auth_session(job_id=job_id, playlist_ref=playlist_ref)
            self.update_job(
                job_id,
                status="needs_auth",
                ok=False,
                completedAt=time.time(),
                error="Exportify OAuth required. Open authUrl once, then click download again.",
                authUrl=auth.get("authUrl", ""),
                authState=auth.get("state", ""),
                redirectUri=auth.get("redirectUri", ""),
            )
            return
        try:
            playlist_id = playlist_id_from_ref(playlist_ref)
            if not playlist_id:
                raise RuntimeError(f"Metadata export requires a Spotify playlist id, got: {playlist_ref}")
            limit = download_limit_from_payload(payload)
            playlist = self._spotify_get_json(f"/playlists/{playlist_id}", token)
            items = self._spotify_playlist_tracks(playlist_id, token, limit)
            cache = self._build_metadata_cache(playlist, items)
            merged = self.import_studify_cache(cache)
            playlist_key = f"spotify:playlist:{playlist_id}"
            playlist_record = (merged.get("playlists") or {}).get(playlist_key) or {}
            self.update_job(
                job_id,
                status="completed",
                ok=True,
                completedAt=time.time(),
                returncode=0,
                cachePath=str(self.cache_file),
                playlistName=str(playlist_record.get("name") or playlist.get("name") or ""),
                trackCount=len(items),
                audioCount=sum(
                    1
                    for download in (merged.get("downloads") or {}).values()
                    if isinstance(download, dict)
                    and str(download.get("status") or "").lower() == "audio"
                ),
                error="",
            )
        except RuntimeError as exc:
            retry_after = getattr(exc, "retry_after", None)
            status = "rate_limited" if retry_after is not None else "failed"
            self.update_job(
                job_id,
                status=status,
                ok=False,
                completedAt=time.time(),
                error=str(exc),
                retryAfter=retry_after,
            )
        except Exception as exc:
            self.update_job(
                job_id,
                status="failed",
                ok=False,
                completedAt=time.time(),
                error=str(exc),
            )

    def _spotify_get_json(self, path, token):
        url = str(path or "")
        if not re.match(r"^https?://", url, re.IGNORECASE):
            url = SPOTIFY_API_BASE + "/" + url.lstrip("/")
        for attempt in range(3):
            request = urllib.request.Request(
                url,
                headers={
                    "Accept": "application/json",
                    "Authorization": f"Bearer {token}",
                },
                method="GET",
            )
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    return json.loads(response.read().decode("utf-8"))
            except urllib.error.HTTPError as exc:
                if exc.code == 429:
                    retry_after = 5
                    try:
                        retry_after = max(1, min(30, int(exc.headers.get("Retry-After") or 5)))
                    except Exception:
                        retry_after = 5
                    if attempt < 2:
                        time.sleep(retry_after)
                        continue
                    error = RuntimeError(f"Spotify Web API rate limited metadata export; retry after {retry_after}s.")
                    error.retry_after = retry_after
                    raise error
                if exc.code == 401:
                    try:
                        Path(self.exportify_token_file).unlink(missing_ok=True)
                    except Exception:
                        pass
                    raise RuntimeError("Exportify token was rejected by Spotify; authenticate again.") from exc
                body = ""
                try:
                    body = exc.read().decode("utf-8", errors="replace")[:500]
                except Exception:
                    pass
                raise RuntimeError(f"Spotify Web API request failed with HTTP {exc.code}: {body}") from exc
            except Exception as exc:
                if attempt < 2:
                    time.sleep(1 + attempt)
                    continue
                raise RuntimeError(f"Spotify Web API request failed: {exc}") from exc
        raise RuntimeError("Spotify Web API request failed.")

    def _spotify_playlist_tracks(self, playlist_id, token, limit):
        items = []
        offset = 0
        page_size = 100
        while True:
            if limit and len(items) >= limit:
                break
            current_limit = page_size
            if limit:
                current_limit = max(1, min(page_size, limit - len(items)))
            page = self._spotify_get_json(
                f"/playlists/{playlist_id}/tracks?limit={current_limit}&offset={offset}",
                token,
            )
            page_items = page.get("items") if isinstance(page, dict) else []
            if not isinstance(page_items, list) or not page_items:
                break
            items.extend(page_items)
            if limit and len(items) >= limit:
                break
            if not page.get("next"):
                break
            offset += len(page_items)
        return items[:limit] if limit else items

    def _build_metadata_cache(self, playlist, items):
        playlist = playlist if isinstance(playlist, dict) else {}
        playlist_id = str(playlist.get("id") or playlist_id_from_ref(playlist.get("uri")) or "")
        if not playlist_id:
            raise RuntimeError("Spotify playlist response did not include an id.")
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        p_key = f"spotify:playlist:{playlist_id}"
        playlist_uri = str(playlist.get("uri") or p_key)
        playlist_href = str(((playlist.get("external_urls") or {}).get("spotify")) or playlist.get("href") or f"https://open.spotify.com/playlist/{playlist_id}")
        playlist_name = str(playlist.get("name") or "Spotify playlist")
        owner = playlist.get("owner") if isinstance(playlist.get("owner"), dict) else {}
        owner_name = str(owner.get("display_name") or owner.get("id") or "")
        playlist_images = playlist.get("images") if isinstance(playlist.get("images"), list) else []
        refs = []
        cache = empty_studify_cache()
        cache["updatedAt"] = now
        for alias in (playlist_name, playlist_uri, playlist_href, playlist_id, p_key):
            if alias:
                cache["indexes"]["playlistAliases"][str(alias)] = p_key
        for index, item in enumerate(items if isinstance(items, list) else [], start=1):
            if not isinstance(item, dict):
                continue
            track = item.get("track") if isinstance(item.get("track"), dict) else {}
            if not track or str(track.get("type") or "track").lower() != "track":
                continue
            uri = str(track.get("uri") or "")
            if not uri:
                track_id = str(track.get("id") or "")
                uri = f"spotify:track:{track_id}" if track_id else ""
            if not uri:
                continue
            song_key = uri
            album = track.get("album") if isinstance(track.get("album"), dict) else {}
            artists = track.get("artists") if isinstance(track.get("artists"), list) else []
            artist_names = [
                str(artist.get("name") or "")
                for artist in artists
                if isinstance(artist, dict) and artist.get("name")
            ]
            album_images = album.get("images") if isinstance(album.get("images"), list) else []
            remote_image = best_image_url(album_images)
            added_at = str(item.get("added_at") or "")
            added_ts = timestamp_ms(added_at)
            duration_ms = track.get("duration_ms")
            cache["songs"][song_key] = {
                "songKey": song_key,
                "key": song_key,
                "uri": uri,
                "spotifyHref": str(((track.get("external_urls") or {}).get("spotify")) or track.get("href") or ""),
                "title": str(track.get("name") or "Untitled track"),
                "artists": artist_names,
                "artistList": artist_names,
                "album": str(album.get("name") or ""),
                "albumUri": str(album.get("uri") or ""),
                "duration": duration_text_from_ms(duration_ms),
                "durationMs": duration_ms,
                "explicit": bool(track.get("explicit")),
                "imageUrl": remote_image,
                "remoteImageUrl": remote_image,
                "imageCandidates": image_candidates(album_images),
                "metadataAvailable": True,
            }
            ref = {
                "songKey": song_key,
                "trackKey": song_key,
                "playlistKey": p_key,
                "playlistName": playlist_name,
                "position": len(refs) + 1,
                "dateAdded": added_at,
                "dateAddedText": added_at,
                "dateAddedTimestamp": added_ts,
                "addedBy": str(((item.get("added_by") or {}).get("id")) or ((item.get("added_by") or {}).get("uri")) or ""),
                "capturedAt": now,
            }
            refs.append(ref)
            cache["songPlaylists"][song_key] = [
                {
                    "playlistKey": p_key,
                    "playlistName": playlist_name,
                    "position": ref["position"],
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
                "sourcePlaylistName": playlist_name,
                "unavailableReason": "metadata exported; local audio not matched",
            }
            cache["indexes"]["songAliases"][song_key] = song_key
            track_id = track_id_from_uri(song_key)
            if track_id:
                cache["indexes"]["songAliases"][track_id] = song_key
        cache["playlists"][p_key] = {
            "key": p_key,
            "playlistKey": p_key,
            "uri": playlist_uri,
            "href": playlist_href,
            "name": playlist_name,
            "ownerName": owner_name,
            "imageUrl": best_image_url(playlist_images),
            "remoteImageUrl": best_image_url(playlist_images),
            "imageCandidates": image_candidates(playlist_images),
            "source": "studify-server-exportify",
            "trackCount": len(refs),
            "availableTrackCount": 0,
            "unavailableTrackCount": len(refs),
            "downloadStatus": "metadata",
            "trackRefs": refs,
            "trackKeys": [ref["songKey"] for ref in refs],
            "capturedAt": now,
        }
        return cache

    def read_studify_cache(self):
        if not self.cache_file.exists():
            raise FileNotFoundError(str(self.cache_file))
        with self.cache_file.open("r", encoding="utf-8-sig") as handle:
            cache = json.load(handle)
        if not isinstance(cache, dict):
            return empty_studify_cache()
        return rewrite_cache_urls(cache, self.cache_root, self.server_address[1])

    def import_studify_cache(self, incoming):
        existing = empty_studify_cache()
        if self.cache_file.exists():
            with self.cache_file.open("r", encoding="utf-8-sig") as handle:
                parsed = json.load(handle)
            if isinstance(parsed, dict):
                existing = parsed
        merged = merge_studify_caches(existing, incoming)
        self.cache_file.parent.mkdir(parents=True, exist_ok=True)
        self.cache_file.write_text(
            json.dumps(merged, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        return merged

    def _studify_tools_dir(self):
        return Path(self.repo_root) / "scripts" / "tools"

    @staticmethod
    def _prepend_tools_to_path(env, tools_dir):
        if not tools_dir or not tools_dir.exists():
            return env
        if (
            not (tools_dir / "ffmpeg.exe").exists()
            and not (tools_dir / "ffmpeg").exists()
        ):
            return env
        if not (tools_dir / "deno.exe").exists() and not (tools_dir / "deno").exists():
            return env
        tools_path = str(tools_dir.resolve())
        existing = env.get("PATH", "")
        env["PATH"] = tools_path + (os.pathsep + existing if existing else "")
        return env

    @staticmethod
    def _probe_binary(binary, tools_dir, args, needle, timeout=5):
        if os.name == "nt":
            exe_name = binary + ".exe"
        else:
            exe_name = binary
        vendored = tools_dir / exe_name
        candidates = []
        if vendored.exists():
            candidates.append(str(vendored))
        candidates.append(binary)
        for candidate in candidates:
            try:
                proc = subprocess.run(
                    [candidate, *args],
                    capture_output=True,
                    text=True,
                    timeout=timeout,
                )
            except (FileNotFoundError, subprocess.TimeoutExpired, OSError):
                continue
            if proc.returncode == 0 and needle in (proc.stdout or ""):
                return candidate
        return ""

    def _check_studify_prereqs(self, tools_dir):
        ffmpeg = self._probe_binary("ffmpeg", tools_dir, ["-version"], "ffmpeg version")
        deno = self._probe_binary("deno", tools_dir, ["--version"], "deno")
        missing = []
        if not ffmpeg:
            missing.append("ffmpeg")
        if not deno:
            missing.append("deno")
        if not missing:
            return ""
        return (
            f"Studify offline tools missing: {', '.join(missing)}. "
            f"Run scripts\\Install-StudifyTools.ps1 (or re-run your spotx install .bat) "
            f"to download them into {tools_dir}. "
            f"Without these, spotdl will hang for the full 1h timeout."
        )

    def _load_cached_spotify_token(self):
        token_file = Path(self.token_file)
        if not token_file.exists():
            return ""
        try:
            age = time.time() - token_file.stat().st_mtime
            if age > 3600:
                return ""
            raw = token_file.read_text(encoding="utf-8")
            token = ""
            if raw.strip():
                try:
                    parsed = json.loads(raw)
                    token = str((parsed or {}).get("token") or "").strip()
                except Exception:
                    token = raw.strip()
            if token and re.fullmatch(r"[A-Za-z0-9._~+/=-]+", token):
                return token
        except Exception:
            pass
        return ""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--cache-root", default="")
    parser.add_argument("--repo-root", default="")
    parser.add_argument("--python-exe", default=sys.executable)
    parser.add_argument(
        "--request-log-dir",
        default=os.environ.get("STUDIFY_REQ_LOG_DIR", ""),
        help="If set, write every incoming HTTP request (headers + body) to a timestamped file in this directory. "
        "Disabled by default. Overridable via STUDIFY_REQ_LOG_DIR env var.",
    )
    args = parser.parse_args()

    root = os.path.abspath(args.root)
    if not os.path.isdir(root):
        raise SystemExit(f"Media root not found: {root}")
    cache_root = os.path.abspath(
        args.cache_root or os.path.join(root, "studify-download-cache")
    )
    repo_root = os.path.abspath(args.repo_root or os.getcwd())
    request_log_dir = args.request_log_dir or ""

    server = StudifyServer(
        ("127.0.0.1", args.port),
        MediaHandler,
        root,
        cache_root,
        repo_root,
        args.python_exe,
        request_log_dir=request_log_dir,
    )
    print(
        f"Studify local media server listening at http://127.0.0.1:{args.port}/ for {root}",
        flush=True,
    )
    print(f"Studify download cache root: {cache_root}", flush=True)
    if request_log_dir:
        print(
            f"Studify request log dir: {os.path.abspath(request_log_dir)} (TESTING ONLY - records every request body)",
            flush=True,
        )
    else:
        print(
            "Studify request logging: disabled (set --request-log-dir or STUDIFY_REQ_LOG_DIR to enable)",
            flush=True,
        )
    server.serve_forever()


if __name__ == "__main__":
    main()
