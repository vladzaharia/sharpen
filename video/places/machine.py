"""Whether this machine has room for a film, and whether the house wants it."""

from __future__ import annotations

import os
import platform
import re
import shutil
import subprocess
import sys
from collections.abc import Callable
from contextlib import suppress
from pathlib import Path
from typing import Literal, NamedTuple

from . import house, settings

State = Literal["free", "busy", "paused"]


class Seen(NamedTuple):
    """One look during a job. None: it cannot be told, so what is goes on."""

    sign: Literal["go", "pause", "end"] | None
    others: float | None = None  # Processors in use by others.
    own: bool = False  # At `end`: the job itself holds what a game may.


class Machine:
    def __init__(self, home: Path, jobs: Path, conversions: Path | None = None):
        self.home = home
        self.jobs = jobs
        self.conversions = conversions
        self.found: dict[str, object] = {}  # What the last `state` saw, for the report.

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
        reasons = (
            ("house", bool(seen.converting)),
            ("unknown", seen.converting is None or seen.others is None or seen.heat is None),
            ("house", seen.others is not None and seen.others > settings.MAX_OTHERS),
            ("heat", bool(seen.heat)),
            (
                "memory",
                # What our tests hold is free again when they have ended.
                seen.available is None or seen.available + (seen.ours or 0) < settings.MIN_MEMORY,
            ),
            ("disk", self.short_of_disk(settings.DISK_FREE, settings.ROOM_FREE)),
        )
        why = next((word for word, on in reasons if on), "none")
        try:
            disk = shutil.disk_usage(self.home).free // 10**9
        except OSError:
            disk = 0
        heat = "unknown" if seen.heat is None else "hot" if seen.heat else "cool"
        memory = (seen.available or 0) // 10**9
        self.found = {"why": why, "disk": disk, "memory": memory, "heat": heat}
        if seen.converting:
            return "paused"
        return "free" if why == "none" else "busy"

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
                held = low and (found.ours or 0) >= settings.GAME_MEMORY
                filled = not low and size(self.jobs) >= settings.GAME_DISK
                return Seen("end", found.others, held or filled)
            above = None if found.others is None else found.others > settings.MAX_OTHERS
            crowded = lasted("others", above, settings.OTHERS_FOR)
            hot = lasted("heat", found.heat, settings.HEAT_FOR)
            if found.converting or crowded or hot:
                return Seen("pause", found.others)
            told = None not in (found.converting, above, found.heat)
            return Seen("go" if told else None, found.others)

        return seen


def size(folder: Path) -> int:
    """What the files under `folder` take on the disk, each counted once. What cannot be read
    is not counted."""
    found: dict[tuple[int, int], int] = {}
    for where, _, names in os.walk(folder):
        for name in names:
            with suppress(OSError):
                about = os.lstat(os.path.join(where, name))
                found[about.st_dev, about.st_ino] = about.st_blocks * 512
    return sum(found.values())


def booted() -> int:
    """When the machine started, in seconds since 1970. 0 where that cannot be told."""
    try:
        if sys.platform == "darwin":
            said = house._said("/usr/sbin/sysctl", "-n", "kern.boottime")
            found = re.search(r"sec = (\d+)", said)
        else:
            found = re.search(r"^btime (\d+)", Path("/proc/stat").read_text(), re.MULTILINE)
        return int(found[1]) if found else 0
    except (OSError, ValueError, subprocess.SubprocessError):
        return 0


def macos() -> int:
    """26.1.2 as 260102; 0 elsewhere."""
    parts = [int(part) for part in platform.mac_ver()[0].split(".") if part.isdigit()]
    major, minor, patch = [*parts, 0, 0, 0][:3]
    return major * 10000 + minor * 100 + patch
