"""Offline synthetic tests for native 5 Hz number witnesses."""

from __future__ import annotations

import unittest

import cv2 as cv
import numpy as np

from vision.jersey_anchor import Box, Image, read_box
from vision.shirt import Read, vote, witnesses

BOX: Box = (37, 13, 108, 178)


def shirt(value: str, angle: int = 0, light: bool = False, step: int = 0) -> Image:
    """Rectangles cut from cloth. No OCR templates or private images in the fixture."""
    mask = np.zeros((178, 108), np.uint8)
    for i, char in enumerate(value):
        left = 54 - 14 * len(value) + 28 * i + 3 + step
        if char in "289":
            # 22 x 39. Opening upper left distinguishes 2 from 9.
            cv.rectangle(mask, (left, 34), (left + 21, 72), 255, -1)
            cv.rectangle(
                mask, (left - 1 if char == "2" else left + 6, 40), (left + 15, 49), 0, -1
            )
            cv.rectangle(
                mask,
                (left - 1 if char == "9" else left + 6, 57),
                (left + 22 if char == "2" else left + 15, 66),
                0,
                -1,
            )
        else:
            cv.putText(
                mask, char, (left, 69), cv.FONT_HERSHEY_SIMPLEX, 1.35, 255, 4, cv.LINE_AA
            )
    transform = cv.getRotationMatrix2D((54, 53), angle, 1)
    im = np.asarray(cv.warpAffine(mask, transform, (108, 178)), dtype=np.float32)
    bg, ink = ((30, 22, 24), (230, 231, 227)) if light else ((180, 120, 55), (4, 6, 8))
    out = np.full((212, 190, 3), 215, np.uint8)
    x, y, w, h = BOX
    out[y : y + h, x : x + w] = np.round(
        np.array(bg) + im[:, :, None] / 255 * (np.array(ink) - bg)
    )
    return out


class ShirtTests(unittest.TestCase):
    def test_open_counter_and_polarity(self) -> None:
        for light in (True, False):
            for number in ("22", "92", "82", "89", "88", "29"):
                for angle in (-15, 0, 13):
                    with self.subTest(light=light, number=number, angle=angle):
                        image = shirt(number, angle, light)
                        original = image.copy()
                        r = read_box(image, BOX)
                        assert r is not None
                        self.assertEqual(r.number, number)
                        self.assertEqual(r.dark, not light)
                        self.assertAlmostEqual(r.center[0], BOX[0] + 54, delta=1.5)
                        self.assertAlmostEqual(r.center[1], BOX[1] + 53, delta=1.5)
                        self.assertTrue(35 <= r.height <= 42)
                        self.assertTrue(np.array_equal(image, original))

    def test_missing_clipped_folded_or_ambiguous(self) -> None:
        for light in (True, False):
            for label in ("", "8", "2", "B6", "BB", "S8", "O8", "222", "892"):
                for angle in (-13, 0, 15):
                    with self.subTest(light=light, label=label, angle=angle):
                        self.assertIsNone(read_box(shirt(label, angle, light), BOX))
            for step in (-37, 37):
                self.assertIsNone(read_box(shirt("92", light=light, step=step), BOX))
            x, y, _, _ = BOX
            for left in (x + 26, x + 54):
                frame = shirt("92", light=light)
                frame[y + 47 : y + 59, left : left + 28] = frame[y + 28, x + 54]
                self.assertIsNone(read_box(frame, BOX))

    def test_no_digits_from_fabric_and_sleeve_stripes(self) -> None:
        frame = shirt("")
        for shift in (0, 13, 52, 65):
            cv.line(frame, (BOX[0] + shift, 52), (BOX[0] + shift + 20, 98), (6, 6, 6), 5)
        self.assertIsNone(read_box(frame, BOX))

    def test_crop_must_be_native_and_in_bounds(self) -> None:
        frame = shirt("22")
        for bad in (
            (-1, 8, 110, 187),
            (0, -1, 20, 70),
            (1, 1, 11, 20),
            (1, 1, 145, 10),
            (20, 15, 200, 100),
            (10, 100, 150, 150),
            (0, 0, 0, 0),
        ):
            self.assertIsNone(read_box(frame, bad))
        self.assertIsNone(read_box(frame[:, :, 0], BOX))
        self.assertIsNone(read_box(frame[:, :, :2], BOX))

    def test_only_distinct_exposures_can_support_a_pair(self) -> None:
        rows: list[Read] = []
        for tick, angle in enumerate((0, 4, 7)):
            frame = shirt("92", angle)
            v = vote(frame, BOX, read_box(frame, BOX), None)
            assert v is not None
            rows.append(Read(tick, BOX, v))
        self.assertGreaterEqual(len(witnesses(rows)), 2)
        self.assertEqual({k[0] for k in witnesses(rows).values()}, {92})
        self.assertFalse(witnesses(rows[:1]))
        self.assertFalse(witnesses([rows[0], Read(1, BOX, rows[0].vote)]))
