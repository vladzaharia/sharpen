"""Bound the shared protocol with generated frames and mocked Responses."""

from __future__ import annotations

import unittest

from app import SOL, TERRA
from reviewer.contract import SWEATERS, settings, topics
from reviewer.evidence import tracks
from reviewer.frames import frames
from reviewer.packet import INPUT_LIMIT, OUTPUT_LIMIT, _schema, packet
from reviewer.providers import OPENAI_LIMIT, VERIFICATION_LIMIT
from test_control import calls, fixture
from test_reviewer import read, vote
from vision.sweater import Color


class ProtocolTests(unittest.TestCase):
    def test_single_paid_pair_strict_schema_and_combined_cap(self) -> None:
        video = fixture(self)
        video.answers(vote(read(), control=calls()))
        video.full_usage()
        report = video.run_review()
        self.assertEqual(report["reviewed"], 1)
        self.assertEqual(len(report["clips"][0]["samples"]), 2)
        self.assertEqual(
            (report["openaiMicros"], report["verificationMicros"]), (69_000, 46_000)
        )
        self.assertEqual((INPUT_LIMIT, OUTPUT_LIMIT), (15_000, 1600))
        self.assertEqual((OPENAI_LIMIT, VERIFICATION_LIMIT), (23_000, 46_000))
        video.assert_passes(TERRA, SOL)
        _, primary, _, check = [c[2] for c in video.calls]
        self.assertEqual(primary["input"], check["input"])
        self.assertEqual(primary["text"], check["text"])
        schema = primary["text"]["format"]["schema"]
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
                row = _schema(question.form)["properties"]["reads"]["items"]
                control = _schema(question.form)["properties"]["control"]
                self.assertEqual("sweater" in control["required"], scope.session)
                self.assertEqual("sweater" in control["properties"], scope.session)
                self.assertEqual("sweater" in row["required"], scope.session)
                self.assertEqual("sweater" in row["properties"], scope.session)
                if scope.session:
                    self.assertEqual(
                        row["properties"]["sweater"],
                        {"type": "integer", "enum": list(range(17))},
                    )
                    labels = _schema(question.form)["properties"]["control"]["properties"]["state"]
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
                v.assert_passes(TERRA, SOL)
                count, primary, preflight, check = [call[2] for call in v.calls]
                self.assertEqual(primary["text"], check["text"])
                self.assertEqual(primary["input"], check["input"])
                prompt = primary["input"][0]["content"][0]["text"]
                for i, name in enumerate(SWEATERS):
                    self.assertIn(f"{i} {name}", prompt)
                self.assertNotIn("23", prompt)
                self.assertNotIn("home", prompt)
                self.assertNotIn("away", prompt)
                requests.append((count, primary, preflight, check))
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
        video.assert_passes(TERRA, SOL)
        self.assertEqual(len(video.calls[1][2]["input"][0]["content"]), 9)
        self.assertEqual(len(clip["reads"]), 3)
        self.assertEqual(len(clip["samples"]), 7)
        self.assertTrue(all(row["visible"] == sorted(unit) for row in clip["samples"]))
