"""Observed sweater shades, independent of ink, club, number and roster."""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from enum import IntEnum

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .media import Image
from .record.form import Look, PathRow


class Color(IntEnum):
    # Stable codes used by the two apps. Never assign a side from this palette.
    UNKNOWN = 0
    WHITE = 1
    BLACK = 2
    GRAY = 3
    RED = 4
    ORANGE = 5
    YELLOW = 6
    GREEN = 7
    TEAL = 8
    BLUE = 9
    NAVY = 10
    PURPLE = 11
    PINK = 12
    MAROON = 13
    LIGHT_BLUE = 14
    GOLD = 15
    LIME = 16


def reference_rgb(grids: Image) -> NDArray[np.float32] | None:
    """Estimate a neutral ice reference from a short clip, never from a shirt palette."""
    if grids.ndim != 4 or grids.shape[1:] != (22, 14, 3) or grids.dtype != np.uint8:
        raise ValueError("Expected N x 22 x 14 x 3 OpenCV Lab, uint8")
    if len(grids) < 12:
        return None
    edges = grids[:, 4:11, ::13].reshape(-1, 3)
    return _neutral(edges)


def _neutral(edges: Image) -> NDArray[np.float32] | None:
    ab = edges[:, 1:].astype(np.float32) - 128
    near = edges[(np.sum(ab * ab, axis=1) <= 14**2) & (edges[:, 0] >= 95) & (edges[:, 0] < 250)]
    if len(near) < max(72, len(edges) * 0.22):
        return None
    light = near[near[:, 0] >= np.percentile(near[:, 0], 62)]
    if np.percentile(light[:, 0], 90) - np.percentile(light[:, 0], 10) > 36:
        return None
    rgb = cv.cvtColor(light.reshape(-1, 1, 3), cv.COLOR_Lab2RGB).reshape(-1, 3)
    white = np.median(rgb, axis=0).astype(np.float32)
    if white.min() < 87 or white.max() / white.min() > 1.25:
        return None
    return np.asarray(white, dtype=np.float32)


def name_for(h: float, s: float, v: float) -> Color:
    """HSV hue degrees, saturation 0..1, value relative to the measured ice."""
    if 326 < h <= 346 and v < 0.56 and s > 0.46:
        return Color.MAROON
    if h > 346 or h < 16:
        if v < 0.55:
            return Color.MAROON if s > 0.43 else Color.UNKNOWN
        if s < 0.54 and v > 0.83:
            return Color.PINK
        return Color.RED if v > 0.61 and s > 0.53 else Color.UNKNOWN
    if 19 <= h < 35:
        return Color.ORANGE if v > 0.54 else Color.UNKNOWN
    if 37 <= h <= 48:
        return Color.GOLD if v > 0.55 else Color.UNKNOWN
    if 51 <= h <= 65:
        return Color.YELLOW if v > 0.74 else Color.UNKNOWN
    if 68 <= h <= 91:
        return Color.LIME if v > 0.66 else Color.UNKNOWN
    if 94 <= h < 157:
        return Color.GREEN
    if 160 <= h <= 191:
        return Color.TEAL
    if 194 <= h <= 239:
        if v < 0.49:
            return Color.NAVY if h < 235 and s >= 0.29 else Color.UNKNOWN
        if v < 0.53:
            return Color.UNKNOWN
        if h <= 210 and v > 0.61 and s < 0.805:
            return Color.LIGHT_BLUE
        if s < 0.48 and v > 0.82:
            return Color.LIGHT_BLUE
        if h >= 212 or s > 0.84 or v < 0.58:
            return Color.BLUE
        return Color.UNKNOWN
    if 244 <= h <= 297:
        return Color.PURPLE
    if 303 <= h <= 343:
        if v < 0.56 and h > 325:
            return Color.MAROON
        return Color.PINK if v > 0.68 else Color.UNKNOWN
    return Color.UNKNOWN


