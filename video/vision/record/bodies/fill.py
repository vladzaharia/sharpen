"""A stance in space for every moment of one path.

All its moments are found at once: near what was seen, on the straight line between
two looks, near the usual stance for that speed, turn and beat, and changing no faster
than a body does. Where nothing was seen the last two decide. How tall somebody looks
on film is worked out on the way, so that a short player is not taken for a crouching
one, and dropped: what comes out has the usual size.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import NamedTuple

import numpy as np

from vision.record.bodies.join import NEVER, RATE, Seen, near, spread, straight
from vision.record.bodies.space import (
    ARM,
    AT,
    G_GRIP,
    G_STICK,
    GRIP,
    HEEL,
    LOWER,
    NAMES,
    SHAPE,
    SLIDE,
    STICK,
    TOE,
    Bools,
    Floats,
    beat,
    figure,
    film,
    ramp,
    unit,
    usual,
)
from vision.record.body import ANKLE
from vision.rinkmap import Camera

# How far each number of a stance usually is from the usual one, and for how long, in
# seconds. Chosen on drawn and public motion (run/fill/src/exam.py), no film of ours.
_USUALLY = {
    "yaw": (0.45, 1.0),
    "px": (0.25, 0.5),
    "py": (0.35, 0.6),
    "pz": (0.30, 0.8),
    "roll": (0.18, 0.5),
    "lean": (0.30, 0.8),
    "twist": (0.35, 0.6),
    "hx": (0.45, 0.7),
    "hy": (0.30, 0.7),
    "rfx": (0.45, 0.30),
    "rfy": (0.55, 0.30),
    "rfz": (0.16, 0.15),
    "lfx": (0.45, 0.30),
    "lfy": (0.55, 0.30),
    "lfz": (0.16, 0.15),
    "rk": (0.25, 0.4),
    "lk": (0.25, 0.4),
    "re": (0.45, 0.6),
    "le": (0.45, 0.6),
    "rwx": (0.45, 0.5),
    "rwy": (0.40, 0.5),
    "rwz": (0.40, 0.5),
    "lwx": (0.45, 0.5),
    "lwy": (0.40, 0.5),
    "lwz": (0.40, 0.5),
    "az": (0.70, 0.6),
    "hz": (0.45, 0.25),
}
# Two more: how far the skates stand from the record's spot, away from the camera and
# to the side. The spot is from the foot of a box, and a pad, a shadow or somebody in
# front moves that foot by feet along the way the camera looks, and hardly to the side.
# So a spot may be far off along the sight, but only by as much as holds for seconds:
# what a second of looks says may be the points of somebody else, nearer or farther.
_ALL = SHAPE + 2
_FAR = np.array([*(_USUALLY[name][0] for name in NAMES), 0.55, 0.55])
_FIRST = 2.5  # Feet along the sight, before it is known what holds.
_HOLD = 4.0  # Seconds before and after, in which it must be so for most looks.
_REACH = 5.5  # Feet: the record holds no point beyond seven.
_MOMENT = 1.2  # Feet, that a moment may differ from it.
_LONG = 1.5 * np.array([*(_USUALLY[name][1] for name in NAMES), 1.5, 1.5])
_SMOOTH = 0.25  # Seconds.
_HEAD_FT = 0.31 * 3.28084  # A head: errors on film are measured in it.
_WINDOW, _OVER = 900, 40  # Moments solved at once, and beyond both ends.
_SIZES = np.array([0.90, 0.94, 0.98, 1.02, 1.06, 1.10])
_TIPS = np.radians(np.arange(-60, 61, 3))
_READ = 6  # A look that found this many of the 14 points read the body.
_ICE = 0.1  # Feet: the heel of a blade that is down.
_AWAY = 4.0  # Feet: from the body's own blade to the one that was seen, or it is not theirs.
_PART = 0.35, 1.9  # Of the stick that was seen, from its heel: where the butt may lie.
_KEEPS = 0.6  # Seconds from a look, in which the stick goes back to the body's own.
_ON = 0.1  # Feet: a hand this far from the shaft is on it.
_UNSURE = 0.4  # At most, for a stick that was seen where the body cannot hold it.

# The chance that a point that was not seen lies within half a head, learned from the
# errors on drawn and public motion (run/fill/src/sure.py), no film of ours. A row for
# each of ankles, knees, hips, neck, head, wrists, elbows, shoulders, butt, heel, toe.
_CHANCES = json.loads(Path(__file__).with_name("chances.json").read_text())
_ENDS, _BETWEEN = np.array(_CHANCES["ends"]), np.array(_CHANCES["between"])
# The row of each of the record's 20 marks. A skate's way counts as an ankle.
_ROWS = (*(0, 1, 2, 2, 1, 0, 3, 4, 5, 6, 7, 7, 6, 5), *(0, 0, 4), *(8, 9, 10))


class Body(NamedTuple):
    """One path's stances, n moments. Marks are the record's 20."""

    points: Floats  # n x 17 x 3: feet on the rink.
    turns: Floats  # n x 3: right skate, left skate, head. Radians on the rink.
    tips: Floats  # n x 3: the same, up from level.
    stick: bool
    chance: Floats  # n x 20: of what was seen. 0 where nothing was.
    worked: Bools  # n x 20: between two looks at most 0.8 s apart.
    likely: Floats  # n x 20: the chance of every mark.


def _wrap(angle: Floats) -> Floats:
    return (angle + np.pi) % (2 * np.pi) - np.pi


def _smooth(values: Floats, sigma: float, *, held: bool = True) -> Floats:
    """A bell curve over the values. Past both ends they are held, or nothing."""
    reach = int(4 * sigma + 0.5)
    bell = np.exp(-0.5 * (np.arange(-reach, reach + 1) / sigma) ** 2)
    padded = np.pad(values, reach, mode="edge" if held else "constant")
    return np.convolve(padded, bell / bell.sum(), "valid")


def _motion(spots: Floats) -> tuple[Floats, Floats, Floats, Floats]:
    """Speed, the way they go, turn and braking. Where they hardly move the way is held."""
    if len(spots) <= 5:
        zero = np.zeros(len(spots))
        return zero, zero, zero, zero
    vx, vy = (np.gradient(_smooth(v, 2.0)) * RATE for v in spots.T)
    speed = np.hypot(vx, vy)
    w, way = np.clip(speed / 4, 0.02, 1) ** 2, np.arctan2(vy, vx)
    way = np.unwrap(np.arctan2(_smooth(w * np.sin(way), 3), _smooth(w * np.cos(way), 3)))
    turn = np.clip(np.gradient(way) * RATE, -3, 3) * ramp(speed, 2, 6)
    return speed, way, turn, -_smooth(np.gradient(speed) * RATE, 1.5)


def _striding(speed: Floats, brake: Floats) -> Floats:
    """How much of a stride somebody at this speed usually makes."""
    return ramp(speed, 7, 14) * np.clip(0.42 - 0.07 * brake, 0, 1)


def _spread_all(rest: Floats, ok: Bools) -> Floats:
    """How the looks differ from the usual stance, fading with the time to them."""
    away = np.minimum(*near(ok))[:, None] / RATE
    lines = np.stack([spread(rest[:, k], ok) for k in range(rest.shape[1])], 1)
    return lines * np.exp(-((away / _LONG) ** 2))


def _banded(own: Floats, right: Floats, one: Floats, two: Floats) -> Floats:
    """Solves for all moments. one and two tie each number to the next moment's and the
    one's after that, and nothing else. Two moments at a time, so that each step only
    meets the next.
    """
    n, q = right.shape
    if n % 2:
        own = np.concatenate((own, np.eye(q)[None]))
        right, one, two = (np.concatenate((v, np.zeros((1, q)))) for v in (right, one, two))
    turn = np.arange(q)
    held: list[tuple[Floats, Floats]] = []
    down, top = np.zeros((2 * q, 2 * q)), np.zeros(2 * q)
    for i in range(0, len(right), 2):
        block = np.zeros((2 * q, 2 * q))
        block[:q, :q], block[q:, q:] = own[i], own[i + 1]
        block[turn, turn + q] = block[turn + q, turn] = one[i]
        over = np.zeros((2 * q, 2 * q))
        over[turn, turn] = two[i]
        over[turn + q, turn], over[turn + q, turn + q] = one[i + 1], two[i + 1]
        value = np.concatenate((right[i], right[i + 1])) - top
        got = np.linalg.solve(block - down, np.column_stack((over, value)))
        held.append((got[:, :-1], got[:, -1]))
        after = two[i][:, None] * got[:q] + one[i + 1][:, None] * got[q:]
        after = np.concatenate((after, two[i + 1][:, None] * got[q:]))
        down, top = after[:, :-1], after[:, -1]
    out = np.zeros((len(right), q))
    last = np.zeros(2 * q)
    for i in range(len(held) - 1, -1, -1):
        ahead, value = held[i]
        last = value - ahead @ last
        out[2 * i], out[2 * i + 1] = last[:q], last[q:]
    return out[:n]


class _Path:
    """The stances of one path while they are found."""

    def __init__(self, seen: Seen, camera: Camera, middle: tuple[float, float]) -> None:
        self.seen, self.camera, self.n = seen, camera, len(seen.spots)
        self.goalie, self.stick = seen.kind == "goalie", seen.kind != "official"
        self.speed, self.way, turn, brake = _motion(seen.spots)
        self.turn, self.brake = 0.4 * turn, 0.4 * brake
        self.read = (seen.chance[:, :14] > 0).sum(1) >= _READ
        self.size, self.off = 1.0, np.zeros(self.n)
        away = unit(seen.spots - (camera.x, camera.y))
        self.sight = np.stack((away, np.stack((-away[:, 1], away[:, 0]), 1)), 1)
        self._face(middle)
        self.hand = self._hand()
        self.upper, self.lower = (13, 8) if self.hand > 0 else (8, 13)
        self._solve()

    def _face(self, middle: tuple[float, float]) -> None:
        """Which way the hips point and whether they go backward, from the chest."""
        spots, n = self.seen.spots, self.n
        free = self.way.copy()
        if self.speed.max() < 3:
            x, y = spots.mean(0)
            free[:] = np.arctan2(middle[1] - y, middle[0] - x)
        if self.goalie:
            free = np.where(spots[:, 0] < middle[0], 0.0, np.pi)
        face = self.seen.ways[:, 0]
        ok = (self.seen.way_chance[:, 0] > 0) & self.read
        self.back, self.yaw = np.zeros(n), free
        if ok.any():
            i = np.flatnonzero(ok)
            d = np.zeros(len(i))
            for run in np.split(np.arange(len(i)), np.flatnonzero(np.diff(i) > 8) + 1):
                z = np.exp(1j * face[i[run]])  # Single looks turned round are turned back.
                for k, r in enumerate(run):
                    d[r] = np.angle(z[max(0, k - 5) : k + 6].sum())
            d = _wrap(d - free[i])
            away = np.zeros(n)
            away[i] = np.abs(d) > 2.0
            self.back = _smooth((spread(away, ok) > 0.5).astype(float), 3.5)
            base = free + np.pi * self.back
            rest = np.zeros(n)
            rest[i] = _wrap(free[i] + d - base[i])
            fade = np.exp(-((np.minimum(*near(ok)) / RATE / 4.0) ** 2))
            self.yaw = base + spread(rest, ok) * fade
        for _ in range(12):  # Nobody turns faster than about 5 radians a second.
            fast = np.abs(np.diff(self.yaw)) > 0.5
            if not fast.any():
                break
            there = _smooth(np.r_[fast, False].astype(float), 3) > 0.02
            self.yaw = np.where(there, _smooth(self.yaw, 2.5), self.yaw)

    def _hand(self) -> int:
        """1 with the blade on the right, -1 on the left: by vote of all looks."""
        if self.goalie:
            return -1
        points, chance, vote = self.seen.points, self.seen.chance, 0.0
        k = (chance[:, 15] > 0) & self.read
        if k.any():
            blade = np.stack(self.camera.feet(*points[k, 15].T), 1) - self.seen.spots[k]
            right = np.stack((np.sin(self.yaw[k]), -np.cos(self.yaw[k])), 1)
            vote += np.clip(np.nan_to_num((blade * right).sum(1)), -2, 2).sum()
        k = self.read & (chance[:, 8] > 0) & (chance[:, 13] > 0)
        lower = np.clip((points[k, 8, 1] - points[k, 13, 1]) / 14, -1, 1).round(1)
        return 1 if vote + 0.35 * np.sign(lower).sum() > 0 else -1

    def _usual(self, phase: Floats, amp: Floats) -> Floats:
        back = np.clip(self.back, 0, 1)
        stance = usual(
            self.speed, self.turn, self.brake, phase, amp,
            self.hand, self.seen.kind, back, self.yaw,
        )  # fmt: skip
        return np.column_stack((stance, self.off, np.zeros(self.n)))

    def _holds(self, off: Floats) -> Floats:
        """How far along the sight they stand from the spot for seconds, not for a look."""
        i = np.flatnonzero(self.read)
        at = np.arange(0, self.n + RATE, RATE)
        out = np.zeros(len(at))
        for k, (a, b) in enumerate(np.searchsorted(i, (at - _HOLD * RATE, at + _HOLD * RATE)).T):
            if b > a:
                known = ramp(np.array(2.0 * (b - a) / RATE), 1, 3)  # Two moments a look.
                out[k] = np.median(off[i[a:b]]) * known
        out = np.clip(out, -_REACH, _REACH)
        return _smooth(np.interp(np.arange(self.n), at, out), RATE)

    def _stand(self, c: Floats, part: slice) -> Floats:
        """Where they stand on the ice."""
        times = len(c) // len(self.speed[part])
        off = np.einsum("nk,nkd->nd", c[:, SHAPE:], np.tile(self.sight[part], (times, 1, 1)))
        return np.tile(self.seen.spots[part], (times, 1)) + off

    def _points(self, c: Floats, part: slice, size: float) -> Floats:
        """The figures of these moments, as large as they look on film."""
        spots = self._stand(c, part)
        level = np.column_stack((spots, np.zeros(len(spots))))[:, None]
        return level + (figure(c[:, :SHAPE], spots, self.hand, self.goalie) - level) * size

    def _miss(self, c: Floats, part: slice, weights: Floats) -> Floats:
        """Everything that should be near nothing, one row a moment."""
        points = self._points(c, part, self.size)
        times = len(c) // len(weights)
        want = np.tile(self.want[part], (times, 1, 1))
        apart = (film(self.camera, points) - want) * np.tile(weights, (times, 1))[..., None]
        # One skate is on the ice.
        down = 6 * (np.minimum(points[:, 0, 2:], points[:, 5, 2:]) - ANKLE * self.size)
        out = [apart.reshape(len(c), -1), down]
        if self.stick and not self.goalie:  # The lower hand is near the shaft.
            q = self._off_shaft(points, self.lower) / 0.3
            m = np.linalg.norm(q, axis=1, keepdims=True)
            out.append(q / np.sqrt(1 + (m / 2) ** 2))
        return np.concatenate(out, 1)

    def _off_shaft(self, points: Floats, wrist: int) -> Floats:
        return np.cross(points[:, wrist] - points[:, 14], unit(points[:, 15] - points[:, 14]))

    def _solve(self) -> None:
        seen, camera, n = self.seen, self.camera, self.n
        apart = np.hypot(seen.spots[:, 0] - camera.x, seen.spots[:, 1] - camera.y)
        pixel = camera.covers(seen.spots[:, 0], seen.spots[:, 1], 3.0)
        self.head = _HEAD_FT / (pixel * np.hypot(apart, 3.0 - camera.height))
        off = np.sqrt(0.125 / -np.log(1 - np.clip(seen.chance, 0.02, 0.97)))
        weights = np.where(seen.chance > 0, 1 / (off * self.head[:, None]), 0)
        weights[:, 16] = 0  # The toe follows from the shaft.
        weights[:, 14] *= 0.6
        self.want = np.where(seen.chance[..., None] > 0, seen.points, 0)
        self._lines(weights)
        self.weights = weights

        k, style = self.read, np.zeros(_ALL)
        loose = _FAR.copy()
        loose[SHAPE] = _FIRST
        phase, amp = np.zeros(n), np.zeros(n)
        c = np.zeros((n, _ALL))
        for turn in range(3):
            mean = self._usual(phase, amp) + style
            c = np.where(k[:, None], c, mean + _spread_all(c - mean, k)) if turn else mean
            c = self._newton(c, mean, 5 if turn else 7, _FAR if turn else loose)
            if turn < 2:
                self.off = self._holds(c[:, SHAPE])
                c[:, SHAPE] = self.off
                if not self.goalie and k.sum() >= 8:
                    phase, amp = self._stride(c)
                rest = np.median((c - self._usual(phase, amp))[k], 0)
                style = rest * k.sum() / (k.sum() + 15) * 0.6
                style[0] = style[SHAPE:] = 0
                self._resize(c)
        self.stances = c

    def _lines(self, weights: Floats) -> None:
        """Between two looks a point is expected on the straight line between them. With
        a look on one side only it is expected there loosely, looser the farther from it.
        """
        line, amp = straight(self.seen, self.camera), _striding(self.speed, self.brake)
        for j in range(16):
            ok = self.seen.chance[:, j] > 0
            if not ok.any():
                continue
            before, after = near(ok)
            away = np.where(ok, 0, np.minimum(before, after)) * 2 / RATE
            off = 0.25 + 0.5 * away * (1 if j < 14 else 2) + (0.4 * amp if j in (0, 5) else 0)
            loose = np.where(away > 4, 0, 1 / (off * self.head))
            between = (before < NEVER) & (after < NEVER)
            loose = np.where(between, 1 / (0.24 * self.head), loose)
            self.want[~ok, j] = line[~ok, j]
            weights[~ok, j] = loose[~ok] * (0.6 if j == 14 else 1)

    def _stride(self, c: Floats) -> tuple[Floats, Floats]:
        """The place in the stride and how much they stride, from the feet of the looks.

        In a window of about 1.2 s, at the beat usual for the speed, then carried on.
        """
        n, ok = self.n, self.read
        phase = np.cumsum(beat(self.speed)) / RATE

        def feet(of: Floats) -> Floats:
            right, left = of[:, AT["rfx"] : AT["rfz"]], of[:, AT["lfx"] : AT["lfz"]]
            return np.stack((right[:, 1] - left[:, 1], right[:, 0] + left[:, 0]), 1)

        still, one = np.zeros(n), np.ones(n)
        e0, e1 = (
            feet(usual(18.0 * one, still, still, p, one, 1, "skater", still, still))
            for p in (phase, phase + 0.25)
        )
        m = ok.astype(float)
        y = feet(c) * m[:, None]
        w = _smooth(m, 5, held=False)
        mean = np.stack([_smooth(v, 5, held=False) / np.maximum(w, 1e-3) for v in y.T], 1)
        y = (y - mean) * m[:, None]

        def both(p: Floats, q: Floats) -> Floats:
            return _smooth((p * q).sum(1) * m, 5, held=False)

        a, b, d = both(e0, e0) + 1e-3, both(e0, e1), both(e1, e1) + 1e-3
        b0, b1 = both(y, e0), both(y, e1)
        det = a * d - b * b + 1e-6
        c0, c1 = (b0 * d - b1 * b) / det, (b1 * a - b0 * b) / det
        amp, off = np.hypot(c0, c1), np.arctan2(c1, c0)
        told = (c0 * b0 + c1 * b1) / np.maximum(both(y, y), 1e-3)
        good = ok & (w > 0.3)
        strong = good & (amp > 0.22) & (told > 0.35)
        amp = np.clip(amp, 0, 1.15) * np.clip(told * 1.6, 0, 1)
        if strong.any():
            off[strong] = np.unwrap(off[strong])
            phase = phase + spread(off, strong) / (2 * np.pi)
        fade = np.exp(-((np.minimum(*near(good)) / RATE / 2.5) ** 2))
        usually = _striding(self.speed, self.brake)
        amp = np.where(good, amp, spread(amp, good) * fade + usually * (1 - fade))
        return phase, np.clip(amp, 0, 1.1)

    def _resize(self, c: Floats) -> None:
        """How large they look against the usual figure, held near 1. Only while solving."""
        k = (self.seen.chance[:, :14] > 0).sum(1) >= 10
        if k.sum() < 5:
            return
        cost = []
        for size in _SIZES:
            points = film(self.camera, self._points(c, slice(None), size))
            r = np.linalg.norm(points - self.want, axis=-1) * self.weights
            cost.append(np.minimum(r[k][:, :14] ** 2, 9).sum() / 6 + ((size - 1) / 0.05) ** 2)
        bend, slope, _ = np.polyfit(_SIZES, cost, 2)
        self.size = float(np.clip(-slope / (2 * bend), 0.9, 1.1)) if bend > 0 else 1.0

    def _newton(self, c: Floats, mean: Floats, rounds: int, usually: Floats) -> Floats:
        n, dt, eps = self.n, 1 / RATE, 1e-3
        pull = dt / (2 * _LONG * usually**2)
        first = pull * (_LONG / dt) ** 2
        second = (_SMOOTH / dt) ** 4 * dt / (2 * np.sqrt(2) * _SMOOTH * usually**2)
        own = np.tile(pull + 1e-3 / usually**2, (n, 1))
        one, two = np.zeros((n, _ALL)), np.zeros((n, _ALL))
        if n >= 3:
            for part, times in ((slice(2, None), 1), (slice(1, -1), 4), (slice(-2), 1)):
                own[part] += times * second
            own[1:] += first
            own[:-1] += first
            one[:-2] -= 2 * second
            one[1:-1] -= 2 * second
            one[:-1] -= first
            two[:-2] += second
        turn = np.arange(_ALL)
        for _ in range(rounds):
            e = c - mean
            b = -pull * e
            if n >= 3:
                bend, step = second * np.diff(e, 2, axis=0), first * np.diff(e, axis=0)
                b[2:] -= bend
                b[1:-1] += 2 * bend
                b[:-2] -= bend
                b[1:] -= step
                b[:-1] += step
            moved = np.zeros((n, _ALL))
            for start in range(0, n, _WINDOW):
                lo, end = max(0, start - _OVER), min(n, start + _WINDOW)
                part = slice(lo, min(n, end + _OVER))
                here, weights = c[part], self.weights[part]
                uv = film(self.camera, self._points(here, part, self.size))
                far = np.linalg.norm(uv - self.want[part], axis=-1) * weights
                weights = weights / np.sqrt(1 + (far / 2.5) ** 2)  # Far off counts little.
                r = self._miss(here, part, weights)
                moves = (here[None] + eps * np.eye(_ALL)[:, None]).reshape(-1, _ALL)
                slopes = self._miss(moves, part, weights).reshape(_ALL, len(here), -1)
                slopes = ((slopes - r) / eps).transpose(1, 0, 2)
                blocks = slopes @ slopes.transpose(0, 2, 1)
                blocks[:, turn, turn] += own[part]
                right = b[part] - (slopes @ r[..., None])[..., 0]
                got = _banded(blocks, right, one[part], two[part])
                moved[start:end] = got[start - lo : end - lo]
            c = c + np.clip(moved, -0.8, 0.8)
        return c

    def _held(self) -> Floats | None:
        """Whether the lower hand is on the shaft: as in the looks, else both hands."""
        if not self.stick or self.goalie:
            return None
        points = self._points(self.stances, slice(None), 1.0)
        off = np.linalg.norm(self._off_shaft(points, self.lower), axis=1)
        shaft = unit(points[:, 15] - points[:, 14])
        down = ((points[:, self.lower] - points[:, 14]) * shaft).sum(1)
        ok = self.read & (self.seen.chance[:, self.lower] > 0)
        on = ((off < 0.75) & (down < 3.2)).astype(float)
        fade = np.exp(-((np.minimum(*near(ok)) / 12) ** 2))
        held = np.where(ok, on, spread(on, ok) * fade + (1 - fade))
        return _smooth((_smooth(held, 2) > 0.5).astype(float), 1.2)

    def _put_back(self, points: Floats, held: Floats | None) -> tuple[Floats, Bools]:
        """Butt and heel on the line that was seen, and the looks at which they are there.

        points are the body's own. Between two looks the shift is carried on.
        """
        seen, own = self.seen, points[:, 14:16]
        length, grip = (G_STICK, G_GRIP) if self.goalie else (STICK, GRIP)
        shoulders = {8: points[:, 10], 13: points[:, 11]}
        there, put = np.zeros(own.shape), seen.line > 0
        arms = [_Arm(shoulders[self.upper][put], (grip, grip + SLIDE), np.ones(put.sum()))]
        if held is not None and not self.goalie:
            arms.insert(0, _Arm(shoulders[self.lower][put], LOWER, held[put]))
        there[put] = _on_line(self.camera, seen.points[put, 14:16], own[put], length, arms)
        put &= np.isfinite(there).all((1, 2))
        shift = (there - own).reshape(-1, 6)
        shift = np.stack([spread(shift[:, k], put) for k in range(6)], 1)
        away = np.minimum(*near(put)) / RATE
        stick = own + (shift * np.exp(-((away / _KEEPS) ** 2))[:, None]).reshape(-1, 2, 3)
        stick[:, 1, 2] = np.maximum(stick[:, 1, 2], 0)
        stick[:, 0] = stick[:, 1] + unit(stick[:, 0] - stick[:, 1]) * length
        return stick, put

    def _in_hand(self, points: Floats, held: Floats | None) -> Bools:
        """Whether the hands that hold the stick reach it."""
        on = np.linalg.norm(self._off_shaft(points, self.upper), axis=1) < _ON
        if held is not None:
            on &= (held < 0.99) | (
                np.linalg.norm(self._off_shaft(points, self.lower), axis=1) < _ON
            )
        return on

    def figures(self) -> tuple[Floats, Floats, Bools]:
        """The stances and their points, in the usual size and inside the form's limits,
        and at which moments the stick is where it was seen and in their hands.
        """
        c = self.stances.copy()
        lean = 0.44 * np.hypot(1, c[:, AT["lean"]])
        c[:, AT["roll"]] = np.clip(c[:, AT["roll"]], -lean, lean)
        c[:, AT["twist"]] = np.clip(c[:, AT["twist"]], -1, 1)
        held = np.stack((self.off, np.zeros(self.n)), 1)
        c[:, SHAPE:] = held + np.clip(c[:, SHAPE:] - held, -_MOMENT, _MOMENT)
        c[:, SHAPE] = np.clip(c[:, SHAPE], -_REACH, _REACH)
        for name in ("px", "py"):
            c[:, AT[name]] = np.clip(c[:, AT[name]], -2.2, 2.2)
        spots, held = self._stand(c, slice(None)), self._held()
        points = figure(c[:, :SHAPE], spots, self.hand, self.goalie, held)
        if not self.stick:
            return c, points, np.zeros(self.n, bool)
        stick, put = self._put_back(points, held)
        if put.any():
            points = figure(c[:, :SHAPE], spots, self.hand, self.goalie, held, stick)
        return c, points, put & self._in_hand(points, held)


class _Arm(NamedTuple):
    shoulder: Floats
    at: tuple[float, float]  # Feet under the butt, where its hand may hold the stick.
    held: Floats  # 1 where it holds it, 0 where it does not.


def _to_hand(butt: Floats, heel: Floats, level: Floats, arm: _Arm) -> Floats:
    """The butt, turned about the heel in the plane of the seen line until the arm reaches."""
    stick = butt - heel
    length = np.linalg.norm(stick, axis=1)
    up, to = unit(stick), arm.shoulder - heel
    hold = length - np.clip(length - (to * up).sum(1), *arm.at)
    flat = to - level * (to * level).sum(1)[:, None]
    n = np.linalg.norm(flat, axis=1)
    near_ = (up * flat).sum(1) / n
    may = ((to**2).sum(1) + hold**2 - ARM**2) / (2 * hold * n)
    turn = np.arccos(np.clip(near_, -1, 1)) - np.arccos(np.clip(may, -1, 1))
    turn = (np.maximum(turn, 0) * arm.held)[:, None]
    aside = unit(flat / n[:, None] - up * near_[:, None])
    return heel + length[:, None] * (up * np.cos(turn) + aside * np.sin(turn))


def _on_line(camera: Camera, seen: Floats, own: Floats, length: float, arms: list[_Arm]) -> Floats:
    """Where the sticks lie that show as these lines: m x 2 x 3, butt and heel.

    seen is m x 2 x 2, butt and heel on the canvas; own the body's stick there. The heel is
    where its sight meets the ice, or the height at which the body lifts it. The butt is on
    the seen line, a stick's length away and next to the body's own, as far as the arms
    reach it there. Not a number where there is no such place.
    """
    lens = np.array([camera.x, camera.y, camera.height])
    along = seen[:, 0] - seen[:, 1]

    def sight(part: float) -> Floats:
        """The way from the camera to a place on the line: 0 the heel, 1 the butt."""
        x, y = camera.feet(*(seen[:, 1] + part * along).T)
        return unit(np.column_stack((x, y, np.zeros(len(x)))) - lens)

    with np.errstate(invalid="ignore", divide="ignore"):
        down, high = sight(0), own[:, 1, 2]
        z = _ICE + (high - _ICE) * ramp(high, 0.3, 0.6)
        heel = lens + down * ((z - camera.height) / down[:, 2])[:, None]
        # The nearest butt in the plane that shows as the line, and both ends of what may be.
        level = unit(np.cross(sight(1), down))
        apart = own[:, 0] - heel
        butts = [heel + length * unit(apart - level * (apart * level).sum(1)[:, None])]
        for part in _PART:
            way, back = sight(part), lens - heel
            ahead = (way * back).sum(1)
            aside = np.sqrt(ahead**2 - (back**2).sum(1) + length**2)
            butts += [lens + way * (side * aside - ahead)[:, None] for side in (-1, 1)]
        found = np.array(butts)
        close = np.linalg.norm(heel - own[:, 1], axis=1) <= _AWAY

        def good(butt: Floats) -> Bools:
            part = ((film(camera, butt) - seen[:, 1]) * along).sum(-1) / (along**2).sum(1)
            fits = (part > _PART[0] - 0.01) & (part < _PART[1] + 0.01)
            return fits & (butt[..., 2] > 0.2) & (butt[..., 2] < 8) & close

        miss = np.where(good(found), np.linalg.norm(found - own[:, 0], axis=-1), np.inf)
        butt = found[miss.argmin(0), np.arange(len(own))]
        butt[np.isinf(miss.min(0))] = np.nan
        for arm in arms:
            held = _to_hand(butt, heel, level, arm)
            butt = np.where(good(held)[:, None], held, butt)
    return np.stack((butt, heel), 1)


def _turned(values: Floats, ok: Bools, base: Floats) -> Floats:
    """The seen ways, the short way round between them, then back to the body's own."""
    d = values - base
    rest = np.arctan2(spread(np.sin(d), ok), spread(np.cos(d), ok))
    return base + rest * np.exp(-((np.minimum(*near(ok)) / RATE) ** 2))


