"""One place for the puck at every moment of play, with the chance that it is right.

The finders' path says where the puck was seen or hinted at. A small net, plain
numpy, lays hills of chance at each skater, on the way between two places and
anywhere, and one search over the whole stretch takes the way with most chance
near it that a puck can go. Seen places stay. Between plays there is nothing
unless it was seen.

The numbers in everywhere.json were set on drawn games only: the net's 48, and
what its chance within six feet is worth, for a hint and for no place at all.
"""

from __future__ import annotations

import functools
import json
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any, NamedTuple

import numpy as np
from numpy.typing import NDArray

from .clock import EVERY, Drop, Ice, _drops
from .form import RATE, RinkForm
from .puck import Moment

Floats = NDArray[np.float64]

_ROWS = 16  # Skaters the net looks at, at once.
_WINDOW = 96  # Looks in one window, five a second; each lies half over the one before.
_REACH, _FAST = 6.0, 105.0  # Feet, and feet a second.
_KEPT = 10  # Hills tried as places at each look.
_NEAR = 8.0  # A seen place this near the way stays as it is.
_STEP_FT = 11.9  # The longest step of an unseen puck in a tenth of a second.
_QUIET_S, _SLOW = 30.0, 0.6  # Before a faceoff, while the skaters go slower than usual.


class Track(NamedTuple):
    """One path: feet from the left end and the near boards, not a number where unknown."""

    id: int
    start: int  # The moment of the first value.
    x: Floats
    y: Floats
    side: int  # 0 or 1, -1 unknown.


@functools.cache
def _settings() -> tuple[dict[str, Any], dict[str, Floats]]:
    data = json.loads(Path(__file__).with_name("everywhere.json").read_text())
    hills = {k: np.array(v) for k, v in data["hills"].items()}
    return hills, {k: np.array(v).T for k, v in data["sure"].items()}


def _soft(x: Any) -> Any:
    return np.logaddexp(0, x)


def _chances(v: Floats) -> Floats:
    e = np.exp(v - v.max(1, keepdims=True))
    return e / e.sum(1, keepdims=True)


def _line(known: NDArray[np.bool_], o: Floats) -> tuple[Floats, Floats, Floats]:
    """Straight between two places, held after the last. Also the seconds to the one
    before and the one after."""
    n = len(known)
    i, t = np.flatnonzero(known), np.arange(n)
    if not len(i):
        return np.tile([100.0, 42.5], (n, 1)), np.full(n, 9.0), np.full(n, 9.0)
    p = np.stack([np.interp(t, i, o[i, c]) for c in (0, 1)], 1)
    k = np.searchsorted(i, t, side="right")
    before = np.where(k > 0, t - i[np.maximum(k - 1, 0)], 99)
    j = np.searchsorted(i, t)
    after = np.where(j < len(i), i[np.minimum(j, len(i) - 1)] - t, 99)
    return p, np.minimum(before / 5, 9.0), np.minimum(after / 5, 9.0)


def _feed(P: Floats, side: NDArray, z: NDArray, o: Floats, net: float) -> tuple:
    """What the net is given of one window. P (T,K,2) with holes, side (T,K) 0 1 2, z
    letters, o places, net: feet from the center dot to a goal line. Feet as on a sheet
    of 200 by 85. Single precision, as the numbers were set."""
    n = len(z)
    on = ~np.isnan(P[..., 0])
    Q = np.where(on[..., None], P, 0)
    V = np.zeros_like(Q)
    both = on[2:] & on[:-2]
    V[1:-1] = np.where(both[..., None], (Q[2:] - Q[:-2]) * 2.5, 0)
    V = np.clip(V, -40, 40)
    A, a1, a2 = _line(z == "s", o)
    B, b1, b2 = _line(z != "-", o)
    far = np.hypot(np.abs(Q[..., 0] - 100) - net, Q[..., 1] - 42.5)
    goalie = (np.where(on, far, 0).sum(0) / np.maximum(on.sum(0), 1) < 9)[None].repeat(n, 0)
    f = [on * 1.0, (Q[..., 0] - 100) / 50, (Q[..., 1] - 42.5) / 25]
    f += [V[..., 0] / 15, V[..., 1] / 15, goalie * 1.0]
    f += [(side == i) * 1.0 for i in (0, 1, 2)]
    for R in (A, B):
        d = Q - R[:, None]
        r = np.hypot(d[..., 0], d[..., 1])
        f += [np.clip(d[..., 0] / 20, -3, 3), np.clip(d[..., 1] / 20, -3, 3)]
        f += [np.exp(-r / 3), np.exp(-r / 10)]
    X = np.stack(f, -1) * on[..., None]

    def token(R: Floats, h: NDArray, u: Floats, v: Floats) -> Floats:
        d = np.gradient(R, axis=0) * 5 if n > 1 else R * 0
        parts = [h * 1.0, (R[:, 0] - 100) / 50, (R[:, 1] - 42.5) / 25]
        parts += [np.clip(d[:, 0] / 40, -3, 3), np.clip(d[:, 1] / 40, -3, 3)]
        parts += [np.exp(-u), np.exp(-v), np.exp(-u / 4), np.exp(-v / 4)]
        parts += [np.minimum(u + v, 10) / 5, (A - B)[:, 0] / 40, (A - B)[:, 1] / 40]
        return np.stack(parts, -1)

    Y = np.stack([token(A, z == "s", a1, a2), token(B, z != "-", b1, b2)], 1)
    single = np.float32
    return (
        X.astype(single),
        Y.astype(single),
        on,
        Q.astype(single),
        np.stack([A, B], 1).astype(single),
    )


