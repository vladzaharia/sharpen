"""Observed sweater shades, independent of ink, club, number and roster."""

from __future__ import annotations

from enum import IntEnum

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .media import Image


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


_TORSO = np.ones((7, 8), bool)
_TORSO[2:6, 2:6] = False
_CLOTH = _TORSO.ravel()
_LEFT = np.tile(np.arange(8) < 4, 7)
_WEIGHT = np.where(_CLOTH, 1.0, 0.6) * np.repeat([1.4, 1.4, 1.35, 1.0, 0.9, 0.7, 0.5], 8)


# Dyes people call by each name, as hex beside ice. Names are the nearest of these.
_DYES = {
    Color.WHITE: "ececee dcdde0",
    Color.BLACK: "151718 26272b",
    Color.GRAY: "797e84 9a9ea3",
    Color.RED: "ce0e2d c8102e a6192e",
    Color.ORANGE: "fe7917 fc4c02",
    Color.YELLOW: "ffe728 fedd00",
    Color.GREEN: "007e42 006341 00843d",
    Color.TEAL: "008484 006d75 00a3ad",
    Color.BLUE: "1258cf 0046ad 2456a6",
    Color.NAVY: "162b51 0b1f41 1c2c5b",
    Color.PURPLE: "61428d 4b2e83 7b5aa6 8a6bbf",
    Color.PINK: "ed6aad f04e98",
    Color.MAROON: "78132d 6f263d",
    Color.LIGHT_BLUE: "74c3e9 9bcbeb 41b6e6 6cace4",
    Color.GOLD: "e9ad27 ffb81c",
    Color.LIME: "a0e321 97d700",
}
# Chosen on drawn sweaters under five lights, never on film.
_LIGHTNESS = 0.35  # how much lightness counts against hue and chroma
_FAR = 0.13  # no name beyond this from every dye
_DOUBT = 0.012  # no name when a second one is this close behind
_NEAR = 0.07  # looks this close are one sweater color
_ICE = 228  # the ice a true color is shown beside
_SWEATERS = 5  # a side's color is shown only once this many of its sweaters showed it
_DEEP = 0.45  # lightness under which blue to violet cloth is named by its hue
_HUED = 0.03  # chroma from which that hue means anything; black has less
_VIOLET = 284  # degrees: navy below, purple above


def _linear(rgb: Image | NDArray[np.float32]) -> NDArray[np.float64]:
    c = np.asarray(rgb, np.float64) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


# Björn Ottosson's OKLab, of linear light in which the ice is white.
_CONES = np.array(
    [
        [0.4122214708, 0.2119034982, 0.0883024619],
        [0.5363325363, 0.6806995451, 0.2817188376],
        [0.0514459929, 0.1073969566, 0.6299787005],
    ]
)
_AXES = np.array(
    [
        [0.2104542553, 1.9779984951, 0.0259040371],
        [0.7936177850, -2.4285922050, 0.7827717662],
        [-0.0040720468, 0.4505937099, -0.8086757660],
    ]
)
_BY = np.array([_LIGHTNESS, 1.0, 1.0])


def _weigh(rel: NDArray[np.float64]) -> NDArray[np.float64]:
    return np.cbrt(rel @ _CONES) @ _AXES * _BY


def _beside(hex_color: str) -> NDArray[np.float64]:
    rgb = np.asarray(list(bytes.fromhex(hex_color)), np.float32)
    return _weigh(_linear(rgb) / _linear(np.float32(_ICE)))


def _hex(look: NDArray[np.float64]) -> str:
    rel = (look / _BY @ np.linalg.inv(_AXES)) ** 3 @ np.linalg.inv(_CONES)
    c = np.clip(rel * _linear(np.float32(_ICE)), 0, 1)
    c = np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)
    return "#" + np.rint(c * 255).astype(np.uint8).tobytes().hex()


_NAMES = [name for name, dyes in _DYES.items() for _ in dyes.split()]
_KNOWN = np.stack([_beside(d) for dyes in _DYES.values() for d in dyes.split()])


def name_of(look: NDArray[np.float64]) -> Color:
    """The name of a weighed color, or unknown when no one name is clearly nearest."""
    light, a, b = look / _BY
    hue = np.degrees(np.arctan2(b, a)) % 360
    # Shade and glare dull dark cloth toward navy and black alike; its hue stays.
    if light < _DEEP and np.hypot(a, b) > _HUED and 245 < hue < 330:
        return Color.PURPLE if hue > _VIOLET else Color.NAVY
    far = np.linalg.norm(_KNOWN - look, axis=1)
    best = int(np.argmin(far))
    other = min(d for d, name in zip(far, _NAMES, strict=True) if name != _NAMES[best])
    return Color.UNKNOWN if far[best] > _FAR or other - far[best] < _DOUBT else _NAMES[best]


