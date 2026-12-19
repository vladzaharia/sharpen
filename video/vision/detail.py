"""Pin an exact measured picture inside a scrimmage review's eight stills."""

from __future__ import annotations

from bisect import bisect_left
from dataclasses import dataclass

from .windows import Proposal


@dataclass(frozen=True, slots=True)
class Detail:
    pts: int
    omit: int | None = None


def review_detail(p: Proposal, at_us: int) -> Detail | None:
    """Locate the native exposure without inventing an observation on it."""
    src = p.source
    if src.window:
        clock = src.window.pts
        i = bisect_left(clock, at_us, key=src.measured_us)
        if i == len(clock) or src.measured_us(clock[i]) != at_us:
            return None
        pts = clock[i]
    else:
        # Without a native clock only an already measured still is eligible.
        seen = [s.pts for s in p.frames if src.measured_us(s.pts) == at_us]
        if len(seen) != 1:
            return None
        pts = seen[0]
    if not p.frames[0].pts < pts < p.frames[-1].pts:
        return None
    if len(p.frames) < 8 or any(s.pts == pts for s in p.frames):
        return Detail(pts)

    # Do not discard the representative before/action/after views, or any
    # digit (including a contradictory one). No boxes are moved onto a
    # frame the player detector did not see.
    primary = p.keys[0]
    protected = {p.anchor.pts}
    visible = [s.pts for s in p.frames if primary in s.players]
    if visible:
        protected.update((visible[0], visible[-1]))
    optional = [
        s.pts
        for s in p.frames[1:-1]
        if s.pts not in protected and not any(a.number is not None for a in s.players.values())
    ]
    if not optional:
        return None
    return Detail(pts, min(optional, key=lambda old: abs(old - pts)))
