"""The game's record beside a job's replay: which rink, the files, and their names.

Nothing here may end a paid review, and nothing is logged but a fixed word.
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

import numpy as np
from reviewer.contract import Record
from vision.media import _FFMPEG, Source, _run, probe
from vision.record.build import Reads, build
from vision.record.form import check_head, record_file
from vision.rinkmap import Rink, clear_picture, moments
from vision.rinks import find
from vision.shape import CANVAS

from .director import Hints


def rink_of(source: Source) -> Rink | None:
    """The map of the sheet this film shows, from about 30 frames, or None."""
    # Only a 2:1 picture has map points, and they lie on the canvas.
    if source.panorama is None or not source.panorama.projected:
        return None
    wide, high = CANVAS
    try:
        frames = []
        for at in moments(source.duration_ms):
            raw = _run(
                [
                    *_FFMPEG, "-v", "error", *source.local, "-ss", f"{at / 1000:.3f}",
                    "-i", str(source.path), "-map", "0:v:0", "-frames:v", "1",
                    "-vf", f"scale={wide}:{high}", "-f", "rawvideo", "-pix_fmt", "bgr24",
                    "pipe:1",
                ],
                source.index,
                "invalid_video",
                60,
            )  # fmt: skip
            if len(raw) == wide * high * 3:
                frames.append(np.frombuffer(raw, np.uint8).reshape(high, wide, 3))
        return find(clear_picture(frames))
    except Exception:  # noqa: BLE001 - a film without a rink still gets its review
        print("record_no_rink", file=sys.stderr)
        return None


def find_rink(job: Record, inputs: list[Record], pano: set[int]) -> Rink | None:
    """The rink of the first camera the replay lens fits."""
    first = min(pano)
    try:
        source = probe(first, inputs[first], panorama=True, ordered=first >= len(job["feeds"]))
    except Exception:  # noqa: BLE001 - the search reports an unreadable film itself
        return None
    return rink_of(source)


def write(
    index: Record,
    dest: Path,
    rink: Rink | None,
    of: dict[str, str],
    hints: Hints,
    reads: Reads,
) -> Record:
    """Status fields for the record of the replay in dest; {} after a fault.

    Without a rink's map there are only numbers.
    """
    if rink is None:
        return {"numbers": []}
    try:
        head, numbers = build(index, dest, rink, of, hints, reads)
        check_head(head)
        return {"record": head, "numbers": [list(row) for row in numbers]}
    except Exception:  # noqa: BLE001 - the review is paid for, the replay stands
        shutil.rmtree(dest / "record", ignore_errors=True)
        print("record_failed", file=sys.stderr)
        return {}


def record_path(status: Record, part: str, n: int) -> str | None:
    """A file the finished job's head names, in the record's folder, or None."""
    head = status.get("record")
    if status.get("state") not in ("complete", "failed") or not head:
        return None
    made = head["parts"].get(part)
    if made is None:
        return None
    try:
        return record_file(part, made["make"], n, made["files"])
    except ValueError:
        return None
