"""The clear picture of a film on the disk, held in memory only."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from vision.media import _GUARDS, Image, VisionError, _local_file, _run
from vision.rinkmap import clear_picture, moments
from vision.shape import MAX_ORDERED_PIXELS


def picture_of(path: Path) -> Image:
    """About 30 frames from all through the film, at the camera's own size."""
    file = str(_local_file(0, str(path)))
    guards = [*_GUARDS, "-max_pixels", str(MAX_ORDERED_PIXELS)]
    found = _run(
        ["ffprobe", "-v", "error", *guards, "-select_streams", "v:0", "-show_entries",
         "stream=width,height:format=duration", "-of", "json", file],
        0, "invalid_video", 20,
    )  # fmt: skip
    try:
        data = json.loads(found)
        wide, high = int(data["streams"][0]["width"]), int(data["streams"][0]["height"])
        length = round(float(data["format"]["duration"]) * 1000)
    except (KeyError, IndexError, ValueError, TypeError):
        raise VisionError("invalid_video", 0) from None
    if min(wide, high) < 320 or wide * high > MAX_ORDERED_PIXELS or length <= 0:
        raise VisionError("invalid_video", 0)
    frames = []
    for at in moments(length):
        raw = _run(
            ["ffmpeg", "-nostdin", "-v", "error", *guards, "-ss", f"{at / 1000:.3f}",
             "-i", file, "-map", "0:v:0", "-frames:v", "1", "-f", "rawvideo",
             "-pix_fmt", "bgr24", "pipe:1"],
            0, "invalid_video", 60,
        )  # fmt: skip
        if len(raw) == wide * high * 3:
            frames.append(np.frombuffer(raw, np.uint8).reshape(high, wide, 3))
    return clear_picture(frames)
