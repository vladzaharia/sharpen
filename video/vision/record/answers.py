"""What the tracking alone can say of single moments, for the advice.

Each answer is yes, no or not told, about one player on one path. Only in play by the
record's clock, and only where the puck and the places are sure enough: in doubt, not told.
A wrong yes or no is worse than none, so each rule leaves out what a coach would argue about.
No person has checked these answers on film. They name a path and a shift, never a sweater: who
that is is read through the film's numbers when it is shown, so that somebody forgotten, left out
or corrected is right everywhere. A first pass out hangs on who has the puck, a
guess: it is weak, kept for a second opinion and is never an answer by itself.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Iterable, Iterator
from itertools import accumulate
from math import hypot
from typing import Any

from .form import MAX_ANSWERS, MINUTE, Answer, Head, PathRow, Shift
from .judge import counts_as

SURE = 60  # The puck's own sureness, of 100, below which nothing hangs on it.
_SIDE = 80  # How sure a path's side is before it counts.
_OFF = 30  # Tenths of a foot a place may be off and still be judged.
_LINE = 5.0  # Nobody nearer a blue line than this is judged, in feet.
_IN = 3.0  # How far past a line the puck is before it went over: as far as it may be off.
_FAR = 30.0  # Farther back than this is not part of an entry.
_HAS = 30  # The record's chance, of 100, from which the nearest skater may have the puck.
_CLEAR = 50  # And from which he has it, with no opponent this near it, in feet.
_NEAR = 4.0
_CREASE = 12.0  # Whoever is this near a net may be its goalie.
_WAIT = 20  # Moments before and after a line within which the side with the puck has it.
_FRESH = 30  # Just on the ice, or about to go off it: so many moments are not judged.
# Players line up some seconds after the whistle, and the clock only sees the line-up. The
# moments before one that may be after the whistle: as the tally's margin_s.
_WHISTLE = 150


class _Game:
    """The record's parts by moment of the game, in feet."""

    def __init__(self, head: Head, parts: dict[str, Any]) -> None:
        rink = head["rink"]
        self.length, self.width = rink["length"], rink["width"]
        self.blue, self.goals = rink["blue"], rink["goals"]
        self.end = head["parts"]["places"]["files"] * MINUTE
        # Path to (x, y, seen, how far off in tenths), by moment.
        self.pos: dict[int, dict[int, tuple[float, float, bool, int]]] = defaultdict(dict)
        for n, rows in parts["places"].items():
            for r in rows:
                xy = zip(accumulate(r["x"]), accumulate(r["y"]), r["how"], r["off"], strict=True)
                for t, (x, y, how, off) in enumerate(xy, n * MINUTE + r["from"]):
                    if how in "sw":
                        self.pos[t][r["id"]] = (x / 10, y / 10, how == "s", off)
        rows_of: list[PathRow] = parts["paths"][0]
        self.paths = {r[0]: r for r in rows_of}
        self.puck: dict[int, tuple[float, float, int]] = {}
        who: dict[int, list[tuple[int, int]]] = defaultdict(list)
        for n, minute in parts["puck"].items():
            for run in minute["runs"]:
                xy = zip(accumulate(run["x"]), accumulate(run["y"]), run["sure"], strict=True)
                for t, (x, y, sure) in enumerate(xy, n * MINUTE + run["from"]):
                    self.puck[t] = (x / 10, y / 10, sure)
            for first, last, path, chance in minute["who"]:
                for t in range(first, last + 1):
                    who[n * MINUTE + t].append((chance, path))
        clock = parts["clock"][0]
        # The side that defends the left end, at each moment of play; absent: not in play.
        self.left = {
            t: p["left"]
            for p in clock["periods"]
            if p["left"]
            for t in range(p["from"], min(p["to"] + 1, self.end))
        }
        for stop in clock["stops"]:
            for t in range(stop["from"] - _WHISTLE, stop["to"] + 1):
                self.left.pop(t, None)
        # Who may have the puck, with the chance, and who clearly has it, by moment.
        self.has: dict[int, tuple[int, int]] = {}
        self.clear: dict[int, int] = {}
        self._has(who)

    def side(self, path: int) -> str | None:
        """The side of a skater. None: not sure of it, or no skater."""
        r = self.paths.get(path)
        return r[3] if r and r[4] >= _SIDE and counts_as(r[1], r[2]) == "skater" else None

    def up(self, side: str, t: int) -> int:
        """The way a side attacks: 1 to the right."""
        return 1 if self.left[t] == side else -1

    def net(self, side: str, t: int) -> list[float]:
        """The net a side defends."""
        return self.goals[0 if self.left[t] == side else 1]

    def line(self, side: str, t: int) -> float:
        """The blue line into the end a side attacks."""
        return self.blue[1 if self.left[t] == side else 0]

    def ice(self, t: int, side: str) -> dict[int, tuple[float, float, bool, int]]:
        return {p: v for p, v in self.pos.get(t, {}).items() if self.side(p) == side}

    def anybody(self, t: int) -> dict[int, tuple[float, float, bool, int]]:
        """Who may be a skater of either side: his side or what he is is not sure."""
        return {
            p: v
            for p, v in self.pos.get(t, {}).items()
            if self.side(p) is None
            and not (p in self.paths and self.paths[p][1] in ("goalie", "official", "other"))
        }

    def sure(self, *moments: int) -> int:
        """The least the puck is sure of over these moments; 0 where it has no place."""
        return min(self.puck[t][2] if t in self.puck else 0 for t in moments)

    def _has(self, who: dict[int, list[tuple[int, int]]]) -> None:
        """The record's likeliest at each moment, when he is also the nearest."""
        for t in sorted(self.puck):
            chances: Counter[int] = Counter()
            for u in range(t - 3, t + 4):
                for chance, path in who.get(u, []):
                    chances[path] += chance / 7  # type: ignore[assignment]
            if t not in self.left or not chances:
                continue
            path, chance = chances.most_common(1)[0]
            x, y, _ = self.puck[t]
            near = {p: hypot(v[0] - x, v[1] - y) for p, v in self.pos.get(t, {}).items()}
            side = self.side(path)
            if chance < _HAS or path not in near:
                continue
            if near[path] > 6 or near[path] > min(near.values()):
                continue
            self.has[t] = path, round(chance)
            others = (d for p, d in near.items() if p != path and self.side(p) != side)
            if side and chance >= _CLEAR and min(others, default=_NEAR) >= _NEAR:
                self.clear[t] = path

    def carries(self, side: str, t: int) -> tuple[int, int] | None:
        """The last moment to t and the first after it at which the side clearly has the
        puck, with nobody of the other side at it in between."""
        first = next((u for u in range(t, t - _WAIT - 1, -1) if u in self.clear), None)
        last = next((u for u in range(t + 1, t + _WAIT + 1) if u in self.clear), None)
        if first is None or last is None or self.touched(side, first, last):
            return None
        return first, last

    def brings(self, side: str, t: int) -> tuple[int, int] | None:
        """As `carries`, for a puck the side puts in and nobody has soon after: from the last
        moment to t at which it clearly has it, past the middle, to two seconds after t. In
        play and seen all the while, and nobody else within reach of it."""
        first = next((u for u in range(t, t - _WAIT - 1, -1) if u in self.clear), None)
        if first is None or self.touched(side, first, t + _WAIT):
            return None
        if self.up(side, t) * (self.puck[first][0] - self.length / 2) < 0:
            return None
        for u in range(first, t + _WAIT + 1):
            if u not in self.puck or u not in self.left:
                return None
            for p, v in self.pos.get(u, {}).items():
                if self.side(p) != side and _far(v, self.puck[u]) < _NEAR:
                    r = self.paths.get(p)
                    if not r or counts_as(r[1], r[2]) != "official":
                        return None
        return first, t + _WAIT

    def touched(self, side: str, first: int, last: int) -> bool:
        """Did anybody but a skater of this side have the puck, or perhaps have it?"""
        return any(
            u in self.has and self.side(self.has[u][0]) != side for u in range(first, last + 1)
        )

    def over(self, t: int, up: int, line: float) -> int:
        """How sure the puck goes over a line at t: from well before it to well past it, and
        not back in between. 0: it does not, or it only shakes there."""
        least = 100
        for inside, feet, moments in (
            (True, _IN, range(t, t + _WAIT + 1)),
            (False, _LINE, range(t - 1, t - _WAIT - 2, -1)),
        ):
            for u in moments:
                if u not in self.left or self.sure(u) < SURE:
                    return 0
                d = up * (self.puck[u][0] - line)
                if (d >= 0) != inside:
                    return 0
                least = min(least, self.puck[u][2])
                if abs(d) >= feet:
                    break
            else:
                return 0
        return least


