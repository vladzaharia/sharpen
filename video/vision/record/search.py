"""One search for the puck over the finders' whole lists.

The two lists of a look become one. Each place gets a chance from both scores, the
nearest skater and how often the same spot lights up over the film. A small net,
the judge, looks half a second before and after each place for a way through it.
Then every look of a stretch is solved at once, forward and backward.

The numbers in puck.json and the judge's weights were set on drawn games; the
judge also learned on our own film, on dates no count uses. It sees no person.
"""

from __future__ import annotations

import functools
import itertools
import json
import math
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np
from numpy.typing import NDArray

if TYPE_CHECKING:
    from onnxruntime import InferenceSession

Floats = NDArray[np.float64]
Single = NDArray[np.float32]
Ints = NDArray[np.int64]

_KEPT = 12  # Places of a look that the search solves over.
_EACH = 40  # Places of one finder's list in one look; no count lost one by it.
_BACK = 3  # A path may pass over two looks in which the puck was missed.
_LONG = 16  # The longest the puck is out of sight and still the same way.
_AREA = 16000.0  # Square feet of ice.
_PIECE, _LAP = 600, 60  # Looks solved as one, and the overlap on both sides.
_TOGETHER = 4  # Pieces solved side by side: memory goes with it, the result does not.
_SAME_FT = 1.5  # The two finders say one place.
# A chance of 0.2. Under it a place counts for no more than its finder says: the judge
# takes very weak places far too surely (puck-judge-again.md).
WEAK = -1.3863
_JUDGED, _AROUND = 400, 10  # Looks the judge takes at once, and what it needs beside them.
# Stands for no place: far off the ice, and no chance.
_NOWHERE, _NOTHING = 999.0, -99.0


@functools.cache
def _numbers() -> tuple[Floats, dict[str, float], Floats]:
    data = json.loads(Path(__file__).with_name("puck.json").read_text())
    return np.array(data["w"]), data["q"], np.array(data["honest"]).T


def joined(two: Floats, own: Floats) -> Floats:
    """Both finders' lists of one look (x, y, logit) as one: x, y, the second one's
    logit, our own's, not a number where one of them does not have the place."""
    a, b = (one[np.argsort(-one[:, 2])][:_EACH] for one in (two, own))
    out = np.full((len(a) + len(b), 4), np.nan)
    out[: len(a), :3] = a
    n, used = len(a), set[int]()
    if len(a) and len(b):
        far = np.hypot(b[:, None, 0] - a[:, 0], b[:, None, 1] - a[:, 1])
    for i in range(len(b)):
        j = int(far[i].argmin()) if len(a) else -1
        if j >= 0 and far[i, j] < _SAME_FT and j not in used:
            out[j, 3] = b[i, 2]
            used.add(j)
        else:
            out[n, :2], out[n, 3] = b[i, :2], b[i, 2]
            n += 1
    return out[:n]


def _spots(
    t: Ints, at: Floats, moments: int, looked: NDArray[np.bool_], lo: int, hi: int, cell: float
) -> Floats:
    """For each place: the share of looks between lo and hi looks away in which something
    lay on the same spot. Made by the film itself."""
    i = np.floor(at[:, 0] / cell).astype(np.int64) + 400
    j = np.floor(at[:, 1] / cell).astype(np.int64) + 400
    wide, big = 1000, 2 * moments + 7
    spot = i * wide + j
    keys = np.unique((spot * big + t)[np.fmax(at[:, 2], at[:, 3]) > -9])
    out, seen = np.zeros(len(t)), np.r_[0, np.cumsum(looked)]
    lo, hi = min(lo, moments), min(hi, moments)  # A film of a few seconds.

    def count(c: Ints, a: Ints, b: Ints) -> Ints:
        upto = np.searchsorted(keys, c * big + np.maximum(np.minimum(b, moments), 0))
        return np.asarray(upto - np.searchsorted(keys, c * big + np.maximum(a, 0)))

    def able(a: Ints, b: Ints) -> Ints:
        return np.asarray(seen[np.clip(b, 0, moments)] - seen[np.clip(a, 0, moments)])

    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            c = (i + di) * wide + j + dj
            both = count(c, t - hi, t - lo + 1) + count(c, t + lo, t + hi + 1)
            out += (1.0 if di == dj == 0 else 0.5) * both
    return np.asarray(out / np.maximum(20, able(t - hi, t - lo + 1) + able(t + lo, t + hi + 1)))


