"""The walls around the film program outside our containers: its own user, and no way out.

On a machine of our own (macOS) `sandbox-exec` with `own.sb`; on a rented card (Linux, where the
courier is root in a container that is thrown away) the filter of `vision/confine.py` and file
rights. Both come from the courier's own copy, never from a package that was fetched.

On macOS the courier runs from /opt/hone/live/video with the Python of /opt/hone/live/python. sudoers lets it
start `/opt/hone/live/video/places/film *` as the film's user, nothing else, and keeps HONE_RUN_TOKEN
and HONE_YOLOX_PATH. All of /opt/hone belongs to root and only root writes it, and so with the
Python that environment was made from and every library either of them loads (`otool -L`):
Homebrew's Python will not do, its libraries belong to whoever installed them. The weights lie in
`/opt/hone/live/weights`.
"""

from __future__ import annotations

import ctypes
import errno
import hashlib
import http.client
import ipaddress
import json
import os
import pwd
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from vision.confine import enclosed

from . import film, said

FILM_USER = film.FILM_USER
APP = "sharpen.here"
OUTSIDE = ("1.1.1.1", 443)
HERE = Path(__file__).resolve().parent
MAC = sys.platform == "darwin"
# Folders that every user may write, unless somebody closes them.
COMMON = ("/tmp", "/var/tmp", "/dev/shm", "/dev/mqueue", "/run/lock", "/Users/Shared")
PROGRAMS = ("/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/local/bin", "/usr/local/sbin")
TRIAL_TIME = 90
# What the program needs, tried in seconds on a quiet machine: Core ML compiles both finders in it.
NEEDS_TIME = 180
# All the parts together, however slow each is. The app waits 360 for a word of a job, and ending
# what is late, and starting the program itself afterwards, take some of it too.
WHOLE_TIME = 300
# Every name that `trial.py` has for something wrong. Whatever else it says is not repeated.
NAMES = frozenset(
    (
        *("environment", "memory", "signal", "network", "datagram", "turned", "outlives"),
        *("read", "list", "write", "program", "parent"),
        *("surroundings", "python", "weights", "chip", "finder", "tools", "helpers"),
    )
)
# Where its networks ran is no wall: Core ML may choose the processors, and not every Mac has the
# chip. A film only takes longer then, so this is said and nothing is stopped.
OFF_CHIP = {"off-chip": "chip_not_used", "off-finder": "chip_not_used finder"}
# The kinds of a job, and the word that starts each one's program. `film.STARTS` has its walls.
PROGRAMS_OF = {"film": "program", "teach": "teach"}
JOBS = film.SHARED / "jobs"  # On macOS, where the courier makes them.
SPARE = 64_998  # A user number nobody has.
# Two at once would stop each other's helper, which is the film's user too.
_SIGNALLING = threading.Lock()
RIGHTS = (
    "list,add_file,search,add_subdirectory,delete_child,readattr,writeattr,readextattr,"
    "writeextattr,readsecurity,read,write,delete,file_inherit,directory_inherit"
)


@dataclass
class Program:
    token: str
    process: subprocess.Popen[bytes]

    def poll(self) -> int | None:
        return self.process.poll()


def _open(command: list[str], **how: object) -> subprocess.Popen[bytes]:
    """Starts a command as the film's user."""
    if MAC:
        command = ["/usr/bin/sudo", "-n", "-u", FILM_USER, "--", *command]
    else:
        user = pwd.getpwnam(FILM_USER)
        how |= {"user": user.pw_uid, "group": user.pw_gid, "extra_groups": []}
    return subprocess.Popen(command, start_new_session=True, **how)  # type: ignore[call-overload]


def _give(job: Path) -> None:
    """An empty job folder to the film's user. The courier can still delete all that comes."""
    if job.is_symlink() or any(job.iterdir()):
        raise ValueError("job_not_fresh")
    inner = job / "tmp"
    if MAC:
        for name in (pwd.getpwuid(os.getuid()).pw_name, FILM_USER):
            rule = f"{name} allow {RIGHTS}"
            subprocess.run(["/bin/chmod", "+a", rule, str(job)], check=True, timeout=10)
        inner.mkdir(mode=0o700)
        return
    inner.mkdir(mode=0o700)
    user = pwd.getpwnam(FILM_USER)
    for folder in (inner, job):  # In this order: after the second it is no longer ours.
        os.chown(folder, user.pw_uid, user.pw_gid, follow_symlinks=False)


def _fresh(job: Path) -> None:
    """The same folder, empty and the courier's own again, with nobody left who used it."""
    if not sweep():
        raise RuntimeError("not_ended")
    shutil.rmtree(job)
    job.mkdir(mode=0o700)


def _film(*words: str) -> list[str]:
    return [str(HERE / "film"), *words]


