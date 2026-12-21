"""One bounded Responses request and one Messages request per admitted packet."""

from __future__ import annotations

import base64
import http.client
import json
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from .contract import Record, ReviewError, integer
from .packet import INPUT_LIMIT, OUTPUT_LIMIT, Packet, encode

OPENAI = "https://api.openai.com/v1/responses"
ANTHROPIC = "https://api.anthropic.com/v1/messages"
TERRA = "gpt-6.1-terra"
SONNET = "claude-sonnet-5-5"
# Standard, uncached USD millionths per token, including image and reasoning tokens.
OPENAI_LIMIT = INPUT_LIMIT + OUTPUT_LIMIT * 5
ANTHROPIC_LIMIT = INPUT_LIMIT * 2 + OUTPUT_LIMIT * 10
Transport = Callable[[str, dict[str, str], Record], Record]


def _unique(pairs: list[tuple[str, object]]) -> Record:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError
    return result


def post(url: str, headers: dict[str, str], body: Record) -> Record:
    # Fixed first-party HTTPS destinations. One request, no proxy, redirects,
    # SDK retries, files, persisted assistant state or credential discovery.
    target = urlsplit(url)
    connection = http.client.HTTPSConnection(target.netloc, timeout=60)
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


def credentials(options: Record) -> tuple[dict[str, str], dict[str, str]]:
    for name in ("openaiKey", "anthropicKey"):
        key = options.get(name)
        if (
            not isinstance(key, str)
            or not 1 <= len(key) <= 4096
            or not key.isascii()
            or not key.isprintable()
            or " " in key
        ):
            raise ReviewError("missing_key")
    return (
        {"Content-Type": "application/json", "Authorization": "Bearer " + options["openaiKey"]},
        {
            "Content-Type": "application/json",
            "x-api-key": options["anthropicKey"],
            "anthropic-version": "2026-10-21",
        },
    )


def _requests(packet: Packet) -> tuple[Record, Record]:
    images = [base64.b64encode(frame.jpeg).decode("ascii") for frame in packet.frames]
    oa_content: list[Record] = [{"type": "input_text", "text": packet.prompt}]
    ant_content: list[Record] = [{"type": "text", "text": packet.prompt + packet.checks}]
    for data in images:
        oa_content.append(
            {
                "type": "input_image",
                "detail": "high",
                "image_url": "data:image/jpeg;base64," + data,
            }
        )
        ant_content.append(
            {
                "type": "image",
                "source": {"type": "base64", "media_type": "image/jpeg", "data": data},
            }
        )
    fmt = {"type": "json_schema", "schema": packet.schema}
    return (
        {
            "model": TERRA,
            "input": [{"role": "user", "content": oa_content}],
            "reasoning": {"effort": "none"},
            "text": {"format": dict(fmt, name="hockey", strict=True)},
        },
        {
            "model": SONNET,
            "messages": [{"role": "user", "content": ant_content}],
            "max_tokens": OUTPUT_LIMIT,
            "service_tier": "standard_only",
            "thinking": {"type": "between_tools"},
            "output_config": {"effort": "high", "format": fmt},
        },
    )


def _meter(response: Record, model: str) -> int:
    usage = response["usage"]
    if response.get("model") != model and not (
        model == TERRA and response["model"].startswith(TERRA + "-")
    ):
        raise ValueError
    inputs, outputs = usage["input_tokens"], usage["output_tokens"]
    if not integer(inputs, INPUT_LIMIT) or not inputs or not integer(outputs, OUTPUT_LIMIT):
        raise ReviewError("usage_exceeded", uncertain=True)
    if model == TERRA:
        details = usage.get("input_tokens_details", {})
        if details.get("cached_tokens", 0) or details.get("cache_write_tokens", 0):
            raise ValueError
        if response.get("service_tier", "default") != "default":
            raise ValueError
        return inputs + 5 * outputs
    if usage.get("cache_read_input_tokens", 0) or usage.get("cache_creation_input_tokens", 0):
        raise ValueError
    if usage.get("service_tier", "standard") != "standard":
        raise ValueError
    return 2 * inputs + 10 * outputs


def _answer(response: Record, model: str) -> Record | None:
    if model == TERRA:
        if response.get("status") != "completed" or response.get("error"):
            return None
        output = response["output"]
        messages = [part for part in output if part["type"] == "message"]
        if len(messages) != 1 or messages[0].get("status", "completed") != "completed":
            return None
        blocks, kind = messages[0]["content"], "output_text"
    else:
        if response.get("stop_reason") != "end_turn" or response.get("error"):
            return None
        blocks, kind = response["content"], "text"
    if len(blocks) != 1 or blocks[0]["type"] != kind:
        return None
    value = json.loads(blocks[0]["text"], object_pairs_hook=_unique)
    if not isinstance(value, dict):
        raise TypeError
    return value


@dataclass(slots=True)
class Meters:
    openai: int = 0
    anthropic: int = 0

    def ask(
        self, packet: Packet, options: Record, send: Transport, remaining: Callable[[int], None]
    ) -> tuple[Record | None, Record | None]:
        if (
            self.openai + OPENAI_LIMIT > options["openaiMicros"]
            or self.anthropic + ANTHROPIC_LIMIT > options["anthropicMicros"]
        ):
            raise ReviewError("insufficient_budget")
        if packet.input_bound() > INPUT_LIMIT:
            raise ReviewError("packet_limit")
        first, second = credentials(options)
        oa, ant = _requests(packet)
        # Do not extrapolate Terra pricing from another model's patch multiplier.
        # Count the identical multimodal input and schema before either generation.
        try:
            count = send(OPENAI + "/input_tokens", first, oa)["input_tokens"]
        except Exception:  # noqa: BLE001 - hide any provider transport details
            raise ReviewError("preflight_failed") from None
        if not integer(count, INPUT_LIMIT) or not count:
            raise ReviewError("packet_limit")
        # Explicit mode with no breakpoints avoids the separate cache-write fee.
        request = dict(
            oa,
            max_output_tokens=OUTPUT_LIMIT,
            store=False,
            service_tier="default",
            prompt_cache_options={"mode": "explicit"},
        )

        def paid(
            url: str, headers: dict[str, str], body: Record, model: str
        ) -> tuple[Record, int]:
            try:
                response = send(url, headers, body)
                return response, _meter(response, model)
            except Exception as exc:
                if (
                    isinstance(exc, ReviewError)
                    and exc.code == "usage_exceeded"
                    and exc.uncertain
                ):
                    raise
                raise ReviewError("unknown_debit", uncertain=True) from None

        # Check outside the transport exception guard. Expiring between
        # requests is a known partial charge, never a missing receipt.
        remaining(130)
        a, charge = paid(OPENAI, first, request, TERRA)
        self.openai += charge
        remaining(65)
        b, charge = paid(ANTHROPIC, second, ant, SONNET)
        self.anthropic += charge
        try:
            return _answer(a, TERRA), _answer(b, SONNET)
        except (KeyError, IndexError, ValueError, TypeError, RecursionError):
            raise ReviewError("invalid_response") from None
