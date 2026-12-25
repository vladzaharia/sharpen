"""The page's server. This Mac only, one random code a start, and nothing addressed by path.

Another site open in the same browser can reach a local port, so the host is checked on every request,
the origin on every write, and the code on all of them. No answer may be read from another origin.
"""

from __future__ import annotations

import hmac
import json
import secrets
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import tasks
from .store import Store
from .tasks import Refused

HOST = "127.0.0.1"
_BODY = 64 * 1024
_PAGE = Path(__file__).with_name("page.html")


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, store: Store, port: int) -> None:
        super().__init__((HOST, port), Handler)
        self.store = store
        self.code = secrets.token_urlsafe(24)
        self.host = f"{HOST}:{self.server_port}"

    @property
    def link(self) -> str:
        return f"http://{self.host}/?code={self.code}"


class Handler(BaseHTTPRequestHandler):
    server: Server
    protocol_version = "HTTP/1.1"
    server_version = "label"
    sys_version = ""
    timeout = 30

    def log_message(self, format: str, *args: object) -> None:
        """Nothing: a request line holds the code."""

    def _send(
        self, status: HTTPStatus, body: bytes, kind: str, policy: str = "default-src 'none'"
    ) -> None:
        self.send_response(status)
        for name, value in (
            ("Content-Type", kind),
            ("Content-Length", str(len(body))),
            (
                "Content-Security-Policy",
                f"{policy}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            ),
            ("Cross-Origin-Resource-Policy", "same-origin"),
            ("Cross-Origin-Opener-Policy", "same-origin"),
            ("Referrer-Policy", "no-referrer"),
            ("X-Content-Type-Options", "nosniff"),
            ("Cache-Control", "no-store"),
        ):
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, value: object, status: HTTPStatus = HTTPStatus.OK) -> None:
        self._send(status, json.dumps(value).encode(), "application/json")

    def _refuse(self, status: HTTPStatus) -> None:
        self.close_connection = True
        self._json({"error": status.phrase}, status)

    def _allowed(self, code: str) -> bool:
        hosts = self.headers.get_all("Host") or []
        return hosts == [self.server.host] and hmac.compare_digest(
            code.encode(), self.server.code.encode()
        )

    def do_GET(self) -> None:
        url = urlsplit(self.path)
        asked = parse_qs(url.query)

        def one(name: str) -> str:
            return asked.get(name, [""])[0]

        # A browser cannot send a header with the first page, so there the code is in the link.
        code = one("code") if url.path == "/" else self.headers.get("X-Code", "")
        if not self._allowed(code):
            return self._refuse(HTTPStatus.FORBIDDEN)
        store = self.server.store
        try:
            if url.path == "/":
                nonce = secrets.token_urlsafe(16)
                policy = f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; connect-src 'self'"
                page = _PAGE.read_text().replace("{{nonce}}", nonce)
                return self._send(HTTPStatus.OK, page.encode(), "text/html; charset=utf-8", policy)
            if url.path == "/left":
                return self._json(store.left(one("by"), one("second") == "1"))
            if url.path == "/next":
                return self._json(store.next(one("task"), one("by"), one("second") == "1"))
            if url.path == "/picture" and (picture := store.picture(one("id"))) is not None:
                return self._send(HTTPStatus.OK, picture, "image/jpeg")
        except Refused:
            return self._refuse(HTTPStatus.BAD_REQUEST)
        self._refuse(HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:
        origin = self.headers.get_all("Origin") or []
        if origin != [f"http://{self.server.host}"] or not self._allowed(
            self.headers.get("X-Code", "")
        ):
            return self._refuse(HTTPStatus.FORBIDDEN)
        length = self.headers.get("Content-Length", "")
        if not length.isascii() or not length.isdigit() or int(length) > _BODY:
            return self._refuse(HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
        store = self.server.store
        try:
            sent = json.loads(self.rfile.read(int(length)))
            if self.path == "/answer":
                got = tasks.exact(sent, {"item", "by", "seconds", "value"})
                if not isinstance(got["item"], str) or not isinstance(got["by"], str):
                    raise Refused("text")
                return self._json(
                    store.answer(got["item"], got["by"], got["seconds"], got["value"])
                )
            if self.path == "/undo":
                got = tasks.exact(sent, {"task", "by"})
                if not isinstance(got["task"], str) or not isinstance(got["by"], str):
                    raise Refused("text")
                return self._json(store.undo(got["task"], got["by"]))
        except (Refused, ValueError, RecursionError):
            return self._refuse(HTTPStatus.BAD_REQUEST)
        self._refuse(HTTPStatus.NOT_FOUND)
