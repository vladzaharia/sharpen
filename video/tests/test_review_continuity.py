"""Synthetic review windows with reused numbers and independent replay observations."""

from __future__ import annotations

import unittest
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch

from vision.continuity import Context, conflicts
from vision.detection import Player
from vision.media import Record, Source
from vision.sweater import Color
from vision.tracking import Sample
from vision.windows import Proposal, propose
from vision.shape import Shape


def _source(index: int = 0, *, session: bool = True) -> Source:
    src = Source(
        index,
        Path("unused"),
        "rink",
        123,
        3000,
        1280,
        640,
        Fraction(1, 1000),
        30,
        0,
        origin=9000,
        panorama=Shape((3840, 1920)),
        replay_tracking=True,
        review_sweaters=session,
        review_prints=True,
        check_prints=True,
    )
    src.restrict(0.123456, 4)
    return src


def _window(src: Source) -> list[Sample]:
    frames = []
    for t in range(11):
        pts = src.origin + 200 * t
        frames.append(Sample(pts, src.at(pts), {}, {}, [], bytes([t]), False))
    return frames


def _add(
    frames: list[Sample],
    key: int,
    number: str = "0",
    color: int = Color.BLUE,
    *,
    side: str | None = None,
    seen: range = range(11),
    reads: range = range(11),
    stationary: bool = False,
) -> None:
    step = 0 if stationary else 4 if key == 1 else 2
    for t in seen:
        x = 60 * key + step * t
        frames[t].players[key] = Player(
            (x, 240, 24, 64),
            (105, 143, 102),
            side,
            number if t in reads else None,
            160,
            pano_box=(3 * x, 720, 72, 192),
            sweater=color if t in reads else Color.UNKNOWN,
            stamp=100 * key + t if t in reads else None,
        )
        frames[t].movement[key] = step / 64


def _proposal(src: Source, frames: list[Sample]) -> Proposal:
    result = propose(src, frames, frames[-1].pts + 200)
    assert result is not None
    return result


def _mark(frame: Sample, number: int = 0, color: int = Color.BLUE) -> list[int]:
    box = frame.players[1].pano_box
    assert box is not None
    return [71, *box, 1, 1, number, 2, color]


