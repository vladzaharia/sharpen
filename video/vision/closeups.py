"""Same-exposure sweater close-ups for private analysis stills only."""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

if TYPE_CHECKING:
    from .windows import Proposal

Box = tuple[int, int, int, int]
Layout = dict[int, tuple[list[Box], set[Box]]]
Pixels = NDArray[np.uint8]


def layouts(proposal: Proposal) -> Layout:
    """Supply only positions on the current picture, without a number, identity or rank."""
    src = proposal.source
    if (
        not src.review_prints
        or not src.window
        or src.angle != "rink"
        or not src.panorama
        or src.panorama.size[0] <= 1280
        or src.panorama.size[1] % 2 != 0
    ):
        return {}
    result: Layout = {}
    for frame in proposal.frames:
        candidates = [p for p in frame.players.values() if p.native_box is not None]
        boxes = [p.native_box for p in candidates if p.native_box is not None]
        # Draw all eligible raw impressions, regardless of the roster. Never use
        # an inferred number, color, or position from another point on a path.
        targets = {
            p.native_box
            for p in candidates
            if p.native_box is not None and p.number is not None and p.stamp is not None
        }
        if targets:
            result[frame.pts] = (boxes, targets)
    return result


def compose(native: Pixels, boxes: list[Box], targets: set[Box]) -> Pixels | None:
    """Keep the full view. A centered tick aligns each crop under its source.

    A review picture is at most 1280x720 and the strip takes 80 rows. A picture
    higher than 2:1 is made narrower to leave them, and stands in the middle."""
    height, width = native.shape[:2]
    fit = min(1280 / width, 640 / height)
    cols, rows = round(width * fit), round(height * fit)
    margin = (1280 - cols) // 2
    result = None
    ordered = sorted(
        (margin + round((x + w / 2) * cols / width), (x, y, w, h)) for x, y, w, h in targets
    )
    for i, (center, box) in enumerate(ordered):
        x, y, w, h = box
        if (
            box not in boxes
            or h < 40
            or w < 14
            or min(x, y) <= 0
            or x + w >= width
            or y + h >= height
        ):
            continue
        # Two players on the same vertical can look like a single target
        # from below the picture. Omit the detail if either could own it.
        if any(
            abs((u + a / 2) - (x + w / 2)) < max(3 * width / cols, 0.4 * max(a, w))
            for u, v, a, b in boxes
            if (u, v, a, b) != box
        ):
            continue
        previous = ordered[i - 1][0] if i else -center
        following = ordered[i + 1][0] if i + 1 < len(ordered) else 2560 - center
        room = min(51, min(center - previous, following - center) // 2 - 2)
        if room < 14:
            continue
        top, bottom = y + round(0.12 * h), y + round(0.535 * h)
        scale = min(72 / (bottom - top), 2 * room / w)
        if scale <= cols / width or scale * (bottom - top) < 28:
            continue
        pw, ph = 2 * int(w * scale / 2), round((bottom - top) * scale)
        if pw < 2:
            continue
        if result is None:
            result = np.zeros((rows + 80, 1280, 3), np.uint8)
            result[:rows, margin : margin + cols] = cv.resize(
                native, (cols, rows), interpolation=cv.INTER_AREA
            )
        left = center - pw // 2
        result[rows + 6 : rows + 6 + ph, left : left + pw] = cv.resize(
            native[top:bottom, x : x + w],
            (pw, ph),
            interpolation=cv.INTER_AREA if scale < 1 else cv.INTER_LINEAR,
        )
        result[rows + 1 : rows + 5, center - 1 : center + 1] = 220
    return result


def stills(
    raw: Path, size: tuple[int, int], view: tuple[int, int], pts: list[int], layout: Layout
) -> bool:
    """Consume one native I420 picture at a time. Do not retain the intermediate."""
    w, h = size
    stride = w * h * 3 // 2
    used = False
    if raw.stat().st_size != stride * len(pts):
        raise ValueError("Unexpected picture count")
    with raw.open("rb") as film:
        for i, t in enumerate(pts, 1):
            planar = np.frombuffer(film.read(stride), np.uint8).reshape(h * 3 // 2, w)
            picture = np.asarray(cv.cvtColor(planar, cv.COLOR_YUV2BGR_I420), dtype=np.uint8)
            frame = compose(picture, *layout.get(t, ([], set())))
            if frame is None:
                frame = np.asarray(
                    cv.resize(picture, view, interpolation=cv.INTER_AREA), dtype=np.uint8
                )
            else:
                used = True
            if not cv.imwrite(
                str(raw.parent / f"frame-{i}.jpg"), frame, [cv.IMWRITE_JPEG_QUALITY, 95]
            ):
                raise ValueError("Still unavailable")
    return used
