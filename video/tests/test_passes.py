"""A failed question costs one play or one look, and its money is told to the last."""

from __future__ import annotations

import threading
import unittest
from collections import Counter
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from unittest.mock import patch

from processor.media import Usage
from processor.screening import Screening
from reviewer.contract import PassedOver, Record, ReviewError
from reviewer.passes import Passes
from reviewer.providers import OPENAI_LIMIT, VERIFICATION_LIMIT, Paid, Question, Step
from test_read_together import CHECK, NOTHING, READ, SEEN, Desk, Plays
from test_reviewer import PAIR_LIMIT
from test_screening import order, picture
from vision.selection import ScreenHint

MOST = {"read": OPENAI_LIMIT, "check": VERIFICATION_LIMIT, "action": 1_500, "wide": 1_500}
Which = tuple[int, str, int]  # The play, the question and which attempt at it.


class Ledger:
    """What the app would know: paid with a receipt, held without one."""

    def __init__(self, faults: dict[Which, str]):
        self.faults = faults
        self.lock = threading.Lock()
        self.tries: Counter[tuple[int, str]] = Counter()
        self.numbers: set[int] = set()
        self.paid = self.held = 0

    def fault(self, play: int, question: Question, step: Step, price: int) -> Paid | None:
        with self.lock:
            key = (play, question.name)
            if step == "count":
                self.tries[key] += 1
                assert self.tries[key] <= 2, key
            kind = self.faults.get((*key, self.tries[key]))
            if kind == "refused" and step == "count":
                raise ReviewError("preflight_failed")
            if step == "count" or kind is None:
                self.paid += price if step == "answer" else 0
                return None
            if kind in ("silent", "empty", "broken"):
                self.paid += price
                return Paid(price, {"silent": None, "empty": "", "broken": "{"}[kind])
            self.held += MOST[question.name] if kind != "preflight_failed" else 0
            raise ReviewError(kind, uncertain=kind != "preflight_failed")


