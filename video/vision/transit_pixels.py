"""Isolated dark components on the surveyed ice, in native panorama pixels."""

from __future__ import annotations

import math
from collections import deque
from dataclasses import dataclass
from functools import cache

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .detection import Box
from .iceplane import plane
from .media import Image

_LEFT, _TOP, _RIGHT, _BOTTOM = 220, 716, 3660, 1576


@dataclass(frozen=True, slots=True, eq=False)
class Spot:
    at_us: int
    xy: tuple[float, float]
    position: complex  # Tenths of a foot on the surveyed plane.
    width: float
    sigma: float
    peak: int
    contrast: float  # Integrated luma drop per projected disc area.
    ring: int
    outer: int
    clearance: float  # In projected widths, from every observed rectangle.


def _region(u: float, v: float) -> bool:
    # Exclude the foreground glass and reserve an extra foot along the boards.
    if not (254 < u < 3636 and 736 < v < 1555 and v < 1546 - 0.000158 * (u - 1920) ** 2):
        return False
    try:
        x, y = plane(u, v)
    except ValueError:
        return False  # Above the horizon near either end.
    return max(0, abs(x) - 720) ** 2 + max(0, abs(y) - 145) ** 2 <= 270**2


@cache
def _support() -> NDArray[np.bool_]:
    # Reject whole four-pixel cells cheaply. Test both the ordinary and
    # contrast-weighted centers against the continuous boundary afterwards.
    return np.array(
        [
            [_region(x, y) for x in range(_LEFT + 2, _RIGHT, 4)]
            for y in range(_TOP + 2, _BOTTOM, 4)
        ],
        dtype=np.bool_,
    )


def _diameter(u: float, v: float) -> tuple[float, float]:
    """Apparent axes of a three-inch disc with a one-inch edge, on the ice."""
    x, y = plane(u, v)
    x1, y1 = plane(u + 0.25, v)
    x2, y2 = plane(u, v + 0.25)
    a, b, c, d = 4 * (x1 - x), 4 * (x2 - x), 4 * (y1 - y), 4 * (y2 - y)
    # Singular values of the inverse local projection, without a matrix allocation.
    g, h, j = d * d + b * b, -d * c - b * a, c * c + a * a
    s = math.sqrt((g + j + math.hypot(g - j, 2 * h)) / 2)
    width, height = 2.5 * s / abs(a * d - b * c), 2.5 / s
    return width, height + 0.33 * width * math.sqrt(max(0, 1 - (height / width) ** 2))


def _around(delta: Image, x: int, y: int, w: int, h: int, margin: int) -> int:
    left, top = max(x - margin, 0), max(y - margin, 0)
    right, bottom = x + w + margin, y + h + margin
    return int(
        max(
            delta[top:y, left:right].max(initial=0),
            delta[y + h : bottom, left:right].max(initial=0),
            delta[y : y + h, left:x].max(initial=0),
            delta[y : y + h, x + w : right].max(initial=0),
        )
    )


def _margins(centers: NDArray[np.float64], boxes: list[Box]) -> list[float]:
    if not boxes:
        return [9999.0] * len(centers)
    x, y, w, h = np.asarray(boxes, dtype=np.int32).T
    u, v = centers[:, None, 0], centers[:, None, 1]
    dx = np.maximum(np.maximum(x - u - _LEFT, u + _LEFT - (x + w)), 0)
    dy = np.maximum(np.maximum(y - v - _TOP, v + _TOP - (y + h)), 0)
    return [float(d) for d in np.sqrt((dx * dx + dy * dy).min(axis=1))]


@dataclass(slots=True)
class _Peak:
    xy: tuple[float, float]
    major: float
    minor: float
    density: float
    mass: float
    peak: int
    ring: int
    outer: int
    margin: float
    prior: int

    def qualify(self, at_us: int) -> Spot | None:
        width, height = _diameter(*self.xy)
        contrast = self.mass / (width * height)
        clearance = self.margin / width
        if (
            self.prior > min(20, 0.36 * self.peak)
            or not 32 <= contrast <= 112
            or self.density < 0.34
            or not 0.68 <= self.major / width <= 1.82
            or not 0.66 <= self.minor / height <= 1.96
            or self.major / self.minor > 3.25
            or self.ring > max(18, 0.23 * self.peak)
            or self.outer > min(56, 0.67 * self.peak)
            or clearance < 1.9
        ):
            return None
        sigma = max(0.25, 1.25 / max(0.3, height - 0.33 * width))
        return Spot(
            at_us,
            self.xy,
            complex(*plane(*self.xy)),
            width,
            sigma,
            self.peak,
            contrast,
            self.ring,
            self.outer,
            clearance,
        )


