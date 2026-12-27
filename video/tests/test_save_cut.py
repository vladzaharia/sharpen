"""The cut that keeps only the allowed time of a half hour. Every film here is drawn."""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from livebarn import Block
from processor import cut as cutting
from processor.cut import CutError, cut

RED, BLUE = "red", "blue"


class Drawn(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def draw(self, name: str, *colours: tuple[str, float], rate: int = 10) -> Path:
        """A film with sound, one colour after another, and a whole picture every second."""
        path = self.root / name
        inputs = [
            word
            for colour, seconds in colours
            for word in ("-f", "lavfi", "-i", f"color={colour}:s=64x64:r={rate}:d={seconds}")
        ]
        total = sum(seconds for _, seconds in colours)
        subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", *inputs, "-f", "lavfi", "-i", f"sine=r=8000:d={total}",
             "-filter_complex", f"{''.join(f'[{n}:v]' for n in range(len(colours)))}concat=n={len(colours)}[v]",
             "-map", "[v]", "-map", f"{len(colours)}:a", "-c:v", "libx264", "-g", "10", "-bf", "2",
             "-pix_fmt", "yuv420p", "-metadata", "title=Rink", str(path)],
            check=True,
        )  # fmt: skip
        return path

    def colours(self, path: Path) -> list[str]:
        """Every stored picture, also those a player would skip."""
        data = subprocess.run(
            ["ffmpeg", "-v", "error", "-ignore_editlist", "1", "-i", str(path), "-vf", "scale=1:1",
             "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            check=True, stdout=subprocess.PIPE,
        ).stdout  # fmt: skip
        return [RED if data[n] > data[n + 2] else BLUE for n in range(0, len(data), 3)]


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg is missing")
class CutTest(Drawn):
    def test_only_the_game_is_kept_and_without_sound(self):
        first = self.draw("first.mp4", (RED, 3.5), (BLUE, 4.5))
        second = self.draw("second.mp4", (BLUE, 4), (RED, 3))
        pieces = [self.root / "1-0.mp4", self.root / "1-1.mp4"]
        begins, length = cut(first, Block(0, 8000, 3500, 8000), pieces[0])
        self.assertGreaterEqual(begins, 3.5)
        self.assertAlmostEqual(begins + length, 8.0, delta=0.2)
        cut(second, Block(8000, 15000, 0, 4000), pieces[1])
        for path in pieces:
            self.assertEqual(set(self.colours(path)), {BLUE})
        self.assertGreaterEqual(len(self.colours(pieces[0])) + len(self.colours(pieces[1])), 75)
        film = pieces[0]
        facts = json.loads(
            subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type:format_tags", "-of", "json", str(film)],
                check=True, stdout=subprocess.PIPE,
            ).stdout
        )  # fmt: skip
        self.assertEqual([stream["codec_type"] for stream in facts["streams"]], ["video"])
        self.assertNotIn("title", facts["format"].get("tags", {}))

    def test_a_picture_from_before_that_is_stored_behind_the_first_is_no_start(self):
        """A player skips it, but a copy would hold it."""
        stored = [
            cutting.Picture(*facts)
            for facts in (
                (0, 0, True, "a"),
                (4.0, 1, True, "b"),
                (3.4, 2, False, "c"),
                (5.0, 3, True, "d"),
            )
        ]
        self.assertEqual(cutting._first_picture(stored, 3.5), 3)
        self.assertEqual(cutting._first_picture(stored[:2], 3.5), 1)
        for start in (5.1, -21):
            with self.subTest(start), self.assertRaisesRegex(CutError, "no picture to start from"):
                cutting._first_picture(stored if start > 0 else stored[1:], start)

    def test_a_copy_with_hidden_pictures_from_before_is_refused(self):
        """ffmpeg's quick way steps back to an earlier picture and only tells the player to skip it."""
        film = self.draw("first.mp4", (RED, 3.5), (BLUE, 4.5))
        real = cutting._run

        def quick(tool, words, seconds):
            if tool == "ffmpeg":
                place = words.index("-ss")
                start = words.index("-i")
                words = [*words[:start], "-ss", "3.4", *words[start:place], *words[place + 2 :]]
            return real(tool, words, seconds)

        piece = self.root / "1-0.mp4"
        with (
            mock.patch.object(cutting, "_run", quick),
            self.assertRaisesRegex(CutError, "is not the game"),
        ):
            cut(film, Block(0, 8000, 3500, 8000), piece)
        self.assertIn(RED, self.colours(piece))
