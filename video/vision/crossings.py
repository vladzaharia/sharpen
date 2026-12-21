"""Resolve short occlusions in one uninterrupted shot of the same camera."""

from __future__ import annotations

import math
from bisect import bisect_left
from collections import defaultdict
from collections.abc import Iterator
from itertools import pairwise

import numpy as np
from numpy.typing import NDArray

from .junctions import disruption, resolve
from .paths import MAX_STEPS, ContactPoint, Path, bilateral, join, reverse_gap
from .shirt import Key


def _breaks(obs: list[ContactPoint]) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    # Compare local clothing on both sides of each possible crossing. Use a
    # wider interval than a glove crossing the torso or a single bad detection.
    n = len(obs)
    f = np.array([(*p.shirt, *p.gear, p.x, p.y, p.h, p.tick) for p in obs], np.float64)
    sums = np.cumsum(np.vstack((np.zeros((1, f.shape[1])), f)), axis=0)
    i = np.arange(1, n)
    left = (sums[i] - sums[np.maximum(i - 8, 0)]) / np.minimum(8, i)[:, None]
    right = (sums[np.minimum(n, i + 8)] - sums[i]) / np.minimum(8, n - i)[:, None]
    delta = right - left
    weight = 0.72 + 0.28 * np.minimum(1, np.minimum(i, n - i) / 5)
    shirt = np.linalg.norm(delta[:, :3], axis=1)
    gear = np.linalg.norm(delta[:, 3:-4], axis=1)
    size = np.abs(np.log(left[:, -2] / right[:, -2]))
    change = weight * (np.hypot(shirt, gear * 0.55) + 0.29 * size)

    # An abrupt, persistent switch in equipment is evidence of a bad join
    # even when motion is smooth and the two sweaters look identical.
    change = np.where(
        (i >= 5) & (n - i >= 5) & (gear > 0.62),
        np.maximum(change, 0.49 + (gear - 0.62)),
        change,
    )

    before = f[np.maximum(i - 4, 0), -4:]
    after = f[np.minimum(i + 3, n - 1), -4:]
    a, b = f[i - 1, -4:], f[i, -4:]
    dt = b[:, 3:] - a[:, 3:]
    speed = (b[:, :2] - a[:, :2]) / dt
    prior = (a[:, :2] - before[:, :2]) / np.maximum(1, a[:, 3:] - before[:, 3:])
    later = (after[:, :2] - b[:, :2]) / np.maximum(1, after[:, 3:] - b[:, 3:])
    motion = (
        np.linalg.norm(speed - 0.5 * (prior + later), axis=1) * 2 / (left[:, -2] + right[:, -2])
    )
    close = np.asarray([p.crowded for p in obs])
    effort = (
        change
        + 0.45 * motion
        + 0.09 * (close[1:] | close[:-1])
        + np.minimum(0.22, 0.05 * (dt[:, 0] - 1))
    )
    return np.asarray(change, dtype=np.float64), np.asarray(effort, dtype=np.float64)


def _split(path: Path, *, initial: bool = False) -> list[Path]:
    obs = path.points
    if len(obs) < 4:
        return [path]
    changes = [(t, u) for (t, x), (u, y) in pairwise(sorted(path.reads.items())) if x != y]
    if not changes and not initial:
        return [path]
    change, effort = _breaks(obs)
    splits = []
    if initial:
        eligible = np.flatnonzero((change > 0.48) | (effort > 0.82))
        blocked: set[int] = set()
        for j in eligible[np.argsort(-effort[eligible])]:
            k = int(j) + 1
            if k not in blocked:
                splits.append(k)
                blocked.update(range(k - 4, k + 5))
    if changes:
        loc = {p.tick: i for i, p in enumerate(obs)}
        for first, second in changes:
            lo, hi = loc[first], loc[second]
            if not any(lo < k <= hi for k in splits):
                splits.append(lo + int(np.argmax(effort[lo:hi])) + 1)
    if not splits:
        return [path]
    return [Path(obs[start:end]) for start, end in pairwise([0, *sorted(splits), len(obs)])]


