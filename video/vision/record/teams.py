"""Which paths wear one team's sweater and which the other's, by the cloth, whatever its name.

The cloth of all paths falls into a few piles. Each pile is one team's or nobody's, and
the game itself says which: five skaters a side, at any moment of play. Cloth that makes
no two such teams has no sides, and the reason is said instead of a guess.

Five a side alone takes the officials for a part of a team that wears two shades. So the
numbers read say first what a pile cannot be: without numbers it is no team's, and with
the numbers of one side it is that side's.

Some choice of piles fits five a side by luck. So one is chosen on each half of the film
and judged on the other half, where luck does not repeat. Goalies and who hardly moves
take no part in that: their cloth is held against the two teams afterwards.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Collection, Iterable, Iterator, Mapping, Sequence
from itertools import product
from typing import Any, Literal, NamedTuple

import numpy as np
from numpy.typing import NDArray

from ..sweater import Trunk, Worn
from .form import MINUTE, RATE, UNNAMED, Look, PathRow, Shift
from .paths import ALIKE, MIN_COLORED, MOVING_FT, Ways, paths

type Floats = NDArray[np.float64]
type Ints = NDArray[np.int64]
type Some = NDArray[np.bool_]  # Of the film's moments.
type Reads = Mapping[int, Collection[tuple[float, int, float]]]  # Film second, number, how sure.
type Team = tuple[int, ...]  # The side of each pile, or -1 for nobody's.
# Too little play or cloth, not shared out as teams are, one side too small, too many left
# out, other teams in one half of the film than in the other, or cloth of one side that runs
# into the other's.
type Why = Literal["short", "mixed", "uneven", "open", "unsure", "close"]

_MOST_FIVE = 0.40  # Chance is 1. Two teams come out near 0.2.
_EVEN = 0.70  # The smaller side against the larger, in skaters on the ice.
_EVEN_TIME = 0.75  # The same, in all their shifts together.
_FEWEST = 3.5  # Skaters a side.
_MOMENTS = 600  # Of play, in each part of the film that judges.
_BLOCK = 2 * MINUTE  # By turns in one half or the other. Longer than a shift.
_BLOCKS = 2  # At least so many with play in each half.
_SAME = 0.95  # Of the time to which both halves give a side.
_MOST_OPEN = 0.30  # Of the skaters' time.
_CLEAR = 0.5  # Cloth is clearly a side's at most this much as far from it as from the other.
_MOST_CLEAR = 0.90  # Of each side's time, at least, in cloth that is clearly its own.
_NAMED = 0.5  # A side has a color's name if more than this share of its looks say it,
_SHARED = 0.1  # and fewer than this share of the other side's.
_IN_VIEW = 8, 13  # Skaters seen at once in play. More is a warm-up, fewer a stop.
_SIDE = 5
_TOGETHER = 6  # Fewer than this in view say nothing of how they are shared out.
_PILES = 2, 5
_NEAR = 4.0  # How far cloth lies from its pile before it counts little, in shirts' scatter.
_LEAST = 1.0  # Lab units a shirt scatters by at least.
_GAP = 30  # Moments out of sight after which somebody is not counted as there.
_SURE = 0.9  # A number read.
_OWN = 3, 0.75  # So many sure readings of a path's own number, of all its sure ones.
_NUMBERED = 5 * MINUTE  # Numbers say whose a pile is only by so much time with one.
# Less than this of the time with a number due by the film's usual share is an official's.
# Chosen on the seven games it was judged on: there 0.15 to 0.35 tell the same teams, so only
# games it has not seen can decide.
_NO_TEAMS = 0.25
_ONE_SIDES = 0.80  # Of a pile's time with a number, in numbers that one side wears elsewhere:
_WEARS = MINUTE, 4  # for so long, and so many times as long as the other side.
_STARTS = 4
_ROUNDS = 40
_TO_XYZ = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])


class Split(NamedTuple):
    side: dict[int, int]  # Path to 0 or 1, as the codes stand. An open path is missing.
    codes: tuple[int, int]
    five: float
    on: tuple[float, float]  # Skaters of each side at a moment of play.


def _lab(cloth: Sequence[Trunk]) -> Floats:
    """Lightness and hue as the eye tells them apart, the ice as white."""
    xyz = np.maximum(np.array(cloth), 1e-5) @ _TO_XYZ.T / _TO_XYZ.sum(1)
    x, y, z = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116).T
    return np.stack([116 * y - 16, 500 * (x - y), 200 * (y - z)], 1)


def moving(found: Ways) -> list[int]:
    """The paths of those who may be a team's skaters."""
    return [
        ident
        for ident, path in sorted(found.items())
        if path.kind in ("skater", "unknown") and path.reach >= MOVING_FT
    ]


