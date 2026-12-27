"""The small networks on Apple's chip, where there is one.

ONNX Runtime cannot plan the number reader there. So each network has a second form,
Core ML's own, made in one fixed size and compiled beforehand. It is tied by hash to the
ONNX file it was made from, and a new ONNX file runs on processors until its form is made.
"""

from __future__ import annotations

import ctypes
import io
import os
import platform
import sys
import tempfile
import zipfile
from collections.abc import Callable, Generator, Iterable
from concurrent.futures import ThreadPoolExecutor
from ctypes import c_long, c_void_p
from functools import cache
from hashlib import sha256
from pathlib import Path
from typing import Any, NamedTuple, Protocol

import numpy as np
from numpy.typing import NDArray

# Clips are cut and stills drawn so many at a time there. Three were hardly slower, one much.
_TOGETHER = 5
HERE = sys.platform == "darwin" and platform.machine() == "arm64"
# Core ML's own numbers for where a network may run and for the kinds of value.
_GRAPHICS, _NEURAL = 1, 3
_FLOAT32 = 65568
_KINDS = {65552: np.float16, _FLOAT32: np.float32}


class Net(Protocol):
    """What the readers ask of a network, on processors or on the chip."""

    def setInput(self, blob: Any, /) -> None: ...
    def forward(self) -> Any: ...


class _Form(NamedTuple):
    sha: str  # Of the file `<sha>.coreml` beside the weights: the compiled folder, zipped.
    size: int
    units: int
    name: str  # The network's one input.
    shape: tuple[int, ...]  # Always this many at once.
    width: int  # Values it gives for each.


# By the hash of the ONNX file.
_FORMS = {
    "8952803cf6f344048a2d4b4950da86bcfcac4c07297054a3b639f704b77ce232": _Form(
        "f25124c81afd151cf6840d80eb6c4b674579d51d91b7b275faad26e796da6d24",
        563_745,
        _NEURAL,
        "input",
        (8, 3, 112, 128),
        101,
    ),
    "1eecce6077ba547a7fbfb4548873f9f2427d7b94ee8dc9e1d1de67f06bb352f9": _Form(
        "1a937e02f6d59ea46ac0ee19b006fc9f6faf35805ae78600f2982edb24794783",
        15_807_937,
        _GRAPHICS,
        "input",
        (8, 3, 112, 128),
        101,
    ),
    "1f1533eb471dcb902494e23f2fa888dc9e4776ab3030e66e379beff90559962f": _Form(
        "38c1325a97ed1ac90af959c5b2529f236ebaec28d234bdb8c0e68d150ed0b617",
        1_463_203,
        _NEURAL,
        "cloth",
        (16, 1, 56, 64),
        76,
    ),
}


class _Failed(Exception):
    pass


@cache
def _objc() -> ctypes.CDLL:
    lib = ctypes.CDLL("/usr/lib/libobjc.A.dylib")
    ctypes.CDLL("/System/Library/Frameworks/CoreML.framework/CoreML")
    lib.objc_getClass.restype = lib.sel_registerName.restype = c_void_p
    lib.objc_getClass.argtypes = lib.sel_registerName.argtypes = [ctypes.c_char_p]
    lib.objc_autoreleasePoolPush.restype = c_void_p
    lib.objc_autoreleasePoolPop.argtypes = [c_void_p]
    return lib


def _tell(to: str | int, message: str, *given: Any, gives: Any = c_void_p) -> Any:
    """One Objective-C message. Every value given has its C type; a text is a class."""
    lib = _objc()
    whom = lib.objc_getClass(to.encode()) if isinstance(to, str) else to
    if not whom:
        raise _Failed
    send = ctypes.CFUNCTYPE(gives, c_void_p, c_void_p, *map(type, given))(
        ctypes.cast(lib.objc_msgSend, c_void_p).value or 0
    )
    return send(whom, lib.sel_registerName(message.encode()), *given)


def _made(to: str | int, message: str, *given: Any) -> int:
    """A message that gives an object, or nothing when it failed."""
    if not (made := _tell(to, message, *given)):
        raise _Failed
    return int(made)


def _text(text: str) -> c_void_p:
    return c_void_p(_made("NSString", "stringWithUTF8String:", ctypes.c_char_p(os.fsencode(text))))


def _whole(numbers: tuple[int, ...]) -> c_void_p:
    row = _made("NSMutableArray", "array")
    for number in numbers:
        value = _made("NSNumber", "numberWithLong:", c_long(number))
        _tell(row, "addObject:", c_void_p(value), gives=None)
    return c_void_p(row)


def _numbers(row: int) -> tuple[int, ...]:
    return tuple(
        _tell(_made(row, "objectAtIndex:", c_long(i)), "longValue", gives=c_long)
        for i in range(_tell(row, "count", gives=c_long))
    )


