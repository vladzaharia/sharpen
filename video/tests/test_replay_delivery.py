"""Offline job → authenticated replay, with generated sources and no provider I/O."""

from __future__ import annotations

import json
import math
import tempfile
from http.client import HTTPConnection
from pathlib import Path
from typing import Any
from unittest.mock import patch

from livebarn import Quote, Recording
from processor.director import Observation, direct_replay
from reviewer.contract import Record
from test_panorama import _movie
from test_processor import AUTH, FEED, START, Local, Offline, request
from test_processor_charges import authorize, pending, quoted, recording
from test_replay_encoder import decode, inspect, synthetic
from vision import media
from vision.tracking import Observer

PANO = {**FEED, "panorama": True}
GOALIE = {**FEED, "angle": "goalie"}
PRIVATE = (
    b"private",
    b"test-rink",
    b"test-ice",
    b"test-session",
    b"mock-",
    b"http://",
    b"https://",
)
Ticks = list[list[Any]]


def scouting_scan(
    inputs: list[Record],
    root: Path,
    options: Record,
    *,
    observe: Observer,
    ended: object = None,
    **_: object,
) -> Record:
    """Prescribe detections and proposals. Keep real PTS, cuts, review and publication."""
    source = media.probe(0, inputs[0], panorama=options["panorama"])
    stamps = [pts for pts, _ in media.decode(source)]
    for i, pts in enumerate(stamps):
        # Same raw track across the whole movie, even through denied footage.
        observe(0, source.observed_at(pts), [[987654, 500 + i, 800, 50, 100]], False)
    clips = []
    for start in (65, 130, 196, 0):
        key = f"cut-{start}"
        folder = root / key
        folder.mkdir()
        times = [start + n for n in (1, 2, 3)]
        frames = [stamps[t * 5] for t in times]
        media.render(source, folder, stamps[start * 5], stamps[(start + 4) * 5], frames)
        clips.append(
            {
                "id": key,
                "inputIndex": 0,
                "angle": "rink",
                "start": start,
                "end": start + 4,
                "at": start + 2,
                "quality": 90,
                "path": f"{key}/clip.mp4",
                "frames": [
                    {"at": t, "path": f"{key}/frame-{n}.jpg"} for n, t in enumerate(times, 1)
                ],
                # No repeated kit evidence on the proposal in the middle of the gap.
                "tracks": [
                    {
                        "side": "home",
                        "observations": [{"at": t} for t in times],
                        "sideEvidence": [] if start == 130 else times,
                    }
                ],
            }
        )
    return {
        "coverage": {
            "mode": "clips",
            "complete": False,
            "sampledFrames": options["gameSeconds"] * 5,
            "intervals": [{"start": 0, "end": options["gameSeconds"]}],
            "seconds": options["gameSeconds"],
        },
        "clips": clips,
    }


