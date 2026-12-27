"""Generated Pano → private replay and two blind votes, without provider I/O."""

from __future__ import annotations

import json
import subprocess
import tempfile
from functools import partial
from pathlib import Path
from unittest.mock import DEFAULT, Mock, patch

import cv2 as cv
import numpy as np
from app import OPENAI, SOL, TERRA, asking
from livebarn import Quote, Recording
from reviewer import ReviewError, review
from reviewer.contract import Record
from test_control import calls
from test_jersey_anchor import BOX, shirt
from test_open_ice import order
from test_processor import COUNT, EMPTY, FEED, Local, Offline, answer
from test_processor_charges import authorize, pending, quoted
from test_replay_encoder import inspect
from test_reviewer import read, vote
from test_screening import outcome
from vision.detection import Box, Found
from vision.media import Image


def movie(path: Path) -> bytes:
    def frame(i: int) -> bytes:
        x, y, w, h = BOX
        left = 390 + 4 * i
        jersey = shirt("98", i // 2 - 8)[y : y + h, x : x + w]
        jersey[90:] = 40
        jersey[20:90, :10] = 215
        jersey[20:90, -10:] = 215
        image = np.full((512, 1024, 3), 215, np.uint8)
        image[180 : 180 + h, left : left + w] = jersey
        return image.tobytes()

    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-nostdin",
            "-f",
            "rawvideo",
            "-video_size",
            "1024x512",
            "-pixel_format",
            "bgr24",
            "-r",
            "10",
            "-i",
            "pipe:0",
            "-threads",
            "1",
            "-c:v",
            "libx264",
            "-qp",
            "0",
            "-pix_fmt",
            "yuv420p",
            str(path),
        ],
        input=b"".join(frame(i) for i in range(40)),
        check=True,
    )
    return path.read_bytes()


class Boxes:
    """Replace only the person detector. No supplied numbers, colors or paths."""

    net = object()

    def look_seconds(self, *args: object) -> None:
        return None

    def boxes(self, image: Image, *, proposals: list[Found] | None = None) -> list[Box]:
        x, y, w, h = cv.boundingRect(cv.inRange(image, (0, 0, 0), (200, 200, 200)))
        if h != BOX[3]:
            return []
        box = (x, y, w, h)
        if proposals is not None:
            proposals.append(Found(box, 0.99, "person"))
        return [box]

    def rink(self, _image: Image) -> None:
        return None


def detail(url: str, headers: dict[str, str], body: Record, *, kind: str) -> Record:
    response = answer(url, headers, body)
    if url == OPENAI:
        count = len(body["input"][0]["content"]) - 1
        refs = list(range(1, count + 1))
        row = read(side="session", number=98, sweater=14, kit=refs, digits=refs)
        del row["unit"]
        control = calls("session", 98, count, sweater=[14] * count, visible=[[98]] * count)
        data = vote(row, phase="drill" if kind == "practice" else "live", control=control)
        if kind == "scrimmage":
            data["event"] = {"kind": "pass", "frames": [1, 2, 3], "confidence": 97}
        response["output"][0]["content"][0]["text"] = json.dumps(data)
    return response


