"""Plays found by rule, from skaters' places in feet, five looks a second.

A row is a look, a track, a side (0, 1, or -1 when unknown) and a place on the
sheet of rinkmap.py. No name and no sweater number can enter, so none can leave.
A play that cannot be judged says why, and its measure is left out.
"""

from __future__ import annotations

import gzip
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from itertools import pairwise
from typing import Any

import numpy as np
from numpy.typing import ArrayLike, NDArray

from .rinkmap import Rink, Sheet

Floats = NDArray[np.float64]
Ints = NDArray[np.int64]

HZ = 5
MAX_ROWS = 1_000_000


@dataclass(frozen=True, slots=True)
class Rule:
    """Feet, seconds and feet a second. A change of any number is a new version."""

    version: int
    numbers: Mapping[str, float]
    # What is usual, by division, then by measure. Empty until it is measured.
    usual: Mapping[str, Mapping[str, float]] = field(default_factory=dict)


RULES: Mapping[str, Rule] = {
    # Missed looks are bridged this long. A play needs this share of its looks followed.
    "follow": Rule(1, {"bridge_s": 0.8, "share": 0.8, "before_s": 1, "after_s": 2}),
    "ends": Rule(1, {"lean_ft": 5, "side_skaters": 3, "block_s": 120, "seen_s": 60}),
    # In play a side has at most six on the ice. In warmup each keeps to its own half.
    "warmup": Rule(1, {"side_skaters": 7, "own_half": 0.9, "window_s": 30}),
    "stoppage": Rule(1, {"pace": 5, "held_s": 4, "window_s": 2, "skaters": 6}),
    "faceoff": Rule(1, {"apart_ft": 7, "dot_ft": 6, "pace": 3, "held_s": 2}),
    "attack": Rule(1, {"speed": 6, "together_s": 2, "net_side_ft": 2.5, "longest_s": 20}),
    "support": Rule(1, {"window_s": 2, "lane_ft": 4}),
    "forecheck": Rule(1, {"deep_ft": 20, "turn_speed": 3, "turn_s": 1, "apart_s": 8}),
    "backcheck": Rule(1, {"speed": 6, "within_s": 6, "net_side_ft": 1}),
    "change": Rule(
        1,
        {"boards_ft": 7, "half_bench_ft": 35, "together_s": 10, "skaters": 2}
        | {"same_s": 1, "same_ft": 6},
    ),
}


@dataclass(frozen=True, slots=True)
class End:
    """One period. right is the side that defends the +x end."""

    start: int
    end: int
    right: int | None
    lean_ft: float | None
    reason: str | None = None

    def toward(self, side: int) -> int | None:
        """The way a side attacks, as the sign of x."""
        return None if self.right is None else (-1 if side == self.right else 1)


@dataclass(frozen=True, slots=True)
class State:
    kind: str  # warmup, play, faceoff, stoppage, unknown
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class Play:
    """Times are looks, the end not included. Tracks are named by what they do."""

    kind: str
    start: int
    end: int
    side: int
    tracks: dict[str, int]
    measures: dict[str, float | int | bool]
    followed: float
    reason: str | None = None


@dataclass(frozen=True, slots=True)
class Game:
    ends: tuple[End, ...]
    states: tuple[State, ...]
    plays: tuple[Play, ...]


@dataclass(frozen=True, slots=True, eq=False)
class _Run:
    """One track without a long gap: smoothed place and speed at every look."""

    track: int
    side: int
    start: int
    x: Floats
    y: Floats
    vx: Floats
    vy: Floats
    goalie: bool

    @property
    def end(self) -> int:
        return self.start + len(self.x)


def _n(rule: str, number: str) -> float:
    return RULES[rule].numbers[number]


def _looks(rule: str, number: str) -> int:
    return round(_n(rule, number) * HZ)


# ---- Following -----------------------------------------------------------------


