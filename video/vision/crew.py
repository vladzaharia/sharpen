"""A film's looks measured by several processes, and followed by one in the film's order."""

from __future__ import annotations

import multiprocessing
import os
import threading
from collections import deque
from collections.abc import Iterator
from concurrent.futures import BrokenExecutor, Future, ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Self

import cv2 as cv
import numpy as np
from processor import weights

from . import contacts, garment, panorama
from .confine import private
from .contacts import Contact
from .detection import Detector, Player, Point, dark_points
from .jersey import Palette
from .media import Image
from .paths import ContactPoint
from .replay_tracker import Sight

# Bytes of memory that one helper needs, and that the rest of the job needs beside them.
_EACH, _REST = 900 << 20, 5 << 30
# Pictures read beyond one for each helper, so that none of them has to wait.
_SPARE = 1


@dataclass(slots=True)
class Look:
    """What one picture, and the ones right before and after it, say of everybody in it."""

    players: list[Player]
    candidates: list[Player]
    marks: list[Contact]
    seen: panorama.Proposals
    points: list[ContactPoint]
    fabrics: list[Image]
    dark: list[Point]
    # Where everybody came from and went, had the film no cut there. None: no such picture.
    backward: list[Point | None] | None
    forward: list[Point | None] | None
    ran: dict[str, str]


def size() -> int:
    """How many helpers this machine has processors and memory for."""
    memory = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    try:
        memory = min(memory, int(Path("/sys/fs/cgroup/memory.max").read_text()))
    except (OSError, ValueError):
        pass  # No limit of its own.
    cpus = getattr(os, "process_cpu_count", os.cpu_count)() or 1
    return max(1, min(cpus, (memory - _REST) // _EACH))


def shrunk(native: Image, width: int, height: int) -> tuple[Image, Image]:
    """The small picture that motion is measured on, in color and gray."""
    image = native
    if native.shape[:2] != (height, width):
        image = np.asarray(
            cv.resize(native, (width, height), interpolation=cv.INTER_AREA), dtype=np.uint8
        )
    return image, np.asarray(cv.cvtColor(image, cv.COLOR_BGR2GRAY), dtype=np.uint8)


class _Helper:
    def __init__(
        self,
        pictures: Any,
        shape: tuple[int, int, int],
        small: tuple[int, int],
        colors: Palette | None,
    ) -> None:
        self.pictures = np.frombuffer(pictures, np.uint8).reshape(-1, *shape)
        self.small, self.colors = small, colors
        self.detector, self.sight = Detector(), Sight()

    def look(self, at: int, before: int | None, after: int | None) -> Look | None:
        native = self.pictures[at]
        image, gray = shrunk(native, *self.small)
        seen = panorama.Proposals()
        players, candidates, marks = contacts.collect(
            self.detector, native, image, self.colors, None, 0, None, seen
        )
        if seen.tiles and not seen.named:
            return None  # Only the whole-rink finder answers for a picture on its own.
        # What was left of it is known, and is large.
        seen.tiles, seen.selected = [], {}
        points, fabrics = self.sight.points(native, marks)
        boxes, full = [c.box for c in marks], (native.shape[1], native.shape[0])

        def moved(other: int | None) -> list[Point | None] | None:
            if other is None:
                return None
            return garment.flow(gray, shrunk(self.pictures[other], *self.small)[1], boxes, full)

        return Look(
            players,
            candidates,
            marks,
            seen,
            points,
            fabrics,
            dark_points(gray, [p.box for p in players]),
            moved(before),
            moved(after),
            weights.ran(),
        )


_helper: _Helper | None = None


def _follow_parent() -> None:
    parent = multiprocessing.parent_process()
    assert parent is not None
    parent.join()
    os._exit(1)


def _begin(*args: Any) -> None:
    global _helper
    private()
    threading.Thread(target=_follow_parent, daemon=True).start()
    cv.setNumThreads(1)  # One processor for each helper.
    _helper = _Helper(*args)


def _look(at: int, before: int | None, after: int | None) -> Look | None:
    assert _helper is not None
    return _helper.look(at, before, after)


class Crew:
    """A film's pictures in their order. `told` is what a helper measured in the last one.

    None: whoever follows the film measures the picture. It stays None once a helper was
    lost or has no finder of the whole rink. An error in reading a picture comes out only
    at that picture's turn.
    """

    def __init__(
        self,
        film: Iterator[tuple[int, Image]],
        small: tuple[int, int],
        colors: Palette | None,
        count: int,
    ) -> None:
        self.told: Look | None = None
        self._film, self._small, self._colors, self._count = film, small, colors, count
        self._late: Exception | None = None
        self._pool: ProcessPoolExecutor | None = None
        self._lost = count < 2
        # The pictures that helpers may be at, and the ones next to them.
        self._slots = count + _SPARE + 2
        self._shared: Image | None = None
        self._read = 0  # Pictures handed over so far.
        self._waiting: deque[tuple[int, Image]] = deque()
        self._asked: deque[Future[Look | None]] = deque()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.stop()

    def __iter__(self) -> Iterator[tuple[int, Image]]:
        while True:
            while (
                len(self._waiting) <= (0 if self._lost else self._count + _SPARE) and self._next()
            ):
                pass
            if not self._waiting:
                break
            pts, image = self._waiting.popleft()
            self.told = self._answer()
            yield pts, image
        if self._late:
            raise self._late

    def _next(self) -> bool:
        """Read one more picture. The one before it can now be measured."""
        try:
            one = next(self._film, None)
        except Exception as error:  # noqa: BLE001 - raised at its own turn
            one, self._late = None, error
        if one is None:
            self._film = iter(())
            if len(self._asked) < len(self._waiting):
                self._ask(None)
            return False
        self._waiting.append(one)
        if not self._lost:
            image, at = one[1], self._read % self._slots
            if self._shared is None:
                self._shared = self._open(image)
            self._shared[at] = image
            if self._read:
                self._ask(at)
            self._read += 1
        return True

    def _open(self, image: Image) -> Image:
        context = multiprocessing.get_context("spawn")
        # Its file has no name any more, so nothing of the film can stay behind.
        pictures = context.RawArray("B", self._slots * image.size)
        self._pool = ProcessPoolExecutor(
            self._count, context, _begin, (pictures, image.shape, self._small, self._colors)
        )
        return np.frombuffer(pictures, np.uint8).reshape(self._slots, *image.shape)

    def _ask(self, after: int | None) -> None:
        if self._pool is None:
            return
        now = self._read - 1
        before = (now - 1) % self._slots if now else None
        try:
            self._asked.append(self._pool.submit(_look, now % self._slots, before, after))
        except BrokenExecutor:
            self.stop()

    def _answer(self) -> Look | None:
        if self._lost:
            return None
        try:
            told = self._asked.popleft().result()
        except Exception:  # noqa: BLE001 - whatever a helper met, the follower looks itself
            told = None
        if told is None:
            self.stop()
            return None
        for name, sha in told.ran.items():
            weights.opened(name, sha)
        return told

    def stop(self) -> None:
        """No helper is left when this returns: each ends the look it is at."""
        self._lost = True
        self._asked.clear()
        if self._pool:
            self._pool.shutdown(cancel_futures=True)
            self._pool = self._shared = None
