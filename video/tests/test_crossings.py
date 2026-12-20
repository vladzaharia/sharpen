"""Synthetic, single-camera checks for anonymous skater association."""

from __future__ import annotations

import math
import unittest
from unittest.mock import patch

from vision.crossings import _cross, _fit, _pairs, _split, link
from vision.paths import MAX_STEPS, ContactPoint, Path, bilateral, distance, join
from vision.shirt import Key, Vote

N37: Key = (37, False)
N0: Key = (0, False)
Trace = list[ContactPoint]


def _point(
    tick: int,
    x: int,
    *,
    y: int = 800,
    dx: int | None = None,
    key: Key | None = None,
    gear: float = 0.5,
    supported: bool = True,
) -> ContactPoint:
    vote = None
    if key is not None:
        vote = Vote(key, 1.1, True, 0.99, 0.5, 0.3, tick * 4096 + x)
    return ContactPoint(
        tick,
        (x, y, 44, 100),
        0.95,
        supported,
        (1.0, 6.0, 5.0),
        (gear, 4.0, 5.0, 0.5),
        vote,
        backward=None if dx is None else (-dx, 0),
        forward=None if dx is None else (dx, 0),
    )


def _rows(*traces: Trace) -> list[Trace]:
    rows: list[Trace] = [[] for _ in range(1 + max(p.tick for trace in traces for p in trace))]
    for trace in traces:
        for p in trace:
            rows[p.tick].append(p)
    return rows


class CrossingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def assertTracks(self, result: list[Path], *expected: Trace) -> None:
        # Compare the original objects, in order within each path. A dropped,
        # duplicated, interpolated or exchanged observation must fail.
        ids = {p: f"{i}/{p.tick}" for i, trace in enumerate(expected) for p in trace}
        self.assertCountEqual(
            [" ".join(ids[p] for p in path.points) for path in result],
            [" ".join(ids[p] for p in trace) for trace in expected],
        )

    def test_same_kit_overtake_in_both_directions_without_numbers(self) -> None:
        for sign in (1, -1):
            with self.subTest(direction=sign):
                fast, slow = sign * 24, sign * 8
                a = [_point(t, 1200 + fast * (t - 7), dx=fast) for t in range(15)]
                b = [_point(t, 1200 + slow * (t - 7), y=832, dx=slow) for t in range(15)]
                rows = _rows(a, b)
                for row in rows:
                    row.sort(key=lambda p: p.x)
                self.assertTracks(bilateral(rows), a, b)
                self.assertTrue(a[7].crowded and b[7].crowded)
                self.assertTracks(link(rows), a, b)

    def test_opposite_skaters_trade_places_behind_an_occlusion(self) -> None:
        ticks = [t for t in range(15) if abs(t - 7) > 1]
        a = [_point(t, 1200 + 24 * (t - 7), dx=24) for t in ticks]
        b = [_point(t, 1200 - 24 * (t - 7), dx=-24) for t in ticks]
        rows = _rows(a, b)
        self.assertTracks(bilateral(rows), a[:6], a[6:], b[:6], b[6:])
        self.assertTracks(link(rows), a, b)

    def test_a_single_collision_box_remains_unassigned(self) -> None:
        ticks = [t for t in range(9) if t != 4]
        a = [_point(t, 960, key=N37 if t < 4 else None) for t in ticks]
        b = [_point(t, 1040, key=N0 if t < 4 else None) for t in ticks]
        middle = [_point(4, 1000)]
        for left, right in ((a, b), (b, a)):
            self.assertTracks(link(_rows(left, right, middle)), a, b, middle)

    def test_unsupported_detections_alone_cannot_establish_a_path(self) -> None:
        self.assertEqual(link([]), [])
        self.assertEqual(link([[], []]), [])
        a = [_point(t, 1000, supported=t != 3) for t in range(8)]
        b = [_point(t, 2000, key=N37, supported=False) for t in range(8)]
        self.assertEqual(Path(b).key, N37)
        self.assertTracks(link(_rows(a, b)), a)

    def test_a_single_or_frozen_read_cannot_start_a_jersey_handoff(self) -> None:
        a = [_point(t, 1000, key=N37 if t < 4 else None) for t in range(16)]
        for frozen in (False, True):
            with self.subTest(frozen=frozen):
                b = [_point(t, 1050, key=N37 if t == 12 else None) for t in range(16)]
                if frozen:
                    for point in b[13:]:
                        point.vote = b[12].vote
                self.assertFalse(Path(b).reads)
                self.assertFalse(list(_pairs([Path(a), Path(b)])))
                self.assertTracks(link(_rows(a, b)), a, b)

    def test_conflicting_number_or_ink_breaks_even_a_smooth_path(self) -> None:
        a = [_point(t, 1000 + t * 5, key=N0) for t in range(6)]
        for key in (N37, (0, True)):
            with self.subTest(key=key):
                b = [_point(t, 1000 + t * 5, key=key) for t in range(6, 12)]
                self.assertIsNone(Path(a + b).key)
                self.assertTrue(math.isinf(distance(Path(a), Path(b))))
                self.assertTracks(_split(Path(a + b)), a, b)
                result = link(_rows(a, b))
                self.assertTracks(result, a, b)
                self.assertCountEqual([p.key for p in result], [N0, key])

    def test_matching_jersey_cannot_pay_for_impossible_transition(self) -> None:
        a = [_point(t, 1000, key=N37) for t in range(6)]
        for reason, b in (
            ("jump", [_point(t, 2300, key=N37) for t in range(7, 13)]),
            (
                "gear",
                [_point(t, 1000, key=N37, gear=1.6) for t in range(7, 13)],
            ),
            (
                "gap",
                [_point(t + MAX_STEPS, 1000, key=N37) for t in range(6, 12)],
            ),
        ):
            with self.subTest(reason=reason):
                self.assertEqual((Path(a).key, Path(b).key), (N37, N37))
                self.assertTrue(math.isinf(distance(Path(a), Path(b))))
                self.assertTracks(link(_rows(a, b)), a, b)

    def test_repair_swapped_tails_checks_the_second_skater_independently(self) -> None:
        # A passes through a crossing at tick 7.5. Only A has shirt readings.
        # Feed the repair step two already swapped paths, then change the
        # other skater's equipment to model a third skater leaving the pack.
        a = [
            _point(
                t,
                1200 + 14 * (2 * t - 15),
                dx=28,
                key=N37 if t < 4 or t >= 12 else None,
            )
            for t in range(16)
        ]
        for third in (False, True):
            with self.subTest(third=third):
                b = [
                    _point(
                        t,
                        1200 - 14 * (2 * t - 15),
                        dx=-28,
                        gear=1.6 if third and t >= 8 else 0.5,
                    )
                    for t in range(16)
                ]
                before, after = Path(a[:8] + b[8:]), Path(b[:8] + a[8:])
                (candidate,) = _pairs([before, after])
                repair = _cross(*candidate)
                if repair is None:
                    self.fail("Missed a clear swap with matching flow on both sides")
                _, result = repair
                if third:
                    self.assertTrue(math.isinf(_fit(Path(b[:8]), Path(b[8:]))))
                    self.assertTracks(result, a, b[:8], b[8:])
                else:
                    self.assertTracks(result, a, b)

    def test_a_later_color_switch_cannot_outvote_the_jersey_at_a_crossing(self) -> None:
        for number in (N0, N37):
            with self.subTest(key=number):
                # Purple goes right. The path turns back onto a second purple
                # skater, then rides with a blue one for a much longer time.
                a = [_point(t, 1200 + 26 * t, dx=26, key=number) for t in range(16)]
                back = [_point(t, 1200 + 26 * (15 - t), dx=-26, gear=0.9) for t in range(8, 16)]
                blue = [
                    _point(t, 1200 + 26 * (15 - t), dx=-26, gear=1.5) for t in range(16, 72)
                ]
                a[7].vote = None
                for p in a + back:
                    p.color = 11
                for p in blue:
                    p.color = 14
                before, after = Path(a[:8] + back + blue), Path(a[8:])
                self.assertEqual((before.color, after.color), (14, 11))
                (pair,) = _pairs([before, after])
                result = _cross(*pair)
                if not result:
                    self.fail("The independent purple witnesses should allow one splice")
                self.assertTracks(result[1], a, back, blue)
                self.assertEqual(result[1][0].key, number)
                # A second same-number candidate or conflicting sweater
                # makes this recovery unsafe even if the motion fits.
                self.assertFalse(list(_pairs([before, after, Path(a[8:])])))
                for p in a[8:]:
                    p.color = 9
                self.assertIsNone(_cross(before, Path(a[8:]), pair[2], pair[3]))

    def _fork(self, gap: int, repeated: bool) -> None:
        # The same observation can fan out to two exits, or two arrivals can
        # merge into one. Neither direction has evidence for breaking the tie.
        for reverse in (False, True):
            single, pair = range(4), range(4 + gap, 8 + gap)
            if reverse:
                single, pair = pair, single
            stem = [_point(t, 1000, key=N37) for t in single]
            key = N37 if repeated else None
            left = [_point(t, 960, key=key) for t in pair]
            right = [_point(t, 1040, key=key) for t in pair]
            for a, b in ((left, right), (right, left)):
                with self.subTest(reverse=reverse, first=a[0].x):
                    paths = [Path(stem), Path(a), Path(b)]
                    self.assertTracks(join(paths, gap + 1, 1.0, 0.0), stem, left, right)
                    self.assertTracks(link(_rows(stem, a, b)), stem, left, right)

    def test_adjacent_tie_cannot_assign_a_jersey_by_row_order(self) -> None:
        self._fork(gap=0, repeated=False)

    def test_equal_gap_candidates_stay_separate(self) -> None:
        self._fork(gap=1, repeated=False)

    def test_duplicate_numbers_cannot_override_an_ambiguous_gap(self) -> None:
        self._fork(gap=1, repeated=True)

    def test_same_number_must_not_trade_uninterrupted_parallel_tracks(self) -> None:
        # Even duplicate readings in the same exposure must not turn two
        # coexisting skaters with perfectly steady motion into one trajectory.
        for simultaneous in (False, True):
            a = [
                _point(
                    t,
                    1000 + 8 * t,
                    dx=8,
                    key=N37 if t < 4 or (simultaneous and t >= 16) else None,
                )
                for t in range(20)
            ]
            b = [
                _point(
                    t,
                    1050 + 8 * t,
                    dx=8,
                    key=N37 if t >= 16 or (simultaneous and t < 4) else None,
                )
                for t in range(20)
            ]
            for first, second in ((a, b), (b, a)):
                with self.subTest(simultaneous=simultaneous, first=first[0].x):
                    rows = _rows(first, second)
                    self.assertTracks(bilateral(rows), a, b)
                    self.assertTracks(link(rows), a, b)
