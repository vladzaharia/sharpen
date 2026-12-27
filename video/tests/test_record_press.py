"""Attacks, pressure and races on drawn moments, each answer known. No film."""

from __future__ import annotations

import unittest

import numpy as np
from record_made_up import made_up
from vision.record.form import PLAYS, check_parts
from vision.record.judge import open_record
from vision.record.press import Ice, present, press, read

SIZE = 200
NETS = ((11.0, 42.5), (189.0, 42.5))


def ice(people: dict, puck: list, live: tuple[int, int] = (0, SIZE)) -> Ice:
    """Everybody stands still. people: path to (side or None, x, y). A goalie has no side here.

    puck: (first moment, moment after the last, x, y, the path that has it). Side a attacks to
    the right.
    """
    xs = {i: np.full(SIZE, float(x)) for i, (_, x, _) in people.items()}
    ys = {i: np.full(SIZE, float(y)) for i, (_, _, y) in people.items()}
    seen, who = np.full((SIZE, 2), np.nan), [None] * SIZE
    for a, b, x, y, holder in puck:
        for m in range(a, b):
            seen[m] = x, y
            who[m] = (holder, 90) if holder else None
    on = np.zeros(SIZE, bool)
    on[live[0] : live[1]] = True
    ways = {"a": [1] * SIZE, "b": [-1] * SIZE}
    sides = {i: side for i, (side, _, _) in people.items() if side}
    return Ice(sides, xs, ys, seen, who, on, ways, (75.0, 125.0), NETS, present(xs, SIZE))


def kinds(found: list, kind: str) -> list:
    return [p for p in found if p["kind"] == kind]


class AttackTests(unittest.TestCase):
    def test_ends_when_the_other_side_has_the_puck(self) -> None:
        drawn = ice(
            {1: ("a", 160, 40), 2: ("b", 180, 40)},
            [(30, 50, 160, 40, 1), (55, 65, 180, 40, 2)],
        )
        [attack] = kinds(press(drawn), "attack")
        self.assertEqual((attack["side"], attack["from"], attack["to"]), ("a", 30, 49))
        self.assertEqual((attack["who"], attack["values"]), ({}, {"ended": 0, "held": 90}))

    def test_a_whistle_is_never_told_as_its_end(self) -> None:
        drawn = ice({1: ("a", 160, 40)}, [(30, 50, 160, 40, 1), (70, 80, 160, 40, 1)], (0, 55))
        [attack] = press(drawn)
        self.assertEqual((attack["to"], attack["values"]), (49, {"held": 90}))

    def test_a_puck_sent_down_the_ice_is_none(self) -> None:
        # An icing, a clear or a dump-in: the other side is the first who has it there.
        people = {1: ("a", 40, 40), 2: ("b", 180, 40)}
        sent = [(30, 40, 40, 40, 1), (45, 50, 130, 40, None), (50, 60, 180, 30, None)]
        for after in ([], [(60, 70, 180, 40, 2)]):
            self.assertEqual(kinds(press(ice(people, sent + after)), "attack"), [])

    def test_a_dumped_puck_is_one_from_when_the_side_has_it(self) -> None:
        people = {1: ("a", 110, 40), 2: ("a", 180, 40)}
        puck = [(30, 40, 110, 40, 1), (43, 55, 160, 10, None), (60, 70, 180, 40, 2)]
        [attack] = kinds(press(ice(people, puck)), "attack")
        self.assertEqual((attack["from"], attack["to"]), (60, 69))

    def test_goes_on_after_a_save(self) -> None:
        people = {1: ("a", 160, 40), 9: (None, 186, 42)}
        puck = [(30, 40, 160, 40, 1), (43, 47, 186, 42, 9), (50, 60, 160, 40, 1)]
        [attack] = kinds(press(ice(people, puck)), "attack")
        self.assertEqual((attack["from"], attack["to"]), (30, 59))

    def test_out_of_the_zone_with_its_own_side(self) -> None:
        people = {1: ("a", 160, 40), 2: ("a", 110, 40)}
        [attack] = kinds(press(ice(people, [(30, 50, 160, 40, 1), (55, 65, 110, 40, 2)])), "attack")
        self.assertEqual((attack["to"], attack["values"]["ended"]), (49, 1))

    def test_out_of_the_zone_with_nobody_is_not_told_as_its_end(self) -> None:
        drawn = ice({1: ("a", 160, 40)}, [(30, 50, 160, 40, 1), (52, 60, 100, 40, None)])
        [attack] = kinds(press(drawn), "attack")
        self.assertNotIn("ended", attack["values"])

    def test_no_direction_no_attack(self) -> None:
        drawn = ice({1: ("a", 160, 40)}, [(30, 50, 160, 40, 1)])
        self.assertEqual(press(drawn._replace(ways={"a": [0] * SIZE, "b": [0] * SIZE})), [])


