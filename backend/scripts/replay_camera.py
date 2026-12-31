"""Run the camera detection on the recorded darts of the live test.

Usage:
    cd backend
    uv run python scripts/replay_camera.py <data folder>

The folder holds the results as CSV, the calibrations and the pictures before and
after every dart. Exits with 1 if fewer darts are correct than before, or if a wrong
dart is reported as sure.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path

# Ensure the backend package is importable when run from the backend/ directory.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import cv2
import numpy as np

from app.camera.calibration import Camera
from app.camera.lines import (
    FINE,
    Hit,
    changes,
    difference,
    find_axes,
    locate,
    mask,
    region,
)

REQUIRED = 261  # correct darts of both rounds together
RESULTS = "results_round1.csv", "results.csv"
# The cameras were calibrated again at 21:49; both calibrations are in the folder.
EVENING = "2026-12-31T21:49:00"
CALIBRATIONS = "calibration_afternoon.json", "calibration_round1_evening.json"


def load_darts(data: Path) -> list[tuple]:
    """(round, calibration, earlier darts in the board?, first stamp, stamp, truth)"""
    darts = []
    for n, name in enumerate(RESULTS, 1):
        first = {}
        with (data / name).open(newline="", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                is_later = r["time"] in first
                empty = first.setdefault(r["time"], r["stamp"])
                calibration = CALIBRATIONS[r["time"] > EVENING]
                # The prototype called the bull differently
                truth = "B" if r["truth"] == "BULL" else r["truth"]
                darts.append((n, calibration, is_later, empty, r["stamp"], truth))
    return darts


def pictures(data: Path, stamp: str, moment: str) -> list[np.ndarray]:
    folder = data / "pictures"
    return [cv2.imread(str(folder / f"{stamp}_{i}_{moment}.jpg")) for i in (1, 2, 3)]


def replay(data: Path, dart: tuple) -> tuple[int, str, str, Hit | None]:
    cv2.setNumThreads(1)
    n, calibration, is_later, first, stamp, truth = dart
    views = json.loads((data / calibration).read_text())["views"]
    cams = [Camera(v["size"], v["params"]) for v in views]
    before = pictures(data, stamp, "before")
    after = pictures(data, stamp, "after")
    empty = pictures(data, first, "before")
    lines = []
    for cam, e, b, a in zip(cams, empty, before, after):
        roi = region(cam)
        old = changes(e, b, roi) if is_later else np.zeros_like(roi)
        lines.append(find_axes(mask(difference(b, a, roi), FINE, 30), old, cam))
    return n, stamp, truth, locate(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("data", type=Path, help="folder with the recorded darts")
    data = parser.parse_args().data
    workers = min(max((os.cpu_count() or 4) - 2, 1), 6)
    with ProcessPoolExecutor(workers) as pool:
        found = list(pool.map(partial(replay, data), load_darts(data), chunksize=6))
    correct = sure_wrong = 0
    for n in (1, 2):
        part = [(h, truth) for k, _, truth, h in found if k == n]
        good = sum(h is not None and h.field == truth for h, truth in part)
        sure = [h.field == truth for h, truth in part if h is not None and h.sure]
        correct += good
        sure_wrong += sure.count(False)
        print(f"round {n}: correct {good}/{len(part)}", end=", ")
        print(f"sure {len(sure)}, of these wrong: {sure.count(False)}")
    for _, stamp, truth, h in found:
        if h is None or h.field != truth:
            print("wrong:", stamp, truth, "->", h and (h.field, h.reason))
    return 1 if correct < REQUIRED or sure_wrong else 0


if __name__ == "__main__":
    sys.exit(main())
