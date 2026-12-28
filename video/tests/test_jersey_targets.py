"""Only point at a measured shirt in the same private replay exposure."""

from __future__ import annotations

import json
import unittest
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

from processor import job
from processor.citations import annotate
from processor.contract import JobError
from processor.report import CLIP_FIELDS, publish
from reviewer.contract import Record, Scope
from test_reviewer import CHECK_MICROS, PAIR_LIMIT, PAIR_MICROS
from vision.shape import FULL

TIMES = [0.2, 0.4, 0.6]


def wearer(color: int, left: float) -> Record:
    return {
        "id": f"local-{color}",
        "number": "0",
        "numberEvidence": TIMES.copy(),
        "sweater": color,
        "sweaterEvidence": TIMES.copy(),
        "observations": [
            {"at": t, "box": [left + i / 20, 0.2, 0.1, 0.3]} for i, t in enumerate(TIMES)
        ],
    }


class JerseyTargets(unittest.TestCase):
    def setUp(self) -> None:
        self.scope = Scope("own", "scrimmage", "home", {}, {(0, 4): False, (0, 9): False})
        self.blue, self.red = wearer(9, 0.1), wearer(4, 0.6)
        self.original: Record = {
            "id": "cut",
            "angle": "rink",
            "quality": 90,
            "inputIndex": 0,
            "start": 0.2,
            "at": 0.4,
            "end": 0.8,
            "path": "cut/clip.mp4",
            "timeBase": "1/1000",
            "frames": [{"at": t, "pts": round(t * 1000)} for t in TIMES],
            "tracks": [self.red, self.blue],
        }
        self.read: Record = {
            "side": "home",
            "metric": "touch",
            "at": 0.4,
            "observed": True,
            "confidence": 0.95,
            "sideConfidence": 0.98,
            "number": 0,
            "sweater": 9,
            "numberConfidence": 0.99,
            "seenAt": [0.2, 0.6],
        }
        self.result: Record = {
            "reviewed": 1,
            "openaiMicros": PAIR_MICROS,
            "verificationMicros": CHECK_MICROS,
            "clips": [
                {
                    **{k: self.original[k] for k in CLIP_FIELDS},
                    "score": 91,
                    "reads": [self.read],
                }
            ],
        }
        self.replay: Record = {
            "version": 1,
            "seconds": 1,
            "lens": [0, 20, 0],
            "parts": [{"start": 0.2, "seconds": 0.4}, {"start": 0.6, "seconds": 0.4}],
        }
        self.sources = [0, 0]
        self.pano = {0, 1}
        self.enterContext(patch("processor.report.source_path"))
        self.enterContext(patch("processor.report.check_clip"))

    def published(self) -> list[Record]:
        return publish(self.result, [self.original], Path("."), Path("."), self.scope)

    def annotate(self, clips: list[Record]) -> Record:
        annotate(clips, [self.original], self.scope, self.replay, self.sources, self.pano)
        row: Record = clips[0]["reads"][0]
        return row

    def run_job(self) -> Record:
        coverage = {
            "complete": False,
            "mode": "full",
            "sampledFrames": 3,
            "seconds": 1,
            "intervals": [{"start": 0, "end": 1}],
        }
        proposal = {"coverage": coverage, "clips": [self.original]}
        with (
            TemporaryDirectory() as folder,
            patch("processor.job.validate", return_value=self.scope),
            patch("processor.job.acquire", return_value=[{"angle": "rink", "path": "0"}]),
            patch("processor.job.cameras", return_value=(self.pano, self.pano)),
            patch("processor.job.vision.process", return_value=proposal),
            patch("processor.job.reviewer.review", return_value=self.result),
            patch("processor.job.deliver", return_value=(self.replay, self.sources)),
        ):
            root = Path(folder)
            (root / "raw").mkdir()
            output = job.execute(
                root,
                {
                    "level": self.scope.level,
                    "startsAt": 0,
                    "endsAt": 1,
                    "maxClips": 1,
                    "upgrade": False,
                    "openaiMicros": PAIR_LIMIT,
                },
            )
        self.assertEqual(output["state"], "complete", output)
        self.assertEqual(
            (output["openaiMicros"], output["verificationMicros"]), (PAIR_MICROS, CHECK_MICROS)
        )
        self.assertNotIn("anthropicMicros", output)
        self.last_clip = output["clips"][0]
        row: Record = self.last_clip["reads"][0]
        return row

    def test_job_publishes_only_local_centers_for_the_right_zero(self) -> None:
        expected = {**self.read, "jerseyPoints": [[576, 576], [960, 576]]}
        self.read.update(jerseyPoints=[[1, 2], [3, 4]], trackId="private")
        self.assertNotIn("jerseyPoints", self.published()[0]["reads"][0])
        before = deepcopy((self.original, self.replay, self.result))
        self.assertEqual(self.run_job(), expected)
        self.assertEqual((self.original, self.replay, self.result), before)
        self.read["sweater"] = 4
        self.assertEqual(self.run_job()["jerseyPoints"], [[2496, 576], [2880, 576]])

    def test_job_uses_the_native_clip_when_second_exposure_changes_input(self) -> None:
        # 0.2 + 0.4 is just above 0.6 as a float. The second part owns that picture.
        self.sources[1] = 1
        self.assertEqual(self.run_job(), self.read)
        self.assertTrue(self.last_clip.get("sourceOnly"))

    def test_job_uses_the_already_published_archive_when_available(self) -> None:
        with patch("processor.job.OwnArchive") as archive:
            archive.return_value.index = self.replay
            archive.return_value.view = FULL
            archive.return_value.sources = [0, 1]
            self.assertEqual(self.run_job(), self.read)
            self.assertTrue(self.last_clip.get("sourceOnly"))
            archive.return_value.sources = [0, 0]
            self.sources = [0, 1]
            self.assertEqual(self.run_job()["jerseyPoints"], [[576, 576], [960, 576]])

    def test_each_clip_must_match_its_original_input_independent_of_order(self) -> None:
        second = dict(self.original, id="same-clock", inputIndex=1)
        offered = [self.original, second]
        other = dict(self.result["clips"][0], id=second["id"])
        result = dict(self.result, reviewed=2, clips=[other, *self.result["clips"]])
        clips = publish(result, offered, Path("."), Path("."), self.scope)
        annotate(clips, offered, self.scope, self.replay, self.sources, self.pano)
        self.assertEqual(clips[0]["reads"], [self.read])
        self.assertTrue(clips[0]["sourceOnly"])
        self.assertNotIn("sourceOnly", clips[1])
        self.assertEqual(clips[1]["reads"][0]["jerseyPoints"], [[576, 576], [960, 576]])

    def test_no_stale_points_after_a_change_in_camera_evidence(self) -> None:
        clips = self.published()
        self.assertIn("jerseyPoints", self.annotate(clips))
        self.sources[0] = 1
        self.assertNotIn("jerseyPoints", self.annotate(clips))
        self.assertTrue(clips[0]["sourceOnly"])
        self.assertEqual(clips[0]["reads"], [self.read])

    def test_boolean_aliases_do_not_verify_camera_zero(self) -> None:
        clips = self.published()
        with patch.dict(self.original, inputIndex=False):
            self.assertNotIn("seenAt", self.annotate(deepcopy(clips)))
        self.pano = {False}
        self.assertEqual(self.annotate(clips), self.read)

    def test_contiguous_same_input_only_even_at_microsecond_cuts(self) -> None:
        for sources in ([1, 0], [1, 1], [0], [0, False], [0, 0, 0]):
            with self.subTest(sources=sources):
                self.sources = sources
                clips = self.published()
                row = self.annotate(clips)
                self.assertTrue(clips[0].get("sourceOnly"))
                self.assertEqual(row, self.read)
                self.assertNotIn("jerseyPoints", row)
        self.sources = [0, 0]
        self.replay["parts"][0]["seconds"] = 0.399999
        clips = self.published()
        self.assertEqual(self.annotate(clips), self.read)
        self.assertTrue(clips[0].get("sourceOnly"))
        self.replay["parts"] = [
            {"start": 0.2, "seconds": 0.2},
            {"start": 0.4, "seconds": 0.2},
            {"start": 0.6, "seconds": 0.4},
        ]
        self.sources = [0, 1, 0]
        clips = self.published()
        self.assertEqual(self.annotate(clips), self.read)
        self.assertTrue(clips[0].get("sourceOnly"))

    def test_unmapped_switch_after_last_citation_invalidates_the_entire_play(self) -> None:
        # Even a change between the second proof and the final frame of the play matters.
        self.replay.pop("lens")
        self.replay["parts"] = [
            {"start": 0.2, "seconds": 0.599999},
            {"start": 0.799999, "seconds": 0.2},
        ]
        self.sources = [0, 1]
        for cited in (True, False):
            clips = self.published()
            if not cited:
                del clips[0]["reads"][0]["seenAt"]
            self.annotate(clips)
            self.assertTrue(clips[0].get("sourceOnly"))
            self.sources = [0, 0]
            self.annotate(clips)
            self.assertNotIn("sourceOnly", clips[0])
            self.sources = [0, 1]

    def test_same_print_and_unresolved_color_never_select_a_wearer(self) -> None:
        clips = self.published()
        for color in (9, None):
            with self.subTest(color=color), patch.dict(self.red, sweater=color):
                with self.assertRaises(JobError):
                    self.published()
                self.assertNotIn("jerseyPoints", self.annotate(deepcopy(clips)))
        # The endpoints alone cannot resolve a possible switch at the decision.
        self.red["sweaterEvidence"] = [0.2, 0.6]
        self.assertNotIn("jerseyPoints", self.annotate(clips))

    def test_opposite_side_same_number_in_game_needs_no_session_color(self) -> None:
        self.scope = Scope(
            "own",
            "game",
            "home",
            {"home": ("#001122", "#111111"), "away": ("#332211", "#eeeeee")},
            {(0, None): False},
        )
        del self.read["sweater"]
        self.blue.update(side="home", sideEvidence=TIMES.copy())
        self.red.update(side="away", sideEvidence=TIMES.copy())
        self.assertEqual(
            self.annotate(self.published())["jerseyPoints"], [[576, 576], [960, 576]]
        )
        self.red["sideEvidence"] = [0.4]
        with self.assertRaises(JobError):
            self.published()

    def test_two_competing_zeroes_require_the_measured_color_through_the_play(self) -> None:
        self.scope = Scope(
            "own",
            "game",
            "home",
            {"home": ("#001122", "#111111"), "away": ("#332211", "#eeeeee")},
            {(0, None): False},
        )
        del self.read["sweater"]
        self.blue.update(side="home", sideEvidence=TIMES.copy())
        self.red.update(side="away", sideEvidence=TIMES.copy())
        clips = self.published()
        root = Path(self.enterContext(TemporaryDirectory()))
        frames: list[list[Any]] = [
            [
                0,
                20,
                45,
                90,
                [
                    [
                        8,
                        2496 + i * 192,
                        960,
                        384,
                        576,
                        11,
                        20,
                        2,
                        4,
                        int(i > 0),
                        0,
                        0,
                        int(i > 0),
                        int(i < 2),
                        0,
                    ],
                    [
                        3,
                        576 + i * 192,
                        960,
                        384,
                        576,
                        12,
                        20,
                        2,
                        9,
                        int(i > 0),
                        0,
                        0,
                        int(i > 0),
                        int(i < 2),
                        0,
                    ],
                ],
            ]
            for i in range(3)
        ]

        # A record that has everybody somewhere on the ice.
        record = SimpleNamespace(judge=lambda *_: (0.0, 0.0))
        self.enterContext(patch("processor.located._places", return_value=record))

        def check(expected: int | None) -> None:
            annotate(
                clips, [self.original], self.scope, self.replay, self.sources, self.pano, root
            )
            result = clips[0]["reads"][0]
            self.assertEqual(result.get("mapColor"), expected)
            self.assertEqual(result["jerseyPoints"], [[576, 576], [960, 576]])
            self.assertNotIn("sweater", result)

        def write() -> None:
            (root / "0.json").write_text(json.dumps(frames[:2]))
            (root / "1.json").write_text(json.dumps([[*frames[2], 0]]))

        check(None)
        write()
        check(9)
        for index, value in [
            (0, 7),
            (1, 807),
            (7, 1),
            (8, 0),
            (8, 4),
            (12, 0),
            (13, 2),
            (14, 18),
        ]:
            with self.subTest(index=index, value=value):
                mark = frames[1][4][1]
                old = mark[index]
                mark[index] = value
                write()
                check(None)
                mark[index] = old
        for i in range(3):
            # A second matching print anywhere on this exposure vetoes the link.
            frames[i][4][0][8] = 9
            write()
            check(None)
            frames[i][4][0][8] = 4
        write()
        check(9)
        # A skater the record cannot place gives no color.
        with patch.object(record, "judge", return_value=None):
            check(None)
        check(9)
        clips[0]["samples"] = [{"number": 0, "start": 0.4, "end": 0.799999}]
        check(None)
        clips[0]["samples"] = [{"number": 0, "start": 0.2, "end": 0.4}]
        check(9)
        (root / "1.json").write_text(json.dumps([[*frames[2], 1]]))
        check(None)
        (root / "1.json").write_text("not a map")
        check(None)

    def test_overlap_or_invalid_box_on_either_view_withholds_both_points(self) -> None:
        for i in (0, 2):
            for box in (
                [0.19, 0.19, 0.2, 0.2],
                [0, 0, 0, 0],
                [0, 0, 0.1, float("nan")],
                [0, True, 0.1, 0.2],
                [0.95, 0, 0.1, 0.2],
                None,
            ):
                with (
                    self.subTest(i=i, box=box),
                    patch.dict(self.red["observations"][i], box=box),
                ):
                    self.assertEqual(self.annotate(self.published()), self.read)
            with patch.dict(self.blue["observations"][i], box=[0.1, 0.2, -0.1, 0.3]):
                self.assertEqual(self.annotate(self.published()), self.read)
        with patch.dict(self.red["observations"][1], box=self.blue["observations"][1]["box"]):
            self.assertIn("jerseyPoints", self.annotate(self.published()))

    def test_missing_duplicate_or_carried_evidence_cannot_replace_a_measurement(self) -> None:
        clips = self.published()
        self.blue["visual"] = {"number": "0", "sweater": 9, "at": [0.2, 0.6]}
        for field in ("numberEvidence", "sweaterEvidence"):
            with patch.dict(self.blue, {field: [0.2, 0.4]}):
                self.assertNotIn("jerseyPoints", self.annotate(deepcopy(clips)))
        with patch.dict(self.blue["observations"][0], at=0.200001):
            self.assertNotIn("jerseyPoints", self.annotate(deepcopy(clips)))
        with patch.dict(self.original["frames"][2], pts=200):
            self.assertNotIn("jerseyPoints", self.annotate(deepcopy(clips)))
        self.blue["observations"].append(deepcopy(self.blue["observations"][0]))
        self.assertNotIn("jerseyPoints", self.annotate(deepcopy(clips)))

    def test_ordinary_replay_parts_do_not_inherit_a_neighboring_lens(self) -> None:
        self.replay["parts"].insert(0, {"start": 0, "seconds": 0.2, "plain": True})
        self.sources.insert(0, 1)
        self.pano = {0}
        self.assertIn("jerseyPoints", self.annotate(self.published()))
        self.replay["parts"][1]["plain"] = True
        self.assertNotIn("jerseyPoints", self.annotate(self.published()))

    def test_fallback_clip_keeps_the_times_without_targets(self) -> None:
        for replay, pano in ((None, self.pano), (self.replay, set()), (self.replay, self.pano)):
            clips = self.published()
            if replay is self.replay and pano:
                for part in self.replay["parts"]:
                    part["plain"] = True
            annotate(clips, [self.original], self.scope, replay, self.sources, pano)
            self.assertEqual(clips[0]["reads"], [self.read])
        self.replay.pop("lens")
        self.replay["parts"] = [{"start": 0.2, "seconds": 0.8}]
        self.sources = [0]
        self.assertEqual(self.annotate(self.published()), self.read)

    def test_goalie_and_uncited_reads_never_get_positions(self) -> None:
        with patch.dict(self.read):
            del self.read["seenAt"]
            self.assertEqual(self.annotate(self.published()), self.read)
        self.scope = replace(self.scope, kind="practice", links={(0, 9): True})
        self.read["metric"] = "goalieSet"
        for angle in ("rink", "goalie"):
            self.original["angle"] = self.result["clips"][0]["angle"] = angle
            self.assertEqual(self.annotate(self.published()), self.read)

    def test_scouting_keeps_the_existing_pipeline(self) -> None:
        for field in ("number", "numberConfidence", "sweater", "seenAt"):
            del self.read[field]
        self.read.update(metric="scout0", side="away")
        for level in ("medium", "deep"):
            self.scope = replace(self.scope, level=level, kind="game", links={})
            self.sources = [0, 0]
            self.assertEqual(self.run_job(), self.read)
            self.assertNotIn("sourceOnly", self.last_clip)
            self.sources = [0, 1]
            self.assertEqual(self.run_job(), self.read)
            self.assertTrue(self.last_clip["sourceOnly"])
