"""Whole shifts on drawn skaters: no film, every truth known."""

import math
import random
import unittest
from itertools import pairwise

import record_made_up
from vision.record import shifts as solver
from vision.record.carry import carry
from vision.record.form import MINUTE, check_parts

LENGTH, WIDTH = 200, 85
SURE = 0.9


class Drawn:
    """Paths as the follower would hand them in, a place every tenth of a second."""

    def __init__(self, minutes=1):
        self.minutes, self.ways, self.reads = minutes, {}, {}

    def path(self, id, side, first, places, reads=(), kind="skater"):
        """reads: moments, the number, and how sure the reader is where it is not SURE."""
        self.ways[id] = (side, first, list(places), kind)
        self.reads[id] = [
            (m / 10, n, *(sure or (SURE,))) for moments, n, *sure in reads for m in moments
        ]

    def record(self):
        places = [[] for _ in range(self.minutes)]
        paths = []
        for id, (side, first, way, kind) in self.ways.items():
            paths.append((id, kind, 95, side, 95, first, first + len(way) - 1))
            for n in range(self.minutes):
                a, b = max(first, n * MINUTE), min(first + len(way), (n + 1) * MINUTE)
                some = way[a - first : b - first] if a < b else []
                if not some:
                    continue
                x, y = ([round(p[k] * 10) for p in some] for k in (0, 1))
                places[n].append(
                    {
                        **{"id": id, "from": a - n * MINUTE, "how": "s" * len(some)},
                        **{"x": record_made_up.steps(x), "y": record_made_up.steps(y)},
                        "off": [15] * len(some),
                    }
                )
        looks = []
        for m in range(0, self.minutes * MINUTE, 2):
            spots = []
            for id, (_, first, way, _) in self.ways.items():
                if 0 <= m - first < len(way):
                    x, y = way[m - first]
                    spots.append([id, round(x * 10), round(y * 10), 30, 60])
            looks.append((m / 10, spots))
        return looks, places, paths

    def solve(self, closed=()):
        looks, places, paths = self.record()
        made, rows = solver.shifts(looks, places, paths, self.reads, LENGTH, WIDTH, closed)
        head = {
            "rink": {"length": LENGTH, "width": WIDTH},
            "parts": {k: {"files": 1} for k in ("paths", "shifts")},
        }
        head["parts"]["places"] = {"files": self.minutes}
        check_parts({"paths": {0: [list(p) for p in paths]}, "shifts": {0: made}}, head)
        return made, rows

    def places_of(self, shift):
        """Every place of a shift, moment after moment."""
        at = {}
        for path, first, last in shift["parts"]:
            _, start, way, _ = self.ways[path]
            at |= {m: way[m - start] for m in range(first, last + 1)}
        for way in shift["fill"]:
            x = y = 0
            for i, (u, v) in enumerate(zip(way["x"], way["y"], strict=True)):
                x, y = x + u, y + v
                at[way["from"] + i] = (x / 10, y / 10)
        return [at[m] for m in range(shift["on"], shift["off"] + 1)]


def line(a, b, moments):
    """From one place to another at one speed."""
    return [
        tuple(p + (q - p) * i / max(1, moments - 1) for p, q in zip(a, b, strict=True))
        for i in range(moments)
    ]


def game(seed, minutes=1):
    """Ten skaters who come and go at the near boards, their paths broken now and then.

    Numbers are read seldom and one look in seven is wrong.
    """
    dice, drawn, id = random.Random(seed), Drawn(minutes), 0
    truth = {}
    for k in range(10):
        side, number, start = "ab"[k % 2], 2 + 7 * k, 0
        while start < minutes * MINUTE - 100:
            long = dice.randint(250, 450)
            long = min(long, minutes * MINUTE - start)
            door = (60.0 if side == "a" else 140.0, 1.0)
            ends = [door, *((dice.uniform(15, 185), dice.uniform(10, 78)) for _ in range(5)), door]
            way = []
            for a, b in pairwise(ends):
                way += line(a, b, max(12, math.ceil(math.dist(a, b) / 2.2)))[:-1]
            way = way[:long]
            at = 0
            while at < len(way):
                size = dice.randint(60, 200)
                some = way[at : at + size]
                if len(some) < 10:
                    break
                id += 1
                reads = []
                for m in range(start + at, start + at + len(some) - 6, 40):
                    if dice.random() < 0.4:
                        said = number if dice.random() < 0.85 else dice.randint(1, 98)
                        reads.append((range(m, m + 12, 2), said))
                drawn.path(id, side, start + at, some, reads)
                truth[id] = (k, start)
                at += size + dice.randint(2, 12)
            start += len(way) + dice.randint(30, 200)
    return drawn, truth


