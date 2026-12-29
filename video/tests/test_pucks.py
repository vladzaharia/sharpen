"""The puck finders beside the search: one reading of a drawn film, made-up networks."""

from __future__ import annotations

import os
import subprocess
import tempfile
import time
import unittest
from hashlib import sha256
from pathlib import Path
from unittest.mock import Mock, patch

import cv2 as cv
import numpy as np
from processor import job as job_module
from processor import weights
from processor.replay_delivery import OwnArchive
from reviewer.contract import Record
from test_rinkmap import _camera, _clicks
from tiny_onnx import FLOAT, INT64, graph, info, model, node, tensor, whole, wholes
from vision import pucks
from vision.end_motion import EndScan
from vision.media import Source, decode, probe
from vision.pucks import Ground, Looks, Pucks
from vision.record.sightings import checked
from vision.rinkmap import Rink, survey
from vision.shape import CANVAS

_LIGHT, _DARK = 205, 40


def _model(
    nodes: list[bytes], inputs: dict[str, list], made: list[tuple[str, list[int], list]]
) -> bytes:
    ins = [info(name, FLOAT, shape) for name, shape in inputs.items()]
    const = [tensor(n, INT64 if n[0] == "i" else FLOAT, dims, v) for n, dims, v in made]
    return model(graph("drawn", nodes, ins, [info("out", FLOAT, ["any"])], const), 9, 17, "")


def _own() -> bytes:
    """As sure as the middle of the middle picture is dark."""
    return _model(
        [
            node("Slice", ["x", "i_from", "i_to", "i_axes"], ["dot"]),
            node("Sub", ["f_dark", "dot"], ["less"]),
            node("Div", ["less", "f_ten"], ["said"]),
            node("Reshape", ["said", "i_flat"], ["flat"]),
            node("Mul", ["w", "f_none"], ["none"]),
            node("Add", ["flat", "none"], ["out"]),
        ],
        {"x": ["n", 5, 48, 48], "w": ["n"]},
        [
            ("i_from", [3], [2, 24, 24]), ("i_to", [3], [3, 25, 25]), ("i_axes", [3], [1, 2, 3]),
            ("i_flat", [1], [-1]), ("f_dark", [], [100]), ("f_ten", [], [10]), ("f_none", [], [0]),
        ],
    )  # fmt: skip


def _two() -> bytes:
    """As sure as a cell of the middle picture is dark."""
    return _model(
        [
            node("Slice", ["x", "i_from", "i_to", "i_axes"], ["mid"]),
            node("AveragePool", ["mid"], ["cell"], wholes("kernel_shape", [4, 4]), wholes("strides", [4, 4])),
            node("Sub", ["f_dark", "cell"], ["less"]),
            node("Div", ["less", "f_ten"], ["sure"]),
            node("Mul", ["sure", "f_none"], ["none"]),
            node("Concat", ["sure", "none", "none"], ["out"], whole("axis", 1)),
        ],
        {"x": ["n", 5, "h", "w"]},
        [
            ("i_from", [1], [2]), ("i_to", [1], [3]), ("i_axes", [1], [1]),
            ("f_dark", [], [150]), ("f_ten", [], [10]), ("f_none", [], [0]),
        ],
    )  # fmt: skip


def _rink() -> Rink:
    return survey("drawn", _clicks(_camera(CANVAS)), CANVAS)


def _dot(n: int) -> tuple[int, int]:
    return 1500 + 12 * n, 920


def _film(path: Path, count: int = 45) -> None:
    band = np.full((count, 360, 3840), 128, np.uint8)
    band[:, :240] = _LIGHT
    for n, picture in enumerate(band):
        x, y = _dot(n)
        picture[y - 800 - 4 : y - 800 + 5, x - 5 : x + 6] = _DARK
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-video_size", "3840x240",
            "-pix_fmt", "yuv420p", "-framerate", "30", "-i", "pipe:0",
            "-vf", "pad=3840:1920:0:800:color=0xd8d8d8", "-c:v", "libx264", "-threads:v", "1",
            "-preset", "ultrafast", "-qp", "0", str(path),
        ],
        input=band.tobytes(),
        check=True,
    )  # fmt: skip


