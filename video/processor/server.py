"""Private HTTP boundary. No request logging, multipart parsing or URL fetching."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import struct
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BufferedIOBase
from pathlib import Path
from socket import socket
from socketserver import BaseServer
from threading import Condition, Lock, Thread
from time import monotonic

from livebarn import Quote
from reviewer.contract import Record
from vision import detection
from vision.media import MAX_BYTES, VisionError
from vision.record.form import MAX_MINUTES

from . import weights
from .asks import ANSWER_BYTES, Asks
from .bodies import BodiesJob
from .cache import CACHE_BYTES
from .contract import (
    MAX_PIECES,
    NAME,
    ORDER_BYTES,
    WHOLE_BYTES,
    WHOLE_PIECES,
    JobError,
    bodies_order,
    decode,
    given,
    require,
)
from .count import CountJob
from .evidence import listed
from .game_record import record_path
from .job import execute
from .media import Halves
from .pieces import Film, blocks
from .saving import SaveJob

RECORDING_TIMEOUT = 180
PROGRAM = "X-Hone-Program"
_HERE = ("127.0.0.1", "::1")  # A whole film is taken from this machine alone.


def _claim(descriptor: int, at: int, size: int) -> None:
    """Takes the disk for `size` bytes from `at`, the file's end, now, or raises OSError."""
    if hasattr(os, "posix_fallocate"):
        os.posix_fallocate(descriptor, at, size)
        return
    import fcntl  # A Mac: all of it or nothing, from the end of the file.

    store = struct.pack("IiqqQ", 4, 3, 0, size, 0)  # fstore_t: ALLOCATEALL, PEOFPOSMODE
    fcntl.fcntl(descriptor, getattr(fcntl, "F_PREALLOCATE", 42), store)


class Whole:
    """A film handed over in pieces at `/give`. Nothing of its place comes from the message.

    Its size is known with its last piece: the disk is claimed piece by piece, each before
    it comes.
    """

    def __init__(self, path: Path, file: int, sha: str) -> None:
        self.path, self.file, self.sha = path, file, sha
        self.have = 0  # Bytes here from the start on, without a gap.
        self.done = False  # All of it is here, and its SHA-256 is the one said.
        self.failed = False
        path.touch()

    def put(self, at: int, size: int, last: bool, body: BufferedIOBase) -> int:
        end = at + size
        if self.done:  # Sent again: the answer was lost.
            if end > self.have or (last and end != self.have):
                return 409
            _drain(body, size)
            return 204
        if at > self.have:
            return 409
        if last and end < self.have:
            return self._fail()
        try:
            with self.path.open("r+b") as file:
                if end > self.have:
                    try:
                        _claim(file.fileno(), self.have, end - self.have)
                    except OSError:
                        return 507
                file.seek(at)
                remaining = size
                while remaining:
                    chunk = body.read(min(remaining, 256 * 1024))
                    if not chunk:
                        return 400
                    file.write(chunk)
                    remaining -= len(chunk)
            self.have = max(self.have, end)
            if last:
                with self.path.open("rb") as file:
                    if hashlib.file_digest(file, "sha256").hexdigest() != self.sha:
                        return self._fail()
                self.done = True
        except OSError:
            return 400
        return 204

    def _fail(self) -> int:
        self.failed = True
        self.path.unlink(missing_ok=True)
        return 400


def _drain(body: BufferedIOBase, size: int) -> None:
    while size and (chunk := body.read(min(size, 256 * 1024))):
        size -= len(chunk)


