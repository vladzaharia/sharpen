"""The map of a rink nobody has marked, found from the paint on its clear picture.

Red and blue paint are told from the ice around them. Many cameras are tried against
that paint, the best are pulled onto it, and the painted marks each one predicts are
looked for in the picture. `rinkmap.survey` then judges every mark by a fit that never
saw it. The circles are not marks: they are a second witness. A wrong map is worse
than none, so whatever is not clear gives none.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from math import pi

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .media import Image
from .rinkmap import LIMITS, METRIC, SPOTS, Camera, Mark, Rink, Sheet, _fit, _misses, _snap, survey

Floats = NDArray[np.floating]

_SMALL = 960  # The width at which cameras are tried.
_TRIES, _KEPT = 120_000, 96
_RED, _BLUE, _THIN, _ICE, _OUT = 0, 1, 2, 3, 4


# ---- Paint ---------------------------------------------------------------------


_FAINT_COLOR, _FAINT_THIN = 5.5, 2.5  # How much more a snowed-over sheet's paint is raised.


def paint(picture: Image, faint: bool = False) -> tuple[Image, Image, Image]:
    """How red and how blue each pixel is against the ice around it, and how much of a
    thin dark line: film keeps no color of a line less than a pixel wide. 0 to 255.

    faint: under snow the paint keeps a twentieth of its color. It is raised after
    the grain is taken out."""
    high, wide = picture.shape[:2]
    more, line = (_FAINT_COLOR, _FAINT_THIN) if faint else (1.0, 1.0)
    green = cv.GaussianBlur(picture[..., 1], (0, 0), 1)
    small = cv.resize(picture, (_SMALL, round(high * _SMALL / wide)), interpolation=cv.INTER_AREA)
    around = cv.resize(cv.medianBlur(small, 41), (wide, high), interpolation=cv.INTER_LINEAR)
    red, blue = np.empty((high, wide), np.uint8), np.empty((high, wide), np.uint8)
    if faint:
        picture = cv.GaussianBlur(picture, (0, 0), 2)
    # In bands, so that the wide numbers are never held for the whole picture.
    for top in range(0, high, 128):
        rows = slice(top, top + 128)
        ice = around[rows].astype(np.float32) + 12
        b, g, r = np.moveaxis((picture[rows] + np.float32(12)) / ice, 2, 0)
        red[rows] = np.clip(np.minimum(r - g, r - b) * 400 * more, 0, 255)
        blue[rows] = np.clip((b - r) * 400 * more, 0, 255)
    round_ = cv.getStructuringElement(cv.MORPH_ELLIPSE, (11, 11))
    dip = cv.morphologyEx(green, cv.MORPH_BLACKHAT, round_).astype(np.float32)
    thin = np.clip(dip / (around[..., 1] + np.float32(12)) * 1000 * line, 0, 255).astype(np.uint8)
    return red, blue, thin


def _ice(small: Image) -> Image:
    """Where the sheet is: the largest bright part without color, its paint filled in."""
    lab = cv.medianBlur(cv.cvtColor(small, cv.COLOR_BGR2LAB), 9).astype(np.float32)
    # The lamps give the ice a tint: colors count from the bright parts' own.
    light = np.percentile(lab[..., 0], 85)
    bright = lab[..., 0] > 0.6 * light
    if not bright.any():
        return np.zeros(small.shape[:2], np.uint8)
    tint = np.median(lab[bright][:, 1:], axis=0)
    plain = bright & (np.hypot(*(lab[..., 1:] - tint).transpose(2, 0, 1)) < 14)
    by = small.shape[1] // 160
    mask = cv.morphologyEx(plain.astype(np.uint8), cv.MORPH_OPEN, np.ones((by, by), np.uint8))
    return _filled(mask, by)


def _filled(mask: Image, by: int) -> Image:
    """The largest part of a mask, its gaps closed and its holes filled."""
    round_ = cv.getStructuringElement(cv.MORPH_ELLIPSE, (4 * by + 1, 4 * by + 1))
    # Closed with room at the picture's edge, or it would grow a frame.
    room = cv.copyMakeBorder(mask, 40, 40, 40, 40, cv.BORDER_CONSTANT)
    mask = cv.morphologyEx(room, cv.MORPH_CLOSE, round_)[40:-40, 40:-40]
    outlines, _ = cv.findContours(mask, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE)
    out = np.zeros_like(mask)
    if outlines:
        cv.drawContours(out, [max(outlines, key=cv.contourArea)], -1, 1, -1)
    return out


def _walled(small: Image) -> Image:
    """Where the sheet is when what is around it is as bright and as gray: the largest
    part that no edge crosses. Only faint paint lets it be one part."""
    lab = cv.medianBlur(cv.cvtColor(small, cv.COLOR_BGR2LAB), 3).astype(np.float32)
    bright = lab[..., 0] > 0.75 * np.percentile(lab[..., 0], 85)
    if not bright.any():
        return np.zeros(small.shape[:2], np.uint8)
    tint = np.median(lab[bright][:, 1:], axis=0)
    plain = bright & (np.hypot(*(lab[..., 1:] - tint).transpose(2, 0, 1)) < 14)
    slopes = [cv.Sobel(lab, cv.CV_32F, *way, scale=1 / 8) for way in ((1, 0), (0, 1))]
    flat = np.sqrt(sum((slope**2).sum(2) for slope in slopes)) < 7
    mask = cv.morphologyEx(
        (plain & flat).astype(np.uint8), cv.MORPH_OPEN, np.ones((3, 3), np.uint8)
    )
    count, parts, sizes, _ = cv.connectedComponentsWithStats(mask, connectivity=4)
    if count < 2:
        return np.zeros_like(mask)
    one = (parts == 1 + sizes[1:, cv.CC_STAT_AREA].argmax()).astype(np.uint8)
    return _filled(one, small.shape[1] // 160)


# ---- The sheet's paint as points -------------------------------------------------


@dataclass(frozen=True, slots=True)
class _Points:
    """x = sign · (half · length + line · blue) + x0 and so on: linear in the sizes."""

    x: Floats  # n by 4: a constant, half the length, the blue line, unused.
    y: Floats  # n by 2: a constant, half the width.
    color: NDArray[np.int64]
    group: NDArray[np.int64]


def _points(book: Sheet, step: float) -> _Points:
    rows: list[tuple[float, float, float, float, float, int, int]] = []
    group, off = 0, book.length / 2 - book.goal

    def add(x: tuple[float, float, float], y: tuple[float, float], color: int) -> None:
        rows.append((*x, *y, color, group))

    for y in np.arange(-1, 1.01, step / 45):
        add((0, 0, 0), (0, float(y) * 0.96), _RED)
    for a in (-1, 1):
        group += 1
        for y in np.arange(-1, 1.01, step / 45):
            add((0, 0, a), (0, float(y) * 0.96), _BLUE)
        group += 1
        for y in np.arange(-1, 1.01, step / 45):
            add((-off * a, a, 0), (0, float(y) * 0.8), _THIN)
        for b in (-1, 1):
            group += 1
            for d in (-0.6, 0, 0.6):
                add(((book.neutral_dot - book.blue) * a + d, 0, a), (b * book.across, 0), _RED)
            group += 1
            end = (book.end_dot - book.length / 2) * a
            for d in (-0.6, 0, 0.6):
                add((end + d, a, 0), (b * book.across, 0), _RED)
            group += 1
            for t in np.arange(0, 2 * pi, step / book.radius):
                add(
                    (end + book.radius * float(np.cos(t)), a, 0),
                    (b * book.across + book.radius * float(np.sin(t)), 0),
                    _THIN,
                )
    group += 1
    for x in (-0.95, -0.8, -0.55, -0.12, 0.12, 0.55, 0.8, 0.95):
        for y in (-0.6, -0.2, 0.2, 0.6, 0.93):
            if abs(x) < 0.9 or abs(y) < 0.5:
                add((0, x, 0), (0, y), _ICE)
    group += 1
    for x, y in ((-0.6, 1.4), (-0.3, 1.4), (0, 1.4), (0.3, 1.4), (0.6, 1.4)):
        add((0, x, 0), (0, y), _OUT)
    for y in (-0.5, 0.0, 0.5, 1.0):
        for a in (-1.12, 1.12):
            add((0, a, 0), (0, y), _OUT)
    at = np.array(rows)
    return _Points(at[:, :3], at[:, 3:5], at[:, 5].astype(int), at[:, 6].astype(int))


# ---- Many cameras at once --------------------------------------------------------

# x, y, height, yaw, pitch, roll, the picture's angle over pi, row over height,
# length, width, blue.
_USUAL = np.array([0, -58, 28, 0, -0.35, 0, 0.8, 0.5, 200, 88, 25.5])
_LOOSE = np.array([12, 14, 14, 0.15, 0.25, 0.03, 0.2, 0.15, 5, 7, 2.0])
# No rink and no camera is beyond these.
_BOUNDS = {2: (8, 60), 6: (0.45, 1.12), 8: (180, 212), 9: (74, 106), 10: (20, 30)}
_SHAKE = np.array([1.5, 4, 3, 0.02, 0.06, 0.01, 0.05, 0.03, 3, 3, 0.7])
_SCALE = np.array([1, 1, 1, 0.01, 0.01, 0.01, 0.01, 0.01, 1, 1, 0.5])


def _seen(p: Floats, points: _Points) -> tuple[Floats, ...]:
    """Every point as every camera has it, k by n: to its right, down and ahead, then the
    same before the roll, and how far along the ice it is."""
    x = points.x.astype(np.float32) @ np.stack([np.ones(len(p)), p[:, 8] / 2, p[:, 10]])
    y = points.y.astype(np.float32) @ np.stack([np.ones(len(p)), p[:, 9] / 2])
    dx = x.T.astype(np.float32) - p[:, :1]
    dz = y.T.astype(np.float32) - p[:, 1:2]
    down = p[:, 2:3]
    a, b, c, d, e, f = _turns(p)
    far = b * dx + a * dz
    s, t, w = a * dx - b * dz, c * down + d * far, -d * down + c * far
    return e * s + f * t, -f * s + e * t, w, s, t, far


def _turns(p: Floats) -> tuple[Floats, ...]:
    """The cosine and sine of yaw, pitch and roll, as Camera._turn has them."""
    return tuple(fn(p[:, i : i + 1]) for i in (3, 4, 5) for fn in (np.cos, np.sin))


def _project(p: Floats, points: _Points, size: tuple[int, int]) -> tuple[Floats, Floats]:
    """Pixels of every point for every camera: k by n."""
    p = p.astype(np.float32)
    wide, high = size
    s, t, w, *_ = _seen(p, points)
    pixel = p[:, 6:7] * pi / wide
    u = np.arctan2(s, w) / pixel + (wide - 1) / 2
    return u, np.arctan2(t, np.hypot(s, w)) / pixel + p[:, 7:8] * high


def _slopes(p: Floats, points: _Points, size: tuple[int, int], gu: Floats, gv: Floats) -> Floats:
    """How a value that changes by gu and gv a pixel changes with each of the 11 numbers of
    its camera, in steps of _SCALE: the chain rule through _project, backwards."""
    p, gu, gv = (a.astype(np.float32) for a in (p, gu, gv))
    wide, high = size
    s, t, w, s0, t0, far = _seen(p, points)
    a, b, c, d, e, f = _turns(p)
    flat = np.maximum(s * s + w * w, 1e-6)
    r, whole = np.sqrt(flat), flat + t * t
    pixel = p[:, 6:7] * pi / wide
    hu, hv = gu / pixel, gv / pixel
    side, ahead = hu / flat, hv * t / (r * whole)
    by_s, by_t, by_w = side * w - ahead * s, hv * r / whole, -side * s - ahead * w
    by_s0, by_t0 = e * by_s - f * by_t, f * by_s + e * by_t
    by_far, by_down = d * by_t0 + c * by_w, c * by_t0 - d * by_w
    by_x, by_z = a * by_s0 + b * by_far, -b * by_s0 + a * by_far
    x, y = points.x.astype(np.float32), points.y.astype(np.float32)
    out = np.empty((*gu.shape, 11), np.float32)
    out[..., 0], out[..., 1], out[..., 2] = -by_x, -by_z, by_down
    out[..., 3] = s0 * by_far - far * by_s0
    out[..., 4] = w * by_t0 - t0 * by_w
    out[..., 5] = t * by_s - s * by_t
    out[..., 6] = -(hu * np.arctan2(s, w) + hv * np.arctan2(t, r)) / p[:, 6:7]
    out[..., 7] = gv * high
    out[..., 8], out[..., 9], out[..., 10] = by_x * x[:, 1] / 2, by_z * y[:, 1] / 2, by_x * x[:, 2]
    return out * _SCALE.astype(np.float32)


def _look(
    layers: Floats, color: NDArray[np.int64], u: Floats, v: Floats, out: float | Floats
) -> Floats:
    """The value of each point's layer at its pixel."""
    high, wide = layers.shape[1:]
    i, j = np.rint(v), np.rint(u)
    inside = (i >= 0) & (i < high) & (j >= 0) & (j < wide)
    i, j = np.where(inside, i, 0).astype(np.intp), np.where(inside, j, 0).astype(np.intp)
    return np.where(inside, layers[color, i, j], out)


