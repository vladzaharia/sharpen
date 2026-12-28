"""Bounded discovery windows, source deduplication and elapsed coverage."""

from __future__ import annotations

import hashlib
import math
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import closing
from fractions import Fraction
from typing import NamedTuple

from . import numbers, times
from .continuity import Context
from .detection import FINDERS, Detector
from .jersey import Palette
from .media import (
    MAX_FEED_MS,
    SCAN_HZ,
    US,
    Record,
    Source,
    VisionError,
    repeated_opening,
)
from .numbers import Numbers
from .pace import Pace
from .screen import Capture, Frames
from .selection import differs, similar
from .tracking import Ended, Observer, Sample, scan
from .windows import WINDOW_MS, Proposal, propose

# Starts the recording beside the search, and calls what it is given once it is made.
Recording = Callable[[Callable[[], None]], object]
# A half hour that comes later begins at most so many seconds before its planned start.
_EARLY = 2


def _index(
    src: Source,
    detector: Detector,
    colors: Palette | None,
    proposals: list[Proposal],
    spans: list[tuple[int, int]],
    observe: Observer | None,
    *,
    ended: Ended | None = None,
    screen: Capture | None = None,
    alike: Sequence[bytes] = (),
    searched: Callable[[float], None] | None = None,
) -> tuple[int, bytes]:
    """`alike`: the marks of the earlier sources that this one can be a copy of."""
    window: list[Sample] = []
    begin = src.offset_ms * 1000
    first = src.offset_ms
    duration = src.duration_ms
    count = 0
    marks: list[bytes] = []

    def consider(end: int) -> None:
        candidate = propose(src, window, end)
        if candidate:
            proposals.append(candidate)

    hook = {"screen": screen} if screen is not None else {}
    if ended is not None:
        hook["ended"] = ended
    with closing(scan(src, detector, colors, observe, **hook)) as samples:
        for sample in samples:
            if count == 0:
                first = sample.ms
                duration -= first - src.offset_ms
                if src.window:
                    begin = src.measured_us(src.window.pts[0])
                    duration = min(duration, src.window.end_us // 1000 - first)
            count += 1
            if searched is not None:
                searched((sample.ms - src.offset_ms) / 1000)
            # Compare a few evenly spaced, colour-aware images across the feed.
            # This catches shifted re-encodes even when metadata and digests differ.
            if len(marks) < 7 and sample.ms - first >= (len(marks) + 0.5) * duration / 7:
                marks.append(sample.signature)
                if screen is not None and not screen.alone:
                    screen.alone = all(differs(b"".join(marks), prior) for prior in alike)
            if window:
                last = window[-1]
                gap = src.gaps.get(sample.pts)
                if gap is not None:
                    spans.append((begin, src.end_us(gap)))
                    begin = src.measured_us(sample.pts) if src.window else sample.ms * 1000
                if sample.cut:
                    consider(
                        gap if gap is not None else min(sample.pts, last.pts + src.frame_ticks)
                    )
                    window = []
                elif sample.ms - window[0].ms >= WINDOW_MS:
                    consider(sample.pts)
                    window = [s for s in window if s.ms >= sample.ms - WINDOW_MS // 2]
            window.append(sample)
    if window and src.end_pts is not None:
        # A search that ran out of time saw the film as far as its last look.
        cut = src.pace is not None and src.pace.cut
        end = window[-1].pts + src.frame_ticks if cut else src.end_pts
        consider(end)
        spans.append((begin, src.end_us(end)))
    return count, b"".join(marks) if len(set(marks)) >= 3 else b""


def coverage(spans: list[tuple[int, int]], full: bool, count: int) -> Record:
    return _coverage_us([(a * 1000, b * 1000) for a, b in spans], full, count)


def _coverage_us(spans: list[tuple[int, int]], full: bool, count: int) -> Record:
    intervals: list[tuple[int, int]] = []
    for start, end in sorted(spans):
        if intervals and start <= intervals[-1][1]:
            intervals[-1] = intervals[-1][0], max(end, intervals[-1][1])
        elif end > start:
            intervals.append((start, end))
    # The receiving evidence ledger accepts at most 32 disjoint intervals.
    # Never bridge a gap to fit it. What was ranked beside the search is paid by then, and counted.
    elapsed = sum(end - start for start, end in intervals)
    if len(intervals) > 32 or elapsed > MAX_FEED_MS * 1000:
        raise VisionError("coverage_limit")
    return {
        "mode": "full" if full and len(intervals) == 1 else "clips",
        "complete": False,
        "seconds": elapsed / US,
        "sampledFrames": count,
        "sampleHz": SCAN_HZ,
        "intervals": [{"start": a / US, "end": b / US} for a, b in intervals],
    }


def master_priority(source: Source, provider_start: int | None) -> tuple[int, bool]:
    """Verified Pano before flat, then provider before upload. Ties keep input order."""
    # Only a panorama of a measured span has a movable replay. Any other whole rink still
    # shows more than one camera.
    rank = 2 if source.panorama is None else int(source.panorama.span is None)
    return rank, provider_start is None or source.index < provider_start


def _scan_order(
    sources: list[Source], provider_start: int | None
) -> Iterator[tuple[bytes, Source]]:
    # Only interchangeable copies may trade places. Keep each group's position
    # in the review order and its exact scheduled offset, even below 1 µs.
    groups: dict[tuple[bytes, Fraction], list[Source]] = {}
    for src in sources:
        if src.window and src.window.first >= src.window.stop:
            continue
        if len(sources) == 1:
            yield b"", src
            return
        with src.path.open("rb") as file:
            digest = hashlib.file_digest(file, "sha256").digest()
        offset = src.window.offset if src.window else Fraction(src.measured_us(src.origin), US)
        groups.setdefault((digest, offset), []).append(src)
    for (digest, _), copies in groups.items():
        copies.sort(key=lambda src: master_priority(src, provider_start))
        for src in copies:
            yield digest, src


class Coming(NamedTuple):
    """Cameras not here yet: the film each should hold, its source once it is here, and
    the second of the game each should begin at."""

    seconds: list[float]
    sources: Iterator[Source]
    starts: Sequence[float] = ()


def collect(
    sources: list[Source],
    colors: Palette | None,
    full: bool,
    observe: Observer | None = None,
    *,
    ended: Ended | None = None,
    provider_start: int | None = None,
    screen: Frames | None = None,
    pace: Pace | None = None,
    recording: Recording | None = None,
    coming: Coming | None = None,
) -> tuple[Record, list[Proposal]]:
    """Search every camera in turn. What `coming` brings is added to `sources`."""
    present = list(sources)
    expected = list(coming.seconds) if coming else []
    many = len(present) + len(expected) > 1
    film = sum(s.duration_ms for s in present) / 1000 + sum(expected)
    if film * 1000 > MAX_FEED_MS:
        raise VisionError("input_limit")

    def arrive() -> bool:
        nonlocal film
        if coming is None:
            return False
        clock = pace.clock if pace else time.monotonic
        began = clock()
        src = next(coming.sources, None)
        waited = clock() - began
        for one in (pace, reading, times):
            if one is not None:
                one.waited(waited)
        if src is None:
            return False
        sources.append(src)
        film += src.duration_ms / 1000 - expected.pop(0)
        if sum(s.duration_ms for s in sources) > MAX_FEED_MS:
            raise VisionError("input_limit")
        if pace is not None:
            pace.film = film
        return True

    def in_turn() -> Iterator[tuple[bytes, Source]]:
        yield from _scan_order(present, provider_start)
        i = len(present)
        # What comes later is one camera's next half hour. It is no copy of an earlier one,
        # which is all that their order and the opening's check below are for.
        while i < len(sources) or (
            not (pace is not None and (pace.cut or pace.up())) and arrive()
        ):
            src, i = sources[i], i + 1
            if src.window and src.window.first >= src.window.stop:
                continue
            with src.path.open("rb") as file:
                yield hashlib.file_digest(file, "sha256").digest(), src
        if expected and pace is not None and not pace.cut:
            # The time ran out between two half hours.
            pace.cut = True
            unseen.append((False, max((end for _, end in spans), default=0)))

    def untouched_us(screen: Frames) -> int:
        """Until when in the game no camera still to be searched changes a ranked picture."""
        starts = [
            src.measured_us(src.origin + src.window.first)
            for src in sources
            if src.index not in begun and src.window and src.window.first < src.window.stop
        ]
        if coming is not None and expected:
            first = min(coming.starts[-len(expected) :], default=0)
            starts.append(math.floor((first - _EARLY) * US))
        return min(starts, default=screen.seconds * US)

    context = Context()

    def record(index: int, at: float, rows: list[list[int]], cut: bool) -> None:
        context.add(index, at, rows, cut)
        if observe is not None:
            observe(index, at, rows, cut)

    included: list[Source] = []
    detector = Detector()
    spans: list[tuple[int, int]] = []
    proposals: list[Proposal] = []
    count = 0
    seen = set()
    begun: set[int] = set()
    sequences: list[tuple[int, bytes]] = []
    reading = numbers.reader()
    looked = 0.0
    times.put("film", film / 60)
    # The cameras the time ran out on: the rink's before others, seen up to when.
    unseen: list[tuple[bool, int]] = []
    if pace is not None:
        if not any(s.angle == "rink" for s in sources):
            # The looks are timed on the rink camera's picture: the first one there.
            arrive()
        rink = next((s for s in sources if s.angle == "rink" and s.panorama), None)
        # Timed first: the recording then takes a share of the processors.
        with times.span("blank"):
            look = detector.look_seconds(rink.width, rink.height, pace.clock) if rink else None
        pace.start(look, beside=FINDERS if recording else 0)
        if recording is not None:
            recording(pace.recorded)
    times.looked(0, pace is not None and pace.beside, pace and pace.rate)
    for digest, src in in_turn():
        src.pace = pace
        begun.add(src.index)
        if many:
            # Conflicting clocks are not additional footage. Keep the first
            # clock with actual samples and never transplant observations.
            if digest in seen:
                continue
            # A constant-rate transcode can pad the opening to cover an earlier
            # audio start. Align only a verified one-frame repeat. The marks
            # across the feed must still match to exclude a source.
            src.skip_opening_frame = (
                src.fps >= SCAN_HZ
                and any(
                    other.fps == src.fps
                    and abs(src.duration_ms - other.duration_ms - 1000 / src.fps) <= 1
                    for other in sources
                )
                and repeated_opening(src)
            )
        candidates: list[Proposal] = []
        ranges: list[tuple[int, int]] = []
        observer = record if observe and src.check_prints and src.replay_tracking else observe
        hook = {}
        if ended is not None:
            hook["ended"] = ended
        if screen is not None and src.window is not None and src.angle in ("rink", "goalie"):
            provider = screen.provider_start if provider_start is None else provider_start
            alike = [m for ms, m in sequences if abs(src.duration_ms - ms) <= 200]
            capture = Capture(
                screen, src, master_priority(src, provider), untouched_us(screen)
            )
            capture.alone = not alike
            hook |= {"screen": capture, "alike": alike}
        if reading is not None or pace is not None or screen is not None:

            def searched(
                seconds: float, before: float = looked, one: Numbers | None = reading
            ) -> None:
                if screen is not None:
                    screen.looked()
                    if pace is not None:
                        pace.asked = screen.asked
                if one is not None:
                    # The pace goes down before numbers are given up, and film searched
                    # beside the recording says nothing of the rest.
                    steady = pace is None or (pace.floor and not pace.beside)
                    one.searched(before + seconds, film, steady=steady)
                if pace is not None:
                    pace.searched(before + seconds)
                times.looked(before + seconds, bool(pace and pace.beside), pace and pace.rate)

            hook["searched"] = searched
        scanned, marks = _index(src, detector, colors, candidates, ranges, observer, **hook)
        looked += src.duration_ms / 1000
        if pace is not None and pace.cut:
            seen_to = ranges[-1][1] if ranges else src.offset_ms * 1000
            unseen.append((src.angle != "rink", seen_to))
        if not scanned:
            continue
        if many:
            seen.add(digest)
        count += scanned
        if any(
            abs(src.duration_ms - duration) <= 200 and similar(marks, prior)
            for duration, prior in sequences
        ):
            if "screen" in hook:
                hook["screen"].discard()
            continue
        if "screen" in hook:
            hook["screen"].accept()
        sequences.append((src.duration_ms, marks))
        included.append(src)
        proposals.extend(candidates)
        spans.extend(ranges)
    context.apply(included, proposals)
    report = _coverage_us(spans, full, count)
    if pace is not None:
        # Where the search ended up.
        report["sampleHz"] = min((pace.rate_of(s.fps) for s in included), default=pace.rate)
        if unseen:
            report["cut"] = min(unseen)[1] / US
            times.put("cut_at", report["cut"])
    return report, proposals
