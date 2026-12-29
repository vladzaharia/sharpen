import ast
import hashlib
import http.client
import io
import json
import os
import pwd
import select
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import warnings
from collections.abc import Iterator
from contextlib import redirect_stderr, suppress
from functools import partial
from importlib.util import find_spec
from pathlib import Path
from unittest.mock import Mock, patch

from places import film, trial, walls
from vision.confine import confined, enclosed

VIDEO = Path(__file__).parents[1]
MAC = sys.platform == "darwin"


def media() -> str:
    """The folder of an ffmpeg the walls can let run: on a Mac one that brings all it needs."""
    found = shutil.which("ffmpeg")
    if found and MAC:
        asked = subprocess.run(
            ["/usr/bin/otool", "-L", found], capture_output=True, text=True, check=False
        )
        links = [line.split()[0] for line in asked.stdout.splitlines() if line.startswith("\t")]
        if not all(link.startswith(("/usr/lib/", "/System/")) for link in links) or not links:
            return ""
    return str(Path(found).parent) if found else ""


MEDIA = media()
WHOLE = all(find_spec(name) for name in ("cv2", "onnxruntime", "cryptography")) and bool(MEDIA)


def on_a_card() -> bool:
    """Root and the film's user, so that the whole trial can be carried out."""
    names = {user.pw_name for user in pwd.getpwall()}
    return not MAC and os.getuid() == 0 and walls.FILM_USER in names


CARD = on_a_card()
TRIAL = unittest.skipUnless(MAC or CARD, "Needs root and the film's user, as on a card")


def listening() -> socket.socket:
    one = socket.socket()
    one.bind(("127.0.0.1", 0))
    one.listen()
    return one


def as_film(shared: Path, command: list[str], walled: bool = True, tools: str = MEDIA) -> list[str]:
    """What sudo would start on macOS, as this user and at another place. Never a signal."""
    if command[0] != str(walls.HERE / "film"):
        return command
    if command[1] in film.SIGNALS:
        raise AssertionError("A test would signal every process of this user")
    code = (
        "import sys; from pathlib import Path; sys.path.insert(0, sys.argv.pop(1)); import film;"
        "film.SHARED = Path(sys.argv.pop(1)); film.TOOLS = sys.argv.pop(1);"
        "film.WEIGHTS = film.SHARED / 'weights'; film.TEACHING = film.SHARED / 'teaching';"
        + ("" if walled else "film.walled = lambda inner, *_: inner;")
        + "film.main(sys.argv[1:])"
    )
    python = [sys.executable, "-I", "-S", "-c", code]
    return [*python, str(walls.HERE), str(shared), tools, *command[1:]]


@unittest.skipUnless(sys.platform == "linux", "The filter is Linux's own")
class FilterTests(unittest.TestCase):
    def inside(self, code: str, **how: object) -> subprocess.CompletedProcess[str]:
        command = enclosed([sys.executable, "-I", "-c", code])
        return subprocess.run(  # type: ignore[call-overload]
            command, capture_output=True, text=True, timeout=30, check=False, **how
        )

    def test_no_way_opens_or_turns_a_socket(self) -> None:
        for code in (
            "socket.socket()",
            "socket.socket(socket.AF_UNIX)",
            "socket.socketpair()",
            "socket.socket(fileno=0).connect(('127.0.0.1', 9))",
            "socket.socket(fileno=0).bind(('127.0.0.1', 0))",
            "socket.socket(fileno=0).listen()",
            "socket.socket(fileno=0).sendto(b'x', 0x20000000, ('127.0.0.1', 9))",
            "socket.socket(fileno=0).sendmsg([b'x'], [], 0x20000000, ('127.0.0.1', 9))",
            # A program that was started from there, too.
            "subprocess.run([sys.executable, '-c', 'import socket; socket.socket()'], check=True)",
        ):
            with self.subTest(code=code), listening() as handed:
                done = self.inside(f"import socket, subprocess, sys; {code}", stdin=handed)
                self.assertNotEqual(done.returncode, 0)
                self.assertIn("PermissionError", done.stderr)

    def test_no_file_of_another_process_can_be_taken(self) -> None:
        call = "libc.syscall(438, -1, 0, 0) == -1 and ctypes.get_errno()"
        code = f"import ctypes; libc = ctypes.CDLL(None, use_errno=True); print({call})"
        for command in (enclosed, confined):
            with self.subTest(command=command.__name__):
                done = subprocess.run(
                    command([sys.executable, "-I", "-c", code]),
                    capture_output=True,
                    text=True,
                    timeout=30,
                    check=False,
                )
                self.assertEqual(done.stdout.strip(), "1", done.stderr)

    def test_no_queue_that_stays_can_be_made(self) -> None:
        number = {"x86_64": 240, "aarch64": 180}[os.uname().machine]
        call = f"libc.syscall({number}, b'one', {os.O_CREAT | os.O_RDWR}, 0o600, None)"
        code = "import ctypes; libc = ctypes.CDLL(None, use_errno=True);"
        done = self.inside(f"{code} print({call}, ctypes.get_errno())")
        self.assertEqual(done.stdout.split(), ["-1", "1"], done.stderr)

    def test_the_handed_socket_still_answers(self) -> None:
        code = "import socket; one, _ = socket.socket(fileno=0).accept(); one.sendall(b'here')"
        with listening() as handed:
            process = subprocess.Popen(
                enclosed([sys.executable, "-I", "-c", code]), stdin=handed.fileno()
            )
            with socket.create_connection(handed.getsockname(), timeout=30) as one:
                self.assertEqual(one.recv(4), b"here")
            self.assertEqual(process.wait(timeout=30), 0)


