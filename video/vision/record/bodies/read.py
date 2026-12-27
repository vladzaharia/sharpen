"""The network that finds a body: from cut-outs to points, chances and ways."""

from __future__ import annotations

import os
from collections import deque
from collections.abc import Iterable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from hashlib import sha256
from itertools import batched
from typing import TYPE_CHECKING, NamedTuple, Self

import numpy as np
import numpy.typing as npt
from processor.weights import Model, noted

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


class Use(NamedTuple):
    """How a network is used, as `weights.json` says beside its hash."""

    side: int  # Its picture is this many points wide and high.
    seen: float  # A point or a way under this chance counts as not seen.


def use_of(model: Model) -> Use:
    try:
        note = noted("bodies", model.sha)
        return Use(int(note["side"]), float(note["seen"]))
    except (OSError, ValueError, KeyError, TypeError):
        raise VisionError("invalid_model") from None


class Look(NamedTuple):
    path: int
    at: float
    points: Floats  # POINTS x 3: where on the canvas, and the chance of it.
    ways: Floats  # WAYS x 2: degrees from the way the camera looks at them, and how sure.


def _open(model: Model) -> InferenceSession:
    """The one place that opens the network: on the processor, one thread a look.

    A graphics card or a chip would be asked for here.
    """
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
        try:
            self.session = _open(model)
            # Some files open and fail only at their first look.
            self._read([Cut(0, 0, np.zeros((side, side, 3), np.uint8), np.eye(2, 3))])
        except Exception:  # noqa: BLE001 - whatever the runtime raises, the file is no use
            raise VisionError("invalid_model") from None
        self.processors = processors
        self.pool = ThreadPoolExecutor(processors)

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.pool.shutdown(cancel_futures=True)

    def _read(self, cuts: Iterable[Cut]) -> list[Look]:
        cuts = list(cuts)
        pictures = np.stack([cut.picture for cut in cuts]).transpose(0, 3, 1, 2)
        points, ways = self.session.run(["points", "ways"], {"cut": pictures.astype(np.float32)})
        n = len(cuts)
        if points.shape != (n, POINTS, 3) or ways.shape != (n, WAYS, 36):
            raise VisionError("invalid_model")
        if not (np.isfinite(points).all() and np.isfinite(ways).all()):
            raise VisionError("invalid_model")
        looks = []
        for cut, point, way in zip(cuts, points, ways, strict=True):
            on = point[:, :2] @ cut.back[:, :2].T + cut.back[:, 2]
            mean = way @ _TURNS
            looks.append(
                Look(
                    cut.path,
                    cut.at,
                    np.column_stack((on, point[:, 2])).astype(np.float32),
                    np.column_stack((np.degrees(np.angle(mean)), np.abs(mean))).astype(np.float32),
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
