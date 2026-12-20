"""Synthetic shirt readings where a replay could follow the wrong skater."""

from __future__ import annotations

import unittest
from itertools import pairwise, permutations
from unittest.mock import patch

from vision.panorama import PANO_SIZE
from vision.paths import ContactPoint, Path
from vision.prints import label
from vision.replay_tracker import Segment, _marks
from vision.shirt import Vote
from vision.sweater import Color
from vision.visibility import screen


def point(t: int, n: int | None, x: int = 500, color: Color = Color.LIGHT_BLUE) -> ContactPoint:
    vote = None if n is None else Vote((n, True), 1, True, 0.99, 0.5, 0.3, t * 4096 + x)
    return ContactPoint(
        t, (x, 800, 60, 120), 0.96, True, (0.1, 0.2, 0.3), (0.2, 0.3, 0.4), vote, color=color
    )


class TrackingConflicts(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def check_routes(self, *cases: tuple[list[ContactPoint], int, range]) -> None:
        # Each range specifies exactly which ticks may keep the original print.
        for order in permutations(cases):
            tracks = label([Path(points) for points, _, _ in order])
            routes = [(_marks(track), track.reads) for track in tracks]
            for (marks, _), (_, n, _) in zip(routes, order, strict=True):
                self.assertEqual({m.shirt for m in marks}, {(n, True)})
            screen(routes)
            for (marks, _), (points, n, keep) in zip(routes, order, strict=True):
                self.assertEqual([m.point for m in marks], points)
                self.assertIsNone(marks[0].previous)
                self.assertIsNone(marks[-1].following)
                for m in marks:
                    t = m.point.tick
                    expected = (n, True) if t in keep else None
                    self.assertEqual(m.shirt, expected, f"#{n} tick {t}")
                for a, b in pairwise(marks):
                    if a.shirt != b.shirt:
                        self.assertIsNone(a.following)
                        self.assertIsNone(b.previous)
                    elif a.shirt:
                        self.assertIs(a.following, b.point)
                        self.assertIs(b.previous, a.point)

    def test_hidden_tens_digit_never_supplies_a_replacement(self) -> None:
        # The reader represents 08 as 8. An unreadable sweater also leaves
        # the leading digit of a different two-digit reading in doubt.
        for full, partial, shade in (
            (88, 8, Color.LIGHT_BLUE),
            (10, 0, Color.LIGHT_BLUE),
            (88, 28, Color.UNKNOWN),
            (88, 8, Color.RED),
            (10, 0, Color.RED),
        ):
            with self.subTest(full=full, partial=partial, shade=shade):
                before = [point(t, full) for t in range(6)]
                folded = [point(t, partial, color=shade) for t in range(6, 12)]
                after = [point(t, full) for t in range(12, 18)]
                self.check_routes(
                    (before, full, range(6)),
                    (folded, partial, range(6, 12) if shade == Color.RED else range(0)),
                    (after, full, range(12, 18)),
                )

    def test_frozen_crop_does_not_refresh_a_distant_read_at_the_seam(self) -> None:
        old = [point(t, 88 if t < 2 else None) for t in range(10)]
        for p in old[-4:]:
            p.vote = old[1].vote
        fresh = [point(t, 8) for t in range(10, 16)]
        self.check_routes((old, 88, range(10)), (fresh, 8, range(10, 16)))

    def test_two_reads_cannot_erase_both_long_runs_on_unknown_fabric(self) -> None:
        before = [point(t, 88, color=Color.UNKNOWN) for t in range(24)]
        middle = [
            point(t, 28 if t in (24, 27) else None, color=Color.UNKNOWN) for t in range(24, 28)
        ]
        after = [point(t, 88, color=Color.UNKNOWN) for t in range(28, 52)]
        self.check_routes(
            (before, 88, range(24)), (middle, 28, range(0)), (after, 88, range(28, 52))
        )

    def test_independent_contrary_crops_only_cut_unsupported_ends(self) -> None:
        # Replaying the first crop cannot supply a second vote or move the cut.
        for stamps, rival, shade, conflict in (
            ({6: 1, 9: 2}, 86, Color.LIGHT_BLUE, True),
            ({6: 1, 8: 1, 9: 2}, 86, Color.LIGHT_BLUE, True),
            ({6: 1, 9: 1}, 86, Color.LIGHT_BLUE, False),
            ({6: 1}, 86, Color.LIGHT_BLUE, False),
            ({6: 1, 9: 2}, 68, Color.LIGHT_BLUE, False),
            ({6: 1, 9: 2}, 86, Color.RED, False),
        ):
            with self.subTest(stamps=stamps, rival=rival, shade=shade):
                a = [point(t, 95 if t in (1, 2) else None) for t in range(17)]
                # The rival is close only at ticks 6..9. A closer unrelated
                # skater must neither absorb the veto nor shield the rival.
                b = []
                for t in range(17):
                    x = 580 + 50 * max(6 - t, t - 9, 0)
                    b.append(point(t, rival if t in (14, 15) else None, x, shade))
                other = [point(t, 71, 430) for t in range(17)]
                for t, stamp in stamps.items():
                    a[t].vote = Vote((86, True), 0.93, False, 0.98, 0.5, 0.3, stamp)
                self.check_routes(
                    (a, 95, range(6) if conflict else range(17)),
                    (b, rival, range(10, 17) if conflict else range(17)),
                    (other, 71, range(17)),
                )

    def test_covered_split_and_merge_stop_only_the_unconfirmed_carry(self) -> None:
        for split in (True, False):
            for case in ("numbered", "anonymous", "weak", "other color", "bracketed"):
                with self.subTest(split=split, case=case):
                    self.check_overlap(split, case)

    def check_overlap(self, split: bool, case: str) -> None:
        rows: list[list[list[int]]] = []
        segment = Segment(0, PANO_SIZE, lambda i, at, row, cut: rows.append(row))
        for t in range(13):
            # Reverse the scene to turn an arrival into a departure.
            u = t if split else 12 - t
            read = u in (1, 2) or (case == "bracketed" and u in (10, 11))
            p = point(t, 95 if read else None)
            p.supported = not (case == "weak" and u == 6)
            boxes = [p]
            if u >= 6:
                n = 86 if u in (10, 11) and case != "anonymous" else None
                color = Color.RED if case == "other color" else Color.LIGHT_BLUE
                boxes.append(point(t, n, 540 + 12 * (u - 6), color))
            segment.add(t / 5, False, boxes)
        segment.finish()
        if not split:
            rows.reverse()
        main = [next(m for m in row if m[1] == 500) for row in rows]
        cut = case not in ("other color", "bracketed")
        self.assertEqual([m[7] for m in main], [95] * 6 + [-1 if cut else 95] * 7)
        left, right = (main[5], main[6]) if split else (main[6], main[5])
        self.assertEqual(left[0] != right[0], cut)
        self.assertEqual((left[6], right[5]), (0, 0) if cut else (1, 1))
        rival = [m[7] for row in rows for m in row if m[1] != 500]
        self.assertEqual(rival, [-1 if case == "anonymous" else 86] * 7)
