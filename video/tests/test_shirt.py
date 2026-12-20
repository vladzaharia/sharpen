"""Synthetic predictions for one camera path, without a model or source film."""

from __future__ import annotations

import unittest
import zlib
from dataclasses import replace
from itertools import combinations

import numpy as np

from vision.detection import Box
from vision.digits import Guess, _band
from vision.jersey_anchor import Reading
from vision.media import Image
from vision.shirt import Read, vote, witnesses

BOX: Box = (72, 32, 112, 200)
GUESS = Guess(82, 1, 1, 1, True, 32, 26)
KEY = (82, True)


def exposure(index: int) -> Image:
    native = np.full((256, 512, 3), 213, np.uint8)
    native[76:104, 114:142] = 12 + index
    return native


def printed(native: Image, box: Box = BOX) -> Reading:
    stamp = zlib.crc32(_band(native, box).tobytes())
    return Reading("82", 0.97, 0.10, True, (128, 90), 28, stamp)


def read(tick: int, guess: Guess | None = GUESS, *, template: bool = False) -> Read:
    native = exposure(tick)
    v = vote(native, BOX, printed(native) if template else None, guess)
    assert v is not None
    return Read(tick, BOX, v)


class VoteTests(unittest.TestCase):
    def test_template_uses_native_center_and_keeps_zero_and_polarity(self) -> None:
        native = exposure(0)
        for digits in ("00", "07", "82"):
            for dark in (False, True):
                with self.subTest(digits=digits, dark=dark):
                    mark = replace(printed(native), number=digits, dark=dark)
                    guess = replace(GUESS, number=int(digits), dark=dark)
                    v = vote(native, BOX, mark, guess)
                    assert v is not None
                    self.assertTrue(v.template)
                    self.assertEqual(v.key, (int(digits), dark))
                    self.assertEqual(v.stamp, mark.fingerprint)
                    self.assertGreater(v.network, 0)
                    self.assertAlmostEqual(v.x, 0.5)
                    self.assertAlmostEqual(v.y, 0.29)

    def test_network_center_is_relative_to_the_box_not_the_model_input(self) -> None:
        # At this height the 64-column input samples 112 native pixels.
        # Column 24 lies 14 pixels left of center, even at the image edge.
        for box in ((0, 12, 70, 200), (284, 31, 140, 200)):
            with self.subTest(box=box):
                guess = replace(GUESS, number=0, dark=False, x=24, y=28)
                v = vote(exposure(0), box, None, guess)
                assert v is not None
                self.assertFalse(v.template)
                self.assertEqual(v.key, (0, False))
                self.assertAlmostEqual(v.x, 0.5 - 14 / box[2], delta=0.01)
                self.assertAlmostEqual(v.y, 0.306, delta=0.01)

    def test_missing_digit_or_ink_cannot_be_repaired_by_the_other_scores(self) -> None:
        native = exposure(0)
        self.assertIsNone(vote(native, BOX, None, None))
        for guess in (
            replace(GUESS, left=0.1),
            replace(GUESS, right=0.1),
            replace(GUESS, ink=0.1),
        ):
            with self.subTest(guess=guess):
                self.assertIsNone(vote(native, BOX, None, guess))

    def test_padding_outside_a_narrow_box_cannot_supply_another_shirt(self) -> None:
        for box in ((0, 12, 32, 200), (480, 12, 32, 200)):
            for x in (20, 44):
                with self.subTest(box=box, x=x):
                    self.assertIsNone(vote(exposure(0), box, None, replace(GUESS, x=x)))

    def test_off_crop_guess_can_neither_confirm_nor_veto_a_template(self) -> None:
        native = exposure(0)
        for box, bad in (
            (BOX, replace(GUESS, x=-20)),
            (BOX, replace(GUESS, y=85, number=28)),
            (BOX, replace(GUESS, x=105, dark=False)),
            # Inside the model input but left of the native skater.
            ((105, 32, 46, 200), replace(GUESS, x=17)),
        ):
            with self.subTest(box=box, bad=bad):
                mark = replace(printed(native, box), score=0.75)
                alone = vote(native, box, mark, None)
                self.assertIsNone(vote(native, box, None, bad))
                self.assertEqual(vote(native, box, mark, bad), alone)

    def test_conflicting_number_or_ink_is_never_corroboration(self) -> None:
        native = exposure(0)
        mark = printed(native)
        for other in (replace(GUESS, number=28), replace(GUESS, dark=False)):
            with self.subTest(other=other):
                v = vote(native, BOX, mark, other)
                if v is not None:
                    self.assertEqual(v.key, KEY)
                    self.assertEqual(v.network, 0)

    def test_stamp_tracks_native_shirt_pixels_across_both_readers(self) -> None:
        native = exposure(0)
        mark = printed(native)
        native[:32] = 0
        native[200:] = 0
        native[:, 200:] = 0
        v = vote(native, BOX, None, GUESS)
        assert v is not None
        self.assertEqual(v.stamp, mark.fingerprint)
        self.assertNotEqual(v.stamp, read(1).vote.stamp)