def _net(p: dict[str, Any], X: Floats, Y: Floats, on: NDArray, Q: Floats, A: Floats) -> tuple:
    """For every look: chances before softmax of the hills, their centres and spreads,
    and the one of nobody."""
    T, N, _ = X.shape
    idx = np.arange(T)
    f, V, ages = [], X[..., 3:5] * 15, []
    for z in (0, 1):
        h = Y[:, z, 0] > 0.5
        R = A[:, z]
        last = np.maximum.accumulate(np.where(h, idx, -1))
        nxt = (T - 1) - np.maximum.accumulate(np.where(h[::-1], idx, -1))[::-1]
        had, has = last >= 0, nxt < T
        last, nxt = np.maximum(last, 0), np.minimum(nxt, T - 1)
        u = np.minimum(np.where(had, (idx - last) / 5, 6.0), 6)
        v = np.minimum(np.where(has, (nxt - idx) / 5, 6.0), 6)
        gap = np.minimum(u, v)
        ages.append(gap)
        d = np.linalg.norm(Q - R[:, None], axis=-1)
        r = _soft(p["r"][2 * z]) + _soft(p["r"][2 * z + 1]) * gap
        f.append(-np.log1p((d / r[:, None]) ** 2))
        for i, w, ok in ((last, u, had), (nxt, v, has)):
            q = R[i]
            near = np.minimum(np.linalg.norm(Q[i] - q[:, None], axis=-1), 20)
            was = np.where(on[i] & ok[:, None], near, 12.0)
            f.append(-was / 5 * np.exp(-w / _soft(p["t"][z] * 3))[:, None])
            far = (np.linalg.norm(Q - q[:, None], axis=-1) - 6 - 30 * w[:, None]) / 10
            f.append(-np.clip(far, 0, 4) * ok[:, None])
    D = Q[:, None] - Q[:, :, None]
    r = np.linalg.norm(D, axis=-1)
    w = np.exp(-r / 30) * on[:, None] * on[:, :, None] * (1 - np.eye(N))
    heading = ((D * V[:, :, None]).sum(-1) / np.maximum(r, 1) * w).sum(1)
    f += [heading / np.maximum(w.sum(1), 0.3) / 10, X[..., 5]]
    score = np.where(on, (np.stack(f, -1) * p["a"]).sum(-1), -1e4)
    a, b = ages
    t = np.stack([np.ones(T), np.exp(-2 * a), np.exp(-a / 2), np.exp(-2 * b), np.exp(-b / 2)], -1)
    s = p["sd"]
    chance = np.concatenate([score, t @ p["b"].T], 1)
    speed = np.maximum(np.linalg.norm(V, axis=-1, keepdims=True), 4)
    centres = np.concatenate([Q + V / speed * p["go"], A[:, [0, 1, 1]]], 1)
    spread = np.concatenate(
        [
            np.full((T, N), _soft(p["k"]) + 0.4),
            (_soft(s[1]) + _soft(s[2]) * a)[:, None],
            (_soft(s[4]) + _soft(s[5]) * b)[:, None],
            np.full((T, 1), _soft(s[6])),
        ],
        1,
    )
    return chance, centres, np.maximum(spread, 0.5), t @ p["n"]


