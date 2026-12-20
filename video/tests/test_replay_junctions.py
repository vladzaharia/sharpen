"""Adjacent replay junctions, using only synthetic native-camera measurements."""

from __future__ import annotations

import unittest
from dataclasses import astuple, replace
from itertools import permutations
from unittest.mock import patch

from vision.junctions import resolve
from vision.paths import ContactPoint, Path
from vision.shirt import Vote

Trace = list[ContactPoint]


def _line(
    tick: int,
    x: int,
    y: int,
    h: int,
    dx: int,
    *,
    brightness: float = 0.48,
) -> Trace:
    # Native upper-body centers, with a separate flow measurement in each direction.
    return [
        ContactPoint(
            tick + i,
            (x + i * dx - h // 4, y - round(0.44 * h), 2 * (h // 4), h),
            0.95,
            True,
            (brightness, 6.1, 5.5),
            (0.6, 4.2, 5.1, 0.4),
            backward=(-dx, 0),
            forward=(dx, 0),
        )
        for i in range(6)
    ]


def _shift(p: ContactPoint, dx: int) -> ContactPoint:
    x, y, w, h = p.box
    return replace(p, box=(x + dx, y, w, h))


def _print(trace: Trace, number: int) -> None:
    # Independent exposures away from the questionable boundary.
    for p in trace[1:4]:
        p.vote = Vote((number, True), 1.0, True, 0.99, 0.5, 0.3, p.tick * 4096 + int(p.x))


def _lanes() -> tuple[Trace, Trace, Trace, Trace]:
    a1 = _line(0, 1833 + 5 * 45, 779, 94, -45)
    a2 = _line(6, 1788, 778, 90, -45)
    b1 = _line(0, 1884 + 5 * 30, 749, 88, -30)
    b2 = _line(6, 1854, 753, 83, -30)
    # The crowded pair's local flow points to the wrong shirt. Only the
    # measured trajectories on either side support both correct routes.
    a1[-1].crowded = b2[0].crowded = True
    a1[-1].forward, b2[0].backward = (21, -26), (-21, 26)
    return a1, a2, b1, b2


def _stick() -> tuple[Trace, Trace]:
    before = _line(0, 3058 + 5 * 30, 1009, 160, -30)
    after = _line(6, 3028, 1009, 160, -30, brightness=1.16)
    _print(before, 82)
    return before, after


class JunctionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def assertRoutes(self, traces: list[Trace], *expected: Trace) -> None:
        paths = [Path(trace) for trace in traces]
        original = paths.copy()
        sequences = [tuple(path.points) for path in paths]
        measurements = {p: astuple(p) for seq in sequences for p in seq}
        # ContactPoint compares by identity. Short labels keep a failed exchange readable.
        labels = {p: i for i, p in enumerate(measurements)}
        wanted = [tuple(labels[p] for p in trace) for trace in expected or traces]

        result = resolve(paths)

        self.assertEqual(paths, original)
        self.assertEqual([tuple(path.points) for path in paths], sequences)
        self.assertEqual({p: astuple(p) for p in measurements}, measurements)
        self.assertCountEqual([p for path in result for p in path.points], measurements.keys())
        self.assertCountEqual(
            [tuple(labels[p] for p in path.points) for path in result], wanted
        )

    def test_crowded_wrong_edge_needs_both_skaters_in_their_own_lanes(self) -> None:
        a1, a2, b1, b2 = _lanes()
        for order in permutations([a1 + b2, b1, a2]):
            self.assertRoutes(list(order), a1 + a2, b1 + b2)

    def test_competing_arrival_or_departure_blocks_the_entire_exchange(self) -> None:
        a1, a2, b1, b2 = _lanes()
        for route in (a2, b1):
            rival = [replace(p) for p in route]
            traces = [a1 + b2, b1, a2, rival]
            self.assertRoutes(traces)
            self.assertRoutes(traces[::-1])

    def test_each_free_endpoint_must_also_have_a_unique_partner(self) -> None:
        a1, a2, b1, b2 = _lanes()
        # Even if A1 has just one plausible exit, A2 may have a second
        # plausible arrival. Likewise B1 may have an exit other than B2.
        for side, segment in (("arrival", a1), ("exit", b2)):
            with self.subTest(side=side):
                other = [_shift(p, 6) for p in segment]
                self.assertRoutes([a1 + b2, b1, a2, other])

    def test_one_plausible_route_cannot_justify_reassigning_the_other(self) -> None:
        a1, a2, b1, b2 = _lanes()
        self.assertRoutes([a1 + b2, a2])
        self.assertRoutes([a1 + b2, b1])
        # Same boundary position as B1, but arriving from the opposite direction.
        unrelated = _line(0, 1884 - 5 * 30, 749, 88, 30)
        self.assertRoutes([a1 + b2, unrelated, a2])

    def test_number_conflict_on_either_new_route_vetoes_both(self) -> None:
        for lane in ("a", "b"):
            with self.subTest(lane=lane):
                a1, a2, b1, b2 = _lanes()
                left, right = (a1, a2) if lane == "a" else (b1, b2)
                _print(left, 82)
                _print(right, 0)
                self.assertEqual((Path(left).key, Path(right).key), ((82, True), (0, True)))
                self.assertRoutes([a1 + b2, b1, a2])

    def test_parallel_motion_is_not_a_broken_edge(self) -> None:
        a = _line(0, 1900, 779, 94, -30) + _line(6, 1720, 779, 94, -30)
        b = _line(0, 1950, 749, 88, -30) + _line(6, 1770, 749, 88, -30)
        a[5].crowded = a[6].crowded = True
        self.assertRoutes([a, b])
        # The other lane has no fresh flow across the break.
        b[5].forward = b[6].backward = None
        self.assertRoutes([a, b[:6], b[6:]])

    def test_recover_shirt_brightness_jump_with_independent_reverse_flow(self) -> None:
        before, after = _stick()
        self.assertEqual(Path(before).key, (82, True))
        self.assertFalse(Path(after).reads)
        self.assertRoutes([before, after], before + after)
        self.assertRoutes([after, before], before + after)

    def test_history_cannot_replace_either_boundary_flow_measurement(self) -> None:
        for side in ("forward", "backward"):
            for flow in (None, (0, 60)):
                with self.subTest(side=side, flow=flow):
                    before, after = _stick()
                    if side == "forward":
                        before[-1].forward = flow
                    else:
                        after[0].backward = flow
                    self.assertRoutes([before, after])

    def test_flow_cannot_recover_overlapping_or_skipped_ticks(self) -> None:
        before, after = _stick()
        for delta in (-3, -1, 1):
            with self.subTest(delta=delta):
                shifted = [replace(p, tick=p.tick + delta) for p in after]
                self.assertRoutes([before, shifted])

    def test_both_endpoints_must_be_strong(self) -> None:
        for side in ("before", "after"):
            before, after = _stick()
            endpoint = before[-1] if side == "before" else after[0]
            endpoint.supported = False
            self.assertTrue(Path(before).strong and Path(after).strong)
            self.assertRoutes([before, after])

    def test_agreeing_flow_cannot_mask_a_different_trajectory_or_equipment(self) -> None:
        before, after = _stick()
        turning = _line(6, 3028, 1009, 160, 40, brightness=1.16)
        turning[0].backward = after[0].backward
        self.assertRoutes([before, turning])
        different_gear = [replace(p, gear=(1.5, *p.gear[1:])) for p in after]
        self.assertRoutes([before, different_gear])

    def test_a_three_step_average_can_hide_a_reversal_at_the_join(self) -> None:
        for side in ("before", "after"):
            with self.subTest(side=side):
                before, after = _stick()
                # The boundary flow and average speed are still exactly -30.
                # The immediately adjacent step in one route is now +30.
                if side == "before":
                    before[-2] = _shift(before[-2], -60)
                else:
                    after[1] = _shift(after[1], 60)
                self.assertRoutes([before, after])

    def test_nearly_stationary_overlap_cannot_justify_a_shirt_change(self) -> None:
        before = _line(0, 3063, 1009, 160, -1)
        after = _line(6, 3057, 1009, 160, -1, brightness=1.16)
        self.assertRoutes([before, after])

    def test_same_colour_competitors_in_either_direction_cannot_win_by_order(self) -> None:
        before, after = _stick()
        # The third case has the same shirt as the incoming skater and
        # competes with the shifted crop. Neither may win by list order.
        for route in (before, after, _line(6, 3028, 1009, 160, -30)):
            other = [replace(p, vote=None) for p in route]
            self.assertRoutes([before, after, other])
            self.assertRoutes([other, after, before])

    def test_two_strong_numbers_veto_even_perfect_flow(self) -> None:
        before, after = _stick()
        _print(after, 28)
        self.assertEqual(Path(after).key, (28, True))
        self.assertRoutes([before, after])

    def test_unreadable_middle_cannot_chain_two_incompatible_numbers(self) -> None:
        before, middle = _stick()
        after = _line(12, 2848, 1009, 160, -30)
        _print(after, 28)
        self.assertRoutes([middle, after, before])

    def test_unrelated_repairs_keep_all_original_measurements_once(self) -> None:
        a1, a2, b1, b2 = _lanes()
        before, after = _stick()
        lone = _line(5, 480, 900, 100, 5)[:1]
        self.assertRoutes(
            [after, a1 + b2, lone, a2, before, b1], before + after, a1 + a2, b1 + b2, lone
        )
