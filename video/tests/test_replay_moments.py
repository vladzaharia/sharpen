"""Prove anonymous replay landmarks against paid pictures and retained camera time."""

from __future__ import annotations

import os
import unittest
from copy import deepcopy
from fractions import Fraction
from functools import partial
from pathlib import Path
from unittest.mock import patch

from test_control import fixture
from test_processor import request, synthetic
from test_retained_cache import manifest
from test_reviewer import jpeg, read, vote

from processor.job import execute
from processor.moments import replay_moments
from reviewer import review
from reviewer.contract import Record, settings
from reviewer.providers import ANTHROPIC, OPENAI


def proposal(key: str, at_us: int = 3_000_002) -> Record:
    # The coaching focus is frame four. The play happens on frame three.
    frames = [
        {
            "path": f"film/{key}/frame-{i}.jpg",
            "pts": 700_000 + delta,
            "at": (at_us + delta) / 1_000_000,
        }
        for i, delta in enumerate((-500_000, -250_001, 0, 200_013, 500_000), 1)
    ]
    return {
        "id": key,
        "angle": "rink",
        "inputIndex": 1,
        "quality": 85,
        "start": frames[0]["at"],
        "at": frames[3]["at"],
        "end": (at_us + 750_000) / 1_000_000,
        "path": f"film/{key}/clip.mp4",
        "timeBase": "1/1000000",
        "frames": frames,
    }


def pictures(root: Path, clip: Record) -> None:
    for i, frame in enumerate(clip["frames"]):
        path = root / frame["path"]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(jpeg(i))


def claim(clip: Record, kind: str = "pass") -> Record:
    frames = clip["frames"]
    return {
        "id": clip["id"],
        "kind": kind,
        "before": frames[1]["at"],
        "at": frames[2]["at"],
        "after": frames[4]["at"],
    }


