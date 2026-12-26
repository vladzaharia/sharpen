"""Film comes in whole or not at all, and a model is not given the answers."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from label import feed, tasks
from label.tasks import Refused
from label.tests.test_store import Folder, said


class FeedTest(Folder):
    def setUp(self) -> None:
        super().setUp()
        self.top = self.store.batches("game-1") / "first"
        self.top.mkdir(parents=True)
        cv2.imwrite(str(self.top / "a.jpg"), np.zeros((40, 60, 3), np.uint8))
        (self.top / "broken.jpg").write_bytes(b"\xff\xd8 not a picture")
        cv2.imwrite(str(self.top.parent / "outside.jpg"), np.zeros((40, 60, 3), np.uint8))

    def batch(self, *asks: Any, pictures: Any = None) -> Path:
        items = [
            {"moment": "first", "task": task, "lines": ["division-10"], "ask": ask}
            for task, ask in asks
        ]
        path = self.top / "batch.json"
        path.write_text(json.dumps({"pictures": pictures or {"a": "a.jpg"}, "items": items}))
        return path

    def load(self, game: str, path: Path) -> int:
        return feed.load(self.store, game, path, lambda _: True)

    def files(self) -> Any:
        return json.loads((self.root / "files.json").read_bytes())["games"]

    def test_sizes_come_from_the_pictures(self) -> None:
        good = {"pictures": ["a"]}
        path = self.batch((tasks.NUMBER, good), (tasks.DOTS, good))
        self.assertEqual(self.load("game-1", path), 2)
        shown = self.store.next(tasks.DOTS, "AB", False)["item"]
        self.assertEqual([p["size"] for p in shown["ask"]["pictures"]], [(60, 40)])
        moments = {r["moment"] for r in self.store._rows("SELECT moment FROM items")}
        self.assertEqual(len(moments), 1)
        self.assertNotIn("first", moments)

    def test_one_bad_item_and_nothing_is_kept(self) -> None:
        good = (tasks.NUMBER, {"pictures": ["a"]})
        for batch in (
            self.top / "nothing.json",
            lambda: self.batch(),
            lambda: self.batch(good, (tasks.NUMBER, {"pictures": ["a"], "guess": "17"})),
            lambda: self.batch(good, (tasks.NUMBER, {"pictures": ["b"]})),
            lambda: self.batch(good, (tasks.NUMBER, {"pictures": []})),
            lambda: self.batch(good, (tasks.DOTS, {"pictures": ["a", "a"]})),
            lambda: self.batch(good, ("faces", {"pictures": ["a"]})),
            lambda: self.batch(
                good, (tasks.FOLLOW, {"pictures": ["a"] * 21, "every": 1, "start": [61, 5]})
            ),
            lambda: self.batch(good, pictures={"a": "a.jpg", "b": "broken.jpg"}),
            lambda: self.batch(good, pictures={"a": "a.jpg", "b": "../outside.jpg"}),
            lambda: self.batch(good, pictures={"a": "a.jpg", "b": "gone.jpg"}),
        ):
            path = batch if isinstance(batch, Path) else batch()
            with self.subTest(batch=path.exists() and path.read_text()):
                with self.assertRaises(Refused):
                    self.load("game-1", path)
                self.assertEqual(self.store._rows("SELECT id FROM items"), [])
                self.assertEqual(self.store._rows("SELECT id FROM pictures"), [])
                self.assertEqual(self.store.games([]), {})
                self.assertEqual(self.store._index.execute("SELECT * FROM films").fetchall(), [])
                self.assertEqual(list((self.root / "pictures").iterdir()), [])

    def test_a_game_has_one_spelling(self) -> None:
        self.top = self.store.batches("game-12")
        self.top.mkdir()
        cv2.imwrite(str(self.top / "a.jpg"), np.zeros((40, 60, 3), np.uint8))
        path = self.batch((tasks.NUMBER, {"pictures": ["a"]}))
        self.load("game-12", path)
        for other in ("Game-12", "game12", "game-1-2", "game_12", " game-12", "game-12-", ""):
            with self.subTest(game=other), self.assertRaises(Refused):
                self.store.add_film(other)
            with self.assertRaises(Refused):
                self.load(other, path)
        self.load("game-12", path)

    def test_only_a_game_that_may_still_be_used(self) -> None:
        path = self.batch((tasks.NUMBER, {"pictures": ["a"]}))
        for answer in (False, None):
            with self.assertRaises(Refused):
                feed.load(self.store, "game-1", path, {"game-1": answer}.get)
        with self.assertRaises(Refused):
            feed.load(self.store, "game-1", path)
        self.assertEqual(self.store._rows("SELECT id FROM items"), [])

    def test_a_batch_waits_under_its_own_game(self) -> None:
        path = self.batch((tasks.NUMBER, {"pictures": ["a"]}))
        with self.assertRaises(Refused):
            self.load("game-2", path)

    def test_files_are_listed_by_game_and_all_go_with_it(self) -> None:
        self.load("game-1", self.batch((tasks.NUMBER, {"pictures": ["a"]})))
        self.game("game-2", 1)
        self.store.write_files()
        listed = self.files()
        self.assertEqual(sorted(listed), ["game-1", "game-2"])
        self.assertIn("batches/game-1/first/batch.json", listed["game-1"])
        self.assertEqual(sum(f.startswith("pictures/") for f in listed["game-1"]), 1)
        self.assertTrue(all((self.root / f).is_file() for fs in listed.values() for f in fs))
        self.store.remove_game("game-1")
        self.assertFalse(any((self.root / f).exists() for f in listed["game-1"]))
        self.assertEqual(self.files(), {"game-2": listed["game-2"]})
        self.assertFalse(
            any(b"game-1" in p.read_bytes() for p in self.root.rglob("*") if p.is_file())
        )
        self.assertFalse(self.store.batches("game-1").exists())
        with self.assertRaises(Refused):
            self.store.remove_game("..")

    def test_film_that_was_never_imported_goes_too(self) -> None:
        self.assertEqual(self.store.remove_game("game-1")["files"], 3)
        self.assertFalse(self.store.batches("game-1").exists())

    def test_a_question_never_carries_more_than_it_needs(self) -> None:
        film = self.store.add_film("one")
        picture = self.store.add_picture(film, b"\xff\xd8", (60, 40))
        with self.assertRaises(Refused):
            self.store.add_item(
                film, "a" * 32, tasks.NUMBER, {"pictures": [picture], "guess": "17"}
            )

    def test_a_model_is_given_no_truth(self) -> None:
        item = self.game("one", 1)[0]
        self.store.answer(item, "AB", 1, said("17", "maroon"))
        made = self.store.freeze("final", ["one"])
        got = feed.questions(self.store, made["id"])
        self.assertEqual([set(i) for i in got["items"]], [{"id", "task", "ask"}])
        self.assertTrue(all(Path(p).is_file() for p in got["pictures"].values()))
        self.assertEqual(list(got["pictures"]), got["items"][0]["ask"]["pictures"])
        for hidden in ("truth", "maroon", "division-10", "one"):
            self.assertNotIn(f'"{hidden}"', json.dumps(got))
