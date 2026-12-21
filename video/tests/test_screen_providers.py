"""Synthetic, metadata-bearing stills and offline routing receipts."""

from __future__ import annotations

import base64
import json
import unittest
from concurrent.futures import Future, ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier, Lock
from unittest.mock import patch

from test_reviewer import jpeg

from reviewer.contract import Record, ReviewError
from reviewer.frames import _jpeg
from reviewer.providers import ANTHROPIC, OPENAI, Transport
from reviewer.screen_providers import (
    INPUT_LIMIT,
    MAX_IMAGES,
    OUTPUT_LIMIT,
    PROVIDER_LIMIT,
    ScreenGate,
    screening_pair,
)

COUNT_A = OPENAI + "/input_tokens"
COUNT_B = ANTHROPIC + "/count_tokens"
PROMPT = ("Find the busiest cell.", "Track the opening lane.")
SCHEMA = {
    "type": "object",
    "properties": {"cell": {"type": "integer"}},
    "required": ["cell"],
    "additionalProperties": False,
}
Result = tuple[Record | None, Record | None, int, int]


class ScreenProviders(unittest.TestCase):
    def setUp(self) -> None:
        for method in ("create_connection", "getaddrinfo"):
            self.enterContext(patch("socket." + method, side_effect=AssertionError("network")))
        self.images = [jpeg(0, 448, 252), jpeg(1, 448, 224), jpeg(2, 1, 1)]
        self.options: Record = {
            "openaiKey": "fixture-one",
            "anthropicKey": "fixture-two",
            "openaiMicros": 1500,
            "anthropicMicros": 1500,
            "numbers": [{"person": "private-owner"}],
            "model": "ignored",
            "url": "ignored",
        }
        self.replies: dict[str, Record] = {
            COUNT_A: {"object": "response.input_tokens", "input_tokens": 2300},
            COUNT_B: {"input_tokens": 3141},
            OPENAI: {
                "model": "gpt-6-luna",
                "service_tier": "default",
                "status": "completed",
                "output": [
                    {"type": "reasoning"},
                    {
                        "type": "message",
                        "content": [{"type": "output_text", "text": '{"cell":1}'}],
                    },
                ],
                "usage": {
                    "input_tokens": 2301,
                    "output_tokens": 20,
                    "total_tokens": 2321,
                    "input_tokens_details": {"cached_tokens": 0, "cache_write_tokens": 0},
                },
            },
            ANTHROPIC: {
                "model": "claude-haiku-5-5",
                "stop_reason": "end_turn",
                "content": [{"type": "text", "text": '{"cell":2}'}],
                "usage": {
                    "service_tier": "standard",
                    "speed": "standard",
                    "inference_geo": "global",
                    "cache_creation_input_tokens": 0,
                    "cache_read_input_tokens": 0,
                    "cache_creation": {"ephemeral_5m_input_tokens": 0},
                    "input_tokens": 3140,
                    "output_tokens": 10,
                },
            },
        }
        self.calls: list[tuple[str, dict[str, str], Record]] = []
        self.lock = Lock()

    def send(self, url: str, headers: dict[str, str], body: Record) -> Record:
        with self.lock:
            self.calls.append((url, headers, deepcopy(body)))
        return self.replies[url]

    def pair(self, send: Transport | None = None) -> Result:
        return screening_pair(
            self.images, PROMPT, SCHEMA, self.options, transport=send or self.send
        )

    def check_calls(self, paid: bool = True) -> None:
        urls = [url for url, _, _ in self.calls]
        self.assertCountEqual(urls[:2], [COUNT_A, COUNT_B])
        self.assertCountEqual(urls[2:], [OPENAI, ANTHROPIC] if paid else [])
        self.calls.clear()

    def test_stop_before_preflight_or_between_count_and_generation(self) -> None:
        def gated(gate: ScreenGate, send: Transport) -> Result:
            return screening_pair(
                self.images, PROMPT, SCHEMA, self.options, gate=gate, transport=send
            )

        gate = ScreenGate(135)
        with (
            patch("reviewer.screen_providers.monotonic", return_value=0.01),
            self.assertRaisesRegex(ReviewError, "timeout"),
        ):
            gated(gate, self.send)
        self.assertEqual(self.calls, [])
        with (
            patch("reviewer.screen_providers.monotonic", side_effect=[0, 65.01]),
            self.assertRaisesRegex(ReviewError, "timeout"),
        ):
            gated(gate, self.send)
        self.check_calls(False)
        with patch("reviewer.screen_providers.monotonic", side_effect=[0, 65]):
            self.assertEqual(gated(gate, self.send)[2:], (241, 319))
        self.check_calls()

        def signal(url: str, headers: dict[str, str], body: Record) -> Record:
            gate.stopped.set()
            return self.send(url, headers, body)

        gate = ScreenGate(None)
        with self.assertRaisesRegex(ReviewError, "cancelled"):
            gated(gate, signal)
        self.check_calls(False)
        with self.assertRaisesRegex(ReviewError, "cancelled"):
            gated(gate, self.send)
        self.assertEqual(self.calls, [])

    def test_a_failure_can_stop_siblings_already_counting_before_generation(self) -> None:
        gate = ScreenGate(None)
        counted = Barrier(3)

        def failing(url: str, headers: dict[str, str], body: Record) -> Record:
            receipt = self.send(url, headers, body)
            if url == OPENAI:
                counted.wait()
                raise OSError("lost reply")
            return receipt

        def held(url: str, headers: dict[str, str], body: Record) -> Record:
            receipt = self.send(url, headers, body)
            if url == COUNT_A:
                counted.wait()
                gate.stopped.wait()
            return receipt

        with ThreadPoolExecutor(max_workers=3) as pool:
            results = [
                pool.submit(
                    screening_pair,
                    self.images,
                    PROMPT,
                    SCHEMA,
                    self.options,
                    gate=gate,
                    transport=send,
                )
                for send in (failing, held, held)
            ]
            with self.assertRaisesRegex(ReviewError, "unknown_debit") as failure:
                results[0].result()
            self.assertTrue(failure.exception.uncertain)
            self.assertEqual(failure.exception.anthropicMicros, 319)
            for r in results[1:]:
                with self.assertRaisesRegex(ReviewError, "cancelled") as cancelled:
                    r.result()
                self.assertFalse(cancelled.exception.uncertain)
        self.assertCountEqual(
            [url for url, _, _ in self.calls], [COUNT_A, COUNT_B] * 3 + [OPENAI, ANTHROPIC]
        )

    def test_ordered_images_and_strict_formats_identical_to_both_counts(self) -> None:
        self.assertEqual(
            (MAX_IMAGES, INPUT_LIMIT, OUTPUT_LIMIT, PROVIDER_LIMIT), (32, 12_000, 600, 1500)
        )
        self.images += [jpeg(i % 8, 250 + i, 128) for i in range(29)]
        self.assertEqual(self.pair(), ({"cell": 1}, {"cell": 2}, 241, 319))
        bodies = {url: body for url, _, body in self.calls}
        for url, headers, body in self.calls:
            self.assertEqual(headers["Content-Type"], "application/json")
            if url in (COUNT_A, OPENAI):
                self.assertEqual(headers["Authorization"], "Bearer fixture-one")
                self.assertNotIn("x-api-key", headers)
            else:
                self.assertEqual(headers["x-api-key"], "fixture-two")
                self.assertEqual(headers["anthropic-version"], "2026-10-21")
                self.assertNotIn("Authorization", headers)
            self.assertNotRegex(
                json.dumps(body), "private-|fixture-|ignored|cache_control|breakpoint"
            )
        self.check_calls()
        self.assertEqual(
            bodies[OPENAI],
            dict(
                bodies[COUNT_A],
                store=False,
                max_output_tokens=600,
                service_tier="default",
                prompt_cache_options={"mode": "explicit"},
            ),
        )
        self.assertEqual(
            bodies[ANTHROPIC],
            dict(
                bodies[COUNT_B],
                max_tokens=600,
                service_tier="standard_only",
                speed="standard",
                inference_geo="global",
            ),
        )
        a, b = bodies[COUNT_A], bodies[COUNT_B]
        self.assertEqual(set(a), {"model", "input", "reasoning", "text"})
        self.assertEqual(set(b), {"model", "messages", "thinking", "output_config"})
        self.assertEqual((a["model"], b["model"]), ("gpt-6-luna", "claude-haiku-5-5"))
        self.assertEqual(a["reasoning"], {"effort": "none"})
        self.assertEqual(b["thinking"], {"type": "disabled"})
        fmt = {"type": "json_schema", "schema": SCHEMA}
        self.assertEqual(a["text"]["format"], dict(fmt, name="screen", strict=True))
        self.assertEqual(b["output_config"]["format"], fmt)
        first, second = a["input"][0]["content"], b["messages"][0]["content"]
        self.assertEqual(first[0], {"type": "input_text", "text": PROMPT[0]})
        self.assertEqual(second[0], {"type": "text", "text": PROMPT[1]})
        for raw, left, right in zip(self.images, first[1:], second[1:], strict=True):
            data = base64.b64encode(_jpeg(raw, 0).jpeg).decode("ascii")
            self.assertNotIn(b"private-", base64.b64decode(data))
            self.assertEqual(
                left,
                {
                    "type": "input_image",
                    "detail": "high",
                    "image_url": "data:image/jpeg;base64," + data,
                },
            )
            self.assertEqual(
                right,
                {
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": "image/jpeg",
                        "data": data,
                    },
                },
            )

    def test_action_camera_and_wide_field_keep_one_clock_on_count_and_generation(self) -> None:
        action = [jpeg(4, 672, 364), self.images[1], jpeg(6, 480, 270)]
        screening_pair(
            self.images, PROMPT, SCHEMA, self.options, action=action, transport=self.send
        )
        for url, _, body in self.calls:
            if url in (COUNT_A, OPENAI):
                left = body["input"][0]["content"]
                observed = [base64.b64decode(c["image_url"].split(",")[1]) for c in left[1:]]
                self.assertEqual(observed, [_jpeg(raw, 0).jpeg for raw in action])
            else:
                right = body["messages"][0]["content"]
                observed = [base64.b64decode(c["source"]["data"]) for c in right[1:]]
                self.assertEqual(observed, [_jpeg(raw, 0).jpeg for raw in self.images])
        self.check_calls()
        for invalid in [[], action[:-1], action * 2, [*action[:-1], b"invalid"]]:
            with self.assertRaises(ReviewError):
                screening_pair(
                    self.images,
                    PROMPT,
                    SCHEMA,
                    self.options,
                    action=invalid,
                    transport=self.send,
                )
        self.assertEqual(self.calls, [])

    def test_three_batches_can_each_overlap_both_counts_then_both_paid_calls(self) -> None:
        # A rendezvous checks actual overlap without measuring elapsed time.
        counts, generations = Barrier(6, timeout=10), Barrier(6, timeout=10)

        def run(batch: int) -> Result:
            done: set[str] = set()

            def send(url: str, headers: dict[str, str], body: Record) -> Record:
                reply = self.send(url, headers, body)
                if url in (COUNT_A, COUNT_B):
                    counts.wait()
                    with self.lock:
                        done.add(url)
                    return reply
                self.assertEqual(done, {COUNT_A, COUNT_B})
                generations.wait()
                return dict(reply, usage={"input_tokens": batch * 10, "output_tokens": 1})

            return self.pair(send)

        with ThreadPoolExecutor(max_workers=3) as batches:
            results = list(batches.map(run, (1, 2, 3)))
        self.assertEqual(results, [({"cell": 1}, {"cell": 2}, i, i) for i in (2, 3, 4)])
        self.assertCountEqual([url for url, _, _ in self.calls], list(self.replies) * 3)

    def test_both_budgets_keys_and_all_frames_checked_before_dispatch(self) -> None:
        for key in ("openaiMicros", "anthropicMicros"):
            for n in (None, True, 1500.0, -1, 1499, 100_000_001):
                with self.subTest(key=key, n=n), patch.dict(self.options, {key: n}):
                    with self.assertRaises(ReviewError) as caught:
                        self.pair()
                    self.assertFalse(caught.exception.uncertain)
                    if n == 1499:
                        self.assertEqual(caught.exception.code, "insufficient_budget")
        for key in ("openaiKey", "anthropicKey"):
            with (
                patch.dict(self.options, {key: "bad\nheader"}),
                self.assertRaisesRegex(ReviewError, "^missing_key$"),
            ):
                self.pair()
        for batch in (
            [],
            self.images * 11,
            [b"not-jpeg"],
            [jpeg(0, 673, 100)],
            [jpeg(0, 128, 365)],
            [jpeg(0, 0, 1)],
            [jpeg(0, 1, 0)],
            self.images + [self.images[0] + b"private"],
        ):
            self.images = batch
            with self.assertRaises(ReviewError):
                self.pair()
        self.assertFalse(self.calls)

    def test_preflight_bad_counts_never_start_either_generation(self) -> None:
        for url in (COUNT_A, COUNT_B):
            for count in (False, 0, 1.0, -1, "2", None, 12001):
                with (
                    self.subTest(url=url, count=count),
                    patch.dict(self.replies[url], input_tokens=count),
                    self.assertRaisesRegex(ReviewError, "^packet_limit$") as caught,
                ):
                    self.pair()
                self.assertFalse(caught.exception.uncertain)
                self.check_calls(paid=False)

    def test_one_image_at_exact_limits_and_zero_output_rounding(self) -> None:
        self.images = self.images[:1]
        for url in (COUNT_A, COUNT_B):
            self.replies[url]["input_tokens"] = 12_000
        for inputs, outputs, expected in ((12_000, 600, 1500), (11, 0, 2), (10, 0, 1)):
            for url in (OPENAI, ANTHROPIC):
                self.replies[url]["usage"] = {"input_tokens": inputs, "output_tokens": outputs}
            self.assertEqual(self.pair()[2:], (expected, expected))
            self.check_calls()

    def test_lost_reply_at_any_stage_drains_peer_without_retry_or_details(self) -> None:
        for failed, expected in (
            ({COUNT_A}, (0, 0)),
            ({COUNT_B}, (0, 0)),
            ({COUNT_A, COUNT_B}, (0, 0)),
            ({OPENAI}, (0, 319)),
            ({ANTHROPIC}, (241, 0)),
            ({OPENAI, ANTHROPIC}, (0, 0)),
        ):

            def lose(
                url: str, headers: dict[str, str], body: Record, lost: set[str] = failed
            ) -> Record:
                result = self.send(url, headers, body)
                if url in lost:
                    raise TimeoutError("private provider detail")
                return result

            paid = bool(failed & {OPENAI, ANTHROPIC})
            with self.subTest(failed=failed), self.assertRaises(ReviewError) as caught:
                self.pair(lose)
            self.check_calls(paid=paid)
            error = caught.exception
            self.assertEqual(str(error), "unknown_debit" if paid else "preflight_failed")
            self.assertEqual(error.uncertain, paid)
            self.assertEqual((error.openaiMicros, error.anthropicMicros), expected)

    def test_worker_start_failure_cannot_erase_an_already_submitted_charge(self) -> None:
        submit = ThreadPoolExecutor.submit

        def limited(
            pool: ThreadPoolExecutor,
            send: Transport,
            url: str,
            headers: dict[str, str],
            body: Record,
        ) -> Future[Record]:
            if url == ANTHROPIC:
                raise RuntimeError("worker unavailable")
            return submit(pool, send, url, headers, body)

        with (
            patch.object(ThreadPoolExecutor, "submit", limited),
            self.assertRaisesRegex(ReviewError, "^unknown_debit$") as caught,
        ):
            self.pair()
        self.assertTrue(caught.exception.uncertain)
        self.assertEqual(
            (caught.exception.openaiMicros, caught.exception.anthropicMicros), (241, 0)
        )
        self.assertCountEqual([url for url, _, _ in self.calls], [COUNT_A, COUNT_B, OPENAI])

    def check_uncertain(self, url: str, **changes: object) -> None:
        with (
            self.subTest(url=url, changes=changes),
            patch.dict(self.replies[url], changes),
            self.assertRaises(ReviewError) as caught,
        ):
            self.pair()
        error = caught.exception
        self.assertTrue(error.uncertain)
        self.assertEqual(
            (error.openaiMicros, error.anthropicMicros),
            (0, 319) if url == OPENAI else (241, 0),
        )
        self.check_calls()

    def test_malformed_meters_and_unapproved_models_keep_other_floor(self) -> None:
        for url in (OPENAI, ANTHROPIC):
            self.check_uncertain(url, model=self.replies[url]["model"] + "-other")
            self.check_uncertain(url, usage=None)
            self.check_uncertain(url, usage={})
            for field, bad in (
                ("input_tokens", (0, -1, 12001, True, 2.0, "11", None)),
                ("output_tokens", (-1, 601, False, 3.0, "0", None)),
                ("total_tokens", (5, 4.0, "4", None)),
            ):
                for n in bad:
                    usage: Record = {"input_tokens": 3, "output_tokens": 1, field: n}
                    self.check_uncertain(url, usage=usage)

    def test_wrong_tier_cache_hits_or_writes_cannot_settle_as_standard(self) -> None:
        self.check_uncertain(OPENAI, service_tier="priority")
        for detail in (
            {"cached_tokens": 1},
            {"cache_write_tokens": 1},
            {"cache_write_tokens": False},
            {"cache_write_tokens_details": {"ttl_12h_tokens": 5}},
            None,
        ):
            self.check_uncertain(
                OPENAI, usage=dict(self.replies[OPENAI]["usage"], input_tokens_details=detail)
            )
        for change in (
            {"service_tier": "priority"},
            {"speed": "fast"},
            {"inference_geo": "us"},
            {"cache_read_input_tokens": 1},
            {"cache_creation_input_tokens": 1},
            {"cache_creation_input_tokens": 0.0},
            {"cache_creation": {"ephemeral_5m_input_tokens": 1}},
            {"server_tool_use": {"web_search_requests": 1}},
        ):
            self.check_uncertain(
                ANTHROPIC, usage={**self.replies[ANTHROPIC]["usage"], **change}
            )

    def test_missing_refused_and_incomplete_answers_are_independent_billed_abstentions(
        self,
    ) -> None:
        for url, updates in (
            (OPENAI, {"status": "incomplete"}),
            (OPENAI, {"error": {"code": "failed"}}),
            (OPENAI, {"output": None}),
            (OPENAI, {"output": self.replies[OPENAI]["output"] * 2}),
            (OPENAI, {"output": [{"type": "message", "content": [{"type": "refusal"}]}]}),
            (ANTHROPIC, {"stop_reason": "max_tokens"}),
            (ANTHROPIC, {"stop_reason": "refusal"}),
            (ANTHROPIC, {"content": []}),
            (ANTHROPIC, {"content": self.replies[ANTHROPIC]["content"] * 2}),
            (ANTHROPIC, {"content": [{"type": "text"}]}),
        ):
            with self.subTest(url=url, updates=updates), patch.dict(self.replies[url], updates):
                self.assertEqual(
                    self.pair(),
                    (None, {"cell": 2}, 241, 319)
                    if url == OPENAI
                    else ({"cell": 1}, None, 241, 319),
                )
            self.check_calls()

    def test_invalid_json_is_not_an_unconfirmed_charge(self) -> None:
        a = self.replies[OPENAI]["output"][1]["content"][0]
        b = self.replies[ANTHROPIC]["content"][0]
        for value in ('{"cell":1,"cell":2}', "null", "[]", 42, "{", '{"n":NaN}', '{"n":1e999}'):
            with (
                self.subTest(value=value),
                patch.dict(a, text=value),
                patch.dict(b, text=value),
            ):
                self.assertEqual(self.pair(), (None, None, 241, 319))
            self.check_calls()

    def test_untrusted_objects_are_passed_to_the_caller_for_semantic_validation(self) -> None:
        self.replies[ANTHROPIC]["content"][0]["text"] = '{"cell":999}'
        self.assertEqual(self.pair(), ({"cell": 1}, {"cell": 999}, 241, 319))
        self.check_calls()
