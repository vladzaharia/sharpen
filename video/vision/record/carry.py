"""Which number somebody carries, how sure it is, and what may be said of them.

carry.ts gives the same answers. The record holds shifts without numbers; the
numbers stand in the rows of `hone_paths`, one for each stretch of a path in
which a number was read. Here the two are put together, and nowhere else.
"""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Iterable
from itertools import accumulate, pairwise
from typing import NamedTuple

from .form import MAX_ID, RATE, Fill, Shift, Side
from .judge import GameRecord, Shown, Spot

ENOUGH = 84  # How sure the readings of a shift must be together before its number is carried.
HIM = 90  # From here on a seen moment is right 95 times out of 100.


class NumberRow(NamedTuple):
    """A number read on a stretch of a path, from its first reading to its last.

    Without a number: a path of somebody who was forgotten. Path 0: the film is done.
    """

    path: int
    number: int | None
    color: int | None
    reads: int
    sure: int
    first: int
    last: int


class Said(NamedTuple):
    """Whose moment this is. All None: nobody can tell."""

    shift: int | None
    number: int | None
    color: int | None
    sure: int | None  # 0 to 100, only with a number.
    read: bool  # Read around this very moment, not carried here.
    # The numbers it lies between: it is nobody's, and both are to be protected.
    between: tuple[int, ...]


def together(sures: Iterable[float]) -> float:
    """How sure several looks at one number are, 0 to 1: all of them would have to be wrong."""
    doubt = 1.0
    for sure in sures:
        doubt *= 1 - sure
    return 1 - doubt


def enough(sures: Iterable[float]) -> bool:
    """Whether a number read so surely is carried over the whole shift."""
    return together(sures) >= ENOUGH / 100


class _Worn(NamedTuple):
    """The rows of one shift, or of a path in no shift."""

    rows: list[NumberRow]
    one: NumberRow | None  # Carried over the whole shift.


class _Claim(NamedTuple):
    """Somebody has this number from first to last. The highest rank keeps it."""

    rank: tuple[bool, int, int]
    who: tuple[int | None, int]  # Shift, or none and the path.
    side: Side
    first: int
    last: int


def check_rows(rows: Iterable[NumberRow]) -> list[NumberRow]:
    """Sorted, or a ValueError: two stretches of one path never share a moment."""
    out = sorted((NumberRow(*r) for r in rows), key=lambda r: (r.path, r.first))
    if any(r.last < r.first for r in out) or any(
        a.path == b.path and b.first <= a.last for a, b in pairwise(out)
    ):
        raise ValueError("Not the numbers of a record")
    return out


def _worn(rows: list[NumberRow]) -> _Worn:
    if any(r.number is None for r in rows):
        return _Worn([], None)
    rows = sorted(rows, key=lambda r: (r.first, r.path))
    if len({(r.number, r.color) for r in rows}) != 1 or not enough(r.sure / 100 for r in rows):
        return _Worn(rows, None)
    return _Worn(rows, max(rows, key=lambda r: r.reads))


