"""Writes the made-up bodies both languages are tested on.

Four drawn people on the paths of the made-up record, 20 seconds of them: no film,
no real body. The poses are those of made-up-body-3d.json, which is drawn by rule
and kept with the project's notes. Run it after a change of the form, with `video`
on the path, and commit what it writes:
python video/tests/record_made_up_body.py <made-up-body-3d.json>
"""

from __future__ import annotations

import base64
import copy
import gzip
import json
import math
import sys
from collections.abc import Callable
from itertools import accumulate, pairwise
from pathlib import Path
from typing import Any

from vision.record.body import LINES, POINTS, STEP_A_FOOT, STICKS, USUAL
from vision.record.form import check_parts, made, pack, unpack

FOLDER = Path(__file__).parents[2] / "test" / "fixtures" / "record"
MOMENTS = 100  # 20 seconds.
# The path of the record, the drawn person on it, and the first moment.
PEOPLE = ((1, "t1", 25), (2, "t2", 0), (5, "t11", 0), (7, "t13", 0))
HEAD_TIP = -9
# Body moments of one path when it is not seen, and of one when only its stick is not.
UNSEEN = (2, range(40, 50))
NO_STICK = (5, range(60, 65))


def steps(values: list[list[int]]) -> list[list[int]]:
    """Lists of whole values, one a moment, as one list a value: first, then steps."""
    return [[one[0], *(b - a for a, b in pairwise(one))] for one in map(list, zip(*values))]


def digit(sure: float) -> str:
    return str(min(9, int(sure * 10)))


def unwrapped(degrees: list[float]) -> list[int]:
    """In threes, and going on past 360 where the turn does."""
    out = [3 * round(degrees[0] / 3)]
    for d in degrees[1:]:
        out.append(out[-1] + 3 * round(((d - out[-1] + 180) % 360 - 180) / 3))
    return out


def row(path: int, thing: dict[str, Any], first: int) -> dict[str, Any]:
    """One path's row, from the drawn person's poses relative to its hips."""
    body: list[list[int]] = []
    held: list[list[int]] = []
    how: list[list[str]] = [[] for _ in range(20)]
    sure: list[list[str]] = [[] for _ in range(20)]
    stick = thing.get("stick")
    turns = unwrapped(thing["facing"][2 * first :: 2][:MOMENTS])
    angles: list[int] = []
    for i in range(MOMENTS):
        k, at = first + i, 2 * (first + i)
        xyz = thing["xyz"][at]
        x, y = (xyz[6] + xyz[9]) / 2, (xyz[7] + xyz[10]) / 2

        def near(p: list[float], x: float = x, y: float = y) -> list[int]:
            moved = (value - (x, y, 0)[n % 3] for n, value in enumerate(p))
            return [round(value * STEP_A_FOOT) for value in moved]

        unseen = path == UNSEEN[0] and k in UNSEEN[1]
        unheld = unseen or stick is None or (path == NO_STICK[0] and k in NO_STICK[1])
        marks = thing["how"][at]
        # The 14 points, then the skates by their ankles and the head by its point.
        for mark, point in enumerate((*range(14), 0, 5, 7)):
            how[mark].append("-" if unseen else marks[point])
            sure[mark].append("0" if unseen else digit(thing["sure"][at][point]))
        for n in range(3):
            how[17 + n].append("-" if unheld else stick["how"][at][n])
            sure[17 + n].append("0" if unheld else digit(stick["sure"][at][n]))
        body.append([0] * 42 if unseen else near(xyz))
        held.append([0] * 9 if unheld or stick is None else near(stick["xyz"][at]))
        angles.append(turns[i])
    gone = [how[0][i] == "-" for i in range(MOMENTS)]
    lost = [how[17][i] == "-" for i in range(MOMENTS)]

    def held_on(values: list[list[int]], away: list[bool]) -> list[list[int]]:
        """Nothing is added where there is nothing: the value before it stays."""
        out: list[list[int]] = []
        for i, one in enumerate(values):
            out.append((out[-1] if out else [0] * len(one)) if away[i] else one)
        return steps(out)

    feet = [[a, 0, a, 0] for a in angles]
    head = [[a, HEAD_TIP] for a in angles]
    return {
        "id": path,
        "from": first,
        "body": held_on(body, gone),
        "skates": held_on(feet, gone),
        "head": held_on(head, gone),
        "stick": None if stick is None else held_on(held, lost),
        "how": ["".join(one) for one in how],
        "sure": ["".join(one) for one in sure],
    }


def cut(value: dict[str, Any], size: int) -> dict[str, Any]:
    """A row's first moments."""
    lists = ("body", "skates", "head", "stick")
    return (
        value
        | {name: value[name] and [one[:size] for one in value[name]] for name in lists}
        | {name: [one[:size] for one in value[name]] for name in ("how", "sure")}
    )


