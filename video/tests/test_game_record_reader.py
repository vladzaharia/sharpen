"""A drawn film through the job with the number reader: what it says reaches the record."""

from __future__ import annotations

import gzip
import io
import json
import os
import re
import subprocess
import tempfile
import time
import unittest
from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from pathlib import Path
from typing import Any
from unittest.mock import patch

import numpy as np
from processor import job as processor
from processor import weights
from reviewer.contract import Record
from test_game_record import PANO, _rink
from test_numbers import chance, tiny
from test_processor import START, Local, Offline, request
from test_record_only import ORDER
from vision import numbers
from vision.detection import Detector, Found
from vision.media import Image
from vision.record.form import check_head

STORE = Path.home() / "hone-measure" / "weights"
REAL = {"numbers-first": "numbers-first-look.onnx", "numbers": "numbers-reader.onnx"}


def _film(seconds: int, crossing: bool = False, pants: bool = False) -> bytes:
    """One skater in a red sweater with a large white 17, gliding across the ice.

    `crossing` adds one in blue who comes the other way and passes in front.
    """
    import cv2 as cv

    ice = np.full((960, 1920, 3), 225, np.uint8)
    ice[:336] = 38
    frames = []
    for i in range(seconds * 10):
        image = ice.copy()
        x = 420 + i % 100 * 9
        image[408:630, x : x + 96] = (22, 32, 182)
        cv.putText(image, "17", (x + 8, 505), cv.FONT_HERSHEY_DUPLEX, 2.0, (255, 255, 255), 6)
        if crossing:
            image[498:720, 1320 - i * 9 : 1416 - i * 9] = (182, 60, 22)
        if pants:  # A shirt's color is told only where it ends at the waist.
            image[530:630, x : x + 96] = 30
            image[620:720, 1320 - i * 9 : 1416 - i * 9] = 30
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

    boxes = []
    # Each color by itself, so that two who overlap stay two.
    for low, high in (((0, 0, 120), (90, 90, 255)), ((120, 0, 0), (255, 110, 90))):
        mask = cv.inRange(image, low, high)
        mask = cv.morphologyEx(mask, cv.MORPH_CLOSE, np.ones((41, 41), np.uint8))
        spots = cv.findContours(mask, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)[0]
        boxes += [cv.boundingRect(spot) for spot in spots]
    return [Found(box, 0.9, "person") for box in boxes if box[2] * box[3] > 200]