_TORSO = np.ones((7, 8), bool)
_TORSO[2:6, 2:6] = False
_CLOTH = _TORSO.ravel()
_LEFT = np.tile(np.arange(8) < 4, 7)
_HUE = 0.20  # Paler than this, a color has no hue's name.
_WEIGHT = np.where(_CLOTH, 1.0, 0.6) * np.repeat([1.4, 1.4, 1.35, 1.0, 0.9, 0.7, 0.5], 8)


def _long_shirt(
    grid: Image, ice: NDArray[np.float32], offset: int, mask: NDArray[np.bool_], peak: int
) -> bool:
    # A long hem can cover the waist. Require color across both shoulders,
    # then a break with darker pants. A stripe, shadow or tall colored panel
    # cannot use the lower part of the box as extra support for the jersey.
    if (
        mask.sum() < 25
        or mask[0].sum() < 3
        or mask[:2].sum() < 7
        or not mask[0, :4].any()
        or not mask[0, 4:].any()
    ):
        return False
    region = cv.cvtColor(grid[:, 3 + offset : 11 + offset], cv.COLOR_Lab2RGB).astype(np.float32)
    h, s, v = cv.cvtColor(region / ice, cv.COLOR_RGB2HSV).transpose(2, 0, 1)
    same = (np.abs((h - peak + 180) % 360 - 180) <= 16) & (s >= 0.16) & (v * s >= 0.072)
    both = same[3:6].any(axis=0).reshape(2, 4).sum(axis=1)
    return bool((both >= 2).all() and same[13:16].sum() <= 6 and (v[13:16] < 0.6).sum() >= 6)


