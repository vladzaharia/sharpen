"""Private HTTP boundary. No request logging, multipart parsing or URL fetching."""

from __future__ import annotations

import hmac
import json
import re
import shutil
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BufferedIOBase
from pathlib import Path
from threading import Lock, Thread

from reviewer.contract import Record
from vision.media import MAX_BYTES

from .cache import CACHE_BYTES
from .contract import NAME, JobError, decode
from .job import execute


class Server(ThreadingHTTPServer):
    daemon_threads = False

    def __init__(self, address: tuple[str, int], token: str, root: Path):
        if not token or not token.isascii() or not token.isprintable() or " " in token:
            raise ValueError("missing_run_token")
        self.authorization = b"Bearer " + token.encode("ascii")
        self.root = root.resolve()
        (self.root / "raw").mkdir(mode=0o700)
        self.lock = Lock()
        self.status: Record = {"state": "empty"}
        self.worker: Thread | None = None
        self.slots: set[str] = set()
        self.staging = self.size = 0
        super().__init__(address, Handler)

    def handle_error(self, request: object, client_address: object) -> None:
        # socketserver's default exception printer includes request details.
        pass

    def server_close(self) -> None:
        super().server_close()
        if self.worker:
            self.worker.join()

    def put(self, name: str, size: int, body: BufferedIOBase) -> int:
        with self.lock:
            if (
                self.worker
                or name in self.slots
                or "cache" in self.slots
                or (name == "cache" and self.slots)
            ):
                return 409
            if self.size + size > (CACHE_BYTES if name == "cache" else MAX_BYTES):
                return 413
            self.staging += 1
            self.size += size
            self.slots.add(name)
        path = self.root / "raw" / name
        done = False
        try:
            remaining = size
            with path.open("xb") as file:
                while remaining:
                    chunk = body.read(min(remaining, 256 * 1024))
                    if not chunk:
                        return 400
                    file.write(chunk)
                    remaining -= len(chunk)
            done = True
            return 204
        except OSError:
            return 400
        finally:
            with self.lock:
                self.staging -= 1
                if not done:
                    path.unlink(missing_ok=True)
                    self.size -= size
                    self.slots.remove(name)

    def start(self, job: Record) -> int:
        def process() -> None:
            result = execute(self.root, job)
            with self.lock:
                self.status = result

        with self.lock:
            if self.staging:
                return 409
            if self.worker is None:
                self.status = {"state": "running"}
                self.worker = Thread(target=process)
                self.worker.start()
            return 202


class Handler(BaseHTTPRequestHandler):
    server: Server
    timeout = 60
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:
        pass

    def send_error(self, code: int, message: str | None = None, explain: str | None = None) -> None:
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
        self.send_header("Connection", "close")
        self.end_headers()

    def _reply(self, code: int, data: Record | None = None) -> None:
        body = json.dumps(data, allow_nan=False, separators=(",", ":")).encode() if data else b""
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

    def do_PUT(self) -> None:
        if self.path == "/cache":
            name = "cache"
        elif match := re.fullmatch(r"/input/([0-9]|1[01])", self.path):
            name = match[1]
        else:
            self._reply(404)
            return
        if size := self._length():
            self._reply(self.server.put(name, size, self.rfile))

    def do_POST(self) -> None:
        if self.path != "/run":
            self._reply(404)
            return
        size = self._length()
        if not size:
            return
        if size > 65536:
            self._reply(413)
            return
        body = self.rfile.read(size)
        try:
            job = decode(body)
        except JobError:
            self._reply(400)
            return
        self._reply(self.server.start(job) if len(body) == size else 400)

    def do_GET(self) -> None:
        with self.server.lock:
            status = self.server.status
        if self.path == "/status":
            self._reply(200, status)
            return
        key = self.path.removeprefix("/clip/")
        if self.path == "/cache" and status.get("cache"):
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
        with path.open("rb") as file:
            self._headers(200, path.stat().st_size, mime)
            shutil.copyfileobj(file, self.wfile, 256 * 1024)
