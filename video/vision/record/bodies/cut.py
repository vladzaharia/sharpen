"""Everybody's picture at each look of one piece of film, in memory alone.

A piece is a movie of the replay and its map. The movie is decoded once, at its own
size, and only the pictures and the part of them that somebody stands in are handed on.
"""

from __future__ import annotations

import json
import math
import subprocess
from bisect import bisect_left
from collections.abc import Collection, Iterator
from itertools import batched
from pathlib import Path
from threading import Timer
from typing import Any, NamedTuple

import cv2 as cv
import numpy as np
import numpy.typing as npt

from vision.media import _FFMPEG, _LOCAL, VisionError, _run, confined, media_env
from vision.shape import CANVAS, SPANS

type Image = npt.NDArray[np.uint8]
type Floats = npt.NDArray[np.float64]

_VIEW = 2.2  # A cut-out shows this many heights of the box,
_WIDE = 0.8  # or of this much of its width, for somebody who lies,
_MIDDLE = 0.55  # around this height of the box.
_SHRINK = 0.7  # Made smaller than this, it is smoothed first.
_NEAR = 0.1  # The seconds between a look and its picture, at most.
_MAX_MAP = 512 * 1024
_SECONDS = 300  # No piece takes this long to decode.
_TERMS = 50  # ffmpeg refuses a sum of more than about a hundred.


class Cut(NamedTuple):
    path: int
    at: float  # Seconds from the start of the film.
    picture: Image  # Square, as large as the network wants it, red first.
    back: Floats  # From points in it to the canvas: 2 x 3.


class _Window(NamedTuple):
    path: int
    matrix: Floats  # From the movie's points to the cut-out's.
    sigma: float
    # The part of the movie it is made from: left, top, right, bottom.
    part: tuple[int, int, int, int]


def _boxes(data: bytes, index: int) -> list[tuple[float, list[Any]]]:
    """The looks of a piece's map that have boxes, by their time in the movie."""
    try:
        ticks = json.loads(data) if len(data) <= _MAX_MAP else None
        if type(ticks) is not list:
            raise ValueError
        looks = [
            (tick[5] / 1e6 if len(tick) == 6 else i / 5, tick[4])
            for i, tick in enumerate(ticks)
            if tick[4]
        ]
        for at, spots in looks:
            values = [at, *(v for spot in spots for v in spot[:5])]
            if not all(type(v) in (int, float) and math.isfinite(v) for v in values):
                raise ValueError
            if any(type(s[0]) is not int or s[3] <= 0 or s[4] <= 0 for s in spots):
                raise ValueError
    except (ValueError, TypeError, IndexError, KeyError, RecursionError):
        raise VisionError("invalid_map", index) from None
    return looks


def _clock(film: Path, index: int) -> tuple[int, int, list[float]]:
    """The movie's size, and the time of every picture it shows."""
    raw = _run(
        [
            "ffprobe", "-v", "error", *_LOCAL, "-select_streams", "v:0", "-show_entries",
            "stream=width,height:packet=pts_time,flags", "-of", "json", str(film),
        ],
        index,
        "invalid_video",
        60,
    )  # fmt: skip
    try:
        data = json.loads(raw)
        (stream,) = data["streams"]
        times = sorted(float(p["pts_time"]) for p in data["packets"] if "D" not in p["flags"])
        size = int(stream["width"]), int(stream["height"])
        if not times or min(size) < 2:
            raise ValueError
    except (ValueError, TypeError, KeyError):
        raise VisionError("invalid_video", index) from None
    return *size, times


def _window(
    spot: list[Any], scale: tuple[float, float], size: tuple[int, int], side: int
) -> _Window:
    # A spot stands at the middle of its box's foot. From the canvas to the movie: along, up.
    x, foot, w, h = (v * s for v, s in zip(spot[1:5], scale * 2, strict=True))
    k = side / (max(h, _WIDE * w) * _VIEW)
    middle = np.array([x, foot - (1 - _MIDDLE) * h])
    matrix = np.column_stack((np.eye(2) * k, side / 2 - k * middle))
    sigma = 0.4 / k if k < _SHRINK else 0.0
    # As far as the smoothing reaches, and what lies between two points.
    reach = side / 2 / k + math.ceil(4 * sigma) + 2
    # A box beside the picture still leaves a row and a column of it.
    left, top = (
        min(max(0, math.floor(m - reach)), s - 1) for m, s in zip(middle, size, strict=True)
    )
    right, bottom = (
        max(min(s, math.ceil(m + reach)), a + 1)
        for m, s, a in zip(middle, size, (left, top), strict=True)
    )
    return _Window(spot[0], matrix, sigma, (left, top, right, bottom))


