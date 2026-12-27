"""The walls around the film program outside our containers: its own user, and no way out.

On a machine of our own (macOS) `sandbox-exec` with `own.sb`; on a rented card (Linux, where the
courier is root in a container that is thrown away) the filter of `vision/confine.py` and file
rights. Both come from the courier's own copy, never from a package that was fetched.

On macOS the courier may start exactly this as the film's user, by a rule in sudoers:
`sandbox-exec -f <this folder>/own.sb`, `kill` with -STOP, -CONT or -KILL to -1, and
`python -I -S <this folder>/loosen.py`.
"""

from __future__ import annotations

import errno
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
import time
from dataclasses import dataclass
from pathlib import Path

from vision.confine import enclosed

FILM_USER = "hone-film"
APP = "sharpen.here"
OUTSIDE = ("1.1.1.1", 443)
HERE = Path(__file__).resolve().parent
MAC = sys.platform == "darwin"
# Folders that every user may write, unless somebody closes them.
COMMON = ("/tmp", "/var/tmp", "/dev/shm", "/dev/mqueue", "/run/lock", "/Users/Shared")
PROGRAMS = ("/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/local/bin", "/usr/local/sbin")
TRIAL_TIME = 90
JOBS = Path("/Users/Shared/hone-courier/jobs")  # On macOS, where the courier makes them.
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
        film = pwd.getpwnam(FILM_USER)
        how |= {"user": film.pw_uid, "group": film.pw_gid, "extra_groups": []}
    return subprocess.Popen(command, start_new_session=True, **how)  # type: ignore[call-overload]


def _give(job: Path) -> None:
    """The job folder to the film's user. The courier can still delete all that is put there."""
    inner = job / "tmp"
    if not MAC:
        film = pwd.getpwnam(FILM_USER)
        inner.mkdir(mode=0o700, exist_ok=True)
        os.chown(inner, film.pw_uid, film.pw_gid)
        os.chown(job, film.pw_uid, film.pw_gid)
        return
    for user in (pwd.getpwuid(os.getuid()).pw_name, FILM_USER):
        rule = f"{user} allow {RIGHTS}"
        subprocess.run(["/bin/chmod", "+a", rule, str(job)], check=True, timeout=10)
    inner.mkdir(mode=0o700, exist_ok=True)


def _tool(name: str) -> Path:
    found = shutil.which(name)
    if not found:
        raise FileNotFoundError(name)
    return Path(found).resolve(strict=True)


def _weights() -> Path:
    return Path(os.environ["HONE_YOLOX_PATH"]).resolve(strict=True)


def _environment(job: Path) -> dict[str, str]:
    """All that the program is told. Nothing of the courier's own environment."""
    return {
        "PATH": os.pathsep.join(dict.fromkeys(str(_tool(n).parent) for n in ("ffmpeg", "ffprobe"))),
        "HOME": str(job),
        "TMPDIR": str(job / "tmp"),
        "LC_ALL": "C.UTF-8",
        "HONE_YOLOX_PATH": str(_weights()),
        "OPENCV_LOG_LEVEL": "SILENT",
        "ORT_DISABLE_TELEMETRY": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONWARNINGS": "ignore",
    }


def _inside(command: list[str], program: Path, job: Path) -> list[str]:
    """The same command behind the walls."""
    if not MAC:
        return enclosed(command)
    folders = {
        "ENV": Path(sys.prefix).resolve(strict=True),
        "PYTHON": Path(sys.base_prefix).resolve(strict=True),
        "PROGRAM": program,
        "JOB": job,
    }
    if any(Path.home().resolve().is_relative_to(folder) for folder in folders.values()):
        raise ValueError("home_inside_walls")
    files = {
        "WEIGHTS": _weights(),
        "TRIAL": HERE / "trial.py",
        "FFMPEG": _tool("ffmpeg"),
        "FFPROBE": _tool("ffprobe"),
    }
    named = [f"-D{name}={path}" for name, path in (folders | files).items()]
    return ["/usr/bin/sandbox-exec", "-f", str(HERE / "own.sb"), *named, *command]


