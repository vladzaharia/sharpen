"""Check a fixed native panorama against the archive's measured camera geometry.

No pose estimation or nearest-rink fallback. Projected box feet are drawing
coordinates only. A successful check cannot establish presence on the ice.
"""

from __future__ import annotations

from math import cos, pi, sin, tan

import numpy as np
from numpy.typing import NDArray

from .media import Image

_Ints = NDArray[np.int64]
_Trace = tuple[_Ints, _Ints]


def _trace(start: int, step: int, heights: tuple[int, ...]) -> _Trace:
    """Reference heights in native pixels, interpolated every four columns."""
    anchors = start + step * np.arange(len(heights))
    cols = np.arange(start, anchors[-1], 4)
    return cols[:, None], np.rint(np.interp(cols, anchors, heights)).astype(np.int64)[:, None]


# Far yellow kick plate, near glass edge, then two painted blue lines.
# The opposed slopes constrain horizontal motion as well as scale and roll.
# fmt: off
_FAR = _trace(280, 80, (
    1069, 1030, 996, 965, 933, 901, 871, 844, 822, 804, 789, 779, 771, 763, 756,
    750, 745, 740, 736, 733, 731, 730, 730, 732, 734, 738, 742, 747, 753, 760,
    767, 775, 786, 802, 821, 844, 872, 902, 933, 965, 997, 1033, 1077,
))
_NEAR = _trace(1000, 100, (
    1417, 1449, 1472, 1496, 1516, 1532, 1544, 1554, 1560, 1562,
    1562, 1558, 1551, 1538, 1524, 1507, 1486, 1461, 1433,
))
# fmt: on
_BLUE = (1277, 1251, 1225, 1198, 1171, 1143, 1115, 1086, 1058, 1029, 1000, 971)
_LINES = (_trace(840, 40, _BLUE), _trace(2600, 40, _BLUE[::-1]))


def _aligned(
    weight: _Ints,
    valid: NDArray[np.bool_],
    groups: int,
    fraction: float,
    radius: float,
    bias: float,
) -> bool:
    """Require local support and reject systematic offsets even within the stripe width."""
    half = weight.shape[1] // 2
    offsets = weight @ np.arange(-half, half + 1) / np.maximum(1, weight.sum(1))
    values = np.where(valid, offsets, np.nan)
    for zone in np.split(values, groups):
        if np.count_nonzero(abs(zone) <= radius) < fraction * len(zone):
            return False
        if abs(np.nanmedian(zone)) > bias:
            return False
    return True


def _blue(image: Image, line: _Trace) -> bool:
    # Worn paint is faint. Compare the darker, bluer center with ice on
    # both flanks. Exclude foreground occlusions and high-contrast shadows.
    x, y = line
    b, g, r = np.moveaxis(image[y + np.arange(-43, 44), x].astype(np.int64), -1, 0)
    refs = np.r_[0:10, 77:87]
    color = b - r
    ice = np.median(color[:, refs], axis=1)
    light = np.median(g[:, refs], axis=1)
    weight = np.clip(color - g + (light - ice)[:, None] - 6, 0, 12).astype(np.int64)
    area = weight.sum(1)
    valid = (
        (area > 70)
        & (area < 355)
        & (g.min(1) > 112)
        & (g.max(1) < 240)
        & (abs(ice) < 7)
        & (np.ptp(g[:, refs], axis=1) < 9)
        & (color[:, 35:51].mean(1) - ice > 3)
    )
    return _aligned(weight, valid, 1, 0.18, 4, 2.25)


def _stripe(image: Image, x: int, sign: int) -> bool | None:
    # Blue / red / blue vertical extensions on the far boards. Measure
    # across the stripe to bound horizontal drift independently.
    patch = image[708:724, x - 18 : x + 19].astype(np.int64)
    weight = np.clip(sign * (patch[:, :, 0] - patch[:, :, 2]) - 28, 0, 45)
    area = weight.sum(1)
    valid = (area > 330) & (area < 740) & (weight[:, 0] == 0) & (weight[:, -1] == 0)
    if valid.sum() < 8:
        return None  # Obscured. A visible but displaced stripe vetoes this view.
    return _aligned(weight, valid, 1, 0.5, 2, 1.5)


