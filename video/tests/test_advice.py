"""Questions about single moments: which are asked, and what of them is shown."""

import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from time import monotonic
from types import SimpleNamespace
from unittest.mock import patch

import cv2
import numpy as np
import record_made_up
from test_processor import request

from processor import closeups, job
from processor.contract import validate
from reviewer.advice import Spent, ask_moments, published, text
from reviewer.contract import ReviewError
from reviewer.passes import Passes
from reviewer.providers import Paid
from vision.record.asked import Moment, Record, choose
from vision.record.form import pack, record_file


def moment(path: int, sure: int, player: int, kind: str = "onTime") -> Moment:
    times = (91, 94, 97, 100, 103, 106)
    return Moment(kind, 100, path, None, 1, sure, (player,), times, 4, True)


def says(answer: str, confidence: int = 90, **other: object) -> Paid:
    words = {"answer": answer, "confidence": confidence, "follow": True}
    words |= {"before": 3, "decision": 4, "after": 5} | other
    return Paid(100, json.dumps(words))


def asked(replies, count: int = 1, on: bool = True, until: float | None = None):
    """`replies(name, number)` is the answer, or what it raises."""
    spent, passes, numbers = Spent(), Passes(on=on), []

    def ask(question, step, _):
        if step != "answer":
            return Paid()
        numbers.append(question.name)
        reply = replies(question.name, len(numbers))
        if isinstance(reply, ReviewError):
            raise reply
        return reply

    answers = ask_moments(
        [moment(i, 90, i) for i in range(count)],
        lambda _: [b"x"],
        count * 69_000,
        ask,
        passes,
        until,
        spent,
    )
    return answers, spent, passes, len(numbers)


class Choosing(unittest.TestCase):
    def test_nobody_has_a_second_question_while_somebody_has_none(self) -> None:
        moments = [moment(1, 99, 1), moment(2, 98, 1), moment(3, 97, 1), moment(4, 50, 2)]
        moments.append(moment(5, 100, 3, "change"))
        self.assertEqual([m.path for m in choose(moments, 2)], [1, 4])
        self.assertEqual([m.path for m in choose(moments, 3)], [1, 4, 2])

    def test_asked_by_turn_so_that_time_ends_on_second_questions(self) -> None:
        moments = [moment(1, 99, 1), moment(2, 98, 1)]
        moments.append(moment(3, 50, 2))
        self.assertEqual([m.path for m in choose(moments)], [1, 3, 2])

    def test_a_named_player_before_shifts_nobody_is_named_on(self) -> None:
        unnamed = [replace(moment(i, 99, i), player=("shift", i)) for i in range(100)]
        named = replace(moment(500, 60, 0), player=("a", 9))
        self.assertIn(500, [m.path for m in choose([*unnamed, named])])
        stray = [replace(moment(i, 99, i), player=("path", i)) for i in range(100)]
        self.assertIn(500, [m.path for m in choose([*stray, named])])


