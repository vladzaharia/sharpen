"""Sweater numbers in two steps, each with an honest certainty. The files are private.

A small network says whether a sweater shows anything to read, and a second one
reads where it does. Only film of the whole rink was measured. The follower keeps
`digits`, which also tells the ink and its place on the shirt.
"""

from __future__ import annotations

import math
import os
import threading
import time
import weakref
from collections import Counter
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from processor import weights

from .detection import Box
from .media import Image

# A read at least this sure is right 99 times in 100: the line for one shown by itself.
SURE = 0.93
_SEEN, _INK = 0.2, 0.5
_BATCH = 8
# Rest after a sure number: 99 to 1 ahead of the next one, then a look every 2 s.
_LEAD = math.log(99)
_REST = 2.0
# Of the reads of one skater within 0.3 s only the surest counts.
_APART = 0.3
# The same skater from one look to the next: the boxes overlap this much.
_SAME = 0.3
# A review looks up numbers this often. In between, crops wait for a full batch.
REVIEW = 1.0
# All reading of one job together. Past it no more numbers are read.
LIMIT = 45 * 60.0
# One call of a network. It cannot be interrupted, so past this it is left to its
# thread and no more is read with these files.
CALL = 60.0
# This much film shows the search's pace.
_MEASURED = 10.0
# When the search of this job must have ended, on the monotonic clock.
_until = math.inf
# Nothing else is made beside the search: its pace holds for the rest of the film.
_steady = False

Said = tuple[int, float]  # Number, and the chance that it is right.
Tell = Callable[[Box, Said | None], None]
_Waiting = tuple[Image, Box, list[Tell], float]  # The last: its film second.


class Numbers:
    """Both networks, what they said of the last picture, and the crops that wait.

    The small network answers each look. The large one costs as much for one crop
    as for eight, so crops wait until there are eight, or until somebody must know.
    """

    def __init__(
        self, first: cv.dnn.Net, second: cv.dnn.Net, shas: Sequence[tuple[str, str]] = ()
    ) -> None:
        self._first, self._second, self._shas = first, second, shas
        self._picture: weakref.ref[Image] | None = None
        self._said: dict[Box, Said | None] = {}
        self._asked: dict[Box, _Waiting] = {}
        self._queue: list[_Waiting] = []
        self._spent = 0.0
        self._ran = False
        self._answered = False  # The large network has said something.
        self.failed = False  # A file could not say: today's reader goes on.
        self.stopped = False  # Past the time for reading: no more numbers are read.
        self.at = 0.0  # Film seconds of the look that is asked about.
        self.upto = math.inf  # The first film second that was left unread.
        # Where the pace is measured from: the time, the film second, and what reading
        # had taken by then.
        self._began: tuple[float, float, float] | None = None

    def ask(self, picture: Image, boxes: Sequence[Box], others: Iterable[Box], tell: Tell) -> None:
        """Say what is in the clear boxes of one look, now or when eight crops wait.

        `boxes` leaves out whoever is marked as shared by two bodies. `others` is
        everybody in the look: a skater hidden behind one of them is not read. A box
        asked about again for the same picture is not read again.
        """
        self._limit()
        if self.failed or self.stopped:
            self._miss()
            return
        self._turn(picture)
        everybody = list(others)
        new = []
        for box in dict.fromkeys(box for box in boxes if not hidden(box, everybody)):
            if box in self._said:
                tell(box, self._said[box])
            elif box in self._asked:
                self._asked[box][2].append(tell)
            else:
                new.append((box, _cut(picture, box)))
        if new:
            chances = self._chances(self._first, [cut for _, cut in new])
            if chances is None:
                return
            for (box, cut), ink in zip(new, 1 - chances[:, 100], strict=True):
                if ink >= _INK:
                    self._asked[box] = cut, box, [self._said.__setitem__, tell], self.at
                    self._queue.append(self._asked[box])
                else:
                    self._said[box] = None
                    tell(box, None)
        self._drain(_BATCH)
        self._limit()

    def flush(self) -> None:
        """Read whatever waits."""
        self._drain(1)
        self._limit()

    def look(
        self, picture: Image, boxes: Sequence[Box], others: Iterable[Box]
    ) -> dict[Box, Said] | None:
        """As `ask`, answered at once. None: the networks cannot say."""
        found: dict[Box, Said | None] = {}
        self.ask(picture, boxes, others, found.__setitem__)
        self.flush()
        if self.failed:
            return None
        return {box: said for box, said in found.items() if said is not None}

    def searched(self, done: float, film: float) -> None:
        """How much of the job's film is looked at. Reading never costs the search its end:
        once the rest of the film alone, without reading, takes all the time that is left,
        no more is read.
        """
        if self.failed or self.stopped or _until == math.inf:
            return
        now = time.monotonic()
        if not _steady:
            self._began = None
        elif self._began is None:
            self._began = now, done, self._spent
        if now < _until:
            if self._began is None:
                return
            start, first, spent = self._began
            if done - first < _MEASURED:
                return
            alone = now - start - (self._spent - spent)
            if now + (film - done) * alone / (done - first) <= _until:
                return
        self._stop()

    @property
    def ran(self) -> bool:
        return self._ran

    def read_upto(self) -> float | None:
        """The film second from which numbers are missing. None: nothing was left out,
        or the files failed before they read any, and today's reader went on.
        """
        if self.upto == math.inf or not (self.stopped or self._answered):
            return None
        return self.upto

    def named(self) -> None:
        """At the end of a film: for the review's versions, if the files read it."""
        if not self.failed and self._ran:
            for name, sha in self._shas:
                weights.opened(name, sha)
                if self.stopped and name == "numbers":
                    weights.opened("numbers-stopped", sha)

    def _limit(self) -> None:
        """Past the time for all reading, what waits is read out and reading stops."""
        if self._spent > LIMIT and not (self.failed or self.stopped):
            self._stop()

    def _stop(self) -> None:
        self._drain(1)
        self.stopped = True

    def _miss(self) -> None:
        self.upto = min(self.upto, self.at, *(waiting[3] for waiting in self._queue))

    def _turn(self, picture: Image) -> None:
        if self._picture is None or self._picture() is not picture:
            self._picture, self._said, self._asked = weakref.ref(picture), {}, {}

    def _drain(self, least: int) -> None:
        while not (self.failed or self.stopped) and len(self._queue) >= least:
            part = self._queue[:_BATCH]
            chances = self._chances(self._second, [waiting[0] for waiting in part])
            if chances is None:
                return
            self._answered = True
            self._queue = self._queue[_BATCH:]
            for (_, box, tells, _), chance in zip(part, chances, strict=True):
                said = _one(chance)
                for tell in tells:
                    tell(box, said)

    def _chances(self, net: cv.dnn.Net, cuts: list[Image]) -> NDArray[np.float32] | None:
        if self.failed:
            return None
        began = time.monotonic()
        try:
            out = _timed(net, cuts)
        except (cv.error, ValueError, TimeoutError):
            # A model's file never ends a review. Today's reader goes on.
            self._miss()
            self.failed, self._queue = True, []
            return None
        self._spent += time.monotonic() - began
        self._ran = True
        return out


