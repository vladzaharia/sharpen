"""Bound the shared protocol without calling either provider."""

from __future__ import annotations

import unittest

from reviewer.contract import settings, topics
from reviewer.evidence import tracks
from reviewer.frames import frames
from reviewer.packet import INPUT_LIMIT, OUTPUT_LIMIT, packet
from reviewer.providers import ANTHROPIC, ANTHROPIC_LIMIT, OPENAI, OPENAI_LIMIT
from test_control import calls, fixture
from test_reviewer import read, vote


class ProtocolTests(unittest.TestCase):
    def test_single_paid_pair_strict_schema_and_unchanged_caps(self) -> None:
        video = fixture(self)
        video.answers(vote(read(), control=calls()))
        video.responses[OPENAI + "/input_tokens"]["input_tokens"] = INPUT_LIMIT
        for url in (OPENAI, ANTHROPIC):
            video.responses[url]["usage"] = {
                "input_tokens": INPUT_LIMIT,
                "output_tokens": OUTPUT_LIMIT,
            }
        report = video.run_review()
        self.assertEqual(report["reviewed"], 1)
        self.assertEqual(len(report["clips"][0]["samples"]), 2)
        self.assertEqual((report["openaiMicros"], report["anthropicMicros"]), (18000, 36000))
        self.assertEqual((OPENAI_LIMIT, ANTHROPIC_LIMIT), (18000, 36000))
        self.assertEqual([c[0] for c in video.calls], [OPENAI + "/input_tokens", OPENAI, ANTHROPIC])
        count, oa, ant = [c[2] for c in video.calls]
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
                question = packet(scope, video.clip, images, topics(), tracks(video.clip, scope))
                self.assertEqual(question.frames, images)
                self.assertLessEqual(question.input_bound(), 15000)
                if scope.session:
                    labels = question.schema["properties"]["control"]["properties"]["state"]
                    self.assertEqual(
                        labels["items"]["enum"], ["session", "loose", "contested", "unknown"]
                    )
                    self.assertNotIn("home", question.prompt)
                    self.assertNotIn("away", question.prompt)
        self.assertFalse(video.calls)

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
        self.assertEqual(len(video.calls), 3)
        self.assertEqual(len(video.calls[1][2]["input"][0]["content"]), 9)
        self.assertEqual(len(clip["reads"]), 3)
        self.assertEqual(len(clip["samples"]), 7)
        self.assertTrue(all(row["visible"] == sorted(unit) for row in clip["samples"]))
