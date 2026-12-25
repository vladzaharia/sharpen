"""Native rink sampling with generated video only. No weights, accounts or recordings."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np
from vision import VisionError, process
from vision.detection import Box, Detector, Player
from vision.jersey import palette
from vision.media import Image, Record, decode, probe
from vision.panorama import Top, players, project
from vision.tracking import Tracker
from vision.shape import Shape

Tick = tuple[int, float, list[list[int]], bool]


def _movie(
    path: Path,
    *,
    size: str = "1920:960",
    count: int = 32,
    rate: int | str = 10,
    gap: bool = False,
    blank: bool = False,
) -> Record:
    def frame(i: int) -> bytes:
        image = np.full((320, 640, 3), 225, np.uint8)
        image[:112] = 38
        if not blank:
            x = 140 + 5 * i
            image[136:210, x : x + 32] = (22, 32, 182)
        return image.tobytes()

    filters = f"scale={size}:flags=neighbor"
    if gap:
        filters += ",setpts='PTS+if(gte(N,16),4/TB,0)'"
    subprocess.run(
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
            str(rate),
            "-i",
            "pipe:0",
            "-filter_threads",
            "1",
            "-vf",
            filters,
            "-fps_mode",
            "vfr",
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-threads:v",
            "1",
            # setpts clears frame durations in FFmpeg 7; keep the last picture's.
            "-bsf:v",
            f"setts=pts=PTS:dts=DTS:duration='if(DURATION,DURATION,1/({rate})/TB)'",
            "-output_ts_offset",
            "1.25",
            str(path),
        ],
        input=b"".join(frame(i) for i in range(count)),
        check=True,
    )
    return {"angle": "rink", "offset": -0.25, "path": str(path)}


class PanoramaTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH=""))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.ticks: list[Tick] = []
        self.options = {"maxClips": 1, "panorama": True, "coverage": "full"}

    def observe(self, index: int, at: float, tracks: list[list[int]], cut: bool) -> None:
        self.ticks.append((index, at, tracks, cut))

    def test_wide_enough_before_scaling_and_rink_only(self) -> None:
        # Marked, but no wider than any phone films.
        near = _movie(self.root / "near.mp4", size="1280:720", count=8)
        rear = _movie(self.root / "rear.mp4", size="640:320", count=8)
        rear["angle"] = "goalie"
        for source in (near, rear):
            self.assertIsNone(probe(0, source, panorama=True).panorama)
        with patch("vision.panorama.players", side_effect=AssertionError("ineligible")):
            legacy = process([rear, near], self.root, {"maxClips": 1, "coverage": "full"})
            result = process([rear, near], self.root, self.options, observe=self.observe)
        self.assertEqual(result, legacy)
        self.assertEqual([i for i, *_ in self.ticks], [1] * 4)
        self.assertEqual(result["coverage"]["sampledFrames"], 8)

    def test_native_thirty_hz_only_pipes_selected_exposures_with_real_pts(self) -> None:
        item = _movie(self.root / "pano.mp4", count=14, rate=30, size="3840:1920")
        src = probe(0, item, panorama=True)
        self.assertEqual(src.panorama, Shape((3840, 1920)))
        self.assertEqual((src.width, src.height), (1280, 640))
        times = []
        for pts, frame in decode(src):
            self.assertEqual(frame.shape, (1920, 3840, 3))
            self.assertGreater(pts, 0)
            times.append(src.at(pts))
            x = 6 * (140 + 16 + 5 * round((times[-1] + 250) * 30 / 1000))
            self.assertGreater(int(frame[900, x, 2]) - int(frame[900, x, 0]), 100)
            self.assertLess(abs(int(frame[900, x - 108, 2]) - int(frame[900, x - 108, 0])), 20)
        self.assertEqual(times, [-250, -50, 150])
        assert src.end_pts is not None
        self.assertEqual(src.at(src.end_pts), 217)
        self.assertIsNone(probe(0, item).panorama)

    def test_near_part_boundary_preserve_fractional_exposures_and_offset(self) -> None:
        item = _movie(
            self.root / "fractional.mp4", size="640:320", count=14, rate="30000/1001", blank=True
        )
        item["offset"] = 1.000499
        result = process([item], self.root, self.options, observe=self.observe)
        self.assertEqual([at for _, at, _, _ in self.ticks], [1.000499, 1.200699, 1.400899])
        self.assertEqual(result["coverage"]["intervals"], [{"start": 1, "end": 1.467}])

    def test_observer_failure_stops_before_export(self) -> None:
        item = _movie(self.root / "cancel.mp4", size="640:320")

        def stop(index: int, at: float, rows: list[list[int]], cut: bool) -> None:
            self.observe(index, at, rows, cut)
            raise RuntimeError("stop")

        with (
            patch("vision.render", side_effect=AssertionError("unexpected export")),
            self.assertRaisesRegex(RuntimeError, "stop"),
        ):
            process([item], self.root, self.options, observe=stop)
        self.assertEqual(len(self.ticks), 1)
        self.assertEqual(list(self.root.iterdir()), [Path(item["path"])])

    def test_track_every_tick_across_a_seam_and_break_at_missing_time(self) -> None:
        item = _movie(self.root / "seam.mp4", gap=True)
        report = process([item], self.root, self.options, observe=self.observe)
        self.assertEqual(len(report["clips"]), 1)
        self.assertEqual(
            report["coverage"],
            {
                "complete": False,
                "mode": "clips",
                "seconds": 3.2,
                "sampleHz": 5,
                "sampledFrames": 16,
                "intervals": [{"start": -0.25, "end": 1.35}, {"start": 5.35, "end": 6.95}],
            },
        )
        self.assertEqual(len(self.ticks), 16)
        for i, (source, at, rows, cut) in enumerate(self.ticks):
            self.assertEqual(source, 0)
            self.assertAlmostEqual(at, -0.25 + i / 5 + (4 if i >= 8 else 0))
            self.assertEqual(cut, i == 8)
            (row,) = rows
            self.assertTrue(all(type(value) is int for value in row))
            self.assertEqual(row[0], 1 if i < 8 else 2)
            np.testing.assert_allclose(row[1:], [840 + 60 * i, 816, 192, 444], atol=6)
        clip = report["clips"][0]
        self.assertNotIn("pano_box", json.dumps(report))
        (track,) = clip["tracks"]
        self.assertIsNone(track["number"])
        self.assertIsNone(track["side"])
        by_time = {at: rows[0] for _, at, rows, _ in self.ticks}
        for obs in track["observations"]:
            expected = np.array(by_time[obs["at"]][1:]) / [3840, 1920, 3840, 1920]
            np.testing.assert_allclose(obs["box"], expected, atol=0.002)
        first = clip["frames"][0]
        self.assertGreater(first["pts"], 0)
        still = cv.imread(str(self.root / first["path"]))
        assert still is not None
        self.assertEqual(still.shape, (640, 1280, 3))

    def test_observe_empty_frames_even_if_nothing_can_be_reviewed(self) -> None:
        item = _movie(self.root / "blank.mp4", count=7, size="640:320", blank=True)
        result = process([item, item.copy()], self.root, self.options, observe=self.observe)
        self.assertEqual(result["clips"], [])
        self.assertEqual(result["coverage"]["seconds"], 0.7)
        self.assertEqual(result["coverage"]["sampledFrames"], 4)
        self.assertEqual(self.ticks, [(0, at, [], False) for at in (-0.25, -0.05, 0.15, 0.35)])

    def test_ordinary_observer_cannot_edit_review_and_disabled_is_unchanged(self) -> None:
        item = _movie(self.root / "small.mp4", size="640:320", count=16)

        def clear(index: int, at: float, rows: list[list[int]], cut: bool) -> None:
            self.observe(index, at, [row.copy() for row in rows], cut)
            rows.clear()

        with patch("vision.panorama.players", side_effect=AssertionError("disabled")):
            legacy = process([item], self.root, {"maxClips": 1})
            result = process([item], self.root, {"panorama": False, "maxClips": 1}, observe=clear)
        self.assertEqual(len(self.ticks), 8)
        self.assertEqual(len(self.ticks[0][2]), 1)
        for report in (legacy, result):
            for clip in report["clips"]:
                del clip["path"]
                for frame in clip["frames"]:
                    del frame["path"]
        self.assertTrue(result["clips"][0]["tracks"])
        self.assertEqual(result, legacy)

    def test_option_validation_and_zero_budget(self) -> None:
        with patch("vision.probe", side_effect=AssertionError("unexpected decode")):
            for value in (0, 1, "false", None):
                with self.assertRaisesRegex(VisionError, "invalid_options"):
                    process([{}], self.root, {**self.options, "panorama": value})
            process([{}], self.root, {"maxClips": 0, "panorama": True}, observe=self.observe)
            self.assertEqual(self.ticks, [])

    def test_three_native_views_one_seam_read_with_unrounded_coordinates(self) -> None:
        image = np.full((1920, 3840, 3), 36, np.uint8)
        image[750:, 72:-72] = 225
        x, y = 1267, 815
        shirt = image[y : y + 170, x : x + 96]
        shirt[:] = (78, 38, 18)
        cv.putText(
            shirt, "37", (23, 53), cv.FONT_HERSHEY_SIMPLEX, 1.2, (236, 240, 244), 3, cv.LINE_AA
        )
        shirt[90:] = (236, 240, 244)
        small = np.asarray(
            cv.resize(image, (1280, 640), interpolation=cv.INTER_AREA), dtype=np.uint8
        )
        detector = Detector()
        colors = palette(
            {
                "home": {"primary": "#12264e", "secondary": "#ffffff"},
                "away": {"primary": "#de2331", "secondary": "#ffffff"},
            }
        )
        with patch.object(
            detector,
            "boxes",
            side_effect=[
                [(x, y - 480, 96, 170), (1390, 400, 50, 145)],
                [(x - 1200 + 1, y - 480 + 2, 95, 171)],
                [],
            ],
        ) as find:
            (person,) = players(detector, image, small, colors)
        self.assertEqual([c.args[0].shape for c in find.call_args_list], [(1440, 1440, 3)] * 3)
        self.assertEqual(person.pano_box, (x, y, 96, 170))
        self.assertEqual(person.box, project((x, y, 96, 170), (3840, 1920), (1280, 640)))
        self.assertEqual((person.number, person.side), ("37", "home"))

    def test_ice_support_follows_the_scene_and_touching_bodies_both_stay(self) -> None:
        image = np.full((960, 1920, 3), 40, np.uint8)
        image[420:, 32:-32] = 232
        image[510:620, 430:550] = 40
        image[80:170, :] = 240
        candidates = [
            (66, 212, 30, 62),  # Clear skater well outside a venue-specific mask.
            (400, 30, 25, 66),  # Above the ice.
            (470, 240, 42, 88),  # No support below the feet.
            (90, 140, 16, 16),  # Too small.
            (300, 250, 60, 130),
            (320, 255, 65, 120),  # Somebody right beside them.
            (490, 654, 32, 78),  # Cut off at the bottom.
        ]
        detector = Detector()
        view: Image = np.asarray(cv.resize(image, (1280, 640)), dtype=np.uint8)
        with patch.object(detector, "boxes", side_effect=[candidates, [], []]):
            found = players(detector, image, view, None)
        self.assertEqual(
            [p.pano_box for p in found],
            [(640, 990, 130, 240), (600, 980, 120, 260), (132, 904, 60, 124)],
        )
        image.fill(32)
        self.assertFalse(players(detector, image, image, None))

    def test_the_views_leave_out_a_roof_and_nothing_else(self) -> None:
        detector = Detector()

        def top(image: Image, film: Top | None = None) -> int:
            heights: list[int] = []

            def observe(patch: Image) -> list[Box]:
                heights.append(patch.shape[0])
                return []

            view = np.asarray(cv.resize(image, (1280, 640), interpolation=cv.INTER_AREA))
            with patch.object(detector, "boxes", side_effect=observe):
                players(detector, image, view, None, film)
            self.assertEqual(len(set(heights)), 1)
            return image.shape[0] - heights[0]

        rink = np.full((1920, 3840, 3), 45, np.uint8)
        rink[600:] = 225
        self.assertEqual(top(rink), 360)
        # A light roof that comes down to the ice at one side, with stands between.
        roof = rink.copy()
        roof[:400] = 225
        roof[400:600, :900] = 225
        self.assertAlmostEqual(top(roof), 360, delta=12)
        # A dark band in the ice is no roof: skaters at the far boards stay in view.
        band = rink.copy()
        band[1000:1060, 600:3000] = 45
        self.assertEqual(top(band), 360)
        # Ice from edge to edge has no neck.
        flat = np.full_like(rink, 225)
        self.assertEqual(top(flat), 0)
        # A film settles it once, and one odd look neither decides it nor moves it.
        film = Top()
        self.assertEqual([top(rink if i else flat, film) for i in range(25)], [0] * 24 + [360])
        self.assertEqual([top(look, film) for look in (flat, rink)], [360, 360])

    def test_one_wide_detection_cannot_inherit_either_nearby_track(self) -> None:
        def unknown(x: int, width: int) -> Player:
            box = (x, 90, width, 100)
            return Player(box, (90, 100, 110), None, None, 100, project(box, (1280, 640)))

        tracker = Tracker()
        pair = [unknown(100, 40), unknown(156, 40)]
        first, _ = tracker.update(pair, (0, 0))
        # An asymmetric occlusion otherwise has a unique nearest foot point.
        grouped, _ = tracker.update([unknown(90, 90)], (0, 0))
        self.assertTrue(first.keys().isdisjoint(grouped))
        separated, _ = tracker.update(pair, (0, 0))
        self.assertTrue(grouped.keys().isdisjoint(separated))
        self.assertTrue(first.keys().isdisjoint(separated))
