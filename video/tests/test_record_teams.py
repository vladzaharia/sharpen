"""Two teams told apart by made-up cloth, in made-up games. No film."""

from __future__ import annotations

import heapq
import itertools
import unittest
from collections.abc import Callable, Iterable, Sequence
from typing import Any
from unittest import mock

import numpy as np
from record_made_up import map_spots
from vision.record import teams
from vision.record.form import UNNAMED
from vision.record.paths import ALIKE, Way, Ways
from vision.record.teams import Reads, Split, five, lopsided, split, told_paths
from vision.sweater import Color, Trunk, Worn

BLACK, WHITE, GRAY, NAVY = int(Color.BLACK), int(Color.WHITE), int(Color.GRAY), int(Color.NAVY)
DARKER, LIGHTER = UNNAMED
MINUTE = 600
MOMENTS = 10 * MINUTE
HOUR = 60 * MINUTE
A, B, OFFICIAL = 0, 1, 2
type Shade = Callable[[np.random.Generator], float]  # The lightness of one sweater.


def _shade(middle: float) -> Shade:
    return lambda rng: middle + rng.normal(0, 0.8)


def _any_shade(rng: np.random.Generator) -> float:
    return float(rng.uniform(15, 95))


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


def _shifts(*on: tuple[int, ...], shades: Sequence[int] = (20, 45, 70, 95)) -> tuple[Ways, Worn]:
    """So many in each of these shades in every shift of 40 seconds."""
    found: Ways = {}
    worn: Worn = {}
    for shift, some in enumerate(on):
        t = np.arange(400 * shift, 400 * shift + 400)
        for shade in np.repeat(shades[: len(some)], some).tolist():
            ident = len(found) + 1
            found[ident] = Way(int(t[0]), int(t[-1]), [t], kind="skater", sure=70, reach=80.0)
            worn[ident] = [(0, _trunk(shade))] * 40
    return found, worn


def _reads(wears: Sequence[Sequence[int]], *on: tuple[int, ...], how: float = 0.95) -> Reads:
    """Three readings of everybody in these shifts, who wear the numbers of their shade by
    turns."""
    out: dict[int, list[tuple[float, int, float]]] = {}
    turn = [itertools.cycle(some) for some in wears]
    ident = 0
    for shift, some in enumerate(on):
        for shade, n in enumerate(some):
            for _ in range(n):
                ident += 1
                if wears[shade]:
                    number = next(turn[shade])
                    out[ident] = [(40 * shift + second, number, how) for second in (5, 6, 30)]
    return out


