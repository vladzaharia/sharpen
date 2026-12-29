"""Cut-outs and their reading, on drawn film and a tiny network."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np
from processor.director import _Frame, _Mark
from processor.weights import Model
from tiny_onnx import FLOAT, INT64, graph, info, model, node, tensor, wholes
from vision import chip
from vision.media import VisionError
from vision.record.bodies import cut, read
from vision.record.bodies.cut import Cut, cuts
from vision.record.bodies.read import Reader, use_of

WIDE, HIGH, FPS = 960, 480, 30
SCALE = WIDE / 3840
SIZE = 256


def network(points: int = 24) -> Model:
    """The mean of the picture as every point's place and half as its chance; ways to 90 degrees.

    The stick's line has the chance of a point.
    """
    row = [1.0, 1.0, 0.005] * points
    way = ([0.0] * 9 + [1.0] + [0.0] * 26) * 4
    nodes = [
        node("ReduceMean", ["cut"], ["mean"], wholes("axes", [2, 3])),
        node("ReduceMean", ["mean"], ["one"], wholes("axes", [1])),
        node("Reshape", ["one", "shape"], ["column"]),
        node("Mul", ["column", "row"], ["points"]),
        node("Mul", ["column", "zero"], ["none"]),
        node("Add", ["none", "way"], ["ways"]),
        node("Reshape", ["one", "flat"], ["each"]),
        node("Mul", ["each", "half"], ["line"]),
    ]
    constants = [
        tensor("shape", INT64, [3], [0, 1, 1]),
        tensor("row", FLOAT, [1, points, 3], row),
        tensor("zero", FLOAT, [1, 1, 1], [0.0]),
        tensor("way", FLOAT, [1, 4, 36], way),
        tensor("flat", INT64, [2], [0, 1]),
        tensor("half", FLOAT, [1], [0.005]),
    ]
    size = ["n", 3, SIZE, SIZE]
    outputs = [
        info("points", FLOAT, ["n", points, 3]),
        info("line", FLOAT, ["n", 1]),
        info("ways", FLOAT, ["n", 4, 36]),
    ]
    data = model(graph("tiny", nodes, [info("cut", FLOAT, size)], outputs, constants), 8, 17, "")
    return Model(data, sha256(data).hexdigest())


class StandIn:
    """Core ML's model of the tiny network: points, ways and line in one row, on processors."""

    def __init__(self, good: int = 10**9) -> None:
        self.session = read._open(network())
        self.good = good  # Batches it answers before it fails, the blank one included.
        self.sizes: list[int] = []

    def read(self, batch: np.ndarray) -> np.ndarray:
        self.sizes.append(len(batch))
        if len(self.sizes) > self.good:
            raise chip._Failed
        said = self.session.run(["points", "ways", "line"], {"cut": batch})
        return np.concatenate([part.reshape(len(batch), -1) for part in said], 1)


def on_chip(test: unittest.TestCase, standing: StandIn | None, weights: Path | None = None) -> None:
    """A machine with the chip, with the tiny network's form or without it.

    `weights`: the folder of a job, which has to say itself where it is.
    """
    folder = weights or Path(test.enterContext(tempfile.TemporaryDirectory()))
    folder.mkdir(exist_ok=True)
    data = b"a compiled form"
    row = read._ROW + read.WAYS * 36 + 1
    form = chip._Form(1, "cut", (8, 3, SIZE, SIZE), row, False)
    want = sha256(data).hexdigest()
    if standing:
        (folder / f"{want}.coreml").write_bytes(data)
    said = {"bytes": len(data), "sha256": want}
    (folder / f"bodies.{network().sha}.form.json").write_text(json.dumps(said))
    test.enterContext(patch.object(chip, "HERE", True))
    test.enterContext(patch.object(chip, "_Model", return_value=standing))
    test.enterContext(patch.dict(chip._FORMS, {"bodies": form}))
    test.enterContext(patch.dict(os.environ, {} if weights else {"HONE_MODELS": str(folder)}))
    test.addCleanup(chip.forget)
    chip.forget()


def drawn(path: Path, seconds: float = 2) -> None:
    """A gray film with a light square that goes right: 8 points of the movie a picture."""
    frames = []
    for n in range(round(seconds * FPS)):
        frame = np.full((HIGH, WIDE, 3), 60, np.uint8)
        frame[200:240, 100 + 8 * n : 120 + 8 * n] = (200, 120, 40)
        frames.append(frame.tobytes())
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24",
            "-s", f"{WIDE}x{HIGH}", "-r", str(FPS), "-i", "pipe:0",
            "-c:v", "libx264", "-qp", "1", "-pix_fmt", "yuv420p", str(path),
        ],
        input=b"".join(frames),
        check=True,
        timeout=60,
    )  # fmt: skip


def spot(path: int, n: int) -> list[int | None]:
    """The box around the square of picture n, as the replay's own maps write it."""
    box = [path, round((100 + 8 * n) / SCALE), 800, 80, 160, 0, 0, -1]
    frame = _Frame(0, 0.0, [box], False, [_Mark(path, 1)])
    return frame.spots()[0]


