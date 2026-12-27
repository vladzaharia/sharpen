"""Synthetic job clocks for routing, stronger review and private replay delivery."""

from __future__ import annotations

from concurrent.futures import wait
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest import TestCase
from unittest.mock import Mock, patch

import reviewer
from app import OPENAI, SOL, TERRA, asking, through
from processor import job
from processor.contract import JobError
from processor.media import Halves
from processor.replay_delivery import OwnArchive
from processor.screening import Screening
from reviewer.contract import Record, ReviewError
from test_processor import FEED, START, answer, request
from test_replay_encoder import clip
from test_reviewer import jpeg
from vision.record.build import PUCK_SECONDS
from vision.screen import Still, Window

ORIGIN = 1_000
DEADLINE = ORIGIN + 10_800
SCOUTS = (("medium", 80), ("deep", 120))
PAIR = [(url, model) for model in (TERRA, SOL) for url in (OPENAI + "/input_tokens", OPENAI)]


def screened(level: str, count: int, seconds: int = 5400) -> Record:
    windows = (seconds + 7) // 8
    screening = ((windows + 3) // 4) * 3000
    return request(
        level=level,
        endsAt=START + seconds,
        feeds=[{**FEED, "seconds": seconds}],
        footageMinutes=(seconds + 59) // 60,
        windowSeconds=10800,
        maxClips=count,
        screenWindows=windows,
        openaiMicros=count * 69_000 + screening,
    )


def candidate(root: Path, start: int) -> Record:
    times = [start + t for t in (1, 5, 9)]
    key = f"cut-{start}"
    (root / key).mkdir()
    for i in range(3):
        (root / key / f"{i}.jpg").write_bytes(jpeg(i))
    (root / key / "clip.mp4").touch()
    return {
        **clip(start, start + 10),
        "id": key,
        "quality": 90,
        "path": f"{key}/clip.mp4",
        "frames": [{"at": t, "path": f"{key}/{i}.jpg"} for i, t in enumerate(times)],
        "tracks": [
            {"side": "home", "observations": [{"at": t} for t in times], "sideEvidence": times}
        ],
    }


class ScreenClockTests(TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("network")))
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.archive = OwnArchive(self.root / "replay")

    def test_only_one_possible_scout_window_reserved_before_any_claim(self) -> None:
        for level, count in SCOUTS:
            with self.subTest(level=level):
                order = screened(level, count)
                self.assertEqual(
                    job._review_until(order, DEADLINE, self.archive, count), DEADLINE - 510
                )
                self.assertIsNone(job._review_until(order, None, self.archive, count))
                del order["screenWindows"]
                # Unscreened orders still use their original fixed encoding allowance.
                self.assertEqual(
                    job._review_until(order, DEADLINE, self.archive, 2), DEADLINE - 150 - 720
                )

    def test_practice_cache_upgrade_and_finished_master_need_only_delivery(self) -> None:
        practice = screened("own", 1) | {"kind": "practice"}
        upgrade = request(level="deep", upgrade=True, feeds=[], footageMinutes=0)
        for order in (practice, upgrade):
            self.assertEqual(
                job._review_until(order, DEADLINE, self.archive, 1), DEADLINE - 150
            )
        self.archive.index = {"parts": [{"start": 0, "seconds": 60}]}
        self.assertEqual(
            job._review_until(request(archiveFirst=True), DEADLINE, self.archive, 1),
            DEADLINE - 150,
        )

    def test_an_archive_first_replay_takes_no_time_after_the_search(self) -> None:
        # Nothing is indexed yet when the search's end is chosen.
        order = request(archiveFirst=True)
        self.assertEqual(
            job._review_until(order, DEADLINE, self.archive, 80), DEADLINE - 150
        )

    def test_short_window_declined_before_acquisition_but_exact_fit_admitted(self) -> None:
        # One 135 s routing wave, one 195 s pair, delivery and any first scout context.
        for order, minimum in (
            (screened("medium", 80), 840),
            (screened("deep", 120, 60), 600),
            (screened("own", 1) | {"kind": "practice"}, 600),
        ):
            with (
                self.subTest(level=order["level"]),
                TemporaryDirectory() as folder,
                patch("processor.job.acquire", side_effect=JobError("at_ingest")) as acquire,
            ):
                root = Path(folder)
                short = job.execute(root, {**order, "windowSeconds": minimum - 1})
                self.assertEqual(short["error"], "timeout")
                self.assertFalse(short["committed"])
                acquire.assert_not_called()
                exact = job.execute(root, {**order, "windowSeconds": minimum})
                self.assertEqual(exact["error"], "at_ingest")
                acquire.assert_called_once()

    def test_scout_budget_is_the_clipped_union_in_any_review_order(self) -> None:
        # Two end windows, overlapping and nested middle windows, and a gap.
        retained = [
            clip(5390, 5400),
            clip(320, 330),
            clip(0, 10),
            clip(200, 210),
            clip(500, 510, "goalie"),
            clip(5400, 5410),
        ]
        for level, count in SCOUTS:
            until = partial(job._scout_until, screened(level, count), DEADLINE)
            for rows in (retained, retained[::-1]):
                # [0,70), [140,390), [5330,5400). Nested context adds nothing.
                self.assertEqual(until(rows, clip(250, 255)), DEADLINE - 150 - 2 * 390)
                # An additional [65,195.25) bridges the 70-second gap.
                self.assertEqual(until(rows, clip(125, 135.25)), DEADLINE - 150 - 2 * 460)
                self.assertEqual(until(rows, clip(450.25, 460.5)), DEADLINE - 150 - 2 * 520.25)

    def test_first_pair_checks_current_context_before_token_preflight(self) -> None:
        order = screened("deep", 120)
        options = {**order, "scoutUntil": partial(job._scout_until, order, DEADLINE)}
        # This ten-second clip at the buzzer can retain exactly 70 seconds.
        last = DEADLINE - 150 - 2 * 70 - 195
        proposal = candidate(self.root, 5390)
        transport = Mock(side_effect=answer)
        with (
            patch("reviewer.monotonic", return_value=last + 0.000001),
            self.assertRaisesRegex(ReviewError, "timeout"),
        ):
            reviewer.review([proposal], self.root, options, ask=through(transport))
        transport.assert_not_called()
        # A longer, ineligible context must not consume time or stop the eligible pair.
        skipped = {**candidate(self.root, 400), "tracks": []}
        # With exactly 195, 162, 98 and 65 seconds left, each request may start.
        with patch("reviewer.monotonic", side_effect=[last, last + 33, last + 97, last + 130]):
            result = reviewer.review(
                [skipped, proposal], self.root, options, ask=through(transport)
            )
        self.assertEqual(result["reviewed"], 1)
        self.assertEqual(
            [(c.args[0], c.args[2]["model"]) for c in transport.call_args_list], PAIR
        )
        self.assertEqual((result["openaiMicros"], result["verificationMicros"]), (5700, 3800))

    def searched_beside(
        self, order: Record, released: str
    ) -> tuple[list[object], float | None]:
        """An archive-first job whose recording ends when `released` happens: what the
        search saw of the recording, and until when its ranking may run.

        `self.kept`: whether windows could be ranked beside the search, before the recording,
        during it and after it.
        """
        events = {name: Event() for name in ("awaited", "ranked", "made")}
        seen: list[object] = []
        ends: list[float | None] = []

        def prepare(*_: object) -> None:
            seen.append("started")
            seen.append(events[released].wait(30))

        def awaited(*args: object) -> object:
            events["awaited"].set()
            return wait(*args)

        def scan(
            inputs: list[Record],
            root: Path,
            options: Record,
            *,
            screening: Screening,
            recording: object,
            **_: object,
        ) -> Record:
            seen.append("timed")
            self.kept = [screening.kept()]
            recording(events["made"].set)
            ends.append(screening.ready())
            self.kept.append(screening.kept())
            events["ranked"].set()
            seen.append(events["made"].wait(30))
            self.kept.append(screening.kept())
            raise JobError("invalid_coverage")

        with (
            TemporaryDirectory() as folder,
            patch("processor.job.monotonic", return_value=ORIGIN),
            patch("processor.job.wait", side_effect=awaited),
            patch("processor.job.acquire", return_value=[]),
            patch("processor.job.cameras", return_value=(set(), {0})),
            patch.object(OwnArchive, "prepare", prepare),
            patch("vision.process", side_effect=scan),
        ):
            root = Path(folder).resolve()
            (root / "raw").mkdir()
            job.execute(root, {**order, "archiveFirst": True})
        return seen, ends[0]

    def test_a_stand_by_leaves_the_clips_their_end(self) -> None:
        order = {**screened("own", 40, seconds=28 * 60), "windowSeconds": 3600}
        ends = []
        for waited in (0, 20):
            now = [ORIGIN]

            def stand_by(*_: object, now: list[int] = now, waited: int = waited) -> bool:
                now[0] += waited
                return True

            def scan(*_: object, export_in: float, now: list[int] = now, **__: object) -> Record:
                ends.append(now[0] + export_in)
                raise JobError("invalid_coverage")

            with (
                self.subTest(waited=waited),
                TemporaryDirectory() as folder,
                patch("processor.job.monotonic", lambda now=now: now[0]),
                patch("processor.job.acquire", return_value=[]),
                patch("processor.job.cameras", return_value=(set(), {0})),
                patch.object(OwnArchive, "prepare"),
                patch("vision.process", side_effect=scan),
            ):
                root = Path(folder).resolve()
                (root / "raw").mkdir()
                gate = Mock(stand_by=Mock(side_effect=stand_by))
                halves = Halves(fetch=True)
                job.execute(root, {**order, "archiveFirst": True}, gate, halves=halves)
                gate.stand_by.assert_called_once()
        self.assertEqual(len(ends), 2)
        self.assertEqual(ends[0], ends[1])

    def test_reading_numbers_leaves_the_clips_and_the_ranking_their_time(self) -> None:
        order = screened("own", 40, seconds=28 * 60)
        with patch("processor.job.numbers.finish_by") as until:
            self.searched_beside(order, "awaited")
        # Off the window: delivery, a pair with the record beside it, the room the last wave
        # needs, 12 clips of 9 s and one more after it, and the 18 waves of 28 minutes.
        after = 150 + 195 + 330 + 13 * 9 + 18 * 40
        until.assert_any_call(ORIGIN + 10800 - after)

    def test_the_clips_can_use_the_room_of_the_last_wave(self) -> None:
        with (
            TemporaryDirectory() as folder,
            patch("processor.job.monotonic", return_value=ORIGIN),
            patch("processor.job._candidates", side_effect=JobError("invalid_coverage")) as run,
        ):
            root = Path(folder).resolve()
            (root / "raw").mkdir()
            job.execute(root, {**screened("own", 40, seconds=28 * 60), "archiveFirst": True})
        export_by, overtime = run.call_args.args[-5:-3]
        # A pair, the time of a clip and ten seconds follow, and the record beside them.
        self.assertEqual(export_by + overtime, ORIGIN + 10800 - 150 - 205 - 9)
        self.assertEqual(overtime, 320)

    def test_the_puck_has_its_room_only_beside_a_whole_search(self) -> None:
        def room(here: bool, seconds: int, film: int = 28) -> tuple[int, float]:
            with (
                TemporaryDirectory() as folder,
                patch("processor.job.monotonic", return_value=ORIGIN),
                patch("processor.job.chip.HERE", here),
                patch("processor.job._puck_models", return_value=[object()]),
                patch("processor.job._candidates", side_effect=JobError("invalid_coverage")) as run,
            ):
                root = Path(folder).resolve()
                (root / "raw").mkdir()
                order = {**screened("own", 40, seconds=film * 60), "archiveFirst": True}
                job.execute(root, {**order, "windowSeconds": seconds})
            puck, export_by, overtime = run.call_args.args[-6:-3]
            return puck, export_by + overtime

        _, without = room(False, 10800)
        # With the puck the record needs more than the pair it is made beside.
        more = 120 + PUCK_SECONDS - 195 - 9
        self.assertEqual(room(True, 10800), (PUCK_SECONDS, without - more))
        # A window too short for the whole search and the puck.
        self.assertEqual(room(True, 2400), room(False, 2400))
        # The longest game in the two hours that a place may read: the search has its whole
        # length, and the record 360 s and the puck, less the pair beside it.
        puck, clips = room(True, 7200, 75)
        self.assertEqual((puck, clips), (PUCK_SECONDS, ORIGIN + 7200 - 150 - 205 - 405))

    def test_a_full_game_keeps_its_records_eight_minutes(self) -> None:
        with (
            TemporaryDirectory() as folder,
            patch("processor.job.monotonic", return_value=ORIGIN),
            patch("processor.job._candidates", side_effect=JobError("invalid_coverage")) as run,
        ):
            root = Path(folder).resolve()
            (root / "raw").mkdir()
            order = {**screened("own", 40, seconds=75 * 60), "windowSeconds": 6 * 3600}
            job.execute(root, {**order, "archiveFirst": True})
        export_by, overtime = run.call_args.args[-5:-3]
        self.assertEqual(export_by + overtime, ORIGIN + 6 * 3600 - 150 - 480 - 10)

    def test_the_recording_starts_after_the_blank_looks_and_is_awaited(self) -> None:
        order = screened("own", 1, seconds=8)
        seen, _ = self.searched_beside(order, "awaited")
        self.assertEqual(seen, ["timed", "started", True, True])

    def test_a_recording_that_would_cost_clips_is_awaited_after_the_ranking(self) -> None:
        # 40 clips and four waves need 520 s; the window leaves the search 450 s.
        order = {**screened("own", 40, seconds=304), "windowSeconds": 600}
        seen, end = self.searched_beside(order, "ranked")
        self.assertEqual(seen, ["timed", "started", True, True])
        self.assertEqual(self.kept, [False, False, True])
        # The record has its 120 s beside the review. Delivery comes off the window, and one
        # clip: a wave that ends a pair before this end still leaves both their time.
        self.assertEqual(end, ORIGIN + 600 - 150 - 9)

    def test_ninety_minute_scan_and_strong_pairs_share_one_deadline(self) -> None:
        times = tuple(i * 1_000_000 + 500_000 for i in range(5400))
        stills = [Still(t, 0, "rink", b"synthetic") for t in times]
        windows = [Window(i, tuple(stills[i * 8 : i * 8 + 8]), False) for i in range(675)]
        coverage = {
            "mode": "full",
            "seconds": 5400,
            "sampledFrames": 27000,
            "complete": False,
            "intervals": [{"start": 0, "end": 5400}],
        }

        def scan(
            inputs: list[Record],
            root: Path,
            options: Record,
            *,
            screening: Screening,
            **_: object,
        ) -> Record:
            with (
                patch.object(screening.frames, "times", return_value=times),
                patch.object(screening.frames, "windows", return_value=iter(windows)),
            ):
                self.assertEqual(len(screening.rank(coverage)), 675)
            count = options["reviewClips"] if "reviewClips" in options else options["maxClips"]
            starts = [10, 300, 130, 5390, *range(500, 500 + (count - 4) * 10, 10)]
            return {"coverage": coverage, "clips": [candidate(root, t) for t in starts]}

        calls: list[tuple[str, str]] = []

        def send(url: str, headers: dict[str, str], body: Record) -> Record:
            calls.append((url, body["model"]))
            reply = answer(url, headers, body)
            if calls[-1] == (OPENAI, SOL) and calls.count((OPENAI, SOL)) == 2:
                reply["status"] = "incomplete"  # paid abstention at 300
            return reply

        # [0,80) and [70,200) share ten seconds. The third pair fits exactly
        # only if neither overlap nor abstention adds time. Either claim alone
        # would leave room for the last 70 seconds, but both together do not.
        last = DEADLINE - 150 - 2 * 200 - 195
        clock = (ORIGIN + 5400, ORIGIN + 6000, last)
        for level, count in SCOUTS:
            calls.clear()
            with (
                self.subTest(level=level),
                TemporaryDirectory() as folder,
                patch("processor.job.monotonic", return_value=ORIGIN),
                patch("processor.screening.monotonic", return_value=ORIGIN + 5400),
                # Each play has four calls. One is read at a time.
                patch("reviewer.monotonic", lambda: clock[min(len(calls) // 4, 2)]),
                patch("reviewer.TOGETHER", 1),
                patch("processor.job.acquire", return_value=[]),
                patch("vision.process", side_effect=scan),
                patch("reviewer.routing.screening_pair", return_value=(None, None, 1, 1)),
                patch(
                    "reviewer.review", wraps=asking(reviewer.review, send)
                ) as review,
                patch("processor.report.check_clip"),
                patch("processor.job.deliver", return_value=(None, [])),
            ):
                root = Path(folder).resolve()
                (root / "raw").mkdir()
                result = job.execute(root, screened(level, count))
                self.assertEqual(result["state"], "complete", result)
                offered, _, options = review.call_args.args
                self.assertEqual(len(offered), count)
                self.assertNotIn("reviewUntil", options)
                self.assertTrue(callable(options["scoutUntil"]))
                self.assertEqual(calls, PAIR * 3)
                self.assertEqual(result["reviewed"], 3)
                self.assertNotIn("crossChecks", result)
                self.assertEqual([c["id"] for c in result["clips"]], ["cut-10", "cut-130"])
                receipt = result["screening"]
                self.assertEqual((receipt["frames"], receipt["windows"]), (5400, 675))
                self.assertEqual(receipt["reviewedSeconds"], 30)
                self.assertEqual(receipt["openaiMicros"], 2 * 169)
                self.assertEqual(receipt["wideMicros"], 169)
                self.assertEqual(result["openaiMicros"], 2 * 169 + 3 * 5700)
                self.assertEqual(result["verificationMicros"], 3 * 3800)
