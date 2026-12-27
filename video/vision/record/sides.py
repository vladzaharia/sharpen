"""Whose skater somebody without a side is, or that he is staff, by his whole stay.

A path alone often says too little: another shade of a sweater, looks that name no
color. A stay on the ice says more: every look at it, the measured shade beside the
side's own people, how many each side has without him, where he stood and how long.
What stays open has no side, and nobody is called staff on a color alone. Whoever
lives at a net is no staff: a goalie wears any color, and his side is the one that
defends his end.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from typing import NamedTuple

import numpy as np
from numpy.typing import NDArray

from ..roles import STRIPED
from ..sweater import Worn
from .carry import NumberRow
from .form import RATE, Kind, Look, PathMinute, PathRow, Shift, Side, number_and_color
from .judge import PLAYER
from .paths import (
    ALIKE,
    BOARDS_FT,
    COLOR_SHARE,
    GOAL_LINE,
    HINTED_FT,
    MIN_COLORED,
    MIN_STRIPED,
    MOVING_FT,
    STRIPED_SHARE,
    Hints,
    crease,
    spread,
    tracks,
)

type Floats = NDArray[np.float64]
type Chances = tuple[float, float, float]  # Side a, side b, staff.

_STAFF = 0.90  # How sure staff is told; the statistics count nobody below it out.
_BEFORE: Chances = (0.45, 0.45, 0.10)  # Before anything is known of a stay without a side.
# How often a whole stay reads as the side's own color, one mistaken for it, another
# side's, or any other. Staff wears anything.
_PLAYER = {"own": 0.92, "alike": 0.05, "other": 0.003, "third": 0.02}
_ANYBODY = {"own": 0.10, "alike": 0.12, "other": 0.10, "third": 0.60}
_CLOSE = 0.70  # A stay whose measured shade lies among a side's own, though named otherwise.
_AMONG = 90  # Percent of the side's own people who lie as near its middle shade.
_FARTHER = 2.0  # And this much farther from the other side's.
_FEW = 4  # People of a side with a measured shade, before it has a middle.
_COUNT_MOMENTS = 200  # Moments of a stay that say one independent thing of the count.
_COUNT_MOST = 3.0
_LONG = 900  # A stay shorter than this says nothing by its length or place.
_AT_BOARDS = 0.6
_STANDS = 6.0  # How much oftener staff stands at the boards all along than a player does.
_STRIPED = 20.0  # How much oftener a stay shows stripes now and then with an official.
_NUMBERED = 20.0  # How much oftener a player carries a number that was surely read.
_NUMBER_SURE = 84
_ODD = 0.95  # A side against the color he wears, or with no one color, needs this much.
_JOINED = 88  # How sure a side is told at most that a path does not wear itself.
_IN = 0.8  # The part of a path that lies in the stay which judges it.
_FEW_THEIRS = 0.05  # Somebody else for less of a stay of staff leaves it one.
_AT_NET = 0.5  # This much of a stay at a net, and he is no staff.
_GOALIE = 0.85  # And this much of a long one is a goalie.
_BLOCK = 100  # Moments over which the sides' places are one independent thing.
_END_MOST = 0.95  # How sure the end he guards tells a goalie's side at most.


class _Stay(NamedTuple):
    colors: Counter[int]
    shade: Floats | None
    xy: Floats
    numbered: bool
    hints: list[int]  # The counts of the four hints.


def _named(looks: list[Look]) -> dict[int, list[tuple[int, int]]]:
    """Each path's moments with a readable color."""
    out: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for seconds, spots in looks:
        for spot in spots or ():
            color = number_and_color(spot)[1]
            if color is not None and spot[0] is not None:
                out[spot[0]].append((math.floor(seconds * RATE + 0.5), color))
    return out


def _shade(worn: Worn, parts: list[int]) -> Floats | None:
    cloth = [trunk for path in parts for _, trunk in worn.get(path, [])]
    return np.median(np.log(np.maximum(cloth, 1e-3)), axis=0) if len(cloth) >= MIN_COLORED else None


def _logs(chances: Chances) -> Floats:
    return np.log(np.array(chances))


def _striped(hints: list[int], least: int, share: float) -> bool:
    return hints[STRIPED] >= max(least, share * sum(hints[1:]))


