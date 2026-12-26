"""How often the search looks at the film: as often as this machine can still afford."""

from __future__ import annotations

import math
import statistics
import time
from collections import deque
from collections.abc import Callable, Iterator
from typing import Any

RATES = 5, 3.75  # Looks a second. Slower than the last, the replay has no format.
STEPS_US = tuple(round(1_000_000 / rate) for rate in RATES)  # From one look to the next.
# Decoded for the slower rate: its own pictures and one between each two, so that
# one is there to look at when a picture is missing.
_FILL = 2 * RATES[-1]
CLIP_SECONDS = 9.0  # One clip rendered: 7.4 on two processors, and room.
FEWEST_CLIPS = 12  # The search ends while this many can still be rendered.
# The rest of the search beside the looks, as a share of them, until a film minute is timed.
_BESIDE = 0.65
_MINUTES = 10  # The last film minutes tell the speed.
# Seconds of ranking that a second of ranked film may take: a wave is 96 s of film,
# and 60 s is the longest one model call is waited for. Not measured.
_RANKED = 60 / 96
# The least and most from one look to the next that the replay can follow.
_NEAR, _FAR = 0.099999, 0.300001


def last(export_by: float, clips: int) -> float:
    """The latest moment the search may run to, on the clock of `export_by`."""
    return export_by - min(clips, FEWEST_CLIPS) * CLIP_SECONDS


class Pace:
    """One job's search: its rate, which only goes down, and its end.

    `export_by` is when the clips must be rendered, `film` the seconds to search,
    `ranked` the seconds of the game that are ranked between the two.
    """

    def __init__(
        self,
        export_by: float,
        clips: int,
        film: float,
        clock: Callable[[], float] = time.monotonic,
        *,
        ranked: float = 0,
    ) -> None:
        self.clock, self.film, self.rate = clock, film, RATES[0]
        self.export_by = export_by
        self.full = export_by - clips * CLIP_SECONDS  # Later than this costs clips.
        self.last = last(export_by, clips)
        self.ranked, self.done = ranked, 0.0  # `done`: film seconds searched.
        self.seen = self.cut = False  # Some film was looked at; some was left out.
        self._mark = clock(), 0.0
        self._seconds: deque[float] = deque(maxlen=_MINUTES)  # Of one look, by film minute.

    @property
    def floor(self) -> bool:
        return self.rate == RATES[-1]

    def _ranking(self, seconds: float) -> float:
        """The time to leave for ranking what `seconds` of film hold."""
        return _RANKED * min(self.ranked, seconds)

    def start(self, look: float | None) -> None:
        """Before the film. `look`: seconds a blank look took with every finder busy."""
        now = self.clock()
        if look is not None:
            need = 1.1 * (1 + _BESIDE) * look * self.film * RATES[0]
            if now + need + self._ranking(self.film) > self.full:
                self.rate = RATES[-1]
        self._mark = now, 0.0

    def searched(self, done: float) -> None:
        """Film seconds looked at. After each minute the need is worked out again."""
        self.done = done
        at, before = self._mark
        if done - before < 60:
            return
        now = self.clock()
        self._seconds.append((now - at) / ((done - before) * self.rate))
        self._mark = now, done
        need = (self.film - done) * self.rate * statistics.mean(self._seconds)
        if now + 1.05 * need + self._ranking(self.film) > self.full:
            self.rate = RATES[-1]

    def clips(self, chosen: int) -> int:
        """How many of the chosen clips there is still time to render."""
        return max(1, min(chosen, int((self.export_by - self.clock()) // CLIP_SECONDS)))

    def rates(self, fps: float) -> tuple[float, ...]:
        """What a source must be decoded for: the rate in use and any it may drop to."""
        # Under 23.976 pictures a second, looks 3.75 a second can be too far apart to follow.
        if fps < 23.9:
            return RATES[:1]
        return (_FILL,) if self.floor else (RATES[0], _FILL)

    def looks(
        self, film: Iterator[tuple[int, Any]], tick: float, rates: tuple[float, ...]
    ) -> Iterator[tuple[int, Any]]:
        """Of a film decoded for all of `rates`, the looks at the rate in use.

        It ends before the film does when the search's time is up.
        """
        slows = rates != RATES[:1]
        rate, start, prior = RATES[0], None, [-1] * len(RATES)
        taken = spare = None  # The last look, and the newest picture passed over.
        for pts, image in film:
            if self.seen and self.clock() + self._ranking(self.done) >= self.last:
                self.cut = True
                return
            if slows:
                start = pts if start is None else start
                bins = [math.floor((pts * tick - start * tick) * r + 1e-5) for r in RATES]
                new = [b > p for b, p in zip(bins, prior, strict=True)]
                prior = bins
                # The rate changes only where both begin a look, so none is closer or
                # further from the one before than at either rate.
                if rate != self.rate and all(new):
                    rate = self.rate
                due = new[RATES.index(rate)]
                if rate == RATES[-1] and taken is not None:
                    # A missing picture, or few a second, can put the next look too
                    # far from the last: the one passed over is looked at as well.
                    if (
                        spare
                        and (pts - taken) * tick > _FAR
                        and _NEAR <= (spare[0] - taken) * tick <= _FAR
                    ):
                        yield spare
                        taken = spare[0]
                    due = due and (pts - taken) * tick >= _NEAR
                if not due:
                    spare = pts, image
                    continue
            self.seen = True
            taken, spare = pts, None
            yield pts, image