def _smooth(p: Floats) -> tuple[Floats, Floats]:
    """A parabola over seven looks. Returns place and speed."""
    n = min(7, len(p))
    if n < 3:
        return p.copy(), np.zeros(len(p))
    t = np.arange(n) - (n - 1) / 2
    basis = np.vander(t, 3, increasing=True)
    fit = np.linalg.pinv(basis)
    here = basis @ fit
    slope = np.vander(t, 3, increasing=True)[:, :2] @ np.diag([1.0, 2.0]) @ fit[1:] * HZ
    out, speed = np.empty(len(p)), np.empty(len(p))
    m = n // 2
    windows = np.lib.stride_tricks.sliding_window_view(p, n)
    out[m : m + len(windows)], speed[m : m + len(windows)] = windows @ here[m], windows @ slope[m]
    out[:m], speed[:m] = here[:m] @ p[:n], slope[:m] @ p[:n]
    tail = n - m - 1
    if tail:
        out[-tail:], speed[-tail:] = here[-tail:] @ p[-n:], slope[-tail:] @ p[-n:]
    return out, speed


class _Ice:
    """All runs of a game, with who is on the ice at each look."""

    def __init__(self, rows: Sequence[ArrayLike], sheet: Sheet) -> None:
        look, track, side = (np.asarray(a, np.int64) for a in rows[:3])
        x, y = (np.asarray(a, float) for a in rows[3:])
        if len({a.shape for a in (look, track, side, x, y)}) != 1 or look.ndim != 1:
            raise ValueError("Needs one look, track, side and place a row")
        if len(look) > MAX_ROWS or not np.isin(side, (-1, 0, 1)).all():
            raise ValueError("Not places of two sides")
        if len(look) and (look.min() < 0 or look.max() > 24 * 3600 * HZ):
            raise ValueError("Not looks of one game")
        if np.isinf(x).any() or np.isinf(y).any():
            raise ValueError("Not places on a sheet")
        kept = np.isfinite(x) & np.isfinite(y)
        kept &= (np.abs(x) <= sheet.length) & (np.abs(y) <= sheet.width)
        order = np.lexsort((look[kept], track[kept]))
        look, track, side, x, y = (a[kept][order] for a in (look, track, side, x, y))
        if ((np.diff(look) == 0) & (np.diff(track) == 0)).any():
            raise ValueError("A track is in two places")
        self.sheet = sheet
        self.looks = int(look.max()) + 1 if len(look) else 0
        self.runs: list[_Run] = []
        bridge = _looks("follow", "bridge_s")
        for rows_of in np.split(np.arange(len(look)), np.flatnonzero(np.diff(track)) + 1):
            if not len(rows_of):
                continue
            votes = side[rows_of]
            known = votes[votes >= 0]
            whose = int(2 * known.sum() > len(known)) if 2 * len(known) > len(votes) else -1
            breaks = np.flatnonzero(np.diff(look[rows_of]) > bridge + 1) + 1
            for run in np.split(rows_of, breaks):
                at = np.arange(look[run[0]], look[run[-1]] + 1)
                (px, vx), (py, vy) = (_smooth(np.interp(at, look[run], a[run])) for a in (x, y))
                crease = (np.abs(px) > sheet.length / 2 - 22) & (np.abs(py) < 10)
                goalie = len(at) >= 10 * HZ and crease.mean() > 0.9
                self.runs.append(
                    _Run(int(track[run[0]]), whose, int(at[0]), px, py, vx, vy, bool(goalie))
                )
        sizes = [len(r.x) for r in self.runs]
        at = np.concatenate([np.arange(r.start, r.end) for r in self.runs] or [np.zeros(0, int)])
        order = np.argsort(at, kind="stable")
        self.at = at[order]
        self.whose = np.repeat([r.side for r in self.runs], sizes).astype(int)[order]
        self.goalie = np.repeat([r.goalie for r in self.runs], sizes).astype(bool)[order]
        self.x, self.y, self.vx, self.vy = (
            np.concatenate([getattr(r, k) for r in self.runs] or [np.zeros(0)])[order]
            for k in ("x", "y", "vx", "vy")
        )
        self.of = np.repeat(np.arange(len(sizes)), sizes)[order]
        self.first = np.searchsorted(self.at, np.arange(self.looks + 1))

    def here(self, look: int) -> slice:
        return slice(int(self.first[look]), int(self.first[look + 1]))

    def skaters(self, look: int, side: int) -> list[_Run]:
        s = self.here(look)
        return [self.runs[i] for i in self.of[s][(self.whose[s] == side) & ~self.goalie[s]]]

    def count(self, some: NDArray[np.bool_]) -> Ints:
        return np.bincount(self.at[some], minlength=self.looks)

    def mean(self, values: Floats, some: NDArray[np.bool_]) -> Floats:
        """At each look. Not a number where nobody is."""
        with np.errstate(invalid="ignore"):
            total = np.bincount(self.at[some], values[some], minlength=self.looks)
            return np.asarray(total / self.count(some), float)

    def followed(self, runs: Sequence[_Run], start: int, end: int) -> float:
        """The share of looks with everyone followed, short gaps bridged."""
        first, last = max([start, *(r.start for r in runs)]), min([end, *(r.end for r in runs)])
        return round(max(0, last - first) / max(1, end - start), 2)


