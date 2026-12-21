"""Conservative two-digit template proposals for native Pano boxes.

A single impression is not a decision. The replay tracker checks separate
exposures, competing reads, trajectory and changes of camera.
"""

from __future__ import annotations

import math
import zlib
from collections.abc import Iterator
from dataclasses import dataclass
from functools import lru_cache

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

Image = NDArray[np.uint8]
Floats = NDArray[np.float32]
Labels = NDArray[np.int32]
Matrix = tuple[Floats, float, float, float, float, float]
Box = tuple[int, int, int, int]
Pair = tuple[float, float]


@dataclass(frozen=True, slots=True)
class Reading:
    """A number proposal from one exposure. All positions are source pixels.

    The score is the weaker of the two normalized template correlations.
    The margin is the smaller lead over the next closest numeric glyph.
    Dark refers to ink polarity only. The fingerprint rejects exact repeat
    crop bytes and must never be used for matching across frames.
    """

    number: str
    score: float
    margin: float
    dark: bool
    center: Pair
    height: float
    fingerprint: int


__all__ = ["Box", "Image", "Reading", "read_box"]

# Approximate squared textile number strokes on a 20 x 36 unit body, normalized.
# The diagonal, base and flag of 7 must survive. A plain stripe cannot be 1.
BARS = ("abcdef", "", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "", "abcdefg", "abcdfg")
SEG = (
    (0, 0, 20, 6),
    (14, 0, 20, 20),
    (14, 16, 20, 36),
    (0, 30, 20, 36),
    (0, 16, 6, 36),
    (0, 0, 6, 20),
    (0, 15, 20, 21),
)
W, H, B = 16, 28, 3


def block(d: int) -> Image:
    a = np.zeros((36, 20), np.uint8)

    def rect(x: int, y: int, x1: int, y1: int) -> None:
        a[y:y1, x:x1] = 255

    if d == 1:
        rect(7, 0, 14, 36)
        rect(2, 3, 10, 8)
        rect(2, 31, 19, 36)
    elif d == 4:
        cv.fillConvexPoly(a, np.array([(10, 0), (16, 0), (5, 24), (0, 24)], np.int32), 255)
        rect(11, 0, 17, 36)
        rect(0, 21, 20, 27)
        rect(8, 32, 19, 36)
    elif d == 7:
        rect(0, 0, 20, 6)
        rect(0, 0, 6, 9)
        rect(14, 3, 20, 7)
        rect(2, 31, 15, 36)
        cv.fillConvexPoly(a, np.array([(14, 4), (19, 5), (10, 33), (4, 33)], np.int32), 255)
    else:
        for k, c in enumerate("abcdefg"):
            if c in BARS[d]:
                rect(*SEG[k])
        if d == 3:
            a[15:21, :8] = 0
        if d in (2, 3, 6):
            rect(0 if d != 6 else 14, 5, 6 if d != 6 else 20, 9)
        if d in (2, 3, 5, 9):
            rect(14 if d == 2 else 0, 27, 20 if d == 2 else 6, 32)
        for y in (0, 35):
            for x in (0, 19):
                if d == 5 and y == 0 or d == 2 and y == 35:
                    continue
                if a[y, x]:
                    for p in range(3):
                        for q in range(3 - p):
                            a[abs(y - p), abs(x - q)] = 0
    return a


def normalize(a: Floats) -> Floats:
    return np.asarray(
        a / np.maximum(1e-6, np.sqrt((a * a).sum(axis=1, keepdims=True))), dtype=np.float32
    )


