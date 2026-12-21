"""Synthetic, metadata-bearing stills and offline routing receipts."""

from __future__ import annotations

import base64
import json
import unittest
from concurrent.futures import Future, ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier, Lock
from typing import Any
from unittest.mock import patch

from reviewer.contract import Record, ReviewError
from reviewer.frames import _jpeg
from reviewer.providers import LUNA, OPENAI, TERRA, Transport
from reviewer.screen_providers import (
    INPUT_LIMIT,
    MAX_IMAGES,
    OUTPUT_LIMIT,
    PROVIDER_LIMIT,
    ScreenGate,
    limits,
    screening_pair,
)
from test_reviewer import jpeg

COUNT = OPENAI + "/input_tokens"
COUNT_A, COUNT_B = (COUNT, 0), (COUNT, 1)
ACTION, WIDE = (OPENAI, 0), (OPENAI, 1)
Request = tuple[str, int]
PROMPT = ("Find the busiest cell.", "Track the opening lane.")
SCHEMA = {
    "type": "object",
    "properties": {"cell": {"type": "integer"}},
    "required": ["cell"],
    "additionalProperties": False,
}
Result = tuple[Record | None, Record | None, int, int]


def request_key(url: str, body: Record) -> Request:
    # Both passes can use the same URL and model, in either completion order.
    return url, PROMPT.index(body["input"][0]["content"][0]["text"])


def response(cell: int, inputs: int, outputs: int) -> Record:
    return {
        "model": LUNA,
        "service_tier": "default",
        "status": "completed",
        "output": [
            {"type": "reasoning"},
            {
                "type": "message",
                "content": [{"type": "output_text", "text": json.dumps({"cell": cell})}],
            },
        ],
        "usage": {
            "input_tokens": inputs,
            "output_tokens": outputs,
            "total_tokens": inputs + outputs,
            "input_tokens_details": {"cached_tokens": 0, "cache_write_tokens": 0},
        },
    }


