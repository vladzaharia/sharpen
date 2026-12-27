"""Attacks, pressure on the puck's carrier and races for a loose puck, by rule.

Read off what the record holds: skaters' places, the puck where it was seen, who could
have it there, and the clock. Only in play by the clock. A moment in which the puck was
not seen says nothing, so most of what happens is not told. An attack's `ended`: 0 the
other side got the puck, 1 its own side had it out of the zone, 2 the whistle. `sure` is
the mean chance, of 100, of who had the puck.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import NamedTuple

import numpy as np
from numpy.typing import NDArray

from .form import MINUTE, RATE, Clock, Head, PathRow, Play, PuckMinute
from .judge import GameRecord, counts_as

Floats = NDArray[np.float64]

# Feet and moments, ten to a second.
HAS = 50  # From this chance on, of 100, a skater has the puck.
NEAR = 8.0  # An opponent this close presses.
PRESSED = 3  # Moments of it.
SOON = 2 * RATE  # What follows later than this is not tied to what was before.
LOOSE = 6.0  # Nobody this close: the puck is loose.
FREE = 3  # Moments it is seen loose before there is a race.
SPAN = 9  # From the first seen loose to the hold, at least.
TAKEN = 8  # From the last of them to the first hold: longer, and another may have touched it.
RACE = 25.0  # The other side's nearest has to be this close to the man who got it.
MARKS = 2  # Holds before the puck is a side's.


class Ice(NamedTuple):
    """The game moment by moment."""

    sides: dict[int, str]  # Skaters' paths.
    x: dict[int, Floats]  # Feet from the left end over the whole game; NaN: not there.
    y: dict[int, Floats]
    puck: Floats  # moments by 2; NaN where not seen.
    who: list[tuple[int, int] | None]  # Path and chance, of 100.
    live: NDArray[np.bool_]  # In play.
    ways: dict[str, list[int]]  # A side's sign of attack at each moment; 0: not known.
    blue: tuple[float, float]
    here: list[list[int]]  # Who is there at each moment.


def present(x: dict[int, Floats], moments: int) -> list[list[int]]:
    """Once for the whole game: a long one has thousands of paths."""
    out: list[list[int]] = [[] for _ in range(moments)]
    for id, way in x.items():
        for m in np.flatnonzero(np.isfinite(way)):
            out[m].append(id)
    return out


def read(
    record: GameRecord,
    head: Head,
    paths: Sequence[PathRow],
    clock: Clock,
    puck: Sequence[PuckMinute],
) -> Ice:
    moments = int(head["seconds"] * RATE)
    sides: dict[int, str] = {}
    xs: dict[int, Floats] = {}
    ys: dict[int, Floats] = {}
    for id, kind, sure, side, _, first, last in paths:
        if side is None or counts_as(kind, sure) != "skater":
            continue
        x, y = np.full(moments, np.nan), np.full(moments, np.nan)
        for m in range(first, min(last + 1, moments)):
            spot = record.judge(id, m / RATE, "other")
            if spot:
                x[m], y[m] = spot.x, spot.y
        sides[id], xs[id], ys[id] = side, x, y
    seen = np.full((moments, 2), np.nan)
    who: list[tuple[int, int] | None] = [None] * moments
    for n, minute in enumerate(puck):
        start = n * MINUTE
        for run in minute["runs"]:
            x, y = np.cumsum(run["x"]) / 10, np.cumsum(run["y"]) / 10
            for i, how in enumerate(run["how"]):
                m = start + run["from"] + i
                if how == "s" and m < moments:
                    seen[m] = x[i], y[i]
        for a, b, id, chance in minute["who"]:
            for m in range(start + a, min(start + b + 1, moments)):
                held = who[m]
                if id in sides and (held is None or chance > held[1]):
                    who[m] = id, chance
    live = np.zeros(moments, bool)
    ways = {"a": [0] * moments, "b": [0] * moments}
    for period in clock["periods"]:
        a, b = period["from"], min(period["to"] + 1, moments)
        live[a:b] = True
        if period["left"]:
            for side, way in ways.items():
                way[a:b] = [1 if side == period["left"] else -1] * (b - a)
    for stop in clock["stops"]:
        live[stop["from"] : stop["to"] + 1] = False
    blue = head["rink"]["blue"]
    return Ice(
        sides, xs, ys, seen, who, live, ways, (blue[0], blue[1]), present(xs, moments)
    )


def _play(
    kind: str, start: int, end: int, side: str, who: dict[str, int], values, seen
) -> Play:
    return {
        "kind": kind,
        "from": start,
        "to": end,
        "side": "a" if side == "a" else "b",
        "about": None,
        "who": who,
        "values": values,
        "seen": seen,
    }


def _seen(ice: Ice, start: int, end: int) -> int:
    return round(100 * float(np.isfinite(ice.puck[start : end + 1, 0]).mean()))


def _holds(ice: Ice) -> list[tuple[int, int, int]]:
    """Moment, path and chance of every moment somebody has the puck."""
    out = []
    for m, held in enumerate(ice.who):
        if held and held[1] >= HAS and ice.live[m] and np.isfinite(ice.puck[m, 0]):
            out.append((m, held[0], held[1]))
    return out


def _nearest(
    ice: Ice, m: int, x: float, y: float, not_of: str | None = None
) -> tuple[float, int]:
    """Feet to the nearest skater, of the other side than not_of where that is given."""
    best = (float("inf"), 0)
    for id in ice.here[m]:
        if ice.sides[id] == not_of:
            continue
        far = float(np.hypot(ice.x[id][m] - x, ice.y[id][m] - y))
        if far < best[0]:
            best = far, id
    return best


def _pressure(ice: Ice) -> list[Play]:
    runs: list[list[tuple[int, int, float, int, int]]] = []
    for m, id, chance in _holds(ice):
        x, y = ice.x[id][m], ice.y[id][m]
        far, him = _nearest(ice, m, x, y, ice.sides[id])
        if far > NEAR:
            continue
        last = runs[-1][-1] if runs else None
        if not last or last[1] != id or m - last[0] > TAKEN:
            runs.append([])
        runs[-1].append((m, id, far, him, chance))
    out = []
    for run in runs:
        if len(run) < PRESSED:
            continue
        near = min(run, key=lambda r: r[2])
        start, end, id = run[0][0], run[-1][0], run[0][1]
        values = {
            "gap_ft": round(10 * near[2]),
            "sure": round(sum(r[4] for r in run) / len(run)),
        }
        who = {"carrier": id, "presser": near[3]}
        out.append(
            _play(
                "pressure",
                start,
                end,
                ice.sides[id],
                who,
                values,
                _seen(ice, start, end),
            )
        )
    return out


def _races(ice: Ice) -> list[Play]:
    out = []
    free: list[int] = []
    for m in range(len(ice.live)):
        x, y = ice.puck[m]
        if not ice.live[m]:
            free = []
            continue
        if not np.isfinite(x):
            continue
        held = ice.who[m]
        if held and held[1] >= HAS:
            if len(free) >= FREE and m - free[-1] <= TAKEN and m - free[0] >= SPAN:
                id = held[0]
                side = ice.sides[id]
                far, second = _nearest(ice, m, ice.x[id][m], ice.y[id][m], side)
                if far <= RACE:
                    values = {"gap_ft": round(10 * far), "sure": held[1]}
                    who = {"first": id, "second": second}
                    start = free[0]
                    out.append(
                        _play("race", start, m, side, who, values, _seen(ice, start, m))
                    )
            free = []
        elif _nearest(ice, m, x, y)[0] > LOOSE:
            if free and m - free[-1] > TAKEN:
                free = []
            free.append(m)
        else:
            free = []
    return out


def _zone(ice: Ice, x: float, way: int) -> int:
    """0: the side's own zone. 1: between the blue lines. 2: the zone it attacks."""
    zone = int(x >= ice.blue[0]) + int(x > ice.blue[1])
    return zone if way > 0 else 2 - zone


