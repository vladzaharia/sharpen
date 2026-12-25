"""The two-step number reader, from made-up chances and a tiny file made here."""

from __future__ import annotations

import os
import unittest
from typing import NamedTuple
from unittest.mock import Mock, patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from onnx import TensorProto, helper
from processor import weights

from vision import impressions, numbers
from vision.detection import Box, Player
from vision.media import Image


class Model(NamedTuple):
    data: bytes
    sha: str


def chance(number: int, p: float) -> NDArray[np.float32]:
    out = np.zeros(101, np.float32)
    out[number] = p
    out[100 if number != 100 else 0] = 1 - p
    return out


def net(*looks: NDArray[np.float32]) -> Mock:
    """Says the same of every cut, or each of `looks` in turn."""
    made = Mock()
    made.forward.side_effect = [np.tile(one, (8, 1)) for one in looks] * 100
    return made


def tiny(row: NDArray[np.float32], size: int = 101) -> bytes:
    """A file of the reader's form that says `row` of every cut."""
    nodes = [
        helper.make_node("ReduceMean", ["input"], ["mean"], axes=[1, 2, 3], keepdims=0),
        helper.make_node("Unsqueeze", ["mean", "one"], ["column"]),
        helper.make_node("Mul", ["column", "zero"], ["none"]),
        helper.make_node("Add", ["none", "row"], ["chance"]),
    ]
    constants = [
        helper.make_tensor("one", TensorProto.INT64, [1], [1]),
        helper.make_tensor("zero", TensorProto.FLOAT, [1, size], [0.0] * size),
        helper.make_tensor("row", TensorProto.FLOAT, [1, size], row[:size].tolist()),
    ]
    graph = helper.make_graph(
        nodes,
        "tiny",
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, [8, 3, 112, 128])],
        [helper.make_tensor_value_info("chance", TensorProto.FLOAT, [8, size])],
        constants,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
    model.ir_version = 8
    return bytes(model.SerializeToString())


PICTURE: Image = np.full((400, 600, 3), 200, np.uint8)
BOX: Box = (100, 100, 60, 120)


def player(box: Box = BOX, number: str | None = "12", shared: bool = False) -> Player:
    return Player(box, (0, 0, 0), None, number, 90.0, native_box=box, shared=shared)


class NumberTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.enterContext(patch.dict(os.environ, HONE_MODELS=""))
        numbers._open.cache_clear()
        self.addCleanup(numbers._open.cache_clear)

    def read(self, first: NDArray[np.float32], second: Mock) -> dict[Box, tuple[int, float]]:
        found = numbers.Numbers(net(first), second).look(PICTURE, [BOX], [BOX])
        assert found is not None
        return found

    def test_one_read_says_the_formula(self) -> None:
        found = self.read(chance(37, 0.9), net(chance(37, 0.9)))
        self.assertEqual(found[BOX][0], 37)
        self.assertAlmostEqual(found[BOX][1], 0.7846, 3)
        low = self.read(chance(7, 0.9), net(chance(7, 0.9)))
        self.assertAlmostEqual(low[BOX][1], 0.5589, 3)

    def test_nothing_to_read_asks_no_reader(self) -> None:
        second = net(chance(37, 0.9))
        self.assertEqual(self.read(chance(100, 0.6), second), {})
        second.forward.assert_not_called()
        self.assertEqual(self.read(chance(37, 0.9), net(chance(37, 0.19))), {})

    def test_hidden_skaters_are_not_read_and_nothing_is_read_twice(self) -> None:
        front = (110, 130, 60, 120)
        first = net(chance(37, 0.99))
        both = numbers.Numbers(first, net(chance(37, 0.99)))
        for _ in range(2):
            found = both.look(PICTURE, [BOX, front], [BOX, front])
            assert found is not None
            self.assertEqual(list(found), [front])
        self.assertEqual(first.forward.call_count, 1)
        both.look(PICTURE.copy(), [front], [front])
        self.assertEqual(first.forward.call_count, 2)

    def test_eights_keep_their_order(self) -> None:
        boxes = [(10 + 40 * i, 100, 30, 60) for i in range(11)]
        second = net(chance(21, 0.99), chance(84, 0.99))
        found = numbers.Numbers(net(chance(1, 0.99)), second).look(PICTURE, boxes, boxes)
        assert found is not None
        self.assertEqual([found[box][0] for box in boxes], [21] * 8 + [84] * 3)

    def test_reads_of_one_skater_together(self) -> None:
        one = numbers.together([(1.0, 37, 0.87)])
        two = numbers.together([(1.0, 37, 0.87), (1.3, 37, 0.87)])
        assert one and two
        self.assertEqual(two[0], 37)
        self.assertGreater(two[1], one[1])
        # Closer than 0.3 s only the surest counts.
        self.assertEqual(numbers.together([(1.0, 37, 0.87), (1.2, 37, 0.5)]), one)
        self.assertEqual(numbers.together([(1.0, 37, 0.87), (1.2, 94, 0.5)]), one)
        torn = numbers.together([(1.0, 37, 0.87), (2.0, 94, 0.8)])
        assert torn
        self.assertLess(torn[1], one[1])
        self.assertIsNone(numbers.together([]))

    def test_review_shows_only_a_sure_read_of_a_clear_skater(self) -> None:
        def attach(p: Player, others: list[Box], first: float = 0.999) -> str | None:
            both = numbers.Numbers(net(chance(37, 0.999)), net(chance(37, first)))
            with patch.object(numbers, "reader", return_value=both):
                impressions.attach(PICTURE, [p], {}, [BOX, *others])
            return p.number

        sure = player()
        self.assertEqual(attach(sure, []), "37")
        self.assertIsNotNone(sure.stamp)
        self.assertIsNone(attach(player(), [], 0.9))
        self.assertIsNone(attach(player(), [(105, 130, 60, 120)]))
        self.assertIsNone(attach(player(shared=True), []))
        # Behind it, or touching by less than half, the read stands.
        self.assertEqual(attach(player(), [(100, 80, 60, 120), (140, 130, 60, 120)]), "37")

    def test_without_the_files_the_review_is_as_before(self) -> None:
        p = player()
        impressions.attach(PICTURE, [p], {}, [BOX])
        self.assertEqual(p.number, "12")
        self.assertIsNone(numbers.reader())

    def test_a_run_that_fails_falls_back(self) -> None:
        second = Mock()
        second.forward.side_effect = cv.error("broken")
        both = numbers.Numbers(net(chance(37, 0.99)), second)
        p = player()
        with patch.object(numbers, "reader", return_value=both):
            impressions.attach(PICTURE, [p], {}, [BOX])
        self.assertEqual(p.number, "12")

    def paced(self, looks: list[list[Box]], p: float = 0.999, cut: int = -1) -> list[list[Box]]:
        """The boxes read in each of these looks, 0.2 s apart."""
        both = numbers.Numbers(net(chance(37, p)), net(chance(37, p)))
        pace = numbers.Pace()
        return [
            list(pace.look(both, PICTURE.copy(), i / 5, boxes, boxes, i == cut))
            for i, boxes in enumerate(looks)
        ]

    def test_a_sure_skater_is_looked_at_again_only_every_two_seconds(self) -> None:
        walk = [[(100 + 2 * i, 100, 60, 120)] for i in range(25)]
        self.assertEqual([i for i, read in enumerate(self.paced(walk)) if read], [0, 10, 20])
        # Unsure reads never rest, and a cut starts over.
        self.assertTrue(all(self.paced(walk, p=0.6)))
        self.assertTrue(self.paced(walk, cut=3)[3])

    def test_whoever_meets_somebody_is_read_again_at_once(self) -> None:
        near = (115, 95, 60, 120)
        for other in (near, (100, 130, 60, 120)):
            read = self.paced([[BOX], [BOX], [BOX, other], [BOX]])
            self.assertEqual([BOX in r for r in read], [True, False, other == near, True])
        self.assertIn(BOX, self.paced([[BOX], [BOX], [], [BOX]])[3])

    def files(self, **models: bytes | None) -> tuple[numbers.Numbers | None, Mock]:
        numbers._open.cache_clear()

        def ready(_: object, name: str) -> Model | None:
            data = models.get(name.replace("-", "_"))
            return None if data is None else Model(data, name)

        with (
            patch.dict(os.environ, HONE_MODELS="/nowhere/weights"),
            patch.object(weights, "ready", ready),
            patch.object(weights, "opened", create=True) as opened,
        ):
            return numbers.reader(), opened

    def test_files_open_once_and_say_that_they_ran(self) -> None:
        good = tiny(chance(37, 0.999))
        both, opened = self.files(numbers_first=good, numbers=good)
        assert both is not None
        self.assertEqual(
            [c.args for c in opened.call_args_list],
            [("numbers-first", "numbers-first"), ("numbers", "numbers")],
        )
        found = both.look(PICTURE, [BOX], [BOX])
        assert found is not None
        self.assertEqual(found[BOX][0], 37)

    def test_chances_that_are_not_numbers_are_refused(self) -> None:
        for value in (np.nan, np.inf, -0.5, 2.0):
            bad = np.full(101, value, np.float32)
            both = numbers.Numbers(net(chance(37, 0.99)), net(bad))
            self.assertIsNone(both.look(PICTURE, [BOX], [BOX]))

    def test_a_missing_or_wrong_file_is_no_reader(self) -> None:
        good = tiny(chance(37, 0.999))
        for wrong in (None, b"not a model", tiny(chance(37, 0.999), 40)):
            both, opened = self.files(numbers_first=good, numbers=wrong)
            self.assertIsNone(both)
            opened.assert_not_called()


if __name__ == "__main__":
    unittest.main()
