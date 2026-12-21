"""Only joint blind citations on one locally observed sweater can identify a wearer."""

from __future__ import annotations

import unittest
from copy import deepcopy

from test_control import calls, fixture, session
from test_reviewer import read, vote

from reviewer.contract import Record, settings, topics
from reviewer.evidence import tracks
from reviewer.frames import frames
from reviewer.packet import INPUT_LIMIT, packet


class SweaterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.video = fixture(self)
        session(self.video)
        self.first, self.second = self.video.clip["tracks"]

    def clip(self, **change: object) -> Record:
        actor = read(side="session", sweater=1)
        phase = "drill" if self.video.options["kind"] == "practice" else "live"
        self.video.answers(
            vote(actor, phase=phase, control=calls("session")),
            vote({**actor, **change}, phase=phase, control=calls("session")),
        )
        result: Record = self.video.run_review()["clips"][0]
        return result

    def anonymous(self, clip: Record) -> None:
        (row,) = clip["reads"]
        self.assertTrue(row["observed"])
        self.assertFalse({"number", "unit", "numberConfidence", "sweater"} & row.keys())
        self.assertNotIn("samples", clip)

    def test_both_wearers_in_every_frame_still_require_the_two_blue_votes(self) -> None:
        self.video.options["numbers"][0]["color"] = 9
        self.first["sweater"] = 9
        self.video.clip["tracks"].append(dict(self.first, sweater=1))
        blue = read(side="session", sweater=9)
        white = read(side="session", sweater=1)
        legacy = read(side="session")
        for kind, phase in (("scrimmage", "live"), ("practice", "drill")):
            self.video.options["kind"] = kind
            for a, b in (
                (white, white),
                (white, blue),
                (blue, white),
                (legacy, blue),
                (blue, legacy),
                (legacy, legacy),
            ):
                with self.subTest(kind=kind, first=a.get("sweater"), second=b.get("sweater")):
                    self.video.answers(
                        vote(a, phase=phase, control=calls("session")),
                        vote(b, phase=phase, control=calls("session")),
                    )
                    self.anonymous(self.video.run_review()["clips"][0])
            self.video.answers(
                vote(blue, phase=phase, control=calls("session", sweater=[9] * 3))
            )
            (clip,) = self.video.run_review()["clips"]
            self.assertEqual(clip["reads"][0]["number"], 23)
            self.assertNotIn("unit", clip["reads"][0])
            self.assertEqual(clip["reads"][0]["sweater"], 9)
            self.assertEqual([s["number"] for s in clip["samples"]], [23, 23])
            self.video.clip["tracks"].reverse()

    def test_invalid_or_disagreed_codes_do_not_authorize_an_actor_unit_or_control(self) -> None:
        incorrect: object
        for incorrect in (None, False, True, 0, 2, 17, -1, "1", 1.0, [], {}):
            with self.subTest(sweater=incorrect):
                self.anonymous(self.clip(sweater=incorrect))
        self.anonymous(self.clip(number=14))

    def test_overlapping_numbers_need_distinct_prints_at_the_cited_decision(self) -> None:
        self.video.options["numbers"].append({"number": 23, "goalie": False, "color": 9})
        blue = dict(self.first, sweater=9)
        self.video.clip["tracks"].append(blue)
        self.assertEqual(self.clip()["reads"][0]["sweater"], 1)
        # Two repeated readings on either side cannot bridge a possible switch.
        self.anonymous(self.clip(kit=[1, 3]))
        self.anonymous(self.clip(digits=[1, 3]))
        for track in (blue, self.first):
            for field in ("sweaterEvidence", "numberEvidence"):
                track[field] = [-1, 1]
                self.anonymous(self.clip())
                track[field] = [-1, 0, 1]
        self.video.clip["tracks"].append(dict(blue, sweater=None))
        self.anonymous(self.clip())

    def test_same_number_is_never_enough_to_claim_someone_elses_control(self) -> None:
        v = self.video
        v.options["numbers"].append({"number": 23, "goalie": False, "color": 9})
        v.clip["tracks"].append(dict(self.first, sweater=9))
        white = read(side="session", sweater=1, unit=[])
        blue = read("finish", "session", sweater=9, unit=[])
        for color in (1, 9):
            carrier = calls("session", sweater=[color] * 3)
            v.answers(vote(white, blue, control=carrier))
            (clip,) = v.run_review()["clips"]
            self.assertEqual(
                [(r["number"], r["sweater"]) for r in clip["reads"]], [(23, 1), (23, 9)]
            )
            self.assertEqual([s["sweater"] for s in clip["samples"]], [color, color])
            v.answers(vote(white if color == 9 else blue, control=carrier))
            self.assertNotIn("samples", v.run_review()["clips"][0])
        white_control = calls("session", sweater=[1] * 3)
        blue_control = calls("session", sweater=[9] * 3)
        legacy = calls("session")
        del legacy["sweater"]
        for other in (
            legacy,
            blue_control,
            calls("session", sweater=[1, 9, 1]),
            calls("session", sweater=[1, 0, 1]),
            calls("session", sweater=[1, True, 1]),
            calls("session", sweater=[1, 1]),
            calls("session", sweater=[1, 1, 17]),
        ):
            v.answers(
                vote(white, blue, control=white_control), vote(white, blue, control=other)
            )
            (clip,) = v.run_review()["clips"]
            self.assertEqual(len(clip["reads"]), 2)
            self.assertNotIn("samples", clip)
        v.answers(vote(white, blue, control=calls("session", sweater=[1, 9, 9])))
        (span,) = v.run_review()["clips"][0]["samples"]
        self.assertEqual(
            (span["start"], span["end"], span["number"], span["sweater"]), (0, 1, 23, 9)
        )

    def test_same_number_goalie_and_skater_must_each_match_their_color_and_role(self) -> None:
        v = self.video
        v.options.update(kind="practice")
        v.options["numbers"].append({"number": 23, "goalie": True, "color": 9})
        v.clip["tracks"].append(dict(self.first, sweater=9))
        for metric, color, wrong in (("touch", 1, 9), ("goalieSet", 9, 1)):
            v.answers(vote(read(metric, "session", sweater=color, unit=[]), phase="drill"))
            (row,) = v.reads()
            self.assertEqual((row["number"], row["sweater"]), (23, color))
            v.answers(vote(read(metric, "session", sweater=wrong, unit=[]), phase="drill"))
            self.anonymous(v.run_review()["clips"][0])

    def test_exclusive_roles_distinguish_only_confirmed_colors(self) -> None:
        v = self.video
        v.options["numbers"].append({"number": 23, "goalie": False, "color": 9})
        blue = dict(self.first, sweater=9)
        v.clip["tracks"].append(blue)
        inside = read("onTime", "session", sweater=1, unit=[])
        outside = read("offside", "session", sweater=9, unit=[])
        v.answers(vote(inside, dict(outside, sweater=1)))
        self.assertFalse(v.reads())
        v.answers(vote(inside, outside))
        self.assertEqual([(r["number"], r["sweater"]) for r in v.reads()], [(23, 1), (23, 9)])
        blue["sweaterEvidence"] = [0]
        self.assertFalse(v.reads())

    def test_matching_another_color_on_one_member_drops_unit_and_their_control(self) -> None:
        self.video.options["numbers"][1]["color"] = 16
        self.second["sweater"] = 16
        self.video.answers(vote(read(side="session", sweater=1), control=calls("session", 14)))
        (clip,) = self.video.run_review()["clips"]
        self.assertEqual(clip["reads"][0]["number"], 23)
        self.assertNotIn("unit", clip["reads"][0])
        self.assertNotIn("samples", clip)
        self.video.options["numbers"][1]["color"] = 1
        self.second["sweater"] = 1
        (clip,) = self.video.run_review()["clips"]
        self.assertEqual(clip["reads"][0]["unit"], [14, 23])
        self.assertEqual([s["number"] for s in clip["samples"]], [14, 14])

    def test_private_links_without_color_and_empty_rosters_keep_anonymous_analysis(
        self,
    ) -> None:
        for kind in ("practice", "scrimmage"):
            session(self.video, kind)
            for link in self.video.options["numbers"]:
                del link["color"]
            self.first.update(side="home", sideEvidence=[-1, 0, 1])
            self.anonymous(self.clip())
            self.video.options["numbers"] = []
            self.anonymous(self.clip())
        self.assertEqual(len(self.video.calls), 16)

    def test_one_partner_with_the_wrong_or_missing_color_invalidates_the_whole_unit(
        self,
    ) -> None:
        for color in (None, True, 0, 16, 15, 17, 1.0, "1"):
            self.second["sweater"] = color
            clip = self.clip()
            self.assertNotIn("unit", clip["reads"][0])
            self.assertEqual(clip["reads"][0]["number"], 23)
            self.assertEqual([sample["number"] for sample in clip["samples"]], [23, 23])
        self.second["sweater"] = 1
        self.assertEqual(self.clip()["reads"][0]["unit"], [14, 23])
        del self.video.options["numbers"][1]["color"]
        self.assertNotIn("unit", self.clip()["reads"][0])

    def test_both_analysts_and_local_measurements_must_agree_on_the_same_two_frames(
        self,
    ) -> None:
        for field in ("digits", "kit"):
            for refs in ([], [1], [True, 3], [1, 1], [1, 4]):
                self.anonymous(self.clip(**{field: refs}))
        self.first["sweaterEvidence"] = [-1, 0]
        self.first["numberEvidence"] = [0, 1]
        self.anonymous(self.clip())
        self.first["numberEvidence"] = [-1, 0, 1]
        self.anonymous(self.clip(digits=[2, 3]))
        self.anonymous(self.clip(kit=[2, 3]))
        self.first["sweaterEvidence"] = [-1, 0, 1]
        self.anonymous(self.clip(kit=[1, 2], digits=[2, 3]))
        self.first["sweaterEvidence"] = [False, True]
        self.anonymous(self.clip())
        self.first["sweaterEvidence"] = [-1, 1]
        result = self.clip(kit=[1, 3], digits=[1, 3])
        self.assertEqual(result["reads"][0]["unit"], [14, 23])
        self.assertNotIn("samples", result)

    def test_different_numbers_must_share_the_same_cited_frames_for_a_unit(self) -> None:
        self.first["sweaterEvidence"] = [-1, 0]
        self.second["sweaterEvidence"] = [0, 1]
        clip = self.clip()
        self.assertEqual(clip["reads"][0]["number"], 23)
        self.assertNotIn("unit", clip["reads"][0])
        self.assertEqual([sample["start"] for sample in clip["samples"]], [-1])
        self.first["observations"] = [{"at": -1}, {"at": 1}]
        self.first["sweaterEvidence"] = [-1, 1]
        self.anonymous(self.clip())

    def test_unknown_duplicate_blocks_credit_even_when_only_one_track_has_matching_proof(
        self,
    ) -> None:
        rival = deepcopy(self.first)
        self.video.clip["tracks"].insert(0, rival)
        for change in (
            {},
            {"sweater": None},
            {"sweater": 0},
            {"sweater": 2, "sweaterEvidence": []},
            {"sweater": 2, "sweaterEvidence": [-1]},
            {"sweater": 2, "sweaterEvidence": [-1, 0], "numberEvidence": [0, 1]},
            {"sweater": 2, "observations": []},
        ):
            with self.subTest(change=change):
                rival.update(self.first)
                rival.update(change)
                self.anonymous(self.clip())

    def test_confirmed_other_color_cannot_supply_missing_control_even_when_linked(self) -> None:
        other = dict(self.first, sweater=2)
        self.video.clip["tracks"].insert(0, other)
        self.first["sweaterEvidence"] = [-1, 0]
        for _ in range(2):
            result = self.clip()
            self.assertEqual(result["reads"][0]["unit"], [14, 23])
            self.assertEqual([span["start"] for span in result["samples"]], [-1])
            self.video.clip["tracks"].reverse()
        self.video.options["numbers"].append({"number": 23, "goalie": False, "color": 2})
        result = self.clip()
        self.assertEqual(result["reads"][0]["sweater"], 1)
        self.assertEqual([span["start"] for span in result["samples"]], [-1])
        self.video.options["numbers"].append({"number": 23, "goalie": False, "color": 1})
        self.anonymous(self.clip())

    def test_zero_is_a_real_sweater_number_in_a_unit_and_at_control_endpoints(self) -> None:
        self.first["number"] = "0"
        self.video.options["numbers"][0]["number"] = 0
        actor = read(side="session", number=0, unit=[14, 0], sweater=1)
        self.video.answers(vote(actor, control=calls("session", 0, visible=[[0, 14]] * 3)))
        (clip,) = self.video.run_review()["clips"]
        self.assertEqual(clip["reads"][0]["unit"], [0, 14])
        self.assertEqual(clip["reads"][0]["number"], 0)
        self.assertEqual([span["number"] for span in clip["samples"]], [0, 0])
        self.first["sweater"] = 2
        self.anonymous(self.video.run_review()["clips"][0])

    def test_duplicate_visible_zero_invalidates_only_incident_session_intervals(self) -> None:
        v = self.video
        for track, link, color in zip(
            v.clip["tracks"], v.options["numbers"], (4, 9), strict=True
        ):
            link.update(number=0, color=color)
            track.update(number="0", sweater=color)
        red = read("touch", "session", number=0, sweater=4, unit=[])
        blue = read("finish", "session", number=0, sweater=9, unit=[])

        def answer(visible: list[list[int]]) -> Record:
            control = calls("session", 0, sweater=[9] * 3, visible=visible)
            return vote(red, blue, control=control)

        clean = answer([[0], [0], [0]])
        v.answers(clean)
        (baseline,) = v.run_review()["clips"]
        self.assertEqual(
            [(r["number"], r["sweater"]) for r in baseline["reads"]], [(0, 4), (0, 9)]
        )
        first, last = baseline["samples"]
        for span in (first, last):
            self.assertEqual((span["number"], span["sweater"], span["visible"]), (0, 9, [0]))
        for index, expected in enumerate(([last], [], [first])):
            visible = [[0], [0], [0]]
            visible[index].append(0)
            ambiguous = answer(visible)
            for a, b in ((clean, ambiguous), (ambiguous, clean), (ambiguous, ambiguous)):
                with self.subTest(index=index, left=a is clean, right=b is clean):
                    v.answers(a, b)
                    (clip,) = v.run_review()["clips"]
                    self.assertEqual(clip["reads"], baseline["reads"])
                    self.assertEqual(clip.get("samples", []), expected)

    def test_goalie_needs_the_same_kit_evidence_and_has_no_unit_or_control(self) -> None:
        self.video.options["kind"] = "practice"
        self.video.options["numbers"][0]["goalie"] = True
        self.video.clip["angle"] = "goalie"
        self.video.answers(vote(read("goalieSet", "session", sweater=1), phase="drill"))
        row = self.video.reads()[0]
        self.assertEqual(row["number"], 23)
        self.assertNotIn("unit", row)
        self.first["sweater"] = 2
        self.anonymous(self.video.run_review()["clips"][0])
        self.first["sweater"] = 1
        self.video.answers(vote(read("goalieSet", "session", sweater=1, kit=[]), phase="drill"))
        self.anonymous(self.video.run_review()["clips"][0])

    def test_hd_packet_reserves_the_joint_pair_without_roster_or_track_hints(self) -> None:
        v = self.video
        times: list[float] = [0, 1, 2, 3, 4, 5, 6, 7]
        v.images(times, 1280, 720)
        v.clip.update(start=0, end=8, at=4, detailAt=3, tracks=[self.first])
        self.first.update(
            id="private-track",
            observations=[{"at": t} for t in times],
            numberEvidence=[1, 2, 5, 6],
            sweaterEvidence=[2, 5],
        )
        scope = settings(v.options)
        q = packet(
            scope, v.clip, frames(v.clip, v.root.resolve()), topics(), tracks(v.clip, scope)
        )
        self.assertLessEqual(q.input_bound(), INPUT_LIMIT)
        sent = [f.at for f in q.frames]
        self.assertGreaterEqual(len(sent), 7)
        self.assertLessEqual({0, 2, 3, 4, 5, 7}, set(sent))
        self.assertIn("sweater color", q.prompt)
        for hint in ("home", "away", "private-track", "23", "#14", "kit=[]"):
            self.assertNotIn(hint, q.prompt)
        refs = [sent.index(t) + 1 for t in (2, 5)]
        actor = read(
            side="session",
            sweater=1,
            decision=sent.index(4) + 1,
            after=len(sent),
            kit=refs,
            digits=refs,
            unit=[],
        )
        v.answers(vote(actor))
        self.assertEqual(v.reads()[0]["number"], 23)
        self.assertEqual(len(v.calls), 4)
        self.assertEqual(v.calls[1][2]["input"][0]["content"][0]["text"], q.prompt)
        self.assertEqual(v.calls[3][2]["messages"][0]["content"][0]["text"], q.prompt)