def _check(image: Image) -> tuple[int, int] | None:
    if image.shape != (1920, 3840, 3) or image.dtype != np.uint8:
        return None
    # Reject solid bars and repeated edge pixels from clipping and padding.
    g = image[:, :, 1]
    for edge in (g[:8], g[-8:][::-1], g[:, :8].T, g[:, -8:].T[::-1]):
        if edge[0].std() < 8 or np.ptp(edge, axis=0).mean() < 3:
            return None
    x, y = _FAR
    b, g, r = np.moveaxis(image[y + np.arange(-14, 15), x].astype(np.int64), -1, 0)
    yellow = np.clip((r + g - 2 * b) // 2 - 55, 0, 65)
    area = yellow.sum(1)
    valid = (
        (area > 210)
        & (area < 830)
        & (g[:, -1] >= 125)
        & (b[:, -1] >= 120)
        & (yellow[:, 0] == 0)
        & (yellow[:, -1] == 0)
    )
    if not _aligned(yellow, valid, 6, 0.32, 2.5, 1.5):
        return None
    x, y = _NEAR
    g = image[y + np.arange(-14, 15), x, 1].astype(np.int64)
    dark = np.clip(142 - g, 0, 74)
    area = dark.sum(1)
    valid = (area > 80) & (area < 450) & (g[:, 0] >= 135) & (g[:, -1] >= 123)
    if not _aligned(dark, valid, 3, 0.4, 3, 2.6):
        return None
    if not all(_blue(image, line) for line in _LINES):
        return None
    # Retain two scalar totals to avoid counting an identical still repeatedly.
    return int(yellow.sum()), int(dark.sum())


class IcePlane:
    """One instance per uninterrupted source. Check spread-out native BGR
    exposures and read calibrated after the last. A mismatch vetoes the
    whole interval. Never pool evidence across cuts, gaps or cameras.
    Sample the first and last frame plus eight evenly spaced interiors.
    Require six distinct views and two sightings of each board stripe.
    """

    def __init__(self) -> None:
        self._seen: set[tuple[int, int]] = set()
        self._marks: list[set[tuple[int, int]]] = [set(), set(), set()]
        self._failed = False

    def observe(self, native: Image) -> None:
        if self._failed:
            return
        key = _check(native)
        if key is None:
            self._failed = True
            return
        marks = [_stripe(native, 1595, 1), _stripe(native, 1937, -1), _stripe(native, 2278, 1)]
        if False in marks or not any(marks):
            self._failed = True
            return
        if len(self._seen) < 6:
            self._seen.add(key)
        for seen, ok in zip(self._marks, marks, strict=True):
            if ok and len(seen) < 2:
                seen.add(key)

    @property
    def calibrated(self) -> bool:
        return (
            not self._failed and len(self._seen) == 6 and all(len(m) == 2 for m in self._marks)
        )


_SCALE = pi / 3840


class Survey:
    """Ten native observations over one authorized, continuous source.

    The final frame is only known when the decoder stops. Keep one reference
    during the scan, never scale or save it, and discard it at conclusion.
    """

    def __init__(self, end_us: int):
        self.plane = IcePlane()
        self.end = end_us
        self.first: int | None = None
        self.previous: int | None = None
        self.last: Image | None = None
        self.checked = 0
        self.stopped = False

    def sample(self, native: Image, seconds: float, cut: bool) -> None:
        if self.stopped:
            return
        at = round(seconds * 1_000_000)
        if (
            native.shape != (1920, 3840, 3)
            or at < 0
            or at >= self.end
            or self.previous is not None
            and (cut or not 100000 <= at - self.previous <= 300000)
        ):
            self.stopped = True
            self.last = None
            return
        if self.first is None:
            self.first = at
        if self.checked < 9 and (at - self.first) * 9 >= (self.end - self.first) * self.checked:
            self.plane.observe(native)
            self.checked += 1
            self.last = None
        elif self.checked == 9:
            self.last = native
        self.previous = at

    def finish(self) -> bool:
        frame, self.last = self.last, None
        self.stopped = True
        if frame is None or self.previous is None or self.end - self.previous > 300000:
            return False
        self.plane.observe(frame)
        return self.plane.calibrated


def plane(u: float, v: float) -> tuple[float, float]:
    """Continuous tenths of a foot for native pixels inside the measured panorama."""
    # Ray divided by cos(latitude). The matrix includes the camera rotation.
    yaw = (u - 1919.5) * _SCALE
    a, b, c = sin(yaw), tan((v - 959.5) * _SCALE), cos(yaw)
    d = 0.028591082932124038 * a + 2.7657984117134613 * b + c
    if d <= 0:
        raise ValueError("Pixel outside the calibrated range")
    x = (437.26059557216445 * a - 23.9128501208272 * b - 13.773772164704306 * c) / d
    y = (-8.83336091130657 * a - 1469.7875494469326 * b - 66.19290539370937 * c) / d
    return x, y


def _project(u: float, v: float) -> tuple[int | None, int | None]:
    # Native foot support [234, 3654] x [729, 1872] plus half a pixel for
    # rounding. No guiding or tracking state expands the calibrated area.
    if not (233.5 <= u <= 3654.5 and 728.5 <= v <= 1872.5):
        return None, None

    x, y = plane(u, v)

    # Rounded archive envelope. For corner centers (+/-720, +/-145),
    # the largest development radius was 311.595, nearest y was -420.16.
    # This includes the historical board margin. Never snap to the boards.
    dx, dy = max(0.0, abs(x) - 720), max(0.0, abs(y) - 145)
    if y < -421 or dx * dx + dy * dy > 312 * 312:
        return None, None
    return round(x), round(y)


def reproject_box(x: int, y: int, w: int, h: int) -> tuple[int | None, int | None]:
    """Use only after IcePlane.calibrated. Keep fractional feet before rounding.

    Do not apply the 2.1% inset twice to an already placed foot.
    """
    if not (0 <= x < x + w <= 3840 and 0 <= y < y + h <= 1920):
        return None, None
    return _project(x + 0.5 * w, y + 0.979 * h)
