"""Plan non-overlapping replay files on the actual video presentation clock."""

from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from dataclasses import dataclass, field
from fractions import Fraction
from itertools import pairwise
from pathlib import Path

from reviewer.contract import LIMITS, Record
from reviewer.frames import numeric
from vision import MAX_INPUTS
from vision.index import master_priority
from vision.media import MAX_BYTES, MAX_FEED_MS, Source, VisionError, probe
from vision.selection import SCOUT_CONTEXT_SECONDS

from .contract import JobError, require, whole_film
from .media import _LOCAL, _coding, _local, _starts_anew

US = 1_000_000
MAX_PARTS = 1024
MAX_PART = 20_100_000
# The player loads a part's successor only once the part plays.
MIN_PART = 2_000_000
# A film of hours in one-frame fragments has fewer.
MAX_BOXES = 1_000_000
Span = tuple[int, int]


@dataclass(slots=True, eq=False)
class Clock:
    source: Source
    offset: Fraction  # input offset in microseconds, before muxer rounding
    pts: list[int]  # native, ordered by presentation, before rebasing
    times: list[int]  # game microseconds
    coverage: list[Span]
    # For film whose pictures may be copied: the bytes of each, those a reader can
    # start at, and the key pictures that lean on an earlier one.
    sizes: list[int] = field(default_factory=list)
    joins: list[int] = field(default_factory=list)
    leans: list[int] = field(default_factory=list)
    places: list[int] = field(default_factory=list)  # where each picture's bytes start
    settings: tuple[bytes, ...] | None = None  # the film's, once a copy is compared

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
    copied: bool = False

    @property
    def start(self) -> int:
        return self.clock.times[self.first]

    def manifest(self) -> Record:
        return {"start": self.start / US, "seconds": (self.end - self.start) / US}


def _packets(
    source: Source,
) -> tuple[list[tuple[int, int, int, int, bool]], int | None]:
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
            "packet=pts,duration,size,pos,flags:packet_side_data=:stream=duration_ts",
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
                require(b"C" not in row[5], "invalid_video")
                if b"D" not in row[5]:  # discard preroll excluded by an edit list
                    length = int(row[2]) if row[2] != b"N/A" else 0
                    at = int(row[4]) if row[4] != b"N/A" else -1
                    packets.append((int(row[1]), length, int(row[3]), at, b"K" in row[5]))
            elif row[0] == b"stream" and row[1] != b"N/A":
                duration = int(row[1])
    except (ValueError, IndexError):
        raise JobError("invalid_video") from None
    require(packets, "invalid_video")
    return packets, duration  # in decode order, which can differ with B frames


def _descriptions(path: Path) -> set[int]:
    """How many sample descriptions the tracks of an MP4 have."""
    counts: set[int] = set()
    boxes = 0
    with path.open("rb") as film:
        spans = [(0, path.stat().st_size)]
        while spans:
            at, end = spans.pop()
            while at + 8 <= end:
                boxes += 1
                require(boxes <= MAX_BOXES, "input_limit")
                film.seek(at)
                head = film.read(16)
                size, kind, body = int.from_bytes(head[:4], "big"), head[4:8], at + 8
                if size == 1:
                    size, body = int.from_bytes(head[8:16], "big"), at + 16
                size = size or end - at
                if size < body - at:
                    break
                if kind in (b"moov", b"trak", b"mdia", b"minf", b"stbl"):
                    spans.append((body, min(end, at + size)))
                elif kind == b"stsd":
                    film.seek(body + 4)
                    counts.add(int.from_bytes(film.read(4), "big"))
                at += size
    return counts


def _copyable(source: Source) -> bool:
    """Whether the film is already in the replay's own form."""
    try:
        coding = _coding(source, source.path)
        turned = _local(
            [
                "ffprobe",
                "-v",
                "error",
                *_LOCAL,
                *source.local,
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream_side_data=rotation",
                "-of",
                "csv=p=0",
                str(source.path),
            ],
            20,
        )
    except (JobError, VisionError, ValueError):
        return False
    return (
        coding.get("codec_name") == "h264"
        and coding.get("pix_fmt") in ("yuv420p", "yuvj420p")
        and 0 < coding.get("width", 0) <= 3840
        and 0 < coding.get("height", 0) <= 1920
        and coding.get("field_order", "progressive") in ("progressive", "unknown")
        and turned.strip(b" ,\r\n0") == b""
        # A second description would be lost, and its pictures with it.
        and _descriptions(source.path) == {1}
    )


