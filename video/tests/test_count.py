"""The count on the open set, on a small drawn set and a tiny network made in the test."""

from __future__ import annotations

import ast
import json
import resource
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stderr
from hashlib import sha256
from http.client import HTTPConnection
from io import StringIO
from pathlib import Path
from threading import Event, Thread
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import cv2 as cv
import numpy as np
import onnxruntime as ort
from processor import count, weights
from processor.server import Server
from tiny_onnx import FLOAT, INT64, field, graph, info, node, opset, subgraph, tensor, whole, wholes
from tiny_onnx import model as onnx_model
from vision.media import VisionError

VIDEO = Path(__file__).parents[1]
sys.path.insert(0, str(VIDEO / "teach"))
import open_set

TOKEN = "a-run"
BOOL = 9
CUTS = 403  # Not a whole number of eights.


def reader(cuts: int = 8, op: str = "Softmax", domain: str | None = None) -> bytes:
    """101 chances from the mean colour of a cut."""
    weights = np.random.default_rng(3).normal(0, 0.04, 3 * 101).astype(np.float32)
    nodes = [
        node("ReduceMean", ["input"], ["m"], wholes("axes", [2, 3]), whole("keepdims", 0)),
        node("MatMul", ["m", "w"], ["s"]),
        node(op, ["s"], ["chance"], domain=domain),
    ]
    body = graph(
        "g",
        nodes,
        [info("input", FLOAT, [cuts, 3, 112, 128])],
        [info("chance", FLOAT, [cuts, 101])],
        [tensor("w", FLOAT, [3, 101], weights.tolist())],
    )
    return onnx_model(body, 8, 17)


def looping(turns: int) -> bytes:
    """A reader with a standard `Loop` of so many turns in front of its `Softmax`."""
    flag = info("c", BOOL, [])
    body = graph(
        "b",
        [node("Identity", ["c"], ["c2"]), node("Add", ["v", "v"], ["v2"])],
        [info("i", INT64, []), flag, info("v", FLOAT, [8, 101])],
        [info("c2", BOOL, []), info("v2", FLOAT, [8, 101])],
    )
    nodes = [
        node("ReduceMean", ["input"], ["m"], wholes("axes", [2, 3]), whole("keepdims", 0)),
        node("MatMul", ["m", "w"], ["s"]),
        node("Loop", ["turns", "", "s"], ["t"], subgraph("body", body)),
        node("Softmax", ["t"], ["chance"]),
    ]
    held = [tensor("w", FLOAT, [3, 101], [0.0] * 303), tensor("turns", INT64, [], [turns])]
    ends = [info("input", FLOAT, [8, 3, 112, 128])], [info("chance", FLOAT, [8, 101])]
    return onnx_model(graph("g", nodes, *ends, held), 8, 17)


def twice() -> bytes:
    """A reader that declares eight answers and gives sixteen."""
    nodes = [
        node("ReduceMean", ["input"], ["m"], wholes("axes", [2, 3]), whole("keepdims", 0)),
        node("MatMul", ["m", "w"], ["s"]),
        node("Concat", ["s", "s"], ["chance"], whole("axis", 0)),
    ]
    held = [tensor("w", FLOAT, [3, 101], [0.0] * 303)]
    ends = [info("input", FLOAT, [8, 3, 112, 128])], [info("chance", FLOAT, [8, 101])]
    return onnx_model(graph("g", nodes, *ends, held), 8, 17)


def drawn(folder: Path) -> None:
    """A set as the teaching saves one. Most numbers are what the network answers."""
    dice = np.random.default_rng(1)
    session = ort.InferenceSession(reader(), providers=["CPUExecutionProvider"])
    saved, numbers = [], []
    for k in range(CUTS):
        picture = np.full((112, 128, 3), dice.integers(0, 256, 3), np.uint8)
        cv.putText(picture, str(k % 99), (30, 80), cv.FONT_HERSHEY_SIMPLEX, 2, (255, 255, 255), 3)
        saved.append(cv.imencode(".jpg", picture)[1].tobytes())
        x = np.repeat(cv.imdecode(np.frombuffer(saved[-1], np.uint8), 1)[None], 8, 0)
        said = session.run(None, {"input": x.transpose(0, 3, 1, 2).astype(np.float32)})[0][0]
        n = int(said[:100].argmax())
        if not k % 23:
            n = (n + 1) % 100
        numbers.append(100 + n if n < 10 else n)
    np.save(folder / "exam.npy", np.frombuffer(b"".join(saved), np.uint8))
    np.save(folder / "exam-at.npy", np.cumsum([0, *map(len, saved)]))
    np.save(folder / "exam-y.npy", np.asarray(numbers, np.int64))


