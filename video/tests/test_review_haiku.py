"""A primary abstention skips the verifier without authorizing any evidence."""

from __future__ import annotations

from itertools import product
from unittest import TestCase
from unittest.mock import patch

from test_control import fixture
from test_reviewer import read, vote

from reviewer import ReviewError, _candidate
from reviewer.contract import Record, settings, topics
from reviewer.evidence import consensus, tracks
from reviewer.frames import frames
from reviewer.highlights import highlight
from reviewer.providers import ANTHROPIC, HAIKU, OPENAI, _meter


class ConditionalReview(TestCase):
    def setUp(self) -> None:
        self.v = fixture(self)

    def test_empty_or_unusable_primary_sends_no_images_to_the_checker(self) -> None:
        v = self.v
        for primary in (
            vote(),
            vote(read(), phase="stopped"),
            vote(read(), quality=64),
            vote(read(), relevance=74),
            vote(read(sideConfidence=89)),
            vote(read(decision=1)),
            vote(read("press1"), read("press2")),
            vote(event={"kind": "goal", "frames": [1, 2, 3], "confidence": 94}),
        ):
            with self.subTest(primary=primary):
                v.calls.clear()
                v.answers(primary, vote(read()))
                self.assertEqual(
                    v.run_review(),
                    {
                        "clips": [],
                        "reviewed": 1,
                        "crossChecks": 0,
                        "openaiMicros": 3931,
                        "anthropicMicros": 0,
                    },
                )
                self.assertEqual([c[0] for c in v.calls], [OPENAI + "/input_tokens", OPENAI])

    def test_skip_cannot_change_the_outcome_of_the_independent_checks(self) -> None:
        v = self.v
        v.clip.update(start=0, end=3, at=1)
        v.images([0, 1, 2])
        scope, registry = settings(v.options), topics()
        photos = frames(v.clip, v.root)
        actors = tracks(v.clip, scope)
        mark = {"kind": "save", "frames": [1, 2, 3], "confidence": 95}
        findings = stops = skipped = 0
        for phase, quality, relevance, rows, event in product(
            ("live", "stopped"),
            (64, 65),
            (74, 75),
            ([], [read()], [read(observed="unknown")], [read(sideConfidence=89)]),
            (None, mark, dict(mark, confidence=94)),
        ):
            first = vote(*rows, phase=phase, quality=quality, relevance=relevance, event=event)
            second = vote(read(), event=mark)
            eligible = _candidate(scope, registry, "rink", len(photos), first)
            agreed = consensus(scope, v.clip, registry, photos, actors, first, second)
            recorded = highlight(scope, v.clip, photos, first, second)
            findings += int(bool(agreed))
            stops += int(bool(recorded))
            if not eligible:
                skipped += 1
                self.assertIsNone(agreed)
                self.assertIsNone(recorded)
        self.assertGreater(findings, 0)
        self.assertGreater(stops, 0)
        self.assertGreater(skipped, 0)

    def test_first_charge_survives_failed_second_preflight(self) -> None:
        v = self.v
        for reply, code in (
            ({"input_tokens": 15_001}, "packet_limit"),
            ({"input_tokens": 0}, "packet_limit"),
            ({"input_tokens": True}, "packet_limit"),
            ({"input_tokens": 1000, "model": "different"}, "preflight_failed"),
            ({"input_tokens": 1000, "error": "private"}, "preflight_failed"),
        ):
            with self.subTest(reply=reply):
                v.calls.clear()
                v.responses[ANTHROPIC + "/count_tokens"] = reply
                with self.assertRaises(ReviewError) as err:
                    v.run_review()
                self.assertEqual(err.exception.code, code)
                self.assertFalse(err.exception.uncertain)
                self.assertEqual(err.exception.openaiMicros, 3931)
                self.assertEqual(err.exception.anthropicMicros, 0)
                self.assertEqual(len(v.calls), 3)
                self.assertEqual(v.calls[-1][0], ANTHROPIC + "/count_tokens")

    def test_refuse_unpriced_usage_on_the_second_provider(self) -> None:
        v = self.v
        usage = v.responses[ANTHROPIC]["usage"]
        for change in (
            {"service_tier": "priority"},
            {"speed": "fast"},
            {"inference_geo": "us"},
            {"cache_read_input_tokens": 1},
            {"cache_creation": {"ephemeral_5m_input_tokens": 1}},
            {"server_tool_use": {"web_search_requests": 1}},
            {"total_tokens": 100},
        ):
            with self.subTest(change=change), patch.dict(usage, change):
                with self.assertRaises(ReviewError) as err:
                    v.run_review()
                self.assertTrue(err.exception.uncertain)
                self.assertEqual(err.exception.openaiMicros, 3931)
                self.assertEqual(err.exception.anthropicMicros, 0)

    def test_haiku_bills_fractional_usage_once_per_request(self) -> None:
        self.assertEqual(HAIKU, "claude-haiku-5-5")
        for i, o, expected in ((1, 0, 1), (5, 1, 1), (6, 1, 2), (15_000, 600, 1800)):
            receipt: Record = {
                "model": HAIKU,
                "usage": {"input_tokens": i, "output_tokens": o},
            }
            self.assertEqual(_meter(receipt, HAIKU), expected)
