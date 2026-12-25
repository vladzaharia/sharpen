"""A drawn film through the job with the number reader: what it says reaches the record."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path
from unittest.mock import patch

import numpy as np
from processor import weights
from reviewer.contract import Record
from test_game_record import PANO, _rink
from test_numbers import chance, tiny
from test_processor import START, Local, Offline, request
from vision.detection import Detector, Found
from vision.media import Image

STORE = Path.home() / "hone-measure" / "weights"
REAL = {"numbers-first": "numbers-first-look.onnx", "numbers": "numbers-reader.onnx"}


def _film(seconds: int) -> bytes:
    """One skater in a red sweater with a large white 17, gliding across the ice."""
    import cv2 as cv

    ice = np.full((960, 1920, 3), 225, np.uint8)
    ice[:336] = 38
    frames = []
    for i in range(seconds * 10):
        image = ice.copy()
        x = 420 + i % 100 * 9
        image[408:630, x : x + 96] = (22, 32, 182)
        cv.putText(image, "17", (x + 8, 505), cv.FONT_HERSHEY_DUPLEX, 2.0, (255, 255, 255), 6)
        frames.append(image.tobytes())
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "skater.mp4"
        subprocess.run(
            [
                "ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
                "-video_size", "1920x960", "-framerate", "10", "-i", "pipe:0",
                "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast",
                "-threads:v", "2", str(path),
            ],
            input=b"".join(frames),
            check=True,
            timeout=300,
        )  # fmt: skip
        return path.read_bytes()


def _red(_: Detector, image: Image, floor: float) -> list[Found]:
    """Stands for the person finder, whose model is only in the job's image."""
    import cv2 as cv

    mask = cv.inRange(image, (0, 0, 120), (90, 90, 255))
    mask = cv.morphologyEx(mask, cv.MORPH_CLOSE, np.ones((41, 41), np.uint8))
    spots = cv.findContours(mask, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)[0]
    boxes = [cv.boundingRect(spot) for spot in spots]
    return [Found(box, 0.9, "person") for box in boxes if box[2] * box[3] > 200]


class ReaderTests(Offline):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(patch("processor.game_record.find", return_value=_rink()))
        self.enterContext(
            patch.object(Detector, "__init__", lambda one: setattr(one, "net", object()))
        )
        self.enterContext(patch.object(Detector, "find", _red))

    def reviewed(self, film: bytes, seconds: int, models: dict[str, bytes]) -> Record:
        with self.service() as api:
            _hand_over(api, models)
            self.assertEqual(api.call("PUT", "/input/0", film)[0], 204)
            job = request(feeds=[{**PANO, "seconds": seconds}], endsAt=START + seconds)
            self.assertEqual(api.run(job), 202)
            result = api.finish()
            self.assertEqual(result["state"], "complete", result)
            self.assertTrue(set(models) <= weights.ran().keys(), weights.ran())
        return result

    def test_what_the_reader_says_of_a_path_is_in_the_number_rows(self) -> None:
        said = tiny(chance(37, 0.999))
        result = self.reviewed(_film(4), 4, {"numbers-first": said, "numbers": said})
        self.assertIn(37, [row[1] for row in result["numbers"]])

    @unittest.skipUnless(all((STORE / f).is_file() for f in REAL.values()), "no model files")
    def test_a_drawn_minute_with_the_real_files(self) -> None:
        models = {name: (STORE / file).read_bytes() for name, file in REAL.items()}
        result = self.reviewed(_film(60), 60, models)
        self.assertLessEqual({"places", "paths", "clock"}, result["record"]["parts"].keys())
        self.assertEqual({row[1] for row in result["numbers"]}, {17})


def _hand_over(api: Local, models: dict[str, bytes]) -> None:
    folder = api.server.root / "weights"
    folder.mkdir()
    for name, data in models.items():
        (folder / f"{name}.onnx").write_bytes(data)
        note = {"file": f"{name}.onnx", "bytes": len(data), "sha256": sha256(data).hexdigest()}
        (folder / f"{name}.json").write_text(json.dumps(note))
