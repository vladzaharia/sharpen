"""Synthetic line changes, changes in posture and sweater visibility."""

from __future__ import annotations

import math
import unittest
from dataclasses import replace
from itertools import permutations, product
from unittest.mock import patch

from vision.crossings import _fit, link
from vision.junctions import _continuous, _shoulders, resolve
from vision.paths import ContactPoint, Path, bilateral, distance, reverse_gap
from vision.shirt import Vote


def _skate(start: int, x: int, dx: int, height: int = 100, *, bottom: int = 940) -> Path:
    return Path(
        [
            ContactPoint(
                start + i,
                (x + i * dx, bottom - height, 44, height),
                0.95,
                True,
                (0.6, 6.0, 5.0),
                (0.5, 4.0, 5.0, 0.4),
                backward=(-dx, 0),
                forward=(dx, 0),
                color=11,
            )
            for i in range(6)
        ]
    )


def _number(path: Path, number: int) -> None:
    for p in path.points[1:4]:
        p.vote = Vote((number, True), 1.0, True, 0.99, 0.5, 0.3, p.tick)


def _shift(p: ContactPoint, dx: int) -> ContactPoint:
    x, y, w, h = p.box
    return replace(p, box=(x + dx, y, w, h))


def _gap(sign: int, jump: int = -60, steps: int = 5) -> tuple[Path, Path]:
    # A negative jump puts the new detection behind the old one in either direction.
    dx = sign * 18
    return _skate(0, 1400 - 5 * dx, dx), _skate(5 + steps, 1400 + sign * jump, dx)


def _associate(a: Path, b: Path) -> list[Path]:
    rows = [[p] for p in a.points]
    rows.extend([] for _ in range(a.last.tick + 1, b.first.tick))
    rows.extend([p] for p in b.points)
    return link(rows)


def _rise() -> tuple[Path, Path]:
    # Feet stay level. The shoulders rise 15.6 pixels, the tracked center
    # only 11.2. The measured upward flow fits the shoulders alone.
    a = _skate(0, 1200, 18)
    b = _skate(6, 1308, 18, 120)
    a.last.forward = (18, -20)
    b.first.backward = (-18, 20)
    return a, b


class TrackingEdgeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def assertGapVeto(self, a: Path, b: Path) -> None:
        result = _associate(a, b)
        self.assertEqual([len(p.points) for p in result], [6, 6])
        self.assertEqual([p.points for p in result], [a.points, b.points])
        self.assertTrue(reverse_gap(a, b))
        self.assertTrue(math.isinf(distance(a, b)))
        self.assertTrue(math.isinf(_fit(a, b)))

    def test_same_print_cannot_bridge_a_backward_line_change(self) -> None:
        for sign in (1, -1):
            for steps in (3, 5):
                with self.subTest(direction=sign, steps=steps):
                    a, b = _gap(sign, steps=steps)
                    _number(a, 0)
                    _number(b, 0)
                    self.assertEqual((a.key, b.key), ((0, True), (0, True)))
                    self.assertGapVeto(a, b)

    def test_unreliable_endpoint_cannot_override_opposing_motion_at_the_other_end(self) -> None:
        # One skater has no readable jersey. Losing the weak endpoint's
        # flow cannot make a backward jump safer than contradictory flow.
        cases = product(("before", "after"), ("unsupported", "resized"), (False, True))
        for side, issue, missing in cases:
            with self.subTest(side=side, issue=issue, missing_flow=missing):
                a, b = _gap(1)
                if issue == "unsupported":
                    endpoint = a.last if side == "before" else b.first
                    endpoint.supported = False
                elif side == "before":
                    a = _skate(0, 1310, 18, 140)
                else:
                    b = _skate(10, 1340, 18, 140)
                _number(a, 0)
                if side == "before":
                    a.last.forward = None if missing else (-8, 0)
                else:
                    b.first.backward = None if missing else (8, 0)
                self.assertGapVeto(a, b)

    def test_forward_motion_and_small_turns_keep_only_the_observed_points(self) -> None:
        for sign in (1, -1):
            for jump in (90, -4):
                with self.subTest(direction=sign, jump=jump):
                    a, b = _gap(sign, jump)
                    if jump > 0:
                        a.last.supported = False
                        a.last.forward = None
                    self.assertFalse(reverse_gap(a, b))
                    self.assertEqual(
                        [p.points for p in _associate(a, b)], [a.points + b.points]
                    )

    def assertSeparate(self, *paths: Path) -> None:
        # Compare the actual observations, in temporal order within each path.
        expected = [tuple(p.points) for p in paths]
        for order in permutations(paths):
            result = resolve(list(order))
            self.assertCountEqual([tuple(p.points) for p in result], expected)

    def test_getting_up_preserves_the_original_observations_in_either_input_order(self) -> None:
        a, b = _rise()
        self.assertTrue(_shoulders(a, b))
        for order in ([a, b], [b, a]):
            self.assertEqual([p.points for p in resolve(order)], [a.points + b.points])

    def test_rise_requires_independent_flow_matching_the_upper_body(self) -> None:
        for case in ("missing forward", "missing backward", "disagreement", "too low"):
            with self.subTest(case=case):
                a, b = _rise()
                if case == "missing forward":
                    a.last.forward = None
                elif case == "missing backward":
                    b.first.backward = None
                elif case == "disagreement":
                    # Both estimates are close to the shoulders but disagree with each other.
                    b.first.backward = (-18, 11)
                else:
                    a.last.forward, b.first.backward = (18, -5), (-18, 5)
                self.assertSeparate(a, b)

    def test_rise_requires_four_strong_consecutive_observations(self) -> None:
        for index in (-2, -1, 0, 1):
            with self.subTest(index=index):
                a, b = _rise()
                point = (a if index < 0 else b).points[index]
                point.score = 0.24
                self.assertSeparate(a, b)
        a, b = _rise()
        self.assertSeparate(a, Path([replace(p, tick=p.tick + 1) for p in b.points]))
        # The seam itself is adjacent, but one of the supporting steps spans a gap.
        self.assertSeparate(Path(a.points[:-2] + [a.last]), b)
        self.assertSeparate(a, Path([b.first] + b.points[2:]))

    def test_rise_cannot_hide_an_immediate_reversal_in_a_steady_average(self) -> None:
        for side in ("before", "after"):
            with self.subTest(side=side):
                a, b = _rise()
                if side == "before":
                    a.points[-2] = _shift(a.points[-2], 36)
                else:
                    b.points[1] = _shift(b.points[1], -36)
                self.assertEqual(a.end.velocity, b.start.velocity)
                self.assertSeparate(a, b)

    def test_rise_cannot_transfer_an_established_number(self) -> None:
        a, b = _rise()
        _number(a, 0)
        _number(b, 18)
        self.assertEqual((a.key, b.key), ((0, True), (18, True)))
        self.assertFalse(_shoulders(a, b))
        self.assertSeparate(a, b)

    def test_rise_checks_local_and_sustained_sweater_and_equipment_evidence(self) -> None:
        a, b = _rise()
        b.first.shirt = (1.1, *b.first.shirt[1:])
        self.assertSeparate(a, b)
        for local in (True, False):
            for feature in ("color", "gear"):
                with self.subTest(local=local, feature=feature):
                    a, b = _rise()
                    for p in b.points[:1] if local else b.points[1:]:
                        if feature == "color":
                            p.color = 14
                        else:
                            p.gear = (1.2, *p.gear[1:])
                    self.assertSeparate(a, b)

    def test_a_second_plausible_arrival_or_exit_blocks_the_rise_in_every_order(self) -> None:
        for side in ("arrival", "exit"):
            with self.subTest(side=side):
                a, b = _rise()
                rival = Path([_shift(p, 3) for p in (a if side == "arrival" else b).points])
                self.assertTrue(
                    _shoulders(rival, b) if side == "arrival" else _shoulders(a, rival)
                )
                self.assertSeparate(a, b, rival)

    def test_a_regular_continuation_and_a_rise_cannot_claim_the_same_arrival(self) -> None:
        a, b = _rise()
        regular = _skate(6, 1308, 18, bottom=927)
        regular.first.backward = b.first.backward
        self.assertTrue(_continuous(a, regular))
        self.assertTrue(_shoulders(a, b))
        self.assertSeparate(a, regular, b)

    def test_lower_body_overlap_is_crowded_but_only_one_sweater_is_covered(self) -> None:
        for reverse in (False, True):
            a = _skate(0, 1200, 18)
            b = _skate(0, 1200, 18, bottom=1000)
            rows = [
                [q, p] if reverse else [p, q] for p, q in zip(a.points, b.points, strict=True)
            ]
            bilateral(rows)
            self.assertTrue(all(p.crowded and not p.covered for p in a.points))
            self.assertTrue(all(p.crowded and p.covered for p in b.points))
            self.assertEqual((a.color, b.color), (11, 0))
