"""Answers are only added, stay blind, and a game can be taken out of everything."""

from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from label import sample, tasks
from label.store import Store
from label.tasks import Refused

SMALL = (320, 134)


def kept_out(folder: Path, new: bool) -> bool:
    return True


class Folder(unittest.TestCase):
    def setUp(self) -> None:
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        self.root = Path(place.name).resolve() / "lab"
        self.store = Store(self.root, kept_out)
        self.addCleanup(self.store.close)

    def game(self, name: str = "game-7731", count: int = 3) -> list[str]:
        film = self.store.add_film(name)
        moment = "a" * 32
        out = []
        for _ in range(count):
            picture = self.store.add_picture(film, b"\xff\xd8" + film.encode(), SMALL)
            out.append(
                self.store.add_item(
                    film, moment, tasks.NUMBER, {"pictures": [picture]}, lines=["division-10"]
                )
            )
        return out


def said(number: str | None, color: str | None = "red") -> dict[str, str | None]:
    return {"number": number, "color": color}


class AnswersTest(Folder):
    def test_undo_adds_a_row_and_gives_the_item_back(self) -> None:
        item = self.game(count=1)[0]
        self.store.answer(item, "AB", 4.2, said("17"))
        back = self.store.undo(tasks.NUMBER, "AB")
        assert back is not None
        self.assertEqual((back["item"]["id"], back["was"]), (item, said("17")))
        self.assertIsNone(self.store.undo(tasks.NUMBER, "AB"))
        self.store.answer(item, "AB", 2, said("11"))
        rows = self.store._rows("SELECT value, undoes, seconds, blind FROM answers ORDER BY id")
        self.assertEqual(
            [(r["value"] is None, r["undoes"]) for r in rows],
            [(False, None), (True, 1), (False, None)],
        )
        self.assertEqual((rows[0]["seconds"], rows[2]["blind"]), (4.2, 1))

    def test_rows_cannot_be_changed_or_deleted(self) -> None:
        item = self.game(count=1)[0]
        self.store.answer(item, "AB", 1, said("17"))
        for sql in ("UPDATE answers SET value = '{}'", "DELETE FROM answers"):
            with self.assertRaises(sqlite3.IntegrityError):
                self.store._lab.execute(sql)

    def test_one_answer_for_each_person(self) -> None:
        item = self.game(count=1)[0]
        self.store.answer(item, "AB", 1, said("17"))
        with self.assertRaises(Refused):
            self.store.answer(item, "AB", 1, said("18"))

    def test_a_second_person_gets_a_share_and_is_not_told(self) -> None:
        items = self.game(count=60)
        self.assertEqual(self.store.left("CD", True)[tasks.NUMBER], 0)
        for item in items:
            self.store.answer(item, "AB", 1, said("17"))
        again = self.store.left("CD", True)[tasks.NUMBER]
        self.assertEqual(again, sum(int(i[:8], 16) < 0.1 * 2**32 for i in items))
        with patch.dict(tasks.SECOND_SHARE, {tasks.NUMBER: 1.0}):
            shown = self.store.next(tasks.NUMBER, "CD", True)
            self.assertEqual(set(shown), {"left", "item"})
            self.assertEqual(set(shown["item"]), {"id", "task", "practice", "ask"})
            self.assertNotIn("17", json.dumps(shown["item"]["ask"].get("known", "")))
            self.store.answer(shown["item"]["id"], "CD", 1, said("71"))
            self.assertEqual(self.store.left("EF", True)[tasks.NUMBER], 59)
        self.assertEqual(self.store.agreement()[tasks.NUMBER], [(said("17"), said("71"))])

    def test_shapes_that_are_refused(self) -> None:
        size = (100, 50)
        bad: list[tuple[str, object]] = [
            (tasks.NUMBER, {"number": "123", "color": None}),
            (tasks.NUMBER, {"number": 17, "color": None}),
            (tasks.NUMBER, {"number": "17", "color": "pink"}),
            (tasks.NUMBER, {"number": "17"}),
            (tasks.DOTS, {"dots": [{"at": [101, 5], "who": "skater"}]}),
            (tasks.DOTS, {"dots": [{"at": [float("nan"), 5], "who": "skater"}]}),
            (tasks.DOTS, {"dots": [{"at": [1, 5], "who": "coach"}]}),
            (tasks.FOLLOW, {"points": [[1, 1]] * 19}),
            (tasks.SAME, {"same": True}),
            (tasks.ANSWERABLE, []),
            (tasks.MARKS, {"marks": {"center-dot": [1, 1]}}),
        ]
        for task, value in bad:
            with self.subTest(task=task, value=value), self.assertRaises(Refused):
                tasks.check(task, value, size)
        self.assertEqual(
            tasks.check(tasks.NUMBER, {"number": "07", "color": None}, size)["number"], "07"
        )

    def test_empty_ice_and_an_unclear_picture_are_answers(self) -> None:
        answers: list[list[object] | None] = [[], None]
        for dots in answers:
            self.assertEqual(tasks.check(tasks.DOTS, {"dots": dots}, (9, 9)), {"dots": dots})

    def test_the_folder_must_be_outside_a_repository(self) -> None:
        (self.root / ".git").mkdir()
        with self.assertRaises(Refused):
            Store(self.root / "inside", kept_out)

    def test_the_folder_must_be_kept_out_of_backups(self) -> None:
        asked = []

        def included(folder: Path, new: bool) -> bool:
            asked.append((folder, new))
            return False

        other = self.root.parent / "other"
        for folder in (self.root, other):
            with self.assertRaises(Refused):
                Store(folder, included)
        self.assertEqual(asked, [(self.root, False), (other, True)])
        self.assertEqual(list(other.iterdir()), [])


