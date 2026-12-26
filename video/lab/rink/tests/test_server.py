"""Only this page, on this Mac, with this start's code, gets a fit or writes a map."""

from __future__ import annotations

import http.client
import json
import shutil
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

import cv2 as cv
import numpy as np

from rink.film import picture_of
from rink.server import HOST, Server
from test_rinks import ONE, _as_marked, _map
from vision.rinkmap import read


class ServerTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.rink = _map("r0000001", ONE)
        self.picture = _as_marked(self.rink)
        self.server = Server(self.picture, self.folder / "maps", 0)
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def ask(
        self, method: str, path: str, body: Any = None, **changed: str | None
    ) -> tuple[int, bytes]:
        headers: dict[str, str | None] = {"Host": self.server.host, "X-Code": self.server.code}
        if method == "POST":
            headers["Origin"] = f"http://{self.server.host}"
        headers |= {name.replace("_", "-"): value for name, value in changed.items()}
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        link = http.client.HTTPConnection(HOST, self.server.server_port, timeout=60)
        try:
            link.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
            for name, value in headers.items():
                if value is not None:
                    link.putheader(name, value)
            if method == "POST":
                link.putheader("Content-Length", str(len(data)))
            link.endheaders(data if method == "POST" else None)
            got = link.getresponse()
            return got.status, got.read()
        finally:
            link.close()

    def marks(self) -> list[dict[str, Any]]:
        return [{"name": m.name, "u": m.u, "v": m.v} for m in self.rink.marks]

    def test_another_host_origin_or_code_gets_nothing(self) -> None:
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        body = {"marks": self.marks(), "bench": None}
        port = self.server.server_port
        for host in ("evil.example", f"evil.example:{port}", f"localhost:{port}", None):
            self.assertEqual(self.ask("GET", "/picture", Host=host)[0], 403)
            self.assertEqual(self.ask("POST", "/save", body, Host=host)[0], 403)
        for code in ("", "wrong", None):
            self.assertEqual(self.ask("GET", "/picture", X_Code=code)[0], 403)
            self.assertEqual(self.ask("POST", "/save", body, X_Code=code)[0], 403)
        for origin in ("http://evil.example", f"http://localhost:{port}", "null", None):
            self.assertEqual(self.ask("POST", "/save", body, Origin=origin)[0], 403)
        self.assertEqual(self.ask("GET", "/?code=wrong")[0], 403)
        self.assertFalse((self.folder / "maps").exists())

    def test_the_page_loads_nothing_from_outside(self) -> None:
        status, page = self.ask("GET", f"/?code={self.server.code}", X_Code=None)
        self.assertEqual(status, 200)
        self.assertNotRegex(page.decode(), r"(src|href)=|url\(|https?://|@import")
        self.assertNotIn(b"{{nonce}}", page)
        self.assertEqual(self.ask("GET", "/picture")[1][:2], b"\xff\xd8")
        self.assertEqual(self.ask("GET", "/../server.py")[0], 404)

    def test_names_a_mark_that_does_not_fit_and_saves_only_a_map_that_does(self) -> None:
        few = {"marks": self.marks()[:5], "bench": None}
        self.assertEqual(json.loads(self.ask("POST", "/fit", few)[1]), {"go": False})
        marks = self.marks()
        wrong = next(m for m in marks if m["name"] == "right-end-dot-near")
        wrong["u"] -= 90
        moved = {"marks": marks, "bench": "near"}
        got = json.loads(self.ask("POST", "/fit", moved)[1])
        self.assertFalse(got["go"])
        self.assertIn("right-end-dot-near", got["bad"])
        self.assertEqual(self.ask("POST", "/save", moved)[0], 400)

        good = {"marks": self.marks(), "bench": "near"}
        self.assertTrue(json.loads(self.ask("POST", "/fit", good)[1])["go"])
        done = json.loads(self.ask("POST", "/save", good)[1])
        self.assertRegex(done["saved"], r"^r[0-9a-f]{8}\.json$")
        self.assertEqual((done["known"], done["found"]), (False, True))
        with patch("vision.rinks.maps", return_value=[self.rink]):
            self.assertTrue(json.loads(self.ask("POST", "/save", good)[1])["known"])
        kept = read((self.folder / "maps" / done["saved"]).read_text())
        self.assertEqual((kept.bench, len(kept.marks)), ("near", len(self.rink.marks)))

    def test_refuses_what_is_not_marks(self) -> None:
        one = self.marks()[0]
        for body in (
            b"{",
            [],
            {"marks": [one], "bench": "left"},
            {"marks": [one, one], "bench": None},
            {"marks": [{**one, "name": "../x"}], "bench": None},
            {"marks": [{**one, "u": 1e9}], "bench": None},
            {"marks": [{**one, "u": "1"}], "bench": None},
            {"marks": [{**one, "more": 1}], "bench": None},
        ):
            self.assertEqual(self.ask("POST", "/fit", body)[0], 400, body)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs ffmpeg")
class FilmTest(unittest.TestCase):
    def test_a_film_gives_its_clear_picture(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            film = Path(folder) / "drawn.mp4"
            subprocess.run(
                ["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                 "color=c=0x808080:s=640x320:r=5:d=12", "-pix_fmt", "yuv420p", str(film)],
                check=True, timeout=60,
            )  # fmt: skip
            picture = picture_of(film)
            self.assertEqual(picture.shape, (320, 640, 3))
            self.assertLess(float(np.abs(cv.absdiff(picture, np.full_like(picture, 128))).mean()), 4)


if __name__ == "__main__":
    unittest.main()