class Server(ThreadingHTTPServer):
    daemon_threads = False

    def __init__(self, address: tuple[str, int] | socket, token: str, root: Path):
        if not token or not token.isascii() or not token.isprintable() or " " in token:
            raise ValueError("missing_run_token")
        self.authorization = b"Bearer " + token.encode("ascii")
        self.root = root.resolve()
        (self.root / "raw").mkdir(mode=0o700)
        self.lock = Condition()
        # Signal support for a single OpenAI allowance before any film is staged.
        # cheapFirst: the reader of every clip is asked with the checks, so an
        # app from before, which does not know the word, keeps its own order.
        # saved: this image takes a job's recording from the store's pieces.
        # passOver: a job may ask for a review that outlasts a failed question.
        # again: a job may ask for a stored replay to be read again.
        # sheets: a job may bring the numbers both teams dressed.
        # rink: a job may bring its sheet's kept map, and hands out the one it drew.
        self.status: Record = {
            "state": "empty",
            "protocol": 3,
            "asks": 1,
            "fetch": 1,
            "cheapFirst": True,
            "passOver": True,
            "saved": True,
            "again": True,
            "sheets": True,
            "rink": True,
        }
        # In every answer: another one means that this program began anew and holds nothing.
        self.program = secrets.token_hex(8)
        self.asks = Asks(self.lock)
        self.worker: Thread | None = None
        self._closing = False
        self._key: str | None = None
        self._allow: bool | None = None
        self._deadline = 0.0
        self.slots: dict[str, tuple[str | None, int]] = {}
        self.staging: set[str] = set()
        self.size = 0
        self.bodies = BodiesJob(self)
        self.saving = SaveJob(self)
        self.counting = CountJob(self)
        # The film of a job that is handed it half hour by half hour, and does not fetch it.
        self.film: Film | None = None
        self.halves: Halves | None = None
        # The pieces of the whole film of a job that reads a saved one, by their number.
        # They come before its order.
        self.given: dict[int, Whole] = {}
        self.giving = Lock()
        # A caller that sends neither `fetch` nor `film` takes the replay only whole.
        self._grows = False
        # The caller of a job that stands by has said to go on.
        self._go = False
        if isinstance(address, socket):  # Already listening: behind walls none can be opened.
            BaseServer.__init__(self, address.getsockname(), Handler)
            self.socket = address
        else:
            super().__init__(address, Handler)

    @property
    def closing(self) -> bool:
        return self._closing

    def handle_error(self, request: object, client_address: object) -> None:
        # socketserver's default exception printer includes request details.
        pass

    def server_close(self) -> None:
        with self.lock:
            self._closing = True
            self.asks.close()
            self.lock.notify_all()
        if self.film:
            self.film.fail(VisionError("incomplete"))
        if self.halves:
            self.halves.stop(VisionError("incomplete"))
        super().server_close()
        if self.worker:
            self.worker.join()

    def request_recording(self, quote: Quote) -> bool:
        key = secrets.token_urlsafe(32)
        pending = {
            "state": "recording",
            "venue": str(quote.venue_id),
            "surface": str(quote.surface_id),
            "view": quote.view,
            "blocks": [block.start_ms // 1000 for block in quote.blocks],
            "key": key,
        }
        with self.lock:
            if self._closing or self._key is not None:
                return False
            self._key = key
            self._deadline = monotonic() + RECORDING_TIMEOUT
            self.status = pending
            self.lock.notify_all()
            # Waiting releases the lock for status reads and the runner's decision.
            self.lock.wait_for(
                lambda: self._allow is not None or self._closing, timeout=RECORDING_TIMEOUT
            )
            if self._allow is None:
                # Retire the unanswered key before the job starts deleting its inputs.
                self._key = None
                self.status = {"state": "running"}
            return self._allow is True

    def authorize(self, body: Record) -> int:
        key, allow = body.get("key"), body.get("allow")
        if set(body) != {"key", "allow"} or not isinstance(key, str) or type(allow) is not bool:
            return 400
        with self.lock:
            if (
                self._key is None
                or not key.isascii()
                or not hmac.compare_digest(key, self._key)
            ):
                return 409
            # Keep the receipt through completion in case the first response was lost.
            if self._allow is not None:
                return 204 if self._allow is allow else 409
            if self._closing or monotonic() >= self._deadline:
                return 409
            self._allow = allow
            self.status = {"state": "running"}
            self.lock.notify_all()
            return 204

    def buying(self, **said: object) -> None:
        with self.lock:
            self._running(**said)

    def downloaded(self, downloads: int) -> None:
        with self.lock:
            done = {"fetching": False} if "fetching" in self.status else {}
            self._running(downloads=downloads, **done)

    def master_ready(self, index: Record, downloads: int, **more: object) -> None:
        if index.get("more") and not self._grows:
            return
        with self.lock:
            self._running(downloads=downloads, master=index, **more)

    def _running(self, **more: object) -> None:
        # The download and the replay report side by side: neither drops the other's.
        old = self.status if self.status.get("state") == "running" else {}
        self.status = {**old, "state": "running", **more}

    def read(self) -> int:
        with self.lock:
            if self.worker is None or self._closing:
                return 409
            self._go = True
            self.lock.notify_all()
            return 204

    def wake(self) -> None:
        with self.lock:
            self.lock.notify_all()

    def stand_by(self, failed: Callable[[], bool], seconds: float) -> bool:
        with self.lock:
            self.lock.wait_for(lambda: self._go or self._closing or failed(), seconds)
            return self._go

    def put(
        self, name: str, size: int, body: BufferedIOBase, object_id: str | None = None
    ) -> int:
        if object_id is not None and not re.fullmatch(r"[0-9a-f]{64}", object_id):
            return 400
        with self.lock:
            if self._closing or self.worker or name in self.staging:
                return 409
            retry = name in self.slots
            if retry:
                if object_id is None or self.slots[name] != (object_id, size):
                    return 409
            else:
                if "cache" in self.slots or (name == "cache" and self.slots):
                    return 409
                if object_id and any(key == object_id for key, _ in self.slots.values()):
                    return 409
                if self.size + size > (CACHE_BYTES if name == "cache" else MAX_BYTES):
                    return 413
                self.slots[name] = (object_id, size)
                self.size += size
            # Reserve through close, even for read-only comparisons. A job consumes its inputs.
            self.staging.add(name)
        path = self.root / "raw" / name
        created = False
        done = False
        try:
            remaining = size
            matches = True
            with path.open("rb" if retry else "xb") as file:
                created = not retry
                while remaining:
                    chunk = body.read(min(remaining, 256 * 1024))
                    if not chunk:
                        return 400
                    if retry:
                        # Consume the entire PUT even if the first chunk differs.
                        if file.read(len(chunk)) != chunk:
                            matches = False
                    else:
                        file.write(chunk)
                    remaining -= len(chunk)
                if retry and (not matches or file.read(1)):
                    return 409
            done = True
            return 204
        except OSError:
            return 400
        finally:
            with self.lock:
                self.staging.remove(name)
                if not retry and not done:
                    if created:
                        path.unlink(missing_ok=True)
                    self.size -= size
                    del self.slots[name]

    def give(
        self, file: int, sha: str, at: int, size: int, last: bool, body: BufferedIOBase
    ) -> int:
        with self.giving:
            with self.lock:
                if self._closing or self.worker:
                    return 409
            others = sum(film.have for n, film in self.given.items() if n != file)
            if others + at + size > WHOLE_BYTES:
                return 413
            film = self.given.get(file)
            if film is None and len(self.given) >= WHOLE_PIECES:
                return 413
            if film is None or film.failed:
                path = self.root / "raw" / (f"whole-{file}" if file else "whole")
                film = self.given[file] = Whole(path, file, sha)
            if film.sha != sha:
                return 409
            return film.put(at, size, last, body)

    def whole(self, file: int) -> Path:
        film = self.given.get(file)
        require(film and film.done, "invalid_input")
        assert film is not None
        return film.path

    def put_weight(
        self, digest: str, size: int, body: BufferedIOBase, name: str, file: str, of: str
    ) -> tuple[int, str | None]:
        # Never part of `staging`: a model still on its way must not refuse a paid job.
        with self.lock:
            if self._closing or self.worker:
                return 409, None
        return weights.take(self.root, body, size, digest, name, file, of)

    def start(self, job: Record) -> int:
        fetch, film = job.pop("fetch", None), job.pop("film", None)
        found = None if film is None else blocks(film)
        if (
            fetch not in (None, True)
            or (film is not None and found is None)
            # Both are for a team's own recording, whose replay is made from the start.
            or ((fetch or film) and not (job.get("archiveFirst") and job.get("feeds") == []))
            or ((fetch or film) and (not job.get("recording") or job.get("saved")))
            # The half hours after those brought here are bought. With all here there is
            # nothing to fetch.
            or (
                found is not None
                and (
                    type(n := job.get("downloads")) is not int
                    or len(found) > n
                    or (fetch and len(found) == n)
                )
            )
        ):
            return 400
        if (whole := job.get("whole")) is not None:
            for piece in whole if isinstance(whole, list) else [None]:
                film = self.given.get(piece["file"]) if given(piece) else None
                if not (film and film.done and (piece["sha256"], piece["bytes"]) == (film.sha, film.have)):
                    return 400

        def process() -> None:
            # Newer Worker code can collect this answer after a deploy.
            result = {
                **execute(self.root, job, self, self.asks, self.halves),
                "protocol": 3,
            }
            detection.ended()
            with self.lock:
                self.status = result
                self.asks.close()
                self.lock.notify_all()

        with self.lock:
            if self.staging or self.bodies.started or self.saving.started or self.counting.started:
                return 409
            if self.worker is None:
                self.status = {"state": "running"}
                self.asks.running = True
                if found:
                    self.film = Film(found, self.root / "film")
                self._grows = bool(fetch or film)
                self.halves = Halves(self.film, fetch=bool(fetch))
                self.worker = Thread(target=process)
                self.worker.start()
            return 202


class Handler(BaseHTTPRequestHandler):
    server: Server
    timeout = 60
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:
        pass

    def send_error(
        self, code: int, message: str | None = None, explain: str | None = None
    ) -> None:
        self._reply(code)

    def handle_expect_100(self) -> bool:
        # Wait until the bearer has been checked.
        return True

    def parse_request(self) -> bool:
        if not super().parse_request():
            return False
        self.close_connection = True
        auth = self.headers.get_all("Authorization", [])
        if len(auth) != 1 or not hmac.compare_digest(
            auth[0].encode("latin1"), self.server.authorization
        ):
            self._reply(401)
            return False
        if "Transfer-Encoding" in self.headers:
            self._reply(400)
            return False
        if self.headers.get("Expect", "").lower() == "100-continue":
            self.send_response_only(100)
            self.end_headers()
        return True

    def _headers(self, code: int, size: int, mime: str) -> None:
        self.send_response_only(code)
        if code != 204:
            self.send_header("Content-Length", str(size))
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header(PROGRAM, self.server.program)
        self.send_header("Connection", "close")
        self.end_headers()

    def _reply(self, code: int, data: Record | None = None) -> None:
        body = (
            json.dumps(data, allow_nan=False, separators=(",", ":")).encode() if data else b""
        )
        self._headers(code, len(body), "application/json")
        if body:
            self.wfile.write(body)

    def _length(self) -> int:
        headers = self.headers.get_all("Content-Length", [])
        if not headers:
            self._reply(411)
        elif len(headers) != 1 or not re.fullmatch(r"[1-9][0-9]{0,11}", headers[0]):
            self._reply(400)
        else:
            return int(headers[0])
        return 0

    def _give(self, file: int) -> None:
        if self.client_address[0] not in _HERE:
            self._reply(403)
            return
        at = self.headers.get_all("X-Hone-At", [])
        last = self.headers.get_all("X-Hone-Last", [])
        sha = self.headers.get_all("X-Hone-Object", [])
        if not (
            len(at) == 1
            and re.fullmatch(r"0|[1-9][0-9]{0,10}", at[0])
            and last in ([], ["1"])
            and len(sha) == 1
            and re.fullmatch(r"[0-9a-f]{64}", sha[0])
        ):
            self._reply(400)
        elif size := self._length():
            put = self.server.give(file, sha[0], int(at[0]), size, bool(last), self.rfile)
            self._reply(put)

    def do_PUT(self) -> None:
        if film := re.fullmatch(r"/give/(0|[1-9][0-9]{0,2})", self.path):
            self._give(int(film[1]))
            return
        if weight := re.fullmatch(r"/weights/([0-9a-f]{64})", self.path):
            name = self.headers.get("X-Hone-Part", "")
            file = self.headers.get("X-Hone-File", "")
            of = self.headers.get("X-Hone-Of", "")  # A form: the hash of its network.
            if size := self._length():
                code, why = self.server.put_weight(weight[1], size, self.rfile, name, file, of)
                self._reply(code, {"error": why} if why else None)
            return
        if held := re.fullmatch(r"/count/set/([0-9a-f]{64})", self.path):
            if size := self._length():
                code, why = self.server.counting.put_set(held[1], size, self.rfile)
                self._reply(code, {"error": why} if why else None)
            return
        if record := re.fullmatch(r"/record/(paths|places)/(0|[1-9][0-9]{0,2})", self.path):
            part, n = record[1], int(record[2])
            if n >= (MAX_MINUTES if part == "places" else 1):
                self._reply(404)
            elif size := self._length():
                self._reply(self.server.bodies.put_record(part, n, size, self.rfile))
            return
        if piece := re.fullmatch(r"/(map|film)/(0|[1-9][0-9]{0,3})", self.path):
            if size := self._length():
                film = self.server.film
                if piece[1] == "film" and film:
                    self._reply(film.put(int(piece[2]), self.headers, size, self.rfile))
                    return
                jobs = self.server.bodies
                put = jobs.put_map if piece[1] == "map" else jobs.put_film
                self._reply(put(int(piece[2]), size, self.rfile))
            return
        if self.path == "/cache":
            name = "cache"
        elif (match := re.fullmatch(r"/input/(0|[1-9][0-9]{0,3})", self.path)) and (
            int(match[1]) < MAX_PIECES
        ):
            name = match[1]
        else:
            self._reply(404)
            return
        objects = self.headers.get_all("X-Hone-Object", [])
        # A folded line can hide an object header inside another field and look like a legacy PUT.
        if (
            self.headers.defects
            or len(objects) > 1
            or any("\r" in v or "\n" in v for _, v in self.headers.raw_items())
        ):
            self._reply(400)
            return
        if size := self._length():
            self._reply(
                self.server.put(name, size, self.rfile, objects[0] if objects else None)
            )

    def do_POST(self) -> None:
        limits = {
            "/run": 65536,
            "/authorize": 512,
            "/answer": ANSWER_BYTES,
            "/read": 64,
            "/bodies": ORDER_BYTES,
            "/save": 65536,
            "/save/word": 512,
            "/count": 512,
        }
        if self.path not in limits:
            self._reply(404)
            return
        size = self._length()
        if not size:
            return
        if size > limits[self.path]:
            self._reply(413)
            return
        body = self.rfile.read(size)
        try:
            data = decode(body)
        except JobError:
            self._reply(400)
            return
        if len(body) != size:
            self._reply(400)
        elif self.path == "/authorize":
            self._reply(self.server.authorize(data))
        elif self.path == "/read":
            self._reply(self.server.read() if data == {} else 400)
        elif self.path == "/answer":
            self._reply(self.server.asks.answer(data))
        elif self.path == "/save":
            self._reply(self.server.saving.start(data))
        elif self.path == "/save/word":
            self._reply(self.server.saving.word(data))
        elif self.path == "/count":
            code, why = self.server.counting.start(data)
            self._reply(code, {"error": why} if why else None)
        elif self.path == "/bodies":
            try:
                order = bodies_order(data)
            except JobError:
                self._reply(400)
                return
            self._reply(self.server.bodies.start(order))
        else:
            self._reply(self.server.start(data))

    def do_GET(self) -> None:
        if reader := re.fullmatch(r"/ask\?by=([0-9a-f-]{36})", self.path):
            code, question = self.server.asks.take(reader[1])
            self._headers(code, len(question), "application/octet-stream")
            self.wfile.write(question)
            return
        with self.server.lock:
            status = self.server.status
        if self.path == "/status":
            film = self.server.film
            if film and status["state"] == "running":
                status = {**status, "film": {"have": film.have}}
            self._reply(200, status)
            return
        if self.server.saving.started:
            self.server.saving.give(self)
            return
        if self.server.bodies.started:
            self._body_file()
            return
        if self.path.startswith("/made/"):
            name = self.path.removeprefix("/made/")
            if any(made["name"] == name for made in status.get("files", [])):
                self._send(self.server.root / "out" / "made" / name, "application/octet-stream")
            else:
                self._reply(404)
            return
        key = self.path.removeprefix("/clip/")
        replay = re.fullmatch(r"/replay/(0|[1-9][0-9]{0,3})\.(mp4|json)", self.path)
        record = re.fullmatch(r"/record/([a-z]{1,16})/(0|[1-9][0-9]{0,3})", self.path)
        if record:
            name = record_path(status, record[1], int(record[2]))
            if name is None:
                self._reply(404)
                return
            path = self.server.root / "out" / "replay" / "record" / name
            mime = "application/gzip"
        elif replay:
            meta = status.get("replay") or status.get("master", {})
            motion = replay[2] == "json"
            if (
                (status.get("state") not in ("complete", "failed") and "master" not in status)
                or int(replay[1]) >= len(meta.get("parts", []))
                or (
                    motion
                    and (not meta.get("lens") or meta["parts"][int(replay[1])].get("plain"))
                )
            ):
                self._reply(404)
                return
            path = self.server.root / "out" / "replay" / f"{replay[1]}.{replay[2]}"
            mime = "application/json" if motion else "video/mp4"
        elif self.path == "/stills/replay" and status.get("stills"):
            path = self.server.root / "out" / "stills" / "replay"
            mime = "application/octet-stream"
        elif (
            self.path.startswith("/stills/")
            and NAME.fullmatch(pictured := self.path.removeprefix("/stills/"))
            and any(
                clip["id"] == pictured and clip.get("stills") for clip in status.get("clips", [])
            )
        ):
            path = self.server.root / "out" / "stills" / "clip" / pictured
            mime = "application/octet-stream"
        elif self.path.startswith("/evidence/") and listed(
            status, name := self.path.removeprefix("/evidence/")
        ):
            path = self.server.root / "out" / "evidence" / name
            mime = "application/json"
        elif self.path == "/cache" and status.get("cache"):
            path = self.server.root / "packet"
            mime = "application/zip"
        elif (
            self.path.startswith("/clip/")
            and NAME.fullmatch(key)
            and any(clip["id"] == key for clip in status.get("clips", []))
        ):
            path = self.server.root / "out" / key
            mime = "video/mp4"
        else:
            self._reply(404)
            return
        self._send(path, mime)

    def _send(self, path: Path, mime: str) -> None:
        with path.open("rb") as file:
            self._headers(200, path.stat().st_size, mime)
            shutil.copyfileobj(file, self.wfile, 256 * 1024)

    def _body_file(self) -> None:
        match = re.fullmatch(r"/record/body/(0|[1-9][0-9]{0,2})", self.path)
        data = self.server.bodies.files.get(int(match[1])) if match else None
        if data is None:
            self._reply(404)
            return
        self._headers(200, len(data), "application/gzip")
        self.wfile.write(data)