def _there(found: Ways, some: Iterable[int], end: int) -> Ints:
    """How many of these are in view at each moment."""
    steps = np.zeros(end + 1, np.int64)
    for ident in some:
        at = np.concatenate(found[ident].t)
        cut = np.flatnonzero(np.diff(at) > _GAP)
        steps[at[np.r_[0, cut + 1]]] += 1
        steps[at[np.r_[cut, len(at) - 1]] + 1] -= 1
    return np.cumsum(steps)[:-1]


def _time(found: Ways, some: Iterable[int]) -> Floats:
    return np.array([sum(map(len, found[ident].t)) for ident in some], float)


def _play(found: Ways) -> Some:
    """The moments that look like play, by how many skaters are in view."""
    skaters = moving(found)
    end = max((found[ident].last for ident in skaters), default=-1) + 1
    here = _there(found, skaters, end)
    return (here >= _IN_VIEW[0]) & (here <= _IN_VIEW[1])


def five(a: Ints, b: Ints) -> float:
    """How much one side's count varies from moment to moment, against the same skaters
    dealt out by chance: that is 1."""
    both = a + b
    a, both = a[both >= _TOGETHER], both[both >= _TOGETHER]
    share = a.sum() / max(1, both.sum())
    if not 0 < share < 1:
        return math.inf
    return float(((a - both * share) ** 2).sum() / (both * share * (1 - share)).sum())


def weigh(
    found: Ways, side: Mapping[int, int], among: Some | None = None
) -> tuple[float, tuple[float, float], Why | None]:
    """Five, the skaters a side, and why these sides are not two teams, if they are not.

    among are the moments of film that judge, all of them if not given.
    """
    play = _play(found)
    if among is None:
        among = np.ones(len(play), bool)
    play &= among
    if play.sum() < _MOMENTS:
        return math.inf, (0.0, 0.0), "short"
    skaters = moving(found)
    a, b = (
        _there(found, [i for i in skaters if side.get(i) == n], len(play))[play] for n in (0, 1)
    )
    how, on = five(a, b), (float(a.mean()), float(b.mean()))
    time = np.array([sum(among[t].sum() for t in found[ident].t) for ident in skaters], float)
    left = time[[i not in side for i in skaters]].sum() / time.sum()
    why: Why | None = None
    if how > _MOST_FIVE:
        why = "mixed"
    elif min(on) < max(_FEWEST, _EVEN * max(on)):
        why = "uneven"
    elif left > _MOST_OPEN:
        why = "open"
    return how, on, why


def _far(at: Floats, centers: Floats) -> Floats:
    return np.linalg.norm(at[:, None] - centers[None], axis=2)


def _cost(far: Floats) -> Floats:
    """Of cloth this far from a pile's middle. The farthest cost little more than the far."""
    return np.log1p((far / _NEAR) ** 2)


def _starts(at: Floats, time: Floats) -> Iterator[Floats]:
    """Middles to begin with, the same for the same cloth: from a few shades between the
    darkest and the lightest, each next one where it helps the most."""
    cost = _cost(_far(at, at))
    order = np.argsort(at[:, 0], kind="stable")
    passed = np.cumsum(time[order]) / time.sum()
    for n in range(_STARTS):
        chosen = [int(order[np.searchsorted(passed, (n + 0.5) / _STARTS)])]
        while len(chosen) < _PILES[1]:
            now = cost[:, chosen].min(1)
            chosen.append(int((time @ np.minimum(cost, now[:, None])).argmin()))
        yield at[chosen]


