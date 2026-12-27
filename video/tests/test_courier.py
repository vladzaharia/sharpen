"""The courier against a stand-in app, stand-in walls and a stand-in film program on 127.0.0.1.

The shared examples in test/fixtures/places are walked from the courier's side. No test waits.
"""

from __future__ import annotations

import contextlib
import gzip
import hashlib
import io
import json
import socket
import tarfile
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from places import courier, machine, package, relay, settings
from places.link import Link, Refused

FIXTURES = Path(__file__).parents[2] / "test/fixtures/places"
VALUES = json.loads((FIXTURES / "values.json").read_text())
NAMES = sorted(path.stem for path in FIXTURES.glob("*.json") if path.stem != "values")
NOW = VALUES["until"] / 1000 - 1000


def fixture(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def reply_of(name: str) -> tuple[int, dict, bytes]:
    answer = fixture(name)["answer"]
    body = json.dumps(answer["json"]).encode() if "json" in answer else b""
    return answer["status"], answer["headers"], body or answer.get("text", "").encode()


class Handler(BaseHTTPRequestHandler):
    def do_any(self) -> None:
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        seen = (self.command, self.path, dict(self.headers), body)
        status, headers, data = self.server.answer(seen)
        self.send_response_only(status)
        for name, value in {"Content-Length": str(len(data)), **headers}.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_PUT = do_POST = do_any

    def log_message(self, *_: object) -> None:
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, answer, listening: socket.socket | None = None):
        super().__init__(("127.0.0.1", 0), Handler, bind_and_activate=listening is None)
        if listening:
            self.socket.close()
            self.socket = listening.dup()
            self.server_address = self.socket.getsockname()
        self.answer = answer
        self.thread = threading.Thread(target=self.serve_forever, args=(0.01,), daemon=True)
        self.thread.start()

    def stop(self) -> None:
        self.shutdown()
        self.server_close()


class App:
    """Answers what a test queued, else what it routes by the path, and remembers every ask."""

    def __init__(self) -> None:
        self.seen: list[tuple[str, str, dict, bytes]] = []
        self.queue: list[tuple[int, dict, bytes]] = []
        self.route = lambda seen: (204, {}, b"")
        self.server = Server(self.answer)

    def answer(self, seen) -> tuple[int, dict, bytes]:
        self.seen.append(seen)
        return self.queue.pop(0) if self.queue else self.route(seen)

    def connect(self) -> HTTPConnection:
        return HTTPConnection("127.0.0.1", self.server.server_address[1], timeout=5)


class Program:
    def __init__(self, listening: socket.socket, answer):
        self.token = "t" * 32
        self.asked: list[tuple[str, str, dict, bytes]] = []
        self.answer = answer
        self.server: Server | None = Server(self.serve, listening)

    def serve(self, seen) -> tuple[int, dict, bytes]:
        self.asked.append(seen)
        if seen[2].get("Authorization") != f"Bearer {self.token}":
            return 401, {}, b""
        return self.answer(seen)

    def poll(self) -> int | None:
        return None if self.server else 1

    def die(self) -> None:
        server, self.server = self.server, None
        if server:
            server.stop()


def running(seen) -> tuple[int, dict, bytes]:
    headers = {"Content-Type": "application/json", "X-Hone-Program": VALUES["program"]}
    return 200, headers, b'{"state":"running"}'


class Walls:
    def __init__(self) -> None:
        self.answer = running
        self.good = self.clean = True
        self.programs: list[Program] = []
        self.sweeps = 0
        self.paused: list[bool] = []

    def start(self, program: Path, job: Path, listening: socket.socket) -> Program:
        self.programs.append(Program(listening, self.answer))
        return self.programs[-1]

    def tried(self, program: Path, job: Path, key: Path | None) -> bool:
        return self.good

    def sweep(self) -> bool:
        self.sweeps += 1
        for program in self.programs:
            program.die()
        return self.clean

    def pause(self, on: bool) -> None:
        self.paused.append(on)


