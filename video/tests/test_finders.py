"""Several finders at once find on drawn film what one finds, and leave nothing behind."""

from __future__ import annotations

import os
import subprocess
import tempfile
import threading
import time
import unittest
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path
from typing import NamedTuple
from unittest.mock import Mock, call, patch

import cv2 as cv
import numpy as np
from processor import weights
from vision import contacts, detection, index, replay_tracker, tracking
from vision.detection import Box, Detector, Found
from vision.media import Image, Source, VisionError, decode, probe

PICTURES = 23  # No multiple of the pictures that wait for any number of finders.
CUT, DARK, GAP = 9, 12, 16
SIZE = 1024, 512
INKS = (19, 43, 162), (150, 60, 20)  # A red and a blue sweater.


class Told(NamedTuple):
    """All that a search tells, in its order."""

    observed: list[object]
    marks: list[object]
    samples: list[object]
    result: list[object]
    error: str | None


def drawn(i: int) -> Image:
    image = np.full((SIZE[1], SIZE[0], 3), 222, np.uint8)
    image[:190] = 45
    if i == DARK:
        image[:] = 20  # No ice, so nobody asks what a finder said of it.
        return image
    if i >= CUT:
        image[:190] = 130
        image[330:, 520:] = 120
    # They walk toward each other, at a pace of their own in every picture.
    for ink, x, y in zip(INKS, (90 + 9 * i + i % 3, 760 - 11 * i), (230, 250), strict=True):
        image[y : y + 70, x : x + 30] = ink
    image[400:404, 300 + 5 * i : 306 + 5 * i] = 10
    return image


def film(path: Path) -> Path:
    subprocess.run(
        [
            *("ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24"),
            *("-video_size", f"{SIZE[0]}x{SIZE[1]}", "-framerate", "5", "-i", "pipe:0"),
            *("-vf", f"setpts='PTS+if(gte(N,{GAP}),2/TB,0)'", "-fps_mode", "passthrough"),
            *("-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-threads:v", "2"),
            *("-pix_fmt", "yuv420p", str(path)),
        ],
        input=b"".join(drawn(i).tobytes() for i in range(PICTURES)),
        check=True,
    )
    return path


class Net:
    """A finder that knows sweaters. Like the real one it holds one picture at a time."""

    def __init__(self, fails: dict[int, Exception]) -> None:
        self.fails, self.blob = fails, np.zeros(0)
        self.threads: set[str] = set()

    def setInput(self, blob: np.ndarray) -> None:
        self.blob = blob

    def forward(self) -> np.ndarray:
        self.threads.add(threading.current_thread().name)
        red, _, blue = self.blob[0]
        raw = np.zeros((1, 29_946, 6), np.float32)
        at = 0
        for mask in (red - blue > 0.3, blue - red > 0.3):
            x, y, w, h = cv.boundingRect(mask.astype(np.uint8))
            if w:
                raw[0, at] = x, y, x + w, y + h, 0.9 - x / 5000, 0
                at += 1
        # The place of the red sweater says which picture this is. No two take as long.
        picture = next((i for i in range(PICTURES) if at and self.shows(i, raw[0, 0, 0])), DARK)
        time.sleep(0.004 * (picture * 7 % 5))
        if picture in self.fails:
            raise self.fails[picture]
        return raw

    @staticmethod
    def shows(i: int, x: float) -> bool:
        return i != DARK and abs(256 + (90 + 9 * i + i % 3) * 1.4375 - x) < 4


def slow_finder(
    _: Detector, image: Image, gray: object = None, *, proposals: list[Found] | None = None
) -> list[Box]:
    """The finder that takes over sees the red one only. The others are gone by then."""
    assert threading.active_count() == 1
    x, y, w, h = cv.boundingRect((image[:, :, 2].astype(int) - image[:, :, 0] > 80).view(np.uint8))
    found = [Found((x, y, w, h), 0.5, "person")] if w else []
    if proposals is not None:
        proposals.extend(found)
    return [one.box for one in found]


class FinderTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS=""))
        self.enterContext(patch.object(replay_tracker, "Reader", side_effect=ValueError))
        self.enterContext(patch.object(Detector, "boxes", slow_finder))
        self.threads = cv.getNumThreads()
        self.set = self.enterContext(patch.object(cv, "setNumThreads", wraps=cv.setNumThreads))
        self.nets: list[Net] = []
        self.closed = 0
        self.held = 0

    @classmethod
    def setUpClass(cls) -> None:
        cls.path = film(Path(cls.enterClassContext(tempfile.TemporaryDirectory())) / "film.mp4")

    def source(self) -> Source:
        source = probe(0, {"path": str(self.path), "angle": "rink", "offset": 0}, panorama=True)
        source.replay_tracking = True
        source.restrict(0, 60)
        return source

    def search(
        self,
        finders: int,
        fails: dict[int, Exception] | None = None,
        *,
        ends_at: int | None = None,
        stop_after: int | None = None,
    ) -> Told:
        observed: list[object] = []
        marks: list[object] = []
        samples: list[object] = []
        result: list[object] = []
        self.held = read = done = 0
        self.set.reset_mock()

        def opened(count: int) -> list[Net]:
            self.nets = [Net(fails or {}) for _ in range(count)]
            return self.nets

        def reading(source: Source) -> Iterator[tuple[int, Image]]:
            nonlocal read
            try:
                for pts, image in decode(source):
                    if read == ends_at:
                        raise VisionError("invalid_video")
                    read += 1
                    self.held = max(self.held, read - done)
                    yield pts, image
            finally:
                self.closed += 1

        def collected(*args: object) -> object:
            told = collect(*args)
            marks.append(repr(told))
            return told

        def scanned(*args: object, **more: object) -> Iterator[tracking.Sample]:
            nonlocal done
            with closing(scan(*args, **more)) as found:
                for sample in found:
                    samples.append(repr(sample))
                    yield sample
                    done += 1

        collect, scan = contacts.collect, tracking.scan
        detector, source, error = Detector(), self.source(), None
        detector.net = Mock()
        proposals: list[object] = []
        spans: list[tuple[int, int]] = []
        with (
            patch.object(detection, "FINDERS", finders),
            patch.object(detection, "_whole_rink", side_effect=opened),
            patch.object(tracking, "decode", reading),
            patch.object(contacts, "collect", collected),
            patch.object(index, "scan", scanned),
        ):
            try:
                if stop_after is None:
                    result.append(
                        index._index(
                            source,
                            detector,
                            None,
                            proposals,
                            spans,
                            lambda *row: observed.append(repr(row)),
                            ended=lambda *ends: result.append(repr(ends)),
                        )
                    )
                else:
                    with closing(scan(source, detector, None, lambda *_: None)) as found:
                        for _ in range(stop_after):
                            next(found)
                        if finders > 1:
                            self.assertTrue(self.helpers())
            except (VisionError, MemoryError) as caught:
                error = repr(caught)
        result += [repr(proposals), spans, source.gaps, source.end_pts]
        self.assertEqual(self.helpers(), [])
        # One thread for each finder while they look, then as many as before.
        threads = [call(1), call(self.threads)] if finders > 1 else []
        self.assertEqual(self.set.call_args_list, threads)
        self.assertIsNone(detector.ahead)
        return Told(observed, marks, samples, result, error)

    @staticmethod
    def helpers() -> list[str]:
        return [t.name for t in threading.enumerate() if t is not threading.main_thread()]

    def test_one_two_and_four_finders_tell_the_same_to_the_last_box(self) -> None:
        alone = self.search(1)
        self.assertEqual(self.nets[0].threads, {"MainThread"})
        self.assertEqual(self.held, 1)
        # The film has what may go wrong: a cut, a picture without ice, a gap, proposals.
        self.assertEqual((len(alone.observed), len(alone.samples)), (PICTURES, PICTURES))
        cuts = [i for i, sample in enumerate(alone.samples) if "cut=True" in str(sample)]
        self.assertEqual(cuts, [CUT, DARK, DARK + 1, GAP])
        self.assertEqual(len(alone.result[-2]), 1)
        self.assertIn("Proposal(", str(alone.result[-4]))
        self.assertEqual(alone.result[0].count("End("), 8)
        for finders in (2, 4):
            with self.subTest(finders=finders):
                self.assertEqual(self.search(finders), alone)
                self.assertEqual(len(self.nets), finders)
                for net in self.nets:
                    self.assertTrue(net.threads)
                    self.assertFalse([n for n in net.threads if not n.startswith("finder")])
                self.assertEqual(self.held, finders + 2)

    def test_a_finder_that_fails_counts_from_its_own_picture_on(self) -> None:
        whole = self.search(1)
        # Nobody asks what is on the picture without ice.
        self.assertEqual(self.search(2, {DARK: cv.error("no")}), whole)
        for picture in (0, 6, PICTURES - 1):
            alone = self.search(1, {picture: cv.error("no")})
            self.assertEqual(alone.marks[:picture], whole.marks[:picture])
            self.assertNotEqual(alone.marks[picture], whole.marks[picture])
            for finders in (2, 4):
                with self.subTest(picture=picture, finders=finders):
                    self.assertEqual(self.search(finders, {picture: cv.error("no")}), alone)

    def test_any_other_error_comes_out_at_its_own_picture(self) -> None:
        # The later one is there first: that look takes no time at all.
        fails = {6: MemoryError("first"), 10: MemoryError("later")}
        alone = self.search(1, fails)
        self.assertEqual((alone.error, len(alone.samples)), ("MemoryError('first')", 6))
        for finders in (2, 4):
            with self.subTest(finders=finders):
                told = self.search(finders, fails)
                self.assertEqual((told[:3], told.error), (alone[:3], alone.error))

    def test_a_film_that_breaks_off_is_told_up_to_there(self) -> None:
        alone = self.search(1, ends_at=11)
        self.assertEqual(alone.error, "VisionError('invalid_video')")
        self.assertEqual(len(alone.samples), 11)
        for finders in (2, 4):
            with self.subTest(finders=finders):
                told = self.search(finders, ends_at=11)
                self.assertEqual((told[:3], told.error), (alone[:3], alone.error))

    def test_a_stop_in_the_middle_ends_the_helpers_and_the_film(self) -> None:
        for finders in (1, 2, 4):
            with self.subTest(finders=finders):
                self.closed = 0
                self.search(finders, stop_after=5)
                self.assertEqual(self.closed, 1)
                self.assertLessEqual(self.held, 5 + finders + 1)


