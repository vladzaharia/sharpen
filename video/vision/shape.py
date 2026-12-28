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

# Panoramas run from 3840x2160 (1.78) to 4096x1024 (4.0). The margin below
# allows for cropped rows. A narrower picture is one camera, a wider one a strip.
_ORDERED = 1.75, 4.0
# A person's word is not enough for an upload: phones film 16:9 and their screens
# record 2.17, and cinema film runs to 2.39. Believe exactly 2:1, or the two other
# wide shapes a rink is listed with, 2256x864 and 4080x1360. One percent covers a
# smaller copy whose height was rounded, and stays far from 2.39.
_MARKED = 2256 / 864, 4080 / 1360


# What a camera's picture spans, wide by high in degrees, by the shape of its film. Only a
# shape somebody measured is here, and only such a film has a lens in the replay index.
SPANS = {2.0: (180, 90), 4.0: (180, 45)}
FULL = SPANS[2.0]  # The app takes it for granted, so an index does not say it.


@dataclass(frozen=True, slots=True)
class Shape:
    native: Size

    @property
    def span(self) -> tuple[int, int] | None:
        return SPANS.get(self.native[0] / self.native[1])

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
    w, h = native
    if ordered:
        low, high = _ORDERED
        return Shape(native) if low <= w / h <= high else None
    listed = any(abs(w / h - ratio) <= ratio / 100 for ratio in _MARKED)
    return Shape(native) if w == 2 * h or listed else None


def tiles(size: Size, ice: int) -> tuple[int, int, tuple[int, int, int]]:
    """Width, top and left edges of three views, from the row where the ice starts."""
    w, h = size
    # Three-eighths of the width shares a sixth of each view at the seam: 1440
    # with 240 shared at 3840. A view is never higher than the picture. Keep
    # headroom above the far boards even when the camera is tilted.
    width = round(3 * w / 8)
    top = max(0, min(h - width, ice - h // 8))
    return width, top, (0, (w - width) // 2, w - width)
