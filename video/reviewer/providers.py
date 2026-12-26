"""Independently metered OpenAI Responses for ranking and blind hockey review."""

from __future__ import annotations

import base64
import http.client
import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from .contract import Record, ReviewError, integer
from .packet import INPUT_LIMIT, OUTPUT_LIMIT, Packet, encode

OPENAI = "https://api.openai.com/v1/responses"
LUNA = "gpt-6-luna"
TERRA = "gpt-6.1-terra"
SOL = "gpt-6.2-sol"


def economy_cost(inputs: int, outputs: int) -> int:
    # Standard short context at $0.10/$0.50 per million. Round up once per call.
    return (inputs + 5 * outputs + 9) // 10


def price(model: str, inputs: int, outputs: int) -> int:
    # Standard uncached µUSD. Outputs include reasoning, even on abstention.
    if model == LUNA:
        return economy_cost(inputs, outputs)
    if model == TERRA:
        return inputs + 5 * outputs
    if model == SOL:
        return 2 * inputs + 10 * outputs
    raise ValueError


OPENAI_LIMIT = price(SOL, INPUT_LIMIT, OUTPUT_LIMIT)
VERIFICATION_LIMIT = price(TERRA, INPUT_LIMIT, OUTPUT_LIMIT)
Transport = Callable[[str, dict[str, str], Record], Record]


def _unique(pairs: list[tuple[str, object]]) -> Record:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError
    return result


def post(url: str, headers: dict[str, str], body: Record) -> Record:
    # Fixed first-party HTTPS destination. One request, no proxy, redirects,
    # SDK retries, files, persisted assistant state or credential discovery.
    target = urlsplit(url)
    if url not in (OPENAI, OPENAI + "/input_tokens"):
        raise ValueError
    timeout = 60 if url == OPENAI else 30
    connection = http.client.HTTPSConnection(target.netloc, timeout=timeout)
    try:
        connection.request("POST", target.path, encode(body), headers)
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError
        data = response.read(262145)
        if len(data) > 262144:
            raise ValueError
        decoded = json.loads(data, object_pairs_hook=_unique)
        if not isinstance(decoded, dict):
            raise TypeError
        return decoded
    finally:
        connection.close()


def credentials(options: Record) -> dict[str, str]:
    key = options.get("openaiKey")
    if (
        not isinstance(key, str)
        or not 1 <= len(key) <= 4096
        or not key.isascii()
        or not key.isprintable()
        or " " in key
    ):
        raise ReviewError("missing_key")
    return {"Content-Type": "application/json", "Authorization": "Bearer " + key}


def request(
    model: str, prompt: str, images: list[str], schema: Record, *, name: str, effort: str
) -> Record:
    content: list[Record] = [{"type": "input_text", "text": prompt}]
    for data in images:
        content.append(
            {
                "type": "input_image",
                "detail": "high",
                "image_url": "data:image/jpeg;base64," + data,
            }
        )
    return {
        "model": model,
        "input": [{"role": "user", "content": content}],
        "reasoning": {"effort": effort},
        "text": {
            "format": {"type": "json_schema", "schema": schema, "name": name, "strict": True}
        },
    }


def generation(body: Record, limit: int) -> Record:
    # Count the same inputs and format before adding generation-only options.
    # Explicit mode with no breakpoints avoids a separate cache-write fee.
    return dict(
        body,
        max_output_tokens=limit,
        store=False,
        service_tier="default",
        prompt_cache_options={"mode": "explicit"},
    )


def _requests(packet: Packet) -> tuple[Record, Record]:
    pictures = [*packet.frames, *([packet.strip] if packet.strip else [])]
    images = [base64.b64encode(frame.jpeg).decode("ascii") for frame in pictures]
    return (
        request(SOL, packet.prompt, images, packet.schema, name="hockey", effort="low"),
        request(
            TERRA,
            packet.prompt + packet.checks,
            images,
            packet.schema,
            name="hockey",
            effort="low",
        ),
    )


