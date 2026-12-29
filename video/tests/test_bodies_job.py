"""The bodies' job from start to end on drawn film, with the runner's calls played here."""

from __future__ import annotations

import io
import json
import os
import tempfile
import time
import unittest
from contextlib import redirect_stderr
from dataclasses import replace
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from typing import Any
from unittest.mock import patch

import numpy as np
from processor import bodies, contract
from processor.server import Server
from record_made_up import made_up
from test_bodies_make import CLOSED, RINK, USE, looks_at, places, points_at
from test_bodies_read import StandIn, drawn, network, on_chip, ticks
from vision import chip, detection
from vision.record.bodies.join import kept
from vision.record.bodies.make import _MOST, Bodies
from vision.record.form import MAX_MINUTES, PARTS, check_parts, pack, unpack
from vision.rinks import maps

HEAD, RECORD = made_up()
CALLS = json.loads((Path(__file__).parents[2] / "test/fixtures/bodies/calls.json").read_bytes())
LIMITS = CALLS["limits"]
TOKEN = "a-run"


class Drawn(Bodies):
    """The drawn rink, and at the end what a network without a fault would have read, if it read any."""

    def __init__(self, *args: Any, **more: Any) -> None:
        super().__init__(*args, known=[RINK], use=USE, **more)

    def finish(self):
        for ident, (first, kind, spots) in places().items():
            if self.looks and ident in self.kinds:
                way = np.unwrap(np.arctan2(*np.gradient(spots, axis=0).T[::-1]))
                points = points_at(spots, way, kind)
                said = looks_at(ident, first, points, spots, way, self.camera)
                self.looks[ident] = [kept(look) for look in said]
        return super().finish()


def order(**other: Any) -> dict[str, Any]:
    pieces = [{"n": n, "start": 2.0 * n, "seconds": 2.0} for n in (0, 1, 3)]
    return {"head": HEAD, "pieces": pieces, "closed": [CLOSED]} | other


class Spans(unittest.TestCase):
    def test_a_span_comes_with_a_lens_and_within_a_half_round(self) -> None:
        lens = [0, 20, 0]
        contract.bodies_order(order(lens=lens, view=[180, 45]))
        for other in (
            {"view": [180, 45]},
            {"lens": lens, "view": [181, 45]},
            {"lens": lens, "view": [180, 0]},
            {"lens": lens, "view": [180]},
        ):
            with self.subTest(other=other), self.assertRaises(contract.JobError):
                contract.bodies_order(order(**other))

    def test_a_map_drawn_from_a_film_comes_along(self) -> None:
        self.assertEqual(contract.bodies_order(order(rink="{}")).rink, "{}")
        for rink in (1, "x" * (contract.RINK_BYTES + 1)):
            with self.assertRaises(contract.JobError):
                contract.bodies_order(order(rink=rink))


