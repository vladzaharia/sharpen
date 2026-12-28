"""Offline HTTP integration using generated media and blind, metered test transports."""

from __future__ import annotations

import io
import json
import os
import socket
import subprocess
import tempfile
import unittest
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, redirect_stderr
from functools import partial
from http.client import HTTPConnection
from pathlib import Path
from threading import Event, Thread
from unittest.mock import Mock, patch

import reviewer
import vision
from app import OPENAI, asking
from processor.contract import JobError, validate
from processor.server import Server
from reviewer import review
from reviewer.contract import Record
from test_panorama import _movie
from vision import detection

START = 1_800_000_000
EMPTY = {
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
AUTH = "Bearer processor-test"
FEED = {"offset": 0, "angle": "rink", "seconds": 4}
SOL = "gpt-6.2-sol"
TERRA = "gpt-6.1-terra"
COUNT = OPENAI + "/input_tokens"


def request(**fields: object) -> Record:
    return {
        "level": "own",
        "kind": "game",
        "startsAt": START,
        "endsAt": START + 60,
        "expectedSide": "home",
        "numbers": [],
        "maxClips": 1,
        "feeds": [FEED],
        "jerseyColors": {
            "home": {"primary": "#b41414", "secondary": "#f0f0f0"},
            "away": {"primary": "#1414b4", "secondary": "#f0f0f0"},
        },
        "footageMinutes": 1,
        "downloads": 0,
        "upgrade": False,
        "openaiMicros": 69_000,
        **fields,
    }


def synthetic(path: Path, rate: str = "10") -> bytes:
    subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            (
                f"color=c=0xe8e8e8:s=320x180:d=4:r={rate}[ice];"
                f"color=c=0xb41414:s=34x76:d=4:r={rate}[player];"
                "[ice][player]overlay=x=30+24*t:y=48"
            ),
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=8000:cl=mono",
            "-shortest",
            "-c:v",
            "libx264",
            "-threads:v",
            "1",
            "-pix_fmt",
            "yuv420p",
            "-metadata",
            "title=private-input",
            str(path),
        ],
        check=True,
    )
    return path.read_bytes()


def answer(url: str, headers: dict[str, str], body: Record) -> Record:
    if body["model"] not in (TERRA, SOL) or url not in (COUNT, OPENAI):
        raise AssertionError("unexpected detail request")
    if url == COUNT:
        return {"input_tokens": 1400}
    metric = "scout0" if "Own side is none" in json.dumps(body) else "touch"
    text = json.dumps(
        {
            "phase": "live",
            "quality": 95,
            "relevance": 92,
            "reads": [
                {
                    "metric": metric,
                    "side": "home",
                    "observed": "yes",
                    "before": 1,
                    "decision": 2,
                    "after": 3,
                    "kit": [1, 2, 3],
                    "confidence": 94,
                    "sideConfidence": 96,
                }
            ],
        }
    )
    return {
        "usage": {"input_tokens": 1400, "output_tokens": 100},
        "status": "completed",
        "model": body["model"],
        "output": [{"type": "message", "content": [{"type": "output_text", "text": text}]}],
    }


class Local:
    def __init__(self, server: Server):
        self.server = server

    def call(
        self, method: str, path: str, body: bytes = b"", auth: str = AUTH, **headers: str
    ) -> tuple[int, bytes]:
        http = HTTPConnection("127.0.0.1", self.server.server_port)
        try:
            http.request(method, path, body, {"Authorization": auth, **headers})
            response = http.getresponse()
            data = response.read()
            self.headers = response.headers
            if response.status == 200:
                assert response.getheader("Content-Length") == str(len(data))
            return response.status, data
        finally:
            http.close()

    def run(self, job: Record) -> int:
        return self.call("POST", "/run", json.dumps(job).encode())[0]

    def status(self) -> Record:
        code, body = self.call("GET", "/status")
        assert code == 200
        hidden = (b"private", b"mock-", b"path", b"frame-", b"Bearer")
        # "paths" is a part the record's head names.
        assert not any(s in body.replace(b'"paths"', b"") for s in hidden)
        data: Record = json.loads(body)
        return data

    def finish(self) -> Record:
        assert self.server.worker
        self.server.worker.join()
        assert not (self.server.root / "raw").exists()
        assert not (self.server.root / "work").exists()
        result = self.status()
        assert "anthropicMicros" not in result
        assert type(result["openaiMicros"]) is int and result["openaiMicros"] >= 0
        if result["state"] == "complete":
            assert type(result["verificationMicros"]) is int
            assert 0 <= result["verificationMicros"] <= result["openaiMicros"]
        else:
            assert not {"verificationMicros", "screening", "crossChecks"} & result.keys()
        return result


