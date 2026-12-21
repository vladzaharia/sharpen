"""Resolve simultaneous endings and starts on adjacent replay exposures."""

from __future__ import annotations

import math
from bisect import bisect_left
from collections import Counter, defaultdict
from collections.abc import Iterator
from itertools import pairwise

from .paths import ContactPoint, Path

Trace = list[ContactPoint]


def disruption(p: ContactPoint, q: ContactPoint) -> float:
    h = (p.h + q.h) * 0.5
    dx, dy = q.x - p.x, q.y - p.y
    residual = [
        math.hypot(dx - sign * v[0], dy - sign * v[1]) / h
        for sign, v in ((1, p.forward), (-1, q.backward))
        if v
    ]
    motion = sum(residual) / len(residual) if residual else 0.49 * math.hypot(dx, dy) / h
    return (
        math.dist(p.shirt, q.shirt) * 0.56
        + 0.25 * math.dist(p.gear, q.gear)
        + 0.6 * abs(math.log(p.h / q.h))
        + 0.58 * motion
        + 0.1 * min(4, q.tick - p.tick - 1)
    )


def _break_conflicts(path: Path) -> list[Path]:
    # A repeated *different* print around an occlusion can stop a follow
    # even if those views are too weak to name the returning skater. A
    # single contrary digit on an uninterrupted route is often a fold.
    obs = path.points
    reports = dict(path.reads)
    candidates = [
        (p.tick, p.vote)
        for p in obs
        if p.strong
        and p.vote
        and (p.vote.network > 0.70 or (p.vote.template and p.vote.strength > 0.67))
    ]
    if len({v.key for _, v in candidates}) < 2:
        return [path]
    for i, (first, vote) in enumerate(candidates):
        distinct: dict[int, int] = {}
        confident = 0
        for t, v in candidates[i : i + 8]:
            if t - first > 7:
                break
            if v.key != vote.key:
                if v.strength > 0.73:
                    break
                continue
            if v.stamp not in distinct:
                distinct[v.stamp] = t
                confident += v.strength > 0.75
        if len(distinct) >= 3 and confident >= 2:
            for t in distinct.values():
                reports[t] = vote.key
    cuts = []
    for (first, left), (last, right) in pairwise(sorted(reports.items())):
        if left == right:
            continue
        lo = bisect_left(obs, first, key=lambda p: p.tick)
        hi = bisect_left(obs, last, key=lambda p: p.tick)
        score, edge = max((disruption(obs[k], obs[k + 1]), k + 1) for k in range(lo, hi))
        if score > 0.8 and (
            obs[edge].tick > obs[edge - 1].tick + 1
            or obs[edge].crowded
            or obs[edge - 1].crowded
        ):
            cuts.append(edge)
    if not cuts:
        return [path]
    return [Path(obs[start:end]) for start, end in pairwise([0, *cuts, len(obs)])]


def _residual(left: Trace, right: Trace) -> float:
    """Check the step against velocity on *both* sides, in body heights."""
    p, q = left[-1], right[0]
    h = (p.h + q.h) * 0.5
    dx, dy = q.x - p.x, q.y - p.y
    if p.tick + 1 != q.tick or math.hypot(dx, dy) > h or max(p.h, q.h) > 1.39 * min(p.h, q.h):
        return math.inf
    before, after = left[-4], right[3]
    a = math.hypot(
        dx - (p.x - before.x) / (p.tick - before.tick),
        dy - (p.y - before.y) / (p.tick - before.tick),
    )
    b = math.hypot(
        dx - (after.x - q.x) / (after.tick - q.tick),
        dy - (after.y - q.y) / (after.tick - q.tick),
    )
    return (0.3 * min(a, b) + 0.7 * max(a, b)) / h


def _smooth(left: Trace, right: Trace) -> bool:
    p, q = left[-1], right[0]
    return (
        p.strong
        and q.strong
        and _residual(left, right) < 0.21
        and math.dist(p.shirt, q.shirt) < 0.38
        and math.dist(p.gear, q.gear) < 0.45
    )


def _ends(paths: list[Path]) -> tuple[dict[int, list[Path]], dict[int, list[Path]]]:
    before: dict[int, list[Path]] = defaultdict(list)
    after: dict[int, list[Path]] = defaultdict(list)
    for path in paths:
        if len(path.points) >= 4:
            before[path.last.tick].append(path)
            after[path.first.tick].append(path)
    return before, after


def _exchanges(paths: list[Path]) -> Iterator[tuple[Path, Path, Path, int]]:
    # Fast skaters in the same colour can fool optical flow in both
    # directions. If two were visible before AND after, account for both.
    before, after = _ends(paths)
    for path in paths:
        points = path.points
        for i in range(4, len(points) - 3):
            p, q = points[i - 1], points[i]
            if (
                p.tick + 1 != q.tick
                or not (p.crowded or q.crowded)
                or p.tick not in before
                or q.tick not in after
            ):
                continue
            a, b = points[i - 4 : i], points[i : i + 4]
            if _residual(a, b) < 0.42:
                continue
            incoming = [x for x in before[p.tick] if _smooth(x.points, b)]
            outgoing = [y for y in after[q.tick] if _smooth(a, y.points)]
            if len(incoming) == len(outgoing) == 1:
                x, y = incoming[0], outgoing[0]
                if (
                    _residual(x.points, y.points) >= 0.42
                    and not any(_smooth(z.points, y.points) for z in before[p.tick])
                    and not any(_smooth(x.points, z.points) for z in after[q.tick])
                ):
                    yield path, x, y, i


