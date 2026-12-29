"""One usual skeleton and its stick in space, and how somebody usually stands.

A stance is SHAPE numbers. `figure` turns them into 17 points on the rink, in feet:
the record's 14, then the stick's butt, heel and toe. Bones always have their length,
knees bend forward, elbows back, and nothing is under the ice. `usual` is the stance
for a speed, a turn and a place in the stride. Both are written by hand from how
skating works: no film, no person and no outside data, so no outside licence.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import replace
from pathlib import Path

import numpy as np
import numpy.typing as npt

from vision.media import VisionError
from vision.record.body import ANKLE, BLADE
from vision.record.form import Head
from vision.rinkmap import Camera, Rink
from vision.shape import CANVAS

type Floats = npt.NDArray[np.float64]
type Bools = npt.NDArray[np.bool_]

_FT = 3.28084
_HIP, _THIGH, _SHANK, _TRUNK = 0.11 * _FT, 0.45 * _FT, 0.44 * _FT, 0.47 * _FT
_SHOULDER, _DROP, _NECK, _HEAD = 0.20 * _FT, 0.02 * _FT, 0.10 * _FT, 0.29 * _FT
_UPPER, _FORE = 0.30 * _FT, 0.27 * _FT
ARM = (_UPPER + _FORE) * 0.985  # How far a hand reaches for the shaft.
STICK, GRIP = 1.44 * _FT, 0.13  # Butt to heel; how far under the butt the upper hand is.
G_STICK, G_GRIP = 1.30 * _FT, 1.95  # A goalie holds it at the paddle.
SLIDE = 0.5  # So much farther down the shaft the upper hand may hold it, in feet.
LOWER = 0.3, 2.6  # Feet under the butt, where the lower hand may hold it.
_GRAVITY = 32.2

# The stance: how the hips are turned and stand, the trunk, the head, both feet, how the
# knees and elbows point, both hands, the shaft.
NAMES = (
    *("yaw", "px", "py", "pz", "roll", "lean", "twist", "hx", "hy"),
    *("rfx", "rfy", "rfz", "lfx", "lfy", "lfz", "rk", "lk", "re", "le"),
    *("rwx", "rwy", "rwz", "lwx", "lwy", "lwz", "az", "hz"),
)
SHAPE = len(NAMES)
AT = {name: i for i, name in enumerate(NAMES)}

# The page's usual stances and skate. test_bodies_make.py works them out again.
USUAL_FILE = Path(__file__).with_name("usual.json")
_SKATE = json.loads(USUAL_FILE.read_text())
HEEL, TOE = float(_SKATE["heel"]), float(_SKATE["toe"])  # Ahead of the ankle, in feet.


def camera_of(head: Head, known: Sequence[Rink]) -> Camera:
    """The record's camera, with what one pixel covers from the map of its rink."""
    cam, sheet = head["cam"], (head["rink"]["id"], head["rink"]["version"])
    for rink in known:
        if (rink.sheet_id, rink.version) == sheet:
            x, y, height = cam["at"]
            turned = {k: cam[k] for k in ("yaw", "pitch", "roll")}
            camera = rink.onto(CANVAS[1]).camera  # A map may be on its film's own picture.
            return replace(camera, x=x, y=y, height=height, **turned)
    raise VisionError("unknown_rink")


def film(camera: Camera, points: Floats) -> Floats:
    """Points in space, on the canvas."""
    return np.stack(camera.picture(points[..., 0], points[..., 1], points[..., 2]), -1)


def unit(v: Floats) -> Floats:
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def _dot(a: Floats, b: Floats) -> Floats:
    return (a * b).sum(-1, keepdims=True)


def _soft(x: Floats, low: float, w: float = 0.04) -> Floats:
    """Never under low, and smooth."""
    return low + w * np.logaddexp(0, (x - low) / w)


