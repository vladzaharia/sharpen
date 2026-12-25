"""The size and shape of one whole-rink film: how it is read, cut and mapped."""

from __future__ import annotations

from dataclasses import dataclass

Size = tuple[int, int]

# Published boxes share this canvas, whatever the film's own size.
CANVAS: Size = (3840, 1920)
# Every film may have this many pixels.
MAX_PIXELS = 4096 * 2160
# The largest panorama a rink is listed with. Only a panorama ordered from the
# provider may be this large, and it is shrunk to the canvas width at decode.
# Measured on Linux behind confine.py, with 16 reference pictures: a scan peaks at
# 1.9 GiB of addresses and 1.2 GiB of memory, a cut at 3.2 and 2.1, of 4 allowed.
MAX_ORDERED_PIXELS = 7552 * 3776

# Listed panoramas run from 3840x2160 (1.78) to 4080x1360 (3.0). The margins
# allow for cropped rows. A narrower picture is one camera, a wider one a strip.
_ORDERED = 1.75, 3.25
# A person's word is not enough at 16:9, which every phone films. Ask for more
# than 4096x2160 (1.9) before believing that an upload holds the whole rink.
_MARKED = 1.95, 3.25


@dataclass(frozen=True, slots=True)
class Shape:
    native: Size

    @property
    def size(self) -> Size:
        """The decoded picture. Native coordinates everywhere else mean this size."""
        w, h = self.native
        if w * h > MAX_PIXELS:
            return CANVAS[0], 2 * round(h * CANVAS[0] / w / 2)
        # 4:2:0 pictures need an even width.
        return w - w % 2, h

    @property
    def projected(self) -> bool:
        """The replay lens maps 180 by 90 degrees, which only a 2:1 picture can hold."""
        w, h = self.native
        return w == 2 * h

    @property
    def measured(self) -> bool:
        """The one camera whose ice, posts and lines were measured, at its own size."""
        return self.native == CANVAS


def whole_rink(native: Size, *, ordered: bool) -> Shape | None:
    """Accept a wide picture that was ordered as a panorama or marked as one."""
    low, high = _ORDERED if ordered else _MARKED
    w, h = native
    return Shape(native) if low <= w / h <= high else None


def tiles(size: Size, ice: int) -> tuple[int, int, tuple[int, int, int]]:
    """Width, top and left edges of three views, from the row where the ice starts."""
    w, h = size
    # Three-eighths of the width shares a sixth of each view at the seam: 1440
    # with 240 shared at 3840. A view is never higher than the picture. Keep
    # headroom above the far boards even when the camera is tilted.
    width = round(3 * w / 8)
    top = max(0, min(h - width, ice - h // 8))
    return width, top, (0, (w - width) // 2, w - width)