class Free:
    def __init__(self) -> None:
        self.says = "free"
        self.busy_with_others = False

    def state(self) -> str:
        return self.says

    def wanted(self) -> bool:
        return self.busy_with_others


def tarball(files: dict[str, bytes], links: dict[str, str] | None = None) -> bytes:
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w") as tar:
        for name, data in files.items():
            member = tarfile.TarInfo(name)
            member.size = len(data)
            tar.addfile(member, io.BytesIO(data))
        for name, target in (links or {}).items():
            member = tarfile.TarInfo(name)
            member.type = tarfile.SYMTYPE
            member.linkname = target
            tar.addfile(member)
    return gzip.compress(raw.getvalue(), mtime=0)


class Case(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name) / "home"
        self.app = App()
        self.addCleanup(self.app.server.stop)
        self.walls = Walls()
        self.addCleanup(self.walls.sweep)
        self.free = Free()
        self.clock = NOW
        self.slept: list[float] = []
        self.said = io.StringIO()
        redirect = contextlib.redirect_stderr(self.said)
        redirect.__enter__()
        self.addCleanup(redirect.__exit__, None, None, None)
        self.courier = self.new_courier()

    def new_courier(self, key: str = VALUES["key"]) -> courier.Courier:
        return courier.Courier(
            self.home,
            Link(self.sleep, self.app.connect),
            self.walls,
            self.free,
            key=key,
            now=lambda: self.clock,
            local=("127.0.0.1", 0),
        )

    def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)
        self.clock += seconds

    def install(self, name: str = VALUES["package"]) -> None:
        (self.courier.packages.folder / name).mkdir(exist_ok=True)
        (self.home / "current").write_text(name)

    def job(self, lease: str = VALUES["lease"], secret: str = VALUES["pass"]) -> courier.Job:
        return courier.Job(self.courier, lease, secret, VALUES["until"] / 1000)

    def assert_asked(self, name: str, seen: tuple) -> None:
        """The request is the example's, byte for byte where the example has bytes."""
        wanted = fixture(name)["request"]
        method, path, headers, body = seen
        self.assertEqual((method, path), (wanted["method"], wanted["path"]))
        self.assertEqual(headers["Host"], wanted["host"])
        for key, value in wanted["headers"].items():
            self.assertEqual(headers.get(key), value, key)
        extra = set(headers) - set(wanted["headers"]) - {"Host", "Accept-Encoding"}
        self.assertLessEqual(extra, {"Content-Length"})
        if "json" in wanted:
            self.assertEqual(json.loads(body), wanted["json"])
        else:
            self.assertEqual(body, wanted.get("text", "").encode())


# What each example is to the courier. A new example without a line here fails the walk.
WORK = {
    "work-job": "take",
    "work-nothing": "none",
    "work-busy": "none",
    "work-paused": "none",
    "work-no-package": "none",
    "work-older-package": "none",
    "work-wrong-key": "refused",
    "work-lease-pass": "refused",
}
BEGIN = ["begin", "begin-again", "begin-other-package", "begin-other-program"]
CALLS = [
    "calls",
    "calls-nothing",
    "calls-more",
    "calls-drop",
    "calls-paused",
    "calls-before-begin",
    "ended",
    "ended-foreign-pass",
    "refused-foreign-pass",
    "refused-foreign-runner",
    "refused-unknown-lease",
    "refused-key-as-pass",
    "unavailable",
]
BODIES = ["call-body", "call-body-gone", "call-body-none"]
ANSWERS = [
    "answer",
    "answer-again",
    "answer-again-other",
    "answer-empty",
    "answer-gone",
    "answer-no-program",
    "answer-other-piece",
    "answer-same-piece",
    "answer-first-piece",
    "answer-last-piece",
    "ended-answer",
]
ENDS = [
    "end-walls",
    "end-busy",
    "end-program",
    "end-stopped",
    "end-before-begin",
    "ended-end",
]
# Requests the courier never makes. What counts is what it does with such an answer.
NEVER = [
    "work-malformed",
    "begin-no-walls",
    "calls-malformed",
    "calls-other-state",
    "answer-fifth-piece",
    "answer-malformed",
    "answer-no-length",
    "answer-other-count",
    "answer-status-high",
    "answer-status-low",
    "answer-status-word",
    "answer-too-large",
    "end-malformed",
    "json-malformed",
    "json-no-length",
    "json-too-large",
    "refused-host",
    "refused-large-answer",
    "refused-large-body",
    "refused-malformed-answer",
    "refused-malformed-body",
    "refused-malformed-lease",
    "refused-malformed-pass",
    "refused-method",
    "refused-no-pass",
    "refused-origin",
    "refused-path",
]
# The app's requests to a card. The courier gets what is in their body.
STARTS = ["start", "start-no-room", "start-other-package", "start-wrong-token"]


