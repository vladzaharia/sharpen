"""Join two measured runs of one skater. Never adds a box, a number or ice time.

A join that is all but certain keeps the marker. Every other way to go on is
handed out as a chance, and leaves both paths as they are."""

from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import dataclass
from functools import cached_property
from typing import NamedTuple

import numpy as np

from .detection import Point
from .paths import MAX_STEPS, ContactPoint, Path, Vector, distance, reverse_gap
from .visibility import Mark

# Everything is in body heights and looks, so one set of numbers serves every
# camera. A look is a fifth of a second.
_JITTER = 0.10  # how far a box wobbles on a skater who stands still
_DRIFT = 0.05  # error of a measured speed, per look
_AGILITY = 0.0115  # variance a skater adds to their speed in one look
_DEPTH = 0.7  # movement up and down the ice looks shorter than across it
_TAIL = 4.0  # a slipped measurement counts against a join, but does not end it
_NEARBY = 1.5
_ACCEPTED = 0.908  # the widest link `crossings.link` makes
# Lead over the best other explanation of the same moment, in log odds. On
# simulated skaters 97.9 of 100 joins above this are right. A higher bar leaves
# more paths open, and what reads the whole game then names more of them wrong.
_SURE = {"movement": 2.5, "number": 2.5}
# How often of 100 two paths that far ahead, or behind, were one skater there.
# The second best is often right too: a skater's path after the next is theirs.
# With the same number on both it nearly always is: up to one unit behind, 155 of
# 166 on fresh games. Further behind the lead says nothing, and nobody is named.
_CHANCE = {
    "movement": ((-1.0, 0.0, 1.0, 2.0, 3.0), (52.0, 61.0, 82.0, 94.0, 98.0)),
    "number": ((-1.0, 1.0, 2.0), (89.0, 89.0, 95.0)),
}


class Evidence(NamedTuple):
    """What speaks for one join. No pictures, and nothing about a body or face."""

    base: float
    place: float
    turn: float
    gap: float
    size: float
    shirt: float
    gear: float
    color: float
    number: float
    unmeasured: float
    weak: float
    company: float
    busy: float
    edge: float
    full: float
    doubt: float


# Natural log odds, set by reasoning and on simulated skaters.
WEIGHTS = Evidence(
    base=5.6,
    place=-1.3,
    turn=-0.2,
    gap=-0.2,
    size=-2.0,
    shirt=-1.5,
    gear=-0.8,
    color=0.2,
    number=2.4,
    unmeasured=-0.3,
    weak=-0.3,
    company=-0.7,
    busy=-0.7,
    edge=-2.0,
    full=-0.7,
    doubt=-1.0,
)


@dataclass(eq=False)
class Run:
    """Marks linked today, with what each end of them measured."""

    marks: list[Mark]

    @cached_property
    def path(self) -> Path:
        return Path([m.point for m in self.marks])

    @cached_property
    def numbers(self) -> set[int]:
        return {m.shirt[0] for m in self.marks if m.shirt} | {
            key[0] for key in self.path.reads.values()
        }

    @cached_property
    def color(self) -> int:
        return self.path.color or next((m.color for m in self.marks if m.color), 0)


@dataclass(frozen=True, slots=True)
class Join:
    before: Mark
    after: Mark
    score: float
    margin: float  # lead of the best explanation with this join over the best without
    outcome: str  # sure or likely
    chance: int  # that the two are one skater, 0 (nothing to say) to 100
    by: str  # number when both sides were read, else movement


class Link(NamedTuple):
    """Two paths that are likely one skater, by the numbers of the published paths.

    Each chance is for this pair alone. Candidates seen at the same time are different
    skaters, so at most one of them is right: never add their chances up."""

    path: int
    next: int
    sure: int  # 1 to 99 of 100
    by: str  # number or movement


class End(NamedTuple):
    """Where a path stops, why, who may be the same skater after it, and its numbers."""

    path: int
    at: float
    # cut by a check, film (seen until it ended or broke off), left the picture, hidden or lost
    why: str
    on: tuple[Link, ...]
    reads: tuple[tuple[float, int], ...]  # each look a number was read in, believed or not
    # The store's reader: (film seconds, number, certainty) of each look it read.
    numbers: tuple[tuple[float, int, float], ...] = ()
    # (film seconds, color name, trunk color) of each look, for drawing only.
    cloth: tuple[tuple[float, int, Vector], ...] = ()


def _speed(path: Path, leaving: bool) -> Point | None:
    # Cloth motion at the last look is the freshest measurement. A few
    # looks of box movement steady it.
    side = path.end if leaving else path.start
    flow = path.last.forward if leaving else path.first.backward
    sign = 1 if leaving else -1
    if flow is None:
        return side.velocity if len(path.points) > 1 else None
    u, v = sign * flow[0], sign * flow[1]
    if len(path.points) == 1:
        return u, v
    return 0.6 * u + 0.4 * side.velocity[0], 0.6 * v + 0.4 * side.velocity[1]


