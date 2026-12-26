"""How often the search looks at the film: as often as this machine can still afford."""

from __future__ import annotations

import math
import statistics
import time
from collections import deque
from collections.abc import Callable, Iterator
from typing import Any

RATES = 5, 3.75  # Looks a second. Slower than the last, the replay has no format.
CLIP_SECONDS = 9.0  # One clip rendered: 7.4 on two processors, and room.
FEWEST_CLIPS = 12  # The search ends while this many can still be rendered.
# The rest of the search beside the looks, as a share of them, until a film minute is timed.
_BESIDE = 0.65
_MINUTES = 10  # The last film minutes tell the speed.


def last(export_by: float, clips: int) -> float:
    """The latest moment the search may run to, on the clock of `export_by`."""
    return export_by - min(clips, FEWEST_CLIPS) * CLIP_SECONDS


class Pace:
    """One job's search: its rate, which only goes down, and its end.

    `export_by` is when the clips must be rendered, `film` the seconds to search.
    """

    def __init__(
        self,
        export_by: float,
        clips: int,
        film: float,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.clock, self.film, self.rate = clock, film, RATES[0]
        self.export_by = export_by
        self.full = export_by - clips * CLIP_SECONDS  # Later than this costs clips.
        self.last = last(export_by, clips)
        self.seen = self.cut = False  # Some film was looked at; some was left out.
        self._mark = clock(), 0.0
        self._seconds: deque[float] = deque(maxlen=_MINUTES)  # Of one look, by film minute.

    @property
    def floor(self) -> bool:
        return self.rate == RATES[-1]

    def start(self, look: float | None) -> None:
        """Before the film. `look`: seconds a blank look took with every finder busy."""
        now = self.clock()
        if look is not None and now + 1.1 * (1 + _BESIDE) * look * self.film * RATES[0] > self.full:
            self.rate = RATES[-1]
        self._mark = now, 0.0

    def searched(self, done: float) -> None:
        """Film seconds looked at. After each minute the need is worked out again."""
        at, before = self._mark
        if done - before < 60:
            return
        now = self.clock()
        self._seconds.append((now - at) / ((done - before) * self.rate))
        self._mark = now, done
        need = (self.film - done) * self.rate * statistics.mean(self._seconds)
        if now + 1.05 * need > self.full:
            self.rate = RATES[-1]

    def clips(self, chosen: int) -> int:
        """How many of the chosen clips there is still time to render."""
        return max(1, min(chosen, int((self.export_by - self.clock()) // CLIP_SECONDS)))

    def rates(self, fps: float) -> tuple[float, ...]:
        """What a source must be decoded for: the rate in use and any it may drop to."""
        # Under 15 pictures a second, looks 3.75 a second can be too far apart to follow.
        if fps < 15:
            return RATES[:1]
        return RATES[-1:] if self.floor else RATES

    def looks(
        self, film: Iterator[tuple[int, Any]], tick: float, rates: tuple[float, ...]
    ) -> Iterator[tuple[int, Any]]:
        """Of a film decoded for all of `rates`, the looks at the rate in use.

        It ends before the film does when the search's time is up.
        """
        rate, start, prior = rates[0], None, [-1] * len(rates)
        for pts, image in film:
            if self.seen and self.clock() >= self.last:
                self.cut = True
                return
            if len(rates) > 1:
                start = pts if start is None else start
                bins = [math.floor((pts * tick - start * tick) * r + 1e-5) for r in rates]
                new = [b > p for b, p in zip(bins, prior, strict=True)]
                prior = bins
                # The rate changes only where both begin a look, so none is closer or
                # further from the one before than at either rate.
                if rate != self.rate and all(new):
                    rate = self.rate
                if not new[rates.index(rate)]:
                    continue
            self.seen = True
            yield pts, image
