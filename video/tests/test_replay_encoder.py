"""Offline replay checks. Barcodes distinguish *every* synthetic exposure."""

from __future__ import annotations

import json
import re
import subprocess
import tempfile
import time
import unittest
from collections.abc import Callable
from contextlib import closing
from itertools import islice
from pathlib import Path
from typing import Any
from unittest.mock import patch

from processor import replay
from processor.contract import JobError
from processor.media import _local
from processor.replay import build_replay
from processor.replay_delivery import OwnArchive
from processor.replay_plan import plan
from reviewer.contract import Record
from vision import media
from vision.index import collect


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
    path: Path,
    count: int,
    rate: str = "4",
    first: int = 0,
    filters: str = "null",
    coding: tuple[str, ...] = (),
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
            *coding,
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


def hashes(path: Path, first: int, count: int) -> list[str]:
    out = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-i",
            str(path),
            "-an",
            "-vf",
            f"trim=start_frame={first}:end_frame={first + count}",
            "-fps_mode",
            "passthrough",
            "-f",
            "framemd5",
            "pipe:1",
        ],
        text=True,
    )
    return [line.rsplit(",", 1)[-1].strip() for line in out.splitlines() if line[0] != "#"]


def exposures(folder: Path, parts: list[Record]) -> list[tuple[int, int]]:
    """Every picture's time in the game and how long it shows, in microseconds."""
    result = []
    for i, part in enumerate(parts):
        packets = subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "packet=pts,duration",
                "-of",
                "csv=p=0",
                str(folder / f"{i}.mp4"),
            ],
            text=True,
        )
        for line in packets.split():
            pts, duration = line.split(",")[:2]
            result.append((round(part["start"] * 1e6) + int(pts), int(duration)))
    return result


def boxes(data: bytes, names: tuple[bytes, ...], change: Callable[[bytes], bytes]) -> bytes:
    """The MP4 with one box's content changed. Its movie header must come last."""
    out = b""
    at = 0
    while at < len(data):
        size, kind = int.from_bytes(data[at : at + 4], "big"), data[at + 4 : at + 8]
        body = data[at + 8 : at + size]
        if kind == names[0]:
            body = boxes(body, names[1:], change) if names[1:] else change(body)
        out += (len(body) + 8).to_bytes(4, "big") + kind + body
        at += size
    return out


def remux(source: Path, path: Path, *args: str) -> Path:
    command = ["ffmpeg", "-v", "error", *args, "-i", str(source), "-map", "0:v", "-c", "copy"]
    subprocess.run([*command, str(path)], check=True)
    return path


# No reordering, as the provider films, with a key picture each 7 pictures.
PLAIN = ("-bf", "0", "-g", "7", "-keyint_min", "7", "-sc_threshold", "0")


