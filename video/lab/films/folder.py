"""The one folder on this Mac that may hold copies. Its names say when each copy ends."""

from __future__ import annotations

import fcntl
import os
import re
import shutil
import subprocess
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path.home() / "Library" / "Application Support" / "sharpen-hone-films"
LOCK = ".lock"


def _no_backup(path: Path) -> None:
    """A copy in a backup would outlive its removal."""
    subprocess.run(["/usr/bin/tmutil", "addexclusion", str(path)], check=True, capture_output=True)


def _delete(path: Path) -> None:
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)


def end_day(expires_at: int) -> str:
    return datetime.fromtimestamp(expires_at / 1000, UTC).strftime("%Y%m%d")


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

    def close(self) -> None:
        os.close(self._lock)

    def _entries(self) -> list[Path]:
        return sorted(path for path in self.root.iterdir() if path.name != LOCK)

    def work(self, film: str) -> Path:
        path = self.root / f"work-{film}"
        path.mkdir(mode=0o700)
        return path

    def copy(self, film: str, file: str, expires_at: int) -> Path:
        folder = self.root / f"{end_day(expires_at)}-{film}"
        folder.mkdir(mode=0o700, exist_ok=True)
        return folder / file

    def expire(self, today: str) -> int:
        """Needs no index: ends every copy whose day has come, and all half-made work."""
        ended = 0
        for path in self._entries():
            match = re.fullmatch(r"(\d{8})-[0-9a-f-]{36}", path.name)
            if not match or match[1] <= today:
                _delete(path)
                ended += 1
        return ended

    def sweep(self, status: dict) -> tuple[list[dict], list[str]]:
        """Deletes every file that is not a listed copy of a saved film.

        Returns the listed copies it deleted, and the ids the index can forget."""
        films = {film["id"]: film for film in status["films"] if film["state"] == "saved"}
        copies = [file for file in status["files"] if file["place"] == "mac"]
        kept = {
            self.root / f"{end_day(films[file['film']]['expiresAt'])}-{file['film']}" / file["id"]
            for file in copies
            if file["film"] in films
        }
        present = {path.name for folder in self._entries() if folder.is_dir() for path in folder.iterdir()}
        for folder in self._entries():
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
