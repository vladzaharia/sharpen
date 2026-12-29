"""A new form of the number reader beside its ONNX file, on made-up cuts, on this chip.

Nothing is made of a film here. It runs inside the film program's walls: the form is opened
the way a film's would be (`chip.py`), and the ONNX file on processors.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import NDArray

from . import chip

_PART = "numbers"
_BATCHES = 8
_FAR = 0.03  # The most that any chance may differ.
_SURE = 0.5  # Where the ONNX file is at least this sure, the form must answer the same.
# At least this many sure answers are numbers, or the cuts have told nothing.
_DIGITS = 4


class Unfit(ValueError):
    """The form says something else than its network, or the cuts could not tell."""


def _cuts(shape: tuple[int, ...]) -> NDArray[np.float32]:
    """Made-up input, always the same: noise, shades, and blocky digits to be sure of."""
    random = np.random.default_rng(1)
    count, high, wide = _BATCHES * shape[0], shape[2], shape[3]
    # Which of seven strokes each digit has.
    strokes = (
        "abcdef",
        "bc",
        "abged",
        "abgcd",
        "fgbc",
        "afgcd",
        "afgedc",
        "abc",
        "abcdefg",
        "abfgcd",
    )
    at = {  # top, bottom, left, right of a stroke in a box of 60 x 36
        "a": (0, 8, 0, 36), "b": (0, 34, 28, 36), "c": (26, 60, 28, 36), "d": (52, 60, 0, 36),
        "e": (26, 60, 0, 8), "f": (0, 34, 0, 8), "g": (26, 34, 0, 36),
    }  # fmt: skip
    out = np.zeros((count, high, wide, 3), np.float32)
    for i in range(count):
        ground, ink = random.integers(0, 256, 3), random.integers(0, 256, 3)
        out[i] = ground
        if i % 4 == 0:
            out[i] = random.integers(0, 256, (high, wide, 3))
        elif i % 4 == 1:
            out[i] *= np.linspace(0.3, 1, wide, dtype=np.float32)[None, :, None]
        else:
            number = str(random.integers(1, 100))
            left = (wide - 36 * len(number) - 8 * (len(number) - 1)) // 2
            for n, digit in enumerate(number):
                for stroke in strokes[int(digit)]:
                    top, bottom, a, b = at[stroke]
                    x = left + 44 * n
                    out[i, 26 + top : 26 + bottom, x + a : x + b] = ink
        out[i] += random.normal(0, 6, (high, wide, 3))
    return np.clip(out, 0, 255).transpose(0, 3, 1, 2).astype(np.float32).copy()


def check(network: bytes, form: bytes) -> dict[str, Any]:
    """What was found, or `Unfit`. Both files have passed `processor.weights` or come by
    their hash. A form that does not open or answer raises as `chip.py` would leave it."""
    import onnxruntime as ort

    ort.disable_telemetry_events()
    session = ort.InferenceSession(network, providers=["CPUExecutionProvider"])
    spec = chip._FORMS[_PART]
    model = chip.within(chip._OPEN, lambda: chip._Model(spec, form))
    cuts = _cuts(spec.shape)
    far, same, sure, digits = 0.0, 0, 0, 0
    nothing = spec.width - 1  # The answer "nothing to read"; the others are numbers.
    for i in range(0, len(cuts), spec.shape[0]):
        batch = np.ascontiguousarray(cuts[i : i + spec.shape[0]])
        want = session.run(None, {spec.name: batch})[0]
        got = chip.within(chip._ANSWER, lambda batch=batch: model.read(batch))
        # `max` would pass over a NaN, so neither side may hold one.
        if not (np.isfinite(want).all() and ((got >= 0) & (got <= 1.001)).all()):
            raise Unfit("chances")
        far = max(far, float(np.abs(got - want).max()))
        high = want.max(axis=1) >= _SURE
        sure += int(high.sum())
        same += int((got.argmax(axis=1) == want.argmax(axis=1))[high].sum())
        digits += int((want.argmax(axis=1) != nothing)[high].sum())
    if digits < _DIGITS:
        raise Unfit(f"too few sure numbers: {digits}")
    if not far <= _FAR or same != sure:
        raise Unfit(f"answers differ: {far:.5f}, {same} of {sure}")
    return {"cuts": len(cuts), "far": round(far, 5), "sure": sure, "same": same, "digits": digits}
