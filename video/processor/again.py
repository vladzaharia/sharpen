"""A stored replay read again for the record alone: its pieces as one film.

The pieces stay as they are, so the new maps and skeletons are of the very pieces the player has.
"""

from __future__ import annotations

import gzip
import json
import sys
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import NoReturn

from reviewer.contract import Record
from vision import chip
from vision.media import VisionError, join, probe
from vision.record.bodies.make import Bodies, Piece
from vision.record.form import record_file, unpack

from . import game_record, weights
from .bodies import _BROKEN
from .contract import JobError, require

Stopped = Callable[[], bool]


def _go_on(stopped: Stopped) -> None:
    if stopped():
        raise VisionError("stopped")


def _refuse(why: str) -> NoReturn:
    print(f"again_refused {why}", file=sys.stderr)
    raise JobError(f"again_{why}")


def joined(job: Record, raw: Path, stopped: Stopped) -> list[Record]:
    """The staged pieces as the one input of the job, joined without encoding any picture."""
    require(weights.ready(raw.parent, "bodies") is not None, "invalid_model")
    if job["endsAt"] - job["startsAt"] > game_record.MAX_FILM:
        _refuse("long")
    if job["again"]["scouting"]:
        _refuse("scouting")
    paths = [raw / str(n) for n in range(len(job["saved"]))]
    if not all(path.is_file() for path in paths):
        _refuse("missing")
    require(set(raw.iterdir()) == set(paths), "invalid_input")
    size = None
    for path, piece in zip(paths, job["saved"], strict=True):
        _go_on(stopped)
        source = {"path": str(path), "angle": "rink", "offset": 0}
        try:
            film = probe(0, source, panorama=True, ordered=True)
        except VisionError as error:
            if error.code != "invalid_video":
                raise
            _refuse("broken")
        if abs(film.duration_ms - piece["seconds"] * 1000) > 1000:
            _refuse("broken")
        if film.panorama is None:
            _refuse("flat")
        size = size or (film.width, film.height)
        if (film.width, film.height) != size:
            _refuse("shape")
    target = raw / "rink.mp4"
    try:
        join([(p, at["offset"]) for p, at in zip(paths, job["saved"], strict=True)], target, 0)
    except VisionError as error:
        if error.code != "invalid_video":
            raise
        _refuse("broken")
    _go_on(stopped)
    return [{"path": str(target), "angle": "rink", "offset": job["saved"][0]["offset"]}]


def layout(job: Record) -> tuple[Record, list]:
    """The stored replay's index and the input of each part, which is always the joined one."""
    parts = [{"start": p["offset"], "seconds": p["seconds"]} for p in job["saved"]]
    index = {"version": 1, "seconds": job["endsAt"] - job["startsAt"], "parts": parts}
    return index, [0] * len(parts)


def finish(job: Record, root: Path, dest: Path, head: Record, stopped: Stopped) -> list:
    """Put the maps and the skeletons into the record, the head last. The pieces with a map."""
    make = job["again"]["make"]
    out = dest / "record"
    maps = [n for n in range(len(job["saved"])) if (dest / f"{n}.json").is_file()]

    def read(part: str, n: int) -> list:
        made = head["parts"][part]
        file = out / record_file(part, made["make"], n, made["files"])
        return unpack(part, file.read_bytes(), head)

    def pieces() -> Iterator[Piece]:
        for n in maps:
            _go_on(stopped)
            data = (dest / f"{n}.json").read_bytes()
            yield n, job["saved"][n]["offset"], root / "raw" / str(n), data

    model = weights.ready(root, "bodies")
    require(model is not None, "invalid_model")
    parts = {
        "paths": {0: read("paths", 0)},
        "places": {n: read("places", n) for n in range(head["parts"]["places"]["files"])},
    }
    chip.forget()
    files = {}
    try:
        with Bodies(model, head, parts, (), chip.cpus()) as bodies:
            for _, told in bodies.look_each(pieces()):
                try:
                    told()
                except VisionError as error:
                    if error.code not in _BROKEN:
                        raise
            _go_on(stopped)
            files, made = bodies.finish()
        head["parts"]["body"] = {**made, "make": make}
    except VisionError as error:
        # A sheet mapped from its own paint has no skeletons, as a film with nobody in it.
        if error.code not in ("unknown_rink", "no_bodies"):
            raise
        print("again_no_bodies", file=sys.stderr)
    files = {record_file("body", make, n, len(files)): data for n, data in files.items()}
    for n in maps:
        files[f"map-{make}/{n}.gz"] = gzip.compress((dest / f"{n}.json").read_bytes(), mtime=0)
    for name, data in files.items():
        _go_on(stopped)
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        (out / name).write_bytes(data)
    (out / "head.json").write_text(json.dumps(head, separators=(",", ":"), allow_nan=False))
    return maps
