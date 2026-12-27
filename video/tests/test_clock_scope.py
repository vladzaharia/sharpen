"""Scheduled review boundaries, using synthetic exposures and offline model replies."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import unittest
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import cv2 as cv
import numpy as np
import reviewer
import vision
from app import asking
from processor.director import direct_replay
from processor.job import execute
from reviewer.contract import Record
from reviewer.packet import packet
from test_processor import FEED, START, answer, request
from test_replay_encoder import inspect
from vision import media
from vision.media import Image


def _film(path: Path, rate: str = "10", count: int = 40, filters: str = "null") -> bytes:
    """A skater and an independent ordinal on every picture, with a nonzero video epoch."""

    def frame(i: int) -> bytes:
        image = np.full((320, 640, 3), 225, np.uint8)
        image[:112] = 38
        x = 55 + round(i * 40 / Fraction(rate)) % 480
        image[136:210, x : x + 32] = (20, 20, 180)
        for k, bit in enumerate(f"{i:012b}"):
            image[:16, k * 8 : k * 8 + 8] = int(bit) * 255
        return image.tobytes()

    with subprocess.Popen(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-video_size",
            "640x320",
            "-pix_fmt",
            "bgr24",
            "-framerate",
            rate,
            "-i",
            "pipe:0",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=8000:cl=mono",
            "-shortest",
            "-vf",
            filters,
            "-fps_mode",
            "passthrough",
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "libx264",
            "-threads:v",
            "1",
            "-g",
            "30",
            # setpts clears frame durations in FFmpeg 7; keep the last picture's.
            "-bsf:v",
            f"setts=pts=PTS:dts=DTS:duration='if(DURATION,DURATION,1/({rate})/TB)'",
            "-output_ts_offset",
            "1.25",
            str(path),
        ],
        stdin=subprocess.PIPE,
    ) as encoder:
        assert encoder.stdin
        with encoder.stdin:
            for i in range(count):
                encoder.stdin.write(frame(i))
        if encoder.wait():
            raise RuntimeError("Synthetic video failed")
    return path.read_bytes()


def _ordinal(image: Image) -> int:
    return sum(int(value > 127) << (11 - i) for i, value in enumerate(image[8, 4:96:8, 0]))


def _jpeg(data: bytes) -> int:
    image = cv.imdecode(np.frombuffer(data, np.uint8), cv.IMREAD_COLOR)
    assert image is not None
    return _ordinal(np.asarray(image, dtype=np.uint8))


def _movie(path: Path) -> list[int]:
    # Ignore edit lists, so even a hidden preroll or trailing picture would be counted.
    pixels = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-ignore_editlist",
            "1",
            "-i",
            str(path),
            "-vf",
            "crop=96:16:0:0",
            "-fps_mode",
            "passthrough",
            "-threads:v",
            "1",
            "-pix_fmt",
            "bgr24",
            "-f",
            "rawvideo",
            "pipe:1",
        ]
    )
    return [_ordinal(view) for view in np.frombuffer(pixels, np.uint8).reshape(-1, 16, 96, 3)]


class ClockScopeTests(unittest.TestCase):
    film: bytes

    @classmethod
    def setUpClass(cls) -> None:
        with tempfile.TemporaryDirectory() as temp:
            cls.film = _film(Path(temp) / "film.mp4")

    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH=""))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.review = self.enterContext(
            patch("reviewer.review", wraps=asking(reviewer.review, answer))
        )
        self.packet = self.enterContext(patch("reviewer.packet", wraps=packet))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()

    def run_job(self, job: Record, *films: bytes) -> Record:
        self.run_root = Path(tempfile.mkdtemp(dir=self.root))
        raw = self.run_root / "raw"
        raw.mkdir()
        for i, data in enumerate(films):
            (raw / ("cache" if job["upgrade"] else str(i))).write_bytes(data)
        self.review.reset_mock()
        self.packet.reset_mock()
        return execute(self.run_root, job)

    def test_own_and_scout_only_send_and_export_scheduled_exposures(self) -> None:
        feed = {**FEED, "offset": -0.55, "panorama": True}
        for level in ("own", "medium", "deep"):
            options = {"archiveFirst": True} if level == "own" else {}
            job = request(level=level, endsAt=START + 2, feeds=[feed], **options)
            with (
                self.subTest(level=level),
                patch("vision.panorama.players", wraps=vision.panorama.players) as detector,
            ):
                result = self.run_job(job, self.film)
                self.assertEqual(result["state"], "complete", result)
                report = result["coverage"]
                self.assertEqual(report["intervals"], [{"start": 0.05, "end": 2}])
                self.assertEqual((report["sampledFrames"], report["seconds"]), (10, 1.95))
                self.assertEqual(
                    [_ordinal(c.args[1]) for c in detector.call_args_list], list(range(6, 26, 2))
                )
                (clip,) = result["clips"]
                self.assertEqual((clip["start"], clip["end"]), (0.05, 2))
                self.assertTrue(all(0.05 <= read["at"] < 2 for read in clip["reads"]))
                self.packet.assert_called_once()
                for frame in self.packet.call_args.args[2]:
                    ordinal = _jpeg(frame.jpeg)
                    self.assertIn(ordinal, range(6, 26, 2))
                    self.assertAlmostEqual(frame.at, ordinal / 10 - 0.55)
                for file in (clip["id"], "replay/0.mp4"):
                    path = self.run_root / "out" / file
                    self.assertEqual(_movie(path), list(range(6, 26)))
                    self.assertEqual(float(inspect(path)["streams"][0]["duration"]), 1.95)

    def test_fractional_cadence_never_rounds_an_early_picture_into_the_game(self) -> None:
        # Picture 1 is 1/3 microsecond early. Picture 2 is the first eligible one.
        film = _film(self.root / "ntsc.mp4", "30000/1001", 120)
        feed = {**FEED, "seconds": 5, "offset": -0.033367, "panorama": True}
        job = request(archiveFirst=True, endsAt=START + 2, feeds=[feed])
        result = self.run_job(job, film)
        self.assertEqual(result["state"], "complete", result)
        self.assertEqual(result["coverage"]["intervals"], [{"start": 0.033366, "end": 2}])
        (clip,) = result["clips"]
        for file in (clip["id"], "replay/0.mp4"):
            path = self.run_root / "out" / file
            self.assertEqual(_movie(path), list(range(2, 61)))
            self.assertEqual(float(inspect(path)["streams"][0]["duration"]), 1.966634)
        (candidate,) = self.review.call_args.args[0]
        self.assertGreater(candidate["frames"][0]["pts"], 0)
        self.assertEqual(candidate["frames"][0]["at"], clip["start"])
        for frame in self.packet.call_args.args[2]:
            native = _jpeg(frame.jpeg) * Fraction(1001, 30000) - Fraction(33367, 1000000)
            self.assertTrue(0 <= native < 2)
            self.assertAlmostEqual(frame.at, float(native), delta=0.0000005)

    def test_sources_outside_the_game_do_not_mask_a_synchronized_goalie(self) -> None:
        before, after = {**FEED, "offset": -4}, {**FEED, "offset": 2}
        goalie = {**FEED, "angle": "goalie", "offset": 0.4}
        result = self.run_job(
            request(endsAt=START + 2, feeds=[before, after, goalie]), *([self.film] * 3)
        )
        self.assertEqual(result["state"], "complete", result)
        self.assertNotIn("replay", result)
        self.assertEqual(result["coverage"]["intervals"], [{"start": 0.4, "end": 2}])
        (candidate,) = self.review.call_args.args[0]
        self.assertEqual((candidate["inputIndex"], candidate["angle"]), (2, "goalie"))
        self.assertEqual(candidate["end"], 2)
        self.assertTrue(all(0.4 <= f["at"] < 2 for f in candidate["frames"]))

    def test_submillisecond_offset_preserves_first_frame_and_never_rounds_the_end_up(self) -> None:
        # Rounding this directly to milliseconds gives 1. Rounding via
        # microseconds gives 0. Neither should drop the opening exposure.
        feed = {**FEED, "offset": 0.0005001}
        result = self.run_job(request(endsAt=START + 2, feeds=[feed]), self.film)
        self.assertEqual(result["state"], "complete", result)
        self.assertEqual(result["coverage"]["intervals"], [{"start": 0.0005, "end": 2}])
        (clip,) = result["clips"]
        path = self.run_root / "out" / clip["id"]
        self.assertEqual(_movie(path), list(range(20)))
        self.assertEqual(float(inspect(path)["streams"][0]["duration"]), 1.9995)

    def test_variable_rate_preserves_each_native_picture_and_the_final_partial_frame(self) -> None:
        # Alternating 100 and 200 ms intervals. Neither nominal nor average
        # FPS places the start, last image or a sampled marker correctly.
        film = _film(self.root / "variable.mp4", filters="setpts='PTS+floor(N/2)'")
        feed = {**FEED, "seconds": 6, "offset": -0.15, "panorama": True}
        result = self.run_job(request(endsAt=START + 3, feeds=[feed]), film)
        self.assertEqual(result["state"], "complete", result)
        self.assertEqual(result["coverage"]["intervals"], [{"start": 0.15, "end": 3}])
        (clip,) = result["clips"]
        movie = self.run_root / "out" / clip["id"]
        self.assertEqual(_movie(movie), list(range(2, 22)))
        self.assertEqual(float(inspect(movie)["streams"][0]["duration"]), 2.85)
        for frame in self.packet.call_args.args[2]:
            i = _jpeg(frame.jpeg)
            self.assertAlmostEqual(frame.at, (i + i // 2) / 10 - 0.15)

    def test_activity_only_before_and_after_game_cannot_create_review_or_marks(self) -> None:
        film = _film(
            self.root / "empty.mp4",
            count=60,
            filters="drawbox=x=0:y=120:w=640:h=120:color=white:t=fill:enable='between(n,20,39)'",
        )
        feed = {**FEED, "seconds": 6, "offset": -2, "panorama": True}
        for level in ("own", "medium"):
            options = {"archiveFirst": True} if level == "own" else {}
            job = request(level=level, endsAt=START + 2, feeds=[feed], **options)
            with (
                self.subTest(level=level),
                patch("processor.replay_delivery.direct_replay", wraps=direct_replay) as direct,
            ):
                result = self.run_job(job, film)
                self.assertEqual(result["state"], "complete", result)
                self.assertEqual(
                    (result["reviewed"], result["clips"], result["cache"]), (0, [], False)
                )
                self.assertEqual(self.review.call_args.args[0], [])
                self.packet.assert_not_called()
                if level == "own":
                    observations = direct.call_args.args[1]
                    self.assertEqual([row[1] for row in observations], [i / 5 for i in range(10)])
                    self.assertTrue(all(not row[2] for row in observations))
                    self.assertEqual(
                        _movie(self.run_root / "out/replay/0.mp4"), list(range(20, 40))
                    )
                else:
                    direct.assert_not_called()
                    self.assertNotIn("replay", result)

    def test_scrimmage_clock_cannot_span_a_pause_or_invent_a_start(self) -> None:
        film = _film(self.root / "gap.mp4", filters="setpts='PTS+if(gte(N,16),4/TB,0)'")
        for offset, duration, intervals in (
            (-0.25, 7, [(0.05, 1.35), (5.35, 7)]),
            (-2, 6, [(3.6, 6)]),
            (-2, 3, []),
            (0, 3, [(0, 1.6)]),
        ):
            feed = {**FEED, "seconds": 8, "offset": offset, "panorama": True}
            job = request(
                kind="scrimmage", archiveFirst=True, endsAt=START + duration, feeds=[feed]
            )
            with self.subTest(offset=offset, duration=duration):
                result = self.run_job(job, film)
                self.assertEqual(result["state"], "complete", result)
                spans = [{"start": a, "end": b} for a, b in intervals]
                self.assertEqual(result["coverage"]["intervals"], spans)
                self.assertEqual(bool(intervals), "replay" in result)
                if not intervals:
                    self.packet.assert_not_called()
                    self.assertEqual(result["coverage"]["sampledFrames"], 0)

    def test_invalid_coverage_and_boundary_stills_fail_before_dispatch(self) -> None:
        original = vision.process
        for case in ("early", "late", "frame", "track"):

            def invalid(
                inputs: list[Record], root: Path, options: Record, case: str = case, **_: object
            ) -> Record:
                data = original(inputs, root, options)
                report, clip = data["coverage"], data["clips"][0]
                if case == "frame":
                    clip["frames"][-1]["at"] = clip["end"]
                elif case == "track":
                    clip["tracks"][0]["observations"][0]["at"] = -0.1
                else:
                    report["intervals"][0] = (
                        {"start": -1, "end": 3} if case == "early" else {"start": 1, "end": 5}
                    )
                return data

            with self.subTest(case=case), patch("vision.process", side_effect=invalid):
                result = self.run_job(request(endsAt=START + 4), self.film)
                expected = "invalid_clip" if case in ("frame", "track") else "invalid_coverage"
                self.assertEqual(result.get("error"), expected, result)
                self.review.assert_not_called()
                self.assertFalse((self.run_root / "out").exists())

    def test_mux_overrun_fails_the_review_and_preserves_the_early_master(self) -> None:
        run = media._run

        def overrun(command: list[str], index: int, code: str, timeout: int) -> bytes:
            if command[0] == "ffmpeg" and "-bsf:v" in command:
                # Extend the last 50 ms picture to a full 100 ms frame.
                command[command.index("-bsf:v") + 1] = "setts=duration=100000"
            return run(command, index, code, timeout)

        feed = {**FEED, "offset": -0.55, "panorama": True}
        job = request(archiveFirst=True, endsAt=START + 2, feeds=[feed])
        with patch("vision.media._run", side_effect=overrun):
            result = self.run_job(job, self.film)
        self.assertEqual(result.get("error"), "render_failed", result)
        # A movie is made only for a clip that will be shown, so its reading is paid by then.
        self.assertEqual((result["openaiMicros"], result["uncertain"]), (5700, False))
        self.packet.assert_called_once()
        self.assertEqual(result["replay"]["parts"], [{"start": 0.05, "seconds": 1.95}])
        out = self.run_root / "out"
        self.assertEqual(list(out.iterdir()), [out / "replay"])
        self.assertEqual(_movie(out / "replay/0.mp4"), list(range(6, 26)))

    def test_cached_scout_upgrade_only_reuses_bounded_frames(self) -> None:
        film = _film(self.root / "long.mp4", count=200)
        feed = {**FEED, "offset": -1.5, "seconds": 20}
        job = request(level="medium", endsAt=START + 17, feeds=[feed])
        result = self.run_job(job, film)
        self.assertTrue(result.get("cache"), result)
        packet = self.run_root / "packet"
        with ZipFile(packet) as archive:
            manifest = json.loads(archive.read("manifest"))
            self.assertEqual(manifest["coverage"]["intervals"], [{"start": 0, "end": 17}])
            for i, clip in enumerate(manifest["clips"]):
                self.assertTrue(0 <= clip["start"] < clip["end"] <= 17)
                self.assertTrue(all(0 <= t < 17 for t in clip["times"]))
                movie = self.root / f"cached-{i}.mp4"
                movie.write_bytes(archive.read(f"clip-{i}"))
                self.assertTrue(all(15 <= k < 185 for k in _movie(movie)))
        upgrade = request(level="deep", feeds=[], endsAt=START + 17, footageMinutes=0, upgrade=True)
        with patch("vision.process", side_effect=AssertionError("unexpected rescan")):
            deep = self.run_job(upgrade, packet.read_bytes())
        self.assertEqual(deep.get("reviewed"), 1, deep)
        self.assertEqual(deep["coverage"], result["coverage"])
        self.assertEqual(deep["clips"][0]["id"], manifest["clips"][0]["id"])
