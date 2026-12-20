"""Ambiguous jersey handoffs and counterexamples in both directions."""

from __future__ import annotations

import unittest
from dataclasses import replace
from itertools import pairwise
from unittest.mock import patch

from test_tracking_conflicts import point

from vision.paths import ContactPoint
from vision.shirt import Key, Vote
from vision.sweater import Color
from vision.visibility import Mark, screen

Route = tuple[list[Mark], dict[int, Key]]


def line(points: list[ContactPoint], n: int | None) -> Route:
    marks: list[Mark] = []
    reads: dict[int, Key] = {}
    for i, p in enumerate(points):
        if p.vote and p.vote.key[0] == n:
            reads[p.tick] = p.vote.key
        marks.append(
            Mark(
                p,
                points[i - 1] if i else None,
                points[i + 1] if i + 1 < len(points) else None,
                2 if p.strong else 1,
                (n, True) if n is not None and p.strong else None,
                p.color,
            )
        )
    return marks, reads


def visible(route: Route) -> set[int]:
    return {m.point.tick for m in route[0] if m.shirt is not None}


class JerseySeams(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def check_links(self, route: Route, breaks: set[int]) -> None:
        for a, b in pairwise(route[0]):
            cut = b.point.tick in breaks
            self.assertIs(a.following, None if cut else b.point)
            self.assertIs(b.previous, None if cut else a.point)

    def test_shared_detection_with_a_delayed_return(self) -> None:
        # The first player is on the wrong exit after two coalesced
        # samples. The second is visible again one sample earlier.
        for reverse in (True, False):
            for tall, contested, other, veto in [
                (True, True, 14, True),
                (True, True, 0, True),
                (True, True, 11, False),
                (False, True, 14, False),
                (True, False, 14, False),
            ]:
                with self.subTest(tall=tall, contested=contested, other=other):
                    pts = [point(t, 0 if t in (1, 2) else None) for t in range(14) if t != 8]
                    if tall:
                        pts[7] = replace(pts[7], box=(500, 786, 60, 156))
                    a = line(pts, 0)
                    if contested:
                        a[0][6].quality = 1
                        a[0][6].shirt = None
                    b = line(
                        [
                            point(t, None, 580, Color(other))
                            for t in range(14)
                            if t not in (6, 7)
                        ],
                        None,
                    )
                    screen([b, a] if reverse else [a, b])
                    wanted = set(range(6)) if veto else {p.tick for p in pts}
                    if contested:
                        wanted.discard(6)
                    self.assertEqual(visible(a), wanted)
                    self.check_links(a, {6, 9} if veto else set())
                    self.assertEqual(visible(b), set())

    def test_crowded_gap_needs_fresh_support_and_does_not_delete_observations(self) -> None:
        for color, new, split in [
            (14, [], True),
            (0, [11], True),
            (14, [11, 12], True),
            (11, [], False),
        ]:
            pts = [
                point(t, 95 if t in [1, 2, *new] else None)
                for t in range(16)
                if t < 6 or t >= 9
            ]
            pts[5].covered = True
            a = line(pts, 95)
            rival = line([point(t, None, 540, Color(color)) for t in range(16)], None)
            screen([a, rival])
            self.assertEqual([m.point for m in a[0]], pts)
            self.assertEqual(
                visible(a), set(range(6)) if split and len(new) < 2 else {p.tick for p in pts}
            )
            self.check_links(a, {9} if split else set())

    def test_an_independent_print_between_matching_runs_is_a_veto_only(self) -> None:
        for same, contact in [(False, True), (True, True), (False, False)]:
            pts = [point(t, 71 if t in (1, 2, 13, 14) else None) for t in range(16)]
            for t in (6, 7):
                pts[t].vote = Vote((72, True), 0.89, False, 0.95, 0.55, 0.27, 6 if same else t)
            pts[6].covered = contact
            a = line(pts, 71)
            screen([a])
            veto = contact and not same
            self.assertEqual(visible(a), {0, 1, 2, 13, 14, 15} if veto else set(range(16)))
            self.assertTrue(all(m.shirt in (None, (71, True)) for m in a[0]))
            self.check_links(a, {3, 13} if veto else set())

    def test_same_color_print_disappears_during_an_overlap(self) -> None:
        for color, same_number, score, veto in [
            (14, True, 0.99, True),
            (11, True, 0.99, False),
            (14, False, 0.99, False),
            (14, True, 0.93, False),
        ]:
            pts = [point(t, 93 if t in (1, 2, 13, 14) else None) for t in range(16)]
            pts[6].vote = Vote((92, True), 1.0, False, score, 0.54, 0.3, 1)
            pts[5].covered = True
            a = line(pts, 93)
            n = 92 if same_number else 82
            b = line([point(t, n, 565, Color(color)) for t in range(16) if t not in (5, 6)], n)
            screen([a, b])
            self.assertEqual(visible(a), {0, 1, 2, 13, 14, 15} if veto else set(range(16)))
            self.check_links(a, {3, 13} if veto else set())
            self.assertEqual(visible(b), set(range(16)) - {5, 6})

    def test_expansion_and_quick_split_needs_a_rival_on_both_sides(self) -> None:
        for both in (True, False):
            pts = [point(t, 84 if t in (11, 12) else None) for t in range(15)]
            pts[5].covered = True
            pts[6] = replace(pts[6], box=(500, 780, 88, 125))
            a = line(pts, 84)
            a[0][6].quality = 1
            a[0][6].shirt = None
            b = line(
                [point(t, None, 560 if both or t <= 5 else 720) for t in range(15) if t != 6],
                None,
            )
            screen([a, b])
            self.assertEqual(visible(a), set(range(7, 15)) if both else set(range(15)) - {6})
            self.check_links(a, {6, 7} if both else set())
