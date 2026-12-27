"""Private, chronological routing pictures from the existing, restricted scan."""

from __future__ import annotations

import tempfile
from collections.abc import Callable, Iterator
from dataclasses import dataclass, replace
from itertools import pairwise
from os import SEEK_END
from pathlib import Path
from threading import Lock
from typing import TYPE_CHECKING
from weakref import finalize

import cv2 as cv

from .media import MAX_FEED_MS, US, Image, Source, VisionError
from .screen_view import action_views

if TYPE_CHECKING:
    from .tracking import Sample

# 32 images at up to 24 x 13 patches leave room for the routing prompt.
MAX_SIZE = 672, 364
_SECONDS = 8
_CELL_US = _SECONDS * US
_MAX_STEP_US = 375_000  # At the normal 5 Hz scan this misses almost two steps.
_MAX_BYTES = 1024**3
_Rank = tuple[bool, bool, bool, int]


@dataclass(frozen=True, slots=True)
class Still:
    at_us: int
    source: int
    angle: str
    jpeg: bytes
    action: bytes | None = None


@dataclass(frozen=True, slots=True)
class Window:
    index: int
    stills: tuple[Still, ...]
    protect: bool


@dataclass(frozen=True, slots=True)
class _Picture:
    at_us: int
    rank: _Rank
    source: int
    angle: str
    offset: int
    size: int
    action_size: int


class Frames:
    """One job's anonymous scratch file. Only accepted sources can contribute."""

    def __init__(self, root: Path, seconds: int, provider_start: int | None = None) -> None:
        if type(seconds) is not int or not 0 < seconds <= MAX_FEED_MS // 1000:
            raise VisionError("invalid_options")
        self.seconds = seconds
        self.provider_start = provider_start
        # The file spans collection and both readers. close() releases it
        # before clip rendering, with a finalizer for abandoned jobs.
        self._file = tempfile.TemporaryFile(dir=root)  # noqa: SIM115
        self._close = finalize(self, self._file.close)
        self._pictures: dict[int, _Picture] = {}
        self._protected: set[int] = set()
        self._lock = Lock()  # Of the file: it is read for the ranking while the search writes.
        self._settled = 0
        self.final: list[int] = []  # Cells with pictures that stay as they are, not yet taken.
        self.asked = 0  # Pictures, one a second, whose ranking is answered.
        # Called at every look of the search, which waits for it.
        self.looked: Callable[[], None] = lambda: None

    def close(self) -> None:
        self._close()

    def times(self) -> tuple[int, ...]:
        """Exact accepted game timestamps in delivery order, without reading pixels."""
        return tuple(self._pictures[second].at_us for second in sorted(self._pictures))

    def settle(self, cell: int) -> None:
        """No camera changes anything before `cell` any more."""
        for index in range(self._settled, cell):
            first = index * _SECONDS
            if any(second in self._pictures for second in range(first, first + _SECONDS)):
                self.final.append(index)
        self._settled = max(self._settled, cell)

    def windows(self, begin: int = 0, stop: int | None = None) -> Iterator[Window]:
        """Read a window at a time. Missing time never renumbers a cell."""
        for first in range(0, self.seconds, _SECONDS)[begin:stop]:
            index = first // _SECONDS
            stills = []
            for second in range(first, first + _SECONDS):
                picture = self._pictures.get(second)
                if picture is None:
                    continue
                with self._lock:
                    self._file.seek(picture.offset)
                    jpeg = self._file.read(picture.size)
                    action = self._file.read(picture.action_size)
                if len(jpeg) != picture.size or len(action) != picture.action_size:
                    raise VisionError("media_io", picture.source)
                stills.append(
                    Still(picture.at_us, picture.source, picture.angle, jpeg, action or None)
                )
            if stills:
                if len({s.source for s in stills}) > 1 or not all(s.action for s in stills):
                    stills = [replace(s, action=None) for s in stills]
                protect = (
                    index in self._protected
                    or len(stills) < _SECONDS
                    or len({s.source for s in stills}) != 1
                    or stills[0].angle != "rink"
                )
                yield Window(index, tuple(stills), protect)