def _limb(a: Floats, b: Floats, first: float, second: float, pole: Floats) -> tuple[Floats, Floats]:
    """The middle joint and the end of a limb from a toward b, bent toward pole."""
    d = b - a
    n = np.linalg.norm(d, axis=-1, keepdims=True)
    along = d / np.maximum(n, 1e-6)
    top = (first + second) * 0.995
    m = top - 0.04 * np.logaddexp(0, (top - np.maximum(n, 0.35)) / 0.04)
    m = np.minimum(np.maximum(m, abs(first - second) + 0.15), top)
    c = (first * first + m * m - second * second) / (2 * m)
    h = np.sqrt(np.maximum(first * first - c * c, 1e-6))
    out = unit(pole - along * _dot(pole, along))
    return a + along * c + out * h, a + along * m


def _at_height(a: Floats, b: Floats, length: float, z: Floats | float) -> Floats:
    """The end of a bone from a, the way b lies, at the height z."""
    flat = b - a
    flat[:, 2] = 0
    dz = np.clip(z - a[:, 2], -length, length)
    aside = np.sqrt(np.maximum(length * length - dz**2, 0))
    return np.column_stack(((a + unit(flat) * aside[:, None])[:, :2], a[:, 2] + dz))


def figure(
    stances: Floats,
    spots: Floats,
    hand: int,
    goalie: bool,
    held: Floats | None = None,
    stick: Floats | None = None,
) -> Floats:
    """The 17 points of every stance at its spot on the ice.

    hand is 1 where the blade is on the right and -1 on the left. held is 1 where the
    lower hand is kept on the shaft. stick is n x 2 x 3, where butt and heel lie: then the
    hands go to it as far as the arms reach. Without it, it goes where the upper hand is.
    """
    n = len(stances)
    out = np.zeros((n, 17, 3))
    zero, up = np.zeros((n, 1)), np.array([0.0, 0.0, 1.0])

    def of(name: str) -> Floats:
        return stances[:, AT[name]][:, None]

    def turned(angle: Floats) -> tuple[Floats, Floats]:
        c, s = np.cos(angle), np.sin(angle)
        return np.concatenate((s, -c, zero), 1), np.concatenate((c, s, zero), 1)

    # Hips, trunk and head.
    right, ahead = turned(of("yaw"))
    spot = np.concatenate((spots, zero), 1)
    hips = spot + right * of("px") + ahead * of("py") + up * _soft(of("pz"), 1.0)
    out[:, 2], out[:, 3] = hips + right * _HIP, hips - right * _HIP
    spine = unit(right * of("roll") + ahead * of("lean") + up)
    right2, ahead2 = turned(of("yaw") - of("twist"))
    side = unit(right2 - spine * _dot(right2, spine))
    front = np.cross(spine, side)
    chest = hips + spine * _TRUNK
    base = chest - spine * _DROP
    out[:, 10], out[:, 11] = base + side * _SHOULDER, base - side * _SHOULDER
    out[:, 6] = chest + spine * _NECK
    look = unit(spine * 0.5 + up + right2 * of("hx") + ahead2 * of("hy"))
    out[:, 7] = out[:, 6] + look * _HEAD

    for sign, ankle, knee, hip, f in ((1, 0, 1, 2, "r"), (-1, 5, 4, 3, "l")):
        foot = spot + right * of(f + "fx") + ahead * of(f + "fy") + up * _soft(of(f + "fz"), ANKLE)
        bend = of(f + "k")
        pole = ahead * np.cos(bend) + right * sign * np.sin(bend) + up * 0.1
        out[:, knee], out[:, ankle] = _limb(out[:, hip], foot, _THIGH, _SHANK, pole)
        low = out[:, knee, 2] < 0.30
        if low.any():  # A knee on the ice is lifted, and the bones keep their length.
            on = _at_height(out[low, hip], out[low, knee], _THIGH, 0.30)
            least = np.maximum(out[low, ankle, 2], ANKLE)
            out[low, ankle] = _at_height(on, out[low, ankle], _SHANK, least)
            out[low, knee] = on

    arms = {"r": (1, 8, 9, 10), "l": (-1, 13, 12, 11)}

    def reach(arm: str, to: Floats) -> None:
        sign, wrist, elbow, shoulder = arms[arm]
        bend = of(arm + "e")
        pole = side * sign * np.cos(bend) - spine * np.sin(bend) - front * 0.5
        out[:, elbow], out[:, wrist] = _limb(out[:, shoulder], to, _UPPER, _FORE, pole)
        low = out[:, wrist, 2] < 0.15  # A hand on the ice.
        if low.any():
            out[low, wrist] = _at_height(out[low, elbow], out[low, wrist], _FORE, 0.15)

    for arm in "rl":
        aside, forth = right2 * of(arm + "wx"), ahead2 * of(arm + "wy")
        reach(arm, base + aside + forth + up * of(arm + "wz"))

    def on_shaft(arm: str, t: Floats, low: float, high: float) -> Floats:
        """The place t under the butt, or the nearest one that the arm reaches."""
        off = out[:, arms[arm][3]] - out[:, 14]
        along = _dot(off, shaft)
        far = ARM**2 - _dot(off, off) + along**2
        far = np.sqrt(np.maximum(far, 0))
        return out[:, 14] + shaft * np.clip(np.clip(t, along - far, along + far), low, high)

    # The stick, from the upper hand to the ice.
    upper, lower = ("l", "r") if hand > 0 else ("r", "l")
    length, grip = (G_STICK, G_GRIP) if goalie else (STICK, GRIP)
    if stick is None:
        top, rest = out[:, arms[upper][1]], length - grip
        dz = np.clip(_soft(of("hz"), 0.0, 0.03) - top[:, 2:], -rest * 0.98, rest * 0.98)
        way = of("yaw") - of("az")
        flat = np.concatenate((np.cos(way), np.sin(way), zero), 1)
        shaft = (flat * np.sqrt(rest**2 - dz**2) + up * dz) / rest
        out[:, 14], out[:, 15] = top - shaft * grip, top + shaft * rest
    else:
        out[:, 14], out[:, 15] = stick[:, 0], stick[:, 1]
        shaft = unit(out[:, 15] - out[:, 14])
        reach(upper, on_shaft(upper, np.full((n, 1), grip), grip, grip + SLIDE))
    blade = unit(shaft * 0.7071 + unit(up - shaft * shaft[:, 2:] + 1e-6) * 0.7071)
    bz = np.maximum(blade[:, 2:], -np.maximum(out[:, 15, 2:] - 0.02, 0) / BLADE)
    level = unit(blade * [1, 1, 0])[:, :2] * np.sqrt(np.maximum(1 - bz**2, 0))
    out[:, 16] = out[:, 15] + np.concatenate((level, bz), 1) * BLADE

    if held is not None and not goalie:
        free = out[:, arms[lower][1]].copy()
        t = np.clip(_dot(free - out[:, 14], shaft), 0.55, 2.6)
        k = held[:, None]
        reach(lower, free * (1 - k) + on_shaft(lower, t, *LOWER) * k)
    return out


