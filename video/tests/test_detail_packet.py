"""Exercise scrimmage frame selection and both blinded requests entirely in memory."""

from __future__ import annotations

import math
import unittest
from dataclasses import replace
from unittest.mock import patch

from app import bodies
from reviewer import ReviewError, review
from reviewer.contract import Record, settings, topics
from reviewer.evidence import Track
from reviewer.frames import _jpeg
from reviewer.packet import INPUT_LIMIT, OUTPUT_LIMIT, _schema, packet
from reviewer.providers import OPENAI_LIMIT, VERIFICATION_LIMIT, unasked
from test_reviewer import jpeg

DETAIL = 4 + 1 / 30
TIMES = (0, 1, 2, 3.6, 4, DETAIL, 6, 7.8)


class DetailPacketTests(unittest.TestCase):
    def setUp(self) -> None:
        self.frames = [_jpeg(jpeg(i, 1280, 720), t) for i, t in enumerate(TIMES)]
        self.clip: Record = {
            "id": "rink",
            "angle": "rink",
            "start": 0,
            "at": 4,
            "end": 8,
            "quality": 90,
        }
        self.options: Record = {
            "level": "own",
            "kind": "scrimmage",
            "expectedSide": "away",
            "maxClips": 1,
            "openaiMicros": OPENAI_LIMIT + VERIFICATION_LIMIT,
            "numbers": [{"number": 23, "goalie": False}],
            "jerseyColors": {
                "home": {"primary": "#880000", "secondary": "#ffffff"},
                "away": {"primary": "#112244", "secondary": "#eeeeee"},
            },
        }
        self.scope = settings(self.options)
        self.topics = topics()
        self.actors = [Track(set(TIMES), {1, 6}, 23, {1, 3.6})]

    def test_each_interior_hd_frame_survives_without_marking_either_request(self) -> None:
        self.assertEqual((INPUT_LIMIT, OUTPUT_LIMIT), (15_000, 1600))
        self.assertEqual((OPENAI_LIMIT, VERIFICATION_LIMIT), (23_000, 46_000))
        for t in TIMES[1:-1]:
            with self.subTest(detail=t):
                clip = dict(self.clip, detailAt=t)
                result = packet(self.scope, clip, self.frames, self.topics, self.actors)
                times = [f.at for f in result.frames]
                self.assertLessEqual({0, 4, t, 7.8}, set(times))
                self.assertEqual(times, sorted(set(times)))
                self.assertLessEqual(result.input_bound(), INPUT_LIMIT)
                # Same pictures without the internal marker must yield identical wire bodies.
                plain = packet(self.scope, self.clip, result.frames, self.topics, self.actors)
                self.assertEqual(bodies(result), bodies(plain))
                self.assertEqual(result.frames, [f for f in self.frames if f.at in times])
                read = _schema(result.form)["properties"]["reads"]["items"]["properties"]
                self.assertEqual(read["side"]["enum"], ["session"])
                self.assertEqual(
                    set(read["metric"]["enum"]),
                    {key for key, row in self.topics.items() if row["kind"] == "own"},
                )

    def test_required_before_optional_digits_and_gap_fill_or_refuse(self) -> None:
        clip = dict(self.clip, detailAt=DETAIL)
        required = [f for f in self.frames if f.at in (0, 4, DETAIL, 7.8)]
        expected = packet(self.scope, self.clip, required, self.topics, [])
        with patch("reviewer.packet.INPUT_LIMIT", expected.input_bound()):
            result = packet(self.scope, clip, self.frames, self.topics, self.actors)
            self.assertEqual(result, expected)
        with (
            patch("reviewer.packet.INPUT_LIMIT", expected.input_bound() - 1),
            self.assertRaisesRegex(ReviewError, "^packet_limit$"),
        ):
            packet(self.scope, clip, self.frames, self.topics, self.actors)

    def test_scrimmage_requires_an_exact_numeric_interior_match(self) -> None:
        bad: object
        for bad in (
            None,
            False,
            True,
            "1",
            [],
            {},
            math.nan,
            math.inf,
            -math.inf,
            -1,
            0,
            7.8,
            8,
            math.nextafter(DETAIL, math.inf),
        ):
            with (
                self.subTest(detail=bad),
                self.assertRaisesRegex(ReviewError, "^invalid_frame$"),
            ):
                packet(self.scope, dict(self.clip, detailAt=bad), self.frames, self.topics, [])

    def test_missing_frame_refuses_review_before_metering(self) -> None:
        frames = [f for f in self.frames if f.at != DETAIL]
        with patch("reviewer.frames", return_value=frames), patch("reviewer.Meters.ask") as ask:
            with self.assertRaisesRegex(ReviewError, "^invalid_frame$") as caught:
                review([dict(self.clip, detailAt=DETAIL)], ".", self.options, ask=unasked)
            ask.assert_not_called()
        self.assertFalse(caught.exception.uncertain)
        self.assertEqual(
            (caught.exception.openaiMicros, caught.exception.verificationMicros), (0, 0)
        )

    def test_detail_cannot_enable_scout_or_goalie_scrimmage_review(self) -> None:
        clip = dict(self.clip, detailAt=DETAIL, level="own", skatersOnly=True)
        with patch("reviewer.frames") as load, patch("reviewer.Meters.ask") as ask:
            for level in ("medium", "deep"):
                with self.assertRaisesRegex(ReviewError, "^invalid_options$"):
                    review([clip], ".", dict(self.options, level=level), ask=unasked)
            skipped = review([dict(clip, angle="goalie")], ".", self.options, ask=unasked)
            self.assertEqual(skipped["reviewed"], 0)
            load.assert_not_called()
            ask.assert_not_called()

    def test_clip_flags_cannot_override_scope_or_displace_repeated_uniforms(self) -> None:
        for level, kind, angle in (
            ("own", "game", "rink"),
            ("own", "playoff", "rink"),
            ("own", "practice", "rink"),
            ("own", "practice", "goalie"),
            ("own", "game", "goalie"),
            ("medium", "game", "rink"),
            ("deep", "playoff", "rink"),
        ):
            scope = replace(self.scope, level=level, kind=kind)
            clip = dict(self.clip, angle=angle)
            original = packet(scope, clip, self.frames, self.topics, self.actors)
            if not scope.session:
                self.assertLessEqual({0, 1, 4, 6, 7.8}, {f.at for f in original.frames})
            for t in (DETAIL, {"goal": True}):
                with self.subTest(level=level, kind=kind, angle=angle, detail=t):
                    forged = dict(
                        clip, detailAt=t, kind="scrimmage", level="own", skatersOnly=True
                    )
                    result = packet(scope, forged, self.frames, self.topics, self.actors)
                    self.assertEqual(result, original)

    def test_legacy_scrimmage_keeps_the_digit_pair(self) -> None:
        result = packet(self.scope, self.clip, self.frames, self.topics, self.actors)
        self.assertLessEqual({0, 1, 3.6, 4, 7.8}, {f.at for f in result.frames})
        self.assertNotIn(DETAIL, {f.at for f in result.frames})
