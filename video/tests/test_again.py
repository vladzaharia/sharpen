"""A stored replay read again: its pieces as one film, and the record beside them. Drawn film."""

from __future__ import annotations

import errno
import gzip
import io
import json
import shutil
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr
from dataclasses import fields, replace
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from typing import Any
from unittest.mock import patch

from record_made_up import made_up
from test_bodies_job import Drawn
from test_bodies_make import CLOSED, RINK, network
from test_bodies_read import drawn, ticks
from test_panorama import _movie
from test_pieces import film, pictures, replay
from test_record_only import ORDER

import vision
from processor import again, game_record, weights
from processor import job as processor
from processor.contract import JobError, validate, whole_film
from processor.game_record import record_path
from processor.server import Server
from vision import chip
from vision.media import VisionError, apart
from vision.record.form import pack, record_file, unpack

MAKE = "0123456789ab"


def small(
    path: Path,
    size: str = "640x320",
    seconds: float = 0.2,
    codec: str = "libx264",
    start: int = 0,
    every: int = 30,
) -> None:
    command = ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"]
    command += ["-i", f"testsrc2=s={size}:r=30:d={seconds}", "-c:v", codec, "-bf", "0"]
    command += ["-preset", "veryfast", "-pix_fmt", "yuv420p", "-video_track_timescale", "90000"]
    command += ["-output_ts_offset", str(start), "-g", str(every), "-sc_threshold", "0"]
    subprocess.run([*command, str(path)], check=True)


def ordered(parts: list[dict], seconds: int = 3600, **more: Any) -> dict:
    saved = [{"offset": p["start"], "seconds": p["seconds"]} for p in parts]
    return {
        **ORDER,
        "endsAt": ORDER["startsAt"] + seconds,
        "downloads": 0,
        "saved": saved,
        "again": {"make": MAKE, "scouting": False},
        **more,
    }


class Order(unittest.TestCase):
    def setUp(self) -> None:
        # test/hone-again-work.test.ts makes these from requests as they are admitted, and compares them with this file.
        folder = Path(__file__).parents[2] / "test" / "fixtures" / "record"
        self.orders = json.loads((folder / "again-orders.json").read_bytes())
        kinds = {"game", "scrimmage", "playoff", "league", "stick-puck", "drop-in"}
        self.assertEqual(set(self.orders), kinds)

    def test_the_order_that_the_app_makes_is_taken(self) -> None:
        nights = {kind: both["night"] for kind, both in self.orders.items()}
        self.assertEqual([kind for kind in nights if "sheets" in nights[kind]], ["league"])
        for kind, order in nights.items():
            with self.subTest(kind=kind):
                validate(order)

    def test_the_search_looks_at_the_film_as_it_did_the_first_time(self) -> None:
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        _movie(folder / "film.mp4", size="3840:1920", rate=30, count=4)

        def told(job: dict) -> dict:
            """All that the search knows when it begins to follow people."""
            films = [{"path": str(folder / "film.mp4"), "offset": 0, "angle": "rink"}]
            root = Path(tempfile.mkdtemp(dir=folder))
            with (
                patch.object(processor, "acquire", return_value=films),
                # A film read again is stored pieces: its times were checked the first time.
                patch.object(processor, "check_times", side_effect=AssertionError),
                patch.object(vision, "collect", side_effect=VisionError("vision_failed")) as collect,
            ):
                processor.execute(root, dict(job), ask=lambda *_: self.fail("a question"))
            (sources, colors, full, observe), more = collect.call_args
            (source,) = sources
            known = {f.name: getattr(source, f.name) for f in fields(source)}
            known["end_scan"] = source.end_scan is not None
            hooks = observe is not None, "ended" in more, more["provider_start"]
            return {**known, "colors": repr(colors), "full": full, "hooks": hooks}

        for kind, both in self.orders.items():
            first, night = both["first"], both["night"]
            # The app's test has a film of a few seconds.
            night |= {key: first[key] for key in ("endsAt", "footageMinutes")}
            # The numbers of linked people only choose clips, so the night does not send them.
            if "openIce" not in first:
                color = {"color": 1} if kind == "scrimmage" else {}
                first["numbers"] = [{"number": 9, "goalie": False, **color}]
            with self.subTest(kind=kind):
                self.assertEqual(told(night), told(first))
                self.assertEqual(night["startsAt"], first["startsAt"])
                self.assertEqual(night["recording"], first["recording"])

    def test_a_practice_of_the_team_has_no_film_to_read_again(self) -> None:
        both = self.orders["scrimmage"]
        self.assertTrue(whole_film(both["first"]))
        self.assertFalse(whole_film(both["first"] | {"kind": "practice"}))
        with self.assertRaises(JobError):
            validate(both["night"] | {"level": "own", "kind": "practice"})

    def test_hundreds_of_pieces_are_taken_only_to_be_read_again(self) -> None:
        parts = [{"start": n * 10, "seconds": 10} for n in range(300)]
        job = ordered(parts)
        validate(job)
        for change in (
            {"again": {"make": "xyz", "scouting": False}},
            {"again": {"make": MAKE}},
            {"again": True},
            {"saved": job["saved"][::-1]},
        ):
            with self.subTest(change=str(change)[:40]), self.assertRaises(JobError):
                validate({**job, **change})
        with self.assertRaises(JobError):
            validate({k: v for k, v in job.items() if k != "again"})