def _far(dx: float, dy: float, spread: float) -> float:
    return math.log1p((dx * dx + (dy / _DEPTH) ** 2) / (_TAIL * spread * spread))


def measure(a: Path, b: Path) -> tuple[float, float, float]:
    """How far the place and the speed are from one unbroken skate."""
    p, q = a.last, b.first
    dt = q.tick - p.tick
    h = (a.end.h + b.start.h) * 0.5
    v, w = _speed(a, True), _speed(b, False)
    known = [s for s in (v, w) if s]
    u = tuple(sum(s) / len(known) for s in zip(*known, strict=True)) if known else (0.0, 0.0)
    # Two measured speeds pin the middle of a gap down. One lets it fan out.
    fan = _AGILITY * dt**3 / (12 if len(known) == 2 else 3)
    if not known:
        fan += (0.35 * dt) ** 2
    spread = math.sqrt(_JITTER**2 + (_DRIFT * dt) ** 2 + fan)
    dx = (q.x - p.x - u[0] * dt) / h
    # Legs hidden behind a teammate move the middle of a box, not its top.
    top = (q.box[1] - p.box[1] - u[1] * dt) / h
    foot = (q.box[1] + q.h - p.box[1] - p.h - u[1] * dt) / h
    dy = min(top, foot, (q.y - p.y - u[1] * dt) / h, key=abs)
    place = _far(dx, dy, spread) + 0.4 * math.log(spread / _JITTER)
    turn = 0.0
    if v and w:
        change = math.sqrt(2 * _DRIFT**2 + _AGILITY * dt)
        turn = _far((w[0] - v[0]) / h, (w[1] - v[1]) / h, change)
    return place, turn, 2.0 - len(known)


def _possible(a: Run, b: Run) -> bool:
    p, q = a.path.last, b.path.first
    dt = q.tick - p.tick
    reach = min(1.3 * dt, 7.0) * max(p.h, q.h)
    return (
        1 <= dt <= MAX_STEPS
        and abs(q.x - p.x) <= reach
        and abs(q.y - p.y) <= 0.8 * reach
        and abs(math.log(p.h / q.h)) <= 0.6
        and not (a.color and b.color and a.color != b.color)
        and not (a.numbers and b.numbers and a.numbers != b.numbers)
        and not reverse_gap(a.path, b.path)
    )


def _edge(p: ContactPoint, width: int) -> bool:
    x, _, w, h = p.box
    return x < 0.3 * h or x + w > width - 0.3 * h


class _Ice:
    """What the rest of the block says about a place and a moment."""

    def __init__(self, runs: list[Run], rows: list[list[ContactPoint]], width: int):
        self.width = width
        self.looks = max(1, len(rows))
        self.ends = [p for r in runs for p in (r.path.first, r.path.last)]
        self.ends.sort(key=lambda p: p.x)
        self.across = [p.x for p in self.ends]
        self.rows = {row[0].tick: row for row in rows if row}
        shown = {p for r in runs for p in r.path.points}
        self.held = {
            t: [p for p in row if p.strong and p not in shown] for t, row in self.rows.items()
        }
        self.shades = {
            t: Counter(p.color for p in row if p.strong and p.color) for t, row in self.rows.items()
        }

    def busy(self, p: ContactPoint) -> float:
        # Skaters come and go at a bench door. Where runs often begin and
        # end, one more start is no surprise and proves little.
        r = _NEARBY * p.h
        near = self.ends[bisect_left(self.across, p.x - r) : bisect_right(self.across, p.x + r)]
        n = sum(math.hypot(z.x - p.x, z.y - p.y) <= r and z.tick != p.tick for z in near)
        return math.log1p(n * 600 / self.looks / 4)

    def company(self, p: ContactPoint, q: ContactPoint) -> float:
        # Alone in open ice, the next box is the same skater. With a teammate
        # at arm's length it may be either. Weak boxes count here too.
        least = _NEARBY
        for t in range(p.tick, q.tick + 1):
            w = (t - p.tick) / (q.tick - p.tick)
            x, y = p.x + w * (q.x - p.x), p.y + w * (q.y - p.y)
            for z in self.rows.get(t, ()):
                if z is not p and z is not q:
                    least = min(least, math.hypot(z.x - x, z.y - y) / z.h)
        return 1 - least / _NEARBY

    def skipped(self, p: ContactPoint, q: ContactPoint) -> bool:
        # A clear box on the way that nobody is shown was held back for a
        # reason. A join never steps over it.
        for t in range(p.tick + 1, q.tick):
            w = (t - p.tick) / (q.tick - p.tick)
            x, y = p.x + w * (q.x - p.x), p.y + w * (q.y - p.y)
            if any(math.hypot(z.x - x, z.y - y) < 0.35 * z.h for z in self.held.get(t, ())):
                return True
        return False

    def full(self, color: int, p: ContactPoint, q: ContactPoint) -> bool:
        # Six a side counts against a seventh skater. It does not forbid one.
        return bool(color) and any(
            self.shades.get(t, Counter())[color] >= 6 for t in range(p.tick + 1, q.tick)
        )


