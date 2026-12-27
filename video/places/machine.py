"""Whether this machine has room for a film, and whether the house wants it."""

from __future__ import annotations

import os
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Literal, NamedTuple

from . import house, settings

State = Literal["free", "busy", "paused"]


class Seen(NamedTuple):
    """One look during a job. None: it cannot be told, so what is goes on."""

    sign: Literal["go", "pause", "end"] | None
    others: float | None = None  # Processors in use by others.


class Machine:
    def __init__(self, home: Path, jobs: Path, conversions: Path | None = None):
        self.home = home
        self.jobs = jobs
        self.conversions = conversions

    def look(self) -> house.House:
        return house.look([settings.FILM_USER], self.conversions)

    def short_of_disk(self, own: int, room: int) -> bool:
        """`own` on the machine's disk, and `room` where jobs lie if that is another volume."""
        try:
            if shutil.disk_usage(self.home).free < own:
                return True
            if os.stat(self.jobs).st_dev == os.stat(self.home).st_dev:
                return False
            return shutil.disk_usage(self.jobs).free < room
        except OSError:
            return True

    def state(self) -> State:
        seen = self.look()
        if seen.converting:
            return "paused"
        short = (
            seen.converting is None
            or seen.others is None
            or seen.others > settings.MAX_OTHERS
            or seen.heat is not False
            or seen.available is None
            # What our tests hold is free again when they have ended.
            or seen.available + (seen.ours or 0) < settings.MIN_MEMORY
            or self.short_of_disk(settings.DISK_FREE, settings.ROOM_FREE)
        )
        return "busy" if short else "free"

    def watch(self, now: Callable[[], float]) -> Callable[[], Seen]:
        """The looks of one job: how long others have been at work, and the heat."""
        since: dict[str, float] = {}

        def lasted(name: str, on: bool | None, seconds: float) -> bool:
            if on is False:
                since.pop(name, None)
            elif on:
                since.setdefault(name, now())
            return name in since and now() - since[name] >= seconds

        def seen() -> Seen:
            found = self.look()
            low = found.available is not None and found.available < settings.LOW_MEMORY
            if low or self.short_of_disk(settings.DISK_JOB, settings.ROOM_JOB):
                return Seen("end", found.others)
            above = None if found.others is None else found.others > settings.MAX_OTHERS
            crowded = lasted("others", above, settings.OTHERS_FOR)
            hot = lasted("heat", found.heat, settings.HEAT_FOR)
            if found.converting or crowded or hot:
                return Seen("pause", found.others)
            told = None not in (found.converting, above, found.heat)
            return Seen("go" if told else None, found.others)

        return seen
