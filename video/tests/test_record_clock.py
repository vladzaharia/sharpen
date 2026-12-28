"""Drawn skaters that play, wait at a dot, warm up and go in for the break. No film."""

from __future__ import annotations

import random
import unittest
from functools import partial
from math import cos, pi, sin
from typing import Any
from unittest.mock import patch

from record_made_up import made_up, steps
from vision.record.clock import HZ, clock, only_warmup, surely_left
from vision.record.form import MINUTE, RATE, Clock, check_part, made
from vision.record.judge import open_record

HEAD = made_up()[0]
DOTS = HEAD["rink"]["dots"]
MIDDLE = 42.5

type Spot = tuple[float, float]


class Drawing:
    """Five a side, one step after another. Side a, the even ids, defends the left end."""

    def __init__(self) -> None:
        self.looks: list[dict[int, Spot]] = []

    def _draw(self, seconds: float, people: int, at: Any) -> Drawing:
        for _ in range(round(seconds * HZ)):
            t = len(self.looks) / HZ
            self.looks.append({i: at(i, t) for i in range(people)})
        return self

    def play(self, seconds: float, lean: float = 12, pace: float = 10) -> Drawing:
        def at(i: int, t: float) -> Spot:
            x, a = 100 + (lean if i % 2 else -lean), pace / 5 * t + i
            return x + 5 * cos(a), 10 + i // 2 * 15 + 5 * sin(a)

        return self._draw(seconds, 10, at)

    def wait(
        self, seconds: float, dot: int, two: Any = None, ends: int = 1, people: int = 10
    ) -> Drawing:
        """Two is where the two who take it stand from the dot, if not as they should.

        Ends is -1 when the sides have changed them.
        """

        def at(i: int, t: float) -> Spot:
            (x, y), sign = DOTS[dot], ends if i % 2 else -ends
            if i < 2:
                dx, dy = two(sign, t) if two else (2 * sign, 0)
                return x + dx, y + dy
            return x + 12 * sign, y - 15 + i // 2 % 6 * 6

        return self._draw(seconds, people, at)

    def warmup(self, seconds: float, people: int = 20) -> Drawing:
        def at(i: int, t: float) -> Spot:
            a = t / 2 + 2 * pi * i / people
            return (150 if i % 2 else 50) + 25 * cos(a), MIDDLE + 25 * sin(a)

        return self._draw(seconds, people, at)

    def empty(self, seconds: float) -> Drawing:
        return self._draw(seconds, 0, None)

    def clock(
        self, sides: bool = True, filled: float | None = None, read: Any = clock
    ) -> Clock | bool:
        """Filled in is from second 5 to 8 of everybody, with x moved that far."""
        last = len(self.looks) * 2 - 1
        minutes: dict[int, list[Any]] = {n: [] for n in range(last // MINUTE + 1)}
        paths: list[Any] = []
        for id in sorted({i for look in self.looks for i in look}):
            here = [look for look, spots in enumerate(self.looks) if id in spots]
            starts = [n for n, look in enumerate(here) if not n or here[n - 1] != look - 1]
            for a, b in zip(starts, [*starts[1:], len(here)], strict=True):
                run = here[a:b]
                name = len(paths) + 1
                side = "ab"[id % 2] if sides and id < 90 else "a" if id == 90 else None
                kind = "goalie" if id == 90 else "skater"
                paths.append([name, kind, 90, side, 90 if side else 0, run[0] * 2, run[-1] * 2])
                for n, rows in minutes.items():
                    part = [k for k in run if k * 2 // MINUTE == n]
                    if part:
                        rows.append(self._row(name, id, part, n, filled))
        head = {**HEAD, "seconds": (last + 1) / RATE}
        places = made({"code": "drawn"}, {}, len(minutes))
        of_places = {"places": places["make"]}
        head["parts"] = {
            "places": places,
            "movement": made({"code": "drawn"}, of_places, len(minutes)),
            "paths": made({"code": "drawn"}, of_places, 1),
        }
        record = open_record(head, {"places": minutes, "paths": {0: paths}})  # type: ignore[arg-type]
        out = read(record, head, paths)
        if read is clock:
            check_part("clock", out, head)  # type: ignore[arg-type]
        return out

    def _row(self, name: int, id: int, part: list[int], n: int, filled: float | None) -> Any:
        x, y, how = [], [], ""
        for moment in range(part[0] * 2, part[-1] * 2 + 1):
            a, b = self.looks[moment // 2][id], self.looks[(moment + 1) // 2][id]
            guess = filled is not None and 50 <= moment < 80
            x.append(round(5 * (a[0] + b[0]) + (10 * (filled or 0) if guess else 0)))
            y.append(round(5 * (a[1] + b[1])))
            how += "f" if guess else "w" if moment % 2 else "s"
        row = {"id": name, "from": part[0] * 2 - n * MINUTE, "x": steps(x), "y": steps(y)}
        return {**row, "how": how, "off": [15] * len(x)}


class StopTests(unittest.TestCase):
    def test_every_dot_is_found_with_no_side_known(self) -> None:
        drawing = Drawing()
        for dot in range(9):
            drawing.play(15).wait(3, dot)
        stops = drawing.play(15).clock(sides=False)["stops"]
        self.assertEqual([s["dot"] for s in stops], list(range(9)))
        self.assertEqual({s["why"] for s in stops}, {None})
        for n, stop in enumerate(stops):
            self.assertAlmostEqual(stop["from"], (15 + 18 * n) * RATE, delta=8)
            self.assertAlmostEqual(stop["to"], (18 + 18 * n) * RATE, delta=8)

    def test_a_short_wait_is_enough(self) -> None:
        stops = Drawing().play(20).wait(2, 7).play(20).clock()["stops"]
        self.assertEqual([s["dot"] for s in stops], [7])

    def test_two_at_a_dot_while_the_others_play_are_no_faceoff(self) -> None:
        drawing = Drawing().play(60)
        for look in drawing.looks[100:150]:
            look[0], look[1] = (29, 20.5), (33, 20.5)
        self.assertEqual(drawing.clock()["stops"], [])

    def test_who_lines_up_again_has_stopped_once(self) -> None:
        drawing = Drawing().play(20).wait(3, 1).play(1.4).wait(3, 0).play(20)
        (stop,) = drawing.clock()["stops"]
        self.assertEqual(stop["dot"], 0)
        self.assertAlmostEqual(stop["from"], 20 * RATE, delta=8)
        self.assertAlmostEqual(stop["to"], 27.4 * RATE, delta=8)

    def test_two_faceoffs_are_two_stops_whatever_is_between(self) -> None:
        for name, between in (
            ("short", Drawing().play(12)),
            ("slow", Drawing().play(125, pace=5)),
            ("unseen", Drawing().empty(205)),
        ):
            with self.subTest(name):
                drawing = Drawing().play(40).wait(3, 1)
                drawing.looks += between.looks
                stops = drawing.wait(3, 7).play(40).clock()["stops"]
                self.assertEqual([s["dot"] for s in stops], [1, 7])

    def test_what_is_no_faceoff(self) -> None:
        """Everybody else stands still in each of them."""
        for name, two in (
            ("too far from each other", lambda sign, t: (5 * sign, 0)),
            ("beside the dot", lambda sign, t: (sign, 7)),
            ("on the move", lambda sign, t: (3 * sign * cos(2 * t), 3 * sign * sin(2 * t))),
        ):
            with self.subTest(name):
                drawing = Drawing().play(40).wait(3, 6, two).play(40)
                self.assertEqual(drawing.clock()["stops"], [])

    def test_two_of_one_side_take_no_faceoff(self) -> None:
        drawing = Drawing().play(40).wait(3, 6).play(40)
        for look in drawing.looks[200:215]:
            look[1], look[2] = look[2], look[1]
        self.assertEqual(drawing.clock()["stops"], [])
        self.assertEqual([s["dot"] for s in drawing.clock(sides=False)["stops"]], [6])

    def test_too_few_in_view_or_too_short_is_no_faceoff(self) -> None:
        self.assertEqual(Drawing().play(40).wait(1.4, 6).play(40).clock()["stops"], [])
        drawing = Drawing().play(40).wait(3, 6).play(40)
        for look in drawing.looks[200:215]:
            for id in range(5, 10):
                del look[id]
        self.assertEqual(drawing.clock()["stops"], [])

    def test_a_center_lost_for_a_look_still_waits(self) -> None:
        drawing = Drawing().play(40).wait(3, 6).play(40)
        for look in drawing.looks[203:215:4]:
            del look[0]
        self.assertEqual([s["dot"] for s in drawing.clock()["stops"]], [6])

    def test_a_gap_in_the_film_is_no_stop(self) -> None:
        found = Drawing().play(60).empty(20).play(60).clock()
        self.assertEqual((len(found["periods"]), found["stops"]), (1, []))

    def test_what_is_filled_in_changes_nothing(self) -> None:
        drawing = Drawing().play(20).wait(3, 6).play(40)
        self.assertEqual(drawing.clock(filled=0), drawing.clock(filled=-40))

    def test_more_stops_than_a_record_holds_are_none(self) -> None:
        drawing = Drawing().play(20).wait(2, 6).play(20).wait(2, 7).play(20)
        for most, count in ((2, 2), (1, 0)):
            with patch("vision.record.clock.MAX_STOPS", most):
                self.assertEqual(len(drawing.clock()["stops"]), count)


class PeriodTests(unittest.TestCase):
    def test_a_warmup_and_a_break_are_no_play(self) -> None:
        drawing = Drawing().warmup(90).wait(5, 4).play(150).wait(3, 1).play(90)
        drawing.empty(300).play(20).wait(5, 4).play(200, lean=-12)
        for sides in (True, False):
            found = drawing.clock(sides)
            first, second = found["periods"]
            self.assertAlmostEqual(first["from"], 95 * RATE, delta=8)
            self.assertAlmostEqual(first["to"], 338 * RATE, delta=150)
            self.assertAlmostEqual(second["from"], 663 * RATE, delta=8)
            self.assertEqual(
                [(s["dot"], s["why"]) for s in found["stops"]], [(1, None), (4, "period")]
            )
            self.assertLess(found["stops"][1]["sure"], found["stops"][0]["sure"])

    def test_a_film_of_only_a_warmup_is_told_from_one_that_tells_nothing(self) -> None:
        self.assertTrue(Drawing().warmup(90).clock(read=only_warmup))
        for drawing in (Drawing().empty(90), Drawing().warmup(20), Drawing().play(90)):
            self.assertFalse(drawing.clock(read=only_warmup))
        self.assertFalse(Drawing().warmup(90).play(90).clock(read=only_warmup))

    def test_a_crowded_game_is_not_only_a_warmup(self) -> None:
        for people in (20, 14):
            drawing = Drawing().warmup(60, people).wait(4, 1, people=people).warmup(60, people)
            self.assertFalse(drawing.clock(read=only_warmup), people)

    def test_a_long_crowd_without_a_faceoff_is_not_only_a_warmup(self) -> None:
        self.assertTrue(Drawing().warmup(30 * 60).clock(read=only_warmup))
        self.assertFalse(Drawing().warmup(31 * 60).clock(read=only_warmup))

    def test_seven_of_each_side_are_a_warmup(self) -> None:
        (period,) = Drawing().warmup(60, people=14).play(90).clock()["periods"]
        self.assertAlmostEqual(period["from"], 60 * RATE, delta=160)

    def test_a_crowd_after_a_faceoff_is_no_warmup(self) -> None:
        found = Drawing().play(20).wait(3, 1).play(20).warmup(60).play(60).clock()
        self.assertEqual([p["from"] for p in found["periods"]], [0])

    def test_who_stands_in_a_crease_is_not_counted(self) -> None:
        drawing = Drawing().play(60)
        for look in drawing.looks:
            for id in range(5, 10):
                del look[id]
            look[20], look[21] = (13, MIDDLE), (187, MIDDLE)
        self.assertEqual(drawing.clock()["periods"], [])

    def test_film_that_starts_in_the_middle_of_play(self) -> None:
        found = Drawing().play(40).wait(3, 4).play(60).clock()
        self.assertEqual(found["periods"][0]["from"], 0)
        self.assertEqual([s["dot"] for s in found["stops"]], [4])

    def test_film_that_starts_at_the_first_faceoff(self) -> None:
        for before in (0, 4):
            found = Drawing().play(before).wait(4, 4).play(60).clock()
            self.assertAlmostEqual(found["periods"][0]["from"], (before + 4) * RATE, delta=8)
            self.assertEqual(found["stops"], [])

    def test_film_that_ends_before_the_faceoff_has_no_period_after_it(self) -> None:
        opening = Drawing().empty(40).play(30).wait(5, 4)
        self.assertEqual(opening.clock(), {"periods": [], "stops": []})
        second = Drawing().play(200).empty(300).play(30).wait(5, 4).clock()
        self.assertEqual((len(second["periods"]), second["stops"]), (1, []))

    def test_a_change_of_ends_without_a_break_is_a_new_period(self) -> None:
        periods = Drawing().play(500).play(460, lean=-12).clock()["periods"]
        self.assertEqual(len(periods), 2)
        self.assertAlmostEqual(periods[0]["to"], 500 * RATE, delta=20)

    def test_a_change_of_ends_at_a_faceoff_starts_there(self) -> None:
        found = Drawing().play(500).wait(4, 4).play(460, lean=-12).clock()
        self.assertEqual([(s["dot"], s["why"]) for s in found["stops"]], [(4, "period")])
        self.assertAlmostEqual(found["periods"][0]["to"], 500 * RATE, delta=10)
        self.assertAlmostEqual(found["periods"][1]["from"], 504 * RATE, delta=10)

    def test_a_short_break_is_said_only_from_the_change_of_ends(self) -> None:
        drawing = Drawing().play(300).empty(90).play(5).wait(4, 4).play(300, lean=-12)
        found = drawing.clock()
        self.assertEqual([(s["dot"], s["why"]) for s in found["stops"]], [(4, "period")])
        self.assertAlmostEqual(found["periods"][0]["to"], 300 * RATE, delta=150)
        self.assertAlmostEqual(found["periods"][1]["from"], 399 * RATE, delta=8)
        unknown = drawing.clock(sides=False)
        self.assertEqual([p["left"] for p in unknown["periods"]], [None])
        self.assertEqual([(s["dot"], s["why"]) for s in unknown["stops"]], [(4, None)])

    def test_a_long_hole_in_the_film_is_no_period(self) -> None:
        played = Drawing().play(200).empty(300).play(240).wait(3, 4).play(60)
        same_ends = Drawing().play(200).empty(300).play(20).wait(3, 4).play(200)
        elsewhere = Drawing().play(200).empty(300).play(20).wait(3, 1).play(200)
        for drawing, sides in (
            (played, True),
            (played, False),
            (same_ends, True),
            (elsewhere, False),
        ):
            found = drawing.clock(sides)
            self.assertEqual([p["from"] for p in found["periods"]], [0])
            self.assertEqual([s["why"] for s in found["stops"]], [None])

    def test_play_before_a_later_faceoff_at_center_is_kept(self) -> None:
        found = Drawing().empty(60).play(90).wait(3, 4).play(60).clock()
        self.assertAlmostEqual(found["periods"][0]["from"], 60 * RATE, delta=150)
        self.assertEqual([s["dot"] for s in found["stops"]], [4])

    def test_ends_that_change_for_a_while_are_no_period(self) -> None:
        for drawing in (
            Drawing().play(240).play(120, lean=-12).play(240),
            Drawing().play(300, lean=1.5).play(300, lean=-1.5),
        ):
            self.assertEqual(len(drawing.clock()["periods"]), 1)

    def test_more_changes_than_a_game_has_are_none(self) -> None:
        for count, periods in ((5, 5), (6, 1), (10, 1)):
            drawing = Drawing()
            for n in range(count):
                drawing.play(240, lean=-12 if n % 2 else 12)
            self.assertEqual(len(drawing.clock()["periods"]), periods)

    def test_a_goalie_says_nothing_of_the_ends(self) -> None:
        """The same ends on both sides of a hole are one period. His side comes from the ends."""
        for x in (13, 187):
            drawing = Drawing().play(200).empty(300).play(20).wait(3, 4).play(200)
            for look in drawing.looks[: 200 * HZ]:
                look[90] = (x, MIDDLE)
            self.assertEqual(len(drawing.clock()["periods"]), 1)

    def test_a_period_too_long_to_be_one_is_given_no_direction(self) -> None:
        # The middle of a whole game is unknown: the ends may have changed there and back.
        def faceoffs() -> Drawing:
            return Drawing().play(100).wait(3, 1).play(100).wait(3, 7).play(100).wait(3, 0)

        # A film that is no league's game keeps it: nobody says how long people play there.
        for league, seconds, left in ((True, 900, "a"), (True, 2000, None), (False, 2000, "a")):
            drawing = faceoffs()
            drawing.looks += [
                {100 + i: at for i, at in look.items()} for look in Drawing().play(seconds).looks
            ]
            drawing.looks += faceoffs().looks
            told: Any = drawing.clock(read=partial(clock, league=league))
            self.assertEqual([p["left"] for p in told["periods"]], [left])


class EndsTests(unittest.TestCase):
    """Which side defends the left end, from how they lined up."""

    def test_a_direction_nobody_showed_for_long_is_not_sure(self) -> None:
        """Without line-ups in between, a period may have been played the other way."""

        def ends(drawing: Drawing) -> list[str | None]:
            def read(record: Any, head: Any, paths: Any) -> Any:
                periods = clock(record, head, paths)["periods"]
                self.assertEqual([p["left"] for p in periods], ["a"])
                return [p["left"] for p in surely_left(record, head, paths, periods)]

            return drawing.clock(read=read)  # type: ignore[return-value]

        for quiet, left in ((400, "a"), (700, None)):
            drawing = Drawing()
            for seconds in (60, 60, quiet, 60, 60):
                drawing.play(seconds).wait(3, 1)
            self.assertEqual(ends(drawing), [left])

    def lined_up(self, votes: str, lean: float = 0) -> Drawing:
        """A line-up a letter, by the side at the left. Minutes of play between."""
        drawing = Drawing()
        for vote in votes:
            drawing.play(50, lean).wait(3, 1, ends=1 if vote == "a" else -1)
        return drawing.play(50, lean)

    def left(self, drawing: Drawing) -> list[str | None]:
        return [p["left"] for p in drawing.clock()["periods"]]

    def test_three_line_ups_that_agree_are_enough(self) -> None:
        for votes, left in (("aaa", "a"), ("bbb", "b"), ("aa", None), ("aab", None), ("", None)):
            with self.subTest(votes):
                self.assertEqual(self.left(self.lined_up(votes)), [left])

    def test_ends_that_change_without_a_break(self) -> None:
        drawing = self.lined_up("aaaaaaaaa", 12)
        drawing.looks += self.lined_up("bbbbbbbbb", -12).looks
        self.assertEqual(self.left(drawing), ["a", "b"])

    def test_two_minutes_the_other_way_do_not_outvote_them(self) -> None:
        drawing = self.lined_up("aaa", 12).play(130, lean=-12)
        drawing.looks += self.lined_up("aaa", 12).looks
        self.assertEqual(self.left(drawing), ["a"])

    def test_one_in_ten_may_differ(self) -> None:
        self.assertEqual(self.left(self.lined_up("aaaabaaaaa")), ["a"])
        self.assertEqual(self.left(self.lined_up("aaaabaabaa")), [None])

    def test_the_first_and_the_last_have_to_agree(self) -> None:
        """Film that runs on into the next period ends with a line-up the other way."""
        for votes in ("aaaaaaaaaaab", "baaaaaaaaaaa"):
            self.assertEqual(self.left(self.lined_up(votes)), [None])

    def test_a_line_up_that_shows_no_ends_has_no_vote(self) -> None:
        drawing = self.lined_up("aa").wait(3, 7)
        for look in drawing.looks[-15:]:
            for id in (2, 4, 6):
                del look[id]
        self.assertEqual(self.left(drawing.play(50, lean=0)), [None])

    def test_each_period_has_its_own_votes_its_opening_faceoff_too(self) -> None:
        drawing = Drawing().empty(40)
        for n, ends in enumerate((1, -1, 1)):
            drawing.empty(90 if n else 0).play(20, lean=0).wait(4, 4, ends=ends)
            for _ in range(2):
                drawing.play(200, lean=12 * ends).wait(3, 1, ends=ends)
            drawing.play(100, lean=12 * ends)
        self.assertEqual(self.left(drawing), ["a", "b", "a"])


class AnyFilmTests(unittest.TestCase):
    def test_nobody_is_no_game(self) -> None:
        for drawing in (Drawing().empty(30), Drawing().empty(60).play(25).empty(60)):
            self.assertEqual(drawing.clock(), {"periods": [], "stops": []})

    def test_any_order_of_things_holds_to_the_form(self) -> None:
        """Drawing.clock checks the form."""
        rng = random.Random(1)
        for _ in range(12):
            drawing = Drawing()
            for _ in range(rng.randrange(1, 8)):
                what, seconds = (
                    rng.choice(("play", "wait", "crowd", "nobody")),
                    rng.choice((1, 5, 35, 250)),
                )
                if what == "play":
                    drawing.play(seconds, lean=rng.choice((-12, 0, 12)))
                elif what == "wait":
                    drawing.wait(seconds, rng.choice((4, 4, 7)))
                elif what == "crowd":
                    drawing.warmup(seconds)
                else:
                    drawing.empty(seconds)
            found = drawing.clock(sides=rng.random() < 0.5)
            ends = [at for p in found["periods"] for at in (p["from"], p["to"])]
            self.assertEqual(ends, sorted(ends))


if __name__ == "__main__":
    unittest.main()
