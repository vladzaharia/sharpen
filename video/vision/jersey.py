"""Anonymous torso colour and legible digit proposals. No roster or face features."""

from __future__ import annotations

import re
from functools import lru_cache

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .media import Image, VisionError

Palette = NDArray[np.float32]
Colour = tuple[int, int, int]


def palette(colors: dict | None) -> Palette | None:
    if colors is None:
        return None
    try:
        swatches = [
            colors[side][key] for side in ("home", "away") for key in ("primary", "secondary")
        ]
        if not all(isinstance(c, str) and re.fullmatch("#[a-fA-F0-9]{6}", c) for c in swatches):
            raise VisionError("invalid_colors")
        rgb = np.array([list(bytes.fromhex(c[1:])) for c in swatches], np.uint8)
        return cv.cvtColor(rgb[None], cv.COLOR_RGB2Lab)[0].astype(np.float32)
    except (KeyError, TypeError):
        raise VisionError("invalid_colors") from None


def appearance(torso: Image, colors: Palette | None) -> tuple[Colour, str | None]:
    pixels = cv.resize(torso, (10, 12), interpolation=cv.INTER_AREA)
    lab = cv.cvtColor(pixels, cv.COLOR_BGR2Lab).reshape(-1, 3)
    l, a, b = np.median(lab, axis=0)
    colour = int(l), int(a), int(b)
    if colors is None:
        return colour, None
    # Count pixels near a distinctive swatch, ignoring shared trim. A team
    # wearing white needs colour evidence beyond the surrounding white ice.
    distances = np.linalg.norm(lab[:, None, :] - colors, axis=2)
    best = distances.reshape(-1, 2, 2).min(axis=2)
    votes = (best < 44) & (best + 16 < best[:, ::-1])
    support = votes.mean(axis=0)
    winner = int(support.argmax())
    if support[winner] < 0.29 or support[1 - winner] > 0.17:
        return colour, None
    if l > 208 and abs(a - 128) + abs(b - 128) < 18:
        accent = (np.abs(lab[:, 1:].astype(int) - 128).sum(axis=1) > 23) | (lab[:, 0] < 130)
        if (votes[:, winner] & accent).mean() < 0.06:
            return colour, None
    return colour, ("home", "away")[winner]


def _normalized(mask: Image) -> Image:
    return np.asarray(cv.resize(mask, (18, 28), interpolation=cv.INTER_AREA), dtype=np.uint8)


_SYMBOLS = "0123456789BOQISZ"  # Lookalike letters can veto, never establish, a digit.


# Square athletic numerals, with strokes clockwise from the top and a
# centre bar. A vertical stripe cannot establish a block "1".
_BARS = {
    "a": ((10, 10), (34, 10)),
    "b": ((34, 10), (34, 30)),
    "c": ((34, 30), (34, 50)),
    "d": ((34, 50), (10, 50)),
    "e": ((10, 50), (10, 30)),
    "f": ((10, 30), (10, 10)),
    "g": ((10, 30), (34, 30)),
}
_BLOCKS = ("abcdef", "", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg")


@lru_cache(maxsize=1)
def _templates() -> tuple[NDArray[np.float32], NDArray[np.float32], NDArray[np.intp]]:
    shapes: list[Image] = []
    aspects: list[float] = []
    classes: list[int] = []

    def add(idx: int, glyph: Image) -> None:
        x, y, w, h = cv.boundingRect((glyph > 120).astype(np.uint8))
        shapes.append(_normalized(glyph[y : y + h, x : x + w]))
        aspects.append(w / h)
        classes.append(idx)

    for idx, symbol in enumerate(_SYMBOLS):
        for font in (cv.FONT_HERSHEY_SIMPLEX, cv.FONT_HERSHEY_DUPLEX, cv.FONT_HERSHEY_COMPLEX):
            for thickness in (2, 4, 6):
                glyph = np.zeros((60, 54), dtype=np.uint8)
                cv.putText(glyph, symbol, (4, 48), font, 1.8, 255, thickness, cv.LINE_AA)
                add(idx, glyph)
    for idx, bars in enumerate(_BLOCKS):
        if not bars:
            continue
        for thickness in (2, 4, 6, 8):
            glyph = np.zeros((60, 44), dtype=np.uint8)
            for bar in bars:
                start, end = _BARS[bar]
                cv.line(glyph, start, end, 255, thickness)
            add(idx, glyph)
    return (
        np.array(shapes, np.float32) / np.float32(255),
        np.array(aspects, np.float32),
        np.array(classes, np.intp),
    )


def _digit(component: Image) -> str | None:
    shapes, aspects, classes = _templates()
    glyph = _normalized(component).astype(np.float32) / 255
    h, w = component.shape
    # Soft intersection over union penalizes missing strokes and filled holes.
    score = np.minimum(glyph, shapes).sum(axis=(1, 2)) / np.maximum(glyph, shapes).sum(axis=(1, 2))
    score -= 0.35 * np.abs(aspects - w / h)
    scores = np.zeros(len(_SYMBOLS), np.float32)
    np.maximum.at(scores, classes, score)
    second, best = np.argsort(scores)[-2:]
    if best >= 10 or scores[best] < 0.67 or scores[best] - scores[second] < 0.075:
        return None
    return str(best)


def read_number(patch: Image) -> str | None:
    """One unverified reading from the shirt only, never a name or identity."""
    h, w = patch.shape[:2]
    if h < 24 or w < 15:
        return None
    gray = np.asarray(cv.cvtColor(patch, cv.COLOR_BGR2GRAY), dtype=np.uint8)
    lo, hi, _, _ = cv.minMaxLoc(gray)
    if hi - lo < 72:
        return None
    _, binary = cv.threshold(gray, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU)
    if cv.countNonZero(binary) > h * w / 2:
        binary = cv.bitwise_not(binary)
    return _recognize(np.asarray(binary, dtype=np.uint8))


def _recognize(binary: Image) -> str | None:
    h, w = binary.shape
    count, labels, stats, _ = cv.connectedComponentsWithStats(binary)
    if count > 35:
        return None
    candidates = []
    for idx, (x, y, cw, ch, area) in enumerate(stats[1:].tolist(), 1):
        # A clipped second digit can break into small components. Check the
        # borders before the size filter to avoid reading "17" as just "1".
        if (x == 0 or y == 0 or x + cw == w or y + ch == h) and area >= 8:
            return None
        if ch < max(13, 0.30 * h) or area < 20:
            continue
        if ch > 0.89 * h or not 0.17 < cw / ch < 0.96 or not 0.13 < area / (cw * ch) < 0.86:
            return None
        candidates.append((x, y, cw, ch, idx))
    if len(candidates) not in (1, 2):
        return None
    candidates.sort()
    left, right = candidates[0], candidates[-1]
    if (
        abs((left[0] + right[0] + right[2]) / 2 - w / 2) > 0.20 * w
        or abs(left[1] - right[1]) > left[3] * 0.19
        or abs(left[3] - right[3]) > left[3] * 0.22
        or right[0] - (left[0] + left[2]) > left[3] * 0.44
    ):
        return None
    value = ""
    for x, y, cw, ch, idx in candidates:
        region = (labels[y : y + ch, x : x + cw] == idx).astype(np.uint8) * 255
        digit = _digit(region)
        if digit is None:
            return None
        value += digit
    return value
