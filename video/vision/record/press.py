"""Attacks and pressure on the puck's carrier, by rule.

Read off what the record holds: everybody's places, the puck where it was seen, who could
have it there, and the clock. Only in play by the clock. A moment in which the puck was not
seen says nothing, so most of what happens is not told, and one battle can stand here in
several pieces: these are examples to look at, never counts. One attack here may be two
with an unseen turnover between, so its length says nothing. An attack's `ended`: 0 the
other side got the puck, 1 its own side had it out of the zone. `held` is the mean chance,
of 100, that who is said to have had the puck had it.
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
HAS = 50  # From this chance on, of 100, somebody has the puck.
NEAR = 8.0  # An opponent this close presses.
PRESSED = 3  # Moments of it.
SOON = 2 * RATE  # What follows later than this is not tied to what was before.
APART = 8  # Moments between two sightings of it, at most.
MARKS = 2  # Holds before the puck is a side's.
# The clock sees them line up, not the whistle before it. As the tally: what is this
# shortly before a line-up or a period's end may be dead play, and tells nothing.
BEFORE = 15 * RATE
NET = 3.0  # From the middle of the goal to a post, and as deep behind its line.
OTHER = {"a": "b", "b": "a"}


class Ice(NamedTuple):
    """The game moment by moment."""

    sides: dict[int, str]  # The paths of skaters whose side is known.
    x: dict[int, Floats]  # Theirs. Feet; NaN: not there.
    y: dict[int, Floats]
    puck: Floats  # moments by 2; NaN where not seen.
    who: list[tuple[int, int] | None]  # Path and chance, of 100, whoever it is.
    live: NDArray[np.bool_]  # In play.
    ways: dict[str, list[int]]  # A side's sign of attack at each moment; 0: not known.
    blue: tuple[float, float]
    goals: Sequence[Sequence[float]]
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
        if not side or counts_as(kind, sure) != "skater":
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
                if held is None or chance > held[1]:
                    who[m] = id, chance
    live = np.zeros(moments, bool)
    ways = {"a": [0] * moments, "b": [0] * moments}
    for period in clock["periods"]:
        a, b = period["from"], min(period["to"] + 1, moments)
        live[a : max(a, b - BEFORE)] = True
        if period["left"]:
            for side, way in ways.items():
                way[a:b] = [1 if side == period["left"] else -1] * (b - a)
    for stop in clock["stops"]:
        live[max(0, stop["from"] - BEFORE) : stop["to"] + 1] = False
    rink = head["rink"]
    blue = rink["blue"][0], rink["blue"][1]
    return Ice(sides, xs, ys, seen, who, live, ways, blue, rink["goals"], present(xs, moments))


def _play(
    kind: str,
    start: int,
    end: int,
    side: str,
    who: dict[str, int],
    values: dict[str, int],
    ice: Ice,
) -> Play:
    seen = np.isfinite(ice.puck[start : end + 1, 0]).mean()
    return {
        "kind": kind,
        "from": start,
        "to": end,
        "side": "a" if side == "a" else "b",
        "about": None,
        "who": who,
        "values": values,
        "seen": round(100 * float(seen)),
    }


def _holds(ice: Ice) -> list[tuple[int, int, int]]:
    """Moment, path and chance wherever a skater of a known side has the puck."""
    out = []
    for m in np.flatnonzero(ice.live & np.isfinite(ice.puck[:, 0])):
        held = ice.who[m]
        if held and held[1] >= HAS and held[0] in ice.sides:
            out.append((int(m), *held))
    return out


def _nearest(ice: Ice, m: int, x: float, y: float, side: str) -> tuple[float, int]:
    """Feet to the nearest skater of a side."""
    best = (float("inf"), 0)
    for id in ice.here[m]:
        if ice.sides[id] != side:
            continue
        far = float(np.hypot(ice.x[id][m] - x, ice.y[id][m] - y))
        if far < best[0]:
            best = far, id
    return best


def _net_between(ice: Ice, one: int, two: int, m: int) -> bool:
    ends = np.array([[ice.x[id][m], ice.y[id][m]] for id in (one, two)])
    way = ends[0] + np.linspace(0, 1, 9)[:, None] * (ends[1] - ends[0])
    middle = (ice.blue[0] + ice.blue[1]) / 2
    for x, y in ice.goals:
        behind = (way[:, 0] - x) * (1 if x > middle else -1)
        if ((behind >= 0) & (behind <= NET) & (np.abs(way[:, 1] - y) <= NET)).any():
            return True
    return False


def _drawn(ice: Ice, m: int) -> bool:
    """So shortly after a faceoff that both sides still stand on the puck."""
    return not ice.live[max(0, m - SOON) : m].all()


def _pressure(ice: Ice) -> list[Play]:
    runs: list[list[tuple[int, int, float, int, int]]] = []
    for m, id, chance in _holds(ice):
        far, him = _nearest(ice, m, ice.x[id][m], ice.y[id][m], OTHER[ice.sides[id]])
        if far > NEAR or _drawn(ice, m) or _net_between(ice, id, him, m):
            continue
        last = runs[-1][-1] if runs else None
        if not last or last[1] != id or m - last[0] > APART:
            runs.append([])
        runs[-1].append((m, id, far, him, chance))
    out = []
    for run in runs:
        if len(run) < PRESSED:
            continue
        near = min(run, key=lambda r: r[2])
        id = run[0][1]
        values = {"gap_ft": round(10 * near[2]), "held": round(sum(r[4] for r in run) / len(run))}
        who = {"carrier": id, "presser": near[3]}
        out.append(_play("pressure", run[0][0], run[-1][0], ice.sides[id], who, values, ice))
    return out


def _attacked(ice: Ice, m: int, way: int) -> bool:
    """The puck is in the zone attacked."""
    x = ice.puck[m, 0]
    return bool(x > ice.blue[1] if way > 0 else x < ice.blue[0])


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
    out = []
    for n, chain in enumerate(chains):
        first, side = chain[0][0], ice.sides[chain[0][1]]
        way = ice.ways[side][first]
        if not way:
            continue
        after = chains[n + 1][0][0] if n + 1 < len(chains) else len(ice.live)
        stop = next((m for m in range(chain[-1][0], after) if not ice.live[m]), None)
        until = after if stop is None else stop
        # Stretches with the puck in the zone attacked, parted by its being seen outside.
        inside: list[list[int]] = [[]]
        for m in range(first, until):
            if not np.isfinite(ice.puck[m, 0]):
                continue
            if _attacked(ice, m, way):
                inside[-1].append(m)
            elif inside[-1]:
                inside.append([])
        for times in inside:
            # A puck shot in or out is no attack: one begins when a man of the side has it there.
            ours = [h for h in chain if times and times[0] <= h[0] <= times[-1]]
            if len(ours) < MARKS:
                continue
            start, end = ours[0][0], times[-1]
            values = {"held": round(sum(h[2] for h in ours) / len(ours))}
            later = [m for m, _, _ in chain if end < m <= end + SOON]
            if later and not _attacked(ice, later[0], way):
                values["ended"] = 1  # They had it outside the zone.
            elif not later and stop is None and after <= min(end + SOON, len(ice.live) - 1):
                values["ended"] = 0  # The other side got it.
            out.append(_play("attack", start, end, side, {}, values, ice))
    return out


def press(ice: Ice) -> list[Play]:
    return sorted(_attacks(ice) + _pressure(ice), key=lambda p: (p["from"], p["kind"]))
