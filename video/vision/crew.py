"""A film's looks measured by several processes, and followed by one in the film's order."""

from __future__ import annotations

import logging
import math
import multiprocessing
import os
import sys
import threading
import time
import weakref
from collections import deque
from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor, wait
from copy import copy
from dataclasses import dataclass
from functools import partial
from multiprocessing.connection import Connection
from multiprocessing.heap import Arena
from pathlib import Path
from typing import Any, Self

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from processor import weights

from . import chip, contacts, garment, numbers, panorama, times
from .confine import private
from .contacts import Contact
from .detection import FINDERS, Box, Detector, Found, Player, Point, dark_points
from .jersey import Palette
from .media import Image, Room
from .numbers import Crop, Numbers
from .paths import ContactPoint
from .replay_tracker import Sight
from .uprights import Uprights

# Bytes of memory that one helper needs, and that the rest of the job needs beside them.
_EACH, _REST = 1000 << 20, 5 << 30
# Pictures read beyond one for each helper: none of them has to wait, and the numbers of
# a look that is measured can be read before its turn.
_SPARE = 3
# Pictures beside those: the one that is followed, the one whose turn is next, the one
# before that the measured rink is compared with, and two while a slower rate is chosen.
_HELD = 5
# Seconds that one answer may take, the start of the helpers with it. Every so many of
# them the search's own time is asked.
_LIMIT, _ASK = 60.0, 5.0


@dataclass(slots=True)
class Crowd:
    """These people of one picture, measured together."""

    offered: list[Contact]  # Before repeats were united.
    marks: list[Contact]
    points: list[ContactPoint]
    fabrics: list[Image]
    # Where everybody came from and went, had the film no cut there. None: no such picture.
    backward: list[Point | None] | None
    forward: list[Point | None] | None


@dataclass(slots=True)
class Look:
    """What one picture, and the ones right before and after it, say of everybody in it."""

    players: list[Player]
    # Everybody. And, if some may be bare goal posts, everybody but those.
    crowds: list[Crowd]
    seen: panorama.Proposals
    dark: list[Point]
    # The sweaters that may be read. None: nothing to read there. And how long that took.
    crops: dict[Box, Crop | None]
    read: float
    ran: dict[str, str]
    off: frozenset[str]


