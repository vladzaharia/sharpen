"""A replay's maps and a rink's map become the record beside them."""

from __future__ import annotations

import hashlib
import json
import sys
from collections.abc import Callable, Collection, Sequence
from math import ceil
from pathlib import Path
from typing import Any

import numpy as np

from ..media import Record
from ..rinkmap import Rink
from ..sweater import Worn, side_colors
from .carry import NumberRow
from .clock import clock
from .everywhere import Track, everywhere
from .form import (
    MINUTE,
    RATE,
    Head,
    Made,
    PathMinute,
    PathRow,
    PuckMinute,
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
from .puck import People, Places, find, minutes, worth_showing
from .shifts import shifts
from .sides import settle
from .sightings import Checked, Sightings, checked
from .steady import puck_figure
from .tally import tally

Hints = dict[int, list[int]]  # Path to the counts of the four hints.
# Path to (film seconds, number read, how sure the reader is, 0 to 1).
Reads = dict[int, list[tuple[float, int, float]]]
# Seconds kept for the shifts, for each second of film: a drawn game of 75 minutes takes
# 84 s on a quiet, fast processor, and the film's may be half as fast.
_SHIFTS = 0.04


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


def _tracks(places: list[list[PathMinute]], rows: list[PathRow], seconds: int) -> list[Track]:
    """Each path's way through the whole film, feet from the left end and the near boards."""
    ways = {row[0]: np.full((2, seconds * RATE), np.nan) for row in rows}
    for n, minute in enumerate(places):
        for one in minute:
            way = ways.get(one["id"])
            if way is None:
                continue
            start = n * MINUTE + one["from"]
            real = np.array([how != "-" for how in one["how"]])
            at = np.cumsum([one["x"], one["y"]], axis=1) / 10
            way[:, start : start + len(real)] = np.where(real, at, np.nan)
    out: list[Track] = []
    for row in rows:
        there = np.flatnonzero(np.isfinite(ways[row[0]][0]))
        if len(there):
            a, b = there[0], there[-1] + 1
            side = {"a": 0, "b": 1}.get(row[3] or "", -1)
            out.append(Track(row[0], int(a), *ways[row[0]][:, a:b], side))
    return out


def _looks_of(
    finder: Checked, rink: Rink, moments: int, blind: Sequence[tuple[float, float]]
) -> list[Places | None]:
    """What one finder saw at each moment, in feet; None where it did not look."""
    at = np.arange(moments) / RATE
    looked = np.zeros(moments, bool)
    for a, b in finder.looked:
        looked |= (at >= a) & (at <= b)
    for a, b in blind:
        looked &= (at < a) | (at >= b)
    when, u, v, score = finder.found.T
    x, y = rink.place(u, v)
    bounds = np.searchsorted(np.floor(when * RATE), np.arange(moments + 1))
    return [
        Places(x[a:b], y[a:b], score[a:b]) if look else None
        for look, a, b in zip(looked, bounds, bounds[1:], strict=False)
    ]


def _puck(
    finders: dict[str, Checked],
    places: list[list[PathMinute]],
    rows: list[PathRow],
    rink: Rink,
    seconds: int,
    blind: Sequence[tuple[float, float]],
) -> list[PuckMinute]:
    """The finders' path, then one place for the puck at every moment of play."""
    length, width = rink.sheet.length, rink.sheet.width
    tracks = _tracks(places, rows, seconds)
    moments = seconds * RATE
    here: list[list[tuple[float, ...]]] = [[] for _ in range(moments)]
    for track in tracks:
        x, y = track.x - length / 2, track.y - width / 2
        vx, vy = (
            np.nan_to_num(np.gradient(v) * RATE) if len(v) > 1 else np.zeros(len(v)) for v in (x, y)
        )
        for k in np.flatnonzero(np.isfinite(x)):
            here[track.start + k].append((track.id, x[k], y[k], vx[k], vy[k]))
    people = []
    for one in here:
        ids, x, y, vx, vy = np.array(one, float).reshape(-1, 5).T
        people.append(People(ids.astype(np.int64), x, y, vx, vy))
    own, two = (
        _looks_of(finders[name], rink, moments, blind) if name in finders else None
        for name in ("own", "two")
    )
    way, bends = find(own or [None] * moments, people, length, width, second=two)
    every = everywhere(worth_showing(way), tracks, _rink(rink))
    return minutes(every, bends, length, width)


def build(
    index: Record,
    folder: Path,
    rink: Rink,
    of: dict[str, str],
    hints: Hints,
    reads: Reads,
    closed: Collection[int] = (),
    blind: Sequence[tuple[float, float]] = (),
    check: Callable[[float], None] = lambda left: None,
    worn: Worn | None = None,
    sightings: Sightings | None = None,
) -> tuple[Head, list[NumberRow]]:
    """Writes folder/record; the head comes last, so no head means no record.

    of["read"] is the film second up to which numbers were read, where reading
    ended early. Only the shifts carry it.

    reads are every number reading, for the shifts, and are never written. closed
    are the paths of forgotten players: no number may reach them. blind are the
    spans of film with no places. worn is the skaters' trunk cloth, from which each
    side's color for drawing is taken. sightings are what the puck finders saw; without
    any there is no puck.

    check raises when less than so many seconds are left. That ends the record until the
    shifts have begun: without them no number has a row, and the digits of the replay's
    maps must stay. After the shifts only the clock, the puck and the tally are left out,
    if there is no time to begin them, and the log names them.
    """
    of = dict(of)
    read = {"read": of.pop("read")} if "read" in of else {}
    seconds = ceil(index["seconds"])
    looks = [
        (at, None if any(a <= at < b for a, b in blind) else spots)
        for at, spots in read_maps(index, folder)
    ]
    check(0)
    moments = solve(looks, rink, seconds, blind)
    if moments.dropped:
        print(f"record_paths_over_limit {moments.dropped}", file=sys.stderr)
    places = place_rows(moments, rink)
    rows, sides = paths(looks, places, hints, rink.sheet.length, rink.sheet.width)
    out = folder / "record"
    parts: dict[str, Made] = {}
    late: list[str] = []  # Left out for want of time.

    def begins(name: str) -> bool:
        """Whether there is time for this part, which the record can do without."""
        try:
            check(0)
        except TimeoutError:
            late.append(name)
        return name not in late

    packed: dict[str, list[bytes]] = {}

    def add(name: str, files: list[Any], from_: dict[str, str], **more: str) -> None:
        parts[name] = made(of | more, from_, len(files))
        packed[name] = [pack(rows) for rows in files]

    add("places", places, {})
    after = {"places": parts["places"]["make"]}
    add("movement", move_rows(moments), after)
    length, width = rink.sheet.length, rink.sheet.width
    check(seconds * _SHIFTS)  # Once begun they cannot be stopped.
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
    if begins("clock"):
        try:
            record = open_record(head, {"places": written["places"]})
            add("clock", [clock(record, head, rows)], after | {"paths": parts["paths"]["make"]})
            unpack("clock", packed["clock"][0], head)
        except Exception:  # noqa: BLE001 - the record stands without it, and so does the review
            parts.pop("clock", None)
            packed.pop("clock", None)
            print("record_no_clock", file=sys.stderr)
    finders = checked(sightings, index["seconds"], rink.picture)
    if finders is None and sightings is not None:
        print("record_no_puck", file=sys.stderr)
    if finders is not None and begins("puck"):
        try:
            listed = [[name, *(table.tolist() for table in one)] for name, one in finders.items()]
            seen = hashlib.sha256(json.dumps(listed).encode()).hexdigest()[:12]
            puck = _puck(finders, places, rows, rink, seconds, blind)
            add("puck", puck, after | {"paths": parts["paths"]["make"]}, seen=seen)
            files = {n: unpack("puck", data, head) for n, data in enumerate(packed["puck"])}
            check_parts({"paths": written["paths"], "puck": files}, head)
        except Exception:  # noqa: BLE001 - the record stands without it, and so does the review
            parts.pop("puck", None)
            packed.pop("puck", None)
            print("record_no_puck", file=sys.stderr)
        else:
            try:
                times = unpack("clock", packed["clock"][0], head) if "clock" in packed else None
                figure = puck_figure(head, written | {"puck": files}, times)
                if figure:
                    head["puck"] = figure
            except Exception:  # noqa: BLE001 - the part stands without the head's figure of it
                print("record_no_puck_figure", file=sys.stderr)
    if begins("tally"):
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
    if late:
        print("record_out_of_time", *late, file=sys.stderr)
    for name, blobs in packed.items():
        for n, data in enumerate(blobs):
            file = out / record_file(name, parts[name]["make"], n, len(blobs))
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
    (out / "head.json").write_text(json.dumps(head, separators=(",", ":"), allow_nan=False))
    return head, numbers
