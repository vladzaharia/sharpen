"""Look for a measured motion path with useful context on both sides.

Never move or invent an exposure. A cue can choose a film window, but
cannot establish that an object is the puck, a pass or a possession.
"""

from __future__ import annotations

from bisect import bisect_left
from dataclasses import dataclass

from .media import US, Record
from .windows import Proposal


@dataclass(frozen=True, slots=True)
class Cue:
    priority: float
    # Three original camera times. Only the middle has a measured position.
    before: int
    at: int
    after: int
    x: float
    y: float

    def hint(self) -> Record:
        return {
            "times": [self.before / US, self.at / US, self.after / US],
            "x": round(self.x / 3840, 5),
            "y": round(self.y / 1920, 5),
        }


def movement(p: Proposal) -> Cue | None:
    source = p.source
    runs = source.transits
    if (
        not runs
        or not source.replay_tracking
        or not source.window
        or not source.measured_plane
        or source.angle != "rink"
        or not source.panorama
        or not source.panorama.measured
    ):
        return None
    # Only existing review pictures, with a real exposure strictly before
    # and after the *whole* isolated run, on this camera and no other.
    times = [source.measured_us(s.pts) for s in p.frames]
    start = bisect_left(runs, times[0] + 1, key=lambda t: t.points[0][0])
    best = None
    for i in range(start, len(runs)):
        run = runs[i]
        first, last = run.points[0][0], run.points[-1][0]
        if last >= times[-1]:
            break
        a = max(t for t in times if t < first)
        b = min(t for t in times if t > last)
        wait = max(first - a, b - last)
        if wait > 1_400_000:
            continue
        center = (first + last) / 2
        picture = min(
            (point for point in run.points if point[0] in times),
            key=lambda pt: abs(pt[0] - center),
            default=None,
        )
        if picture is None:
            continue
        at, x, y = picture
        # Prefer a tight look at both ends over a longer open-ice transit.
        rank = run.score - 26 * wait / US - 8 * abs(at - center) / US
        if best is None or rank > best.priority:
            best = Cue(rank, a, at, b, x, y)
    return best