def _hills(
    P: Floats, side: NDArray, z: NDArray, o: Floats, net: float, check: Callable[[], None]
) -> list[Floats]:
    """Windows of 19 s, joined: each look from the window it lies deepest in. Hill
    chances, centres, spreads, and who has it (each skater, last nobody)."""
    numbers, _ = _settings()
    n, half = len(z), _WINDOW // 2
    starts = list(range(0, max(1, n - _WINDOW + 1), half))
    if n > _WINDOW and starts[-1] != n - _WINDOW:
        starts.append(n - _WINDOW)
    deep, out = np.zeros(n), []
    for a in starts:
        check()
        b = min(n, a + _WINDOW)
        w, c, s, no = _net(numbers, *_feed(P[a:b], side[a:b], z[a:b], o[a:b], net))
        r = [_chances(w), c, s, _chances(np.concatenate([w[:, :_ROWS], no[:, None]], 1))]
        i = np.arange(b - a)
        f = np.minimum(np.minimum(i + 1, b - a - i), half) / half
        f = np.where((i < half) & (a == 0), 1.0, f)
        f = np.where((i >= b - a - half) & (b == n), 1.0, f)
        if not out:
            out = [np.zeros((n, *v.shape[1:])) for v in r]
        better = f > deep[a:b]
        for k, v in enumerate(r):
            out[k][a:b][better] = v[better]
        deep[a:b][better] = f[better]
    return out


@functools.cache
def _table() -> tuple[Floats, Floats, Floats]:
    """Chance that a round hill with the spread 1, d away, puts the puck within r of here."""
    far, reach = np.linspace(0, 6, 121), np.linspace(0.05, 12, 240)
    x = (np.arange(200) + 0.5) / 200
    t = np.linspace(-6, 6, 241)
    step = t[1] - t[0]
    edges = np.r_[t - step / 2, t[-1] + 0.025]
    below = np.concatenate([[0], np.cumsum(np.exp(-t * t / 2) / 2.5066 * step)])
    u = (-1 + 2 * x)[None] * reach[:, None]
    h = np.sqrt(np.maximum(reach[:, None] ** 2 - u * u, 0))
    inside = 2 * np.interp(h, edges, below) - 1
    out = np.empty((len(far), len(reach)))
    for i, d in enumerate(far):
        out[i] = (np.exp(-((u - d) ** 2) / 2) / 2.5066 * inside).sum(1) * 2 * reach / 200
    return far, reach, np.clip(out, 0, 1)


def _mass(p: Floats, w: Floats, c: Floats, s: Floats, reach: float = _REACH) -> Floats:
    """p (T,M,2) -> chance of the puck within reach of each."""
    far, rs, table = _table()
    d = np.hypot(p[:, :, None, 0] - c[:, None, :, 0], p[:, :, None, 1] - c[:, None, :, 1])
    s = np.broadcast_to(s[:, None], d.shape)
    a = np.clip(d / s / far[1], 0, len(far) - 1.001)
    b = np.clip((reach / s - rs[0]) / (rs[1] - rs[0]), 0, len(rs) - 1.001)
    i, j = a.astype(int), b.astype(int)
    u, v = a - i, b - j
    low = table[i, j] * (1 - u) + table[i + 1, j] * u
    high = table[i, j + 1] * (1 - u) + table[i + 1, j + 1] * u
    return ((low * (1 - v) + high * v) * w[:, None]).sum(-1)


def _way(w: Floats, c: Floats, s: Floats, seen: Floats) -> Floats:
    """Of the places the hills hold possible, the way with most chance near it that a puck
    can go. seen (T,2): where it was seen, else not a number; the way goes by it unless
    no puck could."""
    pull, dt, trust = 0.012, 2 / RATE, 3.0
    T = len(w)
    k = np.argsort(-w, 1)[:, :_KEPT]
    r = np.arange(T)[:, None]
    p = c[r, k]
    mean = (w[r, k][..., None] * p).sum(1) / w[r, k].sum(1)[:, None]
    p = np.concatenate([p, mean[:, None]], 1)
    u = np.log(0.6 * _mass(p, w, c, s) + 0.4 * _mass(p, w, c, s, 3.0) + 1e-3)
    ok = ~np.isnan(seen[:, 0])
    p = np.concatenate([p, np.where(ok[:, None], seen, p[:, 0])[:, None]], 1)
    worth = np.where(ok, np.maximum(u.max(1), -2) + trust, -99.0)
    u = np.concatenate([u, worth[:, None]], 1)
    M = p.shape[1]
    best, back = u[0], np.zeros((T, M), int)
    for t in range(1, T):
        d = np.hypot(
            p[t][:, None, 0] - p[t - 1][None, :, 0], p[t][:, None, 1] - p[t - 1][None, :, 1]
        )
        g = best[None] - pull * d - 3 * np.maximum(0, d - _FAST * dt)
        back[t] = g.argmax(1)
        best = u[t] + g.max(1)
    j = np.zeros(T, int)
    j[-1] = best.argmax()
    for t in range(T - 1, 0, -1):
        j[t - 1] = back[t, j[t]]
    return p[np.arange(T), j]


