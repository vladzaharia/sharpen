"""The form the two programs share, and the questions waiting in the container."""

from __future__ import annotations

import base64
import json
import unittest
from concurrent.futures import Future, ThreadPoolExecutor
from threading import Condition
from typing import Any, Self
from unittest.mock import patch

from app import EXAMPLE, price
from processor import asks
from processor.asks import ANSWER_BYTES, SECONDS, Asks, packed
from reviewer.contract import Record, ReviewError
from reviewer.packet import INPUT_LIMIT, OUTPUT_LIMIT, _schema
from reviewer.providers import (
    CHECKER,
    HAND_BYTES,
    OPENAI_LIMIT,
    READER,
    TOGETHER,
    VERIFICATION_LIMIT,
    Paid,
    Question,
    said,
    unasked,
)
from reviewer.screen_providers import MAX_IMAGES, limits
from test_processor import Offline, request

READERS = [f"{i}" * 36 for i in range(3)]


def question(name: Any = "read", text: str = "What happened?") -> Question:
    return Question(name, None, text, [b"\xff\xd8\xff first", b"\xff\xd8\xff second"])


def header(data: bytes) -> Record:
    size = int.from_bytes(data[:4], "big")
    return json.loads(data[4 : 4 + size])


class SharedForm(unittest.TestCase):
    def test_the_question_is_the_bytes_of_the_shared_example(self) -> None:
        wire = EXAMPLE["question"]
        head = wire["header"]
        pictures = [base64.b64decode(p) for p in wire["pictures"]]
        asked = Question(head["question"], head["form"], wire["text"], pictures, head["id"])
        self.assertEqual(packed(asked, head["step"]), base64.b64decode(wire["bytes"]))

    def test_both_programs_name_the_same_forms(self) -> None:
        for row in EXAMPLE["forms"]:
            self.assertEqual(_schema(row["form"]), json.loads(row["schema"]))

    def test_models_limits_and_prices_are_the_apps(self) -> None:
        models, most, tokens = (EXAMPLE[k] for k in ("models", "limits", "tokens"))
        self.assertEqual((models["read"], models["check"]), (READER, CHECKER))
        self.assertEqual((most["read"], most["check"]), (OPENAI_LIMIT, VERIFICATION_LIMIT))
        self.assertEqual(tokens["read"], [INPUT_LIMIT, OUTPUT_LIMIT])
        for profile, both in most["screens"].items():
            self.assertEqual(limits(profile), tuple(both))
        self.assertEqual(EXAMPLE["pictures"]["wide"], MAX_IMAGES)
        for row in EXAMPLE["prices"]:
            self.assertEqual(price(row["model"], row["inputs"], row["outputs"]), row["micros"])

    def test_byte_limits_are_the_apps(self) -> None:
        caps = EXAMPLE["bytes"]
        self.assertEqual(TOGETHER, EXAMPLE["together"])
        self.assertEqual(
            (HAND_BYTES, asks.QUESTION_BYTES, asks.PICTURE_BYTES, asks.TEXT_BYTES),
            (caps["hand"], caps["question"], caps["picture"], caps["text"]),
        )
        # Every byte of an answer's words can become six in JSON.
        self.assertGreater(ANSWER_BYTES, 6 * caps["answer"] + 512)
        for big in (
            question(text="x" * (caps["text"] + 1)),
            Question("read", None, "", [b"x" * (caps["picture"] + 1)]),
            Question("read", None, "", [b"x" * caps["picture"]] * 4),
        ):
            with self.assertRaisesRegex(ReviewError, "^packet_limit$"):
                packed(big, "count")

    def test_every_example_answer_is_understood(self) -> None:
        for answer in EXAMPLE["answers"]:
            with self.subTest(answer=answer), Waiting() as waiting:
                pending = waiting.ask(question(), answer["step"])
                waiting.take()
                self.assertEqual(waiting.asks.answer({**answer, "id": 1}), 204)
                if "error" in answer:
                    error = pending.exception(timeout=10)
                    assert isinstance(error, ReviewError)
                    self.assertEqual(error.code, answer["error"])
                    self.assertEqual(error.uncertain, answer["step"] == "answer")
                else:
                    paid = Paid(answer.get("micros", 0), answer.get("text"))
                    self.assertEqual(pending.result(timeout=10), paid)


class Waiting:
    """Questions of a running job, each asked by its own thread."""

    def __init__(self) -> None:
        self.asks = Asks(Condition())
        self.asks.running = True
        self.pool = ThreadPoolExecutor(8)

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.stop()
        self.pool.shutdown()

    def stop(self) -> None:
        with self.asks.lock:
            self.asks.close()
            self.asks.lock.notify_all()

    def ask(self, q: Question, step: Any = "answer", until: float | None = None) -> Future[Paid]:
        return self.pool.submit(self.asks, q, step, until)

    def take(self, reader: str = READERS[0]) -> Record:
        code, data = self.asks.take(reader)
        assert code == 200, code
        return header(data)


