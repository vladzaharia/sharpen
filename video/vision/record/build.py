"""A replay's maps and a rink's map become the record beside them."""

from __future__ import annotations

import hashlib
import json
import sys
from collections.abc import Callable, Collection, Sequence
from math import ceil
from pathlib import Path
from typing import Any

from ..media import Record
from ..rinkmap import Rink
from .carry import NumberRow
from .form import RATE, Head, Made, RinkForm, made, pack, read_maps
from .make import LOOK, place_rows, solve
from .movement import move_rows
from .paths import paths
from .shifts import shifts

Hints = dict[int, list[int]]  # Path to the counts of the four hints.
Reads = dict[int, list[tuple[float, int]]]  # Path to (film seconds, number read).


def _rink(rink: Rink) -> RinkForm:
    length, width, blue = rink.sheet.length, rink.sheet.width, rink.sheet.blue
    middle, across = length / 2, width / 2
    dots = [[middle, across]] + [
        [middle + side * far, across + half * 22]
        for side in (-1, 1)
        for far in (blue - 5.5, middle - 31)
        for half in (-1, 1)
    ]
    return {
        "id": rink.sheet_id,
        "version": rink.version,
        "length": length,
        "width": width,
        "goals": [[11, across], [length - 11, across]],
        "blue": [middle - blue, middle + blue],
        "dots": sorted(dots),
        "off": {k: 1.0 if v is None else v for k, v in rink.errors.items()},
    }


def build(
    index: Record,
    folder: Path,
    rink: Rink,
    of: dict[str, str],
    hints: Hints,
    reads: Reads,
    closed: Collection[int] = (),
    blind: Sequence[tuple[float, float]] = (),
    check: Callable[[], None] = lambda: None,
) -> tuple[Head, list[NumberRow]]:
    """Writes folder/record; the head comes last, so no head means no record.

    reads are every number reading, for the shifts, and are never written. closed
    are the paths of forgotten players: no number may reach them. blind are the
    spans of film with no places. check raises when the time is used up.
    """
    seconds = ceil(index["seconds"])
    looks = [
        (at, None if any(a <= at < b for a, b in blind) else spots)
        for at, spots in read_maps(index, folder)
    ]
    check()
    moments = solve(looks, rink, seconds, blind)
    check()
    if moments.dropped:
        print(f"record_paths_over_limit {moments.dropped}", file=sys.stderr)
    places = place_rows(moments, rink)
    check()
    rows, sides = paths(looks, places, hints, rink.sheet.length, rink.sheet.width)
    out = folder / "record"
    parts: dict[str, Made] = {}

    def write(name: str, files: list[Any], from_: dict[str, str], **more: str) -> None:
        parts[name] = made(of | more, from_, len(files))
        into = out / f"{name}-{parts[name]['make']}"
        into.mkdir(parents=True, exist_ok=True)
        for n, rows in enumerate(files):
            check()
            (into / f"{n}.gz").write_bytes(pack(rows))

    write("places", places, {})
    after = {"places": parts["places"]["make"]}
    write("movement", move_rows(moments), after)
    write("paths", [rows], after)
    length, width = rink.sheet.length, rink.sheet.width
    whole, numbers = shifts(looks, places, rows, reads, length, width, closed)
    # Other readings, or somebody forgotten, make other shifts of the same paths.
    asked = json.dumps([sorted(reads.items()), sorted(closed)])
    told = hashlib.sha256(asked.encode()).hexdigest()[:12]
    write("shifts", [whole], after | {"paths": parts["paths"]["make"]}, told=told)
    camera = rink.camera
    head: Head = {
        "v": 1,
        "seconds": seconds,
        "rate": RATE,
        "looks": round(1 / LOOK),
        "rink": _rink(rink),
        "cam": {
            "at": [
                camera.x + rink.sheet.length / 2,
                camera.y + rink.sheet.width / 2,
                camera.height,
            ],
            "yaw": camera.yaw,
            "pitch": camera.pitch,
            "roll": camera.roll,
            "off": 1.0,
        },
        "sides": {"a": sides["a"], "b": sides["b"]},
        "parts": parts,
    }
    (out / "head.json").write_text(json.dumps(head, separators=(",", ":"), allow_nan=False))
    return head, numbers
