"""The courier against a stand-in app, stand-in walls and a stand-in film program on 127.0.0.1.

The shared examples in test/fixtures/places are walked from the courier's side. No test waits.
"""

from __future__ import annotations

import contextlib
import errno
import fcntl
import gzip
import hashlib
import io
import itertools
import json
import os
import re
import socket
import subprocess
import tarfile
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from places import courier, house, job, locks, machine, package, relay, report, settings
from places.link import Full, Link, Refused, exchange, store

FIXTURES = Path(__file__).parents[2] / "test/fixtures/places"
VALUES = json.loads((FIXTURES / "values.json").read_text())
NAMES = sorted(path.stem for path in FIXTURES.glob("*.json") if path.stem != "values")
NOW = VALUES["until"] / 1000 - 1000
START = threading.Thread.start


def fixture(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def reply_of(name: str) -> tuple[int, dict, bytes]:
    answer = fixture(name)["answer"]
    compact = (",", ":")  # As the app writes it: the examples' lengths are of this.
    body = json.dumps(answer["json"], separators=compact).encode() if "json" in answer else b""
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
        self.tries: list[str] = []
        self.kinds: list[str] = []

    def start(self, program: Path, job: Path, listening: socket.socket, kind: str) -> Program:
        self.kinds.append(kind)
        self.programs.append(Program(listening, self.answer))
        return self.programs[-1]

    def tried(
        self,
        program: Path,
        job: Path,
        key: Path | None,
        kept: Path | None = None,
        kind: str = "film",
    ) -> bool:
        self.tries.append(kind)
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
        self.full = self.broken = False
        self.found = {"why": "none", "disk": 40, "memory": 16, "heat": "cool"}

    def state(self) -> str:
        return self.says

    def watch(self, now):
        def seen() -> machine.Seen:
            if self.broken:
                raise OSError("look")
            if self.full:
                return machine.Seen("end")
            return machine.Seen("pause" if self.busy_with_others else "go", 1.0)

        return seen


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
        tick = mock.patch.object(settings, "TICK", 0.005)
        tick.start()
        self.addCleanup(tick.stop)
        look = mock.patch.object(settings, "LOOK", 0.005)
        look.start()
        self.addCleanup(look.stop)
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
            Link(self.sleep, self.app.connect, lambda: self.clock),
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
            expected = wanted["json"]
            if "report" in expected:  # The examples were made with the first courier.
                expected["report"]["courier"] = settings.VERSION
            self.assertEqual(json.loads(body), expected)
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
    "calls-asked",
    "calls-before-begin",
    "ended",
    "ended-delivered",
    "ended-foreign-pass",
    "refused-foreign-pass",
    "refused-foreign-runner",
    "refused-unknown-lease",
    "refused-key-as-pass",
    "unavailable",
]
BODIES = ["call-body", "call-body-gone", "call-body-none"]
POSTED = ["call-body-run", "call-body-authorize", "call-body-answer"]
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
    "answer-other-count",
    "answer-other-status",
    "answer-other-type",
    "answer-other-headers",
    "answer-other-program",
    "answer-broke-off",
    "answer-run",
    "answer-ask-none",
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
    "refused-unknown-host",
]
# The app's requests to a card. The courier gets what is in their body.
STARTS = ["start", "start-no-room", "start-other-package", "start-wrong-token"]


def own_form(request: dict) -> bool:
    """Whether the courier, holding the right secrets or wrong ones, could send this."""
    headers, path, method = dict(request["headers"]), request["path"], request["method"]
    secret = headers.pop("Authorization", "").removeprefix("Bearer ")
    if request["host"] != settings.HOST or not courier.SECRET.fullmatch(secret):
        return False
    if {"Cookie", "Origin"} & set(headers):
        return False
    size = int(headers.get("Content-Length", -1))
    body = request.get("json")
    if path == "/api/film/work":
        return method == "POST" and body["state"] in ("free", "busy", "paused") and size <= 400
    found = re.fullmatch(r"/api/film/leases/([^/]+)/(.*)", path)
    if not found or not courier.LEASE.fullmatch(found[1]):
        return False
    door = found[2]
    if method == "GET":
        ids = r"([0-9a-f]{16}(,[0-9a-f]{16})*)?"
        if re.fullmatch(f"calls\\?have={ids}", door):
            return headers.get("X-State") in ("working", "paused")
        return bool(re.fullmatch(r"calls/[0-9a-f]{16}", door))
    if method == "POST" and door == "begin":
        keys = {"protocol", "asks", "package", "program", "walls"}
        return 0 <= size <= 200 and set(body) == keys and body["walls"] is True
    if method == "POST" and door == "end":
        return size >= 0 and body["why"] in ("walls", "busy", "program", "stopped")
    piece = re.fullmatch(r"calls/[0-9a-f]{16}\?piece=(\d)&of=(\d)", door)
    if method != "PUT" or not piece:
        return False
    status = headers.get("X-Status", "")
    return (
        1 <= int(piece[1]) <= int(piece[2]) <= settings.PIECES
        and status.isdigit()
        and 200 <= int(status) <= 599
        and 0 <= size <= settings.PIECE
    )


class Examples(Case):
    def test_every_example_has_a_place(self) -> None:
        listed = [*WORK, *BEGIN, *CALLS, *BODIES, *POSTED, *ANSWERS, *ENDS, *NEVER, *STARTS]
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
                if wanted["headers"].get("X-State") == "paused":
                    job.running.clear()
                self.app.queue = [reply_of(name)]
                if name == "unavailable":
                    self.app.queue.append(reply_of("calls-nothing"))
                before = len(self.app.seen)
                found = job.next_calls()
                self.assert_asked(name, self.app.seen[before])
                status = fixture(name)["answer"]["status"]
                if status in (404, 410):
                    self.assertEqual((job.stopped.is_set(), job.why), (True, None))
                    self.assertEqual(job.delivered, name == "ended-delivered")
                elif status == 409:
                    self.assertEqual((job.stopped.is_set(), job.why), (True, "program"))
                else:
                    self.assertFalse(job.stopped.is_set())
                if name == "calls":
                    self.assertEqual([call.id for call in found], [VALUES["call"], VALUES["other"]])
                    self.assertEqual(found[1].headers["X-Hone-Part"], "finder")
                if name == "calls-more":
                    self.assertEqual([call.id for call in found], [VALUES["other"]])
                if name == "calls-asked":
                    asked = fixture(name)["answer"]["json"]["calls"]
                    self.assertEqual(
                        [(c.id, c.method, c.path, c.type, c.length) for c in found],
                        [tuple(about.values()) for about in asked],
                    )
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

    def test_posted_bodies(self) -> None:
        asked = fixture("calls-asked")["answer"]["json"]["calls"]
        for name in POSTED:
            with self.subTest(name):
                called = fixture(name)["request"]["path"].rsplit("/", 1)[1]
                call = relay.call_of(next(about for about in asked if about["id"] == called))
                self.app.queue = [reply_of(name)]
                job = self.job()
                path = job.body(call, self.courier.calls / "body")
                self.assert_asked(name, self.app.seen[-1])
                self.assertEqual(path.read_bytes(), reply_of(name)[2])
                self.assertEqual(path.stat().st_size, call.length)

    def test_answers(self) -> None:
        for name in ANSWERS:
            with self.subTest(name):
                wanted = fixture(name)["request"]
                called = wanted["path"].split("/calls/")[1].split("?")[0]
                data = wanted.get("text", "").encode()
                about = dict(wanted["headers"])
                del about["Authorization"], about["Content-Length"]
                (self.courier.calls / "answer").write_bytes(data)
                before = len(self.app.seen)
                self.app.queue = [reply_of(name)]
                job = self.job()
                if not wanted["path"].endswith("&of=1"):
                    k, of = (
                        int(part.split("=")[1]) for part in wanted["path"].split("?")[1].split("&")
                    )
                    job.piece(called, k, of, about, data, len(data))
                else:
                    status = int(about.pop("X-Status"))
                    kind = about.pop("Content-Type", "")
                    said = relay.Said(status, kind, len(data), about)
                    if status == 599:
                        self.assertEqual((kind, data, about), ("", b"", {}))
                        said = relay.Said()
                    job.upload(called, said, self.courier.calls / "answer")
                self.assert_asked(name, self.app.seen[before])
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

    def test_what_is_never_sent(self) -> None:
        for name in NAMES:
            if name in STARTS:
                continue
            with self.subTest(name):
                self.assertEqual(own_form(fixture(name)["request"]), name not in NEVER)

    def test_answers_to_what_is_never_sent(self) -> None:
        for name in NEVER:
            status = fixture(name)["answer"]["status"]
            with self.subTest(name):
                job = self.job()
                self.app.queue = [reply_of(name)]
                job.next_calls()
                self.assertTrue(job.stopped.is_set())
                self.assertEqual(job.why, None if status in (404, 410) else "program")
        for seen in self.app.seen:
            self.assertEqual(seen[2]["Host"], VALUES["host"])
            self.assertFalse({"Cookie", "Origin"} & set(seen[2]))
            self.assertIn(seen[0], {"GET", "POST", "PUT"})

    def test_a_start_has_what_one_job_takes(self) -> None:
        for name in STARTS:
            with mock.patch.object(self.courier, "run_lease") as run:
                self.courier.take(
                    fixture(name)["request"]["json"] | {"until": 1}, VALUES["package"]
                )
            self.assertEqual(run.call_args.args[:2], (VALUES["lease"], VALUES["pass"]))
            body = fixture(name)["request"]["json"]
            self.assertTrue(courier.LEASE.fullmatch(body["lease"]))
            self.assertTrue(courier.SECRET.fullmatch(body["pass"]))
            self.assertTrue(package.HASH.fullmatch(body["package"]))


