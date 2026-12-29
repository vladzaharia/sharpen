"""The bodies of one game: from the pieces of its replay and its record to the files.

The points of the looks stay in memory, and nothing here writes to a disk.
"""

from __future__ import annotations

import hashlib
import json
import os
from collections import defaultdict, deque
from collections.abc import Callable, Collection, Iterable, Iterator, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from functools import partial
from pathlib import Path
from typing import Any, NamedTuple, Self

import numpy as np
from processor.weights import Model

from vision.crew import _Pool
from vision.media import VisionError
from vision.record.bodies import own
from vision.record.bodies.cut import cuts
from vision.record.bodies.fill import fill
from vision.record.bodies.join import KEPT, RATE, join, kept
from vision.record.bodies.read import Reader, Use, use_of
from vision.record.bodies.space import USUAL_FILE, Bools, Floats, camera_of
from vision.record.bodies.write import Written, row, span, write
from vision.record.body import MAX_VALUES, MOMENTS
from vision.record.form import (
    MAX_AT_ONCE,
    MAX_IN_MINUTE,
    MINUTE,
    PARTS,
    Head,
    Loaded,
    Made,
    check_parts,
    made,
    pack,
    unpack,
)
from vision.rinkmap import Camera, Rink, read
from vision.rinks import MAPS
from vision.shape import CANVAS

_MOST = 24 * 1024 * 1024  # Bytes, packed: all files of a game.
_FILL = (
    "chances.json", "cut.py", "fill.py", "join.py", "make.py", "own.py", "read.py", "space.py",
    "write.py",
)  # fmt: skip
# Each path is worked out by one thread, so that it is the same however many there are.
_ONE_THREAD = ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "VECLIB_MAXIMUM_THREADS")

type Piece = tuple[int, float, Path, bytes]  # Its number, its start, its film, its map.
type _Read = tuple[list[tuple[int, Floats]], VisionError | None]


class _Path(NamedTuple):
    ident: int
    kind: str
    first: int  # The moment of the first spot.
    spots: Floats
    there: Bools  # Whether there is a place at that moment.
    looks: Floats
    camera: Camera
    middle: tuple[float, float]
    use: Use


def _written(path: _Path) -> Written | None:
    seen = join(path.kind, path.first, path.spots, path.looks, path.camera, path.use)
    body = fill(seen, path.camera, path.middle)
    return body and write(path.first, path.spots, path.there, path.kind, body)


def _hash(*files: Path, use: Use | None = None, on_chip: bool = False) -> str:
    whole = hashlib.sha256(repr((*(use or ()), *(["chip"] if on_chip else []))).encode())
    for file in files:
        whole.update(hashlib.sha256(file.read_bytes()).digest())
    return whole.hexdigest()[:12]


def _places(rows: list[dict[str, Any]], minutes: list[int]) -> tuple[int, Floats, Bools]:
    """A path's spots in feet, straight over the moments without one."""
    first = minutes[0] * MINUTE + rows[0]["from"]
    size = minutes[-1] * MINUTE + rows[-1]["from"] + len(rows[-1]["x"]) - first
    spots, there = np.zeros((size, 2)), np.zeros(size, bool)
    for minute, one in zip(minutes, rows, strict=True):
        low = minute * MINUTE + one["from"] - first
        part = slice(low, low + len(one["x"]))
        spots[part] = np.cumsum([one["x"], one["y"]], axis=1).T / 10
        there[part] = [sign != "-" for sign in one["how"]]
    at = np.arange(size)
    if there.any():
        spots = np.stack([np.interp(at, at[there], spots[there, k]) for k in (0, 1)], 1)
    return first, spots, there


def _clear(minutes: list[int], rows: list[dict[str, Any]], looks: Floats) -> Floats:
    """The looks at moments where their place was seen.

    At the others somebody else stood before them, and a look may show that one.
    """
    seen = {
        minute * MINUTE + one["from"] + i
        for minute, one in zip(minutes, rows, strict=True)
        for i, sign in enumerate(one["how"])
        if sign == "s"
    }
    at = np.floor(looks[:, 0] * RATE + 0.5).astype(int)
    return looks[np.array([int(moment) in seen for moment in at], bool)]


