"""A job's film, its rink and the record served beside the replay. Drawn films, no I/O."""

from __future__ import annotations

import io
import json
import subprocess
import tempfile
import time
from contextlib import redirect_stderr
from functools import partial
from pathlib import Path
from typing import Any
from unittest.mock import patch

from processor import game_record
from processor.located import _places
from reviewer.contract import Record
from test_panorama import _movie
from test_processor import FEED, Local, Offline, request
from test_record_make import _draw, _skater, _times
from test_rinkmap import _camera, _clicks
from test_rinkmap import _draw as _ice
from vision.media import probe
from vision.record.form import check_head, unpack
from vision.rinkmap import Rink, moments, survey
from vision.rinks import find
from vision.shape import CANVAS

PANO = {**FEED, "panorama": True}
SIZE = (2256, 864)
FEW = partial(moments, count=12)


def _rink(size: tuple[int, int] = CANVAS) -> Rink:
    return survey("drawn", _clicks(_camera(size)), size)


class RinkOfTests(Offline):
    def test_a_drawn_film_is_told_by_its_rink(self) -> None:
        known = [_rink()]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "ice.mp4"
            subprocess.run(
                [
                    "ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
                    "-video_size", "3840x1920", "-framerate", "5", "-i", "pipe:0",
                    "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast",
                    "-threads:v", "2", str(path),
                ],
                input=_ice(_camera(CANVAS), CANVAS).tobytes() * 10,
                check=True,
                timeout=120,
            )  # fmt: skip
            source = probe(0, {**PANO, "path": str(path)}, panorama=True)
            few = patch("processor.game_record.moments", FEW)
            with few, patch("processor.game_record.find", lambda image: find(image, known)):
                rink = game_record.rink_of(source)
            assert rink is not None
            self.assertEqual(rink.sheet_id, "drawn")
            with patch("processor.game_record.find", side_effect=RuntimeError):
                self.assertIsNone(game_record.rink_of(source))


class JobRecordTests(Offline):
    pano: bytes

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "skater.mp4"
            _movie(path, size="640:320", count=40)
            cls.pano = path.read_bytes()

    def setUp(self) -> None:
        super().setUp()
        self.find = self.enterContext(patch("processor.game_record.find", return_value=_rink()))
        # `find` is patched: the fewest pictures a clear one is made of will do.
        self.enterContext(patch("processor.game_record.moments", FEW))

    def reviewed(self, api: Local, **fields: Any) -> Record:
        self.assertEqual(api.call("PUT", "/input/0", self.pano)[0], 204)
        self.assertEqual(api.run(request(feeds=[PANO], **fields)), 202)
        return api.finish()

    def served(self, api: Local, head: Record) -> None:
        for name, part in head["parts"].items():
            for n in range(part["files"]):
                code, data = api.call("GET", f"/record/{name}/{n}")
                self.assertEqual(code, 200)
                unpack(name, data, head)
            self.assertEqual(api.call("GET", f"/record/{name}/{part['files']}"), (404, b""))

    def test_a_drawn_film_ends_with_a_record_and_only_its_files_are_served(self) -> None:
        with self.service() as api:
            result = self.reviewed(api)
            self.assertEqual(result["state"], "complete", result)
            head = check_head(result["record"])
            # The shifts number the one drawn skater: path 1, number 2, the home color.
            self.assertEqual([row[:3] for row in result["numbers"]], [[1, 2, 1]])
            self.assertLessEqual({"places", "movement", "paths", "clock"}, head["parts"].keys())
            self.served(api, head)
            self.assertIsNotNone(_places(api.server.root / "out" / "replay" / "record"))
            for path in (
                "/record/head/0",
                "/record/places/00",
                "/record/places/../head.json",
                "/record/..%2F..%2Fstatus/0",
                "/record/places/0.gz",
                "/record/puck/0",
            ):
                with self.subTest(path=path):
                    self.assertEqual(api.call("GET", path), (404, b""))
            self.assertEqual(api.call("GET", "/record/places/0", auth="Bearer no")[0], 401)

    def test_without_a_map_there_are_only_numbers(self) -> None:
        self.find.return_value = None
        with self.service() as api:
            result = self.reviewed(api)
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual(result["numbers"], [])
            self.assertNotIn("record", result)
            self.assertEqual(api.call("GET", "/record/places/0"), (404, b""))

    def test_a_fault_in_the_maker_leaves_the_review_whole(self) -> None:
        with patch("processor.game_record.build", side_effect=RuntimeError), self.service() as api:
            result = self.reviewed(api)
            self.assertEqual(result["state"], "complete", result)
            self.assertIn("replay", result)
            self.assertFalse({"record", "numbers"} & result.keys())
            self.assertFalse((api.server.root / "out" / "replay" / "record").exists())

    def test_a_review_that_fails_keeps_the_record(self) -> None:
        self.review.side_effect = RuntimeError("mock")
        with self.service() as api:
            result = self.reviewed(api, archiveFirst=True)
            self.assertEqual(result["state"], "failed", result)
            self.served(api, check_head(result["record"]))

    def test_a_scouting_film_gets_none(self) -> None:
        with self.service() as api:
            result = self.reviewed(api, level="medium", jerseyColors=None)
            self.assertFalse({"record", "numbers"} & result.keys())
        self.find.assert_not_called()


class LongGameTests(Offline):
    def test_a_clock_that_cannot_be_made_is_left_out_with_a_word(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(60))
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            ticks = [[0, 0, 0, 0, spots] for _, spots in looks]
            (folder / "0.json").write_text(json.dumps(ticks))
            index = {"version": 1, "seconds": 12, "parts": [{"start": 0, "seconds": 12}]}
            log = io.StringIO()
            broken = patch("vision.record.build.clock", side_effect=RuntimeError("private"))
            with broken, redirect_stderr(log):
                made = game_record.write(index, folder, _rink(), {}, {}, {})
            self.assertEqual(log.getvalue(), "record_no_clock\n")
            self.assertIn("places", made["record"]["parts"])
            self.assertNotIn("clock", made["record"]["parts"])
            self.assertFalse((folder / "record" / "clock").exists())

    def test_15_minutes_are_made_in_12_seconds_and_stay_under_800_kb(self) -> None:
        looks = _draw({i: _skater(i, x) for i, x in enumerate(range(-66, 67, 12), 1)}, _times(900))
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            parts = []
            for n in range(15):
                ticks = [[0, 0, 0, 0, spots] for _, spots in looks[n * 300 : (n + 1) * 300]]
                (folder / f"{n}.json").write_text(json.dumps(ticks))
                parts.append({"start": n * 60, "seconds": 60})
            index = {"version": 1, "seconds": 900, "parts": parts}
            began = time.process_time()
            made = game_record.write(index, folder, _rink(), {}, {}, {})
            self.assertLess(time.process_time() - began, 12)
            files = list((folder / "record").rglob("*"))
            self.assertLess(sum(p.stat().st_size for p in files if p.is_file()), 800 * 1024)
            self.assertIn("places", made["record"]["parts"])