def _speaks(
    looks: Sequence[Floats | None], men: Sequence[Floats], stretches: Sequence[tuple[int, int]]
) -> tuple[Ints, Floats, Ints, Floats]:
    """Of every place of the film: its look, itself, how many its look has, and the numbers
    that speak for or against it."""
    moments = len(looks)
    n = np.array([0 if q is None else len(q) for q in looks], np.int64)
    at = np.concatenate([q for q in looks if q is not None and len(q)] or [np.zeros((0, 4))])
    t = np.repeat(np.arange(moments), n)
    looked = np.array([q is not None for q in looks])
    start = np.r_[0, np.cumsum(n)]
    near = np.full(len(t), 20.0)
    for k in range(moments):
        if n[k] and len(men[k]):
            q = at[start[k] : start[k + 1]]
            d = np.hypot(q[:, None, 0] - men[k][:, 0], q[:, None, 1] - men[k][:, 1])
            near[start[k] : start[k + 1]] = d.min(1)
    again = _spots(t, at, moments, looked, 30, moments, 0.6)
    still = np.zeros(len(t))  # A matter of moments: nothing beyond a break counts.
    for a, b in stretches:
        one = slice(start[a], start[b])
        still[one] = _spots(t[one] - a, at[one], b - a, looked[a:b], 3, 20, 0.4)
    two, own = np.nan_to_num(at[:, 2], nan=-4.0), np.nan_to_num(at[:, 3], nan=-3.5)
    best = np.full(moments, -9.0)
    np.maximum.at(best, t, two)
    close = np.exp(-near / 3.0)
    features = np.empty((len(t), 13))  # Filled one by one: a copy of the whole is 450 MB.
    features[:, 0] = 1.0
    features[:, 1] = two / 3
    features[:, 2] = (two / 3) ** 2 * np.sign(two)
    features[:, 3] = own / 3
    features[:, 4] = (own / 3) ** 2 * np.sign(own)
    features[:, 5] = np.isnan(at[:, 2])
    features[:, 6] = np.isnan(at[:, 3])
    features[:, 7] = np.log(again + 0.003) + 5.8
    features[:, 8] = still
    features[:, 9] = close
    features[:, 10] = near > 12
    features[:, 11] = two / 3 * close
    features[:, 12] = (two - best[t]) / 3
    return t, at, n, features


class JudgeError(Exception):
    """The judge itself did not open or could not answer: no other fault of the search."""


def open_judge(data: bytes) -> InferenceSession:
    import onnxruntime as ort

    ort.disable_telemetry_events()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    try:
        return ort.InferenceSession(data, options, providers=["CPUExecutionProvider"])
    except Exception as error:
        raise JudgeError from error