class PressureTests(unittest.TestCase):
    def test_needs_an_opponent_close(self) -> None:
        for x, told in ((103, 1), (120, 0)):
            people = {1: ("a", 100, 40), 2: ("b", x, 40)}
            found = press(ice(people, [(30, 50, 100, 40, 1)]))
            self.assertEqual([p["who"] for p in found], [{"carrier": 1, "presser": 2}] * told)
        self.assertEqual(
            press(ice({1: ("a", 100, 40), 2: ("b", 103, 40)}, [(30, 50, 100, 40, 1)]))[0]["values"],
            {"gap_ft": 30, "held": 90},
        )

    def test_nobody_presses_through_the_net(self) -> None:
        # Behind the goal line, and before it: past the post, then with the net between.
        for y, told in ((48, 1), (42, 0)):
            people = {1: ("a", 6, y), 2: ("b", 12.5, y)}
            found = kinds(press(ice(people, [(30, 50, 6, y, 1)])), "pressure")
            self.assertEqual(len(found), told)

    def test_a_faceoff_is_none(self) -> None:
        people = {1: ("a", 98, 42), 2: ("b", 102, 42)}
        drawn = ice(people, [(30, 45, 99, 42, 1)], (30, SIZE))
        self.assertEqual(press(drawn), [])


class RaceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.people = {1: ("a", 100, 40), 2: ("b", 110, 40)}
        self.puck = [(30, 42, 90, 40, None), (44, 50, 100, 40, 1)]

    def test_from_a_loose_puck_to_the_first_who_has_it(self) -> None:
        [race] = press(ice(self.people, self.puck))
        self.assertEqual((race["kind"], race["from"], race["to"]), ("race", 30, 44))
        self.assertEqual((race["who"], race["side"]), ({"first": 1}, "a"))
        self.assertEqual(race["values"], {"gap_ft": 100, "held": 90})
        # Seen loose too briefly: another may have had it in between.
        self.assertEqual(press(ice(self.people, [(40, 42, 90, 40, None), self.puck[1]])), [])

    def test_a_puck_somebody_else_has_is_not_loose(self) -> None:
        # A goalie, or a skater whose side is not known, and his defenseman after him.
        people = {**self.people, 9: (None, 90, 41)}
        for holder in (9, None):
            puck = [(30, 42, 90, 40, holder), self.puck[1]]
            self.assertEqual(press(ice(people, puck)), [])

    def test_a_goalie_who_gets_there_is_not_told(self) -> None:
        people = {**self.people, 9: (None, 100, 41)}
        self.assertEqual(press(ice(people, [self.puck[0], (44, 50, 100, 41, 9)])), [])

    def test_a_puck_that_goes_by_him_is_not_his(self) -> None:
        puck = [self.puck[0], (44, 46, 100, 40, 1), (46, 56, 125, 40, None)]
        self.assertEqual(press(ice(self.people, puck)), [])

    def test_nobody_races_for_a_pass(self) -> None:
        way = [(m, m + 1, 45 + 4 * (m - 26), 40, None) for m in range(26, 38)]
        puck = [(20, 26, 40, 40, 3), *way, (39, 48, 100, 40, 1)]
        people = {3: ("a", 38, 40), **self.people}
        self.assertEqual(kinds(press(ice(people, puck)), "race"), [])

    def test_a_faceoff_is_none(self) -> None:
        self.assertEqual(press(ice(self.people, self.puck, (30, SIZE))), [])


class PressTests(unittest.TestCase):
    def test_an_unseen_puck_tells_nothing(self) -> None:
        self.assertEqual(press(ice({1: ("a", 160, 40), 2: ("b", 162, 40)}, [])), [])

    def test_the_form_has_every_kind(self) -> None:
        self.assertLessEqual({"attack", "pressure", "race"}, PLAYS.keys())

    def test_reads_a_record_as_it_is_written(self) -> None:
        head, parts = made_up()
        record = open_record(head, {"places": parts["places"]})
        [clock] = parts["clock"].values()
        rows = [row for n in sorted(parts["paths"]) for row in parts["paths"][n]]
        found = read(record, head, rows, clock, [parts["puck"][n] for n in sorted(parts["puck"])])
        # The goalies and who has no side are there, and are no skater of a side.
        self.assertEqual(found.sides, {1: "a", 2: "a", 3: "b", 4: "b", 8: "a", 9: "a", 11: "b"})
        self.assertLessEqual({5, 6, 10}, found.x.keys())
        self.assertNotIn(7, found.x)
        self.assertEqual((found.who[120], found.who[410]), ((3, 85), (1, 62)))
        spot = record.judge(3, 12.0, "other")
        self.assertEqual((found.x[3][120], found.y[3][120]), (spot.x, spot.y))
        # The faceoff waits from 500 to 560, and nobody knows when the whistle went. The
        # period ends at 700, and so does what is known of it.
        on = np.flatnonzero(found.live)
        self.assertEqual((on[0], on[-1], len(on)), (0, 349, 350))
        self.assertEqual((found.ways["a"][100], found.ways["b"][100]), (1, -1))
        check_parts({"paths": parts["paths"], "plays": {0: press(found)}}, head)


if __name__ == "__main__":
    unittest.main()