def _starts(rng: np.random.Generator, count: int, size: tuple[int, int]) -> Floats:
    """Cameras under any roof, turned so that center ice is near the picture's middle."""
    wide, high = size
    p = np.empty((count, 11))
    p[:, 0] = rng.uniform(-18, 18, count)
    p[:, 2] = rng.uniform(10, 50, count)
    p[:, 9] = rng.uniform(80, 100, count)
    p[:, 1] = -p[:, 9] / 2 - rng.uniform(1, 45, count)
    p[:, 3] = 0
    p[:, 4] = -rng.uniform(0, 0.8, count)
    p[:, 5] = rng.normal(0, 0.02, count)
    p[:, 6] = rng.uniform(0.5, 1.05, count)
    p[:, 7] = 0
    p[:, 8] = rng.normal(200, 4, count)
    p[:, 10] = rng.normal(25.5, 1, count)
    dot = _Points(np.zeros((1, 3)), np.zeros((1, 2)), np.zeros(1, int), np.zeros(1, int))
    u, v = _project(p, dot, size)
    at = rng.uniform(0.38, 0.62, count) * wide, rng.uniform(0.2, 0.75, count) * high
    p[:, 3] = (u[:, 0] - at[0]) * p[:, 6] * pi / wide
    p[:, 7] = (at[1] - v[:, 0]) / high
    return p