def ramp(x: Floats, a: float, b: float) -> Floats:
    """0 under a, 1 over b, smooth between."""
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def beat(speed: Floats) -> Floats:
    """Whole strides, right and left, a second."""
    return 0.55 + 0.030 * np.clip(speed, 0, 32)


def _leg(phase: Floats, on: float = 0.62) -> tuple[Floats, Floats]:
    """How far a foot is pushed out and lifted: on the ice first, then back under them."""
    p = phase % 1
    t, u = np.clip(p / on, 0, 1), np.clip((p - on) / (1 - on), 0, 1)
    out = np.where(p < on, t**1.6, 1 - u * u * (3 - 2 * u))
    return out, np.where(p < on, 0, np.abs(np.sin(np.pi * u)) ** 1.2)


def usual(
    speed: Floats, turn: Floats, brake: Floats, phase: Floats, amp: Floats,
    hand: int, kind: str, back: Floats, yaw: Floats,
) -> Floats:  # fmt: skip
    """The usual stance of every moment.

    Feet a second, radians a second with left positive, feet a second lost each second,
    the place in the stride, 0 gliding to 1 striding, 0 forward to 1 backward.
    """
    out = np.zeros((len(speed), SHAPE))

    def put(**values: Floats | float) -> None:
        for name, value in values.items():
            out[:, AT[name]] = value

    lat = np.clip(speed * turn / _GRAVITY, -0.55, 0.55)
    side = -lat  # They lean into the turn.
    if kind == "goalie":
        put(yaw=yaw, pz=2.25, py=-0.25, lean=0.62, roll=side * 0.4, hy=0.25, re=0.6, le=0.6)
        put(rfx=1.05, lfx=-1.05, rfy=0.05, lfy=0.05, rfz=ANKLE, lfz=ANKLE, rk=0.15, lk=0.15)
        put(rwx=0.95, rwy=0.95, rwz=-1.05, lwx=-1.35, lwy=0.95, lwz=-0.75, az=-0.45)
        return out
    fast = ramp(speed, 3, 22)
    go, away = amp * (1 - back), amp * back
    cross = go * ramp(np.abs(lat), 0.16, 0.34)
    # Positive while the right leg pushes: then they glide on the left one.
    sway = np.cos(2 * np.pi * (phase - 0.22))
    z = 3.02 - 0.34 * fast - 0.10 * go - 0.10 * back * fast
    lean = 0.16 + (0.50 - 0.22 * back) * fast + 0.16 * go
    put(
        yaw=yaw,
        pz=z + 0.05 * go * np.cos(4 * np.pi * (phase - 0.22)),
        px=side * (z - 0.3) * 0.9 - 0.13 * go * sway * (1 - cross),
        py=-0.10 + 0.12 * go - 0.30 * np.clip(brake / 16, 0, 1),
        roll=side * 0.75 + 0.09 * go * sway,
        lean=lean - 0.15 * np.clip(brake / 20, 0, 1),
        twist=0.12 * go * sway + 0.2 * side,
        hy=0.12,
    )
    for f, sign, begun, inner in (("r", 1, 0.0, lat <= 0), ("l", -1, 0.5, lat > 0)):
        p, lift = _leg(phase + begun)
        x, y = sign * (0.18 + 1.27 * p), 0.42 - 1.54 * p
        # A crossover: the outer foot goes over, the inner one pushes under.
        cx = np.where(inner, sign * 0.35 - sign * 1.05 * p, -sign * 0.45 + sign * 1.55 * p)
        cy = np.where(inner, 0.25 - 1.0 * p, 0.50 - 1.05 * p)
        x, y = x * (1 - cross) + cx * cross, y * (1 - cross) + cy * cross
        still = 1 - go - away
        gx, gy = sign * (0.50 + 0.10 * (1 - fast)), 0.12 * sign * hand * fast
        put(**{
            f + "fx": gx * still + x * go + sign * (0.45 + 0.85 * p) * away,
            f + "fy": gy * still + y * go + (0.25 - 0.45 * p) * away,
            f + "fz": ANKLE + (0.42 * go + 0.03 * away) * lift,
            f + "k": 0.16 + 0.35 * go * p + 0.3 * away * p,
        })  # fmt: skip
    upper, lower = ("l", "r") if hand > 0 else ("r", "l")
    put(re=0.55, le=0.55, az=hand * (0.50 + 0.16 * go * sway))
    put(hz=0.02 + 0.10 * go * (1 + hand * sway) / 2)
    put(**{
        upper + "wx": -hand * (0.45 - 0.10 * go),
        upper + "wy": 1.02 + 0.10 * go * np.sin(2 * np.pi * phase),
        upper + "wz": -1.02 + 0.12 * (1 - fast),
        lower + "wx": hand * 0.72,
        lower + "wy": 1.15,
        lower + "wz": -1.32,
    })  # fmt: skip
    if kind == "official":  # Nothing in the hands: the arms swing.
        swing = 0.5 * go * sway
        put(rwx=0.85, lwx=-0.85, rwy=0.35 - swing, lwy=0.35 + swing, rwz=-1.45, lwz=-1.45)
    return out