class Boundary(unittest.TestCase):
    def test_status_says_so_and_a_piece_far_down_the_list_is_taken(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            server = Server(("127.0.0.1", 0), "a-run", Path(folder))
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                self.assertIs(server.status["again"], True)
                connection = HTTPConnection(*server.server_address, timeout=30)
                headers = {"Authorization": "Bearer a-run"}
                connection.request("PUT", "/input/299", b"piece", headers)
                self.assertEqual(connection.getresponse().status, 204)
                connection.close()
            finally:
                server.shutdown()
                thread.join()
                server.server_close()


class Staged(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.raw = self.root / "raw"
        self.raw.mkdir()
        self.log = io.StringIO()
        self.enterContext(redirect_stderr(self.log))
        model = network()
        data = io.BytesIO(model.data)
        args = (len(model.data), model.sha, "bodies", "tiny.onnx")
        self.assertEqual(weights.take(self.root, data, *args), (204, None))

    def stage(self, files: list[Path], seconds: float) -> list[dict]:
        for n, path in enumerate(files):
            shutil.copy(path, self.raw / str(n))
        return [{"start": n * seconds, "seconds": seconds} for n in range(len(files))]

    def refused(self, job: dict, why: str) -> None:
        with self.assertRaises(JobError) as said:
            again.joined(job, self.raw, lambda: False)
        self.assertEqual(said.exception.code, f"again_{why}")
        self.assertIn(f"again_refused {why}\n", self.log.getvalue())


class Joining(Staged):
    def kept(self, uneven: bool) -> None:
        film(self.root / "film.mp4", uneven=uneven)
        trimmed = self.root / "trimmed.mp4"
        shutil.copy(self.root / "film.mp4", trimmed)
        parts, _ = replay(self.root, [{"path": str(trimmed), "offset": 0, "angle": "rink"}], 65)
        self.assertGreater(len({p["seconds"] for p in parts}), 1)  # Pieces of odd length.
        expected = []
        for n, part in enumerate(parts):
            piece = self.root / "replay" / f"{n}.mp4"
            expected += pictures(piece, part["start"])
            shutil.copy(piece, self.raw / str(n))
        (got,) = again.joined(ordered(parts, 65), self.raw, lambda: False)
        self.assertEqual(pictures(Path(got["path"]), got["offset"]), expected)

    def test_every_picture_and_time_is_the_replays_own(self) -> None:
        self.kept(False)

    def test_uneven_gaps_between_pictures_are_kept(self) -> None:
        self.kept(True)

    def test_three_hundred_pieces(self) -> None:
        small(self.root / "one.mp4")
        parts = self.stage([self.root / "one.mp4"] * 300, 0.2)
        (got,) = again.joined(ordered(parts), self.raw, lambda: False)
        times = [at for at, _ in pictures(Path(got["path"]), 0)]
        self.assertEqual(len(times), 1800)
        self.assertLessEqual(abs(times[-1] - (299 * 200_000 + 166_667)), 20)

    def test_what_is_refused(self) -> None:
        good, other, flat = (self.root / f"{n}.mp4" for n in ("good", "other", "flat"))
        small(good)
        small(other, "768x384")
        small(flat, "640x480")
        parts = self.stage([good, good], 0.2)
        self.refused(ordered(parts, 5401), "long")
        self.refused(ordered(parts, again={"make": MAKE, "scouting": True}), "scouting")
        for why, data in (
            ("shape", other.read_bytes()),
            ("broken", good.read_bytes()[:900]),
            ("broken", b"not a film"),
        ):
            with self.subTest(why=why):
                (self.raw / "1").write_bytes(data)
                self.refused(ordered(parts), why)
        (self.raw / "1").unlink()
        self.refused(ordered(parts), "missing")
        shutil.copy(flat, self.raw / "0")
        shutil.copy(flat, self.raw / "1")
        self.refused(ordered(parts), "flat")
        self.assertFalse((self.raw / "rink.mp4").exists())

    def test_the_size_is_the_films_own_not_the_scaled_one(self) -> None:
        small(self.root / "big.mp4", "3840x1920")
        small(self.root / "half.mp4", "1920x960")
        parts = self.stage([self.root / "big.mp4", self.root / "half.mp4"], 0.2)
        self.refused(ordered(parts), "shape")

    def test_a_piece_that_begins_late_or_is_coded_otherwise_is_broken(self) -> None:
        small(self.root / "good.mp4")
        for name, more in (("late", {"start": 10}), ("hevc", {"codec": "libx265"})):
            with self.subTest(name):
                small(self.root / f"{name}.mp4", **more)
                parts = self.stage([self.root / "good.mp4", self.root / f"{name}.mp4"], 0.2)
                self.refused(ordered(parts), "broken")

    def test_a_film_written_anew_when_it_was_stored_is_not_read_again(self) -> None:
        own, ours = self.root / "own.mp4", self.root / "ours.mp4"
        small(own, seconds=4, every=32)
        small(ours, seconds=4, every=60)
        # A few parts, such as the one at a game's first edge, are written anew in every film.
        parts = self.stage([ours, *[own] * 19], 4)
        self.assertEqual(len(again.joined(ordered(parts), self.raw, lambda: False)), 1)
        (self.raw / "rink.mp4").unlink()
        self.stage([ours, ours, *[own] * 18], 4)
        self.refused(ordered(parts), "anew")
        self.assertFalse((self.raw / "rink.mp4").exists())

    def test_a_slow_machine_is_no_word_on_the_film(self) -> None:
        small(self.root / "one.mp4")
        job = ordered(self.stage([self.root / "one.mp4"], 0.2))
        with (
            patch.object(again, "apart", side_effect=VisionError("time_limit", 0)),
            self.assertRaises(VisionError) as said,
        ):
            again.joined(job, self.raw, lambda: False)
        self.assertEqual(said.exception.code, "time_limit")

    def test_a_replays_own_encoding_is_told_from_a_camera(self) -> None:
        film(self.root / "film.mp4")
        source = {"path": str(self.root / "film.mp4"), "offset": 0, "angle": "rink"}
        with patch("processor.replay._copies", lambda parts, *_: parts):
            parts, _ = replay(self.root, [source], 65)
        pieces = [self.root / "replay" / f"{n}.mp4" for n in range(len(parts))]
        self.assertTrue(all(apart(path, 0) > again._APART for path in pieces))

    def test_a_full_disk_is_its_own_word(self) -> None:
        small(self.root / "one.mp4")
        job = ordered(self.stage([self.root / "one.mp4"] * 2, 0.2))
        with patch.object(shutil, "disk_usage", return_value=shutil._ntuple_diskusage(9, 9, 0)):
            self.refused(job, "disk")

    def test_no_room_for_the_joins_list_is_a_full_disk_too(self) -> None:
        small(self.root / "one.mp4")
        job = ordered(self.stage([self.root / "one.mp4"] * 2, 0.2))
        write = Path.write_text

        def full(path: Path, *more: Any, **named: Any) -> int:
            if path.name.startswith("join-"):
                raise OSError(errno.ENOSPC, "full")
            return write(path, *more, **named)

        with patch.object(Path, "write_text", full):
            self.refused(job, "disk")

    def test_a_stop_ends_the_joining(self) -> None:
        small(self.root / "one.mp4")
        job = ordered(self.stage([self.root / "one.mp4"] * 3, 0.2))
        asked = iter([False, True])
        with self.assertRaises(VisionError) as said:
            again.joined(job, self.raw, lambda: next(asked))
        self.assertEqual(said.exception.code, "stopped")
        self.assertFalse((self.raw / "rink.mp4").exists())


class Whole(Staged):
    """The whole job: the search and the rink are stood in for, the rest is the program's."""

    def run_job(self) -> dict:
        small(self.root / "one.mp4", seconds=2)
        parts = self.stage([self.root / "one.mp4"] * 2, 2)

        def scan(*_: Any, **__: Any) -> dict:
            seen = [{"start": 0, "end": 4}]
            report = {"complete": False, "mode": "clips", "seconds": 4, "intervals": seen}
            return {"clips": [], "coverage": report | {"sampledFrames": 5}}

        job = ordered(parts, 4, again={"make": MAKE, "scouting": False})
        with (
            patch.object(processor.vision, "process", scan),
            patch.object(game_record, "find_rinks", return_value={0: self.rink}),
            patch.object(again, "Bodies", Drawn),
            patch.object(chip, "HERE", False),
        ):
            return processor.execute(self.root, job, gate=self.gate)

    def setUp(self) -> None:
        super().setUp()
        self.gate = None
        self.rink = RINK

    def test_a_sheet_the_skeletons_do_not_know_keeps_record_and_maps(self) -> None:
        self.rink = replace(RINK, sheet_id="found-0123456789ab")
        result = self.run_job()
        self.assertEqual(result["state"], "complete", (result, self.log.getvalue()))
        self.assertNotIn("body", result["record"]["parts"])
        self.assertEqual(result["maps"], [0, 1])
        self.assertIn("again_no_bodies\n", self.log.getvalue())

    def test_the_record_and_its_maps_lie_under_one_make(self) -> None:
        result = self.run_job()
        self.assertEqual(result["state"], "complete", (result, self.log.getvalue()))
        head, out = result["record"], self.root / "out" / "replay"
        self.assertEqual({part["make"] for part in head["parts"].values()}, {MAKE})
        self.assertEqual(result["maps"], [0, 1])
        self.assertEqual([p.name for p in out.iterdir()], ["record"])
        self.assertEqual(json.loads((out / "record" / "head.json").read_text()), head)
        said = {**result}
        for n in result["maps"]:
            name = record_path(said, "map", n)
            self.assertEqual(name, f"map-{MAKE}/{n}.gz")
            self.assertTrue(json.loads(gzip.decompress((out / "record" / name).read_bytes())))
        self.assertIsNone(record_path(said, "map", 2))
        for part, made in head["parts"].items():
            for n in range(made["files"]):
                unpack(part, (out / "record" / record_path(said, part, n)).read_bytes(), head)
        self.assertFalse((self.root / "raw").exists())

    def test_a_stop_in_the_whole_job_leaves_nothing(self) -> None:
        class Gate:
            closing = True

        self.gate = Gate()
        result = self.run_job()
        self.assertEqual((result["state"], result["error"]), ("failed", "stopped"))
        self.assertFalse((self.root / "out").exists())


class Turned(Staged):
    """Three half hours. The camera is turned in those that begin where `turned` says."""

    def run_job(
        self,
        turned: Any,
        unfound: Any = (),
        plane: bool = False,
        starts: tuple = (0, 1800, 3600),
    ) -> tuple[list, Any]:
        if not (self.root / "one.mp4").exists():
            small(self.root / "one.mp4", seconds=2)
        for n in range(len(starts)):
            shutil.copy(self.root / "one.mp4", self.raw / str(n))
        parts = [{"start": at, "seconds": 2} for at in starts]
        planes = frozenset({0} if plane else ())
        other = replace(RINK, camera=replace(RINK.camera, yaw=RINK.camera.yaw + 0.03))
        near = replace(RINK, camera=replace(RINK.camera, yaw=RINK.camera.yaw + 0.001))

        def find(_: Any, inputs: list, wanted: set, held: Any, __: Any, known: Any = None) -> dict:
            found = {i: r for i, r in (known or {}).items() if i in wanted}
            for i in wanted - found.keys():
                self.assertTrue(Path(inputs[i]["path"]).is_file())
                film_of = Path(inputs[i]["path"]).name
                at = inputs[i]["offset"]
                usual = RINK if film_of == "rink.mp4" else near
                # As the search does: with the plane passed, its stand-in is the rink.
                if film_of == "rink.mp4" and i in held:
                    found[i] = RINK
                elif film_of == "rink.mp4" or at not in unfound:
                    found[i] = other if at in turned else usual
            return found

        def scan(*_: Any, **__: Any) -> dict:
            report = {"complete": False, "mode": "clips", "seconds": 3602, "intervals": []}
            report["intervals"] = [{"start": 0, "end": 3602}]
            return {"clips": [], "coverage": report | {"sampledFrames": 5}}

        job = ordered(parts, 3602, footageMinutes=90)
        real = game_record.record

        def record(job: Any, inputs: list, pano: set, _: Any, *more: Any, **named: Any) -> Any:
            return real(job, inputs, pano, planes, *more, **named)

        with (
            patch.object(game_record, "record", record),
            patch.object(processor.vision, "process", scan),
            patch.object(game_record, "find_rinks", find),
            patch.object(game_record, "build", wraps=game_record.build) as built,
            patch.object(again, "Bodies", Drawn),
            patch.object(chip, "HERE", False),
        ):
            result = processor.execute(self.root, job)
        self.assertEqual(result["state"], "complete", (result, self.log.getvalue()))
        return built.call_args.kwargs["blind"], built.call_args.args[2]

    def test_turned_in_the_last_third_is_left_out(self) -> None:
        blind, rink = self.run_job((3600,))
        self.assertEqual((blind, rink.camera.yaw), ([(3600, 3602)], RINK.camera.yaw + 0.001))

    def test_turned_at_one_seam_keeps_the_camera_with_the_most_film(self) -> None:
        blind, rink = self.run_job((1800, 3600))
        self.assertEqual(
            (blind, rink.camera.yaw), ([(0, 2), (1800, 1802)], RINK.camera.yaw + 0.03)
        )

    def test_not_turned_is_the_whole_films_map_and_nothing_left_out(self) -> None:
        blind, rink = self.run_job(())
        self.assertEqual((blind, rink), ([], RINK))

    def test_nothing_found_in_a_half_hour_is_no_turn_where_the_plane_passed(self) -> None:
        blind, rink = self.run_job((), (1800,), plane=True)
        self.assertEqual((blind, rink.camera.yaw), ([], RINK.camera.yaw))

    def test_nothing_found_in_any_half_hour_keeps_the_record_too(self) -> None:
        blind, rink = self.run_job((), (0, 1800, 3600), plane=True)
        self.assertEqual((blind, rink), ([], RINK))

    def test_a_half_hour_found_elsewhere_is_left_out_where_the_plane_passed(self) -> None:
        blind, _ = self.run_job((3600,), (1800,), plane=True)
        self.assertEqual(blind, [(3600, 3602)])

    def test_the_pieces_by_a_turns_seam_are_left_out_and_no_others(self) -> None:
        starts = (0, 1760, 1775, 1790, 1810, 1828, 1840, 1860, 1880)
        blind, _ = self.run_job((0,), starts=starts)
        self.assertEqual(blind, [(at, at + 2) for at in (0, 1760, 1775, 1790, 1810, 1828)])


class Skeletons(Staged):
    """Over a made-up record and its drawn people."""

    film: bytes

    @classmethod
    def setUpClass(cls) -> None:
        with tempfile.TemporaryDirectory() as folder:
            drawn(Path(folder) / "0.mp4")
            cls.film = (Path(folder) / "0.mp4").read_bytes()

    def finish(self, stopped: Any = lambda: False, bad: int = -1) -> tuple[dict, list[int]]:
        head, record = made_up()
        self.dest = self.root / "out" / "replay"
        self.out = self.dest / "record"
        for part in ("paths", "places"):
            head["parts"][part]["make"] = MAKE
        minutes = dict(enumerate([record["paths"][0]])), record["places"]
        for part, files in zip(("paths", "places"), minutes, strict=True):
            for n, rows in files.items():
                name = self.out / record_file(part, MAKE, n, head["parts"][part]["files"])
                name.parent.mkdir(parents=True, exist_ok=True)
                name.write_bytes(pack(rows))
        for n in (0, 1):
            (self.raw / str(n)).write_bytes(b"not a film" if n == bad else self.film)
            (self.dest / f"{n}.json").write_bytes(ticks((3, CLOSED)))
        job = ordered([{"start": 0.0, "seconds": 2.0}, {"start": 2.0, "seconds": 2.0}], 4)
        with patch.object(again, "Bodies", Drawn), patch.object(chip, "HERE", False):
            return head, again.finish(job, self.root, self.dest, head, stopped)

    def test_skeletons_and_maps_lie_beside_the_record(self) -> None:
        head, maps = self.finish()
        made = head["parts"]["body"]
        self.assertEqual((made["make"], maps), (MAKE, [0, 1]))
        said = {"state": "complete", "record": head, "maps": maps}
        for n in range(made["files"]):
            unpack("body", (self.out / record_path(said, "body", n)).read_bytes(), head)
        self.assertEqual(sorted(p.name for p in self.out.glob(f"*-{MAKE}")).count(f"body-{MAKE}"), 1)
        self.assertEqual(json.loads((self.out / "head.json").read_text()), head)

    def test_a_piece_left_out_of_the_skeletons_is_logged(self) -> None:
        self.finish(bad=1)
        self.assertRegex(self.log.getvalue(), r"again_skipped 1 (decode_failed|invalid_video)\n")

    def test_a_full_disk_at_the_delivery_is_its_own_word(self) -> None:
        full = OSError(errno.ENOSPC, "full")
        write = Path.write_bytes

        def fail(path: Path, data: bytes) -> int:
            if path.parent.name.startswith("map-"):
                raise full
            return write(path, data)

        with patch.object(Path, "write_bytes", fail), self.assertRaises(JobError) as said:
            self.finish()
        self.assertEqual(said.exception.code, "again_disk")
        self.assertFalse((self.out / "head.json").exists())

    def test_a_second_delivery_is_the_same(self) -> None:
        def files() -> dict:
            return {str(p): p.read_bytes() for p in self.out.rglob("*") if p.is_file()}

        self.finish()
        first = files()
        self.finish()
        self.assertEqual(files(), first)

    def test_a_stop_among_the_skeletons_or_the_delivery_writes_no_head(self) -> None:
        for before in (1, 3):
            asked = iter([False] * before + [True])
            with self.subTest(before=before), self.assertRaises(VisionError) as said:
                self.finish(lambda asked=asked: next(asked))
            self.assertEqual(said.exception.code, "stopped")
            self.assertFalse((self.out / "head.json").exists())


if __name__ == "__main__":
    unittest.main()