class ReplayDeliveryTests(Offline):
    pano: bytes

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "skater.mp4"
            _movie(path, size="640:320", count=40)
            cls.pano = path.read_bytes()

    def upload(self, api: Local, job: Record, *films: bytes) -> Record:
        for i, film in enumerate(films):
            self.assertEqual(api.call("PUT", f"/input/{i}", film)[0], 204)
        self.assertEqual(api.run(job), 202)
        return api.finish()

    def absent(self, api: Local) -> None:
        for extension in ("mp4", "json"):
            self.assertEqual(api.call("GET", f"/replay/0.{extension}"), (404, b""))
        self.assertFalse((api.server.root / "out" / "replay").exists())

    def read(self, api: Local, file: Path, mime: str) -> bytes:
        http = HTTPConnection("127.0.0.1", api.server.server_port)
        try:
            http.request("GET", f"/replay/{file.name}", headers={"Authorization": AUTH})
            response = http.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(response.getheader("Content-Type"), mime)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            data = response.read()
            self.assertEqual(response.getheader("Content-Length"), str(len(data)))
            self.assertEqual(data, file.read_bytes())
        finally:
            http.close()
        for word in PRIVATE:
            self.assertNotIn(word, data)
        return data

    def archive(self, api: Local, result: Record, seconds: int) -> list[tuple[Path, Ticks]]:
        self.assertEqual(result["state"], "complete", result)
        self.assertFalse(result["coverage"]["complete"])
        status = json.dumps(result).encode()
        for word in PRIVATE:
            self.assertNotIn(word, status)
        index = result["replay"]
        self.assertEqual(set(index), {"version", "seconds", "lens", "parts"})
        self.assertEqual((index["version"], index["seconds"]), (1, seconds))
        self.assertEqual(len(index["lens"]), 3)
        self.assertTrue(all(math.isfinite(n) for n in index["lens"]))
        parts = index["parts"]
        self.assertTrue(1 <= len(parts) <= 1024)
        root = api.server.root
        self.assertEqual({p.name for p in root.iterdir()}, {"out"})
        self.assertEqual(
            {p.name for p in (root / "out").iterdir()},
            {"replay", "stills", "evidence", *(clip["id"] for clip in result["clips"])},
        )
        folder = root / "out" / "replay"
        self.assertEqual(
            {p.name for p in folder.iterdir()},
            {f"{i}.{ext}" for i in range(len(parts)) for ext in ("mp4", "json")},
        )
        files = []
        end = 0.0
        for i, part in enumerate(parts):
            self.assertEqual(set(part), {"start", "seconds"})
            self.assertGreaterEqual(part["start"], end - 1e-6)
            self.assertTrue(0.001 <= part["seconds"] <= 20.1)
            end = part["start"] + part["seconds"]
            self.assertLessEqual(end, seconds + 1e-6)
            movie = folder / f"{i}.mp4"
            data = self.read(api, movie, "video/mp4")
            self.assertTrue(0 < len(data) <= 64 * 1024**2)
            (stream,) = inspect(movie)["streams"]
            self.assertEqual((stream["codec_type"], stream["codec_name"]), ("video", "h264"))
            self.assertEqual(stream["width"], 2 * stream["height"])
            self.assertEqual(float(stream["start_time"]), 0)
            self.assertEqual(float(stream["duration"]), part["seconds"])
            raw = self.read(api, folder / f"{i}.json", "application/json")
            self.assertLessEqual(len(raw), 512 * 1024)
            ticks: Ticks = json.loads(raw)
            count = math.ceil(part["seconds"] * 5 - 1e-7)
            if len(ticks[0]) == 5:
                self.assertEqual(len(ticks), count)
                self.assertTrue(all(len(t) == 5 for t in ticks))
            else:
                self.assertLessEqual(len(ticks), count * 2 + 1)
                offsets = [t[5] for t in ticks]
                self.assertTrue(all(type(n) is int for n in offsets))
                self.assertEqual(offsets, sorted(set(offsets)))
                self.assertGreaterEqual(offsets[0], 0)
                self.assertLess(offsets[-1], round(part["seconds"] * 1e6))
            for tick in ticks:
                yaw, pitch, fov, confidence, spots = tick[:5]
                self.assertTrue(-90 <= yaw <= 90 and -10 <= pitch <= 75 and 23 <= fov <= 94)
                self.assertTrue(0 <= confidence <= 100)
                if spots is None:
                    continue
                self.assertLessEqual(len(spots), 32)
                self.assertEqual(len(spots), len({s[0] for s in spots}))
                for key, x, y, w, h, rx, ry, quality, side, linked, dx, dz in spots:
                    self.assertTrue(type(key) is int and 0 <= key <= 2**31 - 1)
                    self.assertTrue(0 <= x < 3840 and 0 <= y < 1920)
                    self.assertTrue(0 < w <= 3840 and 0 < h <= 1920)
                    self.assertEqual((rx, ry, side, dx, dz), (None, None, 0, 0, 0))
                    self.assertIn(quality, (0, 1, 2))
                    self.assertIn(linked, (0, 1))
            files.append((movie, ticks))
        return files

    def test_authorized_pano_blocks_keep_exact_game_clock_even_without_a_clip(self) -> None:
        job = recording(startsAt=START - 2, endsAt=START + 3, downloads=2)
        adapter = self.client.return_value
        adapter.quote.return_value = quoted(job)

        def download(quote: Quote, raw: Path, **limits: int) -> tuple[Recording, ...]:
            self.assertEqual(limits["max_minutes"], 60)
            # Cross the half-hour boundary at t=2. Each source has audio, a
            # nonzero epoch, identifying tags and a barcode on every exposure.
            movies = [
                synthetic(raw / "private-a.mp4", 3600, "2"),
                synthetic(raw / "private-b.mp4", 40, "10", first=4000),
            ]
            return tuple(
                Recording(p, block, p.stat().st_size, "digest", 30)
                for p, block in zip(movies, quote.blocks, strict=True)
            )

        adapter.download.side_effect = download
        with self.service() as api:
            self.assertEqual(api.run(job), 202)
            offer = pending(api)
            self.assertEqual(offer["view"], "pano")
            self.assertEqual(offer["blocks"], [START - 1800, START])
            self.absent(api)
            adapter.download.assert_not_called()
            self.assertEqual(authorize(api, offer["key"], True), 204)
            result = api.finish()
            (first, slow), (second, normal) = self.archive(api, result, 5)
            # Each 2 fps exposure keeps its own time. The intervening
            # unmeasured intervals must not become detections.
            self.assertEqual(
                [row[5] for row in slow if row[4] is not None],
                [0, 500_000, 1_000_000, 1_500_000],
            )
            self.assertEqual(sum(row[4] is not None for row in normal), 15)
            self.assertEqual(
                (result["downloads"], result["reviewed"], result["clips"]), (2, 0, [])
            )
            self.assertEqual(result["coverage"]["mode"], "full")
            self.assertEqual(
                result["replay"]["parts"],
                [{"start": 0, "seconds": 2}, {"start": 2, "seconds": 3}],
            )
            self.assertEqual(decode(first), list(range(3596, 3600)))
            self.assertEqual(decode(second), list(range(4000, 4030)))
            self.assertEqual(authorize(api, offer["key"], True), 204)
            self.assertEqual(api.run(job), 202)
            self.assertEqual(api.status(), result)
            adapter.quote.assert_called_once_with(
                "test-rink", "test-ice", (START - 2) * 1000, (START + 3) * 1000, view="pano"
            )
            adapter.download.assert_called_once()
            for name in ("0.mp4", "1.json"):
                self.assertEqual(
                    api.call("GET", "/replay/" + name, auth="Bearer wrong"), (401, b"")
                )
            for name in (
                "-1.mp4",
                "00.json",
                "2.mp4",
                "2.json",
                "0.json?x",
                "%30.mp4",
                "0.mp4/..",
                "index.json",
                "../raw/0",
                "0.MP4",
                "0.mp4.json",
            ):
                self.assertEqual(api.call("GET", "/replay/" + name), (404, b""))

    def test_declined_or_truncated_recording_never_reaches_review_or_playback(self) -> None:
        job = recording()
        adapter = self.client.return_value
        adapter.quote.return_value = quoted(job)

        def download(quote: Quote, raw: Path, **limits: int) -> tuple[Recording, ...]:
            path = raw / "private.mp4"
            size = path.write_bytes(self.pano[:32])
            return (Recording(path, quote.blocks[0], size, "digest", 30),)

        adapter.download.side_effect = download
        for allow, error in ((False, "recording_conflict"), (True, "invalid_video")):
            with self.subTest(allow=allow), self.service() as api:
                self.assertEqual(api.run(job), 202)
                self.assertEqual(authorize(api, pending(api)["key"], allow), 204)
                result = api.finish()
                self.assertEqual((result["state"], result["error"]), ("failed", error))
                self.assertEqual(result["downloads"], int(allow))
                self.assertIs(result["committed"], allow)
                self.assertFalse(result["uncertain"])
                self.assertEqual(adapter.download.call_count, int(allow))
                self.review.assert_not_called()
                self.absent(api)
                self.assertEqual(list(api.server.root.iterdir()), [])

    def test_master_requires_verified_aspect_and_uses_only_its_own_observations(self) -> None:
        job = recording(feeds=[PANO, GOALIE])
        adapter = self.client.return_value
        adapter.quote.return_value = quoted(job)
        with tempfile.TemporaryDirectory() as directory:
            barcode = synthetic(Path(directory) / "provider.mp4", 40, "10").read_bytes()

        def download(quote: Quote, raw: Path, **limits: int) -> tuple[Recording, ...]:
            path = raw / "private.mp4"
            path.write_bytes(provider)
            return (Recording(path, quote.blocks[0], len(provider), "digest", 30),)

        adapter.download.side_effect = download
        for verified, provider in ((True, barcode), (False, self.film)):
            with self.subTest(verified=verified), self.service() as api:
                self.assertEqual(api.call("PUT", "/input/0", self.pano)[0], 204)
                self.assertEqual(api.call("PUT", "/input/1", self.film)[0], 204)
                self.assertEqual(api.run(job), 202)
                self.assertEqual(authorize(api, pending(api)["key"], True), 204)
                ((movie, ticks),) = self.archive(api, api.finish(), 2)
                if verified:
                    # Uploaded skater boxes at the same instant must not steer the barcode.
                    self.assertEqual(decode(movie), list(range(10, 30)))
                    self.assertTrue(all(t[4] == [] for t in ticks))
                else:
                    # The provider label alone cannot override a verified 2:1 upload.
                    self.assertEqual(inspect(movie)["streams"][0]["width"], 640)
                    self.assertTrue(any(t[4] for t in ticks))

    def test_scrimmage_skater_contact_resets_at_a_real_camera_gap(self) -> None:
        job = request(
            kind="scrimmage",
            numbers=[{"number": 12, "goalie": False}],
            feeds=[{**PANO, "offset": -0.2, "seconds": 8}],
            endsAt=START + 8,
        )
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "generated.mp4"
            _movie(path, size="640:320", count=40, gap=True)
            film = path.read_bytes()
        with self.service() as api:
            result = self.upload(api, job, film)
            (_, before), (_, after) = self.archive(api, result, 8)
            self.assertEqual(result["clips"], [])
            self.assertEqual(
                result["replay"]["parts"],
                [{"start": 0, "seconds": 1.4}, {"start": 5.4, "seconds": 2.4}],
            )
            for ticks in (before, after):
                (spot,) = ticks[0][4]
                self.assertEqual(spot[9], 0)
                self.assertTrue(any(s[9] == 1 for t in ticks for s in t[4] or []))
            self.assertNotEqual(before[-1][4][0][0], after[0][4][0][0])

    def test_uploaded_pano_wins_over_flat_rink_and_goalie_regardless_of_order(self) -> None:
        for i in (0, 2):
            feeds = [FEED, GOALIE]
            films = [self.film, self.film]
            feeds.insert(i, PANO)
            films.insert(i, self.pano)
            with self.subTest(pano=i), self.service() as api:
                result = self.upload(api, request(feeds=feeds), *films)
                ((_, ticks),) = self.archive(api, result, 60)
                self.assertEqual(result["coverage"]["mode"], "clips")
                self.assertEqual(len(ticks), 20)
                self.assertTrue(any(t[4] for t in ticks))
                self.assertEqual(result["replay"]["parts"], [{"start": 0, "seconds": 4}])

    def test_auto_needs_both_a_marked_source_and_the_native_projection(self) -> None:
        for feed, movie in ((PANO, self.film), (FEED, self.pano)):
            with self.subTest(feed=feed), self.service() as api:
                result = self.upload(api, request(feeds=[feed]), movie)
                self.assertEqual(result["state"], "complete", result)
                self.assertNotIn("lens", result["replay"])
                self.assertEqual(api.call("GET", "/replay/0.mp4")[0], 200)
                self.assertEqual(api.call("GET", "/replay/0.json"), (404, b""))

    def test_no_archive_for_practice_goalie_only_or_unconfirmed_scouting(self) -> None:
        for job, film in (
            (request(feeds=[PANO], kind="practice"), self.pano),
            (request(feeds=[GOALIE]), self.film),
            (request(feeds=[PANO], level="medium", jerseyColors=None), self.pano),
        ):
            with self.subTest(kind=job["kind"], level=job["level"]), self.service() as api:
                result = self.upload(api, job, film)
                self.assertEqual(result["state"], "complete", result)
                self.assertNotIn("replay", result)
                self.absent(api)
                if job["level"] == "medium":
                    self.assertTrue(self.review.call_args.args[0])
                    self.assertEqual(result["clips"], [])
                    self.assertFalse(result["cache"])

    def test_scout_replay_and_tracking_share_only_published_half_open_windows(self) -> None:
        job = request(
            level="deep",
            endsAt=START + 200,
            feeds=[{**PANO, "seconds": 201}],
            footageMinutes=4,
            maxClips=4,
            openaiMicros=4 * 69_000,
        )
        with tempfile.TemporaryDirectory() as directory:
            film = synthetic(Path(directory) / "scout.mp4", 1005, "5").read_bytes()
        with self.service() as api, patch("vision.process", side_effect=scouting_scan):
            result = self.upload(api, job, film)
            files = self.archive(api, result, 200)
            self.assertEqual(result["reviewed"], 3)
            self.assertNotIn("crossChecks", result)
            self.assertEqual(
                (result["openaiMicros"], result["verificationMicros"]), (3 * 5700, 3 * 3800)
            )
            self.assertEqual({c["start"] for c in result["clips"]}, {0, 65, 196})
            self.assertEqual(api.call("GET", "/clip/cut-130"), (404, b""))
            # These grants overlap, but [129,136) and [200,201) are never visible.
            grants = [(0, 64), (5, 129), (136, 200)]
            readers: list[list[int]] = [[], [], []]
            union = []
            for part, (movie, ticks) in zip(result["replay"]["parts"], files, strict=True):
                frames = decode(movie)
                start, end = part["start"], part["start"] + part["seconds"]
                for (lo, hi), reader in zip(grants, readers, strict=True):
                    if lo <= start and end <= hi + 1e-6:
                        reader.extend(frames)
                for frame, tick in zip(frames, ticks, strict=True):
                    (spot,) = tick[4]
                    self.assertNotEqual(spot[0], 987654)
                    self.assertEqual(spot[1], 525 + frame)
                    self.assertEqual(spot[9], int(frame not in (0, 25, 320, 680)))
                union.extend(frames)
            for (lo, hi), reader in zip(grants, readers, strict=True):
                self.assertEqual(reader, list(range(lo * 5, hi * 5)))
            self.assertEqual(union, list(range(645)) + list(range(680, 1000)))

    def test_malformed_or_ineligible_inputs_fail_before_review(self) -> None:
        for job, film, error in (
            (request(feeds=[PANO]), b"private-broken-video", "invalid_video"),
            (request(feeds=[{**PANO, "panorama": 1}]), self.pano, "invalid_input"),
            (request(feeds=[{**GOALIE, "panorama": True}]), self.pano, "invalid_input"),
            (request(feeds=[GOALIE], kind="scrimmage"), self.film, "invalid_input"),
            (
                request(
                    feeds=[PANO], kind="scrimmage", numbers=[{"number": 1, "goalie": True}]
                ),
                self.pano,
                "invalid_numbers",
            ),
        ):
            with self.subTest(error=error), self.service() as api:
                result = self.upload(api, job, film)
                self.assertEqual((result["state"], result["error"]), ("failed", error))
                self.assertFalse(result["committed"])
                self.assertFalse(result["uncertain"])
                self.absent(api)
                self.assertEqual(list(api.server.root.iterdir()), [])
        self.review.assert_not_called()
        self.client.assert_not_called()

    def test_failure_after_map_write_never_publishes_or_keeps_partial_media(self) -> None:
        responses = []

        def fail(
            index: Record, rows: list[Observation], dest: Path, *, pano: bool, **said: Any
        ) -> None:
            direct_replay(index, rows, dest, pano=pano, **said)
            for ext in ("mp4", "json"):
                file = dest / f"0.{ext}"
                responses.append((file.is_file(), api.call("GET", f"/replay/{file.name}")))
            raise OSError("private-map-error")

        with (
            self.service() as api,
            patch("processor.replay_delivery.direct_replay", side_effect=fail),
        ):
            result = self.upload(api, request(feeds=[PANO]), self.pano)
            self.assertEqual(responses, [(True, (404, b""))] * 2)
            self.assertEqual(
                (result["state"], result["error"]), ("failed", "processing_failed")
            )
            self.assertNotIn("replay", result)
            self.assertTrue(result["committed"])
            self.assertFalse(result["uncertain"])
            self.assertEqual(result["openaiMicros"], 5700)
            self.assertNotIn("verificationMicros", result)
            self.absent(api)
            self.assertEqual(list(api.server.root.iterdir()), [])
