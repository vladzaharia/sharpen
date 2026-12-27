"""Stills from generated film."""

from __future__ import annotations

import io
import json
import subprocess
import tempfile
import tracemalloc
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from unittest.mock import patch

import cv2
import numpy as np
from processor import stills
from processor.director import _Camera
from reviewer.contract import Record
from vision import chip

LENS = [0.0, 20.0, 0.0]
MARK = (2500, 1100)


def movie(path: Path, image: np.ndarray) -> None:
    still = path.with_suffix(".png")
    cv2.imwrite(str(still), image)
    subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-loop", "1", "-framerate", "10"]
        + ["-i", str(still), "-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p"]
        + ["-metadata", "title=private-input", str(path)],
        check=True,
    )
    still.unlink()


def clip(key: str = "a", reads: int = 1, start: float = 0, sequence: bool = True) -> Record:
    rows = []
    for i in range(reads):
        at = round(start + 1 + i * 0.1, 3)
        read: Record = {"at": at}
        if sequence:
            read["sequence"] = {"before": round(at - 0.05, 3), "after": round(at + 0.05, 3)}
        rows.append(read)
    return {"id": key, "start": start, "end": start + 4, "reads": rows}


def segments(data: bytes) -> list[int]:
    """Marker codes of a JPEG up to its image data."""
    assert data[:2] == b"\xff\xd8" and data[-2:] == b"\xff\xd9"
    found, at = [], 2
    while data[at + 1] != 0xDA:
        assert data[at] == 0xFF
        found.append(data[at + 1])
        at += 2 + int.from_bytes(data[at + 2 : at + 4], "big")
    return found


