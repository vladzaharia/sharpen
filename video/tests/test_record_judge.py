"""What may be judged and what may be shown."""

import copy
import json
import unittest
from itertools import accumulate, pairwise

import record_made_up
from vision.record.judge import Present, open_record


def nonsense(parts):
    """Every filled-in place moved, every filled-in value made up."""
    parts = copy.deepcopy(parts)
    for n, rows in parts["places"].items():
        for row, move in zip(rows, parts["movement"][n], strict=True):
            for k in "xy":
                line = list(accumulate(row[k]))
                line = [
                    (i * 37) % 800 if how == "f" else at
                    for i, (how, at) in enumerate(zip(row["how"], line, strict=True))
                ]
                row[k] = [line[0], *(b - a for a, b in pairwise(line))]
            for i, how in enumerate(row["how"]):
                if how == "f":
                    row["off"][i] = 1
                    for k, value in (
                        ("speed", 399),
                        ("speedOff", 1),
                        ("accel", 5),
                        ("accelOff", 1),
                    ):
                        move[k][i] = value
    return parts


class JudgeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.head, cls.parts = record_made_up.made_up()
        cls.record = open_record(cls.head, cls.parts)

    def test_the_answers_of_both_languages(self):
        committed = json.loads((record_made_up.FOLDER / "answers.json").read_text())
        self.assertEqual(
            json.loads(json.dumps(record_made_up.answers(self.head, self.parts))), committed
        )

    def test_a_gap_of_0_8_counts_for_others_and_1_0_for_nobody(self):
        for at in (10.2, 20.4):
            self.assertIsNone(self.record.judge(1, at, "him"))
            self.assertIsNotNone(self.record.judge(1, at, "other"))
            self.assertIsNotNone(self.record.movement(1, at))
            self.assertEqual(self.record.show(1, at).as_, "worked")
        for at in (30.5, 41.5):
            self.assertIsNone(self.record.judge(1, at, "him"))
            self.assertIsNone(self.record.judge(1, at, "other"))
            self.assertIsNone(self.record.movement(1, at))
            self.assertEqual(self.record.show(1, at).as_, "hollow")
        self.assertIsNotNone(self.record.judge(1, 10, "him"))
        self.assertEqual(self.record.show(1, 10).as_, "seen")

    def test_nobody_vanishes_in_open_ice(self):
        last = self.record.show(8, 25)
        later = self.record.show(8, 26)
        self.assertEqual((later.x, later.y, later.as_), (last.x, last.y, "hollow"))
        self.assertAlmostEqual(later.off, last.off + 7.5)
        self.assertIsNone(self.record.show(8, 26.1))
        self.assertIsNone(self.record.judge(8, 25.5, "other"))

    def test_over_the_minutes_end(self):
        self.assertEqual(self.record.show(11, 60.5).as_, "hollow")
        self.assertIn(11, self.record.present(60.5).ids)
        self.assertNotIn(11, self.record.present(60.9).ids)
        self.assertIsNotNone(self.record.judge(1, 60, "him"))
        # Only the second minute was read.
        late = open_record(self.head, {"places": {1: self.parts["places"][1]}})
        self.assertEqual(late.judge(1, 60, "him"), self.record.judge(1, 60, "him"))
        self.assertIsNone(late.show(1, 59))
        self.assertIsNone(late.movement(1, 60))

    def test_nonsense_in_what_was_filled_in_changes_no_judgment(self):
        other = open_record(self.head, nonsense(self.parts))
        moved = 0
        for moment in range(701):
            at = moment / 10
            self.assertEqual(other.present(at), self.record.present(at))
            for skater in record_made_up.SKATERS:
                id = skater[0]
                for as_ in ("him", "other"):
                    self.assertEqual(other.judge(id, at, as_), self.record.judge(id, at, as_))
                self.assertEqual(other.movement(id, at), self.record.movement(id, at))
                moved += other.show(id, at) != self.record.show(id, at)
        self.assertGreater(moved, 30)

    def test_outside_the_game(self):
        for at in (-0.01, 119.96, 5000, float("nan"), float("inf")):
            self.assertEqual(self.record.present(at), Present([], 0))
            self.assertIsNone(self.record.show(1, at))

    def test_what_does_not_belong_is_refused(self):
        places, movement = self.parts["places"], self.parts["movement"]
        for parts in (
            {"joins": {0: []}},
            {"places": {2: []}},
            {"places": {"0": []}},
            {"places": {0: [{}]}},
            {"movement": movement},
            {"places": {0: places[0], 1: []}, "movement": movement},
        ):
            with self.subTest(list(parts)), self.assertRaises(ValueError):
                open_record(self.head, parts)
        # A reader may be given fewer paths.
        open_record(self.head, {"places": places, "movement": {0: movement[0][:2]}})


if __name__ == "__main__":
    unittest.main()
