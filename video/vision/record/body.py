"""Bodies in a game's record: how everybody stood, five moments a second.

body.ts holds the same types, limits and checks. A change goes into both, and into
the made-up bodies both are tested on. Here is the form only: a body is opened by the
page's drawing and by nothing else, so nothing here turns a row into points.

form.py holds the head, the files and the counts; this file imports nothing of it.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from itertools import accumulate
from typing import Any, TypedDict

# id: the path, as in places. from: the first moment, 0 to 299.
# body: 42 lists, x, y, z of the 14 points; the first value whole, then steps; in
#   STEP feet from the place, z up from the ice.
# skates: 4 lists, right turn, right tip, left turn, left tip; whole degrees in
#   threes, then steps; the turn does not jump at 360. head: 2 lists, turn and tip.
# stick: 9 lists, butt, heel, toe, as body; None: no stick on this path.
# how, sure: 20 texts, one a mark: the 14 points, right skate, left skate, head,
#   butt, heel, toe. s, w, f or -; "0" to "9", 7 for 70 to 79 of 100.
BodyRow = TypedDict(
    "BodyRow",
    {
        "id": int,
        "from": int,
        "body": list[list[int]],
        "skates": list[list[int]],
        "head": list[list[int]],
        "stick": list[list[int]] | None,
        "how": list[str],
        "sure": list[str],
    },
)


class BodyFile(TypedDict):
    """One minute."""

    v: int
    rows: list[BodyRow]


MOMENTS = 300  # A minute. Moment k is moment 2k of places.
MAX_VALUES = 7_500  # Moments, over all paths of a minute.
STEP_A_FOOT = 20  # A step is 0.05 ft.

POINTS = (
    *("r_ankle", "r_knee", "r_hip", "l_hip", "l_knee", "l_ankle", "neck", "head"),
    *("r_wrist", "r_elbow", "r_shoulder", "l_shoulder", "l_elbow", "l_wrist"),
)
LINES = (
    *((0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (8, 9), (9, 10), (10, 11)),
    *((11, 12), (12, 13), (10, 2), (11, 3), (6, 7)),
)
STICK = ("butt", "heel", "toe")

# Where the lengths come from: our own drawn figure at size 1 (run/body/src/draw.py),
# set by hand by us, no person and no outside data, so no outside licence. In meters
# there, times _FT here. Constants: never a stretch of anybody's movement.
_FT = 3.28084
_HIP, _THIGH, _SHANK = 0.11 * _FT, 0.45 * _FT, 0.44 * _FT
_SHOULDER, _UPPER, _FORE = 0.20 * _FT, 0.30 * _FT, 0.27 * _FT
_HEAD = 0.29 * _FT
# The neck stands 0.10 above the trunk, the shoulders 0.20 aside and 0.02 below it.
_NECK_SHOULDER = math.sqrt(0.20 * 0.20 + 0.12 * 0.12) * _FT
ANKLE = 0.12 * _FT  # Above the ice.
BLADE = 0.29 * _FT
STICKS = {"skater": 4.73, "goalie": 4.26}  # The usual ones, butt to heel.

# The one usual size: two points and the feet between them. Every body has it.
USUAL = (
    (0, 1, _SHANK),
    (1, 2, _THIGH),
    (2, 3, 2 * _HIP),
    (3, 4, _THIGH),
    (4, 5, _SHANK),
    (8, 9, _FORE),
    (9, 10, _UPPER),
    (10, 11, 2 * _SHOULDER),
    (11, 12, _UPPER),
    (12, 13, _FORE),
    (6, 7, _HEAD),
    (6, 10, _NECK_SHOULDER),
    (6, 11, _NECK_SHOULDER),
)
SLACK = 0.12  # Feet: what rounding can do to a length, and a little.

# Two points, and the least and most feet between them.
_BONES = (
    *((a, b, length - SLACK, length + SLACK) for a, b, length in USUAL),
    (10, 2, 1.3, 1.75),  # The trunk bends.
    (11, 3, 1.3, 1.75),
)
# One of the usual sticks, the same through a row, and its blade.
_STICK_BONES = tuple(((0, 1, n - SLACK, n + SLACK), (1, 2, 0.8, 1.1)) for n in STICKS.values())

# In steps: how far to a side of the place, then from and to above the ice.
_BODY = ((-140, 140), (-140, 140), (-6, 160))
_STICK = ((-200, 200), (-200, 200), (-6, 240))
_ANGLES = ((-36_000, 36_000), (-90, 90))  # A turn, a tip.

_FIELDS = {"id", "from", "body", "skates", "head", "stick", "how", "sure"}


def _lists(v: object, count: int, size: int) -> bool:
    return (
        type(v) is list
        and len(v) == count
        and all(
            type(one) is list and len(one) == size and set(map(type, one)) == {int} for one in v
        )
    )


def _texts(v: object, size: int, signs: str) -> bool:
    return (
        type(v) is list
        and len(v) == 20
        and all(type(one) is str and len(one) == size and set(one) <= set(signs) for one in v)
    )


def _summed(lists: list[list[int]], limits: tuple[tuple[int, int], ...]) -> list[list[int]] | None:
    """The values after adding the steps, or None where one leaves its limits."""
    values = [list(accumulate(one)) for one in lists]
    for i, one in enumerate(values):
        low, high = limits[i % len(limits)]
        if min(one) < low or max(one) > high:
            return None
    return values


def _long(values: list[list[int]], i: int, bones: tuple) -> bool:
    """Whether every bone of one moment is as long as it may be."""
    for a, b, low, high in bones:
        d = sum((values[3 * a + k][i] - values[3 * b + k][i]) ** 2 for k in range(3))
        if not low <= math.sqrt(d) / STEP_A_FOOT <= high:
            return False
    return True


def _row(row: Mapping[str, Any]) -> bool:
    """One path's minute. Its id, its from and its number of moments are counted already."""
    if row.keys() != _FIELDS:
        return False
    size = len(row["body"][0])
    stick, how, sure = row["stick"], row["how"], row["sure"]
    if not (
        _lists(row["body"], 42, size)
        and _lists(row["skates"], 4, size)
        and _lists(row["head"], 2, size)
        and (stick is None or _lists(stick, 9, size))
        and _texts(how, size, "swf-")
        and _texts(sure, size, "0123456789")
    ):
        return False
    body = _summed(row["body"], _BODY)
    skates, head = (_summed(row[name], _ANGLES) for name in ("skates", "head"))
    held = _summed(stick or [], _STICK)
    if body is None or skates is None or head is None or held is None:
        return False
    if any(n % 3 for one in (*skates, *head) for n in one):
        return False

    # A moment is whole or not there; the stick alone may be away.
    for i in range(size):
        gone = {how[mark][i] == "-" for mark in range(17)}
        away = {how[mark][i] == "-" for mark in range(17, 20)}
        if len(gone) != 1 or len(away) != 1 or (True in gone and False in away):
            return False
        if stick is None and False in away:
            return False
    # A path on which nothing was seen has no row.
    if set(how[0]) == {"-"}:
        return False

    # At "-" nothing is added and nothing is claimed.
    steps = row["body"]
    marks = [
        *(steps[i : i + 3] for i in range(0, 42, 3)),
        row["skates"][:2],
        row["skates"][2:],
        row["head"],
        *((stick[i : i + 3] if stick else []) for i in range(0, 9, 3)),
    ]
    for mark, lists in enumerate(marks):
        for i in range(size):
            if how[mark][i] == "-" and (sure[mark][i] != "0" or any(one[i] for one in lists)):
                return False

    return all(how[0][i] == "-" or _long(body, i, _BONES) for i in range(size)) and any(
        all(how[17][i] == "-" or _long(held, i, bones) for i in range(size))
        for bones in _STICK_BONES
    )


# The versions of a file, and what checks one of its rows. A second one is a line
# here and in body.ts; every one has rows with id, from, body and how.
BODIES: Mapping[int, Callable[[Mapping[str, Any]], bool]] = {1: _row}


def body_fits(files: Mapping[int, Any], parts: Mapping[str, Mapping[int, object]]) -> bool:
    """Only paths of that minute, none of kind other, and nothing without a place."""
    paths: Any = parts.get("paths", {}).get(0, ())
    kinds = {row[0]: row[1] for row in paths}
    for n, file in files.items():
        near: Any = parts.get("places", {}).get(n, ())
        ways = {way["id"]: way for way in near}
        for row in file["rows"]:
            way = ways.get(row["id"])
            if way is None or kinds.get(row["id"], "other") == "other":
                return False
            size = len(row["how"][0])
            first = 2 * row["from"] - way["from"]
            if first < 0 or first + 2 * (size - 1) >= len(way["how"]):
                return False
            if any(
                way["how"][first + 2 * i] == "-" and any(mark[i] != "-" for mark in row["how"])
                for i in range(size)
            ):
                return False
    return True
