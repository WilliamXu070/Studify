import json
import time
import sys
from pathlib import Path

sys.path.insert(0, str((Path(__file__).resolve().parents[1] / "src")))

from studify_exporter import EXPECTED_HEADER
from studify_exporter import auth
from studify_exporter.exporter import normalize_track, write_playlist_csv
from studify_exporter.studify_library import (
    CacheMigrationError,
    build_studify_cache,
    merge_studify_caches,
    read_studify_cache,
    write_studify_cache,
)
from studify_exporter.spotdl_runner import SpotdlRunResult, write_songs_file
from studify_exporter.validator import validate_csv
from studify_exporter import cli
from studify_exporter.spotify_client import Playlist


def sample_track_item(
    name="Chopin: Nocturne No. 20 in C-Sharp Minor, Op. Posth.",
    uri="spotify:track:2MSgFefjK0T7Iwjvr3OKqV",
    added_at="2026-05-27T14:25:31Z",
):
    return {
        "added_at": added_at,
        "added_by": {"id": "spotify:user:idb4195eighroua494u5ybqvr"},
        "track": {
            "uri": uri,
            "name": name,
            "external_urls": {"spotify": "https://open.spotify.com/track/" + uri.rsplit(":", 1)[-1]},
            "artists": [
                {"uri": "spotify:artist:7y97mc3bZRFXzT2szRM4L4", "name": "Frederic Chopin"},
                {"uri": "spotify:artist:2YdRnOqBXCl9g8xCLcGh8C", "name": "Mikhail Pletnev"},
            ],
            "duration_ms": 266200,
            "disc_number": 1,
            "track_number": 8,
            "preview_url": "https://p.scdn.co/mp3-preview/04dc0db6934da027a279c04eabe1faf66ba373dd?cid=9950ac751e34487dbbe027c4fd7f8e99",
            "explicit": False,
            "popularity": 68,
            "external_ids": {"isrc": "GBAYC8800384"},
            "album": {
                "uri": "spotify:album:3hW1TEeZRJ01XycQFABjj9",
                "name": "Chopin: Piano Sonata No. 2, Nocturnes, Barcarolle & Scherzo",
                "artists": [
                    {
                        "uri": "spotify:artist:7y97mc3bZRFXzT2szRM4L4",
                        "name": "Frederic Chopin",
                    },
                    {
                        "uri": "spotify:artist:2YdRnOqBXCl9g8xCLcGh8C",
                        "name": "Mikhail Pletnev",
                    },
                ],
                "release_date": "2000-01-01",
                "images": [{"url": "https://i.scdn.co/image/ab67616d0000b273ae4dfa09519c27b64cd5a958"}],
            },
        },
    }


def test_header_matches_expected():
    assert EXPECTED_HEADER == [
        "Track URI",
        "Track Name",
        "Artist URI(s)",
        "Artist Name(s)",
        "Album URI",
        "Album Name",
        "Album Artist URI(s)",
        "Album Artist Name(s)",
        "Album Release Date",
        "Album Image URL",
        "Disc Number",
        "Track Number",
        "Track Duration (ms)",
        "Track Preview URL",
        "Explicit",
        "Popularity",
        "ISRC",
        "Added By",
        "Added At",
    ]


def test_normalize_track_row_matches_contract():
    row = normalize_track(sample_track_item())
    assert row["Track URI"] == "spotify:track:2MSgFefjK0T7Iwjvr3OKqV"
    assert row["Track Name"] == "Chopin: Nocturne No. 20 in C-Sharp Minor, Op. Posth."
    assert row["Artist URI(s)"] == (
        "spotify:artist:7y97mc3bZRFXzT2szRM4L4, spotify:artist:2YdRnOqBXCl9g8xCLcGh8C"
    )
    assert row["Added By"] == "spotify:user:idb4195eighroua494u5ybqvr"
    assert row["ISRC"] == "GBAYC8800384"


def test_writer_and_validate(tmp_path: Path):
    csv_path = tmp_path / "test.csv"
    row = normalize_track(sample_track_item())
    write_playlist_csv([row], csv_path)
    assert validate_csv(csv_path)