def _go_on() -> None:
    """Nothing stops a search that has no limit."""


def _score(
    p: Floats, points: _Points, layers: Floats, size: tuple[int, int],
    check: Callable[[], None] = _go_on,
) -> Floats:  # fmt: skip
    """The mean over the painted things of how much of each lies on its paint."""
    out = np.zeros(len(p))
    for i, (low, high) in _BOUNDS.items():
        out -= (p[:, i] < low) | (p[:, i] > high)
    for top in range(0, len(p), 4000):
        check()
        part = slice(top, top + 4000)
        beyond = (points.color == _OUT).astype(np.float32)
        got = _look(layers, points.color, *_project(p[part], points, size), beyond)
        for g in range(points.group.max() + 1):
            one = points.group == g
            out[part] += got[:, one].mean(1) * (3.0 if points.color[one][0] >= _ICE else 1.0)
    return np.where(out < 0, 0, out / (points.group.max() + 1))


def _pull(
    p: Floats, points: _Points, away: Floats, size: tuple[int, int], reaches: Sequence[float],
    check: Callable[[], None] = _go_on,
) -> Floats:  # fmt: skip
    """Move each camera until its paint lies on the picture's: least squares, damped."""
    slope_v, slope_u = np.gradient(away[:3], axis=(1, 2))
    some = points.color < _ICE
    points = _Points(points.x[some], points.y[some], points.color[some], points.group[some])
    # Each painted thing counts alike, however many points it has.
    many = np.bincount(points.group)[points.group]
    share = 1 / np.sqrt(np.maximum(many, 6))

    def cost(p: Floats, reach: float) -> tuple[Floats, Floats, Floats, Floats]:
        u, v = _project(p, points, size)
        d = _look(away[:3], points.color, u, v, 4 * reach)
        held = (p - _USUAL) / _LOOSE
        total = (share**2 * d**2 / (1 + (d / reach) ** 2)).sum(1) / reach**2
        return u, v, d, total + 0.02 * (held**2).sum(1)

    for reach in reaches:
        damp = np.full(len(p), 1e-2)
        u, v, d, best = cost(p, reach)
        for _ in range(12):
            check()
            w = share / (1 + (d / reach) ** 2) / reach
            gu = _look(slope_u, points.color, u, v, 0.0) * w
            gv = _look(slope_v, points.color, u, v, 0.0) * w
            j = _slopes(p, points, size, gu, gv)
            loose = _LOOSE / _SCALE
            normal = (j.transpose(0, 2, 1) @ j).astype(float) + np.diag(0.02 / loose**2)
            pull = np.einsum("kni,kn->ki", j, d * w).astype(float)
            pull += 0.02 * (p - _USUAL) / _SCALE / loose**2
            normal += damp[:, None, None] * (normal * np.eye(11) + 1e-6 * np.eye(11))
            trial = p - np.linalg.solve(normal, pull[..., None])[..., 0] * _SCALE
            got = cost(trial, reach)
            fine = np.isfinite(got[3]) & (got[3] < best) & (trial[:, 2] > 8) & (trial[:, 6] > 0.3)
            p = np.where(fine[:, None], trial, p)
            u, v, d = (np.where(fine[:, None], n, o) for n, o in zip(got[:3], (u, v, d)))
            best = np.where(fine, got[3], best)
            damp = np.where(fine, np.maximum(damp / 5, 1e-7), damp * 6)
    return p


