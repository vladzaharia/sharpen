"""Takes a film job from the app, runs the film program inside walls and repeats the app's calls.

`python3 -m places.courier` asks for work with the lasting key. The log holds fixed words and
numbers, never a key, a pass, an address or a name.
"""

from __future__ import annotations

import math
import os
import re
import shutil
import signal
import socket
import stat
import sys
import tempfile
import threading
import time
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass
from http.client import HTTPException
from pathlib import Path

from . import locks, report, settings
from .job import Free, Job, Walls, log, packed, parsed, sent_json
from .link import Full, Gone, Link, Refused, Reply, store, wait_for
from .machine import Machine, State, booted, macos
from .package import Packages

LEASE = re.compile(r"[0-9a-f]{64}\.[1-3]")
SECRET = re.compile(r"[A-Za-z0-9_-]{43}")
SPARE = re.compile(r"[0-9]{1,15}")  # `X-Spare`: until when, in ms.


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
    shared: Path | None = None
    stops: tuple[Path, ...] = ()
    app_stop: Path | None = None  # One of `stops`: where the app's word is written.
    updating: Path = settings.UPDATING
    follow: Path = settings.FOLLOW
    macos: int = 0
    up: int = 0
    store: Link | None = None  # The learning store, and its key. No key: it is never asked.
    store_key: str = ""

    def __post_init__(self) -> None:
        self.calls = self.home / "calls"
        self.weights = self.home / "weights"
        for folder in (self.home, self.calls, self.weights):
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        shared = shared_folder(self.shared or self.home / "shared")
        self.jobs = shared / "jobs"
        self.jobs.mkdir(exist_ok=True)
        self.jobs.chmod(0o711)
        self.locks = shared / "locks"
        self.game: int | None = None  # The held lock `game`: no test of ours runs or starts.
        try:
            locks.make(self.locks)
        except OSError:
            log("lock_failed")
        self.packages = Packages(self.home, shared, self.link, self.trial, self.now)
        self.dirty = True  # A courier stopped in a job left processes and folders.
        self.failures = 0
        self.walls_failed = False
        self.shorts = 0  # Jobs in a row that ended for the machine's own trouble.
        self.rests_until = 0.0
        self.rest_why = "unknown"
        self.last: dict[str, object] | None = None  # The last job, for the report.
        self.app_heard = 0.0  # When the app last said something, in a job of the store.
        self.store_after = 0.0  # Not before this is the store asked again.
        self.store_silent = False  # Said once, until it answers again.
        self.telling: threading.Thread | None = None  # Telling the store a job ended.

    def want(self) -> bool:
        """Holds `game`. False when that cannot be done: then this machine is busy."""
        if self.game is None:
            self.game = locks.hold(self.locks, locks.GAME)
        return self.game is not None

    def release(self) -> None:
        """Lets `game` go, unless something is left or a stop word keeps our tests off."""
        if self.game is not None and not self.dirty and self.word() == "all":
            os.close(self.game)
            self.game = None

    def word(self) -> str:
        """The stricter of the stop words."""
        order = ("all", "games", "none")
        return max((stop_word(path) for path in self.stops), key=order.index, default="all")

    def port_free(self) -> bool:
        """Whether the program could listen. Nothing is ended here: a test of ours may be running."""
        with socket.socket() as trying:
            trying.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                trying.bind(self.local)
            except OSError:
                return False
        return True

    def tests_gone(self) -> bool:
        """Waits for a test of ours, which ends itself once `game` is held."""
        for _ in range(round(settings.TEST_WAIT / settings.TEST_STEP)):
            if not locks.held(self.locks, locks.RUN):
                return True
            self.link.sleep(settings.TEST_STEP)
        return not locks.held(self.locks, locks.RUN)

    def told(self) -> None:
        """Waits for the store to have been told of the last end. It gives up by itself."""
        if self.telling:
            self.telling.join(settings.END_WAIT + settings.CONNECT_WAIT)

    def cleanup(self) -> bool:
        """Ends the film's processes and deletes what a job wrote. Until both held, not free."""
        self.dirty = True
        ended = self.sweep()
        for folder in (self.jobs, self.calls):
            for item in folder.iterdir():
                if item.is_dir() and not item.is_symlink():
                    shutil.rmtree(item, ignore_errors=True)
                else:
                    with suppress(OSError):
                        item.unlink()
        left = any(self.jobs.iterdir()) or any(self.calls.iterdir())
        self.dirty = left or not ended
        if self.dirty:
            log("unclean")
        return not self.dirty

    def sweep(self) -> bool:
        try:
            return self.walls.sweep()
        except Exception:  # noqa: BLE001 - not ended, whatever the walls say
            log("sweep_failed")
            return False

    def trial(self, program: Path, kind: str = "film") -> bool:
        """Whether the walls hold around this program and nothing of the trial is left."""
        self.dirty = True
        job = Path(tempfile.mkdtemp(dir=self.jobs))
        held = False
        try:
            held = self.walls.tried(program, job, self.key_file, self.weights, kind)
        except Exception:  # noqa: BLE001 - walls that cannot be tried do not hold
            log("trial_failed")
        finally:
            clean = self.cleanup()
        if kind == "film":  # What the app is told: teaching's walls are no matter of games.
            self.walls_failed = not held
        return held and clean

    def report(self, why: str) -> dict[str, object]:
        """The numbers of this question. Nothing but what `report.allowed` lets through."""
        found = self.machine.found if self.machine else {}
        if self.word() == "none":
            why = "stopped"
        elif self.walls_failed:
            why = "walls"
        elif why == "none":
            why = str(found.get("why", "none"))
        said: dict[str, object] = {
            "courier": report.number(settings.VERSION, "courier"),
            "macos": report.number(self.macos, "macos"),
            "up": report.number(self.up, "up"),
            "why": why if why in report.WORDS["why"] else "unknown",
            "disk": report.number(found.get("disk", 0), "disk"),
            "memory": report.number(found.get("memory", 0), "memory"),
            "heat": found.get("heat", "unknown"),
            "left": self.dirty and any(self.jobs.iterdir()),
            "last": self.last,
        }
        if update := update_failure(self.follow, self.now()):
            said["update"] = update
        return said

    def work(
        self,
        state: State | str,
        package: str | None,
        why: str = "none",
        over: Callable[[], bool] | None = None,
    ) -> Reply | None:
        said = {"protocol": 3, "state": state, "package": package, "report": self.report(why)}
        body = packed(said)
        return self.link.once(
            "POST", "/api/film/work", sent_json(self.key, body), body, over=over
        )

    def heed(self, said: str | None) -> None:
        """Keeps the app's stop word, and lets `game` go or takes it."""
        if said is None or not self.app_stop:
            return
        self.keep_word(said)
        if self.word() == "all":
            self.release()
        else:
            self.want()

    def keep_word(self, said: str | None) -> None:
        """Writes the app's stop word beside its file and renames it. An unknown one is `none`."""
        if said is None or not self.app_stop:
            return
        word = said if said in ("all", "games", "none") else "none"
        if stop_word(self.app_stop) != word:
            try:
                self.app_stop.parent.mkdir(mode=0o755, exist_ok=True)
                beside = self.app_stop.with_name("next")
                beside.write_text(word)
                beside.chmod(0o644)
                beside.replace(self.app_stop)
            except OSError:
                log("stop_word_failed")

    def ask(self) -> float:
        """Asks for work once and does it. The seconds until the next ask."""
        assert self.machine
        # Held at the start and under a stop word, until nothing of a job is left.
        wanted = self.dirty or self.word() != "all"
        held = not wanted or self.want()
        clean = not self.dirty or self.cleanup()
        package = self.packages.reported()
        why = "test" if not held else "unclean" if not clean or self.dirty else "none"
        if why == "none" and not self.port_free():
            why = "port"
        elif why == "none" and locks.updating(self.updating):
            why = "update"
        elif why == "none" and self.now() < self.rests_until:
            why = self.rest_why
        state = self.machine.state() if why == "none" else "busy"
        if self.word() == "none":
            state = "busy"
        self.release()
        reply = self.work(state, package, why)
        if not reply:
            self.failures += 1
            return wait_for(self.failures - 1)
        self.failures = 0
        named = {name.lower(): value for name, value in reply.headers.items()}
        if reply.status in (200, 204, 426):
            self.heed(named.get("x-word"))
        if reply.status == 426:
            log("too_old")  # No games until a new courier is installed.
        elif reply.status == 204:
            wanted = named.get("x-package", "")
            if state == "free" and wanted != package and self.packages.fetch(wanted):
                log("package_taken")
                return 0
            if state == "free" and package and wanted in ("", package) and self.spare(named):
                return self.ask_store(package)
        elif reply.status == 200 and state == "free" and package and self.word() != "none":
            return self.take(parsed(reply.data), package)
        else:
            log("work_refused", reply.status)
        return settings.ASK_EVERY

    def night_left(self, named: dict[str, str]) -> bool:
        """`X-Spare` is when the night's spare time ends. Whether that is still to come."""
        said = named.get("x-spare", "")
        return bool(SPARE.fullmatch(said)) and int(said) / 1000 > self.now()

    def spare(self, named: dict[str, str]) -> bool:
        """Whether the app's answer says there is time, and the store is to be asked."""
        return bool(
            self.store
            and self.store_key
            and self.night_left(named)
            and self.now() >= self.store_after
            and self.word() == "all"
        )

    def ask_store(self, package: str) -> float:
        """The same question, to the store. The seconds until the app is asked again."""
        assert self.store
        body = packed({"protocol": 3, "state": "free", "package": package})
        self.store_after = self.now() + settings.STORE_WAIT
        # An end still on its way goes first: the store would hold the lease otherwise.
        self.told()
        limit = self.now() + settings.STORE_ASK
        reply = self.store.once(
            "POST",
            "/work",
            sent_json(self.store_key, body),
            body,
            over=lambda: self.now() >= limit,
        )
        if not reply and not self.store_silent:
            log("store_silent")
        self.store_silent = not reply
        if not reply or reply.status != 200:
            if reply and reply.status != 204:
                log("store_refused", reply.status)
            return settings.ASK_EVERY
        self.store_after = 0.0  # After a job it is asked at once.
        wait = self.take(parsed(reply.data), package, spare=True)
        if wait:
            self.store_after = self.now() + settings.STORE_WAIT
        return wait

    def tend(self, job: Job, package: str) -> None:
        """Asks the app during a job of the store. Its word gone, the job makes way."""
        reply = self.work("spare", package, over=job.stopped.is_set)
        if not reply:
            return
        named = {name.lower(): value for name, value in reply.headers.items()}
        if reply.status in (200, 204, 426):
            # Only kept: `game` is the job's while it runs, and the job lets it go.
            self.keep_word(named.get("x-word"))
        if (
            reply.status != 204
            or not self.night_left(named)
            or named.get("x-package", package) != package
        ):
            log("spare_over")
            job.stop("busy")
        else:
            self.app_heard = self.now()

    def tending(self, job: Job, package: str) -> None:
        """The thread that asks: at once, so the app knows, and then every few seconds."""
        asked = -math.inf
        try:
            while not job.stopped.is_set():
                if self.now() - asked >= settings.SPARE_ASK:
                    asked = self.now()
                    self.tend(job, package)
                job.stopped.wait(settings.TICK)
        except BaseException:  # noqa: BLE001 - without it nobody gives way
            log("watch_failed")
            job.stop("busy")

    def take(self, handed: dict[str, object], package: str, spare: bool = False) -> float:
        lease, secret, until = (handed.get(name) for name in ("lease", "pass", "until"))
        # The order's kind picks the program and its walls, here and nowhere else. Without
        # one it is film; only the store has teaching to give.
        kind = handed.get("kind", "film")
        if not (
            isinstance(lease, str)
            and LEASE.fullmatch(lease)
            and isinstance(secret, str)
            and SECRET.fullmatch(secret)
            and type(until) is int
            and kind in (("film", "teach") if spare else ("film",))
        ):
            log("work_malformed")
            return settings.ASK_EVERY
        program = self.packages.folder / package
        return self.run_lease(lease, secret, package, program, until / 1000, spare, kind)

    def run_lease(
        self,
        lease: str,
        secret: str,
        package: str,
        program: Path,
        until: float,
        spare: bool = False,
        kind: str = "film",
    ) -> float:
        """Does the job. The seconds until the next ask."""
        wait = 0.0
        job = Job(self, lease, secret, until, spare, kind)
        log("spare_taken" if spare else "job_taken")
        tender = None
        try:
            if spare:
                tender = threading.Thread(
                    target=self.tending, args=(job, package), name="tend", daemon=True
                )
                tender.start()
            if self.want() and locks.updating(self.updating):
                # Root looks at `game` once it holds its mark: one of the two sees the other.
                log("update_waits")
                wait = settings.ASK_EVERY
                job.stop("busy")
            elif self.want() and self.tests_gone():
                job.run(package, program)
            else:
                log("test_stays")
                wait = settings.ASK_EVERY  # A test that hangs must not burn lease after lease.
                job.stop("busy")
        except Gone:
            job.stop(None)
        except KeyboardInterrupt:
            job.stop("stopped")
            raise
        except Full:
            log("disk_full")
            job.short = "disk"
            job.stop("busy")
        except Exception as error:  # noqa: BLE001 - whatever it was, the job ends and a word says so
            job.fault("job_failed", error)
        finally:
            job.stop(None)
            job.unwatch()  # Before the cleaning: it pauses and ends.
            self.cleanup()
            self.release()
            if spare:
                # A failure of this machine is not asked into again at once.
                if job.short or job.why in ("program", "walls"):
                    self.store_after = self.now() + settings.STORE_WAIT
                # Told aside: the app hears `free` without waiting for the store.
                self.telling = threading.Thread(target=job.tell_end, name="end", daemon=True)
                self.telling.start()
            else:
                job.tell_end()
            if tender:
                tender.join(timeout=1)
            film, took, _, others = job.numbers()
            # `app`: it has what it asked for. Without that word of its own, the job was cut off.
            ended = job.why or ("app" if job.delivered else "silent")
            if job.short:  # It asks again at once, and says busy until it has rested.
                self.shorts += 1
                self.rest_why = job.short
                self.rests_until = self.now() + settings.SHORT_REST
                if self.shorts >= settings.SHORT_IN_A_ROW:
                    ended = "stuck"
            elif job.delivered:
                self.shorts = 0
            # The app hears of its own jobs only.
            if not spare:
                self.last = {
                    "film": report.number(film, "film", report.LAST),
                    "took": report.number(took, "took", report.LAST),
                    "others": report.number(others, "others", report.LAST),
                    "ended": ended,
                }
            log("job_over", *job.numbers())
        return wait


