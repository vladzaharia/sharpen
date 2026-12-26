"""One picture of small looks at a goalie's net around the moment he went down."""

from __future__ import annotations

from bisect import bisect_left
from dataclasses import dataclass
from pathlib import Path
from statistics import median

import cv2 as cv
import numpy as np

# Ten looks 0.15 s apart, five to a row: 840 x 252, 270 picture tokens.
LOOKS, COLUMNS, STEP_US = 10, 5, 150_000
CELL_W, CELL_H, LABEL = 168, 112, 14
FEWEST = 6  # Slower film repeats times: fewer than this is no sequence.
DOWN = 0.85  # His box is this much of its height of the second before: down.

Box = tuple[float, float, float, float]  # x, y, width, height as parts of the picture


@dataclass(frozen=True, slots=True)
class Strip:
    pts: list[int]
    ms: list[int]  # From the focus of the clip.
    crop: tuple[int, int, int, int]  # width, height, x, y in the camera's own pixels


def _his(boxes: list[Box], x: float, bottom: float, tall: float) -> list[float]:
    """Heights of the boxes that stand where this goalie does. There are two goalies."""
    return [
        h
        for a, b, w, h in boxes
        if abs(a + w / 2 - x) < tall and abs(b + h - bottom) < tall / 2
    ]


def fall(looks: list[tuple[int, list[Box]]]) -> tuple[int, float, float, float] | None:
    """The sharpest fall of a goalie's box: look, his middle, his feet, his height."""
    best: tuple[float, tuple[int, float, float, float]] | None = None
    for i, (ms, boxes) in enumerate(looks):
        for x, y, w, h in boxes:
            middle, bottom = x + w / 2, y + h
            # One height for him: twice this box if he is down, which keeps a neighbour out.
            stood = [
                tall
                for then, others in looks[:i]
                if ms - then <= 1000
                for tall in _his(others, middle, bottom, 2 * h)
            ]
            if len(stood) < 2:
                continue
            high = median(stood)
            low = median(
                [h]
                + [t for _, others in looks[i + 1 : i + 3] for t in _his(others, middle, bottom, high)]
            )
            drop = 1 - low / high
            if low <= DOWN * high and (best is None or drop > best[0]):
                best = drop, (i, middle, bottom, high)
    return best[1] if best else None


def plan(
    looks: list[tuple[int, int, list[Box]]],  # pts, ms, goalies
    film: list[int],  # pts of every picture the job holds
    tick: float,  # microseconds of one pts
    size: tuple[int, int],
    focus: int,
    end: int,
) -> Strip | None:
    found = fall([(ms, boxes) for _, ms, boxes in looks])
    if found is None:
        return None
    i, middle, bottom, tall = found
    pts: list[int] = []
    for k in range(LOOKS):
        wanted = looks[i][0] + (k - (LOOKS - 1) / 2) * STEP_US / tick
        at = bisect_left(film, wanted)
        near = min(film[max(0, at - 1) : at + 1], key=lambda t: abs(t - wanted))
        if looks[0][0] <= near < end and near not in pts:
            pts.append(near)
    if len(pts) < FEWEST:
        return None
    width, height = size
    # Two of his heights high, the net behind and the ice in front. Never enlarged
    # beyond twice, and in even numbers for the film's colour planes.
    h = min(height, max(CELL_H // 2, 2 * tall * height)) // 2 * 2
    w = min(width, max(CELL_W // 2, h * CELL_W / CELL_H)) // 2 * 2
    x = min(width - w, max(0, middle * width - w / 2)) // 2 * 2
    y = min(height - h, max(0, bottom * height - 0.7 * h)) // 2 * 2
    ms = [round((t - focus) * tick / 1000) for t in pts]
    return Strip(pts, ms, (int(w), int(h), int(x), int(y)))


def compose(raw: Path, strip: Strip, target: Path) -> None:
    """Lay the cut looks left to right, top to bottom, each with its time under it."""
    looks = np.frombuffer(raw.read_bytes(), np.uint8).reshape(-1, CELL_H, CELL_W, 3)
    if len(looks) != len(strip.pts):
        raise ValueError("Unexpected picture count")
    rows = -(-len(looks) // COLUMNS)
    sheet = np.zeros((rows * (CELL_H + LABEL), COLUMNS * CELL_W, 3), np.uint8)
    for n, (look, ms) in enumerate(zip(looks, strip.ms, strict=True)):
        top, left = n // COLUMNS * (CELL_H + LABEL), n % COLUMNS * CELL_W
        sheet[top : top + CELL_H, left : left + CELL_W] = look
        cv.putText(
            sheet,
            f"{ms:+d}",
            (left + 60, top + CELL_H + LABEL - 3),
            cv.FONT_HERSHEY_SIMPLEX,
            0.38,
            (255, 255, 255),
            1,
            cv.LINE_AA,
        )
    if not cv.imwrite(str(target), sheet, [cv.IMWRITE_JPEG_QUALITY, 95]):
        raise ValueError("Strip unavailable")
