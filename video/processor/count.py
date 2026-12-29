"""A number reader counted on the open set, as `open_exam` in `teach/parts/numbers.py` counts it.

The app hands over the network and the set, each by its SHA-256 and size, and gets one share back:
of the NHL cuts nobody teaches on, how many are answered while 95 of 100 answers are right. The
network is run by its ONNX file on processors, in this process. Every end that is not the share is
one fixed word.
"""

from __future__ import annotations

import hashlib
import io
import os
import sys
import tarfile
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from io import BufferedIOBase
from pathlib import Path
from threading import Event, Thread
from typing import TYPE_CHECKING, NamedTuple

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from vision import chip
from vision.media import VisionError

from . import weights
from .contract import JobError, integer, require

if TYPE_CHECKING:
    from .server import Server

SET_BYTES = 200_000_000
ARRAYS = ("exam.npy", "exam-at.npy", "exam-y.npy")
_CHUNK = 256 * 1024
_BATCH = 8  # What the exported file takes at once.
_SIZE = (112, 128, 3)  # A cut of the set.
_SEEN = 0.2  # `SEEN` of the teaching's `certainty`.
_WRONG = 0.05
_DEADLINE = 15 * 60.0  # A count takes minutes. The app gives up after 20 and is to hear the end.
_GRACE = 30.0  # For the runtime to stop, then the process ends.
_ROOM = 4 << 30  # What the count may take on top of what the process holds: it takes under 1 GB.


class Named(NamedTuple):
    sha: str
    bytes: int


class Order(NamedTuple):
    network: Named
    set: Named
    cuts: int


class Cuts(NamedTuple):
    data: NDArray[np.uint8]  # Every saved picture, one after the other.
    at: NDArray[np.int64]  # Where each begins, and where the last ends.
    y: NDArray[np.int64]  # Its number. From 100 up: a lone digit, 100 more.


def count_order(data: dict) -> Order:
    require(data.keys() == {"network", "set"})
    network, held = data["network"], data["set"]
    require(isinstance(network, dict) and network.keys() == {"sha256", "bytes"})
    require(isinstance(held, dict) and held.keys() == {"sha256", "bytes", "cuts"})
    for one, most in ((network, weights.NETWORK_BYTES), (held, SET_BYTES)):
        sha = one["sha256"]
        require(isinstance(sha, str) and weights.SHA.fullmatch(sha))
        require(integer(one["bytes"], most) and one["bytes"] > 0)
    require(integer(held["cuts"], 1_000_000) and held["cuts"] > 0)
    return Order(
        Named(network["sha256"], network["bytes"]),
        Named(held["sha256"], held["bytes"]),
        held["cuts"],
    )


def opened(file: Path, cuts: int) -> Cuts:
    """The three arrays of the set's tar, when they are of exactly so many cuts."""
    try:
        with tarfile.open(file, "r:") as tar:
            members = tar.getmembers()
            require(sorted(m.name for m in members) == sorted(ARRAYS), "invalid_set")
            require(all(m.isreg() for m in members), "invalid_set")
            read = {}
            for member in members:
                held = tar.extractfile(member)
                assert held is not None
                read[member.name] = np.load(io.BytesIO(held.read()), allow_pickle=False)
    except (OSError, EOFError, ValueError, tarfile.TarError):
        raise JobError("invalid_set") from None
    data, at, y = (read[name] for name in ARRAYS)
    require(data.dtype == np.uint8 and at.dtype == y.dtype == np.int64, "invalid_set")
    require(data.ndim == at.ndim == y.ndim == 1, "invalid_set")
    require(len(y) == cuts and len(at) == cuts + 1, "cuts")
    require(at[0] == 0 and at[-1] == len(data) and bool((np.diff(at) > 0).all()), "invalid_set")
    return Cuts(data, at, y)


def certainty(c: NDArray[np.float32]) -> tuple[NDArray, NDArray]:
    """(number or -1, certainty) of each row, as the teaching's `certainty` says it."""
    n = c[:, :100].argmax(1)
    p = np.minimum(c[np.arange(len(n)), n], 0.999)
    ok = p >= _SEEN
    p = np.clip(p, 1e-6, 0.999)
    sure = 1 / (1 + np.exp(0.481 - 0.808 * np.log(p / (1 - p)) + 1.056 * (n < 10)))
    return np.where(ok, n, -1), np.where(ok, sure, 0)


def reach(sure: NDArray, right: NDArray) -> float:
    """The largest share of the cuts answered while at most 5 of 100 answers are wrong: the
    teaching's `reach`, each cut counted once. It differs for equal certainties only: among
    those the wrong answers come first, not the first in the set, so that a network which is
    equally sure of all of them gets nothing for the set's order.
    """
    w = np.ones(len(sure))
    o = np.lexsort((right, -sure))  # By certainty, then wrong before right.
    o = o[sure[o] > 0]
    n = np.cumsum(w[o])
    bad = np.cumsum(w[o] * ~right[o])
    ok = np.flatnonzero((bad <= _WRONG * n + 1e-9) & (n >= 20))
    return float(n[ok[-1]] / w.sum()) if len(ok) else 0.0


def _size() -> int:
    """The address space of this process now, on Linux."""
    return int(Path("/proc/self/statm").read_text().split()[0]) * os.sysconf("SC_PAGE_SIZE")


@contextmanager
def _limited() -> Iterator[None]:
    """On Linux, no more memory than the process holds now and `_ROOM`. Others have no such
    limit that holds.
    """
    if sys.platform != "linux":
        yield
        return
    import resource

    soft, hard = resource.getrlimit(resource.RLIMIT_AS)
    most = _size() + _ROOM
    for had in (soft, hard):
        if had != resource.RLIM_INFINITY:
            most = min(most, had)
    resource.setrlimit(resource.RLIMIT_AS, (most, hard))
    try:
        yield
    finally:
        resource.setrlimit(resource.RLIMIT_AS, (soft, hard))


