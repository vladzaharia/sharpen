"""Offline cancellation and charging at the boundaries between provider calls."""

from __future__ import annotations

from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from typing import Any
from unittest import TestCase
from unittest.mock import Mock, patch

import reviewer
from reviewer.contract import Record, ReviewError
from reviewer.providers import OPENAI
from reviewer.screen_providers import INPUT_LIMIT, ScreenGate, screening_pair
from test_processor import answer
from test_reviewer import jpeg
from test_screen_clock import PAIR, candidate, screened
from test_screen_providers import COUNT_A, COUNT_B, PROMPT, SCHEMA, request_key


class ScreenDeadlineTests(TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("network")))

    def test_failed_count_stops_sibling_while_other_count_is_pending(self) -> None:
        for failure in ("preflight_failed", "packet_limit"):
            with self.subTest(failure=failure):
                self.check_count_failure(failure)

    def check_count_failure(self, failure: str) -> None:
        gate = ScreenGate(None)
        release, finished = Event(), Event()
        paid: list[str] = []
        args = ([jpeg(0)], PROMPT, SCHEMA, screened("own", 1))

        def send(url: str, headers: dict[str, str], body: Record) -> Record:
            if url == OPENAI:
                paid.append(url)
            return {"input_tokens": 100}

        def failing(url: str, headers: dict[str, str], body: Record) -> Record:
            if request_key(url, body) == COUNT_A:
                release.wait(timeout=10)  # Deadlock guard if the counts become serial.
            if request_key(url, body) == COUNT_B:
                if failure == "preflight_failed":
                    raise OSError
                return {"input_tokens": INPUT_LIMIT + 1}
            return send(url, headers, body)

        # Only the failed count can finish while its peer is blocked. Wait for
        # its worker to finish validating the response before testing the gate.
        submit = ThreadPoolExecutor.submit

        def observe(pool: ThreadPoolExecutor, fn: Any, *a: Any, **kw: Any) -> Future[Any]:
            future = submit(pool, fn, *a, **kw)
            future.add_done_callback(lambda _: finished.set())
            return future

        with ThreadPoolExecutor(1) as jobs, patch.object(ThreadPoolExecutor, "submit", observe):
            pending = jobs.submit(screening_pair, *args, transport=failing, gate=gate)
            try:
                finished.wait()
                with self.assertRaises(ReviewError) as sibling:
                    screening_pair(*args, transport=send, gate=gate)
            finally:
                release.set()
            with self.assertRaises(ReviewError) as original:
                pending.result()
        self.assertEqual(paid, [])
        self.assertEqual(original.exception.code, failure)
        self.assertEqual(sibling.exception.code, "cancelled")
        for exc in (original.exception, sibling.exception):
            self.assertFalse(exc.uncertain)
            self.assertEqual((exc.openaiMicros, exc.wideMicros), (0, 0))

    def test_expired_before_preflight_costs_nothing(self) -> None:
        self.check_strong([], 0, 195)

    def test_deadline_after_preflight_stops_first_paid_call(self) -> None:
        self.check_strong(PAIR[:1], 0, 162)

    def test_deadline_after_first_reply_preserves_its_charge(self) -> None:
        self.check_strong(PAIR[:2], 3800, 98)
        self.check_strong(PAIR[:3], 3800, 65)

    def check_strong(self, expected: list[tuple[str, str]], cost: int, required: int) -> None:
        root = Path(self.enterContext(TemporaryDirectory()))
        clip = candidate(root, 10)
        send = Mock(wraps=answer)

        def now() -> float:
            return 195 - required + 0.000001 if send.call_count >= len(expected) else 0

        for level in ("own", "deep"):
            send.reset_mock()
            options = screened(level, 1, 60)
            if level == "own":
                options["reviewUntil"] = 195
            else:
                options["scoutUntil"] = lambda retained, current: 195

            with self.subTest(level=level, required=required), patch("reviewer.monotonic", now):
                with self.assertRaises(ReviewError) as caught:
                    reviewer.review([clip], root, options, transport=send)
                self.assertEqual(
                    [(c.args[0], c.args[2]["model"]) for c in send.call_args_list], expected
                )
                error = caught.exception
                self.assertEqual(error.code, "timeout")
                self.assertFalse(error.uncertain)
                self.assertEqual((error.openaiMicros, error.verificationMicros), (cost, 0))
