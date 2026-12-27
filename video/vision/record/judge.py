"""What may I judge, and what may I show? The only way to ask a record.

judge.ts gives the same answers. `how` and `off` are read in this folder and
in its twin, nowhere else: scripts/check-record-readers.mjs.
"""

from __future__ import annotations

import json
import math
from collections.abc import Sequence
from itertools import accumulate, groupby
from pathlib import Path
from typing import Any, Literal, NamedTuple

from .form import (
    MINUTE,
    PARTS,
    RATE,
    Head,
    Kind,
    Loaded,
    check_head,
    check_parts,
    record_file,
    unpack,
)

HOLLOW = RATE  # Moments a skater is still shown after their path ends.
PLAYER = 0.85  # From how sure on a player's place is there. Bodies and the puck give their own.
PUCK = 0.75  # And the puck's.
_UNDER = 0.1  # Once there, it stays until it falls this far under the limit.


def _drop(line: list[bool | None], value: bool, least: float) -> list[bool | None]:
    """Turns stretches of value shorter than least, with a neighbor on both sides."""
    i = 0
    for found, run in groupby(line):
        j = i + len(list(run))
        both = 0 < i and j < len(line) and line[i - 1] is not None and line[j] is not None
        if found is value and j - i < least and both:
            line[i:j] = [not value] * (j - i)
        i = j
    return line


def calm(
    how: str, sure: Sequence[float | None] | None = None, high: float = PLAYER
) -> list[bool | None]:
    """Whether it is there, moment by moment, None where there is no place.

    It does not change back soon: nothing unsure under a second, nothing there under half.
    how: "s" seen, "w" worked out, "f" filled in, "-" nothing. Without a sureness of its
    own, a place worked out is sure and one filled in is not.
    """
    on: bool | None = None
    out: list[bool | None] = []
    for i, letter in enumerate(how):
        if letter == "-":
            on = None
        else:
            said = sure[i] if sure else None
            if letter == "s":
                s = 1.0
            elif said is not None:
                s = said
            else:
                s = 0.0 if letter == "f" else 1.0
            on = s >= high or (on is not False and s >= high - _UNDER)
        out.append(on)
    return _drop(_drop(out, False, RATE), True, RATE / 2)


# From how sure on somebody is one while distances and lanes are worked out. A player
# taken for an official would vanish from the ice and open a lane that was closed.
_COUNTS: dict[Kind, int] = {"skater": 50, "goalie": 50, "official": 90, "other": 90, "unknown": 0}


def counts_as(kind: Kind, sure: int) -> Kind:
    """What somebody is when others are measured against them. Drawing may show `kind`."""
    return kind if sure >= _COUNTS[kind] else "unknown"


class Spot(NamedTuple):
    """Feet. The true place lies within off two times out of three."""

    x: float
    y: float
    off: float


class Shown(NamedTuple):
    x: float
    y: float
    off: float
    as_: Literal["seen", "worked", "hollow"]


class Puck(NamedTuple):
    """There, or worked out and unsure."""

    x: float
    y: float
    as_: Literal["seen", "worked"]


class Movement(NamedTuple):
    """Feet a second, and feet a second each second. Judge only what was seen."""

    speed: float
    speedOff: float
    accel: float
    accelOff: float
    as_: Literal["seen", "worked"]


class Present(NamedTuple):
    ids: list[int]
    seen: int


class _Way(NamedTuple):
    start: int
    x: list[int]
    y: list[int]
    how: str
    off: list[int]
    there: list[bool | None]  # Moment by moment, once the record is open.

    def spot(self, i: int) -> Spot:
        return Spot(self.x[i] / 10, self.y[i] / 10, self.off[i] / 10)