@lru_cache(None)
def standards() -> tuple[Floats, NDArray[np.intp]]:
    shapes: list[Floats] = []
    tags: list[int] = []

    def add(a: Image, d: int) -> None:
        a = np.asarray(cv.resize(a, (W, H), interpolation=cv.INTER_AREA), dtype=np.uint8)
        a = np.asarray(cv.copyMakeBorder(a, B, B, B, B, cv.BORDER_CONSTANT), dtype=np.uint8)
        for sigma in (0.85, 1.65):
            m = cv.GaussianBlur(a, (7, 7), sigma).astype(np.float32).flatten()
            shapes.append(m - m.mean())
            tags.append(d)

    for d in range(10):
        a = block(d)
        add(a, d)
        add(
            np.asarray(cv.erode(a, np.ones((3, 3), np.uint8), borderValue=255), dtype=np.uint8),
            d,
        )
    for right in (8, 10):
        a = np.zeros((36, 20), np.uint8)
        a[:6] = 255
        a[:10, :6] = 255
        a[30:, right - 5 : right + 7] = 255
        cv.fillConvexPoly(
            a, np.array([(14, 4), (19, 5), (right + 3, 32), (right - 3, 32)], np.int32), 255
        )
        add(a, 7)
    a = block(8)
    a[15:21, 0:2] = 0
    a[15:21, 18:20] = 0
    add(a, 8)
    for i, s in enumerate("BOQISZ"):
        for thick in (3, 6, 8):
            a = np.zeros((65, 70), np.uint8)
            cv.putText(a, s, (8, 52), cv.FONT_HERSHEY_SIMPLEX, 2, 255, thick, cv.LINE_AA)
            x, y, w, h = cv.boundingRect(a)
            add(a[y : y + h, x : x + w], i + 10)
    return normalize(np.stack(shapes)), np.array(tags, np.intp)


def masks(gray: Image) -> Iterator[tuple[bool, int, Image]]:
    # Several luminance thresholds, both polarities. Keep native samples.
    for dark, levels in ((True, (48, 62, 76, 90, 104)), (False, (94, 117, 140, 161, 182))):
        for level in levels:
            mode = cv.THRESH_BINARY_INV if dark else cv.THRESH_BINARY
            yield (
                dark,
                level,
                np.asarray(cv.threshold(gray, level, 255, mode)[1], dtype=np.uint8),
            )


def propose(mask: Image, connect: int = 4) -> Iterator[tuple[list[Floats], float, float, bool]]:
    h, w = mask.shape
    count, labels, stats, _centroids = cv.connectedComponentsWithStats(
        mask, connectivity=connect
    )
    if count > 48:
        return
    choices = [
        (x + 0.5 * (a - 1), y + 0.5 * (b - 1), a, b, i)
        for i, (x, y, a, b, n) in enumerate(stats[1:].tolist(), 1)
        if x > 0
        and y > 0
        and x + a < w
        and y + b < h
        and max(8, 0.175 * h) <= b < 0.68 * h
        and n >= 16
        and a >= 3
        and 0.14 * b < a < 1.38 * b
        and 0.20 * a * b <= n < 0.94 * a * b
        and 0.09 * w < x + a / 2 < 0.91 * w
    ]
    choices.sort()
    for k, (x, y, a, b, i) in enumerate(choices):
        for u, v, c, d, j in choices[k + 1 :]:
            dx = u - x
            dy = v - y
            dist = math.hypot(dx, dy)
            size = (b + d) * 0.5
            if (
                abs(dy) > 1.25 * dx
                or min(b, d) < 0.70 * max(b, d)
                or not 0.31 * size < dist < 1.08 * size
            ):
                continue
            if abs((u + x) / 2 - w / 2) > 0.32 * w or not 0.15 * h < (v + y) / 2 < 0.69 * h:
                continue
            # No reads from the short end of a longer printed string.
            if any(
                ii not in (i, j)
                and 0.7 * size <= hh <= 1.32 * size
                and abs((xx - x) * dy - (yy - y) * dx) <= 0.33 * size * dist
                and min(math.hypot(xx - x, yy - y), math.hypot(xx - u, yy - v)) < size
                for xx, yy, _, hh, ii in choices
            ):
                continue
            pts = []
            for index in (i, j):
                xx, yy, ww, hh, _ = stats[index].tolist()
                local = labels[yy : yy + hh, xx : xx + ww] == index
                py, px = np.nonzero(local)
                pts.append(np.stack((px + xx, py + yy), axis=0).astype(np.float32))
            yield pts, dx, dy, False

    yield from joined(np.asarray(labels, dtype=np.int32), np.asarray(stats, dtype=np.int32))


