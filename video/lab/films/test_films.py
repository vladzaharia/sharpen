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
from datetime import date
from pathlib import Path
from typing import ClassVar
from unittest import mock

from livebarn import Block, LiveBarnError, Quote, Recording
from livebarn.catalog import resolve

from . import __main__ as program
from . import folder as folders
from . import games, index, saving
from .cut import CutError, cut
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

    return {
        "data": {
            "id": str(number),
            "attributes": {
                "event_type_id": kind,
                "resource_id": sheet,
                "start": "2026-12-29T20:15:00",
                "end": "2026-12-29T21:30:00",
                "hteam_id": 11,
                "vteam_id": 12,
                "league_id": None,
            },
        },
        "included": [team(11, "Chiefs"), team(12, "Bulldogs")],
    }


def read(allowed, number, purpose):
    return games.read_game(allowed, number, purpose, fetch=lambda _path: answer(number))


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
        self.copy_ends = END
        self.teams = ["Chiefs", "Bulldogs"]
        self.done = True
        self.asked: list[str] = []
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
            "askedAt": END - 86_400_000, "start": "2026-12-29T20:15:00", "home": "Chiefs", "away": "Bulldogs",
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

    def on_status(self, _body):
        self.reply(200, {"films": list(self.films.values()), "files": list(self.files.values()), "leftOut": []})

    def on_check(self, body):
        self.reply(200, [self.refuse.get(str(game["game"])) for game in body["games"]])

    def on_begin(self, body):
        game = body["game"]
        film = self.add_film("saving", game=game["game"], purpose=game["purpose"])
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

    def __init__(self, minutes=60, left=500, fail: BaseException | None = None, charged=None, bit_rate=8_000_000):
        self.minutes, self.left, self.fail, self.bit_rate = minutes, left, fail, bit_rate
        self.charged = minutes if charged is None else charged
        self.charged_minutes, self.uncertain = 0, False
        self.spent: list[int] = []

    def quote(self, venue, surface, start, end, *, view):
        assert (venue, surface, view) == (1227, 2270, "pano")
        blocks = tuple(Block(n * HALF, (n + 1) * HALF, 0, HALF) for n in range(self.minutes // 30))
        return Quote(1227, 2270, view, blocks, self.left, 0, self.minutes * 60_000, self.bit_rate)

    def download(self, quote, directory, *, max_minutes):
        self.spent.append(max_minutes)
        self.charged_minutes = self.charged
        path = Path(directory) / "half-hour.mp4"
        path.write_bytes(b"recording")
        if self.fail:
            raise self.fail
        return (Recording(path, quote.blocks[0], 9, "", max_minutes),)


def simple_cut(recordings, folder):
    for recording in recordings:
        assert recording.path.read_bytes() == b"recording" and isinstance(recording.block, Block)
        recording.path.unlink()
    film = folder / "film.mp4"
    film.write_bytes(b"the game")
    return film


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

    def close(self):
        if self.folder:
            self.folder.close()
        self.folder = None

    def here(self) -> list[str]:
        return sorted(str(path.relative_to(self.root)) for path in self.root.rglob("*") if path.name != ".lock")

    def save(self, barn, spend=120, numbers=(1,), again=""):
        """`again` answers the question about paying twice."""
        wanted = [read(self.allowed, number, "training") for number in numbers]
        with mock.patch("lab.films.saving.cut", simple_cut):
            save(self.lab, self.folder, self.allowed, wanted, barn, self.said.append, lambda _q: again, spend)

    def next_start(self):
        """What `save` does before it asks for the LiveBarn login."""
        self.close()
        self.folder = Folder(self.root)
        status, _ = program.tidy(self.lab, self.folder, self.said.append)
        with mock.patch("lab.films.saving.cut", simple_cut):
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
        return choose(self.lab, self.allowed, list(numbers), purpose, self.said.append, read=read)

    def test_a_game_off_the_list_is_refused_before_anything_is_asked(self):
        for facts in ({"league": 99}, {"sheet": 11}, {"kind": "p"}):
            with self.subTest(facts), self.assertRaises(games.NotAllowed):
                games.read_game(self.allowed, 5, "test", fetch=lambda _path, facts=facts: answer(5, **facts))

        def other(allowed, number, purpose):
            raise games.NotAllowed

        with self.assertRaisesRegex(Stopped, "5 is not in an allowed league. Nothing was taken."):
            self.choose(5, read=other)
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
                game = games.read_game(self.allowed, 5, "test", fetch=lambda _path, facts=facts: facts)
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

    def test_one_game_that_stays_out_stops_them_all(self):
        self.server.refuse = {"2": "left_out"}
        with self.assertRaisesRegex(Stopped, "2 stays out. Nothing was taken."):
            self.choose(1, 2)
        self.assertEqual([(game.game, game.purpose) for game in self.choose(1)], [(1, "test")])

    def test_a_game_asked_for_twice_is_one_game(self):
        self.assertEqual([game.game for game in self.choose(1, 1)], [1])
        self.server.add_film(purpose="test")
        self.assertEqual([game.game for game in self.choose(1, 2)], [2])
        self.assertEqual(self.said, ["1 is already saved for test."])

    def test_a_saved_game_is_not_asked_for_again_for_the_other_purpose(self):
        film = self.server.add_film(purpose="test")
        with self.assertRaisesRegex(Stopped, "saved for test and not for training.* change 1 --for training"):
            self.choose(1, 2, purpose="training")
        self.assertEqual((self.server.asked, self.server.films[film]["purpose"]), (["status"], "test"))


class SavingTest(Films):
    def test_a_saved_game_is_in_the_bucket_and_nowhere_else(self):
        barn = Barn()
        self.save(barn, numbers=(1, 2))
        self.assertEqual(barn.spent, [60, 60])
        self.assertEqual(list(self.server.bucket.values()), [b"the game"] * 2)
        self.assertEqual({film["state"] for film in self.server.films.values()}, {"saved"})
        self.assertEqual((self.here(), self.folder.paid()), ([".paid.json"], {}))
        self.assertEqual(
            self.said[:3],
            [
                f"  60 min  {game}  2026-12-29 20:15  Chiefs - Bulldogs  Kraken Community Iceplex, Rink 1  for training"
                for game in (1, 2)
            ]
            + [" 120 min in all. 500 min are left now, 380 after."],
        )
        self.assertEqual({film["purpose"] for film in self.server.films.values()}, {"training"})
        self.assertEqual(self.said[-1], "120 min charged.")

    def test_nothing_is_spent_when_it_would_cost_more_than_may_be_spent(self):
        for barn, spend, why in (
            (Barn(), 59, "60 min are needed and 59 may be spent"),
            (Barn(left=59), 120, "60 min are needed and 59 are left"),
        ):
            with self.subTest(why), self.assertRaisesRegex(Stopped, f"{why}. Nothing was taken."):
                self.save(barn, spend)
            self.assertEqual(barn.spent, [])
        self.assertEqual(self.server.asked, [])
        barn = Barn()
        self.save(barn, 60)
        self.assertEqual(barn.spent, [60])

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
        self.assertEqual([film["game"] for film in self.server.films.values()], ["kraken-2"])

    def test_a_game_left_out_since_the_check_is_not_downloaded(self):
        barn = Barn()
        self.server.refuse = {"begin": "left_out"}
        with self.assertRaisesRegex(Stopped, "stays out"):
            self.save(barn)
        self.assertEqual(barn.spent, [])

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
                    barn.fail = fail if barn.spent else None
                    barn.charged = 30 if barn.spent else 60
                    return real(quote, directory, max_minutes=max_minutes)

                barn.download = download
                with self.assertRaisesRegex(Stopped, f"{said}.* 90 min charged"):
                    self.save(barn, numbers=(1, 2))
                self.assertEqual([film["state"] for film in self.server.films.values()], ["saved"])
                self.assertEqual(self.folder.paid(), {"2": 30})

    def test_a_short_time_offline_costs_nothing(self):
        barn = Barn()
        self.server.broken = {"file": 1, "part": 3, "finish": 2}
        self.save(barn)
        self.assertEqual(self.waited, [5, 5, 15, 30, 5, 15])
        self.assertEqual((barn.spent, list(self.server.bucket.values())), ([60], [b"the game"]))

    def test_a_paid_film_waits_here_and_is_never_charged_again(self):
        for action in ("file", "part", "finish"):
            with self.subTest(action):
                self.setUp()
                barn = Barn()
                self.server.down = {action}
                with self.assertRaisesRegex(Stopped, "paid for and kept on this Mac .* 60 min charged"):
                    self.save(barn, numbers=(1, 2))
                self.assertEqual(len(barn.spent), 1)
                with self.assertRaisesRegex(Stopped, "kept on this Mac until .* Nothing more was charged"):
                    self.next_start()
                self.server.down = set()
                self.next_start()
                self.assertEqual(self.said[-1], "Saved 1. Nothing more was charged.")
                self.assertEqual(list(self.server.bucket.values()), [b"the game"])
                self.assertEqual((len(barn.spent), self.here(), self.folder.paid()), (1, [".paid.json"], {}))

    def test_an_upload_goes_on_where_it_stopped(self):
        with mock.patch.object(index, "PART", 3):
            self.server.refuse = {"finish": "failed"}
            with self.assertRaises(Stopped):
                self.save(Barn())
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

    def test_a_film_that_cannot_be_cut_is_kept_and_can_be_given_up(self):
        wanted = [read(self.allowed, 1, "test")]
        with (
            mock.patch.object(saving, "cut", mock.Mock(side_effect=CutError("The cut film is not the game."))),
            self.assertRaisesRegex(Stopped, "is not the game. It is paid for and kept"),
        ):
            save(self.lab, self.folder, self.allowed, wanted, Barn(), self.said.append, lambda _q: "", 60)
        status, _ = program.tidy(self.lab, self.folder, self.said.append)
        film = program.found(status, 1)
        removed = self.lab.call("remove", film=film["id"], reason="wrong_game")
        program.report(self.lab, self.folder, [removed], self.said.append)
        self.assertEqual((self.here(), self.folder.paid()), ([".paid.json"], {}))

    def test_a_paid_game_that_was_lost_is_charged_again_only_when_the_owner_says_so(self):
        with self.assertRaises(Stopped):
            self.save(Barn(fail=LiveBarnError("download_failed")))
        for again in ("", "yes", "2"):
            barn = Barn()
            with self.subTest(again), self.assertRaisesRegex(Stopped, "No game to save"):
                self.save(barn, again=again)
            self.assertEqual(barn.spent, [])
        self.assertTrue(self.said[-1].endswith("not paid for again"))
        barn = Barn()
        self.save(barn, again="1")
        self.assertEqual((barn.spent, self.folder.paid()), ([60], {}))

    def test_a_crash_at_the_charge_counts_as_paid(self):
        class Crash(BaseException):
            pass

        with self.assertRaises(Crash):
            self.save(Barn(fail=Crash()))
        self.next_start()
        self.assertEqual((self.server.films, self.here(), self.folder.paid()), ({}, [".paid.json"], {"1": 60}))

    def test_the_size_and_the_disk_are_checked_before_a_charge(self):
        # The largest sheet on the list fits. Its half hour is about 2.7 GB.
        self.save(Barn(minutes=90, bit_rate=12_100_000))
        for barn in (Barn(bit_rate=16_000_000), Barn(minutes=300, bit_rate=12_100_000), Barn(bit_rate=None)):
            with self.subTest(barn.bit_rate), self.assertRaisesRegex(Stopped, "No game to save"):
                self.save(barn, numbers=(2,))
            self.assertEqual(barn.spent, [])
        for free, asked in (([10**9], 1), ([10**12, 10**9], 2)):
            barn = Barn()
            disk = mock.Mock(side_effect=[mock.Mock(free=size) for size in free])
            with (
                self.subTest(asked),
                mock.patch.object(saving.shutil, "disk_usage", disk),
                self.assertRaisesRegex(Stopped, "2 needs 14 GB free on this Mac"),
            ):
                self.save(barn, numbers=(2,))
            self.assertEqual((barn.spent, disk.call_count), ([], asked))

    def test_the_limits_for_the_saver(self):
        self.assertEqual((LIMITS.file_bytes, LIMITS.total_bytes), (4_294_967_296, 17_179_869_184))
        self.assertIsNone(LIMITS.file_seconds)

    def test_the_next_start_ends_what_could_not_be_dropped(self):
        self.server.down = {"drop"}
        with self.assertRaises(Stopped):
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
        for purpose in ((), ("--for",), ("--for", ""), ("--for", "scouting"), ("--for", "training,test")):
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

    def save_through_the_program(self, *ask):
        """Everything but the calendar, LiveBarn and ffmpeg."""
        barn = Barn()
        with (
            mock.patch.object(program, "awake", contextlib.nullcontext),
            mock.patch.object(program, "choose", lambda *given: choose(*given, read=read)),
            mock.patch("builtins.input", side_effect=AssertionError("nobody is there to answer")),
            mock.patch("sys.stdin.isatty", return_value=False),
            mock.patch("livebarn.signin.sign_in") as sign_in,
            mock.patch("livebarn.LiveBarn", return_value=barn),
            mock.patch.object(saving, "cut", simple_cut),
        ):
            code, shown = self.run_program(*ask)
        if sign_in.called:
            self.assertEqual(sign_in.call_args.args, LOGIN)
        return code, shown, sign_in.called, barn.spent

    def test_a_game_is_paid_for_once_whatever_it_is_asked_for_again(self):
        self.close()
        code, shown, _, spent = self.save_through_the_program(*SAVE)
        self.assertEqual((code, spent), (0, [60]))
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
        self.assertEqual((code, spent), (0, [60, 60]))

    def test_without_a_person_nothing_is_paid_for_twice(self):
        with self.assertRaises(Stopped):
            self.save(Barn(fail=LiveBarnError("download_failed")))
        self.close()
        code, shown, _, spent = self.save_through_the_program(*SAVE)
        self.assertEqual((code, spent), (1, []))
        self.assertIn("not paid for again", shown)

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
            self.assertIn(f"LiveBarn did not let you in: {why}. Nothing was taken.", shown)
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
    """A film comes in when the owner starts `save`, and in no other way."""

    # Every file that may name this program or its lab. A new one is a new way in, and needs the owner's yes.
    KNOWN: ClassVar = {
        ".github/workflows/check.yml",
        "lab/cloudflare.config.ts",
        "lab/src/index.ts",
        "lab/src/lab.ts",
        "lab/test/store.lab.ts",
        "scripts/ci/test-needed.mjs",
        "video/lab/films/__init__.py",
        "video/lab/films/__main__.py",
        "video/lab/films/folder.py",
        "video/lab/films/index.py",
        "video/lab/films/test_films.py",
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
            self.assertEqual((sources.count("INTO films"), sources.count("this.begin(")), (1, 1))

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
class CutTest(Films):
    def draw(self, name: str, *colours: tuple[str, float]) -> Path:
        """A film with sound, one colour after another, and a whole picture every second."""
        path = self.root / name
        inputs = [
            word
            for colour, seconds in colours
            for word in ("-f", "lavfi", "-i", f"color={colour}:s=64x64:r=10:d={seconds}")
        ]
        total = sum(seconds for _, seconds in colours)
        subprocess.run(
            ["ffmpeg", "-v", "error", *inputs, "-f", "lavfi", "-i", f"sine=d={total}",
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

    def test_only_the_game_is_kept_and_without_sound(self):
        first = self.draw("first.mp4", (RED, 3.5), (BLUE, 4.5))
        second = self.draw("second.mp4", (BLUE, 4), (RED, 3))
        film = cut(
            (
                Recording(first, Block(0, 8000, 3500, 8000), 0, "", 30),
                Recording(second, Block(8000, 15000, 0, 4000), 0, "", 30),
            ),
            self.root,
        )
        colours = self.colours(film)
        self.assertEqual(set(colours), {BLUE})
        self.assertGreaterEqual(len(colours), 75)
        self.assertEqual(self.here(), ["film.mp4", "pieces.ffconcat"])
        facts = json.loads(
            subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type:format_tags", "-of", "json", str(film)],
                check=True, stdout=subprocess.PIPE,
            ).stdout
        )  # fmt: skip
        self.assertEqual([stream["codec_type"] for stream in facts["streams"]], ["video"])
        self.assertNotIn("title", facts["format"].get("tags", {}))


if __name__ == "__main__":
    unittest.main()