def test_cli_exports_named_playlist_to_requested_path(monkeypatch, tmp_path: Path):
    out_path = tmp_path / "test.csv"

    def fake_get_access_token(**_: object) -> str:
        return "token"

    def fake_create_session(access_token: str):
        assert access_token == "token"
        return "session"

    def fake_search_playlist_by_query(
        _session: object,
        query: str,
        limit: int = 50,  # noqa: ARG001
    ) -> list[Playlist]:
        assert query == "test"
        assert limit == 50
        return [Playlist(id="playlist-id-123", name="test", tracks_total=1)]

    def fake_get_playlist_tracks(_session: object, playlist_id: str, page_size: int = 100, max_items=None):
        assert playlist_id == "playlist-id-123"
        assert page_size == 100
        assert max_items is None
        return [sample_track_item()]

    monkeypatch.setattr(cli, "get_access_token", fake_get_access_token)
    monkeypatch.setattr(cli, "create_session", fake_create_session)
    monkeypatch.setattr(cli, "search_playlist_by_query", fake_search_playlist_by_query)
    monkeypatch.setattr(cli, "get_playlist_tracks", fake_get_playlist_tracks)

    result = cli.main(
        [
            "--playlist",
            "test",
            "--out",
            str(out_path),
            "--client-id",
            "dummy-client-id",
        ]
    )
    assert result == 0
    assert out_path.exists()
    assert validate_csv(out_path)


def test_cli_reuses_env_access_token_without_interactive(monkeypatch, tmp_path: Path):
    out_path = tmp_path / "test.csv"

    def fake_get_access_token(**kwargs: object) -> str:
        assert kwargs["access_token"] == "env-token"
        assert kwargs["allow_interactive"] is False
        assert kwargs["client_id"] == ""
        return "env-token"

    def fake_create_session(access_token: str):
        assert access_token == "env-token"
        return "session"

    def fake_search_playlist_by_query(
        _session: object,
        query: str,
        limit: int = 50,  # noqa: ARG001
    ) -> list[Playlist]:
        assert query == "test"
        assert limit == 50
        return [Playlist(id="playlist-id-123", name="test", tracks_total=1)]

    def fake_get_playlist_tracks(_session: object, playlist_id: str, page_size: int = 100, max_items=None):
        assert playlist_id == "playlist-id-123"
        assert page_size == 100
        assert max_items is None
        return [sample_track_item()]

    monkeypatch.setenv("SPOTIFY_ACCESS_TOKEN", "env-token")
    monkeypatch.setattr(cli, "get_access_token", fake_get_access_token)
    monkeypatch.setattr(cli, "create_session", fake_create_session)
    monkeypatch.setattr(cli, "search_playlist_by_query", fake_search_playlist_by_query)
    monkeypatch.setattr(cli, "get_playlist_tracks", fake_get_playlist_tracks)

    result = cli.main(
        [
            "--playlist",
            "test",
            "--out",
            str(out_path),
            "--no-interactive",
        ]
    )
    assert result == 0
    assert out_path.exists()
    assert validate_csv(out_path)


def test_build_studify_json_cache_downloads_artwork_and_preserves_export_order(tmp_path: Path):
    artwork_dir = tmp_path / "artwork"
    playlist = Playlist(
        id="playlist-id-123",
        name="test",
        tracks_total=3,
        owner_name="William",
        uri="spotify:playlist:playlist-id-123",
        href="https://open.spotify.com/playlist/playlist-id-123",
        image_url="https://i.scdn.co/image/playlist",
    )
    items = [
        sample_track_item("First", "spotify:track:first", "2026-05-27T14:25:31Z"),
        sample_track_item("Second", "spotify:track:second", "2026-05-26T14:25:31Z"),
        sample_track_item("Third", "spotify:track:third", "2026-05-25T14:25:31Z"),
    ]

    def fake_downloader(_url: str, out_dir: Path, stem: str) -> str:
        out_dir.mkdir(parents=True, exist_ok=True)
        path = out_dir / f"{stem.replace(':', '-')}.jpg"
        path.write_bytes(b"fake image")
        return path.as_uri()

    cache = build_studify_cache(
        playlist,
        items,
        artwork_dir=artwork_dir,
        artwork_downloader=fake_downloader,
    )

    playlist_key = "spotify:playlist:playlist-id-123"
    assert cache["schemaVersion"] == 3
    assert cache["playlists"][playlist_key]["name"] == "test"
    assert cache["playlists"][playlist_key]["owner"] == "William"
    assert [track["uri"] for track in cache["playlists"][playlist_key]["tracks"]] == [
        "spotify:track:first",
        "spotify:track:second",
        "spotify:track:third",
    ]
    assert [ref["position"] for ref in cache["playlists"][playlist_key]["tracks"]] == [1, 2, 3]
    assert cache["songs"]["spotify:track:first"]["name"] == "First"
    assert cache["songs"]["spotify:track:first"]["lengthText"] == "4:26"
    assert cache["songs"]["spotify:track:first"]["image"]["local"].endswith("track-first.jpg")
    assert cache["songs"]["spotify:track:first"]["music"]["status"] == "metadata"
    assert (artwork_dir / "track-first.jpg").exists()


