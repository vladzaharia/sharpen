"""What one look at a box says about who it is: a striped shirt, a goalie, a skater.

One look is weak. `record/paths.py` votes over a whole path. Only the shirt is
looked at here, never a face or a body; the goalie is the finder's own naming.
"""

from __future__ import annotations

from collections.abc import Sequence

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .media import Image

NOTHING, STRIPED, GEAR, PLAIN = range(4)
# The finder's own kinds: a person, a goalie, an official.
_PERSON, _GOALIE, _OFFICIAL = range(3)

_MIN_HIGH = 40  # A box lower than this shows no stripes.
_TALL = 90  # Higher boxes are shrunk to this: a skater on a rink camera.
# Fitted on 210 public HockeyAI pictures (referees against players), checked on 210 more.
_WEIGHTS = np.array([7.894, 1.125, -4.08, -1.42, 7.612, -6.77, 2.173, -6.336, -0.695, -7.835])
_AGREED = 0.5  # Stripes that are enough where the finder says official too.
_ALONE = 0.7  # Stripes that are enough by themselves.
_LEAST_SPREAD = 40  # Grays between the dark and the light of a striped shirt.


def _turns(state: NDArray[np.int64]) -> float:
    """How often a row goes from dark to light or back, over all rows."""
    return float(np.mean([np.count_nonzero(np.diff(row[row != 0])) for row in state]))


def _striped(crop: Image) -> float:
    """The chance that the shirt in this box is an official's."""
    k = min(1.0, _TALL / crop.shape[0])
    size = (max(4, round(crop.shape[1] * k)), round(crop.shape[0] * k))
    crop = cv.resize(crop, size, interpolation=cv.INTER_AREA)
    torso = cv.resize(crop, (48, 96), interpolation=cv.INTER_LINEAR)[18:48, 12:36]
    pale = float(np.mean(cv.cvtColor(torso, cv.COLOR_BGR2HSV)[:, :, 1] < 70))
    gray = cv.cvtColor(torso, cv.COLOR_BGR2GRAY).astype(float)
    low, high = np.percentile(gray, [15, 85])
    middle, spread = (low + high) / 2, high - low
    state = np.where(gray > middle + spread * 0.2, 1, np.where(gray < middle - spread * 0.2, -1, 0))
    across = _turns(state) / 6
    down = _turns(state.T) * 24 / 30 / 6
    # A plain black shirt scores high on its darkness alone: no stripes, no official.
    if spread < _LEAST_SPREAD:
        return 0.0
    features = [
        pale,
        min(spread, 160) / 160,
        across,
        down,
        np.abs(np.diff(gray, axis=1)).mean() / 40,
        np.abs(np.diff(gray, axis=0)).mean() / 40,
        np.mean(gray < 80),
        np.mean(gray > 150),
        pale * across,
        1.0,
    ]
    return float(1 / (1 + np.exp(-np.dot(_WEIGHTS, features))))


def hint(native: Image, boxes: NDArray[np.int64], kinds: Sequence[int] | None = None) -> list[int]:
    """One of NOTHING, STRIPED, GEAR, PLAIN for each x, y, w, h box of the picture.

    kinds are the finder's, where it names them. It calls coaches officials, so
    its word for an official counts only with stripes to show for it.
    """
    out = []
    for i, (x, y, w, h) in enumerate(boxes.tolist()):
        kind = _PERSON if kinds is None else kinds[i]
        crop = native[max(0, y) : max(0, y + h), max(0, x) : max(0, x + w)]
        if kind == _GOALIE:
            out.append(GEAR)
        elif crop.shape[0] < _MIN_HIGH or crop.shape[1] < 8:
            out.append(NOTHING)
        elif _striped(crop) >= (_AGREED if kind == _OFFICIAL else _ALONE):
            out.append(STRIPED)
        else:
            out.append(NOTHING if kind == _OFFICIAL else PLAIN)
    return out