def _exchange(paths: list[Path]) -> list[Path]:
    choices = list(_exchanges(paths))
    counts = Counter(z for path, x, y, _ in choices for z in (path, x, y))
    replacements: dict[Path, list[Path]] = {}
    for path, x, y, i in choices:
        if any(counts[z] != 1 for z in (path, x, y)):
            continue
        a = Path(path.points[:i] + y.points)
        b = Path(x.points + path.points[i:])
        if len(set(a.reads.values())) <= 1 and len(set(b.reads.values())) <= 1:
            replacements[path] = [a, b]
            replacements[x], replacements[y] = [], []
    return [p for path in paths for p in replacements.get(path, [path])]


def _shoulders(a: Path, b: Path) -> bool:
    # A changing pose can move the bottom of a detection by more than a
    # skate length. Test the upper body against the measured flow instead.
    # Keep the short-window velocity, kit and surrounding gear checks.
    p, q = a.last, b.first
    if not (p.forward and q.backward and p.strong and q.strong):
        return False
    if (
        (a.key and b.key and a.key != b.key)
        or (a.color and b.color and a.color != b.color)
        or (p.color and q.color and p.color != q.color)
    ):
        return False
    h = (p.h + q.h) * 0.5
    dx, dy = q.x - p.x, q.y - p.y - 0.22 * (q.h - p.h)
    u, v = p.forward
    if not (
        0.108 * h < math.hypot(dx, dy) < 0.95 * h and 0.15 * h <= abs(p.h - q.h) < 0.22 * h
    ):
        return False
    if not (
        math.hypot(u + q.backward[0], v + q.backward[1]) < 0.025 * h
        and math.hypot(dx - u, dy - v) < 0.075 * h
        and math.hypot(dx + q.backward[0], dy + q.backward[1]) < 0.075 * h
        and math.dist(a.end.equipment, b.start.equipment) < 0.34
        and math.dist(p.shirt, q.shirt) < 0.42
        and math.dist(p.gear, q.gear) < 0.60
        and _residual(a.points, b.points) < 0.14
    ):
        return False
    return all(
        x.tick + 1 == y.tick
        and x.strong
        and y.strong
        and (y.x - x.x) * dx + (y.y - x.y) * dy > 0
        for x, y in ((a.points[-2], p), (q, b.points[1]))
    )


def _continuous(a: Path, b: Path) -> bool:
    # A stick included in a wide box can move the shirt crop onto white
    # ice. Require independent flow in both directions and stable equipment.
    p, q = a.last, b.first
    if not (p.forward and q.backward and p.strong and q.strong):
        return False
    h = (p.h + q.h) * 0.5
    dx, dy = q.x - p.x, q.y - p.y
    # The longer baseline can hide an immediate reversal at the seam.
    for u, v in ((a.points[-2], p), (q, b.points[1])):
        if u.tick + 1 != v.tick or (
            (v.x - u.x) * dx + (v.y - u.y) * dy < 0
            and math.hypot(v.x - u.x, v.y - u.y) > 0.08 * h
        ):
            return False
    return (
        math.hypot(dx, dy) > 0.108 * h
        and abs(p.h - q.h) < 0.15 * h
        and math.hypot(dx - p.forward[0], dy - p.forward[1]) < 0.105 * h
        and math.hypot(dx + q.backward[0], dy + q.backward[1]) < 0.105 * h
        and _residual(a.points, b.points) < 0.14
        and math.dist(p.gear, q.gear) < 0.33
        and math.dist(p.shirt, q.shirt) < 0.79
    )


def resolve(paths: list[Path]) -> list[Path]:
    paths = [p for path in _exchange(paths) for p in _break_conflicts(path)]
    left, right = _ends(paths)
    candidates = [
        (a, b)
        for tick in left
        for b in right.get(tick + 1, [])
        for a in left[tick]
        if _continuous(a, b) or _shoulders(a, b)
    ]
    outgoing = Counter(a for a, b in candidates)
    incoming = Counter(b for a, b in candidates)
    links = {a: b for a, b in candidates if outgoing[a] == incoming[b] == 1}
    used = set(links.values())
    result = []
    for path in paths:
        if path in used:
            continue
        chain = [path]
        while chain[-1] in links:
            chain.append(links[chain[-1]])
        if len(chain) > 1:
            joined = Path([p for a in chain for p in a.points])
            if len(set(joined.reads.values())) <= 1:
                result.append(joined)
                continue
        result.extend(chain)
    return result