class StillsTests(unittest.TestCase):
    pano: bytes
    flat: bytes

    @classmethod
    def setUpClass(cls) -> None:
        image = np.full((1920, 3840, 3), 40, np.uint8)
        cv2.circle(image, MARK, 40, (255, 255, 255), -1)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "0.mp4"
            movie(path, image)
            cls.pano = path.read_bytes()
            path = Path(folder) / "flat.mp4"
            movie(path, np.full((360, 640, 3), 200, np.uint8))
            cls.flat = path.read_bytes()

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.out = Path(folder.name)
        (self.out / "replay").mkdir()
        (self.out / "replay" / "0.mp4").write_bytes(self.pano)
        yaw, pitch = _Camera(tuple(LENS)).angles(*MARK)
        (self.out / "replay" / "0.json").write_text(json.dumps([[yaw, pitch, 40, 1, []]] * 20))
        (self.out / "a").write_bytes(self.flat)
        self.replay: Record = {
            "seconds": 4,
            "lens": LENS,
            "parts": [{"start": 0, "seconds": 4}],
        }

    def cut(
        self,
        clips: list[Record],
        moments: tuple[float, ...] = (),
        pano: bool = True,
        upgrade: bool = False,
        deadline: float | None = None,
    ) -> list[list[object]]:
        offered = [{"id": c["id"], "inputIndex": 0} for c in clips]
        return stills.cut(
            self.out,
            clips,
            offered,
            [{"at": at} for at in moments],
            self.replay,
            [0],
            {0} if pano else set(),
            upgrade,
            stills.Allowance(deadline),
        )

    def pictures(self, name: str, entries: list[list[object]]) -> list[bytes]:
        data = (self.out / "stills" / name).read_bytes()
        end = 0
        result = []
        for _, _, offset, length in entries:
            self.assertEqual(offset, end)
            end = offset + length
            result.append(data[offset:end])
        self.assertEqual(end, len(data))
        return result

    def test_frames_a_panorama_at_the_pose_of_the_part(self) -> None:
        row = clip()
        highlights = self.cut([row], (2.0,))
        self.assertEqual(
            [e[:2] for e in row["stills"]],
            [[1.0, "s"], [1.0, "l"], [0.95, "l"], [1.05, "l"]],
        )
        self.assertEqual([e[:2] for e in highlights], [[2.0, "s"], [2.0, "l"]])
        shapes = {"s": (216, 384, 3), "l": (720, 1280, 3)}
        for name, entries in (("clip/a", row["stills"]), ("replay", highlights)):
            for entry, data in zip(entries, self.pictures(name, entries), strict=True):
                image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
                self.assertEqual(image.shape, shapes[entry[1]])
                y, x = np.nonzero(image[..., 0] > 200)
                self.assertAlmostEqual(x.mean() / image.shape[1], 0.5, delta=0.01)
                self.assertAlmostEqual(y.mean() / image.shape[0], 0.5, delta=0.01)

    def test_pictures_carry_no_metadata(self) -> None:
        row = clip()
        self.cut([row], pano=False)
        for data in self.pictures("clip/a", row["stills"]):
            # JFIF header, quantisation, baseline frame and Huffman tables only.
            self.assertLessEqual(set(segments(data)), {0xE0, 0xDB, 0xC0, 0xC4, 0xDD})
            self.assertNotIn(b"Exif", data)
            self.assertNotIn(b"Lavc", data)

    def test_flat_film_is_only_scaled_from_the_clip(self) -> None:
        (self.out / "replay" / "0.mp4").unlink()
        row = clip()
        self.cut([row], pano=False)
        image = self.pictures("clip/a", row["stills"])[1]
        decoded = cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR)
        self.assertEqual(decoded.shape, (720, 1280, 3))
        self.assertAlmostEqual(float(decoded.mean()), 200, delta=4)

    def test_a_panorama_without_a_pose_has_no_picture(self) -> None:
        cases = {
            "no map": lambda: (self.out / "replay" / "0.json").unlink(),
            "plain part": lambda: self.replay["parts"][0].update(plain=True),
            "no lens": lambda: self.replay.pop("lens"),
        }
        for name, spoil in cases.items():
            with self.subTest(name):
                self.setUp()
                spoil()
                row = clip()
                self.assertEqual(self.cut([row], (2.0,)), [])
                self.assertNotIn("stills", row)

    def test_an_upgrade_pictures_flat_clips_only(self) -> None:
        row = clip()
        self.cut([row], pano=False, upgrade=True)
        self.assertEqual(len(row["stills"]), 4)
        self.setUp()
        (self.out / "a").write_bytes(self.pano)
        row = clip()
        self.cut([row], pano=False, upgrade=True)
        self.assertNotIn("stills", row)

    def test_caps_the_moments_of_a_clip_and_keeps_reads_first(self) -> None:
        row = clip(reads=10)
        self.cut([row], pano=False)
        sizes = [e[1] for e in row["stills"]]
        self.assertEqual((sizes.count("s"), sizes.count("l")), (10, 12))
        self.assertEqual(len({e[0] for e in row["stills"]}), stills.MAX_MOMENTS)

    def test_a_pack_stays_inside_its_limit(self) -> None:
        row = clip()
        with patch.object(stills, "CLIP_PACK", 5000):
            self.cut([row], pano=False)
        self.assertLessEqual((self.out / "stills" / "clip" / "a").stat().st_size, 5000)

    def test_stops_at_the_allowance_and_the_deadline(self) -> None:
        row = clip()
        self.cut([row], pano=False, deadline=monotonic() + 30)
        self.assertNotIn("stills", row)
        self.setUp()
        with patch.object(stills, "ALLOWANCE", 0):
            self.assertEqual(self.cut([row], (2.0,)), [])
        self.assertNotIn("stills", row)
        # What was cut before the allowance ran out is kept.
        self.setUp()
        rows = [clip(), clip("b")]
        (self.out / "b").write_bytes(self.flat)
        clock = iter([0.0] * 8)
        # The clock counts looks, so one movie at a time.
        with (
            patch.object(chip, "TOGETHER", 1),
            patch.object(stills, "monotonic", lambda: next(clock, 1e9)),
        ):
            self.cut(rows, pano=False)
        self.assertIn(sum(len(r.get("stills", [])) for r in rows), range(1, 8))

    def test_all_stills_of_a_job_share_one_allowance(self) -> None:
        now = [0.0]
        with patch.object(stills, "monotonic", lambda: now[0]):
            allowance = stills.Allowance(500.0)
            with allowance as until:
                self.assertEqual(until, 120)
                now[0] = 50
                with allowance as beside:  # Drawn together: the same end.
                    self.assertEqual(beside, 120)
                    now[0] = 70
            now[0] = 300  # Nothing was drawn meanwhile.
            with allowance as until:
                self.assertEqual(until, 350)
                now[0] = 350
            with allowance as until:
                self.assertEqual(until, 350)
            row = clip()
            self.assertEqual(
                stills.draw(self.out, row, {"inputIndex": 0}, self.replay, [0], set(), allowance),
                [],
            )
            now[0] = 0
            with stills.Allowance(100.0) as until:
                self.assertEqual(until, 40)

    def test_broken_film_costs_only_its_own_pictures(self) -> None:
        (self.out / "b").write_bytes(b"not film")
        rows = [clip(), clip("b")]
        self.cut(rows, pano=False)
        self.assertEqual(len(rows[0]["stills"]), 4)
        self.assertNotIn("stills", rows[1])


