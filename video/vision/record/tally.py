"""The sums: tops and bottoms for each shift and for the team, from which numbers are read.

Nothing here divides. A moment of one player counts only where `himself` says it was
them and the clock says play was live. Others around them may be worked out. Only
what the list names is added up.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import NamedTuple

import numpy as np
from numpy.typing import NDArray

from .carry import Carried, NumberRow, carry
from .form import RATE, Clock, Head, PathRow, Shift, Side, StatList, Tally
from .judge import GameRecord, counts_as

type Floats = NDArray[np.float64]
type Ints = NDArray[np.int64]
type Bools = NDArray[np.bool_]

SECOND = RATE  # Moments without anybody that are a hole in the film.
# The one threshold the list does not hold: how near the boards a shift begins and ends.
DOOR_FT = 5.0

type Limits = dict[str, dict[str, float]]  # By id of the list, for the ids it holds.


class _One(NamedTuple):
    """A shift by moments, from `on`. Not a number where nothing is known."""

    id: int
    side: Side
    goalie: bool
    on: int
    off: int
    counts: Bools  # A skater or goalie there: not an official, not somebody in street clothes.
    x: Floats
    y: Floats
    speed: Floats  # Seen or worked out.
    held: Floats  # Speed less its error, seen only.
    him: Bools  # Really seen, and surely them.


class _Sums:
    """Rows and bins by shift, period and sum."""

    def __init__(self, stats: StatList) -> None:
        used = {key for one in stats["stats"] for key in one["sums"]}
        self.keys = [one["key"] for one in stats["sums"] if one["key"] in used]
        self.rows: dict[tuple[int, int, str], list[int]] = {}
        self.bins: dict[tuple[int, int, str], list[int]] = {}
        self.steps: dict[str, Floats] = {
            key: np.asarray(one["steps"], float)
            for one in stats["stats"]
            if "steps" in one
            for key in one["sums"]
        }

    def add(self, shift: int, period: int, key: str, top: float, bottom: float) -> None:
        row = self.rows.setdefault((shift, period, key), [0, 0])
        row[0] += round(top)
        row[1] += round(bottom)

    def by_period(
        self, shift: int, period: Ints, key: str, top: Floats | Ints | Bools, bottom: Bools
    ) -> None:
        """One row a period: top and bottom summed over the moments of bottom."""
        if bottom.any():
            most = int(period.max()) + 1
            when = period[bottom]
            tops = np.bincount(when, top[bottom].astype(float), most)
            bottoms = np.bincount(when, minlength=most)
            for p in np.flatnonzero(bottoms).tolist():
                self.add(shift, p, key, float(tops[p]), int(bottoms[p]))

    def middle(self, shift: int, period: int, key: str, values: Floats) -> None:
        """Counts over the steps. The first also holds what lies below it, the last what is above."""
        if key in self.steps and len(values):
            steps = self.steps[key]
            step = np.clip(np.searchsorted(steps, values, "right") - 1, 0, len(steps) - 1)
            counts = self.bins.setdefault((shift, period, key), [0] * len(steps))
            for i, n in enumerate(np.bincount(step, minlength=len(steps)).tolist()):
                counts[i] += n


def _periods(clock: Clock | None, moments: int) -> tuple[Ints, Bools]:
    """Each moment's period, 0 when not known, and whether play was live."""
    period = np.zeros(moments, np.int64)
    for n, one in enumerate(clock["periods"] if clock else [], 1):
        period[one["from"] : one["to"] + 1] = n
    live = period > 0
    for stop in clock["stops"] if clock else []:
        live[stop["from"] : stop["to"] + 1] = False
    return period, live


