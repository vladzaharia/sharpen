"""One sheet of ice in feet, from painted marks clicked on a clear picture.

A record belongs to the surface and its camera, not to a team. It holds paint
and camera only: no rink's name, no team, no picture. Feet are along
the rink (x, left to right in the picture) and across it (y, away from the
camera), from the center dot. A record that is not a go gives no positions.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable, Sequence
from dataclasses import asdict, dataclass, field, replace
from math import ceil, cos, isfinite, pi, sin

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .media import Image

Floats = NDArray[np.float64]

# Held-out paint, in feet: half of the marks must be this near, and none three times as far.
LIMITS = {"middle": 0.5, "ends": 1.0}
WORST = 3
_CLICK_PX = 6.0  # More than this is a bad click, not an unsteady hand.
# Where two centers line up, against the dot.
MIDDLE_FT = 30.0
MIN_MARKS, MAX_MARKS = 16, 40
_FOLDS = 4
_CORNER_FT, _MARGIN_FT = 28.0, 3.2
_POST_FT, _BAR_FT = 3.1, 4.1  # The middle of a net's pipes: across from its own, and up.
_FOOT = 0.979  # The skates' share of a skater's box, from the top.
_RECORD_BYTES = 64 * 1024


@dataclass(frozen=True, slots=True)
class Sheet:
    """Painted sizes in feet. blue is the center of the blue line, a foot wide."""

    length: float = 200.0
    width: float = 85.0
    blue: float = 25.5
    metric: bool = False  # Painted by the international book, in whole and half meters.

    @property
    def goal(self) -> float:
        return self.length / 2 - (13.12 if self.metric else 11)

    @property
    def end_dot(self) -> float:
        return self.goal - (19.69 if self.metric else 20)

    @property
    def neutral_dot(self) -> float:
        return self.blue - (5.41 if self.metric else 5.5)

    @property
    def across(self) -> float:
        """From the long middle of the sheet to the dots."""
        return 22.97 if self.metric else 22.0

    @property
    def radius(self) -> float:
        return 14.76 if self.metric else 15.0


METRIC = Sheet(196.85, 98.43, 23.95, True)


_RANGE = {"length": (170.0, 215.0), "width": (75.0, 105.0), "blue": (18.0, 34.0)}


def _spots() -> dict[str, Callable[[Sheet], tuple[float, float | None]]]:
    """Every mark that can be clicked. No y: any point along that line."""
    spots: dict[str, Callable[[Sheet], tuple[float, float | None]]] = {
        "center-dot": lambda _: (0.0, 0.0),
        "center-line-far-end": lambda s: (0.0, s.width / 2),
        "center-line-far": lambda _: (0.0, None),
        "center-line-near": lambda _: (0.0, None),
    }
    for name, a in (("left", -1), ("right", 1)):
        spots[f"{name}-blue-line-far-end"] = lambda s, a=a: (a * s.blue, s.width / 2)  # type: ignore[misc]
        for part in ("far", "near"):
            b = 1 if part == "far" else -1
            spots[f"{name}-blue-line-{part}"] = lambda s, a=a: (a * s.blue, None)  # type: ignore[misc]
            spots[f"{name}-goal-line-{part}"] = lambda s, a=a: (a * s.goal, None)  # type: ignore[misc]
            spots[f"{name}-neutral-dot-{part}"] = lambda s, a=a, b=b: (a * s.neutral_dot, b * s.across)  # type: ignore[misc]
            spots[f"{name}-end-dot-{part}"] = lambda s, a=a, b=b: (a * s.end_dot, b * s.across)  # type: ignore[misc]
            # The foot of a net's front post.
            spots[f"{name}-post-{part}"] = lambda s, a=a, b=b: (a * s.goal, b * _POST_FT)  # type: ignore[misc]
    return spots


SPOTS = _spots()


@dataclass(frozen=True, slots=True)
class Mark:
    name: str
    u: float
    v: float
    snapped: bool = False
    error_ft: float | None = None  # From a fit that never saw this mark.


def _turned(yaw: float, pitch: float, roll: float) -> Floats:
    a, b, c, d, e, f = cos(yaw), sin(yaw), cos(pitch), sin(pitch), cos(roll), sin(roll)
    return (
        np.array([[a, 0, b], [0, 1, 0], [-b, 0, a]])
        @ np.array([[1, 0, 0], [0, c, -d], [0, d, c]])
        @ np.array([[e, -f, 0], [f, e, 0], [0, 0, 1]])
    )


_BENT = 0.8  # Radians from column and row: what a half of the picture holds, and a little.


@dataclass(frozen=True, slots=True)
class Half:
    """One of two lenses in one housing, turned from the housing's own look.

    A pixel covers equal angles, but for a bend that grows with the third power of the
    angle from the lens's middle.
    """

    yaw: float
    pitch: float
    roll: float
    pixel: float  # Radians, across.
    row: float
    column: float
    upright: float  # What a pixel covers up and down, against across.
    bend: tuple[float, float, float, float]  # Across by across and up, up by across and up.
    middle: tuple[float, float]  # Radians from column and row.

    def _bent(self, a: Floats, b: Floats) -> tuple[Floats, Floats]:
        # Past the picture's edge the bend is not known, and stays what it was there.
        x = np.clip(a, -_BENT, _BENT) - self.middle[0]
        y = np.clip(b, -_BENT, _BENT) - self.middle[1]
        p, q, r, s = self.bend
        return a + x * (p * x**2 + q * y**2), b * self.upright + y * (r * x**2 + s * y**2)

    def look(self, u: Floats, v: Floats) -> Floats:
        """The way out of the housing through a pixel."""
        a, b = (u - self.column) * self.pixel, (v - self.row) * self.pixel
        a, b = self._bent(a, b)
        look = np.stack([np.sin(a) * np.cos(b), np.sin(b), np.cos(a) * np.cos(b)])
        return np.asarray(np.tensordot(_turned(self.yaw, self.pitch, self.roll), look, 1))

    def pixels(self, look: Floats) -> tuple[Floats, Floats]:
        a, b, c = np.tensordot(_turned(self.yaw, self.pitch, self.roll).T, look, 1)
        far, down = np.arctan2(a, c), np.arctan2(b, np.hypot(a, c))
        a, b = far, down / self.upright
        for _ in range(40):
            across, up = self._bent(a, b)
            (aa, ba), (ab, bb) = (
                (np.subtract(self._bent(a + d, b + e), (across, up)) / 1e-6)
                for d, e in ((1e-6, 0), (0, 1e-6))
            )
            off, over, size = across - far, up - down, aa * bb - ab * ba
            step = (bb * off - ab * over) / size, (aa * over - ba * off) / size
            a, b = (k - np.clip(s, -0.2, 0.2) for k, s in zip((a, b), step, strict=True))
            if np.nanmax(np.abs(step), initial=0) <= 1e-9:
                break
        return a / self.pixel + self.column, b / self.pixel + self.row


@dataclass(frozen=True, slots=True)
class Camera:
    """Where the camera hangs, how it is turned, and what one pixel covers."""

    x: float
    y: float
    height: float
    yaw: float
    pitch: float
    roll: float
    pixel: float  # Radians.
    row: float  # The picture row at the lens's own level.
    column: float
    # How much taller the picture is than the one the camera was measured on.
    tall: float = 1.0
    # Two lenses side by side, joined at a column. Then pixel, row and column are not used.
    halves: tuple[Half, Half] | None = None
    seam: float = 0.0

    def _turn(self) -> Floats:
        return _turned(self.yaw, self.pitch, self.roll)

    def picture(self, x: Floats, y: Floats, z: Floats | float = 0.0) -> tuple[Floats, Floats]:
        """Where a point in space, z above the ice, lies in the picture."""
        under = np.broadcast_to(self.height - z, np.shape(x))
        place = np.stack([x - self.x, under, y - self.y])
        if self.halves:
            look = np.tensordot(self._turn().T, place, 1)
            (u, v), (right, beside) = (half.pixels(look) for half in self.halves)
            left = u < self.seam
            u, v = np.where(left, u, np.maximum(right, self.seam)), np.where(left, v, beside)
            return u, v * self.tall
        a, b, c = np.tensordot(self._turn().T, place, 1)
        u = np.arctan2(a, c) / self.pixel + self.column
        return u, (np.arctan2(b, np.hypot(a, c)) / self.pixel + self.row) * self.tall

    def covers(self, x: Floats, y: Floats, z: float = 0.0) -> Floats | float:
        """The angle one pixel covers at a place; two lenses have no one size."""
        if not self.halves:
            return self.pixel
        place = np.stack([x - self.x, np.broadcast_to(self.height - z, np.shape(x)), y - self.y])
        look = np.tensordot(self._turn().T, place, 1)
        look = look / np.sqrt((look**2).sum(0))
        side = np.stack([look[2], np.zeros(np.shape(x)), -look[0]])
        side /= np.sqrt((side**2).sum(0))
        sizes = []
        for half in self.halves:
            u, v = half.pixels(look)
            ways = (half.pixels(look + 1e-4 * w) for w in (side, np.cross(look, side, axis=0)))
            sizes.append((u, [np.hypot(a - u, b - v) * 1e4 for a, b in ways]))
        (u, left), (_, right) = sizes
        one, other = (np.where(u < self.seam, a, b) for a, b in zip(left, right, strict=True))
        return np.asarray(1 / np.sqrt(one * other))

    def feet(self, u: Floats, v: Floats) -> tuple[Floats, Floats]:
        """Not a number where the pixel looks level or up."""
        if self.halves:
            left, right = (half.look(u, v / self.tall) for half in self.halves)
            return self._down(np.where(u < self.seam, left, right))
        a, b = (u - self.column) * self.pixel, (v / self.tall - self.row) * self.pixel
        look = np.stack([np.sin(a) * np.cos(b), np.sin(b), np.cos(a) * np.cos(b)])
        return self._down(look)

    def _down(self, look: Floats) -> tuple[Floats, Floats]:
        """Where a look meets the ice."""
        ray = np.tensordot(self._turn(), look, 1)
        with np.errstate(divide="ignore", invalid="ignore"):
            t = np.where(ray[1] > 1e-3, self.height / ray[1], np.nan)
        return self.x + t * ray[0], self.y + t * ray[2]


@dataclass(frozen=True, slots=True)
class Rink:
    """The record of one sheet, as stored."""

    sheet_id: str
    version: int
    picture: tuple[int, int]
    camera: Camera
    sheet: Sheet
    marks: tuple[Mark, ...]
    errors: dict[str, float | None]
    refused: str | None = None  # Why it gives no positions.
    bench: str | None = None  # The boards the benches are behind: near or far.
    freed: tuple[str, ...] = field(default=())  # Sizes measured instead of assumed.

    @property
    def go(self) -> bool:
        return self.refused is None

    def onto(self, high: int) -> Rink:
        """The map of the same picture, stretched or squeezed to this height."""
        by = high / self.picture[1]
        if by == 1:
            return self
        camera = replace(self.camera, tall=self.camera.tall * by)
        marks = tuple(replace(m, v=m.v * by) for m in self.marks)
        return replace(self, picture=(self.picture[0], high), camera=camera, marks=marks)

    def place(self, u: Floats, v: Floats) -> tuple[Floats, Floats]:
        """Feet for pixels. Not a number off the ice, or without a go."""
        u, v = np.asarray(u, float), np.asarray(v, float)
        if not self.go:
            return np.full(u.shape, np.nan), np.full(u.shape, np.nan)
        x, y = self.camera.feet(u, v)
        dx = np.maximum(0, np.abs(x) - (self.sheet.length / 2 - _CORNER_FT))
        dy = np.maximum(0, np.abs(y) - (self.sheet.width / 2 - _CORNER_FT))
        inside = np.hypot(dx, dy) <= _CORNER_FT + _MARGIN_FT
        inside &= (u >= 0) & (u < self.picture[0]) & (v >= 0) & (v < self.picture[1])
        return np.where(inside, x, np.nan), np.where(inside, y, np.nan)

    def place_boxes(self, boxes: NDArray[np.int64]) -> tuple[Floats, Floats]:
        x, y, w, h = np.asarray(boxes, float).reshape(-1, 4).T
        return self.place(x + 0.5 * w, y + _FOOT * h)

    def write(self) -> str:
        raw = asdict(self)
        if self.camera.tall == 1:  # Said only where it is so, as above.
            del raw["camera"]["tall"]
        if not self.sheet.metric:  # Said only where it is so.
            del raw["sheet"]["metric"]
        if self.camera.halves is None:
            del raw["camera"]["halves"], raw["camera"]["seam"]
        return json.dumps({"kind": "rink-map", **raw}, separators=(",", ":"))


def _number(value: object, low: float, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise ValueError("Not a rink record")
    if not low <= value <= high:  # Refuses what is not finite too.
        raise ValueError("Not a rink record")
    return float(value)


def _half(raw: dict[str, object], wide: int, high: float) -> Half:
    turn = (-pi, pi)
    ranges = {
        "yaw": turn,
        "pitch": turn,
        "roll": turn,
        "pixel": (1e-5, 0.02),
        "row": (-high, 2 * high),
        "column": (0, wide),
        "upright": (0.25, 4),
    }
    a, b, c, d = raw.pop("bend")  # type: ignore[misc]
    x, y = raw.pop("middle")  # type: ignore[misc]
    if set(raw) != set(ranges):
        raise ValueError
    return Half(
        **{k: _number(raw[k], *ranges[k]) for k in ranges},
        bend=(_number(a, -1, 1), _number(b, -1, 1), _number(c, -1, 1), _number(d, -1, 1)),
        middle=(_number(x, -1.5, 1.5), _number(y, -1.5, 1.5)),
    )


def read(text: str | bytes) -> Rink:
    """A stored record is checked like any other input."""
    if len(text) > _RECORD_BYTES:
        raise ValueError("Not a rink record")
    try:
        raw = json.loads(text)
        if raw.pop("kind") != "rink-map" or set(raw) != set(Rink.__slots__):
            raise ValueError
        wide, high = raw["picture"]
        if type(wide) is not int or type(high) is not int or type(raw["version"]) is not int:
            raise ValueError
        _number(wide, 640, 8192), _number(high, 320, 8192), _number(raw["version"], 1, 1e6)
        turn = (-pi, pi)
        tall = _number(raw["camera"].setdefault("tall", 1.0), 0.25, 4)
        ranges = {
            "x": (-200, 200),
            "y": (-200, 200),
            "height": (3, 100),
            "yaw": turn,
            "pitch": turn,
            "roll": turn,
            "pixel": (1e-5, 0.02),
            "row": (-high / tall, 2 * high / tall),
            "column": (0, wide),
            "tall": (0.25, 4),
        }
        metric = raw["sheet"].pop("metric", False)
        halves, seam = raw["camera"].pop("halves", None), raw["camera"].pop("seam", None)
        if (halves is None) != (seam is None):
            raise ValueError
        if halves is not None:
            left, right = (_half(one, wide, high / tall) for one in halves)
            halves, seam = (left, right), _number(seam, 1, wide - 1)
        if (
            type(metric) is not bool
            or set(raw["camera"]) != set(ranges)
            or set(raw["sheet"]) != set(_RANGE)
        ):
            raise ValueError
        marks = []
        for one in raw["marks"]:
            if (
                set(one) != set(Mark.__slots__)
                or one["name"] not in SPOTS
                or type(one["snapped"]) is not bool
            ):
                raise ValueError
            error = one["error_ft"]
            marks.append(
                Mark(
                    one["name"],
                    _number(one["u"], -1, wide),
                    _number(one["v"], -1, high),
                    one["snapped"],
                    None if error is None else _number(error, 0, 1e4),
                )
            )
        texts = raw["sheet_id"], raw["refused"], raw["bench"]
        if (
            not isinstance(texts[0], str)
            or not 0 < len(texts[0]) <= 128
            or not (texts[1] is None or isinstance(texts[1], str))
            or texts[2] not in (None, "near", "far")
            or len(marks) > MAX_MARKS
            or set(raw["errors"]) != set(LIMITS)
            or not set(raw["freed"]) <= set(_RANGE)
        ):
            raise ValueError
        return Rink(
            texts[0],
            raw["version"],
            (wide, high),
            Camera(
                **{k: _number(raw["camera"][k], *ranges[k]) for k in ranges},
                halves=halves,
                seam=seam or 0.0,
            ),
            Sheet(**{k: _number(raw["sheet"][k], *_RANGE[k]) for k in _RANGE}, metric=metric),
            tuple(marks),
            {k: None if e is None else _number(e, 0, 1e4) for k, e in raw["errors"].items()},
            texts[1],
            texts[2],
            tuple(raw["freed"]),
        )
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
        raise ValueError("Not a rink record") from None


# ---- A clear picture -----------------------------------------------------------


def moments(length_ms: int, count: int = 30) -> list[int]:
    """Evenly spread through the film, so nobody stands still in half of them."""
    return [round(length_ms * (i + 0.5) / count) for i in range(count)]


def clear_picture(frames: Sequence[Image]) -> Image:
    """The middle value of each pixel. People move on, an empty rink stays."""
    if len(frames) < 9 or any(f.shape != frames[0].shape for f in frames):
        raise ValueError("Needs nine or more frames of one size")
    out = np.empty_like(frames[0])
    # In bands: the frames are held once, and never as one more whole copy.
    for top in range(0, len(out), 64):
        band = np.stack([f[top : top + 64] for f in frames])
        band.partition(len(frames) // 2, axis=0)
        out[top : top + 64] = band[len(frames) // 2]
    return out


# ---- The fit -------------------------------------------------------------------


def _targets(marks: Sequence[Mark], sheet: Sheet) -> tuple[Floats, Floats]:
    at = [SPOTS[m.name](sheet) for m in marks]
    return (
        np.array([x for x, _ in at], float),
        np.array([np.nan if y is None else y for _, y in at], float),
    )


def _clicks(marks: Sequence[Mark]) -> tuple[Floats, Floats]:
    return np.array([m.u for m in marks], float), np.array([m.v for m in marks], float)


def _misses(camera: Camera, sheet: Sheet, marks: Sequence[Mark]) -> Floats:
    """Pixels from each click to its paint. Along a line there is nothing to miss."""
    x, y = _targets(marks, sheet)
    u, v = _clicks(marks)
    if np.isnan(y).any():
        y = np.where(np.isnan(y), camera.feet(u, v)[1], y)
    a, b = camera.picture(x, y)
    return np.nan_to_num(np.stack([a - u, b - v]), nan=1e3)


def _solve(
    miss: Callable[[Floats], Floats], start: Floats, scale: Floats
) -> tuple[Floats, float]:
    """Least squares, damped. Large misses count by their size, not its square."""

    def weigh(p: Floats) -> tuple[Floats, float]:
        e = miss(p)
        size = np.hypot(*e)
        w = np.minimum(1, 6 / np.maximum(size, 1e-9))
        cost = np.where(size <= 6, size**2, 12 * size - 36).sum()
        return (e * np.sqrt(w)).ravel(), float(cost)

    p, damp = start.copy(), 1e-2
    e, cost = weigh(p)
    for _ in range(80):
        weight = np.minimum(1, 6 / np.maximum(np.hypot(*miss(p)), 1e-9)) ** 0.5
        step = scale * 1e-5
        slope = np.stack(
            [
                ((miss(p + step * unit) - miss(p - step * unit)) * weight).ravel() / 2e-5
                for unit in np.eye(len(p))
            ],
            axis=1,
        )
        normal, pull = slope.T @ slope, slope.T @ e
        for _ in range(12):
            move = np.linalg.lstsq(
                normal + damp * np.diag(np.diag(normal) + 1e-9), -pull, rcond=None
            )[0]
            trial = p + scale * move
            e2, cost2 = weigh(trial)
            if np.isfinite(cost2) and cost2 < cost:
                break
            damp *= 4
        else:
            break
        done = cost - cost2 < 1e-9 * (1 + cost)
        p, e, cost, damp = trial, e2, cost2, max(damp / 5, 1e-9)
        if done:
            break
    return p, cost


_POSE = np.array([1, 1, 1, 0.01, 0.01, 0.01])


def _fit(
    marks: Sequence[Mark],
    picture: tuple[int, int],
    freed: tuple[str, ...] = (),
    near: tuple[Camera, Sheet] | None = None,
) -> tuple[Camera, Sheet]:
    wide, high = picture
    column = (wide - 1) / 2
    snapped = any(m.snapped for m in marks)
    usual = near[1] if near else Sheet()

    def unpack(p: Floats) -> tuple[Camera, Sheet]:
        x, y, height, yaw, pitch, roll, turn, row = map(float, p[:8])
        camera = Camera(x, y, height, yaw, pitch, roll, turn * pi / wide, row * high, column)
        return camera, replace(usual, **dict(zip(freed, map(float, p[8:]), strict=True)))

    def miss(p: Floats, some: Sequence[Mark] = marks) -> Floats:
        if not (3 < p[2] < 100 and 0.2 < p[6] < 2):
            return np.full((2, len(some)), 1e3)
        # Paint is found to a fraction of a pixel, a hand is a few off.
        sure = [1.0 if m.snapped or not snapped else 0.2 for m in some]
        return _misses(*unpack(p), some) * sure

    scale = np.r_[_POSE, 0.01, 0.01, np.ones(len(freed))]
    if near is None:
        points = [m for m in marks if SPOTS[m.name](Sheet())[1] is not None]
        sizes = [getattr(Sheet(), k) for k in freed]
        # The angle one pixel covers differs between cameras of one maker.
        best = min(
            (
                _solve(
                    lambda p: miss(np.r_[p, sizes], points),
                    np.array([0, -48, 15 + 10 * tilt, 0, -tilt, 0, turn, 0.5]),
                    scale[:8],
                )
                for turn in (1.0, 0.75, 0.55)
                for tilt in (0.1, 0.4)
            ),
            key=lambda found: found[1],
        )[0]
        start = np.r_[best, sizes]
    else:
        c, s = near
        start = np.r_[
            [c.x, c.y, c.height, c.yaw, c.pitch, c.roll, c.pixel * wide / pi, c.row / high],
            [getattr(s, k) for k in freed],
        ]
    return unpack(_solve(miss, start, scale)[0])


def _off_sheet(camera: Camera, sheet: Sheet, marks: Sequence[Mark]) -> Floats:
    """Feet along and across from each mark's paint. A line has nothing across."""
    x, y = _targets(marks, sheet)
    a, b = camera.feet(*_clicks(marks))
    return np.stack([a - x, b - y])


