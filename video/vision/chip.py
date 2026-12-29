"""The small networks on Apple's chip, where there is one.

ONNX Runtime cannot plan the number reader there. So each network has a second form,
Core ML's own, made in one fixed size and compiled beforehand. It is tied by hash to the
ONNX file it was made from (`weights.form_of`), and an ONNX file without one runs on
processors.
"""

from __future__ import annotations

import ctypes
import io
import os
import platform
import sys
import tempfile
import threading
import zipfile
from collections import deque
from collections.abc import Callable, Generator, Iterable, Mapping
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from ctypes import c_long, c_void_p
from functools import cache, partial
from hashlib import sha256
from itertools import islice
from pathlib import Path
from time import monotonic
from typing import Any, NamedTuple, Protocol

import numpy as np
from numpy.typing import NDArray
from processor import weights

from . import times

HERE = sys.platform == "darwin" and platform.machine() == "arm64"
_MOST = 6


def cpus() -> int:
    """How many processors one step of a job may keep busy. The machine with the chip is
    somebody's own and does other things too."""
    count = getattr(os, "process_cpu_count", os.cpu_count)() or 1
    return min(_MOST, count) if HERE else count


# Clips are cut and stills drawn so many at a time. On ten processors and more three were
# hardly slower than five, one much. Each movie keeps two processors busy.
TOGETHER = max(1, cpus() // 2) if HERE else 1
# Seconds that opening all forms together and one answer may take in a process. The puck
# finders' process has the same, while the others open. Behind walls that forbid Apple's own
# cache an opening takes eleven on a quiet machine. A helper's first look has sixty in all:
# this and three answers that hang still fit.
_OPEN, _ANSWER = 28.0, 10.0
# Core ML's own numbers for where a network may run and for the kinds of value.
_GRAPHICS, _NEURAL = 1, 3
_FLOAT32 = 65568
_KINDS = {65552: np.float16, _FLOAT32: np.float32}


class Net(Protocol):
    """What the readers ask of a network, on processors or on the chip."""

    def setInput(self, blob: Any, /) -> None: ...
    def forward(self) -> Any: ...


class _Form(NamedTuple):
    units: int
    name: str  # The network's one input.
    shape: tuple[int, ...]  # Always this many at once.
    width: int  # Values it gives for each.
    chances: bool  # They are chances. If not, any number.


_CUTS = (8, 3, 112, 128)
# By part of `weights.json`: every network of a part has a form of the same shape.
_FORMS = {
    "numbers-first": _Form(_NEURAL, "input", _CUTS, 101, True),
    "numbers": _Form(_GRAPHICS, "input", _CUTS, 101, True),
    "ink": _Form(_NEURAL, "cloth", (16, 1, 56, 64), 76, False),
    # Its answer is one row for a cut-out: the points, the ways, the stick's line.
    "bodies": _Form(_GRAPHICS, "cut", (8, 3, 256, 256), 24 * 3 + 4 * 36 + 1, False),
}


class _Failed(Exception):
    pass


_spent = 0.0  # Seconds that this process has been opening forms.
# The ONNX files that this job ran on processors although there is a chip, here or in a helper.
_off: set[str] = set()


def off() -> frozenset[str]:
    return frozenset(_off)


def left(shas: Iterable[str]) -> None:
    """These run on processors from now on, or not at all. The log names each of them once,
    and the job's line of times says how many."""
    new = sorted(set(shas) - _off)
    _off.update(new)
    if HERE:
        times.put("off_chip", len(_off))
        for sha in new:
            print(f"network_off_chip {weights.part(sha)}", file=sys.stderr)


def ran(nets: Mapping[str, str]) -> dict[str, bool]:
    """For a record's head: whether each network that ran, and has a form here, did so in its
    form to the end. None on another machine."""
    return {
        part: sha not in _off
        for part, sha in nets.items()
        if HERE and part in _FORMS and weights.SHA.fullmatch(sha)
    }


def forget() -> None:
    """Before each job."""
    global _spent
    _spent = 0.0
    _off.clear()
    _model.cache_clear()
    _graphics.cache_clear()


def within[Made](seconds: float, work: Callable[[], Made]) -> Made:
    """What `work` gives. A library's call that hangs cannot be stopped, only left behind."""
    done: list[Made] = []
    failed: list[Exception] = []

    def call() -> None:
        try:
            done.append(work())
        except Exception as error:  # noqa: BLE001 - raised again by the caller
            failed.append(error)

    thread = threading.Thread(target=call, daemon=True)
    thread.start()
    thread.join(seconds)
    if failed:
        raise failed[0]
    if not done:
        raise TimeoutError
    return done[0]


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
    """One Objective-C message. Every value given has its C type; a text is a class.

    An Objective-C exception would end this process, and nothing here can catch one. Every
    file is checked by its hash and every question has its one shape, so none is expected.
    The search asks for ink at every look, too often to go through another process.
    """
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


@cache
def _graphics() -> bool:
    """Whether Metal gives this process its graphics chip. Without it Core ML runs a form on
    processors and says nothing, and no form was tried there: none is opened then.

    All devices are asked for, not the system's default one: that needs no window server,
    which the film's user does not have."""
    metal = ctypes.CDLL("/System/Library/Frameworks/Metal.framework/Metal")
    metal.MTLCopyAllDevices.restype = c_void_p
    devices = metal.MTLCopyAllDevices()
    if devices and _tell(devices, "count", gives=c_long):
        return True
    print("graphics_refused", file=sys.stderr)
    return False


# A form is unpacked only as it is packed (teach/form.py): stored, so a small file cannot fill the
# disk. The forms online hold 5 members and at most 20 MB.
_MEMBERS = 20
_UNPACKED = 100_000_000


class _Model:
    """One opened form. Core ML wants one question at a time."""

    def __init__(self, form: _Form, data: bytes) -> None:
        if not _graphics():
            raise _Failed
        self._form, self._lock = form, threading.Lock()
        lib = _objc()
        pool = lib.objc_autoreleasePoolPush()
        try:
            with tempfile.TemporaryDirectory(suffix=".mlmodelc") as folder:
                with zipfile.ZipFile(io.BytesIO(data)) as packed:
                    members = packed.infolist()
                    if (
                        len(members) > _MEMBERS
                        or sum(member.file_size for member in members) > _UNPACKED
                        or any(member.compress_type != zipfile.ZIP_STORED for member in members)
                    ):
                        raise _Failed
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
                # Kept for as long as this process, which has one job and opens few.
                self._model = _made(model, "retain")
                # Some files open and fail only at their first look. Let that one be blank.
                self.read(np.zeros(form.shape, np.float32))
        finally:
            lib.objc_autoreleasePoolPop(pool)

    def read(self, batch: NDArray[np.float32]) -> NDArray[np.float32]:
        """One whole batch, of the form's own size."""
        with self._lock:
            return self._read(batch)

    def _read(self, batch: NDArray[np.float32]) -> NDArray[np.float32]:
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
            return _copied(_made(value, "multiArrayValue"), form)
        finally:
            lib.objc_autoreleasePoolPop(pool)


def _copied(cells: int, form: _Form) -> NDArray[np.float32]:
    shape = form.shape[0], form.width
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

    def __init__(self, part: str, sha: str, model: _Model, processors: Callable[[], Net]) -> None:
        self._form, self._sha = _FORMS[part], sha
        self._model, self._processors = model, processors
        self._net: Net | None = None
        self._given = np.zeros(self._form.shape, np.float32)

    def setInput(self, blob: NDArray[np.float32], /) -> None:
        self._given = blob

    def forward(self) -> NDArray[np.float32]:
        if self._sha not in _off:
            try:
                return self._read()
            except (_Failed, TimeoutError):
                left([self._sha])
        if self._net is None:
            self._net = self._processors()
        self._net.setInput(self._given)
        return np.asarray(self._net.forward(), np.float32)

    def _read(self) -> NDArray[np.float32]:
        form = self._form
        most = form.shape[0]
        out = []
        for i in range(0, len(self._given), most):
            part = self._given[i : i + most]
            batch = np.zeros(form.shape, np.float32)
            batch[: len(part)] = part
            said = within(_ANSWER, partial(self._model.read, batch))
            if form.chances and not ((said >= 0) & (said <= 1.001)).all():
                raise _Failed
            out.append(said[: len(part)])
        return np.concatenate(out)


def each[Given, Made](make: Callable[[Given], Made], given: Iterable[Given]) -> Generator[Made]:
    """`make` of each, in order: several at a time on the chip's machine, elsewhere one when
    it is asked for. Closed early, it starts no more and waits for those that run.
    """
    if TOGETHER == 1:
        yield from map(make, given)
        return
    todo = iter(given)
    pool = ThreadPoolExecutor(TOGETHER)
    try:
        # Behind a slow one only so many are made, and lie on the disk.
        asked = deque(pool.submit(make, one) for one in islice(todo, 2 * TOGETHER))
        while asked:
            made = asked.popleft().result()
            asked.extend(pool.submit(make, one) for one in islice(todo, 1))
            yield made
    finally:
        pool.shutdown(cancel_futures=True)


@cache
def _model(part: str, sha: str, folder: str, _number: int = 0) -> _Model:
    """The form of this ONNX file, each number opened once for everybody in this process."""
    form = _FORMS.get(part)
    found = weights.form_of(Path(folder), part, sha)
    if form is None or found is None:
        raise _Failed
    want, size = found
    with (Path(folder) / f"{want}.coreml").open("rb") as file:
        data = file.read(size + 1)
    # Opened from the bytes that were checked, never read a second time.
    if sha256(data).hexdigest() != want:
        raise _Failed
    global _spent
    if _spent >= _OPEN:
        raise TimeoutError
    began = monotonic()
    try:
        return within(_OPEN - _spent, partial(_Model, form, data))
    finally:
        _spent += monotonic() - began


def net(part: str, sha: str, processors: Callable[[], Net]) -> Net:
    """The network of this ONNX file on the chip, or what `processors` opens."""
    folder = os.environ.get("HONE_MODELS")
    if not HERE or not folder:
        return processors()
    if sha not in _off:
        try:
            chip = _Chip(part, sha, _model(part, sha, folder), processors)
            left(())
            return chip
        except (OSError, _Failed):  # A time-out is an OSError too.
            left([sha])
    return processors()


def nets(part: str, sha: str, processors: Callable[[], Net], count: int) -> list[Net]:
    """`net`, and on the chip opened up to so many times, for questions beside each other.

    One that opens fewer times stays on the chip.
    """
    found = [net(part, sha, processors)]
    if isinstance(found[0], _Chip):
        with suppress(OSError, _Failed):
            for number in range(1, count):
                model = _model(part, sha, os.environ["HONE_MODELS"], number)
                found.append(_Chip(part, sha, model, processors))
    return found
