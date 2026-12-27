"""One path of the puck through a whole film, forward and backward.

Finders hand over the places they take for the puck, picture by picture: some
right, most wrong, and none where the puck is hidden. At every moment the puck
is in one of three states: at one of those places, hidden with one of the
skaters, or loose and unseen somewhere on the ice. The chances of all states
are worked out over the whole stretch at once, so a picture from later speaks
for an earlier one, and "who has it" is solved together with "where is it".

Our own finder always looks. A second one looks where a graphics card is at
hand. Seen is only the place both come to, each on its own path, and only where
a finder has it in that very picture. What one says alone is a hint: it leads
the path, is drawn fainter, and never counts. A break in the film ends the path.

The chances give one place a moment, how sure it is, and who could have it.
Where that is worth too little there is none. No height, ever.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, fields, replace
from itertools import pairwise
from math import exp, hypot, log, pi

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .form import MINUTE, RATE, PuckMinute, PuckRun

Floats = NDArray[np.float64]
Ints = NDArray[np.int64]

_STEP = 1 / RATE
_CELL = 3.0  # Feet of ice in one square of the unseen, loose puck.
_BACK = 3  # A path may pass over two pictures in which the puck was missed.
_MOST = 14  # Places kept in one picture.
_CHUNK, _LAP = 600, 100  # Moments solved together, and the overlap on both sides.
_CORNER_FT = 28.0
_HARD_SHOT = 150.0  # Feet a second.
_NO_LOOK = 6  # Moments without a picture that make a break: 0.65 s, as for the shifts.
_GUIDE = 1000.0  # How much a spot that is known without looking draws the path to it.


@dataclass(frozen=True, slots=True)
class Numbers:
    """Chosen on made-up play only (tests/test_record_puck.py), never on film. They belong
    to the finders: other ones need their own."""

    # How often a place is right within 3 ft, by its chance alone, for each way of knowing it.
    right: Mapping[str, tuple[tuple[float, float], ...]]
    found: float = 0.612  # The finder sees a puck that was there one picture ago.
    trust: float = 0.55  # Wrong places come in runs: one more says less than the first.
    smooth: float = 0.754  # It goes on as before.
    smooth_ft: float = 1.207
    slow_ft: float = 3.533
    fast: float = 0.215
    fast_ft: float = 3.782
    hide: float = 0.305  # Seen, then hidden with the skater beside it.
    lose: float = 0.122
    show: float = 0.271  # Hidden, then seen.
    drop: float = 0.09
    swap: float = 0.056
    pick: float = 0.135
    near_ft: float = 3.498
    lead_ft: float = 2.962
    unseen_held: float = 0.721  # A picture without it, while somebody has it.
    unseen_loose: float = 0.597
    roam: float = 0.089
    roam_ft: float = 11.577
    crowd: float = 0.012
    middle: float = 0.45  # Scores of the true puck, our finder's and the second one's.
    spread: float = 0.11
    middle_two: float = 0.48
    spread_two: float = 0.101
    together: float = 0.2  # For each square foot: how near both say it when both are right.
    silent: float = 0.4  # One says a true puck and the other does not.


# Our finder by itself, the second one (the public one on pictures enlarged twice), and both.
ALONE = Numbers(
    right={
        "s": (
            (0.349, 0.56),
            (0.662, 0.72),
            (0.838, 0.743),
            (0.925, 0.877),
            (0.968, 0.92),
            (0.986, 0.927),
            (0.994, 0.963),
            (0.998, 0.993),
            (0.999, 0.994),
            (1.0, 0.997),
        ),
        "h": (
            (0.349, 0.56),
            (0.662, 0.72),
            (0.838, 0.743),
            (0.925, 0.877),
            (0.968, 0.92),
            (0.986, 0.927),
            (0.994, 0.963),
            (0.998, 0.993),
            (0.999, 0.994),
            (1.0, 0.997),
        ),
        "w": (
            (0.113, 0.092),
            (0.205, 0.185),
            (0.281, 0.227),
            (0.345, 0.339),
            (0.392, 0.412),
            (0.443, 0.462),
            (0.498, 0.616),
            (0.567, 0.673),
            (0.697, 0.726),
            (0.832, 0.798),
            (0.957, 0.894),
        ),
        "f": (
            (0.113, 0.092),
            (0.205, 0.185),
            (0.281, 0.227),
            (0.345, 0.339),
            (0.392, 0.412),
            (0.443, 0.462),
            (0.498, 0.616),
            (0.567, 0.673),
            (0.697, 0.726),
            (0.832, 0.798),
            (0.957, 0.894),
        ),
    },
    found=0.536,
    trust=0.745,
    smooth=0.97,
    smooth_ft=1.223,
    slow_ft=4.353,
    fast=0.245,
    fast_ft=4.798,
    hide=0.622,
    lose=0.213,
    show=0.773,
    drop=0.09,
    swap=0.059,
    pick=0.135,
    near_ft=2.42,
    lead_ft=2.837,
    unseen_held=0.721,
    unseen_loose=0.679,
    roam=0.085,
    roam_ft=9.29,
    crowd=0.012,
    middle=0.586,
    spread=0.119,
)
SECOND = Numbers(
    right={
        "s": (
            (0.236, 0.49),
            (0.57, 0.651),
            (0.818, 0.817),
            (0.909, 0.865),
            (0.957, 0.918),
            (0.984, 0.928),
            (0.994, 0.957),
            (0.999, 0.989),
        ),
        "h": (
            (0.236, 0.49),
            (0.57, 0.651),
            (0.818, 0.817),
            (0.909, 0.865),
            (0.957, 0.918),
            (0.984, 0.928),
            (0.994, 0.957),
            (0.999, 0.989),
        ),
        "w": (
            (0.096, 0.104),
            (0.146, 0.137),
            (0.18, 0.176),
            (0.21, 0.21),
            (0.239, 0.212),
            (0.268, 0.23),
            (0.303, 0.268),
            (0.349, 0.297),
            (0.415, 0.36),
            (0.516, 0.448),
            (0.66, 0.58),
            (0.847, 0.761),
        ),
        "f": (
            (0.096, 0.104),
            (0.146, 0.137),
            (0.18, 0.176),
            (0.21, 0.21),
            (0.239, 0.212),
            (0.268, 0.23),
            (0.303, 0.268),
            (0.349, 0.297),
            (0.415, 0.36),
            (0.516, 0.448),
            (0.66, 0.58),
            (0.847, 0.761),
        ),
    },
    found=0.6406,
    trust=0.55,
    smooth=0.754,
    smooth_ft=1.207,
    slow_ft=5.0678,
    fast=0.2964,
    fast_ft=3.782,
    hide=0.305,
    lose=0.1482,
    show=0.271,
    drop=0.09,
    swap=0.056,
    pick=0.135,
    near_ft=3.498,
    lead_ft=2.962,
    unseen_held=0.721,
    unseen_loose=0.6726,
    roam=0.0995,
    roam_ft=11.0609,
    crowd=0.012,
    middle=0.48,
    spread=0.101,
    middle_two=0.48,
    spread_two=0.101,
    together=0.2003,
    silent=0.4,
)
BOTH = Numbers(
    right={
        "s": (
            (0.957, 0.988),
            (0.996, 1.0),
            (0.999, 1.0),
            (0.999, 1.0),
            (1.0, 1.0),
            (1.0, 1.0),
            (1.0, 1.0),
            (1.0, 1.0),
            (1.0, 1.0),
            (1.0, 1.0),
            (1.0, 1.0),
            (1.0, 1.0),
        ),
        "h": (
            (0.451, 0.463),
            (0.74, 0.708),
            (0.882, 0.829),
            (0.968, 0.935),
            (0.994, 0.963),
            (0.997, 0.967),
            (0.999, 0.977),
            (1.0, 0.979),
            (1.0, 0.995),
        ),
        "w": ((0.55, 0.738), (0.942, 0.951), (0.993, 0.983)),
        "f": (
            (0.228, 0.189),
            (0.318, 0.287),
            (0.372, 0.346),
            (0.421, 0.389),
            (0.465, 0.438),
            (0.505, 0.567),
            (0.54, 0.642),
            (0.618, 0.68),
            (0.827, 0.752),
            (0.917, 0.819),
            (0.973, 0.89),
        ),
    },
    found=0.536,
    trust=0.6558,
    smooth=0.97,
    smooth_ft=1.5098,
    slow_ft=14.7234,
    fast=0.2738,
    fast_ft=4.798,
    hide=0.7747,
    lose=0.2685,
    show=0.8766,
    drop=0.091,
    swap=0.0536,
    pick=0.3881,
    near_ft=2.0282,
    lead_ft=2.1362,
    unseen_held=0.8958,
    unseen_loose=0.6268,
    roam=0.0634,
    roam_ft=8.0185,
    crowd=0.0236,
    middle=0.5897,
    spread=0.1015,
    middle_two=0.4711,
    spread_two=0.0954,
    together=0.2523,
    silent=0.2209,
)


@dataclass(frozen=True, slots=True)
class People:
    """The skaters of one moment: path ids, feet from the center dot, feet a second."""

    ids: Ints
    x: Floats
    y: Floats
    vx: Floats
    vy: Floats


@dataclass(frozen=True, slots=True)
class Places:
    """What a finder took for the puck in one picture: feet, and its score."""

    x: Floats
    y: Floats
    score: Floats


@dataclass(frozen=True, slots=True)
class Moment:
    x: float
    y: float
    how: str  # s seen by both, h by one alone, w worked out, f filled in
    sure: float  # The place is within 3 ft, 6 at the nets.
    free: float  # Nobody has it.
    who: tuple[tuple[int, float], ...]  # Path ids that could have it, likeliest first.
    speed: float | None
    # The chance on made-up play, which decides what is shown. `sure` is no more than film bore out.
    weight: float | None = None
    begins: bool = False  # The first moment after a break in the film.


@dataclass(frozen=True, slots=True)
class Bend:
    """The way turns or its speed breaks: a touch, the boards or the net."""

    at: int
    x: float
    y: float
    why: str  # touch, board, net
    who: int | None


class _Ice:
    """Squares of loose ice, and how a loose puck spreads over them."""

    def __init__(self, length: float, width: float, n: Numbers) -> None:
        self.half = (length / 2, width / 2)
        self.nx, self.ny = int(length // _CELL) + 3, int(width // _CELL) + 3
        gx = (np.arange(self.nx) - (self.nx - 1) / 2) * _CELL
        gy = (np.arange(self.ny) - (self.ny - 1) / 2) * _CELL
        self.x, self.y = np.meshgrid(gx, gy)
        self.on = self.inside(self.x, self.y, 0.5).astype(float)
        self.n = n

    def inside(self, x: Floats, y: Floats, margin: float) -> NDArray[np.bool_]:
        dx = np.maximum(0, np.abs(x) - (self.half[0] - _CORNER_FT))
        dy = np.maximum(0, np.abs(y) - (self.half[1] - _CORNER_FT))
        return np.asarray(np.hypot(dx, dy) <= _CORNER_FT + margin)

    def onto(self, x: Floats, y: Floats) -> tuple[Floats, Floats]:
        """The nearest place on the ice."""
        a, b = self.half[0] - _CORNER_FT, self.half[1] - _CORNER_FT
        cx, cy = np.clip(x, -a, a), np.clip(y, -b, b)
        k = np.minimum(1, _CORNER_FT / np.maximum(np.hypot(x - cx, y - cy), 1e-9))
        return cx + (x - cx) * k, cy + (y - cy) * k

    def spread(self, a: Floats) -> Floats:
        """Its own mirror image, so the way back uses it too."""
        near = _blur(a, 1.4)
        return (1 - self.n.roam) * near + self.n.roam * _blur(a, self.n.roam_ft)

    def _corners(self, x: Floats, y: Floats) -> tuple[Ints, Floats]:
        u = np.clip(x / _CELL + (self.nx - 1) / 2, 0, self.nx - 1.001)
        v = np.clip(y / _CELL + (self.ny - 1) / 2, 0, self.ny - 1.001)
        i, j = u.astype(np.int64), v.astype(np.int64)
        a, b = u - i, v - j
        at = np.stack([j * self.nx + i, j * self.nx + i + 1])
        at = np.concatenate([at, at + self.nx])
        return at, np.stack([(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b])

    def put(self, x: Floats, y: Floats, mass: Floats) -> Floats:
        at, w = self._corners(x, y)
        flat = np.bincount(at.ravel(), (w * mass).ravel(), self.nx * self.ny)
        return flat.reshape(self.ny, self.nx).astype(float)

    def read(self, a: Floats, x: Floats, y: Floats) -> Floats:
        at, w = self._corners(x, y)
        return np.asarray((a.ravel()[at] * w).sum(0))


def _blur(a: Floats, feet: float) -> Floats:
    s = feet / _CELL
    k = 2 * int(np.ceil(3 * s)) + 1
    return np.asarray(cv.GaussianBlur(a, (k, k), s, s, cv.BORDER_CONSTANT), float)


def _bell(d2: Floats, feet: float) -> Floats:
    return np.exp(-0.5 * d2 / feet**2) / (2 * pi * feet**2)


@dataclass(slots=True)
class _Look:
    """One moment, ready for solving."""

    x: Floats
    y: Floats
    gain: Floats  # How much likelier the picture is with the puck at that place.
    looked: bool
    people: People
    hx: Floats  # Where a skater would hold it.
    hy: Floats
    pull: Floats
    pull_held: Floats
    pull_seen: Floats


def _clutter(seen: Sequence[Places | None], people: Sequence[People], ice: _Ice) -> list[Floats]:
    """Wrong places for each square foot, by score, near a skater and away from all, and
    where the same spot answers again and again. Counted on the film itself, without any truth."""
    looks = [t for t, p in enumerate(seen) if p is not None]
    edges = np.array([0.0, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 1.01])
    count = np.full((2, len(edges) - 1), 0.4)
    near: list[NDArray[np.bool_]] = []
    crowd = 0.0
    for t in looks:
        p, q = seen[t], people[t]
        assert p is not None
        d = np.hypot(p.x[:, None] - q.x, p.y[:, None] - q.y).min(1, initial=99.0)
        near.append(d < 5.5)
        crowd += len(q.x)
        for k in (0, 1):
            count[k] += np.histogram(p.score[near[-1] == bool(k)], edges)[0]
    total = max(1, len(looks))
    room = float(ice.on.sum()) * _CELL**2
    close = max(60.0, min(0.6 * room, crowd / total * 70.0))
    rate = count / total / np.array([[room - close], [close]]) / np.diff(edges)
    # The same spot, at other times.
    stamp = np.concatenate([np.full(len(seen[t].x), t) for t in looks] or [np.zeros(0)])  # type: ignore[union-attr]
    ax = np.concatenate([seen[t].x for t in looks] or [np.zeros(0)])  # type: ignore[union-attr]
    ay = np.concatenate([seen[t].y for t in looks] or [np.zeros(0)])  # type: ignore[union-attr]
    out, spot = [np.zeros(0)] * len(seen), np.pi * 0.8**2
    order = np.argsort(ax)
    ax, ay, stamp = ax[order], ay[order], stamp[order]
    for t, close_by in zip(looks, near, strict=True):
        p = seen[t]
        assert p is not None
        again = np.zeros(len(p.x))
        lo, hi = np.searchsorted(ax, p.x - 0.8), np.searchsorted(ax, p.x + 0.8)
        for i, (a, b) in enumerate(zip(lo, hi, strict=True)):
            ok = (np.abs(ay[a:b] - p.y[i]) < 0.8) & (np.abs(stamp[a:b] - t) > 8)
            ok &= np.abs(stamp[a:b] - t) <= 900
            again[i] = len(np.unique(stamp[a:b][ok]))
        window = min(total, 1801)
        step = np.clip(np.searchsorted(edges, p.score, "right") - 1, 0, len(edges) - 2)
        out[t] = rate[close_by.astype(int), step] + again / max(1, window - 17) / spot / 0.5
    return out


def _taken(p: Places, wrong: Floats, middle: float, spread: float) -> Floats:
    """How much likelier such a score is for the puck than for something else, in square feet."""
    true = np.exp(-0.5 * ((p.score - middle) / spread) ** 2) / (spread * 2.507) + 0.05
    return np.asarray(np.log(true / wrong))


_NOTHING = Places(np.zeros(0), np.zeros(0), np.zeros(0))
_SAME_FT = 1.5


def _joined(
    a: Places, ours: Floats, b: Places | None, theirs: Floats, n: Numbers
) -> tuple[Floats, Floats, Floats]:
    """One list from two finders: places, and what speaks for each."""
    if b is None:
        return a.x, a.y, ours
    d = np.hypot(a.x[:, None] - b.x, a.y[:, None] - b.y)
    gain, free = ours + log(n.silent), np.full(len(b.x), True)
    for i in np.argsort(-ours):
        near = np.where(free, d[i], 99.0)
        if len(near) and near.min() < _SAME_FT:
            j = int(near.argmin())
            free[j] = False
            gain[i] = ours[i] + theirs[j] + log(n.together)
    return (
        np.concatenate([a.x, b.x[free]]),
        np.concatenate([a.y, b.y[free]]),
        np.concatenate([gain, theirs[free] + log(n.silent)]),
    )


def _prepare(
    seen: Sequence[Places | None],
    second: Sequence[Places | None],
    people: Sequence[People],
    wrong: Sequence[Floats],
    wrong_two: Sequence[Floats],
    ice: _Ice,
    n: Numbers,
) -> list[_Look]:
    looks = []
    for t, (a, b, q) in enumerate(zip(seen, second, people, strict=True)):
        ours = _taken(a or _NOTHING, wrong[t], n.middle, n.spread)
        theirs = _taken(b or _NOTHING, wrong_two[t], n.middle_two, n.spread_two)
        x, y, gain = _joined(a or _NOTHING, ours, b, theirs, n)
        keep = np.argsort(-gain)[:_MOST]
        keep = keep[ice.inside(x[keep], y[keep], 2.5)]
        (x, y), gain = ice.onto(x[keep], y[keep]), np.exp(n.trust * gain[keep])
        speed = np.hypot(q.vx, q.vy)
        lead = n.lead_ft * np.minimum(1, speed / 8) / np.maximum(speed, 1e-6)
        field = _blur(ice.put(q.x, q.y, np.ones(len(q.x))), 15.0)
        field = np.exp(n.crowd * np.log(field / max(float(field.max()), 1e-9) + 0.02))
        hx, hy = ice.onto(q.x + lead * q.vx, q.y + lead * q.vy)
        looks.append(
            _Look(
                x,
                y,
                gain,
                a is not None or b is not None,
                q,
                hx,
                hy,
                field,
                ice.read(field, hx, hy),
                ice.read(field, x, y),
            )
        )
    return looks


def _guide(look: _Look, ice: _Ice, spot: tuple[float, float]) -> None:
    """A spot known without looking. It is no find: where a finder has places it only speaks
    among them, and elsewhere it draws the unseen puck."""

    def draw(x: Floats, y: Floats) -> Floats:
        return 1 + _GUIDE * np.exp(-0.5 * ((x - spot[0]) ** 2 + (y - spot[1]) ** 2) / 3.0**2)

    if len(look.x):
        look.pull_seen = look.pull_seen * draw(look.x, look.y)
    else:
        look.pull = look.pull * draw(ice.x, ice.y)
        look.pull_held = look.pull_held * draw(look.hx, look.hy)


def _stay(a: People, b: People) -> Floats:
    return np.asarray(a.ids[:, None] == b.ids, float)


@dataclass(slots=True)
class _Chances:
    seen: Floats  # Of each place of the finder.
    held: Floats  # Of each skater, unseen.
    loose: Floats  # Of each square, unseen.
    over: Floats  # x, y, chance: passing by between two sightings.


class _Steps:
    """The chances of every change of state from one moment to the next."""

    def __init__(self, looks: list[_Look], ice: _Ice, n: Numbers) -> None:
        self.looks, self.ice, self.n = looks, ice, n

    def go_on(self, t: int, back: int, vel: Floats) -> Floats:
        """Seen at t - back, missed between, seen at t. vel: places x slots x 2, not a number
        where the way before is unknown. Gives new places x old places x slots."""
        n, a, b = self.n, self.looks[t - back], self.looks[t]
        dx, dy = b.x[:, None] - a.x, b.y[:, None] - a.y
        s = back * _STEP
        d2 = dx**2 + dy**2
        free = (1 - n.fast) * _bell(d2, n.slow_ft * back**0.7) + n.fast * _bell(
            d2, n.fast_ft * back
        )
        free = np.where(d2 > (_HARD_SHOT * s + 1.5) ** 2, 0, free)
        off = (dx[..., None] - vel[None, :, :, 0] * s) ** 2 + (
            dy[..., None] - vel[None, :, :, 1] * s
        ) ** 2
        same = _bell(off, n.smooth_ft * back**0.6)
        known = np.isfinite(vel[None, :, :, 0])
        go = np.where(
            known,
            n.smooth * np.nan_to_num(same) + (1 - n.smooth) * free[..., None],
            free[..., None],
        )
        missed = 1.0
        for k in range(t - back + 1, t):
            missed *= 1 - n.found if self.looks[k].looked else 1.0
        return np.asarray(go * n.found * missed * (b.gain * b.pull_seen)[:, None, None])


def _forward_backward(looks: list[_Look], ice: _Ice, n: Numbers) -> list[_Chances]:
    """For each moment: chance of each place, of each skater, of each square, and of the
    points between two sightings that pass over this moment."""
    steps, T = _Steps(looks, ice, n), len(looks)
    area = _CELL**2
    # Slots of a seen place: slot 0 came from hiding, then the places of the pictures before.
    before: list[list[tuple[int, int]]] = []
    velocity: list[Floats] = []
    for t, look in enumerate(looks):
        slots = [(0, 0)] + [
            (b, m) for b in range(1, _BACK + 1) if t >= b for m in range(len(looks[t - b].x))
        ]
        vel = np.full((len(look.x), len(slots), 2), np.nan)
        for k, (b, m) in enumerate(slots[1:], 1):
            vel[:, k, 0] = (look.x - looks[t - b].x[m]) * RATE / b
            vel[:, k, 1] = (look.y - looks[t - b].y[m]) * RATE / b
        before.append(slots)
        velocity.append(vel)

    def edge(t: int, b: int) -> slice:
        """Where the slots of the pictures b before t begin and end."""
        at = 1 + sum(len(looks[t - k].x) for k in range(1, b))
        return slice(at, at + len(looks[t - b].x))

    def unseen(t: int) -> tuple[Floats, float]:
        look = looks[t]
        held = (n.unseen_held if look.looked else 1.0) * look.pull_held
        return held, n.unseen_loose if look.looked else 1.0

    def near(ax: Floats, ay: Floats, look: _Look) -> Floats:
        d2 = (ax[:, None] - look.hx) ** 2 + (ay[:, None] - look.hy) ** 2
        return np.exp(-0.5 * d2 / n.near_ft**2)

    def ahead(t: int) -> tuple[Floats, Floats]:
        """Where a seen puck would be a moment later, by slot."""
        v = np.nan_to_num(velocity[t]) * _STEP
        return looks[t].x[:, None] + v[..., 0], looks[t].y[:, None] + v[..., 1]

    near_loose = 2 * pi * n.near_ft**2 / area
    V: list[Floats] = []
    H: list[Floats] = []
    G: list[Floats] = []
    scale = np.zeros(T)
    for t, look in enumerate(looks):
        held, loose = unseen(t)
        v = np.zeros((len(look.x), len(before[t])))
        if t == 0:
            room = float(ice.on.sum())
            v[:, 0] = look.gain * look.pull_seen * 0.4 / (room * area)
            h = np.full(len(look.hx), 0.3 / max(1, len(look.hx))) * held
            g = ice.on * 0.3 / room * loose * look.pull
        else:
            was = looks[t - 1]
            for b in range(1, min(_BACK, t) + 1):
                if len(look.x) and len(looks[t - b].x):
                    lift = exp(-scale[t - b + 1 : t].sum())
                    go = steps.go_on(t, b, velocity[t - b])
                    v[:, edge(t, b)] = (go * V[t - b][None]).sum(2) * lift
            seen = V[t - 1].sum(1)
            grid = G[t - 1] * (1 - n.pick * 0.2)
            px, py = ahead(t - 1)
            grid = grid + ice.put(px.ravel(), py.ravel(), (n.lose * V[t - 1]).ravel())
            grid = grid + ice.put(was.hx, was.hy, n.drop * H[t - 1])
            wide = ice.spread(grid)
            g = wide * ice.on * loose * look.pull
            h = H[t - 1] @ (_stay(was.people, look.people) * (1 - n.drop - n.swap))
            h = h + n.swap * (H[t - 1] @ near(was.hx, was.hy, look))
            h = h + n.hide * (seen @ near(was.x, was.y, look))
            h = h + n.pick * ice.read(_blur(G[t - 1], n.near_ft), look.hx, look.hy) * near_loose
            h = h * held
            if len(look.x):
                came = ice.read(wide, look.x, look.y) / area * n.show
                d2 = (look.x[:, None] - was.hx) ** 2 + (look.y[:, None] - was.hy) ** 2
                came = came + n.show * (_bell(d2, n.near_ft + 0.8) @ H[t - 1])
                v[:, 0] = came * look.gain * look.pull_seen
        total = float(v.sum() + h.sum() + g.sum())
        if not total > 0:  # Nothing fits any more: begin again.
            v[:] = 0
            h[:] = 0
            g = ice.on / ice.on.sum()
            total = 1.0
        scale[t] = log(total)
        V.append(v / total)
        H.append(h / total)
        G.append(g / total)
    # Back again.
    out: list[_Chances] = []
    between: list[list[tuple[float, float, float]]] = [[] for _ in looks]
    bV = [np.ones_like(v) for v in V]
    bH = [np.ones_like(h) for h in H]
    bG = [np.ones_like(g) for g in G]
    for t in range(T - 2, -1, -1):
        look, then = looks[t], looks[t + 1]
        held, loose = unseen(t + 1)
        down = exp(-scale[t + 1])
        wide = ice.spread(ice.on * loose * then.pull * bG[t + 1])
        came = bV[t + 1][:, 0] * then.gain * then.pull_seen if len(then.x) else np.zeros(0)
        if len(then.x):
            wide = wide + ice.spread(ice.put(then.x, then.y, came * n.show / area))
        taken = held * bH[t + 1]
        g = wide * (1 - n.pick * 0.2)
        g = g + n.pick * near_loose * _blur(ice.put(then.hx, then.hy, taken), n.near_ft)
        h = _stay(look.people, then.people) @ taken * (1 - n.drop - n.swap)
        h = (
            h
            + n.swap * (near(look.hx, look.hy, then) @ taken)
            + n.drop * ice.read(wide, look.hx, look.hy)
        )
        if len(then.x):
            d2 = (then.x[:, None] - look.hx) ** 2 + (then.y[:, None] - look.hy) ** 2
            h = h + n.show * (came @ _bell(d2, n.near_ft + 0.8))
        bG[t], bH[t] = g * down, h * down
        if len(look.x):
            px, py = ahead(t)
            v = n.lose * ice.read(wide, px.ravel(), py.ravel()).reshape(px.shape)
            v = v + n.hide * (near(look.x, look.y, then) @ taken)[:, None]
            v = v * down
            for b in range(1, min(_BACK, T - 1 - t) + 1):
                if not len(looks[t + b].x):
                    continue
                go = steps.go_on(t + b, b, velocity[t])
                part = go * bV[t + b][:, edge(t + b, b)][:, :, None]
                lift = exp(-scale[t + 1 : t + b + 1].sum())
                v = v + part.sum(0) * lift
                if b > 1:
                    flow = (part * V[t][None]).sum(2) * lift
                    for j, m in zip(*np.nonzero(flow > 1e-3), strict=True):
                        for k in range(1, b):
                            w = k / b
                            between[t + k].append(
                                (
                                    float((1 - w) * look.x[m] + w * looks[t + b].x[j]),
                                    float((1 - w) * look.y[m] + w * looks[t + b].y[j]),
                                    float(flow[j, m]),
                                )
                            )
            bV[t] = v
    for t in range(T):
        v, h, g = (V[t] * bV[t]).sum(1), H[t] * bH[t], G[t] * bG[t]
        over = between[t]
        total = float(v.sum() + h.sum() + g.sum() + sum(o[2] for o in over)) or 1.0
        out.append(
            _Chances(v / total, h / total, g / total, np.array(over).reshape(-1, 3) / [1, 1, total])
        )
    return out


_HELD_FT, _SQUARE_FT, _SEEN_FT, _OVER_FT = 2.2, 1.4, 0.4, 0.8
WORTH = 0.5  # Below this a place is not worth naming.
_AGREE_FT = 3.0
_GAP = 8  # Moments: the longest gap that may be worked out.
_FILL = 3  # Moments: a finder's own path filled in for longer does not confirm a place.


def _within(d: Floats, reach: Floats, spread: float) -> Floats:
    """About how much of a round heap lies within reach of a point d away from its middle."""
    whole = 1 - np.exp(-0.5 * (reach / spread) ** 2)
    return np.asarray(whole / (1 + np.exp(np.clip((d - reach) / (0.55 * spread), -40, 40))))


@dataclass(slots=True)
class _Options:
    x: Floats
    y: Floats
    worth: Floats
    seen: NDArray[np.bool_]


def _options(look: _Look, c: _Chances, ice: _Ice, goals: Sequence[tuple[float, float]]) -> _Options:
    """Places worth naming at this moment, and the chance that the puck is near each."""
    flat = c.loose.ravel()
    top = np.argpartition(-flat, 24)[:24]
    gx, gy, gm = ice.x.ravel()[top], ice.y.ravel()[top], flat[top]
    best = np.argsort(-c.held)[:5]
    over = c.over[np.argsort(-c.over[:, 2])[:4]]
    heavy = np.argsort(-gm)[:4]
    lx, ly = ice.onto(gx[heavy], gy[heavy])
    x = np.concatenate([look.x, over[:, 0], look.hx[best], lx])
    y = np.concatenate([look.y, over[:, 1], look.hy[best], ly])
    reach = np.full(len(x), 3.0)
    for a, b in goals:
        reach[np.hypot(x - a, y - b) < 10] = 6.0
    worth = np.zeros(len(x))
    for px, py, mass, spread in (
        (look.x, look.y, c.seen, _SEEN_FT),
        (c.over[:, 0], c.over[:, 1], c.over[:, 2], _OVER_FT),
        (look.hx, look.hy, c.held, _HELD_FT),
        (gx, gy, gm, _SQUARE_FT),
    ):
        d = np.hypot(x[:, None] - px, y[:, None] - py)
        worth += _within(d, reach[:, None], spread) @ mass
    return _Options(x, y, worth, np.arange(len(x)) < len(look.x))


def _choose(options: list[_Options]) -> list[int]:
    """The way that is near the puck most often, without a step no puck can take."""
    total, back = options[0].worth.copy(), []
    for a, b in pairwise(options):
        d = np.hypot(b.x[:, None] - a.x, b.y[:, None] - a.y)
        go = total - 0.004 * d - np.where(d > _HARD_SHOT * _STEP + 3, 0.02 * d, 0)
        back.append(go.argmax(1))
        total = go.max(1) + b.worth + 0.02 * b.seen
    way = [int(total.argmax())]
    for came in reversed(back):
        way.append(int(came[way[-1]]))
    return way[::-1]


def _has_it(look: _Look, c: _Chances, vel: NDArray[np.float64] | None) -> dict[int, float]:
    """The chance that each skater has it: hidden with him, or seen at his stick at his speed."""
    who = {int(i): float(m) for i, m in zip(look.people.ids, c.held, strict=True)}
    for j, mass in enumerate(c.seen):
        if mass < 0.01 or not len(look.hx):
            continue
        d2 = (look.x[j] - look.hx) ** 2 + (look.y[j] - look.hy) ** 2
        w = np.exp(-0.5 * d2 / 3.0**2)
        if vel is not None:
            w = w * np.exp(
                -0.5 * ((vel[0] - look.people.vx) ** 2 + (vel[1] - look.people.vy) ** 2) / 18**2
            )
        w = w / (w.sum() + 0.35) * mass
        for i, m in zip(look.people.ids, w, strict=True):
            who[int(i)] += float(m)
    return who


def _right(raw: float, how: str, n: Numbers) -> float:
    a, b = zip(*n.right[how], strict=True)
    return float(np.interp(raw, a, b))


def _velocity(
    x: Floats, y: Floats, seen: NDArray[np.bool_], at: int, side: int
) -> tuple[float, float] | None:
    """Feet a second over the 0.4 s before or after a moment, from three sightings or more."""
    t = np.arange(at, at + side * 5, side)
    t = t[(t >= 0) & (t < len(x))]
    t = t[seen[t]]
    if len(t) < 3 or abs(int(t[-1]) - int(t[0])) < 2:
        return None
    return float(np.polyfit(t * _STEP, x[t], 1)[0]), float(np.polyfit(t * _STEP, y[t], 1)[0])


def _bends(
    way: list[Moment | None], ice: _Ice, goals: Sequence[tuple[float, float]], turn: float = 18.0
) -> list[Bend]:
    x = np.array([m.x if m else np.nan for m in way])
    y = np.array([m.y if m else np.nan for m in way])
    seen = np.array([m is not None and m.how == "s" for m in way])
    much = np.zeros(len(way))
    for t in np.flatnonzero(seen):
        a, b = _velocity(x, y, seen, int(t), -1), _velocity(x, y, seen, int(t), 1)
        if a and b:
            much[t] = hypot(b[0] - a[0], b[1] - a[1])
    out: list[Bend] = []
    for t in np.flatnonzero(much > turn):
        around = much[max(0, t - 3) : t + 4]
        if much[t] < around.max() or (out and t - out[-1].at < 3):
            continue
        m = way[t]
        assert m is not None
        why, who = "touch", m.who[0][0] if m.who and m.who[0][1] >= 0.3 else None
        if min(hypot(m.x - a, m.y - b) for a, b in goals) < 4.5:
            why = "net"
        elif not ice.inside(np.array(m.x), np.array(m.y), -2.0) and who is None:
            why = "board"
        out.append(Bend(int(t), m.x, m.y, why, who if why == "touch" else None))
    return out


def _finite[T: (Places, People)](one: T) -> T:
    """Without anybody or anything whose numbers are not finite."""
    names = [f.name for f in fields(one)]
    ok = np.logical_and.reduce([np.isfinite(getattr(one, name)) for name in names])
    # Not copied when all is well: a film has tens of thousands of these.
    return one if ok.all() else replace(one, **{name: getattr(one, name)[ok] for name in names})


_NO_IDS = np.zeros(0, np.int64)


def _breaks(looked: Sequence[bool], people: Sequence[People]) -> list[tuple[int, int]]:
    """Where the film breaks, as for the shifts: no picture for a while, or of four or more
    people fewer than half of the smaller look go on, compared across empty looks."""
    out: list[tuple[int, int]] = []
    since = 0
    for t, look in enumerate([*looked, True]):
        if look:
            if t - since >= _NO_LOOK:
                out.append((since, t - 1))
            since = t + 1
    last = _NO_IDS
    for t, q in enumerate(people):
        if not len(q.ids):
            continue
        few = min(len(last), len(q.ids))
        if few >= 4 and 2 * np.isin(last, q.ids).sum() < few:
            out.append((t, t - 1))  # No moment is lost, the path just starts over.
        last = q.ids
    return out


def find(
    seen: Sequence[Places | None],
    people: Sequence[People],
    length: float = 200.0,
    width: float = 85.0,
    stops: Sequence[tuple[int, int]] = (),
    known: Mapping[int, tuple[float, float]] | None = None,
    second: Sequence[Places | None] | None = None,
    numbers: Numbers | None = None,
) -> tuple[list[Moment | None], list[Bend]]:
    """The puck at every moment, ten a second. seen: what our finder says, second: what the
    other one does. None where it did not look. Seen is what each finder's own path comes to
    as well; without a second one nothing is seen, only hinted at.
    stops: first and last moment of dead play, in which there is no puck to follow.
    known: moments at which its place is known without looking, a faceoff's dot or a goal.
    It guides the path and is never seen."""
    if len(seen) != len(people) or (second is not None and len(second) != len(people)):
        raise ValueError("One list of skaters for each moment")
    seen = [None if p is None else _finite(p) for p in seen]
    two = None if second is None else [None if p is None else _finite(p) for p in second]
    people = [_finite(q) for q in people]
    spots = {
        t: spot
        for t, spot in (known or {}).items()
        if 0 <= t < len(seen) and np.isfinite(spot).all()
    }
    looked = [p is not None or (two is not None and two[t] is not None) for t, p in enumerate(seen)]
    breaks = _breaks(looked, people)
    alone = [
        _path(one, None, people, length, width, stops, breaks, spots, own, ())[0]
        for one, own in (((seen, ALONE), (two, SECOND)) if two is not None else ())
    ]
    n = numbers or (ALONE if two is None else BOTH)
    return _path(seen, two, people, length, width, stops, breaks, spots, n, alone)


def _path(
    seen: Sequence[Places | None],
    second: Sequence[Places | None] | None,
    people: Sequence[People],
    length: float,
    width: float,
    stops: Sequence[tuple[int, int]],
    breaks: Sequence[tuple[int, int]],
    spots: Mapping[int, tuple[float, float]],
    n: Numbers,
    alone: Sequence[Sequence[Moment | None]],
) -> tuple[list[Moment | None], list[Bend]]:
    ice = _Ice(length, width, n)
    goals = ((-(length / 2 - 11), 0.0), (length / 2 - 11, 0.0))
    other = second or [None] * len(seen)
    wrong, wrong_two = _clutter(seen, people, ice), _clutter(other, people, ice)

    def looks(a: int, b: int) -> list[_Look]:
        out = _prepare(seen[a:b], other[a:b], people[a:b], wrong[a:b], wrong_two[a:b], ice, n)
        for t, spot in spots.items():
            if a <= t < b:
                _guide(out[t - a], ice, spot)
        return out

    # A finder's own path reaches a moment if it has the puck there, or filled in briefly.
    reaches = [_reaches(a) for a in alone]
    way: list[Moment | None] = [None] * len(seen)
    bends: list[Bend] = []
    first = last = 0
    for a, b in [*sorted([*stops, *breaks]), (len(seen), len(seen))]:
        end = min(a, len(seen))
        if end > first:
            # A stop of play is no break: the puck still may not jump across it.
            begins = any(last <= after + 1 <= first for _, after in breaks)
            _stretch(way, looks, first, end, begins, ice, goals, n, alone, reaches)
            last = end
            bends += [replace(t, at=t.at + first) for t in _bends(way[first:end], ice, goals)]
        first = max(first, b + 1)
    return way, bends


def _reaches(way: Sequence[Moment | None]) -> NDArray[np.bool_]:
    out = np.zeros(len(way), bool)
    hits = [t for t, m in enumerate(way) if m is not None and m.how in "sh"]
    out[hits] = True
    for a, b in pairwise(hits):
        if b - a <= _FILL:
            out[a:b] = True
    return out


_NONE = np.zeros(0)


def _stretch(
    way: list[Moment | None], prepare: Callable[[int, int], list[_Look]], first: int, end: int,
    begins: bool, ice: _Ice, goals: Sequence[tuple[float, float]], n: Numbers,
    alone: Sequence[Sequence[Moment | None]], reaches: Sequence[NDArray[np.bool_]],
) -> None:  # fmt: skip
    """Solved a few minutes at a time that overlap. The grids of the ice are dropped with each."""
    looks: list[_Look] = []
    chances: list[_Chances] = []
    options: list[_Options] = []
    for at in range(first, end, _CHUNK):
        a, b = max(first, at - _LAP), min(end, at + _CHUNK + _LAP)
        part = prepare(a, b)
        solved = _forward_backward(part, ice, n)
        keep = slice(at - a, min(at + _CHUNK, end) - a)
        for look, c in zip(part[keep], solved[keep], strict=True):
            options.append(_options(look, c, ice, goals))
            looks.append(replace(look, pull=_NONE))
            chances.append(replace(c, loose=_NONE, over=_NONE))
    pick = _choose(options)
    x = np.array([o.x[i] for o, i in zip(options, pick, strict=True)])
    y = np.array([o.y[i] for o, i in zip(options, pick, strict=True)])
    raw = np.array([o.worth[i] for o, i in zip(options, pick, strict=True)])
    hit = np.array([bool(o.seen[i]) for o, i in zip(options, pick, strict=True)])
    # Seen means that this very picture shows it there, so its own chance has to carry the place.
    own = np.array([c.seen[i] if h else 0.0 for c, i, h in zip(chances, pick, hit, strict=True)])
    hit &= own >= 0.5 * raw
    # Each finder's own path has to come to that place, or it is one finder's word.
    agreed = hit & np.array(
        [
            bool(alone)
            and all(
                reach[t]
                and (m := a[t]) is not None
                and _chance(m) >= WORTH
                and hypot(m.x - x[t - first], m.y - y[t - first]) <= _AGREE_FT
                for a, reach in zip(alone, reaches, strict=True)
            )
            for t in range(first, end)
        ]
    )
    sights = np.flatnonzero(agreed)
    for k in range(end - first):
        how = "s" if agreed[k] else "h" if hit[k] else "f"
        if not hit[k]:
            i = int(np.searchsorted(sights, k))
            if 0 < i < len(sights) and sights[i] - sights[i - 1] <= _GAP:
                how = "w"
        speed = _speed(x, y, agreed, k) if agreed[k] else None
        vel = np.array(speed) if speed else None
        who = _has_it(looks[k], chances[k], vel)
        # Who has a puck nobody saw is a guess about a guess: it guides, and is not told.
        few = tuple(
            sorted(
                ((i, round(p, 3)) for i, p in who.items() if agreed[k] and p >= 0.05),
                key=lambda p: -p[1],
            )[:4]
        )
        weight = _right(float(min(1, raw[k])), how, n)
        way[first + k] = Moment(
            float(x[k]), float(y[k]), how, min(weight, _most(how, bool(alone))),
            max(0.0, 1 - sum(who.values())), few, hypot(*speed) if speed else None, weight, begins and k == 0,
        )  # fmt: skip


def _most(how: str, both: bool) -> float:
    """No surer than our film bore out (puck-results.md, December 25, 2026): of the seen
    places 29 of 32 were right, of one finder's hints 6 of 15 beside a second finder and 25
    of 43 with ours alone, of the places between two seen ones 2 of 4. Small counts: all but
    the seen figure are round ones near these."""
    if how == "s":
        return 0.9
    if how == "h":
        return 0.45 if both else 0.58
    return 0.5 if how == "w" else 1.0


def _chance(m: Moment) -> float:
    return m.sure if m.weight is None else m.weight


def _speed(x: Floats, y: Floats, seen: NDArray[np.bool_], at: int) -> tuple[float, float] | None:
    """Over the seven moments around, if it was seen in five of them on one straight way."""
    a, b = max(0, at - 3), min(len(x), at + 4)
    t = np.arange(a, b)[seen[a:b]]
    if len(t) < 5:
        return None
    px, py = np.polyfit((t - at) * _STEP, x[t], 1), np.polyfit((t - at) * _STEP, y[t], 1)
    off = np.hypot(np.polyval(px, (t - at) * _STEP) - x[t], np.polyval(py, (t - at) * _STEP) - y[t])
    return (float(px[0]), float(py[0])) if off.max() < 2.0 else None


_JUMP_FT = 12.0
_SHORT = 3  # Moments: a shorter run is a flicker.


def worth_showing(way: Sequence[Moment | None]) -> list[Moment | None]:
    """Only what may be shown: sure enough, no jump, and no flicker. Never a filled-in
    place: our film bore out none of 14 beside a second finder, 9 of 29 with ours alone."""
    out = [m if m is not None and m.how != "f" and _chance(m) >= WORTH else None for m in way]
    kept: list[int] = []
    for t, m in enumerate(way):
        if m is not None and m.begins:
            kept = []
        # No puck goes that far in the time, also over a gap: one of the two is wrong.
        while kept and (b := out[t]) is not None:
            a = out[kept[-1]]
            assert a is not None
            if hypot(a.x - b.x, a.y - b.y) <= _JUMP_FT * (t - kept[-1]):
                break
            if _chance(a) < _chance(b):
                out[kept.pop()] = None
            else:
                out[t] = None
        if out[t] is not None:
            kept.append(t)
    start = 0
    for t in range(len(out) + 1):
        if t == len(out) or out[t] is None:
            if t - start < _SHORT:
                out[start:t] = [None] * (t - start)
            start = t + 1
    return out


def minutes(
    way: Sequence[Moment | None], bends: Sequence[Bend], length: float = 200.0, width: float = 85.0
) -> list[PuckMinute]:
    """As the record stores it: whole numbers, tenths of a foot from the left end and the near
    boards, never off the sheet, places as steps from the one before."""

    def tenths(v: float, size: float) -> int:
        return min(max(round(10 * (v + size / 2)), 0), int(10 * size))

    def steps(values: list[int]) -> list[int]:
        return [b - a for a, b in zip([0, *values], values, strict=False)]

    out: list[PuckMinute] = []
    for first in range(0, len(way), MINUTE):
        part = way[first : first + MINUTE]
        runs: list[PuckRun] = []
        who: list[list[float]] = []
        t = 0
        while t < len(part):
            run: list[Moment] = []
            begin = t
            while t < len(part) and (m := part[t]) is not None:
                run.append(m)
                for i, p in m.who:
                    if p < 0.2:
                        continue
                    last = next((w for w in reversed(who) if w[2] == i and w[1] == t - 1), None)
                    if last is not None and abs(last[3] - p) < 0.15:
                        last[1] = t
                    else:
                        who.append([t, t, i, p])
                t += 1
            if run:
                runs.append(
                    {
                        "from": begin,
                        "x": steps([tenths(m.x, length) for m in run]),
                        "y": steps([tenths(m.y, width) for m in run]),
                        "how": "".join("s" if m.how == "s" else "w" for m in run),
                        "sure": [round(100 * m.sure) for m in run],
                        "speed": [
                            None
                            if m.how != "s" or m.speed is None
                            else min(round(10 * m.speed), 1600)
                            for m in run
                        ],
                        "free": [round(100 * m.free) for m in run],
                    }
                )
            t += 1
        # A touch or a board is told only where the puck was seen there.
        turns = [
            (b.at - first, tenths(b.x, length), tenths(b.y, width), b.why, b.who)
            for b in bends
            if first <= b.at < first + len(part) and (m := way[b.at]) is not None and m.how == "s"
        ]
        rows = [(int(a), int(b), int(i), round(100 * p)) for a, b, i, p in who]
        out.append({"runs": runs, "who": rows, "bends": turns})
    return out