class PassedPlays(Plays):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(patch("reviewer.PAUSE", 0))
        self.passes = Passes(on=True)
        # As a film whose search left something.
        self.spare: Record = {"openaiMicros": 10**6}

    def ask(self, desk: Desk, ledger: Ledger) -> Any:
        def ask(question: Question, step: Step, until: float | None) -> Paid:
            play = desk.numbers[question.pictures[0]]
            price = READ if question.name == "read" else CHECK
            if paid := ledger.fault(play, question, step, price):
                return paid
            desk.questions.pop((play, question.name, step), None)
            return desk(question, step, until)

        return ask

    def outcome(self, faults: dict[Which, str], count: int = 4) -> tuple[Record, Ledger]:
        desk, ledger = self.desk(*[(SEEN, SEEN)] * count), Ledger(faults)
        result = self.review(self.ask(desk, ledger), passes=self.passes, **self.spare)
        self.assertEqual(result["openaiMicros"], ledger.paid + ledger.held)
        self.assertEqual(self.passes.held, ledger.held)
        self.assertLessEqual(result["openaiMicros"], self.spare["openaiMicros"])
        return result, ledger

    def test_a_review_without_a_failure_is_the_same(self) -> None:
        words = [(SEEN, SEEN), (NOTHING, None), (SEEN, NOTHING)]
        without = self.review(self.desk(*words))
        self.assertEqual(self.review(self.desk(*words), passes=self.passes), without)
        self.assertEqual(self.passes.receipt(), {})

    def test_the_second_answer_counts(self) -> None:
        whole = self.review(self.desk(*[(SEEN, SEEN)] * 4))
        for name in ("read", "check"):
            for kind, micros, held in (
                ("refused", 0, 0),
                ("preflight_failed", 0, 0),
                ("empty", READ if name == "read" else CHECK, 0),
                ("broken", READ if name == "read" else CHECK, 0),
                ("unknown_debit", MOST[name], MOST[name]),
            ):
                with self.subTest(name=name, kind=kind):
                    self.passes = Passes(on=True)
                    result, _ = self.outcome({(1, name, 1): kind})
                    self.assertEqual(
                        result, {**whole, "openaiMicros": whole["openaiMicros"] + micros}
                    )
                    receipt = self.passes.receipt()
                    self.assertEqual(bool(receipt), micros > 0)
                    if receipt:
                        passed = receipt["passedOver"]
                        self.assertEqual((passed["plays"], passed["lost"][name]), (0, 1))
                        self.assertEqual((passed["micros"], passed["heldMicros"]), (micros, held))

    def test_a_play_that_fails_twice_is_passed_over_alone(self) -> None:
        whole = self.review(self.desk(*[(SEEN, SEEN)] * 4))
        for name, first, second in (
            ("read", "refused", "refused"),
            ("read", "unknown_debit", "unknown_debit"),
            ("check", "empty", "unknown_debit"),
        ):
            with self.subTest(name=name, first=first):
                self.passes = Passes(on=True)
                result, ledger = self.outcome({(1, name, 1): first, (1, name, 2): second})
                for key in ("clips", "answers", "measurements"):
                    self.assertEqual(result[key], whole[key][:1] + whole[key][2:])
                self.assertEqual((result["reviewed"], result["offered"]), (3, 4))
                self.assertNotIn("crossChecks", result)
                self.assertEqual(result["verificationMicros"], 3 * CHECK)
                passed = self.passes.receipt()["passedOver"]
                self.assertEqual(passed["plays"], 1)
                self.assertEqual(passed["heldMicros"], ledger.held)
                # The good read of a play without a check is in no result either.
                lost = {"refused": 0, "unknown_debit": 2, "empty": 1}[first]
                self.assertEqual(passed["lost"]["read"], lost)
                self.assertEqual(result["openaiMicros"], 3 * (READ + CHECK) + passed["micros"])

    def test_without_money_or_time_there_is_no_second_question(self) -> None:
        self.spare = {"openaiMicros": 4 * PAIR_LIMIT}
        with patch("reviewer.TOGETHER", 1):
            result, ledger = self.outcome({(0, "read", 1): "unknown_debit"})
        self.assertEqual((result["reviewed"], ledger.tries[(0, "read")]), (3, 1))
        self.passes = Passes(on=True)
        desk, ledger = self.desk(*[(SEEN, SEEN)] * 3), Ledger({(1, "read", 1): "refused"})
        with (
            patch("reviewer.PAUSE", 10),
            patch("reviewer.monotonic", return_value=1000.0),
        ):
            result = self.review(self.ask(desk, ledger), passes=self.passes, reviewUntil=1200.0)
        self.assertEqual((result["reviewed"], ledger.tries[(1, "read")]), (2, 1))

    def test_what_is_no_fault_of_one_question_ends_the_review(self) -> None:
        for kind in ("key_refused", "credit_spent", "usage_exceeded", "insufficient_budget"):
            with self.subTest(kind=kind):
                desk, ledger = self.desk(*[(SEEN, SEEN)] * 4), Ledger({(0, "read", 1): kind})
                self.stopped = threading.Event()
                self.fails(self.ask(desk, ledger), kind, True, passes=Passes(on=True))
                self.assertEqual(ledger.tries[(0, "read")], 1)

    def test_a_dead_provider_ends_the_review(self) -> None:
        faults = {(i, "read", n): "refused" for i in range(30) for n in (1, 2)}
        desk, ledger = self.desk(*[(SEEN, SEEN)] * 30), Ledger(faults)
        self.fails(self.ask(desk, ledger), "preflight_failed", False, passes=self.passes)
        self.assertLess(sum(ledger.tries.values()), 10 + 6)

    def test_one_failure_in_ten_is_the_most(self) -> None:
        passes = Passes(on=True)
        for n in range(1, 21):
            failure = ReviewError("preflight_failed")
            paid = [failure, Paid(1, "{}")] if n in (5, 12) else [Paid(1, "{}")]
            passes.put("read", 9, _each(paid), lambda: None)
        with self.assertRaises(ReviewError):
            passes.put("read", 9, _each([ReviewError("preflight_failed")]), lambda: None)

    def test_good_looks_do_not_hide_failed_plays(self) -> None:
        passes = Passes(on=True)
        for _ in range(200):
            passes.put("wide", 9, _each([Paid(1, "{}")]), lambda: None)
        for n in range(19):
            passes.put("read", 9, _each([Paid(1, "{}")]), lambda: None)
        for ends in (PassedOver, ReviewError):
            with self.assertRaises(ends):
                passes.put("read", 9, _each([ReviewError("preflight_failed")] * 2), lambda: None)

    def test_a_review_that_read_less_than_half_has_failed(self) -> None:
        for lost in (2, 3):
            with self.subTest(lost=lost):
                self.passes = Passes(on=True)
                faults: dict[Which, str] = {(i, "read", 1): "silent" for i in range(lost)}
                if lost == 2:
                    result, _ = self.outcome(faults)
                    self.assertEqual((result["reviewed"], result["offered"]), (2, 4))
                    continue
                desk, ledger = self.desk(*[(SEEN, SEEN)] * 4), Ledger(faults)
                failure = self.fails(
                    self.ask(desk, ledger), "invalid_response", False, passes=self.passes
                )
                self.assertEqual(failure.openaiMicros, ledger.paid)
                self.assertGreater(ledger.paid, 3 * READ)

    def test_a_paid_answer_without_a_word_is_not_asked_again(self) -> None:
        for name in ("read", "check"):
            with self.subTest(name=name):
                self.passes = Passes(on=True)
                result, ledger = self.outcome({(1, name, 1): "silent"})
                self.assertEqual((result["reviewed"], ledger.tries[(1, name)]), (3, 1))
                passed = self.passes.receipt()["passedOver"]
                self.assertEqual((passed["plays"], passed["lost"][name]), (1, 1))
                self.assertEqual(result["openaiMicros"], 3 * (READ + CHECK) + passed["micros"])
        passes = Passes(on=True)
        for _ in range(30):
            with self.assertRaises(PassedOver):
                passes.put("read", 9, _each([Paid(1)]), lambda: None)

    def test_when_no_play_was_answered_the_review_failed(self) -> None:
        desk = self.desk((SEEN, SEEN))
        ledger = Ledger({(0, "read", 1): "refused", (0, "read", 2): "refused"})
        self.fails(self.ask(desk, ledger), "preflight_failed", False, passes=self.passes)


