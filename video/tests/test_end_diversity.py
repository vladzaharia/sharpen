"""End hints share the review budget with general play and other camera views."""

from __future__ import annotations

import unittest

from test_end_selection import _window

from vision.selection import Pick, select
from vision.windows import Proposal


def _overlapping(count: int) -> list[Proposal]:
    """One continuous track, with eight-second cuts every four seconds."""
    pool = [_window(i) for i in range(count)]
    for i, p in enumerate(pool):
        p.source = pool[0].source
        for frame in p.frames:
            frame.ms -= i * 4000
            frame.pts = frame.ms * 1000
        p.end_pts -= i * 4_000_000
    return pool


def _hint(p: Proposal, offset_ms: int = 5200, strength: float = 0.94) -> None:
    scan = p.source.end_scan
    assert scan is not None
    frame = next(f for f in p.frames if f.ms == p.start_ms + offset_ms)
    scan.hints.append((p.source.measured_us(frame.pts), strength))


def _band_count(pool: list[Proposal], limit: int, picks: list[Pick]) -> int:
    ordered = sorted(pool, key=lambda p: (p.anchor.ms, p.token))
    chosen = {p.item.token for p in picks}
    return len({i * limit // len(pool) for i, p in enumerate(ordered) if p.token in chosen})


class EndDiversityTests(unittest.TestCase):
    def _check_sample(self, pool: list[Proposal], limit: int, baseline: list[Pick]) -> set[str]:
        picks = select(pool, limit, None)
        self.assertEqual(picks, select(pool[::-1], limit, None))
        audits = [p for p in baseline if p.route == "audit"]
        self.assertTrue(audits)
        self.assertEqual(picks[: len(audits)], audits)
        self.assertTrue(all(p.route == "ranked" for p in picks[len(audits) :]))
        self.assertEqual(len(picks), len(baseline))
        tokens = {p.item.token for p in picks}
        self.assertEqual(len(tokens), len(picks))
        self.assertGreaterEqual(_band_count(pool, limit, picks), _band_count(pool, limit, baseline))
        return tokens

    def test_one_hint_cannot_displace_two_general_play_windows(self) -> None:
        pool = _overlapping(12)
        baseline = select(pool, 6, None)
        self.assertEqual(len(baseline), 6)
        _hint(pool[6])  # 29.2 s, overlapping the windows on either side.
        self._check_sample(pool, 6, baseline)

    def test_priority_budget_uses_available_picks_after_duplicate_suppression(self) -> None:
        pool = _overlapping(12)
        baseline = select(pool, 12, None)
        self.assertEqual(len(baseline), 6)
        targets = [pool[i] for i in (1, 5, 7, 11)]
        for p in targets:
            _hint(p)
        chosen = self._check_sample(pool, 12, baseline)
        self.assertLessEqual(sum(p.token in chosen for p in targets), len(baseline) // 2)

    def test_clustered_hints_preserve_distinct_anchor_bands(self) -> None:
        pool = _overlapping(30)
        baseline = select(pool, 6, None)
        self.assertEqual(_band_count(pool, 6, baseline), 6)
        targets = [pool[i] for i in (0, 2, 4)]
        for p in targets:
            _hint(p)
        chosen = self._check_sample(pool, 6, baseline)
        self.assertTrue(any(p.token in chosen for p in targets))

    def test_one_moment_across_cameras_leaves_room_for_an_alternate(self) -> None:
        # The seed places the second camera in either the audit or ordinary ranking.
        for last, route in ((11, "audit"), (9, "ranked")):
            with self.subTest(second_camera=route):
                pool = [_window(i) for i in (0, 2, 3, 4, 5, 6, 7, 8, 10, last)]
                # Each camera has an eligible alternate in its own anchor band.
                before, a, b, after = pool[:4]
                for p in pool:
                    if p is not b:
                        p.source = a.source
                # Camera B starts at 18.2 s on the game clock, at its own PTS zero.
                b.source.offset_ms = 18_200
                origin = b.frames[0].pts
                for f in b.frames:
                    f.pts -= origin
                    f.ms = b.source.at(f.pts)
                b.end_pts -= origin
                baseline = select(pool, 6, None)
                self.assertEqual(len(baseline), 6)
                self.assertIn((b.token, route), [(p.item.token, p.route) for p in baseline])
                self.assertIn(a.token, {p.item.token for p in baseline})
                _hint(a, 5200, 0.80)
                _hint(b, 3000, 0.94)  # Both observations are at 21.2 s.
                chosen = self._check_sample(pool, 6, baseline)
                self.assertEqual(len(chosen & {a.token, b.token}), 1)
                self.assertTrue(chosen & {before.token, after.token})
