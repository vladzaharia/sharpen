"""Deterministic visual hypotheses and selection rules, without any recordings."""

from __future__ import annotations

import unittest
from fractions import Fraction
from pathlib import Path

import cv2 as cv
import numpy as np

from vision import VisionError, _focus_numbers
from vision.detection import Player, dark_points, motion
from vision.index import coverage
from vision.jersey import appearance, palette, read_number
from vision.media import Source
from vision.selection import select
from vision.tracking import PuckTracker, Sample, Tracker
from vision.windows import Proposal, propose


def player(x: int, number: str | None = None, side: str | None = None) -> Player:
    return Player((x, 90, 40, 100), (105, 143, 102), side, number, 160.0)


def proposal(i: int, angle: str = "rink", quality: float = 90) -> Proposal:
    src = Source(i, Path("unused"), angle, 0, 600000, 640, 360, Fraction(1, 1000), 10, 0)
    stamps = [i * 8000 + delta for delta in (0, 500, 1300, 2000, 3000)]
    frames = [
        Sample(t, t, {1: player(100 + j * 8)}, {1: 0.08}, [], bytes([j]) * 576, False)
        for j, t in enumerate(stamps)
    ]
    rng = np.random.default_rng(i)
    return Proposal(
        src,
        stamps[-1] + 100,
        frames[2],
        frames,
        [1],
        quality,
        rng.integers(0, 256, size=1728, dtype=np.uint8).tobytes(),
        f"packet-{i}",
    )


