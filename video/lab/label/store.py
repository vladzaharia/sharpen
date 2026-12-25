"""One folder outside the repository: answers in lab.sqlite, pictures beside it, games in index.sqlite.

Only index.sqlite knows which game a film is. Everything else carries random ids, so a game is taken
out by way of its films. Answers are only ever added. Undo adds a row that points at the one it undoes.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import threading
from collections.abc import Callable, Collection, Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import tasks
from .tasks import Record, Refused

ROLES = ("tuning", "final", "training")
UNSEEN = "unseen-"
USES = 10  # Comparisons a held-out game is good for, by part.
_ID = re.compile(r"[0-9a-f]{32}")
_BY = re.compile(r"[A-Z]{2,4}")
_GAME = re.compile(r"(?=.{1,64}$)[a-z0-9]+(-[a-z0-9]+)*")
_LINE = re.compile(r"[a-z0-9-]{1,40}")
PICTURE_BYTES = 32 * 1024 * 1024
_LONGEST_SECONDS = 3600.0

_LAB = """
CREATE TABLE IF NOT EXISTS pictures (
  id TEXT PRIMARY KEY, film TEXT NOT NULL, sha256 TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY, film TEXT NOT NULL, moment TEXT NOT NULL, task TEXT NOT NULL,
  place INTEGER, known TEXT, lines TEXT NOT NULL, ask TEXT NOT NULL, added TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS items_task ON items (task, id);
CREATE TABLE IF NOT EXISTS answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL, task TEXT NOT NULL, labeler TEXT NOT NULL,
  blind INTEGER NOT NULL, second_of INTEGER, seconds REAL NOT NULL, at TEXT NOT NULL,
  value TEXT, undoes INTEGER UNIQUE, CHECK ((value IS NULL) = (undoes IS NOT NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS answers_item ON answers (item, id);
CREATE TABLE IF NOT EXISTS sets (
  id TEXT PRIMARY KEY, role TEXT NOT NULL, frozen_at TEXT NOT NULL, sha256 TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS set_items (
  item TEXT NOT NULL, set_id TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (item, set_id)
) STRICT;
CREATE TRIGGER IF NOT EXISTS one_role BEFORE INSERT ON set_items
WHEN EXISTS (SELECT 1 FROM set_items WHERE item = NEW.item AND role <> NEW.role)
BEGIN SELECT RAISE(ABORT, 'an item has one role'); END;
CREATE TABLE IF NOT EXISTS versions (
  name TEXT PRIMARY KEY, part TEXT NOT NULL, added TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS version_sets (
  version TEXT NOT NULL, set_id TEXT NOT NULL, PRIMARY KEY (version, set_id)
) STRICT;
CREATE TABLE IF NOT EXISTS version_answers (
  version TEXT NOT NULL, item TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (version, item)
) STRICT;
CREATE TABLE IF NOT EXISTS comparisons (
  id TEXT PRIMARY KEY, set_id TEXT NOT NULL, part TEXT NOT NULL, old TEXT NOT NULL, new TEXT NOT NULL,
  result TEXT NOT NULL, at TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS removing (item TEXT PRIMARY KEY) STRICT;
CREATE TRIGGER IF NOT EXISTS answers_stay BEFORE UPDATE ON answers
BEGIN SELECT RAISE(ABORT, 'answers are only added'); END;
CREATE TRIGGER IF NOT EXISTS answers_kept BEFORE DELETE ON answers
WHEN NOT EXISTS (SELECT 1 FROM removing WHERE item = OLD.item)
BEGIN SELECT RAISE(ABORT, 'answers are only added'); END;
"""
_INDEX = """
CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, role TEXT) STRICT;
CREATE TABLE IF NOT EXISTS films (id TEXT PRIMARY KEY, game_id TEXT NOT NULL) STRICT;
"""
_LIVE = "a.value IS NOT NULL AND NOT EXISTS (SELECT 1 FROM answers u WHERE u.undoes = a.id)"


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _write(value: object) -> str:
    return json.dumps(value, separators=(",", ":"), sort_keys=True, allow_nan=False)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _replace(path: Path, data: bytes) -> None:
    """The whole new file or the whole old one."""
    half = path.with_suffix(".half")
    with os.fdopen(os.open(half, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600), "wb") as file:
        file.write(data)
    half.replace(path)


def _open(path: Path, schema: str) -> sqlite3.Connection:
    os.close(os.open(path, os.O_CREAT | os.O_RDWR, 0o600))
    db = sqlite3.connect(path, isolation_level=None, check_same_thread=False, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA secure_delete = ON")
    db.executescript(schema)
    return db


def out_of_backups(folder: Path, new: bool) -> bool:
    """Whether backups leave this folder out. A copy in a backup would outlive its removal."""
    try:
        if new:
            subprocess.run(
                ["/usr/bin/tmutil", "addexclusion", str(folder)], check=True, capture_output=True
            )
        said = subprocess.run(
            ["/usr/bin/tmutil", "isexcluded", str(folder)], check=True, capture_output=True
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return said.stdout.startswith(b"[Excluded]")


class Store:
    def __init__(
        self, folder: Path, no_backup: Callable[[Path, bool], bool] = out_of_backups
    ) -> None:
        self.folder = folder = folder.expanduser().resolve()
        if any((up / ".git").exists() for up in (folder, *folder.parents)):
            raise Refused("The folder must be outside a repository")
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        if not no_backup(folder, not (folder / "lab.sqlite").exists()):
            raise Refused("The folder is not kept out of backups")
        for name in ("pictures", "sets", "batches"):
            (folder / name).mkdir(mode=0o700, exist_ok=True)
        self._lock = threading.RLock()
        self._lab = _open(folder / "lab.sqlite", _LAB)
        self._index = _open(folder / "index.sqlite", _INDEX)

    def close(self) -> None:
        self._lab.close()
        self._index.close()

    @contextmanager
    def _change(self, db: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
        """One transaction. A change inside another is part of it."""
        with self._lock:
            if db.in_transaction:
                yield db
                return
            db.execute("BEGIN IMMEDIATE")
            try:
                yield db
            except BaseException:
                db.execute("ROLLBACK")
                raise
            db.execute("COMMIT")

    def _rows(self, sql: str, *values: object) -> list[sqlite3.Row]:
        with self._lock:
            return self._lab.execute(sql, values).fetchall()

    @contextmanager
    def together(self) -> Iterator[None]:
        """All that is added inside, or nothing. The index first: a film without items is no harm."""
        with self._change(self._lab), self._change(self._index):
            yield

    def batches(self, game_id: str) -> Path:
        """Where film of this game waits to be imported. It goes when the game goes."""
        if not _GAME.fullmatch(game_id):
            raise Refused("a game is lowercase letters, digits and single dashes")
        return self.folder / "batches" / game_id

    def write_files(self, without: str | None = None) -> None:
        """files.json: every file here by game, for the film store's removal to read."""
        with self._lock:
            of = dict(self._index.execute("SELECT id, game_id FROM films").fetchall())
            games: dict[str, list[str]] = {game: [] for game in of.values() if game != without}
            for row in self._rows("SELECT id, film FROM pictures ORDER BY id"):
                if of.get(row["film"]) in games:
                    path = self.picture_path(row["id"])
                    games[of[row["film"]]].append(str(path.relative_to(self.folder)))
            for waiting in sorted((self.folder / "batches").iterdir()):
                if waiting.name != without:
                    games.setdefault(waiting.name, []).extend(
                        str(path.relative_to(self.folder))
                        for path in sorted(waiting.rglob("*"))
                        if not path.is_dir()
                    )
            _replace(self.folder / "files.json", _write({"games": games}).encode())

    # What is shown

    def add_film(self, game_id: str) -> str:
        """A new random id for one film. The game's own id stays in the index."""
        self.batches(game_id)
        film = secrets.token_hex(16)
        with self._change(self._index) as db:
            other = db.execute(
                "SELECT id FROM games WHERE replace(id, '-', '') = ? AND id <> ?",
                (game_id.replace("-", ""), game_id),
            ).fetchone()
            if other:
                raise Refused(f"this game is already here as {other['id']}")
            db.execute("INSERT OR IGNORE INTO games (id) VALUES (?)", (game_id,))
            db.execute("INSERT INTO films VALUES (?, ?)", (film, game_id))
        return film

    def add_picture(self, film: str, jpeg: bytes, size: tuple[int, int]) -> str:
        if not jpeg.startswith(b"\xff\xd8") or len(jpeg) > PICTURE_BYTES:
            raise Refused("picture")
        picture = secrets.token_hex(16)
        path = self.picture_path(picture)
        try:
            with os.fdopen(
                os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb"
            ) as file:
                file.write(jpeg)
            with self._change(self._lab) as db:
                db.execute(
                    "INSERT INTO pictures VALUES (?, ?, ?, ?, ?)",
                    (picture, film, digest(jpeg), *size),
                )
        except BaseException:
            path.unlink(missing_ok=True)
            raise
        return picture

    def drop_files(self, pictures: Sequence[str]) -> None:
        """The files of pictures whose rows were never kept."""
        for picture in pictures:
            if not self._rows("SELECT 1 FROM pictures WHERE id = ?", picture):
                self.picture_path(picture).unlink(missing_ok=True)

    def add_item(
        self,
        film: str,
        moment: str,
        task: str,
        ask: Record,
        *,
        lines: Sequence[str] = (),
        practice: tuple[int, Record] | None = None,
    ) -> str:
        """`ask` is all the page may know. `practice` is a place in the row and the known answer."""
        if task not in tasks.ALL or not _ID.fullmatch(moment):
            raise Refused("item")
        if not all(_LINE.fullmatch(line) for line in lines):
            raise Refused("line")
        item = secrets.token_hex(16)
        place, known = (practice[0], _write(practice[1])) if practice else (None, None)
        with self._change(self._lab) as db:
            sizes = {
                r["id"]: (r["width"], r["height"])
                for r in db.execute(
                    "SELECT id, width, height FROM pictures WHERE film = ?", (film,)
                )
            }
            tasks.check_ask(task, ask, sizes)
            db.execute(
                "INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (item, film, moment, task, place, known, _write(sorted(lines)), _write(ask), now()),
            )
        return item

    def picture_path(self, picture: str) -> Path:
        return self.folder / "pictures" / f"{picture}.jpg"

    def picture(self, picture: str) -> bytes | None:
        if not _ID.fullmatch(picture) or not self._rows(
            "SELECT 1 FROM pictures WHERE id = ?", picture
        ):
            return None
        return self.picture_path(picture).read_bytes()

    def has_practice(self) -> bool:
        return bool(self._rows("SELECT 1 FROM items WHERE place IS NOT NULL LIMIT 1"))

    # What is asked and answered

    def _queue(self, task: str, by: str, second: bool) -> list[sqlite3.Row]:
        """Practice first, then what this person has not answered and may."""
        rows = self._rows(
            f"""SELECT i.*, COUNT(a.id) AS given, COALESCE(MAX(a.labeler = ?), 0) AS mine
                FROM items i LEFT JOIN answers a ON a.item = i.id AND {_LIVE}
                WHERE i.task = ? GROUP BY i.id ORDER BY i.place IS NULL, i.place, i.id""",
            by,
            task,
        )
        share = tasks.SECOND_SHARE[task]
        out = []
        for row in rows:
            if row["mine"]:
                continue
            again = row["given"] == 1 and int(row["id"][:8], 16) < share * 2**32
            if row["place"] is not None or again or (row["given"] == 0 and not second):
                out.append(row)
        return out

    def _shown(self, row: sqlite3.Row) -> Record:
        """What the page gets. Never a line, a known answer or that somebody else has answered."""
        ask = json.loads(row["ask"])
        sizes = {
            one["id"]: (one["width"], one["height"])
            for one in self._rows(
                "SELECT id, width, height FROM pictures WHERE film = ?", row["film"]
            )
        }
        ask["pictures"] = [{"id": p, "size": sizes[p]} for p in ask["pictures"]]
        return {
            "id": row["id"],
            "task": row["task"],
            "practice": row["place"] is not None,
            "ask": ask,
        }

    def left(self, by: str, second: bool) -> Record:
        _person(by)
        return {task: len(self._queue(task, by, second)) for task in tasks.ALL}

    def next(self, task: str, by: str, second: bool) -> Record:
        _person(by)
        if task not in tasks.ALL:
            raise Refused("task")
        queue = self._queue(task, by, second)
        return {"left": len(queue), "item": self._shown(queue[0]) if queue else None}

    def answer(self, item: str, by: str, seconds: object, value: object) -> Record:
        """Adds the answer. For practice, what was right comes back."""
        _person(by)
        took = round(tasks.number(seconds, 0, _LONGEST_SECONDS), 2)
        with self._change(self._lab) as db:
            row = db.execute("SELECT * FROM items WHERE id = ?", (item,)).fetchone()
            if row is None:
                raise Refused("item")
            ask = self._shown(row)["ask"]
            checked = tasks.check(row["task"], value, ask["pictures"][0]["size"])
            live = db.execute(
                f"SELECT a.id, a.labeler FROM answers a WHERE a.item = ? AND {_LIVE} ORDER BY a.id",
                (item,),
            ).fetchall()
            if any(one["labeler"] == by for one in live):
                raise Refused("already answered")
            # Practice shows its answer afterwards, so a repeat of it is not blind.
            seen = (
                row["known"] is not None
                and db.execute(
                    "SELECT 1 FROM answers WHERE item = ? AND labeler = ?", (item, by)
                ).fetchone()
            )
            db.execute(
                "INSERT INTO answers (item, task, labeler, blind, second_of, seconds, at, value)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    item,
                    row["task"],
                    by,
                    0 if seen else 1,
                    live[0]["id"] if live else None,
                    took,
                    now(),
                    _write(checked),
                ),
            )
        if row["known"] is None:
            return {}
        known = json.loads(row["known"])
        right, of = tasks.mark(row["task"], checked, known, ask.get("reach", 0))
        return {"known": known, "right": right, "of": of}

    def undo(self, task: str, by: str) -> Record | None:
        """Takes back this person's last answer to this task and returns the item with that answer."""
        _person(by)
        with self._change(self._lab) as db:
            last = db.execute(
                f"SELECT a.* FROM answers a WHERE a.task = ? AND a.labeler = ? AND {_LIVE}"
                " ORDER BY a.id DESC LIMIT 1",
                (task, by),
            ).fetchone()
            if last is None:
                return None
            db.execute(
                "INSERT INTO answers (item, task, labeler, blind, seconds, at, undoes) VALUES (?, ?, ?, ?, 0, ?, ?)",
                (last["item"], task, by, last["blind"], now(), last["id"]),
            )
            row = db.execute("SELECT * FROM items WHERE id = ?", (last["item"],)).fetchone()
            return {"item": self._shown(row), "was": json.loads(last["value"])}

    # Sets

    def freeze(self, role: str, games: Sequence[str], only: Sequence[str] = tasks.ALL) -> Record:
        """Everything answered from these games becomes one set. A game keeps its first role for good."""
        if role not in ROLES:
            raise Refused("role")
        games = list(dict.fromkeys(games))
        items: list[Record] = []
        waiting = 0
        with self._lock:
            films: list[str] = []
            for game in games:
                row = self._index.execute("SELECT role FROM games WHERE id = ?", (game,)).fetchone()
                if row is None:
                    raise Refused("unknown game")
                if row["role"] not in (None, role):
                    raise Refused(f"A game is already {row['role']}")
                films += [
                    r["id"]
                    for r in self._index.execute("SELECT id FROM films WHERE game_id = ?", (game,))
                ]
            for film in sorted(films):
                hashes = {
                    r["id"]: r["sha256"]
                    for r in self._rows("SELECT id, sha256 FROM pictures WHERE film = ?", film)
                }
                for row in self._rows(
                    "SELECT * FROM items WHERE film = ? AND place IS NULL ORDER BY id", film
                ):
                    if role == "training" and any(
                        line.startswith(UNSEEN) for line in json.loads(row["lines"])
                    ):
                        raise Refused("an unseen game is never trained on")
                    if row["task"] not in only:
                        continue
                    first = self._rows(
                        f"SELECT a.* FROM answers a WHERE a.item = ? AND {_LIVE} ORDER BY a.id LIMIT 1",
                        row["id"],
                    )
                    if not first:
                        waiting += 1
                        continue
                    ask = json.loads(row["ask"])
                    items.append(
                        {
                            "id": row["id"],
                            "film": film,
                            "moment": row["moment"],
                            "task": row["task"],
                            "lines": json.loads(row["lines"]),
                            "ask": ask,
                            "pictures": {p: hashes[p] for p in ask["pictures"]},
                            "answer": first[0]["id"],
                            "truth": json.loads(first[0]["value"]),
                        }
                    )
            if not items:
                raise Refused("nothing is answered")
            set_id = secrets.token_hex(16)
            sha = self._write_set({"id": set_id, "role": role, "items": items})
            # The game's role first: if this stops halfway, the game is only more tied than needed.
            with self._change(self._index) as db:
                db.executemany(
                    "UPDATE games SET role = ? WHERE id = ?", [(role, game) for game in games]
                )
            with self._change(self._lab) as db:
                db.execute(
                    "INSERT INTO sets (id, role, frozen_at, sha256) VALUES (?, ?, ?, ?)",
                    (set_id, role, now(), sha),
                )
                db.executemany(
                    "INSERT INTO set_items VALUES (?, ?, ?)",
                    [(i["id"], set_id, role) for i in items],
                )
        return {
            "id": set_id,
            "role": role,
            "items": len(items),
            "unanswered": waiting,
            "sha256": sha,
        }

    def _set_path(self, set_id: str, sha: str) -> Path:
        return self.folder / "sets" / f"{set_id}-{sha[:16]}.json"

    def _write_set(self, manifest: Record) -> str:
        data = _write(manifest).encode()
        sha = digest(data)
        self._set_path(manifest["id"], sha).write_bytes(data)
        return sha

    def read_set(self, set_id: str) -> Record:
        """The manifest, refused if it or a picture has changed since it was frozen."""
        rows = self._rows("SELECT * FROM sets WHERE id = ?", set_id)
        if not rows:
            raise Refused("unknown set")
        data = self._set_path(set_id, rows[0]["sha256"]).read_bytes()
        if digest(data) != rows[0]["sha256"]:
            raise Refused("the set has changed")
        manifest: Record = json.loads(data)
        pictures = {p: sha for item in manifest["items"] for p, sha in item["pictures"].items()}
        for picture, sha in pictures.items():
            if digest(self.picture_path(picture).read_bytes()) != sha:
                raise Refused("a picture has changed")
        return manifest

    def sets(self) -> list[Record]:
        parts = [
            r["part"] for r in self._rows("SELECT DISTINCT part FROM comparisons ORDER BY part")
        ]
        return [
            {**dict(r), "uses": {p: n for p in parts if (n := self.uses(r["id"], p))}}
            for r in self._rows(
                "SELECT s.id, role, frozen_at, removed, (SELECT COUNT(*) FROM set_items WHERE set_id = s.id) AS items"
                " FROM sets s ORDER BY frozen_at, s.id"
            )
        ]

    def games(self, films: Iterable[str]) -> dict[str, int]:
        """A number for each film, the same for films of one game. The game's id stays in the index."""
        with self._lock:
            of = dict(self._index.execute("SELECT id, game_id FROM films").fetchall())
        places = {game: n for n, game in enumerate(sorted(set(of.values())))}
        return {film: places[of[film]] for film in films}

    # Versions

    def add_version(
        self, name: str, part: str, answers: Mapping[str, Record], trained: Collection[str]
    ) -> None:
        """What a version answered, and the training sets it learned from.

        Stored once: the same name cannot come with other answers or other training sets. A game has
        one role, so a version of training sets only has learned from no held-out game.
        """
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,60}", name):
            raise Refused("name")
        with self._change(self._lab) as db:
            known = {r["id"] for r in db.execute("SELECT id FROM items WHERE place IS NULL")}
            if not answers or not set(answers) <= known:
                raise Refused("unknown item")
            for set_id in trained:
                of = db.execute("SELECT role FROM sets WHERE id = ?", (set_id,)).fetchone()
                if of is None:
                    raise Refused("unknown set")
                if of["role"] != "training":
                    raise Refused(f"trained on a {of['role']} set")
            row = db.execute("SELECT part FROM versions WHERE name = ?", (name,)).fetchone()
            if row is None:
                db.execute("INSERT INTO versions VALUES (?, ?, ?)", (name, part, now()))
                db.executemany(
                    "INSERT INTO version_sets VALUES (?, ?)", [(name, one) for one in set(trained)]
                )
            elif row["part"] != part:
                raise Refused("the version does another job")
            elif set(self.trained(name)) != set(trained):
                raise Refused("the version was trained on other sets")
            for item, value in answers.items():
                text = _write(value)
                old = db.execute(
                    "SELECT value FROM version_answers WHERE version = ? AND item = ?", (name, item)
                ).fetchone()
                if old is None:
                    db.execute("INSERT INTO version_answers VALUES (?, ?, ?)", (name, item, text))
                elif old["value"] != text:
                    raise Refused("the version has already answered this")

    def version(self, name: str) -> tuple[str, dict[str, Any]]:
        rows = self._rows("SELECT part FROM versions WHERE name = ?", name)
        if not rows:
            raise Refused("unknown version")
        answers = self._rows("SELECT item, value FROM version_answers WHERE version = ?", name)
        return rows[0]["part"], {r["item"]: json.loads(r["value"]) for r in answers}

    def trained(self, name: str) -> list[str]:
        rows = self._rows("SELECT set_id FROM version_sets WHERE version = ? ORDER BY 1", name)
        return [r["set_id"] for r in rows]

    def uses(self, set_id: str, part: str) -> int:
        """Comparisons on any game of this set, in whichever set the game was then."""
        with self._lock:
            films = "SELECT film FROM items JOIN set_items ON item = id WHERE set_id = ?"
            own = {r["film"] for r in self._rows(films, set_id)}
            of = dict(self._index.execute("SELECT id, game_id FROM films").fetchall())
            games = {of[film] for film in own}
            return int(
                self._rows(
                    """SELECT COUNT(*) AS n FROM comparisons WHERE part = ? AND set_id IN (
                         SELECT set_id FROM set_items JOIN items ON item = id
                         WHERE film IN (SELECT value FROM json_each(?)))""",
                    part,
                    _write([film for film, game in of.items() if game in games]),
                )[0]["n"]
            )

    def add_comparison(self, set_id: str, part: str, old: str, new: str, result: Record) -> str:
        """Counts only, so it may stay when a game goes."""
        key = secrets.token_hex(16)
        with self._change(self._lab) as db:
            db.execute(
                "INSERT INTO comparisons VALUES (?, ?, ?, ?, ?, ?, ?)",
                (key, set_id, part, old, new, _write(result), now()),
            )
        return key

    def agreement(self) -> dict[str, list[tuple[Record, Record]]]:
        """First and second answers to the same item, by task, practice left out."""
        out: dict[str, list[tuple[Record, Record]]] = {task: [] for task in tasks.ALL}
        for row in self._rows(
            f"""SELECT a.task, b.value AS first, a.value AS second FROM answers a
                JOIN answers b ON b.id = a.second_of JOIN items i ON i.id = a.item
                WHERE i.place IS NULL AND {_LIVE}
                AND NOT EXISTS (SELECT 1 FROM answers u WHERE u.undoes = b.id)"""
        ):
            out[row["task"]].append((json.loads(row["first"]), json.loads(row["second"])))
        return out

    def seconds(self) -> dict[str, tuple[int, float]]:
        """Answers given and time taken by task, undone ones included since they took time too."""
        rows = self._rows(
            "SELECT task, COUNT(*) AS n, SUM(seconds) AS s FROM answers WHERE value IS NOT NULL GROUP BY task"
        )
        return {r["task"]: (r["n"], r["s"]) for r in rows}

    # Removal

    def remove_game(self, game_id: str) -> Record:
        """Takes a game out of everything here. The index goes last, so a stopped removal can run again."""
        waiting = self.batches(game_id)
        with self._lock:
            known = self._index.execute("SELECT 1 FROM games WHERE id = ?", (game_id,)).fetchone()
            if known is None and not waiting.exists():
                raise Refused("unknown game")
            films = {
                r["id"]
                for r in self._index.execute("SELECT id FROM films WHERE game_id = ?", (game_id,))
            }
            gone = {r["id"] for r in self._rows("SELECT id, film FROM items") if r["film"] in films}
            changed = {}
            for row in self._rows("SELECT id, sha256 FROM sets"):
                manifest = json.loads(self._set_path(row["id"], row["sha256"]).read_bytes())
                kept = [item for item in manifest["items"] if item["id"] not in gone]
                if len(kept) < len(manifest["items"]):
                    sha = self._write_set({**manifest, "items": kept})
                    changed[row["id"]] = (sha, len(manifest["items"]) - len(kept))
            with self._change(self._lab) as db:
                db.executemany("INSERT INTO removing VALUES (?)", [(item,) for item in gone])
                for table in ("answers", "version_answers", "set_items"):
                    db.execute(f"DELETE FROM {table} WHERE item IN (SELECT item FROM removing)")
                db.execute("DELETE FROM items WHERE id IN (SELECT item FROM removing)")
                db.executemany("DELETE FROM pictures WHERE film = ?", [(film,) for film in films])
                db.executemany(
                    "UPDATE sets SET sha256 = ?, removed = removed + ? WHERE id = ?",
                    [(sha, count, set_id) for set_id, (sha, count) in changed.items()],
                )
                db.execute("DELETE FROM removing")
            files = self._sweep()
            if waiting.exists():
                files += sum(not path.is_dir() for path in waiting.rglob("*"))
                shutil.rmtree(waiting)
            self.write_files(without=game_id)
            self._lab.execute("VACUUM")
            with self._change(self._index) as db:
                db.execute("DELETE FROM films WHERE game_id = ?", (game_id,))
                db.execute("DELETE FROM games WHERE id = ?", (game_id,))
            self._index.execute("VACUUM")
        return {"items": len(gone), "files": files, "sets": len(changed)}

    def _sweep(self) -> int:
        """Deletes every file no row names, those of a removal that stopped halfway too."""
        kept = {self.picture_path(r["id"]) for r in self._rows("SELECT id FROM pictures")}
        kept |= {
            self._set_path(r["id"], r["sha256"]) for r in self._rows("SELECT id, sha256 FROM sets")
        }
        stray = [
            p
            for name in ("pictures", "sets")
            for p in (self.folder / name).iterdir()
            if p not in kept
        ]
        for path in stray:
            path.unlink()
        return len(stray)


def _person(by: str) -> None:
    if not _BY.fullmatch(by):
        raise Refused("initials")
