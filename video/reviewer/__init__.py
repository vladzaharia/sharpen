"""Private, independently metered hockey review. No automatic retries."""

from __future__ import annotations

import os
from pathlib import Path
from time import monotonic

from .contract import Record, ReviewError, settings, topics
from .evidence import batch_scope, consensus, repeated, tracks
from .frames import eligible, frames
from .highlights import highlight
from .packet import packet
from .providers import ANTHROPIC_LIMIT, OPENAI_LIMIT, Meters, Transport, post

__all__ = ["ReviewError", "review"]


def review(
    clips: list[Record],
    output_dir: str | os.PathLike[str],
    options: Record,
    *,
    transport: Transport = post,
) -> Record:
    """Review the funded prefix of vision.process output in its original order.

    reviewed counts paid pairs, including abstentions. A ReviewError with
    uncertain=True must retain the reservation, even if one meter is known.
    Transport receives (url, headers, JSON object) and returns a JSON object.
    """
    scope = settings(options)
    if not isinstance(clips, list) or not isinstance(output_dir, (str, os.PathLike)):
        raise ReviewError("invalid_clip")
    maximum = options["maxClips"]
    if (
        maximum * OPENAI_LIMIT > options["openaiMicros"]
        or maximum * ANTHROPIC_LIMIT > options["anthropicMicros"]
    ):
        raise ReviewError("insufficient_budget")
    registry = topics()
    meters = Meters()
    result: list[Record] = []
    highlights: list[Record] = []
    reviewed = 0
    seen: set[str] = set()
    try:
        scope = batch_scope(scope, clips[:maximum])
        root = Path(output_dir).resolve()
        for clip in clips[:maximum]:
            if not eligible(clip) or clip["id"] in seen:
                continue
            seen.add(clip["id"])
            if clip["angle"] == "goalie" and (
                scope.kind == "scrimmage" or scope.level != "own"
            ):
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
            question = packet(scope, clip, sequence, registry, actors)
            # One token preflight and two independently metered providers,
            # each with a 60-second transport timeout. Do not start a pair
            # that cannot fit, or retry an interrupted pair.
            if "reviewUntil" in options and monotonic() + 195 > options["reviewUntil"]:
                if reviewed:
                    break
                raise ReviewError("timeout")
            answers = meters.ask(question, options, transport)
            reviewed += 1
            event = highlight(scope, clip, question.frames, *answers)
            if event:
                highlights.append(event)
            agreed = consensus(scope, clip, registry, question.frames, actors, *answers)
            if agreed:
                result.append(agreed)
    except ReviewError as failure:
        failure.openaiMicros = meters.openai
        failure.anthropicMicros = meters.anthropic
        raise
    except (OSError, RuntimeError, ValueError, TypeError, OverflowError):
        error = ReviewError("invalid_clip")
        error.openaiMicros = meters.openai
        error.anthropicMicros = meters.anthropic
        raise error from None
    return {
        "clips": result,
        **({"highlights": highlights} if highlights else {}),
        "reviewed": reviewed,
        "openaiMicros": meters.openai,
        "anthropicMicros": meters.anthropic,
    }
