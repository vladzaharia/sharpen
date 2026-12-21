"""One blind, independently metered pair for routing a batch of film stills."""

from __future__ import annotations

import base64
import json
from concurrent.futures import Future, ThreadPoolExecutor
from threading import Event
from time import monotonic

from vision.screen import MAX_SIZE

from .contract import Record, ReviewError, integer
from .frames import _jpeg
from .packet import encode
from .providers import ANTHROPIC, OPENAI, Transport, _unique, credentials, post

LUNA = "gpt-6-luna"
HAIKU = "claude-haiku-5-5"
MAX_IMAGES = 32
INPUT_LIMIT = 12_000
OUTPUT_LIMIT = 600


def _micros(inputs: int, outputs: int) -> int:
    # Both models, standard short context: $0.10/$0.50 per million tokens.
    return (inputs + 5 * outputs + 9) // 10


PROVIDER_LIMIT = _micros(INPUT_LIMIT, OUTPUT_LIMIT)
PAIR_SECONDS = 135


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
    action: list[bytes] | None = None,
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
    first: list[Record] = [{"type": "input_text", "text": prompt[0]}]
    second: list[Record] = [{"type": "text", "text": prompt[1]}]
    if action is not None and (not isinstance(action, list) or len(action) != len(images)):
        raise ReviewError("frame_limit")
    for i, image in enumerate(images):
        data = _encoded(image)
        main = data if action is None or action[i] is image else _encoded(action[i])
        first.append(
            {
                "type": "input_image",
                "detail": "high",
                "image_url": "data:image/jpeg;base64," + main,
            }
        )
        second.append(
            {
                "type": "image",
                "source": {"type": "base64", "media_type": "image/jpeg", "data": data},
            }
        )
    fmt = {"type": "json_schema", "schema": schema}
    return (
        {
            "model": LUNA,
            "input": [{"role": "user", "content": first}],
            "reasoning": {"effort": "none"},
            "text": {"format": dict(fmt, name="screen", strict=True)},
        },
        {
            "model": HAIKU,
            "messages": [{"role": "user", "content": second}],
            "thinking": {"type": "disabled"},
            "output_config": {"format": fmt},
        },
    )


def _check_count(result: Record, model: str) -> None:
    try:
        if result.get("model", model) != model or result.get("error") is not None:
            raise ValueError
        count = result["input_tokens"]
    except Exception:  # noqa: BLE001 - suppress transport and provider details
        raise ReviewError("preflight_failed") from None
    if not integer(count, INPUT_LIMIT) or not count:
        raise ReviewError("packet_limit")


def _zeros(fields: Record) -> bool:
    return isinstance(fields, dict) and all(integer(n, 0) for n in fields.values())


def _meter(response: Record, model: str) -> int:
    usage = response["usage"]
    if response["model"] != model:
        raise ValueError
    inputs, outputs = usage["input_tokens"], usage["output_tokens"]
    if not integer(inputs, INPUT_LIMIT) or not inputs or not integer(outputs, OUTPUT_LIMIT):
        raise ReviewError("usage_exceeded", uncertain=True)
    total = usage.get("total_tokens", inputs + outputs)
    if type(total) is not int or total != inputs + outputs:
        raise ValueError
    if model == LUNA:
        details = usage.get("input_tokens_details", {})
        if (
            response.get("service_tier", "default") != "default"
            or not integer(details.get("cached_tokens", 0), 0)
            or not integer(details.get("cache_write_tokens", 0), 0)
            or not _zeros(details.get("cache_write_tokens_details", {}))
        ):
            raise ValueError
    elif (
        usage.get("service_tier", "standard") != "standard"
        or usage.get("speed", "standard") != "standard"
        or usage.get("inference_geo", "global") != "global"
        or not integer(usage.get("cache_read_input_tokens", 0), 0)
        or not integer(usage.get("cache_creation_input_tokens", 0), 0)
        or not _zeros(usage.get("cache_creation", {}))
        or not _zeros(usage.get("server_tool_use", {}))
    ):
        raise ValueError
    return _micros(inputs, outputs)