class ReplayCopy(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))

    def film(self, name: str = "film.mp4", count: int = 450, **options: object) -> Path:
        options.setdefault("coding", PLAIN)
        return synthetic(self.root / name, count, **{"rate": "10", **options})

    def run_replay(
        self, inputs: list[Record], request: Record, name: str = "out"
    ) -> tuple[list[Record], int, int]:
        with (
            patch.object(replay, "_encode", wraps=replay._encode) as encode,
            patch.object(replay, "_copy", wraps=replay._copy) as copy,
        ):
            result = build_replay(inputs, request, [], self.root / name)
        assert result is not None
        return result["parts"], encode.call_count, copy.call_count

    def test_copied_pictures_keep_the_times_that_encoded_ones_have(self) -> None:
        for name, rate, count in (("whole", "10", 450), ("ntsc", "30000/1001", 1380)):
            with self.subTest(rate=rate):
                movie = self.film(f"{name}.mp4", count, rate=rate)
                copied, encodes, copies = self.run_replay([feed(movie)], job(45), name)
                self.assertEqual((encodes, copies), (0, 1))
                with patch("processor.replay_plan._copyable", return_value=False):
                    encoded, *_ = self.run_replay([feed(movie)], job(45), f"{name}-anew")
                self.assertEqual(
                    exposures(self.root / name, copied),
                    exposures(self.root / f"{name}-anew", encoded),
                )
                step = 0.7 if rate == "10" else 7 * 1001 / 30000
                for part in copied:
                    self.assertAlmostEqual(part["start"] / step, round(part["start"] / step), 4)
                frames = [
                    n for i in range(len(copied)) for n in decode(self.root / name / f"{i}.mp4")
                ]
                self.assertEqual(frames, list(range(len(frames))))
                part = self.root / name / "1.mp4"
                self.assertEqual(hashes(part, 0, 10), hashes(movie, decode(part)[0], 10))
                for file in (self.root / name).iterdir():
                    data = file.read_bytes()
                    self.assertNotIn(b"private", data)
                    self.assertNotIn(b"x264", data)

    def test_a_game_starting_between_key_pictures_is_encoded_only_up_to_the_next(self) -> None:
        movie = self.film()
        parts, encodes, copies = self.run_replay([feed(movie, -3.2)], job(30))
        self.assertEqual((encodes, copies), (1, 1))
        # Picture 32 opens the game. Picture 56 is the first key picture 2 s on.
        self.assertEqual(parts[0], {"start": 0, "seconds": 2.4})
        self.assertTrue(all(part["seconds"] >= 2 for part in parts))
        frames = [decode(self.root / "out" / f"{i}.mp4") for i in range(len(parts))]
        self.assertEqual(frames[0], list(range(32, 56)))
        self.assertEqual([n for part in frames for n in part], list(range(32, 332)))

    def test_full_range_film_stays_full_range(self) -> None:
        full = ("-vf", "scale=out_range=pc,format=yuvj420p", "-color_range", "pc", *PLAIN)
        movie = self.film(coding=full)
        for name, copyable, calls in (("copied", True, (1, 1)), ("anew", False, (1, 0))):
            with self.subTest(name), patch("processor.replay_plan._copyable") as form:
                form.return_value = copyable
                parts, encodes, copies = self.run_replay([feed(movie, -3.2)], job(10), name)
                self.assertEqual((encodes, copies), calls)
                for i in range(len(parts)):
                    (stream,) = inspect(self.root / name / f"{i}.mp4")["streams"]
                    self.assertEqual(stream["color_range"], "pc")

    def test_a_gap_between_recordings_stays_empty(self) -> None:
        inputs = [feed(self.film("a.mp4", 40)), feed(self.film("b.mp4", 40, first=100), 7)]
        parts, encodes, copies = self.run_replay(inputs, job(11))
        self.assertEqual((encodes, copies), (0, 2))
        self.assertEqual(parts, [{"start": 0, "seconds": 4}, {"start": 7, "seconds": 4}])
        self.assertEqual(decode(self.root / "out" / "1.mp4"), list(range(100, 140)))

    def test_film_in_another_form_is_encoded(self) -> None:
        cases = {
            "reordered": ("-g", "7"),
            # Its later key pictures only refresh the one before them.
            "leaning": ("-bf", "0", "-g", "7", "-x264-params", "intra-refresh=1"),
            "wider": ("-vf", "scale=3856:480", *PLAIN),
            "turned": (*PLAIN,),
        }
        for name, coding in cases.items():
            with self.subTest(name):
                movie = self.film(f"{name}.mp4", 60, coding=coding)
                if name == "turned":
                    turned = self.root / "rotated.mp4"
                    subprocess.run(
                        [
                            "ffmpeg",
                            "-v",
                            "error",
                            "-display_rotation",
                            "180",
                            "-i",
                            str(movie),
                            "-c",
                            "copy",
                            str(turned),
                        ],
                        check=True,
                    )
                    movie = turned
                _, encodes, copies = self.run_replay([feed(movie)], job(5), name)
                self.assertEqual((encodes, copies), (1, 0))

    def test_parts_too_large_to_copy_are_encoded(self) -> None:
        _, parts = plan([feed(self.film())], job(45), [])
        room = 4 * 1024**3
        self.assertFalse(any(p.copied for p in replay._copies(parts, 12_000_000, room, 100)))
        self.assertTrue(all(p.copied for p in replay._copies(parts, 12_000_000, room, room)))
        with patch.object(replay, "CLIP_BYTES", 65536 + 1000):
            self.assertFalse(any(p.copied for p in replay._copies(parts, 12_000_000, room, room)))
        # Above the bitrate cap.
        self.assertFalse(any(p.copied for p in replay._copies(parts, 1000, room, room)))
        # And above what the whole replay may take.
        self.assertFalse(any(p.copied for p in replay._copies(parts, 12_000_000, 100, room)))

    def pictures(self, name: str, parts: list[Record]) -> list[int]:
        return [n for i in range(len(parts)) for n in decode(self.root / name / f"{i}.mp4")]

    def test_film_that_does_not_copy_cleanly_is_encoded(self) -> None:
        # An edit list of two stretches, the second starting between key pictures.
        movie = remux(self.film(count=200), self.root / "plain.mp4")
        data = movie.read_bytes()
        # Units a second of the movie and of the track, which FFmpeg versions choose.
        film, track = (
            int.from_bytes(data[at + 16 : at + 20], "big")
            for at in (data.index(b"mvhd"), data.index(b"mdhd"))
        )
        entries = ((5 * film, 0), (5 * film, round(10.2 * track)))
        elst = bytes(4) + len(entries).to_bytes(4, "big")
        for length, start in entries:
            elst += length.to_bytes(4, "big") + start.to_bytes(4, "big") + bytes([0, 1, 0, 0])
        path = (b"moov", b"trak", b"edts", b"elst")
        movie.write_bytes(boxes(data, path, lambda _: elst))
        parts, encodes, copies = self.run_replay([feed(movie)], job(10))
        self.assertEqual((encodes, copies), (1, 1))
        self.assertEqual(self.pictures("out", parts), [*range(50), *range(102, 152)])
        self.assertEqual(sorted(p.name for p in (self.root / "out").iterdir()), ["0.mp4"])

    def test_a_copy_nobody_can_decode_is_encoded(self) -> None:
        movie = remux(self.film(count=100), self.root / "plain.mp4")
        positions = subprocess.check_output(
            [
                *("ffprobe", "-v", "error", "-show_entries", "packet=pos,size"),
                *("-of", "csv=p=0", str(movie)),
            ],
            text=True,
        ).split()
        size, at = (int(x) for x in positions[14].split(",")[:2])
        data = bytearray(movie.read_bytes())
        data[at + size // 2 : at + size] = bytes(size - size // 2)
        movie.write_bytes(data)
        broken = patch.object(replay, "_encode", side_effect=JobError("invalid_video"))
        with broken as encode, self.assertRaises(JobError):
            build_replay([feed(movie)], job(10), [], self.root / "out")
        self.assertEqual(encode.call_count, 1)

    def test_film_with_two_sample_descriptions_is_encoded(self) -> None:
        movie = remux(self.film(count=60), self.root / "plain.mp4")
        path = (b"moov", b"trak", b"mdia", b"minf", b"stbl", b"stsd")
        movie.write_bytes(
            boxes(
                movie.read_bytes(),
                path,
                lambda body: body[:4] + (2).to_bytes(4, "big") + body[8:] * 2,
            )
        )
        _, encodes, copies = self.run_replay([feed(movie)], job(5))
        self.assertEqual((encodes, copies), (1, 0))

    def test_text_hidden_in_the_film_is_left_out(self) -> None:
        stream = remux(self.film(count=60), self.root / "film.h264")
        data = stream.read_bytes()
        # A unit of an unused type before every slice.
        planted = re.sub(
            rb"\x00\x00\x01(?=[\x21\x41\x61\x25\x45\x65])",
            lambda m: b"\x00\x00\x01\x1eplanted-words\x00\x00\x00\x01",
            data,
        )
        stream.write_bytes(planted)
        movie = remux(stream, self.root / "planted.mp4", "-f", "h264", "-framerate", "10")
        self.assertIn(b"planted-words", movie.read_bytes())
        for name, copyable, calls in (("copied", True, (0, 1)), ("anew", False, (1, 0))):
            with self.subTest(name), patch("processor.replay_plan._copyable") as form:
                form.return_value = copyable
                parts, encodes, copies = self.run_replay([feed(movie)], job(5), name)
                self.assertEqual((encodes, copies), calls)
                for i in range(len(parts)):
                    part = self.root / name / f"{i}.mp4"
                    self.assertNotIn(b"planted", part.read_bytes())

    def test_sparse_key_pictures_do_not_overflow_the_parts(self) -> None:
        coding = ("-bf", "0", "-g", "110", "-keyint_min", "110", "-sc_threshold", "0")
        film = self.film(count=1200, coding=coding)
        _, parts = plan([feed(film)], job(120), [])
        self.assertEqual(len(parts), 11)
        with patch("processor.replay_plan.MAX_PARTS", 8):
            _, fewer = plan([feed(film)], job(120), [])
        self.assertEqual(len(fewer), 6)


def pictures_at(path: Path) -> list[tuple[int, int]]:
    """Each packet's bytes: where they start and how many they are."""
    rows = subprocess.check_output(
        [
            *("ffprobe", "-v", "error", "-show_entries", "packet=pos,size"),
            *("-of", "csv=p=0", str(path)),
        ],
        text=True,
    ).split()
    return [(at, size) for size, at in (map(int, row.split(",")[:2]) for row in rows)]


def changed_picture(path: Path) -> None:
    # One byte of one picture in the middle, which the decode check does not come to.
    at, size = pictures_at(path)[10]
    data = bytearray(path.read_bytes())
    data[at + size // 2] ^= 0x55
    path.write_bytes(data)


def cut_off(path: Path) -> None:
    path.write_bytes(path.read_bytes()[:-20])


def missing(path: Path) -> None:
    path.unlink()


class ReplayCheck(unittest.TestCase):
    """A copy is compared with the film's bytes, where the search reads the film."""

    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.movie = synthetic(self.root / "film.mp4", 450, rate="10", coding=PLAIN)

    def build(self, search: replay.Search | None, name: str = "out") -> Record:
        result = build_replay([feed(self.movie)], job(45), [], self.root / name, search=search)
        assert result is not None
        return result

    def test_a_damaged_copy_is_caught_beside_the_search(self) -> None:
        real = replay._copy
        for harm in (changed_picture, cut_off, missing):

            def damaged(folder: Path, index: int, *args: Any, harm: Any = harm) -> None:
                real(folder, index, *args)
                harm(folder / f"{index}.mp4")

            with (
                self.subTest(harm.__name__),
                patch.object(replay, "_copy", damaged),
                patch.object(replay, "_encode", side_effect=JobError("invalid_video")),
                self.assertRaises(JobError),
            ):
                self.build(replay.Search(), harm.__name__)

    def test_the_files_are_the_same_and_only_first_pictures_are_decoded(self) -> None:
        search = replay.Search()
        with patch.object(replay, "_decode", wraps=replay._decode) as old:
            self.assertEqual(self.build(search), self.build(None, "before"))
            # The search has not said anything yet: only the build without it decoded.
            files = sorted((self.root / "out").iterdir())
            self.assertEqual(old.call_count, len(files))
            search.read(0)
            search.finish(self.root / "out")
            self.assertEqual(old.call_count, len(files))
        for file in files:
            self.assertEqual(file.read_bytes(), (self.root / "before" / file.name).read_bytes())

    def test_film_the_search_did_not_read_whole_keeps_the_decode_check(self) -> None:
        for name, over in (("later", False), ("over", True)):
            search = replay.Search()
            search.over = over
            with self.subTest(name), patch.object(replay, "_decode", wraps=replay._decode) as old:
                parts = self.build(search, name)["parts"]
                self.assertEqual(old.call_count, len(parts) if over else 0)
                search.finish(self.root / name)
                self.assertEqual(old.call_count, len(parts))
        search = replay.Search()
        self.build(search, "bad")
        with (
            patch.object(replay, "_decode", side_effect=JobError("invalid_video")),
            self.assertRaises(JobError),
        ):
            search.finish(self.root / "bad")

    def test_a_recording_that_fails_the_later_check_is_not_kept(self) -> None:
        archive = OwnArchive(self.root / "out")
        archive.index = self.build(archive.search)
        with (
            patch.object(replay, "_decode", side_effect=JobError("invalid_video")),
            self.assertRaises(JobError),
        ):
            archive.checked()
        self.assertIsNone(archive.index)

    def test_a_check_out_of_time_drops_the_recording_without_failing(self) -> None:
        def slow(path: Path, timeout: float) -> None:
            time.sleep(timeout)
            raise JobError("invalid_video")

        for name, wait, decode in (("over", -1.0, None), ("during", 0.3, slow)):
            archive = OwnArchive(self.root / name)
            archive.index, archive.told = self.build(archive.search, name), True
            with self.subTest(name), patch.object(replay, "_decode", side_effect=decode) as old:
                archive.checked(time.monotonic() + wait)
                self.assertEqual(old.called, decode is not None)
                self.assertIsNone(archive.index)
                self.assertTrue(archive.withdrawn and archive.dropped)
                self.assertFalse((self.root / name).exists())

    def test_files_told_of_are_checked_where_no_index_was_left(self) -> None:
        archive = OwnArchive(self.root / "out")
        self.build(archive.search)
        archive.told = True  # As after a half hour, where a later one failed.
        with (
            patch.object(replay, "_decode", side_effect=JobError("invalid_video")),
            self.assertRaises(JobError),
        ):
            archive.checked()
        self.assertTrue(archive.withdrawn)

    def test_only_a_reading_to_the_end_counts_as_the_whole_film(self) -> None:
        for name, looks, whole in (("cut", 3, False), ("all", None, True)):
            source = media.probe(0, feed(self.movie))
            with self.subTest(name), closing(media.decode(source)) as film:
                self.assertEqual(sum(1 for _ in islice(film, looks)) > 0, True)
                self.assertEqual(source.whole, whole)
        report: list[int] = []
        source = media.probe(0, feed(self.movie))
        collect([source], None, False, read=report.append)
        self.assertEqual(report, [0])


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
        self.assertEqual(decode(self.out / "0.mp4") + decode(self.out / "1.mp4"), list(range(401)))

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
                with (
                    patch.object(replay, "_local", wraps=_local) as local,
                    patch("processor.replay_plan._copyable", return_value=False),
                ):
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
