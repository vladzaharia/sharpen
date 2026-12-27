"""Whole shifts: everybody from stepping on the ice to stepping off.

Paths break, and where two skaters meet a path sometimes goes on with the other
one. Here all paths of a film are put together at once: which stretches of
which paths are one person's shift. The paths themselves are never changed.

What counts: place, time, speed, side, goalie or skater, and the numbers read.
Nothing about a face, a body or a way of skating. A shift ends when somebody
leaves the ice; only a number ties it to their next one.

The settings below were chosen on drawn skaters with known truth, never on film.
"""

from __future__ import annotations

import math
import sys
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from collections.abc import Callable, Collection, Iterable, Mapping
from dataclasses import dataclass, field
from itertools import accumulate, groupby, pairwise, product
from typing import NamedTuple

import numpy as np
from numpy.typing import NDArray

from .carry import ENOUGH, HIM, NumberRow, enough, together
from .form import (
    MINUTE,
    RATE,
    Fill,
    Kind,
    Look,
    PathMinute,
    PathRow,
    Shift,
    Side,
    number_and_color,
)

type Floats = NDArray[np.float64]
# Path to its readings: film seconds, the number, and how sure the reader is, 0 to 1.
type Reads = Mapping[int, Iterable[tuple[float, int, float]]]
type Read = tuple[int, int, float]  # The same by moments of the game.
type Name = tuple[Side, int | None]

STEP = 3.2  # Feet in a tenth of a second. Nobody skates faster.

# How a skater drifts from their line: feet a second each way, for how long, and
# how far off a place is.
_SPEED, _TURN, _WOBBLE = 8.0, 1.5, 1.3
_LOOSE, _FAR = 6.0, 0.15  # A box at a path's end may be well off: how far, how often.
# How long somebody is lost: mostly short, sometimes long. Seconds.
_SHORT, _SHARE, _LONG, _LONGEST = 1.8, 0.75, 12.0, 60.0
# Natural log odds. A path goes on over a meeting, or the two trade there.
_KEEP, _TRADE, _OTHER, _VEER = 2.2, 2.7, 4.5, 2.0
# Leaving in open ice; stepping on there or at a door, a square foot and second.
_LOST, _GUESS, _DOOR = 0.01, 1e-6, 3e-4
_MOST, _WIDE = 12, 14.0  # Ways kept for an end, and how much worse than the best.
_SWEEPS, _LOOKS, _BURN, _ROUNDS = 30, 20, 6, 3
# Searches with links and dice of their own. What each finds of who is elsewhere is
# averaged for all of them.
_RUNS = 4
# Links asked for one film, twice those of 75 minutes. Counted, so all machines cut alike.
_LIMIT = 150_000_000
_ALONE, _APART = 0.6, 100.0  # How much a number seen elsewhere at that moment counts.
_BARE = 0.01  # A player whose side nobody could tell for long.
_STRANGER, _ODD = (
    0.01,
    0.002,
)  # An unknown player reads as a new number, or as a known one.
_ROSTER = 0.7
_OLD = 0.6  # Six such readings are as sure as the number a path of an old replay carries.
_EACH = 1.0  # What a further reading in the same look counts.
_SLIP = 0.08  # A whole look at somebody that shows another one, however sure the reader.
_LISTED = 0.8  # So many sure readings bring a number onto the list of this film.
_PAIRS = "08 17 27 38 39 49 56 58 59 68 89 69 35 23 14 47"  # Digits a reader confuses.
_ALIKE = {frozenset(p) for p in _PAIRS.split()}
_SECOND = 0.995  # A look this sure of another number is somebody else.
# The surest one stay in view may be of a number, and the number where only one stay shows it.
_LOOK, _ONE = 0.92, 0.89
_BESIDE = 15.0  # Feet: who comes so near may have taken over a path unseen.
_BREAK = 0.65  # Seconds without a look.
_CLOSE = RATE  # Moments around a change of hands in which nobody is judged.
_FULL, _CROWD = 6, 8 * RATE  # Of one side on the ice, and how long there may be more.
_PART = 0.9  # Two looks this sure of different numbers: the path may have changed hands.
_MET = 0.2  # Two boxes that share this much have met.
# A shift is cut in two people when that explains its numbers so much better, natural log odds.
# No one look is worth so much: of drawn shifts with one such look nearly all were one person.
_CUT = 10.0
_OVER = 3.0  # So much likelier than a second number, the first is carried all the same.
_AFTER = 0.98  # So sure a number is that of a stretch before or after another one had it.


class Row(NamedTuple):
    """How somebody may be called, as the solver weighs it."""

    ids: list[Name]
    prior: Floats
    known: dict[Side, set[int]]


@dataclass
class Walk:
    """A path with what is known of it. Moments of the game, feet."""

    id: int
    on: int
    x: Floats
    y: Floats
    how: str
    kind: Kind = "unknown"
    side: Side = None
    sure: float = 0.0
    reads: list[Read] = field(default_factory=list)
    closed: bool = False


@dataclass
class Piece:
    """A stretch of a path in which it holds one person."""

    walk: int
    on: int
    off: int
    x: Floats
    y: Floats
    how: str
    reads: list[Read]


class Meeting(NamedTuple):
    a: int
    b: int
    first: int
    last: int


class Burst(NamedTuple):
    """One look at a back: its readings, no two within 0.3 seconds, and what they say together."""

    first: int
    last: int
    number: int
    sure: float
    reads: list[Read]


def _looks_at(reads: Iterable[Read]) -> list[list[Read]]:
    """Readings close in time are one look at a back."""
    out: list[list[Read]] = []
    for read in sorted(reads):
        if out and read[0] - out[-1][-1][0] <= 3 * RATE:
            out[-1].append(read)
        else:
            out.append([read])
    return out


def _single(look: list[Read]) -> list[Read]:
    """The surest reading of any 0.3 seconds: closer ones see the same picture."""
    kept: dict[int, Read] = {}
    for read in sorted(look, key=lambda r: (-r[2], r[0])):
        if not any(read[0] + k in kept for k in range(-2, 3)):
            kept[read[0]] = read
    return [kept[m] for m in sorted(kept)]


def _worth(look: list[Read]) -> dict[int, float]:
    """For each number how much its readings weigh, in log odds."""
    out: dict[int, float] = defaultdict(float)
    for _, n, sure in look:
        out[n] += math.log1p(sure / (1 - min(sure, 0.995)))
    return out


def said_of(look: list[Read], number: int) -> float:
    """How sure a look is of this number, 0 to 1: the reader's own scale on public film."""
    worth = _worth(look)
    best, rest = (
        worth.get(number, 0.0),
        max((v for n, v in worth.items() if n != number), default=0.0),
    )
    if best <= rest:
        return 0.0
    score = 0.727 + 2.025 * math.log(best + 0.05) - 1.775 * rest / (best + 0.05)
    return 1 / (1 + math.exp(-(score - 0.291 * (number < 10))))


def _burst(look: list[Read]) -> Burst:
    kept, worth = _single(look), _worth(look)
    kept_worth = _worth(kept)
    number = max(sorted(kept_worth), key=lambda n: (kept_worth[n], worth[n]))
    return Burst(look[0][0], look[-1][0], number, said_of(kept, number), kept)


def _parted(look: list[Read]) -> list[Burst]:
    """One look, or two where the number surely changes in the middle of it."""
    whole = _burst(look)
    names = {n for _, n, sure in whole.reads if sure >= 0.5}
    if len(names) < 2:
        return [whole]
    best, at = 0.0, 0
    before, after = defaultdict[int, float](float), _worth(look)
    for k, (_, n, sure) in enumerate(look[:-1], 1):
        worth = math.log1p(sure / (1 - min(sure, 0.995)))
        before[n] += worth
        after[n] -= worth
        gain = max(before.values()) + max(after.values())
        if gain > best:
            best, at = gain, k
    one, two = _burst(look[:at]), _burst(look[at:])
    if one.number == two.number or min(one.sure, two.sure) < _PART:
        return [whole]
    return [*_parted(look[:at]), *_parted(look[at:])]


def bursts(reads: Iterable[Read]) -> list[Burst]:
    return [b for look in _looks_at(reads) for b in _parted(look)]


def _shown(
    reads: Iterable[Read], number: int, least: float = 0.0
) -> list[tuple[list[Read], float]]:
    """For each stay in view that shows this number: its readings of it, and how sure it is.

    A stay shows one back turned one way, on one path or several, so its readings
    are not separate evidence: together they never pass _LOOK.
    """
    out = []
    for stay in _looks_at(reads):
        some = [(b, said_of(b.reads, number)) for b in _parted(stay)]
        some = [(b, v) for b, v in some if v > 0 and v >= least]
        at = [r for b, _ in some for r in b.reads if r[1] == number]
        if at:
            out.append((at, min(_LOOK, max(v for _, v in some))))
    return out


