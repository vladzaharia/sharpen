"""The network that finds a body: from cut-outs to points, chances and ways.

Where its form for Apple's chip opens, it runs there, on the graphics in 32 bit, opened twice,
and several pieces of film are read at once. Everywhere else, and from the first look the chip
fails at, it is the same file on processors.
"""

from __future__ import annotations

import os
from collections import deque
from collections.abc import Iterable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from hashlib import sha256
from itertools import batched
from queue import SimpleQueue
from threading import Lock
from typing import TYPE_CHECKING, NamedTuple, NoReturn, Self

import numpy as np
import numpy.typing as npt
from processor.weights import Model, noted

from vision import chip
from vision.media import VisionError
from vision.record.bodies.cut import Cut

if TYPE_CHECKING:
    from onnxruntime import InferenceSession

type Floats = npt.NDArray[np.float32]

# The 24 points: the record's 14, right heel and toe, left heel and toe, nose, right
# and left ear, the stick's butt, heel and toe.
POINTS = 24
WAYS = 4  # The chest, the right skate, the left skate, the head.
_BATCH = 8  # The same ones together however many processors there are.
_TURNS = np.exp(1j * np.radians(np.arange(36) * 10.0))
# The chip stands still between two batches of one opening. A second one fills that time.
_OPENED = 2
# Pieces of film read beside each other on the chip, with the network opened once and twice.
# A fifth is no faster and takes all of the six processors that a job may have.
_AT_ONCE = (3, 4)
# The chip's form gives one row for a cut-out: its points, its ways, the stick's line.
_ROW = POINTS * 3


class Use(NamedTuple):
    """How a network is used, as `weights.json` says beside its hash."""

    side: int  # Its picture is this many points wide and high.
    seen: float  # A point or a way under this chance counts as not seen.
    line: float  # And the stick's line under this one.


def use_of(model: Model) -> Use:
    try:
        note = noted("bodies", model.sha)
        return Use(int(note["side"]), float(note["seen"]), float(note["line"]))
    except (OSError, ValueError, KeyError, TypeError):
        raise VisionError("invalid_model") from None


class Look(NamedTuple):
    path: int
    at: float
    points: Floats  # POINTS x 3: where on the canvas, and the chance of it.
    ways: Floats  # WAYS x 2: degrees from the way the camera looks at them, and how sure.
    line: float  # The chance that the stick lies between its butt and its heel.


class _NoChip(Exception):
    pass


def _no_chip() -> NoReturn:
    """What the chip calls for processors. They are opened here, not there."""
    raise _NoChip


def _open(model: Model) -> InferenceSession:
    """The one place that opens the network on processors: one thread a look."""
    # The image sets it too. It has to stand before the runtime is first loaded.
    os.environ["ORT_DISABLE_TELEMETRY"] = "1"
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 1  # There is a batch for each processor.
    options.inter_op_num_threads = 1
    # A fault is raised. Its printed text would stay in the kept log.
    options.log_severity_level = 4
    return ort.InferenceSession(model.data, options, providers=["CPUExecutionProvider"])


class Reader:
    """The opened network. Use it as `with Reader(model, side, processors) as reader`."""

    def __init__(self, model: Model, side: int, processors: int) -> None:
        if sha256(model.data).hexdigest() != model.sha:
            raise VisionError("invalid_model")
        self.model = model
        self.lock = Lock()  # Only one leaves the chip.
        self.session: InferenceSession | None = None
        # The openings that no batch is in. Each takes one at a time.
        self.chip: SimpleQueue[chip.Net] | None = SimpleQueue()
        self.processors = self._all = processors  # Batches at once.
        pieces = 1
        try:
            try:
                nets = chip.nets("bodies", model.sha, _no_chip, _OPENED)
                pieces = _AT_ONCE[len(nets) - 1]
                for net in nets:
                    self.chip.put(net)
            except _NoChip:
                self._leave_chip()
            # Some files open and fail only at their first look.
            self._read([Cut(0, 0, np.zeros((side, side, 3), np.uint8), np.eye(2, 3))])
        except Exception:  # noqa: BLE001 - whatever the runtime raises, the file is no use
            raise VisionError("invalid_model") from None
        self.at_once = pieces if self.chip else 1
        if self.chip:  # More batches would only wait before it.
            self.processors = min(processors, pieces)
        self.pool = ThreadPoolExecutor(processors)

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.pool.shutdown(cancel_futures=True)

    def _leave_chip(self) -> None:
        self.session = _open(self.model)
        self.chip = None
        self.processors = self._all

    def _answers(self, pictures: npt.NDArray[np.float32]) -> tuple[Floats, Floats, Floats]:
        """The points, the ways and the stick's line of one batch."""
        if free := self.chip:
            net = free.get()
            try:
                net.setInput(pictures)
                rows = net.forward()
                n = len(rows)
                points, ways, line = np.split(rows, (_ROW, _ROW + WAYS * 36), axis=1)
                return points.reshape(n, POINTS, 3), ways.reshape(n, WAYS, 36), line[:, 0]
            except _NoChip:
                with self.lock:
                    if self.chip:  # Another may have left it meanwhile.
                        self._leave_chip()
            finally:
                free.put(net)
        assert self.session
        points, ways, line = self.session.run(["points", "ways", "line"], {"cut": pictures})
        # The network's own file writes the line as a column.
        return points, ways, line.reshape(-1)

    def _read(self, cuts: Iterable[Cut]) -> list[Look]:
        cuts = list(cuts)
        pictures = np.stack([cut.picture for cut in cuts]).transpose(0, 3, 1, 2)
        said = self._answers(pictures.astype(np.float32))
        n = len(cuts)
        if [part.shape for part in said] != [(n, POINTS, 3), (n, WAYS, 36), (n,)]:
            raise VisionError("invalid_model")
        if not all(np.isfinite(part).all() for part in said):
            raise VisionError("invalid_model")
        looks = []
        for cut, point, way, line in zip(cuts, *said, strict=True):
            on = point[:, :2] @ cut.back[:, :2].T + cut.back[:, 2]
            mean = way @ _TURNS
            looks.append(
                Look(
                    cut.path,
                    cut.at,
                    np.column_stack((on, point[:, 2])).astype(np.float32),
                    np.column_stack((np.degrees(np.angle(mean)), np.abs(mean))).astype(np.float32),
                    float(line),
                )
            )
        return looks

    def read(self, cuts: Iterable[Cut]) -> Iterator[Look]:
        """Every cut-out read, in their order. A few batches wait in memory, never more."""
        waiting: deque[Future[list[Look]]] = deque()
        for batch in batched(cuts, _BATCH):
            waiting.append(self.pool.submit(self._read, batch))
            if len(waiting) > 2 * self.processors:
                yield from waiting.popleft().result()
        while waiting:
            yield from waiting.popleft().result()
