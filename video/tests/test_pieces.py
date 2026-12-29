"""A half hour cut into the replay's parts and put together again, on drawn film."""

from __future__ import annotations

import itertools
import json
import os
import re
import subprocess
import tempfile
import unittest
from fractions import Fraction
from http.client import HTTPConnection
from io import BytesIO
from pathlib import Path
from threading import Thread
from unittest.mock import Mock, patch

from test_vision import COLORS, make_video

from livebarn.planning import Block, Recording
from processor.media import _trim
from processor.pieces import Arrivals, Film, inputs
from processor.pieces import Block as Half
from processor.replay import build_replay
from processor.server import Server
from vision import process
from vision.media import VisionError, probe

SECONDS = 65
# Every seventh picture comes late: times that no rate describes.
UNEVEN = "setpts='(N+if(mod(N,7),0,0.4))/30/TB'"


def film(
    path: Path, uneven: bool = False, seconds: int = SECONDS, rate: str = "30", reordered: int = 0
) -> None:
    """H.264 High with a key picture every 1.07 s and sound. A league game's cameras reorder
    two pictures; the other films here reorder none."""
    command = ["ffmpeg", "-nostdin", "-v", "error"]
    command += ["-f", "lavfi", "-i", f"testsrc2=s=640x320:r={rate}:d={seconds}"]
    command += ["-f", "lavfi", "-i", f"sine=d={seconds}"]
    if uneven:
        command += [
            "-vf",
            UNEVEN,
            "-fps_mode",
            "passthrough",
            "-enc_time_base",
            "1/90000",
            # Older ffmpeg leaves the last of them without a length.
            "-bsf:v",
            "setts=duration=3000",
        ]
    command += ["-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high"]
    command += ["-pix_fmt", "yuv420p", "-bf", str(reordered), "-g", "32", "-keyint_min", "32"]
    command += ["-sc_threshold", "0", "-video_track_timescale", "90000"]
    command += ["-c:a", "aac", "-shortest", str(path)]
    subprocess.run(command, check=True)


def pictures(path: Path, offset: float) -> list[tuple[int, str]]:
    """The hash of every decoded picture and its time, as the search counts it."""
    source = probe(
        0, {"path": str(path), "angle": "rink", "offset": offset}, ordered=True
    )
    lines = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-copyts",
            "-i",
            str(path),
            "-map",
            "0:v:0",
        ]
        + [
            "-fps_mode",
            "passthrough",
            "-enc_time_base",
            "demux",
            "-f",
            "framehash",
            "pipe:1",
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.splitlines()
    base = next(Fraction(x.split(": ")[1]) for x in lines if x.startswith("#tb 0"))
    rows = [[c.strip() for c in x.split(",")] for x in lines if not x.startswith("#")]
    first = int(rows[0][2])
    ticks = base / source.time_base
    source.origin = int(first * ticks)
    return [(source.measured_us(int(int(r[2]) * ticks)), r[-1]) for r in rows]


def replay(root: Path, raw: list[dict], seconds: int) -> tuple[list[dict], list[int]]:
    job = {
        "startsAt": 0,
        "endsAt": seconds,
        "level": "own",
        "kind": "game",
        "feeds": [],
    }
    job["recording"] = {"view": "pano"}
    sources: list[int] = []
    index = build_replay(raw, job, [], root / "replay", sources=sources)
    assert index
    return index["parts"], sources


def trimmed(root: Path, original: Path, half: int = 0, seconds: int = SECONDS) -> dict:
    """The file the search reads today: the download without its sound."""
    copy = root / f"download-{half}.mp4"
    copy.write_bytes(original.read_bytes())
    block = Block(0, seconds * 1000, 0, seconds * 1000)
    item = Recording(copy, block, copy.stat().st_size, "", 30)
    return _trim(item, root / f"rink-{half}.mp4", 0, 2**30, pano=True)


def send(into: Film, n: int, part: dict, data: bytes, block: int, last: bool) -> int:
    headers = {
        "X-Hone-Block": str(block),
        "X-Hone-At": f"{part['start']:.6f}",
        "X-Hone-Seconds": f"{part['seconds']:.6f}",
        **({"X-Hone-Last": "1"} if last else {}),
    }
    return into.put(n, headers, len(data), BytesIO(data))


class Parts(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))

    def exam(self, uneven: bool = False, rate: str = "30") -> None:
        original = self.root / "original.mp4"
        film(original, uneven, rate=rate)
        raw = trimmed(self.root, original)
        parts, _ = replay(self.root, [raw], SECONDS)
        self.assertGreaterEqual(len(parts), 3)
        into = Film([Half(0, SECONDS)], self.root / "film")
        # Four in hand: any order.
        for n in [*range(1, len(parts)), 0]:
            data = (self.root / "replay" / f"{n}.mp4").read_bytes()
            self.assertEqual(send(into, n, parts[n], data, 0, n == len(parts) - 1), 204)
        self.assertEqual(into.have, len(parts))
        (joined,) = inputs(into)
        expected = pictures(original, 0)
        self.assertGreater(len(expected), SECONDS * 29)
        steps = [b[0] - a[0] for a, b in itertools.pairwise(expected)]
        self.assertEqual(max(steps) - min(steps) > 5000, uneven)
        self.assertEqual(pictures(Path(joined["path"]), joined["offset"]), expected)

    def test_pictures_and_times_of_a_joined_half_hour_are_the_originals(self) -> None:
        self.exam()

    def test_uneven_times_are_kept(self) -> None:
        self.exam(uneven=True)

    def test_a_rate_no_microsecond_holds_is_kept(self) -> None:
        self.exam(rate="30000/1001")