def _most(shown: list[tuple[list[Read], float]]) -> float:
    """The surest a number may be said, by the stays that show it. A look may be wholly
    somebody else's, all its readings alike, and a lone reading may be a stray: without two
    stays of two readings the number never judges."""
    surely = sum(sum(v >= 0.5 for _, _, v in at) > 1 for at, _ in shown)
    return 1.0 if surely > 1 else _ONE


def _taken(wrong: int, true: int) -> float:
    """Of the wrong readings of a number, how many come out as this other one."""
    a, b = str(wrong), str(true)
    if len(a) != len(b):
        return 0.02 if a in b or b in a else 0.006
    off = [frozenset((p, q)) for p, q in zip(a, b, strict=True) if p != q]
    return 0.006 if len(off) != 1 else 0.06 if off[0] in _ALIKE else 0.02


def _roster(walks: list[Walk]) -> Row:
    """The numbers of this film, as often as they were read well."""
    worth: dict[Name, float] = defaultdict(float)
    for w in sorted(walks, key=lambda w: w.side is None):
        for b in bursts(w.reads) if not w.closed else ():
            if b.sure >= 0.5:
                # Nobody knows the side: that of a player of this number, or either.
                both: tuple[Side, ...] = ("a", "b")
                sides = (w.side,) if w.side else [s for s in both if (s, b.number) in worth] or both
                for s in sides:
                    worth[s, b.number] += b.sure * min(sum(r[1] == b.number for r in b.reads), 10)
    least = max(_LISTED, 0.03 * max(worth.values(), default=0))
    ids: list[Name] = sorted(
        (i for i, v in worth.items() if v >= least),
        key=lambda i: (i[0] or "", i[1] or 0),
    )
    known: dict[Side, set[int]] = {
        s: {n for q, n in ids if q == s and n is not None} for s in ("a", "b")
    }
    known[None] = known["a"] | known["b"]
    value = np.array([worth[i] ** _ROSTER for i in ids])
    prior = [*(0.85 * value / value.sum() if ids else ()), 0.06, 0.06, 0.03]
    return Row([*ids, ("a", None), ("b", None), (None, None)], np.log(np.array(prior)), known)


def _of_side(w: Walk, row: Row) -> Floats:
    if w.side is None:
        # The longer nobody could tell their color, the likelier they have none.
        bare = max(_BARE, 0.6 * math.exp(-len(w.x) / RATE / 5))
        return np.array([math.log(bare if s else 0.9) for s, _ in row.ids])
    p = max(0.7, min(0.97, w.sure))
    return np.array([math.log(p if s == w.side else 1 - p if s else 0.03) for s, _ in row.ids])


def _of_reads(reads: list[Read], closed: bool, row: Row) -> Floats:
    """What the readings of a piece say of every name.

    Each reading counts with the reader's own certainty. A whole look may still
    show somebody else, so a look alone never says more than _SLIP allows.
    """
    if closed:  # Somebody who was forgotten: no number may ever reach them.
        return np.array([0.0 if n is None else -60.0 for _, n in row.ids])
    out = np.zeros(len(row.ids))
    for b in bursts(reads):
        some = {n for _, n, _ in b.reads}
        fit = {n: _fits(b.reads, n) for n in some | {n for _, n in row.ids if n is not None}}
        top = max(fit[n] for n in some)
        bare = sum(math.log((1 - sure) * 0.03) for _, _, sure in b.reads)
        for k, (side, number) in enumerate(row.ids):
            if number is None:
                known = row.known[side]
                strange = (fit[n] + math.log(_ODD if n in known else _STRANGER) for n in some)
                says = max(bare, *strange)
            else:
                says = fit[number]
            slip = math.log(_SLIP) + math.log(
                0.03 if number is None else 1 if number == b.number else _taken(b.number, number)
            )
            out[k] += np.logaddexp(says - top, slip)
    return out


def _over(reads: list[Read], number: int, other: int) -> float:
    """How much likelier these readings are of the one number than of the other, as a log."""
    one, two = _of_reads(reads, False, Row([(None, number), (None, other)], np.zeros(2), {}))
    return float(one - two)


def _fits(look: list[Read], number: int) -> float:
    """How likely these readings are of somebody who wears this number, as a log."""
    return _EACH * sum(
        math.log(sure if n == number else (1 - sure) * _taken(n, number)) for _, n, sure in look
    )


class Film:
    """Where the film begins, ends and breaks off: nobody is followed over a break."""

    def __init__(self, end: int, breaks: Iterable[tuple[int, int]] = ()) -> None:
        self.breaks = sorted(breaks)  # The last moment before, the first one after.
        self.first = [0, *(b for _, b in self.breaks)]
        self.last = [*(a for a, _ in self.breaks), end - 1]

    def stretch(self, m: int) -> int:
        """Which piece of film a moment lies in."""
        return max(0, bisect_right(self.first, m) - 1)

    def begins(self, m: int, near: int) -> bool:
        return m <= self.first[self.stretch(m)] + near

    def ends(self, m: int, near: int) -> bool:
        return m >= self.last[self.stretch(m)] - near


class Doors:
    """Where paths begin and end along the boards, for each side: learned from this film."""

    def __init__(self, walks: list[Walk], film: Film, length: float, width: float) -> None:
        self.length, self.width = length, width
        self.round = 2 * (length + width)
        self.heat: dict[Side, Floats] = {}
        grid = np.arange(0, self.round, 2.0)
        at: dict[Side, list[float]] = {"a": [], "b": [], None: []}
        for w in walks:
            off = w.on + len(w.x) - 1
            for i, edge in (
                (0, film.begins(w.on, RATE)),
                (-1, film.ends(off, RATE + 2)),
            ):
                if len(w.x) >= 15 and not edge and self.boards(w.x[i], w.y[i]) < 5:
                    at[w.side].append(self.along(w.x[i], w.y[i]))

        def heat(points: list[float]) -> Floats:
            away = np.abs(grid[:, None] - np.array(points).reshape(1, -1))
            away = np.minimum(away, self.round - away)
            return np.asarray(np.exp(-away * away / 128).sum(1))

        none = heat(at[None])
        for s in ("a", "b"):
            h = heat(at[s]) + 0.25 * none
            self.heat[s] = np.minimum(1.0, h / max(1.0, 0.35 * h.max()))
        self.heat[None] = np.maximum(self.heat["a"], self.heat["b"])

    def boards(self, x: float, y: float) -> float:
        return float(min(x, self.length - x, y, self.width - y))

    def along(self, x: float, y: float) -> float:
        """One number round the boards, from the near left corner."""
        k = min((y, 0), (self.length - x, 1), (self.width - y, 2), (x, 3))[1]
        way = (x, self.length + y, 2 * self.length + self.width - x, self.round - y)
        return float(way[k]) % self.round

    def like(self, side: Side, x: float, y: float) -> float:
        """0 to 1: a place where this side steps on and off."""
        heat = self.heat[side]
        away = max(0.0, self.boards(x, y) - 2)
        k = int(self.along(x, y) / 2) % len(heat)
        return float(heat[k]) * math.exp(-((away / 5) ** 2))

    def nearest(self, side: Side, x: float, y: float) -> tuple[float, float, float] | None:
        """How far the likely door is, and where."""
        found = []
        long, wide = self.length, self.width
        for k in np.flatnonzero(self.heat[side] > 0.6).tolist():
            u = 2.0 * k
            if u < long:
                p = (u, 0.0)
            elif u < long + wide:
                p = (long, u - long)
            elif u < 2 * long + wide:
                p = (2 * long + wide - u, wide)
            else:
                p = (0.0, self.round - u)
            found.append((math.hypot(p[0] - x, p[1] - y), *p))
        return min(found, default=None)


def _spread(gap: float) -> float:
    """How far off somebody may be after so many seconds unseen, feet each way."""
    q = math.exp(-gap / _TURN)
    grown = (_SPEED * _TURN) ** 2 * max(0.0, 2 * gap / _TURN - 3 + 4 * q - q * q)
    return min(38.0, math.sqrt(_WOBBLE**2 + grown))


def _lost(away: Floats, gap: Floats) -> Floats:
    """The cost of being lost so long and found so far from the line, squared feet."""
    q = np.exp(-gap / _TURN)
    grown = (_SPEED * _TURN) ** 2 * np.maximum(0.0, 2 * gap / _TURN - 3 + 4 * q - q * q)
    s = np.minimum(38.0, np.sqrt(_WOBBLE**2 + grown))
    far = np.clip(2.5 * s, _LOOSE, 45.0)
    near = (1 - _FAR) * np.exp(-away / (2 * s * s)) / (s * s)
    near += _FAR * np.exp(-away / (2 * far * far)) / (far * far)
    long = _SHARE / _SHORT * np.exp(-gap / _SHORT) + (1 - _SHARE) / _LONG * np.exp(-gap / _LONG)
    return np.asarray(-np.log(near / (2 * math.pi) * long + 1e-30))


