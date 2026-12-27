"""Which way a network runs, with a stand-in for the chip and a made-up form."""

from __future__ import annotations

import os
import tempfile
import threading
import unittest
from collections.abc import Callable
from contextlib import closing
from hashlib import sha256
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
from numpy.typing import NDArray
from vision import chip

_DATA = b"a compiled form"
_FORM = chip._Form(sha256(_DATA).hexdigest(), len(_DATA), chip._NEURAL, "input", (4, 1), 2)


class ChipTests(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.file = self.folder / f"{_FORM.sha}.coreml"
        self.file.write_bytes(_DATA)
        self.enterContext(patch.dict(os.environ, {"HONE_MODELS": str(self.folder)}))
        self.enterContext(patch.dict(chip._FORMS, {"onnx": _FORM}))
        self.enterContext(patch.object(chip, "HERE", True))
        self.model = self.enterContext(patch.object(chip, "_Model"))
        self.model.return_value.read.side_effect = self.read
        self.batches: list[NDArray[np.float32]] = []
        self.net = Mock()
        self.net.forward.side_effect = lambda: np.full((6, 2), 7, np.float32)
        self.processors: Callable[[], chip.Net] = Mock(return_value=self.net)

    def read(self, batch: NDArray[np.float32]) -> NDArray[np.float32]:
        self.batches.append(batch)
        return np.repeat(batch, 2, axis=1)

    def test_reads_any_count_in_its_one_size(self) -> None:
        net = chip.net("onnx", self.processors)
        given = np.arange(6, dtype=np.float32)[:, None]
        net.setInput(given)
        np.testing.assert_array_equal(net.forward(), np.repeat(given, 2, axis=1))
        self.assertEqual([batch.shape for batch in self.batches], [(4, 1)] * 2)
        self.assertEqual(self.batches[1].ravel().tolist(), [4, 5, 0, 0])
        self.model.assert_called_once_with(_FORM, _DATA)
        self.processors.assert_not_called()

    def test_without_the_chip_nothing_is_looked_for(self) -> None:
        with patch.object(chip, "HERE", False), patch.object(Path, "open") as opened:
            self.assertIs(chip.net("onnx", self.processors), self.net)
        opened.assert_not_called()
        self.model.assert_not_called()

    def test_a_missing_or_other_file_is_never_opened(self) -> None:
        self.assertIs(chip.net("a newer file", self.processors), self.net)
        for data in (b"", _DATA[:-1], _DATA + b"!", b"b" + _DATA[1:]):
            self.file.write_bytes(data)
            with self.subTest(data=data):
                self.assertIs(chip.net("onnx", self.processors), self.net)
        self.file.unlink()
        self.assertIs(chip.net("onnx", self.processors), self.net)
        with patch.dict(os.environ):
            del os.environ["HONE_MODELS"]
            self.assertIs(chip.net("onnx", self.processors), self.net)
        self.model.assert_not_called()

    def test_a_form_that_does_not_open_leaves_the_processors(self) -> None:
        for error in (chip._Failed(), OSError()):
            self.model.side_effect = error
            with self.subTest(error=error):
                self.assertIs(chip.net("onnx", self.processors), self.net)

    def test_a_failure_in_the_middle_answers_the_same_question_on_processors(self) -> None:
        net = chip.net("onnx", self.processors)
        self.model.return_value.read.side_effect = [np.zeros((4, 2), np.float32), chip._Failed]
        given = np.zeros((6, 1), np.float32)
        net.setInput(given)
        for _ in range(2):
            self.assertEqual(net.forward().tolist(), [[7, 7]] * 6)
        self.assertIs(self.net.setInput.call_args.args[0], given)
        self.assertEqual(self.model.return_value.read.call_count, 2)
        self.processors.assert_called_once_with()

    def test_here_several_are_made_at_a_time_and_given_in_order(self) -> None:
        second = threading.Event()

        def make(i: int) -> int:
            if i == 0:
                self.assertTrue(second.wait(30))
            elif i == 1:
                second.set()
            return i * i

        self.assertEqual(list(chip.each(make, range(8))), [i * i for i in range(8)])

    def test_closed_early_nothing_more_is_started_or_left_running(self) -> None:
        begun, ended = [], []

        def make(i: int) -> int:
            begun.append(i)
            ended.append(i)
            return i

        with closing(chip.each(make, range(1000))) as made:
            self.assertEqual(next(made), 0)
        count = len(begun)
        self.assertEqual(len(ended), count)
        self.assertFalse([t for t in threading.enumerate() if "ThreadPool" in t.name])

    def test_elsewhere_each_is_made_only_when_it_is_asked_for(self) -> None:
        begun: list[int] = []
        with (
            patch.object(chip, "HERE", False),
            closing(chip.each(begun.append, range(8))) as made,
        ):
            self.assertIsNone(next(made))
            self.assertEqual(begun, [0])


if __name__ == "__main__":
    unittest.main()
