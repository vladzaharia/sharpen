"""Who keeps each net: one goalie to a net and a period, the side whose end it is, and his number.

A goalie's gear is not his team's color, and his number is seldom seen. His place says
more: somebody stands at a net nearly all the time, close to it, and in long stays. So
each net's goalie is put together from those stays, whatever paths they run over. His
side is the one that defends that end, as the skaters stood at the faceoffs. Where
that is not known, only his own sweater tells it. What is not clear stays open.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from itertools import pairwise
from typing import Literal, NamedTuple

import numpy as np
from numpy.typing import NDArray

from .carry import ENOUGH, HIM, NumberRow, together
from .form import RATE, Fill, PathMinute, PathRow, Period, Shift, Side
from .paths import GOAL_LINE, HINTED_FT, tracks
from .sheet import Dressed

# Feet from the middle of the goal, and moments.
_BRIDGE = 3 * RATE  # Farther out for no longer is the same stay.
_LONG = 10 * RATE  # Seen this long in one stay: a skater screens for less,
_CLOSE_FT = 8.0  # and stands farther out.
_SHORT = RATE  # A stay that only fills in between two long ones.
_JOIN = 10 * RATE  # Nobody at the net for longer, and another shift begins.
_GONE = 30 * RATE  # For longer still, and it may be another goalie.
_KEEPS = 60 * RATE  # Nobody is a goalie who was at the net for less, all stays together.
_HALF = 0.5  # Nor who was there for less of the time from the first to the last.
_MINE = 0.8  # The part of a path at the net that makes the path a goalie's.
_APART = 60 * RATE  # Two sure looks at his number, this far apart: one alone may be a passer-by's.
_SIDED = 88  # As sure as a side is told that somebody does not wear.
_KIND = 70
_OPEN = 80  # How sure somebody without a number is one and the same.

type _Ints = NDArray[np.int64]
type _Span = tuple[int, int, int]  # A path, its first and last moment.


class _Net(NamedTuple):
    period: int
    end: int
    side: Side
    shown: bool  # The ends told his side, and no sweater spoke against them.


class _Goalie(NamedTuple):
    """One shift at a net."""

    net: _Net
    parts: list[_Span]
    after: bool  # The one before him at this net had been gone for long.


def _runs(t: _Ints, bridge: int) -> list[tuple[int, int]]:
    """First and last place in t of what lies together."""
    cuts = np.flatnonzero(np.diff(t) > bridge + 1)
    return list(zip([0, *(cuts + 1).tolist()], [*cuts.tolist(), len(t) - 1], strict=True))


def _free(taken: list[_Span], first: int, last: int) -> list[tuple[int, int]]:
    """What of these moments nobody has."""
    out = []
    for _, a, b in sorted(taken, key=lambda s: s[1]):
        if a > last:
            break
        if b >= first:
            if a > first:
                out.append((first, a - 1))
            first = b + 1
    return [*out, (first, last)] if first <= last else out


def _keeper(stays: list[tuple[float, bool, _Span]]) -> list[_Span]:
    """One stay at a time: the longest and closest first, short ones only in between."""
    taken: list[_Span] = []
    for long in (True, False):
        for _, is_long, (path, first, last) in sorted(stays, reverse=True):
            if is_long != long:
                continue
            for a, b in _free(taken, first, last):
                near = long or any(0 < a - d <= _JOIN or 0 < c - b <= _JOIN for _, c, d in taken)
                if near and b - a + 1 >= (_LONG if long else _SHORT):
                    taken.append((path, a, b))
    return sorted(taken, key=lambda s: s[1])


def _groups(spans: list[_Span], gap: int) -> list[list[_Span]]:
    out: list[list[_Span]] = []
    for span in spans:
        if out and span[1] - out[-1][-1][2] <= gap:
            out[-1].append(span)
        else:
            out.append([span])
    return out


def _time(spans: Iterable[_Span]) -> int:
    return sum(b - a + 1 for _, a, b in spans)


def _found(
    shifts: list[Shift],
    places: list[list[PathMinute]],
    periods: list[Period],
    length: float,
    width: float,
    geared: Collection[int],
) -> list[_Goalie]:
    """The goalies of every net and period, in order.

    Standing there alone makes nobody one: he is in gear, or the other net is kept as well
    in a game, whose ends are known. In a practice skaters stand at both nets.
    """
    ways = tracks(places)
    stays: dict[tuple[int, int], list[tuple[float, bool, _Span]]] = defaultdict(list)
    for s in shifts:
        # Who is surely a skater or staff is none, however long he stands there.
        if s["kind"] in ("official", "other") or (s["kind"] == "skater" and s["side"]):
            continue
        for path, first, last in s["parts"]:
            t, xy = np.concatenate(ways[path].t), np.concatenate(ways[path].xy)
            for end, x in enumerate((GOAL_LINE, length - GOAL_LINE)):
                far = np.hypot(xy[:, 0] - x, xy[:, 1] - width / 2)
                for n, period in enumerate(periods):
                    a, b = max(first, period["from"]), min(last, period["to"])
                    at = np.flatnonzero((t >= a) & (t <= b) & (far <= HINTED_FT))
                    if not len(at):
                        continue
                    for i, j in _runs(t[at], _BRIDGE):
                        here = far[at[i : j + 1]]
                        long = len(here) >= _LONG and float(np.median(here)) <= _CLOSE_FT
                        span = path, int(t[at[i]]), int(t[at[j]])
                        stays[n, end].append((float((HINTED_FT - here).sum()), long, span))
    kept: list[tuple[int, int, list[_Span]]] = []
    for (n, end), some in sorted(stays.items()):
        for group in _groups(_keeper(some), _GONE):
            if _time(group) >= max(_KEEPS, _HALF * (group[-1][2] - group[0][1] + 1)):
                kept.append((n, end, group))

    out = []
    for n, end, group in kept:
        across = sum(
            max(0, min(b, d) - max(a, c) + 1)
            for m, other, theirs in kept
            if m == n and other != end
            for _, a, b in group
            for _, c, d in theirs
        )
        gear = _time(span for span in group if span[0] in geared)
        left = periods[n]["left"]
        if max(gear, across if left else 0) < _HALF * _time(group):
            continue
        side: Side = None if left is None else left if end == 0 else "b" if left == "a" else "a"
        for k, parts in enumerate(_groups(group, _JOIN)):
            out.append(_Goalie(_Net(n, end, side, side is not None), parts, k == 0))
    return out


def _sided(found: list[_Goalie], told: Mapping[int, Side]) -> list[_Goalie]:
    """Their sides held against the sweaters, `told` by path.

    A goalie at the other side's end is open: the ends changed and nobody noticed, or he
    wears what the others wear. If he was there for long, the ends say nothing in that
    period of who tells no side himself. With no ends he has the side of his sweater.
    """
    against: Counter[int] = Counter()
    own: list[Side] = []
    conflict: list[bool] = []
    for g in found:
        worn: Counter[Side] = Counter()
        for path, a, b in g.parts:
            if path in told:
                worn[told[path]] += b - a + 1
        there = _time(g.parts)
        wrong = worn.total() - worn[g.net.side] if g.net.side else 0
        against[g.net.period] += wrong
        conflict.append(wrong >= _HALF * there)
        clear = len(worn) == 1 and worn.total() >= _HALF * there
        own.append(next(iter(worn)) if clear else None)

    def alone(k: int) -> bool:
        """Nobody at the other net wears the same at the same time."""
        g = found[k]
        return not any(
            side == own[k]
            and other.net.end != g.net.end
            and other.parts[0][1] <= g.parts[-1][2]
            and other.parts[-1][2] >= g.parts[0][1]
            for other, side in zip(found, own, strict=True)
        )

    out = []
    for k, g in enumerate(found):
        side, shown = g.net.side, against[g.net.period] < _KEEPS
        if side is None:
            side, shown = own[k] if alone(k) else None, False
        elif conflict[k] or not (shown or own[k]):
            side, shown = None, False
        out.append(g._replace(net=g.net._replace(side=side, shown=shown)))
    return out


def _way(parts: list[_Span], places: dict[int, tuple[_Ints, NDArray[np.int64]]]) -> list[Fill]:
    """Straight on where he was not seen between two stays."""
    out: list[Fill] = []
    for (one, _, a), (two, b, _) in pairwise(parts):
        size = b - a - 1
        if size < 1:
            continue
        spots = []
        for path, at in ((one, a), (two, b)):
            t, xy = places[path]
            spots.append(xy[np.searchsorted(t, at)])
        ways = np.rint(np.linspace(spots[0], spots[1], size + 2)[1:-1]).astype(int).T
        x, y = ([int(w[0]), *np.diff(w).tolist()] for w in ways)
        out.append({"from": a + 1, "x": x, "y": y})
    return out


def _left_over(s: Shift, taken: list[tuple[int, int]], ids: list[int]) -> list[Shift]:
    """What is left of a shift that had a goalie's stays in it: whole pieces between them."""
    out = []
    sure = [v for v, n in s["sure"] for _ in range(n)]
    spans = [(0, a, b) for a, b in taken]
    for a, b in _free(spans, s["on"], s["off"]):
        parts = [[p, max(f, a), min(e, b)] for p, f, e in s["parts"] if f <= b and e >= a]
        if not parts:
            continue
        on, off = min(p[1] for p in parts), max(p[2] for p in parts)
        fill: list[Fill] = []
        for way in s["fill"]:
            i, j = max(0, on - way["from"]), min(len(way["x"]), off + 1 - way["from"])
            if i < j:
                x, y = ([sum(way[k][: i + 1]), *way[k][i + 1 : j]] for k in ("x", "y"))
                fill.append({"from": way["from"] + i, "x": x, "y": y})
        ids[0] += 1
        one: Shift = {**s, "id": ids[0], "on": on, "off": off, "parts": parts, "fill": fill}
        one["sure"] = _packed(sure[on - s["on"] : off + 1 - s["on"]])
        out.append(one)
    return out


