"""Sides and staff from whole stays on a drawn rink. No film."""

from __future__ import annotations

import unittest
from typing import Any

from record_made_up import map_spots
from vision.record.carry import NumberRow
from vision.record.sides import settle
from vision.sweater import Color

LENGTH, WIDTH, LONG = 200.0, 85.0, 1500
WHITE, RED, PINK, GREEN = Color.WHITE, Color.RED, Color.PINK, Color.GREEN
PLAIN, STRIPED = [0, 0, 0, 40], [0, 30, 0, 10]


class Game:
    """Four of a (white), four of b (red), in turns of 300 moments. At first b may lack some."""

    def __init__(self, a: int = 4, b: int = 4, lacks: int = 0, apart: float = 0.0) -> None:
        self.rows: list[Any] = []
        self.shifts: list[Any] = []
        self.colors: dict[int, int] = {}
        self.places: list[Any] = [[], [], []]
        self.worn: Any = {}
        self.hints: dict[int, list[int]] = {}
        self.told: dict[int, Any] = {}
        for turn in range(5):
            for n in range(a + b - (lacks if turn < 2 else 0)):
                side, color = ("a", WHITE) if n < a else ("b", RED)
                on = 300 * turn
                x = 100 - apart if n < a else 100 + apart
                self.add(10 * turn + n + 1, side, color, on, on + 299, x=x, y=8 + 8 * n)

    def add(
        self,
        ident: int,
        side: str | None,
        color: int | None,
        on: int = 0,
        off: int = LONG - 1,
        *,
        x: float = 100.0,
        y: float = 42.0,
        kind: str = "skater",
        moves: bool = True,
        cloth: tuple[float, float, float] | None = None,
    ) -> Game:
        self.rows.append((ident, kind, 70, side, 98 if side else 0, on, off))
        self.shifts.append(
            {
                "id": ident,
                "side": side,
                "kind": kind,
                "on": on,
                "off": off,
                "parts": [[ident, on, off]],
                "sure": [[99, off - on + 1]],
                "fill": [],
            }
        )
        if color is not None:
            self.colors[ident] = color
        self.hints[ident] = PLAIN
        for minute, some in enumerate(self.places):
            at = range(max(on, 600 * minute), min(off + 1, 600 * minute + 600))
            if at:
                step = [0] + [(4 if m // 100 % 2 else -4) if moves else 0 for m in at[1:]]
                row = {"id": ident, "from": at[0] - 600 * minute, "how": "s" * len(at)}
                row |= {"x": [round(10 * x), *step[1:]], "y": [round(10 * y)] + [0] * (len(at) - 1)}
                some.append({**row, "off": [10] * len(at)})
        if cloth:
            self.worn[ident] = [(color or 0, cloth)] * 10
        return self

    def settled(self, numbers: list[NumberRow] | None = None) -> dict[int, tuple[str, Any]]:
        looks: Any = []
        for t in range(0, LONG, 5):
            here = [
                i for i, _, _, _, _, on, off in self.rows if i in self.colors and on <= t <= off
            ]
            spots = [[i, 0, 0, 40, 90, 0, 0, -1, 0, self.colors[i]] for i in here]
            looks.append((t / 10, map_spots(spots)))
        shifts, rows = settle(
            *(self.shifts, self.rows, {"a": WHITE, "b": RED}, looks, self.places),
            *(numbers or [], self.hints, self.worn, LENGTH, WIDTH),
        )
        self.told = {r[0]: r for r in rows}
        paths = {r[0]: (r[1], r[3]) for r in rows}
        was = {s["id"]: s["kind"] for s in self.shifts}
        out = {s["id"]: (s["kind"], s["side"]) for s in shifts}
        for ident, told in out.items():
            if told[0] not in ("goalie", was[ident]) and (
                told[1] or told[0] in ("official", "other")
            ):
                assert paths[ident] == told
        return out


class Sides(unittest.TestCase):
    def test_who_has_a_side_keeps_it(self) -> None:
        game = Game().add(99, None, PINK)
        told = game.settled()
        self.assertEqual({told[s["id"]] for s in game.shifts[:4]}, {("skater", "a")})
        self.assertEqual({told[s["id"]] for s in game.shifts[4:8]}, {("skater", "b")})

    def test_a_sides_own_color_over_a_whole_stay_is_its_player(self) -> None:
        told = Game(lacks=1).add(99, None, RED, 0, 299, kind="unknown").settled()
        self.assertEqual(told[99], ("skater", "b"))

    def test_a_third_color_for_a_short_stay_stays_open(self) -> None:
        for color in (PINK, GREEN):
            with self.subTest(color=color):
                told = Game().add(99, None, color, 0, 299).settled()
                self.assertEqual(told[99], ("skater", None))

    def test_a_path_in_another_shade_takes_the_side_of_his_stay_below_90(self) -> None:
        game = Game().add(99, None, GREEN, 0, 59, kind="unknown")
        game.shifts.pop()
        # The first stay of side b is worn by two paths, and surely one person.
        game.shifts[4]["parts"] = [[99, 0, 59], [5, 60, 299]]
        self.assertEqual(game.settled()[5], ("skater", "b"))
        self.assertEqual(game.told[99][1:5], ("skater", 88, "b", 88))
        game.shifts[4]["sure"] = [[60, 300]]
        game.settled()
        self.assertEqual(game.told[99][1], "unknown")

    def test_a_side_told_without_a_color_that_was_read_is_below_90(self) -> None:
        for off in (299, 599):
            with self.subTest(off=off):
                game = Game(lacks=1).add(99, None, None, 0, off)
                self.assertEqual(game.settled()[99], ("skater", "b"))
                self.assertLess(game.told[99][4], 90)

    def test_the_measured_shade_beside_a_sides_own_tells(self) -> None:
        def drawn(cloth: tuple[float, float, float]) -> tuple[str, Any]:
            game = Game(lacks=1)
            for ident, side in [(r[0], r[3]) for r in game.rows]:
                near = 1 + 0.01 * (ident % 5)
                own = (0.8, 0.8, 0.8) if side == "a" else (0.5, 0.1, 0.1)
                game.worn[ident] = [(0, tuple(near * v for v in own))] * 10
            told = game.add(99, None, GREEN, 0, 149, cloth=cloth).settled()[99]
            self.assertLess(game.told[99][4], 90)
            return told

        self.assertEqual(drawn((0.51, 0.102, 0.102)), ("skater", "b"))
        self.assertEqual(drawn((0.1, 0.5, 0.3)), ("skater", None))


class Staff(unittest.TestCase):
    def test_one_who_stands_at_the_boards_for_minutes_is_staff(self) -> None:
        told = Game().add(99, None, GREEN, y=2, moves=False).settled()
        self.assertEqual(told[99], ("other", None))

    def test_a_color_alone_makes_nobody_staff(self) -> None:
        told = Game().add(99, None, GREEN, 0, 599).settled()
        self.assertEqual(told[99], ("skater", None))

    def test_a_skater_who_stays_on_all_over_the_ice_is_no_staff(self) -> None:
        # Side b is one short, and he wears a third color for minutes.
        game = Game(b=3).add(99, None, GREEN, x=60)
        for some in game.places:
            for row in (r for r in some if r["id"] == 99):
                row["x"][1:] = [(8 if m // 150 % 2 else -8) for m in range(1, len(row["x"]))]
                row["x"][0] = 1600
        self.assertEqual(game.settled()[99], ("skater", None))
        self.assertNotIn(game.told[99][1], ("official", "other"))

    def test_a_number_that_was_surely_read_speaks_against_staff(self) -> None:
        read = NumberRow(99, 12, GREEN, 30, 99, 0, LONG - 1)
        for numbers, staff in (([], True), ([read], False)):
            with self.subTest(staff=staff):
                game = Game(lacks=1).add(99, None, None, 0, 899, y=2, moves=False)
                self.assertEqual(game.settled(numbers)[99][0] == "other", staff)

    def test_staff_gets_no_side_when_a_side_lacks_one(self) -> None:
        told = Game(a=5, b=4).add(99, None, GREEN, y=2, moves=False).settled()
        self.assertIsNone(told[99][1])

    def test_stripes_over_a_whole_stay_are_an_official(self) -> None:
        game = Game().add(99, None, None, kind="unknown")
        game.hints[99] = STRIPED
        self.assertEqual(game.settled()[99], ("official", None))

    def test_a_player_joined_to_an_officials_stay_is_not_told_with_him(self) -> None:
        for kind in ("unknown", "official"):
            for until, told in ((299, "unknown"), (49, "official")):
                with self.subTest(kind=kind, until=until):
                    game = Game().add(98, None, GREEN, 0, until, kind="unknown")
                    game.shifts.pop()
                    game.add(99, None, None, kind=kind)
                    game.shifts[-1]["parts"] = [[98, 0, until], [99, until + 1, LONG - 1]]
                    game.rows[-1] = (99, "unknown", 0, None, 0, until + 1, LONG - 1)
                    game.hints[99] = [0, 200, 0, 10]
                    self.assertEqual(game.settled()[99], (told, None))
                    if told == "unknown":
                        self.assertEqual(game.told[99][1], "official")
                    self.assertEqual(game.told[98][1], "unknown")


class Goalies(unittest.TestCase):
    def test_the_end_he_guards_tells_no_side(self) -> None:
        for x in (13, 187):
            for kind in ("goalie", "unknown"):
                with self.subTest(x=x, kind=kind):
                    game = Game(apart=10).add(99, None, GREEN, x=x, kind=kind, moves=False)
                    self.assertEqual(game.settled()[99], ("goalie", None))

    def test_he_is_of_the_side_the_goalie_across_from_him_is_not(self) -> None:
        # The other: his side and color, where, until when, and what this one is then.
        for side, color, x, off, told in (
            ("a", WHITE, 187, LONG - 1, "b"),
            ("b", RED, 187, LONG - 1, "a"),
            ("a", WHITE, 187, LONG // 3, None),
            ("a", WHITE, 13, LONG - 1, None),
        ):
            with self.subTest(side=side, x=x, off=off):
                game = Game(apart=10).add(99, None, GREEN, x=13, kind="goalie", moves=False)
                game.add(98, side, color, 0, off, x=x, kind="goalie", moves=False)
                self.assertEqual(game.settled()[99], ("goalie", told))
                self.assertLess(game.told[99][4], 90)

    def test_two_goalies_of_one_color_at_both_nets_tell_the_same_in_any_order(self) -> None:
        for nets in ((13, 187), (187, 13)):
            with self.subTest(nets=nets):
                game = Game(apart=10).add(99, None, GREEN, x=13, kind="goalie", moves=False)
                for ident, x in zip((97, 98), nets, strict=True):
                    game.add(ident, "a", WHITE, x=x, kind="goalie", moves=False)
                self.assertEqual(game.settled()[99], ("goalie", "b"))

    def test_nobody_who_lives_at_a_net_is_staff(self) -> None:
        game = Game().add(99, None, GREEN, x=13, kind="unknown", moves=False)
        game.hints[99] = STRIPED
        self.assertNotIn(game.settled()[99][0], ("official", "other"))


if __name__ == "__main__":
    unittest.main()
