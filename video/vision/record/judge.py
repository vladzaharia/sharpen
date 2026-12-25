"""What may I judge, and what may I show? The only way to ask a record.

judge.ts gives the same answers. `how` and `off` are read in this folder and
in its twin, nowhere else: scripts/check-record-readers.mjs.
"""

from __future__ import annotations

import math
from itertools import accumulate
from typing import Any, Literal, NamedTuple

from .form import MINUTE, PARTS, RATE, Head, Loaded, check_head, check_part

HOLLOW = RATE  # Moments a skater is still shown after their path ends.
_AS: dict[str, Literal["seen", "worked", "hollow"]] = {"s": "seen", "w": "worked", "f": "hollow"}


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


class Movement(NamedTuple):
    """Feet a second, and feet a second each second."""

    speed: float
    speedOff: float
    accel: float
    accelOff: float


class Present(NamedTuple):
    ids: list[int]
    seen: int


class _Way(NamedTuple):
    start: int
    x: list[int]
    y: list[int]
    how: str
    off: list[int]

    def spot(self, i: int) -> Spot:
        return Spot(self.x[i] / 10, self.y[i] / 10, self.off[i] / 10)


class GameRecord:
    """Times are film time in seconds. The answer is that of the nearest moment."""

    def __init__(self, head: Head, parts: Loaded) -> None:
        check_head(head)
        for name, files in parts.items():
            if name not in PARTS or name not in head["parts"]:
                raise ValueError("Not a part of this record")
            for n, value in files.items():
                if type(n) is not int or not 0 <= n < head["parts"][name]["files"]:
                    raise ValueError("Not a file of a record")
                check_part(name, value, head)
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
                )
                for r in rows
            }
        moves: Any = parts.get("movement", {})
        for n, rows in moves.items():
            for r in rows:
                way = self._ways.get(n, {}).get(r["id"])
                # A reader may be given fewer paths, never other ones.
                if way is None or (way.start, len(way.x)) != (r["from"], len(r["speed"])):
                    raise ValueError("Movement without its places")
            self._moves[n] = {r["id"]: r for r in rows}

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
        """Him: only where a picture showed him. Other: also between two close pictures."""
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
        if row is None or way.how[i] == "f":
            return None
        values = [row[k][i] for k in ("speed", "speedOff", "accel", "accelOff")]
        return None if None in values else Movement(*(v / 10 for v in values))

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
            i -= way.start
            return Shown(*way.spot(i), _AS[way.how[i]])
        if moment - last > HOLLOW:
            return None
        x, y, off = way.spot(len(way.x) - 1)
        return Shown(x, y, off + 1.5 + 6 * ((moment - last) / RATE), "hollow")

    def present(self, at: float) -> Present:
        """Whom to show, and how many of them a picture showed at this moment."""
        moment = self._moment(at)
        if moment is None:
            return Present([], 0)
        n = moment // MINUTE
        near = self._ways.get(n, {}).keys() | self._ways.get(n - 1, {}).keys()
        shown = {id: self.show(id, at) for id in sorted(near)}
        return Present(
            [id for id, spot in shown.items() if spot],
            sum(spot is not None and spot.as_ == "seen" for spot in shown.values()),
        )


def open_record(head: Head, parts: Loaded) -> GameRecord:
    """Throws a ValueError on anything out of form."""
    return GameRecord(head, parts)
