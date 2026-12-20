"""Native review observations must stand on their own, without a replay label."""

from __future__ import annotations

import unittest
from dataclasses import replace
from unittest.mock import patch

import numpy as np
from test_jersey_anchor import BOX, shirt

from vision.detection import Box, Player
from vision.digits import Reader
from vision.impressions import attach, inspect
from vision.replay_tracker import MODEL_SHA256
from vision.shirt import Vote


def player(box: Box | None = BOX, prior: str | None = None) -> Player:
    # Deliberately unrelated display and normalized panorama coordinates.
    return Player(
        (8, 12, 20, 60),
        (125, 128, 128),
        None,
        prior,
        120,
        pano_box=(1100, 710, 115, 200),
        native_box=box,
    )


class NativeImpressions(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_both_ink_polarities_come_from_the_exact_native_patch(self) -> None:
        # Exercise the shipped network and independent outline reader together.
        reader = Reader(MODEL_SHA256)
        opposite = (BOX[0] + 190, *BOX[1:])
        scene = np.concatenate([shirt("98", 14, dark) for dark in (False, True)], axis=1)
        original = scene.copy()
        a, b, c = player(), player(opposite), player(None)
        for order in [[a, c, b], [b, a, c]]:
            evidence = inspect(scene, order, reader)
            self.assertEqual(set(evidence), {BOX, opposite})
            attach(scene, order, evidence, [BOX, opposite])
            self.assertEqual(
                [(p.number, p.ink) for p in (a, b, c)],
                [("98", True), ("98", False), (None, None)],
            )
            self.assertIsNotNone(a.stamp)
            self.assertIsNotNone(b.stamp)
            self.assertNotEqual(a.stamp, b.stamp)
        np.testing.assert_array_equal(original, scene)

    def test_primary_cannot_borrow_a_nearby_print_or_ignore_a_conflict(self) -> None:
        image = shirt("98", 14)
        overlap = (53, 21, 39, 125)
        for prior, proposals, expected in [
            (None, [BOX], "98"),
            ("98", [BOX], "98"),
            ("89", [BOX], None),
            ("0", [BOX], None),
            (None, [BOX, overlap], None),
            ("98", [overlap, BOX], None),
            (None, [BOX, (55, 140, 39, 55)], "98"),
        ]:
            with self.subTest(prior=prior, proposals=proposals):
                p = player(prior=prior)
                readings = inspect(image, [p], Reader(MODEL_SHA256))
                attach(image, [p], readings, proposals)
                self.assertEqual(p.number, expected)
                self.assertEqual(p.stamp is None, expected is None)
        p = player(overlap)
        attach(image, [p], readings, [overlap])
        self.assertIsNone(p.number)

    def test_single_digit_unconfirmed_and_partial_numbers_never_upgrade(self) -> None:
        image = shirt("98", 14)
        v = Vote((98, True), 1.1, True, 0.96, 0.5, 0.29, 27)
        for vote in (
            replace(v, template=False),
            replace(v, network=0.959),
            replace(v, strength=1.099),
            replace(v, key=(8, True)),
            replace(v, key=(0, True)),
        ):
            p = player()
            attach(image, [p], {BOX: vote}, [BOX])
            self.assertIsNone(p.number)
            self.assertIsNone(p.ink)
            self.assertIsNone(p.stamp)
        clipped: list[Box] = [
            (0, 10, 108, 178),
            (82, 13, 108, 178),
            (15, 34, 108, 178),
            (14, 0, 108, 178),
            (37, 13, 13, 178),
            (37, 13, 108, 39),
        ]
        for box in clipped:
            p = player(box, "98")
            attach(image, [p], {box: v}, [box])
            self.assertIsNone(p.number)
        p = player()
        attach(image, [p], {BOX: v}, [BOX])
        self.assertEqual((p.number, p.stamp), ("98", 27))

    def test_existing_single_zero_needs_an_independent_crop_to_repeat(self) -> None:
        image = shirt("0")
        stamps = []
        for frame in [image, image.copy(), shirt("0", step=2)]:
            p = player(prior="0")
            attach(frame, [p], {}, [BOX])
            self.assertEqual(p.number, "0")
            self.assertIsNotNone(p.stamp)
            stamps.append(p.stamp)
        self.assertEqual(stamps[0], stamps[1])
        self.assertNotEqual(stamps[1], stamps[2])