def _pairs(paths: list[Path]) -> Iterator[tuple[Path, Path, int, int]]:
    events: dict[Key, list[tuple[int, Path]]] = defaultdict(list)
    for path in paths:
        if path.strong and path.key:
            for t in path.reads:
                events[path.key].append((t, path))
    for group in events.values():
        group.sort(key=lambda item: item[0])
        # A number appearing twice at one instant cannot break a tie.
        # Time-disjoint paths already had to pass the mutual endpoint
        # test. Repair can only exchange tails of overlapping trajectories.
        collisions = {t for (t, _), (u, _) in pairwise(group) if t == u}
        for (t, a), (u, b) in pairwise(group):
            if (
                t + 1 < u <= t + 380
                and a is not b
                and t not in collisions
                and u not in collisions
                and b.first.tick <= a.last.tick
            ):
                yield a, b, t, u


def _fit(a: Path, b: Path) -> float:
    # Test on geometry, clothing and measured motion alone. Matching digits
    # can flag a possible exchange but cannot pay for an implausible move.
    p, q = a.last, b.first
    x, y = a.end, b.start
    dt = q.tick - p.tick
    h = (x.h + y.h) * 0.5
    vx, vy = (q.x - p.x) / dt, (q.y - p.y) / dt
    if math.hypot(vx, vy) > 1.15 * h or reverse_gap(a, b):
        return math.inf
    errors = []
    for velocity, flow, sign, valid in (
        (x.velocity, p.forward, 1, len(a.points) > 1),
        (y.velocity, q.backward, -1, len(b.points) > 1),
    ):
        if flow or valid:
            u, w = velocity
            if flow:
                k = 0.41 if valid else 1.0
                u = (1 - k) * u + sign * k * flow[0]
                w = (1 - k) * w + sign * k * flow[1]
            errors.append(math.hypot(vx - u, vy - w) / h)
    if not errors or max(errors) > 0.74 or min(errors) > 0.43:
        return math.inf
    size = abs(math.log(x.h / y.h))
    shirt = math.dist(x.exposed, y.exposed)
    gear = math.dist(x.equipment, y.equipment)
    if size > 0.61 or shirt > 0.41 or gear > 0.58:
        return math.inf
    return (
        sum(errors) / len(errors)
        + 0.08 * math.hypot(vx, vy) / h
        + 0.26 * size
        + 0.89 * shirt
        + 0.38 * gear
        + 0.025 * (dt - 1)
    )


def _cross(a: Path, b: Path, start: int, end: int) -> tuple[float, list[Path]] | None:
    if not (a.color and b.color and a.color != b.color):
        return _splice(a, b, start, end)
    # A longer stretch after a switch can dominate a path's overall shade.
    # Only reopen the question if both local runs independently establish
    # the same kit and digits. Keep unrelated runs entirely separate.
    left, right = separate_colors(a), separate_colors(b)
    if len(left) == len(right) == 1:
        return None
    x = next((p for p in left if start in p.reads), None)
    y = next((p for p in right if end in p.reads), None)
    if (
        not x
        or not y
        or not x.strong
        or not y.strong
        or y.first.tick > x.last.tick
        or not x.color
        or x.color != y.color
        or x.key != a.key
        or y.key != b.key
    ):
        return None
    result = _splice(x, y, start, end, local=True)
    if result is None:
        return None
    cost, parts = result
    return cost, parts + [p for p in left + right if p is not x and p is not y]


