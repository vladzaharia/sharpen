"""Bounded local FFmpeg I/O. Decoded pixels and source paths never enter the report."""

from __future__ import annotations

import json
import math
import os
import re
import selectors
import subprocess
import time
from bisect import bisect_right
from collections import deque
from collections.abc import Generator, Iterator
from dataclasses import dataclass, field
from fractions import Fraction
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

Image = NDArray[np.uint8]
Record = dict[str, Any]
SCAN_HZ = 5
MAX_FEED_MS = 4 * 3600 * 1000
MAX_BYTES = 8 * 1024**3
MAX_PIXELS = 4096 * 2160
_MEDIA_ENV = {"PATH": os.environ.get("PATH", os.defpath), "LC_ALL": "C"}
# Deny manifests, external tracks, and network protocols even on content with a .mp4 name.
_LOCAL = [
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts",
    "-max_alloc",
    str(128 * 1024**2),
    "-max_pixels",
    str(MAX_PIXELS),
    "-threads",
    "2",
]
_FFMPEG = [
    "ffmpeg",
    "-nostdin",
    "-hide_banner",
    "-nostats",
    "-xerror",
    "-copyts",
    "-filter_threads",
    "1",
    "-filter_complex_threads",
    "1",
    *_LOCAL,
]


class VisionError(Exception):
    """A stable reason and optional zero-based source index, safe to log."""

    def __init__(self, code: str, input_index: int | None = None):
        self.code = code
        self.input_index = input_index
        super().__init__(code)


@dataclass(slots=True)
class Source:
    index: int
    path: Path
    angle: str
    offset_ms: int
    duration_ms: int
    width: int
    height: int
    time_base: Fraction
    fps: float
    container_start: float
    origin: int = 0
    keyframes: list[int] = field(default_factory=list)
    gaps: dict[int, int] = field(default_factory=dict)
    end_pts: int | None = None
    skip_opening_frame: bool = False

    @property
    def frame_ticks(self) -> int:
        return max(1, round(1 / self.fps / float(self.time_base)))

    def at(self, pts: int) -> int:
        return self.offset_ms + round((pts - self.origin) * self.time_base * 1000)


def _run(command: list[str], index: int, code: str, timeout: int) -> bytes:
    try:
        return subprocess.run(
            command,
            env=_MEDIA_ENV,
            check=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout,
        ).stdout
    except subprocess.TimeoutExpired:
        raise VisionError("time_limit", index) from None
    except FileNotFoundError:
        raise VisionError("missing_ffmpeg") from None
    except (subprocess.CalledProcessError, OSError):
        raise VisionError(code, index) from None


def _local_file(index: int, path: str) -> Path:
    try:
        file = Path(path).absolute()
        if not file.is_file():
            raise VisionError("invalid_input", index)
        if file.stat().st_size > MAX_BYTES:
            raise VisionError("input_limit", index)
    except OSError:
        raise VisionError("invalid_input", index) from None
    return file


def probe(index: int, raw: Record) -> Source:
    path, angle, offset = raw.get("path"), raw.get("angle"), raw.get("offset")
    if (
        not isinstance(path, str)
        or not path
        or "\0" in path
        or angle not in ("rink", "goalie")
        or not isinstance(offset, (int, float))
        or isinstance(offset, bool)
        or not -1800 <= offset <= 16200
    ):
        raise VisionError("invalid_input", index)
    file = _local_file(index, path)
    data = _run(
        [
            "ffprobe",
            "-v",
            "error",
            *_LOCAL,
            "-select_streams",
            "v:0",
            "-show_entries",
            (
                "stream=width,height,time_base,duration,avg_frame_rate,r_frame_rate:"
                "stream_side_data=rotation:format=duration,start_time"
            ),
            "-of",
            "json",
            str(file),
        ],
        index,
        "invalid_video",
        20,
    )
    try:
        metadata = json.loads(data)
        stream, container = metadata["streams"][0], metadata["format"]
        w, h = int(stream["width"]), int(stream["height"])
        duration = round(float(stream.get("duration") or container["duration"]) * 1000)
        start = float(container.get("start_time", 0))
        tb = Fraction(stream["time_base"])
        rate = stream.get("avg_frame_rate", "0/0")
        nominal = stream.get("r_frame_rate", "0/0")
        fps = float(Fraction(nominal if rate == "0/0" else rate))
        # Averaging over a recording pause makes each native frame appear
        # much longer. Use a credible native cadence for missing durations.
        if nominal != "0/0" and fps <= Fraction(nominal) <= 120:
            fps = float(Fraction(nominal))
        if not (
            min(w, h) >= 32 and 0 < fps <= 120 and tb > 0 and duration > 0 and math.isfinite(start)
        ):
            raise VisionError("invalid_video", index)
        if (
            w * h > MAX_PIXELS
            or max(w, h) > 8192
            or duration > MAX_FEED_MS
            or round(offset * 1000) + duration > MAX_FEED_MS + 1800000
        ):
            raise VisionError("input_limit", index)
        for side in stream.get("side_data_list", []):
            if int(side.get("rotation", 0)) % 180 == 90:
                w, h = h, w
        scale = min(1.0, 1280 / max(w, h), 720 / min(w, h))
        if scale * min(w, h) < 32:
            raise VisionError("invalid_video", index)
        return Source(
            index,
            file,
            angle,
            round(offset * 1000),
            duration,
            2 * int(w * scale / 2),
            2 * int(h * scale / 2),
            tb,
            fps,
            start,
        )
    except (KeyError, IndexError, ValueError, TypeError, ArithmeticError):
        raise VisionError("invalid_video", index) from None


