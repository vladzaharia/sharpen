"""The search's pace: it only slows down, and ends with what it has seen."""

from __future__ import annotations

import itertools
import subprocess
import tempfile
import unittest
from pathlib import Path

from vision import media
from vision.pace import Pace, last

TICK = 1 / 30_000  # A 29.97 picture film: 1001 ticks a picture.


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def pace(film: float = 100, export_by: float = 1090, clips: int = 10) -> tuple[Pace, Clock]:
    clock = Clock()
    return Pace(export_by, clips, film, clock), clock


def film(seconds: int) -> list[tuple[int, None]]:
    return [(n * 1001, None) for n in range(seconds * 30_000 // 1001)]


class Rates(unittest.TestCase):
    def test_blank_looks_choose_the_start(self) -> None:
        for look, rate in ((None, 5), (0.5, 5), (2.0, 3.75)):
            with self.subTest(look=look):
                p, _ = pace()
                p.start(look)
                self.assertEqual(p.rate, rate)

    def test_each_film_minute_may_slow_the_search_and_never_speeds_it_up(self) -> None:
        p, clock = pace(film=600)
        p.start(None)
        clock.now = 60  # A fifth of a second a look: ten minutes of film fit.
        p.searched(60)
        self.assertEqual(p.rate, 5)
        clock.now = 600
        p.searched(90)  # Half a minute on: nothing is worked out.
        self.assertEqual(p.rate, 5)
        p.searched(120)
        self.assertEqual(p.rate, 3.75)
        clock.now = 601
        p.searched(180)
        self.assertEqual(p.rate, 3.75)

    def test_clips_are_held_to_the_time_left(self) -> None:
        p, clock = pace()
        self.assertEqual(p.clips(40), 40)
        clock.now = 1000
        self.assertEqual(p.clips(40), 10)
        clock.now = 5000
        self.assertEqual(p.clips(40), 1)
        self.assertEqual(last(1090, 40), 1090 - 12 * 9)

    def test_what_is_decoded(self) -> None:
        p, _ = pace()
        self.assertEqual(p.rates(14), (5,))
        self.assertEqual(p.rates(30), (5, 3.75))
        p.rate = 3.75
        self.assertEqual(p.rates(30), (3.75,))


class Looks(unittest.TestCase):
    def test_a_change_of_rate_leaves_no_wider_or_closer_look(self) -> None:
        p, _ = pace()
        seen = []
        for pts, _image in p.looks(iter(film(20)), TICK, (5, 3.75)):
            seen.append(pts * TICK)
            if len(seen) == 27:
                p.rate = 3.75
        gaps = [b - a for a, b in itertools.pairwise(seen)]
        self.assertGreater(min(gaps), 0.16)
        self.assertLess(max(gaps), 0.30001)
        self.assertEqual(sum(t < 4 for t in seen), 20)
        self.assertEqual(sum(8 <= t < 16 for t in seen), 30)
        self.assertFalse(p.cut)

    def test_it_ends_when_time_is_up_after_at_least_one_look(self) -> None:
        p, clock = pace()
        clock.now = 5000
        self.assertEqual(len(list(p.looks(iter(film(4)), TICK, (5, 3.75)))), 1)
        self.assertTrue(p.cut)

    def test_one_decode_holds_both_rates(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "film.mp4"
            subprocess.run(
                [
                    *("ffmpeg", "-v", "error", "-f", "lavfi", "-i"),
                    "testsrc2=size=320x240:rate=30000/1001:duration=4",
                    *("-pix_fmt", "yuv420p", str(path)),
                ],
                check=True,
                timeout=60,
            )
            source = media.probe(0, {"path": str(path), "angle": "rink", "offset": 0})

            def stamps(p: Pace | None, rates: tuple[float, ...] = ()) -> list[int]:
                source.pace = p
                frames = media.decode(source)
                if p is not None:
                    frames = p.looks(frames, float(source.time_base), rates)
                return [pts for pts, _ in frames]

            five = stamps(None)
            slow, _ = pace()
            slow.rate = 3.75
            fewer = stamps(slow, (3.75,))
            self.assertEqual(len(five), 20)
            self.assertEqual(len(fewer), 15)
            both, _ = pace()
            self.assertEqual(stamps(both, (5, 3.75)), five)
            both.rate = 3.75
            self.assertEqual(stamps(both, (5, 3.75)), fewer)


if __name__ == "__main__":
    unittest.main()
