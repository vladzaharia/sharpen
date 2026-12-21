"""Anonymous torso colour and legible digit proposals. No roster or face features."""

from __future__ import annotations

import math
import re
from functools import lru_cache

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .media import Image, VisionError

Palette = NDArray[np.float32]
Colour = tuple[int, int, int]


def palette(colors: dict[str, dict[str, str]] | None) -> Palette | None:
    if colors is None:
        return None
    try:
        swatches = [
            colors[side][key] for side in ("home", "away") for key in ("primary", "secondary")
        ]
        if not all(isinstance(c, str) and re.fullmatch("#[a-fA-F0-9]{6}", c) for c in swatches):
            raise VisionError("invalid_colors")
        rgb = np.array([list(bytes.fromhex(c[1:])) for c in swatches], np.uint8)
        return np.asarray(cv.cvtColor(rgb[None], cv.COLOR_RGB2Lab)[0], dtype=np.float32)
    except (KeyError, TypeError):
        raise VisionError("invalid_colors") from None


def appearance(torso: Image, colors: Palette | None) -> tuple[Colour, str | None]:
    pixels = cv.resize(torso, (10, 12), interpolation=cv.INTER_AREA)
    lab = cv.cvtColor(pixels, cv.COLOR_BGR2Lab).reshape(-1, 3)
    lightness, a, b = np.median(lab, axis=0)
    colour = int(lightness), int(a), int(b)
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
    if lightness > 208 and abs(a - 128) + abs(b - 128) < 18:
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


def _scores(component: Image) -> NDArray[np.float32]:
    shapes, aspects, classes = _templates()
    glyph = _normalized(component).astype(np.float32) / 255
    h, w = component.shape
    # Soft intersection over union penalizes missing strokes and filled holes.
    score = np.minimum(glyph, shapes).sum(axis=(1, 2)) / np.maximum(glyph, shapes).sum(axis=(1, 2))
    score -= 0.35 * np.abs(aspects - w / h)
    scores = np.zeros(len(_SYMBOLS), np.float32)
    np.maximum.at(scores, classes, score)
    return scores


def _digit(component: Image) -> str | None:
    scores = _scores(component)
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
    value = _recognize(np.asarray(binary, dtype=np.uint8))
    if value:
        return value
    return _back_pair(gray)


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
    # A fold can split a second numeral into two sub-height fragments.
    # Neither can be silently discarded to turn a pair into a singleton.
    if len(candidates) == 1 and sum(int(a >= 8) for a in stats[1:, 4]) != 1:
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


# Centers of the seven bars in a 24 x 40 normalized athletic numeral, in
# _BARS order. Inspect an area around each stroke, never a single pixel.
_STROKES = ((12, 3), (20, 10), (20, 29), (12, 36), (4, 29), (4, 10), (12, 20))


def _holes(mask: Image) -> str:
    # Pad the inverse so all background connected to an edge shares one
    # label. Only substantial enclosed regions distinguish 8 from 9 or 6.
    h, w = mask.shape
    negative = np.pad((mask < 128).astype(np.uint8), 1, constant_values=1)
    _, _, stats, centers = cv.connectedComponentsWithStats(negative, connectivity=4)
    holes = []
    for (x, y, cw, ch, area), (_, cy) in zip(stats.tolist(), centers.tolist(), strict=True):
        if x < 2 or y < 2 or cw < 0.15 * w or ch < 0.07 * h or area < 0.014 * h * w:
            continue
        holes.append("middle" if ch > h * 0.39 else "bottom" if cy > h / 2 else "top")
    return "+".join(sorted(holes))