def start(program: Path, job: Path, listening: socket.socket) -> Program:
    """The film program behind the walls, with the socket the courier opened as its input."""
    if not ipaddress.ip_address(listening.getsockname()[0]).is_loopback:
        raise ValueError("not_listening_here")
    listening.listen(16)  # Fails on a socket that is connected to somebody.
    program, job = program.resolve(strict=True), job.resolve(strict=True)
    _give(job)
    token = secrets.token_urlsafe(32)
    process = _open(
        _inside([sys.executable, "-m", "processor"], program, job),
        cwd=program / "video",
        env={**_environment(job), "HONE_RUN_TOKEN": token, "HONE_SOCKET": "0"},
        stdin=listening.fileno(),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return Program(token, process)


def _close() -> None:
    """On a card: the film's user starts no program but Python and the media tools.

    The filter cannot tell one program from another, so the files themselves are closed, and
    the common folders with them. For reading too: the loader starts what it can read.
    """
    if os.getuid() != 0:
        raise PermissionError("not_root")
    kept = {Path(sys.executable).resolve(), _tool("ffmpeg"), _tool("ffprobe")}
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
    for name in COMMON:
        if Path(name).is_dir():
            Path(name).chmod(0o700)


def _app() -> tuple[str, int]:
    found = socket.getaddrinfo(APP, 443, socket.AF_INET, socket.SOCK_STREAM)
    return str(found[0][4][0]), 443


def _asked(
    what: str, about: dict[str, list], program: Path, job: Path, listening: socket.socket
) -> list[str]:
    alone = ["-I", "-S"] if what == "refusals" else ["-P"]
    command = [sys.executable, *alone, str(HERE / "trial.py"), what, json.dumps(about)]
    process = _open(
        _inside(command, program, job),
        cwd=program / "video",
        env=_environment(job),
        stdin=listening.fileno(),
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    said = process.communicate(timeout=TRIAL_TIME)[0].decode("ascii", "replace").strip()
    if process.returncode == 0 and said == "held":
        return []
    return re.findall(r"\b[a-z]{1,16}\b", said) or [what]


def _serves(program: Path, job: Path, listening: socket.socket) -> bool:
    """The film program itself answers through the socket it was handed."""
    started = start(program, job, listening)
    port = listening.getsockname()[1]
    listening.close()
    deadline = time.monotonic() + TRIAL_TIME
    while started.poll() is None and time.monotonic() < deadline:
        there = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            there.request("GET", "/status", headers={"Authorization": f"Bearer {started.token}"})
            return there.getresponse().status == 200
        except (OSError, http.client.HTTPException):
            time.sleep(0.2)
        finally:
            there.close()
    return False


def _wrong(program: Path, job: Path, key: Path | None) -> list[str]:
    """The fixed names of what did not hold."""
    if not MAC:
        _close()
    program, job = program.resolve(strict=True), job.resolve(strict=True)
    _give(job)
    home = Path.home().resolve(strict=True)
    folders = [home, job.parent]
    if key:
        folders.append(key.resolve(strict=True).parent)
    closed = [program, program / "video", _weights().parent, HERE, *folders]
    # The film's user has no home folder: what one run leaves there changes the next.
    common = (*COMMON, pwd.getpwnam(FILM_USER).pw_dir)
    closed += [Path(name) for name in common if Path(name).is_dir()]
    if MAC:  # The same home by its other name.
        folders.append(Path(f"/System/Volumes/Data{home}"))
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
            "environment": list(_environment(job).items()),
        }
        wrong = _asked("refusals", about, program, job, listening)
        wrong += _asked("needs", about, program, job, listening)
    # A new one: the trial may have shut the first.
    with socket.socket() as listening:
        listening.bind(("127.0.0.1", 0))
        listening.listen()
        if not _serves(program, job, listening):
            wrong.append("serving")
    return wrong


def tried(program: Path, job: Path, key: Path | None) -> bool:
    """Tries every wall from inside, and all the program needs. What cannot be tried has failed."""
    try:
        wrong = _wrong(program, job, key)
    except Exception:  # noqa: BLE001 - whatever it was, nothing is proven
        wrong = ["trial"]
    if not sweep():
        wrong.append("sweep")
    if wrong:
        print("walls_failed", *wrong, file=sys.stderr, flush=True)
    return not wrong


def _quietly(command: list[str]) -> None:
    quiet = subprocess.DEVNULL
    _open(command, stdin=quiet, stdout=quiet, stderr=quiet).wait(timeout=60)


def _loosen() -> None:
    """Lets the courier delete what the film's user left closed. On a card the courier is root."""
    jobs = [str(job) for job in JOBS.iterdir()] if MAC and JOBS.is_dir() else []
    if jobs:
        _quietly([sys.executable, "-I", "-S", str(HERE / "loosen.py"), *jobs])


def _signal(name: str) -> None:
    """To every process of the film's user, and only to those: the sender is that user."""
    if MAC:
        command = ["/bin/kill", f"-{name}", "-1"]
    else:
        command = [sys.executable, "-I", "-S", "-c"]
        command.append(f"import os, signal; os.kill(-1, signal.SIG{name})")
    _quietly(command)


def _alive() -> bool:
    if MAC:
        done = subprocess.run(
            ["/usr/bin/pgrep", "-U", FILM_USER], stdout=subprocess.DEVNULL, check=False, timeout=10
        )
        return done.returncode != 1  # 1: none. Anything else is one, or no answer.
    film = str(pwd.getpwnam(FILM_USER).pw_uid)
    for status in Path("/proc").glob("[0-9]*/status"):
        try:
            said = dict(line.split(":\t", 1) for line in status.read_text().splitlines())
        except (OSError, ValueError):
            continue  # Ended meanwhile.
        if film in said["Uid"].split() and not said["State"].startswith("Z"):
            return True
    return False


def sweep() -> bool:
    """Ends every process of the film's user. False while one is left, or nobody can tell."""
    try:
        for _ in range(20):
            if not _alive():
                _loosen()
                return True
            _signal("STOP")  # First, so that none starts another while they are ended.
            _signal("KILL")
            time.sleep(0.1)
        return False
    except (OSError, KeyError, subprocess.SubprocessError):
        return False


def pause(on: bool) -> None:
    """Stops the film's processes while the machine is needed otherwise, or lets them go on."""
    _signal("STOP" if on else "CONT")