def _held(q: Floats, seen: NDArray[np.bool_]) -> Floats:
    """No step longer than a puck can make in a tenth of a second; what was seen stays."""
    q = q.copy()
    T = len(q)
    for step, order in ((1, range(1, T)), (-1, range(T - 2, -1, -1))):
        for t in order:
            p = q[t - step]
            d = q[t] - p
            n = np.hypot(*d)
            if n > _STEP_FT and not seen[t]:
                q[t] = p + d * _STEP_FT / n
    return q


def _stretch(
    P: Floats, side: NDArray, z: NDArray, o: Floats, net: float, check: Callable[[], None]
) -> tuple:
    """One stretch of play: place, chance within six feet, and who has it, ten a second."""
    T = len(z)
    half = T // 2
    # Five looks a second: of each two moments the one that says more.
    z2, o2 = z[::2].copy(), o[::2].copy()
    rank = {"s": 2, "h": 1, "-": 0}
    up = np.array([rank[b] > rank[a] for a, b in zip(z[::2][:half], z[1::2][:half], strict=True)])
    z2[:half][up] = z[1::2][:half][up]
    o2[:half][up] = o[1::2][:half][up]
    w, c, s, who = _hills(P[::2], side[::2], z2, o2, net, check)
    q = _way(w, c, s, np.where((z2 == "s")[:, None], o2, np.nan))
    t, t5 = np.arange(T), np.arange(len(z2)) * 2
    q = np.stack([np.interp(t, t5, q[:, k]) for k in (0, 1)], 1)
    for _ in range(2):  # Rounds the corners a little.
        m = q.copy()
        m[1:-1] = 0.5 * q[1:-1] + 0.25 * (q[2:] + q[:-2])
        q = m
    # What is seen is where it is, if the way goes by it.
    seen = (z == "s") & (np.hypot(*(np.nan_to_num(o) - q).T) < _NEAR)
    q[seen] = o[seen]
    q = _held(q, seen)
    i = np.minimum(np.round(t / 2).astype(int), len(z2) - 1)
    return q, _mass(q[:, None], w[i], c[i], s[i])[:, 0], who[i]


def _rows(tracks: Sequence[Track], T: int) -> tuple[Floats, NDArray, NDArray]:
    """Paths to the net's rows; a row is used again as late as possible."""
    P = np.full((T, _ROWS, 2), np.nan, np.float32)
    side = np.full((T, _ROWS), 2)
    who = np.full((T, _ROWS), -1)
    free = np.full(_ROWS, -999)
    for track in sorted(tracks, key=lambda t: (t.start, -len(t.x))):
        a, b = track.start, min(T, track.start + len(track.x))
        k = int(np.where(free <= a, free, 10**9).argmin())
        if free[k] > a or b <= a:
            continue
        P[a:b, k] = np.stack([track.x, track.y], 1)[: b - a]
        side[a:b, k] = track.side if track.side >= 0 else 2
        who[a:b, k] = track.id
        free[k] = b
    return P, side, who


