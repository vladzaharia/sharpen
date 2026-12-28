"""One goalie to a net: his side, his number, and when nothing is said. No film."""

from __future__ import annotations

import unittest
from typing import Any

from record_made_up import made_up
from test_record_clock import MIDDLE, Drawing
from vision.record.carry import NumberRow
from vision.record.form import MINUTE, RATE, check_part
from vision.record.goalies import keep
from vision.sweater import Color

LENGTH, WIDTH = 200.0, 85.0
LEFT, RIGHT = 14.0, 186.0
FIVE = 300 * RATE
CODES = {"a": int(Color.WHITE), "b": int(Color.RED)}


class Night:
    """Periods of five minutes, a at the left end first, and who stands where in them."""

    def __init__(self, *lefts: str | None) -> None:
        self.periods: Any = [
            {"from": n * FIVE, "to": (n + 1) * FIVE - 1, "left": left}
            for n, left in enumerate(lefts)
        ]
        self.shifts: list[Any] = []
        self.rows: list[Any] = []
        self.places: list[list[Any]] = [[] for _ in range(len(lefts) * FIVE // MINUTE)]
        self.numbers: list[NumberRow] = []

    def add(
        self,
        x: float,
        on: int,
        off: int,
        side: str | None = None,
        kind: str = "goalie",
        reads: tuple[tuple[int, int], ...] = (),
    ) -> int:
        """Somebody who stands there, with the numbers read of him and when."""
        ident = len(self.rows) + 1
        self.rows.append((ident, kind, 80, side, 90 if side else 0, on, off))
        self.shifts.append(
            {
                "id": ident,
                "side": side,
                "kind": kind,
                "on": on,
                "off": off,
                "parts": [[ident, on, off]],
                "sure": [[95, off - on + 1]],
                "fill": [],
            }
        )
        for n, minute in enumerate(self.places):
            a, b = max(on, n * MINUTE), min(off + 1, (n + 1) * MINUTE)
            if a < b:
                still = [0] * (b - a - 1)
                row = {"id": ident, "from": a - n * MINUTE, "how": "s" * (b - a)}
                row |= {"x": [round(10 * x), *still], "y": [round(10 * MIDDLE), *still]}
                minute.append({**row, "off": [10] * (b - a)})
        self.numbers += [
            NumberRow(ident, number, int(Color.GREEN), 3, 95, at, at + 5) for number, at in reads
        ]
        return ident

    def both(self, n: int, **left: Any) -> None:
        """A goalie at either net for a whole period."""
        self.add(LEFT, n * FIVE, (n + 1) * FIVE - 1, **left)
        self.add(RIGHT, n * FIVE, (n + 1) * FIVE - 1)

    def kept(
        self, only: dict[int, int] | None = None, closed: tuple[int, ...] = ()
    ) -> tuple[list[Any], list[Any], list[NumberRow]]:
        shifts, rows, numbers = keep(
            *(self.shifts, self.rows, self.numbers, self.places, self.periods, CODES),
            *(LENGTH, WIDTH, only or {}, closed),
        )
        head = {"parts": {"places": {"files": len(self.places)}}, "rink": made_up()[0]["rink"]}
        check_part("shifts", shifts, head)  # type: ignore[arg-type]
        check_part("paths", [list(r) for r in rows], head)  # type: ignore[arg-type]
        return shifts, rows, numbers

    def goalies(self, **how: Any) -> list[tuple[int, str | None, int | None]]:
        """When each goalie's shift begins, his side and the number he carries."""
        shifts, _, numbers = self.kept(**how)
        out = []
        for s in shifts:
            if s["kind"] != "goalie":
                continue
            his = {
                r.number
                for path, a, b in s["parts"]
                for r in numbers
                if r.path == path and a <= r.first <= b and s["sure"][0][0] == 90
            }
            out.append((s["on"], s["side"], min(his) if len(his) == 1 else None))
        return out


class SideTests(unittest.TestCase):
    def test_neutral_gear_has_the_side_of_his_end(self) -> None:
        night = Night("a")
        night.both(0)
        shifts, rows, _ = night.kept()
        self.assertEqual(
            {(s["kind"], s["side"]) for s in shifts}, {("goalie", "a"), ("goalie", "b")}
        )
        self.assertEqual([(r[1], r[3]) for r in rows], [("goalie", "a"), ("goalie", "b")])

    def test_an_unknown_direction_gives_no_side_and_no_number(self) -> None:
        night = Night(None)
        night.both(0)
        self.assertEqual(
            night.goalies(only={CODES["a"]: 30, CODES["b"]: 31}), [(0, None, None)] * 2
        )

    def test_goalies_with_a_side_do_not_give_the_direction(self) -> None:
        """Nobody but the goalie has a side: the ends stay open, and so does the other goalie."""
        drawing = Drawing().play(300)
        for look in drawing.looks:
            look[90] = (13, MIDDLE)
        periods = drawing.clock(sides=False)["periods"]
        self.assertEqual([p["left"] for p in periods], [None])
        night = Night(periods[0]["left"])
        night.both(0, side="a")
        self.assertEqual([side for _, side, _ in night.goalies()], ["a", None])

    def test_two_in_one_color_at_both_nets_tell_no_side(self) -> None:
        night = Night(None)
        night.add(LEFT, 0, FIVE - 1, side="a")
        night.add(RIGHT, 0, FIVE - 1, side="a")
        self.assertEqual(night.goalies(), [(0, None, None)] * 2)

    def test_a_change_of_ends_nobody_noticed_turns_no_side(self) -> None:
        """The sweaters stand against the ends for a while: those say nothing here."""
        night = Night("a", "a")
        night.periods = [{"from": 0, "to": 2 * FIVE - 1, "left": "a"}]
        for n, side in enumerate("ab"):
            night.add(LEFT, n * FIVE, (n + 1) * FIVE - 200, side=side)
            night.add(RIGHT, n * FIVE, (n + 1) * FIVE - 200)
        self.assertEqual(
            sorted((x, side) for x, side, _ in night.goalies() if side), [(0, "a"), (FIVE, "b")]
        )

    def test_without_periods_nothing_changes(self) -> None:
        night = Night("a")
        night.both(0)
        night.periods = []
        self.assertEqual(night.kept(), (night.shifts, night.rows, night.numbers))

    def test_no_goalies_are_none(self) -> None:
        night = Night("a", "b")
        for x in (60, 100, 140):
            night.add(x, 0, 2 * FIVE - 1, side="a", kind="skater")
        self.assertEqual(night.goalies(only={CODES["a"]: 30}), [])
        self.assertEqual(night.kept()[0], night.shifts)

    def test_a_skater_in_the_crease_is_no_goalie(self) -> None:
        night = Night("a")
        night.both(0)
        his = night.add(LEFT + 2, 400, 700, side="b", kind="skater")
        nobodys = night.add(LEFT + 3, 1000, 1300, kind="skater")
        shifts, rows, _ = night.kept()
        self.assertEqual(sum(s["kind"] == "goalie" for s in shifts), 2)
        for ident, side in ((his, "b"), (nobodys, None)):
            self.assertIn(night.shifts[ident - 1], shifts)
            self.assertEqual(rows[ident - 1][1:4:2], ("skater", side))

    def test_a_third_goalie_at_one_net_is_open(self) -> None:
        night = Night("a")
        night.both(0)
        other = night.add(LEFT + 6, 500, 1500)
        shifts, rows, _ = night.kept()
        self.assertEqual(sum(s["kind"] == "goalie" for s in shifts), 2)
        self.assertEqual(rows[other - 1][1], "unknown")

    def test_a_goalie_far_from_his_net_all_the_time_is_open(self) -> None:
        night = Night("a")
        night.add(60, 0, FIVE - 1)
        (one,) = night.kept()[0]
        self.assertEqual((one["kind"], one["side"]), ("unknown", None))

    def test_paths_one_after_another_are_one_shift(self) -> None:
        night = Night("a")
        night.add(LEFT, 0, 999)
        night.add(LEFT, 1050, FIVE - 1, kind="unknown")
        (one,) = night.kept()[0]
        self.assertEqual((one["on"], one["off"]), (0, FIVE - 1))
        self.assertEqual([len(way["x"]) for way in one["fill"]], [50])


class NumberTests(unittest.TestCase):
    def test_a_number_follows_him_to_the_other_end(self) -> None:
        night = Night("a", "b", "a")
        night.both(0, reads=((30, 100), (30, 1500)))
        night.both(1)
        night.both(2)
        # At the left in the first and third, at the right in the second.
        self.assertEqual(
            sorted(night.goalies(), key=str),
            sorted(
                [(n * FIVE, s, 30 if s == "a" else None) for n in range(3) for s in "ab"], key=str
            ),
        )

    def test_one_look_alone_is_not_enough(self) -> None:
        night = Night("a")
        night.both(0, reads=((30, 100),))
        self.assertEqual({number for _, _, number in night.goalies()}, {None})

    def test_a_number_of_a_skater_is_not_his(self) -> None:
        night = Night("a")
        night.add(100, 0, FIVE - 1, side="b", kind="skater", reads=((13, 50),))
        night.both(0, reads=((13, 100), (13, 1500)))
        self.assertEqual({number for _, _, number in night.goalies()}, {None})

    def test_another_goalie_in_the_middle_ends_the_carry(self) -> None:
        night = Night("a", "b")
        reads = ((30, 100), (30, 800), (35, 1700), (35, 2800))
        night.add(LEFT, 0, FIVE - 1, reads=reads)
        night.add(RIGHT, FIVE, 2 * FIVE - 1)
        self.assertEqual(
            night.goalies(),
            [(0, "a", 30), (806, "a", None), (1700, "a", 35), (FIVE, "a", 35)],
        )

    def test_a_number_that_comes_back_names_nobody(self) -> None:
        night = Night("a")
        night.add(LEFT, 0, FIVE - 1, reads=((30, 100), (35, 1200), (30, 2800)))
        self.assertEqual(night.goalies(), [(0, "a", None)])

    def test_an_empty_net_at_the_end_has_no_goalie(self) -> None:
        night = Night("a")
        night.add(LEFT, 0, 2400, reads=((30, 100), (30, 1500)))
        night.add(LEFT, 2600, 2650, kind="unknown")
        shifts, _, _ = night.kept()
        self.assertEqual([s["off"] for s in shifts if s["kind"] == "goalie"], [2400])
        self.assertEqual(night.goalies(), [(0, "a", 30)])

    def test_an_empty_net_in_the_middle_ends_the_carry(self) -> None:
        night = Night("a")
        night.add(LEFT, 0, 1000, reads=((30, 100), (30, 900)))
        night.add(LEFT, 1400, FIVE - 1)
        self.assertEqual(night.goalies(), [(0, "a", 30), (1400, "a", None)])

    def test_the_sheets_one_goalie_is_him_at_both_ends(self) -> None:
        night = Night("a", "b")
        night.both(0)
        night.both(1)
        self.assertEqual(
            {(side, number) for _, side, number in night.goalies(only={CODES["a"]: 30})},
            {("a", 30), ("b", None)},
        )

    def test_another_number_read_speaks_against_the_sheet(self) -> None:
        night = Night("a")
        night.both(0, reads=((35, 100), (35, 1500)))
        self.assertEqual({number for _, _, number in night.goalies(only={CODES["a"]: 30})}, {None})

    def test_who_was_forgotten_gets_no_number(self) -> None:
        night = Night("a", "b")
        first = night.add(LEFT, 0, FIVE - 1)
        night.add(RIGHT, FIVE, 2 * FIVE - 1)
        named = night.goalies(only={CODES["a"]: 30}, closed=(first,))
        self.assertEqual(named, [(0, "a", None), (FIVE, "a", None)])