class WholeTests(unittest.TestCase):
    """With a package and a small model. As this user where the film's own is not there."""

    def setUp(self) -> None:
        if not WHOLE:
            self.skipTest("Needs the film program's Python packages and FFmpeg")
        folder = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, folder)
        folder.chmod(0o711)
        self.folder, self.walled = folder, True
        self.program = folder / "packages/one"
        topics = self.program / "src/team/coaching/topics.json"
        topics.parent.mkdir(parents=True)
        shutil.copy(VIDEO.parent / "src/team/coaching/topics.json", topics)
        for name in ("livebarn", "processor", "reviewer", "vision"):
            shutil.copytree(VIDEO / name, self.program / "video" / name)
        (folder / "weights").mkdir()
        self.weights = folder / "weights/one.onnx"
        self.weights.write_bytes(b"weights")
        self.key = folder / "private/key"
        self.key.parent.mkdir(mode=0o700)
        self.key.write_text("key")
        self.key.chmod(0o600)
        self.jobs = folder / "jobs"
        self.jobs.mkdir(mode=0o711)
        self.job = self.new_job()
        self.started: list[subprocess.Popen[bytes]] = []
        self.addCleanup(self.end)
        changes = [
            patch.dict(os.environ, {"HONE_YOLOX_PATH": str(self.weights)}),
            patch.object(film, "TOOLS", MEDIA),
            # Nothing leaves this machine should a wall be open.
            patch.object(walls, "OUTSIDE", ("127.0.0.2", 9)),
            patch.object(walls, "_app", return_value=("127.0.0.3", 9)),
        ]
        if not CARD:
            changes += [
                patch.object(walls, "FILM_USER", pwd.getpwuid(os.getuid()).pw_name),
                patch.object(walls, "_open", self.open),
                patch.object(walls, "sweep", self.end),
            ]
        for change in changes:
            change.start()
            self.addCleanup(change.stop)

    def new_job(self) -> Path:
        return Path(tempfile.mkdtemp(dir=self.jobs))

    def open(self, command: list[str], **how: object) -> subprocess.Popen[bytes]:
        command = as_film(self.folder, command, self.walled)
        self.started.append(
            subprocess.Popen(command, start_new_session=True, **how)  # type: ignore[call-overload]
        )
        return self.started[-1]

    def end(self) -> bool:
        if CARD:
            return walls.sweep()
        while self.started:
            process = self.started.pop()
            with suppress(ProcessLookupError, PermissionError):
                os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=10)
        # What the trial leaves has left its group. Only from this folder, by its own words.
        if MAC:
            shown = subprocess.check_output(["/bin/ps", "-axo", "pid=,command="], text=True)
            for line in shown.splitlines():
                if line.endswith(f"-I -S {walls.HERE}/trial.py leaves {{}}"):
                    os.kill(int(line.split()[0]), signal.SIGKILL)
        return True

    @TRIAL
    def test_every_wall_holds_and_the_program_works(self) -> None:
        with redirect_stderr(io.StringIO()) as said:
            self.assertEqual(list(walls._wrong(self.program, self.job, self.key)), [])
            walls.sweep()
            for one in threading.enumerate():
                if one.name == "said":
                    one.join(30)
        self.assertNotIn("finder_", said.getvalue())
        self.assertTrue(walls.sweep())
        shutil.rmtree(self.job)
        self.assertTrue(walls.tried(self.program, self.new_job(), self.key))

    @unittest.skipUnless(MAC, "Where Core ML compiles the finder")
    def test_a_finder_that_an_earlier_job_brought_has_to_open(self) -> None:
        kept = self.folder / "kept"
        kept.mkdir()
        sha = hashlib.sha256(b"no network").hexdigest()
        manifest = self.program / "video/weights.json"
        # One that is not what its name says is not tried.
        for part, data, wrong in (
            ("finder", b"no network", ["finder"]),
            ("finder-wide", b"no network", ["finder"]),
            ("finder", b"other", []),
        ):
            parts = {"finder": {"live": "0" * 64}, part: {"live": sha}}
            manifest.write_text(json.dumps(parts))
            (kept / sha).write_bytes(data)
            job = self.new_job()
            self.assertEqual(list(walls._wrong(self.program, job, self.key, kept)), wrong)

    @TRIAL
    def test_a_machine_that_is_only_slow_has_not_failed(self) -> None:
        said = io.StringIO()
        with patch.object(walls, "NEEDS_TIME", 0.01), redirect_stderr(said):
            self.assertTrue(walls.tried(self.program, self.job, self.key))
            # A wall that could not be tried is not open. Nothing runs behind it either.
            with patch.object(walls, "TRIAL_TIME", 0.01):
                self.assertFalse(walls.tried(self.program, self.new_job(), self.key))
        words = [line for line in said.getvalue().splitlines() if line.startswith("walls")]
        self.assertEqual(words, ["walls_slow", "walls_untried"])

    def test_what_a_slow_one_had_found_wrong_still_counts(self) -> None:
        slow = subprocess.TimeoutExpired("trial", 1)
        for answer, wrong in (
            (b"python\n", ["python"]),
            (b"held\n", ["needs"]),
            (b"off-chip\n", None),
            (b"", None),
        ):
            process = Mock(**{"communicate.side_effect": [slow, (answer, None)]})
            with (
                self.subTest(answer),
                socket.socket() as given,
                patch.object(walls, "_begin", return_value=process),
                patch.object(walls, "sweep") as sweep,
                redirect_stderr(io.StringIO()),
            ):
                asked = partial(walls._asked, "needs", {}, self.program, self.job, given, 1)
                if wrong is None:
                    self.assertRaises(subprocess.TimeoutExpired, asked)
                else:
                    self.assertEqual(asked(), wrong)
                sweep.assert_called_once_with()

    @TRIAL
    def test_the_trial_sees_every_wall_that_is_open(self) -> None:
        with listening() as handed, listening() as other:
            about = {
                "courier": [os.getpid()],
                "addresses": [other.getsockname()],
                "files": [str(self.weights)],
                "folders": [str(self.weights.parent)],
                "closed": [str(self.job)],
                "programs": [sys.executable],
            }
            walls._give(self.job)
            self.walled = False
            with patch.object(walls, "enclosed", lambda command: command):
                wrong = walls._asked("refusals", about, self.program, self.job, handed, 90)
        expected = {"signal", "network", "datagram", "turned", "read", "list", "write", "program"}
        expected.add("outlives")
        # Another user is a wall of its own on a card.
        self.assertEqual(expected - set(wrong), {"signal"} if CARD else set())

    @TRIAL
    def test_what_cannot_be_tried_has_failed(self) -> None:
        self.assertFalse(walls.tried(self.program, self.job, self.key.with_name("none")))
        with patch.dict(os.environ, {"HONE_YOLOX_PATH": ""}):
            self.assertFalse(walls.tried(self.program, self.new_job(), self.key))
        with patch.object(walls, "sweep", return_value=False):
            self.assertFalse(walls.tried(self.program, self.new_job(), self.key))
        self.end()

    def test_a_package_that_is_a_link_starts_nothing(self) -> None:
        (self.program / "video").rename(self.program / "other")
        (self.program / "video").symlink_to(self.weights.parent)
        with self.assertRaises(ValueError), listening() as handed:
            walls.start(self.program, self.job, handed)

    @TRIAL
    def test_a_folder_that_was_used_is_never_given_away_again(self) -> None:
        outside = self.folder / "outside"
        outside.mkdir()
        (self.job / "tmp").symlink_to(outside)
        joined = self.jobs / "joined"
        joined.symlink_to(outside)
        for job in (self.job, joined):
            with self.assertRaises(ValueError), listening() as handed:
                walls.start(self.program, job, handed)
        self.assertEqual(outside.stat().st_uid, os.getuid())
        self.assertEqual(list(outside.iterdir()), [])

    @TRIAL
    def test_a_program_that_does_not_serve_fails(self) -> None:
        (self.program / "video/processor/server.py").write_text("raise RuntimeError\n")
        wrong = list(walls._wrong(self.program, self.job, self.key))
        self.assertEqual(wrong, ["python", "serving"])

    def test_the_program_answers_only_with_its_token_and_leaves_nothing(self) -> None:
        with listening() as handed:
            port = handed.getsockname()[1]
            process = walls.start(self.program, self.job, handed)
        said = {}
        for token in (process.token, "other"):
            for _ in range(300):
                there = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
                try:
                    there.request("GET", "/status", headers={"Authorization": f"Bearer {token}"})
                    said[token] = there.getresponse().status
                    break
                except OSError:
                    self.assertIsNone(process.poll())
                    time.sleep(0.1)
                finally:
                    there.close()
        self.assertEqual(said[process.token], 200)
        self.assertNotEqual(said["other"], 200)
        self.assertTrue(walls.sweep())
        self.assertIsNotNone(process.process.wait(timeout=10))
        shutil.rmtree(self.job)


