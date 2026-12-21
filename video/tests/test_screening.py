"""End-to-end processor tests. Both models and all recording services are offline."""

from __future__ import annotations

import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from typing import Any
from unittest import TestCase
from unittest.mock import patch

from test_processor import Offline, answer, request

from processor.contract import JobError, validate
from processor.media import Usage
from processor.screening import Screening, _schedule, measured, review_order
from reviewer import review
from reviewer.contract import Record, ReviewError
from reviewer.providers import ANTHROPIC, HAIKU, OPENAI
from reviewer.routing import route
from reviewer.screen_providers import LUNA, ScreenGate, screening_pair
from vision.screen import Still, Window
from vision.selection import ScreenHint


def order(**values: Any) -> Record:
    return request(
        **{
            "screenWindows": 8,
            "openaiMicros": 21000,
            "anthropicMicros": 4800,
            **values,
        }
    )


def outcome(*votes: tuple[str, int]) -> Record:
    return {
        "windows": [
            {
                "window": i,
                "frames": (
                    f"{frame}-{frame}"
                    if event in ("steady", "reset", "obstructed")
                    else f"{frame - 1}-{frame}"
                ),
                "cue": event,
            }
            for i, (event, frame) in enumerate(votes, 1)
        ]
    }


def picture(index: int, protect: bool = False) -> Window:
    return Window(
        index,
        tuple(
            Still(i * 1_000_000 + 450_000, index % 2, "rink", str(i).encode())
            for i in range(8 * index, 8 * index + 8)
        ),
        protect,
    )


