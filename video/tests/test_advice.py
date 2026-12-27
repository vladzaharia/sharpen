"""Questions about single moments: which are asked, and what of them is shown."""

import json
import tempfile
import unittest
from pathlib import Path

import record_made_up

from reviewer.advice import Spent, ask_moments, published, text
from reviewer.passes import Passes
from reviewer.providers import Paid
from vision.record.asked import Moment, Record, choose
from vision.record.form import pack, record_file


def moment(path: int, sure: int, player: int, kind: str = "onTime") -> Moment:
    times = (91, 94, 97, 100, 103, 106)
    return Moment(kind, 100, path, None, 1, sure, (player,), times, 4, True)


def says(answer: str, confidence: int = 90) -> Paid:
    return Paid(100, json.dumps({"answer": answer, "confidence": confidence}))


class Choosing(unittest.TestCase):
    def test_nobody_has_a_second_question_while_somebody_has_none(self) -> None:
        moments = [moment(1, 99, 1), moment(2, 98, 1), moment(3, 97, 1), moment(4, 50, 2)]
        moments.append(moment(5, 100, 3, "change"))
        self.assertEqual([m.path for m in choose(moments, 2)], [1, 4])
        self.assertEqual([m.path for m in choose(moments, 3)], [1, 2, 4])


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

    def test_no_question_without_its_money(self) -> None:
        answers, spent = self.ask({}, money=68_999)
        self.assertEqual((answers, spent.micros), ([None], 0))

    def test_words_fit_the_pictures(self) -> None:
        words = text(moment(1, 90, 1))
        self.assertIn("7 pictures. 1 to 6", words)
        self.assertIn("[-900, -600, -300, 0, 300, 600] ms from picture 4", words)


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
