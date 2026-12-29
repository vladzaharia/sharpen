"""The turn `do: "form"`: what it refuses, what it keeps and what it lays down. The conversion and
the chip are stood in for; where what teaching needs is installed the first real step runs too.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import ClassVar
from unittest import mock

import numpy as np
from places import film

VIDEO = Path(__file__).resolve().parents[1]
INSTALLED = all(importlib.util.find_spec(name) for name in ("torch", "coremltools", "onnx", "onnx2torch"))

from teach import form

HELD = {"cuts": 64, "far": 0.01, "sure": 59, "same": 59, "digits": 40}


class Needs(unittest.TestCase):
    """The trial's `teach_needs`, with what requirements.txt lists stood in for and no more."""

    def test_it_loads_what_the_list_holds_and_no_torchvision(self) -> None:
        listed = (VIDEO / "teach/requirements.txt").read_text()
        for name in film.TAUGHT_BY.split(", "):
            pinned = "opencv-python-headless" if name == "cv2" else name
            self.assertRegex(listed, rf"(?m)^{pinned}==")
        with tempfile.TemporaryDirectory() as folder:
            packages = Path(folder)
            for name in ("coremltools", "onnx", "onnxruntime", "onnxslim", "safetensors", "scipy", "torch"):
                (packages / f"{name}.py").write_text("")
            # As the real one does.
            (packages / "onnx2torch.py").write_text("from torchvision.ops import nms\nimport torchvision\n")
            (packages / "torchvision.py").write_text("raise ImportError('not in the list')\n")
            done = subprocess.run(
                [sys.executable, *film.command("teach_needs", "")[1:]],
                cwd=VIDEO,
                env=os.environ | {"PYTHONPATH": folder, "PYTHONDONTWRITEBYTECODE": "1"},
                capture_output=True,
                text=True,
                timeout=120,
                check=False,
            )
        self.assertEqual((done.returncode, done.stdout), (0, "held\n"), done.stderr)


class Turn(unittest.TestCase):
    order: ClassVar[dict] = {"round": "numbers-1", "part": "numbers", "out": "out", "work": "work"}

    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.dir = Path(temporary.name)
        self.network = b"\x08made-up"
        (self.dir / "today.onnx").write_bytes(self.network)
        for name, stand_in in (("check_onnx", None), ("shaped", None), ("compare", HELD)):
            patch = mock.patch.object(form, name, return_value=stand_in)
            patch.start()
            self.addCleanup(patch.stop)
        self.made = 0
        patch = mock.patch.object(form, "convert", side_effect=self.convert)
        patch.start()
        self.addCleanup(patch.stop)
        patch = mock.patch.object(form.chip, "HERE", True)
        patch.start()
        self.addCleanup(patch.stop)
        onnx = mock.MagicMock()
        patch = mock.patch.dict("sys.modules", {"onnx": onnx})
        patch.start()
        self.addCleanup(patch.stop)

    def convert(self, _source: Path) -> bytes:
        self.made += 1  # Other bytes at each making, as Core ML gives.
        return f"form {self.made}".encode()

    def turn(self, **more) -> tuple[int, dict, list[str]]:
        base = {"onnx": "today.onnx", "onnx_sha256": hashlib.sha256(self.network).hexdigest()}
        file = self.dir / "order.json"
        file.write_text(json.dumps({**self.order, "base": base, **more}))
        code = form.main(str(file))
        said = json.loads((self.dir / "out" / "result.json").read_text())
        return code, said, sorted(path.name for path in (self.dir / "out" / "made").iterdir())

    def test_the_form_is_handed_out_under_its_hash_and_made_once(self) -> None:
        code, said, files = self.turn()
        self.assertEqual((code, said["state"], said["bars"]["bar"]), (0, "passed", 0.03))
        self.assertEqual(files, [f"{hashlib.sha256(b'form 1').hexdigest()}.coreml"])
        self.assertEqual(self.turn()[2], files)
        self.assertEqual(self.made, 1)

    def test_a_turn_broken_off_while_comparing_does_not_make_a_second_one(self) -> None:
        with mock.patch.object(form, "compare", side_effect=KeyboardInterrupt):
            self.assertRaises(KeyboardInterrupt, self.turn)
        self.assertEqual(self.turn()[1]["state"], "passed")
        self.assertEqual(self.made, 1)

    def test_a_form_over_the_bar_is_not_laid_down(self) -> None:
        for found in ({**HELD, "far": 0.031}, {**HELD, "same": 58}, {**HELD, "digits": 3}):
            with mock.patch.object(form, "compare", return_value=found):
                code, said, files = self.turn()
            self.assertEqual((code, said["state"], files), (0, "failed", []))
            self.assertIn("compare: ", said["line"])

    def test_another_part_or_another_network_is_refused(self) -> None:
        for more in ({"part": "puck"}, {"base": {"onnx": "today.onnx", "onnx_sha256": "0" * 64}}):
            code, said, files = self.turn(**more)
            self.assertEqual((code, said["state"], files), (2, "refused", []))

    def test_a_pytorch_without_the_tracer_says_so(self) -> None:
        torch = mock.MagicMock(__version__="9.9", jit=object())
        with (
            mock.patch.dict("sys.modules", {"torch": torch}),
            mock.patch.object(form, "convert", side_effect=lambda _: form.tracer()),
        ):
            _, said, files = self.turn()
        self.assertEqual(files, [])
        self.assertIn("PyTorch 9.9 has no torch.jit._trace.trace", said["line"])


class Compared(unittest.TestCase):
    """`compare` itself, with stand-ins for the ONNX file and the form."""

    def compare(self, network: float, chip: float) -> dict:
        def answers(sure: float) -> np.ndarray:
            out = np.zeros((form.SHAPE[0], form.WIDTH), np.float32)
            out[:, 7] = sure
            return out

        ort = mock.MagicMock()
        ort.InferenceSession.return_value.run.return_value = [answers(network)]
        model = mock.MagicMock()
        model.read.return_value = answers(chip)
        with (
            mock.patch.dict("sys.modules", {"onnxruntime": ort}),
            mock.patch.object(form.chip, "_Model", return_value=model),
        ):
            return form.compare(b"network", b"form")

    def test_equal_answers_pass(self) -> None:
        found = self.compare(0.9, 0.9)
        self.assertEqual((found["far"], found["sure"], found["same"]), (0.0, 64, 64))
        form.judged(found)

    def test_answers_too_far_apart_fail(self) -> None:
        with self.assertRaisesRegex(form.Unfit, "answers differ"):
            form.judged(self.compare(0.9, 0.86))

    def test_an_answer_that_is_not_finite_fails(self) -> None:
        for network, chip in ((float("nan"), 0.9), (float("inf"), 0.9), (0.9, float("nan"))):
            with self.assertRaisesRegex(form.Unfit, "chances"):
                self.compare(network, chip)


@unittest.skipUnless(INSTALLED, "Needs what teaching needs installed (teach/requirements.txt)")
class Installed(unittest.TestCase):
    def test_the_private_tracer_is_there(self) -> None:
        self.assertTrue(callable(form.tracer()[1]))

    def test_onnx2torch_loads_without_torchvision(self) -> None:
        form.onnx_to_torch()
        from onnx2torch.node_converters import roialign

        self.assertNotIn("torchvision", sys.modules)
        with self.assertRaisesRegex(form.Unfit, "needs torchvision"):
            roialign.roi_align()


if __name__ == "__main__":
    unittest.main()
