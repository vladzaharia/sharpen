"""Offline checks for the bundled jersey reader using only synthetic pixels."""

from __future__ import annotations

import unittest
import weakref
from dataclasses import FrozenInstanceError, fields
from hashlib import sha256
from pathlib import Path
from typing import cast
from unittest.mock import patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from vision import digits
from vision.detection import Box
from vision.digits import Guess, Reader
from vision.media import Image

_MODEL = Path(digits.__file__).with_name("digits.onnx")


def _reference(model: bytes, patches: Image) -> list[Guess]:
    # Independent batch inference and vector scoring with the training layout.
    net = cv.dnn.readNetFromONNX(np.frombuffer(model, np.uint8), cv.dnn.ENGINE_CLASSIC)
    net.enableWinograd(True)
    net.setInput((patches[:, None].astype(np.float32) - 110) / 56.0)
    raw = np.asarray(net.forward(), dtype=np.float32)
    last = raw[:, 50:75].copy()
    for i, row in enumerate(raw):
        penalty = (row[75] - max(row[50:60])) * np.float32(0.72)
        last[i, 20] = max(row[70], max(row[71:73]) + penalty)
    logits = raw[:, :25] * 0.35 + raw[:, 25:50] * 0.25 + last * 0.4

    def probabilities(x: NDArray[np.float32]) -> NDArray[np.float32]:
        e = np.exp(x - x.max(axis=1, keepdims=True))
        return np.asarray(e / e.sum(axis=1, keepdims=True), dtype=np.float32)

    a = probabilities(logits[:, :10])
    b = probabilities(logits[:, 10:20])
    c = probabilities(logits[:, 20:23])
    rows = np.zeros((len(patches), 7), np.float32)
    rows[:, 0] = 10 * a.argmax(1) + b.argmax(1)
    rows[:, 1:4] = np.stack([a.max(1), b.max(1), c[:, 1:].max(1)], 1)
    rows[:, 4] = c[:, 2] > c[:, 1]
    rows[:, 5:7] = logits[:, 23:25] * 7 + 26
    return [
        Guess(int(n), left, right, ink, bool(dark), x, y)
        for n, left, right, ink, dark, x, y in rows.tolist()
    ]


class DigitsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_only_complete_prints_get_ink_support(self) -> None:
        logits = np.zeros((2, 76), np.float32)
        for start in (0, 25, 50):
            logits[:, [start, start + 18, start + 22]] = 8
        logits[1, -1] = 64
        complete, folded = digits._score(digits._combine(logits))
        self.assertEqual(complete.number, 8)
        self.assertGreater(complete.ink, 0.99)
        self.assertLess(folded.ink, 0.01)

    def test_bundled_network_matches_reference_at_edges_and_interpolation_switch(
        self,
    ) -> None:
        from vision.replay_tracker import MODEL_SHA256

        model = _MODEL.read_bytes()
        self.assertEqual(sha256(model).hexdigest(), MODEL_SHA256)
        rng = np.random.default_rng(37)
        frame: Image = rng.integers(256, size=(271, 199, 3), dtype=np.uint8)
        # Expected (left, width, top, bottom) fixed independently of the crop helper.
        boxes: list[Box] = [
            (0, 0, 1, 1),
            (198, 270, 1, 1),
            (0, 3, 9, 114),
            (182, 22, 17, 115),
            (70, 21, 55, 250),
        ]
        windows = [
            (-12, 24, 0, 1),
            (186, 24, 270, 271),
            (-27, 63, 11, 65),
            (158, 64, 30, 85),
            (27, 140, 37, 157),
        ]
        patches: Image = np.empty((len(windows), 56, 64), np.uint8)
        for i, (left, width, top, bottom) in enumerate(windows):
            cols = np.clip(np.arange(left, left + width), 0, 198)
            gray = cv.cvtColor(frame[top:bottom, cols], cv.COLOR_BGR2GRAY)
            mode = cv.INTER_AREA if width >= 64 else cv.INTER_LINEAR
            patches[i] = cv.resize(gray, (64, 56), interpolation=mode)
        expected = _reference(model, patches)
        importer = cv.dnn.readNetFromONNX
        with patch.object(cv.dnn, "readNetFromONNX", wraps=importer) as load:
            reader = Reader(sha256(model).hexdigest())
            load.assert_called_once()
            buffer, engine = load.call_args.args
            self.assertEqual(engine, cv.dnn.ENGINE_CLASSIC)
            self.assertEqual(buffer.tobytes(), model)
        frame.flags.writeable = False
        with patch.object(Path, "read_bytes", side_effect=AssertionError("reloaded")):
            self.assertEqual(reader.predict(frame, boxes), expected)
            self.assertEqual(reader.predict(frame, []), [])
            self.assertEqual(len(reader.predict(frame, [boxes[1]] * 48)), 48)
            self.assertEqual(reader.predict(frame, boxes), expected)
        ref = weakref.ref(frame)
        del frame
        self.assertIsNone(ref())

    def test_minimum_frame_pads_both_edges(self) -> None:
        model = _MODEL.read_bytes()
        reader = Reader(sha256(model).hexdigest())
        actual = reader.predict(np.full((1, 1, 3), 73, np.uint8), [(0, 0, 1, 1)])
        self.assertEqual(actual, _reference(model, np.full((1, 56, 64), 73, np.uint8)))

    def test_zero_ties_background_polarity_and_unclipped_coordinates(self) -> None:
        logits = np.zeros((3, 25), np.float32)
        logits[1, [3, 17, 22]] = 1000
        logits[1, 23:] = (-4, 6)
        logits[2, [19, 20]] = 1000
        logits[2, 21] = 999
        values = digits._score(logits)
        tenth = float(np.float32(0.1))
        third = float(np.float32(1 / 3))
        self.assertEqual(values[0], Guess(0, tenth, tenth, third, False, 26, 26))
        self.assertEqual(values[1], Guess(37, 1, 1, 1, True, -2, 68))
        self.assertEqual(values[2].number, 9)
        self.assertAlmostEqual(values[2].ink, 0.26894143)
        self.assertFalse(values[2].dark)
        for field in fields(Guess):
            with self.assertRaises(FrozenInstanceError):
                setattr(values[0], field.name, 23)

    def test_digest_must_match_before_import_and_missing_model_is_unavailable(
        self,
    ) -> None:
        with patch.object(cv.dnn, "readNetFromONNX") as load:
            for bad in (
                "",
                "0" * 64,
                "z" * 64,
                sha256(_MODEL.read_bytes()).hexdigest() + "\n",
            ):
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    Reader(bad)
            with (
                patch.object(Path, "read_bytes", side_effect=OSError),
                self.assertRaises(ValueError),
            ):
                Reader("0" * 64)
            load.assert_not_called()

    def test_matching_digest_cannot_make_a_malformed_model_usable(self) -> None:
        for model in (b"", b"invalid ONNX"):
            with (
                patch.object(Path, "read_bytes", return_value=model),
                self.assertRaises(ValueError),
            ):
                Reader(sha256(model).hexdigest())

    def test_rejects_wrong_or_nonfinite_output_at_load_and_runtime(self) -> None:
        digest = sha256(_MODEL.read_bytes()).hexdigest()
        with patch.object(cv.dnn, "readNetFromONNX") as load:
            net = load.return_value
            net.empty.return_value = False
            for bad in (
                np.zeros((1, 25), np.float32),
                np.full((1, 76), np.nan, np.float32),
                np.zeros((1, 76), np.float64),
                np.zeros((2, 76), np.float32),
            ):
                net.forward.return_value = bad
                with self.assertRaises(ValueError):
                    Reader(digest)
            net.forward.return_value = np.zeros((1, 76), np.float32)
            reader = Reader(digest)
            net.forward.side_effect = cv.error("failed")
            with self.assertRaises(ValueError):
                reader.predict(np.zeros((2, 2, 3), np.uint8), [(0, 0, 2, 2)])

    def test_invalid_frame_or_box_rejects_the_whole_batch_before_inference(
        self,
    ) -> None:
        reader = Reader(sha256(_MODEL.read_bytes()).hexdigest())
        frame: Image = np.zeros((50, 30, 3), np.uint8)
        good: Box = (0, 0, 30, 50)
        with patch.object(Reader, "_forward") as forward:
            for invalid in [
                (-1, 0, 2, 2),
                (0, -1, 1, 2),
                (0, 0, 0, 3),
                (0, 0, 2, 0),
                (1, 0, 30, 50),
                (0, 1, 30, 50),
            ]:
                with self.subTest(box=invalid), self.assertRaises(ValueError):
                    reader.predict(frame, [good, invalid])
            with self.assertRaises(ValueError):
                reader.predict(frame, [good] * 49)
            signed = cast(Image, frame.view(np.int8))
            for broken in (frame[:, :, 0], frame[:, :, :2], signed):
                with self.assertRaises(ValueError):
                    reader.predict(broken, [good])
            forward.assert_not_called()