def _pictures(
    film: Path, index: int, numbers: list[int], part: tuple[int, int, int, int]
) -> Iterator[Image]:
    """One part of the pictures with these numbers, one after the other."""
    left, top, right, bottom = part
    wide, high = right - left, bottom - top
    sums = ("+".join(f"eq(n,{n})" for n in some) for some in batched(numbers, _TERMS))
    chosen = "+".join(f"({one})" for one in sums)
    command = [
        *_FFMPEG, "-v", "error", *_LOCAL, "-i", str(film), "-map", "0:v:0", "-an", "-sn", "-dn",
        "-vf", f"select='{chosen}',crop={wide}:{high}:{left}:{top}",
        "-frames:v", str(len(numbers)), "-fps_mode", "passthrough",
        "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1",
    ]  # fmt: skip
    env = media_env()
    size = wide * high * 3
    try:
        with subprocess.Popen(
            confined(command, env["PATH"]),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        ) as proc:
            assert proc.stdout
            limit = Timer(_SECONDS, proc.kill)
            limit.start()
            try:
                for _ in numbers:
                    raw = proc.stdout.read(size)
                    if len(raw) != size:
                        raise VisionError("decode_failed", index)
                    yield np.frombuffer(raw, np.uint8).reshape(high, wide, 3)
                if proc.stdout.read(1) or proc.wait() != 0:
                    raise VisionError("decode_failed", index)
            finally:
                limit.cancel()
                proc.kill()
    except FileNotFoundError:
        raise VisionError("missing_ffmpeg") from None
    except OSError:
        raise VisionError("decode_failed", index) from None


def _cut(picture: Image, corner: tuple[int, int], window: _Window, side: int) -> Image:
    x, y = corner
    left, top, right, bottom = window.part
    patch = picture[top - y : bottom - y, left - x : right - x]
    if window.sigma:
        patch = cv.GaussianBlur(patch, (0, 0), window.sigma)
    matrix = window.matrix.copy()
    matrix[:, 2] += matrix[:, :2] @ (left, top)
    out = cv.warpAffine(
        patch, matrix, (side, side), flags=cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE
    )
    return out[:, :, ::-1].astype(np.uint8)


def cuts(
    index: int, start: float, film: Path, data: bytes, wanted: Collection[int], side: int
) -> Iterator[Cut]:
    """Every look at a wanted path in one piece of film that begins at `start`, `side` points wide.

    Whoever is not wanted is never cut out. A piece in which nobody is wanted is not opened.
    """
    looks = []
    for at, spots in _boxes(data, index):
        # A path stands once in a look.
        mine = {spot[0]: spot for spot in reversed(spots) if spot[0] in wanted}
        if mine:
            looks.append((at, [mine[path] for path in sorted(mine)]))
    if not looks:
        return
    wide, high, times = _clock(film, index)
    if all(abs(high - wide / shape) > 1 for shape in SPANS):
        return  # A flat picture of another camera. The rink's map does not hold for it.
    # The canvas is 2:1 whatever the film is, so a film twice as wide again is half as high on it.
    scale = wide / CANVAS[0], high / CANVAS[1]
    shown: dict[int, tuple[float, list[_Window]]] = {}
    for at, spots in looks:
        i = bisect_left(times, at)
        n = min((j for j in (i - 1, i) if 0 <= j < len(times)), key=lambda j: abs(times[j] - at))
        if abs(times[n] - at) <= _NEAR:
            windows = [_window(spot, scale, (wide, high), side) for spot in spots]
            shown.setdefault(n, (at, windows))
    if not shown:
        return
    sides = np.array([w.part for _, windows in shown.values() for w in windows])
    # Whole pairs of rows and columns: the film keeps one color for two.
    left, top = (int(v) // 2 * 2 for v in sides[:, :2].min(0))
    right, bottom = (min(-(-int(v) // 2) * 2, s) for v, s in zip(sides[:, 2:].max(0), (wide, high)))
    numbers = sorted(shown)
    pictures = _pictures(film, index, numbers, (left, top, right, bottom))
    for n, picture in zip(numbers, pictures, strict=True):
        at, windows = shown[n]
        for window in windows:
            back = cv.invertAffineTransform(window.matrix) / np.array(scale)[:, None]
            yield Cut(window.path, start + at, _cut(picture, (left, top), window, side), back)