class Examples(Case):
    def test_every_example_has_a_place(self) -> None:
        listed = [*WORK, *BEGIN, *CALLS, *BODIES, *ANSWERS, *ENDS, *NEVER, *STARTS]
        self.assertEqual(sorted(listed), NAMES)
        self.assertEqual(settings.HOST, VALUES["host"])

    def test_work(self) -> None:
        for name, kind in WORK.items():
            with self.subTest(name):
                wanted = fixture(name)["request"]
                key = wanted["headers"]["Authorization"].removeprefix("Bearer ")
                self.courier = self.new_courier(key)
                self.app.queue = [reply_of(name)]
                reply = self.courier.work(wanted["json"]["state"], wanted["json"]["package"])
                self.assert_asked(name, self.app.seen[-1])
                self.assertEqual(reply.status, fixture(name)["answer"]["status"])
                if kind == "take":
                    handed = courier.parsed(reply.data)
                    with mock.patch.object(self.courier, "run_lease") as run:
                        self.courier.take(handed, VALUES["package"])
                    self.assertEqual(run.call_args.args[:2], (VALUES["lease"], VALUES["pass"]))
                    self.assertEqual(run.call_args.args[4], VALUES["until"] / 1000)

    def test_begin(self) -> None:
        for name in BEGIN:
            with self.subTest(name):
                sent = fixture(name)["request"]["json"]
                self.app.queue = [reply_of(name)]
                job = self.job()
                went = job.begin(sent["package"], sent["program"])
                self.assert_asked(name, self.app.seen[-1])
                good = fixture(name)["answer"]["status"] == 200
                self.assertEqual(went, good)
                self.assertEqual((job.stopped.is_set(), job.why), (not good, None))

    def test_calls(self) -> None:
        for name in CALLS:
            with self.subTest(name):
                wanted = fixture(name)["request"]
                lease = wanted["path"].split("/")[4]
                job = self.job(lease, wanted["headers"]["Authorization"].removeprefix("Bearer "))
                have = wanted["path"].split("have=")[1]
                job.have = dict.fromkeys(filter(None, have.split(",")))
                job.seen = set(job.have)
                self.app.queue = [reply_of(name)]
                if name == "unavailable":
                    self.app.queue.append(reply_of("calls-nothing"))
                before = len(self.app.seen)
                found = job.next_calls(wanted["headers"]["X-State"] == "paused")
                self.assert_asked(name, self.app.seen[before])
                status = fixture(name)["answer"]["status"]
                if status in (404, 410):
                    self.assertEqual((job.stopped.is_set(), job.why), (True, None))
                elif status == 409:
                    self.assertEqual((job.stopped.is_set(), job.why), (True, "program"))
                else:
                    self.assertFalse(job.stopped.is_set())
                if name == "calls":
                    self.assertEqual([call.id for call in found], [VALUES["call"], VALUES["other"]])
                    self.assertEqual(found[1].headers["X-Hone-Part"], "finder")
                if name == "calls-more":
                    self.assertEqual([call.id for call in found], [VALUES["other"]])
                if name == "calls-drop":
                    self.assertNotIn(VALUES["gone"], job.have)

    def test_call_bodies(self) -> None:
        sha = fixture("calls")["answer"]["json"]["calls"][1]["sha"]
        for name in BODIES:
            with self.subTest(name):
                called = fixture(name)["request"]["path"].rsplit("/", 1)[1]
                call = relay.Call(called, "PUT", f"/weights/{sha}", "", 7, sha)
                (self.courier.weights / sha).unlink(missing_ok=True)
                self.app.queue = [reply_of(name)]
                job = self.job()
                path = job.body(call, self.courier.calls / "body")
                self.assert_asked(name, self.app.seen[-1])
                self.assertFalse(job.stopped.is_set())
                if name == "call-body":
                    self.assertEqual(path.read_bytes(), b"weights")
                else:
                    self.assertIsNone(path)

    def test_answers(self) -> None:
        program = {"X-Hone-Program": VALUES["program"]}
        whole = b'{"state":"running"}'
        for name in ANSWERS:
            with self.subTest(name):
                wanted = fixture(name)["request"]
                called = wanted["path"].split("/calls/")[1].split("?")[0]
                data, size = wanted.get("text", "").encode(), settings.PIECE
                status = int(wanted["headers"]["X-Status"])
                if name in ("answer-first-piece", "answer-same-piece", "answer-last-piece"):
                    data, size = whole, 10  # The same two pieces, one byte apart.
                elif name == "answer-other-piece":
                    data, size = data + b" " * 7, len(data)
                said = relay.Said(status, "application/json", len(data), program)
                if status == 599:
                    said = relay.Said()
                (self.courier.calls / "answer").write_bytes(data)
                before = len(self.app.seen)
                self.app.queue = [reply_of(name)]
                if name == "answer-last-piece":
                    self.app.queue.insert(0, reply_of("answer-first-piece"))
                elif size == 10:
                    self.app.queue.append((204, {}, b""))
                job = self.job()
                with mock.patch.object(settings, "PIECE", size):
                    job.upload(called, said, self.courier.calls / "answer")
                at = before + (name == "answer-last-piece")
                if size == 10:
                    method, path, headers, body = self.app.seen[at]
                    self.assertEqual((method, path), (wanted["method"], wanted["path"]))
                    for key in ("Authorization", "X-Status", "Content-Type", "X-Hone-Program"):
                        self.assertEqual(headers[key], wanted["headers"][key])
                    self.assertEqual(headers["Content-Length"], str(len(body)))
                else:
                    self.assert_asked(name, self.app.seen[at])
                if fixture(name)["answer"]["status"] == 410:
                    self.assertEqual((job.stopped.is_set(), job.why), (True, None))
                else:
                    self.assertFalse(job.stopped.is_set())
                if fixture(name)["answer"]["status"] == 409:
                    self.assertEqual(len(self.app.seen), before + 1)

    def test_ends(self) -> None:
        for name in ENDS:
            with self.subTest(name):
                job = self.job()
                job.why = fixture(name)["request"]["json"]["why"]
                before = len(self.app.seen)
                self.app.queue = [reply_of(name)]
                job.tell_end()
                self.assert_asked(name, self.app.seen[before])
                self.assertEqual(len(self.app.seen), before + 1)

    def test_answers_to_what_is_never_sent(self) -> None:
        for name in NEVER:
            status = fixture(name)["answer"]["status"]
            with self.subTest(name):
                job = self.job()
                self.app.queue = [reply_of(name)]
                job.next_calls(False)
                self.assertTrue(job.stopped.is_set())
                self.assertEqual(job.why, None if status in (404, 410) else "program")
        for seen in self.app.seen:
            self.assertEqual(seen[2]["Host"], VALUES["host"])
            self.assertFalse({"Cookie", "Origin"} & set(seen[2]))
            self.assertIn(seen[0], {"GET", "POST", "PUT"})

    def test_a_start_has_what_one_job_takes(self) -> None:
        for name in STARTS:
            body = fixture(name)["request"]["json"]
            self.assertTrue(courier.LEASE.fullmatch(body["lease"]))
            self.assertTrue(courier.SECRET.fullmatch(body["pass"]))
            self.assertTrue(package.HASH.fullmatch(body["package"]))


