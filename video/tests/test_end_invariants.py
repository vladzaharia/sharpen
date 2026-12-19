"""Near-net hints must preserve a whole-scrimmage sample of existing observations."""

from __future__ import annotations

import unittest
from collections import Counter
from itertools import combinations, pairwise
from random import Random

from test_end_selection import _window

from vision.selection import Pick, _duplicates, select
from vision.windows import Proposal


def _pool(limit: int, rng: Random, single_number: bool) -> list[Proposal]:
    """Paired rink cameras, with overlapping cuts and occasional identical anchors."""
    pool = [_window(i) for i in range(2 * (limit + 3))]
    cameras = (pool[0].source, pool[1].source)
    cameras[1].offset_ms = 2000
    start = 0
    for a, b in zip(pool[::2], pool[1::2], strict=True):
        start += rng.choice((4000, 4000, 8000, 12000))
        number = "17" if single_number else rng.choice(("17", "17", "9", None, None))
        lag = rng.choice((0, 0, 800, 2200))
        for camera, p in enumerate((a, b)):
            p.source = cameras[camera]
            p.quality = rng.choice((65, 75, 85, 95, 100))
            shift = (start + camera * lag - p.source.offset_ms) * 1000 - p.frames[0].pts
            for frame in p.frames:
                frame.pts += shift
                frame.ms = p.source.at(frame.pts)
                frame.players[1].number = number
            p.end_pts += shift
    pool[-1].signature = pool[0].signature  # A shifted copy at a distant time.
    rng.shuffle(pool)
    return pool


def _cluster(ordered: list[Proposal], rng: Random) -> set[tuple[int, int]]:
    hints = set()
    width = len(ordered) // 3
    first = rng.randrange(len(ordered) - width + 1)
    for p in ordered[first : first + width]:
        scan = p.source.end_scan
        assert scan is not None
        # Each camera shares one chronological scan across all its windows.
        scan.hints.append((p.source.measured_us(p.anchor.pts), rng.choice((0.80, 0.90, 0.95))))
        hints.add((p.source.index, p.anchor.pts))
    return hints


def _covered_ms(picks: list[Pick]) -> int:
    """Count each interval between cut boundaries once, even across cameras."""
    spans = [(p.item.start_ms, p.item.end_ms) for p in picks]
    edges = sorted({t for span in spans for t in span})
    return sum(b - a for a, b in pairwise(edges) if any(lo <= a < hi for lo, hi in spans))


class EndInvariantsTests(unittest.TestCase):
    def _check_pool(self, limit: int, single_number: bool = False) -> bool:
        rng = Random(limit)
        pool = _pool(limit, rng, single_number)
        ordered = sorted(pool, key=lambda p: (p.anchor.ms, p.token))
        bands = {p.token: i * limit // len(pool) for i, p in enumerate(ordered)}
        evidence = {p.token: (p.start_ms, p.end_pts, p.evidence(None, False)) for p in pool}
        baseline = select(pool, limit, None)
        hints = _cluster(ordered, rng)
        picks = select(pool, limit, None)
        self.assertEqual(picks, select(ordered, limit, None))
        audits = [p for p in baseline if p.route == "audit"]
        self.assertTrue(audits)
        self.assertEqual(picks[: len(audits)], audits)
        self.assertTrue(all(p.route == "ranked" for p in picks[len(audits) :]))
        self.assertLessEqual(len(picks), limit)
        self.assertLessEqual(sum(p.detail is not None for p in picks), len(baseline) // 2)

        exposures: Counter[str] = Counter()
        for pick in picks:
            p = pick.item
            self.assertLessEqual(pick.score, 100)
            self.assertGreaterEqual(pick.score, 0 if pick.route == "audit" else 40)
            self.assertEqual((p.start_ms, p.end_pts, p.evidence(None, False)), evidence[p.token])
            self.assertFalse(any(frame.pucks for frame in p.frames))
            if pick.detail:
                self.assertIn(pick.detail.pts, {frame.pts for frame in p.frames})
                self.assertIn((p.source.index, pick.detail.pts), hints)
            number = p.labels(p.keys[0], "number")[0]
            if number is not None:
                exposures[number] += 1
        self.assertLessEqual(max(exposures.values(), default=0), 12)
        if single_number:
            self.assertEqual(exposures["17"], 12)
        for a, b in combinations(picks, 2):
            self.assertFalse(_duplicates(a.item, b.item), (a.item.token, b.item.token))

        self.assertGreaterEqual(len(picks), len(baseline))
        self.assertGreaterEqual(_covered_ms(picks), _covered_ms(baseline))
        self.assertGreaterEqual(
            len({bands[p.item.token] for p in picks}),
            len({bands[p.item.token] for p in baseline}),
        )

        original = {p.item.token for p in baseline}
        return any(p.item.token not in original for p in picks if p.detail)

    def test_clustered_hints_preserve_coverage(self) -> None:
        replaced = False
        for limit in range(6, 19):
            with self.subTest(limit=limit):
                replaced |= self._check_pool(limit)
        self.assertTrue(replaced, "Expected at least one hinted replacement across all pools")

    def test_repeated_number_across_cameras_limits_available_reviews(self) -> None:
        self._check_pool(18, single_number=True)