def raw(text: str) -> bytes:
    return gzip.compress(text.encode(), 9, mtime=0)


def moved(value: dict[str, Any], points: range, axis: int, by: int) -> None:
    """These points, moved along one axis in every moment."""
    name = "stick" if points.stop <= 3 else "body"
    for p in points:
        value[name][3 * p + axis][0] += by


def stretched(value: dict[str, Any], by: float) -> None:
    """The head, so that the line from the neck to it is longer by these feet."""
    body = value["body"]
    for i in range(len(body[0])):
        at = [[list(accumulate(body[3 * p + k]))[i] for k in range(3)] for p in LINES[-1]]
        away = [b - a for a, b in zip(*at)]
        long = next(n for a, b, n in USUAL if (a, b) == LINES[-1]) + by
        size = sum(d * d for d in away) ** 0.5
        for k in range(3):
            new = at[0][k] + round(away[k] * long * STEP_A_FOOT / size)
            body[3 * POINTS.index("head") + k][i] += new - at[1][k]
            if i + 1 < len(body[0]):
                body[3 * POINTS.index("head") + k][i + 1] -= new - at[1][k]


def bad(good: dict[str, Any]) -> list[tuple[str, bytes]]:
    """Files that must be refused: each the small good one with one thing wrong."""
    one = cut(good["rows"][1], 3)  # Path 2.

    def text(value: object) -> bytes:
        return raw(json.dumps(value, separators=(",", ":")))

    def file(*rows: dict[str, Any]) -> bytes:
        return text({"v": 1, "rows": list(rows)})

    def changed(change: Callable[[dict[str, Any]], object], of: dict[str, Any] = one) -> bytes:
        value = copy.deepcopy(of)
        change(value)
        return file(value)

    def put(where: tuple, new: object) -> bytes:
        def change(value: Any) -> None:
            for k in where[:-1]:
                value = value[k]
            value[where[-1]] = new

        return changed(change)

    def still(path: int, first: int, size: int) -> dict[str, Any]:
        """A body that does not move, for as long as asked."""
        value = cut(one, 1)
        more = size - 1
        for name in ("body", "skates", "head", "stick"):
            value[name] = [x + [0] * more for x in value[name]]
        for name in ("how", "sure"):
            value[name] = [x * size for x in value[name]]
        return value | {"id": path, "from": first}

    def without(marks: range, moment: int) -> Callable[[dict[str, Any]], None]:
        """These marks, gone at one moment as a gone one is written."""

        def change(value: dict[str, Any]) -> None:
            for mark in marks:
                how, sure = value["how"][mark], value["sure"][mark]
                value["how"][mark] = how[:moment] + "-" + how[moment + 1 :]
                value["sure"][mark] = sure[:moment] + "0" + sure[moment + 1 :]
                if mark < 14 or mark >= 17:
                    name, at = ("body", mark) if mark < 14 else ("stick", mark - 17)
                    lists = value[name][3 * at : 3 * at + 3]
                else:
                    lists = value["head"] if mark == 16 else value["skates"][2 * (mark - 14) :][:2]
                for x in lists:
                    if moment + 1 < len(x):
                        x[moment + 1] += x[moment]
                    x[moment] = 0

        return change

    def own_length(value: dict[str, Any]) -> None:
        """A stick of 4.5 ft, between the two usual ones."""
        held = [list(accumulate(one)) for one in value["stick"]]
        for i in range(len(held[0])):
            butt, heel = ([held[3 * p + k][i] for k in range(3)] for p in (0, 1))
            long = math.dist(butt, heel)
            for k in range(3):
                held[k][i] = round(heel[k] + (butt[k] - heel[k]) * 4.5 * STEP_A_FOOT / long)
        value["stick"][:3] = [[one[0], *(b - a for a, b in pairwise(one))] for one in held[:3]]

    def nothing(value: dict[str, Any]) -> None:
        """A row in which nothing was ever seen."""
        size = len(value["how"][0])
        for name in ("body", "skates", "head", "stick"):
            value[name] = [[0] * size for _ in value[name]]
        value["how"], value["sure"] = ["-" * size] * 20, ["0" * size] * 20

    def stepped(value: dict[str, Any]) -> None:
        without(range(20), 1)(value)
        value["body"][0][1] += 1

    good_text = json.dumps({"v": 1, "rows": [one]}, separators=(",", ":"))
    whole = raw(good_text)
    first = f"[[{one['body'][0][0]},"
    return [
        ("an unknown version", text({"v": 2, "rows": [one]})),
        ("another field in the file", text({"v": 1, "rows": [one], "told": 1})),
        ("a field missing in a row", changed(lambda r: r.pop("head"))),
        ("another field in a row", put(("told",), 1)),
        ("one path twice", file(one, one)),
        ("a path without a number", put(("id",), 0)),
        ("a row from after the minute", put(("from",), 300)),
        ("a row past the minute", put(("from",), 298)),
        ("more than 40 at once", file(*(still(n + 1, 0, 1) for n in range(41)))),
        ("more than 7,500 moments", file(*(still(n + 1, 0, 300) for n in range(26)))),
        ("more than 400 paths", file(*(still(n + 1, n % 300, 1) for n in range(401)))),
        ("41 lists of a body", changed(lambda r: r["body"].pop())),
        ("a list shorter than the others", changed(lambda r: r["body"][5].pop())),
        ("1.5", raw(good_text.replace(first, "[[1.5,", 1))),
        ("NaN", raw(good_text.replace(first, "[[NaN,", 1))),
        ("another sign in how", put(("how", 0), "xss")),
        ("19 texts of how sure", changed(lambda r: r["sure"].pop())),
        ("3 lists of the skates", changed(lambda r: r["skates"].pop())),
        ("a turn that is not in threes", put(("head", 0, 0), one["head"][0][0] + 1)),
        ("a skate tipped past 90", put(("skates", 1), [93, 0, 0])),
        ("turned past all limits", put(("skates", 0), [36_003, 0, 0])),
        ("too far to a side", changed(lambda r: moved(r, range(14), 0, 200))),
        ("a foot under the ice", changed(lambda r: moved(r, range(14), 2, -20))),
        ("too high above the ice", changed(lambda r: moved(r, range(14), 2, 150))),
        ("a bone 0.2 ft long", changed(lambda r: stretched(r, 0.2))),
        ("a bone 0.2 ft short", changed(lambda r: stretched(r, -0.2))),
        ("shoulders off the hips", changed(lambda r: moved(r, range(6, 14), 2, 16))),
        ("a stick too short", changed(lambda r: moved(r, range(1), 2, -30))),
        ("a stick too far", changed(lambda r: moved(r, range(3), 0, 300))),
        ("a stick of its own length", changed(own_length)),
        ("a row of nothing", changed(nothing)),
        ("half a body", changed(without(range(1), 1))),
        ("a step where nothing is", changed(stepped)),
        ("marks of a stick that is not there", put(("stick",), None)),
        ("half a stick", changed(without(range(17, 18), 1))),
        ("a body gone and its stick there", changed(without(range(17), 1))),
        ("too long unpacked", raw(good_text.ljust(1536 * 1024 + 1))),
        ("too deep", raw("[" * 100_000)),
        ("a packed file that never ends", whole[: len(whole) // 2]),
        ("a path without a row in places", put(("id",), 99)),
        # Path 1 is found from the fifth second on, and lost from moment 451 to 489.
        ("a row outside its path", file(cut(good["rows"][0], 3) | {"from": 0})),
        ("a body where no place is", file(cut(good["rows"][0], 3) | {"from": 230})),
    ]


def main(source: str) -> None:
    drawn = json.loads(Path(source).read_text())
    record = json.loads((FOLDER / "made-up.json").read_text())
    head = record["head"]
    of = head["parts"]["places"]["of"]
    head["parts"]["body"] = made(
        of,
        {name: head["parts"][name]["make"] for name in ("places", "paths")},
        head["parts"]["places"]["files"],
    )
    others = {
        name: {0: unpack(name, base64.b64decode(record["files"][name]["0"]), head)}
        for name in ("places", "paths")
    }
    good = {"v": 1, "rows": [row(path, drawn["things"][t], start) for path, t, start in PEOPLE]}

    def refused(data: bytes) -> bool:
        try:
            check_parts(others | {"body": {0: unpack("body", data, head)}}, head)
        except ValueError:
            return True
        return False

    broken = bad(good)
    assert not refused(pack(good))
    assert len(broken) == 42 == len({name for name, _ in broken})
    kept = [name for name, data in broken if not refused(data)]
    assert not kept, kept

    def formed(data: bytes) -> bool:
        try:
            unpack("body", data, head)
        except ValueError:
            return False
        return True

    def text(data: bytes) -> str:
        return base64.b64encode(data).decode()

    value = {
        "head": head,
        # The one usual size and the usual sticks, to hold both languages to them.
        "usual": [list(bone) for bone in USUAL],
        "sticks": STICKS,
        "good": text(pack(good)),
        # "fit": right by itself, and refused only beside paths and places.
        "bad": [
            {"name": name, "gz": text(data)} | ({"fit": True} if formed(data) else {})
            for name, data in broken
        ],
    }
    (FOLDER / "body.json").write_text(json.dumps(value, separators=(",", ":")) + "\n")
    print(
        f"{len(pack(good))} bytes packed, {len(json.dumps(good, separators=(',', ':')))} unpacked"
    )


if __name__ == "__main__":
    main(sys.argv[1])
