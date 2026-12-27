"""Exercise the image's pinned CPU detector on generated native panoramas."""

from __future__ import annotations

import os
import unittest
from time import perf_counter
from unittest.mock import patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from onnxruntime import InferenceSession
from vision.detection import Detector
from vision.media import Image
from vision.panorama import players


def drawn_people() -> Image:
    """Three drawn people on white ice, two skaters and a goalie, each 90 pixels tall."""
    f = np.full((640, 640, 3), 245, np.uint8)
    red, blue, black, white = (20, 20, 180), (180, 20, 20), (30, 30, 30), (225, 225, 225)
    for x, y, color, number, leg, width in (
        (140, 330, red, "34", black, 9),
        (330, 420, blue, "17", black, 9),
        (500, 520, red, "30", white, 19),
    ):

        def at(a: float, b: float, x: int = x, y: int = y) -> tuple[int, int]:
            return int(x + a * 9), int(y + b * 9)

        for q in (-1, 1):
            cv.line(f, at(0.7 * q, -4), at(1.6 * q, 0), leg, width)
            cv.line(f, at(1.4 * q, -7.2), at(2.6 * q, -4.8), color, 7)
        cv.rectangle(f, at(-1.6, -7.8), at(1.6, -3.8), color, -1)
        cv.circle(f, at(0, -8.8), 9, (150, 180, 220), -1)
        cv.ellipse(f, at(0, -9.2), (9, 7), 0, 180, 360, (20, 20, 20), -1)
        font, ink = cv.FONT_HERSHEY_SIMPLEX, (240, 240, 240)
        cv.putText(f, number, at(-1.2, -5.0), font, 90 / 130, ink, 1, cv.LINE_AA)
        cv.line(f, at(2.6, -4.8), at(4.6, -0.2), (40, 90, 140), 3)
    return f


class ImageDetectorTests(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("HONE_YOLOX_PATH"), "No local detector configured")
    def test_drawn_people_get_the_same_boxes(self) -> None:
        found = Detector().find(drawn_people(), 0.30)
        self.assertEqual(
            [one.box for one in found],
            [(302, 329, 58, 98), (112, 239, 69, 96), (472, 430, 73, 99)],
        )
        for one, score in zip(found, (0.8922, 0.8588, 0.5981), strict=True):
            self.assertAlmostEqual(one.score, score, delta=1e-3)

    @unittest.skipUnless(os.environ.get("HONE_YOLOX_PATH"), "No local detector configured")
    def test_native_panorama(self) -> None:
        # Observe the production settings and tensors without replacing inference.
        run = InferenceSession.run
        scores: list[float] = []

        def observe_run(
            session: InferenceSession, names: list[str], feed: dict[str, Image]
        ) -> list[NDArray[np.float32]]:
            self.assertIs(session, detector.net)
            (raw,) = run(session, names, feed)
            self.assertEqual(raw.shape, (1, 8400, 85))
            self.assertTrue(np.isfinite(raw).all())
            scores.append(float(np.max(raw[0, :, 4])))
            return [raw]

        with (
            patch("socket.socket", side_effect=AssertionError("network")),
            patch.object(InferenceSession, "run", observe_run),
        ):
            detector = Detector()
            assert detector.net is not None
            self.assertEqual(detector.net.get_providers(), ["CPUExecutionProvider"])
            self.assertEqual(detector.net.get_session_options().intra_op_num_threads, 1)
            elapsed = 0.0
            for i in range(4):
                image = np.full((1920, 3840, 3), 222, np.uint8)
                image[:720] = 45
                for left in (0, 1200, 2400):
                    x = left + 540 + i * 90
                    image[840:1190, x : x + 140] = (19, 43, 162)
                view = np.asarray(
                    cv.resize(image, (1280, 640), interpolation=cv.INTER_AREA), dtype=np.uint8
                )
                start = perf_counter()
                players(detector, image, view, None)
                if i:  # Exclude the first frame's network initialization.
                    elapsed += perf_counter() - start
                self.assertEqual(len(scores), 3 * (i + 1))

        # Moving shapes should change the response, even with no people detected.
        for tile in range(3):
            responses = scores[tile::3]
            self.assertGreater(max(responses), min(responses))
        print(f"YOLOX 3840x1920: 3 frames, 9 tile forwards in {elapsed:.3f}s after warmup")
