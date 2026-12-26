"""Read only bounded, local, single-scan JPEGs produced by vision.render."""

from __future__ import annotations

import re
import stat
from dataclasses import dataclass
from pathlib import Path

from .contract import Record, ReviewError


@dataclass(frozen=True, slots=True)
class Frame:
    at: float
    jpeg: bytes
    width: int
    height: int

    @property
    def patches(self) -> int:
        # Conservative packing estimate. Both requests also get an exact count.
        return ((self.width + 27) // 28) * ((self.height + 27) // 28)


def _jpeg(data: bytes, at: float) -> Frame:
    # Retain only baseline coding segments. Strip EXIF, comments, filenames,
    # application data and thumbnails. Refuse extra scans or appended bytes.
    if data[:2] != b"\xff\xd8" or data[-2:] != b"\xff\xd9":
        raise ReviewError("invalid_frame")
    clean = bytearray(data[:2])
    offset = 2
    width = height = 0
    while offset + 4 <= len(data):
        marker = data[offset + 1]
        length = int.from_bytes(data[offset + 2 : offset + 4], "big")
        end = offset + 2 + length
        if data[offset] != 255 or length < 2 or end > len(data) - 2:
            break
        segment = data[offset:end]
        offset = end
        if marker == 0xFE or 0xE0 <= marker <= 0xEF:
            continue
        if marker == 0xC0:
            if width or length < 11 or segment[4] != 8:
                break
            height = int.from_bytes(segment[5:7], "big")
            width = int.from_bytes(segment[7:9], "big")
            if not (0 < min(width, height) <= 720 and max(width, height) <= 1280):
                raise ReviewError("frame_limit")
        elif marker == 0xDA:
            if (
                not width
                or offset >= len(data) - 2
                or re.search(rb"\xff[^\x00\xd0-\xd7]", data[offset:-2])
            ):
                break
            return Frame(at, bytes(clean) + segment + data[offset:], width, height)
        elif marker not in (0xC4, 0xDB, 0xDD):
            break
        clean.extend(segment)
    raise ReviewError("invalid_frame")


def _load(root: Path, name: object, at: float) -> Frame:
    if not isinstance(name, str) or not name.endswith(".jpg") or Path(name).is_absolute():
        raise ReviewError("invalid_frame")
    path = root / name
    try:
        if ".." in Path(name).parts or path.resolve(strict=True) != path:
            raise ReviewError("invalid_frame")
        info = path.stat()
        if not stat.S_ISREG(info.st_mode) or info.st_size > 2_097_152:
            raise ReviewError("frame_limit")
        with path.open("rb") as file:
            data = file.read(info.st_size + 1)
        if len(data) != info.st_size:
            raise ReviewError("invalid_frame")
    except (OSError, ValueError, RuntimeError):
        raise ReviewError("invalid_frame") from None
    return _jpeg(data, at)


def numeric(value: object, low: float, high: float) -> bool:
    return (
        isinstance(value, (float, int)) and not isinstance(value, bool) and low <= value <= high
    )


def eligible(clip: Record) -> bool:
    if (
        not isinstance(clip, dict)
        or not isinstance(clip.get("id"), str)
        or not re.fullmatch("[a-zA-Z0-9_-]{1,80}", clip["id"])
        or clip.get("angle") not in ("rink", "goalie")
        or not numeric(clip.get("start"), -1800, 16200)
        or not numeric(clip.get("end"), clip["start"] + 0.1, clip["start"] + 60)
        or not numeric(clip.get("at"), clip["start"], clip["end"])
    ):
        raise ReviewError("invalid_clip")
    # The vision ranking score includes sampling priorities. It is neither
    # image quality nor reviewed relevance and is deliberately ignored.
    return numeric(clip.get("quality"), 65, 100)


def frames(clip: Record, root: Path) -> list[Frame]:
    rows = clip.get("frames")
    if not isinstance(rows, list) or not 3 <= len(rows) <= 8:
        raise ReviewError("frame_limit")
    result: list[Frame] = []
    for row in rows:
        if not isinstance(row, dict) or not numeric(row.get("at"), clip["start"], clip["end"]):
            raise ReviewError("invalid_frame")
        frame = _load(root, row.get("path"), row["at"])
        if result and (frame.at <= result[-1].at or any(frame.jpeg == f.jpeg for f in result)):
            raise ReviewError("invalid_frame")
        result.append(frame)
    if not any(frame.at == clip["at"] for frame in result[1:-1]):
        raise ReviewError("invalid_frame")
    return result


def strip(clip: Record, root: Path) -> Frame | None:
    """The one picture of many looks. It is no view: nothing counts or cites it."""
    path = clip.get("strip")
    try:
        return None if path is None else _load(root, path, clip["at"])
    except ReviewError:
        return None
