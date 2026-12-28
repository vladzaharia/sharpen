"""The job that buys half hours. LiveBarn is a stand-in, every film is drawn, and only loopback is used."""

from __future__ import annotations

import errno
import hashlib
import io
import json
import shutil
import socket
import subprocess
import tempfile
import unittest
from collections.abc import Callable
from contextlib import redirect_stderr
from datetime import datetime
from pathlib import Path
from threading import Semaphore, Thread
from typing import ClassVar
from unittest.mock import patch
from zoneinfo import ZoneInfo

from livebarn import Block, LiveBarnError, Quote, Recording, plan_blocks
from livebarn.catalog import Location, select
from processor import saving
from processor.server import Server
from reviewer.contract import Record
from test_livebarn import source
from test_processor import Local
from vision import detection

# What the app's runner and this server say to each other, in order. The app's own test reads the same file.
TALKS = json.loads((Path(__file__).parents[2] / "test/fixtures/save/talks.json").read_bytes())
LOGIN = {"livebarnEmail": "private@example.com", "livebarnPassword": "private password"}
HALF = 1800
PACIFIC = ZoneInfo("America/Los_Angeles")


def at(time: str) -> int:
    return int(datetime.fromisoformat(f"2027-01-10T{time}").replace(tzinfo=PACIFIC).timestamp())


def film(start: str, since: str, until: str) -> Record:
    return {"start": at(start), "from": at(since), "to": at(until)}


FIRST, SECOND = film("16:20", "16:20", "17:32"), film("17:30", "17:32", "18:38")
GAME = film("20:00", "20:00", "20:30")


def half(start: str, *films: Record) -> Record:
    return {"sheet": 3, "venue": 1227, "surface": 2272, "at": at(start), "films": list(films)}


def order(*halves: Record) -> Record:
    return {"kind": "save", **LOGIN, "halves": list(halves)}


TWO = order(half("20:00", GAME), half("20:30", film("20:00", "20:00", "21:00")))