def test_cache_merge_preserves_local_artwork_when_live_capture_has_only_remote_images():
    playlist = Playlist(
        id="playlist-id-123",
        name="test",
        tracks_total=1,
        owner_name="William",
        uri="spotify:playlist:playlist-id-123",
        image_url="https://images.example/playlist.jpg",
    )
    existing = build_studify_cache(playlist, [sample_track_item()], download_images=False)
    incoming = build_studify_cache(playlist, [sample_track_item()], download_images=False)
    playlist_uri = "spotify:playlist:playlist-id-123"
    song_uri = "spotify:track:2MSgFefjK0T7Iwjvr3OKqV"
    existing["playlists"][playlist_uri]["image"]["local"] = "artwork/playlists/playlist-id-123.jpg"
    existing["songs"][song_uri]["image"]["local"] = "artwork/tracks/2MSgFefjK0T7Iwjvr3OKqV.jpg"
    incoming["playlists"][playlist_uri]["image"]["local"] = ""
    incoming["songs"][song_uri]["image"]["local"] = ""

    merged = merge_studify_caches(existing, incoming)

    assert merged["playlists"][playlist_uri]["image"]["local"] == "artwork/playlists/playlist-id-123.jpg"
    assert merged["songs"][song_uri]["image"]["local"] == "artwork/tracks/2MSgFefjK0T7Iwjvr3OKqV.jpg"


def test_schema_v3_round_trip_preserves_desktop_audio_identity_and_catalog_metadata(tmp_path: Path):
    playlist = Playlist(
        id="playlist-id-123",
        name="test",
        tracks_total=1,
        owner_name="William",
        uri="spotify:playlist:playlist-id-123",
    )
    cache = build_studify_cache(playlist, [sample_track_item()], download_images=False)
    playlist_uri = "spotify:playlist:playlist-id-123"
    song_uri = "spotify:track:2MSgFefjK0T7Iwjvr3OKqV"
    cache["playlists"][playlist_uri].update(
        {
            "kind": "playlist",
            "catalogSource": "spotify-user-playlists",
            "catalogSeenAt": "2026-07-23T04:45:44Z",
            "nativeMountedAt": "2026-07-23T04:40:00Z",
        }
    )
    cache["songs"][song_uri]["music"] = {
        "local": "Nocturne.mp3",
        "localRoot": r"C:\Users\Fixture\Desktop\Spotify",
        "status": "audio",
        "duration": 266.2,
        "durationMs": 266200,
        "size": 4416589,
        "mtime": "2026-06-07T17:27:20.334Z",
        "mtimeMs": 1780853240334,
        "artworkIdentity": song_uri,
        "provenance": {
            "source": "legacy-desktop-import",
            "method": "exact-title-artist",
        },
        "error": "",
    }
    cache_path = tmp_path / "studify-cache.json"

    write_studify_cache(cache, cache_path)
    restored = read_studify_cache(cache_path)

    assert restored["playlists"][playlist_uri]["catalogSource"] == "spotify-user-playlists"
    assert restored["playlists"][playlist_uri]["catalogSeenAt"] == "2026-07-23T04:45:44Z"
    assert restored["playlists"][playlist_uri]["nativeMountedAt"] == "2026-07-23T04:40:00Z"
    assert restored["songs"][song_uri]["music"] == cache["songs"][song_uri]["music"]


