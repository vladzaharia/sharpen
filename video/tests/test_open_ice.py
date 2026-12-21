"""Open ice accepts a visible skater print, never an account or inferred identity."""

from __future__ import annotations

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from test_control import calls, fixture
from test_processor import FEED, START
from test_processor_charges import recording
from test_reviewer import PAIR_LIMIT, read, vote

from processor.contract import JobError, validate
from processor.report import publish
from reviewer import ReviewError, review
from reviewer.contract import Record, settings
from reviewer.providers import SOL, TERRA


def order(kind: str = "practice") -> Record:
    job = recording(
        kind=kind,
        openIce=True,
        startsAt=START,
        endsAt=START + 4,
        archiveFirst=True,
        screenWindows=1,
        openaiMicros=PAIR_LIMIT + 3_000,
        windowSeconds=840,
    )
    del job["jerseyColors"]
    return job


class ContractTests(unittest.TestCase):
    def test_only_fresh_screened_own_sessions_from_the_recording(self) -> None:
        for kind in ("practice", "scrimmage"):
            job = order(kind)
            scope = validate(job)
            self.assertTrue(scope.session)
            self.assertFalse(scope.links)
            self.assertFalse(scope.assigned(0, False, 9))
            self.assertFalse(scope.allows("goalieSet", "goalie", "home", "rink"))
            self.assertFalse(scope.permits_unit(0, {0, 14}, 9))
            for profile, hold in (
                ("focused", 3_000),
                ("balanced", 16_500),
                ("detailed", 30_000),
            ):
                funded = dict(job, profile=profile, openaiMicros=PAIR_LIMIT + hold)
                validate(funded)
                with self.assertRaisesRegex(JobError, "insufficient_budget"):
                    validate(dict(funded, openaiMicros=PAIR_LIMIT + hold - 1))
            for key in (
                "numbers",
                "expectedSide",
                "screenWindows",
                "archiveFirst",
                "feeds",
                "recording",
            ):
                with self.subTest(missing=key), self.assertRaises((JobError, ReviewError)):
                    validate({k: v for k, v in job.items() if k != key})
            link = {"number": 0, "goalie": False, "color": 9}
            change: Record
            for change in (
                {"openIce": False},
                {"openIce": 1},
                {"openIce": "true"},
                {"openIce": None},
                {"kind": "game"},
                {"kind": "playoff"},
                {"kind": "drop-in"},
                {"level": "medium"},
                {"level": "deep"},
                {"upgrade": True},
                {"expectedSide": "away"},
                {"numbers": [link]},
                {"numbers": None},
                {"numbers": [dict(link, goalie=True)]},
                {"jerseyColors": {}},
                {"jerseyColors": None},
                {"jerseyColors": recording()["jerseyColors"]},
                {"recording": {**job["recording"], "view": "auto"}},
                {"recording": {**job["recording"], "personId": "private"}},
                {"recording": None, "downloads": 0, "feeds": [FEED]},
                {"feeds": [FEED]},
                {"feeds": [dict(FEED, angle="goalie")]},
                {"feeds": [dict(FEED, panorama=True)]},
                {"downloads": 0},
                {"screenWindows": 2},
                {"screenWindows": True},
                {"archiveFirst": 1},
                {"player": "private"},
                {"teamId": "private"},
                {"personId": "private"},
            ):
                with (
                    self.subTest(kind=kind, change=change),
                    self.assertRaises((JobError, ReviewError)),
                ):
                    validate({**job, **change})