def _tip(seen: Seen, camera: Camera, ankle: Floats, side: int, turn: Floats) -> Floats:
    """How far a skate off the ice points up, from its heel and toe on film."""
    lifted = ramp(ankle[:, 2] - ANKLE, 0, 0.1)
    heel, toe = seen.feet[:, 2 * side], seen.feet[:, 2 * side + 1]
    ok = (lifted > 0) & (heel[:, 2] > 0) & (toe[:, 2] > 0)
    tip = np.zeros(len(ankle))
    if ok.any():
        up, along = np.sin(_TIPS)[:, None], np.cos(_TIPS)[:, None]
        ahead = np.stack((np.cos(turn[ok]), np.sin(turn[ok])), 1)
        ends = []
        for far in (-HEEL, TOE):
            flat = (far * along + ANKLE * up)[..., None] * ahead
            z = np.broadcast_to(far * up - ANKLE * along, flat.shape[:2])
            ends.append(film(camera, ankle[ok] + np.concatenate((flat, z[..., None]), 2)))
        apart = np.hypot(ankle[ok, 0] - camera.x, ankle[ok, 1] - camera.y)
        pixel = camera.covers(ankle[ok, 0], ankle[ok, 1])
        a_foot = 1 / (pixel * np.hypot(apart, camera.height))
        miss = (ends[1] - ends[0]) - (toe[ok, :2] - heel[ok, :2])
        cost = ((miss / a_foot[:, None] / 0.15) ** 2).sum(2) + (_TIPS[:, None] / 0.35) ** 2
        tip[ok] = _TIPS[np.argmin(cost, 0)]
    return spread(tip, ok) * np.exp(-((np.minimum(*near(ok)) / RATE / 0.5) ** 2)) * lifted


