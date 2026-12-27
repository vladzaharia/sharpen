"""Made-up sheets of ice as a camera under the roof sees them, with what is true of each.

Paint, wear, advertising, light, boards and camera are all drawn from the seed. No
film, no real rink. The drawing shares only the lens with the program it examines.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, replace
from itertools import pairwise
from math import atan2, hypot, pi

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from vision.media import Image
from vision.rinkmap import Camera

Floats = NDArray[np.float32]
SIZE = (3840, 1920)


@dataclass(frozen=True, slots=True)
class Layout:
    """Where the paint of one sheet is, in feet from its middle."""

    length: float = 200.0
    width: float = 85.0
    corner: float = 28.0
    blue: float = 25.5
    goal: float = 89.0
    across: float = 22.0
    end_dot: float = 69.0
    neutral_dot: float = 20.0
    radius: float = 15.0


METRIC = Layout(196.85, 98.43, 27.9, 23.95, 85.3, 22.97, 65.6, 18.5, 14.76)


@dataclass(frozen=True, slots=True)
class Waves:
    """What the seams of a picture made of several lenses leave: slow waves, in pixels."""

    size: float
    turns: tuple[float, float, float, float]
    starts: tuple[float, float, float, float]


@dataclass(frozen=True, slots=True)
class Drawn:
    image: Image
    camera: Camera
    layout: Layout
    kind: str
    bend: float  # Pixels the lens is off its own rule at the picture's edge.
    waves: Waves | None = None

    def pixels(self, x: Floats, y: Floats) -> tuple[Floats, Floats]:
        """Where a place on the ice is in the picture, the lens's fault included."""
        u, v = self.camera.picture(np.asarray(x, float), np.asarray(y, float))
        return waved(*bent(u, v, self.bend, self.camera), self.waves)


def bent(u: Floats, v: Floats, bend: float, camera: Camera) -> tuple[Floats, Floats]:
    side = (u - camera.column) / camera.column
    return u + bend * side**3, v + 0.5 * bend * side**2


def waved(u: Floats, v: Floats, waves: Waves | None) -> tuple[Floats, Floats]:
    if waves is None:
        return u, v
    wide, high = SIZE
    a, b, c, d = (
        np.sin(2 * pi * turn * at / size + start).astype(np.float32)
        for turn, start, at, size in zip(
            waves.turns, waves.starts, (u, v, u, v), (wide, high, wide, high), strict=True
        )
    )
    return u + waves.size * a * b, v + waves.size * c * d


def _waves(rng: np.random.Generator, size: float) -> Waves | None:
    if not size:
        return None
    turns, starts = rng.uniform(0.7, 2.5, 4), rng.uniform(0, 2 * pi, 4)
    return Waves(size, tuple(map(float, turns)), tuple(map(float, starts)))  # type: ignore[arg-type]


def _layout(rng: np.random.Generator, kind: str) -> Layout:
    if kind == "metric":
        return METRIC
    if kind == "between":
        length, blue = rng.uniform(188, 202), rng.uniform(23, 28)
        return Layout(
            length, rng.uniform(80, 100), rng.uniform(22, 28), blue, length / 2 - 11,
            22, length / 2 - 31, blue - 5.5,
        )  # fmt: skip
    if kind == "odd":  # Paint of no book: a sheet the program must not take for another.
        length, blue, across = rng.uniform(170, 205), rng.uniform(20, 30), rng.uniform(16, 27)
        goal = length / 2 - rng.uniform(9, 16)
        return Layout(
            length, rng.uniform(80, 100), 25, blue, goal, across, goal - rng.uniform(15, 25),
            blue - rng.uniform(3, 9), rng.uniform(10, 17),
        )  # fmt: skip
    return Layout()