def chances(
    looks: Sequence[Floats | None],
    men: Sequence[Floats],
    judge: InferenceSession | None,
    check: Callable[[], None] = lambda: None,
    stretches: Sequence[tuple[int, int]] | None = None,
) -> tuple[Floats, Floats, Floats, Floats]:
    """x, y, log-odds and the finders' own log-odds of the places kept of each look,
    surest first by their plain chance. judge: None only where the search itself is tried out. stretches (from, to):
    the film between its breaks, the whole of it by default."""
    weights, _, _ = _numbers()
    moments = len(looks)
    if stretches is None:
        stretches = [(0, moments)]
    t, at, n, features = _speaks(looks, men, stretches)
    check()
    plain = features @ weights
    order = np.lexsort((-plain, t))
    rank = np.arange(len(t)) - np.r_[0, np.cumsum(n)][t[order]]
    order, rank = order[rank < _KEPT], rank[rank < _KEPT]
    row = t[order]
    x = np.full((moments, _KEPT), _NOWHERE, np.float32)
    y = x.copy()
    s = np.full((moments, _KEPT), _NOTHING, np.float32)
    top = s.copy()
    z = np.zeros((moments, _KEPT, len(weights)), np.float32)
    x[row, rank], y[row, rank] = at[order, 0], at[order, 1]
    s[row, rank], z[row, rank] = plain[order], features[order]
    top[row, rank] = np.fmax(at[order, 2], at[order, 3])
    if judge is not None:
        said = s.copy()
        for first, end in stretches:
            for a in range(first, end, _JUDGED):
                check()
                u, v = max(first, a - _AROUND), min(end, a + _JUDGED + _AROUND)
                fed = {"x": x[u:v], "y": y[u:v], "s": s[u:v], "z": z[u:v]}
                size = min(_JUDGED, end - a)
                try:
                    out: Any = judge.run(None, fed)[0]
                    # An answer that is no number would draw a path out of nothing.
                    if out.shape != fed["s"].shape or not np.isfinite(out).all():
                        raise ValueError("puck_judge_answer")
                    said[a : a + size] = out[a - u : a - u + size]
                except Exception as error:
                    raise JudgeError from error
        said = np.where(top < WEAK, np.minimum(said, top), said)
        s = np.where(s > -90, said, s)
    return x.astype(float), y.astype(float), s.astype(float), top.astype(float)


def _bell(d2: Any, spread: Any) -> Any:
    return np.exp(-0.5 * d2 / (spread * spread)) / (2 * math.pi * spread * spread)


