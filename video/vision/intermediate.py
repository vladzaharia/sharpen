"""Reattach one observed, isolated box between independently legible paths."""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from collections.abc import Iterable
from itertools import pairwise
from statistics import median

from .detection import Point
from .paths import ContactPoint
from .prints import Track

Trace = list[ContactPoint]


def _position(p: ContactPoint) -> Point:
    return p.x, p.y - 0.14 * p.h


def _velocity(p: ContactPoint, q: ContactPoint) -> Point:
    x, y = _position(p)
    u, v = _position(q)
    return (u - x) / (q.tick - p.tick), (v - y) / (q.tick - p.tick)


def _median(values: Iterable[Point]) -> Point:
    x, y = zip(*values, strict=True)
    return median(x), median(y)


def _round_trip(p: ContactPoint, q: ContactPoint) -> float:
    if (
        not p.forward
        or not q.backward
        or not all(math.isfinite(x) for x in (*p.forward, *q.backward))
    ):
        return math.inf
    return math.hypot(p.forward[0] + q.backward[0], p.forward[1] + q.backward[1])


def _consistent(side: Trace, velocity: Point, height: float) -> bool:
    # Fit the approach and departure independently of the two steps over
    # the break. Both positions and local image motion have to agree.
    origin = side[0]
    if len(side) < 5 or abs(origin.tick - side[4].tick) != 4:
        return False
    if math.dist(_median(_velocity(origin, q) for q in side[2:5]), velocity) >= 0.1 * height:
        return False
    flows = []
    for u, w in pairwise(side[:5]):
        p, q = (u, w) if u.tick < w.tick else (w, u)
        if p.forward and q.backward and _round_trip(p, q) < 0.1 * height:
            flows.append(
                ((p.forward[0] - q.backward[0]) / 2, (p.forward[1] - q.backward[1]) / 2)
            )
    return len(flows) >= 2 and math.dist(_median(flows), velocity) < 0.1 * height


def _independent(a: Track, b: Track) -> bool:
    def stamps(t: Track) -> set[int]:
        return {
            z.vote.stamp
            for z in t.points
            if z.vote and z.vote.key == t.key and z.tick in t.reads
        }

    left, right = stamps(a), stamps(b)
    return min(len(left - right), len(right - left)) >= 2


def _standalone(t: Track, middle: ContactPoint) -> bool:
    return (
        not t.key
        and not t.reads
        and not t.color
        and all(
            z.vote is None
            and (
                z is middle
                or (
                    not z.strong
                    and z.score < 0.1
                    and z.covered
                    and not z.color
                    and abs(z.tick - middle.tick) > 1
                )
            )
            for z in t.points
        )
    )


def _between(
    a: Track,
    b: Track,
    rows: dict[int, Trace],
    owners: dict[ContactPoint, int],
    tracks: list[Track],
    protected: set[ContactPoint],
) -> ContactPoint | None:
    p, q = a.points[-1], b.points[0]
    if (
        not a.key
        or a.key != b.key
        or not a.color
        or a.color != b.color
        or p.color != a.color
        or q.color != a.color
        or p in protected
        or q in protected
        or abs(math.log(p.h / q.h)) >= 0.12
    ):
        return None
    height = (p.h + q.h) / 2
    velocity = _velocity(p, q)
    if math.hypot(*velocity) > 1.05 * height:
        return None
    left, right = a.points[-6:][::-1], b.points[:6]
    if not _consistent(left, velocity, height) or not _consistent(right, velocity, height):
        return None
    gears = [
        tuple(median(col) for col in zip(*(z.gear for z in side), strict=True))
        for side in (left, right)
    ]
    if math.dist(*gears) >= 0.30 or not _independent(a, b):
        return None
    for z in a.points[-16:] + b.points[:16]:
        if z.strong and not z.covered and z.color not in (0, a.color):
            return None
    # An unassigned or weak point may block an otherwise good join.
    # Also check for plausible short rivals just outside these five samples.
    neighborhood = []
    for tick in range(p.tick - 3, q.tick + 4):
        # Follow the measured velocity on either approach. A fast rival
        # may be well outside a fixed search around the gap. A tiny covered
        # fragment far away in time cannot supply a competing route.
        if tick < p.tick - 1 or tick > q.tick + 1:
            dt = tick - p.tick
            x, y = _position(p)
            predicted = x + velocity[0] * dt, y + velocity[1] * dt
            if any(
                z not in left
                and z not in right
                and not (z.covered and not z.strong and z.h < height * 0.55)
                and math.dist(_position(z), predicted) < 0.45 * (height + z.h)
                for z in rows.get(tick, [])
            ):
                return None
            continue
        neighbors = [
            z
            for z in rows.get(tick, [])
            if min(
                math.dist(_position(z), _position(end)) / ((z.h + end.h) / 2) for end in (p, q)
            )
            < 0.9
        ]
        if len(neighbors) != 1:
            return None
        neighborhood.append(neighbors[0])
    point = neighborhood[2]
    if (
        neighborhood[:2] != a.points[-2:]
        or neighborhood[3:] != b.points[:2]
        or point in protected
        or point not in owners
        or not _standalone(tracks[owners[point]], point)
    ):
        return None
    if any(
        (
            not x.strong
            or x.covered
            or x.crowded
            or x.color not in (0, a.color)
            or (x.vote and x.vote.key != a.key)
        )
        for x in neighborhood
    ):
        return None
    for u, w in pairwise(neighborhood):
        tolerance = 0.025 if point is u or point is w else 0.06
        if (
            _round_trip(u, w) > tolerance * height
            or not u.forward
            or math.dist(_velocity(u, w), u.forward) > 0.125 * height
            or abs(math.log(u.h / w.h)) > 0.16
        ):
            return None
    return point


def reconnect(
    tracks: list[Track],
    *,
    observations: Iterable[Trace] = (),
    protected: set[ContactPoint] | None = None,
) -> list[Track]:
    starts: dict[int, list[int]] = defaultdict(list)
    for i, t in enumerate(tracks):
        if t.key and t.color and len(t.points) >= 5:
            starts[t.points[0].tick].append(i)
    possible = [
        (i, j)
        for i, t in enumerate(tracks)
        if t.key and t.color and len(t.points) >= 5
        for j in starts.get(t.points[-1].tick + 2, [])
        if tracks[j].key == t.key and tracks[j].color == t.color
    ]
    if not possible:
        return tracks
    owners = {p: i for i, t in enumerate(tracks) for p in t.points}
    rows: dict[int, Trace] = defaultdict(list)
    for p in owners:
        rows[p.tick].append(p)
    for row in observations:
        for p in row:
            if p not in owners:
                rows[p.tick].append(p)
    joins = []
    degree: Counter[int] = Counter()
    for i, j in possible:
        middle = _between(tracks[i], tracks[j], rows, owners, tracks, protected or set())
        if middle is not None:
            joins.append((i, j, middle))
            degree.update([i, j, owners[middle]])
    replaced: dict[int, list[Track]] = {}
    for i, j, middle in joins:
        k = owners[middle]
        if degree[i] != 1 or degree[j] != 1 or degree[k] != 1:
            continue
        a, b = tracks[i], tracks[j]
        replaced[i] = [Track([*a.points, middle, *b.points], a.key, a.reads | b.reads, a.color)]
        replaced[j] = []
        replaced[k] = [Track([p], None, {}) for p in tracks[k].points if p is not middle]
    return (
        [item for i, t in enumerate(tracks) for item in replaced.get(i, [t])]
        if replaced
        else tracks
    )