def _grid(
    record: GameRecord,
    said: Carried,
    shifts: Sequence[Shift],
    paths: Sequence[PathRow],
) -> list[_One]:
    kinds = {p[0]: counts_as(p[1], p[2]) for p in paths}
    out = []
    for s in shifts:
        if s["kind"] not in ("skater", "goalie"):
            continue
        size = s["off"] - s["on"] + 1
        x, y, speed, held = (np.full(size, np.nan) for _ in range(4))
        counts, him = np.ones(size, bool), np.zeros(size, bool)
        for path, first, last in s["parts"]:
            if kinds.get(path) != s["kind"]:
                counts[first - s["on"] : last - s["on"] + 1] = False
                continue
            for m in range(first, last + 1):
                i, at = m - s["on"], m / RATE
                spot = record.judge(path, at, "other")
                if spot is None:
                    continue
                x[i], y[i] = spot.x, spot.y
                him[i] = said.himself(s["id"], at) is not None
                moving = record.movement(path, at)
                if moving:
                    speed[i] = moving.speed
                    if moving.as_ == "seen":
                        held[i] = moving.speed - moving.speedOff
        goalie = s["kind"] == "goalie"
        out.append(
            _One(s["id"], s["side"], goalie, s["on"], s["off"], counts, x, y, speed, held, him)
        )
    return out


class _Side(NamedTuple):
    """The skaters of a side, each moment a row."""

    x: Floats  # Moments by places; not a number where nobody stands or nobody knows where.
    y: Floats
    speed: Floats
    on: Ints  # How many are on the ice.
    place: dict[int, int]  # Shift to its column.


def _side(rows: list[_One], side: Side, moments: int) -> _Side:
    some = sorted((r for r in rows if r.side == side and not r.goalie), key=lambda r: r.on)
    free: list[int] = []  # From which moment each column is free.
    place = {}
    for r in some:
        k = next((k for k, end in enumerate(free) if end <= r.on), len(free))
        free[k : k + 1] = [r.off + 1]
        place[r.id] = k
    x, y, speed = (np.full((moments, max(1, len(free))), np.nan) for _ in range(3))
    on = np.zeros(moments, np.int64)
    for r in some:
        at, k = slice(r.on, r.off + 1), place[r.id]
        on[at] += r.counts
        for grid, value in ((x, r.x), (y, r.y), (speed, r.speed)):
            grid[at, k] = np.where(r.counts, value, np.nan)
    return _Side(x, y, speed, on, place)


def _runs(flags: Bools) -> list[tuple[int, int]]:
    edges = np.flatnonzero(np.diff(np.r_[False, flags, False].astype(np.int8))).tolist()
    return list(zip(edges[::2], edges[1::2], strict=True))


def _door(r: _One, i: int, head: Head, some: Bools) -> bool:
    """Whether a shift begins or ends here at the boards, and not where the film does."""
    m = r.on + i
    if m < SECOND or m >= len(some) - SECOND or not some[m - SECOND : m + SECOND + 1].all():
        return False
    x, y, rink = r.x[i], r.y[i], head["rink"]
    return bool(min(x, rink["length"] - x, y, rink["width"] - y) <= DOOR_FT)


def _held(flags: Bools, seconds: float) -> Ints:
    """One at the start of each run that lasts that long."""
    starts = np.zeros(len(flags), np.int64)
    for a, b in _runs(flags):
        if b - a >= seconds * RATE:
            starts[a] = 1
    return starts


