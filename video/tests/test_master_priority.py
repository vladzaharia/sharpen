"""Synthetic replay masters and real vision, with no recording or review calls."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import vision
from processor.job import execute
from processor.replay_plan import plan
from test_panorama import _movie
from test_processor import FEED, START, request, synthetic
from test_replay_encoder import feed
from vision.media import Record, Source
from vision.tracking import scan
from vision.shape import Shape

PANO = {**FEED, "panorama": True}


class MasterPriorityTests(unittest.TestCase):
    pano: Path
    blank: Path
    flat: Path

    @classmethod
    def setUpClass(cls) -> None:
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.pano = Path(temp.name) / "pano.mp4"
        cls.blank = Path(temp.name) / "blank.mp4"
        cls.flat = Path(temp.name) / "ordinary.mp4"
        _movie(cls.pano, size="640:320", count=40)
        _movie(cls.blank, size="640:320", count=40, blank=True)
        synthetic(cls.flat)

    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH=""))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.enterContext(
            patch("processor.media._download", side_effect=AssertionError("download"))
        )
        self.review = self.enterContext(
            patch(
                "reviewer.review",
                return_value={
                    "clips": [],
                    "reviewed": 0,
                    "openaiMicros": 0,
                    "verificationMicros": 0,
                },
            )
        )

    def run_job(self, work: Record, *files: Path) -> tuple[Record, list[Source]]:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        raw = self.root / "raw"
        raw.mkdir()
        for i, path in enumerate(files):
            (raw / str(i)).write_bytes(path.read_bytes())
        with patch("vision.index.scan", wraps=scan) as scanned:
            result = execute(self.root, work)
        self.assertEqual(result["state"], "complete", result)
        self.assertEqual((result["openaiMicros"], result["verificationMicros"]), (0, 0))
        self.assertNotIn("anthropicMicros", result)
        return result, [call.args[0] for call in scanned.call_args_list]

    def test_marked_duplicate_has_its_own_observations_and_review_in_either_order(self) -> None:
        for early, feeds, winner in (
            (True, [FEED, PANO], 1),
            (False, [PANO, FEED], 0),
            (False, [FEED, PANO, PANO], 1),
        ):
            with self.subTest(feeds=feeds, early=early):
                work = request(feeds=feeds)
                if early:
                    work["archiveFirst"] = True
                result, scanned = self.run_job(work, *[self.pano] * len(feeds))
                self.assertEqual([s.index for s in scanned], [winner])
                self.assertEqual(scanned[0].panorama, Shape((640, 320)))
                (clip,) = self.review.call_args.args[0]
                self.assertEqual((clip["inputIndex"], clip["angle"]), (winner, "rink"))
                self.assertEqual(result["coverage"]["sampledFrames"], 20)
                self.assertEqual(result["coverage"]["seconds"], 4)
                self.assertEqual(result["replay"]["parts"], [{"start": 0, "seconds": 4}])
                ticks = json.loads((self.root / "out/replay/0.json").read_bytes())
                self.assertEqual(len(ticks), 20)
                self.assertTrue(any(t[4] for t in ticks))

    def test_provider_priority_matches_replay_for_exact_copies_only(self) -> None:
        for file, upload, view, winner, mapped in (
            (self.pano, PANO, "pano", 1, True),
            (self.pano, FEED, "pano", 1, True),
            (self.flat, PANO, "pano", 1, False),
            (self.pano, PANO, "auto", 0, True),
            (self.pano, FEED, "auto", 0, False),
        ):
            # Inject a local, already trimmed block after the upload.
            sources = [feed(file), feed(file)]
            with (
                self.subTest(file=file.name, upload=upload, view=view),
                patch("processor.job.acquire", return_value=sources),
            ):
                work = request(
                    feeds=[upload],
                    endsAt=START + 4,
                    downloads=1,
                    archiveFirst=True,
                    recording={"view": view, "venue": "rink", "surface": "ice"},
                )
                _, parts = plan(sources, work, [])
                self.assertEqual([part.clock.source.index for part in parts], [winner])
                result, scanned = self.run_job(work)
                self.assertEqual([s.index for s in scanned], [winner])
                self.assertEqual(result["coverage"]["sampledFrames"], 20)
                self.assertEqual("lens" in result["replay"], mapped)

    def test_unrelated_two_to_one_upload_stays_flat_in_its_original_slot(self) -> None:
        work = request(feeds=[FEED, {**PANO, "offset": 4}], endsAt=START + 8, archiveFirst=True)
        result, scanned = self.run_job(work, self.pano, self.blank)
        self.assertEqual(
            [(s.index, s.panorama) for s in scanned], [(0, None), (1, Shape((640, 320)))]
        )
        self.assertEqual(result["coverage"]["sampledFrames"], 40)
        first, second = result["replay"]["parts"]
        self.assertIs(first["plain"], True)
        self.assertNotIn("plain", second)
        self.assertFalse((self.root / "out/replay/0.json").exists())
        self.assertTrue((self.root / "out/replay/1.json").exists())
        (ordinary,) = self.review.call_args.args[0]
        (baseline,) = vision.process(
            [feed(self.pano)], self.root, {"maxClips": 1, "gameSeconds": 8}
        )["clips"]
        for key in ("inputIndex", "angle", "quality", "score", "route"):
            self.assertEqual(ordinary[key], baseline[key], key)

    def test_shifted_copy_never_relabels_or_doubles_the_first_usable_window(self) -> None:
        for offset in (4, 0.0000001):
            with self.subTest(offset=offset):
                work = request(feeds=[FEED, {**PANO, "offset": offset}], archiveFirst=True)
                result, scanned = self.run_job(work, self.pano, self.pano)
                self.assertEqual([(s.index, s.panorama) for s in scanned], [(0, None)])
                self.assertEqual(result["coverage"]["sampledFrames"], 20)
                self.assertEqual(result["coverage"]["intervals"], [{"start": 0, "end": 4}])
                for path in (self.root / "out/replay").glob("*.json"):
                    self.assertFalse(any(t[4] for t in json.loads(path.read_bytes())))

    def test_recording_pause_does_not_mask_a_copy_with_real_in_game_frames(self) -> None:
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        path = root / "gap.mp4"
        _movie(path, size="640:320", count=40, gap=True)
        # The first clock places the whole game in the file's 1.6–5.6 s pause.
        work = request(
            endsAt=START + 3,
            feeds=[{**FEED, "seconds": 8, "offset": -2}, {**PANO, "seconds": 8}],
        )
        result, _ = self.run_job(work, path, path)
        self.assertEqual(result["coverage"]["intervals"], [{"start": 0, "end": 1.6}])
        self.assertEqual(result["coverage"]["sampledFrames"], 8)
        ticks = json.loads((self.root / "out/replay/0.json").read_bytes())
        self.assertTrue(any(t[4] for t in ticks))

    def test_duplicate_keeps_group_position_and_never_promotes_the_goalie(self) -> None:
        work = request(feeds=[FEED, {**FEED, "angle": "goalie"}, PANO])
        result, scanned = self.run_job(work, self.pano, self.blank, self.pano)
        self.assertEqual(
            [(s.index, s.angle, s.panorama) for s in scanned],
            [(2, "rink", Shape((640, 320))), (1, "goalie", None)],
        )
        self.assertEqual(result["coverage"]["sampledFrames"], 40)
        self.assertEqual(result["coverage"]["seconds"], 4)

    def test_legacy_direct_option_and_first_usable_source(self) -> None:
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        with patch("vision.index.scan", wraps=scan) as scanned:
            result = vision.process(
                [feed(self.pano, -4), feed(self.pano), feed(self.pano)],
                root,
                {"maxClips": 1, "gameSeconds": 4, "panorama": True},
            )
        self.assertEqual([c.args[0].index for c in scanned.call_args_list], [1])
        self.assertEqual(scanned.call_args.args[0].panorama, Shape((640, 320)))
        self.assertEqual(result["coverage"]["sampledFrames"], 20)

    def test_invalid_camera_metadata_fails_before_decoding(self) -> None:
        with patch("vision.probe", side_effect=AssertionError("unexpected probe")):
            for value in (1, "true", None):
                with self.assertRaisesRegex(vision.VisionError, "invalid_options"):
                    vision.process([{"panorama": value}], ".", {"maxClips": 1})
            for value in (True, "0", -1, 2):
                with self.assertRaisesRegex(vision.VisionError, "invalid_options"):
                    vision.process([{}], ".", {"maxClips": 1, "providerStart": value})
