"""Private, independently metered hockey review. A failed question is asked once more at most."""

from __future__ import annotations

import os
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from threading import Event
from time import monotonic

from vision import times

from .contract import PassedOver, Record, ReviewError, Scope, settings, topics
from .evidence import Track, batch_scope, candidates, consensus, repeated, tracks
from .frames import eligible, frames, strip
from .highlights import candidate_event, highlight
from .packet import Packet, encode, packet
from .passes import PAUSE, Passes
from .providers import (
    HAND_BYTES,
    OPENAI_LIMIT,
    TOGETHER,
    VERIFICATION_LIMIT,
    Ask,
    Meters,
)

__all__ = ["ReviewError", "review"]


@dataclass(eq=False, slots=True)
class _Play:
    # While it is read, the clip itself: it may be kept and take time to deliver.
    kept: Record | None
    # When it has to have ended, and the bytes of its question.
    until: float | None
    size: int
    event: Record | None = None
    # It got no answer. The others go on without it.
    passed: bool = False
    answer: Record = field(default_factory=dict)


def _size(question: Packet) -> int:
    pictures = [*question.frames, *([question.strip] if question.strip else [])]
    words = len((question.prompt + question.checks).encode()) + len(encode(question.form))
    # With room for the names and sizes that go before them.
    return 1024 + words + sum(len(frame.jpeg) for frame in pictures)


def _remaining(play: _Play, stopped: Event, needed: int) -> None:
    if stopped.is_set():
        raise ReviewError("cancelled")
    if play.until is not None and monotonic() + needed > play.until:
        raise ReviewError("timeout")


