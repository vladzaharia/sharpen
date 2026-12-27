"""A film's looks measured by several processes, and followed by one in the film's order."""

from __future__ import annotations

import ctypes
import math
import multiprocessing
import os
import threading
import time
import weakref
from collections import deque
from collections.abc import Callable, Iterator
from concurrent.futures import BrokenExecutor, Future, ProcessPoolExecutor, ThreadPoolExecutor
from copy import copy
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Any, Self

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from processor import weights

from . import contacts, garment, numbers, panorama
from .confine import private
from .contacts import Contact
from .detection import FINDERS, Box, Detector, Found, Player, Point, dark_points
from .jersey import Palette
from .media import Image, Room
from .numbers import Crop, Numbers
from .paths import ContactPoint
from .replay_tracker import Sight

# Bytes of memory that one helper needs, and that the rest of the job needs beside them.
_EACH, _REST = 1000 << 20, 5 << 30
# Pictures read beyond one for each helper: none of them has to wait, and the numbers of
# a look that is measured can be read before its turn.
_SPARE = 3
# Pictures beside those: the one that is followed, the one whose turn is next, the one
# before that the measured rink is compared with, and two while a slower rate is chosen.
_HELD = 5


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
    # The sweaters that may be read. None: nothing to read there. And how long that took.
    crops: dict[Box, Crop | None]
    read: float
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


class _Shelf:
    """Places in memory for the pictures, which every helper sees. A place is free again
    once nobody holds its picture. Its file has no name, so nothing of a film stays behind.
    """

    def __init__(self, places: int) -> None:
        self.places = places
        self.memory: Any = None
        self.shape: tuple[int, ...] = ()
        self._free: deque[int] = deque()
        self._closed = False

    def room(self, shape: tuple[int, ...]) -> Image | None:
        """For the next picture. None: there is no place for it."""
        size = math.prod(shape)
        if self._closed:
            return None
        if self.memory is None:
            context = multiprocessing.get_context("spawn")
            self.memory, self.shape = context.RawArray("B", self.places * size), shape
            self._free.extend(range(self.places))
        if shape != self.shape or not self._free:
            return None
        at = self._free.popleft()
        place = np.frombuffer(self.memory, np.uint8, size, at * size)
        # Every part of the picture that anybody holds keeps this array.
        weakref.finalize(place, self._free.append, at)
        return place.reshape(shape)

    def keep(self, image: Image) -> tuple[Image, int] | None:
        """The picture in its place, and which that is. It is copied only if it has none."""
        if (at := self._at(image)) is None:
            if (place := self.room(image.shape)) is None:
                return None
            place[:] = image
            image = place
            at = self._at(image)
            assert at is not None
        return image, at

    def _at(self, image: Image) -> int | None:
        if self.memory is None or image.shape != self.shape:
            return None
        at, off = divmod(image.ctypes.data - ctypes.addressof(self.memory), image.size)
        return at if 0 <= at < self.places and not off else None

    def close(self) -> None:
        self._closed, self.memory = True, None


class _Helper:
    def __init__(
        self,
        pictures: Any,
        shape: tuple[int, int, int],
        small: tuple[int, int],
        colors: Palette | None,
        reads: bool,
    ) -> None:
        self.pictures = np.frombuffer(pictures, np.uint8).reshape(-1, *shape)
        self.small, self.colors = small, colors
        self.detector, self.sight = Detector(), Sight()
        self.reader = numbers.reader() if reads else None

    def look(
        self, at: int, before: int | None, after: int | None, found: list[Found] | None
    ) -> Look | None:
        native = self.pictures[at]
        image, gray = shrunk(native, *self.small)
        seen = panorama.Proposals()
        self.detector.given = found
        players, candidates, marks = contacts.collect(
            self.detector, native, image, self.colors, None, 0, None, seen
        )
        if seen.tiles and not seen.named:
            return None  # Only the whole-rink finder answers for a picture on its own.
        # What was left of it is known, and is large.
        seen.tiles, seen.selected = [], {}
        points, fabrics = self.sight.points(native, marks)
        boxes, full = [c.box for c in marks], (native.shape[1], native.shape[0])
        began = time.monotonic()
        crops = None
        if self.reader:
            others = boxes + seen.clipped
            clear = [box for box in contacts.legible(marks) if not numbers.hidden(box, others)]
            crops = self.reader.cut(native, clear)
        read = time.monotonic() - began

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
            crops or {},
            read,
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


def _look(at: int, before: int | None, after: int | None, found: list[Found] | None) -> Look | None:
    assert _helper is not None
    return _helper.look(at, before, after, found)


def _read(cuts: list[Image]) -> tuple[NDArray[np.float32] | None, float]:
    assert _helper is not None and _helper.reader is not None
    began = time.monotonic()
    return _helper.reader.read(cuts), time.monotonic() - began


