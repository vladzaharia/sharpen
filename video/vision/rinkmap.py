"""One sheet of ice in feet, from painted marks clicked on a clear picture.

A record belongs to the surface and its camera, not to a team. Feet are along
the rink (x, left to right in the picture) and across it (y, away from the
camera), from the center dot. A record that is not a go gives no positions.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable, Sequence
from dataclasses import asdict, dataclass, field, replace
from math import cos, isfinite, pi, sin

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
FACEOFF_LIMITS = {"middle": 1.5, "ends": 3.0}
MIDDLE_FT = 30.0
MIN_MARKS, MAX_MARKS = 16, 40
_FOLDS = 4
_CORNER_FT, _MARGIN_FT = 28.0, 3.2
_FOOT = 0.979  # The skates' share of a skater's box, from the top.
_RECORD_BYTES = 64 * 1024


@dataclass(frozen=True, slots=True)
class Sheet:
    """Painted sizes in feet. blue is the center of the blue line, a foot wide."""

    length: float = 200.0
    width: float = 85.0
    blue: float = 25.5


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
            b = 22.0 if part == "far" else -22.0
            spots[f"{name}-blue-line-{part}"] = lambda s, a=a: (a * s.blue, None)  # type: ignore[misc]
            spots[f"{name}-goal-line-{part}"] = lambda s, a=a: (a * (s.length / 2 - 11), None)  # type: ignore[misc]
            spots[f"{name}-neutral-dot-{part}"] = lambda s, a=a, b=b: (a * (s.blue - 5.5), b)  # type: ignore[misc]
            spots[f"{name}-end-dot-{part}"] = lambda s, a=a, b=b: (a * (s.length / 2 - 31), b)  # type: ignore[misc]
    return spots


SPOTS = _spots()


@dataclass(frozen=True, slots=True)
class Mark:
    name: str
    u: float
    v: float
    snapped: bool = False
    error_ft: float | None = None  # From a fit that never saw this mark.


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

    def _turn(self) -> Floats:
        a, b, c, d = cos(self.yaw), sin(self.yaw), cos(self.pitch), sin(self.pitch)
        e, f = cos(self.roll), sin(self.roll)
        return (
            np.array([[a, 0, b], [0, 1, 0], [-b, 0, a]])
            @ np.array([[1, 0, 0], [0, c, -d], [0, d, c]])
            @ np.array([[e, -f, 0], [f, e, 0], [0, 0, 1]])
        )

    def picture(self, x: Floats, y: Floats) -> tuple[Floats, Floats]:
        place = np.stack([x - self.x, np.full(np.shape(x), self.height), y - self.y])
        a, b, c = np.tensordot(self._turn().T, place, 1)
        u = np.arctan2(a, c) / self.pixel + self.column
        return u, np.arctan2(b, np.hypot(a, c)) / self.pixel + self.row

    def feet(self, u: Floats, v: Floats) -> tuple[Floats, Floats]:
        """Not a number where the pixel looks level or up."""
        a, b = (u - self.column) * self.pixel, (v - self.row) * self.pixel
        look = np.stack([np.sin(a) * np.cos(b), np.sin(b), np.cos(a) * np.cos(b)])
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
        return json.dumps({"kind": "rink-map", **asdict(self)}, separators=(",", ":"))


def _number(value: object, low: float, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise ValueError("Not a rink record")
    if not low <= value <= high:  # Refuses what is not finite too.
        raise ValueError("Not a rink record")
    return float(value)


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
        ranges = {
            "x": (-200, 200),
            "y": (-200, 200),
            "height": (3, 100),
            "yaw": turn,
            "pitch": turn,
            "roll": turn,
            "pixel": (1e-5, 0.02),
            "row": (-high, 2 * high),
            "column": (0, wide),
        }
        if set(raw["camera"]) != set(ranges) or set(raw["sheet"]) != set(_RANGE):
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
            Camera(**{k: _number(raw["camera"][k], *ranges[k]) for k in ranges}),
            Sheet(**{k: _number(raw["sheet"][k], *_RANGE[k]) for k in _RANGE}),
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

    def unpack(p: Floats) -> tuple[Camera, Sheet]:
        x, y, height, yaw, pitch, roll, turn, row = map(float, p[:8])
        camera = Camera(x, y, height, yaw, pitch, roll, turn * pi / wide, row * high, column)
        return camera, replace(Sheet(), **dict(zip(freed, map(float, p[8:]), strict=True)))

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


def _snap(gray: Image, camera: Camera, mark: Mark) -> Mark:
    """Move a click to the middle of its dot or line, if one stands out within reach."""
    if mark.name == "center-dot" or mark.name.endswith("end"):
        return mark  # One is often inside a painted logo, the other is against the boards.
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
    noise = float(np.median(paint))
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
    if score[j, i] < max(6, 2 * noise) or i in (0, 2 * m) or (dot and j in (0, 2 * m)):
        return mark

    def peak(a: float, b: float, c: float) -> float:
        bend = a - 2 * b + c
        return 0.5 * (a - c) / bend if bend < 0 else 0.0

    dx = (i - m + peak(*score[j, i - 1 : i + 2])) * _STEP_FT
    dy = (j - m + peak(*score[j - 1 : j + 2, i])) * _STEP_FT if dot else 0.0
    a, b = camera.picture(np.array([x + dx]), np.array([y + dy]))
    return replace(mark, u=float(a[0]), v=float(b[0]), snapped=True)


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
) -> Rink:
    """Fit a sheet. Every mark is judged by a fit that never saw it."""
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
    camera, sheet = _fit(marks, picture)
    # A sheet that is not 200 by 85 shows as a poor fit. Then its size is measured.
    for sizes in (("width",), ("width", "length", "blue")):
        if _judge(marks, *_errors(camera, sheet, marks))[1] is None:
            break
        trial = _fit(marks, picture, sizes)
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
        refused, sheet = "size off", Sheet()
    marks = [replace(m, error_ft=round(float(e), 3)) for m, e in zip(marks, held, strict=True)]
    return Rink(
        sheet_id, version, picture, camera, sheet, tuple(marks), errors, refused, bench, freed
    )


def check_faceoffs(rink: Rink, offsets: Iterable[tuple[float, float]]) -> Rink:
    """The same sheet, refused if centers do not line up at its dots.

    An offset is a dot's distance from center ice and the pair's miss, both in feet.
    """
    found = list(offsets)
    for part, limit in FACEOFF_LIMITS.items():
        miss = [m for x, m in found if (abs(x) < MIDDLE_FT) == (part == "middle")]
        if len(miss) >= 5 and np.median(miss) > limit and rink.go:
            return replace(rink, refused=f"faceoffs {part} off")
    return rink


# ---- Has the camera moved? -----------------------------------------------------

# Shares of the picture's width: 15 and 0.5 pixels at 3840.
_LARGE, _SAME = 0.004, 0.00013


@dataclass(frozen=True, slots=True)
class Patches:
    """Small gray pieces of the clear picture, one for each mark."""

    pieces: NDArray[np.uint8]


@dataclass(frozen=True, slots=True)
class Moved:
    rink: Rink | None  # None: no positions for this game.
    shift_px: float | None
    matched: int
    reason: str | None = None


def _reach(picture: tuple[int, int]) -> tuple[int, int]:
    return max(14, round(picture[0] / 160)), round(picture[0] * _LARGE) + 6


def patches(rink: Rink, image: Image) -> Patches:
    if image.shape[1::-1] != rink.picture:
        raise ValueError("The picture has another size")
    r, reach = _reach(rink.picture)
    gray = cv.copyMakeBorder(
        cv.cvtColor(image, cv.COLOR_BGR2GRAY), r, r, r, r, cv.BORDER_REPLICATE
    )
    at = [(round(m.u), round(m.v)) for m in rink.marks]
    return Patches(np.stack([gray[v : v + 2 * r + 1, u : u + 2 * r + 1] for u, v in at]))


def check_camera(rink: Rink, known: Patches, image: Image) -> Moved:
    """Look for the sheet's painted marks in this game's clear picture.

    A small turn is corrected. A large one, or one no turn explains, gives no positions.
    """
    if not rink.go:
        return Moved(None, None, 0, "sheet refused")
    if image.shape[1::-1] != rink.picture:
        return Moved(None, None, 0, "another picture size")
    r, reach = _reach(rink.picture)
    if known.pieces.shape != (len(rink.marks), 2 * r + 1, 2 * r + 1):
        raise ValueError("Patches of another sheet")
    pad = r + reach
    gray = cv.copyMakeBorder(
        cv.cvtColor(image, cv.COLOR_BGR2GRAY), pad, pad, pad, pad, cv.BORDER_REPLICATE
    )
    old, new = [], []
    for mark, piece in zip(rink.marks, known.pieces, strict=True):
        if piece.std() < 4:
            continue
        u, v = round(mark.u), round(mark.v)
        window = gray[v : v + 2 * pad + 1, u : u + 2 * pad + 1]
        match = cv.matchTemplate(window, piece, cv.TM_CCOEFF_NORMED)
        j, i = (int(k) for k in np.unravel_index(match.argmax(), match.shape))
        if match[j, i] < 0.6 or i in (0, 2 * reach) or j in (0, 2 * reach):
            continue
        a, b, c = match[j, i - 1 : i + 2].astype(float)
        d, e, f = match[j - 1 : j + 2, i].astype(float)
        du = i - reach + 0.5 * (a - c) / min(-1e-9, a - 2 * b + c)
        dv = j - reach + 0.5 * (d - f) / min(-1e-9, d - 2 * e + f)
        old.append(mark)
        new.append(replace(mark, u=mark.u + du, v=mark.v + dv))
    x = _targets(old, rink.sheet)[0]
    spread = ((x < -MIDDLE_FT).sum(), (np.abs(x) < MIDDLE_FT).sum(), (x > MIDDLE_FT).sum())
    if len(old) < 8 or min(spread) < 2:
        return Moved(None, None, len(old), "marks not found")

    was = rink.camera
    start = np.array([was.yaw, was.pitch, was.roll])
    before = _misses(was, rink.sheet, old)

    def left(p: Floats) -> Floats:
        turned = replace(was, yaw=float(p[0]), pitch=float(p[1]), roll=float(p[2]))
        return _misses(turned, rink.sheet, new) - before

    found = _solve(left, start, np.full(3, 0.01))[0]
    camera = replace(was, yaw=float(found[0]), pitch=float(found[1]), roll=float(found[2]))
    x, y = _targets(old, rink.sheet)
    y = np.nan_to_num(y)
    shift = float(np.median(np.hypot(*np.subtract(camera.picture(x, y), was.picture(x, y)))))
    wide = rink.picture[0]
    if shift > _LARGE * wide:
        return Moved(None, round(shift, 2), len(old), "camera moved")
    if np.median(np.hypot(*left(found))) > max(1.0, 4 * _SAME * wide):
        return Moved(None, round(shift, 2), len(old), "camera moved")
    if shift <= _SAME * wide:
        return Moved(rink, round(shift, 2), len(old))
    return Moved(replace(rink, camera=camera), round(shift, 2), len(old))
