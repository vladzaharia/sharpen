"""How soon, which lanes are open, whose ice it is: worked by hand.

A skater reacts for 0.4 s, speeds up at 14 ft/s each second to 24 ft/s, and is
there once within 4 ft. So from rest 16 ft takes sqrt(2 * 16 / 14) s.
"""

import copy
import json
import math
import unittest
from typing import Any

import numpy as np
import record_made_up
from test_record_judge import nonsense
from vision.record.judge import Present, Shown, Spot, open_record
from vision.record.room import ground, lanes, pressure, reach, share

LANES = record_made_up.FOLDER / "room-lanes.json"
RINK: Any = {"length": 200, "width": 85}
NOW = 100  # The moment every drawn scene is at.


def one(id, x, y, side="a", kind="skater", v=(0.0, 0.0), hollow=None):
    """v None: seen at this moment only, so no speed. hollow: how far off, not seen."""
    return {"id": id, "at": (x, y), "side": side, "kind": kind, "v": v, "hollow": hollow}


class Scene:
    """The three questions `room` asks a record."""

    def __init__(self, *players):
        self.players = {p["id"]: {"v": (0.0, 0.0), "hollow": None, **p} for p in players}
        self.who = {id: (p["kind"], p["side"]) for id, p in self.players.items()}

    def judge(self, id, at, as_):
        p = self.players[id]
        later = at - NOW / 10
        if as_ == "him" and p.get("worked"):
            return None
        if p["hollow"] is not None or (p["v"] is None and abs(later) > 1e-9):
            return None
        vx, vy = p["v"] or (0.0, 0.0)
        return Spot(p["at"][0] + vx * later, p["at"][1] + vy * later, 1.0)

    def show(self, id, at):
        p = self.players[id]
        if p["hollow"] is not None:
            return Shown(*p["at"], p["hollow"], "hollow")
        return Shown(*self.judge(id, at, "other"), "seen")

    def present(self, at):
        return Present(list(self.players), 0)


def press(*players):
    scene = Scene(*players)
    return pressure(scene, scene.who, 1, NOW).value


class ReachTest(unittest.TestCase):
    def takes(self, spot, v=(0, 0)):
        return float(reach(np.zeros(2), np.array(v, float), np.array(spot, float)))

    def test_from_rest(self):
        # 16 ft to go, under the 20.57 ft it takes to get to speed.
        self.assertAlmostEqual(self.takes((20, 0)), 0.4 + math.sqrt(32 / 14))
        # 36 ft: 24/14 s to speed, then 15.43 ft at 24.
        self.assertAlmostEqual(self.takes((40, 0)), 0.4 + 24 / 14 + (36 - 576 / 28) / 24)

    def test_his_speed_counts_the_right_way(self):
        # Toward at 10: 4 ft gone, 32 to go, 17 ft in 1 s to speed, 15 at 24.
        self.assertAlmostEqual(self.takes((40, 0), (10, 0)), 0.4 + 1 + 15 / 24)
        # Away at 10: 40 to go, 17 ft net in 34/14 s, 23 at 24.
        self.assertAlmostEqual(self.takes((40, 0), (-10, 0)), 0.4 + 34 / 14 + 23 / 24)
        # Short of top speed: 12 ft from 10 ft/s.
        self.assertAlmostEqual(self.takes((20, 0), (10, 0)), 0.4 + (math.sqrt(436) - 10) / 14)

    def test_nobody_is_faster_than_the_legs(self):
        self.assertAlmostEqual(self.takes((20, 0), (-40, 0)), 0.4 + 48 / 14 + 32 / 24)

    def test_what_he_crosses_while_reacting(self):
        self.assertAlmostEqual(self.takes((10, 0), (30, 0)), 0.2)
        self.assertAlmostEqual(self.takes((8, 3), (30, 0)), (8 - math.sqrt(7)) / 30)
        self.assertEqual(self.takes((3, 0)), 0)

    def test_unknown_speed_is_unknown(self):
        self.assertTrue(math.isnan(self.takes((20, 0), (math.nan, math.nan))))