class CompetitionTests(unittest.TestCase):
    def test_duplicate_visibility_in_a_competitive_game_still_rejects_the_series(self) -> None:
        v = fixture(self)
        v.answers(vote(read(), control=calls(visible=[[23], [23], [23, 23]])))
        (clip,) = v.run_review()["clips"]
        self.assertNotIn("samples", clip)
        self.assertEqual(clip["reads"][0]["number"], 23)

    def test_separately_repeated_but_disjoint_kit_and_digits_never_identify_a_player(
        self,
    ) -> None:
        v = fixture(self)
        for goalie in (False, True):
            v.options["numbers"][0]["goalie"] = goalie
            v.clip["angle"] = "goalie" if goalie else "rink"
            actor = read("hold" if goalie else "touch")
            v.answers(vote(actor))
            first = v.clip["tracks"][0]
            first.update(sideEvidence=[-1, 0], numberEvidence=[0, 1])
            self.assertNotIn("number", v.reads()[0])
            first.update(sideEvidence=[-1, 0, 1], numberEvidence=[-1, 0, 1])
            self.assertEqual(v.reads()[0]["number"], 23)
            v.answers(vote(actor), vote(dict(actor, kit=[1, 2], digits=[2, 3])))
            row = v.reads()[0]
            self.assertNotIn("number", row)
            self.assertNotIn("unit", row)

    def test_only_repeated_opposite_kit_on_the_same_digits_can_rule_out_a_competitor(
        self,
    ) -> None:
        v = fixture(self)
        rival = dict(v.clip["tracks"][0], side=None, sweater=1, sweaterEvidence=[-1, 0, 1])
        v.clip["tracks"].append(rival)
        self.assertNotIn("number", v.reads()[0])
        rival.update(side="away", sideEvidence=[-1])
        self.assertNotIn("number", v.reads()[0])
        rival["sideEvidence"] = [-1, 1]
        self.assertEqual(v.reads()[0]["number"], 23)
