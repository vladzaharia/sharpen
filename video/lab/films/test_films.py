"""The program that saves games. Every film here is drawn, and nothing reaches the network."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import unittest
import uuid
from dataclasses import replace
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import ClassVar
from unittest import mock
from zoneinfo import ZoneInfo

from livebarn import Block, LiveBarnError, Quote, Recording, client, plan_blocks
from livebarn.catalog import resolve
from livebarn.planning import milliseconds
from processor import cut as taking
from processor import job as processor
from processor.contract import JobError, given
from processor.media import Usage

from . import __main__ as program
from . import cut as cutting
from . import folder as folders
from . import games, index, saving
from .cut import CutError, cut, join
from .folder import Folder
from .index import Lab, LabError, Unreachable
from .saving import LIMITS, Stopped, choose, finish, save

SAVE = ("save", "1", "--for", "test", "--spend", "60", "--text-live", "2020-01-01")
LOGIN = ("me@example.com", "made-up password")
HALF = 1_800_000
END = 1_861_920_000_000  # 2029-01-01
RED, BLUE = "red", "blue"
# The real ones. Every other test has a stand-in for them.
DAILY_JOB, OUT_OF_BACKUPS = program.daily_job, folders._out_of_backups


def answer(number: int, league: int = 3218, sheet: int = 1, kind: str = "g") -> dict:
    def team(key: int, name: str) -> dict:
        return {"type": "teams", "id": str(key), "attributes": {"name": name, "league_id": league}}

    day = "2026-12-30" if number == 2 else "2026-12-29"
    return {
        "data": {
            "id": str(number),
            "attributes": {
                "event_type_id": kind,
                "resource_id": sheet,
                "start": f"{day}T20:15:00",
                "end": f"{day}T21:00:00",
                "hteam_id": 11,
                "vteam_id": 12,
                "league_id": None,
            },
        },
        "included": [team(11, "Chiefs"), team(12, "Bulldogs")],
    }


def calendar(event: dict, *others: dict):
    """The calendar's answers about one event, and about its day with the others on it."""

    def fetch(path: str) -> dict:
        if not path.startswith("/v1/events?"):
            return event
        events = [event["data"], *others]
        return {"data": events, "meta": {"page": {"total": len(events)}}}

    return fetch


def read(allowed, number, purpose):
    return games.read_game(allowed, number, purpose, fetch=calendar(answer(number)))


class Server:
    """Answers like the lab, from memory. test/store.lab.ts holds the real one to the same words."""

    def __init__(self):
        self.films: dict[str, dict] = {}
        self.files: dict[str, dict] = {}
        self.bucket: dict[str, bytes] = {}
        self.parts: dict[tuple[str, int], bytes] = {}
        self.refuse: dict[str, str] = {}
        self.down: set[str] = set()
        self.broken: dict[str, int] = {}
        self.lost: dict[str, int] = {}
        self.copy_ends = END
        self.teams = ["Chiefs", "Bulldogs"]
        self.done = True
        self.asked: list[str] = []
        self.cases: list[dict] = []
        self.sheets: list[dict] = []
        # The key it takes, the one before, and which requests go to a place that still has that one.
        self.key: str = "key"
        self.old: str | None = None
        self.stale: list[bool] = []
        self.open_to_all = False

    # One connection for each request, as http.client has them.
    def request(self, method, path, body, headers):
        action = path.split("/")[1]
        self.asked.append(action)
        if action in self.down:
            raise OSError
        key = self.old if self.stale and self.stale.pop(0) else self.key
        if not self.open_to_all and headers != {"Authorization": f"Bearer {key}"}:
            return self.reply(401, b"")
        # So many times the bucket fails, and then it works again.
        if self.broken.get(action):
            self.broken[action] -= 1
            return self.reply(500, {"error": "failed"})
        if action in self.refuse:
            return self.reply(409, {"error": self.refuse[action]})
        if action == "part":
            _, _, _film, file, number = path.split("/")
            self.parts[file, int(number)] = body
            return self.reply(200, {"partNumber": int(number), "etag": f"e{number}"})
        getattr(self, "on_" + action.replace("-", "_"))(json.loads(body))
        # So many times it is done, and the answer does not arrive.
        if self.lost.get(action):
            self.lost[action] -= 1
            raise OSError

    def reply(self, status, body):
        self.status = status
        self._body = io.BytesIO(body if isinstance(body, bytes) else json.dumps(body).encode())

    def getresponse(self):
        return self

    def read(self, size):
        return self._body.read(size)

    def close(self):
        pass

    def add_film(self, state="saved", expires=END, game=1, purpose="test") -> str:
        film = str(uuid.uuid4())
        self.films[film] = {
            "id": film, "game": f"kraken-{game}", "state": state, "expiresAt": expires, "purpose": purpose,
            "askedAt": END - 86_400_000, "start": "2026-12-29T20:15:00", "end": "2026-12-29T21:00:00",
            "home": "Chiefs", "away": "Bulldogs",
        }  # fmt: skip
        return film

    def add_file(self, film, kind="film", place="bucket", data=b"film") -> str:
        file = str(uuid.uuid4())
        self.files[file] = {
            "id": file, "film": film, "kind": kind, "place": place, "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(), "goneBy": END if place == "mac" else None,
        }  # fmt: skip
        if place == "bucket":
            self.bucket[file] = data
        return file

    def on_cases(self, _body):
        self.reply(200, self.cases)

    def on_sheets(self, _body):
        self.reply(200, self.sheets)

    def on_status(self, _body):
        self.reply(200, {"films": list(self.films.values()), "files": list(self.files.values()), "leftOut": []})

    def refusal(self, game):
        known = [film["state"] for film in self.films.values() if film["game"] == f"kraken-{game['game']}"]
        return self.refuse.get(str(game["game"])) or (known[0] if known else None)

    def on_check(self, body):
        self.reply(200, [self.refusal(game) for game in body["games"]])

    def on_begin(self, body):
        game = body["game"]
        if refused := self.refusal(game):
            return self.reply(409, {"error": refused})
        film = self.add_film("saving", game=game["game"], purpose=game["purpose"])
        self.films[film].update(start=game["start"], end=game["end"])
        self.reply(200, {"film": film, "expiresAt": END})

    def on_file(self, body):
        if self.films[body["film"]]["state"] == "saving":
            self.erase(body["film"], "bucket")
        file = str(uuid.uuid4())
        ends = self.copy_ends if body["place"] == "mac" else END
        self.files[file] = {"id": file, **body, "goneBy": ends if body["place"] == "mac" else None}
        self.reply(200, {"file": file, "expiresAt": ends})

    def on_finish(self, body):
        # The bucket ends an upload that lay a day, and its parts with it.
        if any((body["file"], part["partNumber"]) not in self.parts for part in body["parts"]):
            return self.reply(409, {"error": "not_joined"})
        data = b"".join(self.parts.pop((body["file"], part["partNumber"])) for part in body["parts"])
        assert hashlib.sha256(data).hexdigest() == self.files[body["file"]]["sha256"]
        self.bucket[body["file"]] = data
        self.films[body["film"]]["state"] = "saved"
        self.reply(200, {"expiresAt": END})

    def on_open(self, body):
        if self.films[body["film"]]["purpose"] != body["purpose"]:
            return self.reply(409, {"error": "wrong_purpose"})
        self.reply(200, self.bucket[body["file"]])

    def on_change(self, body):
        self.films[body["film"]]["purpose"] = body["purpose"]
        self.reply(200, {})

    def erase(self, film, place):
        found = [file for file in self.files.values() if file["film"] == film and file["place"] == place]
        for file in found:
            del self.files[file["id"]]
            self.bucket.pop(file["id"], None)
        return found

    def on_drop(self, body):
        assert self.films[body["film"]]["state"] == "saving"
        self.erase(body["film"], "bucket")
        del self.films[body["film"]]
        self.reply(200, {})

    def removed(self, film):
        film["state"] = "withdrawn"
        deleted = [
            {"kind": file["kind"], "place": "bucket", "file": file["id"], "bytes": file["bytes"]}
            for file in (self.erase(film["id"], "bucket") if self.done else [])
        ]
        mac = [file["id"] for file in self.files.values() if file["film"] == film["id"] and file["place"] == "mac"]
        return {
            "film": film["id"], "game": film["game"], "start": film["start"], "done": self.done,
            "deleted": deleted, "mac": mac, "label": [],
        }  # fmt: skip

    def on_remove(self, body):
        self.reply(200, self.removed(self.films[body["film"]]))

    def on_leave_out(self, body):
        known = body["team"] in self.teams
        removed = [self.removed(film) for film in self.films.values() if known]
        self.reply(200, {"known": known, "teams": [] if known else self.teams, "removed": removed})

    def on_gone(self, body):
        for file in body["files"]:
            self.files.pop(file, None)
        self.reply(200, {})


class Barn:
    """LiveBarn's public interface, with a drawn half hour for each block."""

    def __init__(self, left=500, fail: BaseException | None = None, charged=30, bit_rate=8_000_000, late=0):
        self.left, self.fail, self.charged, self.bit_rate, self.late = left, fail, charged, bit_rate, late
        self.charged_minutes, self.uncertain = 0, False
        self.spent: list[int] = []
        # Each half hour it was asked to load, as the calendar's clock has it.
        self.loaded: list[tuple[int, str]] = []

    def quote(self, venue, surface, start, end, *, view):
        assert view == "pano"
        blocks = tuple(
            replace(block, start_ms=block.start_ms + self.late, end_ms=block.end_ms + self.late)
            for block in plan_blocks(start, end)
        )
        return Quote(venue, surface, view, blocks, self.left, milliseconds(start), milliseconds(end), self.bit_rate)

    def film(self, _start: str, path: Path) -> None:
        path.write_bytes(b"recording")

    def download(self, quote, directory, *, max_minutes):
        (block,) = quote.blocks
        start = datetime.fromtimestamp(block.start_ms / 1000, ZoneInfo("America/Los_Angeles")).strftime("%H:%M")
        self.spent.append(max_minutes)
        self.loaded.append((quote.surface_id, start))
        self.charged_minutes = self.charged
        path = Path(tempfile.mkdtemp(prefix="livebarn-", dir=directory)) / "1.mp4"
        self.film(start, path)
        if isinstance(self.fail, LiveBarnError):
            self.fail.charged_minutes, self.fail.uncertain = self.charged_minutes, self.uncertain
        if self.fail:
            raise self.fail
        return (Recording(path, block, 9, "", max_minutes),)


def simple_cut(recording, block, piece):
    assert recording.read_bytes() == b"recording" and isinstance(block, Block)
    piece.write_bytes(b"piece")


def simple_join(pieces, film):
    assert {piece.read_bytes() for piece in pieces} == {b"piece"}
    film.write_bytes(b"the game")


def simple():
    """Stands in for ffmpeg."""
    return mock.patch.multiple(saving, cut=simple_cut, join=simple_join)


class Cf:
    """Stands in for `cf`: takes the key on stdin and gives it to the stand-in store."""

    def __init__(self, server: Server):
        self.server = server
        self.commands: list[list[str]] = []
        self.options: list[dict] = []
        self.keys: list[str] = []
        self.logged_in = True
        self.works = True
        self.takes_hold = True
        self.at_change = lambda _number: None

    def __call__(self, command, **options):
        def done(code, out):
            return subprocess.CompletedProcess(command, code, out, "CF-WORDS")

        if command[1:3] == ["auth", "whoami"]:
            return done(0, json.dumps({"authenticated": self.logged_in, "email": "CF-WORDS"}))
        self.commands.append(command)
        self.options.append(options)
        self.keys.append(options["input"])
        self.at_change(len(self.keys))
        if not (self.logged_in and self.works):
            return done(1, "CF-WORDS")
        if self.takes_hold:
            self.server.old, self.server.key = self.server.key, options["input"]
        return done(0, "CF-WORDS")


class Clock:
    def __init__(self):
        self.now = 0

    def __call__(self):
        return self.now

    def wait(self, seconds):
        self.now += seconds