class Asking(unittest.TestCase):
    def ask(self, words: dict[str, Paid], money: int = 1_000_000) -> tuple[list, Spent]:
        spent = Spent()

        def ask(question, step, until):
            return words[question.name] if step == "answer" else Paid()

        answers = ask_moments(
            [moment(1, 90, 1)], lambda _: [b"x"], money, ask, Passes(), None, spent
        )
        return answers, spent

    def test_shown_only_when_the_record_and_both_readers_say_the_same(self) -> None:
        answers, spent = self.ask({"read": says("yes"), "check": says("yes", 80)})
        self.assertTrue(published(1, answers[0]))
        self.assertFalse(published(0, answers[0]))
        self.assertEqual((spent.micros, spent.check, spent.checks), (200, 100, 1))
        for other in (says("no"), says("yes", 79), says("unknown")):
            answers, _ = self.ask({"read": says("yes"), "check": other})
            self.assertFalse(published(1, answers[0]))

    def test_a_dead_connection_keeps_what_was_paid(self) -> None:
        dead = ReviewError("unknown_debit", uncertain=True)
        for on in (True, False):
            with self.subTest(on=on):
                answers, spent, passes, sent = asked(
                    lambda _, n: says("yes") if n <= 20 else dead, 60, on
                )
                kept = [r for a in answers if a for r in a if r]
                self.assertEqual(len(kept), 20)
                self.assertLess(sent, 60)
                self.assertGreater(passes.held, 0)
                self.assertEqual(spent.micros, 2_000 + passes.held)

    def test_a_failure_no_second_try_can_mend_keeps_what_was_paid(self) -> None:
        refused = ReviewError("key_refused", uncertain=True)
        answers, spent, passes, _ = asked(
            lambda name, _: says("yes") if name == "read" else refused
        )
        self.assertEqual(answers[0], [{"answer": "yes", "confidence": 90}, None])
        self.assertEqual((spent.micros, passes.held), (46_100, 46_000))

    def test_a_malformed_answer_is_unread(self) -> None:
        for bad in (Paid(100, "{"), says("yes", "90"), says("maybe")):
            for on in (True, False):
                with self.subTest(text=bad.text, on=on):
                    answers, spent, _, _ = asked(
                        lambda _, n, bad=bad: bad if n <= 1 else says("yes"), 8, on
                    )
                    self.assertEqual(len([a for a in answers if a]), 8)
                    self.assertGreaterEqual(sum(published(1, a) for a in answers), 7)
                    self.assertGreaterEqual(spent.micros, 1_500)

    def test_no_question_without_time_for_both_readers(self) -> None:
        answers, spent, _, sent = asked(lambda *_: says("yes"), until=monotonic() + 190)
        self.assertEqual((answers, spent.micros, sent), ([None], 0, 0))

    def test_a_lost_answer_asked_again_is_in_the_sum(self) -> None:
        lost = ReviewError("unknown_debit", uncertain=True)
        answers, spent, passes, _ = asked(lambda _, n: lost if n == 5 else says("yes"), 4)
        self.assertEqual(sum(published(1, a) for a in answers), 4)
        self.assertEqual((passes.held, spent.micros), (passes.micros, 800 + passes.held))
        self.assertGreater(passes.held, 0)

    def test_a_reader_that_cannot_be_trusted_says_unknown(self) -> None:
        for other in (
            says("yes", follow=False),
            says("yes", 900),
            says("yes", before=0, decision=0, after=0),
            says("yes", after=7),
        ):
            with self.subTest(text=other.text):
                answers, _, _, _ = asked(lambda _, __, other=other: other)
                self.assertFalse(published(1, answers[0]))
                self.assertEqual(answers[0][0]["answer"], "unknown")
                self.assertLessEqual(answers[0][0]["confidence"], 100)

    def test_a_useless_check_is_billed_once(self) -> None:
        answers, spent, passes, _ = asked(
            lambda name, _: says("yes") if name == "read" else Paid(100)
        )
        self.assertIsNone(answers[0][1])
        self.assertEqual((spent.check, spent.checks), (0, 0))
        self.assertEqual((spent.micros, passes.micros), (200, 100))

    def test_no_question_without_its_money(self) -> None:
        answers, spent = self.ask({}, money=68_999)
        self.assertEqual((answers, spent.micros), ([None], 0))

    def test_words_fit_the_pictures(self) -> None:
        words = text(moment(1, 90, 1))
        self.assertIn("7 pictures. 1 to 6", words)
        self.assertIn("[-900, -600, -300, 0, 300, 600] ms from picture 4", words)


def stand_in(places: dict, puck: dict, answers: list) -> Record:
    """A record with one skater of the side that defends the left end."""
    record = Record.__new__(Record)
    record.game = SimpleNamespace(
        pos=places, puck=puck, left=dict.fromkeys(range(2000), "a"), end=2000, has={}, clear={},
        side=lambda _: "a",
    )  # fmt: skip
    record.answers, record.players = answers, {}
    return record


class Cutting(unittest.TestCase):
    def test_nobody_is_asked_about_a_skater_whose_place_is_not_known(self) -> None:
        answer = {"kind": "onTime", "at": 100, "path": 1, "shift": None, "says": 1, "sure": 90}
        places = {t: {1: (50.0, 40.0)} for t in (91, 94, 97, 100, 103, 106)}
        self.assertEqual(len(stand_in(places, {}, [answer | {"facts": {}}]).moments()), 1)
        del places[97]
        self.assertEqual(stand_in(places, {}, [answer | {"facts": {}}]).moments(), [])

    def test_nobody_is_asked_about_a_skater_outside_the_cut(self) -> None:
        self.assertGreater(len(cut(10)[1]), 0)
        self.assertEqual(cut(45)[1], [])

    def test_close_ups_of_a_2_to_1_film(self) -> None:
        self.assertEqual(cut(10)[1], [(720, 1280)] * 6 + [(640, 1280)])

    def test_close_ups_of_a_4_to_1_film_keep_its_shape(self) -> None:
        self.assertEqual(cut(10, tall=2)[1], [(720, 1280)] * 6 + [(320, 1280)])

    def test_nothing_is_said_of_a_flat_film_without_a_lens(self) -> None:
        self.assertEqual(cut(10, lensed=False), ([], []))


