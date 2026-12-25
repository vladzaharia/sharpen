"""Resolve competitive citations against the actual published camera, for display only."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from reviewer.contract import Record, integer, shirt_color
from vision.record.form import check_head, record_file, unpack
from vision.record.judge import GameRecord, open_record

from .cache import _micros
from .contract import JobError
from .director import MAX_STEP_US, MIN_STEP_US, STEP, US

Spots = list[list[Any]]


def _locate(
    frames: list[tuple[int, Spots]],
    centers: dict[int, list[int]],
    number: int,
    record: GameRecord,
) -> int | None:
    """Require the same isolated print, anchored to the reviewed upper body at each stop."""
    local = color = last = 0
    remaining = set(centers)
    for i, (clock, spots) in enumerate(frames):
        if not spots or (i and not MIN_STEP_US <= clock - last <= MAX_STEP_US):
            return None
        # Only the enhanced map carries an observed number, color and two link directions.
        if any(len(s) != 15 for s in spots):
            return None
        same = [s for s in spots if s[14] == number]
        if any(not shirt_color(s[8]) for s in same):
            return None
        if not i:
            x, y = centers[clock]
            candidates = [
                s for s in same if abs(x - s[1]) <= 4 and abs(y - (s[2] - 2 * s[4] / 3)) <= 4
            ]
            if len(candidates) != 1:
                return None
            color, local = candidates[0][8], candidates[0][0]
        matches = [s for s in same if s[8] == color]
        if len(matches) != 1 or sum(s[0] == local for s in spots) != 1:
            return None
        spot = matches[0]
        if (
            spot[0] != local
            or not integer(spot[14], 99)
            or spot[7] != 2
            or record.judge(spot[0], clock / US, "other") is None
            or (i and spot[12] != 1)
            or (i + 1 < len(frames) and spot[13] != 1)
        ):
            return None
        if clock in centers:
            x, y = centers[clock]
            if abs(x - spot[1]) > 4 or abs(y - (spot[2] - 2 * spot[4] / 3)) > 4:
                return None
            remaining.discard(clock)
        last = clock
    return color if not remaining else None


def _places(folder: Path) -> GameRecord | None:
    """Where the game's record has everybody, or None without a record."""
    try:
        head = check_head(json.loads((folder / "head.json").read_bytes()))
        part = head["parts"]["places"]
        minutes = {
            n: unpack(
                "places",
                (folder / record_file("places", part["make"], n, part["files"])).read_bytes(),
                head,
            )
            for n in range(part["files"])
        }
        return open_record(head, {"places": minutes})
    except (OSError, ValueError):
        return None


class ReplayColors:
    """Bound the lifetime and size of the decoded sidecars to one job."""

    def __init__(self, replay: Record, root: Path):
        self.parts = replay["parts"]

        @lru_cache(maxsize=4)
        def ticks(index: int) -> list[list[Any]]:
            rows: list[list[Any]] = json.loads((root / f"{index}.json").read_bytes())
            return rows

        self.ticks = ticks
        self.record = _places(root / "record")

    def at(self, number: int, points: dict[float, list[int]]) -> int | None:
        # Camera containment has already been established by annotate(). Do not
        # move a pin onto an adjacent exposure, even if it has the right print.
        try:
            centers = {_micros(t): xy for t, xy in points.items()}
            first, last = min(centers), max(centers)
            frames: list[tuple[int, Spots]] = []
            for index, part in enumerate(self.parts):
                start = round(part["start"] * US)
                if start > last or start + round(part["seconds"] * US) <= first:
                    continue
                if part.get("plain"):
                    return None
                for i, tick in enumerate(self.ticks(index)):
                    at = start + (tick[5] if len(tick) == 6 else i * STEP)
                    if first <= at <= last:
                        frames.append((at, tick[4]))
            return _locate(frames, centers, number, self.record) if self.record else None
        except (JobError, OSError, TypeError, KeyError, IndexError, ValueError, OverflowError):
            # Missing maps cannot invalidate an otherwise playable coaching clip.
            return None
