"""Things of the rink are nobody. Drawn boxes only."""

from __future__ import annotations

import unittest
from dataclasses import replace
from unittest.mock import patch

import numpy as np

from vision import fixed
from vision.paths import ContactPoint
from vision.replay_tracker import Segment

SIZE = (3840, 1920)
LOOKS = 1200


def spot(tick: int, box: tuple[float, float, float, float], score: float) -> ContactPoint:
    x, y, w, h = (round(v) for v in box)
    return ContactPoint(tick, (x, y, w, h), score, True, (0.2, 0.4, 0.6), (0.4, 0.5, 0.6, 0.3))


def goal(tick: int, rng: np.random.Generator) -> ContactPoint:
    x, y, w, h = rng.normal(0, 1, 4) + (3206, 860, 34, 62)
    return spot(tick, (x, y, w, h), 0.1)


class ThingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.rng = np.random.default_rng(4)

    def test_the_same_weak_box_in_look_after_look_is_a_thing(self) -> None:
        rows = [[goal(i, self.rng)] if i % 3 == 0 else [] for i in range(LOOKS)]
        known = fixed.things(rows, SIZE[0])
        self.assertEqual(len(known), 1)
        self.assertEqual(sum(len(fixed.without(r, known, SIZE[0])) for r in rows), 0)

    def test_seldom_or_for_a_short_time_is_not_enough(self) -> None:
        self.assertEqual(fixed.things([[goal(i, self.rng)] for i in range(120)], SIZE[0]), [])

    def test_a_goalie_seen_weakly_who_sways_in_his_net_is_somebody(self) -> None:
        t = np.arange(LOOKS) / 5
        x = 3206 + 9 * np.sin(t / 3) + 7 * np.sin(t / 17)  # Under a foot each way.
        rows = [[spot(i, (x[i], 860 + i % 3, 40, 64), 0.12)] for i in range(LOOKS)]
        self.assertEqual(fixed.things(rows, SIZE[0]), [])

    def still(self, looks: int, feet: float) -> list[ContactPoint]:
        """A goalie seen weakly in his net who moves this little; a foot is 12 pixels."""
        slow = np.convolve(self.rng.normal(size=looks + 49), np.ones(50) / 50**0.5, "valid")
        x = 3206 + 12 * feet * slow
        return [
            spot(i, (v, 860, 40, 64) + self.rng.normal(0, 0.7, 4), 0.12) for i, v in enumerate(x)
        ]

    def test_a_goalie_who_stands_still_for_a_minute_or_two_is_somebody(self) -> None:
        for looks in (300, 600, 800):
            for feet in (0.0, 0.05, 0.1, 0.2):
                still = [[p] for p in self.still(looks, feet)]
                for before, after in ((0, 0), (0, LOOKS), (900, 900), (LOOKS - looks, 0)):
                    rows = [[]] * before + still + [[]] * after
                    self.assertEqual(fixed.things(rows, SIZE[0]), [], (looks, feet, before))

    def test_a_goalie_who_barely_moves_but_goes_with_the_play_is_somebody(self) -> None:
        rows: list[list[ContactPoint]] = []
        for _ in range(8):  # Each minute: he goes two feet out, and back to about there.
            out = 24 * np.sin(np.arange(100) / 100 * np.pi)
            back = self.rng.normal(0, 6)  # Half a foot.
            rows += [[spot(0, (3206 + v, 860, 40, 64), 0.12)] for v in out]
            rows += [
                [replace(p, box=(p.box[0] + round(back), *p.box[1:]))]
                for p in self.still(200, 0.05)
            ]
        self.assertEqual(fixed.things(rows, SIZE[0]), [])

    def test_a_sure_box_on_a_thing_stays(self) -> None:
        rows = [[goal(i, self.rng)] for i in range(LOOKS)]
        known = fixed.things(rows, SIZE[0])
        sure = spot(0, (3206, 860, 34, 62), 0.4)
        beside = spot(0, (3186, 858, 34, 64), 0.1)
        self.assertEqual(
            fixed.without([sure, beside, goal(0, self.rng)], known, SIZE[0]), [sure, beside]
        )

    def test_a_skater_who_goes_by_does_not_leave_his_path_on_the_goal(self) -> None:
        seen: list[tuple[int, int, int]] = []

        def observe(_: int, at: float, row: list[list[int]], cut: bool) -> None:
            seen.extend((round(at * 5), spot[0], spot[1]) for spot in row)

        segment = Segment(0, SIZE, observe)
        for i in range(LOOKS):
            row = [goal(i, self.rng)]
            x = 3600 - 10 * (i - 100)
            if x > 3206:  # He comes as far as the goal, and is then lost from sight.
                row = (
                    [spot(i, (x, 858, 36, 66), 0.4)]
                    if x < 3260
                    else [*row, spot(i, (x, 858, 36, 66), 0.4)]
                )
            segment.add(i / 5, i == 0, row if i >= 100 else [goal(i, self.rng)])
        segment.finish()
        self.assertTrue(seen)
        self.assertLessEqual(max(i for i, _, _ in seen), 100 + 40)


if __name__ == "__main__":
    unittest.main()