@contextmanager
def _watched(closing: Callable[[], bool], stop: Callable[[], None]) -> Iterator[Event]:
    """Calls `stop` at the deadline or on closing. A step that does not end then, which the
    runtime cannot break off, ends with the process. The event says that it was stopped.
    """
    done, stopped = Event(), Event()

    def watch() -> None:
        end = time.monotonic() + _DEADLINE
        while not done.wait(0.1):
            if closing() or time.monotonic() >= end:
                stopped.set()
                stop()
                if not done.wait(_GRACE):
                    print("count_failed stuck", file=sys.stderr, flush=True)
                    os._exit(1)
                return

    watcher = Thread(target=watch, daemon=True)
    watcher.start()
    try:
        yield stopped
    finally:
        done.set()
        watcher.join()


def share(network: bytes, held: Cuts, closing: Callable[[], bool] = lambda: False) -> float:
    """In percent, with two digits. Ends with "stopped" at the deadline or on closing."""
    os.environ["ORT_DISABLE_TELEMETRY"] = "1"
    import onnxruntime as ort

    run = ort.RunOptions()

    def stop() -> None:
        run.terminate = True

    with _limited(), _watched(closing, stop) as stopped:
        try:
            chances = _chances(ort, run, network, held, stopped)
        except Exception:
            if stopped.is_set():
                raise VisionError("stopped") from None
            raise
    number, sure = certainty(chances)
    y = held.y
    return round(100 * reach(sure, number == np.where(y >= 100, y - 100, y)), 2)


def _chances(ort, run, network: bytes, held: Cuts, stopped: Event) -> NDArray[np.float32]:
    """What the network answers for every cut."""
    options = ort.SessionOptions()
    options.intra_op_num_threads = chip.cpus()
    session = ort.InferenceSession(network, options, providers=["CPUExecutionProvider"])
    data, at, y = held
    chances = np.empty((len(y), 101), np.float32)
    x = np.zeros((_BATCH, 3, *_SIZE[:2]), np.float32)
    for first in range(0, len(y), _BATCH):
        require(not stopped.is_set(), "stopped")
        n = min(_BATCH, len(y) - first)
        for k in range(n):
            saved = data[at[first + k] : at[first + k + 1]]
            picture = cv.imdecode(saved, cv.IMREAD_COLOR)
            require(picture is not None and picture.shape == _SIZE, "invalid_set")
            x[k] = picture.transpose(2, 0, 1)
        # The file takes eight: what stands behind the last cut is not read.
        said = session.run(None, {"input": x}, run)[0]
        require(said.shape == (_BATCH, 101), "failed")
        chances[first : first + n] = said[:n]
    return chances


class CountJob:
    """One per server, and nothing of it is used by a review."""

    def __init__(self, server: Server) -> None:
        self.server = server
        self.started = False
        self._order: Order | None = None
        self._set: Named | None = None
        self._taking = False
        self.file = server.root / "count.tar"

    def put_set(self, sha: str, size: int, body: BufferedIOBase) -> tuple[int, str | None]:
        """Keep the set only when all of it is what its name says."""
        if size > SET_BYTES:
            return 413, "size"
        with self.server.lock:
            if self.server.worker or self.server.slots or self.server.closing or self._taking:
                return 409, None
            self._taking, self._set = True, None
        part = self.file.with_suffix(".part")
        why: str | None = "disk"
        try:
            found = hashlib.sha256()
            left = size
            with part.open("wb") as file:
                while left and (chunk := body.read(min(left, _CHUNK))):
                    found.update(chunk)
                    file.write(chunk)
                    left -= len(chunk)
            why = "size" if left else "hash" if found.hexdigest() != sha else None
            if not why:
                part.replace(self.file)
        except OSError:
            why = "disk"
        finally:
            if why:
                part.unlink(missing_ok=True)
                self.file.unlink(missing_ok=True)
            with self.server.lock:
                self._taking = False
                if not why:
                    self._set = Named(sha, size)
        return (400, why) if why else (204, None)

    def start(self, body: dict) -> tuple[int, str | None]:
        try:
            order = count_order(body)
        except JobError:
            return 400, "order"
        server = self.server
        with server.lock:
            if self.started:
                # The same order again, after a lost reply.
                return (202 if order == self._order else 409), None
            if (
                server.worker
                or server.slots
                or server.staging
                or server.closing
                or self._taking
                or server.bodies.started
                or server.saving.started
            ):
                return 409, None
            model = weights.ready(server.root, "numbers")
            if model is None or (model.sha, len(model.data)) != order.network:
                return 400, "network"
            if self._set != order.set:
                return 400, "set"
            self.started, self._order = True, order
            server.status = {"state": "working"}
            server.worker = Thread(target=self._run, args=(model.data, order.cuts))
            server.worker.start()
        return 202, None

    def _run(self, network: bytes, cuts: int) -> None:
        began = time.monotonic()
        try:
            found = share(network, opened(self.file, cuts), self._closing)
            status = {"state": "done", "share": found, "cuts": cuts}
            said = f"count_done cuts={cuts} share={found}"
        except Exception as error:  # noqa: BLE001 - its words can name a file
            code = error.code if isinstance(error, (JobError, VisionError)) else "failed"
            status, said = {"state": "failed", "code": code}, f"count_failed {code}"
        self.file.unlink(missing_ok=True)
        with self.server.lock:
            self.server.status = status
        seconds = round(time.monotonic() - began)
        print(f"{said} seconds={seconds}", file=sys.stderr, flush=True)

    def _closing(self) -> bool:
        return self.server.closing
