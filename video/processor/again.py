"""A stored replay read again for the record alone: its pieces as one film.

The pieces stay as they are, so the new maps and skeletons are of the very pieces the player has.
"""

from __future__ import annotations

import errno
import gzip
import json
import shutil
import sys
from collections.abc import Callable, Iterable, Iterator
from pathlib import Path
from typing import NoReturn

from reviewer.contract import Record
from vision import chip
from vision.media import VisionError, apart, join, probe
from vision.record.bodies.make import Bodies, Piece
from vision.record.form import record_file, unpack
from vision.rinkmap import Rink

from . import game_record, weights
from .bodies import _BROKEN
from .contract import JobError, require

Stopped = Callable[[], bool]
_HALF = 1800  # Half hours of film begin on the clock's.
# `replay._encode` puts a key picture every two seconds. The film it can copy had them every
# 1.07 seconds so far. Cameras that are 4096 wide have two seconds themselves, but a film so
# wide is never copied. A film that was written anew when it was stored reads worse than the
# first time: on 72 minutes 4 of 100 points of sure time were gone, where half a point may be.
# A copy reads the same. One part in twenty, such as a game's first edge, should take a fifth
# of a point.
_APART, _ANEW = 1.5, 0.05


def _go_on(stopped: Stopped) -> None:
    if stopped():
        raise VisionError("stopped")


def _refuse(why: str) -> NoReturn:
    print(f"again_refused {why}", file=sys.stderr)
    raise JobError(f"again_{why}")


def _halves(job: Record) -> list:
    """The half hour of film each piece is from, counted from the first: 0, 0, 1 ..."""
    at = [(job["startsAt"] + p["offset"] + p["seconds"] / 2) // _HALF for p in job["saved"]]
    met = sorted(set(at))
    return [met.index(half) for half in at]


def stretches(job: Record, inputs: list[Record]) -> tuple[list, list] | None:
    """Each half hour as a film of its own, to look for a turned camera, and each part's
    number among them, from 1. None where all of it is one half hour."""
    of = _halves(job)
    if not any(of):
        return None
    raw = Path(inputs[0]["path"]).parent
    films = [
        {
            "path": str(raw / f"stretch-{k}.mp4"),
            "angle": "rink",
            "offset": job["saved"][of.index(k)]["offset"],
        }
        for k in range(of[-1] + 1)
    ]
    return films, [k + 1 for k in of]


def joined(job: Record, raw: Path, stopped: Stopped) -> list[Record]:
    """The staged pieces as the one input of the job, joined without encoding any picture."""
    # The replay plan's clock is not asked: `probe` has every piece's own length checked here.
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
    anew = 0.0
    for path, piece in zip(paths, job["saved"], strict=True):
        _go_on(stopped)
        source = {"path": str(path), "angle": "rink", "offset": 0}
        try:
            film = probe(0, source, panorama=True, ordered=True)
            gap = apart(path, 0)
        except VisionError as error:
            if error.code != "invalid_video":
                raise
            _refuse("broken")
        if (
            abs(film.duration_ms - piece["seconds"] * 1000) > 1000
            or abs(film.container_start) > 0.1  # The join puts it where the list says.
            or film.codec != "h264"
        ):
            _refuse("broken")
        if film.panorama is None:
            _refuse("flat")
        size = size or film.panorama.native
        if film.panorama.native != size:
            _refuse("shape")
        anew += piece["seconds"] if gap > _APART else 0
    if anew > _ANEW * sum(piece["seconds"] for piece in job["saved"]):
        _refuse("anew")
    target = raw / "rink.mp4"
    parts = [(p, at["offset"]) for p, at in zip(paths, job["saved"], strict=True)]
    of = _halves(job)
    joins = [(target, parts)]
    if any(of):
        joins += [
            (raw / f"stretch-{k}.mp4", [p for p, half in zip(parts, of, strict=True) if half == k])
            for k in range(of[-1] + 1)
        ]
    # The film once, and once more where it is also cut into its half hours.
    need = sum(p.stat().st_size for p in paths) * min(len(joins), 2) + 1024**2

    def full() -> bool:
        return shutil.disk_usage(raw).free < need

    if full():
        _refuse("disk")
    for made, some in joins:
        _go_on(stopped)
        try:
            join(some, made, 0)
        except (OSError, VisionError) as error:
            if isinstance(error, OSError) and error.errno != errno.ENOSPC:
                raise
            # The join's own list finds no room before any film does.
            listed = getattr(error.__cause__, "errno", None) == errno.ENOSPC
            if not isinstance(error, OSError) and error.code != "invalid_video" and not listed:
                raise
            out_of_room = isinstance(error, OSError) or listed or full()
            _refuse("disk" if out_of_room else "broken")
    _go_on(stopped)
    return [{"path": str(target), "angle": "rink", "offset": job["saved"][0]["offset"]}]


def layout(job: Record) -> tuple[Record, list]:
    """The stored replay's index and the input of each part, which is always the joined one."""
    parts = [{"start": p["offset"], "seconds": p["seconds"]} for p in job["saved"]]
    index = {"version": 1, "seconds": job["endsAt"] - job["startsAt"], "parts": parts}
    return index, [0] * len(parts)


def finish(
    job: Record,
    root: Path,
    dest: Path,
    head: Record,
    stopped: Stopped,
    rinks: Iterable[Rink] = (),
) -> list:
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
        with Bodies(model, head, parts, (), chip.cpus(), drawn=rinks) as bodies:
            for n, told in bodies.look_each(pieces()):
                try:
                    told()
                except VisionError as error:
                    if error.code not in _BROKEN:
                        raise
                    print(f"again_skipped {n} {error.code}", file=sys.stderr)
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
    try:
        for name, data in files.items():
            _go_on(stopped)
            (out / name).parent.mkdir(parents=True, exist_ok=True)
            (out / name).write_bytes(data)
        (out / "head.json").write_text(json.dumps(head, separators=(",", ":"), allow_nan=False))
    except OSError as error:
        if error.errno != errno.ENOSPC:
            raise
        _refuse("disk")
    return maps