def _begin(
    what: str, program: Path, job: Path, about: str = "", token: str = "", **how: object
) -> subprocess.Popen[bytes]:
    """The program, or one part of its trial, as the film's user and behind the walls."""
    if (program / "video").is_symlink():  # On a card root enters it, before it is the other user.
        raise ValueError("package_is_a_link")
    if MAC:
        told = {"HONE_YOLOX_PATH": str(film.weights()), "HONE_RUN_TOKEN": token}
        command = _film(what, str(program), str(job), about)
    elif film.STARTS[what] == "teach.sb":  # There is no wall for it on a card.
        raise ValueError("no_teaching_here")
    else:
        told = film.environment(job)
        if token:
            told |= {"HONE_RUN_TOKEN": token, "HONE_SOCKET": "0"}
        command = enclosed(film.command(what, about))
    how.setdefault("stderr", subprocess.DEVNULL)
    return _open(command, cwd=program / "video", env=told, **how)


def start(
    program: Path, job: Path, listening: socket.socket, kind: str = "film", *, trial: bool = False
) -> Program:
    """The program of this kind behind its walls, with the courier's socket as its input.

    In a `trial` it is given no film, so nobody expects its finder to run.
    """
    if not ipaddress.ip_address(listening.getsockname()[0]).is_loopback:
        raise ValueError("not_listening_here")
    listening.listen(16)  # Fails on a socket that is connected to somebody.
    if not sweep():  # Nobody else is there while root gives the folder away.
        raise RuntimeError("not_ended")
    _give(job)
    program, job = program.resolve(strict=True), job.resolve(strict=True)
    token = secrets.token_urlsafe(32)
    process = _begin(
        PROGRAMS_OF[kind],
        program,
        job,
        token=token,
        stdin=listening.fileno(),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    said.pass_on(process, chip=MAC and not trial and kind == "film")
    if MAC:  # On a card it is the film's user from its first instruction.
        _taken_over(process)
    return Program(token, process)


def _taken_over(process: subprocess.Popen[bytes]) -> None:
    """Waits until sudo has become the film's user: before that no signal reaches the program."""
    user = pwd.getpwnam(FILM_USER).pw_uid
    deadline = time.monotonic() + 30
    while process.poll() is None:
        about = _about(process.pid)
        if about and {about[9], about[11], about[13]} == {user}:  # acting, real, saved
            return
        if time.monotonic() > deadline:
            raise RuntimeError("not_taken_over")
        time.sleep(0.01)


def _close() -> None:
    """On a card: the film's user starts no program but Python and the media tools.

    The filter cannot tell one program from another, so the files themselves are closed, and
    the common folders with them. For reading too: the loader starts what it can read.
    """
    if os.getuid() != 0:
        raise PermissionError("not_root")
    kept = {Path(sys.executable).resolve(), film.tool("ffmpeg"), film.tool("ffprobe")}
    for folder in {Path(name).resolve() for name in PROGRAMS if Path(name).is_dir()}:
        for path in folder.iterdir():
            real = path.resolve()
            # The loader has a name there too, and Python itself starts through it.
            if not real.is_file() or real in kept or real.name.startswith("ld-"):
                continue
            try:
                path.chmod(path.stat().st_mode & 0o770)
            except OSError as error:
                if error.errno != errno.EROFS:  # One the machine's owner lays over the image.
                    raise
    for folder in (*map(Path, COMMON), *film.homes()):
        if folder.is_dir():
            folder.chmod(0o700)


def _app() -> tuple[str, int]:
    found = socket.getaddrinfo(APP, 443, socket.AF_INET, socket.SOCK_STREAM)
    return str(found[0][4][0]), 443


def _asked(
    what: str,
    about: dict[str, list],
    program: Path,
    job: Path,
    listening: socket.socket,
    limit: float,
) -> list[str]:
    process = _begin(
        what,
        program,
        job,
        json.dumps(about),
        stdin=listening.fileno(),
        stdout=subprocess.PIPE,
    )
    late = None
    try:
        answer = process.communicate(timeout=limit)[0]
    except subprocess.TimeoutExpired as error:
        late = error
        sweep()
        answer = process.communicate(timeout=10)[0]
    words = answer.decode("ascii", "replace").split()
    for name, word in OFF_CHIP.items():
        if name in words:
            print(word, file=sys.stderr, flush=True)
    words = [word for word in words if word not in OFF_CHIP]
    if not late and process.returncode == 0 and words == ["held"]:
        return []
    if late and not words:
        raise late
    # What it had already found wrong counts, however slow it was.
    return [word for word in words if word in NAMES] or [what]


def _left(program: Path, job: Path, limit: float) -> Iterator[str]:
    """Something hard to see stays behind and is found and ended, and its link gets nothing."""
    quiet = subprocess.DEVNULL
    process = _begin("leaves", program, job, "{}", stdin=quiet, stdout=subprocess.PIPE)
    if process.wait(timeout=limit) != 0 or not _alive():
        yield "leaves"
    try:
        _give(job)
        yield "link"
    except ValueError:
        pass
    if not sweep():
        yield "sweep"
    # It held this output open, so the end of it is the end of all that was left.
    if process.communicate(timeout=10)[0].strip() != b"held":
        yield "leaves"


def _serves(
    program: Path, job: Path, listening: socket.socket, limit: float, *, kind: str = "film"
) -> bool:
    """The program itself answers through the socket it was handed."""
    deadline = time.monotonic() + limit
    started = start(program, job, listening, kind, trial=True)
    port = listening.getsockname()[1]
    listening.close()
    while started.poll() is None and time.monotonic() < deadline:
        there = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            there.request("GET", "/status", headers={"Authorization": f"Bearer {started.token}"})
            return there.getresponse().status == 200
        except (OSError, http.client.HTTPException):
            time.sleep(0.2)
        finally:
            there.close()
    if started.poll() is None:  # Too slow, or it never will: nobody can tell.
        raise subprocess.TimeoutExpired("serving", limit)
    return False


def _bring_finders(program: Path, job: Path, kept: Path | None) -> None:
    """The finders this program uses into the job folder, once a job has brought them here."""
    if not (MAC and kept):
        return
    manifest = json.loads((program / "video/weights.json").read_bytes())
    for part in ("finder", "finder-wide"):
        if part not in manifest:
            continue
        sha = manifest[part]["live"]
        if not re.fullmatch(r"[0-9a-f]{64}", sha):
            raise ValueError("not_a_hash")
        file = kept / sha
        if file.is_file() and hashlib.sha256(data := file.read_bytes()).hexdigest() == sha:
            (job / f"{part}.onnx").write_bytes(data)


def _wrong(
    program: Path, job: Path, key: Path | None, kept: Path | None = None, kind: str = "film"
) -> Iterator[str]:
    """The fixed names of what did not hold, each at once: a later part may run out of time."""
    teaching = kind == "teach"
    before = "teach_" if teaching else ""
    ends = time.monotonic() + WHOLE_TIME

    def within(most: float, kept_back: float = 0) -> float:
        return max(0, min(most, ends - time.monotonic() - kept_back))

    if not MAC:
        _close()
    program, job = program.resolve(strict=True), job.resolve(strict=True)
    _fresh(job)
    _give(job)
    folders = [*film.homes(), job.parent]
    if key:
        folders.append(key.resolve(strict=True).parent)
    closed = [program, program / "video", film.weights().parent, HERE, *folders]
    # The film's user has no home folder: what one run leaves there changes the next.
    common = (*COMMON, pwd.getpwnam(FILM_USER).pw_dir)
    closed += [Path(name) for name in common if Path(name).is_dir()]
    if MAC:  # The same homes by their other name.
        folders += [Path(f"/System/Volumes/Data{home}") for home in film.homes()]
    with socket.socket() as listening:
        listening.bind(("127.0.0.1", 0))
        listening.listen()
        about: dict[str, list] = {
            "courier": [os.getpid()],
            "addresses": [OUTSIDE, _app(), listening.getsockname()],
            "files": [str(key)] if key else [],
            "folders": [str(path) for path in folders],
            "closed": [str(path) for path in closed],
            "programs": ["/bin/sh", "/usr/bin/env"],
            "environment": list(film.environment(job, PROGRAMS_OF[kind]).items()),
        }
        if teaching:  # Nor any tool that reads a film.
            about["programs"] += [str(film.tool("ffmpeg")), str(film.tool("ffprobe"))]
        limit = within(TRIAL_TIME)
        yield from _asked(f"{before}refusals", about, program, job, listening, limit)
        if not teaching:  # The sweep is the same for both.
            yield from _left(program, job, within(TRIAL_TIME))
        _fresh(job)
        _give(job)
        if not teaching:
            _bring_finders(program, job, kept)
        try:
            limit = within(NEEDS_TIME, TRIAL_TIME)
            yield from _asked(f"{before}needs", about, program, job, listening, limit)
        except subprocess.TimeoutExpired:
            # Every wall was tried before this, and held or was named. The program had found
            # nothing missing either, so a machine that is only slow has not failed.
            print("walls_slow", file=sys.stderr, flush=True)
    _fresh(job)
    # A new one: the trial may have shut the first.
    with socket.socket() as listening:
        listening.bind(("127.0.0.1", 0))
        listening.listen()
        if not _serves(program, job, listening, within(TRIAL_TIME), kind=kind):
            yield "serving"


def tried(
    program: Path, job: Path, key: Path | None, kept: Path | None = None, kind: str = "film"
) -> bool:
    """Tries every wall from inside, and all the program needs. What cannot be tried has failed.

    `kept` holds the networks that earlier jobs brought, each under its hash.
    """
    wrong: list[str] = []
    untried = False
    try:
        for name in _wrong(program, job, key, kept, kind):
            wrong.append(name)  # noqa: PERF402 - kept whatever comes after it
    except subprocess.TimeoutExpired:
        # Not a wall that is open, and not one that holds: nothing runs behind it.
        untried = True
    except Exception:  # noqa: BLE001 - whatever it was, nothing is proven
        wrong.append("trial")
    if not sweep():
        wrong.append("sweep")
    if wrong:
        print("walls_failed", *wrong, file=sys.stderr, flush=True)
    elif untried:
        print("walls_untried", file=sys.stderr, flush=True)
    return not (wrong or untried)


def _quietly(command: list[str]) -> bool:
    quiet = subprocess.DEVNULL
    return _open(command, stdin=quiet, stdout=quiet, stderr=quiet).wait(timeout=60) == 0


def _loosen() -> bool:
    """Lets the courier delete what the film's user left closed. On a card the courier is root."""
    jobs = [str(job) for job in JOBS.iterdir()] if MAC and JOBS.is_dir() else []
    return not jobs or _quietly(_film("loosen", *jobs))


def _signal(what: str) -> bool:
    """To every process of the film's user, and only to those. Whether that was done."""
    if MAC:
        return _quietly(_film(what))
    # Root starts it and it acts as the film's user, in one call that no fork escapes. Its two
    # other numbers are nobody's: so no process of that user can signal it or open its memory.
    user = pwd.getpwnam(FILM_USER)
    code = (
        f"import os; os.setgroups([]); os.setresgid({user.pw_gid}, {user.pw_gid}, {user.pw_gid});"
        f"os.setresuid({SPARE}, {user.pw_uid}, {SPARE})\n"
        f"try: os.kill(-1, {int(film.SIGNALS[what])})\n"
        "except ProcessLookupError: pass"  # Nobody is there.
    )
    done = subprocess.run(
        [sys.executable, "-I", "-S", "-c", code],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
        timeout=60,
    )
    return done.returncode == 0


def _about(pid: int) -> list[int] | None:
    """On macOS, of any user's process: the short form is the one that others may read."""
    held = (ctypes.c_uint32 * 16)()  # proc_bsdshortinfo: the state is 3, the users from 9 on.
    size = ctypes.CDLL(None).proc_pidinfo(pid, 13, ctypes.c_uint64(1), held, ctypes.sizeof(held))
    return list(held) if size == ctypes.sizeof(held) else None


def _ended(pid: int) -> bool:
    """On macOS: whether a process that is still listed only waits for its parent."""
    about = _about(pid)
    return about is not None and about[3] == 5  # SZOMB


def _thread_alive(status: Path, user: bytes) -> bool:
    try:
        lines = status.read_bytes().split(b"\n")
    except (FileNotFoundError, ProcessLookupError):
        return False  # Ended meanwhile.
    # The first line is the name, which the process chooses. Bytes, because it may be any.
    said = dict(line.split(b":\t", 1) for line in lines[1:] if b":\t" in line)
    return user in said[b"Uid"].split() and said[b"State"][:1] not in (b"Z", b"X")


def _alive() -> bool:
    """Whether a process of the film's user is left. What cannot be read counts as one."""
    number = pwd.getpwnam(FILM_USER).pw_uid
    if MAC:
        # One that is gone at the second look may have started another.
        return not all(_ended(pid) for pid in film.listed(number))
    user = str(number).encode()
    for process in Path("/proc").glob("[0-9]*"):
        try:
            # Every thread: the first may have ended while others go on.
            if any(_thread_alive(one / "status", user) for one in (process / "task").iterdir()):
                return True
        except (FileNotFoundError, ProcessLookupError):
            continue
        except (OSError, ValueError, KeyError):
            return True
    return False


def sweep() -> bool:
    """Ends every process of the film's user. False while one is left, or nobody can tell."""
    try:
        with _SIGNALLING:
            _alive()
            for _ in range(20):
                _signal("stop")  # First, so that none starts another while they are ended.
                _signal("end")
                if not _alive():
                    return _loosen()
                time.sleep(0.1)
        return False
    except (OSError, KeyError, subprocess.SubprocessError):
        return False


def pause(on: bool) -> None:
    """Stops the film's processes while the machine is needed otherwise, or lets them go on.

    Raises when that was not done.
    """
    with _SIGNALLING:
        if not _signal("stop" if on else "go"):
            raise RuntimeError("not_signalled")
