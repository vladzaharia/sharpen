"""Places of everybody, ten moments a second, from a replay's maps and the rink's map.

A moment is film time, never a count of pictures. Every path is fitted at once,
over whole arrays. A moment is `s` seen, `w` worked out, `f` filled in, or `-`
a gap that means nothing. A speed comes from what was seen, and from a short gap
behind somebody else, whose places are sure enough.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from math import ceil

import numpy as np
from numpy.typing import NDArray

from ..rinkmap import Floats, Rink
from .form import MAX_AT_ONCE, MAX_IN_MINUTE, MAX_PATHS, MINUTE, RATE, Look, PathMinute

Ints = NDArray[np.int64]
Bools = NDArray[np.bool_]

LOOK = 0.2  # Seconds between two pictures looked at.
_SLOW_LOOK = 4 / 15  # The same at 3.75 looks a second, the slowest the search takes.
WINDOW = 0.6  # The curve takes this much on each side of a moment.
AROUND = 0.7  # What those looks cover, for "seen in 8 of 10".
SEEN = 0.8
NEAR = 0.05  # A picture this close to a moment showed it.
NEXT = 0.31  # Two looks this close together saw what lies between them.
WORKED = 0.8  # Seen moments this far apart work out what lies between.
LOST = 3.0  # Longer than this without a sight of them is not filled.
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
_COVERED = 0.6  # The share of a box behind another from which its place is not used,
_BEHIND = 2.6  # where clear looks at most this many seconds apart are around it.
_SECONDS = 1e6  # Keys that sort by path or piece, then time.
_EPS = 1e-6
_BATCH = 50_000  # Moments fitted at once.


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
    counted: Bools  # Seen, or surely worked out, for enough of the time around to tell a speed.
    files: int
    dropped: int  # Paths left out to keep within the form's limits.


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
    """_fit, a batch of moments at a time, so a long game's peak stays small."""
    got = [
        _fit(keys, times, places, weights, piece[i : i + _BATCH], at[i : i + _BATCH])
        for i in range(0, max(len(at), 1), _BATCH)
    ]
    coef, gain, first, ok = (np.concatenate(v) for v in zip(*got, strict=True))
    return coef, gain, first, ok