def _camera(rng: np.random.Generator, sheet: Layout) -> Camera:
    wide, high = SIZE
    for _ in range(10_000):
        height = rng.uniform(15, 45)
        back = rng.uniform(3, 12 + 0.6 * height)
        turn = rng.uniform(0.6, 1.0) * pi / wide
        camera = Camera(
            rng.uniform(-15, 15), -sheet.width / 2 - back, height, rng.uniform(-0.12, 0.12),
            -rng.uniform(0.1, 0.65), rng.normal(0, 0.015), turn,
            rng.uniform(0.35, 0.65) * high, (wide - 1) / 2,
        )  # fmt: skip
        end, side = sheet.length / 2, sheet.width / 2
        x = np.array([-end, end, -end + 8, end - 8, 0, -sheet.end_dot, sheet.end_dot, 0, 0])
        y = np.array([0, 0, side - 8, side - 8, side, -22, -22, -26, side])
        u, v = camera.picture(x, y)
        # The whole sheet, and not as a small thing in a wide picture.
        if (
            u.min() > 0.01 * wide
            and u.max() < 0.99 * wide
            and np.ptp(u) > 0.62 * wide
            and v.min() > 0.06 * high
            and v.max() < 0.98 * high
        ):
            return camera
    raise ValueError("No such camera")


def _exits(camera: Camera, sheet: Layout, count: int = 4096) -> tuple[Floats, Floats, Floats]:
    """How far away the boards are met first and last, for each direction."""
    turn = np.linspace(-pi, pi, count)
    along = np.arange(0, 260, 0.1)
    x = camera.x + np.sin(turn)[:, None] * along
    y = camera.y + np.cos(turn)[:, None] * along
    inside = _edge(x, y, sheet) <= 0
    any_ = inside.any(1)
    first = np.where(any_, along[inside.argmax(1)], np.inf)
    last = np.where(any_, along[-1 - inside[:, ::-1].argmax(1)], np.inf)
    return turn, first, last


def _edge(x: Floats, y: Floats, sheet: Layout) -> Floats:
    """Feet outside the boards; less than nothing on the ice."""
    r = sheet.corner
    dx = np.abs(x) - (sheet.length / 2 - r)
    dy = np.abs(y) - (sheet.width / 2 - r)
    return np.hypot(np.maximum(dx, 0), np.maximum(dy, 0)) + np.minimum(np.maximum(dx, dy), 0) - r


def _pick(rng: np.random.Generator, *colors: tuple[int, int, int]) -> Floats:
    return (np.array(colors[rng.integers(len(colors))]) + rng.normal(0, 10, 3)).astype(np.float32)


