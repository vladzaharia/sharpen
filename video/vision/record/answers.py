"""What the tracking alone can say of single moments, for the advice.

Each answer is yes, no or not told, about one player on one path. Only in play by the
record's clock, and only where the puck and the places are sure enough: in doubt, not told.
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

SURE = 60  # The puck's own sureness, of 100, below which nothing hangs on it.
_SIDE = 80  # How sure a path's side is before it counts.
_OFF = 30  # Tenths of a foot a place may be off and still be judged.
_LINE = 5.0  # Nobody nearer a blue line than this is judged, in feet.
_FAR = 30.0  # Farther back than this is not part of an entry.
_HAS = 30  # The record's chance, of 100, from which the nearest skater has the puck.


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
            for t in range(stop["from"] - 10, stop["to"] + 1):
                self.left.pop(t, None)
        self.has = self._has(who)

    def side(self, path: int) -> str | None:
        r = self.paths.get(path)
        return r[3] if r and r[4] >= _SIDE and r[1] in ("skater", "unknown") else None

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

    def sure(self, *moments: int) -> int:
        """The least the puck is sure of over these moments; 0 where it has no place."""
        return min(self.puck[t][2] if t in self.puck else 0 for t in moments)

    def _has(self, who: dict[int, list[tuple[int, int]]]) -> dict[int, tuple[int, int]]:
        """Moment to (path, chance): the record's likeliest, when he is also the nearest."""
        out = {}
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
            if chance < _HAS or not self.side(path) or path not in near:
                continue
            if near[path] <= 6 and near[path] <= min(near.values()):
                out[t] = (path, round(chance))
        return out

    def holder(self, t: int, back: int, ahead: int = 0) -> tuple[str | None, int | None]:
        """Who had the puck last, or had it next: the side and the path."""
        for u in [*range(t, t - back - 1, -1), *range(t + 1, t + ahead + 1)]:
            if u in self.has:
                path = self.has[u][0]
                return self.side(path), path
        return None, None


# A moment, path, answer, how sure and its facts.
_Found = tuple[int, int, int | None, int, dict[str, int]]


def _entries(game: _Game) -> Iterator[_Found]:
    """On time: behind the blue line as the puck crosses it into the attacked end."""
    for t in sorted(game.puck):
        around = (t - 4, t - 2, t - 1, t, t + 2, t + 4)
        if t not in game.left or any(u not in game.puck for u in around):
            continue
        sure = game.sure(t - 2, t - 1, t, t + 2)
        if sure < SURE:
            continue
        for side in "ab":
            up, line = game.up(side, t), game.line(side, t)
            d = [up * (game.puck[u][0] - line) for u in around]
            if not (d[2] < 0 <= d[3] and max(d[:3]) < 0 and min(d[3:]) >= 0):
                continue
            of, lead = game.holder(t, 20)
            if of is None:
                of, lead = game.holder(t, 0, 20)
            if of != side:
                continue
            for path in game.ice(t, side):
                moments = [game.pos.get(u, {}).get(path) for u in (t - 5, t - 2, t, t + 2)]
                if path == lead or None in moments:
                    continue
                over = [up * (v[0] - line) for v in moments if v]
                now = game.pos[t][path]
                clear = now[2] and now[3] <= _OFF
                if clear and min(over) >= _LINE:
                    yield t, path, 0, sure, {"feet": round(min(over))}
                elif clear and -_FAR <= max(over) <= -_LINE:
                    yield t, path, 1, sure, {"feet": round(-max(over))}
                elif max(over) >= -_FAR:
                    yield t, path, None, 0, {"feet": round(abs(over[2]))}


