"""One lease, from `begin` to `end`: the film program inside walls and the app's calls to it."""

from __future__ import annotations

import errno
import json
import math
import os
import re
import socket
import sys
import tempfile
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from pathlib import Path
from typing import TYPE_CHECKING, Protocol

from . import settings
from .link import Body, Full, Gone, Refused, Reply, slice_of, wait_for
from .machine import Seen, State
from .package import digest
from .relay import ID, Call, Said, call_of, forward

if TYPE_CHECKING:
    from .courier import Courier

MARK = re.compile(r"[A-Za-z0-9_-]{1,64}")
# What a call of the system says when the machine has run out of something.
SHORT = {
    errno.ENOSPC: "disk",
    errno.EDQUOT: "disk",
    errno.ENOMEM: "memory",
    errno.EAGAIN: "unknown",
    errno.EMFILE: "unknown",
    errno.ENFILE: "unknown",
}


class Process(Protocol):
    token: str  # The run token the walls gave the program.

    def poll(self) -> int | None: ...


class Walls(Protocol):
    """What `places.walls` provides."""

    def start(self, program: Path, job: Path, listening: socket.socket, kind: str) -> Process: ...

    def tried(
        self,
        program: Path,
        job: Path,
        key: Path | None,
        kept: Path | None = None,
        kind: str = "film",
    ) -> bool: ...

    def sweep(self) -> bool:
        """Ends every process of the film's user and lets the courier delete what they wrote."""
        ...

    def pause(self, on: bool) -> None: ...


class Free(Protocol):
    found: dict[str, object]

    def state(self) -> State: ...

    def watch(self, now: Callable[[], float]) -> Callable[[], Seen]: ...


def log(word: str, *numbers: int) -> None:
    print(word, *(int(number) for number in numbers), file=sys.stderr, flush=True)


def packed(value: object) -> bytes:
    return json.dumps(value, separators=(",", ":")).encode()