def _errors(camera: Camera, sheet: Sheet, marks: Sequence[Mark]) -> tuple[Floats, Floats]:
    """From each click to its paint: feet on the ice, and pixels."""
    x, y = _targets(marks, sheet)
    a, b = camera.feet(*_clicks(marks))
    feet = np.nan_to_num(np.hypot(a - x, np.where(np.isnan(y), 0, b - y)), nan=1e3)
    return feet, np.hypot(*_misses(camera, sheet, marks))


def _where(marks: Sequence[Mark]) -> NDArray[np.str_]:
    x = np.abs(_targets(marks, Sheet())[0])
    return np.where(x < MIDDLE_FT, "middle", "ends")


def _judge(
    marks: Sequence[Mark], errors: Floats, pixels: Floats
) -> tuple[dict[str, float | None], str | None]:
    where = _where(marks)
    middles: dict[str, float | None] = {}
    refused = None
    for part, limit in LIMITS.items():
        e = errors[where == part]
        middles[part] = round(float(np.median(e)), 3) if len(e) else None
        if not len(e) or np.median(e) > limit:
            refused = refused or f"{part} off"
        # A pixel at the far boards is half a foot, so a bad click is bad in both.
        bad = (where == part) & (errors > WORST * limit) & (pixels > _CLICK_PX)
        if bad.any():
            i = int(np.where(bad, errors, 0).argmax())
            refused = refused or f"click again: {marks[i].name}"
    return middles, refused


