"""Made-up skaters. A join keeps a marker, and supplies nothing else."""

from __future__ import annotations

import math
import unittest
from unittest.mock import patch

from vision import joins, replay_tracker
from vision.joins import Join, extend, solve
from vision.paths import MAX_STEPS, ContactPoint
from vision.shirt import Key, Vote
from vision.visibility import Mark

WIDTH = 3840
Trace = list[ContactPoint]


def _skate(
    ticks: range, x: int, dx: int, *, y: int = 800, color: int = 1, key: Key | None = None
) -> Trace:
    trace = []
    for t in ticks:
        vote = Vote(key, 1.1, True, 0.99, 0.5, 0.3, t * 4096 + x) if key else None
        p = ContactPoint(
            t,
            (x + dx * t, y, 44, 100),
            0.95,
            True,
            (1.0, 6.0, 5.0),
            (0.5, 4.0, 5.0, 0.5),
            vote,
            backward=(-dx, 0),
            forward=(dx, 0),
        )
        p.color = color
        trace.append(p)
    return trace


def _rows(*traces: Trace) -> list[Trace]:
    rows: list[Trace] = [[] for _ in range(1 + max(p.tick for trace in traces for p in trace))]
    for trace in traces:
        for p in trace:
            rows[p.tick].append(p)
    return rows


def _marks(*traces: Trace, number: Key | None = None) -> dict[int, list[Mark]]:
    """Runs as the tracker left them, each trace on its own."""
    by_tick: dict[int, list[Mark]] = {}
    for trace in traces:
        for i, p in enumerate(trace):
            before = trace[i - 1] if i else None
            after = trace[i + 1] if i + 1 < len(trace) else None
            shirt = p.vote.key if p.vote else number
            by_tick.setdefault(p.tick, []).append(Mark(p, before, after, 2, shirt, p.color))
    return by_tick


def _solve(*traces: Trace) -> list[Join]:
    return solve(_marks(*traces), _rows(*traces), WIDTH)


class JoinTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_a_lone_skater_read_on_both_sides_is_joined_across_a_short_gap(self) -> None:
        a, b = (_skate(ticks, 600, 12, key=(37, False)) for ticks in (range(10), range(13, 24)))
        (join,) = _solve(a, b)
        self.assertIs(join.before.point, a[-1])
        self.assertIs(join.after.point, b[0])
        self.assertEqual(join.outcome, "sure")

    def test_a_link_the_tracker_declined_needs_more_to_come_back(self) -> None:
        # Its own measure takes this one, so it had a reason to leave it open.
        a, b = _skate(range(10), 600, 12), _skate(range(10, 24), 600, 12)
        (doubted,) = _solve(a, b)
        with patch.object(joins, "distance", return_value=math.inf):
            (free,) = _solve(a, b)
        self.assertLess(doubted.margin, free.margin)

    def test_a_join_never_steps_over_a_clear_box_that_is_not_shown(self) -> None:
        a, b = _skate(range(10), 600, 12), _skate(range(11, 24), 600, 12)
        held = _skate(range(10, 11), 600, 12)
        self.assertEqual(solve(_marks(a, b), _rows(a, held, b), WIDTH), [])

    def test_two_teammates_who_vanish_together_are_not_joined_for_sure(self) -> None:
        # Both leave one spot and both come back near it. Either could be either.
        a, b = _skate(range(10), 600, 2), _skate(range(10), 606, 2, y=806)
        c, d = _skate(range(14, 24), 603, 2), _skate(range(14, 24), 604, 2, y=804)
        found = _solve(a, b, c, d)
        self.assertFalse([j for j in found if j.outcome == "sure"])
        self.assertEqual(len({j.before.point for j in found}), len(found))
        self.assertEqual(len({j.after.point for j in found}), len(found))

    def test_other_colors_and_other_numbers_are_never_joined(self) -> None:
        a = _skate(range(10), 600, 12, key=(37, False))
        for b in (
            _skate(range(12, 24), 600, 12, color=2),
            _skate(range(12, 24), 600, 12, key=(9, False)),
        ):
            self.assertEqual(_solve(a, b), [])

    def test_a_gap_is_never_longer_than_a_replay_accepts(self) -> None:
        key = (37, False)
        a = _skate(range(10), 600, 0, key=key)
        self.assertTrue(_solve(a, _skate(range(9 + MAX_STEPS, 40), 600, 0, key=key)))
        self.assertEqual(_solve(a, _skate(range(10 + MAX_STEPS, 40), 600, 0, key=key)), [])

    def test_only_a_sure_join_changes_the_marks(self) -> None:
        a, b = _skate(range(10), 600, 12), _skate(range(13, 24), 600, 12)
        for outcome in ("open", "likely", "sure"):
            with self.subTest(outcome=outcome):
                by_tick = _marks(a, b)
                before, after = by_tick[9][0], by_tick[13][0]
                found = [Join(before, after, 5, 5, outcome)]
                with patch.object(joins, "solve", return_value=found):
                    ends = extend(by_tick, _rows(a, b), WIDTH)
                joined = outcome == "sure"
                self.assertEqual(ends, {b[0]} if joined else set())
                self.assertIs(before.following, b[0] if joined else None)
                self.assertIs(after.previous, a[-1] if joined else None)
                self.assertEqual(sum(map(len, by_tick.values())), len(a) + len(b))

    def test_a_joined_marker_carries_no_number_across(self) -> None:
        # One reading on each side. Neither run may show the number on its own,
        # and a join must not add the two together.
        def shown(proofs: tuple[int, ...]) -> list[list[int]]:
            a, b = _skate(range(10), 600, 12), _skate(range(13, 24), 600, 12)
            by_tick = _marks(a, b, number=(37, False))
            for t in proofs:
                by_tick[t][0].proof = t
            out: list[list[int]] = []
            segment = replay_tracker.Segment(
                0, (WIDTH, 1920), lambda _index, _at, row, _cut: out.extend(row)
            )
            with patch.object(replay_tracker, "_screen_paths", return_value=by_tick):
                for t, row in enumerate(_rows(a, b)):
                    segment.add(t / 5, False, row)
                segment.finish()
            return out

        apart = shown((4, 18))
        self.assertEqual(len({s[0] for s in apart}), 1)
        self.assertEqual({s[7] for s in apart}, {-1})
        self.assertEqual([s[5] for s in apart if s[5] > 1], [4])
        self.assertEqual([s[6] for s in apart if s[6] > 1], [4])
        one_side = shown((4, 5))
        self.assertEqual([s[7] for s in one_side], [37] * 10 + [-1] * 11)


if __name__ == "__main__":
    unittest.main()