def _fit(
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


def _within(owner: Ints, minute: Ints, lo: Ints, hi: Ints, seen: Ints, files: int) -> Bools:
    """Which rows stay: whole paths, the most seen first, while the limits hold."""
    busy = np.zeros(files * MINUTE, np.int64)
    rows = np.zeros(files, np.int64)
    stay = np.zeros(len(owner), bool)
    bounds = np.searchsorted(owner, np.arange(len(seen) + 1)).tolist()
    taken = 0
    for p in np.argsort(-seen, kind="stable").tolist():
        mine = range(bounds[p], bounds[p + 1])
        if (
            mine
            and taken < MAX_PATHS
            and all(
                rows[minute[r]] < MAX_IN_MINUTE and busy[lo[r] : hi[r] + 1].max() < MAX_AT_ONCE
                for r in mine
            )
        ):
            taken += 1
            for r in mine:
                rows[minute[r]] += 1
                busy[lo[r] : hi[r] + 1] += 1
                stay[r] = True
    return stay


def _behind(rows: Floats) -> Bools:
    """The boxes of whoever is half hidden behind another path's box.

    Such a box is off, so the way from the last clear one to the next says more. rows:
    path by path, each in order: time, path, middle, foot, width, height.
    """
    left, foot, wide, high = rows[:, 2] - rows[:, 4] / 2, *rows[:, 3:6].T
    covered = np.zeros(len(rows), bool)
    order = np.argsort(rows[:, 0], kind="stable")
    for look in np.split(order, np.flatnonzero(np.diff(rows[order, 0])) + 1):
        a, b = look[:, None], look
        over = np.minimum(left[a] + wide[a], left[b] + wide[b]) - np.maximum(left[a], left[b])
        # Whoever is in front stands lower in the picture.
        down = foot[a] - np.maximum(foot[a] - high[a], foot[b] - high[b])
        share = np.clip(over, 0, None) * np.clip(down, 0, None) / (wide[a] * high[a])
        covered[look] = ((foot[b] > foot[a]) & (share >= _COVERED)).any(1)
    # Only between two clear looks that are near enough to say where they went.
    keys = rows[:, 1] * _SECONDS + rows[:, 0]
    clear = keys[~covered]
    after = np.searchsorted(clear, keys)
    ends = np.r_[-np.inf, clear, np.inf]
    return covered & (ends[after + 1] - ends[after] <= _BEHIND + _EPS)


def solve(
    looks: list[Look], rink: Rink, seconds: int, blind: Sequence[tuple[float, float]] = ()
) -> Moments:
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
    below = rink.camera.feet(cx, bottom - (1 - _FOOT) * h + _FOOT_PX * rink.camera.tall)
    on = np.isfinite(feet[:, 0])
    _, path = np.unique(ident, return_inverse=True)
    looked, placed = np.bincount(path), np.bincount(path, on)
    keep = on & ((placed >= _MIN_LOOKS) & (placed >= 0.5 * looked))[path]
    whole = ident[keep]  # A half hidden box still counts as a look at them.
    hidden = _behind(rows)
    covered = np.sort(rows[hidden & keep, 1] * _SECONDS + rows[hidden & keep, 0])
    keep &= ~hidden
    blur = np.nan_to_num(np.hypot(below[0] - feet[:, 0], below[1] - feet[:, 1]))[keep]
    t, ident, feet = t[keep], ident[keep].astype(np.int64), feet[keep]
    _, path = np.unique(ident, return_inverse=True)
    mo = np.floor(t * RATE + 0.5).astype(np.int64)

    # A piece ends with its path, at a break of the film and at a jump.
    film = np.sort(np.array([at for at, _ in mapped], float))
    number = np.searchsorted(film[1:][np.diff(film) > _BREAK], t, "right")
    new_path = np.ones(len(t), bool)
    new_path[1:] = np.diff(path) != 0
    step = np.hypot(*np.diff(feet, axis=0).T)
    new_piece = new_path.copy()
    new_piece[1:] |= (np.diff(number) != 0) | (step > TOP * np.diff(t) + _JUMP_FT)
    piece = np.cumsum(new_piece) - 1

    # One row a path and minute, from its first sight to its last.
    head = np.flatnonzero(new_path)
    tail = np.r_[head[1:], len(t)][: len(head)] - 1
    lo, hi = np.maximum(mo[head], 0), np.minimum(mo[tail], seconds * RATE - 1)
    owner, minute = _spread(lo // MINUTE, np.where(lo <= hi, hi // MINUTE + 1, lo // MINUTE))
    lo = np.maximum(lo[owner], minute * MINUTE)
    hi = np.minimum(hi[owner], minute * MINUTE + MINUTE - 1)
    group, m = _spread(lo, hi + 1)
    at = m / RATE

    # The sights of the path before and after each moment.
    seen_key = path * _SECONDS + t
    key = owner[group] * _SECONDS + at
    first, last = head[owner][group], tail[owner][group]
    before = np.clip(np.searchsorted(seen_key, key + _EPS, "right") - 1, first, last)
    after = np.clip(np.searchsorted(seen_key, key - _EPS, "left"), first, last)
    apart = t[after] - t[before]
    near = np.minimum(np.abs(at - t[before]), np.abs(t[after] - at))
    same = piece[before] == piece[after]
    how = np.full(len(m), ord("f"), np.uint8)
    how[same & (apart <= WORKED + _EPS)] = ord("w")
    how[(near <= NEAR + _EPS) | (same & (apart <= NEXT + _EPS))] = ord("s")
    gone = (apart > LOST + _EPS) | (number[before] != number[after])
    how[gone & (near > NEAR + _EPS)] = ord("-")
    # Film this rink's camera did not make: nothing is worked out or filled in there.
    for a, b in blind:
        how[(at >= a) & (at < b)] = ord("-")

    # A minute with nothing but the gap has no row, and the form's limits hold.
    there = np.flatnonzero(np.bincount(group, how != ord("-"), len(lo)) > 0)
    files = ceil(seconds / 60)
    seen = np.searchsorted(whole, ident[head], "right") - np.searchsorted(whole, ident[head])
    stay = there[_within(owner[there], minute[there], lo[there], hi[there], seen, files)]
    dropped = len(np.unique(owner[there])) - len(np.unique(owner[stay]))
    owner, minute, lo, hi = owner[stay], minute[stay], lo[stay], hi[stay]
    kept = np.zeros(len(group), bool)
    kept[_spread(np.searchsorted(group, stay), np.searchsorted(group, stay, "right"))[1]] = True
    m, at, before, after, apart, near, same, how = (
        v[kept] for v in (m, at, before, after, apart, near, same, how)
    )
    group = np.repeat(np.arange(len(lo)), hi + 1 - lo)
    start = np.r_[0, np.cumsum(hi + 1 - lo)]
    mine = piece[np.where(at - t[before] <= t[after] - at, before, after)]

    # Samples to fit: the looks, and lighter ones in each hole of a piece.
    dt = np.diff(t)
    # The holes that hidden boxes left, short enough to be sure and no further than anybody
    # skates, in which most of the looks were such boxes.
    hid = np.diff(np.searchsorted(covered, ident * _SECONDS + t))  # At most one a look.
    pictures = np.sort(film)
    looked = np.searchsorted(pictures, t[1:] - 1e-3) - np.searchsorted(pictures, t[:-1] + 1e-3)
    behind = (np.diff(piece) == 0) & (dt <= WORKED + _EPS) & (step <= TOP * dt)
    behind &= 2 * hid > looked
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
    # What one look covers: more where the search had slowed down.
    stamps = np.unique(film)
    steps = np.diff(stamps)
    step_at = np.minimum(np.r_[np.inf, steps], np.r_[steps, np.inf])
    slow = (step_at > LOOK + 0.02) & (step_at < NEXT)
    wide = np.where(slow, _SLOW_LOOK, LOOK)[np.searchsorted(stamps, t)]
    a, b = _near(seen_at, mine * _SECONDS + at, AROUND + _SLOW_LOOK / 2)
    cover = np.zeros(len(m))
    for k in range(0, len(m), _BATCH):
        part_at = at[k : k + _BATCH]
        which, i = _spread(a[k : k + _BATCH], b[k : k + _BATCH])
        each = np.minimum(t[i] + wide[i] / 2, part_at[which] + AROUND) - np.maximum(
            t[i] - wide[i] / 2, part_at[which] - AROUND
        )
        cover[k : k + _BATCH] = np.bincount(which, np.clip(each, 0, wide[i]), len(part_at))
    # A sure gap covers its time as the looks beside it do.
    g = np.flatnonzero(behind)
    from_, to = t[g] + wide[g] / 2, t[g + 1] - wide[g + 1] / 2
    ends = piece[g] * _SECONDS
    a = np.searchsorted(ends + to, mine * _SECONDS + at - AROUND, "right")
    b = np.searchsorted(ends + from_, mine * _SECONDS + at + AROUND, "left")
    which, i = _spread(a, np.maximum(a, b))
    each = np.minimum(to[i], at[which] + AROUND) - np.maximum(from_[i], at[which] - AROUND)
    cover += np.bincount(which, np.clip(each, 0, None), len(m))
    cover /= 2 * AROUND

    errors = {k: 1.0 if e is None else e for k, e in rink.errors.items()}
    paint = np.where(np.abs(place[:, 0]) < _MIDDLE_FT, errors["middle"], errors["ends"])
    soft = blur[before] + part * (blur[after] - blur[before])
    lost = how == ord("-")
    off = np.sqrt((_TWO_OF_THREE * paint) ** 2 + soft**2 + (1.5 * shake * gain[:, 0]) ** 2)
    off += np.where(how == ord("w"), 1.5 * apart**2, 0)
    off += np.where(how == ord("f"), 1.5 + 6 * near, 0)

    return Moments(
        ids=ident[head][owner],
        minute=minute,
        first=lo % MINUTE,
        start=start,
        x=place[:, 0],
        y=place[:, 1],
        how=how,
        off=np.where(lost, 0, off),
        vx=coef[:, 1, 0],
        vy=coef[:, 1, 1],
        ax=2 * coef[:, 2, 0],
        ay=2 * coef[:, 2, 1],
        speed_gain=gain[:, 1],
        accel_gain=2 * gain[:, 2],
        shake=shake,
        counted=fitted & ~lost & (cover >= SEEN - 1e-6),
        files=files,
        dropped=dropped,
    )


def place_rows(moments: Moments, rink: Rink) -> list[list[PathMinute]]:
    """Tenths of a foot from the left end and the near boards, as steps."""
    start = moments.start

    # A gap has no place: its steps are 0, so it holds the row's last one.
    real = moments.how != ord("-")
    held = np.maximum.accumulate(np.where(real, np.arange(len(real)), -1))
    held = np.where(held >= np.repeat(start[:-1], np.diff(start)), held, -1)

    def steps(v: Floats, size: float) -> list[int]:
        whole = np.clip(np.rint((v + size / 2) * 10), -500, round(size * 10) + 500).astype(np.int64)
        whole = np.where(held >= 0, whole[held], 0)
        out = np.diff(whole, prepend=0)
        out[start[:-1]] = whole[start[:-1]]
        return out.tolist()

    x, y = steps(moments.x, rink.sheet.length), steps(moments.y, rink.sheet.width)
    off = np.where(real, np.clip(np.rint(moments.off * 10), 1, 999), 0).astype(np.int64).tolist()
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