class Leased(Case):
    """A package that is there, and an app that hands out a job."""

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
            return reply_of("ended-delivered") if len(self.answered()) >= 2 else (204, {}, b"")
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


class Jobs(Leased):
    """Whole jobs, from the ask to the end."""

    def test_a_job_handed_out_as_an_update_begins_goes_back(self) -> None:
        mark = self.courier.updating = self.home.parent / "updating"
        mark.touch()
        route = self.app.route
        with mark.open() as held:

            def locks_then_hands_out(seen):
                fcntl.flock(held, fcntl.LOCK_EX)
                return route(seen)

            self.app.route = locks_then_hands_out
            self.assertEqual(self.courier.ask(), settings.ASK_EVERY)
        self.assertEqual(self.ends(), ["busy"])
        self.assertEqual(self.walls.programs, [])
        self.assert_clean()

    def test_a_job_until_the_lease_is_gone(self) -> None:
        self.courier.shorts = 2
        self.assertEqual(self.courier.ask(), 0)
        self.assertEqual((self.courier.last["ended"], self.courier.shorts), ("app", 0))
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

    def test_post_calls_to_the_program_and_back(self) -> None:
        asked = fixture("calls-asked")["answer"]["json"]["calls"]
        ids = {about["id"]: about for about in asked}
        bodies = {fixture(n)["request"]["path"].rsplit("/", 1)[1]: reply_of(n) for n in POSTED}
        self.calls = [asked]

        def route(seen):
            method, path = seen[:2]
            if method == "GET" and path.rsplit("/", 1)[1] in bodies:
                return bodies[path.rsplit("/", 1)[1]]
            if "calls?have=" in path and not self.calls:
                return reply_of("ended-delivered") if len(self.answered()) == 4 else (204, {}, b"")
            return self.route(seen)

        def program(seen):
            own = {"X-Hone-Program": VALUES["program"]}
            if seen[1] == "/run":
                return 202, own, b""
            if seen[1].startswith("/ask?"):
                return 204, own, b""
            return running(seen)

        self.app.route = route
        self.walls.answer = program
        self.courier.ask()
        got = {seen[1]: seen for seen in self.walls.programs[0].asked}
        for called, reply in bodies.items():
            method, _, headers, body = got[ids[called]["path"]]
            self.assertEqual((method, body), ("POST", reply[2]))
            self.assertEqual(headers["Content-Type"], ids[called]["type"])
        self.assertEqual(got[ids[VALUES["fourth"]]["path"]][0], "GET")
        sent = {seen[1]: seen for seen in self.answered()}
        for name in ("answer-run", "answer-ask-none"):
            self.assert_asked(name, sent[fixture(name)["request"]["path"]])
        self.assert_clean()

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

    def test_a_fault_of_the_walls_still_sends_an_end(self) -> None:
        def broken(*_) -> None:
            raise OSError("start")

        self.walls.start = broken
        self.courier.ask()
        self.assertEqual(self.ends(), ["program"])
        self.assert_clean()

    def lease_of_an_hour(self) -> float:
        return self.courier.run_lease(
            VALUES["lease"], VALUES["pass"], VALUES["package"], self.home, self.clock + 3600
        )

    def taken_port(self) -> socket.socket:
        taken = socket.create_server(("127.0.0.1", 0))
        self.addCleanup(taken.close)
        self.courier.local = taken.getsockname()[:2]
        return taken

    def asked(self) -> tuple[str, str]:
        """The state and the why of one more question, which hands out nothing."""
        self.app.queue = [(204, {"X-Package": VALUES["package"]}, b"")]
        self.app.seen.clear()
        self.courier.ask()
        said = json.loads(self.app.seen[0][3])
        return said["state"], said["report"]["why"]

    def test_a_port_that_stays_taken_gives_the_job_back(self) -> None:
        self.taken_port()
        self.walls.tried = lambda *_: True
        self.assertEqual(self.lease_of_an_hour(), 0)
        self.assertEqual(self.walls.programs, [])
        self.assertEqual(self.ends(), ["busy"])
        self.assertEqual(self.slept.count(1), settings.PORT_WAIT)
        self.assertIn("port_busy", self.said.getvalue())
        self.assert_clean()

    def test_no_job_is_asked_for_while_the_port_is_taken(self) -> None:
        taken = self.taken_port()
        self.assertEqual(self.asked(), ("busy", "port"))
        taken.close()
        self.assertEqual(self.asked(), ("free", "none"))

    def test_the_port_is_looked_at_without_ending_anything(self) -> None:
        self.taken_port()
        self.walls.sweep = mock.Mock(side_effect=AssertionError)
        self.assertFalse(self.courier.port_free())
        self.walls.sweep.assert_not_called()

    def test_after_the_machines_own_trouble_it_rests(self) -> None:
        def broken(*_) -> None:
            raise OSError(errno.ENOSPC, "start")

        self.walls.start = broken
        for count in range(1, settings.SHORT_IN_A_ROW + 1):
            self.assertEqual(self.lease_of_an_hour(), 0)
            self.assertEqual(
                self.courier.last["ended"],
                "stuck" if count == settings.SHORT_IN_A_ROW else "busy",
            )
        self.assertTrue(report.allowed(self.courier.report("none")))
        self.assertEqual(self.asked(), ("busy", "disk"))
        self.clock += settings.SHORT_REST
        self.assertEqual(self.asked(), ("free", "none"))

    def test_a_stop_word_ends_the_wait_for_the_port(self) -> None:
        self.taken_port()
        self.walls.tried = lambda *_: True
        word = self.home.parent / "word"
        self.courier.stops = (word,)
        seen, sleep, sweep = threading.Event(), self.courier.link.sleep, self.walls.sweep

        def swept() -> bool:
            if threading.current_thread().name == "watch":
                seen.set()
            return sweep()

        def waiting(seconds: float) -> None:
            if seconds == 1:
                word.write_text("none")
                seen.wait(10)  # Until the job's own thread has heard the word.
            sleep(seconds)

        self.walls.sweep, self.courier.link.sleep = swept, waiting
        self.lease_of_an_hour()
        self.assertEqual(self.ends(), ["stopped"])
        self.assertLess(self.slept.count(1), settings.PORT_WAIT)
        self.assertNotIn("port_busy", self.said.getvalue())

    def test_a_port_that_cannot_be_taken_at_all_is_a_fault(self) -> None:
        self.walls.tried = lambda *_: True
        self.courier.local = ("192.0.2.1", 0)  # Not an address of any machine.
        self.lease_of_an_hour()
        self.assertEqual(self.ends(), ["program"])
        self.assertIn("job_failed", self.said.getvalue())

    def a_job(self) -> job.Job:
        return job.Job(self.courier, VALUES["lease"], VALUES["pass"], self.clock + 60)

    def answering(self, one: job.Job) -> None:
        one.have["0" * 16] = None
        one.answer(job.Call("0" * 16, "GET", "/status", "", 0))

    def test_a_fault_is_told_apart_wherever_it_happens(self) -> None:
        for error in [OSError(number, "x") for number in job.SHORT] + [MemoryError()]:
            with self.subTest(repr(error)):
                one = self.a_job()
                one.fault("call_failed", error)
                self.assertEqual((one.why, bool(one.short)), ("busy", True))
        for number, why in ((errno.EMFILE, "busy"), (errno.EPERM, "program")):

            def broken(*_, number=number, **__) -> None:
                raise OSError(number, "x")

            def watched(one: job.Job) -> None:
                one.look = broken
                one.watch()

            def answered(one: job.Job) -> None:
                with mock.patch.object(job, "forward", broken):
                    self.answering(one)

            def served(one: job.Job) -> None:
                with contextlib.suppress(OSError):
                    one.serve(SimpleNamespace(poll=broken))

            for run in (watched, answered, served):
                with self.subTest(run.__name__, why=why):
                    one = self.a_job()
                    run(one)
                    self.assertEqual(one.why, why)

    def test_a_full_disk_in_a_call_or_a_trial_is_the_machines(self) -> None:
        def full(*_, **__) -> None:
            raise Full

        one = self.a_job()
        with mock.patch.object(job, "forward", full):
            self.answering(one)
        self.assertEqual((one.why, one.short), ("busy", "disk"))
        self.courier.trial = full
        self.lease_of_an_hour()
        self.assertEqual(self.courier.last["ended"], "busy")
        self.assertEqual(self.courier.shorts, 1)

    def test_a_port_that_comes_free_is_taken(self) -> None:
        taken = self.taken_port()
        sweep = self.walls.sweep

        def ends_the_earlier_program() -> bool:
            taken.close()
            return sweep()

        self.walls.sweep = ends_the_earlier_program
        self.walls.tried = lambda *_: True
        self.lease_of_an_hour()
        self.assertEqual(len(self.walls.programs), 1)
        self.assertNotIn("port_busy", self.said.getvalue())

    def test_what_the_machine_runs_out_of_is_not_the_films_failure(self) -> None:
        self.walls.tried = lambda *_: True
        for number, why in ((errno.ENOMEM, "busy"), (errno.EPERM, "program")):
            with self.subTest(errno.errorcode[number]):

                def broken(*_, number=number) -> None:
                    raise OSError(number, "start")

                self.walls.start = broken
                self.app.seen.clear()
                self.lease_of_an_hour()
                self.assertEqual(self.ends(), [why])

    def test_a_content_type_that_is_not_one_line(self) -> None:
        for kind in ("text/plain\r\n more", "text/\x00plain", "a" * 129):
            with self.subTest(kind):
                listening = socket.create_server(("127.0.0.1", 0))
                program = Program(
                    listening, lambda _, kind=kind: (200, {"Content-Type": kind}, b"ok")
                )
                listening.close()
                self.addCleanup(program.die)
                call = relay.Call(VALUES["call"], "GET", "/status", "", 0)
                said = relay.forward(
                    program.server.server_address,
                    program.token,
                    call,
                    None,
                    self.courier.calls / "answer",
                    lambda: False,
                )
                self.assertEqual((said.status, said.type, said.size), (200, "", 2))

    def test_told_to_stop(self) -> None:
        def stop() -> None:
            raise KeyboardInterrupt

        patched = mock.patch.object(courier.Job, "next_calls", lambda _: stop())
        with patched, self.assertRaises(KeyboardInterrupt):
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
        serve = courier.Job.serve

        def once_paused(job, process) -> None:
            self.assertTrue(until(lambda: not job.running.is_set()))
            serve(job, process)

        with mock.patch.object(courier.Job, "serve", once_paused):
            self.courier.ask()
        states = {seen[2]["X-State"] for seen in self.app.seen if "calls?" in seen[1]}
        self.assertEqual(states, {"paused"})
        self.assertEqual(set(self.walls.paused), {True})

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