def _likely(chance: Floats, before: Floats, after: Floats, speed: Floats) -> Floats:
    """The chance of every mark: what the look said, else by the time to the looks."""
    out = np.zeros(chance.shape)
    for mark, part in enumerate(_ROWS):
        ok, w, holes = chance[:, mark] > 0, _ENDS[part], _BETWEEN[part]
        last, following = before[:, mark], after[:, mark]
        base = spread(chance[:, mark], ok)
        a, b = np.minimum(last, following) / RATE, np.maximum(last, following) / RATE
        none = a >= NEVER / RATE
        one = (b >= NEVER / RATE) & ~none
        a, b = np.where(none, 0, np.minimum(a, 12)), np.where(one | none, 0, np.minimum(b, 12))
        never = w[4] + w[5] * speed / 20 + w[7]
        z = w[0] * np.sqrt(a) + w[1] * np.sqrt(b) + one * (w[2] + w[3] * np.sqrt(a))
        z = z + none * w[4] + w[5] * speed / 20 + ~none * w[6] * (base - 0.85) * 4 + w[7]
        # Long after the last look they stand as somebody never seen.
        never = 1 / (1 + np.exp(-never))
        p = np.maximum(1 / (1 + np.exp(-z)), never)
        hole = (last + following - 1) / RATE
        end = np.minimum(holes[-1], never)
        long = end + (holes[-1] - end) * np.clip((16 - hole) / 8, 0, 1)
        between = np.where(hole <= 8, np.interp(hole, _CHANCES["seconds"], holes), long)
        p = np.where((last < NEVER) & (following < NEVER), between, p)
        p = np.where(none, p, np.minimum(p, np.maximum(base, 0.05)))
        out[:, mark] = np.where(ok, chance[:, mark], np.clip(p, 0.02, 0.95))
    return out


