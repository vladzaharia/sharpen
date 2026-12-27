"""Attacks, pressure and races on drawn moments, each answer known. No film."""

from __future__ import annotations

import unittest

import numpy as np
from vision.record.form import PLAYS
from vision.record.press import Ice, present, press

SIZE = 200


def ice(skaters: dict[int, tuple[str, float]], puck: list, live: int = SIZE) -> Ice:
    """Skaters stand still at x, one foot apart in y. puck: (from, to, x, who)."""
    xs = {i: np.full(SIZE, x) for i, (_, x) in skaters.items()}
    ys = {i: np.full(SIZE, 40.0 + i) for i in skaters}
    seen, who = np.full((SIZE, 2), np.nan), [None] * SIZE
    for a, b, x, holder in puck:
        for m in range(a, b):
            seen[m] = x, 41.0
            who[m] = (holder, 90) if holder else None
    on = np.arange(SIZE) < live
    ways = {"a": [1] * SIZE, "b": [-1] * SIZE}
    sides = {i: side for i, (side, _) in skaters.items()}
    return Ice(sides, xs, ys, seen, who, on, ways, (75.0, 125.0), present(xs, SIZE))


def kinds(found: list, kind: str) -> list:
    return [p for p in found if p["kind"] == kind]


class Press(unittest.TestCase):
    def test_an_attack_ends_when_the_other_side_has_the_puck(self) -> None:
        drawn = ice(
            {1: ("a", 160), 2: ("b", 180)}, [(10, 30, 160, 1), (35, 45, 180, 2)]
        )
        [attack] = kinds(press(drawn), "attack")
        self.assertEqual((attack["side"], attack["from"], attack["to"]), ("a", 10, 29))
        self.assertEqual(attack["values"], {"ended": 0, "sure": 90})

    def test_an_attack_ends_at_the_whistle_and_nothing_is_told_after(self) -> None:
        drawn = ice({1: ("a", 160)}, [(10, 30, 160, 1), (50, 60, 160, 1)], live=35)
        [attack] = press(drawn)
        self.assertEqual(attack["values"]["ended"], 2)

    def test_a_puck_that_leaves_with_nobody_is_not_said_to_be_taken_out(self) -> None:
        drawn = ice({1: ("a", 160)}, [(10, 30, 160, 1), (32, 40, 100, None)])
        [attack] = kinds(press(drawn), "attack")
        self.assertNotIn("ended", attack["values"])

    def test_pressure_needs_an_opponent_close(self) -> None:
        close = ice({1: ("a", 100), 2: ("b", 103)}, [(10, 30, 100, 1)])
        [pressed] = press(close)
        self.assertEqual(pressed["who"], {"carrier": 1, "presser": 2})
        self.assertEqual(
            press(ice({1: ("a", 100), 2: ("b", 120)}, [(10, 30, 100, 1)])), []
        )

    def test_a_race_is_from_a_loose_puck_to_the_first_who_has_it(self) -> None:
        skaters = {1: ("a", 100.0), 2: ("b", 112.0)}
        [race] = press(ice(skaters, [(10, 18, 90, None), (20, 22, 100, 1)]))
        self.assertEqual(
            (race["kind"], race["who"]), ("race", {"first": 1, "second": 2})
        )
        # Seen loose too briefly: another may have had it in between.
        self.assertEqual(
            press(ice(skaters, [(16, 18, 90, None), (20, 22, 100, 1)])), []
        )

    def test_an_unseen_puck_tells_nothing(self) -> None:
        self.assertEqual(press(ice({1: ("a", 160), 2: ("b", 162)}, [])), [])

    def test_the_form_has_every_kind(self) -> None:
        self.assertLessEqual({"attack", "pressure", "race"}, PLAYS.keys())


if __name__ == "__main__":
    unittest.main()
