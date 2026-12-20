"""No roster or camera identity needed to corroborate a printed number."""

from __future__ import annotations

import unittest
from dataclasses import replace
from unittest.mock import patch

from vision.crossings import _separate, _shirt_contrast
from vision.paths import ContactPoint, Path
from vision.prints import label
from vision.replay_tracker import _marks
from vision.shirt import Vote


def sample(
    t: int,
    n: int | None = 82,
    *,
    ink: bool = True,
    template: bool = False,
    network: float = 0.999,
    stamp: int | None = None,
    supported: bool = True,
) -> ContactPoint:
    v = (
        Vote(
            (n, ink),
            1 if template else 0.3 + 0.66 * (network - 0.58) / 0.42,
            template,
            network,
            0.5,
            0.32,
            stamp if stamp is not None else t,
        )
        if n is not None
        else None
    )
    return ContactPoint(
        t,
        (500, 820, 60, 120),
        0.99,
        supported,
        (0.77, 0.55, 0.4) if ink else (0.15, 0.1, 0.09),
        (0.25, 0.3, 0.6),
        v,
        color=14,
    )


def familiar(ink: bool = True) -> Path:
    return Path([sample(t, ink=ink, template=True) for t in range(24, 36)])


class Prints(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_familiar_number_still_needs_a_second_distinct_matching_crop(self) -> None:
        common = familiar()
        for duplicate in [
            sample(1, stamp=0),
            sample(1, supported=False),
            sample(1, ink=False),
            sample(1, n=83),
            sample(1, n=None),
            sample(5),
        ]:
            test, observed = label([Path([sample(0), duplicate]), common])
            self.assertIsNone(test.key)
            self.assertFalse(test.reads)
            self.assertEqual(observed.key, (82, True))
        test, _ = label([Path([sample(0), sample(1), sample(2, n=None)]), common])
        self.assertEqual(test.reads, {0: (82, True), 1: (82, True)})
        self.assertTrue(all(m.shirt is None for m in _marks(test)))

    def test_neither_duplicate_patches_nor_another_ink_teach_a_frequent_number(self) -> None:
        weak_pair = Path([sample(0), sample(1), sample(2, n=None)])
        frozen = Path([sample(t, template=True, stamp=44) for t in range(6, 62)])
        other_kit = Path([replace(p, color=11) for p in familiar().points])
        for known in (frozen, familiar(ink=False), other_kit):
            short, _ = label([weak_pair, known])
            self.assertIsNone(short.key)
        self.assertIsNone(next(label([frozen])).key)

    def test_four_high_margin_or_five_normal_network_views_for_new_prints(self) -> None:
        for score, need in ((0.999, 4), (0.98, 5)):
            points = [sample(t, n=0, network=score) for t in range(need)]
            for k in range(1, need):
                self.assertIsNone(next(label([Path(points[:k])])).key)
            track = next(label([Path(points)]))
            self.assertEqual(track.key, (0, True))
            self.assertEqual(len(track.reads), need)
            self.assertIsNone(
                next(
                    label(
                        [
                            Path(
                                points
                                + [
                                    sample(need, 14, template=True),
                                    sample(need + 1, 14, template=True),
                                ]
                            )
                        ]
                    )
                ).key
            )

    def test_conflicting_template_prevents_two_impressions_even_on_known_shirt(self) -> None:
        for strength in (0.88, 0.99):
            group = [
                sample(0, network=strength),
                sample(1, 8, template=True),
                sample(2, network=strength),
            ]
            trial, _ = label([Path(group), familiar()])
            self.assertIsNone(trial.key)

    def test_nearby_reads_do_not_chain_beyond_the_support_window(self) -> None:
        rows = [
            sample(t, n=82 if t in {0, 1, 31, 32, 61} else None, template=t < 2)
            for t in range(150)
        ]
        track = next(label([Path(rows)]))
        self.assertEqual(sorted(track.reads), [0, 1, 31])
        marks = _marks(track)
        self.assertEqual(marks[141].shirt, (82, True))
        self.assertIsNone(marks[142].shirt)
        # A measured box can still be followed after its label expires.
        self.assertIs(marks[142].previous, rows[141])

    def test_contrast_needs_two_stable_sweaters_on_both_sides(self) -> None:
        plain = [
            [
                sample(t, n=28 + t % 2, template=True, ink=False),
                sample(t, n=82 + t % 2, template=True),
            ]
            for t in range(16)
        ]
        self.assertFalse(_shirt_contrast(plain[:11]))
        same = [[row[0], replace(row[1], shirt=row[0].shirt)] for row in plain]
        self.assertFalse(_shirt_contrast(same))
        single = [[row[0], sample(t, template=True)] for t, row in enumerate(plain)]
        self.assertFalse(_shirt_contrast(single))
        contrast = _shirt_contrast(plain)
        path = Path([row[0 if t < 8 else 1] for t, row in enumerate(plain)])
        parts = _separate(path, contrast)
        self.assertEqual([len(p.points) for p in parts], [8, 8])
        arm = Path([row[1 if t == 8 else 0] for t, row in enumerate(plain)])
        self.assertEqual(_separate(arm, contrast), [arm])
