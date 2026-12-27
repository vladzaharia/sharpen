"""A film that starts inside a block: new pictures up to a key picture, then copies."""

from __future__ import annotations

import io
import tempfile
import unittest
from itertools import pairwise
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
from livebarn import Block
from processor import media
from reviewer.contract import Record
from test_master import ffmpeg, hashes, recording
from vision.media import MAX_BYTES

NTSC = "30000/1001"
FRAMES = 180


def drawn(path: Path, rate: str, key: int, b_frames: int, *extra: str) -> Path:
    # Sound starts apart from the pictures, as in the cameras' films.
    ffmpeg(
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"testsrc2=s=320x160:r={rate}",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=8000:cl=mono",
        "-shortest",
        "-frames:v",
        str(FRAMES),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-threads:v",
        "1",
        "-g",
        str(key),
        "-keyint_min",
        str(key),
        "-sc_threshold",
        "0",
        "-bf",
        str(b_frames),
        *extra,
        "-output_ts_offset",
        "1.25",
        str(path),
    )
    return path


def pictures(path: Path, *seek: str) -> np.ndarray:
    data = ffmpeg(
        *seek,
        "-i",
        str(path),
        "-map",
        "0:v:0",
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "pipe:1",
    )
    return np.frombuffer(data, np.uint8).reshape(-1, 160, 320).astype(np.int16)


def times(path: Path) -> list[int]:
    """When a reader is shown each picture, from the first one, in the file's ticks."""
    rows = media._local(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "frame=pts:frame_side_data=",
            "-of",
            "csv=p=0",
            str(path),
        ],
        20,
    ).split()
    stamps = [int(row.rstrip(b",")) for row in rows]
    return [stamp - stamps[0] for stamp in stamps]


class JoinedHeadTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.source = self.root / "source.mp4"
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))

    def cut(self, film: Path, start: int, end: int) -> tuple[Path, Record, list[bool], int]:
        """Cut a copy of the film. The join's answers and the estimate of new pictures."""
        self.source.write_bytes(film.read_bytes())
        target = Path(tempfile.mkdtemp(dir=self.root)) / "master.mp4"
        item = recording(self.source, Block(0, 60_000, start, end))
        answers: list[bool] = []
        real = media._join_head

        def join(*args: object) -> bool:
            answers.append(real(*args))
            return answers[-1]

        estimate = media._encoded_ms(item, False)
        with patch.object(media, "_join_head", join):
            result = media._trim(item, target, 0, MAX_BYTES)
        # Nothing of the pieces stays behind.
        self.assertEqual(list(target.parent.iterdir()), [target])
        return target, result, answers, estimate

    def whole(self, film: Path, start: int, end: int) -> tuple[Path, Record]:
        with patch.object(media, "_join_head", return_value=False):
            target, result, _, _ = self.cut(film, start, end)
        return target, result

    def check(self, film: Path, start: int, end: int, first: int, head: int, copied: int) -> None:
        """`first` is the source picture that starts the cut, `head` the new ones."""
        target, result, answers, _ = self.cut(film, start, end)
        self.assertEqual(answers, [True])
        other, before = self.whole(film, start, end)
        self.assertEqual(result["offset"], before["offset"])
        self.assertEqual(times(target), times(other))
        count = len(times(target))
        original = hashes(film)
        shown = hashes(target)
        self.assertEqual(
            shown[head : head + copied], original[first + head : first + head + copied]
        )
        for i in range(head + copied, count):
            self.assertNotEqual(shown[i], original[first + i])
        # The other pictures were encoded: each one is nearest to its own original.
        source, made = pictures(film), pictures(target)
        self.assertEqual(len(made), count)
        for i in [*range(head), *range(head + copied, count)]:
            near = [j for j in (first + i - 1, first + i, first + i + 1) if 0 <= j < len(source)]
            self.assertEqual(min(near, key=lambda j: np.abs(source[j] - made[i]).mean()), first + i)

    def test_cuts_before_on_and_between_key_pictures(self) -> None:
        for rate, key, b_frames, per_second in (
            ("30", 60, 0, 30),
            ("30", 60, 2, 30),
            (NTSC, 45, 3, 30000 / 1001),
            ("60", 90, 2, 60),
        ):
            film = drawn(self.root / "film.mp4", rate, key, b_frames)
            total = int(FRAMES * 1000 / per_second)
            # On a key picture, one before it, and well inside a group.
            for first in (key, key - 1, key // 3):
                with self.subTest(rate=rate, key=key, b_frames=b_frames, first=first):
                    start = int(first * 1000 / per_second)
                    head = (key - first) % key
                    self.check(film, start, total, first, head, FRAMES - first - head)
                    estimate = self.cut(film, start, total)[3]
                    self.assertAlmostEqual(estimate, head * 1000 / per_second, delta=1)

    def test_film_with_the_full_range_of_levels_is_joined_too(self) -> None:
        # A rink camera's film says so. FFmpeg then calls its pictures yuvj420p.
        full = ("-bsf:v", "h264_metadata=video_full_range_flag=1")
        for b_frames in (0, 2):
            film = drawn(self.root / "film.mp4", "30", 60, b_frames, *full)
            with self.subTest(b_frames=b_frames):
                self.check(film, 1333, 6000, 40, 20, FRAMES - 60)
                target = self.cut(film, 1333, 6000)[0]
                show = "stream=pix_fmt,color_range:stream_side_data="
                probe = ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", show]
                said = media._local([*probe, "-of", "csv=p=0", str(target)], 20)
                self.assertEqual(said.strip(), b"yuvj420p,pc")

    def test_steps_rounded_by_a_coarse_clock_are_encoded_whole(self) -> None:
        # 59.94 pictures a second on a 90 kHz clock: steps of 1501 and 1502 ticks.
        # FFmpeg 7.1 can end such a join a tick short, so none is tried.
        film = drawn(
            self.root / "film.mp4", "60000/1001", 60, 2, "-video_track_timescale", "90000"
        )
        self.assertEqual({b - a for a, b in pairwise(times(film))}, {1501, 1502})
        real = media._encode_cut
        with patch.object(media, "_encode_cut", side_effect=real) as encode:
            _, _, answers, estimate = self.cut(film, 333, 3004)
        self.assertEqual((answers, encode.call_count, estimate), ([False], 1, 3004 - 333))

    def test_a_cut_mostly_before_its_key_picture_is_encoded_once(self) -> None:
        film = drawn(self.root / "film.mp4", "30", 120, 2)
        real = media._encode_cut
        # Ninety of the 150 pictures would be new, and a failed check would repeat them.
        with patch.object(media, "_encode_cut", side_effect=real) as encode:
            _, _, answers, estimate = self.cut(film, 1000, 6000)
        self.assertEqual((answers, encode.call_count, estimate), ([False], 1, 5000))

    def test_a_seek_into_the_copied_part_finds_the_same_picture(self) -> None:
        film = drawn(self.root / "film.mp4", "30", 45, 2)
        target = self.cut(film, 1000, 6000)[0]
        source = pictures(film)
        # Source picture 30 starts the cut. Past two later key pictures.
        for at in (15, 61, 130):
            seen = pictures(target, "-ss", f"{(at - 0.5) / 30:.6f}")[0]
            self.assertTrue(np.array_equal(seen, source[30 + at]))

    def test_cut_that_ends_among_b_pictures_gets_its_last_ones_anew(self) -> None:
        # Keys at 0 and 60, then a P picture every fourth one.
        film = drawn(self.root / "film.mp4", "30", 60, 3, "-x264-params", "b-adapt=0")
        # Picture 113 is a B picture that needs picture 116, past the cut.
        self.check(film, 1000, 3800, 30, 30, 53)

    def test_cut_that_starts_near_the_end_of_the_block(self) -> None:
        film = drawn(self.root / "film.mp4", "30", 60, 2)
        # Three new pictures, then the last group.
        self.check(film, 3900, 6000, 117, 3, 60)

    def test_films_from_the_same_camera_in_other_profiles(self) -> None:
        for extra in (["-profile:v", "main"], ["-profile:v", "baseline"], ["-level", "4.2"]):
            with self.subTest(extra=extra):
                b_frames = 0 if "baseline" in extra else 2
                film = drawn(self.root / "film.mp4", "30", 60, b_frames, *extra)
                self.check(film, 1000, 6000, 30, 30, 120)
                target = self.cut(film, 1000, 6000)[0]
                source = {"path": str(film), "angle": "rink", "offset": 0}
                probed = media.probe(0, source)
                self.assertEqual(media._coding(probed, film), media._coding(probed, target))

    def test_a_film_that_cannot_be_joined_is_encoded_whole(self) -> None:
        for name, start, extra in (
            # The last group of pictures has begun: nothing is left to copy.
            ("end", 5000, []),
            # Pictures shown before a key picture need the group before it.
            ("open", 1000, ["-x264-params", "open-gop=1:b-adapt=0"]),
            # New pictures would not be interlaced.
            ("interlaced", 1000, ["-x264-params", "interlaced=1"]),
        ):
            with self.subTest(name=name):
                film = drawn(self.root / "film.mp4", "30", 60, 3, *extra)
                target, _, answers, estimate = self.cut(film, start, 6000)
                self.assertEqual(answers, [False])
                self.assertEqual(len(times(target)), (6000 - start) * 30 // 1000)
                # Only the interlaced film shows its mismatch after encoding.
                if name != "interlaced":
                    self.assertEqual(estimate, 6000 - start)

    def test_a_picture_stored_before_its_key_picture_and_shown_after_it(self) -> None:
        # Shown 0 to 5. The key picture is 2, and 4 is stored before it.
        video = media._Video([*range(6)], [0, 1, 4, 2, 3, 5], [], [], 1, 1, True)
        self.assertEqual(video.prefix([2, 3, 4, 5], 3), 0)
        # The cut ends earlier: only what is stored in its own order is copied.
        self.assertEqual(video.prefix([2, 3, 4], 3), 2)

    def test_a_packet_of_zeros_ends_at_its_first_unit(self) -> None:
        film = Mock(wraps=io.BytesIO(bytes(4096)))
        self.assertFalse(media._starts_anew(film, 0, 4096))
        film.read.assert_called_once_with(5)

    def test_a_join_that_fails_its_check_is_thrown_away(self) -> None:
        film = drawn(self.root / "film.mp4", "30", 60, 2)
        real = media._edge_pixels
        answers = iter([True])

        def other(*args: object) -> list[bytes]:
            found = real(*args)  # type: ignore[arg-type]
            return found[::-1] if next(answers, False) else found

        with patch.object(media, "_edge_pixels", other):
            target, _, joined, _ = self.cut(film, 1000, 6000)
        self.assertEqual(joined, [False])
        self.assertEqual(times(target), times(self.whole(film, 1000, 6000)[0]))


if __name__ == "__main__":
    unittest.main()
