"""Private, authenticated team playback during analysis. Generated footage only."""

from __future__ import annotations

import io
import json
import tempfile
import time
from functools import partial
from itertools import chain, repeat
from pathlib import Path
from threading import Event
from typing import Any
from unittest.mock import DEFAULT, Mock, patch

import vision
from app import OPENAI, Transport, asking
from livebarn import Quote, Recording
from processor.contract import JobError
from processor.director import Observation
from processor.job import publish
from processor.replay import Late, _verify
from processor.replay_delivery import OwnArchive
from processor.replay_plan import Part
from processor.report import publish_clip
from reviewer import review
from reviewer.contract import Record
from test_panorama import _movie
from test_processor import (
    COUNT,
    FEED,
    SOL,
    START,
    TERRA,
    Local,
    Offline,
    answer,
    request,
)
from test_processor_charges import authorize, pending, quoted, recording
from test_replay_encoder import decode, inspect, synthetic
from vision.index import coverage
from vision.tracking import Observer

PANO = {**FEED, "panorama": True}
MASTER = {"version": 1, "seconds": 60, "parts": [{"start": 0, "seconds": 4}]}
MOVIE = "/replay/0.mp4"
MAP = "/replay/0.json"


def playback(api: Local) -> tuple[Record, tuple[int, bytes], tuple[int, bytes]]:
    return api.status(), api.call("GET", MOVIE), api.call("GET", MAP)


