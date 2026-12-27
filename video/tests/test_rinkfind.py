"""A rink nobody has marked, drawn: found with its sizes, or no map at all."""

from __future__ import annotations

import unittest
from dataclasses import replace

import numpy as np
from rink_drawn import Drawn, draw
from vision.rinkfind import Found, choose, discover
from vision.rinkmap import METRIC, Camera, Rink, Sheet, read

HERE = Camera(0, -50, 20, 0, -0.3, 0, 0.0008, 960, 1919.5)


def _found(off: float, book: Sheet | None = None, **other: object) -> Found:
    errors: dict[str, float | None] = {"middle": off, "ends": 2 * off}
    there = replace(HERE, height=20.8, y=-52) if book else HERE
    rink = Rink("new", 1, (3840, 1920), there, book or Sheet(), (), errors)
    return replace(Found(rink, 0.8, 4, off), **other)  # type: ignore[arg-type]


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


if __name__ == "__main__":
    unittest.main()