def open_exam(folder: Path, network: bytes, work: Path) -> float:
    """`open_exam` of `teach/parts/numbers.py` itself, its network run from the ONNX file. The
    teaching package needs torch, which the film image does not hold: the code is taken out.
    """
    source = ast.parse((VIDEO / "teach" / "parts" / "numbers.py").read_text())
    wanted = {"Pictures", "certainty", "reach", "open_exam"}
    taken = [
        one
        for one in source.body
        if getattr(one, "name", None) in wanted
        or (isinstance(one, ast.Assign) and "SEEN" in ast.unparse(one.targets[0]))
    ]
    session = ort.InferenceSession(network, providers=["CPUExecutionProvider"])

    def says(_r: Any, _net: Any, pictures: list) -> np.ndarray:
        x = np.zeros((len(pictures) + -len(pictures) % 8, 3, 112, 128), np.float32)
        x[: len(pictures)] = np.stack(pictures).transpose(0, 3, 1, 2)
        out = [session.run(None, {"input": x[i : i + 8]})[0] for i in range(0, len(x), 8)]
        return np.concatenate(out)[: len(pictures)]

    names: dict[str, Any] = {"np": np, "cv": cv, "says": says}
    # The repository's own source, a few names of it.
    exec(compile(ast.Module(taken, []), "numbers.py", "exec"), names)  # noqa: S102
    r = SimpleNamespace(work=work, sets=folder, check=lambda: None, step=lambda *_: None)
    return names["open_exam"](r, None, "test")