def measure(grid: Image, ice: NDArray[np.float32] | None) -> int:
    """One independent observation. The caller must reject overlaps and poor boxes."""
    if grid.shape != (22, 14, 3) or grid.dtype != np.uint8:
        raise ValueError("Expected 22x14 Lab")
    if ice is None or ice.shape != (3,) or not np.isfinite(ice).all() or ice.min() <= 0:
        return Color.UNKNOWN
    rgb = cv.cvtColor(grid[4:11], cv.COLOR_Lab2RGB).astype(np.float32) / ice
    wide = cv.cvtColor(rgb, cv.COLOR_RGB2HSV)
    # Recenter a dark off-axis body, but never chase a single sleeve on the ice.
    col = np.clip((0.85 - wide[:, :, 2]) / 0.48, 0, 1).sum(axis=0)
    offset = 0
    bright = (wide[:, 3:11, 2] > 0.61) & (wide[:, 3:11, 1] > 0.34)
    if 34 <= col.sum() < 76 and bright.sum() < 9:
        mid = (col @ (np.arange(14) - 6.5)) / col.sum()
        offset = int(max(-3, min(3, round(mid))))
    hsv = wide[:, 3 + offset : 11 + offset].reshape(-1, 3)
    hue, sat, val = hsv.T
    vivid = (sat >= 0.16) & (sat * val >= 0.072) & (val > 0.15)
    count = int((vivid & _CLOTH).sum())
    if count <= 11:
        # A neutral requires fabric and an observable edge against the ice.
        neutral = val[_CLOTH & ~vivid]
        v = float(np.median(neutral))
        code = (
            Color.BLACK
            if v < 0.24
            else Color.GRAY
            if 0.345 <= v <= 0.695
            else Color.WHITE
            if v >= 0.79
            else Color.UNKNOWN
        )
        if abs(np.median(val[_CLOTH & _LEFT]) - np.median(val[_CLOTH & ~_LEFT])) > 0.26:
            return Color.UNKNOWN
        if code == Color.BLACK:
            # A shadowed blue or purple jersey can look neutral at the waist.
            # Require dark shoulders without a colored patch above the print.
            shoulder = wide[0:2, 3 + offset : 11 + offset]
            if (shoulder[:, :, 2] < 0.29).sum() < 8:
                return Color.UNKNOWN
            chest = grid[3:8, 2:12, 1:].astype(np.int16) - 128
            if (np.sum(chest * chest, axis=2) >= 5**2).sum() >= 5:
                return Color.UNKNOWN
        if code == Color.WHITE and np.ptp(np.percentile(neutral, [10, 90])) < 0.08:
            return Color.UNKNOWN
        support = int((np.abs(neutral - v) < 0.175).sum())
        if not code or support < 21:
            return Color.UNKNOWN
        return code
    # Circular colour mode, broad enough for chroma noise but not a second sleeve.
    bins = np.floor((hue[vivid] + 3) / 6).astype(int) % 60
    hist = np.bincount(bins, weights=_WEIGHT[vivid], minlength=60)
    scores = np.convolve(np.r_[hist[-2:], hist, hist[:2]], [1, 2, 3, 2, 1], "valid")
    peak = int(np.argmax(scores)) * 6
    residual = (hue - peak + 180) % 360 - 180
    agree = vivid & (np.abs(residual) <= 18)
    support = int(agree.sum())
    if support < 12 or _WEIGHT[agree].sum() < _WEIGHT[vivid].sum() * 0.52:
        return Color.UNKNOWN
    mask = agree.reshape(7, 8)
    # Reject a thin board stripe through the middle of the box. A bent
    # skater's pants can even start at the shoulders in a truncated box.
    # Strong continuation below the waist may veto, never supply, a hue.
    if mask[:2].sum() < 3:
        return Color.UNKNOWN
    if mask[-2:].sum() >= 8:
        lower = grid[11:13, 3 + offset : 11 + offset]
        waist = cv.cvtColor(lower, cv.COLOR_Lab2RGB).astype(np.float32) / ice
        wh, ws, wv = cv.cvtColor(waist, cv.COLOR_RGB2HSV).reshape(-1, 3).T
        same = (np.abs((wh - peak + 180) % 360 - 180) <= 18) & (ws >= 0.16) & (ws * wv >= 0.072)
        if (same.sum() >= 12 or (mask[:2].sum() < 10 and same.sum() >= 6)) and not _long_shirt(
            grid, ice, offset, mask, peak
        ):
            return Color.UNKNOWN
    if mask.any(0).sum() < 4 or mask.any(1).sum() < 3 or (agree & _CLOTH).sum() < 7:
        return Color.UNKNOWN
    left, right = agree & _LEFT, agree & ~_LEFT
    if min(left.sum(), right.sum()) < 3:
        return Color.UNKNOWN
    if min(mask[:, :3].sum(), mask[:, -3:].sum()) < 2:
        return Color.UNKNOWN
    # Test both sides BEFORE discarding competitors. Otherwise two similar hues
    # can still pass when half a shirt just falls outside the chosen peak.
    side_a = vivid & _CLOTH & _LEFT
    side_b = vivid & _CLOTH & ~_LEFT
    if min(side_a.sum(), side_b.sum()) >= 13:
        for arr, limit in ((residual, 12), (val, 0.34), (sat, 0.33)):
            if abs(np.median(arr[side_a]) - np.median(arr[side_b])) > limit:
                return Color.UNKNOWN
    outside = vivid & _CLOTH & (np.abs(residual) > 23)
    if (outside & _LEFT).sum() >= max(8, left.sum()) or (outside & ~_LEFT).sum() >= max(
        8, right.sum()
    ):
        return Color.UNKNOWN
    h = float((peak + np.median(residual[agree])) % 360)
    s = float(np.median(sat[agree]))
    v = float(np.median(val[agree]))
    if s < _HUE:
        return Color.UNKNOWN
    code = name_for(h, s, v)
    return code