def _around(grid: Image, ice: NDArray[np.float32]) -> NDArray[np.float32]:
    """The ice beside this player, where enough of it shows; else the clip's."""
    edges = grid[:, [0, 1, 12, 13]].reshape(-1, 3)
    ab = edges[:, 1:].astype(np.float32) - 128
    near = edges[(np.sum(ab * ab, axis=1) <= 14**2) & (edges[:, 0] >= 95) & (edges[:, 0] < 250)]
    if len(near) < 24:
        return ice
    light = near[near[:, 0] >= np.percentile(near[:, 0], 62)]
    rgb = cv.cvtColor(light.reshape(-1, 1, 3), cv.COLOR_Lab2RGB).reshape(-1, 3)
    white = np.median(rgb, axis=0).astype(np.float32)
    return white if 0.75 < white.mean() / ice.mean() < 1.33 else ice


def _true(
    grid: Image, ice: NDArray[np.float32], offset: int, cloth: NDArray[np.bool_]
) -> NDArray[np.float64]:
    """The weighed color of those trunk cells, set right against the ice."""
    cells = cv.cvtColor(grid[4:11, 3 + offset : 11 + offset], cv.COLOR_Lab2RGB).reshape(-1, 3)
    return _weigh(np.median(_linear(cells[cloth]), axis=0) / _linear(_around(grid, ice)))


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
    look = cloth_of(grid, ice)
    return Color.UNKNOWN if look is None else name_of(look)


def cloth_of(grid: Image, ice: NDArray[np.float32] | None) -> NDArray[np.float64] | None:
    """The cloth's own color in one look, where the box shows one sweater."""
    if grid.shape != (22, 14, 3) or grid.dtype != np.uint8:
        raise ValueError("Expected 22x14 Lab")
    if ice is None or ice.shape != (3,) or not np.isfinite(ice).all() or ice.min() <= 0:
        return None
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
            return None
        if code == Color.BLACK:
            # A shadowed blue or purple jersey can look neutral at the waist.
            # Require dark shoulders without a colored patch above the print.
            shoulder = wide[0:2, 3 + offset : 11 + offset]
            if (shoulder[:, :, 2] < 0.29).sum() < 8:
                return None
            chest = grid[3:8, 2:12, 1:].astype(np.int16) - 128
            if (np.sum(chest * chest, axis=2) >= 5**2).sum() >= 5:
                return None
        if code == Color.WHITE and np.ptp(np.percentile(neutral, [10, 90])) < 0.08:
            return None
        plain = _CLOTH & ~vivid & (np.abs(val - v) < 0.175)
        if not code or plain.sum() < 21:
            return None
        return _true(grid, ice, offset, plain)
    # Circular colour mode, broad enough for chroma noise but not a second sleeve.
    bins = np.floor((hue[vivid] + 3) / 6).astype(int) % 60
    hist = np.bincount(bins, weights=_WEIGHT[vivid], minlength=60)
    scores = np.convolve(np.r_[hist[-2:], hist, hist[:2]], [1, 2, 3, 2, 1], "valid")
    peak = int(np.argmax(scores)) * 6
    residual = (hue - peak + 180) % 360 - 180
    agree = vivid & (np.abs(residual) <= 18)
    support = int(agree.sum())
    if support < 12 or _WEIGHT[agree].sum() < _WEIGHT[vivid].sum() * 0.52:
        return None
    mask = agree.reshape(7, 8)
    # Reject a thin board stripe through the middle of the box. A bent
    # skater's pants can even start at the shoulders in a truncated box.
    # Strong continuation below the waist may veto, never supply, a hue.
    if mask[:2].sum() < 3:
        return None
    if mask[-2:].sum() >= 8:
        lower = grid[11:13, 3 + offset : 11 + offset]
        waist = cv.cvtColor(lower, cv.COLOR_Lab2RGB).astype(np.float32) / ice
        wh, ws, wv = cv.cvtColor(waist, cv.COLOR_RGB2HSV).reshape(-1, 3).T
        same = (np.abs((wh - peak + 180) % 360 - 180) <= 18) & (ws >= 0.16) & (ws * wv >= 0.072)
        if (same.sum() >= 12 or (mask[:2].sum() < 10 and same.sum() >= 6)) and not _long_shirt(
            grid, ice, offset, mask, peak
        ):
            return None
    if mask.any(0).sum() < 4 or mask.any(1).sum() < 3 or (agree & _CLOTH).sum() < 7:
        return None
    left, right = agree & _LEFT, agree & ~_LEFT
    if min(left.sum(), right.sum()) < 3:
        return None
    if min(mask[:, :3].sum(), mask[:, -3:].sum()) < 2:
        return None
    # Test both sides BEFORE discarding competitors. Otherwise two similar hues
    # can still pass when half a shirt just falls outside the chosen peak.
    side_a = vivid & _CLOTH & _LEFT
    side_b = vivid & _CLOTH & ~_LEFT
    if min(side_a.sum(), side_b.sum()) >= 13:
        for arr, limit in ((residual, 12), (val, 0.34), (sat, 0.33)):
            if abs(np.median(arr[side_a]) - np.median(arr[side_b])) > limit:
                return None
    outside = vivid & _CLOTH & (np.abs(residual) > 23)
    if (outside & _LEFT).sum() >= max(8, left.sum()) or (outside & ~_LEFT).sum() >= max(
        8, right.sum()
    ):
        return None
    if np.median(sat[agree]) < 0.20:
        return None
    return _true(grid, ice, offset, agree & _CLOTH)


