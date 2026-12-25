"""A replay's maps and a rink's map become the record beside them."""

from __future__ import annotations

import gzip
import hashlib
import json
import sys
from math import ceil
from pathlib import Path
from typing import Any

from ..media import Record
from ..rinkmap import Rink
from .make import LOOK, RATE, Look, PathMinute, place_rows, solve
from .movement import move_rows

# The names of vision/record/form.py. Once it is merged, import them instead,
# with its read_maps, pack and made in place of the three below.
Head = dict[str, Any]
Made = dict[str, Any]
NumberRow = tuple[int, int, int, int, int, int, int]
Hints = dict[int, list[int]]


def read_maps(index: Record, folder: Path) -> list[Look]:
    looks: list[Look] = []
    for n, part in enumerate(index["parts"]):
        path = folder / f"{n}.json"
        # A flat backup may stand without a map.
        if part.get("plain") and not path.exists():
            continue
        for i, tick in enumerate(json.loads(path.read_bytes())):
            within = tick[5] / 1e6 if len(tick) > 5 else i * LOOK
            looks.append((part["start"] + within, tick[4]))
    return looks


def pack(rows: object) -> bytes:
    data = json.dumps(rows, separators=(",", ":"), allow_nan=False).encode()
    return gzip.compress(data, 6, mtime=0)


def made(of: dict[str, str], from_: dict[str, str], files: int) -> Made:
    data = json.dumps({"of": of, "from": from_}, sort_keys=True, separators=(",", ":"))
    make = hashlib.sha256(data.encode()).hexdigest()[:12]
    return {"make": make, "of": of, "from": from_, "files": files}


def _rink(rink: Rink) -> Head:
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


def _paths(places: list[list[PathMinute]]) -> list[list[object]]:
    """Every path with what is told of it so far: when it is there."""
    spans: dict[int, list[int]] = {}
    for minute, rows in enumerate(places):
        for row in rows:
            first = minute * 60 * RATE + row["from"]
            span = spans.setdefault(row["id"], [first, first])
            span[1] = first + len(row["how"]) - 1
    return [[ident, "unknown", 0, None, 0, *span] for ident, span in sorted(spans.items())]


def build(
    index: Record, folder: Path, rink: Rink, of: dict[str, str], hints: Hints
) -> tuple[Head, list[NumberRow]]:
    """Writes folder/record; the head comes last, so no head means no record."""
    seconds = ceil(index["seconds"])
    moments = solve(read_maps(index, folder), rink, seconds)
    if moments.dropped:
        print(f"record_paths_over_limit {moments.dropped}", file=sys.stderr)
    places = place_rows(moments, rink)
    out = folder / "record"
    parts: dict[str, Made] = {}

    def write(name: str, files: list[Any], from_: dict[str, str]) -> None:
        parts[name] = made(of, from_, len(files))
        into = out / f"{name}-{parts[name]['make']}"
        into.mkdir(parents=True, exist_ok=True)
        for n, rows in enumerate(files):
            (into / f"{n}.gz").write_bytes(pack(rows))

    write("places", places, {})
    after = {"places": parts["places"]["make"]}
    write("movement", move_rows(moments), after)
    write("paths", [_paths(places)], after)
    camera = rink.camera
    head = {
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
    (out / "head.json").write_text(json.dumps(head, separators=(",", ":"), allow_nan=False))
    return head, []
