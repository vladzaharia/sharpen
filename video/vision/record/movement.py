"""Speed and speeding up, from the same curve as the places.

Both are null unless the path was seen in 8 of 10 looks around the moment, and
where the curve says faster than anybody skates.
"""

from __future__ import annotations

from typing import TypedDict

import numpy as np

from ..rinkmap import Floats, Rink
from .make import TOP, Bools, Look, Moments, solve

# The names of vision/record/form.py. Once it is merged, import them instead.
MoveMinute = TypedDict(
    "MoveMinute",
    {
        "id": int,
        "from": int,
        "speed": list[int | None],
        "speedOff": list[int | None],
        "accel": list[int | None],
        "accelOff": list[int | None],
    },
)

_HARDEST = 60.0  # Feet a second each second: the most the form holds.


def _tenths(v: Floats, known: Bools, low: int, high: int) -> list[int | None]:
    whole = np.clip(np.rint(v * 10), low, high).astype(np.int64)
    return np.where(known, whole.astype(object), None).tolist()


def move_rows(moments: Moments) -> list[list[MoveMinute]]:
    speed = np.hypot(moments.vx, moments.vy)
    # Along the way they go; minus is braking.
    accel = (moments.vx * moments.ax + moments.vy * moments.ay) / np.maximum(speed, 1)
    known = moments.counted & (speed <= TOP)
    pushed = known & (np.abs(accel) <= _HARDEST)
    lists = (
        _tenths(speed, known, 0, 400),
        _tenths(1.5 * moments.shake * moments.speed_gain, known, 1, 999),
        _tenths(accel, pushed, -600, 600),
        _tenths(moments.shake * moments.accel_gain, pushed, 1, 999),
    )
    out: list[list[MoveMinute]] = [[] for _ in range(moments.files)]
    bounds = moments.start.tolist()
    for ident, minute, first, a, b in zip(
        moments.ids.tolist(),
        moments.minute.tolist(),
        moments.first.tolist(),
        bounds,
        bounds[1:],
    ):
        v, v_off, c, c_off = (some[a:b] for some in lists)
        out[minute].append(
            {"id": ident, "from": first, "speed": v, "speedOff": v_off, "accel": c, "accelOff": c_off}
        )
    return out


def movement(looks: list[Look], rink: Rink, seconds: int) -> list[list[MoveMinute]]:
    return move_rows(solve(looks, rink, seconds))
