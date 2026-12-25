"""Clock and pixel checks for the two FFmpeg outputs, using one synthetic panorama."""

from __future__ import annotations

import hashlib
import subprocess
import tempfile
import unittest
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch

import numpy as np

from vision.end_motion import EndScan
from vision.media import Image, VisionError, _Clock, _EndFrames, decode, probe
from vision.shape import Shape


def _tick(n: int, hz: int) -> int:
    # At 30 Hz the 10 kHz track alternates 333 and 334 ticks. Counting
    # pictures at a constant interval would give the wrong microseconds.
    return round(n * hz / 30)


def _ends(n: int) -> tuple[Image, Image]:
    # Distinct limited-range luma patterns encode the exposure and both axes.
    y, x = np.indices((200, 320))
    left = 16 + 10 * n + x // 10 + y // 20
    right = 235 - 8 * n - x // 8 - y // 10
    return left.astype(np.uint8), right.astype(np.uint8)


class EndCropTests(unittest.TestCase):
    film: Path

    @classmethod
    def setUpClass(cls) -> None:
        cls.enterClassContext(patch("socket.socket", side_effect=AssertionError("network")))
        root = cls.enterClassContext(tempfile.TemporaryDirectory())
        cls.film = Path(root) / "rink.mp4"
        cls._encode(cls.film, 10_000)

    @staticmethod
    def _encode(path: Path, hz: int) -> None:
        # Send only rows 800..1039. Pad to native size in FFmpeg.
        bands = np.full((18, 240 * 3 // 2, 3840), 128, np.uint8)
        bands[:, 240:300, :128] = 80  # Tint an edge to catch lost chroma at 5 Hz.
        for n, band in enumerate(bands):
            left, right = _ends(n)
            band[16:216, 496:816] = left
            band[2:202, 3068:3388] = right
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-f",
                "rawvideo",
                "-video_size",
                "3840x240",
                "-pix_fmt",
                "yuv420p",
                "-framerate",
                "30",
                "-i",
                "pipe:0",
                "-vf",
                "pad=3840:1920:0:800",
                "-c:v",
                "libx264",
                "-threads:v",
                "1",
                "-preset",
                "ultrafast",
                "-qp",
                "0",
                "-output_ts_offset",
                "1.25",
                "-video_track_timescale",
                str(hz),
                str(path),
            ],
            input=bands.tobytes(),
            check=True,
        )

    def check_window(
        self, offset: float, frames: range, *, skip: bool = False, hz: int = 10_000
    ) -> None:
        path = self.film
        if hz != 10_000:
            path = path.with_name(f"clock-{hz}.mp4")
            self._encode(path, hz)
        attached = EndScan()
        delivered: list[tuple[int, Image]] = []

        def capture(scan: EndScan, at_us: int, crops: Image) -> None:
            self.assertIs(scan, attached)
            self.assertIs(type(at_us), int)
            delivered.append((at_us, crops.copy()))

        def sample(scan: EndScan | None) -> list[tuple[int, bytes]]:
            raw = {"angle": "rink", "offset": offset, "path": str(path)}
            src = probe(0, raw, panorama=True)
            self.assertEqual(src.time_base, Fraction(1, hz))
            self.assertEqual((src.panorama, src.fps), (Shape((3840, 1920)), 30))
            src.restrict(offset, 1)
            src.skip_opening_frame = skip
            src.end_scan = scan
            selected = []
            for pts, image in decode(src):
                self.assertEqual(image.shape, (1920, 3840, 3))
                # Recover the original ordinal from the neutral left corner in BGR.
                label = round(int(image[816, 496, 0]) * 219 / 255 / 10)
                self.assertEqual(pts, src.origin + _tick(label, hz))
                selected.append((pts, hashlib.sha256(image.data).digest()))
            self.assertEqual(src.origin * src.time_base, 1.25)
            self.assertEqual(
                [pts for pts, _ in selected],
                [src.origin + _tick(n, hz) for n in frames[::6]],
            )
            return selected

        with patch.object(EndScan, "push", capture):
            ordinary = sample(None)
            self.assertFalse(delivered)
            self.assertEqual(sample(attached), ordinary)

        self.assertEqual(
            [at for at, _ in delivered],
            [round(offset * 1_000_000) + round(_tick(n, hz) * 1_000_000 / hz) for n in frames],
        )
        for n, (_, crops) in zip(frames, delivered, strict=True):
            with self.subTest(frame=n):
                left, right = _ends(n)
                expected = np.hstack((left, right[:, ::-1]))
                np.testing.assert_array_equal(crops, expected, strict=True)

    def _begin(self, *, skip: bool = False) -> _Clock:
        src = probe(0, {"path": str(self.film), "angle": "rink", "offset": 0}, panorama=True)
        src.restrict(0, 1)
        src.end_scan = EndScan()
        src.skip_opening_frame = skip
        clock = _Clock(src)
        clock.feed(b"[showinfo@clock @ 0x34] n: 0 pts: 12500")
        clock.feed(b"[showinfo@clock @ 0x34] n: 1 pts: 12833")
        return clock

    def test_crops_reject_changed_clock_duplicate_and_missing_picture(self) -> None:
        for skip, n, pts in [(False, 0, 1), (False, 1, 333), (True, 0, 0), (True, 0, 334)]:
            with self.subTest(skip=skip, n=n, pts=pts):
                clock = self._begin(skip=skip)
                with self.assertRaisesRegex(VisionError, "invalid_timestamps"):
                    clock.feed(f"[showinfo@ends @ 0x37] n: {n} pts: {pts}".encode())
        clock = self._begin()
        clock.feed(b"[showinfo@ends @ 0x37] n: 0 pts: 0")
        with self.assertRaisesRegex(VisionError, "invalid_timestamps"):
            clock.feed(b"[showinfo@ends @ 0x37] n: 0 pts: 0")
        clock.feed(b"[showinfo@ends @ 0x37] n: 1 pts: 333")
        with self.assertRaisesRegex(VisionError, "invalid_timestamps"):
            clock.feed(b"[showinfo@ends @ 0x37] n: 2 pts: 667")

    def test_crops_wait_for_their_own_timestamp_and_reject_partial_output(self) -> None:
        clock = self._begin(skip=True)
        ends = _EndFrames(clock)
        picture = bytes(640 * 200)
        with patch.object(EndScan, "push") as push:
            ends.feed(picture[:48000])
            ends.feed(picture[48000:])
            clock.read(b"[showinfo@ends @ 0x37] n: 0 pts: 33")
            ends.feed(b"")
            push.assert_not_called()
            clock.read(b"3\n")
            ends.feed(b"")
            push.assert_called_once()
            self.assertEqual(push.call_args.args[0], 33300)
            ends.finish()
        for data in [b"", picture[:-1], picture + b"x"]:
            with self.subTest(size=len(data)):
                ends = _EndFrames(clock)
                ends.feed(data)
                with self.assertRaisesRegex(VisionError, "decode_failed"):
                    ends.finish()
        with self.assertRaisesRegex(VisionError, "decode_limit"):
            _EndFrames(self._begin()).feed(picture * 4)

    def test_sub_microsecond_native_clock_survives_side_by_side_output(self) -> None:
        self.check_window(0, range(1, 18), skip=True, hz=10_000_000)

    def test_negative_offset_excludes_even_one_microsecond_of_preroll(self) -> None:
        self.check_window(-0.100001, range(4, 18))

    def test_exclusive_stop_omits_the_next_scan_and_its_crops(self) -> None:
        self.check_window(0.6, range(12))

    def test_repeated_opening_drops_frame_zero_without_retiming(self) -> None:
        self.check_window(0, range(1, 18), skip=True)
