"""Sweater numbers in two steps, each with an honest certainty. The files are private.

A small network says whether a sweater shows anything to read, and a second one
reads where it does. Only film of the whole rink was measured. The follower keeps
`digits`, which also tells the ink and its place on the shirt.
"""

from __future__ import annotations

import math
import os
import weakref
from collections import Counter
from collections.abc import Iterable, Sequence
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
# Closer reads of one skater are not two independent ones.
_APART = 0.3
_BATCH = 8
# Rest after a sure number: 99 to 1 ahead of the next one, then a look every 2 s.
_LEAD = math.log(99)
_REST = 2.0
# The same skater from one look to the next: the boxes overlap this much.
_SAME = 0.3

Said = tuple[int, float]  # Number, and the chance that it is right.


class Numbers:
    """Both networks, and what they said of the last picture."""

    def __init__(self, first: cv.dnn.Net, second: cv.dnn.Net) -> None:
        self._first, self._second = first, second
        self._picture: weakref.ref[Image] | None = None
        self._said: dict[Box, Said | None] = {}
        self._failed = False

    def look(
        self, picture: Image, boxes: Sequence[Box], others: Iterable[Box]
    ) -> dict[Box, Said] | None:
        """What is read in the clear boxes of one look. None: the networks cannot say.

        `boxes` leaves out whoever is marked as shared by two bodies. `others` is
        everybody in the look: a skater hidden behind one of them is not read. A box
        asked about again for the same picture is not read again.
        """
        if self._failed:
            return None
        self._turn(picture)
        everybody = list(others)
        clear = [box for box in boxes if not hidden(box, everybody)]
        new = list(dict.fromkeys(box for box in clear if box not in self._said))
        if new:
            try:
                self._read(picture, new)
            except (cv.error, ValueError):
                # A model's file never ends a review. Today's reader goes on.
                self._failed = True
                return None
        return {box: said for box in clear if (said := self._said[box]) is not None}

    def rest(self, picture: Image, boxes: Iterable[Box]) -> None:
        """Nobody reads these boxes of this picture."""
        self._turn(picture)
        self._said.update(dict.fromkeys(boxes))

    def _turn(self, picture: Image) -> None:
        if self._picture is None or self._picture() is not picture:
            self._picture, self._said = weakref.ref(picture), {}

    def _read(self, picture: Image, boxes: list[Box]) -> None:
        cuts = [_cut(picture, box) for box in boxes]
        ink = 1 - _chances(self._first, cuts)[:, 100]
        ask = [i for i, value in enumerate(ink) if value >= _INK]
        said: list[Said | None] = [None] * len(boxes)
        if ask:
            for i, chance in zip(ask, _chances(self._second, [cuts[i] for i in ask]), strict=True):
                number = int(chance[:100].argmax())
                p = min(float(chance[number]), 0.999)
                if p >= _SEEN:
                    odds = math.log(p / (1 - p))
                    said[i] = (
                        number,
                        1 / (1 + math.exp(0.481 - 0.808 * odds + 1.056 * (number < 10))),
                    )
        self._said.update(zip(boxes, said, strict=True))


@dataclass(slots=True)
class _Seen:
    """One skater from look to look, as far as the boxes alone tell."""

    sums: dict[int, float] = field(default_factory=dict)
    due: float = 0.0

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
    ) -> dict[Box, Said]:
        """What is read in this look's clear boxes, leaving out whoever rests."""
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
        reader.rest(picture, resting)
        said = reader.look(picture, [b for b in boxes if b not in resting], others) or {}
        for box, skater in seen.items():
            if box in resting or hidden(box, others):
                continue
            if box in said:
                number, sure = said[box]
                odds = math.log(sure / (1 - min(sure, 0.999)))
                skater.sums[number] = skater.sums.get(number, 0.0) + odds
            if skater.sure():
                skater.due = at + _REST
        return said


def _overlap(one: Box, other: Box) -> float:
    x, y, w, h = one
    a, b, c, d = other
    both = max(0, min(x + w, a + c) - max(x, a)) * max(0, min(y + h, b + d) - max(y, b))
    return both / (w * h + c * d - both) if both else 0.0


def together(reads: Iterable[tuple[float, int, float]]) -> Said | None:
    """One number for all (film seconds, number, certainty) of one skater."""
    kept: list[tuple[float, int, float]] = []
    for at, number, sure in sorted(reads, key=lambda r: (-r[2], r[0], r[1])):
        if all(abs(at - other) >= _APART - 1e-6 for other, _, _ in kept):
            kept.append((at, number, sure))
    sums = np.zeros(100)
    for _, number, sure in kept:
        sums[number] += math.log1p(sure / (1 - min(sure, 0.995)))
    second, best = np.sort(sums)[-2:].tolist()
    if best <= 0:
        return None
    number = int(sums.argmax())
    score = (
        0.727
        + 2.025 * math.log(best + 0.05)
        - 1.775 * second / (best + 0.05)
        - 0.291 * (number < 10)
    )
    return number, 1 / (1 + math.exp(-score))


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
            _chances(net, [np.zeros((112, 128, 3), np.uint8)])
        except (cv.error, ValueError):
            return None
        nets.append(net)
        shas.append((name, model.sha))
    for name, sha in shas:
        weights.opened(name, sha)
    return Numbers(*nets)