def _piles(at: Floats, time: Floats, starts: Sequence[Floats], size: int) -> Ints:
    """The pile of each path, out of so many."""
    best, found = math.inf, np.zeros(len(at), np.int64)
    for start in starts:
        middles = start[:size].copy()
        for _ in range(_ROUNDS):
            far = _far(at, middles)
            pile, near = far.argmin(1), far.min(1)
            weight = time / (1 + (near / _NEAR) ** 2)
            for n in range(size):
                if (pile == n).any():
                    middles[n] = np.average(at[pile == n], axis=0, weights=weight[pile == n])
        far = _far(at, middles)
        cost = float(time @ _cost(far.min(1)))
        if cost < best - 1e-9:
            best, found = cost, far.argmin(1)
    return found


def _teams(piles: int) -> Iterator[Team]:
    """Every way to give each pile to side 0, side 1 or nobody (-1), side 0 named first."""
    for team in product((-1, 0, 1), repeat=piles):
        named = [n for n in team if n >= 0]
        if 1 in named and named[0] == 0:
            yield team


def _own(some: Iterable[tuple[float, int, float]]) -> int:
    """The number that somebody wears by what was read of it, or -1."""
    sure = Counter(number for _, number, how in some if how >= _SURE)
    number, n = max(sure.items(), key=lambda one: one[1], default=(-1, 0))
    return number if n >= max(_OWN[0], _OWN[1] * sure.total()) else -1


def _together(numbers: Ints, seen: Sequence[Sequence[Ints]]) -> NDArray[np.bool_]:
    """Which of these numbers, one of each path, were on the ice at the same moment."""
    moments = [np.concatenate(some) for some in seen]
    _, at = np.unique(np.concatenate(moments), return_inverse=True)
    on = np.zeros((numbers.max() + 1, at.max() + 1), np.float32)
    on[np.repeat(numbers, [len(some) for some in moments]), at] = 1
    return on @ on.T > 0


def _ways(
    pile: Ints,
    size: int,
    own: Ints,
    time: Floats,
    read: Some,
    seen: Sequence[Sequence[Ints]],
) -> list[Team]:
    """Every way to give out these piles that the numbers read do not speak against.

    read are the paths whose numbers were looked for: reading may end before the film.
    seen are the moments of each path. A pile's side is fixed by its numbers only if three of
    them, each worn for a minute, were on the ice two and two at the same time: one person
    read as three numbers is never twice on the ice.
    """
    shown = np.zeros((size, own.max(initial=0) + 1))  # Time in each number.
    np.add.at(shown, (pile[own >= 0], own[own >= 0]), time[own >= 0])
    numbered = shown.sum(1)
    usual = numbered.sum() / max(1.0, time[read].sum())
    due = usual * np.bincount(pile[read], time[read], size)
    nobodys = (due >= _NUMBERED) & (numbered < _NO_TEAMS * due)
    tells = np.flatnonzero(~nobodys & (numbered >= _NUMBERED))
    together = {}
    for n in tells:
        some = np.flatnonzero((pile == n) & (own >= 0))
        together[n] = _together(own[some], [seen[i] for i in some])
        np.fill_diagonal(together[n], False)

    def may(team: Ints) -> bool:
        if (team[nobodys] >= 0).any():
            return False
        for n in tells:
            others = np.arange(size) != n
            a, b = (shown[others & (team == s)].sum(0) for s in (0, 1))
            for side, mine, theirs in ((0, a, b), (1, b, a)):
                worn = (mine >= _WEARS[0]) & (mine >= _WEARS[1] * theirs)
                if team[n] == side or shown[n][worn].sum() < _ONE_SIDES * numbered[n]:
                    continue
                some = np.flatnonzero(worn & (shown[n] >= MINUTE))
                if not some.size:
                    continue
                two = together[n][np.ix_(some, some)]
                if ((two @ two) & two).any():  # Three, any two of them at once.
                    return False
        return True

    return [team for team in _teams(size) if may(np.array(team))]


def _miss(a: Ints, b: Ints) -> float:
    """How far from five a side. One too many cannot be; one too few is out of sight."""
    return float(sum((np.abs(n - _SIDE) + 2 * np.maximum(n - _SIDE, 0)).mean() for n in (a, b)))


def _apart(one: int, two: int) -> bool:
    return one != two and frozenset((one, two)) not in ALIKE