class Films(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())) / "films"
        self.env = self.root.parent / "made-up.env"
        self.env.write_text(f"LIVEBARN_EMAIL={LOGIN[0]}\nLIVEBARN_PASSWORD={LOGIN[1]}\n")
        # The program takes these over.
        for stop in index.STOPS:
            self.addCleanup(signal.signal, stop, signal.getsignal(stop))
        self.server = Server()
        self.waited: list[int] = []
        self.lab = Lab("key", connect=lambda: self.server, wait=self.waited.append)
        self.backups = self.enterContext(mock.patch.object(folders, "_out_of_backups", return_value=True))
        self.folder = Folder(self.root, no_backup=lambda _path: None)
        self.addCleanup(self.close)
        self.allowed = games.Allowed()
        self.said: list[str] = []
        self.unsaved: dict[int, str] = {}

    def close(self):
        if self.folder:
            self.folder.close()
        self.folder = None

    def here(self) -> list[str]:
        return sorted(str(path.relative_to(self.root)) for path in self.root.rglob("*") if path.name != ".lock")

    def save(self, barn, spend=120, numbers=(1,), again=""):
        """`again` answers the question about paying twice."""
        with simple():
            self.ask([read(self.allowed, number, "training") for number in numbers], barn, spend, again)

    def ask(self, wanted, barn, spend, again="", enter=None):
        self.unsaved = {game.game: "not reached" for game in wanted}
        save(
            self.lab, self.folder, self.allowed, wanted, enter or (lambda: barn), self.said.append,
            lambda _question: again, spend, self.unsaved,
        )  # fmt: skip

    def keys(self, game: games.Game) -> list[str]:
        """What the half hours of a game are written down under when they are charged."""
        return [saving._key(half) for half in saving._halves(self.allowed, game)]

    def saved(self) -> list[str]:
        return [film["game"] for film in self.server.films.values() if film["state"] == "saved"]

    def next_start(self):
        """What `save` does before it asks for the LiveBarn login."""
        self.close()
        self.folder = Folder(self.root)
        status, _ = program.tidy(self.lab, self.folder, self.said.append)
        with simple():
            finish(self.lab, self.folder, status, self.said.append)

    def main(self, *arguments) -> tuple[int, str]:
        shown = io.StringIO()
        with (
            mock.patch.object(program, "Folder", lambda: Folder(self.root)),
            mock.patch("sys.argv", ["films", "--env", str(self.env), "--cf", "cf", *arguments]),
            contextlib.redirect_stdout(shown),
            contextlib.redirect_stderr(shown),
        ):
            return program.main(), shown.getvalue()

    def run_program(self, *arguments) -> tuple[int, str]:
        """A command, without the steps for its key. KeyTest has those."""
        with mock.patch.object(program, "one_key", lambda *_given: contextlib.nullcontext(self.lab)):
            return self.main(*arguments)


class ChoosingTest(Films):
    def choose(self, *numbers, purpose="test", read=read):
        ask = (self.lab, self.folder, self.allowed, list(numbers), purpose, self.said.append, self.unsaved)
        return choose(*ask, read=read)

    def test_a_game_off_the_list_is_refused_before_anything_is_asked(self):
        for facts in ({"league": 99}, {"sheet": 11}, {"kind": "p"}):
            with self.subTest(facts), self.assertRaises(games.NotAllowed):
                games.read_game(self.allowed, 5, "test", fetch=lambda _path, facts=facts: answer(5, **facts))

        def other(allowed, number, purpose):
            raise games.NotAllowed

        with self.assertRaisesRegex(Stopped, "No game to save. Nothing was taken."):
            self.choose(5, read=other)
        self.assertEqual(self.said, ["5 is not on the list of what may be saved."])
        self.assertEqual(self.server.asked, ["status"])

    def test_an_event_of_another_league_is_refused(self):
        data = answer(5)
        data["data"]["attributes"]["league_id"] = 99
        with self.assertRaises(games.NotAllowed):
            games.read_game(self.allowed, 5, "test", fetch=lambda _path: data)

    def test_livebarn_finds_every_sheet_on_the_list(self):
        """Through the real catalog, with ids as LiveBarn sends them and names that say nothing."""
        sheets = json.loads(games.LIST.read_text())["sheets"]
        venues: dict[int, dict] = {}
        for sheet in sheets:
            venue = venues.setdefault(
                sheet["venue"],
                {"id": sheet["venue"], "name": f"Venue {len(venues)}", "zoneIds": {"name": "America/Los_Angeles"},
                 "surfaces": []},
            )  # fmt: skip
            venue["surfaces"].append({"id": sheet["surface"], "name": "Rink", "venueId": sheet["venue"]})
        self.assertGreater(len(sheets), 1)
        for sheet in sheets:
            with self.subTest(sheet["id"]):
                facts = answer(5, sheet=sheet["id"])
                game = games.read_game(self.allowed, 5, "test", fetch=calendar(facts))
                place = resolve(list(venues.values()), *self.allowed.rink(game))
                self.assertEqual((place.venue_id, place.surface_id), (sheet["venue"], sheet["surface"]))

    def test_a_strange_answer_is_not_a_game(self):
        for key, value in (("start", "soon"), ("hteam_id", 13), ("resource_id", True)):
            data = answer(5)
            data["data"]["attributes"][key] = value
            with self.subTest(key), self.assertRaises(ValueError):
                games.read_game(self.allowed, 5, "test", fetch=lambda _path, data=data: data)

    def test_two_games_or_none_for_one_number_are_not_a_game(self):
        for found in ([answer(5)["data"]] * 2, [answer(5)["data"]], [], None, answer(6)["data"]):
            data = {**answer(5), "data": found}

            def fetch(_path, data=data):
                return data

            with self.subTest(found), self.assertRaisesRegex(ValueError, "answer for 5 could not be read"):
                games.read_game(self.allowed, 5, "test", fetch=fetch)

    def test_one_that_may_not_be_saved_does_not_stop_the_others(self):
        def some(allowed, number, purpose):
            if number == 3:
                raise games.NotAllowed
            if number == 4:
                raise ValueError("The calendar's answer for 4 could not be read.")
            return read(allowed, number, purpose)

        self.server.refuse = {"2": "left_out"}
        self.assertEqual([(game.game, game.purpose) for game in self.choose(3, 2, 4, 1, read=some)], [(1, "test")])
        self.assertEqual(
            self.said,
            [
                "3 is not on the list of what may be saved.",
                "The calendar's answer for 4 could not be read.",
                "2 stays out.",
            ],
        )
        self.assertEqual(sorted(self.unsaved.values()), sorted(self.said))
        with self.assertRaisesRegex(Stopped, "No game to save. Nothing was taken."):
            self.choose(2)

    def test_one_that_shares_its_sheet_is_left_out_and_the_others_go_on(self):
        def beside(start, end, sheet=1):
            facts = {"resource_id": sheet, "start": f"2026-12-29T{start}", "end": end and f"2026-12-29T{end}"}
            return {"id": "7", "attributes": facts}

        def day(*others):
            return lambda allowed, number, purpose: games.read_game(
                allowed, number, purpose, fetch=calendar(answer(number), *others if number == 1 else ())
            )

        for other in (("20:59:00", "22:00:00"), ("19:00:00", "20:15:01"), ("19:00:00", None)):
            self.said.clear()
            with self.subTest(other):
                self.assertEqual([game.game for game in self.choose(1, 2, read=day(beside(*other)))], [2])
                self.assertEqual((self.said, self.unsaved), (["1 shares its sheet with 7."], {1: self.said[0]}))
        for other in (("21:00:00", "22:00:00"), ("19:00:00", "20:15:00"), ("20:15:00", "21:00:00", 2)):
            with self.subTest(other):
                self.assertEqual([game.game for game in self.choose(1, 2, read=day(beside(*other)))], [1, 2])

    def test_a_day_that_cannot_be_read_is_no_empty_sheet(self):
        full = calendar(answer(1))("/v1/events?")
        for day in ({**full, "meta": {"page": {"total": 2}}}, {**full, "data": []}, {"data": full["data"]}, None):

            def fetch(path, day=day):
                return day if path.startswith("/v1/events?") else answer(1)

            with self.subTest(day), self.assertRaisesRegex(ValueError, "day of 1 could not be read"):
                games.read_game(self.allowed, 1, "test", fetch=fetch)

    def test_a_calendar_that_does_not_answer_is_asked_again_and_then_leaves_out_one(self):
        for failures, chosen in ((3, [1, 2]), (4, [2])):
            broken = [games.NoAnswer] * failures
            self.waited.clear()

            def some(allowed, number, purpose, broken=broken):
                if number == 1 and broken:
                    raise broken.pop()
                return read(allowed, number, purpose)

            with self.subTest(failures):
                self.assertEqual([game.game for game in self.choose(1, 2, read=some)], chosen)
                self.assertEqual(self.waited, [5, 15, 30])
        self.assertEqual(self.unsaved, {1: "The calendar did not answer for 1."})

    def test_only_what_may_pass_is_asked_again(self):
        for status, error in ((503, games.NoAnswer), (429, games.NoAnswer), (404, ValueError), (None, games.NoAnswer)):
            connection = mock.Mock()
            connection.getresponse.return_value = mock.Mock(status=status, read=lambda _most: b"{}")
            if status is None:
                connection.request.side_effect = TimeoutError
            with (
                self.subTest(status),
                mock.patch.object(games.http.client, "HTTPSConnection", return_value=connection),
                self.assertRaises(error),
            ):
                games._fetch("/v1/events/1")
            self.assertTrue(connection.close.called)

    def test_a_game_asked_for_twice_is_one_game(self):
        self.assertEqual([game.game for game in self.choose(1, 1)], [1])
        self.server.add_film(purpose="test")
        self.assertEqual([game.game for game in self.choose(1, 2)], [2])
        self.assertEqual(self.said, ["1 is already saved for test."])

    def test_a_saved_game_is_not_asked_for_again_for_another_purpose(self):
        film = self.server.add_film(purpose="test")
        self.assertEqual([game.game for game in self.choose(1, 2, purpose="training")], [2])
        self.assertRegex(self.said[0], "1 is saved for test and not for training. change 1 --for training")
        self.assertEqual(self.server.films[film]["purpose"], "test")
        # What is for scouting has no way out.
        self.server.films[film]["purpose"] = "scouting"
        self.said.clear()
        with self.assertRaisesRegex(Stopped, "No game to save"):
            self.choose(1, purpose="training")
        self.assertEqual(self.said, ["1 is saved for scouting and not for training."])