def _velocity(p: Piece, last: bool) -> tuple[float, float]:
    """Feet a second at one end, from half a second."""
    k = min(6, len(p.x))
    if k < 3:
        return 0.0, 0.0
    s = slice(len(p.x) - k, None) if last else slice(0, k)
    t = np.arange(k) - (k - 1) / 2
    d = (t * t).sum() / RATE
    u, v = float((t * p.x[s]).sum() / d), float((t * p.y[s]).sum() / d)
    slow = min(1.0, 25 / max(1e-9, math.hypot(u, v)))
    return u * slow, v * slow


def _steady(w: Walk) -> list[tuple[int, int]]:
    """The stretches of a path that have a place and no step nobody can skate."""
    good = np.array([h != "-" for h in w.how])
    for i in np.flatnonzero(np.hypot(np.diff(w.x), np.diff(w.y)) > STEP - 0.2).tolist():
        good[max(0, i - 2) : i + 4] = False
    edge = np.flatnonzero(np.diff(np.concatenate([[0], good.astype(int), [0]]))).tolist()
    pairs = zip(edge[::2], edge[1::2], strict=True)
    return [(a, b) for a, b in pairs if b - a >= 3 or b - a == len(good)]


class Change(NamedTuple):
    """Two sure looks on one path that name two people, and nobody was seen to meet between."""

    walk: int
    after: int  # The last reading of the one, the first of the other.
    before: int


