"""Plan non-overlapping replay files on the actual video presentation clock."""

from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from fractions import Fraction
from itertools import pairwise

from reviewer.contract import LIMITS, Record
from reviewer.frames import numeric
from vision import MAX_INPUTS
from vision.index import master_priority
from vision.media import MAX_BYTES, MAX_FEED_MS, Source, probe
from vision.selection import SCOUT_CONTEXT_SECONDS

from .contract import JobError, own_replay, require
from .media import _local

US = 1_000_000
MAX_PARTS = 1024
MAX_PART = 20_100_000
Span = tuple[int, int]


@dataclass(slots=True, eq=False)
class Clock:
    source: Source
    offset: Fraction  # input offset in microseconds, before muxer rounding
    pts: list[int]  # native, ordered by presentation, before rebasing
    times: list[int]  # game microseconds
    coverage: list[Span]

    def lower_bound(self, edge: int) -> int:
        # Rounding 1001/30000 to 0.033367 would otherwise admit a frame
        # just before a 0.033367s cut. Authorize on the native clock.
        ticks = (edge - self.offset) / (self.source.time_base * US)
        return bisect_left(self.pts, self.pts[0] + math.ceil(ticks))


@dataclass(frozen=True, slots=True)
class Part:
    clock: Clock
    first: int
    stop: int  # exclusive frame index
    end: int  # exclusive game microseconds, possibly inside the last frame

    @property
    def start(self) -> int:
        return self.clock.times[self.first]

    def manifest(self) -> Record:
        return {"start": self.start / US, "seconds": (self.end - self.start) / US}


def _packets(source: Source) -> tuple[list[tuple[int, int]], int | None]:
    # Read timing tables, not pixels. Bound even a file lying about its duration.
    limit = source.duration_ms * 120 // 1000 + 120
    raw = _local(
        [
            "ffprobe",
            "-v",
            "error",
            *source.local,
            "-select_streams",
            "v:0",
            "-read_intervals",
            f"%+#{limit + 1}",
            "-show_entries",
            "packet=pts,duration,flags:packet_side_data=:stream=duration_ts",
            "-of",
            "csv=p=1",
            str(source.path),
        ],
        90,
    )
    packets = []
    duration = None
    count = 0
    try:
        for line in raw.splitlines():
            row = line.split(b",")
            if row[0] == b"packet":
                count += 1
                require(count <= limit, "input_limit")
                require(b"C" not in row[3], "invalid_video")
                if b"D" not in row[3]:  # discard preroll excluded by an edit list
                    packets.append((int(row[1]), int(row[2]) if row[2] != b"N/A" else 0))
            elif row[0] == b"stream" and row[1] != b"N/A":
                duration = int(row[1])
    except (ValueError, IndexError):
        raise JobError("invalid_video") from None
    require(packets, "invalid_video")
    packets.sort()  # packet decode order can differ with B frames
    return packets, duration