class Clock:
    """Time that passes only while a question waits."""

    def __init__(self, asks: Asks, fetched: bool):
        self.now, self.asks, self.fetched = 1000.0, asks, fetched

    def __enter__(self) -> None:
        self.patches = [
            patch("processor.asks.monotonic", lambda: self.now),
            patch.object(self.asks.lock, "wait", self.wait),
        ]
        for p in self.patches:
            p.start()

    def __exit__(self, *_: object) -> None:
        for p in self.patches:
            p.stop()

    def wait(self, seconds: float) -> None:
        if self.fetched:
            self.fetched = False
            for row in self.asks._open.values():
                row.fetched = self.now
        else:
            self.now += seconds


class OpenQuestions(unittest.TestCase):
    def test_many_open_questions_reach_one_reader_once_each(self) -> None:
        with Waiting() as waiting:
            pending = [waiting.ask(question(text=str(i))) for i in range(6)]
            taken = [waiting.take()["id"] for _ in pending]
            self.assertCountEqual(taken, range(1, 7))
            with patch("processor.asks._HOLD", 0):
                self.assertEqual(waiting.asks.take(READERS[0]), (204, b""))
            for number in reversed(taken):
                body = {"id": number, "step": "answer", "micros": number, "text": "{}"}
                self.assertEqual(waiting.asks.answer(body), 204)
            self.assertCountEqual([p.result(timeout=10).micros for p in pending], taken)

    def test_a_last_search_is_out_whole_before_any_of_it_is_answered(self) -> None:
        # Paid questions beside one that was never fetched are money lost.
        still = b"\xff\xd8\xff" + bytes(80 * 1024)
        open_ = Asks(Condition())
        open_.running = True
        wide = Question("wide", None, "What?", [still] * 32)
        rows = [asks._Open(wide, "answer", len(packed(wide, "answer"))) for _ in range(6)]
        open_._open = dict(enumerate(rows, 1))
        with Clock(open_, False):
            for _ in rows:
                self.assertEqual(open_.take(READERS[0])[0], 200)
        self.assertEqual({row.fetched for row in rows}, {1000.0})

    def test_a_question_without_room_waits_unfetched(self) -> None:
        open_ = Asks(Condition())
        open_.running = True
        rows = [asks._Open(question(), "answer", size) for size in (8 << 20, 8 << 20, 100)]
        open_._open = dict(enumerate(rows, 1))
        with patch("processor.asks._HOLD", 0):
            codes = [open_.take(READERS[0])[0] for _ in rows]
            self.assertEqual((codes, rows[2].fetched), ([200, 200, 204], None))
            body = {"id": 1, "step": "answer", "micros": 5, "text": "{}"}
            self.assertEqual(open_.answer(body), 204)
            self.assertEqual(open_.take(READERS[0])[0], 200)

    def test_a_restarted_app_gets_the_open_questions_again(self) -> None:
        with Waiting() as waiting:
            pending = waiting.ask(question())
            first = waiting.take(READERS[0])
            self.assertEqual(waiting.take(READERS[1]), first)
            body = {"id": first["id"], "step": "answer", "micros": 5, "text": None}
            self.assertEqual(waiting.asks.answer(body), 204)
            self.assertEqual(pending.result(timeout=10), Paid(5, None))
            # The same answer brought twice changes nothing.
            self.assertEqual(waiting.asks.answer(body), 409)
            with patch("processor.asks._HOLD", 0):
                self.assertEqual(waiting.asks.take(READERS[2]), (204, b""))

    def test_a_question_keeps_its_number_for_its_second_step(self) -> None:
        with Waiting() as waiting:
            q = question()
            for step, body in (("count", {"tokens": 9}), ("answer", {"micros": 1, "text": "{}"})):
                pending = waiting.ask(q, step)
                taken = waiting.take()
                self.assertEqual((taken["id"], taken["step"]), (1, step))
                other = "answer" if step == "count" else "count"
                wrong: Record = {"id": 1, "step": other, "error": "timeout"}
                self.assertEqual(waiting.asks.answer(wrong), 409)
                self.assertEqual(waiting.asks.answer({"id": 1, "step": step, **body}), 204)
                pending.result(timeout=10)

    def test_a_question_is_waiting_the_moment_it_is_asked(self) -> None:
        with Waiting() as waiting:
            reader = waiting.pool.submit(waiting.take)
            waiting.ask(question())
            self.assertEqual(reader.result(timeout=8)["id"], 1)

    def test_an_answer_that_is_not_one_is_refused(self) -> None:
        with Waiting() as waiting:
            pending = waiting.ask(question())
            number = waiting.take()["id"]
            for bad in (
                {},
                {"tokens": 5},
                {"micros": 5},
                {"micros": 0, "text": "{}"},
                {"micros": True, "text": "{}"},
                {"micros": 46_001, "text": "{}"},
                {"micros": 5, "text": 5},
                {"micros": 5, "text": "{}", "more": 1},
                {"error": "Private detail"},
                {"error": "x" * 65},
            ):
                with self.subTest(bad=bad):
                    self.assertEqual(
                        waiting.asks.answer({"id": number, "step": "answer", **bad}), 400
                    )
            for number_ in (None, True, "1"):
                body = {"id": number_, "step": "answer", "micros": 5, "text": "{}"}
                self.assertEqual(waiting.asks.answer(body), 400)
            unknown: Record = {"id": 2, "step": "answer", "micros": 5, "text": "{}"}
            self.assertEqual(waiting.asks.answer(unknown), 409)
            self.assertFalse(pending.done())

    def test_only_a_question_that_left_can_have_cost_money(self) -> None:
        for fetched, step, code, uncertain, waited in (
            (False, "count", "preflight_failed", False, 200),
            (False, "answer", "timeout", False, 200),
            (True, "count", "preflight_failed", False, SECONDS["count"]),
            (True, "answer", "unknown_debit", True, SECONDS["answer"]),
        ):
            open_ = Asks(Condition())
            open_.running = True
            clock = Clock(open_, fetched)
            with (
                self.subTest(fetched=fetched, step=step),
                clock,
                self.assertRaisesRegex(ReviewError, f"^{code}$") as caught,
            ):
                open_(question(), step, None)
            self.assertEqual(caught.exception.uncertain, uncertain)
            self.assertEqual(clock.now, 1000 + waited)

    def test_a_question_nobody_fetched_is_withdrawn_before_its_deadline(self) -> None:
        open_ = Asks(Condition())
        open_.running = True
        clock = Clock(open_, False)
        with clock, self.assertRaisesRegex(ReviewError, "^timeout$"):
            open_(question(), "answer", 1100)
        self.assertEqual(clock.now, 1100 - SECONDS["answer"])

    def test_the_end_of_a_job_wakes_everyone(self) -> None:
        with Waiting() as waiting:
            sent = waiting.ask(question())
            waiting.take()
            waiting.stop()
            error = sent.exception(timeout=10)
            assert isinstance(error, ReviewError)
            self.assertEqual((error.code, error.uncertain), ("unknown_debit", True))
            self.assertEqual(waiting.asks.take(READERS[0]), (409, b""))
            with self.assertRaisesRegex(ReviewError, "^timeout$"):
                waiting.asks(question(), "answer", None)

    def test_words_that_are_not_an_object_are_invalid(self) -> None:
        self.assertIsNone(said(Paid(5, None)))
        self.assertEqual(said(Paid(5, '{"a":1}')), {"a": 1})
        for text in ("", "[]", "{", '{"a":1,"a":2}', '{"a":NaN}'):
            with self.assertRaisesRegex(ReviewError, "^invalid_response$"):
                said(Paid(5, text))