class SavingTest(Films):
    def test_a_saved_game_is_in_the_bucket_and_nowhere_else(self):
        barn = Barn()
        self.save(barn, numbers=(1, 2))
        self.assertEqual(barn.spent, [30] * 4)
        self.assertEqual(list(self.server.bucket.values()), [b"the game"] * 2)
        self.assertEqual({film["state"] for film in self.server.films.values()}, {"saved"})
        self.assertEqual((self.here(), self.folder.paid()), ([".paid.json"], {}))
        self.assertEqual(
            self.said[:3],
            [
                f"  60 min  {game}  2026-12-{28 + game} 20:15  Chiefs - Bulldogs  Kraken Community Iceplex, Rink 1  for training"
                for game in (1, 2)
            ]
            + [" 120 min in all. 500 min are left now, 380 after."],
        )
        self.assertEqual({film["purpose"] for film in self.server.films.values()}, {"training"})
        self.assertEqual(self.said[-1], "120 min charged.")

    def test_a_film_that_starts_after_a_gap_says_how_far_into_the_game(self):
        barn = Barn()
        real = barn.download

        def download(quote, directory, *, max_minutes):
            (recording,) = real(quote, directory, max_minutes=max_minutes)
            # The camera restarted from 20:14:50 to 20:15:40, and the game began at 20:15.
            holes = ((890_000, 940_000),) if barn.loaded[-1][1] == "20:00" else ()
            return (replace(recording, holes=holes),)

        barn.download = download
        self.save(barn)
        (film,) = self.server.files.values()
        self.assertEqual(film.get("offset"), 40)

    def test_nothing_is_spent_when_it_would_cost_more_than_may_be_spent(self):
        for barn, spend, why in (
            (Barn(), 59, "60 min are needed and 59 may be spent"),
            (Barn(left=59), 120, "60 min are needed and 59 are left"),
        ):
            with self.subTest(why), self.assertRaisesRegex(Stopped, f"{why}. Nothing was taken."):
                self.save(barn, spend)
            self.assertEqual(barn.spent, [])
        self.assertNotIn("begin", self.server.asked)
        barn = Barn()
        self.save(barn, 60)
        self.assertEqual(barn.spent, [30, 30])

    def test_a_game_that_is_gone_from_livebarn_is_passed_over(self):
        barn = Barn()
        real = barn.quote
        gone = iter([LiveBarnError("incomplete")])

        def quote(*place, view):
            for error in gone:
                raise error
            return real(*place, view=view)

        barn.quote = quote
        self.save(barn, numbers=(1, 2))
        self.assertEqual((self.saved(), list(self.unsaved)), (["kraken-2"], [1]))
        self.assertTrue(self.unsaved[1].endswith("no longer whole at LiveBarn"))

    def test_a_network_error_while_pricing_is_tried_again_and_then_named(self):
        for failures, saved in ((3, ["kraken-1", "kraken-2"]), (4, ["kraken-2"])):
            self.setUp()
            barn = Barn()
            real = barn.quote
            broken = [LiveBarnError("unavailable") for _ in range(failures)]

            def quote(*place, view, broken=broken, real=real):
                if broken:
                    raise broken.pop()
                return real(*place, view=view)

            barn.quote = quote
            with self.subTest(failures):
                self.save(barn, numbers=(1, 2))
                self.assertEqual((self.waited, self.saved()), ([5, 15, 30], saved))
        self.assertEqual(list(self.unsaved), [1])
        self.assertTrue(self.unsaved[1].endswith("not priced: unavailable"))

    def test_a_connection_lost_before_the_charge_is_tried_again(self):
        barn = Barn(charged=0, fail=LiveBarnError("unavailable"))
        real = barn.download

        def download(quote, directory, *, max_minutes):
            if len(barn.spent) == 3:
                barn.charged, barn.fail = 30, None
            return real(quote, directory, max_minutes=max_minutes)

        barn.download = download
        self.save(barn)
        self.assertEqual((self.waited, self.saved(), self.said[-1]), ([5, 15, 30], ["kraken-1"], "60 min charged."))
        # After a charge it would cost the half hour once more.
        self.setUp()
        barn = Barn(fail=LiveBarnError("unavailable"))
        self.save(barn)
        self.assertEqual((barn.spent, self.waited, list(self.unsaved)), ([30], [], [1]))

    def test_the_lab_is_asked_again_to_begin_a_film(self):
        self.server.broken = {"begin": 2}
        self.save(Barn())
        self.assertEqual((self.waited, self.saved()), ([5, 15], ["kraken-1"]))
        # It was begun, and only the answer was lost.
        self.server.lost = {"begin": 1}
        self.save(Barn(), numbers=(2,))
        self.assertEqual((self.saved(), self.unsaved), (["kraken-1", "kraken-2"], {}))
        self.setUp()
        self.server.down = {"begin"}
        barn = Barn()
        with self.assertRaisesRegex(Stopped, "The index stopped answering during 1. .* 0 min charged."):
            self.save(barn, numbers=(1, 2))
        self.assertEqual((barn.spent, self.waited, list(self.unsaved)), ([], [5, 15, 30], [1, 2]))

    def test_a_sign_in_that_livebarn_forgot_is_renewed_once(self):
        def forgets(after: int, charged=0) -> Barn:
            barn = Barn()
            price, load = barn.quote, barn.download

            def quote(*place, view):
                if barn.fail:
                    raise LiveBarnError("unauthorized")
                return price(*place, view=view)

            def download(quote, directory, *, max_minutes):
                if len(barn.spent) == after:
                    barn.fail, barn.charged = LiveBarnError("unauthorized"), charged
                return load(quote, directory, max_minutes=max_minutes)

            barn.quote, barn.download = quote, download
            return barn

        def run(*barns):
            self.setUp()
            enter = mock.Mock(side_effect=barns)
            try:
                with simple():
                    self.ask([read(self.allowed, number, "test") for number in (1, 2)], None, 120, enter=enter)
            except Stopped as error:
                return enter.call_count, str(error)
            return enter.call_count, self.said[-1]

        self.assertEqual(run(forgets(1), Barn(), Barn()), (2, "120 min charged."))
        self.assertEqual(self.unsaved, {})
        # The second time, or when the sign-in is refused, nothing more is asked.
        entered, said = run(forgets(1), forgets(0), Barn())
        self.assertEqual((entered, self.saved(), list(self.unsaved)), (2, [], [1, 2]))
        self.assertRegex(said, "LiveBarn stopped 1: unauthorized. What is paid for is kept .* 30 min charged.")
        entered, said = run(forgets(3), saving.NotLetIn("LiveBarn did not let you in: unauthorized."), Barn())
        self.assertEqual((entered, self.saved(), list(self.unsaved)), (2, ["kraken-1"], [2]))
        self.assertRegex(said, "2: LiveBarn did not let you in: unauthorized. What .* 90 min charged.")
        # What was charged is not loaded again. The next game has the new sign-in.
        self.assertEqual(run(forgets(1, charged=30), Barn(), Barn())[0], 2)
        self.assertEqual((self.saved(), list(self.unsaved)), (["kraken-2"], [1]))
        self.assertEqual(self.folder.paid(), {self.keys(read(self.allowed, 1, "test"))[1]: 30})

    def test_a_game_left_out_since_the_check_is_not_downloaded(self):
        barn = Barn()
        self.server.refuse = {"begin": "left_out"}
        self.save(barn)
        self.assertEqual((barn.spent, self.unsaved), ([], {1: "1 stays out. It was not saved."}))

    def test_a_failed_download_leaves_nothing_behind_and_says_what_it_cost(self):
        barn = Barn(fail=LiveBarnError("download_failed"), charged=30)
        barn.uncertain = True
        with self.assertRaisesRegex(Stopped, "It was not saved. 30 min charged. LiveBarn may have charged more"):
            self.save(barn, numbers=(1, 2))
        self.assertEqual(len(barn.spent), 1)
        self.assertEqual((self.server.films, self.server.files, self.server.bucket), ({}, {}, {}))
        self.assertEqual(self.here(), [".paid.json"])

    def test_every_way_to_stop_after_a_charge_says_the_minutes(self):
        full = OSError(28, "No space left on device")
        for fail, said in ((KeyboardInterrupt(), "You stopped 2"), (full, "No space left on device")):
            with self.subTest(said):
                self.setUp()
                barn = Barn()
                real = barn.download

                def download(quote, directory, *, max_minutes, barn=barn, real=real, fail=fail):
                    barn.fail = fail if len(barn.spent) == 2 else None
                    return real(quote, directory, max_minutes=max_minutes)

                barn.download = download
                with self.assertRaisesRegex(Stopped, f"{said}.* 90 min charged"):
                    self.save(barn, numbers=(1, 2))
                self.assertEqual([film["state"] for film in self.server.films.values()], ["saved"])
                self.assertEqual(self.folder.paid(), {self.keys(read(self.allowed, 2, "test"))[0]: 30})

    def test_a_short_time_offline_costs_nothing(self):
        barn = Barn()
        self.server.broken = {"file": 1, "part": 3, "finish": 2}
        self.save(barn)
        self.assertEqual(self.waited, [5, 5, 15, 30, 5, 15])
        self.assertEqual((barn.spent, list(self.server.bucket.values())), ([30, 30], [b"the game"]))

    def test_a_paid_film_waits_here_and_is_never_charged_again(self):
        for action in ("file", "part", "finish"):
            with self.subTest(action):
                self.setUp()
                barn = Barn()
                self.server.down = {action}
                with self.assertRaisesRegex(Stopped, "paid for is kept on this Mac .* 60 min charged"):
                    self.save(barn, numbers=(1, 2))
                self.assertEqual(len(barn.spent), 2)
                with self.assertRaisesRegex(Stopped, "kept on this Mac until .* Nothing more was charged"):
                    self.next_start()
                self.server.down = set()
                self.next_start()
                self.assertEqual(self.said[-1], "Saved 1. Nothing more was charged.")
                self.assertEqual(list(self.server.bucket.values()), [b"the game"])
                self.assertEqual((len(barn.spent), self.here(), self.folder.paid()), (2, [".paid.json"], {}))

    def test_an_upload_goes_on_where_it_stopped(self):
        with mock.patch.object(index, "PART", 3):
            self.server.refuse = {"finish": "failed"}
            self.save(Barn())
            self.assertIn("The index refused 1: failed.", self.unsaved[1])
            self.server.refuse = {}
            self.server.asked.clear()
            self.next_start()
        self.assertEqual(self.server.asked, ["status", "finish"])

    def test_an_upload_that_is_over_begins_again(self):
        self.server.down = {"finish"}
        with self.assertRaises(Stopped):
            self.save(Barn())
        self.server.down = set()
        self.server.parts.clear()
        self.server.asked.clear()
        self.next_start()
        self.assertEqual(self.server.asked, ["status", "finish", "file", "part", "finish"])
        self.assertEqual(list(self.server.bucket.values()), [b"the game"])

    def test_a_half_hour_that_cannot_be_cut_is_not_kept_and_the_others_go_on(self):
        def broken(recording, block, piece):
            simple_cut(recording, block, piece)
            if piece.name.startswith("1-"):
                raise CutError("The cut film is not the game.")

        with simple(), mock.patch.object(saving, "cut", broken):
            self.ask([read(self.allowed, number, "test") for number in (1, 2)], Barn(), 120)
        self.assertEqual(self.said[-1], "90 min charged.")
        self.assertEqual(self.unsaved, {1: "1: The cut film is not the game. It was not saved."})
        self.assertEqual([film["game"] for film in self.server.films.values()], ["kraken-2"])
        self.assertEqual((self.here(), self.folder.paid()), ([".paid.json"], {self.keys(read(self.allowed, 1, "test"))[0]: 30}))

    def test_a_cut_that_fails_once_is_made_again(self):
        failures = [CutError("The cut film is not the game.")]

        def broken(*given):
            if failures:
                raise failures.pop()
            simple_cut(*given)

        barn = Barn()
        with simple(), mock.patch.object(saving, "cut", broken):
            self.ask([read(self.allowed, 1, "test")], barn, 60)
        self.assertEqual((self.unsaved, barn.spent, self.folder.paid()), ({}, [30, 30], {}))

    def test_a_film_the_store_refuses_waits_here_and_a_second_one_ends_the_run(self):
        wanted = [read(self.allowed, number, "test") for number in (1, 2, 3)]
        self.server.refuse = {"finish": "failed"}
        barn = Barn()
        with simple(), self.assertRaisesRegex(Stopped, "The index refused 3: failed.* 60 min charged."):
            self.ask(wanted, barn, 120)
        # The other one keeps the next start from nothing.
        self.server.refuse = {}
        self.next_start()
        self.assertEqual(self.said[-2:], [f"Saved {n}. Nothing more was charged." for n in (1, 3)])
        self.assertEqual((len(barn.spent), self.folder.paid()), (2, {}))

    def test_a_paid_game_that_was_lost_is_charged_again_only_when_the_owner_says_so(self):
        self.save(Barn(fail=LiveBarnError("download_failed")))
        for again in ("", "1", "no"):
            barn = Barn()
            with self.subTest(again), self.assertRaisesRegex(Stopped, "No game to save"):
                self.save(barn, again=again)
            self.assertEqual(barn.spent, [])
        self.assertTrue(self.unsaved[1].endswith("30 min are lost, and are paid for again only with --pay-again"))
        barn = Barn()
        self.save(barn, again="yes")
        self.assertEqual((barn.spent, self.folder.paid()), ([30, 30], {}))

    def test_a_crash_at_the_charge_counts_as_paid(self):
        class Crash(BaseException):
            pass

        with self.assertRaises(Crash):
            self.save(Barn(fail=Crash()))
        self.next_start()
        self.assertEqual(
            (self.server.films, self.here(), self.folder.paid()), ({}, [".paid.json"], {self.keys(read(self.allowed, 1, "test"))[0]: 30})
        )

    def test_the_size_and_the_disk_are_checked_before_a_charge(self):
        # The largest sheet on the list fits. Its half hour is about 2.7 GB.
        self.save(Barn(bit_rate=12_100_000))
        for barn, end in (
            (Barn(bit_rate=16_000_000), "2026-12-30T21:00:00"),
            (Barn(bit_rate=12_100_000), "2026-12-31T01:15:00"),
            (Barn(bit_rate=None), "2026-12-30T21:00:00"),
        ):
            wanted = [replace(read(self.allowed, 2, "test"), end=end)]
            with self.subTest((barn.bit_rate, end)), self.assertRaisesRegex(Stopped, "No game to save"):
                self.ask(wanted, barn, 900)
            self.assertTrue(self.said[-1].endswith("too large, or its size is not listed"))
            self.assertEqual(barn.spent, [])
        for free, asked in (([10**9], 1), ([10**12, 10**9], 2)):
            barn = Barn()
            disk = mock.Mock(side_effect=[mock.Mock(free=size) for size in free])
            with self.subTest(asked), mock.patch.object(saving.shutil, "disk_usage", disk):
                try:
                    self.save(barn, numbers=(2,))
                    said = self.unsaved[2]
                except Stopped as error:
                    said = str(error)
                self.assertIn("2 needs 14 GB free on this Mac", said)
                self.assertEqual((barn.spent, disk.call_count), ([], asked))

    def test_the_limits_for_the_saver(self):
        self.assertEqual((LIMITS.file_bytes, LIMITS.total_bytes), (4_294_967_296, 17_179_869_184))
        self.assertIsNone(LIMITS.file_seconds)

    def test_the_next_start_ends_what_could_not_be_dropped(self):
        self.server.down = {"drop"}
        self.save(Barn(fail=LiveBarnError("download_failed")))
        self.assertEqual(len(self.server.films), 1)
        self.server.down = set()
        self.server.refuse = {"drop": "not_empty"}
        program.tidy(self.lab, self.folder, self.said.append)
        self.assertIn("not dropped yet", self.said[-1])
        self.server.refuse = {}
        program.tidy(self.lab, self.folder, self.said.append)
        self.assertEqual((self.server.films, self.server.files), ({}, {}))

    def test_the_mac_stays_awake_for_as_long_as_games_are_saved(self):
        self.close()
        awake = mock.Mock()
        seen = []

        def take(*_arguments):
            seen.append(awake.terminate.called)
            raise Stopped("No game to save.")

        with (
            mock.patch.object(program.subprocess, "Popen", return_value=awake) as started,
            mock.patch.object(program, "take", take),
        ):
            self.assertEqual(self.run_program(*SAVE)[0], 1)
        self.assertEqual(started.call_args.args[0][:2], ["/usr/bin/caffeinate", "-i"])
        self.assertEqual((seen, awake.terminate.called, awake.wait.called), ([False], True, True))


