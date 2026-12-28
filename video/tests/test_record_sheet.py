"""Which side is which team, from who dressed: the same answers as the app's scout-side.ts."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from vision.record.carry import NumberRow
from vision.record.sheet import TeamSheet, dressed, off_sheet, scout_side

CASES = Path(__file__).parents[2] / "test" / "fixtures" / "record" / "scout-side.json"
SIDES = {"a": 1, "b": 2}
ONE: TeamSheet = {"skaters": [4, 8, 15, 16, 23, 42], "goalies": [30]}
TWO: TeamSheet = {"skaters": [3, 7, 11, 19, 27, 30], "goalies": [31, 4]}


def read(color: int, numbers: list[int], sure: int = 90) -> list[NumberRow]:
    return [NumberRow(i + 1, n, color, 3, sure, 0, 10) for i, n in enumerate(numbers)]


class SheetTests(unittest.TestCase):
    def test_the_shared_cases(self) -> None:
        for case in json.loads(CASES.read_text()):
            with self.subTest(case["name"]):
                rows = [NumberRow(*r) for r in case["rows"]]
                said = scout_side(rows, case["sides"], case["theirs"], case["other"])
                self.assertEqual(said, case["answer"])

    def test_the_order_of_the_sheets_says_nothing(self) -> None:
        rows = read(2, [8, 15, 16, 23]) + read(1, [3, 7, 11])
        for sheets in ([ONE, TWO], [TWO, ONE]):
            sheet = dressed(rows, SIDES, sheets)
            assert sheet
            self.assertEqual(sheet.goalies, {"a": {31, 4}, "b": {30}})
            self.assertEqual(
                sheet.skaters, {"a": {3, 7, 11, 19, 27, 30}, "b": {4, 8, 15, 16, 23, 42}}
            )

    def test_an_open_answer_or_no_sheet_is_nothing(self) -> None:
        self.assertIsNone(dressed(read(1, [8]), SIDES, [ONE, TWO]))
        self.assertIsNone(dressed(read(1, [8, 15, 16, 23]), SIDES, []))

    def test_sure_numbers_nobody_dressed_are_counted_once(self) -> None:
        rows = read(1, [8, 8, 77, 77, 78]) + read(2, [3, 31]) + read(2, [79], 89) + read(3, [80])
        rows.append(NumberRow(9, None, None, 0, 0, 0, 0))
        self.assertEqual(off_sheet(rows, SIDES, [ONE, TWO]), [3, 2, 2, 0])
