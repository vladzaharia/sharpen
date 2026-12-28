"""The two puck finders, beside the search and from its reading of the film.

They live in one process of their own and get every picture's light by a pipe of the
search's decoder. Two small networks look at one picture in three, ten times a second:
"two" at whole bands of the ice at once, "own" at the few hundred dark spots there.
Whatever goes wrong with them ends that process alone. The pipe is emptied then, so the
search reads on, and the record has no puck.
"""

from __future__ import annotations

import logging
import math
import multiprocessing
import os
import resource
import select
import sys
import termios
import threading
import time
from collections import deque
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import suppress
from fcntl import ioctl
from functools import cache
from multiprocessing import reduction
from multiprocessing.connection import Connection, wait
from typing import Any, NamedTuple

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from . import chip, times
from .confine import private
from .crew import _follow_parent
from .media import Image, Source
from .record.sightings import Finder
from .rinkmap import _CORNER_FT, Rink

Rows = NDArray[np.float32]  # Picture's number, across, down, how sure.

_EVERY = 3  # One picture in so many, at thirty a second.
_RATE = 10  # Looks a second, as many as the record has moments.
_PUCK_FT = 0.25
_ICE_FT = 1.0  # So far off the ice a puck is still looked for: it leans on the boards.
_CELL = 8  # Pixels of the picture for which one answer says if they show ice.

# "two": pictures before and after, and how wide the network sees a puck, in pixels.
_TWO = (-4, -2, 0, 2, 4)
_WELL, _WIDEST = 3.8, 9.5
# Its bands come in steps of so many rows and columns, so there are few sizes. Each is
# taken from more of the picture and never filled up.
_ROWS, _COLUMNS = 48, 192
_TWO_LEAST, _TWO_MOST = 0.02, 60
_APART = 8  # Pixels between two places of one look.

# "own": the dark spots that were not there before, and the pictures around each.
_OWN = (-2, -1, 0, 1, 2)
_SPOTS, _SIDE = 400, 48
_OWN_LEAST, _OWN_MOST = 0.03, 40
_REST_EVERY, _REST, _REST_LEAST = 60, 15, 5  # The resting picture: of so many, that far apart.

_THREADS = 3  # For "own". "two" has one, reading and preparing another.
_AHEAD = 8  # Looks under way. More would only hold more pictures.
_MEMORY = 3 << 30  # Bytes.
_STALL, _END = 10.0, 20.0  # Seconds. The search waits 20 for its own pictures.
# Seconds the search may wait for the finders, and of the film. Finders that work well held it
# an eighth of the film (measured on a whole hour); this only ends those that stand still.
_HOLD, _HOLD_SHARE = 60.0, 0.25


class Band(NamedTuple):
    """A part of the cut, and how many times smaller the network sees it."""

    top: int
    bottom: int
    left: int
    right: int
    smaller: int


