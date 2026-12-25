"""Who a path is and which side it is on, voted over the whole path.

A kind or a side that is not sure is not told. Nothing here looks at a face, a
body or a way of skating: the shirt, where somebody is and how far he gets.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field

import numpy as np
from numpy.typing import NDArray

from ..roles import GEAR, PLAIN, STRIPED
from ..sweater import Color
from .form import MINUTE, Kind, Look, PathMinute, PathRow, Side

Hints = dict[int, list[int]]  # Path to the counts of the four hints.

_GOAL_LINE = 11.0  # Feet from the end boards.
_CREASE_FT = 10.0  # A goalie's ground: this near the middle of one goal.
_HINTED_FT = 16.0  # The same, where his gear was seen too.
_GOALIE_SHARE = 0.85
_GOALIE_MOMENTS = 200  # Seen moments by place alone: a skater screens for less.
_HINTED_MOMENTS = 50
_MIN_HINTS = 10  # Looks that must have been judged before they count.
_STRIPED_SHARE = 0.25  # One look shows an official's stripes about two times in five.
_PLAIN_SHARE = 0.6
_GEAR_SHARE = 0.4
_STILL_MOMENTS = 450  # Standing on one spot near the boards this long: not playing.
_STILL_FT = 5.0
_BOARDS_FT = 8.0
_MOVING_FT = 25.0  # How far a skater gets who is told without hints.
_MIN_COLORED = 5  # Looks with a readable color before a path has one.
_COLOR_SHARE = 0.75
_SECOND_TEAM = 0.25  # The other side wears its color at least this much as often.
# Colors the follower mistakes for one another: two such teams cannot be told apart.
_ALIKE = {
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
class _Path:
    first: int
    last: int = 0
    xy: list[NDArray[np.float64]] = field(default_factory=list)  # Seen places, feet.
    kind: Kind = "unknown"
    sure: int = 0
    end: int = -1  # The goal he guards.
    reach: float = 0.0  # Feet across the ground he covered.


def _tracks(places: list[list[PathMinute]]) -> dict[int, _Path]:
    out: dict[int, _Path] = {}
    for minute, rows in enumerate(places):
        for row in rows:
            first = minute * MINUTE + row["from"]
            path = out.setdefault(row["id"], _Path(first))
            path.last = first + len(row["how"]) - 1
            seen = np.frombuffer(row["how"].encode(), np.uint8) == ord("s")
            xy = np.cumsum(np.array([row["x"], row["y"]], float), axis=1).T / 10
            path.xy.append(xy[seen])
    return out


def _sure(share: float) -> int:
    return min(99, round(share * 100))


def _tell(path: _Path, hints: list[int], length: float, width: float) -> None:
    xy = np.concatenate(path.xy)
    if not len(xy):
        return
    judged = sum(hints)
    share = [n / judged if judged >= _MIN_HINTS else 0.0 for n in hints or [0] * 4]
    low, high = np.percentile(xy, [5, 95], axis=0)
    path.reach = float(np.hypot(*(high - low)))
    if share[STRIPED] >= _STRIPED_SHARE and share[STRIPED] > share[PLAIN] / 2:
        path.kind, path.sure = "official", _sure(share[STRIPED])
        return

    goals = np.array([[_GOAL_LINE, width / 2], [length - _GOAL_LINE, width / 2]])
    away = np.hypot(*(xy[:, None] - goals[None]).transpose(2, 0, 1))
    end = int(np.argmin(np.median(away, axis=0)))
    geared = share[GEAR] >= _GEAR_SHARE
    near = float(np.mean(away[:, end] <= (_HINTED_FT if geared else _CREASE_FT)))
    if near >= _GOALIE_SHARE and len(xy) >= (_HINTED_MOMENTS if geared else _GOALIE_MOMENTS):
        path.kind, path.sure, path.end = "goalie", _sure(near if geared else near * 0.95), end
        return
    if geared:
        return

    x, y = np.median(xy, axis=0)
    boards = min(x, length - x, y, width - y)
    if len(xy) >= _STILL_MOMENTS and path.reach <= _STILL_FT and boards <= _BOARDS_FT:
        path.kind, path.sure = "other", 80
    elif share[PLAIN] >= _PLAIN_SHARE:
        path.kind, path.sure = "skater", _sure(share[PLAIN])
    elif not judged and path.reach >= _MOVING_FT:
        path.kind, path.sure = "skater", 60  # Held only if he wears a team's color.


def _one_goalie_a_net(tracks: dict[int, _Path]) -> None:
    """Two in one goal at once: the one seen longer stays, the other is not told."""
    kept: list[_Path] = []
    goalies = [p for p in tracks.values() if p.kind == "goalie"]
    for path in sorted(goalies, key=lambda p: -sum(map(len, p.xy))):
        if any(path.end == k.end and path.first <= k.last and k.first <= path.last for k in kept):
            path.kind, path.sure = "unknown", 0
        else:
            kept.append(path)


def _colors(looks: list[Look]) -> dict[int, Counter[int]]:
    out: dict[int, Counter[int]] = defaultdict(Counter)
    for _, spots in looks:
        for spot in spots or ():
            if len(spot) > 9 and spot[9]:
                out[spot[0]][spot[9]] += 1
    return out


def _teams(tracks: dict[int, _Path], worn: dict[int, tuple[int, float]]) -> list[int]:
    """The two colors most worn by skaters, or none where they cannot be told apart."""
    time: Counter[int] = Counter()
    for ident, (color, _) in worn.items():
        if tracks[ident].kind == "skater":
            time[color] += tracks[ident].last - tracks[ident].first + 1
    two = time.most_common(2)
    if len(two) < 2 or two[1][1] < _SECOND_TEAM * two[0][1]:
        return []
    colors = sorted((two[0][0], two[1][0]))
    return [] if frozenset(colors) in _ALIKE else colors


def paths(
    looks: list[Look],
    places: list[list[PathMinute]],
    hints: Hints,
    length: float,
    width: float,
) -> tuple[list[PathRow], dict[str, int | None]]:
    """One row a path, and the shirt color of each side.

    Without hints nobody is an official, and a skater is one only in a team's color.
    """
    tracks = _tracks(places)
    for ident, path in tracks.items():
        _tell(path, hints.get(ident, []), length, width)
    _one_goalie_a_net(tracks)

    worn: dict[int, tuple[int, float]] = {}
    for ident, count in _colors(looks).items():
        color, n = count.most_common(1)[0]
        if ident in tracks and count.total() >= _MIN_COLORED and n >= _COLOR_SHARE * count.total():
            worn[ident] = color, n / count.total()
    teams = _teams(tracks, worn)

    rows: list[PathRow] = []
    for ident, path in sorted(tracks.items()):
        color, share = worn.get(ident, (0, 0.0))
        side: Side = None
        if path.kind in ("skater", "goalie") and color in teams:
            side = "a" if color == teams[0] else "b"
        kind, sure = path.kind, path.sure
        # A skater in no team's color may be a coach, or without hints an official.
        judged = sum(hints.get(ident, []))
        if kind == "skater" and side is None and (not judged or path.reach < _MOVING_FT):
            kind, sure = "unknown", 0
        rows.append((ident, kind, sure, side, _sure(share) if side else 0, path.first, path.last))
    sides: dict[str, int | None] = dict(zip("ab", teams or (None, None)))
    return rows, sides
