"""Several plays read at once: the same answers, the same money and nothing left behind."""

from __future__ import annotations

import threading
import unittest
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from typing import Any
from unittest.mock import patch

from processor.asks import Asks, packed
from reviewer import review
from reviewer.contract import Record, ReviewError
from reviewer.frames import _jpeg
from reviewer.packet import encode
from reviewer.providers import (
    HAND_BYTES,
    OPENAI_LIMIT,
    TOGETHER,
    VERIFICATION_LIMIT,
    Paid,
    Question,
    Step,
)
from test_control import fixture
from test_reviewer import PAIR_LIMIT, jpeg, read, vote

READ, CHECK = 3_000, 1_500
SEEN, NOTHING = vote(read()), vote()
Asked = tuple[int, str, str]


class Desk:
    """Stands in for the app: holds the money as the app does and answers when it is told to."""

    def __init__(self, words: list[tuple[Record | None, Record | None]], budget: int):
        self.words, self.budget = words, budget
        self.lock = threading.Condition()
        self.numbers: dict[bytes, int] = {}
        self.log: list[Asked] = []
        self.questions: dict[Asked, tuple[bytes, str, list[bytes]]] = {}
        self.open: dict[Asked, int] = {}
        self.ends: dict[Asked, float | None] = {}
        self.most = self.bytes = self.paid = self.held = 0
        self.before: Callable[[Asked], None] = lambda me: None
        self.price: Callable[[Asked], int] = lambda me: READ if me[1] == "read" else CHECK

    def until(self, true: Callable[[], bool]) -> None:
        with self.lock:
            assert self.lock.wait_for(true, 30), (self.open, self.log)

    def __call__(self, question: Question, step: Step, until: float | None) -> Paid:
        me = (self.numbers[question.pictures[0]], question.name, step)
        limit = OPENAI_LIMIT if question.name == "read" else VERIFICATION_LIMIT
        with self.lock:
            assert me not in self.questions, me
            self.log.append(me)
            self.ends[me] = until
            self.questions[me] = (encode(question.form), question.text, question.pictures)
            self.open[me] = len(packed(question, step))
            self.most = max(self.most, len(self.open))
            self.bytes = max(self.bytes, sum(self.open.values()))
            if step == "answer":
                self.held += limit
                assert self.paid + self.held <= self.budget
            self.lock.notify_all()
        try:
            self.before(me)
            if step == "count":
                return Paid()
            words = self.words[me[0]][question.name == "check"]
            with self.lock:
                self.held -= limit
                self.paid += self.price(me)
            return Paid(self.price(me), None if words is None else encode(words).decode())
        finally:
            with self.lock:
                del self.open[me]
                self.lock.notify_all()


class Plays(unittest.TestCase):
    def setUp(self) -> None:
        self.video = fixture(self)
        self.stopped = threading.Event()

    def desk(self, *words: tuple[Record | None, Record | None]) -> Desk:
        desk = Desk(list(words), len(words) * PAIR_LIMIT)
        self.clips: list[Record] = []
        for i in range(len(words)):
            clip = deepcopy(self.video.clip)
            clip["id"] = f"play-{i}"
            for k, row in enumerate(clip["frames"]):
                row["path"] = f"play-{i}-{k}.jpg"
                picture = jpeg(k, 160 + 16 * i, 160)
                (self.video.root / row["path"]).write_bytes(picture)
                desk.numbers[_jpeg(picture, 0).jpeg] = i
            self.clips.append(clip)
        return desk

    def review(self, desk: Any, **options: object) -> Record:
        count = len(self.clips)
        with patch("reviewer.Event", return_value=self.stopped):
            return review(
                self.clips,
                self.video.root,
                {
                    **self.video.options,
                    "maxClips": count,
                    "openaiMicros": count * PAIR_LIMIT,
                    "keepAnswers": True,
                    "measureReview": True,
                    **options,
                },
                ask=desk,
            )

    def fails(self, desk: Any, code: str, uncertain: bool, **options: object) -> ReviewError:
        with self.assertRaises(ReviewError) as caught:
            self.review(desk, **options)
        self.assertEqual((caught.exception.code, caught.exception.uncertain), (code, uncertain))
        return caught.exception


