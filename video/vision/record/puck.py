"""One path of the puck through a whole film.

Two finders hand over the places they take for the puck, picture by picture: some
right, most wrong, and none where the puck is hidden. One search over both whole
lists (search.py) gives one place a look and the honest chance that the puck is
within 3 ft of it. Here that becomes the record's path: what is seen, what is
only named, who has it, its speed, and where its way turns. A break in the film
ends the path. Without both lists and the judge there is no path. No height, ever.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, fields, replace
from math import hypot

import numpy as np
from numpy.typing import NDArray

from . import search
from .form import MINUTE, RATE, Clock, PuckMinute, PuckRun

Floats = NDArray[np.float64]
Ints = NDArray[np.int64]

_STEP = 1 / RATE
_CORNER_FT = 28.0
_NO_LOOK = 6  # Moments without a picture that make a break: 0.65 s, as for the shifts.
_SURE = 0.95  # From this chance on a place found in its own picture is seen.
WORTH = 0.5  # Below this a place is not worth naming.
# No surer than our film bore out: of 29 sure places 27 were right (December 27, 2026).
_MOST = 0.9
# Seen needs both finders: each had a place this near the way, at least this likely, in
# this many of the looks this far around. Under this the judge takes a lone list, or two
# very weak ones, more surely than stronger ones.
_AGREE_FT, _AGREE_IN, _AROUND = 3.0, 2, 5
# No skater this near, and the way no farther than this from itself this far around.
_ALONE_FT, _STILL_FT, _STILL = 8.0, 2.0, 10
_LEAD_FT = 2.8  # A skater who moves holds the puck this far ahead.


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
    how: str  # s seen, h named by the search but not sure, w worked out
    sure: float  # The place is within 3 ft.
    free: float  # Nobody has it.
    who: tuple[tuple[int, float], ...]  # Path ids that could have it, likeliest first.
    speed: float | None
    # The honest chance, which decides what is shown. `sure` is no more than film bore out.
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


def _inside(x: float, y: float, half: tuple[float, float], margin: float) -> bool:
    dx = max(0.0, abs(x) - (half[0] - _CORNER_FT))
    dy = max(0.0, abs(y) - (half[1] - _CORNER_FT))
    return hypot(dx, dy) <= _CORNER_FT + margin


def _onto(x: Floats, y: Floats, half: tuple[float, float]) -> tuple[Floats, Floats]:
    """The nearest place on the ice."""
    a, b = half[0] - _CORNER_FT, half[1] - _CORNER_FT
    cx, cy = np.clip(x, -a, a), np.clip(y, -b, b)
    k = np.minimum(1, _CORNER_FT / np.maximum(np.hypot(x - cx, y - cy), 1e-9))
    return cx + (x - cx) * k, cy + (y - cy) * k


def _has_it(
    x: float,
    y: float,
    mass: float,
    speed: tuple[float, float] | None,
    q: People,
    half: tuple[float, float],
) -> dict[int, float]:
    """The chance that each skater has a puck seen there: at his stick, at his speed."""
    if not len(q.ids):
        return {}
    pace = np.hypot(q.vx, q.vy)
    lead = _LEAD_FT * np.minimum(1, pace / 8) / np.maximum(pace, 1e-6)
    hx, hy = _onto(q.x + lead * q.vx, q.y + lead * q.vy, half)
    w = np.exp(-0.5 * ((x - hx) ** 2 + (y - hy) ** 2) / 3.0**2)
    if speed is not None:
        w = w * np.exp(-0.5 * ((speed[0] - q.vx) ** 2 + (speed[1] - q.vy) ** 2) / 18**2)
    w = w / (w.sum() + 0.35) * mass
    return {int(i): float(m) for i, m in zip(q.ids, w, strict=True)}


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
    way: Sequence[Moment | None],
    half: tuple[float, float],
    goals: Sequence[tuple[float, float]],
    turn: float = 18.0,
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
        elif not _inside(m.x, m.y, half, -2.0) and who is None:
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


def _logits(p: Places) -> Floats:
    s = np.clip(p.score, 1e-4, 1 - 1e-4)
    return np.stack([p.x, p.y, np.log(s / (1 - s))], 1)


def both_had(own: Sequence[Places | None], two: Sequence[Places | None]) -> bool:
    """Whether each finder had a place at all. Without both there is no puck."""
    return all(any(p is not None and len(_finite(p).x) for p in one) for one in (own, two))


def find(
    own: Sequence[Places | None],
    two: Sequence[Places | None],
    people: Sequence[People],
    judge: bytes | None,
    length: float = 200.0,
    width: float = 85.0,
    check: Callable[[], None] = lambda: None,
) -> tuple[list[Moment | None], list[Bend]]:
    """The puck at every moment, ten a second. own: what our finder says, two: what the
    second one does, scores from 0 to 1, None where it did not look. judge: its weights,
    None only where the search itself is tried out. check raises when the time is up."""
    if not len(own) == len(two) == len(people):
        raise ValueError("One list of skaters for each moment")
    if not both_had(own, two):
        return [None] * len(own), []
    people = [_finite(q) for q in people]
    looks: list[Floats | None] = []
    for t, (a, b) in enumerate(zip(own, two, strict=True)):
        if not t % 600:
            check()
        looks.append(
            None
            if a is None or b is None
            else search.joined(_logits(_finite(b)), _logits(_finite(a)))
        )
    # A break in the film: nothing is solved across it.
    breaks = sorted(_breaks([q is not None for q in looks], people))
    stretches: list[tuple[int, int]] = []
    begins: set[int] = set()
    first, broken = 0, False
    for a, b in [*breaks, (len(looks), len(looks))]:
        if (end := min(a, len(looks))) > first:
            stretches.append((first, end))
            if broken:
                begins.add(first)
        first, broken = max(first, b + 1), True
    men = [np.stack([q.x, q.y], 1) for q in people]
    x, y, chance, how = search.solve(
        looks, men, stretches, None if judge is None else search.open_judge(judge), check
    )
    half = (length / 2, width / 2)
    goals = ((-(length / 2 - 11), 0.0), (length / 2 - 11, 0.0))
    seen = (how == "s") & (chance >= _SURE)
    alone = np.zeros(len(looks), bool)
    for a, b in stretches:
        check()
        seen[a:b] &= _agreed(looks[a:b], x[a:b], y[a:b])
        alone[a:b] = _spot(x[a:b], y[a:b], chance[a:b] >= WORTH, men[a:b])
    way: list[Moment | None] = [None] * len(looks)
    bends: list[Bend] = []
    broken = False  # Told by the first moment named after a break, however late.
    for a, b in stretches:
        broken |= a in begins
        for t in range(a, b):
            if chance[t] < WORTH or alone[t]:
                continue
            kind = "s" if seen[t] else "w" if how[t] == "w" else "h"
            sure = min(float(chance[t]), _MOST)
            speed = _speed(x[a:b], y[a:b], seen[a:b], t - a) if seen[t] else None
            # Who has a puck nobody saw is a guess about a guess: it is not told.
            who = _has_it(float(x[t]), float(y[t]), sure, speed, people[t], half) if seen[t] else {}
            few = sorted(
                ((i, round(p, 3)) for i, p in who.items() if p >= 0.05), key=lambda p: -p[1]
            )[:4]
            way[t] = Moment(
                float(x[t]), float(y[t]), kind, sure, max(0.0, 1 - sum(who.values())),
                tuple(few), hypot(*speed) if speed else None, float(chance[t]), broken,
            )  # fmt: skip
            broken = False
        bends += [replace(one, at=one.at + a) for one in _bends(way[a:b], half, goals)]
    return way, bends


def _agreed(looks: Sequence[Floats | None], x: Floats, y: Floats) -> NDArray[np.bool_]:
    """Where each finder, on its own, had a place near the way around that look. What one
    list says alone, however surely the judge takes it, is not seen."""
    had = np.zeros((len(looks), 2))
    for t, q in enumerate(looks):
        if q is not None and len(q):
            near = np.hypot(q[:, 0] - x[t], q[:, 1] - y[t]) <= _AGREE_FT
            had[t] = (q[near, 2:] >= search.WEAK).any(0)
    total = np.concatenate([np.zeros((1, 2)), had.cumsum(0)])
    t = np.arange(len(looks))
    around = total[np.minimum(t + _AROUND + 1, len(looks))] - total[np.maximum(t - _AROUND, 0)]
    return np.asarray((around >= _AGREE_IN).all(1))


def _spot(
    x: Floats, y: Floats, named: NDArray[np.bool_], men: Sequence[Floats]
) -> NDArray[np.bool_]:
    """Where the way stands still with nobody near: a mark on the ice, not the puck."""
    out = np.zeros(len(x), bool)
    for t in np.flatnonzero(named):
        if len(men[t]) and np.hypot(*(men[t] - (x[t], y[t])).T).min() <= _ALONE_FT:
            continue
        a, b = max(0, t - _STILL), min(len(x), t + _STILL + 1)
        k = a + np.flatnonzero(named[a:b])
        out[t] = np.hypot(x[k] - x[t], y[k] - y[t]).max() <= _STILL_FT
    return out


def _speed(x: Floats, y: Floats, seen: NDArray[np.bool_], at: int) -> tuple[float, float] | None:
    """Over the seven moments around, if it was seen in five of them on one straight way."""
    a, b = max(0, at - 3), min(len(x), at + 4)
    t = np.arange(a, b)[seen[a:b]]
    if len(t) < 5:
        return None
    px, py = np.polyfit((t - at) * _STEP, x[t], 1), np.polyfit((t - at) * _STEP, y[t], 1)
    off = np.hypot(np.polyval(px, (t - at) * _STEP) - x[t], np.polyval(py, (t - at) * _STEP) - y[t])
    return (float(px[0]), float(py[0])) if off.max() < 2.0 else None


def _chance(m: Moment) -> float:
    return m.sure if m.weight is None else m.weight


# In a warm-up a third of what was called seen could be found again (December 27, 2026):
# many pucks, and the search follows one.
_OUTSIDE = 0.3


def only_in_play(
    way: Sequence[Moment | None], clock: Clock | None, warmup: bool = False
) -> list[Moment | None]:
    """Outside the periods no puck is seen, and none is sure. Without a period, nothing is
    known of play, and all stays, unless the film is known to be only a warm-up."""
    periods = clock["periods"] if clock else []
    if not periods and not warmup:
        return list(way)
    out: list[Moment | None] = []
    for t, m in enumerate(way):
        if m is not None and not any(p["from"] <= t <= p["to"] for p in periods):
            sure = min(m.sure, _OUTSIDE)
            m = replace(m, how="w", sure=sure, free=1.0, who=(), speed=None, weight=sure)
        out.append(m)
    return out


_JUMP_FT = 12.0
_SHORT = 3  # Moments: a shorter run is a flicker.


def worth_showing(way: Sequence[Moment | None]) -> list[Moment | None]:
    """Only what may be shown: sure enough, no jump, and no flicker."""
    out = [m if m is not None and _chance(m) >= WORTH else None for m in way]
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