class ReaderTests(Offline):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(patch("processor.game_record.find", return_value=_rink()))
        self.enterContext(
            patch.object(Detector, "__init__", lambda one: setattr(one, "net", object()))
        )
        self.enterContext(patch.object(Detector, "find", _red))
        # This finder is not in a helper's process.
        self.enterContext(patch("vision.crew.size", return_value=1))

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

    def test_every_name_a_job_can_have_still_fits_in_the_record(self) -> None:
        said = tiny(chance(37, 0.999))
        with tempfile.NamedTemporaryFile(suffix=".onnx") as finder:
            self.enterContext(patch.dict(os.environ, {"HONE_YOLOX_PATH": finder.name}))
            result = self.reviewed(_film(4), 4, {"numbers-first": said, "numbers": said})
        self.assertIn(37, [row[1] for row in result["numbers"]])
        parts = result["record"]["parts"]
        self.assertIn("finder", parts["places"]["of"])
        self.assertNotIn("read", parts["shifts"]["of"])

    def test_past_the_time_for_reading_the_record_says_up_to_when(self) -> None:
        said = tiny(chance(37, 0.999))
        with (
            patch.object(numbers, "finish_by"),
            patch.object(numbers, "_until", 0.0),
        ):
            result = self.reviewed(_film(4), 4, {"numbers-first": said, "numbers": said})
        self.assertIn(37, [row[1] for row in result["numbers"]])
        parts = result["record"]["parts"]
        self.assertEqual(parts["shifts"]["of"]["read"], "0")
        self.assertNotIn("read", parts["places"]["of"])

    def test_where_the_files_fail_a_looks_quality_is_no_number(self) -> None:
        said = tiny(chance(37, 0.999))

        def failed(_: object, cuts: list[Image]) -> np.ndarray:
            if cuts[0].any():
                raise ValueError("No answer")
            return chance(37, 0.999)[None]

        # Today's reader makes out nothing on the drawn 17. Its rows once gave a 2.
        with patch.object(numbers, "_chances", failed):
            result = self.written(_film(4), {"numbers-first": said, "numbers": said})
        self.assertEqual(json.loads(str(result["numbers"])), [])
        self.assertNotIn('"read"', str(result["record"]))

    def test_two_who_cross_each_keep_their_own_number(self) -> None:
        def said(_: object, cuts: list[Image]) -> np.ndarray:
            worn = [17 if cut[..., 2].mean() > cut[..., 0].mean() else 58 for cut in cuts]
            return np.stack([chance(number, 0.999) for number in worn])

        files = tiny(chance(37, 0.999))
        with patch.object(numbers, "_chances", said):
            result = self.reviewed(
                _film(9, crossing=True), 9, {"numbers-first": files, "numbers": files}
            )
        paths: dict[int, set[int]] = {}
        for row in result["numbers"]:
            paths.setdefault(row[0], set()).add(row[1])
        self.assertEqual({n for worn in paths.values() for n in worn}, {17, 58}, result["numbers"])
        self.assertTrue(all(len(worn) == 1 for worn in paths.values()), result["numbers"])

    def test_what_was_read_is_nowhere_but_in_the_number_rows(self) -> None:
        film = _film(4)
        written = []
        for number in (37, 58):
            said = tiny(chance(number, 0.999))
            printed = io.StringIO()
            with redirect_stdout(printed), redirect_stderr(printed):
                written.append(self.written(film, {"numbers-first": said, "numbers": said}))
            # How long the steps took differs from run to run: numbers under fixed keys.
            seconds = r'film_times \{("[a-z_0-9]+":[0-9.]+,?)+\}\n'
            rest, lines = re.subn(seconds, "", printed.getvalue())
            self.assertEqual(lines, 1)
            written[-1]["printed"] = rest
        one, other = written
        self.assertEqual(one.keys(), other.keys())
        self.assertTrue(any("clip-tracks" in name for name in one))
        self.assertEqual([name for name in one if one[name] != other[name]], ["numbers"])
        self.assertEqual({row[1] for row in json.loads(str(one["numbers"]))}, {37})
        self.assertEqual({row[1] for row in json.loads(str(other["numbers"]))}, {58})

    def test_a_game_read_for_its_record_alone_has_people_sides_and_numbers(self) -> None:
        # The search is the job's own: only the finder, the reader and the download are stood in.
        def acquire(job: Any, raw: Path, *_: Any) -> list[Record]:
            raw.mkdir(parents=True, exist_ok=True)
            (raw / "game.mp4").write_bytes(_film(10, crossing=True, pants=True))
            return [{"path": str(raw / "game.mp4"), "offset": 0, "angle": "rink"}]

        def said(_: object, cuts: list[Image]) -> np.ndarray:
            worn = [17 if cut[..., 2].mean() > cut[..., 0].mean() else 58 for cut in cuts]
            return np.stack([chance(number, 0.999) for number in worn])

        def loose(one: Detector, image: Image, floor: float) -> list[Found]:
            # A person's box is the whole body, with some ice, which a color is told against.
            return [
                f._replace(box=(f.box[0] - 16, f.box[1] - 8, f.box[2] + 32, f.box[3] + 108))
                for f in _red(one, image, floor)
            ]

        order = {**ORDER, "endsAt": ORDER["startsAt"] + 10}
        files = tiny(chance(37, 0.999))
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            _weights(root / "weights", {"numbers-first": files, "numbers": files})
            began = time.monotonic()
            with (
                patch.object(processor, "acquire", acquire),
                patch.object(Detector, "find", loose),
                patch.object(numbers, "_chances", said),
                patch.dict(os.environ),  # The job names its own folder of weights.
            ):
                result = processor.execute(root, order, ask=_refuse)
            took = time.monotonic() - began
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual((result["clips"], result["openaiMicros"]), ([], 0))
            self.assertNotIn("replay", result)
            head = check_head(result["record"])
            self.assertLessEqual({"places", "movement", "paths", "clock"}, head["parts"].keys())
            self.assertEqual({row[1] for row in result["numbers"]}, {17, 58}, result["numbers"])
            self.assertEqual(set(head["sides"].values()) - {None}, set(head["sides"].values()))
            kept = sorted(str(p.relative_to(root)) for p in root.rglob("*") if p.is_file())
            self.assertTrue(
                kept and all(n.startswith(("out/replay/record/", "weights/")) for n in kept), kept
            )
            print(
                f"real search: paths {len({r[0] for r in result['numbers']})}, "
                f"sides {head.get('sides')}, {len(result['numbers'])} number rows, {took:.0f} s"
            )

    def written(self, film: bytes, models: dict[str, bytes]) -> dict[str, object]:
        with self.service() as api:
            _hand_over(api, models)
            self.assertEqual(api.call("PUT", "/input/0", film)[0], 204)
            job = request(feeds=[{**PANO, "seconds": 4}], endsAt=START + 4)
            self.assertEqual(api.run(job), 202)
            result = api.finish()
            root = api.server.root
            out: dict[str, object] = {
                _plain(str(path.relative_to(root))): _plain(_opened(path))
                for path in root.rglob("*")
                if path.is_file() and path.parent.name != "weights"
            }
        return {**out, **{key: _plain(json.dumps(value)) for key, value in result.items()}}

    @unittest.skipUnless(all((STORE / f).is_file() for f in REAL.values()), "no model files")
    def test_a_drawn_minute_with_the_real_files(self) -> None:
        models = {name: (STORE / file).read_bytes() for name, file in REAL.items()}
        result = self.reviewed(_film(60), 60, models)
        self.assertLessEqual({"places", "paths", "clock"}, result["record"]["parts"].keys())
        self.assertEqual({row[1] for row in result["numbers"]}, {17})


def _opened(path: Path) -> str:
    data = path.read_bytes()
    return (gzip.decompress(data) if path.suffix == ".gz" else data).decode("latin-1")


def _plain(text: str) -> str:
    """Without the hashes, which tell the two files apart."""
    return re.sub(r"[0-9a-f]{12,64}", "#", text)


def _refuse(*_: Any) -> Any:
    raise AssertionError("a reader was asked")


def _hand_over(api: Local, models: dict[str, bytes]) -> None:
    _weights(api.server.root / "weights", models)


def _weights(folder: Path, models: dict[str, bytes]) -> None:
    folder.mkdir()
    for name, data in models.items():
        (folder / f"{name}.onnx").write_bytes(data)
        note = {"file": f"{name}.onnx", "bytes": len(data), "sha256": sha256(data).hexdigest()}
        (folder / f"{name}.json").write_text(json.dumps(note))