# ---- Snap to the paint ---------------------------------------------------------

_REACH_FT, _STEP_FT = 1.5, 0.1
_PIPE = 15.0  # How much darker than beside it a net's pipe is at least.


def _snappable(mark: Mark) -> bool:
    """One is often inside a painted logo, the other is against the boards."""
    return mark.name != "center-dot" and not mark.name.endswith("end")


def _peak(a: float, b: float, c: float) -> float:
    bend = a - 2 * b + c
    return 0.5 * (a - c) / bend if bend < 0 else 0.0


def _noise(gray: Image, u: Floats, v: Floats) -> float:
    """How far the ice there typically is from its own middle, in parts of a level of gray.

    In whole levels it would jump by one, and what is asked of a mark by two, where a film is
    decoded by another program.
    """
    left, top = max(0, int(u.min())), max(0, int(v.min()))
    near = gray[top : int(v.max()) + 2, left : int(u.max()) + 2].astype(np.float32)
    ice = cv.remap(
        near, (u - left).astype(np.float32), (v - top).astype(np.float32), cv.INTER_LINEAR,
        borderMode=cv.BORDER_CONSTANT,
    )  # fmt: skip
    return float(np.median(np.abs(ice - np.median(ice))))


def _snap(gray: Image, camera: Camera, mark: Mark, least: float = 6) -> Mark:
    """Move a click to the middle of its dot or line, if one stands out within reach."""
    if not _snappable(mark):
        return mark
    if "-post-" in mark.name:
        return _post(gray, camera, mark)
    x, y = (float(a[0]) for a in camera.feet(np.array([mark.u]), np.array([mark.v])))
    if not isfinite(x) or not isfinite(y):
        return mark
    dot = mark.name.endswith(("dot-far", "dot-near"))
    half = 1.0 if dot else 1 / 12 if "goal" in mark.name else 0.5
    n = round((_REACH_FT + half + 1) / _STEP_FT)
    along = np.arange(-n, n + 1) * _STEP_FT
    across = along if dot else np.arange(-10, 11) * 0.2
    gx, gy = np.meshgrid(x + along, y + across)
    u, v = camera.picture(gx, gy)
    patch = cv.remap(
        gray, u.astype(np.float32), v.astype(np.float32), cv.INTER_LINEAR,
        borderMode=cv.BORDER_CONSTANT,
    ).astype(float)  # fmt: skip
    level = np.median(patch)
    paint = np.abs(patch - level).clip(0, 60)
    if dot:
        near = np.hypot(*np.meshgrid(along, along))
        shape = np.where(near <= half, 1.0, np.where(near <= half + 0.8, -1.0, 0.0))
    else:
        # A stripe is averaged along its length first.
        paint = paint.mean(0, keepdims=True)
        blur = max(half, 0.25)
        shape = np.where(
            np.abs(along) <= blur, 1.0, np.where(np.abs(along) <= 2 * blur, -1.0, 0.0)
        )
        shape = shape[None]
    for sign in (1, -1):
        shape[shape == sign] /= (shape == sign).sum()
    m = round(_REACH_FT / _STEP_FT)
    core = shape[m:-m, m:-m] if dot else shape[:, m:-m]
    score = cv.matchTemplate(
        paint.astype(np.float32), core.astype(np.float32), cv.TM_CCORR
    ).astype(float)
    j, i = (int(k) for k in np.unravel_index(score.argmax(), score.shape))
    if score[j, i] < least or i in (0, 2 * m) or (dot and j in (0, 2 * m)):
        return mark
    if score[j, i] < 2 * _noise(gray, u, v):
        return mark

    dx = (i - m + _peak(*score[j, i - 1 : i + 2])) * _STEP_FT
    dy = (j - m + _peak(*score[j - 1 : j + 2, i])) * _STEP_FT if dot else 0.0
    a, b = camera.picture(np.array([x + dx]), np.array([y + dy]))
    return replace(mark, u=float(a[0]), v=float(b[0]), snapped=True)


