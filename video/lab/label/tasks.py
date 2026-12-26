"""The six questions: what each asks, which answers it takes, and how practice is marked."""

from __future__ import annotations

import math
import re
from collections.abc import Callable, Mapping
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
_MOST_LOOKS, _MOST_EVERY, _QUESTION = 12, 30, 80
# All the page may be told, by task. A model's guess is none of it.
_ASKS = {
    NUMBER: {"pictures"},
    DOTS: {"pictures"},
    FOLLOW: {"pictures", "every", "start"},
    SAME: {"pictures", "every", "split", "rings"},
    ANSWERABLE: {"pictures", "every", "question"},
    MARKS: {"pictures"},
}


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
        if dots is None:  # Nobody can tell from this picture.
            return {"dots": None}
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


def _whole(value: object, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise Refused("whole number")
    return value


def check_ask(task: str, ask: object, sizes: Mapping[str, tuple[int, int]]) -> None:
    """Refuses a question the page cannot show, or one that carries more than it needs."""
    if not isinstance(ask, dict):
        raise Refused("ask")
    # How near a click must be, for practice.
    got = exact({k: v for k, v in ask.items() if k != "reach"}, _ASKS[task])
    if "reach" in ask:
        number(ask["reach"], 0, 1000)
    pictures = got["pictures"]
    if not isinstance(pictures, list) or not all(isinstance(p, str) for p in pictures):
        raise Refused("pictures")
    if not set(pictures) <= set(sizes):
        raise Refused("picture of another film")
    count = len(pictures)
    every = _whole(got.get("every", 1), 1, _MOST_EVERY)
    if task in (DOTS, MARKS):
        _whole(count, 1, 1)
    elif task == NUMBER:
        _whole(count, 1, _MOST_LOOKS)
    elif task == FOLLOW:
        _whole(count, SECONDS * every + 1, SECONDS * every + 1)
        _point(got["start"], sizes[pictures[0]])
    else:
        _whole(count, 1 if task == ANSWERABLE else 2, SECONDS * every + 1)
    if task == SAME:
        _whole(got["split"], 1, count - 1)
        rings = got["rings"]
        if not isinstance(rings, list) or len(rings) != count:
            raise Refused("rings")
        for ring, picture in zip(rings, pictures, strict=True):
            _point(ring, sizes[picture])
    if task == ANSWERABLE:
        text = got["question"]
        if not isinstance(text, str) or not text.isprintable() or not 1 <= len(text) <= _QUESTION:
            raise Refused("question")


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
        said, true = value["dots"] or [], known["dots"]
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
