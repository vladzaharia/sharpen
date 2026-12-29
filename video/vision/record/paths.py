"""Who a path is and which side it is on, voted over the whole path.

A kind or a side that is not sure is not told, and a wrong kind is worse than
`unknown`: statistics leave goalies and officials out. Nothing here looks at a
face, a body or a way of skating: the shirt, where somebody is and how far he
gets. How sure a kind is has not been measured over whole paths, so it is low.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field

import numpy as np
from numpy.typing import NDArray

from ..roles import GEAR, PLAIN, STRIPED
from ..sweater import Color
from .form import MINUTE, RATE, Kind, Look, PathMinute, PathRow, Side, number_and_color

Hints = dict[int, list[int]]  # Path to the counts of the four hints.

GOAL_LINE = 11.0  # Feet from the end boards.
_CREASE_FT = 10.0  # A goalie's ground: this near the middle of one goal.
HINTED_FT = 16.0  # The same, where his gear was seen too.
_GOALIE_SHARE = 0.85
_GOALIE_MOMENTS = 200  # Seen moments by place alone: a skater screens for less.
_HINTED_MOMENTS = 50
_STRETCH = 300  # Moments judged by themselves: a path may change person.
_SHORT_STRETCH = 100  # Fewer seen moments than this join the stretch before.
_MIN_HINTS = 10  # Looks that must have said something before they count.
MIN_STRIPED = 10  # Striped looks an official needs, however clear they are.
STRIPED_SHARE = 0.6  # And this share of the looks that said something.
_SOME = 0.1  # Stripes or gear this often, and he is not told as a skater.
_PLAIN_SHARE = 0.6
_GEAR_SHARE = 0.4
_STILL_MOMENTS = 900  # Standing on one spot near the boards this long: not playing.
_STILL_FT = 5.0
BOARDS_FT = 8.0
MOVING_FT = 25.0  # How far a skater gets who is told without a team to match.
MIN_COLORED = 5  # Looks with a readable color before a path has one.
COLOR_SHARE = 0.75
_SECOND_TEAM = 0.25  # The other side wears its color at least this much as often.
_THIRD_COLOR = 0.5  # A third color this much as worn as the second: no sides.
# How sure, out of 100. None of these was measured, so none is high.
_GEARED_SURE = 70  # A goalie in his gear.
_PLACE_SURE = 50  # A goalie by place alone.
_OFFICIAL_SURE = 60
_SKATER_SURE = 70  # Plain looks and a team's color.
_UNCHECKED_SURE = 40  # No looks, or no teams to match: an official may pass for him.
_OTHER_SURE = 50
# Colors the follower mistakes for one another: two such teams cannot be told apart.
ALIKE = {
    frozenset(pair)
    for pair in (
        (Color.WHITE, Color.GRAY),
        (Color.BLACK, Color.GRAY),
        (Color.BLACK, Color.NAVY),
        (Color.BLUE, Color.NAVY),
        (Color.BLUE, Color.LIGHT_BLUE),
        (Color.BLUE, Color.PURPLE),
        (Color.NAVY, Color.PURPLE),
        (Color.RED, Color.MAROON),
        (Color.RED, Color.ORANGE),
        (Color.RED, Color.PINK),
        (Color.ORANGE, Color.GOLD),
        (Color.YELLOW, Color.GOLD),
        (Color.GREEN, Color.LIME),
        (Color.GREEN, Color.TEAL),
    )
}


@dataclass
class Way:
    """What was seen of a path, and who it is."""

    first: int
    last: int = 0
    t: list[NDArray[np.int64]] = field(default_factory=list)  # Seen moments.
    xy: list[NDArray[np.float64]] = field(default_factory=list)  # Seen places, feet.
    kind: Kind = "unknown"
    sure: int = 0
    end: int = -1  # The goal he guards.
    geared: bool = False
    still: bool = False  # Stood by the boards all along.
    reach: float = 0.0  # Feet across the ground he covered.


type Ways = dict[int, Way]


def tracks(places: list[list[PathMinute]]) -> Ways:
    out: Ways = {}
    for minute, rows in enumerate(places):
        for row in rows:
            first = minute * MINUTE + row["from"]
            path = out.setdefault(row["id"], Way(first))
            path.last = first + len(row["how"]) - 1
            seen = np.frombuffer(row["how"].encode(), np.uint8) == ord("s")
            xy = np.cumsum(np.array([row["x"], row["y"]], float), axis=1).T / 10
            path.t.append(first + np.flatnonzero(seen))
            path.xy.append(xy[seen])
    return out


def _stretches(path: Way, xy: NDArray[np.float64]) -> list[NDArray[np.float64]]:
    """The seen places, cut where one stretch of time ends and the next begins."""
    which = (np.concatenate(path.t) - path.first) // _STRETCH
    out: list[NDArray[np.float64]] = []
    for part in np.split(xy, np.flatnonzero(np.diff(which)) + 1):
        if out and len(part) < _SHORT_STRETCH:
            out[-1] = np.concatenate([out[-1], part])
        else:
            out.append(part)
    return out


def spread(xy: NDArray[np.float64]) -> float:
    low, high = np.percentile(xy, [5, 95], axis=0)
    return float(np.hypot(*(high - low)))


def _still(xy: NDArray[np.float64], length: float, width: float) -> bool:
    x, y = np.median(xy, axis=0)
    return spread(xy) <= _STILL_FT and min(x, length - x, y, width - y) <= BOARDS_FT


def crease(xy: NDArray[np.float64], reach_ft: float, length: float, width: float) -> int:
    """The goal these places keep to, or -1."""
    for end, x in enumerate((GOAL_LINE, length - GOAL_LINE)):
        if np.mean(np.hypot(xy[:, 0] - x, xy[:, 1] - width / 2) <= reach_ft) >= _GOALIE_SHARE:
            return end
    return -1


def _sure(share: float) -> int:
    return min(99, round(share * 100))


def _tell(path: Way, hints: list[int], length: float, width: float) -> None:
    """The kind by looks and place. A skater still has to pass for one by color."""
    xy = np.concatenate(path.xy)
    if not len(xy):
        return
    counts = hints or [0] * 4
    said = counts[STRIPED] + counts[GEAR] + counts[PLAIN]
    share = [n / said if said >= _MIN_HINTS else 0.0 for n in counts]
    path.reach = spread(xy)
    if counts[STRIPED] >= MIN_STRIPED and share[STRIPED] >= STRIPED_SHARE:
        path.kind, path.sure = "official", _OFFICIAL_SURE
        return

    geared = share[GEAR] >= _GEAR_SHARE
    parts = _stretches(path, xy)
    ends = {crease(p, HINTED_FT if geared else _CREASE_FT, length, width) for p in parts}
    if ends != {-1}:
        # A goalie keeps to one net all along. Looks that say otherwise beat his place.
        least = _HINTED_MOMENTS if geared else _GOALIE_MOMENTS
        if len(ends) == 1 and (geared or said < _MIN_HINTS) and len(xy) >= least:
            path.kind, path.end, path.geared = "goalie", ends.pop(), geared
            path.sure = _GEARED_SURE if geared else _PLACE_SURE
        return
    if said and max(counts[STRIPED], counts[GEAR]) >= _SOME * said:
        return

    still = [_still(p, length, width) for p in parts]
    if any(still):
        path.still = all(still) and len(xy) >= _STILL_MOMENTS
    elif share[PLAIN] >= _PLAIN_SHARE:
        path.kind, path.sure = "skater", _SKATER_SURE
    elif said < _MIN_HINTS:
        path.kind, path.sure = "skater", _UNCHECKED_SURE


def _one_goalie_a_net(tracks: Ways) -> None:
    """Two in one goal at once: gear beats place, then the one seen longer."""
    kept: list[Way] = []
    goalies = [p for p in tracks.values() if p.kind == "goalie"]
    for path in sorted(goalies, key=lambda p: (not p.geared, -sum(map(len, p.xy)))):
        if any(path.end == k.end and path.first <= k.last and k.first <= path.last for k in kept):
            path.kind, path.sure = "unknown", 0
        else:
            kept.append(path)


def _colors(looks: list[Look]) -> dict[int, dict[int, Counter[int]]]:
    """Each path's shirt colors, stretch of time by stretch."""
    out: dict[int, dict[int, Counter[int]]] = defaultdict(lambda: defaultdict(Counter))
    for seconds, spots in looks:
        for spot in spots or ():
            color = number_and_color(spot)[1]
            if color is not None:
                out[spot[0]][int(seconds * RATE) // _STRETCH][color] += 1
    return out


def _changes(stretches: dict[int, Counter[int]]) -> bool:
    """Whether the shirt is one color in one stretch and another later."""
    worn = {c.most_common(1)[0][0] for c in stretches.values() if c.total() >= MIN_COLORED}
    return len(worn) > 1


def _teams(tracks: Ways, worn: dict[int, tuple[int, float]]) -> tuple[set[int], list[int]]:
    """The two colors most worn by moving skaters, and the sides where they tell."""
    time: Counter[int] = Counter()
    for ident, (color, _) in worn.items():
        path = tracks[ident]
        if path.kind == "skater" and path.reach >= MOVING_FT:
            time[color] += path.last - path.first + 1
    top = time.most_common(3)
    main = {color for color, _ in top[:2]}
    if len(top) < 2 or top[1][1] < _SECOND_TEAM * top[0][1]:
        return main, []
    if len(top) > 2 and top[2][1] >= _THIRD_COLOR * top[1][1]:
        return main, []
    colors = sorted(main)
    return main, [] if frozenset(colors) in ALIKE else colors


def ways(places: list[list[PathMinute]], hints: Hints, length: float, width: float) -> Ways:
    """Every path with its kind, by looks and place alone.

    Without hints nobody is an official, and a skater is told only with low sureness.
    """
    found = tracks(places)
    for ident, path in found.items():
        _tell(path, hints.get(ident, []), length, width)
    _one_goalie_a_net(found)
    return found


def paths(
    looks: list[Look], found: Ways, codes: tuple[int, ...] | None = None
) -> tuple[list[PathRow], dict[str, int | None]]:
    """One row a path, and the shirt color of each side.

    codes are the sides' colors where they are known, or none where there are no sides.
    Not given, they are the two most worn, if these tell.
    """
    worn: dict[int, tuple[int, float]] = {}
    changed: set[int] = set()
    for ident, stretches in _colors(looks).items():
        if ident not in found:
            continue
        if _changes(stretches):
            changed.add(ident)
            continue
        count = sum(stretches.values(), Counter())
        color, n = count.most_common(1)[0]
        if count.total() >= MIN_COLORED and n >= COLOR_SHARE * count.total():
            worn[ident] = color, n / count.total()
    main, teams = _teams(found, worn) if codes is None else (set(codes), [*codes])

    rows: list[PathRow] = []
    for ident, path in sorted(found.items()):
        color, share = worn.get(ident, (0, 0.0))
        kind, sure = path.kind, path.sure
        if ident in changed:
            kind, sure = "unknown", 0
        elif kind == "skater":
            # Another color is a coach's or anybody's. No teams: only one who gets about.
            if len(main) == 2 and color not in main:
                kind, sure = "unknown", 0
            elif not teams:
                moving = path.reach >= MOVING_FT
                kind, sure = ("skater", _UNCHECKED_SURE) if moving else ("unknown", 0)
            elif color not in teams:
                kind, sure = "unknown", 0
        elif path.still and len(main) == 2 and color and color not in main:
            kind, sure = "other", _OTHER_SURE
        side: Side = None
        if kind in ("skater", "goalie") and color in teams:
            side = "a" if color == teams[0] else "b"
        rows.append((ident, kind, sure, side, _sure(share) if side else 0, path.first, path.last))
    sides: dict[str, int | None] = dict(zip("ab", teams or (None, None)))
    return rows, sides
