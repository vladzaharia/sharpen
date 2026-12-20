"""Synthetic measurements of two skaters sharing one detection before separating."""

from __future__ import annotations

import unittest
from dataclasses import astuple, dataclass
from itertools import permutations
from unittest.mock import patch

from vision.occlusion import repair
from vision.paths import ContactPoint, Path
from vision.prints import Track, label
from vision.replay_tracker import _marks
from vision.shirt import Vote
from vision.sweater import Color

Trace = list[ContactPoint]


def _skater(tick: int, x: int, width: int = 56) -> ContactPoint:
    return ContactPoint(
        tick,
        (x - width // 2, 800, width, 108),
        0.94,
        True,
        (0.89, 6.2, 5.5),
        (0.6, 4.2, 5.1, 0.4),
        color=Color.LIGHT_BLUE,
    )


def _side(ticks: range, direction: int) -> Trace:
    return [_skater(t, 1200 + direction * (20 * (t - 12) - 28)) for t in ticks]


def _digits(points: Trace, number: int) -> None:
    for p in points:
        p.vote = Vote((number, True), 1.0, True, 0.99, 0.5, 0.3, p.tick * 4096 + int(p.x))


@dataclass
class Scene:
    before: Trace
    lead: Trace
    shared: Trace
    after: Trace
    exit: Trace

    def tracks(self) -> list[Track]:
        # The initial tracker attached the shared observations and return
        # to the unnumbered skater who entered from the other direction.
        paths = [Path(self.before), Path(self.lead + self.shared + self.after)]
        if self.exit:
            paths.append(Path(self.exit))
        return list(label(paths))


def _scene(number: int = 0, other: int = 82) -> Scene:
    before = _side(range(13), 1)
    lead = _side(range(7, 13), -1)
    before[-1].crowded = lead[-1].crowded = True
    shared = [_skater(t, 1200, width=120) for t in range(13, 16)]
    after = _side(range(16, 30), 1)
    exit = _side(range(16, 30), -1)
    _digits(before[1:5], number)
    _digits(after[2:6], number)
    _digits(exit[2:6], other)
    return Scene(before, lead, shared, after, exit)


class OcclusionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def assertSplit(
        self,
        scene: Scene,
        *,
        joined: bool = False,
        rival: Trace | None = None,
        permute: bool = False,
    ) -> None:
        tracks = scene.tracks()
        if rival:
            tracks.extend(label([Path(rival)]))
        a, b, *others = tracks
        self.assertIsNotNone(a.key)
        self.assertEqual(a.key, b.key)
        expected = [Track(scene.lead, None, {}), *(Track([p], None, {}) for p in scene.shared)]
        if joined:
            expected.append(
                Track(scene.before + scene.after, a.key, a.reads | b.reads, a.color)
            )
        else:
            expected.extend([a, Track(scene.after, b.key, b.reads, b.color)])
        expected.extend(others)

        # ContactPoint compares by identity. Use short indices for readable
        # failures if a route changes, repeats, drops or fabricates a box.
        points = [p for t in tracks for p in t.points]
        index = {p: i for i, p in enumerate(points)}
        snapshot = [astuple(t) for t in tracks]

        def routes(group: list[Track]) -> list[tuple[int, ...]]:
            return [tuple(index[p] for p in track.points) for track in group]

        original = routes(tracks)
        wanted = routes(expected)
        for order in permutations(tracks) if permute else [tuple(tracks)]:
            inputs = list(order)
            result = repair(inputs)
            self.assertEqual(tuple(inputs), order)
            self.assertEqual(routes(tracks), original)
            self.assertEqual([astuple(t) for t in tracks], snapshot)
            self.assertCountEqual([p for t in result for p in t.points], points)
            self.assertCountEqual(routes(result), wanted)
            by_start = {t.points[0]: t for t in result}
            for target in expected:
                part = by_start[target.points[0]]
                self.assertEqual((part.key, part.reads), (target.key, target.reads))
                if target.key:
                    self.assertEqual(part.color, target.color)

            # The other exit does not name its incoming skater. Every shared
            # box stays visible as an isolated weak mark, even if the join fails.
            lead = _marks(by_start[scene.lead[0]])
            self.assertTrue(all(m.shirt is None for m in lead))
            self.assertIsNone(lead[-1].following)
            for p in scene.shared:
                (mark,) = _marks(by_start[p])
                self.assertIs(mark.point, p)
                self.assertEqual((mark.quality, mark.shirt), (1, None))
                self.assertIsNone(mark.previous)
                self.assertIsNone(mark.following)

    def test_same_kit_and_zero_on_either_route_in_every_order(self) -> None:
        for number, other in ((0, 82), (82, 0)):
            with self.subTest(number=number):
                scene = _scene(number, other)
                a, b, c = scene.tracks()
                self.assertEqual(
                    (a.key, b.key, c.key), ((number, True),) * 2 + ((other, True),)
                )
                self.assertSplit(scene, joined=True, permute=True)

    def test_unknown_first_exit_shade_needs_later_clear_matching_views(self) -> None:
        scene = _scene()
        scene.exit[0].color = Color.UNKNOWN
        self.assertSplit(scene, joined=True)
        for p in scene.exit:
            p.color = Color.UNKNOWN
        self.assertSplit(scene)

    def test_conflicting_local_shade_beats_the_majority_shade(self) -> None:
        for part in ("lead", "before", "after", "exit"):
            with self.subTest(part=part):
                scene = _scene()
                point = {
                    "lead": scene.lead[1],
                    "before": scene.before[-1],
                    "after": scene.after[0],
                    "exit": scene.exit[0],
                }[part]
                point.color = Color.RED
                self.assertTrue(all(t.color == Color.LIGHT_BLUE for t in scene.tracks()))
                self.assertSplit(scene)

    def test_matching_digits_on_the_wrong_shade_are_not_proof(self) -> None:
        for which in ("before", "after", "exit"):
            with self.subTest(which=which):
                scene = _scene()
                route = {"before": scene.before, "after": scene.after, "exit": scene.exit}[
                    which
                ]
                readings = [p for p in route if p.vote]
                for p in readings:
                    p.color = Color.UNKNOWN
                for p in readings[:2]:
                    p.color = Color.RED
                self.assertTrue(all(t.color == Color.LIGHT_BLUE for t in scene.tracks()))
                self.assertSplit(scene)

    def test_missing_or_duplicate_numbered_exit_cannot_resolve_the_occlusion(self) -> None:
        scene = _scene()
        scene.exit.clear()
        self.assertSplit(scene)
        self.assertSplit(_scene(0, 0))
        scene = _scene()
        for p in scene.exit:
            p.vote = None
        self.assertSplit(scene)

    def test_a_weak_return_or_shared_measurement_still_requires_detachment(self) -> None:
        for part in ("after", "shared", "exit"):
            with self.subTest(part=part):
                scene = _scene()
                route = {"after": scene.after, "shared": scene.shared, "exit": scene.exit}[part]
                route[0].supported = False
                self.assertSplit(scene)

    def test_late_readings_do_not_confirm_the_return_or_the_other_exit(self) -> None:
        for part in ("after", "exit"):
            with self.subTest(part=part):
                scene = _scene()
                trace = scene.after if part == "after" else scene.exit
                for p in trace:
                    p.vote = None
                trace.extend(_skater(t, int(trace[-1].x)) for t in range(30, 170))
                _digits(trace[-5:], 0 if part == "after" else 82)
                self.assertTrue(all(t.key for t in scene.tracks()))
                self.assertSplit(scene)
                # A fresh but crowded sighting cannot make those old votes clear.
                _digits(trace[3:5], 0 if part == "after" else 82)
                for p in trace[3:5]:
                    p.crowded = True
                self.assertSplit(scene)

    def test_repeated_crops_and_crowded_digits_are_not_independent_support(self) -> None:
        scene = _scene()
        for i, p in enumerate(scene.exit[2:6]):
            p.vote = scene.exit[2 + i % 2].vote
        self.assertEqual(scene.tracks()[-1].key, (82, True))
        self.assertSplit(scene)
        scene = _scene()
        for p in scene.before:
            if p.vote:
                p.crowded = True
        self.assertSplit(scene)

    def test_competing_same_number_arrivals_leave_the_shared_boxes_unlinked(self) -> None:
        scene = _scene()
        # The prints are apart while being read. Only the arrivals converge.
        end = scene.before[-1].tick
        rival = [_skater(p.tick, int(p.x) - 12 - 10 * (end - p.tick)) for p in scene.before]
        rival[-1].crowded = True
        _digits(rival[1:5], 0)
        self.assertSplit(scene, rival=rival, permute=True)

    def test_anonymous_competitors_can_veto_either_route(self) -> None:
        scene = _scene()
        for route in (scene.before, scene.after, scene.exit):
            rival = [_skater(p.tick, int(p.x) + 8) for p in route]
            self.assertSplit(scene, rival=rival)

    def test_motion_must_distinguish_the_return_even_when_digits_match(self) -> None:
        scene = _scene()
        scene.after, scene.exit = scene.exit, scene.after
        _digits(scene.after[2:6], 0)
        _digits(scene.exit[2:6], 82)
        self.assertSplit(scene)

    def test_an_extra_read_while_both_are_visible_must_not_restore_the_shared_link(
        self,
    ) -> None:
        scene = _scene()
        # The lead stays anonymous. The second exposure run is on the
        # numbered skater, while both are already visible in the shot.
        _digits(scene.before[8:10], 0)
        self.assertIn(scene.before[9].tick, scene.tracks()[0].reads)
        self.assertSplit(scene, permute=True)

    def test_replaying_the_incoming_crops_cannot_confirm_a_return(self) -> None:
        scene = _scene()
        first = [p for p in scene.before if p.vote]
        later = [p for p in scene.after if p.vote]
        for p, q in zip(first, later, strict=True):
            q.vote = p.vote
        # Both paths independently pass the initial print reader.
        # The return contributes no new exposure to the repair.
        self.assertSplit(scene)

    def test_only_the_return_has_a_print(self) -> None:
        for length in (0, 30):
            scene = _scene()
            for p in scene.before:
                p.vote = None
            scene.lead[:0] = _side(range(7 - length, 7), -1)
            repaired = repair(scene.tracks())
            by_start = {t.points[0]: t for t in repaired}
            self.assertEqual(by_start[scene.lead[0]].points, scene.lead)
            self.assertIsNone(by_start[scene.lead[0]].key)
            self.assertEqual(by_start[scene.after[0]].key, (0, True))
            for p in scene.shared:
                (mark,) = _marks(by_start[p])
                self.assertEqual((mark.quality, mark.shirt), (1, None))

    def test_anonymity_or_a_different_incoming_print_does_not_excuse_sharing(self) -> None:
        for n in (None, 99):
            scene = _scene()
            if n is None:
                for p in scene.before + scene.after:
                    p.vote = None
            else:
                _digits(scene.before[1:5], n)
            by_start = {t.points[0]: t for t in repair(scene.tracks())}
            self.assertEqual(by_start[scene.before[0]].points, scene.before)
            self.assertEqual(by_start[scene.lead[0]].points, scene.lead)
            self.assertEqual(by_start[scene.after[0]].points, scene.after)
            for p in scene.shared:
                self.assertEqual(by_start[p].points, [p])
