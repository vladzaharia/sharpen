"""The one folder on this Mac that may hold copies. Its names say when each copy ends.

Run by itself, as macOS does once a day, it only deletes what has ended. That needs no credential and no
index, and it must run in the Python that comes with macOS (3.9)."""

from __future__ import annotations

import fcntl
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path.home() / "Library" / "Application Support" / "sharpen-hone-films"
LOCK = ".lock"
PAID = ".paid.json"
KEPT = "kept.json"


def _no_backup(path: Path) -> None:
    """A copy in a backup would outlive its removal."""
    subprocess.run(["/usr/bin/tmutil", "addexclusion", str(path)], check=True, capture_output=True)


def _out_of_backups(path: Path) -> bool:
    said = subprocess.run(["/usr/bin/tmutil", "isexcluded", str(path)], capture_output=True)
    return said.returncode == 0 and said.stdout.startswith(b"[Excluded]")


def _delete(path: Path) -> None:
    if path.is_dir() and not path.is_symlink():
        # It goes on past what it cannot delete.
        shutil.rmtree(path, ignore_errors=True)
        if path.exists():
            raise OSError(f"{path} could not be deleted.")
    else:
        path.unlink(missing_ok=True)


def end_day(expires_at: int) -> str:
    return datetime.fromtimestamp(expires_at / 1000, timezone.utc).strftime("%Y%m%d")


def today() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d")


def _write(path: Path, data: object) -> None:
    """Whole or not at all, also when the power goes."""
    new = path.with_name(path.name + ".new")
    with new.open("w") as file:
        json.dump(data, file)
        file.flush()
        os.fsync(file.fileno())
    new.replace(path)


class Folder:
    def __init__(self, root: Path = ROOT, no_backup=_no_backup):
        self.root = root
        if root.is_symlink():
            raise OSError("The folder for films is a link.")
        if not root.exists():
            root.mkdir(mode=0o700, parents=True)
            try:
                no_backup(root)
            except (OSError, subprocess.SubprocessError):
                root.rmdir()
                raise OSError("The folder for films could not be kept out of backups.") from None
        root.chmod(0o700)
        # A second run would take the first one's half-made files for leftovers.
        self._lock = os.open(root / LOCK, os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o600)
        try:
            fcntl.flock(self._lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            os.close(self._lock)
            raise OSError("Another run is at work.") from None

    def check_backups(self) -> None:
        """Asked apart from the start, so that the daily job deletes what is due in any case."""
        if not _out_of_backups(self.root):
            raise OSError(
                "Backups would keep the film on this Mac. Nothing more was done. "
                f'Run this, then start again: tmutil addexclusion "{self.root}"'
            )

    def close(self) -> None:
        os.close(self._lock)

    def _entries(self) -> list[Path]:
        return sorted(path for path in self.root.iterdir() if path.name not in (LOCK, PAID))

    def work(self, film: str, expires_at: int) -> Path:
        path = self.root / f"{end_day(expires_at)}-{film}"
        path.mkdir(mode=0o700)
        return path

    def keep(self, work: Path, state: dict) -> None:
        """What was paid for stays, with how far its saving came."""
        _write(work / KEPT, state)

    def kept(self, work: Path) -> dict:
        path = work / KEPT
        return json.loads(path.read_text()) if path.is_file() else {"sent": {}}

    def waiting(self, film: dict) -> tuple[Path, dict] | None:
        """The paid film of a saving that broke off."""
        work = self.root / f"{end_day(film['expiresAt'])}-{film['id']}"
        if film["state"] != "saving" or not (work / KEPT).is_file():
            return None
        return work, self.kept(work)

    def paid(self) -> dict[str, int]:
        """Minutes spent on games that are not saved, by game number."""
        path = self.root / PAID
        return json.loads(path.read_text()) if path.exists() else {}

    def pay(self, game: str, minutes: int) -> None:
        paid = {**self.paid(), game: minutes}
        _write(self.root / PAID, {game: spent for game, spent in paid.items() if spent})

    def copy(self, film: str, file: str, expires_at: int) -> Path:
        folder = self.root / f"{end_day(expires_at)}-{film}"
        folder.mkdir(mode=0o700, exist_ok=True)
        return folder / file

    def expire(self, today: str) -> tuple[int, list[Path]]:
        """Needs no index: ends everything whose day has come or that has none.

        Returns how many it deleted, and those it could not delete."""
        ended = 0
        left = []
        for path in self._entries():
            match = re.fullmatch(r"(\d{8})-[0-9a-f-]{36}", path.name)
            if not match or match[1] <= today:
                try:
                    _delete(path)
                    ended += 1
                except OSError:
                    left.append(path)
        return ended, left

    def sweep(self, status: dict) -> tuple[list[dict], list[str]]:
        """Deletes every file that is neither a listed copy of a saved film nor paid for and still to be saved.

        Returns the listed copies it deleted, and the ids the index can forget."""
        films = {film["id"] for film in status["films"] if film["state"] == "saved"}
        waiting = [self.waiting(film) for film in status["films"]]
        left = {found[0] for found in waiting if found}
        copies = [file for file in status["files"] if file["place"] == "mac"]
        kept = {
            self.root / f"{end_day(file['goneBy'])}-{file['film']}" / file["id"]
            for file in copies
            if file["film"] in films
        }
        present = {path.name for folder in self._entries() if folder.is_dir() for path in folder.iterdir()}
        for folder in self._entries():
            if folder in left:
                continue
            if folder.is_symlink() or not folder.is_dir():
                _delete(folder)
                continue
            for path in list(folder.iterdir()):
                if path not in kept or path.is_symlink():
                    _delete(path)
            if not any(folder.iterdir()):
                folder.rmdir()
        gone = [file for file in copies if not any(path.name == file["id"] and path.exists() for path in kept)]
        return [file for file in gone if file["id"] in present], [file["id"] for file in gone]


def main() -> int:
    if not ROOT.exists():
        return 0
    try:
        folder = Folder()
    except OSError:
        # Another run is at work, and it began with the same deletion.
        return 0
    try:
        _, left = folder.expire(today())
    finally:
        folder.close()
    # The next start of the program says what is still there.
    return 1 if left else 0


if __name__ == "__main__":
    sys.exit(main())