def weigh(a: Run, b: Run, ice: _Ice) -> Evidence:
    p, q = a.path.last, b.path.first
    left, right = a.path.end, b.path.start
    place, turn, unmeasured = measure(a.path, b.path)
    color = a.color if a.color == b.color else 0
    return Evidence(
        1.0,
        place,
        turn,
        q.tick - p.tick - 1,
        math.log(left.h / right.h) ** 2,
        math.dist(left.exposed, right.exposed) ** 2,
        math.dist(left.equipment, right.equipment),
        bool(color),
        bool(a.numbers and b.numbers),
        unmeasured,
        (not p.strong) + (not q.strong),
        ice.company(p, q),
        max(ice.busy(p), ice.busy(q)),
        _edge(p, ice.width) or _edge(q, ice.width),
        ice.full(color, p, q),
        # The tracker's own measure takes this link, and it is still open: it was
        # cut, or another fitted as well. It takes more to say it was right.
        distance(a.path, b.path) < _ACCEPTED,
    )


def _score(evidence: Evidence, weights: Evidence = WEIGHTS) -> float:
    return sum(w * x for w, x in zip(weights, evidence, strict=True))


def _assign(gain: list[list[float]]) -> tuple[float, list[int]]:
    """The best set of joins, at most one at each end. -1 leaves an end open."""
    n, m = len(gain), len(gain[0]) + len(gain)
    # Shortest augmenting paths. The extra columns stand for no join.
    cost = [[*(-g for g in row), *([0.0] * n)] for row in gain]
    u, v = [0.0] * (n + 1), [0.0] * (m + 1)
    match = [0] * (m + 1)
    for i in range(1, n + 1):
        match[0], j = i, 0
        low, seen, way = [math.inf] * (m + 1), [False] * (m + 1), [0] * (m + 1)
        while match[j]:
            seen[j] = True
            row, step, after = match[j], math.inf, 0
            for k in range(1, m + 1):
                if seen[k]:
                    continue
                slack = cost[row - 1][k - 1] - u[row] - v[k]
                if slack < low[k]:
                    low[k], way[k] = slack, j
                if low[k] < step:
                    step, after = low[k], k
            for k in range(m + 1):
                if seen[k]:
                    u[match[k]] += step
                    v[k] -= step
                else:
                    low[k] -= step
            j = after
        while j:
            match[j] = match[way[j]]
            j = way[j]
    chosen = [-1] * n
    for k in range(1, m - n + 1):
        if match[k]:
            chosen[match[k] - 1] = k - 1
    return sum(gain[i][k] for i, k in enumerate(chosen) if k >= 0), chosen


def _groups(scores: dict[tuple[Run, Run], float]) -> Iterator[tuple[list[Run], list[Run]]]:
    out: dict[Run, list[Run]] = defaultdict(list)
    back: dict[Run, list[Run]] = defaultdict(list)
    for a, b in scores:
        out[a].append(b)
        back[b].append(a)
    done: set[Run] = set()
    for first, starts in out.items():
        if first in done:
            continue
        left, right, todo = [], dict.fromkeys(starts), [first]
        done.add(first)
        while todo:
            a = todo.pop()
            left.append(a)
            for b in out[a]:
                right[b] = None
                for other in back[b]:
                    if other not in done:
                        done.add(other)
                        todo.append(other)
        yield left, list(right)


def _swapped(a: Run, b: Run, runs: list[Run], ice: _Ice) -> float:
    # Somebody else was seen where this skater was lost. Would the moment read
    # better if the two had traded places? Then today's line may be the wrong one.
    p, q = a.path.last, b.path.first
    worst = math.inf
    joined = None
    for other in runs:
        points = other.path.points
        if points[0].tick > p.tick or points[-1].tick < q.tick:
            continue
        i = bisect_right(points, p.tick, key=lambda z: z.tick)
        j = bisect_left(points, q.tick, key=lambda z: z.tick)
        if not i or j == len(points):
            continue
        near = False
        for z in points[i - 1 : j + 1]:
            w = min(1.0, max(0.0, (z.tick - p.tick) / (q.tick - p.tick)))
            x, y = p.x + w * (q.x - p.x), p.y + w * (q.y - p.y)
            near |= abs(z.x - x) < 0.7 * z.h and abs(z.y - y) < 0.7 * z.h
        if not near:
            continue
        before, after = Run(other.marks[max(0, i - 9) : i]), Run(other.marks[j : j + 9])
        if not (_possible(a, after) and _possible(before, b)):
            continue
        if joined is None:
            joined = _score(weigh(a, b, ice))
        # The place itself speaks the same for both readings, so it cancels.
        kept = joined + _score(weigh(before, after, ice))
        traded = _score(weigh(a, after, ice)) + _score(weigh(before, b, ice))
        worst = min(worst, kept - traded)
    return worst


