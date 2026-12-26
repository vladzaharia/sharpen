"""Measured, isolated motion over surveyed ice. No ownership or event inference."""

from __future__ import annotations

import math
import statistics
from collections import Counter
from dataclasses import dataclass
from itertools import pairwise, product

import cv2 as cv
import numpy as np

from .detection import Box
from .media import MAX_FEED_MS, Image
from .pace import STEPS_US
from .transit_pixels import Pixels, Spot

# The rink diagonal is shorter than 2,180 tenths of a foot. A path with
# average net travel >= 13 per sample cannot contain more than 168 points.
_MAX_POINTS = 168
_MAX_SAMPLES = MAX_FEED_MS * 5 // 1000 + 4


@dataclass(frozen=True, slots=True)
class Transit:
    points: tuple[tuple[int, float, float], ...]  # Measured microseconds, native x and y.
    score: float  # Ordering only.


def _reach(p: Spot, q: Spot) -> float:
    """How much further a puck goes between these looks than in a fifth of a second."""
    return 4 / 3 if q.at_us - p.at_us > 230_000 else 1


def _step(p: Spot, q: Spot) -> bool:
    reach = _reach(p, q)
    return 8 * reach <= abs(p.position - q.position) <= 180 * reach and math.dist(
        p.xy, q.xy
    ) >= max(4, 0.88 * (p.width + q.width))


def _change(p: Spot, q: Spot, r: Spot) -> tuple[complex, float] | None:
    """Along- and across-track velocity changes in tenths of a foot per tick."""
    before, after = q.position - p.position, r.position - q.position
    mean = (before + after) * 0.5
    speed = abs(mean)
    if speed < 8 * _reach(p, q):
        return None
    change = (after - before) * mean.conjugate() / speed
    sigma = min(2.75, (p.sigma + 2 * q.sigma + r.sigma) / 4)
    if (
        abs(change) > min(0.31 * speed, 3.2 + 0.054 * speed + 2.55 * sigma)
        or change.real > 1.10 + 0.018 * speed + 1.95 * sigma
        or abs(change.imag) > 1.05 + 0.03 * speed + 1.90 * sigma
    ):
        return None
    return change, sigma


def _score(path: list[Spot]) -> float | None:
    n = len(path)
    if not 5 <= n <= _MAX_POINTS:
        return None
    net = path[-1].position - path[0].position
    span = abs(net)
    pixels = math.dist(path[0].xy, path[-1].xy)
    speed = span / (n - 1)
    reach = _reach(path[0], path[1])
    if span < 80 or pixels < 65 or speed < 13 * reach:
        return None

    steps = [q.position - p.position for p, q in pairwise(path)]
    if (
        max(map(abs, steps)) < 17 * reach
        or sum(map(abs, steps)) > span * 1.011
        or any(abs((s * net.conjugate()).imag) / (abs(s) * span) > 0.24 for s in steps)
    ):
        return None
    changes = []
    for i in range(1, n - 1):
        change = _change(path[i - 1], path[i], path[i + 1])
        if change is None:
            return None
        changes.append(change)
    if not -5.5 <= statistics.mean(d.real for d, _ in changes) <= 0.50:
        return None
    # Recheck with two-tick baselines to reject a single displaced observation.
    for i in range(2, n - 2):
        p = path[i]
        a, b = p.position - path[i - 2].position, path[i + 2].position - p.position
        if a + b == 0:
            return None
        bend = (b - a) * (a + b).conjugate() / abs(a + b)
        if (
            bend.real > max(2, 2.5 * p.sigma)
            or abs(bend.imag) > 2.6 + 0.048 * speed + 2.45 * p.sigma
        ):
            return None
    isolated = sum(s.outer <= 26 and s.ring <= 18 and s.clearance >= 3 for s in path)
    if (
        not 45 <= statistics.median(s.contrast for s in path) <= 94
        or statistics.median(s.peak for s in path) < 55
        or isolated < math.ceil(0.72 * n)
    ):
        return None

    local = statistics.mean(min(1, abs(d + 1.35) / (1.5 + 1.8 * sig)) for d, sig in changes)
    shape = statistics.mean(min(1, abs(math.log(s.contrast / 68)) / 0.55) for s in path)
    bright = statistics.mean(min(1, s.peak / 122) for s in path)
    size = statistics.mean(min(1, s.width / 8) for s in path)
    isolation = statistics.mean(
        min(1, s.clearance / 8) * min(1, 22 / max(1, s.outer)) for s in path
    )
    return round(
        16 * min(1, (n - 3) / 8)
        + 16 * min(1, pixels / 700)
        + 11 * min(1, span / 520)
        + 13 * min(1, speed / 60)
        + 12 * bright
        + 8 * size
        + 7 * isolation
        + 7 * (1 - shape)
        + 10 * (1 - local),
        4,
    )