class Offline(unittest.TestCase):
    film: bytes

    @classmethod
    def setUpClass(cls) -> None:
        with tempfile.TemporaryDirectory() as directory:
            cls.film = synthetic(Path(directory) / "generated.mp4")

    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, {"HONE_YOLOX_PATH": ""}))
        # HTTPServer.server_bind otherwise does a reverse DNS lookup even for loopback.
        self.enterContext(patch("socket.getfqdn", return_value="localhost"))
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("network")))
        self.enterContext(
            patch("socket.create_connection", side_effect=AssertionError("network"))
        )
        self.login = self.enterContext(
            patch("processor.media.sign_in", return_value="test-session")
        )
        self.client = self.enterContext(patch("processor.media.LiveBarn"))
        self.review = self.enterContext(
            patch("reviewer.review", wraps=asking(reviewer.review, answer))
        )

    @contextmanager
    def service(self) -> Iterator[Local]:
        with (
            tempfile.TemporaryDirectory() as directory,
            Server(("127.0.0.1", 0), "processor-test", Path(directory)) as server,
        ):

            def loopback(
                address: tuple[str, int], *args: object, **kwargs: object
            ) -> socket.socket:
                self.assertEqual(address, server.server_address)
                sock = socket.socket()
                sock.connect(address)
                return sock

            thread = Thread(target=server.serve_forever, args=(0.01,))
            thread.start()
            try:
                with patch("socket.create_connection", loopback):
                    yield Local(server)
            finally:
                server.shutdown()
                thread.join()


