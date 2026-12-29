"""Bounded local FFmpeg I/O. Decoded pixels and source paths never enter the report."""

from __future__ import annotations

import json
import math
import os
import re
import selectors
import subprocess
import sys
import time
from array import array
from bisect import bisect_left, bisect_right
from collections import deque
from collections.abc import Callable, Generator, Iterator
from contextlib import ExitStack
from dataclasses import dataclass, field
from fractions import Fraction
from itertools import pairwise
from pathlib import Path
from typing import TYPE_CHECKING, Any

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from . import closeups
from . import strip as strips
from .confine import CODECS, confined
from .end_motion import CROP_SHAPE, EndScan
from .goal_frame import END_CROPS
from .pace import Pace
from .shape import MAX_ORDERED_PIXELS, MAX_PIXELS, Shape, whole_rink

if TYPE_CHECKING:
    from .transits import Transit

Image = NDArray[np.uint8]
Record = dict[str, Any]
SCAN_HZ = 5
US = 1_000_000
MAX_FEED_MS = 4 * 3600 * 1000
MAX_BYTES = 8 * 1024**3


def media_env() -> dict[str, str]:
    env = {"PATH": os.environ.get("PATH", os.defpath), "LC_ALL": "C"}
    if sys.platform == "darwin":
        # With an empty environment CoreFoundation can stall on an account
        # lookup before FFmpeg starts. Derive the hint without inheriting secrets.
        env["__CF_USER_TEXT_ENCODING"] = f"0x{os.getuid():X}:0x0:0x0"
    return env


# Deny manifests, external tracks, and network protocols even on content with a .mp4 name.
_GUARDS = [
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts",
    "-codec_whitelist",
    CODECS,
    "-max_alloc",
    str(128 * 1024**2),
    "-threads",
    "2",
]
_LOCAL = [*_GUARDS, "-max_pixels", str(MAX_PIXELS)]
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
]


class VisionError(Exception):
    """A stable reason and optional zero-based source index, safe to log."""

    def __init__(self, code: str, input_index: int | None = None):
        self.code = code
        self.input_index = input_index
        super().__init__(code)