class Together(Plays):
    def six_out(self, desk: Desk, step: str = "answer") -> None:
        desk.until(lambda: sum(me[1:] == ("read", step) for me in desk.log) >= TOGETHER)

    def test_the_order_of_the_answers_changes_nothing(self) -> None:
        words: list[tuple[Record | None, Record | None]] = [
            (SEEN, SEEN),
            (NOTHING, None),
            (SEEN, NOTHING),
            (None, None),
            (SEEN, None),
            *[(SEEN, SEEN)] * 5,
        ]
        with patch("reviewer.TOGETHER", 1):
            alone = self.desk(*words)
            expected = self.review(alone)
        self.assertEqual((alone.most, expected["reviewed"]), (1, 10))
        self.assertEqual({a["outcome"] for a in expected["answers"]} >= {"agreed", "no-answer"}, 1)
        desk = self.desk(*words)
        last = {i: "check" if a is SEEN else "read" for i, (a, _) in enumerate(words)}
        ended: set[int] = set()

        def before(me: Asked) -> None:
            # The play begun last is always answered first.
            desk.until(
                lambda: (
                    len(desk.open) == min(TOGETHER, len(words) - len(ended))
                    and me == max(desk.open)
                )
            )
            if me[1:] == (last[me[0]], "answer"):
                ended.add(me[0])

        desk.before = before
        self.assertEqual(self.review(desk), expected)
        self.assertEqual(desk.most, TOGETHER)
        self.assertNotEqual(desk.log, alone.log)
        # A question does not depend on the plays beside it.
        self.assertEqual(desk.questions, alone.questions)
        self.assertEqual((desk.paid, desk.held), (alone.paid, 0))
        self.assertEqual(expected["openaiMicros"], desk.paid)

    def test_a_play_is_read_as_soon_as_it_is_cut(self) -> None:
        desk = self.desk(*[(SEEN, SEEN)] * 4)
        names = [clip["id"] for clip in self.clips[:4]]
        answered = threading.Event()

        def cut(clip: Record) -> bool:
            if clip["id"] == names[1]:
                self.assertTrue(answered.wait(30))
            return bool(clip["id"] != names[2])  # Left out by the size limit.

        def before(me: Asked) -> None:
            if me == (0, "check", "answer"):
                answered.set()

        desk.before = before
        result = self.review(desk, cut=cut)
        self.assertEqual([a["clip"] for a in result["answers"]], [names[0], names[1], names[3]])
        self.assertEqual(result["openaiMicros"], 3 * (READ + CHECK))

    def test_a_check_does_not_wait_for_the_other_plays(self) -> None:
        desk = self.desk(*[(SEEN, SEEN)] * 8)
        checked = threading.Event()

        def before(me: Asked) -> None:
            if me[1:] == ("read", "answer"):
                self.six_out(desk)
                if me[0] != 2:
                    self.assertTrue(checked.wait(30))
            if me == (2, "check", "answer"):
                checked.set()

        desk.before = before
        self.assertEqual(self.review(desk)["reviewed"], 8)
        self.assertEqual(desk.most, TOGETHER)

    def test_a_dearer_answer_ends_the_job_with_the_others_counted(self) -> None:
        desk = self.desk(*[(SEEN, SEEN)] * 9)

        def before(me: Asked) -> None:
            if me[1:] == ("read", "answer"):
                self.six_out(desk)
                if me[0]:
                    self.assertTrue(self.stopped.wait(30))

        desk.before = before
        desk.price = lambda me: VERIFICATION_LIMIT + 1 if me[1] == "check" else READ
        error = self.fails(desk, "usage_exceeded", True)
        self.assertEqual(error.openaiMicros, 6 * READ + VERIFICATION_LIMIT + 1)
        self.assertEqual(error.verificationMicros, VERIFICATION_LIMIT + 1)
        self.assertEqual(
            [me for me in desk.log if me[1] == "check"],
            [(0, "check", "count"), (0, "check", "answer")],
        )
        self.assertEqual(len({me[0] for me in desk.log}), TOGETHER)

    def test_a_refusal_never_hides_an_unknown_debit(self) -> None:
        desk = self.desk(*[(SEEN, SEEN)] * 9)

        def before(me: Asked) -> None:
            if me[2] == "answer":
                self.six_out(desk)
                if me[0] == 3:
                    raise ReviewError("insufficient_budget")
                self.assertTrue(self.stopped.wait(30))
                if me[0] == 1:
                    raise ReviewError("unknown_debit", uncertain=True)

        desk.before = before
        error = self.fails(desk, "unknown_debit", True)
        self.assertEqual((error.openaiMicros, error.verificationMicros), (4 * READ, 0))
        # Six counts and six answers: nothing after the first failure.
        self.assertEqual(len(desk.log), 2 * TOGETHER)

    def test_too_many_requests_for_all_that_are_under_way(self) -> None:
        for step, code in (("count", "preflight_failed"), ("answer", "unknown_debit")):
            self.stopped.clear()
            desk = self.desk(*[(SEEN, SEEN)] * 9)

            def before(me: Asked, desk: Desk = desk, step: str = step, code: str = code) -> None:
                if me[2] == step:
                    self.six_out(desk, step)
                    raise ReviewError(code, uncertain=step == "answer")

            desk.before = before
            with self.subTest(step=step):
                error = self.fails(desk, code, step == "answer")
                self.assertEqual(error.openaiMicros, 0)
                self.assertEqual([me[2] for me in desk.log].count(step), TOGETHER)

    def test_a_bad_picture_lets_the_plays_under_way_end(self) -> None:
        desk = self.desk(*[(SEEN, SEEN)] * 4)
        (self.video.root / "play-2-1.jpg").unlink()
        desk.before = lambda me: self.assertTrue(me[2] == "count" or self.stopped.wait(30))
        error = self.fails(desk, "invalid_frame", False)
        self.assertEqual(error.openaiMicros, desk.paid)
        self.assertLessEqual({me[:2] for me in desk.log}, {(0, "read"), (1, "read")})

    def test_a_cancelled_job_leaves_no_question_and_no_thread(self) -> None:
        self.desk(*[(SEEN, SEEN)] * 9)
        threads = set(threading.enumerate())
        asks = Asks(threading.Condition())
        asks.running = True
        with ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.fails, asks, "unknown_debit", True)
            taken = [asks.take("0" * 36)[0] for _ in range(TOGETHER)]
            self.assertEqual(taken, [200] * TOGETHER)
            # Half are counted and have left to be answered.
            for number in range(1, 4):
                self.assertEqual(asks.answer({"id": number, "step": "count", "tokens": 9}), 204)
                self.assertEqual(asks.take("0" * 36)[0], 200)
            with asks.lock:
                asks.close()
                asks.lock.notify_all()
            self.assertEqual(pending.result(timeout=30).openaiMicros, 0)
        self.assertEqual(asks._open, {})
        self.assertLessEqual(set(threading.enumerate()), threads)

    def test_time_ends_with_the_first_plays_all_reviewed(self) -> None:
        desk = self.desk(*[(NOTHING, None)] * 10)
        now = [0]

        def before(me: Asked) -> None:
            if me[2] == "answer":
                self.six_out(desk)
                now[0] = 806  # Too late for another pair, by one second.

        desk.before = before
        with patch("reviewer.monotonic", lambda: now[0]):
            result = self.review(desk, reviewUntil=1000)
        self.assertEqual([a["clip"] for a in result["answers"]], [f"play-{i}" for i in range(6)])
        self.assertEqual((result["reviewed"], result["offered"]), (6, 10))
        # Those that the size limit left out were never offered.
        now[0] = 0
        desk = self.desk(*[(NOTHING, None)] * 10)
        desk.before = before
        with patch("reviewer.monotonic", lambda: now[0]):
            result = self.review(
                desk, reviewUntil=1000, cut=lambda clip: clip["id"] not in ("play-8", "play-9")
            )
        self.assertEqual((result["reviewed"], result["offered"]), (6, 8))

    def test_a_play_under_way_counts_as_kept_until_it_is_read(self) -> None:
        words = [(SEEN, SEEN), (NOTHING, None), (NOTHING, None), *[(SEEN, SEEN)] * 5]
        until = {"scoutUntil": lambda retained, current: 197 - len(retained)}
        with patch("reviewer.monotonic", lambda: 0):
            with patch("reviewer.TOGETHER", 1):
                expected = self.review(self.desk(*words), **until)
            desk = self.desk(*words)
            self.assertEqual(self.review(desk, **until), expected)
        self.assertEqual((expected["reviewed"], expected["offered"]), (5, 8))
        self.assertLessEqual(desk.most, 3)

    def test_a_play_under_way_leaves_the_time_a_later_one_needs(self) -> None:
        desk = self.desk(*[(SEEN, SEEN)] * 3)
        desk.before = lambda me: desk.until(lambda: len({n for n, *_ in desk.log}) == 3)
        until = {"scoutUntil": lambda retained, current: 1000 - 40 * len(retained)}
        with patch("reviewer.monotonic", lambda: 0):
            self.review(desk, **until)
        later = {end for me, end in desk.ends.items() if me[1:] != ("read", "count")}
        self.assertEqual((later, len(desk.ends)), ({920}, 12))

    def test_the_questions_under_way_fit_in_the_apps_hand(self) -> None:
        desk = self.desk(*[(SEEN, SEEN)] * 6)
        desk.before = lambda me: self.six_out(desk, "count")
        self.review(desk)
        self.assertLessEqual(desk.bytes, HAND_BYTES)
        hand = desk.bytes // 2
        desk = self.desk(*[(SEEN, SEEN)] * 6)
        first = {(0, "read", "count"), (1, "read", "count")}
        desk.before = lambda me: desk.until(lambda: me[0] > 1 or first <= {*desk.log})
        with patch("reviewer.HAND_BYTES", hand):
            self.assertEqual(self.review(desk)["reviewed"], 6)
        self.assertEqual(desk.most, 2)
        self.assertLessEqual(desk.bytes, hand)


if __name__ == "__main__":
    unittest.main()
