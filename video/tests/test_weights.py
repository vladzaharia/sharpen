"""Handed-over model files. Every model here is a tiny one made in the test."""

from __future__ import annotations

import io
import json
import os
import sys
import unittest
from contextlib import redirect_stdout
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from typing import Any, ClassVar
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
from processor import job, weights
from processor.server import Server

sys.path.insert(0, str(Path(__file__).parents[1] / "lab" / "weights"))
import upload


def model(domain: str = "", external: bool = False, nested: bool = False) -> bytes:
    value = numpy_helper.from_array(np.ones(2, np.float32), "w")
    if external:
        value.data_location = TensorProto.EXTERNAL
        entry = value.external_data.add()
        entry.key, entry.value = "location", "beside.bin"
        value.ClearField("raw_data")
    inside = helper.make_node("Add", ["x", "w"], ["y"], domain=domain)
    x, y = (helper.make_tensor_value_info(n, TensorProto.FLOAT, [2]) for n in "xy")
    graph = helper.make_graph([inside], "g", [x], [y], [value])
    if nested:
        inner = helper.make_node("If", ["x"], ["y"], then_branch=graph, else_branch=graph)
        graph = helper.make_graph([inner], "o", [x], [y])
    return helper.make_model(graph).SerializeToString()


GOOD = model()


def digest(data: bytes) -> str:
    return sha256(data).hexdigest()


class CheckTests(unittest.TestCase):
    def test_a_plain_model_passes_also_with_sets_it_never_uses(self) -> None:
        onnx.load_from_string(GOOD)
        weights.check(GOOD, len(GOOD), digest(GOOD))
        listed = onnx.load_from_string(GOOD)
        listed.opset_import.add(domain="com.microsoft", version=1)
        weights.check_onnx(listed.SerializeToString())
        listed.opset_import.add(domain="com.example", version=1)
        with self.assertRaisesRegex(weights.Refused, "custom_operator"):
            weights.check_onnx(listed.SerializeToString())

    def test_the_container_knows_the_parts_weights_json_names(self) -> None:
        manifest = json.loads((Path(__file__).parents[1] / "weights.json").read_text())
        self.assertEqual(tuple(manifest), weights.PARTS)

    def test_only_a_whole_plain_onnx_file_of_the_known_hash_and_size_passes(self) -> None:
        function = onnx.load_from_string(GOOD)
        function.functions.add(name="F", domain="")
        cases = {
            "custom_operator": [
                model("com.example"),
                model("com.example", nested=True),
                function.SerializeToString(),
            ],
            "external_data": [model(external=True), model(external=True, nested=True)],
            "not_onnx": [b"", b"\x80\x02}q\x00.", b"PK\x03\x04" + bytes(40), bytes(64)],
            "cut": [GOOD[:-1]],
        }
        for reason, files in cases.items():
            for data in files:
                with (
                    self.subTest(reason=reason, data=data[:8]),
                    self.assertRaises(weights.Refused),
                ):
                    weights.check(data, len(data), digest(data))
        for data, size, want in (
            (GOOD, len(GOOD), digest(b"other")),
            (GOOD[:-1], len(GOOD), digest(GOOD)),
            (GOOD + b"!", len(GOOD), digest(GOOD)),
        ):
            with self.assertRaises(weights.Refused):
                weights.check(data, size, want)
        with (
            patch.object(weights, "MAX_BYTES", len(GOOD) - 1),
            self.assertRaisesRegex(weights.Refused, "size"),
        ):
            weights.check(GOOD, len(GOOD), digest(GOOD))


class HandoverTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.server = Server(("127.0.0.1", 0), "run", self.root)
        thread = Thread(target=self.server.serve_forever)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)
        self.addCleanup(weights.forget)
        weights.forget()

    def put(self, data: bytes, want: str, part: str = "finder", file: str = "a.onnx") -> int:
        request = Request(
            f"http://127.0.0.1:{self.server.server_port}/weights/{want}",
            data,
            {"Authorization": "Bearer run", "X-Hone-Part": part, "X-Hone-File": file},
            method="PUT",
        )
        try:
            with urlopen(request) as response:
                return int(response.status)
        except HTTPError as error:
            return error.code

    def test_a_checked_file_is_ready_and_named_in_the_review(self) -> None:
        for part in ("finder", "puck-b"):
            self.assertIsNone(weights.ready(self.server.root, part))
            self.assertEqual(self.put(GOOD, digest(GOOD), part, f"{part}.onnx"), 204)
            path = weights.ready(self.server.root, part)
            assert path is not None
            self.assertEqual(path, self.server.root / "weights" / f"{part}.onnx")
            self.assertEqual(path.read_bytes(), GOOD)
        self.assertEqual(weights.ran(), {"finder": digest(GOOD), "puck-b": digest(GOOD)})
        self.assertEqual((self.server.size, self.server.staging), (0, set()))

    def test_a_wrong_file_is_not_kept_and_a_changed_one_is_not_given(self) -> None:
        bad = model("com.example")
        for data, want, part, file in (
            (GOOD, digest(b"other"), "finder", "a.onnx"),
            (bad, digest(bad), "finder", "a.onnx"),
            (GOOD, digest(GOOD), "other", "a.onnx"),
            (GOOD, digest(GOOD), "finder", "../a.onnx"),
            (GOOD, digest(GOOD), "finder", "a.pt"),
        ):
            self.assertEqual(self.put(data, want, part, file), 400)
        self.assertEqual(list((self.server.root / "weights").iterdir()), [])
        with patch.object(weights, "MAX_BYTES", len(GOOD) - 1):
            self.assertEqual(self.put(GOOD, digest(GOOD)), 413)
        self.assertEqual(self.put(GOOD, digest(GOOD)), 204)
        (self.server.root / "weights" / "a.onnx").write_bytes(GOOD[:-1])
        self.assertIsNone(weights.ready(self.server.root, "finder"))
        self.assertEqual(weights.ran(), {})

    def test_a_job_points_the_readers_at_the_folder_and_forgets_the_last_run(self) -> None:
        self.put(GOOD, digest(GOOD))
        weights.ready(self.server.root, "finder")
        with patch.dict(os.environ), patch.object(job, "_run", return_value={}):
            job.execute(self.root, {})
            self.assertEqual(os.environ["HONE_MODELS"], str(self.root / "weights"))
        self.assertEqual(weights.ran(), {})


class UploadTests(unittest.TestCase):
    ENV: ClassVar = {
        "HONE_WEIGHTS_ACCOUNT": "0" * 32,
        "HONE_WEIGHTS_KEY_ID": "made-up-id",
        "HONE_WEIGHTS_SECRET": "made-up-secret",
    }

    def run_upload(self, data: bytes, status: int, *more: str) -> tuple[int, str, Any]:
        folder = Path(self.enterContext(TemporaryDirectory()))
        (folder / "m.onnx").write_bytes(data)
        out = io.StringIO()
        with patch.object(upload, "HTTPSConnection") as connection:
            connection.return_value.getresponse.return_value.status = status
            with patch.dict(os.environ, self.ENV), redirect_stdout(out):
                code = upload.main([str(folder / "m.onnx"), *more])
        self.assertNotIn("made-up-secret", out.getvalue())
        return code, out.getvalue(), connection.return_value.request

    def test_it_uploads_under_the_hash_and_only_creates(self) -> None:
        code, out, request = self.run_upload(GOOD, 200)
        self.assertEqual(code, 0)
        self.assertIn(digest(GOOD), out)
        ((method, path, body, headers),) = (call.args for call in request.call_args_list)
        self.assertEqual(
            (method, path, body), ("PUT", f"/sharpen-hone-weights/{digest(GOOD)}", GOOD)
        )
        self.assertEqual(headers["if-none-match"], "*")
        self.assertEqual(headers["x-amz-content-sha256"], digest(GOOD))
        self.assertIn("if-none-match", headers["authorization"])
        self.assertEqual(self.run_upload(GOOD, 412)[0], 1)

    def test_a_check_or_a_wrong_format_sends_nothing(self) -> None:
        for data, more, want in ((GOOD, ("--check",), 0), (b"not a model", (), 1)):
            code, _, request = self.run_upload(data, 200, *more)
            self.assertEqual(code, want)
            request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