def stop_word(path: Path, again: bool = True) -> str:
    """`all`, `games` or `none`. No file is `all`; whatever cannot be read is `none`.

    Writers replace the file whole. An empty one may still be half written: read once more.
    """
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            if not stat.S_ISREG(os.fstat(descriptor).st_mode):
                return "none"
            said = os.read(descriptor, 16).decode("ascii").strip()
        finally:
            os.close(descriptor)
    except FileNotFoundError:
        return "all"
    except (OSError, UnicodeDecodeError):
        return "none"
    if not said and again:
        time.sleep(settings.STOP_AGAIN)
        return stop_word(path, again=False)
    return said if said in ("all", "games", "none") else "none"


def update_failure(folder: Path, now: float) -> str | None:
    """How the last update by itself failed, and `late` when none has come to a clear end for long.

    That one is told by the time alone: an updater that never runs can write down no word.
    """
    if not (folder / "signers").exists():  # It follows no releases.
        return None
    said = first_bytes(folder / "said").split()
    fault = said[4] if len(said) == 5 and said[4] in ("walls", "failed", "foreign") else None
    clear = first_bytes(folder / "clear").strip()
    if clear.isdecimal() and abs(now - int(clear)) <= settings.UPDATE_LATE:
        return fault
    return f"late_{fault}" if fault else "late"