class ShiftsTest(unittest.TestCase):
    def assert_hard_rules(self, drawn, made, rows):
        said = carry(None, made, rows)
        for shift in made:
            way = drawn.places_of(shift)
            for a, b in pairwise(way):
                self.assertLessEqual(math.dist(a, b), solver.STEP + 0.15)
        for m in range(0, drawn.minutes * MINUTE, 3):
            here = [
                (s["side"], said.of(s["id"], m / 10).number)
                for s in made
                if s["on"] <= m <= s["off"]
            ]
            here = [k for k in here if k[1] is not None]
            self.assertEqual(len(set(here)), len(here), f"a number twice at {m / 10} s")

    def test_a_number_read_once_goes_back_to_the_bench_and_on_to_it(self):
        """Lost twice in open ice, read only on the third path."""
        drawn = Drawn()
        drawn.path(1, "a", 30, line((60, 0), (60, 60), 40) + line((60, 60), (110, 60), 40))
        drawn.path(2, "a", 125, line((119, 60), (170, 60), 50) + line((170, 60), (170, 30), 30))
        drawn.path(3, "a", 220, line((165, 27), (60, 0), 90), [(range(240, 270, 2), 17)])
        made, rows = drawn.solve()
        self.assertEqual(len(made), 1)
        shift = made[0]
        self.assertEqual((shift["on"], shift["off"]), (30, 309))
        self.assertEqual([p[0] for p in shift["parts"]], [1, 2, 3])
        self.assertEqual([(r.path, r.number, r.reads) for r in rows], [(3, 17, 8)])
        said = carry(None, made, rows)
        for at in (3, 8, 11.5, 15, 20.3, 25, 30.9):
            self.assertEqual(said.of(1, at).number, 17)
        # Farther from the reading, over two breaks, it is less sure.
        self.assertGreater(said.of(1, 25).sure, said.of(1, 3).sure)
        self.assertLess(said.of(1, 25).sure, 100)
        self.assert_hard_rules(drawn, made, rows)

    def test_two_who_trade_their_paths_get_their_own_shift(self):
        """They meet, and each path goes on with the other one."""
        drawn = Drawn()
        west, east = (40, 40), (160, 42)
        one = line(west, (100, 41), 60) + line((100, 41), west, 60)
        two = line(east, (100, 42), 60) + line((100, 42), east, 60)
        # The truth: both skate straight on.
        drawn.path(1, "a", 0, one, [(range(4, 40, 2), 9), (range(80, 116, 2), 17)])
        drawn.path(2, "a", 0, two, [(range(4, 40, 2), 17), (range(80, 116, 2), 9)])
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        self.assertEqual(said.at(1, 2).number, 9)
        self.assertEqual(said.at(2, 10).number, 9)
        self.assertEqual(said.at(2, 2).number, 17)
        self.assertEqual(said.at(1, 10).number, 17)
        self.assertEqual({p for s in made for p, *_ in s["parts"]}, {1, 2})
        self.assertEqual(len(made), 2)
        self.assert_hard_rules(drawn, made, rows)

    def test_nine_becomes_seventeen_on_one_path(self):
        """At a known moment, and nobody met: one shift, two numbers, neither carried."""
        change, drawn = record_made_up.CHANGE, Drawn()
        way = line((60, 0), (150, 60), 250) + line((150, 60), (30, 30), 300)
        reads = [(range(60, 140, 2), 9), (range(420, 500, 2), 17)]
        drawn.path(1, "a", 0, way, reads)
        made, rows = drawn.solve()
        first, second = rows
        self.assertEqual((first.number, second.number), (9, 17))
        self.assertTrue(first.last < change < second.first)
        said = carry(None, made, rows)
        for m in range(len(way)):
            one = said.at(1, m / 10)
            self.assertIn(one.number, (None, 9 if m < change else 17))
            if first.last < m < second.first:
                self.assertEqual((one.number, one.sure, one.between), (None, None, (9, 17)))

    def test_no_number_reaches_or_crosses_a_closed_path(self):
        drawn = Drawn()
        reads = [(range(10, 60, 2), 9)]
        drawn.path(1, "a", 0, line((60, 0), (110, 50), 80), reads)
        drawn.path(2, "a", 85, line((113, 53), (150, 60), 80), [(range(90, 140, 2), 9)])
        drawn.path(3, "a", 170, line((152, 60), (60, 0), 110), [(range(180, 240, 2), 9)])
        made, rows = drawn.solve(closed=[2])
        self.assertNotIn(2, {r.path for r in rows})
        said = carry(None, made, rows)
        for m in range(85, 165):
            self.assertIsNone(said.at(2, m / 10).number)
        whole = {p for s in made for p, *_ in s["parts"] if any(q[0] == 2 for q in s["parts"])}
        self.assertFalse(whole & {r.path for r in rows})

    def test_a_step_nobody_can_skate_is_in_no_shift(self):
        drawn = Drawn()
        way = line((60, 0), (100, 40), 60) + line((115, 40), (150, 60), 60)
        drawn.path(1, "a", 0, way, [(range(10, 50, 2), 86), (range(70, 110, 2), 86)])
        made, rows = drawn.solve()
        self.assertTrue(made)
        self.assert_hard_rules(drawn, made, rows)

    def test_a_seldom_wrong_reading_takes_nobodys_number(self):
        """Two of one side, one look of one of them read as the other's number."""
        drawn = Drawn()
        good = [(range(m, m + 20, 2), 9) for m in (10, 90, 170)]
        drawn.path(1, "a", 0, line((60, 0), (150, 60), 250), [*good, (range(130, 138, 2), 19)])
        far = [(range(m, m + 20, 2), 19) for m in (20, 100, 180)]
        drawn.path(2, "a", 0, line((60, 80), (20, 30), 250), far)
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        for m in range(0, 250, 5):
            self.assertEqual(said.at(1, m / 10).number, 9)
            self.assertEqual(said.at(2, m / 10).number, 19)

    def test_what_nobody_can_be(self):
        """Hard rules on whole drawn games, and the same answer every time."""
        for seed in range(4):
            with self.subTest(seed):
                drawn, truth = game(seed)
                made, rows = drawn.solve()
                self.assert_hard_rules(drawn, made, rows)
                self.assertEqual((made, rows), drawn.solve())
                whole = right = 0
                for s in made:
                    long = {}
                    for path, a, b in s["parts"]:
                        long[truth[path]] = long.get(truth[path], 0) + b - a + 1
                    whole, right = whole + sum(long.values()), right + max(long.values())
                self.assertGreater(right / whole, 0.9)

    def test_a_number_is_carried_from_one_sure_look_and_not_from_a_poor_one(self):
        """How sure the readings must be is ENOUGH, for one look or for several together."""
        way = line((60, 0), (150, 60), 200)
        for reads, carried in (
            ([(range(50, 51), 17, 0.97)], True),
            ([(range(50, 51), 17, 0.7)], False),
            ([(range(50, 51), 17, 0.7), (range(120, 121), 17, 0.7)], True),
            ([(range(50, 51), 17, 0.7), (range(52, 53), 17, 0.7)], False),  # One picture.
        ):
            with self.subTest(reads):
                drawn = Drawn()
                # Seen well elsewhere, so the number is known on this side.
                drawn.path(1, "a", 300, line((60, 0), (150, 60), 200), [(range(350, 400, 2), 17)])
                drawn.path(2, "a", 0, way, reads)
                made, rows = drawn.solve()
                said = carry(None, made, rows)
                self.assertEqual(said.whole(1), 17 if carried else None)
                near = said.of(1, 5)
                self.assertTrue(near.sure is None or near.sure < 100)

    def test_a_sure_reading_outweighs_many_poor_ones(self):
        """Twelve poor readings of 77 and a few sure ones of 17, as the reader mixes them up."""
        drawn = Drawn()
        way = line((60, 0), (150, 60), 250)
        poor = [(range(20, 44, 2), 77, 0.2), (range(150, 160, 4), 17, 0.98)]
        drawn.path(1, "a", 0, way, [*poor, (range(200, 210, 4), 17, 0.98)])
        drawn.path(2, "a", 0, line((60, 80), (20, 30), 250), [(range(40, 90, 4), 77, 0.98)])
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        self.assertEqual({said.at(1, m / 10).number for m in range(250)}, {17})
        self.assertEqual({said.at(2, m / 10).number for m in range(250)}, {77})

    def test_a_number_on_an_unknown_side_is_read(self):
        drawn = Drawn()
        drawn.path(1, None, 0, line((60, 0), (150, 60), 250), [(range(20, 80, 4), 17, 0.97)])
        made, rows = drawn.solve()
        self.assertEqual(carry(None, made, rows).whole(1), 17)

    def test_nobody_on_the_ice(self):
        self.assertEqual(Drawn().solve(), ([], []))
        drawn = Drawn()
        drawn.path(1, None, 5, [(100, 40)])
        made, rows = drawn.solve()
        self.assertEqual((made, rows), ([], []))

    def test_an_old_replay_tells_only_the_number_of_a_path(self):
        drawn = Drawn()
        drawn.path(1, "a", 0, line((60, 0), (150, 60), 200))
        looks, places, paths = drawn.record()
        looks = [(at, [[*s, 0, 0, 17, None, 3] for s in spots]) for at, spots in looks]
        made, rows = solver.shifts(looks, places, paths, {}, LENGTH, WIDTH)
        self.assertEqual([(r.path, r.number, r.color) for r in rows], [(1, 17, 3)])
        self.assertEqual(len(made), 1)


if __name__ == "__main__":
    unittest.main()
