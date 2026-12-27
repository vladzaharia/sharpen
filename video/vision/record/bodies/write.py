"""From the stances of one path to its rows in the record's body files."""

from __future__ import annotations

from typing import Any, NamedTuple

import numpy as np
import numpy.typing as npt

from vision.record.bodies.fill import Body
from vision.record.bodies.join import Ints
from vision.record.bodies.space import Bools, Floats
from vision.record.body import (
    _BODY,
    _BONES,
    _STICK,
    _STICK_BONES,
    MOMENTS,
    STEP_A_FOOT,
    USUAL,
)

type Bytes = npt.NDArray[np.uint8]

# Every body has the one usual size: over a path its bones together may be this many
# feet off it. A file that shows more could tell somebody's own size.
_OFF = 0.15
_TOTAL = sum(length for _, _, length in USUAL)
_GONE = ord("-")


class Written(NamedTuple):
    """One path, m moments of the bodies, a fifth of a second apart."""

    first: int  # From the start of the film.
    values: Ints  # m x 57: the body's 42, skates' 4, head's 2, stick's 9.
    how: Bytes  # m x 20, as they are written.
    sure: Bytes  # m x 20, as they are written.
    stick: bool


def _lengths(steps: Ints, bones: tuple) -> Floats:
    a, b = np.array([bone[0] for bone in bones]), np.array([bone[1] for bone in bones])
    return np.sqrt(((steps[:, a] - steps[:, b]) ** 2).sum(-1)) / STEP_A_FOOT


def _fits(steps: Ints, limits: tuple, bones: tuple) -> Bools:
    """Which moments the form takes: every point near enough, every bone long enough."""
    low, high = np.array(limits).T
    long = _lengths(steps, bones)
    least, most = np.array([bone[2:] for bone in bones]).T
    near = ((steps >= low) & (steps <= high)).all((1, 2))
    return near & ((long >= least) & (long <= most)).all(1)


def _threes(turns: Floats) -> Ints:
    return 3 * np.round(np.degrees(turns) / 3).astype(np.int64)


def write(first: int, spots: Floats, there: Bools, kind: str, body: Body) -> Written | None:
    """first is the moment of the first spot, from the film's start. there: it has a place.

    None for a path whose bodies would show a size of their own: it goes without.
    """
    n = len(spots)
    at = np.arange(first % 2, n, 2)
    level = np.column_stack((spots, np.zeros(n)))[:, None]
    steps = np.round((body.points - level)[at] * STEP_A_FOOT).astype(np.int64)
    if len(at) and abs(_lengths(steps[:, :14], USUAL).sum(1).mean() - _TOTAL) > _OFF:
        return None
    gone = ~there[at] | ~_fits(steps[:, :14], _BODY, _BONES)
    bones = _STICK_BONES[kind == "goalie"]
    lost = gone | (not body.stick) | ~_fits(steps[:, 14:], _STICK, bones)

    # Seen: at this moment, or at the one before or after it.
    around = np.pad(body.chance, ((1, 1), (0, 0)))
    beside = np.maximum(around[at], around[at + 2])
    seen = np.where(body.chance[at] > 0, body.chance[at], beside)
    how = np.where(seen > 0, ord("s"), np.where(body.worked[at], ord("w"), ord("f")))
    chance = np.where(seen > 0, seen, body.likely[at])
    sure = ord("0") + np.clip(np.floor(chance * 10), 0, 9)
    for marks, away in ((slice(17), gone), (slice(17, 20), lost)):
        how[away, marks], sure[away, marks] = _GONE, ord("0")

    angles = np.zeros((len(at), 6), np.int64)
    angles[:, ::2] = _threes(np.unwrap(body.turns[at], axis=0))
    angles[:, 1::2] = _threes(body.tips[at])
    values = (steps[:, :14].reshape(-1, 42), angles, steps[:, 14:].reshape(-1, 9))
    return Written(
        (first + first % 2) // 2,
        np.concatenate(values, 1),
        how.astype(np.uint8),
        sure.astype(np.uint8),
        not lost.all(),
    )


def span(written: Written, minute: int) -> tuple[int, int]:
    """The path's first and last body in this minute, one past it, as moments of `written`."""
    low = max(0, minute * MOMENTS - written.first)
    high = max(low, (minute + 1) * MOMENTS - written.first)
    there = np.flatnonzero(written.how[low:high, 0] != _GONE)
    return (low + int(there[0]), low + int(there[-1]) + 1) if len(there) else (low, low)


def _steps(values: Ints, gone: Bools) -> list[list[int]]:
    """The first value, then steps. Where nothing is the value before it stays."""
    last = np.maximum.accumulate(np.where(gone, -1, np.arange(len(gone))))
    held = np.where((last >= 0)[:, None], values[last], 0)
    return np.diff(held, axis=0, prepend=0).T.tolist()


def row(path: int, written: Written, minute: int) -> dict[str, Any]:
    """The path's row in this minute, in which it has a body."""
    low, high = span(written, minute)
    how, values = written.how[low:high], written.values[low:high].copy()
    values[:, 42:48:2] -= values[0, 42:48:2] // 360 * 360
    gone, lost = how[:, 0] == _GONE, how[:, 17] == _GONE
    lists = _steps(values[:, :48], gone)
    stick = written.stick and not lost.all()
    return {
        "id": path,
        "from": written.first + low - minute * MOMENTS,
        "body": lists[:42],
        "skates": lists[42:46],
        "head": lists[46:],
        "stick": _steps(values[:, 48:], lost) if stick else None,
        "how": [one.tobytes().decode() for one in how.T],
        "sure": [one.tobytes().decode() for one in written.sure[low:high].T],
    }