@dataclass(slots=True)
class GameWindow:
    # Native ticks from the first displayed video frame, exclusive stop.
    first: int
    stop: int
    offset: Fraction
    end_us: int
    # One int64 per in-scope picture (under 14 MiB at the four-hour, 120 Hz
    # limit). Check exported clips against the actual variable-rate clock.
    pts: array[int] = field(default_factory=lambda: array("q"))

    def trim(self) -> str:
        return f"setpts=PTS-STARTPTS,trim=start_pts={self.first}:end_pts={self.stop},"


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
    pace: Pace | None = None  # The job's, when the search has an end.
    skip_opening_frame: bool = False
    # Whole-rink film only. Review media and tracking retain width/height.
    panorama: Shape | None = None
    # A panorama ordered from the provider. Never set for an upload.
    ordered: bool = False
    codec: str = ""
    offset_us: int | None = None
    duration_pts: int | None = None
    window: GameWindow | None = None
    end_scan: EndScan | None = None
    replay_tracking: bool = False
    measured_plane: bool = False
    transits: list[Transit] = field(default_factory=list)
    review_sweaters: bool = False
    review_prints: bool = False
    check_prints: bool = False
    disputed: set[tuple[str, int]] = field(default_factory=set)
    # Each asked once at each reading of the film: a filter for every picture, and the pipe or
    # file for what it makes, which is closed here.
    beside: list[Callable[[Source], tuple[str, int] | None]] = field(default_factory=list)

    @property
    def max_pixels(self) -> int:
        return MAX_ORDERED_PIXELS if self.ordered else MAX_PIXELS

    @property
    def local(self) -> list[str]:
        """Input options for this film, with the pixel limit it was probed under."""
        return [*_GUARDS, "-max_pixels", str(self.max_pixels)]

    def restrict(self, offset: float, seconds: int) -> None:
        # A native NTSC timestamp can precede a cut even when its rounded
        # microsecond stamp equals it. Require both clocks to be in range.
        start = Fraction(str(offset))
        self.offset_us = round(start * US)
        length = (
            self.duration_pts * self.time_base
            if self.duration_pts is not None
            else Fraction(self.duration_ms, 1000)
        )
        end = min(start + length, Fraction(seconds))
        end_us = math.floor(end * US)
        tick = self.time_base
        first = max(0, math.ceil(-start / tick))
        stop = min(
            math.ceil((end - start) / tick),
            math.ceil((end_us - self.offset_us - Fraction(1, 2)) / (tick * US)),
        )
        self.window = GameWindow(first, stop, start, end_us)

    @property
    def frame_ticks(self) -> int:
        return max(1, round(1 / self.fps / float(self.time_base)))

    def at(self, pts: int) -> int:
        if self.window:
            return round(self.measured_us(pts) / 1000)
        return self.offset_ms + round((pts - self.origin) * self.time_base * 1000)

    def measured_us(self, pts: int) -> int:
        # Replay parts use half-open microsecond boundaries. Match FFmpeg's
        # settb rounding from the first displayed PTS.
        offset = self.offset_us if self.offset_us is not None else self.offset_ms * 1000
        num = (pts - self.origin) * self.time_base.numerator * US
        den = self.time_base.denominator
        return offset + (num + den // 2) // den

    def observed_at(self, pts: int) -> float:
        return self.measured_us(pts) / US

    def review_at(self, pts: int) -> float:
        return self.observed_at(pts) if self.window else self.at(pts) / 1000

    def end_us(self, pts: int) -> int:
        if self.window is None:
            return self.at(pts) * 1000
        if pts - self.origin == self.window.stop:
            return self.window.end_us
        end = self.window.offset + (pts - self.origin) * self.time_base
        return min(math.floor(end * US), self.window.end_us)


def _run(command: list[str], index: int, code: str, timeout: int) -> bytes:
    try:
        env = media_env()
        return subprocess.run(
            confined(command, env["PATH"]),
            env=env,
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


def probe(
    index: int,
    raw: Record,
    *,
    panorama: bool = False,
    ordered: bool = False,
    timeout: int = 20,
) -> Source:
    """Read a film's size and clock. Only the provider's own panorama is `ordered`."""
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
            *_GUARDS,
            "-max_pixels",
            str(MAX_ORDERED_PIXELS if ordered else MAX_PIXELS),
            "-select_streams",
            "v:0",
            "-show_entries",
            (
                "stream=codec_name,width,height,time_base,duration,duration_ts,avg_frame_rate,r_frame_rate:"
                "stream_side_data=rotation:format=duration,start_time"
            ),
            "-of",
            "json",
            str(file),
        ],
        index,
        "invalid_video",
        timeout,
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
        for side in stream.get("side_data_list", []):
            if int(side.get("rotation", 0)) % 180 == 90:
                w, h = h, w
        shape = (
            whole_rink((w, h), ordered=ordered)
            if (panorama or ordered) and angle == "rink"
            else None
        )
        if (
            w * h > (MAX_ORDERED_PIXELS if ordered and shape else MAX_PIXELS)
            or max(w, h) > 8192
            or duration > MAX_FEED_MS
            or round(offset * 1000) + duration > MAX_FEED_MS + 1800000
        ):
            raise VisionError("input_limit", index)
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
            panorama=shape,
            ordered=ordered,
            codec=stream.get("codec_name", ""),
            offset_us=round(offset * 1_000_000),
            duration_pts=int(stream["duration_ts"]) if "duration_ts" in stream else None,
        )
    except (KeyError, IndexError, ValueError, TypeError, ArithmeticError):
        raise VisionError("invalid_video", index) from None


def apart(path: Path, index: int) -> float:
    """The longest time from a key picture to the next, or to the film's end, in seconds."""
    shown = ["-select_streams", "v:0", "-show_entries", "packet=pts_time,flags", "-of", "json"]
    command = ["ffprobe", "-v", "error", *_GUARDS, *shown, str(_local_file(index, str(path)))]
    try:
        packets = json.loads(_run(command, index, "invalid_video", 20))["packets"]
        keys = [float(p["pts_time"]) for p in packets if "K" in p["flags"]]
        ends = [*keys[1:], float(packets[-1]["pts_time"])]
        return max(end - key for key, end in zip(keys, ends, strict=True))
    except (LookupError, TypeError, ValueError):
        raise VisionError("invalid_video", index) from None


def _first_dts(path: Path, index: int) -> float:
    """When a film's first picture is decoded, on its own clock."""
    shown = ["-select_streams", "v:0", "-read_intervals", "%+#20", "-show_entries"]
    command = ["ffprobe", "-v", "error", *_GUARDS, *shown, "packet=dts_time", "-of", "json"]
    command.append(str(_local_file(index, str(path))))
    try:
        first = json.loads(_run(command, index, "invalid_video", 20))["packets"][0]
        return float(first["dts_time"])
    except (LookupError, TypeError, ValueError):
        raise VisionError("invalid_video", index) from None