class LaneTest(unittest.TestCase):
    def test_the_twenty_agreed_moments(self):
        rows = json.loads(LANES.read_text())
        self.assertEqual(len(rows), 20)
        for row in rows:
            scene = Scene(
                *(
                    one(p["id"], *p["at"], p["side"], p["kind"], hollow=p.get("hollow"))
                    for p in row["players"]
                )
            )
            with self.subTest(row["name"]):
                got = lanes(scene, scene.who, row["holder"], NOW)
                self.assertEqual(got, {int(k): v for k, v in row["open"].items()})

    def test_speed_has_no_say(self):
        scene = Scene(one(1, 20, 40), one(2, 70, 40), one(3, 45, 46, "b", v=(0, -20)))
        self.assertEqual(lanes(scene, scene.who, 1, NOW), {2: True})

    def test_somebody_of_unknown_kind_on_the_line(self):
        scene = Scene(
            one(1, 20, 40),
            one(2, 70, 40),
            one(3, 45, 40, "b", "unknown"),
            one(9, 100, 75, "b"),
        )
        self.assertEqual(lanes(scene, scene.who, 1, NOW), {2: None})

    def test_a_worked_out_opponent_closes_it(self):
        worked = {**one(3, 45, 40, "b"), "worked": True}
        scene = Scene(one(1, 20, 40), one(2, 70, 40), worked)
        self.assertEqual(lanes(scene, scene.who, 1, NOW), {2: False})

    def test_a_holder_not_judged_is_not_known(self):
        for holder in (one(1, 20, 40, hollow=2), one(1, 20, 40, None)):
            scene = Scene(holder, one(2, 70, 40), one(3, 45, 40, "b"))
            self.assertIsNone(lanes(scene, scene.who, 1, NOW))


class PressureTest(unittest.TestCase):
    me = one(1, 60, 40)

    def test_standing_opponents(self):
        self.assertEqual(press(self.me, one(2, 64, 40, "b")), 100)
        self.assertEqual(press(self.me, one(2, 80, 40, "b")), 0)
        # 6 ft to go: there after 1.326 of 1.5 s.
        self.assertEqual(press(self.me, one(2, 70, 40, "b")), 12)
        self.assertEqual(press(self.me, one(2, 70, 40, "b"), one(3, 50, 40, "b")), 22)

    def test_his_speed(self):
        # 19 ft off, coming at 20: there after 0.715 s.
        self.assertEqual(press(self.me, one(2, 79, 40, "b", v=(-20, 0))), 52)
        self.assertEqual(press(self.me, one(2, 79, 40, "b", v=(20, 0))), 0)

    def test_chasers_at_his_speed_never_catch_him(self):
        me = one(1, 60, 40, v=(20, 0))
        behind = [one(i, 45, y, "b", v=(20, 0)) for i, y in ((2, 39), (3, 41))]
        self.assertEqual(press(me, *behind), 0)

    def test_skating_at_a_standing_defender(self):
        # 36 - 24t = 7(t - 0.4)^2 at t = 1.276.
        self.assertEqual(press(one(1, 60, 40, v=(24, 0)), one(2, 100, 40, "b")), 15)

    def test_a_place_he_has_left_does_not_count(self):
        # Both at 20: the holder is 4 ft short of his drifted place from 0.7 s, and
        # ahead of it, the way he is going, from 0.9 s.
        me = one(1, 60, 40, v=(20, 0))
        self.assertEqual(press(me, one(2, 70, 40, "b", v=(20, 0))), 40)

    def test_near_is_near_where_he_is_going(self):
        me = one(1, 60, 40, v=(24, 0))
        self.assertIsNone(press(me, one(9, 150, 40, "b"), one(2, 100, 40, None)))

    def test_a_worked_out_holder_has_none(self):
        holder = {**self.me, "worked": True}
        self.assertIsNone(press(holder, one(2, 64, 40, "b")))

    def test_a_worked_out_opponent_counts(self):
        worked = {**one(2, 64, 40, "b"), "worked": True}
        self.assertEqual(press(self.me, worked), 100)

    def test_says_how_many_opponents_were_not_on_the_picture(self):
        scene = Scene(
            self.me,
            one(2, 64, 40, "b"),
            one(3, 150, 40, "b", hollow=2),
            one(4, 150, 60, "a", hollow=2),
        )
        self.assertEqual(pressure(scene, scene.who, 1, NOW), (100, 1))

    def test_mirrored_ice_gives_the_same(self):
        def turned(p):
            return {**p, "at": (200 - p["at"][0], p["at"][1]), "v": (-p["v"][0], p["v"][1])}

        pair = one(1, 60, 40, v=(12, 3)), one(2, 78, 47, "b", v=(-9, -4))
        self.assertGreater(press(*pair), 0)
        self.assertEqual(press(*pair), press(*map(turned, pair)))

    def test_not_known(self):
        far = one(9, 150, 40, "b")
        self.assertEqual(press(self.me, far), 0)
        self.assertIsNone(press(self.me))  # No opponent seen.
        self.assertIsNone(press(self.me, one(2, 70, 40, "a")))
        self.assertIsNone(press(one(1, 60, 40, None), far))
        self.assertIsNone(press(one(1, 60, 40, hollow=2), far))
        self.assertIsNone(press(one(1, 60, 40, v=None), far))
        for doubt in (
            one(2, 80, 40, "b", hollow=2),
            one(2, 80, 40, None),
            one(2, 80, 40, None, "unknown"),
            one(2, 80, 40, "b", v=None),
        ):
            self.assertIsNone(press(self.me, far, doubt), doubt)
        # Too far to be there in time: 4 + 24 * 1.1 ft, and what he may be off.
        self.assertEqual(press(self.me, far, one(2, 91, 40, "b", v=None)), 0)
        self.assertEqual(press(self.me, far, one(2, 93, 40, "b", hollow=2)), 0)
        self.assertIsNone(press(self.me, far, one(2, 92, 40, "b", hollow=2)))
        # Somebody is at him: no doubt takes that away.
        self.assertEqual(press(self.me, one(2, 63, 40, "b"), one(3, 66, 40, None)), 100)
        self.assertEqual(press(self.me, far, one(2, 70, 40, None, "official")), 0)


