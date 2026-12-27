"""Offline tests of the private recording master. Only generated MP4s."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import Mock, patch

import cv2 as cv
import numpy as np
from livebarn import Block, Quote, Recording
from processor import media
from processor.contract import JobError
from processor.cut import cut
from reviewer.contract import Record
from vision.media import MAX_BYTES, decode, probe
from vision.shape import Shape


def ffmpeg(*args: str) -> bytes:
    return subprocess.check_output(
        ["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-threads", "1", *args],
        timeout=60,
    )


def sample(
    path: Path,
    rate: str = "10",
    frames: int = 40,
    *,
    size: str = "320x160",
    audio: bool = True,
    filters: str = "null",
) -> Path:
    # The video and audio tracks deliberately start at different times.
    sound = ["-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-shortest"] if audio else []
    ffmpeg(
        "-f",
        "lavfi",
        "-i",
        f"testsrc2=s={size}:r={rate}",
        *sound,
        "-vf",
        filters,
        "-fps_mode",
        "passthrough",
        "-frames:v",
        str(frames),
        "-c:v",
        "libx264",
        "-threads:v",
        "1",
        "-g",
        "120",
        "-sc_threshold",
        "0",
        "-metadata",
        "title=private-title",
        "-metadata:s:v",
        "handler_name=private-handler",
        "-output_ts_offset",
        "1.25" if audio else "0",
        str(path),
    )
    return path


def hashes(path: Path, *, copy: bool = False) -> list[bytes]:
    # Ignore edit lists to catch hidden pre-roll as well as displayed frames.
    result = ffmpeg(
        "-ignore_editlist",
        "1",
        "-i",
        str(path),
        "-map",
        "0:v:0",
        "-c:v",
        "copy" if copy else "rawvideo",
        "-fps_mode",
        "passthrough",
        "-threads:v",
        "1",
        "-f",
        "framehash",
        "pipe:1",
    )
    return [line.rsplit(b",", 1)[-1] for line in result.splitlines() if not line.startswith(b"#")]


def recording(path: Path, block: Block) -> Recording:
    return Recording(path, block, path.stat().st_size, "synthetic", 30)


class MasterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.source = self.root / "source.mp4"
        self.target = self.root / "master.mp4"
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))

    def cut(self, start: int, end: int, size: int = 4000, limit: int = MAX_BYTES) -> Record:
        item = recording(self.source, Block(0, size, start, end))
        result = media._trim(item, self.target, start, limit)
        self.assertFalse(self.source.exists())
        self.assertEqual(set(result), {"angle", "offset", "path"})
        self.assertEqual((result["angle"], result["path"]), ("rink", str(self.target)))
        self.assertLessEqual(self.target.stat().st_size, limit)
        self.assertNotIn(b"private-", self.target.read_bytes())
        metadata = json.loads(
            subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_name",
                    "-of",
                    "json",
                    str(self.target),
                ]
            )
        )
        self.assertEqual(metadata["streams"], [{"codec_name": "h264"}])
        return result

    def test_exact_whole_block_retains_original_video_packets_only(self) -> None:
        sample(self.source, "2", 4, size="3840x1920")
        compressed = hashes(self.source, copy=True)
        result = self.cut(0, 2000, size=2000)
        self.assertEqual(result["offset"], 0)
        self.assertEqual(len(compressed), 4)
        self.assertEqual(hashes(self.target, copy=True), compressed)
        self.assertEqual(probe(0, result, panorama=True).panorama, Shape((3840, 1920)))

    def test_partial_uses_first_video_exposure_even_when_audio_starts_earlier(self) -> None:
        sample(self.source, "30000/1001", 120)
        original = hashes(self.source)
        # Frame 29 is before the cut. Frame 89 ends at 3.003 seconds.
        result = self.cut(1000, 3000)
        self.assertEqual(hashes(self.target), original[30:89])
        self.assertEqual(result["offset"], 0.001)
        self.assertEqual(probe(0, result).duration_ms, 1969)

    def test_submillisecond_overhang_forbids_whole_block_copy(self) -> None:
        sample(self.source, "30000/1001", 4)
        original = hashes(self.source)
        # Native duration is 133.466... ms, rounded probe duration is just 133.
        self.cut(0, 133, size=133)
        self.assertEqual(hashes(self.target), original[:3])

    def test_edit_list_cannot_smuggle_hidden_packets_through_a_whole_block(self) -> None:
        base = sample(self.root / "base.mp4", audio=False)
        ffmpeg("-ss", "1", "-i", str(base), "-c:v", "copy", str(self.source))
        self.assertEqual(hashes(self.source), hashes(base))
        self.cut(0, 3000, size=3000)
        self.assertEqual(hashes(self.target), hashes(base)[10:])

    def test_variable_clock_preserves_gaps_and_never_fills_missing_frames(self) -> None:
        sample(
            self.source,
            frames=39,
            filters="select='not(eq(n,3))',setpts='PTS+if(gte(PTS,16),2/TB,0)'",
        )
        original = hashes(self.source)
        result = self.cut(100, 5800, size=6000)
        self.assertEqual(hashes(self.target), original[1:-2])
        src = probe(0, result)
        times = [src.at(pts) for pts, _ in decode(src)]
        self.assertIn(1400, times)
        self.assertIn(3500, times)
        self.assertFalse(any(1500 <= t < 3500 for t in times))
        self.assertEqual(src.duration_ms, 5700)

    def test_pictures_are_ffmpegs_to_the_byte_with_and_without_places(self) -> None:
        # At 5 fps the search takes every picture.
        sample(self.source, rate="5", frames=7, size="640x320")
        src = probe(0, {"path": str(self.source), "angle": "rink", "offset": 0})
        planar = replace(src, panorama=Shape((640, 320)))
        for name, one, output in [
            ("bgr", src, "scale=640:320,format=bgr24"),
            ("4:2:0", planar, "scale=640:320:out_color_matrix=bt601:out_range=tv,format=yuv420p"),
        ]:
            raw = ffmpeg(
                "-i", str(self.source), "-vf", output, "-fps_mode", "passthrough",
                "-f", "rawvideo", "pipe:1",
            )  # fmt: skip
            expected = list(np.frombuffer(raw, np.uint8).reshape(7, -1))
            if one.panorama:
                expected = [
                    cv.cvtColor(x.reshape(480, 640), cv.COLOR_YUV2BGR_I420) for x in expected
                ]
            for placed in (False, True):
                places: list[np.ndarray] = []

                def room(shape: tuple[int, ...], places: list = places) -> np.ndarray:
                    places.append(np.empty(shape, np.uint8))
                    return places[-1]

                with self.subTest(name, placed=placed):
                    # Held until the end: no picture may be written over by a later one.
                    got = [image for _, image in decode(one, room if placed else None)]
                    self.assertEqual(
                        [image.tobytes() for image in got], [x.tobytes() for x in expected]
                    )
                    if placed:
                        for image, place in zip(got, places, strict=False):
                            self.assertTrue(np.shares_memory(image, place))

    def test_rate_limited_cut_keeps_all_frames_and_rejects_an_impossible_limit(self) -> None:
        sample(self.source)
        result = self.cut(500, 3500, limit=256 * 1024)
        self.assertEqual(len(hashes(self.target)), 30)
        self.assertEqual(probe(0, result).duration_ms, 3000)
        sample(self.source)
        with self.assertRaisesRegex(JobError, "input_limit"):
            self.cut(500, 3500, limit=1)

    def test_no_frame_wholly_inside_request_fails_closed(self) -> None:
        sample(self.source)
        with self.assertRaisesRegex(JobError, "incomplete"):
            self.cut(1, 99)
        self.assertFalse(self.target.exists())

    def test_acquire_reserves_later_blocks_and_preserves_game_clock_and_debit(self) -> None:
        boundary = 1_800_000_000_000
        blocks = (
            Block(boundary - 1_800_000, boundary, 1_798_000, 1_800_000),
            Block(boundary - 1000, boundary + 1_799_000, 1000, 3000),
        )
        quote = Quote(1, 2, "pano", blocks, 60, boundary - 2000, boundary + 2000)
        raw = self.root / "raw"
        raw.mkdir()
        upload = sample(self.root / "goalie.mp4").rename(raw / "0")
        first = sample(self.source, "2", 3600, size="64x32", audio=False)
        second = sample(self.root / "skew.mp4")
        original = hashes(second)
        files = (recording(first, blocks[0]), recording(second, blocks[1]))
        budget = sum(f.byte_count for f in files) + 8_000_000
        limit = budget + upload.stat().st_size
        job = {
            "recording": {"venue": "rink", "surface": "ice", "view": "pano"},
            "feeds": [{"angle": "goalie", "seconds": 4, "offset": -0.5}],
            "startsAt": quote.game_start_ms // 1000,
            "endsAt": quote.game_end_ms // 1000,
            "downloads": 2,
            "footageMinutes": 1,
            "livebarnEmail": "fixture",
            "livebarnPassword": "fixture",
        }
        usage, gate = media.Usage(), Mock()
        gate.request_recording.return_value = True
        with (
            patch.object(media, "sign_in"),
            patch.object(media, "LiveBarn") as adapter,
            patch.object(media, "MAX_BYTES", limit),
            patch.object(media, "_trim", wraps=media._trim) as trim,
        ):
            client = adapter.return_value
            client.quote.return_value = quote
            client.download.return_value = files
            result = media.acquire(job, raw, usage, gate)
        client.download.assert_called_once_with(quote, raw, max_minutes=60, max_bytes=budget)
        gate.request_recording.assert_called_once_with(quote)
        gate.downloaded.assert_called_once_with(2)
        self.assertEqual((usage.downloads, usage.committed, usage.uncertain), (2, True, False))
        self.assertEqual(trim.call_args_list[0].args[-1], files[0].byte_count + 4_000_000)
        self.assertEqual(
            [(r["angle"], r["offset"]) for r in result],
            [("goalie", -0.5), ("rink", 0), ("rink", 2)],
        )
        self.assertEqual(
            [probe(i, r).duration_ms for i, r in enumerate(result)], [4000, 2000, 2000]
        )
        self.assertEqual(hashes(Path(result[2]["path"])), original[10:30])
        self.assertLessEqual(sum(f.stat().st_size for f in raw.iterdir()), limit)
        self.assertFalse(first.exists() or second.exists())

    def saved(self, *pieces: tuple[Path, float, float], since: float, until: float) -> Record:
        """What a job makes of the store's pieces. Nobody signs in, and nothing is bought."""
        raw = self.root / "saved"
        raw.mkdir()
        for i, (path, _, _) in enumerate(pieces):
            path.rename(raw / str(i))
        job = {
            "recording": {"venue": "rink", "surface": "ice", "view": "pano"},
            "feeds": [],
            "saved": [{"offset": offset, "seconds": seconds} for _, offset, seconds in pieces],
            "startsAt": since,
            "endsAt": until,
            "downloads": 0,
            "footageMinutes": 1,
        }
        usage, gate = media.Usage(), Mock()
        with (
            patch.object(media, "sign_in", side_effect=AssertionError("sign-in")),
            patch.object(media, "LiveBarn", side_effect=AssertionError("purchase")),
        ):
            result = media.acquire(job, raw, usage, gate, media.Halves())
        self.assertEqual(gate.mock_calls, [])
        self.assertEqual((usage.downloads, usage.uncertain), (0, False))
        self.assertEqual({str(path) for path in raw.iterdir()}, {row["path"] for row in result})
        return result

    def test_saved_pieces_show_the_pictures_a_purchase_would(self) -> None:
        # The review wants the last three seconds of one half hour and the first three of the next.
        joint = 1_800_000_000
        first = sample(self.source, "2", 3600, size="64x32", audio=False)
        second = sample(self.root / "second.mp4", audio=False)
        wanted = hashes(first)[-6:] + hashes(second)[:30]
        pieces = []
        for source, length, offset in ((first, 1_800_000, -1797), (second, 4000, 3)):
            path = self.root / f"piece-{offset}.mp4"
            begins, seconds = cut(source, Block(0, length, 0, length), path)
            pieces.append((path, offset + begins, seconds))
        saved = self.saved(*pieces, since=joint - 3, until=joint + 3)

        blocks = (
            Block(joint * 1000 - 1_800_000, joint * 1000, 1_797_000, 1_800_000),
            Block(joint * 1000, joint * 1000 + 1_800_000, 0, 3000),
        )
        raw = self.root / "raw"
        raw.mkdir()
        job = {
            "recording": {"venue": "rink", "surface": "ice", "view": "pano"},
            "feeds": [],
            "startsAt": joint - 3,
            "endsAt": joint + 3,
            "downloads": 2,
            "footageMinutes": 1,
            "livebarnEmail": "fixture",
            "livebarnPassword": "fixture",
        }
        with patch.object(media, "sign_in"), patch.object(media, "LiveBarn") as adapter:
            client = adapter.return_value
            client.quote.return_value = Quote(
                1, 2, "pano", blocks, 60, joint * 1000 - 3000, joint * 1000 + 3000
            )
            client.download.return_value = tuple(map(recording, (first, second), blocks))
            gate = Mock()
            gate.request_recording.return_value = True
            bought = media.acquire(job, raw, media.Usage(), gate)

        def shown(rows: list[Record]) -> tuple[list[tuple[str, float]], list[bytes]]:
            return [(row["angle"], row["offset"]) for row in rows], [
                picture for row in rows for picture in hashes(Path(row["path"]))
            ]

        self.assertEqual(shown(saved), ([("rink", 0), ("rink", 3)], wanted))
        self.assertEqual(shown(bought), shown(saved))

    def test_saved_pieces_outside_the_job_or_doubled_are_left_out(self) -> None:
        first, second, late = (sample(self.root / f"{n}.mp4", audio=False) for n in range(3))
        whole = hashes(first)
        result = self.saved((second, 3, 4), (late, 20, 4), (first, -1, 4), since=100, until=106)
        self.assertEqual([row["offset"] for row in result], [0, 3])
        self.assertEqual([len(hashes(Path(row["path"]))) for row in result], [30, 30])
        self.assertEqual(hashes(Path(result[0]["path"])), whole[10:40])

    def test_a_saved_piece_of_another_length_is_refused(self) -> None:
        with self.assertRaisesRegex(JobError, "incomplete"):
            self.saved((sample(self.source), 0, 6), since=100, until=106)

    def test_confirmed_download_survives_a_refused_short_file(self) -> None:
        start = 1_800_000_000_000
        block = Block(start, start + 1_800_000, 0, 5000)
        quote = Quote(1, 2, "pano", (block,), 30, start, start + 5000)
        job = {
            "recording": {"venue": "rink", "surface": "ice", "view": "pano"},
            "feeds": [],
            "startsAt": start // 1000,
            "endsAt": start // 1000 + 5,
            "downloads": 1,
            "footageMinutes": 1,
            "livebarnEmail": "fixture",
            "livebarnPassword": "fixture",
        }
        raw = self.root / "raw"
        raw.mkdir()
        usage, gate = media.Usage(), Mock()
        gate.request_recording.return_value = True
        with patch.object(media, "sign_in"), patch.object(media, "LiveBarn") as adapter:
            client = adapter.return_value
            client.quote.return_value = quote
            client.download.return_value = (recording(sample(self.source), block),)
            with self.assertRaisesRegex(JobError, "incomplete"):
                media.acquire(job, raw, usage, gate)
        client.download.assert_called_once()
        gate.downloaded.assert_called_once_with(1)
        self.assertEqual((usage.downloads, usage.committed, usage.uncertain), (1, True, False))
        self.assertFalse((raw / "rink-0.mp4").exists())
