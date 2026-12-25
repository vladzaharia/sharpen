"""Places of everybody, ten moments a second, from a replay's maps and the rink's map.

A moment is film time, never a count of pictures. Every path is fitted at once,
over whole arrays. A moment is `s` seen, `w` worked out or `f` filled in, and
only what was seen carries a speed.
"""

from __future__ import annotations

from dataclasses import dataclass
from math import ceil
from typing import TypedDict

import numpy as np
from numpy.typing import NDArray

from ..rinkmap import Floats, Rink

# The names of vision/record/form.py. Once it is merged, import them instead.
Look = tuple[float, "list[list[int | None]] | None"]  # seconds, spots of the map


PathMinute = TypedDict(
    "PathMinute",
    {"id": int, "from": int, "x": list[int], "y": list[int], "how": str, "off": list[int]},
)


Ints = NDArray[np.int64]
Bools = NDArray[np.bool_]

RATE, MINUTE = 10, 600  # Moments a second and a file.
LOOK = 0.2  # Seconds between two pictures looked at.
WINDOW = 0.6  # The curve takes this much on each side of a moment.
AROUND = 0.7  # What those looks cover, for "seen in 8 of 10".
SEEN = 0.8
WORKED = 8  # Moments: seen ones this far apart work out what lies between.
TOP = 32.0  # Feet a second nobody skates faster than.
_BREAK = 2.0  # Seconds without any looked-at picture: a break of the film.
_JUMP_FT = 4.0  # A path cannot move this much beyond top speed between two looks.
_MIN_LOOKS = 3
_FILL_WEIGHT = 0.3
_FOOT_PX = 5.0  # How many pixels the box's foot may be beside the skates.
_FOOT = 0.979  # As rinkmap.place_boxes: the skates' share of the box.
_TWO_OF_THREE = 1.26  # From the middle error to the one two of three lie within.
_MIDDLE_FT = 30.0
_SHAKE, _SHAKE_UNKNOWN, _SHAKE_SPAN = 0.15, 0.4, 2.0
_IDS, _SECONDS = 1 << 32, 1e6  # Keys that sort by path or piece, then time.


@dataclass(frozen=True, slots=True)
class Moments:
    """One row a moment, grouped by path and minute. Feet from the center dot."""

    ids: Ints  # One a group, as are minute, first and start.
    minute: Ints
    first: Ints  # The group's first moment within its minute.
    start: Ints  # Where each group begins in the rows, and where the last ends.
    x: Floats
    y: Floats
    how: NDArray[np.uint8]
    off: Floats
    vx: Floats
    vy: Floats
    ax: Floats
    ay: Floats
    speed_gain: Floats  # How many times one look's error the curve's slope is off.
    accel_gain: Floats
    shake: Floats  # Feet a place shakes from look to look, one direction.
    counted: Bools  # Seen in enough of the looks around for speed to be told.
    files: int


def _spread(lo: Ints, hi: Ints) -> tuple[Ints, Ints]:
    """Every index of every range lo to hi, and which range it came from."""
    n = hi - lo
    which = np.repeat(np.arange(len(lo)), n)
    return which, np.arange(n.sum()) + np.repeat(lo - (np.cumsum(n) - n), n)


def _near(keys: Floats, at: Floats, reach: float) -> tuple[Ints, Ints]:
    return (
        np.searchsorted(keys, at - reach, "left"),
        np.searchsorted(keys, at + reach, "right"),
    )


def _curve(
    keys: Floats, times: Floats, places: Floats, weights: Floats, piece: Ints, at: Floats
) -> tuple[Floats, Floats, Floats, Bools]:
    """Second degree through the samples within reach of each moment asked for.

    Gives the three coefficients of x and y, how many times one look's error each
    is off, the first diagonal of the inverse, and where there was enough to fit.
    """
    lo, hi = _near(keys, piece * _SECONDS + at, WINDOW + 0.03)
    which, i = _spread(lo, hi)
    d, w2 = times[i] - at[which], weights[i] ** 2

    def add(v: Floats) -> Floats:
        return np.bincount(which, v, len(at))

    powers = [np.ones_like(d), d, d * d, d * d * d, d * d * d * d]
    plain = np.stack([add(w2 * p) for p in powers], 1)
    twice = np.stack([add(w2 * w2 * p) for p in powers], 1)
    right = np.stack([add(w2 * p * places[i, c]) for p in powers[:3] for c in (0, 1)], 1)
    ok = hi - lo >= 4
    hankel = np.add.outer(np.arange(3), np.arange(3))
    inverse = np.linalg.inv(plain[ok][:, hankel])
    coef, gain, first = np.zeros((len(at), 3, 2)), np.ones((len(at), 3)), np.zeros(len(at))
    coef[ok] = inverse @ right[ok].reshape(-1, 3, 2)
    spread = inverse @ twice[ok][:, hankel] @ inverse
    gain[ok] = np.sqrt(np.maximum(np.diagonal(spread, axis1=1, axis2=2), 0))
    first[ok] = inverse[:, 0, 0]
    return coef, gain, first, ok


