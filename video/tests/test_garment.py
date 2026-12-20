"""Offline checks for anonymous clothing colours and single-step motion."""

from __future__ import annotations

import unittest
from unittest.mock import patch

import cv2 as cv
import numpy as np

from vision.detection import Box
from vision.garment import describe, flow
from vision.media import Image


class GarmentTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_clothing_matches_individual_area_patches_exactly(self) -> None:
        rng = np.random.default_rng(17)
        native = rng.integers(0, 256, (94, 188, 3), dtype=np.uint8)
        boxes = [(70, 5, 31, 87), (1, 2, 14, 22), (172, 55, 16, 39), (0, 0, 1, 1)]
        expected = []
        for x, y, w, h in boxes:
            region = native[y : y + h, x : x + w]
            crop = cv.resize(region, (14, 22), interpolation=cv.INTER_AREA)
            lab = cv.cvtColor(crop, cv.COLOR_BGR2LAB).astype(np.float32)
            top = lab[4:11, 3:11].reshape(56, 3)
            average = (top.mean(0) + np.median(top, axis=0)) / 2
            socks = lab[15:20, 2:12].mean((0, 1))
            waist = lab[11:14, 3:11, 0].mean() / 230
            shirt = average * np.array([1 / 125, 1 / 20, 1 / 23])
            gear = socks * np.array([1 / 135, 1 / 29, 1 / 24])
            expected.append((tuple(shirt.tolist()), (*gear.tolist(), float(waist))))
        self.assertEqual(describe(native, boxes), expected)
        self.assertEqual(describe(native, []), [])

    def test_no_head_or_background_colour(self) -> None:
        native: Image = np.zeros((44, 28, 3), np.uint8)
        boxes = [(0, 0, 28, 44)]
        base = describe(native, boxes)[0]
        native[:8] = 255
        native[:, :4] = 255
        native[40:] = 255
        self.assertEqual(describe(native, boxes), [base])
        native[8:22] = (123, 80, 15)
        shirt, gear = describe(native, boxes)[0]
        self.assertNotEqual(shirt, base[0])
        self.assertEqual(gear, base[1])
        native[22:40] = (50, 101, 255)
        changed = describe(native, boxes)[0]
        self.assertEqual(changed[0], shirt)
        self.assertNotEqual(changed[1], gear)

    def test_native_displacements_in_both_directions(self) -> None:
        before = np.random.default_rng(11).integers(0, 256, (160, 320), dtype=np.uint8)
        before[:, 128:192] = 150
        after = before.copy()
        after[:, :128] = np.roll(before[:, :128], (-2, 3), axis=(0, 1))
        after[:, 192:] = np.roll(before[:, 192:], (2, -3), axis=(0, 1))
        for size in ((960, 480), (800, 400), (1022, 512)):
            sx, sy = size[0] / 320, size[1] / 160
            for a, b, sign in ((before, after, 1), (after, before, -1)):
                with self.subTest(size=size, sign=sign):
                    moved = int(sign < 0)
                    boxes = [
                        (round(x * sx), round(y * sy), round(w * sx), round(96 * sy))
                        for x, y, w in (
                            (30 + 3 * moved, 32 - 2 * moved, 68),
                            (142, 32, 36),
                            (225 - 3 * moved, 32 + 2 * moved, 68),
                        )
                    ]
                    left, blank, right = flow(a, b, boxes, size)
                    self.assertIsNone(blank)
                    for actual, d in ((left, sign), (right, -sign)):
                        if actual is None:
                            self.fail("Lost a textured patch")
                        self.assertAlmostEqual(actual[0], d * 3 * sx, delta=0.15)
                        self.assertAlmostEqual(actual[1], -d * 2 * sy, delta=0.15)

    def test_forward_and_return_checks_precede_per_axis_median(self) -> None:
        gray: Image = np.zeros((40, 80), np.uint8)
        corners = np.array([(2, i * 2 + 1) for i in range(9)], np.float32)
        src = corners + 2  # Origin of the scaled search window.
        shifts = [(1, 3), (3, -1), (2, 4), (4, 2)] + [(7, 7)] * 5
        pos = src + np.array(shifts, np.float32)
        back = src.copy()
        back[8, 0] += 1.66
        ok, returned = np.ones(9, np.uint8), np.ones(9, np.uint8)
        err, reverse_err = np.zeros(9, np.float32), np.zeros(9, np.float32)
        ok[4], returned[5], err[6], reverse_err[7] = 0, 0, 28, 27
        self.enterContext(patch.object(cv, "goodFeaturesToTrack", return_value=corners))
        for count, expected in ((4, (7.5, 7.5)), (3, (6.0, 9.0)), (2, None)):
            ok[count:4] = 0
            steps = [(pos, ok, err), (back, returned, reverse_err)]
            with patch.object(cv, "calcOpticalFlowPyrLK", side_effect=steps):
                got = flow(gray, gray, [(0, 0, 60, 120)], (240, 120))
                self.assertEqual(got, [expected])

    def test_empty_small_and_invalid_inputs_abstain_without_flow(self) -> None:
        gray: Image = np.full((40, 80), 40, np.uint8)
        image: Image = np.zeros((40, 80, 3), np.uint8)
        boxes: list[Box] = [(-10, 2, 20, 20), (79, 39, 2, 2), (1, 1, 0, 2)]
        for box in boxes:
            with self.assertRaises(ValueError):
                describe(image, [box])
        boxes.extend([(1, 1, 1, 2), (0, 0, 80, 40)])
        frames = (gray, gray), (gray, gray[:10]), (image, image), (gray[:1], gray[:1])
        with patch.object(cv, "calcOpticalFlowPyrLK") as track:
            self.assertEqual(flow(gray, gray, [], (80, 40)), [])
            for a, b in frames:
                self.assertEqual(flow(a, b, boxes, (80, 40)), [None] * len(boxes))
            self.assertEqual(flow(gray, gray, boxes, (0, 0)), [None] * len(boxes))
            track.assert_not_called()