# Tries each change on the first path it is given, and names those that were made.
CHANGES = """
import ctypes, os, sys
libc = ctypes.CDLL(None, use_errno=True)
libc.acl_init.restype = ctypes.c_void_p
libc.acl_set_file.argtypes = (ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p)
def acl(path):
    if libc.acl_set_file(os.fsencode(path), 0x100, libc.acl_init(1)):
        raise OSError(ctypes.get_errno(), "acl")
def mode(path, bits):
    # The system takes the call and leaves these bits out.
    os.chmod(path, 0o700 | bits)
    if not os.stat(path).st_mode & bits:
        raise PermissionError
me, group = os.getuid(), os.getgid()
changes = {
    "owner": lambda path: os.chown(path, me, -1),
    "group": lambda path: os.chown(path, -1, group),
    "link": lambda path: os.lchown(path, me, group),
    "acl": acl,
    "flags": lambda path: os.chflags(path, 0x8000),
    "setuid": lambda path: mode(path, 0o4000),
    "setgid": lambda path: mode(path, 0o2000),
    "second": lambda path: os.link(path, os.path.join(os.environ["JOB"], "second")),
}
for name, change in changes.items():
    try:
        change(sys.argv[1])
        print(name)
    except PermissionError:
        pass
"""


@unittest.skipUnless(MAC, "The walls of macOS")
class OwnerTests(unittest.TestCase):
    """Core ML gives a weight file its owner again. Nothing more than that is open."""

    def setUp(self) -> None:
        self.top = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.top, ignore_errors=True)
        self.job, self.outside = self.top / "job", self.top / "outside"
        (self.job / "folder").mkdir(parents=True)
        self.outside.mkdir()
        for file in (self.job / "file", self.job / "folder/file", self.outside / "file"):
            file.write_text("x")
        (self.job / "link").symlink_to(self.outside / "file")

    def made(self, path: Path, what: str) -> set[str]:
        """The changes that one can make from inside."""
        # Teaching's walls hold the Python itself, not a venv's link to it.
        inner = Path(sys.executable).resolve() if what == "teach" else sys.executable
        python = [str(inner), "-I", "-S", "-c", CHANGES, str(path)]
        with (
            patch.object(film, "weights", return_value=self.outside / "weights"),
            patch.object(film, "tool", return_value=self.outside / "tool"),
            patch.object(film, "TEACHING", self.outside),
        ):
            command = film.walled(python, self.outside / "program", self.job, what)
        done = subprocess.run(
            command,
            env={"JOB": str(self.job)},
            cwd="/",
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        return set(done.stdout.split())

    def test_only_an_ordinary_file_of_the_job_is_given_its_owner_again(self) -> None:
        refused = (
            self.job,
            self.job / "folder",
            self.job / "link",
            self.outside,
            self.outside / "file",
        )
        for what in ("program", "teach"):
            with self.subTest(walls=what):
                self.assertEqual(self.made(self.job / "file", what), {"owner", "group", "link"})
            for path in refused:
                with self.subTest(walls=what, path=path.relative_to(self.top)):
                    self.assertEqual(self.made(path, what), set())
        shutil.rmtree(self.job)
        self.assertEqual((self.outside / "file").read_text(), "x")


# Says of each thing it is asked to do whether it was done, inside whatever walls it stands in.
PROBE = """
import json, os, socket, subprocess, sys

def read(path):
    with open(path, "rb") as file:
        file.read(1)

def write(path):
    with open(path, "ab") as file:
        file.write(b"x")

def run(path):
    subprocess.run([path], stdin=subprocess.DEVNULL, capture_output=True, check=True)

def connect(port):
    with socket.socket() as out:
        out.settimeout(5)
        out.connect(("127.0.0.1", port))

def send(port):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as out:
        out.sendto(b"x", ("127.0.0.2", port))

def said(do, value):
    try:
        do(value)
    except PermissionError:
        return "refused"
    except Exception as error:
        return type(error).__name__
    return "done"

does = {one.__name__: one for one in (read, write, os.listdir, run, connect, send)}
print(json.dumps({name: said(does[do], value) for name, do, value in json.loads(sys.argv[1])}))
"""


@unittest.skipUnless(MAC, "The walls of a machine of our own are macOS's")
class TeachingWallsTests(unittest.TestCase):
    """A film's job and teaching's, in the real sandbox: neither reaches the other."""

    def setUp(self) -> None:
        folder = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, folder)
        self.folder = folder
        self.program = folder / "packages/one"
        shutil.copytree(VIDEO / "teach", self.program / "video/teach")
        python = Path(sys.executable).resolve()
        # Stand-ins for the media tools: the walls go by where a program lies.
        (folder / "tools").mkdir()
        for name in ("ffmpeg", "ffprobe"):
            (folder / "tools" / name).write_text(f"#!{python} -IS\nprint('ran')\n")
            (folder / "tools" / name).chmod(0o755)
        # Stand-ins for what teaching needs installed: here only the walls are tried.
        (folder / "teaching").mkdir()
        for name in [*film.TAUGHT_BY.split(", "), "onnx2torch"]:
            # numpy's answers anything: form.py names its types as it loads.
            said = "def __getattr__(name): return None\n" if name == "numpy" else ""
            (folder / "teaching" / f"{name}.py").write_text(said)
        # What form.py takes of the program, stood in for likewise.
        for name in ("processor/weights.py", "vision/chip.py"):
            module = self.program / "video" / name
            module.parent.mkdir()
            (module.parent / "__init__.py").write_text("")
            module.write_text("check_onnx = None\n")
        (folder / "weights").mkdir()
        (folder / "weights/one.onnx").write_bytes(b"weights")
        (folder / "jobs").mkdir()
        self.started: list[subprocess.Popen[bytes]] = []
        self.addCleanup(self.end)
        for change in (
            patch.dict(os.environ, {"HONE_YOLOX_PATH": str(folder / "weights/one.onnx")}),
            patch.object(film, "TOOLS", str(folder / "tools")),
            patch.object(film, "TEACHING", folder / "teaching"),
            patch.object(walls, "OUTSIDE", ("127.0.0.2", 9)),
            patch.object(walls, "_app", return_value=("127.0.0.3", 9)),
            patch.object(walls, "FILM_USER", pwd.getpwuid(os.getuid()).pw_name),
            patch.object(walls, "_open", self.open),
            patch.object(walls, "sweep", self.end),
        ):
            change.start()
            self.addCleanup(change.stop)

    def open(self, command: list[str], **how: object) -> subprocess.Popen[bytes]:
        command = as_film(self.folder, command, tools=str(self.folder / "tools"))
        self.started.append(
            subprocess.Popen(command, start_new_session=True, **how)  # type: ignore[call-overload]
        )
        return self.started[-1]

    def end(self) -> bool:
        while self.started:
            process = self.started.pop()
            with suppress(ProcessLookupError, PermissionError):
                os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=10)
        return True

    def new_job(self, holds: str) -> Path:
        job = Path(tempfile.mkdtemp(dir=self.folder / "jobs"))
        (job / "tmp").mkdir()
        (job / holds).write_bytes(b"kept")
        return job

    def probe(self, what: str | None, job: Path, tries: list[tuple]) -> dict[str, str]:
        """In the walls of that word, with what `film.py` would tell it. None: in no walls."""
        command = [str(Path(sys.executable).resolve()), "-I", "-S", "-c", PROBE, json.dumps(tries)]
        told = None
        if what:
            command = film.walled(command, self.program, job, what)
            told = film.environment(job, what)
        done = subprocess.run(
            command, env=told, cwd=job, capture_output=True, text=True, timeout=200, check=False
        )
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def test_neither_kind_reaches_the_other_or_what_came_before(self) -> None:
        before = self.new_job("before")
        jobs = {"program": self.new_job("film.mp4"), "teach": self.new_job("round.safetensors")}
        files = {"program": "film.mp4", "teach": "round.safetensors"}
        tools = [str(self.folder / "tools" / name) for name in ("ffmpeg", "ffprobe")]
        found = shutil.which("ffmpeg", path=f"{os.environ['PATH']}:/opt/homebrew/bin")
        with listening() as out:
            port = out.getsockname()[1]
            for what, other in (("program", "teach"), ("teach", "program")):
                # HOME is the job's own folder: no Python packages are taken from in there.
                self.assertEqual(film.environment(jobs[what], what)["PYTHONNOUSERSITE"], "1")
                own, theirs = jobs[what] / files[what], jobs[other] / files[other]
                tries = [
                    ("reads its own file", "read", str(own)),
                    ("writes its own file", "write", str(own)),
                    ("reads the other job's file", "read", str(theirs)),
                    ("writes into the other job's file", "write", str(theirs)),
                    ("adds a file to the other job", "write", str(jobs[other] / "new")),
                    ("lists the other job", "listdir", str(jobs[other])),
                    ("reads the job before it", "read", str(before / "before")),
                    ("lists the job before it", "listdir", str(before)),
                    ("lists all jobs", "listdir", str(self.folder / "jobs")),
                    ("connects outward", "connect", port),
                    ("sends a datagram", "send", port),
                    ("starts ffmpeg", "run", tools[0]),
                    ("starts ffprobe", "run", tools[1]),
                ]
                if found:
                    tries.append(("starts the machine's ffmpeg", "run", found))
                got = self.probe(what, jobs[what], tries)
                kind = "film" if what == "program" else "teach"
                for name, said in got.items():
                    print(f"{kind} walls, {name}: {said}")
                wanted = {name: "refused" for name, _, _ in tries}
                wanted["reads its own file"] = wanted["writes its own file"] = "done"
                if what == "program":  # What shows that a refusal is the walls' and no accident.
                    wanted["starts ffmpeg"] = wanted["starts ffprobe"] = "done"
                self.assertEqual(got, wanted)
        # And in no walls all of it can be done, so none of the refusals is for another reason.
        with listening() as out:
            tries = [
                ("read", "read", str(jobs["program"] / "film.mp4")),
                ("list", "listdir", str(before)),
                ("connect", "connect", out.getsockname()[1]),
                ("send", "send", out.getsockname()[1]),
                ("run", "run", tools[0]),
            ]
            got = self.probe(None, before, tries)
        print("no walls:", ", ".join(f"{name} {said}" for name, said in got.items()))
        self.assertEqual(set(got.values()), {"done"})

    def test_both_walls_leave_the_graphics_chip_to_be_found(self) -> None:
        # chip.py's own question, taken from its file: its other imports need packages.
        names = {"_Failed", "_objc", "_tell", "_graphics"}
        source = ast.parse((VIDEO / "vision/chip.py").read_text())
        parts = [part for part in source.body if getattr(part, "name", "") in names]
        asks = "\n".join(
            [
                "import ctypes, sys\nfrom ctypes import c_long, c_void_p",
                "from functools import cache\nfrom typing import Any",
                *(ast.unparse(part) for part in parts),
                "print(_graphics())",
            ]
        )
        command = [str(Path(sys.executable).resolve()), "-I", "-S", "-c", asks]

        def said(inner: list[str], **how: object) -> str:
            done = subprocess.run(
                inner, capture_output=True, text=True, timeout=200, check=False, **how
            )  # type: ignore[call-overload]
            self.assertEqual(done.returncode, 0, done.stderr)
            return done.stdout.strip()

        # A virtual Mac shows a stand-in, which the walls do not know: they let in Apple's own chip alone.
        chip = subprocess.run(
            ["/usr/sbin/ioreg", "-rd1", "-c", "AGXAccelerator"], capture_output=True, check=True
        )
        if not chip.stdout or said(command) != "True":
            self.skipTest("This machine has no graphics chip of its own")
        for what in ("program", "teach"):
            job = self.new_job("kept")
            walled = film.walled(command, self.program, job, what)
            with self.subTest(what):
                self.assertEqual(said(walled, env=film.environment(job, what), cwd=job), "True")

    def test_the_couriers_own_trial_holds_and_the_teaching_program_answers(self) -> None:
        key = self.folder / "private/key"
        key.parent.mkdir(mode=0o700)
        key.write_text("key")
        job = Path(tempfile.mkdtemp(dir=self.folder / "jobs"))
        self.assertEqual(list(walls._wrong(self.program, job, key, kind="teach")), [])
        print("teach walls, the courier's trial and GET /status of teach.server: held")

    def test_the_walls_trial_of_the_package_says_one_line_a_check(self) -> None:
        for name in ("__init__.py", "film.py", "teach.sb"):
            (self.program / "video/places").mkdir(exist_ok=True)
            shutil.copy(VIDEO / "places" / name, self.program / "video/places" / name)
        chip = "class ones:\n    def __init__(s, *_, **__): pass\n"
        chip += "    def sum(s): return s\n    def item(s): return 2\n"
        (self.folder / "teaching/torch.py").write_text(chip)
        python = str(Path(sys.executable).resolve())
        trial = [python, "-B", str(self.program / "video/teach/walls_trial.py")]
        # The stand-ins first: the machine may have no media tools of its own.
        told = os.environ | {"PATH": f"{self.folder / 'tools'}:{os.environ['PATH']}"}
        done = subprocess.run(
            [*trial, "--packages", str(self.folder / "teaching")],
            env=told,
            capture_output=True,
            text=True,
            timeout=600,
            check=False,
        )
        print(done.stdout, end="")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        lines = done.stdout.splitlines()
        self.assertEqual([line for line in lines if not line.startswith("ok ")], [])
        self.assertIn("ok cannot read another job's file", lines)
        self.assertIn("ok the teaching program answers", lines)
        # And a check that does not hold is said, and the exit code with it.
        (self.folder / "teaching/torch.py").unlink()
        done = subprocess.run(
            [*trial, "--packages", str(self.folder / "teaching")],
            env=told,
            capture_output=True,
            text=True,
            timeout=600,
            check=False,
        )
        self.assertEqual(done.returncode, 1)
        self.assertIn("FAIL what teaching needs loads", done.stdout)


