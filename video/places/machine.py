"""Whether this machine has room for a film, and whether somebody else wants it."""

from __future__ import annotations

import os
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


class Machine:
    def __init__(self, home: Path):
        self.home = home

    def wanted(self) -> bool:
        """An ffmpeg that is not the film's is running."""
        every = set(_said("pgrep", "-x", "ffmpeg").split())
        ours = set(_said("pgrep", "-u", settings.FILM_USER, "-x", "ffmpeg").split())
        return bool(every - ours)

    def state(self) -> State:
        if self.wanted():
            return "paused"
        if (
            os.getloadavg()[0] > settings.MAX_LOAD
            or _memory() < settings.MIN_MEMORY
            or shutil.disk_usage(self.home).free < settings.MIN_DISK
        ):
            return "busy"
        return "free"
