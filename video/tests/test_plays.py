"""Drawn skaters that attack, retreat, change and stop. No film."""

from __future__ import annotations

import gzip
import json
import unittest
from math import cos, pi, sin
from typing import Any

import numpy as np

from vision.plays import HZ, RULES, Game, Play, find_plays, write
from vision.rinkmap import Camera, Rink, Sheet

Path = list[tuple[float, float, float]]  # Seconds, x, y.


class Drawing:
    """Side 0 defends the left end. Two minutes, with four of each side going in circles."""

    def __init__(
        self, seconds: int = 120, circles: bool = True, flip: float | None = None
    ) -> None:
        self.rows: list[tuple[int, int, int, float, float]] = []
        self.rng = np.random.default_rng(3)
        self.seconds = seconds
        for i in range(8 if circles else 0):
            side = i % 2
            x, y = (-12 if side == 0 else 12), (-34, -22, -10, 34)[i // 2]
            places: Path = []
            for t in np.arange(0, seconds, 1 / HZ):
                where = -x if flip is not None and t >= flip else x
                places.append((t, where + 5 * cos(2 * t + i), y + 5 * sin(2 * t + i)))
            self.skate(100 + i, side, places)

    def skate(
        self, track: int, side: int, path: Path, lost: tuple[float, float] = (0, 0)
    ) -> None:
        t, x, y = (np.array(c, float) for c in zip(*path, strict=True))
        for look in range(round(t[0] * HZ), round(t[-1] * HZ) + 1):
            at = look / HZ
            if not lost[0] <= at < lost[1]:
                off = self.rng.normal(0, 0.3, 2)
                a, b = np.interp(at, t, x) + off[0], np.interp(at, t, y) + off[1]
                self.rows.append((look, track, side, float(a), float(b)))

    def columns(self) -> Any:
        return tuple(np.array(c) for c in zip(*self.rows, strict=True))

    def find(self, **more: Any) -> Game:
        return find_plays(*self.columns(), **more)

    def plays(self, kind: str, **more: Any) -> list[Play]:
        return [p for p in self.find(**more).plays if p.kind == kind]


def _rush(drawing: Drawing, way: int = 1, side: int = 0, at: float = 60) -> None:
    """Two go in at 20 ft a second. The lead crosses the line, 25 ft, at the given second."""
    for track, y, late in ((1, 0, 0.0), (2, 15, 0.6)):
        start = at + late
        path = [(start - 2, -15.0, y), (start + 2.5, 75.0, y), (start + 5, 20.0, y)]
        drawing.skate(track, side, [(t, x * way, y) for t, x, y in path])


class EndTests(unittest.TestCase):
    def test_the_side_that_sits_deeper_defends(self) -> None:
        end = Drawing().find().ends[0]
        self.assertEqual(end.right, 1)
        self.assertEqual((end.toward(0), end.toward(1)), (1, -1))
        self.assertAlmostEqual(end.lean_ft or 0, -24, delta=1)

    def test_a_change_of_ends_is_found_without_a_clock(self) -> None:
        ends = Drawing(960, flip=500).find().ends
        self.assertEqual([e.right for e in ends], [1, 0])
        self.assertAlmostEqual(ends[0].end / HZ, 500, delta=2)

    def test_it_says_when_it_cannot_tell(self) -> None:
        turned = Drawing(480, flip=240).find(periods=[(0, 480 * HZ)]).ends[0]
        self.assertIsNone(turned.right)
        level = Drawing(circles=False)
        for i in range(8):
            level.skate(i, i % 2, [(0, 0, i * 5 - 20), (60, 20, i * 5 - 20), (119, 0, 0)])
        self.assertEqual(level.find().ends[0].reason, "neither side sits deeper")
        self.assertEqual(Drawing(30).find().ends[0].reason, "sides not seen long enough")

    def test_a_goalie_at_the_other_end_is_a_doubt(self) -> None:
        for x, right in ((-88, 1), (88, None)):
            drawing = Drawing()
            drawing.skate(50, 0, [(0, x, 0), (119, x, 1)])
            self.assertEqual(drawing.find().ends[0].right, right)


class StateTests(unittest.TestCase):
    def test_warmup_play_stoppage_and_faceoff(self) -> None:
        drawing = Drawing(circles=False)
        for i in range(20):
            side, a = i % 2, 2 * pi * i / 20
            home = -50 if side == 0 else 50
            drawing.skate(
                200 + i,
                side,
                [
                    (t, home + 25 * cos(t / 2 + a), 25 * sin(t / 2 + a))
                    for t in np.arange(0, 60, 0.2)
                ],
            )
        for i in range(10):
            side = i % 2
            sign = -1 if side == 0 else 1
            y = (0, -22, 22, -10, 10)[i // 2]
            x = sign * (2 if i < 2 else 8 if i < 6 else 25)
            circle = [(t, x + 5 * cos(2 * t), y + 5 * sin(2 * t)) for t in np.arange(65, 90, 0.2)]
            stop = [(92, x + sign * 12, y), (100, x + sign * 11, y), (102, x, y), (106, x, y)]
            drawing.skate(i, side, [*circle, *stop, (108, x + 30, y), (112, x - 30, y)])
        game = drawing.find()
        at = {
            t: next(s.kind for s in game.states if s.start <= t * HZ < s.end)
            for t in (30, 80, 97, 104, 109)
        }
        self.assertEqual(
            at, {30: "warmup", 80: "play", 97: "stoppage", 104: "faceoff", 109: "play"}
        )
        faceoff = next(p for p in game.plays if p.kind == "faceoff")
        self.assertEqual((faceoff.measures["dot_x"], faceoff.measures["dot_y"]), (0, 0))
        self.assertLess(faceoff.measures["off_ft"], 1)


class AttackTests(unittest.TestCase):
    def test_an_attack_and_its_gap(self) -> None:
        drawing = Drawing()
        _rush(drawing)
        drawing.skate(3, 1, [(55, 30, 0), (59, 35, 0), (60, 45, 0), (63, 80, 0)])
        (attack,) = drawing.plays("attack")
        self.assertAlmostEqual(attack.start / HZ, 60, delta=0.4)
        self.assertEqual((attack.side, attack.tracks), (0, {"lead": 1, "defender": 3}))
        self.assertAlmostEqual(attack.measures["gap_ft"], 20, delta=2.5)
        self.assertEqual((attack.measures["attackers"], attack.measures["defenders"]), (2, 1))
        self.assertAlmostEqual(attack.measures["speed"], 20, delta=2)
        self.assertAlmostEqual(attack.measures["in_zone_s"], 5.5, delta=1)
        self.assertEqual((attack.followed, attack.reason), (1, None))

    def test_the_other_side_attacks_the_other_way(self) -> None:
        drawing = Drawing()
        _rush(drawing, way=-1, side=1)
        self.assertEqual([p.side for p in drawing.plays("attack")], [1])

    def test_a_retreat_one_skater_and_a_slow_entry_are_no_attack(self) -> None:
        back = Drawing()
        _rush(back, way=-1, side=0)
        alone = Drawing()
        alone.skate(1, 0, [(58, -15, 0), (62, 65, 0)])
        slow = Drawing()
        for track in (1, 2):
            slow.skate(track, 0, [(50, 5, track * 9), (60, 45, track * 9)])
        for drawing in (back, alone, slow):
            self.assertEqual(drawing.plays("attack"), [])

    def test_a_defender_lost_for_long_gives_no_gap(self) -> None:
        path: Path = [(55, 30, 0), (59, 35, 0), (60, 45, 0), (63, 80, 0)]
        for lost, reason in (((60.4, 61.0), None), ((60.4, 62.2), "not followed")):
            drawing = Drawing()
            _rush(drawing)
            drawing.skate(3, 1, path, lost)
            (attack,) = drawing.plays("attack")
            self.assertEqual(attack.reason, reason)
            self.assertEqual("gap_ft" in attack.measures, reason is None)

    def test_a_goalie_is_no_defender(self) -> None:
        drawing = Drawing()
        _rush(drawing)
        drawing.skate(50, 1, [(0, 88, 0), (119, 88, 1)])
        (attack,) = drawing.plays("attack")
        self.assertEqual((attack.measures["defenders"], attack.reason), (0, "no defender seen"))

    def test_with_no_end_known_it_is_only_a_crossing(self) -> None:
        drawing = Drawing(600, flip=420)
        _rush(drawing)
        game = drawing.find(periods=[(0, 600 * HZ)])
        kinds = {p.kind for p in game.plays}
        self.assertNotIn("attack", kinds)
        crossing = next(p for p in game.plays if p.kind == "crossing")
        self.assertEqual(crossing.reason, "the sides change ends inside the period")


class OtherPlayTests(unittest.TestCase):
    def test_support_and_its_lane(self) -> None:
        for y, open_lane in ((40, True), (7.5, False)):
            drawing = Drawing()
            _rush(drawing)
            # In the way: between the lead at 25, 0 and his teammate at 13, 15.
            drawing.skate(3, 1, [(56, 19, y), (64, 19, y)])
            (support,) = drawing.plays("support")
            self.assertEqual(support.tracks, {"lead": 1, "mate": 2})
            self.assertAlmostEqual(support.measures["distance_ft"], 19, delta=2)
            self.assertAlmostEqual(support.measures["angle"], 129, delta=8)
            self.assertEqual(support.measures["lane_open"], open_lane)

    def test_a_backcheck_that_gets_there_and_one_that_does_not(self) -> None:
        for speed, there in ((19, True), (8, False)):
            drawing = Drawing()
            for track, y, late in ((1, 0, 0.0), (2, 15, 0.6)):
                drawing.skate(track, 0, [(58 + late, -15, y), (60 + late, 25, y), (68, 80, y)])
            x = 16 - speed * 2.6
            drawing.skate(3, 1, [(58, x, 18), (68, x + speed * 10, 18)])
            (back,) = drawing.plays("backcheck")
            self.assertEqual((back.side, back.tracks), (1, {"late": 2, "back": 3}))
            self.assertEqual(back.measures["net_side"], there)

    def test_first_second_and_high(self) -> None:
        drawing = Drawing()
        drawing.skate(5, 1, [(56, 50, 10), (58, 85, 10), (60, 50, 10), (62, 35, 10)])
        for track, x, y in ((1, 73, 10), (2, 65, -5), (3, 40, 0)):
            drawing.skate(track, 0, [(54, x - 25, y), (58, x, y), (62, x - 10, y)])
        (fore,) = drawing.plays("forecheck")
        self.assertEqual(fore.tracks, {"turns": 5, "first": 1, "second": 2, "high": 3})
        self.assertAlmostEqual(fore.measures["first_ft"], 11, delta=3)
        self.assertAlmostEqual(fore.measures["high_ft"], 14, delta=3)
        self.assertEqual(fore.measures["in_zone"], 3)

    def test_a_line_change_needs_a_bench_and_not_a_broken_track(self) -> None:
        drawing = Drawing()
        for i in range(3):
            x = i * 4
            drawing.skate(10 + i, 0, [(40, x, 0), (60 + i, x, -40)])
            drawing.skate(20 + i, 0, [(62 + i, x + 14, -40), (80, x, 0)])
        (change,) = drawing.plays("change", bench="near")
        self.assertEqual((change.measures["off"], change.measures["on"]), (3, 3))
        self.assertEqual(change.measures["cover"], 5)
        self.assertEqual(change.side, 0)
        self.assertEqual(drawing.plays("change"), [])
        self.assertEqual(drawing.plays("change", bench="far"), [])
        broken = Drawing()
        for i in range(3):
            broken.skate(10 + i, 0, [(40, i * 12, 0), (60, i * 12, -40)])
            broken.skate(20 + i, 0, [(60.6, i * 12, -40), (80, i * 12, 0)])
        self.assertEqual(broken.plays("change", bench="near"), [])


class RecordTests(unittest.TestCase):
    def test_the_file_holds_places_sides_and_plays_and_nothing_else(self) -> None:
        drawing = Drawing()
        _rush(drawing)
        rink = Rink("sheet", 2, (3840, 1920), Camera(*[1.0] * 9), Sheet(), (), {})
        columns = drawing.columns()
        packed = write(rink, drawing.find(), columns)
        self.assertEqual(packed, write(rink, drawing.find(), columns))
        record = json.loads(gzip.decompress(packed))
        self.assertEqual(
            set(record),
            {"kind", "version", "sheet", "hz", "rules", "ends", "states", "plays", "tracks"},
        )
        self.assertEqual(record["rules"], {name: rule.version for name, rule in RULES.items()})
        track, side, looks, x, y = next(t for t in record["tracks"] if t[0] == 1)
        rows = [r for r in drawing.rows if r[1] == 1]
        self.assertEqual(side, 0)
        self.assertEqual(np.cumsum(looks).tolist(), [r[0] for r in rows])
        np.testing.assert_allclose(np.cumsum(x) / 10, [r[3] for r in rows], atol=0.051)
        np.testing.assert_allclose(np.cumsum(y) / 10, [r[4] for r in rows], atol=0.051)

    def test_bad_places_are_refused_and_no_places_are_no_plays(self) -> None:
        nobody: list[float] = []
        self.assertEqual(find_plays(nobody, nobody, nobody, nobody, nobody), Game((), (), ()))
        for row in (
            ([0], [1], [2], [0.0], [0.0]),
            ([-1], [1], [0], [0.0], [0.0]),
            ([0], [1], [0], [np.inf], [0.0]),
            ([0, 0], [1, 1], [0, 0], [0.0, 1.0], [0.0, 0.0]),
            ([0], [1], [0], [0.0, 1.0], [0.0]),
        ):
            with self.subTest(row=row), self.assertRaises(ValueError):
                find_plays(*row)
        with self.assertRaises(ValueError):
            Drawing(20).find(periods=[(0, 50), (40, 90)])

    def test_no_usual_number_is_made_up(self) -> None:
        self.assertTrue(all(not rule.usual for rule in RULES.values()))


if __name__ == "__main__":
    unittest.main()
