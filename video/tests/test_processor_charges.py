"""Acquisition boundaries and separate download and provider accounting."""

from __future__ import annotations

import io
import json
import subprocess
from contextlib import redirect_stderr
from dataclasses import replace
from pathlib import Path
from unittest.mock import MagicMock, patch

import reviewer
import vision
from livebarn import Block, LiveBarnError, Quote, Recording, plan_blocks
from livebarn.catalog import Location, select
from livebarn.planning import milliseconds
from processor.contract import JobError, validate
from processor.job import execute
from processor.media import Usage, _authorize, _validate_blocks
from processor.pieces import Block as Half
from reviewer.contract import Record
from test_livebarn import EARLY, ON_THE_HOUR, evening
from test_processor import FEED, START, Local, Offline, request, synthetic
from vision import detection
from vision.media import probe


def recording(**overrides: object) -> Record:
    return request(
        **{
            "feeds": [],
            "recording": {"view": "pano", "venue": "test-rink", "surface": "test-ice"},
            "startsAt": START + 1,
            "endsAt": START + 3,
            "downloads": 1,
            "livebarnEmail": "mock-account",
            "livebarnPassword": "mock-password",
            **overrides,
        }
    )


def quoted(job: Record, remaining: int = 120, blocks: tuple[Block, ...] = ()) -> Quote:
    start, end = job["startsAt"] * 1000, job["endsAt"] * 1000
    return Quote(42, 56, "pano", blocks or plan_blocks(start, end), remaining, start, end)


def pending(api: Local) -> Record:
    with api.server.lock:
        api.server.lock.wait_for(lambda: api.server.status["state"] != "running")
    # Validate fields directly. A random key can contain any of Local.status's sentinel words.
    code, body = api.call("GET", "/status")
    status: Record = json.loads(body)
    assert code == 200 and set(status) == {"state", "venue", "surface", "view", "blocks", "key"}
    assert status["state"] == "recording", status
    return status


def authorize(api: Local, key: str, allow: bool) -> int:
    body = json.dumps({"key": key, "allow": allow}).encode()
    return api.call("POST", "/authorize", body)[0]


