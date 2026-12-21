"""Source-backed freeze frames from two blind votes, using generated media only."""

from __future__ import annotations

import base64
import math
import os
import unittest
from copy import deepcopy
from functools import partial
from unittest.mock import patch

import reviewer
from processor.contract import JobError
from processor.job import execute
from processor.report import publish, timed_evidence
from reviewer.contract import Record, settings, topics
from reviewer.frames import frames
from reviewer.packet import packet
from reviewer.providers import SOL, TERRA
from test_clock_scope import _film, _jpeg, _movie
from test_control import fixture
from test_processor import FEED, START, request
from test_reviewer import CHECK_MICROS, PAIR_LIMIT, PAIR_MICROS, read, vote

TIMES = [0, 1, 1.250001, 1.333333, 2]


class SequenceDeliveryTests(unittest.TestCase):
    def test_stops_match_both_blind_packets_and_the_exported_scrimmage(self) -> None:
        # Each picture carries its own ordinal. The source epoch and game offset differ.
        video = fixture(self)
        root = video.root.resolve()
        raw = root / "raw"
        raw.mkdir()
        (raw / "0").write_bytes(_film(root / "source.mp4"))
        feed = {**FEED, "offset": -0.55, "panorama": True}
        job = request(kind="scrimmage", endsAt=START + 2, feeds=[feed])
        video.answers(vote(read(side="session", kit=[], number=-1, digits=[], unit=[])))
        with (
            patch.dict(os.environ, HONE_YOLOX_PATH=""),
            patch("socket.socket", side_effect=AssertionError("network")),
            patch("reviewer.review", wraps=partial(reviewer.review, transport=video.send)),
        ):
            result = execute(root, job)
        self.assertEqual(result["state"], "complete", result)
        (clip,) = result["clips"]
        (row,) = clip["reads"]
        stops = [row["sequence"]["before"], row["at"], row["sequence"]["after"]]
        video.assert_passes(SOL, TERRA)
        self.assertEqual(
            (result["openaiMicros"], result["verificationMicros"]), (PAIR_MICROS, CHECK_MICROS)
        )
        _, first, _, second = [call[2] for call in video.calls]
        a = first["input"][0]["content"][1:4]
        b = second["input"][0]["content"][1:4]
        ordinals = [_jpeg(base64.b64decode(f["image_url"].split(",")[1])) for f in b]
        self.assertEqual(
            ordinals, [_jpeg(base64.b64decode(f["image_url"].split(",")[1])) for f in a]
        )
        self.assertEqual(stops, [(i * 100 - 550) / 1000 for i in ordinals])
        self.assertLessEqual(set(ordinals), set(_movie(root / "out" / clip["id"])))


