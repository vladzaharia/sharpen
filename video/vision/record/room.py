"""How soon a skater is somewhere, which passes are open, whose ice it is.

Nobody's own legs are in it: everybody reacts, speeds up and skates alike.
Only what the record lets others be judged on counts. A player it only shows,
and one whose side or speed nobody knows, makes an answer unknown, never good.
Left out: the net, the boards and the corners.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import TYPE_CHECKING, NamedTuple

import numpy as np
from numpy.typing import NDArray

from .form import RATE, Kind, RinkForm, Side

if TYPE_CHECKING:
    from .judge import GameRecord

type Floats = NDArray[np.float64]
type XY = tuple[float, float]
type Who = Mapping[int, tuple[Kind, Side]]

# Feet a second. Top of "roughly 10 to 25" for rec skaters: an estimate,
# research/moves-and-skills.md.
LEGS = 24.0
# Feet a second each second. A standing start reaches about 14:
# mdpi.com/2075-4663/14/2/62, by way of research/world-model.md.
ACCEL = 14.0
# Seconds he goes on as he moves. Our judgment, no source.
REACT = 0.4
# Feet within which he is at a place, or closes a passing line. The page's
# `reach` in web/apps/hone/replay/world/move.ts: both change together.
STICK = 4.0
# Seconds in which somebody must be at the holder to press him. Our judgment.
PRESSURE_S = 1.5
SKATERS = 4  # Seen of each side, before a share of the ice is given.
_HALF = RATE // 2  # Moments over which his way is taken.
_PLAYING = ("skater", "goalie")


class Share(NamedTuple):
    """Parts of the whole sheet, None where too few were seen. The rest is not known."""

    a: float | None
    b: float | None
    seen_a: int
    seen_b: int


class Pressure(NamedTuple):
    value: int | None
    unseen: int  # Opponents on the ice and not on the picture.


class _Man(NamedTuple):
    at: XY
    way: XY  # nan: not known.
    kind: Kind
    side: Side
    seen: bool  # May be judged. Else only shown.
    off: float  # Feet he may be from `at`, where only shown.


def reach(at: Floats, speed: Floats, spot: Floats, gone: bool = False) -> Floats:
    """Seconds until within a stick of a spot. All three end in x and y and go together.

    `gone`: asked about after he has reacted, so what he passed before is left.
    """
    way = spot - at
    far2 = (way**2).sum(-1)
    pace2 = (speed**2).sum(-1)
    ahead = (way * speed).sum(-1)
    # While he reacts he may pass it anyway.
    disc = ahead**2 - pace2 * (far2 - STICK**2)
    passes = (ahead - np.sqrt(np.maximum(disc, 0))) / np.where(pace2 > 0, pace2, 1)
    passes = np.where((pace2 > 0) & (disc >= 0) & (passes >= 0) & (passes <= REACT), passes, np.inf)
    # Then he makes for it, from what of his speed points there.
    left = way - speed * REACT
    far = np.hypot(left[..., 0], left[..., 1])
    u = np.clip((left * speed).sum(-1) / np.where(far > 0, far, 1), -LEGS, LEGS)
    need = np.maximum(far - STICK, 0)
    to_top = (LEGS**2 - u**2) / (2 * ACCEL)
    short = (np.sqrt(u**2 + 2 * ACCEL * need) - u) / ACCEL
    long = (LEGS - u) / ACCEL + (need - to_top) / LEGS
    takes = REACT + np.where(need < to_top, short, long)
    if gone:
        return takes
    takes = np.minimum(takes, passes)
    return np.where(far2 <= STICK**2, 0.0, np.where(np.isnan(pace2), np.nan, takes))


def moving(record: GameRecord, at: int, ids: Iterable[int]) -> tuple[list[int], Floats, Floats]:
    """Which of them may be judged beside others at a moment, where, and how fast each way."""
    here, places, speeds = [], [], []
    for id in ids:
        now = record.judge(id, at / RATE, "other")
        if now is None:
            continue
        before = record.judge(id, (at - _HALF) / RATE, "other")
        after = record.judge(id, (at + _HALF) / RATE, "other")
        a, b = before or now, after or now
        took = ((before is not None) + (after is not None)) * _HALF / RATE
        here.append(id)
        places.append((now.x, now.y))
        speeds.append(((b.x - a.x) / took, (b.y - a.y) / took) if took else (np.nan, np.nan))
    return here, np.array(places, float).reshape(-1, 2), np.array(speeds, float).reshape(-1, 2)


def _ice(record: GameRecord, who: Who, at: int) -> dict[int, _Man]:
    """Everybody on the ice who plays or may. Officials and coaches are left out."""
    ids = record.present(at / RATE).ids
    seen, places, speeds = moving(record, at, ids)
    judged = {id: (p, v) for id, p, v in zip(seen, places, speeds, strict=True)}
    men = {}
    for id in ids:
        kind, side = who.get(id, ("unknown", None))
        if kind not in (*_PLAYING, "unknown"):
            continue
        if id in judged:
            (x, y), (u, v) = judged[id]
            men[id] = _Man((x, y), (u, v), kind, side, True, 0.0)
        elif shown := record.show(id, at / RATE):
            men[id] = _Man((shown.x, shown.y), (np.nan, np.nan), kind, side, False, shown.off)
    return men


def _from_line(p: XY, a: XY, b: XY) -> float:
    start, way = np.asarray(a, float), np.subtract(b, a)
    long = float(way @ way)
    part = np.clip((np.subtract(p, start) @ way) / long, 0, 1) if long else 0
    return float(np.hypot(*(start + part * way - p)))


def lanes(record: GameRecord, who: Who, holder: int, at: int) -> dict[int, bool | None] | None:
    """Each teammate, and whether the straight line to him is open. None: not known.

    Closed when an opponent stands within a stick of it, as the page's `around`
    says. None for the whole: the holder is not judged, or his side is unknown.
    """
    men = _ice(record, who, at)
    me = men.get(holder)
    if me is None or not me.seen or me.side is None or me.kind not in _PLAYING:
        return None
    theirs = [m for m in men.values() if m.kind in _PLAYING and m.side not in (None, me.side)]
    out: dict[int, bool | None] = {}
    for id, mate in men.items():
        if id == holder or mate.side != me.side or mate.kind not in _PLAYING:
            continue
        line = me.at, mate.at
        if any(m.seen and _from_line(m.at, *line) <= STICK for m in theirs):
            out[id] = False
            continue
        doubt = not mate.seen or not any(m.seen for m in theirs)
        doubt = doubt or any(
            (not m.seen or m.side is None or m.kind == "unknown")
            and _from_line(m.at, *line) <= STICK + m.off
            for other, m in men.items()
            if other not in (holder, id) and m.side != me.side
        )
        out[id] = None if doubt else True
    return out


def pressure(record: GameRecord, who: Who, holder: int, at: int) -> Pressure:
    """0: nobody of the others can be at him in time. 100: somebody is. None: not known."""
    men = _ice(record, who, at)
    me = men.get(holder)
    if me is None or me.side is None:
        return Pressure(None, 0)
    others = [m for id, m in men.items() if id != holder and m.side != me.side]
    unseen = sum(not m.seen and m.side is not None for m in others)
    # Only of a holder a picture showed.
    if record.judge(holder, at / RATE, "him") is None or np.isnan(me.way[0]):
        return Pressure(None, unseen)
    theirs = [m for m in others if m.seen and m.side is not None and m.kind in _PLAYING]
    if not theirs:
        return Pressure(None, unseen)
    # He goes on as he moves. They meet him at the first moment they can be where he is then.
    when = np.linspace(0, PRESSURE_S, round(PRESSURE_S * 1000) + 1)
    spots = np.asarray(me.at) + when[:, None] * np.asarray(me.way)
    left, doubt = 1.0, False
    for man in others:
        apart = float(np.hypot(*np.subtract(man.at, me.at)))
        # As far as anybody gets in the time from where the holder is or will be.
        closest = float(np.hypot(*(spots - man.at).T).min())
        near = closest <= STICK + LEGS * (PRESSURE_S - REACT) + man.off
        if not man.seen or man.side is None or man.kind not in _PLAYING:
            doubt = doubt or near
            continue
        if apart <= STICK:
            return Pressure(100, unseen)
        if np.isnan(man.way[0]):
            doubt = doubt or near
            continue
        p, v = np.asarray(man.at), np.asarray(man.way)
        drifted = p + when[:, None] * v - spots
        met = np.where(
            when < REACT,
            np.hypot(drifted[:, 0], drifted[:, 1]) <= STICK,
            reach(p, v, spots, gone=True) <= when,
        )
        if met.any():
            left *= float(when[met.argmax()]) / PRESSURE_S
    value = round(100 * (1 - left))
    return Pressure(None if doubt and value < 100 else value, unseen)


def ground(
    record: GameRecord, who: Who, rink: RinkForm, at: int, step: float = 2.0
) -> NDArray[np.int64]:
    """The path that is first on each square, rows from the near boards. 0: not known."""
    x = np.arange(step / 2, rink["length"], step)
    y = np.arange(step / 2, rink["width"], step)
    men = _ice(record, who, at)
    if not men:
        return np.zeros((len(y), len(x)), np.int64)
    places = np.array([m.at for m in men.values()])
    # Somebody whose way is not known, as of everybody only shown, is timed as
    # standing and owns nothing.
    speeds = np.nan_to_num(np.array([m.way for m in men.values()]))
    owners = [
        id if m.side and m.kind in _PLAYING and not np.isnan(m.way[0]) else 0
        for id, m in men.items()
    ]
    spots = np.stack(np.meshgrid(x, y), -1)[:, :, None]
    away = spots - places
    # Of two who are there at once, the nearer.
    takes = reach(places, speeds, spots) + 1e-9 * np.hypot(away[..., 0], away[..., 1])
    return np.array(owners, np.int64)[takes.argmin(-1)]


def share(record: GameRecord, who: Who, rink: RinkForm, at: int, step: float = 2.0) -> Share:
    """Each side's part of the ice, and how many of its skaters were seen."""
    men = _ice(record, who, at)
    seen = {
        side: sum(m.seen and m.kind == "skater" and m.side == side for m in men.values())
        for side in ("a", "b")
    }
    if min(seen.values()) < SKATERS:
        return Share(None, None, seen["a"], seen["b"])
    ice = ground(record, who, rink, at, step)
    part = {
        side: float(np.isin(ice, [id for id, m in men.items() if m.side == side]).mean())
        for side in ("a", "b")
    }
    return Share(part["a"], part["b"], seen["a"], seen["b"])
