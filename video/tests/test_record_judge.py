"""What may be judged and what may be shown."""

import copy
import json
import unittest
from itertools import accumulate, pairwise

import record_made_up
from vision.record.form import MINUTE, RATE
from vision.record.judge import Present, calm, counts_as, open_record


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


def _puck(said):
    """A puck part from runs of (how, sure, moments), cut at gaps and at each minute's end."""
    out, run = {}, None
    every = (pair for how, sure, n in said for pair in [(how, sure)] * n)
    for m, (how, sure) in enumerate(every):
        n, i = divmod(m, MINUTE)
        minute = out.setdefault(n, {"runs": [], "who": [], "bends": []})
        if how == "-" or not i:
            run = None
        if how == "-":
            continue
        if run is None:
            run = {
                "from": i,
                "x": [500],
                "y": [400],
                "how": "",
                "sure": [],
                "speed": [],
                "free": [],
            }
            minute["runs"].append(run)
        else:
            run["x"].append(0)
            run["y"].append(0)
        run["how"] += how
        run["sure"].append(sure)
        run["speed"].append(None)
        run["free"].append(0)
    return out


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
            self.assertEqual(self.record.show(1, at).as_, "seen")  # Sure enough to be there.
        for at in (30.5, 41.5):
            self.assertIsNone(self.record.judge(1, at, "him"))
            self.assertIsNone(self.record.judge(1, at, "other"))
            self.assertIsNone(self.record.movement(1, at))
            # Unsure for less than a second is not shown as unsure.
            self.assertEqual(self.record.show(1, at).as_, "seen" if at < 40 else "hollow")
        self.assertIsNotNone(self.record.judge(1, 10, "him"))
        self.assertEqual(self.record.show(1, 10).as_, "seen")

    def test_there_holds_as_in_the_other_language(self):
        self.assertNotIn(False, calm("sw" * 300))
        self.assertEqual(calm("s" * 200 + "f" * 29 + "s" * 200).count(False), 29)
        self.assertNotIn(False, calm("s" * 10 + "fffff" + "s" * 10))
        self.assertNotIn(True, calm("f" * 12 + "sss" + "f" * 12))
        self.assertEqual(calm("ss--ff"), [True, True, None, None, False, False])
        sure = [s for s in (0.9, 0.76, 0.74, 0.8, 0.86) for _ in range(10)]
        self.assertEqual(calm("w" * 50, sure)[::10], [True, True, False, False, True])
        self.assertEqual(calm("ww", [0.55, 0.55], 0.5), [True, True])

    def test_the_puck_is_there_as_in_the_other_language(self):
        cases = json.loads((record_made_up.FOLDER / "puck-there.json").read_text())
        for case in cases:
            with self.subTest(case["name"]):
                expected = [as_ for as_, n in case["there"] for _ in range(n)]
                record = open_record(self.head, {"puck": _puck(case["puck"])})
                said = [record.puck(m / RATE) for m in range(len(expected))]
                self.assertEqual([one and one.as_ for one in said], expected)
        self.assertIsNone(open_record(self.head, {}).puck(0))

    def test_between_two_looks_in_a_row_is_seen(self):
        for at in (5, 5.1, 5.2):
            self.assertIsNotNone(self.record.judge(1, at, "him"))
            self.assertEqual(self.record.movement(1, at + 1).as_, "seen")
        self.assertEqual(self.record.movement(1, 10.2).as_, "worked")
        self.assertEqual(self.record.present(5.1).seen, self.record.present(5.2).seen)

    def test_a_gap_that_means_nothing_has_no_place(self):
        for id, first, last in ((1, 45.1, 48.9), (7, 58.1, 61.9)):
            for at in (first, (first + last) / 2, last):
                self.assertIsNone(self.record.judge(id, at, "other"))
                self.assertIsNone(self.record.movement(id, at))
                self.assertIsNone(self.record.show(id, at))
                self.assertNotIn(id, self.record.present(at).ids)
            self.assertEqual(self.record.show(id, first - 0.1).as_, "seen")
            self.assertEqual(self.record.show(id, last + 0.1).as_, "seen")
        # The next minute may leave the path out until it is seen again.
        parts = copy.deepcopy(self.parts)
        parts["places"][1] = [row for row in parts["places"][1] if row["id"] != 7]
        self.assertIsNone(open_record(self.head, {"places": parts["places"]}).show(7, 60.2))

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

    def test_an_unsure_kind_is_nobody_in_particular(self):
        # The same table as in test/hone-record-form.test.ts.
        for kind, sure, said in (
            ("skater", 49, "unknown"),
            ("skater", 50, "skater"),
            ("goalie", 49, "unknown"),
            ("goalie", 70, "goalie"),
            ("official", 89, "unknown"),
            ("official", 90, "official"),
            ("other", 89, "unknown"),
            ("other", 90, "other"),
            ("unknown", 100, "unknown"),
        ):
            self.assertEqual(counts_as(kind, sure), said, (kind, sure))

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
        # Speed where there is no place.
        wrong = copy.deepcopy(movement)
        wrong[0][0]["speed"][470 - 50] = wrong[0][0]["speedOff"][470 - 50] = 1
        with self.assertRaises(ValueError):
            open_record(self.head, {"places": places, "movement": wrong})
        # A reader may be given fewer paths.
        open_record(self.head, {"places": places, "movement": {0: movement[0][:2]}})


if __name__ == "__main__":
    unittest.main()