def ticks(paths: tuple[int, ...] = (3, 4)) -> bytes:
    looks = [
        [0, 0, 60, 1, [spot(p, 6 * i) for p in paths], round(i / 5 * 1e6) + 9000] for i in range(10)
    ]
    return json.dumps(looks).encode()


class Pieces(unittest.TestCase):
    folder: tempfile.TemporaryDirectory[str]

    @classmethod
    def setUpClass(cls) -> None:
        cls.folder = tempfile.TemporaryDirectory()
        cls.film = Path(cls.folder.name) / "0.mp4"
        drawn(cls.film)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.folder.cleanup()

    def assert_ends(self, word: str, film: Path, data: bytes) -> None:
        with self.assertRaises(VisionError) as raised:
            list(cuts(5, 0, film, data, {3}, SIZE))
        self.assertEqual((raised.exception.code, raised.exception.input_index), (word, 5))

    def test_each_look_is_cut_from_its_own_picture(self) -> None:
        self.assert_each_look(self.film)

    def test_a_picture_twice_as_flat_is_cut_from_the_same_places_of_the_canvas(self) -> None:
        flat = Path(self.folder.name) / "flat.mp4"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", str(self.film)]
            + ["-vf", f"scale={WIDE}:{HIGH // 2}", "-qp", "0", str(flat)],
            check=True,
            timeout=60,
        )
        self.assert_each_look(flat)

    def assert_each_look(self, film: Path) -> None:
        made = list(cuts(0, 40.0, film, ticks(), {3, 4}, SIZE))
        self.assertEqual([c.path for c in made], [3, 4] * 10)
        self.assertEqual([round(c.at, 3) for c in made[::2]], [40.009 + i / 5 for i in range(10)])
        for i, one in enumerate(made[::2]):
            # The square is in the middle of its cut-out, red first, and so is the canvas.
            ys, xs = np.nonzero(one.picture[:, :, 2] > 130)
            middle = one.back[:, :2] @ (xs.mean(), ys.mean()) + one.back[:, 2]
            box = spot(3, 6 * i)
            self.assertLess(abs(middle[0] - box[1]), 6)
            self.assertLess(abs(middle[1] - box[2] + box[4] / 2), 6)
            self.assertGreater(int(one.picture[SIZE // 2, SIZE // 2, 2]), 150)
            self.assertLess(int(one.picture[SIZE // 2, SIZE // 2, 0]), 80)

    def test_whoever_is_not_wanted_is_never_cut_out(self) -> None:
        with patch.object(cut, "_cut", wraps=cut._cut) as cutting:
            made = list(cuts(0, 0, self.film, ticks(), {4}, SIZE))
        self.assertEqual({c.path for c in made}, {4})
        self.assertEqual(cutting.call_count, 10)

    def test_a_piece_with_nobody_in_it_is_not_opened(self) -> None:
        empty = json.dumps([[0, 0, 60, 1, []], [0, 0, 60, 1, None]]).encode()
        for data in (empty, b"[]", ticks()):
            self.assertEqual(list(cuts(0, 0, Path("/none.mp4"), data, {9}, SIZE)), [])

    def test_a_cut_out_from_a_part_is_the_one_from_the_whole_picture(self) -> None:
        picture = np.random.default_rng(4).integers(0, 256, (HIGH, WIDE, 3), np.uint8)
        for box in ([1, 20, 70, 30, 60], [1, 930, 630, 60, 230], [1, 345, 270, 90, 170]):
            window = cut._window(box, (1, 1), (WIDE, HIGH), SIZE)
            whole = picture
            if window.sigma:
                whole = cv.GaussianBlur(picture, (0, 0), window.sigma)
            whole = cv.warpAffine(
                whole, window.matrix, (SIZE, SIZE), borderMode=cv.BORDER_REPLICATE
            )[:, :, ::-1]
            made = cut._cut(picture, (0, 0), window, SIZE)
            self.assertLessEqual(int(np.abs(made.astype(int) - whole).max()), 2)

    def test_broken_input_ends_with_a_fixed_word(self) -> None:
        broken = Path(self.folder.name) / "broken.mp4"
        broken.write_bytes(self.film.read_bytes()[:3000])
        self.assert_ends("invalid_video", broken, ticks())
        whole = self.film.read_bytes()
        at = whole.index(b"mdat") + 400
        broken.write_bytes(whole[:at] + b"\xff" * (len(whole) // 2) + whole[at + len(whole) // 2 :])
        with self.assertRaises(VisionError):
            list(cuts(5, 0, broken, ticks(), {3}, SIZE))
        for data in (
            b"{",
            b"{}",
            b"[[0,0,0,0,[[3,1,2,3]]]]",
            b"[[0,0,0,0,[[3,1,2,3,0]]]]",
            b'[[0,0,0,0,[["3",1,2,3,4]]]]',
            b"[[0,0,0,0,[[3,NaN,2,3,4]]]]",
            b"[" * 100_000,
        ):
            self.assert_ends("invalid_map", self.film, data)

    def test_a_piece_with_hundreds_of_looks_is_decoded(self) -> None:
        # Every picture of the film there is, more than ffmpeg adds up in one sum.
        long = Path(self.folder.name) / "long.mp4"
        drawn(long, 5)
        looks = [[0, 0, 60, 1, [spot(3, n)], round(n / FPS * 1e6)] for n in range(5 * FPS)]
        made = list(cuts(0, 0, long, json.dumps(looks).encode(), {3}, SIZE))
        self.assertEqual(len(made), 5 * FPS)

    def test_a_flat_picture_of_another_camera_is_left_out(self) -> None:
        with patch.object(cut, "_clock", return_value=(WIDE, 540, [0.0])):
            self.assertEqual(list(cuts(0, 0, self.film, ticks(), {3}, SIZE)), [])


class Reading(unittest.TestCase):
    def cut_outs(self) -> list[Cut]:
        back = np.array([[0.5, 0, 100], [0, 0.5, 200]])
        return [Cut(n, n / 5, np.full((SIZE, SIZE, 3), 4 * n, np.uint8), back) for n in range(37)]

    def test_points_lie_on_the_canvas_in_the_order_of_the_cut_outs(self) -> None:
        with Reader(network(), SIZE, 3) as reader:
            looks = list(reader.read(self.cut_outs()))
        self.assertEqual([look.path for look in looks], list(range(37)))
        for n, look in enumerate(looks):
            np.testing.assert_allclose(look.points[7], (100 + 2 * n, 200 + 2 * n, 0.02 * n), 1e-5)
            np.testing.assert_allclose(look.ways, [[90, 1]] * 4, 1e-5)
            self.assertAlmostEqual(look.line, 0.02 * n, 5)

    def test_more_processors_read_the_same(self) -> None:
        read = []
        for processors in (1, 4):
            with Reader(network(), SIZE, processors) as reader:
                read.append([look.points.tobytes() for look in reader.read(self.cut_outs())])
        self.assertEqual(*read)

    def answers(self, processors: int = 6) -> tuple[list[tuple[bytes, bytes, float]], Reader]:
        with Reader(network(), SIZE, processors) as reader:
            looks = list(reader.read(self.cut_outs()))
        return [(look.points.tobytes(), look.ways.tobytes(), look.line) for look in looks], reader

    def test_the_chip_reads_what_processors_read_in_the_same_order(self) -> None:
        with patch.object(chip, "HERE", False):
            wanted, reader = self.answers()
        self.assertEqual(reader.at_once, 1)
        standing = StandIn()
        on_chip(self, standing)
        made, reader = self.answers()
        self.assertEqual(made, wanted)
        self.assertEqual((reader.at_once, reader.processors), (4, 4))
        self.assertEqual(standing.sizes, [8] * 6)  # The blank one, then 37 by eights.
        self.assertEqual(chip.off(), frozenset())

    def test_a_chip_that_opens_it_only_once_reads_three_pieces(self) -> None:
        wanted, _ = self.answers()
        standing = StandIn()
        on_chip(self, standing)
        with patch.object(chip, "_Model", side_effect=[standing, chip._Failed]):
            made, reader = self.answers()
        self.assertEqual(made, wanted)
        self.assertEqual((reader.at_once, reader.processors), (3, 3))
        self.assertEqual(standing.sizes, [8] * 6)
        self.assertEqual(chip.off(), frozenset())

    def test_a_chip_that_is_not_there_or_fails_leaves_processors_and_says_so(self) -> None:
        with patch.object(chip, "HERE", False):
            wanted = self.answers()[0]
        # No form, one that fails at its first look, one that fails in the middle.
        for good, at_once in ((None, 1), (0, 1), (3, 4)):
            with self.subTest(good=good):
                on_chip(self, None if good is None else StandIn(good))
                made, reader = self.answers()
                self.assertEqual(made, wanted)
                self.assertEqual(reader.at_once, at_once)
                self.assertIsNone(reader.chip)
                self.assertEqual(reader.processors, 6)
                self.assertEqual(chip.off(), {network().sha})

    def test_the_use_of_a_network_is_the_one_beside_its_hash(self) -> None:
        manifest = json.loads((Path(__file__).parents[1] / "weights.json").read_text())["bodies"]
        for sha, note in manifest["versions"].items():
            self.assertEqual(use_of(Model(b"", sha)), (note["side"], note["seen"], note["line"]))
        with self.assertRaisesRegex(VisionError, "^invalid_model$"):
            use_of(network())

    def test_a_network_of_another_size_is_given_its_own(self) -> None:
        with self.assertRaisesRegex(VisionError, "^invalid_model$"):
            Reader(network(), 192, 1)

    def test_a_wrong_hash_or_another_network_is_refused(self) -> None:
        good = network()
        for bad in (Model(good.data, "0" * 64), Model(good.data[:-1], good.sha), network(23)):
            with self.assertRaisesRegex(VisionError, "^invalid_model$"):
                Reader(bad, SIZE, 1)
        junk = b"not a network"
        with self.assertRaisesRegex(VisionError, "^invalid_model$"):
            Reader(Model(junk, sha256(junk).hexdigest()), SIZE, 1)


if __name__ == "__main__":
    unittest.main()