def joined(labels: Labels, stats: Labels) -> Iterator[tuple[list[Floats], float, float, bool]]:
    """Split a touching pair only when a sparse seam separates whole glyphs."""
    h, w = labels.shape
    for i, (x, y, a, b, n) in enumerate(stats[1:].tolist(), 1):
        if not (
            x > 0
            and y > 0
            and x + a < w
            and y + b < h
            and max(9, 0.18 * h) <= b < 0.73 * h
            and 0.72 * b < a < 1.78 * b
            and n >= 44
            and 0.25 * a * b < n < 0.795 * a * b
            and 0.19 * w < x + a / 2 < 0.81 * w
            and 0.15 * h < y + b / 2 < 0.7 * h
        ):
            continue
        yy, xx = np.nonzero(labels[y : y + b, x : x + a] == i)
        p = np.stack((xx + x, yy + y), axis=0).astype(np.float32)
        _, _, angle = cv.minAreaRect(p.T.copy())
        theta = math.radians(angle if angle < 45 else angle - 90)
        dx, dy = math.cos(theta), math.sin(theta)
        u, v = p[0] * dx + p[1] * dy, p[1] * dx - p[0] * dy
        width, height = float(np.ptp(u)) + 1, float(np.ptp(v)) + 1
        if not 0.805 * height < width < 1.7 * height or height < 9:
            continue
        cols = np.rint(u - u.min()).astype(np.int32)
        hist = np.bincount(cols)
        interval = hist[int(width * 0.37) : int(width * 0.65)]
        if not interval.size:
            continue
        col = int(width * 0.37) + int(interval.argmin())
        if hist[col] > 0.39 * height:
            continue
        side = cols < col
        if min(side.sum(), (cols > col).sum()) < 18:
            continue
        yield [p[:, side], p[:, cols > col]], dx, dy, True


K = np.linspace(-0.45, 0.45, 13, dtype=np.float32)


def rectify(points: list[Floats], dx: float, dy: float) -> list[Matrix] | None:
    # A shared baseline, plus a small shear for fabric seen at an angle.
    dist = math.hypot(dx, dy)
    r = np.array((dx / dist, dy / dist), np.float32)
    n = np.array((-r[1], r[0]), np.float32)
    out: list[Matrix] = []
    for p in points:
        x, y = r @ p, n @ p
        lo, hi = float(y.min()), float(y.max())
        h = hi - lo + 1
        if h < 8.5:
            return None
        span = x[None, :] - K[:, None] * (y - (lo + hi) / 2)
        left, right = span.min(axis=1), span.max(axis=1)
        j = int(np.argmin(right - left + 0.15 * h * np.abs(K)))
        w = float(right[j] - left[j] + 1)
        if not 0.20 * h <= w <= 0.925 * h:
            return None
        ctr = r * ((left[j] + right[j]) * 0.5) + n * ((lo + hi) * 0.5)
        across = r * (w / W)
        down = (n + r * K[j]) * (h / H)
        origin = ctr - across * ((W - 1) / 2 + B) - down * ((H - 1) / 2 + B)
        out.append(
            (
                np.column_stack((across, down, origin)),
                w / h,
                h,
                float(K[j]),
                float(left[j]),
                float(right[j]),
            )
        )
    (_a, _ar, ha, sa, _, right_a), (_b, _br, hb, sb, left_b, _) = out
    if min(ha, hb) < 0.735 * max(ha, hb) or abs(sa - sb) > 0.47:
        return None
    gap = left_b - right_a
    if gap < 0.03 * min(ha, hb) or gap > 0.47 * max(ha, hb):
        return None
    return out


def extract(gray: Image, out: list[Matrix], dark: bool) -> Floats:
    data = []
    for matrix, aspect, h, skew, _, _ in out:
        glyph = cv.warpAffine(
            gray,
            matrix,
            (W + 2 * B, H + 2 * B),
            flags=cv.INTER_LINEAR | cv.WARP_INVERSE_MAP,
            borderMode=cv.BORDER_REPLICATE,
        )
        if dark:
            glyph = cv.bitwise_not(glyph)
        data.append(glyph)
    return np.array(data, dtype=np.float32)


