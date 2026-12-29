"""Writes the made-up record both languages are tested on.

Drawn skaters on a drawn sheet: no film, no real place. Run it after a change of
the form, with `video` on the path, and commit what it writes:
python video/tests/record_made_up.py
"""

from __future__ import annotations

import base64
import copy
import gzip
import json
import math
from collections.abc import Callable
from itertools import pairwise
from pathlib import Path
from typing import Any

from vision.record.carry import NumberRow, carry
from vision.record.form import MINUTE, PARTS, made, pack
from vision.record.judge import open_record

FOLDER = Path(__file__).parents[2] / "test" / "fixtures" / "record"
SECONDS = 70
FILES = 2
SEEN_OFF = 1.5

type Way = Callable[[float], tuple[float, float]]


def loop(x: float, y: float, wide: float, high: float, turn: float, start: float = 0) -> Way:
    def at(t: float) -> tuple[float, float]:
        a = start + 2 * math.pi * t / turn
        return x + wide * math.cos(a), y + high * math.sin(a)

    return at


# id, kind, how sure, side, how sure, the way, first and last moment, the gaps.
SKATERS: list[tuple[int, str, int, str | None, int, Way, int, int, list[tuple[int, int]]]] = [
    # Gaps of 0.4, 0.8 and 1.0 seconds, a filled-in stretch of 3, one of 4 that
    # means nothing, and over a minute's end.
    (
        *(1, "skater", 97, "a", 95, loop(100, 42, 60, 25, 24), 50, 690),
        [(100, 104), (200, 208), (300, 310), (400, 430), (450, 490)],
    ),
    (2, "skater", 96, "a", 92, loop(60, 40, 25, 20, 18, 1), 0, 350, []),
    (3, "skater", 94, "b", 90, loop(110, 45, 50, 22, 26, 2), 0, 500, []),
    (4, "skater", 93, "b", 88, loop(120, 50, 40, 25, 21, 4), 100, 480, []),
    (5, "goalie", 99, "a", 97, loop(14, 42.5, 2, 3, 9), 0, 698, []),
    (6, "goalie", 99, "b", 98, loop(186, 42.5, 2, 3, 11), 0, 698, []),
    (7, "official", 98, None, 0, loop(100, 12, 40, 5, 30), 0, 698, [(580, 620)]),
    # One path ends in open ice, and the next is likely the same skater.
    (8, "skater", 91, "a", 86, loop(100, 45, 45, 25, 28, 3), 0, 250, []),
    (9, "skater", 90, "a", 84, loop(100, 45, 45, 25, 28, 3), 270, 460, []),
    (10, "unknown", 40, None, 30, loop(150, 8, 6, 3, 8), 120, 160, []),
    # Ends just before the minute does.
    (11, "skater", 92, "b", 89, loop(80, 60, 30, 15, 19, 5), 500, 598, []),
]


# id, side, kind, first and last moment, the stretches of paths, how sure.
SHIFTS: list[tuple[int, str | None, str, int, int, list[list[int]], list[list[int]]]] = [
    # One path that goes on with somebody else at CHANGE: 9 before, 17 after.
    (1, "a", "skater", 50, 690, [[1, 50, 450], [1, 490, 690]], [[93, 300], [55, 341]]),
    (2, "a", "skater", 0, 350, [[2, 0, 350]], [[70, 20], [97, 281], [89, 30], [90, 20]]),
    # Read too seldom to be carried.
    (3, "b", "skater", 0, 500, [[3, 0, 500]], [[40, 501]]),
    # Somebody who was forgotten.
    (4, "b", "skater", 100, 480, [[4, 100, 480]], [[96, 381]]),
    (5, "a", "goalie", 0, 698, [[5, 0, 698]], [[95, 699]]),
    (6, "b", "goalie", 0, 698, [[6, 0, 698]], [[95, 699]]),
    (7, None, "official", 0, 698, [[7, 0, 698]], [[90, 699]]),
    # Read only on the second path, and carried back to the first.
    (8, "a", "skater", 0, 460, [[8, 0, 250], [9, 270, 460]], [[88, 251], [60, 19], [96, 191]]),
    (9, "b", "skater", 500, 598, [[11, 500, 598]], [[94, 99]]),
]
CHANGE = 330
NUMBERS = [
    NumberRow(0, None, None, 0, 0, 0, 0),
    NumberRow(1, 9, 1, 31, 94, 60, 200),
    NumberRow(1, 17, 1, 28, 94, 500, 680),
    NumberRow(2, 10, 1, 40, 94, 20, 300),
    NumberRow(3, 4, 6, 3, 72, 90, 96),
    NumberRow(4, None, None, 0, 0, 0, 0),
    NumberRow(5, 30, 1, 20, 94, 10, 400),
    NumberRow(9, 22, 1, 12, 92, 300, 330),
    # On no shift, and 10 stands on shift 2 at that time.
    NumberRow(10, 10, 1, 5, 86, 125, 150),
    NumberRow(8, 22, 1, 2, 55, 40, 44),
    # The other side has a 10 of its own.
    NumberRow(11, 10, 6, 9, 92, 520, 560),
]
# What NUMBERS does not ask: 9 in two colors on one shift is two people, and two sure
# looks at 10 on shift 8 keep it from the forty unsure ones on shift 2.
DISPUTED = [
    NumberRow(0, None, None, 0, 0, 0, 0),
    NumberRow(1, 9, 1, 31, 94, 60, 200),
    NumberRow(1, 9, 6, 28, 94, 500, 680),
    NumberRow(2, 10, 1, 40, 60, 20, 300),
    NumberRow(9, 10, 1, 2, 92, 300, 330),
]


def map_spots(tracks: list[list[int]]) -> list[list[int | None]]:
    """A tracker's rows as the director writes them on a map."""
    from processor.director import _Frame, _Mark

    marks = [_Mark(row[0], 0) for row in tracks]
    return _Frame(0, 0.0, tracks, False, marks).spots()


