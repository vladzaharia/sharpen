"""Small still pictures of published film. Optional: a review never depends on them."""

from __future__ import annotations

import json
import math
import subprocess
import threading
from bisect import bisect_right
from collections.abc import Iterator
from contextlib import closing, suppress
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from time import monotonic
from typing import IO, Any

import cv2
import numpy as np
from numpy.typing import NDArray

from reviewer.contract import Record
from vision import chip
from vision.confine import confined
from vision.media import media_env
from vision.shape import FULL, Shape

from .director import HEIGHT, HZ, WIDTH, _basis
from .media import _LOCAL, _local

ALLOWANCE = 120
# Left before the job's deadline, so the Worker can still collect the film.
_MARGIN = 60
MAX_MOMENTS = 12
CLIP_PACK = 4 * 1024**2
REPLAY_PACK = 48 * 1024**2
SMALL, LARGE = (384, 216), (1280, 720)
_QUALITY = 80
# The largest frame of published film, with a header and padded rows.
_FRAME = 3 * WIDTH * HEIGHT + 64 * 1024

Image = NDArray[np.uint8]
Pose = tuple[float, float, float]
View = tuple[Pose, list[float]]


@dataclass
class _Pack:
    path: Path
    limit: int
    entries: list[list[Any]]
    size: int = 0

    def add(self, at: float, size: str, data: bytes) -> None:
        if self.size + len(data) > self.limit:
            return
        with self.path.open("ab") as file:
            file.write(data)
        self.entries.append([at, size, self.size, len(data)])
        self.size += len(data)


@dataclass(frozen=True)
class _Want:
    order: int
    movie: Path
    seek: float
    view: View | None
    pack: _Pack
    at: float
    sizes: str


def _pose(path: Path, seek: float) -> Pose:
    ticks = json.loads(path.read_bytes())
    times = [t[5] / 1e6 if len(t) == 6 else i / HZ for i, t in enumerate(ticks)]
    i = max(0, bisect_right(times, seek) - 1)
    j = min(i + 1, len(ticks) - 1)
    share = min(1.0, max(0.0, (seek - times[i]) / (times[j] - times[i]))) if j > i else 0.0
    yaw, pitch, fov = (
        a + (b - a) * share for a, b in zip(ticks[i][:3], ticks[j][:3], strict=True)
    )
    return yaw, pitch, fov


def project(
    frame: Image, lens: list[float], pose: Pose, view: tuple[int, int] = FULL
) -> Image:
    """The 16:9 view the player shows of this panorama at this pose."""
    height, width = frame.shape[:2]
    out_w, out_h = LARGE
    a = math.tan(math.radians(pose[2] / 2))
    b = a * out_h / out_w
    right, down, front = (np.array(axis) for axis in _basis(pose[0], pose[1]))
    x = (2 * (np.arange(out_w) + 0.5) / out_w - 1) * a
    z = (2 * (np.arange(out_h) + 0.5) / out_h - 1) * b
    rays = front + x[None, :, None] * right + z[:, None, None] * down
    local = rays @ np.array(_basis(*lens)).T
    lon = np.arctan2(local[..., 0], local[..., 2])
    lat = np.arctan2(local[..., 1], np.hypot(local[..., 0], local[..., 2]))
    map_x = ((lon / math.radians(view[0]) + 0.5) * width - 0.5).astype(np.float32)
    map_y = ((lat / math.radians(view[1]) + 0.5) * height - 0.5).astype(np.float32)
    return cv2.remap(frame, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def scale(frame: Image) -> Image:
    height, width = frame.shape[:2]
    ratio = min(LARGE[0] / width, LARGE[1] / height)
    w, h = round(width * ratio), round(height * ratio)
    how = cv2.INTER_AREA if ratio < 1 else cv2.INTER_CUBIC
    image = cv2.resize(frame, (w, h), interpolation=how)
    left, top = (LARGE[0] - w) // 2, (LARGE[1] - h) // 2
    return cv2.copyMakeBorder(
        image, top, LARGE[1] - h - top, left, LARGE[0] - w - left, cv2.BORDER_CONSTANT
    )


def encode(image: Image) -> bytes:
    # OpenCV writes a bare baseline JFIF file: no EXIF, comment or name.
    ok, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, _QUALITY])
    if not ok:
        raise ValueError("encode")
    return data.tobytes()


def _probe(movie: Path, entries: str, timeout: float) -> Record:
    data: Record = json.loads(
        _local(
            ["ffprobe", "-v", "error", *_LOCAL, "-select_streams", "v:0"]
            + ["-show_entries", entries, "-of", "json", str(movie)],
            max(1, math.ceil(timeout)),
        )
    )
    return data