def _open(s: Shift, periods: list[Period]) -> Shift:
    """Told as a goalie, but not the one who kept a net: in play nobody knows who he is."""
    play = any(s["on"] <= p["to"] and s["off"] >= p["from"] for p in periods)
    return {**s, "kind": "unknown", "side": None} if s["kind"] == "goalie" and play else s


def _packed(values: list[int]) -> list[list[int]]:
    out: list[list[int]] = []
    for v in values:
        if out and out[-1][0] == v:
            out[-1][1] += 1
        else:
            out.append([v, 1])
    return out


def _cut_rows(numbers: list[NumberRow], mine: Mapping[int, list[_Span]]) -> list[NumberRow]:
    """No row runs from a goalie onto somebody else: it stays where most of it lies."""
    out = []
    for r in numbers:
        spans = [(0, a, b) for _, a, b in mine.get(r.path, ()) if a <= r.last and b >= r.first]
        pieces = [(max(a, r.first), min(b, r.last)) for _, a, b in spans]
        pieces += _free(spans, r.first, r.last)
        first, last = max(pieces, key=lambda p: p[1] - p[0])
        out.append(r._replace(first=first, last=last))
    return out


def _of_skaters(shifts: list[Shift], numbers: list[NumberRow]) -> dict[Side, set[int]]:
    """The numbers each side's skaters surely wear: at a net they are of somebody before it."""
    of: dict[int, list[NumberRow]] = defaultdict(list)
    for r in numbers:
        if r.number is not None and r.sure >= HIM:
            of[r.path].append(r)
    out: dict[Side, set[int]] = {"a": set(), "b": set()}
    for s in shifts:
        if s["kind"] == "skater" and s["side"]:
            for path, a, b in s["parts"]:
                out[s["side"]] |= {
                    r.number
                    for r in of[path]
                    if r.number is not None and r.first <= b and r.last >= a
                }
    return out


