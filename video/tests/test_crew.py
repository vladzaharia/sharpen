"""Several processes measure a film's looks, and the search tells what one process tells."""

from __future__ import annotations

import multiprocessing
import os
import subprocess
import sys
import tempfile
import unittest
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
from test_finders import CUT, PICTURES, Session, film
from vision import crew, detection, index, tracking
from vision.detection import Detector
from vision.media import Image, Source, VisionError, decode, probe

BEGIN = crew._begin
LOST = 11  # The picture that ends whoever looks at it.


class Fatal(Session):
    def run(self, names: list[str], feed: dict[str, np.ndarray]) -> list[np.ndarray]:
        try:
            return super().run(names, feed)
        except EOFError:
            os._exit(9)


def finder(fails: dict[int, Exception] | None = None) -> object:
    """In place of the file of the whole rink's finder."""
    session = Fatal(1472, fails or {})
    return lambda part: session if part == "finder" else None


def begin(*args: object) -> None:
    detection._whole_rink = finder()
    BEGIN(*args)
    crew._helper.detector.net = Mock()


def begin_and_get_lost(*args: object) -> None:
    begin(*args)
    detection._whole_rink = finder({LOST: EOFError()})


def begin_without(*args: object) -> None:
    begin(*args)
    detection._whole_rink = lambda part: None


def source(path: Path) -> Source:
    one = probe(0, {"path": str(path), "angle": "rink", "offset": 0}, panorama=True)
    one.replay_tracking = one.review_prints = True
    one.restrict(0, 60)
    return one


class CrewTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS=""))
        self.enterContext(patch.object(detection, "_whole_rink", finder()))
        self.detector = Detector()
        self.detector.net = Mock()
        self.told: list[bool] = []
        self.addCleanup(lambda: self.assertEqual(multiprocessing.active_children(), []))

    @classmethod
    def setUpClass(cls) -> None:
        cls.path = film(Path(cls.enterClassContext(tempfile.TemporaryDirectory())) / "film.mp4")

    def search(self, helpers: int, begin: object = begin, ends_at: int | None = None) -> object:
        """All that a search tells, in its order."""
        rows: list[str] = []
        proposals: list[object] = []
        spans: list[tuple[int, int]] = []
        answer = crew.Crew._answer
        self.told = []

        def answered(one: crew.Crew) -> crew.Look | None:
            look = answer(one)
            self.told.append(look is not None)
            return look

        def reading(source: Source) -> Iterator[tuple[int, Image]]:
            for i, one in enumerate(decode(source)):
                if i == ends_at:
                    raise VisionError("invalid_video")
                yield one

        def scanned(*args: object, **more: object) -> Iterator[tracking.Sample]:
            with closing(tracking.scan(*args, **more)) as found:
                for sample in found:
                    rows.append(repr(sample))
                    yield sample

        with (
            patch.object(crew, "size", return_value=helpers),
            patch.object(crew, "_begin", begin),
            patch.object(crew.Crew, "_answer", answered),
            patch.object(tracking, "decode", reading),
            patch.object(index, "scan", scanned),
        ):
            try:
                result = index._index(
                    source(self.path),
                    self.detector,
                    None,
                    proposals,
                    spans,
                    lambda *row: rows.append(repr(row)),
                    ended=lambda *ends: rows.append(repr(ends)),
                )
            except VisionError as error:
                result = str(error)
        return rows, result, repr(proposals), spans

    def test_any_number_of_helpers_tells_the_same(self) -> None:
        one = self.search(1)
        self.assertEqual(self.told, [False] * PICTURES)
        self.assertEqual(len(one[0]), 2 * PICTURES + 1)
        for helpers in (2, 4):
            with self.subTest(helpers=helpers):
                self.assertEqual(self.search(helpers), one)
                self.assertEqual(self.told, [True] * PICTURES)

    def test_after_a_lost_helper_the_search_goes_on_by_itself(self) -> None:
        one = self.search(1)
        self.assertEqual(self.search(2, begin_and_get_lost), one)
        self.assertEqual(len(self.told), PICTURES)
        # The other helper may have been at one of these when the first was lost.
        self.assertIn(self.told.index(False), range(LOST - 2, LOST + 1))
        self.assertFalse(any(self.told[LOST:]))

    def test_without_a_finder_of_the_whole_rink_nobody_helps(self) -> None:
        one = self.search(1)
        self.assertEqual(self.search(2, begin_without), one)
        self.assertFalse(any(self.told))

    def test_an_error_in_the_film_comes_at_its_picture(self) -> None:
        one = self.search(1, ends_at=CUT)
        self.assertEqual((one[1], len(one[0])), ("invalid_video", CUT))
        self.assertEqual(self.search(2, ends_at=CUT), one)

    def test_a_stop_in_the_middle_leaves_no_helper(self) -> None:
        with (
            patch.object(crew, "size", return_value=2),
            patch.object(crew, "_begin", begin),
            closing(
                tracking.scan(source(self.path), self.detector, None, lambda *_: None)
            ) as found,
        ):
            for _ in range(5):
                next(found)
            self.assertEqual(len(multiprocessing.active_children()), 2)
        self.assertEqual(multiprocessing.active_children(), [])

    def test_helpers_end_with_the_program_that_started_them(self) -> None:
        # They hold its output open, so this returns only once the last of them is gone.
        code = """
import os, sys
from pathlib import Path
from unittest.mock import Mock, patch
import test_crew as t
detector = t.Detector()
detector.net = Mock()
with patch.object(t.crew, "size", return_value=2), patch.object(t.crew, "_begin", t.begin):
    found = t.tracking.scan(t.source(Path(sys.argv[1])), detector, None, lambda *_: None)
    next(found)
    print(len(t.multiprocessing.active_children()), flush=True)
    os.kill(os.getpid(), 9)
"""
        done = subprocess.run(
            [sys.executable, "-c", code, str(self.path)],
            env={**os.environ, "PYTHONPATH": os.pathsep.join(sys.path)},
            stdout=subprocess.PIPE,
            timeout=120,
            check=False,
        )
        self.assertEqual((done.returncode, done.stdout), (-9, b"2\n"))


class SizeTests(unittest.TestCase):
    def test_processors_and_memory_say_how_many_help(self) -> None:
        for cpus, memory, limit, helpers in (
            (8, 64, None, 8),
            (4, 64, "max", 4),
            (8, 64, 8, 3),
            (8, 4, None, 1),
            (1, 64, None, 1),
        ):
            said = "max" if limit == "max" else str((limit or 64) << 30)
            with (
                self.subTest(cpus=cpus, memory=memory, limit=limit),
                patch.object(os, "process_cpu_count", return_value=cpus, create=True),
                patch.object(os, "sysconf", side_effect=[1 << 12, memory << 18]),
                patch.object(Path, "read_text", return_value=said),
            ):
                self.assertEqual(crew.size(), helpers)


if __name__ == "__main__":
    unittest.main()
