"""An end view may reorder a subset of valid scrimmage clips and nothing else."""

from __future__ import annotations

import unittest
from fractions import Fraction
from unittest.mock import patch

import vision
from test_vision_evidence import proposal
from vision import media
from vision.end_motion import EndScan
from vision.selection import _end_focus, select
from vision.shape import Shape
from vision.windows import Proposal


def _window(i: int) -> Proposal:
    c = proposal(i, quality=85)
    c.source.time_base = Fraction(1, 1_000_000)
    c.source.panorama = Shape((3840, 1920))
    c.source.end_scan = EndScan()
    for s, t in zip(c.frames, (0, 3000, 5200, 7000, 7800), strict=True):
        s.ms = i * 8000 + t
        s.pts = s.ms * 1000
    c.end_pts = (i + 1) * 8_000_000
    return c


def _mark(p: Proposal, offset: int, strength: float = 0.94) -> None:
    assert p.source.end_scan
    p.source.end_scan.hints = [(p.frames[0].pts + offset, strength)]


class EndSelectionTests(unittest.TestCase):
    def test_only_scheduled_native_own_scrimmages(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        for kind, level, hz, canvas, seconds, limit, angle, expected in (
            ("scrimmage", "own", 30, (3840, 1920), 240, 6, "rink", True),
            ("scrimmage", "own", 29.97, (3840, 1920), 240, 5, "rink", True),
            ("game", "own", 30, (3840, 1920), 240, 6, "rink", False),
            ("playoff", "own", 30, (3840, 1920), 240, 6, "rink", False),
            ("practice", "own", 30, (3840, 1920), 240, 6, "rink", False),
            ("scrimmage", "medium", 30, (3840, 1920), 240, 6, "rink", False),
            ("scrimmage", "deep", 30, (3840, 1920), 240, 6, "rink", False),
            ("scrimmage", "own", 30, (3840, 1920), None, 6, "rink", False),
            ("scrimmage", "own", 30, (3840, 1920), 240, 4, "rink", False),
            ("scrimmage", "own", 30, (3840, 1920), 240, 6, "goalie", False),
            ("scrimmage", "own", 30, (1920, 960), 240, 6, "rink", False),
            ("scrimmage", "own", 30, None, 240, 6, "rink", False),
            ("scrimmage", "own", 25, (3840, 1920), 240, 6, "rink", False),
        ):
            c = proposal(0)
            c.source.fps = hz
            c.source.panorama = Shape(canvas) if canvas else None
            c.source.angle = angle
            options: media.Record = {"kind": kind, "level": level, "maxClips": limit}
            if seconds:
                options["gameSeconds"] = seconds
            with (
                self.subTest(case=(options, hz, canvas, angle)),
                patch.object(vision, "probe", return_value=c.source),
                patch.object(
                    vision, "collect", return_value=({"complete": False, "intervals": []}, [])
                ),
            ):
                report = vision.process([{"path": "film", "offset": 0}], "unused", options)
                self.assertEqual(c.source.end_scan is not None, expected)
                self.assertFalse(report["coverage"]["complete"])
                self.assertEqual(report["clips"], [])

    def test_window_needs_an_actual_observation_plus_both_sides_of_the_play(self) -> None:
        c = _window(7)
        for offset, ok in (
            (-1, False),
            (2999999, False),
            (3000000, True),
            (3900000, False),
            (4600000, False),
            (5199999, False),
            (5200000, True),
            (7000000, True),
            (7000001, False),
            (8000000, False),
        ):
            with self.subTest(us=offset):
                _mark(c, offset)
                self.assertEqual(_end_focus(c) is not None, ok)
        _mark(c, 5200000)
        c.source.angle = "goalie"
        self.assertIsNone(_end_focus(c))

    def test_targeting_is_bounded_preserves_audit_and_does_not_create_plays(self) -> None:
        pool = [_window(i) for i in range(24)]
        original = select(pool, 6, None)
        targets = [p for p in pool if p.token not in {r.item.token for r in original}]
        evidence = [p.evidence(None, True) for p in pool]
        for i, p in enumerate(targets):
            _mark(p, 5200000, 0.95 - i * 0.01)
        ranked = select(pool, 6, None)
        self.assertEqual(len(ranked), 6)
        self.assertEqual(original[0], ranked[0])
        self.assertEqual(ranked[0].route, "audit")
        # The strongest three eligible replacements occupy different time
        # bands. Three close hints must not evict two other bands.
        promoted = [pick for pick in ranked if pick.detail]
        self.assertEqual(len(promoted), 3)
        self.assertEqual([c.item.token for c in promoted], [pool[i].token for i in (0, 4, 8)])
        self.assertEqual(
            [c.detail.pts for c in promoted if c.detail],
            [pool[i].frames[2].pts for i in (0, 4, 8)],
        )
        self.assertTrue(all(c.route == "ranked" for c in ranked[1:]))
        self.assertEqual(ranked, select(pool[::-1], 6, None))
        self.assertEqual([p.evidence(None, True) for p in pool], evidence)
        self.assertTrue(all(not s.pucks for p in pool for s in p.frames))
        self.assertTrue(all(0 <= p.score <= 100 for p in ranked))

    def test_absent_evidence_and_scouting_retain_prior_selection(self) -> None:
        pool = [_window(i) for i in range(15)]
        cases = [(4, None, None), (6, "home", None), (26, None, 6)]
        prior = [select(pool, n, side, review_limit=cap) for n, side, cap in cases]
        for j, p in enumerate(pool):
            _mark(p, 5200000, 0.72 + j * 0.01)
        for row, (n, side, cap) in zip(prior, cases, strict=True):
            self.assertEqual(row, select(pool, n, side, review_limit=cap))
        self.assertEqual(select(pool, 0, None), [])

    def test_same_event_cannot_take_two_priority_slots(self) -> None:
        pool = [_window(i) for i in range(25)]
        skipped = {c.item.token for c in select(pool, 6, None)}
        a, b, c, d = (pool[i] for i in (0, 1, 6, 10))
        self.assertFalse({x.token for x in (a, b, c, d)} & skipped)
        for s, t in zip(b.frames, a.frames, strict=True):
            s.pts = t.pts + 1_000_000
            s.ms = t.ms + 1000
        b.end_pts = a.end_pts + 1_000_000
        for p, weight in ((a, 0.96), (b, 0.94), (c, 0.92), (d, 0.90)):
            _mark(p, 5200000, weight)
        got = select(pool, 6, None)
        self.assertEqual([v.item.token for v in got[1:4]], [a.token, c.token, d.token])
        self.assertNotIn(b.token, [v.item.token for v in got])