def _post(gray: Image, camera: Camera, mark: Mark) -> Mark:
    """Move a click to the foot of its net's post, if that post and half the bar stand there."""
    x, y = camera.feet(np.array([mark.u]), np.array([mark.v]))
    if not (isfinite(x[0]) and isfinite(y[0])):
        return mark
    to_middle = -1.0 if mark.name.endswith("far") else 1.0
    along = np.linspace(0, 1, 40)
    post = camera.picture(np.full(40, x), np.full(40, y), 0.6 + 3 * along)
    bar = camera.picture(np.full(40, x), y + to_middle * 2.6 * (0.1 + 0.9 * along), _BAR_FT)
    m = ceil(np.hypot(*np.subtract(camera.picture(x + _REACH_FT, y), camera.picture(x, y)))[0])
    # A pipe is darker than the picture on both its sides.
    thick = 2 * round(gray.shape[1] * 0.0016) + 1
    pipes = []
    for (u, v), kernel in ((post, np.ones((1, thick))), (bar, np.ones((thick, 1)))):
        left, top = int(min(u)) - m - thick, int(min(v)) - m - thick
        right, low = int(max(u)) + m + thick + 2, int(max(v)) + m + thick + 2
        if left < 0 or top < 0 or right > gray.shape[1] or low > gray.shape[0]:
            return mark
        patch = gray[top:low, left:right]
        dark = cv.morphologyEx(patch, cv.MORPH_BLACKHAT, kernel.astype(np.uint8)).clip(0, 60)
        shift = np.arange(-m, m + 1)
        at_u = (u - left)[None, None, :] + shift[None, :, None]
        at_v = (v - top)[None, None, :] + shift[:, None, None]
        at_u, at_v = (a.reshape(-1, 40).astype(np.float32) for a in np.broadcast_arrays(at_u, at_v))
        pipes.append(cv.remap(dark, at_u, at_v, cv.INTER_LINEAR).mean(1).reshape(2 * m + 1, -1))
    score = np.minimum(*pipes)
    j, i = (int(k) for k in np.unravel_index(score.argmax(), score.shape))
    if score[j, i] < _PIPE or i in (0, 2 * m) or j in (0, 2 * m):
        return mark
    du = i - m + _peak(*pipes[0][j, i - 1 : i + 2])
    dv = j - m + _peak(*pipes[1][j - 1 : j + 2, i])
    return replace(mark, u=mark.u + du, v=mark.v + dv, snapped=True)


