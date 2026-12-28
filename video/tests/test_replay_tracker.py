"""Synthetic native detections and private, anonymous replay callbacks."""

from __future__ import annotations

import pickle
import unittest
from dataclasses import replace as change
from fractions import Fraction
from pathlib import Path as FilePath
from typing import Any
from unittest.mock import Mock, patch

import numpy as np

from test_sweater import fabric
from vision import contacts, crew, garment, impressions, joins, panorama, sweater, tracking
from vision import replay_tracker as replay
from vision.contacts import Contact
from vision.detection import Player
from vision.digits import Guess
from vision.jersey_anchor import Reading
from vision.joins import End
from vision.media import Image, Source
from vision.panorama import PANO_SIZE
from vision.paths import ContactPoint, Path
from vision.replay_tracker import ReplayTracker, Segment
from vision.shirt import Vote
from vision.shape import Shape


def point(
    tick: int,
    x: int = 500,
    number: int | None = None,
    *,
    dark: bool = False,
    supported: bool = True,
    color: int = 0,
) -> ContactPoint:
    vote = None
    if number is not None:
        vote = Vote((number, dark), 1.0, True, 1.0, 0.5, 0.3, tick)
    return ContactPoint(
        tick,
        (x, 820, 60, 120),
        0.99,
        supported,
        (0.2, 0.4, 0.6),
        (0.4, 0.5, 0.6, 0.3),
        vote,
        color=color,
    )


class ReplayTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.events: list[tuple[int, float, bool]] = []
        self.rows: list[list[list[int]]] = []

    def observe(self, index: int, at: float, row: list[list[int]], cut: bool) -> None:
        self.events.append((index, at, cut))
        self.rows.append(row)