def play(tracks: Sequence[Track], T: int, rink: RinkForm) -> tuple[NDArray, list[tuple]]:
    """Which moments are play, and the faceoffs as (moment, x, y): the record's own
    faceoffs (clock.py), and the quiet before each."""
    length, width = rink["length"], rink["width"]
    cols: list[list[Any]] = [[] for _ in range(6)]
    paces: list[list[float]] = [[] for _ in range(T)]
    for i, track in enumerate(tracks):
        at = np.arange(track.start, track.start + len(track.x))
        k = (at % EVERY == 0) & (at < T) & ~np.isnan(track.x)
        if n := int(k.sum()):
            to_goal = np.hypot(
                np.abs(track.x[k] - length / 2) - (length / 2 - 11), track.y[k] - width / 2
            )
            goalie = np.median(to_goal) < 9
            for col, values in zip(
                cols,
                (at[k] // EVERY, [i] * n, [track.side] * n, track.x[k], track.y[k], [goalie] * n),
                strict=True,
            ):
                col.extend(values)
        if len(track.x) >= 5:
            speed = np.hypot(np.gradient(track.x), np.gradient(track.y)) * RATE
            for t, v in enumerate(speed[: max(0, T - track.start)], track.start):
                if np.isfinite(v):
                    paces[t].append(v)
    look, who, side = (np.array(c, np.int64) for c in cols[:3])
    ice = Ice(
        look, who, side, np.array(cols[3], float), np.array(cols[4], float),
        np.array(cols[5], bool), rink,
    )  # fmt: skip
    pace = np.array([np.median(v) if v else 0 for v in paces])
    pace = np.convolve(pace, np.ones(15) / 15, "same")[:T]
    slow = min(8.0, _SLOW * float(np.median(pace)))  # Against the game's own pace.
    on, drops = np.ones(T, bool), []
    drop: Drop
    for drop in _drops(ice):
        a, b = drop.start * EVERY, min(T - 1, drop.end * EVERY + 1)
        least = max(0, a - int(_QUIET_S * RATE))
        while a > least and pace[a - 1] < slow:
            a -= 1
        on[a:b] = False
        x, y = ice.dots[drop.dot]
        drops.append((b, float(x), float(y)))
    return on, drops


def everywhere(
    way: Sequence[Moment | None],
    tracks: Sequence[Track],
    rink: RinkForm,
    check: Callable[[], None] = lambda: None,
) -> list[Moment | None]:
    """way: the finders' path, ten a second, feet from the center dot; only what is seen
    (s) and hinted at (h) is taken from it. tracks: the skaters. check raises when the
    time is up.

    Back: at every moment of play one place, seen (s) as it was, else worked out (w) with
    the chance that the puck is within six feet. Nothing between plays unless seen."""
    T = len(way)
    if not T:
        return []
    _, sure = _settings()
    mid = np.array([rink["length"] / 2, rink["width"] / 2])
    # The net's own sheet: the center dot at (100, 42.5), whatever the rink's size.
    shift = mid - [100, 42.5]
    given = [m if m is not None and m.how in "sh" else None for m in way]
    z = np.array([m.how if m else "-" for m in given])
    o = np.array([[m.x, m.y] if m else [np.nan] * 2 for m in given], np.float32)
    o = o + [100, 42.5]
    on, drops = play(tracks, T, rink)
    P, side, who = _rows(tracks, T)
    P = P - shift
    z2 = z.copy()
    for t, x, y in drops:  # It lies on the dot when it is dropped.
        if t < T:
            on[t] = True
            if not (z2[max(0, t - 10) : t + 10] == "s").any():
                z2[t], o[t] = "s", [x - shift[0], y - shift[1]]
    out: list[Moment | None] = [m if m is not None and m.how == "s" else None for m in way]
    edges = np.flatnonzero(np.diff(np.r_[False, on, False].astype(np.int8)))
    for a, b in zip(edges[::2].tolist(), edges[1::2].tolist(), strict=True):
        if b - a < 4:
            continue
        net = rink["length"] / 2 - 11
        q, chance, has = _stretch(P[a:b].astype(np.float32), side[a:b], z2[a:b], o[a:b], net, check)
        q = q - [100, 42.5]
        for t in range(a, b):
            was, (x, y) = out[t], q[t - a]
            if was is not None and np.hypot(x - was.x, y - was.y) < _NEAR:
                continue  # Seen stays; one that no path fits is given up.
            curve = sure["h" if z[t] == "h" else "f"]
            men = sorted(
                (
                    (int(who[t, k]), float(has[t - a, k]))
                    for k in range(_ROWS)
                    if who[t, k] >= 0 and has[t - a, k] >= 0.1
                ),
                key=lambda one: -one[1],
            )[:3]
            out[t] = Moment(
                float(x), float(y), "w", float(np.interp(chance[t - a], *curve)),
                float(has[t - a, _ROWS]), tuple(men), None,
            )  # fmt: skip
    return out