def _look_again(gray: Image, camera: Camera, sheet: Sheet, mark: Mark) -> Mark:
    """A dot the click just missed is looked for where the first fit puts it."""
    if not mark.name.endswith(("dot-far", "dot-near")):
        return mark
    x, y = _targets([mark], sheet)
    u, v = camera.picture(x, y)
    found = _snap(gray, camera, replace(mark, u=float(u[0]), v=float(v[0])))
    near = np.hypot(found.u - mark.u, found.v - mark.v) <= 2 * _CLICK_PX
    return found if found.snapped and near else mark


# ---- The record ----------------------------------------------------------------


def survey(
    sheet_id: str,
    marks: Iterable[Mark],
    picture: tuple[int, int],
    image: Image | None = None,
    *,
    version: int = 1,
    bench: str | None = None,
    near: tuple[Camera, Sheet] | None = None,
) -> Rink:
    """Fit a sheet. Every mark is judged by a fit that never saw it.

    near is where a program that found the marks has the camera, and the sizes its
    book has for the sheet.
    """
    marks = list(marks)
    names = [m.name for m in marks]
    if len(set(names)) != len(names) or not set(names) <= set(SPOTS):
        raise ValueError("Unknown or repeated mark")
    if image is not None and image.shape[1::-1] != picture:
        raise ValueError("The picture has another size")
    x = _targets(marks, Sheet())[0]
    groups = (x < -MIDDLE_FT, np.abs(x) < MIDDLE_FT, x > MIDDLE_FT)
    points = sum(SPOTS[n](Sheet())[1] is not None for n in names)
    if not MIN_MARKS <= len(marks) <= MAX_MARKS or points < 8 or min(g.sum() for g in groups) < 3:
        raise ValueError("Needs 16 marks, with three or more at each end")

    freed: tuple[str, ...] = ()
    camera, sheet = _fit(marks, picture, (), near)
    # A sheet that is not 200 by 85 shows as a poor fit. Then its size is measured.
    for sizes in (("width",), ("width", "length", "blue")):
        # A person's hand is a few pixels off, so only a poor fit says another size.
        if near is None and _judge(marks, *_errors(camera, sheet, marks))[1] is None:
            break
        trial = _fit(marks, picture, sizes, near)
        if _errors(*trial, marks)[0].mean() < 0.7 * _errors(camera, sheet, marks)[0].mean():
            (camera, sheet), freed = trial, sizes
    if image is not None:
        gray = np.asarray(cv.cvtColor(image, cv.COLOR_BGR2GRAY), dtype=np.uint8)
        clicked = marks
        for again in (False, True):
            marks = [_snap(gray, camera, m) for m in clicked]
            if again:
                marks = [m if m.snapped else _look_again(gray, camera, sheet, m) for m in marks]
            camera, sheet = _fit(marks, picture, freed, (camera, sheet))

    order = np.argsort(_targets(marks, Sheet())[0], kind="stable")
    held, pixels = np.zeros(len(marks)), np.zeros(len(marks))
    for k in range(_FOLDS):
        out = set(order[k::_FOLDS].tolist())
        rest = [m for i, m in enumerate(marks) if i not in out]
        found = _fit(rest, picture, freed, (camera, sheet))
        for i in out:
            held[i], pixels[i] = (float(e[0]) for e in _errors(*found, [marks[i]]))
    errors, refused = _judge(marks, held, pixels)
    if any(not low <= getattr(sheet, k) <= high for k, (low, high) in _RANGE.items()):
        refused, sheet = "size off", Sheet(metric=sheet.metric)
    marks = [replace(m, error_ft=round(float(e), 3)) for m, e in zip(marks, held, strict=True)]
    return Rink(
        sheet_id, version, picture, camera, sheet, tuple(marks), errors, refused, bench, freed
    )


