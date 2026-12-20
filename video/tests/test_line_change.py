"""A line change can interrupt an anonymous follow or a carried jersey number."""

from __future__ import annotations

import unittest
from copy import deepcopy
from dataclasses import astuple, replace
from itertools import product
from unittest.mock import patch

from test_tracking_conflicts import point
from test_tracking_seams import Route, line

from vision.detection import Point
from vision.paths import ContactPoint
from vision.sweater import Color
from vision.visibility import screen

# Number of independent #0 readings before and after the suspect edge.
SUPPORT = ((0, 0), (2, 0), (1, 1), (2, 1), (1, 2), (2, 2))


def _body(t: int, x: int, y: int, h: int, read: bool = False) -> ContactPoint:
    return replace(point(t, 0 if read else None), box=(x - 25, y - round(0.44 * h), 50, h))


def _path(
    dt: int,
    *,
    heights: tuple[int, int] = (100, 100),
    quality: tuple[int, int] = (2, 2),
    reads: tuple[int, int] = (2, 1),
    delta: tuple[int, int] = (0, 0),
    forward: Point | None = None,
    backward: Point | None = None,
) -> Route:
    # Four observations per side, with direct readings away from the weak endpoints.
    pts = [_body(t, 500, 800, heights[0], 1 <= t <= reads[0]) for t in range(4)]
    dx, dy = delta
    pts.extend(
        _body(3 + dt + i, 500 + dx, 800 + dy, heights[1], 1 <= i <= reads[1]) for i in range(4)
    )
    pts[3].forward, pts[4].backward = forward, backward
    route = line(pts, 0 if any(reads) else None)
    for mark, grade in zip(route[0][3:5], quality, strict=True):
        mark.quality = grade
        if grade == 1:
            mark.shirt = None
    return route


def _gear_swap(route: Route) -> None:
    p = route[0][3].point
    p.gear = tuple(v + 1 for v in p.gear)


def _arrival(dx: int, dy: int, prior: int | None = None) -> Route:
    ticks = [4, 5, 6] if prior is None else [prior, 4, 5, 6]
    return line([_body(t, 500 + dx, 800 + dy, 100) for t in ticks], None)


def _reverse(route: Route) -> Route:
    marks, reads = deepcopy(route)
    marks.reverse()
    for m in marks:
        p = m.point
        p.tick = 20 - p.tick
        p.forward, p.backward = p.backward, p.forward
        m.previous, m.following = m.following, m.previous
    return marks, {20 - t: key for t, key in reads.items()}


class LineChangeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def check_edge(self, route: Route, split: bool, rival: Route | None = None) -> None:
        # Reverse the clock as well as testing either skating direction.
        for reverse in (False, True):
            with self.subTest(reverse=reverse):
                routes = [route] if rival is None else [route, rival]
                routes = [_reverse(r) for r in routes] if reverse else deepcopy(routes)
                snapshots = [
                    (
                        marks.copy(),
                        [replace(m) for m in marks],
                        [astuple(m.point) for m in marks],
                        reads.copy(),
                    )
                    for marks, reads in routes
                ]
                screen(routes[::-1] if reverse else routes)
                for index, ((marks, reads), saved) in enumerate(
                    zip(routes, snapshots, strict=True)
                ):
                    originals, before, observations, votes = saved
                    self.assertEqual(marks, originals)
                    self.assertEqual(reads, votes)
                    self.assertEqual([astuple(m.point) for m in marks], observations)
                    cut = split and index == 0
                    for i, (m, old) in enumerate(zip(marks, before, strict=True)):
                        self.assertIs(m.point, old.point)
                        self.assertEqual((m.color, m.quality), (old.color, old.quality))
                        self.assertIs(m.previous, None if cut and i == 4 else old.previous)
                        self.assertIs(m.following, None if cut and i == 3 else old.following)
                        side = before[:4] if i < 4 else before[4:]
                        keep = not cut or sum(x.point.tick in votes for x in side) >= 2
                        self.assertEqual(
                            m.shirt, old.shirt if keep else None, f"tick {m.point.tick}"
                        )

    def test_size_jump_cuts_only_a_weak_gap(self) -> None:
        for height, quality, reads in product((156, 64), ((1, 2), (2, 1), (1, 1)), SUPPORT):
            with self.subTest(height=height, quality=quality, reads=reads):
                self.check_edge(
                    _path(3, heights=(100, height), quality=quality, reads=reads), True
                )
        for dt, height, grades in ((3, 155, (1, 2)), (2, 160, (1, 1)), (4, 160, (2, 2))):
            with self.subTest(dt=dt, height=height, grades=grades):
                self.check_edge(_path(dt, heights=(100, height), quality=grades), False)

    def test_clipped_legs_alone_cannot_end_a_track(self) -> None:
        for weak in ((1, 2), (2, 1), (1, 1)):
            route = _path(3, heights=(100, 160), quality=weak)
            for m in route[0][3:5]:
                if m.quality == 1:
                    m.point.supported = False
            self.check_edge(route, False)

    def test_rival_lands_too_far_from_the_known_arrival_for_a_swap(self) -> None:
        for at, split in ((21, True), (22, False), (45, False)):
            route = _path(1, delta=(-20, 0), forward=(20, 0), backward=(20, 0))
            self.check_edge(route, split, _arrival(at, 0))

    def test_opposite_motion_across_two_missing_samples(self) -> None:
        # Backward flow points toward the past. Equal vectors mean opposite travel.
        for sign, reads in product((-1, 1), SUPPORT):
            with self.subTest(sign=sign, reads=reads):
                route = _path(
                    3,
                    heights=(100, 150),
                    quality=(1, 1),
                    reads=reads,
                    forward=(0, 11 * sign),
                    backward=(0, 16 * sign),
                )
                self.check_edge(route, True)

    def test_weak_gap_requires_both_flows_above_their_own_threshold(self) -> None:
        for dt, grades, out, back, split in (
            (3, (1, 1), (10, 0), (20, 0), False),
            (3, (1, 1), (20, 0), (15, 0), False),
            (3, (1, 1), (20, 0), None, False),
            (3, (1, 1), (0, 0), (20, 0), False),
            (3, (1, 1), (20, 0), (-20, 0), False),
            (3, (1, 1), (20, 0), (13, 16), False),
            (4, (1, 1), (20, 0), (14, 16), True),
            (2, (1, 1), (20, 0), (20, 0), False),
            (3, (2, 1), (20, 0), (20, 0), False),
        ):
            with self.subTest(dt=dt, grades=grades, out=out, back=back):
                route = _path(
                    dt, heights=(100, 150), quality=grades, forward=out, backward=back
                )
                self.check_edge(route, split)

    def test_crossing_cuts_at_an_arrival_or_return_but_not_a_continuing_neighbor(self) -> None:
        for sign, prior, reads in product((-1, 1), (None, 2, 3), SUPPORT):
            with self.subTest(sign=sign, prior=prior, reads=reads):
                flow = (20 * sign, 0)
                route = _path(
                    1, delta=(-20 * sign, 0), forward=flow, backward=flow, reads=reads
                )
                self.check_edge(route, prior != 3, _arrival(*flow, prior))

    def test_only_the_outgoing_and_arriving_marks_supply_sweater_colors(self) -> None:
        for outgoing, arriving, split in (
            (Color.BLUE, Color.RED, False),
            (Color.UNKNOWN, Color.RED, True),
            (Color.BLUE, Color.UNKNOWN, True),
            (Color.BLUE, Color.BLUE, True),
        ):
            with self.subTest(outgoing=outgoing, arriving=arriving):
                route = _path(1, delta=(0, -20), forward=(0, 20), backward=(0, 20))
                rival = _arrival(0, 20)
                # Mark colors can differ from the raw swatch and from the chosen successor.
                route[0][3].color = outgoing
                route[0][4].color = Color.RED
                rival[0][0].color = arriving
                self.check_edge(route, split, rival)

    def test_crossing_needs_specific_motion_and_a_nearby_alternative(self) -> None:
        for out, back, delta, rival, split in (
            (20, 20, -20, None, False),
            (20, 20, -20, 46, False),  # exactly .26 heights from prediction
            (20, 20, -20, 45, True),
            (10, 10, -21, 10, True),  # .10 flows and .31 forward error
            (9, 20, -22, 9, False),
            (20, 9, -20, 20, False),
            (10, 20, -20, 10, False),
            (20, 38, -20, 20, True),  # .18 backward error
            (20, 39, -20, 20, False),
            (20, -20, 20, 20, False),
            (None, 20, -20, 20, False),
            (20, None, -20, 20, False),
        ):
            with self.subTest(out=out, back=back, delta=delta, rival=rival):
                route = _path(
                    1,
                    delta=(delta, 0),
                    forward=None if out is None else (out, 0),
                    backward=None if back is None else (back, 0),
                )
                _gear_swap(route)
                self.check_edge(route, split, _arrival(rival, 0) if rival is not None else None)

    def test_crossing_uses_the_mean_height_and_both_motion_axes(self) -> None:
        # Mean height 125. A diagonal return just clears the cosine threshold
        # at (14, 16), while an arrival 33 pixels off the prediction is too far.
        for x, offset, split in ((13, 32, False), (14, 32, True), (14, 33, False)):
            with self.subTest(x=x, offset=offset):
                route = _path(
                    1, heights=(100, 150), delta=(-20, -16), forward=(20, 0), backward=(x, 16)
                )
                _gear_swap(route)
                self.check_edge(route, split, _arrival(20, offset))

    def test_smooth_motion_preserves_the_measured_path(self) -> None:
        for dx, dt in product((-18, 18), (1, 3)):
            with self.subTest(dx=dx, dt=dt):
                ticks = [0, 1, 2, 3, 3 + dt, 4 + dt, 5 + dt, 6 + dt]
                pts = [
                    replace(
                        _body(t, 500 + (t - 3) * dx, 800, 100, t in (1, 2)),
                        forward=(dx, 0),
                        backward=(-dx, 0),
                        supported=t not in (3, 3 + dt),
                    )
                    for t in ticks
                ]
                rival = _arrival(dx, 15) if dt == 1 else None
                self.check_edge(line(pts, 0), False, rival)
