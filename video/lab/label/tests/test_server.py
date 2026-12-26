"""Only this page, on this Mac, with this start's code, gets anything out of the server or into it."""

from __future__ import annotations

import http.client
import json
import re
import threading
from typing import Any
from urllib.parse import quote

from label import tasks
from label.server import HOST, Server
from label.tests.test_store import Folder, said


class ServerTest(Folder):
    def setUp(self) -> None:
        super().setUp()
        self.server = Server(self.store, 0)
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def ask(
        self, method: str, path: str, body: Any = None, **changed: str | None
    ) -> tuple[int, bytes, http.client.HTTPMessage]:
        headers: dict[str, str | None] = {"Host": self.server.host, "X-Code": self.server.code}
        if method == "POST":
            headers["Origin"] = f"http://{self.server.host}"
        headers |= {name.replace("_", "-"): value for name, value in changed.items()}
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        link = http.client.HTTPConnection(HOST, self.server.server_port, timeout=10)
        try:
            link.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
            for name, value in headers.items():
                if value is not None:
                    link.putheader(name, value)
            if method == "POST" and "Content-Length" not in headers:
                link.putheader("Content-Length", str(len(data)))
            link.endheaders(data if method == "POST" else None)
            got = link.getresponse()
            return got.status, got.read(), got.headers
        finally:
            link.close()

    def test_listens_on_this_mac_only(self) -> None:
        self.assertEqual(self.server.server_address[0], "127.0.0.1")

    def test_another_host_origin_or_code_gets_nothing(self) -> None:
        item = self.game(count=1)[0]
        answer = {"item": item, "by": "AB", "seconds": 1, "value": said("17")}
        picture = self.store.next(tasks.NUMBER, "AB", False)["item"]["ask"]["pictures"][0]["id"]
        port = self.server.server_port
        for host in ("evil.example", f"evil.example:{port}", f"localhost:{port}", HOST, None):
            for path in (
                f"/?code={self.server.code}",
                "/left?by=AB",
                "/next?task=number&by=AB",
                f"/picture?id={picture}",
            ):
                self.assertEqual(self.ask("GET", path, Host=host)[0], 403, (host, path))
            self.assertEqual(self.ask("POST", "/answer", answer, Host=host)[0], 403)
        for origin in ("http://evil.example", f"http://localhost:{port}", "null", None):
            for path in ("/answer", "/undo"):
                self.assertEqual(self.ask("POST", path, answer, Origin=origin)[0], 403, origin)
        for code in ("", "wrong", None, "\u00e9"):
            for path in (
                "/",
                f"/?code={quote(code or '')}",
                "/left?by=AB",
                f"/picture?id={picture}",
            ):
                self.assertEqual(self.ask("GET", path, X_Code=code)[0], 403, path)
            self.assertEqual(self.ask("POST", "/answer", answer, X_Code=code)[0], 403)
        self.assertEqual(self.store.left("AB", False)[tasks.NUMBER], 1)

    def test_each_start_has_its_own_code(self) -> None:
        other = Server(self.store, 0)
        self.addCleanup(other.server_close)
        self.assertNotEqual(other.code, self.server.code)

    def test_page_loads_nothing_from_outside(self) -> None:
        status, page, headers = self.ask("GET", f"/?code={self.server.code}", X_Code=None)
        self.assertEqual(status, 200)
        text = page.decode()
        self.assertNotRegex(text, r"https?://|\bsrc=|\bhref=|@import|url\(|\{\{")
        policy = headers["Content-Security-Policy"]
        nonces = set(re.findall(r'nonce="([^"]+)"', text))
        self.assertEqual(len(nonces), 1)
        self.assertIn(f"script-src 'nonce-{nonces.pop()}'", policy)
        self.assertIn("default-src 'none'", policy)
        self.assertNotIn("unsafe", policy)
        self.assertIsNone(headers["Access-Control-Allow-Origin"])
        self.assertEqual(headers["Referrer-Policy"], "no-referrer")

    def test_answer_and_undo(self) -> None:
        item = self.game(count=1)[0]
        got = json.loads(self.ask("GET", "/next?task=number&by=AB")[1])
        self.assertEqual((got["left"], got["item"]["id"]), (1, item))
        self.assertEqual(set(got["item"]), {"id", "task", "practice", "ask"})
        picture = got["item"]["ask"]["pictures"][0]["id"]
        self.assertTrue(self.ask("GET", f"/picture?id={picture}")[1].startswith(b"\xff\xd8"))
        answer = {"item": item, "by": "AB", "seconds": 1.5, "value": said("17")}
        self.assertEqual(self.ask("POST", "/answer", answer)[:2], (200, b"{}"))
        self.assertEqual(self.ask("POST", "/answer", answer)[0], 400)
        back = json.loads(self.ask("POST", "/undo", {"task": "number", "by": "AB"})[1])
        self.assertEqual(back["was"], said("17"))

    def test_pictures_go_by_id_only(self) -> None:
        self.game()
        for ask in ("../lab.sqlite", "/etc/hosts", "%2e%2e%2flab.sqlite", "", "a" * 32, "a" * 31):
            self.assertEqual(self.ask("GET", f"/picture?id={ask}")[0], 404, ask)
        for path in ("/lab.sqlite", "/../server.py", "/page.html"):
            self.assertEqual(self.ask("GET", path)[0], 404, path)

    def test_a_bad_body_is_refused(self) -> None:
        item = self.game(count=1)[0]
        good = {"item": item, "by": "AB", "seconds": 1, "value": said("17")}
        for body in (
            b"{",
            b"\xff",
            b"[" * 20000,
            b"[]",
            {**good, "more": 1},
            {**good, "by": "<b>"},
            {**good, "by": 5},
            {**good, "item": [item]},
            {**good, "seconds": -1},
            {**good, "seconds": 10**400},
            json.dumps({**good, "seconds": float("nan")}).encode(),
            {**good, "value": said("170")},
            {**good, "value": said("17", "pink")},
        ):
            self.assertEqual(self.ask("POST", "/answer", body)[0], 400, body)
        for length in ("65537", "-1", "x", ""):
            self.assertEqual(self.ask("POST", "/answer", b"", Content_Length=length)[0], 413)
        self.assertEqual(self.store.left("AB", False)[tasks.NUMBER], 1)