class HTTPTests(Offline):
    def test_a_job_that_looked_for_nobody_says_that_it_needed_no_finder(self) -> None:
        for asked, words in ((set(), ["finder_not_needed"]), ({"finder"}, [])):
            with (
                self.subTest(asked),
                self.service() as local,
                patch("processor.server.execute", return_value={"state": "failed"}),
                patch.object(detection, "_asked", asked),
                patch.object(detection.chip, "HERE", True),
                redirect_stderr(io.StringIO()) as said,
            ):
                local.server.start({})
                local.server.worker.join()
                self.assertEqual(said.getvalue().splitlines(), words)

    def test_fresh_job_limits_bound_the_review_and_leave_cache_slots_unfunded(self) -> None:
        for level, limit in (("own", 384), ("medium", 80), ("deep", 120)):
            for count, short in ((limit + 1, 0), (limit, 1), (limit, 0)):
                with (
                    self.subTest(level=level, count=count, short=short),
                    self.service() as api,
                    patch("vision.process", wraps=vision.process) as scan,
                ):
                    self.review.reset_mock()
                    job = request(
                        level=level, maxClips=count, openaiMicros=69_000 * count - short
                    )
                    self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
                    self.assertEqual(api.run(job), 202)
                    state = api.finish()
                    if count > limit or short:
                        self.assertEqual(state["state"], "failed", state)
                        self.assertFalse(state["committed"])
                        self.assertFalse(state["uncertain"])
                        self.assertEqual(state["openaiMicros"], 0)
                        scan.assert_not_called()
                        self.review.assert_not_called()
                        continue
                    self.assertEqual(state["state"], "complete", state)
                    scan.assert_called_once()
                    self.review.assert_called_once()
                    options = scan.call_args.args[2]
                    self.assertEqual(
                        options["maxClips"], limit + (40 if level == "medium" else 0)
                    )
                    self.assertNotIn("openaiMicros", options)
                    detail = self.review.call_args.args[2]
                    self.assertEqual(detail["maxClips"], limit)
                    self.assertEqual(detail["openaiMicros"], 69_000 * limit)
                    self.assertFalse(
                        {"anthropicKey", "anthropicMicros", "pairedReview"} & detail.keys()
                    )
                    self.assertEqual(state["reviewed"], 1)
                    self.assertEqual(
                        (state["openaiMicros"], state["verificationMicros"]), (5700, 3800)
                    )

    def test_full_token_receipts_include_verification_once_even_on_refusal(self) -> None:
        def maximum(url: str, headers: dict[str, str], body: Record) -> Record:
            response = answer(url, headers, body)
            if url == COUNT:
                return {"input_tokens": 15_000}
            response["usage"] = {
                "input_tokens": 15_000,
                "output_tokens": 1600,
                "output_tokens_details": {"reasoning_tokens": 1000},
            }
            if body["model"] == SOL:
                response["output"][0]["content"] = [{"type": "refusal"}]
            return response

        send = Mock(side_effect=maximum)
        self.review.side_effect = asking(review, send)
        with self.service() as api:
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(request()), 202)
            state = api.finish()
            self.assertEqual(state["state"], "complete", state)
            self.assertEqual((state["reviewed"], state["clips"]), (1, []))
            self.assertNotIn("crossChecks", state)
            self.assertEqual(state["openaiMicros"], 69_000)
            self.assertEqual(state["verificationMicros"], 46_000)
            self.assertEqual(api.run(request()), 202)
            self.assertEqual(api.status(), state)
            self.assertEqual(send.call_count, 4)

    def test_an_empty_answer_is_asked_again_only_for_an_app_that_knows_the_receipt(self) -> None:
        checks: list[str] = []

        def once(url: str, headers: dict[str, str], body: Record) -> Record:
            response = answer(url, headers, body)
            if url == OPENAI and body["model"] == SOL:
                checks.append(url)
                if len(checks) == 1:
                    response["output"][0]["content"][0]["text"] = "private invalid JSON"
            return response

        with self.assertRaises(JobError):
            validate(request(passOver=False))
        self.enterContext(patch("reviewer.PAUSE", 0))
        for word in ({"passOver": True}, {}):
            with self.subTest(word=word), self.service() as api:
                checks.clear()
                self.review.side_effect = asking(review, once)
                self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
                self.assertEqual(api.run(request(**word)), 202)
                state = api.finish()
                if not word:
                    self.assertEqual(state["state"], "failed", state)
                    self.assertNotIn("passedOver", state)
                    continue
                self.assertEqual(state["state"], "complete", state)
                self.assertEqual(state["openaiMicros"], 5_700 + 3_800)
                self.assertEqual(state["verificationMicros"], 3_800)
                self.assertEqual(
                    state["passedOver"],
                    {
                        "plays": 0,
                        "action": 0,
                        "wide": 0,
                        "lost": {"action": 0, "wide": 0, "read": 0, "check": 1},
                        "micros": 3_800,
                        "heldMicros": 0,
                    },
                )

    def test_real_vision_and_reviewer_mute_the_clip_and_strip_private_fields(self) -> None:
        send = Mock(wraps=answer)
        self.review.side_effect = asking(review, send)
        with self.service() as api:
            self.assertEqual(api.status(), EMPTY)
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(request()), 202)
            result = api.finish()
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual(result["reviewed"], 1, result)
            self.assertNotIn("crossChecks", result)
            self.assertEqual(result["openaiMicros"], 5700)
            self.assertEqual(result["verificationMicros"], 3800)
            self.assertNotIn("screening", result)
            calls = [c.args for c in send.call_args_list]
            self.assertEqual(
                [(url, body["model"]) for url, _, body in calls],
                [(COUNT, TERRA), (OPENAI, TERRA), (COUNT, SOL), (OPENAI, SOL)],
            )
            primary, check = calls[1][2], calls[3][2]
            self.assertEqual(primary["text"], check["text"])
            self.assertEqual(len(check["input"]), 1)
            self.assertEqual(
                primary["input"][0]["content"][1:], check["input"][0]["content"][1:]
            )
            self.assertFalse(result["cache"])
            self.assertEqual(result["coverage"]["seconds"], 4)
            self.assertFalse(result["coverage"]["complete"])
            (clip,) = result["clips"]
            self.assertEqual(clip["reads"][0]["metric"], "touch")
            self.assertEqual(
                set(clip), {"id", "angle", "start", "end", "at", "score", "reads", "stills"}
            )
            code, pack = api.call("GET", "/stills/" + clip["id"])
            self.assertEqual(code, 200)
            self.assertEqual(len(pack), sum(entry[3] for entry in clip["stills"]))
            self.assertEqual(api.call("GET", "/stills/replay")[0], 404)
            self.assertEqual(api.call("GET", "/stills/unlisted")[0], 404)
            code, media = api.call("GET", "/clip/" + clip["id"])
            self.assertEqual(code, 200)
            self.assertNotIn(b"private-input", media)
            probe = subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_type,codec_name",
                    "-of",
                    "json",
                    "pipe:0",
                ],
                input=media,
            )
            self.assertEqual(
                json.loads(probe)["streams"], [{"codec_name": "h264", "codec_type": "video"}]
            )
            self.assertEqual(api.call("GET", "/cache")[0], 404)

    def test_an_order_for_advice_reads_no_clips(self) -> None:
        send = Mock(wraps=answer)
        self.review.side_effect = asking(review, send)
        with self.service() as api, patch("vision.render", wraps=vision.render) as render:
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(request(advice=True)), 202)
            result = api.finish()
        self.assertEqual(result["state"], "complete", result)
        # No mapped replay, so no record and nothing to ask about.
        self.assertEqual(
            (result["reviewed"], result["clips"], result["advice"], result["openaiMicros"]),
            (0, [], [], 0),
        )
        send.assert_not_called()
        render.assert_not_called()

    def test_a_failed_still_leaves_the_review_complete(self) -> None:
        with (
            self.service() as api,
            patch("processor.stills.encode", side_effect=RuntimeError("private")),
        ):
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(request()), 202)
            result = api.finish()
            self.assertEqual(result["state"], "complete", result)
            (clip,) = result["clips"]
            self.assertNotIn("stills", clip)
            self.assertNotIn("stills", result)
            self.assertEqual(api.call("GET", "/stills/" + clip["id"])[0], 404)
            self.assertEqual(api.call("GET", "/clip/" + clip["id"])[0], 200)

    def test_only_candidates_get_a_second_count_and_paid_review(self) -> None:
        calls: list[tuple[str, str]] = []

        def send(url: str, headers: dict[str, str], body: Record, *, outcome: str) -> Record:
            calls.append((url, body["model"]))
            reply = answer(url, headers, body)
            if url == OPENAI and len(calls) == 2:
                block = reply["output"][0]["content"][0]
                if outcome == "refusal":
                    block["type"] = "refusal"
                elif outcome == "malformed":
                    block["text"] = "{"
                else:
                    block["text"] = json.dumps({**json.loads(block["text"]), "reads": []})
            return reply

        # Shifted copies of one feed are deduplicated before review.
        with tempfile.TemporaryDirectory() as directory:
            other = Path(directory) / "second.mp4"
            _movie(other, size="640:320", count=40)
            films = [self.film, other.read_bytes()]
        for outcome, count in (("empty", 1), ("refusal", 1), ("malformed", 1), ("empty", 2)):
            with self.subTest(outcome=outcome, count=count), self.service() as api:
                calls.clear()
                self.review.side_effect = asking(review, partial(send, outcome=outcome))
                job = request(
                    feeds=[{**FEED, "offset": 15 * i} for i in range(count)],
                    maxClips=count,
                    openaiMicros=69_000 * count,
                )
                for i in range(count):
                    self.assertEqual(api.call("PUT", f"/input/{i}", films[i])[0], 204)
                self.assertEqual(api.run(job), 202)
                result = api.finish()
                expected = [(COUNT, TERRA), (OPENAI, TERRA)] * count
                if count == 2:
                    expected.extend([(COUNT, SOL), (OPENAI, SOL)])
                self.assertEqual(calls, expected)
                self.assertEqual(result["openaiMicros"], 1900 * count + 3800 * (count - 1))
                self.assertEqual(api.run(job), 202)
                self.assertEqual(api.status(), result)
                self.assertEqual(calls, expected)
                if outcome == "malformed":
                    self.assertEqual(
                        (result["state"], result["error"]), ("failed", "invalid_response")
                    )
                    self.assertFalse(result["uncertain"])
                    continue
                self.assertEqual(result["state"], "complete", result)
                self.assertEqual(result["verificationMicros"], 3800 * (count - 1))
                self.assertEqual(result["reviewed"], count)
                self.assertEqual(result["crossChecks"], count - 1)
                self.assertNotIn("highlights", result)
                offered = self.review.call_args.args[0]
                self.assertEqual(len(offered), count)
                self.assertEqual(
                    [c["id"] for c in result["clips"]], [c["id"] for c in offered[1:]]
                )

    def test_authentication_and_no_request_logs(self) -> None:
        output = io.StringIO()
        with self.service() as api, redirect_stderr(output):
            for method, path in (
                ("PUT", "/input/0"),
                ("POST", "/run"),
                ("GET", "/status"),
                ("PUT", "/cache"),
                ("GET", "/cache"),
                ("GET", "/clip/key"),
                ("DELETE", "/other"),
            ):
                self.assertEqual(
                    api.call(method, path, b"private-input", auth="Bearer wrong")[0], 401
                )
            for path in ("/clip/../cache", "/clip/%2F", "/clip/" + "a" * 81, "/status?private"):
                self.assertEqual(api.call("GET", path)[0], 404)
            self.assertEqual(api.status(), EMPTY)
        self.assertEqual(output.getvalue(), "")

    def test_rejects_bad_lengths_indices_and_json_without_starting(self) -> None:
        with self.service() as api:
            for key in ("-1", "00", "1024", "..", "1.mp4", "%30"):
                self.assertEqual(api.call("PUT", "/input/" + key, b"data")[0], 404)
            self.assertEqual(
                api.call("PUT", "/cache", b"", **{"Content-Length": str(257 * 1024**2)})[0], 413
            )
            self.assertEqual(
                api.call("PUT", "/input/0", b"", **{"Content-Length": str(8 * 1024**3 + 1)})[0],
                413,
            )
            self.assertEqual(
                api.call("PUT", "/input/0", b"", **{"Transfer-Encoding": "chunked"})[0], 400
            )
            for body in (b"[]", b"{", b'{"id":1,"id":2}', b"\xff"):
                self.assertEqual(api.call("POST", "/run", body)[0], 400)
            self.assertEqual(api.status()["state"], "empty")
            self.assertEqual(api.server.put("0", 100, io.BytesIO(b"part")), 400)
            with patch("processor.server.MAX_BYTES", 12):
                self.assertEqual(api.call("PUT", "/input/0", b"123456")[0], 204)
                self.assertEqual(api.call("PUT", "/input/0", b"123456")[0], 409)
                self.assertEqual(api.call("PUT", "/input/1", b"1234567")[0], 413)
                self.assertEqual(api.call("PUT", "/cache", b"cache")[0], 409)

    def test_concurrent_runs_cannot_redeliver_or_replace_a_file(self) -> None:
        release = Event()

        def scan(inputs: list[Record], root: Path, options: Record, **_: object) -> Record:
            release.wait()
            raise vision.VisionError("decode_failed")

        with self.service() as api, patch("vision.process", side_effect=scan) as process:
            try:
                self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
                with ThreadPoolExecutor(max_workers=4) as pool:
                    self.assertEqual(list(pool.map(api.run, [request()] * 4)), [202] * 4)
                self.assertEqual(api.status(), {"state": "running"})
                self.assertEqual(api.call("PUT", "/input/1", self.film)[0], 409)
            finally:
                release.set()
            result = api.finish()
            self.assertEqual(result["error"], "decode_failed")
            self.assertTrue(result["committed"])
            self.assertFalse(result["uncertain"])
            self.assertEqual(api.run(request()), 202)
            process.assert_called_once()
            self.assertEqual(result, api.status())
