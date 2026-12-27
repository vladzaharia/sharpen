"""The half hours of a game as the search gets them, each as it is there.

A game's recording comes in half hours, and the search begins with the first while the next
is on its way. A half hour is handed in as a film, or arrives as the replay's parts and is
put together again here.

Every half hour stays on the disk until the job ends, about 2 GB each: the clips are cut
from it. The parts it arrived in go once they are joined.
"""

from __future__ import annotations

import hashlib
import math
import os
import re
from collections.abc import Iterator
from io import BufferedIOBase
from pathlib import Path
from threading import Condition, Lock
from time import monotonic
from typing import NamedTuple

from reviewer.contract import Record
from vision import MAX_INPUTS
from vision.media import MAX_BYTES, VisionError, join

from .contract import FILM_BYTES, MAX_PIECES, MAX_SECONDS, PIECE_SECONDS

# The one limit on a pause in the parts: places.md section 2 allows 15 minutes, and a slow
# download sends none meanwhile. After this long without a part nobody is coming.
PART_WAIT = 20 * 60
# A half hour that is bought and cut here has its own limits at every step. This is for
# whoever waits, should one of them never say so: the longest shrink and more.
HALF_WAIT = 3 * 3600
# The schedule's half hour, and what a recording may hold past it.
BLOCK_SECONDS = 1801
_CHUNK = 256 * 1024
_NUMBER = re.compile(r"(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?")


class Arrivals:
    """The half hours of one game in order, each handed in once and waited for."""

    def __init__(self, count: int) -> None:
        self.count = count
        self._there: dict[int, Record] = {}
        self._failed: Exception | None = None
        self._changed = Condition()

    def give(self, i: int, record: Record) -> None:
        """One half hour is a file now: {"path", "offset"}."""
        with self._changed:
            self._there[i] = record
            self._changed.notify_all()

    def fail(self, error: Exception) -> None:
        """What is not here yet never will be. Whoever waits for it gets this."""
        with self._changed:
            self._failed = self._failed or error
            self._changed.notify_all()

    def wait(self, i: int, until: float | None = None) -> Record:
        """`until` is the monotonic time after which there is no use waiting."""
        left = HALF_WAIT if until is None else min(HALF_WAIT, max(0.0, until - monotonic()))
        with self._changed:
            self._changed.wait_for(
                lambda: i in self._there or self._failed is not None, left
            )
            if i not in self._there:
                raise self._failed or VisionError("incomplete", i)
            return self._there[i]


class Block(NamedTuple):
    offset: float  # Where in the game the half hour begins.
    seconds: float


class _Part(NamedTuple):
    block: int
    at: float
    seconds: float
    last: bool
    size: int
    digest: bytes


def blocks(value: object) -> list[Block] | None:
    """The `film` of a job, or nothing when it is no list of half hours."""
    if not isinstance(value, dict) or value.keys() != {"blocks"}:
        return None
    rows = value["blocks"]
    if not isinstance(rows, list) or not 0 < len(rows) <= MAX_INPUTS:
        return None
    found: list[Block] = []
    for row in rows:
        if not isinstance(row, dict) or row.keys() != {"offset", "seconds"}:
            return None
        offset, seconds = row["offset"], row["seconds"]
        if not (
            type(offset) in (int, float)
            and type(seconds) in (int, float)
            and 0 <= offset <= MAX_SECONDS
            and 0 < seconds <= BLOCK_SECONDS
            and (not found or offset > found[-1].offset)
        ):
            return None
        found.append(Block(float(offset), float(seconds)))
    return found


def _number(text: str, most: float) -> float | None:
    if (
        not _NUMBER.fullmatch(text)
        or not math.isfinite(value := float(text))
        or value > most
    ):
        return None
    return value