class Jobs(Case):
    """Whole jobs, from the ask to the end."""

    def setUp(self) -> None:
        super().setUp()
        self.install()
        self.calls = [fixture("calls")["answer"]["json"]["calls"]]
        self.on_calls = lambda: None
        self.app.route = self.route

    def route(self, seen) -> tuple[int, dict, bytes]:
        method, path = seen[:2]
        if path == "/api/film/work":
            return reply_of("work-job")
        if path.endswith("/begin"):
            return reply_of("begin")
        if "calls?have=" in path:
            self.on_calls()
            if self.calls:
                body = {"calls": self.calls.pop(0), "drop": []}
                return 200, {}, json.dumps(body).encode()
            return reply_of("ended") if len(self.answered()) >= 2 else (204, {}, b"")
        if method == "GET":
            return reply_of("call-body")
        return 204, {}, b""

    def answered(self) -> list[tuple]:
        return [seen for seen in self.app.seen if seen[0] == "PUT"]

    def ends(self) -> list[str]:
        return [json.loads(seen[3])["why"] for seen in self.app.seen if seen[1].endswith("/end")]

    def assert_clean(self) -> None:
        self.assertEqual(list(self.courier.jobs.iterdir()), [])
        self.assertEqual(list(self.courier.calls.iterdir()), [])
        self.assertTrue(all(program.poll() == 1 for program in self.walls.programs))
        self.assertFalse(self.courier.dirty)

    def test_a_job_until_the_lease_is_gone(self) -> None:
        self.assertEqual(self.courier.ask(), 0)
        asked = self.walls.programs[0].asked
        put = next(seen for seen in asked if seen[0] == "PUT")
        self.assertEqual(put[3], b"weights")
        self.assertEqual(put[2]["X-Hone-File"], "finder.onnx")
        statuses = {seen[1].split("?")[0][-16:]: seen[2]["X-Status"] for seen in self.answered()}
        self.assertEqual(statuses, {VALUES["call"]: "200", VALUES["other"]: "200"})
        self.assertEqual(self.ends(), [])
        self.assert_clean()
        for secret in ("key", "pass", "lease", "program"):
            self.assertNotIn(VALUES[secret], self.said.getvalue())
        self.assertRegex(self.said.getvalue(), r"\A([a-z_]+( \d+)*\n)+\Z")
        kept = [file.name for file in self.courier.weights.iterdir()]
        self.assertEqual(kept, [self.calls_sha()])

    def calls_sha(self) -> str:
        return fixture("calls")["answer"]["json"]["calls"][1]["sha"]

    def test_a_kept_weight_is_not_fetched_again(self) -> None:
        (self.courier.weights / self.calls_sha()).write_bytes(b"weights")
        self.courier.ask()
        self.assertFalse([seen for seen in self.app.seen if "/calls/f" in seen[1] and not seen[3]])

    def test_a_program_that_dies(self) -> None:
        self.calls = []
        self.on_calls = lambda: self.walls.programs[-1].die()
        self.courier.ask()
        self.assertEqual(self.ends(), ["program"])
        self.assert_clean()

    def test_a_program_without_its_mark(self) -> None:
        self.walls.answer = lambda seen: (200, {}, b"{}")
        self.courier.ask()
        self.assertFalse([seen for seen in self.app.seen if seen[1].endswith("/begin")])
        self.assertEqual(self.ends(), ["program"])
        self.assert_clean()

    def test_walls_that_do_not_hold(self) -> None:
        self.walls.good = False
        self.courier.run_lease(
            VALUES["lease"], VALUES["pass"], VALUES["package"], self.home, self.clock + 60
        )
        self.assertEqual(self.walls.programs, [])
        self.assertEqual(self.ends(), ["walls"])

    def test_told_to_stop(self) -> None:
        def stop() -> None:
            raise KeyboardInterrupt

        house = mock.patch.object(courier.Job, "house", lambda _: stop())
        with house, self.assertRaises(KeyboardInterrupt):
            self.courier.ask()
        self.assertEqual(self.ends(), ["stopped"])
        self.assert_clean()

    def test_the_end_of_the_lease_time(self) -> None:
        self.calls = []

        def late() -> None:
            self.clock = VALUES["until"] / 1000

        self.on_calls = late
        self.courier.ask()
        self.assertEqual(self.ends(), [])
        self.assert_clean()

    def test_wanted_for_something_else(self) -> None:
        self.calls = [[]]
        self.free.busy_with_others = True
        self.courier.ask()
        states = {seen[2]["X-State"] for seen in self.app.seen if "calls?" in seen[1]}
        self.assertEqual(states, {"paused"})
        self.assertEqual(self.walls.paused, [True])

    def test_a_call_the_program_may_not_be_asked(self) -> None:
        bad = {"id": VALUES["call"], "method": "GET", "path": "/ask?by=1", "type": "", "length": 0}
        self.calls = [[bad]]

        def once() -> None:
            if not self.calls and self.answered():
                self.walls.programs[-1].die()

        self.on_calls = once
        self.courier.ask()
        self.assertEqual(self.answered()[0][2]["X-Status"], "599")
        self.assertEqual([seen[1] for seen in self.walls.programs[0].asked], ["/status"])