def neutral_frame(frame: Image) -> NDArray[np.float32] | None:
    """Single-frame reference for sessions with as few as one player."""
    h = frame.shape[0]
    # Exclude the top and bottom where seating and overhead lights dominate.
    sample = cv.resize(frame[h // 3 : h * 5 // 6], (64, 32), interpolation=cv.INTER_AREA)
    lab = cv.cvtColor(sample, cv.COLOR_BGR2LAB)
    return _neutral(np.asarray(lab.reshape(-1, 3), dtype=np.uint8))


def classify(grids: list[Image]) -> list[int]:
    """Calibrate on neutral highlights at box edges, never jersey colours.

    Each exposure contributes one provisional reading. Agreement over time
    and trajectory checks are separate, and required before publication.
    """
    if not grids:
        return []
    ice = reference_rgb(np.stack(grids))
    return [int(measure(row, ice)) for row in grids]


# The measured cloth: the record tells the two teams apart by it, and draws each side in it.
Trunk = tuple[float, ...]  # linear light, the ice beside it as white
Worn = dict[int, list[tuple[int, Trunk]]]  # by path: each look's code, 0 for no name, and trunk
_SWEATERS = 5  # a side's color is shown only once so many of its skaters showed it
_ICE = 228  # the ice a true color is shown beside


def _linear(rgb: Image | NDArray[np.float32]) -> NDArray[np.float64]:
    c = np.asarray(rgb, np.float64) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _shown(trunk: NDArray[np.float64]) -> NDArray[np.float64]:
    """As it looks beside the ice, 0 to 255."""
    c = np.clip(trunk * _linear(np.float32(_ICE)), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055) * 255


def _hex(trunk: NDArray[np.float64]) -> str:
    return "#" + np.rint(_shown(trunk)).astype(np.uint8).tobytes().hex()


def name_of(trunk: NDArray[np.float64]) -> Color:
    """The name of many looks' middle cloth, or UNKNOWN where a hue lies between two."""
    beside = np.float32(_shown(trunk) / _ICE).reshape(1, 1, 3)
    h, s, v = cv.cvtColor(beside, cv.COLOR_RGB2HSV).ravel().tolist()
    if s >= _HUE and s * v >= 0.072:  # As in measure: a dark cloth's cast is no hue.
        return name_for(h, s, v)
    return Color.BLACK if v < 0.29 else Color.GRAY if v < 0.74 else Color.WHITE


def trunks(grids: list[Image]) -> list[Trunk | None]:
    """The trunk cloth of each look, named or not, set against the ice classify measures."""
    ice = reference_rgb(np.stack(grids)) if grids else None
    if ice is None:
        return [None] * len(grids)
    white = _linear(ice)
    out: list[Trunk | None] = []
    for grid in grids:
        cells = cv.cvtColor(grid[4:11, 3:11], cv.COLOR_Lab2RGB)[_TORSO]
        out.append(tuple(np.median(_linear(cells) / white, axis=0).tolist()))
    return out


def side_colors(
    sides: dict[str, int | None], rows: Sequence[PathRow], looks: Sequence[Look], worn: Worn
) -> dict[str, str]:
    """The one middle color of the sweaters each side's name was read from, as hex.

    Over the moments with five of a side's skaters on the ice, each counted once a
    moment from its looks of that name. So nobody weighs more than a fifth, in however
    many paths one is. A side never seen with five at once is left out.
    """
    out: dict[str, str] = {}
    for side, code in sides.items():
        cloth: dict[int, NDArray[np.float64]] = {}
        for ident, kind, _, of, *_ in rows:
            if kind == "skater" and of == side:
                seen = [trunk for named, trunk in worn.get(ident, []) if named == code]
                if seen:
                    cloth[ident] = np.median(seen, axis=0)
        voices: Counter[int] = Counter()
        for _, spots in looks:
            here = {spot[0] for spot in spots or ()} & cloth.keys()
            if len(here) >= _SWEATERS:
                voices.update(here)
        if voices:
            all_said = np.repeat([cloth[p] for p in voices], list(voices.values()), axis=0)
            out[side] = _hex(np.median(all_said, axis=0))
    return out
