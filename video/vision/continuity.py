"""Private, recording-local context shared by selection and corroboration."""

from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import defaultdict
from dataclasses import dataclass, field
from itertools import combinations, pairwise
from typing import TYPE_CHECKING

from .detection import Player
from .media import Record, Source
from .tracking import Sample

if TYPE_CHECKING:
    from .windows import Proposal

Print = tuple[str, int]
Exposure = tuple[int, float]


def _kit(source: Source, player: Player) -> int:
    if source.review_sweaters:
        return player.sweater
    return {"home": -1, "away": -2}.get(player.side or "", 0)


def independent(samples: list[Sample], key: int) -> list[Sample]:
    """One vote per crop, in observation order, with a single print polarity."""
    if len({p.ink for s in samples if (p := s.players[key]).ink is not None}) > 1:
        return []
    used: set[int] = set()
    unique = []
    for s in samples:
        stamp = s.players[key].stamp
        if stamp is not None:
            if stamp in used:
                continue
            used.add(stamp)
        unique.append(s)
    return unique


def sustained(source: Source, first: Sample, last: Sample) -> bool:
    """Use the exported review clock, not the rounded tracking cadence."""
    if first.signature == last.signature:
        return False
    if source.window is None:
        return last.ms - first.ms >= 400
    return source.measured_us(last.pts) - source.measured_us(first.pts) >= 400_000


def conflicts(source: Source, samples: list[Sample]) -> set[int]:
    """Check the entire measurement window BEFORE ranking or truncating tracks.

    One competing wearer is enough to make this window unsafe. If two
    coexisting tracks both repeatedly show the same print and kit, that
    combination is ambiguous for the recording, including other cameras.
    """
    if not (source.check_prints or source.review_sweaters or source.review_prints):
        return set()
    readings: dict[str, dict[int, list[Sample]]] = defaultdict(lambda: defaultdict(list))
    for s in samples:
        for k, p in s.players.items():
            if p.number is not None:
                readings[p.number][k].append(s)

    refused: set[int] = set()
    for number, wearers in readings.items():
        if len(wearers) == 1:
            continue
        seen = {k: {s.pts for s in samples if k in s.players} for k in wearers}
        confirmed: dict[int, int] = {}
        for k, votes in wearers.items():
            colors = {_kit(source, s.players[k]) for s in votes} - {0}
            if len(colors) != 1:
                continue
            shade = next(iter(colors))
            joint = [s for s in independent(votes, k) if _kit(source, s.players[k]) == shade]
            if joint and sustained(source, joint[0], joint[-1]):
                confirmed[k] = shade
        for a, b in combinations(wearers, 2):
            if not seen[a].intersection(seen[b]):
                continue
            left, right = confirmed.get(a), confirmed.get(b)
            if left is None or right is None or left == right:
                refused.update((a, b))
            if left and left == right:
                source.disputed.add((number, left))
    return refused


@dataclass(frozen=True, slots=True)
class Hint:
    number: str
    color: int
    times: tuple[float, ...]

    def as_record(self) -> Record:
        return {"number": self.number, "sweater": self.color, "at": list(self.times)}


