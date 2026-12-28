"""The finder that takes the whole rink in one look, from made-up outputs and tiny files."""

from __future__ import annotations

import builtins
import io
import json
import os
import unittest
from contextlib import redirect_stderr
from fractions import Fraction
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import NamedTuple
from unittest.mock import Mock, call, patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from processor import weights
from processor.director import direct_replay
from vision import detection, panorama
from vision.contacts import collect
from vision.detection import Box, Detector, Player
from vision.media import Image, Source
from vision.replay_tracker import ReplayTracker
from vision.shape import Shape

Row = tuple[float, float, float, float, float, float]


class Model(NamedTuple):
    data: bytes
    sha: str


def _output(*rows: Row) -> NDArray[np.float32]:
    raw = np.zeros((1, 22_218, 6), np.float32)
    for i, row in enumerate(rows):
        raw[0, i] = row
    return raw


def _seen(x: int, y: int, w: int, h: int, sure: float, kind: int = 0) -> Row:
    """Somebody in a 3840 x 1920 picture, as the finder tells it."""
    k = 1472 / 3840
    return x * k, y * k, (x + w) * k, (y + h) * k, sure, kind


def _session(width: int = 1472) -> Mock:
    """An opened finder of one declared size that sees nobody."""
    session = Mock()
    # As the two files declare it: the wide one names its number of pictures.
    batch = 1 if width == 1472 else "batch"
    session.get_inputs.return_value = [Mock(shape=[batch, 3, 736, width])]
    rows = {1472: 22_218, 1984: 29_946}[width]
    session.run.return_value = [np.zeros((1, rows, 6), np.float32)]
    session.get_providers.return_value = ["CoreMLExecutionProvider", "CPUExecutionProvider"]
    return session


def _field(key: int, data: bytes | int) -> bytes:
    """One field of a protobuf message. The image has no `onnx` to write a model with."""

    def number(value: int) -> bytes:
        out = bytearray()
        while value > 0x7F:
            out.append(value & 0x7F | 0x80)
            value >>= 7
        return bytes((*out, value))

    if isinstance(data, int):
        return number(key << 3) + number(data)
    return number(key << 3 | 2) + number(len(data)) + data


def _floats(name: str, shape: tuple[int | str, ...]) -> bytes:
    """What a graph takes or gives: its name and shape. A word names a size nobody counted."""
    dims = b"".join(
        _field(1, _field(1, size) if isinstance(size, int) else _field(2, size.encode()))
        for size in shape
    )
    return _field(1, name.encode()) + _field(2, _field(1, _field(1, 1) + _field(2, dims)))


def _model(
    rows: NDArray[np.float32],
    look: tuple[int, int] = (1472, 736),
    op: str = "Identity",
    batch: int | str = 1,
) -> bytes:
    """A whole ONNX file that answers these rows to any picture of that size."""
    node = _field(1, b"rows") + _field(2, b"output") + _field(4, op.encode())
    kept = b"".join(_field(1, size) for size in rows.shape)
    kept += _field(2, 1) + _field(8, b"rows") + _field(9, rows.tobytes())
    graph = _field(1, node) + _field(2, b"g") + _field(5, kept)
    graph += _field(11, _floats("input", (batch, 3, look[1], look[0])))
    graph += _field(12, _floats("output", rows.shape))
    return _field(1, 8) + _field(7, graph) + _field(8, _field(2, 17))


class WholeFinderTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS=""))
        self.session = _session()
        self.enterContext(patch.object(detection, "_whole_rink", return_value=self.session))
        self.detector = Detector()
        # The other finder is there and is never asked.
        self.detector.net = Mock()
        self.detector.net.run.side_effect = AssertionError("the other finder")

    def look(self, image: Image) -> list[detection.Found]:
        found = self.detector.rink(image)
        assert found is not None
        return found

    def test_boxes_and_sureties_come_back_on_the_scale_of_the_picture(self) -> None:
        image: Image = np.full((1920, 3840, 3), (10, 20, 250), np.uint8)
        self.session.run.return_value = [
            _output(
                _seen(700, 330, 60, 120, 0.0459),
                _seen(100, 900, 80, 160, 0.95, 2),
                _seen(2000, 900, 80, 160, 0.70),
                # The same body as an official: one of the two stays.
                _seen(2008, 904, 80, 160, 0.60, 2),
                _seen(3000, 700, 60, 130, 0.581, 1),
                _seen(3100, 700, 60, 130, 0.579, 1),
                # Half outside the picture, and all of it. Both say so.
                _seen(-40, 1000, 90, 160, 0.90),
                _seen(-200, 1000, 90, 160, 0.90),
            )
        ]
        found = self.look(image)
        self.assertEqual(
            [one.box for one in found],
            [
                (100, 900, 80, 160),
                (-40, 1000, 90, 160),
                (-200, 1000, 90, 160),
                (2000, 900, 80, 160),
                (3000, 700, 60, 130),
                (3100, 700, 60, 130),
                (700, 330, 60, 120),
            ],
        )
        self.assertEqual(
            [one.kind for one in found],
            ["official", "person", "person", "person", "goalie", "goalie", "person"],
        )
        self.assertAlmostEqual(found[-1].score, 0.032, 3)
        self.assertEqual(detection.strong(found), [one.box for one in found[:5]])
        self.assertFalse(any(one.shared for one in found))

        names, feed = self.session.run.call_args.args
        blob = feed["input"]
        self.assertEqual((names, list(feed)), (["output"], ["input"]))
        self.assertEqual((blob.shape, blob.dtype), ((1, 3, 736, 1472), np.float32))
        np.testing.assert_allclose(blob[0, :, 300, 0], (250 / 255, 20 / 255, 10 / 255), 1e-5)
        # The home film's shape leaves no black anywhere.
        self.assertTrue((blob[0] > 0).all())

    def test_a_picture_that_fills_every_place_keeps_the_surest_thousand(self) -> None:
        at = np.arange(5000)
        boxes = np.column_stack((at % 100 * 30, at // 100 * 30, at * 0 + 20, at * 0 + 20))
        found = detection._apart(boxes, 0.1 + at / 10_000, at * 0)
        self.assertEqual(len(found), 1000)
        self.assertAlmostEqual(min(one.score for one in found), 0.5)

    def test_any_shape_of_picture_fills_as_much_of_the_look_as_it_can(self) -> None:
        # A whole rink is 1.75 to 3.25 times as wide as high. Uploads are 2:1 or one of
        # two panoramas; a smaller or a 16:9 picture is fitted the same way.
        for size, look in (
            ((3840, 1920), (0, 0, 1472, 736)),
            ((1280, 720), (82, 0, 1308, 736)),
            ((3360, 1920), (92, 0, 1288, 736)),
            ((2256, 864), (0, 86, 1472, 564)),
            ((4080, 1360), (0, 122, 1472, 491)),
            ((3900, 1200), (0, 141, 1472, 453)),
        ):
            with self.subTest(size=size):
                w, h = size
                left, top, dw, dh = look
                self.session.run.return_value = [
                    _output((left + dw / 4, top + dh / 4, left + dw / 2, top + dh / 2, 0.9, 0))
                ]
                (one,) = self.look(np.full((h, w, 3), 255, np.uint8))
                self.assertEqual(one.box, (w // 4, h // 4, w // 4, h // 4))
                lit = self.session.run.call_args.args[1]["input"][0, 0] > 0
                self.assertEqual(cv.boundingRect(lit.astype(np.uint8)), look)

    def test_one_look_that_drops_a_second_body_gives_no_number(self) -> None:
        native: Image = np.full((1920, 3840, 3), 225, np.uint8)
        native[:720] = 36
        view = np.asarray(cv.resize(native, (1280, 640), interpolation=cv.INTER_AREA), np.uint8)
        front, beside, behind = (1267, 815, 96, 170), (1330, 815, 96, 170), (1296, 800, 96, 170)
        again, around = (1269, 818, 95, 168), (1267, 815, 159, 170)

        def read(_image: Image, box: Box, _colors: object) -> Player:
            return Player(box, (50, 60, 70), "home", "37", 100)

        for name, rows, shared in (
            ("around both", ((around, 0.9), (front, 0.8), (beside, 0.7)), True),
            ("rear one surer", ((behind, 0.9), (front, 0.8)), True),
            ("the second is weak", ((behind, 0.9), (front, 0.2)), True),
            ("the second is next to nobody", ((behind, 0.9), (front, 0.1)), False),
            ("one body twice", ((front, 0.9), (again, 0.8)), False),
            ("one alone", ((front, 0.9),), False),
        ):
            with self.subTest(name):
                self.session.run.return_value = [_output(*(_seen(*box, s) for box, s in rows))]
                with patch.object(panorama, "describe", side_effect=read):
                    _, (player,), (mark,) = collect(self.detector, native, view, None, None, 0)
                self.assertEqual(player.native_box, rows[0][0])
                self.assertEqual(player.number, None if shared else "37")
                self.assertEqual((player.shared, mark.shared), (shared, shared))

    def test_a_rink_is_one_look_for_the_review_and_the_replay(self) -> None:
        native: Image = np.full((1920, 3840, 3), 225, np.uint8)
        native[:720] = 36
        view = np.asarray(cv.resize(native, (1280, 640), interpolation=cv.INTER_AREA), np.uint8)
        self.session.run.return_value = [
            _output(
                # Across what were two views, and at a row the closer views may leave out.
                _seen(1180, 815, 96, 170, 0.9),
                _seen(2400, 815, 60, 130, 0.10),
                # Behind the glass, and cut by the edge of the picture.
                _seen(500, 300, 60, 130, 0.9),
                _seen(-30, 900, 60, 130, 0.9),
                _seen(3790, 900, 90, 130, 0.9),
                _seen(2000, 1800, 60, 160, 0.9),
            )
        ]
        (player,) = panorama.players(self.detector, native, view, None)
        self.assertEqual(player.native_box, (1180, 815, 96, 170))
        self.assertEqual(self.session.run.call_count, 1)
        shown, _, marks = collect(self.detector, native, view, None, None, 0)
        self.assertEqual(self.session.run.call_count, 2)
        self.assertEqual([p.native_box for p in shown], [player.native_box])
        self.assertEqual(
            [(m.box, m.primary) for m in marks],
            [((1180, 815, 96, 170), True), ((2400, 815, 60, 130), False)],
        )

    def test_nobody_of_28_people_is_lost_on_the_way_to_the_map(self) -> None:
        native: Image = np.full((1920, 3840, 3), 225, np.uint8)
        native[:720] = 36
        people = [(200 + 250 * (i % 14), 800 + 500 * (i // 14), 80, 170) for i in range(28)]
        for x, y, w, h in people:
            native[y : y + h, x : x + w] = (40, 40, 160)
        view = np.asarray(cv.resize(native, (1280, 640), interpolation=cv.INTER_AREA), np.uint8)
        gray = np.asarray(cv.cvtColor(view, cv.COLOR_BGR2GRAY), np.uint8)
        self.session.run.return_value = [_output(*(_seen(*box, 0.9) for box in people))]
        source = Source(
            0,
            Path("synthetic.mp4"),
            "rink",
            0,
            60_000,
            3840,
            1920,
            Fraction(1, 30),
            30,
            0,
            panorama=Shape((3840, 1920)),
        )
        observed: list[tuple[int, float, list[list[int]], bool]] = []
        with patch.object(Path, "read_bytes", side_effect=FileNotFoundError):
            tracker = ReplayTracker(source, lambda *row: observed.append(row))
        shown, _, marks = collect(self.detector, native, view, None, None, 0)
        self.assertEqual(len(shown), 28)
        for i in range(5):
            tracker.add(native, gray, marks, shown, i / 5, False)
        tracker.finish()
        self.assertEqual([len(row[2]) for row in observed], [28] * 5)
        with TemporaryDirectory() as folder:
            index = {"version": 1, "seconds": 1, "parts": [{"start": 0, "seconds": 1}]}
            direct_replay(index, observed, Path(folder), pano=True)
            ticks = json.loads((Path(folder) / "0.json").read_bytes())
        self.assertEqual([len(tick[4]) for tick in ticks], [28] * 5)


class WholeFinderFileTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(
            patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS="/nowhere/weights")
        )
        self.ready = self.enterContext(
            patch.object(weights, "ready", return_value=Model(b"checked", "ab" * 32))
        )
        self.opened = self.enterContext(patch.object(weights, "opened", create=True))
        self.enterContext(patch.object(detection.chip, "HERE", False))
        self.load = self.enterContext(patch.object(detection, "_open"))
        self.whole = self.load.return_value = _session()
        self.whole.run.return_value = [_output(_seen(1180, 815, 96, 170, 0.9))]
        self.detector = Detector()
        self.today = Mock()
        self.today.run.return_value = [np.zeros((1, 8400, 85), np.float32)]
        self.detector.net = self.today
        self.rink: Image = np.full((1920, 3840, 3), 225, np.uint8)
        self.flat: Image = np.full((720, 1280, 3), 225, np.uint8)

    def look_flat(self) -> None:
        self.detector.players(self.flat, self.flat[:, :, 0], None)

    def look_rink(self) -> list[Player]:
        return panorama.players(self.detector, self.rink, self.rink[::3, ::3], None)

    def test_the_checked_bytes_are_opened_once_and_named_after_a_blank_look(self) -> None:
        def named(*_: object) -> None:
            self.assertEqual(self.whole.run.call_count, 1)
            self.assertFalse(self.whole.run.call_args.args[1]["input"].any())

        self.opened.side_effect = named
        self.assertEqual(len(self.look_rink()), 1)
        self.assertEqual(len(self.look_rink()), 1)
        self.ready.assert_called_once_with(Path("/nowhere"), "finder")
        self.load.assert_called_once_with(b"checked", chips=True)
        self.opened.assert_called_once_with("finder", "ab" * 32)
        self.today.run.assert_not_called()

    def test_only_a_whole_rink_gets_it_and_a_job_with_both_names_both(self) -> None:
        self.look_flat()
        self.look_flat()
        self.ready.assert_not_called()
        self.assertEqual(self.opened.call_args_list, [call("finder", None)])
        self.look_rink()
        self.look_flat()
        self.assertEqual(self.today.run.call_count, 3)
        self.assertEqual(self.whole.run.call_count, 2)
        self.assertEqual(
            self.opened.call_args_list, [call("finder", None), call("finder", "ab" * 32)]
        )

    def test_a_later_look_that_fails_goes_to_the_other_finder_on_that_picture(self) -> None:
        good = self.whole.run.return_value
        endless = good[0].copy()
        endless[0, 7, 2] = np.inf
        # The runtime's own errors have no class but `Exception` in common.
        for bad in (Exception("the runtime"), [endless]):
            with self.subTest(type(bad).__name__):
                self.setUp()
                self.whole.run.side_effect = [good, good, bad]
                self.assertEqual(len(self.look_rink()), 1)
                self.today.run.assert_not_called()
                self.look_rink()
                self.look_rink()
                self.assertEqual(self.today.run.call_count, 6)
                self.assertEqual(self.whole.run.call_count, 3)

    def test_one_that_fails_on_the_chip_goes_on_on_the_processors_and_is_still_named(self) -> None:
        weights.forget()
        self.addCleanup(weights.forget)
        self.addCleanup(detection.chip.forget)
        self.opened.side_effect = lambda name, sha: sha and weights._ran.update({name: sha})
        good = self.whole.run.return_value
        slow = _session()
        refused = Exception("the runtime")
        on_chip, slower = "finder_on_chip finder", "finder_on_processors finder"
        # It goes on in this process, and so behind the same walls.
        for start in ("subprocess.Popen", "os.posix_spawn", "os.fork"):
            self.enterContext(patch(start, side_effect=AssertionError("started another")))
        for name, slowly, looks, named, words in (
            ("goes on", [good] * 3, 0, {"finder": "ab" * 32}, [on_chip, slower]),
            (
                "fails there too",
                [good, good, refused],
                3,
                {},
                [on_chip, slower, "finder_failed finder"],
            ),
            ("does not open there", [refused], 6, {}, [on_chip, "finder_not_opened finder"]),
        ):
            with (
                self.subTest(name),
                patch.object(detection.chip, "HERE", True),
                patch.object(detection.chip, "left"),
                redirect_stderr(io.StringIO()) as said,
            ):
                weights.forget()
                self.load.reset_mock()
                self.load.side_effect = [self.whole, slow]
                self.today.run.reset_mock()
                self.whole.run.side_effect = [good, good, refused]
                slow.run.side_effect = slowly
                self.detector = Detector()
                self.detector.net = self.today
                self.assertEqual(len(self.look_rink()), 1)
                self.assertEqual(weights.ran(), {"finder": "ab" * 32})
                self.look_rink()
                self.look_rink()
                self.assertEqual([one.kwargs["chips"] for one in self.load.call_args_list], [1, 0])
                self.assertEqual(self.today.run.call_count, looks)
                self.assertEqual(weights.ran(), named)
                self.assertEqual(said.getvalue().splitlines(), words)

    def test_a_missing_file_is_said_once(self) -> None:
        self.ready.return_value = None
        with redirect_stderr(io.StringIO()) as said:
            self.look_rink()
            self.look_rink()
        self.assertEqual(said.getvalue(), "finder_not_opened finder\n")

    def test_a_job_that_asked_for_no_finder_says_so_and_no_other_does(self) -> None:
        for here, looks, words in (
            (True, False, ["finder_not_needed"]),
            (True, True, ["finder_not_opened finder"]),
            (False, False, []),
        ):
            with (
                self.subTest(here=here, looks=looks),
                patch.object(detection, "_asked", set()),
                patch.object(detection.chip, "HERE", here),
                redirect_stderr(io.StringIO()) as said,
            ):
                self.ready.return_value = None
                self.detector = Detector()
                self.detector.net = self.today
                if looks:
                    self.look_rink()
                detection.ended()
                self.assertEqual(said.getvalue().splitlines(), words)
        # The image's own finder is broken: one was wanted, and nobody can say that it ran.
        with (
            patch.object(detection, "_asked", set()),
            patch.object(detection.chip, "HERE", True),
            patch.dict(os.environ, HONE_YOLOX_PATH="/nowhere/finder"),
            redirect_stderr(io.StringIO()) as said,
        ):
            self.assertRaises(detection.VisionError, Detector)
            detection.ended()
        self.assertEqual(said.getvalue(), "")


class WidePictureTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(
            patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS="/nowhere/weights")
        )
        self.stored = {
            "finder": Model(b"usual", "ab" * 32),
            "finder-wide": Model(b"wide", "cd" * 32),
        }
        self.ready = self.enterContext(
            patch.object(weights, "ready", side_effect=lambda _, part: self.stored.get(part))
        )
        weights.forget()
        self.addCleanup(weights.forget)
        self.opened = self.enterContext(patch.object(weights, "opened", wraps=weights.opened))
        self.enterContext(patch.object(detection.chip, "HERE", False))
        self.usual, self.wide = _session(), _session(1984)
        files = {b"usual": self.usual, b"wide": self.wide}
        self.load = self.enterContext(
            patch.object(detection, "_open", side_effect=lambda data, chips: files[data])
        )
        self.detector = Detector()
        self.detector.net = Mock()

    def look(self, w: int = 3840, h: int = 1280) -> list[detection.Found] | None:
        return self.detector.rink(np.zeros((h, w, 3), np.uint8))

    def asked(self) -> list[str]:
        return [one.args[1] for one in self.ready.call_args_list]

    def test_the_shape_of_the_picture_chooses_the_finder(self) -> None:
        for w, h, part in (
            (1280, 720, "finder"),
            (3840, 1920, "finder"),
            (4080, 2040, "finder"),
            (3840, 1901, "finder"),
            (3840, 1900, "finder-wide"),
            (2256, 864, "finder-wide"),
            (3840, 1280, "finder-wide"),
            (4080, 1360, "finder-wide"),
        ):
            with self.subTest(f"{w}x{h}"):
                self.setUp()
                self.assertEqual(self.look(w, h), [])
                self.assertEqual(self.asked(), [part])
                self.assertEqual(self.load.call_count, 1)

    def test_the_wide_file_is_opened_at_the_first_wide_picture_and_named(self) -> None:
        self.load.assert_not_called()
        self.look()
        self.look()
        self.load.assert_called_once_with(b"wide", chips=True)
        self.assertEqual(self.wide.run.call_count, 3)
        self.assertFalse(self.wide.run.call_args_list[0].args[1]["input"].any())
        self.assertEqual(
            self.opened.call_args_list,
            [call("finder-wide", "cd" * 32), call("finder", "cd" * 32)],
        )

    def test_a_review_of_both_shapes_names_both_files(self) -> None:
        for heights in ((1920, 1280), (1280, 1920)):
            with self.subTest(heights):
                self.setUp()
                for h in heights:
                    self.assertEqual(self.look(h=h), [])
                self.assertEqual(weights.ran(), {"finder": "ab" * 32, "finder-wide": "cd" * 32})

    def test_a_wide_file_that_is_missing_or_does_not_open_leaves_the_usual_one(self) -> None:
        for name in ("missing", "does not open", "fails its blank look"):
            with self.subTest(name):
                self.setUp()
                if name == "missing":
                    del self.stored["finder-wide"]
                elif name == "does not open":
                    self.load.side_effect = [Exception("the runtime"), self.usual]
                else:
                    self.wide.run.side_effect = Exception("the runtime")
                self.assertEqual(self.look(), [])
                self.assertEqual(self.look(), [])
                self.assertEqual(self.asked(), ["finder-wide", "finder"])
                self.assertEqual(self.usual.run.call_count, 3)
                self.assertEqual(self.opened.call_args_list, [call("finder", "ab" * 32)])

    def test_a_wide_look_that_fails_goes_to_the_usual_finder_on_that_picture(self) -> None:
        good = self.wide.run.return_value
        self.wide.run.side_effect = [good, good, Exception("the runtime")]
        for _ in range(3):
            self.assertEqual(self.look(), [])
        self.assertEqual(self.asked(), ["finder-wide", "finder"])
        self.assertEqual((self.wide.run.call_count, self.usual.run.call_count), (3, 3))
        # Both looked, and the run says both.
        self.assertEqual(self.opened.call_args, call("finder", "ab" * 32))
        self.assertIn(call("finder-wide", "cd" * 32), self.opened.call_args_list)

    def test_with_neither_file_the_older_finder_is_left_to_look(self) -> None:
        self.stored.clear()
        self.assertIsNone(self.look())
        self.assertIsNone(self.look())
        self.assertEqual(self.asked(), ["finder-wide", "finder"])
        self.opened.assert_not_called()


class WholeFinderRuntimeTests(unittest.TestCase):
    """Real files, the real check of them and the real ONNX Runtime."""

    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.store = Path(self.enterContext(TemporaryDirectory())) / "weights"
        self.store.mkdir()
        self.enterContext(
            patch.dict(
                os.environ,
                HONE_YOLOX_PATH="",
                HONE_MODELS=str(self.store),
                ORT_DISABLE_TELEMETRY="1",
            )
        )
        self.enterContext(patch.object(detection, "_CHIPS", []))
        self.enterContext(patch.object(detection.chip, "HERE", False))
        import onnxruntime

        self.sessions = self.enterContext(
            patch.object(onnxruntime, "InferenceSession", wraps=onnxruntime.InferenceSession)
        )
        self.opened = self.enterContext(patch.object(weights, "opened"))
        self.rink: Image = np.full((1920, 3840, 3), 225, np.uint8)
        self.good = _model(_output(_seen(1180, 815, 96, 170, 0.9)))

    def keep(self, data: bytes | None) -> None:
        for file in self.store.iterdir():
            file.unlink()
        if data is not None:
            self.add("finder", data)

    def add(self, part: str, data: bytes) -> None:
        (self.store / f"{part}.onnx").write_bytes(data)
        note = {"file": f"{part}.onnx", "bytes": len(data), "sha256": sha256(data).hexdigest()}
        (self.store / f"{part}.json").write_text(json.dumps(note))

    def look(self) -> tuple[list[Player], Mock]:
        detector = Detector()
        detector.net = Mock()
        detector.net.run.return_value = [np.zeros((1, 8400, 85), np.float32)]
        players = panorama.players(detector, self.rink, self.rink[::3, ::3], None)
        return players, detector.net

    def test_the_runtime_gets_checked_bytes_on_the_processor_alone(self) -> None:
        self.keep(self.good)
        telemetry: list[str | None] = []
        load = builtins.__import__

        def seen(name: str, *args: object, **named: object) -> object:
            if name == "onnxruntime":
                telemetry.append(os.environ.get("ORT_DISABLE_TELEMETRY"))
            return load(name, *args, **named)  # type: ignore[arg-type]

        del os.environ["ORT_DISABLE_TELEMETRY"]
        with patch.object(builtins, "__import__", seen):
            (player,), older = self.look()
        self.assertEqual(telemetry, ["1"])
        self.assertEqual(player.native_box, (1180, 815, 96, 170))
        older.run.assert_not_called()
        self.opened.assert_called_once_with("finder", sha256(self.good).hexdigest())
        (((data, options), named),) = self.sessions.call_args_list
        self.assertEqual((type(data), data), (bytes, self.good))
        self.assertEqual(named, {"providers": ["CPUExecutionProvider"]})
        self.assertEqual((options.intra_op_num_threads, options.inter_op_num_threads), (1, 1))
        self.assertEqual((options.enable_profiling, options.optimized_model_filepath), (False, ""))
        self.assertEqual(
            [file.name for file in sorted(self.store.iterdir())],
            [
                "finder.json",
                "finder.onnx",
            ],
        )

    def test_without_a_good_file_the_older_finder_looks_and_is_the_one_named(self) -> None:
        rows = _output()
        # The version, then a number of eight bytes holding the mark of the runtime's
        # own form: a plain model by every other sign.
        marked = b"\x08\x01\x19\x00ORTM\x00\x00\x00" + self.good
        weights.check_onnx(marked.replace(b"ORTM", b"ORTN"))
        for name, data, asked in (
            ("missing", None, 0),
            ("cut short", self.good[:-1], 0),
            ("the runtime's own form", marked, 0),
            ("an operator nobody has", _model(rows, op="NoSuchOperator"), 1),
            ("a third size", _model(rows, (1728, 736)), 1),
            ("the rows of the other size", _model(np.zeros((1, 29_946, 6), np.float32)), 1),
            ("the wide size with too few rows", _model(rows, (1984, 736)), 1),
        ):
            with self.subTest(name):
                self.keep(data)
                self.sessions.reset_mock()
                self.opened.reset_mock()
                _, older = self.look()
                self.assertEqual(older.run.call_count, 3)
                self.assertEqual(self.sessions.call_count, asked)
                self.assertEqual(self.opened.call_args_list, [call("finder", None)])

    def test_the_wide_size_is_taken_from_the_file_in_either_part(self) -> None:
        def wide(box: tuple[int, int, int, int], k: float, left: int, top: int) -> bytes:
            x, y, w, h = box
            raw = np.zeros((1, 29_946, 6), np.float32)
            raw[0, 0] = (
                x * k + left,
                y * k + top,
                (x + w) * k + left,
                (y + h) * k + top,
                0.9,
                0,
            )
            return _model(raw, (1984, 736), batch="batch")

        # A 3:1 picture in the wide part, beside the usual one.
        box = 1180, 500, 96, 170
        data = wide(box, 1984 / 3840, 0, 37)
        self.keep(self.good)
        self.add("finder-wide", data)
        detector = Detector()
        detector.net = Mock()
        found = detector.rink(np.zeros((1280, 3840, 3), np.uint8))
        assert found is not None
        self.assertEqual([one.box for one in found], [box])
        self.assertEqual([one.args[0] for one in self.sessions.call_args_list], [data])
        # Gone back: the wide file is the usual one, and a 2:1 rink has sides again.
        box = 1180, 815, 96, 170
        data = wide(box, 736 / 1920, 256, 0)
        self.keep(data)
        self.opened.reset_mock()
        (player,), older = self.look()
        self.assertEqual(player.native_box, box)
        older.run.assert_not_called()
        self.opened.assert_called_once_with("finder", sha256(data).hexdigest())


if __name__ == "__main__":
    unittest.main()