def _one(chance: NDArray[np.float32]) -> Said | None:
    number = int(chance[:100].argmax())
    p = min(float(chance[number]), 0.999)
    if p < _SEEN:
        return None
    odds = math.log(p / (1 - p))
    return number, 1 / (1 + math.exp(0.481 - 0.808 * odds + 1.056 * (number < 10)))


@dataclass(slots=True)
class _Seen:
    """One skater from look to look, as far as the boxes alone tell."""

    sums: dict[int, float] = field(default_factory=dict)
    due: float = 0.0
    last: tuple[float, int, float] | None = None  # The latest read that counts.

    def add(self, at: float, number: int, odds: float) -> None:
        if self.last and at - self.last[0] < _APART - 1e-6:
            if odds <= self.last[2]:
                return
            self.sums[self.last[1]] -= self.last[2]
        self.sums[number] = self.sums.get(number, 0.0) + odds
        self.last = at, number, odds

    def sure(self) -> bool:
        first, second = sorted([0.0, 0.0, *self.sums.values()], reverse=True)[:2]
        return first - second > _LEAD


class Pace:
    """Who is looked at again. One for each film, fed every look in order.

    A path's name is known only long after the look, so the boxes of one look are
    tied to the last one's here. Whoever overlaps two, is hidden or is left out of
    a look starts over, so a change of skater is read at once.
    """

    def __init__(self) -> None:
        self._last: dict[Box, _Seen] = {}
        self._at = -math.inf

    def look(
        self,
        reader: Numbers,
        picture: Image,
        at: float,
        boxes: Sequence[Box],
        others: Sequence[Box],
        cut: bool,
        tell: Tell,
    ) -> None:
        """Ask about this look's clear boxes, leaving out whoever rests."""
        reader.at = at
        if cut or not 0 < at - self._at <= 0.300001:
            self._last = {}
        near = {box: [old for old in self._last if _overlap(box, old) >= _SAME] for box in boxes}
        claims = Counter(old for olds in near.values() for old in olds)
        seen: dict[Box, _Seen] = {}
        for box, olds in near.items():
            same = len(olds) == 1 and claims[olds[0]] == 1 and not hidden(box, others)
            seen[box] = self._last[olds[0]] if same else _Seen()
        self._last, self._at = seen, at
        resting = [box for box in boxes if at < seen[box].due - 1e-6]

        def heard(box: Box, said: Said | None) -> None:
            skater = seen[box]
            if said is not None:
                number, sure = said
                skater.add(at, number, math.log(sure / (1 - sure)))
                tell(box, said)
            if skater.sure():
                skater.due = max(skater.due, at + _REST)

        reader.ask(picture, [b for b in boxes if b not in resting], others, heard)