def footage(path: Path, frames: int, size: str = "320x180", *extra: str) -> Path:
    subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi"]
        + ["-i", f"testsrc2=size={size}:rate=10", "-frames:v", str(frames)]
        + ["-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", *extra, str(path)],
        check=True,
    )
    return path


class FrameTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.root = Path(self.enterContext(TemporaryDirectory()))

    def pack(self, name: str = "pack", limit: int = 1 << 30) -> stills._Pack:
        return stills._Pack(self.root / name, limit, [])

    def wants(
        self, film: Path, pack: stills._Pack, ats: list[float], sizes: str = "s"
    ) -> list[stills._Want]:
        return [stills._Want(0, film, at, None, pack, at, sizes) for at in ats]

    def render(self, wants: list[stills._Want]) -> None:
        stills._render(wants, stills.monotonic() + 600)

    def picture(self, pack: stills._Pack, n: int) -> np.ndarray:
        _, _, start, length = pack.entries[n]
        data = pack.path.read_bytes()[start : start + length]
        return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)

    def test_two_hundred_frames_need_the_memory_of_a_few(self) -> None:
        film = footage(self.root / "long.mp4", 200, "1920x960")
        pack = self.pack()
        tracemalloc.start()
        try:
            self.render(self.wants(film, pack, [i / 10 for i in range(200)]))
            _, peak = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()
        self.assertEqual(len(pack.entries), 200)
        self.assertLess(peak, 8 * 1920 * 960 * 3, f"peak {peak}")

    def test_a_later_start_gives_the_pictures_of_a_read_from_the_beginning(self) -> None:
        film = footage(self.root / "keys.mp4", 60, "320x180", "-g", "8", "-bf", "2")
        for name, start in (("keys.mp4", None), ("late.mp4", "7.5")):
            movie = self.root / name
            if start:  # A film whose clock does not begin at zero.
                subprocess.run(
                    ["ffmpeg", "-v", "error", "-i", str(film), "-c", "copy"]
                    + ["-output_ts_offset", start, str(movie)],
                    check=True,
                )
            every = [i / 10 for i in range(60)]
            whole = {
                seeks[0]: frame
                for seeks, frame in stills._frames(movie, every, stills.monotonic() + 600)
            }
            self.assertEqual(len(whole), 60)
            for seeks in ([4.5, 5.9], [2.3], [0.0, 3.1]):
                got = list(stills._frames(movie, seeks, stills.monotonic() + 600))
                self.assertEqual([s for s, _ in got], [[s] for s in seeks], name)
                for (at,), frame in got:
                    np.testing.assert_array_equal(frame, whole[at], f"{name} {at}")

    def test_each_time_gets_its_own_frame_and_two_wants_may_share_one(self) -> None:
        film = footage(self.root / "film.mp4", 30)
        pack = self.pack()
        self.render(self.wants(film, pack, [2.0, 0.0, 1.05, 1.0]))
        self.assertEqual([e[0] for e in pack.entries], [2.0, 0.0, 1.05, 1.0])
        np.testing.assert_array_equal(self.picture(pack, 2), self.picture(pack, 3))
        self.assertFalse(np.array_equal(self.picture(pack, 0), self.picture(pack, 1)))

    def test_several_movies_at_a_time_fill_the_packs_the_same(self) -> None:
        films = [footage(self.root / f"{i}.mp4", 10 * i) for i in range(1, 5)]
        made = []
        for count in (1, 5):
            shared, own = self.pack(f"shared-{count}", 40_000), self.pack(f"own-{count}")
            wants = [w for film in films for w in self.wants(film, shared, [0.5, 0.0], "sl")]
            wants += self.wants(films[0], own, [0.3])
            with patch.object(chip, "TOGETHER", count):
                self.render(wants)
            made.append([(p.entries, p.path.read_bytes()) for p in (shared, own)])
        self.assertGreater(len(made[0][0][0]), 1)
        self.assertLess(len(made[0][0][0]), 16)
        self.assertEqual(made[0], made[1])

    def test_a_full_pack_keeps_the_first_wants_not_the_earliest_times(self) -> None:
        film = footage(self.root / "film.mp4", 30)
        whole = self.pack("whole")
        self.render(self.wants(film, whole, [2.0, 1.0, 0.0]))
        pack = self.pack(limit=whole.entries[0][3] + whole.entries[1][3])
        self.render(self.wants(film, pack, [2.0, 1.0, 0.0]))
        self.assertEqual([e[0] for e in pack.entries], [2.0, 1.0])

    def test_the_deadline_stops_the_decoder_and_keeps_what_was_drawn(self) -> None:
        film = footage(self.root / "film.mp4", 100)
        pack, now = self.pack(), [0.0]
        children: list[subprocess.Popen[bytes]] = []
        encode, popen = stills.encode, subprocess.Popen

        def slow(image: stills.Image) -> bytes:
            now[0] += 1
            return encode(image)

        def spy(*args: object, **kw: object) -> subprocess.Popen[bytes]:
            children.append(popen(*args, **kw))  # type: ignore[call-overload]
            return children[-1]

        with (
            patch("processor.stills.monotonic", lambda: now[0]),
            patch("processor.stills.encode", slow),
            patch("subprocess.Popen", spy),
        ):
            stills._render(self.wants(film, pack, [i / 10 for i in range(100)]), 3.0)
        self.assertEqual([e[0] for e in pack.entries], [0.0, 0.1, 0.2])
        self.assertIsNotNone(children[-1].returncode)

    def test_a_broken_movie_costs_only_its_own_pictures(self) -> None:
        whole = footage(self.root / "whole.mp4", 100, "320x180", "-movflags", "+faststart")
        cut = self.root / "cut.mp4"
        cut.write_bytes(whole.read_bytes()[: whole.stat().st_size // 2])
        bad = self.root / "bad.mp4"
        bad.write_bytes(b"not a movie")
        pack = self.pack()
        ats = [0.0, 1.0, 9.9]
        self.render(
            self.wants(bad, pack, ats) + self.wants(cut, pack, ats) + self.wants(whole, pack, ats)
        )
        self.assertEqual([e[0] for e in pack.entries][-3:], ats)
        self.assertIn(len(pack.entries), (5, 6))

    def test_a_frame_that_claims_too_much_is_refused_without_the_memory(self) -> None:
        tracemalloc.start()
        self.addCleanup(tracemalloc.stop)
        for claimed in (2**32 - 1, stills._FRAME + 1, 6, 0):
            self.assertIsNone(
                stills._picture(io.BytesIO(b"BM" + claimed.to_bytes(4, "little") + b"\0" * 64))
            )
        self.assertLess(tracemalloc.get_traced_memory()[1], 1024**2)

    def test_a_change_of_size_in_the_middle(self) -> None:
        parts = [
            footage(self.root / f"{i}.h264", 10, size)
            for i, size in enumerate(("320x180", "640x640"))
        ]
        joined = self.root / "joined.h264"
        joined.write_bytes(b"".join(p.read_bytes() for p in parts))
        film = self.root / "film.mp4"
        subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-r", "10", "-i", str(joined)]
            + ["-c", "copy", str(film)],
            check=True,
        )
        pack = self.pack()
        self.render(self.wants(film, pack, [0.0, 1.5], "l"))
        self.assertEqual(len(pack.entries), 2)
        self.assertFalse(np.array_equal(self.picture(pack, 0), self.picture(pack, 1)))


if __name__ == "__main__":
    unittest.main()