def join(parts: list[tuple[Path, float]], target: Path, index: int) -> None:
    """Put the replay's parts of one half hour together again without encoding any picture.

    The parts stand beside each other, each with the time it begins at. A part starts
    at zero, so the list says how far the next one is from it.
    """
    for path, _ in parts:
        # Anything else may be a list itself, which names the same film many times over.
        with path.open("rb") as file:
            if file.read(8)[4:] != b"ftyp":
                raise VisionError("invalid_video", index)
    most = sum(path.stat().st_size for path, _ in parts) + 1024**2
    lines = ["ffconcat version 1.0"]
    for i, (path, at) in enumerate(parts):
        lines.append(f"file '{path.name}'")
        if i + 1 < len(parts):
            # It ends where the next begins: what both filmed is taken from the next.
            # `outpoint` is a decoding time of the file, which does not start at zero.
            lines.append(f"outpoint {_first_dts(path, index) + parts[i + 1][1] - at:.6f}")
            lines.append(f"duration {parts[i + 1][1] - at:.6f}")
    listed = parts[0][0].parent / f"join-{index}.txt"
    try:
        listed.write_text("\n".join(lines) + "\n")
        guards = list(_GUARDS)
        guards[guards.index("-format_whitelist") + 1] = "concat,mov,mp4,m4a,3gp,3g2,mj2"
        _run(
            [
                *_FFMPEG,
                "-v",
                "error",
                *guards,
                "-f",
                "concat",
                "-safe",
                "1",
                # Each part's own parameters go ahead of its key pictures.
                "-auto_convert",
                "1",
                "-i",
                str(listed),
                "-map",
                "0:v:0",
                "-c:v",
                "copy",
                "-video_track_timescale",
                str(US),
                "-fs",
                str(most),
                str(target),
            ],
            index,
            "invalid_video",
            600,
        )
        if target.stat().st_size >= most:
            raise VisionError("invalid_video", index)
    except OSError as error:
        raise VisionError("media_io", index) from error
    finally:
        listed.unlink(missing_ok=True)


