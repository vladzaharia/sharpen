"""Exercise the publication boundary, independent of the provider parser."""

from __future__ import annotations

import unittest
from copy import deepcopy
from unittest.mock import patch

from processor.contract import JobError
from processor.report import publish
from reviewer.contract import Record, settings
from test_control import calls, fixture
from test_reviewer import read, vote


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
        self.video.options.update(kind="practice", jerseyColors=None)
        self.video.answers(
            vote(read(side="session", kit=[]), phase="drill", control=calls("session"))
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

    def test_scout_accepts_both_sides_and_no_identities(self) -> None:
        self.video.options.update(level="deep", numbers=[])
        self.video.answers(vote(read("scout1"), control=calls("away", -1, visible=[[]] * 3)))
        result = self.video.run_review()
        self.assertEqual(self.publish(result), result["clips"][0])
        self.check.reset_mock()
        result["clips"][0]["samples"][0]["visible"] = [23]
        self.invalid(result)
