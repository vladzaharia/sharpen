"""Anonymous detections from overlapping native rink views, without venue calibration."""

from __future__ import annotations

from dataclasses import dataclass, field
from statistics import median_low
from typing import NamedTuple

import cv2 as cv
import numpy as np

from .detection import ONE_BODY, PEOPLE, Box, Detector, Found, Player, describe, strong
from .jersey import Palette
from .media import Image
from .shape import CANVAS as PANO_SIZE
from .shape import tiles


class _Tile(NamedTuple):
    left: int
    top: int
    width: int
    ice: Image
    scored: list[Found]


@dataclass(slots=True)
class Proposals:
    """Per-exposure replay inputs. Keep native coordinates even above 3840px."""

    tiles: list[_Tile] = field(default_factory=list)
    selected: dict[Box, Player] = field(default_factory=dict)
    # Skaters the lower edge cuts off. No review player, but they hide whoever is behind.
    clipped: list[Box] = field(default_factory=list)
    named: bool = False  # The whole-rink finder looked, so each find says its kind.
    # Its finds it calls goalies, as parts of the picture.
    goalies: list[tuple[float, float, float, float]] = field(default_factory=list)


def project(box: Box, source: tuple[int, int], target: tuple[int, int] = PANO_SIZE) -> Box:
    """Scale endpoints together so a right or bottom edge stays inside the view."""
    x, y, w, h = box
    sx, sy = target[0] / source[0], target[1] / source[1]
    left, top = round(x * sx), round(y * sy)
    return left, top, round((x + w) * sx) - left, round((y + h) * sy) - top


@dataclass(slots=True)
class Top:
    """Where the ice of one film starts, settled once so that no path sees the views move."""

    rows: list[int] = field(default_factory=list)

    def settle(self, sheet: Image) -> int:
        # Five seconds of looks outvote an odd one. Until then nothing is left out.
        if len(self.rows) < 25:
            self.rows.append(_far_edge(sheet))
        return median_low(self.rows) if len(self.rows) == 25 else 0


def _far_edge(sheet: Image) -> int:
    # The ice of a whole rink never reaches the top of the picture. When the
    # bright area does, a light roof has run into it, and the darker stands
    # between them leave a neck. The ice starts below it, where the bright area
    # has won back half of what it lost there. tiles() keeps headroom above that row.
    wide = sheet.sum(axis=1, dtype=np.int64)
    if not wide[0]:
        return int(np.flatnonzero(wide)[0])
    above, below = np.maximum.accumulate(wide), np.maximum.accumulate(wide[::-1])[::-1]
    lost = np.minimum(above, below) - wide
    neck = int(lost.argmax())
    if lost[neck] < sheet.shape[1] / 10:
        return 0
    return neck + int(np.argmax(wide[neck:] >= wide[neck] + lost[neck] / 2))


def _sheet(view: Image) -> Image | None:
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
    return np.asarray(labels == i, dtype=np.uint8)


def _on_ice(box: Box, size: tuple[int, int], ice: Image) -> bool:
    x, y, w, h = project(box, size, (ice.shape[1], ice.shape[0]))
    # Look immediately beneath the skates, rather than at the jersey, so
    # people behind the boards and cropped lower bodies do not steer Auto.
    bottom = y + h
    support = ice[bottom : bottom + max(2, h // 9), x : x + w]
    return bool(support.size and support.mean() >= 0.40)


def _both(box: Box, other: Box) -> int:
    x, y, w, h = box
    a, b, u, v = other
    return max(0, min(x + w, a + u) - max(x, a)) * max(0, min(y + h, b + v) - max(y, b))


def one_body(box: Box, other: Box) -> bool:
    """Nearly the same box, as two looks at one skater give it."""
    both = _both(box, other)
    return both >= ONE_BODY * (box[2] * box[3] + other[2] * other[3] - both)


def _distinct(candidates: list[tuple[float, int, Box, bool]]) -> list[tuple[Box, bool]]:
    # Two boxes on one body are one player, whether a seam or a second guess
    # made them: keep the surer. Two bodies that touch stay two players. A box
    # that takes in one unlike it may hold two bodies: say so with the box, as the
    # finder already does of one that it dropped itself.
    kept: dict[Box, bool] = {}
    for _, _, box, shared in sorted(candidates, reverse=True):
        area = box[2] * box[3]
        for other in kept:
            both, size = _both(box, other), other[2] * other[3]
            if both >= 0.45 * (area + size - both) or both >= 0.70 * min(area, size):
                kept[other] |= not one_body(box, other)
                break
        else:
            kept[box] = shared
    return list(kept.items())[:PEOPLE]


def players(
    detector: Detector,
    image: Image,
    view: Image,
    colors: Palette | None,
    film: Top | None = None,
    *,
    proposals: Proposals | None = None,
) -> list[Player]:
    ice = _sheet(view)
    if ice is None:
        return []
    h, w = image.shape[:2]
    found = detector.rink(image)
    if proposals is not None:
        proposals.named = found is not None
    if found is not None:
        width, y0, lefts = w, 0, (0,)
    else:
        # A picture on its own answers for itself.
        top = film.settle(ice) if film else _far_edge(ice)
        width, y0, lefts = tiles((w, h), round(top * h / ice.shape[0]))
    margin = max(1, round(width / 480))
    candidates = []
    for left in lefts:
        patch = image[y0:, left : left + width]
        scored: list[Found] = []
        if detector.net is None:
            boxes = detector.boxes(patch)
        else:
            if found is None:
                boxes = detector.boxes(patch, proposals=scored)
            else:
                boxes, scored = strong(found), found[:96]
                if proposals is not None:
                    goalies = strong([one for one in found if one.kind == "goalie"])
                    # On the ice as a skater must be. No map of the rink is known here, so
                    # nearness to a net is not asked: the bench is left out by this alone.
                    proposals.goalies = [
                        (a / w, b / h, c / w, d / h)
                        for a, b, c, d in goalies
                        if _on_ice((a, b, c, d), (w, h), ice)
                    ]
            if proposals is not None:
                proposals.tiles.append(_Tile(left, y0, width, ice, scored))
        said = {one.box: one for one in scored}
        for a, b, bw, bh in boxes[:64]:
            room = min(a, width - a - bw)
            if proposals is not None and b + bh >= h - y0 - margin and bh >= max(16, h / 40):
                proposals.clipped.append((left + a, y0 + b, bw, bh))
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
                one = said.get((a, b, bw, bh))
                score, shared = (one.score, one.shared) if one else (0.0, False)
                candidates.append((score, room, box, shared))

    out = []
    for box, shared in _distinct(candidates):
        # Kit and digit evidence must use the source pixels before any
        # scaling. Motion, puck masking and review boxes use the small view.
        player = describe(image, box, colors)
        if shared:
            player.number, player.shared = None, True
        player.native_box = box
        player.pano_box = project(box, (w, h))
        player.box = project(box, (w, h), (view.shape[1], view.shape[0]))
        if proposals is not None:
            proposals.selected[box] = player
        out.append(player)
    return out
