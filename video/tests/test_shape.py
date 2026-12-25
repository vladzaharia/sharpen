"""Whole-rink film in every listed size, and the limits on what a file may claim."""

from __future__ import annotations

import hashlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import cv2 as cv
import numpy as np
import vision
from livebarn import Block
from processor.job import execute
from processor.media import _trim
from processor.replay_delivery import cameras
from reviewer.contract import Record
from test_camera_director import manifest
from test_master import recording
from test_panorama import _movie
from test_processor import FEED, START, Offline, request
from vision.detection import Detector
from vision.media import MAX_BYTES, Source, VisionError, decode, probe
from vision.panorama import players
from vision.shape import CANVAS, MAX_ORDERED_PIXELS, MAX_PIXELS, Shape, tiles, whole_rink

LARGEST = 7552, 3776
# Recorded from a drawn rink with the code that knew 3840x1920 only.
HOME_VIEWS = [
    ((1440, 1440, 3), "cca8986f9080"),
    ((1440, 1440, 3), "65e9d9b24da9"),
    ((1440, 1440, 3), "a1da9479946b"),
]
HOME_BOXES = [
    ((1901, 1040, 120, 300), (1901, 1040, 120, 300), (634, 347, 40, 100)),
    ((3001, 1180, 120, 300), (3001, 1180, 120, 300), (1000, 393, 40, 100)),
    ((901, 900, 120, 300), (901, 900, 120, 300), (300, 300, 40, 100)),
    ((3501, 1250, 120, 300), (3501, 1250, 120, 300), (1167, 417, 40, 100)),
    ((151, 830, 120, 300), (151, 830, 120, 300), (50, 277, 40, 100)),
    ((2431, 1110, 120, 300), (2431, 1110, 120, 300), (810, 370, 40, 100)),
    ((1231, 970, 120, 300), (1231, 970, 120, 300), (410, 323, 40, 100)),
]
LISTED = (LARGEST, (4080, 1360), (3840, 2160), (2256, 864), (3840, 1920))


def film(path: Path, size: str, *extra: str, count: int = 3, rate: int = 5) -> Path:
    subprocess.run(
        [
            *("ffmpeg", "-nostdin", "-v", "error", "-y"),
            *("-f", "lavfi", "-i", f"testsrc=size=320x160:rate={rate}"),
            *("-frames:v", str(count), "-vf", f"scale={size}:flags=neighbor,setsar=1"),
            *("-c:v", "libx264", "-preset", "ultrafast", "-threads:v", "2"),
            *("-pix_fmt", "yuv420p", *extra, str(path)),
        ],
        check=True,
    )
    return path


def read(path: Path, *, ordered: bool = False, angle: str = "rink") -> Source:
    raw = {"path": str(path), "angle": angle, "offset": 0}
    return probe(0, raw, panorama=True, ordered=ordered)


class ShapeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def refuse(self, code: str, path: Path, *, ordered: bool = False) -> None:
        with self.assertRaises(VisionError) as raised:
            for _ in decode(read(path, ordered=ordered)):
                pass
        # FFprobe may stop at the pixel limit before our own check does.
        allowed = {code, "invalid_video"} if code == "input_limit" else {code}
        self.assertIn(raised.exception.code, allowed)

    def test_every_listed_panorama_is_whole_rink_only_when_ordered(self) -> None:
        for size in LISTED:
            self.assertEqual(whole_rink(size, ordered=True), Shape(size))
        for size in ((1920, 1080), (3840, 2160), (4096, 2160), (1080, 1920)):
            self.assertIsNone(whole_rink(size, ordered=False), size)
        for size in ((640, 480), (1080, 1920), (3840, 1000)):
            self.assertIsNone(whole_rink(size, ordered=True), size)
        self.assertEqual(max(w * h for w, h in LISTED), MAX_ORDERED_PIXELS)
        for size in LISTED:
            w, h = Shape(size).size
            self.assertLessEqual(w * h, MAX_PIXELS)
            self.assertEqual(Shape(size).size, (3840, 1920) if size == LARGEST else size)
        self.assertEqual([s for s in LISTED if Shape(s).projected], [LARGEST, CANVAS])
        self.assertEqual([s for s in LISTED if Shape(s).measured], [CANVAS])

    def test_views_follow_the_picture(self) -> None:
        for size, ice, expected in (
            ((3840, 1920), 600, (1440, 360, (0, 1200, 2400))),
            ((3840, 1920), 0, (1440, 0, (0, 1200, 2400))),
            ((3840, 1920), 1500, (1440, 480, (0, 1200, 2400))),
            ((3840, 2160), 700, (1440, 430, (0, 1200, 2400))),
            # The view is wider than this picture is high.
            ((4080, 1360), 500, (1530, 0, (0, 1275, 2550))),
            ((2256, 864), 400, (846, 18, (0, 705, 1410))),
        ):
            self.assertEqual(tiles(size, ice), expected)

    def test_home_rink_views_and_boxes_have_not_changed(self) -> None:
        image = np.full((1920, 3840, 3), 222, np.uint8)
        image[:720] = 45
        for i, x in enumerate((150, 900, 1230, 1900, 2430, 3000, 3500)):
            y = 830 + 70 * i
            image[y : y + 300, x : x + 120] = (19, 43, 162) if i % 2 else (120, 50, 20)
        view = np.asarray(cv.resize(image, (1280, 640), interpolation=cv.INTER_AREA), np.uint8)
        detector, seen = Detector(), []
        boxes = detector.boxes

        def observe(patch: np.ndarray) -> list[tuple[int, int, int, int]]:
            seen.append((patch.shape, hashlib.sha256(patch.tobytes()).hexdigest()[:12]))
            return boxes(patch)

        with patch.object(detector, "boxes", side_effect=observe):
            found = players(detector, image, view, None)
        self.assertEqual(seen, HOME_VIEWS)
        self.assertEqual([(p.native_box, p.pano_box, p.box) for p in found], HOME_BOXES)

    def test_large_panorama_is_shrunk_and_the_same_upload_refused(self) -> None:
        path = film(self.root / "large.mp4", "7552:3776")
        source = read(path, ordered=True)
        self.assertEqual(source.panorama, Shape(LARGEST))
        self.assertEqual([i.shape for _, i in decode(source)], [(1920, 3840, 3)] * 3)
        self.refuse("input_limit", path)

    def test_one_step_over_the_ordered_limit_is_refused(self) -> None:
        self.refuse(
            "input_limit", film(self.root / "over.mp4", "7554:3776", count=1), ordered=True
        )

    def test_large_picture_of_another_shape_is_refused_even_when_ordered(self) -> None:
        path = film(self.root / "square.mp4", "4096:4096", count=1)
        self.refuse("input_limit", path, ordered=True)

    def test_every_shape_decodes_at_its_own_size(self) -> None:
        for w, h in ((3840, 2160), (4080, 1360), (2256, 864)):
            with self.subTest(size=(w, h)):
                path = film(self.root / f"{w}.mp4", f"{w}:{h}", count=2)
                self.assertEqual(
                    [i.shape for _, i in decode(read(path, ordered=True))], [(h, w, 3)] * 2
                )

    def test_odd_sides(self) -> None:
        path = film(self.root / "odd.mp4", "641:321", "-pix_fmt", "yuv444p")
        source = read(path, ordered=True)
        self.assertEqual(source.panorama, Shape((641, 321)))
        self.assertEqual([i.shape for _, i in decode(source)], [(321, 640, 3)] * 3)

    def test_no_picture_and_one_pixel(self) -> None:
        for size in ((0, 0), (0, 320), (1, 320), (640, 1), (-640, -320)):
            streams = (
                f'{{"streams":[{{"width":{size[0]},"height":{size[1]},"time_base":"1/30",'
                '"avg_frame_rate":"30"}],"format":{"duration":4}}'
            ).encode()
            with self.subTest(size=size), patch("vision.media._run", return_value=streams):
                self.refuse("invalid_video", film(self.root / "ok.mp4", "640:320"), ordered=True)
        path = film(self.root / "thin.mkv", "1:320", "-pix_fmt", "yuv444p")
        self.refuse("invalid_video", path, ordered=True)

    def test_picture_turned_by_side_data(self) -> None:
        for name, stored, turned in (
            ("wide", "320:640", (640, 320)),
            ("tall", "640:320", (320, 640)),
        ):
            flat = film(self.root / f"{name}-flat.mp4", stored)
            path = self.root / f"{name}.mp4"
            subprocess.run(
                [
                    *("ffmpeg", "-nostdin", "-v", "error", "-display_rotation", "90"),
                    *("-i", str(flat), "-c", "copy", str(path)),
                ],
                check=True,
            )
            with self.subTest(name=name):
                source = read(path, ordered=True)
                wide = turned[0] > turned[1]
                self.assertEqual(source.panorama, Shape(turned) if wide else None)
                shapes = {i.shape for _, i in decode(source)}
                self.assertEqual(shapes, {(turned[1], turned[0], 3)})

    def test_size_change_inside_a_film(self) -> None:
        for name, sizes in (
            ("grow", ("640:320", "1280:640")),
            ("shrink", ("1280:640", "640:320")),
        ):
            joined = self.root / f"{name}.h264"
            joined.write_bytes(
                b"".join(
                    film(self.root / f"{name}{i}.h264", size).read_bytes()
                    for i, size in enumerate(sizes)
                )
            )
            path = self.root / f"{name}.mp4"
            subprocess.run(
                [
                    *("ffmpeg", "-nostdin", "-v", "error", "-r", "5", "-i", str(joined)),
                    *("-c", "copy", str(path)),
                ],
                check=True,
            )
            with self.subTest(name=name):
                self.refuse("invalid_video", path, ordered=True)

    def test_container_size_that_differs_from_the_stream(self) -> None:
        # The stream decides. A container cannot make a large film look small.
        for name, real, claim, ordered in (
            ("small", "640:320", (1280, 640), True),
            ("large", "7552:3776", (640, 320), False),
        ):
            path = film(self.root / f"{name}.mp4", real, count=2)
            data = bytearray(path.read_bytes())
            at = data.index(b"avc1", data.index(b"stsd")) + 28
            data[at : at + 4] = b"".join(n.to_bytes(2, "big") for n in claim)
            path.write_bytes(data)
            with self.subTest(name=name):
                if ordered:
                    source = read(path, ordered=True)
                    self.assertEqual(source.panorama, Shape((640, 320)))
                    self.assertEqual(len(list(decode(source))), 2)
                else:
                    with self.assertRaises(VisionError):
                        for _ in decode(read(path)):
                            pass

    def test_large_master_is_copied_whole_and_a_partial_cut_is_shrunk(self) -> None:
        for name, start, size in (("whole", 0, LARGEST), ("part", 1000, CANVAS)):
            path = film(self.root / f"{name}.mp4", "7552:3776", "-g", "60", count=15)
            block, target = Block(0, 3000, start, 3000), self.root / f"{name}-cut.mp4"
            with self.subTest(name=name):
                result = _trim(recording(path, block), target, 0, MAX_BYTES, pano=True)
                source = read(Path(result["path"]), ordered=True)
                assert source.panorama is not None
                self.assertEqual(source.panorama.native, size)
                self.assertEqual(len(list(decode(source))), (3000 - start) // 200)
        path = film(self.root / "other.mp4", "7552:3776", count=15)
        with self.assertRaises(VisionError):
            # The same file from a view that is not the panorama.
            _trim(recording(path, Block(0, 3000, 0, 3000)), self.root / "no.mp4", 0, MAX_BYTES)


class ShapeDeliveryTests(Offline):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()

    def test_only_the_ordered_panorama_may_be_as_wide_as_a_phone_film(self) -> None:
        def feed(size: str) -> Record:
            path = film(self.root / f"{size.replace(':', '-')}.mp4", size)
            return {"path": str(path), "angle": "rink", "offset": 0}

        phone, wide, half = feed("1280:720"), feed("1080:360"), feed("640:320")
        marked = {"feeds": [{"panorama": True}] * 3}
        self.assertEqual(cameras(marked, [phone, wide, half]), ({1, 2}, {2}))
        for view, expected in (("pano", ({0, 1, 2}, {2})), ("goalie", (set(), set()))):
            ordered = {"feeds": [], "recording": {"view": view}}
            self.assertEqual(cameras(ordered, [phone, wide, half]), expected)

    def test_another_shape_is_reviewed_with_a_flat_replay(self) -> None:
        raw = self.root / "raw"
        raw.mkdir()
        _movie(raw / "wide.mp4", size="960:320", count=40)
        (raw / "wide.mp4").rename(raw / "0")
        feeds = [{**FEED, "seconds": 4, "panorama": True}]
        work = request(archiveFirst=True, feeds=feeds, endsAt=START + 4, jerseyColors=None)
        with patch("vision.process", wraps=vision.process) as scan:
            result = execute(self.root, work, Mock())
        self.assertEqual(result["state"], "complete", result)
        self.assertIs(scan.call_args.args[2]["panorama"], True)
        self.assertEqual(result["replay"], manifest((0, 4)))
        self.assertEqual([p.name for p in (self.root / "out" / "replay").iterdir()], ["0.mp4"])
