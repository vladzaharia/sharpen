"""Takes a film job from the app, runs the film program inside walls and repeats the app's calls.

`python3 -m places.courier` asks for work with the lasting key. `run_one` reads one job with its
pass. The log holds fixed words and numbers, never a key, a pass, an address or a name.
"""

from __future__ import annotations

import re
import shutil
import signal
import sys
import tempfile
import threading
import time
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass
from http.client import HTTPException
from pathlib import Path

from . import settings
from .job import Free, Job, Walls, log, packed, parsed, sent_json
from .link import Gone, Link, Refused, Reply, wait_for
from .machine import Machine, State
from .package import Packages

LEASE = re.compile(r"[0-9a-f]{64}\.[1-3]")
SECRET = re.compile(r"[A-Za-z0-9_-]{43}")


@dataclass
class Courier:
    home: Path
    link: Link
    walls: Walls
    machine: Free | None
    key: str = ""
    key_file: Path | None = None
    now: Callable[[], float] = time.time
    local: tuple[str, int] = settings.LOCAL

    def __post_init__(self) -> None:
        self.jobs = self.home / "jobs"
        self.calls = self.home / "calls"
        self.weights = self.home / "weights"
        for folder in (self.home, self.calls, self.weights):
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.jobs.mkdir(mode=0o711, exist_ok=True)
        self.packages = Packages(self.home, self.link, self.trial)
        self.dirty = True  # A courier stopped in a job left processes and folders.
        self.failures = 0

    def cleanup(self) -> bool:
        """Ends the film's processes and deletes what a job wrote. Until both held, not free."""
        ended = self.walls.sweep()
        for folder in (self.jobs, self.calls):
            for item in folder.iterdir():
                if item.is_dir() and not item.is_symlink():
                    shutil.rmtree(item, ignore_errors=True)
                else:
                    item.unlink(missing_ok=True)
        left = any(self.jobs.iterdir()) or any(self.calls.iterdir())
        self.dirty = left or not ended
        if self.dirty:
            log("unclean")
        return not self.dirty

    def trial(self, program: Path) -> bool:
        job = Path(tempfile.mkdtemp(dir=self.jobs))
        try:
            return self.walls.tried(program, job, self.key_file)
        finally:
            self.cleanup()

    def work(self, state: State, package: str | None) -> Reply | None:
        body = packed({"protocol": 3, "state": state, "package": package})
        return self.link.once("POST", "/api/film/work", sent_json(self.key, body), body)

    def ask(self) -> float:
        """Asks for work once and does it. The seconds until the next ask."""
        assert self.machine
        clean = not self.dirty or self.cleanup()
        package = self.packages.reported()
        state = self.machine.state() if clean else "busy"
        reply = self.work(state, package)
        if not reply:
            self.failures += 1
            return wait_for(self.failures - 1)
        self.failures = 0
        if reply.status == 204:
            wanted = reply.headers.get("X-Package", "")
            if state == "free" and wanted != package and self.packages.fetch(wanted):
                log("package_taken")
                return 0
        elif reply.status == 200 and state == "free" and package:
            return self.take(parsed(reply.data), package)
        else:
            log("work_refused", reply.status)
        return settings.ASK_EVERY

    def take(self, handed: dict[str, object], package: str) -> float:
        lease, secret, until = (handed.get(name) for name in ("lease", "pass", "until"))
        if not (
            isinstance(lease, str)
            and LEASE.fullmatch(lease)
            and isinstance(secret, str)
            and SECRET.fullmatch(secret)
            and type(until) is int
        ):
            log("work_malformed")
            return settings.ASK_EVERY
        self.run_lease(lease, secret, package, self.packages.folder / package, until / 1000)
        return 0

    def run_lease(self, lease: str, secret: str, package: str, program: Path, until: float) -> None:
        job = Job(self, lease, secret, until)
        log("job_taken")
        try:
            job.run(package, program)
        except Gone:
            job.stop(None)
        except KeyboardInterrupt:
            job.stop("stopped")
            raise
        except Exception:  # noqa: BLE001 - whatever it was, the job ends and a word says so
            log("job_failed")
            job.stop("program")
        finally:
            job.stop(None)
            self.cleanup()
            job.tell_end()
            log("job_over")


def read_key(path: Path) -> str:
    """The lasting key, from a file only the courier's user can read."""
    if path.stat().st_mode & 0o077:
        raise SystemExit("key_file_open")
    key = path.read_text().strip()
    if not SECRET.fullmatch(key):
        raise SystemExit("key_malformed")
    return key


def quiet() -> None:
    """A fault says a fixed word, and being told to end is an interrupt."""

    def fault(*_: object) -> None:
        with suppress(BaseException):
            log("courier_fault")

    def end(*_: object) -> None:
        raise KeyboardInterrupt

    sys.excepthook = threading.excepthook = sys.unraisablehook = fault
    signal.signal(signal.SIGTERM, end)


def run_one(lease: str, secret: str, package: str, program: Path, home: Path) -> None:
    """One job with its pass, where the program comes with the image: no key, no free check."""
    from . import walls

    quiet()
    if not LEASE.fullmatch(lease) or not SECRET.fullmatch(secret):
        raise SystemExit("job_malformed")
    courier = Courier(home, Link(time.sleep), walls, None)
    courier.cleanup()
    courier.run_lease(lease, secret, package, program, time.time() + settings.BEGIN_WITHIN)


def main() -> None:
    from . import walls

    quiet()
    courier = Courier(
        settings.HOME,
        Link(time.sleep),
        walls,
        Machine(settings.HOME),
        key=read_key(settings.KEY_FILE),
        key_file=settings.KEY_FILE,
    )
    try:
        while True:
            try:
                wait = courier.ask()
            except (OSError, HTTPException, Refused):
                log("ask_failed")
                wait = settings.ASK_EVERY
            time.sleep(wait)
    except KeyboardInterrupt:
        log("stopped")
    finally:
        courier.cleanup()


if __name__ == "__main__":
    main()
