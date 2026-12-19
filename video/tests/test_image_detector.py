"""Exercise the image's pinned CPU detector on generated native panoramas."""

from __future__ import annotations

import os
import unittest
from pathlib import Path
from time import perf_counter
from unittest.mock import patch

import cv2 as cv
import numpy as np
from vision.detection import Detector
from vision.panorama import players


class ImageDetectorTests(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("HONE_YOLOX_PATH"), "No local detector configured")
    def test_native_panorama(self) -> None:
        # Observe the production settings and tensors without replacing inference.
        enable = cv.dnn.Net.enableWinograd
        forward = cv.dnn.Net.forward
        configured: cv.dnn.Net | None = None
        scores: list[float] = []

        def observe_winograd(net: cv.dnn.Net, enabled: bool) -> None:
            nonlocal configured
            enable(net, enabled)
            configured = net if enabled else None

        def observe_forward(net: cv.dnn.Net) -> cv.typing.MatLike:
            self.assertIs(net, configured)
            raw = forward(net)
            self.assertEqual(raw.shape, (1, 8400, 85))
            self.assertTrue(np.isfinite(raw).all())
            scores.append(float(np.max(raw[0, :, 4])))
            return raw

        with (
            patch("socket.socket", side_effect=AssertionError("network")),
            patch.object(cv.dnn, "readNetFromONNX", wraps=cv.dnn.readNetFromONNX) as load,
            patch.object(cv.dnn.Net, "enableWinograd", observe_winograd),
            patch.object(cv.dnn.Net, "forward", observe_forward),
        ):
            detector = Detector()
            model = Path(os.environ["HONE_YOLOX_PATH"])
            load.assert_called_once_with(str(model), cv.dnn.ENGINE_CLASSIC)
            self.assertIsNotNone(detector.net)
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