def _answer(response: Record, model: str) -> Record | None:
    # A bad answer still cost money. Abstain on that side only.
    try:
        if response.get("error") is not None:
            return None
        if model == LUNA:
            if response.get("status") != "completed":
                return None
            (message,) = [item for item in response["output"] if item["type"] != "reasoning"]
            if (
                message["type"] != "message"
                or message.get("status", "completed") != "completed"
            ):
                return None
            blocks, expected = message["content"], "output_text"
        else:
            if response.get("stop_reason") != "end_turn":
                return None
            blocks, expected = response["content"], "text"
        (block,) = blocks
        if block["type"] != expected or not isinstance(block["text"], str):
            return None
        answer = json.loads(block["text"], object_pairs_hook=_unique)
        encode(answer)  # Reject NaN, Infinity and floats overflowing to infinity.
        return answer if isinstance(answer, dict) else None
    except (IndexError, KeyError, TypeError, ValueError, RecursionError):
        return None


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
    for key in ("openaiMicros", "anthropicMicros"):
        if not isinstance(options, dict) or not integer(options.get(key), 100_000_000):
            raise ReviewError("invalid_options")
        if options[key] < PROVIDER_LIMIT:
            raise ReviewError("insufficient_budget")
    first, second = credentials(options)
    oa, ant = _requests(images, prompt, schema, action)
    paid: list[Future[tuple[Record, int]]] = []
    failure: ReviewError | None = None
    if gate:
        gate.check(PAIR_SECONDS)

    def count(url: str, headers: dict[str, str], body: Record) -> None:
        # Signal from the worker that observes failure. Waiting for the
        # other count first could let siblings pass their last spend check.
        try:
            result = transport(url, headers, body)
        except Exception:  # noqa: BLE001 - discard transport details and stop sibling pairs
            if gate:
                gate.stopped.set()
            raise ReviewError("preflight_failed") from None
        try:
            _check_count(result, body["model"])
        except ReviewError:
            if gate:
                gate.stopped.set()
            raise

    def generate(url: str, headers: dict[str, str], body: Record) -> tuple[Record, int]:
        try:
            response = transport(url, headers, body)
            # Close the other batches' gate immediately, even while the
            # other provider of this same pair is still in flight.
            return response, _meter(response, body["model"])
        except Exception:
            if gate:
                gate.stopped.set()
            raise

    # Count the identical multimodal inputs and strict formats. Generation-only
    # fields are not supported on the two token-count routes.
    with ThreadPoolExecutor(max_workers=2) as pool:
        try:
            a = pool.submit(count, OPENAI + "/input_tokens", first, oa)
            b = pool.submit(count, ANTHROPIC + "/count_tokens", second, ant)
        except RuntimeError:
            if gate:
                gate.stopped.set()
            raise ReviewError("preflight_failed") from None
        a.result()
        b.result()
        oa = dict(
            oa,
            max_output_tokens=OUTPUT_LIMIT,
            store=False,
            service_tier="default",
            prompt_cache_options={"mode": "explicit"},
        )
        ant = dict(
            ant,
            max_tokens=OUTPUT_LIMIT,
            service_tier="standard_only",
            speed="standard",
            inference_geo="global",
        )
        if gate:
            # Token preflights are free. Recheck the absolute deadline and
            # all siblings before committing either half of the paid pair.
            gate.check(70)
        try:
            paid.append(pool.submit(generate, OPENAI, first, oa))
            paid.append(pool.submit(generate, ANTHROPIC, second, ant))
        except RuntimeError:
            if gate:
                gate.stopped.set()
            # A worker can fail to start after its task was already enqueued.
            failure = ReviewError("unknown_debit", uncertain=True)

    # Reconcile every available receipt even if its peer failed.
    answers: list[Record | None] = [None, None]
    charges = [0, 0]
    for i, future in enumerate(paid):
        model = (LUNA, HAIKU)[i]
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
            answers[i] = _answer(response, model)
    if failure:
        failure.openaiMicros, failure.anthropicMicros = charges
        raise failure
    return answers[0], answers[1], charges[0], charges[1]