class Refusals(Case):
    def test_a_restart_in_the_middle(self) -> None:
        self.install()
        (self.courier.jobs / "old" / "deep").mkdir(parents=True)
        (self.courier.calls / "old.body").write_bytes(b"film")
        again = self.new_courier()
        again.ask()
        self.assertEqual(self.walls.sweeps >= 1, True)
        self.assertEqual(list(again.jobs.iterdir()) + list(again.calls.iterdir()), [])
        self.assertEqual(json.loads(self.app.seen[-1][3])["state"], "free")

    def test_not_free_while_a_process_of_the_film_stays(self) -> None:
        self.install()
        self.walls.clean = False
        self.courier.ask()
        self.assertEqual(json.loads(self.app.seen[-1][3])["state"], "busy")

    def test_retries(self) -> None:
        self.app.queue = [reply_of("unavailable")] * 6 + [(204, {}, b"")]
        job = self.job()
        self.assertEqual(job.send("GET", "calls?have=", {}).status, 204)
        self.assertEqual(self.slept, [1, 2, 4, 8, 15, 15])

    def test_waits_between_asks_that_fail(self) -> None:
        self.app.queue = [(503, {}, b"")] * 3
        self.assertEqual([self.courier.ask() for _ in range(3)], [1, 2, 4])
        self.assertEqual(self.courier.ask(), settings.ASK_EVERY)

    def test_end_is_tried_a_few_times(self) -> None:
        self.app.route = lambda seen: (503, {}, b"")
        job = self.job()
        job.why = "program"
        job.tell_end()
        self.assertEqual(len(self.app.seen), settings.END_TRIES)

    def test_a_piece_sent_twice(self) -> None:
        (self.courier.calls / "answer").write_bytes(b"0123456789")
        self.app.queue = [(503, {}, b""), (204, {}, b""), (204, {}, b"")]
        said = relay.Said(200, "text/plain", 10, {"X-Hone-Part": "a"})
        with mock.patch.object(settings, "PIECE", 6):
            self.job().upload(VALUES["call"], said, self.courier.calls / "answer")
        first, again, last = self.app.seen
        self.assertEqual((first[1], first[3]), (again[1], again[3]))
        self.assertEqual([first[3], last[3]], [b"012345", b"6789"])
        same = [{**seen[2], "Content-Length": ""} for seen in self.app.seen]
        self.assertEqual(same, [same[0]] * 3)
        self.assertEqual({seen[1].split("&of=")[1] for seen in self.app.seen}, {"2"})

    def test_the_door_refuses_an_answer(self) -> None:
        for name in ("answer-malformed", "answer-too-large"):
            with self.subTest(name):
                (self.courier.calls / "answer").write_bytes(b"film")
                before = len(self.app.seen)
                self.app.queue = [reply_of(name), (204, {}, b"")]
                job = self.job()
                job.upload(VALUES["call"], relay.Said(200, "", 4), self.courier.calls / "answer")
                self.assertEqual(len(self.app.seen), before + 2)
                self.assert_asked("answer-no-program", self.app.seen[-1])
                self.assertFalse(job.stopped.is_set())
        before = len(self.app.seen)
        self.app.queue = [reply_of("answer-too-large")] * 2
        job = self.job()
        job.upload(VALUES["call"], relay.Said(200, "", 4), self.courier.calls / "answer")
        self.assertEqual((len(self.app.seen), job.why), (before + 2, "program"))

    def test_only_one_query(self) -> None:
        by = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"
        self.assertTrue(relay.allowed("GET", f"/ask?by={by}"))
        for method, path in [
            ("POST", f"/ask?by={by}"),
            ("GET", f"/ask?by={by}&x=1"),
            ("GET", f"/ask?by={by}\n"),
            ("GET", f"/ask?by={by.upper()}"),
            ("GET", f"/status?by={by}"),
            ("GET", "/status?x=1"),
            ("GET", "//sharpen.here/status"),
            ("GET", "/status/../run"),
            ("GET", "https://sharpen.here/status"),
            ("DELETE", "/status"),
            ("GET", "/run"),
        ]:
            self.assertFalse(relay.allowed(method, path), path)

    def test_no_redirect_is_followed(self) -> None:
        other = App()
        self.addCleanup(other.server.stop)
        away = {"Location": f"http://127.0.0.1:{other.server.server_address[1]}/"}
        self.install()
        self.app.queue = [(302, away, b"")]
        self.courier.ask()
        self.app.queue = [(307, away, b"")]
        self.assertFalse(self.courier.packages.fetch("a" * 64))
        self.assertEqual(other.seen, [])

    def test_an_answer_too_large(self) -> None:
        self.app.queue = [(200, {}, b"x" * (settings.MAX_JSON + 1))]
        with self.assertRaises(Refused):
            self.courier.work("free", None)

    def test_malformed_work(self) -> None:
        for handed in [
            {},
            {"lease": "../x", "pass": VALUES["pass"], "until": 1},
            {"lease": VALUES["lease"], "pass": "short", "until": 1},
            {"lease": VALUES["lease"], "pass": VALUES["pass"], "until": "1"},
        ]:
            with mock.patch.object(self.courier, "run_lease") as run:
                self.courier.take(handed, VALUES["package"])
            run.assert_not_called()

    def test_the_key_file(self) -> None:
        key = self.home / "key"
        key.write_text(VALUES["key"] + "\n")
        key.chmod(0o644)
        with self.assertRaisesRegex(SystemExit, "key_file_open"):
            courier.read_key(key)
        key.chmod(0o600)
        self.assertEqual(courier.read_key(key), VALUES["key"])
        key.write_text("no key")
        with self.assertRaisesRegex(SystemExit, "key_malformed"):
            courier.read_key(key)