def test_cli_exports_first_three_studify_json(monkeypatch, tmp_path: Path):
    out_path = tmp_path / "test.json"

    def fake_get_access_token(**_: object) -> str:
        return "token"

    def fake_create_session(access_token: str):
        assert access_token == "token"
        return "session"

    def fake_search_playlist_by_query(
        _session: object,
        query: str,
        limit: int = 50,  # noqa: ARG001
    ) -> list[Playlist]:
        assert query == "test"
        return [Playlist(id="playlist-id-123", name="test", tracks_total=10, owner_name="William")]

    def fake_get_playlist_tracks(_session: object, playlist_id: str, page_size: int = 100, max_items=None):
        assert playlist_id == "playlist-id-123"
        assert page_size == 100
        assert max_items == 3
        return [
            sample_track_item("First", "spotify:track:first"),
            sample_track_item("Second", "spotify:track:second"),
            sample_track_item("Third", "spotify:track:third"),
        ]

    monkeypatch.setattr(cli, "get_access_token", fake_get_access_token)
    monkeypatch.setattr(cli, "create_session", fake_create_session)
    monkeypatch.setattr(cli, "search_playlist_by_query", fake_search_playlist_by_query)
    monkeypatch.setattr(cli, "get_playlist_tracks", fake_get_playlist_tracks)

    result = cli.main(
        [
            "--playlist",
            "test",
            "--out",
            str(out_path),
            "--client-id",
            "dummy-client-id",
            "--format",
            "studify-json",
            "--limit",
            "3",
            "--no-artwork-download",
        ]
    )

    assert result == 0
    payload = json.loads(out_path.read_text(encoding="utf-8"))
    playlist = payload["playlists"]["spotify:playlist:playlist-id-123"]
    assert [track["uri"] for track in playlist["tracks"]] == [
        "spotify:track:first",
        "spotify:track:second",
        "spotify:track:third",
    ]
    assert payload["songs"]["spotify:track:second"]["name"] == "Second"


def test_cli_cache_root_batches_only_missing_audio_and_reuses_on_second_run(monkeypatch, tmp_path: Path):
    cache_root = tmp_path / "studify-download-cache"
    audio_dir = cache_root / "audio"
    audio_dir.mkdir(parents=True)
    (audio_dir / "first.mp3").write_bytes(b"already downloaded")
    requested_batches = []

    def fake_get_access_token(**_: object) -> str:
        return "token"

    def fake_create_session(access_token: str):
        assert access_token == "token"
        return "session"

    def fake_search_playlist_by_query(
        _session: object,
        query: str,
        limit: int = 50,  # noqa: ARG001
    ) -> list[Playlist]:
        assert query == "test"
        return [
            Playlist(
                id="playlist-id-123",
                name="test",
                tracks_total=3,
                owner_name="William",
                uri="spotify:playlist:playlist-id-123",
                href="https://open.spotify.com/playlist/playlist-id-123",
            )
        ]

    def fake_get_playlist_tracks(_session: object, playlist_id: str, page_size: int = 100, max_items=None):
        assert playlist_id == "playlist-id-123"
        assert page_size == 100
        assert max_items == 3
        return [
            sample_track_item("First", "spotify:track:first"),
            sample_track_item("Second", "spotify:track:second"),
            sample_track_item("Third", "spotify:track:third"),
        ]

    def fake_run_spotdl_for_song_list(*, urls, songs_file, audio_dir, spotdl_home, logs_dir, dry_run=False, tools_dir=None):
        assert tools_dir is None
        requested_batches.append(list(urls))
        requested = write_songs_file(songs_file, urls)
        logs_dir.mkdir(parents=True, exist_ok=True)
        for url in requested:
            track_id = url.rsplit("/", 1)[-1]
            (audio_dir / f"{track_id}.mp3").write_bytes(b"downloaded")
        return SpotdlRunResult(
            mode="songs",
            command=["xargs", "-n", "1", "spotdl", "download"],
            songs_file=songs_file,
            returncode=0,
            stdout_path=logs_dir / "spotdl-songs.stdout.log",
            stderr_path=logs_dir / "spotdl-songs.stderr.log",
            requested_urls=requested,
        )

    monkeypatch.setattr(cli, "get_access_token", fake_get_access_token)
    monkeypatch.setattr(cli, "create_session", fake_create_session)
    monkeypatch.setattr(cli, "search_playlist_by_query", fake_search_playlist_by_query)
    monkeypatch.setattr(cli, "get_playlist_tracks", fake_get_playlist_tracks)
    monkeypatch.setattr(cli, "run_spotdl_for_song_list", fake_run_spotdl_for_song_list)

    args = [
        "--playlist",
        "test",
        "--client-id",
        "dummy-client-id",
        "--format",
        "studify-json",
        "--limit",
        "3",
        "--cache-root",
        str(cache_root),
        "--download-audio",
        "--no-artwork-download",
    ]

    assert cli.main(args) == 0
    assert requested_batches[0] == [
        "https://open.spotify.com/track/second",
        "https://open.spotify.com/track/third",
    ]
    payload = json.loads((cache_root / "studify-cache.json").read_text(encoding="utf-8"))
    assert payload["songs"]["spotify:track:first"]["music"]["status"] == "audio"
    assert payload["songs"]["spotify:track:second"]["music"]["status"] == "audio"
    assert payload["songs"]["spotify:track:third"]["music"]["status"] == "audio"
    assert [track["uri"] for track in payload["playlists"]["spotify:playlist:playlist-id-123"]["tracks"]] == [
        "spotify:track:first",
        "spotify:track:second",
        "spotify:track:third",
    ]
    assert (cache_root / "tmp" / "songs.txt").read_text(encoding="utf-8") == (
        "https://open.spotify.com/track/second\nhttps://open.spotify.com/track/third\n"
    )
    verification = json.loads((cache_root / "logs" / "verification.json").read_text(encoding="utf-8"))
    assert verification["success"] is True
    assert verification["audioCount"] == 3

    assert cli.main(args) == 0
    assert requested_batches[1] == []
    assert (cache_root / "tmp" / "songs.txt").read_text(encoding="utf-8") == ""


