"""Offline recording boundaries on the provider and scheduled game clocks."""

from __future__ import annotations

import shutil
import tempfile
import unittest
from fractions import Fraction
from pathlib import Path
from typing import Any
from unittest.mock import patch

from livebarn import Block, LiveBarnError
from livebarn.client import _verify
from processor import media
from processor.contract import JobError
from processor.replay_plan import _packets, plan
from test_master import ffmpeg, hashes, recording, sample
from vision.media import MAX_BYTES, probe

HALF = 1_800_000
START = 1_800_000_000_000
NTSC = "30000/1001"
WHOLE = Block(START, START + HALF, 0, HALF)


class RecordingBoundaries(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.source = self.root / "original.mp4"
        self.master = self.root / "master.mp4"
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))

    def verify(self, block: Block) -> None:
        executable = shutil.which("ffprobe")
        assert executable
        _verify(executable, self.source, block)

    def half_hour(self, frames: int) -> None:
        ffmpeg(
            "-f",
            "lavfi",
            "-i",
            f"color=s=64x32:r={NTSC}",
            "-frames:v",
            str(frames),
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-threads:v",
            "1",
            str(self.source),
        )

    def test_fractional_last_frame_leaves_a_real_gap_before_next_block(self) -> None:
        # 53946 exposures end at exactly 1799.998200s. The next block starts
        # on the wall clock, independent of the first block's media duration.
        self.half_hour(53946)
        self.verify(WHOLE)
        packets = hashes(self.source, copy=True)
        first = media._trim(recording(self.source, WHOLE), self.master, START, MAX_BYTES)
        self.assertEqual(len(packets), 53946)
        self.assertTrue(hashes(self.master, copy=True) == packets)
        second = Block(START + HALF, START + 2 * HALF, 0, 2000)
        sample(self.source)
        other = self.root / "next.mp4"
        following = media._trim(recording(self.source, second), other, START, MAX_BYTES)
        self.assertEqual((first["offset"], following["offset"]), (0, 1800))
        job = {
            "startsAt": START // 1000,
            "endsAt": START // 1000 + 1802,
            "kind": "game",
            "level": "own",
            "recording": {"view": "pano"},
            "feeds": [],
        }
        seconds, parts = plan([first, following], job, [])
        self.assertEqual(seconds, 1802)
        self.assertEqual((parts[-2].end, parts[-1].start), (1_799_998_200, 1_800_000_000))
        self.assertEqual(parts[-1].end, 1_802_000_000)

    def test_crossing_packet_is_removed_without_transcoding_independent_prefix(self) -> None:
        self.half_hour(53947)
        self.verify(WHOLE)
        packets = hashes(self.source, copy=True)
        result = media._trim(recording(self.source, WHOLE), self.master, START, MAX_BYTES)
        self.assertEqual(len(packets), 53947)
        self.assertTrue(hashes(self.master, copy=True) == packets[:-1])
        src = probe(0, result)
        self.assertEqual(media._video(src).duration * src.time_base, Fraction(17_999_982, 10000))

    def reordered(self) -> Block:
        # The last three allowed pictures depend on the excluded white
        # picture, which occurs earlier than all three in packet order.
        ffmpeg(
            "-f",
            "lavfi",
            "-i",
            f"color=s=64x32:r={NTSC},geq=lum='if(eq(N,248),235,32+mod(N*27,160))':cb=128:cr=128",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=8000:cl=mono",
            "-shortest",
            "-frames:v",
            "249",
            "-c:v",
            "libx264",
            "-threads:v",
            "1",
            "-bf",
            "3",
            "-b_strategy",
            "0",
            "-sc_threshold",
            "0",
            "-g",
            "120",
            "-metadata",
            "title=private-title",
            "-output_ts_offset",
            "1.25",
            str(self.source),
        )
        return Block(START, START + 8280, 0, 8280)

    def test_reordered_tail_keeps_independent_packets_and_excludes_future_reference(self) -> None:
        block = self.reordered()
        self.verify(block)
        packets = hashes(self.source, copy=True)
        frames = hashes(self.source)
        self.assertEqual(len(frames), 249)
        self.assertNotIn(frames[-1], frames[:-1])
        result = media._trim(recording(self.source, block), self.master, START, MAX_BYTES)
        self.assertEqual(result["offset"], 0)
        # hashes ignores edit lists, so this also checks for hidden samples.
        final = hashes(self.master, copy=True)
        self.assertEqual(len(final), 248)
        self.assertEqual(final[:245], packets[:245])
        self.assertNotIn(packets[245], final)
        self.assertEqual(hashes(self.master), frames[:-1])
        self.assertNotIn(b"private-title", self.master.read_bytes())
        self.assertEqual(list(self.root.iterdir()), [self.master])

    def test_unavailable_splice_uses_the_original_local_cut(self) -> None:
        block = self.reordered()
        frames = hashes(self.source)
        with patch.object(Path, "hardlink_to", side_effect=OSError("read only")):
            media._trim(recording(self.source, block), self.master, START, MAX_BYTES)
        self.assertEqual(hashes(self.master), frames[:-1])
        self.assertEqual(list(self.root.iterdir()), [self.master])

    def test_decoded_edge_mismatch_rejects_a_timing_correct_splice(self) -> None:
        block = self.reordered()
        frames = hashes(self.source)
        with patch.object(media, "_edge_pixels", side_effect=[[b"edge"], [b"different"]]) as check:
            media._trim(recording(self.source, block), self.master, START, MAX_BYTES)
        self.assertEqual(check.call_count, 2)
        self.assertEqual(hashes(self.master), frames[:-1])
        self.assertEqual(list(self.root.iterdir()), [self.master])

    def test_cut_to_a_short_tail_keeps_the_last_complete_exposure_and_epoch(self) -> None:
        sample(self.source, NTSC, 120)
        original = hashes(self.source)
        # First exposure at or after 1 s is 1.001 s. Film ends at 4.004 s.
        block = Block(START - 1000, START + 3020, 1000, 4020)
        self.verify(block)
        result = media._trim(recording(self.source, block), self.master, START, MAX_BYTES)
        self.assertEqual(result["offset"], 0.001)
        self.assertEqual(hashes(self.master), original[30:])
        self.assertEqual(probe(0, result).duration_ms, 3003)

    def test_partial_prefix_after_a_pause_preserves_both_sides_of_the_gap(self) -> None:
        sample(
            self.source,
            frames=60,
            size="64x32",
            filters="select='not(eq(n,3))',setpts='PTS+if(gte(PTS,16),2/TB,0)'",
        )
        frames = hashes(self.source)
        block = Block(START, START + 8100, 0, 3801)
        result = media._trim(recording(self.source, block), self.master, START, MAX_BYTES)
        self.assertEqual(hashes(self.master), frames[:17])
        src = probe(0, result)
        self.assertEqual(src.duration_ms, 3800)
        video = media._video(src)
        self.assertEqual([src.at(t) for t in video.pts[-3:]], [1500, 3600, 3700])

    def test_missing_footage_is_not_a_frame_boundary(self) -> None:
        sample(self.source, NTSC, 114)
        block = Block(START, START + 4000, 0, 4000)
        with self.assertRaisesRegex(LiveBarnError, "incomplete"):
            self.verify(block)
        with self.assertRaisesRegex(JobError, "incomplete"):
            media._trim(recording(self.source, block), self.master, START, MAX_BYTES)
        self.assertFalse(self.master.exists())

    def test_shortfall_limit_is_checked_without_rounding_or_stretching(self) -> None:
        sample(self.source, audio=False)
        packets = hashes(self.source, copy=True)
        too_short = Block(START, START + 4101, 0, 4101)
        with self.assertRaisesRegex(LiveBarnError, "incomplete"):
            self.verify(too_short)
        with self.assertRaisesRegex(JobError, "incomplete"):
            media._trim(recording(self.source, too_short), self.master, START, MAX_BYTES)
        valid = Block(START, START + 4100, 0, 4100)
        self.verify(valid)
        result = media._trim(recording(self.source, valid), self.master, START, MAX_BYTES)
        self.assertEqual(probe(0, result).duration_ms, 4000)
        self.assertEqual(hashes(self.master, copy=True), packets)

    def test_a_padded_last_packet_does_not_satisfy_a_missing_second(self) -> None:
        # The container claims four seconds, but only the first three
        # contain video. The final packet is held for 1.1 seconds.
        ffmpeg(
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=64x32:r=10",
            "-frames:v",
            "30",
            "-c:v",
            "libx264",
            "-bf",
            "0",
            "-threads:v",
            "1",
            # FFmpeg 5 applies setts on the muxer's clock and its default
            # frame sync rewrites the last sample duration. Keep both clocks
            # in tenths so the fixture has exactly the intended 1.1 s hold.
            "-fps_mode",
            "passthrough",
            "-video_track_timescale",
            "10",
            "-bsf:v",
            "setts=duration='if(eq(N,29),11,DURATION)'",
            str(self.source),
        )
        opened = probe(0, {"path": str(self.source), "angle": "rink", "offset": 0})
        video = media._video(opened)
        self.assertEqual(len(video.pts), 30)
        self.assertEqual((video.duration - video.pts[-1]) * opened.time_base, Fraction(11, 10))
        block = Block(START, START + 4000, 0, 4000)
        self.verify(block)
        with self.assertRaisesRegex(JobError, "incomplete"):
            media._trim(recording(self.source, block), self.master, START, MAX_BYTES)
        self.assertFalse(self.master.exists())

    def short_of_its_last_picture(self, seconds: int, pause: int) -> None:
        # A camera that stores pictures out of order adds up their lengths in that order. A pause
        # just before the last one then leaves no length for it.
        whole = self.root / "whole.mp4"
        ffmpeg(
            *("-f", "lavfi", "-i", "testsrc2=s=64x32:r=30", "-frames:v", str(seconds * 30 + 1)),
            *("-c:v", "libx264", "-bf", "2", "-pix_fmt", "yuv420p", "-threads:v", "1"),
            *("-video_track_timescale", "90000", str(whole)),
        )
        late = f"setts=pts='if(eq(PTS,{seconds * 90000}),PTS+{pause},PTS)'"
        ffmpeg("-i", str(whole), "-c", "copy", "-bsf:v", late, str(self.source))
        packets, stated = _packets(probe(0, self.film(self.source)))
        assert stated is not None
        self.assertEqual(max(p[0] for p in packets) - stated, pause - 3000)

    def film(self, path: Path) -> dict[str, Any]:
        return {"id": "a", "path": str(path), "offset": 0, "angle": "rink"}

    def test_a_film_whose_length_ends_where_its_last_picture_begins(self) -> None:
        job = {
            "startsAt": START // 1000,
            "endsAt": START // 1000 + 5,
            "kind": "game",
            "level": "own",
            "feeds": [{"panorama": True}],
        }
        # The camera's clock wavers by a thousandth of a second.
        for pause in (2910, 3000, 3090):
            with self.subTest(pause):
                self.source.unlink(missing_ok=True)
                self.master.unlink(missing_ok=True)
                self.short_of_its_last_picture(4, pause)
                (self.root / "whole.mp4").unlink()
                # A length that ends within the last picture stands.
                end = int((363_000 if pause < 3000 else 363_000 + pause) / 0.09)
                _, parts = plan([self.film(self.source)], job, [])
                self.assertEqual((parts[0].start, parts[-1].end), (0, end))
                # The same film as the provider sends it: nothing of it is lost or encoded.
                packets = hashes(self.source, copy=True)
                block = Block(START, START + 4100, 0, 4100)
                made = media._trim(recording(self.source, block), self.master, START, MAX_BYTES)
                self.assertEqual(hashes(self.master, copy=True), packets)
                _, parts = plan([{**self.film(self.master), **made}], job, [])
                self.assertEqual((parts[0].start, parts[-1].end), (0, end))

    def test_a_film_that_goes_on_past_its_length_is_refused(self) -> None:
        self.short_of_its_last_picture(4, 9000)
        source = probe(0, self.film(self.source))
        with self.assertRaisesRegex(JobError, "invalid_video"):
            media._video(source)
        job = {"startsAt": 0, "endsAt": 5, "kind": "game", "level": "own"}
        with self.assertRaisesRegex(JobError, "invalid_video"):
            plan([self.film(self.source)], {**job, "feeds": [{"panorama": True}]}, [])

    def test_gap_with_no_complete_exposure_is_not_a_recording(self) -> None:
        sample(self.source, NTSC, 120)
        block = Block(START, START + 4010, 4004, 4010)
        with self.assertRaisesRegex(LiveBarnError, "incomplete"):
            self.verify(block)
        with self.assertRaisesRegex(JobError, "incomplete"):
            media._trim(recording(self.source, block), self.master, START + 4004, MAX_BYTES)
        self.assertFalse(self.master.exists())
