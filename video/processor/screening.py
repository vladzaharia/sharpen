"""Validate the common video clock and account for both independent routing passes."""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from itertools import batched
from pathlib import Path
from time import monotonic

from reviewer.contract import Record, ReviewError, integer
from reviewer.providers import Ask
from reviewer.routing import route
from reviewer.screen_providers import PAIR_SECONDS, ScreenGate, limits
from vision import times
from vision.media import US
from vision.screen import Frames, Window
from vision.selection import ScreenHint

from .contract import require
from .media import Usage
from .report import coverage

# Preflight both views together, then generate together. Keep enough time
# for a strong review after screening, even at the end of a long recording.
STRONG_SECONDS = 195
MINIMUM_SECONDS = PAIR_SECONDS + STRONG_SECONDS
_PARALLEL = 3


def review_order(offered: list[Record]) -> list[Record]:
    """Start with a ranked play and spread the audit through any time-limited prefix."""
    audits = [c for c in offered if c.get("route") == "audit"]
    n = len(offered)
    if not audits or len(audits) == n:
        return offered
    ranked = iter(c for c in offered if c.get("route") != "audit")
    result = [next(ranked)]
    done = 0
    for size in range(2, n + 1):
        target = (size * len(audits) + n // 2) // n
        if done < target:
            result.append(audits[done])
            done += 1
        else:
            result.append(next(ranked))
    return result


def measured(result: Record, offered: list[Record]) -> Record:
    """Count billed primary reviews, including abstentions. Count overlapping time once."""
    measurements = result["measurements"]
    require(len(measurements) == result["reviewed"], "invalid_coverage")
    pending = {c["id"]: c for c in offered}
    spans = []
    audited = frames = 0
    for key, count in measurements:
        require(key in pending, "invalid_coverage")
        clip = pending.pop(key)
        require(integer(count, len(clip["frames"])) and count >= 3, "invalid_coverage")
        frames += count
        audited += int(clip.get("route") == "audit")
        spans.append((round(clip["start"] * US), round(clip["end"] * US)))
    stop = elapsed = 0
    for start, end in sorted(spans):
        elapsed += max(0, end - max(start, stop))
        stop = max(stop, end)
    return {"reviewedFrames": frames, "reviewedSeconds": elapsed / US, "audited": audited}


def _schedule(times: tuple[int, ...], report: Record) -> dict[int, tuple[int, ...]]:
    """Require every whole recorded second, allowing a partial edge with no exposure."""
    bins: dict[int, list[int]] = {}
    intervals = report["intervals"]
    cursor = 0
    prior = -1
    for at in times:
        second = at // US
        while cursor < len(intervals) and round(intervals[cursor]["end"] * US) <= at:
            cursor += 1
        require(
            second > prior
            and cursor < len(intervals)
            and at >= round(intervals[cursor]["start"] * US),
            "invalid_coverage",
        )
        bins.setdefault(second // 8, []).append(at)
        prior = second
    present = {at // US for at in times}
    for interval in intervals:
        start = (round(interval["start"] * US) + US - 1) // US
        end = round(interval["end"] * US) // US
        require(all(second in present for second in range(start, end)), "invalid_coverage")
    require(0 < len(times) <= report["sampledFrames"], "invalid_coverage")
    return {i: tuple(ts) for i, ts in bins.items()}


class Screening:
    def __init__(
        self,
        root: Path,
        job: Record,
        usage: Usage,
        provider: int | None,
        ready: Callable[[], float | None],
        ask: Ask,
    ):
        self.ask = ask
        self.job = job
        self.usage = usage
        self.ready = ready
        self.until: float | None = None
        self.frames = Frames(root, job["endsAt"] - job["startsAt"], provider)
        self.receipt: Record | None = None
        self.started = False
        self.wide = 0

    def rank(self, report: Record) -> dict[int, ScreenHint]:
        require(not self.started)
        self.started = True
        self.until = self.ready()
        stamps = self.frames.times()
        schedule = _schedule(stamps, coverage(report, self.job))
        require(len(schedule) <= self.job["screenWindows"], "invalid_coverage")
        hints: dict[int, ScreenHint] = {}
        batches = batched(self.frames.windows(), 4)
        with ThreadPoolExecutor(max_workers=_PARALLEL) as pool:
            for group in batched(batches, _PARALLEL):
                for batch in group:
                    for w in batch:
                        require(
                            schedule.pop(w.index, None) == tuple(s.at_us for s in w.stills),
                            "invalid_coverage",
                        )
                if self.until is not None and monotonic() + MINIMUM_SECONDS > self.until:
                    raise ReviewError("search_timeout")
                with times.span("wave"):
                    for chunk in self._run(pool, group):
                        hints.update(chunk)
        require(not schedule, "invalid_coverage")
        self.receipt = {
            "windows": len(hints),
            "frames": len(stamps),
            "openaiMicros": self.usage.openai - self.usage.passes.micros,
            "wideMicros": self.wide,
        }
        return hints

    def _run(
        self, pool: ThreadPoolExecutor, group: tuple[tuple[Window, ...], ...]
    ) -> list[dict[int, ScreenHint]]:
        # Every future has a disjoint budget. Drain a partial wave on failure.
        # Never skip a failed interval or keep a partial ranking. With passes, a
        # view that fails is asked once more, and then the other one decides.
        passes = self.usage.passes
        lost = passes.micros
        self.usage.uncertain = True
        profile = self.job.get("profile", "focused")
        action_limit, wide_limit = limits(profile)
        options = {
            "profile": profile,
            "openaiMicros": action_limit + wide_limit,
        }
        gate = ScreenGate(None if self.until is None else self.until - STRONG_SECONDS, passes)

        def send(batch: tuple[Window, ...]) -> tuple[dict[int, ScreenHint], int, int]:
            try:
                return route(batch, options, ask=self.ask, gate=gate)
            except Exception:
                gate.stopped.set()
                raise

        futures = []
        failure: ReviewError | None = None
        try:
            for batch in group:
                futures.append(pool.submit(send, batch))
        except RuntimeError:
            # The item can already be enqueued even if submit raises.
            gate.stopped.set()
            failure = ReviewError("unknown_debit", uncertain=True)
        first = second = 0
        chunks = []
        for batch, future in zip(group[: len(futures)], futures, strict=True):
            try:
                answers, a, b = future.result()
                if (
                    not integer(a, action_limit)
                    or not integer(b, wide_limit)
                    or not ((a and b) or passes.on)
                ):
                    raise ReviewError("usage_exceeded", uncertain=True)
                first += a
                second += b
                if set(answers) != {w.index for w in batch}:
                    raise ReviewError("invalid_coverage")
                chunks.append(answers)
            except ReviewError as exc:
                if failure is None or failure.code == "cancelled" or exc.uncertain:
                    failure = exc
                first += exc.openaiMicros - exc.wideMicros
                second += exc.wideMicros
            except Exception:  # noqa: BLE001 - never expose private provider diagnostics
                failure = ReviewError("processing_failed", uncertain=True)
        spent = first + second + passes.micros - lost
        self.usage.add_models(self.job, spent, bool(failure and failure.uncertain))
        self.wide += second
        if failure:
            raise failure
        return chunks
