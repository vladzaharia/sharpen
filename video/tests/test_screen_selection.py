"""Offline game-clock routing. No screen result is review evidence."""

from __future__ import annotations

import math
import unittest
from collections import Counter
from dataclasses import replace
from itertools import combinations
from unittest.mock import patch

from test_end_selection import _mark, _window
from test_motion_cue import fixture, path

from vision.media import US
from vision.selection import ScreenHint, _duplicates, select
from vision.windows import Proposal


def _cut(i: int, start: int, source: int = 0, quality: float = 85) -> Proposal:
    p = _window(i)
    p.quality = quality
    p.source.index = source
    p.source.restrict(start / US, 600)
    first = p.frames[0].pts
    for frame in p.frames:
        frame.pts -= first
        frame.ms = p.source.at(frame.pts)
        frame.players[1].side = "home"
    p.end_pts -= first
    return p


def _hints(*priorities: int) -> dict[int, ScreenHint]:
    return {i: ScreenHint(level, (8 * i + 5) * US, 0) for i, level in enumerate(priorities)}


class ScreenSelectionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_legacy_order_and_invalid_or_absent_routing(self) -> None:
        pool = [_cut(i, i * 8 * US) for i in range(16)]
        original = select(pool, 4, "home")
        self.assertEqual(
            [p.item.token for p in original], [f"packet-{i}" for i in (12, 9, 3, 7)]
        )
        self.assertEqual([p.score for p in original], [85.5, 78, 78, 78])
        self.assertTrue(all(p.route == "ranked" for p in original))
        for screen in (
            None,
            {},
            {0: ScreenHint(5, 5 * US, 0)},
            {0: ScreenHint(True, 5 * US, 0)},
            {0: ScreenHint(4, 5 * US, -1)},
            {0: ScreenHint(4, 8 * US, 0)},
            {0: ScreenHint(4, 5 * US, 99)},
        ):
            self.assertEqual(select(pool[::-1], 4, "home", screen=screen), original)
        self.assertEqual(select([], 4, None, screen=_hints(4)), [])
        self.assertEqual(select(pool, 0, None, screen=_hints(4)), [])
        self.assertEqual(select(pool, 4, None, review_limit=5, screen=_hints(4)), [])

    def test_net_look_gets_a_ranked_slot_without_inventing_evidence(self) -> None:
        pool = [_cut(i, i * 8 * US, quality=95 - i) for i in range(6)]
        screen = _hints(4, 4, 4, 4, 4, 3)
        screen[5] = replace(screen[5], crease=True)
        for side in ("home", None):
            baseline = select(pool, 2, side, screen=screen, include_goalies=False)
            self.assertNotIn(pool[5], [p.item for p in baseline if p.route == "ranked"])
            picks = select(pool, 2, side, screen=screen)
            self.assertEqual(len(picks), 2)
            ranked = next(p for p in picks if p.route == "ranked")
            self.assertIs(ranked.item, pool[5])
            self.assertEqual(ranked.focus_us, screen[5].at_us)
        pool[5].quality = 64
        self.assertNotIn(pool[5], [p.item for p in select(pool, 2, "home", screen=screen)])

    def test_priority_routes_clear_candidates_without_changing_scores_or_evidence(
        self,
    ) -> None:
        pool = [_cut(i, i * 8 * US, quality=100 - i * 8) for i in range(5)]
        before = [p.evidence("home", False) for p in pool]
        for peak in (2, 3, 4):
            with self.subTest(peak=peak):
                screen = _hints(*range(peak + 1))
                got = select(pool, 1, "home", screen=screen)
                self.assertIs(got[0].item, pool[peak])
                self.assertEqual(
                    [replace(got[0], focus_us=None)], select([pool[peak]], 1, "home")
                )
                self.assertEqual(got[0].focus_us, screen[peak].at_us if peak >= 3 else None)
                self.assertEqual(got[0].route, "ranked")
        self.assertEqual([p.evidence("home", False) for p in pool], before)

    def test_protect_visible_off_puck_sequences_without_filling_slots_from_weak_views(
        self,
    ) -> None:
        pool = [_cut(i, i * 8 * US) for i in range(60)]
        screen = _hints(*([4, 3, 2, 2, 1, 1] * 10))
        for index in range(1, 60, 6):
            screen[index] = replace(screen[index], off_puck=True)
        for limit in (5, 10):
            picks = select(pool, limit, "home", screen=screen)
            expected = [1, 3] if limit == 5 else [2, 6]
            counts = Counter(c.item.start_ms // 8000 % 6 for c in picks if c.route == "ranked")
            self.assertEqual([counts[1], counts[0]], expected)
            self.assertTrue(all(c.focus_us is None for c in picks if c.route == "audit"))
        for i in range(1, 60, 6):
            pool[i].quality = 64
        picks = select(pool, 10, "home", screen=screen)
        self.assertEqual(
            [c.item.start_ms // 8000 % 6 for c in picks if c.route == "ranked"], [0] * 8
        )

    def test_paired_moments_precede_single_nominations_of_same_priority(self) -> None:
        pool = [_cut(i, i * 8 * US, quality=90 - 5 * i) for i in range(4)]
        hints = _hints(3, 4, 4, 4)
        hints[0] = replace(hints[0], paired=True)
        hints[3] = replace(hints[3], paired=True)
        self.assertIs(select(pool, 1, "home", screen=hints)[0].item, pool[3])

    def test_a_timestamp_inside_a_cut_is_not_always_in_the_packet(self) -> None:
        cut = _cut(0, 0)
        for at, expected in ((US, US), (US + 1, None), (2 * US, 2 * US)):
            picks = select([cut], 1, "home", screen={0: ScreenHint(3, at, 0)})
            self.assertEqual(picks[0].focus_us, expected)

    def test_quiet_audits_cover_time_independently_of_ranking_and_cache(self) -> None:
        pool = [_cut(i, i * 8 * US) for i in range(60)]
        screen = _hints(*([0, 4, 3] * 20))
        for n in (1, 2, 3, 4, 5, 6, 7, 10, 20, 21, 40):
            with self.subTest(funded=n):
                count = min(n - 1, math.ceil(max(n, 20) * 0.15))
                picks = select(pool, n, "home", screen=screen)
                self.assertEqual(len(picks), n)
                self.assertEqual(
                    [p.route for p in picks], ["audit"] * count + ["ranked"] * (n - count)
                )
                audits = [p.item.start_ms // 8000 for p in picks[:count]]
                self.assertTrue(all(i % 3 == 0 for i in audits))
                self.assertEqual({i * count // 60 for i in audits}, set(range(count)))
                alternate = _hints(*([0, 2, 4] * 20))
                changed = select(pool[::-1], n, "home", screen=alternate)
                self.assertEqual(changed[:count], picks[:count])
                extra = select(pool[::-1], n + 20, "home", review_limit=n, screen=screen)
                self.assertEqual(extra[:n], picks)
                self.assertTrue(all(p.route == "ranked" for p in extra[n:]))

    def test_explicit_angle_survives_a_camera_with_no_proposals(self) -> None:
        rink = _cut(0, 0, 0, 70)
        rear = _cut(1, 0, 1, 90)
        rear.source.angle = "goalie"
        other = _cut(2, 32 * US, 0, 100)
        pool = [other, rear, rink]
        for angle, target in (("rink", rink), ("goalie", rear), (None, other)):
            with self.subTest(angle=angle):
                screen = {0: ScreenHint(4, 5 * US, 2, angle)}
                got = select(pool, 1, "home", screen=screen)
                self.assertIs(got[0].item, target)
        # An explicit label cannot change the role of a known camera.
        invalid = {0: ScreenHint(4, 5 * US, 1, "rink")}
        self.assertIs(select(pool, 1, "home", screen=invalid)[0].item, other)

    def test_audits_count_distinct_reviewable_resets_across_cameras(self) -> None:
        pool = [_cut(i, 8 * i * US) for i in range(55)]
        screen = _hints(*([0] * 40 + [1] * 10 + [3] * 5))
        # Duplicate cameras and bins without eligible clips are not extra decisions.
        mirrors = [_cut(100 + i, 8 * i * US, 1) for i in range(40)]
        screen.update({i: ScreenHint(0, (i * 8 + 5) * US, 0) for i in range(60, 70)})
        picks = select(pool + mirrors, 10, "home", screen=screen)
        audits = [c.item.start_ms // 8000 for c in picks if c.route == "audit"]
        self.assertEqual(len(audits), 6)
        self.assertTrue(all(i < 40 for i in audits))
        self.assertEqual({i * 6 // 40 for i in audits}, set(range(6)))
        clipped = select(pool, 4, "home", screen=screen)
        self.assertEqual([c.route for c in clipped], ["audit"] * 3 + ["ranked"])
        self.assertGreaterEqual(clipped[-1].item.start_ms, 50 * 8000)

    def test_vetoed_resets_and_unranked_cuts_keep_independent_audit_opportunities(self) -> None:
        pool = [_cut(i, 8 * i * US) for i in range(20)]
        for lower in (0, 1, None):
            with self.subTest(lower=lower):
                screen = _hints(*([3] * 20))
                for i in (4, 14):
                    if lower is None:
                        del screen[i]
                    else:
                        screen[i] = ScreenHint(lower, (i * 8 + 5) * US, 0)
                picks = select(pool, 10, "home", screen=screen)
                self.assertEqual([p.item.token for p in picks[:2]], ["packet-4", "packet-14"])
                self.assertTrue(all(c.route == "audit" for c in picks[:2]))

    def test_unrepresented_samples_never_promote_a_bin_neighbor(self) -> None:
        pool = [_cut(i, i * 8 * US + 1) for i in range(12)]
        pool[0].quality = 65
        # The sample is just before the only low-quality clip in its bin.
        # A screened job still draws audits from the unranked opportunities.
        picks = select(pool, 3, None, screen={0: ScreenHint(4, 0, 0)})
        self.assertEqual([c.route for c in picks], ["audit", "ranked", "ranked"])
        self.assertNotIn(pool[0].token, {c.item.token for c in picks if c.route == "ranked"})

    def test_quiet_audits_and_one_priority_share_the_available_time_bands(self) -> None:
        pool = [_cut(i, i * 8 * US) for i in range(60)]
        for n in (2, 3, 5, 8, 12):
            for target in (0, 22, 23, 47, 59):
                with self.subTest(slots=n, target=target):
                    screen = _hints(*([0] * len(pool)))
                    screen[target] = ScreenHint(3, (target * 8 + 5) * US, 0)
                    picks = select(pool, n, "home", screen=screen)
                    self.assertIn(pool[target].token, {c.item.token for c in picks})
                    bands = {c.item.start_ms // 8000 * n // len(pool) for c in picks}
                    self.assertEqual(bands, set(range(n)))

    def test_exact_cross_camera_context_and_one_review_per_decision(self) -> None:
        at = 16 * US + 250_001
        screen = {2: ScreenHint(4, at, 0)}
        good = _cut(0, at - 4 * US, 1, 70)
        short = _cut(1, at - 4 * US + 1, 0, 100)
        late = _cut(2, at - 6 * US - 1, 2, 100)
        other = _cut(3, 80 * US, 0, 90)
        pool = [good, short, late, other]
        self.assertIs(select(pool, 1, "home", screen=screen)[0].item, good)
        self.assertCountEqual(
            [p.item for p in select(pool, 4, "home", screen=screen)], [good, other]
        )
        # With the same amount of context prefer the measured camera.
        direct = _cut(4, at - 5 * US, 0, 68)
        self.assertIs(select(pool + [direct], 1, "home", screen=screen)[0].item, direct)

    def test_lead_finish_and_half_open_game_clock_to_the_microsecond(self) -> None:
        at = 24 * US + 10
        screen = {3: ScreenHint(3, at, 0)}
        for lead, missed in ((3 * US, 3 * US - 1), (7 * US, 7 * US + 1)):
            complete = _cut(0, at - lead, 1, 65)
            partial = _cut(1, at - missed, 0, 100)
            got = select([complete, partial], 1, None, screen=screen)
            self.assertIs(got[0].item, complete)
        # One bin earlier or later is immaterial. The actual sample must
        # belong to the cut, and a different role cannot borrow the priority.
        ordinary = _cut(2, 70 * US, 0, 90)
        for offset, targeted in ((-8 * US, False), (-8 * US + 1, True), (0, True), (1, False)):
            edge = _cut(3, at + offset, 0, 70)
            got = select([ordinary, edge], 1, None, screen=screen)
            self.assertIs(got[0].item, edge if targeted else ordinary)
        goalie = _cut(4, at - 4 * US, 1, 70)
        goalie.source.angle = "goalie"
        self.assertIs(select([ordinary, goalie], 1, None, screen=screen)[0].item, ordinary)

    def test_close_votes_in_adjacent_bins_do_not_pay_for_one_decision_twice(self) -> None:
        pool = [_cut(i, i * 8 * US) for i in range(3)]
        screen = {0: ScreenHint(4, 7 * US, 0), 1: ScreenHint(3, 9 * US - 1, 0)}
        picks = select(pool, 3, "home", screen=screen)
        self.assertCountEqual([p.item.token for p in picks], ["packet-0", "packet-2"])
        screen[1] = ScreenHint(3, 9 * US, 0)
        self.assertEqual(len(select(pool, 3, "home", screen=screen)), 3)

    def test_eligibility_before_routing_and_all_quiet_still_reviewable(self) -> None:
        pool = [_cut(i, i * 8 * US) for i in range(24)]
        bad, away = pool[:2]
        bad.quality = 64
        for f in away.frames:
            f.players[1].side = "away"
        for p in pool[2:]:
            p.source.index = 1
            p.source.angle = "goalie"
            for f in p.frames:
                f.players[1].number = "0"
        pool[3].signature = pool[2].signature
        screen = _hints(4, 4)
        screen.update({i: ScreenHint(0, (8 * i + 5) * US, 1) for i in range(2, 24)})
        picks = select(pool, 20, "home", screen=screen)
        self.assertEqual(len(picks), 12)
        self.assertEqual(Counter(p.route for p in picks), {"audit": 4, "ranked": 8})
        self.assertTrue(all(p.item is not bad and p.item is not away for p in picks))
        self.assertTrue(all(not _duplicates(a.item, b.item) for a, b in combinations(picks, 2)))

    def test_audits_cannot_exhaust_the_last_ranked_exposure_or_bypass_the_floor(self) -> None:
        for funded, quality, audits in ((15, 65, 3), (40, 65, 6), (80, 85, 11)):
            with self.subTest(funded=funded, quality=quality):
                pool = [_cut(i, i * 8 * US, quality=quality) for i in range(80)]
                for p in pool:
                    for f in p.frames:
                        f.players[1].number = "0"
                screen = _hints(4, *([1] * 79))
                picks = select(pool, funded, None, screen=screen)
                ranked = [c for c in picks if c.route == "ranked"]
                self.assertEqual([c.item.token for c in ranked], [pool[0].token])
                self.assertGreaterEqual(ranked[0].score, 40)
                self.assertEqual(len(picks), audits + 1)

    def test_short_session_audits_scale_with_eligible_cuts_not_maximum_charge(self) -> None:
        pool = [_cut(i, i * 8 * US) for i in range(20)]
        screen = _hints(4, *([1] * 19))
        picks = select(pool, 192, None, screen=screen)
        self.assertEqual(Counter(p.route for p in picks), {"audit": 3, "ranked": 17})

    def test_a_fourth_unclear_view_cannot_beat_the_ordinary_score_floor(self) -> None:
        pool = [_cut(i, i * 8 * US, quality=65) for i in range(7)]
        for p in pool[:4]:
            for frame in p.frames:
                frame.players[1].number = "0"
        # Three prior views remove the novelty bonus. The fourth cannot
        # qualify at 39.5 even with perfect lead and the highest priority.
        picks = select(pool, 6, None, screen=_hints(4, 4, 4, 4, 1, 1, 1))
        self.assertEqual(len(picks), 6)
        self.assertEqual(sum(p.item.focus_print(1) == "0" for p in picks), 3)
        self.assertTrue(all(p.score >= 40 for p in picks if p.route == "ranked"))

    def test_no_unfunded_camera_or_extra_interval_can_expand_a_medium_window(self) -> None:
        paid = _cut(0, 80 * US, quality=100)
        left, right = _cut(1, 20 * US), _cut(2, 140 * US)
        other = _cut(3, 65 * US, 1)
        duplicate = _cut(4, 119 * US)
        duplicate.signature = paid.signature
        wrong = _cut(5, 55 * US)
        for frame in wrong.frames:
            frame.players[1].side = "away"
        pool = [
            paid,
            left,
            right,
            other,
            duplicate,
            wrong,
            _cut(6, 20 * US - 1, quality=95),
            _cut(7, 140 * US + 1, quality=95),
            _cut(8, 180 * US),
        ]
        screen = {10: ScreenHint(4, 85 * US, 0), 8: ScreenHint(3, 69 * US, 1)}
        got = select(pool, 21, "home", review_limit=1, screen=screen)
        self.assertEqual(got[:1], select(pool, 1, "home", screen=screen))
        self.assertIs(got[0].item, paid)
        self.assertCountEqual([p.item.token for p in got[1:]], [left.token, right.token])

    def test_motion_and_end_checks_keep_audits_top_decision_and_funded_prefix(self) -> None:
        for motion in (False, True):
            with self.subTest(motion=motion):
                pool = fixture() if motion else [_window(i) for i in range(32)]
                screen = {
                    i: ScreenHint(4 if i == 1 else 1, (i * 8 + 5) * US, p.source.index)
                    for i, p in enumerate(pool)
                }
                before = select(pool, 8, None, screen=screen)
                used = {p.item.token for p in before}
                if motion:
                    pool[0].source.transits = [
                        path(i) for i, p in enumerate(pool) if p.token not in used
                    ]
                else:
                    for p in pool:
                        if p.token not in used:
                            _mark(p, 5_200_000)
                paid = select(pool, 8, None, screen=screen)
                self.assertEqual(before[:2], paid[:2])
                self.assertIn("packet-1", {p.item.token for p in paid})
                self.assertEqual(
                    sum(p.item.token not in used for p in paid), 2 if motion else 4
                )
                self.assertEqual(sum(p.detail is not None for p in paid), 0 if motion else 4)
                expanded = select(pool[::-1], 28, None, review_limit=8, screen=screen)
                self.assertEqual(expanded[:8], paid)
                self.assertEqual(len({p.item.token for p in expanded}), len(expanded))