def _by_color(stay: _Stay, codes: tuple[int, int], near: tuple[bool, bool]) -> Floats:
    n = stay.colors.total()
    if n < MIN_COLORED:
        return np.zeros(3)
    color, most = stay.colors.most_common(1)[0]
    if most < COLOR_SHARE * n:
        return np.zeros(3)
    alike = [frozenset((color, code)) in ALIKE for code in codes]
    player, staff = [], 0.0
    for me in (0, 1):
        if color == codes[me]:
            how = "own"
        elif color == codes[1 - me]:
            how = "other"
        else:
            how = "alike" if alike[me] else "third"
        player.append(_PLAYER[how])
        staff = max(staff, _ANYBODY[how])
        if how in ("alike", "third") and near[me]:
            player[-1] = _CLOSE
    return _logs((player[0], player[1], _ANYBODY["own"] if color in codes else staff))


def _by_count(shift: Shift, on: Floats, usual: Floats) -> Floats:
    """Whether a side lacked one while he was there. Learned from how many a side has here."""
    at = slice(shift["on"], shift["off"] + 1)
    size = shift["off"] + 1 - shift["on"]
    out = np.zeros(3)
    for side in (0, 1):
        n = on[side, at].astype(int)
        gain = np.log(usual[np.minimum(n + 1, len(usual) - 1)] / usual[n])
        out[side] = gain.mean() * min(size / _COUNT_MOMENTS, _COUNT_MOST)
    return out


def _by_stay(stay: _Stay, shift: Shift, long: Floats, length: float, width: float) -> Floats:
    """Staff stands at the boards, stays long, and has no number."""
    out = np.zeros(3)
    size = shift["off"] + 1 - shift["on"]
    if size >= _LONG and len(stay.xy):
        x, y = stay.xy.T
        edge = np.minimum.reduce([x, length - x, y, width - y]) <= BOARDS_FT
        if edge.mean() >= _AT_BOARDS:
            out[2] += math.log(_STANDS)
        # Half of staff stays longer than any player does.
        out[2] += math.log(0.5 * (len(long) + 2) / (float((long >= size).sum()) + 1))
        out[2] = min(out[2], math.log(_STANDS) + _COUNT_MOST)
    if _striped(stay.hints, 3, 0.4):
        out[2] += math.log(_STRIPED)
    if stay.numbered:
        out[2] -= math.log(_NUMBERED)
    return out


def _stranger(colors: Counter[int], hints: list[int], stay: _Stay, codes: tuple[int, int]) -> bool:
    """Whether a path in a stay of staff is somebody else: one person wears one shirt."""
    if _striped(hints, 1, 0.4):
        return False
    if _striped(stay.hints, 3, 0.4) and sum(hints[1:]) >= MIN_COLORED:
        return True
    if colors.total() < MIN_COLORED:
        return False
    color, most = colors.most_common(1)[0]
    odd = color in codes or color != stay.colors.most_common(1)[0][0]
    return odd and most >= COLOR_SHARE * colors.total()


def _guards(x: Floats, lean: Floats, length: float) -> float:
    """The chance that a goalie is of side a: whose skaters stand nearer his end."""
    nearer = np.where(x < length / 2, -lean, lean)
    blocks = [nearer[i : i + _BLOCK] for i in range(0, len(nearer), _BLOCK)]
    seen = [float(np.nanmean(b)) for b in blocks if np.isfinite(b).sum() >= _BLOCK / 2]
    if len(seen) < _LONG / _BLOCK:
        return 0.5
    error = max(float(np.std(seen, ddof=1)), 1e-6) / math.sqrt(len(seen))
    return 0.5 * (1 + math.erf(float(np.mean(seen)) / error / math.sqrt(2)))