def test_read_cache_migrates_v2_atomically_once_with_backup(tmp_path: Path):
    cache_path = tmp_path / "studify-cache.json"
    playlist_uri = "spotify:playlist:legacy"
    first_uri = "spotify:track:first"
    second_uri = "spotify:track:second"
    source = {
        "schemaVersion": 2,
        "updatedAt": "2026-01-01T00:00:00Z",
        "playlists": {
            playlist_uri: {
                "uri": playlist_uri,
                "name": "Legacy",
                "imageUrl": str(tmp_path / "artwork" / "playlist.jpg"),
                "remoteImageUrl": "https://images.example/playlist.jpg",
                "trackRefs": [
                    {"songKey": second_uri, "position": 1},
                    {"songKey": first_uri, "position": 2},
                ],
            }
        },
        "songs": {
            first_uri: {"uri": first_uri, "title": "First", "artists": ["One"]},
            second_uri: {"uri": second_uri, "title": "Second", "artists": ["Two"]},
        },
        "songPlaylists": {
            first_uri: [{"playlistKey": playlist_uri, "playlistName": "Legacy", "position": 2}],
            second_uri: [{"playlistKey": playlist_uri, "playlistName": "Legacy", "position": 1}],
        },
        "downloads": {
            first_uri: {"status": "audio", "localFilePath": str(tmp_path / "audio" / "first.mp3")},
            second_uri: {"status": "metadata"},
        },
    }
    original = json.dumps(source, indent=2) + "\n"
    cache_path.write_text(original, encoding="utf-8")

    migrated = read_studify_cache(cache_path)
    assert migrated["schemaVersion"] == 3
    assert [track["uri"] for track in migrated["playlists"][playlist_uri]["tracks"]] == [second_uri, first_uri]
    assert migrated["songs"][first_uri]["playlists"][0]["position"] == 2
    assert migrated["playlists"][playlist_uri]["image"]["local"] == "artwork/playlist.jpg"
    assert migrated["songs"][first_uri]["music"]["local"] == "audio/first.mp3"
    backup = tmp_path / "studify-cache.pre-v3.json"
    assert backup.read_text(encoding="utf-8") == original

    read_studify_cache(cache_path)
    assert backup.read_text(encoding="utf-8") == original


