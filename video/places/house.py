"""One look at the machine: what others use, what ours use, and whether somebody waits for it."""

from __future__ import annotations

import json
import os
import pwd
import re
import subprocess
import sys
from collections.abc import Collection
from pathlib import Path
from typing import NamedTuple

# A test of ours runs under this, and all that it starts is ours.
KEEPER = re.compile(
    r"(?:\S*/)?python[\d.]*\s+(?:-\S+\s+)*\S*own/keeper\.py(?:\s|\Z)", re.IGNORECASE
)
# macOS thermal pressure: from "heavy" on, the system slows the chip.
HOT = 2


class House(NamedTuple):
    """None where it cannot be told."""

    others: float | None  # Processors in use by others.
    ours: int | None  # Bytes of memory ours use.
    available: int | None  # Bytes of memory to be had.
    converting: bool | None  # Somebody else's conversion of a film is under way.
    heat: bool | None


class Row(NamedTuple):
    uid: int
    pid: int
    ppid: int
    processor: float  # Percent of one.
    memory: int  # KiB
    command: str


def _said(*command: str) -> str:
    done = subprocess.run(
        command,
        capture_output=True,
        text=True,
        errors="replace",
        env={"LC_ALL": "C"},
        check=True,
        timeout=10,
    )
    return done.stdout


def _processes() -> list[Row]:
    """One listing of every account's processes. Empty when there is none to be had."""
    try:
        listed = _said("/bin/ps", "-A", "-ww", "-o", "uid=,pid=,ppid=,pcpu=,rss=,command=")
        rows = []
        for line in listed.splitlines():
            found = line.split(None, 5)
            if len(found) == 6:
                uid, pid, ppid = map(int, found[:3])
                rows.append(Row(uid, pid, ppid, float(found[3]), int(found[4]), found[5]))
    except (OSError, ValueError, subprocess.SubprocessError):
        return []
    return rows


def _ours(rows: list[Row], accounts: Collection[str]) -> set[int]:
    """The processes of the named accounts, and every keeper with all below it."""
    users = set()
    for name in accounts:
        try:
            users.add(pwd.getpwnam(name).pw_uid)
        except KeyError:
            continue
    mine = {row.pid for row in rows if row.uid in users or KEEPER.match(row.command)}
    below = {row.pid for row in rows if KEEPER.match(row.command)}
    while below:
        below = {row.pid for row in rows if row.ppid in below} - mine
        mine |= below
    return mine


def _runs(command: str, program: str) -> bool:
    """Whether the command line is this program's: its name may hold spaces, its path too."""
    head = command.split(" -", 1)[0]
    return bool(re.search(rf"(?:\A|/){re.escape(program)}(?: |\Z)", head, re.IGNORECASE))


def _conversions(settings_file: Path | None) -> list[tuple[str, str]] | None:
    """Pairs of a program's name and a word in its command line, as the machine's file has them:
    a JSON list of pairs. Without a file, any ffmpeg. None for a file that cannot be read."""
    if not settings_file:
        return [("ffmpeg", "")]
    try:
        said = json.loads(settings_file.read_text())
    except FileNotFoundError:
        return [("ffmpeg", "")]
    except (OSError, ValueError):
        return None
    if not isinstance(said, list) or not all(
        isinstance(pair, list) and len(pair) == 2 and all(isinstance(word, str) for word in pair)
        for pair in said
    ):
        return None
    return [(program, word) for program, word in said]


def _converts(command: str, pairs: list[tuple[str, str]]) -> bool:
    if _runs(command, "ffprobe"):  # Looking a film over is no conversion: nobody waits for it.
        return False
    return any(
        _runs(command, program) and word.lower() in command.lower() for program, word in pairs
    )


def _available() -> int | None:
    try:
        if sys.platform != "darwin":
            found = re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())
            return int(found[1]) * 1024 if found else None
        level = int(_said("/usr/sbin/sysctl", "-n", "kern.memorystatus_level"))
        return level * os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") // 100
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def _heat() -> bool | None:
    if sys.platform != "darwin":
        return False  # No sign of heat is read there.
    try:
        said = _said("/usr/bin/notifyutil", "-g", "com.apple.system.thermalpressurelevel")
        return int(said.split()[-1]) >= HOT
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        return None


def look(accounts: Collection[str], settings_file: Path | None = None) -> House:
    """Ours are the processes of `accounts` and those under a keeper; all else is others'."""
    rows = _processes()
    others = ours = converting = None
    if rows:
        mine = _ours(rows, accounts)
        others = sum(row.processor for row in rows if row.pid not in mine) / 100
        ours = sum(row.memory for row in rows if row.pid in mine) * 1024
        pairs = _conversions(settings_file)
        if pairs is not None:
            converting = any(_converts(r.command, pairs) for r in rows if r.pid not in mine)
    return House(others, ours, _available(), converting, _heat())