def _possessions(ice: Ice) -> list[list[tuple[int, int, int]]]:
    """Holds of one side in a row, no stop between. A lone hold of the other side is noise."""
    out: list[list[tuple[int, int, int]]] = []
    other: list[tuple[int, int, int]] = []
    for hold in _holds(ice):
        m, id, _ = hold
        if out:
            last = out[-1][-1]
            if not ice.live[last[0] : m].all():
                out, other = [*out, [hold]], []
                continue
            if ice.sides[id] == ice.sides[last[1]]:
                out[-1].append(hold)
                other = []
                continue
            other = [h for h in other if m - h[0] <= SOON] + [hold]
            if len(other) >= MARKS:
                out.append(other)
                other = []
        else:
            out.append([hold])
    return out


def _attacks(ice: Ice) -> list[Play]:
    chains = _possessions(ice)
    ours = [(m, ice.sides[id]) for m, id, _ in _holds(ice)]
    out = []
    for n, chain in enumerate(chains):
        if len(chain) < MARKS:
            continue
        first, side = chain[0][0], ice.sides[chain[0][1]]
        way = ice.ways[side][first]
        if not way:
            continue
        after = chains[n + 1] if n + 1 < len(chains) else []
        until = after[0][0] if after else len(ice.live)
        stop = next((m for m in range(chain[-1][0], until) if not ice.live[m]), None)
        until = until if stop is None else stop
        # Stretches with the puck in the zone attacked, parted by its being seen outside.
        inside: list[list[int]] = []
        gone: list[int] = []  # The moment each was seen to have left.
        open_ = False
        for m in range(first, until):
            x = ice.puck[m, 0]
            if not np.isfinite(x):
                continue
            if _zone(ice, x, way) == 2:
                if not open_:
                    inside.append([])
                    gone.append(-1)
                    open_ = True
                inside[-1].append(m)
            elif open_:
                gone[-1], open_ = m, False
        for times, left in zip(inside, gone, strict=True):
            if len(times) < MARKS:
                continue
            start, end = times[0], times[-1]
            values = {"sure": round(sum(h[2] for h in chain) / len(chain))}
            if left >= 0:
                if any(left <= m <= end + SOON and i == side for m, i in ours):
                    values["ended"] = 1  # They had it outside the zone.
            elif after and stop is None and after[0][0] - end <= SOON:
                values["ended"] = 0  # The other side got it.
            elif stop is not None and stop - end <= SOON:
                values["ended"] = 2  # The whistle.
            out.append(
                _play("attack", start, end, side, {}, values, _seen(ice, start, end))
            )
    return out


def press(ice: Ice) -> list[Play]:
    return sorted(
        _attacks(ice) + _pressure(ice) + _races(ice),
        key=lambda p: (p["from"], p["kind"]),
    )