class PracticeTest(Folder):
    def test_practice_comes_first_and_its_answer_only_afterwards(self) -> None:
        real = self.game(count=2)
        with patch.object(sample, "PRACTICE", 4):
            sample.practice(self.store, SMALL)
        self.assertEqual(self.store.left("AB", False)[tasks.NUMBER], 6)
        shown = self.store.next(tasks.NUMBER, "AB", False)["item"]
        self.assertTrue(shown["practice"])
        self.assertEqual(set(shown["ask"]), {"pictures"})
        first = self.store.answer(shown["id"], "AB", 1, said(None, None))
        self.assertEqual(first["of"], 2)
        back = self.store.undo(tasks.NUMBER, "AB")
        assert back is not None
        self.assertEqual(self.store.answer(back["item"]["id"], "AB", 1, first["known"])["right"], 2)
        blind = [
            r["blind"]
            for r in self.store._rows("SELECT blind FROM answers WHERE value IS NOT NULL")
        ]
        self.assertEqual(blind, [1, 0])
        for _ in range(3):
            self.store.answer(
                self.store.next(tasks.NUMBER, "AB", False)["item"]["id"], "AB", 1, said(None)
            )
        self.assertIn(self.store.next(tasks.NUMBER, "AB", False)["item"]["id"], real)

    def test_the_known_answer_is_right_for_every_task(self) -> None:
        with patch.object(sample, "PRACTICE", 4):
            sample.practice(self.store, SMALL)
        for task in tasks.ALL:
            with self.subTest(task=task):
                row = self.store._rows(
                    "SELECT id, known FROM items WHERE task = ? AND place = 0", task
                )[0]
                got = self.store.answer(row["id"], "AB", 1, json.loads(row["known"]))
                self.assertEqual(got["right"], got["of"])