class OpeningTests(unittest.TestCase):
    def test_every_finder_is_opened_once_from_the_bytes_that_were_checked(self) -> None:
        nets = [Mock() for _ in range(4)]
        for net in nets:
            net.forward.return_value = np.zeros((1, 29_946, 6), np.float32)
        image: Image = np.full((192, 384, 3), 222, np.uint8)
        with (
            patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS="/nowhere/weights"),
            patch.object(detection, "FINDERS", 4),
            patch.object(weights, "ready", return_value=Mock(data=b"checked", sha="ab")) as ready,
            patch.object(weights, "opened") as opened,
            patch.object(cv.dnn, "readNetFromONNX", side_effect=nets) as load,
        ):
            detector = Detector()
            detector.net = Mock()
            for _ in range(2):
                pictures = iter([(i, image) for i in range(9)])
                with detection.Ahead(pictures, detector) as film:
                    for _, one in film:
                        self.assertEqual(detector.rink(one), [])
        self.assertEqual((ready.call_count, load.call_count), (1, 4))
        self.assertEqual([c.args[0].tobytes() for c in load.call_args_list], [b"checked"] * 4)
        opened.assert_called_once_with("finder", "ab")
        # Nine pictures of each film, and the blank one.
        self.assertEqual(sum(net.forward.call_count for net in nets), 19)


if __name__ == "__main__":
    unittest.main()