class Job(unittest.TestCase):
    film: bytes

    @classmethod
    def setUpClass(cls) -> None:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "0.mp4"
            drawn(path)
            cls.film = path.read_bytes()

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.log = io.StringIO()
        for one in (
            redirect_stderr(self.log),
            patch.object(bodies, "Bodies", Drawn),
            patch.object(chip, "HERE", False),
            patch.dict(os.environ),
        ):
            one.__enter__()
            self.addCleanup(one.__exit__, None, None, None)
        self.root = Path(folder.name)
        self.server = Server(("127.0.0.1", 0), TOKEN, self.root)
        self.thread = Thread(target=self.server.serve_forever)
        self.thread.start()
        self.addCleanup(self.stop)

    def stop(self) -> None:
        if self.thread.is_alive():
            self.server.shutdown()
            self.thread.join()
            self.server.server_close()

    def call(
        self,
        method: str,
        path: str,
        body: bytes = b"",
        headers: dict[str, str] | None = None,
        size: int | None = None,
    ) -> tuple[int, bytes]:
        connection = HTTPConnection(*self.server.server_address, timeout=30)
        try:
            connection.putrequest(method, path)
            connection.putheader("Authorization", f"Bearer {TOKEN}")
            for name, value in (headers or {}).items():
                connection.putheader(name, value)
            if method != "GET":
                connection.putheader("Content-Length", str(len(body) if size is None else size))
            connection.endheaders(body)
            if size is not None and body:
                connection.sock.shutdown(1)  # The upload breaks off.
            answer = connection.getresponse()
            self.program = answer.headers[CALLS["program"]]
            return answer.status, answer.read()
        finally:
            connection.close()

    def put(self, path: str, body: bytes) -> int:
        return self.call("PUT", path, body)[0]

    def post(self, data: Any) -> int:
        return self.call("POST", CALLS["paths"]["order"], json.dumps(data).encode())[0]

    def status(self) -> dict[str, Any]:
        code, data = self.call("GET", CALLS["paths"]["status"])
        self.assertEqual(code, 200)
        said = json.loads(data)
        self.assertIn(said["state"], CALLS["states"])
        return said

    def when(self, *states: str) -> dict[str, Any]:
        for _ in range(3000):
            said = self.status()
            if said["state"] in states:
                return said
            time.sleep(0.02)
        self.fail(f"never {states}")

    def weights(self, digest: str | None = None) -> int:
        model = network()
        headers = {"X-Hone-Part": "bodies", "X-Hone-File": "tiny.onnx"}
        path = CALLS["paths"]["weights"].format(sha=digest or model.sha)
        return self.call("PUT", path, model.data, headers)[0]

    def record(self, **other: bytes) -> None:
        files = {("paths", 0): pack(RECORD["paths"][0])}
        files |= {("places", n): pack(value) for n, value in RECORD["places"].items()}
        for (part, n), data in files.items():
            path = CALLS["paths"]["record"].format(part=part, n=n)
            self.assertEqual(self.put(path, other.get(part, data)), 204)

    def begin(self) -> None:
        self.assertEqual(self.weights(), 204)
        self.record()
        self.assertEqual(self.post(order()), 202)

    def piece(self, n: int, film: bytes | None = None, boxes: bytes | None = None) -> None:
        self.assertEqual(self.put(f"/map/{n}", boxes or ticks((3, CLOSED))), 204)
        self.assertEqual(self.put(f"/film/{n}", film or self.film), 204)

    def ended(self, word: str) -> None:
        self.assertEqual(self.when("failed", "done"), {"state": "failed", "code": word})
        self.assertIn(word, CALLS["words"])
        self.assertEqual(self.call("GET", "/record/body/0")[0], 404)
        self.assertEqual(list(self.root.glob("bodies*.mp4")), [])

    def test_the_map_of_the_order_is_one_the_bodies_are_built_with(self) -> None:
        found = replace(maps()[0], sheet_id="found-0123456789ab")
        given: list = []

        def recorded(*args: Any, drawn: Any = ()) -> Drawn:
            given.extend(drawn)
            return Drawn(*args)

        with patch.object(bodies, "Bodies", recorded):
            self.assertEqual(self.weights(), 204)
            self.record()
            self.assertEqual(self.post(order(rink=found.write())), 202)
            self.when("film")
        self.assertEqual([rink.sheet_id for rink in given], [found.sheet_id])

    def test_the_whole_job(self) -> None:
        self.assertEqual(self.status()["state"], "empty")
        self.begin()
        self.assertEqual(self.post(order()), 202)  # Its answer was lost.
        self.assertEqual(self.put("/record/paths/0", b"late"), 409)
        self.assertEqual(self.weights(), 409)
        self.assertEqual(self.call("POST", "/run", b'{"kind":"game"}')[0], 409)
        for n in (0, 1, 3):
            self.assertEqual(self.when("film"), {"state": "film", "next": n})
            # The piece before is gone before this one is asked for.
            self.assertFalse((self.root / "bodies.mp4").exists())
            self.assertEqual(self.put(f"/film/{n}", self.film), 409)  # No map yet.
            self.assertEqual(self.put("/map/2", b"[]"), 409)
            self.assertEqual(self.put("/film/2", self.film), 409)
            self.assertEqual(self.put(f"/map/{n}", b"[]"), 204)  # Sent again below.
            self.piece(n)
        made = self.when("done", "failed")["body"]
        self.assertEqual(sorted(made), sorted(CALLS["made"]["keys"]))
        for key in ("of", "from"):
            self.assertEqual(sorted(made[key]), CALLS["made"][key])
        head = {**HEAD, "parts": {**HEAD["parts"], "body": made}}
        files = {}
        for n in range(made["files"]):
            code, data = self.call("GET", CALLS["paths"]["file"].format(n=n))
            self.assertEqual(code, 200)
            files[n] = unpack("body", data, head)
        check_parts({**RECORD_PARTS, "body": files}, head)
        seen = {row["id"] for one in files.values() for row in one["rows"]}
        self.assertTrue(seen)
        self.assertNotIn(CLOSED, seen)
        self.assertEqual(self.call("GET", f"/record/body/{made['files']}")[0], 404)
        self.assertEqual(self.call("GET", "/record/paths/0")[0], 404)
        self.assertFalse((self.root / "bodies.mp4").exists())
        self.stop()
        self.assertRegex(
            self.log.getvalue(),
            r"\Abodies_done pieces=3 skipped=0 looks=30 files=\d+ off_chip=0 seconds=\d+\n\Z",
        )

    def test_on_the_chip_a_few_pieces_are_taken_before_the_first_is_done(self) -> None:
        standing = StandIn()
        on_chip(self, standing, self.root / "weights")
        self.enterContext(patch.object(detection, "_asked", set()))
        self.begin()
        for n in (0, 1, 3):
            self.assertEqual(self.when("film"), {"state": "film", "next": n})
            self.piece(n, film=self.film[:3000] if n == 1 else None)
        self.assertEqual(self.when("done", "failed")["state"], "done")
        self.assertEqual(list(self.root.glob("bodies*.mp4")), [])
        self.assertGreater(len(standing.sizes), 1)
        self.stop()
        self.assertIn(" off_chip=0 ", self.log.getvalue())
        self.assertIn("finder_not_needed\n", self.log.getvalue())

    def test_a_job_that_is_stopped_ends(self) -> None:
        self.begin()
        self.when("film")
        self.piece(0)
        self.assertEqual(self.when("film")["state"], "film")
        self.stop()
        self.assertEqual(self.server.status, {"state": "failed", "code": "stopped"})
        self.assertFalse((self.root / "bodies.mp4").exists())
        self.assertRegex(self.log.getvalue(), r"\Abodies_failed stopped seconds=\d+\n\Z")

    def test_every_start_of_the_program_has_a_mark_of_its_own(self) -> None:
        self.status()
        first = self.program
        self.record()
        self.assertEqual(self.program, first)
        self.stop()
        with tempfile.TemporaryDirectory() as folder:
            self.server = Server(("127.0.0.1", 0), TOKEN, Path(folder))
            self.thread = Thread(target=self.server.serve_forever)
            self.thread.start()
            self.assertEqual(self.status()["state"], "empty")
            self.stop()
        self.assertRegex(first, r"\A[0-9a-f]{16}\Z")
        self.assertNotEqual(self.program, first)

    def test_a_piece_that_never_comes(self) -> None:
        with patch.object(bodies, "PIECE_WAIT", 0.2):
            self.begin()
            self.ended("no_piece")
        self.assertEqual(self.put("/map/0", b"[]"), 409)

    def test_a_piece_that_breaks_off_is_asked_for_again(self) -> None:
        self.begin()
        self.when("film")
        self.assertEqual(self.put("/map/0", ticks((3,))), 204)
        cut_off = self.call("PUT", "/film/0", self.film[:100], size=len(self.film))
        self.assertEqual(cut_off[0], 400)
        self.assertFalse((self.root / "bodies.mp4").exists())
        self.assertEqual(self.status(), {"state": "film", "next": 0})
        self.assertEqual(self.put("/film/0", self.film), 204)
        self.assertEqual(self.when("film"), {"state": "film", "next": 1})

    def test_broken_pieces_are_skipped_and_counted(self) -> None:
        self.begin()
        for n, broken in ((0, {"film": self.film[:3000]}), (1, {"boxes": b"{}"}), (3, {})):
            self.assertEqual(self.when("film"), {"state": "film", "next": n})
            self.piece(n, **broken)
        self.assertEqual(self.when("done", "failed")["state"], "done")
        self.stop()
        self.assertRegex(
            self.log.getvalue(),
            r"\Abodies_done pieces=3 skipped=2 looks=10 files=\d+ off_chip=0 seconds=\d+\n\Z",
        )

    def test_a_game_of_broken_pieces_only(self) -> None:
        self.begin()
        for n in (0, 1, 3):
            self.assertEqual(self.when("film"), {"state": "film", "next": n})
            self.piece(n, film=self.film[:3000])
        self.ended("no_bodies")

    def test_wrong_weights(self) -> None:
        self.assertEqual(self.weights("0" * 64), 400)
        self.record()
        self.assertEqual(self.post(order()), 202)
        self.ended("invalid_model")

    def test_a_record_that_is_not_there(self) -> None:
        self.assertEqual(self.weights(), 204)
        self.assertEqual(self.post(order()), 202)
        self.ended("no_record")

    def test_a_record_out_of_form(self) -> None:
        self.assertEqual(self.weights(), 204)
        self.record(places=pack({"v": 1, "rows": "none"}))
        self.assertEqual(self.post(order()), 202)
        self.ended("invalid_record")

    def test_sizes_beyond_every_limit(self) -> None:
        over = [
            ("PUT", "/record/paths/0", LIMITS["recordBytes"]["paths"]),
            ("PUT", "/record/places/0", LIMITS["recordBytes"]["places"]),
            ("PUT", "/map/0", LIMITS["mapBytes"]),
            ("PUT", "/film/0", LIMITS["filmBytes"]),
            ("POST", "/bodies", LIMITS["orderBytes"]),
        ]
        for method, path, most in over:
            self.assertEqual(self.call(method, path, size=most + 1)[0], 413, path)
        for path in ("/record/paths/1", f"/record/places/{LIMITS['minutes']}", "/record/body/0"):
            self.assertEqual(self.call("PUT", path, b"x")[0], 404, path)
        piece = {"n": 0, "start": 0, "seconds": 2}
        for bad in (
            order(more=1),
            order(pieces=[]),
            order(pieces=[piece, piece]),
            order(pieces=[piece | {"n": LIMITS["pieces"]}]),
            order(pieces=[piece | {"seconds": LIMITS["pieceSeconds"] + 1}]),
            order(pieces=[piece | {"start": LIMITS["seconds"] + 1}]),
            order(closed=[-1]),
            order(closed=[1] * 20_001),
            order(head={}),
        ):
            self.assertEqual(self.post(bad), 400)
        self.assertEqual(self.status()["state"], "empty")


class Shared(unittest.TestCase):
    def test_both_sides_have_the_same_limits(self) -> None:
        self.assertEqual(
            LIMITS,
            {
                "orderBytes": contract.ORDER_BYTES,
                "filmBytes": contract.FILM_BYTES,
                "mapBytes": contract.MAP_BYTES,
                "pieces": contract.MAX_PIECES,
                "pieceSeconds": contract.PIECE_SECONDS,
                "seconds": contract.MAX_SECONDS,
                "minutes": MAX_MINUTES,
                "recordBytes": {part: PARTS[part].packed for part in ("paths", "places")},
                "fileBytes": PARTS["body"].packed,
                "gameBytes": _MOST,
            },
        )


RECORD_PARTS = {name: RECORD[name] for name in ("paths", "places")}

if __name__ == "__main__":
    unittest.main()