def _away(layers: Sequence[Image], least: int) -> Floats:
    """Pixels from each place to the nearest paint of each kind."""
    return np.stack(
        [cv.distanceTransform((a < least).astype(np.uint8), cv.DIST_L2, 5) for a in layers]
    )


def cameras(
    picture: Image, paints: Sequence[Image], seed: int = 0, faint: bool = False,
    check: Callable[[], None] = _go_on,
) -> tuple[Floats, Image]:  # fmt: skip
    """The cameras that explain the paint best, best first, and where the ice is."""
    size = _SMALL, round(picture.shape[0] * _SMALL / picture.shape[1])
    small = cv.resize(picture, size, interpolation=cv.INTER_AREA)
    ice = _walled(small) if faint else _ice(small)
    # A thin line fades as the picture shrinks, so the strongest pixel stands for its square.
    by = max(1, round(picture.shape[1] / _SMALL))
    less = [
        cv.resize(cv.dilate(cv.GaussianBlur(layer, (0, 0), 1), np.ones((by, by), np.uint8)), size,
                  interpolation=cv.INTER_NEAREST)
        for layer in paints
    ]  # fmt: skip
    # Red and blue in the stands and on the boards say nothing of the ice.
    room = cv.erode(ice, np.ones((5, 5), np.uint8), borderValue=1)
    away = _away([layer * room for layer in less], 45)
    plain = np.stack([ice, 1 - ice]).astype(np.float32)
    rng = np.random.default_rng(seed)
    p = _starts(rng, _TRIES, size)
    rough, fine = _points(Sheet(), 11.0), _points(Sheet(), 3.0)
    for points, near, keep in ((rough, 10.0, 6000), (fine, 7.0, _KEPT)):
        layers = np.concatenate([np.exp(-((away / near) ** 2) / 2), plain])
        p = p[np.argsort(-_score(p, points, layers, size, check))[:keep]]
    p = _pull(p, _points(Sheet(), 2.5), away, size, (25.0, 10.0, 4.0), check)
    layers = np.concatenate([np.exp(-((away / 1.5) ** 2) / 2), plain])
    # Some stop short, a circle on a goal line. The best few are shaken and pulled again.
    for shake in (1.0, 0.5):
        p = p[np.argsort(-_score(p, fine, layers, size))]
        p = np.repeat(p[_apart(p, 12)], 9, axis=0)
        p[np.arange(len(p)) % 9 > 0] += (rng.normal(0, shake, (len(p), 11)) * _SHAKE)[
            np.arange(len(p)) % 9 > 0
        ]
        p = _pull(p, _points(Sheet(), 2.5), away, size, (12.0, 5.0, 2.0), check)
    return p[np.argsort(-_score(p, fine, layers, size))], room


# ---- The marks a camera predicts, looked for ---------------------------------------


def _unpack(p: Floats, size: tuple[int, int], book: Sheet) -> tuple[Camera, Sheet]:
    x, y, height, yaw, pitch, roll, turn, row, length, width, blue = map(float, p)
    wide, high = size
    camera = Camera(x, y, height, yaw, pitch, roll, turn * pi / wide, row * high, (wide - 1) / 2)
    return camera, replace(book, length=length, width=width, blue=blue)


def _at(image: Image, camera: Camera, x: Floats, y: Floats) -> Floats:
    u, v = camera.picture(x, y)
    return cv.remap(
        image, u.astype(np.float32), v.astype(np.float32), cv.INTER_LINEAR,
        borderMode=cv.BORDER_CONSTANT,
    ).astype(np.float32)  # fmt: skip