def _pause(play: _Play, stopped: Event, needed: int) -> None:
    _remaining(play, stopped, PAUSE + needed)
    stopped.wait(PAUSE)
    _remaining(play, stopped, needed)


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
    ask: Ask,
) -> Record:
    """Review the funded prefix of vision.process output, several plays at once.

    Plays begin and are returned in their original order. The first failure lets
    no play ask anything new, and every answer under way is waited for. With
    passes, a play whose question fails twice is passed over and counted there, and a review
    that read less than half of the plays it began has failed.

    reviewed counts primary reviews including abstentions. crossChecks, if
    different, counts paid independent reviews. With keepAnswers, answers holds
    what both readers said about every reviewed clip, rejected or not. kept(clip) is told
    of each kept clip with its answer, from the thread that read it. cut(clip) waits until
    the clip's files are there, or says that it is left out. A ReviewError with
    uncertain=True must retain the reservation, even if one meter is known.
    """
    scope = settings(options)
    if not isinstance(clips, list) or not isinstance(output_dir, (str, os.PathLike)):
        raise ReviewError("invalid_clip")
    maximum = options["maxClips"]
    if maximum * (OPENAI_LIMIT + VERIFICATION_LIMIT) > options["openaiMicros"]:
        raise ReviewError("insufficient_budget")
    registry = topics()
    meters = Meters()
    passes: Passes = options.get("passes") or Passes()
    held = passes.held
    # What no play of this review can need.
    passes.spare = options["openaiMicros"] - len(clips[:maximum]) * (
        OPENAI_LIMIT + VERIFICATION_LIMIT
    )
    plays: list[_Play] = []
    failures: list[Exception] = []
    stopped = Event()
    passed: list[ReviewError] = []
    offered = 0
    seen: set[str] = set()

    def failed(failure: Exception) -> None:
        failures.append(failure)
        stopped.set()

    def read(play: _Play, clip: Record, question: Packet, actors: list[Track]) -> None:
        try:
            with times.span("play"):
                answers = meters.ask(
                    question,
                    options,
                    lambda asked, step: ask(asked, step, play.until),
                    partial(_remaining, play, stopped),
                    partial(_candidate, scope, registry, clip["angle"], len(question.frames)),
                    passes,
                    partial(_pause, play, stopped),
                )
            # What is published lists the checker's reads first, in its order.
            said = answers[::-1]
            play.event = highlight(scope, clip, question.frames, *said)
            agreed = consensus(scope, clip, registry, question.frames, actors, *said)
            play.answer = {
                "clip": clip["id"],
                "times": [frame.at for frame in question.frames],
                "first": answers[0],
                "second": answers[1],
                "outcome": _outcome(answers, bool(agreed), bool(play.event)),
            }
            play.kept = agreed or None
            if agreed and "kept" in options and not stopped.is_set():
                options["kept"](agreed)
        except PassedOver as over:
            passes.skip("plays")
            play.kept, play.passed = None, True
            passed.append(over.failure)
        except Exception as failure:  # noqa: BLE001 - raised below, when none is under way
            failed(failure)

    def begin(pool: ThreadPoolExecutor, root: Path) -> int:
        """Begin every play that can end in time. How many were offered, if not all."""
        under_way: dict[Future[None], _Play] = {}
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
            if "cut" in options and not options["cut"](clip):
                continue
            if stopped.is_set():
                break
            sequence = frames(clip, root)
            if not scope.session and not any(
                repeated(actor.kit & {frame.at for frame in sequence}) for actor in actors
            ):
                continue
            question = packet(scope, clip, sequence, registry, actors, strip(clip, root))
            size = _size(question)
            while True:
                under_way = {f: p for f, p in under_way.items() if not f.done()}
                until = (
                    options["scoutUntil"]([kept for p in plays if (kept := p.kept)], clip)
                    if "scoutUntil" in options
                    else options.get("reviewUntil")
                )
                # Reserve for two independent 30s counts and 60s generations,
                # with 15 seconds in reserve. Do not start a pair
                # that cannot fit, or retry an interrupted pair.
                late = until is not None and monotonic() + 195 > until
                hand = size + sum(p.size for p in under_way.values())
                room = len(under_way) < TOGETHER and hand <= HAND_BYTES
                if stopped.is_set() or not under_way or (room and not late):
                    break
                wait(under_way, return_when=FIRST_COMPLETED)
            if stopped.is_set():
                break
            if late:
                if plays:
                    rest = {c["id"]: c for c in clips[place + 1 : maximum] if eligible(c)}
                    there = options.get("cut", lambda _: True)  # Not left out by its size.
                    return len(plays) + 1 + sum(there(rest[key]) for key in rest.keys() - seen)
                raise ReviewError("timeout")
            if until is not None:
                # What this play may need for its delivery, those under way must leave too.
                for other in under_way.values():
                    other.until = min(until, other.until or until)
            play = _Play(clip, until, size)
            under_way[pool.submit(read, play, clip, question, actors)] = play
            plays.append(play)
        return 0

    try:
        scope = batch_scope(scope, clips[:maximum])
        with ThreadPoolExecutor(TOGETHER) as pool:
            try:
                offered = begin(pool, Path(output_dir).resolve())
            except Exception as failure:  # noqa: BLE001 - raised below, when none is under way
                failed(failure)
        if failures:
            # A certain failure never hides an unknown debit.
            raise next((f for f in failures if getattr(f, "uncertain", False)), failures[0])
        if passed:
            offered = offered or len(plays)
            begun = len(plays)
            plays = [play for play in plays if not play.passed]
            # Less than half of what was begun is no review of the game.
            if len(plays) * 2 < begun:
                raise passed[-1]
    except ReviewError as failure:
        failure.openaiMicros = meters.openai
        failure.verificationMicros = meters.verification
        raise
    except (OSError, RuntimeError, ValueError, TypeError, OverflowError):
        error = ReviewError("invalid_clip")
        error.openaiMicros = meters.openai
        error.verificationMicros = meters.verification
        raise error from None
    highlights = [play.event for play in plays if play.event]
    return {
        "clips": [play.kept for play in plays if play.kept],
        **({"highlights": highlights} if highlights else {}),
        "reviewed": len(plays),
        # Only when time ended before every offered play was reviewed, or some were passed over.
        **({"offered": offered} if offered else {}),
        **(
            {"answers": [play.answer for play in plays]}
            if options.get("keepAnswers") is True
            else {}
        ),
        **({"crossChecks": meters.checks} if meters.checks != len(plays) else {}),
        **(
            {"measurements": [(play.answer["clip"], len(play.answer["times"])) for play in plays]}
            if options.get("measureReview") is True
            else {}
        ),
        "openaiMicros": meters.openai + passes.held - held,
        "verificationMicros": meters.verification,
    }