class PartTests(unittest.TestCase):
    of: Ground

    @classmethod
    def setUpClass(cls) -> None:
        made = pucks.ground(_rink())
        assert made is not None
        cls.of = made

    def test_the_bands_are_few_fixed_sizes_inside_the_picture_and_cover_the_ice(self) -> None:
        wide, high = self.of.cut[:2]
        covered = np.zeros((high, wide), bool)
        for band in self.of.bands:
            self.assertTrue(0 <= band.top < band.bottom <= high)
            self.assertTrue(0 <= band.left < band.right <= wide)
            for size in Looks._size(band):
                self.assertEqual(size % 16, 0)
            covered[band.top : band.bottom, band.left : band.right] = True
        ice = np.kron(self.of.ice, np.ones((8, 8), bool))[:high, :wide]
        self.assertFalse((ice & ~covered).any())

    def test_without_a_map_there_is_no_finder(self) -> None:
        self.assertIsNone(pucks.ground(Mock(go=False)))
        none = Pucks(b"", b"", {}, 60)
        self.assertFalse(none.up)
        none.end()
        self.assertIsNone(none.seen([], [], 60))

    def test_the_fast_sums_equal_the_plain_ones(self) -> None:
        g = np.random.default_rng(3)
        for count in range(5, 16):
            some = [g.integers(0, 256, (64, 96), np.uint8) for _ in range(count)]
            plain = np.median(np.stack(some), axis=0).astype(np.uint8)
            np.testing.assert_array_equal(pucks.middle(some), plain)

    def test_places_off_the_ice_take_no_room_from_places_on_it(self) -> None:
        wide, high = self.of.cut[:2]
        gray = np.full((high, wide), _LIGHT, np.uint8)
        cells = np.argwhere(self.of.ice)
        v, u = cells[len(cells) // 2] * 8 + 4
        cv.circle(gray, (int(u), int(v)), 3, _DARK, -1)
        found = pucks.spots(gray, self.of, None)
        self.assertLess(np.hypot(found[:, 0] - u, found[:, 1] - v).min(), 3)
        self.assertTrue(self.of.on(found[:, 0], found[:, 1]).all())


class BesideTests(unittest.TestCase):
    film: Path

    @classmethod
    def setUpClass(cls) -> None:
        root = cls.enterClassContext(tempfile.TemporaryDirectory())
        cls.film = Path(root) / "rink.mp4"
        _film(cls.film)
        cls.rink = _rink()

    def source(self, index: int = 0, offset: float = 0.0) -> Source:
        raw = {"angle": "rink", "offset": offset, "path": str(self.film)}
        src = probe(index, raw, panorama=True, ordered=True)
        src.restrict(offset, 60)
        return src

    def finders(self, *rinks: int) -> Pucks:
        made = Pucks(_own(), _two(), dict.fromkeys(rinks or (0,), self.rink), 60, here=False)
        self.addCleanup(made.stop)
        self.assertTrue(made.up)
        return made

    def test_finders_that_do_not_open_in_time_are_lost_and_the_search_goes_on(self) -> None:
        for open_in, own in ((0, _own()), (20, b"no network")):
            with self.subTest(open_in=open_in), patch.object(pucks.chip, "_OPEN", open_in):
                src = self.source()  # First: on a busy machine the networks open meanwhile.
                made = Pucks(own, _two(), {0: self.rink}, 60, here=False)
                self.addCleanup(made.stop)
                self.assertIsNone(made.begin(src))
                made.end()
                self.assertFalse(made.up)
                self.assertTrue(made.lost)

    def test_finders_that_no_film_asked_are_not_lost(self) -> None:
        made = self.finders()
        made.end()
        self.assertFalse(made.up)
        self.assertFalse(made.lost)

    def read(self, src: Source, beside: Pucks | None) -> list[tuple[int, str]]:
        ends: list[tuple[int, str]] = []

        def push(_: EndScan, at: int, crops: np.ndarray) -> None:
            ends.append((at, sha256(crops.tobytes()).hexdigest()))

        src.end_scan = EndScan()
        src.beside = [beside.begin] if beside else []
        with patch.object(EndScan, "push", push):
            seen = [(pts, sha256(image.data).hexdigest()) for pts, image in decode(src)]
        self.assertTrue(seen and ends)
        return seen + ends

    def test_one_reading_gives_the_search_its_pictures_and_both_lists(self) -> None:
        alone = self.read(self.source(), None)
        finders = self.finders(0, 1)
        self.assertEqual(self.read(self.source(), finders), alone)
        self.read(self.source(1, 1.0), finders)  # Laps the first by half a second.
        finders.end()
        self.assertFalse(finders.up or finders.lost)
        parts = [{"start": 0, "seconds": 1.5}, {"start": 1.0, "seconds": 1.5}]
        seen = finders.seen(parts, [0, 1], 60)
        assert seen is not None
        self.assertIsNotNone(checked(Mock(own=seen[0], two=seen[1]), 60, CANVAS))
        for finder in seen:
            ((first, last),) = finder.looked
            self.assertEqual((first, last), (0, 2.4))
            rows = np.asarray(finder.found)
            sure = rows[rows[:, 3] > 0.9]
            self.assertEqual(
                (sure[:, 0] * 10).astype(int).tolist(), list(range(25)), "one place a look"
            )
            for at, x, y, _ in sure:
                n = round((at - 0.001 - (1 if at > 1.5 else 0)) * 30)
                self.assertLess(np.hypot(x - _dot(n)[0], y - _dot(n)[1]), 4, (at, n))

    def test_finders_that_die_leave_the_search_as_it_was(self) -> None:
        alone = self.read(self.source(), None)
        finders = self.finders()
        begin = finders.begin

        def dying(src: Source) -> tuple[str, int] | None:
            made = begin(src)
            finders._process.kill()
            return made

        finders.begin = dying  # type: ignore[method-assign]
        self.assertEqual(self.read(self.source(), finders), alone)
        finders.end()
        self.assertTrue(finders.lost)
        self.assertIsNone(finders.seen([{"start": 0, "seconds": 1.5}], [0], 60))
        self.assertFalse(finders.wants(self.source()))

    def test_finders_that_stand_still_are_ended(self) -> None:
        with patch.object(pucks, "_STALL", 1):
            finders = self.finders()
            begin = finders.begin

            def still(src: Source) -> tuple[str, int] | None:
                made = begin(src)
                os.kill(finders._process.pid, 17 if os.uname().sysname == "Darwin" else 19)
                return made

            finders.begin = still  # type: ignore[method-assign]
            self.assertEqual(self.read(self.source(), finders), self.read(self.source(), None))
            finders._process.join(20)
            self.assertFalse(finders.up)

    def test_a_search_that_ends_early_leaves_no_process(self) -> None:
        finders = self.finders()
        src = self.source()
        src.beside = [finders.begin]
        film = decode(src)
        next(film)
        film.close()
        finders.end()
        self.assertFalse(finders.up)

    def test_only_a_known_rink_at_thirty_pictures_is_wanted(self) -> None:
        finders = self.finders()
        self.assertTrue(finders.wants(self.source()))
        self.assertFalse(finders.wants(self.source(1)))
        slow = self.source()
        slow.fps = 25.0
        self.assertFalse(finders.wants(slow))
        self.assertIsNone(finders.begin(slow))


class JobTests(unittest.TestCase):
    job: Record = {"level": "own", "kind": "game"}

    def start(
        self,
        *,
        here: bool = True,
        left: float = 5000,
        found: dict[int, object] | None = None,
        **missing: object,
    ) -> tuple:
        made = {part: weights.Model(part.encode(), part) for part in job_module._PUCK} | missing
        with (
            patch.dict(os.environ, {"HONE_MODELS": "/none/models"}),
            patch.object(job_module.chip, "HERE", here),
            patch.object(job_module, "own_replay", return_value=True),
            # The inputs name no real film: each is taken as 2:1.
            patch.object(job_module.game_record, "usual", return_value=True),
            patch.object(weights, "ready", side_effect=lambda _, part: made[part]),
            patch.object(
                job_module.game_record,
                "find_rinks",
                return_value={0: 1} if found is None else found,
            ) as rinks,
            patch.object(job_module, "Pucks") as finders,
        ):
            films: list[Record] = [{"path": "0"}, {}, {}]
            until = time.monotonic() + left
            self.known: dict[int, Rink] = {}
            got = job_module._finders(self.job, films, {0, 1, 2}, 3600, until, self.known)
            return got, rinks, finders

    def test_they_run_on_the_chip_with_all_three_networks_and_room(self) -> None:
        got, rinks, finders = self.start()
        self.assertIs(got, finders.return_value)
        # The half hours still on their way are not waited for, and get the first one's map.
        self.assertEqual(rinks.call_args.args[2], {0})
        self.assertEqual(finders.call_args.args[2], {0: 1, 1: 1, 2: 1})
        for less in ({"here": False}, {"left": 3000}, *({p: None} for p in job_module._PUCK)):
            with self.subTest(less):
                got, rinks, finders = self.start(**less)
                self.assertIsNone(got)
                rinks.assert_not_called()
                finders.assert_not_called()

    def test_a_sheet_the_search_does_not_know_is_looked_at_as_ours(self) -> None:
        got, _, finders = self.start(found={})
        self.assertIs(got, finders.return_value)
        self.assertEqual({i: r.sheet_id for i, r in finders.call_args.args[2].items()},
                         {0: "r1", 1: "r1", 2: "r1"})  # fmt: skip
        # Only a guess: the record still looks for the map itself.
        self.assertEqual(self.known, {})

    def test_lists_that_are_missing_leave_a_record_without_a_puck(self) -> None:
        archive = OwnArchive(Path("/none"))
        replay = {"parts": [], "seconds": 60}
        self.assertIsNone(job_module._sightings(archive, replay, []))
        archive.pucks = Mock()
        judge = weights.Model(b"judge", "j")
        with (
            patch.dict(os.environ, {"HONE_MODELS": "/none/models"}),
            patch.object(weights, "ready", return_value=judge),
            patch.object(weights, "opened") as opened,
        ):
            for wrong in ({"return_value": None}, {"side_effect": ValueError}):
                archive.pucks.seen = Mock(**wrong)
                self.assertIsNone(job_module._sightings(archive, replay, []))
            opened.assert_not_called()
            archive.pucks.seen = Mock(return_value=("own", "two"))
            got = job_module._sightings(archive, replay, [])
        assert got is not None
        self.assertEqual([c.args[0] for c in opened.call_args_list], list(job_module._PUCK))
        self.assertEqual((got.own, got.two, got.judge), ("own", "two", b"judge"))


if __name__ == "__main__":
    unittest.main()