class ReplayMoments(unittest.TestCase):
    def setUp(self) -> None:
        self.clip = proposal("cut")
        self.scope = settings(request())
        self.replay = manifest((2.500002, 0.5), (3.000002, 0.25), (3.250002, 0.5))
        self.sources = [1, 1, 1]
        self.hit = claim(self.clip)
        self.paid: Record = {"reviewed": 1, "clips": [], "highlights": [self.hit]}
        self.expected: Record = {
            "kind": "pass",
            "before": 2.750001,
            "at": 3.000002,
            "after": 3.500002,
        }

    def export(self, result: Record, *clips: Record) -> list[Record]:
        return replay_moments(result, list(clips), self.scope, self.replay, self.sources)

    def test_two_paid_votes_keep_the_play_separate_from_the_named_read(self) -> None:
        v = fixture(self)
        v.clip.update(self.clip)
        pictures(v.root, v.clip)
        times = [f["at"] for f in v.clip["frames"]]
        for track in v.clip["tracks"]:
            track.update(
                sideEvidence=times,
                numberEvidence=times,
                observations=[{"at": t} for t in times],
            )
        self.scope = settings(v.options)
        cue = read(before=1, decision=4, after=5)
        event = {"kind": "pass", "frames": [2, 3, 5], "confidence": 98}
        v.answers(vote(cue, event=event))
        original = deepcopy(v.clip)
        result = v.run_review()
        self.assertEqual(result["highlights"], [self.hit])
        (coaching,) = result["clips"]
        (named,) = coaching["reads"]
        self.assertEqual((named["number"], named["at"]), (23, self.clip["at"]))
        saved = deepcopy(result)
        self.assertEqual(self.export(result, v.clip), [self.expected])
        self.assertEqual((result, v.clip), (saved, original))
        self.assertEqual(
            [c[0] for c in v.calls],
            [OPENAI + "/input_tokens", OPENAI, ANTHROPIC + "/count_tokens", ANTHROPIC],
        )

        # Agreeing on the coaching decision cannot resolve a disputed exposure.
        v.answers(vote(cue, event=event), vote(cue, event=dict(event, frames=[2, 4, 5])))
        disputed = v.run_review()
        self.assertNotIn("highlights", disputed)
        self.assertEqual(disputed["clips"], saved["clips"])
        self.assertEqual(self.export(disputed, v.clip), [])

    def test_all_kinds_follow_the_paid_id_even_when_the_first_camera_is_skipped(self) -> None:
        v = fixture(self)
        pictures(v.root, self.clip)
        skipped = dict(proposal("dark"), quality=64, inputIndex=0)
        options = request(
            kind="scrimmage", maxClips=2, openaiMicros=36000, anthropicMicros=3600
        )
        self.scope = settings(options)
        offered = [skipped, self.clip]
        for kind in (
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
        ):
            with self.subTest(kind=kind):
                v.calls.clear()
                v.answers(vote(event={"kind": kind, "frames": [2, 3, 5], "confidence": 95}))
                paid = review(
                    [*offered, proposal("unfunded")], v.root, options, transport=v.send
                )
                self.assertEqual((paid["clips"], paid["reviewed"]), ([], 1))
                self.assertEqual(paid["highlights"], [claim(self.clip, kind)])
                self.assertEqual(self.export(paid, *offered), [dict(self.expected, kind=kind)])
                self.assertEqual(
                    replay_moments(paid, offered, self.scope, self.replay, [0, 0, 0]), []
                )
                self.assertEqual(
                    [c[0] for c in v.calls],
                    [OPENAI + "/input_tokens", OPENAI, ANTHROPIC + "/count_tokens", ANTHROPIC],
                )

    def test_game_playoff_and_scrimmage_landmarks_need_no_actor_or_read(self) -> None:
        for kind in ("game", "playoff", "scrimmage"):
            for side in ("home", "away"):
                with self.subTest(kind=kind, side=side):
                    self.scope = settings(request(kind=kind, expectedSide=side))
                    self.assertEqual(self.export(self.paid, self.clip), [self.expected])
        for level, kind in (("own", "practice"), ("medium", "game"), ("deep", "playoff")):
            with self.subTest(level=level, kind=kind):
                self.scope = settings(request(level=level, kind=kind))
                self.assertEqual(self.export(self.paid, self.clip), [])

    def test_one_check_can_support_a_read_and_highlight_only_on_the_same_cut(self) -> None:
        other = proposal("other")
        result = dict(self.paid, reviewed=2, crossChecks=1, clips=[{"id": "cut"}])
        self.assertEqual(self.export(result, self.clip, other), [self.expected])
        result["clips"] = [{"id": "other"}]
        self.assertEqual(self.export(result, self.clip, other), [])
        self.assertEqual(
            self.export(dict(result, crossChecks=2), self.clip, other), [self.expected]
        )
        for invalid in (0, True, None, 0.5, 3):
            with self.subTest(invalid=invalid):
                changed = dict(self.paid, reviewed=2, crossChecks=invalid)
                self.assertEqual(self.export(changed, self.clip, other), [])

    def test_only_one_anonymous_landmark_per_paid_original(self) -> None:
        other = proposal("other")
        for bad in (
            {},
            {"reviewed": 1},
            dict(self.paid, reviewed=0),
            dict(self.paid, reviewed=True),
            dict(self.paid, reviewed=3),
            dict(self.paid, highlights=[self.hit, claim(other)]),
            dict(self.paid, reviewed=2, highlights=[self.hit, claim(self.clip, "shot")]),
            *(
                dict(self.paid, highlights=[dict(self.hit, **extra)])
                for extra in (
                    {"id": "unoffered"},
                    {"kind": "penalty"},
                    {"team": "home"},
                    {"number": 0},
                    {"side": "away"},
                )
            ),
        ):
            with self.subTest(result=bad):
                self.assertEqual(self.export(bad, self.clip, other), [])
        self.assertEqual(self.export(self.paid, self.clip, deepcopy(self.clip)), [])

    def test_each_landmark_must_cite_three_ordered_exact_frame_times(self) -> None:
        for field in ("before", "at", "after"):
            for value in (round(self.hit[field] + 0.000001, 6), 3.0000021, None, True):
                with self.subTest(field=field, value=value):
                    event = {**self.hit, field: value}
                    self.assertEqual(
                        self.export(dict(self.paid, highlights=[event]), self.clip), []
                    )
        for stamp in (self.hit["at"], self.clip["at"]):
            self.assertEqual(
                self.export(
                    dict(self.paid, highlights=[dict(self.hit, before=stamp)]), self.clip
                ),
                [],
            )

    def test_missing_foreign_or_contradictory_exposures_do_not_travel(self) -> None:
        for field in ("frames", "timeBase", "inputIndex"):
            with self.subTest(missing=field):
                clip = deepcopy(self.clip)
                del clip[field]
                self.assertEqual(self.export(self.paid, clip), [])
        for field, value in (
            ("pts", 702_000),  # Two milliseconds away from the claimed exposure.
            ("pts", 449_999),  # Repeated exposure with a different label.
            ("path", "film/other/frame-3.jpg"),
        ):
            with self.subTest(field=field, value=value):
                clip = deepcopy(self.clip)
                clip["frames"][2][field] = value
                self.assertEqual(self.export(self.paid, clip), [])
        for field in ("pts", "path"):
            clip = deepcopy(self.clip)
            del clip["frames"][2][field]
            self.assertEqual(self.export(self.paid, clip), [])
        clip = deepcopy(self.clip)
        del clip["frames"][2]
        self.assertEqual(self.export(self.paid, clip), [])

    def test_adjoining_parts_must_cover_the_whole_original_on_one_rink_camera(self) -> None:
        self.assertEqual(self.export(self.paid, self.clip), [self.expected])
        for fields in ({"angle": "goalie"}, {"inputIndex": 0}, {"inputIndex": True}):
            self.assertEqual(self.export(self.paid, {**self.clip, **fields}), [])
        for indices in ([1, 0, 1], [1, 1], [0, 0, 0]):
            self.assertEqual(
                replay_moments(self.paid, [self.clip], self.scope, self.replay, indices), []
            )
        for i in range(3):
            # A one-microsecond gap matters even outside the three cited frames.
            with self.subTest(part=i):
                broken = deepcopy(self.replay)
                part = broken["parts"][i]
                part["seconds"] = round(part["seconds"] - 0.000001, 6)
                self.assertEqual(
                    replay_moments(self.paid, [self.clip], self.scope, broken, self.sources), []
                )

    def test_order_and_dedup_use_kind_and_exact_two_second_boundary(self) -> None:
        candidates = [
            proposal("later", 5_000_003),
            proposal("boundary", 5_000_002),
            proposal("near", 4_999_999),
            proposal("other"),
            self.clip,
        ]
        events = [claim(c, "goal" if c["id"] == "other" else "shot") for c in candidates]
        paid = {"reviewed": len(events), "clips": [], "highlights": events}
        before = deepcopy((paid, candidates))
        result = replay_moments(paid, candidates, self.scope, manifest((0, 10)), [1])
        self.assertEqual((paid, candidates), before)
        self.assertEqual(
            [(m["kind"], m["at"]) for m in result],
            [("goal", 3.000002), ("shot", 3.000002), ("shot", 5.000003)],
        )