class SequenceTests(unittest.TestCase):
    def setUp(self) -> None:
        video = self.video = fixture(self)
        video.clip.update(start=0, at=1, end=2.5)
        video.images(TIMES)
        for actor in video.clip["tracks"]:
            actor.update(
                observations=[{"at": t} for t in TIMES],
                sideEvidence=TIMES,
                numberEvidence=TIMES,
            )
        self.row = read(before=1, decision=3, after=5)
        video.answers(vote(self.row))
        self.root = video.root.resolve()
        self.out = self.root / "out"
        self.out.mkdir()
        self.check = self.enterContext(patch("processor.report.check_clip"))

    def published(self, result: Record) -> list[Record]:
        source = self.video.clip
        (self.root / source["path"]).write_bytes(b"generated")
        (clip,) = publish(result, [source], self.root, self.out, settings(self.video.options))
        rows: list[Record] = clip["reads"]
        return rows

    def test_scrimmage_cites_submitted_hd_subset_on_the_original_clock(self) -> None:
        video = self.video
        source = [82, 82.2, 82.4, 82.8, 85.100001, 85.133333, 86.5, 89.733333]
        video.options.update(kind="scrimmage", numbers=[], jerseyColors=None)
        video.clip.update(start=82, at=source[4], detailAt=source[5], end=90, tracks=[])
        video.images(source, 1280, 720)
        question = packet(
            settings(video.options), video.clip, frames(video.clip, self.root), topics(), []
        )
        sent = [f.at for f in question.frames]
        self.assertLess(len(sent), len(source))
        decision = sent.index(source[5]) + 1
        video.answers(
            vote(read(side="session", before=decision - 1, decision=decision, after=len(sent)))
        )
        result = video.run_review()
        video.assert_passes(SOL, TERRA)
        self.assertEqual(
            (result["openaiMicros"], result["verificationMicros"]), (PAIR_MICROS, CHECK_MICROS)
        )
        (row,) = self.published(result)
        self.assertEqual(row["at"], source[5])
        self.assertEqual(row["sequence"], {"before": source[4], "after": source[-1]})
        self.assertNotIn("number", row)

    def test_own_decision_and_negative_opponent_read_use_their_own_citations(self) -> None:
        other = read("scout0", "away", before=2, decision=4, after=5, observed="no")
        self.video.answers(vote(self.row, other), vote(other, self.row))
        own, opponent = self.published(self.video.run_review())
        self.assertIs(own["observed"], True)
        self.assertEqual(own["number"], 23)
        self.assertEqual(own["at"], TIMES[2])
        self.assertEqual(own["sequence"], {"before": 0, "after": 2})
        self.assertIs(opponent["observed"], False)
        self.assertNotIn("number", opponent)
        self.assertEqual(opponent["at"], TIMES[3])
        self.assertEqual(opponent["sequence"], {"before": 1, "after": 2})

    def test_scout_and_behind_net_follow_the_same_rule(self) -> None:
        for level, angle, metric in (
            ("medium", "rink", "scout1"),
            ("deep", "rink", "scout0"),
            ("own", "goalie", "goalieSet"),
        ):
            with self.subTest(level=level, angle=angle):
                self.video.options.update(level=level, numbers=[])
                self.video.clip["angle"] = angle
                self.video.answers(
                    vote(read(metric, observed="no", confidence=80, sideConfidence=90))
                )
                (row,) = self.published(self.video.run_review())
                self.assertEqual(row["sequence"], {"before": 0, "after": TIMES[2]})
                self.assertNotIn("number", row)

    def test_disagreement_on_either_side_preserves_the_ordinary_read(self) -> None:
        (ordinary,) = self.video.reads()
        del ordinary["sequence"]
        for change in ({"before": 2}, {"after": 4}, {"before": 2, "after": 4}):
            with self.subTest(change=change):
                second = dict(self.row, sequence={"before": 0, "after": 2}, **change)
                self.video.answers(vote(self.row), vote(second))
                self.assertEqual(self.published(self.video.run_review()), [ordinary])
        self.video.answers(vote(self.row), vote(dict(self.row, decision=2)))
        self.assertEqual(self.video.reads(), [])

    def test_missing_or_invalid_citations_cannot_borrow_another_reads_frames(self) -> None:
        other = read("scout0", "away", before=2, decision=4, after=5)
        for key in ("before", "decision", "after"):
            for value in (None, True, 1.0, 0, 6):
                with self.subTest(key=key, value=value):
                    malformed = other.copy()
                    if value is None:
                        del malformed[key]
                    else:
                        malformed[key] = value
                    self.video.answers(vote(self.row, other), vote(malformed, self.row))
                    (accepted,) = self.published(self.video.run_review())
                    self.assertEqual(accepted["metric"], "touch")
                    self.assertEqual(accepted["sequence"], {"before": 0, "after": 2})

    def test_no_sequence_for_uncertain_or_unscheduled_evidence(self) -> None:
        for change in ({"observed": "no"}, {"observed": "unknown"}, {"confidence": 79}):
            with self.subTest(change=change):
                self.video.answers(vote(self.row), vote({**self.row, **change}))
                (row,) = self.published(self.video.run_review())
                self.assertIsNone(row["observed"])
                self.assertNotIn("sequence", row)
        self.video.answers(vote(self.row))
        for bounds in ({"start": -0.1}, {"start": 0, "end": TIMES[-1]}):
            with self.subTest(bounds=bounds):
                self.video.clip.update(bounds)
                (row,) = self.video.reads()
                self.assertIs(row["observed"], True)
                self.assertNotIn("sequence", row)

    def test_publication_allows_only_the_two_times_and_supports_legacy_rows(self) -> None:
        result = self.video.run_review()
        row = result["clips"][0]["reads"][0]
        expected = deepcopy(row)
        row["sequence"].update(path="private", player="private", decision=1)
        self.assertEqual(self.published(result), [expected])
        del row["sequence"]
        self.assertEqual(self.published(result), [row])

    def test_publication_refuses_forged_sequences_before_export(self) -> None:
        result = self.video.run_review()
        original = deepcopy(result["clips"][0]["reads"][0])
        bad: object
        for bad in (
            None,
            [],
            {},
            {"before": 0},
            {"after": 2},
            {"before": False, "after": 2},
            {"before": True, "after": 2},
            {"before": 0, "after": "2"},
            {"before": math.nan, "after": 2},
            {"before": 0, "after": math.inf},
            {"before": -1, "after": 2},
            {"before": 0, "after": 2.5},
            {"before": TIMES[2], "after": 2},
            {"before": 0, "after": TIMES[2]},
            {"before": 2, "after": 0},
            {"before": 0.5, "after": 2},
            {"before": 0, "after": math.nextafter(2, 0)},
        ):
            with (
                self.subTest(sequence=bad),
                self.assertRaisesRegex(JobError, "^invalid_result$"),
            ):
                result["clips"][0]["reads"][0]["sequence"] = bad
                self.published(result)
        for change in (
            {"at": 1.25},
            {"observed": None},
            {"confidence": 0.79},
            {"sideConfidence": 0.89},
        ):
            with (
                self.subTest(change=change),
                self.assertRaisesRegex(JobError, "^invalid_result$"),
            ):
                result["clips"][0]["reads"][0] = {**original, **change}
                self.published(result)
        self.check.assert_not_called()

    def test_preflight_requires_detail_on_an_actual_interior_frame(self) -> None:
        clip = self.video.clip
        self.assertTrue(timed_evidence(clip))
        for t in TIMES[1:-1]:
            self.assertTrue(timed_evidence(dict(clip, detailAt=t)))
        for bad in (None, False, True, "1", math.nan, 0, 2, math.nextafter(TIMES[2], 0)):
            with self.subTest(detail=bad):
                self.assertFalse(timed_evidence(dict(clip, detailAt=bad)))

    def test_late_bad_detail_blocks_the_whole_batch_before_review(self) -> None:
        batch = self.root / "batch"
        batch.mkdir()
        first = self.video.clip
        second = dict(first, id="next", detailAt=math.nextafter(TIMES[2], 0))
        report = {"intervals": [{"start": 0, "end": 4}]}
        job = request(kind="scrimmage", maxClips=2, openaiMicros=2 * PAIR_LIMIT)
        with (
            patch("processor.job._candidates", return_value=(report, [first, second], None)),
            patch("reviewer.review") as review,
        ):
            result = execute(batch, job)
        self.assertEqual(result["error"], "invalid_clip")
        self.assertFalse(result["committed"])
        self.assertFalse(result["uncertain"])
        self.assertEqual(result["openaiMicros"], 0)
        self.assertNotIn("verificationMicros", result)
        self.assertNotIn("anthropicMicros", result)
        review.assert_not_called()
