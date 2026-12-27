"""Synthetic, clock-grounded selection only. No reviewer gets a screening vote."""

from __future__ import annotations

import math
import tempfile
import unittest
from dataclasses import replace
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch

from app import OPENAI, SOL, TERRA, bodies
from processor.report import timed_evidence
from reviewer.contract import Record, Scope, topics
from reviewer.evidence import Track, tracks
from reviewer.frames import _jpeg
from reviewer.packet import INPUT_LIMIT, OUTPUT_LIMIT, Packet, packet
from reviewer.providers import OPENAI_LIMIT, VERIFICATION_LIMIT
from test_anonymous_anchors import COLORS, shirt
from test_control import fixture
from test_end_detail import eight
from test_end_selection import _window
from test_reviewer import jpeg, vote
from vision import _evidence
from vision.detail import review_detail
from vision.media import US
from vision.selection import Pick, ScreenHint, select


class ScreenFocusTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.scope = Scope("own", "game", "home", COLORS, {})
        self.frames = [_jpeg(jpeg(i, 1280, 720), float(i)) for i in range(8)]
        self.clip: Record = {
            "id": "test",
            "start": 0,
            "end": 8,
            "at": 4,
            "angle": "rink",
            "quality": 85,
            "route": "ranked",
        }
        self.registry = topics()

    def export(self, pick: Pick, skaters: bool = False) -> Record:
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch("vision.render", return_value=False) as render,
        ):
            root = Path(tmp) / "vision"
            root.mkdir()
            clip = _evidence(pick, root, None, skaters)
            render.assert_called_once()
            self.assertEqual(render.call_args.args[4], [f["pts"] for f in clip["frames"]])
            self.assertTrue(timed_evidence(clip))
            return clip

    def test_native_clock_cut_edges_ties_and_exact_distance(self) -> None:
        p = _window(0)
        src = p.source
        src.origin = 9_000
        src.time_base = Fraction(1, 90_000)
        src.restrict(10.123456, 30)
        for frame in p.frames:
            frame.pts = src.origin + frame.ms * 90
        p.end_pts = src.origin + 8 * 90_000
        pick = Pick(p, 80, "ranked")
        legacy = self.export(pick)
        start = 10_123_456
        for delta, expected in (
            (-1, None),
            (0, 0),
            (US, 0),
            (US + 1, None),
            (2 * US - 1, None),
            (2 * US, 3 * US),
            (6_100_000, 5_200_000),
            (6_100_001, 7 * US),
            (8 * US - 1, 7_800_000),
            (8 * US, None),
        ):
            with self.subTest(delta=delta):
                result = self.export(replace(pick, focus_us=start + delta))
                if expected is not None:
                    self.assertEqual(result.pop("screenAt"), (start + expected) / US)
                self.assertEqual(result, legacy)

    def test_only_the_final_exposures_are_available_after_detail_omission(self) -> None:
        p = eight()
        detail = review_detail(p, 4_666_667)
        assert detail is not None
        self.assertEqual(detail.omit, 4 * US)
        pick = Pick(p, 90, "ranked", detail)
        legacy = self.export(pick, True)
        focused = self.export(replace(pick, focus_us=4 * US), True)
        self.assertEqual(focused.pop("screenAt"), legacy["detailAt"])
        self.assertEqual(focused, legacy)
        self.assertEqual(len(focused["frames"]), 8)
        self.assertNotIn(4, [f["at"] for f in focused["frames"]])
        self.assertEqual(self.export(replace(pick, focus_us=4 * US))["screenAt"], 4)

    def test_selection_never_transmits_votes_or_changes_evidence(self) -> None:
        p = eight()
        for frame in p.frames:
            frame.players[1].side = "home"
        original = self.export(select([p], 1, "home")[0])
        views = [
            replace(f, at=row["at"])
            for f, row in zip(self.frames, original["frames"], strict=True)
        ]
        actors = tracks(original, self.scope)
        plain = packet(self.scope, original, views, self.registry, actors)
        self.assertNotIn(4, {f.at for f in plain.frames})
        for at, expected in ((0, 0), (3_850_000, 4)):
            hint = ScreenHint(4, at, p.source.index, "rink", off_puck=True, paired=True)
            (pick,) = select([p], 1, "home", screen={0: hint})
            result = self.export(pick)
            review = packet(self.scope, result, views, self.registry, actors)
            self.assertIn(expected, {f.at for f in review.frames})
            self.assertEqual(result.pop("screenAt"), expected)
            self.assertEqual(result, original)

    def test_invalid_focus_and_unranked_or_unclear_cuts_keep_legacy_export(self) -> None:
        pick = Pick(eight(), 90, "ranked", focus_us=US)
        bad: object
        for bad in (None, True, False, -1, 1e6, "1000000", math.nan, math.inf, [], {}):
            with self.subTest(focus=bad), patch.object(pick, "focus_us", bad):
                self.assertNotIn("screenAt", self.export(pick))
        for route in ("audit", "unknown"):
            self.assertNotIn("screenAt", self.export(replace(pick, route=route)))
        for quality in (64.999, 65, 100, 100.01, math.nan):
            with self.subTest(quality=quality):
                pick.item.quality = quality
                self.assertEqual("screenAt" in self.export(pick), 65 <= quality <= 100)

    def test_all_levels_prioritize_only_existing_views_without_marking_requests(self) -> None:
        self.assertEqual((INPUT_LIMIT, OUTPUT_LIMIT), (15_000, 1600))
        self.assertEqual((OPENAI_LIMIT, VERIFICATION_LIMIT), (23_000, 46_000))
        actors = [Track({0, 7}, {0, 7}, None, set())]
        for level, kind, legacy_times in (
            ("own", "game", [0, 1, 2, 4, 7]),
            ("own", "practice", [0, 1, 2, 3, 4, 7]),
            ("own", "scrimmage", [0, 1, 2, 3, 4, 5, 7]),
            ("medium", "game", [0, 1, 2, 3, 4, 5, 7]),
            ("deep", "playoff", [0, 1, 2, 3, 4, 5, 7]),
        ):
            with self.subTest(level=level, kind=kind):
                scope = replace(self.scope, level=level, kind=kind)
                legacy = packet(scope, self.clip, self.frames, self.registry, actors)
                self.assertEqual([f.at for f in legacy.frames], legacy_times)
                clip = dict(self.clip, screenAt=6)
                result = packet(scope, clip, self.frames, self.registry, actors)
                self.assertLessEqual(result.input_bound(), INPUT_LIMIT)
                self.assertEqual(len(result.frames), len(legacy.frames))
                self.assertLessEqual({0, 4, 6, 7}, {f.at for f in result.frames})
                self.assertEqual(result.frames, [f for f in self.frames if f in result.frames])
                plain = packet(scope, self.clip, result.frames, self.registry, actors)
                first, check = bodies(result)
                self.assertEqual((first, check), bodies(plain))
                self.assertEqual((first["model"], check["model"]), (TERRA, SOL))
                first_views = first["input"][0]["content"]
                check_views = check["input"][0]["content"]
                self.assertEqual(first_views[1:], check_views[1:])
                self.assertEqual(first_views[0]["text"], result.prompt)
                self.assertEqual(check_views[0]["text"], result.prompt + result.checks)
                self.assertEqual(first["text"], check["text"])

    def test_invalid_duplicate_and_audit_hints_leave_the_packet_unchanged(self) -> None:
        def question(**updates: object) -> Packet:
            return packet(
                self.scope, dict(self.clip, **updates), self.frames, self.registry, []
            )

        # With one spare view, gap filling chooses 2. True must not nominate time 1.
        subset = [self.frames[i] for i in (0, 2, 4, 7)]
        plain = packet(self.scope, self.clip, subset, self.registry, [])
        self.enterContext(patch("reviewer.packet.INPUT_LIMIT", plain.input_bound()))
        original = question()
        self.assertEqual(original, plain)
        bad: object
        for bad in (
            None,
            True,
            False,
            [],
            {},
            "6",
            math.nan,
            math.inf,
            -math.inf,
            -1,
            8,
            math.nextafter(6, 7),
            0,
            4,
            7,
        ):
            with self.subTest(screen=bad):
                self.assertEqual(question(screenAt=bad), original)
        for route in ("audit", "unknown", None):
            self.assertEqual(question(route=route, screenAt=6), original)

    def test_optional_view_that_does_not_fit_still_allows_cheaper_gap_fill(self) -> None:
        views = self.frames.copy()
        views[2] = _jpeg(jpeg(2, 320, 160), 2)
        for angle in ("rink", "goalie"):
            clip = dict(self.clip, angle=angle)
            focused = dict(clip, screenAt=6)
            for target in (2, 6):
                subset = [f for f in views if f.at in (0, 4, 7, target)]
                expected = packet(self.scope, clip, subset, self.registry, [])
                with (
                    self.subTest(angle=angle, target=target),
                    patch("reviewer.packet.INPUT_LIMIT", expected.input_bound()),
                ):
                    result = packet(self.scope, focused, views, self.registry, [])
                    self.assertEqual(result, expected)

    def test_screen_cannot_displace_uniform_or_number_pairs(self) -> None:
        linked = replace(self.scope, links={(0, None): False})
        kit: set[float]
        for scope, kit in (
            (self.scope, {1.0, 3.0}),
            (linked, {1.0, 3.0}),
            (linked, {0.0, 7.0}),
        ):
            actors = [Track({0, 1, 3, 7}, kit, 0, {1, 3})]
            normal = packet(scope, self.clip, self.frames, self.registry, actors)
            self.assertEqual([f.at for f in normal.frames], [0, 1, 3, 4, 7])
            clip = dict(self.clip, screenAt=6)
            self.assertEqual(packet(scope, clip, self.frames, self.registry, actors), normal)

    def test_detail_jersey_and_complete_motion_cue_have_priority(self) -> None:
        clip = dict(
            self.clip,
            detailAt=5,
            motionCue={"times": [0, 4, 6], "x": 0.1, "y": 0.5},
            visualChecks=True,
            tracks=[shirt(9, 1, 3)],
        )
        unlinked = replace(self.scope, kind="scrimmage")
        for scope in (unlinked, replace(unlinked, links={(0, 9): False})):
            actors = tracks(clip, scope)
            normal = packet(scope, clip, self.frames, self.registry, actors)
            self.assertEqual([f.at for f in normal.frames], [0, 1, 3, 4, 5, 6, 7])
            self.assertIn("crop blue #0", normal.checks)
            self.assertIn("Verify moving spot: frame 4", normal.checks)
            self.assertEqual(
                packet(scope, dict(clip, screenAt=2), self.frames, self.registry, actors),
                normal,
            )

    def test_no_grade_from_screening_or_bypass_of_the_kit_gate(self) -> None:
        v = fixture(self)
        v.clip.update(self.clip, screenAt=6, tracks=[])
        v.images(list(range(8)), 1280, 720)
        v.answers(vote())
        self.assertEqual(v.run_review()["reviewed"], 0)
        self.assertEqual(v.calls, [])
        v.clip["tracks"] = [
            {
                "side": "home",
                "sideEvidence": [0, 7],
                "observations": [{"at": i} for i in (0, 7)],
            }
        ]
        result = v.run_review()
        self.assertEqual(result["reviewed"], 1)
        self.assertEqual(result["clips"], [])
        self.assertNotIn("highlights", result)
        self.assertEqual(result["crossChecks"], 0)
        self.assertEqual((result["openaiMicros"], result["verificationMicros"]), (3931, 0))
        self.assertEqual(
            [(c[0], c[2]["model"]) for c in v.calls],
            [(OPENAI + "/input_tokens", TERRA), (OPENAI, TERRA)],
        )
