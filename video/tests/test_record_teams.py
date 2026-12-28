"""Two teams told apart by made-up cloth, in made-up games. No film."""

from __future__ import annotations

import heapq
import unittest
from collections.abc import Callable, Iterable
from typing import Any

import numpy as np
from record_made_up import map_spots
from vision.record.paths import ALIKE, Way, Ways
from vision.record.teams import Split, five, lopsided, split, told_paths
from vision.sweater import Color, Trunk, Worn

BLACK, WHITE, GRAY, NAVY = int(Color.BLACK), int(Color.WHITE), int(Color.GRAY), int(Color.NAVY)
MINUTE = 600
MOMENTS = 10 * MINUTE
HOUR = 60 * MINUTE
A, B, OFFICIAL = 0, 1, 2
type Shade = Callable[[np.random.Generator], float]  # The lightness of one sweater.


def _shade(middle: float) -> Shade:
    return lambda rng: middle + rng.normal(0, 0.8)


def _trunk(lightness: float) -> Trunk:
    """Cloth without a hue, as light as this to the eye. The ice is 100."""
    lit = ((lightness + 16) / 116) ** 3
    return lit, lit, lit


class Game:
    """Three lines of five a side, who change one by one and are lost behind others."""

    def __init__(
        self,
        shades: dict[int, Shade],
        names: dict[int, int],
        *,
        seed: int = 1,
        moments: int = MOMENTS,
        by_chance: bool = False,  # Anybody comes on for anybody: there are no teams.
    ) -> None:
        rng = np.random.default_rng(seed)
        self.team: dict[int, int] = {}
        self.found: Ways = {}
        self.worn: Worn = {}
        places = [team for team in shades for _ in range(2 if team == OFFICIAL else 5)]
        bench = [[(team, shades[team](rng)) for _ in range(3)] for team in places]
        if by_chance:
            bench = [[one for some in bench for one in some]] * len(places)
        changes: list[tuple[int, int]] = [(0, place) for place in range(len(places))]
        skating: dict[int, tuple[int, float]] = {}
        while changes:
            at, place = heapq.heappop(changes)
            if at >= moments:
                continue
            some = bench[place]
            off = min(moments, at + int(rng.integers(300, 600)))
            team, shirt = some.pop(int(rng.integers(len(some))) if by_chance else 0)
            self._skates(rng, team, at, off, shirt, names.get(team, 0))
            if place in skating:
                some.append(skating[place])
            skating[place] = team, shirt
            heapq.heappush(changes, (off, place))

    def _skates(
        self, rng: np.random.Generator, team: int, on: int, off: int, shirt: float, name: int
    ) -> None:
        ident = len(self.found) + 1
        t = np.arange(on, off)
        lost = rng.integers(on, off)
        t = t[(t < lost) | (t > lost + rng.integers(0, 80))]
        if len(t) < 50:
            t = np.arange(on, off)
        self.team[ident] = team
        self.found[ident] = Way(int(t[0]), int(t[-1]), [t], kind="skater", sure=70, reach=80.0)
        self.worn[ident] = [(name, _trunk(shirt + rng.normal(0, 1.2))) for _ in range(40)]

    def looks(self, names: dict[int, int]) -> list[Any]:
        """The maps' spots, each path in the color name of its team."""
        seen: dict[int, list[list[int]]] = {at: [] for at in range(0, MOMENTS, 5)}
        for ident, way in self.found.items():
            for at in way.t[0][way.t[0] % 5 == 0].tolist():
                seen[at].append([ident, 0, 0, 40, 90, 0, 0, -1, 0, names.get(self.team[ident], 0)])
        return [(at / 10, map_spots(rows)) for at, rows in seen.items()]


