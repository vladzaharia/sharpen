"""Drawn skaters. A reading of whoever stood in front is not given to the one behind."""

from __future__ import annotations

import unittest

import numpy as np
from test_bodies_make import looks_at, points_at
from vision.record.bodies.join import kept
from vision.record.bodies.own import Path, own
from vision.record.bodies.space import Floats
from vision.rinkmap import Camera

CAMERA = Camera(100, -20, 25, 0, -0.45, 0, 0.0008, 960, 1920)
N = 41


def _path(x: float, y: float, dx: float) -> tuple[Floats, Floats]:
    """Somebody who goes straight on: the spots and a row for each second moment."""
    spots = np.column_stack((x + dx * np.arange(N) / 10, np.full(N, y)))
    way = np.full(N, 0.0 if dx > 0 else np.pi)
    points = points_at(spots, way, "skater")
    said = looks_at(1, 0, points, spots, way, CAMERA)
    return spots, np.array([kept(look) for look in said])


class OwnTests(unittest.TestCase):
    def setUp(self) -> None:
        # They pass one another at the moment 20, half a step apart.
        self.a, self.front = _path(80, 40, 10)
        self.b, self.back = _path(121, 41.5, -10)

    def own(self, front: Floats, back: Floats) -> list[Floats]:
        return own([Path(0, self.a, front), Path(0, self.b, back)], CAMERA, 0.6)

    def test_two_who_pass_keep_all_their_looks(self) -> None:
        front, back = self.own(self.front, self.back)
        np.testing.assert_array_equal(front, self.front)
        np.testing.assert_array_equal(back, self.back)

    def test_one_body_read_twice_stays_with_the_path_it_fits(self) -> None:
        read = self.back.copy()
        read[9:12, 1:] = self.front[9:12, 1:]
        front, back = self.own(self.front, read)
        np.testing.assert_array_equal(front, self.front)
        np.testing.assert_array_equal(back, np.delete(self.back, range(9, 12), axis=0))

    def test_a_reading_of_whoever_has_none_is_taken_away(self) -> None:
        read = self.back.copy()
        read[10, 1:] = self.front[10, 1:]
        front, back = self.own(np.delete(self.front, 10, axis=0), read)
        np.testing.assert_array_equal(front, np.delete(self.front, 10, axis=0))
        np.testing.assert_array_equal(back, np.delete(self.back, 10, axis=0))

    def test_a_path_that_just_ended_still_has_a_place(self) -> None:
        read = self.back.copy()
        read[10, 1:] = self.front[10, 1:]
        ended = Path(0, self.a[:19], self.front[:10])
        _, back = own([ended, Path(0, self.b, read)], CAMERA, 0.6)
        np.testing.assert_array_equal(back, np.delete(self.back, 10, axis=0))

    def test_a_path_without_looks_or_alone_changes_nothing(self) -> None:
        none = np.zeros((0, 73))
        front, back = self.own(self.front, none)
        np.testing.assert_array_equal(front, self.front)
        self.assertEqual(back.shape, (0, 73))


if __name__ == "__main__":
    unittest.main()
