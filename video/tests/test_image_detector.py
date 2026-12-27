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


class ImageDetectorTests(unittest.TestCase):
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