def _codes(cloth: Sequence[Sequence[tuple[int, Trunk]]]) -> tuple[int, int]:
    """A code for each side. It is a color's only where the cloth has that name and the other
    side's has not: otherwise one team would pass for the other."""
    names = [Counter(code for code, _ in some) for some in cloth]
    said = [
        next(
            (
                code
                for code, n in mine.items()
                if code and n > _NAMED * mine.total() and other[code] < _SHARED * other.total()
            ),
            0,
        )
        for mine, other in (names, names[::-1])
    ]
    if not _apart(*said):
        said = [0, 0]
    light = [np.median(_lab([trunk for _, trunk in some])[:, 0]) for some in cloth]
    dark = int(light[1] < light[0])
    return said[0] or UNNAMED[dark], said[1] or UNNAMED[1 - dark]


def _clearly(at: Floats, middles: Sequence[Floats]) -> Ints:
    """The side to whose piles each cloth is clearly nearer, or -1."""
    a, b = (_far(at, some).min(1) for some in middles)
    return np.where(a <= _CLEAR * b, 0, np.where(b <= _CLEAR * a, 1, -1))


def _chosen(
    piles: Sequence[Ints], on: Sequence[Sequence[Ints]], ways: Sequence[Sequence[Team]], play: Some
) -> tuple[Ints, Ints]:
    """The piles that are nearest to five a side then: of each path, and the side of each."""
    best, chosen = math.inf, (np.zeros(0, np.int64), np.zeros(0, np.int64))
    for pile, counts, teams in zip(piles, on, ways, strict=True):
        here = [count[play] for count in counts]
        for team in teams:
            a, b = (sum(n for n, t in zip(here, team, strict=True) if t == s) for s in (0, 1))
            if (miss := _miss(np.asarray(a), np.asarray(b))) < best - 1e-9:
                best, chosen = miss, (pile, np.array(team))
    return chosen


def _same(one: Ints, two: Ints, time: Floats) -> bool:
    """Whether two choices are the same teams, whichever of them is called the first."""
    both = (one >= 0) & (two >= 0)
    same = time[both & (one == two)].sum() / max(1.0, time[both].sum())
    return bool(max(same, 1 - same) >= _SAME) and bool(both.any())


def split(found: Ways, worn: Worn, reads: Reads) -> Split | Why:
    """The two teams, or why there are none. reads are the numbers read of each path."""
    known = [ident for ident in moving(found) if len(worn.get(ident, ())) >= MIN_COLORED]
    play = _play(found)
    block = np.arange(len(play)) // _BLOCK
    halves = [block % 2 == n for n in (0, 1)]
    if len(known) < 2 * _SIDE or any(
        (play & half).sum() < _MOMENTS or len(np.unique(block[play & half])) < _BLOCKS
        for half in halves
    ):
        return "short"
    looks = [_lab([trunk for _, trunk in worn[ident]]) for ident in known]
    at = np.array([np.median(some, axis=0) for some in looks])
    # What one shirt scatters by along its own path is the measure of distance.
    off = np.concatenate([np.abs(some - middle) for some, middle in zip(looks, at, strict=True)])
    shirt = np.maximum(1.48 * np.median(off, axis=0), _LEAST)
    at = at / shirt
    time = _time(found, known)
    starts = list(_starts(at, time))

    piles = [_piles(at, time, starts, size) for size in range(_PILES[0], _PILES[1] + 1)]
    on = [
        [
            _there(found, np.array(known)[pile == n].tolist(), len(play))
            for n in range(_PILES[0] + k)
        ]
        for k, pile in enumerate(piles)
    ]
    own = np.array([_own(reads.get(ident, ())) for ident in known])
    last = max((second for some in reads.values() for second, _, _ in some), default=-1) * RATE
    read = np.array([found[ident].first <= last for ident in known])
    seen = [found[ident].t for ident in known]
    ways = [_ways(pile, _PILES[0] + k, own, time, read, seen) for k, pile in enumerate(piles)]
    if not any(ways):
        return "mixed"

    def sides(chosen: Ints) -> dict[int, int]:
        return {ident: int(s) for ident, s in zip(known, chosen, strict=True) if s >= 0}

    one, two = (
        team[pile] for pile, team in (_chosen(piles, on, ways, play & half) for half in halves)
    )
    for chosen, other in ((one, halves[1]), (two, halves[0])):
        if why := weigh(found, sides(chosen), other)[2]:
            return why
    if not _same(one, two, time):
        return "unsure"
    pile, team = _chosen(piles, on, ways, play)
    chosen, side = team[pile], sides(team[pile])
    how, on_ice, why = weigh(found, side)
    if why:
        return why
    middles = [
        np.array([np.median(at[pile == n], axis=0) for n in np.unique(pile[chosen == s])])
        for s in (0, 1)
    ]
    clear = _clearly(at, middles) == chosen
    if any(np.average(clear[chosen == s], weights=time[chosen == s]) < _MOST_CLEAR for s in (0, 1)):
        return "close"
    codes = _codes([[look for i, s in side.items() if s == n for look in worn[i]] for n in (0, 1)])

    # Whoever took no part in the choice has the side his cloth is clearly nearer to.
    for ident in sorted(found.keys() - set(known)):
        cloth = worn.get(ident, ())
        if found[ident].kind == "official" or len(cloth) < MIN_COLORED:
            continue
        middle = np.median(_lab([trunk for _, trunk in cloth]), axis=0) / shirt
        if (s := int(_clearly(middle[None], middles)[0])) >= 0:
            side[ident] = s
    if codes[0] > codes[1]:
        side = {ident: 1 - s for ident, s in side.items()}
        codes, on_ice = (codes[1], codes[0]), (on_ice[1], on_ice[0])
    return Split(side, codes, how, on_ice)


