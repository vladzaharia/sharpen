"""Real FFmpeg cuts and native sweater crops from a generated moving rectangle."""

from __future__ import annotations

import tempfile
import unittest
from dataclasses import replace
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np
from test_master import ffmpeg, hashes
from test_panorama import _movie

import vision
from reviewer.frames import frames
from vision import closeups, media
from vision.detail import review_detail
from vision.detection import Player
from vision.selection import Pick
from vision.sweater import Color
from vision.tracking import Sample
from vision.windows import Proposal

# Source picture indices at 10 Hz. Only some measured skaters have a direct print.
READS = (0, 8, 12, 24, 28)


def _box(i: int) -> closeups.Box:
    return ((140 + 5 * i) * 3, 136 * 3, 32 * 3, 74 * 3)


class CloseupRenderTests(unittest.TestCase):
    source: media.Source
    stamps: list[int]

    @classmethod
    def setUpClass(cls) -> None:
        cls.enterClassContext(patch("socket.socket", side_effect=AssertionError("network")))
        root = Path(cls.enterClassContext(tempfile.TemporaryDirectory()))
        raw = _movie(root / "rink.mp4", size="1920:960", count=64)
        raw["offset"] = 0
        cls.source = media.probe(0, raw, panorama=True)
        cls.source.restrict(0, 3)
        cls.source.review_prints = cls.source.review_sweaters = True
        cls.stamps = [pts for pts, _ in media.decode(cls.source)]

    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        src = replace(self.source)
        assert src.end_pts is not None
        samples = []
        for i in range(0, 30, 4):
            x = 140 + 5 * i
            player = Player(
                (2 * x, 272, 64, 148),
                (22, 32, 182),
                None,
                "0" if i in READS else None,
                100,
                sweater=Color.RED,
                native_box=_box(i),
                stamp=i if i in READS else None,
            )
            pts = self.stamps[i // 2]
            samples.append(Sample(pts, src.at(pts), {1: player}, {}, [], bytes([i]), False))
        self.item = Proposal(src, src.end_pts, samples[3], samples, [1], 90, b"", "rink")

    def assert_picture(self, path: Path, i: int, enlarged: bool) -> None:
        image = cv.imread(str(path))
        assert image is not None
        self.assertEqual(image.shape, (720 if enlarged else 640, 1280, 3))
        # Every exposure moves ten pixels in the wide view. Check both edges
        # so even a one-picture slip in the crop alone cannot pass.
        center = 2 * (140 + 5 * i + 16)
        rows = [(320, 32)]
        if enlarged:
            rows.append((682, 37))
        for y, radius in rows:
            row = image[y].astype(np.int16)
            red = np.flatnonzero(row[:, 2] - row[:, 0] > 100)
            self.assertGreater(red.size, 0, f"Missing rectangle on row {y}")
            self.assertAlmostEqual(int(red[0]), center - radius, delta=2)
            self.assertAlmostEqual(int(red[-1]) + 1, center + radius, delta=2)
        if enlarged:
            self.assertGreater(int(image[643, center].min()), 150)
            self.assertLess(int(image[682, center + 48].max()), 20)

    def test_only_own_stills_gain_aligned_crops_without_changing_cut_or_evidence(self) -> None:
        p = self.item
        src = p.source
        self.assertGreater(src.origin, 0)
        # Insert an unsampled picture before the anchor and displace a later
        # sample. The extra picture cannot inherit the next skater's box.
        detail = review_detail(p, 1_100_000)
        assert detail is not None
        self.assertEqual(detail.omit, self.stamps[8])
        selected = (0, 4, 8, 11, 12, 20, 24, 28)
        pick = Pick(p, 90, "ranked", detail)
        clips = []
        for enabled in (False, True):
            src.review_prints = enabled
            out = self.root / ("own" if enabled else "baseline")
            out.mkdir()
            clip = vision._evidence(pick, out, None, True)
            clips.append(clip)
            self.assertIs(clip.get("closeups"), True if enabled else None)
            self.assertEqual((clip["start"], clip["at"], clip["end"]), (0, 1.2, 3))
            self.assertEqual(clip["detailAt"], 1.1)
            self.assertEqual(
                [f.at for f in frames(clip, self.root)], [i / 10 for i in selected]
            )
            folder = out / clip["id"]
            self.assertEqual(self.root / clip["path"], folder / "clip.mp4")
            self.assertEqual(
                set(folder.iterdir()),
                {folder / "clip.mp4", *(folder / f"frame-{n}.jpg" for n in range(1, 9))},
            )
            for n, (i, row) in enumerate(zip(selected, clip["frames"], strict=True), 1):
                with self.subTest(enabled=enabled, picture=i):
                    self.assertEqual((row["pts"] - src.origin) * src.time_base, Fraction(i, 10))
                    path = self.root / row["path"]
                    self.assertEqual(path, folder / f"frame-{n}.jpg")
                    self.assert_picture(path, i, enabled and i in READS)
        plain, own = clips
        self.assertEqual(own["tracks"], plain["tracks"])
        (track,) = own["tracks"]
        self.assertEqual(
            [o["at"] for o in track["observations"]], [i / 10 for i in selected if i != 11]
        )
        self.assertEqual(track["numberEvidence"], [i / 10 for i in READS])
        self.assertEqual(track["sweaterEvidence"], track["numberEvidence"])
        # Decode every frame, ignoring edit lists, including the 10 Hz pictures
        # between observations. No additional source pictures belong in the cut.
        original = hashes(self.root / plain["path"])
        self.assertEqual(len(original), 30)
        self.assertEqual(
            hashes(self.root / own["path"]),
            original,
            "Enabling native stills changed decoded clip pixels. Check FFmpeg color range.",
        )

    def test_right_half_at_a_fractional_cut_keeps_only_measured_pictures(self) -> None:
        # The opening is between 40 and 41, the stop partway through 60.
        raw = {"path": str(self.source.path), "angle": "rink", "offset": -4.05}
        src = media.probe(0, raw, panorama=True)
        src.restrict(-4.05, 2)
        src.review_prints = True
        stamps = [pts for pts, _ in media.decode(src)]
        assert src.end_pts is not None
        pts = [stamps[0], stamps[4], stamps[-1]]
        self.assertEqual([src.review_at(t) for t in pts], [0.05, 0.85, 1.85])
        layout = {pts[j]: ([_box(i)], {_box(i)}) for j, i in ((0, 41), (2, 59))}
        self.assertTrue(media.render(src, self.root, pts[0], src.end_pts, pts, layout=layout))
        for n, i in enumerate((41, 49, 59), 1):
            self.assert_picture(self.root / f"frame-{n}.jpg", i, i != 49)
        # Check the moving edge in every native picture, including the partial tail.
        band = ffmpeg(
            "-ignore_editlist",
            "1",
            "-i",
            str(self.root / "clip.mp4"),
            "-vf",
            "crop=1280:2:0:320",
            "-fps_mode",
            "passthrough",
            "-threads:v",
            "1",
            "-pix_fmt",
            "bgr24",
            "-f",
            "rawvideo",
            "pipe:1",
        )
        rows = np.frombuffer(band, np.uint8).reshape(-1, 2, 1280, 3)[:, 0].astype(np.int16)
        left = np.argmax(rows[:, :, 2] - rows[:, :, 0] > 100, axis=1)
        np.testing.assert_allclose(left, 280 + 10 * np.arange(41, 61), atol=2)

    def test_closeup_resolves_native_stripes_lost_in_the_downscaled_view(self) -> None:
        path = self.root / "stripes.mp4"
        ffmpeg(
            "-f",
            "lavfi",
            "-i",
            "color=black:s=1920x960:r=10:d=0.5,drawgrid=w=2:h=960:t=1:c=white",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-threads:v",
            "1",
            str(path),
        )
        src = media.probe(0, {"path": str(path), "angle": "rink", "offset": 0}, panorama=True)
        src.restrict(0, 1)
        src.review_prints = True
        pts = [t for t, _ in media.decode(src)]
        assert src.end_pts is not None
        # A 32 x 24 native chest patch expands threefold under column 960.
        box = (1424, 300, 32, 58)
        layout = {pts[1]: ([box], {box})}
        self.assertTrue(media.render(src, self.root, pts[0], src.end_pts, pts, layout=layout))
        image = cv.imread(str(self.root / "frame-2.jpg"), cv.IMREAD_GRAYSCALE)
        assert image is not None
        self.assertLess(int(np.ptp(image[220, 950:970])), 120)
        # Fourteen black/white pairs, ignoring the two outer pairs.
        strip = image[682, 960 - 42 : 960 + 42]
        self.assertGreater(int(np.ptp(strip)), 210)
        self.assertEqual(np.count_nonzero(np.diff(strip > 127)), 27)

    def test_other_shapes_keep_the_whole_view_and_gain_the_strip(self) -> None:
        # The listed shapes, with the size of the full view and the still.
        for size, view, high in (
            ((3840, 2160), (1138, 640), 720),
            ((4080, 1360), (1280, 427), 507),
            ((2256, 864), (1280, 490), 570),
        ):
            w, h = size
            picture = np.full((h, w, 3), 225, np.uint8)
            box = (w // 4, h // 2, h // 24, h // 9)
            x, y, bw, bh = box
            picture[y : y + bh, x : x + bw] = (22, 32, 182)
            still = closeups.compose(picture, [box], {box})
            assert still is not None
            with self.subTest(size=size):
                self.assertEqual(still.shape, (high, 1280, 3))
                left, scale = (1280 - view[0]) // 2, view[0] / w
                center = left + round((x + bw / 2) * scale)
                row = still[round((y + bh / 2) * scale)].astype(np.int16)
                red = np.flatnonzero(row[:, 2] - row[:, 0] > 100)
                self.assertAlmostEqual(int(red[0]), left + x * scale, delta=2)
                self.assertAlmostEqual(int(red[-1]) + 1, left + (x + bw) * scale, delta=2)
                # The enlarged sweater stands under its skater, below the view.
                strip = still[view[1] + 42].astype(np.int16)
                red = np.flatnonzero(strip[:, 2] - strip[:, 0] > 100)
                self.assertAlmostEqual(int(red[0] + red[-1] + 1) / 2, center, delta=2)
                self.assertGreater(red.size, bw * scale * 1.5)
            self.assertIsNone(closeups.compose(picture, [box], set()))

    def test_ambiguous_column_omits_the_strip_and_flag(self) -> None:
        p = self.item
        for sample in p.frames:
            player = sample.players[1]
            assert player.native_box is not None
            sample.players[2] = replace(
                player,
                box=(player.box[0], 64, 64, 148),
                native_box=(player.native_box[0], 96, 96, 222),
            )
        self.assertTrue(closeups.layouts(p))
        out = self.root / "ambiguous"
        out.mkdir()
        clip = vision._evidence(Pick(p, 90, "ranked"), out, None, True)
        self.assertNotIn("closeups", clip)
        for i, row in zip(range(0, 30, 4), clip["frames"], strict=True):
            self.assert_picture(self.root / row["path"], i, False)
        self.assertFalse(list(out.rglob("*.yuv")))

    def test_reject_mismatched_still_clocks_and_discard_the_export(self) -> None:
        p = self.item
        first, early, late, last = (p.frames[k] for k in (0, 2, 6, 7))
        # FFmpeg select emits in source order regardless of the expression order.
        # Pairing that stream with reordered requests would crop the wrong picture.
        for problem, samples in (
            ("reversed", [first, late, early, last]),
            ("duplicate", [first, early, early, last]),
            ("between pictures", [first, replace(early, pts=early.pts + 1), last]),
            ("exclusive end", [first, early, replace(last, pts=p.end_pts, ms=3000)]),
        ):
            with self.subTest(problem=problem):
                bad = replace(p, frames=samples, anchor=samples[1])
                out = self.root / problem
                with self.assertRaisesRegex(
                    media.VisionError, "invalid_timestamps|render_failed"
                ):
                    vision._export([Pick(bad, 90, "ranked")], out, None, True)
                self.assertEqual(list(out.iterdir()), [])

    def test_stale_layout_cannot_restore_access_or_add_an_unselected_picture(self) -> None:
        p = self.item
        layout = closeups.layouts(p)
        pts = [s.pts for s in p.frames]
        for src, selected in (
            (replace(p.source, review_prints=False), pts),
            (p.source, pts[:-1]),
        ):
            with self.subTest(granted=src.review_prints):
                with self.assertRaisesRegex(media.VisionError, "render_failed"):
                    media.render(src, self.root, pts[0], p.end_pts, selected, layout=layout)
                self.assertEqual(list(self.root.iterdir()), [])

    def test_native_intermediate_removed_even_when_jpeg_write_fails(self) -> None:
        p = self.item
        pts = [s.pts for s in p.frames]
        with (
            patch.object(cv, "imwrite", return_value=False) as write,
            self.assertRaisesRegex(media.VisionError, "render_failed"),
        ):
            media.render(
                p.source, self.root, pts[0], p.end_pts, pts, layout=closeups.layouts(p)
            )
        write.assert_called_once()
        self.assertFalse((self.root / "detail.yuv").exists())