def _spans(flags: NDArray[np.bool_]) -> list[tuple[int, int]]:
    edges = np.flatnonzero(np.diff(np.r_[False, flags, False].astype(np.int8)))
    return [(int(a), int(b)) for a, b in edges.reshape(-1, 2)]


def _place(run: _Run, look: int) -> tuple[float, float, float, float]:
    i = look - run.start
    return float(run.x[i]), float(run.y[i]), float(run.vx[i]), float(run.vy[i])


def _apart(a: _Run, b: _Run, look: int) -> float:
    p, q = _place(a, look), _place(b, look)
    return float(np.hypot(p[0] - q[0], p[1] - q[1]))


# ---- Which end each side defends -----------------------------------------------


def _ends(ice: _Ice, periods: Sequence[tuple[int, int]] | None) -> tuple[End, ...]:
    need = _n("ends", "side_skaters")
    sides = [ice.whose == s for s in (0, 1)]
    lean = ice.mean(ice.x, sides[0]) - ice.mean(ice.x, sides[1])
    lean[(ice.count(sides[0]) < need) | (ice.count(sides[1]) < need)] = np.nan
    if periods is None:
        periods = _periods(lean)
    out = []
    for start, end in periods:
        end = min(end, ice.looks)
        part = lean[start:end]
        seen = part[np.isfinite(part)]
        if len(seen) < _looks("ends", "seen_s"):
            out.append(End(start, end, None, None, "sides not seen long enough"))
            continue
        average = float(seen.mean())
        blocks = _blocks(part)
        reason = None
        if abs(average) < _n("ends", "lean_ft"):
            reason = "neither side sits deeper"
        elif any(b * average < 0 for b in blocks if np.isfinite(b)):
            reason = "the sides change ends inside the period"
        right = int(average < 0)
        for run in ice.runs:
            inside = min(run.end, end) - max(run.start, start)
            if run.goalie and run.side >= 0 and inside >= 30 * HZ and reason is None:
                if (run.x.mean() > 0) != (run.side == right):
                    reason = "a goalie stands at the other end"
        out.append(End(start, end, None if reason else right, round(average, 1), reason))
    return tuple(out)