class _Model:
    """One opened form."""

    def __init__(self, form: _Form, data: bytes) -> None:
        self._form = form
        lib = _objc()
        pool = lib.objc_autoreleasePoolPush()
        try:
            with tempfile.TemporaryDirectory(suffix=".mlmodelc") as folder:
                with zipfile.ZipFile(io.BytesIO(data)) as packed:
                    packed.extractall(folder)
                where = _made("NSURL", "fileURLWithPath:", _text(folder))
                how = _made(_made("MLModelConfiguration", "new"), "autorelease")
                _tell(how, "setComputeUnits:", c_long(form.units), gives=None)
                model = _made(
                    "MLModel",
                    "modelWithContentsOfURL:configuration:error:",
                    c_void_p(where),
                    c_void_p(how),
                    c_void_p(),
                )
                # Kept for as long as this process: a job opens each once.
                self._model = _made(model, "retain")
                # Some files open and fail only at their first look. Let that one be blank.
                self.read(np.zeros(form.shape, np.float32))
        finally:
            lib.objc_autoreleasePoolPop(pool)

    def read(self, batch: NDArray[np.float32]) -> NDArray[np.float32]:
        """One whole batch, of the form's own size."""
        form = self._form
        lib = _objc()
        pool = lib.objc_autoreleasePoolPush()
        try:
            strides = tuple(step // batch.itemsize for step in batch.strides)
            cells = _made(
                _made(
                    _made("MLMultiArray", "alloc"),
                    "initWithDataPointer:shape:dataType:strides:deallocator:error:",
                    c_void_p(batch.ctypes.data),
                    _whole(batch.shape),
                    c_long(_FLOAT32),
                    _whole(strides),
                    c_void_p(),
                    c_void_p(),
                ),
                "autorelease",
            )
            named = _made(
                "NSDictionary",
                "dictionaryWithObject:forKey:",
                c_void_p(cells),
                _text(form.name),
            )
            given = _made(
                _made(
                    _made("MLDictionaryFeatureProvider", "alloc"),
                    "initWithDictionary:error:",
                    c_void_p(named),
                    c_void_p(),
                ),
                "autorelease",
            )
            said = _made(self._model, "predictionFromFeatures:error:", c_void_p(given), c_void_p())
            name = _made(_made(said, "featureNames"), "anyObject")
            value = _made(said, "featureValueForName:", c_void_p(name))
            return _copied(_made(value, "multiArrayValue"), (form.shape[0], form.width))
        finally:
            lib.objc_autoreleasePoolPop(pool)


def _copied(cells: int, shape: tuple[int, int]) -> NDArray[np.float32]:
    kind = _KINDS.get(_tell(cells, "dataType", gives=c_long))
    if kind is None or _numbers(_made(cells, "shape")) != shape:
        raise _Failed
    # The chip may leave room after each row.
    size = np.dtype(kind).itemsize
    strides = tuple(step * size for step in _numbers(_made(cells, "strides")))
    span = sum((n - 1) * step for n, step in zip(shape, strides, strict=True)) + size
    data = (ctypes.c_char * span).from_address(_made(cells, "dataPointer"))
    out = np.ndarray(shape, kind, data, strides=strides).astype(np.float32)
    if not np.isfinite(out).all():
        raise _Failed
    return out


class _Chip:
    """The form for as long as it answers, then the same network on processors."""

    def __init__(self, model: _Model, form: _Form, processors: Callable[[], Net]) -> None:
        self._model: _Model | None = model
        self._form, self._processors = form, processors
        self._net: Net | None = None
        self._given = np.zeros(form.shape, np.float32)

    def setInput(self, blob: NDArray[np.float32], /) -> None:
        self._given = blob

    def forward(self) -> NDArray[np.float32]:
        if self._model:
            try:
                return self._read(self._model)
            except _Failed:
                self._model = None
        if self._net is None:
            self._net = self._processors()
        self._net.setInput(self._given)
        return np.asarray(self._net.forward(), np.float32)

    def _read(self, model: _Model) -> NDArray[np.float32]:
        most = self._form.shape[0]
        out = []
        for i in range(0, len(self._given), most):
            part = self._given[i : i + most]
            batch = np.zeros(self._form.shape, np.float32)
            batch[: len(part)] = part
            out.append(model.read(batch)[: len(part)])
        return np.concatenate(out)


def each[Given, Made](make: Callable[[Given], Made], given: Iterable[Given]) -> Generator[Made]:
    """`make` of each, in order: here several at a time, elsewhere one when it is asked for.
    Closed early, it starts no more and waits for those that run.
    """
    if not HERE:
        yield from map(make, given)
        return
    pool = ThreadPoolExecutor(_TOGETHER)
    try:
        yield from pool.map(make, given)
    finally:
        pool.shutdown(cancel_futures=True)


def net(sha: str, processors: Callable[[], Net]) -> Net:
    """The network of this ONNX file on the chip, or what `processors` opens."""
    form, folder = _FORMS.get(sha), os.environ.get("HONE_MODELS")
    if HERE and form and folder:
        try:
            with (Path(folder) / f"{form.sha}.coreml").open("rb") as file:
                data = file.read(form.size + 1)
            # Opened from the bytes that were checked, never read a second time.
            if sha256(data).hexdigest() == form.sha:
                return _Chip(_Model(form, data), form, processors)
        except (OSError, _Failed):
            pass
    return processors()