class Splits(unittest.TestCase):
    def _of(self, game: Game) -> Split:
        told = split(game.found, game.worn, {})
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
                self.assertEqual(split(game.found, game.worn, {}), "mixed")

    def test_every_skater_in_another_color_has_no_sides(self) -> None:
        for by_chance in (False, True):
            for seed in range(5):
                with self.subTest(seed=seed, by_chance=by_chance):
                    game = Game(
                        {A: _any_shade, B: _any_shade},
                        {},
                        seed=seed,
                        moments=HOUR,
                        by_chance=by_chance,
                    )
                    # Everybody shows a number, and none is one shade's alone.
                    reads = {
                        i: [(way.first / 10, i % 23, 0.95)] * 3 for i, way in game.found.items()
                    }
                    self.assertEqual(split(game.found, game.worn, reads), "mixed")

    def test_shades_that_make_five_a_side_by_luck_run_into_each_other(self) -> None:
        for seed in (1054, 1065):
            with self.subTest(seed=seed):
                game = Game({A: _any_shade, B: _any_shade}, {}, seed=seed, moments=HOUR)
                self.assertEqual(split(game.found, game.worn, {}), "close")

    def test_halves_of_the_film_that_tell_other_teams_have_no_sides(self) -> None:
        # Four shades, always five in the first two and five in the first and third: both
        # are two teams. By turns, for a third of two minutes, only one of them holds.
        shifts = []
        for shift in range(30):
            on = [2, 3, 3, 2] if shift % 2 else [3, 2, 2, 3]
            if shift % 3 == 0:
                on[0] -= 1
                on[1 + shift // 3 % 2] += 1
            shifts.append(tuple(on))
        self.assertEqual(split(*_shifts(*shifts), {}), "unsure")

    def test_the_teams_of_one_half_are_judged_on_the_other(self) -> None:
        # By turns for two minutes the first two shades are five, or the first and third.
        # Each is two teams where it was chosen, and none in the other half.
        one = (4, 1, 4, 1), (4, 1, 1, 4), (1, 4, 4, 1)
        other = tuple((a, c, b, d) for a, b, c, d in one)
        self.assertEqual(split(*_shifts(*(5 * (*one, *other))), {}), "mixed")

    def _shades(
        self, shades: Sequence[int], on: Sequence[tuple[int, ...]], reads: Reads
    ) -> list[int | None]:
        """The side of each shade, the first one's named 0."""
        found, cloth = _shifts(*on, shades=shades)
        told = split(found, cloth, reads)
        assert isinstance(told, Split), told
        shade = [n for some in on for n, many in enumerate(some) for _ in range(many)]
        of: dict[int, set[int | None]] = {}
        for ident, n in enumerate(shade, 1):
            of.setdefault(n, set()).add(told.side.get(ident))
        sides = [side for _, [side] in sorted(of.items())]
        first = next(side for side in sides if side is not None)
        return [None if side is None else side ^ first for side in sides]

    def test_officials_are_not_taken_for_a_shade_of_a_team(self) -> None:
        # One side in two shades, six in view with the goalie, and two officials: the
        # officials and one of the shades are nearer to five.
        shades, on = (20, 30, 55, 90), [(3, 3, 2, 5)] * 30
        self.assertIn(self._shades(shades, on, {})[2], (0, 1))
        dark, light = range(1, 11), range(11, 21)
        self.assertEqual(
            self._shades(shades, on, _reads((dark, dark, (), light), *on)), [0, 0, None, 1]
        )

    def test_a_pile_with_hardly_a_number_is_nobodys_though_it_makes_five(self) -> None:
        shades, on = (20, 35, 50, 90), [(4, 2, 1, 5)] * 30
        self.assertEqual(self._shades(shades, on, {}), [0, None, 0, 1])
        reads = dict(_reads((range(1, 11), range(11, 21), (), range(21, 31)), *on))
        for numbered, side in ((0, None), (6, None), (8, 0)):  # Of thirty.
            with self.subTest(numbered=numbered):
                some = {12 * n + 7: [(40.0 * n, 40 + n, 0.95)] * 3 for n in range(numbered)}
                self.assertEqual(self._shades(shades, on, {**reads, **some}), [0, None, side, 1])

    def test_a_shade_with_the_numbers_of_one_side_is_that_sides(self) -> None:
        shades, on = (20, 40, 90), [(4, 2, 5)] * 27 + [(3, 3, 5)] * 3
        dark, light = range(1, 11), range(11, 21)
        self.assertEqual(self._shades(shades, on, {}), [0, None, 1])
        self.assertEqual(self._shades(shades, on, _reads((dark, dark, light), *on)), [0, 0, 1])
        # Numbers that nobody wears elsewhere, or both sides do, say nothing of whose it is.
        self.assertEqual(
            self._shades(shades, on, _reads((dark, range(30, 40), light), *on)), [0, None, 1]
        )
        both = _reads((dark, dark, range(4, 21)), *on)
        self.assertEqual(self._shades(shades, on, both), [0, None, 1])

    def test_the_numbers_say_whose_a_shade_is_when_five_cannot(self) -> None:
        shades, on = (20, 40, 60, 90), [(4, 1, 2, 4)] * 27 + [(3, 3, 2, 4)] * 3
        dark, light = range(1, 11), range(11, 21)
        for wears, side in ((dark[:3], 0), (light[:3], 1)):
            with self.subTest(side=side):
                reads = _reads((dark, wears, (), light), *on)
                self.assertEqual(self._shades(shades, on, reads), [0, side, None, 1])

    def _small(
        self, wears: Sequence[int], dark: Sequence[int] = range(1, 11), *, together: bool = False
    ) -> int | None:
        """The side of a shade of its own, which by five a side is on the dark one: one man
        at a time, or three together in the last shifts."""
        one = [(5, 0, 2, 5), (4, 1, 2, 4), (4, 1, 2, 5)]
        on = one * 9 + ([(4, 3, 2, 3)] * 3 if together else one)
        shades = 20, 40, 47, 90
        self.assertEqual(self._shades(shades, on, {}), [0, 0, None, 1])
        reads = _reads((dark, wears, (), range(11, 21)), *on)
        a, side, official, b = self._shades(shades, on, reads)
        self.assertEqual((a, official, b), (0, None, 1))
        return side

    def test_the_number_of_one_person_moves_no_shade(self) -> None:
        # The light side wears 11 to 20 too, or 11 was read wrong.
        self.assertEqual(self._small((11,)), 0)
        self.assertEqual(self._small((*[11] * 9, 1)), 0)
        self.assertEqual(self._small((11, 12)), 0)
        self.assertEqual(self._small((*[11, 12] * 9, 13)), 0)  # The third in one shift only.
        # One man read as three numbers, one after the other.
        self.assertEqual(self._small((11, 12, 13)), 0)

    def test_the_numbers_of_three_who_are_on_the_ice_together_move_a_shade(self) -> None:
        self.assertEqual(self._small((11, 12), together=True), 0)
        self.assertEqual(self._small((11, 12, 13), together=True), 1)

    def test_a_number_read_wrong_now_and_then_does_not_hide_whose_a_shade_is(self) -> None:
        self.assertEqual(self._small((*[11, 12, 13] * 3, 1), together=True), 1)
        dark = (*[*range(1, 11)] * 6, 11, 12, 13)
        self.assertEqual(self._small((11, 12, 13), dark, together=True), 1)

    def test_officials_read_as_numbers_of_one_side_now_and_then_stay_nobodys(self) -> None:
        shades, on = (20, 90, 55), [(5, 5, 2)] * 30
        reads = _reads((range(1, 11), range(11, 21), ()), *on)
        some = {12 * n + 11: [(40.0 * n, 11 + n % 3, 0.95)] * 3 for n in range(10)}
        self.assertEqual(self._shades(shades, on, {**reads, **some}), [0, 1, None])

    def test_a_shade_first_worn_late_but_read_without_a_number_is_nobodys(self) -> None:
        shades, on = (20, 35, 50, 90), [(5, 2, 0, 5)] * 5 + [(4, 2, 1, 5)] * 25
        self.assertEqual(self._shades(shades, on, {}), [0, None, 0, 1])
        reads = _reads((range(1, 11), range(11, 21), (), range(21, 31)), *on)
        self.assertEqual(self._shades(shades, on, reads), [0, None, None, 1])

    def test_readings_that_are_unsure_or_do_not_agree_say_nothing(self) -> None:
        shades, on = (20, 40, 90), [(4, 2, 5)] * 30
        numbers = range(1, 11), range(1, 11), range(11, 21)
        self.assertEqual(self._shades(shades, on, _reads(numbers, *on, how=0.89)), [0, None, 1])
        reads = _reads(numbers, *on)
        mixed = {i: [*some, (some[0][0], 50, 0.95), (1, 60, 0.95)] for i, some in reads.items()}
        self.assertEqual(self._shades(shades, on, mixed), [0, None, 1])
        few = {i: some[:2] for i, some in reads.items()}
        self.assertEqual(self._shades(shades, on, few), [0, None, 1])

    def test_a_few_minutes_with_a_number_say_nothing(self) -> None:
        dark, light = (1, 2, 3), (4, 5, 6)
        for shades, on, wears, side in (
            ((20, 35, 50, 90), (4, 2, 1, 5), (dark, (7, 8, 9), (), light), [0, None, 0, 1]),
            ((20, 40, 90), (4, 2, 5), (dark, dark, light), [0, None, 1]),
        ):
            with self.subTest(on=on):
                reads = _reads(wears, *[on] * 30)
                self.assertNotEqual(self._shades(shades, [on] * 30, reads), side)
                few = {ident: some for ident, some in reads.items() if ident % 9 == 0}
                self.assertEqual(self._shades(shades, [on] * 30, few), side)

    def test_a_shade_worn_after_the_last_reading_is_still_a_teams(self) -> None:
        # The light changes when half of the film is read.
        shades, before, after = (20, 45, 70, 95), [(5, 2, 0, 5)] * 15, [(0, 2, 5, 5)] * 15
        reads = _reads((range(1, 11), (), (), range(11, 21)), *before)
        self.assertEqual(self._shades(shades, before + after, reads), [0, None, 0, 1])

    def test_a_team_that_never_shows_a_number_has_no_side(self) -> None:
        shades, on = (20, 90), [(5, 5)] * 30
        self.assertEqual(self._shades(shades, on, {}), [0, 1])
        self.assertEqual(
            split(*_shifts(*on, shades=shades), _reads((range(1, 11), ()), *on)), "mixed"
        )
        # Nor when only one pile has numbers, however many there are.
        on = [(5, 2, 1, 1, 1)] * 30
        found, worn = _shifts(*on, shades=(20, 50, 65, 80, 95))
        reads = _reads((range(1, 11), (), (), (), ()), *on)
        self.assertEqual(split(found, worn, reads), "mixed")

    def test_two_even_sides_with_too_many_in_a_third_cloth_have_no_sides(self) -> None:
        self.assertIsInstance(split(*_shifts(*[(4, 2, 4)] * 30), {}), Split)
        self.assertEqual(split(*_shifts(*[(4, 4, 4)] * 30), {}), "open")

    def test_the_teams_of_the_whole_film_are_judged_too(self) -> None:
        game = Game({A: _shade(88), B: _shade(24)}, {})
        fine: Any = (0.2, (5.0, 5.0), None)
        with mock.patch.object(teams, "weigh", side_effect=[fine, fine, (0.2, (5, 3), "uneven")]):
            self.assertEqual(split(game.found, game.worn, {}), "uneven")

    def test_a_few_minutes_have_no_half_to_judge_by(self) -> None:
        game = Game({A: _shade(88), B: _shade(24)}, {}, moments=6 * MINUTE)
        self.assertEqual(split(game.found, game.worn, {}), "short")

    def test_a_warm_up_has_no_sides(self) -> None:
        # All twenty are out there at once.
        a, b = (Game({A: _shade(88), B: _shade(24)}, {}, seed=n) for n in (1, 2))
        found = {**a.found, **{i + 1000: way for i, way in b.found.items()}}
        worn = {**a.worn, **{i + 1000: some for i, some in b.worn.items()}}
        self.assertEqual(split(found, worn, {}), "short")

    def test_no_cloth_and_no_paths_have_no_sides(self) -> None:
        game = Game({A: _shade(88), B: _shade(24)}, {})
        self.assertEqual(split(game.found, {}, {}), "short")
        self.assertEqual(split({}, {}, {}), "short")

    def test_the_same_game_gives_the_same_sides_in_any_order(self) -> None:
        game = Game({A: _shade(60), B: _shade(48), OFFICIAL: _shade(75)}, {A: GRAY, B: GRAY})
        first = self._of(game)
        self.assertEqual(split(game.found, game.worn, {}), first)
        found = dict(reversed(game.found.items()))
        self.assertEqual(split(found, dict(reversed(game.worn.items())), {}), first)

    def test_a_side_has_a_colors_name_only_if_its_cloth_has_it_and_the_others_has_not(self) -> None:
        # The light team's name and the dark one's.
        for light, dark, codes in (
            (WHITE, NAVY, (WHITE, NAVY)),
            (WHITE, 0, (WHITE, DARKER)),
            (GRAY, 0, (GRAY, DARKER)),
            (0, BLACK, (BLACK, LIGHTER)),
            (BLACK, BLACK, UNNAMED),
            (NAVY, BLACK, UNNAMED),  # Taken for one another.
            (0, 0, UNNAMED),
        ):
            with self.subTest(light=light, dark=dark):
                game = Game({A: _shade(50), B: _shade(30)}, {A: light, B: dark})
                told = self._tells(game)
                self.assertEqual(told.codes, codes)
                of = {game.team[ident]: codes[side] for ident, side in told.side.items()}
                self.assertEqual(of, {A: light if light in codes else LIGHTER, B: of[B]})
                self.assertIn(of[B], (dark, DARKER))

    def test_a_name_only_some_of_a_side_have_is_not_the_sides(self) -> None:
        for of_ten, others, named in ((6, 0, True), (4, 0, False), (6, 2, False)):
            with self.subTest(of_ten=of_ten, others=others):
                game = Game({A: _shade(88), B: _shade(24)}, {})
                for ident, team in game.team.items():
                    n = 4 * (of_ten if team == B else others)
                    game.worn[ident] = [
                        (BLACK if k < n else 0, trunk)
                        for k, (_, trunk) in enumerate(game.worn[ident])
                    ]
                self.assertEqual(self._of(game).codes, (BLACK, LIGHTER) if named else UNNAMED)

    def test_who_took_no_part_has_the_side_his_cloth_is_clearly_nearer_to(self) -> None:
        game = Game({A: _shade(88), B: _shade(24)}, {A: WHITE, B: BLACK})
        first = self._tells(game)
        there = {kind: Way(0, MOMENTS - 1, [np.arange(MOMENTS)], kind) for kind in ("goalie",)}
        self.assertEqual(there["goalie"].reach, 0)
        for kind, shade, side in (
            ("goalie", 84, 0),
            ("goalie", 30, 1),
            ("goalie", 56, None),  # Between the two.
            ("skater", 30, 1),  # Hardly moves.
            ("official", 30, None),
        ):
            with self.subTest(kind=kind, shade=shade):
                way = Way(0, MOMENTS - 1, [np.arange(MOMENTS)], kind=kind, sure=70)
                worn = {**game.worn, 900: [(0, _trunk(shade))] * 9}
                told = split({**game.found, 900: way}, worn, {})
                assert isinstance(told, Split), told
                self.assertEqual(told.side.pop(900, None), side)
                # And he changes nothing of the choice or its judgment.
                self.assertEqual(told, first)
        worn = {**game.worn, 900: [(0, _trunk(84))] * 4}
        unseen = split({**game.found, 900: way}, worn, {})
        self.assertEqual(unseen, first)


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
        told = told_paths(looks, game.found, game.worn, {})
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
        told = told_paths(looks, game.found, {}, {})
        self.assertEqual((told.sides, told.by_cloth, told.why), ({"a": 1, "b": NAVY}, False, ()))
        self.assertIs(told.looks, looks)
        self.assertEqual(
            {i: side for i, _, _, side, *_ in told.rows},
            {i: "ab"[team] for i, team in game.team.items()},
        )

    def _with_goalies(self, names: dict[int, int], *goalies: tuple[int, int]) -> list[str | None]:
        """The side of each goalie, in cloth so light and with a name, or 0 for none."""
        game = Game({A: _shade(88), B: _shade(24)}, names)
        looks = game.looks(names)
        for ident, (shade, name) in enumerate(goalies, 901):
            game.found[ident] = Way(0, MOMENTS - 1, [np.arange(MOMENTS)], kind="goalie", sure=70)
            game.worn[ident] = [(name, _trunk(shade))] * 40
            for _, spots in looks:
                spots.extend(map_spots([[ident, 0, 0, 40, 90, 0, 0, -1, 0, name]]))
        told = told_paths(looks, game.found, game.worn, {})
        self.assertTrue(told.by_cloth)
        side = {row[0]: row[3] for row in told.rows}
        cloth = {side[i]: {name for name, _ in told.worn[i]} for i in (901, 902)}
        self.assertEqual(cloth, {n: {told.sides[n]} for n in "ab"})
        return [side[ident] for ident in range(901, 901 + len(goalies))]

    def test_a_goalie_has_the_side_of_his_cloth_where_a_side_has_no_name(self) -> None:
        said = self._with_goalies({A: WHITE}, (84, WHITE), (30, 0), (56, 0), (56, WHITE))
        self.assertEqual(said, ["a", "b", None, None])

    def test_a_goalies_own_name_tells_where_both_sides_have_one(self) -> None:
        names = {A: WHITE, B: BLACK}
        # The last three: nearer to the other's cloth, without a name, in nobody's color.
        said = self._with_goalies(names, (84, WHITE), (30, BLACK), (30, WHITE), (84, 0), (84, NAVY))
        self.assertEqual(said, ["a", "b", "a", None, None])

    def test_names_stay_where_nothing_speaks_against_them(self) -> None:
        names = {A: WHITE, B: NAVY}
        few = Game({A: _shade(88), B: _shade(24)}, names)
        # Most of the dark team has no name.
        few.team = {i: 3 if t == B and i % 3 else t for i, t in few.team.items()}
        cases = {"few with a name": few}
        for on in (3, 4):
            game = Game({A: _shade(88), B: _shade(24)}, names)
            game.found, game.worn = _shifts(*[(on, on)] * 15)
            game.team = {i: (i - 1) // on % 2 for i in game.found}
            cases[f"{on} on {on}"] = game
        clip = Game({A: _shade(88), B: _shade(24)}, names)
        clip.found = {i: way for i, way in clip.found.items() if way.last < 500}
        clip.team = {i: clip.team[i] for i in clip.found}
        cases["less than a minute"] = clip
        for what, game in cases.items():
            with self.subTest(what):
                told = told_paths(game.looks(names), game.found, {}, {})
                self.assertEqual((told.sides, told.why), ({"a": WHITE, "b": NAVY}, ()))
                side = {i: "ab"[t] for i, t in game.team.items() if t < 2}
                self.assertEqual({row[0]: row[3] for row in told.rows if row[3]}, side)

    def test_names_that_anybody_has_give_no_sides(self) -> None:
        names = {A: WHITE, B: NAVY}
        game = Game({A: _shade(88), B: _shade(24)}, names)
        dealt = np.random.default_rng(1).integers(0, 2, len(game.team)).tolist()
        game.team = dict(zip(game.team, dealt, strict=True))
        told = told_paths(game.looks(names), game.found, {}, {})
        self.assertEqual(told.sides, {"a": None, "b": None})
        self.assertEqual({row[3] for row in told.rows}, {None})
        self.assertEqual(told.why, ("short", "mixed"))

    def test_one_side_that_skated_much_more_is_lopsided(self) -> None:
        def skated(a: int, b: int) -> list[Any]:
            sides = (("a", a), ("b", b), (None, 900))
            return [{"side": side, "on": 100, "off": 99 + n} for side, n in sides]

        self.assertFalse(lopsided(skated(300, 400)))
        self.assertTrue(lopsided(skated(400, 299)))
        self.assertTrue(lopsided(skated(400, 0)))


if __name__ == "__main__":
    unittest.main()
