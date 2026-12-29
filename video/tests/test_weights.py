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
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from places import said
from processor import job, weights
from processor.server import Server
from test_board import _stored
from tiny_onnx import (
    FLOAT,
    external_floats,
    field,
    function,
    graph,
    info,
    node,
    opset,
    raw_floats,
    subgraph,
)
from tiny_onnx import model as onnx_model
from vision import chip, formcheck

sys.path.insert(0, str(Path(__file__).parents[1] / "lab" / "weights"))
import upload


def model(domain: str = "", external: bool = False, nested: bool = False) -> bytes:
    held = external_floats("w", 2, "beside.bin") if external else raw_floats("w", [1.0, 1.0])
    inside = node("Add", ["x", "w"], ["y"], domain=domain)
    x, y = (info(n, FLOAT, [2]) for n in "xy")
    body = graph("g", [inside], [x], [y], [held])
    if nested:
        branches = subgraph("else_branch", body), subgraph("then_branch", body)
        body = graph("o", [node("If", ["x"], ["y"], *branches)], [x], [y])
    return onnx_model(body, 14, 29)


GOOD = model()


def network(given: list, gives: list) -> bytes:
    """A network with these inputs and outputs, which does nothing."""

    def side(named: list) -> list:
        return [info(name, FLOAT, list(dims)) for name, dims in named]

    nodes = [node("Identity", [given[0][0]], [gives[0][0]])]
    return onnx_model(graph("cuts", nodes, side(given), side(gives)), 8, 17)


def digest(data: bytes) -> str:
    return sha256(data).hexdigest()


CUTS = network([("input", (8, 3, 112, 128))], [("chance", (8, 101))])