def neutral_frame(frame: Image) -> NDArray[np.float32] | None:
    """Single-frame reference for sessions with as few as one player."""
    h = frame.shape[0]
    # Exclude the top and bottom where seating and overhead lights dominate.
    sample = cv.resize(frame[h // 3 : h * 5 // 6], (64, 32), interpolation=cv.INTER_AREA)
    lab = cv.cvtColor(sample, cv.COLOR_BGR2LAB)
    return _neutral(np.asarray(lab.reshape(-1, 3), dtype=np.uint8))


class Kits:
    """The sweater colors of one film: many looks of many players, and the two most worn."""

    def __init__(self) -> None:
        self.looks: list[NDArray[np.float64]] = []
        self.kits: list[NDArray[np.float64]] = []
        self.found = 0
        # By code, each path of that color and the paths it was on the ice with.
        self.beside: dict[int, dict[int, set[int]]] = {}

    def _find(self) -> None:
        looks = np.stack(self.looks)
        probes = looks[:: max(1, len(looks) // 600)]
        near = np.linalg.norm(probes[:, None] - looks[::3][None], axis=2) < _NEAR
        count = near.sum(axis=1)
        least = max(4, 0.2 * count.max())
        kits: list[NDArray[np.float64]] = []
        while len(kits) < 2 and count.max() >= least:
            start = probes[int(np.argmax(count))]
            kit = np.median(looks[np.linalg.norm(looks - start, axis=1) < _NEAR], axis=0)
            kits.append(kit)
            count = np.where(np.linalg.norm(probes - kit, axis=1) < 2 * _NEAR, 0, count)
        self.kits, self.found = kits, len(looks)

    def _kit(self, look: NDArray[np.float64]) -> int | None:
        far = [float(np.linalg.norm(look - kit)) for kit in self.kits]
        return int(np.argmin(far)) if far and min(far) < 1.5 * _NEAR else None

    def read(self, grids: list[Image]) -> list[int]:
        """A code a look: its side's color where it is near one, else its own name.

        The ice comes from box edges, never jersey colours. Each look is one
        provisional reading; agreement over time and paths is required later.
        """
        if not grids:
            return []
        ice = reference_rgb(np.stack(grids))
        looks = [cloth_of(row, ice) for row in grids]
        self.looks.extend(x for x in looks if x is not None)
        del self.looks[:-6000]
        grown = len(self.looks) >= 1.25 * self.found or len(self.looks) == 6000
        if len(self.looks) >= 40 and grown:
            self._find()
        near = [None if x is None else self._kit(x) for x in looks]
        return [
            0 if x is None else int(name_of(x if i is None else self.kits[i]))
            for x, i in zip(looks, near, strict=True)
        ]

    def saw(self, worn: dict[int, set[int]]) -> None:
        """The paths on the ice at one instant, by their color."""
        for code, paths in worn.items():
            beside = self.beside.setdefault(code, {})
            for path in paths:
                beside.setdefault(path, set()).update(paths - {path})

    def colors(self) -> dict[int, tuple[int, str]]:
        """By name, each side color's true hex for drawing, and how many paths wore it."""
        out: dict[int, tuple[int, str]] = {}
        for kit in self.kits:
            code = int(name_of(kit))
            beside = self.beside.get(code, {})
            if code and code not in out and _apart(beside, set(beside), _SWEATERS):
                out[code] = len(beside), _hex(kit)
        return out


def _apart(beside: dict[int, set[int]], among: set[int], count: int) -> bool:
    """Whether count of these paths were each on the ice with all the others: so many people."""
    if not count:
        return True
    among = {p for p in among if len(beside[p]) >= count - 1}
    while len(among) >= count:
        if _apart(beside, among & beside[among.pop()], count - 1):
            return True
    return False


def classify(grids: list[Image]) -> list[int]:
    """One clip's looks on their own."""
    return Kits().read(grids)