def draw(
    seed: int,
    trap: str | None = None,
    kind: str | None = None,
    *,
    snow: bool = False,
    off: dict[str, float] | None = None,
    waves: float = 0,
) -> Drawn:
    """One sheet. trap: a picture that must give no map ("odd", "half", "bare", "worn").

    "harsh" is no trap: a third of the paint, three times the lens's fault.
    off: feet by which one of the sheet's places is painted off its book.
    waves: pixels the picture is off any one lens's rule.
    snow: what real film showed. A twentieth to a sixth of the paint is left, the hall is
    nearly as bright and as gray as the ice, and glass stands in front of its near part.
    """
    hall = np.random.default_rng([seed, 1])  # Its own, so that the other drawings stay as they are.
    rng = np.random.default_rng(seed)
    drawn = ("standard", "standard", "between", "between", "metric")[rng.integers(5)]
    kind = kind or drawn
    sheet = _layout(rng, trap if trap == "odd" else kind)
    sheet = replace(sheet, **{k: getattr(sheet, k) + feet for k, feet in (off or {}).items()})
    camera = _camera(rng, sheet)
    wide, high = SIZE
    if trap == "half":  # Turned so far that one end is out of the picture.
        camera = replace(camera, yaw=camera.yaw + (1 if seed % 2 else -1) * rng.uniform(0.7, 1.0))
    bend = float(rng.uniform(-6, 6)) * (3 if trap == "harsh" else 1)
    v, u = np.mgrid[0:high, 0:wide].astype(np.float32)
    # What the lens's fault put here comes from a little beside it.
    seams = _waves(np.random.default_rng([seed, 2]), waves)
    du, dv = waved(*bent(u, v, bend, camera), seams)
    u, v = 2 * u - du, 2 * v - dv
    a, b = (u - camera.column) * camera.pixel, (v - camera.row) * camera.pixel
    look = np.stack([np.sin(a) * np.cos(b), np.sin(b), np.cos(a) * np.cos(b)])
    ray = np.tensordot(camera._turn().astype(np.float32), look, 1).astype(np.float32)
    del look, du, dv, a, b
    flat = np.maximum(np.hypot(ray[0], ray[2]), 1e-6)
    drop = ray[1] / flat
    turn = np.arctan2(ray[0], ray[2])
    turns, first, last = _exits(camera, sheet)
    near = np.interp(turn, turns, np.minimum(first, 1e6)).astype(np.float32)
    far = np.interp(turn, turns, np.where(last > 1e5, 0, last)).astype(np.float32)
    reach = np.where(drop > 1e-4, camera.height / np.maximum(drop, 1e-4), 1e5)
    reach = np.minimum(reach, 2000)
    x, y = camera.x + ray[0] / flat * reach, camera.y + ray[2] / flat * reach
    # The stands and the roof.
    size = (int(rng.integers(6, 30)), int(rng.integers(12, 60)))
    noise = rng.uniform(20, 130, (*size, 1)) + rng.normal(0, 14, (*size, 3))
    out = cv.resize(noise.astype(np.float32), (wide, high), interpolation=cv.INTER_LINEAR)
    for _ in range(int(rng.integers(0, 6))):  # Flags, seats and doors in the paint's own colors.
        color = _pick(rng, (40, 40, 190), (170, 80, 30), (230, 230, 230), (40, 180, 220))
        u0, v0 = rng.uniform(0, wide), rng.uniform(0, high * 0.35)
        cv.rectangle(
            out, (int(u0), int(v0)), (int(u0 + rng.uniform(40, 500)), int(v0 + 90)),
            color.tolist(), -1,
        )  # fmt: skip
    if snow:
        out = 0.12 * out + hall.uniform(130, 165)
    ice = (reach > near) & (reach < far) & (drop > 0)
    cream = np.array([235, 232, 228], np.float32) + rng.normal(0, 6, 3).astype(np.float32)
    top, bottom = np.nonzero(ice.any(1))[0][[0, -1]]
    rows = slice(int(top), int(bottom) + 1)
    out[rows] = _ice(rng, out[rows], ice[rows], x[rows], y[rows], sheet, cream, trap,
                     float(hall.uniform(0.05, 0.16)) if snow else 1.0)  # fmt: skip
    _boards(rng, out, camera, drop, reach, near, far, x, y, ray, flat, cream, sheet)
    for goal in (-1, 1) if trap != "bare" else ():
        _net(out, camera, goal * sheet.goal, -goal)
    if snow:
        _glass(hall, out, camera, sheet)
    else:
        _ghosts(rng, out, camera, sheet)
    return Drawn(_light(rng, out), camera, sheet, trap or kind, bend, seams)


