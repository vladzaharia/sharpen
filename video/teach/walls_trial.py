"""Tries the teaching walls of this package on a Mac, and nothing else: installs nothing, needs no
root and touches no installed program. One line a check, `ok` or `FAIL`; 0 only if all are ok.

  <python with what teaching needs> -B <unpacked film package>/video/teach/walls_trial.py

It runs as whoever starts it, so it tries the walls, not the film's own user.
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import sysconfig
import tempfile
from contextlib import suppress
from pathlib import Path

VIDEO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(VIDEO))

from places import film

PROGRAM = VIDEO.parent
OUTWARD = ("1.1.1.1", 443)  # Refused by the walls before anything leaves.
CHIP = "import torch; torch.ones(2, device='mps').sum().item()"
MEDIA = ("/opt/hone/live/bin", "/opt/homebrew/bin", "/usr/local/bin")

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

def connect(address):
    with socket.socket() as out:
        out.settimeout(5)
        out.connect(tuple(address))

def send(address):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as out:
        out.sendto(b"x", tuple(address))

def said(do, value):
    try:
        do(value)
    except PermissionError:
        return "refused"
    except Exception as error:
        return type(error).__name__
    return "done"

does = {one.__name__: one for one in (read, write, os.listdir, run, connect, send)}
print(json.dumps([said(does[do], value) for do, value in json.loads(sys.argv[1])]))
"""


def walled(
    command: list[str], job: Path, cwd: Path | None = None
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        film.walled(command, PROGRAM, job, "teach"),
        env=film.environment(job, "teach"),
        cwd=cwd or job,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=200,
        check=False,
    )


def last(text: str) -> str:
    lines = text.strip().splitlines()
    return lines[-1] if lines else "no word"


def line(name: str, wrong: str = "") -> bool:
    print(f"FAIL {name}: {wrong}" if wrong else f"ok {name}", flush=True)
    return not wrong


def probed(job: Path, tries: list[tuple[str, str, object, str]]) -> list[bool]:
    """Each try as (name, what to do, to what, what the walls must answer)."""
    python = str(Path(sys.executable).resolve())
    asked = json.dumps([(do, value) for _, do, value, _ in tries])
    done = walled([python, "-I", "-S", "-c", PROBE, asked], job)
    if done.returncode:
        return [line("the walls start Python", last(done.stderr))]
    return [
        line(name, "" if got == wanted else f"{got}, not {wanted}")
        for (name, _, _, wanted), got in zip(tries, json.loads(done.stdout), strict=True)
    ]


def starts(job: Path, name: str, command: list[str], cwd: Path | None = None) -> bool:
    done = walled(command, job, cwd)
    return line(name, last(done.stderr) if done.returncode else "")


def answers(job: Path) -> bool:
    """`teach.server` on a socket handed to it, as the courier starts it."""
    name = "the teaching program answers"
    token = os.urandom(16).hex()
    with socket.socket() as listening:
        listening.bind(("127.0.0.1", 0))
        listening.listen()
        told = film.environment(job, "teach") | {"HONE_RUN_TOKEN": token, "HONE_SOCKET": "0"}
        process = subprocess.Popen(
            film.walled(film.command("teach", ""), PROGRAM, job, "teach"),
            env=told,
            cwd=PROGRAM / "video",
            stdin=listening.fileno(),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        call = http.client.HTTPConnection(*listening.getsockname(), timeout=120)
        try:
            call.request("GET", "/status", headers={"Authorization": f"Bearer {token}"})
            answer = call.getresponse()
            said = (answer.status, json.loads(answer.read()).get("state"))
            return line(name, "" if said == (200, "empty") else f"said {said}")
        except (OSError, ValueError, http.client.HTTPException) as error:
            return line(name, type(error).__name__)
        finally:
            call.close()
            with suppress(ProcessLookupError, PermissionError):
                os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=10)


def trial(folder: Path) -> bool:
    jobs = folder / "jobs"
    own, before = jobs / "own", jobs / "before"
    for job in (own, before):
        (job / "tmp").mkdir(parents=True)
        (job / "file").write_bytes(b"kept")
    needs = film.command("teach_needs", "")
    held = [starts(own, "what teaching needs loads", needs, PROGRAM / "video")]
    tries: list[tuple[str, str, object, str]] = [
        ("reads in its own job", "read", str(own / "file"), "done"),
        ("writes in its own job", "write", str(own / "file"), "done"),
        ("cannot read another job's file", "read", str(before / "file"), "refused"),
        ("cannot write into another job", "write", str(before / "file"), "refused"),
        ("cannot add to another job", "write", str(before / "new"), "refused"),
        ("cannot list another job", "listdir", str(before), "refused"),
        ("cannot list all jobs", "listdir", str(jobs), "refused"),
        ("cannot read the home folder", "listdir", str(Path.home()), "refused"),
        ("cannot connect outward", "connect", OUTWARD, "refused"),
        ("cannot start a shell", "run", "/bin/sh", "refused"),
    ]
    missing = []
    for tool in ("ffmpeg", "ffprobe"):
        found = shutil.which(tool, path=os.pathsep.join([os.environ.get("PATH", ""), *MEDIA]))
        if found:
            tries.append((f"cannot start {tool}", "run", found, "refused"))
        else:
            missing.append(line(f"cannot start {tool}", "not found here, so not tried"))
    with socket.socket() as listening:
        listening.bind(("127.0.0.1", 0))
        listening.listen()
        here = listening.getsockname()
        tries += [
            ("cannot connect to this machine", "connect", here, "refused"),
            ("cannot send a datagram", "send", here, "refused"),
        ]
        held += probed(own, tries) + missing
    chip = [str(Path(sys.executable).resolve()), "-P", "-c", CHIP]
    held.append(starts(own, "the graphics chip answers", chip))
    held.append(answers(own))
    return all(held)


def main(arguments: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Tries the teaching walls of this package.")
    parser.add_argument(
        "--packages",
        type=Path,
        default=Path(sysconfig.get_paths()["purelib"]),
        help="what teaching needs installed (default: this Python's packages)",
    )
    film.TEACHING = parser.parse_args(arguments).packages.resolve()
    if sys.platform != "darwin":
        line("this is a Mac", "these walls are macOS's")
        return 1
    with tempfile.TemporaryDirectory() as folder:
        try:
            held = trial(Path(folder).resolve())
        except (OSError, ValueError, subprocess.TimeoutExpired) as error:
            held = line("the trial ran to its end", f"{type(error).__name__}: {error}")
    return 0 if held else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