class CopyTest(Films):
    def setUp(self):
        super().setUp()
        self.job = self.enterContext(mock.patch.object(program, "daily_job", return_value=True))

    def copy(self, film_data=b"film", purpose="test"):
        film = self.server.add_film()
        source = self.server.add_file(film, data=film_data)
        status = {"films": list(self.server.films.values()), "files": list(self.server.files.values())}
        program.copy(self.lab, self.folder, status, 1, "label", purpose, self.said.append)
        return film, source

    def test_a_copy_is_listed_and_kept_until_its_day(self):
        self.copy()
        kept = self.here()
        self.assertEqual(len(kept), 2)
        program.tidy(self.lab, self.folder, self.said.append)
        self.assertEqual(self.here(), kept)
        self.assertEqual(self.folder.expire("20281231"), (0, []))
        self.assertEqual(self.folder.expire("20290101"), (1, []))
        self.assertEqual(self.here(), [])

    def test_a_film_is_copied_only_for_what_it_was_asked_for(self):
        with self.assertRaisesRegex(Stopped, "1 is saved for test and not for training. Nothing was copied."):
            self.copy(purpose="training")
        self.assertEqual((self.here(), self.server.asked), ([], []))
        film, source = next(iter(self.server.films)), next(iter(self.server.files))
        # The index refuses it too, whatever the program thinks.
        with self.assertRaises(LabError):
            self.lab.open(film, source, "label", "training", self.root / "film")
        self.assertEqual((self.root / "film").read_bytes(), b"")

    def test_a_copy_ends_by_its_own_day_and_not_with_the_film(self):
        self.server.copy_ends = END - 30 * 86_400_000
        self.copy()
        self.assertEqual(self.here()[0][:8], "20281202")
        self.assertIn("deleted by 2028-12-0", self.said[-1])
        kept = self.here()
        program.tidy(self.lab, self.folder, self.said.append)
        self.assertEqual(self.here(), kept)

    def test_a_copy_that_was_killed_half_way_is_not_kept_as_good(self):
        class Killed(BaseException):
            pass

        def open_half(_film, _file, _reason, _purpose, path):
            path.write_bytes(b"fi")
            raise Killed

        # A killed program runs no clean-up either.
        with (
            mock.patch.object(self.lab, "open", open_half),
            mock.patch.object(Path, "unlink", mock.Mock(side_effect=Killed)),
            self.assertRaises(Killed),
        ):
            self.copy()
        self.assertEqual(len(self.here()), 2)
        program.tidy(self.lab, self.folder, self.said.append)
        self.assertEqual(self.here(), [])
        self.assertEqual([file["place"] for file in self.server.files.values()], ["bucket"])

    def test_a_copy_that_is_not_whole_is_deleted(self):
        with mock.patch.object(program, "digest", lambda _path: "other"), self.assertRaises(Stopped):
            self.copy()
        self.assertEqual([file["place"] for file in self.server.files.values()], ["bucket"])
        program.tidy(self.lab, self.folder, self.said.append)
        self.assertEqual(self.here(), [])

    def test_removing_a_game_leaves_no_file_on_the_mac(self):
        film, _ = self.copy()
        for kind in ("crops", "tracks", "labels", "prints", "export"):
            self.server.add_file(film, kind)
            here = self.server.add_file(film, kind, "mac")
            self.folder.copy(film, here, END).write_bytes(b"film")
        self.assertEqual(len(self.here()), 7)
        self.said.clear()
        removed = self.lab.call("remove", film=film, reason="team_asked")
        program.report(self.lab, self.folder, [removed], self.said.append)
        self.assertEqual(self.here(), [])
        self.assertEqual((self.server.bucket, self.server.files), ({}, {}))
        self.assertEqual(len([line for line in self.said if "bytes" in line]), 12)
        self.assertIn("A model trained before that is not changed.", self.said[-1])
        self.assertIn("    The label tool has its own folder. Remove kraken-1 there too.", self.said)

    def test_a_removal_is_not_called_done_while_bytes_remain(self):
        self.server.add_file(self.server.add_film())
        self.close()
        self.server.done = False
        remove = ("remove-game", "1", "--reason", "team_asked")
        for _ in range(2):
            code, shown = self.run_program(*remove)
            self.assertEqual(code, 1)
            self.assertIn("Not all is gone: the bucket failed for 1.", shown)
        self.server.done = True
        code, shown = self.run_program(*remove)
        self.assertEqual((code, self.server.bucket), (0, {}))
        self.assertNotIn("Not all is gone", shown)

    def test_a_team_nobody_knows_is_not_said_to_be_out(self):
        self.server.add_file(self.server.add_film())
        self.close()
        code, shown = self.run_program("remove-person", "Chefs", "9", "--from", "2026-12-28")
        self.assertEqual((code, len(self.server.bucket)), (0, 1))
        self.assertNotIn("stay out from now on", shown)
        self.assertIn("No saved game has a team named Chefs", shown)
        self.assertIn("    Bulldogs", shown)
        code, shown = self.run_program("remove-person", "Chiefs", "9", "--from", "2026-12-28")
        self.assertEqual((code, self.server.bucket), (0, {}))
        self.assertIn("Their games stay out from now on.", shown)

    def test_the_daily_job_needs_no_key_and_no_index(self):
        for name in ("20200101", "29990101"):
            (self.root / f"{name}-{uuid.uuid4()}").mkdir()
        (self.root / ".paid.json").write_text("{}")
        with (
            mock.patch.object(folders, "ROOT", self.root),
            mock.patch.object(folders, "Folder", lambda: Folder(self.root)),
        ):
            # Another run is at work, and it does the same itself.
            self.assertEqual((folders.main(), len(self.here())), (0, 3))
            self.close()
            self.assertEqual(folders.main(), 0)
            self.assertEqual([name[:8] for name in self.here()], [".paid.js", "29990101"])
        with mock.patch.object(folders, "ROOT", self.root / "none"):
            self.assertEqual(folders.main(), 0)
        self.assertEqual(self.server.asked, [])

    def test_an_entry_that_cannot_be_deleted_does_not_keep_the_others(self):
        home = self.root.parent / "home"
        root = home / "Library" / "Application Support" / "sharpen-hone-films"
        stuck, *due = [root / f"2020010{day}-{uuid.uuid4()}" for day in (1, 2, 3)]
        for folder in (stuck, *due):
            folder.mkdir(parents=True)
            (folder / "film").write_bytes(b"film")
        stuck.chmod(0o500)
        self.addCleanup(lambda: stuck.exists() and stuck.chmod(0o700))
        # The Python macOS runs the job with, where there is one.
        python = "/usr/bin/python3" if Path("/usr/bin/python3").exists() else sys.executable
        job = [python, "-I", "-B", folders.__file__]
        for _day in range(2):
            self.assertEqual(subprocess.run(job, check=False, env={"HOME": str(home)}).returncode, 1)
            self.assertEqual([path for path in (stuck, *due) if path.exists()], [stuck])

        self.close()
        self.root = root
        code, shown = self.run_program("list")
        self.assertEqual((code, self.server.asked), (1, []))
        self.assertIn(str(stuck), shown)
        stuck.chmod(0o700)
        self.assertEqual(self.run_program("list")[0], 0)
        self.assertFalse(stuck.exists())

    def test_the_cases_last_as_long_as_one_comparison(self):
        self.close()
        run = self.env.parent
        path, seen = run / "cases.json", run / "seen.json"
        script = "import os,shutil,sys; a=sys.argv; shutil.copy(a[1], a[2]); assert not os.stat(a[1]).st_mode & 0o077; sys.exit(int(a[3]))"
        for cases, ends in (([], 0), ([{"id": "1", "state": "open"}], 0), ([], 3)):
            self.server.cases = cases
            program_ = (sys.executable, "-I", "-c", script, str(path), str(seen), str(ends))
            # The umask is `main`'s.
            code, shown = self.run_program("cases", str(run), *program_)
            self.assertEqual((code, json.loads(seen.read_bytes())), (bool(ends), cases))
            self.assertIn(f"{len(cases)} cases.", shown)
            self.assertFalse(path.exists())
            seen.unlink()
        self.assertEqual(self.run_program("cases", str(run), str(run / "no-such-program"))[0], 1)
        self.assertFalse(path.exists())

    def test_the_numbers_dressed_last_as_long_as_one_program(self):
        self.close()
        run = self.env.parent
        path, seen = run / "rosters.json", run / "seen.json"
        script = "import os,shutil,sys; a=sys.argv; shutil.copy(a[1], a[2]); assert not os.stat(a[1]).st_mode & 0o077; sys.exit(int(a[3]))"
        teams = {"home": {"skaters": [7, 85], "goalies": [31]}, "away": {"skaters": [9], "goalies": [1, 30]}}
        for sheets, wanted, ends in (([], {}, 0), ([{"game": "kraken-398908", **teams}], {"398908": teams}, 3)):
            self.server.sheets = sheets
            program_ = (sys.executable, "-I", "-c", script, str(path), str(seen), str(ends))
            code, shown = self.run_program("sheets", str(run), *program_)
            self.assertEqual((code, json.loads(seen.read_bytes())), (bool(ends), wanted))
            self.assertIn(f"{len(sheets)} sheets.", shown)
            self.assertFalse(path.exists())
            seen.unlink()

    def test_nothing_is_copied_while_the_daily_job_is_not_loaded(self):
        self.server.add_file(self.server.add_film())
        self.close()
        ask = ("copy", "1", "--for", "test", "--reason", "label")
        self.job.return_value = False
        code, shown = self.run_program(*ask)
        self.assertEqual((code, self.here(), self.server.asked), (1, [], ["status"]))
        self.assertIn("Do section 4 of the runbook", shown)
        self.job.return_value = True
        self.assertEqual(self.run_program(*ask)[0], 0)
        self.assertEqual(len(self.here()), 2)

    def test_nothing_is_saved_while_the_daily_job_is_not_loaded(self):
        self.close()
        with (
            mock.patch.object(program, "awake", contextlib.nullcontext),
            mock.patch.object(program, "choose", return_value=["a game"]),
            mock.patch("livebarn.signin.sign_in", side_effect=LiveBarnError("sign_in")) as sign_in,
        ):
            self.job.return_value = False
            code, shown = self.run_program(*SAVE)
            self.assertEqual((code, sign_in.called, self.server.asked), (1, False, ["status"]))
            self.assertIn("Do section 4 of the runbook", shown)
            self.job.return_value = True
            _, shown = self.run_program(*SAVE)
            self.assertTrue(sign_in.called)
            self.assertNotIn("section 4", shown)

    def test_a_request_without_a_known_purpose_is_none(self):
        self.server.add_file(self.server.add_film())
        self.close()
        for purpose in ((), ("--for",), ("--for", ""), ("--for", "scout"), ("--for", "training,test")):
            for ask in (
                ("save", "2", "--spend", "60", "--text-live", "2020-01-01"),
                ("copy", "1", "--reason", "label"),
                ("change", "1"),
            ):
                with self.subTest(ask=ask, purpose=purpose), self.assertRaises(SystemExit):
                    self.run_program(*ask, *purpose)
        self.assertEqual((self.server.asked, self.here()), ([], []))

    def test_nothing_is_saved_before_the_text_has_been_up_for_two_days(self):
        self.close()
        with mock.patch.object(program, "one_key") as key, mock.patch.object(program, "take") as take:
            for live in ("", " ", "soon", "2999-01-01"):
                code, shown = self.main(*SAVE[:-1], live)
                self.assertEqual((code, "Hone+ text" in shown or "not a day" in shown), (1, True))
            self.assertEqual((key.called, take.called, self.server.asked), (False, False, []))
        with self.assertRaises(SystemExit):
            self.run_program(*SAVE[:-2])
        for today in (30, 31):
            with self.assertRaisesRegex(Stopped, "Games can be saved from 2027-01-01"):
                program.need_text_live("2026-12-30", date(2026, 12, today))
        program.need_text_live("2026-12-30", date(2027, 1, 1))

    def save_through_the_program(self, *ask, barn=None, read=read):
        """Everything but the calendar, LiveBarn and ffmpeg."""
        barn = barn or Barn()
        with (
            mock.patch.object(program, "awake", contextlib.nullcontext),
            mock.patch.object(program, "choose", lambda *given: choose(*given, read=read)),
            mock.patch("builtins.input", side_effect=AssertionError("nobody is there to answer")),
            mock.patch("sys.stdin.isatty", return_value=False),
            mock.patch("livebarn.signin.sign_in") as sign_in,
            mock.patch("livebarn.LiveBarn", return_value=barn),
            simple(),
        ):
            code, shown = self.run_program(*ask)
        if sign_in.called:
            self.assertEqual(sign_in.call_args.args, LOGIN)
        return code, shown, sign_in.called, barn.spent

    def test_a_game_is_paid_for_once_whatever_it_is_asked_for_again(self):
        self.close()
        code, shown, _, spent = self.save_through_the_program(*SAVE)
        self.assertEqual((code, spent), (0, [30, 30]))
        self.assertIn("for test", shown)
        code, shown, signed_in, spent = self.save_through_the_program(*SAVE)
        self.assertEqual((code, signed_in, spent), (0, False, []))
        self.assertIn("1 is already saved for test.", shown)
        other = [word.replace("test", "training") for word in SAVE]
        code, shown, signed_in, spent = self.save_through_the_program(*other)
        self.assertEqual((code, signed_in, spent), (1, False, []))
        self.assertIn("1 is saved for test and not for training.", shown)
        self.assertEqual([film["purpose"] for film in self.server.films.values()], ["test"])

    def test_each_game_is_named_and_nothing_is_spent_above_what_may_be_spent(self):
        self.close()
        for spend in ((), ("--spend",), *(("--spend", text) for text in ("0", "-1", "1.5", "060", " 60", "all"))):
            with self.subTest(spend), self.assertRaises(SystemExit):
                self.run_program("save", "1", "--for", "test", "--text-live", "2020-01-01", *spend)
        for named in ((), ("all",), ("1,2",), ("1-2",)):
            with self.subTest(named), self.assertRaises(SystemExit):
                self.run_program("save", *named, *SAVE[2:])
        self.assertEqual(self.server.asked, [])
        two = ("save", "1", "2", *SAVE[2:5])
        code, shown, _, spent = self.save_through_the_program(*two, "119", *SAVE[6:])
        self.assertEqual((code, spent), (1, []))
        self.assertIn("120 min are needed and 119 may be spent. Nothing was taken.", shown)
        self.assertNotIn("begin", self.server.asked)
        code, shown, _, spent = self.save_through_the_program(*two, "1000", *SAVE[6:])
        self.assertEqual((code, spent), (0, [30] * 4))

    def test_without_a_person_nothing_is_paid_for_twice(self):
        self.close()
        for fail in ("download_failed", None):
            barn = Barn(fail=fail and LiveBarnError(fail))
            code, shown, _, spent = self.save_through_the_program(*SAVE, barn=barn)
            self.assertEqual((code, spent), (1, [30] if fail else []))
        self.assertRegex(shown, "Not saved: 1 .* 30 min are lost, and are paid for again only with --pay-again")
        code, _, _, spent = self.save_through_the_program(*SAVE, "--pay-again")
        self.assertEqual((code, spent), (0, [30, 30]))

    def test_the_same_command_goes_on_with_what_is_paid_for(self):
        self.close()
        for charged, more, spent_again in ((0, (), [30]), (30, ("--pay-again",), [30])):
            self.setUp()
            self.close()
            barn = Barn()
            real = barn.download

            def download(quote, directory, *, max_minutes, barn=barn, real=real, charged=charged):
                if len(barn.spent) == 1:
                    barn.fail, barn.charged = LiveBarnError("incomplete"), charged
                return real(quote, directory, max_minutes=max_minutes)

            barn.download = download
            with self.subTest(charged):
                code, shown, _, _ = self.save_through_the_program(*SAVE, barn=barn)
                self.assertEqual((code, self.saved()), (1, []))
                self.assertRegex(shown, "Not saved: LiveBarn stopped 1: incomplete. What is paid for is kept")
                # It needs only the half hour that is missing, and says so.
                half = (*SAVE[:5], "30", *SAVE[6:])
                code, shown, _, spent = self.save_through_the_program(*half, *more)
                self.assertEqual((code, spent, self.saved()), (0, spent_again, ["kraken-1"]))
                self.assertIn("  30 min in all.", shown)
                self.assertNotIn("Not saved", shown)
                self.assertEqual(self.here(), [".paid.json"])

    def test_a_film_begun_for_one_purpose_or_time_is_not_finished_for_another(self):
        real = Barn.download
        barn = Barn()

        def download(quote, directory, *, max_minutes):
            barn.fail = KeyboardInterrupt() if len(barn.spent) == 1 else None
            return real(barn, quote, directory, max_minutes=max_minutes)

        barn.download = download
        self.close()
        self.assertEqual(self.save_through_the_program(*SAVE, barn=barn)[0], 1)
        other = [word.replace("test", "training") for word in SAVE]
        code, shown, signed_in, _ = self.save_through_the_program(*other)
        self.assertEqual((code, signed_in), (1, False))
        self.assertIn("Not saved: 1 is being saved for test and not for training.", shown)

        def later(allowed, number, purpose):
            return replace(read(allowed, number, purpose), end="2026-12-29T21:15:00")

        code, shown, signed_in, _ = self.save_through_the_program(*SAVE, read=later)
        self.assertEqual((code, signed_in), (1, False))
        self.assertIn("Not saved: 1 has another time in the calendar than when its saving began.", shown)

    def test_every_event_ends_as_saved_or_is_named_with_its_reason(self):
        def some(allowed, number, purpose):
            if number == 3:
                raise games.NoAnswer
            return read(allowed, number, purpose)

        barn = Barn()
        real = barn.quote

        def quote(*place, view):
            if place[2] < milliseconds("2026-12-30T00:00:00"):
                raise LiveBarnError("unavailable")
            return real(*place, view=view)

        barn.quote = quote
        self.close()
        ask = ("save", "1", "2", "3", *SAVE[2:4], "--spend", "180", *SAVE[6:])
        code, shown, _, spent = self.save_through_the_program(*ask, barn=barn, read=some)
        self.assertEqual((code, spent, self.saved()), (1, [30, 30], ["kraken-2"]))
        named = [line for line in shown.splitlines() if line.startswith("Not saved: ")]
        self.assertEqual(len(named), 2)
        self.assertRegex(named[0], "^Not saved: 1 .* not priced: unavailable$")
        self.assertEqual(named[1], "Not saved: The calendar did not answer for 3.")
        # Whatever ends the run, none is left out of the list.
        self.server.down = {"status"}
        code, shown = self.run_program(*ask)
        self.assertEqual(code, 1)
        self.assertEqual([f"Not saved: {game} was not reached." in shown for game in (1, 2, 3)], [True] * 3)

    def test_only_the_two_lines_of_the_login_are_kept(self):
        self.env.write_text(
            "OTHER=1\n# LIVEBARN_PASSWORD=old\nexport LIVEBARN_EMAIL = \"me@example.com\"\n"
            "LIVEBARN_PASSWORD='made up'\nLIVEBARN_PASSWORD_OLD=no\n"
        )
        before = dict(os.environ)
        self.assertEqual(program.login(str(self.env)), ("me@example.com", "made up"))
        self.assertEqual(dict(os.environ), before)

    def test_a_login_that_cannot_be_read_is_said_in_fixed_words(self):
        for data, said in (
            (b"", "There is no LiveBarn login"),
            (b"LIVEBARN_EMAIL=me\nLIVEBARN_PASSWORD=\n", "There is no LiveBarn login"),
            (b"LIVEBARN_PASSWORD=hidden\n\xff\n", "could not be read"),
            (None, "could not be read"),
        ):
            self.env.unlink(missing_ok=True)
            if data is not None:
                self.env.write_bytes(data)
            with self.subTest(data), self.assertRaisesRegex(Stopped, said) as caught:
                program.login(str(self.env))
            self.assertNotIn("hidden", str(caught.exception))
            self.assertTrue(caught.exception.__suppress_context__ or caught.exception.__context__ is None)

    def test_a_sign_in_that_breaks_shows_nothing_of_the_login(self):
        self.close()
        for error, why in ((LiveBarnError("unauthorized"), "unauthorized"), (RuntimeError(LOGIN[1]), "failed")):
            with (
                self.subTest(why),
                mock.patch.object(program, "awake", contextlib.nullcontext),
                mock.patch.object(program, "choose", return_value=["a game"]),
                mock.patch("livebarn.signin.sign_in", side_effect=error),
            ):
                code, shown = self.run_program(*SAVE)
            self.assertEqual(code, 1)
            self.assertIn(f"LiveBarn did not let you in: {why}. Do not sign in again before tomorrow.", shown)
            self.assertNotIn(LOGIN[1], shown)
            self.assertNotIn("Traceback", shown)

    def test_a_purpose_changes_only_when_the_owner_types_it(self):
        film = self.server.add_film()
        self.close()
        ask = ("change", "1", "--for", "training")
        for typed, code, purpose in (("", 1, "test"), ("training", 1, "test"), ("yes", 0, "training")):
            with self.subTest(typed), mock.patch("builtins.input", return_value=typed) as question:
                self.assertEqual(self.run_program(*ask)[0], code)
                self.assertIn("for training and no longer for test", question.call_args.args[0])
                self.assertEqual(self.server.films[film]["purpose"], purpose)
        self.assertEqual(self.run_program(*ask)[0], 1)
        self.server.refuse = {"change": "opened"}
        with mock.patch("builtins.input", return_value="yes"):
            code, shown = self.run_program("change", "1", "--for", "test")
        self.assertEqual(code, 1)
        self.assertIn("1 was opened before, so a model may know it. It stays for training.", shown)

    def test_the_list_says_what_each_film_is_for_and_when_it_was_asked_for(self):
        self.server.add_film()
        self.close()
        shown = self.run_program("list")[1]
        self.assertRegex(shown, r"1  2026-12-29  Chiefs - Bulldogs  for test, asked for 2028-12-3[01]  until 20")

    def test_without_a_key_ended_copies_still_go(self):
        (self.root / f"20200101-{uuid.uuid4()}").mkdir()
        self.close()
        with mock.patch.object(index.subprocess, "run", return_value=mock.Mock(returncode=1, stdout="")):
            code, shown = self.main("list")
        self.assertEqual((code, self.server.asked), (1, []))
        self.assertIn("cf did not change the store's key.", shown)
        self.assertEqual(self.here(), [])

    def test_a_file_the_index_does_not_know_is_deleted(self):
        film = self.server.add_film()
        self.folder.copy(film, str(uuid.uuid4()), END).write_bytes(b"film")
        (self.root / "loose.mp4").write_bytes(b"film")
        program.tidy(self.lab, self.folder, self.said.append)
        self.assertEqual(self.here(), [])

    def test_nothing_works_without_the_index_but_ended_copies_still_go(self):
        film = self.server.add_film(expires=0)
        self.folder.copy(film, str(uuid.uuid4()), 0).write_bytes(b"film")
        self.server.down = {"status"}
        with self.assertRaises(Unreachable):
            program.tidy(self.lab, self.folder, self.said.append)
        self.assertEqual(self.here(), [])

    def test_only_one_run_at_a_time(self):
        with self.assertRaisesRegex(OSError, "Another run"):
            Folder(self.root)

    def test_a_folder_that_backups_would_keep_is_not_used(self):
        other = self.root.parent / "other"
        with self.assertRaisesRegex(OSError, "backups"):
            Folder(other, no_backup=mock.Mock(side_effect=OSError))
        self.assertFalse(other.exists())

    def test_a_folder_that_backups_keep_again_stops_the_program(self):
        (self.root / f"20200101-{uuid.uuid4()}").mkdir()
        self.close()
        self.backups.return_value = False
        code, shown = self.run_program("list")
        self.assertEqual((code, self.server.asked), (1, []))
        self.assertIn("tmutil addexclusion", shown)
        # What was due is gone all the same.
        self.assertEqual(self.here(), [])
        self.backups.return_value = True
        self.assertEqual(self.run_program("list")[0], 0)

    def test_macos_is_asked_about_the_job_and_the_backups(self):
        for code, said, job, out in (
            (0, b"[Excluded]  /films", True, True),
            (0, b"[Included]  /films", True, False),
            (113, b"", False, False),
        ):
            with mock.patch.object(subprocess, "run", return_value=mock.Mock(returncode=code, stdout=said)) as run:
                self.assertEqual((DAILY_JOB(), OUT_OF_BACKUPS(self.root)), (job, out))
        self.assertEqual(
            [call.args[0] for call in run.call_args_list],
            [
                ["/bin/launchctl", "print", f"gui/{os.getuid()}/here.sharpen.hone-films-expire"],
                ["/usr/bin/tmutil", "isexcluded", str(self.root)],
            ],
        )