def _player(
    out: _Sums,
    r: _One,
    period: Ints,
    live: Bools | None,
    play: Bools | None,
    mates: _Side | None,
    begins: bool,
    lim: Limits,
) -> None:
    """Live is None without a clock: then only what needs no live play.

    Play is live without the margin before a line-up. Only the best speed uses all of
    live: a glide cannot raise it.
    """
    at = slice(r.on, r.off + 1)
    when = period[at]
    judged = r.him & r.counts
    if live is not None:
        judged = judged & live[at]
    sure = judged if play is None else judged & play[at]
    known = sure & np.isfinite(r.speed)
    speed = np.nan_to_num(r.speed)
    if r.goalie:
        if play is not None and "goalie" in lim:
            out.by_period(r.id, when, "goalie", speed * 10, known)
        return

    if "top" in lim:
        # The best speed held, every look of it seen, its error taken off.
        held, size = np.where(judged, r.held, np.nan), round(lim["top"]["held_s"] * RATE)
        if len(held) >= size:
            least = np.lib.stride_tricks.sliding_window_view(held, size).min(1)
            if np.isfinite(least).any():
                best = int(np.nanargmax(least))
                out.add(r.id, int(when[best]), "top", max(0.0, float(least[best])) * 10, 1)
    if "sprints" in lim:
        fast = known & (speed > lim["sprints"]["speed_ft_s"])
        out.by_period(r.id, when, "sprints", _held(fast, lim["sprints"]["held_s"]), known)
    if play is None:
        return

    if {"distance", "third"} & lim.keys():
        out.by_period(r.id, when, "speed", speed * 10, known)
    pace = lim.get("pace")
    if "still" in lim or pace:
        under = lim["still"]["speed_ft_s"] if "still" in lim else lim["pace"]["slow_ft_s"]
        out.by_period(r.id, when, "still", speed < under, known)
    if pace:
        low, high, top = pace["slow_ft_s"], pace["middle_ft_s"], pace["fast_ft_s"]
        out.by_period(r.id, when, "slow", (speed >= low) & (speed < high), known)
        out.by_period(r.id, when, "middle", (speed >= high) & (speed < top), known)
        out.by_period(r.id, when, "fast", speed >= top, known)

    ratios = [id for id in ("late", "long") if id in lim]
    if begins and ratios:
        since = np.arange(len(speed)) / RATE
        first = known & (since < lim[ratios[0]]["first_s"])
        out.by_period(r.id, when, "early", speed * 10, first)
        for id in ratios:
            out.by_period(r.id, when, id, speed * 10, known & (since > lim[id]["after_s"]))

    if mates and "crowd" in lim:
        x, y = mates.x[at], mates.y[at]
        with np.errstate(invalid="ignore"):
            far = np.hypot(x - r.x[:, None], y - r.y[:, None])
        far[:, mates.place[r.id]] = np.nan
        near = np.where(np.isfinite(far), far, np.inf).min(1)
        placed = np.isfinite(far).sum(1)
        # Near is near whoever else is missing; apart only when every mate has a place.
        apart = lim["crowd"]["apart_ft"]
        told = sure & ((near <= apart) | ((placed > 0) & (placed == mates.on[at] - 1)))
        out.by_period(r.id, when, "apart", near > apart, told)


def _shape(out: _Sums, team: int, ours: _Side, period: Ints, live: Bools, lim: Limits) -> None:
    seen = np.isfinite(ours.x).sum(1)
    for id in ("spread", "long_wide", "lines"):
        if id not in lim:
            continue
        # A shape needs every skater on the ice placed: a missed one would shrink it.
        fewest, most = lim[id]["fewest"], lim[id]["most"]
        shaped = live & (seen >= fewest) & (seen <= most) & (ours.on == seen)
        for p in np.unique(period[shaped]).tolist():
            here = shaped & (period == p)
            x, y = ours.x[here], ours.y[here]
            if id == "spread":
                away = np.hypot(x - np.nanmean(x, 1)[:, None], y - np.nanmean(y, 1)[:, None])
                out.middle(team, p, "spread", np.nanmedian(away, 1))
            elif id == "long_wide":
                out.middle(team, p, "length", np.nanmax(x, 1) - np.nanmin(x, 1))
                out.middle(team, p, "width", np.nanmax(y, 1) - np.nanmin(y, 1))
            else:
                # Not a number sorts last.
                along = np.sort(x, axis=1)[:, : int(most)]
                out.middle(team, p, "gap", np.nanmax(np.diff(along, axis=1), 1))


def _faceoffs(out: _Sums, team: int, clock: Clock, period: Ints) -> None:
    dots = [
        (int(period[min(s["to"] + 1, len(period) - 1)]), s["dot"])
        for s in clock["stops"]
        if s["dot"] is not None
    ]
    every: dict[int, int] = {}
    for p, _ in dots:
        every[p] = every.get(p, 0) + 1
    for p, dot in set(dots):
        out.add(team, p, f"dot{dot}", dots.count((p, dot)), every[p])


