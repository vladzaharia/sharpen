"""The page's server, by the label page's rules. This Mac only, one random code a start.

Another site open in the same browser can reach a local port, so the host is checked on every request,
the origin on every write, and the code on all of them. No answer may be read from another origin.
"""

from __future__ import annotations

import hmac
import json
import secrets
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from math import isfinite
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import cv2 as cv

from vision import rinks
from vision.media import Image
from vision.rinkmap import (
    LIMITS,
    MAX_MARKS,
    MIDDLE_FT,
    SPOTS,
    WORST,
    Mark,
    Rink,
    Sheet,
    survey,
)

HOST = "127.0.0.1"
_BODY = 64 * 1024
_PAGE = Path(__file__).with_name("page.html")


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, picture: Image, out: Path, port: int) -> None:
        super().__init__((HOST, port), Handler)
        self.picture = picture
        self.size = (picture.shape[1], picture.shape[0])
        self.jpeg = cv.imencode(".jpg", picture, [cv.IMWRITE_JPEG_QUALITY, 92])[1].tobytes()
        self.out = out
        self.name = f"r{secrets.token_hex(4)}"  # Says nothing about the rink.
        self.busy = threading.Lock()  # One fit at a time.
        self.code = secrets.token_urlsafe(24)
        self.host = f"{HOST}:{self.server_port}"

    @property
    def link(self) -> str:
        return f"http://{self.host}/?code={self.code}"

    def marks(self, sent: Any) -> tuple[list[Mark], str | None]:
        """What the page sent, or ValueError."""
        if set(sent) != {"marks", "bench"} or sent["bench"] not in (None, "near", "far"):
            raise ValueError("body")
        if not isinstance(sent["marks"], list) or len(sent["marks"]) > MAX_MARKS:
            raise ValueError("marks")
        marks = []
        for one in sent["marks"]:
            if set(one) != {"name", "u", "v"} or one["name"] not in SPOTS:
                raise ValueError("mark")
            for value, limit in ((one["u"], self.size[0]), (one["v"], self.size[1])):
                if type(value) not in (int, float) or not isfinite(value) or not 0 <= value < limit:
                    raise ValueError("place")
            marks.append(Mark(one["name"], float(one["u"]), float(one["v"])))
        if len({m.name for m in marks}) != len(marks):
            raise ValueError("twice")
        return marks, sent["bench"]

    def fit(self, marks: list[Mark], bench: str | None) -> Rink | None:
        """None while there are too few marks, or too few in one part."""
        with self.busy:
            try:
                return survey(self.name, marks, self.size, self.picture, bench=bench)
            except ValueError:
                return None

    def save(self, rink: Rink) -> dict[str, Any]:
        self.out.mkdir(parents=True, exist_ok=True)
        (self.out / f"{rink.sheet_id}.json").write_text(rinks.text(rink))
        # Two maps of one rink give nothing, and real paint may not be found again.
        with self.busy:
            known = rinks.find(self.picture) is not None
            found = rinks.find(self.picture, [rink]) is not None
        return {"saved": f"{rink.sheet_id}.json", "known": known, "found": found}


def judged(rink: Rink) -> dict[str, Any]:
    """The errors, and which marks to click again."""
    each = {m.name: m.error_ft for m in rink.marks}
    part = {name: "middle" if abs(SPOTS[name](Sheet())[0]) < MIDDLE_FT else "ends" for name in each}
    bad = [n for n, e in each.items() if e is not None and e > WORST * LIMITS[part[n]]]
    if rink.refused is not None:
        kind, _, rest = rink.refused.partition(": ")
        # "middle off" and "ends off" name no mark: the worst one of that part.
        among = [n for n in each if part[n] == kind.split()[0]] or list(each)
        worst = rest if kind == "click again" else max(among, key=lambda n: each[n] or 0)
        bad = [worst, *(n for n in bad if n != worst)]
    return {"go": rink.go, "errors": rink.errors, "each": each, "bad": bad}


class Handler(BaseHTTPRequestHandler):
    server: Server
    protocol_version = "HTTP/1.1"
    server_version = "rink"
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
        # A browser cannot send a header with the first page, so there the code is in the link.
        code = (
            parse_qs(url.query).get("code", [""])[0]
            if url.path == "/"
            else self.headers.get("X-Code", "")
        )
        if not self._allowed(code):
            return self._refuse(HTTPStatus.FORBIDDEN)
        if url.path == "/":
            nonce = secrets.token_urlsafe(16)
            policy = f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; connect-src 'self'"
            page = _PAGE.read_text().replace("{{nonce}}", nonce)
            return self._send(HTTPStatus.OK, page.encode(), "text/html; charset=utf-8", policy)
        if url.path == "/picture":
            return self._send(HTTPStatus.OK, self.server.jpeg, "image/jpeg")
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
        if self.path not in ("/fit", "/save"):
            return self._refuse(HTTPStatus.NOT_FOUND)
        try:
            marks, bench = self.server.marks(json.loads(self.rfile.read(int(length))))
        except (ValueError, TypeError, KeyError, RecursionError):
            return self._refuse(HTTPStatus.BAD_REQUEST)
        # Fitted again for a save: the page's word for the result is not taken.
        rink = self.server.fit(marks, bench)
        if self.path == "/fit":
            return self._json(judged(rink) if rink else {"go": False})
        if rink is None or not rink.go:
            return self._refuse(HTTPStatus.BAD_REQUEST)
        self._json(self.server.save(rink))
