"""No identity, scoring decision or event label follows from a moving dot."""

from __future__ import annotations

import unittest
from unittest.mock import patch

import numpy as np
from test_goal_frame import _frame

from vision.end_motion import EndScan


def _dot_run(
    length: int = 7,
    *,
    right: bool = False,
    gap: bool = False,
    reverse: bool = False,
    hidden: bool = False,
    large: bool = False,
    at: int = 60,
    frames: int = 132,
) -> EndScan:
    still = np.hstack((_frame(), _frame()))
    if hidden:
        still.fill(190)
    scan = EndScan()
    for i in range(frames):
        crop = still.copy()
        if at <= i < at + length:
            k = length - 1 - (i - at) if reverse else i - at
            x = 139 + 2 * k + 320 * int(right)
            y = 141 - 4 * k
            half = 4 if large else 1
            crop[y - half : y + half + 1, x - half : x + half + 1] = 70
        us = round(i * 1_000_000 / 30) + (500_000 if gap and i >= at + 2 else 0)
        scan.push(us, crop)
    scan.finish()
    return scan


class EndMotionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_both_ends_select_the_same_actual_exposure(self) -> None:
        left = _dot_run()
        self.assertEqual(len(left.hints), 1)
        self.assertEqual(_dot_run(right=True).hints, left.hints)
        instant, weight = left.hints[0]
        self.assertIn(instant, {round(i * 1_000_000 / 30) for i in range(62, 67)})
        self.assertLessEqual(0.55, weight)
        self.assertLessEqual(weight, 1)
        self.assertIsNone(left._planes)
        prior = left.hints.copy()
        left.finish()
        self.assertEqual(prior, left.hints)

    def test_no_hint_from_a_still_two_frames_or_a_moving_obstruction(self) -> None:
        self.assertFalse(_dot_run(0).hints)
        self.assertFalse(_dot_run(2).hints)
        self.assertFalse(_dot_run(large=True).hints)
        self.assertFalse(_dot_run(hidden=True).hints)
        self.assertFalse(_dot_run(reverse=True).hints)

    def test_a_gap_breaks_a_path_even_when_the_trajectory_would_otherwise_fit(self) -> None:
        self.assertTrue(_dot_run(4, at=132, frames=300).hints)
        self.assertFalse(_dot_run(4, at=132, frames=300, gap=True).hints)

    def test_a_block_boundary_does_not_duplicate_or_lose_an_approach(self) -> None:
        for at in (540, 598):
            with self.subTest(start=at):
                scan = _dot_run(7, at=at, frames=630)
                self.assertEqual(len(scan.hints), 1)
                self.assertIsNone(scan._planes)
                self.assertIn(
                    scan.hints[0][0], {round(i * 1_000_000 / 30) for i in range(at + 2, at + 7)}
                )