class Bodies:
    """One game's work: `with Bodies(...) as bodies`, `look` at the pieces, then `finish`.

    parts are the record's paths and places, unpacked; closed the paths that get no body
    and that the network never sees. Every end that is not the files is a VisionError.
    """

    def __init__(
        self,
        model: Model,
        head: Head,
        parts: Loaded,
        closed: Collection[int],
        processors: int,
        known: Sequence[Rink] | None = None,
        use: Use | None = None,
        drawn: Iterable[Rink] = (),
    ) -> None:
        self.use = use or use_of(model)
        if known is None:
            known = [read(file.read_bytes()) for file in sorted(MAPS.glob("*.json"))]
        # `drawn`: maps drawn from a film. A record's boxes and places are on the canvas.
        self.camera = camera_of(head, [m.onto(CANVAS[1]) for m in (*known, *drawn)])
        self.head, self.parts, self.processors = head, parts, processors
        paths: Any = parts["paths"][0]
        self.kinds = {p[0]: p[1] for p in paths if p[1] != "other" and p[0] not in closed}
        self.reader = Reader(model, self.use.side, processors)
        many = self.reader.at_once > 1  # On the chip, which rounds otherwise.
        told = json.dumps(sorted(closed), separators=(",", ":"))
        here = Path(__file__).parent
        self.made: Made = made(
            {
                "bodies": model.sha,
                "fill": _hash(*(here / name for name in _FILL), use=self.use, on_chip=many),
                "usual": _hash(USUAL_FILE),
                "told": hashlib.sha256(told.encode()).hexdigest()[:12],
            },
            {name: head["parts"][name]["make"] for name in ("places", "paths")},
            head["parts"]["places"]["files"],
        )
        self.looks: dict[int, list[Floats]] = defaultdict(list)

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.reader.__exit__()

    def look(self, index: int, start: float, film: Path, data: bytes) -> int:
        """Reads one piece of film that begins at `start`, with its map. How many looks."""
        return self._keep(self._look((index, start, film, data)))

    def look_each(self, pieces: Iterable[Piece]) -> Iterator[tuple[int, Callable[[], int]]]:
        """Like `look` at each piece, several at once where the network runs on the chip.

        For each piece in their order: its number, and what `look` would have done, to be
        called. No more pieces are taken than are read at once, and one is done with its film
        when it is told.
        """
        most = self.reader.at_once
        waiting: deque[tuple[int, Future[_Read]]] = deque()
        with ThreadPoolExecutor(most) as pool:
            for piece in pieces:
                waiting.append((piece[0], pool.submit(self._look, piece)))
                if len(waiting) == most:
                    index, read = waiting.popleft()
                    yield index, partial(self._keep, read.result())
            while waiting:
                index, read = waiting.popleft()
                yield index, partial(self._keep, read.result())

    def _look(self, piece: Piece) -> _Read:
        """One piece's looks, and what ended it early. Nothing of the game is changed."""
        index, start, film, data = piece
        got: list[tuple[int, Floats]] = []
        cut_outs = cuts(index, start, film, data, self.kinds.keys(), self.use.side)
        try:
            for one in self.reader.read(cut_outs):
                got.append((one.path, kept(one)))
        except VisionError as error:
            return got, error
        return got, None

    def _keep(self, read: _Read) -> int:
        got, error = read
        for path, one in got:
            self.looks[path].append(one)
        if error:
            raise error
        return len(got)

    def finish(self) -> tuple[dict[int, bytes], Made]:
        """The packed file of every minute, checked, and what the head says of them."""
        tasks = list(self._paths())
        os.environ.update(dict.fromkeys(_ONE_THREAD, "1"))
        pool = _Pool(self.processors, None)
        try:
            asked = [(task.ident, pool.submit(_written, task)) for task in tasks]
            done = {ident: one for ident, told in asked if (one := told.result()) is not None}
        finally:
            pool.stop()
        # Officials go first where there are too many, then who was seen least.
        order = sorted(done, key=lambda p: (self.kinds[p] == "official", -len(self.looks[p]), p))
        files = self._files(done, order)
        if not files:
            raise VisionError("no_bodies")
        head: Any = {**self.head, "parts": {**self.head["parts"], "body": self.made}}
        try:
            for n, data in files.items():
                near = {name: self.parts[name] for name in ("paths", "places")}
                check_parts({**near, "body": {n: unpack("body", data, head)}}, head)
        except ValueError:
            raise VisionError("invalid_bodies") from None
        return files, self.made

    def _paths(self) -> Iterator[_Path]:
        rows: dict[int, list[dict[str, Any]]] = defaultdict(list)
        minutes: dict[int, list[int]] = defaultdict(list)
        places: Any = self.parts["places"]
        for minute in sorted(places):
            for one in places[minute]:
                rows[one["id"]].append(one)
                minutes[one["id"]].append(minute)
        rink = self.head["rink"]
        middle = (rink["length"] / 2, rink["width"] / 2)
        found = {}
        for ident in sorted(self.looks):
            if ident not in rows:
                continue
            first, spots, there = _places(rows[ident], minutes[ident])
            if not there.any():
                continue
            looks = np.array(self.looks[ident]).reshape(-1, KEPT)
            looks = looks[np.argsort(looks[:, 0], kind="stable")]
            found[ident] = first, spots, there, looks
        # Everybody is needed at once here: a look may show whoever stood in front.
        seen = [own.Path(first, spots, looks) for first, spots, _, looks in found.values()]
        theirs = own.own(seen, self.camera, self.use.seen)
        for (ident, (first, spots, there, _)), looks in zip(found.items(), theirs, strict=True):
            looks = _clear(minutes[ident], rows[ident], looks)
            kind = "skater" if self.kinds[ident] == "unknown" else self.kinds[ident]
            yield _Path(ident, kind, first, spots, there, looks, self.camera, middle, self.use)

    def _files(self, done: dict[int, Written], order: list[int]) -> dict[int, bytes]:
        """Whole paths only, as many as the form's limits take."""
        count = self.made["files"]
        busy = np.zeros((count, MOMENTS), np.int64)
        rows, values = np.zeros(count, np.int64), np.zeros(count, np.int64)
        within: dict[int, list[int]] = defaultdict(list)
        for ident in order:
            one = done[ident]
            spans: list[tuple[int, slice]] = []
            for minute in range(count):
                low, high = span(one, minute)
                if low < high:
                    start = one.first + low - minute * MOMENTS
                    spans.append((minute, slice(start, start + high - low)))
            if all(
                rows[minute] < MAX_IN_MINUTE
                and values[minute] + part.stop - part.start <= MAX_VALUES
                and busy[minute, part].max() < MAX_AT_ONCE
                for minute, part in spans
            ):
                for minute, part in spans:
                    rows[minute] += 1
                    values[minute] += part.stop - part.start
                    busy[minute, part] += 1
                    within[minute].append(ident)

        def packed(minute: int) -> bytes:
            mine = sorted(within[minute])
            return pack({"v": 1, "rows": [row(p, done[p], minute) for p in mine]})

        if not within:
            return {}
        files = {minute: packed(minute) for minute in range(count)}
        while True:
            large = [n for n, data in files.items() if len(data) > PARTS["body"].packed]
            if not large and sum(map(len, files.values())) <= _MOST:
                return files
            last = next(p for p in reversed(order) if any(p in within[n] for n in large or files))
            for minute in [n for n, mine in within.items() if last in mine]:
                within[minute].remove(last)
                files[minute] = packed(minute)