def _play(
    out: _Sums, team: int, ours: _Side, clock: Clock, period: Ints, play: Bools, lim: Limits
) -> None:
    """What a side's live play and faceoffs give."""
    if "faceoffs" in lim:
        _faceoffs(out, team, clock, period)
    if "change" in lim:
        short = ours.on < lim["change"]["skaters"]
        out.by_period(team, period, "short", short, play & (ours.on > 0))
    if "ready" in lim:
        # Who of ours stood in the last moments before play started at a dot. A skater
        # counts only where every one of those moments has a speed.
        size = round(lim["ready"]["before_s"] * RATE)
        skaters = int(lim["ready"]["skaters"])
        for stop in clock["stops"]:
            drop = stop["to"]
            if stop["dot"] is None or drop < size:
                continue
            speed = ours.speed[drop - size + 1 : drop + 1]
            told = np.isfinite(speed).all(0)
            if told.any():
                still = int((speed[:, told] < lim["ready"]["speed_ft_s"]).all(0).sum())
                when = int(period[min(drop + 1, len(period) - 1)])
                out.add(team, when, "ready", min(still, skaters), min(int(told.sum()), skaters))


def tally(
    record: GameRecord,
    head: Head,
    shifts: list[Shift],
    clock: Clock | None,
    stats: StatList,
    *,
    numbers: list[NumberRow],
    paths: list[PathRow],
) -> Tally:
    """Tops and bottoms of one part of a game. Without a clock, nothing that needs live play.

    Both sides are summed: each by its shifts, and as a team side a as shift 0 and side b
    as shift -1. The reader keeps ours. Rest, double shifts and time together are read
    from the shifts themselves.
    """
    lim: Limits = {one["id"]: one["limits"] for one in stats["stats"]}
    out = _Sums(stats)
    moments = int(head["seconds"] * RATE) + 1
    period, live = _periods(clock, moments)
    # Players line up some seconds after the whistle, and the clock only sees the line-up.
    # So nothing in the margin before one is judged: we do not know that it was play.
    # The widest of the list's margins holds for all, since numbers share sums.
    margin = round(max((one.get("margin_s", 0) for one in lim.values()), default=0) * RATE)
    play = live.copy()
    for stop in clock["stops"] if clock else []:
        play[max(0, stop["from"] - margin) : stop["from"]] = False
    said = carry(record, shifts, numbers)
    rows = _grid(record, said, shifts, paths)
    sides: dict[Side, _Side] = {side: _side(rows, side, moments) for side in ("a", "b")}
    seen = np.zeros(moments, bool)  # Somebody is on the ice.
    for r in rows:
        seen[r.on : r.off + 1] |= r.counts

    for r in rows:
        if not r.counts.any():
            continue
        p = int(period[r.on])
        if "shifts" in lim:
            out.add(r.id, p, "shifts", 1, 1)
        if "ice" in lim:
            out.add(r.id, p, "ice", int(r.counts.sum()), 1)
        # A whole shift: on and off at the boards, never cut by the film.
        begins = _door(r, 0, head, seen)
        if "shift" in lim and begins and _door(r, r.off - r.on, head, seen):
            out.middle(r.id, p, "shift", np.array([(r.off - r.on) / RATE]))
        mates = sides.get(r.side) if r.side else None
        _player(
            out, r, period, live if clock else None, play if clock else None, mates, begins, lim
        )

    team: tuple[tuple[int, Side], ...] = ((0, "a"), (-1, "b"))
    for shift, side in team:
        _shape(out, shift, sides[side], period, play if clock else np.ones(moments, bool), lim)
        if clock:
            _play(out, shift, sides[side], clock, period, play, lim)

    at = {key: n for n, key in enumerate(out.keys)}
    return Tally(
        list=stats["version"],
        keys=out.keys,
        rows=[[s, p, at[k], *out.rows[s, p, k]] for s, p, k in sorted(out.rows)],
        bins=sorted((s, p, at[k], counts) for (s, p, k), counts in out.bins.items()),
    )
