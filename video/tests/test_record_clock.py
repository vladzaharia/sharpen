"""Drawn skaters that play, wait at a dot, warm up and go in for the break. No film."""

from __future__ import annotations

import unittest
from math import cos, pi, sin
from typing import Any

from record_made_up import made_up, steps
from vision.record.clock import HZ, clock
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

    def play(self, seconds: float, lean: float = 12) -> Drawing:
        def at(i: int, t: float) -> Spot:
            x = 100 + (lean if i % 2 else -lean)
            return x + 5 * cos(2 * t + i), 10 + i // 2 * 15 + 5 * sin(2 * t + i)

        return self._draw(seconds, 10, at)

    def wait(self, seconds: float, dot: int) -> Drawing:
        def at(i: int, t: float) -> Spot:
            (x, y), sign = DOTS[dot], 1 if i % 2 else -1
            return (x + 2 * sign, y) if i < 2 else (x + 12 * sign, y - 15 + i // 2 * 6)

        return self._draw(seconds, 10, at)

    def warmup(self, seconds: float) -> Drawing:
        def at(i: int, t: float) -> Spot:
            a = t / 2 + 2 * pi * i / 20
            return (150 if i % 2 else 50) + 25 * cos(a), MIDDLE + 25 * sin(a)

        return self._draw(seconds, 20, at)

    def empty(self, seconds: float) -> Drawing:
        return self._draw(seconds, 0, None)

    def clock(self, sides: bool = True, filled: float | None = None) -> Clock:
        """Filled in is from second 5 to 8 of everybody, with x moved that far."""
        last = len(self.looks) * 2 - 1
        minutes: dict[int, list[Any]] = {n: [] for n in range(last // MINUTE + 1)}
        paths: list[Any] = []
        for id in sorted({i for look in self.looks for i in look}):
            here = [look for look, spots in enumerate(self.looks) if id in spots]
            runs = [
                [look for look in here if (look in range(a, b))]
                for a, b in zip(
                    [0, *(k for k in here if k - 1 not in here)],
                    [*(k for k in here if k - 1 not in here), len(self.looks)],
                    strict=True,
                )
            ]
            for run in filter(None, runs):
                name = len(paths) + 1
                side = "ab"[id % 2] if sides and id < 90 else "a" if id == 90 else None
                kind = "goalie" if id == 90 else "skater"
                paths.append([name, kind, 90, side, 90 if side else 0, run[0] * 2, run[-1] * 2])
                for n in minutes:
                    part = [k for k in run if k * 2 // MINUTE == n]
                    if part:
                        minutes[n].append(self._row(name, id, part, n, filled))
        head = {**HEAD, "seconds": (last + 1) / RATE}
        places = made({"code": "drawn"}, {}, len(minutes))
        of_places = {"places": places["make"]}
        head["parts"] = {
            "places": places,
            "movement": made({"code": "drawn"}, of_places, len(minutes)),
            "paths": made({"code": "drawn"}, of_places, 1),
        }
        record = open_record(head, {"places": minutes, "paths": {0: paths}})  # type: ignore[arg-type]
        out = clock(record, head, paths)  # type: ignore[arg-type]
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

    def test_a_gap_in_the_film_is_no_stop(self) -> None:
        found = Drawing().play(60).empty(20).play(60).clock()
        self.assertEqual((len(found["periods"]), found["stops"]), (1, []))

    def test_what_is_filled_in_changes_nothing(self) -> None:
        drawing = Drawing().play(20).wait(3, 6).play(40)
        self.assertEqual(drawing.clock(filled=0), drawing.clock(filled=-40))

    def test_nobody_is_no_game(self) -> None:
        self.assertEqual(Drawing().empty(30).clock(), {"periods": [], "stops": []})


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
            self.assertEqual((first["left"], second["left"]), ("a", "b") if sides else (None, None))
            self.assertEqual(
                [(s["dot"], s["why"]) for s in found["stops"]], [(1, None), (4, "period")]
            )

    def test_film_that_starts_in_the_middle_of_play(self) -> None:
        found = Drawing().play(60).wait(3, 4).play(60).clock()
        self.assertEqual(found["periods"][0]["from"], 0)
        self.assertEqual([s["dot"] for s in found["stops"]], [4])

    def test_film_that_starts_at_the_first_faceoff(self) -> None:
        found = Drawing().wait(4, 4).play(60).clock()
        self.assertAlmostEqual(found["periods"][0]["from"], 4 * RATE, delta=8)
        self.assertEqual(found["stops"], [])

    def test_a_change_of_ends_without_a_break_is_a_new_period(self) -> None:
        periods = Drawing().play(500).play(460, lean=-12).clock()["periods"]
        self.assertEqual([p["left"] for p in periods], ["a", "b"])
        self.assertAlmostEqual(periods[0]["to"], 500 * RATE, delta=20)

    def test_it_says_when_it_cannot_tell_the_ends(self) -> None:
        turned = Drawing().play(360).play(120, lean=-12)
        for drawing in (turned, Drawing().play(120, lean=0), Drawing().play(40)):
            self.assertEqual([p["left"] for p in drawing.clock()["periods"]], [None])

    def test_a_goalie_at_the_other_end_is_a_doubt(self) -> None:
        for x, left in ((13, "a"), (187, None)):
            drawing = Drawing().play(120)
            for look in drawing.looks:
                look[90] = (x, MIDDLE)
            self.assertEqual(drawing.clock()["periods"][0]["left"], left)


if __name__ == "__main__":
    unittest.main()