class Film(Arrivals):
    """Half hours that arrive as the replay's parts, numbered through the whole game."""

    def __init__(
        self, halves: list[Block], folder: Path, wait: float = PART_WAIT
    ) -> None:
        super().__init__(len(halves))
        self.halves = halves
        self.folder = folder
        folder.mkdir(mode=0o700, exist_ok=True)
        self.parts: dict[int, _Part] = {}
        self._taking: set[int] = set()
        self._size = 0
        self._have = 0
        self._patience = wait
        self._heard = monotonic()
        # The search and the replay may both come for the same half hour.
        self._joining = Lock()

    @property
    def have(self) -> int:
        """How many parts are here without a hole before them."""
        with self._changed:
            return self._have

    def path(self, n: int) -> Path:
        return self.folder / f"{n}.mp4"

    def put(
        self, n: int, headers: dict[str, str], size: int, body: BufferedIOBase
    ) -> int:
        block = _number(headers.get("X-Hone-Block", ""), self.count - 1)
        at = _number(headers.get("X-Hone-At", ""), MAX_SECONDS)
        seconds = _number(headers.get("X-Hone-Seconds", ""), PIECE_SECONDS)
        last = headers.get("X-Hone-Last")
        if (
            n >= MAX_PIECES
            or block is None
            or not block.is_integer()
            or at is None
            or not seconds
            or last not in (None, "1")
        ):
            return 400
        if size > FILM_BYTES:
            return 413
        with self._changed:
            if self._failed or n in self._taking:
                return 409
            old = self.parts.get(n)
            if old is None:
                if self._size + size > MAX_BYTES:
                    return 413
                self._size += size
            self._taking.add(n)
        hashed = hashlib.sha256()
        path = self.path(n)
        done = False
        try:
            remaining = size
            # A part that is here stays as it is. The same one again is only compared.
            with (path if old is None else Path(os.devnull)).open("wb") as file:
                while remaining and (chunk := body.read(min(remaining, _CHUNK))):
                    hashed.update(chunk)
                    file.write(chunk)
                    remaining -= len(chunk)
            done = not remaining
        except OSError:
            pass
        finally:
            part = _Part(int(block), at, seconds, last == "1", size, hashed.digest())
            with self._changed:
                self._taking.discard(n)
                if old is None:
                    if done:
                        self.parts[n] = part
                        while self._have in self.parts:
                            self._have += 1
                        self._heard = monotonic()
                        self._changed.notify_all()
                    else:
                        self._size -= size
                        path.unlink(missing_ok=True)
        if not done:
            return 400
        return 204 if old is None or old == part else 409

    def _of(self, i: int) -> list[int] | None:
        """The parts of one half hour, once they are all here."""
        found: list[int] = []
        for n in range(self._have):
            part = self.parts[n]
            if part.block != i:
                continue
            found.append(n)
            if part.last:
                return found
        return None

    def wait(self, i: int, until: float | None = None) -> Record:
        with self._changed:
            if i in self._there:
                return self._there[i]
            self._heard = monotonic()
            while (found := self._of(i)) is None:
                if self._failed:
                    raise self._failed
                left = self._heard + self._patience - monotonic()
                if until is not None:
                    left = min(left, until - monotonic())
                if left <= 0:
                    raise VisionError("incomplete", i)
                self._changed.wait(left)
            parts = [(self.path(n), self.parts[n].at) for n in found]
        with self._joining:
            return self._join(i, parts)

    def _join(self, i: int, parts: list[tuple[Path, float]]) -> Record:
        with self._changed:
            if i in self._there:
                return self._there[i]
        target = self.folder / f"rink-{i}.mp4"
        join(parts, target, i)
        for path, _ in parts:  # The half hour lies here once.
            path.unlink()
        record = {"path": str(target), "offset": parts[0][1]}
        self.give(i, record)
        return record


def inputs(order: Arrivals, until: float | None = None) -> Iterator[Record]:
    """Each half hour as {"path", "offset"}, in order, waiting for the one not yet here."""
    for i in range(order.count):
        yield order.wait(i, until)
