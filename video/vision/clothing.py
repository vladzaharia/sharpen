"""Veto simultaneous replay crossings using clothing and motion on both paths."""

from __future__ import annotations

from collections import Counter, defaultdict
from itertools import combinations
from math import dist, hypot
from statistics import median
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .paths import ContactPoint, Vector

    _Wing = tuple[list[ContactPoint], Vector, int]


def _sample(points: list[ContactPoint], i: int, direction: int) -> _Wing | None:
    # Ignore the overlap. Keep nearby clear observations, nearest first.
    t = points[i].tick
    wing = []
    for j in range(i + direction, len(points) if direction > 0 else -1, direction):
        p = points[j]
        gap = abs(p.tick - t)
        if gap > 16:
            break
        if gap >= 3 and p.strong and not p.covered:
            wing.append(p)
            if len(wing) == 10:
                break
    if len(wing) < 3 or abs(wing[0].tick - t) > 6:
        return None
    gear = tuple(median(v) for v in zip(*(p.gear for p in wing), strict=True))
    if median(dist(p.gear, gear) for p in wing) > 0.25:
        return None
    colors = Counter(p.color for p in wing if p.color)
    clear = next((c for c, n in colors.items() if n >= 3 and 4 * n >= 3 * colors.total()), 0)
    return wing, gear, clear


def _error(a: list[ContactPoint], b: list[ContactPoint]) -> float:
    """Mean endpoint error in body heights using motion from each side."""
    p, q = a[0], b[0]
    dt = q.tick - p.tick

    def miss(origin: ContactPoint, far: ContactPoint) -> float:
        ratio = dt / (far.tick - origin.tick)
        return hypot(
            q.x - p.x - ratio * (far.x - origin.x), q.y - p.y - ratio * (far.y - origin.y)
        )

    return (miss(p, a[-1]) + miss(q, b[-1])) / (p.h + q.h)


def _evidence(
    left: _Wing | None, right: _Wing | None, before: _Wing | None, after: _Wing | None
) -> bool:
    if not left or not right or not before or not after:
        return False
    if len({v[2] for v in (left, right, before, after) if v[2]}) > 1:
        return False
    a, ga, _ = left
    b, gb, _ = right
    x, gx, _ = before
    y, gy, _ = after
    # Both original paths must change clothing and both alternatives must fit.
    stay = min(dist(ga, gb), dist(gx, gy))
    cross = max(dist(ga, gy), dist(gx, gb))
    if stay < 0.35 or cross > 0.30 or stay - cross < 0.10:
        return False
    u, v = _error(a, y), _error(x, b)
    return max(u, v) <= 1.0 and _error(a, b) + _error(x, y) >= u + v + 0.4


def gear_cuts(paths: list[list[ContactPoint]]) -> dict[int, set[int]]:
    """Return offsets to cut before on each affected path in one continuous 5 Hz view.

    Paths have strictly increasing ticks. Include paths without readable numbers.
    A cut supplies neither a replacement link nor a jersey assignment.
    """
    by_tick: dict[int, list[tuple[int, int, ContactPoint]]] = defaultdict(list)
    for k, points in enumerate(paths):
        for i in range(3, len(points) - 3):
            p = points[i]
            by_tick[p.tick].append((k, i, p))
    cuts: dict[int, set[int]] = defaultdict(set)
    for t, entries in by_tick.items():
        wings: dict[int, tuple[_Wing | None, _Wing | None]] = {}
        for (k, i, p), (other, j, q) in combinations(entries, 2):
            if p.color and q.color and p.color != q.color:
                continue
            if hypot(p.x - q.x, p.y - q.y) > 0.25 * (p.h + q.h):
                continue
            pair = ((k, i), (other, j))
            for key, at in pair:
                if key not in wings:
                    points = paths[key]
                    wings[key] = _sample(points, at, -1), _sample(points, at, 1)
            if _evidence(*wings[k], *wings[other]):
                # Isolate the whole overlap, even for a follow started inside it.
                for key, at in pair:
                    points = paths[key]
                    for r in range(max(1, at - 3), min(len(points), at + 5)):
                        if points[r - 1].tick <= t + 3 and points[r].tick >= t - 3:
                            cuts[key].add(r)
    return dict(cuts)