class Crew:
    """A film's pictures in their order. `told` is what a helper measured in the last one.

    None: whoever follows the film measures the picture. It stays None once a helper was
    lost or has no finder of the whole rink. An error in reading a picture comes out only
    at that picture's turn. A finder on a chip or a card looks from here, for all helpers.
    """

    def __init__(
        self,
        film: Callable[[Room | None], Iterator[tuple[int, Image]]],
        small: tuple[int, int],
        colors: Palette | None,
        count: int,
        detector: Detector,
        reader: Numbers | None,
    ) -> None:
        self.told: Look | None = None
        self._small, self._colors, self._count = small, colors, count
        self._reader, self._detector = reader, copy(detector)
        self._late: Exception | None = None
        self._pool: ProcessPoolExecutor | None = None
        self._finder: ThreadPoolExecutor | None = None
        self._lost = count < 2
        self._shelf = _Shelf(count + _SPARE + _HELD)
        self._film = film(None if self._lost else self._shelf.room)
        self._waiting: deque[tuple[int, Image]] = deque()
        # A helper may be at a picture and look at the ones beside it: they are kept.
        self._asked: deque[tuple[Future[Any], list[Image | None]]] = deque()
        self._last: deque[tuple[Image, int]] = deque(maxlen=2)  # The last two pictures.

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
            if self._reader:
                self._reader.told = self.told.crops if self.told else {}
                if self.told and self.told.crops:
                    self._reader.took(self.told.read)
            yield pts, image
            del image
        if self._late:
            raise self._late

    def coming(self) -> list[tuple[int, Look]]:
        """The next looks that are measured already."""
        looks = []
        for (pts, _), (asked, _) in zip(self._waiting, self._asked, strict=False):
            if not _done(asked) or (look := _result(asked)) is None:
                break
            looks.append((pts, look))
        return looks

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
        pts, image = one
        if not self._lost:
            kept = self._shelf.keep(image)
            if kept is None:
                self.stop()
            else:
                image = kept[0]
                if self._last:
                    self._ask(kept)
                self._last.append(kept)
        self._waiting.append((pts, image))
        return True

    def _open(self) -> ProcessPoolExecutor:
        context, reads = multiprocessing.get_context("spawn"), self._reader is not None
        shelf = self._shelf
        self._pool = ProcessPoolExecutor(
            self._count,
            context,
            _begin,
            (shelf.memory, shelf.shape, self._small, self._colors, reads),
        )
        if self._reader:
            self._reader.helper, self._reader.beside = self._hand, self._count
        if self._detector.apart():
            self._finder = ThreadPoolExecutor(1, "finder")
        return self._pool

    def _ask(self, after: tuple[Image, int] | None) -> None:
        if self._lost:
            return
        pool = self._pool or self._open()
        (image, now), before = self._last[-1], self._last[0] if len(self._last) > 1 else None
        beside = before and before[1], after and after[1]

        def found() -> Future[Look | None] | None:
            seen = self._detector.rink(image)
            return None if seen is None else pool.submit(_look, now, *beside, seen)

        try:
            asked: Future[Any] = (
                self._finder.submit(found)
                if self._finder
                else pool.submit(_look, now, *beside, None)
            )
        except BrokenExecutor:
            self.stop()
        else:
            self._asked.append((asked, [one and one[0] for one in (before, (image, now), after)]))

    def _answer(self) -> Look | None:
        if self._lost:
            return None
        told = _result(self._asked.popleft()[0])
        if told is None:
            self.stop()
            return None
        for name, sha in told.ran.items():
            weights.opened(name, sha)
        return told

    def _hand(self, crops: list[Crop]) -> None:
        """Eight sweaters at most, for whichever helper is free next."""
        if self._pool is None or self._reader is None:
            return
        try:
            asked = self._pool.submit(_read, [crop.cut for crop in crops])
        except BrokenExecutor:
            return
        for i, crop in enumerate(crops):
            crop.said = partial(_said, self._reader, asked, i, len(crops))

    def stop(self) -> None:
        """No helper is left when this returns: each ends the look it is at."""
        self._lost = True
        if self._reader:
            self._reader.helper, self._reader.beside, self._reader.told = None, FINDERS, {}
        for pool in (self._finder, self._pool):
            if pool:
                pool.shutdown(cancel_futures=True)
        self._finder = self._pool = None
        self._asked.clear()
        self._last.clear()
        self._shelf.close()


def _done(asked: Future[Any]) -> bool:
    """With a finder apart, what it returns is the helper's look."""
    if not asked.done():
        return False
    return (
        asked.exception() is not None
        or not isinstance(asked.result(), Future)
        or (asked.result().done())
    )


def _result(asked: Future[Any]) -> Look | None:
    try:
        one = asked.result()
        return one.result() if isinstance(one, Future) else one
    except Exception:  # noqa: BLE001 - whatever a helper met, the follower looks itself
        return None


def _said(reader: Numbers, asked: Future[Any], at: int, count: int) -> NDArray[np.float32] | None:
    try:
        rows, seconds = asked.result()
    except Exception:  # noqa: BLE001 - as above
        return None
    if rows is None:
        return None
    reader.took(seconds / count)
    return np.asarray(rows[at], np.float32)