def _sures(g: _Goalie, of: Mapping[int, Sequence[NumberRow]]) -> set[int]:
    """The numbers surely read of him."""
    some: dict[int, list[float]] = defaultdict(list)
    for path, a, b in g.parts:
        for r in of.get(path, ()):
            if r.number is not None and a <= r.first and r.last <= b:
                some[r.number].append(r.sure / 100)
    return {n for n, sures in some.items() if together(sures) >= ENOUGH / 100}


def _agreed(
    sheet: Dressed | None, found: list[_Goalie], numbers: list[NumberRow]
) -> list[Literal["a", "b"]]:
    """The sides whose sheet no number read at their net speaks against: the film wins."""
    if sheet is None:
        return []
    of = _by_path(numbers)
    out: list[Literal["a", "b"]] = []
    for side in ("a", "b"):
        listed = {*sheet.goalies[side], *sheet.skaters[side]}
        if all(_sures(g, of) <= listed for g in found if g.net.side == side):
            out.append(side)
    return out


def _by_path(numbers: Iterable[NumberRow]) -> dict[int, list[NumberRow]]:
    of: dict[int, list[NumberRow]] = defaultdict(list)
    for r in numbers:
        of[r.path].append(r)
    return of


def _named(
    goalies: list[_Goalie],
    numbers: list[NumberRow],
    others: Mapping[Side, Collection[int]],
    only: Mapping[Side, int],
    closed: Collection[int],
) -> list[int | None]:
    """The number of each, where nothing speaks against it. `others` are not a side's goalies'."""
    of = _by_path(numbers)
    sure = [_sures(g, of) - set(others.get(g.net.side, ())) for g in goalies]
    when: dict[tuple[Side, int], list[int]] = defaultdict(list)
    for g in goalies:
        for path, a, b in g.parts:
            for r in of.get(path, ()):
                if r.number is not None and r.sure >= ENOUGH and a <= r.first and r.last <= b:
                    when[g.net.side, r.number] += [r.first, r.last]

    # One carry: a net through a period. A net that nobody kept for long ends it, and so
    # does a break: who comes out after it has to be read again.
    carries: dict[tuple[Side, int, int, int], list[int]] = defaultdict(list)
    order: dict[tuple[Side, int, int], list[int]] = defaultdict(list)
    count: Counter[tuple[int, int]] = Counter()
    gone = set[Side]()
    for k, g in sorted(enumerate(goalies), key=lambda kg: kg[1].parts[0][1]):
        side, n, end = g.net.side, g.net.period, g.net.end
        count[n, end] += g.after
        carries[side, n, end, count[n, end]].append(k)
        # A side through the game, or a net through a period where the side is open.
        turns = order[(side, 0, 0) if side else (side, n, end)]
        turns += [number for number in sorted(sure[k]) if [number] != turns[-1:]]
        if any(path in closed for path, _, _ in g.parts):
            gone.add(side)
    worn = Counter(number for some in order.values() for number in set(some))

    out: list[int | None] = [None] * len(goalies)
    for (side, n, end, _), some in carries.items():
        if side in gone:
            continue
        said = set[int]().union(*(sure[k] for k in some))
        # A number that comes back after another was misread, one or the other.
        turns = order[(side, 0, 0) if side else (side, n, end)]
        name: int | None = None
        if len(said) == 1 and len(set(turns)) == len(turns):
            (number,) = said
            at = when[side, number]
            if len(at) > 2 and max(at) - min(at) >= _APART:
                name = number
        for k in some:
            # Another goalie than the one listed, never read, gets the listed number too.
            if side in only and goalies[k].net.shown:
                out[k] = only[side]
            elif sure[k] or (name is not None and worn[name] == 1):
                out[k] = name
    return out


