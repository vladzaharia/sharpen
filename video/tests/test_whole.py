"""A saved league film read whole: handed over in pieces, and what teaches handed back."""

from __future__ import annotations

import io
import json
import subprocess
import tarfile
import tempfile
import unittest
from hashlib import sha256
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock, patch

import numpy as np
from processor import job as processor
from processor import keep as keeping
from processor import server as serving
from processor.contract import JobError, validate
from processor.keep import Keep, solver
from processor.media import Usage
from reviewer.contract import Record
from test_numbers import BOX, PICTURE, chance, net
from test_pieces import film as drawn
from test_pieces import pictures
from vision import fixed, numbers, replay_tracker
from vision.record import build

FILM = bytes(range(256)) * 40
ORDER: Record = {
    "level": "own",
    "kind": "game",
    "recordOnly": True,
    "startsAt": 0,
    "endsAt": 4500,
    "expectedSide": "home",
    "numbers": [],
    "maxClips": 0,
    "openaiMicros": 0,
    "footageMinutes": 75,
    "downloads": 0,
    "upgrade": False,
    "feeds": [],
    "saved": [],
    "recording": {"venue": "1", "surface": "2", "view": "pano"},
    "whole": [
        {
            "file": 0,
            "name": "../film",
            "bytes": len(FILM),
            "sha256": sha256(FILM).hexdigest(),
            "offset": 0,
            "seconds": 1800,
        }
    ],
    "keep": ["numbers", "puck"],
}


