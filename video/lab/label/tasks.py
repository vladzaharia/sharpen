"""The six questions: what each asks, which answers it takes, and how practice is marked."""

from __future__ import annotations

import math
import re
from collections.abc import Callable
from typing import Any

Record = dict[str, Any]
Point = tuple[float, float]

NUMBER, DOTS, FOLLOW = "number", "dots", "follow"
SAME, ANSWERABLE, MARKS = "same", "answerable", "marks"
ALL = (ANSWERABLE, NUMBER, DOTS, FOLLOW, SAME, MARKS)

# How much of a task a second person answers again. Two people always answer whether a person can.
SECOND_SHARE = {ANSWERABLE: 1.0, NUMBER: 0.1, DOTS: 0.15, FOLLOW: 0.15, SAME: 0.15, MARKS: 0.0}

SECONDS = 20
COLORS = (
    "white", "black", "gray", "red", "maroon", "orange",
    "yellow", "green", "teal", "blue", "navy", "purple",
)  # fmt: skip
PEOPLE = ("skater", "goalie", "referee")
MARK_NAMES = (
    "center-dot",
    "center-line-far-end",
    "center-line-far",
    "center-line-near",
    *(
        f"{side}-{mark}"
        for side in ("left", "right")
        for mark in (
            "blue-line-far-end",
            "blue-line-near",
            "neutral-dot-far",
            "neutral-dot-near",
            "end-dot-far",
            "end-dot-near",
            "goal-line-far",
            "goal-line-near",
        )
    ),
)
_MOST_DOTS = 60


class Refused(ValueError):
    """What came in does not have the expected shape."""


def exact(value: object, keys: set[str]) -> Record:
    if not isinstance(value, dict) or set(value) != keys:
        raise Refused("fields")
    return value


def number(value: object, low: float, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise Refused("number")
    if not low <= value <= high:  # Not a number is in no range.
        raise Refused("range")
    return float(value)


def _point(value: object, size: tuple[int, int]) -> list[float]:
    if not isinstance(value, list) or len(value) != 2:
        raise Refused("point")
    return [round(number(v, 0, most), 1) for v, most in zip(value, size, strict=True)]


def shirt(value: object) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,2}", value):
        raise Refused("shirt number")
    return value


def _choice(value: object, choices: tuple[str, ...]) -> str:
    if not isinstance(value, str) or value not in choices:
        raise Refused("choice")
    return value


def check(task: str, value: object, size: tuple[int, int]) -> Record:
    """The answer in its stored form, or Refused. Points are in the picture's own pixels."""
    if task == NUMBER:
        got = exact(value, {"number", "color"})
        color = got["color"]
        return {
            "number": shirt(got["number"]),
            "color": None if color is None else _choice(color, COLORS),
        }
    if task == DOTS:
        dots = exact(value, {"dots"})["dots"]
        if not isinstance(dots, list) or len(dots) > _MOST_DOTS:
            raise Refused("dots")
        return {
            "dots": [
                {"at": _point(one["at"], size), "who": _choice(one["who"], PEOPLE)}
                for one in (exact(dot, {"at", "who"}) for dot in dots)
            ]
        }
    if task == FOLLOW:
        points = exact(value, {"points"})["points"]
        if not isinstance(points, list) or len(points) != SECONDS:
            raise Refused("points")
        return {"points": [None if p is None else _point(p, size) for p in points]}
    if task == SAME:
        return {"same": _choice(exact(value, {"same"})["same"], ("same", "different", "unsure"))}
    if task == ANSWERABLE:
        return {"can": _choice(exact(value, {"can"})["can"], ("yes", "no", "unsure"))}
    if task == MARKS:
        marks = exact(exact(value, {"marks"})["marks"], set(MARK_NAMES))
        return {"marks": {k: None if p is None else _point(p, size) for k, p in marks.items()}}
    raise Refused("task")


def _near(a: list[float] | None, b: list[float] | None, reach: float) -> bool:
    if a is None or b is None:
        return a is b
    return math.dist(a, b) <= reach


def pairs(left: int, right: int, fits: Callable[[int, int], bool]) -> dict[int, int]:
    """The most pairs that fit, each side used once: right index to left index."""
    held: dict[int, int] = {}

    def place(i: int, seen: set[int]) -> bool:
        for j in range(right):
            if j not in seen and fits(i, j):
                seen.add(j)
                if j not in held or place(held[j], seen):
                    held[j] = i
                    return True
        return False

    for i in range(left):
        place(i, set())
    return held


def mark(task: str, value: Record, known: Record, reach: float) -> tuple[int, int]:
    """Practice only: how much is right, out of how much."""
    if task == DOTS:
        said, true = value["dots"], known["dots"]
        hits = pairs(
            len(true),
            len(said),
            lambda i, j: (
                true[i]["who"] == said[j]["who"] and _near(true[i]["at"], said[j]["at"], reach)
            ),
        )
        return len(hits), max(len(true), len(said))
    if task == FOLLOW:
        right = sum(
            _near(a, b, reach) for a, b in zip(value["points"], known["points"], strict=True)
        )
        return right, SECONDS
    if task == MARKS:
        return sum(_near(value["marks"][k], known["marks"][k], reach) for k in MARK_NAMES), len(
            MARK_NAMES
        )
    return sum(value[k] == known[k] for k in known), len(known)
