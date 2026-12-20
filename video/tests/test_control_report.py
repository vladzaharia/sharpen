"""Exercise the publication boundary, independent of the provider parser."""

from __future__ import annotations

import unittest
from copy import deepcopy
from unittest.mock import patch

from test_control import calls, fixture, session
from test_reviewer import read, vote

from processor.contract import JobError
from processor.report import publish, timed_evidence
from reviewer.contract import Record, settings


class ControlReportTests(unittest.TestCase):
    def setUp(self) -> None:
        self.video = fixture(self)
        self.video.answers(vote(read(), control=calls()))
        self.result = self.video.run_review()
        self.clip = self.result["clips"][0]
        self.root = self.video.root.resolve()
        self.out = self.root / "out"
        self.out.mkdir()
        self.check = self.enterContext(patch("processor.report.check_clip"))

    def publish(self, result: Record) -> Record:
        source = self.video.clip
        (self.root / source["path"]).write_bytes(b"generated")
        (clip,) = publish(result, [source], self.root, self.out, settings(self.video.options))
        return clip

    def invalid(self, result: Record) -> None:
        with self.assertRaises(JobError) as caught:
            self.publish(result)
        self.assertEqual(caught.exception.code, "invalid_result")
        self.check.assert_not_called()

    def test_copies_only_sanitized_fields_and_preserves_legacy_shape(self) -> None:
        expected = deepcopy(self.clip)
        self.clip["samples"][0].update(path="private", carrier=3, raw={"id": "private"})
        self.clip["samples"][0]["visible"].reverse()
        self.assertEqual(self.publish(self.result), expected)
        del self.clip["samples"]
        self.assertEqual(self.publish(self.result), self.clip)

    def test_wrong_clocks_states_and_jerseys_fail_closed_before_export(self) -> None:
        for change in (
            {"start": -2},
            {"start": -0.5},
            {"start": False},
            {"start": 0},
            {"start": 1, "end": 0},
            {"end": 1},
            {"end": 2},
            {"end": float("nan")},
            {"control": "guest"},
            {"control": "session"},
            {"control": "away"},
            {"control": "contested"},
            {"control": None},
            {"number": True},
            {"number": 1},
            {"number": None},
            {"number": 7},
            {"visible": [14]},
            {"visible": [23, 23]},
            {"visible": None},
            {"visible": [23, False]},
            {"visible": [23, 1]},
            {"visible": [23, 14, 1, 2, 3, 4]},
        ):
            with self.subTest(change=change):
                result = deepcopy(self.result)
                result["clips"][0]["samples"][0].update(change)
                self.invalid(result)
        rows: object
        for rows in (None, [None], [{"start": -1}], [{}] * 21, self.clip["samples"][::-1]):
            with self.subTest(rows=rows):
                self.clip["samples"] = rows
                self.invalid(self.result)

    def test_number_is_never_published_without_on_ice_confirmation(self) -> None:
        del self.clip["samples"][0]["visible"]
        self.invalid(self.result)

    def test_requires_a_known_read_and_track_confirmation_on_both_frames(self) -> None:
        for change in (
            {"observed": None},
            {"confidence": 0.79},
            {"sideConfidence": 0.89},
            {"unit": [23, 23]},
            {"unit": [23, 7]},
            {"metric": "goalieSet"},
        ):
            with self.subTest(change=change):
                result = deepcopy(self.result)
                result["clips"][0]["reads"][0].update(change)
                self.invalid(result)
        del self.clip["reads"][0]["unit"]
        self.invalid(self.result)
        for span in self.clip["samples"]:
            span["visible"] = [23]
        self.clip["reads"][0]["numberConfidence"] = 0.91
        self.invalid(self.result)
        self.clip["reads"][0]["numberConfidence"] = 0.95
        self.video.clip["tracks"][0]["numberEvidence"] = [-1, 1]
        self.invalid(self.result)
        for span in self.clip["samples"]:
            del span["visible"], span["number"]
        for track in self.video.clip["tracks"]:
            track["sideEvidence"] = [-1, 1]
        self.invalid(self.result)

    def test_practice_accepts_only_confirmed_personal_control(self) -> None:
        session(self.video, "practice")
        self.video.answers(
            vote(read(side="session", sweater=1), phase="drill", control=calls("session"))
        )
        result = self.video.run_review()
        self.assertEqual(self.publish(result), result["clips"][0])
        self.check.reset_mock()
        sample = result["clips"][0]["samples"][0]
        sample["visible"] = [14, 23]
        self.invalid(result)
        sample.update(visible=[23], control="away")
        self.invalid(result)
        sample.update(control="home")
        del sample["number"]
        self.invalid(result)

    def test_private_reads_are_rechecked_without_samples_or_sequence(self) -> None:
        session(self.video)
        self.video.answers(vote(read(side="session", sweater=1)))
        result = self.video.run_review()
        row = result["clips"][0]["reads"][0]
        self.assertEqual(row["unit"], [14, 23])
        self.assertNotIn("sequence", row)
        first, second = self.video.clip["tracks"]
        change: Record
        for change in (
            {"number": 0},
            {"numberConfidence": 0.91},
            {"confidence": 0.79},
            {"sideConfidence": 0.89},
            {"at": 0.5},
            {"observed": None},
            {"metric": "goalieSet"},
        ):
            with self.subTest(change=change), patch.dict(row, change):
                self.invalid(result)
        for change in (
            {"sweater": None},
            {"sweater": 2},
            {"sweaterEvidence": [1]},
            {"sweaterEvidence": [-1, 0], "numberEvidence": [0, 1]},
            {"observations": [{"at": -1}, {"at": 1}]},
        ):
            with self.subTest(change=change), patch.dict(first, change):
                self.invalid(result)
        with patch.dict(second, sweater=2):
            self.invalid(result)
        with (
            patch.dict(first, sweaterEvidence=[-1, 0]),
            patch.dict(second, sweaterEvidence=[0, 1]),
        ):
            self.invalid(result)
        # Even corroborated digit/color pairs cannot authorize a mixed-color unit.
        with (
            patch.dict(second, sweater=2),
            patch.dict(self.video.options["numbers"][1], color=2),
        ):
            self.invalid(result)
        with patch.dict(row):
            del row["number"], row["numberConfidence"]
            self.invalid(result)
        self.assertEqual(self.publish(result)["reads"], [row])

    def test_two_identical_numbers_do_not_share_a_read_or_a_control_receipt(self) -> None:
        session(self.video)
        self.video.options["numbers"].append({"number": 23, "color": 9, "goalie": False})
        white = self.video.clip["tracks"][0]
        blue = dict(white, sweater=9)
        self.video.clip["tracks"].append(blue)
        for color in (1, 9):
            self.video.answers(
                vote(
                    read(side="session", sweater=color, unit=[]),
                    control=calls("session", sweater=[color] * 3),
                )
            )
            result = self.video.run_review()
            (clip,) = result["clips"]
            (row,) = clip["reads"]
            self.assertEqual((row["number"], row["sweater"]), (23, color))
            self.assertEqual(
                [(s["number"], s["sweater"], s["visible"]) for s in clip["samples"]],
                [(23, color, [23]), (23, color, [23])],
            )
            wrong = 9 if color == 1 else 1
            for obj in (row, clip["samples"][0]):
                for invalid in (True, 0, None, 17, wrong, "9"):
                    with patch.dict(obj, sweater=invalid):
                        self.invalid(result)
                with patch.dict(obj):
                    del obj["sweater"]
                    self.invalid(result)
            self.assertEqual(self.publish(result), clip)
            self.check.reset_mock()

    def test_no_number_only_session_can_export_an_identity_or_control(self) -> None:
        session(self.video)
        self.video.answers(vote(read(side="session", sweater=1), control=calls("session")))
        result = self.video.run_review()
        del self.video.options["numbers"][0]["color"]
        self.invalid(result)
        del result["clips"][0]["samples"]
        self.invalid(result)
        anonymous = self.video.run_review()
        self.assertEqual(self.publish(anonymous), anonymous["clips"][0])

    def test_alternate_sweater_cannot_supply_missing_samples_on_an_accepted_read(self) -> None:
        session(self.video)
        self.video.answers(vote(read(side="session", sweater=1), control=calls("session")))
        result = self.video.run_review()
        first = self.video.clip["tracks"][0]
        competitor = dict(first, sweater=2)
        self.video.clip["tracks"].append(competitor)
        for change in ({"sweater": 1}, {"sweater": None}, {"sweaterEvidence": [-1]}):
            with self.subTest(change=change), patch.dict(competitor, change):
                self.invalid(result)
        with patch.dict(first, sweaterEvidence=[-1, 1]):
            self.invalid(result)
        expected = deepcopy(result["clips"][0])
        result["clips"][0]["reads"][0].update(sweaterEvidence=[0], personId="private")
        self.assertEqual(self.publish(result), expected)

    def test_only_actual_frame_times_can_supply_session_kit_evidence(self) -> None:
        session(self.video)
        source = self.video.clip
        self.assertTrue(timed_evidence(source))
        for times in ([False, True], [0.1], [2], [-2], None, "1"):
            source["tracks"][0]["sweaterEvidence"] = times
            self.assertFalse(timed_evidence(source))

    def test_competitive_skaters_and_goalies_need_joint_evidence_before_export(self) -> None:
        first = self.video.clip["tracks"][0]
        for goalie in (False, True):
            self.video.options["numbers"][0]["goalie"] = goalie
            self.video.clip["angle"] = "goalie" if goalie else "rink"
            self.video.answers(vote(read("hold" if goalie else "touch", unit=[])))
            result = self.video.run_review()
            self.assertEqual(result["clips"][0]["reads"][0]["number"], 23)
            with patch.dict(first, sideEvidence=[-1, 0], numberEvidence=[0, 1]):
                self.invalid(result)
            with patch.dict(first, side=None, sweater=1, sweaterEvidence=[-1, 0, 1]):
                self.invalid(result)
            self.video.options["numbers"][0]["goalie"] = not goalie
            self.invalid(result)

    def test_scout_accepts_both_sides_and_no_identities(self) -> None:
        self.video.options.update(level="deep", numbers=[])
        self.video.answers(vote(read("scout1"), control=calls("away", -1, visible=[[]] * 3)))
        result = self.video.run_review()
        self.assertEqual(self.publish(result), result["clips"][0])
        self.check.reset_mock()
        result["clips"][0]["samples"][0]["visible"] = [23]
        self.invalid(result)
