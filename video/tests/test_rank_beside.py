"""The ranking beside the search: the same questions and plays, held and counted as after it."""

from __future__ import annotations

import json
import os
import subprocess
from collections import Counter
from collections.abc import Callable, Iterator
from concurrent.futures import wait
from contextlib import closing
from fractions import Fraction
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Lock
from typing import Any
from unittest import TestCase
from unittest.mock import patch

import numpy as np
from processor.media import Usage
from processor.screening import MINIMUM_SECONDS, Screening
from reviewer.contract import Record, ReviewError
from reviewer.providers import Paid, Question
from test_processor import START
from test_screening import order, outcome
from test_vision import make_video
from vision.index import Coming, collect
from vision.media import US, Source, probe
from vision.pace import Pace, ranking
from vision.screen import Capture, Frames, Window
from vision.selection import ScreenHint, differs, select, similar
from vision.tracking import Sample

CUES = ("rush_to_net", "shot_or_save", "outlet_opens", "steady", "reset")
WAVE = 12


def game(seconds: int) -> Record:
    windows = (seconds + 7) // 8
    return order(
        screenWindows=windows, endsAt=START + seconds, openaiMicros=(windows + 3) // 4 * 3000
    )


def drawn(index: int, offset: float, seconds: int, whole: int, angle: str = "rink") -> Source:
    fields = (index, Path("unused"), angle, round(offset * 1000), seconds * 1000, 64, 96)
    src = Source(*fields, Fraction(1, US), 5, 0)
    src.restrict(offset, whole)
    return src


def look(capture: Capture, second: int) -> None:
    """One look at `second` of the source's own film."""
    at = second * US + US // 2
    sample = Sample(at, at // 1000, {}, {}, [], b"", False)
    capture.add(sample, np.full((96, 64, 3), second % 250, np.uint8), (0.0, 0.0))


class Film(TestCase):
    """A drawn film of three half hours, the second of which holds the first once more."""

    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, HONE_YOLOX_PATH=""))
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.root = Path(self.enterContext(TemporaryDirectory()))
        make_video(self.root / "drawn.mp4")
        # The copy is written anew: only its pictures tell that it is one.
        for name, turn, crf in (("first", "", 23), ("again", "", 28), ("third", ",hflip", 23)):
            command = ["ffmpeg", "-nostdin", "-v", "error", "-stream_loop", "40"]
            command += ["-i", str(self.root / "drawn.mp4"), "-t", "120", "-an"]
            command += ["-crf", str(crf)]
            command += ["-vf", f"scale=240:136{turn}", str(self.root / f"{name}.mp4")]
            subprocess.run(command, check=True)

    def ranked(self, kept: bool) -> tuple[Counter[Any], list[Any], list[Any], Usage, int]:
        """What was asked, the hints, the plays, the money, and the windows asked early."""
        asked: Counter[Any] = Counter()
        lock, now, most = Lock(), 0, 0

        def ask(question: Question, step: str, until: float | None) -> Paid:
            nonlocal now, most
            if step == "count":
                return Paid()
            with lock:
                now += 1
                most = max(most, now)
                asked[question.name, question.text, tuple(question.pictures)] += 1
            # The answer follows from the question alone.
            said = sha256(question.text.encode() + b"".join(question.pictures)).digest()
            count = question.text.count("\nWindow ")
            votes = [(CUES[said[i] % 5], 3 + said[8 + i] % 5) for i in range(count)]
            with lock:
                now -= 1
            return Paid(100 + said[16], json.dumps(outcome(*votes)))

        sources = []
        for i, name in enumerate(("first", "again", "third")):
            feed = {"path": str(self.root / f"{name}.mp4"), "angle": "rink", "offset": 120 * i}
            src = probe(i, feed)
            src.restrict(120 * i, 360)
            sources.append(src)
        usage = Usage()
        with closing(
            Screening(self.root, game(360), usage, None, lambda: None, ask, lambda: kept)
        ) as screening:
            report, pool = collect(sources, None, True, screen=screening.frames)
            begun = screening.frames.asked // 8 + WAVE * (screening._wave is not None)
            hints = screening.rank(report)
            self.assertEqual(screening.receipt["openaiMicros"], usage.openai)
        self.assertLessEqual(most, 6)
        self.assertEqual([v["start"] for v in report["intervals"]], [0, 240])
        return asked, list(hints.items()), select(pool, 6, None, screen=hints), usage, begun

    def test_the_same_questions_and_plays_as_after_the_search(self) -> None:
        *after, late = self.ranked(kept=False)
        *beside, early = self.ranked(kept=True)
        self.assertEqual(late, 0)
        self.assertGreaterEqual(early, WAVE)
        self.assertEqual(len(after[1]), 30)
        self.assertEqual(after[0].total(), 16)
        self.assertEqual(len(after[2]), 6)
        self.assertEqual(beside, after)


