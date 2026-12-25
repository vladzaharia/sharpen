"""Where play starts again, at which dot, and which period it is.

A faceoff can be known: two skaters stand at a dot, and everybody else waits.
So every stop is found from its faceoff, and one the camera missed is not there.
A stop is from when they wait, not from the whistle. The whistle comes earlier,
and skaters' pace alone does not place it well enough, nor does it tell why play
stopped. So the only reason given is a period's end.
"""

from __future__ import annotations

from collections.abc import Sequence
from itertools import combinations, pairwise
from typing import Literal, NamedTuple

import numpy as np
from numpy.typing import NDArray

from .form import RATE, Clock, Head, PathRow, Period, RinkForm, Stop
from .judge import GameRecord

Floats = NDArray[np.float64]
Ints = NDArray[np.int64]
Bools = NDArray[np.bool_]

EVERY = 2  # Moments from one look to the next.
HZ = RATE // EVERY
CENTER = 4  # Of the nine dots, from the left.

# Feet, seconds and feet a second.
# A faceoff.
REACH = 8.0  # The two who take it stand this near the dot,
MIDDLE = 6.0  # their middle nearer still,
APART = 9.0  # and no farther from each other.
SLOW = 4.0  # They hardly move,
WAITING = 6.0  # nor does the usual skater.
IN_VIEW = 6
HELD = 1.0
LIVE = 7.0  # Play is faster than this, on average.
PLAYED = 3.0  # Less play than this between two faceoffs is one stop.
SURE = 90
# Periods.
CREASE = 10.0
WARMUP = 18  # Skaters in view, or seven of each side. In play there are ten, and officials.
SIDE_WARMUP = 7
WINDOW = 30.0
PAUSE = 240.0  # Hardly anybody on the ice for this long: between periods.
OPENING = 300.0  # The first faceoff comes this soon after the ice filled.
LEAN = 5.0  # The side that defends an end sits deeper by this much.
BLOCK = 120.0
SEEN = 60.0


class Drop(NamedTuple):
    """Looks from the first to the last of the wait, and the dot."""

    start: int
    end: int
    dot: int


class Ice:
    """Every skater outside the creases at every look, with their pace."""

    def __init__(
        self, look: Ints, who: Ints, side: Ints, x: Floats, y: Floats, goalie: Bools, rink: RinkForm
    ) -> None:
        self.dots = np.array(rink["dots"], float)
        self.looks = int(look.max()) + 1 if len(look) else 0
        self.goalies = look[goalie], side[goalie], x[goalie] - rink["length"] / 2
        order = np.lexsort((look, who))
        look, who, side = (a[order] for a in (look, who, side))
        x, y, goalie = x[order], y[order], goalie[order]
        # Their pace is over the two looks before and the two after, as far as they are there.
        key = who * (self.looks + 8) + look
        ends = []
        for step in (-2, 2):
            at = np.minimum(np.searchsorted(key, key + step), max(len(key) - 1, 0))
            ends.append(np.where(key[at] == key + step, at, np.arange(len(key))))
        took = (look[ends[1]] - look[ends[0]]) / HZ
        far = np.hypot(x[ends[1]] - x[ends[0]], y[ends[1]] - y[ends[0]])
        pace = np.divide(far, took, out=np.full(len(key), np.nan), where=took > 0)
        goals = np.array(rink["goals"], float)
        crease = np.hypot(x[:, None] - goals[:, 0], y[:, None] - goals[:, 1]).min(1) < CREASE
        order = np.flatnonzero(~crease & ~goalie)
        order = order[np.argsort(look[order], kind="stable")]
        self.at, self.side = look[order], side[order]
        self.x, self.y, self.pace = x[order], y[order], pace[order]
        self.first = np.searchsorted(self.at, np.arange(self.looks + 1))
        self.count = np.diff(self.first).astype(float)
        self.lean = self.mean(x[order] - rink["length"] / 2, side[order] == 0, 3)
        self.lean -= self.mean(x[order] - rink["length"] / 2, side[order] == 1, 3)
        self.usual = self.mean(self.pace, np.isfinite(self.pace), 4)

    def mean(self, values: Floats, some: Bools, least: int) -> Floats:
        """At each look. Not a number where fewer are known."""
        some = some & np.isfinite(values)
        count = np.bincount(self.at[some], minlength=self.looks)
        total = np.bincount(self.at[some], values[some], minlength=self.looks)
        return np.where(count >= least, total / np.maximum(count, 1), np.nan)

    def each(self, side: int) -> Floats:
        """How many of a side are in view at each look."""
        return np.bincount(self.at[self.side == side], minlength=self.looks).astype(float)


