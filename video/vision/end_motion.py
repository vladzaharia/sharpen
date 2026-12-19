"""Local sampling hints for skater-only panoramic scrimmages.

Moving specks include sticks, jerseys and compression noise. An observation
can prioritize an existing review opportunity. It cannot add a puck position,
a goal, a jersey reading or a new video interval.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .goal_frame import goal_frame, same_goal

CROP_SHAPE = (200, 640)
# One 20 s span, reusing the last four seconds for motion near a seam.
_BLOCK = 600
_OVERLAP = 120
_Plane = NDArray[np.uint8]
_Hint = tuple[int, float]


@dataclass(slots=True)
class _Spot:
    along: float
    depth: float
    size: int
    contrast: int
    step: tuple[float, float, int] | None = None


def _spots(frame: _Plane, still: _Plane, post: tuple[int, int]) -> list[_Spot]:
    delta = cv.subtract(still, frame)
    foreground = cv.bitwise_and(cv.inRange(delta, 24, 255), cv.inRange(frame, 0, 149))
    n, _, stats, centers = cv.connectedComponentsWithStats(foreground, connectivity=8)
    # A noisy or interrupted feed must not create unbounded associations.
    if n > 256:
        return []
    sizes = stats[:, 4]
    small = np.flatnonzero((sizes >= 2) & (sizes <= 49) & (stats[:, 2] <= 12) & (stats[:, 3] <= 8))
    if len(small) > 64:
        return []
    out = []
    for i in small:
        x, y, w, h, size = map(int, stats[i])
        if (
            min(x, y, 320 - x - w, 200 - y - h) < 4
            or size < 0.35 * w * h
            or not 0.55 * h <= w <= 5 * h
        ):
            continue
        if cv.countNonZero(foreground[y - 3 : y + h + 3, x - 3 : x + w + 3]) > size + 3:
            continue
        contrast = int(delta[y : y + h, x : x + w].max())
        if contrast < 34:
            continue
        # A local coordinate system along the goal line and out onto the ice.
        # No claim about physical depth, goal-line crossing or possession.
        dx, dy = (round(float(a) * 4) / 4 - b for a, b in zip(centers[i], post, strict=True))
        along, depth = (dx - 0.40 * dy) / 1.077, (dy + 0.40 * dx) / 1.077
        if -65 <= depth <= 120 and -110 <= along <= 180:
            out.append(_Spot(along, depth, size, contrast))
    return out if len(out) <= 16 else []


def _motion(spots: list[_Spot], previous: list[_Spot]) -> None:
    """Link only reciprocal, unambiguous matches between successive exposures."""
    # Do not hop between fixed specks. A close stationary match rules out
    # both endpoints even when a different velocity would point at the net.
    fixed = set()
    still = set()
    incoming: list[list[tuple[float, int]]] = [[] for _ in spots]
    outgoing: list[list[tuple[float, int]]] = [[] for _ in previous]
    steps = {}
    for i, spot in enumerate(spots):
        for j, prior in enumerate(previous):
            u, v = spot.along - prior.along, spot.depth - prior.depth
            speed = math.hypot(u, v)
            if speed <= 1.0:
                fixed.add(i)
                still.add(j)
                continue
            if speed > 40 or v > 3.5:
                continue
            # Prefer a clear continuation. Otherwise restart with the
            # closest plausible neighbour. Only continuations may score.
            cost = 2 + speed
            length = 1
            if prior.step:
                a, b, k = prior.step
                error = math.hypot(u - a, v - b) / (0.9 + 0.26 * speed)
                if error <= 1:
                    cost = error
                    length = k + 1
            incoming[i].append((cost, j))
            outgoing[j].append((cost, i))
            steps[i, j] = (u, v, length)

    def best(options: list[tuple[float, int]]) -> int | None:
        if not options:
            return None
        options.sort()
        cost, index = options[0]
        margin = 0.30 if cost <= 1 else max(1.0, 0.1 * (cost - 2))
        return index if len(options) == 1 or options[1][0] - cost > margin else None

    for i, spot in enumerate(spots):
        if i in fixed:
            continue
        match = best(incoming[i])
        if match is not None and match not in still and best(outgoing[match]) == i:
            spot.step = steps[i, match]


def _priority(s: _Spot, u: float, v: float, k: int) -> float:
    speed = math.hypot(u, v)
    if not (
        3 <= s.size <= 20
        and s.contrast >= 40
        and -14 <= s.depth <= 30
        and -22 <= s.along <= 90
        and v < -0.55
        and 1.55 <= speed <= 23
    ):
        return 0
    # Short extrapolation is used for direction only. The timestamp always
    # comes from a measured picture.
    dt = -s.depth / v
    aim = s.along + u * dt
    if not (-4 <= dt <= 8 and -8 <= aim <= 72):
        return 0
    direction = math.exp(-max(0.0, abs(aim - 32) - 24) / 10 - abs(dt) * 0.085)
    size = math.exp(-0.90 * abs(math.log(s.size / 7)))
    pace = min(1.0, speed / 4, -v / 2.3)
    duration = min(1.0, k / 6)
    contrast = min(1.0, (s.contrast - 28) / 55)
    strength = 0.32 * direction + 0.26 * duration + 0.20 * pace + 0.14 * size + 0.08 * contrast
    return strength * (0.72 + 0.28 * min(1.0, speed / 2.8))


def _span(images: _Plane, times: list[int]) -> list[_Hint]:
    # Check each net independently. Full-screen resolution and aspect alone
    # cannot prove that a camera has the assumed sightline or is stationary.
    still = np.median(images[np.linspace(0, len(times) - 1, 31, dtype=int)], axis=0).astype(
        np.uint8
    )
    post = goal_frame(still)
    if post is None:
        return []
    previous: list[_Spot] = []
    hints = []
    for i, (t, frame) in enumerate(zip(times, images, strict=True)):
        spots = _spots(frame, still, post)
        _motion(spots, previous)
        strength = max(
            (_priority(s, *s.step) for s in spots if s.step and s.step[2] >= 2),
            default=0.0,
        )
        # Small local changes can move the posts without a whole-view
        # cut. Require the original net throughout the confirmed motion.
        if (
            strength >= 0.55
            and i >= 2
            and all(same_goal(live, post) for live in images[i - 2 : i + 1])
        ):
            hints.append((t, strength))
        previous = spots
    return hints


def _score(images: _Plane, times: list[int]) -> list[_Hint]:
    # A cut invalidates both motion and calibration. Compare coarse native
    # views independently, including the frames between full-rink samples.
    change = np.abs(np.diff(images[:, ::4, ::4].astype(np.int16), axis=0))
    cuts = np.flatnonzero((change > 24).mean(axis=(1, 2)) > 0.38) + 1
    hints = []
    start = 0
    for stop in [*cuts.tolist(), len(times)]:
        if stop - start >= 31:
            hints.extend(_span(images[start:stop], times[start:stop]))
        start = stop
    return hints


class EndScan:
    def __init__(self) -> None:
        self.hints: list[_Hint] = []
        self._times: list[int] = []
        self._planes: _Plane | None = None
        self._pending = False

    def push(self, at_us: int, crops: _Plane) -> None:
        if self._times and not 30_000 <= at_us - self._times[-1] <= 37_000:
            # Break motion without repeatedly allocating a block for an
            # irregular source. A new span has to establish its own goal.
            self._flush()
            self._pending = False
            self._times.clear()
        if self._planes is None:
            self._planes = np.empty((_BLOCK, *CROP_SHAPE), np.uint8)
        self._planes[len(self._times)] = crops
        self._times.append(at_us)
        self._pending = True
        if len(self._times) == _BLOCK:
            self._flush()
            self._times = self._times[-_OVERLAP:]
            self._planes[:_OVERLAP] = self._planes[-_OVERLAP:]

    def _flush(self) -> None:
        if self._planes is None or not self._pending or len(self._times) < _OVERLAP:
            return
        images = self._planes[: len(self._times)]
        peaks = []
        for view in (images[:, :, :320], images[:, :, 320:]):
            peaks.extend(_score(view, self._times))
        # Keep a bounded set of distinct instants. Later selection also
        # enforces the ordinary exposure, cut, audit and duplicate rules.
        for t, score in sorted(peaks, key=lambda h: (-h[1], h[0])):
            if not any(abs(t - u) < 1_000_000 for u, _ in self.hints[-40:]):
                self.hints.append((t, score))
        self._pending = False

    def finish(self) -> None:
        self._flush()
        self._planes = None
        self._times.clear()
        self._pending = False
        self.hints.sort()