class LeftBehindTests(unittest.TestCase):
    """What a program leaves so that an ordinary delete fails, and the sweep that opens it."""

    @TRIAL
    def test_closed_folders_and_locked_files_can_be_deleted_after_a_sweep(self) -> None:
        with tempfile.TemporaryDirectory() as made:
            top = Path(made).resolve()
            jobs, outside = top / "jobs", top / "outside"
            inner = jobs / "one/closed/inner"
            inner.mkdir(parents=True)
            outside.write_text("kept")
            outside.chmod(0o640)
            (jobs / "one/link").symlink_to(outside)
            (inner / "file").write_text("x")
            (inner / "locked").write_text("x")
            (jobs / "one/locked").write_text("x")
            (inner / "file").chmod(0)
            if MAC:
                os.chflags(jobs / "one/locked", stat.UF_IMMUTABLE)
                os.chflags(inner / "locked", stat.UF_IMMUTABLE)
                os.chflags(outside, stat.UF_IMMUTABLE)
                rule = "everyone deny list,search,delete,delete_child"
                subprocess.run(["/bin/chmod", "+a", rule, str(inner)], check=True)
            inner.chmod(0)
            inner.parent.chmod(0)
            if MAC:
                with self.assertRaises(PermissionError):
                    shutil.rmtree(jobs / "one")
            with (
                patch.object(walls, "JOBS", jobs),
                patch.object(walls, "_alive", return_value=False),
                patch.object(walls, "_signal"),
                patch.object(
                    walls,
                    "_open",
                    lambda command, **how: subprocess.Popen(as_film(top, command), **how),
                ),
            ):
                self.assertTrue(walls.sweep())
            shutil.rmtree(jobs / "one")
            self.assertEqual(stat.S_IMODE(outside.stat().st_mode), 0o640)
            if MAC:
                self.assertEqual(outside.stat().st_flags, stat.UF_IMMUTABLE)
                os.chflags(outside, 0)


