"""The search's pace: it only slows down, and ends with what it has seen."""

from __future__ import annotations

import itertools
import subprocess
import tempfile
import unittest
from collections.abc import Callable
from fractions import Fraction
from pathlib import Path
from unittest.mock import Mock, call, patch

from processor import screening
from vision import index, media, screen
from vision import pace as rules
from vision.pace import Pace, last, ranking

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


def decoded(
    stamps: list[int], tick: float, rates: tuple[float, ...]
) -> list[tuple[int, None]]:
    """What the decoder keeps: the first picture of each rate's bins."""
    kept, prior = [], [-1] * len(rates)
    for pts in stamps:
        bins = [int((pts - stamps[0]) * tick * rate + 1e-5) for rate in rates]
        if any(b > p for b, p in zip(bins, prior, strict=True)):
            kept.append((pts, None))
            prior = bins
    return kept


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
        self.assertEqual(p.clips(40), 4)
        clock.now = 5000
        self.assertEqual(p.clips(40), 1)
        self.assertEqual(last(1090, 40), 1090 - 12 * 9)

    def test_after_the_ranking_the_clips_have_its_room(self) -> None:
        clock = Clock()
        p = Pace(1090, 10, 100, clock, ranked=960, overtime=320)
        self.assertEqual((p.full, p.last), (1000, 1000))  # The search has none of it.
        clock.now = 1090
        self.assertEqual(p.clips(40), 15)

    def test_what_is_decoded(self) -> None:
        p, _ = pace()
        self.assertEqual(p.rates(23), (5,))
        self.assertEqual(p.rates(30), (5, 7.5))  # Every other 7.5 is a look at 3.75.
        p.rate = 3.75
        self.assertEqual(p.rates(30), (7.5,))
        self.assertEqual(p.rates(23), (5,))

    def test_a_slow_source_is_looked_at_as_often_whatever_the_pace(self) -> None:
        p, _ = pace()
        p.rate = 3.75
        self.assertEqual((p.rate_of(23), p.rate_of(30)), (5, 3.75))

    def test_the_ranking_keeps_its_time(self) -> None:
        # 960 s of the game are ranked: ten waves, five for half of it.
        clock = Clock()
        p = Pace(10_000, 10, 960, clock, ranked=960)
        p.start(None)
        p.searched(480)
        clock.now = 9_711
        looks = p.looks(iter(film(1)), TICK, (5, 3.75))
        next(looks)
        self.assertIsNone(next(looks, None))
        self.assertTrue(p.cut)
        self.assertEqual(p.clips(40), 13)
        # It slows the search too: without the ranking the film would fit at 5.
        for ranked, rate in ((0, 5), (960, 3.75)):
            with self.subTest(ranked=ranked):
                slow = Pace(1_250, 10, 960, Clock(), ranked=ranked)
                slow.start(0.1)
                self.assertEqual(slow.rate, rate)

    def test_the_ranking_is_its_waves(self) -> None:
        wave = screening._PARALLEL * 4 * screen._SECONDS
        self.assertEqual(rules._WAVE_FILM, wave)
        # 28, 45 and 75 minutes: 18, 29 and 47 waves.
        for minutes, seconds in ((28, 720), (45, 1160), (75, 1880)):
            with self.subTest(minutes=minutes):
                self.assertEqual(ranking(minutes * 60), seconds)
        # Ten waves leave room for five looks a second; 600 s for them would not.
        p = Pace(1_500, 10, 960, Clock(), ranked=960)
        p.start(0.1)
        self.assertEqual(p.rate, 5)

    def test_the_recording_beside_takes_its_share_from_the_start(self) -> None:
        for look, finders, rate in (
            (1.0, 0, 5),
            (1.0, 2, 3.75),
            (1.0, 4, 5),
            (1.05, 0, 5),
            (1.05, 4, 3.75),
        ):
            with self.subTest(look=look, finders=finders):
                p, _ = pace()
                p.start(look, beside=finders)
                self.assertEqual(p.rate, rate)

    def test_no_look_beside_the_recording_is_judged(self) -> None:
        p, clock = pace(film=600)
        p.start(None, beside=2)
        clock.now = 600  # Far too slow, with the recording beside it.
        p.searched(120)
        self.assertEqual(p.rate, 5)
        p.recorded()
        clock.now = 610  # Fast from the film second reached on.
        p.searched(180)
        self.assertEqual(p.rate, 5)
        clock.now = 850  # Slow with nothing beside it.
        p.searched(240)
        self.assertEqual(p.rate, 3.75)

    def test_waiting_for_film_is_no_slow_look(self) -> None:
        for recorded in (False, True):
            with self.subTest(recorded=recorded):
                p, clock = pace(film=600)
                p.start(None, beside=2 if recorded else 0)
                clock.now = 300
                if recorded:  # In the middle of the wait.
                    p.recorded()
                    clock.now = 400
                p.waited(clock.now)
                clock.now += 50
                p.searched(60)
                self.assertEqual(p._seconds[0], 50 / 300)
                self.assertEqual(p.rate, 5)

    def test_the_end_holds_while_the_recording_is_made(self) -> None:
        p, clock = pace()
        p.start(None, beside=2)
        clock.now = 2_000
        looks = p.looks(iter(film(1)), TICK, (5, 3.75))
        next(looks)
        self.assertIsNone(next(looks, None))
        self.assertTrue(p.cut)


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

    def test_a_missing_picture_leaves_no_step_longer_than_the_replay_follows(self) -> None:
        for fps in (23.976, 24, 25, 29.97, 30, 59.94):
            stamps = [round(n * 30_000 / fps) for n in range(int(8 * fps))]
            for lost in range(1, len(stamps) - 1):
                for slowed_after in (0, 9):  # At the floor from the start, or on the way.
                    p, _ = pace()
                    p.rate = 3.75 if not slowed_after else 5
                    rates = p.rates(fps)
                    kept = decoded(stamps[:lost] + stamps[lost + 1 :], TICK, rates)
                    seen = []
                    for pts, _ in p.looks(iter(kept), TICK, rates):
                        seen.append(pts * TICK)
                        if len(seen) == slowed_after:
                            p.rate = 3.75
                    gaps = [b - a for a, b in itertools.pairwise(seen)]
                    with self.subTest(fps=fps, lost=lost, slowed_after=slowed_after):
                        self.assertGreaterEqual(min(gaps), 0.099999)
                        self.assertLessEqual(max(gaps), 0.300001)

    def test_film_of_few_pictures_a_second_stays_at_5(self) -> None:
        for fps in (16, 19, 23):
            with self.subTest(fps=fps):
                p, _ = pace()
                p.rate = 3.75
                stamps = [n * 30_000 // fps for n in range(20 * fps)]
                rates = p.rates(fps)
                looks = p.looks(iter(decoded(stamps, TICK, rates)), TICK, rates)
                gaps = [(b - a) * TICK for (a, _), (b, _) in itertools.pairwise(looks)]
                self.assertLessEqual(max(gaps), 0.300001)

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
            fewer = stamps(slow, slow.rates(source.fps))
            self.assertEqual(len(five), 20)
            self.assertEqual(len(fewer), 15)
            both, _ = pace()
            self.assertEqual(stamps(both, (5, 3.75)), five)
            both.rate = 3.75
            self.assertEqual(stamps(both, (5, 3.75)), fewer)


class Cameras(unittest.TestCase):
    def test_the_film_seen_is_that_of_the_camera_cut_short(self) -> None:
        # The net camera is seen whole. The time then runs out on the rink camera.
        def scanned(src, detector, colors, proposals, spans, observe, **hook):
            src.pace.cut = src.angle == "rink"
            spans.append((0, 4_000_000 if src.pace.cut else 10_000_000))
            return 1, b""

        with tempfile.TemporaryDirectory() as folder:
            sources = []
            for number, angle in enumerate(("goalie", "rink")):
                path = Path(folder) / angle
                path.write_text(angle)
                fields = (number, path, angle, 0, 10_000, 640, 360, Fraction(1, 1000), 30, 0)
                sources.append(media.Source(*fields))
            with patch("vision.index._index", scanned), patch("vision.index.Detector"):
                report, _ = index.collect(sources, None, True, [], pace=pace()[0])
        self.assertEqual(report["intervals"], [{"start": 0, "end": 10}])
        self.assertEqual(report["cut"], 4)

    def halves(self, scanned: Callable[..., object], clock: Clock, coming: object) -> dict:
        """The report of a search whose second half hour is still on its way."""
        search = Pace(1090, 10, 20, clock)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "rink"
            path.write_text("rink")
            fields = (0, path, "rink", 0, 10_000, 640, 360, Fraction(1, 1000), 30, 0)

            def looked(src, detector, colors, proposals, spans, observe, **hook):
                search.seen = True
                return scanned(src, spans)

            with patch("vision.index._index", looked), patch("vision.index.Detector"):
                sources = [media.Source(*fields)]
                report, _ = index.collect(
                    sources, None, True, [], pace=search, coming=index.Coming([10], coming)
                )
        self.assertTrue(search.cut)
        return report

    def test_a_search_out_of_time_asks_for_no_later_half_hour(self) -> None:
        clock = Clock()

        def scanned(src: media.Source, spans: list) -> tuple[int, bytes]:
            clock.now = 2000
            spans.append((0, 10_000_000))
            return 1, b""

        def coming():
            raise AssertionError("asked")
            yield

        self.assertEqual(self.halves(scanned, clock, coming())["cut"], 10)

    def test_a_search_whose_time_ends_while_it_waits_keeps_what_it_saw(self) -> None:
        clock = Clock()

        def scanned(src: media.Source, spans: list) -> tuple[int, bytes]:
            spans.append((0, 10_000_000))
            return 1, b""

        report = self.halves(scanned, clock, iter(()))
        self.assertEqual((report["cut"], report["seconds"]), (10, 10))

    def test_the_blank_looks_are_timed_before_the_recording_starts(self) -> None:
        order: list[str] = []
        search, _ = pace()
        detector = Mock()
        detector.return_value.look_seconds.side_effect = lambda *_: order.append("timed")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "rink"
            path.write_text("rink")
            fields = (0, path, "rink", 0, 10_000, 3840, 1080, Fraction(1, 1000), 30, 0)
            source = media.Source(*fields, panorama=Mock())
            with (
                patch("vision.index._index", return_value=(0, b"")),
                patch("vision.index.Detector", detector),
            ):
                index.collect(
                    [source],
                    None,
                    True,
                    [],
                    pace=search,
                    recording=lambda made: order.append("recording"),
                )
        self.assertEqual(order, ["timed", "recording"])
        self.assertTrue(search.beside)

    def test_numbers_are_judged_at_the_slowest_pace_with_nothing_beside(self) -> None:
        search, _ = pace(film=10)
        search.rate = 3.75
        reader = Mock()
        told: list[Callable[[], None]] = []

        def scanned(*_: object, searched: Callable[[float], None], **__: object) -> object:
            searched(1)  # Beside the recording.
            told[0]()
            searched(2)
            search.rate = 5
            searched(3)  # The pace can still go down.
            return 0, b""

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "rink"
            path.write_text("rink")
            fields = (0, path, "rink", 0, 10_000, 640, 360, Fraction(1, 1000), 30, 0)
            with (
                patch("vision.index._index", scanned),
                patch("vision.index.Detector"),
                patch("vision.index.numbers.reader", return_value=reader),
            ):
                index.collect(
                    [media.Source(*fields)], None, True, [], pace=search, recording=told.append
                )
        self.assertEqual(
            reader.searched.call_args_list,
            [call(at, 10, steady=steady) for at, steady in ((1, False), (2, True), (3, False))],
        )


if __name__ == "__main__":
    unittest.main()
