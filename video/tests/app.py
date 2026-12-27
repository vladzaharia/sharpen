"""Stands in for the app: answers a review's questions from a stub of OpenAI."""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from reviewer.contract import Record, ReviewError
from reviewer.packet import Packet, _schema
from reviewer.providers import Ask, Paid, Question, Step

EXAMPLE: Record = json.loads(
    (Path(__file__).parents[2] / "test/fixtures/asks/example.json").read_text()
)
OPENAI = "https://api.openai.com/v1/responses"
COUNT = OPENAI + "/input_tokens"
LUNA, TERRA, SOL = "gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol"
Transport = Callable[[str, dict[str, str], Record], Record]


def price(model: str, inputs: int, outputs: int) -> int:
    tenths = {LUNA: (1, 5), TERRA: (10, 50), SOL: (20, 100)}[model]
    return (tenths[0] * inputs + tenths[1] * outputs + 9) // 10


def request(question: Question, profile: str = "focused") -> Record:
    model = EXAMPLE["models"][question.name]
    form = question.form
    content: list[Record] = [{"type": "input_text", "text": question.text}]
    for picture in question.pictures:
        data = "data:image/jpeg;base64," + base64.b64encode(picture).decode("ascii")
        content.append({"type": "input_image", "detail": "high", "image_url": data})
    schema = json.loads(EXAMPLE["screen"]) if form is None else _schema(form)
    return {
        "model": model if isinstance(model, str) else model[profile],
        "input": [{"role": "user", "content": content}],
        "text": {"format": {"type": "json_schema", "schema": schema}},
    }


def through(transport: Transport, profile: str = "focused") -> Ask:
    def ask(question: Question, step: Step, until: float | None) -> Paid:
        body = request(question, profile)
        most = EXAMPLE["tokens"][question.name]
        if step == "count":
            try:
                count = transport(COUNT, {}, body)["input_tokens"]
            except Exception:  # noqa: BLE001 - as the app, which never says why
                raise ReviewError("preflight_failed") from None
            if not 0 < count <= most[0]:
                raise ReviewError("packet_limit")
            return Paid()
        try:
            reply = transport(OPENAI, {}, body)
            usage = reply["usage"]
            micros = price(body["model"], usage["input_tokens"], usage["output_tokens"])
        except Exception:  # noqa: BLE001 - as the app, which never says why
            raise ReviewError("unknown_debit", uncertain=True) from None
        block = reply["output"][-1]["content"][0]
        if reply.get("status") != "completed" or block["type"] != "output_text":
            return Paid(micros)
        return Paid(micros, block["text"] or "")

    return ask


def asking(function: Callable[..., Any], transport: Transport) -> Callable[..., Any]:
    """`review` or `screening_pair`, asking the stub whoever its caller would ask."""

    def run(first: object, second: object, options: Record, **rest: Any) -> Any:
        ask = through(transport, options.get("profile", "focused"))
        return function(first, second, options, **{**rest, "ask": ask})

    return run


def bodies(packet: Packet) -> tuple[Record, Record]:
    pictures = [f.jpeg for f in (*packet.frames, *([packet.strip] if packet.strip else []))]
    return (
        request(Question("read", packet.form, packet.prompt + packet.checks, pictures)),
        request(Question("check", packet.form, packet.prompt, pictures)),
    )