class ReviewContinuity(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def assert_withheld(self, track: Record) -> None:
        self.assertTrue(track["observations"])
        self.assertIsNone(track["number"])
        self.assertEqual(track["numberEvidence"], [])
        self.assertNotIn("sweater", track)
        self.assertNotIn("sweaterEvidence", track)
        self.assertNotIn("visual", track)

    def test_same_kit_duplicate_before_activity_filter_and_sixteen_track_limit(self) -> None:
        for stationary in (False, True):
            with self.subTest(stationary=stationary):
                src = _source()
                frames = _window(src)
                _add(frames, 1)
                for k in range(2, 17):
                    _add(frames, k, str(k))
                _add(frames, 17, stationary=stationary)
                item = _proposal(src, frames)
                self.assertEqual(item.keys, list(range(1, 17)))
                self.assertEqual(item.refused, {1, 17})
                self.assertEqual(src.disputed, {("0", Color.BLUE)})
                self.assertIsNone(item.focus_print(1))
                ctx = Context()
                for frame in frames:
                    ctx.add(src.index, src.observed_at(frame.pts), [_mark(frame)])
                ctx.apply([src], [item])
                tracks = item.evidence(None, True)
                self.assertEqual(len(tracks), 16)
                self.assert_withheld(tracks[0])
                self.assertEqual(tracks[1]["number"], "2")

    def test_distinguish_overlap_of_bodies_from_overlap_of_digit_reads(self) -> None:
        for color in (Color.BLUE, Color.RED):
            for overlap in (False, True):
                with self.subTest(color=color, overlap=overlap):
                    src = _source()
                    frames = _window(src)
                    _add(frames, 1, seen=range(6), reads=range(3))
                    _add(
                        frames,
                        2,
                        color=color,
                        seen=range(5 if overlap else 6, 11),
                        reads=range(8, 11),
                    )
                    duplicate = overlap and color == Color.BLUE
                    self.assertEqual(conflicts(src, frames), {1, 2} if duplicate else set())
                    self.assertEqual(src.disputed, {("0", color)} if duplicate else set())

    def test_two_measured_sweaters_keep_their_own_zero(self) -> None:
        src = _source()
        frames = _window(src)
        _add(frames, 1, color=Color.RED)
        _add(frames, 2, color=Color.BLUE)
        item = _proposal(src, frames)
        self.assertFalse(item.refused)
        self.assertFalse(src.disputed)
        self.assertEqual([item.focus_print(k) for k in item.keys], ["0@4", "0@9"])
        for track, color in zip(
            item.evidence(None, True), (Color.RED, Color.BLUE), strict=True
        ):
            self.assertEqual((track["number"], track["sweater"]), ("0", color))
            self.assertEqual(track["sweaterEvidence"], track["numberEvidence"])
            self.assertIsNone(track["side"])

    def test_a_fractional_exposure_cannot_round_up_to_a_second_independent_read(self) -> None:
        for us in (399_999, 400_000):
            with self.subTest(elapsed=us):
                src = _source()
                src.time_base = Fraction(1, 1_000_000)
                frames = _window(src)
                for i, frame in enumerate(frames):
                    frame.pts = src.origin + (us if i == 2 else i * 200_000)
                    frame.ms = src.at(frame.pts)
                _add(frames, 1, reads=range(3))
                item = Proposal(
                    src, src.origin + 2_200_000, frames[5], frames, [1], 1.0, b"s", "test"
                )
                self.assertEqual(item.focus_print(1), "0@9" if us == 400_000 else None)
                # The number can still be visible after the color becomes uncertain.
                frames[3].players[1].number = "0"
                self.assertEqual(item.labels(1, "number")[0], "0")
                self.assertEqual(item.focus_print(1), "0@9" if us == 400_000 else None)
                _add(frames, 2)
                self.assertEqual(conflicts(src, frames), {1, 2})
                self.assertEqual(bool(src.disputed), us == 400_000)

    def test_weak_competitor_vetoes_only_the_window(self) -> None:
        for case in ("single", "too close", "frozen", "unknown", "changed", "unpaired"):
            with self.subTest(case=case):
                src = _source()
                frames = _window(src)
                _add(frames, 1)
                _add(frames, 2, reads=range(9, 10) if case == "single" else range(3))
                rival = [s.players[2] for s in frames]
                if case == "too close":
                    rival[2].number = None
                if case == "frozen":
                    for player in rival[:3]:
                        player.stamp = 0
                if case == "unknown":
                    for player in rival[:3]:
                        player.sweater = Color.UNKNOWN
                if case == "changed":
                    rival[1].sweater = Color.RED
                if case == "unpaired":
                    rival[1].sweater = rival[2].sweater = Color.UNKNOWN
                    rival[4].sweater = Color.BLUE
                item = _proposal(src, frames)
                self.assertEqual(item.refused, {1, 2})
                self.assertFalse(src.disputed)
                for track in item.evidence(None, True):
                    self.assert_withheld(track)

    def test_a_reused_crop_or_opposite_ink_cannot_extend_a_veto_to_other_cameras(self) -> None:
        # Independent crops A and B initially arrive only 200 ms apart.
        # Repeating A late cannot put the two first sightings 400 ms apart.
        for stamps, inks, confirmed in (
            ((1, 2, 1, 1), (True,) * 4, False),
            ((1, 2, 1, 3), (True,) * 4, True),
            ((1, None, 2), (False, None, True), False),
            ((1, None, 2), (False, None, False), True),
        ):
            with self.subTest(stamps=stamps, inks=inks):
                src = _source()
                frames = _window(src)
                _add(frames, 1, "18")
                _add(frames, 2, "18", reads=range(len(stamps)))
                for frame, stamp, ink in zip(frames, stamps, inks):
                    rival = frame.players[2]
                    rival.stamp, rival.ink = stamp, ink
                    if stamp is None:
                        rival.number, rival.sweater = None, Color.UNKNOWN
                item = _proposal(src, frames)
                self.assertEqual(item.refused, {1, 2})
                self.assertEqual(src.disputed, {("18", Color.BLUE)} if confirmed else set())

    def test_competitive_prints_use_measured_side_instead_of_sweater(self) -> None:
        for side, other, lane in (("home", "away", -1), ("away", "home", -2)):
            for rival in (side, other, None):
                with self.subTest(side=side, rival=rival):
                    src = _source(session=False)
                    frames = _window(src)
                    _add(frames, 1, side=side)
                    _add(
                        frames, 2, side=rival, color=Color.RED if rival == side else Color.BLUE
                    )
                    item = _proposal(src, frames)
                    self.assertEqual(src.disputed, {("0", lane)} if rival == side else set())
                    self.assertEqual(item.refused, set() if rival == other else {1, 2})
                    a, b = item.evidence(None, False)
                    self.assertEqual((a["side"], b["side"]), (side, rival))
                    if rival == other:
                        self.assertEqual((a["number"], b["number"]), ("0", "0"))
                        self.assertNotIn("sweater", a)
                        self.assertNotIn("sweater", b)
                    else:
                        self.assert_withheld(a)
                        self.assert_withheld(b)

    def test_dispute_from_short_unranked_recording_reaches_earlier_proposal(self) -> None:
        for session in (True, False):
            with self.subTest(session=session):
                first, last = (_source(i, session=session) for i in (0, 1))
                frames = _window(first)
                _add(frames, 1, side=None if session else "home")
                _add(frames, 2, color=Color.RED, side=None if session else "away")
                _add(frames, 3, "18", side=None if session else "home")
                item = _proposal(first, frames)
                self.assertIsNotNone(item.focus_print(1))
                # A different camera sees two coexisting wearers for just 400 ms.
                # It cannot produce a clip of its own.
                short = _window(last)[:3]
                for key in (4, 5):
                    _add(short, key, side=None if session else "home", seen=range(3))
                self.assertIsNone(propose(last, short, short[-1].pts + 200))
                ctx = Context()
                for frame in frames:
                    ctx.add(first.index, first.observed_at(frame.pts), [_mark(frame)])
                ctx.apply([first, last], [item])
                self.assertEqual(first.disputed, {("0", Color.BLUE if session else -1)})
                self.assertIsNone(item.focus_print(1))
                a, b, c = item.evidence(None, session)
                self.assert_withheld(a)
                self.assertEqual((b["number"], c["number"]), ("0", "18"))
                self.assertEqual(
                    b.get("sweater") if session else b["side"], Color.RED if session else "away"
                )

    def test_scouting_does_not_enable_own_recording_checks(self) -> None:
        src = _source(session=False)
        src.replay_tracking = src.review_prints = src.check_prints = False
        frames = _window(src)
        for key in (1, 2):
            _add(frames, key, side="home")
        item = _proposal(src, frames)
        self.assertFalse(item.refused)
        self.assertFalse(src.disputed)
        before = item.evidence(None, False)
        ctx = Context()
        for frame in frames:
            ctx.add(src.index, src.observed_at(frame.pts), [_mark(frame, 17)])
        ctx.apply([src], [item])
        self.assertFalse(ctx.rows)
        self.assertEqual(item.evidence(None, False), before)

    def test_exact_match_is_only_a_hint_on_the_original_exposure_clock(self) -> None:
        src = _source(3)
        frames = _window(src)
        _add(frames, 1, reads=range(0))
        item = _proposal(src, frames)
        (before,) = item.evidence(None, True)
        self.assert_withheld(before)
        ctx = Context()
        for frame in frames:
            at = src.observed_at(frame.pts)
            ctx.add(0, at, [_mark(frame, 78, Color.RED)])
            ctx.add(src.index, at + 0.000001, [_mark(frame, 23)])
            near = _mark(frame, 88)
            near[1] += 1
            ctx.add(src.index, at, [near, _mark(frame)])
        ctx.apply([src], [item])
        self.assertFalse(ctx.rows)
        self.assertIsNone(item.focus_print(1))
        (after,) = item.evidence(None, True)
        self.assertEqual(
            after.pop("visual"),
            {
                "number": "0",
                "sweater": Color.BLUE,
                "at": [src.observed_at(frame.pts) for frame in item.frames],
            },
        )
        self.assertEqual(after, before)
        self.assertTrue(all(f.players[1].number is None for f in frames))

    def test_one_exact_match_cannot_borrow_a_second(self) -> None:
        src = _source()
        frames = _window(src)
        _add(frames, 1, reads=range(0))
        start, early, later = frames[:3]
        mark = _mark(later)
        at = src.observed_at(later.pts)
        weak = mark.copy()
        weak[8] = 1
        cases = [
            ("exact", src.index, at, [mark]),
            ("wrong camera", src.index + 1, at, [mark]),
            ("one microsecond", src.index, at - 0.000001, [mark]),
            ("too early", src.index, src.observed_at(early.pts), [_mark(early)]),
            ("ambiguous", src.index, at, [mark, [72, *mark[1:]]]),
            ("legacy", src.index, at, [mark[:5]]),
            ("weak", src.index, at, [weak]),
            ("no digits", src.index, at, [_mark(later, -1)]),
            ("no sweater", src.index, at, [_mark(later, 0, Color.UNKNOWN)]),
        ]
        for i in range(1, 5):
            shifted = mark.copy()
            shifted[i] += 1
            cases.append((f"box coordinate {i}", src.index, at, [shifted]))
        for case, index, when, marks in cases:
            with self.subTest(case=case):
                item = _proposal(src, frames)
                ctx = Context()
                ctx.add(src.index, src.observed_at(start.pts), [_mark(start)])
                ctx.add(index, when, marks)
                ctx.apply([src], [item])
                (track,) = item.evidence(None, True)
                if case == "exact":
                    self.assertEqual(track["visual"]["at"], [0.123456, 0.523456])
                else:
                    self.assert_withheld(track)

    def test_replay_path_or_print_switch_vetoes_agreeing_endpoints(self) -> None:
        for case in ("new path", "unreadable new path", "number", "color"):
            with self.subTest(case=case):
                src = _source()
                frames = _window(src)
                _add(frames, 1)
                item = _proposal(src, frames)
                ctx = Context()
                for frame in frames:
                    mark = _mark(frame)
                    if frame is item.anchor:
                        if case == "number":
                            mark[7] = 10
                        elif case == "color":
                            mark[9] = Color.RED
                        else:
                            mark[0] += 1
                            if case == "unreadable new path":
                                mark[7:] = [-1, 1, 0]
                    ctx.add(src.index, src.observed_at(frame.pts), [mark])
                ctx.apply([src], [item])
                self.assertIn(1, item.refused)
                self.assertIsNone(item.focus_print(1))
                self.assert_withheld(item.evidence(None, True)[0])

    def test_disagreement_on_different_frames_of_the_same_track(self) -> None:
        # The replay only has a readable print late. Direct readings are
        # independently clear early, but never on those same exposures.
        for number, color in ((0, Color.BLUE), (18, Color.RED), (18, Color.BLUE)):
            with self.subTest(number=number, color=color):
                src = _source()
                frames = _window(src)
                _add(frames, 1, "18", reads=range(4))
                item = _proposal(src, frames)
                self.assertEqual(item.focus_print(1), "18@9")
                ctx = Context()
                for t, frame in enumerate(frames):
                    mark = _mark(frame, number, color) if t >= 6 else _mark(frame, -1, 0)
                    ctx.add(src.index, src.observed_at(frame.pts), [mark])
                ctx.apply([src], [item])
                (track,) = item.evidence(None, True)
                if number == 18 and color == Color.BLUE:
                    self.assertEqual(track["number"], "18")
                    self.assertTrue(
                        set(track["numberEvidence"]).isdisjoint(track["visual"]["at"])
                    )
                else:
                    self.assert_withheld(track)
                    self.assertIsNone(item.focus_print(1))
