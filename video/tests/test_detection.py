"""The finder that takes the whole rink in one look, from made-up outputs and files."""

from __future__ import annotations

import hashlib
import os
import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from processor import weights

from vision import detection, panorama
from vision.contacts import collect
from vision.detection import Detector
from vision.media import Image, VisionError

Row = tuple[float, float, float, float, float, float]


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
        with patch.object(detection, "_whole_rink", return_value=self.net):
            self.detector = Detector()

    def test_boxes_and_sureties_come_back_on_the_scale_of_the_picture(self) -> None:
        image: Image = np.full((1920, 3840, 3), (10, 20, 250), np.uint8)
        self.net.forward.return_value = _output(
            _seen(700, 330, 60, 120, 0.0458),
            _seen(100, 900, 80, 160, 0.95, 2),
            _seen(2000, 900, 80, 160, 0.70),
            # The same body as an official: one of the two stays.
            _seen(2008, 904, 80, 160, 0.60, 2),
            _seen(3000, 700, 60, 130, 0.581, 1),
            _seen(3100, 700, 60, 130, 0.579, 1),
            # Half outside the picture, and all of it in the black beside it.
            _seen(-40, 1000, 90, 160, 0.90),
            _seen(-200, 1000, 90, 160, 0.90),
        )
        found = self.detector.find(image, 0.0319)
        self.assertEqual(
            [one.box for one in found],
            [
                (100, 900, 80, 160),
                (0, 1000, 50, 160),
                (2000, 900, 80, 160),
                (3000, 700, 60, 130),
                (3100, 700, 60, 130),
                (700, 330, 60, 120),
            ],
        )
        self.assertEqual({one.kind for one in found}, {"person"})
        self.assertAlmostEqual(found[-1].score, 0.032, 3)
        self.assertEqual(self.detector.boxes(image), [one.box for one in found[:4]])

        blob = self.net.setInput.call_args.args[0]
        self.assertEqual((blob.shape, blob.dtype), ((1, 3, 736, 1984), np.float32))
        np.testing.assert_allclose(blob[0, :, 300, 256], (250 / 255, 20 / 255, 10 / 255), 1e-5)
        self.assertEqual(np.flatnonzero(blob[0, 0].any(axis=0)).tolist(), [*range(256, 1728)])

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
                (one,) = self.detector.find(np.full((h, w, 3), 255, np.uint8), 0.3)
                self.assertEqual(one.box, (w // 4, h // 4, w // 4, h // 4))
                lit = self.net.setInput.call_args.args[0][0, 0] > 0
                self.assertEqual(cv.boundingRect(lit.astype(np.uint8)), look)

    def test_an_answer_of_another_form_is_refused(self) -> None:
        image: Image = np.zeros((1920, 3840, 3), np.uint8)
        endless = _output(_seen(1, 1, 50, 90, 0.9))
        endless[0, 7, 2] = np.inf
        for raw in (np.zeros((1, 8400, 85), np.float32), endless):
            self.net.forward.return_value = raw
            with self.assertRaises(VisionError) as raised:
                self.detector.find(image, 0.3)
            self.assertEqual(raised.exception.code, "invalid_model")
        self.net.forward.return_value = _output()
        self.assertEqual(self.detector.find(image, 0.3), [])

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
            _seen(0, 900, 60, 130, 0.9),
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
        self.root = Path(self.enterContext(TemporaryDirectory()))
        folder = self.root / "weights"
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH="", HONE_MODELS=str(folder)))
        self.load = self.enterContext(patch.object(cv.dnn, "readNetFromONNX"))
        self.addCleanup(weights.forget)
        weights.forget()

    def hand_over(self) -> tuple[Path, str]:
        # An empty graph and its set of operators: the least the store takes.
        data = b"\x3a\x00\x42\x00"
        digest = hashlib.sha256(data).hexdigest()
        file = "finder-of-today.onnx"
        taken = weights.take(self.root, BytesIO(data), len(data), digest, "finder", file)
        self.assertEqual(taken, 204)
        return self.root / "weights" / file, digest

    def test_the_file_the_store_names_is_opened_and_named_in_the_review(self) -> None:
        path, digest = self.hand_over()
        detector = Detector()
        self.assertIs(detector.net, self.load.return_value)
        self.assertTrue(detector.whole)
        self.load.assert_called_once_with(str(path), cv.dnn.ENGINE_CLASSIC)
        self.assertEqual(weights.ran(), {"finder": digest})

    def test_without_a_whole_file_the_other_finder_works_and_is_the_one_named(self) -> None:
        self.assertFalse(Detector().whole)
        path, _ = self.hand_over()
        path.write_bytes(b"\x3a\x00\x42\x01")
        self.assertFalse(Detector().whole)
        with patch.dict(os.environ):
            del os.environ["HONE_MODELS"]
            self.assertFalse(Detector().whole)
        self.load.assert_not_called()
        self.assertEqual(weights.ran(), {})

    def test_a_whole_file_that_does_not_open_stops_the_review(self) -> None:
        self.hand_over()
        self.load.side_effect = cv.error("no")
        with self.assertRaises(VisionError) as raised:
            Detector()
        self.assertEqual(raised.exception.code, "invalid_model")


if __name__ == "__main__":
    unittest.main()