def _changed(g: _Goalie, numbers: list[NumberRow]) -> list[_Goalie]:
    """Two where one number was surely read first and another after it: two goalies."""
    rows = sorted(
        (r.first, r.last, r.number)
        for path, a, b in g.parts
        for r in numbers
        if r.path == path
        and r.number is not None
        and a <= r.first
        and r.last <= b
        and r.sure >= ENOUGH
    )
    turns = [(a, b) for a, b in pairwise(rows) if a[2] != b[2]]
    if len(turns) != 1:
        return [g]
    (_, before, _), (after, _, _) = turns[0]
    # Where they changed is not known, so between the two it is nobody's number.
    out = []
    for first, last in ((0, before), (before + 1, after - 1), (after, g.parts[-1][2])):
        parts = [
            (p, max(a, first), min(b, last)) for p, a, b in g.parts if a <= last and b >= first
        ]
        if parts and first <= last:
            out.append(_Goalie(g.net, parts, True))
    return out


def keep(
    shifts: list[Shift],
    rows: list[PathRow],
    numbers: list[NumberRow],
    places: list[list[PathMinute]],
    periods: list[Period],
    sides: Mapping[str, int | None],
    length: float,
    width: float,
    sheet: Dressed | None = None,
    closed: Collection[int] = (),
) -> tuple[list[Shift], list[PathRow], list[NumberRow]]:
    """The shifts, paths and numbers with one goalie to a net.

    `sheet` is who dressed, where the film tells which side is which team. What the rule
    does not touch comes back as it was, by the same ids.
    """
    if not periods:
        return shifts, rows, numbers
    told = {r[0]: r[3] for r in rows if r[1] == "goalie" and r[3]}
    geared = {r[0] for r in rows if r[1] == "goalie" and r[2] >= _KIND}
    found = _sided(_found(shifts, places, periods, length, width, geared), told)
    same = _paths(rows, [], periods) == rows and all(_open(s, periods) == s for s in shifts)
    if not found and same:
        return shifts, rows, numbers
    mine: dict[int, list[_Span]] = defaultdict(list)
    for g in found:
        for span in g.parts:
            mine[span[0]].append(span)
    numbers = _cut_rows(numbers, mine)
    codes = {side: code for side, code in sides.items() if code is not None}
    # What is no goalie's number, though it was read at his net.
    others = _of_skaters(shifts, numbers)
    skaters = others["a"] | others["b"]
    # And what may be of somebody before the net: the other side's skater, in his color.
    theirs = _by_path(
        r
        for r in numbers
        for side in ("a", "b")
        if r.number in others[side] and r.color == codes.get(side)
    )
    only: dict[Side, int] = {}
    for side in _agreed(sheet, found, numbers):
        assert sheet
        his = sheet.goalies[side]
        others[side] = (others[side] | set(sheet.skaters[side])) - set(his)
        if len(his) == 1:
            only[side] = min(his)
    goalies = [
        one
        for g in found
        for one in _changed(
            g, [r for r in numbers if r.number not in others.get(g.net.side, ())]
        )
    ]
    passing = {
        (g.net.side, r.number)
        for g in found
        for path, a, b in g.parts
        for r in theirs.get(path, ())
        if a <= r.first and r.last <= b and r.color != codes.get(g.net.side or "")
    }
    named = [
        None
        if g.net.side is None
        and number in skaters
        or (g.net.side, number) in passing
        and only.get(g.net.side) != number
        else number
        for g, number in zip(
            goalies, _named(goalies, numbers, others, only, closed), strict=True
        )
    ]

    ids = [max((s["id"] for s in shifts), default=0)]
    out: list[Shift] = []
    for s in shifts:
        taken = [
            (max(a, f), min(b, e))
            for path, f, e in s["parts"]
            for _, a, b in mine.get(path, ())
            if a <= e and b >= f
        ]
        out += _left_over(s, taken, ids) if taken else [s]
    out = [_open(s, periods) for s in out]

    spots = {
        path: (np.concatenate(way.t), np.rint(np.concatenate(way.xy) * 10).astype(np.int64))
        for path, way in tracks(places).items()
        if path in mine
    }
    of = _by_path(numbers)
    before = {tuple(map(tuple, s["parts"])): s["id"] for s in shifts}
    for g, number in zip(goalies, named, strict=True):
        on, off = g.parts[0][1], g.parts[-1][2]
        ident = before.get(tuple(g.parts))
        if ident is None:
            ids[0] += 1
            ident = ids[0]
        out.append(
            {
                "id": ident,
                "side": g.net.side,
                "kind": "goalie",
                "on": on,
                "off": off,
                "parts": [list(p) for p in g.parts],
                "sure": [[_OPEN if number is None else HIM, off - on + 1]],
                "fill": _way(g.parts, spots),
            }
        )
        # His rows say one number in his side's color, or it is not carried. A skater's number
        # read here is not his, whether or not his own is known.
        read: list[NumberRow] = []
        for path, a, b in g.parts:
            here = [r for r in of[path] if a <= r.first and r.last <= b]
            if number is None:
                here = [r for r in here if r.number in others.get(g.net.side, ())]
            of[path] = [r for r in of[path] if r not in here]
            read += [r for r in here if r.number == number]
        if number is None:
            continue
        worn = Counter(r.color for r in read).most_common(1)
        color = codes.get(g.net.side or "", worn[0][0] if worn else None)
        read = [r._replace(color=color) for r in read]
        if together(r.sure / 100 for r in read) < ENOUGH / 100:
            # Carried from elsewhere: one row where nothing was read, or no reader knows of it.
            path, a, b = max(g.parts, key=lambda p: p[2] - p[1])
            free = _free([(0, r.first, r.last) for r in read if r.path == path], a, b)
            if free:
                read.append(NumberRow(path, number, color, 1, HIM, free[0][0], free[0][0]))
        for r in read:
            of[r.path].append(r)
    numbers = sorted((r for some in of.values() for r in some), key=lambda r: (r.path, r.first))
    return sorted(out, key=lambda s: (s["on"], s["id"])), _paths(rows, goalies, periods), numbers


def _paths(rows: list[PathRow], goalies: list[_Goalie], periods: list[Period]) -> list[PathRow]:
    """A path is a goalie's if it was at the net for most of its time in play."""
    mine: dict[int, Counter[Side]] = defaultdict(Counter)
    for g in goalies:
        for path, a, b in g.parts:
            mine[path][g.net.side] += b - a + 1
    out: list[PathRow] = []
    for r in rows:
        path, kind, how, _, _, first, last = r
        play = sum(max(0, min(last, p["to"]) - max(first, p["from"]) + 1) for p in periods)
        if path in mine and mine[path].total() >= _MINE * play:
            side = next(iter(mine[path])) if len(mine[path]) == 1 else None
            how = max(how, _KIND) if kind == "goalie" else _KIND
            out.append((path, "goalie", how, side, _SIDED if side else 0, first, last))
        elif kind == "goalie" and play:
            out.append((path, "unknown", 0, None, 0, first, last))
        else:
            out.append(r)
    return out