HIDDEN = """
import ctypes, os, sys, threading, time
from pathlib import Path
libc = ctypes.CDLL(None)
libc.prctl(15, sys.argv[1].encode("latin-1"), 0, 0, 0)
def stay():
    while b"State:\\tZ" not in Path(f"/proc/self/task/{os.getpid()}/status").read_bytes():
        time.sleep(0.01)
    os.write(1, b"x")
    time.sleep(3600)
threading.Thread(target=stay).start()
libc.syscall({"x86_64": 60, "aarch64": 93}[os.uname().machine], 0)
"""


@unittest.skipUnless(CARD, "Needs root and the film's user, as on a card")
class SweepTests(unittest.TestCase):
    def left(self, code: str, *words: str) -> subprocess.Popen[bytes]:
        process = walls._open(
            [sys.executable, "-I", "-c", code, *words], stdout=subprocess.PIPE, cwd="/"
        )
        self.assertEqual(process.stdout.read(1), b"x")
        return process

    def test_no_name_and_no_ended_thread_hides_a_process(self) -> None:
        for name in ("\xff", "a\x0cb", "a\nUid:\t0\t0", "a\rb", "State:\tZ"):
            with self.subTest(name=name):
                process = self.left(HIDDEN, name)
                self.assertTrue(walls._alive())
                self.assertTrue(walls.sweep())
                self.assertFalse(walls._alive())
                self.assertEqual(process.wait(timeout=10), -signal.SIGKILL)
                process.stdout.close()

    def test_a_pause_is_done_or_raises(self) -> None:
        walls.pause(True)  # Nobody is there: nothing goes on.
        process = self.left("import os, time; os.write(1, b'x'); time.sleep(3600)")
        for on, state in ((True, b"T"), (False, b"S")):
            walls.pause(on)
            for _ in range(500):
                status = Path(f"/proc/{process.pid}/status").read_bytes()
                if b"State:\t" + state in status:
                    break
                time.sleep(0.01)
            self.assertIn(b"State:\t" + state, status)
        with patch.object(walls, "SPARE", "nobody"), self.assertRaises(RuntimeError):
            walls.pause(True)
        self.assertTrue(walls.sweep())
        process.wait(timeout=10)
        process.stdout.close()

    def test_one_that_was_stopped_or_starts_others_ends_too(self) -> None:
        chain = "import os\nos.write(1, b'x')\nwhile os.fork() == 0 or os._exit(0): pass"
        stopped = "import os, signal; os.write(1, b'x'); os.kill(0, signal.SIGSTOP)"
        for code in (chain, stopped):
            with self.subTest(code=code):
                process = self.left(code)
                self.assertTrue(walls.sweep())
                # The end of what they all hold open is the end of them all.
                self.assertEqual(process.communicate(timeout=10)[0].strip(b"x"), b"")

    def test_the_one_that_ends_them_cannot_be_signalled_or_opened(self) -> None:
        user = pwd.getpwnam(walls.FILM_USER)
        code = (
            f"import os, time; os.setresgid(*[{user.pw_gid}] * 3);"
            f"os.setresuid({walls.SPARE}, {user.pw_uid}, {walls.SPARE});"
            "os.write(1, b'x'); time.sleep(3600)"
        )
        ending = subprocess.Popen([sys.executable, "-I", "-c", code], stdout=subprocess.PIPE)
        self.addCleanup(ending.stdout.close)
        self.addCleanup(ending.wait)
        self.addCleanup(ending.kill)
        self.assertEqual(ending.stdout.read(1), b"x")
        for attempt in ("os.kill({}, 19)", "open('/proc/{}/mem', 'r+b')"):
            tries = subprocess.run(
                [sys.executable, "-I", "-c", f"import os; {attempt.format(ending.pid)}"],
                user=user.pw_uid,
                group=user.pw_gid,
                extra_groups=[],
                capture_output=True,
                check=False,
            )
            self.assertIn(b"PermissionError", tries.stderr)


