"""Synthetic native luma, component and clock checks. No decoder or weights."""

from __future__ import annotations

import itertools
import unittest
from dataclasses import FrozenInstanceError, replace
from unittest.mock import patch

import cv2 as cv
import numpy as np

from vision.detection import Box
from vision.media import MAX_FEED_MS, Image
from vision.transit_pixels import Pixels, Spot, _diameter, _region, _spots
from vision.transits import Transit, TransitScan, _Paths


def _disc(image: Image, x: int, y: int, color: int) -> None:
    patch = image[y - 2 : y + 3, x - 3 : x + 4]
    patch[1:-1] = color
    patch[:, 1:-1] = color


def _mark(i: int, lane: int = 0) -> Spot:
    return Spot(
        i * 200_000,
        (1600.0 + 60 * i, 1000.0 + lane),
        complex(i * 25, lane),
        7.5,
        0.5,
        99,
        68.0,
        0,
        0,
        8.0,
    )


def _runs(rows: list[list[Spot]]) -> list[Transit]:
    paths = _Paths()
    for row in rows:
        paths.add(row)
    paths.add([])
    return paths.selected


class TransitTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.image: Image = np.full((1920, 3840, 3), 200, np.uint8)

    def test_causal_native_measurements_and_exact_dithered_clock(self) -> None:
        # A known 31-pixel silhouette, left edge lighter by 42 video luma
        # levels. The reference weights place the center 0.128 px right.
        scan = TransitScan()
        times = [43_210 + i * 200_000 + (0, 2000, 0, -1000)[i % 4] for i in range(11)]
        for i, at in enumerate(times):
            self.image[990:1010] = 200
            x = 1240 + 60 * i
            _disc(self.image, x, 1000, 85)
            self.image[999:1002, x - 3] = 134
            scan.add(self.image, [(80, 25, 25, 50)] * 48, at, False)
        self.image.fill(0)
        points = tuple((times[i], 1240.128 + 60 * i, 1000.0) for i in range(6, 11))
        result = scan.finish(True)
        self.assertEqual(result, [Transit(points, 50.7981)])
        self.assertEqual(scan.finish(True), [])
        for field in ("score", "points"):
            with self.assertRaises(FrozenInstanceError):
                setattr(result[0], field, None)

    def test_one_missing_measured_point_or_nearby_skater_breaks_the_run(self) -> None:
        for case in ("clear", "missing", "inside", "nearby", "uncalibrated"):
            with self.subTest(case=case):
                scan = TransitScan()
                for i in range(11):
                    self.image[990:1010] = 200
                    x = 1240 + 60 * i
                    if i != 8 or case != "missing":
                        _disc(self.image, x, 1000, 85)
                    boxes = []
                    if i == 8 and case in ("inside", "nearby"):
                        boxes.append((x + (10 if case == "nearby" else -10), 940, 25, 70))
                    scan.add(self.image, boxes, i * 200_200, False)
                found = scan.finish(case != "uncalibrated")
                self.assertEqual([t.score for t in found], [50.2649] if case == "clear" else [])

    def test_only_odd_lags_contribute_and_first_difference_vetoes_stationary_ink(self) -> None:
        # Only ticks 1, 3, 5 count for tick 6. A dark tick 5 against a
        # bright background at 0, 2 or 4 supplies a prior-location veto.
        for bright, keep in [
            ({1}, True),
            ({3}, True),
            ({5}, True),
            ({0, 2, 4}, False),
            ({0, 1, 2, 3, 4}, False),
            (set(), False),
        ]:
            with self.subTest(bright=bright):
                pixels = Pixels()
                for i in range(7):
                    _disc(self.image, 1700, 1000, 200 if i in bright else 85)
                    spots = pixels.add(self.image, [], i * 200_000)
                    self.assertEqual(bool(spots), i == 6 and keep)

    def test_late_source_fault_revokes_previous_result_and_stops_scan(self) -> None:
        for case, at in (
            ("cut", 1_200_000),
            ("repeated", 1_000_000),
            ("backwards", 999_999),
            ("dimensions", 1_200_000),
            ("dtype", 1_200_000),
            ("mask", 1_200_000),
            ("excess", 1_200_000),
            ("pixel failure", 1_200_000),
        ):
            with self.subTest(case=case), patch.object(Pixels, "add") as extract:
                scan = TransitScan()
                for i in range(6):
                    extract.return_value = [_mark(i)] if i < 5 else []
                    scan.add(self.image, [], i * 200_000, False)
                boxes: list[Box] = []
                image = self.image
                if case == "dimensions":
                    image = image[:, :-1]
                if case == "dtype":
                    image = image.view(np.int8)
                if case == "mask":
                    boxes = [(3800, 900, 45, 90)]
                if case == "excess":
                    boxes = [(75, 150, 100, 250)] * 49
                if case == "pixel failure":
                    extract.side_effect = cv.error("unavailable")
                scan.add(image, boxes, at, case == "cut")
                before = extract.call_count
                scan.add(self.image, [], at + 200_000, False)
                self.assertEqual(extract.call_count, before)
                self.assertEqual(scan.finish(True), [])

    def test_either_step_makes_runs_and_another_keeps_the_finished_ones(self) -> None:
        # Five looks a second, a lost picture, five again, 3.75, and a short step.
        steps = [200_000] * 5 + [166_800] + [200_000] * 5 + [266_667] * 7 + [233_567]
        times = list(itertools.accumulate(steps, initial=0))
        marks = iter(replace(_mark(i), at_us=at) for i, at in enumerate(times))
        scan = TransitScan()
        with patch.object(Pixels, "add", side_effect=lambda *_: [next(marks)]):
            for at in times:
                scan.add(self.image, [], at, False)
            found = [tuple(point[0] for point in t.points) for t in scan.finish(True)]
        self.assertEqual(
            found, [tuple(times[0:6]), tuple(times[6:12]), tuple(times[12:19])]
        )

    def test_the_speed_limits_hold_at_either_step(self) -> None:
        # Tenths of a foot between looks: at most 90 feet a second at both.
        for step, reach, keep in (
            (200_000, 180, True),
            (200_000, 181, False),
            (266_667, 240, True),
            (266_667, 241, False),
            (266_667, 17, False),
            (200_000, 17, True),
        ):
            with self.subTest(step=step, reach=reach):
                rows = [
                    [replace(_mark(i), at_us=i * step, position=complex(i * reach))]
                    for i in range(8)
                ]
                self.assertEqual(bool(_runs(rows)), keep)

    def test_no_reuse_after_rejection(self) -> None:
        with patch.object(Pixels, "add") as extract:
            for initial in (-1, False, MAX_FEED_MS * 1000):
                scan = TransitScan()
                scan.add(self.image, [], initial, False)
                scan.add(self.image, [], 200_000, False)
                self.assertEqual(scan.finish(True), [])
            scan = TransitScan()
            self.assertEqual(scan.finish(False), [])
            scan.add(self.image, [], 0, False)
            extract.assert_not_called()