def _runs(by_tick: dict[int, list[Mark]]) -> list[Run]:
    marks = {m.point: m for row in by_tick.values() for m in row}
    runs = []
    for m in marks.values():
        prior = marks.get(m.previous) if m.previous else None
        if prior and prior.following is m.point:
            continue
        chain = [m]
        while (p := chain[-1].following) and (n := marks.get(p)) and n.previous is chain[-1].point:
            chain.append(n)
        runs.append(Run(chain))
    return runs


def _with(gain: list[list[float]], i: int, k: int) -> float:
    # The best explanation in which these two are joined, whatever that costs others.
    rest = [[*row[:k], *row[k + 1 :]] for j, row in enumerate(gain) if j != i]
    return gain[i][k] + (_assign(rest)[0] if rest and rest[0] else 0.0)


def _join(a: Run, b: Run, score: float, margin: float) -> Join:
    by = "number" if a.numbers and b.numbers else "movement"
    return Join(
        a.marks[-1],
        b.marks[0],
        score,
        margin,
        "sure" if margin >= _SURE[by] else "likely",
        round(float(np.interp(margin, *_CHANCE[by], left=0))),
        by,
    )


def solve(
    by_tick: dict[int, list[Mark]],
    rows: list[list[ContactPoint]],
    width: int,
) -> list[Join]:
    """Weigh every possible join of a block, those of one moment against each other."""
    runs = _runs(by_tick)
    ice = _Ice(runs, rows, width)
    starts: dict[int, list[Run]] = defaultdict(list)
    for run in runs:
        starts[run.path.first.tick].append(run)
    scores = {}
    for a in runs:
        p = a.path.last
        for t in range(p.tick + 1, p.tick + MAX_STEPS + 1):
            for b in starts.get(t, ()):
                q = b.path.first
                # Where the two ends disagree about their link, it stays open.
                if a.marks[-1].following is q or b.marks[0].previous is p:
                    continue
                if not _possible(a, b) or ice.skipped(p, q):
                    continue
                if (score := _score(weigh(a, b, ice))) > 0:
                    scores[a, b] = score
    joins = []
    for left, right in _groups(scores):
        gain = [[scores.get((a, b), -math.inf) for b in right] for a in left]
        gain = [[max(g, -1e6) for g in row] for row in gain]
        total, chosen = _assign(gain)
        for i, a in enumerate(left):
            for k, b in enumerate(right):
                if (a, b) not in scores:
                    continue
                if chosen[i] == k:
                    held, gain[i][k] = gain[i][k], -1e6
                    margin = total - _assign(gain)[0]
                    gain[i][k] = held
                    margin = min(margin, _swapped(a, b, runs, ice))
                else:
                    margin = _with(gain, i, k) - total
                joins.append(_join(a, b, scores[a, b], margin))
    return joins


def extend(
    by_tick: dict[int, list[Mark]],
    rows: list[list[ContactPoint]],
    width: int,
) -> list[Join]:
    """Keep the marker on a skater we are sure of. Every other join only says so."""
    joins = solve(by_tick, rows, width)
    sure = [j for j in joins if j.outcome == "sure"]
    for join in sure:
        join.before.following = join.after.point
        join.after.previous = join.before.point
    # A run that goes on, or that somebody goes on with, is taken.
    ended, begun = {j.before for j in sure}, {j.after for j in sure}
    return sure + [j for j in joins if j.before not in ended and j.after not in begun]


def reason(mark: Mark, ahead: list[ContactPoint], width: int) -> str:
    """Why a path stops here, from this look and the next. Never a guess at more."""
    p, q = mark.point, mark.previous
    if not mark.last:
        return "cut"
    if _edge(p, width):
        return "left"
    u, v = p.forward or (
        ((p.x - q.x) / (p.tick - q.tick), (p.y - q.y) / (p.tick - q.tick)) if q else (0.0, 0.0)
    )
    if p.covered or any(
        abs(p.x + u - z.x) <= z.box[2] * 0.50 and abs(p.y + v - z.y) <= z.h * 0.36 for z in ahead
    ):
        return "hidden"
    return "lost"