class _Shifts:
    """Whose shift each stretch of a path is."""

    def __init__(self, shifts: Iterable[Shift]) -> None:
        self.of: dict[int, list[tuple[int, int, Shift]]] = defaultdict(list)
        for shift in shifts:
            for path, first, last in shift["parts"]:
                self.of[path].append((first, last, shift))

    def at(self, path: int, t: int) -> int | None:
        return next((s["id"] for first, last, s in self.of[path] if first <= t <= last), None)

    def on(self, path: int, first: int, last: int) -> bool:
        """On the ice all the while, seen as one, not just on it and not about to go off."""
        return any(
            a <= first and last <= b and s["on"] <= first - _FRESH and s["off"] >= last + _FRESH
            for a, b, s in self.of[path]
        )


# A moment, path, answer, how sure and its facts.
_Found = tuple[int, int, int | None, int, dict[str, int]]


def _entries(game: _Game, shifts: _Shifts) -> Iterator[_Found]:
    """On time: behind the blue line as the puck crosses it into the attacked end, brought in
    by his side: it has it before and after, or puts it in and nobody else is at it soon.

    Early is only who is still inside when his side has the puck there: whoever goes back
    out before that was let off, and a puck the other side gets was no entry."""
    for t in sorted(game.puck):
        if t not in game.left:
            continue
        for side in "ab":
            up, line = game.up(side, t), game.line(side, t)
            sure = game.over(t, up, line)
            kept = game.carries(side, t) if sure else None
            had = kept or (game.brings(side, t) if sure else None)
            if had is None:
                continue
            for path, now in game.ice(t, side).items():
                moments = [game.pos.get(u, {}).get(path) for u in (t - 5, t - 2, t, t + 2)]
                if path == game.clear[had[0]] or None in moments:
                    continue
                over = [up * (v[0] - line) for v in moments if v]
                clear = now[2] and all(v[3] <= _OFF for v in moments if v)
                clear = clear and shifts.on(path, t - 5, max(t + 2, had[1]))
                still = game.pos.get(had[1], {}).get(path)
                early = kept and still and still[3] <= _OFF and up * (still[0] - line) >= _LINE
                # The man with the puck may skate backwards over the line ahead of it.
                early = early and _far(now, game.puck[t]) >= 8
                if clear and early and min(over) >= _LINE:
                    yield t, path, 0, sure, {"feet": round(min(over))}
                elif clear and -_FAR <= max(over) <= -_LINE:
                    yield t, path, 1, sure, {"feet": round(-max(over))}
                elif max(over) >= -_FAR:
                    yield t, path, None, 0, {"feet": round(abs(over[2]))}