class ReachTests(unittest.TestCase):
    @unittest.skipUnless(MAC, "How macOS lists processes")
    def test_a_process_is_listed_until_its_parent_has_seen_its_end(self) -> None:
        process = subprocess.Popen(["/bin/sleep", "60"])
        self.assertIn(process.pid, film.listed(os.getuid()))
        self.assertFalse(walls._ended(process.pid))
        process.kill()
        os.waitid(os.P_PID, process.pid, os.WEXITED | os.WNOWAIT)
        self.assertIn(process.pid, film.listed(os.getuid()))
        self.assertTrue(walls._ended(process.pid))
        process.wait()
        self.assertFalse(walls._ended(process.pid))
        self.assertEqual(walls._about(1)[9], 0)  # Another user's is seen too.

    def test_a_signal_goes_to_all_that_appear_and_never_to_its_sender(self) -> None:
        own, sent = os.getpid(), []
        with (
            patch.object(film, "listed", side_effect=[{own, -7}, {own, -7, -8}, {own, -7, -8}]),
            patch.object(film.os, "kill", lambda *what: sent.append(what)),
        ):
            film.reach(signal.SIGSTOP)
        self.assertEqual(sent, [(-7, signal.SIGSTOP), (-8, signal.SIGSTOP)])

    def test_the_one_command_takes_only_its_words_and_places(self) -> None:
        with tempfile.TemporaryDirectory() as made:
            shared = Path(made).resolve()
            (shared / "packages/one").mkdir(parents=True)
            (shared / "jobs").mkdir()
            (shared / "jobs/joined").symlink_to(shared / "packages")
            with (
                patch.object(film, "SHARED", shared),
                patch.object(film, "WEIGHTS", shared / "weights"),
            ):
                self.assertEqual(
                    film.placed(f"{shared}/packages/one", shared / "packages"),
                    shared / "packages/one",
                )
                for value in ("/etc", f"{shared}/jobs/..", f"{shared}/jobs/joined", "one"):
                    with self.subTest(value=value), self.assertRaises(ValueError):
                        film.placed(value, shared / "jobs")
                # The weights: one file of their own place.
                (shared / "weights").mkdir()
                words = ["needs", f"{shared}/packages/one", f"{shared}/jobs/one", "{}"]
                (shared / "jobs/one").mkdir()
                for value in ("/etc/passwd", f"{shared}/weights", f"{shared}/jobs/one"):
                    with (
                        self.subTest(weights=value),
                        patch.dict(os.environ, HONE_YOLOX_PATH=value),
                        self.assertRaisesRegex(ValueError, "wrong_place"),
                    ):
                        film.main(words)
            start = ["program", f"{shared}/packages/one", f"{shared}/jobs/one"]
            for words in (["sh"], ["stop", "now"], start, [*start, "", "-c"]):
                with self.subTest(words=words), self.assertRaisesRegex(SystemExit, "unknown_word"):
                    film.main(words)
            for words in (["sh"], ["stop"], ["end"]):
                with self.assertRaises(SystemExit), patch.object(film, "FILM_USER", "nobody"):
                    film.main(words)

    def test_the_script_starts_one_python_by_whichever_name_it_is_called(self) -> None:
        with tempfile.TemporaryDirectory() as made:
            top = Path(made).resolve()
            (top / "real").mkdir()
            (top / "other").symlink_to(top / "real")
            says = top / "real/film.py"
            says.write_text("import sys; print(sys.executable, sys.argv[1:], sys.flags.isolated)")
            text = (walls.HERE / "film").read_text()
            # Where `film.py` says that all of the installed commit lies.
            for fixed, here in (
                (f"{film.LIVE}/python/bin/python3", sys.executable),
                (f"{film.LIVE}/video/places/film.py", str(says)),
            ):
                self.assertEqual(text.count(fixed), 1)
                text = text.replace(fixed, here)
            script = top / "real/film"
            script.write_text(text)
            script.chmod(0o755)
            told = {"PATH": str(top), "BASH_ENV": str(says), "PYTHONHOME": str(top)}
            for name in ("real", "other"):
                said = subprocess.check_output(
                    [top / name / "film", "a b", "$c"], env=told, text=True, timeout=30
                )
                self.assertEqual(said, f"{sys.executable} ['a b', '$c'] 1\n")

    def test_a_signal_that_was_not_sent_is_no_pause(self) -> None:
        with patch.object(walls, "_signal", return_value=False):
            for on in (True, False):
                with self.assertRaises(RuntimeError):
                    walls.pause(on)
        with (
            patch.object(film, "listed", side_effect=lambda _: {next(numbers)}),
            patch.object(film.os, "kill"),
            self.assertRaises(SystemExit),
        ):
            numbers = iter(range(-1, -1000, -1))
            film.reach(signal.SIGSTOP)

    def test_a_program_has_started_once_the_films_user_has_it(self) -> None:
        own, process = 7, Mock(pid=1, **{"poll.return_value": None})
        root, half, whole = [0] * 16, [0] * 16, [own] * 16
        half[9] = own
        seen = [None, root, half, whole]
        with (
            patch.object(walls.pwd, "getpwnam", return_value=Mock(pw_uid=own)),
            patch.object(walls, "_about", side_effect=seen) as about,
            patch.object(walls.time, "sleep"),
        ):
            walls._taken_over(process)
            self.assertEqual(about.call_count, 4)
            about.side_effect = None
            about.return_value = [own + 1] * 16
            with (
                patch.object(walls.time, "monotonic", side_effect=[0, 1, 31]),
                self.assertRaises(RuntimeError),
            ):
                walls._taken_over(process)
            process.poll.return_value = 1  # It ended: whoever asks the program sees that.
            walls._taken_over(process)

    def test_a_pause_waits_for_a_sweep(self) -> None:
        order: list[str] = []
        pausing = threading.Thread(target=walls.pause, args=(True,))

        def loosen() -> bool:
            pausing.start()
            pausing.join(0.05)
            order.append("loosened")
            return True

        with (
            patch.object(walls, "_alive", return_value=False),
            patch.object(walls, "_signal", lambda what: not order.append(what)),
            patch.object(walls, "_loosen", loosen),
        ):
            self.assertTrue(walls.sweep())
            pausing.join(10)
        self.assertEqual(order, ["stop", "end", "loosened", "stop"])