def _clock(source: Source, offset: Fraction) -> Clock:
    packets, duration = _packets(source)
    pts = [p for p, _ in packets]
    tick = source.time_base * US
    num, den = tick.numerator, tick.denominator
    # Match FFmpeg's settb rounding after subtracting the first displayed PTS.
    origin = round(offset)
    times = [origin + ((p - pts[0]) * num + den // 2) // den for p in pts]
    require(times[-1] < offset + source.duration_ms * 1000 + 1000, "invalid_video")
    # Same discontinuity rule as vision.media. MP4 can report a recording pause
    # as one long sample. Never fill it by freezing the preceding frame.
    gap = max(0.375, 1.8 / source.fps) / float(source.time_base)
    spans: list[Span] = []
    begin = math.floor(offset)
    for i, (p, length) in enumerate(packets):
        if i + 1 < len(pts):
            require(times[i + 1] > times[i], "invalid_video")
            if pts[i + 1] - p <= gap:
                continue
        step = length if 0 < length <= gap else source.frame_ticks
        tail = p - pts[0] + step
        if duration is not None:
            tail = min(tail, duration)
        end = math.floor(offset + tail * tick)
        if duration is None:
            end = min(end, math.floor(offset) + source.duration_ms * 1000)
        require(times[i] < end, "invalid_video")
        spans.append((begin, end))
        require(len(spans) <= MAX_PARTS, "output_limit")
        if i + 1 < len(pts):
            begin = math.floor(offset + (pts[i + 1] - pts[0]) * tick)
    return Clock(source, offset, pts, times, spans)


def _clocks(inputs: list[Record], job: Record) -> list[Clock]:
    require(isinstance(inputs, list) and len(inputs) <= MAX_INPUTS, "input_limit")
    # acquire() appends provider blocks after uploads. Prefer the Pano master
    # in overlaps. Never promote the provider's follow camera to full rink.
    recording = job.get("recording")
    feeds = job.get("feeds", [])
    uploads = len(feeds) if recording else len(inputs)
    sources = []
    size = elapsed = 0
    for i, raw in enumerate(inputs):
        require(isinstance(raw, dict), "invalid_input")
        if raw.get("angle") != "rink":
            continue
        if recording and i >= uploads and recording["view"] != "pano":
            continue
        marked = i >= uploads or (i < len(feeds) and feeds[i].get("panorama") is True)
        ordered = bool(recording) and i >= uploads
        source = probe(i, raw, panorama=marked, ordered=ordered)
        size += source.path.stat().st_size
        elapsed += source.duration_ms
        require(size <= MAX_BYTES and elapsed <= MAX_FEED_MS, "input_limit")
        sources.append(source)
    sources.sort(key=lambda src: master_priority(src, uploads))
    return [_clock(src, Fraction(str(inputs[src.index]["offset"])) * US) for src in sources]


def _windows(job: Record, clips: list[Record], seconds: float) -> list[Span]:
    level, kind = job.get("level"), job.get("kind")
    stop = math.floor(Fraction(str(seconds)) * US)
    if own_replay(job):
        return [(0, stop)]
    if level not in ("medium", "deep") or kind not in ("game", "playoff"):
        return []
    require(isinstance(clips, list) and len(clips) <= LIMITS[level], "invalid_clip")
    windows = []
    for clip in clips:
        require(isinstance(clip, dict), "invalid_clip")
        if clip.get("angle") != "rink":
            continue
        require({"start", "end", "at"} <= clip.keys(), "invalid_clip")
        start, end, at = clip["start"], clip["end"], clip["at"]
        require(
            numeric(start, -1800, 16200)
            and numeric(end, start + 0.1, start + 60)
            and numeric(at, start, end),
            "invalid_clip",
        )
        if 0 <= at < seconds:
            lo = math.ceil((Fraction(str(start)) - SCOUT_CONTEXT_SECONDS) * US)
            hi = math.floor((Fraction(str(end)) + SCOUT_CONTEXT_SECONDS) * US)
            windows.append((max(0, lo), min(stop, hi)))
    return windows


def context_seconds(job: Record, clips: list[Record]) -> float:
    """Maximum footage to encode, using the exact replay authorization rules."""
    seconds = job["endsAt"] - job["startsAt"]
    total = stop = 0
    for start, end in sorted(_windows(job, clips, seconds)):
        total += max(0, end - max(start, stop))
        stop = max(stop, end)
    return total / US


def _split(clock: Clock, start: int, end: int) -> list[Part]:
    times = clock.times
    first = max(clock.lower_bound(start), bisect_left(times, start))
    stop = min(clock.lower_bound(end), bisect_left(times, end))
    parts = []
    while first < stop and end - times[first] >= 1000:
        remaining = end - times[first]
        if remaining <= MAX_PART:
            parts.append(Part(clock, first, stop, end))
            break
        # Balance the tail instead of leaving a tiny file after each 20s cut.
        count = math.ceil(remaining / MAX_PART)
        target = times[first] + math.ceil(remaining / count)
        latest = bisect_right(times, times[first] + MAX_PART, first, stop) - 1
        cut = min(latest, bisect_left(times, target, first, stop))
        require(cut > first, "invalid_video")
        parts.append(Part(clock, first, cut, times[cut]))
        first = cut
    return parts


def plan(inputs: list[Record], job: Record, clips: list[Record]) -> tuple[float, list[Part]]:
    start, end = job["startsAt"], job["endsAt"]
    require(numeric(start, 0, 2**53 - 1) and numeric(end, 0, 2**53 - 1))
    seconds = end - start
    require(0.001 <= seconds <= MAX_FEED_MS / 1000)
    windows = _windows(job, clips, seconds)
    if not windows or job.get("upgrade"):
        return seconds, []
    clocks = _clocks(inputs, job)
    # Preserve *every* access boundary, including inside an overlap. A viewer
    # with only one retained clip can then receive complete, independent files.
    edges = {t for span in windows for t in span}
    points = sorted(edges | {t for c in clocks for span in c.coverage for t in span})
    ranges: list[tuple[Clock, int, int]] = []
    for lo, hi in pairwise(points):
        if not any(a <= lo and hi <= b for a, b in windows):
            continue
        for clock in clocks:
            if any(a <= lo and hi <= b for a, b in clock.coverage):
                if (
                    ranges
                    and lo not in edges
                    and ranges[-1][0] is clock
                    and ranges[-1][2] == lo
                ):
                    lo = ranges.pop()[1]
                ranges.append((clock, lo, hi))
                require(len(ranges) <= MAX_PARTS, "output_limit")
                break
    parts = [part for c, lo, hi in ranges for part in _split(c, lo, hi)]
    require(len(parts) <= MAX_PARTS, "output_limit")
    return seconds, parts