class Spare(Leased):
    """Store work, asked for only while the app says there is time."""

    STORE_KEY = "s" * 64

    def setUp(self) -> None:
        super().setUp()
        self.store = App()
        self.addCleanup(self.store.server.stop)
        self.store.route = self.route_store
        self.free_until = str(int((NOW + 3600) * 1000))
        self.named: dict[str, str] = {
            "X-Package": VALUES["package"],
            "X-Spare": self.free_until,
        }
        self.kind = ""  # What the store says its order is. Nothing: a film's.
        self.word_of_the_app = lambda: None
        self.courier.store = Link(
            self.sleep, self.store.connect, lambda: self.clock, settings.STORE_HOST
        )
        self.courier.store_key = self.STORE_KEY
        self.app.route = self.route_app

    def route_app(self, seen) -> tuple[int, dict, bytes]:
        if json.loads(seen[3])["state"] == "spare" and (answer := self.word_of_the_app()):
            return answer
        return 204, self.named, b""

    def route_store(self, seen) -> tuple[int, dict, bytes]:
        path = seen[1].replace("/leases/", "/api/film/leases/", 1)
        if path == "/work":
            path = "/api/film/work"
        status, named, data = self.route((seen[0], path, *seen[2:]))
        if self.kind and path == "/api/film/work" and data:
            data = json.dumps({**json.loads(data), "kind": self.kind}).encode()
        return status, named, data

    def answered(self) -> list[tuple]:
        return [seen for seen in self.store.seen if seen[0] == "PUT"]

    def states(self) -> list[str]:
        return [json.loads(seen[3])["state"] for seen in self.app.seen]

    def test_a_store_that_does_not_answer_is_named_once_until_it_answers(self) -> None:
        answer = self.courier.store.once
        for reply in (None, None, answer, None):
            self.courier.store.once = reply if reply else lambda *_, **__: None
            self.courier.store_after = 0.0
            self.courier.ask()
        self.assertEqual(self.said.getvalue().count("store_silent"), 2)

    def test_a_job_of_the_store_from_the_question_to_the_end(self) -> None:
        self.assertEqual(self.courier.ask(), 0)
        method, path, headers, body = self.store.seen[0]
        self.assertEqual((method, path), ("POST", "/work"))
        self.assertEqual(headers["Host"], settings.STORE_HOST)
        self.assertEqual(headers["Authorization"], f"Bearer {self.STORE_KEY}")
        self.assertEqual(
            json.loads(body), {"protocol": 3, "state": "free", "package": VALUES["package"]}
        )
        paths = [seen[1] for seen in self.store.seen[1:]]
        self.assertTrue(all(path.startswith("/leases/") for path in paths))
        # The app is asked as before, hears of the job, and of nothing that is in it.
        self.assertEqual(self.states()[0], "free")
        self.assertIn("spare", self.states())
        self.assertTrue(all(seen[1] == "/api/film/work" for seen in self.app.seen))
        self.assertIsNone(self.courier.last)
        self.assertNotIn(self.STORE_KEY, self.said.getvalue())
        self.assertNotIn(VALUES["key"], str(self.store.seen))
        self.assertNotIn(self.STORE_KEY, str(self.app.seen))
        self.assert_clean()

    def test_without_a_second_key_or_the_apps_word_the_store_is_not_asked(self) -> None:
        other = {"X-Package": "0" * 64, "X-Spare": self.free_until}
        cases = {
            "no key": ("", self.named),
            "no word": (self.STORE_KEY, {"X-Package": VALUES["package"]}),
            "no number": (self.STORE_KEY, {**self.named, "X-Spare": "soon"}),
            "past": (self.STORE_KEY, {**self.named, "X-Spare": str(int(NOW * 1000))}),
        }
        for name, (key, named) in cases.items():
            with self.subTest(name):
                self.courier.store_key, self.named = key, named
                self.assertEqual(self.courier.ask(), settings.ASK_EVERY)
                self.assertEqual(self.store.seen, [])
        self.courier.store_key = self.STORE_KEY
        self.named = {"X-Package": VALUES["package"], "X-Spare": self.free_until}
        with mock.patch.object(self.courier, "word", return_value="games"):
            self.courier.ask()
        self.assertEqual(self.store.seen, [])
        # Another package named: it is fetched from the app, and the store is left alone.
        self.courier.store_key, self.named = self.STORE_KEY, other
        with mock.patch.object(self.courier.packages, "fetch", return_value=False):
            self.courier.ask()
        self.assertEqual(self.store.seen, [])

    def test_a_store_with_nothing_is_left_for_five_minutes(self) -> None:
        self.store.route = lambda seen: (204, {"X-Package": "0" * 64}, b"")
        self.courier.ask()
        self.clock += settings.STORE_WAIT - 1
        self.courier.ask()
        self.assertEqual(len(self.store.seen), 1)
        self.clock += 1
        self.courier.ask()
        self.assertEqual(len(self.store.seen), 2)

    def test_after_a_job_the_store_is_asked_at_once(self) -> None:
        self.courier.ask()
        self.assertEqual(self.courier.store_after, 0.0)

    def test_no_two_jobs_share_a_folder(self) -> None:
        """Part of the walls between the programs: what one job left, no other can read."""
        given: list[tuple[Path, Path, list[str]]] = []
        start = self.walls.start

        def noted(program, job, *handed):
            given.append((program, job, sorted(os.listdir(job))))
            return start(program, job, *handed)

        self.walls.start = noted
        self.courier.ask()
        self.courier.ask()
        jobs = [job for _, job, _ in given if job.parent == self.courier.jobs]
        self.assertGreaterEqual(len(jobs), 2)
        self.assertEqual(len(set(jobs)), len(jobs))
        self.assertTrue(all(held == [] for _, _, held in given))
        self.assertFalse(any(job.exists() for job in jobs))

    def test_a_teaching_order_is_tried_and_started_in_the_walls_of_teaching(self) -> None:
        self.kind = "teach"
        self.courier.ask()
        self.assertEqual((self.walls.tries, self.walls.kinds), (["film", "teach"], ["teach"]))
        self.assert_clean()

    def test_the_app_cannot_order_teaching(self) -> None:
        self.named = {"X-Package": VALUES["package"]}
        handed = json.loads(reply_of("work-job")[2])
        self.app.route = lambda seen: (200, {}, json.dumps({**handed, "kind": "teach"}).encode())
        self.assertEqual(self.courier.ask(), settings.ASK_EVERY)
        self.assertEqual((self.walls.tries, self.walls.programs), (["film"], []))

    def test_teaching_walls_that_fail_their_trial_hold_no_game_back(self) -> None:
        self.kind, tried = "teach", self.walls.tried
        self.walls.tried = lambda *asked: tried(*asked) and asked[-1] == "film"
        self.courier.ask()
        self.assertEqual((self.walls.tries, self.walls.programs), (["film", "teach"], []))
        self.assertEqual(self.store_ends(), ["walls"])
        self.assertFalse(self.courier.walls_failed)

    def test_an_order_of_an_unknown_kind_is_not_run(self) -> None:
        handed = json.loads(reply_of("work-job")[2])
        self.store.route = lambda seen: (200, {}, json.dumps({**handed, "kind": "x"}).encode())
        self.assertEqual(self.courier.ask(), settings.ASK_EVERY)
        self.assertEqual(self.walls.programs, [])

    def test_the_app_takes_the_mini_back_within_a_minute(self) -> None:
        """Every way the app's word can end, with a clock that only the test moves."""
        ways = {
            "a job": reply_of("work-job"),
            "no word": (204, {"X-Package": VALUES["package"]}, b""),
            "another package": (204, {**self.named, "X-Package": "0" * 64}, b""),
            "night over": (204, {**self.named, "X-Spare": str(int(NOW * 1000))}, b""),
            "silence": (503, {}, b""),
        }
        self.calls = []
        for (name, answer), kind in itertools.product(ways.items(), ("", "teach")):
            with self.subTest(name, kind=kind):
                self.clock, self.courier.store_after, self.kind = NOW, 0.0, kind
                asked: list[float] = []

                def said(answer=answer, asked=asked):
                    asked.append(self.clock)
                    return answer if len(asked) > 1 else None

                def on_calls() -> None:
                    time.sleep(settings.TICK * 4)  # The other thread looks in between.
                    self.clock += 1

                self.word_of_the_app, self.on_calls = said, on_calls
                self.store.seen.clear()
                self.courier.ask()
                self.courier.told()
                ends = [seen for seen in self.store.seen if seen[1].endswith("/end")]
                self.assertEqual([json.loads(seen[3])["why"] for seen in ends], ["busy"])
                self.assertLessEqual(self.clock - asked[0], 2 * 60)
                if name != "silence":
                    self.assertLessEqual(self.clock - asked[1], settings.END_WAIT)
                else:
                    self.assertLessEqual(self.clock - asked[0], settings.SPARE_SILENCE + 30)
                self.assert_clean()

    def store_ends(self) -> list[str]:
        self.courier.told()
        return [json.loads(seen[3])["why"] for seen in self.store.seen if seen[1].endswith("/end")]

    def questions(self) -> int:
        return sum(seen[1] == "/work" for seen in self.store.seen)

    def test_the_apps_word_during_a_store_job_lets_no_test_of_ours_in(self) -> None:
        self.courier.app_stop = self.home / "app" / "word"
        said = {**self.named, "X-Word": "all"}
        self.word_of_the_app = lambda: (204, said, b"")
        ours = locks.hold(self.courier.locks, locks.RUN)  # A test of ours is running.
        held: list[bool] = []
        read = threading.Event()
        tend = self.courier.tend

        def tended(*asked) -> None:
            tend(*asked)
            read.set()  # The app's answer has been acted on.

        self.courier.tend = tended

        def waiting(seconds: float) -> None:
            if not held:
                self.assertTrue(read.wait(10))
                held.append(self.courier.game is not None)
                os.close(ours)  # It saw `game` held, and ended.
            self.sleep(seconds)

        self.courier.link.sleep = waiting
        self.courier.ask()
        self.assertEqual(held, [True])
        self.assertIsNone(self.courier.game)  # The job let it go at its end.

    def taken_back(self, during_calls) -> float:
        """A job of the store, then `during_calls`, then a job of the app. The seconds it took."""
        lost: list[float] = []
        answered: list[float] = []

        def route(seen):
            if "calls?have=" in seen[1]:
                lost.append(self.clock)
                self.clock += settings.SPARE_ASK
                return during_calls(seen)
            return self.route_store(seen)

        def word():
            if not lost:
                return None
            answered.append(self.clock)
            return reply_of("work-job")

        self.store.route, self.word_of_the_app = route, word
        self.courier.ask()
        return self.clock - answered[0]

    def assert_free_again(self) -> None:
        self.assertIsNone(self.courier.game)
        self.word_of_the_app = lambda: None
        self.named = {"X-Package": VALUES["package"]}
        self.courier.ask()
        self.assertEqual(self.states()[-1], "free")

    def test_a_store_out_of_reach_does_not_keep_the_place(self) -> None:
        test = self

        class Dead(HTTPConnection):
            def connect(self) -> None:
                test.clock += settings.CONNECT_WAIT  # What the limit lets it take.
                time.sleep(settings.TICK * 4)
                raise OSError("unreachable")

        def gone(_):
            self.courier.store.connect = lambda: Dead("127.0.0.1", 1)
            return 204, {}, b""

        self.assertLessEqual(self.taken_back(gone), 30)
        self.assert_free_again()

    def test_a_silent_store_does_not_keep_the_place(self) -> None:
        release = threading.Event()
        self.addCleanup(release.set)
        self.store.server.handle_error = lambda *_: None  # It answers a line that was cut.

        def silent(_):
            route = self.store.route

            def nothing(seen):
                release.wait(30)
                return route(seen)

            self.store.route = nothing
            release.wait(30)
            return 204, {}, b""

        self.assertLessEqual(self.taken_back(silent), 30)
        # The app hears `free` while the store still has not been told of the end.
        self.assert_free_again()
        self.assertTrue(self.courier.telling.is_alive())
        self.clock += settings.END_WAIT
        self.courier.told()
        self.assertFalse(self.courier.telling.is_alive())

    def test_a_failure_of_this_machine_is_not_asked_into_at_once(self) -> None:

        def broken(*_) -> None:
            raise OSError("start")

        self.walls.start = broken
        self.courier.ask()
        self.assertEqual(self.store_ends(), ["program"])
        self.clock += settings.STORE_WAIT - 1
        self.courier.ask()
        self.assertEqual(self.questions(), 1)
        self.clock += 1
        self.courier.ask()
        self.assertEqual(self.questions(), 2)

    def test_no_room_on_the_disk_waits_before_the_store_is_asked_again(self) -> None:
        def full(*_) -> None:
            raise Full

        self.walls.start = full
        self.courier.ask()
        self.assertEqual(self.store_ends(), ["busy"])
        self.clock += settings.STORE_WAIT - 1
        self.courier.ask()
        self.assertEqual(self.questions(), 1)
        self.clock += 1
        self.courier.ask()
        self.assertEqual(self.questions(), 2)

    def test_a_piece_the_program_has_no_room_for_is_not_the_films_failure(self) -> None:
        body = reply_of("call-body")[2]
        given = {
            "id": "0123456789abcdef",
            "method": "PUT",
            "path": "/give/0",
            "type": "application/octet-stream",
            "length": len(body),
            "sha": hashlib.sha256(body).hexdigest(),
        }
        for status, why in ((507, "busy"), (409, "stopped"), (413, "stopped")):
            with self.subTest(status):

                def program(seen, status=status):
                    answer = running(seen)
                    return (status, answer[1], b"") if seen[1].startswith("/give/") else answer

                self.walls.answer, self.calls = program, [[given]]
                self.courier.store_after = self.courier.rests_until = 0.0
                self.store.seen.clear()
                self.courier.ask()
                self.assertEqual(self.store_ends(), [why])
                self.assertEqual(self.answered(), [])
                waits = self.courier.store_after > self.courier.now()
                self.assertEqual(waits, status == 507)

    def test_a_taken_port_leaves_the_stores_orders_alone(self) -> None:
        self.courier.store_after = 0.0
        with mock.patch.object(self.courier, "port_free", return_value=False):
            self.courier.ask()
        self.assertEqual(self.store.seen, [])

    def test_the_store_has_ten_seconds_to_answer(self) -> None:
        with mock.patch.object(self.courier.store, "once", return_value=None) as once:
            self.courier.ask()
        over = once.call_args.kwargs["over"]
        self.clock += settings.STORE_ASK - 1
        self.assertFalse(over())
        self.clock += 1
        self.assertTrue(over())

    def test_reaching_the_store_has_a_limit_of_its_own(self) -> None:
        unreached = mock.patch("socket.create_connection", side_effect=OSError)
        with unreached as made, self.assertRaises(OSError):
            store().connect()
        self.assertEqual(made.call_args.args[1], settings.CONNECT_WAIT)

    def test_a_second_key_that_is_no_key_is_left_alone(self) -> None:
        key = self.home / "store-key"
        self.assertEqual(courier.second_key(key), "")
        self.assertEqual(self.said.getvalue(), "")
        for data, mode in ((b"no key", 0o600), (b"\xff\xfe", 0o600), (b"s" * 43, 0o644)):
            key.write_bytes(data)
            key.chmod(mode)
            self.assertEqual(courier.second_key(key), "")
        self.assertIn("store_key_unusable", self.said.getvalue())
        key.write_text(VALUES["key"])
        key.chmod(0o600)
        self.assertEqual(courier.second_key(key), VALUES["key"])