class GameRecord:
    """Times are film time in seconds. The answer is that of the nearest moment."""

    def __init__(self, head: Head, parts: Loaded) -> None:
        if any(name in PARTS and PARTS[name].drawing for name in parts):
            raise ValueError("Only a drawing opens this part")
        check_head(head)
        check_parts(parts, head)
        self._end = head["parts"]["places"]["files"] * MINUTE
        self._ways: dict[int, dict[int, _Way]] = {}
        self._moves: dict[int, dict[int, Any]] = {}
        places: Any = parts.get("places", {})
        for n, rows in places.items():
            self._ways[n] = {
                r["id"]: _Way(
                    r["from"],
                    list(accumulate(r["x"])),
                    list(accumulate(r["y"])),
                    r["how"],
                    r["off"],
                    [],
                )
                for r in rows
            }
        self._settle()
        self._puck(parts.get("puck", {}))
        moves: Any = parts.get("movement", {})
        for n, rows in moves.items():
            self._moves[n] = {r["id"]: r for r in rows}

    def _settle(self) -> None:
        """A path's minutes that follow each other are calmed as one."""
        runs: dict[int, list[tuple[int, list[_Way]]]] = {}
        for n in sorted(self._ways):
            for id, way in self._ways[n].items():
                first = n * MINUTE + way.start
                mine = runs.setdefault(id, [])
                if mine and mine[-1][0] == first:
                    mine[-1] = (first + len(way.x), [*mine[-1][1], way])
                else:
                    mine.append((first + len(way.x), [way]))
        for mine in runs.values():
            for _, ways in mine:
                there = calm("".join(way.how for way in ways))
                i = 0
                for way in ways:
                    way.there.extend(there[i : i + len(way.x)])
                    i += len(way.x)

    def _puck(self, minutes: Any) -> None:
        """The puck's places by moment of the game, its short changes calmed as a player's."""
        how, sure = ["-"] * self._end, [0.0] * self._end
        self._pucks: dict[int, tuple[float, float]] = {}
        for n, minute in minutes.items():
            for run in minute["runs"]:
                places = zip(accumulate(run["x"]), accumulate(run["y"]), strict=True)
                for i, (x, y) in enumerate(places):
                    m = n * MINUTE + run["from"] + i
                    how[m], sure[m] = run["how"][i], run["sure"][i] / 100
                    self._pucks[m] = (x / 10, y / 10)
        self._puck_there = calm("".join(how), sure, PUCK)

    def _moment(self, at: float) -> int | None:
        if not 0 <= at < self._end:
            return None
        moment = math.floor(at * RATE + 0.5)
        return moment if moment < self._end else None

    def _here(self, id: int, at: float) -> tuple[_Way, int, int] | None:
        """The path's minute, the place in it, and the minute."""
        moment = self._moment(at)
        if moment is None:
            return None
        n, i = divmod(moment, MINUTE)
        way = self._ways.get(n, {}).get(id)
        if way is None or not 0 <= i - way.start < len(way.x):
            return None
        return way, i - way.start, n

    def judge(self, id: int, at: float, as_: Literal["him", "other"]) -> Spot | None:
        """Him: only where they were seen. Other: also over a missed look or two."""
        here = self._here(id, at)
        if here is None:
            return None
        way, i, _ = here
        how = way.how[i]
        return way.spot(i) if how == "s" or (how == "w" and as_ == "other") else None

    def movement(self, id: int, at: float) -> Movement | None:
        here = self._here(id, at)
        if here is None:
            return None
        way, i, n = here
        row = self._moves.get(n, {}).get(id)
        if row is None or way.how[i] not in "sw":
            return None
        values = [row[k][i] for k in ("speed", "speedOff", "accel", "accelOff")]
        if None in values:
            return None
        return Movement(*(v / 10 for v in values), "seen" if way.how[i] == "s" else "worked")

    def show(self, id: int, at: float) -> Shown | None:
        """Everybody we have a place for. Past their end: hollow, for a second."""
        moment = self._moment(at)
        if moment is None:
            return None
        n, i = divmod(moment, MINUTE)
        if n not in self._ways:
            return None
        way = self._ways[n].get(id)
        if way is None or way.start > i:
            n -= 1
            way = self._ways.get(n, {}).get(id)
            if way is None:
                return None
        last = n * MINUTE + way.start + len(way.x) - 1
        if moment <= last:
            i = moment - (last - len(way.x) + 1)
            if way.how[i] == "-":
                return None
            as_ = "seen" if way.there[i] else "worked" if way.how[i] == "w" else "hollow"
            return Shown(*way.spot(i), as_)
        if moment - last > HOLLOW or way.how[-1] == "-":
            return None
        x, y, off = way.spot(len(way.x) - 1)
        return Shown(x, y, off + 1.5 + 6 * ((moment - last) / RATE), "hollow")

    def puck(self, at: float) -> Puck | None:
        """The puck where it has a place."""
        moment = self._moment(at)
        if moment is None or moment not in self._pucks:
            return None
        return Puck(*self._pucks[moment], "seen" if self._puck_there[moment] else "worked")

    def present(self, at: float) -> Present:
        """Whom to show, and how many of them were seen at this moment."""
        moment = self._moment(at)
        if moment is None:
            return Present([], 0)
        n = moment // MINUTE
        near = self._ways.get(n, {}).keys() | self._ways.get(n - 1, {}).keys()
        shown = {id: self.show(id, at) for id in sorted(near)}
        ids = [id for id, spot in shown.items() if spot]
        here = (self._here(id, at) for id in ids)
        return Present(ids, sum(h is not None and h[0].how[h[1]] == "s" for h in here))


def open_record(head: Head, parts: Loaded) -> GameRecord:
    """Throws a ValueError on anything out of form, and on a part only a drawing opens."""
    return GameRecord(head, parts)


def places_in(folder: Path) -> GameRecord | None:
    """Where a record still on disk has everybody, or None without one."""
    try:
        head = check_head(json.loads((folder / "head.json").read_bytes()))
        part = head["parts"]["places"]
        minutes = {
            n: unpack(
                "places",
                (folder / record_file("places", part["make"], n, part["files"])).read_bytes(),
                head,
            )
            for n in range(part["files"])
        }
        return open_record(head, {"places": minutes})
    except (OSError, ValueError):
        return None
