"""A recording whose half hours arrive one by one, on drawn film."""

from __future__ import annotations

import json
import shutil
import tempfile
import unittest
from collections.abc import Iterator
from pathlib import Path
from threading import Event
from time import monotonic
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from livebarn import LiveBarnError
from livebarn.planning import Block, Recording
from processor.contract import JobError
from processor.media import Halves
from processor.pieces import Arrivals, Film, inputs
from processor.pieces import Block as Half
from processor.replay import build_replay, grow_replay
from test_pieces import film, trimmed
from vision.media import VisionError
from vision.shape import Shape

LENGTHS = (45, 45, 25)  # The last is short.


class HalfHourTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def test_grown_replay_is_the_replay_of_all_files(self) -> None:
        records = []
        for i, seconds in enumerate(LENGTHS):
            original = self.root / f"original-{i}.mp4"
            film(original, seconds=seconds)
            record = trimmed(self.root, original, i, seconds)
            records.append({**record, "angle": "rink", "offset": sum(LENGTHS[:i])})
        for count in (1, 2, 3):
            with self.subTest(halves=count):
                job = {"startsAt": 0, "endsAt": sum(LENGTHS[:count]), "level": "own"}
                job |= {"kind": "game", "feeds": [], "recording": {"view": "pano"}}
                whole, grown = self.root / f"whole-{count}", self.root / f"grown-{count}"
                expected = build_replay(records[:count], job, [], whole, sources=[])
                seen: list[dict] = []

                def arriving(count: int = count, seen: list = seen) -> Iterator[dict]:
                    for i in range(count):
                        # The half hours before this one are published already.
                        self.assertEqual(len(seen), i)
                        yield records[i]

                index = grow_replay(
                    arriving(), count, job, grown, sources=[], published=seen.append
                )
                self.assertEqual(json.dumps(index), json.dumps(expected))
                self.assertEqual(
                    [x.get("more", False) for x in seen], [True] * (count - 1) + [False]
                )
                for row in seen:
                    self.assertEqual(row["parts"], index["parts"][: len(row["parts"])])
                self.assertEqual(
                    {p.name: p.read_bytes() for p in grown.iterdir()},
                    {p.name: p.read_bytes() for p in whole.iterdir()},
                )

    def bought(self, second: object) -> tuple[Halves, list[dict], MagicMock, Event]:
        original = self.root / "original.mp4"
        film(original, seconds=20)
        raw = self.root / "raw"
        raw.mkdir()
        blocks = tuple(Block(i * 20_000, (i + 1) * 20_000, 0, 20_000) for i in range(2))
        go = Event()

        def download(quote: object, folder: Path, **limits: object) -> tuple:
            files = []
            for i, block in enumerate(blocks):
                if i:
                    self.assertTrue(go.wait(60))
                    if isinstance(second, Exception):
                        raise second
                path = folder / f"block-{i}.mp4"
                shutil.copy(original, path)
                files.append(Recording(path, block, path.stat().st_size, "digest", 30))
                limits["each"](files[-1])
            return tuple(files)

        client, quote, usage = MagicMock(), MagicMock(), MagicMock()
        client.download.side_effect = download
        quote.blocks, quote.holes, usage.downloads = blocks, (), 2
        job = {"startsAt": 0, "endsAt": 40, "downloads": 2, "recording": {"view": "pano"}}
        halves = Halves()
        inputs = halves.buy(job, raw, 10**9, usage, MagicMock(), client, quote)
        self.addCleanup(go.set)
        return halves, inputs, client, go

    def test_the_first_half_hour_is_there_while_the_next_is_on_its_way(self) -> None:
        halves, inputs, client, go = self.bought(None)
        self.assertTrue(Path(inputs[0]["path"]).exists())
        self.assertNotIn("path", inputs[1])
        go.set()
        self.assertEqual([r["offset"] for r in halves.records(inputs)], [0, 20])
        halves.check()
        self.assertEqual(client.download.call_count, 1)

    def test_a_half_hour_that_fails_ends_the_wait(self) -> None:
        halves, inputs, client, go = self.bought(LiveBarnError("unavailable"))
        go.set()
        with self.assertRaises(LiveBarnError):
            list(halves.records(inputs))
        with self.assertRaises(LiveBarnError):
            halves.check()
        self.assertEqual(client.download.call_count, 1)

    def test_a_program_that_closes_ends_the_wait_and_buys_no_more(self) -> None:
        halves, inputs, client, go = self.bought(None)
        halves.stop(VisionError("incomplete"))
        with self.assertRaisesRegex(VisionError, "incomplete"):
            list(halves.records(inputs))
        self.assertFalse(client.download.call_args.kwargs["wanted"]())
        go.set()
        self.assertTrue(halves.close())

    def test_two_shapes_without_a_span_are_not_one_film(self) -> None:
        handed = MagicMock()
        handed.halves = [Half(0, 20), Half(20, 20)]
        handed.wait.return_value = {"path": "x"}
        job = {"recording": {"view": "pano"}}
        for second, one in (((3840, 1536), True), ((1920, 1080), False)):
            sources = [
                SimpleNamespace(panorama=Shape(native), duration_ms=20_000)
                for native in ((3840, 1536), second)
            ]
            with self.subTest(second), patch("processor.media.probe", side_effect=sources):
                if one:
                    Halves(handed).examine(job)
                else:
                    with self.assertRaises(JobError):
                        Halves(handed).examine(job)

    def test_no_wait_past_the_searchs_time(self) -> None:
        orders = Arrivals(1), Film([Half(0, 20)], self.root / "film")
        for order in orders:
            with self.assertRaises(VisionError):
                order.wait(0, monotonic())
            self.assertEqual(list(inputs(order, lambda _: monotonic())), [])