def _search(x: Floats, y: Floats, gain: Floats, check: Callable[[], None]) -> Floats:
    """x, y, gain: looks x pieces x places. The chance of each place. A state is a place
    with the place it came from, one to three looks before, or with none."""
    q = _numbers()[1]
    moments, pieces, places = x.shape
    states = 1 + _BACK * places
    single = np.float32
    x, y = x.astype(single), y.astype(single)
    ahead = np.zeros((moments, pieces, places, states), single)
    any_way = np.zeros((moments, pieces, places), single)
    vx = np.zeros((moments, pieces, places, states), single)
    vy = np.zeros_like(vx)
    scale = np.zeros((moments + 1, pieces))
    unseen = np.zeros((moments, pieces))
    miss, stay = 1 - q["found"], 1 - q["lose"]
    anew, back = q["anew"] / _AREA, q["back"]
    steps: list[list[Single | None]] = [[None] * _BACK for _ in range(moments)]
    hops: list[list[Single | None]] = [[None] * (_LONG + 1) for _ in range(moments)]
    gaps = np.arange(2, _LONG + 1)
    over = q["lose"] * back * (1 - back) ** (gaps - 1)
    wide = q["gap_ft"] + q["gap_v"] * gaps * 0.1
    reach2 = (8 + 15.0 * gaps) ** 2
    carry = np.array(
        [
            q["lose"] * (1 - back) ** b + (stay * miss**b if b < _BACK else 0)
            for b in range(1, _LONG + 1)
        ]
    )

    def down(t: int, a: int) -> Floats:
        return np.asarray(np.exp(-(scale[t] - scale[a])))

    for t in range(moments):
        if not t % 100:
            check()
        lost = unseen[t - 1] * (1 - back * 0.25) if t else np.full(pieces, 0.5)
        came = unseen[t - 1] * back * 0.25 if t else np.full(pieces, 0.5)
        fresh = (came * anew)[:, None] * np.ones((1, places))
        if t > _LONG:
            old = any_way[t - _LONG - 1].sum(1) * q["lose"] * (1 - back) ** _LONG
            lost = lost + old * down(t, t - _LONG)
        for b in range(2, min(_LONG, t) + 1):
            if any_way[t - b].max() < 1e-6:
                continue
            d2 = (x[t][:, :, None] - x[t - b][:, None]) ** 2
            d2 += (y[t][:, :, None] - y[t - b][:, None]) ** 2
            i = b - 2
            hop = (over[i] * _bell(d2, wide[i]) * (d2 < reach2[i])).astype(single)
            hops[t][b] = hop
            fresh = (
                fresh + np.einsum("nji,ni->nj", hop, any_way[t - b]) * down(t, t - b + 1)[:, None]
            )
        v = np.zeros((pieces, places, states))
        v[:, :, 0] = fresh
        for b in range(1, min(_BACK, t) + 1):
            dx = x[t][:, :, None] - x[t - b][:, None]
            dy = y[t][:, :, None] - y[t - b][:, None]
            d2 = dx * dx + dy * dy
            seen = stay * q["found"] * miss ** (b - 1)
            free = (1 - q["fast"]) * _bell(d2, q["slow_ft"] * b**0.7) + q["fast"] * _bell(
                d2, q["fast_ft"] * b
            )
            free = free * (d2 < (15.0 * b + 1.5) ** 2) * seen
            off = (dx[..., None] - vx[t - b][:, None] * b) ** 2 + (
                dy[..., None] - vy[t - b][:, None] * b
            ) ** 2
            spread = q["sm_ft"] * b**0.6
            go = np.exp(single(-0.5 / spread**2) * off) * single(
                q["smooth"] * seen / (2 * math.pi * spread * spread)
            )
            go += ((1 - q["smooth"]) * free)[..., None].astype(single)
            go[..., 0] = free
            go *= (d2 < (15.0 * b + 1.5) ** 2)[..., None]
            steps[t][b - 1] = go
            at = slice(1 + (b - 1) * places, 1 + b * places)
            v[:, :, at] = (
                np.einsum("njis,nis->nji", go, ahead[t - b]) * down(t, t - b + 1)[:, None, None]
            )
            vx[t][:, :, at], vy[t][:, :, at] = dx / b, dy / b
        v *= gain[t][:, :, None]
        total = v.sum((1, 2)) + lost
        for b in range(1, min(_LONG, t) + 1):
            total = total + any_way[t - b].sum(1) * carry[b - 1] * down(t, t - b + 1)
        total = np.maximum(total, 1e-30)
        scale[t + 1] = scale[t] + np.log(total)
        ahead[t] = v / total[:, None, None]
        any_way[t] = ahead[t].sum(2)
        unseen[t] = lost / total
    after = np.ones((moments, pieces, places, states))
    none = np.ones((moments, pieces))
    for t in range(moments - 2, -1, -1):
        if not t % 100:
            check()
        d = down(t + 2, t + 1)
        again = gain[t + 1] * after[t + 1][:, :, 0]
        none[t] = (none[t + 1] * (1 - back * 0.25) + back * 0.25 * anew * again.sum(1)) * d
        end = np.zeros((pieces, places))
        for b in range(2, min(_LONG, moments - 1 - t) + 1):
            hop = hops[t + b][b]
            if hop is not None:
                part = np.einsum("nji,nj->ni", hop, gain[t + b] * after[t + b][:, :, 0])
                end += part * down(t + b + 1, t + 1)[:, None]
        if t + _LONG + 1 < moments:
            old = q["lose"] * (1 - back) ** _LONG * none[t + _LONG + 1]
            end += (old * down(t + _LONG + 2, t + 1))[:, None]
        else:
            end += (carry[moments - 2 - t] * down(moments, t + 1))[:, None]
        if t + _BACK + 1 < moments:
            steps[t + _BACK + 1] = [None] * _BACK
        w = np.zeros((pieces, places, states))
        for b in range(1, min(_BACK, moments - 1 - t) + 1):
            then = after[t + b][:, :, 1 + (b - 1) * places : 1 + b * places]
            then = then * gain[t + b][:, :, None]
            w += (
                np.einsum("njis,nji->nis", steps[t + b][b - 1], then)
                * down(t + b + 1, t + 1)[:, None, None]
            )
        after[t] = w + end[:, :, None]
    return np.asarray((ahead * after).sum(3))