def check_count(result: Record, model: str, limit: int) -> None:
    if (
        not isinstance(result, dict)
        or result.get("model", model) != model
        or result.get("error") is not None
        or "input_tokens" not in result
    ):
        raise ReviewError("preflight_failed")
    count = result["input_tokens"]
    if not integer(count, limit) or not count:
        raise ReviewError("packet_limit")


def _zeros(fields: Record) -> bool:
    return isinstance(fields, dict) and all(integer(n, 0) for n in fields.values())


def _meter(
    response: Record, model: str, max_input: int = INPUT_LIMIT, max_output: int = OUTPUT_LIMIT
) -> int:
    usage = response["usage"]
    if not re.fullmatch(re.escape(model) + r"(?:-\d{4}-\d{2}-\d{2})?", response["model"]):
        raise ValueError
    inputs, outputs = usage["input_tokens"], usage["output_tokens"]
    if not integer(inputs, max_input) or not inputs or not integer(outputs, max_output):
        raise ReviewError("usage_exceeded", uncertain=True)
    details = usage.get("input_tokens_details", {})
    total = inputs + outputs
    if (
        type(usage.get("total_tokens", total)) is not int
        or usage.get("total_tokens", total) != total
        or response.get("service_tier", "default") != "default"
        or not integer(details.get("cached_tokens", 0), 0)
        or not integer(details.get("cache_write_tokens", 0), 0)
        or not _zeros(details.get("cache_write_tokens_details", {}))
        or not integer(
            usage.get("output_tokens_details", {}).get("reasoning_tokens", 0), outputs
        )
    ):
        raise ValueError
    return price(model, inputs, outputs)


def _answer(response: Record) -> Record | None:
    if response.get("status") != "completed" or response.get("error") is not None:
        return None
    messages = [item for item in response["output"] if item["type"] != "reasoning"]
    if (
        len(messages) != 1
        or messages[0]["type"] != "message"
        or messages[0].get("status", "completed") != "completed"
    ):
        return None
    blocks = messages[0]["content"]
    if len(blocks) != 1 or blocks[0]["type"] != "output_text":
        return None
    if not isinstance(blocks[0]["text"], str):
        raise TypeError
    value = json.loads(blocks[0]["text"], object_pairs_hook=_unique)
    if not isinstance(value, dict):
        raise TypeError
    encode(value)
    return value


@dataclass(slots=True)
class Meters:
    openai: int = 0
    verification: int = 0
    checks: int = 0

    def ask(
        self,
        packet: Packet,
        options: Record,
        send: Transport,
        remaining: Callable[[int], None],
        candidate: Callable[[Record], bool],
    ) -> tuple[Record | None, Record | None]:
        if self.openai + OPENAI_LIMIT + VERIFICATION_LIMIT > options["openaiMicros"]:
            raise ReviewError("insufficient_budget")
        if packet.input_bound() > INPUT_LIMIT:
            raise ReviewError("packet_limit")
        headers = credentials(options)
        first, second = _requests(packet)

        def read(body: Record, seconds: int, *, check: bool) -> Record | None:
            try:
                count = send(OPENAI + "/input_tokens", headers, body)
            except Exception:  # noqa: BLE001 - never expose transport details
                raise ReviewError("preflight_failed") from None
            check_count(count, body["model"], INPUT_LIMIT)
            # A timeout before generation is a known partial charge.
            remaining(seconds)
            try:
                response = send(OPENAI, headers, generation(body, OUTPUT_LIMIT))
                charge = _meter(response, body["model"])
            except Exception as exc:
                if (
                    isinstance(exc, ReviewError)
                    and exc.code == "usage_exceeded"
                    and exc.uncertain
                ):
                    raise
                raise ReviewError("unknown_debit", uncertain=True) from None
            self.openai += charge
            if check:
                self.verification += charge
                self.checks += 1
            try:
                return _answer(response)
            except (KeyError, IndexError, ValueError, TypeError, RecursionError):
                raise ReviewError("invalid_response") from None

        primary = read(first, 162, check=False)
        # Neither reader sees routing votes or the other reader's answer.
        if primary is None or not candidate(primary):
            return primary, None
        remaining(98)
        return primary, read(second, 65, check=True)