# ---- Is this the sheet, and has its camera moved? ------------------------------

# Shares of the picture's width: 15, 6, 3 and 0.5 pixels at 3840.
_LARGE, _NEAR, _TYPICAL, _SAME = 0.004, 0.0016, 0.0008, 0.00013
_AGREE, _AGREE_DOTS = 8, 4
# A camera that sank or was pushed: up to 3 degrees either way, looked for from starts
# around it. Starts that end apart name no camera.
_TURN, _ONE_TURN = np.radians(3), 0.004
_STARTS = [
    (yaw, pitch)
    for pitch in np.radians((0, -1.25, 1.25, -2.5, 2.5))
    for yaw in np.radians((0, -2, 2))
]
# So many clear marks say where faint paint has to be. It counts there and nowhere else.
_CLEAR, _FAINT = 6, 4


def seen(
    rink: Rink, gray: Image, thin: Callable[[Camera, Mark], Mark] | None = None
) -> tuple[Rink, float] | None:
    """The sheet as a clear picture shows it, and how many pixels its paint has moved.

    Each painted mark is looked for where the map has it, and a turn of the camera
    is fitted to those found. The sheet's errors grow by what that turn leaves over.
    None if too few agree (another sheet, a camera moved too far, no ice to see) or
    an error grows past its limit (a camera that hangs elsewhere).
    thin: finds a goal line too thin for gray. It counts only where the clear marks say it
    is, and at most one of those may be elsewhere.
    """
    got = _look(rink, gray, rink.camera, None if thin is None else 1, thin)
    return got if got and got[1] <= _LARGE * rink.picture[0] else None


