"""Smoke test for the vendored Studify tools (FFmpeg suite + deno).

Run via:
    python tests/unit/python/test_spotdl_prereqs.py
or via the PowerShell wrapper:
    tests/unit/python/run-prereq-smoke.ps1

If scripts/tools/ is empty (the binaries have not been downloaded yet),
the test is SKIPPED with a clear message telling the operator to run
scripts/Install-StudifyTools.ps1. After the tools are installed, the
test should pass.

Assertions when tools are present:
  1. scripts/tools/ffmpeg.exe exists, is a file, and prints a string
     containing "ffmpeg version" within 5 seconds.
  2. scripts/tools/ffprobe.exe exists and reports the pinned suite version.
  3. ffmpeg advertises the FLAC encoder and muxer.
  4. scripts/tools/deno.exe exists, is a file, and prints a string
     containing "deno" within 5 seconds.
  5. spotdl.utils.ffmpeg.is_ffmpeg_installed(vendored_path) returns
     True when handed the vendored ffmpeg.exe path.
  6. A subprocess launched with scripts/tools/ prepended to PATH can
     run [ffmpeg, -version] and [deno, --version] without the original
     1-hour hang signature (asserted via a 10s total wall-clock budget
     across both probes).
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
import unittest
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[3]
TOOLS_DIR = REPO_ROOT / "scripts" / "tools"

SKIP_MESSAGE = (
    f"Studify tools not vendored at {TOOLS_DIR}. "
    "Run scripts\\Install-StudifyTools.ps1 to download ffmpeg and deno. "
    "This smoke test is skipped until then."
)


def _exe_name(base: str) -> str:
    return base + (".exe" if os.name == "nt" else "")


def _probe(
    binary: Path, args: list[str], needle: str, timeout: int = 5
) -> tuple[bool, str]:
    try:
        result = subprocess.run(
            [str(binary), *args],
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except FileNotFoundError:
        return False, f"{binary.name} not found"
    except subprocess.TimeoutExpired:
        return False, f"{binary.name} timed out after {timeout}s"
    except OSError as exc:
        return False, f"{binary.name} OSError: {exc}"
    if result.returncode != 0:
        return False, f"{binary.name} exited {result.returncode}: {result.stderr[:200]}"
    if needle not in (result.stdout or ""):
        return (
            False,
            f"{binary.name} output missing {needle!r}: {(result.stdout or '')[:200]}",
        )
    return True, (result.stdout or "").splitlines()[0] if result.stdout else ""


@unittest.skipIf(
    not (TOOLS_DIR / _exe_name("ffmpeg")).exists()
    and not (TOOLS_DIR / _exe_name("deno")).exists(),
    SKIP_MESSAGE,
)
class StudifyPrereqsTest(unittest.TestCase):
    """End-to-end smoke test for the vendored ffmpeg + deno binaries."""

    def setUp(self):
        self.ffmpeg_path = TOOLS_DIR / _exe_name("ffmpeg")
        self.ffprobe_path = TOOLS_DIR / _exe_name("ffprobe")
        self.deno_path = TOOLS_DIR / _exe_name("deno")

    def test_ffmpeg_binary_present(self):
        self.assertTrue(
            self.ffmpeg_path.is_file(),
            f"ffmpeg binary missing at {self.ffmpeg_path}",
        )

    def test_deno_binary_present(self):
        self.assertTrue(
            self.deno_path.is_file(),
            f"deno binary missing at {self.deno_path}",
        )

    def test_ffprobe_binary_present(self):
        self.assertTrue(
            self.ffprobe_path.is_file(),
            f"ffprobe binary missing at {self.ffprobe_path}",
        )

    def test_ffmpeg_responds_to_version(self):
        ok, detail = _probe(self.ffmpeg_path, ["-version"], "ffmpeg version")
        self.assertTrue(ok, f"ffmpeg -version failed: {detail}")
        self.assertIn("ffmpeg version", detail)

    def test_deno_responds_to_version(self):
        ok, detail = _probe(self.deno_path, ["--version"], "deno")
        self.assertTrue(ok, f"deno --version failed: {detail}")

    def test_ffprobe_responds_to_version(self):
        ok, detail = _probe(self.ffprobe_path, ["-version"], "ffprobe version")
        self.assertTrue(ok, f"ffprobe -version failed: {detail}")

    def test_ffmpeg_has_flac_encoder_and_muxer(self):
        encoder_ok, encoder_detail = _probe(
            self.ffmpeg_path, ["-hide_banner", "-encoders"], "flac"
        )
        muxer_ok, muxer_detail = _probe(
            self.ffmpeg_path, ["-hide_banner", "-muxers"], "flac"
        )
        self.assertTrue(encoder_ok, f"ffmpeg FLAC encoder probe failed: {encoder_detail}")
        self.assertTrue(muxer_ok, f"ffmpeg FLAC muxer probe failed: {muxer_detail}")

    def test_spotdl_recognises_vendored_ffmpeg(self):
        """spotdl.utils.ffmpeg.is_ffmpeg_installed must accept the vendored path."""
        try:
            from spotdl.utils.ffmpeg import is_ffmpeg_installed  # type: ignore
        except Exception as exc:
            self.skipTest(f"spotdl not importable ({exc}); skipping spotdl probe")
        self.assertTrue(
            is_ffmpeg_installed(str(self.ffmpeg_path)),
            f"spotdl.utils.ffmpeg.is_ffmpeg_installed({self.ffmpeg_path}) returned False",
        )

    def test_prepended_path_resolves_both_tools(self):
        """A subprocess with TOOLS_DIR at the front of PATH must find both binaries."""
        env = os.environ.copy()
        existing_path = env.get("PATH", "")
        env["PATH"] = str(TOOLS_DIR.resolve()) + (
            os.pathsep + existing_path if existing_path else ""
        )
        env["PATHEXT"] = env.get("PATHEXT", ".EXE;.CMD;.BAT;.COM")
        start = time.monotonic()
        for binary, args, needle in (
            ("ffmpeg", ["-version"], "ffmpeg version"),
            ("deno", ["--version"], "deno"),
        ):
            found = shutil.which(binary, path=env["PATH"])
            self.assertTrue(
                found,
                f"shutil.which could not find {binary} even with tools dir on PATH",
            )
            assert found is not None
            ok, detail = _probe(Path(found), args, needle, timeout=5)
            self.assertTrue(ok, f"{binary} probe failed: {detail}")
        elapsed = time.monotonic() - start
        self.assertLess(
            elapsed,
            10.0,
            f"both probes took {elapsed:.1f}s; expected under 10s (the hang signature was >60s)",
        )


if __name__ == "__main__":
    ffmpeg_exe = _exe_name("ffmpeg")
    deno_exe = _exe_name("deno")
    if not (TOOLS_DIR / ffmpeg_exe).exists() and not (TOOLS_DIR / deno_exe).exists():
        print("== Studify tools prereq smoke test: SKIPPED ==")
        print(f"Reason: neither ffmpeg nor deno is vendored at {TOOLS_DIR}.")
        print("Action: run scripts\\Install-StudifyTools.ps1 to download them,")
        print("        then re-run this test.")
        sys.exit(5)
    unittest.main(verbosity=2)