class _Paths:
    def __init__(self) -> None:
        self._left: list[Spot] = []
        self._middle: list[Spot] = []
        self._open: dict[tuple[Spot, Spot], list[Spot]] = {}
        self._last_end = -1
        self.selected: list[Transit] = []

    def _close(self, path: list[Spot], end: int) -> None:
        if len(path) < 4:
            return
        # Paths close in order of their last exposure. Even an unscored
        # four-point rival disqualifies every run sharing any clock with it.
        start = path[0].at_us
        while self.selected and self.selected[-1].points[-1][0] >= start:
            self.selected.pop()
        competing = start <= self._last_end
        self._last_end = end
        if not competing and (score := _score(path)) is not None:
            self.selected.append(Transit(tuple((s.at_us, *s.xy) for s in path), score))

    def split(self) -> None:
        """End the open runs, keeping what they showed. No run reaches past this."""
        self.add([])
        self.add([])

    def add(self, row: list[Spot]) -> None:
        # A pair belongs to exactly one pair of adjacent samples. Count every
        # possible third point before accepting either direction of a link.
        triples = [
            (p, q, r)
            for p, q, r in product(self._left, self._middle, row)
            if _step(p, q) and _step(q, r) and _change(p, q, r) is not None
        ]
        exits = Counter((p, q) for p, q, _ in triples)
        entries = Counter((q, r) for _, q, r in triples)
        following = {}
        for p, q, r in triples:
            if exits[p, q] != 1 or entries[q, r] != 1:
                continue
            path = self._open.pop((p, q), [p, q])
            # Keep one excess sample as a permanent veto. The key still
            # tracks the actual end for overlap checks on arbitrarily long runs.
            if len(path) <= _MAX_POINTS:
                path.append(r)
            following[q, r] = path
        for (_, last), path in self._open.items():
            self._close(path, last.at_us)
        self._open = following
        self._left, self._middle = self._middle, row


def _valid(boxes: list[Box]) -> bool:
    if not isinstance(boxes, list) or len(boxes) > 48:
        return False
    for box in boxes:
        if not isinstance(box, tuple) or len(box) != 4 or any(type(v) is not int for v in box):
            return False
        x, y, w, h = box
        if not (0 <= x < x + w <= 3840 and 0 <= y < y + h <= 1920):
            return False
    return True


class TransitScan:
    """One continuous native panorama. Publish only after its final survey.

    A run keeps to one step between looks. Any other step ends it.
    """

    def __init__(self) -> None:
        self._pixels: Pixels | None = Pixels()
        self._paths = _Paths()
        self._last: int | None = None
        self._step: int | None = None  # Of the open runs.
        self._samples = 0

    def _stop(self) -> None:
        self._pixels = None
        self._paths = _Paths()

    def add(self, native: Image, boxes: list[Box], at_us: int, cut: bool) -> None:
        if self._pixels is None:
            return
        if (
            cut is not False
            or type(at_us) is not int
            or not 0 <= at_us < MAX_FEED_MS * 1000
            or (self._last is not None and at_us <= self._last)
            or self._samples >= _MAX_SAMPLES
            or not isinstance(native, np.ndarray)
            or native.shape != (1920, 3840, 3)
            or native.dtype != np.uint8
            or not _valid(boxes)
        ):
            self._stop()
            return
        if self._last is not None:
            gap = at_us - self._last
            step = next((s for s in STEPS_US if abs(gap - s) <= 2_000), None)
            if step is None or step != (self._step or step):
                self._paths.split()
            self._step = step
        self._last = at_us
        self._samples += 1
        try:
            self._paths.add(self._pixels.add(native, boxes, at_us))
        except cv.error:
            self._stop()

    def finish(self, calibrated: bool) -> list[Transit]:
        paths = self._paths
        self._stop()
        if calibrated is not True:
            return []
        paths.add([])
        return paths.selected
