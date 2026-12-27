"""A primary abstention skips the verifier without authorizing any evidence."""

from __future__ import annotations

from itertools import product
from unittest import TestCase
from unittest.mock import patch

from app import OPENAI, SOL, TERRA, through
from reviewer import ReviewError, _candidate, review
from reviewer.contract import Record, settings, topics
from reviewer.evidence import consensus, tracks
from reviewer.frames import frames
from reviewer.highlights import highlight
from test_control import fixture
from test_reviewer import (
    CHECK_MICROS,
    COUNT,
    PAIR_LIMIT,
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
                v.assert_passes(TERRA)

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
            ({}, "preflight_failed"),
        ):
            with self.subTest(reply=reply):
                v.calls.clear()
                v.counts[SOL] = reply
                with self.assertRaises(ReviewError) as err:
                    v.run_review()
                self.assertEqual(err.exception.code, code)
                self.assertFalse(err.exception.uncertain)
                self.assertEqual(err.exception.openaiMicros, PRIMARY_MICROS)
                self.assertEqual(err.exception.verificationMicros, 0)
                self.assertEqual(len(v.calls), 3)
                self.assertEqual((v.calls[-1][0], v.calls[-1][2]["model"]), (COUNT, SOL))

    def test_only_the_middle_of_three_primary_votes_needs_a_check(self) -> None:
        v = self.v
        clips = [dict(v.clip, id=name) for name in ("first", "middle", "last")]
        options = dict(v.options, maxClips=3, openaiMicros=3 * PAIR_LIMIT)
        answers = iter((vote(), vote(read()), vote(read(), quality=64)))

        def send(url: str, headers: dict[str, str], body: Record) -> Record:
            if url == OPENAI and body["model"] == TERRA:
                v.answers(next(answers), vote(read()))
            return v.send(url, headers, body)

        # The answers are given in order, so one play is read at a time.
        with patch("reviewer.TOGETHER", 1):
            result = review(clips, v.root, options, ask=through(send))
        v.assert_passes(TERRA, TERRA, SOL, TERRA)
        self.assertEqual([c["id"] for c in result["clips"]], ["middle"])
        self.assertEqual((result["reviewed"], result["crossChecks"]), (3, 1))
        self.assertEqual(result["openaiMicros"], 3 * PRIMARY_MICROS + CHECK_MICROS)
        self.assertEqual(result["verificationMicros"], CHECK_MICROS)