class ArchiveFirstTests(Offline):
    pano: bytes
    barcode: bytes

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "moving.mp4"
            _movie(path, size="640:320", count=40)
            cls.pano = path.read_bytes()
            cls.barcode = synthetic(Path(directory) / "clock.mp4", 40, "10").read_bytes()

    def upload(self, api: Local, job: Record, film: bytes) -> Record:
        self.assertEqual(api.call("PUT", "/input/0", film), (204, b""))
        self.assertEqual(api.run(job), 202)
        return api.finish()

    def authorize_recording(self, api: Local, job: Record, film: bytes) -> Record:
        adapter = self.client.return_value
        adapter.reset_mock()
        adapter.quote.return_value = quoted(job)

        def download(offer: Quote, raw: Path, **limits: int) -> tuple[Recording, ...]:
            path = raw / "original.mp4"
            size = path.write_bytes(film)
            return (Recording(path, offer.blocks[0], size, "digest", 30),)

        adapter.download.side_effect = download
        self.assertEqual(api.run(job), 202)
        offer = pending(api)
        self.assertEqual(api.call("GET", MOVIE), (404, b""))
        adapter.download.assert_not_called()
        self.assertEqual(authorize(api, offer["key"], True), 204)
        return api.finish()

    def use_transport(self, response: Transport = answer) -> Mock:
        transport = Mock(side_effect=response)
        self.review.side_effect = asking(review, transport)
        return transport

    def assert_movie(self, api: Local, seconds: int = 4) -> bytes:
        code, movie = api.call("GET", MOVIE)
        self.assertEqual(code, 200)
        self.assertTrue(0 < len(movie) <= 64 * 1024**2)
        self.assertNotIn(b"private", movie)
        path = api.server.root / "out/replay/0.mp4"
        self.assertEqual(movie, path.read_bytes())
        (stream,) = inspect(path)["streams"]
        self.assertEqual((stream["codec_type"], stream["codec_name"]), ("video", "h264"))
        self.assertEqual((float(stream["start_time"]), float(stream["duration"])), (0, seconds))
        self.assertEqual(int(stream["nb_frames"]), seconds * 10)
        return movie

    def assert_replay(
        self, api: Local, result: Record, *, mapped: bool, duration: int = 60
    ) -> bytes:
        index = dict(result["replay"])
        if mapped:
            self.assertEqual(len(index.pop("lens")), 3)
            code, data = api.call("GET", MAP)
            self.assertEqual(code, 200)
            ticks = json.loads(data)
            self.assertEqual(len(ticks), 20)
            self.assertTrue(any(t[4] for t in ticks))
            self.assertEqual(api.call("GET", MAP, auth="Bearer wrong"), (401, b""))
        else:
            self.assertEqual(api.call("GET", MAP), (404, b""))
        self.assertEqual(index, {**MASTER, "seconds": duration})
        return self.assert_movie(api)

    def assert_failed(
        self,
        api: Local,
        result: Record,
        error: str,
        *,
        archived: bool = True,
        committed: bool = True,
        uncertain: bool = False,
        downloads: int = 0,
        total: int = 0,
    ) -> None:
        self.assertEqual("replay" in result, archived)
        self.assertEqual(
            result,
            {
                "state": "failed",
                "error": error,
                "committed": committed,
                "uncertain": uncertain,
                "downloads": downloads,
                "openaiMicros": total,
                "protocol": 3,
                **({"replay": result["replay"]} if archived else {}),
            },
        )
        root = api.server.root
        expected: set[str] = set()
        if archived:
            expected.update(("out", "out/replay", "out/replay/0.mp4"))
            if "lens" in result["replay"]:
                expected.add("out/replay/0.json")
        else:
            self.assertEqual(api.call("GET", MOVIE), (404, b""))
            self.assertEqual(api.call("GET", MAP), (404, b""))
        self.assertEqual({str(p.relative_to(root)) for p in root.rglob("*")}, expected)
        self.assertEqual(api.call("GET", "/cache"), (404, b""))
        if self.review.called:
            for clip in self.review.call_args.args[0]:
                self.assertEqual(api.call("GET", "/clip/" + clip["id"]), (404, b""))

    def published(self) -> Event:
        """Set once the recording can be played, while the search is still held open."""
        kept = Event()
        prepare = OwnArchive.prepare

        def publish(*args: Any) -> None:
            prepare(*args)
            kept.set()

        self.enterContext(patch.object(OwnArchive, "prepare", publish))
        return kept

    def test_master_is_readable_beside_vision_and_immutable_until_complete(self) -> None:
        # The worker is suspended inside each hook while a separate HTTP
        # handler serves the reader. No polling or timing assumptions.
        snapshots = []
        kept = self.published()

        def observe(*args: object, **kwargs: object) -> object:
            self.assertTrue(kept.wait(60))
            snapshots.append(
                (
                    playback(api),
                    api.call("GET", MOVIE, auth="Bearer wrong"),
                    api.call("GET", "/replay/1.mp4"),
                    (api.server.root / "out/replay/0.json").exists(),
                )
            )
            return DEFAULT

        for kind, feed, film in (
            ("game", FEED, self.film),
            ("playoff", PANO, self.pano),
            ("scrimmage", PANO, self.pano),
        ):
            with (
                self.subTest(kind=kind),
                self.service() as api,
                patch("vision.process", wraps=vision.process) as scan,
            ):
                snapshots.clear()
                kept.clear()
                scan.side_effect = self.review.side_effect = observe
                job = request(archiveFirst=True, kind=kind, feeds=[feed])
                result = self.upload(api, job, film)
                self.assertEqual(result["state"], "complete", result)
                self.assertNotIn("master", result)
                mapped = feed == PANO
                movie = self.assert_replay(api, result, mapped=mapped)
                running = {"state": "running", "master": MASTER, "downloads": 0}
                self.assertEqual(
                    snapshots,
                    [
                        ((running, (200, movie), (404, b"")), (401, b""), (404, b""), exists)
                        for exists in (False, mapped)
                    ],
                )
                self.assertEqual(result["reviewed"], 1)
                # A home-side read is out of scope in a skater-only scrimmage.
                self.assertEqual(
                    (result["openaiMicros"], result["verificationMicros"]),
                    (1900, 0) if kind == "scrimmage" else (5700, 3800),
                )
                self.assertFalse(result["coverage"]["complete"])
                self.assertEqual(result["coverage"]["intervals"], [{"start": 0, "end": 4}])
                if kind == "scrimmage":
                    self.assertEqual(result["crossChecks"], 0)
                    self.assertEqual(result["clips"], [])
                else:
                    self.assertNotIn("crossChecks", result)
                    (clip,) = result["clips"]
                    self.assertEqual(api.call("GET", "/clip/" + clip["id"])[0], 200)
                self.assertEqual(api.run(job), 202)
                self.assertEqual(api.status(), result)
                scan.assert_called_once()

    def test_vision_failure_keeps_exact_authorized_recording_and_block_debit(self) -> None:
        job = recording(archiveFirst=True, kind="scrimmage")
        snapshots = []
        kept = self.published()

        def fail(*args: object, **kwargs: object) -> None:
            self.assertTrue(kept.wait(60))
            snapshots.append(playback(api))
            raise vision.VisionError("decode_failed")

        with self.service() as api, patch("vision.process", side_effect=fail):
            result = self.authorize_recording(api, job, self.barcode)
            self.assert_failed(api, result, "decode_failed", downloads=1)
            index = {"version": 1, "seconds": 2, "parts": [{"start": 0, "seconds": 2}]}
            self.assertEqual(result["replay"], index)
            movie = self.assert_movie(api, seconds=2)
            running = {"state": "running", "master": index, "downloads": 1}
            half = {"offset": 0, "seconds": 2}
            running |= {"fetching": False, "fetched": [1], "halves": [half]}
            self.assertEqual(snapshots, [(running, (200, movie), (404, b""))])
            self.assertEqual(api.call("GET", MAP), (404, b""))
            self.assertEqual(decode(api.server.root / "out/replay/0.mp4"), list(range(10, 30)))
            self.assertEqual(api.run(job), 202)
            self.assertEqual(api.status(), result)
            self.client.return_value.download.assert_called_once()
            self.review.assert_not_called()

    def test_a_recording_found_damaged_later_is_withdrawn(self) -> None:
        def fail(*args: object, **kwargs: object) -> None:
            self.assertTrue(kept.wait(60))
            raise vision.VisionError("decode_failed")

        kept = self.published()
        with (
            self.service() as api,
            patch("vision.process", side_effect=fail),
            patch("processor.replay.Search.finish", side_effect=JobError("invalid_video")),
        ):
            result = self.upload(api, request(archiveFirst=True, feeds=[PANO]), self.pano)
            self.assertEqual((result["state"], result["error"]), ("failed", "decode_failed"))
            self.assertIs(result["withdrawn"], True)
            self.assertNotIn("replay", result)
            self.assertEqual(api.call("GET", MOVIE), (404, b""))

    def test_a_check_out_of_time_keeps_the_review_and_no_recording(self) -> None:
        job = request(archiveFirst=True, windowSeconds=2000)
        with (
            self.service() as api,
            patch("processor.replay.Search.finish", side_effect=Late) as check,
            patch("processor.job.publish", wraps=publish) as published,
        ):
            self.use_transport()
            result = self.upload(api, job, self.film)
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual((result["reviewed"], len(result["clips"])), (1, 1))
            self.assertIs(result["withdrawn"], True)
            self.assertNotIn("replay", result)
            self.assertEqual(api.call("GET", MOVIE), (404, b""))
            # The check and a movie made at the end each have the job's time.
            self.assertIsNotNone(check.call_args.args[1])
            self.assertIsNotNone(published.call_args.args[6].keywords["by"])

    def test_a_movie_that_does_not_fit_the_job_is_left_out(self) -> None:
        with tempfile.TemporaryDirectory() as directory, vision.Cutting() as cutting:
            folder, given = Path(directory), []

            def make(timeout: float) -> None:
                given.append(timeout)
                (folder / "clip.mp4").write_bytes(b"movie")

            cutting.later("late", folder, make)
            cutting.later("early", folder, make)
            with patch("sys.stderr", new_callable=io.StringIO) as log:
                self.assertFalse(cutting.movie({"id": "late"}, by=time.monotonic()))
            self.assertEqual((log.getvalue(), given), ("clip_no_movie\n", []))
            self.assertTrue(cutting.movie({"id": "early"}, by=time.monotonic() + 20))
            self.assertTrue(0 < given[0] <= 20)

    def test_uploaded_pano_preserves_only_the_scheduled_exposures_without_findings(
        self,
    ) -> None:
        job = request(
            archiveFirst=True,
            endsAt=START + 2,
            feeds=[{**PANO, "offset": -0.5}],
            jerseyColors=None,
        )
        with self.service() as api:
            transport = self.use_transport()
            result = self.upload(api, job, self.barcode)
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual((result["reviewed"], result["clips"]), (0, []))
            transport.assert_not_called()
            index = result["replay"]
            self.assertEqual(index["seconds"], 2)
            self.assertEqual(index["parts"], [{"start": 0, "seconds": 2}])
            self.assert_movie(api, seconds=2)
            self.assertEqual(decode(api.server.root / "out/replay/0.mp4"), list(range(5, 25)))
            code, data = api.call("GET", MAP)
            self.assertEqual(code, 200)
            ticks = json.loads(data)
            self.assertEqual(len(ticks), 10)
            self.assertTrue(all(not row[4] for row in ticks))

    def test_known_and_uncertain_model_failures_preserve_only_verified_playback(self) -> None:
        def failure(url: str, headers: dict[str, str], body: Record, *, lost: bool) -> Record:
            verification = url == OPENAI and body["model"] == SOL
            if verification and lost:
                raise OSError("private response lost")
            reply = answer(url, headers, body)
            if verification:
                # Valid usage receipt, malformed answer.
                reply["output"][0]["content"][0]["text"] = "private invalid JSON"
            return reply

        for uncertain in (False, True):
            with self.subTest(uncertain=uncertain), self.service() as api:
                transport = self.use_transport(partial(failure, lost=uncertain))
                job = recording(archiveFirst=True, startsAt=START, endsAt=START + 4)
                result = self.authorize_recording(api, job, self.pano)
                # A film with no surveyed rink leaves only the record's numbers.
                self.assertEqual(result["numbers"], [])
                self.assert_failed(
                    api,
                    {k: v for k, v in result.items() if k != "numbers"},
                    "unknown_debit" if uncertain else "invalid_response",
                    downloads=1,
                    total=1900 if uncertain else 5700,
                    uncertain=uncertain,
                )
                self.assert_replay(api, result, mapped=True, duration=4)
                self.assertEqual(api.run(job), 202)
                self.assertEqual(api.status(), result)
                self.client.return_value.download.assert_called_once()
                self.assertEqual(
                    [(c.args[0], c.args[2]["model"]) for c in transport.call_args_list],
                    [(COUNT, TERRA), (OPENAI, TERRA), (COUNT, SOL), (OPENAI, SOL)],
                )

    def test_interrupted_map_write_leaves_only_the_silent_master(self) -> None:
        snapshots = []

        def interrupt(
            index: Record, rows: list[Observation], dest: Path, **_: object
        ) -> None:
            (dest / "0.json").write_bytes(b"[")
            snapshots.append(playback(api))
            raise OSError("private map error")

        with (
            self.service() as api,
            patch("processor.replay_delivery.direct_replay", side_effect=interrupt),
        ):
            result = self.upload(api, request(archiveFirst=True, feeds=[PANO]), self.pano)
            self.assert_failed(api, result, "processing_failed")
            movie = self.assert_replay(api, result, mapped=False)
            running = {"state": "running", "master": MASTER, "downloads": 0}
            self.assertEqual(snapshots, [(running, (200, movie), (404, b""))])
            self.review.assert_not_called()

    def test_failed_publication_removes_already_written_clip(self) -> None:
        staged = []

        def interrupt(row: Record, original: Record, root: Path, out: Path, *rest: Any) -> None:
            clip = publish_clip(row, original, root, out, *rest)
            staged.append(
                ((out / clip["id"]).is_file(), api.call("GET", "/clip/" + clip["id"]))
            )
            raise OSError("private publish error")

        with self.service() as api, patch("processor.job.publish_clip", side_effect=interrupt):
            result = self.upload(api, request(archiveFirst=True), self.film)
            self.assertEqual(staged, [(True, (404, b""))])
            self.assert_failed(api, result, "processing_failed", total=5700)
            self.assert_replay(api, result, mapped=False)

    def test_first_pair_deadline_reserves_delivery_before_even_token_preflight(self) -> None:
        # 400 seconds from t=1000, minus 150 for delivery and 195 for one pair.
        # Without a finished master another 120 seconds go to encoding.
        for early, now in ((True, 1055.01), (False, 1000.0)):
            with (
                self.subTest(early=early),
                self.service() as api,
                patch("processor.job.monotonic", return_value=1000),
                patch("processor.replay.time", Mock(monotonic=Mock(return_value=1000))),
                patch("reviewer.monotonic", return_value=now),
            ):
                transport = self.use_transport()
                job = request(windowSeconds=400)
                if early:
                    job["archiveFirst"] = True
                result = self.upload(api, job, self.film)
                self.assert_failed(api, result, "timeout", archived=early)
                transport.assert_not_called()
                self.assertEqual(
                    self.review.call_args.args[2]["reviewUntil"], 1250 if early else 1130
                )
                if early:
                    self.assert_replay(api, result, mapped=False)

    def test_a_search_that_outlasts_the_window_ends_with_a_known_cost(self) -> None:
        goalie = {**FEED, "angle": "goalie"}
        for name, feed, film, archived in (
            ("marked", PANO, self.pano, True),
            ("unmarked", FEED, self.film, True),
            ("goalie", goalie, self.film, False),
        ):
            job = request(feeds=[feed], windowSeconds=400)
            if archived:
                job["archiveFirst"] = True
            # By the search's clock the window is over before the first picture.
            late = Mock(monotonic=Mock(side_effect=[0.0] + [1e9] * 1000))
            with (
                self.subTest(name),
                self.service() as api,
                patch("vision.time", Mock(monotonic=Mock(return_value=0.0))),
                patch("processor.job.monotonic", return_value=1000),
                patch("processor.replay.time", Mock(monotonic=Mock(return_value=1000))),
                patch("reviewer.monotonic", return_value=1000),
                patch("vision.pace.Pace.__init__.__defaults__", (late.monotonic,)),
            ):
                self.use_transport()
                result = self.upload(api, job, film)
                # The review goes ahead with what was seen, and says so.
                self.assertEqual(result["state"], "complete", result)
                seen_to = result["coverage"]["intervals"][-1]["end"]
                self.assertEqual(result["coverage"]["cut"], seen_to)

    def test_exactly_one_pair_fits_then_retains_both_recorded_intervals(self) -> None:
        job = request(
            archiveFirst=True,
            windowSeconds=400,
            feeds=[FEED, {**PANO, "offset": 15}],
            maxClips=2,
            openaiMicros=2 * 69_000,
        )
        with (
            self.service() as api,
            patch("processor.job.monotonic", return_value=1000),
            patch("processor.replay.time", Mock(monotonic=Mock(return_value=1000))),
            patch("reviewer.monotonic", side_effect=chain([1055], repeat(1056))),
        ):
            transport = self.use_transport()
            self.assertEqual(api.call("PUT", "/input/1", self.pano), (204, b""))
            result = self.upload(api, job, self.film)
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual(len(self.review.call_args.args[0]), 2)
            self.assertEqual(transport.call_count, 4)
            self.assertEqual((result["reviewed"], len(result["clips"])), (1, 1))
            self.assertEqual(result["offered"], 2)
            self.assertEqual(
                (result["openaiMicros"], result["verificationMicros"]), (5700, 3800)
            )
            self.assertEqual(
                result["replay"]["parts"],
                [{"start": 0, "seconds": 4, "plain": True}, {"start": 15, "seconds": 4}],
            )
            for i in range(2):
                self.assertEqual(api.call("GET", f"/replay/{i}.mp4")[0], 200)
            self.assertEqual(api.call("GET", "/replay/0.json"), (404, b""))
            self.assertEqual(api.call("GET", "/replay/1.json")[0], 200)

    def test_legacy_job_keeps_playback_private_until_success(self) -> None:
        snapshots = []

        def observe(*args: object, **kwargs: object) -> object:
            snapshots.append(playback(api))
            return DEFAULT

        # Isolate the old publication order even when analysis finds nothing.
        empty = {"coverage": coverage([], False, 0), "clips": []}
        with self.service() as api, patch("vision.process", return_value=empty) as scan:
            scan.side_effect = self.review.side_effect = observe
            result = self.upload(api, request(), self.film)
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual(snapshots, [({"state": "running"}, (404, b""), (404, b""))] * 2)
            self.assertNotIn("reviewUntil", self.review.call_args.args[2])
            self.assertEqual((result["reviewed"], result["clips"]), (0, []))
            self.assert_replay(api, result, mapped=False)

    def test_archive_rejects_scouting_practice_or_malformed_options_before_analysis(
        self,
    ) -> None:
        jobs = [
            request(archiveFirst=True, kind="practice"),
            request(archiveFirst=True, level="medium"),
            request(archiveFirst=True, level="deep", kind="playoff"),
            request(archiveFirst=True, level="deep", upgrade=True, feeds=[], footageMinutes=0),
            *(request(archiveFirst=value) for value in (False, 1, "true", None)),
            *(request(archiveFirst=True, windowSeconds=n) for n in (0, 1.5, True, 86401)),
        ]
        with patch("vision.process") as scan:
            for i, job in enumerate(jobs):
                with self.subTest(case=i), self.service() as api:
                    result = self.upload(api, job, self.film)
                    self.assert_failed(
                        api, result, "invalid_job", archived=False, committed=False
                    )
            scan.assert_not_called()
            self.client.assert_not_called()
            self.review.assert_not_called()

    def test_invalid_or_unverified_media_never_becomes_readable(self) -> None:
        staged = []

        def reject(path: Path, part: Part) -> int:
            if path.name == "0.mp4":
                return _verify(path, part)
            # Even a fully verified first part must stay private until the last passes.
            staged.append((path.name, path.is_file(), api.status(), api.call("GET", MOVIE)))
            raise JobError("invalid_video")

        def search(*args: object, observe: Observer, **kwargs: object) -> None:
            # Hold the search open until the recording beside it has failed.
            for _ in range(60_000):
                observe(0, 0.0, [], False)
                Event().wait(0.001)

        job = request(archiveFirst=True, feeds=[PANO])
        with patch("vision.process", side_effect=search) as scan:
            with self.service() as api:
                result = self.upload(api, job, self.pano[:32])
                self.assert_failed(
                    api, result, "invalid_video", archived=False, committed=False
                )
            scan.assert_not_called()
            with self.service() as api, patch("processor.replay._verify", side_effect=reject):
                split = request(archiveFirst=True, feeds=[PANO, {**FEED, "offset": 10}])
                self.assertEqual(api.call("PUT", "/input/1", self.film), (204, b""))
                result = self.upload(api, split, self.pano)
                self.assertEqual(staged, [("1.mp4", True, {"state": "running"}, (404, b""))])
                self.assert_failed(api, result, "invalid_video", archived=False)
            scan.assert_called_once()
            self.review.assert_not_called()

    def test_no_master_for_goalie_only_or_rink_starting_at_final_boundary(self) -> None:
        snapshots = []

        def observe(*args: object, **kwargs: object) -> object:
            snapshots.append(playback(api))
            return DEFAULT

        for feed in ({**FEED, "angle": "goalie"}, {**FEED, "offset": 4}):
            with (
                self.subTest(feed=feed),
                self.service() as api,
                patch("vision.process", wraps=vision.process, side_effect=observe),
            ):
                snapshots.clear()
                job = request(
                    archiveFirst=True, endsAt=START + 4, feeds=[feed], jerseyColors=None
                )
                result = self.upload(api, job, self.film)
                self.assertEqual(snapshots, [({"state": "running"}, (404, b""), (404, b""))])
                self.assertEqual(result["state"], "complete", result)
                self.assertNotIn("replay", result)
                self.assertEqual(api.call("GET", MOVIE), (404, b""))
                self.assertEqual(api.call("GET", MAP), (404, b""))
                self.assertFalse((api.server.root / "out/replay").exists())
