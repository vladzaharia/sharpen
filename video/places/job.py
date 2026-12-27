"""One lease, from `begin` to `end`: the film program inside walls and the app's calls to it."""

from __future__ import annotations

import json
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
from .link import Body, Gone, Refused, Reply, slice_of, wait_for
from .machine import State
from .package import digest
from .relay import ID, Call, Said, call_of, forward

if TYPE_CHECKING:
    from .courier import Courier

MARK = re.compile(r"[A-Za-z0-9_-]{1,64}")


class Process(Protocol):
    token: str  # The run token the walls gave the program.

    def poll(self) -> int | None: ...


class Walls(Protocol):
    """What `places.walls` provides."""

    def start(self, program: Path, job: Path, listening: socket.socket) -> Process: ...

    def tried(self, program: Path, job: Path, key: Path | None) -> bool: ...

    def sweep(self) -> bool:
        """Ends every process of the film's user and lets the courier delete what they wrote."""
        ...

    def pause(self, on: bool) -> None: ...


class Free(Protocol):
    def state(self) -> State: ...

    def wanted(self) -> bool: ...


def log(word: str, *numbers: int) -> None:
    print(word, *(int(number) for number in numbers), file=sys.stderr, flush=True)


def packed(value: object) -> bytes:
    return json.dumps(value, separators=(",", ":")).encode()