class Splits(unittest.TestCase):
    def _of(self, game: Game) -> Split:
        told = split(game.found, game.worn)
        assert isinstance(told, Split), told
        one, two = told.codes
        self.assertLess(one, two)
        self.assertNotIn(frozenset(told.codes), ALIKE)
        self.assertLess(told.five, 0.4)
        return told

    def _tells(self, game: Game, open_paths: Iterable[int] = ()) -> Split:
        """Every path of a team is on that team's side, and only these stay open."""
        told = self._of(game)
        flip = next(told.side[i] for i, team in game.team.items() if team == A and i in told.side)
        self.assertEqual(
            told.side, {i: team ^ flip for i, team in game.team.items() if i not in open_paths}
        )
        return told

    def test_white_against_gray(self) -> None:
        told = self._tells(Game({A: _shade(88), B: _shade(66)}, {A: WHITE, B: GRAY}))
        self.assertTrue(all(4 < n <= 5 for n in told.on), told.on)

    def test_a_dark_team_nobody_has_a_name_for(self) -> None:
        self._tells(Game({A: _shade(88), B: _shade(24)}, {A: WHITE}))

    def test_two_dark_teams_six_units_apart(self) -> None:
        self._tells(Game({A: _shade(20), B: _shade(26)}, {A: BLACK, B: BLACK}))

    def test_one_team_in_two_shades(self) -> None:
        def either(rng: np.random.Generator) -> float:
            return (30 if rng.random() < 0.5 else 48) + rng.normal(0, 0.8)

        self._tells(Game({A: either, B: _shade(88)}, {A: BLACK, B: WHITE}))

    def test_two_officials_in_a_third_cloth_stay_open(self) -> None:
        game = Game({A: _shade(88), B: _shade(24), OFFICIAL: _shade(58)}, {A: WHITE, B: BLACK})
        self._tells(game, [i for i, team in game.team.items() if team == OFFICIAL])

    def test_somebody_whose_cloth_was_not_seen_stays_open(self) -> None:
        game = Game({A: _shade(88), B: _shade(24)}, {A: WHITE, B: BLACK})
        game.worn[1] = game.worn[1][:3]
        self._tells(game, [1])

    def test_one_black_for_both_teams_has_no_sides(self) -> None:
        for seed in range(5):
            with self.subTest(seed=seed):
                shades = {A: _shade(22), B: _shade(22)}
                game = Game(shades, {A: BLACK, B: BLACK}, seed=seed, moments=HOUR)
                self.assertEqual(split(game.found, game.worn), "mixed")

    def test_every_skater_in_another_color_has_no_sides(self) -> None:
        def any_shade(rng: np.random.Generator) -> float:
            return float(rng.uniform(15, 95))

        for by_chance in (False, True):
            for seed in range(5):
                with self.subTest(seed=seed, by_chance=by_chance):
                    game = Game(
                        {A: any_shade, B: any_shade},
                        {},
                        seed=seed,
                        moments=HOUR,
                        by_chance=by_chance,
                    )
                    self.assertEqual(split(game.found, game.worn), "mixed")

    def test_halves_of_the_film_that_tell_other_teams_have_no_sides(self) -> None:
        # Four shades, always five in the first two and five in the first and third: both
        # are two teams. By turns, for a third of two minutes, only one of them holds.
        found: Ways = {}
        worn: Worn = {}
        for shift in range(30):
            on = [2, 3, 3, 2] if shift % 2 else [3, 2, 2, 3]
            if shift % 3 == 0:
                on[0] -= 1
                on[1 + shift // 3 % 2] += 1
            t = np.arange(400 * shift, 400 * shift + 400)
            for shade in np.repeat((20, 45, 70, 95), on).tolist():
                ident = len(found) + 1
                found[ident] = Way(int(t[0]), int(t[-1]), [t], kind="skater", sure=70, reach=80.0)
                worn[ident] = [(0, _trunk(shade))] * 40
        self.assertEqual(split(found, worn), "unsure")

    def test_a_few_minutes_have_no_half_to_judge_by(self) -> None:
        game = Game({A: _shade(88), B: _shade(24)}, {}, moments=6 * MINUTE)
        self.assertEqual(split(game.found, game.worn), "short")

    def test_a_warm_up_has_no_sides(self) -> None:
        # All twenty are out there at once.
        a, b = (Game({A: _shade(88), B: _shade(24)}, {}, seed=n) for n in (1, 2))
        found = {**a.found, **{i + 1000: way for i, way in b.found.items()}}
        worn = {**a.worn, **{i + 1000: some for i, some in b.worn.items()}}
        self.assertEqual(split(found, worn), "short")

    def test_no_cloth_and_no_paths_have_no_sides(self) -> None:
        game = Game({A: _shade(88), B: _shade(24)}, {})
        self.assertEqual(split(game.found, {}), "short")
        self.assertEqual(split({}, {}), "short")

    def test_the_same_game_gives_the_same_sides_in_any_order(self) -> None:
        game = Game({A: _shade(60), B: _shade(48), OFFICIAL: _shade(75)}, {A: GRAY, B: GRAY})
        first = self._of(game)
        self.assertEqual(split(game.found, game.worn), first)
        found = dict(reversed(game.found.items()))
        self.assertEqual(split(found, dict(reversed(game.worn.items()))), first)

    def test_the_two_codes_are_always_told_apart(self) -> None:
        # The same name, two names mistaken for one another, one name and none at all.
        for names in ({A: BLACK, B: BLACK}, {A: BLACK, B: NAVY}, {A: BLACK}, {B: NAVY}, {}):
            for light in (24, 88):
                with self.subTest(names=names, light=light):
                    game = Game({A: _shade(light), B: _shade(36)}, names)
                    codes = self._tells(game).codes
                    if len(set(names.values())) == 1:
                        self.assertIn(*set(names.values()), codes)


class Fives(unittest.TestCase):
    def test_dealt_out_by_chance_is_one_and_five_a_side_is_nothing(self) -> None:
        rng = np.random.default_rng(1)
        a = rng.binomial(10, 0.5, 20000)
        self.assertAlmostEqual(five(a, 10 - a), 1, delta=0.05)
        self.assertEqual(five(np.full(700, 5), np.full(700, 5)), 0)
        self.assertEqual(five(np.full(700, 10), np.zeros(700, np.int64)), float("inf"))


class Told(unittest.TestCase):
    def test_what_a_path_shows_is_named_after_its_side(self) -> None:
        names = {A: WHITE, OFFICIAL: WHITE}
        game = Game({A: _shade(88), B: _shade(24), OFFICIAL: _shade(58)}, names)
        looks = [*game.looks(names), (MOMENTS / 10, None)]
        told = told_paths(looks, game.found, game.worn)
        self.assertEqual((told.by_cloth, told.why), (True, ()))
        [other] = {told.sides["a"], told.sides["b"]} - {WHITE}
        code = {A: WHITE, B: other, OFFICIAL: 0}
        side = {told.sides["a"]: "a", told.sides["b"]: "b"}
        for ident, _, _, on, *_ in told.rows:
            self.assertEqual(on, side.get(code[game.team[ident]]))
        for ident, some in told.worn.items():
            self.assertEqual({name for name, _ in some}, {code[game.team[ident]]})
            self.assertEqual([t for _, t in some], [t for _, t in game.worn[ident]])
        self.assertIsNone(told.looks[-1][1])
        for _, spots in told.looks[:-1]:
            for spot in spots or ():
                self.assertEqual(spot[8], code[game.team[spot[0] or 0]])
        # What came in stays as it was.
        self.assertEqual(looks[:-1], game.looks(names))

    def test_without_cloth_the_two_names_tell_the_teams(self) -> None:
        names = {A: WHITE, B: NAVY}
        game = Game({A: _shade(88), B: _shade(24)}, names)
        looks = game.looks(names)
        told = told_paths(looks, game.found, {})
        self.assertEqual((told.sides, told.by_cloth, told.why), ({"a": 1, "b": NAVY}, False, ()))
        self.assertIs(told.looks, looks)
        self.assertEqual(
            {i: side for i, _, _, side, *_ in told.rows},
            {i: "ab"[team] for i, team in game.team.items()},
        )

    def test_names_that_make_no_two_teams_give_no_sides(self) -> None:
        names = {A: WHITE, B: NAVY}
        game = Game({A: _shade(88), B: _shade(24)}, names)
        # Most of the dark team has no name, or anybody has any of the two.
        dealt = np.random.default_rng(1).integers(0, 2, len(game.team)).tolist()
        for team, why in (
            ({i: 3 if t == B and i % 3 else t for i, t in game.team.items()}, "uneven"),
            (dict(zip(game.team, dealt, strict=True)), "mixed"),
        ):
            with self.subTest(why=why):
                game.team = team
                told = told_paths(game.looks(names), game.found, {})
                self.assertEqual(told.sides, {"a": None, "b": None})
                self.assertEqual({row[3] for row in told.rows}, {None})
                self.assertEqual(told.why, ("short", why))

    def test_one_side_that_skated_much_more_is_lopsided(self) -> None:
        def skated(a: int, b: int) -> list[Any]:
            sides = (("a", a), ("b", b), (None, 900))
            return [{"side": side, "on": 100, "off": 99 + n} for side, n in sides]

        self.assertFalse(lopsided(skated(300, 400)))
        self.assertTrue(lopsided(skated(400, 299)))
        self.assertTrue(lopsided(skated(400, 0)))


if __name__ == "__main__":
    unittest.main()