class OnlyTheOwnerTest(Films):
    """A film comes in when the owner starts `save` or the app saves a listed game, and in no other way."""

    # Every file that may name this program or its lab: the program, the lab, and the app that saves listed games.
    # A new one is a new way in, and needs the owner's yes.
    # Learning's four (settings, doors, runner, the lab's test machine) have it: December 29, 2026.
    KNOWN: ClassVar = {
        ".github/workflows/check.yml",
        ".github/workflows/deploy.yml",
        "cloudflare.config.ts",
        "lab/cloudflare.config.ts",
        "lab/src/doors.ts",
        "lab/src/index.ts",
        "lab/src/lab.ts",
        "lab/src/runner.ts",
        "lab/test/machine.ts",
        "lab/test/saving.lab.ts",
        "lab/test/store.lab.ts",
        "scripts/ci/test-needed.mjs",
        "video/lab/films/__init__.py",
        "video/lab/films/__main__.py",
        "video/lab/films/folder.py",
        "video/lab/films/index.py",
        "video/lab/films/test_films.py",
        "video/places/settings.py",
    }
    NAMES = re.compile(rb"lab[./]films|(?<!p)hone.?(films|lab)", re.IGNORECASE)
    CODE = ("", ".js", ".json", ".mjs", ".plist", ".py", ".sh", ".toml", ".ts", ".tsx", ".yaml", ".yml")
    REPOSITORY = Path(__file__).parents[3]

    def test_no_other_file_names_the_program_or_the_lab(self):
        found = set()
        for folder, below, names in os.walk(self.REPOSITORY):
            # What git does not keep, and the packages.
            below[:] = [
                name
                for name in below
                if name not in ("node_modules", "dist", "generated", "__pycache__")
                and (not name.startswith(".") or name == ".github")
            ]
            for name in names:
                path = Path(folder, name)
                if path.suffix in self.CODE and path.is_file() and self.NAMES.search(path.read_bytes()):
                    found.add(str(path.relative_to(self.REPOSITORY)))
        self.assertIn("video/lab/films/__main__.py", found)
        self.assertEqual(found - self.KNOWN, set())

    def test_check_starts_the_tests_and_nothing_else(self):
        workflow = self.REPOSITORY / ".github" / "workflows" / "check.yml"
        if not workflow.exists():
            self.skipTest("only a part of the repository is here")
        lines = [line.strip() for line in workflow.read_text().splitlines() if "lab.films" in line]
        self.assertEqual(lines, ["python -B -m unittest lab.films.test_films"])

    def test_only_save_asks_for_a_film(self):
        here = Path(__file__).parent
        texts = {path.name: path.read_text() for path in here.glob("*.py") if path.name != "test_films.py"}
        for words, file in (('"begin"', "saving.py"), ("barn.download(", "saving.py"), ("sign_in(", "__main__.py")):
            self.assertEqual({name: text.count(words) for name, text in texts.items() if words in text}, {file: 1})
        self.assertEqual(texts["__main__.py"].count(" take("), 2)
        lab = self.REPOSITORY / "lab" / "src"
        if lab.is_dir():
            sources = "".join(path.read_text() for path in lab.glob("*.ts"))
            # The rows of the first table move into the second. That makes no film.
            # Two places make one: `begin` for the owner's `save`, and the app's saver for a listed game.
            made = sources.replace("INSERT INTO films SELECT * FROM films_before;", "")
            self.assertEqual((made.count("INTO films"), sources.count("this.begin(")), (2, 1))

    def test_every_other_command_leaves_the_films_as_they_are(self):
        self.server.add_file(self.server.add_film())
        self.close()
        for ask in (
            ("list",),
            ("log",),
            ("copy", "1", "--for", "test", "--reason", "label"),
            ("change", "1", "--for", "training"),
            ("remove-person", "Chefs", "9", "--from", "2026-12-28"),
            ("remove-game", "1", "--reason", "team_asked"),
        ):
            with (
                self.subTest(ask),
                mock.patch.object(self.server, "on_log", lambda _body: self.server.reply(200, []), create=True),
                mock.patch.object(program, "daily_job", return_value=True),
                mock.patch.object(program, "take") as take,
                mock.patch("builtins.input", return_value="yes"),
            ):
                self.assertEqual(self.run_program(*ask)[0], 0)
                self.assertFalse(take.called)
        self.assertEqual((len(self.server.films), "begin" in self.server.asked), (1, False))