def _splice(
    a: Path, b: Path, start: int, end: int, *, local: bool = False
) -> tuple[float, list[Path]] | None:
    # A pair of matching witnesses on different paths is a reason to inspect
    # a nearby crossing. Compare the proposed exchange against the old edges.
    left, right = a.points, b.points
    first = bisect_left(left, max(start, b.first.tick - MAX_STEPS), key=lambda p: p.tick)
    second = bisect_left(right, start + 1, key=lambda p: p.tick)
    best = None
    for i in range(first, len(left)):
        p = left[i]
        if p.tick >= end:
            break
        for j in range(second, len(right)):
            q = right[j]
            dt = q.tick - p.tick
            if dt > MAX_STEPS or q.tick > end:
                break
            if dt < 1:
                second = j + 1
                continue
            if math.hypot(p.x - q.x, p.y - q.y) > min(0.77 * dt, 1.82) * (p.h + q.h) * 0.5:
                continue
            cost = _fit(Path(left[max(0, i - 8) : i + 1]), Path(right[j : j + 9]))
            if cost > 0.79:
                continue
            prior = disruption(p, left[i + 1]) if i + 1 < len(left) else 0.58
            later = disruption(right[j - 1], q) if j else 0.58
            # Parallel motion with two stable original links is not a
            # crossing, even if the apparent ink and digits match.
            if (prior if i + 1 < len(left) else 0) + (later if j else 0) < 0.22:
                continue
            cost += 0.011 * dt - 0.33 * (min(0.87, prior) + min(0.87, later))
            if cost <= 0.27 and (best is None or cost < best[0]):
                best = (cost, i, j)
    if best is None:
        return None
    cost, i, j = best
    if local:
        # Never exchange both tails on a color exception. Both sides of
        # this one splice must still identify themselves after trimming.
        if i + 1 < len(left) and j:
            return None
        prefix, suffix = Path(left[: i + 1]), Path(right[j:])
        if (
            prefix.color != a.color
            or suffix.color != b.color
            or start not in prefix.reads
            or end not in suffix.reads
        ):
            return None
    path = Path(left[: i + 1] + right[j:])
    if path.key != a.key:
        return None
    # Keep all original detections exactly once. Do not silently assume the
    # second skater took the complementary path through a multi-way crossing.
    front, back = right[:j], left[i + 1 :]
    if (
        front
        and back
        and 0 < back[0].tick - front[-1].tick <= MAX_STEPS
        and _fit(Path(front), Path(back)) < 0.67
    ):
        trial = Path(front + back)
        if len(set(trial.reads.values())) <= 1:
            return cost, [path, trial]
    return cost, [path, *(Path(seq) for seq in (front, back) if seq)]


def _shirt_contrast(rows: list[list[ContactPoint]]) -> dict[ContactPoint, int]:
    """Learn a veto from this shot only. Ink never establishes home or away."""
    points = [p for row in rows for p in row if p.strong]
    candidates = [
        (p, p.vote) for p in points if p.vote and p.vote.template and p.vote.strength > 0.65
    ]
    samples = []
    for dark in (False, True):
        group = [(p, v) for p, v in candidates if v.key[1] == dark]
        if len(group) < 12 or len({v.key[0] for _, v in group}) < 2:
            return {}
        samples.append(np.asarray([p.shirt for p, _ in group]))
    a, b = (np.median(m, axis=0) for m in samples)
    spread = np.maximum(
        0.135,
        np.mean(
            [
                1.48 * np.median(np.abs(m - c), axis=0)
                for m, c in zip(samples, (a, b), strict=True)
            ],
            axis=0,
        ),
    )
    axis = (b - a) / (spread**2)
    separation = axis @ (b - a)
    if separation < 6:
        return {}
    axis /= separation
    # Both groups have to be coherent. Multi-colour practices or
    # similarly coloured kits often have no such separation.
    if (
        np.mean(((samples[0] - a) @ axis) > 0.38) > 0.1
        or np.mean(((samples[1] - a) @ axis) < 0.62) > 0.1
    ):
        return {}
    values = np.asarray([p.shirt for p in points])
    projection = (values - a) @ axis
    pale = (projection <= 0.30) & (np.linalg.norm(values - a, axis=1) < 0.55)
    dark_ink = (projection >= 0.70) & (np.linalg.norm(values - b, axis=1) < 0.55)
    return dict(zip(points, np.where(pale, -1, np.where(dark_ink, 1, 0)).tolist(), strict=True))