def followed(way: Way, first: int, last: int, gaps: list[tuple[int, int]]) -> list[tuple]:
    """x, y, how, off, speed, speedOff, accel, accelOff of every moment.

    No x and y where a gap means nothing.
    """
    seen = [m for m in range(first, last + 1, 2) if not any(a < m < b for a, b in gaps)]
    rows: list[tuple] = []
    for a, b in pairwise([*seen, seen[-1]]):
        for m in range(a, max(b, a + 1)):
            if m > a and b - a > 30:
                rows.append((None, None, "-", 0, None, None, None, None))
                continue
            part = (m - a) / (b - a) if b > a else 0
            (x0, y0), (x1, y1) = way(a / 10), way(b / 10)
            x, y = x0 + part * (x1 - x0), y0 + part * (y1 - y0)
            if m == a or b - a <= 2:
                how, off = "s", SEEN_OFF
            elif b - a <= 8:
                how, off = "w", SEEN_OFF + 1.5 * ((b - a) / 10) ** 2
            else:
                how, off = "f", SEEN_OFF + 1.5 + 6 * min(m - a, b - m) / 10
            fast = math.dist(way(m / 10 - 0.05), way(m / 10 + 0.05)) * 10
            before = math.dist(way(m / 10 - 0.55), way(m / 10 - 0.45)) * 10
            after = math.dist(way(m / 10 + 0.45), way(m / 10 + 0.55)) * 10
            known = how != "f"
            # At a path's ends there is not enough to tell speeding up.
            inside = known and first + 5 <= m <= last - 5
            rows.append(
                (
                    *(round(x * 10), round(y * 10), how, round(off * 10)),
                    *((round(fast * 10), 12) if known else (None, None)),
                    *((round((after - before) * 10), 30) if inside else (None, None)),
                )
            )
    return rows


def steps(values: list[int | None]) -> list[int]:
    out, at = [], 0
    for value in values:
        out.append(0 if value is None else value - at)
        at = at if value is None else value
    return out


def the_puck() -> dict[int, Any]:
    """Carried by 3 until 20.0, passed along the boards to 1, lost, seen again at the end."""
    runs = [
        # First moment, how, the way. Each run stays inside one minute.
        (100, "s" * 60 + "w" * 20 + "s" * 20, loop(113, 45, 50, 22, 26, 2)),
        (200, "s" * 8 + "w" * 4 + "s" * 18, lambda t: (60 + 4 * (t - 20), 45 + 13 * (t - 20))),
        (400, "w" * 30, loop(103, 42, 60, 25, 24)),
        (610, "s" * 40, loop(103, 42, 60, 25, 24)),
    ]
    out: dict[int, Any] = {n: {"runs": [], "who": [], "bends": []} for n in range(FILES)}
    for first, how, way in runs:
        n, size = first // MINUTE, len(how)
        at = [way((first + k) / 10) for k in range(size)]
        out[n]["runs"].append(
            {
                "from": first - n * MINUTE,
                "x": steps([round(10 * x) for x, _ in at]),
                "y": steps([round(10 * y) for _, y in at]),
                "how": how,
                "sure": [90 if c == "s" else 80 if first < 400 else 40 for c in how],
                "speed": [136 if c == "s" else None for c in how],
                "free": [90 if first == 200 else 10] * size,
            }
        )
    out[0]["who"] = [[100, 199, 3, 85], [400, 429, 1, 62], [400, 429, 3, 22]]
    out[0]["bends"] = [[200, 600, 450, "touch", 3], [215, 660, 645, "board", None]]
    out[1]["who"] = [[10, 49, 1, 88]]
    return out