def _ice(
    rng: np.random.Generator, under: Floats, ice: NDArray[np.bool_], x: Floats, y: Floats,
    sheet: Layout, cream: Floats, trap: str | None, left: float,
) -> Floats:  # fmt: skip
    out = np.where(ice[..., None], cream, under)
    # How many feet one pixel covers, so that a thin line fades as it does on film.
    fx = np.hypot(np.gradient(x, axis=1), np.gradient(x, axis=0)) + 1e-4
    fy = np.hypot(np.gradient(y, axis=1), np.gradient(y, axis=0)) + 1e-4
    spots = rng.uniform(0, 1, (12, 30)).astype(np.float32)
    worn = cv.resize(spots, x.shape[::-1], interpolation=cv.INTER_CUBIC)
    least = rng.uniform(0.3, 0.95)
    strong = np.clip(least + (1 - least) * worn, 0, 1)
    strong = strong * {"worn": 0.02, "harsh": 0.35}.get(trap or "", 1)
    red = _pick(rng, (50, 45, 195), (70, 50, 170), (60, 60, 215), (45, 30, 150))
    blue = _pick(rng, (170, 85, 35), (190, 110, 50), (140, 60, 30), (200, 130, 60))
    pale = _pick(rng, (235, 205, 150), (240, 215, 175))

    def put(color: Floats, share: Floats, full: bool = False) -> None:
        # Only the box this paint lies in: the rest of the picture stays as it is.
        there = (share != 0) & ice
        rows, columns = np.nonzero(there.any(1))[0], np.nonzero(there.any(0))[0]
        if not len(rows):
            return
        box = slice(rows[0], rows[-1] + 1), slice(columns[0], columns[-1] + 1)
        share = share[box] if full else share[box] * strong[box]
        share = np.where(ice[box], share * left, 0)[..., None]
        out[box] = out[box] * (1 - share) + color * share

    def band(s: Floats, half: float, f: Floats) -> Floats:
        return np.clip(0.5 + (s + half) / f, 0, 1) - np.clip(0.5 + (s - half) / f, 0, 1)

    # A round thing fades out within half a pixel's feet of its edge.
    fade = np.maximum(fx, fy) / 2 + 0.2

    def round_(x0: float, y0: float, r: float, share: Callable[[Floats, Floats], Floats]) -> Floats:
        """A share of paint told by how far from a middle each pixel is and how many feet it
        covers that way, worked out only in the box where there can be any."""
        there = ice & (np.abs(x - x0) < r + fade) & (np.abs(y - y0) < r + fade)
        out = np.zeros_like(x)
        rows, columns = np.nonzero(there.any(1))[0], np.nonzero(there.any(0))[0]
        if len(rows):
            box = slice(rows[0], rows[-1] + 1), slice(columns[0], columns[-1] + 1)
            dx, dy = x[box] - x0, y[box] - y0
            d = np.hypot(dx, dy) + 1e-4
            out[box] = share(d, np.hypot(dx * fx[box], dy * fy[box]) / d + 1e-4)
        return out

    def ring(x0: float, y0: float, r: float, half: float = 1 / 12) -> Floats:
        return round_(x0, y0, r, lambda d, f: band(d - r, half, f))

    def disk(x0: float, y0: float, r: float) -> Floats:
        return round_(x0, y0, r, lambda d, f: np.clip(0.5 + (r - d) / f, 0, 1))

    if trap == "bare":
        return out
    # Advertising in the ice, under the lines as painters do it.
    for _ in range(int(rng.integers(0, 9))):
        color = _pick(
            rng, (30, 30, 200), (180, 80, 20), (30, 30, 30), (40, 170, 40), (30, 190, 240)
        )
        x0, y0 = rng.uniform(-75, 75), rng.uniform(-30, 32)
        w, h = rng.uniform(4, 16), rng.uniform(2, 7)
        part = band(x - x0, w / 2, fx) * band(y - y0, h / 2, fy)
        gaps = 0.5 + 0.5 * np.sign(np.sin((x - x0) * rng.uniform(1, 4)) + 0.4)
        put(color, part * gaps * rng.uniform(0.5, 1), full=True)
    if rng.random() < 0.7:  # A crest at center, over the line or under it.
        color, other = (_pick(rng, (40, 40, 200), (170, 70, 20), (20, 20, 20)) for _ in "ab")
        r = rng.uniform(5, 13)
        put(color, disk(0, 0, r), full=True)
        put(other, disk(rng.uniform(-2, 2), rng.uniform(-2, 2), r * 0.6), full=True)
        crest = disk(0, 0, r) if rng.random() < 0.6 else np.zeros_like(x)
    else:
        crest = np.zeros_like(x)
    for a in (-1, 1):
        put(blue, band(x - a * sheet.blue, 0.5, fx))
        put(red, band(x - a * sheet.goal, 1 / 12, fx))
        inner = a * (sheet.goal - x * a)
        crease = disk(a * sheet.goal, 0, 6) * band(y, 4, fy) * (inner * a > 0)
        put(pale, crease)
        put(red, ring(a * sheet.goal, 0, 6) * (np.abs(y) < 4) * (inner * a > 0))
        for b in (-1, 1):
            put(red, band(y - b * 4, 1 / 12, fy) * (inner * a > 0) * (inner * a < 4.5))
            put(red, disk(a * sheet.neutral_dot, b * sheet.across, 1))
            put(red, disk(a * sheet.end_dot, b * sheet.across, 1))
            put(red, ring(a * sheet.end_dot, b * sheet.across, sheet.radius))
            for c in (-1, 1):
                for e in (-1, 1):  # Hash marks at the circle's far and near side.
                    at = np.abs(y - b * sheet.across - e * (sheet.radius + 1))
                    put(red, band(x - a * sheet.end_dot - c * 2.9, 1 / 12, fx) * (at < 1))
    dashes = 0.35 + 0.65 * (np.sin(y * 2 * pi / 2) > 0) if rng.random() < 0.6 else 1.0
    put(red, band(x, 0.5, fx) * dashes * (1 - crest))
    put(blue, ring(0, 0, 15) * (1 - crest))
    put(blue, disk(0, 0, 0.5) * (1 - crest))
    return out


