"""Several finders at once find on drawn film what one finds, and leave nothing behind."""

from __future__ import annotations

import io
import os
import subprocess
import tempfile
import threading
import time
import unittest
from collections.abc import Iterator
from contextlib import closing, redirect_stderr
from pathlib import Path
from typing import NamedTuple
from unittest.mock import Mock, call, patch

import cv2 as cv
import numpy as np
from processor import weights
from vision import contacts, crew, detection, index, replay_tracker, tracking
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
            # FFmpeg 7 leaves the last picture no time of its own after setpts.
            *("-bsf:v", "setts=duration='if(DURATION,DURATION,1/(5*TB))'"),
            *("-pix_fmt", "yuv420p", str(path)),
        ],
        input=b"".join(drawn(i).tobytes() for i in range(PICTURES)),
        check=True,
    )
    return path


class Session:
    """A finder that knows sweaters, as one open file that every helper asks."""

    def __init__(self, width: int, fails: dict[int, Exception]) -> None:
        self.shape, self.rows = [1, 3, 736, width], {1472: 22_218, 1984: 29_946}[width]
        self.left = (width - 1472) // 2
        self.fails = fails
        self.threads: set[str] = set()

    def get_inputs(self) -> list[Mock]:
        return [Mock(shape=self.shape)]

    def run(self, _: list[str], feed: dict[str, np.ndarray]) -> list[np.ndarray]:
        self.threads.add(threading.current_thread().name)
        red, _, blue = feed["input"][0]
        raw = np.zeros((1, self.rows, 6), np.float32)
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
        return [raw]

    def shows(self, i: int, x: float) -> bool:
        return i != DARK and abs(self.left + (90 + 9 * i + i % 3) * 1.4375 - x) < 4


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
        # The finders of one process. `test_crew` has those of several.
        self.enterContext(patch.object(crew, "size", return_value=1))
        self.threads = cv.getNumThreads()
        self.set = self.enterContext(patch.object(cv, "setNumThreads", wraps=cv.setNumThreads))
        self.sessions: dict[str, Session] = {}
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
        self.sessions = {}
        self.set.reset_mock()

        def opened(part: str) -> Session:
            # The first one asked for is the one that fails.
            width = 1984 if part == "finder-wide" else 1472
            self.sessions[part] = Session(width, {} if self.sessions else fails or {})
            return self.sessions[part]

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
            patch.object(detection.chip, "HERE", False),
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
            except VisionError as caught:
                error = repr(caught)
        result += [repr(proposals), spans, source.gaps, source.end_pts]
        self.assertEqual(self.helpers(), [])
        # One thread for each finder while they look, then as many as before.
        threads = [call(1), call(self.threads)] * len(self.sessions) if finders > 1 else []
        self.assertEqual(self.set.call_args_list, threads)
        self.assertIsNone(detector.ahead)
        return Told(observed, marks, samples, result, error)

    @staticmethod
    def helpers() -> list[str]:
        return [t.name for t in threading.enumerate() if t is not threading.main_thread()]

    def test_one_two_and_four_finders_tell_the_same_to_the_last_box(self) -> None:
        alone = self.search(1)
        self.assertEqual(self.sessions["finder"].threads, {"MainThread"})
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
                helpers = {f"finder_{i}" for i in range(finders)}
                self.assertLessEqual(self.sessions["finder"].threads, helpers)
                self.assertEqual(self.held, finders + 2)

    def test_a_finder_that_fails_counts_from_its_own_picture_on(self) -> None:
        whole = self.search(1)
        # Nobody asks what is on the picture without ice.
        self.assertEqual(self.search(2, {DARK: Exception("the runtime")}), whole)
        for picture in (0, 6, PICTURES - 1):
            # The next look fails too, and with several finders it may do so first.
            fails = {picture: Exception("the runtime"), picture + 1: MemoryError()}
            alone = self.search(1, fails)
            self.assertEqual(alone.marks[:picture], whole.marks[:picture])
            self.assertNotEqual(alone.marks[picture], whole.marks[picture])
            for finders in (2, 4):
                with self.subTest(picture=picture, finders=finders):
                    self.assertEqual(self.search(finders, fails), alone)

    def test_after_the_wide_finder_the_usual_one_looks_from_that_picture_on(self) -> None:
        # The film is 2:1. Here that is wide.
        self.enterContext(patch.object(detection, "_WIDE", 1.9))
        whole = self.search(1)
        self.assertEqual(list(self.sessions), ["finder-wide"])
        fails = {6: Exception("the runtime")}
        alone = self.search(1, fails)
        self.assertEqual(alone.marks[:6], whole.marks[:6])
        self.assertNotEqual(alone.marks[6], whole.marks[6])
        for finders in (2, 4):
            with self.subTest(finders=finders):
                self.assertEqual(self.search(finders, fails), alone)
                self.assertEqual(list(self.sessions), ["finder-wide", "finder"])
                self.assertEqual(self.held, finders + 2)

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
    def test_there_is_a_finder_for_each_processor(self) -> None:
        self.assertEqual(detection.FINDERS, min(4, os.cpu_count() or 1))

    def test_the_checked_bytes_are_opened_once_and_every_finder_looks_with_them(self) -> None:
        looks: list[str] = []
        together = threading.Barrier(4)

        def run(*_: object) -> list[np.ndarray]:
            looks.append(threading.current_thread().name)
            if len(looks) > 1:  # The first is blank. Then nobody ends before four look.
                together.wait(30)
            return [np.zeros((1, 22_218, 6), np.float32)]

        session = Mock(run=run)
        session.get_inputs.return_value = [Mock(shape=[1, 3, 736, 1472])]
        image: Image = np.full((192, 384, 3), 222, np.uint8)
        with (
            patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS="/nowhere/weights"),
            patch.object(detection, "FINDERS", 4),
            patch.object(detection.chip, "HERE", False),
            patch.object(weights, "ready", return_value=Mock(data=b"checked", sha="ab")) as ready,
            patch.object(weights, "opened") as opened,
            patch.object(detection, "_open", return_value=session) as load,
        ):
            detector = Detector()
            detector.net = Mock()
            for _ in range(2):
                pictures = iter([(i, image) for i in range(8)])
                with detection.Ahead(pictures, detector) as film:
                    for _, one in film:
                        self.assertEqual(detector.rink(one), [])
        ready.assert_called_once()
        load.assert_called_once_with(b"checked", chips=True)
        opened.assert_called_once_with("finder", "ab")
        # The blank one, and eight pictures of each film.
        self.assertEqual((looks[0], len(looks)), ("MainThread", 17))
        self.assertEqual(set(looks[1:]), {f"finder_{i}" for i in range(4)})

    def test_a_file_that_the_chip_refuses_looks_on_the_processors(self) -> None:
        good, bad, none = Mock(), Mock(), Mock()
        for session in good, bad, none:
            session.get_inputs.return_value = [Mock(shape=[1, 3, 736, 1472])]
            session.run.return_value = [np.zeros((1, 22_218, 6), np.float32)]
            session.get_providers.return_value = ["CoreMLExecutionProvider"]
        none.get_providers.return_value = ["CPUExecutionProvider"]
        bad.run.side_effect = Exception("the runtime")
        refused = Exception("no permission to save weight.bin")
        slow = "finder_on_processors finder\n"
        cases = {
            "opens on the chip": ([good], good, [True], [], "finder_on_chip finder\n"),
            "opens without one": ([none], none, [True], [], slow),
            "is refused as it opens": ([refused, good], good, [True, False], ["ab"], slow),
            "fails at its first look": ([bad, good], good, [True, False], ["ab"], slow),
            "opens nowhere": (
                [refused, refused],
                None,
                [True, False],
                [],
                "finder_not_opened finder\n",
            ),
        }
        for name, (opens, session, asked, off, word) in cases.items():
            with (
                self.subTest(name),
                redirect_stderr(io.StringIO()) as said,
                patch.dict(os.environ, HONE_MODELS="/nowhere/weights"),
                patch.object(weights, "ready", return_value=Mock(data=b"checked", sha="ab")),
                patch.object(weights, "opened") as opened,
                patch.object(detection.chip, "HERE", True),
                patch.object(detection.chip, "left") as left,
                patch.object(detection, "_open", side_effect=opens) as load,
            ):
                self.assertIs(detection._whole_rink("finder"), session)
                self.assertEqual([one.kwargs["chips"] for one in load.call_args_list], asked)
                self.assertEqual([one.args[0] for one in left.call_args_list], [off] if off else [])
                self.assertEqual(opened.call_count, session is not None)
                self.assertEqual(said.getvalue(), word)


if __name__ == "__main__":
    unittest.main()
