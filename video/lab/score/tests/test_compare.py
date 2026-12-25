"""Made-up versions: the same twice, broken ones, and truly better ones."""

from __future__ import annotations

import copy
import tempfile
import unittest
from pathlib import Path
from typing import Any

import numpy as np

from label import sample, tasks
from label.store import USES, Store
from label.tasks import Record, Refused
from score import made
from score.compare import KEEP, OWNER, READY, SCORES, Tally, chance, compare, decide, tally


def numbers(
    old: Any, new: Any, wrong: tuple[int, int] = (0, 0), each: int = 4, **lines: Any
) -> Tally:
    """One row a number, right or not, in games of `each`. All Division 10 unless said."""
    right = np.stack([old, new], 1).astype(np.int64)
    n = len(right)
    bad = np.zeros((n, 2), np.int64)
    bad[: wrong[0], 0] = bad[: wrong[1], 1] = 1
    lines.setdefault("division_10", np.ones(n, bool))
    known = {name.replace("_", "-"): np.asarray(rows) for name, rows in lines.items()}
    return Tally(
        np.arange(n) // each, np.ones(n, np.int64), right, bad, np.ones((n, 2), np.int64), known
    )


def ruled(made_up: Tally, role: str = "final") -> Record:
    return decide("numbers", role, {tasks.NUMBER: made_up})


def upto(count: int, n: int) -> Any:
    return np.arange(n) < count


def spread(share: float, n: int) -> Any:
    return np.arange(n) * share % 1 < share - 1e-9


