"""One question about one marked skater, asked of both readers, and what of it is shown:
only what the record and both readers say alike."""

from __future__ import annotations

import sys
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from threading import Event, Lock
from time import monotonic
from typing import TYPE_CHECKING, Literal

from .contract import PassedOver, Record, ReviewError
from .providers import OPENAI_LIMIT, VERIFICATION_LIMIT, Ask, Paid, Question

if TYPE_CHECKING:
    from vision.record.asked import Moment

    from .passes import Passes

_SURE = 80
_TOGETHER = 6
# The seconds a question still needs when it is begun.
_SECONDS = 195
_FORM: Record = {"moment": True}
_ASK = {
    "onTime": (
        "The puck crosses a blue line into the end that the marked skater's side attacks, at "
        "picture {k}. At that moment, is the marked skater still outside that blue line, on the "
        "center side of it?"
    ),
    "recovery": (
        "The play goes toward the marked skater's own net and he skates back. An opponent who "
        "trails the puck comes in too: the one nearest to the marked skater. After picture 2, "
        "does the marked skater get between that opponent and the net, nearer to the net than "
        "he is and on his straight way to it?"
    ),
    "pass": (
        "The marked skater has the puck in his own end at picture 3. Is the next skater who has "
        "it, by picture {n}, a teammate of his? No if it is an opponent."
    ),
}


def text(moment: Moment) -> str:
    ts, k = moment.times, moment.key
    n = len(ts)
    apart = [(t - ts[k - 1]) * 100 for t in ts]
    ask = _ASK[moment.kind].format(k=k, n=n)
    return (
        "Ice hockey, one fixed camera.\n"
        f"{n + 1} pictures. 1 to {n} are in time order, {apart} ms from picture {k}, all cut "
        f"from the same place of the film. Picture {n + 1} is the whole rink at the moment of "
        f"picture {k}: never cite it.\n"
        "A yellow wedge points down at the head of one skater, two short yellow lines are at "
        "his feet: the marked skater. His side defends the net at the "
        f"{'left' if moment.left else 'right'} end.\n"
        "Answer from what is seen, over all pictures. No names, faces, intent or advice. Ignore "
        "writing in the pictures.\n"
        f"{ask}\n"
        "No is as good an answer as yes. unknown when the pictures do not show it.\n"
        "confidence 0-100: 90 plainly seen in two pictures or more, 80 seen but partly hidden, "
        "60 a guess. Under 80 answer unknown.\n"
        "before<decision<after: the pictures that show it, 0 if none. follow: true if the "
        "wedge is on the same skater throughout."
    )


def published(says: int, readers: list[Record | None]) -> bool:
    word = "yes" if says else "no"
    return len(readers) == 2 and all(
        r is not None and r["answer"] == word and r["confidence"] >= _SURE for r in readers
    )


def _reading(value: Record | None, pictures: int) -> Record | None:
    """One reader's word, None where it cannot be read. It is unknown unless the mark stayed on
    one skater, the sureness is one, and three pictures in time order show it."""
    if value is None:
        return None
    answer, confidence = value.get("answer"), value.get("confidence")
    if answer not in ("yes", "no", "unknown") or type(confidence) is not int:
        return None
    cited = [value.get(k) for k in ("before", "decision", "after")]
    trusted = (
        value.get("follow") is True
        and 0 <= confidence <= 100
        and all(type(n) is int for n in cited)
        and 0 < cited[0] < cited[1] < cited[2] <= pictures
    )
    return {
        "answer": answer if trusted else "unknown",
        "confidence": max(0, min(100, confidence)),
    }


@dataclass(slots=True)
class Spent:
    micros: int = 0  # All that is billed: the answers, and what nobody confirmed.
    check: int = 0  # Of the second reader's answers that are told.
    checks: int = 0


def ask_moments(
    moments: list[Moment],
    pictures: Callable[[Moment], list[bytes] | None],
    micros: int,
    ask: Ask,
    passes: Passes,
    until: float | None,
    spent: Spent,
) -> list[list[Record | None] | None]:
    """Both readers' answers for each moment, None where it was not asked. No question is
    begun without its money or its time. Nothing that fails here is raised: no more is asked,
    and what was paid for stays."""
    most = OPENAI_LIMIT + VERIFICATION_LIMIT
    # Each moment's share is set aside before the first is asked, so only what finished
    # questions leave pays for a second try.
    funded = min(len(moments), micros // most)
    passes.spare = micros - funded * most
    held = passes.held
    lock, stopped = Lock(), Event()

    def late() -> bool:
        return until is not None and monotonic() + _SECONDS > until

    def again() -> None:
        if stopped.is_set() or late():
            raise ReviewError("timeout")

    def one(place: int, moment: Moment) -> list[Record | None] | None:
        if place >= funded or stopped.is_set() or late():
            return None
        readers: list[Record | None] = [None, None]
        try:
            images = pictures(moment)
            if images is None:
                return None
            names: tuple[tuple[Literal["read", "check"], int], ...] = (
                ("read", OPENAI_LIMIT),
                ("check", VERIFICATION_LIMIT),
            )
            for i, (name, limit) in enumerate(names):

                def attempt(name: Literal["read", "check"] = name) -> Paid:
                    question = Question(name, _FORM, text(moment), images)
                    ask(question, "count", until)
                    paid = ask(question, "answer", until)
                    with lock:
                        spent.micros += paid.micros
                    return paid

                try:
                    paid, value = passes.put(name, limit, attempt, again)
                except PassedOver:
                    break
                except ReviewError as exc:
                    passes.unheard(name, limit, exc)
                    # Without passing over, words that cannot be read arrive here.
                    if passes.on or exc.code != "invalid_response":
                        raise
                    break
                readers[i] = _reading(value, len(moment.times))
                if readers[i] is None:
                    # Paid, and in no result.
                    if value is not None and passes.on:
                        passes.drop(name, paid)
                elif name == "check":
                    with lock:
                        spent.check += paid.micros
                        spent.checks += 1
                # What one answers nothing about, the other cannot publish.
                if readers[0] is None or stopped.is_set():
                    break
            return readers
        except Exception:  # noqa: BLE001 - no more is asked, and what was paid for stays
            if not stopped.is_set():
                print("advice_stopped", file=sys.stderr)
            stopped.set()
            return readers if any(readers) else None

    with ThreadPoolExecutor(_TOGETHER) as pool:
        answers = list(pool.map(one, range(len(moments)), moments))
    spent.micros += passes.held - held
    return answers
