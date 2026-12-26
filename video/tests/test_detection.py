"""The finder that takes the whole rink in one look, from made-up outputs and files."""

from __future__ import annotations

import os
import unittest
from pathlib import Path
from typing import NamedTuple
from unittest.mock import Mock, call, patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from processor import weights

from vision import detection, panorama
from vision.contacts import collect
from vision.detection import Box, Detector, Player
from vision.media import Image

Row = tuple[float, float, float, float, float, float]


class Model(NamedTuple):
    data: bytes
    sha: str


def _output(*rows: Row) -> NDArray[np.float32]:
    raw = np.zeros((1, 29_946, 6), np.float32)
    for i, row in enumerate(rows):
        raw[0, i] = row
    return raw


def _seen(x: int, y: int, w: int, h: int, sure: float, kind: int = 0) -> Row:
    """Somebody in a 3840 x 1920 picture, as the finder tells it."""
    k = 1472 / 3840
    return 256 + x * k, y * k, 256 + (x + w) * k, (y + h) * k, sure, kind


class WholeFinderTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS=""))
        self.net = Mock()
        self.enterContext(patch.object(detection, "_whole_rink", return_value=[self.net]))
        self.detector = Detector()
        # The other finder is there and is never asked.
        self.detector.net = Mock()
        self.detector.net.forward.side_effect = AssertionError("the other finder")

    def look(self, image: Image) -> list[detection.Found]:
        found = self.detector.rink(image)
        assert found is not None
        return found

    def test_boxes_and_sureties_come_back_on_the_scale_of_the_picture(self) -> None:
        image: Image = np.full((1920, 3840, 3), (10, 20, 250), np.uint8)
        self.net.forward.return_value = _output(
            _seen(700, 330, 60, 120, 0.0459),
            _seen(100, 900, 80, 160, 0.95, 2),
            _seen(2000, 900, 80, 160, 0.70),
            # The same body as an official: one of the two stays.
            _seen(2008, 904, 80, 160, 0.60, 2),
            _seen(3000, 700, 60, 130, 0.581, 1),
            _seen(3100, 700, 60, 130, 0.579, 1),
            # Half outside the picture, and all of it in the black beside it. Both say so.
            _seen(-40, 1000, 90, 160, 0.90),
            _seen(-200, 1000, 90, 160, 0.90),
        )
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

        blob = self.net.setInput.call_args.args[0]
        self.assertEqual((blob.shape, blob.dtype), ((1, 3, 736, 1984), np.float32))
        np.testing.assert_allclose(blob[0, :, 300, 256], (250 / 255, 20 / 255, 10 / 255), 1e-5)
        self.assertEqual(np.flatnonzero(blob[0, 0].any(axis=0)).tolist(), [*range(256, 1728)])

    def test_a_picture_that_fills_every_place_keeps_the_surest_thousand(self) -> None:
        at = np.arange(5000)
        boxes = np.column_stack((at % 100 * 30, at // 100 * 30, at * 0 + 20, at * 0 + 20))
        found = detection._apart(boxes, 0.1 + at / 10_000, at * 0)
        self.assertEqual(len(found), 1000)
        self.assertAlmostEqual(min(one.score for one in found), 0.5)

    def test_any_shape_of_picture_fills_as_much_of_the_look_as_it_can(self) -> None:
        for size, look in (
            ((1280, 720), (338, 0, 1308, 736)),
            ((4080, 1360), (0, 37, 1984, 661)),
        ):
            with self.subTest(size=size):
                w, h = size
                left, top, dw, dh = look
                self.net.forward.return_value = _output(
                    (left + dw / 4, top + dh / 4, left + dw / 2, top + dh / 2, 0.9, 0)
                )
                (one,) = self.look(np.full((h, w, 3), 255, np.uint8))
                self.assertEqual(one.box, (w // 4, h // 4, w // 4, h // 4))
                lit = self.net.setInput.call_args.args[0][0, 0] > 0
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
                self.net.forward.return_value = _output(*(_seen(*box, s) for box, s in rows))
                with patch.object(panorama, "describe", side_effect=read):
                    _, (player,), (mark,) = collect(self.detector, native, view, None, None, 0)
                self.assertEqual(player.native_box, rows[0][0])
                self.assertEqual(player.number, None if shared else "37")
                self.assertEqual((player.shared, mark.shared), (shared, shared))

    def test_a_rink_is_one_look_for_the_review_and_the_replay(self) -> None:
        native: Image = np.full((1920, 3840, 3), 225, np.uint8)
        native[:720] = 36
        view = np.asarray(cv.resize(native, (1280, 640), interpolation=cv.INTER_AREA), np.uint8)
        self.net.forward.return_value = _output(
            # Across what were two views, and at a row the closer views may leave out.
            _seen(1180, 815, 96, 170, 0.9),
            _seen(2400, 815, 60, 130, 0.10),
            # Behind the glass, and cut by the edge of the picture.
            _seen(500, 300, 60, 130, 0.9),
            _seen(-30, 900, 60, 130, 0.9),
            _seen(3790, 900, 90, 130, 0.9),
            _seen(2000, 1800, 60, 160, 0.9),
        )
        (player,) = panorama.players(self.detector, native, view, None)
        self.assertEqual(player.native_box, (1180, 815, 96, 170))
        self.assertEqual(self.net.forward.call_count, 1)
        shown, _, marks = collect(self.detector, native, view, None, None, 0)
        self.assertEqual(self.net.forward.call_count, 2)
        self.assertEqual([p.native_box for p in shown], [player.native_box])
        self.assertEqual(
            [(m.box, m.primary) for m in marks],
            [((1180, 815, 96, 170), True), ((2400, 815, 60, 130), False)],
        )


class WholeFinderFileTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(
            patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS="/nowhere/weights")
        )
        self.ready = self.enterContext(
            patch.object(weights, "ready", return_value=Model(b"checked", "ab" * 32))
        )
        self.opened = self.enterContext(patch.object(weights, "opened", create=True))
        self.load = self.enterContext(patch.object(cv.dnn, "readNetFromONNX"))
        self.whole = self.load.return_value
        self.whole.forward.return_value = _output(_seen(1180, 815, 96, 170, 0.9))
        self.detector = Detector()
        self.today = Mock()
        self.today.forward.return_value = np.zeros((1, 8400, 85), np.float32)
        self.detector.net = self.today
        self.rink: Image = np.full((1920, 3840, 3), 225, np.uint8)
        self.flat: Image = np.full((720, 1280, 3), 225, np.uint8)

    def look_flat(self) -> None:
        self.detector.players(self.flat, self.flat[:, :, 0], None)

    def look_rink(self) -> list[Player]:
        return panorama.players(self.detector, self.rink, self.rink[::3, ::3], None)

    def test_the_checked_bytes_are_opened_once_and_named_after_a_blank_look(self) -> None:
        def named(*_: object) -> None:
            self.assertEqual(self.whole.forward.call_count, 1)
            self.assertFalse(self.whole.setInput.call_args.args[0].any())

        self.opened.side_effect = named
        self.assertEqual(len(self.look_rink()), 1)
        self.assertEqual(len(self.look_rink()), 1)
        self.ready.assert_called_once_with(Path("/nowhere"), "finder")
        data, engine = self.load.call_args.args
        self.assertEqual((data.tobytes(), engine), (b"checked", cv.dnn.ENGINE_CLASSIC))
        self.assertEqual(self.load.call_count, 1)
        self.opened.assert_called_once_with("finder", "ab" * 32)
        self.today.forward.assert_not_called()

    def test_only_a_whole_rink_gets_it_and_a_job_with_both_names_both(self) -> None:
        self.look_flat()
        self.look_flat()
        self.ready.assert_not_called()
        self.assertEqual(self.opened.call_args_list, [call("finder", None)])
        self.look_rink()
        self.look_flat()
        self.assertEqual(self.today.forward.call_count, 3)
        self.assertEqual(self.whole.forward.call_count, 2)
        self.assertEqual(
            self.opened.call_args_list, [call("finder", None), call("finder", "ab" * 32)]
        )

    def test_without_a_good_file_the_other_finder_looks_and_is_the_one_named(self) -> None:
        other = np.zeros((1, 8400, 85), np.float32)
        for name, model, load, answer in (
            ("none", None, None, None),
            ("does not open", Model(b"checked", "ab" * 32), cv.error("no"), None),
            ("fails its first look", Model(b"checked", "ab" * 32), None, cv.error("no")),
            ("another form", Model(b"checked", "ab" * 32), None, [other]),
        ):
            with self.subTest(name):
                self.setUp()
                self.ready.return_value = model
                self.load.side_effect = load
                self.whole.forward.side_effect = answer
                self.look_rink()
                self.look_rink()
                self.assertEqual(self.today.forward.call_count, 6)
                self.assertEqual(self.ready.call_count, 1)
                self.assertEqual(self.opened.call_args_list, [call("finder", None)])

    def test_a_later_look_that_fails_goes_to_the_other_finder_on_that_picture(self) -> None:
        good = self.whole.forward.return_value
        endless = good.copy()
        endless[0, 7, 2] = np.inf
        for bad in (cv.error("no"), endless):
            with self.subTest(type(bad).__name__):
                self.setUp()
                self.whole.forward.side_effect = [good, good, bad]
                self.assertEqual(len(self.look_rink()), 1)
                self.today.forward.assert_not_called()
                self.look_rink()
                self.look_rink()
                self.assertEqual(self.today.forward.call_count, 6)
                self.assertEqual(self.whole.forward.call_count, 3)


if __name__ == "__main__":
    unittest.main()
