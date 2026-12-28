"""One failed question costs one play or one look at the ice, not the whole review."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from threading import Lock

from .contract import PassedOver, Record, ReviewError
from .providers import Paid, said

# Seconds before a question is asked again.
PAUSE = 10
# More than a tenth of at least so many, or so many in a row: the provider is down.
# Looks at the ice are counted apart: they are many, and would hide the plays.
_ENOUGH = 20
_ROW = 10
# Anything else is no fault of the one question: it ends the review.
_AGAIN = {"preflight_failed", "unknown_debit", "invalid_response"}


@dataclass(slots=True)
class _Tally:
    asked: int = 0
    failed: int = 0
    row: int = 0


@dataclass(slots=True)
class Passes:
    """Shared by all questions of a job. Off for an app that does not know the word."""

    on: bool = False
    # What finished questions left of their share. Only this pays for a second one.
    spare: int = 0
    micros: int = 0  # Of answers that are in no result, and of those that never came.
    held: int = 0  # The part of it that nobody confirmed, at the most it can be.
    lost: dict[str, int] = field(
        default_factory=lambda: dict.fromkeys(("action", "wide", "read", "check"), 0)
    )
    over: dict[str, int] = field(
        default_factory=lambda: dict.fromkeys(("plays", "action", "wide"), 0)
    )
    _looks: _Tally = field(default_factory=_Tally)
    _plays: _Tally = field(default_factory=_Tally)
    _lock: Lock = field(default_factory=Lock, compare=False)

    def put(
        self, name: str, most: int, attempt: Callable[[], Paid], again: Callable[[], None]
    ) -> tuple[Paid, Record | None]:
        """An answer and its price, of the first or the second attempt.

        again waits, and raises where the time is over or the review has stopped."""
        if not self.on:
            paid = attempt()
            return paid, said(paid)
        first: ReviewError | None = None
        while True:
            try:
                paid = Paid()
                if first:
                    again()
                paid = attempt()
                answer = said(paid)
                with self._lock:
                    tally = self._tally(name)
                    tally.asked += 1
                    tally.row = 0
                    self.spare += most - paid.micros
                if answer is not None:
                    return paid, answer
                # Paid, and it would say no more the second time: a refusal, or cut off.
                self.drop(name, paid)
                raise PassedOver(ReviewError("invalid_response"))
            except ReviewError as exc:
                if first and exc.code == "timeout":
                    self.give(most)
                    raise PassedOver(first) from None
                if exc.code not in _AGAIN:
                    raise
                failure = exc
            cost = most if failure.uncertain else paid.micros
            if self._lose(name, cost, failure.uncertain):
                raise failure
            with self._lock:
                last = first is not None or self.spare < cost
                self.spare += most - cost if last else -cost
            if last:
                raise PassedOver(failure)
            first = failure

    def _tally(self, name: str) -> _Tally:
        return self._plays if name in ("read", "check") else self._looks

    def _lose(self, name: str, cost: int, uncertain: bool) -> bool:
        """Whether too many failed for the review to go on."""
        with self._lock:
            tally = self._tally(name)
            tally.asked += 1
            tally.failed += 1
            tally.row += 1
            if cost:
                self.lost[name] += 1
                self.micros += cost
            if uncertain:
                self.held += cost
            return tally.row >= _ROW or (tally.asked >= _ENOUGH and tally.failed * 10 > tally.asked)

    def unheard(self, name: str, most: int, failure: ReviewError) -> None:
        """What a failure that `put` let through may have cost, where it has not counted it."""
        if not failure.uncertain or (self.on and failure.code in _AGAIN):
            return
        with self._lock:
            self.lost[name] += 1
            self.micros += most
            self.held += most

    def drop(self, name: str, paid: Paid) -> None:
        """An answer that was paid for and is in no result."""
        with self._lock:
            self.lost[name] += 1
            self.micros += paid.micros

    def give(self, micros: int) -> None:
        with self._lock:
            self.spare += micros

    def skip(self, name: str) -> None:
        with self._lock:
            self.over[name] += 1

    def receipt(self) -> Record:
        """Nothing when every answer is in the result."""
        if not self.micros and not any(self.over.values()):
            return {}
        return {
            "passedOver": {
                **self.over,
                "lost": dict(self.lost),
                "micros": self.micros,
                "heldMicros": self.held,
            }
        }
