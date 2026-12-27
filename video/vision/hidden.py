"""Somebody half hidden behind another player: their box, where the finder's was dropped.

Two bodies that overlap give boxes that overlap, and only the surer one is kept. The
other is held with it. Nearly every single skater has such a second box too, so one is
taken only where a path is broken off and goes on: somebody is expected there, and the
one in front was already there as somebody else.
"""

from __future__ import annotations

import math
from collections import defaultdict

from .paths import ContactPoint
from .visibility import Mark

_FAR = 0.25  # From the place that is expected, in heights.
_SIZE = 0.25  # How much taller or shorter, as a logarithm.
_LONG = 25  # Looks: a longer gap says too little of the place.


def _expected(p: ContactPoint, q: ContactPoint, tick: int) -> tuple[float, float, float]:
    """The middle of the box and its height, straight from one look to the other."""
    w = (tick - p.tick) / (q.tick - p.tick)
    (a, b, c, d), (e, f, g, h) = p.box, q.box
    x, y, tall = a + c / 2, b + d / 2, d
    return x + w * (e + g / 2 - x), y + w * (f + h / 2 - y), tall + w * (h - tall)


def _off(p: ContactPoint, expected: tuple[float, float, float]) -> float:
    x, y, w, h = p.box
    a, b, tall = expected
    if abs(math.log(h / tall)) > _SIZE:
        return math.inf
    return math.hypot(x + w / 2 - a, y + h / 2 - b) / tall


def _spans(by_tick: dict[int, list[Mark]]) -> dict[Mark, tuple[int, int]]:
    """The first and the last look of the path that each mark is on."""
    at = {m.point: m for marks in by_tick.values() for m in marks}
    runs: dict[ContactPoint, list[Mark]] = {}
    for tick in sorted(by_tick):
        for m in by_tick[tick]:
            before = runs.get(m.previous) if m.previous in at else None
            run = [] if before is None else before
            run.append(m)
            runs[m.point] = run
    return {
        m: (run[0].point.tick, run[-1].point.tick)
        for m, run in ((at[p], run) for p, run in runs.items())
    }


def fill(by_tick: dict[int, list[Mark]], most: int) -> None:
    """Puts the held boxes into the gaps of the paths. No number is ever read in one."""
    at = {m.point: m for marks in by_tick.values() for m in marks}
    spans = _spans(by_tick)
    fits: dict[int, list[tuple[float, int, ContactPoint, Mark]]] = defaultdict(list)
    gaps = [
        m for m in at.values() if m.following in at and 1 < m.following.tick - m.point.tick <= _LONG
    ]
    for i, m in enumerate(gaps):
        p, q = m.point, m.following
        assert q
        for tick in range(p.tick + 1, q.tick):
            expected = _expected(p, q, tick)
            for front in by_tick.get(tick, []):
                first, last = spans[front]
                # It has to be another body: it was there while this one was seen.
                if front.point.behind and (first <= p.tick or last >= q.tick):
                    for one in front.point.behind:
                        off = _off(one, expected)
                        if off <= _FAR:
                            fits[tick].append((off, i, one, m))
    # From the first gap's look to its last, so that each new mark follows the one before.
    ends = dict(enumerate(gaps))
    for tick in sorted(fits):
        taken: set[ContactPoint] = set()
        done: set[int] = set()
        for _, i, point, m in sorted(fits[tick], key=lambda f: (*f[:2], f[2].box)):
            if i in done or point in taken or len(by_tick[tick]) >= most:
                continue
            done.add(i)
            taken.add(point)
            before = ends[i]
            assert before.following
            after = at[before.following]
            mark = Mark(point, before.point, after.point, 1, None, m.color, last=False)
            before.following = after.previous = point
            by_tick[tick].append(mark)
            at[point] = ends[i] = mark