class CheckTests(unittest.TestCase):
    def test_a_plain_model_passes_also_with_sets_it_never_uses(self) -> None:
        weights.check(GOOD, len(GOOD), digest(GOOD), "finder")
        listed = GOOD + opset("com.microsoft", 1)
        weights.check_onnx(listed)
        with self.assertRaisesRegex(weights.Refused, "custom_operator"):
            weights.check_onnx(listed + opset("com.example", 1))

    def test_a_field_number_the_runtime_would_read_differently_is_refused(self) -> None:
        # A function of the file's own, then a tensor kept beside it, both under a long key.
        long = 1 << 29
        hidden = GOOD + field(25 + long, field(1, b"F"))
        beside = GOOD + field(7, field(5, field(13 + long, b"")))
        for data in (hidden, beside):
            with self.assertRaisesRegex(weights.Refused, "not_onnx"):
                weights.check_onnx(data)

    def test_a_file_with_the_mark_of_the_runtimes_own_form_is_refused(self) -> None:
        # The version, then a number of eight bytes that holds the mark: still a plain model.
        marked = b"\x08\x01\x19\x00ORTM\x00\x00\x00" + GOOD
        for data in (marked, GOOD[:4] + b"ORTM" + GOOD[8:]):
            with self.assertRaisesRegex(weights.Refused, "not_onnx"):
                weights.check_onnx(data)
        weights.check_onnx(marked.replace(b"ORTM", b"ORTN"))

    def test_the_container_knows_the_parts_weights_json_names(self) -> None:
        manifest = json.loads((Path(__file__).parents[1] / "weights.json").read_text())
        self.assertEqual(tuple(manifest), weights.PARTS)

    def test_only_a_whole_plain_onnx_file_of_the_known_hash_and_size_passes(self) -> None:
        cases = {
            "custom_operator": [
                model("com.example"),
                model("com.example", nested=True),
                GOOD + function("F", ""),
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
                    weights.check(data, len(data), digest(data), "finder")
        for data, size, want in (
            (GOOD, len(GOOD), digest(b"other")),
            (GOOD[:-1], len(GOOD), digest(GOOD)),
            (GOOD + b"!", len(GOOD), digest(GOOD)),
        ):
            with self.assertRaises(weights.Refused):
                weights.check(data, size, want, "finder")
        with (
            patch.object(weights, "MAX_BYTES", len(GOOD) - 1),
            self.assertRaisesRegex(weights.Refused, "size"),
        ):
            weights.check(GOOD, len(GOOD), digest(GOOD), "finder")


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

    def put(
        self, data: bytes, want: str, part: str = "finder", file: str = "a.onnx", of: str = ""
    ) -> int:
        headers = {"Authorization": "Bearer run", "X-Hone-Part": part, "X-Hone-File": file}
        request = Request(
            f"http://127.0.0.1:{self.server.server_port}/weights/{want}",
            data,
            headers | ({"X-Hone-Of": of} if of else {}),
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
            found = weights.ready(self.server.root, part)
            assert found is not None
            self.assertEqual(found, (GOOD, digest(GOOD)))
            # Ready is not yet used.
            self.assertNotIn(part, weights.ran())
            weights.opened(part, found.sha)
            weights.opened(part, None)
        self.assertEqual(weights.ran(), {"finder": digest(GOOD), "puck-b": digest(GOOD)})
        self.assertEqual((self.server.size, self.server.staging), (0, set()))

    def test_a_cut_body_and_a_full_disk_are_not_the_files_fault(self) -> None:
        def take(sent: bytes) -> tuple[int, str | None]:
            return weights.take(
                self.server.root, io.BytesIO(sent), len(GOOD), digest(GOOD), "finder", "a.onnx"
            )

        self.assertEqual(take(GOOD[:-1]), (503, "cut"))
        with patch.object(Path, "write_bytes", side_effect=OSError(28, "full")):
            self.assertEqual(take(GOOD), (500, "disk"))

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

    def test_a_rinks_board_is_taken_as_a_board_and_never_as_a_network(self) -> None:
        good, name = _stored("segment"), "board-kent"
        for data, part, file in (
            (good, "finder", "a.npz"),
            (good, "finder", "a.onnx"),
            (good, name, "a.onnx"),
            (GOOD, name, "a.npz"),
            (good[:-9], name, "a.npz"),
        ):
            self.assertEqual(self.put(data, digest(data), part, file), 400)
        self.assertEqual(self.put(good, digest(good), name, "a.npz"), 204)
        self.assertEqual(weights.ready(self.server.root, name), (good, digest(good)))

    def test_weights_json_names_the_chips_forms(self) -> None:
        manifest = json.loads(weights._MANIFEST.read_text())
        listed = {
            name
            for name, part in manifest.items()
            for version in part["versions"].values()
            if "chip" in version
        }
        self.assertEqual(listed, set(chip._FORMS))

    def test_a_form_is_taken_by_its_listed_hash_and_only_where_there_is_a_chip(self) -> None:
        data, folder = b"a compiled form", self.server.root / "weights"
        want, other = digest(data), digest(b"!" + data)
        parts = {"ink": {"versions": {"onnx": {"chip": {"sha256": want, "bytes": len(data)}}}}}
        manifest = self.server.root / "weights.json"
        manifest.write_text(json.dumps({**parts, "finder": {"versions": {"onnx": {}}}}))
        self.enterContext(patch.object(weights, "_MANIFEST", manifest))
        file = f"{want}.coreml"
        with patch.object(chip, "HERE", False):
            self.assertEqual(self.put(data, want, "ink", file), 400)
        self.assertFalse(folder.exists())
        with patch.object(chip, "HERE", True):
            for body, sha, part, name in (
                (b"b" + data[1:], want, "ink", file),
                (data + b"!", want, "ink", file),
                (data, other, "ink", f"{other}.coreml"),
                (data, want, "ink", f"{other}.coreml"),
                (data, want, "finder", file),
                (data, want, "other", file),
            ):
                self.assertEqual(self.put(body, sha, part, name), 400)
            self.assertEqual(list(folder.iterdir()), [])
            self.assertEqual(self.put(data, want, "ink", file), 204)
        self.assertEqual(sorted(f.name for f in folder.iterdir()), [file, "ink.onnx.form.json"])
        self.assertEqual((folder / file).read_bytes(), data)
        self.assertEqual(weights.form_of(folder, "ink", "onnx"), (want, len(data)))

    def test_only_the_shape_the_program_feeds_is_taken_for_a_part_the_store_may_change(
        self,
    ) -> None:
        judge = network(
            [(n, ("looks", 12)) for n in ("x", "y", "s")] + [("z", ("looks", 12, 13))],
            [("chance", ("looks", 12))],
        )
        for data, name in ((CUTS, "numbers"), (judge, "puck-judge")):
            self.assertEqual(self.put(data, digest(data), name), 204)
            self.assertIsNotNone(weights.ready(self.server.root, name))
        for data, name in (
            (CUTS, "puck-judge"),
            (judge, "numbers"),
            (network([("input", (4, 3, 112, 128))], [("chance", (8, 101))]), "numbers"),
            (network([("input", ("n", 3, 112, 128))], [("chance", (8, 101))]), "numbers"),
            (network([("input", (8, 3, 112, 128))], [("chance", (8, 100))]), "numbers"),
            (GOOD, "numbers"),
        ):
            with self.subTest(name=name, data=digest(data)):
                self.assertEqual(self.put(data, digest(data), name), 400)

    def test_a_new_form_is_of_the_network_named_with_it_and_tried_before_it_is_kept(
        self,
    ) -> None:
        data, folder = b"a compiled form", self.server.root / "weights"
        file, want, of = f"{digest(data)}.coreml", digest(data), digest(CUTS)
        check = self.enterContext(patch.object(formcheck, "check"))
        with patch.object(chip, "HERE", True):
            # Without its network's hash, or before that network is here.
            self.assertEqual(self.put(data, want, "numbers", file), 400)
            self.assertEqual(self.put(data, want, "numbers", file, of), 400)
            self.assertEqual(self.put(CUTS, of, "numbers"), 204)
            self.assertEqual(self.put(data, want, "numbers", file, "0" * 64), 400)
            check.side_effect = formcheck.Unfit("answers differ")
            self.assertEqual(self.put(data, want, "numbers", file, of), 400)
            self.assertIsNone(weights.form_of(folder, "numbers", of))
            # A hang or a chip that opens nothing is no verdict on the form.
            for error in (TimeoutError(), chip._Failed()):
                check.side_effect = error
                self.assertEqual(self.put(data, want, "numbers", file, of), 503)
                self.assertIsNone(weights.form_of(folder, "numbers", of))
                self.assertEqual(list(folder.glob("*.part")), [])
            # The job reads on, and its head says so: what the store orders a new form from.
            chip.forget()
            with patch.dict(os.environ, {"HONE_MODELS": str(folder)}):
                self.assertEqual(chip.net("numbers", of, lambda: "processors"), "processors")
                self.assertEqual(chip.ran({"numbers": of}), {"numbers": False})
            chip.forget()
            check.side_effect = None
            self.assertEqual(self.put(data, want, "numbers", file, of), 204)
        check.assert_called_with(CUTS, data)
        self.assertEqual(weights.form_of(folder, "numbers", of), (want, len(data)))
        self.assertIsNone(weights.form_of(folder, "numbers", digest(GOOD)))
        with patch.dict(os.environ, {"HONE_MODELS": str(folder)}):
            self.assertEqual(weights.part(of), "numbers")

    def test_the_head_tells_ran_failed_and_nothing_to_read_apart(self) -> None:
        self.put(CUTS, digest(CUTS), "numbers")
        with patch.dict(os.environ, {"HONE_MODELS": str(self.server.root / "weights")}):
            self.assertEqual(weights.nets(True), {"numbers": "nothing"})
            weights.failed("numbers")
            self.assertEqual(weights.nets(True), {"numbers": "failed"})
            weights.forget()
            weights.opened("numbers", digest(CUTS))
            weights.opened("puck-judge", "ab" * 32)
            ran = {"numbers": digest(CUTS), "puck-judge": "ab" * 32}
            self.assertEqual(weights.nets(True), ran)
            # Opened, but the record has no puck: it did not run.
            self.assertEqual(weights.nets(False), {"numbers": digest(CUTS)})

    def test_a_job_points_the_readers_at_the_folder_and_forgets_the_last_run(self) -> None:
        self.put(GOOD, digest(GOOD))
        weights.opened("finder", digest(GOOD))
        with patch.dict(os.environ), patch.object(job, "_run", return_value={}):
            job.execute(self.root, {})
            self.assertEqual(os.environ["HONE_MODELS"], str(self.root / "weights"))
        self.assertEqual(weights.ran(), {})

    def test_a_part_that_was_dropped_is_not_named_and_neither_is_its_other_name(self) -> None:
        self.addCleanup(weights.forget)
        weights.forget()
        for part, sha in (("finder-wide", "cd"), ("finder", "cd"), ("ink", "ef")):
            weights.opened(part, sha)
        weights.dropped("finder-wide")
        self.assertEqual(weights.ran(), {"ink": "ef"})
        # The usual one looked too, under its own name.
        weights.opened("finder-wide", "cd")
        weights.opened("finder", "ab")
        weights.dropped("finder-wide")
        self.assertEqual(weights.ran(), {"ink": "ef", "finder": "ab"})

    def test_every_part_is_known_by_its_file_and_a_strange_file_is_not_named(self) -> None:
        manifest = json.loads(weights._MANIFEST.read_bytes())
        for name, note in manifest.items():
            self.assertEqual(weights.part(note["live"]), name)
            if not weights.is_board(name):
                self.assertIn(f"network_off_chip {name}", said.WORDS)
        self.assertEqual(weights.part("puck-b"), "puck-b")
        self.assertEqual(weights.part("ab" * 32), "other")


class CheckCommandTests(unittest.TestCase):
    def run_check(self, data: bytes) -> tuple[int, str]:
        folder = Path(self.enterContext(TemporaryDirectory()))
        (folder / "m.onnx").write_bytes(data)
        out = io.StringIO()
        with redirect_stdout(out):
            code = upload.main([str(folder / "m.onnx"), "--check"])
        return code, out.getvalue()

    def test_it_prints_the_form_hash_and_size_or_refuses(self) -> None:
        self.assertEqual(
            self.run_check(GOOD), (0, f"onnx\nsha256 {digest(GOOD)}\nbytes {len(GOOD)}\n")
        )
        self.assertEqual(self.run_check(b"not a model")[0], 1)


if __name__ == "__main__":
    unittest.main()