class GeneratedLandmarks(unittest.TestCase):
    def test_real_vision_to_job_export_with_and_without_agreement(self) -> None:
        v = fixture(self)
        self.enterContext(patch.dict(os.environ, {"HONE_YOLOX_PATH": ""}))
        film = synthetic(v.root / "generated.mp4", "30000/1001")
        event = {"kind": "save", "frames": [1, 2, 3], "confidence": 98}
        feed = {"angle": "rink", "seconds": 5, "offset": 1.123456}
        for kind, agree in (("game", True), ("scrimmage", True), ("game", False)):
            with self.subTest(kind=kind, agree=agree):
                root = v.root / f"{kind}-{agree}"
                (root / "raw").mkdir(parents=True)
                (root / "raw" / "0").write_bytes(film)
                job = request(kind=kind, feeds=[feed])
                if kind == "scrimmage":
                    job["archiveFirst"] = True
                v.calls.clear()
                v.answers(vote(event=event), vote(event=event if agree else None))
                with (
                    patch("reviewer.review", partial(review, transport=v.send)),
                    patch("processor.job.replay_moments", wraps=replay_moments) as export,
                ):
                    done = execute(root, job)
                self.assertEqual(done["state"], "complete", done)
                self.assertEqual((done["reviewed"], done["clips"]), (1, []))
                self.assertNotIn("crossChecks", done)
                self.assertEqual(
                    [c[0] for c in v.calls],
                    [OPENAI + "/input_tokens", OPENAI, ANTHROPIC + "/count_tokens", ANTHROPIC],
                )
                export.assert_called_once()
                reviewed, (clip,), _, replay, sources = export.call_args.args
                self.assertEqual((replay, sources), (done["replay"], [0]))
                for meter in ("openaiMicros", "anthropicMicros"):
                    self.assertEqual(done[meter], reviewed[meter])
                if not agree:
                    self.assertNotIn("highlights", reviewed)
                    self.assertNotIn("highlights", done)
                    continue
                first, middle, last = clip["frames"][:3]
                for frame in (first, middle, last):
                    elapsed = Fraction(clip["timeBase"]) * frame["pts"]
                    self.assertEqual(frame["at"], round(1.123456 + float(elapsed), 6))
                expected = {
                    "kind": "save",
                    "before": first["at"],
                    "at": middle["at"],
                    "after": last["at"],
                }
                self.assertEqual(reviewed["highlights"], [dict(expected, id=clip["id"])])
                self.assertEqual(done["highlights"], [expected])