def bearer(secret: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {secret}"}


def sent_json(secret: str, body: bytes) -> dict[str, str]:
    return {**bearer(secret), "Content-Type": "application/json", "Content-Length": str(len(body))}


def parsed(data: bytes) -> dict[str, object]:
    try:
        value = json.loads(data)
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


class Job:
    """One lease. `why` is what `end` says, or None when the app knows already."""

    def __init__(self, courier: Courier, lease: str, secret: str, until: float):
        self.courier = courier
        self.base = f"/api/film/leases/{lease}"
        self.secret = secret
        self.until = until
        self.why: str | None = None
        self.stopped = threading.Event()
        self.running = threading.Event()
        self.running.set()
        self.lock = threading.Lock()
        self.have: dict[str, None] = {}
        self.seen: set[str] = set()
        self.address = courier.local
        self.token = ""

    def stop(self, why: str | None) -> None:
        """The first reason counts. The film's processes end at once."""
        with self.lock:
            if self.stopped.is_set():
                return
            self.why = why
            self.stopped.set()
            self.running.set()
        self.courier.walls.sweep()

    def over(self, tries: int) -> bool:
        return self.stopped.is_set() or self.courier.now() >= self.until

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
    ) -> Reply:
        return self.courier.link.send(
            method,
            f"{self.base}/{door}",
            headers,
            body,
            give_up=give_up or self.over,
            limit=limit,
            sink=sink,
        )

    def refused(self, status: int) -> None:
        """An answer that leaves nothing to go on with. 404 and 410: the lease is not ours."""
        log("lease_refused", status)
        self.stop(None if status in (404, 410) else "program")

    def run(self, package: str, program: Path) -> None:
        if not self.courier.trial(program):
            self.why = "walls"
            self.stopped.set()
            return
        folder = Path(tempfile.mkdtemp(dir=self.courier.jobs))
        with socket.socket() as listening:
            listening.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listening.bind(self.courier.local)
            listening.listen(16)
            self.address = listening.getsockname()[:2]
            process = self.courier.walls.start(program, folder, listening)
        # Closed here, so that a program that ended refuses a call instead of keeping it.
        self.token = process.token
        mark = self.mark(process)
        if not mark:
            self.stop("program")
        elif self.begin(package, mark):
            self.serve(process)

    def mark(self, process: Process) -> str:
        """The program's own mark, from the first answer it gives."""
        deadline = self.courier.now() + settings.PROGRAM_START
        status = Call("0" * 16, "GET", "/status", "", 0)
        answer = self.courier.calls / "status"
        while process.poll() is None and self.courier.now() < deadline:
            said = forward(self.address, self.token, status, None, answer)
            if said.status == 200:
                named = {name.lower(): value for name, value in said.headers.items()}
                mark = named.get("x-hone-program", "")
                return mark if MARK.fullmatch(mark) else ""
            self.courier.link.sleep(1)
        return ""

    def begin(self, package: str, mark: str) -> bool:
        body = packed(
            {"protocol": 3, "asks": 1, "package": package, "program": mark, "walls": True}
        )
        reply = self.send("POST", "begin", sent_json(self.secret, body), body)
        until = parsed(reply.data).get("until")
        if reply.status != 200 or type(until) is not int:
            self.refused(reply.status)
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
                        for call in self.next_calls(self.house()):
                            pool.submit(self.answer, call)
            except BaseException as error:
                # The workers are waited for below, so they are told first.
                self.stop("stopped" if isinstance(error, KeyboardInterrupt) else None)
                raise

    def house(self) -> bool:
        """Pauses the film program while the machine is wanted for something else."""
        paused = bool(self.courier.machine and self.courier.machine.wanted())
        if paused == self.running.is_set():
            self.courier.walls.pause(paused)
            if paused:
                self.running.clear()
            else:
                self.running.set()
        return paused

    def next_calls(self, paused: bool) -> list[Call]:
        """Asks which calls wait. The app holds the question while none does."""
        asked = self.courier.now()
        have = ",".join(list(self.have))
        headers = {**bearer(self.secret), "X-State": "paused" if paused else "working"}
        reply = self.send("GET", f"calls?have={have}", headers)
        if reply.status == 204:
            if self.courier.now() - asked < 1:
                self.courier.link.sleep(1)
            return []
        said = parsed(reply.data)
        calls, drop = said.get("calls"), said.get("drop")
        if reply.status != 200 or not isinstance(calls, list) or not isinstance(drop, list):
            self.refused(reply.status)
            return []
        for name in drop:
            self.have.pop(str(name), None)
        found = []
        for about in calls:
            name = about.get("id") if isinstance(about, dict) else None
            if not isinstance(name, str) or not ID.fullmatch(name):
                self.refused(reply.status)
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
        try:
            source = None
            if call.method and call.length:
                source = self.body(call, body)
                if not source:
                    return
            self.running.wait()
            if self.stopped.is_set() or call.id not in self.have:
                return
            said = Said()
            if call.method:
                said = forward(self.address, self.token, call, source, answer)
            else:
                log("call_refused")
            self.upload(call.id, said, answer)
        except Gone:
            pass
        except Exception:  # noqa: BLE001 - a worker thread must not lose a fault
            log("call_failed")
            self.stop("program")
        finally:
            self.have.pop(call.id, None)
            body.unlink(missing_ok=True)
            answer.unlink(missing_ok=True)

    def body(self, call: Call, path: Path) -> Path | None:
        """The bytes to put in: a kept copy by hash, else from the app."""
        kept = self.courier.weights / call.sha if call.sha else None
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
                )
            except Refused:
                self.refused(413)
                return None
            if reply.status == 409:
                return None
            if reply.status != 200:
                self.refused(reply.status)
                return None
            if reply.size == call.length and (not call.sha or digest(path) == call.sha):
                break
            log("body_wrong")
            if self.over(tries):
                return None
            self.courier.link.sleep(wait_for(tries))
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

    def upload(self, name: str, said: Said, answer: Path) -> None:
        """The answer in pieces, every one with the same count, status, type and headers."""
        of = max(1, -(-said.size // settings.PIECE))
        same = {
            **bearer(self.secret),
            "X-Status": str(said.status),
            **({"Content-Type": said.type} if said.type else {}),
            **said.headers,
        }
        for k in range(1, of + 1):
            offset = (k - 1) * settings.PIECE
            size = min(settings.PIECE, said.size - offset)
            body = slice_of(answer, offset, size) if size else b""
            headers = {**same, "Content-Length": str(size)}
            reply = self.send("PUT", f"calls/{name}?piece={k}&of={of}", headers, body)
            # 409: the app dropped the call, or holds this piece already with other content.
            if reply.status == 409:
                return
            # The door will never take it. The app is told that there is no answer, once.
            if reply.status in (400, 413) and said.status != 599:
                log("answer_refused", reply.status)
                self.upload(name, Said(), answer)
                return
            if reply.status != 204:
                self.refused(reply.status)
                return

    def tell_end(self) -> None:
        if not self.why:
            return
        body = packed({"why": self.why})

        def give_up(tries: int) -> bool:
            return tries >= settings.END_TRIES or self.courier.now() >= self.until

        with suppress(Gone):
            self.send("POST", "end", sent_json(self.secret, body), body, give_up=give_up)
