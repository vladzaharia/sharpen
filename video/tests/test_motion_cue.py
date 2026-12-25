"""Movement may prioritize footage, never manufacture an observed action."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from test_end_selection import _window
from test_vision_evidence import player

from processor.report import timed_evidence
from reviewer.contract import Record, Scope, topics
from reviewer.frames import Frame
from reviewer.packet import INPUT_LIMIT, packet
from vision import _evidence
from vision.motion_cue import movement
from vision.selection import Pick, select
from vision.shape import Shape
from vision.transits import Transit
from vision.windows import Proposal


def path(i: int, offset: int = 0) -> Transit:
    return Transit(
        tuple(
            (i * 8_000_000 + t * 200_000 + offset, float(1400 + 20 * t), 960.0)
            for t in range(21, 33)
        ),
        64.0,
    )


def fixture() -> list[Proposal]:
    pool = [_window(i) for i in range(32)]
    src = pool[0].source
    src.measured_plane = src.check_prints = src.replay_tracking = True
    src.fps = 30
    src.width, src.height = 1280, 640
    src.restrict(0, 300)
    for p in pool:
        p.source = src
    return pool


class MotionReview(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.pool = fixture()
        self.src = self.pool[0].source
        self.p = self.pool[0]
        self.src.transits = [path(0)]

    def test_measured_picture_and_both_sides_of_the_entire_run(self) -> None:
        cue = movement(self.p)
        assert cue
        self.assertEqual(cue.hint(), {"times": [3, 5.2, 7], "x": 0.5, "y": 0.5})
        self.src.transits = [path(0, 1)]
        self.assertIsNone(movement(self.p))
        self.src.transits = [path(0)]
        self.p.frames.pop(1)
        self.assertIsNone(movement(self.p))
        self.assertIsNone(movement(self.pool[1]))

    def test_calibrated_own_camera_required(self) -> None:
        for name, value in (
            ("replay_tracking", False),
            ("angle", "goalie"),
            ("panorama", Shape((1920, 960))),
            ("window", None),
            ("measured_plane", False),
        ):
            with self.subTest(name=name), patch.object(self.src, name, value):
                self.assertIsNone(movement(self.p))

    def test_full_selection_preserves_audits_counts_and_scores(self) -> None:
        self.src.transits = []
        initial = select(self.pool, 8, None)
        used = {pick.item.token for pick in initial}
        self.src.transits = [path(i) for i, p in enumerate(self.pool) if p.token not in used]
        result = select(list(reversed(self.pool)), 8, None)
        self.assertEqual([pick.score for pick in result], [pick.score for pick in initial])
        self.assertEqual([pick.route for pick in result], [pick.route for pick in initial])
        self.assertEqual(result[:2], initial[:2])
        self.assertEqual(sum(pick.item.token not in used for pick in result), 2)
        self.assertEqual(
            [int(p.item.start_ms / 32000) for p in initial],
            [int(p.item.start_ms / 32000) for p in result],
        )
        for pick in initial:
            pick.item.keys.append(2)
            for f in pick.item.frames:
                f.players[2] = player(210, "0", "home")
        self.assertEqual(
            [p.item.token for p in select(self.pool, 8, None)],
            [p.item.token for p in initial],
        )

    def test_optional_hint_never_replaces_or_changes_media_evidence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, patch("vision.render", return_value=False):
            first = _evidence(Pick(self.p, 85, "ranked"), Path(tmp), None, True)
        with tempfile.TemporaryDirectory() as tmp, patch("vision.render", return_value=False):
            audit = _evidence(Pick(self.p, 85, "audit"), Path(tmp), None, True)
        self.assertTrue(timed_evidence(first))
        self.assertIn("motionCue", first)
        self.assertNotIn("motionCue", audit)
        self.assertEqual(first["tracks"], audit["tracks"])
        self.assertEqual(first["puckCandidates"], [])
        self.assertNotIn("highlights", first)

    def test_tentative_position_is_a_second_reader_check_only(self) -> None:
        cue = movement(self.p)
        assert cue
        scope = Scope("own", "scrimmage", "home", {}, {})
        fs = [Frame(s.pts / 1e6, b"", 1280, 640) for s in self.p.frames]
        clip: Record = {
            "motionCue": cue.hint(),
            "angle": "rink",
            "at": 5.2,
            "visualChecks": True,
            "tracks": [],
        }
        result = packet(scope, clip, fs, topics(), [])
        self.assertEqual(result.frames, fs)
        self.assertLessEqual(result.input_bound(), INPUT_LIMIT)
        self.assertNotIn("moving spot", result.prompt)
        self.assertIn("Verify moving spot: frame 3 at 50.0%,50.0%", result.checks)
        self.assertNotIn("pass", result.checks)
        for key, bad in (
            ("times", [3, 5.200001, 7]),
            ("times", [7, 5.2, 3]),
            ("times", [3, 3, 7]),
            ("x", float("nan")),
            ("x", False),
            ("y", 1.01),
            ("x", "0.5"),
        ):
            clip["motionCue"] = {**cue.hint(), key: bad}
            self.assertFalse(packet(scope, clip, fs, topics(), []).checks)
        clip["motionCue"] = cue.hint()
        for kind in ("medium", "deep"):
            scout = Scope(
                kind,
                "game",
                "home",
                {"home": ("#121212", "#f8f8f8"), "away": ("#ff5036", "#fff000")},
                {},
            )
            self.assertFalse(packet(scout, clip, fs, topics(), []).checks)
        clip["visualChecks"] = False
        self.assertFalse(packet(scope, clip, fs, topics(), []).checks)
