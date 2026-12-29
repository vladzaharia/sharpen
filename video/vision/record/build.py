"""A replay's maps and a rink's map become the record beside them."""

from __future__ import annotations

import hashlib
import json
import sys
from collections.abc import Callable, Collection, Sequence
from math import ceil, inf
from pathlib import Path
from time import monotonic
from typing import Any

import numpy as np
from processor import weights

from .. import chip
from ..board import Boards
from ..board import rows as board_rows
from ..media import Record
from ..rinkmap import Rink
from ..sweater import Worn, side_colors
from .answers import answers
from .carry import NumberRow
from .clock import clock, only_warmup, surely_left
from .everywhere import Track, everywhere
from .form import (
    MINUTE,
    RATE,
    Clock,
    Head,
    Made,
    PathMinute,
    PathRow,
    Period,
    PuckMinute,
    RinkForm,
    Shift,
    check_part,
    check_parts,
    made,
    pack,
    read_maps,
    read_stats,
    record_file,
    unpack,
    versions_now,
)
from .goalies import keep
from .judge import open_record
from .make import LOOK, place_rows, solve
from .movement import move_rows
from .paths import paths, ways
from .press import press
from .press import read as read_press
from .puck import People, Places, both_had, find, minutes, only_in_play, worth_showing
from .search import JudgeError
from .sheet import TeamSheet, dressed, off_sheet
from .shifts import shifts
from .sides import settle
from .sightings import Checked, Sightings, checked
from .steady import puck_figure
from .tally import tally
from .teams import Told, by_names, lopsided, told_paths, with_names

Hints = dict[int, list[int]]  # Path to the counts of the four hints.
# Path to (film seconds, number read, how sure the reader is, 0 to 1).
Reads = dict[int, list[tuple[float, int, float]]]
# Seconds kept for the shifts, for each second of film: a drawn game of 75 minutes takes
# 84 s on a quiet, fast processor, and the film's may be half as fast.
_SHIFTS = 0.04
# The same for the attacks and pressure.
_PRESS = 0.01
# The same for the scoreboard: 75 minutes took 16 processor seconds.
_BOARD = 0.01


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
    # The search weighs the whole list, the places under the finder's bar too.
    table = np.concatenate([finder.found, finder.under])
    when, u, v, score = table[np.argsort(table[:, 0], kind="stable")].T
    x, y = rink.place(u, v)
    bounds = np.searchsorted(np.floor(when * RATE), np.arange(moments + 1))
    return [
        Places(x[a:b], y[a:b], score[a:b]) if look else None
        for look, a, b in zip(looked, bounds, bounds[1:], strict=False)
    ]


# Seconds the puck may take; then the record has none. It ends this long before the
# record's own end, which the files still need.
PUCK_SECONDS = 240
_AFTER_PUCK = 30
# Seconds for each second of film, twice as slow as measured: 75 minutes took 27 processor
# seconds on the mini, so 54 are asked for here.
_PUCK = 2 * 27 / (75 * 60)


