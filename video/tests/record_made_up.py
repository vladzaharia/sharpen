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
    of = {"code": "made-up-1"}
    sets = {"places": made(of, {}, FILES)}

    def after(name: str, *names: str) -> None:
        files = FILES if PARTS[name].minutes else 1
        sets[name] = made(of, {k: sets[k]["make"] for k in names}, files)

    after("movement", "places")
    after("paths", "places")
    after("clock", "places", "paths")
    after("plays", "places", "movement", "paths", "clock")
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
    }
    rest = {"paths": {0: paths}, "clock": {0: clock}, "plays": {0: plays}}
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
        ("color 16", True, ("sides", "a"), 16),
        ("color 17", False, ("sides", "a"), 17),
        ("no color", True, ("sides", "a"), None),
    ]
    out = [("the made-up head", True, json.dumps(head))]
    for name, good, where, new in rows:
        value = changed(head, where, new)
        if name == "no clock":
            del value["parts"]["clock"], value["parts"]["plays"]
        out.append((name, good, json.dumps(value)))
    for name, more in (("16 parts", 11), ("17 parts", 12)):
        value = copy.deepcopy(head)
        value["parts"] |= {f"later{chr(97 + n)}": one for n in range(more)}
        out.append((name, more == 11, json.dumps(value)))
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
    who = parts["paths"][0]
    stop, period = clock["stops"][0], clock["periods"][0]
    back = [plays[1]]
    long = [500] + [1] * 2000

    def way(**new: Any) -> list[dict[str, Any]]:
        return [{**path(size=2), **new}]

    def move(**new: Any) -> list[dict[str, Any]]:
        return [{**moves(2), **new}]

    values: list[tuple[str, str, bool, Any]] = [
        ("nobody", "places", True, []),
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
    return {
        "made-up.json": {"head": head, "files": packed},
        "answers.json": answers(head, parts),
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
