"""Kinds and sides voted over drawn paths. No film."""

from __future__ import annotations

import itertools
import unittest
from typing import Any

from record_made_up import map_spots
from vision.record.form import PARTS
from vision.record.paths import paths, ways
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
    spots = map_spots([[i, 0, 0, 40, 90, 0, 0, -1, 0, color] for i, color in colors.items()])
    return [(n / 5, spots) for n in range(20)]


def _told(
    drawn: list[Any], colors: dict[int, int], hints: dict[int, list[int]]
) -> tuple[dict[int, tuple], dict[str, int | None]]:
    rows, sides = paths(_looks(colors), ways([drawn], hints, LENGTH, WIDTH))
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
        self.assertEqual({(r[1], r[2]) for r in told.values()}, {("skater", 70)})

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

    def test_an_official_needs_a_clear_majority_and_enough_looks(self) -> None:
        for counts in ([0, 12, 25, 5], [26, 25, 0, 49], [7, 3, 0, 0], [0, 9, 0, 1]):
            told, _ = _told([_path(9, (40, 160))], {}, {9: counts})
            self.assertNotIn(told[9][1], ("official", "skater"), counts)

    def test_a_referee_seen_without_the_finders_word_is_not_a_skater(self) -> None:
        drawn, colors, hints = _teams(RED, WHITE)
        told, _ = _told(
            [*drawn, _path(9, (40, 160))], {**colors, 9: WHITE}, {**hints, 9: [0, 44, 0, 142]}
        )
        self.assertEqual((told[9][1], told[9][3]), ("unknown", None))

    def test_without_hints_nobody_is_an_official_and_skaters_are_unsure(self) -> None:
        drawn, colors, _ = _teams(RED, WHITE)
        told, _ = _told([*drawn, _path(9, (40, 160))], colors, {})
        self.assertEqual({(told[i][1], told[i][2]) for i in (1, 2, 3, 4)}, {("skater", 40)})
        self.assertEqual(told[9][1], "unknown")

    def test_a_coach_in_a_third_color_is_not_a_skater(self) -> None:
        drawn = [_path(i, (30, 170), 10 + 8 * i) for i in range(1, 5)]
        colors = {1: RED, 2: RED, 3: WHITE, 4: WHITE, 9: BLUE}
        hints = {i: PLAIN for i in (1, 2, 3, 4, 9)}
        told, sides = _told([*drawn, _path(9, (100, 130), moments=200)], colors, hints)
        self.assertEqual(sides, {"a": WHITE, "b": RED})
        self.assertEqual((told[9][1], told[9][3]), ("unknown", None))
        self.assertEqual((told[1][1], told[1][2]), ("skater", 70))


class Goalies(unittest.TestCase):
    def test_a_goalie_in_his_gear_and_his_side(self) -> None:
        drawn, colors, hints = _teams(RED, WHITE)
        told, _ = _told([*drawn, _path(9, (9, 15))], {**colors, 9: RED}, {**hints, 9: GEAR})
        self.assertEqual((told[9][1], told[9][2], told[9][3]), ("goalie", 70, "b"))

    def test_by_place_alone_he_is_unsure(self) -> None:
        told, _ = _told([_path(9, (9, 15))], {}, {})
        self.assertEqual((told[9][1], told[9][2]), ("goalie", 50))

    def test_a_plain_shirt_by_the_net_is_not_told(self) -> None:
        told, _ = _told([_path(9, (12, 16), moments=250)], {}, {9: PLAIN})
        self.assertEqual(told[9][1], "unknown")

    def test_a_short_stay_by_place_alone_is_not_told(self) -> None:
        told, _ = _told([_path(9, (12, 16), moments=150)], {}, {})
        self.assertEqual(told[9][1], "unknown")

    def test_gear_is_enough_for_a_shorter_path_but_not_far_from_goal(self) -> None:
        told, _ = _told(
            [_path(8, (185, 192), moments=80), _path(9, (90, 120))], {}, {8: GEAR, 9: GEAR}
        )
        self.assertEqual((told[8][1], told[9][1]), ("goalie", "unknown"))

    def test_partly_in_the_crease_is_no_goalie(self) -> None:
        told, _ = _told([_path(9, (10, 35), moments=280)], {}, {9: GEAR})
        self.assertEqual(told[9][1], "unknown")

    def test_two_at_once_in_one_goal_leave_one_and_gear_beats_place(self) -> None:
        told, _ = _told([_path(8, (9, 15)), _path(9, (9, 15), moments=300)], {}, {})
        self.assertEqual((told[8][1], told[9][1]), ("goalie", "unknown"))
        told, _ = _told([_path(8, (9, 15)), _path(9, (9, 15), moments=300)], {}, {9: GEAR})
        self.assertEqual((told[8][1], told[9][1]), ("unknown", "goalie"))

    def test_two_nets_at_once_keep_both(self) -> None:
        told, _ = _told([_path(8, (9, 15)), _path(9, (185, 191))], {}, {})
        self.assertEqual((told[8][1], told[9][1]), ("goalie", "goalie"))

    def test_one_net_in_two_minutes_keeps_both(self) -> None:
        minutes = [[_path(8, (9, 15))], [_path(9, (9, 15))]]
        rows, _ = paths([], ways(minutes, {}, LENGTH, WIDTH))
        self.assertEqual([r[1] for r in rows], ["goalie", "goalie"])
        self.assertEqual([(r[5], r[6]) for r in rows], [(0, 599), (600, 1199)])

    def test_places_only_filled_in_do_not_count(self) -> None:
        drawn = _path(9, (9, 15))
        away = _path(9, (100, 100))
        drawn["x"] += [1000 - sum(drawn["x"]), *away["x"][1:]]
        drawn["y"] += [0] * MOMENTS
        drawn["how"] += "f" * MOMENTS
        drawn["off"] += away["off"]
        rows, _ = paths([], ways([[drawn]], {}, LENGTH, WIDTH))
        self.assertEqual(rows[0][1], "goalie")

    def test_changing_ends_or_leaving_the_net_is_not_told(self) -> None:
        drawn, colors, _ = _teams(RED, WHITE)
        for second in ((185, 191), (60, 140)):
            minutes = [[*drawn, _path(9, (9, 15))], [_path(9, second)]]
            rows, _ = paths(_looks({**colors, 9: RED}), ways(minutes, {}, LENGTH, WIDTH))
            self.assertEqual(rows[-1][1], "unknown", second)