def bearer(secret: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {secret}"}


def sent_json(secret: str, body: bytes) -> dict[str, str]:
    return {**bearer(secret), "Content-Type": "application/json", "Content-Length": str(len(body))}


def film_seconds(data: bytes) -> float:
    """The length of the film a `/run` names, or 0."""
    film = parsed(data).get("film")
    blocks = film.get("blocks") if isinstance(film, dict) else None
    found = (
        [b.get("seconds") for b in blocks if isinstance(b, dict)] if type(blocks) is list else []
    )
    return sum(value for value in found if type(value) in (int, float) and 0 < value < 10**6)


def parsed(data: bytes) -> dict[str, object]:
    try:
        value = json.loads(data)
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


class Job:
    """One lease. `why` is what `end` says, or None when the app knows already."""

    def __init__(
        self,
        courier: Courier,
        lease: str,
        secret: str,
        until: float,
        spare: bool = False,
        kind: str = "film",
    ):
        self.courier = courier
        self.kind = kind  # Which program, and so which walls.
        self.spare = spare  # A job of the learning store, in time the app has no use for.
        link = courier.store if spare else courier.link
        assert link
        self.link = link
        self.base = f"{'' if spare else '/api/film'}/leases/{lease}"
        self.secret = secret
        self.until = until
        self.why: str | None = None
        self.short: str | None = None  # What this machine ran out of, as the report says it.
        self.delivered = False  # The app has the result.
        self.stopped = threading.Event()
        self.running = threading.Event()
        self.running.set()
        self.lock = threading.Lock()
        self.have: dict[str, None] = {}
        self.seen: set[str] = set()
        self.address = courier.local
        self.token = ""
        self.heard = self.began = courier.now()  # When the job's host last answered.
        courier.app_heard = self.began
        self.started = False  # Whether there is a program to pause.
        self.wanted: bool | None = None  # The last signal sent, None before the first pause.
        self.sent = 0.0
        self.watcher: threading.Thread | None = None
        # For the one line of numbers about the job.
        self.film = self.paused = self.others = 0.0
        self.looks = 0

    def stop(self, why: str | None) -> None:
        """The first reason counts. The film's processes end at once."""
        with self.lock:
            if self.stopped.is_set():
                return
            self.why = why
            self.stopped.set()
            self.running.set()
        self.courier.sweep()

    def fault(self, word: str, error: BaseException) -> None:
        """Ends the job on something that broke here. What the machine ran out of is not the
        film's failure, so that it takes none of its tries."""
        if self.stopped.is_set():
            return
        number = error.errno if isinstance(error, OSError) else None
        if isinstance(error, MemoryError):
            number = errno.ENOMEM
        short = SHORT.get(number)
        log("machine_short" if short else word)
        self.short = self.short or short
        self.stop("busy" if short else "program")

    def over(self, tries: int = 0) -> bool:
        return self.stopped.is_set() or self.courier.now() >= self.until

    def watch(self) -> None:
        """The thread of this job: every second, whether or not the app answers. It alone
        pauses the program and lets it go on. It ends when the job is stopped."""
        try:
            machine = self.courier.machine
            seen = machine.watch(self.courier.now) if machine else None
            last = self.courier.now()
            while not self.stopped.is_set():
                now = self.courier.now()
                if not self.running.is_set():
                    self.paused += now - last
                last = now
                self.look(seen)
                self.stopped.wait(settings.LOOK)
        except BaseException as error:  # noqa: BLE001 - without it nobody gives way
            self.fault("watch_failed", error)

    def look(self, seen: Callable[[], Seen] | None) -> None:
        if self.courier.now() - self.heard >= settings.APP_SILENCE:
            log("app_silent")
            self.stop(None)
        elif self.courier.word() == "none":
            self.stop("stopped")
        elif self.spare and self.courier.word() != "all":
            self.stop("busy")
        elif self.spare and self.courier.now() - self.courier.app_heard >= settings.SPARE_SILENCE:
            log("app_silent")
            self.stop("busy")
        elif seen:
            found = seen()
            if found.others is not None:
                self.others += found.others
                self.looks += 1
            if found.sign == "end":
                log("machine_full")
                # `busy` counts against the film: only what its own job ran out of.
                self.stop("busy" if found.own else "stopped")
            elif self.started:
                on = self.wanted if found.sign is None else found.sign == "pause"
                if on is not None:
                    self.pause(on)

    def pause(self, on: bool) -> None:
        """Sends the wanted signal, and again every few seconds: one may miss."""
        with self.lock:
            # After a stop no pause is sent: nothing may stay stopped.
            if self.stopped.is_set() or (self.wanted is None and not on):
                return
            now = self.courier.now()
            if on == self.wanted and now - self.sent < settings.SIGNAL_AGAIN:
                return
            self.wanted, self.sent = on, now
            try:
                self.courier.walls.pause(on)
            except Exception:  # noqa: BLE001 - not done, and sent again
                log("pause_failed")
                return
            if on:
                self.running.clear()
            else:
                self.running.set()

    def unwatch(self) -> None:
        if self.watcher:
            self.watcher.join()

    def numbers(self) -> tuple[float, ...]:
        """Minutes of film if known, minutes taken and paused, processors others used."""
        taken = self.courier.now() - self.began
        others = self.others / self.looks if self.looks else 0
        return self.film / 60, taken / 60, self.paused / 60, others

    def clock(self, limit: float) -> Callable[[], bool]:
        """True after `limit` seconds in which the program was not paused."""
        spent, last = 0.0, self.courier.now()

        def spent_up() -> bool:
            nonlocal spent, last
            now = self.courier.now()
            if self.running.is_set():
                spent += now - last
            last = now
            return spent >= limit

        return spent_up

    def send(
        self,
        method: str,
        door: str,
        headers: dict[str, str],
        body: Body = None,
        *,
        give_up: Callable[[int], bool] | None = None,
        limit: int = settings.MAX_JSON,
        sink: Path | None = None,
        over: Callable[[], bool] | None = None,
    ) -> Reply:
        reply = self.link.send(
            method,
            f"{self.base}/{door}",
            headers,
            body,
            give_up=give_up or self.over,
            limit=limit,
            sink=sink,
            over=over or self.over,
            sleep=self.nap,
        )
        self.heard = self.courier.now()
        return reply

    def nap(self, seconds: float) -> None:
        """A wait between two tries. A job of the store wakes from it when it is to end."""
        if not self.spare:
            self.link.sleep(seconds)
            return
        for _ in range(math.ceil(seconds / settings.TICK)):
            if self.over():
                return
            self.link.sleep(settings.TICK)

    def refused(self, status: int, headers: dict[str, str] | None = None) -> None:
        """An answer that leaves nothing to go on with. 404 and 410: the lease is not ours."""
        log("lease_refused", status)
        if status == 410 and any(name.lower() == "x-delivered" for name in headers or ()):
            self.delivered = True
        self.stop(None if status in (404, 410) else "program")

    def run(self, package: str, program: Path) -> None:
        # Before the trial, which takes a while: a stop word does not wait for it.
        self.heard = self.courier.now()
        watcher = threading.Thread(target=self.watch, name="watch", daemon=True)
        watcher.start()
        self.watcher = watcher  # Only a started one is waited for.
        if not self.courier.trial(program, self.kind):
            self.stop("walls")
        if self.stopped.is_set():
            return
        # From here on there is something to end and to delete before the next `free`.
        self.courier.dirty = True
        folder = Path(tempfile.mkdtemp(dir=self.courier.jobs))
        with socket.socket() as listening:
            listening.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if not self.bind(listening):
                return
            listening.listen(16)
            self.address = listening.getsockname()[:2]
            process = self.courier.walls.start(program, folder, listening, self.kind)
        # Closed here, so that a program that ended refuses a call instead of keeping it.
        self.token = process.token
        self.started = True
        mark = self.mark(process)
        if not mark:
            self.stop("program")
        elif self.begin(package, mark):
            self.serve(process)

    def bind(self, listening: socket.socket) -> bool:
        """Takes the program's port, waiting a while for whatever still has it."""
        spent = self.clock(settings.PORT_WAIT)
        while not self.over():
            try:
                listening.bind(self.courier.local)
                return True
            except OSError as error:
                if error.errno != errno.EADDRINUSE:
                    raise
            if spent():
                log("port_busy")
                self.short = "port"
                self.stop("busy")
            else:
                self.courier.sweep()  # An earlier program of ours may still be ending.
                self.courier.link.sleep(1)
        return False

    def mark(self, process: Process) -> str:
        """The program's own mark, from the first answer it gives."""
        spent = self.clock(settings.PROGRAM_START)

        def late() -> bool:
            return spent() or self.over()

        status = Call("0" * 16, "GET", "/status", "", 0)
        answer = self.courier.calls / "status"
        while process.poll() is None and not late():
            said = forward(self.address, self.token, status, None, answer, late)
            if said.status == 200:
                named = {name.lower(): value for name, value in said.headers.items()}
                mark = named.get("x-hone-program", "")
                return mark if MARK.fullmatch(mark) else ""
            self.link.sleep(1)
        return ""

    def begin(self, package: str, mark: str) -> bool:
        body = packed(
            {"protocol": 3, "asks": 1, "package": package, "program": mark, "walls": True}
        )
        reply = self.send("POST", "begin", sent_json(self.secret, body), body)
        until = parsed(reply.data).get("until")
        if reply.status != 200 or type(until) is not int:
            self.refused(reply.status, reply.headers)
            return False
        self.until = until / 1000
        return True

    def serve(self, process: Process) -> None:
        with ThreadPoolExecutor(settings.IN_HAND) as pool:
            try:
                while not self.stopped.is_set():
                    if process.poll() is not None:
                        self.stop("program")
                    elif self.courier.now() >= self.until:
                        self.stop(None)
                    else:
                        for call in self.next_calls():
                            pool.submit(self.answer, call)
            except BaseException as error:
                # The workers are waited for below, so they are told first.
                if isinstance(error, KeyboardInterrupt):
                    self.stop("stopped")
                elif isinstance(error, Gone):
                    self.stop(None)
                else:
                    self.fault("job_failed", error)
                raise

    def next_calls(self) -> list[Call]:
        """Asks which calls wait. The app holds the question while none does."""
        asked = self.courier.now()
        have = ",".join(list(self.have))
        state = "working" if self.running.is_set() else "paused"
        headers = {**bearer(self.secret), "X-State": state}
        reply = self.send("GET", f"calls?have={have}", headers)
        if reply.status == 204:
            if self.courier.now() - asked < 1:
                self.link.sleep(1)
            return []
        said = parsed(reply.data)
        calls, drop = said.get("calls"), said.get("drop")
        if reply.status != 200 or not isinstance(calls, list) or not isinstance(drop, list):
            self.refused(reply.status, reply.headers)
            return []
        for name in drop:
            self.have.pop(str(name), None)
        found = []
        for about in calls:
            name = about.get("id") if isinstance(about, dict) else None
            if not isinstance(name, str) or not ID.fullmatch(name):
                self.refused(reply.status, reply.headers)
                return []
            if name in self.seen or len(self.have) >= settings.IN_HAND:
                continue
            self.seen.add(name)
            self.have[name] = None
            # One the program may not be asked is answered as unanswered.
            found.append(call_of(about) or Call(name, "", "", "", 0))
        return found

    def answer(self, call: Call) -> None:
        body = self.courier.calls / f"{call.id}.body"
        answer = self.courier.calls / f"{call.id}.answer"

        def dropped() -> bool:
            """Nobody waits for it: what runs for it ends, and its place is free."""
            return self.over() or call.id not in self.have

        try:
            source = None
            if call.method and call.length:
                source = self.body(call, body, dropped)
                if not source:
                    return
            while not self.running.wait(settings.TICK):
                if dropped():
                    return
            if dropped():
                return
            if call.path == "/run" and source:
                self.film = film_seconds(source.read_bytes())
            said = Said()
            if call.method:
                spent = self.clock(settings.PROGRAM_TIMEOUT)
                said = forward(
                    self.address,
                    self.token,
                    call,
                    source,
                    answer,
                    lambda: dropped() or spent(),
                )
            else:
                log("call_refused")
            if call.path.startswith("/give/") and said.status in (409, 413, 507):
                # No room here, or a piece we should not have sent: the store is told that
                # the job was cut, and not that the film failed.
                log("give_refused", said.status)
                if said.status == 507:
                    self.short = self.short or "disk"
                self.stop("busy" if said.status == 507 else "stopped")
            elif not dropped():
                self.upload(call.id, said, answer, dropped)
        except Gone:
            pass
        except Full:
            log("disk_full")
            self.short = "disk"
            self.stop("busy")
        except Exception as error:  # noqa: BLE001 - a worker thread must not lose a fault
            self.fault("call_failed", error)
        finally:
            self.have.pop(call.id, None)
            body.unlink(missing_ok=True)
            answer.unlink(missing_ok=True)

    def body(
        self, call: Call, path: Path, dropped: Callable[[], bool] | None = None
    ) -> Path | None:
        """The bytes to put in: a kept copy by hash, else from the app."""
        # What is handed to the program as a file is large and used once: it is not kept.
        once = call.path.startswith("/give/")
        kept = self.courier.weights / call.sha if call.sha and not once else None
        if kept and kept.is_file():
            if kept.stat().st_size == call.length and digest(kept) == call.sha:
                os.utime(kept)
                return kept
            kept.unlink(missing_ok=True)
        tries = 0
        while True:
            try:
                reply = self.send(
                    "GET",
                    f"calls/{call.id}",
                    bearer(self.secret),
                    limit=settings.MAX_PUT,
                    sink=path,
                    give_up=lambda _: (dropped or self.over)(),
                    over=dropped,
                )
            except Refused:
                self.refused(413)
                return None
            if reply.status == 409:
                return None
            if reply.status != 200:
                self.refused(reply.status, reply.headers)
                return None
            if reply.size == call.length and (not call.sha or digest(path) == call.sha):
                break
            log("body_wrong")
            if (dropped or self.over)():
                return None
            self.nap(wait_for(tries))
            tries += 1
        if not kept:
            return path
        path.replace(kept)
        self.prune_weights()
        return kept

    def prune_weights(self) -> None:
        kept = sorted(self.courier.weights.iterdir(), key=lambda file: file.stat().st_mtime)
        for old in kept[: -settings.WEIGHTS_KEPT]:
            old.unlink(missing_ok=True)

    def upload(
        self, name: str, said: Said, answer: Path, dropped: Callable[[], bool] | None = None
    ) -> None:
        """The answer in pieces, every one with the same count, status, type and headers."""
        of = max(1, -(-said.size // settings.PIECE))
        same = {
            "X-Status": str(said.status),
            **({"Content-Type": said.type} if said.type else {}),
            **said.headers,
        }
        for k in range(1, of + 1):
            offset = (k - 1) * settings.PIECE
            size = min(settings.PIECE, said.size - offset)
            body = slice_of(answer, offset, size) if size else b""
            reply = self.piece(name, k, of, same, body, size, dropped)
            # 409: the app dropped the call, or holds this piece already with other content.
            if reply.status == 409:
                return
            # The door will never take it. The app is told that there is no answer, once.
            if reply.status in (400, 413) and said.status != 599:
                log("answer_refused", reply.status)
                self.upload(name, Said(), answer, dropped)
                return
            if reply.status != 204:
                self.refused(reply.status, reply.headers)
                return

    def piece(
        self,
        name: str,
        k: int,
        of: int,
        said: dict[str, str],
        body: Body,
        size: int,
        dropped: Callable[[], bool] | None = None,
    ) -> Reply:
        return self.send(
            "PUT",
            f"calls/{name}?piece={k}&of={of}",
            {**bearer(self.secret), **said, "Content-Length": str(size)},
            body,
            give_up=lambda _: (dropped or self.over)(),
            over=dropped,
        )

    def tell_end(self) -> None:
        if not self.why:
            return
        body = packed({"why": self.why})

        asked = self.courier.now()
        tries_left = 1 if self.spare else settings.END_TRIES
        end = min(self.until, asked + settings.END_WAIT) if self.spare else self.until

        def late() -> bool:
            return self.courier.now() >= end

        with suppress(Gone):
            self.send(
                "POST",
                "end",
                sent_json(self.secret, body),
                body,
                give_up=lambda tries: tries >= tries_left or late(),
                over=late,
            )
