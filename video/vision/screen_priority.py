"""Match private routing hints to existing windows on the game clock."""

from __future__ import annotations

import math
from bisect import bisect_left
from dataclasses import dataclass

from .media import US
from .windows import Proposal


@dataclass(frozen=True, slots=True)
class ScreenHint:
    """Routing only, indexed by at_us // (8 * US) on the common game clock."""

    priority: int
    at_us: int
    source: int
    angle: str | None = None
    off_puck: bool = False
    paired: bool = False
    crease: bool = False


@dataclass(frozen=True, slots=True)
class View:
    # Higher values win. Never add these fields to a proposal or a review score.
    rank: tuple[int, int, bool, bool, bool]
    moments: tuple[int, ...]
    resets: tuple[int, ...]
    focus_us: int | None
    off_puck: bool
    crease: bool

    def prefers_to(self, replacement: View) -> bool:
        return (
            self.rank > replacement.rank
            or (self.off_puck and not replacement.off_puck)
            or (self.crease and not replacement.crease)
        )

    def repeats(self, other: View) -> bool:
        # Two adjacent bins can flag the same decision right at their boundary.
        return any(abs(a - b) < 2 * US for a in self.moments for b in other.moments)


def views(pool: list[Proposal], screen: dict[int, ScreenHint]) -> dict[str, View]:
    """A bin locates a sample, it does not describe the whole eight seconds."""
    angles = {p.source.index: p.source.angle for p in pool}
    hints = {
        h.at_us: h
        for index, h in screen.items()
        if isinstance(h, ScreenHint)
        and type(index) is int
        and type(h.priority) is int
        and 0 <= h.priority <= 4
        and type(h.at_us) is int
        and h.at_us >= 0
        and h.at_us // (8 * US) == index
        and type(h.source) is int
        and h.source >= 0
        and type(h.off_puck) is bool
        and type(h.paired) is bool
        and type(h.crease) is bool
        and (h.angle if h.angle is not None else angles.get(h.source)) in ("rink", "goalie")
        and (h.angle is None or angles.get(h.source, h.angle) == h.angle)
    }
    if not hints:
        return {}
    times = sorted(hints)
    result = {}
    for p in pool:
        src = p.source
        start = src.measured_us(p.frames[0].pts)
        end = src.end_us(p.end_pts) if src.window else src.measured_us(p.end_pts)
        ranks = []
        moments = []
        resets = []
        for at in times[bisect_left(times, start) : bisect_left(times, end)]:
            h = hints[at]
            # A different camera may show a better approach to the same moment.
            # Behind-net and rink views serve different roles.
            if (h.angle or angles.get(h.source)) != src.angle:
                continue
            context = 0
            nomination = h.priority >= 3
            if nomination:
                moments.append(at)
                context = int(at - start >= 3 * US and end - at >= US)
                context += int(at - start >= 4 * US and end - at >= 2 * US)
            elif h.priority == 0:
                resets.append(at)
            # The strong packet can use only its measured pictures. Do not
            # count a blind spot inside a long cut as an extra observation.
            near = nomination and any(abs(src.measured_us(f.pts) - at) <= US for f in p.frames)
            rank = (
                h.priority,
                context,
                nomination and h.paired,
                nomination and src.index == h.source,
                near,
            )
            ranks.append((rank, at))
        rank, at = max(ranks, default=((1, 0, False, False, False), -1))
        result[p.token] = View(
            rank,
            tuple(moments),
            tuple(resets) if rank[0] == 0 else (),
            at if rank[-1] else None,
            rank[0] >= 3 and hints[at].off_puck,
            rank[-1] and (src.angle == "goalie" or hints[at].crease),
        )
    return result


def audit_slots(
    pool: list[Proposal], routing: dict[str, View], funded: int
) -> tuple[int, dict[str, int]]:
    """Sample the possible exclusions once per quiet bin, even on several cameras."""
    resets = sorted({at for p in pool for at in routing[p.token].resets})
    available = min(funded, len(pool))
    count = min(math.ceil(0.15 * max(available, len(resets))), available - 1)
    # Spread the draw over quiet opportunities, not over all footage.
    # A veto can leave no quiet bins. Stratify the remaining cuts by time too.
    slots = {at: i * count // len(resets) for i, at in enumerate(resets)}
    bands = {}
    for i, p in enumerate(pool):
        quiet = routing[p.token].resets
        bands[p.token] = slots[quiet[0]] if quiet else i * count // len(pool)
    return count, bands
