"""What the puck finders saw, as it is handed to the record.

A finder's sightings lie beside the film's other findings, as the numbers'
reads do. A place is on the picture the rink's map was made for, and a time is
in film seconds. A finder that did not run is None, which is not the same as
one that looked and found nothing.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import NamedTuple

import numpy as np

# Film seconds, across, down, how sure from 0 to 1.
type Found = tuple[float, float, float, float]

# In one tenth of a second. A finder has some fifty; far more is a broken one.
MOST_AT_ONCE = 64
# A list of one finder: ninety minutes at ten looks a second, every look full.
MOST = 90 * 60 * 10 * MOST_AT_ONCE
_MOST_SPANS = 10_000


class Finder(NamedTuple):
    # Each place's last number is the finder's own probability that it is the puck.
    # The stretches of film it looked at, from and to, in order.
    looked: Sequence[tuple[float, float]]
    found: Sequence[Found]
    # Candidates under the finder's bar. The search weighs them with the rest.
    under: Sequence[Found] = ()


class Sightings(NamedTuple):
    own: Finder | None = None  # our own small finder
    two: Finder | None = None  # the second one
    judge: bytes | None = None  # the weights of the search's judge, checked


class Checked(NamedTuple):
    looked: np.ndarray  # (n, 2)
    found: np.ndarray  # (n, 4)
    under: np.ndarray  # (n, 4)


def _table(rows: object, width: int, most: int) -> np.ndarray:
    if not isinstance(rows, Sequence | np.ndarray) or len(rows) > most:
        raise ValueError("sightings_size")
    table = np.asarray(rows, dtype=float) if len(rows) else np.empty((0, width))
    if table.ndim != 2 or table.shape[1] != width or not np.isfinite(table).all():
        raise ValueError("sightings_form")
    return table


def _found(rows: object, seconds: float, picture: tuple[int, int]) -> np.ndarray:
    table = _table(rows, 4, MOST)
    if not len(table):
        return table
    at, across, down, sure = table.T
    if np.any(np.diff(at) < 0) or at[0] < 0 or at[-1] > seconds:
        raise ValueError("sightings_time")
    for values, top in ((across, picture[0]), (down, picture[1]), (sure, 1)):
        if values.min() < 0 or values.max() > top:
            raise ValueError("sightings_range")
    if np.unique(np.floor(at * 10), return_counts=True)[1].max() > MOST_AT_ONCE:
        raise ValueError("sightings_crowd")
    return table


def checked(
    sightings: Sightings | None, seconds: float, picture: tuple[int, int]
) -> dict[str, Checked] | None:
    """The finders that ran, or None where the record gets no puck.

    One broken list voids the whole hand-over: nothing is mended or half used.
    """
    if sightings is None:
        return None
    out: dict[str, Checked] = {}
    try:
        for name, finder in (("own", sightings.own), ("two", sightings.two)):
            if finder is None:
                continue
            looked = _table(finder.looked, 2, _MOST_SPANS)
            edges = looked.ravel()
            if len(edges) and (np.any(np.diff(edges) < 0) or edges[0] < 0 or edges[-1] > seconds):
                raise ValueError("sightings_time")
            out[name] = Checked(
                looked,
                _found(finder.found, seconds, picture),
                _found(finder.under, seconds, picture),
            )
    except (ValueError, TypeError, OverflowError):
        return None
    had = [len(finder.found) + len(finder.under) for finder in out.values()]
    return out if had and all(had) else None