def _separate(path: Path, contrast: dict[ContactPoint, int]) -> list[Path]:
    # Require sustained disagreement. A glove or passing arm occluding
    # the sweater for a single sample must not split a path.
    if not contrast or len(path.points) < 4:
        return [path]
    obs = path.points
    confident = [(i, contrast[p]) for i, p in enumerate(obs) if contrast.get(p)]
    stable = [
        (i, shade)
        for (i, shade), (j, other) in pairwise(confident)
        if shade == other and j - i <= 3
    ]
    cuts = []
    for (i, shade), (j, other) in pairwise(stable):
        if shade != other:
            edge = max(range(i + 1, j), key=lambda k: disruption(obs[k], obs[k + 1]))
            cuts.append(edge + 1)
    if not cuts:
        return [path]
    return [Path(obs[start:end]) for start, end in pairwise([0, *cuts, len(obs)])]


def separate_colors(path: Path) -> list[Path]:
    # One frame of another sleeve crossing a box is not a switch. Two
    # distinct runs of clear, repeated fabric break even a perfect motion
    # match with identical digits. Put the break at the strongest change.
    obs = path.points
    clear = [(i, p.color) for i, p in enumerate(obs) if p.color and p.strong and not p.covered]
    previous = None
    cuts = []
    for j in range(2, len(clear)):
        i, color = clear[j]
        start = clear[j - 2][0]
        if (
            color != clear[j - 1][1]
            or color != clear[j - 2][1]
            or obs[i].tick - obs[start].tick > 4
        ):
            continue
        if previous and previous[1] != color:
            split = max(range(previous[0], start), key=lambda k: disruption(obs[k], obs[k + 1]))
            cuts.append(split + 1)
        previous = (i, color)
    if not cuts:
        return [path]
    return [Path(obs[start:end]) for start, end in pairwise([0, *cuts, len(obs)])]


def link(
    rows: list[list[ContactPoint]], *, protected: set[ContactPoint] | None = None
) -> list[Path]:
    paths = [p for chain in bilateral(rows) for p in _split(chain, initial=True)]
    # Resolve short, well-supported continuations before considering longer
    # occlusions. A mutual margin is required in both time directions.
    for steps, ceiling, margin in (
        (1, 0.605, 0.042),
        (3, 0.70, 0.052),
        (5, 0.776, 0.060),
        (8, 0.86, 0.06),
        (MAX_STEPS, 0.89, 0.06),
    ):
        paths = join(paths, steps, ceiling, margin)
    paths = join([p for chain in paths for p in _split(chain)], MAX_STEPS, 0.908, 0.06)
    paths = [p for chain in paths for p in _split(chain)]
    for _ in range(3):
        choices = []
        for a, b, t, u in _pairs(paths):
            match = _cross(a, b, t, u)
            if match:
                choices.append((a, b, *match))
        if not choices:
            break
        replace: dict[Path, list[Path]] = {}
        for a, b, _, group in sorted(choices, key=lambda item: item[2]):
            if a not in replace and b not in replace:
                replace[a], replace[b] = group, []
        paths = [p for path in paths for p in replace.get(path, [path])]
    contrast = _shirt_contrast(rows)
    resolved = resolve(paths)
    if protected is not None:
        # A later split is an explicit veto, never an opportunity to
        # recover an isolated detection at an earlier boundary.
        for group in (paths, resolved):
            protected.update(p for path in group for p in path.points[1:-1])
    return [
        part
        for path in resolved
        for run in _separate(path, contrast)
        for part in separate_colors(run)
        if part.strong
    ]
