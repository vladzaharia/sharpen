"""A replay's maps and a rink's map become the record beside them."""

from __future__ import annotations

import hashlib
import json
import sys
from collections.abc import Collection
from math import ceil
from pathlib import Path
from typing import Any

from ..media import Record
from ..rinkmap import Rink
from .carry import NumberRow
from .form import (
    RATE,
    Head,
    Made,
    PathMinute,
    PathRow,
    RinkForm,
    check_parts,
    made,
    pack,
    read_maps,
    record_file,
    unpack,
)
from .make import LOOK, place_rows, solve
from .movement import move_rows
from .shifts import shifts

Hints = dict[int, list[int]]  # Path to the counts of the four hints.
# Path to (film seconds, number read, how sure the reader is, 0 to 1).
Reads = dict[int, list[tuple[float, int, float]]]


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


def _paths(places: list[list[PathMinute]]) -> list[PathRow]:
    """Every path with what is told of it so far: when it is there."""
    spans: dict[int, list[int]] = {}
    for minute, rows in enumerate(places):
        for row in rows:
            first = minute * 60 * RATE + row["from"]
            span = spans.setdefault(row["id"], [first, first])
            span[1] = first + len(row["how"]) - 1
    return [(ident, "unknown", 0, None, 0, a, b) for ident, (a, b) in sorted(spans.items())]


def build(
    index: Record,
    folder: Path,
    rink: Rink,
    of: dict[str, str],
    hints: Hints,
    reads: Reads,
    closed: Collection[int] = (),
) -> tuple[Head, list[NumberRow]]:
    """Writes folder/record; the head comes last, so no head means no record.

    reads are every number reading, for the shifts, and are never written. closed
    are the paths of forgotten players: no number may reach them.
    """
    seconds = ceil(index["seconds"])
    looks = read_maps(index, folder)
    moments = solve(looks, rink, seconds)
    if moments.dropped:
        print(f"record_paths_over_limit {moments.dropped}", file=sys.stderr)
    places = place_rows(moments, rink)
    out = folder / "record"
    parts: dict[str, Made] = {}
    packed: dict[str, list[bytes]] = {}

    def add(name: str, files: list[Any], from_: dict[str, str], **more: str) -> None:
        parts[name] = made(of | more, from_, len(files))
        packed[name] = [pack(rows) for rows in files]

    add("places", places, {})
    after = {"places": parts["places"]["make"]}
    add("movement", move_rows(moments), after)
    paths = _paths(places)
    add("paths", [paths], after)
    length, width = rink.sheet.length, rink.sheet.width
    whole, numbers = shifts(looks, places, paths, reads, length, width, closed)
    # Other readings, or somebody forgotten, make other shifts of the same paths.
    asked = json.dumps([sorted(reads.items()), sorted(closed)])
    told = hashlib.sha256(asked.encode()).hexdigest()[:12]
    add("shifts", [whole], after | {"paths": parts["paths"]["make"]}, told=told)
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
        "sides": {"a": None, "b": None},
        "parts": parts,
    }
    # Nothing is written that a reader would refuse.
    check_parts(
        {k: {n: unpack(k, data, head) for n, data in enumerate(v)} for k, v in packed.items()}, head
    )
    for name, blobs in packed.items():
        for n, data in enumerate(blobs):
            file = out / record_file(name, parts[name]["make"], n, len(blobs))
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
    (out / "head.json").write_text(json.dumps(head, separators=(",", ":"), allow_nan=False))
    return head, numbers