def _boards(
    rng: np.random.Generator, out: Floats, camera: Camera, drop: Floats, reach: Floats,
    near: Floats, far: Floats, x: Floats, y: Floats, ray: Floats, flat: Floats,
    cream: Floats, sheet: Layout,
) -> None:  # fmt: skip
    """Boards 3.5 feet high, their kick plate, advertising and the lines carried up."""
    tall = 3.5
    up = camera.height - drop * far  # Where the ray meets the far boards.
    wall = (far > 0) & (up >= 0) & (up < tall) & (reach >= far)
    white = cream * float(rng.uniform(0.75, 1.02))
    out[wall] = white
    ex, ey = camera.x + ray[0] / flat * far, camera.y + ray[2] / flat * far
    cells = np.floor((ex + np.where(np.abs(ex) > 80, ey, 0)) / rng.uniform(6, 14)).astype(int)
    colors = rng.uniform(20, 240, (97, 3)).astype(np.float32)
    colors[::4] = _pick(rng, (40, 40, 200))
    colors[1::4] = _pick(rng, (180, 80, 30))
    shown = rng.random(97) < rng.uniform(0, 0.9)
    ads = wall & (up > 0.9) & (up < 3.1) & shown[cells % 97]
    out[ads] = colors[cells[ads] % 97]
    kick = _pick(rng, (60, 200, 235), (60, 200, 235), (200, 200, 200), (170, 90, 40))
    out[wall & (up < 0.67)] = kick
    out[wall & (up > 3.2)] = _pick(rng, (170, 80, 30), (40, 40, 190), (210, 210, 210))
    if rng.random() < 0.6:
        for at, color in ((0, (50, 45, 195)), (sheet.blue, (170, 85, 35))):
            line = wall & (np.abs(np.abs(ex) - at) < 0.5) & (ey > 0) & (up < 3.2)
            out[line] = color
    # The near boards stand in front of the ice behind them.
    over = camera.height - drop * near
    hides = (near < 1e5) & (over >= 0) & (over < tall) & (reach >= near) & (y > -1e4)
    out[hides] = white * 0.8
    if rng.random() < 0.5:  # A rail before the camera, and posts of the glass.
        at = int(out.shape[0] * rng.uniform(0.9, 0.99))
        out[at : at + int(rng.uniform(8, 26))] = rng.uniform(20, 120)
        for column in rng.uniform(0, out.shape[1], int(rng.integers(0, 5))):
            wide = int(rng.uniform(4, 14))
            out[int(out.shape[0] * 0.55) :, int(column) : int(column) + wide] = rng.uniform(40, 150)


def _net(out: Floats, camera: Camera, goal: float, inward: int) -> None:
    turn = camera._turn()

    def at(x: float, y: float, z: float) -> tuple[int, int]:
        a, b, c = turn.T @ np.array([x - camera.x, camera.height - z, y - camera.y])
        u = atan2(a, c) / camera.pixel + camera.column
        return round(u), round(atan2(b, hypot(a, c)) / camera.pixel + camera.row)

    back = goal - inward * 3.3
    mesh = np.array([at(goal, -3, 4), at(goal, 3, 4), at(back, 3, 0), at(back, -3, 0)])
    shade = out.copy()
    cv.fillPoly(shade, [mesh], (215, 215, 215))
    np.copyto(out, 0.5 * out + 0.5 * shade)
    frame = np.array([at(goal, -3, 0), at(goal, -3, 4), at(goal, 3, 4), at(goal, 3, 0)])
    cv.polylines(out, [frame], False, (40, 40, 200), 3, cv.LINE_AA)


