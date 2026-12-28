"""Where play starts again, at which dot, and which period it is.

A faceoff can be known: two skaters stand at a dot, and everybody else waits.
So every stop is found from its faceoff, and one the camera missed is not there.
A stop is from when they wait, not from the whistle. The whistle comes earlier,
and skaters' pace alone does not place it well enough, nor does it tell why play
stopped. So the only reason given is a period's end.

A new period is said when the sides changed ends, or when the ice was empty for
long and the first faceoff after it is at center. A hole in the film alone says
nothing: then one period runs on, and may hold more than one.
"""

from __future__ import annotations

from collections.abc import Sequence
from itertools import combinations, pairwise
from typing import Literal, NamedTuple

import numpy as np
from numpy.typing import NDArray

from .form import LONGEST_PERIOD, MAX_STOPS, RATE, Clock, Head, PathRow, Period, RinkForm, Stop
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
AGAIN = 10.0  # Waits this close are one: no whistle and new line-up fits between.
SURE = 90  # Of 100 stops, so many were real and at the right dot.
# Periods.
CREASE = 10.0
WARMUP = 18  # Skaters in view, or seven of each side. In play there are ten, and officials.
SIDE_WARMUP = 7
WINDOW = 30.0
PAUSE = 240.0  # Hardly anybody on the ice for this long: between periods.
OPENING = 60.0  # The first faceoff comes this soon after the ice filled.
LEAN = 5.0  # The side that defends an end sits deeper by this much.
BLOCK = 120.0
SEEN = 60.0
VOTES = 3  # Line-ups that say which end a side defends,
AGREED = 0.9  # and this share of them the same.
UNSHOWN = 600.0  # No line-up says it for longer, and a period may have begun and ended there.
GAME = 5  # Three periods and two overtimes. More are read from noise.
SURE_PERIOD = 70  # Reasoned: no break of a real game was ever counted.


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
    """Every wait. One that breaks up and forms again at once is one."""
    at = np.array([_waits(ice, look) for look in range(ice.looks)], np.int64)
    out: list[Drop] = []
    for drop in sorted(
        Drop(start, end, dot)
        for dot in range(len(ice.dots))
        for start, end in _spans(at == dot, HZ // 2)
        if end - start >= HELD * HZ
    ):
        if out and drop.start - out[-1].end <= AGAIN * HZ:
            before = out.pop()
            drop = Drop(before.start, max(before.end, drop.end), drop.dot)
        out.append(drop)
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
    known = [(i, b > 0) for i, b in enumerate(_blocks(lean)) if abs(b) >= LEAN]
    out = []
    for k in range(1, len(known) - 1):
        (i, was), (j, now) = known[k - 1], known[k]
        if was == now or known[k + 1][1] != now or (k > 1 and known[k - 2][1] != was):
            continue
        # The turn is where the lean so far is the most to the old side.
        run = np.cumsum(np.nan_to_num(lean[i * size : (j + 1) * size]))
        out.append(i * size + int(run.argmax() if was else run.argmin()) + 1)
    return out


def _votes(ice: Ice, found: Sequence[Drop], start: int, end: int) -> list[tuple[int, bool]]:
    """When the sides stood apart at a faceoff, and whether b was at the left end.

    Everybody waits on his own side then, whatever play was like before.
    """
    votes = []
    for drop in found:
        lean = ice.lean[drop.start : drop.end]
        lean = lean[np.isfinite(lean)]
        if start <= drop.start < end and len(lean) and abs(middle := np.median(lean)) >= LEAN:
            votes.append((drop.start, bool(middle > 0)))
    return votes


def _voted(ice: Ice, found: Sequence[Drop], start: int, end: int) -> Literal["a", "b"] | None:
    """The side that defends the left end, by how the sides stood at the faceoffs."""
    votes = [left for _, left in _votes(ice, found, start, end)]
    same = max(votes.count(True), votes.count(False))
    # Where the ends changed and no new period was found, the first and the last differ.
    if len(votes) < VOTES or same < AGREED * len(votes) or votes[0] != votes[-1]:
        return None
    return "b" if votes[0] else "a"


def _left(ice: Ice, start: int, end: int) -> Literal["a", "b"] | None:
    """The same beside a hole in the film, where few faceoffs are: if everything agrees.

    Goalies say nothing here: their side is told from the ends, never the ends from it.
    """
    lean = ice.lean[start:end]
    seen = lean[np.isfinite(lean)]
    if len(seen) < SEEN * HZ or abs(average := float(seen.mean())) < LEAN:
        return None
    if any(b * average < 0 for b in _blocks(lean) if np.isfinite(b)):
        return None
    return "b" if average > 0 else "a"


def _hockey(ice: Ice, found: Sequence[Drop]) -> list[tuple[int, int]]:
    """Where skaters are on the ice, without the warm-up."""
    seen = _smooth(ice.count, WINDOW)
    sides = np.minimum(*(_smooth(ice.each(side), WINDOW) for side in (0, 1)))
    warm = _spans((seen >= WARMUP) | (sides >= SIDE_WARMUP), round(WINDOW * HZ))
    out = []
    for start, end in _spans(seen >= IN_VIEW, round(WINDOW * HZ)):
        for since, until in warm:
            # A crowd after a faceoff is no warm-up.
            crowd = since >= start and until <= end and until - since >= WINDOW * HZ
            if crowd and not any(start <= drop.start < since for drop in found):
                start = until
        if end - start >= WINDOW * HZ:
            out.append((start, end))
    return out


def _opening(found: Sequence[Drop], start: int, within: float) -> Drop | None:
    """The first faceoff from here, if it is at center and this soon."""
    first = next((drop for drop in found if drop.end > start), None)
    if first and first.dot == CENTER and first.start - start <= within * HZ:
        return first
    return None


def _breaks(
    ice: Ice, found: Sequence[Drop], hockey: Sequence[tuple[int, int]]
) -> list[tuple[int, int]]:
    """From the end of one period to the start of the next."""
    holes = [(a, b) for (_, a), (b, _) in pairwise(hockey)]
    near, side = OPENING * HZ, round(4 * BLOCK * HZ)
    out = set()
    for turn in _turns(ice.lean):
        beside = [(a, b) for a, b in holes if a - near <= turn <= b + near]
        opened = [d.start for d in found if d.dot == CENTER and abs(turn - d.end) <= near]
        at = min([turn, *opened])
        out.add(min(beside, key=lambda hole: abs(sum(hole) / 2 - turn), default=(at, at)))
    for a, b in holes:
        if b - a >= PAUSE * HZ and _opening(found, b, OPENING):
            before, after = _left(ice, max(0, a - side), a), _left(ice, b, b + side)
            if before is None or before != after:
                out.add((a, b))
    return sorted(out) if len(out) < GAME else []


def _clock(ice: Ice, league: bool) -> Clock:
    periods: list[Period] = []
    stops: list[Stop] = []
    found = _drops(ice)
    hockey = _hockey(ice, found) if ice.looks else []
    if not hockey:
        return {"periods": periods, "stops": stops}
    breaks = _breaks(ice, found, hockey)
    starts = [hockey[0][0], *(b for _, b in breaks)]
    ends = [*(a for a, _ in breaks), hockey[-1][1]]
    for start, end in zip(starts, ends, strict=True):
        # Film may also start at the faceoff itself.
        opens = periods or start > WINDOW * HZ
        since = start
        if first := _opening(found, start, OPENING if opens else AGAIN):
            since, start = first.start, first.end
        if start >= end:  # Nothing was played.
            continue
        if periods:
            stops.append(
                {
                    "from": periods[-1]["to"],
                    "to": start * EVERY,
                    "dot": CENTER if first else None,
                    "why": "period",
                    "sure": SURE_PERIOD,
                }
            )
        stops += [
            {
                "from": drop.start * EVERY,
                "to": (drop.end - 1) * EVERY,
                "dot": drop.dot,
                "why": None,
                "sure": SURE,
            }
            for drop in found
            if start < drop.end <= end
        ]
        last = (end - 1) * EVERY
        # Not for more than one period: ends may have changed there and back while unseen.
        long = league and (end - since) * EVERY > LONGEST_PERIOD
        left = None if long else _voted(ice, found, since, end)
        periods.append({"from": start * EVERY, "to": last, "left": left})
    # No game has more than the form holds, so more are noise.
    return {"periods": periods, "stops": stops if len(stops) <= MAX_STOPS else []}


def clock(record: GameRecord, head: Head, paths: Sequence[PathRow], league: bool = False) -> Clock:
    """Read from the places through judge, and from the paths for the sides.

    league says that it is a league's game: no period of it is longer than the longest.
    """
    return _clock(_read(record, head, paths), league)


def surely_left(
    record: GameRecord, head: Head, paths: Sequence[PathRow], periods: Sequence[Period]
) -> list[Period]:
    """The periods, with a direction only where line-ups show it all along.

    Where the ends changed twice and nobody noticed, the first and the last line-up agree.
    """
    ice = _read(record, head, paths)
    found = _drops(ice)
    out: list[Period] = []
    for p in periods:
        start, end = p["from"] // EVERY, p["to"] // EVERY + 1
        shown = [at for at, b in _votes(ice, found, start, end) if b == (p["left"] == "b")]
        steady = all(b - a <= UNSHOWN * HZ for a, b in pairwise([start, *shown, end]))
        out.append(p if steady else {**p, "left": None})
    return out


def only_warmup(record: GameRecord, head: Head, paths: Sequence[PathRow]) -> bool:
    """Skaters were on the ice, and all of it was warm-up: not one stretch of play. A clock
    without periods alone does not say this: it is also what a film that tells nothing gets."""
    ice = _read(record, head, paths)
    # A crowded game in which no faceoff was found looks like this too, so a longer film never is one.
    if not ice.looks or ice.looks > 30 * 60 * HZ or (found := _drops(ice)) or _hockey(ice, found):
        return False
    # A stretch this long that is not play was left out as warm-up.
    there = _spans(_smooth(ice.count, WINDOW) >= IN_VIEW, round(WINDOW * HZ))
    return any(end - start >= WINDOW * HZ for start, end in there)
