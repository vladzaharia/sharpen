"""Synthetic proposal fragments and the full, independent replay sample clock."""

from __future__ import annotations

import unittest
from copy import deepcopy
from fractions import Fraction
from itertools import permutations
from pathlib import Path
from unittest.mock import patch

from reviewer.anchors import anonymous_views
from reviewer.checklist import checks
from reviewer.contract import Scope
from reviewer.evidence import tracks
from reviewer.frames import Frame
from vision.continuity import Context
from vision.detection import Player
from vision.media import Record, Source
from vision.sweater import Color
from vision.tracking import Sample
from vision.windows import Proposal, propose
from vision.shape import Shape


class Sequence:
    def __init__(self) -> None:
        self.source = Source(
            2,
            Path("unused"),
            "rink",
            123,
            3000,
            1280,
            640,
            Fraction(1, 1_000_000),
            30,
            0,
            origin=9000,
            panorama=Shape((3840, 1920)),
            replay_tracking=True,
            review_sweaters=True,
            review_prints=True,
            check_prints=True,
        )
        self.source.restrict(0.123456, 4)
        self.frames: list[Sample] = []
        self.rows: list[list[list[int]]] = []
        for t in range(13):
            pts = self.source.origin + 200_000 * t
            self.frames.append(Sample(pts, self.source.at(pts), {}, {}, [], bytes([t]), False))
            box = (300 + 12 * t, 720, 72, 192)
            self.rows.append([[731, *box, int(t > 0), int(t < 12), 0, 2, Color.BLUE]])

    def fragment(
        self,
        key: int,
        times: tuple[int, ...],
        reads: tuple[int, ...] = (),
        *,
        red: bool = False,
    ) -> None:
        offset = 400 if red else 0
        color = Color.RED if red else Color.BLUE
        for t in times:
            self.frames[t].players[key] = Player(
                (100 + offset + 4 * t, 240, 24, 64),
                (105, 143, 102),
                None,
                "0" if t in reads else None,
                160,
                pano_box=(300 + offset * 3 + 12 * t, 720, 72, 192),
                sweater=color if t in reads else Color.UNKNOWN,
                stamp=t + 100 + offset if t in reads else None,
            )

    def proposal(self, *keys: int) -> Proposal:
        selected = [s for s in self.frames if s.players]
        return Proposal(
            self.source,
            self.frames[-1].pts + 200_000,
            selected[len(selected) // 2],
            selected,
            list(keys),
            85,
            b"window",
            "clip",
        )

    def record(self, ctx: Context) -> None:
        for sample, row in zip(self.frames, self.rows, strict=True):
            ctx.add(self.source.index, self.source.observed_at(sample.pts), row, sample.cut)

    def apply(self, p: Proposal) -> None:
        ctx = Context()
        self.record(ctx)
        ctx.apply([self.source], [p])


def split(first: tuple[int, ...] = (0, 4), second: tuple[int, ...] = ()) -> Sequence:
    seq = Sequence()
    seq.fragment(7, (0, 2, 4), first)
    seq.fragment(3, (8, 10, 12), second)
    return seq


class RepeatedHints(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def assert_hints(
        self, seq: Sequence, p: Proposal, kept: set[int], *, missed: int | None = None
    ) -> None:
        expected = p.evidence(None, True)
        for key, track in zip(p.keys, expected, strict=True):
            if key in kept:
                times = [
                    seq.source.review_at(s.pts)
                    for i, s in enumerate(seq.frames)
                    if key in s.players and i != missed
                ]
                track["visual"] = {"number": "0", "sweater": Color.BLUE, "at": times}
        seq.apply(p)
        self.assertEqual(set(p.hints), kept)
        self.assertEqual(p.evidence(None, True), expected)
        self.assertFalse(p.refused)
        self.assertFalse(seq.source.disputed)

    def test_only_the_direct_blue_zero_reaches_the_second_reader(self) -> None:
        seq = split()
        p = seq.proposal(3, 7)
        measurements = deepcopy((seq.frames, seq.rows))
        original = p.evidence(None, True)
        self.assertEqual([p.focus_print(k) for k in p.keys], [None, "0@9"])
        seq.apply(p)

        scope = Scope("own", "scrimmage", "home", {}, {})
        clip: Record = {
            "start": 0,
            "end": 3,
            "angle": "rink",
            "visualChecks": True,
            "tracks": p.evidence(None, True),
        }
        frames = [Frame(seq.source.review_at(s.pts), s.signature, 1280, 640) for s in p.frames]
        pairs, safe = anonymous_views(scope, clip, tracks(clip, scope), frames)
        self.assertEqual(pairs, [{0.123456, 0.923456}])
        self.assertEqual(checks(scope, clip, safe, frames), ["crop blue #0 1@9,41 3@10,41"])
        self.assertEqual(set(p.hints), {7})
        original[1]["visual"] = {
            "number": "0",
            "sweater": Color.BLUE,
            "at": [0.123456, 0.523456, 0.923456],
        }
        self.assertEqual(clip["tracks"], original)
        self.assertEqual((seq.frames, seq.rows), measurements)
        self.assertFalse(p.refused)
        self.assertFalse(seq.source.disputed)

    def test_selected_pictures_never_borrow_unselected_direct_readings(self) -> None:
        seq = Sequence()
        seq.fragment(7, tuple(range(9)), tuple(range(9)))
        seq.fragment(3, tuple(range(9, 13)))
        for s in seq.frames:
            s.movement = {k: 4 / 64 for k in s.players}
        p = propose(seq.source, seq.frames, seq.frames[-1].pts + 200_000)
        assert p is not None
        self.assertEqual(set(p.keys), {7, 3})
        self.assertEqual(p.focus_print(7), "0@9")
        original = p.evidence(None, True)
        self.assertLess(len(original[p.keys.index(7)]["numberEvidence"]), 9)
        seq.apply(p)
        self.assertEqual(set(p.hints), {7})
        actual = p.evidence(None, True)
        hint = actual[p.keys.index(7)].pop("visual")
        self.assertEqual(hint["at"], original[p.keys.index(7)]["numberEvidence"])
        self.assertEqual(actual, original)

    def test_empty_or_legacy_measurement_must_not_disappear_between_good_links(self) -> None:
        # A 100 ms step and a 200 ms step still look legal as one 300 ms
        # step if the middle measurement is discarded. Keep one tick per bucket.
        for kind in ("empty", "legacy", "unrelated", "intact"):
            with self.subTest(kind=kind):
                seq = split()
                seq.frames[5].pts += 100_000
                seq.frames[5].ms = seq.source.at(seq.frames[5].pts)
                if kind == "empty":
                    seq.rows[6] = []
                elif kind == "legacy":
                    seq.rows[6] = [seq.rows[6][0][:5]]
                elif kind == "unrelated":
                    seq.rows[6] = [[812, 1500, 720, 72, 192, 0, 0, 23, 2, Color.RED]]
                kept = {7} if kind == "intact" else {7, 3}
                self.assert_hints(seq, seq.proposal(7, 3), kept)

    def test_duplicate_clock_is_empty_in_either_arrival_order(self) -> None:
        for t in (2, 6, 10):
            for kind in ("same", "conflicting", "empty"):
                for first in (False, True):
                    with self.subTest(t=t, kind=kind, first=first):
                        seq = split()
                        at = seq.source.observed_at(seq.frames[t].pts)
                        extra = deepcopy(seq.rows[t])
                        if kind == "conflicting":
                            extra[0][7] = 18
                        elif kind == "empty":
                            extra.clear()
                        ctx = Context()
                        if first:
                            ctx.add(seq.source.index, at, extra)
                        seq.record(ctx)
                        if not first:
                            ctx.add(seq.source.index, at, extra)
                        p = seq.proposal(7, 3)
                        ctx.apply([seq.source], [p])
                        self.assertEqual(set(p.hints), {7, 3})
                        for key, hint in p.hints.items():
                            times = tuple(
                                seq.source.review_at(s.pts)
                                for s in p.frames
                                if key in s.players and s is not seq.frames[t]
                            )
                            self.assertEqual(hint.times, times)
                        self.assertEqual(p.focus_print(7), "0@9")

    def test_cut_is_before_the_marked_tick_including_the_last_observation(self) -> None:
        for cut in range(13):
            with self.subTest(cut=cut):
                seq = Sequence()
                seq.fragment(7, (2, 4), (2, 4))
                seq.fragment(3, (8, 10))
                seq.frames[cut].cut = True
                kept = {7, 3} if 2 < cut <= 10 else {7}
                self.assert_hints(seq, seq.proposal(7, 3), kept)

    def test_fragments_on_both_sides_of_a_direct_pair_in_any_key_order(self) -> None:
        for order in permutations((7, 3, 5)):
            for broken in (None, 3, 9):
                with self.subTest(order=order, broken=broken):
                    seq = Sequence()
                    seq.fragment(7, (0, 2))
                    seq.fragment(3, (5, 7), (5, 7))
                    seq.fragment(5, (10, 12))
                    if broken is not None:
                        seq.rows[broken][0][5] = 0
                    kept = {3} if broken is None else {7, 3, 5}
                    self.assert_hints(seq, seq.proposal(*order), kept)

    def test_the_only_direct_pair_can_come_last(self) -> None:
        seq = split((), (8, 12))
        self.assert_hints(seq, seq.proposal(7, 3), {3})

    def test_nested_crossing_or_shared_exposures_are_not_separate_fragments(self) -> None:
        for a, b in (
            ((0, 2, 10, 12), (5, 7)),
            ((0, 2, 8), (4, 6, 12)),
            ((0, 2, 4), (4, 8, 12)),
        ):
            for primary in (7, 3):
                with self.subTest(a=a, b=b, primary=primary):
                    seq = Sequence()
                    seq.fragment(7, a, a if primary == 7 else ())
                    seq.fragment(3, b, b if primary == 3 else ())
                    self.assert_hints(seq, seq.proposal(7, 3), {7, 3})

    def test_one_valid_direct_pair_and_no_other_digit_sightings_are_required(self) -> None:
        cases = {
            "only carried": split(()),
            "one direct crop": split((0,)),
            "repeated crop": split(),
            "opposite ink": split(),
            "one joint observation": split(),
            "second direct pair": split(second=(8, 12)),
            "one rival digit": split(second=(10,)),
        }
        cases["repeated crop"].frames[4].players[7].stamp = 100
        cases["opposite ink"].frames[0].players[7].ink = True
        cases["opposite ink"].frames[4].players[7].ink = False
        cases["one joint observation"].frames[4].players[7].sweater = Color.UNKNOWN
        cases["one rival digit"].frames[10].players[3].sweater = Color.UNKNOWN
        for name, seq in cases.items():
            with self.subTest(name=name):
                self.assert_hints(seq, seq.proposal(7, 3), {7, 3})

    def test_each_proposal_box_must_have_one_exact_qualified_match(self) -> None:
        for t, key in ((0, 7), (2, 7), (10, 3), (12, 3)):
            for defect in ("absent", "one pixel", "ambiguous", "weak", "no number", "no kit"):
                with self.subTest(t=t, defect=defect):
                    seq = split()
                    mark = seq.rows[t][0]
                    if defect == "absent":
                        seq.frames[t].players[key].pano_box = None
                    elif defect == "one pixel":
                        mark[1] += 1
                    elif defect == "ambiguous":
                        seq.rows[t].append([732, *mark[1:9], Color.RED])
                    elif defect == "weak":
                        mark[8] = 1
                    elif defect == "no number":
                        mark[7] = -1
                    else:
                        mark[9] = Color.UNKNOWN
                    self.assert_hints(seq, seq.proposal(7, 3), {7, 3}, missed=t)

    def test_reciprocal_links_are_required_on_each_edge_including_endpoints(self) -> None:
        for t in range(12):
            for tick, field in ((t, 6), (t + 1, 5)):
                for value in (0, 2):
                    with self.subTest(tick=tick, field=field, value=value):
                        seq = split()
                        seq.rows[tick][0][field] = value
                        self.assert_hints(seq, seq.proposal(7, 3), {7, 3})

    def test_a_break_outside_the_observation_span_is_irrelevant(self) -> None:
        seq = Sequence()
        seq.fragment(7, (2, 4), (2, 4))
        seq.fragment(3, (8, 10))
        seq.rows[1] = []
        seq.rows[2][0][5] = 0
        seq.rows[10][0][6] = 0
        seq.rows[11][0][7] = -1
        self.assert_hints(seq, seq.proposal(7, 3), {7})

    def test_different_replay_ids_or_a_break_only_between_selected_views(self) -> None:
        seq = split()
        for row in seq.rows[8:]:
            row[0][0] = 732
        self.assert_hints(seq, seq.proposal(7, 3), {7, 3})
        for t in (1, 6, 11):
            for field, value in ((0, 732), (7, 18), (7, -1), (8, 1), (9, 0), (9, Color.RED)):
                with self.subTest(t=t, field=field, value=value):
                    seq = split()
                    seq.rows[t][0][field] = value
                    self.assert_hints(seq, seq.proposal(7, 3), {7, 3})

    def test_measured_clock_limits_are_inclusive_to_the_microsecond(self) -> None:
        for step in (99_999, 100_000, 200_000, 300_000, 300_001, 400_000):
            with self.subTest(step=step):
                seq = split()
                for s in seq.frames[6:]:
                    s.pts += step - 200_000
                    s.ms = seq.source.at(s.pts)
                kept = {7} if step in (100_000, 200_000, 300_000) else {7, 3}
                self.assert_hints(seq, seq.proposal(7, 3), kept)

    def test_a_competing_zero_can_veto_the_path_even_outside_selected_views(self) -> None:
        for t in (0, 2, 6, 10, 12):
            for number, color, veto in (
                (0, Color.BLUE, True),
                (0, Color.UNKNOWN, True),
                (0, Color.RED, False),
                (18, Color.BLUE, False),
            ):
                with self.subTest(t=t, number=number, color=color):
                    seq = split()
                    seq.rows[t].append([812, 1500, 720, 72, 192, 0, 0, number, 2, color])
                    self.assert_hints(seq, seq.proposal(7, 3), {7, 3} if veto else {7})

    def test_two_zeros_in_different_kits_have_independent_paths(self) -> None:
        for broken in (False, True):
            with self.subTest(broken=broken):
                seq = split()
                seq.fragment(11, (0, 2, 4), red=True)
                seq.fragment(13, (8, 10, 12), (8, 12), red=True)
                for t, row in enumerate(seq.rows):
                    row.append([812, 1500 + 12 * t, 720, 72, 192, *row[0][5:9], Color.RED])
                if broken:
                    seq.rows[6][1][6] = 0
                p = seq.proposal(11, 3, 7, 13)
                seq.apply(p)
                expected = {7: ("0", Color.BLUE), 13: ("0", Color.RED)}
                if broken:
                    expected[11] = ("0", Color.RED)
                self.assertEqual({k: (h.number, h.color) for k, h in p.hints.items()}, expected)
                self.assertEqual([p.focus_print(k) for k in p.keys], [None, None, "0@9", "0@4"])

    def test_other_cameras_cannot_fill_a_break_or_invalidate_a_good_path(self) -> None:
        broken, intact = split(), split()
        broken.rows[6] = []
        intact.source.index = 1
        ctx = Context()
        broken.record(ctx)
        intact.record(ctx)
        a, b = broken.proposal(3, 7), intact.proposal(3, 7)
        ctx.apply([intact.source, broken.source], [a, b])
        self.assertEqual(set(a.hints), {7, 3})
        self.assertEqual(set(b.hints), {7})

    def test_only_an_enabled_session_may_remove_carried_hints(self) -> None:
        seq = split()
        seq.source.review_sweaters = False
        self.assert_hints(seq, seq.proposal(7, 3), {7, 3})
        for tracking, checks_enabled in ((False, True), (True, False), (False, False)):
            with self.subTest(tracking=tracking, checks=checks_enabled):
                seq = split()
                seq.source.replay_tracking = tracking
                seq.source.check_prints = checks_enabled
                self.assert_hints(seq, seq.proposal(7, 3), set())