def solve(looks: list[Look], rink: Rink, seconds: int) -> Moments:
    mapped = [(at, spots) for at, spots in looks if spots is not None]
    rows = np.array(
        [(at, *spot[:5]) for at, spots in mapped for spot in spots], float
    ).reshape(-1, 6)
    rows = rows[np.lexsort((rows[:, 0], rows[:, 1]))]
    if len(rows):
        again = (np.diff(rows[:, 1]) == 0) & (np.diff(rows[:, 0]) < 1e-3)
        rows = rows[np.r_[True, ~again]]
    t, ident, cx, bottom, w, h = rows.T
    feet = np.stack(rink.place_boxes(np.stack([cx - w / 2, bottom - h, w, h], 1)), 1)  # type: ignore[arg-type]
    below = rink.camera.feet(cx, bottom - (1 - _FOOT) * h + _FOOT_PX)
    on = np.isfinite(feet[:, 0])
    _, path = np.unique(ident, return_inverse=True)
    looked, placed = np.bincount(path), np.bincount(path, on)
    keep = on & ((placed >= _MIN_LOOKS) & (placed >= 0.5 * looked))[path]
    blur = np.nan_to_num(np.hypot(below[0] - feet[:, 0], below[1] - feet[:, 1]))[keep]
    t, ident, feet = t[keep], ident[keep].astype(np.int64), feet[keep]
    _, path = np.unique(ident, return_inverse=True)
    mo = np.floor(t * RATE + 0.5).astype(np.int64)

    # A run ends with its path or at a break of the film, a piece also at a jump.
    film = np.sort(np.array([at for at, _ in mapped], float))
    number = np.searchsorted(film[1:][np.diff(film) > _BREAK], t, "right")
    new_run = np.ones(len(t), bool)
    new_run[1:] = (np.diff(path) != 0) | (np.diff(number) != 0)
    new_piece = new_run.copy()
    step = np.hypot(*np.diff(feet, axis=0).T)
    new_piece[1:] |= step > TOP * np.diff(t) + _JUMP_FT
    piece = np.cumsum(new_piece) - 1

    # Runs cut at the minutes; one path has one row a minute.
    head = np.flatnonzero(new_run)
    tail = np.r_[head[1:], len(t)][: len(head)] - 1
    lo, hi = np.maximum(mo[head], 0), np.minimum(mo[tail], seconds * RATE - 1)
    head, lo, hi = head[lo <= hi], lo[lo <= hi], hi[lo <= hi]
    run, minute = _spread(lo // MINUTE, hi // MINUTE + 1)
    lo = np.maximum(lo[run], minute * MINUTE)
    hi = np.minimum(hi[run], minute * MINUTE + MINUTE - 1)
    owner = path[head][run]
    new_group = np.ones(len(run), bool)
    new_group[1:] = (np.diff(owner) != 0) | (np.diff(minute) != 0)
    g = np.flatnonzero(new_group)
    g_end = np.r_[g[1:], len(run)][: len(g)] - 1
    group, m = _spread(lo[g], hi[g_end] + 1)
    start = np.r_[0, np.cumsum(hi[g_end] + 1 - lo[g])]

    # The seen moments before and after each moment.
    seen_key = path * _IDS + mo
    key = owner[g][group] * _IDS + m
    before = np.searchsorted(seen_key, key, "right") - 1
    after = np.searchsorted(seen_key, key, "left")
    gap = mo[after] - mo[before]
    near = np.minimum(m - mo[before], mo[after] - m) / RATE
    same = piece[before] == piece[after]
    how = np.full(len(m), ord("f"), np.uint8)
    how[same & (gap <= WORKED)] = ord("w")
    how[seen_key[after] == key] = ord("s")
    mine = piece[np.where(m - mo[before] <= mo[after] - m, before, after)]
    at = m / RATE

    # Samples to fit: the looks, and lighter ones in each hole of a piece.
    dt = np.diff(t)
    holes = np.where(np.diff(piece) == 0, np.maximum(np.rint(dt / LOOK) - 1, 0), 0).astype(np.int64)
    left, k = _spread(np.zeros_like(holes), holes)
    share = (k + 1) / (holes[left] + 1)
    s_t = np.r_[t, t[left] + share * dt[left]]
    s_feet = np.r_[feet, feet[left] + share[:, None] * (feet[left + 1] - feet[left])]
    s_piece = np.r_[piece, piece[left]]
    s_weight = np.r_[np.ones(len(t)), np.full(len(left), _FILL_WEIGHT)]
    order = np.lexsort((s_t, s_piece))
    samples = (
        (s_piece * _SECONDS + s_t)[order],
        s_t[order],
        s_feet[order],
        s_weight[order],
    )

    coef, gain, _, ok = _curve(*samples, mine, at)
    part = np.clip((at - t[before]) / np.maximum(t[after] - t[before], 1e-9), 0, 1)
    straight = feet[before] + part[:, None] * (feet[after] - feet[before])
    fitted = same & ok
    place = np.where(fitted[:, None], coef[:, 0], straight)
    gain = np.where(fitted[:, None], gain, 1.0)

    # How much the looks shake: what the curve leaves over, around each moment.
    own, _, lever, own_ok = _curve(*samples, piece, t)
    left_over = np.where(own_ok, ((feet - own[:, 0]) ** 2).sum(1), 0)
    free = np.where(own_ok, np.clip(1 - lever, 0, 1), 0)
    seen_at = piece * _SECONDS + t
    a, b = _near(seen_at, mine * _SECONDS + at, _SHAKE_SPAN)
    total = [np.r_[0, np.cumsum(v)] for v in (left_over, free)]
    squares, degrees = (v[b] - v[a] for v in total)
    shake = np.where(
        degrees >= 1,
        np.sqrt(np.maximum(squares, 0) / np.maximum(degrees, 1) / 2),
        _SHAKE_UNKNOWN,
    )
    shake = np.maximum(shake, _SHAKE)

    # Seen in 8 of 10: how much of the time around the moment the looks cover.
    a, b = _near(seen_at, mine * _SECONDS + at, AROUND + LOOK / 2)
    which, i = _spread(a, b)
    cover = np.minimum(t[i] + LOOK / 2, at[which] + AROUND) - np.maximum(
        t[i] - LOOK / 2, at[which] - AROUND
    )
    cover = np.bincount(which, np.clip(cover, 0, LOOK), len(m)) / (2 * AROUND)

    errors = {k: 1.0 if e is None else e for k, e in rink.errors.items()}
    paint = np.where(np.abs(place[:, 0]) < _MIDDLE_FT, errors["middle"], errors["ends"])
    soft = blur[before] + part * (blur[after] - blur[before])
    off = np.sqrt((_TWO_OF_THREE * paint) ** 2 + soft**2 + (1.5 * shake * gain[:, 0]) ** 2)
    off += np.where(how == ord("w"), 1.5 * (gap / RATE) ** 2, 0)
    off += np.where(how == ord("f"), 1.5 + 6 * near, 0)

    return Moments(
        ids=ident[head][run][g],
        minute=minute[g],
        first=lo[g] % MINUTE,
        start=start,
        x=place[:, 0],
        y=place[:, 1],
        how=how,
        off=off,
        vx=coef[:, 1, 0],
        vy=coef[:, 1, 1],
        ax=2 * coef[:, 2, 0],
        ay=2 * coef[:, 2, 1],
        speed_gain=gain[:, 1],
        accel_gain=2 * gain[:, 2],
        shake=shake,
        counted=fitted & (cover >= SEEN - 1e-6),
        files=ceil(seconds / 60),
    )


def place_rows(moments: Moments, rink: Rink) -> list[list[PathMinute]]:
    """Tenths of a foot from the left end and the near boards, as steps."""
    start = moments.start

    def steps(v: Floats, size: float) -> list[int]:
        whole = np.clip(np.rint((v + size / 2) * 10), -500, round(size * 10) + 500).astype(np.int64)
        out = np.diff(whole, prepend=0)
        out[start[:-1]] = whole[start[:-1]]
        return out.tolist()

    x, y = steps(moments.x, rink.sheet.length), steps(moments.y, rink.sheet.width)
    off = np.clip(np.rint(moments.off * 10), 1, 999).astype(np.int64).tolist()
    how = moments.how.tobytes().decode()
    out: list[list[PathMinute]] = [[] for _ in range(moments.files)]
    bounds = start.tolist()
    for ident, minute, first, a, b in zip(
        moments.ids.tolist(),
        moments.minute.tolist(),
        moments.first.tolist(),
        bounds,
        bounds[1:],
    ):
        out[minute].append(
            {"id": ident, "from": first, "x": x[a:b], "y": y[a:b], "how": how[a:b], "off": off[a:b]}
        )
    return out


def places(looks: list[Look], rink: Rink, seconds: int) -> list[list[PathMinute]]:
    return place_rows(solve(looks, rink, seconds), rink)
