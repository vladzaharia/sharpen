"""Kinds and sides voted over drawn paths. No film."""

from __future__ import annotations

import itertools
import unittest
from typing import Any

from vision.record.form import PARTS
from vision.record.paths import paths
from vision.sweater import Color

LENGTH, WIDTH, MOMENTS = 200.0, 85.0, 600


def _path(ident: int, x: tuple[float, float], y: float = 42.0, moments: int = MOMENTS) -> Any:
    """Back and forth between two places, every moment seen."""
    half = max(1, moments // 2)
    tenths = [round(10 * (x[0] + (x[1] - x[0]) * (1 - abs(1 - m / half)))) for m in range(moments)]
    steps = [tenths[0], *(b - a for a, b in itertools.pairwise(tenths))]
    return {
        "id": ident,
        "from": 0,
        "x": steps,
        "y": [round(10 * y), *[0] * (moments - 1)],
        "how": "s" * moments,
        "off": [10] * moments,
    }


def _looks(colors: dict[int, int]) -> list[Any]:
    spots = [[i, 0, 0, 40, 90, 0, 0, -1, 0, color] for i, color in colors.items()]
    return [(n / 5, spots) for n in range(20)]


def _told(
    drawn: list[Any], colors: dict[int, int], hints: dict[int, list[int]]
) -> tuple[dict[int, tuple], dict[str, int | None]]:
    rows, sides = paths(_looks(colors), [drawn], hints, LENGTH, WIDTH)
    assert PARTS["paths"].good([list(r) for r in rows], {"parts": {"places": {"files": 1}}})  # type: ignore[typeddict-item]
    return {r[0]: r for r in rows}, sides


PLAIN, STRIPED, GEAR = [0, 0, 0, 40], [0, 30, 0, 10], [0, 0, 30, 10]
WHITE, RED, BLUE, NAVY = Color.WHITE, Color.RED, Color.BLUE, Color.NAVY


def _teams(a: int, b: int) -> tuple[list[Any], dict[int, int], dict[int, list[int]]]:
    drawn = [_path(i, (30, 170), 10 + 8 * i) for i in range(1, 5)]
    return drawn, {1: a, 2: a, 3: b, 4: b}, {i: PLAIN for i in range(1, 5)}


class Sides(unittest.TestCase):
    def test_two_colors_are_two_sides(self) -> None:
        told, sides = _told(*_teams(RED, WHITE))
        self.assertEqual(sides, {"a": WHITE, "b": RED})
        self.assertEqual([told[i][3] for i in (1, 2, 3, 4)], ["b", "b", "a", "a"])
        self.assertEqual({told[i][1] for i in told}, {"skater"})

    def test_two_near_colors_give_no_side(self) -> None:
        told, sides = _told(*_teams(BLUE, NAVY))
        self.assertEqual(sides, {"a": None, "b": None})
        self.assertEqual({(r[3], r[4]) for r in told.values()}, {(None, 0)})

    def test_one_color_gives_no_side(self) -> None:
        _, sides = _told(*_teams(RED, RED))
        self.assertEqual(sides, {"a": None, "b": None})


class Kinds(unittest.TestCase):
    def test_stripes_over_a_path_are_an_official(self) -> None:
        drawn, colors, hints = _teams(RED, WHITE)
        told, _ = _told([*drawn, _path(9, (40, 160))], colors, {**hints, 9: STRIPED})
        self.assertEqual((told[9][1], told[9][3]), ("official", None))

    def test_a_few_looks_are_not_enough(self) -> None:
        told, _ = _told([_path(9, (40, 160))], {}, {9: [0, 4, 0, 0]})
        self.assertEqual(told[9][1], "unknown")

    def test_a_goalie_by_his_place_alone_and_his_side(self) -> None:
        drawn, colors, hints = _teams(RED, WHITE)
        told, _ = _told([*drawn, _path(9, (9, 15))], {**colors, 9: RED}, hints)
        self.assertEqual((told[9][1], told[9][3]), ("goalie", "b"))

    def test_a_skater_screening_for_a_while_is_no_goalie(self) -> None:
        told, _ = _told([_path(9, (12, 16), moments=150)], {}, {9: PLAIN})
        self.assertNotEqual(told[9][1], "goalie")

    def test_gear_is_enough_for_a_shorter_path_but_not_far_from_goal(self) -> None:
        told, _ = _told(
            [_path(8, (185, 192), moments=80), _path(9, (90, 120))], {}, {8: GEAR, 9: GEAR}
        )
        self.assertEqual((told[8][1], told[9][1]), ("goalie", "unknown"))

    def test_two_in_one_goal_at_once_leave_one(self) -> None:
        told, _ = _told([_path(8, (9, 15)), _path(9, (9, 15), moments=300)], {}, {})
        self.assertEqual((told[8][1], told[9][1]), ("goalie", "unknown"))

    def test_standing_at_the_boards_is_somebody_else(self) -> None:
        told, _ = _told([_path(9, (100, 101), y=2)], {}, {9: PLAIN})
        self.assertEqual(told[9][1], "other")

    def test_without_hints_nobody_is_an_official(self) -> None:
        drawn, colors, _ = _teams(RED, WHITE)
        told, _ = _told([*drawn, _path(9, (40, 160))], colors, {})
        # Those who cross the ice in a team's color are still skaters.
        self.assertEqual({told[i][1] for i in (1, 2, 3, 4)}, {"skater"})
        self.assertEqual(told[9][1], "unknown")


if __name__ == "__main__":
    unittest.main()
