"""The sums on drawn games, each number worked out by hand. No film."""

from __future__ import annotations

import json
import resource
import sys
import time
import unittest
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from typing import Any
from unittest.mock import patch

from record_made_up import made_up, steps
from vision.record import tally as tallying
from vision.record.carry import NumberRow
from vision.record.form import (
    MINUTE,
    RATE,
    Clock,
    StatList,
    Tally,
    check_part,
    made,
    read_stats,
)
from vision.record.judge import open_record
from vision.record.tally import tally

HEAD = made_up()[0]

TEAM = ("spread", "long_wide", "lines", "faceoffs", "ready")
FIRST = (*TEAM, "shift", "shifts", "ice", "rest", "double", "together")
SECOND = ("crowd", "still", "late", "distance", "top", "sprints", "pace", "long", "third", "goalie")


def listed(*ids: str) -> StatList:
    """The real list with these ids alone, those it holds."""
    stats = read_stats()
    return {**stats, "stats": [one for one in stats["stats"] if one["id"] in ids]}


type At = Callable[[int], tuple[float, float, float]]  # Moment to x, y and speed.


def still(x: float, y: float, speed: float) -> At:
    return lambda _: (x, y, speed)


class Game:
    """One shift a path, over drawn places and speeds."""

    def __init__(self, moments: int = 600) -> None:
        self.moments = moments
        self.paths: list[Any] = []
        self.shifts: list[Any] = []
        self.numbers: list[NumberRow] = []
        self.places: dict[int, list[Any]] = {n: [] for n in range((moments - 1) // MINUTE + 1)}
        self.moves: dict[int, list[Any]] = {n: [] for n in self.places}

    def add(
        self,
        id: int,
        at: At,
        on: int = 0,
        off: int | None = None,
        *,
        side: str = "a",
        kind: str = "skater",
        number: int | None = None,
        sure: int = 99,
        kind_sure: int = 99,
        how: Callable[[int], str] = lambda _: "s",
    ) -> Game:
        off = self.moments - 1 if off is None else off
        self.paths.append((id, kind, kind_sure, side, 99, on, off))
        self.shifts.append(
            {
                "id": id,
                "side": side,
                "kind": kind if kind != "unknown" else "skater",
                "on": on,
                "off": off,
                "parts": [[id, on, off]],
                "sure": [[sure, off - on + 1]],
                "fill": [],
            }
        )
        self.numbers.append(NumberRow(id, number or id, 1, 30, sure, on, off))
        for n in self.places:
            some = range(max(on, n * MINUTE), min(off + 1, (n + 1) * MINUTE))
            if not some:
                continue
            xs, ys, speeds = zip(*(at(m) for m in some), strict=True)
            start = some[0] - n * MINUTE
            self.places[n].append(
                {
                    "id": id,
                    "from": start,
                    "x": steps([round(x * 10) for x in xs]),
                    "y": steps([round(y * 10) for y in ys]),
                    "how": "".join(how(m) for m in some),
                    "off": [15] * len(some),
                }
            )
            self.moves[n].append(
                {
                    "id": id,
                    "from": start,
                    "speed": [round(s * 10) for s in speeds],
                    "speedOff": [5] * len(some),
                    "accel": [0] * len(some),
                    "accelOff": [5] * len(some),
                }
            )
        return self

    def tally(self, stats: StatList, clock: Clock | None) -> Tally:
        head: Any = {**HEAD, "seconds": self.moments / RATE}
        places = made({"code": "drawn"}, {}, len(self.places))
        of_places = {"places": places["make"]}
        head["parts"] = {
            "places": places,
            "movement": made({"code": "drawn"}, of_places, len(self.moves)),
            "paths": made({"code": "drawn"}, of_places, 1),
        }
        record = open_record(head, {"places": self.places, "movement": self.moves})
        out = tally(
            record,
            head,
            self.shifts,
            clock,
            stats,
            numbers=self.numbers,
            paths=self.paths,
        )
        check_part("tally", json.loads(json.dumps(out)), head)
        return out


def clocked(*ids: str) -> StatList:
    """The list with the shapes needing a clock."""
    stats = listed(*ids)
    stats["stats"] = [{**one, "needs": [*one["needs"], "clock"]} for one in stats["stats"]]
    return stats


def play(*periods: tuple[int, int], stop: int = 50) -> Clock:
    """Each period starts with a wait at the middle dot."""
    return {
        "periods": [{"from": a, "to": b, "left": None} for a, b in periods],
        "stops": [
            {"from": a, "to": a + stop - 1, "dot": 0, "why": None, "sure": 90} for a, _ in periods
        ],
    }  # type: ignore[typeddict-item]


def five(game: Game, **more: Any) -> Game:
    """Five of side a and their goalie, all standing where they are, each at a set speed."""
    for id, x, y, speed in (
        (1, 50, 40, 2),
        (2, 55, 40, 8),
        (3, 100, 40, 15),
        (4, 150, 40, 20),
        (5, 150, 70, 12),
    ):
        game.add(id, still(x, y, speed), **more)
    return game.add(6, still(10, 42, 4), kind="goalie", **more)


def rows(out: Tally) -> dict[tuple[int, int, str], tuple[int, int]]:
    return {(s, p, out["keys"][k]): (top, bottom) for s, p, k, top, bottom in out["rows"]}


def bins(out: Tally) -> dict[tuple[int, int, str], dict[int, int]]:
    return {
        (s, p, out["keys"][k]): {i: n for i, n in enumerate(counts) if n}
        for s, p, k, counts in out["bins"]
    }


ONE = play((0, 599))


class TeamTests(unittest.TestCase):
    """Passes with the list holding the first group alone."""

    def setUp(self) -> None:
        self.out = five(Game()).tally(listed(*FIRST), ONE)

    def test_every_number_of_a_drawn_game(self) -> None:
        expected = {(0, 1, "ready"): (1, 5)}
        expected |= {(t, 1, f"dot{n}"): (int(n == 0), 1) for t in (0, -1) for n in range(9)}
        for id in range(1, 7):
            expected[id, 1, "shifts"] = (1, 1)
            expected[id, 1, "ice"] = (600, 1)
        self.assertEqual(rows(self.out), expected)
        # Middle of the distances from the common middle 49.4, length 100, width 30, gap 50.
        self.assertEqual(
            bins(self.out),
            {
                (0, 1, "spread"): {12: 550},
                (0, 1, "length"): {10: 550},
                (0, 1, "width"): {3: 550},
                (0, 1, "gap"): {10: 550},
            },
        )
        self.assertEqual(self.out["list"], read_stats()["version"])

    def test_the_list_decides(self) -> None:
        out = five(Game()).tally(listed("ice"), ONE)
        self.assertEqual(out["keys"], ["ice"])
        self.assertEqual({k for _, _, k in rows(out)}, {"ice"})
        self.assertEqual(out["bins"], [])

    def test_a_mirrored_game_gives_the_same_rows_with_the_teams_changed(self) -> None:
        def drawn(one: str, two: str) -> Tally:
            game = five(Game(), side=one)
            for id, x in enumerate((60, 90, 120, 130, 170), 11):
                game.add(id, still(x, 20, 1), side=two)
            return game.tally(listed(*FIRST, *SECOND), ONE)

        first, mirrored = drawn("a", "b"), drawn("b", "a")
        other = {0: -1, -1: 0}
        for read in (rows, bins):
            changed = {(other.get(s, s), p, k): v for (s, p, k), v in read(first).items()}
            self.assertEqual(read(mirrored), changed)
        self.assertNotEqual(rows(first)[0, 1, "ready"], rows(first)[-1, 1, "ready"])

    def test_no_clock_no_live_numbers(self) -> None:
        out = five(Game()).tally(listed("faceoffs", "ready", "shifts", "ice"), None)
        self.assertEqual({k for _, _, k in rows(out)}, {"shifts", "ice"})

    def test_a_shape_the_list_gives_a_clock_is_not_made_without_one(self) -> None:
        out = five(Game()).tally(clocked("spread", "long_wide", "lines"), None)
        self.assertEqual(bins(out), {})

    def test_a_shift_from_the_boards(self) -> None:
        game = Game().add(9, still(100, 40, 1))
        for id, on, off in ((1, 100, 399), (2, 460, 559)):
            ends = (on, off)
            game.add(id, lambda m, e=ends: (50, 2 if m in e else 40, 5), on, off, number=17)
        out = game.tally(listed("shift", "rest", "double", "together"), ONE)
        # 29.9 and 9.9 seconds. Rest and time together are read from the shifts.
        self.assertEqual(bins(out), {(1, 1, "shift"): {2: 1}, (2, 1, "shift"): {0: 1}})
        self.assertEqual(rows(out), {})

    def test_whole_shifts_of_a_team_count_only_among_four_skaters(self) -> None:
        def change(skaters: int) -> Game:
            game = Game().add(20, still(100, 40, 1), side="b")
            for id in range(1, skaters + 1):
                game.add(id, lambda m: (50, 2 if m in (100, 399) else 40, 5), 100, 399)
            game.add(30, lambda m: (50, 2 if m in (100, 399) else 40, 5), 100, 399, kind="goalie")
            return game

        def of_team(game: Game) -> dict[tuple[int, int, str], dict[int, int]]:
            out = bins(game.tally(listed("shift", "team_shift"), ONE))
            return {k: v for k, v in out.items() if k[0] <= 0}

        self.assertEqual(of_team(change(3)), {})
        # Four of side a, their goalie not counted.
        self.assertEqual(of_team(change(4)), {(0, 1, "shift"): {2: 4}})

    def test_a_team_is_seen_from_four_skaters_on(self) -> None:
        def told(skaters: int) -> dict[str, tuple[int, int]]:
            game = Game()
            for id in range(1, skaters + 1):
                game.add(id, still(50, 40, 1))
            out = rows(game.tally(listed("play"), ONE))
            return {k[2]: v for k, v in out.items() if k[0] == 0}

        self.assertEqual(told(3), {"play": (0, 550)})
        self.assertEqual(told(4)["play"], (550, 550))

    def test_the_halves_of_a_game_add_up_to_the_whole(self) -> None:
        def half(game: Game, first: int, on: int, off: int) -> None:
            for n, x in enumerate((50, 55, 100, 150, 160)):
                game.add(first + n, still(x, 40, n * 4), on, off, number=first + n)

        whole, one, two = Game(1200), Game(1200), Game(1200)
        half(whole, 1, 0, 599), half(whole, 11, 600, 1199)
        half(one, 1, 0, 599), half(two, 11, 600, 1199)
        stats = listed(*FIRST, *(i for i in SECOND if i not in ("late", "long")))
        clock = play((0, 599), (600, 1199))
        first = {"periods": clock["periods"][:1], "stops": clock["stops"][:1]}
        second = {"periods": [{"from": 600, "to": 1199, "left": None}], "stops": clock["stops"][1:]}
        # The first half ends before the same line-up, with no faceoff of its own.
        lineup = {"from": 600, "to": 599, "dot": None, "why": None, "sure": 90}
        first["stops"] = [*first["stops"], lineup]
        a, b = one.tally(stats, first), two.tally(stats, second)  # type: ignore[arg-type]
        added: dict[tuple[int, int, str], tuple[int, int]] = rows(a)
        for (shift, period, key), (top, bottom) in rows(b).items():
            # A clock of the second half alone calls it the first period.
            period = 2 if period == 1 else period
            was = added.get((shift, period, key), (0, 0))
            added[shift, period, key] = (was[0] + top, was[1] + bottom)
        self.assertEqual(added, rows(whole.tally(stats, clock)))

    def test_an_official_and_street_clothes_never_count(self) -> None:
        game = five(Game())
        game.add(20, still(60, 40, 9), kind="official", side=None)  # type: ignore[arg-type]
        game.add(21, still(52, 41, 9), kind="other", kind_sure=95)
        out = game.tally(listed(*FIRST, *SECOND), ONE)
        clean = five(Game()).tally(listed(*FIRST, *SECOND), ONE)
        self.assertEqual(rows(out), rows(clean))
        self.assertEqual(bins(out), bins(clean))

    def test_filled_in_moments_change_nothing_of_the_team(self) -> None:
        def drawn(nonsense: float) -> Tally:
            def at(m: int) -> tuple[float, float, float]:
                return (nonsense, 9, 30) if 100 <= m < 200 else (60, 40, 5)

            game = five(Game())
            game.add(7, at, how=lambda m: "f" if 100 <= m < 200 else "s", side="b")
            return game.tally(listed(*FIRST), ONE)

        self.assertEqual(drawn(0), drawn(190))

    def test_somebody_unsure_is_on_the_ice_on_no_side(self) -> None:
        unsure: list[dict[str, Any]] = [
            {"side": None},
            {"kind": "unknown", "kind_sure": 40},
            {"kind": "skater", "kind_sure": 40},
            {"kind": "official", "kind_sure": 60, "side": None},
        ]
        for more in unsure[:3]:
            game = Game()
            for id, x in enumerate((50, 55, 100, 150), 1):
                game.add(id, still(x, 40, 2))
            out = game.add(5, still(160, 70, 2), **more).tally(listed(*FIRST), ONE)
            self.assertEqual(bins(out), {}, more)
        # Somebody taken for an official by their shirt is not waited for.
        out = five(Game()).add(20, still(60, 60, 2), **unsure[3]).tally(listed(*FIRST), ONE)
        self.assertEqual(bins(out)[0, 1, "spread"], {12: 550})

    def test_an_unsure_one_beside_five_of_ours_leaves_nothing_out(self) -> None:
        out = five(Game()).add(7, still(60, 70, 2), 100, 199, side=None).tally(listed(*FIRST), ONE)  # type: ignore[arg-type]
        self.assertEqual(bins(out)[0, 1, "spread"], {12: 550})

    def test_an_unsure_one_beside_four_leaves_those_moments_out(self) -> None:
        def drawn(off: int) -> Tally:
            game = Game()
            for id, x in enumerate((50, 55, 100, 150), 1):
                game.add(id, still(x, 40, 2))
            game.add(7, still(60, 70, 2), 100, off, side=None)  # type: ignore[arg-type]
            return game.tally(listed("spread"), ONE)

        self.assertEqual(sum(bins(drawn(199))[0, 1, "spread"].values()), 450)
        # Unsure for over a fifth of the period: nothing is told of it.
        self.assertEqual(bins(drawn(219)), {})

    def test_staff_beside_four_leaves_nothing_out(self) -> None:
        game = Game()
        for id, x in enumerate((50, 55, 100, 150), 1):
            game.add(id, still(x, 40, 2))
        game.add(7, still(60, 2, 0), side=None, kind="other")  # type: ignore[arg-type]
        self.assertEqual(sum(bins(game.tally(listed("spread"), ONE))[0, 1, "spread"].values()), 550)

    def test_a_shape_waits_for_every_skater_on_the_ice(self) -> None:
        game = Game()
        for id, x in enumerate((50, 55, 100, 150), 1):
            game.add(id, still(x, 40, 2))
        game.add(5, still(190, 70, 2), how=lambda m: "f" if 100 <= m < 200 else "s")
        out = game.tally(listed("spread", "long_wide", "lines"), ONE)
        self.assertEqual({k: sum(v.values()) for (_, _, k), v in bins(out).items()},
                         dict.fromkeys(("spread", "length", "width", "gap"), 450))  # fmt: skip

    def test_ready_needs_every_one_of_the_last_moments(self) -> None:
        # The puck drops at 49. One skater was not seen in one of the ten moments, one was fast.
        game = Game().add(1, still(50, 40, 1))
        game.add(2, still(70, 40, 1), how=lambda m: "f" if m == 45 else "s")
        game.add(3, lambda m: (90, 40, 9 if m == 45 else 1))
        self.assertEqual(rows(game.tally(listed("ready"), ONE))[0, 1, "ready"], (1, 2))

    def test_the_warm_up_is_not_ice_time(self) -> None:
        game = Game(1200).add(9, still(100, 70, 1))  # Never at a door: the film is seen.
        game.add(1, lambda m: (50, 2 if m in (100, 399) else 40, 5), 100, 399)
        game.add(2, lambda m: (90, 2 if m in (390, 899) else 40, 5), 390, 899)
        out = game.tally(listed("shifts", "ice", "shift"), play((600, 1199)))
        kept = {k: v for k, v in rows(out).items() if k[0] != 9}
        self.assertEqual(kept, {(2, 1, "shifts"): (1, 1), (2, 1, "ice"): (300, 1)})
        self.assertEqual(bins(out), {(2, 1, "shift"): {2: 1}})

    def test_a_dot_without_a_faceoff_is_a_nought(self) -> None:
        clock = play((0, 599))
        clock["stops"].append({**clock["stops"][0], "from": 300, "to": 309, "dot": 4})
        out = rows(Game().add(1, still(50, 40, 1)).tally(listed("faceoffs"), clock))
        counted = {0: 1, 4: 1}
        expected = {(t, 1, f"dot{n}"): (counted.get(n, 0), 2) for t in (0, -1) for n in range(9)}
        self.assertEqual(out, expected)

    def test_too_many_rows_leave_out_the_last_shifts_and_keep_the_team(self) -> None:
        game = five(Game())
        stats = listed("faceoffs", "shifts", "ice")
        whole = game.tally(stats, ONE)
        with patch.object(tallying, "MAX_ROWS", len(whole["rows"]) - 1):
            out = game.tally(stats, ONE)
        self.assertEqual({s for s, *_ in out["rows"]}, {-1, 0, 1, 2, 3, 4, 5})
        self.assertEqual(rows(out), {k: v for k, v in rows(whole).items() if k[0] != 6})


class MoreTests(unittest.TestCase):
    """The second group: each number of a player worked out by hand."""

    def setUp(self) -> None:
        self.out = rows(five(Game()).tally(listed(*SECOND), ONE))

    def of(self, key: str) -> list[tuple[int, int] | None]:
        return [self.out.get((id, 1, key)) for id in range(1, 6)]

    def test_distance_still_and_pace(self) -> None:
        self.assertEqual(self.of("speed"), [(v * 5500, 550) for v in (2, 8, 15, 20, 12)])
        self.assertEqual(self.of("still"), [(550, 550), *[(0, 550)] * 4])
        for key, ids in (("slow", [2]), ("middle", [3, 5]), ("fast", [4])):
            self.assertEqual(self.of(key), [(550 * (i in ids), 550) for i in range(1, 6)], key)
        self.assertEqual(self.out[6, 1, "goalie"], (22000, 550))

    def test_crowd_top_and_sprints(self) -> None:
        self.assertEqual(self.of("apart"), [(0, 550), (0, 550), *[(550, 550)] * 3])
        # The first two stand 5 ft apart, too near to take a speed from.
        self.assertEqual(self.of("top"), [None, None, (145, 1), (195, 1), (115, 1)])
        self.assertEqual(self.of("sprints"), [None, None, (0, 550), (1, 550), (0, 550)])

    def test_a_teammate_nobody_placed_leaves_apart_untold(self) -> None:
        game = Game().add(1, still(50, 40, 5)).add(2, still(150, 40, 5))
        game.add(3, still(0, 0, 0), how=lambda _: "f")
        out = rows(game.tally(listed("crowd"), ONE))
        self.assertNotIn((1, 1, "apart"), out)

    def test_the_margin_leaves_out_the_glide_to_a_line_up(self) -> None:
        def at(m: int) -> tuple[float, float, float]:
            return 50, 40, 2 if 280 <= m < 400 else 10

        clock = play((0, 599))
        clock["stops"].append({**clock["stops"][0], "from": 400, "to": 449})
        out = rows(Game().add(1, at).tally(listed("distance", "still"), clock))
        # Live from 50, nothing from 250 to the line-up at 400, live again from 450.
        self.assertEqual(out[1, 1, "speed"], (35000, 350))
        self.assertEqual(out[1, 1, "still"], (0, 350))

    def test_top_and_sprints_need_no_clock(self) -> None:
        out = rows(five(Game()).tally(listed(*SECOND), None))
        self.assertEqual({k for _, _, k in out}, {"top", "sprints"})
        self.assertEqual(out[4, 0, "sprints"], (1, 600))

    def test_early_late_and_long_of_a_shift_from_the_boards(self) -> None:
        def at(m: int) -> tuple[float, float, float]:
            return 50, 2 if m in (10, 899) else 40, 10 if m < 411 else 6

        game = Game(1200).add(9, still(100, 40, 1)).add(1, at, 10, 899)
        out = rows(game.tally(listed("late", "long"), play((0, 1199), stop=10)))
        self.assertEqual(out[1, 1, "early"], (30000, 300))
        self.assertEqual(out[1, 1, "late"], (489 * 60, 489))
        self.assertEqual(out[1, 1, "long"], (289 * 60, 289))
        self.assertNotIn((9, 1, "early"), out)

    def test_filled_in_moments_and_moments_under_the_bar_change_nothing(self) -> None:
        def drawn(nonsense: float, under: float) -> Tally:
            def at(m: int) -> tuple[float, float, float]:
                return (nonsense, 9, 30) if 100 <= m < 200 else (50, 40, 5)

            game = five(Game())
            game.add(7, at, how=lambda m: "f" if 100 <= m < 200 else "s")
            # Seen, but not surely them: their own numbers stay empty.
            game.add(8, still(60, 60, under), sure=60)
            return game.tally(listed(*SECOND), ONE)

        first = drawn(0, 3)
        self.assertEqual(first, drawn(190, 25))
        self.assertFalse([r for r in first["rows"] if r[0] == 8])
        self.assertEqual(rows(first)[7, 1, "speed"], (450 * 50, 450))

    def test_somebody_unsure_nearby_leaves_apart_untold(self) -> None:
        def drawn(x: float, **more: Any) -> tuple[int, int] | None:
            game = Game().add(1, still(50, 40, 5)).add(2, still(150, 40, 5))
            game.add(3, still(x, 40, 5), **more)
            return rows(game.tally(listed("crowd"), ONE)).get((1, 1, "apart"))

        for more in ({"side": None}, {"kind": "unknown", "kind_sure": 40}):
            self.assertIsNone(drawn(53, **more), more)
            self.assertIsNone(drawn(53, how=lambda _: "f", **more), more)
            self.assertEqual(drawn(90, **more), (550, 550), more)

    def test_a_missed_look_does_not_split_a_sprint(self) -> None:
        def sprints(how: str, speed: float = 20, long: int = 40) -> tuple[int, int]:
            at = lambda m: (50, 40, speed if 100 <= m < 100 + long else 5)
            gap = lambda m: how[m - 118] if 0 <= m - 118 < len(how) else "s"
            game = Game().add(1, at, how=gap)
            return rows(game.tally(listed("sprints"), None))[1, 0, "sprints"]

        self.assertEqual(sprints("www"), (1, 597))
        self.assertEqual(sprints("wwwwwwww"), (1, 592))
        # Too long to have been worked out, or filled in.
        self.assertEqual(sprints("wwwwwwwww"), (2, 591))
        self.assertEqual(sprints("fff"), (2, 597))
        # Nine moments seen and three worked out are not a second seen.
        at = lambda m: (50, 40, 20 if 100 <= m < 112 else 5)
        game = Game().add(1, at, how=lambda m: "w" if 105 <= m < 108 else "s")
        self.assertEqual(rows(game.tally(listed("sprints"), None))[1, 0, "sprints"], (0, 597))

    def test_a_worked_out_look_is_in_no_best_second(self) -> None:
        at = lambda m: (50, 40, 20 if 100 <= m < 112 else 5)
        game = Game().add(1, at, how=lambda m: "w" if 105 <= m < 108 else "s")
        self.assertEqual(rows(game.tally(listed("top"), None))[1, 0, "top"], (45, 1))

    def test_out_and_back_behind_another_is_neither_still_nor_moving(self) -> None:
        # At 12 ft/s for 1.6 s: a straight way between the two sights would say they stood.
        def counted(how: str) -> dict[tuple[int, int, str], tuple[int, int]]:
            at = lambda m: (50.0, 40.0, 0.0 if 200 <= m < 216 else 12.0)
            game = Game().add(1, at, how=lambda m: how if 200 <= m < 216 else "s")
            return rows(game.tally(listed("distance", "still"), ONE))

        seen = counted("s")
        for how in "wf":
            got = counted(how)
            for key, top, bottom in (("still", 16, 16), ("speed", 0, 16)):
                was = seen[1, 1, key]
                self.assertEqual(got[1, 1, key], (was[0] - top, was[1] - bottom))

    def test_no_speed_is_taken_near_another_skater(self) -> None:
        def drawn(apart: float, **more: Any) -> dict[tuple[int, int, str], tuple[int, int]]:
            game = Game().add(1, still(50, 40, 20))
            game.add(2, lambda m: (50 + (apart if 100 <= m < 500 else 40), 40, 5), **more)
            return rows(game.tally(listed("top", "sprints"), None))

        for more in ({}, {"side": "b"}, {"side": None}):
            out = drawn(5, **more)
            # One sprint before they meet, and the moments near them are not counted.
            self.assertEqual(out[1, 0, "sprints"], (1, 200), more)
            self.assertEqual(out[1, 0, "top"], (195, 1), more)
        self.assertEqual(drawn(7)[1, 0, "sprints"], (1, 600))
        # A goalie is nobody to swap with.
        self.assertEqual(drawn(5, kind="goalie")[1, 0, "sprints"], (1, 600))

    def test_a_shift_at_the_films_edge_is_not_whole(self) -> None:
        def drawn(on: int, off: int) -> dict[tuple[int, int, str], dict[int, int]]:
            game = Game().add(9, still(100, 40, 1))
            game.add(1, lambda m: (50, 2 if m in (on, off) else 40, 5), on, off)
            return bins(game.tally(listed("shift"), None))

        self.assertTrue(drawn(100, 499))
        self.assertEqual(drawn(0, 499), {})
        self.assertEqual(drawn(100, 599), {})

    def test_the_early_speed_is_that_of_the_shifts_that_last(self) -> None:
        def at(m: int) -> tuple[float, float, float]:
            return 50, 2 if m in (10, 899) else 40, 10

        def short(m: int) -> tuple[float, float, float]:
            return 150, 2 if m in (10, 359) else 40, 20

        def between(m: int) -> tuple[float, float, float]:
            return 100, 2 if m in (10, 509) else 40, 15

        game = Game(1200).add(9, still(100, 70, 1)).add(1, at, 10, 899)
        game.add(2, short, 10, 359).add(3, between, 10, 509)
        clock = play((0, 1199), stop=10)

        def early(*ids: str) -> set[int]:
            return {s for s, _, k in rows(game.tally(listed(*ids), clock)) if k == "early"}

        # After 40 s: the first and third shift. After 60 s: the first alone.
        self.assertEqual(early("late"), {1, 3})
        self.assertEqual(early("long"), {1})
        self.assertEqual(early("late", "long"), {1, 3})


def long_game() -> tuple[float, int, int]:
    """75 minutes added up: the processor's seconds, the rows, the peak in bytes."""
    moments = 75 * MINUTE
    game = Game(moments)
    for n in range(12):
        game.add(
            n + 1,
            lambda m, n=n: (20 + 12 * n + m % 50 / 10, 10 + 5 * n, m % 21),
            side="ab"[n % 2],
            kind="goalie" if n >= 10 else "skater",
        )
    began = time.process_time()
    out = game.tally(listed(*FIRST, *SECOND), play((0, moments - 1)))
    seconds = time.process_time() - began
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return seconds, len(out["rows"]), peak * (1 if sys.platform == "darwin" else 1024)


class LongGameTests(unittest.TestCase):
    def test_75_minutes_in_time_and_memory(self) -> None:
        # In a process of its own: a peak is of a process's whole life.
        with ProcessPoolExecutor(1, mp_context=get_context("spawn")) as own:
            seconds, rows, peak = own.submit(long_game).result()
        self.assertLess(seconds, 60)
        self.assertTrue(rows)
        self.assertLess(peak, 2**30)


if __name__ == "__main__":
    unittest.main()
