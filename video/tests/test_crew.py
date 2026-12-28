"""Several processes measure a film's looks, and the search tells what one process tells."""

from __future__ import annotations

import multiprocessing
import os
import signal
import subprocess
import sys
import tempfile
import unittest
from collections.abc import Iterator
from concurrent.futures import Future, wait
from contextlib import closing
from functools import cache
from multiprocessing import util
from multiprocessing.connection import Connection
from pathlib import Path
from unittest.mock import Mock, patch

import cv2 as cv
import numpy as np
from test_finders import CUT, PICTURES, Session, film
from test_goal_frame import _frame
from vision import chip, contacts, crew, detection, index, numbers, times, tracking
from vision.detection import Detector
from vision.end_motion import EndScan
from vision.goal_frame import END_CROPS
from vision.media import Image, Room, Source, VisionError, decode, probe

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


class Sums:
    """In place of a number network: what it says of a sweater follows from its pixels."""

    def setInput(self, batch: np.ndarray) -> None:
        self.said = batch.reshape(len(batch), -1).sum(axis=1).astype(int)

    def forward(self) -> np.ndarray:
        out = np.zeros((len(self.said), 101), np.float32)
        # Mostly sure of the same number, so some rest while others are read again.
        number = np.where(self.said % 4, 34, self.said % 100)
        out[np.arange(len(self.said)), number] = np.where(self.said % 7, 0.99, 0.4)
        return out


def reader() -> numbers.Numbers:
    return numbers.Numbers(Sums(), Sums())


def begin(*args: object) -> None:
    detection._whole_rink = finder()
    numbers.reader = reader
    BEGIN(*args)
    crew._helper.detector.net = Mock()


def begin_off_the_chip(*args: object) -> None:
    begin(*args)
    chip.left(["a network"])


def begin_and_get_lost(*args: object) -> None:
    begin(*args)
    detection._whole_rink = finder({LOST: EOFError()})


def stops_at(number: signal.Signals) -> object:
    """In the middle of its third look's answer, which is more than a pipe holds."""
    send, sent = Connection._send, []

    def part(self: Connection, buf: bytes, write: object = os.write) -> None:
        if len(buf) > 1 << 16:
            sent.append(buf)
            if len(sent) == 3:
                os.write(self.fileno(), bytes(buf[:4000]))
                os.kill(os.getpid(), number)
        send(self, buf)

    return patch.object(Connection, "_send", part)


def begin_and_die_answering(*args: object) -> None:
    begin(*args)
    stops_at(signal.SIGKILL).start()


def begin_and_freeze_answering(*args: object) -> None:
    begin(*args)
    stops_at(signal.SIGSTOP).start()


def begin_and_freeze(*_: object) -> None:
    os.kill(os.getpid(), signal.SIGSTOP)


def begin_and_fail(*_: object) -> None:
    raise MemoryError("MARKER_rink7")


def begin_without(*args: object) -> None:
    begin(*args)
    detection._whole_rink = lambda part: None


def source(path: Path) -> Source:
    one = probe(0, {"path": str(path), "angle": "rink", "offset": 0}, panorama=True)
    one.replay_tracking = one.review_prints = True
    one.restrict(0, 60)
    return one


