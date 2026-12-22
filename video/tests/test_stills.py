"""Stills from generated film."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from time import monotonic
from unittest.mock import patch

import cv2
import numpy as np
from processor import stills
from processor.director import _Camera
from reviewer.contract import Record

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
            deadline,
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
        with patch.object(stills, "monotonic", lambda: next(clock, 1e9)):
            self.cut(rows, pano=False)
        self.assertIn(sum(len(r.get("stills", [])) for r in rows), range(1, 8))

    def test_broken_film_costs_only_its_own_pictures(self) -> None:
        (self.out / "b").write_bytes(b"not film")
        rows = [clip(), clip("b")]
        self.cut(rows, pano=False)
        self.assertEqual(len(rows[0]["stills"]), 4)
        self.assertNotIn("stills", rows[1])


if __name__ == "__main__":
    unittest.main()