def repeated_opening(src: Source) -> bool:
    """Verify a suspected extra exposure before shifting the scan cadence."""
    if src.window and src.window.first:
        return False  # The original opening is outside the schedule.
    trim = src.window.trim() if src.window else ""
    pixels = _run(
        [
            *_FFMPEG,
            *src.local,
            "-i",
            str(src.path),
            "-map",
            "0:v:0",
            "-vf",
            f"{trim}scale=64:36:flags=area,format=bgr24",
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


_PTS = re.compile(rb"\[showinfo@(scan|clock|ends)\s+@[^\]]+\]\s+n:\s*(\d+)\s+pts:\s*(-?\d+)")
_DURATION = re.compile(rb"\bduration:\s*(\d+)")
_SIZE = re.compile(rb"\bs:(\d+)x(\d+)\b")


class _Clock:
    """Pair sampled pictures with native PTS and bound the source clock."""

    def __init__(self, source: Source) -> None:
        self.src = source
        self.pending = deque[int]()
        self.log = b""
        self.native = 0
        self.scans = 0
        self.crops = 0
        # At most this many pictures a second are asked for.
        self.rate = sum(source.pace.rates(source.fps)) if source.pace else SCAN_HZ
        self.last: int | None = None
        self.size = source.panorama.native if source.panorama else None
        self.step = source.frame_ticks
        self.gap_ticks = max(0.375, 1.8 / source.fps) / float(source.time_base)

    def read(self, chunk: bytes) -> None:
        *lines, self.log = (self.log + chunk).split(b"\n")
        for line in lines:
            self.feed(line)
        if (
            len(self.log) > 1024**2
            or len(self.pending) > 256
            or self.scans > self.src.duration_ms * self.rate // 1000 + 4
        ):
            raise VisionError("decode_limit", self.src.index)

    def feed(self, line: bytes) -> None:
        match = _PTS.match(line)
        if not match:
            return
        src = self.src
        window = src.window
        n, pts = int(match[2]), int(match[3])
        if match[1] == b"ends":
            pos = n + int(src.skip_opening_frame)
            if (
                src.end_scan is None
                or window is None
                or n != self.crops
                or pos >= len(window.pts)
                or window.pts[pos] != pts + src.origin
            ):
                raise VisionError("invalid_timestamps", src.index)
            self.crops += 1
            return
        if match[1] == b"scan":
            if n != self.scans:
                raise VisionError("invalid_timestamps", src.index)
            if window:
                # trim operates after subtracting STARTPTS. Restore the
                # original epoch for rendering and verify before inference.
                if not window.first <= pts < window.stop:
                    raise VisionError("invalid_timestamps", src.index)
                pts += src.origin
                pos = bisect_left(window.pts, pts)
                if (
                    pos == len(window.pts)
                    or window.pts[pos] != pts
                    or not 0 <= src.measured_us(pts) < window.end_us
                ):
                    raise VisionError("invalid_timestamps", src.index)
            self.pending.append(pts)
            self.scans += 1
            return
        if window and n != self.native:
            # A filter restart (e.g. a resolution change) cannot silently
            # rebase STARTPTS and authorize another interval.
            raise VisionError("invalid_timestamps", src.index)
        # The probe reads what the file claims. Hold each decoded picture to
        # it, or to the first one: a film can change size inside.
        if seen := _SIZE.search(line):
            size = int(seen[1]), int(seen[2])
            if size != (self.size or size) or math.prod(size) > src.max_pixels:
                raise VisionError("invalid_video", src.index)
            self.size = size
        self.native += 1
        if n == 0:
            # The native clock includes any padding skipped by the sampler.
            src.origin = pts
        if n > src.duration_ms * 120 // 1000 + 120:
            raise VisionError("decode_limit", src.index)
        previous, self.last = self.last, pts
        if previous is not None and pts < previous:
            raise VisionError("invalid_timestamps", src.index)
        if b"iskey:1" in line and (
            not src.keyframes or (pts - src.keyframes[-1]) * src.time_base >= 1
        ):
            src.keyframes.append(pts)
        if window:
            if pts - src.origin < window.first:
                return
            if pts - src.origin >= window.stop:
                # A cut may fall inside the last picture, or in a pause.
                # Only a continuous next exposure can extend the tail.
                if (
                    previous is not None
                    and window.pts
                    and previous == window.pts[-1]
                    and pts - previous <= self.gap_ticks
                ):
                    src.end_pts = src.origin + window.stop
                return
            if previous == pts:
                raise VisionError("invalid_timestamps", src.index)
            window.pts.append(pts)
        if previous is not None and pts - previous > self.gap_ticks and src.end_pts is not None:
            src.gaps[pts] = src.end_pts
        duration = _DURATION.search(line)
        ticks = int(duration[1]) if duration else self.step
        src.end_pts = pts + (ticks if 0 < ticks <= self.gap_ticks else self.step)
        if window:
            src.end_pts = min(src.end_pts, src.origin + window.stop)


class _EndFrames:
    """Match the second FFmpeg output to the same restricted native clock."""

    def __init__(self, clock: _Clock) -> None:
        self.clock = clock
        self.src = clock.src
        self.next = 0
        self.buffer = bytearray()

    def feed(self, chunk: bytes) -> None:
        window = self.src.window
        scan = self.src.end_scan
        assert window and scan
        self.buffer.extend(chunk)
        size = math.prod(CROP_SHAPE)
        while self.next < self.clock.crops and len(self.buffer) >= size:
            pts = window.pts[self.next + int(self.src.skip_opening_frame)]
            frame = np.frombuffer(self.buffer, dtype=np.uint8, count=size).reshape(CROP_SHAPE)
            scan.push(self.src.measured_us(pts), frame)
            self.next += 1
            self.buffer = self.buffer[size:]
        if len(self.buffer) > 3 * size + 65536:
            raise VisionError("decode_limit", self.src.index)

    def finish(self) -> None:
        window = self.src.window
        scan = self.src.end_scan
        assert window and scan
        expected = max(0, len(window.pts) - int(self.src.skip_opening_frame))
        if self.buffer or self.next != expected or self.clock.crops != expected:
            raise VisionError("decode_failed", self.src.index)
        scan.finish()


# A place in memory for a picture of this shape. None: it gets one of its own.
Room = Callable[[tuple[int, ...]], Image | None]


def _frames(
    proc: subprocess.Popen[bytes],
    src: Source,
    end_fd: int | None = None,
    room: Room | None = None,
) -> Iterator[tuple[int, Image]]:
    # Drain each pipe. Pair pixels only with their own checked clock.
    assert proc.stdout and proc.stderr
    w, h = src.panorama.size if src.panorama else (src.width, src.height)
    # A selected 3840x1920 exposure is 10.55 MiB in 4:2:0. Even for a long
    # feed the pipe and consumer hold only a bounded number of exposures.
    planar = src.panorama is not None and h % 2 == 0
    size = w * h * 3 // (2 if planar else 1)
    clock = _Clock(src)
    pending = clock.pending
    emitted = 0
    # Each picture is read straight into its own memory: its place for the helpers
    # where it needs no conversion. A 4:2:0 one is converted, so its memory serves again.
    full: deque[Image] = deque()
    spare: list[Image] = []
    part, filled = None, 0
    last_ms = src.at(src.origin) - 1
    deadline = time.monotonic() + 60 + 2 * src.duration_ms / 1000
    with selectors.DefaultSelector() as selector:
        selector.register(proc.stdout, selectors.EVENT_READ)
        selector.register(proc.stderr, selectors.EVENT_READ)
        ends = None
        if end_fd is not None:
            ends = _EndFrames(clock)
            selector.register(end_fd, selectors.EVENT_READ)
        while selector.get_map():
            ready = selector.select(20)
            if not ready or time.monotonic() > deadline:
                raise VisionError("time_limit", src.index)
            for key, _ in ready:
                if key.fileobj is proc.stdout:
                    if part is None:
                        part = spare.pop() if spare else None
                        if part is None and room and not planar:
                            part = room((h, w, 3))
                        if part is None:
                            part = np.empty(size, np.uint8)
                    read = os.readv(key.fd, [part.reshape(-1)[filled:]])
                    if not read:
                        selector.unregister(key.fd)
                        continue
                    filled += read
                    if filled == size:
                        full.append(part)
                        part, filled = None, 0
                else:
                    chunk = os.read(key.fd, 65536)
                    if not chunk:
                        selector.unregister(key.fd)
                        continue
                    if ends and key.fd == end_fd:
                        ends.feed(chunk)
                    else:
                        clock.read(chunk)
                        if ends:
                            ends.feed(b"")
                if len(full) * size + filled > size * 3 + 65536:
                    raise VisionError("decode_limit", src.index)
                while pending and full:
                    pts = pending.popleft()
                    at = src.at(pts)
                    if at <= last_ms or at > src.offset_ms + src.duration_ms + 500:
                        raise VisionError("invalid_timestamps", src.index)
                    last_ms = at
                    emitted += 1
                    frame = full.popleft()
                    if planar:
                        image = cv.cvtColor(
                            frame.reshape(h * 3 // 2, w),
                            cv.COLOR_YUV2BGR_I420,
                            room((h, w, 3)) if room else None,
                        )
                        spare.append(frame)
                    else:
                        image = frame.reshape(h, w, 3)
                    del frame
                    # The consumer runs inference while this generator is suspended.
                    # Its cost belongs to the runner's overall processing window.
                    handed_off = time.monotonic()
                    yield pts, np.asarray(image, dtype=np.uint8)
                    deadline += time.monotonic() - handed_off
                    del image
    if ends:
        ends.finish()
    empty = src.window and not src.window.pts and clock.last is not None
    if (
        (not empty and (not emitted or src.end_pts is None))
        or filled
        or full
        or pending
        or proc.wait(timeout=10)
    ):
        raise VisionError("decode_failed", src.index)


def decode(src: Source, room: Room | None = None) -> Generator[tuple[int, Image], None, None]:
    # Select the first actual frame in each 200 ms bin, even on a variable-rate
    # recording. An fps conversion would duplicate frames and manufacture evidence.
    # A search that may slow down takes the first frame of each rate's bins.
    rates = src.pace.rates(src.fps) if src.pace else (SCAN_HZ,)
    buckets = [f"floor((t-start_t)*{rate}+0.00001)" for rate in rates]
    chosen = "+".join(f"gt({b},{b.replace('(t-', '(prev_selected_t-')})" for b in buckets)
    opening = "select='gt(n,0)'," if src.skip_opening_frame else ""
    # Decode from the first displayed video PTS, never from a seek rounded
    # to time or a keyframe. Select the scan cadence *after* the native cut.
    trim = src.window.trim() if src.window else ""
    w, h = src.panorama.size if src.panorama else (src.width, src.height)
    # OpenCV's I420 conversion expects limited-range BT.601. Keep BGR for
    # odd-height sources and for the unchanged ordinary scan.
    output = (
        f"scale={w}:{h}:out_color_matrix=bt601:out_range=tv,format=yuv420p"
        if src.panorama and h % 2 == 0
        else f"scale={w}:{h},format=bgr24"
    )
    # Both products come from the same decode *after* the time restriction.
    # Preserve the native luma for both ends, pointing the far end the same
    # way for one calibration. Only bounded in-memory crops cross this pipe.
    # hstack can rescale very fine MP4 clocks to microseconds. Validate the
    # single native timestamp before splitting the same picture into crops.
    # Still require one full paired output per checked tick in _EndFrames.
    (lx, ly), (rx, ry) = END_CROPS
    ends = (
        "split=2[main][ends];[ends]format=yuv420p,extractplanes=y,"
        "showinfo@ends=checksum=0,split=2[l][r];"
        f"[l]crop=320:200:{lx}:{ly}[left];[r]crop=320:200:{rx}:{ry},hflip[right];"
        "[left][right]hstack=inputs=2[crops];[main]"
        if src.end_scan
        else ""
    )
    more = [one for ask in src.beside if (one := ask(src)) is not None]
    extra = (
        f"split={len(more) + 1}{''.join(f'[more{i}]' for i in range(len(more)))}[rest];"
        + "".join(f"[more{i}]{made}[beside{i}];" for i, (made, _) in enumerate(more))
        + "[rest]"
        if more
        else ""
    )
    filters = (
        f"[0:v:0]settb={src.time_base},showinfo@clock=checksum=0,"
        f"{trim}{opening}{extra}{ends}"
        f"select='isnan(prev_selected_t)+{chosen}',"
        f"{output},showinfo@scan=checksum=0[raw]"
    )
    args = [
        *_FFMPEG,
        *src.local,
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
        with ExitStack() as stack:
            end_fd = None
            senders = []
            for i, (_, to) in enumerate(more):
                senders.append((f"[beside{i}]", stack.enter_context(os.fdopen(to, "wb"))))
            if src.end_scan:
                end_fd, sender = os.pipe()
                stack.callback(os.close, end_fd)
                senders.append(("[crops]", stack.enter_context(os.fdopen(sender, "wb"))))
            for label, write in senders:
                args.extend(
                    [
                        "-map",
                        label,
                        "-an",
                        "-sn",
                        "-dn",
                        "-fps_mode",
                        "passthrough",
                        "-threads:v",
                        "1",
                        "-f",
                        "rawvideo",
                        f"pipe:{write.fileno()}",
                    ]
                )
            proc = stack.enter_context(
                subprocess.Popen(
                    confined(args),
                    env=media_env(),
                    pass_fds=[write.fileno() for _, write in senders],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                )
            )
            for _, write in senders:
                write.close()
            try:
                yield from _frames(proc, src, end_fd, room)
            finally:
                if proc.poll() is None:
                    proc.kill()
    except FileNotFoundError:
        raise VisionError("missing_ffmpeg") from None
    except (subprocess.SubprocessError, OSError):
        raise VisionError("decode_failed", src.index) from None


def _clip_clock(src: Source, start: int, end: int, stills: list[int]) -> list[int]:
    """Return the measured microseconds of every picture and the exclusive end."""
    window = src.window
    assert window is not None
    first = bisect_left(window.pts, start)
    stop = bisect_left(window.pts, end)
    stamps = window.pts[first:stop]
    if (
        not stamps
        or stamps[0] != start
        or end > src.origin + window.stop
        or any(b <= a for a, b in pairwise(stills))
        or not set(stills).issubset(stamps)
    ):
        raise VisionError("invalid_timestamps", src.index)
    times = [src.measured_us(p) for p in stamps]
    times.append(src.end_us(end))
    if any(b <= a for a, b in pairwise(times)):
        raise VisionError("invalid_timestamps", src.index)
    return times


def _verify_cut(src: Source, path: Path, times: list[int]) -> None:
    # Duration alone can hide preroll, dropped frames, or a seek jumping
    # past the intended keyframe. Confirm every packet before model review.
    raw = _run(
        [
            "ffprobe",
            "-v",
            "error",
            *_LOCAL,
            "-read_intervals",
            f"%+#{len(times)}",
            "-show_entries",
            "stream=time_base,duration_ts:packet=pts,duration,flags:packet_side_data=",
            "-of",
            "json",
            str(path),
        ],
        src.index,
        "render_failed",
        20,
    )
    try:
        data = json.loads(raw)
        (stream,) = data["streams"]
        if (
            stream["time_base"] == f"1/{US}"
            and stream["duration_ts"] == times[-1] - times[0]
            and len(data["packets"]) == len(times) - 1
            and all(
                p["pts"] == times[i] - times[0]
                and p["duration"] == times[i + 1] - times[i]
                and "D" not in p["flags"]
                and "C" not in p["flags"]
                for i, p in enumerate(data["packets"])
            )
        ):
            return
    except (KeyError, TypeError, ValueError):
        pass
    raise VisionError("render_failed", src.index)


def render(
    src: Source,
    folder: Path,
    start_pts: int,
    end_pts: int,
    pts: list[int],
    *,
    layout: closeups.Layout | None = None,
    strip: strips.Strip | None = None,
    movie: bool = True,
) -> bool:
    """Extract stills and a muted normal-speed H.264 view in one indexed seek.

    Without `movie` only the pictures are made, the same ones. `render_movie` makes
    the view later, for a clip that will be shown."""
    if strip and src.panorama and src.window:
        try:
            return _extract(src, folder, start_pts, end_pts, pts, layout, strip, movie)
        except Exception:  # noqa: BLE001 - cut again without it, as if never planned
            for made in ("clip.mp4", "strip.raw", "strip.jpg", "detail.yuv"):
                (folder / made).unlink(missing_ok=True)
            for still in folder.glob("frame-*.jpg"):
                still.unlink()
    return _extract(src, folder, start_pts, end_pts, pts, layout, None, movie)


def render_movie(
    src: Source,
    folder: Path,
    start_pts: int,
    end_pts: int,
    pts: list[int],
    *,
    timeout: float = 90,
) -> None:
    """The view of a clip whose pictures are made. `pts` are those of its stills."""
    _render(src, folder, start_pts, end_pts, pts, pictures=False, timeout=timeout)


def _extract(
    src: Source,
    folder: Path,
    start_pts: int,
    end_pts: int,
    pts: list[int],
    layout: closeups.Layout | None,
    strip: strips.Strip | None,
    movie: bool,
) -> bool:
    if not layout:
        _render(src, folder, start_pts, end_pts, pts, strip=strip, movie=movie)
        return False
    if (
        not src.review_prints
        or not src.panorama
        or not src.window
        or src.angle != "rink"
        or src.panorama.size[1] % 2
        or len(pts) > 8
        or not set(layout).issubset(pts)
    ):
        raise VisionError("render_failed", src.index)
    # Eight pictures maximum, in the job's private folder, removed even on
    # interruption. No crop or native still is sent to the replay archive.
    raw = folder / "detail.yuv"
    try:
        _render(src, folder, start_pts, end_pts, pts, raw, strip, movie=movie)
        return closeups.stills(raw, src.panorama.size, (src.width, src.height), pts, layout)
    except (cv.error, OSError, ValueError):
        raise VisionError("render_failed", src.index) from None
    finally:
        raw.unlink(missing_ok=True)


def _render(
    src: Source,
    folder: Path,
    start_pts: int,
    end_pts: int,
    pts: list[int],
    raw: Path | None = None,
    strip: strips.Strip | None = None,
    *,
    movie: bool = True,
    pictures: bool = True,
    timeout: float = 90,
) -> None:
    # Unindexed transport streams can seek forward to the next keyframe.
    # Seek before a known preceding keyframe and trim to exact source PTS.
    pos = bisect_right(src.keyframes, start_pts)
    seek_pts = src.keyframes[pos - 1] if pos else src.origin
    seek = max(0.0, float(seek_pts * src.time_base) - src.container_start - 1)
    seek_args = ["-ss", f"{seek:.6f}"] if seek > 0 else []
    times = _clip_clock(src, start_pts, end_pts, pts) if src.window else []
    rebase = ""
    # setpts clears frame durations in FFmpeg 7, so give the last packet one.
    step = src.time_base * src.frame_ticks
    fill = f"setts=pts=PTS:dts=DTS:duration='if(DURATION,DURATION,{step}/TB)'"
    timing = ["-fps_mode", "vfr", "-bsf:v", fill]
    if times:
        # Same rounding as the replay clock. Keep the original cadence,
        # including partial final pictures and cuts between native ticks.
        rebase = f"setpts=PTS-({src.origin}),settb=1/{US},"
        timing = [
            "-fps_mode",
            "passthrough",
            "-enc_time_base",
            f"1/{US}",
            "-bf",
            "0",
            "-bsf:v",
            f"setts=duration='if(eq(N,{len(times) - 2}),{times[-1] - times[-2]},DURATION)'",
            "-movie_timescale",
            str(US),
            "-video_track_timescale",
            str(US),
            "-write_tmcd",
            "0",
        ]
    keep = "+".join(f"eq(pts,{stamp})" for stamp in pts)
    # Negotiate the movie range explicitly before splitting. Otherwise
    # the MJPEG encoder can force a full-range detour on the H.264 stream.
    clip_scale = f"scale={src.width}:{src.height}:out_range=tv,format=yuv420p,setsar=1"
    head = f"[0:v:0]settb={src.time_base},trim=start_pts={start_pts}:end_pts={end_pts},"
    view = f"{rebase}setpts=PTS-STARTPTS,format=yuv420p[clip]"
    chosen = f"select='{keep}',setpts=N/TB"
    if not pictures:
        graph = f"{head}{clip_scale},{view}"
    elif not movie:
        graph = f"{head}{chosen},{clip_scale}[frames]"
    else:
        graph = f"{head}{clip_scale},split=2[v][f];[v]{view};[f]{chosen}[frames]"
    still_args = ["-c:v", "mjpeg", "-q:v", "3", "-threads:v", "1", str(folder / "frame-%d.jpg")]
    if raw is not None and src.panorama:
        w, h = src.panorama.size
        # Split before downscaling. Decode once, preserving exact timestamps
        # and the same limited-range conversion used by the jersey reader.
        large = (
            f"{chosen},scale={w}:{h}:out_color_matrix=bt601:"
            f"out_range=tv,format=yuv420p[frames]"
        )
        if pictures:
            graph = f"{head}{large}"
            if movie:
                graph = f"{head}split=2[v][f];[v]{clip_scale},{view};[f]{large}"
        still_args = [
            "-c:v",
            "rawvideo",
            "-threads:v",
            "1",
            "-frames:v",
            str(len(pts) + 1),
            "-f",
            "rawvideo",
            str(raw),
        ]
    cut: list[str] = []
    if not pictures:
        still_args = []
    if pictures and strip and src.panorama:
        # The same decode also cuts the net front from the camera's own pixels.
        pw, ph = src.panorama.size
        w, h, x, y = strip.crop
        looks = "+".join(f"eq(pts,{stamp})" for stamp in strip.pts)
        graph = (
            f"{head}split=2[m][s];[s]select='{looks}',setpts=N/TB,scale={pw}:{ph},"
            f"crop={w}:{h}:{x}:{y},scale={strips.CELL_W}:{strips.CELL_H},format=bgr24[strip];"
            f"[m]{graph.removeprefix(head)}"
        )
        cut = ["-map", "[strip]", "-fps_mode", "passthrough", "-c:v", "rawvideo"]
        cut += ["-f", "rawvideo", str(folder / "strip.raw")]
    film = [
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
            *timing,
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
    ]
    looked = ["-map", "[frames]", "-map_metadata", "-1", "-fps_mode", "passthrough"]
    _run(
        [
            *_FFMPEG,
            *src.local,
            "-v",
            "error",
            *seek_args,
            "-i",
            str(src.path),
            "-filter_complex",
            graph,
            *(film if movie else []),
            *([*looked, *still_args, *cut] if pictures else []),
        ],
        src.index,
        "render_failed",
        # A clip is about eight seconds of film. Five at a time took two seconds each, and
        # twelve on a machine with ten times the work it could do.
        timeout,
    )
    if strip and cut:
        try:
            strips.compose(folder / "strip.raw", strip, folder / "strip.jpg")
        except Exception:  # noqa: BLE001 - the moment keeps its other pictures
            (folder / "strip.jpg").unlink(missing_ok=True)
        finally:
            (folder / "strip.raw").unlink(missing_ok=True)
    if (movie and not (folder / "clip.mp4").stat().st_size) or (
        pictures
        and raw is None
        and any(not (folder / f"frame-{n}.jpg").is_file() for n in range(1, len(pts) + 1))
    ):
        raise VisionError("render_failed", src.index)
    if movie and times:
        _verify_cut(src, folder / "clip.mp4", times)