def _block_digit(mask: Image) -> str | None:
    """Check the strokes, negative space and shape independently on a whole glyph."""
    h, w = mask.shape
    # This second test is specific to condensed, squared numbers. Wider
    # forms like a tilted B require the full font classifier above.
    if not 0.35 < w / h < 0.73:
        return None
    normal = cv.resize(mask, (24, 40), interpolation=cv.INTER_AREA)

    def ink(x: int, y: int) -> float:
        return float(cv.mean(normal[y - 2 : y + 3, x - 3 : x + 3])[0]) / 255

    bars = [ink(x, y) for x, y in _STROKES]
    if any(0.39 < v < 0.61 for v in bars) or max(ink(12, 10), ink(12, 29)) > 0.36:
        return None
    mark = "".join(key for key, v in zip(_BARS, bars, strict=True) if v >= 0.61)
    if not mark or mark not in _BLOCKS:
        return None
    digit = _BLOCKS.index(mark)
    holes = {0: "middle", 6: "bottom", 8: "bottom+top", 9: "top"}
    if _holes(mask) != holes.get(digit, ""):
        return None
    scores = _scores(mask)
    second, best = np.argsort(scores)[-2:]
    # Structure may resolve a close tie between two numerals. A
    # competing letter always vetoes the reading.
    if (
        best >= 10
        or scores[digit] < 0.57
        or scores[digit] - np.max(scores[10:]) < 0.04
        or (digit != best and (digit != second or scores[best] - scores[digit] > 0.04))
    ):
        return None
    return str(digit)


def _back_pair(gray: Image) -> str | None:
    """Look for two complete adjacent digits when gloves or pants touch the edges."""
    h, w = gray.shape
    center = gray[int(0.17 * h) : int(0.76 * h), int(0.22 * w) : int(0.78 * w)]
    cut, _ = cv.threshold(center, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU)
    level = cv.mean(center)[0]
    # A colored shirt can fall between the ice and the ink. Use both
    # polarities and withhold conflicting reads, even on the same frame.
    answers = set()
    for threshold, invert in ((cut, True), (cut, False), (level - 30, True), (level + 35, False)):
        binary = cv.threshold(
            gray, threshold, 255, cv.THRESH_BINARY_INV if invert else cv.THRESH_BINARY
        )[1]
        value = _isolated_pair(np.asarray(binary, dtype=np.uint8))
        if value:
            answers.add(value)
    return answers.pop() if len(answers) == 1 else None


def _isolated_pair(binary: Image) -> str | None:
    h, w = binary.shape
    count, labels, stats, _ = cv.connectedComponentsWithStats(binary)
    if count > 35:
        return None
    pair = [
        (x, y, cw, ch, i)
        for i, (x, y, cw, ch, area) in enumerate(stats[1:].tolist(), 1)
        if x > 0
        and y > 0
        and x + cw < w
        and y + ch < h
        and max(12, 0.21 * h) <= ch <= 0.81 * h
        and area >= 18
        and 0.16 < cw / ch < 1
        and 0.14 < area / (cw * ch) < 0.91
    ]
    if len(pair) != 2:
        return None
    (x1, y1, w1, h1, left), (x2, y2, w2, h2, right) = sorted(pair)
    dx = x2 + w2 / 2 - x1 - w1 / 2
    dy = y2 + h2 / 2 - y1 - h1 / 2
    if (
        min(h1, h2) < 0.72 * max(h1, h2)
        or abs(dy) > 0.50 * dx
        or dx > 1.15 * h1
        or x2 < x1 + 0.7 * w1
        or abs((x1 + x2 + w2) / 2 - w / 2) > 0.21 * w
    ):
        return None
    # Ink beside the number can be a clipped numeral, even if too short
    # to classify. Check the middle 80% of the line plus half a digit
    # height on each side before ignoring the rest of the background.
    band = labels[
        min(y1, y2) + h1 // 10 : max(y1 + h1, y2 + h2) - h2 // 10,
        max(0, x1 - h1 // 2) : x2 + w2 + h2 // 2,
    ]
    if np.count_nonzero((band != 0) & (band != left) & (band != right)) >= 8:
        return None
    # Only rectify significant tilt. Use a single baseline for the pair.
    matrix = cv.getRotationMatrix2D((w / 2, h / 2), math.degrees(math.atan2(dy, dx)), 1.0)
    values = []
    for label in (left, right):
        glyph = (labels == label).astype(np.uint8) * 255
        mask = glyph if abs(dy) < 0.16 * dx else cv.warpAffine(glyph, matrix, (w, h))
        gx, gy, gw, gh = cv.boundingRect((mask >= 100).astype(np.uint8))
        if gx == 0 or gy == 0 or gx + gw == w or gy + gh == h:
            return None
        crop = np.asarray(mask[gy : gy + gh, gx : gx + gw], dtype=np.uint8)
        digit = _digit(crop) or _block_digit(crop)
        if digit is None:
            return None
        values.append(digit)
    return "".join(values)