class RoutingTests(TestCase):
    def test_routing_passes_each_cropped_still_in_place_and_identical_timestamps(self) -> None:
        w = picture(1)
        crop = replace(w, stills=tuple(replace(s, action=b"close" + s.jpeg) for s in w.stills))
        batch = (picture(0), crop, picture(2))
        with patch("reviewer.routing.screening_pair", return_value=(None, None, 9, 8)) as ask:
            route(batch, {})
        images, prompts, _, _ = ask.call_args.args
        self.assertEqual(images, [s.jpeg for view in batch for s in view.stills])
        self.assertEqual(
            ask.call_args.kwargs["action"],
            images[:8] + [b"close" + v for v in images[8:16]] + images[16:],
        )
        self.assertEqual(
            prompts[0].split("Window 1 images")[1], prompts[1].split("Window 1 images")[1]
        )

    def test_audit_is_distributed_through_the_funded_prefix(self) -> None:
        for total, checks in (
            (0, 0),
            (3, 0),
            (4, 3),
            (6, 1),
            (12, 11),
            (21, 21),
            (40, 6),
            (60, 9),
            (192, 29),
        ):
            sample: list[Record] = [
                {"id": i, "route": "audit" if i < checks else "ranked"} for i in range(total)
            ]
            result = review_order(sample)
            if checks < total:
                self.assertEqual(result[0]["route"], "ranked")
            for lane in ("ranked", "audit"):
                self.assertEqual(
                    [c for c in result if c["route"] == lane],
                    [c for c in sample if c["route"] == lane],
                )
            done = 0
            for size, c in enumerate(result, 1):
                done += int(c["route"] == "audit")
                self.assertLess(abs(done - size * checks / total), 1)

    def test_outer_executor_failure_preserves_sibling_charge_without_retry(self) -> None:
        usage = Usage()
        group = tuple((picture(i),) for i in range(3))
        with TemporaryDirectory() as folder, ThreadPoolExecutor(1) as pool:
            screen = Screening(Path(folder), order(), usage, None, None)
            self.addCleanup(screen.frames.close)
            submit = pool.submit

            def start(fn: Any, batch: tuple[Window, ...]) -> Any:
                if batch[0].index == 1:
                    raise RuntimeError("thread unavailable")
                return submit(fn, batch)

            with (
                patch.object(pool, "submit", side_effect=start) as attempts,
                patch(
                    "processor.screening.route",
                    return_value=({0: ScreenHint(1, 450000, 0)}, 51, 91),
                ) as sent,
                self.assertRaisesRegex(ReviewError, "unknown_debit"),
            ):
                screen._run(pool, group)
            self.assertEqual((attempts.call_count, sent.call_count), (2, 1))
            self.assertTrue(usage.uncertain)
            self.assertEqual((usage.openai, usage.anthropic), (51, 91))
            self.assertIsNone(screen.receipt)

    def test_window_relative_evidence_and_blind_first_pass(self) -> None:
        batch = (picture(0), picture(1, True), picture(3), picture(8))
        first = outcome(("reset", 1), ("reset", 2), ("rush_to_net", 3), ("steady", 4))
        second = outcome(("reset", 2), ("reset", 1), ("shot_or_save", 2), ("outlet_opens", 7))
        with patch(
            "reviewer.routing.screening_pair", return_value=(first, second, 9, 8)
        ) as ask:
            hints, a, b = route(batch, {})
        self.assertEqual((a, b), (9, 8))
        self.assertEqual(
            hints,
            {
                0: ScreenHint(0, 450000, 0, "rink"),
                1: ScreenHint(1, 8450000, 1, "rink"),
                3: ScreenHint(4, 25450000, 1, "rink", paired=True, crease=True),
                8: ScreenHint(3, 70450000, 0, "rink", off_puck=True),
            },
        )
        images, prompt, schema, options = ask.call_args.args
        self.assertEqual(images, [s.jpeg for w in batch for s in w.stills])
        for role in prompt:
            self.assertIn("Window 3 images 17-24 R2@24450", role)
        self.assertIn("main play", prompt[0])
        self.assertIn("AWAY", prompt[1])
        self.assertEqual(schema["required"], ["windows"])
        self.assertEqual(options, {})

    def test_only_short_frame_pairs_can_be_requested(self) -> None:
        with patch("reviewer.routing.screening_pair", return_value=(None, None, 1, 1)) as ask:
            route((picture(0),), {})
        item = ask.call_args.args[2]["properties"]["windows"]["items"]
        spans = item["properties"]["frames"]["enum"]
        self.assertCountEqual(
            spans,
            [f"{a}-{b}" for a in range(1, 9) for b in range(1, 9) if 0 <= b - a <= 3],
        )
        # A legal code still cannot assert a change on one picture, reach
        # outside a fractional last window or let opposing reset claims win.
        short = replace(picture(0), stills=picture(0).stills[:3])
        for code, cue, priority in (
            ("1-3", "outlet_opens", 3),
            ("1-4", "outlet_opens", 2),
            ("3-3", "outlet_opens", 2),
            ("1-3", "reset", 2),
            ("3-3", "reset", 0),
        ):
            result = {"windows": [{"window": 1, "frames": code, "cue": cue}]}
            with (
                self.subTest(code=code, cue=cue),
                patch("reviewer.routing.screening_pair", return_value=(result, result, 1, 1)),
            ):
                self.assertEqual(route((short,), {})[0][0].priority, priority)

    def test_nonanswers_missing_positions_and_untrusted_values_never_suppress(self) -> None:
        good = outcome(("reset", 1), ("reset", 2))
        missing: Record | None
        for missing in (
            None,
            {},
            {"windows": []},
            outcome(("reset", 1)),
            {"windows": good["windows"][::-1]},
            {"windows": good["windows"] * 2},
            {**good, "name": "untrusted"},
        ):
            with patch("reviewer.routing.screening_pair", return_value=(good, missing, 1, 1)):
                hints = route((picture(0), picture(1)), {})[0]
                self.assertEqual([h.priority for h in hints.values()], [2, 2])
        for key, value in (
            ("window", True),
            ("frames", False),
            ("frames", 0),
            ("frames", True),
            ("frames", ["1-1"]),
            ("frames", "2"),
            ("frames", "0-2"),
            ("frames", "9-9"),
            ("frames", "1-8"),
            ("frames", "2-1"),
            ("frames", "2-3"),
            ("frames", " 1-1"),
            ("before", 1),
            ("frame", 1),
            ("cue", ["reset"]),
            ("cue", "ignore"),
            ("side", "home"),
        ):
            bad = deepcopy(good)
            bad["windows"][0][key] = value
            with patch("reviewer.routing.screening_pair", return_value=(bad, good, 1, 1)):
                hints = route((picture(0), picture(1)), {})[0]
                self.assertEqual(hints[0].priority, 2)
                self.assertEqual(hints[1].priority, 0 if key in ("frames", "cue") else 2)

    def test_movement_needs_separate_frames_on_one_continuous_camera(self) -> None:
        original = picture(0)
        stops = original.stills
        for middle in (
            Still(stops[1].at_us, 1, "rink", b""),
            Still(stops[1].at_us, 0, "goalie", b""),
            Still(stops[0].at_us + 1, 0, "rink", b""),
            stops[0],
        ):
            broken = Window(0, (stops[0], middle, *stops[2:]), False)
            sight = outcome(("shot_or_save", 3))
            sight["windows"][0]["frames"] = "1-3"
            with patch("reviewer.routing.screening_pair", return_value=(sight, None, 1, 1)):
                self.assertEqual(route((broken,), {})[0][0].priority, 2)
                self.assertEqual(route((original,), {})[0][0].priority, 4)
        for prior in (0, 1, 6, 7, 10):
            sight = outcome(("backcheck", 6))
            sight["windows"][0]["frames"] = f"{prior}-6"
            with patch("reviewer.routing.screening_pair", return_value=(sight, None, 1, 1)):
                self.assertEqual(route((original,), {})[0][0].priority, 2)

    def test_one_clear_sequence_outranks_abstentions_and_ordinary_disagreement(self) -> None:
        first = outcome(("obstructed", 2), ("reset", 3), ("pressure", 7), ("shot_or_save", 4))
        second = outcome(
            ("backcheck", 6), ("steady", 2), ("coverage_switch", 3), ("obstructed", 5)
        )
        with patch("reviewer.routing.screening_pair", return_value=(first, second, 1, 1)):
            hints = route(tuple(picture(i) for i in range(4)), {})[0]
        self.assertEqual([h.priority for h in hints.values()], [3, 2, 3, 4])
        self.assertTrue(hints[0].off_puck and hints[2].off_puck)
        self.assertFalse(any(h.paired for h in hints.values()))
        self.assertEqual(hints[3].at_us, 27450000)

    def test_funding_required_before_any_acquisition(self) -> None:
        upgrade = request(level="deep", upgrade=True, feeds=[], footageMinutes=0)
        for job in (order(), request(), upgrade):
            validate(job)
            for field in ("openaiMicros", "anthropicMicros"):
                with self.assertRaisesRegex(JobError, "insufficient_budget"):
                    validate({**job, field: job[field] - 1})
            # A dispatch under an older, larger hold remains valid.
            validate({**job, "anthropicMicros": job["anthropicMicros"] + (36_000 - 1_800)})
        for value in (0, -1, 7, True, 8.0, "8", 9, 1801, None):
            with self.assertRaises(JobError):
                validate(order(screenWindows=value))
        with self.assertRaises(JobError):
            validate(order(upgrade=True, level="deep", feeds=[], footageMinutes=0))

    def test_net_camera_funds_only_its_visible_game_clock(self) -> None:
        feed = {"offset": 7, "angle": "goalie", "seconds": 10}
        goalie = {"number": 35, "goalie": True}
        job = order(screenWindows=3, feeds=[feed], numbers=[goalie])
        validate(job)
        for start in (-3, 54):
            validate({**job, "feeds": [dict(feed, offset=start)], "screenWindows": 1 if start < 0 else 2})
        for bad in (
            {"screenWindows": 2}, {"screenWindows": 4}, {"numbers": []},
            {"numbers": [dict(goalie, goalie=False)]}, {"archiveFirst": True},
            {"feeds": [dict(feed, angle="rink")]},
            {"feeds": [feed, dict(feed, offset=12)]},
        ):
            with self.assertRaises(JobError):
                validate({**job, **bad})

    def test_overlaps_are_not_added_twice_and_abstentions_count(self) -> None:
        spans = [(1.2, 9.2), (2.24, 10.6), (10.6, 10.9), (17, 17.2), (30, 35)]
        offered: list[Record] = [
            {
                "id": str(i),
                "start": start,
                "end": end,
                "frames": [{}] * 8,
                "route": "audit" if i == 2 else "ranked",
            }
            for i, (start, end) in enumerate(spans)
        ]
        result: Record = {
            "measurements": [("3", 4), ("0", 5), ("2", 3), ("1", 8)],
            "reviewed": 4,
            "clips": [],
        }
        self.assertEqual(
            measured(result, offered),
            {"audited": 1, "reviewedFrames": 20, "reviewedSeconds": 9.9},
        )
        for measurements in ([("1", 3)] * 2, [("8", 4)], [("2", 9)], [("2", True)]):
            with self.assertRaises(JobError):
                measured({"measurements": measurements, "reviewed": len(measurements)}, offered)

    def test_clock_uses_measured_seconds_preserving_gaps_and_partial_edges(self) -> None:
        report = {
            "intervals": [{"start": 0.5, "end": 2}, {"start": 19, "end": 20.125}],
            "sampledFrames": 12,
        }
        self.assertEqual(
            _schedule((1100000, 19100000), report), {0: (1100000,), 2: (19100000,)}
        )
        for times in (
            (1100000,),
            (),
            (10000, 19100000),
            (1100000, 1100001, 19100000),
            (1100000, 2000000, 19100000),
            (1100000, 19100000, 20125000),
            (19100000, 1100000),
        ):
            with self.assertRaisesRegex(JobError, "invalid_coverage"):
                _schedule(times, report)

    def test_failure_drains_concurrent_batches_without_launching_the_next_wave(self) -> None:
        for uncertain in (False, True):
            usage = Usage()
            barrier = Barrier(3)

            def execute(
                batch: tuple[Window, ...],
                options: Record,
                *,
                gate: ScreenGate,
                barrier: Barrier = barrier,
                uncertain: bool = uncertain,
            ) -> tuple[dict[int, ScreenHint], int, int]:
                self.assertEqual(
                    set(options),
                    {"openaiMicros", "anthropicMicros", "openaiKey", "anthropicKey"},
                )
                self.assertEqual(options["openaiMicros"], 1500)
                self.assertEqual(options["anthropicMicros"], 1500)
                barrier.wait()
                if batch[0].index == 4:
                    error = ReviewError("failed", uncertain=uncertain)
                    error.openaiMicros = 13
                    raise error
                return (
                    {
                        w.index: ScreenHint(1, w.stills[1].at_us, w.stills[1].source)
                        for w in batch
                    },
                    100,
                    200,
                )

            with TemporaryDirectory() as d:
                screen = Screening(
                    Path(d),
                    order(screenWindows=13, endsAt=order()["startsAt"] + 104),
                    usage,
                    None,
                    None,
                )
                self.addCleanup(screen.frames.close)
                batch = [picture(i) for i in range(13)]
                times = tuple(s.at_us for w in batch for s in w.stills)
                report = {
                    "mode": "full",
                    "seconds": 104,
                    "sampledFrames": 520,
                    "complete": False,
                    "intervals": [{"start": 0, "end": 104}],
                }
                with (
                    patch.object(screen.frames, "times", return_value=times),
                    patch.object(screen.frames, "windows", return_value=iter(batch)),
                    patch("processor.screening.route", side_effect=execute) as call,
                    self.assertRaises(ReviewError),
                ):
                    screen.rank(report)
                self.assertIsNone(screen.receipt)
                self.assertEqual(call.call_count, 3)
                self.assertEqual(usage.uncertain, uncertain)
                self.assertEqual((usage.openai, usage.anthropic), (213, 400))
                self.assertTrue(usage.committed)
                with self.assertRaises(JobError):
                    screen.rank(report)