def until(what) -> bool:
    """Waits for another thread, and not for ever."""
    for _ in range(2000):
        if what():
            return True
        time.sleep(0.005)
    return False


def watching() -> list[str]:
    return [thread.name for thread in threading.enumerate() if thread.name == "watch"]


class GivesWay(Leased):
    """The thread of a job, the two locks and the stop words."""

    def test_a_pause_and_a_go_that_miss_are_sent_again(self) -> None:
        missing = [True, False]

        def pause(on: bool) -> None:
            self.walls.paused.append(on)
            if on in missing:
                missing.remove(on)
                raise OSError("missed")

        self.walls.pause = pause
        job = self.job()
        job.started = True
        working = []
        signs = ("pause", None, None, "go", None)
        for sign in signs:
            job.look(lambda sign=sign: machine.Seen(sign))
            working.append(job.running.is_set())
            self.clock += settings.SIGNAL_AGAIN
        # Paused is said only once it took, and working only once the go did.
        self.assertEqual(self.walls.paused, [True, True, True, False, False])
        self.assertEqual(working, [True, False, False, False, True])

    def test_only_what_the_job_ran_out_of_counts_against_the_film(self) -> None:
        for own, why in ((True, "busy"), (False, "stopped")):
            one = self.job()
            one.look(lambda own=own: machine.Seen("end", None, own))
            self.assertEqual(one.why, why)

    def test_more_in_an_answer_changes_nothing_here(self) -> None:
        extra = {"version": "9", "hash": "0" * 64, "host": "other.test", "address": "192.0.2.1"}
        headers = {f"X-{name.title()}": value for name, value in extra.items()}

        def files() -> dict:
            found = sorted(self.home.rglob("*"))
            return {str(path): path.read_bytes() if path.is_file() else None for path in found}

        status, named, data = reply_of("work-job")
        body = json.dumps({**json.loads(data), **extra}).encode()
        named = {**named, **headers, "Content-Length": str(len(body))}
        before = files()
        for answer in (
            (204, {**headers, "X-Package": VALUES["package"]}, b""),
            (status, named, body),
        ):
            self.app.route = lambda seen, answer=answer: (
                answer
                if seen[1] == "/api/film/work"
                else reply_of("ended")
                if "calls?" in seen[1]
                else self.route(seen)
            )
            self.courier.ask()
            self.assertEqual(files(), before)
        self.assertEqual(len(self.walls.programs), 1)
        self.assertEqual({seen[2]["Host"] for seen in self.app.seen}, {settings.HOST})

    def test_a_stop_word_does_not_wait_for_the_trial(self) -> None:
        word = self.home / "word"
        self.courier.stops = (word,)

        def tried(*_) -> bool:
            before = self.walls.sweeps
            word.write_text("none")
            return not until(lambda: self.walls.sweeps > before)

        self.walls.tried = tried
        self.courier.run_lease(
            VALUES["lease"], VALUES["pass"], VALUES["package"], self.home, self.clock + 60
        )
        self.assertEqual((self.walls.programs, self.ends()), ([], ["stopped"]))

    def test_a_watch_that_does_not_start_still_ends_and_cleans(self) -> None:
        with mock.patch.object(threading.Thread, "start", autospec=True) as start:

            def refuse(thread) -> None:
                if thread.name == "watch":
                    raise RuntimeError("no thread")
                START(thread)

            start.side_effect = refuse
            self.courier.ask()
        self.assertEqual(self.ends(), ["program"])
        self.assert_clean()

    def test_an_empty_stop_file_is_read_again(self) -> None:
        word = self.home / "word"
        word.write_text("")
        with mock.patch.object(courier.time, "sleep", lambda _: word.write_text("games")):
            self.assertEqual(courier.stop_word(word), "games")
        word.write_text("")
        with mock.patch.object(courier.time, "sleep", lambda _: None):
            self.assertEqual(courier.stop_word(word), "none")

    def test_a_film_without_a_list_of_blocks(self) -> None:
        self.assertEqual(job.film_seconds(b'{"film":{"blocks":5}}'), 0)

    def test_paused_and_ended_while_the_app_refuses(self) -> None:
        seen = []

        def drive() -> None:
            seen.append(until(lambda: self.walls.paused == [True]))
            self.free.busy_with_others = False
            seen.append(until(lambda: self.walls.paused == [True, False]))
            self.free.full = True

        driver = threading.Thread(target=drive)

        def refusing(request):
            if "calls?" not in request[1]:
                return self.route(request)
            if not driver.ident:
                self.free.busy_with_others = True
                driver.start()
            return reply_of("unavailable")

        self.app.route = refusing
        self.courier.link.sleep = lambda _: time.sleep(0.002)  # The clock stands.
        self.courier.ask()
        driver.join()
        self.assertEqual((seen, self.ends()), ([True, True], ["stopped"]))
        self.assert_clean()

    def test_a_lease_taken_away_delivered_nothing(self) -> None:
        self.app.route = lambda seen: (
            reply_of("ended") if "calls?have=" in seen[1] else self.route(seen)
        )
        self.courier.shorts = 2
        self.courier.ask()
        self.assertEqual((self.courier.last["ended"], self.courier.shorts), ("silent", 2))

    def test_ten_minutes_without_an_answer(self) -> None:
        def silent(request):
            if "calls?" not in request[1]:
                return self.route(request)
            if self.clock == NOW:
                self.clock += settings.APP_SILENCE
            return reply_of("unavailable")

        self.app.route = silent
        self.courier.link.sleep = lambda _: time.sleep(0.002)
        self.courier.shorts = 2
        self.courier.ask()
        self.assertEqual(self.ends(), [])  # The app gave the lease away long ago.
        # Nothing came of it, so what went wrong before still counts.
        self.assertEqual((self.courier.last["ended"], self.courier.shorts), ("silent", 2))
        self.assertIn("app_silent", self.said.getvalue())
        self.assert_clean()

    def test_the_pause_does_not_wait_for_a_question(self) -> None:
        paused = []

        def held(request):
            if "calls?" not in request[1]:
                return self.route(request)
            self.free.busy_with_others = True
            paused.append(until(lambda: self.walls.paused == [True]))
            return reply_of("ended")

        self.app.route = held
        self.courier.ask()
        self.assertEqual(paused, [True])
        self.assertEqual(self.walls.paused, [True])  # Nothing after the end.
        self.assertEqual(watching(), [])
        self.assert_clean()

    def test_told_to_stop_during_a_pause(self) -> None:
        self.free.busy_with_others = True

        def stop(_: courier.Job) -> list:
            until(lambda: self.walls.paused)
            raise KeyboardInterrupt

        patched = mock.patch.object(courier.Job, "next_calls", stop)
        with patched, self.assertRaises(KeyboardInterrupt):
            self.courier.ask()
        self.assertEqual((self.ends(), self.walls.paused, watching()), (["stopped"], [True], []))
        self.assert_clean()

    def test_a_thread_that_fails_during_a_pause(self) -> None:
        self.calls = []
        self.free.busy_with_others = True

        def fail() -> None:
            until(lambda: self.walls.paused)
            self.free.broken = True

        self.on_calls = fail
        self.courier.ask()
        self.assertEqual((self.ends(), watching()), (["program"], []))
        self.assert_clean()

    def test_no_desk_was_ever_there(self) -> None:
        listed = f"  {os.getuid()} {os.getpid()} 1 0.0 100 python3 -m places.courier\n"
        with (
            mock.patch.object(house, "_said", lambda *_: listed),
            mock.patch.object(house, "_available", lambda: 30 * GB),
            mock.patch.object(house, "_heat", lambda: False),
            mock.patch.multiple(settings, DISK_FREE=0, ROOM_FREE=0, DISK_JOB=0, ROOM_JOB=0),
        ):
            nowhere = self.home / "none"
            self.courier.machine = machine.Machine(self.home, self.courier.jobs, nowhere)
            self.courier.stops = (nowhere / "word",)
            self.assertEqual(self.courier.ask(), 0)
        self.assertEqual(json.loads(self.app.seen[0][3])["state"], "free")
        self.assertEqual((len(self.answered()), self.ends(), self.walls.paused), (2, [], []))
        self.assertIsNone(self.courier.game)
        self.assertRegex(self.said.getvalue(), r"job_over \d+ \d+ \d+ \d+")
        self.assert_clean()

    def a_test_of_ours(self) -> int:
        running = locks.hold(self.courier.locks, locks.RUN, shared=True)
        self.addCleanup(lambda: running in self.open and os.close(running))
        self.open = {running}
        return running

    def test_a_test_of_ours_ends_and_the_job_goes_on(self) -> None:
        running = self.a_test_of_ours()

        def ends(_: float) -> None:
            if running in self.open:
                self.assertTrue(locks.held(self.courier.locks, locks.GAME))
                self.open.remove(running)
                os.close(running)

        self.courier.link.sleep = ends
        self.courier.ask()
        self.assertEqual(json.loads(self.app.seen[0][3])["state"], "free")
        self.assertEqual((len(self.walls.programs), self.ends()), (1, []))

    def test_a_test_of_ours_stays(self) -> None:
        self.a_test_of_ours()
        with mock.patch.object(self.walls, "tried") as tried:
            wait = self.courier.run_lease(
                VALUES["lease"], VALUES["pass"], VALUES["package"], self.home, self.clock + 60
            )
        self.assertEqual(wait, settings.ASK_EVERY)
        tried.assert_not_called()
        self.assertEqual((self.walls.programs, self.ends()), ([], ["busy"]))
        self.assertEqual(sum(self.slept), settings.TEST_WAIT)
        self.assertIsNone(self.courier.game)

    def test_game_is_held_through_trial_job_and_cleaning(self) -> None:
        seen = []

        def note(where: str, value):
            seen.append((where, locks.held(self.courier.locks, locks.GAME)))
            return value

        sweep = self.walls.sweep
        with (
            mock.patch.object(self.walls, "tried", lambda *_: note("trial", True)),
            mock.patch.object(self.walls, "sweep", lambda: note("sweep", sweep())),
        ):
            self.on_calls = lambda: note("job", None)
            self.courier.ask()
        self.assertEqual({where for where, _ in seen}, {"trial", "sweep", "job"})
        self.assertEqual([where for where, held in seen if not held], [])
        self.assertFalse(locks.held(self.courier.locks, locks.GAME))

    def test_game_stays_while_the_cleaning_fails(self) -> None:
        self.walls.clean = False
        self.courier.run_lease(
            VALUES["lease"], VALUES["pass"], VALUES["package"], self.home, self.clock + 60
        )
        self.assertTrue(locks.held(self.courier.locks, locks.GAME))
        self.walls.clean = True
        self.app.route = lambda _: (204, {}, b"")
        self.courier.ask()
        self.assertFalse(locks.held(self.courier.locks, locks.GAME))

    def test_stop_words(self) -> None:
        here, app = self.home / "here", self.home / "app"
        self.courier.stops = (here, app)
        self.app.route = lambda _: (204, {}, b"")

        def asked() -> tuple[str, bool]:
            self.courier.ask()
            state = json.loads(self.app.seen[-1][3])["state"]
            return state, locks.held(self.courier.locks, locks.GAME)

        self.assertEqual(asked(), ("free", False))
        here.write_text("games\n")
        self.assertEqual(asked(), ("free", True))
        app.write_text("none\n")
        self.assertEqual(asked(), ("busy", True))
        here.write_text("all")
        self.assertEqual(asked(), ("busy", True))  # The stricter counts.
        app.write_text("all")
        self.assertEqual(asked(), ("free", False))
        app.write_text("perhaps")
        self.assertEqual(asked(), ("busy", True))
        app.unlink()
        app.symlink_to(here)  # No link is followed.
        self.assertEqual(asked(), ("busy", True))

    def test_the_stop_word_none_ends_a_job(self) -> None:
        self.calls = []
        word = self.home / "word"
        self.courier.stops = (word,)
        self.on_calls = lambda: word.write_text("none")
        self.courier.ask()
        self.assertEqual(self.ends(), ["stopped"])
        self.assertTrue(locks.held(self.courier.locks, locks.GAME))
        self.assert_clean()

    def test_no_lock_no_job(self) -> None:
        (self.courier.locks / locks.GAME).unlink()
        self.courier.ask()
        self.assertEqual(json.loads(self.app.seen[0][3])["state"], "busy")
        self.assertEqual(self.walls.programs, [])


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
        # Skeletons of new film: the two parts of its record they are made from, and no other file.
        for path in ("/record/paths/0", "/record/places/12"):
            self.assertTrue(relay.allowed("PUT", path), path)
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
            ("PUT", "/record/body/0"),
            ("PUT", "/record/paths"),
            ("PUT", "/record/paths/01"),
            ("PUT", "/record/paths/0/1"),
            ("PUT", "/record/paths/0\n"),
            ("POST", "/record/paths/0"),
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

    def test_the_report_is_the_shared_shape(self) -> None:
        said = json.loads((FIXTURES.parent / "places-report.json").read_text())
        shape = {
            "numbers": {name: list(at) for name, at in report.NUMBERS.items()},
            "words": {name: list(words) for name, words in report.WORDS.items()},
            "flags": list(report.FLAGS),
            "last": {name: list(at) for name, at in report.LAST.items()},
        }
        self.assertEqual(shape, said["limits"])
        self.assertTrue(all(report.allowed(good) for good in said["good"]))
        self.assertFalse(any(report.allowed(bad) for bad in said["bad"]))
        self.free.found = {"why": "a name", "disk": 10**9, "memory": -1, "heat": "cool"}
        self.assertTrue(report.allowed(self.courier.report("none")))

    def test_only_a_failed_update_is_told(self) -> None:
        said = self.follows() / "said"
        self.assertIsNone(self.update_told())
        for word in ("walls", "failed", "foreign"):
            for now in (word, "waits", "begun"):
                said.write_text(f"{now} {'a' * 40} 1 1 {word}\n")
                self.assertEqual(self.update_told(), word)
        good = f"updated {'a' * 40} 1 0 none\n".encode()
        for text in (good, b"walls", b"", b"\xff a 1 1 walls", b"a a 1 1 walls" * 100):
            said.write_bytes(text)
            self.assertIsNone(self.update_told())

    def test_two_days_without_a_clear_end_are_told(self) -> None:
        folder = self.follows()
        clear, said = folder / "clear", folder / "said"
        now = 1_893_000_000
        self.courier.now = lambda: now
        for since in (0, 2 * 86400, -60):
            clear.write_text(f"{now - since}\n")
            self.assertIsNone(self.update_told())
        # The updater itself may never have run: nobody but the courier can tell then.
        for text in (f"{now - 2 * 86400 - 1}\n", f"{now + 3 * 86400}\n", "", "soon\n", "9" * 100):
            clear.write_text(text)
            self.assertEqual(self.update_told(), "late")
        for word in ("walls", "failed", "foreign"):
            said.write_text(f"waits {'a' * 40} 1 1 {word}\n")
            self.assertEqual(self.update_told(), f"late_{word}")
        said.write_text(f"waits {'a' * 40} 1 0 none\n")
        clear.unlink()
        self.assertEqual(self.update_told(), "late")
        (folder / "signers").unlink()
        self.assertIsNone(self.update_told())

    def follows(self) -> Path:
        """Where the updater writes, on a machine that follows the releases since now."""
        folder = self.courier.follow = self.home.parent / "follow"
        folder.mkdir()
        (folder / "signers").touch()
        (folder / "clear").write_text(f"{int(self.courier.now())}\n")
        return folder

    def update_told(self) -> object:
        told = self.courier.report("none")
        self.assertTrue(report.allowed(told))
        return told.get("update")

    def test_nothing_new_is_taken_while_an_update_waits(self) -> None:
        self.install()
        mark = self.courier.updating = self.home.parent / "updating"
        self.app.route = lambda seen: (204, {"X-Package": VALUES["package"]}, b"")

        def told() -> tuple[str, str]:
            self.courier.ask()
            said = json.loads(self.app.seen[-1][3])
            return said["state"], said["report"]["why"]

        self.assertEqual(told(), ("free", "none"))
        mark.touch()
        self.assertEqual(told(), ("free", "none"))
        with mark.open() as held:
            fcntl.flock(held, fcntl.LOCK_EX)
            self.assertEqual(told(), ("busy", "update"))
        self.assertEqual(told(), ("free", "none"))

    def test_the_apps_stop_word_is_written(self) -> None:
        kept = self.home.parent / "stop-app" / "word"
        self.courier.app_stop = kept
        self.courier.stops = (kept,)
        for said, word in (("games", "games"), ("none", "none"), ("Stop!", "none"), ("all", "all")):
            self.app.queue.append((204, {"X-Word": said, "X-Package": VALUES["package"]}, b""))
            self.courier.ask()
            self.assertEqual(kept.read_text(), word)
            self.assertEqual(self.courier.game is None, word == "all")

    def test_the_apps_headers_are_read_in_any_case(self) -> None:
        kept = self.home.parent / "stop-app" / "word"
        self.courier.app_stop = kept
        self.courier.stops = (kept,)
        self.app.queue.append((204, {"x-word": "games", "x-package": VALUES["package"]}, b""))
        self.courier.ask()
        self.assertEqual(kept.read_text(), "games")

    def test_too_old_takes_nothing(self) -> None:
        self.install()
        self.app.queue.append((426, {"X-Word": "all", "X-Package": "a" * 64}, b""))
        self.assertEqual(self.courier.ask(), settings.ASK_EVERY)
        self.assertEqual(len(self.app.seen), 1)
        self.assertIn("too_old", self.said.getvalue())

    def test_the_app_changes_nothing_that_is_installed(self) -> None:
        self.install()

        def installed() -> dict[str, bytes]:
            return {
                str(path): path.read_bytes()
                for path in self.home.rglob("*")
                if path.is_file() and path.name != "game"
            }

        before = installed()
        named = {
            "X-Courier": "99",
            "X-Version": "99",
            "X-Hash": "a" * 64,
            "X-Address": "https://example.invalid/courier",
            "Location": "https://example.invalid/courier",
            "X-Package": VALUES["package"],
        }
        body = json.dumps({"courier": 99, "hash": "a" * 64, "url": named["Location"]}).encode()
        for status in (204, 302, 426, 200):
            self.app.queue.append((status, named, body))
            self.courier.ask()
        self.assertEqual({path for _, path, *_ in self.app.seen}, {"/api/film/work"})
        self.assertEqual(self.walls.programs, [])
        self.assertEqual(installed(), before)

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
        answer = self.courier.calls / "answer"
        return relay.forward(address, program.token, call, None, answer, lambda: False)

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
        answer = self.courier.calls / "answer"
        said = relay.forward(address, "t", call, None, answer, lambda: False)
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


