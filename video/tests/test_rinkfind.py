"""A rink nobody has marked, drawn: found with its sizes, or no map at all."""

from __future__ import annotations

import unittest
from dataclasses import replace
from time import process_time

import numpy as np
from rink_drawn import Drawn, draw
from vision.rinkfind import BOOK_FT, Found, alike, choose, discover
from vision.rinkmap import METRIC, Camera, Rink, Sheet, read

HERE = Camera(0, -50, 20, 0, -0.3, 0, 0.0008, 960, 1919.5)


def _found(off: float, sheet: Sheet | None = None, **other: object) -> Found:
    errors: dict[str, float | None] = {"middle": off, "ends": 2 * off}
    there = replace(HERE, height=20.8, y=-52) if sheet else HERE
    rink = Rink("new", 1, (3840, 1920), there, sheet or Sheet(), (), errors)
    book = dict.fromkeys(("goal", "end_dot", "neutral_dot", "across"), 0.1)
    return replace(Found(rink, 0.8, 4, off, book=book, tall=1.0), **other)  # type: ignore[arg-type]


def _off(drawn: Drawn, rink: Rink) -> float:
    """Feet the map is off, at the worst of many places all over the ice."""
    x, y = (a.ravel() for a in np.meshgrid(np.arange(-80, 81, 20), np.arange(-20, 41, 10)))
    a, b = rink.camera.feet(*drawn.pixels(x, y))
    return float(np.hypot(a - x, b - y).max())


class RinkFindTests(unittest.TestCase):
    def test_a_sheet_in_meters_is_found_and_kept(self) -> None:
        drawn = draw(1101, kind="metric")
        rink, why = discover(drawn.image, "new")
        self.assertIsNone(why)
        assert rink is not None
        self.assertTrue(rink.go and rink.sheet.metric)
        self.assertLess(_off(drawn, rink), 0.5)
        self.assertEqual(read(rink.write()), rink)

    def test_a_sheet_under_snow_behind_glass_is_found(self) -> None:
        drawn = draw(9001, snow=True)
        rink, why = discover(drawn.image, "new")
        self.assertIsNone(why)
        assert rink is not None
        self.assertLess(_off(drawn, rink), 0.5)

    def test_paint_of_no_book_gives_no_map(self) -> None:
        for snow in (False, True):
            self.assertIsNone(discover(draw(3000, "odd", snow=snow).image, "new")[0])

    def test_paint_a_foot_off_the_book_gives_no_map(self) -> None:
        # Cameras that bend to such paint were up to 1.9 feet wrong and said 0.3 and less.
        for seed, off in ((711, {"end_dot": -1.0}), (720, {"goal": 1.0}), (700, {"across": 1.5})):
            with self.subTest(off):
                drawn = draw(seed, kind="standard", off=off)
                self.assertIsNone(discover(drawn.image, "new")[0])

    def test_waves_of_several_lenses_leave_a_map_right(self) -> None:
        drawn = draw(9001, snow=True, waves=2)
        rink = discover(drawn.image, "new")[0]
        assert rink is not None
        self.assertLess(_off(drawn, rink), 1)

    def test_the_search_can_be_stopped_every_few_seconds(self) -> None:
        picture = draw(3000, "odd").image
        asked = [process_time()]
        discover(picture, "new", lambda: asked.append(process_time()))
        asked.append(process_time())
        self.assertGreater(len(asked), 10)
        self.assertLess(max(np.diff(asked)), 4)

        def stop() -> None:
            raise TimeoutError

        with self.assertRaises(TimeoutError):
            discover(picture, "new", stop)

    def test_a_picture_without_ice_gives_no_map(self) -> None:
        for picture in (np.zeros((480, 960, 3), np.uint8), np.full((480, 960, 3), 230, np.uint8)):
            self.assertIsNone(discover(picture, "new")[0])

    def test_two_maps_that_fit_alike_give_none(self) -> None:
        clear, other = _found(0.05), _found(0.14, METRIC)
        self.assertIs(choose([other, clear])[0], clear.rink)
        close = [_found(0.1), _found(0.11, METRIC)]
        self.assertEqual(choose(close), (None, "two maps fit"))
        same = [_found(0.11), _found(0.1)]
        self.assertIs(choose(same)[0], same[1].rink)

    def test_marks_alone_are_not_enough(self) -> None:
        for wrong in (_found(0.05, circles=2), _found(0.05, circle_ft=0.3), _found(0.3)):
            self.assertIsNone(choose([wrong])[0])
        self.assertIsNone(choose([])[0])
        self.assertIsNone(choose([_found(0.05, tall=0.4)])[0])
        # Circles a little off are a lens off its rule, or paint off its book.
        for place, most in BOOK_FT.items():
            for feet, good in ((most - 0.05, True), (most + 0.05, False)):
                moved = {**(_found(0.05).book or {}), place: feet}
                rink = choose([_found(0.05, circle_ft=0.2, book=moved)])[0]
                self.assertEqual(rink is not None, good, place)
        lens = _found(0.05, circle_ft=0.2)
        self.assertIs(choose([lens])[0], lens.rink)

    def test_the_stated_error_covers_the_true_one(self) -> None:
        for seed in (1101, 1100):  # The second has sizes of its own.
            drawn = draw(seed)
            rink = discover(drawn.image, "new")[0]
            assert rink is not None
            for part, x in (("middle", [-20, 0, 20]), ("ends", [-80, -60, 60, 80])):
                gx, gy = (a.ravel() for a in np.meshgrid(x, np.arange(-20, 41, 10)))
                a, b = rink.camera.feet(*drawn.pixels(gx, gy))
                said = rink.errors[part]
                assert said is not None
                self.assertLessEqual(float(np.median(np.hypot(a - gx, b - gy))), said)

    def test_only_a_full_sheet_of_its_book_is_believed(self) -> None:
        for sheet, good in (
            (Sheet(190, 92, 27), True),
            (Sheet(180, 85), False),
            (Sheet(200, 76), False),
            (Sheet(200, 85, 29), False),
            (METRIC, True),
            (replace(METRIC, width=85.3), True),
            (replace(METRIC, blue=24.9), False),
            (replace(METRIC, length=200.6), False),
        ):
            with self.subTest(sheet):
                self.assertEqual(choose([_found(0.05, sheet)])[0] is not None, good)

    def test_two_maps_of_one_camera_are_alike(self) -> None:
        one = _found(0.05).rink
        assert one is not None
        for yaw, same in ((0.001, True), (0.02, False)):
            other = replace(one, camera=replace(one.camera, yaw=yaw))
            self.assertEqual(alike(one, other), same)


if __name__ == "__main__":
    unittest.main()