class IndexTest(Films):
    def test_a_large_file_goes_up_in_parts(self):
        film = self.server.add_film("saving")
        path = self.root / "film.mp4"
        path.write_bytes(b"0123456789")
        kept = mock.Mock()
        with mock.patch.object(index, "PART", 4):
            self.lab.put(film, "film", path, {}, kept)
        self.assertEqual(self.server.asked, ["file", "part", "part", "part", "finish"])
        self.assertEqual(kept.call_count, 4)
        self.assertEqual(list(self.server.bucket.values()), [b"0123456789"])

    def test_a_wrong_credential_is_said(self):
        self.server.on_status = lambda _body: self.server.reply(401, b"")
        with self.assertRaises(LabError) as caught:
            self.lab.call("status")
        self.assertEqual(caught.exception.code, "wrong_credential")


class KeyTest(Films):
    """Each run has a key of its own, and none lasts. Everything here runs the real steps for it."""

    REMOVE = ("remove-game", "1", "--reason", "team_asked")

    def setUp(self):
        super().setUp()
        self.clock = Clock()
        self.cf = Cf(self.server)
        self.enterContext(mock.patch.object(index.subprocess, "run", self.cf))

    def made(self, key: str) -> Lab:
        return Lab(key, lambda: self.server, self.clock.wait, self.clock)

    def start(self, *arguments) -> tuple[int, str]:
        with mock.patch.object(program, "Lab", self.made):
            return self.main(*arguments)

    def film(self):
        self.server.add_file(self.server.add_film())
        self.close()

    def assert_replaced(self):
        """The store has the last key that was made, and it is not the one the run used."""
        self.assertEqual(self.server.key, self.cf.keys[-1])
        self.assertNotEqual(self.cf.keys[-1], self.cf.keys[0])

    def test_the_lock_is_taken_before_a_key_is_made(self):
        code, shown = self.start("list")
        self.assertEqual((code, self.cf.commands, self.server.asked), (1, [], []))
        self.assertIn("Another run is at work.", shown)

    def test_each_run_has_its_own_key_and_ends_with_another(self):
        self.close()
        self.assertEqual((self.start("list")[0], self.start("list")[0]), (0, 0))
        self.assertEqual(len(set(self.cf.keys)), 4)
        self.assertTrue(all(len(key) >= 32 for key in self.cf.keys))
        self.assert_replaced()
        with self.assertRaisesRegex(LabError, "wrong_credential"):
            self.made(self.cf.keys[-2]).call("status")

    def test_the_key_goes_to_cf_on_stdin_and_nowhere_else(self):
        self.close()
        code, shown = self.start("list")
        self.assertEqual(code, 0)
        words = ["cf", "workers", "secrets", "update", "LAB_KEY"]
        words += ["--worker", "sharpen-hone-lab", "--type", "secret_text"]
        self.assertEqual(self.cf.commands, [words, words])
        for options in self.cf.options:
            self.assertEqual((options["cwd"], options["start_new_session"], options["capture_output"]), ("/", True, True))
            self.assertNotIn("env", options)
        self.assertNotIn("CF-WORDS", shown)
        files = b"".join(path.read_bytes() for path in self.root.parent.rglob("*") if path.is_file())
        for key in self.cf.keys:
            self.assertNotIn(key, shown)
            self.assertNotIn(key.encode(), files)
            self.assertNotIn(key, os.environ.values())

    def test_old_and_new_places_answering_side_by_side(self):
        self.server.old, self.server.key = "key", "new"
        self.server.stale = [True, True, False, False, False, False, True]
        lab = self.made("new")
        lab.prove(self.made("made-up"))
        # Two refusals, two good rounds, one refusal, and then five good rounds in a row.
        self.assertEqual(len(self.server.asked), 2 + 4 + 1 + 10)
        self.server.stale = [True, True]
        self.assertEqual(lab.call("status")["films"], [])
        self.clock.now = index.SWITCH
        self.server.stale = [True]
        with self.assertRaisesRegex(LabError, "wrong_credential"):
            lab.call("status")

    def test_a_run_ends_when_the_new_key_is_not_taken_and_no_second_one_is_made(self):
        def old_one_stays():
            self.cf.takes_hold = False

        def anything_is_taken():
            self.server.open_to_all = True

        def nothing_answers():
            self.server.down = {"status"}

        self.film()
        for breaks, said, seconds in (
            (old_one_stays, "did not answer to the new key", index.SWITCH),
            (anything_is_taken, "did not answer to the new key", index.PROOF),
            (nothing_answers, "The index does not answer.", index.PROOF),
        ):
            with self.subTest(breaks.__name__):
                self.cf.takes_hold, self.server.open_to_all, self.server.down = True, False, set()
                self.cf.keys.clear()
                self.clock.now = 0
                breaks()
                code, shown = self.start(*self.REMOVE)
                self.assertEqual((code, len(self.cf.keys), self.clock.now), (1, 2, seconds))
                self.assertIn(said, shown)
                self.assertNotIn("remove", self.server.asked)

    def test_a_login_that_ran_out_is_said_and_nothing_is_done(self):
        def broken(_number):
            raise OSError

        self.film()
        for changes, said in (
            ({"logged_in": False}, "The cf login has run out. Run npx cf auth login"),
            ({"works": False}, "cf did not change the store's key."),
            ({"at_change": broken}, "cf did not run to its end."),
        ):
            with self.subTest(said), mock.patch.multiple(self.cf, **changes):
                code, shown = self.start(*self.REMOVE)
                self.assertEqual((code, self.server.asked, len(self.server.bucket)), (1, [], 1))
                self.assertIn(said, shown)
                self.assertNotIn("bytes", shown)
                self.assertNotIn("CF-WORDS", shown)

    def test_a_key_that_could_not_be_replaced_is_an_error(self):
        def runs_out(number):
            self.cf.logged_in = number % 2 == 1

        self.film()
        self.cf.at_change = runs_out
        self.server.done = False
        code, shown = self.start(*self.REMOVE)
        # What went wrong first stays said.
        self.assertEqual(code, 1)
        self.assertIn("Not all is gone", shown)
        self.assertIn("The key of this run was not replaced; the next run replaces it.", shown)
        self.server.done, self.cf.logged_in = True, True
        self.cf.keys.clear()
        code, shown = self.start(*self.REMOVE)
        self.assertEqual((code, self.server.bucket), (1, {}))
        self.assertIn("The cf login has run out.", shown)
        self.assertIn("The key of this run was not replaced; the next run replaces it.", shown)

    def test_a_stop_at_each_step_still_ends_with_a_new_key(self):
        def ctrl_c_in_cf(number):
            if number == 1:
                raise KeyboardInterrupt

        def killed(*_body):
            signal.raise_signal(signal.SIGTERM)

        def closed(*_body):
            signal.raise_signal(signal.SIGHUP)

        def pressed(*_body):
            signal.raise_signal(signal.SIGINT)

        self.film()
        for step, patch in (
            ("the key is given", mock.patch.object(self.cf, "at_change", ctrl_c_in_cf)),
            ("the key is tried", mock.patch.object(self.server, "on_status", killed)),
            ("a command, by kill", mock.patch.object(self.server, "on_remove", killed)),
            ("a command, by a closed terminal", mock.patch.object(self.server, "on_remove", closed)),
            ("a command, by Ctrl-C", mock.patch.object(self.server, "on_remove", pressed)),
        ):
            with self.subTest(step), patch:
                self.cf.keys.clear()
                code, shown = self.start(*self.REMOVE)
                self.assertEqual((code, len(self.cf.keys)), (1, 2))
                self.assertIn("Stopped.", shown)
                self.assert_replaced()

    def test_a_question_without_a_keyboard_changes_nothing(self):
        with mock.patch.object(program, "run", side_effect=EOFError):
            self.assertEqual(
                self.main("list"), (1, "Nobody is there to type yes. Nothing was changed.\n")
            )

    def test_a_second_stop_does_not_keep_the_key_from_being_replaced(self):
        def again(number):
            if number == 2:
                for stop in index.STOPS:
                    signal.raise_signal(stop)

        self.close()
        self.cf.at_change = again
        self.assertEqual(self.start("list")[0], 0)
        self.assert_replaced()
        self.assertEqual({signal.getsignal(stop) for stop in index.STOPS}, {signal.default_int_handler})


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg is missing")
class TakenTest(unittest.TestCase):
    """What `cut` makes of a recording is what the film program takes from this Mac."""

    def test_both_programs_cut_by_the_same_numbers(self):
        for name in ("MAX_WAIT_SECONDS", "END_SECONDS", "SHORT_SECONDS"):
            self.assertEqual(getattr(cutting, name), getattr(taking, name), name)

    def test_a_film_of_this_mac_is_taken_with_the_length_of_its_game(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        recording, piece, film = root / "half.mp4", root / "1-0.mp4", root / "film.mp4"
        # A whole picture every 5 seconds, so that a game begins well inside its own time.
        subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x320:r=30:d=60",
             "-c:v", "libx264", "-preset", "veryfast", "-g", "150", "-keyint_min", "150",
             "-sc_threshold", "0", "-bf", "2", "-pix_fmt", "yuv420p", str(recording)],
            check=True,
        )  # fmt: skip
        cut(recording, Block(0, 60000, 16000, 50000), piece)
        join([piece], film)
        gate = mock.Mock()
        gate.whole.return_value = film

        def take(seconds: float, **more: bool) -> None:
            # The program joins nothing here and leaves the file where it is.
            whole = {"file": 0, "name": "film", "bytes": film.stat().st_size, "sha256": "0" * 64}
            whole |= {"offset": 0, "seconds": seconds, **more}
            processor._given({"whole": [whole]}, root, gate, Usage())
            # And an order that says so is one the program accepts.
            self.assertTrue(given(whole))

        # The game was 34 seconds, and the film starts 4 seconds late.
        take(34, nominal=True)
        length = 30 - cutting.END_SECONDS
        take(length + 0.9)
        # Also the longest a cut may lose, and nothing more.
        most = cutting.MAX_WAIT_SECONDS + cutting.SHORT_SECONDS
        take(length + most - 0.5, nominal=True)
        for seconds, more in (
            (34, {}),  # A measured length is held to a second.
            (length + most + 0.5, {"nominal": True}),
            (length - 1.5, {"nominal": True}),  # Never longer than the game.
        ):
            with self.subTest(seconds=seconds, **more), self.assertRaisesRegex(JobError, "whole_broken"):
                take(seconds, **more)


