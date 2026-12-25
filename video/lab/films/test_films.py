"""The program that saves games. Every film here is drawn, and nothing reaches the network."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import shutil
import subprocess
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest import mock

from livebarn import Block, LiveBarnError, Quote, Recording

from . import __main__ as program
from . import games, index
from .cut import cut
from .folder import Folder
from .index import Lab, LabError, Unreachable, digest
from .saving import Stopped, choose, save

HALF = 1_800_000
END = 1_861_920_000_000  # 2029-01-01
RED, BLUE = "red", "blue"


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


def read(allowed, number, role):
    return games.read_game(allowed, number, role, fetch=lambda _path: answer(number))


class Server:
    """Answers like the lab, from memory. test/store.lab.ts holds the real one to the same words."""

    def __init__(self):
        self.films: dict[str, dict] = {}
        self.files: dict[str, dict] = {}
        self.bucket: dict[str, bytes] = {}
        self.parts: dict[tuple[str, int], bytes] = {}
        self.refuse: dict[str, str] = {}
        self.down: set[str] = set()
        self.asked: list[str] = []

    # One connection for each request, as http.client has them.
    def request(self, method, path, body, headers):
        assert headers == {"Authorization": "Bearer key"}
        action = path.split("/")[1]
        self.asked.append(action)
        if action in self.down:
            raise OSError
        if action == "part":
            _, _, _film, file, number = path.split("/")
            self.parts[file, int(number)] = body
            return self.reply(200, {"partNumber": int(number), "etag": f"e{number}"})
        if action in self.refuse:
            return self.reply(409, {"error": self.refuse[action]})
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

    def add_film(self, state="saved", expires=END, game=1) -> str:
        film = str(uuid.uuid4())
        self.films[film] = {
            "id": film, "game": f"kraken:{game}", "state": state, "expiresAt": expires, "role": "test",
            "start": "2026-12-29T20:15:00", "home": "Chiefs", "away": "Bulldogs",
        }  # fmt: skip
        return film

    def add_file(self, film, kind="film", place="bucket", data=b"film") -> str:
        file = str(uuid.uuid4())
        self.files[file] = {
            "id": file, "film": film, "kind": kind, "place": place, "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
        }  # fmt: skip
        if place == "bucket":
            self.bucket[file] = data
        return file

    def on_status(self, _body):
        self.reply(200, {"films": list(self.films.values()), "files": list(self.files.values()), "leftOut": []})

    def on_check(self, body):
        self.reply(200, [self.refuse.get(str(game["game"])) for game in body["games"]])

    def on_begin(self, body):
        self.reply(200, {"film": self.add_film("saving", game=body["game"]["game"])})

    def on_file(self, body):
        file = str(uuid.uuid4())
        self.files[file] = {"id": file, **body}
        self.reply(200, {"file": file, "expiresAt": END})

    def on_finish(self, body):
        data = b"".join(self.parts.pop((body["file"], part["partNumber"])) for part in body["parts"])
        assert hashlib.sha256(data).hexdigest() == self.files[body["file"]]["sha256"]
        self.bucket[body["file"]] = data
        self.films[body["film"]]["state"] = "saved"
        self.reply(200, {"expiresAt": END})

    def on_open(self, body):
        self.reply(200, self.bucket[body["file"]])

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

    def on_remove(self, body):
        film = self.films[body["film"]]
        film["state"] = "withdrawn"
        deleted = [
            {"kind": file["kind"], "place": "bucket", "file": file["id"], "bytes": file["bytes"]}
            for file in self.erase(film["id"], "bucket")
        ]
        self.reply(200, {"film": film["id"], "game": film["game"], "start": film["start"], "deleted": deleted})

    def on_gone(self, body):
        for file in body["files"]:
            self.files.pop(file, None)
        self.reply(200, {})


class Barn:
    """LiveBarn's public interface, with a drawn half hour for each block."""

    def __init__(self, minutes=60, left=500, fail: Exception | None = None):
        self.minutes, self.left, self.fail = minutes, left, fail
        self.spent: list[int] = []

    def quote(self, venue, surface, start, end, *, view):
        assert (venue, surface, view) == ("1227", "2270", "pano")
        blocks = tuple(Block(n * HALF, (n + 1) * HALF, 0, HALF) for n in range(self.minutes // 30))
        return Quote(1227, 2270, view, blocks, self.left, 0, self.minutes * 60_000)

    def download(self, quote, directory, *, max_minutes):
        self.spent.append(max_minutes)
        path = Path(directory) / "half-hour.mp4"
        path.write_bytes(b"recording")
        if self.fail:
            raise self.fail
        return (Recording(path, quote.blocks[0], 9, "", max_minutes),)


def simple_cut(recordings, folder):
    for recording in recordings:
        recording.path.unlink()
    film = folder / "film.mp4"
    film.write_bytes(b"the game")
    return film


class Films(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())) / "films"
        self.server = Server()
        self.lab = Lab("key", connect=lambda: self.server)
        self.folder = Folder(self.root, no_backup=lambda _path: None)
        self.addCleanup(self.folder.close)
        self.allowed = games.Allowed()
        self.said: list[str] = []

    def here(self) -> list[str]:
        return sorted(str(path.relative_to(self.root)) for path in self.root.rglob("*") if path.name != ".lock")

    def save(self, barn, typed=None, numbers=(1,)):
        wanted = [read(self.allowed, number, "training") for number in numbers]
        with mock.patch("lab.films.saving.cut", simple_cut):
            save(self.lab, self.folder, self.allowed, wanted, barn, self.said.append,
                 lambda _question: typed or str(60 * len(numbers)))  # fmt: skip


class ChoosingTest(Films):
    def test_a_game_off_the_list_is_refused_before_anything_is_asked(self):
        for facts in ({"league": 99}, {"sheet": 11}, {"kind": "p"}):
            with self.subTest(facts), self.assertRaises(games.NotAllowed):
                games.read_game(self.allowed, 5, "test", fetch=lambda _path, facts=facts: answer(5, **facts))

        def other(allowed, number, role):
            raise games.NotAllowed

        self.assertEqual(choose(self.lab, self.allowed, [(5, "test")], self.said.append, read=other), [])
        self.assertEqual(self.server.asked, [])
        self.assertEqual(self.said, ["5 is not in an allowed league."])

    def test_an_event_of_another_league_is_refused(self):
        data = answer(5)
        data["data"]["attributes"]["league_id"] = 99
        with self.assertRaises(games.NotAllowed):
            games.read_game(self.allowed, 5, "test", fetch=lambda _path: data)

    def test_a_strange_answer_is_not_a_game(self):
        for key, value in (("start", "soon"), ("hteam_id", 13), ("resource_id", True)):
            data = answer(5)
            data["data"]["attributes"][key] = value
            with self.subTest(key), self.assertRaises(ValueError):
                games.read_game(self.allowed, 5, "test", fetch=lambda _path, data=data: data)

    def test_the_lab_says_which_games_stay_out(self):
        self.server.refuse = {"2": "left_out"}
        kept = choose(self.lab, self.allowed, [(1, "test"), (2, "training")], self.said.append, read=read)
        self.assertEqual([(game.game, game.role) for game in kept], [(1, "test")])
        self.assertEqual(self.said, ["2 stays out."])

    def test_a_list_says_what_each_game_is_for(self):
        path = self.root / "games.md"
        head = "| # | Leaves | Game | Use |\n|---|---|--:|---|\n"
        path.write_text(f"# First\n\n{head}| 1 | Dec 29 | 12 | train |\n\nLater:\n\n{head}| 2 | Jan 1 | 3 | held out |\n"
                        "\n| Rink | Games |\n|---|---|\n| A | 2 |\n")  # fmt: skip
        self.assertEqual(games.read_list(path), [(12, "training"), (3, "test")])
        for bad in ("| 1 | x | | train |", "| 1 | x | 5 | both |", "| 1 | x | 5 |", "| 1 | x | 5 | train |\n" * 2):
            path.write_text(head + bad)
            with self.subTest(bad), self.assertRaises(ValueError):
                games.read_list(path)


class SavingTest(Films):
    def test_a_saved_game_is_in_the_bucket_and_nowhere_else(self):
        barn = Barn()
        self.save(barn, numbers=(1, 2))
        self.assertEqual(barn.spent, [60, 60])
        self.assertEqual(list(self.server.bucket.values()), [b"the game"] * 2)
        self.assertEqual({film["state"] for film in self.server.films.values()}, {"saved"})
        self.assertEqual(self.here(), [])
        self.assertIn(" 120 min in all, 500 left.", self.said)
        self.assertEqual(self.said[-1], "120 min charged.")

    def test_nothing_is_taken_without_the_total_or_the_minutes(self):
        for barn, typed in ((Barn(), "yes"), (Barn(), "61"), (Barn(left=59), "60")):
            with self.subTest(typed), self.assertRaisesRegex(Stopped, "Nothing was taken"):
                self.save(barn, typed)
            self.assertEqual(barn.spent, [])
        self.assertEqual(self.server.asked, [])

    def test_a_game_that_is_gone_from_livebarn_is_passed_over(self):
        barn = Barn()
        real = barn.quote
        gone = iter([LiveBarnError("incomplete")])

        def quote(*place, view):
            for error in gone:
                raise error
            return real(*place, view=view)

        barn.quote = quote
        self.save(barn, typed="60", numbers=(1, 2))
        self.assertEqual([film["game"] for film in self.server.films.values()], ["kraken:2"])

    def test_a_game_left_out_since_the_check_is_not_downloaded(self):
        barn = Barn()
        self.server.refuse = {"begin": "left_out"}
        with self.assertRaisesRegex(Stopped, "stays out"):
            self.save(barn)
        self.assertEqual(barn.spent, [])

    def test_half_a_run_leaves_nothing_behind(self):
        broken = LiveBarnError("download_failed")
        broken.charged_minutes, broken.uncertain = 30, True
        for barn, down, said in (
            (Barn(fail=broken), set(), "30 min charged. LiveBarn may have charged more"),
            (Barn(), {"part"}, "The index stopped answering .* 60 min charged"),
            (Barn(), {"finish"}, "The index stopped answering .* 60 min charged"),
        ):
            self.server.down = down
            with self.subTest(said), self.assertRaisesRegex(Stopped, said):
                self.save(barn, typed="120", numbers=(1, 2))
            self.assertEqual(len(barn.spent), 1)
            self.assertEqual((self.server.films, self.server.files, self.server.bucket), ({}, {}, {}))
            self.assertEqual(self.here(), [])

    def test_control_c_leaves_nothing_behind(self):
        with self.assertRaises(KeyboardInterrupt):
            self.save(Barn(fail=KeyboardInterrupt()))
        self.assertEqual((self.server.films, self.here()), ({}, []))

    def test_the_next_start_ends_what_could_not_be_dropped(self):
        self.server.down = {"part", "drop"}
        with self.assertRaises(Stopped):
            self.save(Barn())
        self.assertEqual(len(self.server.films), 1)
        self.server.down = set()
        program.tidy(self.lab, self.folder, self.said.append)
        self.assertEqual((self.server.films, self.server.files), ({}, {}))


class CopyTest(Films):
    def copy(self, film_data=b"film"):
        film = self.server.add_film()
        source = self.server.add_file(film, data=film_data)
        status = {"films": list(self.server.films.values()), "files": list(self.server.files.values())}
        program.copy(self.lab, self.folder, status, 1, "label", self.said.append)
        return film, source

    def test_a_copy_is_listed_and_kept_until_its_day(self):
        self.copy()
        kept = self.here()
        self.assertEqual(len(kept), 2)
        program.tidy(self.lab, self.folder, self.said.append)
        self.assertEqual(self.here(), kept)
        self.assertEqual(self.folder.expire("20281231"), 0)
        self.assertEqual(self.folder.expire("20290101"), 1)
        self.assertEqual(self.here(), [])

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


class IndexTest(Films):
    def test_a_large_file_goes_up_in_parts(self):
        film = self.server.add_film("saving")
        path = self.root / "film.mp4"
        path.write_bytes(b"0123456789")
        with mock.patch.object(index, "PART", 4):
            self.lab.put(film, "film", path)
        self.assertEqual(self.server.asked, ["file", "part", "part", "part", "finish"])
        self.assertEqual(list(self.server.bucket.values()), [b"0123456789"])

    def test_a_wrong_credential_is_said(self):
        self.server.on_status = lambda _body: self.server.reply(401, b"")
        with self.assertRaises(LabError) as caught:
            self.lab.call("status")
        self.assertEqual(caught.exception.code, "wrong_credential")

    def test_the_credential_is_never_shown_or_on_a_command_line(self):
        kept: dict[str, str] = {}

        def keychain(command, **options):
            self.assertNotIn("-w ", " ".join(command[:-1]) + " " if command[-1] != "-w" else "")
            if command[1] == "-i":
                kept["key"] = options["input"].split('"')[1]
            found = "key" in kept
            return subprocess.CompletedProcess(command, 0 if found else 44, kept.get("key", "") + "\n", "")

        shown = io.StringIO()
        with (
            mock.patch.object(index.subprocess, "run", keychain),
            mock.patch("sys.argv", ["films", "key"]),
            contextlib.redirect_stdout(shown),
            contextlib.redirect_stderr(shown),
        ):
            self.assertEqual(program.main(), 0)
            first = kept["key"]
            self.assertEqual(program.main(), 1)
        self.assertEqual(kept["key"], first)
        self.assertGreaterEqual(len(first), 32)
        self.assertNotIn(first, shown.getvalue())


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
            ).stdout  # fmt: skip
        )
        self.assertEqual([stream["codec_type"] for stream in facts["streams"]], ["video"])
        self.assertNotIn("title", facts["format"].get("tags", {}))


if __name__ == "__main__":
    unittest.main()