def five(side, x, first, **more):
    return [one(first + i, x, 10 + 15 * i, side, **more) for i in range(4)]


class IceTest(unittest.TestCase):
    def cells(self, *players, step=5.0, rink=RINK):
        scene = Scene(*players)
        return ground(scene, scene.who, rink, NOW, step)

    def test_the_rink_is_the_heads(self):
        self.assertEqual(self.cells(one(1, 10, 10), rink=RINK).shape, (17, 40))
        big: Any = {"length": 210, "width": 100}
        self.assertEqual(self.cells(one(1, 10, 10), rink=big).shape, (20, 42))

    def test_the_nearer_one_is_first(self):
        ice = self.cells(one(1, 50, 42), one(2, 150, 42, "b"))
        self.assertEqual((ice[8, 2], ice[8, 37]), (1, 2))

    def test_the_one_on_his_way_is_first(self):
        ice = self.cells(one(1, 80, 42, v=(20, 0)), one(2, 120, 42, "b"))
        self.assertEqual(ice[8, 20], 1)  # 102.5 ft: 22.5 from him, 17.5 from the other.

    def test_officials_and_coaches_own_nothing(self):
        ice = self.cells(one(1, 50, 42), one(2, 150, 42, None, "official"))
        self.assertTrue((ice == 1).all())
        ice = self.cells(one(1, 50, 42), one(2, 150, 42, None, "other"))
        self.assertTrue((ice == 1).all())

    def test_ice_of_whom_we_do_not_know_is_nobodys(self):
        for other in (
            one(2, 150, 42, None),
            one(2, 150, 42, None, "unknown"),
            one(2, 150, 42, "b", hollow=3),
            one(2, 150, 42, "b", v=None),
        ):
            ice = self.cells(one(1, 50, 42), other)
            self.assertEqual((ice[8, 2], ice[8, 37]), (1, 0), other)

    def test_share_needs_four_skaters_each(self):
        scene = Scene(*five("a", 50, 1), *five("b", 150, 11))
        got = share(scene, scene.who, RINK, NOW, 5.0)
        self.assertEqual(got, (0.5, 0.5, 4, 4))
        players = [*five("a", 50, 1), *five("b", 150, 11)[:3], one(20, 180, 42, "b", "goalie")]
        scene = Scene(*players)
        self.assertEqual(share(scene, scene.who, RINK, NOW, 5.0), (None, None, 4, 3))


class RecordTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.head, cls.parts = record_made_up.made_up()
        cls.record = open_record(cls.head, cls.parts)
        cls.who = {row[0]: (row[1], row[3]) for row in cls.parts["paths"][0]}

    def test_only_who_is_judged_owns_ice(self):
        other = open_record(self.head, nonsense(copy.deepcopy(self.parts)))
        for record in (self.record, other):
            for moment in range(300, 440, 10):
                ice = ground(record, self.who, self.head["rink"], moment, 5.0)
                for id in set(np.unique(ice)) - {0}:
                    self.assertIsNotNone(record.judge(int(id), moment / 10, "other"))
                    self.assertIn(self.who[int(id)][1], ("a", "b"))

    def test_nobody_known_is_nobody(self):
        self.assertFalse(ground(self.record, self.who, self.head["rink"], 10**6).any())
        self.assertIsNone(pressure(self.record, self.who, 1, 10**6).value)
