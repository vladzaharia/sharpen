"""Two locks of the kernel: `game`, held by the courier alone, and `run`, shared by our tests.

Each falls with whoever holds it, however that ends. `subprocess` hands a descriptor to a child
with `pass_fds`, and the lock stays as long as either has it open.
"""

from __future__ import annotations

import fcntl
import os
import time
from pathlib import Path

GAME = "game"
RUN = "run"
PATIENCE = 5.0  # A look holds a lock for an instant; whoever takes one tries again this long.
AGAIN = 0.05


def make(folder: Path) -> None:
    """The folder and both files, for their owner to write and for others to read."""
    folder.mkdir(parents=True, exist_ok=True)
    folder.chmod(0o755)
    for name in (GAME, RUN):
        held = os.open(folder / name, os.O_RDONLY | os.O_CREAT | os.O_NOFOLLOW, 0o644)
        try:
            os.fchmod(held, 0o644)
        finally:
            os.close(held)


def _try(folder: Path, name: str, shared: bool) -> int | None:
    """The descriptor that now holds the lock. None when somebody is in the way."""
    descriptor = os.open(folder / name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        fcntl.flock(descriptor, (fcntl.LOCK_SH if shared else fcntl.LOCK_EX) | fcntl.LOCK_NB)
    except OSError:
        os.close(descriptor)
        return None
    return descriptor


def hold(folder: Path, name: str, *, shared: bool = False) -> int | None:
    """Takes the lock and returns its descriptor, which `os.close` lets go. None: not held."""
    end = time.monotonic() + PATIENCE
    try:
        while True:
            descriptor = _try(folder, name, shared)
            if descriptor is not None or time.monotonic() >= end:
                return descriptor
            time.sleep(AGAIN)
    except OSError:
        return None


def updating(mark: Path) -> bool:
    """Whether root holds its mark: an update waits or runs. No mark, no update."""
    try:
        descriptor = _try(mark.parent, mark.name, shared=True)
    except OSError:
        return False
    if descriptor is None:
        return True
    os.close(descriptor)
    return False


def held(folder: Path, name: str) -> bool:
    """Whether somebody holds it. One that cannot be tried counts as held.

    `game` is looked at with a shared try, so that two who look do not see each other. `run` is
    shared by its holders, so only a try alone sees them.
    """
    try:
        descriptor = _try(folder, name, shared=name == GAME)
    except OSError:
        return True
    if descriptor is None:
        return True
    os.close(descriptor)
    return False
