"""Whether this machine has room for a film, and whether somebody else wants it."""

from __future__ import annotations

import os
import pwd
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Literal

from . import settings

State = Literal["free", "busy", "paused"]


def _said(*command: str) -> str:
    done = subprocess.run(command, capture_output=True, text=True, check=False, timeout=10)
    return done.stdout


def _memory() -> int:
    """The bytes that are to be had."""
    if sys.platform != "darwin":
        found = re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())
        return int(found[1]) * 1024 if found else 0
    text = _said("/usr/bin/vm_stat")
    page = re.search(r"page size of (\d+)", text)
    pages = re.findall(r"Pages (?:free|inactive|speculative|purgeable):\s+(\d+)", text)
    return int(page[1]) * sum(map(int, pages)) if page else 0


def _film_uid() -> int | None:
    try:
        return pwd.getpwnam(settings.FILM_USER).pw_uid
    except KeyError:
        return None


class Machine:
    def __init__(self, home: Path):
        self.home = home

    def wanted(self) -> bool | None:
        """An ffmpeg that is not the film's is running. None when that cannot be told."""
        try:
            # One listing: a process that comes or goes between two would look like a stranger's.
            listed = _said("/bin/ps", "-A", "-o", "uid=,comm=")
        except (OSError, subprocess.SubprocessError):
            return None
        ours = _film_uid()
        for line in listed.splitlines():
            uid, _, command = line.strip().partition(" ")
            if Path(command.strip()).name == "ffmpeg" and uid != str(ours):
                return True
        return False

    def state(self) -> State:
        wanted = self.wanted()
        if wanted:
            return "paused"
        try:
            short = (
                wanted is None
                or os.getloadavg()[0] > settings.MAX_LOAD
                or _memory() < settings.MIN_MEMORY
                or shutil.disk_usage(self.home).free < settings.MIN_DISK
            )
        except (OSError, subprocess.SubprocessError):
            short = True
        return "busy" if short else "free"