def _measure(
    delta: Image,
    back: Image,
    previous: Image,
    labels: NDArray[np.int32],
    label: int,
    stats: list[int],
    center: list[float],
    margin: float,
) -> _Peak | None:
    x, y, w, h, area = stats
    block = delta[y : y + h, x : x + w]
    peak = int(block.max())
    u, v = center[0] + _LEFT, center[1] + _TOP
    if peak < 40 or not _region(u, v):
        return None
    width, height = _diameter(u, v)
    if (
        margin < 0.57 * width
        or not 0.28 * width <= w <= 2.8 * width + 3
        or not 0.26 * height <= h <= 1.9 * height + 3
        or not 0.093 * width * height <= area <= 2.4 * width * height + 6
        or back[round(v) - _TOP, round(u) - _LEFT] < 137
    ):
        return None
    ring = _around(delta, x, y, w, h, max(3, round(0.74 * width)))
    if ring > max(30, 0.78 * peak):
        return None
    # A neighboring component inside this bounding box contributes no weight.
    weights = np.where(labels[y : y + h, x : x + w] == label, block, 0).astype(np.uint8)
    m = cv.moments(weights)
    mass = m["m00"]
    if mass < max(42, width * height * 5) or int(weights.max()) != peak:
        return None
    u, v = x + _LEFT + m["m10"] / mass, y + _TOP + m["m01"] / mass
    if not _region(u, v):
        return None
    xx, yy, xy = m["mu20"] / mass, m["mu02"] / mass, m["mu11"] / mass
    spread = math.hypot(xx - yy, 2 * xy)
    # Include the variance of a pixel. Keep the measured subpixel center.
    major = 4 * math.sqrt(max(0, 0.5 * (xx + yy + spread) + 1 / 12))
    minor = 4 * math.sqrt(max(0, 0.5 * (xx + yy - spread) + 1 / 12))
    return _Peak(
        (round(u, 3), round(v, 3)),
        round(major, 3),
        round(minor, 3),
        area / (w * h),
        mass,
        peak,
        ring,
        _around(delta, x, y, w, h, max(7, round(2.3 * width))),
        round(margin, 2),
        int(previous[y : y + h, x : x + w].max()),
    )


def _spots(
    delta: Image, back: Image, previous: Image, boxes: list[Box], at_us: int
) -> list[Spot]:
    if delta.max() < 40:
        return []
    count, labels, stats, centers = cv.connectedComponentsWithStats(cv.inRange(delta, 16, 255))
    if count > 9000:
        return []
    components = np.asarray(labels, dtype=np.int32)
    _, _, w, h, area = stats.T
    ids = np.flatnonzero(
        (w <= 40)
        & (h <= 29)
        & (area >= 2)
        & (area <= 395)
        & (area >= 0.29 * w * h)
        & (h <= 2 * w + 1)
        & (w <= 6 * h + 3)
    )
    if not ids.size:
        return []
    cols, rows = centers[ids].astype(np.int32).T // 4
    ids = ids[_support()[rows, cols]]
    margins = _margins(centers[ids], boxes)
    out: list[Spot] = []
    peaks = 0
    for i, margin in zip(ids.tolist(), margins, strict=True):
        if margin < 2.5:
            continue
        peak = _measure(
            delta, back, previous, components, i, stats[i].tolist(), centers[i].tolist(), margin
        )
        if peak is None:
            continue
        # Count clutter before the tighter shape, history and isolation checks.
        peaks += 1
        if peaks > 64:
            return []
        spot = peak.qualify(at_us)
        if spot is not None:
            out.append(spot)
            if len(out) > 6:
                return []
    return out


class Pixels:
    """Five preceding video-range luma crops and the last difference image."""

    def __init__(self) -> None:
        self._recent: deque[Image] = deque(maxlen=5)
        self._previous: Image | None = None

    def add(self, native: Image, boxes: list[Box], at_us: int) -> list[Spot]:
        crop = native[_TOP:_BOTTOM, _LEFT:_RIGHT]
        yuv = cv.cvtColor(crop, cv.COLOR_BGR2YUV_I420)
        luma = np.asarray(yuv[: _BOTTOM - _TOP], dtype=np.uint8)
        recent = self._recent
        if len(recent) < 5:
            recent.append(luma.copy())
            return []
        # Reuse the oldest crop for the max of lags 5, 3 and 1. The first
        # difference seeds the prior-location veto, leaving six empty rows.
        back = recent.popleft()
        cv.max(back, recent[1], dst=back)
        cv.max(back, recent[3], dst=back)
        delta = np.asarray(cv.subtract(back, luma), dtype=np.uint8)
        spots = (
            [] if self._previous is None else _spots(delta, back, self._previous, boxes, at_us)
        )
        self._previous = delta
        back[:] = luma
        recent.append(back)
        return spots
