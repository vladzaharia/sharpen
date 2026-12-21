"""One blind, independently metered pair for routing a batch of film stills."""

from __future__ import annotations

import base64
from concurrent.futures import Future, ThreadPoolExecutor
from threading import Event
from time import monotonic

from vision.screen import MAX_SIZE

from .contract import Record, ReviewError, integer
from .frames import _jpeg
from .providers import (
    LUNA,
    OPENAI,
    TERRA,
    Transport,
    _answer,
    _meter,
    check_count,
    credentials,
    generation,
    post,
    price,
    request,
)

MAX_IMAGES = 32
INPUT_LIMIT = 12_000
OUTPUT_LIMIT = 600
PROVIDER_LIMIT = price(LUNA, INPUT_LIMIT, OUTPUT_LIMIT)
PAIR_SECONDS = 135


def _models(profile: object) -> tuple[str, str]:
    if profile == "focused":
        return LUNA, LUNA
    if profile == "balanced":
        return TERRA, LUNA
    if profile == "detailed":
        return TERRA, TERRA
    raise ReviewError("invalid_options")


def limits(profile: object) -> tuple[int, int]:
    action, wide = _models(profile)
    return price(action, INPUT_LIMIT, OUTPUT_LIMIT), price(wide, INPUT_LIMIT, OUTPUT_LIMIT)


class ScreenGate:
    """Shared by sibling pairs. An in-flight generation still needs a receipt."""

    def __init__(self, until: float | None):
        self.until = until
        self.stopped = Event()

    def check(self, needed: int) -> None:
        if self.stopped.is_set():
            raise ReviewError("cancelled")
        if self.until is not None and monotonic() + needed > self.until:
            raise ReviewError("timeout")


def _encoded(image: bytes) -> str:
    if not isinstance(image, bytes):
        raise ReviewError("invalid_frame")
    frame = _jpeg(image, 0)
    if frame.width > MAX_SIZE[0] or frame.height > MAX_SIZE[1]:
        raise ReviewError("frame_limit")
    return base64.b64encode(frame.jpeg).decode("ascii")


def _requests(
    images: list[bytes],
    prompt: tuple[str, str],
    schema: Record,
    action: list[bytes] | None,
    models: tuple[str, str],
) -> tuple[Record, Record]:
    if not isinstance(images, list) or not 1 <= len(images) <= MAX_IMAGES:
        raise ReviewError("frame_limit")
    if (
        not isinstance(prompt, tuple)
        or len(prompt) != 2
        or not all(isinstance(p, str) and p.strip() for p in prompt)
        or not isinstance(schema, dict)
    ):
        raise ReviewError("invalid_options")
    if action is not None and (not isinstance(action, list) or len(action) != len(images)):
        raise ReviewError("frame_limit")
    wide = [_encoded(image) for image in images]
    close = (
        wide
        if action is None
        else [
            data if action[i] is images[i] else _encoded(action[i])
            for i, data in enumerate(wide)
        ]
    )
    return (
        request(models[0], prompt[0], close, schema, name="screen", effort="none"),
        request(models[1], prompt[1], wide, schema, name="screen", effort="none"),
    )


def screening_pair(
    images: list[bytes],
    prompt: tuple[str, str],
    schema: Record,
    options: Record,
    *,
    transport: Transport = post,
    gate: ScreenGate | None = None,
    action: list[bytes] | None = None,
) -> tuple[Record | None, Record | None, int, int]:
    """Count both inputs before either generation. Return untrusted objects and actual µUSD."""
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
    headers = credentials(options)
    first, second = _requests(images, prompt, schema, action, _models(profile))
    paid: list[Future[tuple[Record, int]]] = []
    failure: ReviewError | None = None
    if gate:
        gate.check(PAIR_SECONDS)

    def count(body: Record) -> None:
        # Signal from the worker that observes failure. Waiting for the
        # other count first could let siblings pass their last spend check.
        try:
            result = transport(OPENAI + "/input_tokens", headers, body)
        except Exception:  # noqa: BLE001 - discard transport details and stop sibling pairs
            if gate:
                gate.stopped.set()
            raise ReviewError("preflight_failed") from None
        try:
            check_count(result, body["model"], INPUT_LIMIT)
        except ReviewError:
            if gate:
                gate.stopped.set()
            raise

    def generate(body: Record) -> tuple[Record, int]:
        try:
            response = transport(OPENAI, headers, generation(body, OUTPUT_LIMIT))
            # Close the other batches' gate immediately, even while the
            # other view of this same batch is still in flight.
            return response, _meter(response, body["model"], INPUT_LIMIT, OUTPUT_LIMIT)
        except Exception:
            if gate:
                gate.stopped.set()
            raise

    # Count the identical multimodal inputs and strict formats. Generation-only
    # fields are not supported on the token-count route.
    with ThreadPoolExecutor(max_workers=2) as pool:
        try:
            a = pool.submit(count, first)
            b = pool.submit(count, second)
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
            paid.append(pool.submit(generate, first))
            paid.append(pool.submit(generate, second))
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
            response, charges[i] = future.result()
        except Exception as exc:  # noqa: BLE001 - never expose provider errors or credentials
            code = (
                "usage_exceeded"
                if isinstance(exc, ReviewError)
                and exc.uncertain
                and exc.code == "usage_exceeded"
                else "unknown_debit"
            )
            failure = ReviewError(code, uncertain=True)
        else:
            try:
                answers[i] = _answer(response)
            except (IndexError, KeyError, TypeError, ValueError, RecursionError):
                # A bad answer still cost money. Only its own vote is lost.
                answers[i] = None
    if failure:
        failure.openaiMicros, failure.wideMicros = sum(charges), charges[1]
        raise failure
    return answers[0], answers[1], charges[0], charges[1]
