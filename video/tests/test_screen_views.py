"""Offline camera and exposure checks for the optional Pano screening view."""

from __future__ import annotations

from collections.abc import Iterable
from contextlib import closing
from fractions import Fraction
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import cv2 as cv
import numpy as np

from vision.media import US, Image, Source
from vision.screen import Capture, Frames, Window
from vision.screen_view import action_views
from vision.tracking import Sample
from vision.shape import Shape

_SCAN = range(0, 8 * US, 200_000)


def _rink(second: int, marked: bool = True) -> Image:
    image = np.full((640, 1280, 3), 95, np.uint8)
    image[195:520] = 240
    for i in range(4):
        x = 260 + 45 * i + 16 * (second % 8)
        image[280:320, x : x + 20] = (22, 42, 210)
    if marked:
        # Only the closest exposure to each half-second has this fixed blue line.
        image[335:347, 354:434] = (210, 60, 20)
    return image if second < 8 else image[:, ::-1].copy()


class ScreenViewTests(TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.root = Path(self.enterContext(TemporaryDirectory()))

    def frames(self, seconds: int = 8) -> Frames:
        return self.enterContext(closing(Frames(self.root, seconds)))

    def capture(
        self,
        frames: Frames,
        times: Iterable[int] = _SCAN,
        *,
        source: int = 0,
        angle: str = "rink",
        pano: bool = True,
        cut: int = -1,
        pan: tuple[float, float] = (0, 0),
    ) -> None:
        src = Source(
            source,
            Path("unused"),
            angle,
            123,
            frames.seconds * 1000,
            1280,
            640,
            Fraction(1, US),
            5,
            0,
            origin=90_000,
            panorama=Shape((3840, 1920)) if pano else None,
        )
        src.restrict(0.123456, frames.seconds)
        capture = Capture(frames, src, (False, False))
        for t in times:
            pts = src.origin + t
            sample = Sample(pts, src.at(pts), {}, {}, [], b"", t == cut)
            image = _rink(t // US, t % US == 400_000)
            capture.add(sample, image, pan if t == 3_600_000 else (0, 0))
        capture.accept()

    def geometry(self, jpeg: bytes) -> tuple[float, float, float, float]:
        self.assertTrue(jpeg.startswith(b"\xff\xd8"))
        image = cv.imdecode(np.frombuffer(jpeg, np.uint8), cv.IMREAD_COLOR)
        assert image is not None
        h, w = image.shape[:2]
        self.assertLessEqual(w, 672)
        self.assertLessEqual(h, 364)
        # Compare geometry using broad color differences despite JPEG compression.
        contrast = image[:, :, 2].astype(np.int16) - image[:, :, 0]
        _, red = np.where(contrast > 90)
        y, blue = np.where(contrast < -90)
        self.assertGreater(blue.size, 0)
        self.assertEqual(np.count_nonzero(np.diff(np.unique(red)) > 2), 3)
        return float(blue.mean()), float(y.mean()), float(red.mean()), float(np.ptp(red) + 1)

    def wide_only(self, window: Window, count: int = 8) -> None:
        self.assertEqual(len(window.stills), count)
        for still in window.stills:
            self.assertTrue(still.action is None, f"unexpected crop at {still.at_us}")
            self.assertAlmostEqual(self.geometry(still.jpeg)[3], 155 * 672 / 1280, delta=3)

    def test_mirrored_groups_keep_one_fixed_crop_and_the_exact_wide_clock(self) -> None:
        frames = self.frames(16)
        self.capture(frames, range(0, 16 * US, 200_000))
        windows = list(frames.windows())
        self.assertEqual([w.index for w in windows], [0, 1])
        self.assertEqual(frames.times(), tuple(i * US + 523_456 for i in range(16)))
        for window in windows:
            self.assertEqual(len(window.stills), 8)
            fixed = None
            for i, still in enumerate(window.stills):
                self.assertEqual(still.at_us, (8 * window.index + i) * US + 523_456)
                assert still.action is not None
                bx, _, rx, wide = self.geometry(still.jpeg)
                x, y, moving, close = self.geometry(still.action)
                self.assertAlmostEqual(wide, 155 * 672 / 1280, delta=3)
                self.assertGreater(close, wide * 1.2)
                if fixed is None:
                    fixed = x, y, close
                for actual, expected in zip((x, y, close), fixed, strict=True):
                    self.assertAlmostEqual(actual, expected, delta=2)
                # Normalize by the 155 px group span. A one-second slip moves 16 px.
                direction = 1 if window.index == 0 else -1
                expected_dx = direction * (16 * i - 56.5)
                self.assertAlmostEqual(155 * (rx - bx) / wide, expected_dx, delta=4)
                self.assertAlmostEqual(155 * (moving - x) / close, expected_dx, delta=4)

    def test_four_pictures_minimum_and_one_common_scan_size(self) -> None:
        group = [_rink(i) for i in range(4)]
        self.assertTrue(action_views(group[:3]) is None)
        views = action_views(group)
        assert views is not None
        self.assertEqual(len(views), 4)
        self.assertTrue(action_views([*group, _rink(4)[::2, ::2]]) is None)

    def test_short_final_window_never_borrows_from_the_previous_group(self) -> None:
        frames = self.frames(11)
        self.capture(frames, range(0, 11 * US, 200_000))
        full, tail = frames.windows()
        self.assertTrue(all(s.action for s in full.stills))
        self.assertEqual([s.at_us for s in tail.stills], [8_523_456, 9_523_456, 10_523_456])
        self.wide_only(tail, 3)

    def test_still_rink_or_one_burst_has_no_action_view(self) -> None:
        a, b = _rink(0), _rink(7)
        self.assertTrue(action_views([a] * 8) is None)
        self.assertTrue(action_views([a] * 4 + [b] * 4) is None)

    def test_equally_active_ends_keep_the_whole_rink(self) -> None:
        # The outermost skaters start at x=100 and x=1179.
        both = [np.roll(_rink(i), -160, axis=1) for i in range(8)]
        for image in both:
            image[:, 640:] = image[:, 639::-1]
        self.assertTrue(action_views(both) is None)

    def test_global_camera_shake_overrides_a_local_group(self) -> None:
        images = [_rink(i) for i in range(8)]
        for i, image in enumerate(images):
            image[:, np.arange(1280) % 48 < 12] = 32
            images[i] = np.roll(image, 16 * (i % 2), axis=1)
        self.assertTrue(action_views(images) is None)

    def test_flat_rink_and_goalie_keep_wide_even_at_two_to_one(self) -> None:
        for angle, pano in (("rink", False), ("goalie", True)):
            with self.subTest(angle=angle):
                frames = self.frames()
                self.capture(frames, angle=angle, pano=pano)
                (window,) = frames.windows()
                self.wide_only(window)

    def test_switch_between_two_eligible_cameras_drops_both_crops(self) -> None:
        frames = self.frames()
        self.capture(frames, _SCAN[:20], source=1)
        self.capture(frames, _SCAN[20:], source=2)
        (window,) = frames.windows()
        self.assertEqual([s.source for s in window.stills], [1] * 4 + [2] * 4)
        self.wide_only(window)

    def test_gap_at_scan_limit_and_one_microsecond_over_between_stills(self) -> None:
        for gap in (375_000, 375_001):
            with self.subTest(gap=gap):
                frames = self.frames()
                self.capture(frames, [*_SCAN[:18], _SCAN[17] + gap, *_SCAN[20:]])
                (window,) = frames.windows()
                self.assertEqual(frames.times(), tuple(i * US + 523_456 for i in range(8)))
                if gap == 375_000:
                    self.assertTrue(all(s.action for s in window.stills))
                else:
                    self.wide_only(window)

    def test_missing_second_is_never_filled_or_renumbered(self) -> None:
        frames = self.frames()
        self.capture(frames, (t for t in _SCAN if t // US != 3))
        (window,) = frames.windows()
        expected = tuple(i * US + 523_456 for i in range(8) if i != 3)
        self.assertEqual(frames.times(), expected)
        self.assertEqual(tuple(s.at_us for s in window.stills), expected)
        self.wide_only(window, 7)

    def test_unselected_cut_or_fast_pan_prevents_action_for_the_window(self) -> None:
        for cut, pan in ((3_600_000, (0, 0)), (-1, (-26, 0)), (-1, (0, 13))):
            with self.subTest(cut=cut, pan=pan):
                frames = self.frames()
                self.capture(frames, cut=cut, pan=pan)
                (window,) = frames.windows()
                self.wide_only(window)

    def test_boundary_cut_or_gap_rejects_both_groups_without_losing_stills(self) -> None:
        for cut in (8 * US, -1):
            with self.subTest(cut=cut):
                frames = self.frames(16)
                times = range(0, 16 * US, 200_000)
                self.capture(frames, (t for t in times if cut >= 0 or t != 8 * US), cut=cut)
                first, second = frames.windows()
                self.wide_only(first)
                self.wide_only(second)