def _overlap(one: Box, other: Box) -> float:
    x, y, w, h = one
    a, b, c, d = other
    both = max(0, min(x + w, a + c) - max(x, a)) * max(0, min(y + h, b + d) - max(y, b))
    return both / (w * h + c * d - both) if both else 0.0


def hidden(box: Box, others: Iterable[Box]) -> bool:
    """Somebody in front covers more than half of the smaller box. The lower edge tells who."""
    x, y, w, h = box
    for a, b, c, d in others:
        if b + d > y + h:
            over = max(0, min(x + w, a + c) - max(x, a)) * max(0, min(y + h, b + d) - max(y, b))
            if over > 0.5 * min(w * h, c * d):
                return True
    return False


def _cut(picture: Image, box: Box) -> Image:
    x, y, w, h = box
    a, b = 128 / (0.56 * h), 112 / (0.479 * h)
    move = np.array([[a, 0, 64 - (x + w / 2) * a], [0, b, -(y + 0.066 * h) * b]], np.float32)
    cut = cv.warpAffine(
        picture, move, (128, 112), flags=cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE
    )
    return np.asarray(cut, np.uint8)


def _timed(net: cv.dnn.Net, cuts: list[Image]) -> NDArray[np.float32]:
    done: list[NDArray[np.float32] | Exception] = []

    def call() -> None:
        try:
            done.append(_chances(net, cuts))
        except Exception as error:  # noqa: BLE001 - raised again by the caller
            done.append(error)

    thread = threading.Thread(target=call, daemon=True)
    thread.start()
    thread.join(CALL)
    if not done:
        raise TimeoutError
    if isinstance(done[0], Exception):
        raise done[0]
    return done[0]


def _chances(net: cv.dnn.Net, cuts: list[Image]) -> NDArray[np.float32]:
    """Always eight at once, the last eight filled up with zeros."""
    out = []
    for i in range(0, len(cuts), _BATCH):
        part = cuts[i : i + _BATCH]
        batch = np.zeros((_BATCH, 3, 112, 128), np.float32)
        batch[: len(part)] = np.stack(part).transpose(0, 3, 1, 2)
        net.setInput(batch)
        chance = np.asarray(net.forward(), np.float32)
        if chance.shape != (_BATCH, 101) or not ((chance >= 0) & (chance <= 1.001)).all():
            raise ValueError("Invalid number model")
        out.append(chance[: len(part)].copy())
    return np.concatenate(out)


def forget() -> None:
    """Before each job: its own time for reading."""
    finish_by(math.inf)
    _open.cache_clear()


def finish_by(until: float, *, steady: bool = False) -> None:
    """When the search must have ended. `steady` once nothing is made beside it."""
    global _until, _steady
    _until, _steady = until, steady


def reader() -> Numbers | None:
    """The store's two files, opened once. None: everything goes on as without them."""
    folder = os.environ.get("HONE_MODELS")
    return _open(folder) if folder else None


@cache
def _open(folder: str) -> Numbers | None:
    nets, shas = [], []
    for name in ("numbers-first", "numbers"):
        model = weights.ready(Path(folder).parent, name)
        if model is None:
            return None
        try:
            # The classic engine cannot load the reader.
            net = cv.dnn.readNetFromONNX(np.frombuffer(model.data, np.uint8), cv.dnn.ENGINE_NEW)
            # Some files open and fail only at their first look. Let that one be blank.
            _timed(net, [np.zeros((112, 128, 3), np.uint8)])
        except (cv.error, ValueError, TimeoutError):
            return None
        nets.append(net)
        shas.append((name, model.sha))
    return Numbers(nets[0], nets[1], shas)