GB = 10**9


class LogFile(unittest.TestCase):
    def test_a_long_log_is_emptied_where_it_lies(self) -> None:
        with tempfile.TemporaryDirectory() as made:
            path = Path(made) / "courier.log"
            # As launchd holds it: open for good, under this one name.
            held = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
            self.addCleanup(os.close, held)
            with mock.patch.object(settings, "LOG_ROOM", 8):
                os.write(held, b"short\n")
                courier.trim(held)
                self.assertEqual(path.read_bytes(), b"short\n")
                os.write(held, b"longer\n")
                courier.trim(held)
                os.write(held, b"next\n")
            self.assertEqual(path.read_bytes(), b"next\n")


def calm(**other: object) -> house.House:
    return house.House(**{**CALM, **other})


CALM = {"others": 1.0, "ours": 0, "available": 30 * GB, "converting": False, "heat": False}


class Room(unittest.TestCase):
    """What the courier makes of one look, before a job and during one."""

    def setUp(self) -> None:
        self.found = calm()
        self.disks = {"home": 30 * GB, "jobs": 30 * GB}
        self.volumes = {"home": 1, "jobs": 1}
        self.clock = 0.0
        for patched in (
            mock.patch.object(machine.Machine, "look", lambda _: self.found),
            mock.patch.object(
                machine,
                "shutil",
                SimpleNamespace(disk_usage=lambda p: SimpleNamespace(free=self.disks[p.name])),
            ),
            mock.patch.object(
                machine,
                "os",
                SimpleNamespace(
                    stat=lambda p: SimpleNamespace(st_dev=self.volumes[p.name]),
                    walk=lambda _: (),  # Nothing in the job's folder.
                ),
            ),
        ):
            patched.start()
            self.addCleanup(patched.stop)
        self.machine = machine.Machine(Path("home"), Path("jobs"))

    def test_before_a_job(self) -> None:
        for wanted, found in [
            ("free", calm()),
            ("paused", calm(converting=True, others=None)),
            ("busy", calm(others=8.1)),
            ("free", calm(others=8.0)),
            ("busy", calm(heat=True)),
            ("busy", calm(available=13 * GB - 1)),
            ("free", calm(available=9 * GB, ours=4 * GB)),  # A test of ours holds the rest.
            ("busy", calm(others=None)),
            ("busy", calm(converting=None)),
            ("busy", calm(heat=None)),
            ("busy", calm(available=None)),
        ]:
            self.found = found
            self.assertEqual(self.machine.state(), wanted, found)

    def test_disk(self) -> None:
        during = self.machine.watch(lambda: self.clock)
        self.disks["home"] = 22 * GB - 1
        self.assertEqual((self.machine.state(), during().sign), ("busy", "go"))
        # A volume of its own for film, 12 GB of which 4 are written.
        self.disks, self.volumes = {"home": 30 * GB, "jobs": 8 * GB}, {"home": 1, "jobs": 2}
        self.assertEqual((self.machine.state(), during().sign), ("busy", "go"))
        self.disks["jobs"] = 12 * GB
        self.assertEqual(self.machine.state(), "free")
        self.disks["jobs"] = GB // 2 - 1
        self.assertEqual(during().sign, "end")
        self.disks = {"home": 10 * GB - 1, "jobs": 12 * GB}
        self.assertEqual(during().sign, "end")

    def test_who_ran_out_of_memory(self) -> None:
        during = self.machine.watch(lambda: self.clock)
        for held, own in ((settings.GAME_MEMORY, True), (settings.GAME_MEMORY - 1, False)):
            self.found = calm(available=settings.LOW_MEMORY - 1, ours=held)
            self.assertEqual((during().sign, during().own), ("end", own))
        # A full disk is the job's own only when its folder holds what a game may.
        self.found = calm(ours=settings.GAME_MEMORY)
        self.disks["home"] = settings.DISK_JOB - 1
        for held, own in ((settings.GAME_DISK, True), (settings.GAME_DISK - 1, False)):
            with mock.patch.object(machine, "size", return_value=held):
                self.assertEqual((during().sign, during().own), ("end", own))

    def test_what_a_folder_takes(self) -> None:
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(machine, "os", os):
            inner = Path(folder) / "tmp"
            inner.mkdir()
            (inner / "film").write_bytes(b"x" * 100_000)
            held = machine.size(Path(folder))
            os.link(inner / "film", Path(folder) / "again")
            self.assertGreaterEqual(held, 100_000)
            self.assertEqual(machine.size(Path(folder)), held)

    def test_during_a_job(self) -> None:
        during = self.machine.watch(lambda: self.clock)

        def at(clock: float, **other: object) -> str | None:
            self.clock, self.found = clock, calm(**other)
            return during().sign

        self.assertEqual(at(0, converting=True), "pause")
        self.assertEqual(at(1), "go")
        self.assertEqual(at(10, others=9.0), "go")
        self.assertEqual(at(39, others=9.0), "go")
        self.assertEqual(at(40, others=9.0), "pause")
        self.assertEqual(at(41, others=None), "pause")  # What cannot be told changes nothing.
        self.assertEqual(at(42), "go")
        self.assertIsNone(at(43, others=None))
        self.assertEqual(at(50, heat=True), "go")
        self.assertEqual(at(109, heat=True), "go")
        self.assertEqual(at(110, heat=True), "pause")
        self.assertIsNone(at(111, converting=None))
        self.assertEqual(at(112, available=3 * GB), "go")
        self.assertEqual(at(113, available=3 * GB - 1), "end")


