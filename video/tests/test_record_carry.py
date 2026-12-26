"""Numbers on whole shifts: who may have one, and who may not."""

import json
import unittest

import record_made_up
from vision.record.carry import HIM, NumberRow, carry, check_rows
from vision.record.judge import open_record

NOBODY = (None, None, None, False, ())


class CarryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        head, parts = record_made_up.made_up()
        cls.head, cls.parts = head, parts
        cls.record, cls.shifts = open_record(head, parts), parts["shifts"][0]
        cls.said = carry(cls.record, cls.shifts, record_made_up.NUMBERS)

    def test_the_answers_of_both_languages(self):
        made = record_made_up.files()
        for name in ("carried.json", "disputed.json"):
            committed = json.loads((record_made_up.FOLDER / name).read_text())
            self.assertEqual(json.loads(json.dumps(made[name])), committed)

    def test_nine_becomes_seventeen(self):
        """At a known moment, on one path. The time between the readings is nobody's."""
        nine, seventeen = (r for r in record_made_up.NUMBERS if r.path == 1)
        for m in range(50, 691):
            said = self.said.of(1, m / 10)
            self.assertIn(said.number, (9 if m < record_made_up.CHANGE else 17, None))
            if nine.last < m < seventeen.first:
                self.assertEqual(said[1:], (*NOBODY[:4], (9, 17)))
                self.assertIsNone(self.said.himself(1, m / 10))
        self.assertEqual(self.said.of(1, 12).number, 9)
        self.assertEqual(self.said.of(1, 60).number, 17)

    def test_the_same_number_in_two_colors_is_two_people(self):
        said = carry(self.record, self.shifts, record_made_up.DISPUTED)
        self.assertIsNone(said.whole(1))
        self.assertEqual([said.of(1, at)[1:3] for at in (12, 60)], [(9, 1), (9, 6)])
        self.assertEqual(said.of(1, 30)[1:], (*NOBODY[:4], (9,)))
        self.assertIsNone(said.himself(1, 30))

    def test_few_sure_readings_beat_many_unsure_ones(self):
        said = carry(self.record, self.shifts, record_made_up.DISPUTED)
        self.assertEqual([said.whole(n) for n in (2, 8)], [None, 10])
        for m in range(351):
            self.assertEqual(said.of(8, m / 10).number, 10)
            self.assertEqual(said.of(2, m / 10)[1:], (*NOBODY[:4], (10,)))

    def test_a_number_is_carried_back_over_a_way_nobody_saw(self):
        for at in (0, 12, 26, 44):
            self.assertEqual(self.said.of(8, at).number, 22)
        self.assertEqual(self.said.show(8, 26).as_, "hollow")
        self.assertIsNone(self.said.himself(8, 26))

        self.assertEqual([self.said.whole(n) for n in (1, 2, 3, 4, 8)], [None, 10, None, None, 22])

    def test_too_few_readings_carry_nothing(self):
        self.assertEqual(self.said.of(3, 9.3), (3, 4, 6, 72, True, ()))
        self.assertEqual(self.said.of(3, 20)[1:], (*NOBODY[:4], (4,)))

    def test_no_number_reaches_a_forgotten_player(self):
        for m in range(100, 481):
            self.assertEqual(self.said.of(4, m / 10)[1:], NOBODY)
        shut = [*record_made_up.NUMBERS, NumberRow(8, None, None, 0, 0, 200, 210)]
        said = carry(self.record, self.shifts, shut)
        for m in range(461):
            self.assertEqual(said.of(8, m / 10)[1:], NOBODY)

    def test_a_number_stands_once_on_a_side(self):
        rows = [r for r in record_made_up.NUMBERS if r.path not in (8, 9)]
        said = carry(self.record, self.shifts, [*rows, NumberRow(9, 10, 1, 60, 94, 300, 330)])
        for m in range(700):
            at = m / 10
            here = [
                (s["side"], said.of(s["id"], at).number)
                for s in self.shifts
                if said.of(s["id"], at).number is not None
            ]
            self.assertEqual(len(set(here)), len(here))
        self.assertEqual(said.of(2, 10)[1:], (*NOBODY[:4], (10,)))

    def test_only_sure_and_seen_moments_are_judged(self):
        for m in range(700):
            for s in self.shifts:
                said, spot = self.said.of(s["id"], m / 10), self.said.himself(s["id"], m / 10)
                if spot is not None:
                    self.assertGreaterEqual(said.sure, HIM)
                    path = self.said.path(s["id"], m / 10)
                    self.assertEqual(spot, self.record.judge(path, m / 10, "him"))

    def test_two_stretches_of_a_path_never_share_a_moment(self):
        with self.assertRaises(ValueError):
            check_rows([NumberRow(1, 9, 1, 5, 80, 0, 10), NumberRow(1, 17, 1, 5, 80, 10, 20)])
        with self.assertRaises(ValueError):
            check_rows([NumberRow(1, 9, 1, 5, 80, 5, 4)])