class Other(unittest.TestCase):
    def _stood(self, color: int | None, moments: int = 1200, x: float = 100, y: float = 2) -> str:
        drawn, colors, hints = _teams(RED, WHITE)
        minutes = [[*drawn, _path(9, (x, x + 1), y)]]
        if moments > MOMENTS:
            minutes.append([_path(9, (x, x + 1), y)])
        worn = {**colors, 9: color} if color else colors
        rows, _ = paths(_looks(worn), ways(minutes, {**hints, 9: PLAIN}, LENGTH, WIDTH))
        return rows[-1][1]

    def test_long_at_the_boards_in_another_color_is_somebody_else(self) -> None:
        self.assertEqual(self._stood(BLUE), "other")

    def test_a_skater_waiting_at_the_boards_is_not(self) -> None:
        self.assertEqual(self._stood(RED), "unknown")
        self.assertEqual(self._stood(None), "unknown")
        self.assertEqual(self._stood(BLUE, moments=600), "unknown")

    def test_standing_in_the_middle_is_not(self) -> None:
        self.assertEqual(self._stood(BLUE, y=40), "unknown")


class Changes(unittest.TestCase):
    def test_a_path_that_goes_to_stand_at_the_boards_is_not_told(self) -> None:
        drawn, colors, hints = _teams(RED, WHITE)
        minutes = [[*drawn, _path(9, (30, 170))], [_path(9, (100, 101), 2)]]
        rows, _ = paths(
            _looks({**colors, 9: RED}), ways(minutes, {**hints, 9: PLAIN}, LENGTH, WIDTH)
        )
        self.assertEqual(rows[-1][1], "unknown")

    def test_a_shirt_that_changes_color_is_not_told(self) -> None:
        drawn, colors, hints = _teams(RED, WHITE)
        later = [(40 + n / 5, map_spots([[1, 0, 0, 40, 90, 0, 0, -1, 0, WHITE]])) for n in range(6)]
        rows, _ = paths([*_looks(colors), *later], ways([drawn], hints, LENGTH, WIDTH))
        self.assertEqual((rows[0][1], rows[0][3]), ("unknown", None))


class Colors(unittest.TestCase):
    def test_three_or_four_colors_give_no_sides(self) -> None:
        drawn = [_path(i, (30, 170), 10 + 8 * i) for i in range(1, 9)]
        hints = {i: PLAIN for i in range(1, 9)}
        for worn in ([RED, WHITE, BLUE], [RED, WHITE, BLUE, Color.GREEN]):
            colors = {i: worn[i % len(worn)] for i in range(1, 9)}
            told, sides = _told(drawn, colors, hints)
            self.assertEqual(sides, {"a": None, "b": None})
            self.assertNotIn(70, [r[2] for r in told.values()])

    def test_a_color_seen_little_is_no_second_team(self) -> None:
        drawn, _, hints = _teams(RED, RED)
        short = _path(9, (30, 170), moments=200)
        _, sides = _told(
            [*drawn, short], {1: RED, 2: RED, 3: RED, 4: RED, 9: WHITE}, {**hints, 9: PLAIN}
        )
        self.assertEqual(sides, {"a": None, "b": None})

    def test_few_or_mixed_looks_give_a_path_no_color(self) -> None:
        drawn, colors, hints = _teams(RED, WHITE)
        for seen in ([RED, RED], [RED] * 12 + [WHITE] * 8):
            looks = [
                (n / 5, map_spots([[1, 0, 0, 40, 90, 0, 0, -1, 0, c]])) for n, c in enumerate(seen)
            ]
            rest = _looks({i: c for i, c in colors.items() if i != 1})
            rows, _ = paths([*looks, *rest], ways([drawn], hints, LENGTH, WIDTH))
            self.assertIsNone(rows[0][3], seen)

    def test_with_no_teams_one_who_barely_moves_is_not_a_skater(self) -> None:
        told, _ = _told([_path(9, (100, 105), y=40)], {}, {9: PLAIN})
        self.assertEqual(told[9][1], "unknown")


if __name__ == "__main__":
    unittest.main()