def seen_turned(rink: Rink, gray: Image, check: Callable[[], None] = lambda: None) -> Rink | None:
    """The sheet through its own camera turned further than seen follows, or its paint
    too faint for seen. None if neither.

    A turn this far could be another sheet's paint, so at most one mark found may be
    elsewhere, and every start that ends at a camera has to end at the same one.
    check: raises when there is no more time.
    """
    was = rink.camera
    ends = []
    for yaw, pitch in _STARTS:
        check()
        if got := _look(rink, gray, replace(was, yaw=was.yaw + yaw, pitch=was.pitch + pitch), 1):
            ends.append(got[0])

    def apart(a: Camera, b: Camera) -> float:
        return max(abs(getattr(a, k) - getattr(b, k)) for k in ("yaw", "pitch", "roll"))

    if not ends or apart(ends[0].camera, was) > _TURN:
        return None
    if any(apart(ends[0].camera, r.camera) > _ONE_TURN for r in ends):
        return None
    return min(ends, key=lambda r: (r.errors["middle"] or 0) + (r.errors["ends"] or 0))


def _look(
    rink: Rink, gray: Image, camera: Camera, astray: int | None = None,
    thin: Callable[[Camera, Mark], Mark] | None = None,
) -> tuple[Rink, float] | None:  # fmt: skip
    """One look from a camera. astray: how many marks may be found where they are not."""
    if not rink.go or gray.shape[1::-1] != rink.picture:
        return None
    was, sheet, wide = rink.camera, rink.sheet, rink.picture[0]
    marks = [m for m in rink.marks if _snappable(m)]
    x, y = was.feet(*_clicks(marks))
    before = _misses(was, sheet, marks)

    def off(camera: Camera, found: Sequence[tuple[int, Mark]]) -> Floats:
        """Pixels each mark found is from where this camera would have it."""
        at = [i for i, _ in found]
        return _misses(camera, sheet, [m for _, m in found]) - before[:, at]

    def turned(p: Floats) -> Camera:
        return replace(was, yaw=float(p[0]), pitch=float(p[1]), roll=float(p[2]))

    def turn(found: Sequence[tuple[int, Mark]]) -> Camera:
        start = np.array([was.yaw, was.pitch, was.roll])
        return turned(_solve(lambda p: off(turned(p), found), start, np.full(3, 0.01))[0])

    def near(camera: Camera, found: list[tuple[int, Mark]]) -> list[tuple[int, Mark]]:
        miss = np.hypot(*off(camera, found))
        return [f for f, e in zip(found, miss, strict=True) if e <= _NEAR * wide]

    def third(found: Sequence[tuple[int, Mark]]) -> int:
        """The marks in the third of the sheet that has the fewest."""
        along = _targets([m for _, m in found], sheet)[0]
        parts = along < -MIDDLE_FT, np.abs(along) < MIDDLE_FT, along > MIDDLE_FT
        return min(int(p.sum()) for p in parts)

    found: list[tuple[int, Mark]] = []
    agreed: list[tuple[int, Mark]] = []
    # Again from the turned camera: far paint is only within reach after the first turn.
    # From a start elsewhere the first turns have only the few marks nearest the camera.
    rounds = (_AGREE,) * 3 if astray is None else (3, 4, 5, _CLEAR, _CLEAR, _CLEAR)
    for least in rounds:
        starts = [
            replace(m, u=float(u), v=float(v), snapped=False)
            for m, u, v in zip(marks, *camera.picture(x, y), strict=True)
        ]
        snapped = ((i, _snap(gray, camera, m)) for i, m in enumerate(starts))
        found = [(i, m) for i, m in snapped if m.snapped]
        if len(found) < least:
            return None
        camera = turn(found)
        agreed = near(camera, found)
        if len(agreed) >= least:
            camera = turn(agreed)
            agreed = near(camera, found)

    if astray is not None:
        if len(agreed) < _CLEAR or len(found) - len(agreed) > astray:
            return None
        clear = {i for i, _ in found}
        for i, (m, u, v) in enumerate(zip(marks, *camera.picture(x, y), strict=True)):
            if i in clear:
                continue
            m = _snap(gray, camera, replace(m, u=float(u), v=float(v), snapped=False), _FAINT)
            if thin is not None and "goal" in m.name and not m.snapped:
                m = thin(camera, m)
            if m.snapped and np.hypot(*off(camera, [(i, m)]))[0] <= _TYPICAL * wide:
                agreed.append((i, m))
        camera = turn(agreed)
        agreed = near(camera, agreed)
        # Faint paint may not speak for a third of the sheet where nothing clear agrees.
        if third([f for f in agreed if f[0] in clear]) < 1:
            return None
    if len(agreed) < max(_AGREE, len(marks) // 2):
        return None
    dots = sum("-dot-" in m.name or "-post-" in m.name for _, m in agreed)
    if third(agreed) < 2 or dots < _AGREE_DOTS:
        return None
    if np.median(np.hypot(*off(camera, agreed))) > _TYPICAL * wide:
        return None
    shift = float(np.median(np.hypot(*np.subtract(camera.picture(x, y), was.picture(x, y)))))
    moved = rink if shift <= _SAME * wide else replace(rink, camera=camera)
    # A turn cannot take up a camera that hangs a little elsewhere. What it leaves
    # over is added to the stated error. Across the sheet only the dots can show it.
    now = _off_sheet(camera, sheet, [m for _, m in agreed])
    own = _off_sheet(was, sheet, [marks[i] for i, _ in agreed])
    errors = dict(rink.errors)
    where = _where([m for _, m in agreed])
    for part, limit in LIMITS.items():
        here = where == part
        over = [
            np.nanmedian(a**2) - np.nanmedian(b**2)
            for a, b in zip(now[:, here], own[:, here], strict=True)
            if not np.isnan(a).all()
        ]
        raised = (errors[part] or 0) + float(np.sqrt(np.clip(over, 0, None).sum()))
        if raised > limit:
            return None
        errors[part] = round(raised, 3)
    return replace(moved, errors=errors), shift
