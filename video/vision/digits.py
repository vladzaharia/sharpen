"""Per-box jersey guesses for replay. No thresholding or identity assignment."""

from __future__ import annotations

from dataclasses import dataclass
from functools import partial
from hashlib import sha256
from pathlib import Path

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from . import chip
from .detection import Box
from .media import Image


@dataclass(frozen=True, slots=True)
class Guess:
    number: int
    left: float
    right: float
    ink: float
    dark: bool
    x: float
    y: float


def _band(native: Image, box: Box) -> Image:
    x, y, w, h = box
    if (
        any(type(v) is not int for v in box)
        or not 0 <= x < x + w <= native.shape[1]
        or not 0 <= y < y + h <= native.shape[0]
    ):
        raise ValueError("Expected a complete native box")

    # Keep the training crop centered even when the band extends off either edge.
    width = max(24, int(0.56 * h))
    left = x + (w - width) // 2
    top = y + round(0.066 * h)
    bottom = y + round(0.545 * h)
    view: cv.typing.MatLike = native[top:bottom, max(0, left) : left + width]
    if view.shape[1] != width:
        view = cv.copyMakeBorder(
            view,
            0,
            0,
            max(0, -left),
            max(0, left + width - native.shape[1]),
            cv.BORDER_REPLICATE,
        )
    gray = cv.cvtColor(view, cv.COLOR_BGR2GRAY)
    interpolation = cv.INTER_AREA if width >= 64 else cv.INTER_LINEAR
    resized = cv.resize(gray, (64, 56), interpolation=interpolation)
    return np.asarray(resized, dtype=np.uint8)


def _softmax(values: NDArray[np.float32]) -> NDArray[np.float32]:
    weights = np.exp(values - values.max(axis=1, keepdims=True))
    return np.asarray(weights / weights.sum(axis=1, keepdims=True), dtype=np.float32)


def _combine(outputs: NDArray[np.float32]) -> NDArray[np.float32]:
    # Three independently trained print readers share the normalized crop.
    # The last also predicts an absent tens digit. A lone visible digit can
    # be half of a folded number, so it competes with both ink classes.
    block, flex, bend = outputs[:, :25], outputs[:, 25:50], outputs[:, 50:].copy()
    with np.errstate(over="ignore"):
        missing = bend[:, 25] - bend[:, :10].max(axis=1)
        bend[:, 20] = np.maximum(bend[:, 20], bend[:, 21:23].max(axis=1) + missing * 0.72)
        combined = 0.35 * block + 0.25 * flex + 0.40 * bend[:, :25]
    if not np.isfinite(combined).all():
        raise ValueError("Invalid jersey scores")
    return np.asarray(combined, dtype=np.float32)


def _score(logits: NDArray[np.float32]) -> list[Guess]:
    with np.errstate(over="ignore"):
        left = _softmax(logits[:, :10])
        right = _softmax(logits[:, 10:20])
        # Background competes with both polarities but cannot win the ink score.
        ink = _softmax(logits[:, 20:23])
        xy = logits[:, 23:25] * 7 + 26
    if not np.isfinite(xy).all():
        raise ValueError("Invalid jersey coordinates")
    numbers = 10 * left.argmax(1) + right.argmax(1)
    return [
        Guess(
            int(numbers[i]),
            float(left[i].max()),
            float(right[i].max()),
            float(ink[i, 1:].max()),
            bool(ink[i, 2] > ink[i, 1]),
            float(xy[i, 0]),
            float(xy[i, 1]),
        )
        for i in range(len(logits))
    ]


def _opened(model: bytes) -> cv.dnn.Net:
    # Give OpenCV the exact bytes we verified, never a second read by path.
    # For bytes OpenCV 5.0 takes its new engine, whichever one is asked for.
    net = cv.dnn.readNetFromONNX(np.frombuffer(model, dtype=np.uint8), cv.dnn.ENGINE_CLASSIC)
    if net.empty():
        raise ValueError("Invalid jersey model")
    net.enableWinograd(True)
    return net


class Reader:
    """Load the bundled model once. A call returns guesses in native box order."""

    __slots__ = ("_net",)

    def __init__(self, digest: str) -> None:
        try:
            model = Path(__file__).with_name("digits.onnx").read_bytes()
            if not model or sha256(model).hexdigest() != digest:
                raise ValueError("Invalid jersey model")
            self._net = chip.net(digest, partial(_opened, model))
            # The importer defers input and output shape checks until the first forward.
            self._forward(np.zeros((1, 56, 64), np.uint8))
        except (OSError, cv.error):
            raise ValueError("Invalid jersey model") from None

    def _forward(self, batch: Image) -> NDArray[np.float32]:
        try:
            self._net.setInput((batch[:, None].astype(np.float32) - 110) / 56.0)
            logits = self._net.forward()
        except cv.error:
            raise ValueError("Jersey inference failed") from None
        if (
            not isinstance(logits, np.ndarray)
            or logits.dtype != np.float32
            or logits.shape != (len(batch), 76)
            or not np.isfinite(logits).all()
        ):
            raise ValueError("Invalid jersey output")
        return _combine(np.asarray(logits, dtype=np.float32))

    def predict(self, native: Image, boxes: list[Box]) -> list[Guess]:
        if len(boxes) > 48:
            raise ValueError("Too many jersey boxes")
        if not boxes:
            return []
        if native.ndim != 3 or native.shape[2] != 3 or native.dtype != np.uint8:
            raise ValueError("Expected an 8-bit BGR frame")
        batch = np.stack([_band(native, box) for box in boxes])
        return _score(self._forward(batch))