def red_pictures(path: Path) -> tuple[int, int]:
    """Every stored picture, also those a player would skip: how many are red, and how many there are."""
    data = subprocess.run(
        ["ffmpeg", "-v", "error", "-ignore_editlist", "1", "-i", str(path), "-vf", "scale=1:1",
         "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        check=True, stdout=subprocess.PIPE,
    ).stdout  # fmt: skip
    return sum(data[n] > data[n + 2] for n in range(0, len(data), 3)), len(data) // 3


class Barn:
    """Stands in for LiveBarn. The half hour at 16:00 is red, other people's ice, until 16:20."""

    films: ClassVar[dict[str, Path]] = {}

    def __init__(self) -> None:
        self.charged_minutes, self.uncertain = 0, False
        self.quoted: list[int] = []
        self.bought: list[int] = []
        # What a download does after the debit, and before it.
        self.after: Callable[[], None] | None = None
        self.before: LiveBarnError | None = None
        self.seen: Callable[[str], None] = lambda _: None
        # So many milliseconds before the half hour the camera's clock begins it.
        self.early = 0

    def quote(self, venue, surface, start, end, *, view):
        half = start // 1000 // HALF * HALF
        # What is asked for lies well inside one recording.
        assert view == "pano" and half * 1000 + 20_000 < start < end < (half + HALF) * 1000 - 20_000
        self.quoted.append(half)
        begins = half * 1000 - self.early
        return Quote(
            venue,
            surface,
            view,
            (Block(begins, begins + HALF * 1000 + 500, start - begins, end - begins),),
            500,
            start,
            end,
            8_000_000,
        )

    def download(self, quote, directory, *, max_minutes, charged):
        (block,) = quote.blocks
        self.seen("before")
        if self.before:
            self.charged_minutes, self.uncertain = (
                self.before.charged_minutes,
                self.before.uncertain,
            )
            raise self.before
        half = (block.start_ms + self.early) // 1000
        self.bought.append(half)
        self.charged_minutes = max_minutes
        charged(max_minutes)
        self.seen("after")
        path = Path(tempfile.mkdtemp(dir=directory)) / "1.mp4"
        shutil.copy(self.films["early" if half == at("16:00") else "plain"], path)
        if self.after:
            self.after()
        return (Recording(path, block, path.stat().st_size, "", max_minutes),)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg is missing")
class Job(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        folder = Path(cls.enterClassContext(tempfile.TemporaryDirectory()))
        for name, colours in (
            ("early", (("red", 1200), ("blue", 600))),
            ("plain", (("blue", 1800),)),
        ):
            inputs = [
                word
                for colour, seconds in colours
                for word in ("-f", "lavfi", "-i", f"color={colour}:s=64x64:r=1:d={seconds}")
            ]
            graph = "".join(f"[{n}:v]" for n in range(len(colours))) + f"concat=n={len(colours)}"
            subprocess.run(
                ["ffmpeg", "-nostdin", "-v", "error", *inputs, "-filter_complex", graph,
                 "-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-pix_fmt", "yuv420p",
                 str(folder / name) + ".mp4"],
                check=True,
            )  # fmt: skip
            Barn.films[name] = folder / f"{name}.mp4"

    def setUp(self) -> None:
        self.enterContext(patch("socket.getfqdn", return_value="localhost"))
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("network")))
        self.enterContext(patch("socket.create_connection", side_effect=AssertionError("network")))
        self.login = self.enterContext(patch("processor.saving.sign_in", return_value="session"))
        self.barn = Barn()
        self.enterContext(patch("processor.saving.LiveBarn", return_value=self.barn))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.server = Server(("127.0.0.1", 0), "processor-test", self.root)

        def loopback(address, *_args, **_kwargs):
            self.assertEqual(address, self.server.server_address)
            sock = socket.socket()
            sock.connect(address)
            return sock

        self.enterContext(patch("socket.create_connection", loopback))
        thread = Thread(target=self.server.serve_forever, args=(0.01,))
        thread.start()

        def close() -> None:
            self.server.shutdown()
            thread.join()
            self.server.server_close()

        self.addCleanup(close)
        self.api = Local(self.server)
        self.seen: list[Record] = []

    def post(self, path: str, body: Record) -> int:
        return self.api.call("POST", path, json.dumps(body).encode())[0]

    def status(self) -> Record:
        code, body = self.api.call("GET", "/status")
        self.assertEqual(code, 200)
        self.assertNotIn(b"private", body)
        return json.loads(body)

    def next(self) -> Record:
        """The status once a question waits or the job is over."""
        with self.server.lock:
            self.assertTrue(
                self.server.lock.wait_for(
                    lambda: "key" in self.server.status or self.server.status["state"] != "saving",
                    120,
                )
            )
        status = self.status()
        self.seen.append(status)
        return status

    def say(self, status: Record, word: str) -> None:
        self.assertEqual(self.post("/save/word", {"key": status["key"], "word": word}), 204)

    def raw(self) -> list[Path]:
        return [path for path in (self.root / "save" / "raw").rglob("*") if path.is_file()]

    def run_job(self, job: Record, take: Callable[[Record], None] | None = None) -> Record:
        """Buys everything and stores everything."""
        self.assertEqual(self.post("/save", job), 202)
        while (status := self.next())["state"] == "saving":
            if "pieces" in status:
                if take:
                    take(status)
                self.say(status, "stored")
            else:
                self.say(status, "buy")
        self.over()
        return status

    def over(self) -> None:
        assert self.server.worker
        self.server.worker.join()
        self.assertFalse((self.root / "save").exists())
        self.assertEqual([p for p in self.root.rglob("*") if p.is_file()], [])
        self.assertEqual(self.api.call("GET", "/piece/0")[0], 404)

    def states(self, status: Record) -> list[str]:
        return [row["state"] for row in status["halves"]]

    def test_no_picture_of_the_ice_before_the_allowed_time_leaves(self) -> None:
        # What is bought does hold the other ice: the 1200 pictures before 16:20.
        self.assertEqual(red_pictures(Barn.films["early"]), (1200, 1800))
        taken: list[tuple[Record, bytes]] = []

        def take(status: Record) -> None:
            # The half hour is gone before anything is offered.
            self.assertEqual(self.raw(), [])
            for path in ("/cache", "/input/0", "/clip/1", "/piece/8", "/save/raw", "/replay/0.mp4"):
                self.assertEqual(self.api.call("GET", path)[0], 404, path)
            for n, piece in enumerate(status["pieces"]):
                code, data = self.api.call("GET", f"/piece/{n}")
                self.assertEqual(code, 200)
                taken.append((piece, data))
            self.assertEqual(self.api.call("GET", f"/piece/{len(status['pieces'])}")[0], 404)
            self.assertEqual(
                self.api.call("GET", "/piece/0", Range="bytes=10-19"),
                (206, taken[-len(status["pieces"])][1][10:20]),
            )

        result = self.run_job(order(half("16:00", FIRST), half("17:30", FIRST, SECOND)), take)
        self.assertEqual((result["state"], self.states(result)), ("complete", ["stored", "stored"]))
        self.assertEqual(len(taken), 3)
        for piece, data in taken:
            self.assertEqual(
                (piece["bytes"], piece["sha256"]), (len(data), hashlib.sha256(data).hexdigest())
            )
            path = self.root / "taken.mp4"
            path.write_bytes(data)
            red, pictures = red_pictures(path)
            path.unlink()
            self.assertEqual(red, 0)
            self.assertAlmostEqual(pictures, piece["length"], delta=12)
        first, ending, second = (piece for piece, _ in taken)
        self.assertEqual(first["film"], {"sheet": 3, "start": at("16:20")})
        self.assertEqual((first["at"], first["offset"]), (at("16:00"), 0.0))
        self.assertAlmostEqual(first["length"], 600, delta=2)
        self.assertEqual((ending["at"], ending["offset"]), (at("17:30"), 70 * 60.0))
        self.assertEqual((second["film"]["start"], second["offset"]), (at("17:30"), 0.0))
        self.login.assert_called_once_with(*LOGIN.values())

    def test_a_camera_whose_clock_is_early_loses_nothing(self) -> None:
        self.barn.early = 15_230
        taken: list[Record] = []
        result = self.run_job(order(half("16:00", FIRST)), lambda s: taken.extend(s["pieces"]))
        self.assertEqual((result["state"], self.states(result)), ("complete", ["stored"]))
        (piece,) = taken
        # From 16:20, or the first whole picture after it, to the recording's end 14.7 seconds before 16:30.
        self.assertEqual(piece["at"], at("16:00"))
        self.assertAlmostEqual(piece["offset"] + piece["length"], 600 - 14.7, delta=2)

    def test_a_camera_that_broke_off_is_not_bought(self) -> None:
        # The camera stopped 45 s before 20:30. The store would refuse its piece as too short.
        def quote(venue, surface, start, end, *, view):
            listed = source(1, "2027-01-10T20:00:00-08:00")
            listed |= {"surfaceId": surface, "duration": 1_755_000}
            location = Location(venue, surface, "America/Los_Angeles")
            media = select([listed], location, 5, plan_blocks(start, end))
            blocks = tuple(m.block for m in media)
            return Quote(venue, surface, view, blocks, 500, start, end, 8_000_000)

        self.barn.quote = quote
        result = self.run_job(order(half("20:00", GAME)))
        self.assertEqual((self.barn.bought, self.barn.charged_minutes), ([], 0))
        self.assertEqual(self.states(result), ["skipped"])
        self.assertEqual(result["halves"][0]["error"], "not_ready")

    def test_what_the_runner_reads_at_each_step(self) -> None:
        during: dict[str, list[str]] = {}
        self.barn.seen = lambda when: during.update({when: self.states(self.server.status)})
        self.assertEqual(self.post("/save", order(half("20:00", GAME))), 202)
        claim = self.next()
        self.assertEqual((self.states(claim), claim["remaining"]), (["claim"], 500))
        self.assertEqual(self.barn.bought, [])
        self.say(claim, "buy")
        # The same answer again, after a lost reply.
        self.say(claim, "buy")
        self.assertEqual(self.post("/save/word", {"key": claim["key"], "word": "skip"}), 409)
        offered = self.next()
        self.assertEqual(during, {"before": ["buying"], "after": ["bought"]})
        self.assertEqual((self.states(offered), offered["halves"][0]["minutes"]), (["offered"], 30))
        self.assertEqual(self.post("/run", {"kind": "save"}), 409)
        self.assertEqual(self.api.call("PUT", "/input/0", b"film")[0], 409)
        self.say(offered, "stored")
        done = self.next()
        self.assertEqual(
            (done["state"], self.states(done)),
            ("complete", ["stored"]),
        )
        self.over()
        self.assertEqual(self.post("/save", order(half("20:00", GAME))), 202)
        self.assertEqual(self.barn.bought, [at("20:00")])

    def test_the_server_keeps_its_side_of_the_shared_talk(self) -> None:
        for name, talk in TALKS.items():
            with self.subTest(name):
                self.barn.after = self.lose if name == "lost" else None
                self.hold_the_talk(talk)
                self.over()
            # One container has one such job.
            self.server.saving = saving.SaveJob(self.server)
            self.server.worker = None
            self.server.status = dict(self.empty)

    def lose(self) -> None:
        """The download breaks off once it is paid for."""
        self.barn.after = None
        error = LiveBarnError("unavailable")
        error.charged_minutes = 30
        raise error

    def hold_the_talk(self, talk: list[Record]) -> None:
        # A purchase stands still until its state is read.
        still = Semaphore(0)
        self.barn.seen = lambda _: self.assertTrue(still.acquire(timeout=60))
        self.empty = dict(self.server.status)
        keys: dict[str, str] = {}
        size = 0
        for step in talk:
            if step["path"] == "/status":
                status = self.reached(step["answer"])
                want = dict(step["answer"])
                if "key" in want:
                    keys[want["key"]] = status["key"]
                    want["key"] = status["key"]
                if "pieces" in want:
                    # A drawn film's own size and length.
                    made = status["pieces"]
                    size = made[0]["bytes"]
                    for piece, real in zip(want["pieces"], made, strict=True):
                        self.assertAlmostEqual(piece["length"], real["length"], delta=2)
                        self.assertRegex(real["sha256"], "^[0-9a-f]{64}$")
                        piece.update({k: real[k] for k in ("length", "bytes", "sha256")})
                self.assertEqual(status, want)
                if any(row["state"] in ("buying", "bought") for row in want.get("halves", [])):
                    still.release()
            elif step["path"] == "/save/word" or step["path"] == "/save":
                body = dict(step["body"])
                if "key" in body:
                    body["key"] = keys[body["key"]]
                self.assertEqual(self.post(step["path"], body), step["status"])
            else:
                self.assertEqual(step["range"], "bytes=0-2999")
                code, data = self.api.call("GET", step["path"], Range=f"bytes=0-{size - 1}")
                self.assertEqual((code, len(data)), (step["status"], size))
            # One program all along: the runner knows by its mark that nothing began anew.
            for header, value in step.get("headers", {}).items():
                real = self.api.headers[header]
                self.assertTrue(real)
                self.assertEqual(keys.setdefault(value, real), real)

    def reached(self, answer: Record) -> Record:
        """The status, once its half hours stand where the talk has them."""

        def stands() -> bool:
            now = self.server.status
            rows = [row["state"] for row in now.get("halves", [])]
            return (now["state"], rows, "key" in now) == (
                answer["state"],
                [row["state"] for row in answer.get("halves", [])],
                "key" in answer,
            )

        with self.server.lock:
            self.assertTrue(self.server.lock.wait_for(stands, 120), answer)
        return self.status()

    def test_a_failure_before_the_charge_buys_nothing_and_goes_on(self) -> None:
        self.barn.before = LiveBarnError("unavailable")
        result = self.run_job(TWO)
        self.assertEqual(
            (result["state"], self.states(result)), ("complete", ["skipped", "skipped"])
        )
        self.assertEqual(self.barn.bought, [])

    def test_a_charged_half_hour_that_is_lost_says_so(self) -> None:
        self.barn.after = self.lose
        result = self.run_job(TWO)
        self.assertEqual(self.states(result), ["lost", "stored"])
        self.assertEqual(result["halves"][0]["minutes"], 30)

    def test_a_charge_that_nobody_knows_of_ends_the_job(self) -> None:
        self.barn.before = LiveBarnError("charge_unconfirmed")
        self.barn.before.uncertain = True
        result = self.run_job(TWO)
        self.assertEqual((result["state"], result["error"]), ("failed", "charge_unconfirmed"))
        self.assertEqual((self.states(result), len(self.barn.quoted)), (["unsure", "due"], 1))

    def test_any_other_fault_after_the_charge_deletes_the_half_hour(self) -> None:
        def die() -> None:
            raise RuntimeError("private link")

        self.barn.after = die
        result = self.run_job(TWO)
        self.assertEqual(
            (result["error"], self.states(result)), ("processing_failed", ["lost", "due"])
        )

    def test_a_full_disk_leaves_no_raw_film(self) -> None:
        full = OSError(errno.ENOSPC, "No space left on device")
        with patch.object(saving, "cut", side_effect=full):
            result = self.run_job(TWO)
        self.assertEqual((result["error"], self.states(result)), ("storage", ["lost", "due"]))

    def test_a_disk_without_room_is_found_before_the_purchase(self) -> None:
        with patch("shutil.disk_usage", return_value=shutil._ntuple_diskusage(1, 1, 1)):
            result = self.run_job(TWO)
        self.assertEqual((result["error"], self.states(result)), ("storage", ["due", "due"]))
        self.assertEqual(self.barn.bought, [])

    def test_a_cut_that_fails_ends_the_job_before_the_next_purchase(self) -> None:
        with patch.object(saving, "cut", side_effect=saving.CutError("no")):
            result = self.run_job(TWO)
        self.assertEqual((result["error"], self.states(result)), ("cut_failed", ["lost", "due"]))
        self.assertEqual(self.barn.bought, [at("20:00")])

    def test_a_refused_sign_in_has_its_own_word(self) -> None:
        for step, word in (
            ("password", "sign_in_refused"),
            ("unanswered", "sign_in_unanswered"),
            ("sign_in_page", "sign_in_failed"),
            ("token", "sign_in_failed"),
        ):
            with self.subTest(step):
                # A container runs one job.
                self.server.saving, self.server.worker = saving.SaveJob(self.server), None
                refused = LiveBarnError("unauthorized")
                refused.step = step
                self.login.side_effect = refused
                with (
                    patch.object(detection, "_asked", set()),
                    patch.object(detection.chip, "HERE", True),
                    redirect_stderr(io.StringIO()) as said,
                ):
                    result = self.run_job(TWO)
                self.assertEqual((result["error"], self.states(result)), (word, ["due", "due"]))
                # On a chip its log ends with this, for a job that has no use for a finder.
                words = [f"livebarn_refused_{step}", "finder_not_needed"]
                self.assertEqual(said.getvalue().splitlines(), words)
        self.assertEqual(self.barn.quoted, [])

    def test_two_paid_half_hours_lost_in_a_row_end_the_job(self) -> None:
        def die() -> None:
            error = LiveBarnError("unsupported")
            error.charged_minutes = 30
            raise error

        self.barn.after = die
        halves = [half(f"{hour}:00", film("20:00", "20:00", "23:00")) for hour in (20, 21, 22)]
        result = self.run_job(order(*halves))
        self.assertEqual(
            (result["error"], self.states(result)), ("lost_twice", ["lost", "lost", "due"])
        )
        self.assertEqual(len(self.barn.bought), 2)

    def test_a_stored_half_hour_starts_the_count_of_losses_again(self) -> None:
        def die() -> None:
            if len(self.barn.bought) != 2:
                error = LiveBarnError("incomplete")
                error.charged_minutes = 30
                raise error

        self.barn.after = die
        halves = [half(f"{hour}:00", film("20:00", "20:00", "23:00")) for hour in (20, 21, 22)]
        result = self.run_job(order(*halves))
        self.assertEqual(
            (result["state"], self.states(result)), ("complete", ["lost", "stored", "lost"])
        )

    def test_a_film_that_cannot_be_cut_is_named_and_the_others_go_on(self) -> None:
        real = saving.cut

        def one(recording: Path, block: Block, path: Path) -> tuple[float, float]:
            if path.stem == str(at("17:30")):
                raise saving.CutError("no")
            return real(recording, block, path)

        with patch.object(saving, "cut", one):
            result = self.run_job(order(half("17:30", FIRST, SECOND)))
        self.assertEqual((result["state"], self.states(result)), ("complete", ["stored"]))
        self.assertEqual(result["halves"][0]["uncut"], [{"sheet": 3, "start": at("17:30")}])

    def test_a_deletion_that_fails_after_the_store_leaves_it_stored(self) -> None:
        real = shutil.rmtree

        def stuck(path, ignore_errors=False):
            if Path(path).name == "pieces" and not ignore_errors:
                raise OSError("busy")
            real(path, ignore_errors=ignore_errors)

        with patch("shutil.rmtree", stuck):
            result = self.run_job(TWO)
        self.assertEqual((result["error"], self.states(result)), ("storage", ["stored", "due"]))

    def test_only_the_same_order_is_taken_twice(self) -> None:
        self.assertEqual(self.post("/save", TWO), 202)
        self.next()
        self.assertEqual(self.post("/save", TWO), 202)
        self.assertEqual(self.post("/save", order(half("20:00", GAME))), 409)
        self.assertEqual(self.post("/save/word", {"word": "stop"}), 204)
        self.next()
        self.over()

    def test_stop_at_a_claim_buys_nothing(self) -> None:
        self.assertEqual(self.post("/save", TWO), 202)
        claim = self.next()
        self.assertEqual(self.post("/save/word", {"word": "stop"}), 204)
        # The claim is still on the status until the job has woken.
        assert self.server.worker
        self.server.worker.join()
        done = self.status()
        self.assertEqual(
            (done["state"], done["stopped"], self.states(done)), ("complete", True, ["due", "due"])
        )
        self.assertEqual(self.post("/save/word", {"key": claim["key"], "word": "buy"}), 409)
        self.over()
        self.assertEqual(self.barn.bought, [])

    def test_stop_during_a_purchase_waits_for_the_store(self) -> None:
        self.barn.after = lambda: self.server.saving.word({"word": "stop"})
        result = self.run_job(TWO)
        self.assertEqual((self.states(result), result["stopped"]), (["stored", "due"], True))

    def test_skip_goes_on_to_the_next(self) -> None:
        self.assertEqual(self.post("/save", TWO), 202)
        self.say(self.next(), "skip")
        self.say(self.next(), "buy")
        self.say(self.next(), "stored")
        self.assertEqual(self.states(self.next()), ["skipped", "stored"])
        self.over()

    def test_no_word_and_drop_end_the_job(self) -> None:
        with patch.object(saving, "CLAIM_SECONDS", 0):
            self.assertEqual(self.post("/save", TWO), 202)
            with self.server.lock:
                self.server.lock.wait_for(lambda: self.server.status["state"] != "saving", 60)
        done = self.status()
        self.assertEqual((done["error"], self.states(done)), ("no_word", ["due", "due"]))
        self.over()

    def test_pieces_the_store_cannot_take_are_dropped(self) -> None:
        self.assertEqual(self.post("/save", TWO), 202)
        self.say(self.next(), "buy")
        self.say(self.next(), "drop")
        done = self.next()
        self.assertEqual((done["error"], self.states(done)), ("dropped", ["lost", "due"]))
        self.over()

    def test_an_order_is_refused_whole_before_any_sign_in(self) -> None:
        good = half("20:00", GAME)
        for job in (
            order(),
            order(good, good),
            order(good, {**good, "sheet": 4}),
            order(half("20:10", GAME)),
            order(half("16:00", film("16:20", "16:00", "17:32"))),
            order(half("18:00", GAME)),
            {**order(good), "openaiMicros": 0},
            order({**good, "url": "x"}),
        ):
            self.assertEqual(self.post("/save", job), 400, job["halves"])
        self.login.assert_not_called()

    def test_the_other_route_takes_no_such_job(self) -> None:
        """As a program that does not know `/save` ends it: nothing is signed in to."""
        self.assertEqual(self.post("/run", order(half("20:00", GAME))), 202)
        assert self.server.worker
        self.server.worker.join()
        self.assertEqual(self.status()["state"], "failed")
        self.login.assert_not_called()


if __name__ == "__main__":
    unittest.main()
