"""Generated projections only. No recorded images or game metadata."""

from __future__ import annotations

import unittest
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from vision.detection import Detector, Player
from vision.end_motion import EndScan
from vision.goal_frame import goal_frame, same_goal
from vision.media import Source
from vision.tracking import scan
from vision.shape import Shape


def _frame(
    x: int = 117,
    y: int = 135,
    *,
    omit: int = -1,
    lean: int = 15,
    height: int = 46,
    width: int = 60,
    rise: int = 24,
    ink: int = 60,
) -> NDArray[np.uint8]:
    image = np.full((200, 320), 190, np.uint8)
    corners = [
        (x, y),
        (x - lean, y - height),
        (x + width - lean, y - rise - height + 1),
        (x + width, y - rise),
    ]
    for i in range(3):
        if i != omit:
            cv.line(image, corners[i], corners[i + 1], ink, 2, cv.LINE_AA)
    return image


class GoalFrameTests(unittest.TestCase):
    def test_proven_posts_leave_tracking_but_keep_the_puck_mask(self) -> None:
        src = Source(0, Path("unused"), "rink", 0, 4800, 640, 320, Fraction(1, 1000), 30, 0)
        src.panorama = Shape((3840, 1920))
        src.gaps[4400] = 4300
        img = np.full((1920, 3840, 3), 190, np.uint8)
        img[816:1016, 496:816] = _frame()[:, :, None]
        post = Player((99, 149, 4, 10), (90, 90, 90), None, None, 20.0, (594, 896, 24, 56))
        skater = Player((280, 140, 15, 42), (90, 90, 90), None, None, 20.0, (1680, 840, 90, 252))
        detector = Detector()
        rows: list[list[list[int]]] = []
        for enabled in (True, False):
            src.end_scan = EndScan() if enabled else None
            rows.clear()
            frames = ((t, img) for t in range(0, 4800, 200))
            with (
                self.subTest(enabled=enabled),
                patch("vision.tracking.decode", return_value=frames),
                patch("vision.tracking.panorama.players", return_value=[post, skater]),
                patch("vision.tracking.dark_points", return_value=[]) as masked,
            ):
                samples = list(scan(src, detector, None, lambda _i, _t, r, _cut: rows.append(r)))
                self.assertEqual(len(rows), 24)
                for n, (sample, boxes) in enumerate(zip(samples, rows, strict=True)):
                    expected = [skater] if enabled and 20 <= n < 22 else [post, skater]
                    self.assertEqual(list(sample.players.values()), expected)
                    self.assertEqual([tuple(b[1:]) for b in boxes], [p.pano_box for p in expected])
                    self.assertEqual(masked.call_args_list[n].args[1], [post.box, skater.box])
                self.assertTrue(samples[22].cut)
                self.assertNotEqual(rows[-1][0][0], rows[0][0][0])

    def test_recheck_requires_both_axes_at_the_calibrated_location(self) -> None:
        for post in [(117, 135), (114, 139), (121, 134)]:
            with self.subTest(location=post):
                self.assertTrue(same_goal(_frame(*post), post))
                for hidden_post in (0, 2):
                    self.assertTrue(same_goal(_frame(*post, omit=hidden_post), post))
                self.assertFalse(same_goal(_frame(*post, omit=1), post))
                self.assertFalse(same_goal(np.full((200, 320), 190, np.uint8), post))
                for dx, dy in ((6, 0), (-5, 1), (0, 5), (2, -6)):
                    self.assertFalse(same_goal(_frame(post[0] + dx, post[1] + dy), post))

    def test_finds_contact_in_translated_read_only_views(self) -> None:
        for x, y in [(117, 135), (113, 138), (120, 131), (121, 139)]:
            with self.subTest(contact=(x, y)):
                image = _frame(x, y)
                # Uneven lighting, sensor noise and a strided crop.
                noise = np.random.default_rng(7).normal(0, 3, image.shape)
                light = np.linspace(-24, 20, image.shape[1])
                view = np.empty((200, 640), np.uint8)[:, ::2]
                view[:] = np.clip(image + light + noise, 0, 255)
                view.flags.writeable = False
                contact = goal_frame(view)
                if contact is None:
                    self.fail("Visible goal frame was rejected")
                self.assertLessEqual(abs(contact[0] - x), 1)
                self.assertLessEqual(abs(contact[1] - y), 1)
                self.assertIs(type(contact[0]), int)
                self.assertIs(type(contact[1]), int)

    def test_invalid_crops_blank_ice_and_noise(self) -> None:
        self.assertIsNone(goal_frame(_frame().T))
        self.assertIsNone(goal_frame(_frame()[:, :, None]))
        self.assertIsNone(goal_frame(_frame()[:199]))
        for value in (0, 128, 255):
            self.assertIsNone(goal_frame(np.full((200, 320), value, np.uint8)))
        noise = np.random.default_rng(47).integers(256, size=(200, 320), dtype=np.uint8)
        self.assertIsNone(goal_frame(noise))

    def test_moved_mirrored_or_incompatible_projection(self) -> None:
        for dx, dy in [(-6, 0), (6, 0), (0, -6), (0, 6), (-14, 11), (33, 18)]:
            with self.subTest(shift=(dx, dy)):
                self.assertIsNone(goal_frame(_frame(117 + dx, 135 + dy)))
        self.assertIsNone(goal_frame(_frame()[:, ::-1]))
        for image in (
            _frame(lean=0),
            _frame(lean=22),
            _frame(height=37),
            _frame(height=52),
            _frame(width=50),
            _frame(width=68),
            _frame(rise=0),
            _frame(rise=32),
        ):
            self.assertIsNone(goal_frame(image))

    def test_missing_weak_or_competing_rails(self) -> None:
        for i in range(3):
            self.assertIsNone(goal_frame(_frame(omit=i)))
        self.assertIsNone(goal_frame(_frame(ink=170)))
        self.assertIsNone(goal_frame(255 - _frame()))
        self.assertIsNone(goal_frame(np.minimum(_frame(), _frame(x=124))))
        self.assertIsNone(goal_frame(np.minimum(_frame(), _frame(y=142))))

    def test_static_boards_and_closed_sign(self) -> None:
        boards = np.full((200, 320), 185, np.uint8)
        cv.line(boards, (0, 128), (300, 8), 55, 3)
        for x in range(8, 280, 60):
            cv.line(boards, (x, 0), (x + 44, 135), 55, 2)
        self.assertIsNone(goal_frame(boards))
        panel = _frame()
        cv.line(panel, (117, 135), (177, 111), 60, 2, cv.LINE_AA)
        self.assertIsNone(goal_frame(panel))
        marked = _frame()
        cv.line(marked, (117, 135), (177, 111), 154, 1, cv.LINE_AA)
        self.assertEqual(goal_frame(marked), (117, 135))

    def test_fourth_rail_above_the_ice(self) -> None:
        # The higher rail leaves both ice contacts clear even at 9 px.
        for x, y, lift in [(117, 135, 1), (113, 138, 3)]:
            for width in (1, 3, 5, 7, 9):
                with self.subTest(contact=(x, y), lift=lift, width=width):
                    panel = _frame(x, y)
                    cv.line(panel, (x, y - lift), (x + 60, y - lift - 24), 60, width, cv.LINE_AA)
                    self.assertIsNone(goal_frame(panel))

    def test_thin_rail_with_paint_on_the_distant_flank(self) -> None:
        panel = _frame()
        cv.line(panel, (117, 143), (177, 119), 135, 3, cv.LINE_AA)
        self.assertEqual(goal_frame(panel), (117, 135))
        cv.line(panel, (117, 134), (177, 110), 95, 1, cv.LINE_AA)
        self.assertIsNone(goal_frame(panel))

    def test_ice_paint_and_interrupted_mesh_leave_the_mouth_open(self) -> None:
        for width in (1, 3, 5, 7, 9):
            with self.subTest(paint=width):
                # Paint lies under the uprights.
                ice = np.full((200, 320), 190, np.uint8)
                cv.line(ice, (117, 135), (177, 111), 154, width, cv.LINE_AA)
                marked = np.minimum(_frame(), ice)
                self.assertEqual(goal_frame(marked), (117, 135))
        mesh = _frame()
        for i in range(0, 60, 15):
            x, y = 117 + i, 134 - 2 * i // 5
            cv.line(mesh, (x, y), (x + 10, y - 4), 95, 1, cv.LINE_AA)
        self.assertEqual(goal_frame(mesh), (117, 135))

    def test_posts_must_meet_the_ice(self) -> None:
        for x, y in [(117, 135), (177, 111)]:
            image = _frame()
            cv.line(image, (x, y), (x + 5, y + 15), 60, 2, cv.LINE_AA)
            self.assertIsNone(goal_frame(image))
            image = _frame()
            image[y - 6 : y + 3, x - 4 : x + 4] = 190
            self.assertIsNone(goal_frame(image))

    def test_hidden_joints_rails_and_opening(self) -> None:
        for x, y in [
            (102, 89),
            (162, 66),
            (108, 110),
            (172, 95),
            (132, 77),
            (140, 100),
        ]:
            with self.subTest(obstruction=(x, y)):
                image = _frame()
                image[y - 9 : y + 10, x - 9 : x + 10] = 45
                self.assertIsNone(goal_frame(image))