class Final(TestCase):
    """When a window's pictures stay as they are."""

    def setUp(self) -> None:
        self.root = Path(self.enterContext(TemporaryDirectory()))

    def searched(
        self, sources: list[Source], whole: int, coming: Coming | None = None
    ) -> dict[tuple[int, int], int]:
        """How many windows are final at each look, by source and second of its film."""
        final = {}

        def index(src: Source, *_: Any, screen: Capture, **hook: Any) -> tuple[int, bytes]:
            for second in range(src.duration_ms // 1000):
                look(screen, second)
                final[src.index, second] = len(frames.final)
            _[3].append((src.offset_us, src.offset_us + src.duration_ms * 1000))
            return 1, bytes([src.index * 40 + i for i in range(7)])

        for src in sources:
            (self.root / str(src.index)).write_text(str(src.index))
            src.path = self.root / str(src.index)
        with (
            closing(Frames(self.root, whole)) as frames,
            patch("vision.index._index", index),
            patch("vision.index.Detector"),
            patch("vision.index.repeated_opening", return_value=False),
        ):
            collect(sources, None, True, screen=frames, coming=coming)
            self.assertEqual(sorted(frames.final), frames.final)
        return final

    def test_a_window_is_final_once_the_search_has_passed_it(self) -> None:
        final = self.searched([drawn(0, 0, 32, 64), drawn(1, 32, 40, 64)], 64)
        self.assertEqual([final[0, s] for s in (0, 7, 8, 16, 31)], [0, 0, 1, 2, 3])
        # A half hour of another length is no copy of the first.
        self.assertEqual([final[1, s] for s in (0, 7, 8, 24)], [4, 4, 5, 7])

    def test_a_camera_still_to_be_searched_holds_back_what_it_reaches(self) -> None:
        final = self.searched([drawn(0, 0, 48, 64), drawn(1, 20, 44, 64, "goalie")], 64)
        self.assertEqual([final[0, s] for s in (8, 16, 24, 47)], [1, 2, 2, 2])
        self.assertEqual([final[1, s] for s in (0, 3, 4, 12, 43)], [2, 2, 3, 4, 7])

    def test_a_half_hour_on_its_way_holds_back_the_window_at_its_edge(self) -> None:
        def later() -> Iterator[Source]:
            src = drawn(1, 31.4, 33, 64)
            src.path = self.root / "1"
            src.path.write_text("1")
            yield src

        final = self.searched([drawn(0, 0, 32, 64)], 64, Coming([32], later(), [32]))
        self.assertEqual([final[0, s] for s in (24, 31)], [3, 3])
        self.assertEqual([final[1, s] for s in (0, 1, 9)], [3, 4, 5])

    def test_marks_that_differ_once_are_of_no_copy(self) -> None:
        whole = bytes([10, 20, 30, 40, 50, 60])
        self.assertFalse(differs(bytes([10, 25]), whole))
        self.assertTrue(similar(bytes([10, 25, 30, 40, 50, 60]), whole))
        self.assertTrue(differs(bytes([10, 44]), whole))
        self.assertFalse(similar(bytes([10, 44, 30, 40, 50, 60]), whole))
        self.assertTrue(differs(whole + b"x", whole))
        self.assertTrue(differs(b"x", b""))


class Money(TestCase):
    """What is asked, waited for and counted while the search goes on, fails or stops."""

    def setUp(self) -> None:
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.usage = Usage()

    def screening(self, ask: Callable[..., Paid], **hooks: Any) -> Screening:
        ready = hooks.get("ready", lambda: None)
        kept = hooks.get("kept", lambda: True)
        return Screening(self.root, game(400), self.usage, None, ready, ask, kept)

    def search(self, screening: Screening, begin: int, end: int) -> None:
        """Look at the seconds from `begin` to `end` of one long half hour."""
        frames = screening.frames
        if begin == 0:
            src = drawn(0, 0, 400, 400)
            self.capture = Capture(frames, src, (False, True), 400 * US)
            self.capture.alone = True
        for second in range(begin, end):
            look(self.capture, second)
            frames.looked()

    def answered(self, screening: Screening) -> None:
        self.assertIsNotNone(screening._wave)
        self.assertTrue(wait([screening._wave], 30).done)

    @staticmethod
    def paid(question: Question, step: str, until: float | None) -> Paid:
        count = question.text.count("\nWindow ")
        return Paid(100, json.dumps(outcome(*[("steady", 4)] * count)))

    def test_one_wave_at_once_and_the_search_goes_on_meanwhile(self) -> None:
        sent: list[int] = []
        lock, go = Lock(), Event()

        def route(
            batch: tuple[Window, ...], options: Record, **_: Any
        ) -> tuple[dict[int, ScreenHint], int, int]:
            with lock:
                sent.extend(w.index for w in batch)
            self.assertTrue(go.wait(30))
            return {w.index: ScreenHint(1, w.stills[0].at_us, 0) for w in batch}, 1, 2

        with (
            patch("processor.screening.route", route),
            closing(self.screening(self.paid)) as screening,
        ):
            self.search(screening, 0, 96)
            self.assertIsNone(screening._wave)  # The last of twelve is not passed yet.
            self.search(screening, 96, 320)
            first = screening._wave
            self.assertEqual(screening.frames.asked, 0)
            go.set()
            self.answered(screening)
            self.assertEqual(sorted(sent), list(range(12)))
            self.search(screening, 320, 321)
            self.assertIsNot(screening._wave, first)
            self.assertEqual(screening.frames.asked, 96)
            self.answered(screening)
            self.search(screening, 321, 400)
            self.capture.accept()
            span = {"start": 0, "end": 400}
            report = {"mode": "full", "complete": False, "seconds": 400, "sampledFrames": 2000}
            hints = screening.rank({**report, "intervals": [span]})
        self.assertEqual(sorted(sent), list(range(50)))
        self.assertEqual(list(hints), list(range(50)))
        self.assertEqual((self.usage.openai, screening.wide), (13 * 3, 13 * 2))
        self.assertFalse(self.usage.uncertain)

    def test_nothing_is_asked_before_the_recording_is_kept_or_too_late(self) -> None:
        kept = False
        until = 1000.0
        ends = Event()

        def ready() -> float:
            ends.set()
            return until

        with (
            patch("processor.screening.monotonic", return_value=1000.0),
            patch("reviewer.screen_providers.monotonic", return_value=1000.0),
            closing(
                self.screening(self.paid, ready=ready, kept=lambda: kept)
            ) as screening,
        ):
            self.search(screening, 0, 160)
            self.assertFalse(ends.is_set())  # The search would wait there for the recording.
            kept = True
            self.search(screening, 160, 161)
            self.assertTrue(ends.is_set())
            self.assertIsNone(screening._wave)
            until += MINIMUM_SECONDS
            self.search(screening, 161, 162)
            self.answered(screening)
        self.assertEqual(self.usage.openai, 600)

    def test_a_search_that_ends_asks_nothing_more_and_counts_what_was_asked(self) -> None:
        for held, spent in (("count", 0), ("answer", 600)):
            self.usage = Usage()
            asked: Counter[str] = Counter()
            lock, all_asked, ranking_of = Lock(), Event(), []

            def ask(
                question: Question,
                step: str,
                until: float | None,
                held: str = held,
                asked: Counter[str] = asked,
                lock: Any = lock,
                all_asked: Event = all_asked,
                ranking_of: list[Screening] = ranking_of,
            ) -> Paid:
                with lock:
                    asked[step] += 1
                    if asked[held] == 6:
                        all_asked.set()
                if step == held:
                    self.assertTrue(all_asked.wait(30))
                    self.assertTrue(ranking_of[0]._gate.stopped.wait(30))
                return self.paid(question, step, until)

            def fail(
                ask: Callable[..., Paid] = ask,
                all_asked: Event = all_asked,
                ranking_of: list[Screening] = ranking_of,
            ) -> None:
                with closing(self.screening(ask)) as screening:
                    ranking_of.append(screening)
                    self.search(screening, 0, 240)
                    self.assertTrue(all_asked.wait(30))
                    raise ValueError("the search failed")

            with self.subTest(held=held):
                with self.assertRaisesRegex(ValueError, "the search failed"):
                    fail()
                self.assertEqual(asked[held], 6)
                self.assertEqual(asked["answer"], spent // 100)
                self.assertEqual(self.usage.openai, spent)
                self.assertEqual(self.usage.committed, bool(spent))
                self.assertFalse(self.usage.uncertain)

    def test_a_wave_that_fails_ends_the_search_at_its_next_look(self) -> None:
        asked: Counter[str] = Counter()

        def ask(question: Question, step: str, until: float | None) -> Paid:
            asked[step] += 1
            if step == "answer":
                raise ReviewError("failed", uncertain=True)
            return Paid()

        with closing(self.screening(ask)) as screening:
            self.search(screening, 0, 97)
            self.answered(screening)
            before = asked.total()
            with self.assertRaises(ReviewError):
                self.search(screening, 97, 98)
        self.assertEqual(asked.total(), before)
        self.assertTrue(self.usage.uncertain)


class Held(TestCase):
    def test_the_search_keeps_time_only_for_what_is_still_to_be_ranked(self) -> None:
        now = 0.0
        pace = Pace(10_000, 10, 960, lambda: now, ranked=960)
        pace.seen, pace.done = True, 480
        self.assertEqual(ranking(480), 200)
        for asked, held in ((0, 200), (96, 160), (480, 0), (576, 0)):
            with self.subTest(asked=asked):
                pace.asked = asked
                now = pace.last - held - 1
                self.assertFalse(pace.up())
                now += 1
                self.assertTrue(pace.up())

    def test_the_pace_hears_what_was_ranked_beside_the_search(self) -> None:
        heard = []

        def index(*_: Any, searched: Callable[[float], None], **__: Any) -> tuple[int, bytes]:
            frames.looked = lambda: setattr(frames, "asked", 96)
            searched(1)
            heard.append(pace.asked)
            return 0, b""

        pace = Pace(10_000, 10, 100, lambda: 0.0, ranked=100)
        with (
            TemporaryDirectory() as folder,
            closing(Frames(Path(folder), 100)) as frames,
            patch("vision.index._index", index),
            patch("vision.index.Detector"),
        ):
            collect([drawn(0, 0, 100, 100)], None, True, screen=frames, pace=pace)
        self.assertEqual(heard, [96])