def _recoveries(game: _Game, shifts: _Shifts) -> Iterator[_Found]:
    """Skating back: did he get between the late attacker and the net?

    Told by the third second after the puck went by, all of it: inside for a moment and
    then beaten is no, and neither is told of one who turns it around soon after."""
    seen: set[tuple[int, int]] = set()
    for t in sorted(game.puck):
        if t not in game.left:
            continue
        for att, own in (("a", "b"), ("b", "a")):
            up = game.up(att, t)
            sure = max(game.over(t, up, at) for at in (game.length / 2, game.line(att, t)))
            if not sure or game.carries(att, t) is None or game.touched(att, t, t + 30):
                continue
            if any(u not in game.left for u in range(t, t + 31)):
                continue
            for path, me in game.ice(t, own).items():
                before = game.pos.get(t - 5, {}).get(path)
                after = game.pos.get(t + 10, {}).get(path)
                if (path, t // 40) in seen or (path, t // 40 - 1) in seen:
                    continue
                if before is None or after is None:
                    continue
                if up * (after[0] - before[0]) / 1.5 < 8 or up * (me[0] - game.puck[t][0]) > 8:
                    continue
                later = game.pos.get(t + 20, {})
                late = [
                    o
                    for o, v in game.ice(t, att).items()
                    if o in later
                    and -40 <= up * (v[0] - game.puck[t][0]) <= -5
                    and up * (later[o][0] - v[0]) / 2 >= 6
                ]
                if not late:
                    continue
                found = _back(game, shifts, t, path, late, sure)
                if found[2] is not None:
                    seen.add((path, t // 40))
                yield found


def _back(
    game: _Game, shifts: _Shifts, t: int, path: int, late: list[int], sure: int
) -> tuple[int, int, int | None, int, dict[str, int]]:
    side = game.side(path)
    assert side
    net = game.net(side, t)

    def ways(o: int, first: int, last: int) -> dict[int, tuple[float, float]]:
        """By moment: how much nearer the net he is than o, how far off o's way to it."""
        out = {}
        for u in range(t + first, t + last + 1):
            me, him = game.pos.get(u, {}).get(path), game.pos.get(u, {}).get(o)
            if not me or not him or max(me[3], him[3]) > _OFF:
                continue
            # Behind the goal line there is no way to the net to be on.
            if game.goals[0][0] < min(me[0], him[0]) and max(me[0], him[0]) < game.goals[1][0]:
                out[u] = _far(him, net) - _far(me, net), _off_way(him, net, me)
        return out

    def inside(way: tuple[float, float]) -> bool:
        return way[0] >= 4 and way[1] <= 6

    middle = t + 25
    nobody = middle, path, None, 0, {}
    if not all(shifts.on(p, t - 5, t + 30) for p in (path, *late)):
        return nobody
    end = {o: ways(o, 21, 30) for o in late}
    if any(len(way) < 8 for way in end.values()):
        return nobody
    soon = {o: ways(o, 31, 50).values() for o in late}
    for o in late:
        if all(map(inside, end[o].values())) and all(n > -4 for n, _ in soon[o]):
            whole = ways(o, 5, 30)
            out = max((u for u, way in whole.items() if not inside(way)), default=t)
            u = min(u for u in whole if u > out)
            return u, path, 1, sure, {"feet": round(whole[u][0]), "took": u - t}
    if any(n > -4 for way in end.values() for n, _ in way.values()):
        return nobody
    if any(inside(way) for ways_ in soon.values() for way in ways_):
        return nobody
    # Whoever is at the puck by then has the man with it.
    if any(
        u in game.puck and path in game.pos[u] and _far(game.pos[u][path], game.puck[u]) < 10
        for u in range(t + 21, t + 31)
    ):
        return nobody
    least = min(-n for way in end.values() for n, _ in way.values())
    return middle, path, 0, sure, {"feet": round(least), "took": middle - t}


def _far(a: tuple[float, ...], b: list[float] | tuple[float, ...]) -> float:
    return hypot(a[0] - b[0], a[1] - b[1])


def _off_way(a: tuple[float, ...], b: list[float], q: tuple[float, ...]) -> float:
    """How far q is from the straight way between a and b."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    k = min(1, max(0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy or 1e-9)))
    return hypot(a[0] + k * dx - q[0], a[1] + k * dy - q[1])


def _changes(game: _Game, shifts: Iterable[Shift], whose: _Shifts) -> Iterator[_Found]:
    """A change at the boards: was it covered, from the one off or on to two seconds after
    the new one is on?

    Yes: the puck well inside the other end, or two back between it and the net and not
    fewer than come at them. No: the other side has it, all five are seen and nobody is
    back. With the puck in the own end, or not seen, it is not told."""

    def door(path: int, t: int) -> bool:
        v = game.pos.get(t, {}).get(path)
        return v is not None and (v[1] <= 7 or v[1] >= game.width - 7)

    long = [s for s in shifts if s["kind"] != "official" and s["off"] - s["on"] >= 100]
    went = [s for s in long if door(s["parts"][-1][0], s["parts"][-1][2])]
    for s in long:
        t, side, path = s["on"], s["side"], s["parts"][0][0]
        if not side or t not in game.left or not door(path, s["parts"][0][1]):
            continue
        gone = [o for o in went if o["side"] == side and abs(o["off"] - t) <= 60]
        if not gone or game.side(path) != side:
            continue
        off = min(gone, key=lambda o: abs(o["off"] - t))["off"]
        took = {"took": t - off}
        all_ = range(min(t, off), t + 20)
        moments = [u for u in all_ if game.sure(u) >= SURE]
        seen = sum(u >= t for u in moments) >= 10 and 2 * len(moments) >= len(all_)
        if not seen or any(u not in game.left for u in all_):
            yield t, path, None, 0, took
            continue
        other = "b" if side == "a" else "a"
        up, net = game.up(side, t), game.net(side, t)
        far, near = game.line(side, t), game.line(other, t)
        backs, covered, bare = [], True, True
        for u in moments:
            x = game.puck[u][0]
            mates = {
                p: v for p, v in game.ice(u, side).items() if p != path and _far(v, net) > _CREASE
            }
            loose = {p: v for p, v in game.anybody(u).items() if _far(v, net) > _CREASE}
            # Whoever changes too is not yet back, or not any more.
            there = [v for p, v in mates.items() if whose.on(p, u, u) and v[3] <= _OFF]
            back = sum(up * (v[0] - x) <= -5 for v in there)
            coming = [*game.ice(u, other).values(), *loose.values()]
            rush = sum(up * (v[0] - x) <= 10 for v in coming)
            level = [
                p
                for p, v in (mates | loose).items()
                if up * (v[0] - x) < 5 and (whose.on(p, u, u) or not door(p, u))
            ]
            home = up * (x - near) < _LINE
            deep = up * (x - far) >= _LINE
            backs.append(back)
            enough = back >= max(2, rush) and len(coming) >= 4
            covered = covered and not home and (deep or enough)
            bare = bare and not home and not deep and not level and len(there) >= 4
        bare = bare and any(u in game.clear for u in all_)
        bare = bare and not game.touched(other, all_[0], all_[-1])
        says = 1 if covered else 0 if bare else None
        sure = 0 if says is None else game.sure(*moments)
        yield t, path, says, sure, took | {"back": min(backs)}


def spells_of(game: _Game) -> list[list[int]]:
    """Who clearly had the puck, one after the other: path, first, last, moments."""
    spells: list[list[int]] = []
    for t, path in game.clear.items():
        if spells and spells[-1][0] == path and t - spells[-1][2] <= 8:
            spells[-1][2:] = t, spells[-1][3] + 1
        else:
            spells.append([path, t, t, 1])
    return [s for s in spells if s[3] >= 4]


def _passes(game: _Game) -> Iterator[_Found]:
    """The first pass out of the own end: did the side keep the puck? Weak."""
    spells = spells_of(game)
    for i, (path, first, last, _) in enumerate(spells):
        side = game.side(path)
        assert side  # Nobody without one has the puck.
        other = "b" if side == "a" else "a"
        up, line = game.up(side, first), game.line(other, first)
        if up * (game.puck[first][0] - line) > 0:
            continue
        before = spells[i - 1] if i else None
        if before and game.side(before[0]) == side and first - before[2] < 40:
            continue
        says, sure = None, 0
        # A puck he carries out, or that is taken off him where he stands, was not passed.
        if i + 1 < len(spells) and up * (game.puck[last][0] - line) <= 0:
            to, got, *_ = spells[i + 1]
            gap = range(last, got + 1)
            if (
                to != path
                and got - last <= 40
                and sum(t not in game.puck for t in gap) < 15
                and _far(game.puck[last], game.puck[got]) >= 10
            ):
                kept = game.side(to) == side
                between = (game.has[t][0] for t in gap if t in game.has)
                alone = all(p == path or game.side(p) == game.side(to) for p in between)
                # A man short, away with it is what he is there for.
                short = len(game.ice(last, side)) < len(game.ice(last, other))
                if alone and (kept or not short):
                    says, sure = int(kept), min(game.has[last][1], game.has[got][1])
        yield last, path, says, sure, {"took": last - first}


def answers(head: Head, parts: dict[str, Any], shifts: list[Shift]) -> list[Answer]:
    """parts are the record's places, paths, clock and puck, checked and unpacked."""
    game, whose = _Game(head, parts), _Shifts(shifts)
    out: list[Answer] = []
    for kind, found in (
        ("onTime", _entries(game, whose)),
        ("recovery", _recoveries(game, whose)),
        ("change", _changes(game, shifts, whose)),
        ("pass", _passes(game)),
    ):
        for t, path, says, sure, facts in found:
            out.append(
                {
                    "kind": kind,
                    "at": t,
                    "path": path,
                    "shift": whose.at(path, t),
                    "says": says,
                    "sure": sure,
                    "weak": kind == "pass",
                    "facts": facts,
                }
            )
    return sorted(out, key=lambda a: (a["at"], a["path"], a["kind"]))[:MAX_ANSWERS]