def _blocks(lean: Floats) -> list[float]:
    """The average over each two minutes, if a quarter of them was seen."""
    size = _looks("ends", "block_s")
    out = []
    for start in range(0, max(1, len(lean) - size // 2), size):
        part = lean[start : start + size]
        part = part[np.isfinite(part)]
        out.append(float(part.mean()) if len(part) >= size // 4 else np.nan)
    return out


def _periods(lean: Floats) -> list[tuple[int, int]]:
    """Without a clock: a new period where the lean turns over and stays so."""
    size = _looks("ends", "block_s")
    known = [(i, b > 0) for i, b in enumerate(_blocks(lean)) if np.isfinite(b)]
    cuts = [0]
    for k in range(1, len(known) - 1):
        (i, was), (j, now) = known[k - 1], known[k]
        if was == now or known[k + 1][1] != now or (k > 1 and known[k - 2][1] != was):
            continue
        # The turn is where the lean so far is the most to the old side.
        first = i * size
        run = np.cumsum(np.nan_to_num(lean[first : (j + 1) * size]))
        cuts.append(first + int(run.argmax() if was else run.argmin()) + 1)
    return list(pairwise([*cuts, len(lean)]))


# ---- The state of play ---------------------------------------------------------


def _middle(values: Floats, looks: int) -> Floats:
    """A moving average that skips looks with nobody."""
    seen = np.isfinite(values)
    kernel = np.ones(min(looks | 1, max(1, len(values))))
    total = np.convolve(np.where(seen, values, 0), kernel, "same")
    count = np.convolve(seen.astype(float), kernel, "same")
    return np.where(count > 0, total / np.maximum(count, 1), np.nan)


def _dots(sheet: Sheet) -> Floats:
    neutral, end = sheet.blue - 5.5, sheet.length / 2 - 31
    return np.array(
        [(0, 0), *((a * x, b) for x in (neutral, end) for a in (-1, 1) for b in (-22, 22))]
    )


def _faceoffs(ice: _Ice) -> list[tuple[int, int, float, float, float]]:
    """Start, end, the dot, and how far the pair's middle was from it."""
    slow = (np.hypot(ice.vx, ice.vy) < _n("faceoff", "pace")) & ~ice.goalie
    dots = _dots(ice.sheet)
    held = np.full(ice.looks, -1)
    miss = np.full(ice.looks, np.nan)
    for look in range(ice.looks):
        s = ice.here(look)
        a, b = (np.flatnonzero(slow[s] & (ice.whose[s] == side)) + s.start for side in (0, 1))
        if not len(a) or not len(b):
            continue
        dx, dy = ice.x[a][:, None] - ice.x[b], ice.y[a][:, None] - ice.y[b]
        i, j = np.nonzero(np.hypot(dx, dy) < _n("faceoff", "apart_ft"))
        if not len(i):
            continue
        mx, my = (ice.x[a[i]] + ice.x[b[j]]) / 2, (ice.y[a[i]] + ice.y[b[j]]) / 2
        far = np.hypot(mx[:, None] - dots[:, 0], my[:, None] - dots[:, 1])
        k, dot = np.unravel_index(far.argmin(), far.shape)
        if far[k, dot] < _n("faceoff", "dot_ft"):
            held[look], miss[look] = dot, far[k, dot]
    out = []
    for dot, (x, y) in enumerate(dots):
        for start, end in _spans(_bridge(held == dot, HZ // 2)):
            if end - start >= _looks("faceoff", "held_s"):
                off = float(np.nanmedian(miss[start:end]))
                out.append((start, end, float(x), float(y), round(off, 1)))
    return sorted(out)


def _bridge(flags: NDArray[np.bool_], looks: int) -> NDArray[np.bool_]:
    flags = flags.copy()
    for start, end in _spans(~flags):
        if end - start <= looks and start > 0 and end < len(flags):
            flags[start:end] = True
    return flags


def _states(
    ice: _Ice, faceoffs: Sequence[tuple[int, int, float, float, float]]
) -> tuple[State, ...]:
    sided = (ice.whose >= 0) & ~ice.goalie
    kinds = np.full(ice.looks, "play", dtype="<U8")
    pace = _middle(ice.mean(np.hypot(ice.vx, ice.vy), sided), _looks("stoppage", "window_s"))
    for start, end in _spans(_bridge(pace < _n("stoppage", "pace"), HZ // 2)):
        if end - start >= _looks("stoppage", "held_s"):
            kinds[start:end] = "stoppage"

    window = _looks("warmup", "window_s")
    counts = [_middle(ice.count(sided & (ice.whose == s)).astype(float), window) for s in (0, 1)]
    right = [_middle(ice.mean((ice.x > 0).astype(float), ice.whose == s), window) for s in (0, 1)]
    half = _n("warmup", "own_half")
    apart = [(right[a] >= half) & (right[1 - a] <= 1 - half) for a in (0, 1)]
    many = np.minimum(*counts) >= _n("warmup", "side_skaters")
    for start, end in _spans(_bridge((apart[0] | apart[1]) & many, window)):
        if end - start >= window:
            kinds[start:end] = "warmup"

    for start, end, *_ in faceoffs:
        kinds[start:end] = np.where(kinds[start:end] == "warmup", "warmup", "faceoff")
    seen = _middle(ice.count(sided).astype(float), _looks("stoppage", "window_s"))
    kinds[seen < _n("stoppage", "skaters")] = "unknown"
    cuts = np.flatnonzero(kinds[1:] != kinds[:-1]) + 1
    return tuple(
        State(str(kinds[a]), int(a), int(b)) for a, b in pairwise([0, *cuts, ice.looks]) if b > a
    )


# ---- Attacks, and what hangs on them -------------------------------------------


@dataclass(frozen=True, slots=True)
class _Entry:
    look: int
    side: int
    way: int
    crossed: tuple[tuple[int, _Run], ...]  # The lead first.


def _entries(ice: _Ice) -> list[_Entry]:
    """A skater and a teammate go into a zone together, whoever defends it."""
    line = ice.sheet.blue - 0.5
    found: dict[tuple[int, int], list[tuple[int, _Run]]] = {}
    for run in ice.runs:
        if run.side < 0 or len(run.x) < 2:
            continue
        for way in (-1, 1):
            deep = run.x * way > line
            into = np.flatnonzero(deep[1:] & ~deep[:-1]) + 1
            for i in into[run.vx[into] * way > _n("attack", "speed")]:
                found.setdefault((run.side, way), []).append((run.start + int(i), run))
    out = []
    for (side, way), crossings in found.items():
        crossings.sort(key=lambda c: (c[0], c[1].track))
        i = 0
        while i < len(crossings):
            look = crossings[i][0]
            end = i
            together: dict[int, tuple[int, _Run]] = {}
            while end < len(crossings) and crossings[end][0] - look <= _looks(
                "attack", "together_s"
            ):
                together.setdefault(crossings[end][1].track, crossings[end])
                end += 1
            if len(together) > 1:
                out.append(_Entry(look, side, way, tuple(together.values())))
            i = end
    return sorted(out, key=lambda e: (e.look, e.side))


def _attack(ice: _Ice, entry: _Entry) -> tuple[Play, list[Play]]:
    look, way, side = entry.look, entry.way, entry.side
    lead = entry.crossed[0][1]
    line = ice.sheet.blue - 0.5
    x, y, vx, vy = _place(lead, look)
    # Over when no attacker is in the zone. A lost track counts as gone.
    end = look
    stop = min(ice.looks, look + _looks("attack", "longest_s"))
    while end < stop:
        s = ice.here(end)
        if end > look + HZ and not ((ice.whose[s] == side) & (ice.x[s] * way > line)).any():
            break
        end += 1

    start, last = look - _looks("follow", "before_s"), look + _looks("follow", "after_s")
    share = _n("follow", "share")
    behind = line + 0.5 - _n("attack", "net_side_ft")
    others = ice.skaters(look, 1 - side)
    back = [d for d in others if _place(d, look)[0] * way >= behind]
    tracks = {"lead": lead.track}
    measures: dict[str, float | int | bool] = {
        "attackers": len(entry.crossed),
        "defenders": len(back),
        "speed": round(float(np.hypot(vx, vy)), 1),
        "in_zone_s": (end - look) / HZ,
    }
    reason = None
    if back:
        near = min(back, key=lambda d: _apart(lead, d, look))
        tracks["defender"] = near.track
        followed = ice.followed([lead, near], start, last)
        if followed < share:
            reason = "not followed"
        else:
            measures["gap_ft"] = round(_apart(lead, near, look), 1)
    else:
        followed, reason = ice.followed([lead], start, last), "no defender seen"
    attack = Play("attack", look, max(end, look + 1), side, tracks, measures, followed, reason)
    more = [_support(ice, entry), _backcheck(ice, entry, others)]
    return attack, [p for p in more if p]


def _support(ice: _Ice, entry: _Entry) -> Play | None:
    """The lead stands in for whoever has the puck, which cannot be seen."""
    look, lead = entry.look, entry.crossed[0][1]
    mates = [m for m in ice.skaters(look, entry.side) if m is not lead]
    if not mates:
        return None
    mate = min(mates, key=lambda m: _apart(lead, m, look))
    end = look + _looks("support", "window_s")
    followed = ice.followed([lead, mate], look, end)
    tracks = {"lead": lead.track, "mate": mate.track}
    if followed < _n("follow", "share"):
        return Play("support", look, end, entry.side, tracks, {}, followed, "not followed")
    span = range(look, min(end, lead.end, mate.end))
    (x, y, *_), (mx, my, *_) = _place(lead, look), _place(mate, look)
    dx, dy = mx - x, my - y
    apart = float(np.hypot(dx, dy))
    open_lane = True
    for other in ice.skaters(look, 1 - entry.side):
        ox, oy, *_ = _place(other, look)
        t = ((ox - x) * dx + (oy - y) * dy) / max(apart**2, 1e-6)
        off = np.hypot(ox - x - t * dx, oy - y - t * dy)
        open_lane &= not (0 < t < 1 and off < _n("support", "lane_ft"))
    measures: dict[str, float | int | bool] = {
        "distance_ft": round(float(np.median([_apart(lead, mate, i) for i in span])), 1),
        # 0 is straight ahead of the lead, 180 straight behind.
        "angle": round(float(np.degrees(np.arctan2(abs(dy), dx * entry.way)))),
        "lane_open": bool(open_lane),
    }
    return Play("support", look, end, entry.side, tracks, measures, followed)


def _backcheck(ice: _Ice, entry: _Entry, others: Sequence[_Run]) -> Play | None:
    """Does a skater caught up ice get between the last attacker and the net?"""
    look, way = entry.look, entry.way
    late_at, late = entry.crossed[-1]
    x, *_ = _place(late, late_at)
    chasing = [
        d
        for d in others
        if d.end > late_at
        and _place(d, late_at)[0] * way < x * way
        and _place(d, late_at)[2] * way > _n("backcheck", "speed")
    ]
    if not chasing:
        return None
    back = min(chasing, key=lambda d: _apart(late, d, late_at))
    end = late_at + _looks("backcheck", "within_s")
    tracks = {"late": late.track, "back": back.track}
    measures: dict[str, float | int | bool] = {
        "behind_ft": round((x - _place(back, late_at)[0]) * way, 1),
        "speed": round(float(np.hypot(*_place(back, late_at)[2:])), 1),
    }
    done = None
    for i in range(late_at, min(end, late.end, back.end)):
        if (_place(back, i)[0] - _place(late, i)[0]) * way > _n("backcheck", "net_side_ft"):
            done = i
            break
    # Once it has happened, what follows need not be seen.
    stop = end if done is None else done + 1
    followed = ice.followed([late, back], late_at, stop)
    if followed < _n("follow", "share"):
        return Play("backcheck", look, stop, 1 - entry.side, tracks, {}, followed, "not followed")
    measures["net_side"] = done is not None
    if done is not None:
        measures["took_s"] = (done - late_at) / HZ
    return Play("backcheck", look, stop, 1 - entry.side, tracks, measures, followed)


# ---- Forecheck -----------------------------------------------------------------


def _forechecks(ice: _Ice, ends: Sequence[End]) -> list[Play]:
    """Who goes first, second and stays high when the other side turns back up ice.

    The skater who turns deep in his own end stands in for whoever has the puck.
    """
    turns = []
    speed, wait = _n("forecheck", "turn_speed"), _looks("forecheck", "turn_s")
    deep = ice.sheet.length / 2 - 11 - _n("forecheck", "deep_ft")
    for run in ice.runs:
        if run.side < 0 or run.goalie:
            continue
        for period in ends:
            way = period.toward(1 - run.side)
            if way is None:
                continue
            v = run.vx * way
            for i in np.flatnonzero((v[:-1] > 0) & (v[1:] <= 0)) + 1:
                look = run.start + int(i)
                if not period.start <= look < period.end or run.x[i] * way < deep:
                    continue
                if v[max(0, i - wait) : i].max() > speed and v[i : i + wait + 1].min() < -speed:
                    turns.append((look, run, way))
    out: list[Play] = []
    last: dict[int, int] = {}
    share = _n("follow", "share")
    for look, run, way in sorted(turns, key=lambda t: (t[0], t[1].track)):
        side = 1 - run.side
        if look - last.get(side, -(10**6)) < _looks("forecheck", "apart_s"):
            continue
        s = ice.here(look)
        zone = (ice.whose[s] == side) & (ice.x[s] * way > ice.sheet.blue)
        if not zone.any():
            continue
        last[side] = look
        start, end = look - _looks("follow", "before_s"), look + _looks("follow", "after_s")
        chase = sorted(ice.skaters(look, side), key=lambda r: _apart(r, run, look))
        tracks = {"turns": run.track, "first": chase[0].track}
        measures: dict[str, float | int | bool] = {"in_zone": int(zone.sum())}
        reason = None
        if len(chase) < 3:
            followed, reason = ice.followed([run, *chase], start, end), "fewer than three seen"
        else:
            high = chase[2]  # The third in. The rest are the two at the blue line.
            tracks |= {"second": chase[1].track, "high": high.track}
            followed = ice.followed([run, chase[0], chase[1], high], start, end)
            if followed < share:
                reason = "not followed"
            else:
                measures |= {
                    "first_ft": round(_apart(chase[0], run, look), 1),
                    "second_ft": round(_apart(chase[1], run, look), 1),
                    # Inside the zone is more than nothing.
                    "high_ft": round(_place(high, look)[0] * way - ice.sheet.blue, 1),
                }
        out.append(Play("forecheck", start, end, side, tracks, measures, followed, reason))
    return out


# ---- Line changes --------------------------------------------------------------


def _changes(ice: _Ice, bench: str | None, attacks: Sequence[Play]) -> list[Play]:
    """Two or more leave and two or more arrive at the bench together."""
    if bench is None:
        return []
    sign = 1 if bench == "far" else -1

    def at_bench(x: float, y: float) -> bool:
        near = y * sign > ice.sheet.width / 2 - _n("change", "boards_ft")
        return near and abs(x) < _n("change", "half_bench_ft")

    out = []
    for side in (0, 1):
        runs = [r for r in ice.runs if r.side == side and not r.goalie and len(r.x) >= HZ]
        off = [r for r in runs if r.end < ice.looks and at_bench(r.x[-1], r.y[-1])]
        on = [r for r in runs if r.start > 0 and at_bench(r.x[0], r.y[0])]
        # A track that breaks and starts again at one place is one skater, not two.
        for a in list(off):
            for b in on:
                gap = b.start - a.end + 1
                if not 0 < gap <= _looks("change", "same_s"):
                    continue
                dx = b.x[0] - a.x[-1] - a.vx[-1] * gap / HZ
                dy = b.y[0] - a.y[-1] - a.vy[-1] * gap / HZ
                if np.hypot(dx, dy) < _n("change", "same_ft"):
                    off.remove(a)
                    on.remove(b)
                    break
        moves = sorted(
            [(r.end - 1, "off", r) for r in off] + [(r.start, "on", r) for r in on],
            key=lambda m: (m[0], m[1], m[2].track),
        )
        i = 0
        while i < len(moves):
            first = moves[i][0]
            group = [m for m in moves[i:] if m[0] - first <= _looks("change", "together_s")]
            left, came = ([m for m in group if m[1] == k] for k in ("off", "on"))
            if min(len(left), len(came)) < _n("change", "skaters"):
                i += 1
                continue
            last = group[-1][0] + 1
            tracks = {f"off{n}": m[2].track for n, m in enumerate(left, 1)}
            tracks |= {f"on{n}": m[2].track for n, m in enumerate(came, 1)}
            out.append(
                Play(
                    "change",
                    first,
                    last,
                    side,
                    tracks,
                    {
                        "off": len(left),
                        "on": len(came),
                        # Fewest left on the ice, and whether the other side came at them.
                        "cover": min(len(ice.skaters(k, side)) for k in range(first, last)),
                        "attacked": any(
                            a.side != side and first <= a.start < last for a in attacks
                        ),
                    },
                    1.0,
                )
            )
            i += len(group)
    return out


# ---- A game --------------------------------------------------------------------


def find_plays(
    look: ArrayLike,
    track: ArrayLike,
    side: ArrayLike,
    x: ArrayLike,
    y: ArrayLike,
    *,
    sheet: Sheet | None = None,
    bench: str | None = None,
    periods: Sequence[tuple[int, int]] | None = None,
) -> Game:
    """Everything the rules see in one game. Periods are looks, if a clock gave them."""
    if periods and (
        any(not 0 <= a < b for a, b in periods) or any(a[1] > b[0] for a, b in pairwise(periods))
    ):
        raise ValueError("Periods follow one another")
    ice = _Ice((look, track, side, x, y), sheet or Sheet())
    if not ice.looks:
        return Game((), (), ())
    ends = _ends(ice, periods)
    faceoffs = _faceoffs(ice)
    states = _states(ice, faceoffs)
    kind = np.concatenate([np.full(s.end - s.start, s.kind, dtype="<U8") for s in states])
    plays: list[Play] = []
    for entry in _entries(ice):
        if kind[entry.look] in ("warmup", "faceoff", "stoppage"):
            continue
        period = next((e for e in ends if e.start <= entry.look < e.end), None)
        way = period.toward(entry.side) if period else None
        if period is None or way is None:
            lead = {"lead": entry.crossed[0][1].track}
            why = (period and period.reason) or "between periods"
            plays.append(
                Play("crossing", entry.look, entry.look + 1, entry.side, lead, {}, 0.0, why)
            )
        elif way == entry.way:
            attack, more = _attack(ice, entry)
            plays += [attack, *more]
    attacks = [p for p in plays if p.kind == "attack"]
    plays += [p for p in _forechecks(ice, ends) if kind[p.start + HZ] in ("play", "unknown")]
    plays += [p for p in _changes(ice, bench, attacks) if kind[p.start] != "warmup"]
    for start, end, dx, dy, off in faceoffs:
        if kind[start] == "faceoff":
            measures: dict[str, float | int | bool] = {"dot_x": dx, "dot_y": dy, "off_ft": off}
            plays.append(Play("faceoff", start, end, -1, {}, measures, 1.0))
    return Game(ends, states, tuple(sorted(plays, key=lambda p: (p.start, p.kind, p.side))))


# ---- The file ------------------------------------------------------------------


def write(
    rink: Rink, game: Game, rows: tuple[ArrayLike, ArrayLike, ArrayLike, ArrayLike, ArrayLike]
) -> bytes:
    """Places to a tenth of a foot, sides and plays. The caller has no way to add a number."""
    look, track, side = (np.asarray(a, np.int64) for a in rows[:3])
    x, y = (np.asarray(a, float) for a in rows[3:])
    kept = np.isfinite(x) & np.isfinite(y)
    order = np.lexsort((look[kept], track[kept]))
    look, track, side, x, y = (a[kept][order] for a in (look, track, side, x, y))
    tracks = []
    for part in np.split(np.arange(len(look)), np.flatnonzero(np.diff(track)) + 1):
        if len(part):
            # Steps from the look before. They are small, and pack to a fifth.
            columns = [np.diff(a[part], prepend=0) for a in (look, *np.rint((x * 10, y * 10)))]
            tracks.append(
                [int(track[part[0]]), int(np.median(side[part]))]
                + [[int(v) for v in column] for column in columns]
            )

    def second(looks: int) -> float:
        return looks / HZ

    record: dict[str, Any] = {
        "kind": "rink-plays",
        "version": 1,
        "sheet": {"id": rink.sheet_id, "version": rink.version},
        "hz": HZ,
        "rules": {name: rule.version for name, rule in RULES.items()},
        "ends": [
            [second(e.start), second(e.end), e.right, e.lean_ft, e.reason] for e in game.ends
        ],
        "states": [[s.kind, second(s.start), second(s.end)] for s in game.states],
        "plays": [
            {
                "kind": p.kind,
                "start": second(p.start),
                "end": second(p.end),
                "side": p.side,
                "tracks": p.tracks,
                "measures": p.measures,
                "followed": p.followed,
            }
            | ({"reason": p.reason} if p.reason else {})
            for p in game.plays
        ],
        "tracks": tracks,
    }
    return gzip.compress(json.dumps(record, separators=(",", ":")).encode(), 6, mtime=0)