class SegmentTests(ReplayTests):
    def setUp(self) -> None:
        super().setUp()
        self.segment = Segment(7, PANO_SIZE, self.observe)

    def small_windows(self) -> None:
        # The first window emits ticks 0..8. The next examines 6..17.
        self.enterContext(patch.object(replay, "_BLOCK", 12))
        self.enterContext(patch.object(replay, "_CONTEXT", 3))

    def test_overlaps_emit_once_in_order_including_an_exact_final_block(self) -> None:
        self.small_windows()
        for i in range(36):
            self.segment.add(12 + i / 5, i == 0, [point(100 + i, 500 + i)])
        self.assertTrue(self.events)
        self.segment.finish()
        self.segment.finish()
        self.assertEqual(self.events, [(7, 12 + i / 5, i == 0) for i in range(36)])
        serial = self.rows[0][0][0]
        for i, row in enumerate(self.rows):
            self.assertEqual(
                row,
                [[serial, 500 + i, 820, 60, 120, int(i > 0), int(i < 35), -1, 2, 0, 0]],
            )

    def test_every_path_ends_once_and_names_who_may_go_on(self) -> None:
        # The first window emits ticks 0..33 and the next examines 20..67.
        self.enterContext(patch.object(replay, "_BLOCK", 48))
        self.enterContext(patch.object(replay, "_CONTEXT", 14))
        # Lost just before the seam. Two may be the same skater after it, and one
        # of them stays until the film is over.
        for i in range(80):
            # Two numbers on one path: neither is believed, both are told.
            read = i if i in (4, 25) else None
            row = [point(i, 500 + 6 * i, read)] if i <= 30 else []
            if i >= 36:
                row.append(point(i, 480 + 6 * i))
            if 36 <= i < 50:
                row.append(point(i, 530 + 6 * i))
            self.segment.add(i / 5, i == 0, row)
        self.segment.finish()
        self.segment.finish()
        last = {
            spot[0]: at
            for (_, at, _), row in zip(self.events, self.rows, strict=True)
            for spot in row
        }
        ends = {end.path: end for end in self.segment.ends}
        self.assertEqual(len(ends), len(self.segment.ends))
        self.assertEqual({path: end.at for path, end in ends.items()}, last)
        lost, (stays, leaves) = self.rows[0][0][0], (spot[0] for spot in self.rows[36])
        self.assertEqual([k[:2] for k in ends[lost].on], [(lost, stays), (lost, leaves)])
        self.assertGreater(ends[lost].on[0].sure, ends[lost].on[1].sure)
        self.assertEqual([ends[k].why for k in (lost, leaves, stays)], ["lost", "lost", "film"])
        self.assertEqual(ends[stays].on, ())
        self.assertEqual(ends[lost].reads, ((0.8, 4), (5.0, 25)))
        self.assertEqual(ends[stays].reads, ())

    def test_a_join_only_the_block_past_the_seam_is_sure_of_is_made_or_named(self) -> None:
        # The first window emits ticks 0..33 and the next examines 20..67.
        self.enterContext(patch.object(replay, "_BLOCK", 48))
        self.enterContext(patch.object(replay, "_CONTEXT", 14))
        solve = joins.solve

        def later(by_tick: Any, rows: list[list[ContactPoint]], width: int) -> list[joins.Join]:
            # One of the two who may go on is sure, but only past the seam.
            past = min(p.tick for row in rows for p in row) >= 20
            return [
                change(j, outcome="sure" if past and j.after.point.box[2] == 60 else "likely")
                for j in solve(by_tick, rows, width)
            ]

        for last in (30, 26):
            back = last + 6
            with self.subTest(last=last), patch.object(joins, "solve", side_effect=later):
                self.rows.clear()
                segment = Segment(7, PANO_SIZE, self.observe)
                for i in range(80):
                    row = [point(i, 500 + 6 * i)] if i <= last else []
                    if i >= back:
                        other = point(i, 530 + 6 * i)
                        row = [point(i, 480 + 6 * i), change(other, box=(*other.box[:2], 62, 120))]
                    segment.add(i / 5, i == 0, row)
                segment.finish()
                (lost,), (found, _) = self.rows[last], self.rows[back]
                self.assertEqual({row[0][0] for row in self.rows[: last + 1]}, {lost[0]})
                first = segment.ends[0]
                if last == 30:
                    # Past the seam nobody was shown yet, so the path goes on.
                    self.assertEqual((lost[6], found[5]), (6, 6))
                    self.assertEqual(len(segment.ends), 2)
                    self.assertEqual({e.why for e in segment.ends}, {"film"})
                else:
                    # Both were shown apart already. It is said, not made.
                    self.assertEqual((lost[6], found[5]), (0, 0))
                    self.assertEqual((first.path, first.why), (lost[0], "lost"))
                    self.assertIn((lost[0], found[0]), [link[:2] for link in first.on])

    def test_only_a_path_seen_in_the_last_look_ends_with_the_film(self) -> None:
        for looks, seen, why in ((300, 20, "lost"), (20, 19, "lost"), (20, 20, "film")):
            with self.subTest(looks=looks, seen=seen):
                segment = Segment(7, PANO_SIZE, self.observe)
                for i in range(looks):
                    segment.add(i / 5, i == 0, [point(i)] if i < seen else [])
                segment.finish()
                (end,) = segment.ends
                self.assertEqual((end.at, end.why), ((seen - 1) / 5, why))

    def test_only_mutually_confirmed_edges_survive_a_revised_crossing(self) -> None:
        self.small_windows()

        def paths(
            rows: list[list[ContactPoint]], *, protected: set[ContactPoint] | None = None
        ) -> list[Path]:
            # First pass keeps all three paths straight. The next swaps two
            # predecessors, even though the same destination boxes still exist.
            if rows[0][0].tick > 0:
                rows = [[b, a, c] if a.tick >= 9 else [a, b, c] for a, b, c in rows]
            return [Path(list(path)) for path in zip(*rows, strict=True)]

        with patch.object(replay, "link", paths):
            for i in range(17):
                self.segment.add(i / 5, False, [point(i, x) for x in (500, 700, 900)])
            self.segment.finish()
        before, after, later = self.rows[8:11]
        old = {p[0] for p in before}
        self.assertEqual(len(old), 3)
        self.assertEqual([p[5] for p in after], [0, 0, 1])
        self.assertTrue(old.isdisjoint(p[0] for p in after[:2]))
        self.assertEqual(before[2][0], after[2][0])
        self.assertEqual([p[0] for p in after], [p[0] for p in later])
        self.assertEqual([p[5] for p in later], [1, 1, 1])

    def test_new_incompatible_shirt_evidence_vetoes_the_same_edge(self) -> None:
        self.small_windows()
        for i in range(17):
            number = 0 if i < 5 else 37 if i >= 12 else None
            self.segment.add(i / 5, False, [point(i, number=number)])
        self.segment.finish()
        a, b = self.rows[8][0], self.rows[9][0]
        self.assertEqual((a[7], b[7]), (0, 37))
        self.assertNotEqual(a[0], b[0])
        self.assertEqual(b[5], 0)

    def test_empty_measurement_preserves_a_confirmed_return_without_filling_it(
        self,
    ) -> None:
        self.small_windows()
        for i in range(17):
            # One missed detection inside a window and another at the seam.
            boxes = [] if i in (4, 8) else [point(i, 500 + i)]
            self.segment.add(i / 5, False, boxes)
        self.segment.finish()
        self.assertEqual(self.events, [(7, i / 5, False) for i in range(17)])
        for i in (4, 8):
            self.assertEqual(self.rows[i], [])
            a, b = self.rows[i - 1][0], self.rows[i + 1][0]
            self.assertEqual((a[6], b[5]), (2, 2))
            self.assertEqual(a[0], b[0])

    def test_empty_callbacks_and_cuts_never_bridge_sessions(self) -> None:
        self.small_windows()
        for i in range(24):
            self.segment.add(i / 5, i == 12, [] if i in (11, 12) else [point(i)])
        self.segment.finish()
        self.assertEqual(self.events, [(7, i / 5, i == 12) for i in range(24)])
        self.assertEqual(self.rows[11:13], [[], []])
        a, b = self.rows[10][0], self.rows[13][0]
        self.assertNotEqual(a[0], b[0])
        self.assertEqual((a[6], b[5]), (0, 0))

    def test_missing_measurements_force_a_cut_even_in_an_empty_window(self) -> None:
        self.small_windows()
        for i in range(26):
            at = i / 5 + (10 if i >= 13 else 0)
            self.segment.add(at, False, [point(i)] if i in (11, 14) else [])
        self.segment.finish()
        self.assertEqual(len(self.events), 26)
        self.assertEqual([i for i, (_, _, cut) in enumerate(self.events) if cut], [13])
        self.assertNotEqual(self.rows[11][0][0], self.rows[14][0][0])
        self.assertEqual(self.rows[11][0][6], 0)
        self.assertEqual(self.rows[14][0][5], 0)

    def test_reused_digits_require_distinct_colors_even_with_opposite_ink(self) -> None:
        for i in range(10):
            self.segment.add(
                i / 5,
                False,
                [
                    point(i, 500, 12, color=11),
                    point(i, 1400, 12, dark=True, color=11),
                    point(i, 2500, 12, color=14),
                ],
            )
        self.segment.finish()
        for row in self.rows:
            self.assertEqual([p[7] for p in row], [-1, -1, 12])
            self.assertEqual(len({p[0] for p in row}), 3)

    def test_two_teams_with_same_print_and_number_zero_remain_separate(self) -> None:
        for i in range(15):
            self.segment.add(
                i / 5,
                False,
                [
                    point(i, 500, 0, color=14),
                    point(i, 1500, 0, color=11),
                ],
            )
        self.segment.finish()
        for row in self.rows:
            self.assertEqual([(b[7], b[9]) for b in row], [(0, 14), (0, 11)])
            self.assertNotEqual(row[0][0], row[1][0])

    def test_the_drawing_color_changes_no_name_and_goes_with_its_path(self) -> None:
        kits = [fabric("74c3e9"), fabric("61428d")]

        def run() -> tuple[list[list[list[int]]], list[End]]:
            self.rows = []
            segment = Segment(7, PANO_SIZE, self.observe)
            for i in range(30):
                row = [point(i, 500, 4), point(i, 1500, 9)]
                segment.add(i / 5, i == 0, row, list(kits))
            segment.finish()
            return self.rows, segment.ends

        rows, ends = run()
        with patch.object(sweater, "trunks", lambda grids, codes: [None] * len(grids)):
            plain_rows, plain = run()
        start = plain_rows[0][0][0]
        for row in rows + plain_rows:
            for spot, first in zip(row, (row[0][0], row[1][0]), strict=True):
                self.assertEqual(spot[0], first)
        shift = rows[0][0][0] - start
        self.assertEqual(
            [[[s[0] - shift, *s[1:]] for s in row] for row in rows], plain_rows
        )
        self.assertEqual([p[9] for p in rows[-1]], [14, 11])
        self.assertEqual([e.reads for e in ends], [e.reads for e in plain])
        self.assertEqual([{n for _, n, _ in e.cloth} for e in ends], [{14}, {11}])
        self.assertEqual([e.cloth for e in plain], [(), ()])

    def test_duplicate_unresolved_sweater_hides_all_matches(self) -> None:
        for i in range(10):
            self.segment.add(
                i / 5,
                False,
                [
                    point(i, 500, 37, color=11),
                    point(i, 1500, 37, color=14),
                    point(i, 2500, 37, color=14 if i < 2 else 0, dark=True),
                ],
            )
        self.segment.finish()
        for row in self.rows:
            self.assertEqual([(b[7], b[9]) for b in row], [(-1, 11), (-1, 14), (-1, 0)])

    def test_persistent_color_change_splits_the_same_number_and_geometry(self) -> None:
        for i in range(23):
            shade = 11 if i < 10 and i != 5 else 14 if i >= 13 or i == 5 else 0
            self.segment.add(i / 5, False, [point(i, 500, 37, color=shade)])
        self.segment.finish()
        self.assertEqual({r[0][9] for r in self.rows[:10]}, {11})
        self.assertEqual({r[0][9] for r in self.rows[13:]}, {14})
        self.assertEqual(len({r[0][0] for r in self.rows}), 2)

    def test_hidden_duplicate_vetoes_label_and_cannot_keep_a_dropped_link(self) -> None:
        with patch.object(replay, "PEOPLE", 1):
            for i in range(12):
                left, right = point(i, 500, 37), point(i, 1400, 37)
                if i == 6:
                    left.score = 0.8
                self.segment.add(i / 5, False, [left, right])
            self.segment.finish()
        self.assertEqual([[p[7] for p in row] for row in self.rows], [[-1]] * 12)
        a, b, c = [row[0] for row in self.rows[5:8]]
        self.assertEqual((a[1], b[1], c[1]), (500, 1400, 500))
        self.assertEqual(len({a[0], b[0], c[0]}), 3)
        self.assertEqual((b[5], c[5]), (0, 0))

    def test_weak_boxes_need_a_supported_path_and_never_display_a_number(self) -> None:
        for i in range(12):
            self.segment.add(
                i / 5,
                False,
                [
                    point(i, 500, 37, supported=i != 6),
                    point(i, 1400, 42, supported=False),
                    point(i, 2500, 11 if i == 3 else None),
                ],
            )
        self.segment.finish()
        for i, row in enumerate(self.rows):
            self.assertCountEqual([p[1] for p in row], [500, 2500])
            marks = {p[1]: p for p in row}
            self.assertEqual(marks[500][7:], [-1, 1, 0, 0] if i == 6 else [37, 2, 0, 0])
            self.assertEqual(marks[2500][7], -1)

    def test_label_support_expires_on_a_long_uninterrupted_path(self) -> None:
        for i in range(600):
            self.segment.add(i / 5, False, [point(i, number=37 if i < 6 else None)])
        self.segment.finish()
        a, b = self.rows[0][0], self.rows[-1][0]
        self.assertEqual(a[0], b[0])
        self.assertEqual((a[7], b[7]), (37, -1))