def _clock(source: Source, offset: Fraction) -> Clock:
    stored, duration = _packets(source)
    packets = sorted(stored)
    pts = [p[0] for p in packets]
    tick = source.time_base * US
    num, den = tick.numerator, tick.denominator
    # Match FFmpeg's settb rounding after subtracting the first displayed PTS.
    origin = round(offset)
    times = [origin + ((p - pts[0]) * num + den // 2) // den for p in pts]
    # The last picture can begin a moment past the stated length: see below.
    late = 1000 + round(source.frame_ticks * tick / 2)
    require(times[-1] < offset + source.duration_ms * 1000 + late, "invalid_video")
    # Same discontinuity rule as vision.media. MP4 can report a recording pause
    # as one long sample. Never fill it by freezing the preceding frame.
    gap = max(0.375, 1.8 / source.fps) / float(source.time_base)
    spans: list[Span] = []
    begin = math.floor(offset)
    for i, (p, length, *_) in enumerate(packets):
        if i + 1 < len(pts):
            require(times[i + 1] > times[i], "invalid_video")
            if pts[i + 1] - p <= gap:
                continue
        step = length if 0 < length <= gap else source.frame_ticks
        tail = p - pts[0] + step
        # A camera that stores pictures out of order adds up their lengths in that order. A pause
        # just before the last one leaves nothing of the stated length for it, but it is there.
        if duration is not None and duration > p - pts[0]:
            tail = min(tail, duration)
        end = math.floor(offset + tail * tick)
        stated = math.floor(offset) + source.duration_ms * 1000
        if duration is None and stated > times[i]:
            end = min(end, stated)
        require(times[i] < end, "invalid_video")
        spans.append((begin, end))
        require(len(spans) <= MAX_PARTS, "output_limit")
        if i + 1 < len(pts):
            begin = math.floor(offset + (pts[i + 1] - pts[0]) * tick)
    clock = Clock(source, offset, pts, times, spans)
    # Reordered pictures cannot be cut between any two of them.
    if stored == packets and _copyable(source):
        clock.sizes = [p[2] for p in packets]
        clock.places = [p[3] for p in packets]
        with source.path.open("rb") as film:
            for i, (_, _, size, at, key) in enumerate(packets):
                if key:
                    anew = at >= 0 and _starts_anew(film, at, size)
                    (clock.joins if anew else clock.leans).append(i)
    return clock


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


def check_times(inputs: list[Record], job: Record) -> None:
    """Refuses a film whose picture times the plan would refuse, from its timing tables alone."""
    _clocks(inputs, job)


def _windows(job: Record, clips: list[Record], seconds: float) -> list[Span]:
    level, kind = job.get("level"), job.get("kind")
    stop = math.floor(Fraction(str(seconds)) * US)
    if whole_film(job):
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


def _split(clock: Clock, start: int, end: int, keys: bool = True) -> list[Part]:
    times = clock.times
    first = max(clock.lower_bound(start), bisect_left(times, start))
    stop = min(clock.lower_bound(end), bisect_left(times, end))
    parts = []
    joins = clock.joins if keys else []
    while first < stop and end - times[first] >= 1000:
        remaining = end - times[first]
        after = bisect_right(joins, first)
        # The first key picture that leaves no tiny part before it.
        soon = bisect_left(joins, bisect_left(times, times[first] + MIN_PART))
        # Between key pictures: encode up to a later one, and copy from there.
        if after and joins[after - 1] != first and soon < len(joins):
            key = joins[soon]
            if (
                key < stop
                and end - times[key] >= MIN_PART
                and times[key] - times[first] <= MAX_PART
            ):
                parts.append(Part(clock, first, key, times[key]))
                first = key
                continue
        if remaining <= MAX_PART:
            parts.append(Part(clock, first, stop, end))
            break
        # Balance the tail instead of leaving a tiny file after each 20s cut.
        count = math.ceil(remaining / MAX_PART)
        target = times[first] + math.ceil(remaining / count)
        latest = bisect_right(times, times[first] + MAX_PART, first, stop) - 1
        cut = min(latest, bisect_left(times, target, first, stop))
        last = min(latest, bisect_right(times, end - MIN_PART) - 1)
        near = joins[soon : bisect_right(joins, last)]
        if near:
            cut = near[min(bisect_left(near, cut), len(near) - 1)]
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
    ranges = _ranges(clocks, windows)
    parts = [part for c, lo, hi in ranges for part in _split(c, lo, hi)]
    if len(parts) > MAX_PARTS:  # cuts at sparse key pictures make shorter parts
        parts = [part for c, lo, hi in ranges for part in _split(c, lo, hi, keys=False)]
    require(len(parts) <= MAX_PARTS, "output_limit")
    return seconds, parts


def _ranges(clocks: list[Clock], windows: list[Span]) -> list[tuple[Clock, int, int]]:
    """Which camera shows each stretch of the windows. Earlier clocks come first."""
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
                if ranges and lo not in edges and ranges[-1][0] is clock and ranges[-1][2] == lo:
                    lo = ranges.pop()[1]
                ranges.append((clock, lo, hi))
                require(len(ranges) <= MAX_PARTS, "output_limit")
                break
    return ranges


def handed_clock(inputs: list[Record], job: Record, parts: list[Record]) -> Clock:
    """The last of `inputs`, whose `parts` are made: it shows what they show, no more."""
    (clock,) = _clocks([{}] * (len(inputs) - 1) + [inputs[-1]], job)
    spans: list[Span] = []
    for part in parts:
        start = round(part["start"] * US)
        end = start + round(part["seconds"] * US)
        if spans and start <= spans[-1][1]:
            start = spans.pop()[0]
        spans.append((start, end))
    clock.coverage = spans
    return clock


def next_parts(
    inputs: list[Record], job: Record, earlier: list[Clock], done: int
) -> tuple[Clock, list[Part]]:
    """The parts the last of `inputs` adds to the `done` parts of the half hours before.

    The half hours come in order and each is planned once: no later one changes a part.
    """
    windows = _windows(job, [], job["endsAt"] - job["startsAt"])
    last = len(inputs) - 1
    (clock,) = _clocks([{}] * last + [inputs[last]], job)
    ranges = [r for r in _ranges([*earlier, clock], windows) if r[0] is clock]
    parts = [part for c, lo, hi in ranges for part in _split(c, lo, hi)]
    if done + len(parts) > MAX_PARTS:
        parts = [part for c, lo, hi in ranges for part in _split(c, lo, hi, keys=False)]
    require(done + len(parts) <= MAX_PARTS, "output_limit")
    return clock, parts
