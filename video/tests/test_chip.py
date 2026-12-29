"""Which way a network runs, with a stand-in for the chip and a made-up form."""

from __future__ import annotations

import io
import json
import os
import tempfile
import threading
import unittest
import zipfile
from collections.abc import Callable
from contextlib import closing, redirect_stderr
from hashlib import sha256
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
from numpy.typing import NDArray
from vision import chip, formcheck, times

_DATA = b"a compiled form"
_WANT = sha256(_DATA).hexdigest()
_FORM = chip._Form(chip._NEURAL, "input", (4, 1), 2, True)
_OPENS = chip._Model  # The tests stand in for it.


def note(folder: Path, part: str) -> None:
    """What the order leaves beside a form, for a network whose hash is the part's name."""
    said = {"bytes": len(_DATA), "sha256": _WANT}
    (folder / f"{part}.{part}.form.json").write_text(json.dumps(said))


class ChipTests(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.file = self.folder / f"{_WANT}.coreml"
        self.file.write_bytes(_DATA)
        note(self.folder, "onnx")
        self.enterContext(patch.dict(os.environ, {"HONE_MODELS": str(self.folder)}))
        self.enterContext(patch.dict(chip._FORMS, {"onnx": _FORM}))
        self.enterContext(patch.object(chip, "HERE", True))
        self.enterContext(patch.object(chip, "TOGETHER", 5))
        self.addCleanup(chip.forget)
        chip.forget()
        self.addCleanup(setattr, times, "_job", None)
        times.forget()
        self.model = self.enterContext(patch.object(chip, "_Model"))
        self.model.return_value.read.side_effect = self.read
        self.batches: list[NDArray[np.float32]] = []
        self.net = Mock()
        self.net.forward.side_effect = lambda: np.full((6, 2), 7, np.float32)
        self.processors: Callable[[], chip.Net] = Mock(return_value=self.net)

    def read(self, batch: NDArray[np.float32]) -> NDArray[np.float32]:
        self.batches.append(batch)
        return np.repeat(batch, 2, axis=1) / 8

    def off(self) -> int | None:
        """What the job's line of times says."""
        assert times._job is not None
        told: dict[str, int] = json.loads(times._job.line().removeprefix("film_times "))
        return told.get("off_chip")

    def test_a_head_says_whether_the_form_ran_to_the_end(self) -> None:
        with patch.dict(chip._FORMS, {"numbers": _FORM}):
            nets = {"numbers": "ab" * 32, "puck-judge": "cd" * 32}
            self.assertEqual(chip.ran(nets), {"numbers": True})
            with redirect_stderr(io.StringIO()):
                chip.left(["ab" * 32])
            self.assertEqual(chip.ran(nets), {"numbers": False})
            for word in ("failed", "nothing"):
                self.assertEqual(chip.ran({"numbers": word}), {})
            with patch.object(chip, "HERE", False):
                self.assertEqual(chip.ran(nets), {})

    def test_reads_any_count_in_its_one_size(self) -> None:
        net = chip.net("onnx", "onnx", self.processors)
        given = np.arange(6, dtype=np.float32)[:, None]
        net.setInput(given)
        np.testing.assert_array_equal(net.forward(), np.repeat(given, 2, axis=1) / 8)
        self.assertEqual([batch.shape for batch in self.batches], [(4, 1)] * 2)
        self.assertEqual(self.batches[1].ravel().tolist(), [4, 5, 0, 0])
        # Whoever asks next in this process shares the opened form.
        chip.net("onnx", "onnx", self.processors)
        self.model.assert_called_once_with(_FORM, _DATA)
        self.processors.assert_not_called()
        self.assertEqual(self.off(), 0)

    def test_without_the_chip_nothing_is_looked_for(self) -> None:
        with patch.object(chip, "HERE", False), patch.object(Path, "open") as opened:
            self.assertIs(chip.net("onnx", "onnx", self.processors), self.net)
        opened.assert_not_called()
        self.model.assert_not_called()
        self.assertIsNone(self.off())

    def test_a_missing_or_other_file_is_never_opened(self) -> None:
        self.assertIs(chip.net("onnx", "a newer file", self.processors), self.net)
        self.assertEqual(self.off(), 1)
        for data in (b"", _DATA[:-1], _DATA + b"!", b"b" + _DATA[1:], None):
            chip.forget()
            if data is None:
                self.file.unlink()
            else:
                self.file.write_bytes(data)
            with self.subTest(data=data):
                self.assertIs(chip.net("onnx", "onnx", self.processors), self.net)
                self.assertEqual(self.off(), 1)
        with patch.dict(os.environ):
            del os.environ["HONE_MODELS"]
            self.assertIs(chip.net("onnx", "onnx", self.processors), self.net)
        self.model.assert_not_called()

    def test_a_form_that_does_not_open_leaves_the_processors(self) -> None:
        for error in (chip._Failed(), OSError()):
            chip.forget()
            self.model.side_effect = error
            with self.subTest(error=error):
                self.assertIs(chip.net("onnx", "onnx", self.processors), self.net)
                self.assertEqual(self.off(), 1)

    def test_a_refused_graphics_chip_leaves_the_onnx_file_and_a_word(self) -> None:
        metal = Mock()
        metal.MTLCopyAllDevices.return_value = None
        self.enterContext(patch.object(chip.ctypes, "CDLL", return_value=metal))
        self.enterContext(patch.object(chip, "_Model", _OPENS))
        said = self.enterContext(patch("sys.stderr", new_callable=io.StringIO))
        self.assertIs(chip.net("onnx", "onnx", self.processors), self.net)
        self.assertEqual(self.off(), 1)
        self.assertEqual(said.getvalue().split("\n")[0], "graphics_refused")
        # A new form is not tried elsewhere either, and so is not taken.
        with patch("onnxruntime.InferenceSession"), self.assertRaises(chip._Failed):
            formcheck.check(b"network", _DATA)

    def test_one_that_hangs_while_it_opens_is_left_and_not_tried_again(self) -> None:
        go, begun = threading.Event(), threading.Event()
        self.addCleanup(go.set)
        self.model.side_effect = lambda *_: begun.set() or go.wait()
        with patch.object(chip, "_OPEN", 1e-6):
            for _ in range(2):
                self.assertIs(chip.net("onnx", "onnx", self.processors), self.net)
        self.assertTrue(begun.wait(30))
        self.model.assert_called_once()
        self.assertEqual(self.off(), 1)

    def test_all_forms_share_one_time_to_open(self) -> None:
        self.enterContext(patch.dict(chip._FORMS, {"second": _FORM, "third": _FORM}))
        note(self.folder, "second")
        note(self.folder, "third")
        opened = self.enterContext(patch.object(chip, "within", side_effect=TimeoutError))
        clock = self.enterContext(patch.object(chip, "monotonic"))
        clock.side_effect = [0, 15, 40, 25 + chip._OPEN]  # 15 seconds, then all that is left.
        for name in ("onnx", "second", "third"):
            self.assertIs(chip.net(name, name, self.processors), self.net)
        given = [call.args[0] for call in opened.call_args_list]
        self.assertEqual(given, [chip._OPEN, chip._OPEN - 15])
        self.assertEqual(self.off(), 3)

    def test_a_hung_or_impossible_answer_is_asked_again_on_processors(self) -> None:
        go = threading.Event()
        self.addCleanup(go.set)
        for said, limit in ((lambda _: go.wait(), 0), (lambda _: np.full((4, 2), 1.1), 60)):
            chip.forget()
            net = chip.net("onnx", "onnx", self.processors)
            self.model.return_value.read.side_effect = said
            net.setInput(np.zeros((6, 1), np.float32))
            with self.subTest(limit=limit), patch.object(chip, "_ANSWER", limit):
                self.assertEqual(net.forward().tolist(), [[7, 7]] * 6)
                self.assertEqual(self.off(), 1)

    def test_an_answer_that_is_no_chance_may_be_any_number(self) -> None:
        with patch.dict(chip._FORMS, {"onnx": _FORM._replace(chances=False)}):
            net = chip.net("onnx", "onnx", self.processors)
            net.setInput(np.full((1, 1), -80, np.float32))
            self.assertEqual(net.forward().tolist(), [[-10, -10]])

    def test_a_failure_in_the_middle_answers_the_same_question_on_processors(self) -> None:
        net = chip.net("onnx", "onnx", self.processors)
        self.model.return_value.read.side_effect = [np.zeros((4, 2), np.float32), chip._Failed]
        given = np.zeros((6, 1), np.float32)
        net.setInput(given)
        for _ in range(2):
            self.assertEqual(net.forward().tolist(), [[7, 7]] * 6)
        self.assertIs(self.net.setInput.call_args.args[0], given)
        self.assertEqual(self.model.return_value.read.call_count, 2)
        self.assertEqual(self.off(), 1)
        self.processors.assert_called_once_with()

    def test_a_form_that_is_not_packed_as_a_form_is_never_unpacked(self) -> None:
        def packed(names: list[str], how: int = zipfile.ZIP_STORED) -> bytes:
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w", how) as archive:
                for name in names:
                    archive.writestr(name, b"weights")
            return out.getvalue()

        cases = {
            "members": packed([f"{n}" for n in range(chip._MEMBERS + 1)]),
            "size": packed(["a", "b"]),
            "deflated": packed(["a"], zipfile.ZIP_DEFLATED),
        }
        for name, data in cases.items():
            with (
                self.subTest(name),
                patch.object(chip, "_graphics", return_value=True),
                patch.object(chip, "_objc"),
                patch.object(chip, "_UNPACKED", 13),  # Two of these members are 14 bytes.
                patch.object(zipfile.ZipFile, "extractall") as unpacked,
                self.assertRaises(chip._Failed),
            ):
                _OPENS(_FORM, data)
            unpacked.assert_not_called()

    def test_here_several_are_made_at_a_time_and_given_in_order(self) -> None:
        second = threading.Event()

        def make(i: int) -> int:
            if i == 0:
                self.assertTrue(second.wait(30))
            elif i == 1:
                second.set()
            return i * i

        self.assertEqual(list(chip.each(make, range(8))), [i * i for i in range(8)])

    def test_behind_a_slow_one_only_a_few_are_made(self) -> None:
        begun: list[int] = []
        go, enough = threading.Event(), threading.Event()

        def make(i: int) -> int:
            begun.append(i)
            if len(begun) == 10:
                enough.set()
            if i == 0:
                self.assertTrue(go.wait(30))
            return i

        made = chip.each(make, range(1000))
        first = threading.Thread(target=lambda: next(made))
        first.start()
        self.assertTrue(enough.wait(30))
        self.assertEqual(sorted(begun), list(range(10)))
        go.set()
        first.join()
        made.close()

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
            patch.object(chip, "TOGETHER", 1),
            closing(chip.each(begun.append, range(8))) as made,
        ):
            self.assertIsNone(next(made))
            self.assertEqual(begun, [0])


if __name__ == "__main__":
    unittest.main()