def made_up() -> tuple[dict[str, Any], dict[str, dict[int, Any]]]:
    """The head, and every part by minute."""
    places: dict[int, Any] = {n: [] for n in range(FILES)}
    movement: dict[int, Any] = {n: [] for n in range(FILES)}
    paths = []
    for id, kind, kind_sure, side, side_sure, way, first, last, gaps in SKATERS:
        rows = followed(way, first, last, gaps)
        paths.append([id, kind, kind_sure, side, side_sure, first, last])
        for n in range(FILES):
            start = max(first, n * MINUTE)
            here = rows[start - first : max((n + 1) * MINUTE - first, 0)]
            if not here:
                continue
            x, y, how, off, speed, speed_off, accel, accel_off = map(list, zip(*here, strict=True))
            key = {"id": id, "from": start - n * MINUTE}
            places[n].append({**key, "x": steps(x), "y": steps(y), "how": "".join(how), "off": off})
            movement[n].append(
                {
                    **key,
                    "speed": speed,
                    "speedOff": speed_off,
                    "accel": accel,
                    "accelOff": accel_off,
                }
            )
    clock = {
        "periods": [{"from": 0, "to": 700, "left": "a"}],
        "stops": [{"from": 500, "to": 560, "dot": 4, "why": "offside", "sure": 80}],
    }
    plays = [
        {
            "kind": "entry",
            "from": 300,
            "to": 340,
            "side": "b",
            "about": None,
            "who": {"lead": 3, "defender": 2},
            "values": {"attackers": 2, "defenders": 2, "gap_ft": 140, "zone_s": 40},
            "seen": 92,
        },
        {
            "kind": "backcheck",
            "from": 340,
            "to": 395,
            "side": "a",
            "about": 1,
            "who": {"late": 4, "back": 1},
            "values": {"behind_ft": 85, "net_side": 1, "took_s": 32},
            "seen": 88,
        },
    ]
    shifts = []
    for id, side, kind, on, off, parts, sure in SHIFTS:
        fill = []
        for (a, _, last), (b, first, _) in pairwise(parts):
            (x0, y0), (x1, y1) = (
                next(s[5] for s in SKATERS if s[0] == path)(m / 10)
                for path, m in ((a, last), (b, first))
            )
            part = [(m - last) / (first - last) for m in range(last + 1, first)]
            x, y = ([round(10 * (p + f * (q - p))) for f in part] for p, q in ((x0, x1), (y0, y1)))
            fill.append({"from": last + 1, "x": steps(x), "y": steps(y)})
        shifts.append(
            {
                "id": id,
                "side": side,
                "kind": kind,
                "on": on,
                "off": off,
                "parts": parts,
                "sure": sure,
                "fill": fill,
            }
        )
    of = {"code": "made-up-1"}
    sets = {"places": made(of, {}, FILES)}

    def after(name: str, *names: str) -> None:
        files = FILES if PARTS[name].minutes else 1
        sets[name] = made(of, {k: sets[k]["make"] for k in names}, files)

    after("movement", "places")
    after("paths", "places")
    after("shifts", "places", "paths")
    after("clock", "places", "paths")
    after("plays", "places", "movement", "paths", "clock")
    after("tally", "places", "movement", "paths", "shifts", "clock")
    after("puck", "places", "paths")
    after("answers", "places", "paths", "shifts", "clock", "puck")
    head = {
        "v": 1,
        "seconds": SECONDS,
        "rate": 10,
        "looks": 5,
        "rink": {
            "id": "made-up",
            "version": 1,
            "length": 200,
            "width": 85,
            "goals": [[11, 42.5], [189, 42.5]],
            "blue": [75, 125],
            "dots": [
                *([31, 20.5], [31, 64.5], [80, 20.5], [80, 64.5], [100, 42.5]),
                *([120, 20.5], [120, 64.5], [169, 20.5], [169, 64.5]),
            ],
            "off": {"middle": 0.5, "ends": 1.5},
        },
        "cam": {"at": [100, -20, 25], "yaw": 0, "pitch": -0.45, "roll": 0, "off": 1},
        "sides": {"a": 1, "b": 6},
        "parts": sets,
        "versions": dict(NOW),
    }
    # Of both sides, as the job sends it: what is not ours goes when it is stored.
    tally = {
        "list": 1,
        "keys": ["spread", "gap", "shift", "shifts", "ice"],
        "rows": [
            [0, 1, 1, 39, 700],
            [-1, 1, 1, 12, 700],
            *([s[0], 1, 3, 1, 1] for s in SHIFTS),
            *([s[0], 1, 4, s[4] - s[3] + 1, 1] for s in SHIFTS),
        ],
        "bins": [
            [0, 1, 0, [0, 0, 1, 4, 9, 12, 8, 3, 1, *[0] * 7]],
            [-1, 1, 0, [0, 0, 0, 2, 7, 14, 9, 5, 1, *[0] * 7]],
            *([s[0], 1, 2, [int(n == (s[4] - s[3]) // 100) for n in range(16)]] for s in SHIFTS),
        ],
    }
    rest = {"paths": {0: paths}, "shifts": {0: shifts}, "clock": {0: clock}, "plays": {0: plays}}
    rest["tally"] = {0: tally}
    rest["puck"] = the_puck()
    one = {"kind": "onTime", "at": 100, "path": 1, "shift": 1}
    rest["answers"] = {
        0: [
            one | {"says": 1, "sure": 80, "weak": False, "facts": {"feet": 8}},
            one
            | {"kind": "pass", "shift": None}
            | {"says": None, "sure": 0, "weak": True, "facts": {"took": 12}},
        ]
    }
    return head, {"places": places, "movement": movement, **rest}


# ---- The answers ---------------------------------------------------------------

TIMES = [
    *(0, 0.04, 0.05, 0.1, 5, 9.96, 10, 10.1, 10.2, 10.4, 12, 14, 16, 16.1, 17, 17.04, 17.05),
    *(20.1, 20.4, 20.8, 25, 25.5, 26, 26.1, 27, 30, 30.1, 30.5, 30.9, 31, 33, 40.1, 41.5, 43),
    *(45, 45.1, 47, 48.9, 49, 58, 58.1, 61.9, 62),
    *(50, 59.8, 59.9, 59.94, 59.95, 60, 60.5, 60.8, 60.9, 69, 69.4, 69.8, 70, 71, 119.96, 120),
    *(-0.01, 5000),
]


def answers(head: dict[str, Any], parts: dict[str, dict[int, Any]]) -> list[dict[str, Any]]:
    """Every question, for everybody, and for one id nobody has."""
    record = open_record(head, parts)  # type: ignore[arg-type]
    rows = []
    for at in TIMES:
        near = record.present(at)
        rows.append({"at": at, "ids": near.ids, "seen": near.seen, "of": {}})
        for id in [*(s[0] for s in SKATERS), 99]:
            of = [
                record.judge(id, at, "him"),
                record.judge(id, at, "other"),
                record.movement(id, at),
                record.show(id, at),
            ]
            if any(of):
                rows[-1]["of"][str(id)] = of
    return rows


def carried(
    head: dict[str, Any], parts: dict[str, dict[int, Any]], numbers: list[NumberRow]
) -> list[dict[str, Any]]:
    """Every question about whole shifts, and for one shift and one path nobody has."""
    said = carry(open_record(head, parts), parts["shifts"][0], numbers)  # type: ignore[arg-type]
    rows = []
    for at in [*TIMES, 4.2, 5.9, 6, 32.9, 33, 33.1, 45.5, 48.5]:
        here = [s[0] for s in SHIFTS if said.of(s[0], at).shift]
        rows.append(
            {
                "at": at,
                "present": said.present(at),
                "of": {id: said.of(id, at) for id in here},
                "by": {s[0]: said.at(s[0], at) for s in SKATERS if any(said.at(s[0], at))},
                "path": {id: said.path(id, at) for id in here},
                "show": {id: said.show(id, at) for id in here},
                "himself": {id: said.himself(id, at) for id in here},
            }
        )
    return rows


# ---- Good and bad files --------------------------------------------------------


def changed(value: Any, where: tuple, new: Any) -> Any:
    """A copy with one place in it changed. ... takes it out."""
    value = copy.deepcopy(value)
    at = value
    for k in where[:-1]:
        at = at[k]
    if new is ...:
        del at[where[-1]]
    else:
        at[where[-1]] = new
    return value


def raw(text: str | bytes) -> bytes:
    return gzip.compress(text.encode() if isinstance(text, str) else text, 9, mtime=0)


def path(id: int = 1, start: int = 0, size: int = 1) -> dict[str, Any]:
    zeros = [0] * (size - 1)
    return {
        "id": id,
        "from": start,
        "x": [500, *zeros],
        "y": [400, *zeros],
        "how": "s" * size,
        "off": [15] * size,
    }


def moves(size: int = 1) -> dict[str, Any]:
    known = {"speed": [100] * size, "speedOff": [12] * size}
    return {"id": 1, "from": 0, **known, "accel": [-50] * size, "accelOff": [30] * size}


def puck_run(start: int = 0, size: int = 2) -> dict[str, Any]:
    zeros = [0] * (size - 1)
    return {
        "from": start,
        "x": [500, *zeros],
        "y": [400, *zeros],
        "how": "s" * size,
        "sure": [90] * size,
        "speed": [None] * size,
        "free": [40] * size,
    }


NOW = {"places": 1, "puck": 1, "answers": 1, "skeletons": 1}


def head_cases(head: dict[str, Any]) -> list[tuple[str, bool, str]]:
    one = head["parts"]["places"]
    rows: list[tuple[str, bool, tuple, Any]] = [
        ("a later part", True, ("parts", "facing"), {**one, "files": 7}),
        ("a later part out of form", False, ("parts", "facing"), {"make": 1}),
        ("a part's name with a path in it", False, ("parts", "../x"), one),
        ("a part's name of 16", True, ("parts", "a" * 16), one),
        ("a part's name of 17", False, ("parts", "a" * 17), one),
        ("an unknown field", False, ("note",), "x"),
        ("no places", False, ("parts", "places"), ...),
        ("no clock", True, ("parts", "clock"), None),
        ("another version", False, ("v",), 2),
        ("yes for one", False, ("v",), True),
        ("words for seconds", False, ("seconds",), "70"),
        ("no seconds", False, ("seconds",), 0),
        ("other minutes than files", False, ("seconds",), 121),
        ("a make too short", False, ("parts", "places", "make"), "0" * 11),
        ("a make that climbs", False, ("parts", "places", "make"), "../../../../"),
        ("a make with a line's end", False, ("parts", "places", "make"), one["make"] + "\n"),
        ("made from other places", False, ("parts", "movement", "from", "places"), "0" * 12),
        ("files as yes", False, ("parts", "paths", "files"), True),
        ("a field in a make", False, ("parts", "places", "who"), "x"),
        ("a free sentence", False, ("parts", "places", "of", "code"), "two words"),
        ("the set before", True, ("prior",), head["parts"]),
        ("a wrong set before", False, ("prior",), {}),
        ("a rink too long", False, ("rink", "length"), 215.5),
        ("a rink of 215", True, ("rink", "length"), 215),
        ("goals the wrong way", False, ("rink", "goals"), head["rink"]["goals"][::-1]),
        ("dots out of order", False, ("rink", "dots"), head["rink"]["dots"][::-1]),
        ("eight dots", False, ("rink", "dots"), head["rink"]["dots"][:8]),
        ("a camera too high", False, ("cam", "at", 2), 1000.5),
        ("a side without a color's name", True, ("sides", "a"), 18),
        ("color 19", False, ("sides", "a"), 19),
        ("no color", True, ("sides", "a"), None),
        ("its numbers", True, ("versions",), {**NOW, "places": 0, "puck": 7}),
        ("a number short", False, ("versions",), {"places": 1, "puck": 1, "answers": 1}),
        ("a number more", False, ("versions",), {**NOW, "sound": 1}),
        ("a number below 0", False, ("versions",), {**NOW, "puck": -1}),
        ("a number as words", False, ("versions",), {**NOW, "puck": "1"}),
        ("the puck's figure", True, ("puck",), {"there": 0.61, "steady": True}),
        ("a puck there all of play", True, ("puck",), {"there": 1, "steady": False}),
        ("a puck there more than play", False, ("puck",), {"there": 1.01, "steady": True}),
        ("a puck steady as yes", False, ("puck",), {"there": 0.5, "steady": 1}),
        ("a puck's figure with a field", False, ("puck",), {"there": 0.5, "steady": True, "n": 1}),
        ("a puck's figure half told", False, ("puck",), {"there": 0.5}),
    ]
    old = {k: v for k, v in head.items() if k != "versions"}
    out = [
        ("the made-up head", True, json.dumps(head)),
        ("an old record, without numbers", True, json.dumps(old)),
    ]
    for name, good, where, new in rows:
        value = changed(head, where, new)
        if name == "no clock":
            del value["parts"]["clock"], value["parts"]["plays"], value["parts"]["tally"]
            del value["parts"]["answers"]
        out.append((name, good, json.dumps(value)))
    value = changed(head, ("puck",), {"there": 0.61, "steady": True})
    del value["parts"]["puck"]
    out.append(("a puck's figure without a puck", False, json.dumps(value)))
    for name, more in (("16 parts", 7), ("17 parts", 8)):
        value = copy.deepcopy(head)
        value["parts"] |= {f"later{chr(97 + n)}": one for n in range(more)}
        out.append((name, more == 7, json.dumps(value)))
    text = json.dumps(head)
    out += [
        ("whole numbers written as 1.0", True, text.replace('"v": 1', '"v": 1.0')),
        ("not a number", False, text.replace('"yaw": 0', '"yaw": NaN')),
        ("a number without end", False, text.replace('"yaw": 0', '"yaw": 1e999')),
        ("16 KB", True, text.ljust(16 * 1024)),
        ("over 16 KB", False, text.ljust(16 * 1024 + 1)),
        ("a list", False, "[]"),
        ("nothing", False, ""),
        ("a mark before the text", False, "\ufeff" + text),
    ]
    return out


def file_cases(parts: dict[str, dict[int, Any]]) -> list[tuple[str, str, bool, bytes]]:
    clock, plays = parts["clock"][0], parts["plays"][0]
    said = parts["answers"][0][0]
    who = parts["paths"][0]
    shift = parts["shifts"][0][0]
    bare = {"id": 1, "side": None, "kind": "unknown", "on": 0, "off": 1}
    short = {**bare, "parts": [[1, 0, 1]], "sure": [[50, 2]], "fill": []}
    stop, period = clock["stops"][0], clock["periods"][0]
    back = [plays[1]]
    tally = parts["tally"][0]
    keys = [f"k{n}" for n in range(201)]
    # Each shift, period and key once.
    many = [[1 + n // 1800, n // 200 % 9, n % 200] for n in range(40_001)]
    none = [0] * 16
    long = [500] + [1] * 2000
    puck = {"runs": [puck_run()], "who": [[0, 1, 1, 60]], "bends": [[1, 500, 400, "touch", 1]]}

    def run(**new: Any) -> dict[str, Any]:
        return {**puck, "runs": [puck_run() | new]}

    def runs(*some: dict[str, Any]) -> dict[str, Any]:
        return {**puck, "runs": list(some)}

    def bend(*new: Any) -> dict[str, Any]:
        return {**puck, "bends": [list(new)]}

    def has(*new: Any) -> dict[str, Any]:
        return {**puck, "who": [list(new)]}

    def way(**new: Any) -> list[dict[str, Any]]:
        return [{**path(size=2), **new}]

    def move(**new: Any) -> list[dict[str, Any]]:
        return [{**moves(2), **new}]

    values: list[tuple[str, str, bool, Any]] = [
        ("nobody", "places", True, []),
        ("no answers", "answers", True, []),
        ("5000 answers", "answers", True, [said] * 5000),
        ("5001 answers", "answers", False, [said] * 5001),
        ("a kind of answer unknown", "answers", False, [said | {"kind": "shot"}]),
        ("says as yes", "answers", False, [said | {"says": True}]),
        ("a sureness of no number", "answers", False, [said | {"number": None}]),
        ("a weak answer unmarked", "answers", False, [said | {"kind": "pass"}]),
        ("a fact unknown", "answers", False, [said | {"facts": {"yards": 1}}]),
        ("an answer with a name", "answers", False, [said | {"name": "x"}]),
        ("400 paths", "places", True, [path(n + 1, n) for n in range(400)]),
        ("401 paths", "places", False, [path(n + 1, n) for n in range(401)]),
        ("40 at once", "places", True, [path(n + 1) for n in range(40)]),
        ("41 at once", "places", False, [path(n + 1) for n in range(41)]),
        ("40 at once, whole minutes", "places", True, [path(n + 1, 0, 600) for n in range(40)]),
        ("one after the other", "places", True, [path(n + 1, n // 40) for n in range(80)]),
        ("an id twice", "places", False, [path(1), path(1, 5)]),
        ("id 0", "places", False, way(id=0)),
        ("the highest id", "places", True, way(id=2**31 - 1)),
        ("an id too high", "places", False, way(id=2**31)),
        ("to the minute's end", "places", True, [path(1, 599)]),
        ("past the minute's end", "places", False, [path(1, 599, 2)]),
        ("a start of 600", "places", False, [path(1, 600)]),
        (
            "a path of nothing",
            "places",
            False,
            [{**path(), "x": [], "y": [], "how": "", "off": []}],
        ),
        ("far left", "places", True, way(x=[-500, 0])),
        ("too far left", "places", False, way(x=[-499, -2])),
        ("far right", "places", True, way(x=[2499, 1])),
        ("too far right", "places", False, way(x=[2499, 2])),
        ("far across", "places", True, way(y=[1349, 1])),
        ("too far across", "places", False, way(y=[1349, 2])),
        ("half a step", "places", False, way(x=[500, 0.5])),
        ("a step in words", "places", False, way(x=[500, "1"])),
        ("a step of yes", "places", False, way(x=[500, True])),
        ("a step of nothing", "places", False, way(x=[500, None])),
        ("a list too short", "places", False, way(y=[400])),
        ("a list too long", "places", False, way(off=[15, 15, 15])),
        ("a longer way than a minute", "places", False, way(x=long, y=long)),
        ("another letter", "places", False, way(how="sx")),
        ("a letter too few", "places", False, way(how="s")),
        ("letters as a list", "places", False, way(how=["s", "s"])),
        ("never quite sure", "places", False, way(off=[0, 15])),
        ("a moment without a place", "places", True, way(how="s-", off=[15, 0])),
        ("nothing at first", "places", True, way(x=[0, 500], y=[0, 400], how="-s", off=[0, 15])),
        ("no place, yet an off", "places", False, way(how="s-")),
        ("no place, yet a step", "places", False, way(x=[500, 1], how="s-", off=[15, 0])),
        ("no place, yet a step across", "places", False, way(y=[0, 1], how="s-", off=[15, 0])),
        ("999 off", "places", True, way(off=[999, 15])),
        ("1000 off", "places", False, way(off=[1000, 15])),
        ("an unknown field", "places", False, way(name="x")),
        ("not a list", "places", False, {}),
        ("400 and 600", "movement", True, move(speed=[400, 0], accel=[600, -600])),
        ("a speed of 401", "movement", False, move(speed=[401, 0])),
        ("a speed under 0", "movement", False, move(speed=[-1, 0])),
        ("speeding up by 601", "movement", False, move(accel=[601, 0])),
        ("slowing by 601", "movement", False, move(accel=[0, -601])),
        ("not known", "movement", True, move(speed=[None, 5], speedOff=[None, 9])),
        ("a value without its off", "movement", False, move(speedOff=[None, 9])),
        ("an off without its value", "movement", False, move(speed=[None, 5])),
        ("a missing list", "movement", False, [{k: v for k, v in moves().items() if k != "accel"}]),
        ("a list too short", "movement", False, move(accel=[1])),
        ("another kind", "paths", False, [changed(who[0], (1,), "coach")]),
        ("another side", "paths", False, [changed(who[0], (3,), "c")]),
        ("a side as a list", "paths", False, [changed(who[0], (3,), ["a"])]),
        ("101 sure", "paths", False, [changed(who[0], (2,), 101)]),
        ("the end before the start", "paths", False, [changed(who[0], (6,), 49)]),
        ("the last moment", "paths", True, [changed(who[0], (6,), 1199)]),
        ("past the last moment", "paths", False, [changed(who[0], (6,), 1200)]),
        ("an id twice", "paths", False, [who[0], who[0]]),
        ("a value more", "paths", False, [[*who[0], "x"]]),
        ("nobody told", "shifts", True, [{**shift, "sure": []}]),
        ("a shift with a number", "shifts", False, [{**shift, "number": 9}]),
        ("101 sure", "shifts", False, [changed(shift, ("sure", 0, 0), 101)]),
        ("half sure", "shifts", False, [changed(shift, ("sure", 0, 0), 60.5)]),
        ("sure of too few moments", "shifts", False, [changed(shift, ("sure", 0, 1), 299)]),
        ("sure for no moment", "shifts", False, [{**short, "sure": [[1, 0], [2, 2]]}]),
        ("no path at all", "shifts", False, [changed(shift, ("parts",), [])]),
        ("two paths at one moment", "shifts", False, [changed(shift, ("parts", 0, 2), 451)]),
        ("a moment nowhere", "shifts", False, [changed(shift, ("parts", 0, 2), 449)]),
        ("a part past the shift", "shifts", False, [changed(shift, ("parts", 1, 2), 691)]),
        ("a way over its limit", "shifts", False, [changed(shift, ("fill", 0, "x", 0), 2501)]),
        ("a way of nothing", "shifts", False, [changed(shift, ("fill", 0, "y"), [])]),
        ("path 0", "shifts", False, [{**short, "parts": [[0, 0, 1]]}]),
        ("a shift past the end", "shifts", False, [{**short, "off": 1200}]),
        ("a shift twice", "shifts", False, [short, {**short, "parts": [[2, 0, 1]]}]),
        ("a moment of a path in two shifts", "shifts", False, [short, {**short, "id": 2}]),
        (
            "a path in two shifts, one after the other",
            "shifts",
            True,
            [short, {**short, "id": 2, "on": 2, "off": 3, "parts": [[1, 2, 3]]}],
        ),
        (
            "4,000 shifts",
            "shifts",
            True,
            [{**short, "id": n, "parts": [[n, 0, 1]]} for n in range(1, 4001)],
        ),
        (
            "4,001 shifts",
            "shifts",
            False,
            [{**short, "id": n, "parts": [[n, 0, 1]]} for n in range(1, 4002)],
        ),
        *(
            (
                f"a path in {many} stretches",
                "shifts",
                many == 400,
                [
                    {**short, "id": n + 1, "on": 2 * n, "off": 2 * n + 1}
                    | {"parts": [[1, 2 * n, 2 * n + 1]]}
                    for n in range(many)
                ],
            )
            for many in (400, 401)
        ),
        *(
            (
                f"{size} stretches in a shift",
                "shifts",
                size == 1000,
                [
                    {**short, "off": size - 1, "sure": [[50, size]]}
                    | {"parts": [[1 + n % 9, n, n] for n in range(size)]}
                ],
            )
            for size in (1000, 1001)
        ),
        ("8 periods", "clock", True, {**clock, "periods": [period] * 8}),
        ("9 periods", "clock", False, {**clock, "periods": [period] * 9}),
        ("400 stops", "clock", True, {**clock, "stops": [stop] * 400}),
        ("401 stops", "clock", False, {**clock, "stops": [stop] * 401}),
        ("dot 8", "clock", True, {**clock, "stops": [{**stop, "dot": 8}]}),
        ("dot 9", "clock", False, {**clock, "stops": [{**stop, "dot": 9}]}),
        (
            "no dot and no reason",
            "clock",
            True,
            {**clock, "stops": [{**stop, "dot": None, "why": None}]},
        ),
        ("another reason", "clock", False, {**clock, "stops": [{**stop, "why": "a fight"}]}),
        ("a stop past the end", "clock", False, {**clock, "stops": [{**stop, "to": 1201}]}),
        ("no stops", "clock", False, {"periods": []}),
        ("2,000 plays", "plays", True, back * 2000),
        ("2,001 plays", "plays", False, back * 2001),
        ("another play", "plays", False, changed(back, (0, "kind"), "fight")),
        ("a play named like a method", "plays", False, changed(back, (0, "kind"), "constructor")),
        ("a role of another play", "plays", False, changed(back, (0, "who", "lead"), 3)),
        ("a role named like a method", "plays", False, changed(back, (0, "who", "__proto__"), 3)),
        ("a value of another play", "plays", False, changed(back, (0, "values", "gap_ft"), 3)),
        ("a sentence for a value", "plays", False, changed(back, (0, "values", "took_s"), "fast")),
        ("a value left out", "plays", True, changed(back, (0, "values", "took_s"), ...)),
        ("a value of 10,000", "plays", True, changed(back, (0, "values", "behind_ft"), -10_000)),
        ("a value over 10,000", "plays", False, changed(back, (0, "values", "behind_ft"), 10_001)),
        ("a yes of 2", "plays", False, changed(back, (0, "values", "net_side"), 2)),
        ("about nobody", "plays", False, changed(back, (0, "about"), None)),
        ("about somebody else", "plays", False, changed(back, (0, "about"), 4)),
        ("a team's play about one", "plays", False, changed(plays[:1], (0, "about"), 3)),
        ("101 seen", "plays", False, changed(back, (0, "seen"), 101)),
        ("no puck", "puck", True, {"runs": [], "who": [], "bends": []}),
        ("a short puck", "puck", True, puck),
        ("a puck without its bends", "puck", False, {"runs": [], "who": []}),
        ("a puck's height", "puck", False, run(z=[0, 0])),
        ("seen and worked out", "puck", True, run(how="sw")),
        ("a filled-in puck", "puck", False, run(how="sf")),
        ("a puck in a gap", "puck", False, run(how="s-")),
        ("a letter too few", "puck", False, run(how="s")),
        ("a run of nothing", "puck", False, run(x=[], y=[], how="", sure=[], speed=[], free=[])),
        ("0 and 100 sure", "puck", True, run(sure=[0, 100])),
        ("101 sure", "puck", False, run(sure=[90, 101])),
        ("free 101", "puck", False, run(free=[0, 101])),
        ("too few chances", "puck", False, run(free=[0])),
        ("a shot of 160 feet a second", "puck", True, run(speed=[1600, None])),
        ("a faster one", "puck", False, run(speed=[1601, None])),
        ("a speed under 0", "puck", False, run(speed=[-1, None])),
        ("a speed of a puck worked out", "puck", False, run(how="ws", speed=[100, None])),
        ("too few speeds", "puck", False, run(speed=[None])),
        ("a puck on the end boards", "puck", True, run(x=[2000, 0], y=[850, 0])),
        ("a puck past the right end", "puck", False, run(x=[2000, 1])),
        ("a puck past the left end", "puck", False, run(x=[0, -1])),
        ("a puck past the far boards", "puck", False, run(y=[850, 1])),
        ("half a step of the puck", "puck", False, run(x=[500, 0.5])),
        ("a whole minute", "puck", True, runs(puck_run(0, 600))),
        ("past the minute's end", "puck", False, runs(puck_run(599))),
        ("one run after the other", "puck", True, runs(puck_run(0), puck_run(2))),
        ("two pucks at once", "puck", False, runs(puck_run(0), puck_run(1))),
        ("runs out of order", "puck", False, runs(puck_run(9), puck_run(0))),
        ("300 runs", "puck", True, runs(*(puck_run(2 * n, 1) for n in range(300)))),
        ("301 runs", "puck", False, runs(*(puck_run(n, 1) for n in range(301)))),
        ("2,400 who could have it", "puck", True, {**puck, "who": [[0, 0, 1, 60]] * 2400}),
        ("2,401 who could have it", "puck", False, {**puck, "who": [[0, 0, 1, 60]] * 2401}),
        ("four whole stretches", "puck", True, {**puck, "who": [[0, 599, 1, 60]] * 4}),
        ("more than four a moment", "puck", False, {**puck, "who": [[0, 599, 1, 60]] * 5}),
        ("a chance of 20 at the end", "puck", True, has(599, 599, 1, 20)),
        ("a chance of 19", "puck", False, has(0, 1, 1, 19)),
        ("a chance after the end", "puck", False, has(0, 600, 1, 60)),
        ("the end before the start", "puck", False, has(2, 1, 1, 60)),
        ("nobody by number", "puck", False, has(0, 1, 0, 60)),
        ("a word more", "puck", False, has(0, 1, 1, 60, "x")),
        ("600 bends", "puck", True, {**puck, "bends": puck["bends"] * 600}),
        ("601 bends", "puck", False, {**puck, "bends": puck["bends"] * 601}),
        ("off the boards", "puck", True, bend(5, 500, 0, "board", None)),
        ("off the boards by somebody", "puck", False, bend(5, 500, 0, "board", 1)),
        ("a touch by nobody known", "puck", True, bend(5, 500, 0, "touch", None)),
        ("another reason to bend", "puck", False, bend(5, 500, 0, "wind", None)),
        ("a bend off the sheet", "puck", False, bend(5, -1, 0, "net", None)),
        ("a bend after the end", "puck", False, bend(600, 500, 0, "net", None)),
        ("200 keys", "tally", True, {**tally, "keys": tally["keys"] + keys[:195]}),
        ("201 keys", "tally", False, {**tally, "keys": tally["keys"] + keys[:196]}),
        *(
            (
                f"{size:,} rows",
                "tally",
                size == 40_000,
                {**tally, "keys": keys[:200], "rows": [[*row, 1, 1] for row in many[:size]]},
            )
            for size in (40_000, 40_001)
        ),
        *(
            (
                f"{size:,} bins",
                "tally",
                size == 6_000,
                {**tally, "keys": keys[:200], "bins": [[*row, none] for row in many[:size]]},
            )
            for size in (6_000, 6_001)
        ),
        *(
            (
                f"{value:,} as {word}",
                "tally",
                abs(value) == 10_000_000,
                changed(tally, ("rows", 0, place), value),
            )
            for place, word in ((3, "a top"), (4, "a bottom"))
            for value in (-10_000_001, -10_000_000, 10_000_000, 10_000_001)
        ),
        *(
            (f"{len(new)} counts", "tally", len(new) == 16, changed(tally, ("bins", 0, 3), new))
            for new in ([0] * 15, none, [0] * 17)
        ),
        ("10,000,000 in a step", "tally", True, changed(tally, ("bins", 0, 3, 0), 10_000_000)),
        ("10,000,001 in a step", "tally", False, changed(tally, ("bins", 0, 3, 0), 10_000_001)),
        ("fewer than none in a step", "tally", False, changed(tally, ("bins", 0, 3, 0), -1)),
        ("nothing counted", "tally", True, {**tally, "keys": [], "rows": [], "bins": []}),
        ("a period not known", "tally", True, changed(tally, ("rows", 0, 1), 0)),
        ("the 8th period", "tally", True, changed(tally, ("rows", 0, 1), 8)),
        ("a 9th period", "tally", False, changed(tally, ("rows", 0, 1), 9)),
        ("a period before all", "tally", False, changed(tally, ("bins", 0, 1), -1)),
        ("the last key", "tally", True, changed(tally, ("rows", 0, 2), 4)),
        ("a key after the last", "tally", False, changed(tally, ("rows", 0, 2), 5)),
        ("a key before the first", "tally", False, changed(tally, ("bins", 0, 2), -1)),
        ("a team after side b's", "tally", False, changed(tally, ("rows", 0, 0), -2)),
        ("bins of one", "tally", False, changed(tally, ("bins", 0, 0), -2)),
        ("the highest shift", "tally", True, changed(tally, ("rows", 0, 0), 2**31 - 1)),
        ("a shift too high", "tally", False, changed(tally, ("rows", 0, 0), 2**31)),
        ("a row twice", "tally", False, {**tally, "rows": tally["rows"][:1] * 2}),
        ("bins twice", "tally", False, {**tally, "bins": tally["bins"][:1] * 2}),
        ("a key twice", "tally", False, changed(tally, ("keys", 1), "spread")),
        ("a key in capitals", "tally", False, changed(tally, ("keys", 1), "Gap")),
        ("a key of 32", "tally", True, changed(tally, ("keys", 1), "a" * 32)),
        ("a key of 33", "tally", False, changed(tally, ("keys", 1), "a" * 33)),
        ("a key with a line's end", "tally", False, changed(tally, ("keys", 1), "gap\n")),
        ("half a top", "tally", False, changed(tally, ("rows", 0, 3), 0.5)),
        ("a top of yes", "tally", False, changed(tally, ("rows", 0, 3), True)),
        ("a row of four", "tally", False, {**tally, "rows": [[0, 1, 0, 1]]}),
        ("a row of six", "tally", False, {**tally, "rows": [[0, 1, 0, 1, 1, 1]]}),
        ("a row that is none", "tally", False, {**tally, "rows": [None]}),
        ("bins of five", "tally", False, {**tally, "bins": [[0, 1, 0, none, 1]]}),
        ("list 0", "tally", False, {**tally, "list": 0}),
        ("another field in the tally", "tally", False, {**tally, "strength": []}),
        ("a tally without bins", "tally", False, changed(tally, ("bins",), ...)),
        ("a tally as a list", "tally", False, []),
    ]
    whole = pack(parts["places"][0])
    room = 512 * 1024
    return [
        *(
            (name, part, good, raw(json.dumps(v, separators=(",", ":"))))
            for name, part, good, v in values
        ),
        (
            "whole numbers written as 1.0",
            "places",
            True,
            raw(json.dumps(way()).replace("15", "15.0")),
        ),
        ("not a number", "places", False, raw(json.dumps(way()).replace("15", "NaN"))),
        ("letters that are none", "places", False, raw(b'["\xff"]')),
        ("unpacked to the limit", "places", True, raw("[]".ljust(room))),
        ("unpacked over the limit", "places", False, raw("[]".ljust(room + 1))),
        ("one file to the limit", "plays", True, raw("[]".ljust(4 * room))),
        ("one file over the limit", "plays", False, raw("[]".ljust(4 * room + 1))),
        ("a tally to the limit", "tally", True, raw(json.dumps(tally).ljust(4 * room))),
        ("a tally over the limit", "tally", False, raw(json.dumps(tally).ljust(4 * room + 1))),
        ("a bomb", "places", False, raw("[]".ljust(32 * room))),
        ("lists in lists", "places", False, raw("[" * 100_000)),
        ("a cut file", "places", False, whole[: len(whole) // 2]),
        ("the last byte gone", "places", False, whole[:-1]),
        ("a file with more behind it", "places", False, whole + b"more"),
        ("two files in one", "places", False, raw("[") + raw("]")),
        ("not packed", "places", False, b"[]"),
        ("nothing", "places", False, b""),
        (
            "another way of packing",
            "places",
            False,
            b"x\x9c\x8b\x8e\x05\x00\x01\x16\x00\xb9" + b" " * 20,
        ),
    ]


def files() -> dict[str, Any]:
    """What is committed, by file name."""
    head, parts = made_up()

    def text(data: bytes) -> str:
        return base64.b64encode(data).decode()

    packed = {
        name: {str(n): text(pack(value)) for n, value in minutes.items()}
        for name, minutes in parts.items()
    }
    # Beside the record and not in it: a page never gets what was counted.
    named = dict(head["parts"])
    tally = {"part": named.pop("tally"), "file": packed.pop("tally")["0"]}
    return {
        "made-up.json": {
            "head": {**head, "parts": named},
            "files": packed,
            "tally": tally,
            "numbers": NUMBERS,
            "change": CHANGE,
        },
        "answers.json": answers(head, parts),
        "carried.json": carried(head, parts, NUMBERS),
        "disputed.json": {"numbers": DISPUTED, "answers": carried(head, parts, DISPUTED)},
        "cases.json": {
            "heads": [{"name": n, "good": g, "text": t} for n, g, t in head_cases(head)],
            "files": [
                {"name": n, "part": p, "good": g, "gz": text(d)} for n, p, g, d in file_cases(parts)
            ],
        },
    }


if __name__ == "__main__":
    FOLDER.mkdir(parents=True, exist_ok=True)
    for name, value in files().items():
        (FOLDER / name).write_text(json.dumps(value, separators=(",", ":")) + "\n")