def cut(behind: float, tall: int = 1, lensed: bool = True) -> tuple[list, list]:
    """The advice on a question and a change, and the sizes of the pictures asked with."""
    places = {t: {1: (80.0 - behind, 40.0)} for t in range(80, 120)}
    puck = {t: (80.0, 40.0, 90) for t in range(80, 120)}
    record = stand_in(places, puck, [])
    record.moments = lambda: [moment(1, 90, 1), moment(1, 90, 1, "change")]
    sizes: list = []

    def pictures(film: closeups.Film, moment: Moment) -> list[bytes]:
        made = original(film, moment)
        sizes.extend(cv2.imdecode(np.frombuffer(x, np.uint8), 1).shape[:2] for x in made)
        return made

    def ask(question, step, _):
        return says("yes") if step == "answer" else Paid()

    original = closeups.Film.pictures
    space = SimpleNamespace(
        camera_of=lambda *_: SimpleNamespace(tall=tall),
        film=lambda camera, at: at[:, :2] * (50, 20 * camera.tall),
    )

    def still(film: closeups.Film, _: float) -> np.ndarray:
        return np.zeros((film.size[1], film.size[0], 3), np.uint8)

    replay = {"parts": [{"start": 0, "seconds": 60} | ({} if lensed else {"plain": True})]}
    with (
        patch.object(closeups, "space", space),
        patch.object(closeups, "maps", list),
        patch.object(closeups, "Moments", lambda *_: record),
        patch.object(closeups.Film, "still", still),
        patch.object(closeups.Film, "pictures", pictures),
    ):
        told = closeups.advise(
            {"maxClips": 1, "openaiMicros": 69_000}, {"record": {"made": 1}}, Path(),
            replay, [0], {0} if lensed else set(), [], ask, Passes(), None, Spent(),
        )  # fmt: skip
    return told, sizes


class Planning(unittest.TestCase):
    def test_an_order_for_open_ice_needs_no_search_windows(self) -> None:
        order = request(
            kind="practice", openIce=True, advice=True, archiveFirst=True, feeds=[], downloads=1,
            recording={"venue": "rink", "surface": "ice", "view": "pano"},
        )  # fmt: skip
        del order["jerseyColors"]
        validate(order)

    def test_a_window_has_room_for_the_questions_after_the_record(self) -> None:
        def search_ends(**fields: object) -> float:
            seen = []

            def candidates(*args: object) -> None:
                seen.append(args[12] - monotonic())
                raise ReviewError("timeout")

            order = request(windowSeconds=3000, **fields)
            with (
                tempfile.TemporaryDirectory() as folder,
                patch.object(job.chip, "HERE", True),
                patch.object(job, "_puck_models", lambda _: [None]),
                patch.object(job, "_candidates", candidates),
            ):
                job.execute(Path(folder), order)
            return seen[0]

        for fields in ({}, {"archiveFirst": True}):
            with self.subTest(**fields):
                less = search_ends(**fields) - search_ends(advice=True, **fields)
                self.assertGreaterEqual(less, 479)


class Moments(unittest.TestCase):
    def test_moments_of_a_record(self) -> None:
        head, parts = record_made_up.made_up()
        with tempfile.TemporaryDirectory() as folder:
            for name in ("places", "paths", "clock", "puck", "answers", "shifts"):
                made = head["parts"][name]
                for n in range(made["files"]):
                    file = Path(folder) / record_file(name, made["make"], n, made["files"])
                    file.parent.mkdir(parents=True, exist_ok=True)
                    file.write_bytes(pack(parts[name][n]))
            moments = Record(head, Path(folder), []).moments()
        told = [a for a in parts["answers"][0] if a["says"] is not None]
        self.assertLessEqual(len(moments), len(told))
        for m in moments:
            self.assertEqual(list(m.times), sorted(m.times))