class Hard(Case):
    """What the review of the first courier found."""

    def test_not_free_after_a_sweep_that_failed(self) -> None:
        self.install()
        self.assertEqual(self.courier.ask(), settings.ASK_EVERY)

        def broken() -> bool:
            raise subprocess.TimeoutExpired("kill", 1)

        self.walls.sweep, sweep = broken, self.walls.sweep
        self.addCleanup(sweep)
        self.courier.run_lease(
            VALUES["lease"], VALUES["pass"], VALUES["package"], self.home, self.clock + 60
        )
        self.assertTrue(self.courier.dirty)
        self.courier.ask()
        self.assertEqual(json.loads(self.app.seen[-1][3])["state"], "busy")
        self.assertFalse(self.courier.trial(self.home))
        self.walls.sweep = sweep
        self.assertTrue(self.courier.trial(self.home))

    def test_dirty_as_soon_as_a_job_starts(self) -> None:
        dirty = []
        start = self.walls.start

        def started(*args):
            dirty.append(self.courier.dirty)
            return start(*args)

        self.walls.start = started
        self.courier.dirty = False
        self.app.route = lambda seen: (410, {}, b"")
        self.job().run(VALUES["package"], self.home)
        self.assertEqual(dirty, [True])

    def test_a_program_that_drips(self) -> None:
        def drip(listening: socket.socket) -> None:
            with listening, contextlib.suppress(OSError):
                connection, _ = listening.accept()
                with connection:
                    for byte in b"HTTP/1.0 200 OK\r\nX: " + b"x" * 5000:
                        connection.send(bytes([byte]))
                        self.clock += 1
                        threading.Event().wait(0.001)

        class Process:
            token = "t"

            def poll(self) -> None:
                return None

        def start(program: Path, job: Path, listening: socket.socket, kind: str) -> Process:
            threading.Thread(target=drip, args=(listening.dup(),), daemon=True).start()
            return Process()

        self.walls.start = start
        job = self.job()
        job.until = self.clock + 30  # Sooner than PROGRAM_START.
        job.run(VALUES["package"], self.home)
        self.assertEqual(job.why, "program")
        self.assertLess(self.clock, NOW + settings.PROGRAM_START)

    def test_an_app_that_never_ends_its_answer(self) -> None:
        release = threading.Event()
        self.addCleanup(release.set)

        def held(seen):
            self.clock += settings.APP_TOTAL
            release.wait(5)
            return 204, {}, b""

        self.app.route = held
        self.assertIsNone(self.courier.work("free", None))
        self.assertFalse(release.is_set())

    def test_a_process_list_that_takes_too_long(self) -> None:
        def slow(*_: str) -> str:
            raise subprocess.TimeoutExpired("ps", 10)

        with mock.patch.object(house, "_said", slow):
            looking = machine.Machine(self.home, self.courier.jobs)
            self.assertEqual(looking.state(), "busy")
            with mock.patch.object(looking, "short_of_disk", lambda *_: False):
                self.assertIn(looking.watch(lambda: self.clock)().sign, (None, "pause"))

    def test_a_full_disk_ends_the_job(self) -> None:
        (self.courier.calls / f"{VALUES['other']}.body").mkdir()  # It cannot be written.
        self.app.queue = [reply_of("call-body")]
        job = self.job()
        job.have = {VALUES["other"]: None}
        with mock.patch.object(Path, "unlink"):
            job.answer(relay.Call(VALUES["other"], "PUT", "/input/a", "", 7))
        self.assertEqual((job.why, len(self.app.seen), self.slept), ("busy", 1, []))

    def test_a_refusal_goes_to_the_file_too(self) -> None:
        self.app.queue = [(404, {}, b"x" * 100)]
        sink = self.home / "sink"
        reply = exchange(self.app.connect, "GET", "/", {}, limit=100, sink=sink)
        self.assertEqual((reply.data, reply.size, sink.stat().st_size), (b"", 100, 100))

    def test_a_dropped_call_frees_its_place(self) -> None:
        asked, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)

        def held(seen):
            asked.set()
            release.wait(10)
            return 200, {}, b""

        listening = socket.create_server(("127.0.0.1", 0))
        program = Program(listening, held)
        listening.close()
        self.addCleanup(program.die)
        job = self.job()
        job.address, job.token = program.server.server_address, program.token
        job.have = {VALUES["call"]: None}
        call = relay.Call(VALUES["call"], "GET", "/status", "", 0)
        worker = threading.Thread(target=job.answer, args=(call,), daemon=True)
        worker.start()
        self.assertTrue(asked.wait(5))
        job.have.pop(VALUES["call"])
        worker.join(5)
        self.assertFalse(worker.is_alive())
        self.assertFalse(release.is_set())
        self.assertEqual((self.app.seen, job.why), ([], None))

    def test_the_clock_of_a_call_stands_while_paused(self) -> None:
        job = self.job()
        spent = job.clock(settings.PROGRAM_TIMEOUT)
        job.running.clear()
        self.clock += 900
        self.assertFalse(spent())
        job.running.set()
        self.clock += settings.PROGRAM_TIMEOUT - 1
        self.assertFalse(spent())
        self.clock += 1
        self.assertTrue(spent())

    def test_silence_alone_does_not_end_a_call(self) -> None:
        def late(seen):
            threading.Event().wait(0.1)
            return 200, {}, b"ok"

        listening = socket.create_server(("127.0.0.1", 0))
        program = Program(listening, late)
        listening.close()
        self.addCleanup(program.die)
        call = relay.Call(VALUES["call"], "GET", "/status", "", 0)
        address, answer = program.server.server_address, self.courier.calls / "answer"
        with mock.patch.object(settings, "PROGRAM_TIMEOUT", 0.02):
            said = relay.forward(address, program.token, call, None, answer, lambda: False)
        self.assertEqual(said.status, 200)