class ScreenedHTTPTests(Offline):
    def setUp(self) -> None:
        super().setUp()
        self.paths: Counter[str] = Counter()
        self.ask = self.enterContext(
            patch(
                "reviewer.routing.screening_pair",
                wraps=partial(screening_pair, transport=self.transport),
            )
        )

    def transport(self, url: str, headers: dict[str, str], body: Record) -> Record:
        self.paths[url] += 1
        self.assertNotIn("private-input", json.dumps(body))
        self.assertIn(body["model"], [LUNA, HAIKU])
        content = body["input" if "input" in body else "messages"][0]["content"]
        self.assertEqual(len(content), 5)
        self.assertIn("Window 1 images 1-4", content[0]["text"])
        if url in (OPENAI + "/input_tokens", ANTHROPIC + "/count_tokens"):
            return {"input_tokens": 1200}
        text = json.dumps(outcome(("rush_to_net", 2)))
        usage = {"input_tokens": 1200, "output_tokens": 40}
        if url == OPENAI:
            return {
                "usage": usage,
                "model": LUNA,
                "status": "completed",
                "output": [
                    {"type": "message", "content": [{"type": "output_text", "text": text}]}
                ],
            }
        if url == ANTHROPIC:
            return {
                "usage": usage,
                "model": HAIKU,
                "stop_reason": "end_turn",
                "content": [{"type": "text", "text": text}],
            }
        raise AssertionError("unexpected provider")

    def run_job(self, **fields: Any) -> Record:
        with self.service() as api:
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(order(**fields)), 202)
            return api.finish()

    def test_goalie_only_review_uses_the_game_clock_without_a_second_replay(self) -> None:
        def goalie(url: str, headers: dict[str, str], body: Record) -> Record:
            prompt = json.dumps(body)
            self.assertIn("postSeal", prompt)
            self.assertIn("goalieSet", prompt)
            self.assertNotIn("scout16", prompt)
            result = answer(url, headers, body)
            if url == OPENAI:
                block = result["output"][0]["content"][0]
            elif url == ANTHROPIC:
                block = result["content"][0]
            else:
                return result
            vote = json.loads(block["text"])
            vote["reads"][0]["metric"] = "goalieSet"
            block["text"] = json.dumps(vote)
            return result

        self.review.side_effect = partial(review, transport=goalie)
        result = self.run_job(
            feeds=[{"offset": 33, "angle": "goalie", "seconds": 4}],
            numbers=[{"number": 35, "goalie": True}],
            screenWindows=1,
        )
        self.assertEqual(result["state"], "complete", result)
        self.assertEqual(result["reviewed"], 1)
        self.assertEqual(result["screening"]["windows"], 1)
        self.assertNotIn("replay", result)
        self.assertFalse(result["cache"])
        (clip,) = result["clips"]
        self.assertEqual(clip["angle"], "goalie")
        self.assertLessEqual(33, clip["start"])
        self.assertLessEqual(clip["end"], 37)
        (read,) = clip["reads"]
        self.assertEqual(read["metric"], "goalieSet")
        # Neither the uploader nor a routing vote can prove the jersey.
        self.assertNotIn("number", read)

    def test_two_screeners_precede_both_strong_reviews_in_a_real_decode(self) -> None:
        detail: list[str] = []

        def fresh(url: str, headers: dict[str, str], body: Record) -> Record:
            # Haiku must read the clip again without its earlier routing vote.
            self.assertEqual(self.paths[ANTHROPIC], 1)
            self.assertNotIn("rush_to_net", json.dumps(body))
            if url.startswith(ANTHROPIC):
                self.assertEqual(body["model"], HAIKU)
                self.assertEqual([m["role"] for m in body["messages"]], ["user"])
            detail.append(url)
            return answer(url, headers, body)

        self.review.side_effect = partial(review, transport=fresh)
        result = self.run_job()
        self.assertEqual(
            detail, [OPENAI + "/input_tokens", OPENAI, ANTHROPIC + "/count_tokens", ANTHROPIC]
        )
        self.assertEqual(result["state"], "complete", result)
        self.assertEqual(result["reviewed"], 1)
        self.assertNotIn("crossChecks", result)
        receipt = result["screening"]
        self.assertGreaterEqual(receipt.pop("reviewedFrames"), 3)
        self.assertEqual(
            receipt,
            {
                "windows": 1,
                "frames": 4,
                "openaiMicros": 140,
                "anthropicMicros": 140,
                "reviewedSeconds": 4.0,
                "audited": 0,
            },
        )
        self.assertEqual(result["openaiMicros"], 2040)
        self.assertEqual(result["anthropicMicros"], 330)
        self.assertEqual(
            self.paths,
            {
                OPENAI + "/input_tokens": 1,
                ANTHROPIC + "/count_tokens": 1,
                OPENAI: 1,
                ANTHROPIC: 1,
            },
        )
        self.assertEqual(self.ask.call_count, 1)
        self.assertEqual(self.review.call_count, 1)
        self.assertEqual(self.review.call_args.args[2]["openaiMicros"], 21000 - 140)
        self.assertEqual(self.review.call_args.args[2]["anthropicMicros"], 4800 - 140)
        self.assertEqual(result["clips"][0]["reads"][0]["metric"], "touch")
        self.assertFalse(result["coverage"]["complete"])
        self.assertNotIn("rush_to_net", json.dumps(result))

    def test_screeners_never_justify_publication_or_scouting_retention(self) -> None:
        result = self.run_job(level="medium", jerseyColors=None)
        self.assertEqual(result["state"], "complete", result)
        self.assertEqual((result["reviewed"], result["clips"], result["cache"]), (0, [], False))
        self.assertNotIn("crossChecks", result)
        self.assertNotIn("highlights", result)
        self.assertNotIn("replay", result)
        self.assertEqual(result["screening"]["reviewedSeconds"], 0)
        self.assertEqual(result["screening"]["reviewedFrames"], 0)
        self.assertEqual(result["openaiMicros"], 140)
        self.assertEqual(result["anthropicMicros"], 140)

    def test_failure_in_stronger_review_keeps_the_screening_meters(self) -> None:
        for uncertain in (False, True):
            error = ReviewError("preflight_failed", uncertain=uncertain)
            error.anthropicMicros = 116
            self.review.side_effect = error
            result = self.run_job()
            self.assertEqual((result["state"], result["uncertain"]), ("failed", uncertain))
            self.assertTrue(result["committed"])
            self.assertEqual((result["openaiMicros"], result["anthropicMicros"]), (140, 256))
            self.assertNotIn("screening", result)

    def test_screening_failure_never_starts_strong_calls(self) -> None:
        error = ReviewError("unknown_debit", uncertain=True)
        error.openaiMicros = 112
        self.ask.side_effect = error
        result = self.run_job()
        self.assertEqual(result["state"], "failed")
        self.assertTrue(result["uncertain"])
        self.assertEqual((result["openaiMicros"], result["anthropicMicros"]), (112, 0))
        self.review.assert_not_called()

    def test_must_reserve_review_and_delivery_time_before_any_model_call(self) -> None:
        result = self.run_job(windowSeconds=320)
        self.assertEqual(result["state"], "failed")
        self.assertEqual(result["error"], "timeout")
        self.assertFalse(result["uncertain"])
        self.assertFalse(result["committed"])  # rejected before any source acquisition
        self.assertEqual((result["openaiMicros"], result["anthropicMicros"]), (0, 0))
        self.ask.assert_not_called()
        self.review.assert_not_called()
