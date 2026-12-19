"""Bounded discovery windows, source deduplication and elapsed coverage."""

from __future__ import annotations

import hashlib
from contextlib import closing

from .detection import Detector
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
from .selection import similar
from .tracking import Observer, Sample, scan
from .windows import WINDOW_MS, Proposal, propose


def _index(
    src: Source,
    detector: Detector,
    colors: Palette | None,
    proposals: list[Proposal],
    spans: list[tuple[int, int]],
    observe: Observer | None,
) -> tuple[int, bytes]:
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

    with closing(scan(src, detector, colors, observe)) as samples:
        for sample in samples:
            if count == 0:
                first = sample.ms
                duration -= first - src.offset_ms
                if src.window:
                    begin = src.measured_us(src.window.pts[0])
                    duration = min(duration, src.window.end_us // 1000 - first)
            count += 1
            # Compare a few evenly spaced, colour-aware images across the feed.
            # This catches shifted re-encodes even when metadata and digests differ.
            if len(marks) < 7 and sample.ms - first >= (len(marks) + 0.5) * duration / 7:
                marks.append(sample.signature)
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
        end = src.end_pts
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
    # Never bridge a gap to fit it, or spend review fees on an unusable report.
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


def collect(
    sources: list[Source],
    colors: Palette | None,
    full: bool,
    limits: list[str],
    observe: Observer | None = None,
) -> tuple[Record, list[Proposal]]:
    if sum(s.duration_ms for s in sources) > MAX_FEED_MS:
        raise VisionError("input_limit")
    detector = Detector()
    if detector.net is None:
        limits.append("Silhouette tracking can miss players or include rink markings.")
    spans: list[tuple[int, int]] = []
    proposals: list[Proposal] = []
    count = 0
    seen = set()
    sequences: list[tuple[int, bytes]] = []
    for src in sources:
        if src.window and src.window.first >= src.window.stop:
            continue
        if len(sources) > 1:
            with src.path.open("rb") as file:
                digest = hashlib.file_digest(file, "sha256").digest()
            if digest in seen:
                limits.append("A duplicate source was excluded.")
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
        scanned, marks = _index(src, detector, colors, candidates, ranges, observe)
        if not scanned:
            continue
        if len(sources) > 1:
            seen.add(digest)
        count += scanned
        if any(
            abs(src.duration_ms - duration) <= 200 and similar(marks, prior)
            for duration, prior in sequences
        ):
            limits.append("A duplicate source was excluded.")
            continue
        sequences.append((src.duration_ms, marks))
        proposals.extend(candidates)
        spans.extend(ranges)
    return _coverage_us(spans, full, count), proposals
