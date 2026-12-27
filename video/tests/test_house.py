"""The look at the house from a made-up process list, and the two locks."""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from places import house, locks

ME = os.getuid()
THEM = ME + 1


def rows(*listed: tuple[int, int, int, float, str]) -> str:
    return "".join(
        f"  {uid} {pid} {ppid} {processor} 1000 {command}\n"
        for uid, pid, ppid, processor, command in listed
    )


class Look(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / "house.json"

    def look(self, listed: str, settings_file: Path | None = None, accounts=()) -> house.House:
        with (
            mock.patch.object(house, "_said", lambda *_: listed),
            mock.patch.object(house, "_available", lambda: 5),
            mock.patch.object(house, "_heat", lambda: False),
        ):
            return house.look(accounts, settings_file)

    def test_without_a_file_any_ffmpeg_of_others(self) -> None:
        self.assertTrue(self.look(rows((THEM, 7, 1, 0, "/opt/bin/ffmpeg -i x"))).converting)
        self.assertFalse(self.look(rows((THEM, 7, 1, 0, "/bin/zsh"))).converting)
        self.assertFalse(self.look(rows((THEM, 7, 1, 90, "/opt/bin/ffprobe -i x"))).converting)
        with mock.patch.object(house.pwd, "getpwnam", lambda _: mock.Mock(pw_uid=THEM)):
            found = self.look(rows((THEM, 7, 1, 300, "ffmpeg -i x")), accounts=["film"])
        self.assertEqual((found.converting, found.others, found.ours), (False, 0, 1000 * 1024))

    def test_what_the_file_names(self) -> None:
        self.file.write_text('[["Film Server Worker", "-transcode"], ["ffmpeg", "library"]]')
        for wanted, command in [
            (True, "/Apps/Film Server.app/Film Server Worker -transcode 1"),
            (True, "/x/ffmpeg -i /Library/a.mkv"),
            (False, "/x/ffmpeg -i /tmp/a.mkv"),
            (False, "/Apps/Film Server Worker -scan"),
            (False, "/x/ffprobe -i /library/a.mkv"),
        ]:
            self.assertEqual(
                self.look(rows((THEM, 7, 1, 0, command)), self.file).converting, wanted
            )
        self.file.write_text("nonsense")
        self.assertIsNone(self.look(rows((THEM, 7, 1, 0, "ffmpeg")), self.file).converting)

    def test_all_below_a_keeper_is_ours(self) -> None:
        found = self.look(
            rows(
                (THEM, 10, 1, 10, "/lab/bin/python3.13 -I /lab/own/keeper.py 3"),
                (THEM, 11, 10, 200, "/bin/sh go.sh"),
                (THEM, 12, 11, 400, "ffmpeg -i x"),
                (THEM, 13, 1, 250, "editor own/keeper.py"),
            )
        )
        self.assertEqual((found.others, found.ours, found.converting), (2.5, 3000 * 1024, False))

    def test_no_list_tells_nothing(self) -> None:
        found = self.look("")
        self.assertEqual((found.others, found.ours, found.converting), (None, None, None))

    def test_heat(self) -> None:
        for level, hot in [(0, False), (1, False), (2, True)]:
            said = f"com.apple.system.thermalpressurelevel {level}\n"
            with (
                mock.patch.object(house, "_said", lambda *_, said=said: said),
                mock.patch.object(house.sys, "platform", "darwin"),
            ):
                self.assertEqual(house._heat(), hot)


class Locks(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name) / "locks"
        locks.make(self.folder)

    def hold(self, name: str, shared: bool = False) -> int:
        descriptor = locks.hold(self.folder, name, shared=shared)
        self.addCleanup(os.close, descriptor)
        return descriptor

    def test_two_tests_share_and_are_seen(self) -> None:
        self.assertFalse(locks.held(self.folder, locks.RUN))
        self.hold(locks.RUN, shared=True)
        self.hold(locks.RUN, shared=True)
        self.assertTrue(locks.held(self.folder, locks.RUN))

    def test_two_who_look_and_one_who_takes(self) -> None:
        first = locks.hold(self.folder, locks.GAME, shared=True)
        self.assertFalse(locks.held(self.folder, locks.GAME))  # A second looker.
        with mock.patch.object(locks.time, "sleep", lambda _: os.close(first)):
            self.hold(locks.GAME)
        self.assertTrue(locks.held(self.folder, locks.GAME))

    def test_one_that_cannot_be_tried_counts_as_held(self) -> None:
        (self.folder / locks.GAME).unlink()
        self.assertTrue(locks.held(self.folder, locks.GAME))
        self.assertIsNone(locks.hold(self.folder, locks.GAME))

    def test_it_falls_when_its_holder_is_killed(self) -> None:
        code = (
            "import sys, pathlib; from places import locks\n"
            "locks.hold(pathlib.Path(sys.argv[1]), locks.GAME); print(flush=True); sys.stdin.read()"
        )
        holder = subprocess.Popen(
            [sys.executable, "-c", code, str(self.folder)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        )
        with holder:
            holder.stdout.readline()
            self.assertTrue(locks.held(self.folder, locks.GAME))
            holder.kill()
            holder.wait(timeout=30)
        self.assertFalse(locks.held(self.folder, locks.GAME))


if __name__ == "__main__":
    unittest.main()
