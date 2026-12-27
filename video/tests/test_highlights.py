"""Anonymous play landmarks from synthetic JPEGs and two mocked readers."""

from __future__ import annotations

import base64
import unittest
from copy import deepcopy
from unittest.mock import patch

from app import SOL, TERRA, through
from reviewer import review
from reviewer.contract import Record, settings, topics
from reviewer.evidence import tracks
from reviewer.frames import frames
from reviewer.packet import INPUT_LIMIT, OUTPUT_LIMIT, _schema, packet
from reviewer.providers import OPENAI_LIMIT, VERIFICATION_LIMIT
from test_anonymous_anchors import shirt
from test_control import calls, fixture
from test_reviewer import CHECK_MICROS, PAIR_LIMIT, PAIR_MICROS, PRIMARY_MICROS, read, vote

KINDS = (
    "pass",
    "goal",
    "save",
    "shot",
    "block",
    "takeaway",
    "deke",
    "rush",
    "contact",
    "recovery",
)
TIMES = [12, 12.456789, 13, 13.033333, 14.999999]


def event(**changes: object) -> Record:
    return {"kind": "pass", "frames": [1, 2, 5], "confidence": 98, **changes}


class Highlights(unittest.TestCase):
    def setUp(self) -> None:
        v = self.v = fixture(self)
        v.clip.update(start=12, at=13, end=15)
        v.images(TIMES)
        for actor in v.clip["tracks"]:
            actor.update(
                sideEvidence=TIMES,
                numberEvidence=TIMES,
                observations=[{"at": t} for t in TIMES],
            )
        self.expected: Record = {
            "id": v.clip["id"],
            "kind": "pass",
            "before": TIMES[0],
            "at": TIMES[1],
            "after": TIMES[-1],
        }

    def test_all_kinds_without_coaching_or_actor_and_no_added_calls(self) -> None:
        v = self.v
        for kind in KINDS:
            with self.subTest(kind=kind):
                v.calls.clear()
                v.answers(
                    vote(event=event(kind=kind)), vote(event=event(kind=kind, confidence=95))
                )
                self.assertEqual(
                    v.run_review(),
                    {
                        "clips": [],
                        "highlights": [dict(self.expected, kind=kind)],
                        "reviewed": 1,
                        "openaiMicros": PAIR_MICROS,
                        "verificationMicros": CHECK_MICROS,
                    },
                )
                v.assert_passes(SOL, TERRA)

    def test_no_mutation_or_link_to_coaching_decision(self) -> None:
        v = self.v
        answer = vote(read(decision=3, after=4), control=calls(count=5))
        v.answers(answer)
        before = deepcopy(v.clip)
        legacy = v.run_review()
        self.assertNotIn("highlights", legacy)
        (clip,) = legacy["clips"]
        self.assertEqual(clip["reads"][0]["number"], 23)
        self.assertEqual(clip["reads"][0]["at"], TIMES[2])
        self.assertIn("samples", clip)
        v.answers(dict(answer, event=event()))
        self.assertEqual(v.run_review(), dict(legacy, highlights=[self.expected]))
        self.assertEqual(v.clip, before)
        for annotation in (
            None,
            event(kind="none", frames=[], confidence=0),
            [event(), event()],
        ):
            v.answers(dict(answer, event=annotation))
            self.assertEqual(v.run_review(), legacy)
        v.answers(dict(answer, event=event()), answer)
        self.assertEqual(v.run_review(), legacy)

    def test_event_agreement_independent_of_read_disagreement(self) -> None:
        self.v.answers(
            vote(read(), event=event()), vote(read(decision=3, after=4), event=event())
        )
        result = self.v.run_review()
        self.assertEqual(result["clips"], [])
        self.assertEqual(result["highlights"], [self.expected])

    def test_no_partial_match_or_borrowed_citation(self) -> None:
        v = self.v
        good = vote(read(), event=event(frames=[1, 3, 5]))
        for other in (
            vote(read()),
            vote(read(), event=event(kind="goal", frames=[1, 3, 5])),
            vote(read(), event=event(frames=[2, 3, 5])),
            vote(read(), event=event(frames=[1, 4, 5])),
            vote(read(), event=event(frames=[1, 3, 4])),
            vote(read(), event=event(frames=[True, 3, 5])),
            vote(read(), event=event(frames=[1, 3.0, 5])),
        ):
            with self.subTest(other=other.get("event")):
                v.answers(good, other)
                result = v.run_review()
                self.assertNotIn("highlights", result)
                self.assertEqual(len(result["clips"]), 1)

    def test_both_must_be_live_clear_relevant_and_certain(self) -> None:
        good = vote(event=event())
        changes: list[Record] = [
            *({"phase": p} for p in ("drill", "warmup", "stopped", "missing", "uncertain")),
            *({"quality": q} for q in (64, 101, 99.0, None, True)),
            *({"relevance": r} for r in (74, 101, 99.0, None, True)),
            *({"event": event(confidence=c)} for c in (94, 101, 99.0, None, True)),
        ]
        for change in changes:
            bad = {**good, **change}
            for a, b in ((good, bad), (bad, good)):
                with self.subTest(change=change, first=a == good):
                    self.v.calls.clear()
                    self.v.answers(a, b)
                    result = self.v.run_review()
                    self.assertNotIn("highlights", result)
                    self.assertEqual(result["reviewed"], 1)
                    if a == good:
                        self.v.assert_passes(SOL, TERRA)
                        self.assertNotIn("crossChecks", result)
                        self.assertEqual(result["openaiMicros"], PAIR_MICROS)
                        self.assertEqual(result["verificationMicros"], CHECK_MICROS)
                    else:
                        self.v.assert_passes(SOL)
                        self.assertEqual(result["crossChecks"], 0)
                        self.assertEqual(result["openaiMicros"], PRIMARY_MICROS)
                        self.assertEqual(result["verificationMicros"], 0)
        self.v.answers(vote(quality=65, relevance=75, event=event(confidence=95)))
        self.assertEqual(self.v.run_review()["highlights"], [self.expected])

    def test_reject_multiple_malformed_or_attributed_even_when_repeated(self) -> None:
        malformed: object
        for malformed in (
            None,
            "goal",
            [event()],
            [event(), event(kind="shot")],
            {},
            {"kind": "goal", "frames": [1, 2, 5]},
            event(kind="penalty"),
            event(kind="none"),
            event(kind=["pass", "shot"]),
            event(number=23),
            event(side="home"),
            event(actor="private-name"),
            *(
                event(frames=refs)
                for refs in (
                    None,
                    "125",
                    [],
                    [1, 2],
                    [1, 2, 3, 4],
                    [0, 2, 5],
                    [1, 2, 6],
                    [-1, 2, 5],
                    [2, 2, 5],
                    [1, 4, 4],
                    [2, 1, 5],
                    [1, 5, 4],
                    [1, "2", 5],
                )
            ),
        ):
            with self.subTest(malformed=malformed):
                self.v.calls.clear()
                self.v.answers(vote(event=malformed))
                result = self.v.run_review()
                self.assertNotIn("highlights", result)
                self.assertEqual(result["crossChecks"], 0)
                self.v.assert_passes(SOL)
        self.v.answers(vote(event=event(), events=[event(kind="shot")]))
        self.assertNotIn("highlights", self.v.run_review())

    def test_only_completed_paid_pairs_once_per_clip_in_funded_prefix(self) -> None:
        v = self.v
        v.answers(vote(event=event()))
        v.responses[TERRA]["status"] = "incomplete"
        result = v.run_review()
        self.assertNotIn("highlights", result)
        self.assertEqual(result["reviewed"], 1)
        self.assertEqual(result["openaiMicros"], PAIR_MICROS)
        self.assertEqual(result["verificationMicros"], CHECK_MICROS)
        v.assert_passes(SOL, TERRA)
        v.responses[TERRA]["status"] = "completed"
        v.calls.clear()
        clips = [
            dict(v.clip, id="dark", quality=64),
            v.clip,
            v.clip,
            dict(v.clip, id="next"),
            dict(v.clip, id="unfunded"),
        ]
        # One extra input token on each verification affects both meters.
        v.counts[TERRA]["input_tokens"] = 2341
        v.responses[TERRA]["usage"] = {"input_tokens": 2341, "output_tokens": 240}
        options = dict(v.options, maxClips=4, openaiMicros=4 * PAIR_LIMIT)
        with patch("reviewer.TOGETHER", 1):
            result = review(clips, v.root, options, ask=through(v.send))
        self.assertEqual(result["highlights"], [self.expected, dict(self.expected, id="next")])
        self.assertEqual(result["reviewed"], 2)
        v.assert_passes(SOL, TERRA, SOL, TERRA)
        self.assertEqual(result["openaiMicros"], 2 * (PAIR_MICROS + 1))
        self.assertEqual(result["verificationMicros"], 2 * (CHECK_MICROS + 1))

    def test_scope_cannot_be_overridden_by_clip_or_response(self) -> None:
        v = self.v
        v.clip.update(kind="game", level="own", event=event())
        for level, kind, angle, row in (
            ("own", "practice", "rink", read("touch", "session")),
            ("own", "game", "goalie", read("hold")),
            ("medium", "game", "rink", read("scout0")),
            ("deep", "playoff", "rink", read("scout0")),
        ):
            with self.subTest(level=level, kind=kind, angle=angle):
                v.options.update(level=level, kind=kind)
                v.clip["angle"] = angle
                v.calls.clear()
                v.answers(vote(event=event()))
                result = v.run_review()
                self.assertEqual(result["reviewed"], 1)
                self.assertNotIn("highlights", result)
                self.assertEqual(result["crossChecks"], 0)
                v.assert_passes(SOL)
                # A valid coaching read can trigger verification, never unlock an event.
                v.calls.clear()
                phase = "drill" if kind == "practice" else "live"
                v.answers(vote(row, phase=phase, event=event()))
                checked = v.run_review()
                self.assertNotIn("highlights", checked)
                self.assertNotIn("crossChecks", checked)
                self.assertEqual(checked["clips"][0]["reads"][0]["metric"], row["metric"])
                _, first, _, second = [call[2] for call in v.calls]
                self.assertNotIn("event", first["text"]["format"]["schema"]["properties"])
                self.assertNotIn("event", second["text"]["format"]["schema"]["properties"])
                self.assertNotIn("event:", first["input"][0]["content"][0]["text"])

    def test_half_open_nonnegative_clock(self) -> None:
        self.v.answers(vote(event=event()))
        for limits in ({"start": -0.001}, {"start": 12, "end": TIMES[-1]}):
            self.v.clip.update(limits)
            self.assertNotIn("highlights", self.v.run_review())

    def test_blind_scrimmage_uses_only_submitted_frames_on_original_clock(self) -> None:
        v = self.v
        source = [82, 82.2, 82.4, 82.8, 85.100001, 85.133333, 86.5, 89.733333]
        v.options.update(kind="scrimmage", numbers=[], jerseyColors=None)
        v.clip.update(
            start=82, at=source[4], detailAt=source[5], end=90, tracks=[], closeups=True
        )
        v.images(source, 1280, 720)
        images = frames(v.clip, v.root.resolve())
        question = packet(settings(v.options), v.clip, images, topics(), [])
        sent = [f.at for f in question.frames]
        self.assertEqual(len(sent), 7)
        self.assertLessEqual(question.input_bound(), INPUT_LIMIT)
        index = sent.index(source[5]) + 1
        v.answers(vote(event=event(frames=[index - 1, index, len(sent)])))
        result = v.run_review()
        self.assertEqual(
            result["highlights"],
            [dict(self.expected, before=source[4], at=source[5], after=source[-1])],
        )
        _, a, _, b = [c[2] for c in v.calls]
        left = a["input"][0]["content"][1:]
        right = b["input"][0]["content"][1:]
        self.assertEqual(
            [base64.b64decode(f["image_url"].split(",")[1]) for f in left],
            [f.jpeg for f in question.frames],
        )
        self.assertEqual(
            [base64.b64decode(f["image_url"].split(",")[1]) for f in right],
            [f.jpeg for f in question.frames],
        )
        v.answers(vote(event=event(frames=[1, 2, len(source)])))
        self.assertNotIn("highlights", v.run_review())

    def test_closeups_leave_room_for_both_independent_jersey_checks(self) -> None:
        v = self.v
        v.options.update(kind="scrimmage", numbers=[], jerseyColors=None)
        v.clip.update(
            start=0,
            at=4,
            detailAt=2,
            end=8,
            closeups=True,
            visualChecks=True,
            tracks=[shirt(9, 1, 4, 6, 7, number="23"), shirt(4, 1, 4, 6, 7, number="34")],
        )
        v.images(list(range(8)), 1280, 720)
        scope = settings(v.options)
        images = frames(v.clip, v.root.resolve())
        q = packet(scope, v.clip, images, topics(), tracks(v.clip, scope))
        self.assertEqual(len(q.frames), 7)
        self.assertLessEqual(q.input_bound(), INPUT_LIMIT)
        for label in ("crop blue #23", "crop red #34"):
            self.assertNotIn(label, q.prompt)
            self.assertIn(label, q.checks)

    def test_strict_schema_with_five_required_hd_views_and_full_charges(self) -> None:
        v = self.v
        v.options.update(kind="playoff")
        times = [0, 11.1, 26.888899, 43.5, 59.966666]
        v.images(times, 1280, 720)
        v.clip.update(start=0, at=times[2], end=60, closeups=True)
        for actor in v.clip["tracks"]:
            actor.update(
                sideEvidence=times[1::2],
                numberEvidence=times[1::2],
                observations=[{"at": t} for t in times],
            )
        scope = settings(v.options)
        images = frames(v.clip, v.root.resolve())
        q = packet(scope, v.clip, images, topics(), tracks(v.clip, scope))
        self.assertEqual(q.frames, images)
        self.assertLessEqual(q.input_bound(), INPUT_LIMIT)
        v.full_usage()
        v.answers(vote(event=event(kind="goal")))
        result = v.run_review()
        self.assertEqual(result["highlights"][0]["kind"], "goal")
        self.assertEqual((INPUT_LIMIT, OUTPUT_LIMIT), (15_000, 1600))
        self.assertEqual((OPENAI_LIMIT, VERIFICATION_LIMIT), (46_000, 23_000))
        self.assertEqual(
            (result["openaiMicros"], result["verificationMicros"]), (69_000, 23_000)
        )
        v.assert_passes(SOL, TERRA)
        for _, _, body in v.calls:
            self.assertEqual(body["text"]["format"]["schema"], _schema(q.form))
        self.assertIn("event", _schema(q.form)["required"])
        annotation = _schema(q.form)["properties"]["event"]
        self.assertFalse(annotation["additionalProperties"])
        self.assertEqual(set(annotation["required"]), {"kind", "frames", "confidence"})
        self.assertEqual(set(annotation["properties"]["kind"]["enum"]), {"none", *KINDS})
        for phrase in (
            "whole puck visibly crosses goal line between posts under bar",
            "clear body contact (review only, no ruling/praise)",
            "Pass needs release, clear transit and teammate control",
            "Never infer from proximity/aftermath",
        ):
            self.assertIn(phrase, q.prompt)