class Counting(unittest.TestCase):
    folder: Path
    tar: bytes
    said: dict

    @classmethod
    def setUpClass(cls) -> None:
        held = tempfile.TemporaryDirectory()
        cls.addClassCleanup(held.cleanup)
        cls.folder = Path(held.name)
        drawn(cls.folder)
        cls.said = open_set.make(cls.folder, cls.folder / "open-set.tar")
        cls.tar = (cls.folder / "open-set.tar").read_bytes()

    def setUp(self) -> None:
        held = tempfile.TemporaryDirectory()
        self.addCleanup(held.cleanup)
        self.root = Path(held.name)
        self.server = Server(("127.0.0.1", 0), TOKEN, self.root)
        serving = Thread(target=self.server.serve_forever)
        serving.start()
        self.addCleanup(serving.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def call(self, method: str, path: str, body: bytes = b"", **headers: str) -> tuple[int, Any]:
        connection = HTTPConnection(*self.server.server_address, timeout=30)
        headers |= {"Authorization": f"Bearer {TOKEN}", "Content-Length": str(len(body))}
        connection.request(method, path, body or None, headers)
        reply = connection.getresponse()
        data = reply.read()
        connection.close()
        return reply.status, json.loads(data) if data else None

    def network(self, data: bytes) -> tuple[int, Any]:
        headers = {"X-Hone-Part": "numbers", "X-Hone-File": "numbers-reader.onnx"}
        return self.call("PUT", f"/weights/{sha256(data).hexdigest()}", data, **headers)

    def set_(self, data: bytes, sha: str | None = None) -> tuple[int, Any]:
        return self.call("PUT", f"/count/set/{sha or sha256(data).hexdigest()}", data)

    def order(self, net: bytes, held: bytes, cuts: int = CUTS, **other: Any) -> tuple[int, Any]:
        named = {"sha256": sha256(net).hexdigest(), "bytes": len(net)}
        file = {"sha256": sha256(held).hexdigest(), "bytes": len(held), "cuts": cuts}
        body = {"network": named | other.get("network", {}), "set": file | other.get("set", {})}
        return self.call("POST", "/count", json.dumps(body).encode())

    def counted(self) -> dict:
        end = time.monotonic() + 60
        with redirect_stderr(StringIO()):
            while (status := self.call("GET", "/status")[1])["state"] == "working":
                self.assertLess(time.monotonic(), end)
                time.sleep(0.02)
            self.server.worker.join()
        return status

    def test_the_tar_is_the_same_every_time(self) -> None:
        for name in open_set.ARRAYS:
            (self.folder / name).touch()
        again = open_set.make(self.folder, self.root / "again.tar")
        self.assertEqual(again, self.said)
        self.assertEqual((self.root / "again.tar").read_bytes(), self.tar)
        self.assertEqual((again["bytes"], again["cuts"]), (len(self.tar), CUTS))
        self.assertEqual(again["sha256"], sha256(self.tar).hexdigest())

    def test_the_share_is_that_of_the_teaching(self) -> None:
        wanted = open_exam(self.folder, reader(), self.root)
        self.assertTrue(0 < wanted < 100, wanted)
        self.assertEqual(self.network(reader())[0], 204)
        self.assertEqual(self.set_(self.tar)[0], 204)
        self.assertEqual(self.order(reader(), self.tar), (202, None))
        self.assertEqual(self.counted(), {"state": "done", "share": wanted, "cuts": CUTS})
        self.assertEqual(self.order(reader(), self.tar)[0], 202)
        self.assertEqual(self.order(reader(), self.tar, cuts=CUTS - 1)[0], 409)
        self.assertEqual(self.call("POST", "/run", b"{}")[0], 409)
        self.assertEqual([p.name for p in self.root.glob("count*")], [])

    def test_a_broken_file_leaves_nothing(self) -> None:
        self.assertEqual(self.set_(self.tar, "0" * 64), (400, {"error": "hash"}))
        self.assertEqual([p.name for p in self.root.glob("count*")], [])
        # A good one, and then one that is cut off: the good one is gone too.
        self.assertEqual(self.set_(self.tar)[0], 204)
        self.assertEqual(self.set_(self.tar[:999], sha256(self.tar).hexdigest())[0], 400)
        self.assertEqual([p.name for p in self.root.glob("count*")], [])
        self.network(reader())
        self.assertEqual(self.order(reader(), self.tar), (400, {"error": "set"}))
        self.assertEqual(self.call("GET", "/status")[1]["state"], "empty")

    def test_a_set_past_its_size_is_not_taken(self) -> None:
        connection = HTTPConnection(*self.server.server_address, timeout=30)
        connection.putrequest("PUT", f"/count/set/{'0' * 64}")
        connection.putheader("Authorization", f"Bearer {TOKEN}")
        connection.putheader("Content-Length", str(count.SET_BYTES + 1))
        connection.endheaders()
        self.assertEqual(connection.getresponse().status, 413)
        connection.close()

    def test_an_order_that_names_another_file_is_refused(self) -> None:
        self.network(reader())
        self.set_(self.tar)
        for part, other in (
            ("network", {"sha256": "0" * 64}),
            ("network", {"bytes": len(reader()) + 1}),
            ("set", {"sha256": "0" * 64}),
            ("set", {"bytes": len(self.tar) + 1}),
        ):
            with self.subTest(part=part, other=other):
                got = self.order(reader(), self.tar, **{part: other})
                self.assertEqual(got, (400, {"error": part}))
        self.assertEqual(self.order(reader(), self.tar, cuts=0), (400, {"error": "order"}))
        self.assertEqual(self.call("GET", "/status")[1]["state"], "empty")

    def test_a_network_of_another_shape_or_operators_is_refused(self) -> None:
        self.set_(self.tar)
        for data, why in (
            (reader(cuts=4), "shape"),
            (reader(domain="com.microsoft"), "custom_operator"),
            (reader() + opset("mine", 1), "custom_operator"),
        ):
            with self.subTest(why=why):
                self.assertEqual(self.network(data), (400, {"error": why}))
                self.assertEqual(self.order(data, self.tar), (400, {"error": "network"}))

    def test_a_network_with_a_loop_or_a_huge_tensor_is_not_taken(self) -> None:
        # A real one: the runtime runs it, as many turns as it says.
        session = ort.InferenceSession(looping(3), providers=["CPUExecutionProvider"])
        x = np.zeros((8, 3, 112, 128), np.float32)
        self.assertEqual(session.run(None, {"input": x})[0].shape, (8, 101))
        huge = tensor("h", FLOAT, [1 << 20, 1 << 20], [])
        for data, why in (
            (looping(1 << 62), "operator"),
            (reader(op="Tile"), "operator"),
            (reader() + field(7, field(5, huge)), "size"),
        ):
            with self.subTest(why=why):
                self.assertEqual(self.network(data), (400, {"error": why}))
        for part in weights.PARTS:
            if not weights.is_board(part):
                with self.assertRaisesRegex(weights.Refused, "operator"):
                    data = looping(3)
                    weights.check(data, len(data), sha256(data).hexdigest(), part)

    def endless(self) -> count.Cuts:
        return count.opened(self.folder / "open-set.tar", CUTS)

    def test_a_count_that_never_ends_is_stopped_at_its_deadline_and_on_closing(self) -> None:
        # Before the app gives up (`answerWait`, 20 minutes), with time to ask for the status.
        self.assertLess(count._DEADLINE + count._GRACE, 19 * 60)
        for deadline, closing in ((0.3, lambda: False), (60.0, lambda: True)):
            with (
                self.subTest(deadline=deadline),
                patch.object(count, "_DEADLINE", deadline),
                patch.object(count.os, "_exit") as ends,
                self.assertRaisesRegex(VisionError, "stopped"),
            ):
                count.share(looping(1 << 62), self.endless(), closing)
            ends.assert_not_called()

    def test_a_step_that_cannot_be_broken_off_ends_the_process(self) -> None:
        ended = Event()
        with (
            patch.object(count, "_DEADLINE", 0.1),
            patch.object(count, "_GRACE", 0.1),
            patch.object(count.os, "_exit", lambda code: ended.set()),
            redirect_stderr(StringIO()),
            count._watched(lambda: False, lambda: None),
        ):
            self.assertTrue(ended.wait(30))

    def test_on_linux_the_count_has_a_memory_limit(self) -> None:
        none = resource.RLIM_INFINITY
        with (
            patch.object(count.sys, "platform", "linux"),
            patch.object(count, "_size", lambda: 1000),
            patch.object(resource, "getrlimit", lambda _: (none, none)),
            patch.object(resource, "setrlimit") as limit,
        ):
            count.share(reader(), self.endless())
        self.assertEqual(
            [c.args[1] for c in limit.call_args_list], [(1000 + count._ROOM, none), (none, none)]
        )

    def test_equal_certainties_earn_nothing_for_their_order(self) -> None:
        right = np.arange(100) < 50
        self.assertEqual(count.reach(np.ones(100), right), 0.0)
        self.assertEqual(count.reach(np.ones(100), np.arange(100) >= 4), 1.0)

    def test_a_set_or_network_that_cannot_be_counted_gives_one_word(self) -> None:
        unsure = twice()
        broken = self.tar[: len(self.tar) // 2]
        for network, held, cuts, code in (
            (reader(), self.tar, CUTS + 1, "cuts"),
            (reader(), broken, CUTS, "invalid_set"),
            (unsure, self.tar, CUTS, "failed"),
        ):
            with self.subTest(code=code):
                self.setUp()
                self.assertEqual(self.network(network)[0], 204)
                self.assertEqual(self.set_(held)[0], 204)
                self.assertEqual(self.order(network, held, cuts=cuts)[0], 202)
                self.assertEqual(self.counted(), {"state": "failed", "code": code})
                self.assertEqual([p.name for p in self.root.glob("count*")], [])


if __name__ == "__main__":
    unittest.main()
