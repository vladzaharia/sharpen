"""Drawn skaters through a known lens, with boxes that shake as measured. No media I/O."""

from __future__ import annotations

import gzip
import io
import json
import shutil
import tempfile
import unittest
from collections.abc import Callable, Collection
from contextlib import nullcontext, redirect_stderr
from math import pi
from pathlib import Path
from typing import Any
from unittest import mock

import numpy as np
from processor import weights

from record_made_up import map_spots
from test_record_puck import judge
from vision import chip
from vision.board import _nothing
from vision.record import build as record_build
from vision.record import form
from vision.record.build import Reads, build
from vision.record.carry import carry
from vision.record.form import Look, check_head, record_file, unpack
from vision.record.judge import open_record
from vision.record.make import places
from vision.record.movement import movement
from vision.record.sheet import Dressed, TeamSheet
from vision.record.sightings import Finder, Sightings
from vision.rinkmap import Camera, Rink, Sheet

PICTURE = (3840, 1920)
CAMERA = Camera(-0.8, -47.8, 14.9, -0.0145, -0.33, 0.0103, 0.98 * pi / 3840, 940.8, 1919.5)
ERRORS = {"middle": 0.25, "ends": 0.41}  # The home map's, from its held-out marks.
SHAKE = {"middle": 0.13, "ends": 0.53}  # Feet a look, as measured.
Path_ = Callable[[np.ndarray], tuple[np.ndarray, np.ndarray]]  # Film seconds to true feet.


def _rink(sheet: Sheet = Sheet(), refused: str | None = None) -> Rink:
    return Rink("drawn", 1, PICTURE, CAMERA, sheet, (), dict(ERRORS), refused)