def _step(picture: Image, camera: Camera, x: Floats, y: Floats) -> Floats:
    """How strongly the picture changes along y, for the many x together: the ice's edge."""
    gx, gy = np.meshgrid(x, y)
    strip = _at(picture, camera, gx, gy)
    light = np.maximum(np.median(strip[: len(y) // 4]), 20)
    run = np.cumsum(np.concatenate([np.zeros((1, *strip.shape[1:])), strip]), 0)
    n = 8  # Of a tenth of a foot, on each side.
    after, before = run[2 * n :] - run[n:-n], run[n:-n] - run[: -2 * n]
    change = np.abs(after - before).max(2) / n / light
    return np.r_[np.zeros(n), np.median(change, 1), np.zeros(n - 1)]


def _width(picture: Image, camera: Camera) -> float | None:
    """Feet from the long middle to the foot of the far boards: the first long, clear edge."""
    y = np.arange(36.0, 56.0, 0.1)
    x = np.r_[np.arange(-55.0, -29, 1.5), np.arange(-20.0, -3, 1.5)]
    change = _step(picture, camera, np.r_[x, -x], y)
    if change.max() < 0.04:
        return None
    top = (change[1:-1] >= change[:-2]) & (change[1:-1] >= change[2:])
    clear = np.nonzero(top & (change[1:-1] > max(0.025, 0.12 * change.max())))[0] + 1
    return float(y[clear[0]]) if len(clear) else None


def _tint(picture: Image, camera: Camera, x: Floats, y: Floats, paint: str) -> Floats:
    """How much paint each place has against the ice beside it, along the first axis.

    A thin line is less than a pixel, and film keeps color at half its size: there only
    the green that red paint takes away is left to see.
    """
    at = _at(picture, camera, x, y) + 12
    at /= np.median(at, 0, keepdims=True)
    b, g, r = np.moveaxis(at, 2, 0)
    if paint == "thin":
        return 100 * (1 - g)
    return 100 * (b - r if paint == "blue" else np.minimum(r - g, r - b))


_FAINT = 0.25  # Hundredths of the ice's own light: what a worn thin line still has.


def _peak(profile: Floats, step: float, half: float, reach: float) -> float | None:
    """Feet from the middle of a profile to the one clear peak within reach, a line wide."""
    n = max(1, round(half / step))
    run = np.convolve(profile, np.ones(2 * n + 1) / (2 * n + 1), "same")
    # Against the ice on both sides of it.
    gap = 2 * n + 2
    middle, m = len(profile) // 2, round(reach / step)
    at = np.arange(middle - m, middle + m + 1)
    core = run[at] - np.maximum(run[at - gap], run[at + gap])
    i = int(core.argmax())
    if core[i] < _FAINT or i in (0, len(core) - 1):
        return None
    rest = core[np.abs(np.arange(len(core)) - i) > gap]
    if len(rest) and rest.max() > 0.5 * core[i]:
        return None
    a, b, c = core[i - 1 : i + 2]
    return (i - m + float(0.5 * (a - c) / (a - 2 * b + c - 1e-9))) * step


def _blurred(camera: Camera, x: Floats, y: Floats, dx: Floats, dy: Floats, half: float) -> float:
    """Half the width a line has on film: its own, and what a pixel or two spreads it over."""
    a, b = camera.picture(x, y), camera.picture(x + 0.1 * dx, y + 0.1 * dy)
    pixels = float(np.median(np.hypot(a[0] - b[0], a[1] - b[1]))) * 10
    return min(1.2, float(np.hypot(half, 1.3 / max(pixels, 0.1))) + 0.05)


def _line(
    picture: Image, camera: Camera, x: float, y: Floats, half: float, paint: str
) -> float | None:
    step, reach = 0.05, 1.8
    here = np.full(len(y), x)
    half = _blurred(camera, here, y, np.ones(len(y)), np.zeros(len(y)), half)
    wide = reach + 3 * half + 0.3
    across = np.arange(-round(wide / step), round(wide / step) + 1) * step
    gy, gx = np.meshgrid(y, x + across)
    got = np.sort(_tint(picture, camera, gx, gy, paint), 1)
    # Without the strongest and weakest quarter: a player's ghost, a letter, a lamp.
    fourth = got.shape[1] // 4
    return _peak(got[:, fourth:-fourth].mean(1), step, half, reach)


def _along_goal(near: bool) -> Floats:
    """Where across the sheet a goal line is averaged: it is less than a pixel wide."""
    y = np.linspace(7, 31, 160)
    return -y if near else y


def goal_line(picture: Image, camera: Camera, mark: Mark) -> Mark:
    """A goal line's mark moved onto its red paint, if that is within reach."""
    x, y = (float(a[0]) for a in camera.feet(np.array([mark.u]), np.array([mark.v])))
    if not np.isfinite([x, y]).all():
        return mark
    off = _line(picture, camera, x, _along_goal("near" in mark.name), 1 / 12, "thin")
    if off is None:
        return mark
    u, v = camera.picture(np.array([x + off]), np.array([y]))
    return replace(mark, u=float(u[0]), v=float(v[0]), snapped=True)


def _dot(picture: Image, camera: Camera, x: float, y: float) -> tuple[float, float] | None:
    """Feet from a place to the one dark dot within reach. Far away film keeps no red of a
    dot, and under snow little anywhere: only the green it takes from the ice is left."""
    step, reach = 0.1, 1.5
    n = round((reach + 2) / step)
    along = np.arange(-n, n + 1) * step
    gx, gy = np.meshgrid(x + along, y + along)
    at = _at(picture, camera, gx, gy)[..., 1] + 12
    dark = 100 * (1 - at / np.median(at)).clip(-0.2, 0.2)
    m = round(1.9 / step)
    around = np.arange(-m, m + 1) * step
    ax, ay = np.meshgrid(around, around)
    off, way = np.hypot(ax, ay), np.arctan2(ay, ax)

    def mean(some: NDArray[np.bool_]) -> Floats:
        core = some / some.sum()
        return cv.matchTemplate(dark.astype(np.float32), core.astype(np.float32), cv.TM_CCORR)

    # Darker than the ice on every side: a line or a letter runs on to one of them.
    ring = (off > 1.25) & (off < 1.8)
    sides = [ring & (np.abs((way - k * pi / 3 + pi) % (2 * pi) - pi) < pi / 6) for k in range(6)]
    score = mean(off <= 0.9) - np.max([mean(side) for side in sides], axis=0)
    j, i = (int(k) for k in np.unravel_index(score.argmax(), score.shape))
    if score[j, i] < 1.0 or i in (0, len(score) - 1) or j in (0, len(score) - 1):
        return None
    gx, gy = np.meshgrid(np.arange(len(score)) - i, np.arange(len(score)) - j)
    if score[np.hypot(gx, gy) > 1.2 / step].max(initial=0) > 0.6 * score[j, i]:
        return None
    # The middle of the disc by its weight, steadier than the peak.
    c = len(score) // 2
    fine = mean(off <= 0.9) - mean(ring)

    def peak(a: float, b: float, c: float) -> float:
        bend = a - 2 * b + c
        return float(np.clip(0.5 * (a - c) / bend, -1, 1)) if bend < 0 else 0.0

    dx, dy = peak(*fine[j, i - 1 : i + 2]), peak(*fine[j - 1 : j + 2, i])
    return (i - c + dx) * step, (j - c + dy) * step


def _marks(
    picture: Image, red: Image, blue: Image, camera: Camera, sheet: Sheet, faint: bool = False
) -> tuple[list[Mark], float | None]:
    """Every painted mark found within reach of where this camera has it."""
    found = []
    side = _width(picture, camera)
    for name, spot in SPOTS.items():
        x, across = spot(sheet)
        layer = blue if "blue-line" in name else red
        if name == "center-dot" or "-post-" in name:
            continue
        if name.endswith("end"):
            if side is None:
                continue
            y = np.arange(side - 3, side + 3, 0.1)
            aside = np.arange(1.5, 9, 0.5)
            change = _step(picture, camera, np.r_[x - aside, x + aside], y)
            i = 18 + int(change[18:43].argmax())
            if change[i] >= 0.02:
                u, v = camera.picture(np.array([x]), np.array([y[i]]))
                found.append(Mark(name, float(u[0]), float(v[0])))
            continue
        if across is not None and faint:
            by = _dot(picture, camera, x, across)
            if by is not None:
                u, v = camera.picture(np.array([x + by[0]]), np.array([across + by[1]]))
                found.append(Mark(name, float(u[0]), float(v[0]), True))
            continue
        if across is not None:
            u, v = camera.picture(np.array([x]), np.array([across]))
            dot = _snap(layer, camera, Mark(name, float(u[0]), float(v[0])))
            if dot.snapped:
                found.append(dot)
            continue
        # A line is averaged along a long stretch: a thin one is less than a pixel wide.
        goal = "goal" in name
        y = np.linspace(13, 38, 160) if "far" in name else -np.linspace(13, 38, 160)
        y = _along_goal("near" in name) if goal else y
        kind = "thin" if goal else "blue" if "blue" in name else "red"
        off = _line(picture, camera, x, y, 1 / 12 if goal else 0.5, kind)
        if off is not None:
            u, v = camera.picture(np.array([x + off]), np.array([float(np.median(y))]))
            found.append(Mark(name, float(u[0]), float(v[0]), True))
    wide, high = picture.shape[1], picture.shape[0]
    return [m for m in found if 0 <= m.u <= wide - 1 and 0 <= m.v <= high - 1], side


def _witness(picture: Image, camera: Camera, sheet: Sheet) -> tuple[int, float]:
    """The circles, which are no marks: how many are there, and how far off, in feet."""
    offs = []
    step, reach = 0.05, 1.0
    r = np.arange(-96, 97) * step
    t = np.arange(0, 2 * pi, 1 / 90)
    t = t[: len(t) // 24 * 24]
    gt, gr = np.meshgrid(t, sheet.radius + r)
    for a in (-1, 1):
        for b in (-1, 1):
            x = a * sheet.end_dot + gr * np.cos(gt)
            tint = _tint(picture, camera, x, b * sheet.across + gr * np.sin(gt), "thin")
            arcs = tint.reshape(len(r), 24, -1).mean(2)
            found = []
            for k, arc in enumerate(arcs.T):
                ways = t.reshape(24, -1)[k]
                dx, dy = np.cos(ways), np.sin(ways)
                on = a * sheet.end_dot + sheet.radius * dx, b * sheet.across + sheet.radius * dy
                half = _blurred(camera, *on, dx, dy, 1 / 12)
                found.append(_peak(arc, step, half, reach))
            off = [abs(o) for o in found if o is not None]
            if len(off) >= 10:
                offs.append(float(np.median(off)))
    return len(offs), float(np.median(offs)) if offs else np.inf


@dataclass(frozen=True, slots=True)
class Found:
    """One proposal and what speaks for it."""

    rink: Rink | None
    score: float
    circles: int = 0
    circle_ft: float = np.inf
    why: str | None = None
    book: dict[str, float] | None = None  # Feet each place lies from where the book has it.
    tall: float = 0.0  # What a stretched picture would leave of its misses.
    own: dict[str, float | None] | None = None  # What its held-out marks say alone.


@dataclass(frozen=True, slots=True)
class _Painted:
    """A sheet that holds to no book: every place along and across it is its own."""

    length: float
    width: float
    blue: float
    metric: bool
    goal: float
    end_dot: float
    neutral_dot: float
    across: float
    radius: float


_PLACES = ("goal", "end_dot", "neutral_dot", "across")


def _by_the_book(rink: Rink) -> dict[str, float]:
    """How far each painted place lies from where the book has it, told by the same marks.

    A camera can bend itself to paint a foot off the book, and marks held out then agree
    with it. Measured from the blue lines, the paint says so."""
    s = rink.sheet
    book = _Painted(
        s.length, s.width, s.blue, s.metric, *(getattr(s, k) for k in _PLACES), s.radius
    )
    near = rink.camera, book
    _, own = _fit(rink.marks, rink.picture, _PLACES, near)  # type: ignore[arg-type]
    return {k: abs(getattr(own, k) - getattr(book, k)) for k in _PLACES}


def _stretched(rink: Rink) -> float:
    """What is left of the marks' misses when the picture is taken for a twentieth taller or
    lower than it was filmed. Little: it is such a picture."""

    def left(height: float) -> float:
        middle = rink.picture[1] / 2
        marks = [replace(m, v=(m.v - middle) / height + middle) for m in rink.marks]
        found = _fit(marks, rink.picture, rink.freed, (rink.camera, rink.sheet))
        return float(np.sqrt((_misses(*found, marks) ** 2).sum(0).mean()))

    # A tenth of a pixel is nothing to go by.
    return min(left(0.95), left(1.05)) / max(left(1.0), 0.1)


def _propose(
    p: Floats, score: float, book: Sheet, picture: Image, red: Image, blue: Image, sheet_id: str,
    faint: bool = False,
) -> Found:  # fmt: skip
    size = picture.shape[1], picture.shape[0]
    camera, sheet = _unpack(p, size, book)
    rink = None
    for _ in range(5):
        marks, side = _marks(picture, red, blue, camera, sheet, faint)
        if side is not None:
            sheet = replace(sheet, width=2 * side)
        try:
            again = survey(sheet_id, marks, size, near=(camera, book))
        except ValueError:
            # The middle is often found first. Turned to it, the ends come within reach.
            if len(marks) < 10 or sum(SPOTS[m.name](sheet)[1] is not None for m in marks) < 5:
                break
            camera, sheet = _fit(marks, size, (), (camera, sheet))
            continue
        camera, sheet = again.camera, again.sheet
        if rink is not None and len(again.marks) <= len(rink.marks):
            rink = again
            break
        rink = again
    if rink is None:
        return Found(None, score, why="too few marks")
    circles, off = _witness(picture, camera, sheet)
    if rink.refused or circles < CIRCLES or off > CIRCLE_FT:
        return Found(rink, score, circles, off, why=rink.refused)
    book, tall = _by_the_book(rink), _stretched(rink)
    # Marks held out think too well of a map: the circles' miss counts on top, and what
    # sizes that are the sheet's own leave open.
    more = _OPEN_FT if "blue" in rink.freed else _LEAST_FT
    said = {k: None if e is None else round(e + off + more[k], 3) for k, e in rink.errors.items()}
    return Found(replace(rink, errors=said), score, circles, off, None, book, tall, rink.errors)


# ---- The answer --------------------------------------------------------------------

_MIDDLE = 1920  # The width at which the best few are pulled on.
_DISTINCT = 0.01  # Of the picture's width: two cameras that differ by this are two answers.
# What a map nobody marked must show before it is believed. Narrower than for a person's marks.
MOST = {"middle": 0.25, "ends": 0.45}
# A real lens is a little off its own rule: on film the circles of a right map lie 0.18 off.
CIRCLES, CIRCLE_FT = 3, 0.25
# Paint of another book, laid a tenth larger, can look like this one. No full sheet is so.
SIZES = {"length": (183.0, 207.0), "width": (78.0, 104.0), "blue": (22.5, 28.5)}
# The international book leaves only the width free. Else a sheet in feet passes for a large one.
METRIC_SIZES = {"length": (193.5, 200.0), "width": (80.0, 102.0), "blue": (23.45, 24.45)}
# From there on the circles alone no longer tell a lens that is off from paint that is off.
CLOSE_FT, TALL = 0.15, 0.6
# A picture made of several lenses moves the goal lines most, they lie farthest out. More than
# this lets paint a foot off its book through.
BOOK_FT = {"goal": 0.8, "end_dot": 0.6, "neutral_dot": 0.6, "across": 0.6}
# What the marks cannot tell of their own error, more where the sheet's sizes are its own.
_LEAST_FT, _OPEN_FT = {"middle": 0.03, "ends": 0.03}, {"middle": 0.18, "ends": 0.28}
CLEAR = 1.3  # The next best must be this much worse.


def _apart(p: Floats, count: int) -> list[int]:
    """The first few that are not the same camera."""
    spots = _points(Sheet(), 11.0)
    u, v = _project(p, spots, (1000, 500))
    kept: list[int] = []
    for i in range(len(p)):
        if len(kept) == count:
            break
        if all(np.median(np.hypot(u[i] - u[k], v[i] - v[k])) > 1000 * _DISTINCT for k in kept):
            kept.append(i)
    return kept


def proposals(
    picture: Image, sheet_id: str = "new", seed: int = 0, faint: bool = False,
    check: Callable[[], None] = _go_on,
) -> list[Found]:  # fmt: skip
    """Every different way to lay a sheet on this picture that was worth measuring.

    check may raise: it is asked many times, at most a second or two apart."""
    if picture.ndim != 3 or min(picture.shape[:2]) < 320:
        raise ValueError("Needs a color picture")
    paints = red, blue, _ = paint(picture, faint)
    p, room = cameras(picture, paints, seed, faint, check)
    check()
    size = _MIDDLE, round(picture.shape[0] * _MIDDLE / picture.shape[1])
    room = cv.resize(room, size, interpolation=cv.INTER_NEAREST)
    less = [
        cv.resize(cv.GaussianBlur(a, (0, 0), 1), size, interpolation=cv.INTER_AREA) * room
        for a in paints
    ]
    away = _away(less, 36)
    out = []
    best = p[_apart(p, 5)]
    # The books differ by a few feet, so one can come home where the other stops short, a
    # circle on a goal line. Where one ends the other begins once more.
    books = [(book, _points(book, 1.5)) for book in (Sheet(), METRIC)]
    ends = [_pull(best, points, away, size, (16.0, 7.0, 3.0), check) for _, points in books]
    for (book, points), own, others in zip(books, ends, ends[::-1], strict=True):
        some = points.color < _ICE
        paint_only = _Points(points.x[some], points.y[some], points.color[some], points.group[some])
        q = np.concatenate([own, _pull(others, points, away, size, (16.0, 7.0, 3.0), check)])
        layers = np.exp(-((away / 1.5) ** 2) / 2)
        good = _score(q, paint_only, layers, size)
        order = np.argsort(-good, kind="stable")
        q, good = q[order], good[order]
        for i in _apart(q, len(q)):
            check()
            out.append(_propose(q[i], float(good[i]), book, picture, red, blue, sheet_id, faint))
    return out


def _worth(one: Found) -> float:
    """Its errors on marks held out, each against its limit, and the circles' with them."""
    assert one.rink is not None
    own = one.own or one.rink.errors
    errors = [(own[part] or 0) / most for part, most in MOST.items()]
    return float(np.mean([*errors, one.circle_ft / CIRCLE_FT]))


def differ(one: Rink | None, other: Rink | None) -> bool:
    """Whether two maps put the same pixels in different places: more than half a foot."""
    assert one is not None and other is not None
    x, y = (a.ravel() for a in np.meshgrid(np.arange(-85.0, 86, 17), np.arange(-20.0, 41, 12)))
    a, b = other.camera.feet(*one.camera.picture(x, y))
    return not float(np.hypot(a - x, b - y).max()) < 0.5


def alike(one: Rink, other: Rink) -> bool:
    """Whether two maps are of one camera: each is a little off, and so they are from each other."""
    x, y = (a.ravel() for a in np.meshgrid(np.arange(-85.0, 86, 17), np.arange(-20.0, 41, 12)))
    a, b = other.camera.feet(*one.camera.picture(x, y))
    off = np.nan_to_num(np.hypot(a - x, b - y), nan=np.inf)
    return bool(np.median(off) <= 0.4 and off.max() <= 1.2)


def choose(found: Sequence[Found]) -> tuple[Rink | None, str | None]:
    """The one map that holds, or none and why."""
    held = []
    for one in found:
        if one.rink is None or not one.rink.go:
            continue
        errors = one.own or one.rink.errors
        if any((errors[part] or np.inf) > most for part, most in MOST.items()):
            continue
        sheet = one.rink.sheet
        sizes = METRIC_SIZES if sheet.metric else SIZES
        if any(not low <= getattr(sheet, k) <= high for k, (low, high) in sizes.items()):
            continue
        # The goal lines and end dots hang together with the lens, the others are sure.
        ask = _PLACES if one.circle_ft > CLOSE_FT else ("neutral_dot", "across")
        if one.book is None or any(one.book[k] > BOOK_FT[k] for k in ask) or one.tall < TALL:
            continue
        if any((one.rink.errors[part] or np.inf) > most for part, most in LIMITS.items()):
            continue
        if one.circles >= CIRCLES and one.circle_ft <= CIRCLE_FT:
            held.append(one)
    if not held:
        best = max(found, key=lambda one: one.score, default=None)
        return None, (best.why if best and best.why else "not sure of the paint")
    held.sort(key=_worth)
    enough = CLEAR * max(_worth(held[0]), 0.1)
    if any(_worth(one) < enough and differ(held[0].rink, one.rink) for one in held[1:]):
        return None, "two maps fit"
    return held[0].rink, None


def discover(
    picture: Image, sheet_id: str, check: Callable[[], None] = _go_on
) -> tuple[Rink | None, str | None]:
    """The map of a sheet met for the first time, or none and why."""
    found = proposals(picture, sheet_id, check=check)
    rink, why = choose(found)
    if rink is None:
        # Fresh paint is not there. Snow may lie on it, and all are weighed together.
        rink, why = choose([*found, *proposals(picture, sheet_id, faint=True, check=check)])
    return rink, why
