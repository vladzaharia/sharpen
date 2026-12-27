"""Another team's game, read for its record alone: no clip, no reader, no film kept."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

from processor import job as processor
from processor.contract import JobError, validate, whole_film
from reviewer.contract import Record
from test_panorama import _movie

ORDER: Record = {
    "level": "medium",
    "kind": "game",
    "startsAt": 1_800_000_000,
    "endsAt": 1_800_003_600,
    "expectedSide": "home",
    "numbers": [],
    "maxClips": 0,
    "openaiMicros": 0,
    "feeds": [],
    "recording": {"venue": "Rink", "surface": "One", "view": "pano"},
    "footageMinutes": 60,
    "downloads": 2,
    "upgrade": False,
    "recordOnly": True,
}


class RecordOnlyTests(unittest.TestCase):
    def test_the_order_asks_for_no_clip_and_no_openai(self) -> None:
        validate(ORDER)
        self.assertTrue(whole_film(ORDER))
        for change in (
            {"recordOnly": False},
            {"maxClips": 1},
            {"openaiMicros": 1},
            {"level": "own"},
            {"screenWindows": 450},
            {"feeds": [{"offset": 0, "angle": "rink", "seconds": 60}]},
            {"recording": {**ORDER["recording"], "view": "auto"}},
        ):
            with self.subTest(change=change), self.assertRaises(JobError):
                validate({**ORDER, **change})

    def test_without_the_word_an_order_without_clips_is_refused(self) -> None:
        job = {k: v for k, v in ORDER.items() if k != "recordOnly"}
        with self.assertRaises(JobError):
            validate(job)

    def run_job(self, root: Path, made: Record) -> Record:
        """The whole job, with the search and the film work stood in for."""

        def deliver(inputs: Any, job: Any, clips: Any, dest: Path, *rest: Any) -> Any:
            self.assertEqual(clips, [])
            (dest / "record").mkdir(parents=True)
            (dest / "record" / "paths").write_bytes(b"x")
            (dest / "film.mp4").write_bytes(b"film")
            (dest / "maps.json").write_text("{}")
            return {"seconds": 60}, [0]

        def record(job: Any, archive: Any, *rest: Any) -> None:
            archive.record = dict(made)

        def refuse(*args: Any) -> Any:
            raise AssertionError("a reader was asked")

        with (
            patch.object(processor, "_candidates", return_value=({"status": "full"}, [], None)),
            patch.object(processor, "deliver", deliver),
            patch.object(processor, "_record", record),
        ):
            return processor.execute(root, dict(ORDER), ask=refuse)

    def test_only_the_record_is_left(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            result = self.run_job(root, {"record": {"parts": {}}, "numbers": []})
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual((result["clips"], result["openaiMicros"]), ([], 0))
            self.assertNotIn("replay", result)
            kept = sorted(str(p.relative_to(root)) for p in root.rglob("*") if p.is_file())
            self.assertEqual(kept, ["out/replay/record/paths"])

    def test_a_game_without_a_record_leaves_nothing(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            result = self.run_job(root, {"numbers": []})
            self.assertEqual((result["state"], result["error"]), ("failed", "no_record"))
            self.assertFalse((root / "out").exists())

    def test_the_record_is_measured_on_the_films_own_ice_plane(self) -> None:
        planes: list[frozenset[int]] = []

        def acquire(job: Any, raw: Path, *_: Any) -> list[Record]:
            raw.mkdir(parents=True, exist_ok=True)
            _movie(raw / "game.mp4", count=10)
            return [{"path": str(raw / "game.mp4"), "offset": 0, "angle": "rink"}]

        def scan(*_: Any, **__: Any) -> Record:
            seen = [{"start": 0, "end": 1}]
            report = {"complete": False, "mode": "clips", "seconds": 1, "intervals": seen}
            return {"clips": [], "coverage": report | {"sampledFrames": 5}, "icePlanes": [0]}

        def record(job: Any, archive: Any, *_: Any) -> None:
            planes.append(archive.planes)

        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(processor, "acquire", acquire),
            patch.object(processor.vision, "process", scan),
            patch.object(processor, "deliver", return_value=({"seconds": 1}, [0])),
            patch.object(processor, "_record", record),
        ):
            result = processor.execute(Path(folder), dict(ORDER))
        self.assertEqual(planes, [frozenset({0})], result)


if __name__ == "__main__":
    unittest.main()
