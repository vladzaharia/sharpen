"""One look's hint on drawn shirts. No film."""

from __future__ import annotations

import unittest
from unittest import mock

import numpy as np
from vision import roles

BOX = np.array([[0, 0, 48, 96]])


def _shirt(stripes: bool, color: tuple[int, int, int] = (40, 40, 190)) -> np.ndarray:
    """A figure on pale ice: a shirt of one color, or black and white stripes."""
    picture = np.full((96, 48, 3), 225, np.uint8)
    picture[16:52, 8:40] = color
    if stripes:
        for x in range(8, 40):
            picture[16:52, x] = 20 if (x // 4) % 2 else 235
    picture[52:92, 14:34] = 30
    return picture


def _hint(picture: np.ndarray, kind: int | None = None) -> int:
    return roles.hint(picture, BOX, None if kind is None else [kind])[0]


class Hint(unittest.TestCase):
    def test_stripes_are_an_officials(self) -> None:
        self.assertEqual(_hint(_shirt(True), 2), roles.STRIPED)
        self.assertEqual(_hint(_shirt(True)), roles.STRIPED)

    def test_a_plain_shirt_the_finder_calls_official_says_nothing(self) -> None:
        self.assertEqual(_hint(_shirt(False), 2), roles.NOTHING)
        self.assertEqual(_hint(_shirt(False, (20, 20, 20)), 2), roles.NOTHING)

    def test_weaker_stripes_count_only_where_the_finder_agrees(self) -> None:
        with mock.patch.object(roles, "_striped", return_value=0.6):
            self.assertEqual(_hint(_shirt(True), 2), roles.STRIPED)
            self.assertEqual(_hint(_shirt(True), 0), roles.PLAIN)

    def test_a_plain_shirt_is_a_skaters(self) -> None:
        self.assertEqual(_hint(_shirt(False), 0), roles.PLAIN)
        self.assertEqual(_hint(_shirt(False)), roles.PLAIN)

    def test_the_goalie_is_the_finders_naming(self) -> None:
        self.assertEqual(_hint(_shirt(False), 1), roles.GEAR)

    def test_a_small_box_or_one_off_the_picture_says_nothing(self) -> None:
        picture = _shirt(True)
        boxes = np.array([[0, 0, 12, 30], [200, 200, 40, 90]])
        self.assertEqual(roles.hint(picture, boxes), [roles.NOTHING, roles.NOTHING])


if __name__ == "__main__":
    unittest.main()