class Drawn(Films):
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
        cut(first, Block(0, 8000, 3500, 8000), pieces[0])
        cut(second, Block(8000, 15000, 0, 4000), pieces[1])
        film = self.root / "film.mp4"
        join(pieces, film)
        for path in (*pieces, film):
            self.assertEqual(set(self.colours(path)), {BLUE})
        self.assertGreaterEqual(len(self.colours(film)), 75)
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
            for facts in ((0, 0, True, "a"), (4.0, 1, True, "b"), (3.4, 2, False, "c"), (5.0, 3, True, "d"))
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
        with mock.patch.object(cutting, "_run", quick), self.assertRaisesRegex(CutError, "is not the game"):
            cut(film, Block(0, 8000, 3500, 8000), piece)
        self.assertIn(RED, self.colours(piece))


    def test_a_moment_after_a_hole_in_a_half_hour_keeps_its_time(self):
        """A camera restarted: 30 s of film, 5 s of nothing, 20 s of film."""
        before = self.draw("before.mp4", (BLUE, 8))
        parts = [(self.draw("a.mp4", (BLUE, 30)), Block(8000, 38000, 0, 30000)),
                 (self.draw("b.mp4", (RED, 20)), Block(43000, 63000, 0, 20000))]  # fmt: skip
        holed = self.root / "holed.mp4"
        client._join(shutil.which("ffmpeg"), parts, holed)
        pieces = [self.root / "1-0.mp4", self.root / "1-1.mp4"]
        cut(before, Block(0, 8000, 4000, 8000), pieces[0])
        cut(holed, Block(8000, 63000, 0, 55000), pieces[1])
        film = self.root / "film.mp4"
        join(pieces, film)
        shown = sorted(picture.shown for picture in cutting._pictures(film)[1])
        # The game began 4 s into the film before, so what was filmed at 43 s is 39 s into the game.
        self.assertAlmostEqual(min(s for s in shown if s > 35), 39, delta=0.15)
        self.assertFalse([s for s in shown if 34.2 < s < 38.8])
        self.assertEqual(self.colours(film)[-200:], [RED] * 200)


