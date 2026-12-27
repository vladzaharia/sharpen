"""One blind, independently metered pair for routing a batch of film stills."""

from __future__ import annotations

from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import replace
from threading import Event
from time import monotonic

from vision.screen import MAX_SIZE

from .contract import PassedOver, Record, ReviewError, integer
from .frames import _jpeg
from .passes import PAUSE, Passes
from .providers import Ask, Paid, Question, Step, said

MAX_IMAGES = 32
PAIR_SECONDS = 135

# The most the closer look and the wide look can cost in the app, by profile.
_LIMITS = {
    "focused": (1_500, 1_500),
    "balanced": (15_000, 1_500),
    "detailed": (15_000, 15_000),
}


def limits(profile: object) -> tuple[int, int]:
    if not isinstance(profile, str) or profile not in _LIMITS:
        raise ReviewError("invalid_options")
    return _LIMITS[profile]


class ScreenGate:
    """Shared by sibling pairs. An in-flight generation still needs a receipt."""

    def __init__(self, until: float | None, passes: Passes | None = None):
        self.until = until
        self.passes = passes or Passes()
        self.stopped = Event()

    def check(self, needed: int) -> None:
        if self.stopped.is_set():
            raise ReviewError("cancelled")
        if self.until is not None and monotonic() + needed > self.until:
            raise ReviewError("timeout")

    def pause(self) -> None:
        self.check(PAUSE + PAIR_SECONDS)
        self.stopped.wait(PAUSE)
        self.check(PAIR_SECONDS)


def _view(question: Question, most: int, ask: Ask, gate: ScreenGate) -> Paid:
    """One view by itself. One that fails twice has no vote, and the other view decides."""

    def attempt() -> Paid:
        asked = replace(question, number=0)
        ask(asked, "count", gate.until)
        gate.check(70)
        return ask(asked, "answer", gate.until)

    try:
        return gate.passes.put(question.name, most, attempt, gate.pause)[0]
    except PassedOver:
        gate.passes.skip(question.name)
        return Paid()
    except Exception:
        gate.stopped.set()
        raise


def _picture(image: bytes) -> bytes:
    if not isinstance(image, bytes):
        raise ReviewError("invalid_frame")
    frame = _jpeg(image, 0)
    if frame.width > MAX_SIZE[0] or frame.height > MAX_SIZE[1]:
        raise ReviewError("frame_limit")
    return frame.jpeg


def _questions(
    images: list[bytes],
    prompt: tuple[str, str],
    action: list[bytes] | None,
) -> tuple[Question, Question]:
    if not isinstance(images, list) or not 1 <= len(images) <= MAX_IMAGES:
        raise ReviewError("frame_limit")
    if (
        not isinstance(prompt, tuple)
        or len(prompt) != 2
        or not all(isinstance(p, str) and p.strip() for p in prompt)
    ):
        raise ReviewError("invalid_options")
    if action is not None and (not isinstance(action, list) or len(action) != len(images)):
        raise ReviewError("frame_limit")
    wide = [_picture(image) for image in images]
    close = (
        wide
        if action is None
        else [
            data if action[i] is images[i] else _picture(action[i]) for i, data in enumerate(wide)
        ]
    )
    return (
        Question("action", None, prompt[0], close),
        Question("wide", None, prompt[1], wide),
    )


def screening_pair(
    images: list[bytes],
    prompt: tuple[str, str],
    options: Record,
    *,
    ask: Ask,
    gate: ScreenGate | None = None,
    action: list[bytes] | None = None,
) -> tuple[Record | None, Record | None, int, int]:
    """Count both inputs before either generation. Return untrusted objects and actual µUSD.

    With passes on, each input is counted before its own, and may be asked once more."""
    if (
        not isinstance(options, dict)
        or not integer(options.get("openaiMicros"), 100_000_000)
        or "anthropicKey" in options
        or "anthropicMicros" in options
        or "pairedReview" in options
    ):
        raise ReviewError("invalid_options")
    profile = options.get("profile", "focused")
    if options["openaiMicros"] < sum(limits(profile)):
        raise ReviewError("insufficient_budget")
    first, second = _questions(images, prompt, action)
    paid: list[Future[Paid]] = []
    failure: ReviewError | None = None
    if gate:
        gate.check(PAIR_SECONDS)

    def send(question: Question, step: Step) -> Paid:
        # Signal from the worker that observes failure. Waiting for the
        # other view first could let siblings pass their last spend check.
        try:
            return ask(question, step, gate.until if gate else None)
        except Exception:
            if gate:
                gate.stopped.set()
            raise

    apart = gate if gate and gate.passes.on else None
    with ThreadPoolExecutor(max_workers=2) as pool:
        if not apart:
            try:
                a = pool.submit(send, first, "count")
                b = pool.submit(send, second, "count")
            except RuntimeError:
                if gate:
                    gate.stopped.set()
                raise ReviewError("preflight_failed") from None
            a.result()
            b.result()
            if gate:
                # Token preflights are free. Recheck the absolute deadline and
                # all siblings before committing either half of the paid pair.
                gate.check(70)
        try:
            for question, most in zip((first, second), limits(profile), strict=True):
                paid.append(
                    pool.submit(_view, question, most, ask, apart)
                    if apart
                    else pool.submit(send, question, "answer")
                )
        except RuntimeError:
            if gate:
                gate.stopped.set()
            # A worker can fail to start after its task was already enqueued.
            failure = ReviewError("unknown_debit", uncertain=True)

    # Reconcile every available receipt even if its peer failed.
    answers: list[Record | None] = [None, None]
    charges = [0, 0]
    for i, future in enumerate(paid):
        try:
            answer = future.result()
        except Exception as exc:  # noqa: BLE001 - whatever else happens, the debit is unknown
            # A sibling's certain refusal never hides an unknown debit.
            if failure is None or not failure.uncertain:
                failure = (
                    exc
                    if isinstance(exc, ReviewError)
                    else ReviewError("unknown_debit", uncertain=True)
                )
        else:
            charges[i] = answer.micros
            try:
                answers[i] = said(answer)
            except ReviewError:
                # A bad answer still cost money. Only its own vote is lost.
                answers[i] = None
    if failure:
        failure.openaiMicros, failure.wideMicros = sum(charges), charges[1]
        raise failure
    return answers[0], answers[1], charges[0], charges[1]