class PrintTests(unittest.TestCase):
    def setUp(self) -> None:
        self.v = fixture(self)
        self.v.options.update(openIce=True, kind="scrimmage", numbers=[])
        del self.v.options["jerseyColors"]
        self.v.clip.update(visualChecks=True, start=0, end=3, at=1)
        self.v.images([0, 1, 2])
        self.actor, self.peer = self.v.clip["tracks"]
        for i, track in enumerate(self.v.clip["tracks"]):
            track.update(
                number=str(i * 14),
                sweater=9,
                numberEvidence=[0, 1, 2],
                sweaterEvidence=[0, 1, 2],
                side=None,
                sideEvidence=[],
                observations=[{"at": t, "box": [i / 2, 0.1, 0.1, 0.2]} for t in (0, 1, 2)],
            )
        self.row = read(side="session", number=0, sweater=9)
        del self.row["unit"]
        self.control = calls("session", 0, sweater=[9] * 3, visible=[[0]] * 3)

    def result(self, **changes: object) -> Record:
        phase = "drill" if self.v.options["kind"] == "practice" else "live"
        self.v.answers(
            vote(self.row, phase=phase, control=self.control),
            vote({**self.row, **changes}, phase=phase, control=self.control),
        )
        return self.v.run_review()

    def test_zero_with_two_independent_votes_and_no_number_hint_or_identity(self) -> None:
        for kind in ("practice", "scrimmage"):
            self.v.options["kind"] = kind
            self.v.calls.clear()
            (clip,) = self.result(numberConfidence=92)["clips"]
            self.v.assert_passes(SOL, TERRA)
            first, second = (self.v.calls[i][2] for i in (1, 3))
            self.assertEqual(first["input"], second["input"])
            self.assertNotRegex(json.dumps(first["input"][0]["content"][0]), r"private|#0|#14")
            props = first["text"]["format"]["schema"]["properties"]
            self.assertEqual("event" in props, kind == "scrimmage")
            self.assertNotIn("unit", props["reads"]["items"]["properties"])
            self.assertNotIn(
                "goalieSet", props["reads"]["items"]["properties"]["metric"]["enum"]
            )
            self.assertEqual(
                clip["reads"],
                [
                    {
                        "metric": "touch",
                        "side": "home",
                        "at": 1,
                        "observed": True,
                        "confidence": 0.95,
                        "sideConfidence": 0.96,
                        "number": 0,
                        "sweater": 9,
                        "numberConfidence": 0.92,
                        "seenAt": [0, 2],
                        "sequence": {"before": 0, "after": 2},
                    }
                ],
            )
            self.assertEqual(
                clip["samples"],
                [
                    {
                        "start": i,
                        "end": i + 1,
                        "control": "home",
                        "number": 0,
                        "sweater": 9,
                        "visible": [0],
                    }
                    for i in range(2)
                ],
            )

    def assert_unknown(self, **changes: object) -> None:
        (clip,) = self.result(**changes)["clips"]
        (row,) = clip["reads"]
        self.assertIsNone(row["observed"])
        self.assertEqual(
            set(row), {"metric", "side", "at", "observed", "confidence", "sideConfidence"}
        )
        self.assertNotIn("samples", clip)

    def test_agreement_requires_two_exact_joint_citations_from_both_readers(self) -> None:
        change: Record
        for change in (
            {"number": 14},
            {"number": False},
            {"sweater": 14},
            {"sweater": 0},
            {"numberConfidence": 91},
            {"digits": [1, 1]},
            {"digits": [1, True]},
            {"digits": [1, 2], "kit": [2, 3]},
            {"kit": [2]},
            {"observed": "no"},
            {"observed": "unknown"},
            {"confidence": 79},
        ):
            with self.subTest(change=change):
                self.assert_unknown(**change)
        self.row.update(digits=[1, 2], kit=[1, 2])
        self.assert_unknown(digits=[2, 3], kit=[2, 3])
        self.row.update(observed="no")
        (row,) = self.result()["clips"][0]["reads"]
        self.assertEqual((row["number"], row["sweater"]), (0, 9))
        self.assertIs(row["observed"], False)

    def test_two_votes_cannot_replace_local_digit_color_and_track_evidence(self) -> None:
        original = self.actor.copy()
        change: Record
        for change in (
            {"number": "14"},
            {"sweater": 14},
            {"numberEvidence": [0, True, 2.000001]},
            {"sweaterEvidence": [0, 1], "numberEvidence": [1, 2]},
            {"observations": [original["observations"][i] for i in (0, 2)]},
            {
                "number": None,
                "numberEvidence": [],
                "visual": {"number": "0", "sweater": 9, "at": [0, 1, 2]},
            },
        ):
            with self.subTest(change=change):
                self.actor.update(change)
                self.assert_unknown()
                self.actor.clear()
                self.actor.update(original)

    def test_same_digits_need_locally_distinct_colors_even_at_the_decision(self) -> None:
        self.peer.update(number="0", sweater=14)
        (row,) = self.result()["clips"][0]["reads"]
        self.assertEqual((row["number"], row["sweater"]), (0, 9))
        self.peer.update(sweaterEvidence=[0, 2])
        self.assert_unknown()
        self.peer.update(sweater=None)
        self.assert_unknown()
        self.peer.update(sweater=9, sweaterEvidence=[0, 1, 2])
        self.assert_unknown()

    def test_no_goaltending_or_group_credit(self) -> None:
        for kind in ("practice", "scrimmage"):
            self.v.options["kind"] = kind
            self.row.update(metric="touch", unit=[0, 14])
            (row,) = self.result()["clips"][0]["reads"]
            self.assertNotIn("unit", row)
            for metric in ("goalieSet", "hold", "reset", "scout0"):
                self.row.update(metric=metric)
                self.assertFalse(self.result()["clips"])
            self.v.clip["angle"] = "goalie"
            self.assertEqual(self.result()["reviewed"], 0)
            self.v.clip["angle"] = "rink"

    def test_no_flag_preserves_unlinked_and_assigned_review_rules(self) -> None:
        del self.v.options["openIce"]
        self.row["unit"] = []
        for kind in ("practice", "scrimmage"):
            self.v.options.update(kind=kind, numbers=[])
            (clip,) = self.result()["clips"]
            (row,) = clip["reads"]
            self.assertTrue(row["observed"])
            self.assertNotIn("number", row)
            self.assertNotIn("samples", clip)
            for color in (1, 9):
                self.v.options["numbers"] = [{"number": 0, "color": color, "goalie": False}]
                self.assertEqual("number" in self.result()["clips"][0]["reads"][0], color == 9)

    def test_proven_duplicate_anywhere_in_the_review_batch_vetoes_both_orders(self) -> None:
        v = self.v
        other = deepcopy(v.clip)
        other["id"] = "other"
        other["tracks"][1]["number"] = "0"
        self.result()
        options = dict(v.options, maxClips=2, openaiMicros=PAIR_LIMIT * 2)
        for items in ([v.clip, other], [other, v.clip]):
            result = review(items, v.root, options, transport=v.send)
            self.assertEqual(result["reviewed"], 2)
            for clip in result["clips"]:
                self.assertNotIn("number", clip["reads"][0])
                self.assertNotIn("samples", clip)

    def test_publication_rechecks_direct_citations_and_no_units(self) -> None:
        v = self.v
        result = self.result()
        (row,) = result["clips"][0]["reads"]
        original = row.copy()
        scope = settings(v.options)
        out = v.root / "out"
        out.mkdir()
        (v.root / v.clip["path"]).write_bytes(b"generated")
        with patch("processor.report.check_clip") as check:
            for changes in (
                {"unit": [0, 14]},
                {"metric": "goalieSet"},
                {"number": 14, "sweater": 1},
                {"sweater": False},
                {"seenAt": [1, 1]},
                {"seenAt": [0, 1.01]},
            ):
                row.update(changes)
                with self.subTest(change=changes), self.assertRaises(JobError):
                    publish(result, [v.clip], v.root, out, scope)
                row.clear()
                row.update(original)
            del row["seenAt"]
            with self.assertRaises(JobError):
                publish(result, [v.clip], v.root, out, scope)
            row.update(original)
            self.actor["numberEvidence"] = [0, 1]
            with self.assertRaises(JobError):
                publish(result, [v.clip], v.root, out, scope)
            check.assert_not_called()
            self.actor["numberEvidence"] = [0, 1, 2]
            self.assertEqual(publish(result, [v.clip], v.root, out, scope), result["clips"])