def unnamed(result: dict) -> str:
    """Without the random name of the folder the clips went to."""
    return re.sub(r"vision-[^/]+", "vision", json.dumps(result))


class Search(unittest.TestCase):
    """What the search finds does not depend on when a half hour is there."""

    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {"HONE_YOLOX_PATH": ""}))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.paths = [self.root / f"{i}.mp4" for i in range(3)]
        make_video(self.paths[0])
        make_video(self.paths[1], blue=True)
        make_video(self.paths[2], frames=range(8, 40))
        self.options = {
            "maxClips": 6,
            "kind": "game",
            "level": "own",
            "gameSeconds": 40,
        }
        self.options |= {"jerseyColors": COLORS, "providerStart": 0, "coverage": "full"}

    def search(self, count: int, present: int | None, name: str) -> tuple:
        rows: list = []
        asked: list[int] = []
        paths = self.paths[:count]
        inputs = [
            {"path": str(path), "angle": "rink", "offset": 10.0 * i}
            if present is None or i < present
            else {"angle": "rink", "offset": 10.0 * i, "seconds": 3.2}
            for i, path in enumerate(paths)
        ]

        def arriving():
            for i in range(present or 0, count):
                asked.append(sum(1 for row in rows if row[0] == i - 1))
                yield {"path": str(paths[i]), "offset": 10.0 * i}

        result = process(
            inputs,
            self.root / name,
            self.options,
            observe=lambda *row: rows.append(row),
            export_in=3000,
            **({} if present is None else {"arriving": arriving()}),
        )
        self.assertEqual([x["path"] for x in inputs], [str(p) for p in paths])
        # The clips carry random names: their bytes in the order of the answer.
        clips = [(self.root / name / c["path"]).read_bytes() for c in result["clips"]]
        return unnamed(result), rows, clips, asked

    def test_one_two_and_three_half_hours_give_the_same_bytes(self) -> None:
        for count in (1, 2, 3):
            whole = self.search(count, None, f"there-{count}")
            self.assertEqual({row[0] for row in whole[1]}, set(range(count)))
            self.assertTrue(whole[2])
            for present in range(min(count, 2)):
                with self.subTest(count=count, present=present):
                    later = self.search(count, present, f"later-{count}-{present}")
                    self.assertEqual(later[:3], whole[:3])
                    # After the first, each is asked for only once the one before it has been
                    # searched. The first also times the looks, before anything is searched.
                    self.assertEqual(len(later[3]), count - present)
                    self.assertTrue(all(later[3][1:]), later[3])

    def test_a_half_hour_that_never_comes_ends_the_search(self) -> None:
        order = Arrivals(1)
        order.fail(VisionError("incomplete", 0))
        with self.assertRaisesRegex(VisionError, "incomplete"):
            process(
                [{"angle": "rink", "offset": 0.0, "seconds": 3.2}],
                self.root / "never",
                self.options,
                arriving=inputs(order),
            )