def _recoveries(game: _Game) -> Iterator[_Found]:
    """Skating back: did he get between the late attacker and the net?"""
    seen: set[tuple[int, int]] = set()
    for t in sorted(game.puck):
        if t not in game.left or t - 6 not in game.puck or t + 6 not in game.puck:
            continue
        sure = game.sure(t - 6, t, t + 6)
        if sure < SURE:
            continue
        for att, own in (("a", "b"), ("b", "a")):
            up = game.up(att, t)
            crossed = any(
                up * (game.puck[t - 6][0] - at) < 0 <= up * (game.puck[t + 6][0] - at)
                for at in (game.length / 2, game.line(att, t))
            )
            if not crossed or game.holder(t, 15, 15)[0] == own:
                continue
            net = game.net(own, t)
            for path in game.ice(t, own):
                now, later = game.pos[t], game.pos.get(t + 20, {})
                before = game.pos.get(t - 5, {}).get(path)
                if (path, t // 40) in seen or (path, t // 40 - 1) in seen:
                    continue
                if path not in later or before is None:
                    continue
                speed = up * (game.pos.get(t + 10, {}).get(path, later[path])[0] - before[0]) / 1.5
                if speed < 8 or up * (now[path][0] - game.puck[t][0]) > 8:
                    continue
                late = [
                    o
                    for o, v in game.ice(t, att).items()
                    if o in later
                    and -40 <= up * (v[0] - game.puck[t][0]) <= -5
                    and up * (later[o][0] - v[0]) / 2 >= 6
                ]
                if not late:
                    continue
                o = min(
                    late,
                    key=lambda o: hypot(later[o][0] - later[path][0], later[o][1] - later[path][1]),
                )
                after = []  # How much nearer the net, how far off the way, and the moment.
                for u in range(t + 5, t + 31):
                    me, him = game.pos.get(u, {}).get(path), game.pos.get(u, {}).get(o)
                    if me and him:
                        nearer = _far(him, net) - _far(me, net)
                        after.append((nearer, _off_way(him, net, me), u))
                if len(after) < 15:
                    continue
                seen.add((path, t // 40))
                between = [(n, u) for n, off, u in after if n >= 4 and off <= 6]
                beaten = sum(n <= -4 or off >= 14 for n, off, _ in after)
                if len(between) >= 5:
                    n, u = between[0]
                    yield u, path, 1, sure, {"feet": round(n), "took": u - t}
                elif beaten >= len(after) - 3:
                    n, _, u = after[len(after) // 2]
                    yield u, path, 0, sure, {"feet": round(-n), "took": u - t}
                else:
                    yield after[len(after) // 2][2], path, None, 0, {}


def _far(a: tuple[float, ...], b: list[float]) -> float:
    return hypot(a[0] - b[0], a[1] - b[1])


def _off_way(a: tuple[float, ...], b: list[float], q: tuple[float, ...]) -> float:
    """How far q is from the straight way between a and b."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    k = min(1, max(0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy or 1e-9)))
    return hypot(a[0] + k * dx - q[0], a[1] + k * dy - q[1])


def _changes(game: _Game, shifts: Iterable[Shift]) -> Iterator[_Found]:
    """A change at the boards: were enough of the side between the puck and its net?"""

    def door(shift: Shift, path: int, t: int) -> bool:
        v = game.pos.get(t, {}).get(path)
        return v is not None and (v[1] <= 7 or v[1] >= game.width - 7)

    long = [s for s in shifts if s["kind"] != "official" and s["off"] - s["on"] >= 100]
    went = [s for s in long if door(s, s["parts"][-1][0], s["parts"][-1][2])]
    for s in long:
        t, side, path = s["on"], s["side"], s["parts"][0][0]
        if not side or t not in game.left or not door(s, path, s["parts"][0][1]):
            continue
        gone = [o for o in went if o["side"] == side and abs(o["off"] - t) <= 60]
        if not gone or game.side(path) != side:
            continue
        took = {"took": t - min(gone, key=lambda o: abs(o["off"] - t))["off"]}
        # Where the play was: the puck, when it is seen. Otherwise the skater of the other side
        # who is nearest this side's net.
        u = seen_at(game, t)
        seen, u = u is not None, t if u is None else u
        up = game.up(side, u)
        theirs = [v[0] for v in game.ice(u, "b" if side == "a" else "a").values()]
        if not seen and not theirs:
            yield t, path, None, 0, took
            continue
        x = game.puck[u][0] if seen else min(theirs, key=lambda x: up * x)
        back = sum(p != path and up * (v[0] - x) <= -3 for p, v in game.ice(u, side).items())
        deep = up * (x - game.length / 2) > 0
        says = 1 if back >= 2 or deep else 0 if back == 0 else None
        sure = 0 if says is None else game.sure(u) if seen else SURE
        yield t, path, says, sure, took | {"back": back}


def seen_at(game: _Game, t: int) -> int | None:
    """When the puck of a change at t was seen: the first sure moment of play after it."""
    return next((u for u in range(t, t + 15) if u in game.left and game.sure(u) >= SURE), None)


def spells_of(game: _Game) -> list[list[int]]:
    """Who had the puck, one after the other: path, first and last moment, moments."""
    spells: list[list[int]] = []  # Path, first, last, moments.
    for t, (path, _) in game.has.items():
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
        up = game.up(side, first)
        if up * (game.puck[first][0] - game.line("b" if side == "a" else "a", first)) > 0:
            continue
        before = spells[i - 1] if i else None
        if before and game.side(before[0]) == side and first - before[2] < 40:
            continue
        next_ = next((s for s in spells[i + 1 :] if s[0] != path and s[1] - last <= 40), None)
        gap = range(last, last + 40)
        if next_ is None or sum(t not in game.left or t not in game.puck for t in gap) >= 15:
            yield last, path, None, 0, {"took": last - first}
            continue
        sure = min(game.has[last][1], game.has[next_[1]][1])
        yield last, path, int(game.side(next_[0]) == side), sure, {"took": last - first}


def answers(head: Head, parts: dict[str, Any], shifts: list[Shift]) -> list[Answer]:
    """parts are the record's places, paths, clock and puck, checked and unpacked."""
    game = _Game(head, parts)
    of: dict[int, list[tuple[int, int, int]]] = defaultdict(list)  # Path to first, last, shift.
    for shift in shifts:
        for path, first, last in shift["parts"]:
            of[path].append((first, last, shift["id"]))
    out: list[Answer] = []
    for kind, found in (
        ("onTime", _entries(game)),
        ("recovery", _recoveries(game)),
        ("change", _changes(game, shifts)),
        ("pass", _passes(game)),
    ):
        for t, path, says, sure, facts in found:
            out.append(
                {
                    "kind": kind,
                    "at": t,
                    "path": path,
                    "shift": next((i for first, last, i in of[path] if first <= t <= last), None),
                    "says": says,
                    "sure": sure,
                    "weak": kind == "pass",
                    "facts": facts,
                }
            )
    return sorted(out, key=lambda a: (a["at"], a["path"], a["kind"]))[:MAX_ANSWERS]
