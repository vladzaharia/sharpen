"""Private review may prioritize visible prints without assigning a wearer."""

from __future__ import annotations

import unittest
from dataclasses import replace
from unittest.mock import patch

from reviewer.contract import Record, ReviewError, Scope, topics
from reviewer.evidence import batch_scope, consensus, paired, tracks
from reviewer.frames import Frame
from reviewer.packet import INPUT_LIMIT, Packet, packet
from reviewer.providers import _requests
from test_control import calls
from test_reviewer import read, vote

COLORS = {"home": ("#000000", "#112233"), "away": ("#ffffff", "#eeeeee")}


def shirt(color: int, *times: float, number: str = "0") -> Record:
    return {
        "id": "private-track",
        "number": number,
        "sweater": color,
        "numberEvidence": list(times),
        "sweaterEvidence": list(times),
        "observations": [{"at": t, "box": [color / 20, 0.1, 0.1, 0.3]} for t in times],
    }


class AnonymousAnchors(unittest.TestCase):
    def setUp(self) -> None:
        self.frames = [Frame(float(i), bytes([i]), 1280, 720) for i in range(8)]
        self.scope = Scope("own", "scrimmage", "home", {}, {})
        self.registry = topics()
        self.clip: Record = {
            "id": "private-clip",
            "angle": "rink",
            "start": 0,
            "at": 4,
            "detailAt": 2,
            "end": 8,
            "quality": 85,
            "visualChecks": True,
            "tracks": [shirt(9, 3, 6)],
        }

    def question(self, scope: Scope | None = None, **changes: object) -> Packet:
        scope = scope or self.scope
        clip = dict(self.clip, **changes)
        result = packet(scope, clip, self.frames, self.registry, tracks(clip, scope))
        self.assertLessEqual(result.input_bound(), INPUT_LIMIT)
        return result

    def test_joint_views_survive_but_agreeing_readers_cannot_identify_anyone(self) -> None:
        row = shirt(9, 1, 2, 3, 4, 6)
        row.update(numberEvidence=[1, 3, 6], sweaterEvidence=[2, 3, 6])
        self.clip["tracks"] = [row]
        q = self.question()
        sent = [f.at for f in q.frames]
        self.assertLessEqual({0, 2, 3, 4, 6, 7}, set(sent))
        blind, second = _requests(q)
        first = blind["input"][0]["content"]
        other = second["input"][0]["content"]
        self.assertNotIn("#0", first[0]["text"])
        self.assertIn("crop blue #0", other[0]["text"])
        self.assertNotIn("private", str((blind, second)))
        self.assertEqual(
            [item["image_url"].split(",")[1] for item in first[1:]],
            [item["image_url"].split(",")[1] for item in other[1:]],
        )
        refs = [sent.index(t) + 1 for t in (3, 6)]
        answer = vote(
            read(
                side="session",
                number=0,
                sweater=9,
                unit=[],
                kit=refs,
                digits=refs,
                decision=sent.index(4) + 1,
                after=len(sent),
            ),
            control=calls("session", 0, len(sent), sweater=[9] * len(sent)),
        )
        actors = tracks(self.clip, self.scope)
        self.assertFalse(self.scope.links)
        self.assertFalse(paired(self.scope, actors, 0, False, 9))
        result = consensus(
            self.scope, self.clip, self.registry, q.frames, actors, answer, answer
        )
        assert result is not None
        (finding,) = result["reads"]
        self.assertTrue(finding["observed"])
        self.assertFalse(
            {"number", "sweater", "numberConfidence", "unit", "seenAt"} & finding.keys()
        )
        self.assertNotIn("samples", result)

    def test_shared_zero_keeps_both_colors_with_only_two_spare_views(self) -> None:
        blue, red = shirt(9, 3, 4), shirt(4, 5, 6)
        self.clip["detailAt"] = 5
        for rows in ([blue, red], [red, blue]):
            with patch("reviewer.packet.INPUT_LIMIT", 14_000):
                q = self.question(tracks=rows)
            self.assertLessEqual(q.input_bound(), 14_000)
            self.assertEqual([f.at for f in q.frames], [0, 3, 4, 5, 6, 7])
            self.assertIn("crop blue #0", q.checks)
            self.assertIn("crop red #0", q.checks)

    def test_practice_needs_two_actual_frames_at_least_400_ms_apart(self) -> None:
        scope = replace(self.scope, kind="practice")
        for end in (5.399999, 5.4):
            self.frames[6] = replace(self.frames[6], at=end)
            q = self.question(scope, tracks=[shirt(9, 5, end)])
            self.assertEqual({5, end} <= {f.at for f in q.frames}, end == 5.4)

    def test_unsafe_pairs_leave_gap_filling_unchanged(self) -> None:
        blue = shirt(9, 3, 6)
        hint = {"number": "0", "sweater": 9, "at": [3, 6]}
        incomplete = shirt(4, 1, 2, 6)
        incomplete.update(numberEvidence=[1, 2], sweaterEvidence=[1, 2])
        cases = {
            "same print": [blue, shirt(9, 1, 2)],
            "unknown kit": [blue, shirt(0, 1, 2)],
            "incomplete overlap": [blue, incomplete],
            "split across tracks": [shirt(9, 3), shirt(9, 6)],
            "unavailable": [shirt(9, 3, 6.01)],
            "missing observation": [dict(blue, observations=blue["observations"][:-1])],
            "missing box": [dict(blue, observations=[{"at": 3}, blue["observations"][1]])],
            "duplicate box": [dict(blue, observations=blue["observations"] * 2)],
            "unconfirmed color": [dict(blue, sweaterEvidence=[3])],
            "no digits": [dict(blue, numberEvidence=[])],
            "not simultaneous": [
                dict(shirt(9, 1, 2, 3, 6), numberEvidence=[3, 6], sweaterEvidence=[1, 2])
            ],
            "carried only": [dict(blue, number=None, numberEvidence=[], visual=hint)],
            "carried rival": [blue, dict(blue, number=None, numberEvidence=[], visual=hint)],
            "number conflict": [dict(blue, visual=dict(hint, number="19"))],
            "color conflict": [dict(blue, visual=dict(hint, sweater=4))],
        }
        for name, rows in cases.items():
            with self.subTest(name=name):
                self.assertEqual(
                    self.question(tracks=rows).frames,
                    self.question(tracks=rows, visualChecks=False).frames,
                )

    def test_batch_dispute_only_vetoes_that_color(self) -> None:
        duplicate = shirt(9, 1, 2)
        other = dict(self.clip, id="another", tracks=[duplicate, dict(duplicate)])
        scope = batch_scope(self.scope, [self.clip, other])
        self.assertEqual(scope.disputed, {(0, 9)})
        self.assertEqual(self.question(scope), self.question(visualChecks=False))
        q = self.question(scope, tracks=[shirt(4, 3, 6)])
        self.assertIn("crop red #0", q.checks)

    def test_dropping_a_picture_cannot_hide_a_competing_wearer_from_checks(self) -> None:
        first, later = shirt(9, 1, 2), shirt(9, 3, 6)
        for rows in ([first, later], [later, first]):
            clip = dict(self.clip, tracks=rows)
            self.assertEqual(batch_scope(self.scope, [clip]), self.scope)
            self.assertEqual(self.question(tracks=rows).checks, "")
        carried: Record = dict(
            later,
            number=None,
            numberEvidence=[],
            visual={"number": "0", "sweater": 9, "at": [3, 6]},
        )
        self.assertEqual(self.question(tracks=[first, carried]).checks, "")
        carried["observations"] = first["observations"]
        carried["visual"]["at"] = [1, 2]
        self.assertIn("track blue #0", self.question(tracks=[carried]).checks)

    def test_hint_references_exclude_an_unclear_overlap_between_confirmed_colors(self) -> None:
        blue = shirt(9, 1, 2, 3)
        red = dict(shirt(4, 1, 3, 5), numberEvidence=[3, 5], sweaterEvidence=[3, 5])
        q = self.question(tracks=[blue, red])
        sent = [f.at for f in q.frames]
        self.assertIn(1, sent)
        self.assertIn(
            f"crop blue #0 {sent.index(2) + 1}@50,20 {sent.index(3) + 1}@50,20", q.checks
        )
        self.assertIn("crop red #0", q.checks)

    def test_game_preserves_required_uniform_and_only_uses_confirmed_own_side(self) -> None:
        own = dict(
            shirt(9, 1, 4, 6, 7), side="home", sideEvidence=[1, 4, 6, 7], numberEvidence=[4, 6]
        )
        for kind in ("game", "playoff"):
            scope = replace(self.scope, kind=kind, colors=COLORS)
            rival = dict(own, side="away")
            q = self.question(scope, tracks=[own, rival])
            self.assertLessEqual({0, 1, 4, 6, 7}, {f.at for f in q.frames})
            self.assertIn("crop home #0", q.checks)
            for blocker in (dict(rival, side=None), dict(rival, sideEvidence=[4]), own):
                rows = [own, blocker]
                self.assertEqual(
                    self.question(scope, tracks=rows),
                    self.question(scope, tracks=rows, visualChecks=False),
                )
            same = replace(scope, colors={**COLORS, "away": COLORS["home"]})
            self.assertEqual(
                self.question(same, tracks=[own]),
                self.question(same, tracks=[own], visualChecks=False),
            )

    def test_strict_opt_in_and_existing_routes(self) -> None:
        plain = self.question(visualChecks=False)
        for flag in (None, False, 1, "true"):
            self.assertEqual(self.question(visualChecks=flag), plain)
        observed = dict(
            shirt(9, 0, 3, 6, 7, number="23"),
            side="home",
            sideEvidence=[0, 3, 6, 7],
            numberEvidence=[3, 6],
        )
        for level, kind, angle in (
            ("own", "practice", "goalie"),
            ("medium", "game", "rink"),
            ("deep", "playoff", "rink"),
        ):
            scope = replace(self.scope, level=level, kind=kind, colors=COLORS)
            self.assertEqual(
                self.question(scope, angle=angle, tracks=[observed]),
                self.question(scope, angle=angle, tracks=[observed], visualChecks=False),
            )
        for color in (None, 4, 9):
            linked = replace(self.scope, links={(23, color): False})
            self.assertEqual(self.question(linked).frames, plain.frames)

    def test_no_optional_anchor_or_check_can_displace_required_views(self) -> None:
        self.assertEqual(INPUT_LIMIT, 15_000)
        required = [f for f in self.frames if f.at in (0, 2, 4, 7)]
        base = packet(self.scope, self.clip, required, self.registry, [])
        with patch("reviewer.packet.INPUT_LIMIT", base.input_bound()):
            self.assertEqual(self.question(), base)
        with (
            patch("reviewer.packet.INPUT_LIMIT", base.input_bound() - 1),
            self.assertRaisesRegex(ReviewError, "^packet_limit$"),
        ):
            self.question()