class RuleTest(unittest.TestCase):
    def test_the_same_version_twice_has_no_winner(self) -> None:
        got = ruled(numbers(spread(0.6, 480), spread(0.6, 480)))
        self.assertEqual((got["decision"], got["scores"]["number"]["chance"]), (KEEP, 1.0))

    def test_a_better_one_wins_and_says_where(self) -> None:
        old, new = upto(240, 480), upto(300, 480)
        self.assertEqual(ruled(numbers(old, new))["where"], "our own teams only")
        half = np.arange(480) % 2 == 0
        got = ruled(numbers(old, new, unseen_teams=half, unseen_rink=~half))
        self.assertEqual((got["decision"], got["where"]), (READY, "every team"))
        self.assertEqual(ruled(numbers(new, old))["decision"], KEEP)

    def test_wrong_answers_may_rise_by_three_in_120(self) -> None:
        for n, most in ((120, 3), (480, 12)):
            old, new = upto(n // 2, n), upto(n * 7 // 10, n)
            self.assertEqual(ruled(numbers(old, new, (5, 5 + most)))["decision"], READY)
            self.assertEqual(ruled(numbers(old, new, (5, 6 + most)))["decision"], KEEP)

    def test_coverage_may_fall_two_points(self) -> None:
        for lost, decision in ((8, READY), (9, KEEP)):
            made_up = numbers(upto(200, 400), upto(260, 400))
            made_up.covered[:lost, 1] = 0
            self.assertEqual(ruled(made_up)["decision"], decision)

    def test_each_line_has_the_limit_of_its_size(self) -> None:
        for size, lost, decision in (
            (39, 0, KEEP),
            (40, 1, READY),
            (40, 2, OWNER),
            (40, 6, OWNER),
            (40, 7, KEEP),
            (149, 7, READY),
            (149, 8, OWNER),
            (150, 7, READY),
            (150, 8, KEEP),
        ):
            old = np.concatenate([np.ones(size), np.zeros(300)])
            new = np.concatenate([np.arange(size) >= lost, np.ones(300)])
            line = np.arange(size + 300) < size
            with self.subTest(size=size, lost=lost):
                self.assertEqual(ruled(numbers(old, new, division_10=line))["decision"], decision)
                archive = ruled(numbers(old, new, class_archive=line))
                self.assertEqual(archive["decision"], READY)

    def test_too_few_numbers_decide_nothing(self) -> None:
        for n, decision in ((5, KEEP), (119, KEEP), (120, READY)):
            got = ruled(numbers(upto(0, n), upto(n, n), each=1))
            self.assertEqual((n, got["decision"]), (n, decision))

    def test_division_10_must_be_measured(self) -> None:
        for size, decision in ((0, KEEP), (39, KEEP), (40, READY)):
            got = ruled(numbers(upto(240, 480), upto(300, 480), division_10=upto(size, 480)))
            self.assertEqual((size, got["decision"]), (size, decision))
        missing = numbers(upto(240, 480), upto(300, 480))
        missing.lines.clear()
        self.assertEqual(ruled(missing)["decision"], KEEP)

    def test_a_gain_in_a_few_games_is_no_win(self) -> None:
        """Each game gains or loses as a whole: 14 up, 10 down. By moment it looks certain."""
        up = np.repeat(np.arange(24) < 14, 20)
        made_up = numbers(~up, up, each=4)
        self.assertLess(chance(made_up), 0.05)
        by_game = numbers(~up, up, each=20)
        self.assertGreater(chance(by_game), 0.2)
        self.assertEqual(ruled(by_game)["decision"], KEEP)

    def test_a_finder_is_held_to_its_dots(self) -> None:
        follow = numbers(upto(100, 240), upto(200, 240))

        def said(dots: Tally | None) -> str:
            both = {tasks.FOLLOW: follow} | ({} if dots is None else {tasks.DOTS: dots})
            return str(decide("finder", "final", both)["decision"])

        def dots(n: int = 480) -> Tally:
            return numbers(upto(n, n), upto(n, n))

        self.assertEqual(said(dots()), READY)
        self.assertEqual(said(None), KEEP)
        self.assertEqual(said(dots(39)), KEEP)
        nobody = dots()
        nobody.of[:] = nobody.right[:] = nobody.covered[:] = 0
        self.assertEqual(said(nobody), KEEP)
        false = dots()
        false.wrong[0, 1] = 1000
        self.assertEqual(said(false), KEEP)

    def test_only_a_final_set_decides(self) -> None:
        got = ruled(numbers(upto(0, 480), upto(480, 480)), "tuning")
        self.assertEqual((got["decision"], got["where"]), (SCORES, None))

    def test_a_finder_may_break_a_tie_with_more_people(self) -> None:
        same = numbers(spread(0.5, 240), spread(0.5, 240))
        more = numbers(upto(400, 480), upto(460, 480), (4, 4))
        false = numbers(upto(400, 480), upto(460, 480), (4, 5))
        worse = numbers(upto(200, 240), upto(100, 240))
        for follow, dots, decision in (
            (same, more, READY),
            (same, false, KEEP),
            (worse, more, KEEP),
        ):
            got = decide("finder", "final", {tasks.FOLLOW: follow, tasks.DOTS: dots})
            self.assertEqual(got["decision"], decision)
        lost = numbers(upto(400, 400), upto(391, 400), division_10=np.ones(400, bool))
        better = numbers(upto(100, 240), upto(200, 240))
        got = decide("finder", "final", {tasks.FOLLOW: better, tasks.DOTS: lost})
        self.assertEqual(got["decision"], KEEP)

    def test_made_up_versions_pass_as_often_as_the_design_says(self) -> None:
        for each, gain, wrong, low, high in (
            (1, 0.10, 0.04, 0.70, 0.86),
            (4, 0.10, 0.04, 0.97, 1.00),
            (4, 0.05, 0.04, 0.82, 0.96),
            (4, 0.00, 0.04, 0.00, 0.07),
            (4, 0.10, 0.08, 0.06, 0.22),
        ):
            with self.subTest(each=each, gain=gain, wrong=wrong):
                share = made.let_through(each, gain, wrong, tries=200)
                self.assertTrue(low <= share <= high, share)
        self.assertLessEqual(made.let_through(4, 0.0, 0.04, tries=400, uneven=0.1), 0.07)


def item(task: str, truth: Record, **ask: Any) -> Record:
    return {"id": "i", "game": 0, "task": task, "lines": [], "truth": truth, "ask": ask}


def row(task: str, one: Record, said: Record) -> tuple[int, int, int, int]:
    got = tally(task, [one], {"i": said}, {"i": said})
    return int(got.right[0, 1]), int(got.wrong[0, 1]), int(got.covered[0, 1]), int(got.of[0])


class ScoreTest(unittest.TestCase):
    def test_a_number_nobody_can_read(self) -> None:
        def read(number: str | None) -> Record:
            return {"number": number, "color": None}

        for true, said, want in (
            ("17", "17", (1, 0, 1, 1)),
            ("17", "11", (0, 1, 1, 1)),
            ("17", None, (0, 0, 0, 1)),
            (None, None, (0, 0, 0, 0)),
            (None, "11", (0, 1, 0, 0)),
        ):
            self.assertEqual(row(tasks.NUMBER, item(tasks.NUMBER, read(true)), read(said)), want)

    def test_dots_use_each_box_once_and_spare_the_referee(self) -> None:
        dots = [([10, 10], "skater"), ([14, 10], "goalie"), ([90, 90], "referee")]
        one = item(tasks.DOTS, {"dots": [{"at": at, "who": who} for at, who in dots]})
        big, referee, empty = [0, 0, 20, 20], [80, 80, 20, 20], [40, 40, 5, 5]
        self.assertEqual(row(tasks.DOTS, one, {"boxes": [big]}), (1, 0, 1, 2))
        self.assertEqual(row(tasks.DOTS, one, {"boxes": [big, big, referee]}), (2, 0, 2, 2))
        self.assertEqual(row(tasks.DOTS, one, {"boxes": [big, big, big, empty]}), (2, 2, 2, 2))
        unclear = item(tasks.DOTS, {"dots": None})
        self.assertEqual(row(tasks.DOTS, unclear, {"boxes": [big]}), (0, 0, 0, 0))

    def test_follow_counts_a_track_that_moves_to_somebody_else(self) -> None:
        one = item(tasks.FOLLOW, {"points": [[50, 50]] * 20}, start=[50, 50])
        on, off = [40, 40, 20, 20], [200, 200, 20, 20]
        self.assertEqual(row(tasks.FOLLOW, one, {"tracks": [[on] * 21]}), (4, 0, 4, 4))
        swapped = {"tracks": [[on] * 8 + [off] * 13, [off] * 8 + [on] * 13]}
        self.assertEqual(row(tasks.FOLLOW, one, swapped), (3, 1, 4, 4))
        lost: Record = {"tracks": [[on] * 8 + [None] * 13]}
        self.assertEqual(row(tasks.FOLLOW, one, lost), (1, 0, 2, 4))
        hidden = copy.deepcopy(one)
        hidden["truth"]["points"][4] = None
        self.assertEqual(row(tasks.FOLLOW, hidden, {"tracks": [[on] * 21]})[3], 2)
        notes = tally(tasks.FOLLOW, [one], {"i": {"tracks": [[on] * 21]}}, {"i": swapped}).notes
        self.assertEqual((notes["whole"], notes["switches_a_minute"]), ([1, 0], [0.0, 3.0]))

    def test_bad_answers_are_refused(self) -> None:
        one = item(tasks.FOLLOW, {"points": [[50, 50]] * 20}, start=[50, 50])
        dots = item(tasks.DOTS, {"dots": []})
        for task, asked, said in (
            (tasks.FOLLOW, one, {"tracks": [[None] * 20]}),
            (tasks.DOTS, dots, {"boxes": [[0, 0, float("nan"), 1]]}),
            (tasks.DOTS, dots, {"boxes": [[0, 0, 0, 1]]}),
            (tasks.DOTS, dots, {"boxes": [], "more": 1}),
            (
                tasks.NUMBER,
                item(tasks.NUMBER, {"number": "1", "color": None}),
                {"number": 1, "color": None},
            ),
        ):
            with self.assertRaises(Refused):
                row(task, asked, said)


class StoreTest(unittest.TestCase):
    """From a drawn game to a decision, through the folder."""

    def setUp(self) -> None:
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        self.store = Store(Path(place.name) / "lab", lambda folder, new: True)
        self.addCleanup(self.store.close)
        self.truth = sample.sample(self.store, (320, 134), 1)
        for one, value in self.truth.items():
            self.store.answer(one, "AB", 1, value)
        self.set_id = self.store.freeze("final", ["drawn-1", "drawn-2"])["id"]

    def version(self, name: str, change: Any = lambda number: number) -> None:
        said = {
            one: {**value, "number": change(value["number"])}
            for one, value in self.truth.items()
            if set(value) == {"number", "color"}
        }
        self.store.add_version(name, "numbers", said, ())

    def test_a_broken_version_is_caught_and_the_set_wears_out(self) -> None:
        self.version("good")
        self.version("twin")
        self.version("broken", lambda number: "99")
        self.version("silent", lambda number: None)
        self.assertEqual(compare(self.store, self.set_id, "good", "twin")["decision"], KEEP)
        broken = compare(self.store, self.set_id, "good", "broken")
        self.assertEqual(broken["decision"], KEEP)
        self.assertTrue(any("wrong answers" in r for r in broken["reasons"]))
        silent = compare(self.store, self.set_id, "good", "silent")
        self.assertTrue(any("coverage" in r for r in silent["reasons"]))
        for _ in range(USES - 3):
            compare(self.store, self.set_id, "good", "twin")
        with self.assertRaises(Refused):
            compare(self.store, self.set_id, "good", "twin")
        again = self.store.freeze("final", ["drawn-2", "drawn-1"])["id"]
        with self.assertRaises(Refused):
            compare(self.store, again, "good", "twin")

    def test_every_item_must_be_answered_by_the_same_kind_of_version(self) -> None:
        self.version("good")
        first = next(i for i, v in self.truth.items() if set(v) == {"number", "color"})
        self.store.add_version("part", "numbers", {first: self.truth[first]}, ())
        self.store.add_version("other", "joiner", {first: self.truth[first]}, ())
        for name in ("part", "other", "nobody"):
            with self.assertRaises(Refused):
                compare(self.store, self.set_id, "good", name)
        self.assertEqual(self.store.uses(self.set_id, "numbers"), 0)
