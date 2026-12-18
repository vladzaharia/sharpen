"""Synthetic shirt crops where discarding a partial mark could change the number."""

import unittest
from unittest.mock import patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from vision.detection import Detector
from vision.jersey import read_number

WIDTH, HEIGHT = 76, 56
NAVY, INK = (78, 38, 18), (236, 240, 244)


def shirt(mark: str, shift: int = 0) -> NDArray[np.uint8]:
    patch = np.full((HEIGHT, WIDTH, 3), NAVY, np.uint8)
    font, scale, stroke = cv.FONT_HERSHEY_SIMPLEX, 1.2, 3
    width, height = cv.getTextSize(mark, font, scale, stroke)[0]
    origin = ((WIDTH - width) // 2 + shift, (HEIGHT + height) // 2)
    cv.putText(patch, mark, origin, font, scale, INK, stroke, cv.LINE_AA)
    return patch


class JerseyEdgeTests(unittest.TestCase):
    def check_reading(self, patch: NDArray[np.uint8], expected: str | None = None) -> None:
        for kit, image in (("dark", patch), ("light", np.bitwise_not(patch))):
            with self.subTest(kit=kit):
                self.assertEqual(read_number(image), expected)

    def test_clipping_either_digit_cannot_turn_a_pair_into_a_singleton(self) -> None:
        pair = shirt("37")
        self.check_reading(pair, "37")
        # Keep a sliver of one digit beside its fully visible partner.
        middle, sliver = WIDTH // 2, WIDTH // 10
        self.check_reading(pair[:, middle - sliver :])
        self.check_reading(pair[:, : middle + sliver])

    def test_shoulder_height_in_the_actual_detector_crop(self) -> None:
        frame = np.full((170, 96, 3), NAVY, np.uint8)
        cv.putText(frame, "37", (23, 53), cv.FONT_HERSHEY_SIMPLEX, 1.2, INK, 3, cv.LINE_AA)
        frame[90:] = INK
        with (
            patch.dict("os.environ", HONE_YOLOX_PATH=""),
            patch("vision.detection._silhouettes", return_value=[(0, 0, 96, 170)]),
        ):
            gray = np.asarray(cv.cvtColor(frame, cv.COLOR_BGR2GRAY), dtype=np.uint8)
            (person,) = Detector().players(frame, gray, None)
        self.assertEqual(person.number, "37")
        self.assertIsNone(person.side)

    def test_whole_numbers_with_edge_noise_and_tilted_letters(self) -> None:
        # Lower stripe and stray ice touch the two edges, outside the digit line.
        for mark in ("37", "38", "BB", "B6"):
            for angle in (-15, 0, 12):
                with self.subTest(mark=mark, angle=angle):
                    transform = cv.getRotationMatrix2D((WIDTH / 2, HEIGHT / 2), angle, 1)
                    back = cv.warpAffine(
                        shirt(mark), transform, (WIDTH, HEIGHT), borderMode=cv.BORDER_REPLICATE
                    )
                    back[:3, :14] = INK
                    back[-5:] = INK
                    self.check_reading(
                        np.asarray(back, dtype=np.uint8), mark if mark.isdecimal() else None
                    )

    def test_square_eight_and_nine_have_different_counters(self) -> None:
        # Two rectangular windows on the eight. The nine's lower left is open.
        jersey = shirt("")
        for x in (14, 42):
            cv.rectangle(jersey, (x, 9), (x + 20, 47), INK, cv.FILLED)
            cv.rectangle(jersey, (x + 6, 15), (x + 14, 23), NAVY, cv.FILLED)
            cv.rectangle(jersey, (x + 6 if x == 14 else x - 1, 34), (x + 14, 42), NAVY, cv.FILLED)
        jersey[-4:] = INK
        jersey[:4, :12] = INK
        self.check_reading(jersey, "89")
        # Closing that exterior gap changes only the second digit.
        jersey[34:43, 42:48] = INK
        self.check_reading(jersey, "88")

    def test_clipped_extra_numeral_beside_a_whole_pair(self) -> None:
        # A second jersey crosses the edge of the crop at number height.
        self.check_reading(shirt("337", -(WIDTH // 5)))
        self.check_reading(shirt("377", WIDTH // 5))

    def test_fold_breaking_one_digit_cannot_erase_it(self) -> None:
        # Both pieces of the damaged digit remain inside the shirt crop.
        middle, fold = HEIGHT // 2, HEIGHT // 12
        for start in (0, WIDTH // 2):
            with self.subTest(damaged="3" if start == 0 else "7"):
                pair = shirt("37")
                pair[middle - fold : middle + fold + 1, start : start + WIDTH // 2] = NAVY
                self.check_reading(pair)

    def test_front_monogram_in_an_oval_crest(self) -> None:
        front = shirt("S")
        center, axes = (WIDTH // 2, HEIGHT // 2), (WIDTH // 5, 2 * HEIGHT // 5)
        cv.ellipse(front, center, axes, 0, 0, 360, INK, 3, cv.LINE_AA)
        self.check_reading(front)

    def test_parallel_sleeve_stripes(self) -> None:
        sleeve = shirt("")
        for x in (WIDTH // 3, WIDTH // 2):
            cv.line(sleeve, (x, 0), (x + WIDTH // 5, HEIGHT), INK, 6, cv.LINE_AA)
        self.check_reading(sleeve)