def fill(seen: Seen, camera: Camera, middle: tuple[float, float]) -> Body | None:
    """middle is the middle of the rink. None where no look read a body."""
    if not ((seen.chance[:, :14] > 0).sum(1) >= _READ).any():
        return None
    path = _Path(seen, camera, middle)
    stances, points, put = path.figures()
    yaw = stances[:, AT["yaw"]]
    feet = seen.way_chance[:, 1:4] > 0
    turns = np.stack(
        [
            _turned(seen.ways[:, 1], feet[:, 0], yaw),
            _turned(seen.ways[:, 2], feet[:, 1], yaw),
            _turned(seen.ways[:, 3], feet[:, 2], yaw - stances[:, AT["twist"]]),
        ],
        1,
    )
    tips = np.zeros((len(points), 3))
    for side, ankle in enumerate((0, 5)):
        tips[:, side] = _tip(seen, camera, points[:, ankle], side, turns[:, side])
    stick = np.where(put, seen.line, 0)[:, None].repeat(3, 1)
    chance = np.concatenate((seen.chance[:, :14], seen.way_chance[:, 1:4], stick), 1)
    before, after = (np.stack(v, 1) for v in zip(*(near(m > 0) for m in chance.T), strict=True))
    # Read for 6 s and more with next to no stick: they hold none.
    read = (seen.chance[:, :14] > 0).any(1).sum()
    none = read >= 60 and (seen.line > 0).sum() < 0.03 * read
    worked = (before + after <= 0.8 * RATE) & (chance == 0)
    likely = _likely(chance, before, after, path.speed)
    # The stick was seen, but not where these hands could hold it. Every other moment is
    # written, so the moments beside such a look say it too.
    unsure = np.pad((seen.line > 0) & ~put, 1)
    unsure = (unsure[:-2] | unsure[1:-1] | unsure[2:]) & ~put
    worked[unsure, 17:] = False
    likely[unsure, 17:] = np.minimum(likely[unsure, 17:], _UNSURE)
    return Body(
        points,
        turns,
        tips,
        path.stick and not none,
        chance,
        worked,
        likely,
    )
