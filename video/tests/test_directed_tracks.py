"""Synthetic Pano detections, private track links and retained-clock boundaries."""

from __future__ import annotations

import json
import tempfile
import unittest
from copy import deepcopy
from fractions import Fraction
from math import ceil
from pathlib import Path
from typing import Any

from test_camera_director import manifest

from processor.director import Observation, direct_replay
from processor.replay_plan import Clock, _split
from vision.media import Source


def box(
    previous: int = 0,
    following: int = 0,
    number: int = -1,
    *,
    key: int = 90000001,
    x: int = 500,
    quality: int = 2,
) -> list[int]:
    return [key, x, 840, 52, 120, previous, following, number, quality]


def samples(*rows: list[list[int]]) -> list[Observation]:
    return [(0, i / 5, contacts, False) for i, contacts in enumerate(rows)]


class DirectedTracks(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dest = Path(folder.name) / "maps"

    def maps(self, rows: list[Observation], *spans: tuple[float, float]) -> list[list[Any]]:
        index = manifest(*spans) if spans else manifest((0, len(rows) / 5))
        direct_replay(index, rows, self.dest, pano=True)
        return [
            tick
            for part in range(len(index["parts"]))
            for tick in json.loads((self.dest / f"{part}.json").read_bytes())
        ]

    def test_only_the_matched_source_receives_rink_positions(self) -> None:
        mark = [1, 1900, 810, 50, 100, 1, 1, 0, 2, 14]
        rows: list[Observation] = [(i // 6, i / 5, [mark.copy()], False) for i in range(12)]
        index = manifest((0, 2.4))
        direct_replay(index, rows, self.dest, pano=True, planes=frozenset({0}))
        marks = [t[4][0] for t in json.loads((self.dest / "0.json").read_bytes())]
        self.assertEqual([m[5:7] for m in marks], [[-12, -5]] * 6 + [[None, None]] * 6)
        self.assertTrue(all(m[8] == 14 and m[14] == 0 for m in marks))

    def test_legacy_rows_keep_their_exact_shape_and_streaks(self) -> None:
        raw = box()[:5]
        ticks = self.maps(samples([raw], [raw], [raw], [raw], [], [raw]))
        for tick, quality in zip(ticks[:4], [0, 1, 1, 2], strict=True):
            self.assertEqual(
                tick[4],
                [[1, 526, 960, 52, 120, None, None, quality, 0, int(quality > 0), 0, 0]],
            )
        self.assertEqual(ticks[4][4], [])
        self.assertNotEqual(ticks[5][4][0][0], 1)
        self.assertEqual(ticks[5][4][0][7:], [0] * 5)

    def test_reciprocal_links_only_and_no_jersey_inference(self) -> None:
        rows = samples(
            [box(1, 1, 0, quality=1)],
            [box(1, 1)],
            [box(1, 1, 0)],
            [box(1, 1, 99)],
        )
        original = deepcopy(rows)
        a, b, c, d = [t[4][0] for t in self.maps(rows[::-1])]
        self.assertEqual(rows, original)
        self.assertEqual(a, [1, 526, 960, 52, 120, None, None, 1, 0, 0, 0, 0, 0, 1, 0])
        self.assertEqual(b[7:], [2, 0, 1, 0, 0, 1, 1, None])
        self.assertEqual(c[9:], [1, 0, 0, 1, 0, 0])
        self.assertEqual(a[0], b[0])
        self.assertEqual(b[0], c[0])
        self.assertNotEqual(c[0], d[0])
        self.assertEqual(d[9:], [0, 0, 0, 0, 0, 99])

    def test_local_ids_ignore_jersey_duplicates_row_order_and_raw_key_values(self) -> None:
        def follow(key: int) -> list[list[Any]]:
            return self.maps(
                samples(
                    [box(0, 2, 12, key=key), box(0, 1, 12, key=key + 1, x=1200)],
                    [box(1, 1, 12, key=key + 1, x=1192)],
                    [box(1, 0, 12, key=key + 1, x=1187), box(2, 0, 12, key=key, x=518)],
                )
            )

        ticks = follow(90_000_000)
        self.assertEqual(ticks, follow(0))
        self.assertEqual([[s[0] for s in t[4]] for t in ticks], [[1, 2], [2], [2, 1]])
        self.assertEqual([s[9] for s in ticks[-1][4]], [1, 0])
        self.assertNotIn(b"90000000", (self.dest / "0.json").read_bytes())

    def test_camera_uses_visible_measurements_only(self) -> None:
        good = [[box(1, 1, key=k, x=480 + k * 64 + 20 * i) for k in range(5)] for i in range(8)]
        hidden = [box(key=k + 5, x=2900 + k * 64, quality=0) for k in range(10)]
        expected = self.maps(samples(*good))
        actual = self.maps(samples(*(row + hidden for row in good)))
        self.assertEqual([t[:4] for t in actual], [t[:4] for t in expected])
        self.assertTrue(all(t[0] < -20 and t[3] > 0 for t in actual))
        self.assertTrue(all(s[7] == 0 for t in actual for s in t[4][5:]))
        legacy = self.maps(samples(*[[s[:5] for s in row] for row in good]))
        self.assertEqual([t[:4] for t in expected], [t[:4] for t in legacy])

    def test_number_conflict_after_unknown_does_not_join_even_for_zero(self) -> None:
        for first, last in [(0, 8), (8, 0), (12, 18)]:
            with self.subTest(first=first, last=last):
                rows = samples([box(0, 1, first)], [box(1, 1)], [box(1, 1, last)], [box(1)])
                a, b, c, d = [t[4][0] for t in self.maps(rows)]
                self.assertEqual(a[0], b[0])
                self.assertEqual(c[0], d[0])
                self.assertNotEqual(b[0], c[0])
                self.assertEqual(b[12:], [1, 0, None])
                self.assertEqual(c[12:], [0, 1, last])

    def test_one_to_eleven_missed_samples_with_other_measured_tracks_across_files(self) -> None:
        for steps in range(2, 13):
            with self.subTest(steps=steps):
                rows = samples(
                    [box(0, steps, 15)],
                    *[[box(key=42, x=910)] for _ in range(steps - 1)],
                    [box(key=42, x=910), box(steps, 1, x=552)],
                    [box(1, 0, 15, x=560)],
                )
                ticks = self.maps(rows, (0, 0.3), (0.3, (steps + 2) / 5 - 0.3))
                a, b, c = ticks[0][4][0], ticks[-2][4][1], ticks[-1][4][0]
                self.assertEqual(a[0], b[0])
                self.assertEqual(b[0], c[0])
                self.assertTrue(all(a[0] != t[4][0][0] and len(t[4]) == 1 for t in ticks[1:-2]))
                self.assertEqual(a[12:], [0, steps, 15])
                self.assertEqual(b[9:], [0, 0, 0, steps, 1, None])
                self.assertEqual(c[9:], [1, 0, 0, 1, 0, 15])

    def test_missing_reciprocity_or_intervening_reset_rekeys_the_track(self) -> None:
        for forward, back in [(0, 2), (2, 0), (2, 1), (1, 2), (3, 3)]:
            with self.subTest(forward=forward, back=back):
                rows = samples([box(0, forward)], [box(key=88)], [box(back)])
                a, _, c = [t[4][0] for t in self.maps(rows)]
                self.assertNotEqual(a[0], c[0])
                self.assertEqual((a[13], c[12], c[9]), (0, 0, 0))
        for middle in [box(), box()[:5]]:
            a, b, c = [t[4][0] for t in self.maps(samples([box(0, 2)], [middle], [box(2)]))]
            self.assertEqual(len({a[0], b[0], c[0]}), 3)
            self.assertEqual((a[13], c[12]), (0, 0))

    def test_hour_of_ntsc_samples_keeps_native_times_and_one_track_through_movie_splits(
        self,
    ) -> None:
        rate = Fraction(30000, 1001)
        source = Source(
            0, Path("unused"), "rink", 0, 3600000, 1280, 640, 1 / rate, float(rate), 0
        )
        pts = list(range(ceil(3600 * rate)))
        times = [source.measured_us(p) for p in pts]
        end = 3600 * 1_000_000
        clock = Clock(source, Fraction(0), pts, times, [(0, end)])
        parts = _split(clock, 0, end)
        self.assertEqual(parts[0].end, 20_020_000)
        stamps = [times[ceil(i * rate / 5)] for i in range(18000)]
        rows: list[Observation] = [(0, t / 1e6, [box(1, 1, 0) + [14]], False) for t in stamps]
        index = {"version": 1, "seconds": 3600, "parts": [p.manifest() for p in parts]}
        direct_replay(index, rows[::-1], self.dest, pano=True)
        actual = []
        for i, part in enumerate(parts):
            ticks = json.loads((self.dest / f"{i}.json").read_bytes())
            for j, tick in enumerate(ticks):
                at = part.start + (tick[5] if len(tick) == 6 else j * 200_000)
                self.assertTrue(tick[4], (i, at))
                spot = tick[4][0]
                self.assertEqual((spot[0], spot[8], spot[14]), (1, 14, 0))
                self.assertEqual(spot[12:14], [int(at != stamps[0]), int(at != stamps[-1])])
                actual.append(at)
        self.assertEqual(actual, stamps)

    def test_timed_edges_keep_exact_measurements_and_no_synthetic_leading_scan(self) -> None:
        for split in (1, 100000, 200000, 200001, 300000):
            with self.subTest(split=split):
                edge = 200000 + split
                ticks = self.maps(
                    [
                        (0, 0, [box(0, 1)], False),
                        (0, 0.2, [box(1, 1)], False),
                        (0, 0.5, [box(1)], False),
                    ],
                    (0, edge / 1e6),
                    (edge / 1e6, (700000 - edge) / 1e6),
                )
                self.assertEqual(len(ticks), 3)
                a, b = ticks[1:]
                self.assertEqual(a[4][0][0], b[4][0][0])
                self.assertEqual((a[4][0][13], b[4][0][12]), (1, 1))
                if split > 200000:
                    self.assertEqual(a[5], 200000)
                if split < 300000:
                    self.assertEqual(b[5], 300000 - split)

    def test_fractional_seam_padding_remains_at_every_real_break(self) -> None:
        before: Observation = (0, 0, [box(0, 1)], False)
        for kind in ("cut", "source", "gap", "late", "empty", "legacy"):
            with self.subTest(kind=kind):
                start = 0.200201 if kind == "gap" else 0.2002
                at = 0.300001 if kind == "late" else start
                left = (0, 0, [box()[:5]], False) if kind == "legacy" else before
                right = [box()[:5]] if kind == "legacy" else [box(1)]
                after: Observation = (
                    int(kind == "source"),
                    at,
                    [] if kind == "empty" else right,
                    kind == "cut",
                )
                spans = ((0.0, 0.2002), (start, 0.2))
                ticks = self.maps([left, after], *spans)
                self.assertIsNone(ticks[1][4])
                self.assertEqual(ticks[:2], self.maps([left], *spans)[:2])
                self.assertEqual(ticks[2:], self.maps([after], *spans)[2:])

    def test_short_edit_still_ends_in_an_unmeasured_tail(self) -> None:
        # A short edit is isolated on both sides, even if its last scan
        # happens to be one ordinary NTSC interval before the next part.
        rows: list[Observation] = [(0, t, [box(1, 1, 0)], False) for t in (0, 0.05, 0.2502)]
        spans = ((0.0, 0.2502), (0.2502, 0.2))
        ticks = self.maps(rows, *spans)
        self.assertIsNone(ticks[2][4])
        self.assertEqual(ticks[:3], self.maps(rows[:2], *spans)[:3])
        self.assertEqual(ticks[3:], self.maps(rows[2:], *spans)[-1:])

    def test_fractional_seam_preserves_a_measured_return_past_other_contacts(self) -> None:
        rows: list[Observation] = [
            (0, 0, [box(0, 3, 82)], False),
            (0, 0.2002, [box(key=42)], False),
            (0, 0.4004, [box(key=43)], False),
            (0, 0.6006, [box(3, 0, 82)], False),
        ]
        ticks = self.maps(rows, (0, 0.4004), (0.4004, 0.4002))
        a, b, c, d = [tick[4][0] for tick in ticks]
        self.assertEqual((a[13], d[12]), (3, 3))
        self.assertEqual(a[0], d[0])
        self.assertEqual(len({a[0], b[0], c[0]}), 3)

    def test_no_link_over_a_cut_a_blank_tick_or_a_clock_break(self) -> None:
        cases: list[list[Observation]] = [
            [],
            [(0, 0.2, [], False)],
            [(0, 0.2, [box(key=7)], True)],
            [(1, 0.2, [box(key=7)], False)],
            [(0, 0.099999, [box(key=7)], False)],
            [(0, 0.300001, [box(key=7)], False)],
        ]
        for middle in cases:
            with self.subTest(middle=middle):
                rows: list[Observation] = [
                    (0, 0, [box(0, 2)], False),
                    *middle,
                    (0, 0.4, [box(2)], False),
                ]
                ticks = self.maps(rows, (0, 0.6))
                a, c = ticks[0][4][0], ticks[-1][4][0]
                self.assertNotEqual(a[0], c[0])
                self.assertEqual((a[13], c[12]), (0, 0))

    def test_timed_direct_link_limits_include_both_endpoints(self) -> None:
        for at, expected in [(0.099999, 0), (0.1, 1), (0.3, 1), (0.300001, 0)]:
            with self.subTest(at=at):
                ticks = self.maps([(0, 0, [box(0, 1)], False), (0, at, [box(1)], False)])
                first, last = [t[4][0] for t in ticks if t[4]]
                self.assertEqual([first[13], last[12], last[9]], [expected] * 3)
                self.assertEqual(first[0] == last[0], bool(expected))

    def test_a_short_part_gap_and_a_missing_return_do_not_link(self) -> None:
        rows = samples([box(0, 1)], [box(1, 1)], [box(1, 1)])
        ticks = self.maps(rows, (0, 0.199999), (0.2, 0.2))
        a, b = [t[4][0] for t in ticks]
        self.assertNotEqual(a[0], b[0])
        self.assertEqual(a[12:], [0, 0, None])
        self.assertEqual(b[12:], [0, 0, None])

    def test_link_duration_is_bounded_in_addition_to_individual_intervals(self) -> None:
        for end, expected in [(2.6, 12), (2.600001, 0)]:
            rows: list[Observation] = [(0, 0, [box(0, 12)], False)]
            rows.extend((0, i * end / 12, [box(key=42)], False) for i in range(1, 12))
            rows.append((0, end, [box(12)], False))
            ticks = self.maps(rows, (0, 2.8))
            a, b = ticks[0][4][0], ticks[-1][4][0]
            self.assertEqual((a[13], b[12]), (expected, expected))
            self.assertEqual(a[0] == b[0], expected != 0)

    def test_nonretained_contacts_and_flat_parts_never_supply_a_link(self) -> None:
        index = manifest((0.2, 0.2), (0.4, 0.05), (0.45, 0.35))
        index["parts"][1]["plain"] = True
        rows = samples(
            [box(0, 1, 57)], [box(1, 1)], [box(1, 1, 57)], [box(1, 1)], [box(1, 0, 57)]
        )
        rows[3] = (0, 0.45, [box(1, 1)], False)
        direct_replay(index, rows, self.dest, pano=True)
        self.assertEqual({p.name for p in self.dest.iterdir()}, {"0.json", "2.json"})
        a, b = [json.loads((self.dest / f"{n}.json").read_bytes())[0][4][0] for n in (0, 2)]
        self.assertNotEqual(a[0], b[0])
        for s in (a, b):
            self.assertEqual(s[9:], [0, 0, 0, 0, 0, None])

    def test_sweater_change_vetoes_reused_number_across_uncertain_observation(self) -> None:
        rows = samples(
            [box(0, 1, 85) + [14], box(0, 1, 85, key=3, x=900) + [11]],
            [box(1, 2, -1) + [0], box(1, 0, 85, key=3, x=900) + [11]],
            [],
            [box(2, 1, 85) + [11]],
            [box(1, 0, 85) + [11]],
        )
        ticks = self.maps(rows, (0, 0.4), (0.4, 0.6))
        a, b, c, d = [ticks[t][4][0] for t in (0, 1, 3, 4)]
        self.assertEqual([s[8] for s in [a, b, c, d]], [14, 0, 11, 11])
        self.assertEqual([s[14] for s in [a, b, c, d]], [85, None, 85, 85])
        self.assertEqual(a[0], b[0])
        self.assertEqual(c[0], d[0])
        self.assertNotEqual(b[0], c[0])
        self.assertEqual([b[13], c[12]], [0, 0])
        self.assertNotEqual(c[0], ticks[0][4][1][0])

    def test_bad_extended_fields_fail_before_any_map_is_published(self) -> None:
        bad: list[list[Any]] = [box()[:-1], box() + [0, 0]]
        for color in [True, -1, 17, 2.0, "2", None]:
            bad.append([*box(), color])
        limits = [-1, 3840, 1920, 3840, 1920, 13, 13, 100, 3]
        for i, invalid in enumerate(limits):
            for value in [False, 1.0, "1", None, -2, invalid]:
                row: list[Any] = box()
                row[i] = value
                bad.append(row)
        for row in bad:
            with self.subTest(row=row), self.assertRaisesRegex(ValueError, "^invalid_replay$"):
                self.maps(samples([box()], [row]), (0, 0.2), (0.2, 0.2))
        with self.assertRaisesRegex(ValueError, "^invalid_replay$"):
            self.maps(samples([box(), box()]))
        self.assertFalse(self.dest.exists())
