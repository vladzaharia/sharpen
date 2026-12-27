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
from ..sweater import Worn, side_colors
from .carry import NumberRow
from .clock import clock
from .form import (
    RATE,
    Head,
    Made,
    RinkForm,
    check_parts,
    made,
    pack,
    read_maps,
    read_stats,
    record_file,
    unpack,
)
from .judge import open_record
from .make import LOOK, place_rows, solve
from .movement import move_rows
from .paths import paths
from .shifts import shifts
from .sides import settle
from .tally import tally

Hints = dict[int, list[int]]  # Path to the counts of the four hints.
# Path to (film seconds, number read, how sure the reader is, 0 to 1).
Reads = dict[int, list[tuple[float, int, float]]]


def _rink(rink: Rink) -> RinkForm:
    length, width, blue = rink.sheet.length, rink.sheet.width, rink.sheet.blue
    middle, across = length / 2, width / 2
    dots = [[middle, across]] + [
        [middle + side * far, across + half * rink.sheet.across]
        for side in (-1, 1)
        for far in (rink.sheet.neutral_dot, rink.sheet.end_dot)
        for half in (-1, 1)
    ]
    return {
        "id": rink.sheet_id,
        "version": rink.version,
        "length": length,
        "width": width,
        "goals": [[middle - rink.sheet.goal, across], [middle + rink.sheet.goal, across]],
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
    worn: Worn | None = None,
) -> tuple[Head, list[NumberRow]]:
    """Writes folder/record; the head comes last, so no head means no record.

    of["read"] is the film second up to which numbers were read, where reading
    ended early. Only the shifts carry it.

    reads are every number reading, for the shifts, and are never written. closed
    are the paths of forgotten players: no number may reach them. blind are the
    spans of film with no places. check raises when the time is used up. worn is the
    skaters' trunk cloth, from which each side's color for drawing is taken.
    """
    of = dict(of)
    read = {"read": of.pop("read")} if "read" in of else {}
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
    packed: dict[str, list[bytes]] = {}

    def add(name: str, files: list[Any], from_: dict[str, str], **more: str) -> None:
        parts[name] = made(of | more, from_, len(files))
        packed[name] = [pack(rows) for rows in files]

    add("places", places, {})
    after = {"places": parts["places"]["make"]}
    add("movement", move_rows(moments), after)
    length, width = rink.sheet.length, rink.sheet.width
    whole, numbers = shifts(looks, places, rows, reads, length, width, closed)
    whole, rows = settle(
        whole, rows, sides, looks, places, numbers, hints, worn or {}, length, width
    )
    # Other readings, or somebody forgotten, make other shifts, which judge the paths,
    # and so does other trunk cloth.
    asked = json.dumps([sorted(reads.items()), sorted(closed), sorted((worn or {}).items())])
    told = hashlib.sha256(asked.encode()).hexdigest()[:12]
    add("paths", [rows], after, told=told)
    add("shifts", [whole], after | {"paths": parts["paths"]["make"]}, told=told, **read)
    # puck: write "puck" here, after the clock.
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
    kits = side_colors(head["sides"], rows, looks, worn or {})
    if kits:
        head["kits"] = kits
    # Nothing is written that a reader would refuse.
    written = {k: {n: unpack(k, data, head) for n, data in enumerate(v)} for k, v in packed.items()}
    check_parts(written, head)
    try:
        record = open_record(head, {"places": written["places"]})
        add("clock", [clock(record, head, rows)], after | {"paths": parts["paths"]["make"]})
        unpack("clock", packed["clock"][0], head)
    except Exception:  # noqa: BLE001 - the record stands without it, and so does the review
        parts.pop("clock", None)
        packed.pop("clock", None)
        print("record_no_clock", file=sys.stderr)
    try:
        record = open_record(head, {k: written[k] for k in ("places", "movement")})
        times = unpack("clock", packed["clock"][0], head) if "clock" in packed else None
        counted = tally(record, head, whole, times, read_stats(), numbers=numbers, paths=rows)
        made_from = {k: parts[k]["make"] for k in ("shifts", "movement", "clock") if k in parts}
        add("tally", [counted], after | made_from)
        unpack("tally", packed["tally"][0], head)
    except Exception:  # noqa: BLE001 - the record stands without it, and so does the review
        parts.pop("tally", None)
        packed.pop("tally", None)
        print("record_no_tally", file=sys.stderr)
    for name, blobs in packed.items():
        for n, data in enumerate(blobs):
            check()
            file = out / record_file(name, parts[name]["make"], n, len(blobs))
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
    (out / "head.json").write_text(json.dumps(head, separators=(",", ":"), allow_nan=False))
    return head, numbers
