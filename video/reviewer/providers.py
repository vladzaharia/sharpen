"""What is asked for the blind hockey review, and what an answer may cost.

The app sends every question to OpenAI. Nothing here holds a key or an address."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from threading import Lock
from typing import TYPE_CHECKING, Literal

from .contract import PassedOver, Record, ReviewError
from .packet import INPUT_LIMIT, Packet, encode

if TYPE_CHECKING:
    from .passes import Passes

# The app's models and the most each question can cost there, in millionths of
# a dollar. Both programs' tests read test/fixtures/asks/example.json.
# Every clip goes to the reader, only one where it found something to the checker.
READER = "gpt-6.1-terra"
CHECKER = "gpt-6.2-sol"
OPENAI_LIMIT = 23_000
VERIFICATION_LIMIT = 46_000
# An app from before asks the dearer of the two first, so either may cost this.
ANSWER_LIMIT = max(OPENAI_LIMIT, VERIFICATION_LIMIT)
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
        passes: Passes,
        pause: Callable[[int], None],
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
        checks: list[int] = []

        def read(name: Literal["read", "check"], text: str, seconds: int) -> Paid:
            question = Question(name, packet.form, text, pictures)
            ask(question, "count")
            # A timeout before generation is a known partial charge.
            remaining(seconds)
            paid = ask(question, "answer")
            with self.lock:
                self.openai += paid.micros
                if name == "check":
                    checks.append(paid.micros)
                    self.verification += paid.micros
                    self.checks += 1
            if paid.micros > ANSWER_LIMIT:
                raise ReviewError("usage_exceeded", uncertain=True)
            return paid

        share = most
        asked = False
        try:
            text = packet.prompt + packet.checks
            paid, primary = passes.put(
                "read", OPENAI_LIMIT, lambda: read("read", text, 162), lambda: pause(195)
            )
            # What the check may still cost, the two never more than was held.
            rest = min(VERIFICATION_LIMIT, most - paid.micros)
            with self.lock:
                self.held -= most - rest
            share = rest
            # Neither reader sees routing votes or the other reader's answer.
            if primary is None or not candidate(primary):
                return primary, None
            remaining(98)
            asked = True
            try:
                _, second = passes.put(
                    "check",
                    VERIFICATION_LIMIT,
                    lambda: read("check", packet.prompt, 65),
                    lambda: pause(98),
                )
            except PassedOver:
                passes.drop("read", paid)
                self._useless(checks)
                raise
            self._useless(checks[:-1])
            return primary, second
        finally:
            with self.lock:
                self.held -= share
            if not asked:
                passes.give(VERIFICATION_LIMIT)

    def _useless(self, checks: list[int]) -> None:
        """Paid, but without a word in it: `Passes` has them instead."""
        with self.lock:
            self.verification -= sum(checks)
            self.checks -= len(checks)