class OrderTests(unittest.TestCase):
    def test_an_order_for_lessons(self) -> None:
        for keep in (["record"], ["numbers"], ["puck"], ["puck", "numbers"]):
            validate({**ORDER, "keep": keep})

    def test_what_it_may_not_say(self) -> None:
        whole = ORDER["whole"][0]
        nine = [{**whole, "file": n, "offset": n * 1800} for n in range(9)]
        validate({**ORDER, "whole": nine[:8]})
        for change in (
            {"sheets": []},
            {"keep": []},
            {"keep": ["record", "puck"]},
            {"keep": ["../numbers"]},
            {"recordOnly": False},
            {"saved": [{"offset": 0, "seconds": 60}]},
            {"recording": {"view": "auto"}},
            {"recording": {"view": "pano", "path": "../x"}},
            {"weights": {"other": {"sha256": "a" * 64}}},
            {"weights": {"puck": {"sha256": "../x"}}},
            {"whole": whole},
            {"whole": []},
            {"whole": nine},
            {"whole": [whole, whole]},
            {"whole": [nine[1], nine[0]]},
            {"whole": [{**whole, "bytes": 8_000_000_001}]},
            {"whole": [{**nine[n], "bytes": 4_000_000_001} for n in (0, 1)]},
            {"whole": [{**whole, "path": "/etc/passwd"}]},
            {"whole": [{**whole, "file": -1}]},
            {"whole": [{**whole, "seconds": -1}]},
        ):
            with self.subTest(change=change), self.assertRaises(JobError):
                validate({**ORDER, **change})
        with self.assertRaises(JobError):
            validate({k: v for k, v in ORDER.items() if k != "whole"})

    def test_the_film_is_the_one_input(self) -> None:
        gate = Mock()
        gate.whole.return_value = Path("/job/raw/whole")
        usage = Usage()
        with patch.object(processor, "probe", return_value=SimpleNamespace(duration_ms=1_800_000)):
            inputs = processor._given(ORDER, Path("/job/raw"), gate, usage)
        self.assertEqual(inputs, [{"path": "/job/raw/whole", "angle": "rink", "offset": 0}])
        self.assertTrue(usage.committed)

    def test_one_piece_is_as_long_as_it_was_said_to_be(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            raw, gate = Path(folder), Mock()
            gate.whole.return_value = raw / "whole.mp4"
            drawn(gate.whole.return_value, seconds=4)
            piece = ORDER["whole"][0]
            with self.assertRaisesRegex(JobError, "whole_broken"):
                processor._given({**ORDER, "whole": [{**piece, "seconds": 40}]}, raw, gate, Usage())
            job = {**ORDER, "whole": [{**piece, "seconds": 4}]}
            (given,) = processor._given(job, raw, gate, Usage())
            self.assertEqual(given["path"], str(gate.whole.return_value))

    def test_three_pieces_are_joined_as_one_film(self) -> None:
        # A piece starts on a key picture, so the one before it has one there too: every 32nd of
        # these, as 16 s is. Cut anywhere else, reordered pictures would cross the seam.
        step = 16
        # What the first two run over the next piece's start (below zero, they stop short of it),
        # how many pictures are reordered, and where on its own clock a piece's first one is.
        # A piece cut from a league game has two reordered and begins at 0.101 s.
        cases = [(over, 2, 0.101) for over in (0.04, 5, 20, -5)]
        cases += [(0, 0, 0.05), (0, 0, 0.1)]
        for over, reordered, start in cases:
            with self.subTest(over=over, start=start), tempfile.TemporaryDirectory() as folder:
                raw = Path(folder)
                lengths = (step + over, step + over, step)
                paths = [raw / f"whole-{n}" for n in range(3)]
                for path, seconds in zip(paths, lengths, strict=True):
                    whole = path.with_suffix(".mp4")
                    drawn(whole, seconds=seconds, reordered=reordered)
                    later = ["ffmpeg", "-nostdin", "-v", "error", "-i", str(whole), "-map", "0:v:0"]
                    later += ["-c", "copy"]
                    later += ["-output_ts_offset", str(start), "-f", "mp4", str(path)]
                    subprocess.run(later, check=True)
                    whole.unlink()
                gate = Mock()
                gate.whole.side_effect = paths.__getitem__
                pieces = [
                    {**ORDER["whole"][0], "file": n, "offset": n * step - 30, "seconds": seconds}
                    for n, seconds in enumerate(lengths)
                ]
                job = {**ORDER, "whole": pieces}
                short = [{**pieces[0], "seconds": lengths[0] + 8}, *pieces[1:]]
                with self.assertRaisesRegex(JobError, "whole_broken"):
                    processor._given({**job, "whole": short}, raw, gate, Usage())
                with patch.object(processor.shutil, "disk_usage") as disk:
                    disk.return_value = SimpleNamespace(free=1)
                    with self.assertRaisesRegex(JobError, "whole_disk"):
                        processor._given(job, raw, gate, Usage())
                (given,) = processor._given(job, raw, gate, Usage())
                self.assertEqual(given["offset"], -30)
                self.assertFalse(any(path.exists() for path in paths))
                times = [time for time, _ in pictures(Path(given["path"]), 0)]
                expected = [
                    n * step * 1_000_000 + round(frame * 1_000_000 / 30)
                    for n, seconds in enumerate(lengths)
                    for frame in range(round(min(seconds, step if n < 2 else seconds) * 30))
                ]
                self.assertEqual(len(times), len(expected))
                for time, wanted in zip(times, expected, strict=True):
                    self.assertAlmostEqual(time, wanted, delta=2000)

    def test_the_networks_a_second_reading_names(self) -> None:
        job = {**ORDER, "weights": {"puck": {"sha256": "a" * 64}}}
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaises(JobError):
                processor._candidate(job, Path(root))
            with patch.object(processor.weights, "ready") as ready:
                ready.return_value = SimpleNamespace(sha="a" * 64)
                processor._candidate(job, Path(root))
            ready.assert_called_once_with(Path(root), "puck-judge")


class KeepTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.work, self.out = Path(folder.name) / "work", Path(folder.name) / "made"
        self.record = Path(folder.name) / "record"
        self.work.mkdir()
        self.record.mkdir()
        (self.record / "paths").write_bytes(b"x")
        self.enterContext(patch.object(numbers, "reader", Mock()))

    def write(self, keep: Keep) -> dict[str, Record]:
        files = keep.write({"record": {"seconds": 60}}, self.record)
        for made in files:
            data = (self.out / made["name"]).read_bytes()
            self.assertEqual((made["bytes"], made["sha256"]), (len(data), sha256(data).hexdigest()))
        return {made["name"]: made for made in files}

    def test_the_solver_is_handed_back_the_same_without_pickle(self) -> None:
        looks = [(0.2, [[1, None, 3]]), (0.4, None)]
        reads = {7: [(0.2, 37, 0.5)]}
        shifts = Mock(return_value="said")
        for part in ("numbers", "record"):
            with self.subTest(part), patch.object(build, "shifts", shifts):
                with Keep([part], self.work, self.out) as keep:
                    self.assertEqual(build.shifts(looks, "places", "rows", reads), "said")
                self.assertIs(build.shifts, shifts)
                self.assertEqual(solver(self.out / "solver.json"), {"looks": looks, "reads": reads})
                self.assertIn("solver.json", self.write(keep))

    def test_the_cuts_of_each_tracklet(self) -> None:
        reader = numbers.Numbers(net(chance(37, 0.999)), net(chance(37, 0.999)))
        point, other = Mock(), Mock()  # The tracker's points, which names are kept by.
        hidden = (100, 100, 40, 80)
        close = Mock()
        real_look = numbers.Pace.look
        with patch.object(replay_tracker.Segment, "_close", close):
            with Keep(["numbers"], self.work, self.out) as keep:
                pace = numbers.Pace()

                points = {BOX: point, hidden: other}

                def heard(box: Any, said: Any, at_look: Any = points) -> None:
                    pass

                for at in (0.0, 0.2, 1.4):
                    pace.look(reader, PICTURE, at, [BOX, hidden], [BOX, hidden], False, heard)
                reader.flush()
                segment = SimpleNamespace(names={point: (4, 0.0, None), other: (5, 0.0, None)})
                replay_tracker.Segment._close(segment)
            self.assertIs(replay_tracker.Segment._close, close)
        self.assertIs(numbers.Pace.look, real_look)
        self.assertNotIn("ask", vars(reader))
        files = self.write(keep)
        rows = [json.loads(line) for line in (self.out / "crops.jsonl").read_text().splitlines()]
        self.assertEqual({row["tracklet"] for row in rows}, {"t0-4", "t0-5"})
        with tarfile.open(self.out / "numbers-0.tar") as tar:
            self.assertEqual(tar.getnames(), [row["path"] for row in rows])
        self.assertIn("record.tar", files)
        self.assertFalse((self.work / "crops").exists())

    def cuts(self, count: int, length: int) -> Keep:
        keep = Keep(["numbers"], self.work, self.out)
        self.out.mkdir()
        (self.work / "crops").mkdir()
        file = self.work / "crops" / "cut.jpg"
        file.write_bytes(b"j" * length)
        for k in range(count):
            keep._rows.append(((0, 1), float(k), (1, 2), (1, 2), "hidden", None, file, length))
        return keep

    def test_a_tar_is_counted_as_it_lies_on_the_disk(self) -> None:
        # A member of 4000 bytes takes 4608, and two with the end fill one record of 10240.
        keep = self.cuts(5, 4000)
        with patch.object(keeping, "TAR", 10240), patch.object(keeping, "MOST", 10240):
            names = keep._crops()
        self.assertEqual(names, ["numbers-0.tar", "numbers-1.tar", "numbers-2.tar", "crops.jsonl"])
        sizes = [(self.out / name).stat().st_size for name in names[:-1]]
        self.assertEqual(sizes, [10240, 10240, 10240])

    def test_a_games_worth_of_small_cuts_fits_its_tars(self) -> None:
        # A hundredth of a game's 130,000 cuts and of the limits: what is around each cut,
        # and not only its own bytes, fills the tars.
        keep = self.cuts(1300, 1500)
        with patch.object(keeping, "TAR", 2_000_000), patch.object(keeping, "MOST", 2_560_000):
            names = keep._crops()[:-1]
        self.assertGreater(len(names), 1)
        held = 0
        for name in names:
            self.assertLessEqual((self.out / name).stat().st_size, 2_000_000)
            with tarfile.open(self.out / name) as tar:
                held += len(tar.getnames())
        self.assertEqual(held, 1300)

    def test_no_cuts_is_an_empty_tar_and_no_list(self) -> None:
        with Keep(["numbers"], self.work, self.out) as keep:
            pass
        files = self.write(keep)
        self.assertIn("numbers-0.tar", files)
        self.assertNotIn("crops.jsonl", files)

    def test_numbers_asked_of_a_network_that_never_opened(self) -> None:
        look = numbers.Pace.look
        with (
            patch.object(numbers, "reader", return_value=None),
            self.assertRaises(JobError) as refused,
            Keep(["numbers"], self.work, self.out),
        ):
            pass
        self.assertEqual(refused.exception.code, "invalid_model")
        self.assertIs(numbers.Pace.look, look)

    def test_a_puck_asked_and_never_searched_for(self) -> None:
        with Keep(["puck"], self.work, self.out) as keep:
            pass
        with self.assertRaises(JobError) as refused:
            self.write(keep)
        self.assertEqual(refused.exception.code, "invalid_model")

    def test_the_cut_of_a_thing_of_the_rink_is_let_go(self) -> None:
        stays, goes = Mock(), Mock()
        without = Mock(return_value=[stays])
        with patch.object(fixed, "without", without):
            with Keep(["numbers"], self.work, self.out) as keep:
                keep._waiting = {id(stays): (), id(goes): ()}
                self.assertEqual(fixed.without([stays, goes], [], 100), [stays])
                self.assertEqual(list(keep._waiting), [id(stays)])
            self.assertIs(fixed.without, without)

    def test_what_the_puck_search_is_handed(self) -> None:
        look = SimpleNamespace(
            **{name: np.array([1.0]) for name in ("ids", "x", "y", "vx", "vy", "score")}
        )
        find, play = Mock(), Mock()
        with (
            patch.object(build, "find", find),
            patch.object(build, "only_in_play", play),
            Keep(["puck"], self.work, self.out) as keep,
        ):
                build.find([look], [None], [look], "judge", 61.0, 26.0, "check")
                build.only_in_play("way", {"periods": [{"from": 1, "to": 2}], "stops": []})
        find.assert_called_once()
        play.assert_called_once()
        puck = np.load(self.out / "puck.npz", allow_pickle=False)
        self.assertEqual(puck["own"].tolist(), [[0.0, 1.0, 1.0, 1.0]])
        self.assertEqual(puck["looked"].tolist(), [[True], [False]])
        self.assertEqual(puck["men"].shape, (1, 6))
        self.assertEqual(
            json.loads((self.out / "periods.json").read_text())["periods"], [[1, 2]]
        )
        self.assertEqual(
            sorted(self.write(keep)),
            ["head.json", "numbers.json", "periods.json", "puck.npz"],
        )


class GiveTests(unittest.TestCase):
    """The program on 127.0.0.1, with the search and the film work stood in for."""

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.read: list[bytes] = []

        said = SimpleNamespace(duration_ms=1_800_000)  # FILM is no film to read a length from.
        self.enterContext(patch.object(processor, "probe", return_value=said))

        def candidates(job: Any, scope: Any, raw: Any, work: Any, usage: Any, gate: Any, *_: Any):
            (given,) = processor._given(job, raw, gate, usage)
            self.read.append(Path(given["path"]).read_bytes())
            return {"status": "full"}, [], None

        def deliver(inputs: Any, job: Any, clips: Any, dest: Path, *_: Any) -> Any:
            (dest / "record").mkdir(parents=True)
            (dest / "record" / "paths").write_bytes(b"x")
            return {"seconds": 60}, [0]

        def record(job: Any, archive: Any, *_: Any) -> None:
            build.find([], [], [], b"", 61.0, 26.0, None)
            archive.record = {"record": {"seconds": 60}}

        for name, value in (
            ("_candidates", candidates),
            ("deliver", deliver),
            ("_record", record),
        ):
            self.enterContext(patch.object(processor, name, value))
        self.enterContext(patch.object(numbers, "reader", Mock()))
        self.enterContext(patch.object(build, "find", Mock()))
        self.server = serving.Server(("127.0.0.1", 0), "processor-test", self.root)
        thread = Thread(target=self.server.serve_forever, args=(0.01,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def call(
        self, method: str, path: str, body: bytes | None = None, **headers: str
    ) -> tuple[int, bytes]:
        connection = HTTPConnection(*self.server.server_address[:2], timeout=30)
        self.addCleanup(connection.close)
        headers = {name.replace("_", "-"): value for name, value in headers.items()}
        headers["Authorization"] = "Bearer processor-test"
        connection.request(method, path, body, headers)
        answer = connection.getresponse()
        return answer.status, answer.read()

    def run_order(self) -> int:
        return self.call("POST", "/run", json.dumps(ORDER).encode())[0]

    def give(
        self, at: int, data: bytes, last: bool = False, file: int = 0, sha: str | None = None
    ) -> int:
        said = {"X_Hone_At": str(at), "X_Hone_Object": sha or ORDER["whole"][0]["sha256"]}
        if last:
            said["X_Hone_Last"] = "1"
        return self.call("PUT", f"/give/{file}", data, **said)[0]

    def done(self) -> Record:
        assert self.server.worker is not None
        self.server.worker.join(30)
        return json.loads(self.call("GET", "/status")[1])

    def test_a_film_in_pieces_and_what_teaches_back(self) -> None:
        self.assertEqual(self.run_order(), 400)  # No film, no order.
        half = len(FILM) // 2
        self.assertEqual(self.give(half, FILM[half:]), 409)  # A gap.
        self.assertEqual(self.give(0, FILM[:half]), 204)
        self.assertEqual(self.give(0, FILM[:half]), 204)  # Taken again: its answer was lost.
        self.assertEqual(self.give(half, FILM[half:], sha="a" * 64), 409)  # Another film's.
        self.assertEqual(self.run_order(), 400)  # Half a film.
        self.assertEqual(self.give(half, FILM[half:], last=True), 204)
        self.assertEqual(self.give(half, FILM[half:], last=True), 204)
        self.assertEqual(self.run_order(), 202)
        status = self.done()
        self.assertEqual(status["state"], "complete", status)
        self.assertEqual(self.read, [FILM])
        for made in status["files"]:
            self.assertRegex(made["name"], r"^[a-z0-9][a-z0-9.-]{0,59}$")
            code, data = self.call("GET", f"/made/{made['name']}")
            self.assertEqual((code, sha256(data).hexdigest()), (200, made["sha256"]))
        for name in ("../program", "..%2Fraw", "nothing", ""):
            self.assertEqual(self.call("GET", f"/made/{name}")[0], 404)
        self.assertEqual(list(self.root.glob("raw/*")), [])

    def test_a_ninth_piece_is_refused(self) -> None:
        for file in range(8):
            self.assertEqual(self.give(0, FILM, last=True, file=file), 204)
        self.assertEqual(self.give(0, FILM, last=True, file=8), 413)

    def test_an_order_that_says_another_size_is_refused(self) -> None:
        self.assertEqual(self.give(0, FILM[:-1], last=True, sha=sha256(FILM[:-1]).hexdigest()), 204)
        self.assertEqual(self.run_order(), 400)
        self.assertIsNone(self.server.worker)

    def test_a_wrong_sha_256_of_the_whole_is_refused(self) -> None:
        for data in (FILM[:-1] + b"x", FILM[:-1], FILM + b"x"):
            with self.subTest(size=len(data)):
                self.assertEqual(self.give(0, data, last=True), 400)
                self.assertEqual(list(self.root.glob("raw/*")), [])
        self.assertEqual(self.run_order(), 400)
        self.assertEqual(self.give(0, FILM, last=True), 204)

    def test_only_this_machine_hands_a_film_over(self) -> None:
        with patch.object(serving, "_HERE", ()):
            self.assertEqual(self.give(0, FILM, last=True), 403)
        self.assertEqual(self.give(0, FILM, last=True), 204)

    def test_the_disk_is_claimed_before_a_piece_comes(self) -> None:
        with patch.object(serving, "_claim", side_effect=OSError):
            self.assertEqual(self.give(0, FILM, last=True), 507)
        self.assertEqual((self.root / "raw" / "whole").stat().st_size, 0)
        self.assertEqual(self.give(0, FILM, last=True), 204)

    def test_a_short_piece_is_sent_again(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            whole = serving.Whole(Path(folder) / "whole", 0, ORDER["whole"][0]["sha256"])
            self.assertEqual(whole.put(0, len(FILM), True, io.BytesIO(FILM[:9])), 400)
            self.assertEqual(whole.put(0, len(FILM), True, io.BytesIO(FILM)), 204)
            self.assertEqual(whole.path.read_bytes(), FILM)


if __name__ == "__main__":
    unittest.main()