def test_read_cache_migrates_v1_manifest_and_preserves_membership(tmp_path: Path):
    cache_path = tmp_path / "studify-cache.json"
    playlist_uri = "spotify:playlist:legacy"
    song_uri = "spotify:track:first"
    cache_path.write_text(json.dumps({
        "schemaVersion": 1,
        "profile": {"builtAt": "2026-01-01T00:00:00Z"},
        "playlists": {playlist_uri: {"uri": playlist_uri, "name": "Legacy"}},
        "tracks": {song_uri: {"uri": song_uri, "title": "First", "artists": ["One"]}},
        "playlistTracks": {playlist_uri: [{"trackKey": song_uri, "position": 1}]},
        "downloads": {song_uri: {"status": "audio", "localMediaUrl": str(tmp_path / "audio" / "first.mp3")}},
    }), encoding="utf-8")

    migrated = read_studify_cache(cache_path)
    assert migrated["schemaVersion"] == 3
    assert migrated["playlists"][playlist_uri]["tracks"][0]["uri"] == song_uri
    assert migrated["songs"][song_uri]["playlists"][0]["uri"] == playlist_uri
    assert migrated["songs"][song_uri]["music"]["status"] == "audio"


def test_read_cache_rejects_malformed_cache_without_replacing_it(tmp_path: Path):
    cache_path = tmp_path / "studify-cache.json"
    original = '{"schemaVersion":2,"playlists":[]}'
    cache_path.write_text(original, encoding="utf-8")

    try:
        read_studify_cache(cache_path)
        raise AssertionError("malformed cache unexpectedly migrated")
    except CacheMigrationError as exc:
        assert "rebuild-required" in str(exc)
    assert cache_path.read_text(encoding="utf-8") == original
    assert not (tmp_path / "studify-cache.pre-v3.json").exists()


def test_get_access_token_chooses_most_recent_cached_token(tmp_path: Path, monkeypatch):
    cache_path = tmp_path / "token.json"
    now = auth.time.time()
    monkeypatch.setattr(auth.time, "time", lambda: now)
    cache_path.write_text(
        json.dumps(
            {
                "version": 2,
                "updated_at": now,
                "tokens": [
                    {
                        "access_token": "older-token",
                        "token_type": "Bearer",
                        "scope": "",
                        "expires_at": now + 86400,
                        "refresh_token": "older-refresh",
                        "account_id": "old-account",
                        "last_used_at": now,
                    },
                    {
                        "access_token": "newest-token",
                        "token_type": "Bearer",
                        "scope": "",
                        "expires_at": now + 86400,
                        "refresh_token": "new-refresh",
                        "account_id": "new-account",
                        "last_used_at": now + 1000,
                    },
                ],
            }
        ),
        encoding="utf-8",
    )

    result = auth.get_access_token(
        client_id="dummy",
        redirect_uri="http://127.0.0.1:8888/callback",
        cache_path=cache_path,
        allow_interactive=False,
        verify_access_token=False,
    )
    assert result == "newest-token"


def test_get_access_token_skips_expired_newest_if_not_verifiable_and_uses_older(tmp_path: Path, monkeypatch):
    cache_path = tmp_path / "token.json"
    now = auth.time.time()
    monkeypatch.setattr(auth.time, "time", lambda: now)
    cache_path.write_text(
        json.dumps(
            {
                "version": 2,
                "updated_at": now,
                "tokens": [
                    {
                        "access_token": "expired-token",
                        "token_type": "Bearer",
                        "scope": "",
                        "expires_at": now - 86400,
                        "refresh_token": None,
                        "account_id": "old-account",
                        "last_used_at": now + 1000,
                    },
                    {
                        "access_token": "valid-token",
                        "token_type": "Bearer",
                        "scope": "",
                        "expires_at": now + 86400,
                        "refresh_token": None,
                        "account_id": "new-account",
                        "last_used_at": now,
                    },
                ],
            }
        ),
        encoding="utf-8",
    )

    result = auth.get_access_token(
        client_id="dummy",
        redirect_uri="http://127.0.0.1:8888/callback",
        cache_path=cache_path,
        allow_interactive=False,
        verify_access_token=False,
    )
    assert result == "valid-token"
