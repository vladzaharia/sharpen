"""Things of the rink the finder keeps taking for somebody: a goal, a mat, a post.

A thing gives the same box in look after look, nearly always a weak one. Left alone, a
path whose skater has gone by stays with it. Somebody who stands still sways: their
boxes lie about, however long they stay. So a spot is a thing only when most of the
weak boxes about it are the same one, and are so from the first of many looks to the
last: somebody may stand still for a minute or two. A sure box is never taken away.
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

from .paths import ContactPoint

type Spot = tuple[float, float, float]  # The middle of a box and its height, in steps.

_STEP = 1 / 1280  # Of the picture's width.
_ALIKE = 1.5  # Steps from the middle one, across and up.
_ABOUT = 6.5
_TALL = 0.2  # How much taller or shorter, as a share.
_LOOKS = 150  # Half a minute.
_LEAST = 1200  # Four minutes, or nothing is told.
_PARTS = 10  # Of all looks, and in how many of them it is seen.
_IN = 9
_SHARE = 0.1  # Of all looks.
_MOST = 0.8  # Of the weak boxes about it.


def _spots(points: Sequence[ContactPoint], width: int) -> np.ndarray:
    boxes = np.array([p.box for p in points], float).reshape(-1, 4) / (width * _STEP)
    return np.column_stack((boxes[:, :2] + boxes[:, 2:] / 2, boxes[:, 3]))


def _on(spots: np.ndarray, thing: Spot) -> np.ndarray:
    off = np.abs(spots[:, :2] - thing[:2]).max(1)
    return (off <= _ALIKE) & (np.abs(spots[:, 2] / thing[2] - 1) <= _TALL)


def things(rows: Sequence[Sequence[ContactPoint]], width: int) -> list[Spot]:
    """The spots that are a thing, from many looks of one camera that stands still."""
    if len(rows) < _LEAST:
        return []
    seen = [(i, p) for i, row in enumerate(rows) for p in row if not p.strong]
    looks = np.array([i for i, _ in seen], int)
    spots = _spots([p for _, p in seen], width)
    least = max(_LOOKS, _SHARE * len(rows))
    out: list[Spot] = []
    cells, count = np.unique(spots[:, :2] // 1, axis=0, return_counts=True)
    # A spot this narrow has a ninth of its boxes, or more, in one cell.
    for cell in cells[count >= least / 9][np.argsort(-count[count >= least / 9])]:
        near = spots[np.abs(spots[:, :2] - cell - 0.5).max(1) <= _ALIKE]
        thing = tuple(np.median(near, axis=0).tolist())
        if any(_on(np.array([thing]), other)[0] for other in out):
            continue
        on = _on(spots, thing)
        same = int(on.sum())
        about = int((np.abs(spots[:, :2] - thing[:2]).max(1) <= _ABOUT).sum())
        if same < least or same < _MOST * about:
            continue
        if len(np.unique(looks[on] * _PARTS // len(rows))) >= _IN:
            out.append(thing)
    return out


def without(points: list[ContactPoint], known: Sequence[Spot], width: int) -> list[ContactPoint]:
    """The points of one look, less the weak ones on a thing."""
    if not known or not points:
        return points
    spots = _spots(points, width)
    on = np.any([_on(spots, thing) for thing in known], axis=0)
    return [p for p, o in zip(points, on, strict=True) if p.strong or not o]