def first_bytes(path: Path) -> str:
    """Nothing when it cannot be read."""
    try:
        with path.open("rb") as file:
            return file.read(128).decode("ascii")
    except (OSError, UnicodeDecodeError):
        return ""


def shared_folder(path: Path) -> Path:
    """The courier's own, passed through by others and written by none: its parent may be open."""
    with suppress(FileExistsError):
        path.mkdir()
    found = path.lstat()
    if not stat.S_ISDIR(found.st_mode) or found.st_uid != os.getuid():
        raise SystemExit("shared_folder_foreign")
    path.chmod(0o711)
    return path


def read_key(path: Path) -> str:
    """The lasting key, from a file only the courier's user can read."""
    if path.stat().st_mode & 0o077:
        raise SystemExit("key_file_open")
    key = path.read_text().strip()
    if not SECRET.fullmatch(key):
        raise SystemExit("key_malformed")
    return key


def second_key(path: Path) -> str:
    """The store's key, or nothing: games never depend on the store."""
    try:
        return read_key(path) if path.exists() else ""
    except (SystemExit, OSError, UnicodeDecodeError):
        log("store_key_unusable")
        return ""


def trim(descriptor: int = 2) -> None:
    """Empties a long log file in place: launchd holds it open, and would write on in a moved one."""
    with suppress(OSError):
        found = os.fstat(descriptor)
        if stat.S_ISREG(found.st_mode) and found.st_size > settings.LOG_ROOM:
            os.ftruncate(descriptor, 0)
            os.lseek(descriptor, 0, os.SEEK_SET)


def quiet() -> None:
    """A fault says a fixed word, and being told to end is an interrupt."""

    def fault(*_: object) -> None:
        with suppress(BaseException):
            log("courier_fault")

    def end(*_: object) -> None:
        raise KeyboardInterrupt

    sys.excepthook = threading.excepthook = sys.unraisablehook = fault
    signal.signal(signal.SIGTERM, end)


def main() -> None:
    from . import walls

    quiet()
    os.umask(0o022)  # What is unpacked has to be readable by the film's user.
    courier = Courier(
        settings.HOME,
        Link(time.sleep),
        walls,
        Machine(settings.HOME, settings.SHARED / "jobs", settings.HOUSE_FILE),
        key=read_key(settings.KEY_FILE),
        key_file=settings.KEY_FILE,
        store=Link(time.sleep, store, host=settings.STORE_HOST),
        store_key=second_key(settings.STORE_KEY_FILE),
        shared=settings.SHARED,
        stops=settings.STOP_FILES,
        app_stop=settings.APP_STOP,
        macos=macos(),
        up=booted(),
    )
    courier.want()  # A courier that died left a film program behind.
    try:
        while True:
            trim()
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
        courier.told()


if __name__ == "__main__":
    main()