def size() -> int:
    """How many helpers this machine has processors and memory for. On the chip's machine the
    one who follows the film, its decoder and the puck finders share one processor more."""
    memory = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    try:
        memory = min(memory, int(Path("/sys/fs/cgroup/memory.max").read_text()))
    except (OSError, ValueError):
        pass  # No limit of its own.
    return max(1, min(chip.cpus() - chip.HERE, (memory - _REST) // _EACH))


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
    once nobody holds its picture. It has no name, so nothing of a film stays behind.
    """

    def __init__(self, places: int) -> None:
        self.places = places
        self.memory: Arena | None = None
        self.shape: tuple[int, ...] = ()
        self._free: deque[int] = deque()
        self._start = 0  # Its address.
        self._closed = False

    def room(self, shape: tuple[int, ...]) -> Image | None:
        """For the next picture. None: there is no place for it."""
        size = math.prod(shape)
        if self.memory is None and not self._closed:
            self._build(size)
            self.shape = shape
        if self.memory is None or shape != self.shape or not self._free:
            return None
        at = self._free.popleft()
        place = np.frombuffer(self.memory.buffer, np.uint8, size, at * size)
        # Every part of the picture that anybody holds keeps this array.
        weakref.finalize(place, self._free.append, at)
        return place.reshape(shape)

    def _build(self, size: int) -> None:
        """All its places, in memory that `size()` has counted. No room: it stays closed."""
        whole = self.places * size
        try:
            if sys.platform == "linux":
                # Never a file. /dev/shm is small in a container, and what it has no
                # room for would be written to a disk.
                file = os.memfd_create("film")
                try:
                    os.ftruncate(file, whole)
                    self.memory = Arena(whole, file)
                except OSError:
                    os.close(file)
                    raise
                weakref.finalize(self.memory, os.close, file)
            else:
                self.memory = Arena(whole)
        except OSError:
            self._closed = True
            return
        self._start = np.frombuffer(self.memory.buffer, np.uint8).ctypes.data
        self._free.extend(range(self.places))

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
        at, off = divmod(image.ctypes.data - self._start, image.size)
        return at if 0 <= at < self.places and not off else None

    def close(self) -> None:
        self._closed, self.memory = True, None


class _Helper:
    def __init__(
        self,
        pictures: Arena,
        shape: tuple[int, int, int],
        small: tuple[int, int],
        colors: Palette | None,
        reads: bool,
        posts: bool,
    ) -> None:
        self.pictures = np.frombuffer(pictures.buffer, np.uint8).reshape(-1, *shape)
        self.small, self.colors = small, colors
        self.detector, self.sight = Detector(), Sight()
        self.reader = numbers.reader() if reads else None
        self.posts = Uprights() if posts else None

    def look(
        self, at: int, before: int | None, after: int | None, found: list[Found] | None
    ) -> Look | None:
        native = self.pictures[at]
        image, gray = shrunk(native, *self.small)
        seen = panorama.Proposals()
        self.detector.given = found
        players, offered = contacts.offered(self.detector, native, image, self.colors, None, seen)
        if seen.tiles and not seen.named:
            return None  # Only the whole-rink finder answers for a picture on its own.
        # What was left of it is known, and is large.
        seen.tiles, seen.selected = [], {}
        full = native.shape[1], native.shape[0]
        beside = [
            None if other is None else shrunk(self.pictures[other], *self.small)[1]
            for other in (before, after)
        ]

        def crowd(offered: list[Contact]) -> Crowd:
            marks = contacts._union(offered)
            points, fabrics = self.sight.points(native, marks)
            boxes = [c.box for c in marks]
            backward, forward = (
                g if g is None else garment.flow(gray, g, boxes, full) for g in beside
            )
            return Crowd(offered, marks, points, fabrics, backward, forward)

        crowds = [crowd(offered)]
        if self.posts:
            # Which of them are posts is told by the looks before this one.
            _, rest = contacts.without_posts(self.posts, native, players, offered, None)
            if len(rest) < len(offered):
                crowds.append(crowd(rest))
        marks = crowds[0].marks
        began = time.monotonic()
        crops = None
        if self.reader:
            others = [c.box for c in marks] + seen.clipped
            clear = [box for box in contacts.legible(marks) if not numbers.hidden(box, others)]
            crops = self.reader.cut(native, clear)
        read = time.monotonic() - began

        return Look(
            players,
            crowds,
            seen,
            dark_points(gray, [p.box for p in players]),
            crops or {},
            read,
            weights.ran(),
            chip.off(),
        )


_helper: _Helper | None = None


def _follow_parent() -> None:
    parent = multiprocessing.parent_process()
    assert parent is not None
    parent.join()
    os._exit(1)


def _begin(*args: Any) -> None:
    global _helper
    _helper = _Helper(*args)


def _look(at: int, before: int | None, after: int | None, found: list[Found] | None) -> Look | None:
    assert _helper is not None
    return _helper.look(at, before, after, found)


def _read(cuts: list[Image]) -> tuple[NDArray[np.float32] | None, float, frozenset[str]]:
    assert _helper is not None and _helper.reader is not None
    began = time.monotonic()
    return _helper.reader.read(cuts), time.monotonic() - began, chip.off()


def _help(
    asks: Connection,
    answers: Connection,
    begin: Callable[..., None] | None,
    args: tuple[Any, ...],
) -> None:
    """One helper's life. Whatever goes wrong ends it, and that closes its pipes."""
    # The container's log is kept, and an exception's words can name a file or an address.
    sys.excepthook = threading.excepthook = sys.unraisablehook = lambda *_: None
    logging.disable(logging.CRITICAL)
    try:
        private()
        threading.Thread(target=_follow_parent, daemon=True).start()
        cv.setNumThreads(1)  # One processor for each helper.
        if begin:
            begin(*args)
        while True:
            work, asked = asks.recv()
            answers.send(work(*asked))
    except BaseException:  # noqa: BLE001 - its traceback would be printed
        os._exit(1)


class _Pool:
    """The helpers, each at the end of two pipes that nobody else holds. So whoever waits
    for one that is gone gets an error, also in the middle of an answer. Nothing here is a
    semaphore: the walls around the film program refuse them.
    """

    def __init__(self, count: int, begin: Callable[..., None] | None, *args: Any) -> None:
        context = multiprocessing.get_context("spawn")
        self._threads = ThreadPoolExecutor(count, "helper")  # Each waits for one helper.
        self._pipes: deque[tuple[Connection, Connection]] = deque()
        self._helpers: list[Any] = []
        try:
            for _ in range(count):
                asks, ask = context.Pipe(duplex=False)
                answers, answer = context.Pipe(duplex=False)
                with asks, answer:
                    ends = asks, answer, begin, args
                    helper = context.Process(target=_help, args=ends, daemon=True)
                    helper.start()
                self._pipes.append((ask, answers))
                self._helpers.append(helper)
        except OSError:
            self.stop()
            raise

    def submit(self, work: Callable[..., Any], *args: Any) -> Future[Any]:
        """For whichever helper is free next."""
        return self._threads.submit(self._ask, work, args)

    def _ask(self, work: Callable[..., Any], args: tuple[Any, ...]) -> Any:
        ask, answers = self._pipes.popleft()  # A lost helper's are not put back.
        ask.send((work, args))
        told = answers.recv()
        self._pipes.append((ask, answers))
        return told

    def stop(self) -> None:
        """No helper is left when this returns, also none that hangs."""
        for helper in self._helpers:
            helper.kill()
        self._threads.shutdown(wait=False, cancel_futures=True)
        for helper in self._helpers:
            helper.join(_ASK)


class Crew:
    """A film's pictures in their order. `told` is what a helper measured in the last one.

    None: whoever follows the film measures the picture. It stays None once a helper was
    lost, took too long or has no finder of the whole rink. An error in reading a picture
    comes out only at that picture's turn. A finder on a chip or a card looks from here, for
    all helpers.
    """

    def __init__(
        self,
        film: Callable[[Room | None], Iterator[tuple[int, Image]]],
        small: tuple[int, int],
        colors: Palette | None,
        count: int,
        detector: Detector,
        reader: Numbers | None,
        up: Callable[[], bool] | None = None,
        posts: bool = False,  # Whether some of the people may turn out to be goal posts.
    ) -> None:
        self.told: Look | None = None
        self._small, self._colors, self._count = small, colors, count
        self._reader, self._detector, self._posts = reader, copy(detector), posts
        self._up = up  # Whether the search's time is up.
        self._late: Exception | None = None
        self._pool: _Pool | None = None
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
            if not _done(asked, 0) or (look := _result(asked)) is None:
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
                self._lose()
            else:
                image = kept[0]
                if self._last:
                    self._ask(kept)
                self._last.append(kept)
        self._waiting.append((pts, image))
        return True

    def _open(self) -> _Pool:
        shelf, reads = self._shelf, self._reader is not None
        args = shelf.memory, shelf.shape, self._small, self._colors, reads, self._posts
        self._pool = _Pool(self._count, _begin, *args)
        times.low("helpers", self._count)
        if self._reader:
            self._reader.helper, self._reader.beside = self._hand, self._count
        if self._detector.apart():
            self._finder = ThreadPoolExecutor(1, "finder")
        return self._pool

    def _ask(self, after: tuple[Image, int] | None) -> None:
        if self._lost:
            return
        (image, now), before = self._last[-1], self._last[0] if len(self._last) > 1 else None
        beside = before and before[1], after and after[1]

        def found() -> Future[Look | None] | None:
            seen = self._detector.rink(image)
            return None if seen is None else pool.submit(_look, now, *beside, seen)

        asked: Future[Any]
        try:
            pool = self._pool or self._open()
            if self._finder:
                asked = self._finder.submit(found)
            else:
                asked = pool.submit(_look, now, *beside, None)
        except (OSError, RuntimeError):  # No process, or no thread to wait for it.
            self._lose()
            return
        self._asked.append((asked, [one and one[0] for one in (before, (image, now), after)]))

    def _answer(self) -> Look | None:
        if self._lost:
            return None
        told = self._told(self._asked.popleft()[0])
        if told is None:
            return None
        for name, sha in told.ran.items():
            weights.opened(name, sha)
        chip.left(told.off)
        return told

    def _told(self, asked: Future[Any]) -> Any:
        """What a helper says. None: it is lost, or takes too long, and nobody helps on."""
        until = time.monotonic() + _LIMIT
        while not (done := _done(asked, _ASK)) and time.monotonic() < until:
            if self._up and self._up():
                break
        told = _result(asked) if done else None
        if told is None:
            self._lose()
        return told

    def _hand(self, crops: list[Crop]) -> None:
        """Eight sweaters at most, for whichever helper is free next."""
        if self._pool is None or self._reader is None:
            return
        try:
            asked = self._pool.submit(_read, [crop.cut for crop in crops])
        except RuntimeError:  # No thread to wait for it.
            self._lose()
            return
        for i, crop in enumerate(crops):
            crop.said = partial(self._said, asked, i, len(crops))

    def _said(self, asked: Future[Any], at: int, count: int) -> NDArray[np.float32] | None:
        rows, seconds, off = self._told(asked) or (None, 0.0, ())
        chip.left(off)
        if rows is None or self._reader is None:
            return None
        self._reader.took(seconds / count)
        return np.asarray(rows[at], np.float32)

    def _lose(self) -> None:
        """Whoever follows the film goes on alone, with the picture whose turn it is."""
        if not self._lost:
            times.low("helpers", 0)
            print("helpers_lost", file=sys.stderr)
            self.stop()

    def stop(self) -> None:
        """No helper is left when this returns."""
        self._lost = True
        if self._reader:
            self._reader.helper, self._reader.beside, self._reader.told = None, FINDERS, {}
        if self._pool:
            self._pool.stop()
        if self._finder:
            self._finder.shutdown(cancel_futures=True)
        self._finder = self._pool = None
        self._asked.clear()
        self._last.clear()
        self._shelf.close()


def _done(asked: Future[Any], seconds: float) -> bool:
    """After so long at most. With a finder apart, what it returns is the helper's look."""
    if asked.cancelled():
        return True  # `wait` would never say so.
    if not wait([asked], seconds).done:
        return False
    if asked.exception() or not isinstance(one := asked.result(), Future):
        return True
    return _done(one, seconds)


def _result(asked: Future[Any]) -> Any:
    try:
        one = asked.result()
        return one.result() if isinstance(one, Future) else one
    except Exception:  # noqa: BLE001 - whatever a helper met, the follower looks itself
        return None