class NoteTest(unittest.TestCase):
    def test_the_note_of_an_unsure_half_hour_is_all_of_it(self):
        """One part of a half hour was charged, and what the next one cost is not known."""
        paid = {}
        run = object.__new__(saving._Run)
        run.folder = SimpleNamespace(paid=lambda: dict(paid), pay=paid.__setitem__)
        run.charged, run.now = 0, Path()
        quote = SimpleNamespace(blocks=(Block(END, END + HALF, 0, HALF),), listed_bytes=(1,), required_minutes=30)

        class Door:
            charged_minutes, uncertain = 18, True

            def quote(self, *_a, **_k):
                return quote

            def download(self, *_a, **_k):
                raise LiveBarnError("unavailable")

        with self.assertRaises(LiveBarnError):
            run._take((1, 12, END), Door())
        self.assertEqual(paid, {f"1-12-{END}": 30})


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg is missing")
class ScoutingTest(Drawn):
    """The sessions share a sheet with children, so nothing from before 16:20 may be left anywhere."""

    FIRST, SECOND = 375395, 375419
    # Each half hour is drawn once for all the tests.
    films: ClassVar[dict[tuple, bytes]] = {}

    def entry(self, number: int) -> dict:
        return next(row for row in json.loads(games.LIST.read_text())["scouting"] if row["game"] == number)

    def session(self, path: str, *, league=(), **facts) -> dict:
        """The calendar's answers about a session and its class."""
        if path.startswith("/v1/leagues/"):
            rules = {"name": "Adult Learn to Play (Fall 26)", "min_age": 18, "max_birthdate": "2008-09-27"}
            return {"data": {"id": "3082", "attributes": {**rules, **dict(league)}}}
        if path.startswith("/v1/events?"):
            # The one that follows is on the list too.
            return calendar(self.session(f"/v1/events/{self.FIRST}"), self.session(f"/v1/events/{self.SECOND}")["data"])(
                path
            )
        number = int(re.match(r"/v1/events/(\d+)", path)[1])
        entry = self.entry(number)
        return {
            "data": {
                "id": str(number),
                "attributes": {
                    "event_type_id": "c", "resource_id": 3, **entry["listed"],
                    "hteam_id": entry["home"]["id"], "vteam_id": None, "league_id": 3082, **facts,
                },
            },
            "included": [],
        }  # fmt: skip

    def scouted(self, *numbers: int) -> list[games.Game]:
        return [games.read_game(self.allowed, number, "scouting", fetch=self.session) for number in numbers]

    def take(self, barn, *numbers: int, spend=180, again="") -> None:
        self.ask(self.scouted(*numbers), barn, spend, again)

    def test_a_film_outside_the_list_is_refused_before_anything_is_asked(self):
        fetch = mock.Mock()
        with self.assertRaises(games.NotAllowed):
            games.read_game(self.allowed, 1, "scouting", fetch=fetch)
        self.assertFalse(fetch.called)

    def test_a_game_on_the_list_is_the_one_the_calendar_has(self):
        entry = self.entry(399135)
        teams = [
            {"type": "teams", "id": str(side["id"]),
             "attributes": {"name": side["name"], "league_id": side["division"]}}
            for side in (entry["home"], entry["away"])
        ]  # fmt: skip
        facts = {
            "event_type_id": "g", "resource_id": entry["sheet"], "start": entry["start"], "end": entry["end"],
            "hteam_id": entry["home"]["id"], "vteam_id": entry["away"]["id"], "league_id": None,
        }  # fmt: skip

        def ask(**other):
            data = {"id": "399135", "attributes": {**facts, **other}}
            return games.read_game(
                self.allowed, 399135, "scouting", fetch=calendar({"data": data, "included": teams})
            )

        game = ask()
        self.assertEqual((game.purpose, game.start, game.home.name), ("scouting", entry["start"], teams[0]["attributes"]["name"]))
        for other in (
            {"start": "2026-11-29T10:00:00"},
            {"end": "2026-11-29T23:59:00"},
            {"resource_id": 1 if entry["sheet"] != 1 else 2},
            {"hteam_id": facts["vteam_id"], "vteam_id": facts["hteam_id"]},
        ):
            with self.subTest(other), self.assertRaises(games.NotAllowed):
                ask(**other)

    def test_a_session_starts_and_ends_as_the_list_says(self):
        first, second = self.scouted(self.FIRST, self.SECOND)
        self.assertEqual((first.start[11:], first.end[11:]), ("16:20:00", "17:32:00"))
        self.assertEqual((second.start[11:], second.end[11:]), ("17:32:00", "18:38:00"))
        self.assertEqual([side.name for side in (first.home, first.away)], ["Blue", "Purple"])
        self.assertEqual([side.name for side in (second.home, second.away)], ["White", "Red"])
        for purpose in ("training", "test"):
            with self.subTest(purpose), self.assertRaises((games.NotAllowed, ValueError)):
                games.read_game(self.allowed, self.FIRST, purpose, fetch=self.session)

    def test_a_session_of_anybody_but_these_adults_is_refused(self):
        for facts in (
            {"league": {"name": "Learn to Play (Fall 26)"}},
            {"league": {"min_age": 17}},
            {"league": {"max_birthdate": "2008-09-28"}},
            {"start": "2026-11-29T16:00:00"},
            {"end": "2026-11-29T17:30:00"},
            {"resource_id": 2},
            {"event_type_id": "g"},
            {"hteam_id": 13311},
            {"vteam_id": 13311},
            {"league_id": 3083},
        ):
            with self.subTest(facts), self.assertRaises(games.NotAllowed):
                games.read_game(
                    self.allowed, self.FIRST, "scouting", fetch=lambda path, facts=facts: self.session(path, **facts)
                )

    def test_a_half_hour_of_two_sessions_is_loaded_once(self):
        barn, parts = Barn(), []

        def watched(recording, block, piece):
            self.assertEqual(len(list(self.root.glob("now/livebarn-*/1.mp4"))), 1)
            parts.append((piece.name[:6], block.trim_start_ms // 1000, block.trim_end_ms // 1000))
            simple_cut(recording, block, piece)

        with simple(), mock.patch.object(saving, "cut", watched):
            self.take(barn, self.SECOND, self.FIRST)
        self.assertEqual([start for _, start in barn.loaded], ["16:00", "16:30", "17:00", "17:30", "18:00", "18:30"])
        first, second = str(self.FIRST), str(self.SECOND)
        self.assertEqual(
            parts,
            [(first, 1200, 1800), (first, 0, 1800), (first, 0, 1800), (first, 0, 120),
             (second, 120, 1800), (second, 0, 1800), (second, 0, 480)],
        )  # fmt: skip
        self.assertEqual([line[:7] for line in self.said[:3]], [" 120 mi", "  60 mi", " 180 mi"])
        self.assertEqual({film["purpose"] for film in self.server.films.values()}, {"scouting"})
        self.assertEqual((self.here(), self.folder.paid()), ([".paid.json"], {}))

    def test_a_failure_of_one_does_not_stop_the_others(self):
        barn = Barn()
        real = barn.download

        def download(quote, directory, *, max_minutes):
            barn.fail = LiveBarnError("incomplete") if len(barn.spent) == 1 else None
            return real(quote, directory, max_minutes=max_minutes)

        barn.download = download
        with simple():
            self.take(barn, self.FIRST, self.SECOND)
            self.assertEqual((self.saved(), list(self.unsaved)), ([f"kraken-{self.SECOND}"], [self.FIRST]))
            self.assertEqual(self.said[-1], "150 min charged.")
            # What was cut of it is not loaded again.
            barn = Barn()
            self.take(barn, self.FIRST, spend=90, again="yes")
        self.assertEqual([start for _, start in barn.loaded], ["16:30", "17:00", "17:30"])
        self.assertEqual((self.unsaved, self.here(), self.folder.paid()), ({}, [".paid.json"], {}))

    def test_a_refused_account_ends_the_run(self):
        # A sign-in that was forgotten is renewed once, and then it is the account.
        for code, tried in (
            ("unauthorized", 2),
            ("restricted", 1),
            ("insufficient_allowance", 1),
            ("charge_unconfirmed", 1),
        ):
            self.setUp()
            barn = Barn(fail=LiveBarnError(code), charged=0)
            with self.subTest(code), simple(), self.assertRaisesRegex(Stopped, f"{code}.* 0 min charged"):
                self.take(barn, self.FIRST, self.SECOND)
            self.assertEqual((len(barn.spent), self.here()), (tried, [".paid.json"]))

    def test_one_that_livebarn_cannot_price_is_passed_over_and_a_second_refusal_ends_it(self):
        for code, asked in (("location_not_found", 2), ("incomplete", 2), ("restricted", 2), ("unauthorized", 2)):
            barn = Barn()
            barn.quote = mock.Mock(side_effect=LiveBarnError(code))
            with self.subTest(code), self.assertRaises(Stopped):
                self.take(barn, self.FIRST, self.SECOND)
            self.assertEqual((barn.quote.call_count, barn.spent), (asked, []))

    def test_a_camera_whose_clock_is_a_little_off_is_saved(self):
        for late in (-15_230, -4_181, 900):
            self.setUp()
            barn = Barn(late=late)
            with self.subTest(late), simple():
                self.take(barn, self.FIRST)
            self.assertEqual((barn.spent, self.unsaved), ([30] * len(barn.spent), {}))
            self.assertTrue(barn.spent)

    def test_a_recording_whose_clock_is_wrong_is_refused(self):
        for late in (-180_000, 180_000):
            barn = Barn(late=late)
            with self.subTest(late), self.assertRaisesRegex(Stopped, "No game to save"):
                self.take(barn, self.FIRST)
            self.assertEqual(barn.spent, [])
            self.assertTrue(self.said[-1].endswith("LiveBarn's clock is wrong there"))
        # Also when it is wrong only at the second look, just before the charge.
        barn = Barn()
        real = barn.quote

        def quote(*place, view):
            answer = real(*place, view=view)
            barn.late = -180_000
            return answer

        barn.quote = quote
        with simple():
            self.take(barn, self.FIRST)
        self.assertIn("has a half hour whose clock is wrong", self.unsaved[self.FIRST])
        self.assertEqual((barn.spent, self.here()), ([], []))

    def half_hour(self, start: str, path: Path) -> None:
        """Red is the ice of other people: until 16:20, and from 17:32."""
        colours = {"16:00": ((RED, 1200), (BLUE, 600)), "17:30": ((BLUE, 120), (RED, 1680))}
        ice = colours.get(start, ((BLUE, 1800),))
        if ice not in self.films:
            self.films[ice] = self.draw("drawn.mp4", *ice, rate=1).read_bytes()
            (self.root / "drawn.mp4").unlink()
        path.write_bytes(self.films[ice])

    def drawn(self) -> Barn:
        barn = Barn()
        barn.film = self.half_hour
        return barn

    def strange(self) -> list[str]:
        """The films on this Mac that hold a picture of other people."""
        return [name for name in self.here() if name.endswith(".mp4") and RED in self.colours(self.root / name)]

    def test_the_stored_film_has_no_picture_and_no_sound_of_other_people(self):
        self.take(self.drawn(), self.FIRST)
        (data,) = self.server.bucket.values()
        film = self.root / "stored.mp4"
        film.write_bytes(data)
        colours = self.colours(film)
        self.assertEqual(set(colours), {BLUE})
        self.assertGreater(len(colours), 72 * 60 - 60)
        streams = cutting._pictures(film, "-ignore_editlist", "1")[0]
        self.assertEqual((streams, self.here()), (["video"], [".paid.json", "stored.mp4"]))

    def killed(self, what: mock._patch) -> None:
        """A run that ends with no clean-up at all, as when the power goes."""
        child = os.fork()
        if not child:
            try:
                with what:
                    self.take(self.drawn(), self.FIRST)
            finally:
                os._exit(1)
        self.assertEqual(os.waitstatus_to_exitcode(os.waitpid(child, 0)[1]), -signal.SIGKILL)

    def test_a_kill_leaves_nothing_of_other_people_after_the_next_start(self):
        def die(*_given):
            os.kill(os.getpid(), signal.SIGKILL)

        def then_die(real):
            def step(*given):
                real(*given)
                die()

            return step

        def second(*given):
            if (self.root / "now" / "livebarn-second").exists():
                die()
            cut(*given)
            (self.root / "now" / "livebarn-second").mkdir()

        # What a run that is killed draws is lost with it.
        for start in ("16:00", "16:30", "17:30"):
            self.half_hour(start, self.root / "once.mp4")
        (self.root / "once.mp4").unlink()
        half_hour = self.half_hour
        # How many half hours are cut, whether one was loaded and not cut, and what is loaded by the next run.
        for step, what, cuts, lost, more in (
            ("loading", mock.patch.object(self, "half_hour", then_die(half_hour)), 0, True, None),
            ("before a cut", mock.patch.object(saving, "cut", die), 0, True, None),
            ("after a cut", mock.patch.object(saving, "cut", then_die(cut)), 0, True, None),
            ("the second cut", mock.patch.object(saving, "cut", second), 1, True, ["16:30", "17:00", "17:30"]),
            ("joining", mock.patch.object(saving, "join", die), 4, False, []),
            ("joined", mock.patch.object(saving, "join", then_die(join)), 4, False, []),
            ("sending", mock.patch.object(self.lab, "put", die), 0, False, None),
        ):
            with self.subTest(step):
                self.killed(what)
                # Other people are only ever in the half hour being cut, and only in the folder that goes first.
                strange = self.strange()
                self.assertEqual(len(strange), step != "the second cut" and lost)
                self.assertTrue(all(name.startswith("now/livebarn-") for name in strange))
                self.assertEqual(sum(name.startswith("2") and "/1" in name for name in self.here()), cuts)
                # The daily job does the same, without the index and without a key.
                self.folder.expire(folders.today())
                self.assertEqual((self.strange(), (self.root / "now").exists()), ([], False))
                self.assertEqual(self.folder.paid(), {self.keys(*self.scouted(self.FIRST))[cuts]: 30} if lost else {})
                # The lab still has the film that the killed run began.
                (work,) = (name for name in self.here() if re.fullmatch(r"\d{8}-[0-9a-f-]{36}", name))
                film = self.server.add_film("saving", game=self.FIRST, purpose="scouting")
                listed = {"id": work[9:], "start": "2026-11-29T16:20:00", "end": "2026-11-29T17:32:00"}
                self.server.films[work[9:]] = {**self.server.films.pop(film), **listed}
                self.next_start()
                barn = self.drawn()
                if more is None:
                    self.assertEqual(self.saved(), [] if lost else [f"kraken-{self.FIRST}"])
                else:
                    self.take(barn, self.FIRST, spend=30 * len(more), again="yes" if lost else "")
                    self.assertEqual([start for _, start in barn.loaded], more)
                    self.assertEqual((self.unsaved, len(self.server.bucket)), ({}, 1))
                    (self.root / "stored.mp4").write_bytes(*self.server.bucket.values())
                    self.assertEqual(set(self.colours(self.root / "stored.mp4")), {BLUE})
                    (self.root / "stored.mp4").unlink()
                self.assertEqual(self.here(), [".paid.json"])
                for key in self.folder.paid():
                    self.folder.pay(key, 0)
                self.server.films.clear()
                self.server.bucket.clear()

    def test_every_start_empties_the_folder_before_anything_else(self):
        self.close()
        (self.root / "now" / "livebarn-x").mkdir(parents=True)
        (self.root / "now" / "livebarn-x" / "1.mp4").write_bytes(b"recording")
        self.backups.return_value = False
        self.assertEqual(self.run_program("list")[0], 1)
        self.assertEqual((self.here(), self.server.asked), ([], []))


if __name__ == "__main__":
    unittest.main()
