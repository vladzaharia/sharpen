"""A primary abstention skips the verifier without authorizing any evidence."""

from __future__ import annotations

from itertools import product
from unittest import TestCase
from unittest.mock import patch

from reviewer import ReviewError, _candidate, review
from reviewer.contract import Record, settings, topics
from reviewer.evidence import consensus, tracks
from reviewer.frames import frames
from reviewer.highlights import highlight
from reviewer.providers import LUNA, OPENAI, SOL, TERRA, _meter, economy_cost
from test_control import fixture
from test_reviewer import (
    CHECK_MICROS,
    COUNT,
    PAIR_LIMIT,
    PAIR_MICROS,
    PRIMARY_MICROS,
    read,
    vote,
)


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
                        "openaiMicros": PRIMARY_MICROS,
                        "verificationMicros": 0,
                    },
                )
                v.assert_passes(SOL)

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
            ({}, "preflight_failed"),
            ({"input_tokens": 1000, "model": SOL}, "preflight_failed"),
            ({"input_tokens": 1000, "error": "private"}, "preflight_failed"),
        ):
            with self.subTest(reply=reply):
                v.calls.clear()
                v.counts[TERRA] = reply
                with self.assertRaises(ReviewError) as err:
                    v.run_review()
                self.assertEqual(err.exception.code, code)
                self.assertFalse(err.exception.uncertain)
                self.assertEqual(err.exception.openaiMicros, PRIMARY_MICROS)
                self.assertEqual(err.exception.verificationMicros, 0)
                self.assertEqual(len(v.calls), 3)
                self.assertEqual((v.calls[-1][0], v.calls[-1][2]["model"]), (COUNT, TERRA))

    def test_reject_unpriced_or_inconsistent_usage_on_either_pass(self) -> None:
        v = self.v
        for model in (SOL, TERRA):
            reply = v.responses[model]
            usage = reply["usage"]
            for change in (
                {"service_tier": "priority"},
                {"model": model + "-other"},
                {"model": LUNA},
                {"usage": dict(usage, total_tokens=100)},
                {"usage": dict(usage, output_tokens_details={"reasoning_tokens": 301})},
                {"usage": dict(usage, output_tokens_details={"reasoning_tokens": True})},
                *(
                    {"usage": dict(usage, input_tokens_details=details)}
                    for details in (
                        {"cached_tokens": 1},
                        {"cache_write_tokens": 1},
                        {"cache_write_tokens_details": {"ephemeral": 1}},
                    )
                ),
            ):
                with self.subTest(model=model, change=change), patch.dict(reply, change):
                    v.calls.clear()
                    with self.assertRaises(ReviewError) as err:
                        v.run_review()
                    self.assertTrue(err.exception.uncertain)
                    self.assertEqual(
                        err.exception.openaiMicros, 0 if model == SOL else PRIMARY_MICROS
                    )
                    self.assertEqual(err.exception.verificationMicros, 0)
                    self.assertEqual(len(v.calls), 2 if model == SOL else 4)

    def test_reasoning_is_already_in_the_output_charge_and_stays_private(self) -> None:
        v = self.v
        for model in (SOL, TERRA):
            reply = v.responses[model]
            reply["output"].insert(0, {"type": "reasoning", "summary": ["private-thought"]})
            usage = reply["usage"]
            usage["total_tokens"] = usage["input_tokens"] + usage["output_tokens"]
            usage["output_tokens_details"] = {"reasoning_tokens": usage["output_tokens"]}
        result = v.run_review()
        v.assert_passes(SOL, TERRA)
        self.assertEqual(
            (result["openaiMicros"], result["verificationMicros"]), (PAIR_MICROS, CHECK_MICROS)
        )
        self.assertEqual(len(result["clips"]), 1)
        self.assertNotIn("private-thought", str((v.calls, result)))

    def test_only_the_middle_of_three_primary_votes_needs_a_check(self) -> None:
        v = self.v
        clips = [dict(v.clip, id=name) for name in ("first", "middle", "last")]
        options = dict(v.options, maxClips=3, openaiMicros=3 * PAIR_LIMIT)
        answers = iter((vote(), vote(read()), vote(read(), quality=64)))

        def send(url: str, headers: dict[str, str], body: Record) -> Record:
            if url == OPENAI and body["model"] == SOL:
                v.answers(next(answers), vote(read()))
            return v.send(url, headers, body)

        result = review(clips, v.root, options, transport=send)
        v.assert_passes(SOL, SOL, TERRA, SOL)
        self.assertEqual([c["id"] for c in result["clips"]], ["middle"])
        self.assertEqual((result["reviewed"], result["crossChecks"]), (3, 1))
        self.assertEqual(result["openaiMicros"], 3 * PRIMARY_MICROS + CHECK_MICROS)
        self.assertEqual(result["verificationMicros"], CHECK_MICROS)

    def test_independent_model_tariffs_and_economy_rounding(self) -> None:
        self.assertEqual(SOL, "gpt-6.2-sol")
        self.assertEqual(TERRA, "gpt-6.1-terra")
        self.assertEqual(LUNA, "gpt-6-luna")
        for inputs, outputs, primary, verification, economy in (
            (1, 0, 2, 1, 1),
            (5, 1, 20, 10, 1),
            (6, 1, 22, 11, 2),
            (15_000, 1600, 46_000, 23_000, 2300),
        ):
            self.assertEqual(economy_cost(inputs, outputs), economy)
            for model, expected in ((SOL, primary), (TERRA, verification)):
                receipt: Record = {
                    "model": model,
                    "usage": {"input_tokens": inputs, "output_tokens": outputs},
                }
                self.assertEqual(_meter(receipt, model), expected)
