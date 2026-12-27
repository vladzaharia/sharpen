"""How long one job's steps take: one line on stderr, for the container's own log.

Numbers under fixed keys and nothing else. Measuring never ends or changes a job.
"""

from __future__ import annotations

import json
import math
import os
import statistics
import sys
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager, suppress

# Every key the line can hold, in its order. "wave" and "play" are told as a count, a
# middle and a longest, the other spans as their sum.
_KEYS = (
    "film",  # Film minutes.
    "cpus",
    "helpers",  # The fewest that measured the film. 0: they were lost. None: not asked for.
    "download",
    "cut",
    "joined",  # 1: cut joined to the block's start. 0: encoded whole.
    "rec",
    "blank",
    "search",
    "min_beside",  # Seconds a film minute, beside the recording and after it.
    "min_after",
    "rate0",  # Looks a second, at the start and at the end.
    "rate1",
    "cut_at",  # Film second the search ended at, if cut.
    "puck_open",  # The puck finders: the wait until open, and what they held back.
    "puck_held",
    "read",
    "off_chip",  # Networks not on the chip although there is one. None: there is none.
    "waves",
    "wave_mid",
    "wave_max",
    "clips",
    "clip_s",
    "record",
    "reading",  # All plays together, beside the record.
    "stills",  # Drawn with the answers, and those after the last one.
    "plays",
    "play_mid",
    "play_max",
    "total",
)
_SERIES = "wave", "play"


class Times:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self.clock = clock
        self._lock = threading.Lock()  # The recording and the ranking have their own threads.
        self._began = clock()
        self._values: dict[str, float] = {}
        self._spans: dict[str, list[float]] = {}
        self._looked: tuple[float, float] | None = None  # When, and the film second.
        self._film = {False: [0.0, 0.0], True: [0.0, 0.0]}  # Beside: seconds, film seconds.

    def put(self, key: str, value: float) -> None:
        with self._lock:
            self._values[key] = value

    def low(self, key: str, value: float) -> None:
        with self._lock:
            self._values[key] = min(value, self._values.get(key, value))

    def took(self, key: str, seconds: float) -> None:
        with self._lock:
            self._spans.setdefault(key, []).append(seconds)

    def looked(self, done: float, beside: bool, rate: float | None) -> None:
        now = self.clock()
        with self._lock:
            if self._looked:
                self._film[beside][0] += now - self._looked[0]
                self._film[beside][1] += done - self._looked[1]
            self._looked = now, done
            if rate:
                self._values.setdefault("rate0", rate)
                self._values["rate1"] = rate

    def waited(self, seconds: float) -> None:
        """Film that was not yet here: no part of the seconds a film minute."""
        with self._lock:
            if self._looked:
                self._looked = self._looked[0] + seconds, self._looked[1]

    def line(self) -> str:
        with self._lock:
            values = {**self._values, "total": self.clock() - self._began}
            for key, spans in self._spans.items():
                if key in _SERIES:
                    values[f"{key}s"] = len(spans)
                    values[f"{key}_mid"] = statistics.median(spans)
                    values[f"{key}_max"] = max(spans)
                else:
                    values[key] = sum(spans)
            for beside, (seconds, film) in self._film.items():
                if film > 0:
                    values["min_beside" if beside else "min_after"] = 60 * seconds / film
        told = {
            key: round(value, 2 if key.startswith("rate") else 1)
            if isinstance(value, float)
            else int(value)
            for key in _KEYS
            if isinstance(value := values.get(key), (int, float)) and math.isfinite(value)
        }
        return "film_times " + json.dumps(told, separators=(",", ":"))


_job: Times | None = None


def forget(clock: Callable[[], float] = time.monotonic) -> None:
    """Before each job: its own times."""
    global _job
    _job = None
    with suppress(Exception):
        _job = Times(clock)
        _job.put("cpus", getattr(os, "process_cpu_count", os.cpu_count)() or 0)


def end() -> None:
    """The job's line, once."""
    global _job
    job, _job = _job, None
    with suppress(Exception):
        if job:
            print(job.line(), file=sys.stderr, flush=True)


def put(key: str, value: float) -> None:
    with suppress(Exception):
        if _job:
            _job.put(key, value)


def low(key: str, value: float) -> None:
    with suppress(Exception):
        if _job:
            _job.low(key, value)


def took(key: str, seconds: float) -> None:
    with suppress(Exception):
        if _job:
            _job.took(key, seconds)


def looked(done: float, beside: bool = False, rate: float | None = None) -> None:
    """The film second the search has reached."""
    with suppress(Exception):
        if _job:
            _job.looked(done, beside, rate)


def waited(seconds: float) -> None:
    with suppress(Exception):
        if _job:
            _job.waited(seconds)


@contextmanager
def span(key: str) -> Iterator[None]:
    """Time a step, also one that fails."""
    job, began = _job, None
    with suppress(Exception):
        if job:
            began = job.clock()
    try:
        yield
    finally:
        with suppress(Exception):
            if job and began is not None:
                job.took(key, job.clock() - began)
