"""Synthetic rink markings and known archive projection vectors. No media I/O."""

from __future__ import annotations

import unittest

import cv2 as cv
import numpy as np

from vision.iceplane import IcePlane, Survey, reproject_box
from vision.media import Image


def _rink() -> Image:
    # Independent coarse drawing of the painted curves in the native view.
    a: Image = np.full((1920, 3840, 3), 185, np.uint8)
    for band in (a[:10], a[-10:], a[:, :10].swapaxes(0, 1), a[:, -10:].swapaxes(0, 1)):
        band[:, :, 1] = (np.indices(band.shape[:2]).sum(0) % 2) * 50 + 100

    def curve(
        origin: int, step: int, heights: list[int], radius: int, color: tuple[int, int, int]
    ) -> None:
        anchors = np.arange(len(heights)) * step + origin
        x = np.arange(origin, anchors[-1] + 1)
        y = np.rint(np.interp(x, anchors, heights)).astype(int)
        a[y[:, None] + np.arange(-radius, radius + 1), x[:, None]] = color

    curve(
        280,
        160,
        [
            1069,
            996,
            933,
            871,
            822,
            789,
            771,
            756,
            745,
            736,
            731,
            730,
            734,
            742,
            753,
            767,
            786,
            821,
            872,
            933,
            997,
            1077,
        ],
        3,
        (25, 150, 195),
    )
    curve(
        1000, 200, [1417, 1472, 1516, 1544, 1560, 1562, 1551, 1524, 1486, 1433], 1, (40, 40, 40)
    )
    curve(840, 110, [1277, 1205, 1129, 1050, 971], 9, (183, 170, 168))
    curve(2600, 110, [971, 1050, 1129, 1205, 1277], 9, (183, 170, 168))
    for x in (1595, 2278):
        a[705:730, x - 6 : x + 7] = (180, 120, 90)
    a[705:725, 1931:1944] = (80, 110, 180)
    return a


def _pass(plane: IcePlane, image: Image, count: int = 6) -> None:
    # Simulate a moving obstruction to part of the near glass.
    for i in range(count):
        image[1400:1600, 1290 : 1295 + i * 4] = 60
        plane.observe(image)


class IcePlaneTests(unittest.TestCase):
    def test_decision_needs_whole_uninterrupted_native_window(self) -> None:
        for change in ("valid", "gap", "cut", "small", "late", "moved", "short"):
            s = Survey(9_000_000)
            a = _rink()
            for i in range(45):
                if change == "gap" and i == 22:
                    continue
                if change == "short" and i >= 12 or change == "late" and i == 44:
                    break
                a[1400:1600, 1290 : 1295 + i * 2] = 60
                frame = a[:960] if change == "small" and i == 19 else a
                if change == "moved" and i == 44:
                    frame = np.roll(a, 51, axis=0)
                s.sample(frame, i / 5, i == 0 or change == "cut" and i == 27)
            self.assertEqual(s.finish(), change == "valid", change)
            self.assertIsNone(s.last)
            self.assertFalse(s.finish())

    def test_repeated_still_and_short_window_do_not_calibrate(self) -> None:
        p = IcePlane()
        a = _rink()
        for _ in range(10):
            p.observe(a)
        self.assertFalse(p.calibrated)
        q = IcePlane()
        _pass(q, a, 5)
        self.assertFalse(q.calibrated)
        a[1400:1600, 1290:1340] = 60
        q.observe(a)
        self.assertTrue(q.calibrated)
        self.assertFalse(p.calibrated)

    def test_each_painted_extension_needs_two_separate_views(self) -> None:
        for x in (1595, 1937, 2278):
            with self.subTest(x=x):
                p = IcePlane()
                a = _rink()
                a[705:725, x - 12 : x + 12] = 40
                _pass(p, a)
                self.assertFalse(p.calibrated)
                a = _rink()
                p.observe(a)
                p.observe(a)
                self.assertFalse(p.calibrated)
                a[1400:1600, 1290:1340] = 60
                p.observe(a)
                self.assertTrue(p.calibrated)

    def test_later_mismatch_invalidates_even_an_established_camera(self) -> None:
        p = IcePlane()
        a = _rink()
        _pass(p, a)
        self.assertTrue(p.calibrated)
        # Move only the central red stripe, keeping it clearly visible.
        a[705:725, 1920:1955] = np.roll(a[705:725, 1920:1955], 5, axis=1)
        p.observe(a)
        self.assertFalse(p.calibrated)
        _pass(p, _rink())
        self.assertFalse(p.calibrated)

    def test_board_arc_glass_and_both_blue_lines_are_independent(self) -> None:
        for x, y, w, h in (
            (280, 850, 540, 250),
            (1280, 710, 1220, 110),
            (3040, 780, 640, 380),
            (1010, 1390, 1780, 240),
            (840, 930, 440, 430),
            (2600, 930, 440, 430),
        ):
            with self.subTest(x=x, y=y):
                p = IcePlane()
                a = _rink()
                _pass(p, a)
                self.assertTrue(p.calibrated)
                a[y : y + h, x : x + w] = np.roll(a[y : y + h, x : x + w], 13, axis=0)
                p.observe(a)
                self.assertFalse(p.calibrated)

    def test_view_changes_and_incomplete_native_frames(self) -> None:
        a = _rink()

        def rejected(b: Image) -> None:
            p = IcePlane()
            _pass(p, _rink())
            self.assertTrue(p.calibrated)
            p.observe(b)
            self.assertFalse(p.calibrated)

        for axis in (0, 1):
            rejected(np.flip(a, axis=axis))
            for delta in (-5, 5):
                rejected(np.roll(a, delta, axis=axis))
        for angle, scale in ((0.2, 1.0), (-0.2, 1.0), (0.0, 0.99), (0.0, 1.01)):
            m = cv.getRotationMatrix2D((1919.5, 959.5), angle, scale)
            rejected(
                np.asarray(
                    cv.warpAffine(a, m, (3840, 1920), borderMode=cv.BORDER_REFLECT), np.uint8
                )
            )
        rejected(a[::2, ::2])
        rejected(a[10:-10, 20:-20])
        rejected(a[:, :, :1])
        rejected(np.zeros_like(a))
        b = a.copy()
        b[:, -20:] = 0
        rejected(b)
        b = a.copy()
        b[:20] = b[20]
        rejected(b)

    def test_projection_keeps_fractional_centers_and_height_inset(self) -> None:
        for box, expected in (
            ((1900, 810, 50, 100), (-12, -5)),
            ((400, 930, 61, 132), (-766, -247)),
            ((3450, 890, 43, 140), (864, -229)),
            ((1880, 670, 81, 72), (-18, 401)),
            ((2850, 1155, 59, 137), (196, -308)),
            ((1400, 1620, 120, 230), (-58, -404)),
        ):
            self.assertEqual(reproject_box(*box), expected)

    def test_outside_support_geometry_or_frame_is_never_clamped(self) -> None:
        for box in (
            (235, 1170, 45, 100),
            (1891, 1700, 43, 180),
            (228, 960, 10, 160),
            (1900, 400, 40, 100),
            (1900, 845, 0, 100),
            (1900, 845, 23, -10),
            (-1, 850, 2500, 100),
            (0, -1, 3800, 1050),
            (1000, 900, 3400, 20),
            (1900, 710, 10, 1220),
        ):
            self.assertEqual(reproject_box(*box), (None, None))
