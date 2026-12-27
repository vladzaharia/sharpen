"""The game's record beside a job's replay: which rink, the files, and their names.

Nothing here may end a paid review, and nothing is logged but a fixed word.
"""

from __future__ import annotations

import shutil
import sys
from math import ceil
from pathlib import Path
from time import monotonic

import numpy as np
from reviewer.contract import Record
from vision import times
from vision.media import _FFMPEG, Source, _run, probe
from vision.record.build import Reads, build
from vision.record.form import check_head, record_file
from vision.record.sightings import Sightings
from vision.rinkmap import Rink, clear_picture, moments
from vision.rinks import find, maps
from vision.shape import CANVAS
from vision.sweater import Worn

from .director import Hints

# Rink search and record together, for a film of up to half an hour. 75 minutes of
# a full rink take 80 s on a fast machine, a film's processors are slower. The puck takes
# more: a caller that hands sightings over adds vision.record.build.PUCK_SECONDS to this.
SECONDS = 120
_SHORT = 30 * 60
_SLOWER = 8 / 60  # Seconds more for each second of a longer film: 75 minutes get 480.
_SHARE = 1 / 20  # Of a job's window, at most: the clips and the review need the rest.
# A longer film gets no record: the making takes 1 GB at 75 minutes of a full
# rink and grows with the length, beside everything else the job holds.
MAX_FILM = 90 * 60
_PICTURES = 12  # A clear picture needs nine.
_PICTURE_SECONDS = 15
_SAME_TURN = 0.004  # Radians, about 5 pixels.


def seconds(job: Record) -> float:
    """The time this job keeps for rink search and record, the same wherever it is kept."""
    longer = max(0, job["endsAt"] - job["startsAt"] - _SHORT) * _SLOWER
    if "windowSeconds" in job:
        longer = min(longer, max(0, job["windowSeconds"] * _SHARE - SECONDS))
    return SECONDS + longer


def rink_of(source: Source, until: float) -> Rink | None:
    """The map of the sheet this film shows, from a few frames, or None."""
    # Only a 2:1 picture has map points, and they lie on the canvas.
    if source.panorama is None or not source.panorama.projected:
        return None
    wide, high = CANVAS
    frames = []
    for at in moments(source.duration_ms, _PICTURES):
        left = until - monotonic()
        if left <= 0:
            break
        try:
            raw = _run(
                [
                    *_FFMPEG, "-v", "error", *source.local, "-ss", f"{at / 1000:.3f}",
                    "-i", str(source.path), "-map", "0:v:0", "-frames:v", "1",
                    "-vf", f"scale={wide}:{high}", "-f", "rawvideo", "-pix_fmt", "bgr24",
                    "pipe:1",
                ],
                source.index,
                "invalid_video",
                min(_PICTURE_SECONDS, ceil(left)),
            )  # fmt: skip
        except Exception:  # noqa: BLE001, S112 - one broken picture leaves the others
            continue
        if len(raw) == wide * high * 3:
            frames.append(np.frombuffer(raw, np.uint8).reshape(high, wide, 3))
    try:
        rink = find(clear_picture(frames))
    except Exception:  # noqa: BLE001 - a film without a rink still gets its review
        rink = None
    if rink is None:
        print("record_no_rink", file=sys.stderr)
    return rink


def own_rink() -> Rink | None:
    """The sheet surveyed by hand, its camera as it was that day."""
    return next((m for m in maps() if m.sheet_id == "r1"), None)


def find_rinks(
    job: Record,
    inputs: list[Record],
    wanted: set[int],
    planes: frozenset[int],
    until: float,
    known: dict[int, Rink] | None = None,
) -> dict[int, Rink]:
    """The rink of each camera that has one, by its source. A known one is not looked for again."""
    found = {i: rink for i, rink in (known or {}).items() if i in wanted}
    for i in sorted(wanted - found.keys()):
        left = until - monotonic()
        if left <= 0:
            break
        try:
            source = probe(
                i,
                inputs[i],
                panorama=True,
                ordered=i >= len(job["feeds"]),
                timeout=min(20, ceil(left)),
            )
            rink = rink_of(source, until)
            # The fixed ice plane passes only for the camera r1 was surveyed
            # from (their paint columns agree within 3 pixels at 3840).
            if rink is None and i in planes:
                rink = own_rink()
        except Exception:  # noqa: BLE001, S112 - the search never ends a review
            continue
        if rink is not None:
            found[i] = rink
    return found


def _same(a: Rink, b: Rink) -> bool:
    """One map, its camera turned alike: places from one hold for the other."""
    return (a.sheet_id, a.version) == (b.sheet_id, b.version) and all(
        abs(getattr(a.camera, k) - getattr(b.camera, k)) <= _SAME_TURN
        for k in ("yaw", "pitch", "roll")
    )


def _one_camera(
    index: Record, sources: list[int], rinks: dict[int, Rink]
) -> tuple[Rink, list[tuple[float, float]]]:
    """The camera with the most film, and the spans of film it did not make."""
    parts = list(zip(index["parts"], sources, strict=True))

    def film(rink: Rink) -> float:
        return sum(p["seconds"] for p, i in parts if i in rinks and _same(rink, rinks[i]))

    rink = max((rinks[i] for i in sorted(rinks)), key=film)
    return rink, [
        (p["start"], p["start"] + p["seconds"])
        for p, i in parts
        if i not in rinks or not _same(rink, rinks[i])
    ]


def write(
    index: Record,
    sources: list[int],
    dest: Path,
    rinks: dict[int, Rink],
    of: dict[str, str],
    hints: Hints,
    reads: Reads,
    until: float,
    worn: Worn | None = None,
    sightings: Sightings | None = None,
) -> Record:
    """Status fields for the record of the replay in dest; {} after a fault.

    Without a rink's map there is no record, and the replay keeps its own digits.
    """
    if not rinks:
        return {"numbers": []}

    def check(left: float) -> None:
        if monotonic() + left > until:
            raise TimeoutError

    try:
        rink, blind = _one_camera(index, sources, rinks)
        of = {**of, "map": f"{rink.sheet_id}.{rink.version}"}
        head, numbers = build(
            index,
            dest,
            rink,
            of,
            hints,
            reads,
            blind=blind,
            check=check,
            worn=worn,
            sightings=sightings,
            until=until,
        )
        check_head(head)
        return {"record": head, "numbers": [list(row) for row in numbers]}
    except Exception as exc:  # noqa: BLE001 - the review is paid for, the replay stands
        shutil.rmtree(dest / "record", ignore_errors=True)
        word = "record_no_time" if isinstance(exc, TimeoutError) else "record_failed"
        print(word, file=sys.stderr)
        return {}


def record(
    job: Record,
    inputs: list[Record],
    pano: set[int],
    planes: frozenset[int],
    index: Record,
    sources: list[int],
    dest: Path,
    of: dict[str, str],
    hints: Hints,
    reads: Reads,
    until: float,
    worn: Worn | None = None,
    sightings: Sightings | None = None,
    known: dict[int, Rink] | None = None,
) -> Record:
    """Rink search and record together, stopped at until."""
    if index["seconds"] > MAX_FILM:
        return {"numbers": []}
    with times.span("record"):
        rinks = find_rinks(job, inputs, pano & set(sources), planes, until, known)
        return write(index, sources, dest, rinks, of, hints, reads, until, worn, sightings)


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