def classify(patches: Floats) -> tuple[str, Pair, Pair, Floats] | None:
    standards_, tags = standards()
    pixels = patches.reshape(2, -1)
    split = np.partition(pixels, (100, -100), axis=1)
    lo = split[:, 100]
    hi = split[:, -100]
    if (hi - lo).min() < 46:
        return None
    norm = np.clip((pixels - lo[:, None]) / (hi - lo)[:, None], 0, 1)
    norm = normalize(norm - norm.mean(axis=1, keepdims=True))
    per = norm @ standards_.T
    scores = np.zeros((2, 16), np.float32)
    for g in (0, 1):
        np.maximum.at(scores[g], tags, per[g])
    best = np.argsort(scores[:, :10])[:, -1]
    strength = scores[[0, 1], best]
    dmargin = strength - np.sort(scores[:, :10])[:, -2]
    return (
        "".join(str(d) for d in best),
        (float(strength[0]), float(strength[1])),
        (float(dmargin[0]), float(dmargin[1])),
        scores,
    )


@dataclass
class Candidate:
    value: str
    ncc: Pair
    margin: Pair
    level: int
    dark: bool
    patches: Floats
    out: list[Matrix]
    scores: Floats

    @property
    def center(self) -> Pair:
        # In native shoulder-crop pixels, never a face point.
        c = np.array([(W - 1) / 2 + B, (H - 1) / 2 + B, 1], np.float32)
        pos = (self.out[0][0] @ c + self.out[1][0] @ c) * 0.5
        return float(pos[0]), float(pos[1])

    @property
    def height(self) -> float:
        return min(m[2] for m in self.out)

    @property
    def quality(self) -> float:
        return min(self.ncc) + 0.35 * min(0.15, min(self.margin))


def trial(
    gray: Image, points: list[Floats], dx: float, dy: float, dark: bool, level: int
) -> Candidate | None:
    out = rectify(points, dx, dy)
    if out is None:
        return None
    patches = extract(gray, out, dark)
    cl = classify(patches)
    if cl is None:
        return None
    value, ncc, margin, scores = cl
    return Candidate(value, ncc, margin, level, dark, patches, out, scores)


def proposals(patch: Image) -> Iterator[Candidate]:
    if min(patch.shape[:2]) < 15:
        return
    gray = (
        np.asarray(cv.cvtColor(patch, cv.COLOR_BGR2GRAY), dtype=np.uint8)
        if patch.ndim == 3
        else patch
    )
    lo, hi, _, _ = cv.minMaxLoc(gray)
    if hi - lo < 75:
        return
    for dark, level, binary in masks(gray):
        for points, dx, dy, joined_pair in propose(binary):
            q = trial(gray, points, dx, dy, dark, level)
            if q is None:
                continue
            if min(q.ncc) < 0.54:
                continue
            yield q
            if min(q.ncc) > 0.90 or joined_pair:
                continue
            for tilt in (-0.135, 0.135):
                q2 = trial(gray, points, dx - tilt * dy, dy + tilt * dx, dark, level)
                if q2 is not None:
                    yield q2


def bars(z: Floats) -> tuple[float, ...]:
    c = np.partition(z.ravel(), (100, -100))
    a = np.clip((z - c[100]) / (c[-100] - c[100]), 0, 1)[B:-B, B:-B]
    return tuple(
        float(a[y - 1 : y + 2, x - 1 : x + 2].mean())
        for x, y in (
            (8, 2),
            (13, 8),
            (13, 19),
            (8, 25),
            (2, 19),
            (2, 8),
            (8, 14),
            (8, 8),
            (8, 19),
        )
    )


def shaped(z: Floats, d: int) -> bool:
    if d in (1, 4):
        return True
    b = bars(z)
    if d == 7:
        return b[0] > 0.61 and b[2] < 0.51 and b[4] < 0.45 and b[8] > 0.45
    if max(b[7:]) > 0.41:
        return False
    for k, (letter, value) in enumerate(zip("abcdefg", b)):
        if letter in BARS[d]:
            if value < (0.51 if d == 3 and k == 6 else 0.56):
                return False
        elif value > 0.41:
            return False
    return True


def plausible(q: Candidate) -> bool:
    if min(q.ncc) < 0.737 or min(q.margin) < 0.008:
        return False
    for k, letter in enumerate(q.value):
        score = q.ncc[k]
        d = int(letter)
        aspect = q.out[k][1]
        if score - max(q.scores[k, 10:]) < 0.001 or (d in (0, 8) and aspect > 0.744):
            return False
        if d != 1 and aspect < 0.325 or d == 1 and aspect > 0.49:
            return False
        if q.margin[k] < 0.02 and score < 0.84:
            return False
        if d in (1, 4, 7) and (score < 0.77 or q.margin[k] < 0.047):
            return False
        if d in (6, 9) and (score < 0.842 or q.margin[k] < 0.03 or aspect < 0.435):
            return False
        if d in (3, 5) and (score < 0.815 or q.margin[k] < 0.038):
            return False
        if not shaped(q.patches[k], d):
            return False
    return True