class Answers(Case):
    """What the program says, and when there is nothing to send."""

    def forward(self, answer, path: str = "/status") -> relay.Said:
        listening = socket.create_server(("127.0.0.1", 0))
        program = Program(listening, answer)
        listening.close()
        self.addCleanup(program.die)
        address = program.server.server_address
        call = relay.Call(VALUES["call"], "GET", path, "", 0)
        return relay.forward(address, program.token, call, None, self.courier.calls / "answer")

    def test_a_status_without_a_body_that_has_one(self) -> None:
        said = self.forward(lambda seen: (204, {"Content-Length": "5"}, b"hello"))
        self.assertEqual((said.status, said.size), (599, 0))
        self.assertEqual(self.forward(lambda seen: (204, {}, b"")).status, 204)

    def test_more_than_four_pieces(self) -> None:
        with mock.patch.object(settings, "PIECE", 2):
            said = self.forward(lambda seen: (200, {}, b"123456789"))
        self.assertEqual((said.status, said.size), (599, 0))

    def test_no_program(self) -> None:
        call = relay.Call(VALUES["call"], "GET", "/status", "", 0)
        with socket.create_server(("127.0.0.1", 0)) as free:
            address = free.getsockname()
        said = relay.forward(address, "t", call, None, self.courier.calls / "answer")
        self.assertEqual(said.status, 599)


