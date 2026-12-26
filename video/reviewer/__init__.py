"""Private, independently metered hockey review. No automatic retries."""

from __future__ import annotations

import os
from functools import partial
from pathlib import Path
from time import monotonic

from vision import times

from .contract import Record, ReviewError, Scope, settings, topics
from .evidence import batch_scope, candidates, consensus, repeated, tracks
from .frames import eligible, frames, strip
from .highlights import candidate_event, highlight
from .packet import packet
from .providers import OPENAI_LIMIT, VERIFICATION_LIMIT, Meters, Transport, post

__all__ = ["ReviewError", "review"]


def _remaining(until: float | None, needed: int) -> None:
    if until is not None and monotonic() + needed > until:
        raise ReviewError("timeout")


def _candidate(
    scope: Scope, registry: dict[str, Record], angle: str, count: int, answer: Record
) -> bool:
    return bool(candidates(answer, scope, registry, angle, count)) or candidate_event(
        scope, angle, count, answer
    )


def _outcome(answers: tuple[Record | None, Record | None], agreed: bool, event: bool) -> str:
    if agreed:
        return "agreed"
    if event:
        return "event-only"
    if answers[0] is None:
        return "no-answer"
    return "nothing-found" if answers[1] is None else "disagreed"


def review(
    clips: list[Record],
    output_dir: str | os.PathLike[str],
    options: Record,
    *,
    transport: Transport = post,
) -> Record:
    """Review the funded prefix of vision.process output in its original order.

    reviewed counts primary reviews including abstentions. crossChecks, if
    different, counts paid independent reviews. With keepAnswers, answers holds
    what both readers said about every reviewed clip, rejected or not. A ReviewError with
    uncertain=True must retain the reservation, even if one meter is known.
    Transport receives (url, headers, JSON object) and returns a JSON object.
    """
    scope = settings(options)
    if not isinstance(clips, list) or not isinstance(output_dir, (str, os.PathLike)):
        raise ReviewError("invalid_clip")
    maximum = options["maxClips"]
    if maximum * (OPENAI_LIMIT + VERIFICATION_LIMIT) > options["openaiMicros"]:
        raise ReviewError("insufficient_budget")
    registry = topics()
    meters = Meters()
    result: list[Record] = []
    highlights: list[Record] = []
    kept: list[Record] = []
    reviewed = 0
    offered = 0
    measurements: list[tuple[str, int]] = []
    seen: set[str] = set()
    try:
        scope = batch_scope(scope, clips[:maximum])
        root = Path(output_dir).resolve()
        for place, clip in enumerate(clips[:maximum]):
            if not eligible(clip) or clip["id"] in seen:
                continue
            seen.add(clip["id"])
            if clip["angle"] == "goalie" and not scope.goalies:
                continue
            actors = tracks(clip, scope)
            if not scope.session and (
                not scope.colors
                or set(scope.colors["home"]) == set(scope.colors["away"])
                or not any(repeated(actor.kit) for actor in actors)
            ):
                continue
            sequence = frames(clip, root)
            if not scope.session and not any(
                repeated(actor.kit & {frame.at for frame in sequence}) for actor in actors
            ):
                continue
            question = packet(scope, clip, sequence, registry, actors, strip(clip, root))
            # Reserve for two independent 30s counts and 60s generations,
            # with 15 seconds in reserve. Do not start a pair
            # that cannot fit, or retry an interrupted pair.
            until = (
                options["scoutUntil"](result, clip)
                if "scoutUntil" in options
                else options.get("reviewUntil")
            )
            if until is not None and monotonic() + 195 > until:
                if reviewed:
                    rest = {c["id"] for c in clips[place + 1 : maximum] if eligible(c)}
                    offered = reviewed + 1 + len(rest - seen)
                    break
                raise ReviewError("timeout")
            with times.span("play"):
                answers = meters.ask(
                    question,
                    options,
                    transport,
                    partial(_remaining, until),
                    partial(_candidate, scope, registry, clip["angle"], len(question.frames)),
                )
            reviewed += 1
            if options.get("measureReview") is True:
                measurements.append((clip["id"], len(question.frames)))
            event = highlight(scope, clip, question.frames, *answers)
            if event:
                highlights.append(event)
            agreed = consensus(scope, clip, registry, question.frames, actors, *answers)
            if agreed:
                result.append(agreed)
            kept.append(
                {
                    "clip": clip["id"],
                    "times": [frame.at for frame in question.frames],
                    "first": answers[0],
                    "second": answers[1],
                    "outcome": _outcome(answers, bool(agreed), bool(event)),
                }
            )
    except ReviewError as failure:
        failure.openaiMicros = meters.openai
        failure.verificationMicros = meters.verification
        raise
    except (OSError, RuntimeError, ValueError, TypeError, OverflowError):
        error = ReviewError("invalid_clip")
        error.openaiMicros = meters.openai
        error.verificationMicros = meters.verification
        raise error from None
    return {
        "clips": result,
        **({"highlights": highlights} if highlights else {}),
        "reviewed": reviewed,
        # Only when time ended before every offered play was reviewed.
        **({"offered": offered} if offered else {}),
        **({"answers": kept} if options.get("keepAnswers") is True else {}),
        **({"crossChecks": meters.checks} if meters.checks != reviewed else {}),
        **({"measurements": measurements} if options.get("measureReview") is True else {}),
        "openaiMicros": meters.openai,
        "verificationMicros": meters.verification,
    }
