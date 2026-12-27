"""The sums: tops and bottoms for each shift and for the team, from which numbers are read.

Nothing here divides. A moment of one player counts only where `himself` says it was
them and the clock says play was live. Others around them may be worked out. Somebody
whose kind or side is not sure is on the ice on no side. Only what the list names is
added up.

More rows than the form holds: whole shifts of players are left out, the last first,
rows and bins alike. The team's stay.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from typing import NamedTuple

import numpy as np
from numpy.typing import NDArray

from .carry import Carried, NumberRow, carry
from .form import MAX_ROWS, RATE, Clock, Head, PathRow, Shift, Side, StatList, Tally
from .judge import GameRecord, counts_as
from .make import WORKED

type Floats = NDArray[np.float64]
type Ints = NDArray[np.int64]
type Bools = NDArray[np.bool_]

SECOND = RATE  # Moments without anybody that are a hole in the film.
# The thresholds the list does not hold: how near the boards a shift begins and ends,
DOOR_FT = 5.0
# and how near another skater the tracker may take one for the other: no speed is taken there.
CLEAR_FT = 6.0
# and in how much of a period's play somebody may stand there who could be one of a side.
UNSURE = 0.2
FULL = 5  # Skaters of a side: with so many, nobody else there is one of them.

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
    held: Floats  # Speed less its error.
    him: Bools  # Really seen, and surely them.
    worked: Bools  # Worked out between two looks.
    loose: Bools  # On the ice, on no side: kind or side not sure.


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
        if s["kind"] not in ("skater", "goalie", "unknown"):
            continue
        size = s["off"] - s["on"] + 1
        x, y, speed, held = (np.full(size, np.nan) for _ in range(4))
        him, worked = np.zeros(size, bool), np.zeros(size, bool)
        counts = np.full(size, s["kind"] != "unknown")
        loose = np.full(size, s["kind"] == "unknown" or (s["kind"] == "skater" and not s["side"]))
        for path, first, last in s["parts"]:
            part = slice(first - s["on"], last - s["on"] + 1)
            kind = kinds.get(path)
            if s["kind"] == "unknown" or kind != s["kind"]:
                counts[part] = False
                # Nobody waits for an official or for somebody in street clothes.
                loose[part] = s["kind"] != "goalie" and kind not in ("official", "other")
            if not (counts[part] | loose[part]).any():
                continue
            for m in range(first, last + 1):
                i, at = m - s["on"], m / RATE
                spot = record.judge(path, at, "other")
                if spot is None:
                    continue
                x[i], y[i] = spot.x, spot.y
                him[i] = said.himself(s["id"], at) is not None
                worked[i] = record.judge(path, at, "him") is None
                moving = record.movement(path, at)
                if moving:
                    speed[i], held[i] = moving.speed, moving.speed - moving.speedOff
        out.append(
            _One(
                *(s["id"], s["side"], s["kind"] == "goalie", s["on"], s["off"]),
                *(counts, x, y, speed, held, him, worked, loose),
            )
        )
    return out


class _Side(NamedTuple):
    """Some of the skaters, each moment a row."""

    x: Floats  # Moments by places; not a number where nobody stands or nobody knows where.
    y: Floats
    speed: Floats
    on: Ints  # How many are on the ice.
    place: dict[int, int]  # Shift to its column.


def _stack(rows: list[tuple[_One, Bools]], moments: int) -> _Side:
    """Each shift where its flags say, goalies left out."""
    some = sorted(
        ((r, there) for r, there in rows if not r.goalie and there.any()), key=lambda one: one[0].on
    )
    free: list[int] = []  # From which moment each column is free.
    place = {}
    for r, _ in some:
        k = next((k for k, end in enumerate(free) if end <= r.on), len(free))
        free[k : k + 1] = [r.off + 1]
        place[r.id] = k
    x, y, speed = (np.full((moments, max(1, len(free))), np.nan) for _ in range(3))
    on = np.zeros(moments, np.int64)
    for r, there in some:
        at, k = slice(r.on, r.off + 1), place[r.id]
        on[at] += there
        for grid, value in ((x, r.x), (y, r.y), (speed, r.speed)):
            grid[at, k] = np.where(there, value, np.nan)
    return _Side(x, y, speed, on, place)


def _away(them: _Side, r: _One) -> Floats:
    """How far each of them is from this one, moment by moment."""
    at = slice(r.on, r.off + 1)
    with np.errstate(invalid="ignore"):
        far = np.hypot(them.x[at] - r.x[:, None], them.y[at] - r.y[:, None])
    if r.id in them.place:
        far[:, them.place[r.id]] = np.nan
    return far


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


def _sprints(fast: Bools, bridge: Bools, clear: Bools, seconds: float) -> Ints:
    """One in each run of fast moments that holds that long, seen, with nobody near.

    A run goes on over a few worked-out moments, which do not count as seen.
    """
    run = fast.copy()
    for a, b in _runs(~fast):
        if a and b < len(fast) and b - a <= round(WORKED * RATE) and bridge[a:b].all():
            run[a:b] = True
    starts = np.zeros(len(fast), np.int64)
    for a, b in _runs(run):
        for c, d in _runs(clear[a:b]):
            seen = fast[a + c : a + d]
            if seen.sum() >= seconds * RATE:
                starts[a + c + int(seen.argmax())] = 1
                break
    return starts


def _player(
    out: _Sums,
    r: _One,
    period: Ints,
    live: Bools | None,
    play: Bools | None,
    mates: _Side | None,
    loose: _Side,
    skaters: _Side,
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

    clear = ~(_away(skaters, r) <= CLEAR_FT).any(1)
    if "top" in lim:
        # The best speed held, every look of it seen, its error taken off.
        held, size = np.where(judged & clear, r.held, np.nan), round(lim["top"]["held_s"] * RATE)
        if len(held) >= size:
            least = np.lib.stride_tricks.sliding_window_view(held, size).min(1)
            if np.isfinite(least).any():
                best = int(np.nanargmax(least))
                out.add(r.id, int(when[best]), "top", max(0.0, float(least[best])) * 10, 1)
    if "sprints" in lim:
        over = lim["sprints"]["speed_ft_s"]
        bridge = r.worked & r.counts & ~(r.speed <= over)
        if play is not None:
            bridge &= play[at]
        starts = _sprints(known & (speed > over), bridge, clear, lim["sprints"]["held_s"])
        out.by_period(r.id, when, "sprints", starts, known & clear)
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
        # The early speed is that of the shifts which go on to have a late one.
        if (known & (since > min(lim[id]["after_s"] for id in ratios))).any():
            first = known & (since < lim[ratios[0]]["first_s"])
            out.by_period(r.id, when, "early", speed * 10, first)
        for id in ratios:
            out.by_period(r.id, when, id, speed * 10, known & (since > lim[id]["after_s"]))

    if mates and "crowd" in lim:
        far = _away(mates, r)
        near = np.where(np.isfinite(far), far, np.inf).min(1)
        placed = np.isfinite(far).sum(1)
        # Near is near whoever else is missing; apart only when every mate has a place.
        apart = lim["crowd"]["apart_ft"]
        # Somebody on no side may be a mate: each of them is placed and away, or nothing is told.
        unsure = loose.on[at] > (_away(loose, r) > apart).sum(1)
        alone = (placed > 0) & (placed == mates.on[at] - 1) & ~unsure
        told = sure & ((near <= apart) | alone)
        out.by_period(r.id, when, "apart", near > apart, told)


def _told(ours: _Side, loose: _Side, period: Ints, play: Bools) -> tuple[Bools, Ints, Ints]:
    """The moments of play that tell of a side, and by period how many there are of how many.

    Somebody on no side may be one of a side that has fewer than five. A period with
    too many such moments tells nothing.
    """
    there = play & (ours.on + loose.on > 0)
    sure = there & ((loose.on == 0) | (ours.on >= FULL))
    size = int(period.max()) + 1
    some, whole = (np.bincount(period[m], minlength=size) for m in (sure, there))
    return sure & (some >= (1 - UNSURE) * whole)[period], some, whole


def _shape(
    out: _Sums, team: int, ours: _Side, loose: _Side, period: Ints, live: Bools, lim: Limits
) -> None:
    told, some, whole = _told(ours, loose, period, live)
    if "spread" in lim:
        for p in np.unique(period[told]).tolist():
            out.add(team, p, "spread", int(some[p]), int(whole[p]))
    seen = np.isfinite(ours.x).sum(1)
    for id in ("spread", "long_wide", "lines"):
        if id not in lim:
            continue
        # A shape needs every skater on the ice placed: a missed one would shrink it.
        fewest, most = lim[id]["fewest"], lim[id]["most"]
        shaped = told & (seen >= fewest) & (seen <= most) & (ours.on == seen)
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
    # A dot without a faceoff is a nought when the period is known.
    none = {(p, int(key[3:])) for p in every if p for key in out.keys if key.startswith("dot")}
    for p, dot in set(dots) | none:
        out.add(team, p, f"dot{dot}", dots.count((p, dot)), every[p])


def _play(
    out: _Sums,
    team: int,
    ours: _Side,
    loose: _Side,
    clock: Clock,
    period: Ints,
    play: Bools,
    lim: Limits,
) -> None:
    """What a side's live play and faceoffs give."""
    if "faceoffs" in lim:
        _faceoffs(out, team, clock, period)
    if "change" in lim:
        short = ours.on < lim["change"]["skaters"]
        # Five of ours beside somebody unsure would count and four would not, so neither does.
        told = _told(ours, loose, period, play)[0] & (loose.on == 0)
        out.by_period(team, period, "short", short, told & (ours.on > 0))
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
    lim: Limits = {
        one["id"]: one["limits"] for one in stats["stats"] if clock or "clock" not in one["needs"]
    }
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
    sides: dict[Side, _Side] = {
        side: _stack([(r, r.counts) for r in rows if r.side == side], moments)
        for side in ("a", "b")
    }
    loose = _stack([(r, r.loose) for r in rows], moments)
    skaters = _stack([(r, r.counts | r.loose) for r in rows], moments)
    seen = np.zeros(moments, bool)  # Somebody is on the ice.
    for r in rows:
        seen[r.on : r.off + 1] |= r.counts

    for r in rows:
        # With a clock only time inside a period counts: the warm-up is not ice time.
        inside = np.arange(r.off - r.on + 1)
        if clock:
            inside = inside[period[r.on : r.off + 1] > 0]
        there = inside[r.counts[inside]]
        if not len(there):
            continue
        p = int(period[r.on + there[0]])
        if "shifts" in lim:
            out.add(r.id, p, "shifts", 1, 1)
        if "ice" in lim:
            out.add(r.id, p, "ice", len(there), 1)
        # A whole shift: on and off at the boards, never cut by the film.
        begins = _door(r, 0, head, seen)
        if "shift" in lim and begins and _door(r, r.off - r.on, head, seen):
            out.middle(r.id, p, "shift", np.array([(inside[-1] - inside[0]) / RATE]))
        mates = sides.get(r.side) if r.side else None
        _player(
            *(out, r, period, live if clock else None, play if clock else None),
            *(mates, loose, skaters, begins, lim),
        )

    team: tuple[tuple[int, Side], ...] = ((0, "a"), (-1, "b"))
    for shift, side in team:
        shaped = play if clock else np.ones(moments, bool)
        _shape(out, shift, sides[side], loose, period, shaped, lim)
        if clock:
            _play(out, shift, sides[side], loose, clock, period, play, lim)

    at = {key: n for n, key in enumerate(out.keys)}
    made = [[s, p, at[k], *out.rows[s, p, k]] for s, p, k in sorted(out.rows)]
    bins = sorted((s, p, at[k], counts) for (s, p, k), counts in out.bins.items())
    if len(made) > MAX_ROWS:
        each = Counter(row[0] for row in made)
        room = MAX_ROWS - sum(n for shift, n in each.items() if shift <= 0)
        kept = set()
        for shift in sorted(shift for shift in each if shift > 0):
            room -= each[shift]
            if room < 0:
                break
            kept.add(shift)
        made = [row for row in made if row[0] <= 0 or row[0] in kept]
        bins = [one for one in bins if one[0] <= 0 or one[0] in kept]
    return Tally(list=stats["version"], keys=out.keys, rows=made, bins=bins)
