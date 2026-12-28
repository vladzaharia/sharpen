"""Whole-rink film in every listed size, and the limits on what a file may claim."""

from __future__ import annotations

import hashlib
import json
import subprocess
import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch

import cv2 as cv
import numpy as np
import vision
from livebarn import Block, Quote, plan_blocks
from livebarn.transport import Session
from processor import media
from processor.contract import JobError
from processor.director import direct_replay
from processor.job import execute
from processor.media import _encoded_ms, _trim
from processor.replay_delivery import cameras
from reviewer.contract import Record
from test_camera_director import manifest
from test_master import recording
from test_panorama import _movie
from test_processor import FEED, START, Offline, request
from vision import contacts
from vision.detection import Detector, Found
from vision.media import MAX_BYTES, Source, VisionError, _run, decode, probe
from vision.panorama import players
from vision.shape import (
    CANVAS,
    MAX_ORDERED_PIXELS,
    MAX_PIXELS,
    Shape,
    tiles,
    whole_rink,
)

LARGEST = 7552, 3776
# What is left of six hours when a job is sent: staging the film takes the rest.
WINDOW = 21_300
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
HOME_POSES = [
    *([-17.0, 30.17, 86.06, 5], [-17.13, 30.11, 85.89, 8], [-17.2, 30.07, 85.68, 8]),
    *([-17.14, 30.07, 85.46, 8], [-16.91, 30.13, 85.26, 9], [-16.54, 30.24, 85.08, 9]),
    *([-16.07, 30.39, 84.93, 9], [-15.53, 30.57, 84.81, 9], [-14.98, 30.76, 84.7, 9]),
    *([-14.45, 30.94, 84.61, 10], [-13.97, 31.11, 84.53, 10], [-13.55, 31.26, 84.46, 10]),
    *([-13.21, 31.39, 84.4, 10], [-12.96, 31.49, 84.35, 10], [-12.79, 31.56, 84.32, 10]),
]
# Where the red and the blue skater stand, and how low the faint one is.
SKATERS = [(1150 + 24 * i, 2100 - 16 * i, 850 + 10 * i) for i in range(15)]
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


def drawn_game(path: Path) -> None:
    """Three skaters in a lossless film, so that every FFmpeg reads the same picture."""
    frames = []
    for red, blue, low in SKATERS:
        image = np.full((1920, 3840, 3), 222, np.uint8)
        image[:720] = 45
        # Red across the left seam, blue through the middle, a faint one at the right.
        for x, y, ink in (
            (red, 980, (19, 43, 162)),
            (blue, 1200, (150, 60, 20)),
            (3300, low, (60, 120, 60)),
        ):
            image[y : y + 240, x : x + 100] = ink
        frames.append(image.tobytes())
    subprocess.run(
        [
            *("ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24"),
            *("-video_size", "3840x1920", "-framerate", "5", "-i", "pipe:0"),
            *("-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-threads:v", "2"),
            *("-pix_fmt", "yuv420p", str(path)),
        ],
        input=b"".join(frames),
        check=True,
    )


def drawn_boxes(
    _: Detector,
    image: np.ndarray,
    gray: object = None,
    *,
    proposals: list[Any] | None = None,
) -> list[tuple[int, int, int, int]]:
    """Find the drawn skaters where the net would, in whatever view it is shown."""
    found = []
    for channel, score in ((2, 0.9), (0, 0.8), (1, 0.1)):
        other = np.delete(image, channel, axis=2).max(axis=2).astype(int)
        mask = (image[:, :, channel].astype(int) - other > 35).astype(np.uint8)
        for x, y, w, h, area in cv.connectedComponentsWithStats(mask)[2][1:].tolist():
            if area > 1000:
                found.append(Found((x, y, w, h), score, "person"))
    if proposals is not None:
        proposals.extend(found)
    return [one.box for one in found if one.score > 0.3]


def read(path: Path, *, ordered: bool = False, angle: str = "rink") -> Source:
    raw = {"path": str(path), "angle": angle, "offset": 0}
    return probe(0, raw, panorama=True, ordered=ordered)


def unlimited(command: list[str], *rest: Any) -> bytes:
    command = list(command)
    command[command.index("-max_pixels") + 1] = str(2**31 - 1)
    return _run(command, *rest)


class ShapeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def refuse(self, code: str, path: Path, *, ordered: bool = False) -> None:
        def open_film() -> str:
            with self.assertRaises(VisionError) as raised:
                for _ in decode(read(path, ordered=ordered)):
                    pass
            return raised.exception.code

        if code == "input_limit":
            # FFprobe holds the same limit and may stop first, with an error of its
            # own. Lift it there, so that this can only be our check of the size.
            self.assertIn(open_film(), {code, "invalid_video"})
            self.enterContext(patch("vision.media._run", side_effect=unlimited))
        self.assertEqual(open_film(), code)

    def test_every_listed_panorama_is_whole_rink_only_when_ordered(self) -> None:
        for size in LISTED:
            self.assertEqual(whole_rink(size, ordered=True), Shape(size))
        for size in (LARGEST, CANVAS, (4080, 1360), (2256, 864), (1920, 734), (1280, 426)):
            self.assertEqual(whole_rink(size, ordered=False), Shape(size))
        phones = (1920, 1080), (3840, 2160), (4096, 2160), (1080, 1920)
        screens = (2556, 1179), (2532, 1170), (2340, 1080)
        cinema = (2560, 1080), (1920, 800)
        for size in (*phones, *screens, *cinema, (1920, 962), (1920, 600)):
            self.assertIsNone(whole_rink(size, ordered=False), size)
        for size in ((640, 480), (1080, 1920), (3840, 900)):
            self.assertIsNone(whole_rink(size, ordered=True), size)
        self.assertEqual(max(w * h for w, h in LISTED), MAX_ORDERED_PIXELS)
        for size in LISTED:
            w, h = Shape(size).size
            self.assertLessEqual(w * h, MAX_PIXELS)
            self.assertEqual(Shape(size).size, (3840, 1920) if size == LARGEST else size)
        self.assertEqual([s for s in LISTED if Shape(s).projected], [LARGEST, CANVAS])
        self.assertEqual(Shape((4096, 1024)).span, (180, 45))
        self.assertIsNone(Shape((3840, 1536)).span)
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

    def test_home_film_is_decoded_tracked_and_followed_as_before(self) -> None:
        path, out = self.root / "home.mp4", self.root / "out"
        drawn_game(path)
        plain = subprocess.run(
            [
                *("ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-threads:v", "2"),
                *("-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1"),
            ],
            capture_output=True,
            check=True,
        ).stdout
        planes = np.frombuffer(plain, np.uint8).reshape(15, 1920 * 3 // 2, 3840)
        pictures = [image for _, image in decode(read(path, ordered=True))]
        self.assertEqual(len(pictures), 15)
        for picture, drawn in zip(pictures, planes, strict=True):
            expected = cv.cvtColor(drawn, cv.COLOR_YUV2BGR_I420)
            self.assertTrue(np.array_equal(picture, expected), "The decoded picture changed.")

        marks: list[list[tuple[object, ...]]] = []
        rows: list[tuple[object, ...]] = []
        collect = contacts.collect

        def note(*args: Any) -> Any:
            result = collect(*args)
            marks.append([(c.box, c.score, c.ice, c.primary) for c in result[2]])
            return result

        out.mkdir()
        job = {"level": "own", "kind": "game", "gameSeconds": 3, "maxClips": 1}
        with (
            patch.object(Detector, "__init__", lambda self: setattr(self, "net", Mock())),
            patch.object(Detector, "boxes", drawn_boxes),
            patch.object(contacts, "collect", side_effect=note),
            patch("vision.crew.size", return_value=1),  # Nothing of this is in a helper.
        ):
            vision.process(
                [{"path": str(path), "angle": "rink", "offset": 0}],
                str(out),
                {**job, "panorama": True},
                observe=lambda *row: rows.append(row),
            )
        index: Record = {"version": 1, "seconds": 3, "parts": [{"start": 0, "seconds": 3}]}
        direct_replay(index, rows, self.root / "maps", pano=True)
        poses = json.loads((self.root / "maps" / "0.json").read_text())

        # All of this was recorded with the code that knew 3840x1920 only.
        self.assertEqual(index["lens"], [0, 20, 0])
        self.assertEqual([len(found) for found in (marks, rows, poses)], [15] * 3)
        for i, (x, u, y) in enumerate(SKATERS):
            red, blue = (x, 980, 100, 240), (u, 1200, 100, 240)
            faint = (3300, y, 100, 240)
            self.assertEqual(
                marks[i],
                [(red, 0.9, True, True), (blue, 0.8, True, True), (faint, 0.1, True, False)],
            )
            seen, on = int(i > 0), int(i < 14)
            self.assertEqual(
                rows[i],
                (
                    *(0, i / 5),
                    # The last value is newer: a plain shirt, no referee's stripes or gear.
                    [[1, *red, seen, on, -1, 2, 0, 3], [2, *blue, seen, on, -1, 2, 0, 3]],
                    False,
                ),
            )
            tail = [None, None, 2, 0, seen, 0, 0, seen, on, None]
            *pose, people = poses[i]
            np.testing.assert_allclose(pose, HOME_POSES[i], atol=0.011)
            self.assertEqual(
                people, [[1, x + 50, 1220, 100, 240, *tail], [2, u + 50, 1440, 100, 240, *tail]]
            )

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

    def test_large_master_is_shrunk_once_however_it_is_cut(self) -> None:
        for name, start in (("whole", 0), ("part", 1000)):
            path = film(self.root / f"{name}.mp4", "7552:3776", "-g", "60", count=15)
            block, target = Block(0, 3000, start, 3000), self.root / f"{name}-cut.mp4"
            with self.subTest(name=name):
                item = recording(path, block)
                # A whole block shares the spare bytes too, since it is encoded.
                self.assertEqual(_encoded_ms(item, True), 3000 - start)
                result = _trim(item, target, 0, MAX_BYTES, pano=True)
                source = read(Path(result["path"]), ordered=True)
                assert source.panorama is not None
                self.assertEqual(source.panorama.native, CANVAS)
                self.assertEqual(len(list(decode(source))), (3000 - start) // 200)
        home = film(self.root / "home.mp4", "3840:1920", count=15)
        self.assertEqual(_encoded_ms(recording(home, Block(0, 3000, 0, 3000)), True), 0)
        path = film(self.root / "other.mp4", "7552:3776", count=15)
        with self.assertRaises(VisionError):
            # The same file from a view that is not the panorama.
            _trim(recording(path, Block(0, 3000, 0, 3000)), self.root / "no.mp4", 0, MAX_BYTES)

    def order(
        self, seconds: int, size: tuple[int, int] | None, window: int = WINDOW, view: str = "pano"
    ) -> None:
        """Acquire a recording from a rink that the directory lists with this size."""
        start = 1_800_000_000
        end = start + seconds
        blocks = plan_blocks(start * 1000, end * 1000)
        job = {
            "recording": {"venue": "rink", "surface": "ice", "view": view},
            "feeds": [],
            "startsAt": start,
            "endsAt": end,
            "downloads": len(blocks),
            "footageMinutes": 240,
            "windowSeconds": window,
            "livebarnEmail": "fixture",
            "livebarnPassword": "fixture",
        }
        raw = Path(tempfile.mkdtemp(dir=self.root))
        renditions = [{"width": size[0], "height": size[1]}] if size else None
        other = {"id": 7, "renditions": [{"width": LARGEST[0], "height": LARGEST[1]}]}
        self.usage, self.gate = media.Usage(), Mock()
        self.gate.request_recording.return_value = True
        with (
            patch.object(media, "sign_in"),
            patch.object(media, "LiveBarn") as adapter,
            patch.object(media, "Transport") as directory,
        ):
            directory.return_value.api.return_value = [
                {"surfaces": None},
                {"surfaces": [other, {"id": 2, "renditions": renditions}]},
            ]
            self.client, self.directory = adapter.return_value, directory
            self.client.quote.return_value = Quote(
                1, 2, view, blocks, 300, start * 1000, end * 1000
            )
            self.client.download.side_effect = lambda *_, **__: (
                recording(film(raw / "0.mp4", "7552:3776", count=15), blocks[0]),
            )
            media.acquire(job, raw, self.usage, self.gate)

    def test_large_film_too_long_for_its_window_is_refused_before_it_is_ordered(self) -> None:
        for seconds, window in ((80 * 60, WINDOW), (76 * 60, WINDOW), (600, 2819)):
            with self.subTest(seconds=seconds), self.assertRaisesRegex(JobError, "^too_long$"):
                self.order(seconds, LARGEST, window)
            self.gate.request_recording.assert_not_called()
            self.client.download.assert_not_called()
            self.assertEqual(self.usage, media.Usage())

    def test_other_film_is_ordered_as_before(self) -> None:
        for seconds, size, view, reads in (
            (80 * 60, CANVAS, "pano", 1),
            (80 * 60, (4080, 1360), "pano", 1),
            (80 * 60, None, "pano", 1),
            (80 * 60, LARGEST, "auto", 0),
            (75 * 60, LARGEST, "pano", 0),
        ):
            with (
                self.subTest(size=size, view=view),
                patch.object(media, "_validate_blocks", side_effect=JobError("reached")),
                self.assertRaisesRegex(JobError, "reached"),
            ):
                self.order(seconds, size, view=view)
            self.assertEqual(self.directory.call_count, reads)

    def test_only_a_plain_size_of_this_rink_counts_as_large(self) -> None:
        big = {"width": LARGEST[0], "height": LARGEST[1]}
        rink = {"id": 2, "renditions": [big]}
        bad = [7, None, {"id": 1, "renditions": 5}, {"id": 3, "renditions": [{"width": "x"}]}]
        for answer, large in (
            ([{"surfaces": [rink]}], True),
            ([None, {"surfaces": "no"}, {"surfaces": [*bad, rink]}], True),
            ([{"surfaces": [{"id": 2, "renditions": [{}, None, "7552x3776"]}]}], False),
            ([{"surfaces": [{"id": 2, "renditions": big}]}], False),
            ([{"surfaces": [{"id": 2, "renditions": [{"width": "7", "height": 10**12}]}]}], False),
            ([{"surfaces": [{"id": 2, "renditions": [{"width": 1e9, "height": 3776}]}]}], False),
            ({"surfaces": [rink]}, False),
            (None, False),
        ):
            with (
                self.subTest(answer=answer),
                patch.object(media, "Transport", autospec=True) as directory,
            ):
                directory.return_value.api.return_value = answer
                self.assertIs(media._listed_large(Mock(), 2), large)

    def test_a_directory_that_fails_or_stalls_does_not_refuse_the_film(self) -> None:
        session = Mock(spec=Session, signed_in=True)
        session.reveals.return_value = False
        for error in (OSError("down"), TimeoutError("slow")):
            with self.subTest(error=error), patch("http.client.HTTPSConnection") as https:
                https.return_value.getresponse.side_effect = error
                self.assertIs(media._listed_large(session, 2), False)
                https.assert_called_once()

    def test_large_film_from_a_rink_listed_smaller_stops_before_the_work(self) -> None:
        with (
            patch.object(media, "_video", side_effect=AssertionError("work")),
            self.assertRaisesRegex(JobError, "^too_long$"),
        ):
            self.order(3, CANVAS, window=14)
        self.gate.downloaded.assert_called_once_with(1)
        self.assertEqual((self.usage.downloads, self.usage.openai), (1, 0))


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
        pano = {"view": "pano", "venue": "rink", "surface": "ice"}
        for name, size, fields in (
            ("upload", "960:320", {"feeds": [{**FEED, "panorama": True}]}),
            ("recording", "960:320", {"feeds": [], "downloads": 1, "recording": pano}),
            ("high", "1280:720", {"feeds": [], "downloads": 1, "recording": pano}),
        ):
            root = self.root / name
            raw = root / "raw"
            raw.mkdir(parents=True)
            movie = root / "wide.mp4"
            _movie(movie, size=size, count=40)
            ordered = [{"path": str(movie), "angle": "rink", "offset": 0}]
            if fields["feeds"]:
                movie.rename(raw / "0")
            work = request(archiveFirst=True, endsAt=START + 4, jerseyColors=None, **fields)
            with (
                self.subTest(name=name),
                # An ordered block arrives already trimmed, without an upload.
                patch("processor.job.acquire", return_value=ordered)
                if "recording" in fields
                else nullcontext(),
                patch("vision.process", wraps=vision.process) as scan,
            ):
                result = execute(root, work, Mock())
                self.assertEqual(result["state"], "complete", result)
                self.assertIs(scan.call_args.args[2]["panorama"], True)
                self.assertEqual(result["replay"], manifest((0, 4)))
                self.assertEqual([p.name for p in (root / "out/replay").iterdir()], ["0.mp4"])