class SetsTest(Folder):
    def answered(self, game: str, count: int = 2) -> list[str]:
        items = self.game(game, count)
        for item in items:
            self.store.answer(item, "AB", 1, said("17"))
        return items

    def test_a_set_holds_hashes_truth_and_whole_games(self) -> None:
        items = self.answered("one")
        open_item = self.game("one", 1)
        made = self.store.freeze("final", ["one"])
        self.assertEqual((made["items"], made["unanswered"]), (2, 1))
        manifest = self.store.read_set(made["id"])
        self.assertEqual({i["id"] for i in manifest["items"]}, set(items))
        self.assertEqual(manifest["items"][0]["truth"], said("17"))
        self.assertNotIn(open_item[0], json.dumps(manifest))

    def test_a_game_never_changes_sides(self) -> None:
        items = self.answered("one")
        self.answered("two")
        first = self.store.freeze("tuning", ["one"])
        for role in ("final", "training"):
            with self.subTest(role=role), self.assertRaises(Refused):
                self.store.freeze(role, ["two", "one"])
        self.assertEqual(self.store.freeze("tuning", ["one"])["items"], 2)
        with self.assertRaises(sqlite3.IntegrityError):
            self.store._lab.execute("INSERT INTO set_items VALUES (?, 'x', 'final')", (items[0],))
        self.assertEqual(
            [s["role"] for s in self.store.sets() if s["id"] == first["id"]], ["tuning"]
        )
        self.store.freeze("final", ["two"])

    def test_an_undo_after_freezing_leaves_the_set_alone(self) -> None:
        self.answered("one", 1)
        made = self.store.freeze("final", ["one"])
        self.store.undo(tasks.NUMBER, "AB")
        self.assertEqual(self.store.read_set(made["id"])["items"][0]["truth"], said("17"))

    def test_a_changed_picture_or_manifest_is_refused(self) -> None:
        self.answered("one", 1)
        made = self.store.freeze("final", ["one"])
        picture = next((self.root / "pictures").iterdir())
        kept = picture.read_bytes()
        picture.write_bytes(kept + b"x")
        with self.assertRaises(Refused):
            self.store.read_set(made["id"])
        picture.write_bytes(kept)
        self.store.read_set(made["id"])
        next((self.root / "sets").iterdir()).write_text("{}")
        with self.assertRaises(Refused):
            self.store.read_set(made["id"])

    def test_the_same_game_typed_twice_is_one_game(self) -> None:
        self.answered("one")
        self.assertEqual(self.store.freeze("final", ["one", "one"])["items"], 2)

    def test_an_unseen_game_is_never_trained_on(self) -> None:
        film = self.store.add_film("away")
        picture = self.store.add_picture(film, b"\xff\xd8", SMALL)
        item = self.store.add_item(
            film, "a" * 32, tasks.NUMBER, {"pictures": [picture]}, lines=["unseen-rink"]
        )
        self.store.answer(item, "AB", 1, said("17"))
        with self.assertRaises(Refused):
            self.store.freeze("training", ["away"])
        self.store.freeze("final", ["away"])

    def test_uses_are_counted_by_the_games_inside(self) -> None:
        self.answered("one")
        self.answered("two")
        first = self.store.freeze("final", ["one"])["id"]
        self.store.add_comparison(first, "numbers", "a", "b", {})
        self.answered("one", 1)
        again = self.store.freeze("final", ["one", "two"])["id"]
        other = self.store.freeze("final", ["two"])["id"]
        self.assertEqual([self.store.uses(s, "numbers") for s in (first, again, other)], [1, 1, 0])
        self.assertEqual(self.store.uses(again, "finder"), 0)

    def test_a_version_says_what_it_was_trained_on(self) -> None:
        answers = {self.answered("one")[0]: said("17")}
        self.answered("two")
        held = self.store.freeze("final", ["one"])["id"]
        learned = self.store.freeze("training", ["two"])["id"]
        for trained in ([held], [learned, held], ["nothing"]):
            with self.assertRaises(Refused):
                self.store.add_version("new", "numbers", answers, trained)
        self.store.add_version("new", "numbers", answers, [learned])
        self.assertEqual(self.store.trained("new"), [learned])
        with self.assertRaises(Refused):
            self.store.add_version("new", "numbers", answers, [])


class RemovalTest(Folder):
    def fill(self) -> tuple[list[str], list[str]]:
        both = []
        for game in ("game-7731", "game-8842"):
            items = self.game(game, 4)
            for item in items:
                self.store.answer(item, "AB", 1, said("17"))
            both.append(items)
        self.store.freeze("final", ["game-7731", "game-8842"])
        self.store.add_version(
            "old", "numbers", {i: {"number": "17", "color": None} for i in both[0] + both[1]}, ()
        )
        return both[0], both[1]

    def traces(self, game: str) -> list[bytes]:
        """Every id that leads to the game: its own, its films, items and pictures."""
        films = [
            r["id"]
            for r in self.store._index.execute("SELECT id FROM films WHERE game_id = ?", (game,))
        ]
        ids = [game, *films]
        for film in films:
            for table in ("items", "pictures"):
                ids += [
                    r["id"]
                    for r in self.store._rows(f"SELECT id FROM {table} WHERE film = ?", film)
                ]
        return [i.encode() for i in ids]

    def nothing_left(self, traces: list[bytes]) -> None:
        self.assertGreater(len(traces), 5)
        for path in self.root.rglob("*"):
            self.assertFalse(any(t in path.name.encode() for t in traces), path)
            if path.is_file():
                data = path.read_bytes()
                self.assertFalse(any(t in data for t in traces), path)

    def test_nothing_is_left_of_a_removed_game(self) -> None:
        _, kept = self.fill()
        traces = self.traces("game-7731")
        done = self.store.remove_game("game-7731")
        self.assertEqual((done["items"], done["sets"]), (4, 1))
        self.nothing_left(traces)
        entry = self.store.sets()[0]
        self.assertEqual((entry["items"], entry["removed"]), (4, 4))
        self.assertEqual({i["id"] for i in self.store.read_set(entry["id"])["items"]}, set(kept))
        self.assertEqual(set(self.store.version("old")[1]), set(kept))
        with self.assertRaises(sqlite3.IntegrityError):
            self.store._lab.execute("DELETE FROM answers")
        with self.assertRaises(Refused):
            self.store.remove_game("game-7731")

    def test_a_stopped_removal_runs_again(self) -> None:
        self.fill()
        traces = self.traces("game-7731")
        with patch.object(Store, "_sweep", side_effect=OSError), self.assertRaises(OSError):
            self.store.remove_game("game-7731")
        self.store.remove_game("game-7731")
        self.nothing_left(traces)


if __name__ == "__main__":
    unittest.main()
