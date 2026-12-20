"""Anonymous detections from overlapping native rink views, without venue calibration."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import NamedTuple

import cv2 as cv
import numpy as np

from .detection import Box, Detector, Player, Scored, describe
from .jersey import Palette
from .media import Image

PANO_SIZE = (3840, 1920)


class _Tile(NamedTuple):
    left: int
    top: int
    width: int
    ice: Image
    scored: list[Scored]


@dataclass(slots=True)
class Proposals:
    """Per-exposure replay inputs. Keep native coordinates even above 3840px."""

    tiles: list[_Tile] = field(default_factory=list)
    selected: dict[Box, Player] = field(default_factory=dict)


def project(box: Box, source: tuple[int, int], target: tuple[int, int] = PANO_SIZE) -> Box:
    """Scale endpoints together so a right or bottom edge stays inside the view."""
    x, y, w, h = box
    sx, sy = target[0] / source[0], target[1] / source[1]
    left, top = round(x * sx), round(y * sy)
    return left, top, round((x + w) * sx) - left, round((y + h) * sy) - top


def _sheet(view: Image) -> tuple[Image, int] | None:
    # Find a broad, connected, bright playing surface on *this* exposure.
    # Small gaps in the ice can be paint. Disconnected advertising, roof
    # lights and individual white shirts must not provide skate support.
    thumb = cv.resize(view, (640, 320), interpolation=cv.INTER_AREA)
    hsv = cv.cvtColor(thumb, cv.COLOR_BGR2HSV)
    threshold = max(110, round(float(np.percentile(hsv[::4, ::4, 2], 80)) * 0.76))
    ice = cv.inRange(hsv, (0, 0, threshold), (180, 76, 255))
    ice = cv.morphologyEx(ice, cv.MORPH_OPEN, np.ones((3, 3), np.uint8))
    ice = cv.morphologyEx(ice, cv.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    _, labels, stats, centers = cv.connectedComponentsWithStats(ice)
    candidates = [
        i
        for i, (_, _, w, h, area) in enumerate(stats[1:].tolist(), 1)
        if w >= 192 and h >= 48 and area >= ice.size * 0.05
    ]
    if not candidates:
        return None
    i = max(candidates, key=lambda j: stats[j, cv.CC_STAT_AREA] * centers[j, 1])
    return np.asarray(labels == i, dtype=np.uint8), int(stats[i, cv.CC_STAT_TOP])


def _on_ice(box: Box, size: tuple[int, int], ice: Image) -> bool:
    x, y, w, h = project(box, size, (ice.shape[1], ice.shape[0]))
    # Look immediately beneath the skates, rather than at the jersey, so
    # people behind the boards and cropped lower bodies do not steer Auto.
    bottom = y + h
    support = ice[bottom : bottom + max(2, h // 9), x : x + w]
    return bool(support.size and support.mean() >= 0.40)


def _distinct(candidates: list[tuple[int, int, Box]]) -> list[Box]:
    # Prefer the view with more context on both sides of a seam. Only
    # suppress near-identical *cross-tile* boxes. If two bodies still
    # obscure each other, withhold both rather than link a combined shirt.
    kept: list[tuple[int, Box]] = []
    obscured: set[Box] = set()
    for _, tile, box in sorted(candidates, reverse=True):
        x, y, w, h = box
        for other_tile, prior in kept:
            a, b, u, v = prior
            overlap = max(0, min(x + w, a + u) - max(x, a)) * max(
                0, min(y + h, b + v) - max(y, b)
            )
            if overlap < 0.40 * min(w * h, u * v):
                continue
            if (
                tile != other_tile
                and overlap >= 0.45 * (w * h + u * v - overlap)
                and abs(x + w / 2 - a - u / 2) <= 0.30 * min(w, u)
                and abs(y + h - b - v) <= 0.16 * min(h, v)
            ):
                break
            obscured.update((box, prior))
        else:
            kept.append((tile, box))
    return [box for _, box in kept if box not in obscured][:24]


def players(
    detector: Detector,
    image: Image,
    view: Image,
    colors: Palette | None,
    *,
    proposals: Proposals | None = None,
) -> list[Player]:
    sheet = _sheet(view)
    if sheet is None:
        return []
    ice, top = sheet
    h, w = image.shape[:2]
    # 1440-wide windows at 3840, with 240 pixels shared at each seam.
    # Keep headroom above the far boards even when the camera is tilted.
    width = round(3 * w / 8)
    y0 = max(0, min(h - width, round(top * h / ice.shape[0]) - h // 8))
    margin = max(1, round(width / 480))
    candidates = []
    for left in (0, (w - width) // 2, w - width):
        patch = image[y0:, left : left + width]
        if proposals is None or detector.net is None:
            boxes = detector.boxes(patch)
        else:
            scored: list[Scored] = []
            boxes = detector.boxes(patch, proposals=scored)
            proposals.tiles.append(_Tile(left, y0, width, ice, scored))
        for a, b, bw, bh in boxes[:64]:
            room = min(a, width - a - bw)
            if (
                room <= margin
                or b <= margin
                or b + bh >= h - y0 - margin
                or not max(16, h / 40) <= bh <= 0.70 * h
                or bw < max(6, w / 256)
                or not 0.16 <= bw / bh <= 1.1
            ):
                continue
            box = left + a, y0 + b, bw, bh
            if _on_ice(box, (w, h), ice):
                candidates.append((room, left, box))

    out = []
    for box in _distinct(candidates):
        # Kit and digit evidence must use the source pixels before any
        # scaling. Motion, puck masking and review boxes use the small view.
        player = describe(image, box, colors)
        player.native_box = box
        player.pano_box = project(box, (w, h))
        player.box = project(box, (w, h), (view.shape[1], view.shape[0]))
        if proposals is not None:
            proposals.selected[box] = player
        out.append(player)
    return out