def _path(
    x: Floats,
    y: Floats,
    s: Floats,
    check: Callable[[], None],
    piece: int = _PIECE,
    top: Floats | None = None,
) -> tuple[Floats, Floats, Floats, NDArray[np.str_]]:
    """One stretch without a break, solved in overlapping pieces. For each look: the
    place, the raw chance that the puck is within 3 ft of it, and s seen there, w on the
    way between two such places up to 0.8 s apart, - nothing."""
    q = _numbers()[1]
    moments = len(x)
    odds = np.exp(np.clip(q["trust"] * s + q["floor"], -30, 30))
    gain = np.where(s > -90, odds * _AREA, 0.0)
    count = max(1, math.ceil(moments / piece))
    long = min(moments, piece + 2 * _LAP) if count > 1 else moments
    first = [max(0, min(moments - long, i * piece - _LAP)) for i in range(count)]
    mass = np.zeros((moments, _KEPT))
    for h in range(0, count, _TOGETHER):
        part = first[h : h + _TOGETHER]
        at = np.array([np.arange(a, a + long) for a in part]).T
        said = _search(x[at], y[at], gain[at], check)
        for i, a in enumerate(part, h):
            u, v = i * piece, min(moments, (i + 1) * piece)
            mass[u:v] = said[u - a : v - a, i - h]
    apart = np.hypot(x[:, :, None] - x[:, None], y[:, :, None] - y[:, None])
    near = ((apart < 3) * mass[:, None]).sum(2) * (gain > 0)
    if top is not None:  # Where all that was found there is weak, so is the place.
        strong = np.where((apart < 3) & (gain > 0)[:, None], top[:, None], _NOTHING).max(2)
        said = 1 / (1 + np.exp(-np.maximum(strong, -30)))
        near = np.where(strong < WEAK, np.minimum(near, said), near)
    best, row = near.argmax(1), np.arange(moments)
    chance = near[row, best]
    px, py = x[row, best].copy(), y[row, best].copy()
    how = np.where(chance > 0, "s", "-").astype("<U1")
    out = np.minimum(chance, 1.0)
    named = np.flatnonzero(chance >= 0.5)
    for a, b in itertools.pairwise(named):
        if 1 < b - a <= 8:
            for t in range(a + 1, b):
                u = (t - a) / (b - a)
                px[t] = px[a] + (px[b] - px[a]) * u
                py[t] = py[a] + (py[b] - py[a]) * u
                out[t] = min(chance[a], chance[b]) * (1 - 0.05 * (b - a))
                how[t] = "w"
    return px, py, out, how


def solve(
    looks: Sequence[Floats | None],
    men: Sequence[Floats],
    stretches: Sequence[tuple[int, int]],
    judge: InferenceSession | None,
    check: Callable[[], None] = lambda: None,
) -> tuple[Floats, Floats, Floats, NDArray[np.str_]]:
    """The place of each look of each stretch (from, to), and its honest chance. looks:
    joined lists, None where a finder did not look. men: the skaters' places."""
    x, y, s, top = chances(looks, men, judge, check, stretches)
    raw, honest = _numbers()[2]
    px, py, chance = np.zeros(len(looks)), np.zeros(len(looks)), np.zeros(len(looks))
    how = np.full(len(looks), "-", "<U1")
    for a, b in stretches:
        px[a:b], py[a:b], c, how[a:b] = _path(x[a:b], y[a:b], s[a:b], check, top=top[a:b])
        chance[a:b] = np.interp(c, raw, honest)
    return px, py, np.where(how == "-", 0.0, chance), how