def ask(
    server: Server, method: str, path: str, body: bytes | None, headers: dict
) -> tuple:
    connection = HTTPConnection(*server.server_address, timeout=10)
    try:
        connection.request(method, path, body, headers)
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


class Uploads(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.film = Film([Half(0, 40), Half(1800, 20)], self.root / "film", wait=0.05)

    def put(self, n: int, data: bytes = b"part", block: int = 0, **headers: str) -> int:
        values = {"X-Hone-Block": str(block), "X-Hone-At": "0", "X-Hone-Seconds": "20"}
        return self.film.put(n, values | headers, len(data), BytesIO(data))

    def test_a_part_is_taken_once(self) -> None:
        self.assertEqual(self.put(1, **{"X-Hone-At": "20"}), 204)
        self.assertEqual(self.film.have, 0)
        self.assertEqual(self.put(0), 204)
        self.assertEqual(self.put(0), 204)
        self.assertEqual(self.put(0, b"else"), 409)
        self.assertEqual(self.film.path(0).read_bytes(), b"part")
        self.assertEqual(self.film.have, 2)

    def test_what_is_no_part_is_refused(self) -> None:
        self.assertEqual(self.put(0, block=2), 400)
        self.assertEqual(self.put(1024), 400)
        self.assertEqual(self.put(0, **{"X-Hone-Seconds": "90"}), 400)
        self.assertEqual(self.put(0, **{"X-Hone-Last": "2"}), 400)
        short = self.film.put(
            0,
            {"X-Hone-Block": "0", "X-Hone-At": "0", "X-Hone-Seconds": "20"},
            8,
            BytesIO(b"four"),
        )
        self.assertEqual(short, 400)
        self.assertEqual((self.film.have, self.film.path(0).exists()), (0, False))

    def test_a_part_lies_where_its_half_hour_and_its_neighbours_leave_room(self) -> None:
        last = {"X-Hone-Last": "1"}
        for n, block, at, more in (
            (0, 0, "1", {}),  # Not where the first half hour begins.
            (0, 1, "1800", {}),  # Not the first half hour.
            (0, 0, "5000", {}),
            (0, 0, "0", last),  # The half hour is longer.
            (0, 0, "30", {}),  # Past its end.
        ):
            with self.subTest(n=n, block=block, at=at):
                self.assertEqual(self.put(n, block=block, **{"X-Hone-At": at}, **more), 400)
        self.assertEqual(self.put(0), 204)
        self.assertEqual(self.put(1, **{"X-Hone-At": "19"}), 400)
        self.assertEqual(self.put(1, block=1, **{"X-Hone-At": "1800"}), 400)
        self.assertEqual(self.put(1, **{"X-Hone-At": "20"}, **last), 204)
        # After the last of a half hour comes the next one, from its start.
        self.assertEqual(self.put(2, **{"X-Hone-At": "20"}), 400)
        self.assertEqual(self.put(2, block=1, **{"X-Hone-At": "1801"}), 400)
        self.assertEqual(self.put(2, block=1, **{"X-Hone-At": "1800"}, **last), 204)
        self.assertEqual(self.put(3, block=1, **{"X-Hone-At": "1800"}), 400)
        self.assertEqual(self.film.have, 3)
        self.assertEqual({p.name for p in self.film.folder.iterdir()}, {"0.mp4", "1.mp4", "2.mp4"})

    def test_a_part_comes_again_while_its_broken_upload_still_hangs(self) -> None:
        test, answers = self, []

        class Hanging(BytesIO):
            def read(self, size: int | None = -1) -> bytes:
                if self.tell():
                    answers.append(test.put(0))
                    return b""
                return super().read(2)

        headers = {"X-Hone-Block": "0", "X-Hone-At": "0", "X-Hone-Seconds": "20"}
        self.assertEqual(self.film.put(0, headers, 4, Hanging(b"part")), 400)
        self.assertEqual((answers, self.film.have), ([204], 1))
        self.assertEqual(self.film.path(0).read_bytes(), b"part")
        self.assertEqual(len(list(self.film.folder.iterdir())), 1)

    def whole(self, data: bytes) -> None:
        self.assertEqual(self.put(0, data), 204)
        last = {"X-Hone-At": "20", "X-Hone-Last": "1"}
        self.assertEqual(self.put(1, data, **last), 204)

    def test_a_list_is_no_part(self) -> None:
        self.whole(b"ffconcat version 1.0\nfile 0.mp4\nfile 0.mp4\n")
        with (
            patch("vision.media._run", side_effect=AssertionError("opened")),
            self.assertRaisesRegex(VisionError, "invalid_video"),
        ):
            self.film.wait(0)

    def test_a_failed_join_leaves_no_file_and_ends_the_film(self) -> None:
        def broken(command: list[str], *_: object) -> None:
            Path(command[-1]).write_bytes(b"half")
            raise VisionError("invalid_video", 0)

        self.whole(b"\0\0\0\x18ftypisom")
        with (
            patch("vision.media._run", side_effect=broken),
            self.assertRaisesRegex(VisionError, "invalid_video"),
        ):
            self.film.wait(0)
        self.assertFalse((self.film.folder / "rink-0.mp4").exists())
        self.assertEqual(self.put(2, block=1, **{"X-Hone-At": "1800"}), 409)

    def test_a_joined_file_past_its_parts_size_is_refused(self) -> None:
        def grown(command: list[str], *_: object) -> None:
            most = int(command[command.index("-fs") + 1])
            with open(command[-1], "wb") as file:
                file.truncate(most)

        self.whole(b"\0\0\0\x18ftypisom")
        with (
            patch("vision.media._run", side_effect=grown),
            self.assertRaisesRegex(VisionError, "invalid_video"),
        ):
            self.film.wait(0)

    def test_a_full_disk_is_seen_before_the_join(self) -> None:
        self.whole(b"\0\0\0\x18ftypisom")
        with (
            patch("processor.pieces.shutil.disk_usage", return_value=Mock(free=1024)),
            patch("processor.pieces.join", side_effect=AssertionError("joined")),
            self.assertRaisesRegex(VisionError, "media_io"),
        ):
            self.film.wait(0)

    def test_the_program_takes_parts_and_says_how_many_it_has(self) -> None:
        with Server(("127.0.0.1", 0), "test", self.root) as server:
            server.film = self.film
            server.status = {"state": "running"}
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                headers = {"Authorization": "Bearer test", "x-hone-block": "0"}
                headers |= {"x-hone-at": "0", "X-HONE-SECONDS": "20"}
                self.assertEqual(
                    ask(server, "PUT", "/film/0", b"part", headers)[0], 204
                )
                status = ask(server, "GET", "/status", None, headers)[1]
                self.assertEqual(json.loads(status)["film"], {"have": 1})
            finally:
                server.shutdown()
                thread.join()

    def test_a_half_hour_without_its_last_part_is_waited_for_only_so_long(self) -> None:
        self.put(0)
        with self.assertRaisesRegex(VisionError, "incomplete"):
            next(inputs(self.film))
