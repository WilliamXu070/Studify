"""Validation helpers for exporter CSV output."""

from __future__ import annotations

import csv
from pathlib import Path

from . import EXPECTED_HEADER


def validate_csv(path: Path) -> bool:
    with path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.reader(fh)
        header = next(reader, None)
        if not header:
            raise AssertionError("CSV has no rows.")
        if header != EXPECTED_HEADER:
            raise AssertionError(
                f"CSV header mismatch.\nExpected: {EXPECTED_HEADER}\nFound: {header}"
            )
        row_count = 0
        for row in reader:
            if len(row) != len(EXPECTED_HEADER):
                raise AssertionError(
                    f"Row {row_count + 1} has wrong width ({len(row)} != {len(EXPECTED_HEADER)})."
                )
            row_count += 1
    return True