def settle(
    shifts: list[Shift],
    rows: list[PathRow],
    sides: dict[str, int | None],
    looks: list[Look],
    places: list[list[PathMinute]],
    numbers: list[NumberRow],
    hints: Hints,
    worn: Worn,
    length: float,
    width: float,
) -> tuple[list[Shift], list[PathRow]]:
    """The shifts and the paths, with a side or as staff where a whole stay tells."""
    a, b = sides["a"], sides["b"]
    if a is None or b is None or not shifts:
        return shifts, rows
    codes = a, b
    paths = {r[0]: r for r in rows}
    known = [s for s in shifts if s["side"] and s["kind"] == "skater"]
    open_ = [
        s
        for s in shifts
        if s["kind"] == "unknown" or (s["kind"] in ("skater", "goalie") and not s["side"])
    ]
    end = max(s["off"] for s in shifts) + 1
    on = np.zeros((2, end), np.int64)
    for s in known:
        on["ab".index(s["side"] or ""), s["on"] : s["off"] + 1] += 1
    # Never nothing: a side of a size not seen here is rare, not impossible.
    held = np.bincount(on[:, on.sum(0) > 0].ravel(), minlength=9).astype(float)
    usual = held + 0.02 * held.sum() + 1
    long = np.array([s["off"] + 1 - s["on"] for s in known])
    sure = {r.path for r in numbers if r.sure >= _NUMBER_SURE}
    colors, ways = _named(looks), tracks(places)

    # The middle shade of each side's own people, and how far they lie from it.
    middle: list[Floats | None] = [None, None]
    apart = [0.0, 0.0]
    for n, side in enumerate("ab"):
        own = [_shade(worn, [r[0]]) for r in rows if r[1] == "skater" and r[3] == side]
        cloth = np.array([shade for shade in own if shade is not None])
        if len(cloth) >= _FEW:
            middle[n] = np.median(cloth, axis=0)
            apart[n] = float(np.percentile(np.linalg.norm(cloth - middle[n], axis=1), _AMONG))

    def near(shade: Floats | None) -> tuple[bool, bool]:
        if shade is None or middle[0] is None or middle[1] is None:
            return False, False
        far = [float(np.linalg.norm(shade - m)) for m in middle if m is not None]
        one, two = (
            far[n] <= apart[n] and far[1 - n] >= _FARTHER * max(far[n], 1e-6) for n in (0, 1)
        )
        return one, two

    def walked(s: Shift) -> tuple[Floats, Floats]:
        t, xy = [np.zeros(0)], [np.zeros((0, 2))]
        for path, first, last in s["parts"]:
            at = np.concatenate(ways[path].t)
            here = (at >= first) & (at <= last)
            t.append(at[here])
            xy.append(np.concatenate(ways[path].xy)[here])
        return np.concatenate(t), np.concatenate(xy)

    # How much farther along the ice side a's skaters stand than side b's.
    stood = np.zeros((2, 2, end))
    for s in known:
        t, xy = walked(s)
        np.add.at(stood["ab".index(s["side"] or ""), 0], t.astype(int), xy[:, 0])
        np.add.at(stood["ab".index(s["side"] or ""), 1], t.astype(int), 1)
    with np.errstate(invalid="ignore"):
        mean = stood[:, 0] / stood[:, 1]
    lean = mean[0] - mean[1]

    def stay(s: Shift) -> _Stay:
        seen = Counter[int]()
        for path, first, last in s["parts"]:
            seen.update(color for at, color in colors.get(path, ()) if first <= at <= last)
        parts = [path for path, _, _ in s["parts"]]
        said = np.sum([hints.get(path, [0] * 4) for path in set(parts)], axis=0).tolist()
        return _Stay(seen, _shade(worn, parts), walked(s)[1], bool(sure & set(parts)), said)

    def tell(s: Shift, kind: Kind, side: Side, sure: int, but: set[int]) -> None:
        inside = Counter[int]()
        for path, first, last in s["parts"]:
            inside[path] += last - first + 1
        for path, n in inside.items():
            r = paths[path]
            if path in but or n < _IN * (r[6] - r[5] + 1) or r[1] == "official":
                continue
            if kind in ("official", "other") and r[1] != "goalie":
                paths[path] = (path, kind, sure, None, 0, *r[5:])
            elif side and (r[1] == "goalie") == (kind == "goalie"):
                how = r[2] if kind == "goalie" else max(r[2], sure)
                paths[path] = (path, kind, how, side, max(r[4], sure), *r[5:])

    # A path that said too little, or another shade than his side's, is the skater of the
    # stays it surely belongs to, where they are all of one side.
    stays: dict[int, list[tuple[Side, int, int]]] = defaultdict(list)
    for s in known:
        same = np.repeat([v for v, _ in s["sure"]], [n for _, n in s["sure"]])
        for path, first, last in s["parts"]:
            how = int(same[first - s["on"] : last - s["on"] + 1].mean())
            stays[path].append((s["side"], how, last - first + 1))
    for path, some in stays.items():
        r, side, how = paths[path], some[0][0], min(how for _, how, _ in some)
        inside = sum(n for _, _, n in some) >= _IN * (r[6] - r[5] + 1)
        if (
            r[1] != "unknown"
            or how < 100 * PLAYER
            or not inside
            or {o for o, _, _ in some} != {side}
        ):
            continue
        said = Counter(color for _, color in colors.get(path, ()))
        own = codes["ab".index(side or "")]
        if said.total() >= MIN_COLORED and said[own] < COLOR_SHARE * said.total():
            color, most = said.most_common(1)[0]
            if color in codes or most < COLOR_SHARE * said.total():
                continue
            if _striped(hints.get(path, [0] * 4), 3, 0.4):
                continue
        how = min(how, _JOINED)
        paths[path] = (path, "skater", max(r[2], how), side, how, *r[5:])

    def strangers(s: Shift, one: _Stay) -> set[int]:
        out = set[int]()
        for path in {path for path, _, _ in s["parts"]}:
            said = Counter(color for _, color in colors.get(path, ()))
            if _stranger(said, hints.get(path, [0] * 4), one, codes):
                out.add(path)
        return out

    def shared(s: Shift, others: set[int]) -> bool:
        theirs = sum(last - first + 1 for path, first, last in s["parts"] if path in others)
        return theirs > _FEW_THEIRS * (s["off"] + 1 - s["on"])

    told: dict[int, Shift] = {}
    for s in shifts:
        if s["kind"] in ("official", "other") and shared(s, others := strangers(s, stay(s))):
            tell(s, s["kind"], None, round(100 * _STAFF), others)
            told[s["id"]] = {**s, "kind": "unknown"}
    for s in open_:
        one = stay(s)
        color = _by_color(one, codes, near(one.shade))
        stands = _by_stay(one, s, long, length, width)
        say = _logs(_BEFORE) + color + _by_count(s, on, usual) + stands
        p = np.exp(say - np.logaddexp.reduce(say))
        best = int(p.argmax())
        side: Side = None
        kind: Kind = "unknown" if s["kind"] == "unknown" else "skater"
        chance = float(p[best])
        size = s["off"] + 1 - s["on"]
        striped = _striped(one.hints, MIN_STRIPED, STRIPED_SHARE)
        goals = np.array([[GOAL_LINE, width / 2], [length - GOAL_LINE, width / 2]])
        home = np.linalg.norm(one.xy[:, None] - goals, axis=2).min(1)
        at_net = float((home <= HINTED_FT).mean()) if len(home) else 0.0
        if s["kind"] == "goalie" or (at_net >= _GOALIE and size >= _LONG and not striped):
            kind = "goalie"
            t, xy = walked(s)
            first = _guards(xy[:, 0], lean[t.astype(int)], length)
            best, chance = int(first < 0.5), min(max(first, 1 - first), _END_MOST)
            if chance >= PLAYER:
                side = ("a", "b")[best]
        elif at_net < _AT_NET and striped:
            kind = "official"
        elif best < 2:
            wears = color[best] > color[2] or one.colors.total() < MIN_COLORED
            gets = len(one.xy) and spread(one.xy) >= MOVING_FT
            skates = gets and crease(one.xy, HINTED_FT, length, width) < 0
            if p[best] >= (PLAYER if wears else _ODD) and (skates or kind == "skater"):
                side, kind = ("a", "b")[best], "skater"
                if one.colors.total() and one.colors.most_common(1)[0][0] != codes[best]:
                    chance = min(chance, _JOINED / 100)
        elif at_net < _AT_NET and p[2] >= _STAFF and stands[2] > 0:
            kind = "official" if _striped(one.hints, 3, 0.4) else "other"
        others = strangers(s, one) if kind in ("official", "other") else set[int]()
        if kind in ("official", "other") or side:
            tell(s, kind, side, min(99, math.floor(100 * chance)), others)
        if shared(s, others):  # More than one person: only the paths are told.
            kind = s["kind"]
        told[s["id"]] = {**s, "side": side, "kind": kind}
    return [told.get(s["id"], s) for s in shifts], [paths[r[0]] for r in rows]
