"""What is asked for the blind hockey review, and what an answer may cost.

The app sends every question to OpenAI. Nothing here holds a key or an address."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from threading import Lock
from typing import Literal

from .contract import Record, ReviewError
from .packet import INPUT_LIMIT, Packet, encode

# The app's models and the most each question can cost there, in millionths of
# a dollar. Both programs' tests read test/fixtures/asks/example.json.
READER = "gpt-6.2-sol"
CHECKER = "gpt-6.1-terra"
OPENAI_LIMIT = 46_000
VERIFICATION_LIMIT = 23_000
# The plays read at once, and the bytes of all their questions. The app has no
# more questions in hand: one more would wait there while its time runs.
TOGETHER = 6
HAND_BYTES = 16 * 1024**2

Step = Literal["count", "answer"]


@dataclass(eq=False, slots=True)
class Question:
    """One of the app's own questions, by name. `form` is None for a search."""

    name: Literal["action", "wide", "read", "check"]
    form: Record | None
    text: str
    pictures: list[bytes]
    number: int = 0


@dataclass(frozen=True, slots=True)
class Paid:
    """What an answer cost and its words, none for an abstention."""

    micros: int = 0
    text: str | None = None


# A step of a question, and until when its answer is of use. Raises ReviewError.
Ask = Callable[[Question, Step, float | None], Paid]


def unasked(question: Question, step: Step, until: float | None) -> Paid:
    raise ReviewError("preflight_failed")


def _unique(pairs: list[tuple[str, object]]) -> Record:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError
    return result


def said(paid: Paid) -> Record | None:
    if paid.text is None:
        return None
    try:
        value = json.loads(paid.text, object_pairs_hook=_unique)
        if not isinstance(value, dict):
            raise TypeError
        encode(value)
    except (ValueError, TypeError, RecursionError):
        raise ReviewError("invalid_response") from None
    return value


@dataclass(slots=True)
class Meters:
    """Shared by the plays under way."""

    openai: int = 0
    verification: int = 0
    checks: int = 0
    held: int = 0  # The most the plays under way can still cost.
    lock: Lock = field(default_factory=Lock)

    def ask(
        self,
        packet: Packet,
        options: Record,
        ask: Callable[[Question, Step], Paid],
        remaining: Callable[[int], None],
        candidate: Callable[[Record], bool],
    ) -> tuple[Record | None, Record | None]:
        most = OPENAI_LIMIT + VERIFICATION_LIMIT
        with self.lock:
            if self.openai + self.held + most > options["openaiMicros"]:
                raise ReviewError("insufficient_budget")
            self.held += most
        if packet.input_bound() > INPUT_LIMIT:
            raise ReviewError("packet_limit")
        frames = [*packet.frames, *([packet.strip] if packet.strip else [])]
        pictures = [frame.jpeg for frame in frames]

        def read(question: Question, seconds: int, limit: int) -> Record | None:
            ask(question, "count")
            # A timeout before generation is a known partial charge.
            remaining(seconds)
            paid = ask(question, "answer")
            with self.lock:
                self.held -= limit
                self.openai += paid.micros
                if question.name == "check":
                    self.verification += paid.micros
                    self.checks += 1
            if paid.micros > limit:
                raise ReviewError("usage_exceeded", uncertain=True)
            return said(paid)

        primary = read(Question("read", packet.form, packet.prompt, pictures), 162, OPENAI_LIMIT)
        # Neither reader sees routing votes or the other reader's answer.
        if primary is None or not candidate(primary):
            with self.lock:
                self.held -= VERIFICATION_LIMIT
            return primary, None
        remaining(98)
        second = Question("check", packet.form, packet.prompt + packet.checks, pictures)
        return primary, read(second, 65, VERIFICATION_LIMIT)
