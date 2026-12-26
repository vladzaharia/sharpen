"""The sums on drawn games, each number worked out by hand. No film."""

from __future__ import annotations

import json
import resource
import sys
import time
import unittest
from collections.abc import Callable
from typing import Any

from record_made_up import made_up, steps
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

TEAM = ("spread", "long_wide", "lines", "change", "faceoffs", "ready")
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
        expected = {(0, 1, "short"): (0, 550), (0, 1, "ready"): (1, 5)}
        expected |= {(0, 1, "dot0"): (1, 1), (-1, 1, "dot0"): (1, 1)}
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
        out = five(Game()).tally(listed(*FIRST), None)
        self.assertEqual({k for _, _, k in rows(out)}, {"shifts", "ice"})
        # The shape needs no clock: every moment counts, and no period is known.
        self.assertEqual(bins(out)[0, 0, "length"], {10: 600})

    def test_a_shift_from_the_boards(self) -> None:
        game = Game().add(9, still(100, 40, 1))
        for id, on, off in ((1, 100, 399), (2, 460, 559)):
            ends = (on, off)
            game.add(id, lambda m, e=ends: (50, 2 if m in e else 40, 5), on, off, number=17)
        out = game.tally(listed("shift", "rest", "double", "together"), ONE)
        # 29.9 and 9.9 seconds. Rest and time together are read from the shifts.
        self.assertEqual(bins(out), {(1, 1, "shift"): {2: 1}, (2, 1, "shift"): {0: 1}})
        self.assertEqual(rows(out), {})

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
        game.add(21, still(52, 41, 9), kind="unknown", kind_sure=40)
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
        self.assertEqual(self.of("top"), [(v, 1) for v in (15, 75, 145, 195, 115)])
        self.assertEqual(self.of("sprints"), [(0, 550)] * 3 + [(1, 550), (0, 550)])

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


class LongGameTests(unittest.TestCase):
    def test_75_minutes_in_time_and_memory(self) -> None:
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
        self.assertLess(time.process_time() - began, 60)
        self.assertTrue(out["rows"])
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        self.assertLess(peak * (1 if sys.platform == "darwin" else 1024), 2**30)


if __name__ == "__main__":
    unittest.main()