class EvidenceTests(unittest.TestCase):
    def test_crossing_occlusion_and_contradictory_numbers_break_identity(self) -> None:
        tracker = Tracker()
        tracked, _ = tracker.update([player(80), player(120)], (0, 0))
        ambiguous, _ = tracker.update([player(100)], (0, 0))
        self.assertTrue(set(tracked).isdisjoint(ambiguous))
        tracker.update([], (0, 0))
        current, _ = tracker.update([player(100, "7")], (0, 0))
        self.assertTrue(set(ambiguous).isdisjoint(current))
        linked, motion_sizes = tracker.update([player(106, "7")], (6, 0))
        self.assertEqual(set(current), set(linked))
        self.assertEqual(list(motion_sizes.values()), [0])
        other, _ = tracker.update([player(109, "8")], (0, 0))
        self.assertTrue(set(linked).isdisjoint(other))

    def test_distinctive_swatches_only(self) -> None:
        blue = np.full((32, 24, 3), (180, 20, 20), np.uint8)
        colors = {"primary": "#1414b4", "secondary": "#ffffff"}
        other = {"primary": "#ef2211", "secondary": "#ffffff"}
        distinct = palette({"home": colors, "away": other})
        self.assertEqual(appearance(blue, distinct)[1], "home")
        self.assertIsNone(appearance(blue, None)[1])
        self.assertIsNone(appearance(blue, palette({"home": colors, "away": colors}))[1])
        self.assertIsNone(appearance(np.full_like(blue, 255), distinct)[1])
        blue[:16] = (17, 34, 239)
        self.assertIsNone(appearance(blue, distinct)[1])

    def test_ocr_requires_readable_whole_digits_and_two_independent_images(self) -> None:
        patch = np.full((50, 73, 3), 236, np.uint8)
        self.assertIsNone(read_number(patch))
        cv.putText(
            patch, "17", (13, 38), cv.FONT_HERSHEY_SIMPLEX, 1.1, (22, 22, 22), 3, cv.LINE_AA
        )
        self.assertEqual(read_number(patch), "17")
        self.assertIsNone(read_number(patch[30:]))
        self.assertIsNone(read_number(patch[:, :44]))
        item = proposal(1)
        item.frames[0].players[1].number = "17"
        self.assertIsNone(item.labels(1, "number")[0])
        item.frames[-1].players[1].number = "17"
        self.assertEqual(item.labels(1, "number")[0], "17")
        item.frames[2].players[1].number = "19"
        self.assertIsNone(item.labels(1, "number")[0])
        item.frames[2].players[1].number = None
        item.frames[-1].signature = item.frames[0].signature
        self.assertIsNone(item.labels(1, "number")[0])

    def test_block_numerals_and_stripes(self) -> None:
        patch = np.full((62, 82, 3), 18, np.uint8)
        ink = (235, 235, 235)
        cv.line(patch, (41, 11), (41, 51), ink, 8)
        self.assertIsNone(read_number(patch))
        for thickness in (3, 5, 7):
            patch.fill(18)
            cv.rectangle(patch, (11, 11), (35, 51), ink, thickness)
            cv.line(patch, (11, 31), (35, 31), ink, thickness)
            cv.rectangle(patch, (47, 11), (71, 51), ink, thickness)
            self.assertEqual(read_number(patch), "80")

    def test_similar_letters_do_not_supply_jersey_digits(self) -> None:
        for letter in "BOQ":
            patch = np.full((56, 66, 3), 35, np.uint8)
            width, height = cv.getTextSize(letter, cv.FONT_HERSHEY_SIMPLEX, 1.14, 3)[0]
            cv.putText(
                patch,
                letter,
                ((66 - width) // 2, 28 + height // 2),
                cv.FONT_HERSHEY_SIMPLEX,
                1.14,
                (250, 250, 250),
                3,
                cv.LINE_AA,
            )
            self.assertIsNone(read_number(patch))

    def test_number_list_only_prioritizes_readable_consistent_observations(self) -> None:
        numbers = _focus_numbers([{"number": 10}, {"number": 10}, {"number": 25}])
        self.assertEqual(numbers, {"25"})
        ordinary, matched = proposal(0, quality=94), proposal(1, quality=84)
        for sample in matched.frames:
            sample.players[1].number = "25"
            sample.players[1].side = "home"
        pool = [ordinary, matched]
        self.assertIs(select(pool, 1, "home", numbers)[0].item, matched)
        self.assertIs(select(pool, 1, "away", numbers)[0].item, ordinary)
        self.assertIsNone(ordinary.evidence("home", False)[0]["number"])
        self.assertIsNone(matched.evidence("away", False)[0]["side"])

    def test_empty_roster_only_enables_print_ranking_on_approved_feeds(self) -> None:
        ordinary, mapped = proposal(0, quality=94), proposal(1, quality=84)
        for item in (ordinary, mapped):
            for sample in item.frames:
                sample.players[1].number = "25"
                sample.players[1].side = "home"
        pool = [ordinary, mapped]
        flat = select([ordinary], 1, "home", set())[0].score
        self.assertIs(select(pool, 1, "home", set())[0].item, ordinary)
        mapped.source.review_prints = True
        ranked = select(pool, 2, "home", set())
        self.assertIs(ranked[0].item, mapped)
        self.assertEqual(select([ordinary], 1, "home", set())[0].score, flat)
        self.assertIs(select(pool, 1, "home", {"31"})[0].item, ordinary)
        self.assertIs(select(pool, 1, "away", set())[0].item, ordinary)

    def test_same_digits_with_two_confirmed_sweaters_balance_separately(self) -> None:
        links = [{"number": 0, "color": 14}, {"number": 0, "color": 11}]
        wanted = _focus_numbers(links, session=True)
        self.assertEqual(wanted, {"0@14", "0@11"})
        self.assertEqual(_focus_numbers(links + links[:1], session=True), {"0@11"})
        self.assertEqual(_focus_numbers([{"number": 0}], session=True), set())
        self.assertEqual(_focus_numbers(links), set())
        blue, purple, red = [proposal(i, quality=85 + i) for i in range(3)]
        for p, c in [(blue, 14), (purple, 11), (red, 4)]:
            p.source.review_sweaters = True
            for sample in p.frames:
                sample.players[1].number = "0"
                sample.players[1].sweater = c
        self.assertIs(select([blue, purple, red], 1, None, wanted)[0].item, purple)
        purple.frames[2].players[1].sweater = 4
        self.assertIs(select([blue, purple, red], 1, None, wanted)[0].item, blue)
        self.assertIsNone(purple.focus_print(1))
        self.assertEqual(blue.evidence(None, True)[0]["number"], "0")

    def test_excessive_fragmentation_does_not_bridge_gaps(self) -> None:
        spans = [(t * 2000, t * 2000 + 1000) for t in range(33)]
        with self.assertRaises(VisionError) as caught:
            coverage(spans, True, 100)
        self.assertEqual(caught.exception.code, "coverage_limit")

    def test_motion_compensation_and_cuts(self) -> None:
        rng = np.random.default_rng(42)
        prev = rng.integers(0, 256, (180, 320), dtype=np.uint8)
        moved = np.roll(prev, 4, axis=1)
        (dx, dy), cut = motion(prev, moved)
        self.assertAlmostEqual(dx, 4, delta=0.1)
        self.assertAlmostEqual(dy, 0, delta=0.1)
        self.assertFalse(cut)
        self.assertTrue(motion(prev, np.full_like(prev, 230))[1])

    def test_small_dark_objects_require_motion_and_exclude_player_boxes(self) -> None:
        ice = np.full((360, 640), 221, np.uint8)
        cv.circle(ice, (230, 220), 3, 8, -1)
        self.assertEqual(dark_points(ice, [(220, 202, 20, 30)]), [])
        self.assertEqual(len(dark_points(ice, [])), 1)
        tracker = PuckTracker()
        for _ in range(4):
            self.assertFalse(tracker.update([(230.0, 220.0)], (0, 0), 640))
        self.assertFalse(tracker.update([(240.0, 220.0)], (0, 0), 640))
        self.assertEqual(tracker.update([(250.0, 220.0)], (0, 0), 640), [(250.0, 220.0)])
        self.assertFalse(tracker.update([], (0, 0), 640))
        self.assertFalse(tracker.update([(270.0, 220.0)], (0, 0), 640))

    def test_static_and_truncated_context_abstains(self) -> None:
        packet = proposal(1)
        self.assertIsNotNone(propose(packet.source, packet.frames, packet.end_pts))
        self.assertIsNone(propose(packet.source, packet.frames[:2], packet.end_pts))
        for s in packet.frames:
            s.movement.clear()
        self.assertIsNone(propose(packet.source, packet.frames, packet.end_pts))

    def test_seeded_sampling_temporal_coverage_and_duplicate_suppression(self) -> None:
        pool = [proposal(i, quality=100 if i < 3 else 85) for i in range(15)]
        picks = select(pool, 5, None)
        self.assertEqual([p.route for p in picks].count("audit"), 1)
        self.assertEqual({p.item.source.index // 3 for p in picks}, set(range(5)))
        self.assertEqual(
            [p.item.token for p in picks],
            [p.item.token for p in select(list(reversed(pool)), 5, None)],
        )
        duplicate = proposal(20, quality=65)
        duplicate.signature = pool[0].signature
        self.assertEqual(len(select([pool[0], duplicate], 2, None)), 1)
        rear = [proposal(i, "goalie") for i in range(14)]
        self.assertEqual(len(select(rear, 14, None)), 12)

    def test_extra_capacity_preserves_every_review_pick_and_score(self) -> None:
        pool = [proposal(i, quality=66 + i / 2) for i in range(60)]
        for i, p in enumerate(pool):
            p.source.index = 0
            for s in p.frames:
                s.players[1].side = "away" if i % 6 == 0 else "home"
                s.players[1].number = "17" if i % 4 == 0 else None
        for slots in (1, 2, 3, 4, 5, 10, 20, 40):
            with self.subTest(slots=slots):
                paid = select(pool, slots, "home", set())
                ordered = select(pool[::-1], slots + 20, "home", set(), review_limit=slots)
                self.assertEqual(ordered[:slots], paid)
                self.assertTrue(all(p.route == "ranked" for p in ordered[slots:]))
                self.assertEqual(len(ordered), len({p.item.token for p in ordered}))
                self.assertLessEqual(len(ordered), slots + 20)
        short = pool[:4]
        self.assertEqual(select(short, 23, "home", review_limit=5), select(short, 5, "home"))

    def test_extras_fit_a_single_possible_review_window_to_the_microsecond(self) -> None:
        def at(i: int, start: int, quality: int = 95) -> Proposal:
            p = proposal(i, quality=quality)
            p.source.index = 0
            p.source.time_base = Fraction(1, 1_000_000)
            p.source.restrict(0, 600)
            for s in p.frames:
                s.pts = start + (s.ms - 8000 * i) * 1000
                s.ms = round(s.pts / 1000)
                s.players[1].side = "home"
            p.end_pts = start + 3_100_000
            return p

        first = at(0, 80_000_000, 100)
        last = at(1, 201_000_000, 100)
        left = at(2, 20_000_000, 81)
        right = at(3, 261_000_000, 81)
        other = at(4, 50_000_000)
        other.source.index = 1
        wrong_kit = at(5, 115_000_000)
        for frame in wrong_kit.frames:
            frame.players[1].side = "away"
        repeat = at(6, 65_000_000)
        repeat.signature = first.signature
        pool = [
            first,
            last,
            left,
            right,
            other,
            wrong_kit,
            repeat,
            at(7, 19_999_999),
            at(8, 261_000_001),
            at(9, 140_500_000),
        ]
        picks = select(pool, 22, "home", review_limit=2)
        self.assertCountEqual([p.item for p in picks[:2]], [first, last])
        self.assertCountEqual([p.item for p in picks[2:]], [left, right])