class Unpacking(Case):
    def refused(self, raw: bytes) -> None:
        archive = self.home / "package"
        archive.write_bytes(gzip.compress(raw))
        folder = Path(tempfile.mkdtemp(dir=self.home))
        with self.assertRaises(Refused):
            package.unpack(archive, folder)

    def test_a_long_header(self) -> None:
        for kind in (tarfile.PAX_FORMAT, tarfile.GNU_FORMAT):
            raw = io.BytesIO()
            with tarfile.open(fileobj=raw, mode="w", format=kind) as tar:
                tar.addfile(tarfile.TarInfo("a" * (settings.MAX_HEADER + 1)))
            self.refused(raw.getvalue())

    def test_headers_count_as_unpacked_bytes(self) -> None:
        raw = gzip.decompress(tarball({str(number): b"" for number in range(100)}))
        with mock.patch.object(settings, "MAX_UNPACKED", 100 * 500):
            self.refused(raw)

    def test_what_a_stopped_courier_left(self) -> None:
        shared = self.courier.packages.shared
        (shared / "scratch-old" / "gone").mkdir(parents=True)
        self.new_courier()
        self.assertEqual(list(shared.glob("scratch-*")), [])

    def test_a_package_that_recurses(self) -> None:
        data = tarball({"a": b"1"})
        self.app.route = lambda seen: (200, {}, data)
        with mock.patch.object(package, "unpack", side_effect=RecursionError):
            self.assertFalse(self.courier.packages.fetch(hashlib.sha256(data).hexdigest()))

    def test_a_file_with_holes(self) -> None:
        raw = io.BytesIO()
        with tarfile.open(fileobj=raw, mode="w", format=tarfile.PAX_FORMAT) as tar:
            member = tarfile.TarInfo("holes")
            member.size = 1
            member.pax_headers = {"GNU.sparse.map": "0,1", "GNU.sparse.size": str(10**13)}
            tar.addfile(member, io.BytesIO(b"x"))
        self.refused(raw.getvalue())

    def test_tried_again_later(self) -> None:
        data = tarball({"a": b"1"})
        name = hashlib.sha256(data).hexdigest()
        self.app.route = lambda seen: (200, {}, data)
        self.walls.good = False
        self.assertFalse(self.courier.packages.fetch(name))
        self.walls.good = True
        self.assertFalse(self.courier.packages.fetch(name))
        self.clock += settings.TRY_AGAIN
        self.assertTrue(self.courier.packages.fetch(name))


if __name__ == "__main__":
    unittest.main()