def _changes(walks: list[Walk], meetings: list[Meeting]) -> tuple[list[Change], list[Meeting]]:
    """Paths that changed hands unseen, and where that most likely was: beside the nearest one."""
    seen: dict[int, list[int]] = defaultdict(list)
    for met in meetings:
        for path in (met.a, met.b):
            seen[path].append((met.first + met.last) // 2)
    changes, more = [], []
    for k, w in enumerate(walks):
        for one, two in pairwise(b for b in bursts(w.reads) if b.sure >= _PART):
            a, b = one.reads[-1][0], two.reads[0][0]
            if one.number == two.number or any(a <= m <= b for m in seen[w.id]):
                continue
            changes.append(Change(k, a, b))
            best, middle = (_BESIDE, w.id), (a + b) // 2
            for q in walks:
                # A number may be read where the path itself has no place yet, or none any more.
                low = max(a, w.on, q.on)
                high = min(b, w.on + len(w.x) - 1, q.on + len(q.x) - 1)
                if q is w or high < low:
                    continue
                here, there = (
                    slice(low - w.on, high + 1 - w.on),
                    slice(low - q.on, high + 1 - q.on),
                )
                away = np.hypot(w.x[here] - q.x[there], w.y[here] - q.y[there])
                if (float(away.min()), q.id) < best:
                    best, middle = (float(away.min()), q.id), low + int(away.argmin())
            more.append(Meeting(w.id, best[1], middle, middle))
    return changes, more


def _pieces(walks: list[Walk], meetings: Iterable[Meeting], film: Film) -> list[Piece]:
    """Paths parted where two of them met: only there may they have traded skaters.
    And at every break of the film: who is after one is known from what is read after it."""
    index = {w.id: k for k, w in enumerate(walks)}
    at: dict[int, list[int]] = defaultdict(list)
    for met in meetings:
        for path in {met.a, met.b}:
            if path in index:
                at[index[path]].append((met.first + met.last) // 2)
    pieces = []
    for k, w in enumerate(walks):
        for (low, high), (first, last) in product(
            _steady(w), zip(film.first, film.last, strict=True)
        ):
            start, end = max(w.on + low, first), min(w.on + high, last + 1)
            if start >= end:
                continue
            cuts = [start]
            for m in sorted(at[k]):
                if m - cuts[-1] >= 6 and end - m >= 6:
                    cuts.append(m)
            for a, b in pairwise([*cuts, end]):
                s = slice(a - w.on, b - w.on)
                reads = [r for r in w.reads if a <= r[0] < b]
                pieces.append(Piece(k, a, b - 1, w.x[s], w.y[s], w.how[s], reads))
    return sorted(pieces, key=lambda p: (p.on, p.walk))


type _Plan = tuple[float, float, float, tuple[int, int] | None]


def _mix(v: NDArray[np.uint64]) -> NDArray[np.uint64]:
    """Whole numbers scattered evenly (splitmix64): the same dice on every machine."""
    v = v + np.uint64(0x9E3779B97F4A7C15)
    v = (v ^ (v >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
    v = (v ^ (v >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
    return v ^ (v >> np.uint64(31))


def _top(group: list[int], k: int) -> int:
    """The one that stands for all of k's group."""
    while group[k] != k:
        group[k] = group[group[k]]
        k = group[k]
    return k


class _Net:
    """Every way the pieces may follow each other, each with its cost.

    A chain of pieces is a shift. Its cost is that of its links, of where it
    begins and ends, and of one person having the sides and numbers read in it.
    The cheapest chains are looked for by changing one link at a time; then the
    same changes, made as often as they are likely, tell how sure each piece is.
    One such search stays near the answer it fell into and is sure of it, so there
    are several, and how sure a piece is comes from all of them together.
    """

    def __init__(
        self,
        walks: list[Walk],
        pieces: list[Piece],
        row: Row,
        doors: Doors,
        film: Film,
        seed: int,
    ) -> None:
        self.pieces, self.row, self.size = pieces, row, len(pieces)
        size = self.size
        sides = [_of_side(w, row) for w in walks]
        if all(w.side is None for w in walks):  # Nobody told us any, so it means nothing.
            sides = [np.zeros(len(row.ids))] * len(walks)
        evidence = []
        for p in pieces:
            w = walks[p.walk]
            # The side is one judgment a path, so a short piece of it says less.
            part = min(1.0, max(len(p.x) / len(w.x), len(p.x) / RATE / 5))
            evidence.append(_of_reads(p.reads, w.closed, row) + part * sides[p.walk])
        self.raw = np.array(evidence).reshape(size, len(row.ids))
        self.evidence = self.raw
        self.begin, self.end = [], []
        for p in pieces:
            side = walks[p.walk].side
            on = doors.like(side, p.x[0], p.y[0])
            off = doors.like(side, p.x[-1], p.y[-1])
            self.begin.append(0.0 if film.begins(p.on, 3) else -math.log(_DOOR * on + _GUESS))
            self.end.append(0.0 if film.ends(p.off, 4) else -math.log(_LOST + 0.79 * off))
        self.cost: list[dict[int, float]] = [{} for _ in range(size)]
        if size:
            self._ways(walks, film)
            self._thin()
        self.next, self.back = [-1] * size, [-1] * size
        self.head, self.tail = self.evidence.copy(), self.evidence.copy()
        self.mark = [object() for _ in range(size)]
        self.value = [self.name(v) for v in self.evidence]
        self.known: dict[tuple[int, int, int], tuple[object, object, float, _Plan | None]] = {}
        self.links = [(i, j) for i in range(size) for j in self.cost[i]]
        self.last = np.zeros(len(self.links))
        self.turn, self.hurried = 0, False
        # Each link has dice of its own, so a change in one place moves no throw in another.
        own = np.array([(walks[p.walk].id, p.on) for p in pieces], np.uint64).reshape(size, 2)
        one = _mix(_mix(own[:, 0]) + own[:, 1])
        ends = np.array(self.links, np.int64).reshape(-1, 2)
        self.dice = _mix(_mix(one[ends[:, 0]] + np.uint64(seed)) + one[ends[:, 1]])
        for i, p in enumerate(pieces):  # To begin with, every path as it stands.
            for j in sorted(self.cost[i]):
                if pieces[j].walk == p.walk and self.next[i] < 0 and self.back[j] < 0:
                    self.next[i], self.back[j] = j, i
        self._refresh()

    def _ways(self, walks: list[Walk], film: Film) -> None:
        pieces = self.pieces
        code = {None: 0, "a": 1, "b": 2}
        on = np.array([p.on for p in pieces])
        x, y = np.array([p.x[0] for p in pieces]), np.array([p.y[0] for p in pieces])
        away = np.array([_velocity(p, True) for p in pieces])
        come = np.array([_velocity(p, False) for p in pieces])
        size = np.array([len(p.x) for p in pieces])
        path = np.array([p.walk for p in pieces])
        side = np.array([code[walks[p.walk].side] for p in pieces])
        goal = np.array([walks[p.walk].kind == "goalie" for p in pieces])
        inside = np.array([p.on > walks[p.walk].on for p in pieces])
        begin = np.array(self.begin)
        for i, p in enumerate(pieces):
            most = min(p.off + int(RATE * _LONGEST), film.last[film.stretch(p.off)])
            low, high = np.searchsorted(on, [p.off, most], "right")
            j = np.arange(low, high)
            gap = (on[j] - p.off) / RATE
            dx, dy = x[j] - p.x[-1], y[j] - p.y[-1]
            own = path[j] == p.walk
            goes = own & (on[j] == p.off + 1)
            reach = (np.abs(dx) <= 5 + 25 * gap) & (np.abs(dy) <= 5 + 25 * gap)
            ok = goes | (reach & (~own | (on[j] <= p.off + 4 * RATE)))
            j, gap, dx, dy, goes = j[ok], gap[ok], dx[ok], dy[ok], goes[ok]
            if not len(j):
                continue
            # Nobody turns on the spot.
            veer = np.minimum(6.0, ((away[i] - come[j]) ** 2).sum(1) / (2 * _VEER**2))
            veer[(size[j] < 6) | (size[i] < 6)] = 1.0
            w = walks[p.walk]
            met = ~goes & (gap <= 0.6) & (inside[j] | (p.off < w.on + len(w.x) - 1))
            same = (side[j] == side[i]) | (side[j] == 0) | (side[i] == 0)
            trade = _KEEP + np.where(same, _TRADE, _OTHER) / 2 + (dx * dx + dy * dy) / 50 + veer
            glide = 0.8 * (1 - np.exp(-gap / 0.8)) / 2
            u = dx - (away[i, 0] + come[j, 0]) * glide
            v = dy - (away[i, 1] + come[j, 1]) * glide
            cost = np.where(goes, _KEEP + veer, np.where(met, trade, _lost(u * u + v * v, gap)))
            cost = cost + 3.0 * ((goal[j] != goal[i]) & ~goes)
            if not film.ends(p.off, 4):
                cost = cost - math.log(max(0.05, 1 - math.exp(-self.end[i])))
            good = goes | (cost < self.end[i] + begin[j] + 5)
            self.cost[i] = dict(zip(j[good].tolist(), cost[good].tolist(), strict=True))

    def _thin(self) -> None:
        """Only ways that stand a chance, for their end and for their start."""
        real = np.array([n is not None for _, n in self.row.ids])
        best = self.raw - self.raw.min(1, keepdims=True)
        top = [int((e * real).argmax()) if (e * real).max() > 1 else -1 for e in best]

        def near(ways: list[tuple[float, int]], me: int) -> set[int]:
            ways = sorted(ways)
            out = {j for c, j in ways[:_MOST] if c <= ways[0][0] + _WIDE}
            if top[me] >= 0:  # And a few of the same number from farther off.
                out.update([j for _, j in ways if top[j] == top[me]][:3])
            return out

        came: list[list[tuple[float, int]]] = [[] for _ in range(self.size)]
        for i, ways in enumerate(self.cost):
            for j, c in ways.items():
                came[j].append((c, i))
        good = [near(ways, j) if ways else set() for j, ways in enumerate(came)]
        for i, ways in enumerate(self.cost):
            if not ways:
                continue
            keep, p = near([(c, j) for j, c in ways.items()], i), self.pieces[i]
            self.cost[i] = {
                j: c
                for j, c in ways.items()
                if (j in keep and i in good[j])
                or (self.pieces[j].walk == p.walk and self.pieces[j].on == p.off + 1)
            }

    def name(self, v: Floats) -> float:
        """The cost of all this being one person."""
        return -float(np.logaddexp.reduce(v + self.row.prior))

    def chain(self, k: int) -> list[int]:
        while self.back[k] >= 0:
            k = self.back[k]
        out = [k]
        while self.next[out[-1]] >= 0:
            out.append(self.next[out[-1]])
        return out

    def chains(self) -> list[list[int]]:
        return [self.chain(k) for k in range(self.size) if self.back[k] < 0]

    def parted(self, chain: list[int]) -> list[list[int]]:
        """A chain in the people its readings name, cut where they part best.

        Only where the readings of either side are enough to carry its own number."""
        so_far = np.cumsum(self.raw[chain], 0)
        whole = self.name(so_far[-1])
        gains = [
            (whole - self.name(v) - self.name(so_far[-1] - v), k)
            for k, v in enumerate(so_far[:-1], 1)
        ]
        for _, k in sorted((g for g in gains if g[0] >= _CUT), reverse=True):
            one, two = self._read(chain[:k]), self._read(chain[k:])
            if None not in (one, two) and one != two:
                return [*self.parted(chain[:k]), *self.parted(chain[k:])]
        return [chain]

    def _read(self, chain: list[int]) -> int | None:
        """The number of these pieces, where their readings are enough to carry it."""
        number = self.row.ids[int((self.raw[chain].sum(0) + self.row.prior).argmax())][1]
        if number is None:
            return None
        shown = _shown([r for p in chain for r in self.pieces[p].reads], number)
        return number if enough(v for _, v in shown) else None

    def _renew(self, k: int, value: float | None = None) -> None:
        chain = self.chain(k)
        for order, sums in ((chain, self.head), (chain[::-1], self.tail)):
            so_far = np.zeros(self.evidence.shape[1])
            for p in order:
                so_far = so_far + self.evidence[p]
                sums[p] = so_far
        value = self.name(self.head[chain[-1]]) if value is None else value
        mark = object()
        for p in chain:
            self.value[p], self.mark[p] = value, mark

    def _refresh(self) -> None:
        for k in range(self.size):
            if self.back[k] < 0:
                self._renew(k)

    def _move(self, i: int, j: int, heat: float, choice: float, luck: float) -> float:
        """Tie the end i to the start j, or let them go. Whoever they leave may take each other."""
        after, before = self.next, self.back
        if after[i] == j:
            way = 0
        elif after[i] < 0 or before[j] < 0 or choice < 0.08:
            way = 1
        else:  # Trade, or trade and trade back at their next meeting.
            way = 2 if choice < 0.632 else 3
        known = self.known.get((i, j, way))
        if known and known[0] is self.mark[i] and known[1] is self.mark[j]:
            more, plan = known[2], known[3]
        else:
            more, plan = self._weigh(i, j, way)
            self.known[i, j, way] = (self.mark[i], self.mark[j], more, plan)
        if plan is None:
            return 99.0
        if more > 0 and luck >= math.exp(-more / heat):
            return more
        a, b = after[i], before[j]
        first, second, third, again = plan
        if way == 0:
            after[i] = before[j] = -1
            self._renew(i, first)
            self._renew(j, second)
            return 0.0
        if a >= 0:
            before[a] = -1
        if b >= 0:
            after[b] = -1
        after[i], before[j] = j, i
        if way >= 2:
            after[b], before[a] = a, b
        if again:
            u, v = again
            x, y = after[u], after[v]
            after[u], before[y] = y, u
            after[v], before[x] = x, v
        self._renew(i, first)
        if b >= 0:
            self._renew(b, second)
        if a >= 0 and way == 1:
            self._renew(a, third)
        return 0.0

    def _weigh(self, i: int, j: int, way: int) -> tuple[float, _Plan | None]:
        """What a change costs, and the new costs of the chains it touches."""
        cost, name, head, tail = self.cost, self.name, self.head, self.tail
        a, b = self.next[i], self.back[j]
        if way == 0:
            first, second = name(head[i]), name(tail[j])
            more = self.end[i] + self.begin[j] - cost[i][j] + first + second - self.value[i]
            return more, (first, second, 0.0, None)
        more = cost[i][j] - self.value[i] - self.value[j]
        more -= cost[i][a] if a >= 0 else self.end[i]
        more -= cost[b][j] if b >= 0 else self.begin[j]
        if way == 1:
            first, second, third = name(head[i] + tail[j]), 0.0, 0.0
            if b >= 0:
                second = name(head[b])
                more += self.end[b]
            if a >= 0:
                third = name(tail[a])
                more += self.begin[a]
            return more + first + second + third, (first, second, third, None)
        back = cost[b].get(a)
        if back is None:
            return 0.0, None
        if way == 2:
            first, second = name(head[i] + tail[j]), name(head[b] + tail[a])
            return more + back + first + second, (first, second, 0.0, None)
        u, v = j, a
        for _ in range(24):
            x, y = self.next[u], self.next[v]
            if x < 0 or y < 0:
                break
            c, d = cost[u].get(y), cost[v].get(x)
            if c is not None and d is not None:
                first = name(head[i] + tail[j] - tail[x] + tail[y])
                second = name(head[b] + tail[a] - tail[y] + tail[x])
                more += back + c + d - cost[u][x] - cost[v][y]
                return more + first + second, (first, second, 0.0, (u, v))
            if self.pieces[x].on <= self.pieces[y].on:
                u = x
            else:
                v = y
        return 0.0, None

    def _sweep(self, heat: float) -> None:
        """Every link once, in another order. What stands no chance is asked only now and then."""
        self.turn += 1
        k = np.arange(len(self.links))
        if self.turn % 6 != 1:
            k = np.flatnonzero(self.last < 7 * heat + 2)
        order, choice, luck = (
            (_mix(self.dice[k] + np.uint64(3 * self.turn + n)) >> np.uint64(11)) * 2.0**-53
            for n in range(3)
        )
        first = np.argsort(k + order * 200, kind="stable")
        some = zip(*(v[first].tolist() for v in (k, choice, luck)), strict=True)
        for q, way, fate in some:
            i, j = self.links[q]
            self.last[q] = self._move(i, j, heat, way, fate)

    def _cool(self, sweeps: int, hot: float) -> None:
        for s in range(sweeps):
            self._sweep(max(0.15, hot * (1 - s / (0.85 * sweeps))))

    def _look(self, looks: int, burn: int) -> tuple[Floats, list[NDArray[np.int64]]]:
        """How often each piece is each person, and the links at every look."""
        who, backs = np.zeros_like(self.evidence), []
        for s in range(looks + burn):
            self._sweep(1.0)
            if s < burn or (s - burn) % 2:
                continue
            full = self.head + self.tail - self.evidence + self.row.prior
            q = np.exp(full - full.max(1, keepdims=True))
            who += q / q.sum(1, keepdims=True)
            backs.append(np.array(self.back))
        return who / len(backs), backs

    def _apart(self) -> list[list[tuple[int, float]]]:
        """For each piece the others on the ice at the same time, and how much of two seconds."""
        out: list[list[tuple[int, float]]] = [[] for _ in range(self.size)]
        live: list[int] = []
        for k, p in enumerate(self.pieces):
            live = [q for q in live if self.pieces[q].off >= p.on + 5]
            for q in live:
                both = min(p.off, self.pieces[q].off) - p.on
                if both >= 5 and self.pieces[q].walk != p.walk:
                    out[k].append((q, min(1.0, both / 20)))
                    out[q].append((k, min(1.0, both / 20)))
            live.append(k)
        return out

    def _costs(self) -> tuple[list[int], list[float]]:
        """For each piece the first one of its chain, and what the chains cost that begin here."""
        first, cost = list(range(self.size)), [0.0] * self.size
        for k in range(self.size):  # Links only go forward in time.
            i, j = self.back[k], self.next[k]
            first[k] = k if i < 0 else first[i]
            cost[first[k]] += self.begin[k] + self.value[k] if i < 0 else self.cost[i][k]
            cost[first[k]] += self.end[k] if j < 0 else 0.0
        return first, cost

    def _best(self, found: list[tuple[list[int], list[int]]]) -> None:
        """Of several answers the cheaper one, place by place.

        Chains that share pieces are compared together: what one group costs says
        nothing of another. Of two that cost the same the earlier answer stays."""
        self.next, self.back = map(list, found[0])
        self._refresh()
        for after, before in found[1:]:
            mine, (one, was) = (self.next, self.back), self._costs()
            self.next, self.back = list(after), list(before)
            self._refresh()
            two, now = self._costs()
            group = list(range(2 * self.size))  # The chains of the one, then of the other.

            for a, b in zip(one, two, strict=True):
                group[_top(group, a)] = _top(group, b + self.size)
            more: dict[int, float] = defaultdict(float)
            for k in range(self.size):
                more[_top(group, k)] -= was[k]
                more[_top(group, k + self.size)] += now[k]
            for k in range(self.size):
                if more[_top(group, one[k])] >= -1e-6:
                    self.next[k], self.back[k] = mine[0][k], mine[1][k]
            self._refresh()

    def solve(self) -> tuple[list[list[int]], Floats, Floats]:
        """The chains, how sure each piece is of each name, and of its own chain."""
        if not self.size:
            return [], self.raw, np.zeros(0)
        apart = self._apart()
        real = np.array([n is not None for _, n in self.row.ids])
        sweeps = _SWEEPS + _SWEEPS // 2 + _ROUNDS * (_LOOKS // 3) + _LOOKS + (_ROUNDS + 1) * _BURN
        pace = min(1.0, _LIMIT / max(1, _RUNS * sweeps * len(self.links)))
        self.hurried = pace < 1  # Then the chains stand, and none of their numbers is sure.
        cool, last, short, long, burn = (
            max(1, int(n * pace)) for n in (_SWEEPS, _SWEEPS // 2, _LOOKS // 3, _LOOKS, _BURN)
        )
        runs = [(self.next, self.back, self.last)] * _RUNS

        def each[T](work: Callable[[], T]) -> list[T]:
            """The same work in every search, each from where it stood and with other dice."""
            out = []
            for n, (after, before, asked) in enumerate(runs):
                self.next, self.back, self.last = list(after), list(before), asked.copy()
                self._refresh()
                out.append(work())
                runs[n] = self.next, self.back, self.last
            return out

        each(lambda: self._cool(cool, 2.5))
        for _ in range(_ROUNDS):
            # Nobody is in two places: a number seen elsewhere then is less likely here.
            who = np.mean([w for w, _ in each(lambda: self._look(short, burn))], 0)
            less = np.zeros_like(self.raw)
            for k, others in enumerate(apart):
                if others:
                    part = np.array([both for _, both in others])[:, None]
                    most = (who[[q for q, _ in others]] * part).max(0)
                    much = min(1.0, len(self.pieces[k].x) / _APART) * _ALONE
                    less[k] = np.log(np.maximum(0.03, 1 - most)) * real * much
            self.evidence = self.raw + less
        each(lambda: self._cool(last, 1.5))
        self._best([(a, b) for a, b, _ in runs])
        chains = self.chains()
        now = np.array(self.back)
        looks = each(lambda: self._look(long, burn))
        backs = [b for _, some in looks for b in some]
        self.held = np.mean([b == now for b in backs], 0)
        anchor = np.empty(self.size, np.int64)
        for chain in chains:
            anchor[chain] = max(chain, key=lambda k: len(self.pieces[k].x))
        same = np.zeros(self.size)
        for back in backs:
            first = np.arange(self.size)
            for k in np.flatnonzero(back >= 0).tolist():  # Links only go forward in time.
                first[k] = first[back[k]]
            same += first == first[anchor]
        return chains, np.mean([w for w, _ in looks], 0), same / len(backs)


# ---- From chains to shifts -----------------------------------------------------

type _Bridge = tuple[Floats, Floats, int]


def _bridge(p: Piece, q: Piece, length: float, width: float, used: int = 0) -> _Bridge | None:
    """The likely way from one piece to the next, and how many moments of each give way to it.

    `used` moments at the start of p already gave way to the one before.

    None: nobody can have skated it.
    """
    gone, most = 0, min(len(p.x) - used, len(q.x), 25) - 1
    while True:
        ax, ay, bx, by = p.x[-1 - gone], p.y[-1 - gone], q.x[gone], q.y[gone]
        n = q.on - p.off - 1 + 2 * gone
        if math.hypot(bx - ax, by - ay) <= (STEP - 0.3) * (n + 1):
            break
        gone += 1
        if gone >= most:
            return None
    f = np.arange(1, n + 1) / (n + 1)
    long = (n + 1) / RATE
    bend = min(long, 1.2)  # Over a long way only the first and last second bend it.
    (u, v), (s, t) = _velocity(p, True), _velocity(q, False)
    near, off = 2 * f**3 - 3 * f**2 + 1, f**3 - 2 * f**2 + f
    far, into = 3 * f**2 - 2 * f**3, f**3 - f**2
    x = np.clip(near * ax + off * u * bend + far * bx + into * s * bend, 0, length)
    y = np.clip(near * ay + off * v * bend + far * by + into * t * bend, -1, width)
    dx, dy = np.diff(np.array([ax, *x, bx])), np.diff(np.array([ay, *y, by]))
    if n and np.hypot(dx, dy).max() > STEP:
        x, y = ax + (bx - ax) * f, ay + (by - ay) * f
    return x, y, gone


def _whole(chain: list[int], pieces: list[Piece], length: float, width: float) -> list[list[int]]:
    """A chain in the parts somebody can have skated."""
    out, used = [[chain[0]]], 0
    for i, j in pairwise(chain):
        made = _bridge(pieces[i], pieces[j], length, width, used)
        used = made[2] if made else 0
        if made is None:
            out.append([j])
        else:
            out[-1].append(j)
    return out


def _part(p: Piece, a: int, b: int) -> Piece:
    reads = [r for r in p.reads if p.on + a <= r[0] < p.on + b]
    return Piece(p.walk, p.on + a, p.on + b - 1, p.x[a:b], p.y[a:b], p.how[a:b], reads)


def _trim(
    some: list[Piece], chain: list[int], doors: Doors, side: Side
) -> tuple[list[Piece], list[int]]:
    """Without the time at the open door: two seconds of it stay, the rest is the bench."""
    some, chain = list(some), list(chain)

    def out(p: Piece) -> NDArray[np.bool_]:
        spots = zip(p.x.tolist(), p.y.tolist(), strict=True)
        return np.array([doors.boards(x, y) > 6 or doors.like(side, x, y) < 0.3 for x, y in spots])

    while len(some) > 1 and not out(some[0]).any():
        some, chain = some[1:], chain[1:]
    while len(some) > 1 and not out(some[-1]).any():
        some, chain = some[:-1], chain[:-1]
    last = np.flatnonzero(out(some[-1]))
    if len(last) and last[-1] + 21 < len(some[-1].x):
        some[-1] = _part(some[-1], 0, int(last[-1]) + 21)
    first = np.flatnonzero(out(some[0]))
    if len(first) and first[0] - 20 > 0:
        some[0] = _part(some[0], int(first[0]) - 20, len(some[0].x))
    return some, chain


def _runs(moments: Iterable[int]) -> list[tuple[int, int]]:
    """First and last of those that follow each other."""
    out: list[list[int]] = []
    for m in moments:
        if out and out[-1][1] == m - 1:
            out[-1][1] = m
        else:
            out.append([m, m])
    return [(a, b) for a, b in out]


def _logit(p: Floats | float) -> Floats:
    q = np.clip(p, 0.003, 0.997)
    return np.asarray(np.log(q / (1 - q)))


# Of 1, the solver's chance, seconds, meetings, the place, the nearest reading over
# its joins, the one on the other side, and all readings of the shift.
_SURE_NUMBER = (1.043, 0.595, -0.358, -0.088, 0.584, -0.023, 0.369, 0.04)
_SURE_NONE = (0.654, 0.191, 0.515, -0.279, 0.592, 0.0, 0.0, 0.0)


def honest(
    numbered: bool,
    chance: Floats,
    away: Floats,
    met: Floats,
    near: Floats,
    sight: Floats,
    whole: float,
) -> Floats:
    """How often such a moment is right: the same person, within ten feet of the place.

    From the solver's chance, the seconds to the nearest reading of the number,
    the meetings since, how sure the place is, and what the readings on both
    sides are worth over the joins up to them. Fitted on drawn skaters. It is
    never 1: a reading may be wrong.
    """
    w = _SURE_NUMBER if numbered else _SURE_NONE
    return np.asarray(1 / (1 + np.exp(-looked_at(chance, away, met, near, sight, whole) @ w)))


def looked_at(
    chance: Floats, away: Floats, met: Floats, near: Floats, sight: Floats, whole: float
) -> Floats:
    """What the confidence is worked out from, a row for each moment."""
    return np.stack(
        [
            np.ones(len(chance)),
            _logit(chance),
            np.log1p(away),
            np.log1p(met),
            np.log(near / (1 - near)) - math.log(0.995 / 0.005),
            _logit(sight[:, 0]),
            np.maximum(0, _logit(sight[:, 2])) * np.exp(-sight[:, 1] / 10),
            np.full(len(chance), float(_logit(min(whole, 0.99)))),
        ],
        1,
    )


def _near(gap: float) -> float:
    """The chance of standing within ten feet of the place."""
    return min(0.995, max(0.02, 1 - math.exp(-100 / (2 * _spread(gap) ** 2))))


@dataclass
class _Drawn:
    """One shift while it is put together."""

    side: Side
    number: int | None
    some: list[Piece]
    chance: list[float]
    held: list[float]  # How sure each piece is to follow the one before it.
    way: dict[int, tuple[float, float, float, float]] = field(default_factory=dict)
    own: set[int] = field(default_factory=set)  # Moments with a place on a path.
    shaky: set[int] = field(default_factory=set)  # Moments nobody is judged on.

    def doubt(self) -> None:
        """From a sure look at another number to the next reading of their own nobody is judged,
        nor before it where they had not been read yet: it may be somebody else there."""
        own = self.proof()[0].tolist()
        for b in bursts(r for p in self.some for r in p.reads):
            if b.number != self.number and b.sure >= _SECOND:
                first = b.first - _CLOSE if own[0] < b.first else min(self.way)
                after = bisect_right(own, b.last)
                last = own[after] - 1 if after < len(own) else max(self.way)
                self.shaky.update(range(first, max(last, b.last + _CLOSE) + 1))

    def draw(self, length: float, width: float) -> None:
        for p, chance in zip(self.some, self.chance, strict=True):
            seen = [k for k, h in enumerate(p.how) if h == "s"] or [0]
            for k, h in enumerate(p.how):
                near = 0.995
                if h == "f":
                    j = bisect_right(seen, k)
                    near = _near(min(abs(k - s) for s in seen[max(0, j - 1) : j + 1]) / RATE)
                self.way[p.on + k] = (float(p.x[k]), float(p.y[k]), near, chance)
                self.own.add(p.on + k)
        used = 0
        for i in range(1, len(self.some)):
            p, q = self.some[i - 1], self.some[i]
            made = _bridge(p, q, length, width, used)
            if made is None:  # Trimming never makes a way longer.
                raise ValueError("A shift nobody can skate")
            x, y, gone = made
            used = gone
            chance = min(self.chance[i - 1], self.chance[i])
            for k in range(len(x)):
                a, b = _spread((k + 1) / RATE), _spread((len(x) - k) / RATE)
                s = a * b / math.hypot(a, b)
                near = min(0.995, max(0.02, 1 - math.exp(-100 / (2 * s * s))))
                m = p.off - gone + 1 + k
                self.way[m] = (float(x[k]), float(y[k]), near, chance)
                self.own.discard(m)

    def lead(
        self, doors: Doors, film: Film, busy: list[tuple[int, int]], cut: tuple[bool, bool]
    ) -> None:
        """Met or lost in open ice: the straight way from the likely door, or to it.

        Not where the shift was cut there: whoever it is came and went some other way."""
        for p, at, step in ((self.some[0], 0, -1), (self.some[-1], -1, 1)):
            if cut[at]:
                continue
            x, y = float(p.x[at]), float(p.y[at])
            m = p.off if at else p.on
            edge = film.ends(m, RATE + 1) if at else film.begins(m, RATE)
            if edge or doors.like(self.side, x, y) > 0.3:
                continue
            door = doors.nearest(self.side, x, y)
            if door is None:
                continue
            long = max(2.0, door[0] / 10 * RATE)  # Ten feet a second.
            for i in range(1, round(long) + 1):
                k = m + step * i
                if (
                    k < 0
                    or k > film.last[-1]
                    or film.stretch(k) != film.stretch(m)
                    or any(a - 1 <= k <= b + 1 for a, b in busy)
                ):
                    break
                f = i / long
                place = (x + (door[1] - x) * f, y + (door[2] - y) * f)
                self.way[k] = (*place, _near(i / RATE), self.chance[at] * 0.9)

    def proof(self) -> tuple[NDArray[np.int64], Floats, float]:
        """The moments of this number's readings, how sure the look of each is, and all together."""
        looks = _shown([r for p in self.some for r in p.reads], self.number or 0)
        whole = min(together([v for _, v in looks]), _most(looks))
        at = [(r[0], v) for some, v in looks for r in some]
        if any(v >= 0.5 for _, v in at):
            at = [(m, v) for m, v in at if v >= 0.5]
        at.sort()
        return (
            np.array([m for m, _ in at]),
            np.array([v for _, v in at]),
            whole,
        )

    def sure(self) -> list[int]:
        """From the readings on both sides of a moment and from the joins up to them."""
        moments = np.arange(min(self.way), max(self.way) + 1)
        way = np.array([self.way[m][2:] for m in moments.tolist()])
        if self.number is None:
            most = max(self.some, key=lambda p: len(p.x))
            good, said, whole = (
                np.array([(most.on + most.off) // 2]),
                np.array([0.95]),
                0.5,
            )
        else:
            good, said, whole = self.proof()
        cuts = np.array([p.on for p in self.some[1:]])
        tied = np.concatenate([[0.0], np.cumsum(np.log(np.clip(self.held[1:], 0.02, 0.995)))])
        here, there = (
            np.searchsorted(cuts, moments, "right"),
            np.searchsorted(cuts, good, "right"),
        )
        k = np.searchsorted(good, moments, "right")
        sides = []
        for at, any_ in (
            (np.maximum(k - 1, 0), k > 0),
            (np.minimum(k, len(good) - 1), k < len(good)),
        ):
            away = np.where(any_, np.abs(moments - good[at]) / RATE, 1e4)
            holds = np.where(any_, said[at] * np.exp(-np.abs(tied[here] - tied[there[at]])), 0.0)
            sides.append((away, holds, np.abs(here - there[at])))
        (a, u, r), (b, v, q) = sides
        first = a <= b
        told = honest(
            self.number is not None,
            way[:, 1],
            np.where(first, a, b),
            np.where(first, r, q).astype(float),
            way[:, 0],
            np.stack([np.where(first, u, v), np.where(first, b, a), np.where(first, v, u)], 1),
            whole,
        )
        # Never surer than the readings behind it are together.
        most = 99 if self.number is None else min(99, math.floor(100 * whole))
        out = [min(most, round(100 * v)) for v in told.tolist()]
        return [
            min(v, HIM - 1) if m in self.shaky else v
            for m, v in zip(moments.tolist(), out, strict=True)
        ]

    def parts(self, walks: list[Walk]) -> list[list[int]]:
        """Path, first and last moment. Stretches of one path that touch are one."""
        out: list[list[int]] = []
        for p in self.some:
            id = walks[p.walk].id
            for a, b in _runs(m for m in range(p.on, p.off + 1) if m in self.own):
                if out and out[-1][0] == id and out[-1][2] == a - 1:
                    out[-1][2] = b
                else:
                    out.append([id, a, b])
        return out

    def fill(self) -> list[Fill]:
        """The way where no path has a place. Tenths of a foot, the first whole, then steps."""
        gaps: list[Fill] = []
        for a, b in _runs(m for m in range(min(self.way), max(self.way) + 1) if m not in self.own):
            x, y = ([round(self.way[m][k] * 10) for m in range(a, b + 1)] for k in (0, 1))
            steps = [[v[0], *(q - p for p, q in pairwise(v))] for v in (x, y)]
            gaps.append({"from": a, "x": steps[0], "y": steps[1]})
        return gaps


type _Busy = dict[int, list[tuple[Side, int, int]]]


def _free(busy: _Busy, name: Name, on: int, off: int) -> bool:
    """Nobody of this side has the number then. A side nobody knows may be any."""
    side, number = name
    return number is None or not any(
        on <= b and a <= off and (s == side or None in (s, side)) for s, a, b in busy[number]
    )


def _names(
    chains: list[list[int]], net: _Net, walks: list[Walk], who: Floats
) -> tuple[list[list[int]], list[tuple[Name, int]], _Busy]:
    """The chains with side, number and its place in the list. At one moment a number stands on
    one player of a side: the one it is surest on. Another who has it only before or after is
    cut there."""
    row, pieces = net.row, net.pieces
    best = [int((net.raw[c].sum(0) + row.prior).argmax()) for c in chains]
    proof = [
        sum(float(who[p, b]) * len(pieces[p].x) for p in c)
        for c, b in zip(chains, best, strict=True)
    ]
    busy: _Busy = defaultdict(list)
    parts: list[list[int]] = []
    names: list[tuple[Name, int]] = []
    for k in sorted(range(len(chains)), key=lambda k: -proof[k]):
        side, number = row.ids[best[k]]
        if all(walks[pieces[p].walk].side is None for p in chains[k]):
            side = None  # A guess is not a side.
        me: Name = (side, number)
        runs: list[tuple[list[int], bool]] = []  # And whether the number is theirs.
        spans: list[tuple[list[int], bool]] = []
        for p in chains[k]:
            free = _free(busy, me, pieces[p].on, pieces[p].off)
            if spans and spans[-1][1] == free:
                before = pieces[spans[-1][0][-1]].on  # Nor may another have it in the gap.
                if not free or _free(busy, me, before, pieces[p].off):
                    spans[-1][0].append(p)
                    continue
            spans.append(([p], free))
        for run, free in spans:
            read = _shown([r for p in run for r in pieces[p].reads], number or 0)
            least = ENOUGH / 100 if len(run) == len(chains[k]) else _AFTER
            runs.append((run, free and together(v for _, v in read) >= least))
        if number is None or not any(mine for _, mine in runs):
            runs = [(chains[k], False)]
        for run, mine in runs:
            if mine and number is not None:
                busy[number].append((side, pieces[run[0]].on, pieces[run[-1]].off))
            parts.append(run)
            names.append((me if mine else (side, None), best[k]))
    return parts, names, busy


def _doubt(of: dict[int, _Drawn], pieces: list[Piece], changes: list[Change]) -> None:
    """Where a path goes on with somebody else nobody is judged: not close to that moment,
    and not from the last reading of the one to the first of the other where nobody saw it."""
    walks: dict[int, list[int]] = defaultdict(list)
    for k, p in enumerate(pieces):
        walks[p.walk].append(k)
    for some in walks.values():
        for i, j in pairwise(some):
            m = pieces[i].off
            if of.get(i) is not of.get(j) and pieces[j].on == m + 1:
                for k, near in (
                    (i, range(m + 1 - _CLOSE, m + 1)),
                    (j, range(m + 1, m + 1 + _CLOSE)),
                ):
                    if k in of:
                        of[k].shaky.update(near)
    for change in changes:
        for k in walks[change.walk]:
            low, high = (
                max(pieces[k].on, change.after + 1),
                min(pieces[k].off, change.before - 1),
            )
            if k in of and low <= high:
                of[k].shaky.update(range(low, high + 1))


def _crowded(out: list[_Drawn], end: int) -> None:
    """At most six of a side are on the ice for long. Beyond that the least sure are not judged."""
    for side in ("a", "b"):
        some = [s for s in out if s.side == side]
        there = np.zeros(end + 1, np.int64)
        for s in some:
            there[min(s.way) : max(s.way) + 1] += 1
        for a, b in _runs(np.flatnonzero(there > _FULL).tolist()):
            if b - a < _CROWD:
                continue
            rank = sorted(some, key=lambda s: (s.number is None, -float(np.mean(s.chance))))
            for m in range(a, b + 1):
                here = [s for s in rank if m in s.way]
                for s in here[_FULL:]:
                    s.shaky.add(m)


def solve(
    walks: list[Walk],
    meetings: Iterable[Meeting],
    seconds: float,
    length: float,
    width: float,
    seed: int = 1,
    breaks: Iterable[tuple[int, int]] = (),
) -> tuple[list[Shift], list[int | None]]:
    """The shifts by the moment they begin, and the number of each."""
    walks = sorted(walks, key=lambda w: (w.on, w.id))
    end = math.ceil(seconds * RATE)
    film = Film(end, breaks)
    row, doors = _roster(walks), Doors(walks, film, length, width)
    changes, unseen = _changes(walks, meetings := list(meetings))
    pieces = _pieces(walks, [*meetings, *unseen], film)
    net = _Net(walks, pieces, row, doors, film, seed)
    chains, who, same = net.solve()
    if net.hurried:
        print("record_shifts_hurried", file=sys.stderr)
    chains = [part for c in chains for part in _whole(c, pieces, length, width)]
    ends = {c[0] for c in chains}, {c[-1] for c in chains}
    chains = [part for c in chains for part in net.parted(c)]
    chains, names, busy = _names(chains, net, walks, who)
    out: list[_Drawn] = []
    of: dict[int, _Drawn] = {}
    for c, ((side, number), me) in zip(chains, names, strict=True):
        some = [pieces[k] for k in c]
        cut = c[0] not in ends[0], c[-1] not in ends[1]
        deep = max(
            doors.boards(x, y)
            for p in some
            for x, y in zip(p.x[::3].tolist(), p.y[::3].tolist(), strict=True)
        )
        if deep < 7 or (number is None and len(some) == 1 and len(some[0].x) < 15):
            continue  # Somebody standing at the boards, or a flicker.
        some, c = _trim(some, c, doors, side)
        if number is not None and not enough(
            v for _, v in _shown([r for p in some for r in p.reads], number)
        ):
            number = None
        chance = [float(same[k] if number is None else who[k, me]) for k in c]
        one = _Drawn(side, number, some, chance, [float(net.held[k]) for k in c])
        of |= dict.fromkeys(c, one)
        one.draw(length, width)
        others = [
            (a, b)
            for s, a, b in (busy[number] if number is not None else ())
            if (s == side or None in (s, side)) and not a <= some[0].on <= b
        ]
        one.lead(doors, film, others, cut)
        if number is not None:
            busy[number].append((side, min(one.way), max(one.way)))
            one.doubt()
            if net.hurried:
                one.shaky |= set(one.way)
        out.append(one)
    _doubt(of, pieces, changes)
    _crowded(out, end)
    out.sort(key=lambda s: (min(s.way), walks[s.some[0].walk].id))
    shifts: list[Shift] = []
    for n, s in enumerate(out, 1):
        kinds = Counter[Kind]()
        for p in s.some:
            if walks[p.walk].kind != "unknown":
                kinds[walks[p.walk].kind] += len(p.x)
        shifts.append(
            {
                "id": n,
                "side": s.side,
                "kind": kinds.most_common(1)[0][0] if kinds else "unknown",
                "on": min(s.way),
                "off": max(s.way),
                "parts": s.parts(walks),
                "sure": [[v, len(list(run))] for v, run in groupby(s.sure())],
                "fill": s.fill(),
            }
        )
    return shifts, [s.number for s in out]


# ---- From the record's parts ---------------------------------------------------


def _moments(reads: Iterable[tuple[float, int, float]]) -> list[Read]:
    return [(math.floor(at * RATE + 0.5), n, sure) for at, n, sure in reads]


def _walks(
    places: list[list[PathMinute]],
    paths: list[PathRow],
    reads: Reads,
    closed: Collection[int],
) -> list[Walk]:
    way: dict[int, list[tuple[int, list[int], list[int], str]]] = defaultdict(list)
    for n, rows in enumerate(places):
        for r in rows:
            u, v = list(accumulate(r["x"])), list(accumulate(r["y"]))
            way[r["id"]].append((n * MINUTE + r["from"], u, v, r["how"]))
    walks = []
    for id, kind, _, side, sure, *_ in paths:
        if id not in way or kind == "other":
            continue
        on = way[id][0][0]
        end = way[id][-1][0] + len(way[id][-1][1])
        x, y, how = (
            np.full(end - on, np.nan),
            np.full(end - on, np.nan),
            ["-"] * (end - on),
        )
        for start, u, v, h in way[id]:
            s = slice(start - on, start - on + len(u))
            x[s], y[s], how[s] = np.array(u) / 10, np.array(v) / 10, list(h)
        t = np.arange(end - on)
        lack = np.isnan(x)
        if lack.any():
            x[lack], y[lack] = (np.interp(t[lack], t[~lack], line[~lack]) for line in (x, y))
        shut = id in closed
        read = [] if shut else _moments(reads.get(id, ()))
        walks.append(Walk(id, on, x, y, "".join(how), kind, side, sure / 100, read, shut))
    return walks


def meetings(looks: list[Look], alive: Collection[int]) -> list[Meeting]:
    """When the boxes of two paths lay over each other."""
    near: dict[tuple[int, int], list[int]] = defaultdict(list)
    for at, spots in looks:
        some = sorted(s[:5] for s in spots or () if s[0] in alive)
        if len(some) < 2:
            continue
        id, x, y, w, h = np.array(some, float).T
        x, y = x - w / 2, y - h  # A spot stands at the middle of its box's foot.
        wide = np.minimum.outer(x + w, x + w) - np.maximum.outer(x, x)
        high = np.minimum.outer(y + h, y + h) - np.maximum.outer(y, y)
        share = np.maximum(0, wide) * np.maximum(0, high) / np.minimum.outer(w * h, w * h)
        for i, j in zip(*np.nonzero(np.triu(share > _MET, 1)), strict=True):
            near[int(id[i]), int(id[j])].append(math.floor(at * RATE + 0.5))
    out = []
    for (a, b), moments in sorted(near.items()):
        first = last = moments[0]
        for m in moments[1:]:
            if m - last > RATE:
                out.append(Meeting(a, b, first, last))
                first = m
            last = m
        out.append(Meeting(a, b, first, last))
    return out


def breaks(looks: list[Look]) -> list[tuple[int, int]]:
    """Where the film breaks off: no look for a while, or few of those in it go on."""
    out = []
    last: float | None = None  # The last look.
    seen, there = 0.0, set[int]()  # The last one with anybody in it, and who.
    for at, spots in looks:
        if spots is None:
            continue
        ids = {s[0] for s in spots if s[0] is not None}
        # Compared across empty looks: a cut may lie among them.
        few = max(len(there), len(ids)) >= 4
        fewer = min(len(there), len(ids))
        few = few and fewer > 0 and 2 * len(there & ids) <= fewer
        if last is not None and (few or at - last > _BREAK):
            first = math.floor(at * RATE + 0.5)
            out.append((min(first - 1, math.floor((seen if few else last) * RATE + 0.5)), first))
            there = set()
        last = at
        if ids:
            seen, there = at, ids
    return out


def _of_maps(looks: list[Look]) -> dict[int, list[tuple[float, int, float]]]:
    """An old replay tells only the number a path carries: one look at the middle of it."""
    shown: dict[tuple[int, int], list[float]] = defaultdict(list)
    for at, spots in looks:
        for s in spots or ():
            number = number_and_color(s)[0]
            if s[0] is not None and number is not None:
                shown[s[0], number].append(at)
    out: dict[int, list[tuple[float, int, float]]] = defaultdict(list)
    for (id, number), times in shown.items():
        half = len(times) // 2
        out[id] += [(t, number, _OLD) for t in times[max(0, half - 3) : half + 3]]
    return out


def _rows(
    shifts: list[Shift], numbers: list[int | None], reads: Reads, looks: list[Look]
) -> list[NumberRow]:
    """Which number was read on which stretch, from its first reading to its last.

    A second number stands beside the shift's own when it was read well enough to
    be somebody and the first does not outweigh it: then neither is carried.
    No row runs over a look at another number, carried or not. The color of the
    sweater is that of the whole shift: on some paths nobody could tell it.
    """
    colors: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for at, spots in looks:
        for s in spots or ():
            color = number_and_color(s)[1]
            if s[0] is not None and color is not None:
                colors[s[0]].append((math.floor(at * RATE + 0.5), color))
    out: list[NumberRow] = []
    for shift, number in zip(shifts, numbers, strict=True):
        if number is None:
            continue
        # A stay is one look, however many paths it runs over.
        read = [
            r
            for path, first, last in shift["parts"]
            for r in _moments(reads.get(path, ()))
            if first <= r[0] <= last
        ]
        seen = bursts(read)
        others = {b.number for b in seen if b.sure >= _SECOND} - {number}
        wears = {number} | {n for n in others if _over(read, number, n) < _OVER}
        stays = [
            (wear, some, sure)
            for wear in sorted(wears)
            for some, sure in _shown(read, wear, 0.0 if wear == number else _SECOND)
        ]
        heard = [(r[0], k) for k, (_, some, _) in enumerate(stays) for r in some]
        heard += [
            (r[0], -1) for b in seen if b.number not in wears and b.sure >= 0.5 for r in b.reads
        ]
        heard.sort()
        most = {wear: _most(_shown(read, wear)) for wear in wears}
        worn = Counter(
            color
            for path, first, last in shift["parts"]
            for color in _between(colors[path], first, last)
        )
        color = max(worn, key=lambda c: (worn[c], -c), default=None)
        for path, first, last in shift["parts"]:
            row: list[NumberRow] = []  # The stretch that is still growing.
            here = (h for h in heard if first <= h[0] <= last)
            for k, run in groupby(here, key=lambda h: h[1]):
                if k < 0:  # A look at another number.
                    out += row
                    row = []
                    continue
                at = [m for m, _ in run]
                wear, some, sure = stays[k]
                # A stay that lies in several rows leaves each its share of the doubt.
                sure = min(most[wear], 1 - (1 - sure) ** (len(at) / len(some)))
                if row and row[0].number == wear:
                    r = row[0]
                    sure = min(most[wear], together([r.sure / 100, sure]))
                    row = [r._replace(last=at[-1], reads=r.reads + len(at), sure=_percent(sure))]
                    continue
                start = at[0]
                if row:  # Close to the change it is nobody's.
                    out.append(row[0]._replace(last=max(row[0].first, row[0].last - _CLOSE)))
                    start = min(at[-1], start + _CLOSE)
                row = [NumberRow(path, wear, color, len(at), _percent(sure), start, at[-1])]
            out += row
    return sorted(out, key=lambda r: (r.path, r.first))


def _between(told: list[tuple[int, int]], first: int, last: int) -> list[int]:
    """What was told from the first to the last of these moments."""
    low, high = bisect_left(told, (first,)), bisect_left(told, (last + 1,))
    return [what for _, what in told[low:high]]


def _percent(sure: float) -> int:
    return min(99, round(100 * sure))


def shifts(
    looks: list[Look],
    places: list[list[PathMinute]],
    paths: list[PathRow],
    reads: Reads,
    length: float,
    width: float,
    closed: Collection[int] = (),
) -> tuple[list[Shift], list[NumberRow]]:
    """The part `shifts` of a record, and the rows of `hone_paths`: a row a stretch.

    `closed` are the paths of somebody who was forgotten. No number is read on
    them, and none is carried over them.
    """
    reads = reads or _of_maps(looks)
    reads = {id: list(some) for id, some in reads.items() if id not in closed}
    walks = _walks(places, paths, reads, closed)
    met = meetings(looks, {w.id for w in walks})
    # The film ends at its last map: nobody is led on through film that was not seen.
    seen = max((at for at, spots in looks if spots is not None), default=0.0)
    seconds = min(len(places) * MINUTE, math.floor(seen * RATE + 0.5) + 1) / RATE
    made, numbers = solve(walks, met, seconds, length, width, breaks=breaks(looks))
    return made, _rows(made, numbers, reads, looks)