class Ground(NamedTuple):
    """Where on the picture there is ice, and how wide a puck is there."""

    picture: tuple[int, int]
    cut: tuple[int, int, int, int]  # Width, height, left, top.
    bands: tuple[Band, ...]
    widths: NDArray[np.float32]  # By row of the cut.
    ice: NDArray[np.bool_]  # By cells of the cut.

    def on(self, x: NDArray[Any], y: NDArray[Any]) -> NDArray[np.bool_]:
        rows, columns = self.ice.shape
        i = np.clip(np.asarray(x, int) // _CELL, 0, columns - 1)
        j = np.clip(np.asarray(y, int) // _CELL, 0, rows - 1)
        return np.asarray(self.ice[j, i])


def _bands(widths: NDArray[Any], ice: NDArray[np.bool_], wide: int, high: int) -> list[Band]:
    """Far ice as it is, near ice made smaller, so that a puck is nearly the same width."""
    rows = np.flatnonzero(ice.any(axis=1))
    a, end = int(rows[0]) * _CELL, min(high, (int(rows[-1]) + 1) * _CELL)
    out = []
    while a < end:
        k = 1
        while widths[a] / (k + 1) >= _WELL and k < 4:
            k += 1
        b = a + 1
        while b < end and widths[b] / k <= _WIDEST:
            b += 1
        there = np.flatnonzero(ice[a // _CELL : (b - 1) // _CELL + 1].any(axis=0))
        if len(there):
            ends = int(there[0]) * _CELL, (int(there[-1]) + 1) * _CELL
            top, bottom = _taken(a - 24 * k, b + 24 * k, k, _ROWS, high)
            left, right = _taken(ends[0] - 16, ends[1] + 16, k, _COLUMNS, wide)
            out.append(Band(top, bottom, left, right, k))
        a = b
    return out


def _taken(a: int, b: int, smaller: int, step: int, end: int) -> tuple[int, int]:
    """From a to b and what more fills a step, all within the picture."""
    a, b = max(0, a), min(end, b)
    size = math.ceil((b - a) / smaller / step) * step
    size = min(size, end // smaller // 16 * 16) * smaller
    a = min(max(0, a - (size - (b - a)) // 2), end - size)
    return a, a + size


def ground(rink: Rink) -> Ground | None:
    """What a rink's map says of its picture. None: no ice that a puck is seen on."""
    if not rink.go:
        return None
    wide, high = rink.picture
    feet, sheet = rink.camera.feet, rink.sheet
    v, u = np.mgrid[_CELL // 2 : high : _CELL, _CELL // 2 : wide : _CELL].astype(float)
    x, y = feet(u, v)
    dx = np.maximum(0, np.abs(x) - (sheet.length / 2 - _CORNER_FT))
    dy = np.maximum(0, np.abs(y) - (sheet.width / 2 - _CORNER_FT))
    ice = np.hypot(dx, dy) <= _CORNER_FT + _ICE_FT
    if not ice.any():
        return None
    rows = np.arange(high, dtype=float)
    x, y = feet(np.full(high, wide / 2 - 2), rows)
    u, v = feet(np.full(high, wide / 2 + 2), rows)
    widths = _PUCK_FT * 4 / np.hypot(u - x, v - y)
    # Above the ice the picture looks level or up: there it is as wide as at its far edge.
    first = int(np.flatnonzero(ice.any(axis=1))[0]) * _CELL
    widths[:first] = widths[first]
    if not np.isfinite(widths).all():
        return None
    bands = _bands(widths, ice, wide, high)
    top, left = (min(b[i] for b in bands) // _CELL * _CELL for i in (0, 2))
    bottom, right = (max(b[i] + b[i] % 2 for b in bands) for i in (1, 3))
    return Ground(
        (wide, high),
        (right - left, bottom - top, left, top),
        tuple(Band(a - top, b - top, c - left, d - left, k) for a, b, c, d, k in bands),
        widths[top:bottom].astype(np.float32),
        ice[top // _CELL : math.ceil(bottom / _CELL), left // _CELL : math.ceil(right / _CELL)],
    )


@cache
def _exchanges(count: int) -> tuple[tuple[int, int], ...]:
    """Which pictures to compare, in order, so that the middle ones come to their places."""
    pairs, p = [], 1
    while p < count:
        k = p
        while k:
            for j in range(k % p, count - k, 2 * k):
                for i in range(min(k, count - j - k)):
                    if (i + j) // (2 * p) == (i + j + k) // (2 * p):
                        pairs.append((i + j, i + j + k))
            k //= 2
        p *= 2
    needed, kept = {(count - 1) // 2, count // 2}, []
    for pair in reversed(pairs):
        if needed.intersection(pair):
            needed.update(pair)
            kept.append(pair)
    return tuple(reversed(kept))


def middle(pictures: Sequence[Image]) -> Image:
    """np.median of the pictures as whole numbers, in a fortieth of its time."""
    of, count = list(pictures), len(pictures)
    for a, b in _exchanges(count):
        of[a], of[b] = cv.min(of[a], of[b]), cv.max(of[a], of[b])
    low, top = of[(count - 1) // 2], of[count // 2]
    return low if count % 2 else np.asarray((low & top) + ((low ^ top) >> 1), np.uint8)


def _most(
    gray: Image, size: tuple[int, int], pick: Callable[[Image, Image], Any], none: int
) -> Image:
    """cv.dilate, or with the least cv.erode, by an ellipse. Its rows are runs, and a run is
    two shorter ones: for a near puck that takes a fifth of the time."""
    runs = (cv.getStructuringElement(cv.MORPH_ELLIPSE, size).sum(axis=1) // 2).tolist()
    (high, wide), (x, y) = gray.shape, (size[0] // 2, size[1] // 2)
    row = np.asarray(cv.copyMakeBorder(gray, y, y, x, x, cv.BORDER_CONSTANT, value=[none]))
    at, out = 0, None
    for half in sorted(set(runs)):
        while at < half:
            if at == 0:
                row = np.asarray(pick(row[:, :-1], row[:, 1:]))
                row, at = np.asarray(pick(row[:, :-1], row[:, 1:])), 1
                continue
            more = min(half - at, at)
            row = np.asarray(pick(row[:, : -2 * more], row[:, 2 * more :]))
            at += more
        for j in (j for j, run in enumerate(runs) if run == half):
            one = row[j : j + high, x - at : x - at + wide]
            out = one if out is None else np.asarray(pick(out, one))
    assert out is not None
    return out


def spots(gray: Image, of: Ground, back: Image | None) -> Rows:
    """The darkest puck-sized spots on the ice, darker than at rest: across, down, how dark."""
    high, widths = len(gray), of.widths
    half = (widths // 2).astype(int)
    edges = [0, *(np.flatnonzero(np.diff(half)) + 1).tolist(), high]
    found = []
    for a, b in zip(edges, edges[1:], strict=False):
        wide = float(widths[min(high - 1, (a + b) // 2)])
        size = int(1.6 * wide) // 2 * 2 + 3, int(1.1 * wide) // 2 * 2 + 3
        top, bottom = max(0, a - 20), min(high, b + 20)
        part = gray[top:bottom]
        soft = np.asarray(cv.GaussianBlur(part, (3, 3), 0), np.uint8)
        dark = cv.subtract(_most(_most(soft, size, cv.max, 0), size, cv.min, 255), soft)
        if back is not None:
            dark = cv.min(dark, cv.add(cv.subtract(back[top:bottom], part), 6))  # type: ignore[call-overload]
        dark = cv.blur(dark, (3, 3))
        r = max(1, int(wide / 2))
        most = cv.dilate(dark, np.ones((2 * r + 1, 2 * r + 3), np.uint8))
        peak = cv.bitwise_and(
            cv.compare(dark, most, cv.CMP_EQ),
            cv.compare(dark, 7, cv.CMP_GT),  # type: ignore[call-overload]
        )
        at = cv.findNonZero(peak[a - top : b - top])
        if at is not None:
            x, y = at.reshape(-1, 2).T
            found.append(np.stack([x, y + a, dark[y + a - top, x]], 1))
    if not found:
        return np.empty((0, 3), np.float32)
    rows = np.concatenate(found)
    rows = rows[of.on(rows[:, 0], rows[:, 1])]
    kept: list[int] = []
    near: dict[tuple[int, int], int] = {}  # Which of the kept spots last covers a pixel.
    for i in np.argsort(-rows[:, 2].astype(int), kind="stable").tolist():
        x, y = int(rows[i, 0]), int(rows[i, 1])
        if near.get((x, y), -1) >= max(0, len(kept) - 200):
            continue
        mine = len(kept)
        for v in range(y - 2, y + 3):
            for u in range(x - 3, x + 4):
                near[u, v] = mine
        kept.append(i)
        if len(kept) == _SPOTS:
            break
    return rows[kept].astype(np.float32)


def _apart(places: list[tuple[float, float, float]], most: int) -> list[tuple[float, float, float]]:
    """The surest, none right beside a surer one."""
    out: list[tuple[float, float, float]] = []
    for one in sorted(places, key=lambda p: -p[2]):
        if all(math.hypot(one[0] - k[0], one[1] - k[1]) > _APART for k in out):
            out.append(one)
            if len(out) == most:
                break
    return out


def _open(data: bytes, here: bool, whole: bool, **sizes: int) -> Any:
    """A network with its sizes fixed. On the chip one that is `whole` must be there entirely."""
    os.environ["ORT_DISABLE_TELEMETRY"] = "1"
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    options.log_severity_level = 4
    if not here:
        return ort.InferenceSession(data, options, providers=["CPUExecutionProvider"])
    # With a size left open, or as an "MLProgram", Core ML keeps all of it on the
    # processors and says nothing: seven times slower, with the same answers.
    for name, size in sizes.items():
        options.add_free_dimension_override_by_name(name, size)
    if whole:
        options.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
    engine = {"ModelFormat": "NeuralNetwork", "MLComputeUnits": "CPUAndNeuralEngine"}
    providers: list[Any] = [("CoreMLExecutionProvider", engine)]
    if not whole:
        providers.append("CPUExecutionProvider")
    return ort.InferenceSession(data, options, providers=providers)


class Looks:
    """Both networks, for one film's ground. The same answers on the chip and off it."""

    def __init__(self, own: bytes, two: bytes, here: bool) -> None:
        self._two_data, self._here = two, here
        self._own = _open(own, here, whole=False, n=_SPOTS)
        self._two: dict[tuple[int, int], Any] = {}
        self._of: Ground

    def onto(self, of: Ground) -> None:
        self._of = of
        for band in of.bands:
            size = self._size(band)
            if size not in self._two:
                net = _open(self._two_data, self._here, whole=True, n=1, h=size[0], w=size[1])
                net.run(None, {"x": np.zeros((1, len(_TWO), *size), np.float32)})
                self._two[size] = net

    @staticmethod
    def _size(band: Band) -> tuple[int, int]:
        k = band.smaller
        return (band.bottom - band.top) // k, (band.right - band.left) // k

    def smaller(self, gray: Image) -> list[Image]:
        """One picture as "two" sees it."""
        out = []
        for band in self._of.bands:
            part = gray[band.top : band.bottom, band.left : band.right]
            high, wide = self._size(band)
            if band.smaller > 1:
                part = np.asarray(cv.resize(part, (wide, high), interpolation=cv.INTER_AREA))
            out.append(part)
        return out

    def two(self, pictures: Sequence[list[Image]]) -> Rows:
        places: list[tuple[float, float, float]] = []
        for i, band in enumerate(self._of.bands):
            x = np.stack([p[i] for p in pictures])[None].astype(np.float32)
            sure, across, down = self._two[self._size(band)].run(None, {"x": x})[0][0]
            most = cv.dilate(sure, np.ones((5, 5), np.uint8))
            least = math.log(_TWO_LEAST / (1 - _TWO_LEAST))
            j, i_ = np.nonzero((sure >= most) & (sure >= least))
            k = band.smaller
            u, v = (np.clip(o[j, i_], -1.5, 1.5) * 4 for o in (across, down))
            places += zip(
                (band.left + k * (i_ * 4 + 2 + u) - 0.5).tolist(),
                (band.top + k * (j * 4 + 2 + v) - 0.5).tolist(),
                (1 / (1 + np.exp(-sure[j, i_].astype(float)))).tolist(),
                strict=True,
            )
        return self._placed(_apart(places, _TWO_MOST))

    def own(self, pictures: Sequence[Image], back: Image | None) -> Rows:
        found = spots(pictures[_OWN.index(0)], self._of, back)
        if not len(found):
            return np.empty((0, 3), np.float32)
        count = _SPOTS if self._here else len(found)
        x = np.zeros((count, len(_OWN), _SIDE, _SIDE), np.float32)
        wide = np.full(count, 3, np.float32)
        wide[: len(found)] = self._of.widths[found[:, 1].astype(int)]
        half = _SIDE // 2
        for c, picture in enumerate(pictures):
            edged = cv.copyMakeBorder(picture, half, half, half, half, cv.BORDER_REPLICATE)
            for n, (u, v) in enumerate(found[:, :2].astype(int).tolist()):
                x[n, c] = edged[v : v + _SIDE, u : u + _SIDE]
        said = self._own.run(None, {"x": x, "w": wide})[0].ravel()[: len(found)]
        sure = 1 / (1 + np.exp(-said.astype(float)))
        keep = sure >= _OWN_LEAST
        rows = np.column_stack([found[keep, :2], sure[keep]]).tolist()
        return self._placed(_apart([(u, v, p) for u, v, p in rows], _OWN_MOST))

    def _placed(self, places: list[tuple[float, float, float]]) -> Rows:
        """The ones on the ice, on the whole picture."""
        rows = np.array(places, np.float32).reshape(-1, 3)
        rows = rows[self._of.on(rows[:, 0], rows[:, 1])]
        return rows + np.array([*self._of.cut[2:], 0], np.float32)


class Film(NamedTuple):
    """What the finders say of one film: the pictures they looked at, and the places."""

    looked: list[int]
    own: Rows
    two: Rows


def _pictures(fd: int, size: int) -> Iterator[bytearray]:
    with os.fdopen(fd, "rb", buffering=0) as pipe:
        while True:
            data = bytearray(size)
            view, n = memoryview(data), 0
            while n < size and (more := pipe.readinto(view[n:])):
                n += more
            if n < size:
                return
            yield data


def watch(
    looks: Looks,
    of: Ground,
    pictures: Iterator[bytearray],
    first: int,
    alive: Callable[[float], None],
) -> Film:
    """Every look of one film. `alive` hears of each step, and what time the film stood still."""
    wide, high = of.cut[:2]
    looks.onto(of)
    grays: dict[int, tuple[Image, list[Image]]] = {}
    old: deque[Image] = deque(maxlen=_REST)
    back: Image | None = None
    looked: list[int] = []
    done: tuple[list[Rows], list[Rows]] = ([], [])
    under: deque[tuple[int, Future[Rows], Future[Rows]]] = deque()

    def settle() -> None:
        at, *both = under.popleft()
        looked.append(at)
        for kept, rows in zip(done, (one.result() for one in both), strict=True):
            kept.append(np.insert(rows, 0, at, axis=1))
        alive(0)

    def look(due: int, last: int) -> None:
        def around(steps: tuple[int, ...]) -> list[tuple[Image, list[Image]]]:
            return [grays[min(max(due + s, min(grays)), last)] for s in steps]

        began = time.monotonic()
        while len(under) >= _AHEAD:
            settle()
        alive(time.monotonic() - began)
        a = own.submit(looks.own, [g for g, _ in around(_OWN)], back)
        under.append((due, a, two.submit(looks.two, [s for _, s in around(_TWO)])))

    with ThreadPoolExecutor(_THREADS) as own, ThreadPoolExecutor(1) as two:
        n, due = -1, first
        for n, data in enumerate(pictures):
            gray = np.frombuffer(data, np.uint8).reshape(high, wide)
            grays[n] = gray, looks.smaller(gray)
            if n % _REST_EVERY == 0:
                old.append(gray)
                back = middle(old) if len(old) >= _REST_LEAST else None
            alive(0)
            if n == due + _TWO[-1]:
                look(due, n)
                due += _EVERY
                for gone in [k for k in grays if k < due + _TWO[0]]:
                    del grays[gone]
            while under and all(one.done() for one in under[0][1:]):
                settle()
        while due <= n:
            look(due, n)
            due += _EVERY
        while under:
            settle()
    empty = [np.empty((0, 4), np.float32)]
    return Film(looked, *(np.concatenate(empty + rows) for rows in done))


def _live(
    link: Connection, steps: Any, held: Any, most: float, grounds: dict[int, Ground], *args: Any
) -> None:
    """The finders' process. Whatever goes wrong ends it, and that closes its pipes."""
    # The log is kept, and an exception's words can name a file or an address.
    sys.excepthook = lambda *_: None
    threading.excepthook = lambda _: None
    sys.unraisablehook = lambda _: None
    logging.disable(logging.CRITICAL)
    unit = 1 if sys.platform == "darwin" else 1024

    def alive(stood: float) -> None:
        steps.value += 1
        held.value += stood
        if held.value > most or resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * unit > _MEMORY:
            os._exit(1)

    try:
        private()
        threading.Thread(target=_follow_parent, daemon=True).start()
        cv.setNumThreads(1)
        looks = Looks(*args)
        for of in grounds.values():  # The few sizes are opened before the film runs.
            looks.onto(of)
        link.send(None)
        films = {}
        while (asked := link.recv()) is not None:
            index, first = asked
            of = grounds[index]
            pictures = _pictures(reduction.recv_handle(link), of.cut[0] * of.cut[1])
            films[index] = watch(looks, of, pictures, first, alive)
        link.send(films)
    except BaseException:  # noqa: BLE001 - its traceback would be printed
        os._exit(1)


class Pucks:
    """The finders as the search sees them: a place where its decoder puts more pictures.

    No call here raises or waits for long, and none is needed for the search to go on.
    """

    def __init__(
        self, own: bytes, two: bytes, rinks: dict[int, Rink], seconds: float, here: bool = chip.HERE
    ) -> None:
        # The networks look at the film in its own proportions, and tell their places on the
        # map's picture, which a film that is not 2:1 fills by being stretched.
        self._grounds = {
            i: g
            for i, rink in rinks.items()
            if (g := ground(rink.onto(round(rink.picture[1] / rink.camera.tall)))) is not None
        }
        self._tall = {i: rink.camera.tall for i, rink in rinks.items()}
        self._sources: dict[int, Source] = {}
        self._films: dict[int, Film] | None = None
        self._pipe: int | None = None  # The end the finders read, held to empty it.
        self._lock = threading.Lock()
        self._asking = False
        self._over = threading.Event()
        self._process: Any = None
        self._opened: bool | None = None  # None: nobody has waited for it.
        self.lost = False  # They were asked, and did not come to their end.
        if not self._grounds:
            return
        context = multiprocessing.get_context("spawn")
        self._link, theirs = context.Pipe()
        self._steps, self.held = context.RawValue("Q", 0), context.RawValue("d", 0)
        most = _HOLD + _HOLD_SHARE * seconds
        args = theirs, self._steps, self.held, most, self._grounds, own, two, here
        self._process = context.Process(target=_live, args=args, daemon=True)
        with theirs:
            self._process.start()
        self._by = time.monotonic() + chip._OPEN

    @property
    def up(self) -> bool:
        return self._process is not None and self._process.is_alive()

    def _ready(self) -> bool:
        """Whether the networks are open. They open while the search opens its own, and only
        the first film waits for what is left of their time."""
        if self._opened is None:
            with times.span("puck_open"):
                try:
                    self._opened = self._link.poll(max(0, self._by - time.monotonic()))
                    if self._opened:
                        self._link.recv()
                except (OSError, EOFError):
                    self._opened = False
            if self._opened:
                threading.Thread(target=self._watch, daemon=True).start()
            else:
                self.lost = True
                self.stop()
        return self._opened

    def wants(self, src: Source) -> bool:
        """Only the pictures the networks were taught on: thirty a second, of a known rink."""
        return self.up and src.index in self._grounds and 29.9 <= src.fps <= 30.1

    def begin(self, src: Source) -> tuple[str, int] | None:
        """The filter that makes the pictures of this film, and the pipe to write them to."""
        if not self.wants(src) or not self._ready():
            return None
        of = self._grounds[src.index]
        self._close()
        reads, writes = os.pipe()
        with self._lock:
            self._pipe = reads
        try:
            self._asking = True
            self._link.send((src.index, _first(src)))
            reduction.send_handle(self._link, reads, self._process.pid)
        except (OSError, EOFError, RuntimeError):
            os.close(writes)
            self._close()
            return None
        finally:
            self._asking = False
        self._sources[src.index] = src
        (wide, high), (w, h, x, y) = of.picture, of.cut
        native = (src.width, src.height) == (wide, high)
        size = "" if native else f"scale={wide}:{high},"
        return f"{size}format=yuv420p,crop={w}:{h}:{x}:{y},extractplanes=y", writes

    def _close(self) -> None:
        with self._lock:
            if self._pipe is not None:
                os.close(self._pipe)
                self._pipe = None

    def _waiting(self) -> int:
        """Bytes the finders have not taken. An empty pipe is the decoder's turn, not theirs."""
        count = bytearray(4)
        with self._lock:
            if self._pipe is not None:
                ioctl(self._pipe, termios.FIONREAD, count)
        return int.from_bytes(count, sys.byteorder)

    def _watch(self) -> None:
        """Ends finders that stand still, and empties the pipe of ones that are gone."""
        seen, since = -1, time.monotonic()
        while not self._over.is_set() and not wait([self._process.sentinel], 0.5):
            now = time.monotonic()
            if self._steps.value != seen or not (self._asking or self._waiting()):
                seen, since = self._steps.value, now
            elif now - since > _STALL:
                self._process.kill()
        while not self._over.is_set():
            with self._lock:
                # Waits for the pipe itself: a pause after each piece would hold the search.
                if self._pipe is not None:
                    if select.select([self._pipe], [], [], 0.05)[0]:
                        if not os.read(self._pipe, 1 << 20):
                            os.close(self._pipe)
                            self._pipe = None
                    continue
            self._over.wait(0.05)

    def end(self) -> None:
        """All that was seen, once the search is over."""
        if self._opened:
            with suppress(OSError, EOFError):
                self._link.send(None)
                if self._link.poll(_END):
                    self._films = self._link.recv()
        if self._process is not None and self._films is None:
            self.lost |= bool(self._opened) or not self.up
        self.stop()

    def stop(self) -> None:
        """No finder is left when this returns, also none that hangs."""
        self._over.set()
        if self._process is not None:
            self._process.kill()
            self._process.join(5)
            self._link.close()
        self._close()

    def seen(
        self, parts: Sequence[dict[str, Any]], sources: Sequence[int], seconds: float
    ) -> tuple[Finder, Finder] | None:
        """Both lists on the replay's clock. None: a finder failed or never ran."""
        if not self._films:
            return None
        looked: list[tuple[float, float]] = []
        rows: tuple[list[Rows], list[Rows]] = ([], [])
        last = -1
        for part, index in sorted(
            zip(parts, sources, strict=True), key=lambda one: float(one[0]["start"])
        ):
            film, src = self._films.get(index), self._sources.get(index)
            if film is None or src is None or src.window is None:
                continue
            start, stop = part["start"], min(seconds, part["start"] + part["seconds"])
            pts, skipped = src.window.pts, int(src.skip_opening_frame)
            moments = np.full(max(film.looked, default=-1) + 1, -1)
            for n in film.looked:
                if n + skipped >= len(pts):
                    break
                # A look belongs to the nearest moment of the record, and each has one.
                moment = round(src.observed_at(pts[n + skipped]) * _RATE)
                at = moment / _RATE
                if moment <= last or not start <= at < stop - 0.01:
                    continue
                if looked and moment - last <= 2:
                    looked[-1] = looked[-1][0], at
                else:
                    looked.append((at, at))
                moments[n] = last = moment
            for kept, found in zip(rows, (film.own, film.two), strict=True):
                when = moments[found[:, 0].astype(int)]
                table = found[when >= 0].astype(float)
                # Clear of the moment's edge, on which rounding could put it before.
                table[:, 0] = when[when >= 0] / _RATE + 0.001
                table[:, 1] = np.clip(table[:, 1], 0, self._grounds[index].picture[0])
                table[:, 2] = np.clip(table[:, 2], 0, self._grounds[index].picture[1])
                table[:, 2] *= self._tall[index]
                kept.append(table)
        if not looked:
            return None
        own, two = (Finder(looked, np.concatenate(kept)) for kept in rows)  # type: ignore[arg-type]
        return own, two


def _first(src: Source) -> int:
    """The film's first look: the picture nearest to one of the record's moments."""
    assert src.window is not None
    offset = float(src.window.offset)
    before = max(0, math.ceil(-offset * src.fps - 1e-6)) + int(src.skip_opening_frame)

    def off(n: int) -> float:
        at = (offset + (before + n) / src.fps) * _RATE
        return abs(at - round(at))

    return min(range(_EVERY), key=lambda n: round(off(n), 3))