def repeated_opening(src: Source) -> bool:
    """Verify a suspected extra exposure before shifting the scan cadence."""
    pixels = _run(
        [
            *_FFMPEG,
            "-i",
            str(src.path),
            "-map",
            "0:v:0",
            "-vf",
            "scale=64:36:flags=area,format=bgr24",
            "-frames:v",
            "2",
            "-fps_mode",
            "passthrough",
            "-threads:v",
            "1",
            "-f",
            "rawvideo",
            "pipe:1",
        ],
        src.index,
        "decode_failed",
        20,
    )
    if len(pixels) != 2 * 64 * 36 * 3:
        return False
    first, second = np.frombuffer(pixels, np.uint8).reshape(2, -1).astype(np.int16)
    diff = np.abs(first - second)
    return bool(diff.max() < 12 and diff.mean() < 0.5)


_PTS = re.compile(rb"\[showinfo@(scan|clock)\s+@[^\]]+\]\s+n:\s*(\d+)\s+pts:\s*(-?\d+)")
_DURATION = re.compile(rb"\bduration:\s*(\d+)")


class _Clock:
    """Consume FFmpeg timing messages without retaining a full game's timeline."""

    def __init__(self, source: Source) -> None:
        self.src = source
        self.pending = deque[int]()
        self.log = b""
        self.scans = 0
        self.last: int | None = None
        self.step = source.frame_ticks
        self.gap_ticks = max(0.375, 1.8 / source.fps) / float(source.time_base)

    def read(self, chunk: bytes) -> None:
        *lines, self.log = (self.log + chunk).split(b"\n")
        for line in lines:
            self.feed(line)
        if (
            len(self.log) > 1024**2
            or len(self.pending) > 256
            or self.scans > self.src.duration_ms * SCAN_HZ // 1000 + 4
        ):
            raise VisionError("decode_limit", self.src.index)

    def feed(self, line: bytes) -> None:
        match = _PTS.match(line)
        if not match:
            return
        src = self.src
        n, pts = int(match[2]), int(match[3])
        if match[1] == b"scan":
            if n != self.scans:
                raise VisionError("invalid_timestamps", src.index)
            self.pending.append(pts)
            self.scans += 1
            return
        if n == 0:
            # The native clock includes any padding skipped by the sampler.
            src.origin = pts
        if n > src.duration_ms * 120 // 1000 + 120:
            raise VisionError("decode_limit", src.index)
        if self.last is not None:
            if pts < self.last:
                raise VisionError("invalid_timestamps", src.index)
            if pts - self.last > self.gap_ticks and src.end_pts is not None:
                src.gaps[pts] = src.end_pts
        if b"iskey:1" in line and (
            not src.keyframes or (pts - src.keyframes[-1]) * src.time_base >= 1
        ):
            src.keyframes.append(pts)
        duration = _DURATION.search(line)
        ticks = int(duration[1]) if duration else self.step
        src.end_pts = pts + (ticks if 0 < ticks <= self.gap_ticks else self.step)
        self.last = pts


