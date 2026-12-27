"""Replay-only Pano proposals from synthetic YOLOX outputs, with real NMS."""

from __future__ import annotations

import math
import os
import unittest
from unittest.mock import patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from test_goal_frame import _frame
from test_uprights import _posts, _skater

from vision import panorama
from vision.contacts import Contact, collect
from vision.detection import PEOPLE, Box, Detector, Found, Player, describe
from vision.goal_frame import END_CROPS
from vision.jersey import palette
from vision.media import Image
from vision.uprights import Uprights


def _output(height: int, *items: tuple[Box, float]) -> NDArray[np.float32]:
    # Zero grid and unit stride isolate the native box decode from model weights.
    raw = np.zeros((1, 110, 6), np.float32)
    scale = 640 / height
    for i, ((x, y, w, h), score) in enumerate(items):
        raw[0, i] = (
            (x + w / 2) * scale,
            (y + h / 2) * scale,
            math.log(w * scale),
            math.log(h * scale),
            score,
            1,
        )
    return raw


def _view(image: Image) -> Image:
    return np.asarray(
        cv.resize(image, (1280, 640), interpolation=cv.INTER_AREA), dtype=np.uint8
    )


class ContactsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH=""))
        self.detector = Detector()
        self.net = self.enterContext(patch.object(self.detector, "net"))
        self.detector.grid = np.zeros((110, 2), np.int64)
        self.detector.strides = np.ones((110, 1), np.int64)

    def test_one_forward_per_tile_keeps_the_surer_box_at_a_seam_and_its_thresholds(self) -> None:
        native: Image = np.full((1920, 3840, 3), 225, np.uint8)
        native[:720] = 36
        shirt = native[815:985, 1267:1363]
        shirt[:90] = (78, 38, 18)
        cv.putText(
            shirt, "37", (23, 53), cv.FONT_HERSHEY_SIMPLEX, 1.2, (236, 240, 244), 3, cv.LINE_AA
        )
        colors = palette(
            {
                "home": {"primary": "#12264e", "secondary": "#ffffff"},
                "away": {"primary": "#de2331", "secondary": "#ffffff"},
            }
        )
        view = _view(native)
        above = float(np.nextafter(np.float32(0.30), np.float32(1)))
        tiles = [
            _output(
                1440,
                ((1267, 335, 96, 170), 0.5),
                ((100, 330, 60, 120), 0.30),
                ((300, 330, 60, 120), above),
                ((500, 330, 60, 120), 0.032),
                ((700, 330, 60, 120), 0.04),
                ((702, 331, 60, 120), 0.05),
            ),
            # The same skater again, surer, from the other side of the seam.
            _output(1440, ((68, 337, 95, 171), 0.9)),
            _output(1440),
        ]
        self.net.forward.side_effect = tiles
        with patch.object(cv.dnn, "NMSBoxes", wraps=cv.dnn.NMSBoxes) as nms:
            original = panorama.players(self.detector, native, view, colors)
            self.assertEqual([call.args[2:] for call in nms.call_args_list], [(0.032, 0.50)] * 2)
        self.assertEqual(
            [p.pano_box for p in original], [(1268, 817, 95, 171), (300, 810, 60, 120)]
        )
        self.assertEqual((original[0].number, original[0].side), ("37", "home"))

        self.net.reset_mock()
        self.net.forward.side_effect = tiles
        with (
            patch.object(panorama, "describe", wraps=describe) as reads,
            patch.object(cv.dnn, "NMSBoxes", wraps=cv.dnn.NMSBoxes) as nms,
        ):
            all_boxes, reviewed, found = collect(self.detector, native, view, colors, None, 0)
        self.assertEqual(self.net.forward.call_count, 3)
        self.assertEqual([call.args[2:] for call in nms.call_args_list], [(0.032, 0.50)] * 2)
        self.assertEqual(reads.call_count, len(original))
        self.assertEqual(all_boxes, original)
        self.assertEqual(reviewed, original)
        self.assertEqual(
            found,
            [
                Contact((1268, 817, 95, 171), float(np.float32(0.9)), True, True),
                Contact((300, 810, 60, 120), above, True, True),
                Contact((100, 810, 60, 120), float(np.float32(0.30)), True, False),
                Contact((702, 811, 60, 120), float(np.float32(0.05)), True, False),
            ],
        )

    def test_the_finder_says_box_score_and_kind(self) -> None:
        self.net.forward.return_value = _output(
            1440, ((100, 330, 60, 120), 0.25), ((300, 330, 60, 120), 0.5)
        )
        native: Image = np.full((1440, 1440, 3), 225, np.uint8)
        self.assertEqual(
            self.detector.find(native, 0.125),
            [
                ((300, 330, 60, 120), 0.5, "person", False, ()),
                ((100, 330, 60, 120), 0.25, "person", False, ()),
            ],
        )
        self.assertEqual([one.score for one in self.detector.find(native, 0.375)], [0.5])

    def test_weak_skate_support_only_supplies_a_link_and_no_ice_abstains(self) -> None:
        native: Image = np.full((1920, 3840, 3), 225, np.uint8)
        native[810:1080, 600:660] = 23
        native[810:1080, 810:1110] = 23
        self.net.forward.side_effect = [
            _output(1920, ((600, 810, 60, 120), 0.75), ((900, 810, 60, 120), 0.9)),
            _output(1920),
            _output(1920),
        ]
        with patch.object(
            panorama, "describe", side_effect=AssertionError("unexpected review")
        ):
            result = collect(self.detector, native, _view(native), None, None, 0)
        self.assertEqual(result, ([], [], [Contact((600, 810, 60, 120), 0.75, False, False)]))
        native.fill(24)
        self.assertEqual(
            collect(self.detector, native, _view(native), None, None, 0), ([], [], [])
        )
        self.assertEqual(self.net.forward.call_count, 3)

    def test_geometry_scales_but_returns_native_coordinates(self) -> None:
        for width in (640, 960, 1920, 3840, 4096):
            with self.subTest(width=width):
                height = width // 2
                native: Image = np.full((height, width, 3), 215, np.uint8)
                tile = round(3 * width / 8)
                x, y = width // 8, height // 2
                w, h = math.ceil(width / 320), math.ceil(height / 48)
                self.net.forward.side_effect = [
                    _output(height),
                    _output(height),
                    _output(
                        height,
                        ((x, y, w, h), 0.125),
                        ((2 * x, y, w - 1, h), 0.25),
                        ((x, y // 2, w, h - 1), 0.25),
                        ((tile - w, y, w, h), 0.25),
                    ),
                ]
                all_boxes, reviewed, found = collect(
                    self.detector, native, _view(native), None, None, 0
                )
                self.assertEqual((all_boxes, reviewed), ([], []))
                self.assertEqual(
                    found, [Contact((width - tile + x, y, w, h), 0.125, True, False)]
                )

    def test_two_boxes_on_one_body_are_one_player_and_touching_bodies_stay_two(self) -> None:
        native: Image = np.full((1920, 3840, 3), 225, np.uint8)
        self.net.forward.side_effect = [
            _output(
                1920,
                # Two bodies that touch, one box inside another, and two bodies again.
                ((120, 600, 100, 200), 0.75),
                ((160, 600, 100, 200), 0.5),
                ((440, 600, 120, 230), 0.75),
                ((480, 650, 40, 84), 0.5),
                ((900, 600, 100, 200), 0.75),
                ((950, 600, 100, 200), 0.5),
            ),
            _output(1920),
            _output(1920),
        ]
        originals, reviewed, found = collect(
            self.detector, native, _view(native), None, None, 0
        )
        self.assertEqual(originals, reviewed)
        lefts = [p.native_box[0] for p in originals if p.native_box]
        self.assertEqual(lefts, [900, 440, 120, 950, 160])
        self.assertTrue(all(c.primary for c in found))
        self.assertEqual([c.box[0] for c in found], [120, 440, 900, 950])

    def test_a_box_that_may_hold_two_bodies_keeps_its_player_and_gives_no_number(self) -> None:
        native: Image = np.full((1920, 3840, 3), 225, np.uint8)
        native[:720] = 36
        front, beside, behind = (1267, 815, 96, 170), (1330, 815, 96, 170), (1296, 800, 96, 170)
        around = (1267, 815, 159, 170)

        def read(_image: Image, box: Box, _colors: object) -> Player:
            return Player(box, (50, 60, 70), "home", "37", 100)

        for name, left, middle, shared in (
            ("around both", (around, 0.9), [(front, 0.8), (beside, 0.7)], True),
            ("rear one surer", (behind, 0.9), [(front, 0.8)], True),
            ("one body twice", (front, 0.9), [((1269, 818, 95, 168), 0.8)], False),
        ):
            with self.subTest(name):
                (x, y, w, h), score = left
                self.net.forward.side_effect = [
                    _output(1440, ((x, y - 480, w, h), score)),
                    _output(1440, *(((x - 1200, y - 480, w, h), s) for (x, y, w, h), s in middle)),
                    _output(1440),
                ]
                with patch.object(panorama, "describe", side_effect=read):
                    _, (player,), (contact,) = collect(
                        self.detector, native, _view(native), None, None, 0
                    )
                self.assertEqual(player.native_box, left[0])
                self.assertEqual(player.number, None if shared else "37")
                self.assertEqual((player.shared, contact.shared), (shared, shared))
                self.assertTrue(contact.primary)

    def test_bounds_apply_only_to_replay_and_equal_scores_use_geometry(self) -> None:
        native: Image = np.full((1920, 3840, 3), 225, np.uint8)
        boxes = [(80 + i % 10 * 120, 470 + i // 10 * 100, 36, 80) for i in range(100)]
        raw = _output(1920, *((box, 0.5) for box in reversed(boxes)))
        self.net.forward.return_value = raw
        proposals: list[Found] = []
        self.assertEqual(
            self.detector.boxes(native[:, :1440], proposals=proposals), boxes[::-1]
        )
        self.assertEqual(len(proposals), 96)
        self.net.forward.side_effect = [raw, _output(1920), _output(1920)]
        players, reviewed, found = collect(self.detector, native, _view(native), None, None, 0)
        self.assertEqual(len(players), PEOPLE)
        self.assertEqual(players, reviewed)
        selected = {p.pano_box for p in players}
        self.assertEqual(len(found), 48)
        self.assertEqual({c.box for c in found if c.primary}, selected)
        self.assertEqual(
            [c.box for c in found[PEOPLE:]],
            sorted(b for b in boxes[4:] if b not in selected)[: 48 - PEOPLE],
        )

    def test_single_post_observation_vetoes_legacy_and_weak_proposals(self) -> None:
        native: Image = np.full((1920, 3840, 3), 190, np.uint8)
        for end, (x, y) in enumerate(END_CROPS):
            crop = _frame()
            native[y : y + 200, x : x + 320] = (crop[:, ::-1] if end else crop)[:, :, None]
        posts = Uprights()
        for ms in (0, 2200, 4600):
            posts.filter(native, [], ms)
        left, right = _posts(0)[0].pano_box, _posts(1)[0].pano_box
        assert left is not None and right is not None
        tiles = [
            _output(1920, (left, 0.75)),
            _output(1920),
            _output(1920, ((right[0] - 2400, *right[1:]), 0.125)),
        ]
        self.net.forward.side_effect = tiles
        with (
            patch.object(posts.ends[0], "observe", wraps=posts.ends[0].observe) as a,
            patch.object(posts.ends[1], "observe", wraps=posts.ends[1].observe) as b,
        ):
            players, reviewed, found = collect(
                self.detector, native, _view(native), None, posts, 7400
            )
        self.assertEqual((a.call_count, b.call_count), (1, 1))
        self.assertEqual([p.pano_box for p in players], [left])
        self.assertEqual((reviewed, found), ([], []))

        # A protected legacy box must not be vetoed again as an anonymous proposal.
        protected = _posts(0)[0]
        protected.number = "12"
        self.net.forward.side_effect = tiles
        with patch.object(panorama, "describe", return_value=protected):
            _, reviewed, found = collect(
                self.detector, native, _view(native), None, posts, 7500
            )
        self.assertEqual(reviewed, [protected])
        self.assertEqual(found, [Contact(left, 0.75, True, True)])

        x, y = END_CROPS[1]
        native[y : y + 200, x : x + 320] = _skater(117, 135)[:, ::-1, None]
        self.net.forward.side_effect = tiles
        _, reviewed, found = collect(self.detector, native, _view(native), None, posts, 7600)
        self.assertFalse(reviewed)
        self.assertEqual(found, [Contact(right, 0.125, True, False)])

    def test_no_model_keeps_silhouettes_and_has_no_extra_candidates(self) -> None:
        native: Image = np.full((320, 640, 3), 210, np.uint8)
        native[128:216, 100:140] = 36
        detector = Detector()
        original = panorama.players(detector, native, native, None)
        self.assertEqual(len(original), 1)
        self.assertEqual(
            collect(detector, native, native, None, None, 0), (original, original, [])
        )