def fabric(patch: Image, q: Candidate) -> bool:
    """Require some blank material beside *both* digits on that same frame."""
    gray = patch.ndim == 2
    sides = []
    for k, (matrix, aspect, height, *_) in enumerate(q.out):
        # Verify a quarter of one number-height outside each edge at mid-height.
        # An adjacent letter, detached fragment or background can spoil that.
        width = 0.24 * height
        norm = np.linalg.norm(matrix[:, 0])
        sign = 1 - 2 * k
        across = -sign * matrix[:, 0] * (width / 7 / norm)
        origin = matrix[:, 2] + (2.5 if k == 0 else 18.5) * matrix[:, 0] + 5 * matrix[:, 1]
        origin = origin + across * 0.75
        # Require the near edge and the outer strip to stay on the source crop.
        outer = origin + across * 6
        corners = np.stack(
            (origin, origin + matrix[:, 1] * 22, outer, outer + matrix[:, 1] * 22)
        )
        if (corners.min(axis=0) < 0).any() or (
            corners.max(axis=0) > np.array(patch.shape[:2][::-1]) - 1
        ).any():
            return False
        m = np.column_stack((across, matrix[:, 1], origin))
        s = cv.warpAffine(
            patch,
            m,
            (7, 23),
            flags=cv.INTER_LINEAR | cv.WARP_INVERSE_MAP,
            borderMode=cv.BORDER_REPLICATE,
        )
        levels = s if gray else cv.cvtColor(s, cv.COLOR_BGR2GRAY)
        fg = levels < q.level if q.dark else levels > q.level
        if fg.mean() > 0.11 or (fg.sum(axis=0) >= 9).any():
            return False
        sides.append(s)
    if not gray:
        # Compare the two blank areas. Never classify a team or a player here.
        left, right = np.median(np.stack(sides), axis=(1, 2))
        if np.linalg.norm(left - right) > 86:
            return False
        hue = (left - left.mean()) - (right - right.mean())
        if np.linalg.norm(hue) > 40:
            return False
    return True


def read(patch: Image) -> Candidate | None:
    """Candidate for a single frame from a BGR shoulder crop, or None.

    Caller passes the full width of a single skater box and the band at
    8.5% to 57.5% of its height. The numeric scores are not probabilities.
    Never use a single-frame candidate as evidence by itself.
    """
    results = list(proposals(patch))
    accepted = [r for r in results if plausible(r)]
    if len({r.value for r in accepted}) != 1:
        return None
    q = max(accepted, key=lambda r: r.quality)
    if any(r.value != q.value and r.quality > max(0.79, q.quality - 0.012) for r in results):
        return None
    x, y = q.center
    h, w = patch.shape[:2]
    # Low numbers in merged body boxes can belong to a second skater.
    if not 0.215 * w <= x <= 0.785 * w or not 0.165 * h <= y <= 0.575 * h:
        return None
    return q if fabric(patch, q) else None


def read_box(frame_bgr: Image, box: Box) -> Reading | None:
    """Read the native upper back, preserving coordinates in the original view."""
    x, y, w, h = box
    if (
        frame_bgr.ndim != 3
        or frame_bgr.shape[2] != 3
        or frame_bgr.dtype != np.uint8
        or min(x, y) < 0
        or w < 15
        or h <= 0
        or x + w > frame_bgr.shape[1]
        or y + h > frame_bgr.shape[0]
    ):
        return None
    top = y + int(0.085 * h)
    patch = frame_bgr[top : y + int(0.575 * h), x : x + w]
    q = read(patch)
    if q is None:
        return None
    cx, cy = q.center
    return Reading(
        q.value,
        round(min(q.ncc), 4),
        round(min(q.margin), 4),
        q.dark,
        (round(x + cx, 2), round(top + cy, 2)),
        round(q.height, 2),
        zlib.crc32(patch.tobytes()),
    )