def _read(record: GameRecord, head: Head, paths: Sequence[PathRow]) -> Ice:
    rows = []
    for id, kind, _, side, _, first, last in paths:
        if kind in ("skater", "goalie", "unknown"):
            who = (id, -1 if side is None else "ab".index(side), kind == "goalie")
            for moment in range(first + first % EVERY, last + 1, EVERY):
                spot = record.judge(id, moment / RATE, "other")
                if spot:
                    rows.append((moment // EVERY, *who, spot.x, spot.y))
    columns = np.array(rows, float).reshape(-1, 6).T
    look, who_, side_, goalie = columns[:4].astype(np.int64)
    return Ice(look, who_, side_, columns[4], columns[5], goalie == 1, head["rink"])


def _spans(flags: Bools, bridge: int = 0) -> list[tuple[int, int]]:
    """Where it holds, over gaps this short, the end not included."""
    edges = np.flatnonzero(np.diff(np.r_[False, flags, False].astype(np.int8))).tolist()
    out: list[tuple[int, int]] = []
    for start, end in zip(edges[::2], edges[1::2], strict=True):
        if out and start - out[-1][1] <= bridge:
            out[-1] = (out[-1][0], end)
        else:
            out.append((start, end))
    return out


def _smooth(values: Floats, seconds: float) -> Floats:
    """A moving average that skips what is not known."""
    known = np.isfinite(values)
    kernel = np.ones(min(round(seconds * HZ) | 1, max(1, len(values))))
    total = np.convolve(np.where(known, values, 0), kernel, "same")
    count = np.convolve(known.astype(float), kernel, "same")
    return np.where(count > 0.5, total / np.maximum(count, 1), np.nan)


# ---- Faceoffs ------------------------------------------------------------------


def _waits(ice: Ice, look: int) -> int:
    """The dot everybody waits at, or -1."""
    s = slice(ice.first[look], ice.first[look + 1])
    x, y, pace, side = ice.x[s], ice.y[s], ice.pace[s], ice.side[s]
    if len(x) < IN_VIEW or not np.nanmedian(np.r_[pace, np.inf]) <= WAITING:
        return -1
    far = np.hypot(x[:, None] - ice.dots[:, 0], y[:, None] - ice.dots[:, 1])
    near = (far < REACH) & (pace <= SLOW)[:, None]
    best, found = MIDDLE, -1
    for dot in np.flatnonzero(near.sum(0) > 1).tolist():
        for a, b in combinations(np.flatnonzero(near[:, dot]).tolist(), 2):
            if side[a] == side[b] >= 0 or np.hypot(x[a] - x[b], y[a] - y[b]) > APART:
                continue
            middle = (x[a] + x[b]) / 2 - ice.dots[dot, 0], (y[a] + y[b]) / 2 - ice.dots[dot, 1]
            if np.hypot(*middle) < best:
                best, found = float(np.hypot(*middle)), dot
    return found


def _drops(ice: Ice) -> list[Drop]:
    at = np.array([_waits(ice, look) for look in range(ice.looks)], np.int64)
    return sorted(
        Drop(start, end, dot)
        for dot in range(len(ice.dots))
        for start, end in _spans(at == dot, HZ // 2)
        if end - start >= HELD * HZ
    )


# ---- Stops ---------------------------------------------------------------------


def _played(ice: Ice, start: int, end: int) -> float:
    """Seconds at the pace of play."""
    return int((ice.usual[start:end] > LIVE).sum()) / HZ


def _stops(ice: Ice, found: Sequence[Drop], opening: int) -> list[Stop]:
    """Between the faceoffs of one period, after its opening."""
    out: list[Stop] = []
    before = opening
    for drop in found:
        start = drop.start * EVERY
        if out and _played(ice, before, drop.start) < PLAYED:  # They lined up again.
            start = out.pop()["from"]
        out.append(
            {
                "from": start,
                "to": (drop.end - 1) * EVERY,
                "dot": drop.dot,
                "why": None,
                "sure": SURE,
            }
        )
        before = drop.end
    return out


# ---- Periods -------------------------------------------------------------------


def _blocks(lean: Floats) -> list[float]:
    """The average over each two minutes, if a quarter of them was seen."""
    size = round(BLOCK * HZ)
    parts = (lean[k : k + size] for k in range(0, max(1, len(lean) - size // 2), size))
    known = [part[np.isfinite(part)] for part in parts]
    return [float(p.mean()) if len(p) >= size // 4 else np.nan for p in known]


def _turns(lean: Floats) -> list[int]:
    """Where the sides change ends and stay so."""
    size = round(BLOCK * HZ)
    known = [(i, b > 0) for i, b in enumerate(_blocks(lean)) if np.isfinite(b)]
    out = []
    for k in range(1, len(known) - 1):
        (i, was), (j, now) = known[k - 1], known[k]
        if was == now or known[k + 1][1] != now or (k > 1 and known[k - 2][1] != was):
            continue
        # The turn is where the lean so far is the most to the old side.
        run = np.cumsum(np.nan_to_num(lean[i * size : (j + 1) * size]))
        out.append(i * size + int(run.argmax() if was else run.argmin()) + 1)
    return out


def _left(ice: Ice, start: int, end: int) -> Literal["a", "b"] | None:
    """The side that defends the left end, if everything says the same."""
    lean = ice.lean[start:end]
    seen = lean[np.isfinite(lean)]
    if len(seen) < SEEN * HZ or abs(average := float(seen.mean())) < LEAN:
        return None
    if any(b * average < 0 for b in _blocks(lean) if np.isfinite(b)):
        return None
    left = int(average > 0)
    at, side, x = ice.goalies
    for whose in (0, 1):
        his = x[(at >= start) & (at < end) & (side == whose)]
        if len(his) >= WINDOW * HZ and (his.mean() < 0) != (whose == left):
            return None
    return "b" if left else "a"


def _hockey(ice: Ice, found: Sequence[Drop]) -> list[tuple[int, int, bool]]:
    """Where a game is on the ice: from, to, and whether it opens with a faceoff."""
    seen = _smooth(ice.count, WINDOW)
    sides = np.minimum(*(_smooth(ice.each(side), WINDOW) for side in (0, 1)))
    warm = _spans((seen >= WARMUP) | (sides >= SIDE_WARMUP), round(WINDOW * HZ))
    out = []
    for start, end in _spans(seen >= IN_VIEW, round(PAUSE * HZ)):
        opens = start > WINDOW * HZ
        for since, until in warm:
            # A crowd after a faceoff is no warm-up.
            if since >= start and until <= end and until - since >= WINDOW * HZ:
                if not any(start <= drop.start < since for drop in found):
                    start, opens = until, True
        turns = [start + turn for turn in _turns(ice.lean[start:end])]
        for a, b in pairwise([start, *turns, end]):
            if b - a >= WINDOW * HZ:
                out.append((a, b, opens or a > start))
    return out


def _clock(ice: Ice) -> Clock:
    if not ice.looks:
        return {"periods": [], "stops": []}
    found = _drops(ice)
    periods: list[Period] = []
    stops: list[Stop] = []
    for start, end, opens in _hockey(ice, found):
        here = [drop for drop in found if start < drop.end <= end]
        first = here[0] if here and here[0].dot == CENTER else None
        if first and not (opens and first.start - start <= OPENING * HZ):
            # Film that starts at the faceoff, not in the middle of play.
            first = first if _played(ice, start, first.start) < PLAYED else None
        if first:
            start, here = first.end, here[1:]
        if periods:
            dot = CENTER if first else None
            since = periods[-1]["to"]
            stops.append(
                {"from": since, "to": start * EVERY, "dot": dot, "why": "period", "sure": SURE}
            )
        stops += _stops(ice, here, start)
        last = (end - 1) * EVERY
        periods.append({"from": start * EVERY, "to": last, "left": _left(ice, start, end)})
    return {"periods": periods, "stops": stops}


def clock(record: GameRecord, head: Head, paths: Sequence[PathRow]) -> Clock:
    """Read from the places through judge, and from the paths for the sides."""
    return _clock(_read(record, head, paths))
