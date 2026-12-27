"""Offline container contract tests, with generated frames and synthetic audio only."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import unittest
from collections.abc import Sequence
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np
from vision import VisionError, process
from vision.media import Image, Record, decode, media_env, probe, render

COLORS = {
    "home": {"primary": "#b41414", "secondary": "#f0f0f0"},
    "away": {"primary": "#1414b4", "secondary": "#f0f0f0"},
}


def rink(i: int, blue: bool = False) -> Image:
    frame = np.full((360, 640, 3), 232, np.uint8)
    x = 78 + 5 * i
    cv.rectangle(frame, (x, 86), (x + 69, 237), (180, 20, 20) if blue else (20, 20, 180), -1)
    cv.putText(
        frame, "34", (x + 12, 161), cv.FONT_HERSHEY_SIMPLEX, 1.1, (240, 240, 240), 3, cv.LINE_AA
    )
    cv.ellipse(frame, (80 + 8 * i, 285), (4, 2), 0, 0, 360, (15, 15, 15), -1)
    return frame


def make_video(
    path: Path,
    blue: bool = False,
    still: bool = False,
    gap: int = 0,
    *,
    frames: Sequence[int] = range(32),
) -> None:
    data = b"".join(rink(0 if still else i, blue).tobytes() for i in frames)
    timestamp = (
        ["-vf", f"setpts='PTS+if(gte(N,16),{gap}/TB,0)'", "-fps_mode", "vfr"] if gap else []
    )
    subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "bgr24",
            "-video_size",
            "640x360",
            "-framerate",
            "10",
            "-i",
            "pipe:0",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=8000:cl=mono",
            "-shortest",
            *timestamp,
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-threads:v",
            "1",
            # setpts clears frame durations in FFmpeg 7; keep the last picture's.
            "-bsf:v",
            "setts=pts=PTS:dts=DTS:duration='if(DURATION,DURATION,1/10/TB)'",
            "-metadata",
            "title=private-title",
            "-output_ts_offset",
            "1.25",
            str(path),
        ],
        input=data,
        check=True,
    )


class MediaEnvironmentTests(unittest.TestCase):
    def test_media_processes_use_only_local_settings(self) -> None:
        base = {"PATH": "/bin", "LC_ALL": "C"}
        bit = "__CF_USER_TEXT_ENCODING"
        with patch.dict(os.environ, {"PATH": "/bin", "EXAMPLE": "ignored", bit: "bad"}):
            with patch("vision.media.sys.platform", "linux"):
                self.assertEqual(media_env(), base)
            with (
                patch("vision.media.sys.platform", "darwin"),
                patch("vision.media.os.getuid", return_value=501),
            ):
                self.assertEqual(media_env(), {**base, bit: "0x1F5:0x0:0x0"})


class VisionTests(unittest.TestCase):
    rink: Path
    rear: Path

    @classmethod
    def setUpClass(cls) -> None:
        source_dir = tempfile.TemporaryDirectory()
        cls.addClassCleanup(source_dir.cleanup)
        cls.rink = Path(source_dir.name) / "private-source.mp4"
        cls.rear = Path(source_dir.name) / "rear.mp4"
        make_video(cls.rink)
        make_video(cls.rear, blue=True)

    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.out = Path(temp.name)
        self.source = {"path": str(self.rink), "angle": "rink", "offset": -0.25}
        self.goalie = {"path": str(self.rear), "angle": "goalie", "offset": 0.75}
        self.options = {"maxClips": 3, "kind": "game", "jerseyColors": COLORS}
        self.enterContext(patch.dict(os.environ, {"HONE_YOLOX_PATH": ""}))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))

    def test_decoder_budget_excludes_time_with_the_detector(self) -> None:
        src = probe(0, self.source)
        with patch("vision.media.time") as clock:
            clock.monotonic.return_value = 0
            stamps = []
            for pts, _ in decode(src):
                # Advance the fake clock only while the detector owns a frame.
                clock.monotonic.return_value += 10
                stamps.append(pts)
        self.assertEqual(len(stamps), 16)
        self.assertEqual(stamps, sorted(set(stamps)))

    def test_decoder_budget_still_caps_active_io(self) -> None:
        src = probe(0, self.source)
        with patch("vision.media.time") as clock:
            clock.monotonic.side_effect = [0, 61 + 2 * src.duration_ms / 1000]
            with self.assertRaisesRegex(VisionError, "time_limit"):
                list(decode(src))

    def test_timed_stills_readable_jersey_and_private_muted_clip(self) -> None:
        result = process([self.source], self.out, {**self.options, "expectedSide": "home"})
        serialized = json.dumps(result, allow_nan=False)
        self.assertNotIn(str(self.rink), serialized)
        self.assertNotIn("private-title", serialized)
        self.assertEqual(result["coverage"]["mode"], "clips")
        self.assertFalse(result["coverage"]["complete"])
        self.assertEqual(result["coverage"]["sampledFrames"], 16)
        self.assertEqual(result["coverage"]["seconds"], 3.2)
        self.assertEqual(len(result["clips"]), 1)
        clip = result["clips"][0]
        self.assertEqual((clip["start"], clip["end"]), (-0.25, 2.95))
        self.assertEqual(clip["angle"], "rink")
        self.assertIn(clip["at"], [f["at"] for f in clip["frames"]])
        self.assertEqual(len(clip["tracks"]), 1)
        track = clip["tracks"][0]
        self.assertEqual(track["number"], "34")
        self.assertEqual(track["side"], "home")
        self.assertGreaterEqual(track["numberEvidence"][1] - track["numberEvidence"][0], 0.4)
        self.assertNotIn("personId", track)
        self.assertNotIn("events", clip)
        self.assertNotIn("stats", clip)
        self.assertGreater(len(clip["puckCandidates"]), 0)
        for candidate in clip["puckCandidates"]:
            self.assertAlmostEqual(candidate["y"], 285 / 360, delta=0.01)
            self.assertAlmostEqual(
                candidate["x"], (80 + 80 * (candidate["at"] + 0.25)) / 640, delta=0.01
            )
        last = -1.0
        for frame in clip["frames"]:
            self.assertGreater(frame["at"], last)
            self.assertGreater(frame["pts"], 0)
            last = frame["at"]
            image = cv.imread(str(self.out / frame["path"]))
            assert image is not None
            self.assertEqual(image.shape, (360, 640, 3))
            # Verify actual decoded positions against game time, including
            # a negative offset and a source with nonzero initial presentation time.
            expected_x = 78 + round((frame["at"] + 0.25) * 50)
            self.assertGreater(
                int(image[103, expected_x + 3, 2]) - int(image[103, expected_x + 3, 0]), 100
            )
            self.assertLess(
                abs(int(image[103, expected_x - 5, 2]) - int(image[103, expected_x - 5, 0])), 30
            )
        metadata = subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "stream=codec_name,duration:format_tags=title",
                "-of",
                "json",
                str(self.out / clip["path"]),
            ]
        )
        self.assertNotIn(b"private-title", metadata)
        streams = json.loads(metadata)["streams"]
        self.assertEqual([v["codec_name"] for v in streams], ["h264"])
        self.assertAlmostEqual(float(streams[0]["duration"]), 3.2, delta=0.05)

    def test_duplicate_and_behind_net_clock_do_not_multiply_coverage(self) -> None:
        result = process(
            [self.source, self.goalie, dict(self.source)],
            self.out,
            {**self.options, "coverage": "full"},
        )
        self.assertEqual(result["coverage"]["mode"], "full")
        self.assertFalse(result["coverage"]["complete"])
        self.assertEqual(result["coverage"]["seconds"], 4.2)
        self.assertEqual(result["coverage"]["sampledFrames"], 32)
        self.assertEqual(len(result["clips"]), 2)
        rear = next(c for c in result["clips"] if c["angle"] == "goalie")
        self.assertEqual((rear["inputIndex"], rear["start"], rear["end"]), (1, 0.75, 3.95))
        self.assertEqual(rear["tracks"][0]["side"], "away")
        self.assertNotIn("role", rear["tracks"][0])

    def test_shifted_reencode_is_one_source(self) -> None:
        path = self.out / "copy.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-i",
                str(self.rink),
                "-an",
                "-c:v",
                "libx264",
                "-threads:v",
                "1",
                "-crf",
                "27",
                str(path),
            ],
            check=True,
        )
        result = process(
            [self.source, {**self.source, "path": str(path), "offset": 34}],
            self.out,
            self.options,
        )
        self.assertEqual(len(result["clips"]), 1)
        self.assertEqual(result["coverage"]["seconds"], 3.2)
        self.assertEqual(len(result["coverage"]["intervals"]), 1)
        self.assertEqual(result["coverage"]["sampledFrames"], 32)

    def test_padded_copy_and_similar_play_with_an_extra_pause(self) -> None:
        # Force a cloned first frame even when FFmpeg preserves the video start.
        copy, other = self.out / "padded.mp4", self.out / "pause.mp4"
        make_video(copy, frames=[0, *range(32)])
        # Same rink, jersey and opening. One later pause shifts motion by just
        # five pixels, small enough to pass a whole-frame average comparison.
        make_video(other, frames=[0, *range(12), *range(11, 31)])
        result = process(
            [
                self.source,
                {**self.source, "path": str(copy), "offset": 34},
                {**self.source, "path": str(other), "offset": 44},
            ],
            self.out,
            self.options,
        )
        self.assertEqual({c["inputIndex"] for c in result["clips"]}, {0, 2})
        self.assertEqual(
            result["coverage"]["intervals"],
            [{"start": -0.25, "end": 2.95}, {"start": 44, "end": 47.3}],
        )
        # Keep native time even when the scanner skips a repeated exposure.
        later = next(c for c in result["clips"] if c["inputIndex"] == 2)
        self.assertEqual((later["start"], later["end"]), (44.1, 47.3))

    def test_seek_before_keyframe_in_transport_stream(self) -> None:
        path = self.out / "long-gop.ts"
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-stream_loop",
                "2",
                "-i",
                str(self.rink),
                "-an",
                "-c:v",
                "libx264",
                "-threads:v",
                "1",
                "-g",
                "30",
                "-sc_threshold",
                "0",
                str(path),
            ],
            check=True,
        )
        source = probe(0, {**self.source, "path": str(path)})
        stamps = [pts for pts, _ in decode(source)]
        # Seeking to a second before 5.4 skips forward to the 6 s keyframe
        # on an unindexed recording, losing the first requested image.
        render(source, self.out, stamps[27], stamps[40], [stamps[i] for i in (27, 32, 38)])
        self.assertEqual(len(list(self.out.glob("frame-*.jpg"))), 3)
        self.assertGreaterEqual(len(source.keyframes), 3)

    def test_opposing_kit_remains_negative_evidence_for_own_number_review(self) -> None:
        result = process(
            [self.source],
            self.out,
            {
                **self.options,
                "level": "own",
                "expectedSide": "away",
                "numbers": [{"number": 34, "goalie": False}],
            },
        )
        track = result["clips"][0]["tracks"][0]
        self.assertEqual(track["number"], "34")
        self.assertEqual(track["side"], "home")
        self.assertGreaterEqual(
            len(set(track["sideEvidence"]) & set(track["numberEvidence"])), 2
        )

    def test_side_conflict_and_skater_only_session(self) -> None:
        result = process([self.source], self.out, {**self.options, "expectedSide": "away"})
        self.assertIsNone(result["clips"][0]["tracks"][0]["side"])
        result = process(
            [self.source, self.goalie], self.out, {**self.options, "kind": "scrimmage"}
        )
        self.assertEqual([c["angle"] for c in result["clips"]], ["rink"])
        self.assertIsNone(result["clips"][0]["tracks"][0]["side"])

    def test_practice_has_no_scheduled_side_or_roster_identity(self) -> None:
        result = process(
            [self.source],
            self.out,
            {
                **self.options,
                "kind": "practice",
                "numbers": [{"number": 34, "goalie": False, "personId": "private-identity"}],
            },
        )
        self.assertNotIn("private-identity", json.dumps(result))
        self.assertIsNone(result["clips"][0]["tracks"][0]["side"])
        self.assertEqual(result["clips"][0]["tracks"][0]["number"], "34")

    def test_gap_splits_clips_and_cannot_be_full_coverage(self) -> None:
        path = self.out / "gap.mp4"
        make_video(path, gap=30)
        result = process(
            [{**self.source, "path": str(path), "offset": 0}],
            self.out,
            {**self.options, "coverage": "full"},
        )
        self.assertEqual(result["coverage"]["mode"], "clips")
        self.assertEqual(
            result["coverage"]["intervals"],
            [{"start": 0, "end": 1.6}, {"start": 31.6, "end": 33.2}],
        )
        self.assertEqual(result["coverage"]["sampledFrames"], 16)
        self.assertEqual(len(result["clips"]), 2)
        for clip in result["clips"]:
            self.assertTrue(clip["end"] <= 1.6 or clip["start"] >= 31.6)

    def test_scouting_uses_rink_view_only(self) -> None:
        result = process(
            [self.source, self.goalie], self.out, {**self.options, "level": "medium"}
        )
        self.assertEqual([c["angle"] for c in result["clips"]], ["rink"])
        self.assertEqual(result["coverage"]["sampledFrames"], 16)

    def test_frozen_frame_never_becomes_a_play(self) -> None:
        path = self.out / "still.mp4"
        make_video(path, still=True)
        result = process([{**self.source, "path": str(path)}], self.out, self.options)
        self.assertEqual(result["clips"], [])
        self.assertEqual(list(self.out.iterdir()), [path])

    def test_an_order_for_advice_sees_the_same_and_cuts_no_clip(self) -> None:
        def search(**more: object) -> tuple[Record, list[object]]:
            seen: list[object] = []
            options = {**self.options, "level": "own", "numbers": [], **more}
            options |= {"kind": "scrimmage", "gameSeconds": 4}
            return process(
                [self.source], self.out, options, observe=lambda *look: seen.append(look)
            ), seen

        advised, looks = search(advice=True)
        self.assertEqual(list(self.out.iterdir()), [])
        self.assertGreater(len(looks), 0)
        ordinary, same = search()
        self.assertEqual(looks, same)
        self.assertEqual(len(ordinary.pop("clips")), 1)
        self.assertEqual(advised, {**ordinary, "clips": []})

    def test_budget_and_failure_clean_up_only_current_job(self) -> None:
        with patch("vision.probe", side_effect=AssertionError("unfunded decode")):
            self.assertEqual(process([self.source], self.out, {"maxClips": 0})["clips"], [])
        previous = self.out / "previous"
        previous.mkdir()
        with (
            patch("vision.render", side_effect=VisionError("render_failed")),
            self.assertRaises(VisionError),
        ):
            process([self.source], self.out, self.options)
        self.assertEqual(list(self.out.iterdir()), [previous])

    def test_resource_limits_before_decode_and_after_export(self) -> None:
        with self.assertRaises(VisionError) as error:
            process([self.source] * 13, self.out, self.options)
        self.assertEqual(error.exception.code, "input_limit")
        with patch("vision.media.MAX_BYTES", 1), self.assertRaises(VisionError) as error:
            process([self.source], self.out, self.options)
        self.assertEqual(error.exception.code, "input_limit")
        with patch("vision.index.MAX_FEED_MS", 4000), self.assertRaises(VisionError) as error:
            process([self.source, self.goalie], self.out, self.options)
        self.assertEqual(error.exception.code, "input_limit")
        with patch("vision.MAX_OUTPUT_BYTES", 1), self.assertRaises(VisionError) as error:
            process([self.source], self.out, self.options)
        self.assertEqual(error.exception.code, "output_limit")
        self.assertFalse(list(self.out.iterdir()))

    def test_input_validation_and_errors_never_include_paths(self) -> None:
        invalid = self.out / "private-invalid.mp4"
        invalid.write_bytes(b"invalid")
        cases: list[tuple[dict[str, object], str]] = [
            ({"path": "https://example.invalid/not-local.mp4"}, "invalid_input"),
            ({"path": str(invalid)}, "invalid_video"),
            ({"offset": float("nan")}, "invalid_input"),
            ({"angle": "unknown"}, "invalid_input"),
        ]
        for change, code in cases:
            with self.subTest(code=code), self.assertRaises(VisionError) as raised:
                process([{**self.source, **change}], self.out, self.options)
            self.assertEqual((raised.exception.code, raised.exception.input_index), (code, 0))
            self.assertNotIn("private", str(raised.exception))
        changes: list[dict[str, object]] = [
            {"maxClips": True},
            {"maxClips": 385},
            {"maxClips": -1},
            {"reviewClips": 2},
            {"level": "medium", "reviewClips": 0},
            {"level": "medium", "reviewClips": True},
            {"level": "medium", "reviewClips": 4},
            {"jerseyColors": {}},
            {"numbers": [{"number": 100}]},
        ]
        for change in changes:
            with self.assertRaises(VisionError):
                process([self.source], self.out, {**self.options, **change})
        with (
            patch.dict(os.environ, {"HONE_YOLOX_PATH": str(invalid)}),
            self.assertRaises(VisionError) as raised,
        ):
            process([self.source], self.out, self.options)
        self.assertEqual(raised.exception.code, "invalid_model")
