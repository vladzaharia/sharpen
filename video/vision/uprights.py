"""Remove repeat detections of a bare post in a supported skater scrimmage."""

from __future__ import annotations

from collections import deque
from collections.abc import Callable

import cv2 as cv
import numpy as np

from .detection import Box, Player
from .goal_frame import END_CROPS, goal_frame, intact_post
from .media import Image

# The projected upright is ~3 pixels wide. A solid patch twice that wide
# below the crossbar can be a skater, including one in a light jersey.
_BODY = np.ones((7, 7), np.uint8)


class _End:
    def __init__(self) -> None:
        # Sample at most once per second. No more than 1.1 MiB for both ends.
        self.history: deque[tuple[int, Image, int, int]] = deque(maxlen=9)
        self.last: int | None = None

    def observe(self, plane: Image, ms: int | None) -> None:
        if ms is not None and (self.last is None or ms - self.last >= 1000):
            self.last = ms
            post = goal_frame(plane)
            if post:
                self.history.append((ms, plane.copy(), *post))

    def bare(self, plane: Image, box: Box, ms: int | None) -> bool:
        left, top, width, height = box
        right, bottom = left + width, top + height
        if not (
            16 <= width <= 42
            and 45 <= height <= 82
            and 80 <= left < right <= 205
            and 20 <= top < bottom <= 148
        ):
            return False
        now = plane[top:bottom, left:right]
        ice = float(np.median(plane[150:172, 95:193]))
        # Test the current image independently of history. Otherwise someone
        # standing still beside an exposed tube could become the background.
        middle = now[-34:-9]  # Ignore the top joint and the base of the net.
        brightest = cv.dilate(middle, _BODY, borderType=cv.BORDER_CONSTANT, borderValue=255)
        if ice < 140 or brightest.min() < 0.75 * ice:
            return False
        if ms is None:
            return True
        matched = 0
        for at, background, x, y in self.history:
            if not 2000 <= ms - at <= 15000:
                continue
            # The far post's foot projects above and to the right of the near
            # one. Each upright leans by ~15 pixels from top to ice.
            far = left > x + 25
            if far:
                x += 60
                y -= 24
            if abs((left + right) / 2 - (x - 7)) > 8 or abs(bottom - y) > 7 or top > y - 40:
                continue
            prior = background[top:bottom, left:right]
            delta = cv.absdiff(now, prior)
            # Allow a stick at the outer edge. A changed patch in the
            # center vetoes a match even when the rail remains visible.
            patch = cv.blur(delta, (6, 6))
            dy, dx = height // 8, width // 5
            if (
                delta.mean() > 9
                or (delta > 30).mean() > 0.04
                or patch[dy:-dy, dx:-dx].max() > 42
                or not intact_post(plane, x, y, far)
            ):
                continue
            matched += 1
            if matched >= 3:
                return True
        return False


class Uprights:
    """Use only independent, earlier views of a clearly exposed goal frame."""

    def __init__(self) -> None:
        self.ends = (_End(), _End())

    def filter(self, image: Image, players: list[Player], ms: int | None) -> list[Player]:
        return self.screen(image, players, ms)[0]

    def screen(
        self, image: Image, players: list[Player], ms: int | None
    ) -> tuple[list[Player], Callable[[Box], bool]]:
        """Observe once and reuse this exposure's bare-post test for anonymous boxes.
        No `ms`: whatever may be a post by this picture alone, and nothing is observed.
        """
        if image.shape != (1920, 3840, 3):
            return players, lambda _: False
        planes: list[Image] = []
        for end, (x, y) in zip(self.ends, END_CROPS, strict=True):
            # Sample the same image as the detector. The independent 30 Hz
            # analysis can be ahead of or behind this five Hz exposure.
            crop = image[y : y + 200, x : x + 320]
            mono = cv.cvtColor(crop, cv.COLOR_BGR2YUV_I420)[:200]
            plane = np.asarray(cv.flip(mono, 1) if planes else mono, dtype=np.uint8)
            end.observe(plane, ms)
            planes.append(plane)

        def bare(box: Box) -> bool:
            u, v, w, h = box
            side = int(u >= 1920)
            x, y = END_CROPS[side]
            left = 320 - (u - x) - w if side else u - x
            return self.ends[side].bare(planes[side], (left, v - y, w, h), ms)

        return [
            p
            for p in players
            if p.pano_box is None
            or p.number is not None
            or p.side is not None
            or not bare(p.pano_box)
        ], bare
