"""The open questions of a job. The app fetches each one, sends it and brings the answer."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from threading import Condition
from time import monotonic

from reviewer.contract import Record, ReviewError, integer
from reviewer.packet import encode
from reviewer.providers import OPENAI_LIMIT, Paid, Question, Step

ANSWER_BYTES = 256 * 1024
QUESTION_BYTES = 8 * 1024**2
# What the app takes in hand together.
HAND_BYTES = 16 * 1024**2
PICTURE_BYTES = 2 * 1024**2
TEXT_BYTES = 32 * 1024
# The app gives OpenAI 30 seconds to count and 60 to answer. The rest is the way.
SECONDS: dict[Step, int] = {"count": 33, "answer": 64}
# How long a call without a question is held, and a question nobody fetches.
_HOLD = 9
_UNFETCHED = 200


@dataclass(eq=False, slots=True)
class _Open:
    question: Question
    step: Step
    size: int
    readers: set[str] = field(default_factory=set)
    fetched: float | None = None
    reply: Paid | ReviewError | None = None


def packed(question: Question, step: Step) -> bytes:
    text = question.text.encode("utf-8")
    sizes = [len(p) for p in question.pictures]
    header = encode(
        {
            "id": question.number,
            "step": step,
            "question": question.name,
            "form": question.form,
            "text": len(text),
            "pictures": sizes,
        }
    )
    data = b"".join((len(header).to_bytes(4, "big"), header, text, *question.pictures))
    if len(text) > TEXT_BYTES or max(sizes) > PICTURE_BYTES or len(data) > QUESTION_BYTES:
        raise ReviewError("packet_limit")
    return data


class Asks:
    def __init__(self, lock: Condition):
        self.lock = lock
        self.running = False
        self._open: dict[int, _Open] = {}
        self._last = 0

    def __call__(self, question: Question, step: Step, until: float | None) -> Paid:
        with self.lock:
            if not question.number:
                self._last += 1
                question.number = self._last
        row = _Open(question, step, len(packed(question, step)))
        with self.lock:
            end = monotonic() + _UNFETCHED
            if until is not None:
                end = min(end, until - SECONDS[step])
            self._open[question.number] = row
            self.lock.notify_all()
            try:
                while row.reply is None:
                    limit = end if row.fetched is None else row.fetched + SECONDS[step]
                    left = limit - monotonic()
                    if left <= 0 or not self.running:
                        raise self._unanswered(row)
                    self.lock.wait(left)
            finally:
                del self._open[question.number]
        if isinstance(row.reply, ReviewError):
            raise row.reply
        return row.reply

    @staticmethod
    def _unanswered(row: _Open) -> ReviewError:
        if row.step == "count":
            return ReviewError("preflight_failed")
        # Only a question that left can have cost anything.
        if row.fetched is None:
            return ReviewError("timeout")
        return ReviewError("unknown_debit", uncertain=True)

    def close(self) -> None:
        """No more questions. The caller holds the lock and wakes the waiting."""
        self.running = False

    def take(self, reader: str) -> tuple[int, bytes]:
        """The next question this reader has not had. A new reader gets all that are open.

        A question the reader has no room for waits here, where its time does not run yet."""
        with self.lock:
            end = monotonic() + _HOLD
            while self.running:
                rows = [row for row in self._open.values() if row.reply is None]
                row = next((row for row in rows if reader not in row.readers), None)
                hand = sum(row.size for row in rows if reader in row.readers)
                if row and hand + row.size <= HAND_BYTES:
                    row.readers.add(reader)
                    if row.fetched is None:
                        row.fetched = monotonic()
                    break
                left = end - monotonic()
                if left <= 0:
                    return 204, b""
                self.lock.wait(left)
            else:
                return 409, b""
        return 200, packed(row.question, row.step)

    def answer(self, body: Record) -> int:
        number, step = body.get("id"), body.get("step")
        if not integer(number, 10**6) or step not in SECONDS:
            return 400
        reply = _reply(step, {k: v for k, v in body.items() if k not in ("id", "step")})
        if reply is None:
            return 400
        with self.lock:
            row = self._open.get(number)
            if row is None or row.step != step or row.fetched is None or row.reply is not None:
                return 409
            row.reply = reply
            self.lock.notify_all()
            return 204


def _reply(step: str, body: Record) -> Paid | ReviewError | None:
    if body.keys() == {"error"}:
        code = body["error"]
        if not isinstance(code, str) or not re.fullmatch(r"[a-z_]{1,64}", code):
            return None
        lost = step == "answer" and code in ("unknown_debit", "usage_exceeded")
        return ReviewError(code, uncertain=lost)
    if step == "count":
        valid = body.keys() == {"tokens"} and integer(body["tokens"], 10**6)
        return Paid() if valid else None
    if body.keys() != {"micros", "text"} or not integer(body["micros"], OPENAI_LIMIT):
        return None
    micros, text = body["micros"], body["text"]
    if not micros or not (text is None or isinstance(text, str)):
        return None
    return Paid(micros, text)
