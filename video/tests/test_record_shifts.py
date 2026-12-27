"""Whole shifts on drawn skaters: no film, every truth known."""

import io
import math
import random
import unittest
from contextlib import redirect_stderr
from functools import partial
from itertools import pairwise
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import record_made_up
from vision.record import shifts as solver
from vision.record.carry import HIM, carry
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
                        "id": id,
                        "from": a - n * MINUTE,
                        "how": "s" * len(some),
                        "x": record_made_up.steps(x),
                        "y": record_made_up.steps(y),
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
            looks.append((m / 10, record_made_up.map_spots(spots)))
        return looks, places, paths

    def solve(self, closed=(), broken=(0, 0)):
        looks, places, paths = self.record()
        looks = [q for q in looks if not broken[0] <= round(q[0] * 10) < broken[1]]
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
            ends = [
                door,
                *((dice.uniform(15, 185), dice.uniform(10, 78)) for _ in range(5)),
                door,
            ]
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
                self.assertLessEqual(math.dist(a, b), 3.35)
        for m in range(0, drawn.minutes * MINUTE, 3):
            here = [
                (s["side"], said.of(s["id"], m / 10).number)
                for s in made
                if s["on"] <= m <= s["off"]
            ]
            here = [k for k in here if k[1] is not None]
            self.assertEqual(len(set(here)), len(here), f"a number twice at {m / 10} s")

    def sure_numbers(self, drawn):
        """The number called sure at every moment of every path."""
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        out = {}
        for shift in made:
            for path, first, last in shift["parts"]:
                for m in range(first, last + 1):
                    told = said.of(shift["id"], m / 10)
                    if told.number is not None and told.sure >= HIM:
                        out[path, m] = told.number
        return out

    def test_readings_a_hair_surer_or_less_sure_change_no_sure_number(self):
        for seed in (3, 4):
            drawn, _ = game(seed, 3)
            before = self.sure_numbers(drawn)
            self.assertGreater(len(before), 1000)
            dice = random.Random(seed)
            drawn.reads = {
                id: [(at, n, sure + dice.uniform(-1e-4, 1e-4)) for at, n, sure in reads]
                for id, reads in drawn.reads.items()
            }
            after = self.sure_numbers(drawn)
            self.assertEqual([k for k in before.keys() & after if before[k] != after[k]], [])
            self.assertLess(len(before.keys() ^ after.keys()), 0.01 * len(before))

    def test_a_true_tie_is_never_sure(self):
        """Two in their mirrored ways meet unseen, and both ways on are as good."""
        for seed in range(1, 9):
            drawn = Drawn()
            for id, y, number in ((1, 30, 17), (2, 54, 9)):
                reads = [(range(m, m + 20, 2), number) for m in (20, 60)]
                drawn.path(id, "a", 0, line((40, y), (98, 42 + (y - 42) / 12), 100), reads)
                drawn.path(id + 2, "a", 112, line((106, 42 - (y - 42) / 12), (160, y), 100))
            looks, places, paths = drawn.record()
            with patch.object(solver, "solve", partial(solver.solve, seed=seed)):
                made, rows = solver.shifts(looks, places, paths, drawn.reads, LENGTH, WIDTH)
            said = carry(None, made, rows)
            for shift in made:
                for path, first, last in shift["parts"]:
                    if path > 2:
                        told = said.of(shift["id"], (first + last) / 20)
                        self.assertLess(told.sure or 0, HIM, (seed, path, told))

    def test_a_film_too_long_for_the_limit_is_cut_short_and_nothing_in_it_is_sure(self):
        drawn, _ = game(3, 2)
        moves, move = [], solver._Net._move

        def count(*given):
            moves.append(1)
            return move(*given)

        with patch.object(solver._Net, "_move", count):
            with redirect_stderr(io.StringIO()) as log:
                self.assertTrue(self.sure_numbers(drawn))
            self.assertEqual(log.getvalue(), "")
            free = len(moves)
            moves.clear()
            with patch.object(solver, "_LIMIT", free // 4), redirect_stderr(log):
                self.assertEqual(self.sure_numbers(drawn), {})
            self.assertEqual(log.getvalue(), "record_shifts_hurried\n")
        self.assertLessEqual(len(moves), free // 4)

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
        # Farther from the reading, over two breaks, it is no surer, and one look never judges.
        self.assertGreaterEqual(said.of(1, 25).sure, said.of(1, 3).sure)
        self.assertEqual(said.of(1, 25).sure, HIM - 1)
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
        for path in (1, 2):  # Where they trade, nobody is judged.
            [end] = [b for s in made for p, a, b in s["parts"] if p == path and a == 0]
            for m in range(end - 8, end + 10):
                self.assertLess(said.at(path, m / 10).sure or 0, HIM)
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
        drawn.path(1, "a", 0, line((60, 0), (150, 60), 250), [*good, (range(130, 138, 2), 19, 0.6)])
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
                    whole, right = (
                        whole + sum(long.values()),
                        right + max(long.values()),
                    )
                self.assertGreater(right / whole, 0.9)

    def test_a_number_is_carried_from_one_sure_look_and_not_from_a_poor_one(self):
        """How sure the readings must be is ENOUGH, for one look or for several together."""
        way = line((60, 0), (150, 60), 200)
        for reads, carried in (
            ([(range(50, 51), 17, 0.97)], True),
            ([(range(50, 51), 17, 0.7)], False),
            ([(range(50, 51), 17, 0.7), (range(120, 121), 17, 0.7)], True),
            (
                [(range(50, 51), 17, 0.7), (range(52, 53), 17, 0.7)],
                False,
            ),  # One picture.
        ):
            with self.subTest(reads):
                drawn = Drawn()
                # Seen well elsewhere, so the number is known on this side.
                drawn.path(
                    1,
                    "a",
                    300,
                    line((60, 0), (150, 60), 200),
                    [(range(350, 400, 2), 17)],
                )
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

    def test_nobody_is_judged_close_to_a_change_of_number(self):
        """Nine, and two tenths later seventeen, on one path."""
        drawn = Drawn()
        way = line((60, 0), (150, 60), 250)
        drawn.path(1, "a", 0, way, [(range(20, 80, 2), 9), (range(80, 200, 2), 17)])
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        for m in range(250):
            one = said.at(1, m / 10)
            if one.number is not None and (one.sure or 0) >= HIM:
                self.assertEqual(one.number, 9 if m < 80 else 17)
                self.assertGreater(abs(m - 79.5), 9)

    def test_two_who_trade_unseen_are_not_judged_in_between(self):
        """Nine feet apart, so their boxes never met."""
        drawn = Drawn()
        one, two = line((60, 30), (150, 30), 300), line((60, 39), (150, 39), 300)
        drawn.path(1, "a", 0, one, [(range(10, 40, 2), 9), (range(260, 290, 2), 17)])
        drawn.path(2, "a", 0, two, [(range(10, 40, 2), 17), (range(260, 290, 2), 9)])
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        for path in (1, 2):
            for m in range(39, 260):
                self.assertLess(said.at(path, m / 10).sure or 0, HIM)

    def test_a_break_in_the_film_ends_every_shift(self):
        """Ten skate on after a cut, and nobody reads a number again."""
        for gap, broken, kept in (
            (20, (200, 220), False),  # Two seconds without a look.
            (20, (0, 0), False),  # Looks with nobody in them.
            (0, (0, 0), True),  # At once, and one path goes on over the cut.
        ):
            with self.subTest(gap=gap, broken=broken):
                drawn, after = Drawn(), []
                for k in range(10):
                    y, side = 10 + 7 * k, "ab"[k % 2]
                    there, on = line((40, y), (100, y), 200), line((101, y), (160, y), 200)
                    read = [(range(50, 90, 4), 11 + k)]
                    if kept and not k:
                        drawn.path(1, side, 0, there + on, read)
                        after.append(1)
                    else:
                        drawn.path(k + 1, side, 0, there, read)
                        drawn.path(k + 11, side, 200 + gap, on)
                        after.append(k + 11)
                made, rows = drawn.solve(broken=broken)
                said = carry(None, made, rows)
                self.assertEqual([s for s in made if s["on"] < 200 + gap <= s["off"]], [])
                self.assertEqual({said.at(k, 30).number for k in after}, {None})
                self.assertEqual({said.at(k, 15).number for k in range(1, 11)}, set(range(11, 21)))

    def test_a_break_is_a_while_without_a_look_or_few_who_go_on(self):
        five = range(1, 6)
        for looks, broken in (
            ([(0, five), (0.6, five)], []),
            ([(0, five), (0.7, five)], [(0, 7)]),
            ([(0, five), (0.2, [1, 2, 3, 8, 9])], []),
            ([(0, five), (0.2, [1, 6, 7, 8, 9])], [(0, 2)]),
            ([(0, range(1, 5)), (0.2, [1, 2, 8, 9])], [(0, 2)]),  # Exactly half go on.
            ([(0, five), (1, []), (1.2, five)], [(0, 10)]),  # Nobody to compare with.
            ([(0, five), (0.2, []), (0.4, range(6, 11))], [(0, 4)]),
            ([(0, five), (0.4, []), (0.8, five)], []),
        ):
            with self.subTest(looks=looks):
                made = [(at, [[k, 0, 0, 1, 1] for k in ids]) for at, ids in looks]
                self.assertEqual(solver.breaks(made), broken)

    def test_one_look_alone_never_judges(self):
        """All the readings of one look may be wrong alike, however many they are."""
        way = line((60, 0), (150, 60), 250)
        for reads in (
            [(range(100, 101), 17, 0.99)],
            [(range(100, 103, 2), 17, 0.99)],  # One picture.
            [(range(100, 121, 3), 17, 0.99)],
            # A pause of two seconds does not part a look in two.
            [(range(50, 57, 3), 17, 0.99), (range(76, 83, 3), 17, 0.99)],
            # A glance later does not make a second look of one, however sure.
            [(range(50, 57, 3), 17, 0.99), (range(150, 151), 17, 0.99)],
            # Nor do two readings of which one is poor.
            [
                (range(50, 57, 3), 17, 0.99),
                (range(150, 151), 17, 0.6),
                (range(153, 154), 17, 0.3),
            ],
            # Nor do two stray readings in a look that shows another number.
            [
                (range(50, 71, 3), 17, 0.99),
                (range(150, 157, 3), 71, 0.8),
                (range(159, 163, 3), 17, 0.55),
            ],
        ):
            with self.subTest(reads):
                drawn = Drawn()
                drawn.path(1, "a", 0, way, reads)
                made, rows = drawn.solve()
                said = carry(None, made, rows)
                self.assertEqual(said.whole(1), 17)
                self.assertLess(max(said.at(1, m / 10).sure for m in range(250)), HIM)
                self.assertLess(max(r.sure for r in rows), HIM)
        # Two looks do, and the longer one is still only one of them.
        drawn = Drawn()
        drawn.path(1, "a", 0, way, [(range(50, 71, 3), 17, 0.99), (range(150, 154, 3), 17, 0.5)])
        made, rows = drawn.solve()
        self.assertIn(carry(None, made, rows).at(1, 6).sure, range(HIM, 99))

    def test_a_look_split_by_a_break_of_its_path_counts_once(self):
        way = line((60, 0), (150, 60), 200)
        for split in (False, True):
            with self.subTest(split=split):
                drawn = Drawn()
                if split:
                    drawn.path(1, "a", 0, way[:101], [(range(100, 101), 17, 0.7)])
                    drawn.path(2, "a", 101, way[101:], [(range(102, 103), 17, 0.7)])
                else:
                    drawn.path(1, "a", 0, way, [(range(100, 103, 2), 17, 0.7)])
                # Seen well elsewhere, so the number is known on this side.
                drawn.path(3, "a", 300, way, [(range(350, 400, 2), 17)])
                made, rows = drawn.solve()
                self.assertEqual(len(made), 2)
                self.assertIsNone(carry(None, made, rows).whole(1))

    def test_a_whole_look_outweighs_a_number_that_was_read_more_often(self):
        drawn = Drawn()
        often = [(range(m, m + 20, 2), 9) for m in (50, 150, 450, 550)]
        drawn.path(1, "a", 0, line((20, 20), (170, 20), 600), often)
        drawn.path(2, "a", 200, line((20, 70), (170, 70), 200), [(range(300, 310, 2), 17)])
        made, rows = drawn.solve()
        self.assertEqual(carry(None, made, rows).whole(2), 17)

    def test_nobody_is_led_on_into_film_that_was_not_seen(self):
        """The search ran out of time with one out in open ice."""
        drawn = Drawn()
        drawn.path(1, "a", 30, line((60, 0), (60, 60), 40) + line((60, 60), (110, 60), 199))
        looks, places, paths = drawn.record()
        looks = [(at, spots if at < 27 else None) for at, spots in looks]
        made, _ = solver.shifts(looks, places, paths, {}, LENGTH, WIDTH)
        self.assertEqual([(s["on"], s["off"]) for s in made], [(30, 268)])

    def test_a_look_seldom_shows_another_number_than_the_skater_wears(self):
        """One goes off at the door and another comes on: not one skater, read wrong once."""
        drawn = Drawn()
        drawn.path(1, "a", 0, line((100, 40), (60, 1), 200), [(range(50, 56, 2), 17)])
        drawn.path(2, "a", 201, line((60, 1), (100, 40), 200), [(range(300, 306, 2), 11)])
        made, rows = drawn.solve()
        self.assertEqual(len(made), 2)
        self.assertEqual([(r.path, r.number) for r in rows], [(1, 17), (2, 11)])

    def test_a_reading_beyond_a_weak_join_says_less(self):
        def piece(on, a, b, reads):
            x, y = np.linspace(a, b, 60), np.full(60, 20.0)
            return solver.Piece(0, on, on + 59, x, y, "s" * 60, [(m, 17, 0.99) for m in reads])

        some = [piece(0, 60, 90, [10, 55]), piece(60, 91, 120, [100])]
        sure = []
        for held in (0.995, 0.3):
            one = solver._Drawn("a", 17, some, [0.6, 0.6], [1.0, held])
            one.draw(LENGTH, WIDTH)
            sure.append(one.sure()[57])
        self.assertGreater(sure[0], sure[1])

    def test_everybody_changing_at_once_is_a_break(self):
        at = [
            (m / 5, [[k + (10 if m >= 50 else 0), 0, 0, 1, 1] for k in range(1, 6)])
            for m in range(99)
        ]
        self.assertEqual(solver.breaks(at), [(98, 100)])
        self.assertEqual(solver.breaks(at[:50]), [])

    def test_a_short_piece_between_two_jumps_is_not_used_twice(self):
        def piece(on, a, b, moments):
            x, y = np.linspace(a, b, moments), np.full(moments, 20.0)
            return solver.Piece(0, on, on + moments - 1, x, y, "s" * moments, [])

        for size in range(3, 12):
            some = [piece(0, 60, 90, 40), piece(40, 100, 103, size), piece(40 + size, 113, 150, 40)]
            for part in solver._whole([0, 1, 2], some, LENGTH, WIDTH):
                own = [some[k] for k in part]
                one = solver._Drawn("a", None, own, [0.9] * len(own), [1.0] * len(own))
                one.draw(LENGTH, WIDTH)
                way = [one.way[m][:2] for m in sorted(one.way)]
                self.assertLessEqual(max(math.dist(a, b) for a, b in pairwise(way)), 3.35)

    def test_more_than_six_of_a_side_are_not_all_judged(self):
        drawn = Drawn()
        for k in range(8):
            y = 5 + 10 * k
            looks = [(range(50, 90, 4), 11 + k), (range(200, 250, 4), 11 + k)]
            drawn.path(k + 1, "a", 0, line((60, y), (120, y), 300), looks)
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        for m in range(0, 300, 10):
            sure = [said.at(k, m / 10).sure or 0 for k in range(1, 9)]
            self.assertEqual(sum(v >= HIM for v in sure), 6)

    def test_one_poor_reading_is_not_sure(self):
        drawn = Drawn()
        way = line((60, 0), (150, 60), 250)
        drawn.path(1, "a", 0, way, [(range(100, 101), 17, 0.8)])
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        self.assertEqual(said.whole(1), 17)
        self.assertLess(max(said.at(1, m / 10).sure for m in range(250)), HIM)

    def test_a_poor_second_number_does_not_stop_the_first(self):
        drawn = Drawn()
        way = line((60, 0), (150, 60), 250)
        good = [(range(10, 60, 4), 9), (range(180, 230, 4), 9)]
        drawn.path(1, "a", 0, way, [*good, (range(110, 118, 2), 72, 0.5)])
        made, rows = drawn.solve()
        self.assertEqual(carry(None, made, rows).whole(1), 9)

    def test_one_look_at_another_number_does_not_stop_a_number_read_again_and_again(self):
        """Three looks at nine, and between them one as sure that is all 72."""
        drawn = Drawn()
        way = line((60, 0), (150, 60), 300)
        good = [(range(m, m + 20, 2), 9) for m in (10, 60, 230)]
        drawn.path(1, "a", 0, way, [*good, (range(140, 160, 2), 72)])
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        self.assertEqual((said.whole(1), len(made)), (9, 1))
        for m in range(80, 230):  # Somebody else may be there all the same.
            self.assertLess(said.at(1, m / 10).sure, HIM)

    def test_who_was_read_as_another_number_is_doubted_until_read_again(self):
        way = line((60, 0), (150, 60), 300) + line((150, 60), (60, 0), 300)
        nine = [(range(m, m + 20, 2), 9) for m in (10, 80)]
        for reads, doubted in (
            ([*nine, (range(200, 230, 2), 72)], range(195, 600)),
            ([*nine, (range(200, 230, 2), 72), (range(400, 420, 2), 9)], range(195, 399)),
            (
                [(range(200, 230, 2), 72), *((range(m, m + 20, 2), 9) for m in (400, 500))],
                range(399),
            ),
        ):
            drawn = Drawn()
            drawn.path(1, "a", 0, way, reads)
            made, rows = drawn.solve()
            said = carry(None, made, rows)
            self.assertEqual((said.whole(1), len(made)), (9, 1))
            self.assertLess(max(said.at(1, m / 10).sure or 0 for m in doubted), HIM)
            self.assertGreaterEqual(max(said.at(1, m / 10).sure or 0 for m in range(600)), HIM)

    def test_a_number_is_read_only_where_it_was_read(self):
        """Between two looks at nine is one at 72: it is not told as a nine that was read."""
        drawn = Drawn()
        good = [(range(m, m + 20, 2), 9) for m in (10, 60, 230)]
        way = line((60, 0), (150, 60), 300)
        drawn.path(1, "a", 0, way, [*good, (range(140, 160, 2), 72)])
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        self.assertEqual([(r.first, r.last) for r in rows], [(10, 76), (230, 246)])
        self.assertEqual((said.at(1, 15).number, said.at(1, 15).read), (9, False))

    def two_on_one_path(self):
        """Two looks at each of two numbers in open ice, where nobody else is near."""
        drawn = Drawn()
        way = line((100, 42), (150, 50), 300) + line((150, 50), (100, 45), 300)
        some = ((10, 9), (70, 9), (500, 17), (560, 17))
        drawn.path(1, "a", 0, way, [(range(m, m + 20, 2), n) for m, n in some])
        return drawn

    def test_a_shift_of_two_numbers_read_again_and_again_is_cut(self):
        drawn = self.two_on_one_path()
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        self.assertEqual([said.whole(s["id"]) for s in made], [9, 17])
        self.assert_hard_rules(drawn, made, rows)

    def test_nobody_is_led_to_the_door_from_a_cut(self):
        """The path runs on: a way to the door beside it would be one skater too many."""
        drawn = self.two_on_one_path()
        for k, (a, b) in enumerate((((60, 0), (60, 30)), ((60, 30), (60, 0))), 2):
            drawn.path(k, "a", 200 * k - 350, line(a, b, 60))  # The door of this side.
        made, _ = drawn.solve()
        one, two = (s for s in made if s["parts"][0][0] == 1)
        self.assertEqual(one["off"] + 1, two["on"])

    def test_a_shift_is_not_cut_where_one_side_has_no_number_of_its_own(self):
        """Looks that agree on nobody take no stretch from the player it was read on."""
        self.assertEqual(self.parted([9, 9], [17, 17]), [[0], [1]])
        self.assertEqual(self.parted([9, 9], [23, 31, 45, 52, 64]), [[0, 1]])

    def parted(self, *looks):
        """A chain of two pieces, with the number of every look at them."""
        flat = np.zeros(400)
        pieces = [
            solver.Piece(0, on, on + 399, flat, flat, "s" * 400, reads)
            for on, some in zip((0, 400), looks, strict=True)
            for reads in [
                [(on + 50 * k + m, n, SURE) for k, n in enumerate(some) for m in range(0, 20, 2)]
            ]
        ]
        row = solver.Row(
            [("a", 9), ("a", 17), ("a", None)], np.log([0.45, 0.45, 0.1]), {"a": {9, 17}}
        )
        net = solver._Net.__new__(solver._Net)
        net.row, net.pieces = row, pieces
        net.raw = np.array([solver._of_reads(p.reads, False, row) for p in pieces])
        return net.parted([0, 1])

    def test_a_number_read_where_its_path_has_no_place_is_no_trouble(self):
        for reads in (
            [(range(120, 140, 2), 7), (range(210, 230, 2), 9)],  # After its last place.
            [(range(70, 90, 2), 7), (range(150, 170, 2), 9)],  # Before its first.
        ):
            drawn = Drawn()
            drawn.path(1, "a", 100, line((60, 20), (90, 40), 100), reads)
            drawn.path(2, "b", 0, line((100, 60), (140, 60), 400))
            made, _ = drawn.solve()
            self.assertEqual({p[0] for s in made for p in s["parts"]}, {1, 2})

    def named(self, *stretches):
        """Chains with their numbers: the first player, and one of stretches, moments and reads."""
        pieces = [
            solver.Piece(
                min(k, 1),
                on,
                off,
                np.full(off - on + 1, 50.0),
                np.full(off - on + 1, 40.0),
                "s" * (off - on + 1),
                [(m, 9, SURE) for m in reads],
            )
            for k, (on, off, reads) in enumerate(stretches)
        ]
        walks = [solver.Walk(k, 0, np.zeros(1), np.zeros(1), "s", side="a") for k in (0, 1)]
        row = solver.Row([("a", 9), ("a", None)], np.zeros(2), {"a": {9}, "b": set(), None: {9}})
        raw = np.array([solver._of_reads(p.reads, False, row) for p in pieces])
        net = SimpleNamespace(row=row, pieces=pieces, raw=raw)
        who = np.array([[1.0, 0], *[[0.1, 0]] * (len(pieces) - 1)])
        chains = [[0], list(range(1, len(pieces)))]
        parts, names, _ = solver._names(chains, net, walks, who)
        return parts, [number for (_, number), _ in names]

    def test_who_has_a_number_after_another_one_had_it_is_cut_there(self):
        """Lost beside the boards, the second path begins with a stretch of somebody else."""
        first, lost = (0, 99, range(0, 90, 2)), (50, 149, ())
        twice = [*range(155, 175, 2), *range(220, 240, 2)]
        self.assertEqual(
            self.named(first, lost, (150, 249, twice)), ([[0], [1], [2]], [9, None, 9])
        )
        # One look is enough for a whole shift, not for a stretch of one.
        once = (150, 249, twice[:10])
        self.assertEqual(self.named(first, lost, once), ([[0], [1, 2]], [9, None]))
        self.assertEqual(self.named((0, 49, range(0, 40, 2)), lost, once), ([[0], [1, 2]], [9, 9]))

    def test_nobody_keeps_a_number_over_a_gap_in_which_another_has_it(self):
        twice = [*range(5, 25, 2), *range(65, 85, 2)]
        before, after = (100, 199, [100 + m for m in twice]), (400, 499, [400 + m for m in twice])
        parts, numbers = self.named((220, 380, range(230, 370, 2)), before, after)
        self.assertEqual((parts, numbers), ([[0], [1], [2]], [9, 9, 9]))

    def test_a_shift_has_one_color_where_a_path_of_it_has_none(self):
        spots = [
            (k, [path, 0, 0, 30, 60, *[None] * 3, color, *[None] * 6])
            for k, path, color in ((0, 1, 11), (20, 2, 0))
        ]
        looks = [(at, [spot]) for at, spot in spots]
        made = [{"id": 1, "parts": [[1, 0, 90], [2, 200, 290]]}]
        reads = {
            1: [(m / 10, 9, SURE) for m in range(10, 40, 2)],
            2: [(m / 10, 9, SURE) for m in range(210, 240, 2)],
        }
        rows = solver._rows(made, [9], reads, looks)
        self.assertEqual([(r.path, r.color) for r in rows], [(1, 11), (2, 11)])

    def test_the_color_is_that_of_the_shift_not_of_the_rest_of_its_paths(self):
        """Its last moments lie on a long path that goes on with somebody of the other side."""
        looks = [
            (m / 10, [[path, 0, 0, 30, 60, *[None] * 3, color, *[None] * 6]])
            for path, color, moments in ((1, 11, range(0, 90, 2)), (2, 14, range(110, 900, 2)))
            for m in moments
        ]
        made = [{"id": 1, "parts": [[1, 0, 90], [2, 100, 112]]}]
        rows = solver._rows(made, [9], {1: [(m / 10, 9, SURE) for m in range(10, 40, 2)]}, looks)
        self.assertEqual([(r.path, r.color) for r in rows], [(1, 11)])

    def test_another_number_is_weighed_once_however_often_it_was_read(self):
        """A goalie is on all game: weighing it at every look grows with the square of them."""
        made = [{"id": 1, "parts": [[1, 0, 20000]]}]
        reads = [
            (m / 10, 72 if k % 4 == 0 else 9, SURE)
            for k in range(200)
            for m in range(100 * k, 100 * k + 20, 2)
        ]
        with patch.object(solver, "_over", wraps=solver._over) as over:
            solver._rows(made, [9], {1: reads}, [])
        self.assertEqual(over.call_count, 1)

    def test_a_path_goes_on_with_its_own_side(self):
        """Two are lost side by side, and each is found nearer to where the other one was."""
        drawn = Drawn()
        drawn.path(1, "a", 0, line((60, 0), (100, 40), 100), [(range(20, 60, 4), 9)])
        drawn.path(2, "b", 0, line((60, 80), (100, 46), 100), [(range(20, 60, 4), 17)])
        drawn.path(3, "b", 106, line((103, 42), (140, 0), 100))
        drawn.path(4, "a", 106, line((103, 45), (140, 80), 100))
        made, rows = drawn.solve()
        said = carry(None, made, rows)
        self.assertEqual((said.at(3, 15).number, said.at(4, 15).number), (17, 9))

    def test_one_number_is_never_on_two_at_once(self):
        drawn = Drawn()
        for k, y in enumerate((20, 60), 1):
            drawn.path(k, "a", 0, line((60, y), (150, y), 200), [(range(20, 80, 4), 9)])
        made, rows = drawn.solve()
        self.assert_hard_rules(drawn, made, rows)
        said = carry(None, made, rows)
        self.assertEqual(sum(said.at(k, 5).number == 9 for k in (1, 2)), 1)
        self.assertEqual(len({r.path for r in rows}), 1)  # The solver itself gives it to one.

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
        # What the tracker adds to a box: the joins, the number, its quality and the color.
        for tail, told in (
            ([0, 0, 17, 0, 7], [(1, 17, 7)]),
            ([0, 0, -1, 0, 7], []),  # No number read.
            ([0, 0, 17, 0], [(1, 17, None)]),  # No color.
            ([], []),  # A row of 12 on the map tells neither.
        ):
            worn = [
                (
                    at,
                    record_made_up.map_spots(
                        [[1, s[1] - 15, s[2] - 60, 30, 60, *tail] for s in spots]
                    ),
                )
                for at, spots in looks
            ]
            made, rows = solver.shifts(worn, places, paths, {}, LENGTH, WIDTH)
            self.assertEqual([(r.path, r.number, r.color) for r in rows], told, tail)
            self.assertEqual(len(made), 1)

    def test_boxes_of_two_sizes_meet_where_they_lie_over_each_other(self):
        # One small box inside a large one, and one beside it.
        for x, met in ((110, True), (160, False)):
            spots = record_made_up.map_spots([[1, 100, 100, 60, 200], [2, x, 110, 30, 40]])
            self.assertEqual(bool(solver.meetings([(0.0, spots)], {1, 2})), met, x)


if __name__ == "__main__":
    unittest.main()