class ComponentTests(unittest.TestCase):
    def setUp(self) -> None:
        self.delta: Image = np.zeros((860, 3440), np.uint8)
        self.before = np.zeros_like(self.delta)
        self.back = np.full_like(self.delta, 188)

    def spots(self) -> list[Spot]:
        return _spots(self.delta, self.back, self.before, [], 2_000_000)

    def test_projected_size_and_glass_mask(self) -> None:
        for u, v, width, height in (
            (1919.5, 959.5, 6.98418031, 4.54327248),
            (350, 1055, 3.29671675, 1.60040435),
            (1400, 1098.25, 8.48191280, 6.01561805),
        ):
            self.assertTrue(_region(u, v))
            w, h = _diameter(u, v)
            self.assertAlmostEqual(w, width)
            self.assertAlmostEqual(h, height)
        for point in [(289, 739), (300, 1000), (430, 1230), (1920, 1546), (2700, 1460)]:
            self.assertFalse(_region(*point))

    def test_measurement_requires_local_disc_scale_on_both_axes(self) -> None:
        for x, y, width, height, keep in [
            (350, 1055, 3, 2, True),
            (350, 1055, 7, 5, False),
            (1600, 1000, 7, 5, True),
            (1600, 1000, 12, 2, False),
            (1919, 1400, 7, 5, False),
            (1919, 1400, 14, 12, True),
        ]:
            self.delta.fill(0)
            u, v = x - 220, y - 716
            self.delta[v : v + height, u : u + width] = 70
            self.assertEqual(bool(self.spots()), keep, (x, y, width, height))

    def test_clearance_uses_the_nearest_of_all_observed_boxes(self) -> None:
        _disc(self.delta, 1380, 284, 99)
        far = (100, 100, 30, 150)
        # The required 1.9 apparent widths here is 13.94 native pixels.
        for gap in (13, 14):
            near = (1600 + gap, 950, 30, 150)
            for boxes in ([near, far], [far, near]):
                spots = _spots(self.delta, self.back, self.before, boxes, 0)
                self.assertEqual(bool(spots), gap == 14)

    def test_luma_thresholds_clutter_and_previous_difference(self) -> None:
        x, y = 1600 - 220, 1000 - 716
        _disc(self.delta, x, y, 99)
        for target, offset, accepted, refused in (
            (self.back, 0, 137, 136),
            (self.before, 0, 20, 21),
            (self.delta, 6, 22, 23),
            (self.delta, 16, 56, 57),
        ):
            old = target[y, x + offset]
            target[y, x + offset] = accepted
            self.assertEqual(len(self.spots()), 1)
            target[y, x + offset] = refused
            self.assertEqual(self.spots(), [])
            target[y, x + offset] = old
        _disc(self.delta, x, y, 39)
        self.assertEqual(self.spots(), [])
        _disc(self.delta, x, y, 40)
        self.assertEqual(len(self.spots()), 1)

    def test_refuse_congestion_before_and_after_strict_shape_checks(self) -> None:
        for count, expected in [(6, 6), (7, 0), (64, 1), (65, 0)]:
            self.delta.fill(0)
            self.before.fill(0)
            for i in range(count):
                x, y = 1520 + (i % 13) * 32, 204 + (i // 13) * 32
                _disc(self.delta, x, y, 80)
                if count >= 64 and i > 0:
                    self.before[y, x] = 100  # These fail only after the clutter count.
            self.assertEqual(len(self.spots()), expected)

    def test_refuse_anomalous_component_count(self) -> None:
        _disc(self.delta, 1380, 284, 99)
        self.delta[:180:2, :200:2] = 20
        self.assertEqual(self.spots(), [])


class LinkTests(unittest.TestCase):
    def test_no_single_step_fork_or_convergence_can_win(self) -> None:
        for tick in (0, 4):
            rows = [[_mark(i)] for i in range(5)]
            self.assertEqual(len(_runs(rows)), 1)
            rows[tick].append(_mark(tick, 1))
            self.assertEqual(_runs(rows), [])
            rows[tick].reverse()
            self.assertEqual(_runs(rows), [])

    def test_even_a_late_four_point_competitor_revokes_an_earlier_run(self) -> None:
        for first, last in [(4, 7), (0, 3), (1, 4)]:
            rows = [[_mark(i)] if i < 5 else [] for i in range(8)]
            for i in range(first, last):
                rows[i].append(_mark(i, 125))
            self.assertEqual(len(_runs(rows)), 1)
            rows[last].append(_mark(last, 125))
            self.assertEqual(_runs(rows), [])

    def test_multi_run_competition_and_chronological_output(self) -> None:
        rows = [[_mark(i)] if i % 6 != 5 else [] for i in range(17)]
        self.assertEqual([s.points[0][0] for s in _runs(rows)], [0, 1_200_000, 2_400_000])
        for i in range(4, 17):
            rows[i].append(_mark(i, 200))
        self.assertEqual(_runs(rows), [])

    def test_whole_run_motion_and_quality_vetoes(self) -> None:
        normal = [_mark(i) for i in range(7)]
        self.assertEqual(len(_runs([[p] for p in normal])), 1)
        self.assertEqual(_runs([[p] for p in normal[:4]]), [])
        for variant in (
            [replace(p, position=complex(16 * i)) for i, p in enumerate(normal)],
            [replace(p, position=complex(25 * i + 0.5 * i**2)) for i, p in enumerate(normal)],
            [replace(p, xy=(float(i * 10), 1000.0)) for i, p in enumerate(normal)],
            [replace(p, contrast=44.99) for p in normal],
            [replace(p, contrast=94.01) for p in normal],
            [replace(p, peak=54) for p in normal],
            [replace(p, outer=27 if i < 2 else 0) for i, p in enumerate(normal)],
            [replace(p, clearance=2.99 if i < 2 else 8) for i, p in enumerate(normal)],
        ):
            self.assertEqual(_runs([[p] for p in variant]), [])