class DeliveryTests(Offline):
    @classmethod
    def setUpClass(cls) -> None:
        with tempfile.TemporaryDirectory() as folder:
            cls.film = movie(Path(folder) / "print.mp4")

    def setUp(self) -> None:
        super().setUp()
        self.enterContext(patch("vision.index.Detector", Boxes))
        # This finder is not in a helper's process.
        self.enterContext(patch("vision.crew.size", return_value=1))
        nominated = outcome(("rush_to_net", 2))
        self.screen = self.enterContext(
            patch(
                "reviewer.routing.screening_pair", return_value=(nominated, nominated, 140, 145)
            )
        )
        self.client.return_value.download.side_effect = self.download

    def download(self, quote: Quote, raw: Path, **limits: int) -> tuple[Recording, ...]:
        self.assertEqual(limits["max_minutes"], 30)
        path = raw / "source.mp4"
        size = path.write_bytes(self.film)
        return (Recording(path, quote.blocks[0], size, "digest", 30),)

    def run_job(self, api: Local, job: Record, allow: bool = True) -> Record:
        self.client.reset_mock()
        self.client.return_value.quote.return_value = quoted(job)
        self.assertEqual(api.status(), EMPTY)
        self.assertEqual(api.run(job), 202)
        pending_job = pending(api)
        self.assertEqual(pending_job["view"], "pano")
        self.client.return_value.download.assert_not_called()
        self.assertEqual(authorize(api, pending_job["key"], allow), 204)
        result = api.finish()
        self.assertEqual(api.run(job), 202)
        self.assertEqual(api.status(), result)
        self.assertEqual(self.client.return_value.download.call_count, int(allow))
        return result

    def test_open_ice_master_first_and_two_blind_votes_on_the_actual_print(self) -> None:
        for kind in ("practice", "scrimmage"):
            with self.subTest(kind=kind), self.service() as api:
                self.verify_delivery(api, kind)

    def verify_delivery(self, api: Local, kind: str) -> None:
        self.screen.reset_mock()
        sent = Mock(side_effect=partial(detail, kind=kind))
        self.review.side_effect = asking(review, sent)
        snapshots: list[tuple[Record, tuple[int, bytes]]] = []

        def inspect_screen(*args: object, **kwargs: object) -> object:
            snapshots.append((api.status(), api.call("GET", "/replay/0.mp4")))
            return DEFAULT

        self.screen.side_effect = inspect_screen
        result = self.run_job(api, order(kind))
        self.assertEqual(result["state"], "complete", result)
        self.assertEqual((result["downloads"], result["reviewed"]), (1, 1))
        self.assertFalse(result["cache"])
        self.assertNotRegex(json.dumps(result), "openIce|personId|userId|test-rink|mock-")
        self.assertEqual(
            result["coverage"],
            {
                "mode": "full",
                "complete": False,
                "seconds": 4,
                "sampledFrames": 20,
                "intervals": [{"start": 0, "end": 4}],
            },
        )
        self.screen.assert_called_once()
        self.assertEqual(result["screening"]["windows"], 1)
        self.assertEqual(result["screening"]["frames"], 4)
        self.assertEqual(result["screening"]["openaiMicros"], 285)
        self.assertEqual(result["openaiMicros"], 285 + 5700)
        self.assertEqual(result["verificationMicros"], 3800)
        self.assertEqual(
            [(c.args[0], c.args[2]["model"]) for c in sent.call_args_list],
            [(COUNT, TERRA), (OPENAI, TERRA), (COUNT, SOL), (OPENAI, SOL)],
        )
        self.assertEqual(
            sent.call_args_list[1].args[2]["input"],
            sent.call_args_list[3].args[2]["input"],
        )
        master = {"version": 1, "seconds": 4, "parts": [{"start": 0, "seconds": 4}]}
        movie_response = api.call("GET", "/replay/0.mp4")
        self.assertEqual(movie_response[0], 200)
        running = {"state": "running", "downloads": 1, "master": master}
        half = {"offset": 0, "seconds": 4}
        running |= {"fetching": False, "fetched": [1], "halves": [half]}
        self.assertEqual(snapshots, [(running, movie_response)])
        self.assertEqual(result["replay"], dict(master, lens=result["replay"]["lens"]))
        (stream,) = inspect(api.server.root / "out/replay/0.mp4")["streams"]
        self.assertEqual(
            (stream["width"], stream["height"], int(stream["nb_frames"])),
            (1024, 512, 40),
        )
        code, data = api.call("GET", "/replay/0.json")
        self.assertEqual(code, 200)
        ticks = json.loads(data)
        self.assertEqual(len(ticks), 20)
        self.assertTrue(
            any(len(s) == 15 and s[8] == 14 and s[14] == 98 for t in ticks for s in t[4] or [])
        )
        (clip,) = result["clips"]
        self.assertEqual(clip["angle"], "rink")
        (row,) = clip["reads"]
        self.assertEqual((row["number"], row["sweater"], row["side"]), (98, 14, "home"))
        self.assertIs(row["observed"], True)
        self.assertNotIn("unit", row)
        self.assertEqual(len(row["jerseyPoints"]), 2)
        self.assertGreaterEqual(round((row["seenAt"][1] - row["seenAt"][0]) * 1e6), 400_000)
        self.assertEqual("highlights" in result, kind == "scrimmage")
        for key in ("/clip/" + clip["id"], "/replay/0.mp4", "/replay/0.json"):
            self.assertEqual(api.call("GET", key, auth="Bearer wrong")[0], 401)
            self.assertEqual(api.call("GET", key)[0], 200)

    def test_legacy_practice_still_has_no_archive_or_unassigned_print(self) -> None:
        job = order()
        del job["openIce"], job["archiveFirst"]
        self.review.side_effect = asking(review, partial(detail, kind="practice"))
        with self.service() as api:
            result = self.run_job(api, job)
            self.assertEqual(result["state"], "complete", result)
            self.assertNotIn("replay", result)
            self.assertEqual(api.call("GET", "/replay/0.mp4")[0], 404)
            self.assertNotIn("number", result["clips"][0]["reads"][0])

    def test_invalid_envelope_never_quotes_or_starts_review(self) -> None:
        for change in (
            {"feeds": [FEED]},
            {"openIce": 1},
            {"numbers": [{"number": 0, "goalie": False}]},
            {"openaiMicros": 71_999},
            {"archiveFirst": False},
            {"screenWindows": 0},
        ):
            with self.subTest(change=change), self.service() as api:
                self.assertEqual(api.run({**order("scrimmage"), **change}), 202)
                result = api.finish()
                self.assertEqual(
                    (result["state"], result["committed"], result["uncertain"]),
                    ("failed", False, False),
                )
                self.assertEqual((result["downloads"], result["openaiMicros"]), (0, 0))
                self.assertNotIn("replay", result)
        self.client.assert_not_called()
        self.screen.assert_not_called()
        self.review.assert_not_called()

    def test_denied_recording_and_failed_review_preserve_the_right_receipt(self) -> None:
        with self.service() as api:
            result = self.run_job(api, order(), allow=False)
            self.assertEqual(result["error"], "recording_conflict")
            self.assertEqual((result["downloads"], result["openaiMicros"]), (0, 0))
            self.assertNotIn("replay", result)
            self.screen.assert_not_called()
            self.review.assert_not_called()
        with self.service() as api:
            self.review.side_effect = ReviewError("preflight_failed")
            result = self.run_job(api, order())
            self.assertEqual(result["error"], "preflight_failed")
            self.assertEqual((result["downloads"], result["openaiMicros"]), (1, 285))
            self.assertNotIn("clips", result)
            self.assertEqual(api.call("GET", "/replay/0.mp4")[0], 200)
            self.assertEqual(api.call("GET", "/cache")[0], 404)