class Packages(Case):
    def serve(self, data: bytes) -> str:
        name = hashlib.sha256(data).hexdigest()
        self.app.route = lambda seen: (200, {}, data)
        return name

    def test_fetched_checked_and_two_kept(self) -> None:
        packages = self.courier.packages
        names = []
        for number in b"123":
            names.append(self.serve(tarball({"processor/__main__.py": bytes([number])})))
            self.assertTrue(packages.fetch(names[-1]))
            self.assertEqual(self.app.seen[-1][1], f"/film/{names[-1]}.tar.gz")
            self.assertNotIn("Authorization", self.app.seen[-1][2])
        self.assertEqual(packages.reported(), names[-1])
        self.assertEqual({folder.name for folder in packages.folder.iterdir()}, set(names[1:]))

    def assert_not_taken(self, name: str) -> None:
        self.assertFalse(self.courier.packages.fetch(name))
        self.assertEqual(list(self.courier.packages.folder.iterdir()), [])
        self.assertIsNone(self.courier.packages.reported())

    def test_another_hash(self) -> None:
        self.serve(tarball({"a": b"1"}))
        self.assert_not_taken("0" * 64)

    def test_too_large(self) -> None:
        name = self.serve(tarball({"a": b"1"}))
        with mock.patch.object(settings, "MAX_PACKAGE", 10):
            self.assert_not_taken(name)

    def test_too_large_unpacked(self) -> None:
        name = self.serve(tarball({"a": b"0" * 1000}))
        with mock.patch.object(settings, "MAX_UNPACKED", 999):
            self.assert_not_taken(name)

    def test_a_path_that_leaves_its_folder(self) -> None:
        for files in ({"../../out": b"1"}, {"a/../../../out": b"1"}):
            self.assert_not_taken(self.serve(tarball(files)))
        self.assert_not_taken(self.serve(tarball({}, {"link": "/etc"})))
        self.assertEqual(list(self.home.parent.rglob("out")), [])

    def test_needs_that_are_not_installed(self) -> None:
        name = self.serve(tarball({package.NEEDS: b"numpy==2\n"}))
        self.assertTrue(self.courier.packages.fetch(name))
        self.assertIsNone(self.courier.packages.reported())
        (self.home / package.NEEDS).write_bytes(b"numpy==2\n")
        self.assertEqual(self.courier.packages.reported(), name)

    def test_one_the_walls_do_not_hold_around(self) -> None:
        name = self.serve(tarball({"a": b"1"}))
        self.walls.good = False
        self.assert_not_taken(name)
        asked = len(self.app.seen)
        self.assertFalse(self.courier.packages.fetch(name))
        self.assertEqual(len(self.app.seen), asked)

    def test_taken_when_work_names_it(self) -> None:
        data = tarball({"a": b"1"})
        name = hashlib.sha256(data).hexdigest()
        self.app.queue = [(204, {"X-Package": name}, b""), (200, {}, data)]
        self.assertEqual(self.courier.ask(), 0)
        self.assertEqual(json.loads(self.app.seen[0][3])["package"], None)
        self.assertEqual(self.courier.packages.current(), name)


class Room(unittest.TestCase):
    def test_wanted_is_another_users_ffmpeg(self) -> None:
        def said(*command: str) -> str:
            return "7\n" if "-u" in command else said.every

        said.every = "7\n"
        with mock.patch.object(machine, "_said", said):
            self.assertFalse(machine.Machine(Path()).wanted())
            said.every = "7\n8\n"
            self.assertEqual(machine.Machine(Path()).state(), "paused")


if __name__ == "__main__":
    unittest.main()
