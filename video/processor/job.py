"""One attempt per container. Release raw inputs before any provider review."""

from __future__ import annotations

import re
import shutil
from contextlib import suppress
from pathlib import Path

import reviewer
import vision
from livebarn import LiveBarnError
from reviewer.contract import Record, Scope
from reviewer.frames import eligible

from . import cache
from .contract import REVIEW_FIELDS, VISION_FIELDS, JobError, require, validate
from .media import RecordingGate, Usage, acquire
from .report import coverage, publish, within


def _candidates(
    job: Record,
    scope: Scope,
    raw: Path,
    work: Path,
    usage: Usage,
    gate: RecordingGate | None,
) -> tuple[Record, list[Record]]:
    if job["upgrade"]:
        require(list(raw.iterdir()) == [raw / "cache"], "invalid_cache")
        return cache.unpack(raw / "cache", work, job, scope)
    inputs = acquire(job, raw, usage, gate)
    options = {k: job[k] for k in VISION_FIELDS if k in job}
    if scope.level == "medium":
        options["maxClips"] += cache.EXTRA
    if job.get("recording"):
        options["coverage"] = "full"
    proposal = vision.process(inputs, work, options)
    return coverage(proposal["coverage"], job), proposal["clips"]


def _run(root: Path, job: Record, usage: Usage, gate: RecordingGate | None) -> Record:
    scope = validate(job)
    raw, work, out = root / "raw", root / "work", root / "out"
    work.mkdir()
    out.mkdir()
    report, candidates = _candidates(job, scope, raw, work, usage, gate)
    shutil.rmtree(raw)
    seen = set()
    for clip in candidates:
        eligible(clip)  # validates id and clock, quality remains the reviewer's decision
        require(
            clip["id"] not in seen
            and within(clip, report)
            and (clip["angle"] == "rink" or (scope.level == "own" and scope.kind != "scrimmage")),
            "invalid_clip",
        )
        seen.add(clip["id"])

    limit = job["maxClips"]
    offered = candidates[:limit]
    options = {k: job[k] for k in REVIEW_FIELDS if k in job}
    # An unexpected adapter crash between dispatch and the final meter must
    # leave the reservation held, even if the process can still answer /status.
    usage.uncertain = True
    try:
        result = reviewer.review(offered, work, options)
    except reviewer.ReviewError as exc:
        usage.metered(job, exc.openaiMicros, exc.anthropicMicros, exc.uncertain)
        raise
    usage.metered(job, result["openaiMicros"], result["anthropicMicros"])
    clips = publish(result, offered, work, out, scope)
    pending = candidates[limit:] if scope.level == "medium" else []
    if job["upgrade"] and not result["reviewed"]:
        pending = candidates
    cached = bool(pending) and cache.pack(root / "packet", work, job, scope, report, pending)
    return {
        "state": "complete",
        "coverage": report,
        "clips": clips,
        "reviewed": result["reviewed"],
        "cache": cached,
        **usage.counters(),
    }


def execute(root: Path, job: Record, gate: RecordingGate | None = None) -> Record:
    usage = Usage()
    try:
        return _run(root, job, usage, gate)
    except (JobError, LiveBarnError, reviewer.ReviewError, vision.VisionError) as failure:
        code = failure.code
    except Exception:  # noqa: BLE001 - seal third-party errors at the HTTP boundary
        # Untrusted payloads, parser diagnostics or provider URLs must never
        # reach logs, tracebacks or the HTTP caller.
        code = "processing_failed"
    finally:
        job.clear()
        for folder in ("raw", "work"):
            shutil.rmtree(root / folder, ignore_errors=True)
    shutil.rmtree(root / "out", ignore_errors=True)
    with suppress(OSError):
        (root / "packet").unlink(missing_ok=True)
    return {
        "state": "failed",
        "error": code if re.fullmatch("[a-z_]{1,64}", code) else "processing_failed",
        "committed": usage.committed,
        "uncertain": usage.uncertain,
        **usage.counters(),
    }