def _glass(rng: np.random.Generator, out: Floats, camera: Camera, sheet: Layout) -> None:
    """Panes in front of the near ice: a dark edge along their top, and posts."""
    y = -sheet.width / 2
    ends = np.linspace(-0.4, 0.4, int(rng.integers(7, 14))) * sheet.length
    turn, tops = camera._turn(), min(8.0, camera.height - 4)

    def at(x: float, z: float) -> tuple[int, int]:
        a, b, c = turn.T @ np.array([x - camera.x, camera.height - z, y - camera.y])
        u = atan2(a, c) / camera.pixel + camera.column
        return round(u), round(atan2(b, hypot(a, c)) / camera.pixel + camera.row)

    for a, b in pairwise(ends):
        line = np.array([at(x, tops) for x in np.linspace(a, b, 9)])
        cv.polylines(out, [line], False, (40, 45, 40), 3, cv.LINE_AA)
        cv.line(out, at(b, tops), at(b, 0), (90, 95, 90), int(rng.integers(3, 16)), cv.LINE_AA)


def _ghosts(rng: np.random.Generator, out: Floats, camera: Camera, sheet: Layout) -> None:
    """What the middle of thirty pictures leaves of those who stood still, and snow."""
    for _ in range(int(rng.integers(0, 12))):
        x = rng.uniform(-0.45, 0.45) * sheet.length
        y = rng.choice([sheet.width / 2 - 2, rng.uniform(-0.4, 0.4) * sheet.width])
        u, v = camera.picture(np.array([x - 1.3, x + 1.3]), np.array([y, y]))
        wide = int(max(3, u[1] - u[0]))
        rows = slice(max(0, int(v[0] - 2.2 * wide)), max(0, int(v[0])))
        part = out[rows, max(0, int(u[0])) : max(0, int(u[0])) + wide]
        share = rng.uniform(0.2, 0.9)
        part[:] = part * (1 - share) + rng.uniform(10, 200, 3).astype(np.float32) * share


def _light(rng: np.random.Generator, out: Floats) -> Image:
    high, wide = out.shape[:2]
    field = rng.uniform(rng.uniform(0.55, 0.95), 1.0, (4, 8)).astype(np.float32)
    out *= cv.resize(field, (wide, high), interpolation=cv.INTER_CUBIC)[..., None]
    out *= (1 + rng.normal(0, 0.05, 3)).astype(np.float32)
    small = np.zeros((high // 8, wide // 8), np.float32)
    for _ in range(int(rng.integers(0, 14))):  # Lamps mirrored in wet ice.
        at = int(rng.uniform(0, small.shape[1])), int(rng.uniform(0.2, 0.9) * small.shape[0])
        size = int(rng.uniform(4, 26)), int(rng.uniform(2, 9))
        cv.ellipse(small, at, size, 0, 0, 360, float(rng.uniform(0.2, 0.9)), -1)
    glare = cv.resize(cv.GaussianBlur(small, (0, 0), 3), (wide, high))[..., None]
    out = out * (1 - glare) + 255 * glare
    out = cv.GaussianBlur(out, (0, 0), rng.uniform(0.5, 1.4))
    grain = rng.normal(0, rng.uniform(0.5, 2.5), (high, wide, 1)).astype(np.float32)
    done = np.clip(out * rng.uniform(0.75, 1.05) + grain, 0, 255).astype(np.uint8)
    # Film is packed hard.
    good, packed = cv.imencode(".jpg", done, [cv.IMWRITE_JPEG_QUALITY, int(rng.integers(55, 92))])
    assert good
    return np.asarray(cv.imdecode(packed, cv.IMREAD_COLOR), dtype=np.uint8)


__all__ = ["METRIC", "SIZE", "Drawn", "Layout", "bent", "draw"]
