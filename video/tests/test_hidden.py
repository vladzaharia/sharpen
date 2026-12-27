"""Made-up boxes. Somebody half hidden keeps their path where the finder's box was dropped."""

from __future__ import annotations

import unittest
from collections.abc import Collection

import numpy as np
from test_joins import Trace, _marks, _skate
from vision.contacts import Contact, _union
from vision.detection import _apart
from vision.hidden import fill
from vision.paths import ContactPoint
from vision.replay_tracker import Segment
from vision.visibility import Mark


def _behind(front: Trace, ticks: Collection[int], x: int, dx: int, tall: int = 98) -> None:
    for p in front:
        if p.tick in ticks:
            box = x + dx * p.tick, 802, 42, tall
            p.behind = (ContactPoint(p.tick, box, 0.0, False, (), ()),)


def _line(by_tick: dict[int, list[Mark]], first: ContactPoint) -> list[ContactPoint]:
    at = {m.point: m for row in by_tick.values() for m in row}
    out = [first]
    while after := at[out[-1]].following:
        assert at[after].previous is out[-1]
        out.append(after)
    return out


class HiddenTests(unittest.TestCase):
    def setUp(self) -> None:
        # One goes by behind another, who stands. Four looks have one box for the two.
        self.front = _skate(range(20), 720, 0)
        self.gone = _skate(range(8), 600, 12) + _skate(range(12, 20), 600, 12)

    def test_a_dropped_box_goes_into_the_gap_of_who_is_expected_there(self) -> None:
        _behind(self.front, range(20), 600, 12)
        marks = _marks(self.front, self.gone)
        fill(marks, 24)
        line = _line(marks, self.gone[0])
        self.assertEqual([p.tick for p in line], list(range(20)))
        self.assertEqual([p.box[0] for p in line[8:12]], [696, 708, 720, 732])
        self.assertEqual(_line(marks, self.front[0]), self.front)
        added = [m for row in marks.values() for m in row if m.point in line[8:12]]
        self.assertTrue(all(m.quality == 1 and m.shirt is None for m in added))

    def test_a_box_far_from_the_place_or_of_another_height_is_left(self) -> None:
        for x, tall in ((640, 98), (600, 60)):
            _behind(self.front, range(20), x, 12, tall)
            marks = _marks(self.front, self.gone)
            fill(marks, 24)
            self.assertEqual(_line(marks, self.gone[0]), self.gone)

    def test_a_path_that_is_only_there_in_the_gap_is_no_other_body(self) -> None:
        # Every single skater has a second box. This is the same one under a new name.
        same = _skate(range(8, 12), 600, 12)
        _behind(same, range(20), 600, 12)
        marks = _marks(same, self.gone)
        fill(marks, 24)
        self.assertEqual(_line(marks, self.gone[0]), self.gone)

    def test_a_look_never_has_more_marks_than_the_limit(self) -> None:
        _behind(self.front, range(20), 600, 12)
        marks = _marks(self.front, self.gone)
        fill(marks, 1)
        self.assertEqual(_line(marks, self.gone[0]), self.gone)

    def test_the_marker_goes_on_through_the_dropped_boxes(self) -> None:
        _behind(self.front, range(20), 600, 12)
        shown: list[list[list[int]]] = []
        segment = Segment(0, (3840, 1920), lambda _, at, row, cut: shown.append(row))
        for t in range(20):
            row = [p for p in (*self.front, *self.gone) if p.tick == t]
            segment.add(t / 5, t == 0, row)
        segment.finish()
        serials = [sorted(spot[0] for spot in row) for row in shown]
        self.assertEqual(serials, [serials[0]] * 20)
        self.assertEqual(len(serials[0]), 2)
        (spot,) = (s for s in shown[9] if s[8] == 1 and s[1] == 708)
        self.assertEqual((spot[5], spot[6], spot[7]), (1, 1, -1))


class HeldTests(unittest.TestCase):
    def test_the_finder_holds_the_unlike_boxes_it_drops_with_the_one_kept(self) -> None:
        boxes = np.array([(100, 100, 40, 100), (102, 101, 40, 100), (112, 100, 40, 100)])
        found = _apart(boxes, np.array([0.9, 0.8, 0.05]), np.zeros(3, int))
        self.assertEqual([one.behind for one in found], [((112, 100, 40, 100),)])
        self.assertFalse(found[0].shared)

    def test_the_second_merging_holds_them_too(self) -> None:
        front = Contact((100, 100, 40, 100), 0.9, True, True, behind=((112, 100, 40, 100),))
        other = Contact((115, 100, 40, 100), 0.5, True, False, behind=((118, 100, 40, 100),))
        (kept,) = _union([other, front])
        self.assertEqual(
            [box[0] for box in kept.behind],
            [112, 115, 118],
        )
        self.assertFalse(kept.shared)


if __name__ == "__main__":
    unittest.main()
