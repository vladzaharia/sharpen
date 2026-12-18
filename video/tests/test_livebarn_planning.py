"""Deterministic offline coverage of the half-open provider timeline."""

from __future__ import annotations

import unittest
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from livebarn import Block, Instant, LiveBarnError, plan_blocks

MINUTE = 60_000


class TestPlanning(unittest.TestCase):
    def test_non_aligned_game_and_exact_end(self) -> None:
        zero = int(datetime(2026, 12, 14, tzinfo=UTC).timestamp()) * 1000
        coverage = plan_blocks("2026-12-13T16:20", "2026-12-13T17:20")
        self.assertEqual(
            coverage,
            (
                Block(zero, zero + 30 * MINUTE, 20 * MINUTE, 30 * MINUTE),
                Block(zero + 30 * MINUTE, zero + 60 * MINUTE, 0, 30 * MINUTE),
                Block(zero + 60 * MINUTE, zero + 90 * MINUTE, 0, 20 * MINUTE),
            ),
        )
        self.assertEqual(coverage, plan_blocks(zero + 20 * MINUTE, zero + 80 * MINUTE))
        self.assertEqual(len(plan_blocks("2026-12-13T16:20", "2026-12-13T17:30")), 3)
        self.assertEqual(len(plan_blocks("2026-12-13T16:20", "2026-12-13T17:30:00.001")), 4)
        self.assertEqual(len(plan_blocks("2026-12-13T16:30", "2026-12-13T17:30")), 2)

    def test_midnight_and_padding(self) -> None:
        windows = plan_blocks(
            "2026-07-01T23:30", "2026-07-02T00:30", lead_seconds=2, tail_seconds=3
        )
        self.assertEqual(windows, plan_blocks("2026-07-02T06:29:58Z", "2026-07-02T07:30:03Z"))
        self.assertEqual(
            [w.trim_end_ms - w.trim_start_ms for w in windows], [2000, 1800000, 1800000, 3000]
        )

    def test_dst_elapsed_time_and_repeated_hour(self) -> None:
        self.assertEqual(
            plan_blocks("2026-03-08T01:20", "2026-03-08T03:20"),
            plan_blocks("2026-03-08T09:20Z", "2026-03-08T10:20Z"),
        )
        self.assertEqual(len(plan_blocks("2026-11-01T00:30", "2026-11-01T02:30")), 6)
        self.assertEqual(
            plan_blocks("2026-11-01T01:30-07:00", "2026-11-01T01:30-08:00"),
            plan_blocks("2026-11-01T08:30Z", "2026-11-01T09:30Z"),
        )

    def test_rejects_ambiguous_missing_or_malformed_time(self) -> None:
        gap = datetime(2026, 3, 8, 2, 15, tzinfo=ZoneInfo("America/Los_Angeles"))
        invalid: list[tuple[Instant, str]] = [
            ("2026-11-01T01:30", "2026-11-01T02:30"),
            ("2026-03-08T02:15", "2026-03-08T03:15"),
            (gap, "2026-03-08T03:15"),
            ("2026-02-30T10:00", "2026-02-30T10:30"),
            ("2026-03-08", "2026-03-08T04:00"),
            ("2026-03-08T00:30+01:60", "2026-03-08T04:00"),
            ("2026-03-08T03:00:00.0001", "2026-03-08T04:00"),
            ("2026-03-08T03:00", "2026-03-08T03:00"),
            ("2026-03-08T03:00", "2026-03-08T01:30"),
            ("2026-03-08T03:00", "2026-03-08T12:00"),
            (True, "2026-03-08T03:15"),
            (10**50, "2026-03-08T03:15"),
        ]
        for bad, end in invalid:
            with self.subTest(bad=bad), self.assertRaisesRegex(LiveBarnError, "invalid_interval"):
                plan_blocks(bad, end)
        for value in [-1, 1801, True]:
            with self.assertRaisesRegex(LiveBarnError, "invalid_interval"):
                plan_blocks("2026-03-08T04:00", "2026-03-08T05:00", tail_seconds=value)

    def test_all_start_offsets_keep_every_requested_millisecond_once(self) -> None:
        for offset in range(30):
            start = 1_700_000_000_000 + offset * MINUTE
            for duration in [1, 500, 30 * MINUTE - 1, 30 * MINUTE, 30 * MINUTE + 1, 86 * MINUTE]:
                cursor = start
                for block in plan_blocks(start, start + duration):
                    self.assertEqual(block.start_ms + block.trim_start_ms, cursor)
                    self.assertLess(block.trim_start_ms, block.trim_end_ms)
                    self.assertLessEqual(block.trim_end_ms, 30 * MINUTE)
                    cursor = block.start_ms + block.trim_end_ms
                self.assertEqual(cursor, start + duration)