@dataclass(slots=True)
class Context:
    # The observer already holds the rows for Auto. Retain only references
    # until the selected views have been matched, never copied video pixels.
    rows: dict[Exposure, list[list[int]]] = field(default_factory=dict)

    cuts: set[Exposure] = field(default_factory=set)

    def add(self, index: int, at: float, row: list[list[int]], cut: bool = False) -> None:
        # Even an empty or legacy sample breaks a purported continuous
        # track. Two observations claiming one camera time are ambiguous.
        key = (index, at)
        self.rows[key] = [] if key in self.rows else row
        if cut:
            self.cuts.add(key)

    def apply(self, sources: list[Source], proposals: list[Proposal]) -> None:
        blocked = {pair for s in sources for pair in s.disputed}
        for source in sources:
            source.disputed.update(blocked)
        clocks: dict[int, list[float]] = defaultdict(list)
        for index, at in self.rows:
            clocks[index].append(at)
        for ticks in clocks.values():
            ticks.sort()
        for p in proposals:
            if not p.source.replay_tracking or not p.source.check_prints:
                continue
            for k in p.keys:
                self._match(p, k)
            if p.source.review_sweaters and len(p.hints) > 1:
                self._once(p, clocks[p.source.index])
        self.rows.clear()
        self.cuts.clear()

    def _once(self, p: Proposal, clock: list[float]) -> None:
        """Suppress an echo of a direct print, without pooling the two tracks.

        The short reviewer can split a route the uninterrupted rink camera
        retained. A repeated direct reading on just one fragment wins over
        an advisory copy. Never suppress competing readings or bridge a gap.
        """
        groups: dict[Print, list[int]] = defaultdict(list)
        for k, h in p.hints.items():
            groups[h.number, h.color].append(k)
        for (number, color), keys in groups.items():
            if len(keys) < 2:
                continue
            direct = {
                k
                for k in keys
                if any(f.players[k].number is not None for f in p.frames if k in f.players)
            }
            if len(direct) != 1:
                continue
            root = next(iter(direct))
            if p.focus_print(root) != f"{number}@{color}":
                continue
            if self._continuous(p, clock, keys, int(number), color):
                for k in keys:
                    if k != root:
                        del p.hints[k]

    def _continuous(
        self, p: Proposal, clock: list[float], keys: list[int], number: int, color: int
    ) -> bool:
        src = p.source
        boxes = {}
        spans = []
        for k in keys:
            times = p.hints[k].times
            for frame in p.frames:
                if k not in frame.players:
                    continue
                at = src.observed_at(frame.pts)
                if at in boxes or at not in times:
                    return False
                boxes[at] = frame.players[k].pano_box
            spans.append((min(times), max(times)))
        spans.sort()
        if any(a[1] >= b[0] for a, b in pairwise(spans)):
            return False
        first, last = spans[0][0], spans[-1][1]
        previous = None
        path = None
        for t in clock[bisect_left(clock, first) : bisect_right(clock, last)]:
            matching = [
                m
                for m in self.rows[src.index, t]
                if len(m) == 10 and m[7] == number and m[9] in (0, color)
            ]
            if len(matching) != 1:
                return False
            m = matching[0]
            if (
                m[8] != 2
                or m[9] != color
                or (path is not None and m[0] != path)
                or (t in boxes and tuple(m[1:5]) != boxes[t])
                or (t > first and (m[5] != 1 or (src.index, t) in self.cuts))
                or (t < last and m[6] != 1)
                or (
                    previous is not None
                    and not 100_000 <= round((t - previous) * 1_000_000) <= 300_000
                )
            ):
                return False
            previous = t
            path = m[0]
        return previous == last

    def _match(self, p: Proposal, k: int) -> None:
        # Never match by nearest skater, jersey or clock. It must be the
        # very same source detection on this exact exposure. Reject an
        # identity change even if the short-range association was smooth.
        path: set[int] = set()
        picks: dict[Print, list[float]] = defaultdict(list)
        src = p.source
        for frame in p.frames:
            player = frame.players.get(k)
            if not player or not player.pano_box:
                continue
            at = src.observed_at(frame.pts)
            matches = [
                m
                for m in self.rows.get((src.index, at), ())
                if len(m) == 10 and tuple(m[1:5]) == player.pano_box
            ]
            if len(matches) != 1:
                continue
            m = matches[0]
            path.add(m[0])
            if m[8] != 2 or m[7] < 0 or not m[9]:
                continue
            number, color = str(m[7]), m[9]
            if (player.number is not None and player.number != number) or (
                src.review_sweaters and player.sweater and player.sweater != color
            ):
                p.refused.add(k)
            picks[number, color].append(at)
        if len(path) > 1 or len(picks) > 1:
            p.refused.add(k)
        if k in p.refused or len(picks) != 1:
            return
        (number, color), times = next(iter(picks.items()))
        # The replay vote may be on a later exposure than the direct read.
        # A disagreement anywhere along the measured path vetoes both.
        if any(
            (p1.number is not None and p1.number != number)
            or (src.review_sweaters and p1.sweater and p1.sweater != color)
            for frame in p.frames
            if (p1 := frame.players.get(k)) is not None
        ):
            p.refused.add(k)
            return
        lane = color if src.review_sweaters else p.lane(k)
        if (number, lane) in src.disputed or round(
            (times[-1] - times[0]) * 1_000_000
        ) < 400_000:
            return
        # Carried observations may suggest a check. They can never populate
        # numberEvidence, sweaterEvidence, control samples or a roster link.
        p.hints[k] = Hint(number, color, tuple(times))