def _each(answers: list[Any]) -> Callable[[], Paid]:
    rest = iter(answers)

    def attempt() -> Paid:
        answer = next(rest)
        if isinstance(answer, ReviewError):
            raise answer
        return answer

    return attempt


class Looks(unittest.TestCase):
    def search(
        self, faults: dict[Which, str], on: bool = True
    ) -> tuple[Usage, Ledger, list[dict[int, ScreenHint]]]:
        usage, ledger = Usage(passes=Passes(on=on, spare=3_000)), Ledger(faults)
        group = tuple((picture(i),) for i in range(3))

        def ask(question: Question, step: Step, until: float | None) -> Paid:
            at = int(question.text.split("@")[1].split()[0])
            paid = ledger.fault(at // 8_000, question, step, 7)
            return paid or Paid(7 if step == "answer" else 0, "{}")

        with (
            TemporaryDirectory() as folder,
            ThreadPoolExecutor(3) as pool,
            patch("reviewer.screen_providers.PAUSE", 0),
            patch("reviewer.screen_providers._picture", side_effect=lambda image: image),
        ):
            screen = Screening(Path(folder), order(), usage, None, lambda: None, ask=ask)
            self.addCleanup(screen.frames.close)
            return usage, ledger, screen._run(pool, group)

    def test_a_look_that_fails_twice_has_no_vote(self) -> None:
        usage, ledger, chunks = self.search(
            {(1, "wide", 1): "unknown_debit", (1, "wide", 2): "empty", (2, "action", 1): "refused"}
        )
        self.assertEqual([list(c) for c in chunks], [[0], [1], [2]])
        self.assertEqual(usage.openai, ledger.paid + ledger.held)
        self.assertEqual(usage.openai - usage.passes.micros, 5 * 7)
        self.assertFalse(usage.uncertain)
        self.assertEqual(
            usage.passes.receipt()["passedOver"],
            {
                "plays": 0,
                "action": 0,
                "wide": 1,
                "lost": {"action": 0, "wide": 2, "read": 0, "check": 0},
                "micros": 1_507,
                "heldMicros": 1_500,
            },
        )

    def test_an_app_from_before_sees_the_search_fail(self) -> None:
        with self.assertRaisesRegex(ReviewError, "preflight_failed"):
            self.search({(1, "wide", 1): "refused"}, on=False)