def _skater(seed: int, x: float, reach: float = 14) -> Path_:
    """Turns and changes of pace around one spot, up to about 20 ft a second."""
    rng = np.random.default_rng(seed)
    y, phase = rng.uniform(-18, 18), rng.uniform(0, 2 * pi, 4)
    turn = rng.uniform((0.5, 1.2, 0.5, 1.2), (1.0, 1.8, 1.0, 1.8))

    def at(t: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        waves = [np.sin(w * t + p) for w, p in zip(turn, phase)]
        return x + 0.75 * reach * waves[0] + 0.15 * reach * waves[1], y + 9 * waves[2] + 2 * waves[
            3
        ]

    return at


def _times(seconds: float, start: float = 0.0) -> np.ndarray:
    return start + np.arange(round(seconds * 5)) * 0.2


def _draw(
    paths: dict[int, Path_],
    times: np.ndarray,
    *,
    seed: int = 1,
    shake: float | None = None,
    foot: float = 3,
    hidden: Callable[[int, float], bool] = lambda ident, at: False,
) -> list[Look]:
    """Maps as the director writes them. `shake` 0 gives exact boxes."""
    rng = np.random.default_rng(seed)
    rows: list[list[list[int | None]]] = [[] for _ in times]
    for ident, path in paths.items():
        x, y = path(times)
        sigma = np.where(np.abs(x) < 30, SHAKE["middle"], SHAKE["ends"]) if shake is None else shake
        jitter = rng.normal(0, 1, (2, len(times))) * sigma
        # One look in ten is off by up to 1.8 ft more.
        wild = (rng.random(len(times)) < 0.1) * rng.uniform(0, 1.8, len(times))
        turn = rng.uniform(0, 2 * pi, len(times))
        if shake != 0:
            jitter += wild * np.stack([np.cos(turn), np.sin(turn)])
        u, v = CAMERA.picture(x + jitter[0], y + jitter[1])
        far = np.sqrt((x - CAMERA.x) ** 2 + (y - CAMERA.y) ** 2)
        h = np.arctan(5.5 / far) / CAMERA.pixel
        # The box's foot is a few pixels beside the skates, the same way all along.
        bottom = v + 0.021 * h + rng.normal(0, 1) * foot
        for i, at in enumerate(times):
            if not hidden(ident, float(at)):
                wide, high = round(0.45 * h[i]), round(h[i])
                corner = round(u[i]) - wide / 2, round(bottom[i]) - high
                # Nobody's number is read on the map, and all wear color 7.
                rows[i] += map_spots([[ident, *corner, wide, high, 0, 0, -1, 2, 7]])
    return [(float(at), spots) for at, spots in zip(times, rows)]


def _unpacked(minutes: list[list[Any]], sheet: Sheet = Sheet()) -> dict[int, dict[int, tuple]]:
    """path -> moment -> (X, Y from the center dot, how, off in feet)."""
    out: dict[int, dict[int, tuple]] = {}
    for n, rows in enumerate(minutes):
        for row in rows:
            x = np.cumsum(row["x"]) / 10 - sheet.length / 2
            y = np.cumsum(row["y"]) / 10 - sheet.width / 2
            for i, how in enumerate(row["how"]):
                moment = 600 * n + row["from"] + i
                out.setdefault(row["id"], {})[moment] = (x[i], y[i], how, row["off"][i] / 10)
    return out


def _moves(minutes: list[list[Any]], name: str = "speed") -> dict[int, dict[int, float | None]]:
    out: dict[int, dict[int, float | None]] = {}
    for n, rows in enumerate(minutes):
        for row in rows:
            for i, v in enumerate(row[name]):
                moment = 600 * n + row["from"] + i
                out.setdefault(row["id"], {})[moment] = None if v is None else v / 10
    return out


def _errors(record: dict[int, dict[int, tuple]], paths: dict[int, Path_]) -> dict[str, np.ndarray]:
    """For each way of knowing, rows of how far off and what was stated."""
    rows: dict[str, list[tuple[float, float]]] = {"s": [], "w": [], "f": []}
    for ident, moments in record.items():
        at = np.array(sorted(moments))
        x, y = paths[ident](at / 10)
        for i, m in enumerate(at):
            a, b, how, off = moments[int(m)]
            rows[how].append((float(np.hypot(a - x[i], b - y[i])), off))
    return {how: np.array(some).reshape(-1, 2) for how, some in rows.items()}


class StatedErrorTests(unittest.TestCase):
    def test_two_of_three_true_places_lie_within_off(self) -> None:
        for part, spots, bar in (("middle", (-12, 0, 12), 1.5), ("ends", (-76, 76), 3.0)):
            with self.subTest(part=part):
                paths = {i + 1: _skater(i, spots[i % len(spots)]) for i in range(12)}
                # A third of the pictures miss each skater, so some are worked out.
                lost = np.random.default_rng(7).random((13, 600)) < 0.25
                looks = _draw(
                    paths, _times(120, 0.03), hidden=lambda i, at: bool(lost[i, int(at * 5)])
                )
                # The map itself is not exact either.
                rink = _rink()
                camera = Camera(
                    -0.6, -47.8, 14.9, -0.0145, -0.33, 0.0103, CAMERA.pixel, 940.8, 1919.5
                )
                rink = Rink("drawn", 1, PICTURE, camera, rink.sheet, (), dict(ERRORS))
                errors = _errors(_unpacked(places(looks, rink, 120)), paths)
                for how in "sw":
                    off, stated = errors[how].T
                    self.assertGreater(len(off), 500)
                    self.assertGreaterEqual(float((off <= stated).mean()), 2 / 3, how)
                    self.assertLess(float(np.median(off)), bar, how)
                    # Honest, not merely wide.
                    self.assertLess(float(np.median(stated)), bar, how)

    def test_exact_boxes_give_exact_places_and_speeds(self) -> None:
        paths = {4: lambda t: (-20 + 12 * t, 3 + 0 * t)}
        looks = _draw(paths, _times(3), shake=0, foot=0)
        record = _unpacked(places(looks, _rink(), 3))
        self.assertLess(float(_errors(record, paths)["s"][:, 0].max()), 0.3)
        speed = _moves(movement(looks, _rink(), 3))[4]
        told = [v for v in speed.values() if v is not None]
        self.assertGreater(len(told), 15)
        self.assertLess(max(abs(v - 12) for v in told), 1.0)


class GapTests(unittest.TestCase):
    def test_what_is_seen_worked_out_and_filled_in(self) -> None:
        # Looks at 1.0 and 1.4, at 2.0 and 2.8, at 4.0 and 5.0, at 5.4 and 8.8.
        gone = {6, 11, 12, 13, 21, 22, 23, 24, *range(28, 44)}
        way = _skater(3, 0)
        looks = _draw({1: way}, _times(10), hidden=lambda i, at: round(at * 5) in gone)
        rows = places(looks, _rink(), 10)
        how = {m: v[2] for m, v in _unpacked(rows)[1].items()}
        self.assertEqual(sorted(how), list(range(0, 99)))
        # Two looks 0.2 seconds apart saw what lies between them.
        self.assertEqual("".join(how[m] for m in range(0, 10)), "s" * 10)
        self.assertEqual([how[m] for m in (10, 11, 12, 14)], ["s", "w", "w", "s"])
        self.assertEqual("".join(how[m] for m in range(20, 29)), "swwwwwwws")
        self.assertEqual("".join(how[m] for m in range(40, 51)), "sfffffffffs")

        self.assertEqual("".join(how[m] for m in range(54, 89)), "s" + "-" * 33 + "s")
        row = rows[0][0]
        self.assertEqual({row[k][m] for k in ("x", "y", "off") for m in range(55, 88)}, {0})
        # The steps go on from the last place before the gap.
        x, y = way(np.array([8.8]))
        back = _unpacked(rows)[1][88]
        self.assertLess(float(np.hypot(back[0] - x[0], back[1] - y[0])), 3)

        speed = _moves(movement(looks, _rink(), 10))[1]
        self.assertEqual({speed[m] for m in range(55, 88)}, {None})
        self.assertIsNotNone(speed[12])  # One look of seven is missing.
        for moment in (24, 45):
            self.assertIsNone(speed[moment])
        self.assertIsNone(speed[0])  # Only half of the looks around a path's end.

        off = {m: v[3] for m, v in _unpacked(rows)[1].items()}
        self.assertGreater(off[45], off[40] + 4)

    def test_a_box_behind_another_is_left_out_of_the_way(self) -> None:
        def passes(t: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
            return -9 + 3 * t, 1.5 + 0 * t

        looks = _draw({1: passes, 2: lambda t: (0 * t, 0 * t)}, _times(6), shake=0)
        # The finder sees what is left of them: the box is far too short.
        for at, spots in looks:
            if spots and 2.7 < at < 3.3:
                cut = round(0.2 * spots[0][4])
                spots[0][2] -= cut
                spots[0][4] -= cut
        record = _unpacked(places(looks, _rink(), 6))
        t = np.arange(58) / 10
        x = np.array([record[1][m][0] for m in range(58)])
        self.assertLess(np.abs(x - passes(t)[0]).max(), 0.5)
        self.assertLess(max(abs(record[1][m][1] - 1.5) for m in range(58)), 0.5)
        self.assertNotIn("s", {record[1][m][2] for m in range(28, 33)})
        self.assertEqual({at[2] for at in record[2].values()}, {"s"})

    def test_somebody_who_stays_behind_another_keeps_their_boxes(self) -> None:
        paths = {1: lambda t: (0 * t, 1.5 + 0 * t), 2: lambda t: (0 * t, 0 * t)}
        record = _unpacked(places(_draw(paths, _times(6), shake=0), _rink(), 6))
        self.assertEqual({at[2] for at in record[1].values()}, {"s"})

    def test_a_short_gap_behind_another_tells_a_speed(self) -> None:
        def told(
            last: float, over: tuple[float, float] = (2.9, 9), behind: bool = True
        ) -> tuple[set[str], list[int | None]]:
            """Nothing of them between 2.9 and `last`; `over` is when the other hides them."""
            at = lambda t: (-9 + 3 * t, 1.5 + 0 * t)
            covers = lambda t: behind & (t > over[0]) & (t < min(over[1], last))
            front = lambda t: (np.where(covers(t), at(t)[0], 60), 0 * t)
            missed = lambda i, t: i == 1 and 2.9 < t < last and not covers(t)
            looks = _draw({1: at, 2: front}, _times(8), shake=0, hidden=missed)
            record = _unpacked(places(looks, _rink(), 8))[1]
            speed = _moves(movement(looks, _rink(), 8))[1]
            gap = range(30, round(last * 10))
            return {record[m][2] for m in gap}, [speed[m] for m in gap]

        how, speeds = told(3.5)
        self.assertEqual(how, {"w"})
        for v in speeds:
            self.assertIsNotNone(v)
            self.assertLess(abs(v - 3), 1)
        # A longer gap is filled, and never called sure.
        how, speeds = told(4.3)
        self.assertIn("f", how)
        self.assertIn(None, speeds)
        # One covered look among those missed says nothing, and neither does none.
        self.assertIn(None, told(3.5, over=(3.1, 3.3))[1])
        self.assertIn(None, told(3.5, behind=False)[1])

    def test_speeds_are_counted_at_the_slower_pace(self) -> None:
        # 3.75 looks a second of film with 29.97 pictures: 8 pictures a look.
        times = np.arange(100) * 8 * 1001 / 30000
        looks = _draw({1: _skater(5, -20)}, times)
        speed = _moves(movement(looks, _rink(), 26))[1]
        self.assertGreater(sum(speed[m] is not None for m in range(20, 240)), 200)

    def test_looks_further_apart_than_0_8_seconds_do_not_work_it_out(self) -> None:
        looks = _draw({1: _skater(3, 0)}, np.r_[_times(2), _times(2, 2.69)])
        how = "".join(places(looks, _rink(), 5)[0][0]["how"])
        self.assertEqual(how[19:28], "ffffffffs")

    def test_a_dropped_picture_is_film_time(self) -> None:
        times = np.delete(_times(10, 0.04), [3, 4, 17])
        looks = _draw({1: _skater(5, 0)}, times)
        record = _unpacked(places(looks, _rink(), 10))[1]
        self.assertEqual((min(record), max(record)), (0, 98))
        self.assertEqual(record[98][2], "s")
        self.assertNotEqual(record[7][2], "s")

    def test_nothing_is_filled_across_a_break_of_the_film(self) -> None:
        times = np.r_[_times(20), _times(10, 130)]
        looks = _draw({1: _skater(2, 0), 2: _skater(8, 10)}, times)
        looks[100:100] = [(20 + i * 0.2, None) for i in range(10)]
        minutes = places(looks, _rink(), 180)
        self.assertEqual([len(rows) for rows in minutes], [2, 0, 2])
        self.assertEqual(minutes[0][0]["from"], 0)
        # The same id is there again: the break between is nothing, not a way.
        self.assertEqual(minutes[0][0]["how"][198:], "s" + "-" * 401)
        self.assertEqual(minutes[2][0]["how"][:101], "-" * 100 + "s")

    def test_the_least_seen_paths_are_left_out_over_the_limits(self) -> None:
        # 42 at once, two of them seen less: and in another minute 410 paths.
        crowd = {i + 1: _skater(i, (-60, 0, 60)[i % 3]) for i in range(42)}
        looks = _draw(crowd, _times(4), hidden=lambda i, at: i in (5, 9) and at > 2)
        rows = places(looks, _rink(), 4)[0]
        self.assertEqual(
            sorted(r["id"] for r in rows), [i for i in range(1, 43) if i not in (5, 9)]
        )
        moved = movement(looks, _rink(), 4)[0]
        self.assertEqual([r["id"] for r in moved], [r["id"] for r in rows])

        many: list[Look] = [(float(t), []) for t in _times(60)]
        for i in range(410):
            a = i % 280
            seen = 3 if i in (7, 300) else 4
            for look in _draw({i + 1: _skater(i, 0)}, _times(seen / 5, a / 5)):
                many[round(look[0] * 5)][1].extend(look[1])
        rows = places(many, _rink(), 60)[0]
        self.assertEqual(len(rows), 400)
        self.assertNotIn(8, [r["id"] for r in rows])
        self.assertNotIn(301, [r["id"] for r in rows])

    def test_a_jump_gives_no_speed_and_is_not_worked_out(self) -> None:
        # Two skaters wrongly joined: forty feet in 0.4 seconds.
        def joined(t: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
            return np.where(t < 3.1, -30 + 5 * t, 10 + 5 * t), 0 * t

        looks = _draw({1: joined}, _times(6), hidden=lambda i, at: round(at * 5) == 16)
        record = _unpacked(places(looks, _rink(), 6))[1]
        self.assertEqual({record[m][2] for m in (31, 32, 33)}, {"f"})
        speed = _moves(movement(looks, _rink(), 6))[1]
        self.assertLess(max(v for v in speed.values() if v is not None), 9)

    def test_nobody_is_faster_than_32(self) -> None:
        # A path that runs away faster than anybody skates, without one large step.
        paths = {1: lambda t: (-90 + 45 * t, 0 * t), 2: _skater(1, 0)}
        looks = _draw(paths, _times(4), shake=0)
        moves = movement(looks, _rink(), 4)
        for name in ("speed", "accel"):
            values = _moves(moves, name)
            self.assertTrue(all(v is None for v in values[1].values()), name)
            self.assertTrue(any(v is not None for v in values[2].values()), name)


class FormTests(unittest.TestCase):
    def test_a_path_goes_on_over_a_minutes_end(self) -> None:
        paths = {7: _skater(4, 0)}
        looks = _draw(paths, _times(10, 55))
        minutes = places(looks, _rink(), 65)
        first, second = minutes[0][0], minutes[1][0]
        self.assertEqual((first["from"], len(first["how"]), second["from"]), (550, 50, 0))
        self.assertEqual((first["id"], second["id"]), (7, 7))
        record = _unpacked(minutes)[7]
        self.assertLess(abs(record[600][0] - record[599][0]), 4)
        speed = _moves(movement(looks, _rink(), 65))[7]
        self.assertIsNotNone(speed[599])
        self.assertIsNotNone(speed[600])

    def test_rinks_of_other_sizes(self) -> None:
        for sheet in (Sheet(185, 85, 25), Sheet(200, 100, 25.5), Sheet(197, 98.4, 29)):
            with self.subTest(sheet=sheet):
                end = sheet.length / 2 - 20
                paths = {1: _skater(1, -end, 8), 2: _skater(2, end, 8)}
                looks = _draw(paths, _times(20))
                record = _unpacked(places(looks, _rink(sheet), 20), sheet)
                self.assertEqual(sorted(record), [1, 2])
                self.assertLess(float(np.median(_errors(record, paths)["s"][:, 0])), 3)

    def test_boxes_off_the_ice_short_paths_and_a_refused_map_give_nothing(self) -> None:
        paths = {
            1: _skater(1, 0),
            2: lambda t: (0 * t, 60 + 0 * t),  # In the stands.
        }
        looks = _draw(paths, _times(5))
        looks = _draw({3: _skater(6, 0)}, _times(5), hidden=lambda i, at: at > 0.3) + looks
        self.assertEqual([r["id"] for r in places(looks, _rink(), 5)[0]], [1])
        self.assertEqual(places(looks, _rink(refused="ends off"), 5), [[]])
        self.assertEqual(places([], _rink(), 61), [[], []])
        self.assertEqual(movement([(0.0, []), (0.2, None)], _rink(), 1), [[]])

    def test_the_drawing_colors_change_nothing_else_of_a_record(self) -> None:
        paths = {i + 1: _skater(i, (-70, -20, 20, 70)[i % 4]) for i in range(12)}
        looks = _draw(paths, _times(70))
        for _, spots in looks:
            for spot in spots or ():
                spot[8] = 14 if spot[0] <= 6 else 11
        ticks = [[0, 0, 90, 1, spots, round(at * 1e6)] for at, spots in looks]
        index = {"version": 1, "seconds": 69.9, "parts": [{"start": 0, "seconds": 70}]}
        trunk = {14: (0.2, 0.4, 0.6), 11: (0.1, 0.05, 0.2)}
        worn = {i: [(14 if i <= 6 else 11, trunk[14 if i <= 6 else 11])] for i in paths}
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "0.json").write_text(json.dumps(ticks))

            def made(**worn_by: Any) -> tuple[Any, ...]:
                shutil.rmtree(folder / "record", ignore_errors=True)
                of = {"map": "drawn.1", "rules": "1"}
                head, numbers = build(index, folder, _rink(), of, {}, {}, **worn_by)
                out = folder / "record"
                files = sorted(f.read_bytes() for f in out.rglob("*.gz"))
                self.assertEqual(json.loads((out / "head.json").read_bytes()), head)
                return head, numbers, files

            head, numbers, files = made()
            self.assertNotIn("kits", head)
            self.assertEqual(set(head["sides"].values()), {11, 14})
            colored, same_numbers, same_files = made(worn=worn)
            self.assertEqual(set(colored.pop("kits")), {"a", "b"})
            # The cloth also judges the paths, so they and all made from them have other names.
            self.assertNotEqual(colored["parts"]["paths"], head["parts"]["paths"])
            self.assertEqual(colored["parts"]["places"], head["parts"]["places"])
            colored["parts"] = head["parts"]
            self.assertEqual((colored, same_numbers, same_files), (head, numbers, files))

    def test_a_puck_without_time_is_left_out_and_the_record_stands(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(20))
        ticks = [[0, 0, 90, 1, spots, round(at * 1e6)] for at, spots in looks]
        index = {"version": 1, "seconds": 20, "parts": [{"start": 0, "seconds": 20}]}
        # A puck sliding past the one skater.
        _, u, v = looks[0][1][0][:3]
        finder = Finder([(0.0, 20.0)], [(k / 10, u + 4 * k, v + 20, 0.95) for k in range(200)])
        every = {"places", "movement", "paths", "shifts", "clock", "tally", "puck", "plays", "answers"}
        needed = 20 * record_build._PUCK + record_build._AFTER_PUCK
        # Time is asked for at the start, for the shifts, and before each part after them.
        for stands, missing, word in (
            (2, {"clock", "tally", "puck", "plays", "answers"}, "record_out_of_time clock tally puck\n"),
            (3, {"tally", "puck", "plays", "answers"}, "record_out_of_time tally puck\n"),
            (4, {"puck", "plays", "answers"}, "record_out_of_time puck\n"),
            (5, {"plays"}, "record_out_of_time plays\n"),
            (6, set(), ""),
        ):
            asked: list[float] = []

            def check(left: float, asked: list[float] = asked, stands: int = stands) -> None:
                asked.append(left)
                if len(asked) > stands:
                    raise TimeoutError

            log = io.StringIO()
            with (
                self.subTest(stands=stands),
                tempfile.TemporaryDirectory() as temp,
                redirect_stderr(log),
            ):
                folder = Path(temp)
                (folder / "0.json").write_text(json.dumps(ticks))
                of = {"map": "drawn.1", "rules": "1"}
                seen = Sightings(finder, finder, judge())
                head, _ = build(index, folder, _rink(), of, {}, {}, check=check, sightings=seen)
                self.assertEqual(head["parts"].keys(), every - missing)
                files = list((folder / "record").glob("puck-*"))
                self.assertEqual(bool(files), "puck" not in missing)
                self.assertEqual(log.getvalue(), word)
        # The puck asks for the time it takes, which for 75 minutes is within what it may.
        self.assertEqual(asked[-2], needed)  # The plays ask last.
        self.assertLessEqual(
            75 * 60 * record_build._PUCK + record_build._AFTER_PUCK, record_build.PUCK_SECONDS
        )

    def test_only_a_fault_of_the_judge_itself_marks_it_failed(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(20))
        ticks = [[0, 0, 90, 1, spots, round(at * 1e6)] for at, spots in looks]
        index = {"version": 1, "seconds": 20, "parts": [{"start": 0, "seconds": 20}]}
        _, u, v = looks[0][1][0][:3]
        finder = Finder([(0.0, 20.0)], [(k / 10, u + 4 * k, v + 20, 0.95) for k in range(200)])
        broken = mock.Mock(**{"return_value.run.side_effect": RuntimeError})
        off_ice = mock.Mock(side_effect=ValueError("puck_one_finder"))
        late = mock.Mock(side_effect=TimeoutError)

        def says(spoil: Callable[[np.ndarray], None]) -> mock.Mock:
            def run(_: None, fed: dict[str, np.ndarray]) -> list[np.ndarray]:
                out = fed["s"].copy()
                spoil(out)
                return [out]

            return mock.Mock(**{"return_value.run.side_effect": run})

        no_number = says(lambda out: out.fill(np.nan))
        one_no_number = says(lambda out: out.put(0, np.nan))
        for fault, net, patch, failed in (
            ("unopened", b"x", None, ["puck-judge"]),
            ("cannot answer", judge(), ("onnxruntime.InferenceSession", broken), ["puck-judge"]),
            ("no numbers", judge(), ("onnxruntime.InferenceSession", no_number), ["puck-judge"]),
            ("one no number", judge(), ("onnxruntime.InferenceSession", one_no_number), ["puck-judge"]),
            ("off the ice", judge(), ("vision.record.build._puck", off_ice), []),
            ("out of time", judge(), ("vision.record.build._puck", late), []),
        ):
            with (
                self.subTest(fault=fault),
                tempfile.TemporaryDirectory() as temp,
                redirect_stderr(io.StringIO()) as log,
                mock.patch(*patch) if patch else nullcontext(),
                mock.patch.object(weights, "failed") as told,
            ):
                folder = Path(temp)
                (folder / "0.json").write_text(json.dumps(ticks))
                of = {"map": "drawn.1", "rules": "1"}
                seen = Sightings(finder, finder, net)
                build(index, folder, _rink(), of, {}, {}, sightings=seen)
                self.assertEqual(log.getvalue(), "record_no_puck\n")
                self.assertEqual([call.args[0] for call in told.call_args_list], failed)

    def test_an_order_of_the_released_networks_adds_their_names_to_the_head_and_nothing_else(
        self,
    ) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(20))
        ticks = [[0, 0, 90, 1, spots, round(at * 1e6)] for at, spots in looks]
        index = {"version": 1, "seconds": 20, "parts": [{"start": 0, "seconds": 20}]}
        _, u, v = looks[0][1][0][:3]
        finder = Finder([(0.0, 20.0)], [(k / 10, u + 4 * k, v + 20, 0.95) for k in range(200)])
        listed = json.loads(weights._MANIFEST.read_bytes())
        released = {part: listed[part]["live"] for part in weights.SHAPES}
        made = []
        for ran in ({}, released):
            weights.forget()
            self.addCleanup(weights.forget)
            for part, sha in ran.items():
                weights.opened(part, sha)
            with tempfile.TemporaryDirectory() as temp:
                folder = Path(temp)
                (folder / "0.json").write_text(json.dumps(ticks))
                of = {"map": "drawn.1", "rules": "1"}
                seen = Sightings(finder, finder, judge())
                with mock.patch.object(chip, "HERE", new=True):
                    build(index, folder, _rink(), of, {}, {}, sightings=seen)
                files = {
                    f.relative_to(folder): f.read_bytes()
                    for f in (folder / "record").rglob("*")
                    if f.is_file()
                }
            # The head is in the record too, and it alone may differ: by the new field.
            said = json.loads(files.pop(Path("record/head.json")))
            self.assertEqual(said.pop("nets"), ran)
            self.assertEqual(said.pop("forms", None), {"numbers": True} if ran else None)
            made.append((said, files))
        self.assertIn("puck", made[0][0]["parts"])
        self.assertTrue(made[0][1])
        self.assertEqual(made[0][0], made[1][0])
        self.assertEqual(made[0][1].keys(), made[1][1].keys())
        for name, data in made[0][1].items():
            self.assertEqual(data, made[1][1][name], name)

    def test_a_puck_figure_that_cannot_be_worked_out_leaves_the_puck(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(20))
        ticks = [[0, 0, 90, 1, spots, round(at * 1e6)] for at, spots in looks]
        index = {"version": 1, "seconds": 20, "parts": [{"start": 0, "seconds": 20}]}
        _, u, v = looks[0][1][0][:3]
        finder = Finder([(0.0, 20.0)], [(k / 10, u + 4 * k, v + 20, 0.95) for k in range(200)])
        seen = Sightings(finder, finder, judge())
        log = io.StringIO()
        broken = mock.patch("vision.record.build.puck_figure", side_effect=RuntimeError("x"))
        with tempfile.TemporaryDirectory() as temp, broken, redirect_stderr(log):
            folder = Path(temp)
            (folder / "0.json").write_text(json.dumps(ticks))
            of = {"map": "drawn.1", "rules": "1"}
            head, _ = build(index, folder, _rink(), of, {}, {}, sightings=seen)
            self.assertTrue(list((folder / "record").glob("puck-*")))
        self.assertIn("puck", head["parts"])
        self.assertNotIn("puck", head)
        self.assertEqual(log.getvalue(), "record_no_puck_figure\n")

    def test_a_scoreboard_that_cannot_be_read_costs_only_itself(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(20))
        ticks = [[0, 0, 90, 1, spots, round(at * 1e6)] for at, spots in looks]
        index = {"version": 1, "seconds": 20, "parts": [{"start": 0, "seconds": 20}]}
        dark = _nothing([0.0, 2.0], "dark")
        for read, said in (
            ({"return_value": (dark, mock.Mock(sha="a" * 64))}, ""),
            ({"side_effect": RuntimeError("x")}, "record_no_scoreboard\n"),
        ):
            boards = mock.Mock(**{f"read.{key}": value for key, value in read.items()})
            log = io.StringIO()
            with (
                self.subTest(said=said),
                tempfile.TemporaryDirectory() as temp,
                redirect_stderr(log),
            ):
                folder = Path(temp)
                (folder / "0.json").write_text(json.dumps(ticks))
                of = {"map": "drawn.1", "rules": "1"}
                head, _ = build(index, folder, _rink(), of, {}, {}, boards=boards)
                self.assertIn("tally", head["parts"])
                part = head["parts"].get("scoreboard")
                self.assertEqual(part and part["of"]["board"], None if said else "a" * 64)
            self.assertEqual(log.getvalue(), said)
            boards.read.assert_called_once_with(20)

    def test_the_puck_is_told_of_a_film_of_only_a_warmup(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(20))
        ticks = [[0, 0, 90, 1, spots, round(at * 1e6)] for at, spots in looks]
        index = {"version": 1, "seconds": 20, "parts": [{"start": 0, "seconds": 20}]}
        _, u, v = looks[0][1][0][:3]
        finder = Finder([(0.0, 20.0)], [(k / 10, u + 4 * k, v + 20, 0.95) for k in range(200)])
        warm = mock.patch("vision.record.build.only_warmup", return_value=True)
        told = mock.patch("vision.record.build.only_in_play", wraps=record_build.only_in_play)
        with tempfile.TemporaryDirectory() as temp, warm, told as limited:
            folder = Path(temp)
            (folder / "0.json").write_text(json.dumps(ticks))
            of = {"map": "drawn.1", "rules": "1"}
            seen = Sightings(finder, finder, judge())
            build(index, folder, _rink(), of, {}, {}, sightings=seen)
        self.assertIs(limited.call_args.args[2], True)

    def test_the_sheets_reach_the_goalies_and_the_log_gets_counts(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(20))
        ticks = [[0, 0, 90, 1, spots, round(at * 1e6)] for at, spots in looks]
        index = {"version": 1, "seconds": 20, "parts": [{"start": 0, "seconds": 20}]}
        sheets: list[TeamSheet] = [{"skaters": [4], "goalies": [30]}] * 2
        known = Dressed({"a": {30}, "b": {30}}, {"a": {4}, "b": {4}})
        lines, makes = [], []
        cases: list[Any] = [
            ((), None, lambda *a: a[:3]),  # Without the rule.
            ((), None, record_build.keep),
            (sheets, None, record_build.keep),
            (sheets, known, record_build.keep),
            ((), None, lambda *a: ([{**s, "kind": "unknown"} for s in a[0]], *a[1:3])),
        ]
        for given, sheet, rule in cases:
            told = mock.patch("vision.record.build.dressed", return_value=sheet)
            nets = mock.patch("vision.record.build.keep", side_effect=rule)
            log = io.StringIO()
            with tempfile.TemporaryDirectory() as temp, told, nets as kept, redirect_stderr(log):
                folder = Path(temp)
                (folder / "0.json").write_text(json.dumps(ticks))
                of = {"map": "drawn.1", "rules": "1"}
                head, _ = build(index, folder, _rink(), of, {}, {}, sheets=given)
            self.assertIs(kept.call_args.args[8], sheet)
            lines.append(log.getvalue())
            makes.append(head["parts"]["shifts"]["make"])
        self.assertEqual(
            lines, ["", "", "record_sheet open 0 0 0 0\n", "record_sheet known 0 0 0 0\n", ""]
        )
        # A film where nobody kept a net has the names it had without the rule.
        self.assertEqual(makes[:4], makes[:1] * 4)
        self.assertNotEqual(makes[4], makes[0])

    def test_a_third_color_among_a_sides_shades_gets_that_side(self) -> None:
        paths = {i + 1: _skater(i, (-70, -20, 20, 70)[i % 4]) for i in range(13)}
        # He, 13, comes on for 12.
        looks = _draw(
            paths, _times(90), hidden=lambda i, at: at > 58 if i == 12 else i == 13 and at < 60
        )
        color = {i: 5 if i == 13 else 11 if i <= 6 else 14 for i in paths}
        for _, spots in looks:
            for spot in spots or ():
                spot[8] = color[spot[0]]
        ticks = [[0, 0, 90, 1, spots, round(at * 1e6)] for at, spots in looks]
        index = {"version": 1, "seconds": 89.9, "parts": [{"start": 0, "seconds": 90}]}
        rng = np.random.default_rng(3)
        worn = {}
        for i in paths:
            trunk = (0.1, 0.05, 0.2) if i <= 6 else (0.2, 0.4, 0.6)
            shades = trunk * np.exp(rng.normal(0, 0 if i == 13 else 0.1, (100, 3)))
            worn[i] = [(color[i], (float(r), float(g), float(b))) for r, g, b in shades]
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "0.json").write_text(json.dumps(ticks))
            head, _ = build(
                index, folder, _rink(), {"map": "drawn.1", "rules": "1"}, {}, {}, worn=worn
            )

            def read(name: str) -> list[Any]:
                part = head["parts"][name]
                file = folder / "record" / record_file(name, part["make"], 0, part["files"])
                return unpack(name, file.read_bytes(), head)

            shifts, rows = read("shifts"), read("paths")
        [his] = [s for s in shifts if s["parts"][0][0] == 13]
        [mate] = [s for s in shifts if s["parts"][0][0] == 12]
        self.assertIsNotNone(his["side"])
        self.assertEqual((his["kind"], his["side"]), ("skater", mate["side"]))
        [row] = [r for r in rows if r[0] == 13]
        self.assertEqual(row[3], mate["side"])
        self.assertLess(row[4], 90)

    def _two_teams(
        self,
        named: int,
        league: bool = True,
        unnamed: bool = True,
        reads: Reads | None = None,
        closed: Collection[int] = (),
    ) -> tuple[Any, dict[str, Any], set[int], str]:
        """A film of a white team and a black one, with every so many of the black one's looks
        named: its head, its rows, the paths in black, and the log. Two lines of five a side,
        one side changing a little after the other. unnamed: with the cloth of the others."""

        def off(ident: int, at: float) -> bool:
            line = int((at + (4 if ident % 2 else 0)) // 45) % 2
            return line != (ident - 1) // 10

        paths = {i + 1: _skater(i, (-70, -20, 20, 70)[i // 2 % 4]) for i in range(20)}
        looks = _draw(paths, _times(490), hidden=off)
        ident = {}  # A new path for every shift.
        for at, spots in looks:
            for spot in spots or ():
                shift = int((at + (4 if spot[0] % 2 else 0)) // 45)
                spot[8] = 1 if spot[0] % 2 else 5 * (round(at * 10) % named == 0)
                spot[0] = ident.setdefault((spot[0], shift), 100 * shift + spot[0])
        dark = {path for (skater, _), path in ident.items() if skater % 2 == 0}
        rng = np.random.default_rng(3)
        worn = {}
        for path in ident.values():
            lit = rng.normal(0.04 if path in dark else 0.75, 0.004, 40).tolist()
            worn[path] = [
                (1 if path not in dark else 5 * (k % named == 0), (v, v, v))
                for k, v in enumerate(lit)
                if unnamed or path not in dark or k % named == 0
            ]
        index = {
            "version": 1,
            "seconds": 489.9,
            "parts": [{"start": 70 * n, "seconds": 70} for n in range(7)],
        }
        log = io.StringIO()
        with tempfile.TemporaryDirectory() as temp, redirect_stderr(log):
            folder = Path(temp)
            for n in range(7):
                ticks = [
                    [0, 0, 90, 1, spots, round((at - 70 * n) * 1e6)]
                    for at, spots in looks[350 * n : 350 * n + 350]
                ]
                (folder / f"{n}.json").write_text(json.dumps(ticks))
            of = {"map": "drawn.1", "rules": "1"}
            with mock.patch.object(record_build, "clock", wraps=record_build.clock) as clock:
                head, _ = build(
                    index, folder, _rink(), of, {}, reads or {}, closed, worn=worn, league=league
                )
            self.assertIs(clock.call_args.args[3], league)  # The longest period is a league's.
            read = {}
            for name in ("paths", "shifts"):
                part = head["parts"][name]
                file = folder / "record" / record_file(name, part["make"], 0, part["files"])
                read[name] = unpack(name, file.read_bytes(), head)
        return head, read, dark, log.getvalue()

    def test_a_dark_team_without_a_color_name_has_its_side_from_start_to_end(self) -> None:
        head, read, dark, log = self._two_teams(named=1000)
        self.assertEqual(log, "")
        self.assertEqual(head["sides"], {"a": 1, "b": 17})
        self.assertEqual(set(head["kits"]), {"a", "b"})
        told = {row[0]: row[3] for row in read["paths"]}
        self.assertEqual(told, {path: "b" if path in dark else "a" for path in told})
        for shift in read["shifts"]:
            of_path = {told[part[0]] for part in shift["parts"]}
            self.assertEqual(of_path, {shift["side"]})

    def test_sides_by_cloth_that_skated_too_unevenly_give_way_to_the_names(self) -> None:
        self.assertEqual(self._two_teams(named=3)[0]["sides"], {"a": 1, "b": 17})
        with mock.patch.object(record_build, "lopsided", return_value=True):
            head, read, dark, log = self._two_teams(named=3)
        self.assertEqual(log, "record_sides_uneven\n")
        self.assertEqual(head["sides"], {"a": 1, "b": 5})
        told = {row[0]: row[3] for row in read["paths"]}
        self.assertEqual(told, {path: "b" if path in dark else "a" for path in told})

    def test_the_numbers_of_the_forgotten_do_not_tell_the_teams(self) -> None:
        his, theirs = [(5.0, 7, 0.96)] * 3, [(5.0, 8, 0.96)] * 3
        with mock.patch.object(record_build, "told_paths", wraps=record_build.told_paths) as told:
            self._two_teams(named=1000, reads={1: his, 2: theirs}, closed={1})
        self.assertEqual(told.call_args.args[3], {2: theirs})

    def test_only_a_leagues_game_has_its_teams_told_by_their_cloth(self) -> None:
        """Any other film has the record it has by the names alone, file names and all."""
        for named, sides in ((3, {"a": 1, "b": 5}), (1000, {"a": None, "b": None})):
            with self.subTest(named=named):
                head, read, _, log = self._two_teams(named, league=False)
                self.assertEqual((head["sides"], log), (sides, ""))
                by_names = self._two_teams(named, league=False, unnamed=False)
                self.assertEqual((head, read), by_names[:2])

    def test_build_writes_the_record_beside_the_maps(self) -> None:
        paths = {i + 1: _skater(i, (-70, -20, 20, 70)[i % 4]) for i in range(12)}
        # One is out of sight for half a minute and comes back over a minute's end.
        looks = _draw(paths, _times(120), hidden=lambda i, at: i == 3 and 45 < at < 75)
        index = {
            "version": 1,
            "seconds": 119.9,
            "parts": [{"start": 20 * i, "seconds": 20} for i in range(6)],
        }
        of = {"map": "drawn.1", "rules": "1"}
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            for n in range(6):
                ticks = [
                    [0, 0, 90, 1, spots, round((at - 20 * n) * 1e6)]
                    for at, spots in looks[100 * n : 100 * n + 100]
                ]
                (folder / f"{n}.json").write_text(json.dumps(ticks))
            reads = {1: [(12.345 + 0.2 * n, 97, 0.96) for n in range(9)]}
            head, numbers = build(index, folder, _rink(), of, {}, reads)
            out = folder / "record"
            self.assertEqual(numbers, [(1, 97, 7, 5, 89, 123, 139)])
            # The single readings are for the shifts and stay out of the files.
            for file in out.rglob("*.gz"):
                self.assertNotIn(b"12.345", gzip.decompress(file.read_bytes()))
            self.assertEqual(check_head(json.loads((out / "head.json").read_bytes())), head)
            self.assertEqual(
                (head["v"], head["seconds"], head["rate"], head["looks"]), (1, 120, 10, 5)
            )
            self.assertIn([100, 42.5], head["rink"]["dots"])
            self.assertEqual(
                set(head["parts"]), {"places", "movement", "paths", "shifts", "clock", "tally"}
            )
            self.assertEqual(head["parts"]["places"]["files"], 2)
            # The form takes every file, and reads them together.
            read: dict[str, dict[int, Any]] = {}
            for name, part in head["parts"].items():
                read[name] = {}
                for n in range(part["files"]):
                    file = out / record_file(name, part["make"], n, part["files"])
                    read[name][n] = unpack(name, file.read_bytes(), head)
            record = open_record(head, read)
            # At second 10 one of them is behind another.
            self.assertEqual([record.present(at).seen for at in (10, 11)], [11, 12])
            self.assertIsNone(record.show(3, 59.9))
            self.assertIsNone(record.show(3, 60.0))
            self.assertIsNotNone(record.judge(3, 80, "him"))
            self.assertEqual(read["paths"][0][0], [1, "skater", 40, None, 0, 0, 1198])
            # Two minutes of twelve: 75 minutes of as many stay under 4 MB.
            size = sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
            self.assertLess(size * 75 / 2, 4 * 1024 * 1024)

            # The number is carried over the whole of its path, and is not in the file.
            [mine] = [s for s in read["shifts"][0] if s["parts"][0][0] == 1]
            self.assertNotIn("number", mine)
            said = carry(record, read["shifts"][0], numbers)
            self.assertEqual({said.at(1, at).number for at in (0, 50, 119)}, {97})

            before = {f.relative_to(out): f.read_bytes() for f in out.rglob("*") if f.is_file()}
            build(index, folder, _rink(), of, {}, reads)
            after = {f.relative_to(out): f.read_bytes() for f in out.rglob("*") if f.is_file()}
            self.assertEqual(before, after)
            # Somebody forgotten: other shifts, in another place, and no number.
            again, numbers = build(index, folder, _rink(), of, {}, reads, closed=[1])
            self.assertEqual(numbers, [])
            self.assertNotEqual(again["parts"]["shifts"], head["parts"]["shifts"])
            self.assertNotEqual(again["parts"]["paths"], head["parts"]["paths"])
            self.assertEqual(again["parts"]["places"], head["parts"]["places"])
            # Over a limit of the form nothing at all is written.
            shutil.rmtree(out)
            with mock.patch.object(form, "MAX_STRETCHES", 3), self.assertRaises(ValueError):
                build(index, folder, _rink(), of, {}, reads)
            self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main()
