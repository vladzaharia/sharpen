"""The hand-over of the puck's sightings, on made-up ones."""

from __future__ import annotations

import unittest

from vision.record.sightings import MOST, MOST_AT_ONCE, Finder, Sightings, checked

PICTURE = (1920, 1080)
GOOD = [(1.0, 100.0, 200.0, 0.9), (1.1, 110.0, 200.0, 0.4)]


def hand(found=GOOD, looked=((0.0, 60.0),), under=()):
    return checked(Sightings(Finder(looked, found, under)), 60.0, PICTURE)


class SightingsTest(unittest.TestCase):
    def test_sound_sightings_keep_those_under_the_bar_apart(self):
        out = hand(under=[(2.0, 5.0, 5.0, 0.1)])
        self.assertEqual(list(out), ["own"])
        self.assertEqual((len(out["own"].found), len(out["own"].under)), (2, 1))

    def test_no_sightings_is_no_puck(self):
        self.assertIsNone(checked(None, 60.0, PICTURE))
        self.assertIsNone(checked(Sightings(), 60.0, PICTURE))
        self.assertIsNone(hand(found=[]))

    def test_one_finder_with_nothing_is_no_puck(self):
        full, empty = Finder([(0.0, 60.0)], GOOD), Finder([(0.0, 60.0)], [])
        for own, two in ((full, empty), (empty, full)):
            self.assertIsNone(checked(Sightings(own, two), 60.0, PICTURE))

    def test_broken_and_hostile_sightings_end_without_a_puck(self):
        nan = float("nan")
        for name, found in (
            ("outside the picture", [(1.0, 2000.0, 5.0, 0.5)]),
            ("left of the picture", [(1.0, -1.0, 5.0, 0.5)]),
            ("time backward", GOOD[::-1]),
            ("after the film", [(61.0, 5.0, 5.0, 0.5)]),
            ("not a number", [(1.0, nan, 5.0, 0.5)]),
            ("endless", [(1.0, 5.0, float("inf"), 0.5)]),
            ("too sure", [(1.0, 5.0, 5.0, 1.5)]),
            ("short row", [(1.0, 5.0, 5.0)]),
            ("uneven rows", [(1.0, 5.0, 5.0, 0.5), (2.0,)]),
            ("text", [(1.0, "left", 5.0, 0.5)]),
            ("nothing", [(None, None, None, None)]),
            ("a huge number", [(1.0, 10**400, 5.0, 0.5)]),
            ("not a list", 7),
            ("more than ninety full minutes", [(1.0, 5.0, 5.0, 0.5)] * (MOST + 1)),
            ("a crowd at once", [(1.0, 5.0, 5.0, 0.5)] * (MOST_AT_ONCE + 1)),
        ):
            with self.subTest(name):
                self.assertIsNone(hand(found=found))

    def test_one_broken_list_voids_the_whole_hand_over(self):
        self.assertIsNone(hand(under=[(1.0, 9999.0, 0.0, 0.1)]))
        self.assertIsNone(hand(looked=[(10.0, 5.0)]))
        self.assertIsNone(hand(looked=[(0.0, 61.0)]))
        two = Finder([(0.0, 60.0)], [(1.0, 1.0, 1.0, 2.0)])
        self.assertIsNone(checked(Sightings(Finder([(0.0, 60.0)], GOOD), two), 60.0, PICTURE))


if __name__ == "__main__":
    unittest.main()