class Carried:
    """Times are film time in seconds. The answer is that of the nearest moment."""

    def __init__(
        self, record: GameRecord, shifts: Iterable[Shift], rows: Iterable[NumberRow]
    ) -> None:
        self._record = record
        self._shifts = {s["id"]: s for s in shifts}
        self._of: dict[int, list[tuple[int, int, int]]] = defaultdict(list)
        for s in self._shifts.values():
            for path, first, last in s["parts"]:
                self._of[path].append((first, last, s["id"]))
        mine: dict[int, list[NumberRow]] = defaultdict(list)
        alone: dict[int, list[NumberRow]] = defaultdict(list)
        for row in check_rows(rows):
            if row.path == 0:
                continue
            for id in {
                id
                for first, last, id in self._of.get(row.path, [])
                if row.number is None or (first <= row.last and row.first <= last)
            }:
                mine[id].append(row)
            alone[row.path].append(row)
        self._worn = {id: _worn(mine[id]) for id in self._shifts}
        self._loose = {path: _Worn(_worn(some).rows, None) for path, some in alone.items()}
        self._sure = {id: _spread(s["sure"]) for id, s in self._shifts.items()}
        self._fills = {id: [_way(f) for f in s["fill"]] for id, s in self._shifts.items()}
        self._claims: dict[int | None, list[_Claim]] = defaultdict(list)
        for id, s in self._shifts.items():
            worn = self._worn[id]
            if worn.one is not None:
                rank = (True, sum(r.reads for r in worn.rows), -id)
                claim = _Claim(rank, (id, 0), s["side"], s["on"], s["off"])
                self._claims[worn.one.number].append(claim)
                continue
            for r in worn.rows:
                claim = _Claim((False, r.reads, -id), (id, 0), s["side"], r.first, r.last)
                self._claims[r.number].append(claim)
        for path, worn in self._loose.items():
            for r in worn.rows:
                claim = _Claim(
                    (False, r.reads, -MAX_ID - path), (None, path), None, r.first, r.last
                )
                self._claims[r.number].append(claim)

    def _taken(self, number: int | None, who: tuple[int | None, int], moment: int) -> bool:
        """A number stands on one player of a side at a moment: where it was read most."""
        here = [c for c in self._claims[number] if c.first <= moment <= c.last]
        mine = max((c for c in here if c.who == who), default=None)
        return mine is not None and any(
            c.rank > mine.rank and (c.side == mine.side or None in (c.side, mine.side))
            for c in here
            if c.who != who and (c.who[0] is not None or who[0] is None)
        )

    def _said(self, worn: _Worn, shift: Shift | None, path: int | None, moment: int) -> Said:
        id = shift["id"] if shift else None
        here = next((r for r in worn.rows if r.path == path and r.first <= moment <= r.last), None)
        one, sure = here, here.sure if here else None
        if worn.one is not None and shift is not None:
            told = self._sure[shift["id"]]
            one, sure = worn.one, told[moment - shift["on"]] if told else None
        if one is not None and sure is not None:
            if self._taken(one.number, (id, 0 if id else path or 0), moment):
                return Said(id, None, None, None, False, (one.number or 0,))
            return Said(id, one.number, one.color, sure, here is not None, ())
        before = [r for r in worn.rows if r.last < moment]
        after = [r for r in worn.rows if r.first > moment]
        near = [max(before, key=lambda r: r.last)] if before else []
        near += [min(after, key=lambda r: r.first)] if after else []
        between = tuple(sorted({r.number for r in near if r.number is not None}))
        return Said(id, None, None, None, False, between)

    def _moment(self, at: float) -> int:
        return math.floor(at * RATE + 0.5)

    def at(self, path: int, at: float) -> Said:
        """Whose moment of this path it is."""
        moment = self._moment(at)
        for first, last, id in self._of.get(path, []):
            if first <= moment <= last:
                return self._said(self._worn[id], self._shifts[id], path, moment)
        worn = self._loose.get(path, _Worn([], None))
        return self._said(worn, None, path, moment)

    def of(self, shift: int, at: float) -> Said:
        """The same for a shift, also where no path goes on."""
        moment = self._moment(at)
        one = self._shifts.get(shift)
        if one is None or not one["on"] <= moment <= one["off"]:
            return Said(None, None, None, None, False, ())
        return self._said(self._worn[shift], one, self.path(shift, at), moment)

    def whole(self, shift: int) -> int | None:
        """The number carried over the whole shift: only then does the shift's own sure count."""
        worn = self._worn.get(shift)
        return worn.one.number if worn and worn.one else None

    def path(self, shift: int, at: float) -> int | None:
        moment = self._moment(at)
        one = self._shifts.get(shift)
        if one is None:
            return None
        return next((p for p, a, b in one["parts"] if a <= moment <= b), None)

    def show(self, shift: int, at: float) -> Shown | None:
        """Everybody on the ice. Where nobody saw them: hollow, on the likely way."""
        path = self.path(shift, at)
        if path is not None:
            return self._record.show(path, at)
        moment = self._moment(at)
        for start, x, y in self._fills.get(shift, []):
            i = moment - start
            if 0 <= i < len(x):
                away = min(i + 1, len(x) - i) / RATE
                return Shown(x[i] / 10, y[i] / 10, min(40.0, 1.5 + 6 * away), "hollow")
        return None

    def present(self, at: float) -> list[int]:
        """The shifts on the ice."""
        moment = self._moment(at)
        return [id for id, s in self._shifts.items() if s["on"] <= moment <= s["off"]]

    def himself(self, shift: int, at: float) -> Spot | None:
        """Where they were, when one player may be judged on it: seen, and surely them."""
        said, path = self.of(shift, at), self.path(shift, at)
        if path is None or said.sure is None or said.sure < HIM:
            return None
        return self._record.judge(path, at, "him")


def _spread(sure: list[list[int]]) -> list[int]:
    return [v for v, n in sure for _ in range(n)]


def _way(fill: Fill) -> tuple[int, list[int], list[int]]:
    return fill["from"], list(accumulate(fill["x"])), list(accumulate(fill["y"]))


def carry(record: GameRecord, shifts: Iterable[Shift], rows: Iterable[NumberRow]) -> Carried:
    """The numbers of a record put onto its shifts. Throws a ValueError on rows out of form."""
    return Carried(record, shifts, rows)
