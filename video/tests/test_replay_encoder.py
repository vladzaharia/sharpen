"""Offline replay checks. Barcodes distinguish *every* synthetic exposure."""

from __future__ import annotations

import json
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from processor import replay
from processor.contract import JobError
from processor.media import _local
from processor.replay import build_replay
from reviewer.contract import Record


def job(seconds: int, level: str = "own", kind: str = "game", **options: object) -> Record:
    return {
        "level": level,
        "kind": kind,
        "startsAt": 1_800_000_000,
        "endsAt": 1_800_000_000 + seconds,
        **options,
    }


def feed(path: Path, offset: float = 0, angle: str = "rink") -> Record:
    return {"path": str(path), "offset": offset, "angle": angle}


def clip(start: float, end: float, angle: str = "rink") -> Record:
    return {"start": start, "end": end, "angle": angle, "at": (start + end) / 2}


def synthetic(
    path: Path, count: int, rate: str = "4", first: int = 0, filters: str = "null"
) -> Path:
    # 16 black/white stripes encode the ordinal in the original file. Include
    # audio, a nonzero container clock, B frames and identifying metadata.
    data = b"".join(
        b"".join(bytes([255 if bit == "1" else 0]) * 4 for bit in f"{n:016b}") * 32
        for n in range(first, first + count)
    )
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "-video_size",
            "64x32",
            "-framerate",
            rate,
            "-i",
            "pipe:0",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=8000:cl=mono",
            "-shortest",
            "-vf",
            filters,
            "-fps_mode",
            "passthrough",
            "-c:v",
            "libx264",
            "-threads:v",
            "1",
            "-pix_fmt",
            "yuv420p",
            "-metadata",
            "title=private-title",
            "-metadata:s:v",
            "handler_name=private-handler",
            # setpts clears frame durations in FFmpeg 7; keep the last picture's.
            "-bsf:v",
            f"setts=pts=PTS:dts=DTS:duration='if(DURATION,DURATION,1/({rate})/TB)'",
            "-output_ts_offset",
            "1.25",
            str(path),
        ],
        input=data,
        check=True,
    )
    return path


def decode(path: Path, seek: float | None = None) -> list[int]:
    # Ignoring edit lists also exposes preroll that an ordinary player may hide.
    start = ["-ss", str(seek)] if seek is not None else []
    pixels = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-ignore_editlist",
            "1",
            *start,
            "-i",
            str(path),
            "-vf",
            "scale=16:1:flags=neighbor",
            "-fps_mode",
            "passthrough",
            "-threads:v",
            "1",
            "-pix_fmt",
            "gray",
            "-f",
            "rawvideo",
            "pipe:1",
        ]
    )
    return [
        sum((v > 127) << (15 - j) for j, v in enumerate(pixels[i : i + 16]))
        for i in range(0, len(pixels), 16)
    ]


def inspect(path: Path) -> Record:
    report: Record = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_streams",
                "-show_format",
                "-show_chapters",
                "-of",
                "json",
                str(path),
            ]
        )
    )
    return report