def _any_of(stamps: list[int]) -> str:
    """A select expression nested as a tree: FFmpeg refuses a sum deeper than 100 terms."""
    if len(stamps) == 1:
        return f"eq(pts\\,{stamps[0]})"
    half = len(stamps) // 2
    return f"({_any_of(stamps[:half])}+{_any_of(stamps[half:])})"


def _picture(pipe: IO[bytes]) -> Image | None:
    """The next frame on the pipe. Each BMP states its length, so its size may change."""
    head = pipe.read(6)
    if len(head) < 6:
        return None
    length = int.from_bytes(head[2:], "little")
    if not 6 < length <= _FRAME:
        return None
    data = bytearray(length)
    data[:6] = head
    if pipe.readinto(memoryview(data)[6:]) < length - 6:
        return None
    frame = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    return None if frame is None else frame.astype(np.uint8, copy=False)


def _frames(movie: Path, seeks: list[float], until: float) -> Iterator[tuple[list[float], Image]]:
    """One decode of a movie, giving each frame on screen with the times that show it.

    It starts at the key picture before the first of them, so frames are picked by their
    stamps and not by their number. Only the frame just given is held, and nothing is written to disk.
    """
    packets = _probe(movie, "packet=pts,pts_time", until - monotonic())["packets"]
    rows = sorted((int(r["pts"]), float(r["pts_time"])) for r in packets)
    times = [at for _, at in rows]
    shown: dict[int, list[float]] = {}
    for seek in seeks:
        index = max(0, bisect_right(times, times[0] + seek + 1e-6) - 1)
        shown.setdefault(index, []).append(seek)
    picked = sorted(shown)
    # A seek counts from the file's start, which is no later than the first picture.
    seek = times[picked[0]] - times[0] - 0.001
    child = subprocess.Popen(
        confined(
            ["ffmpeg", "-nostdin", "-v", "error", *_LOCAL, "-copyts"]
            + (["-ss", f"{seek:.6f}"] if seek > 0 else [])
            + ["-i", str(movie), "-an", "-vf", "select=" + _any_of([rows[i][0] for i in picked])]
            + ["-fps_mode", "passthrough", "-frames:v", str(len(picked))]
            + ["-c:v", "bmp", "-pix_fmt", "bgr24", "-f", "image2pipe", "pipe:1"]
        ),
        env=media_env(),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    # A read blocks, so the deadline has to stop the program from outside.
    timer = threading.Timer(max(0.0, until - monotonic()), child.kill)
    timer.daemon = True
    try:
        timer.start()
        assert child.stdout is not None
        for index in picked:
            if (frame := _picture(child.stdout)) is None:
                return
            yield shown[index], frame
            del frame
    finally:
        timer.cancel()
        if child.stdout is not None:
            child.stdout.close()
        child.kill()
        child.wait()


def _draw(want: _Want, frame: Image) -> list[tuple[str, bytes]]:
    large = project(frame, want.view[1], want.view[0], want.view[2]) if want.view else scale(frame)
    drawn = []
    if "s" in want.sizes:
        small = cv2.resize(large, SMALL, interpolation=cv2.INTER_AREA)
        drawn.append(("s", encode(small)))
    if "l" in want.sizes:
        drawn.append(("l", encode(large)))
    return drawn


def _render(wants: list[_Want], until: float, *, alone: bool = False) -> None:
    groups: dict[tuple[int, Path], list[_Want]] = {}
    for want in sorted(wants, key=lambda w: w.order):
        groups.setdefault((want.order, want.movie), []).append(want)
    # Frames arrive by time; the packs are filled in the order of the wants.
    draw = partial(_pictures, until=until)
    each = (draw(group) for group in groups.values())
    with closing(each if alone else chip.each(draw, groups.values())) as made:
        for group, drawn in zip(groups.values(), made, strict=True):
            for i, want in enumerate(group):
                for size, data in drawn.get(i, []):
                    want.pack.add(want.at, size, data)


def _pictures(group: list[_Want], until: float) -> dict[int, list[tuple[str, bytes]]]:
    """What one movie shows, by the place of each want in the group."""
    drawn: dict[int, list[tuple[str, bytes]]] = {}
    if monotonic() >= until:
        return drawn
    # One broken movie or pose costs only its own pictures.
    with suppress(Exception):
        seeks_of = sorted({w.seek for w in group})
        with closing(_frames(group[0].movie, seeks_of, until)) as frames:
            for seeks, frame in frames:
                for i, want in enumerate(group):
                    if want.seek in seeks and monotonic() < until:
                        drawn[i] = _draw(want, frame)
                del frame
                if monotonic() >= until:
                    break
    return drawn


class _Film:
    def __init__(
        self, root: Path, replay: Record | None, sources: list[int], pano: set[int]
    ) -> None:
        self.root, self.replay, self.sources, self.pano = root, replay, sources, pano

    def part(
        self, at: float, source: int | None = None
    ) -> tuple[Path, float, View | None] | None:
        """The archive frame showing this moment, with its view if it is a panorama."""
        if not self.replay:
            return None
        for i, (part, src) in enumerate(zip(self.replay["parts"], self.sources, strict=True)):
            seek = at - part["start"]
            if not 0 <= seek < part["seconds"] or source not in (None, src):
                continue
            movie = self.root / f"{i}.mp4"
            if src not in self.pano:
                return movie, seek, None
            if "lens" not in self.replay or part.get("plain"):
                return None
            with suppress(OSError, ValueError, TypeError, IndexError):
                pose = _pose(self.root / f"{i}.json", seek)
                view = tuple(self.replay.get("view", FULL))
                return movie, seek, (pose, self.replay["lens"], view)
        return None


def _clip_wants(
    out: Path, clip: Record, original: Record, film: _Film, upgrade: bool, pack: _Pack
) -> list[_Want]:
    source = original.get("inputIndex")
    panorama = source in film.pano
    movie = out / clip["id"]
    if upgrade:
        # A saved packet carries neither poses nor the camera of its sources.
        shape = _probe(movie, "stream=width,height", 20)["streams"][0]
        panorama = Shape((shape["width"], shape["height"])).span is not None
    moments: dict[float, tuple[int, str]] = {}
    for read in clip["reads"]:
        moments[read["at"]] = (0, "sl")
    for read in clip["reads"]:
        for key in ("before", "after"):
            if "sequence" in read:
                moments.setdefault(read["sequence"][key], (2, "l"))
    wants = []
    for at, (order, sizes) in sorted(moments.items(), key=lambda m: (m[1][0], m[0]))[
        :MAX_MOMENTS
    ]:
        if not panorama:
            wants.append(_Want(order, movie, at - clip["start"], None, pack, at, sizes))
        elif not upgrade and (found := film.part(at, source)) and found[2]:
            wants.append(_Want(order, *found, pack, at, sizes))
    return wants


class Allowance:
    """The time for all stills of one job. It passes only while some are drawn, and once
    for those drawn together. Entering tells until when."""

    def __init__(self, deadline: float | None) -> None:
        self._last = math.inf if deadline is None else deadline - _MARGIN
        self._left: float = ALLOWANCE
        self._lock = threading.Lock()
        self._drawing = 0
        self._since = 0.0

    def __enter__(self) -> float:
        with self._lock:
            if not self._drawing:
                self._since = monotonic()
            self._drawing += 1
            return min(self._since + self._left, self._last)

    def __exit__(self, *_: object) -> None:
        with self._lock:
            self._drawing -= 1
            if not self._drawing:
                self._left -= monotonic() - self._since


def draw(
    out: Path,
    clip: Record,
    original: Record,
    replay: Record,
    sources: list[int],
    pano: set[int],
    allowance: Allowance,
) -> list[list[Any]]:
    """The stills of one published clip, one movie after the other."""
    pack = _Pack(out / "stills" / "clip" / clip["id"], CLIP_PACK, [])
    with allowance as until, suppress(Exception):
        pack.path.parent.mkdir(parents=True, exist_ok=True)
        film = _Film(out / "replay", replay, sources, pano)
        _render(_clip_wants(out, clip, original, film, False, pack), until, alone=True)
    return pack.entries


def cut(
    out: Path,
    clips: list[Record],
    offered: list[Record],
    moments: list[Record],
    replay: Record | None,
    sources: list[int],
    pano: set[int],
    upgrade: bool,
    allowance: Allowance,
    drawn: dict[str, list[list[Any]]] | None = None,
) -> list[list[Any]]:
    """Add `stills` to each pictured clip and return those of the highlights. `drawn` has
    those of the clips that were drawn with their answer."""
    drawn = drawn or {}
    highlights: list[list[Any]] = []
    with allowance as until, suppress(Exception):
        for clip in clips:
            if drawn.get(clip["id"]):
                clip["stills"] = drawn[clip["id"]]
        (out / "stills" / "clip").mkdir(parents=True, exist_ok=True)
        film = _Film(out / "replay", replay, sources, pano)
        originals = {row["id"]: row for row in offered}
        wants: list[_Want] = []
        packs: list[tuple[Record, _Pack]] = []
        for clip in clips:
            if clip["id"] in drawn:
                continue
            if monotonic() >= until:
                break
            with suppress(Exception):
                pack = _Pack(out / "stills" / "clip" / clip["id"], CLIP_PACK, [])
                wants += _clip_wants(out, clip, originals[clip["id"]], film, upgrade, pack)
                packs.append((clip, pack))
        game = _Pack(out / "stills" / "replay", REPLAY_PACK, highlights)
        for moment in moments:
            if found := film.part(moment["at"]):
                wants.append(_Want(1, *found, game, moment["at"], "sl"))
        _render(wants, until)
        for clip, pack in packs:
            if pack.entries:
                clip["stills"] = pack.entries
    return highlights