class AskedOverHTTP(Offline):
    def test_a_job_with_a_key_is_refused(self) -> None:
        with self.service() as api:
            api.run(request(openaiKey="fixture"))
            state = api.finish()
        self.assertEqual((state["error"], state["openaiMicros"]), ("invalid_job", 0))
        self.client.assert_not_called()

    def test_a_question_goes_out_and_its_answer_comes_back(self) -> None:
        with self.service() as api:
            status = api.status()
            self.assertEqual((status["protocol"], status["asks"]), (3, 1))
            path = "/ask?by=" + READERS[0]
            answer = {"id": 1, "step": "answer", "micros": 7, "text": "{}"}
            body = json.dumps(answer).encode()
            # Nothing is asked before a job runs.
            self.assertEqual(api.call("GET", path)[0], 409)
            self.assertEqual(api.call("POST", "/answer", body)[0], 409)
            open_ = api.server.asks
            open_.running = True
            with ThreadPoolExecutor(1) as pool:
                pending = pool.submit(open_, question(), "answer", None)
                code, data = api.call("GET", path)
                self.assertEqual((code, header(data)["id"]), (200, 1))
                self.assertEqual(api.call("POST", "/answer", body)[0], 204)
                self.assertEqual(pending.result(timeout=10), Paid(7, "{}"))
            for bad in ("/ask", "/ask?by=1", path + "&more=1"):
                self.assertEqual(api.call("GET", bad)[0], 404)

    def test_no_question_without_the_apps_word(self) -> None:
        with self.service() as api:
            self.assertEqual(api.call("GET", "/ask?by=" + READERS[0], auth="Bearer other")[0], 401)
            self.assertEqual(api.call("POST", "/answer", b"{}", auth="Bearer other")[0], 401)

    def test_a_review_without_an_app_costs_nothing(self) -> None:
        with self.assertRaisesRegex(ReviewError, "^preflight_failed$") as caught:
            unasked(question(), "count", None)
        self.assertFalse(caught.exception.uncertain)