def _frames(proc: subprocess.Popen[bytes], src: Source) -> Iterator[tuple[int, Image]]:
    # Drain both pipes. The native clock records only keyframes, gaps and the
    # final presentation time. The scan clock pairs selected PTS with pixels.
    assert proc.stdout and proc.stderr
    size = src.width * src.height * 3
    clock = _Clock(src)
    pending = clock.pending
    emitted = 0
    pixels = bytearray()
    last_ms = src.offset_ms - 1
    deadline = time.monotonic() + 60 + 2 * src.duration_ms / 1000
    with selectors.DefaultSelector() as selector:
        selector.register(proc.stdout, selectors.EVENT_READ)
        selector.register(proc.stderr, selectors.EVENT_READ)
        while selector.get_map():
            ready = selector.select(20)
            if not ready or time.monotonic() > deadline:
                raise VisionError("time_limit", src.index)
            for key, _ in ready:
                chunk = os.read(key.fd, 65536)
                if not chunk:
                    selector.unregister(key.fd)
                    continue
                if key.fileobj is proc.stdout:
                    pixels.extend(chunk)
                else:
                    clock.read(chunk)
                if len(pixels) > size * 3 + 65536:
                    raise VisionError("decode_limit", src.index)
                while pending and len(pixels) >= size:
                    pts = pending.popleft()
                    at = src.at(pts)
                    if at <= last_ms or at > src.offset_ms + src.duration_ms + 500:
                        raise VisionError("invalid_timestamps", src.index)
                    last_ms = at
                    emitted += 1
                    frame = np.frombuffer(pixels[:size], dtype=np.uint8)
                    del pixels[:size]
                    # The consumer runs inference while this generator is suspended.
                    # Its cost belongs to the runner's overall processing window.
                    handed_off = time.monotonic()
                    yield pts, frame.reshape(src.height, src.width, 3)
                    deadline += time.monotonic() - handed_off
    if not emitted or src.end_pts is None or pixels or pending or proc.wait(timeout=10):
        raise VisionError("decode_failed", src.index)


def decode(src: Source) -> Generator[tuple[int, Image], None, None]:
    # Select the first actual frame in each 200 ms bin, even on a variable-rate
    # recording. An fps conversion would duplicate frames and manufacture evidence.
    bucket = f"floor((t-start_t)*{SCAN_HZ}+0.00001)"
    prior = bucket.replace("(t-", "(prev_selected_t-")
    opening = "select='gt(n,0)'," if src.skip_opening_frame else ""
    filters = (
        f"[0:v:0]settb={src.time_base},showinfo@clock=checksum=0,"
        f"{opening}"
        f"select='isnan(prev_selected_t)+gt({bucket},{prior})',"
        f"scale={src.width}:{src.height},format=bgr24,showinfo@scan=checksum=0[raw]"
    )
    args = [
        *_FFMPEG,
        "-i",
        str(src.path),
        "-filter_complex",
        filters,
        "-map",
        "[raw]",
        "-an",
        "-sn",
        "-dn",
        "-fps_mode",
        "passthrough",
        "-threads:v",
        "1",
        "-f",
        "rawvideo",
        "pipe:1",
    ]
    try:
        with subprocess.Popen(
            args,
            env=_MEDIA_ENV,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        ) as proc:
            try:
                yield from _frames(proc, src)
            finally:
                if proc.poll() is None:
                    proc.kill()
    except FileNotFoundError:
        raise VisionError("missing_ffmpeg") from None
    except (subprocess.SubprocessError, OSError):
        raise VisionError("decode_failed", src.index) from None


def render(src: Source, folder: Path, start_pts: int, end_pts: int, pts: list[int]) -> None:
    """Extract stills and a muted normal-speed H.264 view in one indexed seek."""
    # Unindexed transport streams can seek forward to the next keyframe.
    # Seek before a known preceding keyframe and trim to exact source PTS.
    pos = bisect_right(src.keyframes, start_pts)
    seek_pts = src.keyframes[pos - 1] if pos else src.origin
    seek = max(0.0, float(seek_pts * src.time_base) - src.container_start - 1)
    keep = "+".join(f"eq(pts,{stamp})" for stamp in pts)
    graph = (
        f"[0:v:0]settb={src.time_base},trim=start_pts={start_pts}:end_pts={end_pts},"
        f"scale={src.width}:{src.height},setsar=1,split=2[v][f];"
        "[v]setpts=PTS-STARTPTS,format=yuv420p[clip];"
        f"[f]select='{keep}',setpts=N/TB[frames]"
    )
    _run(
        [
            *_FFMPEG,
            "-v",
            "error",
            "-ss",
            f"{seek:.6f}",
            "-i",
            str(src.path),
            "-filter_complex",
            graph,
            "-map",
            "[clip]",
            "-an",
            "-sn",
            "-dn",
            "-map_metadata",
            "-1",
            "-map_metadata:s:v",
            "-1",
            "-map_chapters",
            "-1",
            "-fps_mode",
            "vfr",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "22",
            "-threads:v",
            "2",
            "-movflags",
            "+faststart",
            str(folder / "clip.mp4"),
            "-map",
            "[frames]",
            "-map_metadata",
            "-1",
            "-fps_mode",
            "passthrough",
            "-c:v",
            "mjpeg",
            "-q:v",
            "3",
            "-threads:v",
            "1",
            str(folder / "frame-%d.jpg"),
        ],
        src.index,
        "render_failed",
        90,
    )
    if not (folder / "clip.mp4").stat().st_size or any(
        not (folder / f"frame-{n}.jpg").is_file() for n in range(1, len(pts) + 1)
    ):
        raise VisionError("render_failed", src.index)
