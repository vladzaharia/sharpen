"""Generated grayscale frames and mocked OpenAI Responses. No external I/O."""

from __future__ import annotations

import base64
import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from typing import Any
from unittest.mock import call, patch

from reviewer import ReviewError, review
from reviewer.providers import OPENAI, SOL, TERRA

Record = dict[str, Any]
COUNT = OPENAI + "/input_tokens"
# Keep these fixture costs independent of the production meter.
PRIMARY_MICROS = 2 * 2431 + 10 * 300
CHECK_MICROS = 2340 + 5 * 240
PAIR_MICROS = PRIMARY_MICROS + CHECK_MICROS
PAIR_LIMIT = 69_000


def jpeg(shade: int, width: int = 320, height: int = 160) -> bytes:
    """Sequential JPEG, one grayscale component and a uniform DC coefficient."""

    def segment(marker: int, data: bytes) -> bytes:
        return bytes([255, marker]) + (len(data) + 2).to_bytes(2) + data

    # DC category 0 has code 0, category 4 has code 10. AC EOB has code 0.
    blocks = ((width + 7) // 8) * ((height + 7) // 8)
    return (
        b"\xff\xd8"
        + segment(0xE1, b"private-source-address")
        + segment(0xFE, b"private-camera")
        + segment(0xDB, b"\0" + b"\x08" * 64)
        + segment(0xC0, b"\x08" + height.to_bytes(2) + width.to_bytes(2) + b"\x01\x01\x11\x00")
        + segment(0xC4, b"\0\x01\x01" + bytes(14) + b"\0\x04\x10\x01" + bytes(16))
        + segment(0xDA, b"\x01\x01\x00\x00\x3f\x00")
        + bytes([0b10000000 | (8 + shade) << 2])
        + bytes((2 * blocks + 4 + 7) // 8 - 1)
        + b"\xff\xd9"
    )


def read(metric: str = "touch", side: str = "home", **changes: object) -> Record:
    data: Record = {
        "side": side,
        "metric": metric,
        "before": 1,
        "decision": 2,
        "after": 3,
        "observed": "yes",
        "confidence": 95,
        "sideConfidence": 96,
        "kit": [1, 2, 3],
        "number": 23,
        "unit": [23, 14],
        "digits": [1, 2, 3],
        "numberConfidence": 97,
    }
    return {**data, **changes}


def vote(*reads: Record, **changes: object) -> Record:
    return {"phase": "live", "quality": 83, "relevance": 88, "reads": list(reads), **changes}


class ReviewerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(
            patch("socket.create_connection", side_effect=AssertionError("network"))
        )
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("network")))
        # Match the processor's canonical directory even if TMPDIR itself
        # is a symlink. Relative frame and clip paths still reject symlinks.
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.options: Record = {
            "openaiKey": "test-openai",
            "kind": "game",
            "level": "own",
            "expectedSide": "home",
            "jerseyColors": {
                "home": {"primary": "#b32121", "secondary": "#112233"},
                "away": {"primary": "#5476bd", "secondary": "#112233"},
            },
            "numbers": [
                {"number": 23, "goalie": False, "personId": "private-player"},
                {"number": 14, "goalie": False},
                {"number": 1, "goalie": True},
            ],
            "maxClips": 1,
            "openaiMicros": PAIR_LIMIT,
        }
        self.clip: Record = {
            "id": "private-clip",
            "angle": "rink",
            "start": -1.2,
            "end": 1.9,
            "at": 0,
            "quality": 67.5,
            "score": 48.25,
            "name": "private-name",
            "stats": "private-stats",
            "path": "private-file.mp4",
            "address": "private-rink",
            "tracks": [],
        }
        for number in ("23", "14"):
            self.clip["tracks"].append(
                {
                    "number": number,
                    "side": "home",
                    "sideEvidence": [-1, 1],
                    "numberEvidence": [-1, 1],
                    "observations": [
                        {"at": t, "box": [0.1, 0.1, 0.1, 0.2]} for t in (-1, 0, 1)
                    ],
                }
            )
        self.images([-1, 0, 1])
        self.calls: list[tuple[str, dict[str, str], Record]] = []
        self.counts: dict[str, Record] = {}
        self.responses: dict[str, Record] = {}
        for model, inputs, outputs in ((SOL, 2431, 300), (TERRA, 2340, 240)):
            self.counts[model] = {"object": "response.input_tokens", "input_tokens": inputs}
            self.responses[model] = {
                "model": model,
                "status": "completed",
                "usage": {"input_tokens": inputs, "output_tokens": outputs},
                "output": [{"type": "message", "content": [{"type": "output_text"}]}],
            }
        self.answers(vote(read()))

    def images(self, times: list[float], width: int = 320, height: int = 160) -> None:
        self.clip["frames"] = []
        for index, at in enumerate(times):
            name = f"private-frame-{index}.jpg"
            (self.root / name).write_bytes(jpeg(index, width, height))
            self.clip["frames"].append({"at": at, "path": name, "pts": 54321 + index})

    def answers(self, first: Record, second: Record | None = None) -> None:
        for model, answer in ((SOL, first), (TERRA, first if second is None else second)):
            self.responses[model]["output"][0]["content"][0]["text"] = json.dumps(answer)

    def full_usage(self) -> None:
        for model in (SOL, TERRA):
            self.counts[model]["input_tokens"] = 15_000
            self.responses[model]["usage"] = {"input_tokens": 15_000, "output_tokens": 1600}

    def send(self, url: str, headers: dict[str, str], body: Record) -> Record:
        self.calls.append((url, headers.copy(), deepcopy(body)))
        if url == COUNT:
            return self.counts[body["model"]]
        if url == OPENAI:
            return self.responses[body["model"]]
        raise AssertionError("unexpected endpoint")

    def assert_passes(self, *models: str) -> None:
        """Every paid request must have its own exact preflight and no prior response."""
        self.assertEqual(
            [(url, body["model"]) for url, _, body in self.calls],
            [(url, model) for model in models for url in (COUNT, OPENAI)],
        )
        for (_, headers, count), (_, paid_headers, paid) in zip(
            self.calls[::2], self.calls[1::2], strict=True
        ):
            self.assertEqual(headers, paid_headers)
            self.assertEqual(headers, self.calls[0][1])
            self.assertEqual(set(headers), {"Authorization", "Content-Type"})
            self.assertEqual(headers["Content-Type"], "application/json")
            self.assertEqual(set(count), {"model", "input", "reasoning", "text"})
            self.assertEqual(count["reasoning"], {"effort": "low"})
            self.assertEqual(
                paid,
                {
                    **count,
                    "max_output_tokens": 1600,
                    "store": False,
                    "prompt_cache_options": {"mode": "explicit"},
                    "service_tier": "default",
                },
            )
            (message,) = paid["input"]
            self.assertEqual(message["role"], "user")
            fmt = paid["text"]["format"]
            self.assertEqual(fmt["type"], "json_schema")
            self.assertEqual(fmt["name"], "hockey")
            self.assertIs(fmt["strict"], True)

    def run_review(self) -> Record:
        return review([self.clip], self.root, self.options, transport=self.send)

    def reads(self) -> list[Record]:
        return [r for c in self.run_review()["clips"] for r in c["reads"]]

    def test_blind_structured_review_and_billing(self) -> None:
        self.answers(
            vote(read()),
            vote(read(confidence=83, numberConfidence=92, unit=[14, 23]), relevance=75),
        )
        result = self.run_review()
        self.assert_passes(SOL, TERRA)
        _, first, _, second = [body for _, _, body in self.calls]
        self.assertEqual(first["text"], second["text"])
        self.assertFalse(first["text"]["format"]["schema"]["additionalProperties"])
        self.assertEqual(first["input"], second["input"])
        content = first["input"][0]["content"]
        self.assertEqual(len(content), 4)
        self.assertEqual(content[0]["type"], "input_text")
        self.assertIn("playable passes along the wall", content[0]["text"])
        for frame in content[1:]:
            self.assertEqual(frame["type"], "input_image")
            self.assertEqual(frame["detail"], "high")
            prefix, image = frame["image_url"].split(",")
            self.assertEqual(prefix, "data:image/jpeg;base64")
            self.assertNotIn(b"private-", base64.b64decode(image, validate=True))
        for _, headers, body in self.calls:
            self.assertEqual(headers["Authorization"], "Bearer test-openai")
            raw = json.dumps(body)
            for value in ("private-", "test-openai", "54321", '"reads": ['):
                self.assertNotIn(value, raw)
        self.assertEqual(
            result,
            {
                "reviewed": 1,
                "openaiMicros": PAIR_MICROS,
                "verificationMicros": CHECK_MICROS,
                "clips": [
                    {
                        "id": "private-clip",
                        "start": -1.2,
                        "end": 1.9,
                        "angle": "rink",
                        "at": 0,
                        "score": 75,
                        "reads": [
                            {
                                "metric": "touch",
                                "side": "home",
                                "at": 0,
                                "observed": True,
                                "confidence": 0.83,
                                "sideConfidence": 0.96,
                                "number": 23,
                                "numberConfidence": 0.92,
                                "unit": [14, 23],
                            }
                        ],
                    }
                ],
            },
        )

    def test_only_attributable_competitive_evidence(self) -> None:
        for key in ("jerseyColors",):
            self.assertFalse(
                review(
                    [self.clip], self.root, {**self.options, key: None}, transport=self.send
                )["reviewed"]
            )
        self.options["jerseyColors"]["away"] = self.options["jerseyColors"]["home"]
        self.assertFalse(self.run_review()["reviewed"])
        self.options["jerseyColors"]["away"] = {"primary": "#ffffff", "secondary": "#aaaaaa"}
        for actor in self.clip["tracks"]:
            actor["sideEvidence"] = [-1]
        self.assertFalse(self.run_review()["reviewed"])
        self.assertFalse(self.calls)

    def test_independent_gates_and_disagreements(self) -> None:
        for second in (
            vote(read(), quality=64),
            vote(read(), relevance=74),
            vote(read(), phase="missing"),
            vote(read(), phase="warmup"),
            vote(read(), phase="stopped"),
            vote(read(), quality=130),
            vote(read(sideConfidence=89)),
            vote(read(side="away")),
            vote(read(kit=[1])),
            vote(read(kit=[1, 2])),
            vote(read(after=4)),
            vote(read(before=True)),
            vote(read("invented")),
            vote(read(), read(observed="no")),
        ):
            self.answers(vote(read()), second)
            with self.subTest(second=second):
                result = self.run_review()
                self.assertEqual(result["reviewed"], 1)
                self.assertFalse(result["clips"])
        for second in (read(observed="no"), read(observed="unknown"), read(confidence=79)):
            self.answers(vote(read()), vote(second))
            result = self.reads()[0]
            self.assertIsNone(result["observed"])
            self.assertNotIn("number", result)
            self.assertNotIn("unit", result)
        self.answers(vote(read(observed="no")))
        self.assertIs(self.reads()[0]["observed"], False)

    def test_ambiguity_suppresses_identity_only(self) -> None:
        for change in ({"digits": [1]}, {"numberConfidence": 91}, {"digits": [1, 2]}):
            self.answers(vote(read()), vote(read(**change)))
            result = self.reads()[0]
            self.assertNotIn("number", result)
            self.assertNotIn("unit", result)
        self.answers(vote(read()), vote(read(number=14, unit=[23, 1])))
        self.assertNotIn("number", self.reads()[0])
        self.assertNotIn("unit", self.reads()[0])
        self.answers(vote(read()))
        self.clip["tracks"][1]["numberEvidence"] = [1]
        self.assertNotIn("unit", self.reads()[0])
        self.clip["tracks"].append(deepcopy(self.clip["tracks"][0]))
        self.assertNotIn("number", self.reads()[0])
        self.clip["tracks"].pop()
        self.options["numbers"].append({"number": 23, "goalie": False})
        self.assertNotIn("number", self.reads()[0])

    def test_scrimmage_and_solo_practice(self) -> None:
        self.options.update(kind="scrimmage", expectedSide="away", jerseyColors=None)
        for link in self.options["numbers"]:
            link["color"] = 8
        for actor in self.clip["tracks"]:
            actor.update(side=None, sideEvidence=[], sweater=8, sweaterEvidence=[-1, 1])
        self.answers(
            vote(
                read("touch", "session", sweater=8),
                read("goalieSet", "session", sweater=8),
                read("scout1", "session", sweater=8),
            )
        )
        rows = self.reads()
        self.assertEqual(
            [(r["metric"], r["side"], r["number"]) for r in rows], [("touch", "away", 23)]
        )
        self.assertNotIn("home", self.calls[0][2]["input"][0]["content"][0]["text"])
        self.clip["angle"] = "goalie"
        self.assertEqual(self.run_review()["reviewed"], 0)
        self.options["kind"] = "practice"
        self.answers(vote(read("goalieSet", "session", number=1, sweater=8), phase="drill"))
        self.clip["tracks"][0]["number"] = "1"
        row = self.reads()[0]
        self.assertEqual(row["number"], 1)
        self.assertNotIn("unit", row)

    def test_own_game_opponent_and_goalie(self) -> None:
        self.answers(vote(read("scout0", "away"), read("press2", "away"), read("scout1")))
        rows = self.reads()
        self.assertEqual([r["metric"] for r in rows], ["scout0", "press2"])
        self.assertTrue(all("number" not in r and "unit" not in r for r in rows))
        self.answers(vote(read("press1"), read("goalieSet", "away"), read("touch", "away")))
        self.assertEqual([r["metric"] for r in self.reads()], ["press1"])
        self.clip["angle"] = "goalie"
        self.answers(vote(read("goalieSet"), read("finish"), read("scout1", "away")))
        rows = self.reads()
        self.assertEqual([r["metric"] for r in rows], ["goalieSet"])
        self.assertNotIn("number", rows[0])

    def test_goalie_review_in_rink_games_practice_and_unlinked_scouting(self) -> None:
        self.answers(vote(read("postSeal"), read("steer"), read("scout16", "away")))
        game = self.reads()
        self.assertEqual([r["metric"] for r in game], ["postSeal", "steer", "scout16"])
        # A linked skater cannot inherit goalie observations.
        self.assertTrue(all("number" not in r and "unit" not in r for r in game))
        for level in ("medium", "deep"):
            self.options["level"] = level
            self.answers(vote(read("scout17"), read("scout16", "away"), read("steer")))
            rows = self.reads()
            self.assertEqual([r["metric"] for r in rows], ["scout17", "scout16"])
            self.assertTrue(all("number" not in r and "unit" not in r for r in rows))
        self.options.update(level="own", kind="practice")
        self.answers(vote(read("goaliePass", "session", sweater=8), phase="drill"))
        self.assertEqual([r["metric"] for r in self.reads()], ["goaliePass"])

    def test_scout_both_teams_without_player_attribution(self) -> None:
        for level in ("medium", "deep"):
            self.options["level"] = level
            self.answers(vote(read("scout0"), read("scout0", "away"), read("retrieval")))
            rows = self.reads()
            self.assertEqual([r["side"] for r in rows], ["home", "away"])
            self.assertTrue(all("number" not in r and "unit" not in r for r in rows))
            self.answers(vote(read("press1"), read("press2", "away"), read("goalieSet")))
            self.assertEqual([r["metric"] for r in self.reads()], ["press1", "press2"])
        self.clip["angle"] = "goalie"
        self.assertFalse(self.run_review()["reviewed"])

    def test_local_gates_precede_all_network(self) -> None:
        for changes, code in (
            ({"openaiKey": ""}, "missing_key"),
            ({"openaiKey": "bad\nsecret"}, "missing_key"),
            ({"openaiMicros": PAIR_LIMIT - 1}, "insufficient_budget"),
            ({"openaiMicros": True}, "invalid_options"),
            ({"jerseyColors": {"home": "private-address"}}, "invalid_colors"),
            ({"maxClips": 385}, "invalid_options"),
            ({"level": "quick"}, "invalid_options"),
            ({"numbers": [{"number": False, "goalie": False}]}, "invalid_numbers"),
        ):
            with self.subTest(changes=changes), self.assertRaises(ReviewError) as caught:
                review([self.clip], self.root, {**self.options, **changes}, transport=self.send)
            self.assertEqual(caught.exception.code, code)
            self.assertFalse(caught.exception.uncertain)
        self.clip.update(quality=64.99, score=100)
        self.assertEqual(self.run_review()["reviewed"], 0)
        self.options.update(maxClips=0, openaiMicros=0)
        self.assertEqual(
            self.run_review(),
            {"clips": [], "reviewed": 0, "openaiMicros": 0, "verificationMicros": 0},
        )
        self.assertFalse(self.calls)

    def test_clip_limits_and_full_combined_reservation_by_level(self) -> None:
        for level, limit in (("own", 384), ("medium", 80), ("deep", 120)):
            with self.subTest(level=level):
                options = dict(
                    self.options, level=level, maxClips=limit, openaiMicros=PAIR_LIMIT * limit
                )
                self.calls.clear()
                for change, code in (
                    ({"openaiMicros": PAIR_LIMIT * limit - 1}, "insufficient_budget"),
                    ({"maxClips": limit + 1}, "invalid_options"),
                ):
                    with self.assertRaisesRegex(ReviewError, "^" + code + "$"):
                        review(
                            [self.clip], self.root, {**options, **change}, transport=self.send
                        )
                self.assertEqual(self.calls, [])
                # The last funded position is eligible. Earlier abstentions may not
                # pull the following clip into the original funded prefix.
                dark = [dict(self.clip, id=f"dark-{i}", quality=64) for i in range(limit - 1)]
                clips = [*dark, self.clip, dict(self.clip, id="over-limit")]
                self.answers(vote(read("touch" if level == "own" else "scout0")))
                result = review(clips, self.root, options, transport=self.send)
                self.assertEqual([c["id"] for c in result["clips"]], [self.clip["id"]])
                self.assertEqual(result["reviewed"], 1)
                self.assertEqual(result["openaiMicros"], PAIR_MICROS)
                self.assert_passes(SOL, TERRA)

    def test_legacy_review_options_cannot_authorize_a_second_charge(self) -> None:
        self.answers(vote())
        for change in (
            {"pairedReview": True},
            {"pairedReview": False},
            {"anthropicKey": "obsolete"},
            {"anthropicMicros": 0},
        ):
            with self.subTest(change=change), self.assertRaises(ReviewError) as caught:
                review([self.clip], self.root, {**self.options, **change}, transport=self.send)
            self.assertEqual(caught.exception.code, "invalid_options")
            self.assertFalse(caught.exception.uncertain)
            self.assertEqual(
                (caught.exception.openaiMicros, caught.exception.verificationMicros), (0, 0)
            )
            self.assertFalse(self.calls)

    def test_path_metadata_and_frame_limits(self) -> None:
        (self.root / "link.jpg").symlink_to(self.root / "private-frame-0.jpg")
        (self.root / "bad.jpg").write_bytes(jpeg(1) + b"private-detail")
        (self.root / "huge.jpg").write_bytes(jpeg(0, 1281, 720))
        for name in (
            "../other.jpg",
            "/outside.jpg",
            "link.jpg",
            "bad.jpg",
            "huge.jpg",
            "private-frame-0.jpg",
        ):
            self.clip["frames"][1]["path"] = name
            with self.subTest(path=name), self.assertRaises(ReviewError) as caught:
                self.run_review()
            self.assertIn(caught.exception.code, ("invalid_frame", "frame_limit"))
            self.assertNotIn(name, str(caught.exception))
        self.images([-1, 0])
        with self.assertRaises(ReviewError):
            self.run_review()
        self.assertFalse(self.calls)

    def test_large_packet_preserves_anchors_inside_budget(self) -> None:
        self.images([-1, -0.75, -0.5, 0, 0.25, 0.5, 1, 1.5], 1280, 720)
        self.clip["quality"] = 65
        self.run_review()
        body = self.calls[3][2]
        content = body["input"][0]["content"]
        self.assertGreaterEqual(len(content) - 1, 4)
        self.assertLess(len(content) - 1, 8)
        prompt = content[0]["text"]
        self.assertIn("-1000", prompt)
        self.assertIn(", 0,", prompt)
        self.assertIn(", 1000,", prompt)
        self.assertIn("1500]", prompt)
        text = json.dumps([prompt, body["text"]["format"]["schema"]], separators=(",", ":"))
        self.assertLessEqual(len(text) + 1024 + (46 * 26 + 32) * (len(content) - 1), 15000)

    def test_exact_limits_and_duplicate_clip(self) -> None:
        self.options.update(maxClips=2, openaiMicros=2 * PAIR_LIMIT)
        self.full_usage()
        result = review([self.clip, self.clip], self.root, self.options, transport=self.send)
        self.assertEqual(result["openaiMicros"], 69_000)
        self.assertEqual(result["verificationMicros"], 23_000)
        self.assertEqual(result["reviewed"], 1)
        self.assert_passes(SOL, TERRA)

    def test_count_overflow_stops_before_generation(self) -> None:
        self.counts[SOL]["input_tokens"] = 15001
        with self.assertRaises(ReviewError) as caught:
            self.run_review()
        self.assertEqual(caught.exception.code, "packet_limit")
        self.assertFalse(caught.exception.uncertain)
        self.assertEqual(len(self.calls), 1)

    def test_timeout_keeps_hold_and_never_retries(self) -> None:
        for index, (url, model) in enumerate(
            ((COUNT, SOL), (OPENAI, SOL), (COUNT, TERRA), (OPENAI, TERRA))
        ):
            self.calls.clear()

            def failing(
                target: str, headers: dict[str, str], body: Record, failure: int = index
            ) -> Record:
                value = self.send(target, headers, body)
                if len(self.calls) == failure + 1:
                    raise TimeoutError("private-error test-openai")
                return value

            with self.subTest(model=model, url=url), self.assertRaises(ReviewError) as caught:
                review([self.clip], self.root, self.options, transport=failing)
            error = caught.exception
            self.assertEqual(error.uncertain, url == OPENAI)
            self.assertEqual(
                error.code, "unknown_debit" if url == OPENAI else "preflight_failed"
            )
            self.assertEqual(error.openaiMicros, PRIMARY_MICROS if model == TERRA else 0)
            self.assertEqual(error.verificationMicros, 0)
            self.assertNotIn("private", str(error))
            self.assertEqual(len(self.calls), index + 1)
            self.assertEqual((self.calls[-1][0], self.calls[-1][2]["model"]), (url, model))

    def test_incomplete_and_refusal_are_metered_abstentions(self) -> None:
        change: Record
        for model in (SOL, TERRA):
            for change in (
                {"status": "incomplete"},
                {"output": [{"type": "message", "content": [{"type": "refusal"}]}]},
                {"output": [{"type": "message", "status": "incomplete"}]},
                {"output": []},
                {"output": self.responses[model]["output"] * 2},
                {"output": [{"type": "function_call"}, *self.responses[model]["output"]]},
                {"error": {"message": "private"}},
            ):
                with (
                    self.subTest(model=model, change=change),
                    patch.dict(self.responses[model], change),
                ):
                    self.calls.clear()
                    result = self.run_review()
                    self.assertEqual(
                        result,
                        {
                            "clips": [],
                            "reviewed": 1,
                            **({"crossChecks": 0} if model == SOL else {}),
                            "openaiMicros": PRIMARY_MICROS if model == SOL else PAIR_MICROS,
                            "verificationMicros": 0 if model == SOL else CHECK_MICROS,
                        },
                    )
                    self.assert_passes(*((SOL,) if model == SOL else (SOL, TERRA)))

    def test_unverifiable_or_excess_usage_is_uncertain(self) -> None:
        for model in (SOL, TERRA):
            for change in (
                {"usage": None},
                {"usage": {"input_tokens": True, "output_tokens": 250}},
                {"usage": {"input_tokens": 0, "output_tokens": 250}},
                {"usage": {"input_tokens": 15001, "output_tokens": 250}},
                {"usage": {"input_tokens": 150, "output_tokens": 1601}},
                {"usage": {"input_tokens": 150, "output_tokens": -1}},
                {"usage": {"input_tokens": 150, "output_tokens": True}},
                {"model": TERRA if model == SOL else SOL},
                {"model": "other-model"},
            ):
                with (
                    self.subTest(model=model, change=change),
                    patch.dict(self.responses[model], change),
                    self.assertRaises(ReviewError) as caught,
                ):
                    self.calls.clear()
                    self.run_review()
                self.assertTrue(caught.exception.uncertain)
                self.assertEqual(
                    caught.exception.openaiMicros, 0 if model == SOL else PRIMARY_MICROS
                )
                self.assertEqual(caught.exception.verificationMicros, 0)
                self.assertEqual(len(self.calls), 2 if model == SOL else 4)

    def test_malformed_result_with_verified_debits(self) -> None:
        for model in (SOL, TERRA):
            for text in ('{"private-a":1,"private-a":2}', '{"quality":NaN}', "[]", "{", None):
                block = self.responses[model]["output"][0]["content"][0]
                with (
                    self.subTest(model=model, text=text),
                    patch.dict(block, text=text),
                    self.assertRaises(ReviewError) as caught,
                ):
                    self.calls.clear()
                    self.run_review()
                self.assertEqual(caught.exception.code, "invalid_response")
                self.assertFalse(caught.exception.uncertain)
                self.assertEqual(
                    caught.exception.openaiMicros,
                    PRIMARY_MICROS if model == SOL else PAIR_MICROS,
                )
                self.assertEqual(
                    caught.exception.verificationMicros, 0 if model == SOL else CHECK_MICROS
                )
                self.assertEqual(len(self.calls), 2 if model == SOL else 4)

    def test_each_count_and_generation_posts_only_to_responses(self) -> None:
        with patch("http.client.HTTPSConnection") as https:
            connection = https.return_value
            response = connection.getresponse.return_value
            response.status = 200
            response.read.side_effect = [
                json.dumps(reply).encode()
                for model in (SOL, TERRA)
                for reply in (self.counts[model], self.responses[model])
            ]
            result = review([self.clip], self.root, self.options)
        self.assertEqual(result["openaiMicros"], PAIR_MICROS)
        self.assertEqual(
            https.call_args_list,
            [call("api.openai.com", timeout=seconds) for seconds in (30, 60, 30, 60)],
        )
        self.assertEqual(connection.close.call_count, 4)
        for sent in connection.request.call_args_list:
            method, path, payload, headers = sent.args
            self.assertEqual(method, "POST")
            self.assertEqual(headers["Authorization"], "Bearer test-openai")
            self.calls.append(("https://api.openai.com" + path, headers, json.loads(payload)))
        self.assert_passes(SOL, TERRA)

    def test_no_redirect_or_retry_on_network_error(self) -> None:
        with patch("http.client.HTTPSConnection") as https:
            conn = https.return_value
            conn.getresponse.return_value.status = 307
            with self.assertRaises(ReviewError) as caught:
                review([self.clip], self.root, self.options)
            self.assertEqual(caught.exception.code, "preflight_failed")
            https.assert_called_once_with("api.openai.com", timeout=30)
            conn.request.assert_called_once()
            conn.close.assert_called_once()

    def test_inconsistent_pressure_is_withheld(self) -> None:
        self.answers(vote(read("press1"), read("press2"), read("touch")))
        self.assertEqual([r["metric"] for r in self.reads()], ["touch"])

    def test_prior_meters_survive_an_uncertain_second_packet(self) -> None:
        self.options.update(maxClips=2, openaiMicros=2 * PAIR_LIMIT)

        def send(url: str, headers: dict[str, str], body: Record) -> Record:
            if len(self.calls) == 7:
                raise ReviewError("private-transport-detail")
            return self.send(url, headers, body)

        with self.assertRaises(ReviewError) as caught:
            review(
                [self.clip, dict(self.clip, id="other")],
                self.root,
                self.options,
                transport=send,
            )
        error = caught.exception
        self.assertTrue(error.uncertain)
        self.assertEqual(error.code, "unknown_debit")
        self.assertEqual(error.openaiMicros, PAIR_MICROS + PRIMARY_MICROS)
        self.assertEqual(error.verificationMicros, CHECK_MICROS)
        self.assertEqual(len(self.calls), 7)