class Told(NamedTuple):
    looks: list[Look]
    worn: Worn
    rows: list[PathRow]
    sides: dict[str, int | None]
    by_cloth: bool  # The sides are the split's, and the looks and cloth named after it.
    why: tuple[Why, ...]  # Why there are no sides, by the cloth and by the names.


def _by_split(looks: list[Look], found: Ways, worn: Worn, cloth: Split) -> Told:
    """Everything a path shows is named after its side, or not at all. Where both sides have
    a color's name, a goalie keeps the names of his own cloth: they tell him better."""
    code = {ident: cloth.codes[side] for ident, side in cloth.side.items()}
    colors = max(cloth.codes) < min(UNNAMED)
    own = {ident for ident, way in found.items() if colors and way.kind == "goalie"}

    def named(spot: list[Any]) -> list[Any]:
        return spot if spot[0] in own else [*spot[:8], code.get(spot[0] or 0, 0), *spot[9:]]

    looks = [(at, spots and [named(spot) for spot in spots]) for at, spots in looks]
    dyed = {
        ident: [look for look in w if look[0]]
        if ident in own
        else [(code.get(ident, 0), trunk) for _, trunk in w]
        for ident, w in worn.items()
    }
    rows, sides = paths(looks, found, cloth.codes)
    return Told(looks, dyed, rows, sides, True, ())


def with_names(worn: Worn) -> Worn:
    """The looks that have a color's name, of the paths with any."""
    named = {ident: [look for look in some if look[0]] for ident, some in worn.items()}
    return {ident: some for ident, some in named.items() if some}


def by_names(looks: list[Look], found: Ways, worn: Worn, why: tuple[Why, ...]) -> Told:
    """The sides by the two color names most worn, unless the game speaks against them. Few
    with a name, a short film or fewer than five a side do not."""
    rows, sides = paths(looks, found)
    said = {ident: "ab".index(side) for ident, _, _, side, *_ in rows if side}
    if said and weigh(found, said)[2] == "mixed":
        why = (*why, "mixed")
        rows, sides = paths(looks, found, ())
    return Told(looks, with_names(worn), rows, sides, False, why if sides["a"] is None else ())


def told_paths(looks: list[Look], found: Ways, worn: Worn, reads: Reads) -> Told:
    """The paths with their sides, by the cloth, or by its names where that does not tell."""
    cloth = split(found, worn, reads)
    if isinstance(cloth, Split):
        return _by_split(looks, found, worn, cloth)
    return by_names(looks, found, worn, (cloth,))


def lopsided(shifts: Sequence[Shift]) -> bool:
    """Whether one side skated so much more than the other that the sides are wrong."""
    time: Counter[str | None] = Counter()
    for shift in shifts:
        time[shift["side"]] += shift["off"] - shift["on"] + 1
    return min(time["a"], time["b"]) < _EVEN_TIME * max(time["a"], time["b"])
