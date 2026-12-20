"""The displayed segment needs its own supporting prints, including at split windows."""

from __future__ import annotations

from collections.abc import Sequence
from unittest.mock import patch

from test_replay_tracker import ReplayTests, point

from vision import replay_tracker as rt
from vision.panorama import PANO_SIZE
from vision.paths import ContactPoint
from vision.prints import Track
from vision.visibility import Mark


class RetainedJerseyTests(ReplayTests):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(patch.object(rt, "_BLOCK", 12))
        self.enterContext(patch.object(rt, "_CONTEXT", 3))
        self.capture = rt.Segment(0, PANO_SIZE, self.observe)

    def test_a_second_wearer_in_a_shared_box_with_one_weak_approach(self) -> None:
        for weak in (0, 2):
            for forward in (True, False):
                for independent in (True, False):
                    with self.subTest(weak=weak, forward=forward, independent=independent):
                        p, q = point(0, 480), point(2, 520)
                        low = p if weak == 0 else q
                        low.score = 0.09
                        low.crowded = True
                        m = Mark(p, None, q, 1, None, 14)
                        # One measured box at the crossing, then two separate
                        # sweaters. The weak contact never supplies a position.
                        t = point(1, 560 if independent else 500)
                        contact = Mark(
                            t,
                            None if forward else point(0, 520),
                            point(2, 480) if forward else None,
                            2,
                            (0, False),
                            14,
                        )
                        rows = {0: [m], 1: [contact]}
                        rt._obscured(rows)
                        marks = rt._visible(rows[1])
                        self.assertEqual(len(marks), 1)
                        self.assertEqual(marks[0].quality, 2 if independent else 1)
                        self.assertEqual(marks[0].shirt, (0, False) if independent else None)

    def test_overlapping_weak_ends_also_veto_an_interior_box(self) -> None:
        for clear in (True, False):
            a, b, c, d = point(0), point(2), point(0), point(2)
            a.score = 0.08
            a.crowded = True
            if not clear:
                d.score = 0.12
            contact = Mark(point(1), c, d, 2, (87, False), 11)
            rows = {0: [Mark(a, None, b, 1, None, 11)], 1: [contact]}
            rt._obscured(rows)
            rt._visible(rows[1])
            self.assertEqual(contact.quality, 2 if clear else 1)
            self.assertEqual(contact.shirt, (87, False) if clear else None)

    def replay(
        self,
        anchors: Sequence[int],
        *,
        fade: int = -1,
        duplicate: bool = False,
        split: bool = False,
        hidden: bool = False,
    ) -> list[int]:
        def stage(rows: list[list[ContactPoint]]) -> dict[int, list[Mark]]:
            points = [row[0] for row in rows]
            key = (0, False)
            reads = {p.tick: key for p in points if p.tick in anchors}
            marks = rt._marks(Track(points, key, reads, 14))
            for m in marks:
                if duplicate and m.proof is not None:
                    m.proof = 0
                if m.point.tick == fade:
                    if hidden:
                        m.shirt = None
                    else:
                        m.quality = 1
                if split and m.point.tick == 9 and points[0].tick > 0:
                    m.previous = None
            return {m.point.tick: [m] for m in marks}

        with patch.object(rt, "_screen_paths", stage):
            for i in range(18):
                self.capture.add(
                    i / 5, False, [point(i, number=0 if i in anchors else None, color=14)]
                )
                self.assertLessEqual(len(self.capture.pending), 3)
            self.capture.finish()
        self.assertEqual(len(self.rows), 18)
        self.assertFalse(self.capture.pending or self.capture.confirmed or self.capture.waiting)
        return [row[0][7] for row in self.rows]

    def test_suppressed_by_duplicate(self) -> None:
        self.assertEqual(self.replay([8, 10], fade=10, hidden=True), [-1] * 18)

    def test_downgraded_to_weak_contact(self) -> None:
        self.assertEqual(self.replay([8, 10], fade=8), [-1] * 18)

    def test_repeated_stamp_is_only_one_read(self) -> None:
        self.assertEqual(self.replay([8, 10, 11], duplicate=True), [-1] * 18)

    def test_one_read_either_side_of_a_revised_seam_cannot_corroborate(self) -> None:
        self.assertEqual(self.replay([8, 10], split=True), [-1] * 18)
        self.assertNotEqual(self.rows[8][0][0], self.rows[9][0][0])

    def test_reads_straddling_a_good_seam_survive_in_the_buffered_overlap(self) -> None:
        # Ticks 15–17 are recomputed from a fresh window beginning at 12.
        # No remaining print is present to label those final three pictures.
        self.assertEqual(self.replay([8, 10]), [-1] * 6 + [0] * 9 + [-1] * 3)

    def test_two_confirmed_sides_survive_even_if_their_links_disagree(self) -> None:
        self.assertEqual(self.replay([0, 5, 10, 11, 12, 15], split=True), [0] * 18)

    def test_number_requires_a_print_on_this_serial(self) -> None:
        for i in range(16):
            self.capture.add(
                i / 5, False, [point(i, number=0, color=14), point(i, x=1400, color=11)]
            )
        self.capture.finish()
        self.assertEqual(len(self.rows), 16)
        for row in self.rows:
            self.assertEqual({s[9]: s[7] for s in row}, {14: 0, 11: -1})
