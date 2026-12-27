"""The moments of a finished record that are asked about: its answers that say yes or no,
and the pictures each one is asked with. Changes are told by the record alone."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .answers import _Game, seen_at, spells_of
from .form import Head, PartName, record_file, unpack

MOST = 96  # Questions a game.
# The pictures of an on-time entry and of a recovery, in tenths of a second from the moment.
_ENTRY = (-9, -6, -3, 0, 3, 6)
_BACK = (-6, 0, 8, 16, 23, 30)  # From the crossing, not from the answer's moment.


@dataclass(frozen=True, slots=True)
class Moment:
    kind: str  # onTime, recovery, pass or change.
    at: int
    path: int
    shift: int | None
    says: int
    sure: int
    player: tuple[object, ...]  # Whose it is, as far as the numbers tell.
    times: tuple[int, ...]  # The pictures' moments.
    key: int  # The picture the question speaks of, from 1.
    left: bool  # Its side defends the left end.


class Record:
    """The parts of one record that moments and their pictures need."""

    def __init__(self, head: Head, folder: Path, numbers: list[list[Any]]) -> None:
        def read(name: PartName) -> dict[int, Any]:
            made = head["parts"][name]
            files = (folder / record_file(name, made["make"], n, made["files"])
                     for n in range(made["files"]))  # fmt: skip
            return {n: unpack(name, file.read_bytes(), head) for n, file in enumerate(files)}

        self.game = _Game(head, {name: read(name) for name in ("places", "paths", "clock", "puck")})
        self.answers = read("answers")[0]
        self.shifts = {s["id"]: s for s in read("shifts")[0]}
        told = {path: number for path, number, *_ in numbers if path and number is not None}
        self.players: dict[int, tuple[object, ...]] = {}
        for ident, shift in self.shifts.items():
            of = next((told[p] for p, *_ in shift["parts"] if p in told), None)
            self.players[ident] = (shift["side"], of) if of is not None else ("shift", ident)

    def moments(self) -> list[Moment]:
        """Every answer of the record that is told and can be shown."""
        spells = spells_of(self.game)
        nexts = {
            last: next((s[1] for s in spells[i + 1 :] if s[0] != path), None)
            for i, (path, _, last, _) in enumerate(spells)
        }
        out = []
        for a in self.answers:
            kind, at, path, says = a["kind"], a["at"], a["path"], a["says"]
            side = self.game.side(path)
            if says is None or side is None:
                continue
            took = a["facts"].get("took", 0)
            times: tuple[int, ...]
            if kind == "onTime":
                times, key, start = tuple(at + d for d in _ENTRY), 4, at
            elif kind == "recovery":
                start = at - took
                times, key = tuple(start + d for d in _BACK), 4
            elif kind == "pass":
                u, start = nexts.get(at), at - took
                if u is None:
                    continue
                middle = (at + u) // 2
                times = tuple(sorted({start - 3, start + 1, at + 1, middle + 2, u + 1, u + 5}))
                key = 3
            else:
                if seen_at(self.game, at) is None:
                    continue
                times, key, start = (at - 10, at, at + 20), 2, at
            if start not in self.game.left or times[0] < 0 or times[-1] >= self.game.end:
                continue
            # Nobody is asked about a skater whose place in a picture is not known.
            if kind != "change" and (
                len(times) < 5 or any(path not in self.game.pos.get(t, {}) for t in times)
            ):
                continue
            shift = a["shift"]
            player = self.players.get(shift, ("path", path)) if shift else ("path", path)
            left = self.game.left[start] == side
            out.append(Moment(kind, at, path, shift, says, a["sure"], player, times, key, left))
        return out


def choose(moments: list[Moment], most: int = MOST) -> list[Moment]:
    """Spread over the players first, those with a name before shifts without one, then the
    surest: nobody waits for a second question while somebody has none. In the order they are
    to be asked, so that time which ends leaves out second questions, not late players."""
    of: dict[tuple[object, ...], list[Moment]] = defaultdict(list)
    for m in sorted(moments, key=lambda m: (-m.sure, m.at, m.path, m.kind)):
        if m.kind != "change":
            of[m.player].append(m)
    turns = [
        (turn, player[0] in ("shift", "path"), -m.sure, m.at, m.path, m.kind, m)
        for player, mine in of.items()
        for turn, m in enumerate(mine)
    ]
    return [row[-1] for row in sorted(turns)[:most]]
