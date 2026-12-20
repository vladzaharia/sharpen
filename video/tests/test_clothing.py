"""Synthetic 5 Hz crossings with independent motion and clothing changes."""

from __future__ import annotations

import unittest
from dataclasses import astuple, replace
from itertools import permutations
from math import nextafter
from unittest.mock import patch

from vision.clothing import gear_cuts
from vision.paths import ContactPoint, Vector
from vision.shirt import Vote

MEETING = 17
FULL = tuple(range(-MEETING, MEETING + 1))
Trace = list[ContactPoint]


def _gear(light: float) -> Vector:
    return light, 4.4, 5.1, 0.28


def _pair(
    steps: tuple[int, ...] = FULL,
    *,
    speed: int = 30,
    separation: int = 20,
    motion: bool = True,
    clothing: bool = True,
) -> list[Trace]:
    # The two detections pass in opposite directions. By default the tracker
    # attaches each exit to the wrong arrival. Only the meeting is close.
    paths: list[Trace] = [[], []]
    for step in steps:
        for side, path in enumerate(paths):
            lane = 1 - side if motion and step > 0 else side
            kit = 1 - side if clothing and step > 0 else side
            path.append(
                ContactPoint(
                    MEETING + step,
                    (1300 + (1 - 2 * lane) * speed * step, 600 + lane * separation, 40, 100),
                    0.95,
                    True,
                    (1.0, 6.1, 5.5),
                    _gear(0.5 + kit),
                    color=0 if abs(step) <= 2 else 9,
                    covered=abs(step) <= 2,
                )
            )
    return paths


def _both(start: int, stop: int) -> dict[int, set[int]]:
    return {k: set(range(start, stop)) for k in (0, 1)}


class ClothingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_isolates_every_link_into_inside_and_out_of_the_meeting(self) -> None:
        paths = _pair()
        self.assertEqual(gear_cuts(paths), _both(14, 22))
        # Three consecutive qualifying meetings, including the adjacent edges.
        self.assertEqual(gear_cuts(_pair(speed=15)), _both(13, 23))
        for path in paths:
            for p in path:
                p.gear = (0.8, 4.4, 4.8 + p.gear[0], 0.28)
                p.color = 0
        self.assertEqual(gear_cuts(paths), _both(14, 22))

    def test_needs_two_simultaneous_supported_paths(self) -> None:
        a, b = _pair()
        for rival in ([], b[:MEETING], b[MEETING:], b[:MEETING] + b[MEETING + 1 :]):
            self.assertEqual(gear_cuts([a, rival]), {})
        self.assertEqual(gear_cuts([a]), {})
        self.assertEqual(
            gear_cuts([[], a, [], b]), {1: set(range(14, 22)), 3: set(range(14, 22))}
        )
        for side in (0, 1):
            for direction in (-1, 1):
                for reason in ("covered", "unsupported", "weak"):
                    paths = _pair()
                    for p in paths[side]:
                        if (p.tick - MEETING) * direction > 0:
                            p.covered = reason == "covered"
                            p.supported = reason != "unsupported"
                            p.score = nextafter(0.30, 0.0) if reason == "weak" else 0.30
                    self.assertEqual(gear_cuts(paths), {}, (side, direction, reason))

    def test_requires_both_clothing_changes_and_better_motion(self) -> None:
        for motion, clothing in ((False, False), (True, False), (False, True)):
            self.assertEqual(gear_cuts(_pair(motion=motion, clothing=clothing)), {})
        paths = _pair()
        for p in paths[1]:
            p.gear = _gear(1.5)
        self.assertEqual(gear_cuts(paths), {})
        for value in ((), _gear(0.5)):
            for path in paths:
                for p in path:
                    p.gear = value
            self.assertEqual(gear_cuts(paths), {})

    def test_sparse_cuts_use_ticks_for_the_window_and_offsets_for_the_result(self) -> None:
        a, b = _pair()
        sparse = [b[MEETING + t] for t in (-16, -10, -6, 0, 6, 10, 16)]
        self.assertEqual(gear_cuts([a, sparse]), {0: set(range(14, 22)), 1: {3, 4}})
        for steps in ((-17, -10, -6), (-16, -10, -7), (-10, -6, -2)):
            self.assertEqual(gear_cuts(_pair((*steps, 0, 6, 10, 16))), {}, steps)

    def test_missing_features_in_overlap_or_excluded_samples_are_ignored(self) -> None:
        paths = _pair()
        for path in paths:
            for p in path:
                gap = abs(p.tick - MEETING)
                p.score = 0.30
                p.covered = gap == 4
                p.supported = gap != 5
                if gap <= 2 or gap in (4, 5):
                    p.gear = ()
        self.assertEqual(gear_cuts(paths), _both(14, 22))

    def test_proximity_and_immediate_sweater_conflict(self) -> None:
        self.assertEqual(gear_cuts(_pair(separation=50)), _both(14, 22))
        self.assertEqual(gear_cuts(_pair(separation=51)), {})
        paths = _pair()
        paths[0][MEETING].color = 9
        self.assertEqual(gear_cuts(paths), _both(14, 22))
        paths[1][MEETING].color = 11
        self.assertEqual(gear_cuts(paths), {})

    def test_shade_needs_three_votes_and_three_quarters_of_known_samples(self) -> None:
        for colors, conflict in (
            ((11, 11), False),
            ((11, 11, 11, 9), True),
            ((11, 11, 11, 9, 9), False),
        ):
            paths = _pair()
            for offset in range(10):
                paths[1][MEETING + 3 + offset].color = (
                    colors[offset] if offset < len(colors) else 0
                )
            self.assertEqual(gear_cuts(paths), {} if conflict else _both(14, 22), colors)

    def test_only_ten_closest_clear_samples_and_median_spread_count(self) -> None:
        for noise in (0.25, 0.2501):
            paths = _pair()
            for p in paths[0]:
                gap = MEETING - p.tick
                if gap > 12:
                    p.gear = _gear(1.5)
                elif gap >= 3:
                    p.gear = _gear(0.5 + (noise if gap % 2 else -noise))
            self.assertEqual(gear_cuts(paths), _both(14, 22) if noise == 0.25 else {})

    def test_both_distances_and_the_unrounded_margin(self) -> None:
        for change, miss, passes in (
            (0.35, 0.0, True),
            (nextafter(0.35, 0.0), 0.0, False),
            (0.75, 0.30, True),
            (0.75, nextafter(0.30, 1.0), False),
            # (0.70 - 0.30) - 0.30 rounds just below the required 0.10.
            (0.70, 0.30, False),
            (nextafter(0.70, 1.0), 0.30, True),
        ):
            a, b = _pair()
            for p, q in zip(a, b, strict=True):
                p.gear = _gear(0.0 if p.tick < MEETING else change)
                q.gear = _gear(change if q.tick < MEETING else miss)
            self.assertEqual(gear_cuts([a, b]), _both(14, 22) if passes else {}, (change, miss))

    def test_motion_improvement_and_individual_error_limits(self) -> None:
        # Each original path misses by sqrt(12^2 + 16^2) = 20 pixels.
        steps = (-5, -4, -3, 0, 3, 4, 5)
        self.assertEqual(gear_cuts(_pair(steps, speed=2, separation=16)), _both(2, 6))
        self.assertEqual(gear_cuts(_pair(steps, speed=2, separation=15)), {})
        for dy in (100, 101):
            a, b = _pair()
            for i, p in enumerate(a):
                if p.tick > MEETING:
                    x, y, w, h = p.box
                    a[i] = replace(p, box=(x, y + dy, w, h))
            self.assertEqual(gear_cuts([a, b]), _both(14, 22) if dy == 100 else {})

    def test_every_pair_sees_original_paths_regardless_of_order_or_jersey_reads(self) -> None:
        a, b = _pair()
        paths = [a, b, [replace(p) for p in b], [replace(p, supported=False) for p in a]]
        for p in a:
            p.vote = Vote((p.tick, True), 1.0, True, 0.99, 0.5, 0.3, p.tick)
        original = [path.copy() for path in paths]
        measurements = {p: astuple(p) for path in paths for p in path}
        for order in permutations(range(4)):
            ordered = [paths[k] for k in order]
            expected = {i: set(range(14, 22)) for i, k in enumerate(order) if k != 3}
            self.assertEqual(gear_cuts(ordered), expected, order)
            self.assertEqual(ordered, [original[k] for k in order])
        self.assertEqual({p: astuple(p) for path in paths for p in path}, measurements)

    def test_time_reversal_and_reflected_double_size(self) -> None:
        a, b = _pair()
        paths = [a[2:], b[:-3]]
        cuts = gear_cuts(paths)
        self.assertEqual(cuts, {0: set(range(12, 20)), 1: set(range(14, 22))})
        reverse = [
            [replace(p, tick=2 * MEETING - p.tick) for p in reversed(row)] for row in paths
        ]
        self.assertEqual(
            gear_cuts(reverse),
            {k: {len(paths[k]) - i for i in offsets} for k, offsets in cuts.items()},
        )
        for row in paths:
            for i, p in enumerate(row):
                x, y, w, h = p.box
                row[i] = replace(p, box=(3840 - 2 * (x + w), 2 * y, 2 * w, 2 * h))
        self.assertEqual(gear_cuts(paths), cuts)