class SaidTests(unittest.TestCase):
    """What a program says on its way through `start` into the courier's log."""

    def passed(self, code: str, *, chip: bool = False) -> list[str]:
        """The log, once the program and whoever reads it have ended."""
        code = f"import subprocess, sys, time; out = sys.stderr.buffer; {code}"

        def run(_: list[str], **how: object) -> subprocess.Popen[bytes]:
            how = {"stdout": how["stdout"], "stderr": how["stderr"]}
            return subprocess.Popen([sys.executable, "-c", code], **how)  # type: ignore[call-overload]

        log = io.StringIO()
        with (
            tempfile.TemporaryDirectory() as folder,
            listening() as here,
            patch.object(film, "environment", return_value={}),
            patch.object(film, "weights", return_value=Path(sys.executable)),
            patch.object(walls, "MAC", chip),
            patch.object(walls, "sweep", return_value=True),
            patch.object(walls, "_give"),
            patch.object(walls, "_open", run),
            patch.object(walls, "_taken_over"),
            redirect_stderr(log),
            # Python's own word about a process that another test left running.
            warnings.catch_warnings(action="ignore", category=ResourceWarning),
        ):
            process = walls.start(Path(folder), Path(folder), here).process
            self.assertEqual(process.wait(timeout=60), 0)
            for one in threading.enumerate():
                if one.name == "said":
                    one.join(30)
                    self.assertFalse(one.is_alive())
        return log.getvalue().splitlines()

    def test_only_a_whole_known_line_reaches_the_log_and_nobody_hears_of_the_rest(self) -> None:
        said = [
            "finder_on_processors finder",
            "a private name",
            "network_off_chip numbers",
            "network_off_chip abababababab",
            "network_off_chip",
            "finder_on_processors",
            "finder_on_processors a private name",
            " finder_failed finder",
            "finder_failed finder\r",
            "clips_over_size_limit 12",
            'film_times {"private": 1}',
            "LONGfinder_failed finder",
            "helpers_lost",
        ]
        # Made in there: Linux takes no argument over 128 KiB.
        text = f"{chr(10).join(said)!r}.replace('LONG', 'x' * 200_000).encode()"
        code = f"out.write({text}); out.write(b'\\nfilm_fault')"
        self.assertEqual(self.passed(code), [said[0], said[2], said[-1]])

    def test_a_word_in_two_pieces_is_one_word(self) -> None:
        code = "[(out.write(x), out.flush(), time.sleep(0.1)) for x in (b'helpers', b'_lost\\n')]"
        self.assertEqual(self.passed(code), ["helpers_lost"])

    def test_a_flood_neither_fills_the_log_nor_stops_the_program(self) -> None:
        many = "out.write(b'helpers_lost\\n' * 300_000)"
        self.assertEqual(self.passed(many), ["helpers_lost"] * 40)
        # One line without an end is not kept, and what follows it is not looked at.
        endless = "out.write(b'x' * 3_000_000 + b'\\nhelpers_lost\\n')"
        self.assertEqual(self.passed(endless), [])

    def test_a_finder_that_was_not_said_to_run_on_the_chip_did_not(self) -> None:
        good, off = "finder_on_chip finder", "finder_not_on_chip"
        slow, failed = "finder_on_processors finder", "finder_failed finder"
        wide, wide_slow = f"{good}-wide", f"{slow}-wide"
        none = "finder_not_needed"
        for name, text, said in (
            ("said", f"{good}\n", [good]),
            ("silent", "", [off]),
            ("an end in the middle", good, [off]),
            ("more behind it", f"{good} yes\n", [off]),
            ("cut off after it", f"{good}\nfinder_fai", [good, off]),
            ("failed later", f"{good}\n{failed}\n", [good, failed, off]),
            ("went on slower", f"{good}\n{slow}\n", [good, slow, off]),
            ("both", f"{good}\n{wide}\n", [good, wide]),
            # What one says does not hide where the other ran, whichever spoke last.
            ("only the wide one", f"{slow}\n{wide}\n", [slow, wide, off]),
            ("only the usual one", f"{wide_slow}\n{good}\n", [wide_slow, good, off]),
            ("opened again", f"{slow}\n{good}\n", [slow, good, off]),
            ("needed none", f"{none}\n", [none]),
            ("needed none, cut off", f"{none}\nfinder_fai", [none, off]),
            ("needed none, too much", f"{none}\nLONG\n", [none, off]),
            ("needed one after all", f"{slow}\n{none}\n", [slow, none, off]),
            # A word of somebody else's that is near one of ours leaves it unknown.
            ("nearly needed none", f"{none} finder\n", [off]),
            ("too much to read it all", f"{good}\nLONG\n", [good, off]),
        ):
            with self.subTest(name):
                code = f"out.write({text!r}.replace('LONG', 'x' * 2_000_000).encode())"
                self.assertEqual(self.passed(code, chip=True), said)
        with patch.object(select, "select", side_effect=[([0], [], []), OSError]):
            self.assertEqual(self.passed(f"out.write(b'{good}\\n')", chip=True), [good, off])

    def test_nobody_reads_on_for_one_that_the_program_left_behind(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            note = Path(folder) / "pid"
            code = (
                "p = subprocess.Popen(['/bin/sleep', '600']);"
                f"open({str(note)!r}, 'w').write(str(p.pid)); out.write(b'helpers_lost\\n')"
            )
            try:
                self.assertEqual(self.passed(code), ["helpers_lost"])
            finally:
                os.kill(int(note.read_text()), signal.SIGKILL)


class TriedTests(unittest.TestCase):
    """What the courier makes of the answers. Nothing is started."""

    def tried(self, **parts: object) -> tuple[bool, list[str]]:
        """Its answer and its log, with these parts of the trial and all others holding."""
        holds = {
            "_asked": Mock(return_value=[]),
            "_left": Mock(side_effect=lambda *_: iter(())),
            "_serves": Mock(return_value=True),
            "_app": Mock(return_value=("127.0.0.3", 9)),
        }
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.multiple(walls, MAC=True, FILM_USER=pwd.getpwuid(os.getuid()).pw_name),
            patch.multiple(walls, _fresh=Mock(), _give=Mock(), sweep=Mock(return_value=True)),
            patch.object(film, "environment", return_value={}),
            patch.object(film, "weights", return_value=Path(folder) / "one"),
            patch.multiple(walls, **(holds | parts)),
            redirect_stderr(io.StringIO()) as log,
        ):
            held = walls.tried(Path(folder), Path(folder), None)
        return held, log.getvalue().splitlines()

    def test_an_open_wall_is_named_though_a_later_part_runs_out_of_time(self) -> None:
        slow = subprocess.TimeoutExpired("trial", 1)

        def left(*_: object) -> Iterator[str]:
            yield "link"
            raise slow

        found, late = Mock(side_effect=[["read"], []]), Mock(side_effect=slow)
        for name, parts, said in (
            ("all hold", {}, []),
            ("open, then late", {"_asked": found, "_left": late}, ["walls_failed read"]),
            ("open and late in one part", {"_left": left}, ["walls_failed link"]),
            ("open, then no answer", {"_left": left, "_serves": late}, ["walls_failed link"]),
            ("only late", {"_left": late}, ["walls_untried"]),
            ("never serves in time", {"_serves": late}, ["walls_untried"]),
            ("fails", {"_serves": Mock(return_value=False)}, ["walls_failed serving"]),
        ):
            with self.subTest(name):
                self.assertEqual(self.tried(**parts), (not said, said))

    @staticmethod
    def takes(
        used: float,
        now: list[float],
        given: list[float],
        answer: object,
        *words: object,
        **_: object,
    ) -> object:
        given.append(words[-1])
        now[0] += used * words[-1]
        return answer

    def test_all_the_parts_together_end_before_the_app_gives_the_job_away(self) -> None:
        for used in (1.0, 0.5, 0.0):  # How much of its time each part takes.
            now, given = [1000.0], []
            with (
                self.subTest(used),
                patch.object(walls.time, "monotonic", partial(now.__getitem__, 0)),
            ):
                self.tried(
                    _asked=partial(self.takes, used, now, given, []),
                    _left=partial(self.takes, used, now, given, ()),
                    _serves=partial(self.takes, used, now, given, True),
                )
            self.assertEqual(len(given), 4)
            self.assertLessEqual(now[0] - 1000, walls.WHOLE_TIME)
            # However slow the others were, the program has its whole time to answer.
            self.assertEqual(given[-1], walls.TRIAL_TIME)
        # Ending two late parts, one last question to the program, and starting it for the job.
        self.assertLessEqual(walls.WHOLE_TIME + 10 + 10 + 10 + 30, 360)

    def test_one_that_lives_and_does_not_answer_in_time_is_not_an_open_wall(self) -> None:
        for ended, wrong in ((None, True), (1, False)):
            process = Mock(token="one", **{"poll.return_value": ended})
            with (
                self.subTest(ended),
                listening() as here,
                patch.object(walls, "start", return_value=process),
            ):
                serves = partial(walls._serves, Path(), Path(), here, 0.01)
                if wrong:
                    self.assertRaises(subprocess.TimeoutExpired, serves)
                else:
                    self.assertFalse(serves())

    def test_only_the_chips_own_answer_is_a_word_and_no_wall(self) -> None:
        core = b"msg cloth has unbounded dimension which is not supported read held"
        for answer, code, wrong, said in (
            (b"held\n", 0, [], []),
            (b"off-chip\nheld\n", 0, [], ["chip_not_used"]),
            (b"off-chip\noff-finder\nheld\n", 0, [], ["chip_not_used", "chip_not_used finder"]),
            # Every other thing stays a failure, beside that word too.
            (b"off-chip\nread\n", 0, ["read"], ["chip_not_used"]),
            (b"off-chip\n", 1, ["needs"], ["chip_not_used"]),
            (b"off-chip\n", 0, ["needs"], ["chip_not_used"]),
            (b"held\n", 1, ["needs"], []),
            (b"chip\n", 0, ["chip"], []),
            (b"finder\n", 0, ["finder"], []),
            (b"", 0, ["needs"], []),
            # Words that are not ours are never repeated, and never make it hold.
            (b"a private name\nheld\n", 0, ["needs"], []),
            (core, 0, ["read"], []),
        ):
            process = Mock(returncode=code, **{"communicate.return_value": (answer, None)})
            with (
                self.subTest(answer, code=code),
                socket.socket() as given,
                patch.object(walls, "_begin", return_value=process),
                redirect_stderr(io.StringIO()) as log,
            ):
                self.assertEqual(walls._asked("needs", {}, Path(), Path(), given, 1), wrong)
                self.assertEqual(log.getvalue().splitlines(), said)

    def test_what_a_library_prints_is_no_answer_of_the_trial(self) -> None:
        code = (
            "import os, sys, subprocess; sys.path.insert(0, sys.argv[1]); from places import trial\n"
            "def needs(_):\n"
            "    print('msg cloth has unbounded dimension', flush=True)\n"
            "    os.write(1, b'read')\n"
            "    subprocess.run(['/bin/echo', 'held'])\n"
            "    yield from sys.argv[2:]\n"
            "trial.needs = needs; trial.main('needs', {})"
        )
        for names, answer in (
            ([], "held\n"),
            (["off-chip"], "off-chip\nheld\n"),
            (["off-chip", "tools"], "off-chip\ntools\n"),
        ):
            command = [sys.executable, "-c", code, str(VIDEO), *names]
            done = subprocess.run(command, capture_output=True, text=True, timeout=60, check=True)
            self.assertEqual(done.stdout, answer)

    @unittest.skipUnless(WHOLE, "Needs the film program's Python packages")
    def test_a_mac_whose_chip_refuses_or_is_not_used_is_told_from_a_broken_one(self) -> None:
        import onnxruntime

        chip = "CoreMLExecutionProvider"
        for name, refuses, answers, said in (
            ("each its own", (), {"CPUExecutionProvider": b"p", "CPUOnly": b"a"}, None),
            ("all alike", (), {}, "off-chip"),
            ("refused", (chip,), {}, "off-chip"),
            ("broken", (chip, "CPUExecutionProvider"), {}, OSError),
        ):

            def opened(_: str, __: object, providers: list, **how: object) -> Mock:
                first = providers[0]
                kind, told = first if isinstance(first, tuple) else (first, {})
                if kind in how["refuses"]:
                    raise OSError
                key = told.get("MLComputeUnits", kind)
                out = how["answers"].get(key, b"c" if how["answers"] else b"p")
                session = Mock(**{"run.return_value": [Mock(**{"tobytes.return_value": out})]})
                session.get_inputs.return_value = [Mock()]
                return session

            with (
                self.subTest(name),
                patch.object(trial.sys, "platform", "darwin"),
                patch.object(
                    onnxruntime,
                    "InferenceSession",
                    partial(opened, refuses=refuses, answers=answers),
                ),
            ):
                if said is OSError:
                    self.assertRaises(OSError, trial._chip, {})
                else:
                    self.assertEqual(trial._chip({}), said)


class HandedSocketTests(unittest.TestCase):
    def test_only_a_socket_that_listens_here_is_taken(self) -> None:
        with (
            tempfile.TemporaryDirectory() as folder,
            listening() as here,
            socket.create_connection(here.getsockname()) as joined,
            socket.socket() as nowhere,
        ):
            for one, error in ((nowhere, ValueError), (joined, OSError)):
                with self.assertRaises(error):
                    walls.start(Path(folder), Path(folder), one)

    def test_nobody_is_ended_when_nobody_can_tell_who_is_left(self) -> None:
        with (
            patch.object(walls, "_alive", side_effect=KeyError),
            patch.object(walls, "_signal") as signal,
        ):
            self.assertFalse(walls.sweep())
        signal.assert_not_called()

    def test_a_process_that_stays_is_not_a_clean_machine(self) -> None:
        with (
            patch.object(walls, "_alive", return_value=True),
            patch.object(walls, "_signal"),
            patch.object(walls.time, "sleep"),
        ):
            self.assertFalse(walls.sweep())


if __name__ == "__main__":
    unittest.main()
