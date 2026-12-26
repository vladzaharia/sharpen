"""Offline routing scan. Generated pictures only, no review or network."""

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from contextlib import closing
from fractions import Fraction
from pathlib import Path
from typing import TYPE_CHECKING
from unittest.mock import patch

import cv2 as cv
import numpy as np
from test_panorama import _movie
from test_vision import make_video

if TYPE_CHECKING:
    from vision.media import Image, Record
    from vision.selection import ScreenHint

import vision
from vision.detection import Player
from vision.index import collect
from vision.media import US, Source, VisionError, decode, probe
from vision.screen import Capture, Frames, Still
from vision.tracking import Sample, scan


def _read(still: Still) -> Image:
    image = cv.imdecode(np.frombuffer(still.jpeg, dtype=np.uint8), cv.IMREAD_COLOR)
    assert image is not None
    return np.asarray(image, dtype=np.uint8)


class ScreenFramesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH=""))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.work = self.root / "work"
        self.work.mkdir()

    def frames(self, seconds: int, provider: int | None = None) -> Frames:
        return self.enterContext(closing(Frames(self.work, seconds, provider)))

    def test_one_decode_real_exposures_and_identical_legacy_results(self) -> None:
        movie = self.root / "rink.mp4"
        make_video(movie)

        def source() -> Source:
            raw = {"path": str(movie), "angle": "rink", "offset": -0.25}
            src = probe(0, raw)
            src.restrict(-0.25, 3)
            return src

        before: list[tuple[int, float, list[list[int]], bool]] = []
        after: list[tuple[int, float, list[list[int]], bool]] = []
        limits: list[str] = []
        original: list[str] = []
        with patch("vision.index.scan", wraps=scan) as legacy:
            baseline = collect(
                [source()], None, True, original, lambda *row: before.append(row)
            )
        self.assertEqual(legacy.call_args.kwargs, {})
        self.assertTrue(baseline[1])
        frames = self.frames(3)
        with (
            patch("vision.tracking.decode", wraps=decode) as decoded,
            patch("vision.screen.cv.imencode", wraps=cv.imencode) as encoded,
        ):
            result = collect(
                [source()], None, True, limits, lambda *row: after.append(row), screen=frames
            )
        self.assertEqual(decoded.call_count, 1)
        self.assertEqual(encoded.call_count, 3)
        self.assertEqual((result, limits, after), (baseline, original, before))
        self.assertEqual(frames.times(), (450_000, 1_450_000, 2_450_000))
        (window,) = frames.windows()
        self.assertTrue(window.protect)
        self.assertEqual(tuple(s.at_us for s in window.stills), frames.times())
        for n, still in enumerate(window.stills):
            self.assertEqual((still.source, still.angle), (0, "rink"))
            image = _read(still)
            self.assertEqual(image.shape, (360, 640, 3))
            # The moving red jersey starts at x=78 and advances 5 px per
            # 10 Hz native exposure. The first permitted frame is number 3.
            line = image[103].astype(np.int16)
            left = np.where(line[:, 2] - line[:, 0] > 110)[0][0]
            self.assertAlmostEqual(int(left), 78 + (7 + 10 * n) * 5, delta=2)
            self.assertNotIn(b"private-title", still.jpeg)
        self.assertEqual(list(frames.windows()), [window])
        self.assertEqual(list(self.work.iterdir()), [])

    def test_gap_omits_empty_cells_and_keeps_real_partial_edges(self) -> None:
        movie = self.root / "gap.mp4"
        make_video(movie, gap=16)
        raw = {"path": str(movie), "angle": "rink", "offset": 6.125012}
        src = probe(4, raw)
        src.restrict(6.125012, 25)
        frames = self.frames(25)
        report, _ = collect([src], None, True, [], screen=frames)
        self.assertEqual(len(report["intervals"]), 2)
        windows = list(frames.windows())
        self.assertEqual([w.index for w in windows], [0, 2, 3])
        self.assertEqual(frames.times(), (6_525_012, 7_525_012, 23_725_012, 24_525_012))
        self.assertTrue(all(w.protect for w in windows))
        self.assertEqual(tuple(s.at_us for w in windows for s in w.stills), frames.times())

    def test_fractional_origin_uses_native_cut_and_measured_microseconds(self) -> None:
        args = _movie(self.root / "ntsc.mp4", size="640:320", count=101, rate="30000/1001")
        offset = -0.033367  # The second picture rounds to 0 µs but precedes the cut.
        src = probe(7, dict(args, offset=offset), panorama=True)
        src.restrict(offset, 3)
        frames = self.frames(3)
        observed: list[int] = []
        collect(
            [src],
            None,
            True,
            [],
            lambda _i, t, _r, _c: observed.append(round(t * US)),
            screen=frames,
        )
        self.assertGreater(observed[0], 0)
        self.assertLess(observed[-1], 3 * US)
        self.assertTrue(any(t % 1000 for t in frames.times()))
        for sec, t in enumerate(frames.times()):
            closest = min(
                (p for p in observed if p // US == sec),
                key=lambda p: (abs(p - sec * US - US // 2), p),
            )
            self.assertEqual(t, closest)
        (window,) = frames.windows()
        self.assertEqual(len(window.stills), 3)
        for still in window.stills:
            self.assertEqual(_read(still).shape, (320, 640, 3))

    def test_exact_and_visual_duplicates_never_fill_missing_seconds(self) -> None:
        movie = self.root / "a.mp4"
        copy = self.root / "b.mp4"
        make_video(movie)
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-i",
                str(movie),
                "-an",
                "-c:v",
                "libx264",
                "-threads:v",
                "1",
                "-crf",
                "27",
                str(copy),
            ],
            check=True,
        )
        sources = []
        for i, (path, offset) in enumerate(((movie, 0), (movie, 8), (copy, 16))):
            src = probe(i, {"path": str(path), "angle": "rink", "offset": offset})
            src.restrict(offset, 20)
            sources.append(src)
        limits: list[str] = []
        frames = self.frames(20)
        with patch("vision.tracking.decode", wraps=decode) as decoded:
            collect(sources, None, True, limits, screen=frames)
        self.assertEqual(decoded.call_count, 2)
        self.assertEqual(limits.count("A duplicate source was excluded."), 2)
        self.assertEqual(frames.times(), (400_000, 1_400_000, 2_400_000, 3_000_000))
        (window,) = frames.windows()
        self.assertEqual({s.source for s in window.stills}, {0})

    def test_master_priority_and_center_ties_per_bin_in_both_scan_orders(self) -> None:
        inputs: list[Record] = []
        # Goalie, ordinary 2:1 rink, two marked uploads, provider Pano.
        # The second upload has an exact center picture but loses a camera tie.
        for i, (offset, count) in enumerate(((0, 120), (1, 100), (2, 80), (3.1, 58), (4, 40))):
            item = _movie(self.root / f"{i}.mp4", count=count, size="640:320", blank=True)
            inputs.append(dict(item, offset=offset, angle="goalie" if i == 0 else "rink"))
        winners = [0, 1, 2, 2, 4, 4, 4, 4, 2, 2, 1, 0]
        for reverse in (False, True):
            sources = [probe(i, raw, panorama=i >= 2) for i, raw in enumerate(inputs)]
            for src in sources:
                src.restrict(inputs[src.index]["offset"], 12)
            if reverse:
                sources.reverse()
            frames = self.frames(12, None if reverse else 4)
            collect(
                sources, None, False, [], provider_start=4 if reverse else None, screen=frames
            )
            windows = list(frames.windows())
            self.assertEqual([len(w.stills) for w in windows], [8, 4])
            self.assertTrue(all(w.protect for w in windows))
            images = [s for w in windows for s in w.stills]
            self.assertEqual([s.source for s in images], winners)
            self.assertEqual([s.angle for s in images], ["goalie", *(["rink"] * 10), "goalie"])
            self.assertEqual(frames.times(), tuple(i * US + 400_000 for i in range(12)))

    def test_only_scheduled_and_permitted_angles_reach_the_preselection_hook(self) -> None:
        item = _movie(self.root / "goalie.mp4", count=21, size="320:180", blank=True)
        item.update(offset=0, angle="goalie")
        legacy = self.frames(3)
        with patch("vision.index.scan", wraps=scan) as scanned:
            collect([probe(0, item)], None, True, [], screen=legacy)
        self.assertNotIn("screen", scanned.call_args.kwargs)
        self.assertEqual(legacy.times(), ())

        class Routing:
            def __init__(self, frames: Frames) -> None:
                self.frames = frames
                self.times: tuple[int, ...] | None = None

            def rank(self, report: Record) -> dict[int, ScreenHint]:
                self.times = self.frames.times()
                return {}

        for kind, level, allowed in (
            ("scrimmage", "own", False),
            ("game", "medium", False),
            ("game", "deep", False),
            ("game", "own", True),
            ("practice", "own", True),
        ):
            routing = Routing(self.frames(3))
            options = {"maxClips": 1, "gameSeconds": 3, "kind": kind, "level": level}
            with self.subTest(kind=kind, level=level):
                result = vision.process([item], self.work, options, screening=routing)
                self.assertEqual(
                    routing.times, (400_000, 1_400_000, 2_000_000) if allowed else ()
                )
                self.assertEqual(result, vision.process([item], self.work, options))
                self.assertEqual(list(self.work.iterdir()), [])
                if allowed:
                    (w,) = routing.frames.windows()
                    self.assertTrue(w.protect)
                    self.assertEqual(_read(w.stills[0]).shape, (180, 320, 3))
        # A search with an end leaves time to rank the whole game.
        with patch("vision.Pace", wraps=vision.Pace) as paced:
            routing = Routing(self.frames(3))
            vision.process([item], self.work, options, screening=routing, export_in=1000)
        self.assertEqual(paced.call_args.kwargs["ranked"], 3)

    def _capture(
        self,
        frames: Frames,
        event: str,
        source: int = 0,
        *,
        angle: str = "rink",
    ) -> Capture:
        src = Source(source, Path("unused"), angle, 0, 8000, 64, 96, Fraction(1, US), 5, 0)
        src.restrict(0, 8)
        capture = Capture(frames, src, (True, True))
        people = {
            i: Player((15 * i, 40, 10, 30), (80, 80, 100), None, None, 120) for i in range(4)
        }
        for tick in range(40):
            at = tick * 200_000
            # The disturbance at 3.2 s never appears in the chosen 3.4 s JPEG.
            effect = event if tick == 16 else ""
            if effect == "gap" or (event == "missing" and at // US == 3):
                continue
            players = dict(people)
            moves = dict.fromkeys(people, 0.01) if tick else {}
            if effect == "sparse":
                players.clear()
                moves.clear()
            if effect == "ambiguous":
                moves.clear()
            if effect == "motion":
                moves[0] = 0.25
            pucks = [(20.0, 30.0)] if effect == "puck" else []
            sample = Sample(at, at // 1000, players, moves, pucks, b"", effect == "cut")
            image = np.full((96, 64, 3), tick * 5, np.uint8)
            capture.add(sample, image, (2.0 if effect == "pan" else 0.0, 0.0))
        return capture

    def test_only_quiet_continuous_well_observed_cells_allow_reset(self) -> None:
        for event in (
            "",
            "motion",
            "puck",
            "sparse",
            "ambiguous",
            "cut",
            "pan",
            "gap",
            "missing",
        ):
            with self.subTest(event=event):
                frames = self.frames(8)
                capture = self._capture(frames, event)
                self.assertEqual(frames.times(), ())
                self.assertEqual(list(frames.windows()), [])
                capture.accept()
                (w,) = frames.windows()
                self.assertIs(w.protect, bool(event))
                expected = tuple(
                    i * US + 400_000 for i in range(8) if i != 3 or event != "missing"
                )
                self.assertEqual(frames.times(), expected)
                self.assertEqual(tuple(s.at_us for s in w.stills), expected)

    def test_other_angle_activity_vetoes_but_excluded_source_cannot(self) -> None:
        frames = self.frames(8)
        self._capture(frames, "", 2).accept()
        self._capture(frames, "motion", 1).discard()
        (before,) = frames.windows()
        self.assertFalse(before.protect)
        self.assertEqual({s.source for s in before.stills}, {2})
        self._capture(frames, "motion", 0, angle="goalie").accept()
        (after,) = frames.windows()
        self.assertTrue(after.protect)
        self.assertEqual(after.stills, before.stills)

    def test_eight_quiet_links_cannot_hide_a_two_skater_collision_between_stills(self) -> None:
        image = np.full((80, 240, 3), 220, np.uint8)

        def people(pair: tuple[int, ...]) -> list[Player]:
            return [
                Player((x, 28, 10, 30), (50, 60, 70), None, None, 100)
                for x in (*pair, *range(60, 220, 20))
            ]

        for collision in (False, True):
            src = Source(0, Path("unused"), "rink", 0, 8000, 240, 80, Fraction(1, 1000), 5, 0)
            src.restrict(0, 8)
            assert src.window is not None
            src.window.pts.extend(range(0, 8000, 200))
            src.end_pts = 8000
            frames = self.frames(8)
            decoded = ((t, image) for t in src.window.pts)
            players = [
                people((20,) if collision and t == 3200 else (14, 26)) for t in src.window.pts
            ]
            with (
                self.subTest(collision=collision),
                patch("vision.tracking.decode", return_value=decoded),
                patch("vision.detection.Detector.players", side_effect=players),
            ):
                collect([src], None, True, [], screen=frames)
                (window,) = frames.windows()
                self.assertIs(window.protect, collision)

    def test_pause_over_boundary_protects_both_cells_even_if_all_seconds_are_present(
        self,
    ) -> None:
        src = Source(0, Path("unused"), "rink", 0, 16000, 100, 64, Fraction(1, 1000), 5, 0)
        src.restrict(0, 16)
        frames = self.frames(16)
        capture = Capture(frames, src, (True, True))
        image = np.full((64, 100, 3), 210, np.uint8)
        players = {
            i: Player((20 * i, 15, 8, 23), (30, 40, 50), None, None, 100) for i in range(4)
        }
        for t in range(0, 16000, 200):
            if 7400 <= t < 8400:
                continue
            s = Sample(t, t, players, dict.fromkeys(players, 0.01), [], b"", t == 8400)
            capture.add(s, image, (0, 0))
        capture.accept()
        self.assertEqual(len(frames.times()), 16)
        self.assertEqual([w.protect for w in frames.windows()], [True, True])

    def test_scratch_cap_cannot_publish_a_partial_source(self) -> None:
        for seconds in (0, -1, 14401, True):
            with self.assertRaisesRegex(VisionError, "invalid_options"):
                self.frames(seconds)
        frames = self.frames(8)
        with (
            patch("vision.screen._MAX_BYTES", 1200),
            self.assertRaisesRegex(VisionError, "output_limit"),
        ):
            self._capture(frames, "").accept()
        self.assertEqual(frames.times(), ())
        self.assertEqual(list(frames.windows()), [])