class Capture:
    """Stage one source until the whole-feed visual duplicate check has passed.

    Once it is `alone`, surely no copy, its cells are given on as they are done, up to
    `rest_us`: from there on a camera still to be searched can change them.
    """

    def __init__(
        self, frames: Frames, src: Source, priority: tuple[bool, bool], rest_us: int = 0
    ) -> None:
        self.frames = frames
        self.src = src
        self.rank = (src.angle != "rink", *priority, src.index)
        self.rest = rest_us // _CELL_US
        self.alone = False
        self.start = self._size()
        self.pictures: dict[int, _Picture] = {}
        self.protected: set[int] = set()
        self.last: int | None = None
        self.best: tuple[int, Image] | None = None
        self.pending: list[tuple[int, Image]] = []
        self.unstable: set[int] = set()

    def _size(self) -> int:
        with self.frames._lock:
            return self.frames._file.seek(0, SEEK_END)

    def _flush(self) -> None:
        if self.best is None:
            return
        self.pending.append(self.best)
        self.best = None

    def _write(self) -> None:
        if not self.pending:
            return
        action = None
        src = self.src
        # Leave space for the wide timeline. The crop is an optional
        # alternative view of exactly the same pictures, never another call.
        left = _MAX_BYTES - self._size()
        available = left - (self.frames.seconds - len(self.pictures)) * 74_000
        if (
            src.angle == "rink"
            and src.panorama
            and src.panorama.projected
            and self.pending[0][0] // _CELL_US not in self.unstable
            and available > 0
            and all(0 < b[0] - a[0] <= 1_500_000 for a, b in pairwise(self.pending))
        ):
            action = action_views([im for _, im in self.pending])
            if action and sum(map(len, action)) > available:
                action = None
        for i, (at, image) in enumerate(self.pending):
            self._save(at, image, action[i] if action else b"")
        self.pending.clear()

    def _save(self, at_us: int, image: Image, action: bytes) -> None:
        h, w = image.shape[:2]
        scale = min(1.0, MAX_SIZE[0] / w, MAX_SIZE[1] / h)
        size = max(1, round(w * scale)), max(1, round(h * scale))
        wide = cv.resize(image, size, interpolation=cv.INTER_AREA)
        ok, jpeg = cv.imencode(".jpg", wide, [cv.IMWRITE_JPEG_QUALITY, 92])
        if not ok or not jpeg.size:
            raise VisionError("vision_failed", self.src.index)
        with self.frames._lock:
            file = self.frames._file
            offset = file.seek(0, SEEK_END)
            if offset + jpeg.size + len(action) > _MAX_BYTES:
                raise VisionError("output_limit", self.src.index)
            file.write(jpeg.tobytes())
            file.write(action)
        self.pictures[at_us // US] = _Picture(
            at_us, self.rank, self.src.index, self.src.angle, offset, jpeg.size, len(action)
        )

    def add(
        self,
        sample: Sample,
        image: Image,
        camera: tuple[float, float],
        *,
        ambiguous: bool = False,
    ) -> None:
        # decode has paired these pixels with a checked native PTS. Keep the
        # half-open native and microsecond bounds, even at rounded game edges.
        src = self.src
        window = src.window
        at = src.measured_us(sample.pts)
        if (
            window is None
            or not window.first <= sample.pts - src.origin < window.stop
            or not 0 <= at < min(window.end_us, self.frames.seconds * US)
        ):
            return
        second = at // US
        index = second // _SECONDS
        if self.last is not None and second != self.last // US:
            self._flush()

        # A pause can straddle a cell boundary yet leave one real picture
        # on each side in adjacent seconds. Neither cell is continuous.
        if self.last is not None and (sample.cut or at - self.last > _MAX_STEP_US):
            self.protected.add(self.last // _CELL_US)
            self.protected.add(index)
            self.unstable.update((self.last // _CELL_US, index))
        if abs(camera[0]) >= src.width * 0.02 or abs(camera[1]) >= src.height * 0.02:
            self.unstable.add(index)
        if self.pending and self.pending[0][0] // _CELL_US != index:
            self._write()
        if self.alone and self.last is not None and index > self.last // _CELL_US:
            self._give(index)

        # Veto a reset on *any* accepted angle, including activity between
        # JPEGs. A cut, missed cadence, fast pan, moving puck candidate or
        # a skater moving >= 1/5 body height per scan is enough. Quiet needs
        # three linked players, links for >= 3/4 of detections and no
        # unresolved match. These are vetoes only, never hockey observations.
        players, links = len(sample.players), len(sample.movement)
        if (
            sample.cut
            or ambiguous
            or sample.pucks
            or players < 3
            or (self.last is not None and (links < 3 or links * 4 < players * 3))
            or max(sample.movement.values(), default=0.0) >= 0.20
            or abs(camera[0]) >= src.width * 0.02
            or abs(camera[1]) >= src.height * 0.02
            or (self.last is None and at % _CELL_US > _MAX_STEP_US)
        ):
            self.protected.add(index)
        self.last = at

        prior = self.frames._pictures.get(second)
        if prior is not None and prior.rank <= self.rank:
            return
        center = second * US + US // 2
        # Scans arrive in strict PTS order. On a tie keep the earlier exposure.
        if self.best is not None and abs(self.best[0] - center) <= abs(at - center):
            return
        self.best = at, image.copy()

    def discard(self) -> None:
        with self.frames._lock:
            self.frames._file.truncate(self.start)

    def accept(self) -> None:
        self._flush()
        self._write()
        if self.last is not None and self.last % _CELL_US < _CELL_US - _MAX_STEP_US:
            self.protected.add(self.last // _CELL_US)
        self._give(self.rest)

    def _give(self, cell: int) -> None:
        """What is written counts, and this source is done with every cell before `cell`."""
        self.frames._pictures.update(self.pictures)
        self.frames._protected.update(self.protected)
        self.frames.settle(min(cell, self.rest))