class ScreenProviders(unittest.TestCase):
    def setUp(self) -> None:
        for method in ("create_connection", "getaddrinfo"):
            self.enterContext(patch("socket." + method, side_effect=AssertionError("network")))
        self.images = [jpeg(0, 448, 252), jpeg(1, 448, 224), jpeg(2, 1, 1)]
        self.options: Record = {
            "openaiKey": "fixture-one",
            "openaiMicros": 3000,
            "numbers": [{"person": "private-owner"}],
            "model": "ignored",
            "url": "ignored",
        }
        self.replies: dict[Request, Record] = {
            COUNT_A: {"object": "response.input_tokens", "input_tokens": 2300},
            COUNT_B: {"object": "response.input_tokens", "input_tokens": 3141},
            ACTION: response(1, 2301, 20),
            WIDE: response(2, 3140, 10),
        }
        self.calls: list[tuple[Request, dict[str, str], Record]] = []
        self.lock = Lock()

    def send(self, url: str, headers: dict[str, str], body: Record) -> Record:
        key = request_key(url, body)
        with self.lock:
            self.calls.append((key, headers, deepcopy(body)))
        return self.replies[key]

    def pair(self, send: Transport | None = None) -> Result:
        return screening_pair(
            self.images, PROMPT, SCHEMA, self.options, transport=send or self.send
        )

    def check_calls(self, paid: bool = True) -> None:
        keys = [key for key, _, _ in self.calls]
        self.assertCountEqual(keys[:2], [COUNT_A, COUNT_B])
        self.assertCountEqual(keys[2:], [ACTION, WIDE] if paid else [])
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
        counted = Barrier(3, timeout=10)

        def failing(url: str, headers: dict[str, str], body: Record) -> Record:
            receipt = self.send(url, headers, body)
            if request_key(url, body) == ACTION:
                counted.wait()
                raise OSError("lost reply")
            return receipt

        def held(url: str, headers: dict[str, str], body: Record) -> Record:
            receipt = self.send(url, headers, body)
            if request_key(url, body) == COUNT_A:
                counted.wait()
                gate.stopped.wait(timeout=10)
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
            self.assertEqual(failure.exception.openaiMicros, 319)
            self.assertEqual(failure.exception.wideMicros, 319)
            for r in results[1:]:
                with self.assertRaisesRegex(ReviewError, "cancelled") as cancelled:
                    r.result()
                self.assertFalse(cancelled.exception.uncertain)
        self.assertCountEqual(
            [key for key, _, _ in self.calls], [COUNT_A, COUNT_B] * 3 + [ACTION, WIDE]
        )

    def test_ordered_images_and_strict_formats_identical_to_both_counts(self) -> None:
        self.assertEqual(
            (MAX_IMAGES, INPUT_LIMIT, OUTPUT_LIMIT, PROVIDER_LIMIT), (32, 12_000, 600, 1500)
        )
        self.images += [jpeg(i % 8, 250 + i, 128) for i in range(29)]
        self.assertEqual(self.pair(), ({"cell": 1}, {"cell": 2}, 241, 319))
        bodies = {key: body for key, _, body in self.calls}
        for _, headers, body in self.calls:
            self.assertEqual(
                headers,
                {"Content-Type": "application/json", "Authorization": "Bearer fixture-one"},
            )
            self.assertNotRegex(
                json.dumps(body), "private-|fixture-|ignored|cache_control|breakpoint"
            )
        self.check_calls()
        images = []
        for raw in self.images:
            data = base64.b64encode(_jpeg(raw, 0).jpeg).decode("ascii")
            self.assertNotIn(b"private-", base64.b64decode(data))
            images.append(
                {
                    "type": "input_image",
                    "detail": "high",
                    "image_url": "data:image/jpeg;base64," + data,
                }
            )
        for i, text in enumerate(PROMPT):
            count = bodies[COUNT, i]
            self.assertEqual(
                count,
                {
                    "model": "gpt-6-luna",
                    "input": [
                        {
                            "role": "user",
                            "content": [{"type": "input_text", "text": text}, *images],
                        }
                    ],
                    "reasoning": {"effort": "none"},
                    "text": {
                        "format": {
                            "type": "json_schema",
                            "schema": SCHEMA,
                            "name": "screen",
                            "strict": True,
                        }
                    },
                },
            )
            self.assertEqual(
                bodies[OPENAI, i],
                dict(
                    count,
                    store=False,
                    max_output_tokens=600,
                    service_tier="default",
                    prompt_cache_options={"mode": "explicit"},
                ),
            )

    def test_profiles_choose_the_model_and_reserve_both_passes_before_counting(self) -> None:
        self.assertEqual((LUNA, TERRA), ("gpt-6-luna", "gpt-6.1-terra"))
        for profile, models, caps, charges in (
            ("focused", (LUNA, LUNA), (1500, 1500), (241, 319)),
            ("balanced", (TERRA, LUNA), (15000, 1500), (2401, 319)),
            ("detailed", (TERRA, TERRA), (15000, 15000), (2401, 3190)),
        ):
            with self.subTest(profile=profile):
                self.assertEqual(limits(profile), caps)
                self.options.update(profile=profile, openaiMicros=sum(caps) - 1)
                with self.assertRaisesRegex(ReviewError, "^insufficient_budget$"):
                    self.pair()
                self.assertEqual(self.calls, [])
                self.options["openaiMicros"] += 1
                self.replies[ACTION]["model"], self.replies[WIDE]["model"] = models
                self.assertEqual(self.pair(), ({"cell": 1}, {"cell": 2}, *charges))
                for (_, lane), _, body in self.calls:
                    self.assertEqual(body["model"], models[lane])
                    self.assertEqual(body["reasoning"], {"effort": "none"})
                    self.assertNotIn("profile", body)
                self.check_calls()
                exact = {"input_tokens": 12000, "output_tokens": 600}
                with (
                    patch.dict(self.replies[ACTION], usage=exact),
                    patch.dict(self.replies[WIDE], usage=exact),
                ):
                    self.assertEqual(self.pair()[2:], caps)
                self.check_calls()

    def test_unknown_profile_or_legacy_provider_options_never_dispatch(self) -> None:
        value: object
        for value in (None, False, 0, "", "Focused", "balanced ", "sol", [], {}):
            with (
                self.subTest(profile=value),
                patch.dict(self.options, profile=value, openaiMicros=30000),
                self.assertRaises(ReviewError),
            ):
                self.pair()
        for key, value in (
            ("anthropicMicros", 0),
            ("anthropicKey", "legacy"),
            ("pairedReview", True),
        ):
            with (
                self.subTest(key=key),
                patch.dict(self.options, {key: value}),
                self.assertRaises(ReviewError),
            ):
                self.pair()
        self.assertEqual(self.calls, [])

    def test_action_camera_and_wide_field_keep_one_clock_on_count_and_generation(self) -> None:
        action = [jpeg(4, 672, 364), self.images[1], jpeg(6, 480, 270)]
        screening_pair(
            self.images, PROMPT, SCHEMA, self.options, action=action, transport=self.send
        )
        for (_, lane), _, body in self.calls:
            content = body["input"][0]["content"]
            observed = [base64.b64decode(c["image_url"].split(",")[1]) for c in content[1:]]
            expected = action if lane == 0 else self.images
            self.assertEqual(observed, [_jpeg(raw, 0).jpeg for raw in expected])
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
            done: set[Request] = set()

            def send(url: str, headers: dict[str, str], body: Record) -> Record:
                reply = self.send(url, headers, body)
                if url == COUNT:
                    counts.wait()
                    with self.lock:
                        done.add(request_key(url, body))
                    return reply
                self.assertEqual(done, {COUNT_A, COUNT_B})
                generations.wait()
                return dict(reply, usage={"input_tokens": batch * 10, "output_tokens": 1})

            return self.pair(send)

        with ThreadPoolExecutor(max_workers=3) as batches:
            results = list(batches.map(run, (1, 2, 3)))
        self.assertEqual(results, [({"cell": 1}, {"cell": 2}, i, i) for i in (2, 3, 4)])
        self.assertCountEqual([key for key, _, _ in self.calls], list(self.replies) * 3)

    def test_combined_budget_key_and_all_frames_checked_before_dispatch(self) -> None:
        for n in (None, True, 3000.0, -1, 1500, 2999, 100_000_001):
            with self.subTest(n=n), patch.dict(self.options, openaiMicros=n):
                with self.assertRaises(ReviewError) as caught:
                    self.pair()
                self.assertFalse(caught.exception.uncertain)
                if n in (1500, 2999):
                    self.assertEqual(caught.exception.code, "insufficient_budget")
        for key in ("bad\nheader", "", None):
            with (
                patch.dict(self.options, openaiKey=key),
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
        for key in (COUNT_A, COUNT_B):
            for count in (False, 0, 1.0, -1, "2", None, 12001):
                with (
                    self.subTest(key=key, count=count),
                    patch.dict(self.replies[key], input_tokens=count),
                    self.assertRaisesRegex(ReviewError, "^packet_limit$") as caught,
                ):
                    self.pair()
                self.assertFalse(caught.exception.uncertain)
                self.check_calls(paid=False)

    def test_either_count_refuses_a_mismatched_model_or_transport_error(self) -> None:
        for key in (COUNT_A, COUNT_B):
            for changes in ({"model": TERRA}, {"error": {"code": "private-failure"}}):
                with (
                    self.subTest(key=key, changes=changes),
                    patch.dict(self.replies[key], changes),
                    self.assertRaisesRegex(ReviewError, "^preflight_failed$") as failure,
                ):
                    self.pair()
                self.assertFalse(failure.exception.uncertain)
                self.assertEqual(failure.exception.openaiMicros, 0)
                self.check_calls(paid=False)

    def test_one_image_at_exact_limits_and_zero_output_rounding(self) -> None:
        self.images = self.images[:1]
        for key in (COUNT_A, COUNT_B):
            self.replies[key]["input_tokens"] = 12_000
        for inputs, outputs, expected in ((12_000, 600, 1500), (11, 0, 2), (10, 0, 1)):
            for key in (ACTION, WIDE):
                self.replies[key]["usage"] = {"input_tokens": inputs, "output_tokens": outputs}
            self.assertEqual(self.pair()[2:], (expected, expected))
            self.check_calls()

    def test_lost_reply_at_any_stage_drains_peer_without_retry_or_details(self) -> None:
        for failed, expected in (
            ({COUNT_A}, (0, 0)),
            ({COUNT_B}, (0, 0)),
            ({COUNT_A, COUNT_B}, (0, 0)),
            ({ACTION}, (319, 319)),
            ({WIDE}, (241, 0)),
            ({ACTION, WIDE}, (0, 0)),
        ):

            def lose(
                url: str, headers: dict[str, str], body: Record, lost: set[Request] = failed
            ) -> Record:
                result = self.send(url, headers, body)
                if request_key(url, body) in lost:
                    raise TimeoutError("private provider detail")
                return result

            paid = bool(failed & {ACTION, WIDE})
            with self.subTest(failed=failed), self.assertRaises(ReviewError) as caught:
                self.pair(lose)
            self.check_calls(paid=paid)
            error = caught.exception
            self.assertEqual(str(error), "unknown_debit" if paid else "preflight_failed")
            self.assertEqual(error.uncertain, paid)
            self.assertEqual((error.openaiMicros, error.wideMicros), expected)

    def test_worker_start_failure_cannot_erase_an_already_submitted_charge(self) -> None:
        submit = ThreadPoolExecutor.submit

        submissions = 0

        def limited(
            pool: ThreadPoolExecutor, fn: Any, *args: Any, **kwargs: Any
        ) -> Future[Any]:
            nonlocal submissions
            submissions += 1
            if submissions == 4:
                raise RuntimeError("worker unavailable")
            return submit(pool, fn, *args, **kwargs)

        with (
            patch.object(ThreadPoolExecutor, "submit", limited),
            self.assertRaisesRegex(ReviewError, "^unknown_debit$") as caught,
        ):
            self.pair()
        self.assertTrue(caught.exception.uncertain)
        self.assertEqual((caught.exception.openaiMicros, caught.exception.wideMicros), (241, 0))
        self.assertCountEqual([key for key, _, _ in self.calls], [COUNT_A, COUNT_B, ACTION])

    def check_uncertain(self, key: Request, **changes: object) -> None:
        with (
            self.subTest(key=key, changes=changes),
            patch.dict(self.replies[key], changes),
            self.assertRaises(ReviewError) as caught,
        ):
            self.pair()
        error = caught.exception
        self.assertTrue(error.uncertain)
        self.assertEqual(
            (error.openaiMicros, error.wideMicros),
            (319, 319) if key == ACTION else (241, 0),
        )
        self.check_calls()

    def test_balanced_models_are_not_interchangeable_on_shared_endpoint(self) -> None:
        self.options.update(profile="balanced", openaiMicros=16500)
        self.replies[ACTION]["model"] = TERRA
        for key, wrong, expected in (
            (ACTION, LUNA, (319, 319)),
            (WIDE, TERRA, (2401, 0)),
        ):
            with (
                self.subTest(key=key),
                patch.dict(self.replies[key], model=wrong),
                self.assertRaisesRegex(ReviewError, "^unknown_debit$") as failure,
            ):
                self.pair()
            error = failure.exception
            self.assertTrue(error.uncertain)
            self.assertEqual((error.openaiMicros, error.wideMicros), expected)
            self.check_calls()

    def test_malformed_meters_and_unapproved_models_keep_other_floor(self) -> None:
        for key in (ACTION, WIDE):
            self.check_uncertain(key, model=self.replies[key]["model"] + "-other")
            self.check_uncertain(key, usage=None)
            self.check_uncertain(key, usage={})
            for tokens in (-1, 2, False, "1", None):
                self.check_uncertain(
                    key,
                    usage={
                        "input_tokens": 3,
                        "output_tokens": 1,
                        "output_tokens_details": {"reasoning_tokens": tokens},
                    },
                )
            for field, bad in (
                ("input_tokens", (0, -1, 12001, True, 2.0, "11", None)),
                ("output_tokens", (-1, 601, False, 3.0, "0", None)),
                ("total_tokens", (5, 4.0, "4", None)),
            ):
                for n in bad:
                    usage: Record = {"input_tokens": 3, "output_tokens": 1, field: n}
                    self.check_uncertain(key, usage=usage)

    def test_wrong_tier_cache_hits_or_writes_cannot_settle_as_standard(self) -> None:
        for key in (ACTION, WIDE):
            self.check_uncertain(key, service_tier="priority")
            for detail in (
                {"cached_tokens": 1},
                {"cached_tokens": False},
                {"cache_write_tokens": 1},
                {"cache_write_tokens": False},
                {"cache_write_tokens_details": {"ttl_12h_tokens": 5}},
                None,
            ):
                self.check_uncertain(
                    key, usage=dict(self.replies[key]["usage"], input_tokens_details=detail)
                )

    def test_missing_refused_and_incomplete_answers_are_independent_billed_abstentions(
        self,
    ) -> None:
        updates: Record
        for key in (ACTION, WIDE):
            for updates in (
                {"status": "incomplete"},
                {"error": {"code": "failed"}},
                {"output": None},
                {"output": []},
                {"output": self.replies[key]["output"] * 2},
                {"output": [{"type": "message", "status": "incomplete", "content": []}]},
                {"output": [{"type": "message", "content": [{"type": "refusal"}]}]},
                {"output": [{"type": "message", "content": [{"type": "output_text"}]}]},
            ):
                with (
                    self.subTest(key=key, updates=updates),
                    patch.dict(self.replies[key], updates),
                ):
                    self.assertEqual(
                        self.pair(),
                        (None, {"cell": 2}, 241, 319)
                        if key == ACTION
                        else ({"cell": 1}, None, 241, 319),
                    )
                self.check_calls()

    def test_invalid_json_is_not_an_unconfirmed_charge(self) -> None:
        a = self.replies[ACTION]["output"][1]["content"][0]
        b = self.replies[WIDE]["output"][1]["content"][0]
        for value in ('{"cell":1,"cell":2}', "null", "[]", 42, "{", '{"n":NaN}', '{"n":1e999}'):
            with (
                self.subTest(value=value),
                patch.dict(a, text=value),
                patch.dict(b, text=value),
            ):
                self.assertEqual(self.pair(), (None, None, 241, 319))
            self.check_calls()

    def test_untrusted_objects_are_passed_to_the_caller_for_semantic_validation(self) -> None:
        self.replies[WIDE]["output"][1]["content"][0]["text"] = '{"cell":999}'
        self.assertEqual(self.pair(), ({"cell": 1}, {"cell": 999}, 241, 319))
        self.check_calls()