class ChargeTests(Offline):
    def test_a_half_hour_counts_once_however_it_is_rounded(self) -> None:
        for minutes, limit, downloads in [
            (0, 3, 0), (29, 1, 1), (31, 1, 1), (87, 3, 3), (93, 3, 3),
            (28, 1, None), (45, 3, None), (94, 3, None), (120, 3, None), (True, 3, None),
        ]:  # fmt: skip
            with self.subTest(minutes=minutes, limit=limit):
                usage = Usage()
                if downloads is None:
                    with self.assertRaisesRegex(JobError, "charge_unconfirmed"):
                        usage.debited(minutes, limit)
                else:
                    usage.debited(minutes, limit)
                    self.assertEqual(usage.downloads, downloads)

    def test_a_recording_may_end_or_begin_a_moment_inside_the_game(self) -> None:
        end = 3_600_000

        def blocks(late: int = 0, short: int = 0, cut: int = 0) -> tuple:
            """Two recordings: the film begins `late` into the game and ends `short` of its end,
            with the second recording. `cut` stops it `cut` before that recording does."""
            turn = late + 1_800_000
            stops = end - short if short else turn + 1_800_000
            until = end - short - cut - turn
            return Block(late, turn, 0, 1_800_000), Block(turn, stops, 0, until)

        for given in (blocks(), blocks(short=30_000), blocks(late=30_000)):
            _validate_blocks(given, 0, end)
        first, second = blocks()
        trimmed = Block(0, 1_800_000, 5_000, 1_800_000)
        # More than a moment, and a film that stops or begins inside its recording.
        for given in (
            blocks(short=30_001),
            blocks(late=30_001),
            (first, replace(second, trim_end_ms=second.trim_end_ms - 5_000)),
            (trimmed, second),
        ):
            with self.subTest(given=given), self.assertRaisesRegex(JobError, "incomplete"):
                _validate_blocks(given, 0, end)

    def test_a_game_to_the_half_hour_is_paid_for_its_half_hours_alone(self) -> None:
        start, end = map(milliseconds, ON_THE_HOUR)
        media = select(
            evening(*EARLY),
            Location(1, 12, "America/Los_Angeles"),
            5,
            plan_blocks(start, end),
        )
        quote = Quote(42, 56, "pano", tuple(m.block for m in media), 60, start, end)
        job = recording(startsAt=start // 1000, endsAt=end // 1000, downloads=2)
        client, gate = MagicMock(), MagicMock()
        client.quote.return_value = quote
        gate.request_recording.return_value = True
        # As they come back from the store: none, the first, both.
        handed = [Half(0, 1794.7), Half(1794.7, 1799.9)]
        with (
            patch("processor.media.sign_in"),
            patch("processor.media.LiveBarn", return_value=client),
        ):
            for count in (0, 1, 2):
                with self.subTest(handed=count):
                    self.assertEqual(
                        _authorize(job, 1 << 30, gate, handed[:count]), (client, quote)
                    )

    def test_a_camera_that_stopped_inside_a_half_hour_is_asked_again(self) -> None:
        # A game to 23:45. The second recording ends 20 s before that.
        start, end = map(milliseconds, ("2026-06-30T23:00", "2026-06-30T23:45"))
        listed = evening(("06-30T23:00:00", 1800.0), ("06-30T23:30:00", 880.0))

        def quote(venue, surface, since, until, *, view):
            location = Location(1, 12, "America/Los_Angeles")
            media = select(listed, location, 5, plan_blocks(since, until))
            return Quote(42, 56, "pano", tuple(m.block for m in media), 60, since, until)

        client, gate = MagicMock(), MagicMock()
        client.quote.side_effect = quote
        job = recording(startsAt=start // 1000, endsAt=end // 1000, downloads=2)
        with (
            patch("processor.media.sign_in"),
            patch("processor.media.LiveBarn", return_value=client),
            self.assertRaisesRegex(LiveBarnError, "not_ready"),
        ):
            _authorize(job, 1 << 30, gate, [])
        gate.request_recording.assert_not_called()

    def test_malformed_or_unfunded_requests_never_acquire_or_dispatch(self) -> None:
        for job in (
            recording(maxClips=0),
            recording(footageMinutes=0),
            recording(footageMinutes=241),
            recording(downloads=True),
            recording(downloads=0),
            recording(startsAt=START - 1),
            recording(openaiMicros=68_999),
            recording(openaiMicros=True),
            recording(screenWindows=1, profile="other", openaiMicros=99_000),
            recording(openaiKey="fixture"),
            recording(upgrade=True),
            recording(kind="scrimmage", numbers=[{"number": 1, "goalie": True}]),
            recording(kind="scrimmage", feeds=[{**FEED, "angle": "goalie"}]),
            recording(level="medium", numbers=[{"number": 1, "goalie": False}]),
            recording(level="medium", kind="practice"),
            recording(level="medium", reviewClips=1),
            recording(feeds=[{**FEED, "offset": float("nan")}]),
            recording(feeds=[{**FEED, "seconds": -10}]),
            recording(numbers=[{"number": 10, "goalie": False, "personId": "private"}]),
            recording(userId="private"),
        ):
            with self.service() as api:
                state = execute(api.server.root, job)
                self.assertEqual(state["state"], "failed", state)
                self.assertFalse(state["uncertain"])
                self.assertFalse(state["committed"])
                self.assertEqual(state["openaiMicros"], 0)
        self.client.assert_not_called()
        self.review.assert_not_called()

    def test_legacy_fields_fail_before_recording_even_with_sufficient_funding(self) -> None:
        for field, value in (
            ("anthropicKey", "mock-second"),
            ("anthropicMicros", 0),
            ("anthropicMicros", 36_000),
            ("pairedReview", True),
            ("pairedReview", False),
            ("verificationMicros", 23_000),
        ):
            with self.subTest(field=field, value=value), self.service() as api:
                job = recording(**{field: value})
                self.assertEqual(api.run(job), 202)
                result = api.finish()
                self.assertEqual(
                    result,
                    {
                        "state": "failed",
                        "error": "invalid_job",
                        "uncertain": False,
                        "committed": False,
                        "downloads": 0,
                        "openaiMicros": 0,
                        "protocol": 3,
                    },
                )
                self.assertEqual(api.run(job), 202)
                self.assertEqual(api.status(), result)
        self.login.assert_not_called()
        self.client.assert_not_called()
        self.review.assert_not_called()

    def test_a_job_that_brings_its_own_token_is_refused(self) -> None:
        with self.assertRaisesRegex(JobError, "invalid_job"):
            validate({**recording(), "livebarnToken": "mock-recording"})

    def test_saved_pieces_stand_in_for_a_purchase(self) -> None:
        job = recording()
        job["recording"] = {**job["recording"], "view": "pano"}
        job["downloads"] = 0
        for key in ("livebarnEmail", "livebarnPassword"):
            job.pop(key, None)
        piece = {"offset": -5.5, "seconds": 1800}
        validate({**job, "saved": [piece]})
        for change in (
            {"saved": []},
            {"saved": [piece] * 13},
            {"saved": [{**piece, "angle": "rink"}]},
            {"saved": [{**piece, "seconds": 0}]},
            {"saved": [{**piece, "seconds": 5}]},
            {"saved": [{**piece, "offset": 60 * 600}]},
            {"saved": [piece], "downloads": 1},
            {"saved": [piece], "recording": {**job["recording"], "view": "auto"}},
            {},
        ):
            with self.subTest(change=change), self.assertRaises(JobError):
                validate({**job, **change})

    def test_a_refused_sign_in_logs_its_step_and_nothing_else(self) -> None:
        error = LiveBarnError("unauthorized")
        error.step = "password"
        self.login.side_effect = error
        with (
            patch.object(detection, "_asked", set()),
            patch.object(detection.chip, "HERE", True),
            redirect_stderr(io.StringIO()) as log,
            self.service() as api,
        ):
            self.assertEqual(api.run(recording()), 202)
            state = api.finish()
        self.assertEqual((state["error"], state["committed"]), ("unauthorized", False))
        # And the job's step times; on a chip, that it had no use for a finder.
        refused, steps, finder = log.getvalue().splitlines()
        self.assertEqual(refused, "livebarn_refused_password")
        self.assertTrue(steps.startswith("film_times "))
        self.assertEqual(finder, "finder_not_needed")

    def test_validate_all_real_upload_durations_and_indices_before_login(self) -> None:
        for index, seconds, body in ((0, 1, self.film), (1, 4, self.film), (0, 4, b"invalid")):
            with self.service() as api:
                self.assertEqual(api.call("PUT", f"/input/{index}", body)[0], 204)
                self.assertEqual(
                    api.run(
                        recording(
                            feeds=[{**FEED, "seconds": seconds}],
                        )
                    ),
                    202,
                )
                state = api.finish()
                self.assertIn(state["error"], ("input_limit", "invalid_input", "invalid_video"))
                self.assertFalse(state["committed"])
        self.login.assert_not_called()
        self.client.assert_not_called()
        self.review.assert_not_called()

    def test_utc_intersections_muted_and_aligned_with_uploaded_angle(self) -> None:
        job = recording(
            startsAt=START - 2,
            endsAt=START + 2,
            downloads=2,
            feeds=[{**FEED, "angle": "goalie", "offset": -0.5}],
        )
        quote = quoted(job)
        adapter = self.client.return_value
        adapter.quote.return_value = quote

        def download(
            offer: Quote, raw: Path, max_minutes: int, max_bytes: int
        ) -> tuple[Recording, ...]:
            self.assertIs(offer, quote)
            self.assertEqual(max_minutes, 60)
            self.assertEqual(max_bytes, 8 * 1024**3 - len(self.film))
            first, second = raw / "first.mp4", raw / "second.mp4"
            subprocess.run(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-nostdin",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=red:s=64x64:r=2:d=1800",
                    "-c:v",
                    "libx264",
                    "-threads",
                    "1",
                    str(first),
                ],
                check=True,
            )
            second.write_bytes(self.film)
            return tuple(
                Recording(path, block, path.stat().st_size, "digest", 30)
                for path, block in zip((first, second), offer.blocks, strict=True)
            )

        adapter.download.side_effect = download

        def scan(inputs: list[Record], root: Path, options: Record, **_: object) -> Record:
            self.assertEqual(options["coverage"], "full")
            self.assertEqual(
                [(f["angle"], f["offset"]) for f in inputs],
                [("goalie", -0.5), ("rink", 0), ("rink", 2)],
            )
            for source in inputs[1:]:
                self.assertEqual(probe(0, source).duration_ms, 2000)
                info = subprocess.check_output(
                    [
                        "ffprobe",
                        "-v",
                        "error",
                        "-show_entries",
                        "stream=codec_type",
                        "-of",
                        "json",
                        source["path"],
                    ]
                )
                self.assertEqual(json.loads(info)["streams"], [{"codec_type": "video"}])
            raise vision.VisionError("vision_failed")

        with self.service() as api, patch("vision.process", side_effect=scan):
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(job), 202)
            self.assertEqual(authorize(api, pending(api)["key"], True), 204)
            state = api.finish()
            self.assertEqual(state["error"], "vision_failed", state)
            self.assertEqual(state["downloads"], 2)
            self.assertTrue(state["committed"])
            self.assertFalse(state["uncertain"])
            self.login.assert_called_once_with("mock-account", "mock-password")
            adapter.quote.assert_called_once_with(
                "test-rink",
                "test-ice",
                (START - 2) * 1000,
                (START + 2) * 1000,
                view="pano",
            )
            adapter.download.assert_called_once()

    def test_fractional_frame_rate_never_overruns_reserved_window(self) -> None:
        job = recording()
        adapter = self.client.return_value
        adapter.quote.return_value = quoted(job)

        def download(offer: Quote, raw: Path, **kwargs: int) -> tuple[Recording, ...]:
            path = raw / "block.mp4"
            film = synthetic(path, "30000/1001")
            return (Recording(path, offer.blocks[0], len(film), "digest", 30),)

        adapter.download.side_effect = download
        with self.service() as api:
            self.assertEqual(api.run(job), 202)
            self.assertEqual(authorize(api, pending(api)["key"], True), 204)
            state = api.finish()
            self.assertEqual(state["state"], "complete", state)
            self.assertEqual(state["downloads"], 1)
            self.assertLessEqual(state["coverage"]["seconds"], 2)
            self.assertGreater(state["coverage"]["seconds"], 1.93)
            self.login.assert_called_once_with("mock-account", "mock-password")

    def test_unaffordable_or_unrepresentable_quotes_do_not_charge(self) -> None:
        job = recording()
        base = START * 1000
        adapter = self.client.return_value
        for offer in (
            quoted(job, remaining=29),
            quoted(job, blocks=(Block(base, base + 120_000, 1000, 3000),)),
            quoted(job, blocks=(Block(base, base + 1_800_000, 1000, 2000),)),
            quoted(
                job,
                blocks=(
                    Block(base, base + 1_800_000, 1000, 2000),
                    Block(base + 2000, base + 1_802_000, 0, 1000),
                ),
            ),
        ):
            adapter.quote.return_value = offer
            with self.service() as api:
                self.assertEqual(api.run(job), 202)
                state = api.finish()
                self.assertEqual(state["state"], "failed")
                self.assertFalse(state["committed"])
                self.assertEqual(state["downloads"], 0)
        adapter.download.assert_not_called()

    def test_partial_unknown_and_unrepresentable_download_debits(self) -> None:
        job = recording(startsAt=START - 1, downloads=2)
        adapter = self.client.return_value
        adapter.quote.return_value = quoted(job)
        for minutes, unknown in ((30, True), (30, False), (0, True), (12, False)):
            error = LiveBarnError("incomplete")
            error.charged_minutes, error.uncertain = minutes, unknown
            adapter.download.side_effect = error
            with self.service() as api:
                self.assertEqual(api.run(job), 202)
                self.assertEqual(authorize(api, pending(api)["key"], True), 204)
                result = api.finish()
                self.assertEqual(result["downloads"], minutes // 30)
                self.assertEqual(result["uncertain"], unknown or minutes == 12)
                self.assertEqual(result["committed"], minutes > 0)
                self.assertEqual(api.run(job), 202)
        self.assertEqual(adapter.download.call_count, 4)
        self.review.assert_not_called()

    def test_provider_floor_survives_abstention_error_or_unexpected_exception(self) -> None:
        failed = reviewer.ReviewError("unknown_debit", uncertain=True)
        failed.openaiMicros = 3800
        known = reviewer.ReviewError("invalid_response")
        known.openaiMicros, known.verificationMicros = 5700, 3800
        for error, total, uncertain in (
            (failed, 3800, True),
            (known, 5700, False),
            (RuntimeError("private input"), 0, True),
        ):
            self.review.reset_mock()
            self.review.side_effect = error
            with self.service() as api:
                self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
                self.assertEqual(api.run(request()), 202)
                result = api.finish()
                self.assertEqual(result["state"], "failed")
                self.assertEqual(result["openaiMicros"], total)
                self.assertNotIn("verificationMicros", result)
                self.assertEqual(result["uncertain"], uncertain)
                self.assertTrue(result["committed"])
                self.assertEqual(list(api.server.root.iterdir()), [])
                self.assertEqual(api.run(request()), 202)
                self.assertEqual(api.status(), result)
                self.review.assert_called_once()