class TrackerTests(ReplayTests):
    def setUp(self) -> None:
        super().setUp()
        self.source = Source(
            3,
            FilePath("synthetic.mp4"),
            "rink",
            0,
            60_000,
            320,
            160,
            Fraction(1, 30),
            30,
            0,
            panorama=Shape((640, 320)),
        )
        self.native: Image = np.zeros((320, 640, 3), np.uint8)
        self.gray: Image = np.zeros((160, 320), np.uint8)
        self.contact = Contact((100, 120, 40, 80), 0.99, True, True)

    def test_dropped_boxes_reach_the_paths_from_a_helper_and_without_one(self) -> None:
        # A helper looks for a finder on a chip. On processors the tracker looks itself.
        dropped = (112, 120, 40, 80)
        contact = change(self.contact, behind=(dropped,))
        helper = object.__new__(crew._Helper)
        helper.pictures, helper.small = self.native[None], self.gray.shape[1::-1]
        helper.colors, helper.reader, helper.detector = None, None, Mock()
        helper.posts = None
        with patch.object(replay, "Reader", side_effect=ValueError):
            tracker = ReplayTracker(self.source, self.observe)
            helper.sight = replay.Sight()
        with patch.object(contacts, "offered", return_value=([], [contact])):
            look = pickle.loads(pickle.dumps(helper.look(0, None, None, [])))
        with patch.object(Segment, "add") as added:
            tracker.add(self.native, self.gray, [contact], [], 0.0, False)
            tracker.add(self.native, self.gray, [contact], [], 0.2, False, look.crowds[0])
        for tick, call in enumerate(added.call_args_list):
            (point,) = call.args[2]
            self.assertEqual([(p.tick, p.box) for p in point.behind], [(tick, dropped)])

    def test_flat_source_refused_before_loading_a_model(self) -> None:
        self.source.panorama = None
        with patch.object(replay, "Reader") as reader, self.assertRaises(ValueError):
            ReplayTracker(self.source, self.observe)
        reader.assert_not_called()
        self.assertEqual(self.events, [])

    def test_missing_model_keeps_projected_marks_without_copying_player_hints(
        self,
    ) -> None:
        with patch.object(FilePath, "read_bytes", side_effect=FileNotFoundError):
            tracker = ReplayTracker(self.source, self.observe)
        player = Player((50, 60, 20, 40), (30, 50, 60), "home", "91", 1.0, self.contact.box)
        for i in range(8):
            tracker.add(self.native, self.gray, [self.contact], [player], i / 5, False)
        tracker.finish()
        tracker.finish()
        self.assertEqual(self.events, [(3, i / 5, False) for i in range(8)])
        for row in self.rows:
            self.assertEqual(len(row), 1)
            self.assertEqual(row[0][1:5], [600, 720, 240, 480])
            self.assertEqual(row[0][7:], [-1, 2, 0, 3])

    def test_failed_prediction_disables_network_but_keeps_primary_template_reads(
        self,
    ) -> None:
        other = Contact((420, 120, 40, 80), 0.99, True, False)
        with (
            patch.object(replay, "Reader") as reader,
            patch.object(replay, "read_box") as read,
        ):
            reader.return_value.predict.side_effect = ValueError("invalid prediction")
            tracker = ReplayTracker(self.source, self.observe)
            for i in range(8):
                self.native[138:144, 116:123] = 20 * i
                read.return_value = Reading("37", 1.0, 1.0, True, (120, 143), 20, i)
                tracker.add(self.native, self.gray, [self.contact, other], [], i / 5, False)
            tracker.finish()
            reader.return_value.predict.assert_called_once()
            self.assertEqual([c.args[1] for c in read.call_args_list], [self.contact.box] * 8)
        self.assertEqual([[p[7] for p in row] for row in self.rows], [[37, -1]] * 8)

    def test_repeated_crop_bytes_cannot_corroborate_a_network_guess(self) -> None:
        other = Contact((420, 120, 40, 80), 0.99, True, False)
        with (
            patch.object(replay, "Reader") as reader,
            patch.object(replay, "read_box", return_value=None),
        ):
            reader.return_value.predict.return_value = [
                Guess(n, 1.0, 1.0, 1.0, False, 32, 24) for n in (37, 42)
            ]
            tracker = ReplayTracker(self.source, self.observe)
            for i in range(8):
                self.native[138:144, 116:123] = 20 * i
                tracker.add(self.native, self.gray, [self.contact, other], [], i / 5, False)
            tracker.finish()
        self.assertEqual([[p[7] for p in row] for row in self.rows], [[37, -1]] * 8)

    def test_the_stores_reads_go_with_their_path_and_shared_boxes_are_not_asked(self) -> None:
        shared = Contact((420, 120, 40, 80), 0.99, True, True, shared=True)
        row = np.zeros((8, 101), np.float32)
        row[:, 37], row[:, 100] = 0.6, 0.4
        first, second = Mock(), Mock()
        first.forward.return_value = second.forward.return_value = row
        both = replay.numbers.Numbers(first, second)
        with patch.object(replay.numbers, "reader", return_value=both):
            tracker = ReplayTracker(self.source, self.observe)
            for i in range(6):
                native = self.native.copy()
                tracker.add(native, self.gray, [self.contact, shared], [], i / 5, False)
            # Six crops are no batch yet: the end of the stretch reads them.
            second.forward.assert_not_called()
            ends = tracker.finish()
        read = sorted(([n[:2] for n in e.numbers] for e in ends), key=len)
        self.assertEqual(read, [[], [(i / 5, 37) for i in range(6)]])

    def test_a_box_that_may_hold_two_bodies_is_no_evidence_anywhere(self) -> None:
        shared = Contact((420, 120, 40, 80), 0.99, True, True, shared=True)
        sure = Vote((37, True), 1.2, True, 0.99, 0.5, 0.3, 5)
        self.source.review_prints = True
        with (
            patch.object(replay, "Reader"),
            patch.object(replay, "read_box") as read,
            patch.object(replay, "vote", return_value=sure) as seen,
        ):
            tracker = ReplayTracker(self.source, self.observe)
            told = tracker.add(self.native, self.gray, [self.contact, shared], [], 0, False)
        self.assertEqual(list(told), [self.contact.box])
        for calls in (seen, read):
            self.assertEqual([c.args[1] for c in calls.call_args_list], [self.contact.box])

        # Practice has no replay, and its own reader for the review.
        self.source.restrict(0, 60)
        for mixed in (False, True):
            player = Player((50, 60, 20, 40), (30, 50, 60), None, None, 1.0, shared=mixed)
            player.native_box = self.contact.box
            film = iter([(0, self.native)])
            with (
                self.subTest(mixed=mixed),
                patch.object(tracking, "Reader") as reader,
                patch.object(impressions, "read_box", return_value=None),
                patch.object(impressions, "vote", return_value=sure),
                patch.object(tracking, "decode", return_value=(frame for frame in film)),
                patch.object(panorama, "players", return_value=[player]),
            ):
                reader.return_value.predict.side_effect = lambda _, boxes: [None] * len(boxes)
                (sample,) = tracking.scan(self.source, Mock(), None)
                numbers = [p.number for p in sample.players.values()]
                self.assertEqual(numbers, [None if mixed else "37"])

    def test_a_review_asks_once_a_second_and_the_old_reader_only_without_the_new(self) -> None:
        self.source.restrict(0, 60)
        self.source.review_prints = True
        for reading, old in ((Mock(failed=False), 0), (Mock(failed=True), 8), (None, 8)):
            player = Player((50, 60, 20, 40), (30, 50, 60), None, None, 1.0)
            player.native_box = self.contact.box
            film = iter([(i * 6, self.native) for i in range(8)])
            with (
                self.subTest(old=old, new=reading is not None),
                patch.object(tracking.numbers, "reader", return_value=reading),
                patch.object(tracking, "Reader"),
                patch.object(impressions, "inspect", return_value={}) as inspect,
                patch.object(impressions, "attach") as attach,
                patch.object(tracking, "decode", return_value=(frame for frame in film)),
                patch.object(panorama, "players", return_value=[player]),
            ):
                list(tracking.scan(self.source, Mock(), None))
                due = [c.args[4] for c in attach.call_args_list]
                self.assertEqual(due, [True, False, False, False, False, True, False, False])
                self.assertEqual(inspect.call_count, old)

    def test_a_scan_hands_out_the_ends_of_its_paths_when_the_film_is_over(self) -> None:
        self.source.replay_tracking = True
        self.source.restrict(0, 60)
        told: list[tuple[int, list[End]]] = []
        film = iter([(i * 6, self.native) for i in range(8)])
        with (
            patch.object(replay, "Reader", side_effect=ValueError),
            patch.object(tracking, "decode", return_value=(frame for frame in film)),
            patch.object(crew, "size", return_value=1),
            patch.object(contacts, "collect", return_value=([], [], [self.contact])),
        ):
            for _ in tracking.scan(
                self.source,
                Mock(),
                None,
                self.observe,
                ended=lambda index, ends: told.append((index, ends)),
            ):
                self.assertEqual(told, [])
        self.assertEqual(len(self.events), 8)
        self.assertEqual(told, [(3, [End(self.rows[-1][0][0], 1.4, "film", (), ())])])

    def test_flow_and_callbacks_reset_on_cuts_clock_breaks_and_finish(self) -> None:
        times = [5.0, 5.2, 5.4, 9.0, 9.0, 7.0, 7.2, 7.4, 7.6]
        with (
            patch.object(replay, "Reader", side_effect=ValueError),
            patch.object(garment, "flow", return_value=[None]) as flow,
        ):
            tracker = ReplayTracker(self.source, self.observe)
            for i, at in enumerate(times):
                if i == 8:
                    tracker.finish()
                tracker.add(
                    self.native,
                    self.gray,
                    [] if i == 6 else [self.contact],
                    [],
                    at,
                    i == 2,
                )
            tracker.finish()
            # Only the first pair is adjacent, measured and in the same shot.
            self.assertEqual(flow.call_count, 2)
        self.assertEqual(self.events, [(3, t, i in (2, 3, 4, 5)) for i, t in enumerate(times)])
        self.assertEqual(self.rows[6], [])
        self.assertEqual(len({self.rows[i][0][0] for i in (0, 2, 3, 4, 5, 8)}), 6)
        for i in (2, 3, 4, 5, 8):
            self.assertEqual(self.rows[i][0][5], 0)
