"""Trace two synthetic jersey readings through both blinded HD requests."""

from __future__ import annotations

import base64
import unittest
from itertools import combinations

from reviewer.contract import Record, settings, topics
from reviewer.evidence import tracks
from reviewer.frames import frames
from reviewer.packet import packet
from reviewer.providers import OPENAI
from test_control import calls, fixture
from test_reviewer import read, vote

TIMES = [0, 1.2, 2, 3.6, 4, 4.6, 6, 7.8]


class JerseyPacketTests(unittest.TestCase):
    def setUp(self) -> None:
        video = self.video = fixture(self)
        video.options.update(
            kind="scrimmage",
            jerseyColors=None,
            numbers=[{"number": 23, "goalie": False, "color": 9}],
        )
        video.clip.update(start=0, at=4, end=8)
        video.images(TIMES, 1280, 720)
        self.track: Record = {
            "number": "23",
            "sweater": 9,
            "side": None,
            "sideEvidence": [],
            "observations": [{"at": t} for t in TIMES],
        }
        video.clip["tracks"] = [self.track]
        self.source = frames(video.clip, video.root.resolve())
        self.assertEqual([f.at for f in self.source], TIMES)

    def review_pair(self, a: float, b: float, **second: object) -> Record:
        video = self.video
        video.calls.clear()
        self.track["numberEvidence"] = [a, b]
        self.track["sweaterEvidence"] = [a, b]
        scope = settings(video.options)
        question = packet(scope, video.clip, self.source, topics(), tracks(video.clip, scope))
        self.assertLessEqual(question.input_bound(), 15_000)
        times = [f.at for f in question.frames]
        self.assertEqual(times, sorted(set(times)))
        self.assertLessEqual({0, a, 4, b, 7.8}, set(times))

        # Citations are one-based positions in the delivered sequence, never source indices.
        count = len(times)
        digits = [times.index(t) + 1 for t in (a, b)]
        row = read(
            "touch",
            "session",
            decision=times.index(4) + 1,
            after=count,
            kit=digits,
            sweater=9,
            digits=digits,
            unit=[],
            numberConfidence=92,
        )
        control = calls(
            "unknown",
            -1,
            count,
            visible=[[]] * count,
            same=[False] * count,
            sweater=[0] * count,
        )
        video.answers(vote(row, control=control), vote({**row, **second}, control=control))
        result = video.run_review()
        self.assertEqual(result["reviewed"], 1)
        self.assertEqual(
            [c[0] for c in video.calls],
            [OPENAI + "/input_tokens", OPENAI, OPENAI + "/input_tokens", OPENAI],
        )
        preflight, first, second_count, second_body = [c[2] for c in video.calls]
        self.assertEqual(second_count["input"], second_body["input"])
        self.assertEqual(preflight["input"], first["input"])
        left = first["input"][0]["content"]
        right = second_body["input"][0]["content"]
        self.assertEqual(left[0]["text"], right[0]["text"])
        offsets = [round((t - 4) * 1000) for t in times]
        self.assertIn(f"Frame offsets in ms {offsets}", left[0]["text"])
        expected = [f.jpeg for f in self.source if f.at in times]
        self.assertEqual(
            [base64.b64decode(i["image_url"].split(",")[1]) for i in left[1:]], expected
        )
        self.assertEqual(
            [base64.b64decode(i["image_url"].split(",")[1]) for i in right[1:]], expected
        )
        (clip,) = result["clips"]
        findings: list[Record] = clip["reads"]
        (finding,) = findings
        self.assertEqual(finding["at"], 4)
        self.assertNotIn("samples", clip)
        return finding

    def test_each_pair_survives_with_opening_focus_and_closure(self) -> None:
        for a, b in combinations(TIMES, 2):
            with self.subTest(a=a, b=b):
                finding = self.review_pair(a, b)
                self.assertEqual((finding["number"], finding["numberConfidence"]), (23, 0.92))
                self.assertEqual(finding["sweater"], 9)

    def test_two_images_alone_cannot_establish_identity(self) -> None:
        self.assertNotIn("number", self.review_pair(0, 4.6, digits=[1]))
        self.assertNotIn("number", self.review_pair(0, 4.6, kit=[]))
        self.assertNotIn("number", self.review_pair(0, 4.6, sweater=1))
        self.assertNotIn("number", self.review_pair(0, 4.6, sweater=0))
        self.assertNotIn("number", self.review_pair(3.6, 4.6, numberConfidence=91))
        self.video.clip["tracks"].append(dict(self.track))
        self.assertNotIn("number", self.review_pair(3.6, 4.6))