class ReplayEncoder(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.out = self.root / "out"
        self.indices: list[int] = []
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))

    def archive(
        self, inputs: list[Record], request: Record, clips: list[Record] | None = None
    ) -> list[Record]:
        result = build_replay(
            inputs,
            request,
            clips or [],
            self.out,
            frames=object(),
            sources=self.indices,
        )
        assert result is not None
        self.assertEqual(set(result), {"version", "seconds", "parts"})
        self.assertEqual(result["version"], 1)
        self.assertEqual(result["seconds"], request["endsAt"] - request["startsAt"])
        parts: list[Record] = result["parts"]
        self.assertEqual(len(self.indices), len(parts))
        self.assertTrue(1 <= len(parts) <= 1024)
        self.assertEqual(
            {p.name for p in self.out.iterdir()},
            {f"{i}.mp4" for i in range(len(parts))},
        )
        end = 0.0
        for part in parts:
            self.assertEqual(set(part), {"start", "seconds"})
            self.assertGreaterEqual(part["start"], max(0, end - 1e-6))
            self.assertTrue(0.001 <= part["seconds"] <= 20.1)
            end = part["start"] + part["seconds"]
            self.assertLessEqual(end, result["seconds"] + 1e-6)
        return parts

    def test_silent_seekable_parts_retain_only_game_frames_and_strip_input_tags(
        self,
    ) -> None:
        movie = synthetic(self.root / "private.mp4", 220)
        self.out.mkdir()
        source = {
            **feed(movie, -3.25),
            "lens": [1, 2, 3],
            "view": "pano",
            "crop": [0, 0, 4, 4],
        }
        parts = self.archive([source], job(41, kind="playoff"))
        self.assertEqual(len(parts), 3)
        frames = []
        for i, part in enumerate(parts):
            part_file = self.out / f"{i}.mp4"
            data = part_file.read_bytes()
            self.assertLess(data.index(b"moov"), data.index(b"mdat"))
            self.assertNotIn(b"private", data)
            self.assertNotIn(b"x264", data)
            report = inspect(part_file)
            self.assertEqual(report["chapters"], [])
            (stream,) = report["streams"]
            self.assertEqual((stream["codec_name"], stream["pix_fmt"]), ("h264", "yuv420p"))
            self.assertEqual((stream["width"], stream["height"]), (64, 32))
            self.assertEqual(float(stream["start_time"]), 0)
            self.assertEqual(float(report["format"]["duration"]), part["seconds"])
            visible = decode(part_file)
            self.assertEqual(visible[0], (part["start"] + 3.25) * 4)
            self.assertEqual(decode(part_file, 5), visible[20:])
            frames.extend(visible)
        self.assertEqual(frames, list(range(13, 177)))

    def test_film_with_the_full_range_of_levels_is_recorded_as_it_is(self) -> None:
        # A rink camera's film says so. FFmpeg then calls its pictures yuvj420p.
        movie = self.root / "full.mp4"
        subprocess.run(
            [
                *("ffmpeg", "-v", "error"),
                *("-i", str(synthetic(self.root / "film.mp4", 60)), "-map", "0:v", "-c", "copy"),
                *("-bsf:v", "h264_metadata=video_full_range_flag=1", str(movie)),
            ],
            check=True,
        )
        (before,) = inspect(movie)["streams"]
        self.assertEqual(before["pix_fmt"], "yuvj420p")
        self.archive([feed(movie)], job(10))
        (after,) = inspect(self.out / "0.mp4")["streams"]
        self.assertEqual((after["pix_fmt"], after["color_range"]), ("yuvj420p", "pc"))
        self.assertEqual(decode(self.out / "0.mp4"), list(range(40)))

    def test_union_splits_each_scout_permission_with_no_gaps_filled_or_frames_repeated(
        self,
    ) -> None:
        movie = synthetic(self.root / "scout.mp4", 1360)
        windows = [(10, 132), (20, 143), (200, 321)]
        clips = [
            clip(260, 261),
            clip(80, 83),
            clip(70, 72),
            clip(80, 83),
            clip(165, 170, "goalie"),
        ]
        with patch("processor.replay._encode", wraps=replay._encode) as encode:
            parts = self.archive([feed(movie)], job(340, "deep"), clips)
        self.assertEqual(encode.call_count, 2)
        self.assertEqual(self.indices, [0] * len(parts))
        readers: list[list[int]] = [[], [], []]
        union = []
        for i, part in enumerate(parts):
            frames = decode(self.out / f"{i}.mp4")
            start, end = part["start"], part["start"] + part["seconds"]
            union.extend(frames)
            for (a, b), reader in zip(windows, readers, strict=True):
                if a <= start and end <= b:
                    reader.extend(frames)
        for (a, b), reader in zip(windows, readers, strict=True):
            self.assertEqual(reader, list(range(a * 4, b * 4)))
        self.assertEqual(union, list(range(40, 572)) + list(range(800, 1284)))

    def test_subframe_scout_edges_do_not_expose_preroll_or_overhang(self) -> None:
        movie = synthetic(self.root / "scout.mp4", 520)
        parts = self.archive([feed(movie)], job(130, "medium"), [clip(61.125, 62.12)])
        self.assertEqual(parts[0]["start"], 1.25)
        self.assertAlmostEqual(parts[-1]["start"] + parts[-1]["seconds"], 122.12)
        self.assertEqual(
            [n for i in range(len(parts)) for n in decode(self.out / f"{i}.mp4")],
            list(range(5, 489)),
        )

    def test_panorama_lookahead_stops_at_each_scout_window(self) -> None:
        movie = synthetic(self.root / "pano.mp4", 980)
        request = job(245, "medium", feeds=[{"panorama": True}])
        # The two-frame hole is much shorter than the lookahead.
        clips = [clip(61.125, 62.125), clip(182.625, 183)]
        with patch.object(replay, "_encode", wraps=replay._encode) as encode:
            parts = self.archive([feed(movie)], request, clips)
        self.assertEqual(encode.call_count, 2)
        self.assertEqual(
            [n for i in range(len(parts)) for n in decode(self.out / f"{i}.mp4")],
            list(range(5, 489)) + list(range(491, 972)),
        )

    def test_fractional_cadence_does_not_drift_or_duplicate_an_exposure(self) -> None:
        movie = synthetic(self.root / "ntsc.mp4", 1380, "30000/1001")
        parts = self.archive([feed(movie, -22.25)], job(23))
        frames = []
        for i, part in enumerate(parts):
            chunk = decode(self.out / f"{i}.mp4")
            self.assertAlmostEqual(part["start"], chunk[0] * 1001 / 30000 - 22.25, delta=1e-6)
            frames.extend(chunk)
        self.assertEqual(frames, [n for n in range(1380) if 0 <= n * 1001 / 30000 - 22.25 < 23])
        self.assertAlmostEqual(parts[-1]["start"] + parts[-1]["seconds"], 23)

    def test_nearest_microsecond_cannot_grant_a_pregame_exposure(self) -> None:
        movie = synthetic(self.root / "ntsc.mp4", 6, "30000/1001")
        parts = self.archive([feed(movie, -0.033367)], job(1))
        self.assertEqual(parts[0]["start"], 0.033366)
        self.assertEqual(decode(self.out / "0.mp4"), [2, 3, 4, 5])

    def test_balances_the_tail_and_seeks_across_encoder_batches(self) -> None:
        movie = synthetic(self.root / "tail.mp4", 401, "10")
        with patch("processor.replay._BATCH", 1):
            parts = self.archive([feed(movie)], job(45))
        self.assertEqual(parts, [{"start": 0, "seconds": 20.1}, {"start": 20.1, "seconds": 20}])
        self.assertEqual(
            decode(self.out / "0.mp4") + decode(self.out / "1.mp4"), list(range(401))
        )

    def test_only_the_jobs_deadline_ends_a_recording_made_beside_the_search(self) -> None:
        movie = synthetic(self.root / "beside.mp4", 41)
        with patch.object(replay, "_encode", wraps=replay._encode) as encode:
            build_replay([feed(movie)], job(10), [], self.out, deadline=time.monotonic() + 9000)
        # Twice the film's length plus a minute would be 81 seconds.
        self.assertGreater(encode.call_args.args[-1], 1000)
        with self.assertRaisesRegex(JobError, "time_limit"):
            build_replay(
                [feed(movie)], job(10), [], self.root / "late", deadline=time.monotonic() - 1
            )

    def test_scrimmage_prefers_pano_over_overlap_and_never_opens_goalie(self) -> None:
        upload = synthetic(self.root / "upload.mp4", 16, first=100)
        pano = synthetic(self.root / "pano.mp4", 16, first=200)
        tail = synthetic(self.root / "tail.mp4", 16, first=300)
        inputs = [
            feed(tail, 7),
            feed(upload),
            feed(self.root / "never-read.mp4", 0, "goalie"),
            feed(pano, 2.25),
        ]
        request = job(10, kind="scrimmage", recording={"view": "pano"}, feeds=[{}, {}, {}])
        self.indices.append(99)
        parts = self.archive(inputs, request)
        self.assertEqual(self.indices, [1, 3, 0])
        self.assertEqual(
            parts,
            [
                {"start": 0, "seconds": 2.25},
                {"start": 2.25, "seconds": 4},
                {"start": 7, "seconds": 3},
            ],
        )
        self.assertEqual(decode(self.out / "0.mp4"), list(range(100, 109)))
        self.assertEqual(decode(self.out / "1.mp4"), list(range(200, 216)))
        self.assertEqual(decode(self.out / "2.mp4"), list(range(300, 312)))

    def test_discontinuity_stays_empty_and_variable_timing_is_preserved(self) -> None:
        movie = synthetic(
            self.root / "gap.mp4",
            40,
            "10",
            filters="select='not(eq(n,3))',setpts='PTS+if(gte(PTS,16),2/TB,0)'",
        )
        parts = self.archive([feed(movie)], job(7))
        self.assertEqual(parts, [{"start": 0, "seconds": 1.6}, {"start": 3.6, "seconds": 2.4}])
        self.assertEqual(decode(self.out / "0.mp4"), [i for i in range(16) if i != 3])
        self.assertEqual(decode(self.out / "1.mp4"), list(range(16, 40)))
        self.assertEqual(decode(self.out / "0.mp4", 0.5)[0], 5)

    def test_native_pano_and_downscale_ceiling(self) -> None:
        for size in ("3840x1920", "4096x2160"):
            with self.subTest(size=size):
                self.out = self.root / size
                movie = self.root / f"{size}.mp4"
                subprocess.run(
                    [
                        "ffmpeg",
                        "-nostdin",
                        "-v",
                        "error",
                        "-f",
                        "lavfi",
                        "-i",
                        f"color=white:s={size}:r=10:d=0.2",
                        "-c:v",
                        "libx264",
                        "-threads:v",
                        "1",
                        str(movie),
                    ],
                    check=True,
                )
                with patch.object(replay, "_local", wraps=_local) as local:
                    self.archive([feed(movie)], job(2, feeds=[{"panorama": True}]))
                (command,) = [
                    call.args[0] for call in local.call_args_list if call.args[0][0] == "ffmpeg"
                ]
                if size == "3840x1920":
                    self.assertEqual(
                        command[command.index("-x264-params") + 1], "rc-lookahead=30:mbtree=0"
                    )
                else:
                    self.assertNotIn("-x264-params", command)
                self.assertEqual(command[command.index("-bf") + 1], "0")
                for flag in ("-maxrate", "-bufsize"):
                    self.assertEqual(command[command.index(flag) + 1], "12000000")
                (stream,) = inspect(self.out / "0.mp4")["streams"]
                width, height = stream["width"], stream["height"]
                self.assertEqual(height, 1920)
                self.assertLessEqual(width, 3840)
                if size == "3840x1920":
                    self.assertEqual(width, 3840)
                else:
                    self.assertAlmostEqual(width / height, 4096 / 2160, delta=0.001)

    def test_ineligible_routes_do_no_acquisition_or_media_work(self) -> None:
        missing = self.root / "never-read.mp4"
        sample = [feed(missing)]
        with patch("processor.replay_plan.probe", side_effect=AssertionError("opened")):
            for sources, request, clips in [
                (sample, job(30, kind="practice"), [clip(0, 5)]),
                (sample, job(30, "medium", "scrimmage"), [clip(0, 5)]),
                (sample, job(30, "quick"), [clip(0, 5)]),
                (sample, job(30, "deep", upgrade=True), [clip(0, 5)]),
                (sample, job(30, "medium"), []),
                (sample, job(30, "medium"), [clip(1, 4, "goalie")]),
                (sample, job(30, "deep"), [clip(-3, -1), clip(32, 34)]),
                (sample, job(30, recording={"view": "auto"}, feeds=[]), []),
                ([feed(missing, angle="goalie")], job(30), []),
            ]:
                with self.subTest(request=request):
                    self.assertIsNone(
                        build_replay(sources, request, clips, self.out, sources=self.indices)
                    )
                    self.assertEqual(self.indices, [])
                    self.assertFalse(self.out.exists())

    def test_invalid_bounds_and_streams_fail_closed(self) -> None:
        path = self.root / "invalid.mp4"
        path.write_bytes(b"not a movie")
        sample = [feed(path)]
        for sources, request, clips, code in [
            (sample, job(10), [], "invalid_video"),
            (sample, job(0), [], "invalid_job"),
            (sample, job(14401), [], "invalid_job"),
            (sample * 13, job(10), [], "input_limit"),
            ([feed(path, float("nan"))], job(10), [], "invalid_input"),
            (sample, job(10, "medium"), [clip(0, 1)] * 81, "invalid_clip"),
            (sample, job(10, "deep"), [clip(0, 1)] * 121, "invalid_clip"),
            (sample, job(10, "deep"), [clip(1, 62)], "invalid_clip"),
            (sample, job(10, "medium"), [clip(4, 3)], "invalid_clip"),
            (sample, job(10, "medium"), [clip(0, float("inf"))], "invalid_clip"),
            (sample, job(10, "medium"), [{**clip(0, 2), "at": 3}], "invalid_clip"),
        ]:
            with self.subTest(code=code), self.assertRaisesRegex(JobError, f"^{code}$"):
                build_replay(sources, request, clips, self.out)
            self.assertFalse(self.out.exists())

    def test_quota_or_failed_validation_never_exposes_an_archive(self) -> None:
        movie = synthetic(self.root / "input.mp4", 104)
        for target, code in [
            ("processor.replay.CLIP_BYTES", "output_limit"),
            ("processor.replay.ARCHIVE_BYTES", "output_limit"),
            ("processor.replay_plan.MAX_BYTES", "input_limit"),
            ("processor.replay_plan.MAX_PARTS", "output_limit"),
        ]:
            with (
                self.subTest(target=target),
                patch(target, 1),
                self.assertRaisesRegex(JobError, code),
            ):
                build_replay([feed(movie)], job(30), [], self.out)
            self.assertEqual(list(self.root.iterdir()), [movie])
        self.indices.append(99)
        with (
            patch("processor.replay._verify", side_effect=[1, JobError("invalid_video")]),
            self.assertRaisesRegex(JobError, "invalid_video"),
        ):
            build_replay([feed(movie)], job(30), [], self.out, sources=self.indices)
        self.assertEqual(self.indices, [99])
        self.assertEqual(list(self.root.iterdir()), [movie])
        self.out.mkdir()
        existing = self.out / "0.mp4"
        existing.write_bytes(b"keep")
        with self.assertRaisesRegex(JobError, "invalid_input"):
            build_replay([feed(movie)], job(30), [], self.out)
        self.assertEqual(existing.read_bytes(), b"keep")