class Searches(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS=""))
        self.enterContext(patch.object(detection, "_whole_rink", finder()))
        self.enterContext(patch.object(detection, "_runtime", return_value=(None, [])))
        self.detector = Detector()
        self.detector.net = Mock()
        self.told: list[bool] = []
        self.here = Mock(side_effect=numbers._cut)  # Sweaters cut by who follows the film.
        self.enterContext(patch.object(numbers, "_cut", self.here))
        self.addCleanup(lambda: self.assertEqual(multiprocessing.active_children(), []))

    def source(self) -> Source:
        return source(self.path)

    def search(self, helpers: int, begin: object = begin, ends_at: int | None = None) -> object:
        """All that a search tells, in its order."""
        rows: list[str] = []
        proposals: list[object] = []
        spans: list[tuple[int, int]] = []
        answer = crew.Crew._answer
        self.told = []
        self.here.reset_mock()

        def answered(one: crew.Crew) -> crew.Look | None:
            look = answer(one)
            self.told.append(look is not None)
            return look

        def reading(source: Source, room: Room | None = None) -> Iterator[tuple[int, Image]]:
            for i, one in enumerate(decode(source, room)):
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
            patch.object(numbers, "reader", cache(reader)),
            patch.object(index, "scan", scanned),
        ):
            try:
                result = index._index(
                    self.source(),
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


class CrewTests(Searches):
    @classmethod
    def setUpClass(cls) -> None:
        cls.path = film(Path(cls.enterClassContext(tempfile.TemporaryDirectory())) / "film.mp4")

    def test_any_number_of_helpers_tells_the_same(self) -> None:
        one = self.search(1)
        self.assertEqual(self.told, [False] * PICTURES)
        self.assertEqual(len(one[0]), 2 * PICTURES + 1)
        self.assertRegex(one[0][-1], r"numbers=\(\(")
        self.assertTrue(self.here.called)
        for helpers in (2, 4):
            with self.subTest(helpers=helpers):
                self.assertEqual(self.search(helpers), one)
                self.assertEqual(self.told, [True] * PICTURES)
                self.here.assert_not_called()

    def test_a_finder_on_a_chip_looks_for_all_helpers(self) -> None:
        one = self.search(1)
        with patch.object(Detector, "apart", return_value=True):
            self.assertEqual(self.search(2, begin_without), one)
        self.assertEqual(self.told, [True] * PICTURES)

    def test_a_helper_says_what_ran_off_the_chip(self) -> None:
        self.addCleanup(chip.forget)
        self.search(2)
        self.assertEqual(chip.off(), set())
        self.search(2, begin_off_the_chip)
        self.assertEqual(chip.off(), {"a network"})

    def test_after_a_lost_helper_the_search_goes_on_by_itself(self) -> None:
        one = self.search(1)
        self.assertEqual(self.search(2, begin_and_get_lost), one)
        self.assertEqual(len(self.told), PICTURES)
        # The other helper may have been at one of these when the first was lost.
        self.assertIn(self.told.index(False), range(LOST - 2, LOST + 1))
        self.assertFalse(any(self.told[LOST:]))

    def test_a_helper_lost_or_frozen_in_the_middle_of_an_answer_holds_nobody_up(self) -> None:
        # Its picture, and all that were read already, are measured again by the search.
        one = self.search(1)
        for begin_bad, limit in ((begin_and_die_answering, 60.0), (begin_and_freeze_answering, 5)):
            with self.subTest(begin=begin_bad.__name__), patch.object(crew, "_LIMIT", limit):
                self.assertEqual(self.search(2, begin_bad), one)
                self.assertEqual(len(self.told), PICTURES)
                self.assertIn(True, self.told)
                self.assertFalse(any(self.told[self.told.index(False) :]))

    def test_nobody_waits_for_a_helper_once_the_time_is_up(self) -> None:
        up = Mock(return_value=True)
        asked: Future[object] = Future()
        with (
            patch.object(crew, "_ASK", 0),
            crew.Crew(lambda _: iter(()), (2, 2), None, 2, self.detector, None, up) as one,
        ):
            self.assertIsNone(one._told(asked))
            self.assertTrue(one._lost)
        up.assert_called_once_with()

    def test_frozen_helpers_hold_the_sweaters_up_for_one_limit_only(self) -> None:
        late: list[bool] = []

        def waited(asked: list[Future[object]], seconds: float) -> object:
            ended = wait(asked, seconds)
            late.append(not ended.done)
            return ended

        eights = [[numbers.Crop(np.zeros((2, 2, 3), np.uint8)) for _ in range(8)] for _ in range(5)]
        with (
            patch.object(crew, "_begin", begin_and_freeze),
            patch.multiple(crew, _LIMIT=0.1, _ASK=3, wait=waited),
            crew.Crew(lambda _: iter(()), (2, 2), None, 2, self.detector, reader()) as one,
        ):
            one._shelf.room((4, 6, 3))
            one._open()
            for crops in eights:  # More than there are helpers, so some are never begun.
                one._hand(crops)
            self.assertFalse(any(crop.said() for crops in eights for crop in crops))
        self.assertEqual(late.count(True), 1)

    def test_without_a_thread_for_a_helper_the_search_goes_on_alone(self) -> None:
        one = self.search(1)
        submit = crew._Pool.submit
        for refused in (crew._look, crew._read):

            def asked(pool: object, work: object, *args: object, no: object = refused) -> object:
                if work is no:
                    raise RuntimeError("can't start new thread")
                return submit(pool, work, *args)

            with (
                self.subTest(refused=refused.__name__),
                patch.object(crew._Pool, "submit", asked),
            ):
                self.assertEqual(self.search(2), one)
                self.assertFalse(self.told[-1])

    def test_without_room_or_processes_the_search_goes_on_alone(self) -> None:
        one = self.search(1)
        spawn = util.spawnv_passfds

        def refused(path: str, args: list[str], fds: list[int]) -> int:
            if any("spawn_main" in str(arg) for arg in args):
                raise BlockingIOError
            return spawn(path, args, fds)

        for where, what, fails in (
            (util, "spawnv_passfds", refused),
            (crew, "Arena", Mock(side_effect=OSError)),
        ):
            with self.subTest(what=what), patch.object(where, what, fails):
                times.forget()
                self.assertEqual(self.search(2), one)
                self.assertEqual(self.told, [False] * PICTURES)
                self.assertIn('"helpers":0', times._job.line())
        times.forget()
        self.search(2)
        self.assertIn('"helpers":2', times._job.line())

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


# A scrimmage between two bare nets. Three views of a post, a second apart, prove it from
# the fifth second on, and the pause in the film makes everybody learn it again. After it the
# right net has no crossbar at first: only the left posts are proven before the film ends.
LEARNED, STRETCH = 20, 23
# Contacts with the ice in what _frame() draws, and what a finder makes of each post.
POSTS = ((117, 135), (177, 111))


def red_at(i: int) -> int:
    return 1300 - 32 * i + 880 * (i >= STRETCH)  # In front of the left net before the pause.


def scrimmage(i: int) -> Image:
    image = np.full((1920, 3840, 3), 190, np.uint8)
    image[:700] = 45
    for end, (x, y) in enumerate(END_CROPS):
        crop = _frame(omit=1) if end and STRETCH <= i < STRETCH + 5 else _frame()
        image[y : y + 200, x : x + 320] = (crop[:, ::-1] if end else crop)[:, :, None]
    image[770:970, red_at(i) : red_at(i) + 90] = 19, 43, 162
    image[1100:1360, 1900 + 40 * i : 2010 + 40 * i] = 150, 60, 20
    return image


class Taken(Fatal):
    """A finder that takes every post for a skater, and some of them for two."""

    def run(self, _: list[str], feed: dict[str, np.ndarray]) -> list[np.ndarray]:
        red, _, blue = feed["input"][0]
        found = []
        for mask in (red - blue > 0.3, blue - red > 0.3):
            x, y, w, h = cv.boundingRect(mask.astype(np.uint8))
            found.append((x, y, x + w, y + h, 0.9))
        for i in self.fails:
            if abs(found[0][0] * 3840 / 1472 - red_at(i)) < 5:
                os._exit(9)
        for end, (u, v) in enumerate(END_CROPS):
            for at, (x, y) in enumerate(POSTS):
                left, foot = u + (320 - x - 7 if end else x - 21), v + y
                for wider in range(0, 6 * at + 1, 6):
                    box = left - wider, foot - 60, left + 28, foot + 2
                    found.append((*(n * 1472 / 3840 for n in box), 0.6 - wider / 100))
        raw = np.zeros((1, self.rows, 6), np.float32)
        raw[0, : len(found), :5] = found
        return [raw]


def begin_among_posts(*args: object) -> None:
    begin(*args)
    detection._whole_rink = taken()


def begin_among_posts_and_suspect_none(*args: object) -> None:
    begin_among_posts(*args)
    crew._helper.posts = None


def begin_among_posts_and_get_lost(*args: object) -> None:
    begin(*args)
    detection._whole_rink = taken({LEARNED + 1: EOFError()})


def begin_among_posts_and_die_answering(*args: object) -> None:
    begin_among_posts(*args)
    stops_at(signal.SIGKILL).start()


def taken(fails: dict[int, Exception] | None = None) -> object:
    session = Taken(1472, fails or {})
    return lambda part: session if part == "finder" else None


class PostTests(Searches):
    """The posts are told by who follows the film, whoever measured the looks."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.path = Path(cls.enterClassContext(tempfile.TemporaryDirectory())) / "film.mp4"
        subprocess.run(
            [
                *("ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24"),
                *("-video_size", "3840x1920", "-framerate", "5", "-i", "pipe:0"),
                *("-vf", f"setpts='PTS+if(gte(N,{STRETCH}),2/TB,0)'", "-fps_mode", "passthrough"),
                *("-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-threads:v", "2"),
                *("-bsf:v", "setts=duration='if(DURATION,DURATION,1/(5*TB))'"),
                *("-pix_fmt", "yuv420p", str(cls.path)),
            ],
            input=b"".join(scrimmage(i).tobytes() for i in range(2 * STRETCH)),
            check=True,
        )

    def setUp(self) -> None:
        super().setUp()
        self.enterContext(patch.object(detection, "_whole_rink", taken()))
        self.ends = EndScan()  # One for all, as a search tells its address too.
        self.left: list[int] = []  # How many contacts were posts, look by look.
        real = contacts.without_posts

        def without(*args: object) -> object:
            told = real(*args)
            self.left.append(len(args[3]) - len(told[1]))
            return told

        self.enterContext(patch.object(contacts, "without_posts", without))
        # People united by who follows the film: nobody measured just them for it.
        self.alone = Mock(side_effect=contacts._union)
        self.enterContext(patch.object(contacts, "_union", self.alone))

    def source(self) -> Source:
        one = super().source()
        one.end_scan = self.ends
        return one

    def search(self, *args: object) -> object:
        self.left.clear()
        self.ends.hints.clear()
        self.alone.reset_mock()
        return super().search(*args), list(self.left), list(self.ends.hints)

    def test_helpers_tell_the_same_of_a_film_with_bare_posts(self) -> None:
        one = self.search(1)
        with self.subTest("The posts are learned late, forgotten at the pause, learned again"):
            learned = [i % STRETCH >= LEARNED for i in range(2 * STRETCH)]
            self.assertEqual([n > 0 for n in one[1]], learned)
        # Two of four at last. A helper measured everybody, and all but the four: neither fits.
        some = one[1][STRETCH + LEARNED :]
        self.assertEqual(some, [2] * (STRETCH - LEARNED))
        for helpers in (2, 3):
            with self.subTest(helpers=helpers):
                self.assertEqual(self.search(helpers, begin_among_posts), one)
                self.assertEqual(self.told, [True] * 2 * STRETCH)
                self.assertEqual(self.alone.call_count, len(some))
        with self.subTest("Nobody measured just the people who are left"):
            self.assertEqual(self.search(2, begin_among_posts_and_suspect_none), one)
            self.assertEqual(self.told, [True] * 2 * STRETCH)
            self.assertEqual(self.alone.call_count, sum(learned))
        for bad in (begin_among_posts_and_get_lost, begin_among_posts_and_die_answering):
            with self.subTest(begin=bad.__name__):
                self.assertEqual(self.search(2, bad), one)
                self.assertIn(True, self.told)
                self.assertFalse(any(self.told[self.told.index(False) :]))

    def test_helpers_change_no_hint_of_a_speck_at_the_net(self) -> None:
        self.path = self.path.with_name("speck.mp4")
        x, y = END_CROPS[0][0] + 138, END_CROPS[0][1] + 140
        specks = ",".join(
            f"drawbox={x + 2 * k}:{y - 4 * k}:3:3:0x464646:fill:enable='eq(n,{60 + k})'"
            for k in range(7)
        )
        subprocess.run(
            [
                *("ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24"),
                *("-video_size", "3840x1920", "-framerate", "30", "-i", "pipe:0"),
                *("-vf", f"format=yuv420p,loop=131:1,{specks}", "-c:v", "libx264"),
                *("-preset", "ultrafast", "-qp", "0", "-threads:v", "2", str(self.path)),
            ],
            input=scrimmage(0).tobytes(),
            check=True,
        )
        one = self.search(1)
        self.assertEqual(len(one[2]), 1)
        self.assertEqual(self.search(2, begin_among_posts), one)
        self.assertEqual(self.told, [True] * 22)


class ApartTests(unittest.TestCase):
    def test_the_finder_is_apart_where_it_really_runs_on_a_chip(self) -> None:
        for chips, runs_on, apart in (
            ([], "CPUExecutionProvider", False),
            ([("Chip", {})], "Chip", True),
            ([("Chip", {})], "CPUExecutionProvider", False),
        ):
            with (
                self.subTest(chips=chips, runs_on=runs_on),
                patch.dict(os.environ, HONE_YOLOX_PATH=""),
                patch.object(detection, "_runtime", return_value=(None, chips)),
                patch.object(detection, "_find_whole", return_value=[]),
                patch.object(
                    detection,
                    "_whole_rink",
                    return_value=Mock(**{"get_providers.return_value": [runs_on]}),
                ),
            ):
                detector = Detector()
                detector.net = Mock()
                self.assertEqual(detector.apart(), apart)


class ShelfTests(unittest.TestCase):
    def test_a_picture_made_in_its_place_is_not_copied(self) -> None:
        shelf = crew._Shelf(2)
        made = shelf.room((4, 6, 3))
        kept, at = shelf.keep(made)
        self.assertIs(kept, made)
        self.assertEqual(at, 0)
        copied, at = shelf.keep(np.ones((4, 6, 3), np.uint8))
        self.assertEqual((at, copied.min()), (1, 1))

    def test_a_place_is_free_once_nobody_holds_a_part_of_its_picture(self) -> None:
        shelf = crew._Shelf(1)
        made = shelf.room((4, 6, 3))
        part = made[1:3]
        del made
        self.assertIsNone(shelf.room((4, 6, 3)))
        del part
        self.assertIsNotNone(shelf.room((4, 6, 3)))

    def test_its_memory_is_given_back_when_it_closes(self) -> None:
        shelf = crew._Shelf(2)
        shelf.room((4, 6, 3))
        file = shelf.memory.fd
        shelf.close()
        self.assertRaises(OSError, os.fstat, file)

    @unittest.skipUnless(sys.platform == "linux", "Linux only")
    def test_the_pictures_are_never_in_a_file(self) -> None:
        # As in a container whose /dev/shm has room for nothing.
        full = Mock(f_frsize=1, f_bavail=0)
        with patch.object(os, "statvfs", return_value=full):
            shelf = crew._Shelf(2)
            self.assertIsNotNone(shelf.room((4, 6, 3)))
        self.assertRegex(os.readlink(f"/proc/self/fd/{shelf.memory.fd}"), "^/memfd:")


class SizeTests(unittest.TestCase):
    def test_processors_and_memory_say_how_many_help(self) -> None:
        for cpus, memory, limit, helpers in (
            (12, 64, None, 12),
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
                patch.object(chip, "HERE", False),
            ):
                self.assertEqual(crew.size(), helpers)

    def test_on_the_chips_machine_the_rest_of_the_job_keeps_a_processor(self) -> None:
        for cpus, helpers in ((12, 5), (4, 3), (1, 1)):
            with (
                self.subTest(cpus=cpus),
                patch.object(os, "process_cpu_count", return_value=cpus, create=True),
                patch.object(os, "sysconf", side_effect=[1 << 12, 64 << 18]),
                patch.object(chip, "HERE", True),
            ):
                self.assertEqual(crew.size(), helpers)


if __name__ == "__main__":
    unittest.main()
