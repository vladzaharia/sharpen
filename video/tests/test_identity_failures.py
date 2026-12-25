"""Synthetic jersey overlays at the replay callback boundary."""

from __future__ import annotations

import unittest
from fractions import Fraction
from itertools import product
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np
from test_jersey_anchor import BOX, shirt

from vision.contacts import Contact
from vision.digits import Guess
from vision.media import Image, Source
from vision.replay_tracker import ReplayTracker
from vision.shape import Shape

Sample = tuple[Image, list[Contact], list[Guess | None]]
WIDE = Contact((142, 170, 140, 200), 0.95, True, False)
LEFT = Contact((100, 170, 112, 200), 0.96, True, False)
ANGLES = (0, 4, -5, 9)


def _jersey(number: int | None, angle: int, w: int, h: int) -> Image:
    x, y, a, b = BOX
    image = shirt(str(number) if number is not None else "", angle)[y : y + b, x : x + a]
    return np.asarray(cv.resize(image, (w, h), interpolation=cv.INTER_AREA), dtype=np.uint8)


def _guess(number: int, x: int = 32) -> Guess:
    return Guess(number, 0.999, 0.999, 0.999, True, x, 24)


def _wide(center: int = 212, angle: int | None = None) -> Image:
    image = np.full((512, 1024, 3), 210, np.uint8)
    image[170:370, 100:282] = (180, 120, 55)
    if angle is not None:
        image[189:308, center - 36 : center + 36] = _jersey(82, angle, 72, 119)
    return image


def _primary(number: int | None, angle: int = 0, gear: int = 40) -> Sample:
    image = np.full((512, 1024, 3), 215, np.uint8)
    image[160:338, 140:248] = _jersey(number, angle, 108, 178)
    image[250:338, 140:248] = gear
    return image, [Contact((140, 160, 108, 178), 0.96, True, True)], [None]


def _pair(left: int, right: int, angle: int | None) -> Sample:
    image = np.full((512, 1024, 3), 215, np.uint8)
    boxes = []
    guesses: list[Guess | None] = []
    for x, number in ((left, 82), (right, 92)):
        boxes.append(Contact((x, 200, 44, 100), 0.95, True, True))
        image[200:300, x : x + 44] = (180, 120, 55)
        visible = angle is not None
        image[206:252, x + 8 : x + 36] = _jersey(
            number if visible else None, angle or 0, 28, 46
        )
        guesses.append(_guess(number) if visible else None)
    return image, boxes, guesses


class IdentityTests(unittest.TestCase):
    def labels(self, samples: list[Sample]) -> list[list[int]]:
        source = Source(
            0,
            Path("synthetic.mp4"),
            "rink",
            0,
            60_000,
            512,
            256,
            Fraction(1, 30),
            30,
            0,
            panorama=Shape((1024, 512)),
        )
        labels: list[list[int]] = []

        def observe(index: int, at: float, marks: list[list[int]], cut: bool) -> None:
            labels.append([m[7] for m in sorted(marks, key=lambda m: m[1])])

        with (
            patch("socket.socket", side_effect=AssertionError("offline")),
            patch("vision.replay_tracker.Reader") as reader,
        ):
            tracker = ReplayTracker(source, observe)
            for tick, (image, boxes, guesses) in enumerate(samples):
                reader.return_value.predict.return_value = guesses
                gray = cv.resize(
                    cv.cvtColor(image, cv.COLOR_BGR2GRAY),
                    (512, 256),
                    interpolation=cv.INTER_AREA,
                )
                tracker.add(image, np.asarray(gray, dtype=np.uint8), boxes, [], tick / 5, False)
            tracker.finish()
        self.assertEqual([len(row) for row in labels], [len(boxes) for _, boxes, _ in samples])
        return labels

    def test_shared_print_cannot_label_the_remaining_box(self) -> None:
        # The one print at x=184 is ambiguous even if only one crop yields a guess.
        for survivor, both in product((LEFT, WIDE), (False, True)):
            with self.subTest(box=survivor.box, both=both):
                guesses = [
                    _guess(82, 48) if both or survivor == LEFT else None,
                    _guess(82, 16) if both or survivor == WIDE else None,
                ]
                samples: list[Sample] = [(_wide(184, a), [LEFT, WIDE], guesses) for a in ANGLES]
                samples.extend([(_wide(), [survivor], [None])] * 4)
                self.assertEqual(self.labels(samples), [[-1, -1]] * 4 + [[-1]] * 4)

    def test_outside_motion_cannot_confirm_a_frozen_number(self) -> None:
        samples: list[Sample] = []
        for tick in range(4):
            image = _wide(212, 0)
            # Inside the box, outside the model's [156, 268) crop.
            image[220, 280, 0] += tick
            samples.append((image, [WIDE], [_guess(82)]))
        self.assertEqual(self.labels(samples), [[-1]] * 4)

    def test_distinct_exposures_of_one_print_are_accepted(self) -> None:
        self.assertEqual(
            self.labels([(_wide(212, a), [WIDE], [_guess(82)]) for a in ANGLES]),
            [[82]] * 4,
        )

    def test_overlapping_boxes_can_show_distinct_prints(self) -> None:
        self.assertEqual(self.labels([_pair(200, 232, a) for a in ANGLES]), [[82, 92]] * 4)

    def test_conflicting_template_interrupts_corroboration(self) -> None:
        samples = [_primary(82), _primary(92, 4), _primary(82, 1), _primary(None)]
        self.assertEqual(self.labels(samples), [[-1]] * 4)

    def test_only_a_sustained_equipment_change_stops_the_number(self) -> None:
        start = [_primary(82), _primary(82, 2)] + [_primary(None)] * 3
        brief = [_primary(None, gear=120)] + [_primary(None)] * 4
        self.assertEqual(self.labels(start + brief), [[82]] * 10)
        for gear, expected in ((120, -1), (48, 82)):
            with self.subTest(gear=gear):
                samples = start + [_primary(None, gear=gear)] * 5
                self.assertEqual(self.labels(samples), [[82]] * 5 + [[expected]] * 5)

    def test_one_pixel_cannot_swap_two_numbered_tracks(self) -> None:
        start = [_pair(200, 300, a) for a in ANGLES]
        # Both move left. At the near tie allow abstention but never a swap.
        for right in (249, 250, 251):
            with self.subTest(right=right):
                rows = self.labels(start + [_pair(150, right, None)] * 4)
                self.assertEqual(rows[:4], [[82, 92]] * 4)
                for left_label, right_label in rows[4:]:
                    self.assertIn(left_label, (-1, 82))
                    self.assertIn(right_label, (-1, 92))
        self.assertEqual(self.labels(start + [_pair(192, 292, None)] * 4), [[82, 92]] * 8)