class WitnessTests(unittest.TestCase):
    def test_one_exposure_is_one_vote_even_with_two_readers(self) -> None:
        both = read(0, template=True)
        self.assertFalse(witnesses([]))
        self.assertFalse(witnesses([both]))
        self.assertFalse(witnesses([both, replace(read(1, template=True), tick=0)]))
        self.assertFalse(witnesses([both, replace(read(0), tick=1)]))

    def test_templates_can_stand_alone_or_pair_with_a_separate_exposure(self) -> None:
        first = read(0, None, template=True)
        second = read(1, None, template=True)
        self.assertEqual(witnesses([first, second]), {0: KEY, 1: KEY})
        self.assertEqual(witnesses([read(0, template=True), read(2)]), {0: KEY, 2: KEY})

    def test_network_requires_independent_pictures_and_preserves_gaps(self) -> None:
        a, b, c = read(0), read(2), read(4)
        self.assertFalse(witnesses([a, b]))
        self.assertFalse(witnesses([a, b, replace(a, tick=3), replace(b, tick=4)]))
        self.assertEqual(witnesses([a, b, c]), {0: KEY, 2: KEY, 4: KEY})

    def test_motion_and_scale_preserve_zero_but_cannot_replace_digit_evidence(
        self,
    ) -> None:
        boxes = [(76, 36, 104, 184), (82, 34, 108, 192), (88, 32, 112, 200)]
        zero = replace(GUESS, number=0, dark=False)
        for guess in (zero, replace(zero, left=0.75), replace(zero, right=0.75)):
            with self.subTest(guess=guess):
                votes = []
                for tick, box in enumerate(boxes):
                    v = vote(exposure(tick), box, None, guess)
                    if v is not None:
                        votes.append(Read(tick, box, v))
                expected = dict.fromkeys(range(3), (0, False)) if guess == zero else {}
                self.assertEqual(witnesses(votes), expected)

    def test_distant_or_incompatible_measurements_cannot_complete_a_pair(self) -> None:
        a, b = read(0, template=True), read(1, template=True)
        self.assertEqual(witnesses([a, b]), {0: KEY, 1: KEY})
        for other in (
            replace(b, tick=50),
            replace(b, box=(380, 32, 112, 200)),
            replace(b, box=(107, 76, 42, 72)),
            replace(b, vote=replace(b.vote, x=0.2)),
            replace(b, vote=replace(b.vote, y=0.12)),
        ):
            with self.subTest(other=other):
                self.assertFalse(witnesses([a, other]))

    def test_strong_conflict_breaks_a_pair_but_keeps_both_supported_keys(self) -> None:
        for other in (replace(GUESS, number=28), replace(GUESS, dark=False)):
            with self.subTest(other=other):
                a = read(0, template=True)
                b = read(1, other)
                c = read(2, template=True)
                self.assertFalse(witnesses([a, b, c]))
                votes = [
                    a,
                    read(1, template=True),
                    *(read(t, other) for t in (2, 3, 4)),
                ]
                self.assertEqual(
                    witnesses(votes),
                    {0: KEY, 1: KEY, 2: b.vote.key, 3: b.vote.key, 4: b.vote.key},
                )

    def test_earlier_copy_cannot_displace_a_valid_independent_exposure(self) -> None:
        # All A B B C placements within one witness window, relative to A.
        for copy, middle, last in combinations(range(1, 7), 3):
            with self.subTest(copy=copy, middle=middle, last=last):
                a, b, c = read(0), read(middle), read(last)
                original = witnesses([a, b, c])
                repeated = witnesses([a, replace(b, tick=copy), b, c])
                self.assertLessEqual(set(original.values()), set(repeated.values()))

    def test_one_displaced_prediction_cannot_hide_a_compatible_triple(self) -> None:
        a = read(0)
        displaced = read(1, replace(GUESS, x=44))
        b, c = (read(t, replace(GUESS, x=20)) for t in (2, 3))
        expected = witnesses([a, b, c])
        self.assertEqual(expected, {0: KEY, 2: KEY, 3: KEY})
        observed = witnesses([a, displaced, b, c])
        self.assertLessEqual(expected.items(), observed.items())
