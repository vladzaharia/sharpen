"""Synthetic end crops for ambiguous motion and lost goal geometry."""

from __future__ import annotations

import unittest
from unittest.mock import patch

import numpy as np
from numpy.typing import NDArray
from test_goal_frame import _frame

from vision.end_motion import EndScan

_Dots = dict[int, tuple[tuple[int, int], ...]]


def _time(i: int) -> int:
    return round(i * 1_000_000 / 30)


def _approach(start: int) -> _Dots:
    return {start + k: ((139 + 2 * k, 141 - 4 * k),) for k in range(7)}


def _scan(
    dots: _Dots,
    *,
    frames: int = 240,
    change: tuple[int, NDArray[np.uint8]] | None = None,
) -> list[tuple[int, float]]:
    still = np.hstack((_frame(), _frame()))
    scan = EndScan()
    for i in range(frames):
        if change is not None and i == change[0]:
            still = change[1]
        crop = still.copy()
        for x, y in dots.get(i, ()):
            crop[y - 1 : y + 2, x - 1 : x + 2] = 70
        scan.push(_time(i), crop)
    scan.finish()
    return scan.hints


class EndFalseMotionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_visible_net_and_single_approach_select_a_measured_frame(self) -> None:
        hints = _scan(_approach(254), frames=300)
        self.assertEqual(len(hints), 1)
        self.assertIn(hints[0][0], {_time(i) for i in range(256, 261)})

    def test_blank_ice_and_static_net_give_no_motion(self) -> None:
        self.assertEqual(_scan({}), [])
        self.assertEqual(_scan({}, change=(0, np.full((200, 640), 235, np.uint8))), [])

    def test_stationary_dots_cannot_link_to_their_neighbors(self) -> None:
        for count in (1, 3, 7):
            with self.subTest(count=count):
                row = tuple((149, 116 + 8 * k) for k in range(count))
                self.assertEqual(_scan({i: row for i in range(162, 172)}), [])

    def test_stationary_dots_stay_stationary_when_another_dot_recedes(self) -> None:
        # Consecutive images differ, but only a distant mark moves away from the net.
        fixed = ((149, 116), (149, 124), (149, 132))
        retreat: _Dots = {162 + k: ((85, 119 + 3 * k),) for k in range(10)}
        self.assertEqual(_scan(retreat), [])
        self.assertEqual(_scan({i: fixed + mark for i, mark in retreat.items()}), [])

    def test_two_exact_tracks_converging_on_one_dot_are_ambiguous(self) -> None:
        # Two equal-speed, constant-velocity paths arrive at the same point
        # on their third exposure. Neither has a unique claim on it.
        dots: _Dots = {
            162: ((141, 137), (161, 129)),
            163: ((144, 130), (154, 126)),
            164: ((147, 123),),
        }
        self.assertEqual(_scan(dots), [])

    def test_scene_cut_cannot_lend_the_old_net_to_blank_ice(self) -> None:
        blank = np.full((200, 640), 235, np.uint8)
        self.assertEqual(_scan(_approach(99), frames=145, change=(0, blank)), [])
        self.assertEqual(_scan(_approach(254), frames=300, change=(155, blank)), [])

    def test_later_cut_preserves_an_earlier_confirmed_approach(self) -> None:
        blank = np.full((200, 640), 235, np.uint8)
        hints = _scan(_approach(60), frames=300, change=(155, blank))
        self.assertEqual(len(hints), 1)
        self.assertIn(hints[0][0], {_time(i) for i in range(62, 67)})

    def test_one_end_loses_its_net_without_a_brightness_cut(self) -> None:
        # The other end stays calibrated. Only the left end contains motion.
        for case, left in (
            ("missing", np.full((200, 320), 190, np.uint8)),
            ("shifted", _frame(x=177)),
        ):
            with self.subTest(net=case):
                changed = np.hstack((left, _frame()))
                self.assertEqual(_scan(_approach(254), frames=300, change=(155, changed)), [])