def _puck(
    finders: dict[str, Checked],
    places: list[list[PathMinute]],
    rows: list[PathRow],
    rink: Rink,
    seconds: int,
    blind: Sequence[tuple[float, float]],
    judge: bytes,
    until: float,
    clock: Clock | None = None,
    warmup: bool = False,
) -> list[PuckMinute]:
    """The finders' path, then one place for the puck at every moment of play. until: the
    record's own end, which the puck never reaches. clock: when play runs, if known. warmup:
    the film is known to be only a warm-up."""
    end = min(monotonic() + PUCK_SECONDS, until - _AFTER_PUCK)

    def in_time() -> None:
        if monotonic() > end:
            raise TimeoutError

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
    own, two = (_looks_of(finders[name], rink, moments, blind) for name in ("own", "two"))
    if not both_had(own, two):  # Also where all of a list lay off the ice or unseen.
        raise ValueError("puck_one_finder")
    way, bends = find(own, two, people, judge, length, width, in_time)
    every = everywhere(worth_showing(way), tracks, _rink(rink), in_time)
    return minutes(only_in_play(every, clock, warmup), bends, length, width)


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
    until: float = inf,
    make: str | None = None,
    sheets: Sequence[TeamSheet] = (),
    league: bool = False,
    boards: Boards | None = None,
) -> tuple[Head, list[NumberRow]]:
    """Writes folder/record; the head comes last, so no head means no record.

    of["read"] is the film second up to which numbers were read, where reading
    ended early. Only the shifts carry it.

    reads are every number reading, for the shifts, and are never written. closed
    are the paths of forgotten players: no number may reach them. blind are the
    spans of film with no places. worn is the skaters' trunk cloth, from which each
    side's color for drawing is taken. sightings are what the puck finders saw; without
    any there is no puck. until is when check will raise: the puck ends before it, so
    that a slow one costs only itself. sheets are the numbers both teams dressed, in no
    order: the film tells which is which. boards hold the pictures of the scoreboard.

    check raises when less than so many seconds are left. That ends the record until the
    shifts have begun: without them no number has a row, and the digits of the replay's
    maps must stay. After the shifts only the clock, the tally and the puck are left out,
    if there is no time to begin them, and the log names them. The puck comes last, and
    begins only with the time it takes a film of this length.

    make names every part's files, where a film is read again beside its first record.

    league says that two teams play in uniforms: only then are they told apart by their
    cloth. Elsewhere people wear what they like, and only the names of colors tell sides.
    """
    of = dict(of)
    read = {"read": of.pop("read")} if "read" in of else {}
    seconds = ceil(index["seconds"])
    looks = [
        (at, None if any(a <= at < b for a, b in blind) else spots)
        for at, spots in read_maps(index, folder)
    ]
    check(seconds * _SHIFTS)  # Without time for the shifts, none of it is worth beginning.
    moments = solve(looks, rink, seconds, blind)
    if moments.dropped:
        print(f"record_paths_over_limit {moments.dropped}", file=sys.stderr)
    places = place_rows(moments, rink)
    length, width = rink.sheet.length, rink.sheet.width
    found, cloth, first = ways(places, hints, length, width), worn or {}, looks
    if league:
        own = {ident: some for ident, some in reads.items() if ident not in closed}
        told = told_paths(first, found, cloth, own)
    else:
        cloth = with_names(cloth)
        told = Told(first, cloth, *paths(first, found), False, ())
    looks, dyed, rows, sides, by_cloth, why = told
    out = folder / "record"
    parts: dict[str, Made] = {}
    late: list[str] = []  # Left out for want of time.

    def begins(name: str, takes: float = 0) -> bool:
        """Whether there is time for this part, which the record can do without."""
        try:
            check(takes)
        except TimeoutError:
            late.append(name)
        return name not in late

    packed: dict[str, list[bytes]] = {}

    def add(name: str, files: list[Any], from_: dict[str, str], **more: str) -> None:
        parts[name] = made(of | more, from_, len(files), make)
        packed[name] = [pack(rows) for rows in files]

    add("places", places, {})
    after = {"places": parts["places"]["make"]}
    add("movement", move_rows(moments), after)
    check(seconds * _SHIFTS)  # Once begun they cannot be stopped.

    def sided() -> tuple[list[Shift], list[PathRow], list[NumberRow]]:
        whole, numbers = shifts(looks, places, rows, reads, length, width, closed)
        said = settle(whole, rows, sides, looks, places, numbers, hints, dyed, length, width)
        return *said, numbers

    whole, rows, numbers = sided()
    if by_cloth and lopsided(whole):
        print("record_sides_uneven", file=sys.stderr)
        looks, dyed, rows, sides, _, why = by_names(first, found, cloth, ("uneven",))
        check(seconds * _SHIFTS)
        whole, rows, numbers = sided()
    if why:
        print("record_no_sides", *why, file=sys.stderr)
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
        "versions": versions_now(),
    }
    spots = {n: unpack("places", data, head) for n, data in enumerate(packed["places"])}
    # The clock comes first, from the skaters alone: a goalie's side follows from it.
    times: Clock | None = None
    ends: list[Period] = []
    warmup = False
    if begins("clock"):
        try:
            # A head names its paths, and these are still to be judged by the ends.
            parts["paths"] = made(of, after, 1)
            record = open_record(head, {"places": spots})
            told_clock = clock(record, head, rows, league)
            check_part("clock", told_clock, head)
            ends = surely_left(record, head, rows, told_clock["periods"])
            times = told_clock
            warmup = only_warmup(record, head, rows)
        except Exception:  # noqa: BLE001 - the record stands without it, and so does the review
            print("record_no_clock", file=sys.stderr)
    sheet = dressed(numbers, sides, sheets)
    if sheets:
        said = "open" if sheet is None else "known"
        print(f"record_sheet {said}", *off_sheet(numbers, sides, sheets), file=sys.stderr)
    # Other readings, or somebody forgotten, make other shifts, which judge the paths,
    # and so does other trunk cloth.
    asked: list[Any] = [sorted(reads.items()), sorted(closed), sorted(cloth.items())]
    kept = keep(whole, rows, numbers, places, ends, sides, length, width, sheet, closed)
    if kept != (whole, rows, numbers):
        # Only where a goalie was put together: a film without one keeps its names.
        whole, rows, numbers = kept
        asked.append([[*map(sorted, some.values())] for some in sheet or ()])
    told = hashlib.sha256(json.dumps(asked).encode()).hexdigest()[:12]
    add("paths", [rows], after, told=told)
    add("shifts", [whole], after | {"paths": parts["paths"]["make"]}, told=told, **read)
    kits = side_colors(head["sides"], rows, looks, dyed)
    if kits:
        head["kits"] = kits
    # Nothing is written that a reader would refuse.
    written = {
        k: spots if k == "places" else {n: unpack(k, data, head) for n, data in enumerate(v)}
        for k, v in packed.items()
    }
    check_parts(written, head)
    if times:
        add("clock", [times], after | {"paths": parts["paths"]["make"]})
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
    if boards is not None and begins("scoreboard", seconds * _BOARD):
        try:
            reading, board = boards.read(index["seconds"])
            add("scoreboard", [board_rows(reading)], {}, **({"board": board.sha} if board else {}))
            unpack("scoreboard", packed["scoreboard"][0], head)
        except Exception:  # noqa: BLE001 - the record stands without it, and so does the review
            parts.pop("scoreboard", None)
            packed.pop("scoreboard", None)
            print("record_no_scoreboard", file=sys.stderr)
    finders = checked(sightings, index["seconds"], rink.picture)
    judge = sightings.judge if sightings is not None else None
    # Both lists and the judge, or no puck: one list alone was never tried.
    if finders is None or len(finders) < 2 or judge is None:
        if sightings is not None:
            print("record_no_puck", file=sys.stderr)
    elif begins("puck", seconds * _PUCK + _AFTER_PUCK):
        try:
            listed = hashlib.sha256(judge)
            for name, one in finders.items():
                listed.update(name.encode())
                for table in one:
                    listed.update(f"{len(table)}:".encode() + table.tobytes())
            seen = listed.hexdigest()[:12]
            times = unpack("clock", packed["clock"][0], head) if "clock" in packed else None
            puck = _puck(
                finders, places, rows, rink, seconds, blind, judge, until, times, warmup
            )
            made_from = {k: parts[k]["make"] for k in ("paths", "clock") if k in parts}
            add("puck", puck, after | made_from, seen=seen)
            files = {n: unpack("puck", data, head) for n, data in enumerate(packed["puck"])}
            check_parts({"paths": written["paths"], "puck": files}, head)
        except Exception as error:  # noqa: BLE001 - the record stands without it, and so does the review
            if isinstance(error, JudgeError):
                weights.failed("puck-judge")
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
            if times and begins("plays", seconds * _PRESS):
                try:
                    record = open_record(head, {"places": written["places"]})
                    ice = read_press(record, head, rows, times, list(files.values()))
                    made_from = {k: parts[k]["make"] for k in ("paths", "clock", "puck")}
                    add("plays", [press(ice)], after | made_from)
                    unpack("plays", packed["plays"][0], head)
                except Exception:  # noqa: BLE001 - the record stands without it
                    parts.pop("plays", None)
                    packed.pop("plays", None)
                    print("record_no_plays", file=sys.stderr)
    # What the tracking says of single moments. Without the clock or the puck: nothing.
    # They take a few seconds, so they need no turn of their own at check.
    if "clock" in packed and "puck" in packed:
        try:
            if monotonic() > until - _AFTER_PUCK:
                raise TimeoutError
            of_moments = {
                "places": written["places"],
                "paths": written["paths"],
                "clock": {0: unpack("clock", packed["clock"][0], head)},
                "puck": {n: unpack("puck", data, head) for n, data in enumerate(packed["puck"])},
            }
            said = answers(head, of_moments, whole)
            made_from = {k: parts[k]["make"] for k in ("paths", "shifts", "clock", "puck")}
            add("answers", [said], after | made_from, told=told)
            unpack("answers", packed["answers"][0], head)
        except TimeoutError:
            late.append("answers")
        except Exception:  # noqa: BLE001 - the record stands without it, and so does the review
            parts.pop("answers", None)
            packed.pop("answers", None)
            print("record_no_answers", file=sys.stderr)
    if late:
        print("record_out_of_time", *late, file=sys.stderr)
    head["nets"] = weights.nets("puck" in parts)
    if forms := chip.ran(head["nets"]):
        head["forms"] = forms
    for name, blobs in packed.items():
        for n, data in enumerate(blobs):
            file = out / record_file(name, parts[name]["make"], n, len(blobs))
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
    (out / "head.json").write_text(json.dumps(head, separators=(",", ":"), allow_nan=False))
    return head, numbers
