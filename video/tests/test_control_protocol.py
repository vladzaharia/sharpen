"""Bound the shared protocol without calling either provider."""

from __future__ import annotations

import unittest

from test_control import calls, fixture
from test_reviewer import read, vote

from reviewer.contract import SWEATERS, settings, topics
from reviewer.evidence import tracks
from reviewer.frames import frames
from reviewer.packet import INPUT_LIMIT, OUTPUT_LIMIT, packet
from reviewer.providers import ANTHROPIC, ANTHROPIC_LIMIT, OPENAI, OPENAI_LIMIT
from vision.sweater import Color


class ProtocolTests(unittest.TestCase):
    def test_single_paid_pair_strict_schema_and_unchanged_caps(self) -> None:
        video = fixture(self)
        video.answers(vote(read(), control=calls()))
        video.responses[OPENAI + "/input_tokens"]["input_tokens"] = INPUT_LIMIT
        video.responses[ANTHROPIC + "/count_tokens"]["input_tokens"] = INPUT_LIMIT
        for url in (OPENAI, ANTHROPIC):
            video.responses[url]["usage"] = {
                "input_tokens": INPUT_LIMIT,
                "output_tokens": OUTPUT_LIMIT,
            }
        report = video.run_review()
        self.assertEqual(report["reviewed"], 1)
        self.assertEqual(len(report["clips"][0]["samples"]), 2)
        self.assertEqual((report["openaiMicros"], report["anthropicMicros"]), (18000, 1800))
        self.assertEqual((OPENAI_LIMIT, ANTHROPIC_LIMIT), (18000, 1800))
        self.assertEqual(
            [c[0] for c in video.calls],
            [OPENAI + "/input_tokens", OPENAI, ANTHROPIC + "/count_tokens", ANTHROPIC],
        )
        count, oa, check, ant = [c[2] for c in video.calls]
        self.assertEqual(check["thinking"], {"type": "disabled"})
        self.assertEqual(set(check["output_config"]), {"format"})
        self.assertEqual(set(check), {"model", "messages", "thinking", "output_config"})
        self.assertEqual(check, {key: ant[key] for key in check})
        self.assertEqual((oa["max_output_tokens"], ant["max_tokens"]), (600, 600))
        self.assertEqual(oa["input"], count["input"])
        self.assertEqual(oa["text"], count["text"])
        schema = oa["text"]["format"]["schema"]
        self.assertEqual(schema, ant["output_config"]["format"]["schema"])
        self.assertIn("control", schema["required"])
        control = schema["properties"]["control"]
        self.assertFalse(control["additionalProperties"])
        self.assertEqual(
            set(control["required"]), {"state", "same", "carrier", "number", "visible"}
        )
        self.assertEqual(
            control["properties"]["state"]["items"]["enum"],
            ["home", "away", "loose", "contested", "unknown"],
        )

    def test_five_indispensable_large_views_fit_every_scope(self) -> None:
        video = fixture(self)
        video.clip.update(start=0, end=60, at=31)
        video.images([0, 17, 31, 45, 60], 1280, 720)
        for actor in video.clip["tracks"]:
            actor.update(
                observations=[{"at": t} for t in (17, 45)],
                sideEvidence=[17, 45],
                numberEvidence=[17, 45],
            )
        images = frames(video.clip, video.root.resolve())
        for level, kind in (
            ("own", "playoff"),
            ("own", "scrimmage"),
            ("own", "practice"),
            ("medium", "game"),
            ("deep", "playoff"),
        ):
            with self.subTest(level=level, kind=kind):
                scope = settings({**video.options, "level": level, "kind": kind})
                question = packet(
                    scope, video.clip, images, topics(), tracks(video.clip, scope)
                )
                self.assertEqual(question.frames, images)
                self.assertLessEqual(question.input_bound(), 15000)
                row = question.schema["properties"]["reads"]["items"]
                control = question.schema["properties"]["control"]
                self.assertEqual("sweater" in control["required"], scope.session)
                self.assertEqual("sweater" in control["properties"], scope.session)
                self.assertEqual("sweater" in row["required"], scope.session)
                self.assertEqual("sweater" in row["properties"], scope.session)
                if scope.session:
                    self.assertEqual(
                        row["properties"]["sweater"],
                        {"type": "integer", "enum": list(range(17))},
                    )
                    labels = question.schema["properties"]["control"]["properties"]["state"]
                    self.assertEqual(
                        labels["items"]["enum"], ["session", "loose", "contested", "unknown"]
                    )
                    self.assertNotIn("home", question.prompt)
                    self.assertNotIn("away", question.prompt)
        self.assertFalse(video.calls)

    def test_session_palette_is_blind_and_the_same_on_both_requests(self) -> None:
        self.assertEqual(
            SWEATERS, tuple(Color(i).name.lower().replace("_", " ") for i in range(17))
        )
        v = fixture(self)
        for kind, angle, metric, phase in (
            ("scrimmage", "rink", "touch", "live"),
            ("practice", "goalie", "hold", "drill"),
        ):
            v.options.update(kind=kind, jerseyColors=None)
            v.clip.update(angle=angle)
            first = v.clip["tracks"][0]
            first.update(side=None, sideEvidence=[], sweater=9, sweaterEvidence=[-1, 0, 1])
            v.answers(vote(read(metric, "session", sweater=9, unit=[]), phase=phase))
            requests = []
            for color in (9, 16):
                v.calls.clear()
                v.options["numbers"] = [
                    {"number": 23, "color": color, "goalie": angle == "goalie"}
                ]
                (row,) = v.reads()
                self.assertEqual("number" in row, color == 9)
                self.assertEqual(row.get("sweater"), 9 if color == 9 else None)
                count, oa, check, ant = [call[2] for call in v.calls]
                self.assertEqual((oa["max_output_tokens"], ant["max_tokens"]), (600, 600))
                self.assertEqual(count["input"], oa["input"])
                self.assertEqual(
                    count["text"]["format"]["schema"], ant["output_config"]["format"]["schema"]
                )
                prompt = oa["input"][0]["content"][0]["text"]
                self.assertEqual(prompt, ant["messages"][0]["content"][0]["text"])
                for i, name in enumerate(SWEATERS):
                    self.assertIn(f"{i} {name}", prompt)
                self.assertNotIn("23", prompt)
                self.assertNotIn("home", prompt)
                self.assertNotIn("away", prompt)
                requests.append((count, oa, check, ant))
            self.assertEqual(requests[0], requests[1])

    def test_eight_images_three_reads_five_visible_numbers_and_no_extra_requests(self) -> None:
        video = fixture(self)
        times = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 1]
        video.images(times)
        unit = [98, 97, 96, 95, 94]
        video.clip["tracks"] = [
            {
                "number": str(n),
                "side": "home",
                "observations": [{"at": t} for t in times],
                "sideEvidence": times,
                "numberEvidence": times,
            }
            for n in unit
        ]
        video.options["numbers"] = [{"number": n, "goalie": False} for n in unit]
        refs = list(range(1, 9))
        rows = [
            read(key, kit=refs, digits=refs, unit=unit, number=98, decision=5, after=8)
            for key in ("retrieval", "press1", "ownClear")
        ]
        video.answers(vote(*rows, control=calls("home", 98, 8, visible=[unit] * 8)))
        (clip,) = video.run_review()["clips"]
        self.assertEqual(len(video.calls), 4)
        self.assertEqual(len(video.calls[1][2]["input"][0]["content"]), 9)
        self.assertEqual(len(clip["reads"]), 3)
        self.assertEqual(len(clip["samples"]), 7)
        self.assertTrue(all(row["visible"] == sorted(unit) for row in clip["samples"]))
