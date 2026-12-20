"""Synthetic 5 Hz replay paths with one real, isolated detection between two prints."""

from __future__ import annotations

import unittest
from dataclasses import astuple, replace
from itertools import permutations
from unittest.mock import patch

from vision.intermediate import reconnect
from vision.paths import ContactPoint, Path
from vision.prints import Track, label
from vision.shirt import Vote
from vision.sweater import Color

Trace = list[ContactPoint]


def _lane(ticks: range, *, dx: int = 20, offset: int = 0) -> Trace:
    return [
        ContactPoint(
            tick,
            (1800 + dx * (tick - 40) + offset, 900 + 4 * (tick - 40), 60, 120),
            0.96,
            True,
            (0.85, 6.1, 5.5),
            (0.6, 4.2, 5.1, 0.4),
            backward=(-dx, -4),
            forward=(dx, 4),
            color=Color.LIGHT_BLUE,
        )
        for tick in ticks
    ]


def _print(points: Trace, number: int, dark: bool = True) -> None:
    for p in points:
        p.vote = Vote((number, dark), 1.0, True, 0.99, 0.5, 0.3, p.tick * 4096 + int(p.x))


def _scene(number: int = 0, dx: int = 20) -> tuple[Trace, Trace, Trace]:
    before = _lane(range(30, 40), dx=dx)
    middle = _lane(range(40, 41), dx=dx)
    after = _lane(range(41, 51), dx=dx)
    # Readings away from the join leave both endpoints independently testable.
    _print(before[3:7], number)
    _print(after[3:7], number)
    return before, middle, after


def _tracks(*traces: Trace) -> list[Track]:
    return list(label([Path(points) for points in traces]))


def _weak(tick: int) -> ContactPoint:
    return replace(
        _lane(range(tick, tick + 1))[0],
        score=0.06,
        supported=False,
        covered=True,
        color=Color.UNKNOWN,
        forward=None,
        backward=None,
    )


class IntermediateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def assertRoutes(
        self,
        tracks: list[Track],
        *,
        join: bool = False,
        permute: bool = False,
        observations: tuple[Trace, ...] = (),
        protected: set[ContactPoint] | None = None,
    ) -> None:
        expected = tracks
        if join:
            before, middle, after, *others = tracks
            self.assertIsNotNone(before.key)
            self.assertEqual((before.key, before.color), (after.key, after.color))
            self.assertIsNone(middle.key)
            (point,) = [p for p in middle.points if p.strong]
            joined = Track(
                before.points + [point] + after.points,
                before.key,
                before.reads | after.reads,
                before.color,
            )
            leftovers = [Track([p], None, {}) for p in middle.points if p is not point]
            expected = [joined, *leftovers, *others]

        # ContactPoint compares by identity. Check each original box exactly
        # once and keep the actual readings separate from a carried label.
        points = [p for track in tracks for p in track.points]
        index = {p: i for i, p in enumerate(points)}
        snapshot = [astuple(t) for t in tracks]
        wanted = [tuple(index[p] for p in t.points) for t in expected]
        orders = permutations(tracks) if permute else (tuple(tracks), tuple(reversed(tracks)))
        for order in orders:
            inputs = list(order)
            result = (
                reconnect(inputs, observations=iter(observations), protected=protected)
                if observations or protected
                else reconnect(inputs)
            )
            self.assertEqual(tuple(inputs), order)
            self.assertEqual([astuple(t) for t in tracks], snapshot)
            self.assertCountEqual([p for t in result for p in t.points], points)
            self.assertCountEqual([tuple(index[p] for p in t.points) for t in result], wanted)
            by_start = {t.points[0]: t for t in result}
            for target in expected:
                part = by_start[target.points[0]]
                self.assertEqual(
                    (part.key, part.color, part.reads), (target.key, target.color, target.reads)
                )

    def test_recover_only_the_observed_middle_in_either_direction(self) -> None:
        for number, dx, shade in ((0, 20, Color.LIGHT_BLUE), (81, -24, Color.UNKNOWN)):
            with self.subTest(number=number):
                before, middle, after = _scene(number, dx)
                middle[0].color = shade
                # The two measurements need not be exact negatives.
                middle[0].backward = (-dx + 0.5, -4.5)
                middle[0].forward = (dx + 0.5, 3.5)
                tracks = _tracks(before, middle, after)
                self.assertEqual(tracks[0].key, (number, True))
                self.assertEqual(tracks[0].color, Color.LIGHT_BLUE)
                self.assertRoutes(tracks, join=True, permute=True)

    def test_a_distant_covered_weak_box_stays_anonymous_and_separate(self) -> None:
        for tick in (34, 46):
            with self.subTest(tick=tick):
                before, middle, after = _scene()
                middle = sorted([_weak(tick), *middle], key=lambda p: p.tick)
                other = _lane(range(30, 51), offset=600)
                for p in other:
                    p.color = Color.RED
                _print(other[2:6], 0)
                tracks = _tracks(before, middle, after, other)
                self.assertEqual(tracks[-1].key, (0, True))
                self.assertRoutes(tracks, join=True, permute=True)

    def test_each_step_requires_both_flow_measurements(self) -> None:
        for edge in range(4):
            for direction in ("forward", "backward"):
                with self.subTest(edge=edge, direction=direction):
                    before, middle, after = _scene()
                    local = before[-2:] + middle + after[:2]
                    if direction == "forward":
                        local[edge].forward = None
                    else:
                        local[edge + 1].backward = None
                    self.assertRoutes(_tracks(before, middle, after))

    def test_nonfinite_displacements_are_missing_evidence(self) -> None:
        for edge in (0, 1):
            for direction in ("forward", "backward"):
                with self.subTest(edge=edge, direction=direction):
                    before, middle, after = _scene()
                    left, right = (before[-1], middle[0], after[0])[edge : edge + 2]
                    if direction == "forward":
                        left.forward = (20, float("nan"))
                    else:
                        right.backward = (float("nan"), -4)
                    self.assertRoutes(_tracks(before, middle, after))

    def test_reciprocity_and_agreement_with_actual_positions_are_both_required(self) -> None:
        for edge in (0, 1):
            for reciprocal in (True, False):
                with self.subTest(edge=edge, reciprocal=reciprocal):
                    before, middle, after = _scene()
                    left, right = (before[-1], middle[0], after[0])[edge : edge + 2]
                    if reciprocal:
                        # The two flows agree perfectly, but miss the box by 24 px.
                        left.forward, right.backward = (20, 28), (-20, -28)
                    else:
                        # Each is plausible alone, but their round trip misses by 8 px.
                        left.forward, right.backward = (20, 8), (-20, 0)
                    self.assertRoutes(_tracks(before, middle, after))

    def test_parallel_motion_on_a_nearby_box_is_not_the_measured_route(self) -> None:
        before, middle, after = _scene()
        # Same speed, size and kit, but the skater is 30 px off the line.
        # Both endpoints and all four pairs of flow vectors still agree.
        point = middle[0]
        x, y, w, h = point.box
        other = replace(point, box=(x, y + 30, w, h))
        self.assertRoutes(_tracks(before, [other], after))

    def test_no_interpolation_or_reaching_over_an_extra_missing_sample(self) -> None:
        before, middle, after = _scene()
        self.assertRoutes(_tracks(before, after))
        self.assertRoutes(_tracks(before[:-1], middle, after))
        self.assertRoutes(_tracks(before, middle, after[1:]))

    def test_an_earlier_cut_at_either_endpoint_or_the_middle_cannot_reopen(self) -> None:
        before, middle, after = _scene()
        tracks = _tracks(before, middle, after)
        protected = {p for t in tracks for p in t.points[1:-1]}
        self.assertRoutes(tracks, join=True, protected=protected)
        for p in (before[-1], middle[0], after[0]):
            with self.subTest(tick=p.tick):
                self.assertRoutes(tracks, protected=protected | {p})

    def test_raw_observations_can_only_veto_and_cannot_supply_the_middle(self) -> None:
        before, middle, after = _scene()
        tracks = _tracks(before, middle, after)
        rows = tuple([p] for p in before + middle + after)
        # The stream also includes the original detections by identity.
        self.assertRoutes(tracks, join=True, observations=rows)
        self.assertRoutes(_tracks(before, after), observations=rows)
        for tick in range(38, 43):
            with self.subTest(tick=tick):
                # A separate discarded box at the same location still counts.
                extra = _weak(tick)
                observed = tuple(row + [extra] if row[0].tick == tick else row for row in rows)
                self.assertRoutes(tracks, observations=observed)

    def test_two_candidate_joins_cannot_chain_through_one_printed_path(self) -> None:
        a, first, b = _scene()
        second = _lane(range(51, 52))
        c = _lane(range(52, 62))
        _print(c[3:7], 0)
        tracks = _tracks(a, first, b, second, c)
        self.assertRoutes(tracks[:3], join=True)
        self.assertRoutes(tracks[2:], join=True)
        self.assertRoutes(tracks)

    def test_each_printed_track_needs_enough_consecutive_observations(self) -> None:
        for side in (0, 2):
            with self.subTest(side=side):
                scene = _scene()
                lane = scene[side]
                if side == 0:
                    del lane[:-4]
                else:
                    del lane[4:]
                _print(lane, 0)
                tracks = _tracks(*scene)
                self.assertEqual(tracks[side].key, (0, True))
                self.assertEqual(tracks[side].color, Color.LIGHT_BLUE)
                self.assertRoutes(tracks)

    def test_matching_shirts_cannot_override_a_sustained_equipment_change(self) -> None:
        before, middle, after = _scene()
        for p in after:
            p.gear = (1.15, *p.gear[1:])
        self.assertRoutes(_tracks(before, middle, after))

    def test_approach_and_exit_must_agree_with_the_five_local_observations(self) -> None:
        # Keep ticks 38..42 and all four reciprocal steps intact. Reverse
        # direction just outside this interval with matching measured flow.
        for side in (0, 2):
            with self.subTest(side=side):
                scene = _scene()
                lane = scene[side]
                if side == 0:
                    lane[:-2] = _lane(range(30, 38), dx=-20, offset=-80)
                    lane[-2].backward = (20, -4)
                else:
                    lane[2:] = _lane(range(43, 51), dx=-20, offset=80)
                    lane[1].forward = (-20, 4)
                _print(lane[3:7], 0)
                self.assertRoutes(_tracks(*scene))

    def test_weak_covered_or_crowded_measurements_cannot_prove_a_join(self) -> None:
        for location in ("before", "middle", "after"):
            for flaw in ("unsupported", "low", "covered", "crowded"):
                with self.subTest(location=location, flaw=flaw):
                    before, middle, after = _scene()
                    p = {"before": before[-1], "middle": middle[0], "after": after[0]}[location]
                    if flaw == "unsupported":
                        p.supported = False
                    elif flaw == "low":
                        p.score = 0.29
                    elif flaw == "covered":
                        p.covered = True
                    else:
                        p.crowded = True
                    self.assertRoutes(_tracks(before, middle, after))

    def test_a_second_real_observation_on_the_middle_path_prevents_detachment(self) -> None:
        for p in (
            _lane(range(34, 35))[0],
            replace(_weak(34), covered=False),
            replace(_weak(34), score=0.18),
            replace(_weak(34), color=Color.RED),
            replace(_weak(39), box=(2200, 900, 60, 120)),
        ):
            with self.subTest(point=p):
                before, middle, after = _scene()
                self.assertRoutes(_tracks(before, [p, *middle], after))

    def test_identical_digits_do_not_join_two_kits_or_unknown_kits(self) -> None:
        for shade in (Color.UNKNOWN, Color.RED):
            for side in (0, 2):
                with self.subTest(shade=shade, side=side):
                    scene = _scene()
                    for p in scene[side]:
                        p.color = shade
                    tracks = _tracks(*scene)
                    self.assertEqual(tracks[0].key, tracks[2].key)
                    self.assertEqual(tracks[side].color, shade)
                    self.assertRoutes(tracks)

    def test_a_local_color_conflict_beats_the_majority_color(self) -> None:
        for i in range(5):
            with self.subTest(i=i):
                before, middle, after = _scene()
                (before[-2:] + middle + after[:2])[i].color = Color.RED
                tracks = _tracks(before, middle, after)
                self.assertEqual((tracks[0].color, tracks[2].color), (Color.LIGHT_BLUE,) * 2)
                self.assertRoutes(tracks)

    def test_each_endpoint_needs_a_direct_sweater_observation(self) -> None:
        for side in (0, 2):
            with self.subTest(side=side):
                scene = _scene()
                scene[side][-1 if side == 0 else 0].color = Color.UNKNOWN
                tracks = _tracks(*scene)
                self.assertEqual(tracks[side].color, Color.LIGHT_BLUE)
                self.assertRoutes(tracks)

    def test_zero_is_a_number_and_opposite_ink_is_a_conflict(self) -> None:
        for side in (0, 2):
            for number, dark in ((81, True), (0, False)):
                with self.subTest(side=side, number=number, dark=dark):
                    scene = _scene()
                    _print(scene[side][3:7], number, dark)
                    tracks = _tracks(*scene)
                    self.assertEqual(tracks[side].key, (number, dark))
                    self.assertEqual(tracks[2 - side].key, (0, True))
                    self.assertRoutes(tracks)

    def test_a_conflicting_endpoint_print_vetoes_two_matching_track_labels(self) -> None:
        for number, rival in ((81, 0), (0, 81)):
            for side in (0, 2):
                with self.subTest(number=number, side=side):
                    scene = _scene(number)
                    endpoint = scene[side][-1 if side == 0 else 0]
                    _print([endpoint], rival)
                    tracks = _tracks(*scene)
                    for t in (tracks[0], tracks[2]):
                        self.assertEqual(t.key, (number, True))
                        self.assertNotIn(endpoint.tick, t.reads)
                    self.assertRoutes(tracks)

    def test_middle_path_cannot_hide_a_print_on_either_box(self) -> None:
        for location in ("middle", "weak"):
            with self.subTest(location=location):
                before, middle, after = _scene(81)
                weak = _weak(34)
                _print(middle if location == "middle" else [weak], 0)
                tracks = _tracks(before, [weak, *middle], after)
                self.assertIsNone(tracks[1].key)
                self.assertRoutes(tracks)

    def test_a_single_read_on_either_side_cannot_borrow_the_other_number(self) -> None:
        for side in (0, 2):
            with self.subTest(side=side):
                scene = _scene()
                for p in scene[side][4:7]:
                    p.vote = None
                tracks = _tracks(*scene)
                self.assertIsNone(tracks[side].key)
                self.assertEqual(tracks[2 - side].key, (0, True))
                self.assertRoutes(tracks)

    def test_both_confirmed_sides_need_independent_crops(self) -> None:
        before, middle, after = _scene()
        # Only one new exposure on the return. Each path in isolation
        # still has four distinct crops that the print reader accepts.
        for p, q in zip(before[3:6], after[3:6], strict=True):
            q.vote = p.vote
        tracks = _tracks(before, middle, after)
        for t in (tracks[0], tracks[2]):
            self.assertEqual(t.key, (0, True))
            self.assertEqual(len(t.reads), 4)
        self.assertRoutes(tracks)

    def test_second_arrival_or_departure_on_the_same_kit_is_ambiguous(self) -> None:
        for ticks in (range(30, 40), range(41, 51)):
            with self.subTest(ticks=ticks):
                rival = _lane(ticks, offset=8)
                _print(rival[3:7], 0)
                tracks = _tracks(*_scene(), rival)
                self.assertEqual(tracks[-1].key, (0, True))
                self.assertRoutes(tracks, permute=True)

    def test_even_an_unlabelled_singleton_can_block_an_isolated_route(self) -> None:
        for tick in range(38, 43):
            for score in (0.06, 0.96):
                with self.subTest(tick=tick, score=score):
                    rival = _lane(range(tick, tick + 1), offset=64)
                    rival[0].score = score
                    self.assertRoutes(_tracks(*_scene(), rival))

    def test_short_strong_rivals_outside_the_local_window_can_veto_either_end(self) -> None:
        # No rival occupies ticks 38..42. A short path ends or starts just
        # outside that window with a near-perfect route to the other endpoint.
        # It is too short to prove a join but can still make one ambiguous.
        for ticks in (range(36, 38), range(43, 45), range(34, 38), range(43, 47)):
            with self.subTest(ticks=ticks):
                rival = _lane(ticks, offset=8)
                self.assertTrue(all(p.strong for p in rival))
                if len(rival) == 4:
                    _print(rival, 0)
                tracks = _tracks(*_scene(), rival)
                self.assertEqual(tracks[-1].key, (0, True) if len(rival) == 4 else None)
                self.assertRoutes(tracks, permute=True)

    def test_short_rivals_can_match_at_speed_outside_the_static_endpoint_radius(self) -> None:
        # At 64 px per tick, a skater two steps away lies outside a fixed
        # 108 px search, even when the two routes differ by only 8 px.
        for ticks in (range(36, 38), range(43, 45)):
            with self.subTest(ticks=ticks):
                rival = _lane(ticks, dx=64, offset=8)
                tracks = _tracks(*_scene(dx=64), rival)
                self.assertRoutes(tracks[:3], join=True)
                self.assertRoutes(tracks)
