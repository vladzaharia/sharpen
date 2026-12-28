"""Which color on a film is which team, from who dressed: the numbers read are held against both sheets.

scout-side.ts gives the same answers: test/fixtures/record/scout-side.json holds both to them.
"""

from __future__ import annotations

import math
from collections.abc import Collection, Iterable, Mapping, Sequence
from typing import Literal, NamedTuple, TypedDict

from .carry import HIM, NumberRow

ODDS = 100  # How much likelier the answer has to be than its opposite.
FEWEST = 3  # Numbers read in the color the answer gives them that only that team has,
AGREE = 2  # and this many of them for each one that only the other team has.
_WHOLE = 5  # A team with fewer numbers than this has no whole sheet.
# The least and the most doubt about a number as read: one that is sure can still be wrong.
_LEAST_DOUBT = 0.15
_MOST_DOUBT = 0.9
_NEAR = 0.5  # Of the wrong readings, this many are one digit off; the rest are any number.
_NEIGHBOURS = 18  # How many numbers lie one digit away from a sweater's, about.


class TeamSheet(TypedDict):
    """The numbers one team dressed."""

    skaters: list[int]
    goalies: list[int]


class Dressed(NamedTuple):
    """The game sheet on the sides of the film."""

    goalies: Mapping[Literal["a", "b"], Collection[int]]
    skaters: Mapping[Literal["a", "b"], Collection[int]]


def _misread(read: int, worn: int) -> bool:
    """One digit read wrong, lost or added."""
    a, b = str(read), str(worn)
    if len(a) != len(b):
        return a in b or b in a
    return sum(x != y for x, y in zip(a, b, strict=True)) == 1


def _chance(read: int, team: Collection[int], doubt: float) -> float:
    """How likely this reading is of somebody on that team."""
    near = sum(_misread(read, worn) for worn in team)
    his = (1 - doubt if read in team else 0) + doubt * _NEAR * near / _NEIGHBOURS
    return his / len(team) + doubt * (1 - _NEAR) / 100


def scout_side(
    rows: Iterable[NumberRow],
    sides: Mapping[str, int | None],
    theirs: TeamSheet,
    other: TeamSheet,
) -> Literal["a", "b"] | None:
    """The side that is `theirs`. None is open: no whole sheets, no two colors, or too little read.

    Goalies, a number listed twice on one team and a number both teams have say nothing.
    """
    if None in (sides["a"], sides["b"]) or sides["a"] == sides["b"]:
        return None
    teams = [{*t["skaters"], *t["goalies"]} for t in (theirs, other)]
    if min(map(len, teams)) < _WHOLE:
        return None
    nothing = teams[0] & teams[1]
    for t in (theirs, other):
        nothing |= {*t["goalies"], *(n for n in t["skaters"] if t["skaters"].count(n) > 1)}

    # One say for each number in each color, however many stretches it was read on.
    doubts: dict[tuple[int, int], float] = {}
    for r in rows:
        if r.number is None or r.number in nothing or r.color not in (sides["a"], sides["b"]):
            continue
        key = 1 if r.color == sides["a"] else -1, r.number
        doubts[key] = doubts.get(key, 1.0) * (1 - r.sure / 100)

    weight = 0.0  # Above zero: side a is theirs.
    only = {1: 0, -1: 0}  # Numbers that only one team has, for side a being theirs and against.
    for (side, n), every in doubts.items():
        doubt = min(_MOST_DOUBT, max(_LEAST_DOUBT, every))
        weight += side * math.log(_chance(n, teams[0], doubt) / _chance(n, teams[1], doubt))
        if n in teams[0] or n in teams[1]:
            only[side if n in teams[0] else -side] += 1
    if abs(weight) < math.log(ODDS):
        return None
    answer = 1 if weight > 0 else -1
    if only[answer] < FEWEST or only[answer] < AGREE * only[-answer]:
        return None
    return "a" if answer == 1 else "b"


def dressed(
    rows: Iterable[NumberRow], sides: Mapping[str, int | None], sheets: Sequence[TeamSheet]
) -> Dressed | None:
    """Both teams on their sides. None: no sheets, or the film does not say who is who."""
    if not sheets:
        return None
    one, two = sheets
    side = scout_side(rows, sides, one, two)
    if side is None:
        return None
    a, b = (one, two) if side == "a" else (two, one)
    return Dressed(
        {"a": frozenset(a["goalies"]), "b": frozenset(b["goalies"])},
        {"a": frozenset(a["skaters"]), "b": frozenset(b["skaters"])},
    )


def off_sheet(
    rows: Iterable[NumberRow], sides: Mapping[str, int | None], sheets: Sequence[TeamSheet]
) -> list[int]:
    """How many numbers were surely read in a's color, how many of them nobody dressed, and b's."""
    listed = {n for t in sheets for n in (*t["skaters"], *t["goalies"])}
    sure = {(r.color, r.number) for r in rows if r.number is not None and r.sure >= HIM}
    out = []
    for side in ("a", "b"):
        his = {n for color, n in sure if color is not None and color == sides[side]}
        out += [len(his), len(his - listed)]
    return out
