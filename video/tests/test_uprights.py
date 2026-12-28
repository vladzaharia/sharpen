"""Synthetic native panoramas with identical proposals on bare and occupied goals."""

from __future__ import annotations

import unittest
from dataclasses import replace
from unittest.mock import patch

import cv2 as cv
import numpy as np
from test_goal_frame import _frame

from vision.detection import Player
from vision.goal_frame import END_CROPS
from vision.media import Image
from vision.panorama import project
from vision.uprights import Uprights

# Near and far ice contacts in the projection drawn by _frame().
_POSTS = ((117, 135), (177, 111))
_HISTORY = (0, 2200, 4600)


def _proposal(end: int, x: int, y: int, width: int = 40) -> Player:
    """A single anonymous box enclosing the leaning tube and any nearby skater."""
    u, v = END_CROPS[end]
    center = 320 - x if end else x
    native = (u + center - width // 2, v + y - 60, width, 62)
    small = project(native, (3840, 1920), (1280, 640))
    return Player(small, (95, 95, 95), None, None, 100, native)


def _posts(end: int) -> list[Player]:
    # Center tighter boxes halfway along the 15 px lean of each post.
    return [_proposal(end, x - 7, y, 28) for x, y in _POSTS]


def _skater(x: int, y: int) -> Image:
    """Draw a helmet, jersey, pants and two legs in front of the goal."""
    crop = _frame()
    cv.circle(crop, (x - 8, y - 54), 5, 35, -1)
    cv.line(crop, (x - 6, y - 42), (x - 1, y - 27), 95, 13)
    cv.line(crop, (x - 2, y - 29), (x + 1, y - 21), 48, 12)
    for foot in (x - 1, x + 9):
        cv.line(crop, (x + 1, y - 22), (foot, y - 4), 65, 5)
        cv.line(crop, (foot, y - 3), (foot + 1, y - 1), 38, 3)
    return crop


class UprightsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.image: Image = np.full((1920, 3840, 3), 190, np.uint8)
        self._paint(0, _frame())
        self._paint(1, _frame())

    def _paint(self, end: int, crop: Image) -> None:
        x, y = END_CROPS[end]
        self.image[y : y + 200, x : x + 320] = crop[:, ::-1, None] if end else crop[:, :, None]

    def _calibrated(self, players: list[Player]) -> Uprights:
        for end in (0, 1):
            self._paint(end, _frame())
        gate = Uprights()
        for ms in _HISTORY:
            gate.filter(self.image, [], ms)
        self.assertEqual(gate.filter(self.image, players, 7400), [])
        return gate

    def test_bare_posts_need_independent_recent_views(self) -> None:
        players = _posts(0) + _posts(1)
        gate = Uprights()
        # A burst at the start cannot stand in for three independent views.
        for ms in (0, 200, 400, 2200, 4600):
            self.assertEqual(gate.filter(self.image, players, ms), players)
        self.assertEqual(gate.filter(self.image, players, 7400), [])
        self.assertEqual(gate.filter(self.image, players, 26000), players)

    def test_without_a_time_only_the_picture_itself_is_asked(self) -> None:
        players = _posts(0) + _posts(1)
        gate = Uprights()
        self.assertEqual(gate.filter(self.image, players, None), [])
        self.assertFalse(gate.ends[0].history or gate.ends[1].history)
        self._paint(0, _skater(110, 135))  # Whoever covers a post is no post in any film.
        self.assertIn(players[0], gate.filter(self.image, players, None))

    def test_stationary_skater_cannot_be_learned_as_a_bare_post(self) -> None:
        for x, y in _POSTS:
            for end in (0, 1):
                self._paint(1 - end, _frame())
                for pose, dx in (("beside", 6), ("overlapping", 3), ("obscuring", -7)):
                    with self.subTest(end=end, contact=(x, y), pose=pose):
                        center, width = (x - 7, 28) if pose == "obscuring" else (x, 40)
                        players = [_proposal(i, center, y, width) for i in (0, 1)]
                        self._paint(end, _skater(x + dx, y))
                        gate = Uprights()
                        for ms in _HISTORY:
                            self.assertEqual(gate.filter(self.image, players, ms), players)
                        # Only the mirror-image proposal on empty ice may disappear.
                        self.assertEqual(gate.filter(self.image, players, 7400), [players[end]])

    def test_light_jersey_standing_beside_a_clear_rail(self) -> None:
        for x, y in _POSTS:
            for tone in (172, 220):
                with self.subTest(contact=(x, y), tone=tone):
                    crop = _frame()
                    cv.circle(crop, (x + 3, y - 53), 4, 48, -1)
                    cv.line(crop, (x + 3, y - 43), (x + 3, y - 25), tone, 12)
                    cv.rectangle(crop, (x - 2, y - 24), (x + 8, y - 18), 52, -1)
                    for leg in (x - 1, x + 7):
                        cv.line(crop, (leg, y - 19), (leg, y - 3), 69, 4)
                    for end in (0, 1):
                        self._paint(end, crop)
                    players = [_proposal(end, x - 5, y) for end in (0, 1)]
                    gate = Uprights()
                    for ms in (*_HISTORY, 7400, 9600, 12000):
                        self.assertEqual(gate.filter(self.image, players, ms), players)

    def test_skater_enters_the_exact_box_previously_rejected(self) -> None:
        for x, y in _POSTS:
            players = [_proposal(end, x, y) for end in (0, 1)]
            gate = self._calibrated(players)
            # Cross the post, then stop alongside it for three more observations.
            for ms, dx in ((9400, -7), (11600, 3), (14200, 6)):
                with self.subTest(contact=(x, y), ms=ms):
                    for end in (0, 1):
                        self._paint(end, _skater(x + dx, y))
                    self.assertEqual(gate.filter(self.image, players, ms), players)
            for ms in (16600, 18800, 21400):
                with self.subTest(contact=(x, y), ms=ms):
                    self.assertEqual(gate.filter(self.image, players, ms), players)

    def test_missing_or_relocated_goal_invalidates_only_its_end(self) -> None:
        players = _posts(0) + _posts(1)
        missing = np.full_like(_frame(), 190)
        for end in (0, 1):
            for change, crop in (("missing", missing), ("moved", _frame(x=125))):
                with self.subTest(end=end, change=change):
                    gate = self._calibrated(players)
                    self._paint(end, crop)
                    for ms in (9600, 12000, 14600, 17200):
                        self.assertEqual(gate.filter(self.image, players, ms), _posts(end))

    def test_kit_or_number_protects_even_an_unchanged_box(self) -> None:
        players = _posts(0) + _posts(1)
        gate = self._calibrated(players)
        kits = [replace(p, side="home") for p in players]
        numbers = [replace(p, number="12") for p in players]
        self.assertEqual(gate.filter(self.image, kits, 9600), kits)
        self.assertEqual(gate.filter(self.image, numbers, 12000), numbers)
