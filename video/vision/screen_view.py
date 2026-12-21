"""Optional fixed framing of the active side for one blind screening pass."""

from __future__ import annotations

from itertools import pairwise

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .media import Image

# Use only measured frames, and only as a set. A single, fixed field of view
# keeps changes of camera position from looking like changes in player spacing.
_ACTION_SIZE = 672, 364
_FULL = (640, 1280, 3)


def _extent(weights: NDArray[np.float64]) -> tuple[int, int]:
    sums = np.cumsum(weights)
    low, high = np.searchsorted(sums, sums[-1] * np.array([0.05, 0.95]))
    return int(low), int(high)


def _framing(images: list[Image]) -> tuple[int, int, int, int] | None:
    if not 4 <= len(images) <= 8 or any(im.shape != _FULL for im in images):
        return None
    grays = [
        cv.GaussianBlur(cv.resize(cv.cvtColor(im, cv.COLOR_BGR2GRAY), (640, 320)), (3, 3), 0)
        for im in images
    ]
    # Ignore small changes in reflections and compression. Each active
    # transition has equal weight, so one burst cannot steer a whole window.
    total = np.zeros((320, 640), np.float64)
    edges = []
    for first, second in pairwise(grays):
        mask = cv.absdiff(first, second) > 24
        if mask.mean() > 0.10:
            return None
        mask[:40] = False
        mask[280:] = False
        changed = int(mask.sum())
        if changed < 160:
            continue
        total += mask / changed
        edges.append((mask, changed))
    if len(edges) < len(images) // 2:
        return None
    x0, x1 = _extent(total.sum(axis=0))
    y0, y1 = _extent(total.sum(axis=1))
    # Fit movement and some lead space, preserving aspect ratio. When the
    # play is too spread out, retain the wide view on both readers.
    units = max(14, (x1 - x0 + 88 + 23) // 24, (y1 - y0 + 52 + 12) // 13)
    if units > 19:
        return None
    width, height = units * 24, units * 13
    left = max(0, min(640 - width, (x0 + x1 - width) // 2))
    top = max(0, min(320 - height, (y0 + y1 - height) // 2))
    if any(
        mask[top : top + height, left : left + width].sum() < changed * 0.75
        for mask, changed in edges
    ):
        return None
    return left * 2, top * 2, width * 2, height * 2


def action_views(images: list[Image]) -> list[bytes] | None:
    field = _framing(images)
    if field is None:
        return None
    x, y, w, h = field
    result = []
    for image in images:
        view = cv.resize(image[y : y + h, x : x + w], _ACTION_SIZE, interpolation=cv.INTER_AREA)
        ok, jpeg = cv.imencode(".jpg", view, [cv.IMWRITE_JPEG_QUALITY, 91])
        if not ok or not jpeg.size:
            return None
        result.append(jpeg.tobytes())
    return result
